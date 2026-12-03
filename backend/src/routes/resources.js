const express = require('express');
const crypto = require('crypto');
const { rows, one, q, countRefs, audit } = require('../db');
const { auth, requireRole, hash } = require('../auth');
const { crud, wrap, HttpError } = require('../crud');
const { visibleStudentIds, scopedStudentIds, assertTeacherOfClass, assertCanSeeStudent, teacherClassIds } = require('../access');
const { notify } = require('../notify');
const V = require('../validate');
const { validateStudent, createStudent, RELATIONS } = require('../studentsLogic');

// Valide la fiche complète (valeurs existantes + modifications) puis recopie les valeurs nettoyées dans `data`
const checked = (fn) => async (req, data, before) => {
  const d = { ...(before || {}), ...data };
  await fn(req, d, before);
  for (const k of Object.keys(d)) if (k in data || !before) data[k] = d[k];
};
const YEAR = /^(\d{4})-(\d{4})$/;
function assertYear(d) {
  const m = YEAR.exec(d.anneeScolaire || '');
  if (!m || Number(m[2]) !== Number(m[1]) + 1) throw V.bad("Année scolaire invalide (format 2026-2027)");
}

const router = express.Router();

// Restreint une liste aux élèves visibles (parent → ses enfants, élève → lui-même)
const byStudents = (col = 'id') => async (req) => {
  const ids = await scopedStudentIds(req);
  return ids ? { extra: `${col} = any($1)`, extraParams: [ids] } : {};
};

