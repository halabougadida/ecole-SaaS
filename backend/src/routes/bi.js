// Business Intelligence & aide à la décision — réservé au directeur et à l'administrateur de l'école.
// Tout est calculé à la volée à partir des tables métier (toujours filtré par school_id du jeton).
const express = require('express');
const { rows } = require('../db');
const { auth, requireRole } = require('../auth');
const { wrap } = require('../crud');
const V = require('../validate');

const r = express.Router();
r.use(auth, requireRole('ADMIN', 'DIRECTOR'));

// Seuils (affichés dans l'interface : hypothèses explicites)
const T = { overload: 20, underload: 10, full: 0.95, under: 0.5, pass: 10, repeatAbs: 5, weeklyCapacityH: 25, lowRead: 0.2 };
const r1 = (n) => Math.round(n * 10) / 10, r2 = (n) => Math.round(n * 100) / 100, pct = (a, b) => (b ? r1((a / b) * 100) : 0);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const sy = (y) => Number(String(y).slice(0, 4));
const yearStr = (n) => `${n}-${n + 1}`;
const schoolYearOf = (d) => (d.slice(5, 7) >= '08' ? Number(d.slice(0, 4)) : Number(d.slice(0, 4)) - 1);
const MONTHS = ['09', '10', '11', '12', '01', '02', '03', '04', '05', '06'];
const MFR = { '09': 'Sept', 10: 'Oct', 11: 'Nov', 12: 'Déc', '01': 'Janv', '02': 'Févr', '03': 'Mars', '04': 'Avr', '05': 'Mai', '06': 'Juin' };
const dow = (s) => new Date(s + 'T12:00:00Z').getUTCDay();
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ctx = (req) => ({ sid: req.user.schoolId, year: req.school.currentYear, prev: yearStr(sy(req.school.currentYear) - 1), today: V.todayStr(req), terms: req.school.terms || [] });
const clsName = (c) => `${c.level} ${c.section}`;

// jours de classe écoulés d'une année (hors week-ends et congés), pour calculer des taux d'absentéisme
async function schoolDaysCount(sid, from, to) {
  const hol = await rows(`select start_date, end_date from school_events where school_id=$1 and deleted_at is null and type='HOLIDAY'`, [sid]);
  let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (dow(d) >= 1 && dow(d) <= 5 && !hol.some((h) => d >= h.startDate && d <= h.endDate)) n++;
  return n;
}
const yearBounds = (year, c) => (year === c.year && c.terms.length ? [c.terms[0].start, c.terms[2].end] : [`${sy(year)}-09-15`, `${sy(year) + 1}-06-26`]);

// ───── Indicateurs par élève (année courante), partagés par plusieurs tableaux de bord ─────
async function studentMetrics(req) {
  const c = ctx(req);
  const students = await rows(
    `select s.id, s.first_name, s.last_name, s.class_id, s.parent_id, s.city, s.entry_year, cl.level, cl.section, u.name parent_name, u.phone parent_phone, u.last_login_at
       from students s left join classes cl on cl.id=s.class_id left join users u on u.id=s.parent_id
      where s.school_id=$1 and s.deleted_at is null and s.status='ACTIVE'`, [c.sid]);
  const grades = await rows(
    `select g.student_id, e.term, e.date, sj.name subject, sj.coefficient, g.score / e.max_score * 20 sc from grades g
       join evaluations e on e.id=g.evaluation_id join subjects sj on sj.id=e.subject_id
      where g.school_id=$1 and g.deleted_at is null and e.deleted_at is null and e.annee_scolaire=$2`, [c.sid, c.year]);
  const abs = await rows(`select student_id, date, justified from absences where school_id=$1 and deleted_at is null and annee_scolaire=$2`, [c.sid, c.year]);
  const fin = await rows(
    `select s.id,
       coalesce((select sum(f.amount) from fee_items f where f.school_id=s.school_id and f.annee_scolaire=$2 and f.deleted_at is null and (f.level is null or f.level=cl.level)),0)::float expected,
       coalesce((select sum(f.amount) from fee_items f where f.school_id=s.school_id and f.annee_scolaire=$2 and f.deleted_at is null and (f.level is null or f.level=cl.level) and lower(f.label) like 'inscription%'),0)::float enrol_fee,
       coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.annee_scolaire=$2 and p.deleted_at is not null and p.status='PENDING' and p.fee_item_id is not null),0)::float waived,
       coalesce((select sum(p.amount) from payments p where p.student_id=s.id and p.annee_scolaire=$2 and p.deleted_at is null and p.status='CONFIRMED'),0)::float paid,
       (select max(p.paid_at) from payments p where p.student_id=s.id and p.annee_scolaire=$2 and p.deleted_at is null and p.status='CONFIRMED') last_paid
     from students s left join classes cl on cl.id=s.class_id where s.school_id=$1 and s.deleted_at is null and s.status='ACTIVE'`, [c.sid, c.year]);
  const started = c.terms.filter((t) => t.start <= c.today).length || 1;
  const finBy = Object.fromEntries(fin.map((f) => [f.id, f]));
  const reads = await rows(
    `select r.user_id, count(*)::int n, count(r.read_at)::int as read from message_recipients r join messages m on m.id=r.message_id
      where r.school_id=$1 and r.hidden_at is null and m.status='SENT' and m.sender_id <> r.user_id group by r.user_id`, [c.sid]);
  const readBy = Object.fromEntries(reads.map((x) => [x.userId, x]));
  const gBy = {}, aBy = {};
  for (const g of grades) (gBy[g.studentId] ||= []).push(g);
  for (const a of abs) (aBy[a.studentId] ||= []).push(a);
  const lastMonth = addDays(c.today, -30);
  return {
    c, started,
    list: students.map((s) => {
      const gs = gBy[s.id] || [], as = aBy[s.id] || [], f = finBy[s.id] || { expected: 0, paid: 0, waived: 0, enrolFee: 0 };
      const wsum = gs.reduce((x, g) => x + g.coefficient, 0);
      const average = wsum ? gs.reduce((x, g) => x + g.sc * g.coefficient, 0) / wsum : null;
      const sorted = [...gs].sort((a, b) => a.date.localeCompare(b.date)), half = Math.floor(sorted.length / 2);
      const trend = sorted.length >= 6 ? avg(sorted.slice(half).map((g) => g.sc)) - avg(sorted.slice(0, half).map((g) => g.sc)) : null;
      const bySubj = {}; for (const g of gs) (bySubj[g.subject] ||= []).push(g.sc);
      const subj = Object.entries(bySubj).map(([name, v]) => ({ name, avg: avg(v) })).sort((a, b) => a.avg - b.avg);
      const expected = f.expected - f.waived, dueNow = (f.enrolFee + (f.expected - f.enrolFee) * Math.min(1, started / 3)) - f.waived;
      const rd = readBy[s.parentId];
      return { id: s.id, name: `${s.firstName} ${s.lastName}`, classId: s.classId, cls: s.level ? clsName(s) : '—', level: s.level, city: s.city, parentId: s.parentId, parent: s.parentName, phone: s.parentPhone,
        average: average === null ? null : r2(average), trend: trend === null ? null : r2(trend), weakest: subj[0] || null,
        absences: as.length, unjustified: as.filter((a) => !a.justified).length, recentAbs: as.filter((a) => a.date >= lastMonth).length,
        expected, paid: f.paid, balance: r2(expected - f.paid), lateAmount: r2(Math.max(0, dueNow - f.paid)), lastPaid: f.lastPaid,
        readRate: rd && rd.n ? rd.read / rd.n : null, lastLogin: s.lastLoginAt };
    }),
  };
}

