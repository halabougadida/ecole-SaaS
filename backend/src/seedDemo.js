// Jeux de données de démonstration (3 écoles) — génération déterministe : même graine = mêmes données.
const crypto = require('crypto');
const { q, one, pool } = require('./db');
const { hash } = require('./auth');

const YEAR = '2026-2027', PREV = '2025-2026';
const LEVELS = ['CP', 'CE1', 'CE2', 'CM1', 'CM2'];
const TERMS = { [YEAR]: [['2026-09-14', '2026-12-18'], ['2027-01-04', '2027-03-26'], ['2027-04-12', '2027-06-25']],
                [PREV]: [['2025-09-15', '2025-12-19'], ['2026-01-05', '2026-03-27'], ['2026-04-13', '2026-06-26']] };
const HOLIDAYS = [
  ['Vacances d\'automne', '2025-10-27', '2025-11-01'], ['Vacances d\'hiver', '2025-12-22', '2026-01-04'], ['Vacances de printemps', '2026-03-30', '2026-04-10'],
  ['Vacances d\'automne', '2026-10-26', '2026-10-31'], ['Vacances d\'hiver', '2026-12-21', '2027-01-03'], ['Vacances de printemps', '2027-03-29', '2027-04-09'],
];
const PERIODS = [['08:00', '09:00'], ['09:00', '10:00'], ['10:15', '11:15'], ['11:15', '12:15'], ['14:00', '15:00']];
const SUBJECTS = [['Mathématiques', 3], ['Français', 3], ['Arabe', 2], ['Anglais', 2], ['Sciences', 1.5], ['Éveil', 1], ['Sport', 1]];
const GRADED = ['Mathématiques', 'Français', 'Arabe', 'Anglais', 'Sciences'];
const NEEDS = { Arabe: 3, Anglais: 2, Sciences: 2, Sport: 2 }; // spécialistes ; le titulaire fait Maths 5 / Français 5 / Éveil 3
const F = ['Yasmine', 'Amira', 'Salma', 'Nour', 'Lina', 'Ines', 'Sarra', 'Maram', 'Rim', 'Mariem', 'Aya', 'Eya', 'Fatma', 'Khadija', 'Emna', 'Cyrine', 'Hiba', 'Jihen', 'Malek', 'Chaima'];
const M = ['Mohamed', 'Ahmed', 'Yassine', 'Rayan', 'Adam', 'Omar', 'Ali', 'Youssef', 'Aziz', 'Karim', 'Mehdi', 'Hedi', 'Slim', 'Walid', 'Amine', 'Iyed', 'Fares', 'Bilel', 'Anis', 'Skander'];
const L = ['Trabelsi', 'Ben Salah', 'Gharbi', 'Mejri', 'Bouazizi', 'Jebali', 'Hammami', 'Chebbi', 'Khelifi', 'Dridi', 'Mansouri', 'Ayari', 'Saidi', 'Zouari', 'Belhaj', 'Maaloul', 'Tlili', 'Karray', 'Ferchichi', 'Nasri', 'Ben Ammar', 'Souissi', 'Jlassi', 'Haddad', 'Messaoudi', 'Bouslama', 'Cherif', 'Rebai'];
const TF = ['Mme Ben Ali', 'Mme Hamdi', 'Mme Sassi', 'Mme Lahmar', 'Mme Zribi', 'Mme Kefi', 'Mme Boughanmi', 'Mme Daoud'], TM = ['M. Chaouch', 'M. Rezgui', 'M. Gamoudi', 'M. Abid', 'M. Nefzi', 'M. Hizem', 'M. Fourati', 'M. Selmi'];

const SCHOOLS = [
  { slug: 'demo', name: 'École Démo', plan: 'Premium', address: '12 avenue Habib Bourguiba, Tunis', phone: '71123456', email: 'contact@demo.local',
    cities: ['Tunis', 'La Marsa', 'Carthage', 'Le Bardo', 'Ariana'], cap: 25,
    classes: [['CP', 'A', 24], ['CP', 'B', 25], ['CE1', 'A', 22], ['CE1', 'B', 21], ['CE2', 'A', 20], ['CE2', 'B', 9], ['CM1', 'A', 19], ['CM2', 'A', 18]],
    abs: 0.028, pay: [0.4, 0.35, 0.18, 0.07], shift: 0, low: 0.12, main: ['Yassine', 'Trabelsi'], mainParent: ['M. Trabelsi', 'PERE'], spare: true },
  { slug: 'jasmin', name: 'École Les Jasmins', plan: 'Pro', address: '5 rue de la Corniche, Sousse', phone: '73234567', email: 'contact@jasmin.local',
    cities: ['Sousse', 'Hammam Sousse', 'Kalaa Kebira', 'Msaken', 'Monastir'], cap: 24,
    classes: [['CP', 'A', 20], ['CE1', 'A', 18], ['CE2', 'A', 22], ['CE2', 'B', 12], ['CM1', 'A', 17], ['CM2', 'A', 15]],
    abs: 0.05, pay: [0.25, 0.3, 0.28, 0.17], shift: -0.9, low: 0.3, main: ['Amira', 'Gharbi'], mainParent: ['Mme Gharbi', 'MERE'] },
  { slug: 'horizon', name: 'Groupe Scolaire Horizon', plan: 'Pro', address: '30 avenue de la Liberté, Sfax', phone: '74345678', email: 'contact@horizon.local',
    cities: ['Sfax', 'Sakiet Ezzit', 'Chihia', 'El Ain'], cap: 20,
    classes: [['CP', 'A', 12], ['CE1', 'A', 11], ['CE2', 'A', 13], ['CM1', 'A', 10], ['CM2', 'A', 9]],
    abs: 0.02, pay: [0.5, 0.35, 0.12, 0.03], shift: 0.6, low: 0.08, main: ['Rayan', 'Mejri'], mainParent: ['M. Mejri', 'PERE'] },
];

