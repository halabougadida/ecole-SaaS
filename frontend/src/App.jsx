import { useEffect, useState } from 'react';
import { api, setToken, hasToken, openFile } from './api';
import { Modal, Err, fmtDateTime } from './components';
import * as P from './pages';
import { BI } from './bi';

// Navigation par rôle : groupes [titre, [[route, icône, libellé, composant]]]
const home = ['', '🏠', 'Accueil', (c) => <P.Dashboard {...c} />];
const cal = ['calendar', '📅', 'Calendrier', (c) => <P.Calendar {...c} />];
const tt = ['timetable', '🗓️', 'Emploi du temps', (c) => <P.Timetable {...c} />];
const msgs = ['messages', '✉️', 'Messages', (c) => <P.Messages {...c} />];
const ann = ['announcements', '📣', 'Annonces', (c) => <P.Announcements {...c} />];
const bi = ['bi', '🧭', 'Pilotage & décision', () => <BI />];
const NAV = {
  SUPER_ADMIN: [
    ['Propriétaire', [['', '📊', 'Tableau de bord', () => <P.PlatformHome />], ['schools', '🏫', 'Écoles', () => <P.PlatformSchools />], ['plans', '💳', 'Plans & tarifs', () => <P.Plans />]]],
    ['Communication', [['broadcast', '📢', 'Diffusion', () => <P.Broadcast />]]],
    ['Sécurité', [['logs', '🛡️', 'Journal plateforme', () => <P.PlatformLogs />]]],
  ],
  ADMIN: [
    ['Pilotage', [home, bi, ['overview', '📈', 'Rapports', () => <P.Overview />], cal]],
    ['Scolarité', [['students', '🎒', 'Élèves', (c) => <P.Students {...c} />], ['classes', '🏷️', 'Classes', (c) => <P.Classes {...c} />], ['subjects', '📐', 'Matières', () => <P.Subjects />], ['rooms', '🚪', 'Salles', () => <P.Rooms />], tt]],
    ['Personnel', [['teachers', '🧑‍🏫', 'Enseignants', () => <P.Teachers />], ['assignments', '🔗', 'Affectations', () => <P.Assignments />], ['users', '👥', 'Utilisateurs', () => <P.Users />]]],
    ['Pédagogie', [['evaluations', '📝', 'Évaluations', () => <P.Evaluations />], ['reports', '⭐', 'Bulletins', () => <P.Reports />], ['absences', '🙋', 'Absences', (c) => <P.Absences {...c} />], ['homework', '📚', 'Devoirs', (c) => <P.Homework {...c} />]]],
    ['Finances', [['fees', '🏷️', 'Tarifs', (c) => <P.FeeItems {...c} />], ['payments', '💰', 'Paiements', (c) => <P.Payments {...c} />]]],
    ['Communication', [msgs, ann]],
    ['Administration', [['documents', '🖨️', 'Documents & exports', () => <P.Documents />], ['settings', '⚙️', 'Paramètres', () => <P.Settings />], ['audit', '🛡️', "Journal d'audit", () => <P.Audit />]]],
  ],
  DIRECTOR: [
    ['Pilotage', [home, bi, ['overview', '📈', 'Rapports', () => <P.Overview />], cal]],
    ['Établissement', [['students', '🎒', 'Élèves', (c) => <P.Students {...c} />], ['classes', '🏷️', 'Classes', (c) => <P.Classes {...c} />], ['teachers', '🧑‍🏫', 'Enseignants', () => <P.Teachers />], tt]],
    ['Communication', [msgs, ann]],
  ],
  ACCOUNTANT: [
    ['Pilotage', [home, ['overview', '📈', 'Rapports', () => <P.Overview />], cal]],
    ['Gestion', [['students', '🎒', 'Élèves', (c) => <P.Students {...c} />], ['payments', '💰', 'Paiements', (c) => <P.Payments {...c} />], ['fees', '🏷️', 'Tarifs', (c) => <P.FeeItems {...c} />], ['documents', '🖨️', 'Exports', () => <P.Documents />]]],
    ['Communication', [msgs, ann]],
  ],
  TEACHER: [
    ['Mon espace', [home, tt, cal]],
    ['Mes classes', [['classes', '🏷️', 'Mes classes', (c) => <P.Classes {...c} />], ['students', '🎒', 'Mes élèves', (c) => <P.Students {...c} />], ['absences', '🙋', 'Absences', (c) => <P.Absences {...c} />]]],
    ['Pédagogie', [['evaluations', '📝', 'Évaluations', () => <P.Evaluations />], ['reports', '⭐', 'Bulletins', () => <P.Reports />], ['homework', '📚', 'Devoirs', (c) => <P.Homework {...c} />]]],
    ['Communication', [msgs, ann]],
  ],
  PARENT: [
    ['Ma famille', [home, ['students', '🎒', 'Mes enfants', (c) => <P.Students {...c} />], tt, cal]],
    ['Suivi', [['reports', '⭐', 'Notes & bulletins', () => <P.Reports />], ['homework', '📚', 'Devoirs', (c) => <P.Homework {...c} />], ['absences', '🙋', 'Absences', (c) => <P.Absences {...c} />], ['payments', '💰', 'Paiements', (c) => <P.Payments {...c} />]]],
    ['Communication', [msgs, ann]],
  ],
  STUDENT: [
    ['Mon espace', [home, tt, cal]],
    ['Travail', [['homework', '📚', 'Devoirs', (c) => <P.Homework {...c} />], ['reports', '⭐', 'Mes notes', () => <P.Reports />]]],
    ['Communication', [msgs, ann]],
  ],
};