// ───── 1. Vue générale ─────
async function general(req) {
  const c = ctx(req);
  const classes = await rows(
    `select cl.id, cl.level, cl.section, cl.capacity, count(s.id)::int students from classes cl
       left join students s on s.class_id=cl.id and s.deleted_at is null and s.status='ACTIVE'
      where cl.school_id=$1 and cl.deleted_at is null and cl.annee_scolaire=$2 group by cl.id order by cl.level, cl.section`, [c.sid, c.year]);
  const byClass = classes.map((k) => {
    const rate = k.students / k.capacity;
    return { id: k.id, name: clsName(k), level: k.level, students: k.students, capacity: k.capacity, fillRate: pct(k.students, k.capacity), alert: rate > 1 ? 'OVER' : rate >= T.full ? 'FULL' : rate < T.under ? 'UNDER' : null };
  });
  const lv = {}; for (const k of byClass) { const l = (lv[k.level] ||= { level: k.level, students: 0, capacity: 0, classes: 0 }); l.students += k.students; l.capacity += k.capacity; l.classes++; }
  const t = (await rows(`select (select count(*)::int from users where school_id=$1 and role='TEACHER' and deleted_at is null) teachers,
      (select count(*)::int from students where school_id=$1 and deleted_at is null and status='PENDING') pending`, [c.sid]))[0];
  const evolution = await enrolmentHistory(c);
  const students = byClass.reduce((a, k) => a + k.students, 0), capacity = byClass.reduce((a, k) => a + k.capacity, 0);
  return { year: c.year, totals: { students, teachers: t.teachers, classes: classes.length, pending: t.pending, capacity, occupancy: pct(students, capacity) },
    byLevel: Object.values(lv).map((l) => ({ ...l, fillRate: pct(l.students, l.capacity) })), byClass, evolution: evolution.years,
    alerts: byClass.filter((k) => k.alert).map((k) => ({ cls: k.name, type: k.alert, students: k.students, capacity: k.capacity })), thresholds: { full: T.full, under: T.under } };
}

// historique des effectifs par année scolaire (présents, nouveaux, départs, fin de cycle, taux de renouvellement)
async function enrolmentHistory(c) {
  const all = await rows(`select entry_year, status, left_at, left_reason, city from students where school_id=$1 and deleted_at is null and status in ('ACTIVE','LEFT')`, [c.sid]);
  const S = all.map((s) => ({ e: s.entryYear ? sy(s.entryYear) : sy(c.year), l: s.leftAt ? schoolYearOf(s.leftAt) : null, reason: s.leftReason, city: s.city }));
  const cur = sy(c.year), first = Math.min(cur, ...S.map((s) => s.e));
  const present = (y) => S.filter((s) => s.e <= y && (s.l === null || s.l >= y));
  const years = [];
  for (let y = Math.max(first, cur - 4); y <= cur; y++) {
    const p = present(y), prevP = y > first ? present(y - 1) : [];
    const leftNow = S.filter((s) => s.l === y);
    const grads = leftNow.filter((s) => s.reason === 'Fin de cycle').length;
    const deps = leftNow.length - grads;
    const stayed = prevP.filter((s) => s.l === null || s.l >= y).length, base = prevP.filter((s) => !(s.l === y - 1 && s.reason === 'Fin de cycle')).length;
    years.push({ year: yearStr(y), students: p.length, newcomers: S.filter((s) => s.e === y).length, reenrolled: y > first ? stayed : 0, departures: deps, graduates: grads, retention: y > first && base ? pct(stayed, base) : null });
  }
  return { years, S };
}

