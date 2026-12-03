// Back-office SaaS : réservé au SUPER_ADMIN (propriétaire de la plateforme)
const express = require('express');
const crypto = require('crypto');
const { rows, one, q, pool, audit, repo } = require('../db');
const { auth, requireRole, hash } = require('../auth');
const { wrap, HttpError } = require('../crud');
const V = require('../validate');

const r = express.Router();
r.use(auth, requireRole('SUPER_ADMIN'));
const STATUSES = ['TRIAL', 'ACTIVE', 'SUSPENDED'];
const YEAR = /^(\d{4})-(\d{4})$/;
const log = (req, action, target, after) => audit(req, 'Plateforme', String(target || ''), action, null, after || null);

r.get('/stats', wrap(async (_req, res) => {
  res.json(await one(`select
    (select count(*)::int from schools) schools,
    (select count(*)::int from schools where status='ACTIVE') active,
    (select count(*)::int from schools where status='TRIAL') trial,
    (select count(*)::int from schools where status='SUSPENDED') suspended,
    (select count(*)::int from schools where created_at > now() - interval '30 days') new_schools,
    (select count(*)::int from schools where status='TRIAL' and trial_ends_at between now() and now() + interval '7 days') trial_ending,
    (select count(*)::int from students where deleted_at is null) students,
    (select count(*)::int from users where school_id is not null and deleted_at is null) users,
    (select coalesce(sum(p.price_monthly),0)::int from schools s join plans p on p.id=s.plan_id where s.status='ACTIVE') mrr`));
}));

r.get('/schools', wrap(async (_req, res) => {
  res.json(await rows(`select s.*, p.name plan_name, p.max_students, p.max_users,
    (select count(*)::int from students where school_id=s.id and deleted_at is null) students,
    (select count(*)::int from users where school_id=s.id and deleted_at is null) users
    from schools s left join plans p on p.id=s.plan_id order by s.created_at desc`));
}));

// Fiche détaillée d'une école (sans jamais exposer ses données élèves)
r.get('/schools/:id', wrap(async (req, res) => {
  const s = await one(`select s.*, p.name plan_name, p.max_students, p.max_users from schools s left join plans p on p.id=s.plan_id where s.id=$1`, [req.params.id]);
  if (!s) throw new HttpError(404, 'École introuvable');
  const count = async (sql) => (await q(sql, [s.id])).rows[0].n;
  res.json({
    ...s,
    admins: await rows(`select id, name, email, phone, created_at from users where school_id=$1 and role='ADMIN' and deleted_at is null order by created_at`, [s.id]),
    counts: {
      students: await count(`select count(*)::int n from students where school_id=$1 and deleted_at is null`),
      teachers: await count(`select count(*)::int n from users where school_id=$1 and role='TEACHER' and deleted_at is null`),
      parents: await count(`select count(*)::int n from users where school_id=$1 and role='PARENT' and deleted_at is null`),
      classes: await count(`select count(*)::int n from classes where school_id=$1 and deleted_at is null`),
    },
    lastActivity: (await q(`select max(created_at) m from audit_logs where school_id=$1`, [s.id])).rows[0].m,
  });
}));

