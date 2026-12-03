import { useEffect, useState, useCallback } from 'react';
import { api, openFile } from './api';
import { Crud, Modal, Err, useList, useRefs, REFS, fullName, fmtDate, fmtDateTime } from './components';

const ROLE_FR = { ADMIN: 'Administrateur', DIRECTOR: 'Directeur', TEACHER: 'Enseignant', PARENT: 'Parent', STUDENT: 'Élève', ACCOUNTANT: 'Comptable / Secrétariat', SUPER_ADMIN: 'Plateforme' };
const ROLE_OPTS = ['ADMIN', 'DIRECTOR', 'TEACHER', 'PARENT', 'STUDENT', 'ACCOUNTANT'].map((r) => [r, ROLE_FR[r]]);
const METHODS = { CASH: 'Espèces', TRANSFER: 'Virement', MOBILE: 'Mobile money' };
const DAYS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const money = (n) => (Math.round((n || 0) * 100) / 100).toFixed(2);

// ───────── Tableau de bord ─────────
const QUICK = {
  DIRECTOR: [['bi', '🧭', 'Pilotage & décision', 'Tableaux de bord et prévisions'], ['students', '🎒', 'Élèves', 'Effectifs et dossiers'], ['overview', '📈', 'Rapports', 'Vue de direction']],
  ADMIN: [['students', '🎒', 'Élèves', 'Inscriptions et dossiers'], ['timetable', '🗓️', 'Emploi du temps', 'Cours, salles, enseignants'], ['payments', '💰', 'Paiements', 'Reçus et impayés']],
  ACCOUNTANT: [['payments', '💰', 'Paiements', 'Reçus et impayés'], ['students', '🎒', 'Élèves', 'Dossiers des élèves'], ['messages', '✉️', 'Messages', 'Écrire aux parents']],
  TEACHER: [['evaluations', '📝', 'Évaluations', 'Saisir les notes'], ['homework', '📚', 'Devoirs', 'Donner et corriger'], ['timetable', '🗓️', 'Emploi du temps', 'Mes cours']],
  PARENT: [['reports', '⭐', 'Notes & bulletins', 'Suivre les résultats'], ['homework', '📚', 'Devoirs', 'Travail à rendre'], ['payments', '💰', 'Paiements', 'Solde et reçus']],
  STUDENT: [['homework', '📚', 'Mes devoirs', 'Travail à rendre'], ['timetable', '🗓️', 'Emploi du temps', 'Mes cours'], ['reports', '⭐', 'Mes notes', 'Mes résultats']],
};

export function Dashboard({ role, school }) {
  const [d, setD] = useState(null);
  const staff = ['ADMIN', 'DIRECTOR', 'ACCOUNTANT', 'TEACHER'].includes(role);
  useEffect(() => { if (staff) api('GET', '/api/dashboard').then(setD).catch(() => {}); }, [staff]);
  return (
    <div className="home">
      <div className="home-main">
        <h2 className="hello">Bienvenue à {school?.name} !</h2>
        <p className="lead">Année scolaire {school?.currentYear}{school?.status === 'TRIAL' && school.trialEndsAt ? ` · essai gratuit jusqu'au ${fmtDate(school.trialEndsAt)}` : ''}</p>
        {d && (
          <div className="cards">
            <div className="card"><b>{d.students}</b><span>Élèves</span></div>
            <div className="card"><b>{d.classes}</b><span>Classes</span></div>
            {role !== 'TEACHER' && <div className="card"><b>{d.teachers}</b><span>Enseignants</span></div>}
            {role !== 'TEACHER' && <div className="card"><b>{money(d.collected)}</b><span>Encaissé</span></div>}
            {d.pending > 0 && <div className="card warn"><b>{d.pending}</b><span>Pré-inscriptions à valider</span></div>}
          </div>
        )}
        <div className="tiles">
          {(QUICK[role] || []).map(([to, icon, title, sub]) => (
            <a key={to} className="tile" href={`#/${to}`}><span className="tile-icon">{icon}</span><b>{title}</b><small>{sub}</small></a>
          ))}
        </div>
      </div>
      <aside className="home-side">
        <div className="side-box"><h3>📣 Actualités</h3><Announcements compact /></div>
      </aside>
    </div>
  );
}

export const Classes = ({ role }) => (
  <Crud title={role === 'TEACHER' ? 'Mes classes' : 'Classes'} write={role === 'ADMIN'} endpoint="/api/classes"
    columns={[{ key: 'level', label: 'Niveau' }, { key: 'section', label: 'Section' }, { key: 'capacity', label: 'Capacité' }, { key: 'teacherId', label: 'Titulaire', ref: 'teachers' }, { key: 'anneeScolaire', label: 'Année' }]}
    fields={[{ key: 'level', label: 'Niveau (CP, CE1…)', required: true, maxLength: 30 }, { key: 'section', label: 'Section', required: true, maxLength: 10 }, { key: 'capacity', label: 'Capacité max (1 à 40)', type: 'number', min: 1, max: 40, step: 1, required: true }, { key: 'teacherId', label: 'Enseignant titulaire', type: 'select', ref: 'teachers' }]} />
);