// ───── 2. Finance ─────
async function finance(req) {
  const c = ctx(req), m = await studentMetrics(req);
  const L = m.list, expected = L.reduce((a, s) => a + s.expected, 0), collected = L.reduce((a, s) => a + s.paid, 0);
  const dueNow = L.reduce((a, s) => a + Math.min(s.expected, s.paid + s.lateAmount), 0);
  const monthlyOf = async (year) => {
    const rs = await rows(`select to_char(paid_at at time zone 'UTC','MM') m, sum(amount)::float total from payments where school_id=$1 and deleted_at is null and status='CONFIRMED' and annee_scolaire=$2 group by 1`, [c.sid, year]);
    return Object.fromEntries(rs.map((x) => [x.m, x.total]));
  };
  const cm = await monthlyOf(c.year), pm = await monthlyOf(c.prev);
  const monthly = MONTHS.map((mo) => ({ month: MFR[mo], current: cm[mo] ?? 0, previous: pm[mo] ?? 0 }));
  // Prévision : reste à encaisser × taux de recouvrement final de l'an dernier, réparti selon la saisonnalité de l'an dernier
  const pv = (await rows(`select coalesce(sum(amount) filter (where status='CONFIRMED'),0)::float paid, coalesce(sum(amount),0)::float total from payments where school_id=$1 and deleted_at is null and annee_scolaire=$2`, [c.sid, c.prev]))[0];
  const prevRate = pv.total ? pv.paid / pv.total : 0.9;
  const curMonth = c.today.slice(5, 7), idx = MONTHS.indexOf(curMonth);
  const future = MONTHS.slice(idx + 1);
  const remaining = Math.max(0, expected - collected), projected = remaining * prevRate;
  const shares = future.map((mo) => pm[mo] || 0), sum = shares.reduce((a, b) => a + b, 0);
  const forecast = future.map((mo, i) => ({ month: MFR[mo], amount: r2(projected * (sum ? shares[i] / sum : 1 / future.length)) }));
  const late = L.filter((s) => s.lateAmount > 0.5).map((s) => ({ studentId: s.id, student: s.name, cls: s.cls, parent: s.parent, phone: s.phone, late: s.lateAmount, balance: s.balance,
    daysSincePayment: s.lastPaid ? Math.floor((new Date(c.today) - new Date(s.lastPaid)) / 86400000) : null })).sort((a, b) => b.late - a.late);
  const buckets = [['À jour', (s) => s.lateAmount <= 0.5], ['Retard < 200', (s) => s.lateAmount > 0.5 && s.lateAmount < 200], ['Retard 200–400', (s) => s.lateAmount >= 200 && s.lateAmount < 400], ['Retard ≥ 400', (s) => s.lateAmount >= 400]];
  const byClass = {}; for (const s of L) { const k = (byClass[s.cls] ||= { cls: s.cls, expected: 0, collected: 0 }); k.expected += s.expected; k.collected += s.paid; }
  return { year: c.year, expected: r2(expected), collected: r2(collected), remaining: r2(remaining), recoveryRate: pct(collected, expected),
    dueToDate: r2(dueNow), recoveryToDate: pct(collected, dueNow), lateTotal: r2(late.reduce((a, s) => a + s.late, 0)), lateCount: late.length, students: L.length,
    monthly, forecast, projectedYearEnd: r2(collected + projected), prevRecoveryRate: r1(prevRate * 100), late: late.slice(0, 25),
    distribution: buckets.map(([label, f]) => ({ label, count: L.filter(f).length })),
    byClass: Object.values(byClass).map((k) => ({ ...k, rate: pct(k.collected, k.expected) })).sort((a, b) => a.cls.localeCompare(b.cls)),
    assumptions: `Échéancier supposé : inscription due dès l'entrée ; scolarité répartie sur les 3 trimestres (${m.started}/3 échu à ce jour). Prévision = reste à encaisser × taux de recouvrement final de l'an dernier (${r1(prevRate * 100)} %), réparti selon la saisonnalité de l'an dernier.` };
}

// ───── 3. Pédagogie ─────
async function pedagogy(req) {
  const c = ctx(req), m = await studentMetrics(req);
  const g = await rows(
    `select e.annee_scolaire as year, e.term, cl.level, cl.section, cl.id class_id, sj.name subject, g.score / e.max_score * 20 sc
       from grades g join evaluations e on e.id=g.evaluation_id join classes cl on cl.id=e.class_id join subjects sj on sj.id=e.subject_id
      where g.school_id=$1 and g.deleted_at is null and e.deleted_at is null`, [c.sid]);
  const cur = g.filter((x) => x.year === c.year);
  const grp = (arr, key) => { const o = {}; for (const x of arr) (o[key(x)] ||= []).push(x.sc); return o; };
  const out = (o, f = (k) => k) => Object.entries(o).map(([k, v]) => ({ name: f(k), avg: r2(avg(v)), n: v.length }));
  const withAvg = m.list.filter((s) => s.average !== null);
  const passRate = (arr) => pct(arr.filter((s) => s.average >= T.pass).length, arr.length);
  const byClassStu = {}; for (const s of withAvg) (byClassStu[s.cls] ||= []).push(s);
  const byClass = Object.entries(byClassStu).map(([cls, a]) => ({ cls, avg: r2(avg(a.map((s) => s.average))), passRate: passRate(a), students: a.length })).sort((a, b) => a.cls.localeCompare(b.cls));
  const byLevel = {}; for (const s of withAvg) (byLevel[s.level] ||= []).push(s);
  const struggling = withAvg.filter((s) => s.average < T.pass || (s.average < 11.5 && s.trend !== null && s.trend <= -1.5)).sort((a, b) => a.average - b.average);
  const term = (year) => [1, 2, 3].map((t) => { const v = g.filter((x) => x.year === year && x.term === t).map((x) => x.sc); return v.length ? r2(avg(v)) : null; });
  return { year: c.year, passMark: T.pass, overall: withAvg.length ? r2(avg(withAvg.map((s) => s.average))) : null, passRate: passRate(withAvg), failRate: withAvg.length ? r1(100 - passRate(withAvg)) : 0, students: withAvg.length,
    byClass, byLevel: Object.entries(byLevel).map(([level, a]) => ({ level, avg: r2(avg(a.map((s) => s.average))), passRate: passRate(a), students: a.length })).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)),
    bySubject: out(grp(cur, (x) => x.subject)).sort((a, b) => b.avg - a.avg).map((x, i) => ({ ...x, rank: i + 1 })),
    subjectByClass: Object.entries(grp(cur, (x) => `${x.level} ${x.section}|${x.subject}`)).map(([k, v]) => { const [cls, subject] = k.split('|'); return { cls, subject, avg: r2(avg(v)) }; }),
    terms: { current: term(c.year), previous: term(c.prev) },
    struggling: struggling.slice(0, 30).map((s) => ({ studentId: s.id, student: s.name, cls: s.cls, average: s.average, trend: s.trend, weakest: s.weakest && { subject: s.weakest.name, avg: r1(s.weakest.avg) },
      needsSupport: s.average < 9 || (s.trend !== null && s.trend <= -1.5), absences: s.absences })), strugglingCount: struggling.length };
}
const LEVELS = ['CP', 'CE1', 'CE2', 'CM1', 'CM2'];

