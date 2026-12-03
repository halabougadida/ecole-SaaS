const express = require('express');
const { rows, q, one, audit } = require('../db');
const { auth, requireRole } = require('../auth');
const { crud, wrap, HttpError } = require('../crud');
const { visibleStudentIds, assertCanSeeStudent } = require('../access');
const { notify } = require('../notify');
const { receiptPdf, fmt } = require('../pdf');
const V = require('../validate');

const METHODS = ['CASH', 'TRANSFER', 'MOBILE'];
const STAFF = ['ADMIN', 'ACCOUNTANT'];
const METHOD_FR = { CASH: 'Espèces', TRANSFER: 'Virement', MOBILE: 'Mobile money' };

// Dû = somme des tarifs applicables au niveau de l'élève ; payé = somme des paiements de l'année
async function balances(schoolId, year, studentIds) {
  return rows(
    `select s.id, s.first_name, s.last_name, s.parent_id,
       coalesce((select sum(f.amount) from fee_items f where f.school_id=s.school_id and f.annee_scolaire=$2
                 and f.deleted_at is null and (f.level is null or f.level = c.level)),0)::float
         - coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.school_id=s.school_id
                 and p.annee_scolaire=$2 and p.deleted_at is not null and p.status='PENDING' and p.fee_item_id is not null),0)::float due,
       coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.school_id=s.school_id
                 and p.annee_scolaire=$2 and p.deleted_at is null and p.status='CONFIRMED'),0)::float paid
     from students s left join classes c on c.id = s.class_id
     where s.school_id=$1 and s.deleted_at is null and s.status='ACTIVE' ${studentIds ? 'and s.id = any($3)' : ''}`,
    studentIds ? [schoolId, year, studentIds] : [schoolId, year]);
}
// Génère (une seule fois par élève et par tarif) l'échéance « À régler » de chaque tarif applicable.
// Une échéance supprimée n'est pas régénérée (= dispense accordée par la comptabilité).
async function ensureDues(schoolId, year) {
  await q(
    `insert into payments (school_id, student_id, amount, status, fee_item_id, label, annee_scolaire)
     select s.school_id, s.id, f.amount, 'PENDING', f.id, f.label, f.annee_scolaire
       from students s join classes c on c.id = s.class_id
       join fee_items f on f.school_id = s.school_id and f.deleted_at is null and f.annee_scolaire = $2 and (f.level is null or f.level = c.level)
      where s.school_id = $1 and s.deleted_at is null and s.status = 'ACTIVE'
        and not exists (select 1 from payments p where p.student_id = s.id and p.fee_item_id = f.id)`,
    [schoolId, year]);
}
const balanceOf = async (req, studentId) => {
  const [b] = await balances(req.user.schoolId, req.school.currentYear, [studentId]);
  return b ? b.due - b.paid : 0;
};

// Après chaque paiement confirmé : message au parent (messagerie interne + e-mail) et journalisation
async function notifyPayment(req, pay) {
  const st = await req.db('students').get(pay.studentId);
  const balance = await balanceOf(req, pay.studentId);
  pay.balance = balance;
  if (!st.parentId) { pay.messageStatus = 'NO_PARENT'; return; }
  const subject = `Paiement reçu — ${st.firstName} ${st.lastName}`;
  const body = [
    `Un paiement a été enregistré pour ${st.firstName} ${st.lastName}.`,
    `Montant payé : ${fmt(pay.amount)}`,
    `Date : ${new Date(pay.paidAt).toLocaleDateString('fr-FR')} — Mode : ${METHOD_FR[pay.method]}`,
    `Solde restant : ${fmt(balance)}`,
    `Reçu n° ${pay.receiptNo} : ${(process.env.APP_URL || '')}/#/receipt/${pay.id}`,
  ].join('\n');
  const msg = await req.db('messages').insert({ senderId: req.user.id, subject, body, status: 'SENT', studentId: st.id, sentAt: new Date() });
  await req.db('message_recipients').insert({ messageId: msg.id, userId: st.parentId });
  const mail = await notify(req.user.schoolId, st.parentId, subject, body, `/receipt/${pay.id}`);
  pay.messageStatus = mail === 'FAILED' ? 'EMAIL_FAILED' : 'SENT';
  await audit(req, 'Paiement-Message', pay.id, 'SEND', null, { to: st.parentId, messageId: msg.id, email: mail, at: new Date() });
}