// ───────── Enseignants (ajout / modification / suppression + matières et classes) ─────────
function AssignModal({ teacher, onClose }) {
  const [list, setList] = useState([]);
  const [f, setF] = useState({ subjectId: '', classId: '' });
  const [err, setErr] = useState('');
  const refs = useRefs('subjects', 'classes');
  const load = useCallback(() => api('GET', `/api/assignments?teacherId=${teacher.id}`).then(setList).catch((e) => setErr(e.message)), [teacher.id]);
  useEffect(() => { load(); }, [load]);
  const add = async (e) => {
    e.preventDefault(); setErr('');
    try { await api('POST', '/api/assignments', { teacherId: teacher.id, ...f }); setF({ subjectId: '', classId: '' }); load(); } catch (x) { setErr(x.message); }
  };
  const del = async (id) => { await api('DELETE', `/api/assignments/${id}`); load(); };
  return (
    <Modal title={`Matières & classes — ${teacher.name}`} onClose={onClose} wide>
      <div className="table-wrap"><table>
        <thead><tr><th>Matière</th><th>Classe</th><th></th></tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.id}><td>{refs.label('subjects', a.subjectId)}</td><td>{refs.label('classes', a.classId)}</td>
              <td className="row-actions"><button className="ghost danger" onClick={() => del(a.id)}>Retirer</button></td></tr>
          ))}
          {!list.length && <tr><td colSpan={3} className="muted center">Aucune affectation pour le moment</td></tr>}
        </tbody>
      </table></div>
      <form className="form" onSubmit={add}>
        <div className="inline">
          <select required value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}>
            <option value="">Matière…</option>{refs.subjects.map((s) => <option key={s.id} value={s.id}>{REFS.subjects.label(s)}</option>)}
          </select>
          <select required value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
            <option value="">Classe…</option>{refs.classes.map((c) => <option key={c.id} value={c.id}>{REFS.classes.label(c)}</option>)}
          </select>
          <button>+ Affecter</button>
        </div>
        <Err error={err} />
      </form>
    </Modal>
  );
}