const PW = (role, slug) => `${role}@${slug}26`;
const ACCOUNTS = { ADMIN: 'Admin', DIRECTOR: 'Directeur', TEACHER: 'Prof', ACCOUNTANT: 'Compta', PARENT: 'Parent', STUDENT: 'Eleve' };

function prng(seed) { let a = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7); return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const uuid = () => crypto.randomUUID();
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s) => new Date(s + 'T12:00:00Z').getUTCDay(); // 0 dim
const clip = (v, a, b) => Math.max(a, Math.min(b, v));

// insertion en masse (colonnes = clés du premier objet)
async function bulk(table, list) {
  if (!list.length) return;
  const cols = Object.keys(list[0]);
  const step = Math.max(1, Math.floor(30000 / cols.length));
  for (let i = 0; i < list.length; i += step) {
    const chunk = list.slice(i, i + step), params = [];
    const values = chunk.map((o) => '(' + cols.map((c) => { params.push(o[c] !== undefined && typeof o[c] === 'object' && o[c] !== null && !(o[c] instanceof Date) ? JSON.stringify(o[c]) : (o[c] ?? null)); return '$' + params.length; }).join(',') + ')');
    await q(`insert into ${table} (${cols.join(',')}) values ${values.join(',')}`, params);
  }
}

async function wipeSchool(slug) {
  const s = await one(`select id from schools where slug=$1`, [slug]);
  if (!s) return;
  const t = (await q(`select table_name from information_schema.columns where column_name='school_id' and table_schema='public'`)).rows.map((r) => r.table_name);
  for (let pass = 0; pass < 8 && t.length; pass++) {
    for (const name of [...t]) { try { await q(`delete from ${name} where school_id=$1`, [s.id]); t.splice(t.indexOf(name), 1); } catch { /* FK : nouvelle passe */ } }
  }
  await q(`delete from schools where id=$1`, [s.id]);
}