// ───── 4. Absences ─────
async function absences(req) {
  const c = ctx(req), m = await studentMetrics(req);
  const [from, to] = yearBounds(c.year, c), days = await schoolDaysCount(c.sid, from, c.today < to ? c.today : to);
  const tot = m.list.reduce((a, s) => a + s.absences, 0), unj = m.list.reduce((a, s) => a + s.unjustified, 0);
  const byClass = {}; for (const s of m.list) { const k = (byClass[s.cls] ||= { cls: s.cls, students: 0, absences: 0, unjustified: 0 }); k.students++; k.absences += s.absences; k.unjustified += s.unjustified; }
  const monthlyOf = async (year) => Object.fromEntries((await rows(`select to_char(date,'MM') m, count(*)::int n from absences where school_id=$1 and deleted_at is null and annee_scolaire=$2 group by 1`, [c.sid, year])).map((x) => [x.m, x.n]));
  const cm = await monthlyOf(c.year), pm = await monthlyOf(c.prev);
  const withG = m.list.filter((s) => s.average !== null);
  const bands = [['0–2', 0, 2], ['3–5', 3, 5], ['6–9', 6, 9], ['10 et +', 10, 999]].map(([label, a, b]) => { const v = withG.filter((s) => s.absences >= a && s.absences <= b); return { label, students: v.length, avg: v.length ? r2(avg(v.map((s) => s.average))) : null }; });
  const xs = withG.map((s) => s.absences), ys = withG.map((s) => s.average), mx = avg(xs), my = avg(ys);
  const cov = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0), den = Math.sqrt(xs.reduce((a, x) => a + (x - mx) ** 2, 0) * ys.reduce((a, y) => a + (y - my) ** 2, 0));
  const corr = den ? r2(cov / den) : 0;
  const repeat = m.list.filter((s) => s.absences >= T.repeatAbs || s.recentAbs >= 3).sort((a, b) => b.absences - a.absences);
  return { year: c.year, schoolDays: days, totalAbsences: tot, justified: tot - unj, unjustified: unj, rate: pct(tot, days * m.list.length), repeatThreshold: T.repeatAbs,
    byClass: Object.values(byClass).map((k) => ({ ...k, justified: k.absences - k.unjustified, rate: pct(k.absences, days * k.students) })).sort((a, b) => a.cls.localeCompare(b.cls)),
    monthly: MONTHS.map((mo) => ({ month: MFR[mo], current: cm[mo] ?? 0, previous: pm[mo] ?? 0 })),
    repeat: repeat.slice(0, 25).map((s) => ({ studentId: s.id, student: s.name, cls: s.cls, absences: s.absences, unjustified: s.unjustified, recent: s.recentAbs, average: s.average, rate: pct(s.absences, days) })), repeatCount: repeat.length,
    relation: { bands, correlation: corr, reading: corr <= -0.3 ? 'Corrélation négative marquée : plus un élève s\'absente, plus sa moyenne baisse.' : corr < -0.1 ? 'Corrélation négative faible entre absences et moyenne.' : 'Pas de lien net entre absences et moyenne.' },
    note: 'Les retards ne sont pas saisis dans l\'application : seuls les jours d\'absence sont analysés.' };
}

// ───── 5. Enseignants & ressources humaines ─────
async function teachers(req) {
  const c = ctx(req);
  const t = await rows(`select u.id, u.name from users u where u.school_id=$1 and u.role='TEACHER' and u.deleted_at is null order by u.name`, [c.sid]);
  const slots = await rows(
    `select t.teacher_id, t.class_id, sj.name subject, cl.level, ((substr(t.end_time,1,2)::int*60+substr(t.end_time,4,2)::int - substr(t.start_time,1,2)::int*60 - substr(t.start_time,4,2)::int)/60.0)::float as h
       from timetable_slots t join subjects sj on sj.id=t.subject_id join classes cl on cl.id=t.class_id where t.school_id=$1 and t.deleted_at is null and t.annee_scolaire=$2`, [c.sid, c.year]);
  const ab = await rows(`select teacher_id, count(*)::int n, count(replaced_by)::int replaced from teacher_absences where school_id=$1 and deleted_at is null group by teacher_id`, [c.sid]);
  const abBy = Object.fromEntries(ab.map((x) => [x.teacherId, x]));
  const list = t.map((u) => {
    const s = slots.filter((x) => x.teacherId === u.id), hours = s.reduce((a, x) => a + x.h, 0);
    return { id: u.id, name: u.name, hours: r1(hours), classes: new Set(s.map((x) => x.classId)).size, subjects: [...new Set(s.map((x) => x.subject))], levels: [...new Set(s.map((x) => x.level))],
      status: hours > T.overload ? 'OVER' : hours < T.underload ? 'UNDER' : 'OK', absences: abBy[u.id]?.n || 0, replaced: abBy[u.id]?.replaced || 0 };
  });
  const bySubject = {}; for (const x of slots) { const k = (bySubject[x.subject] ||= { subject: x.subject, hours: 0, teachers: new Set() }); k.hours += x.h; k.teachers.add(x.teacherId); }
  const grid = {}; for (const x of slots) { const k = (grid[x.subject] ||= {}); k[x.level] = (k[x.level] || new Set()).add(x.teacherId); }
  const totalAbs = list.reduce((a, x) => a + x.absences, 0), totalRep = list.reduce((a, x) => a + x.replaced, 0);
  return { year: c.year, thresholds: { overload: T.overload, underload: T.underload }, teachers: list.sort((a, b) => b.hours - a.hours),
    totalHours: r1(slots.reduce((a, x) => a + x.h, 0)), averageHours: list.length ? r1(avg(list.map((x) => x.hours))) : 0,
    hoursBySubject: Object.values(bySubject).map((k) => ({ subject: k.subject, hours: r1(k.hours), teachers: k.teachers.size })).sort((a, b) => b.hours - a.hours),
    subjectLevel: Object.entries(grid).map(([subject, lv]) => ({ subject, levels: Object.fromEntries(Object.entries(lv).map(([l, s]) => [l, s.size])) })),
    absences: { total: totalAbs, replaced: totalRep, unreplaced: totalAbs - totalRep, replacementRate: pct(totalRep, totalAbs) },
    over: list.filter((x) => x.status === 'OVER').length, under: list.filter((x) => x.status === 'UNDER').length };
}

