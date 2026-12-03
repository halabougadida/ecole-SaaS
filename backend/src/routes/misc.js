const express = require('express');
const { rows, q, one, audit } = require('../db');
const { auth, requireRole } = require('../auth');
const { wrap, HttpError } = require('../crud');
const { notify } = require('../notify');
const { teacherClassIds } = require('../access');

const r = express.Router();
r.use(auth);

// ───────── Annonces : immuables (pas de PUT/DELETE) ─────────
r.get('/announcements', wrap(async (req, res) => {
  const { role, schoolId } = req.user;
  res.json(await rows(
    `select a.*, u.name author_name from announcements a join users u on u.id=a.author_id
     where a.school_id=$1 ${role === 'ADMIN' ? '' : `and a.audience in ('ALL', $2)`} order by a.created_at desc limit 100`,
    role === 'ADMIN' ? [schoolId] : [schoolId, role]));
}));

r.post('/announcements', requireRole('ADMIN'), wrap(async (req, res) => {
  const { title, body, audience = 'ALL' } = req.body;
  if (!title || !body || !['ALL', 'PARENT', 'TEACHER', 'STUDENT'].includes(audience)) throw new HttpError(400, 'Titre, texte et audience valides requis');
  const a = await req.db('announcements').insert({ authorId: req.user.id, title, body, audience });
  await audit(req, 'Annonce', a.id, 'CREATE', null, a);
  const targets = await rows(`select id from users where school_id=$1 and deleted_at is null and id <> $2 ${audience === 'ALL' ? '' : 'and role=$3'}`,
    audience === 'ALL' ? [req.user.schoolId, req.user.id] : [req.user.schoolId, req.user.id, audience]);
  for (let i = 0; i < targets.length; i += 20) {
    await Promise.all(targets.slice(i, i + 20).map((t) => notify(req.user.schoolId, t.id, `Annonce : ${title}`, body, '/announcements')));
  }
  res.status(201).json(a);
}));
const immutable = (_req, res) => res.status(405).json({ error: 'Une annonce publiée est immuable : publiez une annonce corrective' });
r.put('/announcements/:id', immutable);
r.delete('/announcements/:id', immutable);

// ───────── Notifications ─────────
r.get('/notifications', wrap(async (req, res) => {
  const list = await rows(`select * from notifications where school_id=$1 and user_id=$2 order by created_at desc limit 50`, [req.user.schoolId, req.user.id]);
  res.json({ unread: list.filter((n) => !n.readAt).length, items: list });
}));
r.post('/notifications/read-all', wrap(async (req, res) => {
  await q(`update notifications set read_at=now() where school_id=$1 and user_id=$2 and read_at is null`, [req.user.schoolId, req.user.id]);
  res.json({ ok: true });
}));

// ───────── Journal d'audit (administration) ─────────
r.get('/audit', requireRole('ADMIN'), wrap(async (req, res) => {
  const { entity, action } = req.query;
  const params = [req.user.schoolId];
  let where = 'a.school_id=$1';
  if (entity) { params.push(entity); where += ` and a.entity=$${params.length}`; }
  if (action) { params.push(action); where += ` and a.action=$${params.length}`; }
  res.json(await rows(`select a.*, u.name user_name from audit_logs a left join users u on u.id=a.user_id where ${where} order by a.created_at desc limit 200`, params));
}));

// ───────── Tableau de bord ─────────
r.get('/dashboard', requireRole('ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'TEACHER'), wrap(async (req, res) => {
  const s = req.user.schoolId;
  if (req.user.role === 'TEACHER') { // chiffres limités à SES classes
    const ids = await teacherClassIds(req);
    const n = (await q(`select count(*)::int n from students where school_id=$1 and deleted_at is null and status='ACTIVE' and class_id = any($2)`, [s, ids])).rows[0].n;
    return res.json({ students: n, pending: 0, classes: ids.length, teachers: 0, collected: 0 });
  }
  res.json(await one(`select
    (select count(*)::int from students where school_id=$1 and deleted_at is null and status='ACTIVE') students,
    (select count(*)::int from students where school_id=$1 and deleted_at is null and status='PENDING') pending,
    (select count(*)::int from classes where school_id=$1 and deleted_at is null) classes,
    (select count(*)::int from users where school_id=$1 and deleted_at is null and role='TEACHER') teachers,
    (select coalesce(sum(amount),0)::float from payments where school_id=$1 and deleted_at is null and status='CONFIRMED' and annee_scolaire=$2) collected`, [s, req.school.currentYear]));
}));

module.exports = r;
