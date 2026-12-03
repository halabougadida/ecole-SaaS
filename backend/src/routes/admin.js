// Modules d'administration interne de l'école : paramètres, calendrier, rapports, documents, exports/imports.
const express = require('express');
const PDFDocument = require('pdfkit');
const { rows, q, audit } = require('../db');
const { auth, requireRole } = require('../auth');
const { crud, wrap, HttpError } = require('../crud');
const V = require('../validate');
const { createStudent } = require('../studentsLogic');

const r = express.Router();
const STAFF = ['ADMIN', 'ACCOUNTANT'];

// ───────── Paramètres de l'école ─────────
const publicSchool = (s) => ({
  name: s.name, slug: s.slug, status: s.status, trialEndsAt: s.trialEndsAt, currentYear: s.currentYear,
  address: s.address, phone: s.phone, email: s.email, dayStart: s.dayStart, dayEnd: s.dayEnd, terms: s.terms, timezone: s.timezone,
});
r.get('/settings', auth, requireRole('ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'TEACHER'), wrap(async (req, res) => res.json(publicSchool(req.school))));

r.put('/settings', auth, requireRole('ADMIN'), wrap(async (req, res) => {
  const before = req.school;
  const d = { ...publicSchool(before), ...req.body };
  V.text(d, 'name', "Nom de l'école", { min: 3, max: 100 });
  V.text(d, 'address', 'Adresse', { required: false, max: 200 });
  V.phone(d, 'phone', 'Téléphone');
  if (d.email) V.email(d, 'email', 'Email'); else d.email = null;
  if (!V.HHMM.test(d.dayStart) || !V.HHMM.test(d.dayEnd)) throw V.bad('Horaires invalides (HH:MM)');
  if (V.toMin(d.dayEnd) - V.toMin(d.dayStart) < 120) throw V.bad("La journée d'école doit durer au moins 2 heures");
  // On ne peut pas rétrécir la journée si des cours sortent des nouvelles bornes
  const out = await q(`select count(*)::int n from timetable_slots where school_id=$1 and deleted_at is null and (start_time < $2 or end_time > $3)`, [before.id, d.dayStart, d.dayEnd]);
  if (out.rows[0].n) throw new HttpError(409, `${out.rows[0].n} cours de l'emploi du temps sortent de ces horaires : déplacez-les d'abord`);
  const m = /^(\d{4})-(\d{4})$/.exec(d.currentYear || '');
  if (!m || +m[2] !== +m[1] + 1) throw V.bad('Année scolaire invalide (format 2026-2027)');
  if (d.terms) {
    if (!Array.isArray(d.terms) || d.terms.length !== 3) throw V.bad('Les 3 trimestres doivent être renseignés');
    let prevEnd = '';
    d.terms.forEach((t, i) => {
      V.isoDate(t, 'start', `Début du trimestre ${i + 1}`); V.isoDate(t, 'end', `Fin du trimestre ${i + 1}`);
      if (t.start >= t.end) throw V.bad(`Trimestre ${i + 1} : la fin doit être après le début`);
      if (t.start <= prevEnd) throw V.bad(`Le trimestre ${i + 1} doit commencer après la fin du précédent`);
      prevEnd = t.end;
    });
    if (+d.terms[0].start.slice(0, 4) !== +m[1] || +d.terms[2].end.slice(0, 4) !== +m[2]) throw V.bad(`Les trimestres doivent couvrir l'année ${d.currentYear}`);
  }
  await q(`update schools set name=$1, address=$2, phone=$3, email=$4, day_start=$5, day_end=$6, current_year=$7, terms=$8 where id=$9`,
    [d.name, d.address, d.phone, d.email, d.dayStart, d.dayEnd, d.currentYear, d.terms ? JSON.stringify(d.terms) : null, before.id]);
  await audit(req, 'Paramètres', before.id, 'UPDATE', publicSchool(before), d);
  res.json(d);
}));

// ───────── Calendrier scolaire ─────────
const TYPES = ['HOLIDAY', 'EXAM', 'MEETING', 'EVENT'];
r.use('/events', crud('school_events', {
  entity: 'Événement', order: 'start_date', read: ['ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'TEACHER', 'PARENT', 'STUDENT'],
  beforeSave: async (req, data, before) => {
    const d = { ...before, ...data };
    V.text(d, 'title', 'Titre', { min: 3, max: 100 });
    V.oneOf(d, 'type', 'Type', TYPES, { def: 'EVENT' });
    V.isoDate(d, 'startDate', 'Date de début');
    V.isoDate(d, 'endDate', 'Date de fin', { required: false });
    d.endDate = d.endDate || d.startDate;
    if (d.endDate < d.startDate) throw V.bad('La date de fin doit être après la date de début');
    if ((new Date(d.endDate) - new Date(d.startDate)) / 86400000 > 120) throw V.bad('Un événement ne peut pas dépasser 120 jours');
    if (!before || d.startDate !== before.startDate) V.assertNotPast(req, d.startDate, "La date de l'événement");
    V.text(d, 'note', 'Note', { required: false, max: 500 });
    const dup = await q(`select 1 from school_events where school_id=$1 and lower(title)=lower($2) and start_date=$3 and deleted_at is null and ($4::uuid is null or id<>$4)`, [req.user.schoolId, d.title, d.startDate, before?.id || null]).catch(() => ({ rows: [] }));
    if (dup.rows.length) throw new HttpError(409, 'Cet événement existe déjà à cette date');
    for (const k of ['title', 'type', 'startDate', 'endDate', 'note']) if (k in data || !before) data[k] = d[k];
  },
}));

// ───────── Rapports de direction ─────────
r.get('/reports/overview', auth, requireRole(...STAFF, 'DIRECTOR'), wrap(async (req, res) => {
  const sid = req.user.schoolId, year = req.school.currentYear;
  const classes = await rows(
    `select c.id, c.level, c.section, c.capacity, count(s.id)::int students from classes c
     left join students s on s.class_id=c.id and s.deleted_at is null and s.status='ACTIVE'
     where c.school_id=$1 and c.deleted_at is null and c.annee_scolaire=$2 group by c.id order by c.level, c.section`, [sid, year]);
  const absences = (await q(
    `select count(*)::int total, count(*) filter (where not justified)::int unjustified from absences where school_id=$1 and deleted_at is null and date > current_date - 30`, [sid])).rows[0];
  const topAbsent = await rows(
    `select s.first_name, s.last_name, count(*)::int n from absences a join students s on s.id=a.student_id
     where a.school_id=$1 and a.deleted_at is null and a.date > current_date - 30 group by s.id order by n desc limit 5`, [sid]);
  const fin = (await q(
    `select coalesce(sum(due),0)::float due, coalesce(sum(paid),0)::float paid, count(*) filter (where due - paid > 0.005)::int unpaid from (
       select coalesce((select sum(f.amount) from fee_items f where f.school_id=s.school_id and f.annee_scolaire=$2 and f.deleted_at is null and (f.level is null or f.level=c.level)),0) - coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.annee_scolaire=$2 and p.deleted_at is not null and p.status='PENDING' and p.fee_item_id is not null),0) due,
              coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.annee_scolaire=$2 and p.deleted_at is null and p.status='CONFIRMED'),0) paid
       from students s left join classes c on c.id=s.class_id where s.school_id=$1 and s.deleted_at is null and s.status='ACTIVE') t`, [sid, year])).rows[0];
  const averages = await rows(
    `select c.level, c.section, e.term, round(avg(g.score / e.max_score * 20)::numeric, 2)::float avg
     from grades g join evaluations e on e.id=g.evaluation_id join classes c on c.id=e.class_id
     where g.school_id=$1 and g.deleted_at is null and e.annee_scolaire=$2 group by c.id, e.term order by c.level, c.section, e.term`, [sid, year]);
  const teacherLoad = await rows(
    `select u.name, round(sum((substr(t.end_time,1,2)::int*60+substr(t.end_time,4,2)::int) - (substr(t.start_time,1,2)::int*60+substr(t.start_time,4,2)::int))/60.0, 1)::float hours
     from timetable_slots t join users u on u.id=t.teacher_id where t.school_id=$1 and t.deleted_at is null and t.annee_scolaire=$2 group by u.id order by u.name`, [sid, year]);
  const pending = (await q(`select count(*)::int n from students where school_id=$1 and deleted_at is null and status='PENDING'`, [sid])).rows[0].n;
  res.json({ classes, absences, topAbsent, finance: fin, averages, teacherLoad, pendingRegistrations: pending });
}));

// ───────── Exports CSV (Excel : séparateur « ; » + BOM) ─────────
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function sendCsv(res, name, header, data) {
  const lines = [header.join(';'), ...data.map((row) => row.map(csvCell).join(';'))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send('﻿' + lines.join('\r\n'));
}
r.get('/export/students.csv', auth, requireRole(...STAFF), wrap(async (req, res) => {
  const d = await rows(
    `select s.last_name, s.first_name, s.birth_date, s.gender, c.level || ' ' || c.section cls, s.status, u.name parent, u.email parent_email, u.phone parent_phone
     from students s left join classes c on c.id=s.class_id left join users u on u.id=s.parent_id where s.school_id=$1 and s.deleted_at is null order by s.last_name, s.first_name`, [req.user.schoolId]);
  sendCsv(res, 'eleves.csv', ['Nom', 'Prénom', 'Naissance', 'Genre', 'Classe', 'Statut', 'Parent', 'Email parent', 'Téléphone parent'], d.map((x) => [x.lastName, x.firstName, x.birthDate, x.gender, x.cls, x.status, x.parent, x.parentEmail, x.parentPhone]));
}));
r.get('/export/payments.csv', auth, requireRole(...STAFF), wrap(async (req, res) => {
  const d = await rows(
    `select p.receipt_no, p.paid_at, s.last_name, s.first_name, p.amount, p.method from payments p join students s on s.id=p.student_id
     where p.school_id=$1 and p.deleted_at is null and p.status='CONFIRMED' order by p.paid_at`, [req.user.schoolId]);
  sendCsv(res, 'paiements.csv', ['Reçu', 'Date', 'Nom', 'Prénom', 'Montant', 'Mode'], d.map((x) => [x.receiptNo, new Date(x.paidAt).toISOString().slice(0, 10), x.lastName, x.firstName, x.amount, x.method]));
}));
r.get('/export/absences.csv', auth, requireRole('ADMIN'), wrap(async (req, res) => {
  const d = await rows(
    `select a.date, s.last_name, s.first_name, a.justified, a.reason from absences a join students s on s.id=a.student_id
     where a.school_id=$1 and a.deleted_at is null order by a.date desc`, [req.user.schoolId]);
  sendCsv(res, 'absences.csv', ['Date', 'Nom', 'Prénom', 'Justifiée', 'Motif'], d.map((x) => [x.date, x.lastName, x.firstName, x.justified ? 'Oui' : 'Non', x.reason]));
}));

// ───────── Import CSV d'élèves (le parent est obligatoire sur chaque ligne) ─────────
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const sep = (text.split('\n')[0].match(/;/g) || []).length >= (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const out = []; let row = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out.filter((x) => x.some((c) => c.trim()));
}
// Colonnes : nom;prenom;naissance(AAAA-MM-JJ);genre(F/M);classe(ex. CE1 A);parent_nom;parent_email;parent_telephone
r.post('/import/students', auth, requireRole('ADMIN'), express.text({ type: '*/*', limit: '1mb' }), wrap(async (req, res) => {
  const table = parseCsv(String(req.body || ''));
  if (table.length < 2) throw V.bad('Fichier vide : une ligne d’en-tête puis les élèves');
  if (table.length > 501) throw V.bad('500 lignes maximum par import');
  const classes = await rows(`select id, level, section from classes where school_id=$1 and deleted_at is null and annee_scolaire=$2`, [req.user.schoolId, req.school.currentYear]);
  const created = []; const errors = []; const credentials = [];
  for (let i = 1; i < table.length; i++) {
    const [lastName, firstName, birthDate, gender, cls, pName, pEmail, pPhone] = table[i].map((x) => x.trim());
    try {
      const c = cls ? classes.find((x) => `${x.level} ${x.section}`.toLowerCase() === cls.toLowerCase()) : null;
      if (cls && !c) throw V.bad(`Classe « ${cls} » inconnue`);
      const out = await createStudent(req, { firstName, lastName, birthDate, gender: gender || undefined, classId: c?.id, status: c ? 'ACTIVE' : 'PENDING', parent: { name: pName, email: pEmail, phone: pPhone } });
      created.push(out.row.id);
      if (out.credentials) credentials.push({ ...out.credentials, parent: pName });
    } catch (e) { errors.push({ line: i + 1, error: e.message }); }
  }
  res.json({ imported: created.length, errors, credentials });
}));

// ───────── Documents PDF ─────────
function header(doc, school, title) {
  doc.fontSize(18).text(school.name, { align: 'center' });
  if (school.address || school.phone) doc.fontSize(10).fillColor('#555').text([school.address, school.phone].filter(Boolean).join(' — '), { align: 'center' }).fillColor('#000');
  doc.moveDown(2).fontSize(16).text(title, { align: 'center', underline: true }).moveDown(2).fontSize(12);
}
r.get('/documents/certificate/:studentId', auth, requireRole('ADMIN'), wrap(async (req, res) => {
  const st = await req.db('students').get(req.params.studentId);
  if (!st || st.status !== 'ACTIVE') throw new HttpError(404, 'Élève introuvable ou non inscrit');
  const cls = st.classId ? await req.db('classes').get(st.classId) : null;
  const doc = new PDFDocument({ margin: 60 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="certificat-${st.lastName}.pdf"`);
  doc.pipe(res);
  header(doc, req.school, 'CERTIFICAT DE SCOLARITÉ');
  const birth = st.birthDate ? V.frDate(st.birthDate) : '—';
  doc.text(`Nous soussignés, direction de ${req.school.name}, certifions que l'élève :`, { align: 'justify' }).moveDown();
  doc.font('Helvetica-Bold').text(`${st.firstName} ${st.lastName}`, { align: 'center' }).font('Helvetica').moveDown();
  doc.text(`né(e) le ${birth}, est régulièrement inscrit(e) dans notre établissement en classe de ${cls ? `${cls.level} ${cls.section}` : '—'} pour l'année scolaire ${req.school.currentYear}.`, { align: 'justify' }).moveDown();
  doc.text('Ce certificat est délivré à la demande de l’intéressé(e) pour servir et valoir ce que de droit.').moveDown(3);
  doc.text(`Fait le ${V.frDate(V.todayStr(req))}`, { align: 'right' }).moveDown().text('La direction', { align: 'right' });
  doc.end();
  await audit(req, 'Document', st.id, 'READ', null, { type: 'certificate' });
}));
r.get('/documents/class-list/:classId', auth, requireRole('ADMIN', 'TEACHER'), wrap(async (req, res) => {
  const cls = await req.db('classes').get(req.params.classId);
  if (!cls) throw new HttpError(404, 'Classe introuvable');
  await require('../access').assertTeacherOfClass(req, cls.id);
  const list = await rows(`select first_name, last_name, birth_date from students where school_id=$1 and class_id=$2 and deleted_at is null and status='ACTIVE' order by last_name, first_name`, [req.user.schoolId, cls.id]);
  const doc = new PDFDocument({ margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="liste-${cls.level}-${cls.section}.pdf"`);
  doc.pipe(res);
  header(doc, req.school, `LISTE DE CLASSE — ${cls.level} ${cls.section} (${cls.anneeScolaire})`);
  list.forEach((s, i) => doc.text(`${String(i + 1).padStart(2, '0')}.  ${s.lastName.toUpperCase()} ${s.firstName}${s.birthDate ? `   —   né(e) le ${V.frDate(s.birthDate)}` : ''}`));
  doc.moveDown().fontSize(10).text(`Effectif : ${list.length} / ${cls.capacity}`);
  doc.end();
}));

module.exports = r;
