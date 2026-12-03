const express = require('express');
const { rows, q, one, audit } = require('../db');
const { auth, requireRole } = require('../auth');
const { wrap, HttpError } = require('../crud');
const { assertCanSeeStudent, assertTeacherOfClass } = require('../access');
const { bulletinPdf } = require('../pdf');
const V = require('../validate');

const r = express.Router();
r.use(auth);

// Liste des notes d'une évaluation (personnel)
r.get('/evaluation/:id', requireRole('ADMIN', 'TEACHER'), wrap(async (req, res) => {
  const ev = await req.db('evaluations').get(req.params.id);
  if (!ev) throw new HttpError(404, 'Évaluation introuvable');
  await assertTeacherOfClass(req, ev.classId);
  res.json(await rows(
    `select s.id student_id, s.first_name, s.last_name, g.id grade_id, g.score, g.comment
     from students s left join grades g on g.student_id=s.id and g.evaluation_id=$3 and g.deleted_at is null
     where s.school_id=$1 and s.class_id=$2 and s.deleted_at is null order by s.last_name, s.first_name`,
    [req.user.schoolId, ev.classId, ev.id]));
}));

// Saisie / modification en masse : { grades: [{ studentId, score, comment }] }  (score null → supprime la note)
r.put('/evaluation/:id', requireRole('ADMIN', 'TEACHER'), wrap(async (req, res) => {
  const ev = await req.db('evaluations').get(req.params.id);
  if (!ev) throw new HttpError(404, 'Évaluation introuvable');
  await assertTeacherOfClass(req, ev.classId);
  if (ev.date > V.todayStr(req)) throw new HttpError(400, `Cette évaluation a lieu le ${V.frDate(ev.date)} : les notes ne peuvent pas être saisies avant`);
  const list = req.body.grades;
  if (!Array.isArray(list)) throw new HttpError(400, 'grades[] requis');
  const classStudents = new Set((await q(`select id from students where school_id=$1 and class_id=$2 and deleted_at is null`, [req.user.schoolId, ev.classId])).rows.map((x) => x.id));
  let saved = 0;
  for (const g of list) {
    if (!classStudents.has(g.studentId)) throw new HttpError(400, 'Élève hors de la classe');
    const existing = await one(`select * from grades where evaluation_id=$1 and student_id=$2 and school_id=$3 and deleted_at is null`, [ev.id, g.studentId, req.user.schoolId]);
    if (g.score === null || g.score === '' || g.score === undefined) {
      if (existing) {
        await q(`update grades set deleted_at=now() where id=$1 and school_id=$2`, [existing.id, req.user.schoolId]);
        await audit(req, 'Note', existing.id, 'DELETE', existing, null);
        saved++;
      }
      continue;
    }
    const score = Number(g.score);
    if (!Number.isFinite(score) || score < 0 || score > ev.maxScore) throw new HttpError(400, `Note invalide (0 à ${ev.maxScore})`);
    if (existing) {
      const row = await one(`update grades set score=$1, comment=$2 where id=$3 and school_id=$4 returning *`, [score, g.comment || null, existing.id, req.user.schoolId]);
      await audit(req, 'Note', row.id, 'UPDATE', existing, row);
    } else {
      const row = await req.db('grades').insert({ evaluationId: ev.id, studentId: g.studentId, score, comment: g.comment, anneeScolaire: ev.anneeScolaire });
      await audit(req, 'Note', row.id, 'CREATE', null, row);
    }
    saved++;
  }
  res.json({ saved });
}));

// Moyennes : par matière = moyenne des notes ramenées sur 20 ; générale = pondérée par les coefficients
async function computeReport(req, studentId, term, year) {
  const st = await assertCanSeeStudent(req, studentId);
  const y = year || req.school.currentYear;
  const data = await rows(
    `select sub.id subject_id, sub.name, sub.coefficient,
            avg(g.score / nullif(e.max_score,0) * 20) average, count(g.id)::int n
     from evaluations e
     join subjects sub on sub.id = e.subject_id
     left join grades g on g.evaluation_id=e.id and g.student_id=$2 and g.deleted_at is null
     where e.school_id=$1 and e.class_id=$3 and e.annee_scolaire=$4 and e.deleted_at is null
       ${term ? 'and e.term=$5' : ''}
     group by sub.id, sub.name, sub.coefficient order by sub.name`,
    term ? [req.user.schoolId, studentId, st.classId, y, term] : [req.user.schoolId, studentId, st.classId, y]);
  const graded = data.filter((s) => s.average != null);
  const coefSum = graded.reduce((a, s) => a + s.coefficient, 0);
  const general = coefSum ? graded.reduce((a, s) => a + s.average * s.coefficient, 0) / coefSum : null;
  const cls = st.classId ? await req.db('classes').get(st.classId) : null;
  return { student: st, className: cls ? `${cls.level} ${cls.section}` : null, term: term || null, year: y, subjects: data, general };
}

r.get('/report/:studentId', wrap(async (req, res) => {
  res.json(await computeReport(req, req.params.studentId, Number(req.query.term) || 0, req.query.year));
}));

r.get('/bulletin/:studentId', wrap(async (req, res) => {
  const rep = await computeReport(req, req.params.studentId, Number(req.query.term) || 0, req.query.year);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="bulletin-${rep.student.lastName}.pdf"`);
  bulletinPdf(res, { school: req.school, ...rep });
}));

// Notes détaillées d'un élève (parent / élève / personnel)
r.get('/student/:studentId', wrap(async (req, res) => {
  await assertCanSeeStudent(req, req.params.studentId);
  res.json(await rows(
    `select g.id, g.score, g.comment, e.title, e.term, e.date, e.max_score, sub.name subject_name
     from grades g join evaluations e on e.id=g.evaluation_id join subjects sub on sub.id=e.subject_id
     where g.school_id=$1 and g.student_id=$2 and g.deleted_at is null order by e.date desc`,
    [req.user.schoolId, req.params.studentId]));
}));

module.exports = r;