async function seedSchool(cfg, today) {
  const rnd = prng(cfg.slug);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const rint = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const gauss = () => (rnd() + rnd() + rnd() + rnd() + rnd() + rnd() - 3) / 0.7071;
  const chance = (p) => rnd() < p;
  const plan = await one(`select id from plans where name=$1`, [cfg.plan]);
  const sid = uuid();
  const terms = TERMS[YEAR].map(([start, end]) => ({ start, end }));
  await q(`insert into schools (id, name, slug, plan_id, status, current_year, address, phone, email, terms) values ($1,$2,$3,$4,'ACTIVE',$5,$6,$7,$8,$9)`,
    [sid, cfg.name, cfg.slug, plan.id, YEAR, cfg.address, cfg.phone, cfg.email, JSON.stringify(terms)]);
  const base = { school_id: sid };
  const slug = cfg.slug;
  const hashes = {}; const pwHash = (role) => (hashes[role] ||= hash(PW(ACCOUNTS[role], slug)));

  // ───── Calendrier ─────
  await bulk('school_events', [...HOLIDAYS.map(([title, a, b]) => ({ ...base, title, type: 'HOLIDAY', start_date: a, end_date: b })),
    { ...base, title: 'Examens du 1er trimestre', type: 'EXAM', start_date: '2026-12-07', end_date: '2026-12-11' },
    { ...base, title: 'Réunion parents-professeurs', type: 'MEETING', start_date: '2026-11-28', end_date: '2026-11-28' },
    { ...base, title: 'Fête de l\'école', type: 'EVENT', start_date: '2027-05-22', end_date: '2027-05-22' }]);
  const holiday = (d) => HOLIDAYS.some(([, a, b]) => d >= a && d <= b);
  const schoolDays = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) if (dow(d) >= 1 && dow(d) <= 5 && !holiday(d)) out.push(d); return out; };
  const termOf = (year, d) => { const t = TERMS[year].findIndex(([a, b]) => d >= a && d <= b); return t < 0 ? 0 : t + 1; };
  const endCur = today < '2027-06-25' ? today : '2027-06-25';

  // ───── Personnel ─────
  const users = [];
  const mkUser = (role, name, email, extra = {}) => { const u = { ...base, id: uuid(), role, name, email, password_hash: pwHash(role), phone: extra.phone || '2' + String(rint(1000000, 9999999)), ...extra }; delete u.engagement; users.push(u); return u; };
  const admin = mkUser('ADMIN', 'Directrice Générale ' + cfg.name.split(' ').pop(), `admin@${slug}.local`, { phone: '73555666' });
  const director = mkUser('DIRECTOR', 'M. Habib Belkhir', `directeur@${slug}.local`, { phone: '73555660' });
  const accountant = mkUser('ACCOUNTANT', 'Mme Souad Ferjani', `compta@${slug}.local`, { phone: '73555667' });
  const nameT = (i) => (i % 2 === 0 ? TF : TM)[Math.floor(i / 2) % 8];
  const classes = cfg.classes.map(([level, section, size], i) => ({ ...base, id: uuid(), level, section, size, capacity: cfg.cap, annee_scolaire: YEAR, i }));
  const mainClass = classes.find((c) => c.level === 'CE1' && c.section === 'A');
  const order = [mainClass, ...classes.filter((c) => c !== mainClass)];
  order.forEach((c, i) => {
    const t = mkUser('TEACHER', nameT(i) + (i >= 8 ? ' ' + L[i] : ''), i === 0 ? `prof@${slug}.local` : `prof${i + 1}@${slug}.local`, { profession: 'Instituteur' });
    c.teacher = t; c.teacher_id = t.id;
  });
  const spec = {};
  [['Arabe', 'M. Ben Youssef'], ['Anglais', 'Mme Trigui'], ['Sciences', 'M. Louati'], ['Sport', 'M. Cherni']].forEach(([s, n], i) => {
    spec[s] = mkUser('TEACHER', n, `prof${classes.length + 1 + i}@${slug}.local`, { profession: 'Enseignant ' + s });
  });
  const spare = cfg.spare ? mkUser('TEACHER', 'Mme Karray (remplaçante)', `prof${classes.length + 5}@${slug}.local`, { profession: 'Remplaçante' }) : null;
  const allTeachers = users.filter((u) => u.role === 'TEACHER');

  // ───── Matières, salles, affectations, tarifs ─────
  const subjects = []; const subjId = {};
  for (const lv of LEVELS) for (const [name, coefficient] of SUBJECTS) { const s = { ...base, id: uuid(), name, coefficient, level: lv }; subjects.push(s); subjId[lv + name] = s.id; }
  const rooms = classes.map((c, i) => ({ ...base, id: uuid(), name: `Salle ${i + 1}`, capacity: cfg.cap }));
  rooms.push({ ...base, id: uuid(), name: 'Laboratoire', capacity: 24 }, { ...base, id: uuid(), name: 'Gymnase', capacity: 60 }, { ...base, id: uuid(), name: 'Bibliothèque', capacity: 30 }, { ...base, id: uuid(), name: 'Salle informatique', capacity: 24 });
  const lab = rooms.find((r) => r.name === 'Laboratoire').id, gym = rooms.find((r) => r.name === 'Gymnase').id;
  const assign = [], slots = [];
  const busy = {}; // teacherId -> Set('d-p')
  const teacherOf = (c, sName) => (spec[sName] ? spec[sName].id : c.teacher_id);
  for (const c of classes) for (const [sName] of SUBJECTS) assign.push({ ...base, id: uuid(), teacher_id: teacherOf(c, sName), subject_id: subjId[c.level + sName], class_id: c.id, annee_scolaire: YEAR });
  for (const c of classes) {
    const free = new Set(Array.from({ length: 25 }, (_, i) => i));
    const place = (sName, n, tid, room) => {
      let placed = 0;
      for (let k = 0; k < 25 && placed < n; k++) {
        const t = (k + c.i * 3 + placed * 7) % 25, b = (busy[tid] ||= new Set());
        if (!free.has(t) || b.has(t)) continue;
        free.delete(t); b.add(t); placed++;
        const [st, en] = PERIODS[t % 5];
        slots.push({ ...base, id: uuid(), class_id: c.id, subject_id: subjId[c.level + sName], teacher_id: tid, room_id: room, day: Math.floor(t / 5) + 1, start_time: st, end_time: en, annee_scolaire: YEAR });
      }
    };
    for (const [sName, n] of Object.entries(NEEDS)) place(sName, n, spec[sName].id, sName === 'Sciences' ? lab : sName === 'Sport' ? gym : rooms[c.i].id);
    const seq = ['Mathématiques', 'Français', 'Mathématiques', 'Français', 'Éveil']; const left = { Mathématiques: 5, Français: 5, Éveil: 3 }; let k = 0;
    for (const t of [...free].sort((a, b) => a - b)) {
      if (!left.Mathématiques && !left.Français && !left.Éveil) break;
      let s = seq[k++ % seq.length], guard = 0; while (!left[s] && guard++ < 6) s = seq[k++ % seq.length];
      if (!left[s]) break; left[s]--; free.delete(t);
      const [st, en] = PERIODS[t % 5];
      slots.push({ ...base, id: uuid(), class_id: c.id, subject_id: subjId[c.level + s], teacher_id: c.teacher_id, room_id: rooms[c.i].id, day: Math.floor(t / 5) + 1, start_time: st, end_time: en, annee_scolaire: YEAR });
    }
  }
  const fees = [
    { ...base, id: uuid(), label: 'Inscription', amount: 100, annee_scolaire: YEAR }, { ...base, id: uuid(), label: 'Scolarité', amount: 960, annee_scolaire: YEAR },
    { ...base, id: uuid(), label: 'Inscription', amount: 100, annee_scolaire: PREV }, { ...base, id: uuid(), label: 'Scolarité', amount: 900, annee_scolaire: PREV }];
  const feeOf = (year, label) => fees.find((f) => f.annee_scolaire === year && f.label === label);

  // ───── Élèves (année courante) ─────
  const parents = []; const students = []; let mainStudent = null;
  const engagementOf = () => { const r = rnd(); return r < cfg.low ? 'low' : r < cfg.low + 0.22 ? 'mid' : 'high'; };
  const newParent = (lastName, gender, force) => {
    const rel = gender;
    const name = (rel === 'PERE' ? 'M. ' : 'Mme ') + (rel === 'PERE' ? pick(M) : pick(F)) + ' ' + lastName;
    const p = mkUser('PARENT', force?.name || name, force?.email || `parent.${parents.length + 1}.${slug}@${slug}.local`, { profession: pick(['Ingénieur', 'Commerçant', 'Enseignant', 'Médecin', 'Employé', 'Artisan', 'Cadre bancaire', 'Infirmière', 'Chauffeur']), address: pick(cfg.cities) });
    p.engagement = engagementOf(); p.rel = rel; p.lastName = lastName; parents.push(p); return p;
  };
  for (const c of classes) {
    const lv = LEVELS.indexOf(c.level);
    for (let k = 0; k < c.size; k++) {
      const isMain = c === mainClass && k === 0;
      let parent;
      if (isMain) { const mp = newParent(cfg.main[1], cfg.mainParent[1], { name: cfg.mainParent[0], email: `parent@${slug}.local` }); mp.engagement = 'high'; parent = mp; }
      else if (parents.length && chance(0.12)) parent = pick(parents.filter((p) => p.email.startsWith('parent.')));
      else parent = newParent(pick(L), chance(0.5) ? 'PERE' : 'MERE');
      const gender = isMain ? (F.includes(cfg.main[0]) ? 'F' : 'M') : chance(0.5) ? 'F' : 'M';
      const lastName = isMain ? cfg.main[1] : parent.lastName;
      const first = isMain ? cfg.main[0] : pick(gender === 'F' ? F : M);
      const entry = 2026 - (chance(0.82) ? lv : rint(0, lv));
      const risk = isMain ? 'normal' : rnd() < 0.09 ? 'weak' : rnd() < 0.07 ? 'drop' : 'normal';
      const ability = isMain ? 12 : clip(12.4 + cfg.shift + gauss() * 2.6 - (risk === 'weak' ? 3.5 : risk === 'drop' ? 3 : 0), 4.5, 18.5);
      const born = 2026 - 6 - lv;
      const st = { ...base, id: uuid(), first_name: first, last_name: lastName, birth_date: `${born}-${String(rint(1, 12)).padStart(2, '0')}-${String(rint(1, 28)).padStart(2, '0')}`,
        gender, address: pick(['12 rue des Jasmins', '8 avenue de la République', '45 rue Ibn Khaldoun', '3 rue de Carthage', '21 impasse des Orangers', '17 avenue Farhat Hached']) + ', ' + parent.address,
        city: parent.address, parent_relation: parent.rel, emergency_phone: parent.phone, class_id: c.id, parent_id: parent.id, entry_year: `${entry}-${entry + 1}`, status: 'ACTIVE',
        created_at: `${entry}-09-0${rint(1, 9)}T09:00:00Z`, _lv: lv, _class: c, _risk: risk, _ab: ability, _parent: parent };
      if (isMain) { const su = mkUser('STUDENT', `${first} ${lastName}`, `eleve@${slug}.local`); st.user_id = su.id; mainStudent = st; }
      students.push(st);
    }
  }
  // inscriptions en attente + départs de l'année en cours
  const pend = [];
  for (let i = 0; i < 3; i++) { const p = pick(parents); pend.push({ ...base, id: uuid(), first_name: pick(i % 2 ? F : M), last_name: p.lastName, birth_date: `${2020 - rint(0, 2)}-0${rint(1, 9)}-1${rint(0, 9)}`, gender: i % 2 ? 'F' : 'M', parent_id: p.id, parent_relation: p.rel, city: p.address, status: 'PENDING', entry_year: YEAR, emergency_phone: p.phone, created_at: `2026-11-0${rint(1, 9)}T10:00:00Z` }); }
  // La population historique (élèves partis) est ajoutée plus bas ; elle sert aux évolutions et à la fidélisation.

  // ───── Élèves partis (historique) ─────
  const REASONS = ['Déménagement', 'Changement d\'établissement', 'Difficultés financières', 'Abandon scolaire', 'Orientation vers le privé', 'Départ à l\'étranger'];
  const leavers = [];
  const cm2Now = students.filter((s) => s._lv === 4).length;
  const nHist = { 2023: [Math.round(cm2Now * 0.6), 4], 2024: [Math.round(cm2Now * 0.8), 5], 2025: [Math.round(cm2Now * 0.95), Math.max(3, Math.round(students.length * 0.045))] };
  for (const [y, [grads, deps]] of Object.entries(nHist)) {
    const Y = Number(y);
    for (let i = 0; i < grads + deps; i++) {
      const grad = i < grads, lvl = grad ? 4 : rint(0, 4);
      const entry = clip(Y - rint(0, lvl), 2020, Y);
      const reason = grad ? 'Fin de cycle' : pick(REASONS);
      const left_at = grad ? `${Y + 1}-06-30` : `${Y + (chance(0.6) ? 0 : 1)}-${String(chance(0.6) ? rint(10, 12) : rint(1, 5)).padStart(2, '0')}-1${rint(0, 8)}`;
      const leftYear = left_at.slice(5, 7) >= '08' ? Number(left_at.slice(0, 4)) : Number(left_at.slice(0, 4)) - 1;
      const gender = chance(0.5) ? 'F' : 'M';
      leavers.push({ ...base, id: uuid(), first_name: pick(gender === 'F' ? F : M), last_name: pick(L), birth_date: `${Y - 6 - lvl + 1}-0${rint(1, 9)}-1${rint(0, 9)}`, gender, status: 'LEFT', entry_year: `${entry}-${entry + 1}`, left_at, left_reason: reason,
        city: pick(cfg.cities), created_at: `${entry}-09-05T09:00:00Z`, _lv: lvl, _leftYear: leftYear, _grad: grad, _ab: clip(12.4 + cfg.shift + gauss() * 2.6, 4.5, 18.5), _risk: grad ? 'normal' : 'weak' });
    }
  }
  // départs déjà survenus durant l'année en cours
  const curLeavers = students.filter((s) => s._risk === 'drop').slice(0, 3);
  for (const s of curLeavers) { s.status = 'LEFT'; s.left_at = `2026-1${rint(0, 1)}-0${rint(2, 9)}`; s.left_reason = pick(REASONS.slice(0, 4)); s.class_id = null; }
  const activeStudents = students.filter((s) => s.status === 'ACTIVE');

  // ───── Insertion des comptes / structure ─────
  const U = users.map((u) => { const o = { ...u }; delete o.rel; delete o.lastName; delete o.engagement; return o; });
  const parentEng = Object.fromEntries(parents.map((p) => [p.id, p.engagement]));
  for (const u of U) if (u.role === 'PARENT') { const e = parentEng[u.id]; const days = e === 'high' ? rint(0, 6) : e === 'mid' ? rint(12, 35) : null; u.last_login_at = days === null ? (chance(0.5) ? null : addDays(today, -rint(70, 140))) : addDays(today, -days); }
  await bulk('users', U.filter((u) => u.role !== 'PARENT' && u.role !== 'STUDENT'));
  await bulk('users', U.filter((u) => u.role === 'PARENT' || u.role === 'STUDENT'));
  const prevClasses = [];
  for (const lv of LEVELS) { const secs = classes.filter((c) => c.level === lv); for (const c of secs) prevClasses.push({ ...base, id: uuid(), level: lv, section: c.section, capacity: cfg.cap, annee_scolaire: PREV, teacher_id: null, _i: c.i, size: 0 }); }
  await bulk('classes', [...classes.map(({ size, i, teacher, ...c }) => c), ...prevClasses.map(({ _i, size, ...c }) => c)]);
  await bulk('subjects', subjects); await bulk('rooms', rooms); await bulk('fee_items', fees);
  await bulk('teacher_assignments', assign); await bulk('timetable_slots', slots);
  const strip = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith('_')));
  await bulk('students', [...students, ...pend, ...leavers].map(strip).map((s) => ({ ...{ id: null, school_id: null, first_name: null, last_name: null, birth_date: null, gender: null, address: null, city: null, parent_relation: null, emergency_phone: null, class_id: null, parent_id: null, user_id: null, entry_year: null, status: null, left_at: null, left_reason: null, created_at: null }, ...s })));

  // ───── Population de l'année précédente (pour les comparaisons) ─────
  const prevPop = [];
  for (const s of students) if (s._lv >= 1 && Number(s.entry_year.slice(0, 4)) <= 2025) prevPop.push({ s, lv: s._lv - 1, until: null });
  for (const s of leavers) if ((s._leftYear === 2025) && s._lv >= 0) prevPop.push({ s, lv: s._lv, until: s._grad ? null : s.left_at });
  const prevClassOf = (lv, idx) => { const secs = prevClasses.filter((c) => c.level === LEVELS[lv]); return secs[idx % secs.length]; };
  prevPop.forEach((p, i) => { p.pc = prevClassOf(p.lv, i); });

  // ───── Notes ─────
  const evals = [], grades = [];
  const mkEval = (c, year, subj, term, title, type, date, max = 20) => { const e = { ...base, id: uuid(), class_id: c.id, subject_id: subjId[c.level + subj], title, type, term, date, max_score: max, annee_scolaire: year, _subj: subj }; evals.push(e); return e; };
  const nth = (year, term, k, n) => { const [a, b] = TERMS[year][term - 1]; const days = schoolDays(a, b); return days[Math.min(days.length - 1, Math.floor(((k + 0.5) / n) * days.length))]; };
  const gradeEval = (e, pop, year, term) => {
    const classEffect = gauss() * 0.5;
    for (const p of pop) {
      const s = p.s || p;
      if (p.until && e.date > p.until) continue;
      const trend = s._risk === 'weak' ? -0.8 : s._risk === 'drop' ? -1.2 : 0.25;
      const base_ = s._ab + (year === PREV ? 0 : -0.1) + trend * (term - 1) + classEffect + (e._subj === 'Mathématiques' ? -0.4 : e._subj === 'Arabe' ? 0.3 : 0);
      const sc = clip(Math.round((base_ + gauss() * 1.5) * 4) / 4, 0, 20);
      if (chance(0.015)) continue; // absent le jour de l'évaluation
      grades.push({ ...base, id: uuid(), evaluation_id: e.id, student_id: s.id, score: sc, annee_scolaire: year });
    }
  };
  for (const pc of prevClasses) {
    const pop = prevPop.filter((p) => p.pc === pc);
    for (const subj of GRADED) for (let t = 1; t <= 3; t++) {
      const specs = [['Contrôle 1', 'CONTROLE', 0, 3], ['Contrôle 2', 'CONTROLE', 1, 3], [`Examen T${t}`, 'EXAMEN', 2, 3]];
      for (const [title, type, k, n] of specs) { const e = mkEval(pc, PREV, subj, t, `${title} — ${subj}`, type, nth(PREV, t, k, n)); gradeEval(e, pop, PREV, t); }
    }
  }
  for (const c of classes) {
    const pop = activeStudents.filter((s) => s._class === c).concat(curLeavers.filter((s) => s._class === c));
    for (const subj of GRADED) {
      for (const [title, k, n] of [['Contrôle 1', 0, 3], ['Contrôle 2', 1, 3]]) { const e = mkEval(c, YEAR, subj, 1, `${title} — ${subj}`, 'CONTROLE', nth(YEAR, 1, k, n)); if (e.date <= today) gradeEval(e, pop.filter((s) => !s.left_at || e.date <= s.left_at), YEAR, 1); }
      mkEval(c, YEAR, subj, 1, `Examen T1 — ${subj}`, 'EXAMEN', nth(YEAR, 1, 2.0, 3) > '2026-12-07' ? '2026-12-08' : nth(YEAR, 1, 2.0, 3));
    }
  }
  await bulk('evaluations', evals.map(strip)); await bulk('grades', grades);

  // ───── Absences ─────
  const abs = [];
  const genAbs = (s, from, to, year, until) => {
    const mult = s._risk === 'drop' ? 5 : s._risk === 'weak' ? 2.2 : 1;
    for (const d of schoolDays(from, to)) {
      if (until && d > until) break;
      if (chance(cfg.abs * mult * (dow(d) === 1 || dow(d) === 5 ? 1.4 : 0.9))) abs.push({ ...base, id: uuid(), student_id: s.id, date: d, justified: chance(s._risk === 'drop' ? 0.2 : 0.62), reason: pick(['Maladie', 'Rendez-vous médical', 'Raison familiale', 'Non précisé', 'Voyage']), annee_scolaire: year });
    }
  };
  for (const s of students) if (s._lv >= 0 && s.status !== 'PENDING') genAbs(s, '2026-09-14', endCur, YEAR, s.left_at);
  for (const p of prevPop) genAbs(p.s, '2025-09-15', '2026-06-26', PREV, p.until);
  await bulk('absences', abs);

  // ───── Paiements ─────
  const pays = []; const counter = { [YEAR]: 0, [PREV]: 0 };
  const METHODS = ['CASH', 'TRANSFER', 'MOBILE', 'CASH'];
  const receipt = (y) => `R-${y}-${String(++counter[y]).padStart(5, '0')}`;
  const pay = (s, y, fee, amount, date) => pays.push({ ...base, id: uuid(), student_id: s.id, amount, method: pick(METHODS), paid_at: date + 'T1' + rint(0, 5) + ':' + String(rint(10, 59)) + ':00Z', receipt_no: receipt(y), status: 'CONFIRMED', fee_item_id: fee.id, label: fee.label, annee_scolaire: y, created_at: s.created_at || date + 'T08:00:00Z' });
  const due = (s, y, fee, amount, created) => { if (amount > 0.004) pays.push({ ...base, id: uuid(), student_id: s.id, amount: Math.round(amount * 100) / 100, status: 'PENDING', fee_item_id: fee.id, label: fee.label, annee_scolaire: y, created_at: created + 'T08:00:00Z' }); };
  const profileOf = () => { const r = rnd(); let a = 0; const names = ['full', 'ontime', 'late', 'def']; for (let i = 0; i < 4; i++) { a += cfg.pay[i]; if (r < a) return names[i]; } return 'def'; };
  const insc = feeOf(YEAR, 'Inscription'), scol = feeOf(YEAR, 'Scolarité');
  for (const s of activeStudents) {
    const prof = isMainFix(s) || profileOf();
    s._profile = prof;
    const d0 = `2026-09-${String(rint(1, 12)).padStart(2, '0')}`;
    if (prof !== 'def' || chance(0.4)) pay(s, YEAR, insc, 100, d0); else due(s, YEAR, insc, 100, '2026-09-01');
    if (prof === 'full') { if (chance(0.5)) pay(s, YEAR, scol, 960, d0); else { pay(s, YEAR, scol, 480, d0); pay(s, YEAR, scol, 480, `2026-10-${String(rint(1, 20)).padStart(2, '0')}`); } }
    else if (prof === 'ontime') { pay(s, YEAR, scol, 320, d0); if (chance(0.4)) pay(s, YEAR, scol, 320, `2026-11-0${rint(1, 9)}`); due(s, YEAR, scol, chance(0.4) ? 320 : 640, '2026-09-01'); }
    else if (prof === 'late') { const part = pick([0, 100, 160, 200]); if (part) pay(s, YEAR, scol, part, `2026-10-${String(rint(1, 25)).padStart(2, '0')}`); due(s, YEAR, scol, 960 - part, '2026-09-01'); }
    else due(s, YEAR, scol, 960, '2026-09-01');
  }
  function isMainFix(s) { return s === mainStudent ? 'late' : null; }
  const pI = feeOf(PREV, 'Inscription'), pS = feeOf(PREV, 'Scolarité');
  for (const { s, until } of prevPop) {
    const bad = s._risk === 'weak' ? 0.22 : 0.07;
    const base0 = `2025-09-${String(rint(2, 20)).padStart(2, '0')}`;
    const mk = { created_at: '2025-09-01T08:00:00Z', first: s };
    pay({ ...s, created_at: '2025-09-01T08:00:00Z' }, PREV, pI, 100, base0);
    const tranches = [[`2025-09-${String(rint(15, 28)).padStart(2, '0')}`, 300], [`2026-01-${String(rint(5, 28)).padStart(2, '0')}`, 300], [`2026-04-${String(rint(10, 28)).padStart(2, '0')}`, 300]];
    for (let i = 0; i < 3; i++) {
      const stop = until && tranches[i][0] > until;
      if (stop) break;
      if (chance(bad * (i + 1))) { due(s, PREV, pS, 300 * (3 - i), '2025-09-01'); break; }
      pay({ ...s, created_at: '2025-09-01T08:00:00Z' }, PREV, pS, tranches[i][1], tranches[i][0].replace(/-(\d\d)$/, (m, d) => '-' + String(Number(d) + (chance(0.25) ? 0 : 0)).padStart(2, '0')));
    }
  }
  await bulk('payments', pays);

  // ───── Absences des enseignants (RH) ─────
  const tAbs = [];
  allTeachers.filter((t) => t !== spare).forEach((t, i) => { const n = i === 2 ? 6 : i === 5 ? 4 : chance(0.5) ? rint(0, 2) : 0; for (let k = 0; k < n; k++) { const d = pick(schoolDays('2026-09-14', endCur)); tAbs.push({ ...base, id: uuid(), teacher_id: t.id, date: d, reason: pick(['Maladie', 'Formation', 'Congé exceptionnel']), replaced_by: chance(0.65) ? (spare || pick(allTeachers)).id : null }); } });
  const seen = new Set(); await bulk('teacher_absences', tAbs.filter((a) => { const k = a.teacher_id + a.date; if (seen.has(k)) return false; seen.add(k); return true; }));

  // ───── Communication : annonces, messages, lectures ─────
  await bulk('announcements', [
    ['Rentrée scolaire 2026-2027', 'Bienvenue à toutes les familles. L\'accueil des élèves se fait dès 7h45.', 'ALL', '2026-09-08'],
    ['Calendrier des évaluations du 1er trimestre', 'Les contrôles ont lieu en octobre et novembre ; les examens du 7 au 11 décembre.', 'PARENT', '2026-10-05'],
    ['Vacances d\'automne', 'L\'école sera fermée du 26 au 31 octobre inclus.', 'ALL', '2026-10-20'],
    ['Réunion pédagogique', 'Conseil des enseignants le vendredi après les cours.', 'TEACHER', '2026-11-02'],
    ['Réunion parents-professeurs', 'Rendez-vous le samedi 28 novembre pour échanger sur les résultats.', 'PARENT', '2026-11-09'],
  ].map(([title, body, audience, d]) => ({ ...base, id: uuid(), author_id: admin.id, title, body, audience, created_at: d + 'T08:00:00Z' })));
  const msgs = [], recs = [];
  const mkMsg = (sender, subject, body, sent, to, o = {}) => { const m = { ...base, id: uuid(), sender_id: sender.id, subject, body, status: 'SENT', sent_at: sent + 'T09:00:00Z', created_at: sent + 'T09:00:00Z', student_id: o.student || null, category: o.category || null }; msgs.push(m); for (const [u, readP] of to) recs.push({ ...base, id: uuid(), message_id: m.id, user_id: u.id, read_at: chance(readP) ? addDays(sent, rint(0, 3)) + 'T18:00:00Z' : null }); return m; };
  const readP = (p) => ({ high: 0.93, mid: 0.55, low: 0.05 }[parentEng[p.id]]);
  const circulars = [['Informations de rentrée', '2026-09-10'], ['Calendrier des évaluations', '2026-10-05'], ['Rappel : règlement des frais de scolarité', '2026-10-12'], ['Fermeture de l\'école — vacances d\'automne', '2026-10-20'], ['Sortie pédagogique', '2026-11-04'], ['Réunion parents-professeurs du 28 novembre', '2026-11-09']];
  for (const [sub, d] of circulars) if (d <= today) mkMsg(admin, sub, 'Chers parents, veuillez trouver ci-joint les informations relatives à ' + sub.toLowerCase() + '. Cordialement, l\'administration.', d, parents.map((p) => [p, readP(p)]));
  const flagged = activeStudents.filter((s) => s._risk !== 'normal' || ['late', 'def'].includes(s._profile));
  for (const s of flagged.slice(0, 26)) { const pr = s._parent, t = s._class.teacher; mkMsg(t, `Suivi de ${s.first_name} — résultats et assiduité`, `Bonjour, je souhaite vous rencontrer au sujet de ${s.first_name}.`, addDays('2026-10-05', rint(0, 35)), [[pr, readP(pr)]], { student: s.id }); }
  for (const s of activeStudents.filter((x) => x._profile === 'def' || x._profile === 'late').slice(0, 14)) mkMsg(accountant, 'Rappel de paiement', `Il reste un solde à régler pour ${s.first_name} ${s.last_name}.`, addDays('2026-10-15', rint(0, 25)), [[s._parent, readP(s._parent)]], { student: s.id });
  const reqs = [['REQUEST', 'Demande d\'attestation de scolarité'], ['REQUEST', 'Demande de rendez-vous avec la maîtresse'], ['REQUEST', 'Justificatif d\'absence'], ['COMPLAINT', 'Réclamation : note du dernier contrôle'], ['COMPLAINT', 'Réclamation : erreur sur la facture'], ['COMPLAINT', 'Réclamation : problème de transport scolaire'], ['REQUEST', 'Demande de changement de classe']];
  const nReq = Math.round(parents.length * 0.16);
  for (let i = 0; i < nReq; i++) {
    const p = pick(parents.filter((x) => parentEng[x.id] !== 'low')), kid = students.find((s) => s._parent === p);
    const [cat, sub] = pick(reqs), d = addDays('2026-09-20', rint(0, 50)); if (d > today) continue;
    const target = cat === 'COMPLAINT' && chance(0.5) ? director : chance(0.5) ? admin : (kid?._class.teacher || admin);
    mkMsg(p, sub, 'Bonjour, ' + sub.toLowerCase() + ' pour mon enfant. Merci de votre retour.', d, [[target, 0.9]], { category: cat, student: kid?.id });
    const answered = chance(cat === 'COMPLAINT' ? 0.55 : 0.8) || d < '2026-09-30';
    if (answered && addDays(d, 2) <= today) mkMsg(target, 'Re: ' + sub, 'Bonjour, nous avons bien pris en compte votre demande.', addDays(d, rint(1, 3)), [[p, readP(p)]]);
  }
  await bulk('messages', msgs); await bulk('message_recipients', recs);

  const info = { slug, students: activeStudents.length, classes: classes.length, evals: evals.length, grades: grades.length, absences: abs.length, payments: pays.length, leavers: leavers.length, messages: msgs.length };
  return info;
}

async function seedDemoSchools({ force = false } = {}) {
  const today = new Date().toISOString().slice(0, 10) < '2026-11-16' ? '2026-11-16' : new Date().toISOString().slice(0, 10);
  for (const cfg of SCHOOLS) {
    const ex = await one(`select id, (select count(*)::int from students s where s.school_id = schools.id) n from schools where slug=$1`, [cfg.slug]);
    if (ex && ex.n >= 20 && !force) { console.log(`École ${cfg.slug} déjà présente`); continue; }
    if (ex) await wipeSchool(cfg.slug);
    console.log('Création de', cfg.slug, JSON.stringify(await seedSchool(cfg, today)));
  }
}
module.exports = { seedDemoSchools, SCHOOLS, PW, ACCOUNTS };
