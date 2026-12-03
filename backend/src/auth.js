const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { one, repo } = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
if (process.env.NODE_ENV === 'production' && SECRET === 'dev-secret-change-me') {
  throw new Error('JWT_SECRET doit être défini en production');
}

const sign = (u) => jwt.sign({ uid: u.id, sid: u.schoolId || null, role: u.role }, SECRET, { expiresIn: '12h' });
const hash = (pw) => bcrypt.hashSync(pw, 10);
const check = (pw, h) => bcrypt.compareSync(pw, h);

// Vérifie le jeton, charge l'utilisateur ET l'école depuis la base (jamais depuis le client)
async function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '') || req.query.token;
    if (!token) return res.status(401).json({ error: 'Non authentifié' });
    const p = jwt.verify(token, SECRET);
    const user = await one(
      `select id, school_id, email, name, role from users where id = $1 and deleted_at is null`, [p.uid]
    );
    if (!user) return res.status(401).json({ error: 'Utilisateur introuvable' });
    req.user = user;
    if (user.role !== 'SUPER_ADMIN') {
      const school = await one(`select * from schools where id = $1`, [user.schoolId]);
      if (!school) return res.status(403).json({ error: 'École introuvable' });
      const expired = school.status === 'TRIAL' && school.trialEndsAt && new Date(school.trialEndsAt) < new Date();
      if (school.status === 'SUSPENDED' || expired) {
        return res.status(402).json({ error: expired ? "Période d'essai terminée" : 'Abonnement suspendu' });
      }
      req.school = school;
      req.db = (table) => repo(table, user.schoolId); // accès scopé
    }
    next();
  } catch {
    res.status(401).json({ error: 'Jeton invalide' });
  }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Accès refusé' });

module.exports = { sign, hash, check, auth, requireRole };
