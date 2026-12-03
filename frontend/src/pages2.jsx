// Pages : élèves (avec parent), emploi du temps en grille, administration de l'école, espace propriétaire.
import { useEffect, useMemo, useState, useCallback } from 'react';
import { api, openFile, downloadFile } from './api';
import { Crud, Modal, Err, useList, useRefs, REFS, fmtDate, fmtDateTime, todayStr } from './components';

const DAYS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const money = (n) => (Math.round((n || 0) * 100) / 100).toFixed(2);
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const RELATIONS = [['PERE', 'Père'], ['MERE', 'Mère'], ['TUTEUR', 'Tuteur / tutrice']];
const years = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return new Intl.DateTimeFormat('en-CA').format(d); };

const Field = ({ label, hint, children }) => <label><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>;

// ───────── Élèves : la fiche du parent est obligatoire ─────────
function StudentModal({ student, onClose, onDone }) {
  const editing = !!student?.id;
  const [f, setF] = useState({ status: 'ACTIVE', parentRelation: 'MERE', ...student });
  const [parentMode, setParentMode] = useState('new');
  const [p, setP] = useState({ name: '', email: '', phone: '' });
  const [err, setErr] = useState('');
  const [cred, setCred] = useState(null);
  const classes = useList('/api/classes');
  const parents = useList('/api/users?role=PARENT');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setPar = (k) => (e) => setP({ ...p, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const body = { ...f };
    ['id', 'createdAt', 'schoolId', 'deletedAt'].forEach((k) => delete body[k]);
    if (!editing) { if (parentMode === 'new') body.parent = p; else delete body.parent; }
    for (;;) {
      try {
        const saved = editing ? await api('PUT', `/api/students/${student.id}`, body) : await api('POST', '/api/students', body);
        if (saved.parentCredentials) { setCred({ ...saved.parentCredentials, student: `${saved.firstName} ${saved.lastName}` }); return; }
        onDone(); return;
      } catch (x) {
        if (x.data?.needsConfirm && confirm(x.message + '\n\nInscrire quand même ?')) { body.force = true; continue; }
        setErr(x.message); return;
      }
    }
  };

  if (cred) {
    return (
      <Modal title="Élève inscrit ✔" onClose={onDone}>
        <p>{cred.student} a été ajouté(e), et le compte du parent a été créé.</p>
        <div className="cred">Identifiant parent : <code>{cred.email}</code><br />Mot de passe provisoire : <code>{cred.tempPassword}</code></div>
        <p className="muted">Transmettez-le au parent : il n'est affiché qu'une seule fois.</p>
        <div className="form-actions"><button onClick={onDone}>Terminé</button></div>
      </Modal>
    );
  }
  return (
    <Modal title={editing ? "Modifier l'élève" : 'Nouvel élève'} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <h4 className="form-section" style={{ borderTop: 0, marginTop: 0 }}>🎒 L'élève</h4>
        <div className="grid2">
          <Field label="Prénom *"><input required minLength={2} maxLength={60} value={f.firstName || ''} onChange={set('firstName')} /></Field>
          <Field label="Nom *"><input required minLength={2} maxLength={60} value={f.lastName || ''} onChange={set('lastName')} /></Field>
          <Field label="Date de naissance *" hint="Entre 3 et 15 ans"><input type="date" required min={years(15)} max={years(3)} value={f.birthDate ? String(f.birthDate).slice(0, 10) : ''} onChange={set('birthDate')} /></Field>
          <Field label="Genre"><select value={f.gender || ''} onChange={set('gender')}><option value="">—</option><option value="F">Fille</option><option value="M">Garçon</option></select></Field>
          <Field label="Statut"><select value={f.status} onChange={set('status')}><option value="ACTIVE">Inscrit</option><option value="PENDING">Pré-inscription</option></select></Field>
          <Field label={f.status === 'ACTIVE' ? 'Classe *' : 'Classe'}>
            <select required={f.status === 'ACTIVE'} value={f.classId || ''} onChange={set('classId')}>
              <option value="">—</option>{classes.map((c) => <option key={c.id} value={c.id}>{REFS.classes.label(c)} (capacité {c.capacity})</option>)}
            </select>
          </Field>
        </div>
        <Field label="Adresse"><input maxLength={200} value={f.address || ''} onChange={set('address')} /></Field>
        <Field label="Notes médicales / allergies"><textarea rows={2} maxLength={1000} value={f.medicalNotes || ''} onChange={set('medicalNotes')} /></Field>

        <h4 className="form-section">👪 Parent / tuteur (obligatoire)</h4>
        {!editing && (
          <div className="seg" role="radiogroup" aria-label="Parent">
            <button type="button" role="radio" aria-checked={parentMode === 'new'} className={parentMode === 'new' ? 'on' : ''} onClick={() => setParentMode('new')}>Nouveau parent</button>
            <button type="button" role="radio" aria-checked={parentMode === 'existing'} className={parentMode === 'existing' ? 'on' : ''} onClick={() => setParentMode('existing')}>Parent déjà inscrit (frère / sœur)</button>
          </div>
        )}
        {(editing || parentMode === 'existing') ? (
          <div className="grid2">
            <Field label="Parent *"><select required value={f.parentId || ''} onChange={set('parentId')}><option value="">—</option>{parents.map((x) => <option key={x.id} value={x.id}>{x.name} — {x.phone || x.email}</option>)}</select></Field>
            <Field label="Lien de parenté"><select value={f.parentRelation || 'TUTEUR'} onChange={set('parentRelation')}>{RELATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          </div>
        ) : (
          <>
            <div className="grid2">
              <Field label="Nom complet *"><input required minLength={3} maxLength={100} value={p.name} onChange={setPar('name')} /></Field>
              <Field label="Lien de parenté *"><select value={f.parentRelation} onChange={set('parentRelation')}>{RELATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Email * (identifiant de connexion)"><input type="email" required maxLength={120} value={p.email} onChange={setPar('email')} /></Field>
              <Field label="Téléphone *" hint="8 à 15 chiffres"><input type="tel" required pattern="\+?[0-9 .\-]{8,20}" title="8 à 15 chiffres, « + » autorisé au début" value={p.phone} onChange={setPar('phone')} /></Field>
              <Field label="Adresse du parent"><input maxLength={200} value={p.address || ''} onChange={setPar('address')} /></Field>
              <Field label="Profession"><input maxLength={80} value={p.profession || ''} onChange={setPar('profession')} /></Field>
            </div>
            <small className="muted">Si l'email existe déjà dans l'école comme parent, son compte est réutilisé.</small>
          </>
        )}
        <Field label="Téléphone d'urgence (autre personne)"><input type="tel" pattern="\+?[0-9 .\-]{8,20}" value={f.emergencyPhone || ''} onChange={set('emergencyPhone')} /></Field>
        <Err error={err} />
        <div className="form-actions"><button type="button" className="ghost" onClick={onClose}>Annuler</button><button>Enregistrer</button></div>
      </form>
    </Modal>
  );
}

function PreRegister({ onClose, onDone }) {
  const [f, setF] = useState({});
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try { await api('POST', '/api/students/pre-register', f); onDone(); } catch (x) { setErr(x.message); }
  };
  return (
    <Modal title="Pré-inscription d'un enfant" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Prénom *"><input required minLength={2} maxLength={60} onChange={set('firstName')} /></Field>
        <Field label="Nom *"><input required minLength={2} maxLength={60} onChange={set('lastName')} /></Field>
        <Field label="Date de naissance *"><input type="date" required min={years(15)} max={years(3)} onChange={set('birthDate')} /></Field>
        <Field label="Genre"><select onChange={set('gender')}><option value="">—</option><option value="F">Fille</option><option value="M">Garçon</option></select></Field>
        <Field label="Votre lien avec l'enfant"><select onChange={set('parentRelation')}>{RELATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Informations médicales"><textarea rows={3} maxLength={1000} onChange={set('medicalNotes')} /></Field>
        <Err error={err} />
        <div className="form-actions"><button type="button" className="ghost" onClick={onClose}>Annuler</button><button>Envoyer</button></div>
      </form>
    </Modal>
  );
}

export function Students({ role }) {
  const [modal, setModal] = useState(null);
  const [pre, setPre] = useState(false);
  const [tick, setTick] = useState(0);
  const canWrite = ['ADMIN', 'ACCOUNTANT'].includes(role);
  const done = () => { setModal(null); setPre(false); setTick((t) => t + 1); };
  const cols = [
    { key: 'lastName', label: 'Nom' }, { key: 'firstName', label: 'Prénom' },
    { key: 'birthDate', label: 'Naissance', type: 'date' },
    { key: 'classId', label: 'Classe', ref: 'classes' },
    ...(canWrite ? [{ key: 'parentId', label: 'Parent', ref: 'parents' }] : []),
    { key: 'status', label: 'Statut', render: (r) => (r.status === 'PENDING' ? <span className="badge warn">À valider</span> : <span className="badge ok">Inscrit</span>) },
  ];
  return (
    <div>
      {role === 'PARENT' && <div className="page-head"><h2>Mes enfants</h2><button onClick={() => setPre(true)}>+ Pré-inscrire un enfant</button></div>}
      <Crud key={tick} title={role === 'PARENT' ? '' : role === 'TEACHER' ? 'Mes élèves' : 'Élèves'} endpoint="/api/students" columns={cols} write={canWrite}
        onAdd={() => setModal({})} onEdit={(row) => setModal(row)}
        toolbar={canWrite && <button className="ghost" onClick={() => downloadFile('/api/export/students.csv', 'eleves.csv')}>⬇ Export CSV</button>}
        hint={canWrite ? "Pour ajouter un élève, la fiche de son parent / tuteur est obligatoire (nom, email, téléphone) : un compte parent est créé automatiquement." : undefined}
        actions={(row) => canWrite && (
          <>
            {row.status === 'PENDING' && <button className="ghost" onClick={() => setModal({ ...row, status: 'ACTIVE' })}>Valider…</button>}
            {role === 'ADMIN' && row.status === 'ACTIVE' && <button className="ghost" onClick={() => openFile(`/api/documents/certificate/${row.id}`)}>Certificat</button>}
          </>
        )} />
      {modal && <StudentModal student={modal} onClose={() => setModal(null)} onDone={done} />}
      {pre && <PreRegister onClose={() => setPre(false)} onDone={done} />}
    </div>
  );
}

// ───────── Emploi du temps en grille hebdomadaire ─────────
const ROW = 28; // px par demi-heure
function LessonModal({ slot, ctx, onClose, onDone }) {
  const editing = !!slot.id;
  const [f, setF] = useState(slot);
  const [err, setErr] = useState('');
  const { classes, subjects, rooms, teachers } = ctx;
  const [assignments, setAssignments] = useState([]);
  useEffect(() => { api('GET', '/api/assignments').then(setAssignments).catch(() => {}); }, []);
  const forClass = assignments.filter((a) => a.classId === f.classId);
  const subjOpts = f.classId ? subjects.filter((s) => forClass.some((a) => a.subjectId === s.id)) : [];
  const teachOpts = teachers.filter((t) => forClass.some((a) => a.subjectId === f.subjectId && a.teacherId === t.id));
  // enseignant déduit de l'affectation (un seul par matière et par classe)
  useEffect(() => {
    if (f.classId && f.subjectId && teachOpts.length === 1 && f.teacherId !== teachOpts[0].id) setF((x) => ({ ...x, teacherId: teachOpts[0].id }));
  }, [f.classId, f.subjectId, assignments]); // eslint-disable-line
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setErr('');
    const body = { classId: f.classId, subjectId: f.subjectId, teacherId: f.teacherId, roomId: f.roomId || null, day: Number(f.day), startTime: f.startTime, endTime: f.endTime };
    try { await (editing ? api('PUT', `/api/timetable/${slot.id}`, body) : api('POST', '/api/timetable', body)); onDone(); } catch (x) { setErr(x.message); }
  };
  const del = async () => { if (confirm('Supprimer ce cours ?')) { await api('DELETE', `/api/timetable/${slot.id}`); onDone(); } };
  const ds = ctx.dayStart, de = ctx.dayEnd;
  return (
    <Modal title={editing ? 'Modifier le cours' : 'Nouveau cours'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Classe *"><select required value={f.classId || ''} onChange={(e) => setF({ ...f, classId: e.target.value, subjectId: '', teacherId: '' })}><option value="">—</option>{classes.map((c) => <option key={c.id} value={c.id}>{REFS.classes.label(c)}</option>)}</select></Field>
        <Field label="Matière *" hint={f.classId && !subjOpts.length ? "Aucune matière affectée à cette classe : Enseignants → « Matières & classes »." : undefined}>
          <select required value={f.subjectId || ''} onChange={(e) => setF({ ...f, subjectId: e.target.value, teacherId: '' })} disabled={!f.classId}><option value="">—</option>{subjOpts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </Field>
        <Field label="Enseignant *"><select required value={f.teacherId || ''} onChange={set('teacherId')} disabled={!f.subjectId}><option value="">—</option>{teachOpts.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Salle"><select value={f.roomId || ''} onChange={set('roomId')}><option value="">— sans salle —</option>{rooms.map((r) => <option key={r.id} value={r.id} disabled={r.available === false}>{r.name} ({r.capacity} places){r.available === false ? ' — indisponible' : ''}</option>)}</select></Field>
        <div className="grid3">
          <Field label="Jour *"><select required value={f.day || ''} onChange={set('day')}>{DAYS.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></Field>
          <Field label="Début *"><input type="time" required step={300} min={ds} max={de} value={f.startTime || ''} onChange={set('startTime')} /></Field>
          <Field label="Fin *"><input type="time" required step={300} min={ds} max={de} value={f.endTime || ''} onChange={set('endTime')} /></Field>
        </div>
        <small className="muted">Horaires de l'école : {ds} – {de}. Un cours dure de 30 min à 3 h. Un enseignant, une classe ou une salle ne peut pas avoir deux cours en même temps.</small>
        <Err error={err} />
        <div className="form-actions">{editing && <button type="button" className="ghost danger" onClick={del}>Supprimer</button>}<button type="button" className="ghost" onClick={onClose}>Annuler</button><button>Enregistrer</button></div>
      </form>
    </Modal>
  );
}

export function Timetable({ role, school }) {
  const isAdmin = role === 'ADMIN';
  const [tick, setTick] = useState(0);
  const [slots, setSlots] = useState([]);
  const [modal, setModal] = useState(null);
  const [mode, setMode] = useState('class');
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const classes = useList('/api/classes'), subjects = useList('/api/subjects'), rooms = useList('/api/rooms');
  const teachers = useList('/api/users?role=TEACHER');
  const names = { classes, subjects, rooms, teachers };
  useEffect(() => { api('GET', '/api/timetable').then(setSlots).catch((e) => setError(e.message)); }, [tick]);

  const dayStart = school?.dayStart || '08:00', dayEnd = school?.dayEnd || '17:00';
  const s0 = toMin(dayStart), rowsN = Math.max(2, Math.ceil((toMin(dayEnd) - s0) / 30));
  const label = (list, id, fn) => { const x = list.find((r) => r.id === id); return x ? fn(x) : '—'; };

  // Cible de la vue : classe / enseignant / salle (admin) ; classe de l'enfant (parent, élève)
  const targetsList = mode === 'class' ? classes : mode === 'teacher' ? teachers : rooms;
  const classIdsInSlots = [...new Set(slots.map((s) => s.classId))];
  const kidClasses = classes.filter((c) => classIdsInSlots.includes(c.id));
  const selectable = isAdmin ? targetsList : role === 'TEACHER' ? [] : kidClasses;
  useEffect(() => { if (selectable.length && !selectable.some((x) => x.id === target)) setTarget(selectable[0].id); }, [selectable.length, mode, role]); // eslint-disable-line
  const shown = useMemo(() => {
    if (role === 'TEACHER') return slots;
    const key = isAdmin ? { class: 'classId', teacher: 'teacherId', room: 'roomId' }[mode] : 'classId';
    return slots.filter((s) => s[key] === target);
  }, [slots, target, mode, role, isAdmin]);

  const palette = {}; subjects.forEach((s, i) => { palette[s.id] = i % 6; });
  const showSat = isAdmin || slots.some((s) => s.day === 6);
  const days = showSat ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  const today = new Date().getDay();
  const vmode = isAdmin ? mode : role === 'TEACHER' ? 'teacher' : 'class';
  const open = (patch) => isAdmin && setModal({ day: 1, startTime: dayStart, endTime: fromMin(Math.min(toMin(dayStart) + 60, toMin(dayEnd))), classId: mode === 'class' ? target : '', teacherId: mode === 'teacher' ? target : '', roomId: mode === 'room' ? target : '', ...patch });
  const hours = []; for (let m = s0; m < s0 + rowsN * 30; m += 60) hours.push(m);
  const ctx = { ...names, dayStart, dayEnd };
  const targetLabel = isAdmin ? { class: 'Classe', teacher: 'Enseignant', room: 'Salle' }[mode] : 'Classe';

  return (
    <div>
      <div className="page-head"><h2>Emploi du temps</h2><div className="inline"><button className="ghost" onClick={() => window.print()}>🖨 Imprimer</button>{isAdmin && <button onClick={() => open({})}>+ Ajouter un cours</button>}</div></div>
      <Err error={error} />
      <div className="tt-tools">
        {isAdmin && <select aria-label="Type de vue" value={mode} onChange={(e) => { setMode(e.target.value); setTarget(''); }}><option value="class">Vue par classe</option><option value="teacher">Vue par enseignant</option><option value="room">Vue par salle</option></select>}
        {selectable.length > 0 && <select aria-label={targetLabel} value={target} onChange={(e) => setTarget(e.target.value)}>{selectable.map((x) => <option key={x.id} value={x.id}>{mode === 'class' || !isAdmin ? REFS.classes.label(x) : x.name}</option>)}</select>}
        <small className="muted">{isAdmin ? 'Cliquez sur une case vide pour ajouter un cours, sur un cours pour le modifier.' : ''}</small>
      </div>
      <div className="tt-scroll">
        <div className="tt" style={{ '--days': days.length, '--row': ROW + 'px' }}>
          <div className="tt-head corner" />
          {days.map((d) => <div key={d} className="tt-head">{DAYS[d]}</div>)}
          <div className="tt-hours" style={{ height: rowsN * ROW }}>{hours.map((m) => <span key={m} style={{ top: ((m - s0) / 30) * ROW + (m === s0 ? 8 : 0) }}>{fromMin(m)}</span>)}</div>
          {days.map((d) => (
            <div key={d} className={'tt-col' + (isAdmin ? ' editable' : '') + (d === today ? ' today' : '')} style={{ height: rowsN * ROW }}>
              {isAdmin && Array.from({ length: rowsN }, (_, i) => (
                <button key={i} type="button" className="tt-cell" style={{ top: i * ROW }} aria-label={`${DAYS[d]} ${fromMin(s0 + i * 30)} : ajouter un cours`}
                  onClick={() => open({ day: d, startTime: fromMin(s0 + i * 30), endTime: fromMin(Math.min(s0 + i * 30 + 60, toMin(dayEnd))) })} />
              ))}
              {shown.filter((s) => s.day === d).map((s) => {
                const top = ((toMin(s.startTime) - s0) / 30) * ROW, h = ((toMin(s.endTime) - toMin(s.startTime)) / 30) * ROW - 2;
                const cls = label(classes, s.classId, REFS.classes.label), tea = label(teachers, s.teacherId, (t) => t.name), room = s.roomId ? label(rooms, s.roomId, (r) => r.name) : '';
                const line2 = vmode === 'class' ? tea : cls, line3 = vmode === 'room' ? tea : room;
                return (
                  <div key={s.id} className={'lesson c' + (palette[s.subjectId] ?? 0)} style={{ top, height: h }} title={`${label(subjects, s.subjectId, (x) => x.name)} · ${cls} · ${tea}${room ? ' · ' + room : ''} · ${s.startTime}–${s.endTime}`}>
                    <b>{label(subjects, s.subjectId, (x) => x.name)}</b>
                    <small>{s.startTime}–{s.endTime}</small>
                    {h > 56 && <small>{line2}</small>}{h > 76 && line3 && <small>{line3}</small>}
                    {isAdmin && <button type="button" className="lesson-hit" aria-label={`Modifier ${label(subjects, s.subjectId, (x) => x.name)} ${DAYS[d]} ${s.startTime}`} onClick={() => setModal(s)} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="tt-legend">{subjects.filter((s) => shown.some((x) => x.subjectId === s.id)).map((s) => <span key={s.id} className={'lesson c' + palette[s.id]} style={{ position: 'static' }}>{s.name}</span>)}</div>
      {modal && <LessonModal slot={modal} ctx={ctx} onClose={() => setModal(null)} onDone={() => { setModal(null); setTick((t) => t + 1); }} />}
    </div>
  );
}

// ───────── Calendrier scolaire ─────────
const EVT = { HOLIDAY: 'Congé / vacances', EXAM: 'Examens', MEETING: 'Réunion', EVENT: 'Événement' };
export function Calendar({ role }) {
  return (
    <Crud title="Calendrier scolaire" endpoint="/api/events" write={role === 'ADMIN'} sort={(a, b) => a.startDate.localeCompare(b.startDate)}
      hint={role === 'ADMIN' ? "Les congés bloquent automatiquement les évaluations et les absences ces jours-là. Une date passée ne peut pas être programmée." : undefined}
      columns={[
        { key: 'startDate', label: 'Du', type: 'date' }, { key: 'endDate', label: 'Au', type: 'date' },
        { key: 'type', label: 'Type', render: (r) => <span className={'evt ' + r.type}>{EVT[r.type]}</span> },
        { key: 'title', label: 'Titre' }, { key: 'note', label: 'Note' },
      ]}
      fields={[
        { key: 'title', label: 'Titre', required: true, minLength: 3, maxLength: 100 },
        { key: 'type', label: 'Type', type: 'select', options: Object.entries(EVT), required: true },
        { key: 'startDate', label: 'Date de début', type: 'date', required: true, min: (e) => (e.id ? undefined : 'today') },
        { key: 'endDate', label: 'Date de fin (vide = un jour)', type: 'date', min: (e) => e.startDate || undefined },
        { key: 'note', label: 'Note', type: 'textarea', maxLength: 500 },
      ]} />
  );
}

// ───────── Paramètres de l'école ─────────
export function Settings() {
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  useEffect(() => { api('GET', '/api/settings').then((s) => setF({ ...s, terms: s.terms || [{ start: '', end: '' }, { start: '', end: '' }, { start: '', end: '' }], useTerms: !!s.terms })).catch((e) => setErr(e.message)); }, []);
  if (!f) return <Err error={err} />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setTerm = (i, k) => (e) => setF({ ...f, terms: f.terms.map((t, j) => (j === i ? { ...t, [k]: e.target.value } : t)) });
  const save = async (e) => {
    e.preventDefault(); setErr(''); setOk(false);
    try { await api('PUT', '/api/settings', { ...f, terms: f.useTerms ? f.terms : null }); setOk(true); setTimeout(() => location.reload(), 900); } catch (x) { setErr(x.message); }
  };
  return (
    <form className="form" onSubmit={save} style={{ maxWidth: 760 }}>
      <h2>Paramètres de l'école</h2>
      <h4 className="form-section">🏫 Identité</h4>
      <Field label="Nom de l'école *"><input required minLength={3} maxLength={100} value={f.name || ''} onChange={set('name')} /></Field>
      <div className="grid2">
        <Field label="Téléphone"><input type="tel" pattern="\+?[0-9 .\-]{8,20}" value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="Email de l'école"><input type="email" value={f.email || ''} onChange={set('email')} /></Field>
      </div>
      <Field label="Adresse"><input maxLength={200} value={f.address || ''} onChange={set('address')} /></Field>
      <h4 className="form-section">🕗 Journée d'école</h4>
      <div className="grid2">
        <Field label="Ouverture *"><input type="time" required value={f.dayStart} onChange={set('dayStart')} /></Field>
        <Field label="Fermeture *"><input type="time" required value={f.dayEnd} onChange={set('dayEnd')} /></Field>
      </div>
      <small className="muted">Ces horaires limitent la grille de l'emploi du temps : aucun cours ne peut être programmé en dehors.</small>
      <h4 className="form-section">📅 Année scolaire</h4>
      <Field label="Année en cours *" hint="Format 2026-2027"><input required pattern="\d{4}-\d{4}" value={f.currentYear} onChange={set('currentYear')} /></Field>
      <label className="check"><input type="checkbox" checked={f.useTerms} onChange={(e) => setF({ ...f, useTerms: e.target.checked })} /><span>Définir les dates des 3 trimestres (les évaluations devront tomber dans leur trimestre)</span></label>
      {f.useTerms && f.terms.map((t, i) => (
        <div key={i} className="grid2">
          <Field label={`Trimestre ${i + 1} — début`}><input type="date" required value={t.start} onChange={setTerm(i, 'start')} /></Field>
          <Field label={`Trimestre ${i + 1} — fin`}><input type="date" required min={t.start} value={t.end} onChange={setTerm(i, 'end')} /></Field>
        </div>
      ))}
      <Err error={err} />
      {ok && <div className="cred">✔ Paramètres enregistrés</div>}
      <div className="form-actions"><button>Enregistrer</button></div>
    </form>
  );
}

// ───────── Rapports de direction ─────────
export function Overview() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api('GET', '/api/reports/overview').then(setD).catch((e) => setErr(e.message)); }, []);
  if (!d) return <Err error={err} />;
  const rate = d.finance.due ? Math.round((d.finance.paid / d.finance.due) * 100) : 0;
  const enrolled = d.classes.reduce((a, c) => a + c.students, 0), cap = d.classes.reduce((a, c) => a + c.capacity, 0);
  const terms = [...new Set(d.averages.map((a) => a.term))].sort();
  const classKeys = [...new Set(d.averages.map((a) => `${a.level} ${a.section}`))];
  return (
    <div>
      <h2>Rapports de direction</h2>
      <div className="kpis">
        <div className="card"><b>{enrolled}</b><span>Élèves inscrits</span><small>{cap ? Math.round((enrolled / cap) * 100) : 0}% des places</small></div>
        <div className={'card' + (d.pendingRegistrations ? ' warn' : '')}><b>{d.pendingRegistrations}</b><span>Pré-inscriptions à valider</span></div>
        <div className="card"><b>{d.absences.total}</b><span>Absences (30 jours)</span><small>dont {d.absences.unjustified} non justifiées</small></div>
        <div className="card"><b>{rate}%</b><span>Recouvrement</span><small>{money(d.finance.paid)} / {money(d.finance.due)} — {d.finance.unpaid} famille(s) en retard</small></div>
      </div>
      <div className="cols2">
        <section><h3>Remplissage des classes</h3>
          {d.classes.map((c) => (
            <div key={c.id} style={{ marginBottom: 10 }}><div className="inline" style={{ justifyContent: 'space-between' }}><b>{c.level} {c.section}</b><span>{c.students} / {c.capacity}</span></div>
              <div className="bar"><i className={c.students >= c.capacity ? 'full' : ''} style={{ width: `${Math.min(100, (c.students / c.capacity) * 100)}%` }} /></div></div>
          ))}{!d.classes.length && <p className="muted">Aucune classe pour cette année.</p>}
        </section>
        <section><h3>Moyennes par classe (/20)</h3>
          <div className="table-wrap"><table><thead><tr><th>Classe</th>{terms.map((t) => <th key={t}>T{t}</th>)}</tr></thead>
            <tbody>{classKeys.map((k) => <tr key={k}><td>{k}</td>{terms.map((t) => { const a = d.averages.find((x) => `${x.level} ${x.section}` === k && x.term === t); return <td key={t}>{a ? a.avg.toFixed(2) : '—'}</td>; })}</tr>)}
              {!classKeys.length && <tr><td className="muted center">Aucune note saisie</td></tr>}</tbody></table></div>
        </section>
        <section><h3>Charge des enseignants (h / semaine)</h3>
          <div className="table-wrap"><table><tbody>{d.teacherLoad.map((t) => <tr key={t.name}><td>{t.name}</td><td><b>{t.hours} h</b></td></tr>)}{!d.teacherLoad.length && <tr><td className="muted center">Emploi du temps vide</td></tr>}</tbody></table></div>
        </section>
        <section><h3>Élèves les plus absents (30 jours)</h3>
          <div className="table-wrap"><table><tbody>{d.topAbsent.map((s) => <tr key={s.firstName + s.lastName}><td>{s.lastName} {s.firstName}</td><td><b>{s.n}</b></td></tr>)}{!d.topAbsent.length && <tr><td className="muted center">Aucune absence 🎉</td></tr>}</tbody></table></div>
        </section>
      </div>
    </div>
  );
}

// ───────── Documents & exports ─────────
export function Documents() {
  const students = useList('/api/students');
  const classes = useList('/api/classes');
  const [stu, setStu] = useState(''); const [cls, setCls] = useState('');
  const [res, setRes] = useState(null); const [err, setErr] = useState('');
  const importFile = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    setErr(''); setRes(null);
    try {
      const token = localStorage.getItem('token');
      const r = await fetch('/api/import/students', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'text/plain' }, body: await file.text() });
      const data = await r.json(); if (!r.ok) throw new Error(data.error); setRes(data);
    } catch (x) { setErr(x.message); }
  };
  return (
    <div>
      <h2>Documents & exports</h2>
      <div className="cols2">
        <section className="side-box"><h3>📄 Certificat de scolarité</h3>
          <div className="inline"><select value={stu} onChange={(e) => setStu(e.target.value)}><option value="">Choisir un élève…</option>{students.filter((s) => s.status === 'ACTIVE').map((s) => <option key={s.id} value={s.id}>{s.lastName} {s.firstName}</option>)}</select><button disabled={!stu} onClick={() => openFile(`/api/documents/certificate/${stu}`)}>Générer</button></div></section>
        <section className="side-box"><h3>📋 Liste de classe</h3>
          <div className="inline"><select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">Choisir une classe…</option>{classes.map((c) => <option key={c.id} value={c.id}>{REFS.classes.label(c)}</option>)}</select><button disabled={!cls} onClick={() => openFile(`/api/documents/class-list/${cls}`)}>Générer</button></div></section>
        <section className="side-box"><h3>⬇ Exports Excel (CSV)</h3>
          <div className="inline"><button className="ghost" onClick={() => downloadFile('/api/export/students.csv', 'eleves.csv')}>Élèves</button><button className="ghost" onClick={() => downloadFile('/api/export/payments.csv', 'paiements.csv')}>Paiements</button><button className="ghost" onClick={() => downloadFile('/api/export/absences.csv', 'absences.csv')}>Absences</button></div></section>
        <section className="side-box"><h3>⬆ Importer des élèves (CSV)</h3>
          <p className="muted">Colonnes : <code>nom;prenom;naissance(AAAA-MM-JJ);genre(F/M);classe(ex. CE1 A);parent_nom;parent_email;parent_tel</code>. Chaque ligne doit contenir son parent.</p>
          <input type="file" accept=".csv,text/csv,text/plain" onChange={importFile} />
          <Err error={err} />
          {res && (
            <div className="cred">{res.imported} élève(s) importé(s).
              {res.errors.map((x) => <div key={x.line} className="muted">Ligne {x.line} : {x.error}</div>)}
              {res.credentials.length > 0 && <><b>Comptes parents créés :</b>{res.credentials.map((c) => <div key={c.email}>{c.parent} — <code>{c.email}</code> / <code>{c.tempPassword}</code></div>)}</>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ───────── Espace propriétaire de la plateforme ─────────
export function PlatformHome() {
  const [s, setS] = useState(null);
  const [schools, setSchools] = useState([]);
  useEffect(() => { api('GET', '/api/platform/stats').then(setS); api('GET', '/api/platform/schools').then(setSchools); }, []);
  const soon = schools.filter((x) => x.status === 'TRIAL' && x.trialEndsAt && new Date(x.trialEndsAt) < new Date(Date.now() + 7 * 86400000));
  return (
    <div>
      <h2>Tableau de bord de la plateforme</h2>
      {s && (
        <div className="kpis">
          <div className="card"><b>{s.schools}</b><span>Écoles</span><small>{s.newSchools} nouvelle(s) ce mois</small></div>
          <div className="card"><b>{s.active}</b><span>Actives</span></div>
          <div className="card"><b>{s.trial}</b><span>En essai</span><small>{s.trialEnding} se terminent sous 7 jours</small></div>
          <div className={'card' + (s.suspended ? ' warn' : '')}><b>{s.suspended}</b><span>Suspendues</span></div>
          <div className="card"><b>{s.students}</b><span>Élèves</span><small>{s.users} comptes</small></div>
          <div className="card"><b>{s.mrr}</b><span>Revenu mensuel (MRR)</span></div>
        </div>
      )}
      {soon.length > 0 && <div className="cred"><b>⏰ Essais bientôt terminés :</b> {soon.map((x) => `${x.name} (${fmtDate(x.trialEndsAt)})`).join(' · ')}</div>}
      <p><a href="#/schools">Gérer les écoles →</a></p>
    </div>
  );
}

function SchoolModal({ id, onClose, onChanged }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState(null);
  const plans = useList('/api/platform/plans');
  const [confirmSlug, setConfirmSlug] = useState('');
  const load = useCallback(() => api('GET', `/api/platform/schools/${id}`).then(setS).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const upd = async (patch) => { setErr(''); try { await api('PUT', `/api/platform/schools/${id}`, patch); await load(); onChanged(); } catch (x) { setErr(x.message); } };
  if (!s) return <Modal title="École" onClose={onClose}><Err error={err} /></Modal>;
  return (
    <Modal title={s.name} onClose={onClose} wide>
      <p className="muted">Identifiant : <b>{s.slug}</b> · créée le {fmtDate(s.createdAt)} · dernière activité : {s.lastActivity ? fmtDateTime(s.lastActivity) : '—'}</p>
      <div className="kpis"><div className="card"><b>{s.counts.students}</b><span>Élèves</span><small>max {s.maxStudents}</small></div><div className="card"><b>{s.counts.teachers}</b><span>Enseignants</span></div><div className="card"><b>{s.counts.parents}</b><span>Parents</span></div><div className="card"><b>{s.counts.classes}</b><span>Classes</span></div></div>
      <div className="grid3">
        <Field label="Statut"><select value={s.status} onChange={(e) => upd({ status: e.target.value })}><option value="TRIAL">Essai</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspendue</option></select></Field>
        <Field label="Plan"><select value={s.planId || ''} onChange={(e) => upd({ planId: e.target.value })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Fin d'essai"><input type="date" value={s.trialEndsAt ? String(s.trialEndsAt).slice(0, 10) : ''} min={todayStr()} onChange={(e) => e.target.value && upd({ trialEndsAt: e.target.value })} /></Field>
      </div>
      <h4>Administrateurs</h4>
      <div className="table-wrap"><table><tbody>{s.admins.map((a) => (
        <tr key={a.id}><td>{a.name}</td><td>{a.email}</td><td className="row-actions"><button className="ghost" onClick={async () => { if (!confirm(`Réinitialiser le mot de passe de ${a.name} ?`)) return; const r = await api('POST', `/api/platform/schools/${id}/reset-admin`, { userId: a.id }); setInfo(`Nouveau mot de passe pour ${r.email} : ${r.tempPassword}`); }}>Réinitialiser le mot de passe</button></td></tr>))}</tbody></table></div>
      {info && <div className="cred">{info}<br /><small>Affiché une seule fois.</small></div>}
      <Err error={err} />
      <h4 className="form-section">⚠ Zone dangereuse</h4>
      <p className="muted">La suppression efface définitivement toutes les données de l'école. Retapez son identifiant (<b>{s.slug}</b>) pour confirmer.</p>
      <div className="inline"><input placeholder={s.slug} value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} style={{ maxWidth: 240 }} />
        <button className="ghost danger" disabled={confirmSlug !== s.slug} onClick={async () => { try { await api('DELETE', `/api/platform/schools/${id}`, { confirmSlug }); onChanged(); onClose(); } catch (x) { setErr(x.message); } }}>Supprimer définitivement</button></div>
    </Modal>
  );
}

export function PlatformSchools() {
  const [schools, setSchools] = useState([]);
  const [open, setOpen] = useState(null);
  const [create, setCreate] = useState(null);
  const [made, setMade] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const load = () => api('GET', '/api/platform/schools').then(setSchools);
  useEffect(() => { load(); }, []);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try { const r = await api('POST', '/api/platform/schools', create); setMade({ slug: r.school.slug, email: r.admin.email, tempPassword: r.tempPassword }); setCreate(null); load(); } catch (x) { setErr(x.message); }
  };
  const ST = { TRIAL: ['Essai', 'warn'], ACTIVE: ['Active', 'ok'], SUSPENDED: ['Suspendue', ''] };
  const list = schools.filter((x) => (x.name + x.slug).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <div className="page-head"><h2>Écoles</h2><div className="inline"><input placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} /><button onClick={() => setCreate({})}>+ Créer une école</button></div></div>
      {made && <div className="cred">École créée. Identifiant : <code>{made.slug}</code> · administrateur : <code>{made.email}</code> · mot de passe provisoire : <code>{made.tempPassword}</code></div>}
      <div className="table-wrap"><table>
        <thead><tr><th>École</th><th>Identifiant</th><th>Plan</th><th>Statut</th><th>Élèves</th><th>Utilisateurs</th><th>Créée le</th><th></th></tr></thead>
        <tbody>{list.map((x) => (
          <tr key={x.id}><td>{x.name}</td><td>{x.slug}</td><td>{x.planName || '—'}</td><td><span className={'badge ' + ST[x.status][1]}>{ST[x.status][0]}</span></td>
            <td>{x.students} / {x.maxStudents}</td><td>{x.users} / {x.maxUsers}</td><td>{fmtDate(x.createdAt)}</td><td className="row-actions"><button className="ghost" onClick={() => setOpen(x.id)}>Gérer</button></td></tr>
        ))}{!list.length && <tr><td colSpan={8} className="muted center">Aucune école</td></tr>}</tbody>
      </table></div>
      {open && <SchoolModal id={open} onClose={() => setOpen(null)} onChanged={load} />}
      {create && (
        <Modal title="Créer une école" onClose={() => setCreate(null)}>
          <form className="form" onSubmit={submit}>
            <Field label="Nom de l'école *"><input required minLength={3} maxLength={100} onChange={(e) => setCreate({ ...create, name: e.target.value })} /></Field>
            <Field label="Identifiant *" hint="3-40 caractères : a-z, 0-9, tirets"><input required pattern="[a-z0-9\-]{3,40}" onChange={(e) => setCreate({ ...create, slug: e.target.value.toLowerCase() })} /></Field>
            <Field label="Nom de l'administrateur *"><input required minLength={3} onChange={(e) => setCreate({ ...create, adminName: e.target.value })} /></Field>
            <Field label="Email de l'administrateur *"><input type="email" required onChange={(e) => setCreate({ ...create, adminEmail: e.target.value })} /></Field>
            <Err error={err} />
            <div className="form-actions"><button type="button" className="ghost" onClick={() => setCreate(null)}>Annuler</button><button>Créer (30 jours d'essai)</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export const Plans = () => (
  <Crud title="Plans d'abonnement" endpoint="/api/platform/plans"
    columns={[{ key: 'name', label: 'Plan' }, { key: 'priceMonthly', label: 'Prix / mois' }, { key: 'maxStudents', label: 'Élèves max' }, { key: 'maxUsers', label: 'Utilisateurs max' }, { key: 'schools', label: 'Écoles' }]}
    fields={[{ key: 'name', label: 'Nom', required: true, minLength: 2, maxLength: 40 }, { key: 'priceMonthly', label: 'Prix mensuel', type: 'number', min: 0, step: 1, required: true }, { key: 'maxStudents', label: "Nombre max d'élèves", type: 'number', min: 1, step: 1, required: true }, { key: 'maxUsers', label: "Nombre max d'utilisateurs", type: 'number', min: 1, step: 1, required: true }]} />
);

export function Broadcast() {
  const [f, setF] = useState({ title: '', body: '' });
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const send = async (e) => {
    e.preventDefault(); setErr(''); setMsg('');
    if (!confirm('Envoyer ce message à tous les administrateurs d\'écoles ?')) return;
    try { const r = await api('POST', '/api/platform/broadcast', f); setMsg(`Message envoyé à ${r.sent} administrateur(s).`); setF({ title: '', body: '' }); } catch (x) { setErr(x.message); }
  };
  return (
    <form className="form" onSubmit={send} style={{ maxWidth: 640 }}>
      <h2>Diffusion aux écoles</h2>
      <p className="muted">Notification envoyée à l'administrateur de chaque école active ou en essai (maintenance, nouveautés…).</p>
      <Field label="Titre *"><input required minLength={3} maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Message *"><textarea required rows={5} minLength={3} maxLength={1000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      <Err error={err} />{msg && <div className="cred">{msg}</div>}
      <div className="form-actions"><button>Envoyer</button></div>
    </form>
  );
}

export function PlatformLogs() {
  const [rows, setRows] = useState([]);
  useEffect(() => { api('GET', '/api/platform/logs').then(setRows); }, []);
  return (
    <div><h2>Journal de la plateforme</h2>
      <div className="table-wrap"><table><thead><tr><th>Date</th><th>Action</th><th>Détail</th></tr></thead>
        <tbody>{rows.map((a) => <tr key={a.id}><td>{fmtDateTime(a.createdAt)}</td><td>{a.action}</td><td><small className="muted">{a.after ? JSON.stringify(a.after).slice(0, 140) : ''}</small></td></tr>)}
          {!rows.length && <tr><td colSpan={3} className="muted center">Aucune action</td></tr>}</tbody></table></div>
    </div>
  );
}