// ───────── Classes ─────────
router.use('/classes', crud('classes', {
  entity: 'Classe',
  beforeSave: checked(async (req, d, before) => {
    V.text(d, 'level', 'Niveau', { max: 30 });
    V.text(d, 'section', 'Section', { max: 10 });
    V.num(d, 'capacity', 'Capacité', { min: 1, max: 40, int: true, def: 30 });
    assertYear(d);
    if (d.teacherId) {
      await V.assertRole(req, d.teacherId, 'TEACHER', 'Enseignant titulaire');
      const other = await q(`select level, section from classes where school_id=$1 and teacher_id=$2 and annee_scolaire=$3 and deleted_at is null and ($4::uuid is null or id<>$4)`,
        [req.user.schoolId, d.teacherId, d.anneeScolaire, before?.id || null]);
      if (other.rows.length) throw new HttpError(409, `Cet enseignant est déjà titulaire de la classe ${other.rows[0].level} ${other.rows[0].section}`);
    }
    const dup = await q(`select 1 from classes where school_id=$1 and lower(level)=lower($2) and lower(section)=lower($3) and annee_scolaire=$4 and deleted_at is null and ($5::uuid is null or id<>$5)`,
      [req.user.schoolId, d.level, d.section, d.anneeScolaire, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, `La classe ${d.level} ${d.section} existe déjà pour ${d.anneeScolaire}`);
    if (before) {
      const n = await countRefs('students', 'classId', before.id, req.user.schoolId);
      if (d.capacity < n) throw V.bad(`Capacité trop basse : la classe compte déjà ${n} élève(s)`);
    }
  }),
  scope: async (req) => (req.user.role === 'TEACHER' ? { extra: 'id = any($1)', extraParams: [await teacherClassIds(req)] } : {}),
  refs: [
    { table: 'students', col: 'classId', msg: 'Des élèves sont encore affectés à cette classe : réaffectez-les ou confirmez' },
    { table: 'timetable_slots', col: 'classId', msg: "Des créneaux d'emploi du temps utilisent cette classe" },
  ],
}));

// ───────── Matières ─────────
router.use('/subjects', crud('subjects', {
  entity: 'Matière',
  beforeSave: checked(async (req, d, before) => {
    V.text(d, 'name', 'Nom de la matière', { max: 60 });
    V.num(d, 'coefficient', 'Coefficient', { min: 0.5, max: 10, def: 1 });
    V.text(d, 'level', 'Niveau', { required: false, max: 30 });
    const dup = await q(`select 1 from subjects where school_id=$1 and lower(name)=lower($2) and coalesce(lower(level),'')=coalesce(lower($3),'') and deleted_at is null and ($4::uuid is null or id<>$4)`,
      [req.user.schoolId, d.name, d.level, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, 'Cette matière existe déjà');
  }),
  refs: [
    { table: 'evaluations', col: 'subjectId', msg: 'Des évaluations/notes sont rattachées à cette matière' },
    { table: 'teacher_assignments', col: 'subjectId', msg: 'Des enseignants sont affectés à cette matière' },
  ],
}));

// ───────── Salles ─────────
router.use('/rooms', crud('rooms', {
  entity: 'Salle',
  beforeSave: checked(async (req, d, before) => {
    V.text(d, 'name', 'Nom de la salle', { max: 40 });
    V.num(d, 'capacity', 'Capacité', { min: 1, max: 200, int: true, def: 30 });
    const dup = await q(`select 1 from rooms where school_id=$1 and lower(name)=lower($2) and deleted_at is null and ($3::uuid is null or id<>$3)`, [req.user.schoolId, d.name, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, 'Une salle porte déjà ce nom');
    if (before && d.available === false && before.available !== false) {
      const n = await countRefs('timetable_slots', 'roomId', before.id, req.user.schoolId);
      if (n && !d.force) throw new HttpError(409, `Cette salle est utilisée par ${n} créneau(x) de l'emploi du temps`, { needsConfirm: true });
    }
    delete d.force;
  }),
  refs: [{ table: 'timetable_slots', col: 'roomId', msg: "Cette salle est utilisée dans l'emploi du temps" }],
}));

// ───────── Affectations enseignant ↔ matière ↔ classe ─────────
router.use('/assignments', crud('teacher_assignments', {
  entity: 'Affectation', read: ['ADMIN', 'DIRECTOR', 'TEACHER'],
  beforeSave: checked(async (req, d, before) => {
    if (!d.teacherId || !d.subjectId || !d.classId) throw V.bad('Enseignant, matière et classe sont obligatoires');
    await V.assertRole(req, d.teacherId, 'TEACHER', 'Enseignant');
    const { cls } = await V.assertLevelMatches(req, d.classId, d.subjectId);
    d.anneeScolaire = cls.anneeScolaire;
    // Une matière d'une classe n'a qu'un seul enseignant
    const dup = await q(
      `select u.name, ta.teacher_id from teacher_assignments ta join users u on u.id = ta.teacher_id
       where ta.school_id=$1 and ta.subject_id=$2 and ta.class_id=$3 and ta.deleted_at is null and ($4::uuid is null or ta.id <> $4)`,
      [req.user.schoolId, d.subjectId, d.classId, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, dup.rows[0].teacher_id === d.teacherId ? 'Cette affectation existe déjà' : `Cette matière est déjà enseignée dans cette classe par ${dup.rows[0].name}`);
  }),
}));

// ───────── Grille tarifaire ─────────
router.use('/fee-items', crud('fee_items', {
  entity: 'Tarif', write: ['ADMIN', 'ACCOUNTANT'], read: ['ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'PARENT'],
  beforeSave: checked(async (req, d, before) => {
    V.text(d, 'label', 'Libellé', { min: 3, max: 80 });
    V.num(d, 'amount', 'Montant', { min: 0.01, max: 100000 });
    V.text(d, 'level', 'Niveau', { required: false, max: 30 });
    assertYear(d);
    const dup = await q(`select 1 from fee_items where school_id=$1 and lower(label)=lower($2) and coalesce(lower(level),'')=coalesce(lower($3),'') and annee_scolaire=$4 and deleted_at is null and ($5::uuid is null or id<>$5)`,
      [req.user.schoolId, d.label, d.level, d.anneeScolaire, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, 'Ce tarif existe déjà');
  }),
}));

// ───────── Absences (le parent peut justifier) ─────────
const absences = crud('absences', {
  entity: 'Absence', write: ['ADMIN', 'TEACHER'], scope: byStudents('student_id'),
  beforeSave: checked(async (req, d, before) => {
    if (!d.studentId) throw V.bad('Élève obligatoire');
    const st = await assertCanSeeStudent(req, d.studentId);
    if (st.status !== 'ACTIVE' || !st.classId) throw V.bad("Cet élève n'est pas inscrit dans une classe");
    V.isoDate(d, 'date', "Date de l'absence");
    V.assertNotFuture(req, d.date, "La date de l'absence");
    await V.assertSchoolDay(req, d.date, "Date de l'absence");
    V.text(d, 'reason', 'Motif', { required: false, max: 200 });
    d.justified = !!d.justified;
    const dup = await q(`select 1 from absences where school_id=$1 and student_id=$2 and date=$3 and deleted_at is null and ($4::uuid is null or id<>$4)`, [req.user.schoolId, d.studentId, d.date, before?.id || null]);
    if (dup.rows.length) throw new HttpError(409, 'Une absence est déjà enregistrée pour cet élève à cette date');
  }),
});
absences.put('/:id/justify', requireRole('PARENT'), wrap(async (req, res) => {
  const ids = await visibleStudentIds(req);
  const a = await req.db('absences').get(req.params.id);
  if (!a || !ids.includes(a.studentId)) throw new HttpError(404, 'Introuvable');
  const row = await req.db('absences').update(a.id, { justified: true, reason: req.body.reason || a.reason });
  await audit(req, 'Absence', a.id, 'UPDATE', a, row);
  res.json(row);
}));
router.use('/absences', absences);

// ───────── Évaluations (un enseignant ne gère que ses classes) ─────────
router.use('/evaluations', crud('evaluations', {
  entity: 'Évaluation', write: ['ADMIN', 'TEACHER'],
  refs: [{ table: 'grades', col: 'evaluationId', msg: 'Des notes ont déjà été saisies pour cette évaluation' }],
  beforeSave: checked(async (req, d, before) => {
    if (!d.classId || !d.subjectId) throw V.bad('Classe et matière obligatoires');
    await assertTeacherOfClass(req, d.classId);
    const { cls } = await V.assertLevelMatches(req, d.classId, d.subjectId);
    // un enseignant ne programme que SA matière ; l'admin peut tout programmer (si un enseignant est affecté)
    await V.assertTaught(req, d.classId, d.subjectId, req.user.role === 'TEACHER' ? req.user.id : null);
    V.text(d, 'title', 'Titre', { min: 3, max: 100 });
    V.oneOf(d, 'type', 'Type', ['CONTROLE', 'EXAMEN'], { def: 'CONTROLE' });
    V.num(d, 'term', 'Trimestre', { min: 1, max: 3, int: true });
    V.num(d, 'maxScore', 'Barème', { min: 1, max: 100, def: 20 });
    V.isoDate(d, 'date', "Date de l'évaluation");
    // Pas de date passée : à la création, ou si la date est modifiée
    if (!before || d.date !== before.date) {
      V.assertNotPast(req, d.date, "La date de l'évaluation");
      await V.assertSchoolDay(req, d.date, "Date de l'évaluation");
    }
    V.assertInTerm(req, d.date, d.term);
    d.anneeScolaire = cls.anneeScolaire;
    // Pas de surcharge : 1 examen max par jour et par classe, 2 évaluations max par jour et par classe
    const day = (await q(`select type from evaluations where school_id=$1 and class_id=$2 and date=$3 and deleted_at is null and ($4::uuid is null or id<>$4)`, [req.user.schoolId, d.classId, d.date, before?.id || null])).rows;
    if (day.some((e) => e.type === 'EXAMEN') || (d.type === 'EXAMEN' && day.length)) throw new HttpError(409, 'Un examen occupe déjà cette journée pour cette classe');
    if (day.length >= 2) throw new HttpError(409, 'Cette classe a déjà 2 évaluations ce jour-là');
    const same = await q(`select 1 from evaluations where school_id=$1 and class_id=$2 and subject_id=$3 and date=$4 and deleted_at is null and ($5::uuid is null or id<>$5)`, [req.user.schoolId, d.classId, d.subjectId, d.date, before?.id || null]);
    if (same.rows.length) throw new HttpError(409, 'Cette matière a déjà une évaluation ce jour-là pour cette classe');
    if (before && (d.classId !== before.classId || d.subjectId !== before.subjectId)) {
      const n = await countRefs('grades', 'evaluationId', before.id, req.user.schoolId);
      if (n) throw V.bad('Des notes existent : la classe et la matière ne peuvent plus être modifiées');
    }
  }),
}));

// ───────── Élèves ─────────
const students = crud('students', {
  entity: 'Élève', write: ['ADMIN', 'ACCOUNTANT'], scope: byStudents('id'),
  refs: [
    { table: 'grades', col: 'studentId', msg: 'Cet élève a des notes enregistrées' },
    { table: 'payments', col: 'studentId', msg: 'Cet élève a des paiements enregistrés' },
  ],
  beforeSave: checked(async (req, d, before) => {
    await validateStudent(req, d, before);
    if (d.parentId !== before?.parentId) await V.assertRole(req, d.parentId, 'PARENT', 'Parent');
    V.oneOf(d, 'parentRelation', 'Lien de parenté', RELATIONS, { def: before?.parentRelation || 'TUTEUR' });
  }),
});

const studentLimit = async (req) => {
  const lim = await one(`select coalesce(p.max_students, 100) max from schools s left join plans p on p.id=s.plan_id where s.id=$1`, [req.user.schoolId]);
  const n = (await q(`select count(*)::int n from students where school_id=$1 and deleted_at is null`, [req.user.schoolId])).rows[0].n;
  if (n >= lim.max) throw new HttpError(402, `Limite du plan atteinte (${lim.max} élèves) : passez à un plan supérieur`);
};

// Création : les informations du parent sont obligatoires (parent: {name,email,phone,…} ou parentId existant)
const studentsRouter = express.Router();
studentsRouter.post('/', auth, requireRole('ADMIN', 'ACCOUNTANT'), wrap(async (req, res) => {
  await studentLimit(req);
  const { row, parent, credentials } = await createStudent(req, req.body);
  res.status(201).json({ ...row, parent: { id: parent.id, name: parent.name, email: parent.email, phone: parent.phone }, parentCredentials: credentials });
}));
// Pré-inscription par un parent, à valider par l'administration
students.post('/pre-register', requireRole('PARENT'), wrap(async (req, res) => {
  await studentLimit(req);
  const d = { ...req.body, parentId: req.user.id, status: 'PENDING', classId: null };
  delete d.parent;
  d.parentRelation = RELATIONS.includes(d.parentRelation) ? d.parentRelation : 'TUTEUR';
  await validateStudent(req, d, null);
  d.entryYear = req.school.currentYear;
  const row = await req.db('students').insert(d);
  await audit(req, 'Élève', row.id, 'CREATE', null, row);
  const admins = await rows(`select id from users where school_id=$1 and role='ADMIN' and deleted_at is null`, [req.user.schoolId]);
  for (const a of admins) await notify(req.user.schoolId, a.id, 'Nouvelle pré-inscription', `${d.firstName} ${d.lastName} (par ${req.user.name})`);
  res.status(201).json(row);
}));
studentsRouter.use(students);
router.use('/students', studentsRouter);

// ───────── Enseignants : liste enrichie (matières et classes affectées) ─────────
router.get('/teachers', auth, requireRole('ADMIN', 'DIRECTOR', 'ACCOUNTANT'), wrap(async (req, res) => {
  res.json(await rows(
    `select u.id, u.name, u.email, u.phone, u.created_at,
       coalesce((select json_agg(distinct s.name) from teacher_assignments ta join subjects s on s.id = ta.subject_id
                 where ta.teacher_id = u.id and ta.school_id = u.school_id and ta.deleted_at is null and s.deleted_at is null), '[]') subjects,
       coalesce((select json_agg(distinct c.level || ' ' || c.section)
                 from (select class_id from teacher_assignments where teacher_id = u.id and school_id = u.school_id and deleted_at is null
                       union select id from classes where teacher_id = u.id and school_id = u.school_id and deleted_at is null) x
                 join classes c on c.id = x.class_id where c.deleted_at is null), '[]') classes
     from users u where u.school_id = $1 and u.role = 'TEACHER' and u.deleted_at is null order by u.name`, [req.user.schoolId]));
}));

// ───────── Utilisateurs (personnel, parents, élèves) ─────────
const users = express.Router();
users.use(auth, requireRole('ADMIN', 'ACCOUNTANT'));
const SAFE = 'id, email, name, role, phone, address, profession, created_at';
const ROLES = ['ADMIN', 'DIRECTOR', 'TEACHER', 'PARENT', 'STUDENT', 'ACCOUNTANT'];

users.get('/', wrap(async (req, res) => {
  const { role } = req.query;
  res.json(await rows(`select ${SAFE} from users where school_id=$1 and deleted_at is null ${role ? 'and role=$2' : ''} order by name`,
    role ? [req.user.schoolId, role] : [req.user.schoolId]));
}));

const cleanUser = (d, { creating }) => {
  V.text(d, 'name', 'Nom', { min: 3, max: 100 });
  V.email(d, 'email', 'Email');
  V.phone(d, 'phone', 'Téléphone', { required: ['TEACHER', 'PARENT'].includes(d.role) });
  V.text(d, 'address', 'Adresse', { required: false, max: 200 });
  V.text(d, 'profession', 'Profession', { required: false, max: 80 });
  if (!ROLES.includes(d.role)) throw V.bad('Rôle invalide');
  if (d.password && String(d.password).length < 8) throw V.bad('Mot de passe : 8 caractères minimum');
  void creating;
};
const emailTaken = async (req, email, exceptId) => {
  const r = await q(`select 1 from users where school_id=$1 and lower(email)=lower($2) and deleted_at is null and ($3::uuid is null or id<>$3)`, [req.user.schoolId, email, exceptId || null]);
  if (r.rows.length) throw new HttpError(409, 'Un compte existe déjà avec cet email dans votre école');
};

users.post('/', requireRole('ADMIN'), wrap(async (req, res) => {
  const d = { ...req.body };
  cleanUser(d, { creating: true });
  await emailTaken(req, d.email);
  const lim = await one(`select coalesce(p.max_users, 50) max from schools s left join plans p on p.id=s.plan_id where s.id=$1`, [req.user.schoolId]);
  const n = (await q(`select count(*)::int n from users where school_id=$1 and deleted_at is null`, [req.user.schoolId])).rows[0].n;
  if (n >= lim.max) throw new HttpError(402, `Limite du plan atteinte (${lim.max} utilisateurs)`);
  const tempPassword = d.password || crypto.randomBytes(5).toString('hex');
  const u = await req.db('users').insert({ name: d.name, email: d.email, role: d.role, phone: d.phone, address: d.address, profession: d.profession, passwordHash: hash(tempPassword) });
  await audit(req, 'Utilisateur', u.id, 'CREATE', null, { name: d.name, email: d.email, role: d.role });
  res.status(201).json({ id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone, tempPassword }); // mot de passe affiché une seule fois
}));

const lastAdminGuard = async (req, userId) => {
  const n = (await q(`select count(*)::int n from users where school_id=$1 and role='ADMIN' and deleted_at is null and id<>$2`, [req.user.schoolId, userId])).rows[0].n;
  if (!n) throw new HttpError(400, "Impossible : l'école doit garder au moins un administrateur");
};

users.put('/:id', requireRole('ADMIN'), wrap(async (req, res) => {
  const before = await req.db('users').get(req.params.id);
  if (!before) throw new HttpError(404, 'Introuvable');
  const d = { ...before, ...req.body };
  cleanUser(d, { creating: false });
  await emailTaken(req, d.email, before.id);
  if (before.role === 'ADMIN' && d.role !== 'ADMIN') await lastAdminGuard(req, before.id);
  if (d.role !== before.role && before.role !== 'ADMIN') {
    for (const [t, c] of [['teacher_assignments', 'teacherId'], ['timetable_slots', 'teacherId'], ['students', 'parentId']]) {
      if (await countRefs(t, c, before.id, req.user.schoolId)) throw new HttpError(409, `Changement de rôle impossible : ce compte est encore référencé (${t})`);
    }
  }
  const u = await req.db('users').update(before.id, { name: d.name, email: d.email, role: d.role, phone: d.phone, address: d.address, profession: d.profession, ...(req.body.password ? { passwordHash: hash(req.body.password) } : {}) });
  await audit(req, 'Utilisateur', u.id, 'UPDATE', { name: before.name, email: before.email, role: before.role }, { name: u.name, email: u.email, role: u.role });
  res.json({ id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone });
}));

users.delete('/:id', requireRole('ADMIN'), wrap(async (req, res) => {
  const u = await req.db('users').get(req.params.id);
  if (!u) throw new HttpError(404, 'Introuvable');
  if (u.id === req.user.id) throw new HttpError(400, 'Vous ne pouvez pas supprimer votre propre compte');
  if (u.role === 'ADMIN') await lastAdminGuard(req, u.id);
  if (req.query.confirm !== 'true') {
    for (const [t, c] of [['students', 'parentId'], ['classes', 'teacherId'], ['teacher_assignments', 'teacherId'], ['timetable_slots', 'teacherId'], ['homework', 'teacherId']]) {
      const n = await countRefs(t, c, u.id, req.user.schoolId);
      if (n) throw new HttpError(409, `Utilisateur référencé (${t}) : réaffectez ou confirmez`, { needsConfirm: true, count: n });
    }
  }
  await req.db('users').remove(u.id);
  if (u.role === 'TEACHER') { // un enseignant supprimé ne reste ni affecté, ni titulaire, ni au planning
    await q(`update teacher_assignments set deleted_at = now() where teacher_id=$1 and school_id=$2 and deleted_at is null`, [u.id, req.user.schoolId]);
    await q(`update timetable_slots set deleted_at = now() where teacher_id=$1 and school_id=$2 and deleted_at is null`, [u.id, req.user.schoolId]);
    await q(`update classes set teacher_id = null where teacher_id=$1 and school_id=$2`, [u.id, req.user.schoolId]);
  }
  await audit(req, 'Utilisateur', u.id, 'DELETE', { name: u.name, email: u.email }, null);
  res.json({ ok: true });
}));
router.use('/users', users);

module.exports = router;
