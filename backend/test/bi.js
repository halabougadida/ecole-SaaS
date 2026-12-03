// Tests du rôle Directeur et du module BI — à lancer sur la base seed (3 écoles de démo) : npm run test:bi
try { process.loadEnvFile(); } catch { /* ok */ }
const assert = require('node:assert/strict');
const app = require('../src/index');
const { pool, q } = require('../src/db');
let base, passed = 0;
const call = async (token, method, url, body) => {
  const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : null };
};
const PW = { admin: 'Admin', directeur: 'Directeur', prof: 'Prof', compta: 'Compta', parent: 'Parent', eleve: 'Eleve' };
const login = async (school, who) => (await call(null, 'POST', '/api/auth/login', { school, email: `${who}@${school}.local`, password: `${PW[who]}@${school}26` })).body?.token;
const ok = (c, n) => { assert.ok(c, n); passed++; console.log('  ✓', n); };
const eq = (a, b, n) => { assert.equal(a, b, n); passed++; console.log('  ✓', n); };
const DASH = ['general', 'finance', 'pedagogy', 'absences', 'teachers', 'enrolment', 'communication', 'resources', 'risks', 'strategy'];

(async () => {
  const server = app.listen(0); base = `http://localhost:${server.address().port}`;
  const tok = {};
  console.log('Comptes de démonstration (3 écoles × 6 rôles)');
  for (const s of ['demo', 'jasmin', 'horizon']) { tok[s] = {}; for (const w of Object.keys(PW)) { tok[s][w] = await login(s, w); ok(tok[s][w], `${s} : connexion ${w}`); } }

  console.log('Accès aux tableaux de bord');
  for (const s of ['demo', 'jasmin', 'horizon']) for (const d of DASH) {
    for (const w of ['directeur', 'admin']) eq((await call(tok[s][w], 'GET', '/api/bi/' + d)).status, 200, `${s} : ${w} → ${d}`);
  }
  for (const w of ['prof', 'compta', 'parent', 'eleve']) eq((await call(tok.demo[w], 'GET', '/api/bi/finance')).status, 403, `${w} refusé sur la BI`);
  eq((await call(null, 'GET', '/api/bi/general')).status, 401, 'BI sans jeton refusée');
  eq((await call(tok.demo.directeur, 'GET', '/api/bi/inconnu')).status, 404, 'tableau inconnu → 404');

  console.log('Cohérence et isolation des chiffres');
  for (const s of ['demo', 'jasmin', 'horizon']) {
    const n = (await q(`select count(*)::int n from students st join schools sc on sc.id=st.school_id where sc.slug=$1 and st.status='ACTIVE' and st.deleted_at is null`, [s])).rows[0].n;
    const g = (await call(tok[s].directeur, 'GET', '/api/bi/general')).body;
    eq(g.totals.students, n, `${s} : effectif BI = base (${n})`);
    const f = (await call(tok[s].directeur, 'GET', '/api/bi/finance')).body;
    ok(f.expected > 0 && f.collected <= f.expected && Math.abs(f.expected - f.collected - f.remaining) < 1, `${s} : finance cohérente (attendu = encaissé + reste)`);
    const r = (await call(tok[s].directeur, 'GET', '/api/bi/resources')).body;
    eq(r.conflicts.count, 0, `${s} : aucun conflit d'horaire`);
  }
  const names = new Set((await call(tok.demo.directeur, 'GET', '/api/bi/risks')).body.alerts.map((a) => a.studentId));
  const other = (await call(tok.jasmin.directeur, 'GET', '/api/bi/risks')).body.alerts.map((a) => a.studentId);
  ok(other.every((id) => !names.has(id)), 'les alertes de deux écoles ne se mélangent pas');
  const st = (await call(tok.strategy || tok.demo.directeur, 'GET', '/api/bi/strategy?newAdj=50')).body;
  ok(st.custom.students > st.scenarios[1].students, 'simulation : +50 % de nouveaux → plus d\'élèves');
  ok(st.recommendations.length > 0, 'recommandations générées');

  console.log('Droits du directeur (lecture seule)');
  const D = tok.demo.directeur;
  const studs = (await call(D, 'GET', '/api/students')).body;
  ok(studs.length > 100, 'le directeur lit les élèves');
  eq((await call(D, 'POST', '/api/classes', { level: 'CM2', section: 'Z', capacity: 20, anneeScolaire: '2026-2027' })).status, 403, 'création de classe refusée');
  eq((await call(D, 'PUT', '/api/students/' + studs[0].id, { firstName: 'X' })).status, 403, 'modification élève refusée');
  eq((await call(D, 'DELETE', '/api/students/' + studs[0].id)).status, 403, 'suppression élève refusée');
  eq((await call(D, 'POST', '/api/payments', { studentId: studs[0].id, amount: 1, method: 'CASH' })).status, 403, 'paiement refusé');
  eq((await call(D, 'POST', '/api/users', { name: 'Test X', email: 'x@x.local', role: 'ADMIN' })).status, 403, 'création d\'utilisateur refusée');
  eq((await call(D, 'POST', '/api/announcements', { title: 'Test', body: 'Test', audience: 'ALL' })).status, 403, 'publication d\'annonce refusée');
  eq((await call(D, 'GET', '/api/audit')).status, 403, 'journal d\'audit réservé à l\'admin');
  eq((await call(D, 'GET', '/api/settings')).status, 200, 'paramètres en lecture');
  eq((await call(D, 'GET', '/api/reports/overview')).status, 200, 'rapports de direction accessibles');
  eq((await call(tok.jasmin.directeur, 'GET', '/api/students/' + studs[0].id)).status, 404, 'élève d\'une autre école → 404');
  eq((await call(tok.demo.admin, 'GET', '/api/students/' + studs[0].id)).status, 200, 'admin de la même école : OK');

  console.log('Droits des autres profils sur les données de démo');
  const pst = (await call(tok.demo.parent, 'GET', '/api/students')).body;
  ok(pst.length >= 1 && pst.length <= 3, 'le parent ne voit que ses enfants');
  const est = (await call(tok.demo.eleve, 'GET', '/api/students')).body;
  eq(est.length, 1, "l'élève ne voit que lui-même");
  const tcl = (await call(tok.demo.prof, 'GET', '/api/classes')).body;
  ok(tcl.length >= 1 && tcl.length < 8, "l'enseignant ne voit que ses classes");
  const pay = (await call(tok.demo.compta, 'GET', '/api/payments')).body;
  ok(pay.length > 100, 'le comptable voit les paiements');
  eq((await call(tok.demo.compta, 'GET', '/api/bi/finance')).status, 403, 'le comptable n\'a pas accès à la BI');
  console.log(`\n${passed} vérifications OK`);
  server.close(); await pool.end();
})().catch((e) => { console.error('ÉCHEC :', e.message); process.exit(1); });
