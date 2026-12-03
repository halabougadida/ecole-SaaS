const express = require('express');
const { one, q, repo, audit } = require('../db');
const { sign, hash, check, auth } = require('../auth');
const { wrap, HttpError } = require('../crud');

const r = express.Router();

// Connexion : { school: "slug", email, password }  — sans "school" = super admin plateforme
r.post('/login', wrap(async (req, res) => {
  const { school, email, password } = req.body;
  if (!email || !password) throw new HttpError(400, 'Email et mot de passe requis');
  let user;
  if (school) {
    const s = await one(`select id from schools where slug = $1`, [String(school).toLowerCase()]);
    if (!s) throw new HttpError(401, 'Identifiants invalides');
    user = await one(`select * from users where school_id=$1 and lower(email)=lower($2) and deleted_at is null`, [s.id, email]);
  } else {
    user = await one(`select * from users where school_id is null and lower(email)=lower($1) and deleted_at is null`, [email]);
  }
  if (!user || !check(password, user.passwordHash)) throw new HttpError(401, 'Identifiants invalides');
  await q(`update users set last_login_at = now() where id = $1`, [user.id]);
  res.json({ token: sign(user), user: { id: user.id, name: user.name, role: user.role, schoolId: user.schoolId } });
}));

// Inscription self-service d'une nouvelle école (SaaS) : crée l'école + son administrateur, essai 30 j
r.post('/register-school', wrap(async (req, res) => {
  const { schoolName, slug, adminName, email, password } = req.body;
  if (!schoolName || !slug || !adminName || !email || !password) throw new HttpError(400, 'Champs manquants');
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) throw new HttpError(400, 'Identifiant : 3-40 caractères (a-z, 0-9, -)');
  if (password.length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum');
  const plan = await one(`select id from plans order by price_monthly asc limit 1`);
  const school = await one(
    `insert into schools (name, slug, plan_id, status, trial_ends_at) values ($1,$2,$3,'TRIAL', now() + interval '30 days') returning *`,
    [schoolName, slug, plan?.id || null]
  ).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Cet identifiant est déjà pris'); throw e; });
  const admin = await repo('users', school.id).insert({ email, name: adminName, role: 'ADMIN', passwordHash: hash(password) });
  res.status(201).json({ token: sign(admin), school: { id: school.id, slug: school.slug } });
}));

r.get('/me', auth, wrap(async (req, res) => {
  res.json({ user: req.user, school: req.school ? { name: req.school.name, slug: req.school.slug, status: req.school.status, trialEndsAt: req.school.trialEndsAt, currentYear: req.school.currentYear, dayStart: req.school.dayStart, dayEnd: req.school.dayEnd, terms: req.school.terms } : null });
}));

r.post('/change-password', auth, wrap(async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const u = await one(`select * from users where id=$1`, [req.user.id]);
  if (!check(oldPassword || '', u.passwordHash) || !newPassword || newPassword.length < 8) throw new HttpError(400, 'Mot de passe invalide');
  await q(`update users set password_hash=$1 where id=$2`, [hash(newPassword), req.user.id]);
  res.json({ ok: true });
}));

module.exports = r;
