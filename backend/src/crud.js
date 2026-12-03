const express = require('express');
const { auth, requireRole } = require('./auth');
const { countRefs, audit, columns, q } = require('./db');

const SCHOOL_ROLES = ['ADMIN', 'DIRECTOR', 'TEACHER', 'PARENT', 'STUDENT', 'ACCOUNTANT'];

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

// Enveloppe async : toute erreur → réponse JSON propre
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
  if (e.code === '23505') return res.status(409).json({ error: 'Valeur déjà existante' });
  if (e.code === '23503') return res.status(409).json({ error: 'Référence invalide' });
  if (e.code === '22P02') return res.status(400).json({ error: 'Valeur invalide' });
  console.error(e);
  res.status(500).json({ error: 'Erreur serveur' });
});

/**
 * CRUD générique : Ajouter / Modifier / Supprimer sur une entité, avec
 *  - RBAC (read / write)
 *  - isolation école (via req.db → repo scopé)
 *  - journalisation des modifications (avant/après)
 *  - suppression logique + contrôle des références (confirmation explicite possible)
 *  - année scolaire par défaut = année courante de l'école
 */
// Défense en profondeur : toute clé étrangère fournie doit pointer vers une ligne de LA MÊME école
const FK_TABLES = { classId: 'classes', subjectId: 'subjects', roomId: 'rooms', teacherId: 'users', parentId: 'users', userId: 'users', studentId: 'students', evaluationId: 'evaluations', homeworkId: 'homework' };
async function checkForeignKeys(req, data) {
  for (const [k, t] of Object.entries(FK_TABLES)) {
    if (!data[k]) continue;
    const r = await q(`select 1 from ${t} where id = $1 and school_id = $2`, [data[k], req.user.schoolId]).catch(() => ({ rows: [] }));
    if (!r.rows.length) throw new HttpError(400, 'Référence invalide');
  }
}

function crud(table, opts = {}) {
  const {
    entity = table, read = SCHOOL_ROLES, write = ['ADMIN'], refs = [],
    scope, beforeSave, afterCreate, beforeCreate, transformOut = (_req, x) => x, order = 'created_at',
  } = opts;
  const r = express.Router();
  r.use(auth);

  // La portée (parent → ses enfants, enseignant → ses classes…) s'applique aussi aux accès par identifiant
  const assertInScope = async (req) => {
    if (!scope) return;
    const s = await scope(req);
    if (!s.extra && !s.filters) return;
    const hit = await req.db(table).list({ id: req.params.id, ...(s.filters || {}) }, { extra: s.extra, extraParams: s.extraParams, limit: 1 });
    if (!hit.length) throw new HttpError(404, 'Introuvable');
  };

  r.get('/', requireRole(...read), wrap(async (req, res) => {
    const s = scope ? await scope(req) : {};
    const { limit, ...filters } = req.query;
    const list = await req.db(table).list({ ...filters, ...(s.filters || {}) }, { orderBy: order, extra: s.extra, extraParams: s.extraParams, limit: Number(limit) || 500 });
    res.json(list.map((x) => transformOut(req, x)));
  }));

  r.get('/:id', requireRole(...read), wrap(async (req, res) => {
    await assertInScope(req);
    const row = await req.db(table).get(req.params.id);
    if (!row) throw new HttpError(404, 'Introuvable');
    if (opts.canRead && !(await opts.canRead(req, row))) throw new HttpError(403, 'Accès refusé');
    res.json(transformOut(req, row));
  }));

  r.post('/', requireRole(...write), wrap(async (req, res) => {
    const data = { ...req.body };
    if ((await columns(table)).has('annee_scolaire') && !data.anneeScolaire) data.anneeScolaire = req.school.currentYear;
    await checkForeignKeys(req, data);
    if (beforeCreate) await beforeCreate(req, data);
    if (beforeSave) await beforeSave(req, data, null);
    const row = await req.db(table).insert(data);
    await audit(req, entity, row.id, 'CREATE', null, row);
    if (afterCreate) await afterCreate(req, row);
    res.status(201).json(row);
  }));

  r.put('/:id', requireRole(...write), wrap(async (req, res) => {
    await assertInScope(req);
    const before = await req.db(table).get(req.params.id);
    if (!before) throw new HttpError(404, 'Introuvable');
    const data = { ...req.body };
    await checkForeignKeys(req, data);
    if (beforeSave) await beforeSave(req, data, before);
    const row = await req.db(table).update(req.params.id, data);
    await audit(req, entity, row.id, 'UPDATE', before, row);
    res.json(row);
  }));

  r.delete('/:id', requireRole(...write), wrap(async (req, res) => {
    await assertInScope(req);
    const before = await req.db(table).get(req.params.id);
    if (!before) throw new HttpError(404, 'Introuvable');
    if (req.query.confirm !== 'true') {
      for (const ref of refs) {
        const n = await countRefs(ref.table, ref.col, before.id, req.user.schoolId);
        if (n > 0) throw new HttpError(409, ref.msg || `Utilisé par ${n} enregistrement(s) (${ref.table})`, { needsConfirm: true, count: n });
      }
    }
    await req.db(table).remove(req.params.id);
    await audit(req, entity, before.id, 'DELETE', before, null);
    res.json({ ok: true });
  }));

  return r;
}

module.exports = { crud, wrap, HttpError, SCHOOL_ROLES };