const inner = crud('payments', {
  entity: 'Paiement', write: STAFF, read: ['ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'PARENT'], order: 'paid_at',
  scope: async (req) => {
    const ids = await visibleStudentIds(req);
    return ids ? { extra: 'student_id = any($1)', extraParams: [ids] } : {};
  },
  beforeSave: async (req, data, before) => {
    if (before?.status === 'PENDING') throw V.bad("Cette échéance est en attente : utilisez « Confirmer le paiement »");
    const d = { ...before, ...data };
    V.num(d, 'amount', 'Montant', { min: 0.01, max: 100000 });
    V.oneOf(d, 'method', 'Mode de paiement', METHODS);
    V.text(d, 'note', 'Note', { required: false, max: 200 });
    if (d.paidAt) {
      if (V.dateOf(req, d.paidAt) > V.todayStr(req)) throw V.bad('La date de paiement ne peut pas être dans le futur');
    } else d.paidAt = new Date().toISOString();
    if (!before) {
      if (!d.studentId) throw V.bad('Élève obligatoire');
      const st = await req.db('students').get(d.studentId);
      if (!st || st.status !== 'ACTIVE') throw V.bad('Élève invalide ou non inscrit');
      // Pas de trop-perçu sans confirmation
      const left = await balanceOf(req, st.id);
      if (d.amount > left + 0.005 && !d.force) throw new HttpError(409, `Ce montant dépasse le solde restant (${fmt(Math.max(left, 0))})`, { needsConfirm: true });
      // Numéro séquentiel par école (l'unicité est garantie par l'index (school_id, receipt_no))
      const n = (await q(`select count(*)::int n from payments where school_id=$1 and receipt_no is not null`, [req.user.schoolId])).rows[0].n;
      data.receiptNo = `R-${req.school.currentYear}-${String(n + 1).padStart(5, '0')}`;
    }
    delete data.force; delete data.status; delete data.feeItemId; delete data.label;
    if (!before) data.status = 'CONFIRMED';
    for (const k of ['amount', 'method', 'note', 'paidAt']) if (k in data || !before) data[k] = d[k];
  },
  afterCreate: (req, pay) => notifyPayment(req, pay),
});

const r = express.Router();
r.use(auth);
// La liste génère d'abord les échéances manquantes
r.get('/', wrap(async (req, _res, next) => { await ensureDues(req.user.schoolId, req.school.currentYear); next(); }), (req, res, next) => inner(req, res, next));

r.get('/balance/:studentId', wrap(async (req, res) => {
  await assertCanSeeStudent(req, req.params.studentId);
  const [b] = await balances(req.user.schoolId, req.school.currentYear, [req.params.studentId]);
  res.json({ due: b?.due || 0, paid: b?.paid || 0, balance: (b?.due || 0) - (b?.paid || 0) });
}));

// Reçu PDF (personnel, ou parent de l'élève)
r.get('/:id/receipt', requireRole('ADMIN', 'ACCOUNTANT', 'PARENT'), wrap(async (req, res) => {
  const pay = await req.db('payments').get(req.params.id);
  if (!pay) throw new HttpError(404, 'Paiement introuvable');
  if (pay.status !== 'CONFIRMED') throw new HttpError(409, "Pas de reçu : ce paiement n'est pas encore confirmé");
  const st = await assertCanSeeStudent(req, pay.studentId);
  const balance = await balanceOf(req, st.id);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${pay.receiptNo}.pdf"`);
  receiptPdf(res, { school: req.school, student: st, payment: pay, balance });
}));

// Impayés
r.get('/overdue/list', requireRole(...STAFF), wrap(async (req, res) => {
  const all = await balances(req.user.schoolId, req.school.currentYear);
  res.json(all.filter((b) => b.due - b.paid > 0.0001).map((b) => ({ ...b, balance: b.due - b.paid })));
}));

// Relances : { studentIds?: [] } — par défaut tous les impayés. Journalisé pour ne pas relancer en boucle.
async function sendReminders(req, studentIds) {
  const all = (await balances(req.user.schoolId, req.school.currentYear, studentIds)).filter((b) => b.due - b.paid > 0.0001 && b.parentId);
  let sent = 0;
  for (const b of all) {
    await notify(req.user.schoolId, b.parentId, 'Rappel de paiement', `Il reste ${fmt(b.due - b.paid)} à régler pour ${b.firstName} ${b.lastName}.`);
    await audit(req, 'Relance', b.id, 'REMIND', null, { parentId: b.parentId, balance: b.due - b.paid });
    sent++;
  }
  return sent;
}
r.post('/remind', requireRole(...STAFF), wrap(async (req, res) => {
  res.json({ sent: await sendReminders(req, req.body.studentIds?.length ? req.body.studentIds : null) });
}));

// Confirmation d'une échéance par la comptabilité : encaissement total ou partiel (le reste redevient « À régler »)
r.post('/:id/confirm', requireRole(...STAFF), wrap(async (req, res) => {
  const pay = await req.db('payments').get(req.params.id);
  if (!pay) throw new HttpError(404, 'Paiement introuvable');
  if (pay.status !== 'PENDING') throw new HttpError(409, 'Ce paiement est déjà confirmé');
  const d = { ...req.body };
  V.oneOf(d, 'method', 'Mode de paiement', METHODS);
  V.num(d, 'amount', 'Montant encaissé', { min: 0.01, max: 100000, def: pay.amount });
  V.text(d, 'note', 'Note', { required: false, max: 200 });
  if (d.amount > pay.amount + 0.005) throw V.bad(`Le montant dépasse cette échéance (${fmt(pay.amount)}) : enregistrez le surplus comme un paiement libre`);
  const n = (await q(`select count(*)::int n from payments where school_id=$1 and receipt_no is not null`, [req.user.schoolId])).rows[0].n;
  const receiptNo = `R-${req.school.currentYear}-${String(n + 1).padStart(5, '0')}`;
  const rest = Math.round((pay.amount - d.amount) * 100) / 100;
  const row = await req.db('payments').update(pay.id, { status: 'CONFIRMED', amount: d.amount, method: d.method, note: d.note, paidAt: new Date().toISOString(), receiptNo });
  if (rest > 0.004) await req.db('payments').insert({ studentId: pay.studentId, amount: rest, status: 'PENDING', feeItemId: pay.feeItemId, label: pay.label, anneeScolaire: pay.anneeScolaire });
  await audit(req, 'Paiement', pay.id, 'CONFIRM', { amount: pay.amount }, { amount: d.amount, method: d.method, receiptNo });
  await notifyPayment(req, row);
  res.json(row);
}));

r.use(inner);
module.exports = r;
module.exports.sendReminders = sendReminders;
