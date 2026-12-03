const { q } = require('../db');
const { crud, HttpError } = require('../crud');
const { visibleStudentIds } = require('../access');
const V = require('../validate');

// Contrôles d'un créneau : horaires, affectation, conflits (enseignant / classe / salle), capacité de la salle
async function checkSlot(req, data, before) {
  const d = { ...before, ...data };
  const school = req.school;
  if (!d.classId || !d.subjectId || !d.teacherId) throw V.bad('Classe, matière et enseignant sont obligatoires');
  V.num(d, 'day', 'Jour', { min: 1, max: 6, int: true });
  if (!V.HHMM.test(d.startTime || '') || !V.HHMM.test(d.endTime || '')) throw V.bad('Horaires invalides (format HH:MM)');
  const s = V.toMin(d.startTime), e = V.toMin(d.endTime);
  if (s >= e) throw V.bad("L'heure de fin doit être après l'heure de début");
  if (e - s < 30) throw V.bad('Un cours dure au moins 30 minutes');
  if (e - s > 180) throw V.bad('Un cours dure au plus 3 heures');
  if (d.startTime < school.dayStart || d.endTime > school.dayEnd) throw V.bad(`Le cours doit rester dans les horaires de l'école (${school.dayStart} – ${school.dayEnd})`);

  const { cls } = await V.assertLevelMatches(req, d.classId, d.subjectId);
  await V.assertRole(req, d.teacherId, 'TEACHER', 'Enseignant');
  // L'enseignant doit être affecté à cette matière dans cette classe (module Enseignants)
  await V.assertTaught(req, d.classId, d.subjectId, d.teacherId);
  d.anneeScolaire = cls.anneeScolaire;

  if (d.roomId) {
    const room = await req.db('rooms').get(d.roomId);
    if (!room) throw V.bad('Salle invalide');
    if (room.available === false) throw V.bad(`La salle « ${room.name} » est indisponible`);
    const n = (await q(`select count(*)::int n from students where school_id=$1 and class_id=$2 and deleted_at is null`, [req.user.schoolId, d.classId])).rows[0].n;
    if (room.capacity < n) throw V.bad(`La salle « ${room.name} » (${room.capacity} places) est trop petite pour la classe (${n} élèves)`);
  }

  // Conflits : même jour, horaires qui se chevauchent
  const r = await q(
    `select t.class_id, t.teacher_id, t.room_id, t.start_time, t.end_time, c.level, c.section, u.name teacher, r.name room
       from timetable_slots t
       join classes c on c.id = t.class_id left join users u on u.id = t.teacher_id left join rooms r on r.id = t.room_id
      where t.school_id=$1 and t.deleted_at is null and t.annee_scolaire=$2 and t.day=$3
        and t.start_time < $5 and t.end_time > $4 and ($6::uuid is null or t.id <> $6)
        and (t.teacher_id=$7 or t.class_id=$8 or ($9::uuid is not null and t.room_id=$9))`,
    [req.user.schoolId, d.anneeScolaire, d.day, d.startTime, d.endTime, before?.id || null, d.teacherId, d.classId, d.roomId || null]);
  for (const c of r.rows) {
    const when = `${c.start_time}–${c.end_time}`;
    if (c.teacher_id === d.teacherId) throw new HttpError(409, `Conflit : ${c.teacher} enseigne déjà à la classe ${c.level} ${c.section} de ${when}`);
    if (c.class_id === d.classId) throw new HttpError(409, `Conflit : la classe a déjà un cours de ${when} (avec ${c.teacher})`);
    throw new HttpError(409, `Conflit : la salle « ${c.room} » est occupée de ${when} par la classe ${c.level} ${c.section}`);
  }
  // Charge maximale d'un enseignant : 6 h de cours par jour
  const load = (await q(
    `select coalesce(sum((substr(end_time,1,2)::int*60+substr(end_time,4,2)::int) - (substr(start_time,1,2)::int*60+substr(start_time,4,2)::int)),0)::int m
       from timetable_slots where school_id=$1 and deleted_at is null and annee_scolaire=$2 and day=$3 and teacher_id=$4 and ($5::uuid is null or id<>$5)`,
    [req.user.schoolId, d.anneeScolaire, d.day, d.teacherId, before?.id || null])).rows[0].m;
  if (load + (e - s) > 360) throw V.bad(`Charge trop élevée : cet enseignant dépasserait 6 h de cours ce jour-là (déjà ${V.fromMin(load)})`);

  for (const k of ['day', 'startTime', 'endTime', 'anneeScolaire']) data[k] = d[k];
}

// Liste enrichie : noms de classe / matière / enseignant / salle pour dessiner la grille
const router = crud('timetable_slots', {
  entity: 'Créneau',
  order: 'day',
  beforeSave: checkSlot,
  // enseignant : ses cours ; parents/élèves : uniquement les classes de leurs enfants
  scope: async (req) => {
    if (req.user.role === 'TEACHER') return { filters: { teacherId: req.user.id } };
    const ids = await visibleStudentIds(req);
    return ids ? { extra: `class_id in (select class_id from students where id = any($1))`, extraParams: [ids] } : {};
  },
});

module.exports = router;