// Logo « autocollant » : lettres multicolores, légèrement penchées
const LOGO_COLORS = ['#7b3fe4', '#d10f83', '#1769c2', '#e07b00', '#1f9d4d'];
const TILT = [-3, 2, -2, 3, -1, 2];
export function Wordmark({ text, big }) {
  let i = 0;
  return (
    <span className={'wordmark' + (big ? ' big' : '')} aria-label={text}>
      {[...text].map((ch, k) => (ch === ' '
        ? <span key={k} className="sp">{'\u00a0'}</span>
        : <span key={k} aria-hidden style={{ color: LOGO_COLORS[i++ % LOGO_COLORS.length], transform: `rotate(${TILT[k % TILT.length]}deg)` }}>{ch}</span>))}
    </span>
  );
}

function Login({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [owner, setOwner] = useState(false); // espace propriétaire de la plateforme
  const [f, setF] = useState({ school: location.hostname.split('.').length > 2 ? location.hostname.split('.')[0] : '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try {
      const r = mode === 'login'
        ? await api('POST', '/api/auth/login', { school: owner ? '' : f.school, email: f.email, password: f.password })
        : await api('POST', '/api/auth/register-school', { schoolName: f.schoolName, slug: f.school, adminName: f.adminName, email: f.email, password: f.password });
      setToken(r.token); onLogin();
    } catch (x) { setErr(x.message); }
  };
  return (
    <div className="login">
      <div className="deco d1" aria-hidden>☀️</div><div className="deco d2" aria-hidden>⭐</div><div className="deco d3" aria-hidden>✏️</div><div className="deco d4" aria-hidden>📚</div>
      <Wordmark text="École SaaS" big />
      <p className="tagline">La gestion de votre école, simple et joyeuse</p>
      <form className="login-box" onSubmit={submit}>
        {!owner && <div className="tabs"><button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Connexion</button><button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Créer mon école</button></div>}
        {owner && <h3 className="owner-title">🔑 Espace propriétaire de la plateforme</h3>}
        {!owner && mode === 'register' && <label><span>Nom de l'école</span><input required onChange={set('schoolName')} /></label>}
        {!owner && <label><span>Identifiant de l'école</span><input value={f.school || ''} required pattern="[a-z0-9\-]{3,40}" title="3 à 40 caractères : lettres minuscules, chiffres, tirets" placeholder="à saisir, ex. : demo" onChange={(e) => setF({ ...f, school: e.target.value.toLowerCase() })} /></label>}
        {!owner && mode === 'register' && <label><span>Nom de l'administrateur</span><input required onChange={set('adminName')} /></label>}
        <label><span>Email</span><input type="email" required onChange={set('email')} /></label>
        <label><span>Mot de passe</span><input type="password" required minLength={mode === 'register' ? 8 : 1} onChange={set('password')} /></label>
        <Err error={err} />
        <button className="big-btn">{mode === 'login' || owner ? 'Se connecter' : "Créer (30 jours d'essai)"}</button>
        <button type="button" className="linklike" onClick={() => { setOwner(!owner); setMode('login'); setErr(''); }}>{owner ? '← Retour à la connexion des écoles' : 'Espace propriétaire de la plateforme →'}</button>
      </form>
    </div>
  );
}

function Bell() {
  const [n, setN] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const load = () => api('GET', '/api/notifications').then(setN).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, []);
  return (
    <>
      <button className="ghost bell" onClick={() => { setOpen(true); load(); }}>🔔{n.unread > 0 && <span className="dot">{n.unread}</span>}</button>
      {open && (
        <Modal title="Notifications" onClose={() => { setOpen(false); api('POST', '/api/notifications/read-all').then(load); }}>
          {n.items.map((x) => <div key={x.id} className={'notif' + (x.readAt ? '' : ' unread')}><b>{x.title}</b><div>{x.body.slice(0, 160)}</div><small className="muted">{fmtDateTime(x.createdAt)}</small></div>)}
          {!n.items.length && <p className="muted">Aucune notification</p>}
        </Modal>
      )}
    </>
  );
}

export default function App() {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(!hasToken());
  const [route, setRoute] = useState(location.hash.replace(/^#\//, ''));

  const loadMe = () => api('GET', '/api/auth/me').then(setMe).catch(() => setToken(null)).finally(() => setReady(true));
  useEffect(() => { if (hasToken()) loadMe(); }, []);
  useEffect(() => {
    const h = () => setRoute(location.hash.replace(/^#\//, ''));
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);

  // Lien de reçu reçu par message : #/receipt/<id>
  useEffect(() => {
    const m = route.match(/^receipt\/(.+)$/);
    if (m && me) { openFile(`/api/payments/${m[1]}/receipt`); location.hash = '#/payments'; }
  }, [route, me]);

  if (!ready) return null;
  if (!me) return <Login onLogin={loadMe} />;

  const groups = NAV[me.user.role];
  const flat = groups.flatMap(([, list]) => list);
  const current = flat.find(([r]) => r === route) || flat[0];
  const ctx = { role: me.user.role, school: me.school, userId: me.user.id };

  return (
    <div className="shell">
      <aside className="side">
        <a href="#/" className="brand"><Wordmark text={me.school?.name || 'Plateforme'} /></a>
        <nav className="sidenav" aria-label="Menu principal">
          {groups.map(([title, list]) => (
            <div key={title} className="navgroup">
              <h5>{title}</h5>
              {list.map(([r, icon, label]) => (
                <a key={r} href={`#/${r}`} className={current[0] === r ? 'active' : ''} aria-current={current[0] === r ? 'page' : undefined}><span className="ico" aria-hidden>{icon}</span>{label}</a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="maincol">
        <header className="topbar">
          <span className="crumb">{me.school ? `Année scolaire ${me.school.currentYear}` : 'Administration de la plateforme'}</span>
          <span className="grow" />
          <div className="userbox">
            {me.school && <Bell />}
            <span className="who">{me.user.name}</span>
            <button className="ghost" onClick={() => { setToken(null); setMe(null); }}>Quitter</button>
          </div>
        </header>
        <div className="frame"><main key={current[0]}>{current[3](ctx)}</main></div>
      </div>
    </div>
  );
}
