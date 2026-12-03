const { q, one } = require('./db');
const { HttpError } = require('./crud');

// Élèves visibles par l'utilisateur : parent → ses enfants, élève → lui-même, personnel → tous (de son école)
async function visibleStudentIds(req) {
  const { role, id, schoolId } = req.user;
  if (role === 'PARENT') return (await q(`select id from students where school_id=$1 and parent_id=$2 and deleted_at is null`, [schoolId, id])).rows.map((r) => r.id);
  if (role === 'STUDENT') return (await q(`select id from students where school_id=$1 and user_id=$2 and deleted_at is null`, [schoolId, id])).rows.map((r) => r.id);
  return null; // null = pas de restriction
}

// Comme visibleStudentIds, mais un enseignant est limité aux élèves de SES classes
async function scopedStudentIds(req) {
  if (req.user.role !== 'TEACHER') return visibleStudentIds(req);
  const classes = await teacherClassIds(req);
  return (await q(`select id from students where school_id=$1 and class_id = any($2) and deleted_at is null`, [req.user.schoolId, classes])).rows.map((r) => r.id);
}

async function assertCanSeeStudent(req, studentId) {
  const st = await one(`select * from students where id=$1 and school_id=$2 and deleted_at is null`, [studentId, req.user.schoolId]);
  if (!st) throw new HttpError(404, 'Élève introuvable');
  const ids = await scopedStudentIds(req);
  if (ids && !ids.includes(studentId)) throw new HttpError(403, 'Accès refusé');
  return st;
}

// Classes d'un enseignant : titulaire ou affecté via une matière
async function teacherClassIds(req) {
  const r = await q(
    `select id from classes where school_id=$1 and teacher_id=$2 and deleted_at is null
     union select class_id from teacher_assignments where school_id=$1 and teacher_id=$2 and deleted_at is null`,
    [req.user.schoolId, req.user.id]);
  return r.rows.map((x) => x.id);
}

async function assertTeacherOfClass(req, classId) {
  if (req.user.role === 'ADMIN') return;
  const ids = await teacherClassIds(req);
  if (!ids.includes(classId)) throw new HttpError(403, "Vous n'êtes pas affecté à cette classe");
}

module.exports = { scopedStudentIds, visibleStudentIds, assertCanSeeStudent, teacherClassIds, assertTeacherOfClass };