// ───── 6. Inscriptions & fidélisation ─────
async function enrolment(req) {
  const c = ctx(req), { years, S } = await enrolmentHistory(c), cur = sy(c.year);
  const city = {}; for (const s of S.filter((x) => x.l === null)) city[s.city || 'Non renseignée'] = (city[s.city || 'Non renseignée'] || 0) + 1;
  const reasons = {}; for (const s of S.filter((x) => x.l !== null && x.reason && x.reason !== 'Fin de cycle')) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  const pend = (await rows(`select count(*)::int n from students where school_id=$1 and deleted_at is null and status='PENDING'`, [c.sid]))[0].n;
  const now = years[years.length - 1];
  return { year: c.year, years, current: { ...now, pending: pend }, byCity: Object.entries(city).map(([name, n]) => ({ name, students: n })).sort((a, b) => b.students - a.students),
    reasons: Object.entries(reasons).map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count), previousYear: yearStr(cur - 1) };
}

// ───── 7. Communication avec les parents ─────
async function communication(req) {
  const c = ctx(req), m = await studentMetrics(req);
  const k = (await rows(
    `select count(distinct m.id)::int sent, count(*)::int deliveries, count(r.read_at)::int read
       from messages m join message_recipients r on r.message_id=m.id join users u on u.id=r.user_id
      where m.school_id=$1 and m.status='SENT' and u.role='PARENT' and u.deleted_at is null and m.sender_id<>r.user_id`, [c.sid]))[0];
  const monthly = await rows(
    `select to_char(m.sent_at,'YYYY-MM') as month, count(distinct m.id)::int sent, count(*)::int deliveries, count(r.read_at)::int as read from messages m join message_recipients r on r.message_id=m.id join users u on u.id=r.user_id
      where m.school_id=$1 and m.status='SENT' and u.role='PARENT' group by 1 order by 1`, [c.sid]);
  const parents = await rows(`select u.id, u.name, u.last_login_at from users u where u.school_id=$1 and u.role='PARENT' and u.deleted_at is null`, [c.sid]);
  const rr = Object.fromEntries(m.list.filter((s) => s.parentId).map((s) => [s.parentId, s.readRate]));
  const never = parents.filter((p) => (rr[p.id] ?? 0) < T.lowRead);
  const inactive = parents.filter((p) => !p.lastLoginAt || (new Date(c.today) - new Date(p.lastLoginAt)) / 86400000 > 30);
  const reqs = await rows(
    `select m.id, m.subject, m.category, m.sent_at, u.name parent, m.sender_id,
       (select min(a.sent_at) from messages a join message_recipients ar on ar.message_id=a.id where a.school_id=m.school_id and ar.user_id=m.sender_id and a.sent_at > m.sent_at and a.sender_id <> m.sender_id) answered_at
       from messages m join users u on u.id=m.sender_id where m.school_id=$1 and m.status='SENT' and u.role='PARENT' and m.category is not null order by m.sent_at desc`, [c.sid]);
  const open = reqs.filter((x) => !x.answeredAt), delays = reqs.filter((x) => x.answeredAt).map((x) => (new Date(x.answeredAt) - new Date(x.sentAt)) / 86400000);
  const weak = m.list.filter((s) => s.parentId && (rr[s.parentId] ?? 0) < T.lowRead && ((s.average !== null && s.average < T.pass) || s.absences >= T.repeatAbs || s.lateAmount > 0.5))
    .map((s) => ({ studentId: s.id, student: s.name, cls: s.cls, parent: s.parent, phone: s.phone, readRate: pct(rr[s.parentId] ?? 0, 1), reasons: [s.average !== null && s.average < T.pass && `moyenne ${s.average}`, s.absences >= T.repeatAbs && `${s.absences} absences`, s.lateAmount > 0.5 && 'impayé'].filter(Boolean) }));
  return { sent: k.sent, deliveries: k.deliveries, readRate: pct(k.read, k.deliveries), parents: parents.length, neverReading: never.length, neverReadingRate: pct(never.length, parents.length), inactiveLogin: inactive.length,
    monthly: monthly.map((x) => ({ month: x.month, sent: x.sent, readRate: pct(x.read, x.deliveries) })),
    requests: { total: reqs.length, complaints: reqs.filter((x) => x.category === 'COMPLAINT').length, demands: reqs.filter((x) => x.category === 'REQUEST').length, open: open.length, avgResponseDays: delays.length ? r1(avg(delays)) : null,
      pending: open.slice(0, 10).map((x) => ({ subject: x.subject, category: x.category, parent: x.parent, sentAt: x.sentAt, ageDays: Math.floor((new Date(c.today) - new Date(x.sentAt)) / 86400000) })) },
    reinforce: weak.slice(0, 20), reinforceCount: weak.length, lowReadThreshold: T.lowRead * 100 };
}

