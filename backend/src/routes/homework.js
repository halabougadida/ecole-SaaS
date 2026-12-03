const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { rows, q, one, audit } = require('../db');
const { auth, requireRole } = require('../auth');
const { crud, wrap, HttpError } = require('../crud');
const { visibleStudentIds, assertTeacherOfClass, assertCanSeeStudent } = require('../access');
const { notify } = require('../notify');
const V = require('../validate');

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads');
const ALLOWED = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.txt', '.odt']);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _f, cb) => {
      const dir = path.join(UPLOAD_DIR, req.user.schoolId); // un dossier par école
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, f, cb) => cb(null, crypto.randomBytes(12).toString('hex') + path.extname(f.originalname).toLowerCase()),
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, f, cb) => (ALLOWED.has(path.extname(f.originalname).toLowerCase()) ? cb(null, true) : cb(new HttpError(400, 'Type de fichier non autorisé'))),
});
const fileRef = (req, f) => ({ name: f.originalname, url: `/api/files/${req.user.schoolId}/${f.filename}` });

// Utilisateurs à notifier pour une classe : élèves (comptes) + parents
async function classRecipients(schoolId, classId) {
  const r = await q(`select user_id, parent_id from students where school_id=$1 and class_id=$2 and deleted_at is null`, [schoolId, classId]);
  return [...new Set(r.rows.flatMap((x) => [x.user_id, x.parent_id]).filter(Boolean))];
}
const notifyAll = (schoolId, ids, title, body, link) => Promise.all(ids.map((id) => notify(schoolId, id, title, body, link)));

const hw = crud('homework', {
  entity: 'Devoir', write: ['ADMIN', 'TEACHER'], order: 'due_date',
  refs: [{ table: 'submissions', col: 'homeworkId', msg: "Des élèves ont déjà déposé un travail : confirmez pour supprimer" }],
  scope: async (req) => {
    const ids = await visibleStudentIds(req);
    return ids ? { extra: `class_id in (select class_id from students where id = any($1))`, extraParams: [ids] } : {};
  },
  beforeSave: async (req, data, before) => {
    const d = { ...before, ...data };
    if (!d.classId || !d.subjectId) throw V.bad('Classe et matière obligatoires');
    await assertTeacherOfClass(req, d.classId);
    const { cls } = await V.assertLevelMatches(req, d.classId, d.subjectId);
    V.text(d, 'title', 'Titre', { min: 3, max: 100 });
    V.text(d, 'description', 'Consignes', { required: false, max: 3000 });
    V.num(d, 'maxScore', 'Barème', { min: 1, max: 100, def: 20 });
    if (!d.dueDate || Number.isNaN(new Date(d.dueDate).getTime())) throw V.bad('Date de remise invalide');
    if (!before || new Date(d.dueDate).getTime() !== new Date(before.dueDate).getTime()) {
      if (new Date(d.dueDate) <= new Date()) throw V.bad('La date de remise doit être dans le futur');
      await V.assertSchoolDay(req, V.dateOf(req, d.dueDate), 'Date de remise');
    }
    const teacherId = req.user.role === 'TEACHER' ? req.user.id : (d.teacherId || before?.teacherId);
    if (!teacherId) throw V.bad('Enseignant obligatoire');
    await V.assertTaught(req, d.classId, d.subjectId, teacherId);
    data.anneeScolaire = cls.anneeScolaire;
    for (const k of ['title', 'description', 'maxScore']) if (k in data || !before) data[k] = d[k];
    if (!before) data.teacherId = req.user.role === 'TEACHER' ? req.user.id : data.teacherId || req.user.id;
    delete data.correctionUrl; // uniquement via l'upload dédié
  },
  // La correction n'est visible des élèves/parents qu'après la date de remise
  transformOut: (req, h) => (['STUDENT', 'PARENT'].includes(req.user.role) && h.correctionUrl && new Date(h.dueDate) > new Date() ? { ...h, correctionUrl: null } : h),
  afterCreate: async (req, h) => {
    await notifyAll(req.user.schoolId, await classRecipients(req.user.schoolId, h.classId), 'Nouveau devoir', h.title, `/homework/${h.id}`);
  },
});

// Pièces jointes du devoir / corrigé (enseignant)
async function ownHomework(req) {
  const h = await req.db('homework').get(req.params.id);
  if (!h) throw new HttpError(404, 'Devoir introuvable');
  await assertTeacherOfClass(req, h.classId);
  return h;
}
hw.post('/:id/attachments', requireRole('ADMIN', 'TEACHER'), upload.array('files', 5), wrap(async (req, res) => {
  const h = await ownHomework(req);
  const row = await req.db('homework').update(h.id, { attachments: [...h.attachments, ...req.files.map((f) => fileRef(req, f))] });
  await audit(req, 'Devoir', h.id, 'UPDATE', { attachments: h.attachments }, { attachments: row.attachments });
  res.json(row);
}));
hw.post('/:id/correction', requireRole('ADMIN', 'TEACHER'), upload.single('file'), wrap(async (req, res) => {
  const h = await ownHomework(req);
  if (!req.file) throw new HttpError(400, 'Fichier requis');
  const row = await req.db('homework').update(h.id, { correctionUrl: fileRef(req, req.file).url });
  await audit(req, 'Devoir', h.id, 'UPDATE', { correctionUrl: h.correctionUrl }, { correctionUrl: row.correctionUrl });
  await notifyAll(req.user.schoolId, await classRecipients(req.user.schoolId, h.classId), 'Correction disponible', h.title, `/homework/${h.id}`);
  res.json(row);
}));

