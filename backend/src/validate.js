// Règles de saisie partagées : chaque route les appelle avant d'écrire en base.
const { q, one } = require('./db');
const { HttpError } = require('./crud');

const bad = (msg, extra) => new HttpError(400, msg, extra);

// ───── Champs ─────
function text(data, key, label, { min = 1, max = 200, required = true } = {}) {
  let v = data[key];
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) throw bad(`${label} est obligatoire`);
    data[key] = null;
    return null;
  }
  v = String(v).trim().replace(/\s+/g, ' ');
  if (v.length < min) throw bad(`${label} : ${min} caractère(s) minimum`);
  if (v.length > max) throw bad(`${label} : ${max} caractères maximum`);
  data[key] = v;
  return v;
}
function num(data, key, label, { min = -Infinity, max = Infinity, int = false, required = true, def } = {}) {
  let v = data[key];
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) { data[key] = def; return def; }
    if (required) throw bad(`${label} est obligatoire`);
    return null;
  }
  v = Number(v);
  if (!Number.isFinite(v)) throw bad(`${label} doit être un nombre`);
  if (int && !Number.isInteger(v)) throw bad(`${label} doit être un nombre entier`);
  if (v < min || v > max) throw bad(`${label} doit être compris entre ${min} et ${max}`);
  data[key] = v;
  return v;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function email(data, key = 'email', label = 'Email') {
  const v = text(data, key, label, { max: 120 });
  if (!EMAIL.test(v)) throw bad(`${label} invalide`);
  data[key] = v.toLowerCase();
  return data[key];
}
function phone(data, key = 'phone', label = 'Téléphone', { required = false } = {}) {
  const v = text(data, key, label, { required, max: 25 });
  if (v === null) return null;
  const digits = v.replace(/[\s.-]/g, '');
  if (!/^\+?[0-9]{8,15}$/.test(digits)) throw bad(`${label} invalide (8 à 15 chiffres, « + » autorisé au début)`);
  data[key] = digits;
  return digits;
}
function isoDate(data, key, label, { required = true } = {}) {
  const v = data[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${label} est obligatoire`);
    data[key] = null;
    return null;
  }
  const s = String(v).slice(0, 10);
  const d = new Date(s + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw bad(`${label} : date invalide`);
  data[key] = s;
  return s;
}
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function oneOf(data, key, label, list, { required = true, def } = {}) {
  if (data[key] === undefined || data[key] === null || data[key] === '') {
    if (def !== undefined) { data[key] = def; return def; }
    if (required) throw bad(`${label} est obligatoire`);
    return null;
  }
  if (!list.includes(data[key])) throw bad(`${label} invalide`);
  return data[key];
}

// ───── Dates et calendrier ─────
const todayStr = (req) => new Intl.DateTimeFormat('en-CA', { timeZone: req.school?.timezone || 'Africa/Tunis' }).format(new Date());
const dateOf = (req, instant) => new Intl.DateTimeFormat('en-CA', { timeZone: req.school?.timezone || 'Africa/Tunis' }).format(new Date(instant));
const weekday = (dateStr) => new Date(dateStr + 'T12:00:00Z').getUTCDay(); // 0 = dimanche
const frDate = (s) => s.split('-').reverse().join('/');

async function holidayOn(req, dateStr) {
  return one(`select title from school_events where school_id=$1 and deleted_at is null and type='HOLIDAY' and start_date <= $2 and end_date >= $2 limit 1`, [req.user.schoolId, dateStr]);
}
// Jour d'école = ni dimanche, ni vacances/jour férié du calendrier
async function assertSchoolDay(req, dateStr, label) {
  if (weekday(dateStr) === 0) throw bad(`${label} : le dimanche n'est pas un jour d'école`);
  const h = await holidayOn(req, dateStr);
  if (h) throw bad(`${label} : le ${frDate(dateStr)} est un jour de congé au calendrier scolaire (« ${h.title} »)`);
}
function assertNotPast(req, dateStr, label) {
  if (dateStr < todayStr(req)) throw bad(`${label} ne peut pas être dans le passé (aujourd'hui : ${frDate(todayStr(req))})`);
}
function assertNotFuture(req, dateStr, label) {
  if (dateStr > todayStr(req)) throw bad(`${label} ne peut pas être dans le futur`);
}
// Si l'école a défini ses trimestres, la date doit tomber dans celui choisi
function assertInTerm(req, dateStr, term) {
  const t = req.school?.terms?.[term - 1];
  if (t?.start && t?.end && (dateStr < t.start || dateStr > t.end)) {
    throw bad(`La date doit être comprise dans le trimestre ${term} (du ${frDate(t.start)} au ${frDate(t.end)})`);
  }
}

// ───── Cohérence pédagogique ─────
// Une matière ne peut être évaluée / planifiée dans une classe que si un enseignant y est affecté
async function assertTaught(req, classId, subjectId, teacherId) {
  const r = await q(
    `select 1 from teacher_assignments where school_id=$1 and class_id=$2 and subject_id=$3 and deleted_at is null ${teacherId ? 'and teacher_id=$4' : ''}`,
    teacherId ? [req.user.schoolId, classId, subjectId, teacherId] : [req.user.schoolId, classId, subjectId]);
  if (!r.rows.length) {
    throw bad(teacherId
      ? "Cet enseignant n'est pas affecté à cette matière dans cette classe (Enseignants → Matières & classes)"
      : "Aucun enseignant n'est affecté à cette matière dans cette classe (Enseignants → Matières & classes)");
  }
}
async function assertLevelMatches(req, classId, subjectId) {
  const [c, s] = await Promise.all([req.db('classes').get(classId), req.db('subjects').get(subjectId)]);
  if (!c || !s) throw bad('Classe ou matière invalide');
  if (s.level && s.level.toLowerCase() !== c.level.toLowerCase()) throw bad(`La matière « ${s.name} » est réservée au niveau ${s.level} (classe ${c.level} ${c.section})`);
  return { cls: c, subject: s };
}
async function assertRole(req, userId, role, label) {
  const u = await req.db('users').get(userId);
  if (!u || u.role !== role) throw bad(`${label} invalide`);
  return u;
}

module.exports = {
  bad, text, num, email, phone, isoDate, oneOf, HHMM, toMin, fromMin,
  todayStr, dateOf, weekday, frDate, holidayOn, assertSchoolDay, assertNotPast, assertNotFuture, assertInTerm,
  assertTaught, assertLevelMatches, assertRole,
};