// ───── 8. Emplois du temps & ressources ─────
async function resources(req) {
  const c = ctx(req);
  const rooms = await rows(`select id, name, capacity from rooms where school_id=$1 and deleted_at is null order by name`, [c.sid]);
  const slots = await rows(
    `select t.id, t.teacher_id, t.class_id, t.room_id, t.day, t.start_time, t.end_time, ((substr(t.end_time,1,2)::int*60+substr(t.end_time,4,2)::int - substr(t.start_time,1,2)::int*60 - substr(t.start_time,4,2)::int)/60.0)::float as h
       from timetable_slots t where t.school_id=$1 and t.deleted_at is null and t.annee_scolaire=$2`, [c.sid, c.year]);
  const occ = rooms.map((rm) => { const h = slots.filter((s) => s.roomId === rm.id).reduce((a, s) => a + s.h, 0); const rate = pct(h, T.weeklyCapacityH); return { room: rm.name, capacity: rm.capacity, hours: r1(h), rate, status: rate < 20 ? 'UNDER' : rate > 90 ? 'SATURATED' : 'OK' }; }).sort((a, b) => b.rate - a.rate);
  const conflicts = [];
  const over = (a, b) => a.day === b.day && a.startTime < b.endTime && b.startTime < a.endTime;
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
    const a = slots[i], b = slots[j]; if (!over(a, b)) continue;
    if (a.teacherId === b.teacherId) conflicts.push({ type: 'Enseignant', day: a.day, time: a.startTime });
    else if (a.classId === b.classId) conflicts.push({ type: 'Classe', day: a.day, time: a.startTime });
    else if (a.roomId && a.roomId === b.roomId) conflicts.push({ type: 'Salle', day: a.day, time: a.startTime });
  }
  const perDay = [1, 2, 3, 4, 5, 6].map((d) => ({ day: ['', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'][d], hours: r1(slots.filter((s) => s.day === d).reduce((a, s) => a + s.h, 0)) })).filter((x) => x.hours > 0 || x.day !== 'Sam');
  const mean = avg(perDay.map((x) => x.hours)) || 0, sd = Math.sqrt(avg(perDay.map((x) => (x.hours - mean) ** 2)) || 0);
  const cls = await rows(`select id, level, section from classes where school_id=$1 and deleted_at is null and annee_scolaire=$2`, [c.sid, c.year]);
  const perClass = cls.map((k) => ({ cls: clsName(k), hours: r1(slots.filter((s) => s.classId === k.id).reduce((a, s) => a + s.h, 0)) })).sort((a, b) => a.cls.localeCompare(b.cls));
  return { year: c.year, weeklyCapacityH: T.weeklyCapacityH, rooms: occ, underused: occ.filter((x) => x.status === 'UNDER').map((x) => x.room), conflicts: { count: conflicts.length, list: conflicts.slice(0, 10) },
    perDay, perClass, balance: { dayImbalance: mean ? pct(sd, mean) : 0, reading: mean && sd / mean > 0.2 ? 'Répartition déséquilibrée entre les jours' : 'Répartition équilibrée sur la semaine' }, totalHours: r1(slots.reduce((a, s) => a + s.h, 0)) };
}

// ───── 9. Early Warning System ─────
async function risks(req) {
  const c = ctx(req), m = await studentMetrics(req);
  const alerts = [];
  for (const s of m.list) {
    let score = 0; const why = [], tags = new Set();
    if (s.average !== null) {
      if (s.average < 8.5) { score += 40; why.push(`moyenne très faible (${s.average}/20)`); tags.add('ECHEC'); }
      else if (s.average < T.pass) { score += 30; why.push(`moyenne insuffisante (${s.average}/20)`); tags.add('ECHEC'); }
      else if (s.average < 11) { score += 10; }
    }
    const declining = s.trend !== null && s.trend <= -1.5;
    if (declining) { score += 15; why.push(`résultats en baisse (${s.trend} pt)`); }
    if (s.absences >= 10) { score += 30; why.push(`${s.absences} absences dont ${s.unjustified} non justifiées`); tags.add('ABANDON'); }
    else if (s.absences >= T.repeatAbs) { score += 18; why.push(`${s.absences} absences`); }
    if (s.recentAbs >= 3) { score += 8; why.push(`${s.recentAbs} absences ces 30 derniers jours`); }
    if (s.absences >= T.repeatAbs && declining) { tags.add('ABSENCES_BAISSE'); score += 10; }
    if (s.lateAmount > 0.5) {
      const idle = s.lastPaid ? (new Date(c.today) - new Date(s.lastPaid)) / 86400000 : 999;
      if (s.lateAmount >= 400 || idle > 45) { score += 20; tags.add('IMPAYE'); why.push(`impayé de ${Math.round(s.lateAmount)}${s.lastPaid ? '' : ' (aucun paiement)'}`); } else { score += 8; why.push(`retard de paiement ${Math.round(s.lateAmount)}`); }
    }
    if (s.readRate !== null && s.readRate < T.lowRead) { score += 8; why.push('parent qui ne lit pas les messages'); }
    if (s.absences >= T.repeatAbs && (s.lateAmount > 0.5 || (s.readRate !== null && s.readRate < T.lowRead))) tags.add('ABANDON');
    if (!score) continue;
    const level = score >= 60 ? 'HIGH' : score >= 35 ? 'MEDIUM' : 'LOW';
    const action = tags.has('ABANDON') ? "Convoquer la famille et désigner un référent d'assiduité" : tags.has('ECHEC') ? 'Mettre en place un soutien pédagogique ciblé' : tags.has('IMPAYE') ? 'Relance de la comptabilité et échéancier personnalisé' : 'Surveiller et informer le parent';
    alerts.push({ studentId: s.id, student: s.name, cls: s.cls, score, level, tags: [...tags], why, action, parent: s.parent, phone: s.phone });
  }
  alerts.sort((a, b) => b.score - a.score);
  const count = (t) => alerts.filter((a) => a.tags.includes(t)).length;
  return { year: c.year, students: m.list.length, summary: { high: alerts.filter((a) => a.level === 'HIGH').length, medium: alerts.filter((a) => a.level === 'MEDIUM').length, low: alerts.filter((a) => a.level === 'LOW').length,
    failure: count('ECHEC'), dropout: count('ABANDON'), absencesAndDecline: count('ABSENCES_BAISSE'), unpaid: count('IMPAYE') }, alerts: alerts.filter((a) => a.level !== 'LOW').slice(0, 40),
    method: 'Score cumulatif : moyenne (jusqu\'à 40), baisse des résultats (15), absences (jusqu\'à 30+), impayés (jusqu\'à 20), parent non lecteur (8). Élevé ≥ 60, moyen ≥ 35.' };
}

// ───── 10. Stratégie : prévisions, scénarios, recommandations ─────
async function strategy(req) {
  const c = ctx(req), q = req.query;
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);
  const { years } = await enrolmentHistory(c), now = years[years.length - 1];
  const rets = years.filter((y) => y.retention !== null).slice(-2).map((y) => y.retention), baseRet = rets.length ? avg(rets) : 90;
  const news = years.slice(-3).map((y) => y.newcomers), baseNew = avg(news) || 0;
  const cm2 = (await rows(`select count(*)::int n from students s join classes cl on cl.id=s.class_id where s.school_id=$1 and s.deleted_at is null and s.status='ACTIVE' and cl.level='CM2'`, [c.sid]))[0].n;
  const cap = (await rows(`select coalesce(round(avg(capacity)),25)::int cap, count(*)::int n from classes where school_id=$1 and deleted_at is null and annee_scolaire=$2`, [c.sid, c.year]))[0];
  const fee = (await rows(`select coalesce(sum(amount),0)::float total from fee_items where school_id=$1 and deleted_at is null and annee_scolaire=$2 and level is null`, [c.sid, c.year]))[0].total;
  const teachersN = (await rows(`select count(*)::int n from users where school_id=$1 and role='TEACHER' and deleted_at is null`, [c.sid]))[0].n;
  const roomsN = (await rows(`select count(*)::int n from rooms where school_id=$1 and deleted_at is null`, [c.sid]))[0].n;
  const salary = num(q.salary, 900), fixed = num(q.fixedCost, 120), target = num(q.fillTarget, 0.85), growth = num(q.newAdj, 0), retAdj = num(q.retAdj, 0);
  const project = (newAdj, retAdj_) => {
    const ret = clip((baseRet + retAdj_) / 100, 0, 1), cont = (now.students - cm2) * ret, nw = Math.max(0, baseNew * (1 + newAdj / 100)), total = Math.round(cont + nw);
    const classes = Math.ceil(total / Math.max(1, Math.floor(cap.cap * target))), specialistH = classes * 9, teachersNeeded = classes + Math.ceil(specialistH / 20), rooms = classes + 4;
    const revenue = Math.round(total * fee * 0.93), expenses = Math.round(teachersNeeded * salary * 12 + total * fixed);
    return { students: total, newcomers: Math.round(nw), retained: Math.round(cont), classes, classesDelta: classes - cap.n, teachers: teachersNeeded, teachersDelta: teachersNeeded - teachersN, rooms, roomsDelta: rooms - roomsN, revenue, expenses, margin: revenue - expenses };
  };
  const scenarios = [['Pessimiste', -25, -4], ['Réaliste', 0, 0], ['Optimiste', 25, 3]].map(([name, a, b]) => ({ name, newAdj: a, retAdj: b, ...project(a, b) }));
  const custom = project(growth, retAdj);
  // comparaison pluriannuelle (moyenne générale, absentéisme, recouvrement)
  const perf = await rows(`select e.annee_scolaire as year, e.term, avg(g.score / e.max_score * 20)::float avg from grades g join evaluations e on e.id=g.evaluation_id where g.school_id=$1 and g.deleted_at is null group by 1,2 order by 1,2`, [c.sid]);
  const abY = await rows(`select annee_scolaire as year, count(*)::int n from absences where school_id=$1 and deleted_at is null group by 1`, [c.sid]);
  const payY = await rows(`select annee_scolaire as year, coalesce(sum(amount) filter (where status='CONFIRMED'),0)::float paid, coalesce(sum(amount),0)::float total from payments where school_id=$1 and deleted_at is null group by 1`, [c.sid]);
  const yearsCmp = [...new Set([...perf.map((x) => x.year), ...abY.map((x) => x.year), ...payY.map((x) => x.year)])].sort().map((y) => {
    const g = perf.filter((x) => x.year === y), st = years.find((x) => x.year === y);
    return { year: y, avg: g.length ? r2(avg(g.map((x) => x.avg))) : null, absences: abY.find((x) => x.year === y)?.n ?? 0, absencesPerStudent: st && st.students ? r2((abY.find((x) => x.year === y)?.n ?? 0) / st.students) : null,
      recovery: payY.find((x) => x.year === y)?.total ? pct(payY.find((x) => x.year === y).paid, payY.find((x) => x.year === y).total) : null, students: st?.students ?? null, partial: y === c.year };
  });
  // recommandations automatiques à partir des autres tableaux de bord
  const [g, f, p, ab, tc, rs, rk, cm] = await Promise.all([general(req), finance(req), pedagogy(req), absences(req), teachers(req), resources(req), risks(req), communication(req)]);
  const rec = [];
  const add = (sev, area, text) => rec.push({ severity: sev, area, text });
  for (const a of g.alerts) a.type === 'UNDER' ? add('INFO', 'Effectifs', `La classe ${a.cls} n'a que ${a.students} élèves pour ${a.capacity} places : envisager un regroupement ou une campagne d'inscription.`)
    : add('WARN', 'Effectifs', `La classe ${a.cls} est ${a.type === 'OVER' ? 'en surcapacité' : 'pleine'} (${a.students}/${a.capacity}) : prévoir une section supplémentaire ou rediriger les nouvelles inscriptions.`);
  if (f.recoveryToDate < 85) add('HIGH', 'Finance', `Taux de recouvrement à date de ${f.recoveryToDate} % : lancer une campagne de relance (${f.lateCount} familles en retard, ${Math.round(f.lateTotal)} à recouvrer).`);
  else if (f.lateCount) add('INFO', 'Finance', `${f.lateCount} familles en retard de paiement pour ${Math.round(f.lateTotal)} : relance ciblée recommandée.`);
  if (p.failRate > 20) add('HIGH', 'Pédagogie', `${p.failRate} % des élèves ont une moyenne inférieure à ${T.pass} : mettre en place un dispositif de soutien (matière la plus faible : ${[...p.bySubject].pop()?.name}).`);
  else if (p.strugglingCount) add('WARN', 'Pédagogie', `${p.strugglingCount} élèves nécessitent un accompagnement pédagogique.`);
  const weakCls = [...p.byClass].sort((a, b) => a.avg - b.avg)[0]; if (weakCls && p.overall - weakCls.avg > 1) add('WARN', 'Pédagogie', `La classe ${weakCls.cls} est nettement sous la moyenne de l'école (${weakCls.avg} contre ${p.overall}) : réunion pédagogique conseillée.`);
  if (ab.rate > 5) add('HIGH', 'Assiduité', `Taux d'absentéisme de ${ab.rate} % : au-dessus du seuil de 5 %. ${ab.repeatCount} élèves ont des absences répétées.`);
  else if (ab.repeatCount) add('WARN', 'Assiduité', `${ab.repeatCount} élèves ont des absences répétées : prévoir un entretien avec les familles.`);
  for (const t of tc.teachers.filter((x) => x.status === 'OVER')) add('WARN', 'RH', `${t.name} dépasse la charge recommandée (${t.hours} h/semaine > ${T.overload} h) : répartir ses heures ou recruter.`);
  for (const t of tc.teachers.filter((x) => x.status === 'UNDER')) add('INFO', 'RH', `${t.name} est en sous-charge (${t.hours} h/semaine) : lui confier des remplacements ou des classes supplémentaires.`);
  if (tc.absences.unreplaced) add('WARN', 'RH', `${tc.absences.unreplaced} absence(s) d'enseignants sans remplacement.`);
  if (rs.underused.length) add('INFO', 'Ressources', `Salle(s) sous-utilisée(s) : ${rs.underused.join(', ')}. Les affecter à des ateliers ou à des activités extrascolaires.`);
  if (rs.conflicts.count) add('HIGH', 'Ressources', `${rs.conflicts.count} conflit(s) d'horaires détecté(s) dans l'emploi du temps.`);
  if (rk.summary.high) add('HIGH', 'Risques', `${rk.summary.high} élèves à risque élevé : traiter en priorité la liste d'alertes (échec ${rk.summary.failure}, abandon ${rk.summary.dropout}, impayés ${rk.summary.unpaid}).`);
  if (cm.requests.open) add('WARN', 'Communication', `${cm.requests.open} demande(s) ou réclamation(s) de parents sans réponse : délai moyen de réponse ${cm.requests.avgResponseDays ?? '—'} j.`);
  if (cm.neverReadingRate > 15) add('WARN', 'Communication', `${cm.neverReading} parents (${cm.neverReadingRate} %) ne lisent presque jamais les messages : doubler par SMS ou appel.`);
  const realist = scenarios[1];
  if (realist.classesDelta > 0) add('INFO', 'Prévision', `Scénario réaliste : ${realist.students} élèves l'an prochain, soit ${realist.classesDelta} classe(s) et ${Math.max(0, realist.teachersDelta)} enseignant(s) supplémentaire(s) à prévoir.`);
  else add('INFO', 'Prévision', `Scénario réaliste : ${realist.students} élèves l'an prochain (${realist.students - now.students >= 0 ? '+' : ''}${realist.students - now.students}).`);
  const order = { HIGH: 0, WARN: 1, INFO: 2 }; rec.sort((a, b) => order[a.severity] - order[b.severity]);
  return { year: c.year, nextYear: yearStr(sy(c.year) + 1), history: years, baseline: { retention: r1(baseRet), newcomers: r1(baseNew), graduating: cm2, currentStudents: now.students, avgCapacity: cap.cap, classes: cap.n, teachers: teachersN, rooms: roomsN, feePerStudent: fee },
    assumptions: { salary, fixedCost: fixed, fillTarget: target, note: 'Dépenses estimées = enseignants × salaire mensuel × 12 + élèves × coût fixe annuel ; recettes = élèves × frais × 93 % de recouvrement. Ces paramètres sont modifiables.' },
    scenarios, custom: { newAdj: growth, retAdj, ...custom }, comparison: yearsCmp, recommendations: rec };
}
const clip = (v, a, b) => Math.max(a, Math.min(b, v));

const DASH = { general, finance, pedagogy, absences, teachers, enrolment, communication, resources, risks, strategy };
r.get('/:name', wrap(async (req, res) => {
  const f = DASH[req.params.name];
  if (!f) return res.status(404).json({ error: 'Tableau de bord inconnu' });
  res.json(await f(req));
}));
module.exports = r;