// Création d'une école par le propriétaire (avec son administrateur)
r.post('/schools', wrap(async (req, res) => {
  const d = { ...req.body };
  V.text(d, 'name', "Nom de l'école", { min: 3, max: 100 });
  V.text(d, 'slug', 'Identifiant', { max: 40 });
  if (!/^[a-z0-9-]{3,40}$/.test(d.slug)) throw V.bad('Identifiant : 3-40 caractères (a-z, 0-9, -)');
  V.text(d, 'adminName', "Nom de l'administrateur", { min: 3, max: 100 });
  V.email(d, 'adminEmail', "Email de l'administrateur");
  const plan = d.planId ? await one(`select id from plans where id=$1`, [d.planId]) : await one(`select id from plans order by price_monthly limit 1`);
  if (d.planId && !plan) throw V.bad('Plan invalide');
  const school = await one(`insert into schools (name, slug, plan_id, status, trial_ends_at) values ($1,$2,$3,'TRIAL', now() + interval '30 days') returning *`,
    [d.name, d.slug, plan?.id || null]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Cet identifiant est déjà pris'); throw e; });
  const tempPassword = crypto.randomBytes(5).toString('hex');
  const admin = await repo('users', school.id).insert({ email: d.adminEmail, name: d.adminName, role: 'ADMIN', passwordHash: hash(tempPassword) });
  await log(req, 'CREATE_SCHOOL', school.id, { name: school.name, slug: school.slug });
  res.status(201).json({ school, admin: { id: admin.id, email: admin.email }, tempPassword });
}));

r.put('/schools/:id', wrap(async (req, res) => {
  const before = await one(`select * from schools where id=$1`, [req.params.id]);
  if (!before) throw new HttpError(404, 'École introuvable');
  const d = { ...req.body };
  if (d.status && !STATUSES.includes(d.status)) throw V.bad('Statut invalide');
  if (d.name !== undefined) V.text(d, 'name', "Nom de l'école", { min: 3, max: 100 });
  if (d.currentYear !== undefined) { const m = YEAR.exec(d.currentYear); if (!m || +m[2] !== +m[1] + 1) throw V.bad('Année scolaire invalide (2026-2027)'); }
  if (d.trialEndsAt) V.isoDate(d, 'trialEndsAt', "Fin d'essai");
  if (d.planId) {
    const p = await one(`select * from plans where id=$1`, [d.planId]);
    if (!p) throw V.bad('Plan invalide');
    // un plan plus petit que l'usage actuel est refusé
    const st = (await q(`select count(*)::int n from students where school_id=$1 and deleted_at is null`, [before.id])).rows[0].n;
    const us = (await q(`select count(*)::int n from users where school_id=$1 and deleted_at is null`, [before.id])).rows[0].n;
    if (st > p.maxStudents || us > p.maxUsers) throw new HttpError(409, `Le plan « ${p.name} » est trop petit pour l'école (${st} élèves, ${us} utilisateurs)`);
  }
  const row = await one(
    `update schools set status=coalesce($1,status), plan_id=coalesce($2,plan_id), name=coalesce($3,name),
     trial_ends_at=coalesce($4,trial_ends_at), current_year=coalesce($5,current_year) where id=$6 returning *`,
    [d.status || null, d.planId || null, d.name || null, d.trialEndsAt || null, d.currentYear || null, req.params.id]);
  await log(req, 'UPDATE_SCHOOL', row.id, { status: row.status, planId: row.planId, name: row.name });
  res.json(row);
}));

// Réinitialise le mot de passe d'un administrateur d'école (affiché une seule fois)
r.post('/schools/:id/reset-admin', wrap(async (req, res) => {
  const u = await one(`select * from users where id=$1 and school_id=$2 and role='ADMIN' and deleted_at is null`, [req.body.userId, req.params.id]);
  if (!u) throw new HttpError(404, 'Administrateur introuvable');
  const tempPassword = crypto.randomBytes(5).toString('hex');
  await q(`update users set password_hash=$1 where id=$2`, [hash(tempPassword), u.id]);
  await log(req, 'RESET_ADMIN', u.id, { email: u.email });
  res.json({ email: u.email, tempPassword });
}));

// Suppression définitive : l'identifiant de l'école doit être retapé
r.delete('/schools/:id', wrap(async (req, res) => {
  const s = await one(`select * from schools where id=$1`, [req.params.id]);
  if (!s) throw new HttpError(404, 'École introuvable');
  if (req.body?.confirmSlug !== s.slug) throw V.bad("Retapez l'identifiant de l'école pour confirmer la suppression définitive");
  const client = await pool.connect();
  try {
    await client.query('begin');
    const tables = (await client.query(`select distinct table_name from information_schema.columns where column_name='school_id' and table_schema='public' and table_name<>'schools'`)).rows.map((x) => x.table_name);
    let left = [...tables];
    for (let pass = 0; pass < 8 && left.length; pass++) { // ordre des clés étrangères : on réessaie jusqu'à vider
      const next = [];
      for (const t of left) {
        await client.query('savepoint sp');
        try { await client.query(`delete from ${t} where school_id=$1`, [s.id]); await client.query('release savepoint sp'); }
        catch { await client.query('rollback to savepoint sp'); next.push(t); }
      }
      left = next;
    }
    if (left.length) throw new Error('Suppression incomplète : ' + left.join(', '));
    await client.query(`delete from schools where id=$1`, [s.id]);
    await client.query('commit');
  } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
  await log(req, 'DELETE_SCHOOL', s.id, { name: s.name, slug: s.slug });
  res.json({ ok: true });
}));

// Diffusion : message à tous les administrateurs d'écoles actives / en essai
r.post('/broadcast', wrap(async (req, res) => {
  const d = { ...req.body };
  V.text(d, 'title', 'Titre', { min: 3, max: 100 });
  V.text(d, 'body', 'Message', { min: 3, max: 1000 });
  const admins = await rows(`select u.id, u.school_id from users u join schools s on s.id=u.school_id where u.role='ADMIN' and u.deleted_at is null and s.status in ('ACTIVE','TRIAL')`);
  for (const a of admins) await q(`insert into notifications (school_id, user_id, title, body) values ($1,$2,$3,$4)`, [a.schoolId, a.id, d.title, d.body]);
  await log(req, 'BROADCAST', '', { title: d.title, recipients: admins.length });
  res.json({ sent: admins.length });
}));

r.get('/logs', wrap(async (_req, res) => {
  res.json(await rows(`select a.id, a.action, a.entity_id, a.after, a.created_at, u.name actor from audit_logs a left join users u on u.id=a.user_id
    where a.entity='Plateforme' order by a.created_at desc limit 200`));
}));

// ───── Plans ─────
r.get('/plans', wrap(async (_req, res) => res.json(await rows(`select p.*, (select count(*)::int from schools s where s.plan_id=p.id) schools from plans p order by price_monthly`))));

function cleanPlan(d, partial) {
  if (!partial || d.name !== undefined) V.text(d, 'name', 'Nom du plan', { min: 2, max: 40 });
  if (!partial || d.priceMonthly !== undefined) V.num(d, 'priceMonthly', 'Prix mensuel', { min: 0, max: 100000, int: true, def: 0 });
  if (!partial || d.maxStudents !== undefined) V.num(d, 'maxStudents', "Maximum d'élèves", { min: 1, max: 100000, int: true, def: 100 });
  if (!partial || d.maxUsers !== undefined) V.num(d, 'maxUsers', "Maximum d'utilisateurs", { min: 1, max: 100000, int: true, def: 50 });
}
r.post('/plans', wrap(async (req, res) => {
  const d = { ...req.body }; cleanPlan(d, false);
  const row = await one(`insert into plans (name, price_monthly, max_students, max_users) values ($1,$2,$3,$4) returning *`, [d.name, d.priceMonthly, d.maxStudents, d.maxUsers])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Un plan porte déjà ce nom'); throw e; });
  await log(req, 'CREATE_PLAN', row.id, { name: row.name });
  res.status(201).json(row);
}));

r.put('/plans/:id', wrap(async (req, res) => {
  const d = { ...req.body }; cleanPlan(d, true);
  const row = await one(
    `update plans set name=coalesce($1,name), price_monthly=coalesce($2,price_monthly),
     max_students=coalesce($3,max_students), max_users=coalesce($4,max_users) where id=$5 returning *`,
    [d.name ?? null, d.priceMonthly ?? null, d.maxStudents ?? null, d.maxUsers ?? null, req.params.id])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Un plan porte déjà ce nom'); throw e; });
  if (!row) throw new HttpError(404, 'Plan introuvable');
  await log(req, 'UPDATE_PLAN', row.id, { name: row.name });
  res.json(row);
}));

r.delete('/plans/:id', wrap(async (req, res) => {
  const n = (await q(`select count(*)::int n from schools where plan_id=$1`, [req.params.id])).rows[0].n;
  if (n) throw new HttpError(409, `Plan utilisé par ${n} école(s)`);
  await q(`delete from plans where id=$1`, [req.params.id]);
  await log(req, 'DELETE_PLAN', req.params.id);
  res.json({ ok: true });
}));

module.exports = r;
