const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

// Les colonnes DATE restent des chaînes « AAAA-MM-JJ » (pas de décalage de fuseau horaire)
require('pg').types.setTypeParser(1082, (v) => v);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const toCamel = (row) => row && Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v]));

const q = (text, params) => pool.query(text, params);
const rows = async (text, params) => (await q(text, params)).rows.map(toCamel);
const one = async (text, params) => (await rows(text, params))[0] || null;

async function migrate() {
  await q(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
}

// Colonnes autorisées par table (liste blanche → pas d'injection par noms de champs)
const colCache = {};
async function columns(table) {
  if (!colCache[table]) {
    const r = await q(
      `select column_name from information_schema.columns where table_schema='public' and table_name=$1`,
      [table]
    );
    colCache[table] = new Set(r.rows.map((x) => x.column_name));
  }
  return colCache[table];
}
const PROTECTED = new Set(['id', 'school_id', 'created_at', 'deleted_at']);

/**
 * Dépôt d'accès aux données SCOPÉ À UNE ÉCOLE.
 * Toute requête métier passe par ici : school_id est TOUJOURS ajouté au WHERE
 * et forcé à l'insertion. C'est la garantie d'isolation entre écoles.
 */
function repo(table, schoolId) {
  if (!schoolId) throw new Error('repo() sans schoolId interdit');
  const soft = ['users', 'classes', 'subjects', 'rooms', 'students', 'teacher_assignments', 'timetable_slots',
    'evaluations', 'grades', 'absences', 'fee_items', 'payments', 'homework', 'school_events', 'teacher_absences'].includes(table);

  const build = async (data, { forInsert } = {}) => {
    const cols = await columns(table);
    const out = {};
    for (const [k, v] of Object.entries(data || {})) {
      const c = snake(k);
      if (cols.has(c) && !PROTECTED.has(c) && v !== undefined) out[c] = v === '' ? null : v;
    }
    return out;
  };

  return {
    async list(filters = {}, { orderBy = 'created_at', limit = 500, extra = '', extraParams = [] } = {}) {
      const cols = await columns(table);
      const params = [schoolId];
      let where = 'school_id = $1' + (soft ? ' and deleted_at is null' : '');
      for (const [k, v] of Object.entries(filters)) {
        const c = snake(k);
        if (!cols.has(c) || v === undefined || v === '') continue;
        params.push(v);
        where += ` and ${c} = $${params.length}`;
      }
      if (extra) {
        where += ' and ' + extra.replace(/\$(\d+)/g, (_, n) => '$' + (params.length + Number(n)));
        params.push(...extraParams);
      }
      const ob = cols.has(snake(orderBy)) ? snake(orderBy) : 'id';
      return rows(`select * from ${table} where ${where} order by ${ob} desc limit ${Math.min(limit, 2000)}`, params);
    },
    get(id) {
      return one(`select * from ${table} where id = $1 and school_id = $2${soft ? ' and deleted_at is null' : ''}`, [id, schoolId]);
    },
    async insert(data) {
      const d = await build(data, { forInsert: true });
      d.school_id = schoolId;
      const keys = Object.keys(d);
      return one(
        `insert into ${table} (${keys.join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')}) returning *`,
        keys.map((k) => (typeof d[k] === 'object' && d[k] !== null && !(d[k] instanceof Date) ? JSON.stringify(d[k]) : d[k]))
      );
    },
    async update(id, data) {
      const d = await build(data);
      const keys = Object.keys(d);
      if (!keys.length) return this.get(id);
      return one(
        `update ${table} set ${keys.map((k, i) => `${k} = $${i + 1}`).join(',')}
         where id = $${keys.length + 1} and school_id = $${keys.length + 2}${soft ? ' and deleted_at is null' : ''} returning *`,
        [...keys.map((k) => (typeof d[k] === 'object' && d[k] !== null && !(d[k] instanceof Date) ? JSON.stringify(d[k]) : d[k])), id, schoolId]
      );
    },
    async remove(id) {
      if (soft) return one(`update ${table} set deleted_at = now() where id = $1 and school_id = $2 and deleted_at is null returning *`, [id, schoolId]);
      return one(`delete from ${table} where id = $1 and school_id = $2 returning *`, [id, schoolId]);
    },
  };
}

// Compte les lignes (non supprimées) d'une table qui référencent une valeur, dans l'école
async function countRefs(table, col, value, schoolId) {
  const soft = (await columns(table)).has('deleted_at');
  const r = await q(
    `select count(*)::int n from ${table} where ${snake(col)} = $1 and school_id = $2${soft ? ' and deleted_at is null' : ''}`,
    [value, schoolId]
  );
  return r.rows[0].n;
}

async function audit(req, entity, entityId, action, before, after) {
  await q(
    `insert into audit_logs (school_id, user_id, entity, entity_id, action, before, after) values ($1,$2,$3,$4,$5,$6,$7)`,
    [req.user?.schoolId || null, req.user?.id || null, entity, entityId, action,
     before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]
  );
}

module.exports = { pool, q, rows, one, repo, countRefs, audit, migrate, columns, toCamel, snake, camel };