export function Teachers() {
  const [assign, setAssign] = useState(null);
  const [tick, setTick] = useState(0);
  return (
    <>
      <Crud key={tick} title="Enseignants" endpoint="/api/users" listUrl="/api/teachers" defaults={{ role: 'TEACHER' }}
        hint="Ajoutez vos enseignants, puis cliquez sur « Matières & classes » pour leur affecter leurs matières et leurs classes. Le titulaire d'une classe se choisit dans l'écran Classes."
        columns={[
          { key: 'name', label: 'Nom' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Téléphone' },
          { key: 'subjects', label: 'Matières', render: (r) => (r.subjects || []).join(', ') || '—' },
          { key: 'classes', label: 'Classes', render: (r) => (r.classes || []).join(', ') || '—' },
        ]}
        fields={[
          { key: 'name', label: 'Nom complet', required: true, minLength: 3, maxLength: 100 }, { key: 'email', label: 'Email (identifiant de connexion)', type: 'email', required: true },
          { key: 'phone', label: 'Téléphone', type: 'tel', required: true, pattern: '\\+?[0-9 .\\-]{8,20}', title: '8 à 15 chiffres' }, { key: 'password', label: 'Mot de passe (vide = généré automatiquement)', minLength: 8 },
        ]}
        onSaved={(u) => u.tempPassword && alert(`Enseignant créé.\nEmail : ${u.email}\nMot de passe provisoire : ${u.tempPassword}\n\nNotez-le : il n'est affiché qu'une fois.`)}
        actions={(row) => <button className="ghost" onClick={() => setAssign(row)}>Matières & classes</button>} />
      {assign && <AssignModal teacher={assign} onClose={() => { setAssign(null); setTick((t) => t + 1); }} />}
    </>
  );
}

export const Subjects = () => (
  <Crud title="Matières" endpoint="/api/subjects"
    columns={[{ key: 'name', label: 'Matière' }, { key: 'coefficient', label: 'Coefficient' }, { key: 'level', label: 'Niveau' }]}
    fields={[{ key: 'name', label: 'Nom', required: true, maxLength: 60 }, { key: 'coefficient', label: 'Coefficient (0,5 à 10)', type: 'number', min: 0.5, max: 10, step: 0.5, required: true }, { key: 'level', label: 'Niveau concerné (vide = tous)', maxLength: 30 }]} />
);
export const Rooms = () => (
  <Crud title="Salles" endpoint="/api/rooms"
    columns={[{ key: 'name', label: 'Nom' }, { key: 'capacity', label: 'Capacité' }, { key: 'available', label: 'Disponible' }]}
    fields={[{ key: 'name', label: 'Nom', required: true, maxLength: 40 }, { key: 'capacity', label: 'Capacité (places)', type: 'number', min: 1, max: 200, step: 1, required: true }, { key: 'available', label: 'Disponible', type: 'checkbox' }]} />
);
export const Assignments = () => (
  <Crud title="Affectations enseignants" endpoint="/api/assignments"
    columns={[{ key: 'teacherId', label: 'Enseignant', ref: 'teachers' }, { key: 'subjectId', label: 'Matière', ref: 'subjects' }, { key: 'classId', label: 'Classe', ref: 'classes' }]}
    fields={[{ key: 'teacherId', label: 'Enseignant', type: 'select', ref: 'teachers', required: true }, { key: 'subjectId', label: 'Matière', type: 'select', ref: 'subjects', required: true }, { key: 'classId', label: 'Classe', type: 'select', ref: 'classes', required: true }]} />
);

export const Users = () => (
  <Crud title="Utilisateurs" endpoint="/api/users"
    hint="Créez les comptes des enseignants, parents, élèves et du secrétariat. Le mot de passe provisoire n'est affiché qu'une fois."
    columns={[{ key: 'name', label: 'Nom' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Téléphone' }, { key: 'role', label: 'Rôle', render: (r) => ROLE_FR[r.role] }]}
    fields={[{ key: 'name', label: 'Nom complet', required: true, minLength: 3, maxLength: 100 }, { key: 'email', label: 'Email', type: 'email', required: true }, { key: 'role', label: 'Rôle', type: 'select', options: ROLE_OPTS, required: true }, { key: 'phone', label: 'Téléphone (obligatoire pour enseignants et parents)', type: 'tel', pattern: '\\+?[0-9 .\\-]{8,20}' }, { key: 'password', label: 'Mot de passe (vide = généré, 8 car. min.)', type: 'text', minLength: 8 }]}
    onSaved={(u) => u.tempPassword && alert(`Compte créé.\nEmail : ${u.email}\nMot de passe provisoire : ${u.tempPassword}`)} />
);

export const FeeItems = ({ role }) => (
  <Crud title="Grille tarifaire" endpoint="/api/fee-items" write={['ADMIN', 'ACCOUNTANT'].includes(role)}
    columns={[{ key: 'label', label: 'Libellé' }, { key: 'amount', label: 'Montant' }, { key: 'level', label: 'Niveau' }, { key: 'anneeScolaire', label: 'Année' }]}
    fields={[{ key: 'label', label: 'Libellé (inscription, tranche…)', required: true, minLength: 3, maxLength: 80 }, { key: 'amount', label: 'Montant', type: 'number', required: true, min: 0.01, step: 0.01 }, { key: 'level', label: 'Niveau (vide = tous)', maxLength: 30 }]} />
);

// ───────── Évaluations & notes ─────────
function GradeSheet({ ev, onClose }) {
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => { api('GET', `/api/grades/evaluation/${ev.id}`).then(setRows).catch((e) => setErr(e.message)); }, [ev.id]);
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setErr('');
    try {
      await api('PUT', `/api/grades/evaluation/${ev.id}`, { grades: rows.map((r) => ({ studentId: r.studentId, score: r.score === '' ? null : r.score, comment: r.comment })) });
      onClose();
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={`Notes — ${ev.title} (sur ${ev.maxScore})`} onClose={onClose} wide>
      <table>
        <thead><tr><th>Élève</th><th>Note</th><th>Commentaire</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.studentId}>
              <td>{r.lastName} {r.firstName}</td>
              <td><input className="narrow" type="number" step="0.25" min="0" max={ev.maxScore} value={r.score ?? ''} onChange={(e) => set(i, 'score', e.target.value === '' ? '' : Number(e.target.value))} /></td>
              <td><input value={r.comment ?? ''} onChange={(e) => set(i, 'comment', e.target.value)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Err error={err} />
      <div className="form-actions"><button className="ghost" onClick={onClose}>Annuler</button><button onClick={save}>Enregistrer les notes</button></div>
    </Modal>
  );
}

export function Evaluations() {
  const [sheet, setSheet] = useState(null);
  return (
    <>
      <Crud title="Évaluations & notes" endpoint="/api/evaluations" hint="Créez une évaluation, puis saisissez les notes de la classe."
        columns={[{ key: 'title', label: 'Titre' }, { key: 'classId', label: 'Classe', ref: 'classes' }, { key: 'subjectId', label: 'Matière', ref: 'subjects' }, { key: 'term', label: 'Trimestre' }, { key: 'type', label: 'Type' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'maxScore', label: 'Barème' }]}
        fields={[
          { key: 'title', label: 'Titre', required: true, minLength: 3, maxLength: 100 }, { key: 'classId', label: 'Classe', type: 'select', ref: 'classes', required: true }, { key: 'subjectId', label: 'Matière', type: 'select', ref: 'subjects', required: true },
          { key: 'type', label: 'Type', type: 'select', options: [['CONTROLE', 'Contrôle continu'], ['EXAMEN', 'Examen trimestriel']] },
          { key: 'term', label: 'Trimestre', type: 'select', options: [[1, '1'], [2, '2'], [3, '3']], required: true }, { key: 'date', label: 'Date (pas de date passée, pas le dimanche)', type: 'date', required: true, min: (e) => (e.id ? undefined : 'today') }, { key: 'maxScore', label: 'Barème (sur)', type: 'number', min: 1, max: 100, step: 0.5, required: true },
        ]}
        actions={(row) => <button className="ghost" onClick={() => setSheet(row)}>Notes</button>} />
      {sheet && <GradeSheet ev={sheet} onClose={() => setSheet(null)} />}
    </>
  );
}

export function Reports() {
  const students = useList('/api/students');
  const [sid, setSid] = useState('');
  const [term, setTerm] = useState(0);
  const [rep, setRep] = useState(null);
  const [grades, setGrades] = useState([]);
  useEffect(() => { if (!sid && students.length) setSid(students[0].id); }, [students, sid]);
  useEffect(() => {
    if (!sid) return;
    api('GET', `/api/grades/report/${sid}?term=${term}`).then(setRep).catch(() => setRep(null));
    api('GET', `/api/grades/student/${sid}`).then(setGrades).catch(() => setGrades([]));
  }, [sid, term]);
  return (
    <div>
      <div className="page-head">
        <h2>Notes & bulletins</h2>
        <div className="inline">
          <select value={sid} onChange={(e) => setSid(e.target.value)}>{students.map((s) => <option key={s.id} value={s.id}>{fullName(s)}</option>)}</select>
          <select value={term} onChange={(e) => setTerm(Number(e.target.value))}><option value={0}>Année</option><option value={1}>Trimestre 1</option><option value={2}>Trimestre 2</option><option value={3}>Trimestre 3</option></select>
          {sid && <button onClick={() => openFile(`/api/grades/bulletin/${sid}?term=${term}`)}>Bulletin PDF</button>}
        </div>
      </div>
      {rep && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Matière</th><th>Coef.</th><th>Moyenne /20</th></tr></thead>
            <tbody>
              {rep.subjects.map((s) => <tr key={s.subjectId}><td>{s.name}</td><td>{s.coefficient}</td><td>{s.average == null ? '—' : money(s.average)}</td></tr>)}
              <tr className="total"><td colSpan={2}>Moyenne générale</td><td>{rep.general == null ? '—' : money(rep.general)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <h3>Détail des notes</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Matière</th><th>Évaluation</th><th>Date</th><th>Note</th><th>Commentaire</th></tr></thead>
          <tbody>{grades.map((g) => <tr key={g.id}><td>{g.subjectName}</td><td>{g.title}</td><td>{fmtDate(g.date)}</td><td>{g.score} / {g.maxScore}</td><td>{g.comment || ''}</td></tr>)}
            {!grades.length && <tr><td colSpan={5} className="muted center">Aucune note</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}

// ───────── Absences ─────────
export const Absences = ({ role }) => (
  <Crud title="Absences" endpoint="/api/absences" write={['ADMIN', 'TEACHER'].includes(role)}
    columns={[{ key: 'studentId', label: 'Élève', ref: 'students' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'justified', label: 'Justifiée' }, { key: 'reason', label: 'Motif' }]}
    fields={[{ key: 'studentId', label: 'Élève', type: 'select', ref: 'students', required: true }, { key: 'date', label: 'Date (pas dans le futur)', type: 'date', required: true, max: 'today' }, { key: 'justified', label: 'Justifiée', type: 'checkbox' }, { key: 'reason', label: 'Motif', maxLength: 200 }]}
    actions={(row, reload) => role === 'PARENT' && !row.justified && (
      <button className="ghost" onClick={async () => { const reason = prompt('Motif de justification ?'); if (reason !== null) { await api('PUT', `/api/absences/${row.id}/justify`, { reason }); reload(); } }}>Justifier</button>
    )} />
);

// ───────── Paiements ─────────
function PayConfirm() {
  const [pay, setPay] = useState(null);
  const [f, setF] = useState({ method: 'CASH' });
  const [err, setErr] = useState('');
  useEffect(() => {
    const h = (e) => { setPay(e.detail); setF({ method: 'CASH', amount: e.detail.amount }); setErr(''); };
    window.addEventListener('confirm-pay', h);
    return () => window.removeEventListener('confirm-pay', h);
  }, []);
  if (!pay) return null;
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try {
      const r = await api('POST', `/api/payments/${pay.id}/confirm`, f);
      setPay(null); alert(`Paiement confirmé — reçu ${r.receiptNo}\nMessage au parent : ${r.messageStatus === 'SENT' ? 'envoyé' : r.messageStatus}`);
      location.reload();
    } catch (x) { setErr(x.message); }
  };
  return (
    <Modal title="Confirmer le paiement" onClose={() => setPay(null)}>
      <form className="form" onSubmit={submit}>
        <p>{pay.label} — échéance de <b>{money(pay.amount)}</b></p>
        <label><span>Montant encaissé *</span><input type="number" required min="0.01" max={pay.amount} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: Number(e.target.value) })} /><small className="muted">Si le montant est inférieur, le reste redevient « À régler ».</small></label>
        <label><span>Mode de paiement *</span><select required value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{Object.entries(METHODS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label><span>Note</span><input maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <Err error={err} />
        <div className="form-actions"><button type="button" className="ghost" onClick={() => setPay(null)}>Annuler</button><button>Confirmer et envoyer le reçu</button></div>
      </form>
    </Modal>
  );
}

export function Payments({ role }) {
  const staff = ['ADMIN', 'ACCOUNTANT'].includes(role);
  const kids = useList(role === 'PARENT' ? '/api/students' : '/api/none');
  const [bal, setBal] = useState({});
  const [overdue, setOverdue] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    kids.forEach((k) => api('GET', `/api/payments/balance/${k.id}`).then((b) => setBal((o) => ({ ...o, [k.id]: b }))).catch(() => {}));
  }, [kids, tick]);
  const loadOverdue = () => api('GET', '/api/payments/overdue/list').then(setOverdue);
  return (
    <div>
      {role === 'PARENT' && (
        <div className="cards">{kids.map((k) => (
          <div className="card" key={k.id}><b>{bal[k.id] ? money(bal[k.id].balance) : '…'}</b><span>Solde restant — {k.firstName}</span>{bal[k.id] && <small>Payé {money(bal[k.id].paid)} / {money(bal[k.id].due)}</small>}</div>
        ))}</div>
      )}
      <PayConfirm />
      <Crud key={'p' + tick} title="À régler" endpoint="/api/payments" write={false} filter={(p) => p.status === 'PENDING'} emptyText="Rien à régler 🎉"
        hint={staff ? "Ces échéances sont générées automatiquement à l'inscription de l'élève (une par tarif). Confirmez-les quand l'argent est reçu ; « Dispenser » supprime l'échéance et réduit le solde." : "Voici ce qu'il reste à payer à l'école. Le paiement est confirmé par la comptabilité."}
        columns={[{ key: 'studentId', label: 'Élève', ref: 'students' }, { key: 'label', label: 'Pour' }, { key: 'amount', label: 'Montant', render: (r) => money(r.amount) }, { key: 'status', label: 'Statut', render: () => <span className="badge warn">À régler</span> }]}
        actions={(row) => staff && (
          <>
            <button onClick={() => window.dispatchEvent(new CustomEvent('confirm-pay', { detail: row }))}>Confirmer le paiement</button>
            <button className="ghost danger" onClick={async () => { if (confirm('Dispenser cette échéance ? Elle sera retirée du solde.')) { await api('DELETE', `/api/payments/${row.id}`); setTick((t) => t + 1); } }}>Dispenser</button>
          </>
        )} />
      <Crud key={'r' + tick} title="Paiements reçus" endpoint="/api/payments" write={staff} filter={(p) => p.status === 'CONFIRMED'} sort={(a, b) => String(b.paidAt).localeCompare(String(a.paidAt))}
        onSaved={(p) => { if (p.id) alert(`Paiement enregistré — reçu ${p.receiptNo}\nSolde restant : ${money(p.balance)}\nMessage au parent : ${p.messageStatus === 'SENT' ? 'envoyé' : p.messageStatus}`); setTick((t) => t + 1); }}
        columns={[{ key: 'studentId', label: 'Élève', ref: 'students' }, { key: 'label', label: 'Pour', render: (r) => r.label || 'Paiement libre' }, { key: 'amount', label: 'Montant' }, { key: 'method', label: 'Mode', render: (r) => METHODS[r.method] }, { key: 'paidAt', label: 'Date', type: 'datetime' }, { key: 'receiptNo', label: 'Reçu n°' }]}
        fields={[{ key: 'studentId', label: 'Élève', type: 'select', ref: 'students', required: true }, { key: 'amount', label: 'Montant', type: 'number', required: true, min: 0.01, step: 0.01 }, { key: 'method', label: 'Mode', type: 'select', options: Object.entries(METHODS), required: true }, { key: 'note', label: 'Note', maxLength: 200 }]}
        canEdit={() => false}
        actions={(row) => <button className="ghost" onClick={() => openFile(`/api/payments/${row.id}/receipt`)}>Reçu PDF</button>} />
      {staff && (
        <div>
          <div className="page-head"><h3>Impayés</h3><div className="inline">
            <button className="ghost" onClick={loadOverdue}>Afficher</button>
            {overdue?.length > 0 && <button onClick={async () => { const r = await api('POST', '/api/payments/remind', {}); alert(`${r.sent} relance(s) envoyée(s)`); }}>Relancer tous</button>}
          </div></div>
          {overdue && (
            <div className="table-wrap"><table>
              <thead><tr><th>Élève</th><th>Dû</th><th>Payé</th><th>Reste</th></tr></thead>
              <tbody>{overdue.map((o) => <tr key={o.id}><td>{o.lastName} {o.firstName}</td><td>{money(o.due)}</td><td>{money(o.paid)}</td><td><b>{money(o.balance)}</b></td></tr>)}
                {!overdue.length && <tr><td colSpan={4} className="muted center">Aucun impayé 🎉</td></tr>}</tbody>
            </table></div>
          )}
        </div>
      )}
    </div>
  );
}

// ───────── Devoirs ─────────
const STATUS = { NOTE: ['Noté', 'ok'], RENDU: ['Rendu', 'ok'], EN_RETARD: ['En retard', 'warn'], NON_RENDU: ['Non rendu', ''] };
const FileLinks = ({ files }) => (files || []).map((f) => <a key={f.url} className="link" onClick={() => openFile(f.url)}>{f.name} </a>);

function HomeworkDetail({ id, role, onClose }) {
  const [hw, setHw] = useState(null);
  const [subs, setSubs] = useState([]);
  const [err, setErr] = useState('');
  const [grading, setGrading] = useState({});
  const teaching = ['ADMIN', 'TEACHER'].includes(role);
  const load = useCallback(async () => {
    try { setHw(await api('GET', `/api/homework/${id}`)); setSubs(await api('GET', `/api/homework/${id}/submissions`)); } catch (e) { setErr(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const upload = async (path, field, files, method = 'POST') => {
    const fd = new FormData(); [...files].forEach((f) => fd.append(field, f));
    try { await api(method, `/api/homework/${id}/${path}`, fd); load(); } catch (e) { setErr(e.message); }
  };
  if (!hw) return <Modal title="Devoir" onClose={onClose}><Err error={err} /></Modal>;
  const late = new Date(hw.dueDate) < new Date();
  return (
    <Modal title={hw.title} onClose={onClose} wide>
      <p>{hw.description}</p>
      <p className="muted">À rendre avant le {fmtDateTime(hw.dueDate)} · barème {hw.maxScore}</p>
      <p>Pièces jointes : <FileLinks files={hw.attachments} />{!hw.attachments?.length && '—'}</p>
      <p>Correction : {hw.correctionUrl ? <a className="link" onClick={() => openFile(hw.correctionUrl)}>Télécharger le corrigé</a> : <span className="muted">{teaching ? 'non envoyée' : 'disponible après la date de remise'}</span>}</p>
      {teaching && (
        <div className="inline">
          <label className="file">+ Pièces jointes<input type="file" multiple hidden onChange={(e) => upload('attachments', 'files', e.target.files)} /></label>
          <label className="file">+ Corrigé<input type="file" hidden onChange={(e) => upload('correction', 'file', e.target.files)} /></label>
        </div>
      )}
      {role === 'STUDENT' && !late && (
        <label className="file">Déposer / remplacer mon travail<input type="file" multiple hidden onChange={(e) => upload('submission', 'files', e.target.files, 'PUT')} /></label>
      )}
      {role === 'PARENT' && <button className="ghost" onClick={async () => { await api('POST', `/api/homework/${id}/seen`); load(); }}>Marquer comme vu</button>}
      <Err error={err} />
      <table>
        <thead><tr><th>Élève</th><th>Statut</th><th>Dépôt</th><th>Note</th>{role === 'PARENT' && <th>Vu</th>}</tr></thead>
        <tbody>
          {subs.map((s) => {
            const [label, cls] = STATUS[s.status];
            return (
              <tr key={s.studentId}>
                <td>{s.lastName} {s.firstName}</td>
                <td><span className={'badge ' + cls}>{label}</span></td>
                <td><FileLinks files={s.files} /> <small className="muted">{s.submittedAt ? fmtDateTime(s.submittedAt) : ''}</small></td>
                <td>
                  {teaching ? (
                    <div className="inline">
                      <input className="narrow" type="number" step="0.25" placeholder={s.score ?? ''} value={grading[s.studentId]?.score ?? ''} onChange={(e) => setGrading({ ...grading, [s.studentId]: { ...grading[s.studentId], score: e.target.value } })} />
                      <input placeholder="Commentaire" defaultValue={s.comment || ''} onChange={(e) => setGrading({ ...grading, [s.studentId]: { ...grading[s.studentId], comment: e.target.value } })} />
                      <button className="ghost" onClick={async () => { const g = grading[s.studentId] || {}; try { await api('PUT', `/api/homework/${id}/grade/${s.studentId}`, { score: g.score ?? s.score, comment: g.comment ?? s.comment }); load(); } catch (e) { setErr(e.message); } }}>Noter</button>
                    </div>
                  ) : s.score != null ? <span>{s.score} / {hw.maxScore} <small className="muted">{s.comment}</small></span> : '—'}
                </td>
                {role === 'PARENT' && <td>{s.seen ? '✓' : ''}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}

export function Homework({ role }) {
  const [open, setOpen] = useState(null);
  const teaching = ['ADMIN', 'TEACHER'].includes(role);
  return (
    <>
      <Crud title="Devoirs" endpoint="/api/homework" write={teaching}
        columns={[{ key: 'title', label: 'Titre' }, { key: 'classId', label: 'Classe', ref: 'classes' }, { key: 'subjectId', label: 'Matière', ref: 'subjects' }, { key: 'dueDate', label: 'À rendre le', type: 'datetime' }]}
        fields={[{ key: 'title', label: 'Titre', required: true, minLength: 3, maxLength: 100 }, { key: 'classId', label: 'Classe', type: 'select', ref: 'classes', required: true }, { key: 'subjectId', label: 'Matière', type: 'select', ref: 'subjects', required: true }, { key: 'description', label: 'Consignes', type: 'textarea', maxLength: 3000 }, { key: 'dueDate', label: 'Date de remise (dans le futur)', type: 'datetime', required: true, min: (e) => (e.id ? undefined : 'today') }, { key: 'maxScore', label: 'Barème', type: 'number', min: 1, max: 100, step: 0.5 }]}
        actions={(row) => <button className="ghost" onClick={() => setOpen(row.id)}>Ouvrir</button>} />
      {open && <HomeworkDetail id={open} role={role} onClose={() => setOpen(null)} />}
    </>
  );
}

// ───────── Messagerie ─────────
function Compose({ draft, onClose }) {
  const [recips, setRecips] = useState([]);
  const [f, setF] = useState({ subject: '', body: '', recipientIds: [], studentId: '' });
  const [err, setErr] = useState('');
  useEffect(() => { api('GET', '/api/messages/recipients').then(setRecips); }, []);
  useEffect(() => {
    if (draft) api('GET', `/api/messages/${draft.id}`).then((m) => setF({ subject: m.subject, body: m.body, studentId: m.studentId || '', recipientIds: m.recipients.map((r) => r.id) }));
  }, [draft]);
  const students = [...new Map(recips.filter((r) => f.recipientIds.includes(r.id)).flatMap((r) => r.students || []).map((s) => [s.id, s])).values()];
  const toggle = (id) => setF({ ...f, recipientIds: f.recipientIds.includes(id) ? f.recipientIds.filter((x) => x !== id) : [...f.recipientIds, id] });
  const submit = async (send) => {
    setErr('');
    try {
      const body = { ...f, studentId: f.studentId || null, send };
      draft ? await api('PUT', `/api/messages/${draft.id}`, body) : await api('POST', '/api/messages', body);
      onClose(true);
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={draft ? 'Modifier le brouillon' : 'Nouveau message'} onClose={() => onClose(false)} wide>
      <div className="form">
        <label><span>Destinataires</span>
          <div className="checks">{recips.map((r) => <label key={r.id} className="check"><input type="checkbox" checked={f.recipientIds.includes(r.id)} onChange={() => toggle(r.id)} /> {r.name} <small className="muted">{ROLE_FR[r.role]}{r.students ? ` · ${r.students.map((s) => s.name).join(', ')}` : ''}</small></label>)}</div>
        </label>
        {students.length > 0 && (
          <label><span>Concernant l'élève</span><select value={f.studentId} onChange={(e) => setF({ ...f, studentId: e.target.value })}><option value="">—</option>{students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        )}
        <label><span>Objet</span><input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>
        <label><span>Message</span><textarea rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
        <p className="muted">Un message envoyé ne peut plus être modifié ni supprimé.</p>
        <Err error={err} />
        <div className="form-actions"><button className="ghost" onClick={() => submit(false)}>Enregistrer le brouillon</button><button onClick={() => submit(true)}>Envoyer</button></div>
      </div>
    </Modal>
  );
}

export function Messages({ userId }) {
  const [box, setBox] = useState('inbox');
  const [list, setList] = useState([]);
  const [compose, setCompose] = useState(null);
  const [view, setView] = useState(null);
  const [thread, setThread] = useState(null);
  const load = useCallback(() => api('GET', `/api/messages/box/${box}`).then(setList), [box]);
  useEffect(() => { load(); }, [load]);
  const open = async (m) => {
    if (box === 'drafts') return setCompose(m);
    setThread(null); setView(await api('GET', `/api/messages/${m.id}`)); load();
  };
  return (
    <div>
      <div className="page-head"><h2>Messagerie</h2><button onClick={() => setCompose({})}>+ Nouveau message</button></div>
      <div className="tabs">{[['inbox', 'Réception'], ['sent', 'Envoyés'], ['drafts', 'Brouillons']].map(([k, l]) => <button key={k} className={box === k ? 'active' : ''} onClick={() => setBox(k)}>{l}</button>)}</div>
      <div className="table-wrap"><table>
        <thead><tr><th>Objet</th><th>{box === 'inbox' ? 'De' : 'À'}</th><th>Date</th></tr></thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.id} className={'click' + (box === 'inbox' && !m.readAt ? ' unread' : '')} onClick={() => open(m)}>
              <td>{m.subject || '(sans objet)'}</td><td>{box === 'inbox' ? m.senderName : m.recipients || '—'}</td><td>{fmtDateTime(m.sentAt || m.createdAt)}</td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={3} className="muted center">Aucun message</td></tr>}
        </tbody>
      </table></div>
      {compose && <Compose draft={compose.id ? compose : null} onClose={(changed) => { setCompose(null); if (changed) load(); }} />}
      {view && (
        <Modal title={view.subject} onClose={() => setView(null)} wide>
          <p className="muted">De {view.senderName} · {fmtDateTime(view.sentAt)} · À {view.recipients.map((r) => r.name).join(', ')}</p>
          <pre className="body">{view.body}</pre>
          <div className="form-actions">
            {view.studentId && <button className="ghost" onClick={async () => setThread(await api('GET', `/api/messages/thread/${view.studentId}`))}>Historique du fil</button>}
            {view.senderId !== userId && <button className="ghost danger" onClick={async () => { await api('POST', `/api/messages/${view.id}/hide`); setView(null); load(); }}>Masquer de ma boîte</button>}
          </div>
          {thread && <div className="thread">{thread.map((t) => <div key={t.id} className="bubble"><b>{t.senderName}</b> <small className="muted">{fmtDateTime(t.sentAt)}</small><div><b>{t.subject}</b></div><pre className="body">{t.body}</pre></div>)}</div>}
        </Modal>
      )}
    </div>
  );
}

// ───────── Annonces (immuables) ─────────
export function Announcements({ role, compact }) {
  const [list, setList] = useState([]);
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const load = () => api('GET', '/api/announcements').then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  const publish = async (e) => {
    e.preventDefault(); setErr('');
    try { await api('POST', '/api/announcements', f); setF(null); load(); } catch (x) { setErr(x.message); }
  };
  return (
    <div>
      {!compact && <div className="page-head"><h2>Annonces</h2>{role === 'ADMIN' && <button onClick={() => setF({ audience: 'ALL' })}>+ Publier</button>}</div>}
      {list.slice(0, compact ? 3 : 100).map((a) => (
        <div className="announce" key={a.id}><b>{a.title}</b> <small className="muted">{fmtDateTime(a.createdAt)} · {a.authorName}</small><p>{a.body}</p></div>
      ))}
      {!list.length && <p className="muted">Aucune annonce</p>}
      {f && (
        <Modal title="Publier une annonce" onClose={() => setF(null)}>
          <form className="form" onSubmit={publish}>
            <label><span>Titre</span><input required onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
            <label><span>Audience</span><select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}><option value="ALL">Tous</option><option value="PARENT">Parents</option><option value="TEACHER">Enseignants</option><option value="STUDENT">Élèves</option></select></label>
            <label><span>Texte</span><textarea rows={5} required onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
            <p className="muted">Une annonce publiée ne peut être ni modifiée ni supprimée : publiez une annonce corrective en cas d'erreur.</p>
            <Err error={err} />
            <div className="form-actions"><button className="ghost" type="button" onClick={() => setF(null)}>Annuler</button><button>Publier</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ───────── Journal d'audit ─────────
export function Audit() {
  const [entity, setEntity] = useState('');
  const [rows, setRows] = useState([]);
  useEffect(() => { api('GET', `/api/audit${entity ? `?entity=${encodeURIComponent(entity)}` : ''}`).then(setRows); }, [entity]);
  return (
    <div>
      <div className="page-head"><h2>Journal d'audit</h2><input placeholder="Filtrer par entité (Classe, Élève, Message…)" value={entity} onChange={(e) => setEntity(e.target.value)} /></div>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Utilisateur</th><th>Entité</th><th>Action</th><th>Détail</th></tr></thead>
        <tbody>{rows.map((a) => <tr key={a.id}><td>{fmtDateTime(a.createdAt)}</td><td>{a.userName || '—'}</td><td>{a.entity}</td><td>{a.action}</td><td><small className="muted">{a.after ? JSON.stringify(a.after).slice(0, 90) : ''}</small></td></tr>)}</tbody>
      </table></div>
    </div>
  );
}

export * from './pages2';