// Dépôts : personnel → toute la classe ; élève/parent → leurs enfants
hw.get('/:id/submissions', wrap(async (req, res) => {
  const h = await req.db('homework').get(req.params.id);
  if (!h) throw new HttpError(404, 'Devoir introuvable');
  const ids = await visibleStudentIds(req);
  if (!ids) await assertTeacherOfClass(req, h.classId);
  const list = await rows(
    `select s.id student_id, s.first_name, s.last_name, sub.id, sub.files, sub.submitted_at, sub.score, sub.comment, sub.graded_at,
            exists(select 1 from homework_seen hs where hs.homework_id=$2 and hs.student_id=s.id and hs.school_id=$1) seen
     from students s left join submissions sub on sub.student_id=s.id and sub.homework_id=$2
     where s.school_id=$1 and s.class_id=$3 and s.deleted_at is null ${ids ? 'and s.id = any($4)' : ''}
     order by s.last_name`, ids ? [req.user.schoolId, h.id, h.classId, ids] : [req.user.schoolId, h.id, h.classId]);
  const late = new Date(h.dueDate) < new Date();
  res.json(list.map((x) => ({
    ...x,
    status: x.gradedAt ? 'NOTE' : x.submittedAt ? 'RENDU' : late ? 'EN_RETARD' : 'NON_RENDU',
    // note et commentaire visibles seulement une fois publiés (gradedAt)
    ...(x.gradedAt || !['STUDENT', 'PARENT'].includes(req.user.role) ? {} : { score: null, comment: null }),
  })));
}));

// Dépôt / remplacement par l'élève, tant que la date de remise n'est pas dépassée
hw.put('/:id/submission', requireRole('STUDENT'), upload.array('files', 5), wrap(async (req, res) => {
  const h = await req.db('homework').get(req.params.id);
  const [sid] = await visibleStudentIds(req);
  const st = sid && (await req.db('students').get(sid));
  if (!h || !st || st.classId !== h.classId) throw new HttpError(404, 'Devoir introuvable');
  if (new Date(h.dueDate) < new Date()) throw new HttpError(403, 'La date de remise est dépassée');
  if (!req.files?.length) throw new HttpError(400, 'Au moins un fichier requis');
  const files = req.files.map((f) => fileRef(req, f));
  const row = await one(
    `insert into submissions (school_id, homework_id, student_id, files) values ($1,$2,$3,$4)
     on conflict (homework_id, student_id) do update set files=excluded.files, submitted_at=now()
       where submissions.graded_at is null returning *`,
    [req.user.schoolId, h.id, st.id, JSON.stringify(files)]);
  if (!row) throw new HttpError(403, 'Travail déjà noté : modification impossible');
  await audit(req, 'Dépôt', row.id, 'UPDATE', null, { homeworkId: h.id, files });
  await notify(req.user.schoolId, h.teacherId, 'Travail déposé', `${st.firstName} ${st.lastName} — ${h.title}`, `/homework/${h.id}`);
  res.json(row);
}));

// Notation par l'enseignant (publie note + commentaire)
hw.put('/:id/grade/:studentId', requireRole('ADMIN', 'TEACHER'), wrap(async (req, res) => {
  const h = await ownHomework(req);
  const score = Number(req.body.score);
  if (!Number.isFinite(score) || score < 0 || score > h.maxScore) throw new HttpError(400, `Note invalide (0 à ${h.maxScore})`);
  const st = await req.db('students').get(req.params.studentId);
  if (!st || st.classId !== h.classId) throw new HttpError(400, 'Élève invalide');
  const row = await one(
    `insert into submissions (school_id, homework_id, student_id, files, score, comment, graded_at, submitted_at)
     values ($1,$2,$3,'[]',$4,$5,now(),null)
     on conflict (homework_id, student_id) do update set score=$4, comment=$5, graded_at=now() returning *`,
    [req.user.schoolId, h.id, st.id, score, req.body.comment || null]);
  await audit(req, 'Dépôt', row.id, 'UPDATE', null, { score, comment: req.body.comment });
  await notifyAll(req.user.schoolId, [st.userId, st.parentId].filter(Boolean), 'Devoir noté', `${h.title} : ${score}/${h.maxScore}`, `/homework/${h.id}`);
  res.json(row);
}));

// Marquage « vu » par le parent
hw.post('/:id/seen', requireRole('PARENT'), wrap(async (req, res) => {
  const h = await req.db('homework').get(req.params.id);
  if (!h) throw new HttpError(404, 'Devoir introuvable');
  const ids = await visibleStudentIds(req);
  const kids = await rows(`select id from students where school_id=$1 and class_id=$2 and id = any($3)`, [req.user.schoolId, h.classId, ids]);
  for (const k of kids) {
    await q(`insert into homework_seen (school_id, homework_id, student_id, parent_id) values ($1,$2,$3,$4) on conflict do nothing`, [req.user.schoolId, h.id, k.id, req.user.id]);
  }
  res.json({ ok: true });
}));

// Téléchargement de fichiers : authentifié ET limité à l'école de l'utilisateur
const files = express.Router();
files.get('/:schoolId/:name', auth, wrap(async (req, res) => {
  if (req.params.schoolId !== req.user.schoolId) throw new HttpError(403, 'Accès refusé');
  const name = path.basename(req.params.name);
  const full = path.join(UPLOAD_DIR, req.user.schoolId, name);
  if (!fs.existsSync(full)) throw new HttpError(404, 'Fichier introuvable');
  res.sendFile(full);
}));

module.exports = { homework: hw, files, upload, fileRef };
