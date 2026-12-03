// Jeu minimal pour la suite smoke.js (école « demo » à 1 élève, mot de passe demo1234).
// À lancer sur une base de TEST vide (ex. createdb ecole_test) : DATABASE_URL=... node test/fixture.js
try { process.loadEnvFile(); } catch { /* ok */ }
const { migrate, q, one, repo, pool } = require('../src/db');
const { hash } = require('../src/auth');
(async () => {
  await migrate();
  for (const [name, price, st, us] of [['Starter', 0, 60, 20], ['Pro', 49, 300, 100], ['Premium', 99, 1000, 400]]) await q(`insert into plans (name, price_monthly, max_students, max_users) values ($1,$2,$3,$4) on conflict (name) do nothing`, [name, price, st, us]);
  if (!(await one(`select id from users where school_id is null`))) await q(`insert into users (email, password_hash, name, role) values ('owner@platform.local',$1,'Propriétaire','SUPER_ADMIN')`, [hash('ChangeMe123!')]);
  if (await one(`select id from schools where slug='demo'`)) { console.log('fixture déjà présente'); return pool.end(); }
  const plan = await one(`select id from plans where name='Pro'`);
  const school = await one(`insert into schools (name, slug, plan_id, status, current_year) values ('École Démo','demo',$1,'ACTIVE','2026-2027') returning *`, [plan.id]);
  const U = repo('users', school.id), year = school.currentYear, pwd = hash('demo1234');
  const phones = { TEACHER: '20111222', PARENT: '20333444', ADMIN: '73555666', ACCOUNTANT: '73555667' };
  const mk = (name, mail, role) => U.insert({ name, email: mail, role, phone: phones[role], passwordHash: pwd });
  await mk('Directrice Demo', 'admin@demo.local', 'ADMIN');
  const teacher = await mk('Mme Ben Ali', 'prof@demo.local', 'TEACHER');
  const parent = await mk('M. Trabelsi', 'parent@demo.local', 'PARENT');
  const pupilUser = await mk('Yassine Trabelsi', 'eleve@demo.local', 'STUDENT');
  await mk('Secrétariat', 'compta@demo.local', 'ACCOUNTANT');
  const cls = await repo('classes', school.id).insert({ level: 'CE1', section: 'A', capacity: 25, anneeScolaire: year, teacherId: teacher.id });
  const math = await repo('subjects', school.id).insert({ name: 'Mathématiques', coefficient: 3, level: 'CE1' });
  const fr = await repo('subjects', school.id).insert({ name: 'Français', coefficient: 3, level: 'CE1' });
  await repo('rooms', school.id).insert({ name: 'Salle 1', capacity: 25 });
  for (const s of [math, fr]) await repo('teacher_assignments', school.id).insert({ teacherId: teacher.id, subjectId: s.id, classId: cls.id, anneeScolaire: year });
  await repo('fee_items', school.id).insert({ label: 'Inscription', amount: 100, anneeScolaire: year });
  await repo('fee_items', school.id).insert({ label: 'Scolarité', amount: 900, anneeScolaire: year });
  await repo('students', school.id).insert({ firstName: 'Yassine', lastName: 'Trabelsi', birthDate: '2018-04-12', gender: 'M', parentRelation: 'PERE', classId: cls.id, parentId: parent.id, userId: pupilUser.id, entryYear: year });
  console.log('fixture créée'); await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
