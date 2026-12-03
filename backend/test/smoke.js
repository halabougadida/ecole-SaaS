// Test de bout en bout : démarre l'API sur la base DATABASE_URL (jeu de données seed requis)
try { process.loadEnvFile(); } catch { /* ok */ }
const assert = require('node:assert/strict');
const app = require('../src/index');
const { pool, q } = require('../src/db');

let base;
const call = async (token, method, url, body) => {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const login = async (school, email, password = 'demo1234') => (await call(null, 'POST', '/api/auth/login', { school, email, password })).body.token;
let passed = 0;
const ok = (cond, name) => { assert.ok(cond, name); passed++; console.log('  ✓', name); };
const eq = (a, b, name) => { assert.deepEqual(a, b, name); passed++; console.log('  ✓', name); };

(async () => {
  const server = app.listen(0);
  base = `http://localhost:${server.address().port}`;
  const suffix = Date.now().toString(36);
  // Prochain jour d'école (pas le dimanche), au moins 1 jour dans le futur
  const nextSchoolDay = (add = 1) => { const d = new Date(Date.now() + add * 86400000); while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  const pastDay = (n = 3) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const mkParent = (n) => ({ name: 'Parent Test ' + n, email: `parent.${n}.${suffix}@x.local`, phone: '20123456' });
  const stud = (o) => ({ firstName: 'Lina', lastName: 'Test' + Math.random().toString(36).slice(2, 6), birthDate: '2018-05-05', parent: mkParent(Math.random().toString(36).slice(2, 7)), ...o });

  console.log('Authentification & multi-tenancy');
  const admin = await login('demo', 'admin@demo.local');
  const teacher = await login('demo', 'prof@demo.local');
  const parent = await login('demo', 'parent@demo.local');
  const student = await login('demo', 'eleve@demo.local');
  const acct = await login('demo', 'compta@demo.local');
  ok(admin && teacher && parent && student && acct, 'connexion des 5 rôles');
  eq((await call(null, 'POST', '/api/auth/login', { school: 'demo', email: 'admin@demo.local', password: 'faux' })).status, 401, 'mauvais mot de passe refusé');

  const reg = await call(null, 'POST', '/api/auth/register-school', { schoolName: 'Autre École', slug: 'autre-' + suffix, adminName: 'Admin B', email: 'b@autre.local', password: 'motdepasse1' });
  eq(reg.status, 201, 'inscription self-service d\'une 2e école');
  const adminB = reg.body.token;

  const studentsA = (await call(admin, 'GET', '/api/students')).body;
  const demoStudent = studentsA[0];
  eq((await call(adminB, 'GET', '/api/students')).body, [], 'école B ne voit aucun élève de A');
  eq((await call(adminB, 'GET', '/api/students/' + demoStudent.id)).status, 404, 'lecture directe inter-école → 404');
  eq((await call(adminB, 'PUT', '/api/students/' + demoStudent.id, { firstName: 'Hack' })).status, 404, 'modification inter-école → 404');
  eq((await call(adminB, 'DELETE', '/api/students/' + demoStudent.id)).status, 404, 'suppression inter-école → 404');
  const clsA = (await call(admin, 'GET', '/api/classes')).body[0];
  const bStudent = await call(adminB, 'POST', '/api/students', stud({ classId: clsA.id }));
  eq(bStudent.status, 400, "affectation à une classe d'une autre école refusée");
  eq((await call(adminB, 'POST', '/api/classes', { level: 'CP', teacherId: (await call(admin, 'GET', '/api/users?role=TEACHER')).body[0].id })).status, 400, "enseignant d'une autre école refusé comme titulaire");
  eq((await call(admin, 'GET', '/api/platform/stats')).status, 403, "admin d'école sans accès plateforme");
  const owner = (await call(null, 'POST', '/api/auth/login', { email: 'owner@platform.local', password: 'ChangeMe123!' })).body.token;
  ok((await call(owner, 'GET', '/api/platform/schools')).body.length >= 2, 'super admin liste les écoles');

  console.log('RBAC & CRUD');
  eq((await call(parent, 'POST', '/api/classes', { level: 'CP' })).status, 403, 'parent ne peut pas créer de classe');
  const kids = (await call(parent, 'GET', '/api/students')).body;
  eq(kids.length, 1, 'parent ne voit que son enfant');
  const newCls = (await call(admin, 'POST', '/api/classes', { level: 'CP', section: 'B', capacity: 2 })).body;
  ok(newCls.anneeScolaire === '2026-2027', 'année scolaire par défaut');
  const s2 = (await call(admin, 'POST', '/api/students', stud({ classId: newCls.id, lastName: 'Lina' }))).body;
  eq((await call(admin, 'DELETE', '/api/classes/' + newCls.id)).status, 409, 'suppression classe avec élèves bloquée');
  eq((await call(admin, 'DELETE', '/api/classes/' + newCls.id + '?confirm=true')).status, 200, 'suppression confirmée (soft delete)');
  eq((await call(admin, 'GET', '/api/classes/' + newCls.id)).status, 404, 'classe supprimée invisible');
  const auditRows = (await call(admin, 'GET', '/api/audit?entity=Classe')).body;
  ok(auditRows.some((a) => a.action === 'DELETE') && auditRows.some((a) => a.action === 'CREATE'), 'journal d\'audit des modifications');

  console.log('Emploi du temps');
  const rooms = (await call(admin, 'GET', '/api/rooms')).body;
  const subjects = (await call(admin, 'GET', '/api/subjects')).body;
  const teacherUser = (await call(admin, 'GET', '/api/users?role=TEACHER')).body[0];
  const slot = { classId: clsA.id, subjectId: subjects[0].id, teacherId: teacherUser.id, roomId: rooms[0].id, day: 1, startTime: '08:00', endTime: '09:00' };
  eq((await call(admin, 'POST', '/api/timetable', slot)).status, 201, 'créneau créé');
  eq((await call(admin, 'POST', '/api/timetable', { ...slot, startTime: '08:30', endTime: '09:30' })).status, 409, 'conflit détecté (enseignant/salle/classe)');
  eq((await call(admin, 'POST', '/api/timetable', { ...slot, startTime: '09:00', endTime: '10:00' })).status, 201, 'créneau adjacent accepté');
  eq((await call(parent, 'GET', '/api/timetable')).body.length, 2, 'parent voit l\'emploi du temps de la classe de son enfant');

  console.log('Notes & bulletin');
  const math = subjects.find((s) => s.name === 'Mathématiques'), fr = subjects.find((s) => s.name === 'Français');
  const evM = (await call(teacher, 'POST', '/api/evaluations', { classId: clsA.id, subjectId: math.id, title: 'Contrôle 1', term: 1, maxScore: 20, date: nextSchoolDay(2) })).body;
  const evF = (await call(teacher, 'POST', '/api/evaluations', { classId: clsA.id, subjectId: fr.id, title: 'Dictée', term: 1, maxScore: 10, date: nextSchoolDay(2) })).body;
  // la date des évaluations passe dans le passé pour pouvoir saisir les notes
  await q(`update evaluations set date = current_date - 1 where id = any($1)`, [[evM.id, evF.id]]);
  eq((await call(teacher, 'PUT', '/api/grades/evaluation/' + evM.id, { grades: [{ studentId: demoStudent.id, score: 16 }] })).status, 200, 'saisie note maths');
  eq((await call(teacher, 'PUT', '/api/grades/evaluation/' + evM.id, { grades: [{ studentId: demoStudent.id, score: 99 }] })).status, 400, 'note hors barème refusée');
  await call(teacher, 'PUT', '/api/grades/evaluation/' + evF.id, { grades: [{ studentId: demoStudent.id, score: 5 }] }); // 5/10 → 10/20
  const rep = (await call(parent, 'GET', `/api/grades/report/${demoStudent.id}?term=1`)).body;
  ok(Math.abs(rep.general - 13) < 1e-6, `moyenne générale pondérée = 13 (obtenu ${rep.general})`); // (16*3 + 10*3)/6
  const pdf = await call(parent, 'GET', `/api/grades/bulletin/${demoStudent.id}?term=1`);
  ok(pdf.status === 200 && pdf.body.subarray(0, 4).toString() === '%PDF', 'bulletin PDF généré');
  eq((await call(adminB, 'GET', `/api/grades/report/${demoStudent.id}`)).status, 404, 'bulletin inter-école refusé');

  console.log('Paiements');
  const fees = (await call(admin, 'GET', '/api/fee-items')).body;
  eq((await call(acct, 'GET', '/api/payments/balance/' + demoStudent.id)).body.balance, fees.reduce((a, f) => a + f.amount, 0), 'solde initial = grille tarifaire');
  const pay = await call(acct, 'POST', '/api/payments', { studentId: demoStudent.id, amount: 300, method: 'CASH' });
  eq(pay.status, 201, 'paiement enregistré');
  eq(pay.body.balance, 700, 'nouveau solde = 700');
  eq(pay.body.messageStatus, 'SENT', 'message automatique envoyé au parent');
  const inbox = (await call(parent, 'GET', '/api/messages/box/inbox')).body;
  ok(inbox.some((m) => m.subject.startsWith('Paiement reçu')), 'message de paiement dans la boîte du parent');
  const rc = await call(parent, 'GET', `/api/payments/${pay.body.id}/receipt`);
  ok(rc.status === 200 && rc.body.subarray(0, 4).toString() === '%PDF', 'reçu PDF téléchargeable par le parent');
  eq((await call(parent, 'POST', '/api/payments', { studentId: demoStudent.id, amount: 1, method: 'CASH' })).status, 403, 'parent ne peut pas enregistrer de paiement');
  ok((await call(admin, 'GET', '/api/audit?entity=Paiement-Message')).body.length >= 1, 'envoi journalisé');

  console.log('Devoirs');
  const due = nextSchoolDay(2) + 'T12:00:00.000Z';
  const hw = (await call(teacher, 'POST', '/api/homework', { classId: clsA.id, subjectId: math.id, title: 'Exercices p.12', dueDate: due })).body;
  ok(hw.id, 'devoir créé');
  const fd = new FormData();
  fd.append('files', new Blob(['mon travail']), 'travail.txt');
  eq((await call(student, 'PUT', `/api/homework/${hw.id}/submission`, fd)).status, 200, 'élève dépose son travail');
  const fd2 = new FormData();
  fd2.append('files', new Blob(['exe']), 'virus.exe');
  eq((await call(student, 'PUT', `/api/homework/${hw.id}/submission`, fd2)).status, 400, 'type de fichier interdit');
  eq((await call(teacher, 'PUT', `/api/homework/${hw.id}/grade/${demoStudent.id}`, { score: 17, comment: 'Bien' })).status, 200, 'enseignant note le dépôt');
  const subs = (await call(parent, 'GET', `/api/homework/${hw.id}/submissions`)).body;
  ok(subs[0].status === 'NOTE' && subs[0].score === 17, 'parent voit la note publiée');
  const cf = new FormData();
  cf.append('file', new Blob(['corrigé']), 'corrige.pdf');
  const withCorr = (await call(teacher, 'POST', `/api/homework/${hw.id}/correction`, cf)).body;
  ok(withCorr.correctionUrl, 'corrigé uploadé');
  eq((await call(student, 'GET', '/api/homework/' + hw.id)).body.correctionUrl, null, 'corrigé masqué avant la date de remise');
  eq((await call(student, 'PUT', `/api/homework/${hw.id}/submission`, fd)).status, 403, 'modification impossible une fois noté');
  const fileUrl = withCorr.correctionUrl;
  eq((await call(adminB, 'GET', fileUrl)).status, 403, 'fichier d\'une autre école inaccessible');
  eq((await call(admin, 'GET', fileUrl)).status, 200, 'fichier accessible dans son école');
  eq((await call(teacher, 'DELETE', '/api/homework/' + hw.id)).status, 409, 'suppression devoir avec dépôts → confirmation');

  console.log('Messagerie');
  const recips = (await call(teacher, 'GET', '/api/messages/recipients')).body;
  ok(recips.length === 1 && recips[0].role === 'PARENT', 'enseignant ne peut écrire qu\'aux parents de ses élèves');
  eq((await call(teacher, 'POST', '/api/messages', { subject: 'x', body: 'y', recipientIds: [teacherUser.id], send: true })).status, 403, 'destinataire non autorisé refusé');
  const draft = (await call(teacher, 'POST', '/api/messages', { subject: 'Brouillon', body: 'a', recipientIds: [recips[0].id], studentId: demoStudent.id })).body;
  eq(draft.status, 'DRAFT', 'brouillon enregistré');
  eq((await call(teacher, 'PUT', '/api/messages/' + draft.id, { body: 'modifié', send: true })).body.status, 'SENT', 'brouillon modifié puis envoyé');
  eq((await call(teacher, 'PUT', '/api/messages/' + draft.id, { body: 'hack' })).status, 403, 'message envoyé immuable (modification)');
  eq((await call(teacher, 'DELETE', '/api/messages/' + draft.id)).status, 403, 'message envoyé immuable (suppression)');
  eq((await call(student, 'GET', '/api/messages/' + draft.id)).status, 404, 'tiers ne peut pas lire le message');
  eq((await call(parent, 'GET', '/api/messages/' + draft.id)).body.body, 'modifié', 'parent lit le message');
  eq((await call(parent, 'POST', `/api/messages/${draft.id}/hide`)).status, 200, 'parent masque le message');
  ok(!(await call(parent, 'GET', '/api/messages/box/inbox')).body.some((m) => m.id === draft.id), 'message masqué de la boîte du parent');
  ok((await call(teacher, 'GET', '/api/messages/box/sent')).body.some((m) => m.id === draft.id), 'copie de l\'expéditeur conservée');
  ok((await call(admin, 'GET', '/api/audit?action=READ')).body.length > 0, 'consultations journalisées');
  ok((await call(parent, 'GET', '/api/notifications')).body.unread > 0, 'notification reçue');

  console.log('Contrôles de la checklist d\'isolation (sens B → A, enseignant, doublons)');
  // Sens inverse : l'école A essaie d'atteindre les données de B
  const clsOfB = (await call(adminB, 'POST', '/api/classes', { level: 'CP', section: 'A', capacity: 20 })).body;
  const bKid = (await call(adminB, 'POST', '/api/students', stud({ firstName: 'B-Élève1', classId: clsOfB.id }))).body;
  ok(bKid.id, "école B crée un élève");
  const bPay = (await call(adminB, 'POST', '/api/payments', { studentId: bKid.id, amount: 50, method: 'CASH', force: true })).body;
  eq(bPay.receiptNo, 'R-2026-2027-00001', "numéro de reçu propre à chaque école (B repart à 00001)");
  ok(!(await call(admin, 'GET', '/api/students')).body.some((x) => x.id === bKid.id), "A ne voit pas les élèves de B dans la liste");
  eq((await call(admin, 'GET', '/api/students/' + bKid.id)).status, 404, "A ouvre un élève de B par son numéro → 404");
  eq((await call(admin, 'PUT', '/api/students/' + bKid.id, { firstName: 'Hack' })).status, 404, "A modifie un élève de B → 404");
  eq((await call(acct, 'PUT', '/api/payments/' + bPay.id, { amount: 1 })).status, 404, "A modifie un paiement de B → 404");
  eq((await call(acct, 'GET', `/api/payments/${bPay.id}/receipt`)).status, 404, "A télécharge un reçu de B → 404");
  eq((await call(admin, 'GET', `/api/grades/bulletin/${bKid.id}`)).status, 404, "A télécharge le bulletin d'un élève de B → 404");
  eq((await call(acct, 'GET', '/api/payments')).body.some((p) => p.id === bPay.id), false, "A ne voit pas les paiements de B");
  eq((await call(admin, 'GET', '/api/audit')).body.some((a) => a.entityId === bKid.id), false, "A ne voit pas le journal d'audit de B");
  eq((await call(adminB, 'GET', '/api/dashboard')).body.students, 1, "statistiques de B = uniquement B");
  // Même école : un parent ne peut pas ouvrir un autre enfant par son numéro
  eq((await call(parent, 'GET', '/api/students/' + s2.id)).status, 404, "parent ouvre l'élève d'une autre famille (même école) → 404");
  eq((await call(parent, 'GET', `/api/grades/report/${s2.id}`)).status, 403, "parent lit le bulletin d'une autre famille → 403");
  // Enseignant : seulement ses classes
  ok(!(await call(teacher, 'GET', '/api/students')).body.some((x) => x.id === s2.id), "enseignant ne voit pas les élèves hors de ses classes");
  ok((await call(teacher, 'GET', '/api/students')).body.some((x) => x.id === demoStudent.id), "enseignant voit les élèves de sa classe");
  eq((await call(teacher, 'GET', '/api/students/' + s2.id)).status, 404, "enseignant ouvre un élève hors de ses classes → 404");
  eq((await call(teacher, 'POST', '/api/absences', { studentId: s2.id, date: pastDay(3) })).status, 403, "enseignant ne peut pas saisir d'absence hors de ses classes");

  console.log('Module enseignants');
  const t2 = (await call(admin, 'POST', '/api/users', { name: 'M. Nouveau', email: 'nouveau@demo.local', role: 'TEACHER', phone: '20123456' })).body;
  ok(t2.id && t2.tempPassword, "admin crée un enseignant (mot de passe provisoire généré)");
  const tlist = (await call(admin, 'GET', '/api/teachers')).body;
  const seeded = tlist.find((t) => t.id === teacherUser.id);
  ok(seeded && seeded.subjects.includes('Mathématiques') && seeded.subjects.includes('Français') && seeded.classes.includes('CE1 A'), "liste enseignants : matières et classes affichées");
  eq(tlist.find((t) => t.id === t2.id).phone, '20123456', "téléphone enregistré");
  eq((await call(admin, 'PUT', '/api/users/' + t2.id, { name: 'M. Nouveau 2', phone: '99887766' })).body.name, 'M. Nouveau 2', "admin modifie un enseignant");
  eq((await call(admin, 'POST', '/api/assignments', { teacherId: teacherUser.id, subjectId: math.id, classId: clsA.id })).status, 409, "affectation en double refusée");
  eq((await call(parent, 'GET', '/api/teachers')).status, 403, "un parent n'accède pas à la gestion des enseignants");
  ok(!(await call(adminB, 'GET', '/api/teachers')).body.some((t) => t.id === teacherUser.id), "école B ne voit pas les enseignants de A");
  const teacher2 = await login('demo', 'nouveau@demo.local', t2.tempPassword);
  ok(teacher2, "le nouvel enseignant peut se connecter");
  eq((await call(teacher2, 'GET', '/api/classes')).body.length, 0, "enseignant sans affectation : aucune classe");
  eq((await call(teacher2, 'GET', '/api/students')).body.length, 0, "enseignant sans affectation : aucun élève");
  eq((await call(teacher2, 'GET', '/api/dashboard')).body.classes, 0, "tableau de bord limité à ses classes");
  eq((await call(teacher, 'GET', '/api/classes')).body.length, 1, "enseignant titulaire : voit sa classe uniquement");
  ok((await call(teacher, 'GET', '/api/timetable')).body.every((x) => x.teacherId === teacherUser.id), "planning de l'enseignant : ses cours uniquement");
  eq((await call(teacher2, 'GET', '/api/timetable')).body.length, 0, "planning vide pour un enseignant sans cours");
  const arabe = (await call(admin, 'POST', '/api/subjects', { name: 'Arabe', coefficient: 2, level: 'CE1' })).body;
  const asg = (await call(admin, 'POST', '/api/assignments', { teacherId: t2.id, subjectId: arabe.id, classId: clsA.id })).body;
  ok(asg.id, "affectation matière ↔ classe créée");
  eq((await call(teacher2, 'GET', '/api/classes')).body.length, 1, "l'enseignant voit sa nouvelle classe");
  eq((await call(admin, 'DELETE', '/api/users/' + t2.id)).status, 409, "suppression d'un enseignant affecté : confirmation demandée");
  eq((await call(admin, 'DELETE', '/api/users/' + t2.id + '?confirm=true')).status, 200, "suppression confirmée");
  eq((await call(admin, 'GET', '/api/assignments?teacherId=' + t2.id)).body.length, 0, "ses affectations sont retirées");
  ok(!(await call(admin, 'GET', '/api/teachers')).body.some((t) => t.id === t2.id), "il n'apparaît plus dans la liste");
  eq((await call(teacher2, 'GET', '/api/classes')).status, 401, "son compte supprimé ne fonctionne plus");

  console.log('Échéances automatiques');
  const dues = (await call(acct, 'GET', '/api/payments')).body.filter((p) => p.studentId === demoStudent.id && p.status === 'PENDING');
  eq(dues.length, 2, "l'inscription génère une échéance « À régler » par tarif (inscription + scolarité)");
  ok(dues.every((d) => !d.receiptNo && !d.method), "échéance en attente : ni reçu ni mode de paiement");
  const insc = dues.find((d) => d.label === 'Inscription');
  eq((await call(parent, 'GET', '/api/payments')).body.filter((p) => p.status === 'PENDING').length >= 2, true, "le parent voit ce qu'il doit payer");
  eq((await call(parent, 'POST', `/api/payments/${insc.id}/confirm`, { method: 'CASH' })).status, 403, "un parent ne peut pas confirmer un paiement");
  eq((await call(acct, 'GET', `/api/payments/${insc.id}/receipt`)).status, 409, "pas de reçu avant confirmation");
  eq((await call(acct, 'PUT', `/api/payments/${insc.id}`, { amount: 1 })).status, 400, "échéance en attente non modifiable directement");
  eq((await call(acct, 'POST', `/api/payments/${insc.id}/confirm`, { method: 'CASH', amount: 500 })).status, 400, "confirmation au-delà de l'échéance refusée");
  eq((await call(acct, 'POST', `/api/payments/${insc.id}/confirm`, {})).status, 400, "mode de paiement obligatoire");
  const balBefore = (await call(acct, 'GET', '/api/payments/balance/' + demoStudent.id)).body.balance;
  const inboxBefore = (await call(parent, 'GET', '/api/messages/box/inbox')).body.length;
  const conf = await call(acct, 'POST', `/api/payments/${insc.id}/confirm`, { method: 'CASH', amount: 60 });
  ok(conf.status === 200 && conf.body.status === 'CONFIRMED' && conf.body.receiptNo, "confirmation partielle : reçu émis");
  eq((await call(acct, 'GET', '/api/payments/balance/' + demoStudent.id)).body.balance, balBefore - 60, "le solde baisse du montant confirmé");
  const after = (await call(acct, 'GET', '/api/payments')).body.filter((p) => p.studentId === demoStudent.id && p.status === 'PENDING');
  ok(after.some((p) => p.label === 'Inscription' && Math.abs(p.amount - 40) < 0.01), "le reste (40) redevient une échéance « À régler »");
  eq((await call(acct, 'POST', `/api/payments/${insc.id}/confirm`, { method: 'CASH' })).status, 409, "double confirmation refusée");
  eq((await call(parent, 'GET', '/api/messages/box/inbox')).body.length, inboxBefore + 1, "le parent est prévenu à la confirmation");
  // Une échéance supprimée = dispense : elle disparaît du solde et n'est pas régénérée
  const waived = after.find((p) => p.label === 'Inscription');
  const before2 = (await call(acct, 'GET', '/api/payments/balance/' + demoStudent.id)).body.balance;
  eq((await call(acct, 'DELETE', `/api/payments/${waived.id}`)).status, 200, "dispense d'une échéance");
  eq((await call(acct, 'GET', '/api/payments/balance/' + demoStudent.id)).body.balance, before2 - 40, "le solde tient compte de la dispense");
  eq((await call(acct, 'GET', '/api/payments')).body.filter((p) => p.studentId === demoStudent.id && p.label === 'Inscription' && p.status === 'PENDING').length, 0, "l'échéance dispensée n'est pas régénérée");
  // Nouvel élève : échéances créées automatiquement
  const dueStu = await call(admin, 'POST', '/api/students', stud({ classId: clsA.id }));
  eq((await call(acct, 'GET', '/api/payments')).body.filter((p) => p.studentId === dueStu.body.id && p.status === 'PENDING').length, 2, "nouvel élève inscrit : 2 échéances générées");

  console.log('Contraintes de saisie');
  const bad = async (token, method, url, body, name, code = 400) => eq((await call(token, method, url, body)).status, code, name);
  // Évaluations
  const evBase = { classId: clsA.id, subjectId: math.id, title: 'Test date', term: 1, maxScore: 20 };
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase, date: pastDay(2) }, "évaluation à une date passée refusée");
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase }, "évaluation sans date refusée");
  const sunday = (() => { const d = new Date(Date.now() + 86400000); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase, date: sunday }, "évaluation un dimanche refusée");
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase, date: nextSchoolDay(3), maxScore: 0 }, "barème nul refusé");
  const evOk = await call(teacher, 'POST', '/api/evaluations', { ...evBase, date: nextSchoolDay(3) });
  eq(evOk.status, 201, "évaluation à une date future acceptée");
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase, title: 'Doublon', date: nextSchoolDay(3) }, "même matière, même classe, même jour refusé", 409);
  await bad(teacher, 'PUT', '/api/grades/evaluation/' + evOk.body.id, { grades: [{ studentId: demoStudent.id, score: 10 }] }, "notes d'une évaluation future refusées");
  // Calendrier : un jour de congé bloque les évaluations et les absences
  const hol = nextSchoolDay(5);
  eq((await call(admin, 'POST', '/api/events', { title: 'Vacances test', type: 'HOLIDAY', startDate: hol, endDate: hol })).status, 201, "congé ajouté au calendrier");
  await bad(teacher, 'POST', '/api/evaluations', { ...evBase, title: 'Jour férié', date: hol }, "évaluation un jour de congé refusée");
  await bad(admin, 'POST', '/api/events', { title: 'Hier', type: 'EVENT', startDate: pastDay(2) }, "événement dans le passé refusé");
  await bad(admin, 'POST', '/api/events', { title: 'Fin avant début', type: 'EVENT', startDate: nextSchoolDay(9), endDate: nextSchoolDay(8) }, "fin d'événement avant le début refusée");
  // Absences
  await bad(teacher, 'POST', '/api/absences', { studentId: demoStudent.id, date: nextSchoolDay(2) }, "absence dans le futur refusée");
  eq((await call(teacher, 'POST', '/api/absences', { studentId: demoStudent.id, date: pastDay(10) > '' && (() => { const d = new Date(Date.now() - 10 * 86400000); while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })() })).status, 201, "absence passée acceptée");
  // Élèves : parent obligatoire
  await bad(admin, 'POST', '/api/students', { firstName: 'Sans', lastName: 'Parent', birthDate: '2018-01-01', classId: clsA.id }, "élève sans parent refusé");
  await bad(admin, 'POST', '/api/students', stud({ parent: { name: 'P', email: 'pas-un-email', phone: '123' } }), "parent avec email/téléphone invalides refusé");
  await bad(admin, 'POST', '/api/students', stud({ birthDate: '2035-01-01', classId: clsA.id }), "naissance dans le futur refusée");
  await bad(admin, 'POST', '/api/students', stud({ birthDate: '1990-01-01', classId: clsA.id }), "âge incohérent refusé");
  await bad(admin, 'POST', '/api/students', stud({}), "élève actif sans classe refusé");
  const newStu = await call(admin, 'POST', '/api/students', stud({ classId: clsA.id, parent: { name: 'Mme Nouvelle', email: `nv.${suffix}@x.local`, phone: '+21620123456' } }));
  eq(newStu.status, 201, "élève créé avec son parent");
  ok(newStu.body.parentCredentials?.tempPassword, "compte parent créé avec mot de passe provisoire");
  const parentNew = await login('demo', `nv.${suffix}@x.local`, newStu.body.parentCredentials.tempPassword);
  eq((await call(parentNew, 'GET', '/api/students')).body.length, 1, "le nouveau parent voit son enfant");
  const sibling = await call(admin, 'POST', '/api/students', stud({ classId: clsA.id, parent: { name: 'Mme Nouvelle', email: `nv.${suffix}@x.local`, phone: '+21620123456' } }));
  ok(sibling.status === 201 && sibling.body.parentCredentials === null && sibling.body.parentId === newStu.body.parentId, "frère/sœur : le parent existant est réutilisé");
  eq((await call(parentNew, 'GET', '/api/students')).body.length, 2, "le parent voit ses deux enfants");
  await bad(admin, 'POST', '/api/students', stud({ firstName: newStu.body.firstName, lastName: newStu.body.lastName, birthDate: newStu.body.birthDate, classId: clsA.id }), "élève en double refusé", 409);
  await bad(admin, 'POST', '/api/students', stud({ classId: clsA.id, parent: { name: 'Prof', email: 'prof@demo.local', phone: '20123456' } }), "email d'un autre rôle utilisé comme parent refusé", 409);
  // Emploi du temps
  await bad(admin, 'POST', '/api/timetable', { ...slot, day: 3, startTime: '07:00', endTime: '08:00' }, "cours avant l'ouverture de l'école refusé");
  await bad(admin, 'POST', '/api/timetable', { ...slot, day: 3, startTime: '10:00', endTime: '10:10' }, "cours de moins de 30 min refusé");
  await bad(admin, 'POST', '/api/timetable', { ...slot, day: 3, startTime: '11:00', endTime: '10:00' }, "fin avant début refusée");
  await bad(admin, 'POST', '/api/timetable', { ...slot, day: 7 }, "jour invalide refusé");
  const otherTeacher = (await call(admin, 'POST', '/api/users', { name: 'Mr Remplaçant', email: `rempl.${suffix}@demo.local`, role: 'TEACHER', phone: '20999888' })).body;
  await bad(admin, 'POST', '/api/timetable', { ...slot, day: 3, teacherId: otherTeacher.id }, "enseignant non affecté à la matière/classe refusé");
  const clsB = (await call(admin, 'POST', '/api/classes', { level: 'CE1', section: 'B', capacity: 20 })).body;
  await bad(admin, 'POST', '/api/classes', { level: 'ce1', section: 'b', capacity: 20 }, "classe en double refusée", 409);
  await bad(admin, 'POST', '/api/classes', { level: 'CE2', section: 'A', capacity: 99 }, "capacité > 40 refusée");
  await bad(admin, 'POST', '/api/classes', { level: 'CE2', section: 'A', capacity: 20, teacherId: teacherUser.id }, "titulaire déjà titulaire d'une autre classe refusé", 409);
  await call(admin, 'POST', '/api/assignments', { teacherId: otherTeacher.id, subjectId: math.id, classId: clsB.id });
  await bad(admin, 'POST', '/api/assignments', { teacherId: teacherUser.id, subjectId: math.id, classId: clsB.id }, "une matière d'une classe n'a qu'un enseignant", 409);
  // le même enseignant ne peut pas être dans deux classes au même moment
  await call(admin, 'POST', '/api/assignments', { teacherId: teacherUser.id, subjectId: fr.id, classId: clsB.id }).catch(() => {});
  await bad(admin, 'POST', '/api/timetable', { classId: clsB.id, subjectId: math.id, teacherId: otherTeacher.id, day: 1, startTime: '08:30', endTime: '09:30', roomId: rooms[0].id }, "même salle déjà occupée refusée", 409);
  const frAsg = await call(admin, 'GET', `/api/assignments?classId=${clsB.id}&subjectId=${fr.id}`);
  if (!frAsg.body.length) await call(admin, 'POST', '/api/assignments', { teacherId: teacherUser.id, subjectId: fr.id, classId: clsB.id });
  await bad(admin, 'POST', '/api/timetable', { classId: clsB.id, subjectId: fr.id, teacherId: teacherUser.id, day: 1, startTime: '08:30', endTime: '09:30' }, "un enseignant ne peut pas avoir deux classes en même temps", 409);
  eq((await call(admin, 'POST', '/api/timetable', { classId: clsB.id, subjectId: fr.id, teacherId: teacherUser.id, day: 1, startTime: '09:00', endTime: '10:00' })).status, 409, "…ni empiéter sur son cours suivant (9h-10h déjà pris)");
  eq((await call(admin, 'POST', '/api/timetable', { classId: clsB.id, subjectId: fr.id, teacherId: teacherUser.id, day: 1, startTime: '10:00', endTime: '11:00' })).status, 201, "créneau libre accepté");
  // Utilisateurs, paiements, tarifs, salles
  await bad(admin, 'POST', '/api/users', { name: 'Doublon', email: 'prof@demo.local', role: 'TEACHER', phone: '20123456' }, "email déjà utilisé refusé", 409);
  await bad(admin, 'POST', '/api/users', { name: 'Sans tel', email: `st.${suffix}@x.local`, role: 'TEACHER' }, "enseignant sans téléphone refusé");
  await bad(admin, 'PUT', '/api/users/' + (await call(admin, 'GET', '/api/users?role=ADMIN')).body[0].id, { role: 'TEACHER', phone: '20123456' }, "dernier administrateur non rétrogradable");
  await bad(acct, 'POST', '/api/payments', { studentId: demoStudent.id, amount: -5, method: 'CASH' }, "paiement négatif refusé");
  await bad(acct, 'POST', '/api/payments', { studentId: demoStudent.id, amount: 5000, method: 'CASH' }, "trop-perçu : confirmation demandée", 409);
  await bad(acct, 'POST', '/api/payments', { studentId: demoStudent.id, amount: 10, method: 'CASH', paidAt: new Date(Date.now() + 5 * 86400000).toISOString() }, "paiement daté dans le futur refusé");
  await bad(admin, 'POST', '/api/fee-items', { label: 'X', amount: 0 }, "tarif invalide refusé");
  await bad(admin, 'POST', '/api/rooms', { name: 'Salle 1', capacity: 20 }, "salle en double refusée", 409);
  await bad(admin, 'POST', '/api/subjects', { name: 'Mathématiques', coefficient: 2, level: 'CE1' }, "matière en double refusée", 409);
  await bad(teacher, 'POST', '/api/homework', { classId: clsA.id, subjectId: math.id, title: 'Hier', dueDate: new Date(Date.now() - 86400000).toISOString() }, "devoir à rendre dans le passé refusé");

  console.log('Administration de l\'école');
  const st = (await call(admin, 'GET', '/api/settings')).body;
  eq([st.dayStart, st.dayEnd], ['08:00', '17:00'], "paramètres : horaires par défaut");
  await bad(admin, 'PUT', '/api/settings', { dayStart: '10:00', dayEnd: '10:30' }, "journée d'école trop courte refusée");
  await bad(admin, 'PUT', '/api/settings', { dayStart: '09:00', dayEnd: '17:00' }, "horaires excluant des cours existants refusés", 409);
  await bad(admin, 'PUT', '/api/settings', { currentYear: '2026-2028' }, "année scolaire incohérente refusée");
  eq((await call(admin, 'PUT', '/api/settings', { address: '1 rue des Écoles, Sousse', phone: '73123456' })).status, 200, "paramètres enregistrés");
  eq((await call(teacher, 'PUT', '/api/settings', { name: 'Hack' })).status, 403, "enseignant ne modifie pas les paramètres");
  const ov = await call(admin, 'GET', '/api/reports/overview');
  ok(ov.status === 200 && Array.isArray(ov.body.classes) && ov.body.finance, "rapport de direction");
  eq((await call(teacher, 'GET', '/api/reports/overview')).status, 403, "rapport réservé à la direction/comptabilité");
  const csv = await call(admin, 'GET', '/api/export/students.csv');
  ok(csv.status === 200 && csv.body.toString().includes('Trabelsi'), "export CSV des élèves");
  eq((await call(adminB, 'GET', '/api/export/students.csv')).body.toString().includes('Trabelsi'), false, "export CSV limité à son école");
  const cert = await call(admin, 'GET', '/api/documents/certificate/' + demoStudent.id);
  ok(cert.status === 200 && cert.body.subarray(0, 4).toString() === '%PDF', "certificat de scolarité PDF");
  eq((await call(adminB, 'GET', '/api/documents/certificate/' + demoStudent.id)).status, 404, "certificat d'un élève d'une autre école → 404");
  const lst = await call(teacher, 'GET', '/api/documents/class-list/' + clsA.id);
  ok(lst.status === 200 && lst.body.subarray(0, 4).toString() === '%PDF', "liste de classe PDF");
  const imp = await fetch(base + '/api/import/students', { method: 'POST', headers: { Authorization: 'Bearer ' + admin, 'Content-Type': 'text/plain' }, body: `nom;prenom;naissance;genre;classe;parent_nom;parent_email;parent_tel\nImport;Un;2018-03-03;F;CE1 A;Parent Import;imp.${suffix}@x.local;20111222\nImport;Deux;2035-03-03;F;CE1 A;Parent Import;imp.${suffix}@x.local;20111222\nImport;Trois;2018-03-03;F;CE1 A;;;` }).then((r) => r.json());
  ok(imp.imported === 1 && imp.errors.length === 2, "import CSV : 1 élève importé, 2 lignes refusées (date future, parent manquant)");

  console.log('Espace propriétaire de la plateforme');
  const ps = (await call(owner, 'GET', '/api/platform/stats')).body;
  ok(ps.schools >= 2 && ps.students >= 1, "statistiques plateforme");
  const created = await call(owner, 'POST', '/api/platform/schools', { name: 'École Créée', slug: 'creee-' + suffix, adminName: 'Directeur C', adminEmail: `dir.${suffix}@creee.local` });
  eq(created.status, 201, "propriétaire crée une école");
  ok(await login('creee-' + suffix, `dir.${suffix}@creee.local`, created.body.tempPassword), "l'administrateur de l'école créée peut se connecter");
  eq((await call(owner, 'POST', '/api/platform/schools', { name: 'Doublon', slug: 'creee-' + suffix, adminName: 'X Y Z', adminEmail: 'z@z.local' })).status, 409, "identifiant d'école déjà pris refusé");
  const detail = (await call(owner, 'GET', '/api/platform/schools/' + created.body.school.id)).body;
  ok(detail.admins.length === 1 && detail.counts.students === 0, "fiche détaillée de l'école");
  const reset = await call(owner, 'POST', `/api/platform/schools/${created.body.school.id}/reset-admin`, { userId: detail.admins[0].id });
  ok(reset.status === 200 && await login('creee-' + suffix, `dir.${suffix}@creee.local`, reset.body.tempPassword), "réinitialisation du mot de passe de l'admin");
  eq((await call(owner, 'POST', '/api/platform/broadcast', { title: 'Maintenance', body: 'Dimanche 2h' })).status, 200, "diffusion aux administrateurs");
  ok((await call(adminB, 'GET', '/api/notifications')).body.items.some((n) => n.title === 'Maintenance'), "l'admin d'école reçoit la diffusion");
  eq((await call(owner, 'DELETE', '/api/platform/schools/' + created.body.school.id, {})).status, 400, "suppression d'école sans confirmation refusée");
  eq((await call(owner, 'DELETE', '/api/platform/schools/' + created.body.school.id, { confirmSlug: 'creee-' + suffix })).status, 200, "suppression définitive confirmée");
  eq((await call(null, 'POST', '/api/auth/login', { school: 'creee-' + suffix, email: `dir.${suffix}@creee.local`, password: reset.body.tempPassword })).status, 401, "école supprimée : connexion impossible");
  ok((await call(owner, 'GET', '/api/platform/logs')).body.length >= 4, "journal de la plateforme");
  eq((await call(admin, 'GET', '/api/platform/logs')).status, 403, "journal plateforme inaccessible aux écoles");
  eq((await call(owner, 'POST', '/api/platform/plans', { name: 'Neg', priceMonthly: -1 })).status, 400, "plan avec prix négatif refusé");

  console.log('Annonces & abonnement');
  const an = (await call(admin, 'POST', '/api/announcements', { title: 'Rentrée', body: 'Bonne rentrée', audience: 'PARENT' })).body;
  eq((await call(admin, 'PUT', '/api/announcements/' + an.id, { title: 'x' })).status, 405, 'annonce immuable');
  eq((await call(student, 'GET', '/api/announcements')).body.length, 0, 'annonce parents non visible des élèves');
  const schoolB = (await call(owner, 'GET', '/api/platform/schools')).body.find((s) => s.slug === 'autre-' + suffix);
  await call(owner, 'PUT', '/api/platform/schools/' + schoolB.id, { status: 'SUSPENDED' });
  eq((await call(adminB, 'GET', '/api/students')).status, 402, 'école suspendue bloquée');
  await call(owner, 'PUT', '/api/platform/schools/' + schoolB.id, { status: 'ACTIVE' });
  eq((await call(adminB, 'GET', '/api/students')).status, 200, 'école réactivée');

  console.log(`\n${passed} vérifications OK`);
  server.close(); await pool.end();
})().catch((e) => { console.error('\n✗ ÉCHEC :', e.message, e.stack.split('\n').slice(1, 3).join('\n')); process.exit(1); });
