// Création d'un élève : la fiche du parent est obligatoire (nouveau compte ou parent existant).
const crypto = require('crypto');
const V = require('./validate');
const { one, q, audit } = require('./db');
const { hash } = require('./auth');
const { HttpError } = require('./crud');

const RELATIONS = ['PERE', 'MERE', 'TUTEUR'];

// Contrôles communs (création et modification) sur la fiche élève
async function validateStudent(req, d, before) {
  V.text(d, 'firstName', 'Prénom', { min: 2, max: 60 });
  V.text(d, 'lastName', 'Nom', { min: 2, max: 60 });
  V.isoDate(d, 'birthDate', 'Date de naissance');
  V.assertNotFuture(req, d.birthDate, 'La date de naissance');
  const age = (new Date(V.todayStr(req)) - new Date(d.birthDate)) / (365.25 * 86400000);
  if (age < 2.5 || age > 15) throw V.bad(`Âge incohérent pour une école primaire (${Math.floor(age)} an(s)) : vérifiez la date de naissance`);
  V.oneOf(d, 'gender', 'Genre', ['F', 'M'], { required: false });
  V.text(d, 'address', 'Adresse', { required: false, max: 200 });
  V.text(d, 'city', 'Ville / zone', { required: false, max: 60 });
  V.text(d, 'medicalNotes', 'Notes médicales', { required: false, max: 1000 });
  V.phone(d, 'emergencyPhone', "Téléphone d'urgence");
  V.oneOf(d, 'status', 'Statut', ['ACTIVE', 'PENDING', 'LEFT'], { def: before?.status || 'ACTIVE' });
  if (d.status === 'ACTIVE' && !d.classId) throw V.bad('Une classe est obligatoire pour inscrire un élève (statut actif)');
  if (!d.parentId) throw V.bad('Un élève doit être rattaché à un parent / tuteur');
  // Doublon : même identité + même date de naissance
  const dup = await q(
    `select 1 from students where school_id=$1 and deleted_at is null and lower(first_name)=lower($2) and lower(last_name)=lower($3) and birth_date=$4 and ($5::uuid is null or id<>$5)`,
    [req.user.schoolId, d.firstName, d.lastName, d.birthDate, before?.id || null]);
  if (dup.rows.length) throw new HttpError(409, 'Cet élève existe déjà (même nom, prénom et date de naissance)');
  // Classe : même année, capacité
  if (d.classId && d.classId !== before?.classId) {
    const c = await req.db('classes').get(d.classId);
    if (!c) throw V.bad('Classe invalide');
    const n = (await q(`select count(*)::int n from students where school_id=$1 and class_id=$2 and deleted_at is null and ($3::uuid is null or id<>$3)`, [req.user.schoolId, c.id, before?.id || null])).rows[0].n;
    if (n >= c.capacity && !d.force) throw new HttpError(409, `Classe pleine (${c.capacity} élèves)`, { needsConfirm: true });
  }
  delete d.force;
}

// Résout le parent : parentId existant, ou objet parent {name,email,phone,...} (réutilise le compte si l'email existe déjà)
async function resolveParent(req, body, dry = false) {
  if (body.parentId) {
    const p = await V.assertRole(req, body.parentId, 'PARENT', 'Parent');
    return { parent: p, credentials: null };
  }
  const p = body.parent;
  if (!p || typeof p !== 'object') throw V.bad("Les informations du parent sont obligatoires (nom, email, téléphone) pour ajouter un élève");
  const d = { ...p };
  V.text(d, 'name', 'Nom du parent', { min: 3, max: 100 });
  V.email(d, 'email', 'Email du parent');
  V.phone(d, 'phone', 'Téléphone du parent', { required: true });
  V.text(d, 'address', 'Adresse du parent', { required: false, max: 200 });
  V.text(d, 'profession', 'Profession du parent', { required: false, max: 80 });
  const exists = await one(`select * from users where school_id=$1 and lower(email)=lower($2) and deleted_at is null`, [req.user.schoolId, d.email]);
  if (exists) {
    if (exists.role !== 'PARENT') throw new HttpError(409, `L'email ${d.email} appartient déjà à un compte « ${exists.role} » de l'école`);
    return { parent: exists, credentials: null, reused: true };
  }
  const lim = await one(`select coalesce(p.max_users, 50) max from schools s left join plans p on p.id=s.plan_id where s.id=$1`, [req.user.schoolId]);
  const n = (await q(`select count(*)::int n from users where school_id=$1 and deleted_at is null`, [req.user.schoolId])).rows[0].n;
  if (n >= lim.max) throw new HttpError(402, `Limite du plan atteinte (${lim.max} utilisateurs)`);
  if (dry) return { parent: { id: 'pending' }, credentials: null };
  const tempPassword = crypto.randomBytes(5).toString('hex');
  const u = await req.db('users').insert({ name: d.name, email: d.email, phone: d.phone, address: d.address, profession: d.profession, role: 'PARENT', passwordHash: hash(tempPassword) });
  await audit(req, 'Utilisateur', u.id, 'CREATE', null, { name: u.name, email: u.email, role: 'PARENT' });
  return { parent: u, credentials: { email: u.email, tempPassword } };
}

async function createStudent(req, body) {
  const d = { ...body };
  delete d.parent;
  // 1) tout valider avant de créer quoi que ce soit (pas de compte parent orphelin si l'élève est refusé)
  d.parentId = (await resolveParent(req, body, true)).parent.id;
  V.oneOf(d, 'parentRelation', 'Lien de parenté', RELATIONS, { def: 'TUTEUR' });
  await validateStudent(req, d, null);
  // 2) puis créer le parent et l'élève
  const { parent, credentials } = await resolveParent(req, body);
  d.parentId = parent.id;
  d.entryYear = d.entryYear || req.school.currentYear;
  const row = await req.db('students').insert(d);
  await audit(req, 'Élève', row.id, 'CREATE', null, row);
  return { row, parent, credentials };
}

module.exports = { validateStudent, createStudent, RELATIONS };
