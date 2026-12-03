// Business Intelligence & aide à la décision (directeur + administrateur) — graphiques en SVG/CSS, sans bibliothèque externe
import { useEffect, useState } from 'react';
import { api } from './api';
import { Err } from './components';

const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d }));
const COLORS = ['#1769c2', '#d10f83', '#1b8a3f', '#e07b00', '#6a35cc'];

function useBi(name, qs = '') {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  useEffect(() => { setD(null); setErr(''); api('GET', `/api/bi/${name}${qs}`).then(setD).catch((e) => setErr(e.message)); }, [name, qs]);
  return [d, err];
}
const Kpi = ({ label, value, sub, tone }) => <div className={'kpi ' + (tone || '')}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
const Panel = ({ title, children, note }) => <section className="panel"><h3>{title}</h3>{children}{note && <p className="muted small">{note}</p>}</section>;
const Badge = ({ tone, children }) => <span className={'badge ' + (tone || '')}>{children}</span>;
const Table = ({ cols, rows, empty = 'Rien à signaler' }) => (
  rows.length ? <div className="tablewrap"><table><thead><tr>{cols.map((c) => <th key={c[0]}>{c[0]}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c[0]}>{c[1](r)}</td>)}</tr>)}</tbody></table></div> : <p className="muted">{empty}</p>
);

// Barres horizontales : data = [{label, value, note?, tone?}]
function HBars({ data, max, unit = '', tone }) {
  const m = max ?? Math.max(1, ...data.map((d) => d.value || 0));
  return <div className="hbars">{data.map((d) => (
    <div key={d.label} className="hb"><span className="hl">{d.label}</span>
      <span className="bar"><i className={d.tone || tone || ''} style={{ width: `${Math.min(100, ((d.value || 0) / m) * 100)}%` }} /></span>
      <span className="hv">{num(d.value, 1)}{unit}</span></div>))}</div>;
}
// Colonnes groupées / courbes : labels + series [{name, values}]
function Chart({ labels, series, kind = 'col', unit = '', height = 190 }) {
  const W = 560, H = height, pad = { l: 44, r: 10, t: 10, b: 26 };
  const all = series.flatMap((s) => s.values.filter((v) => v != null));
  const max = Math.max(1, ...all) * 1.1, iw = W - pad.l - pad.r, ih = H - pad.t - pad.b, n = labels.length;
  const x = (i) => pad.l + (iw / n) * (i + 0.5), y = (v) => pad.t + ih - (v / max) * ih, bw = Math.min(26, (iw / n) / (series.length + 0.6));
  return (
    <figure className="chart"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.name).join(', ')}>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={pad.l} x2={W - pad.r} y1={y(max * t)} y2={y(max * t)} stroke="#d6e3f3" /><text x={pad.l - 6} y={y(max * t) + 4} textAnchor="end" fontSize="10" fill="#5d6b86">{num(max * t, max < 10 ? 1 : 0)}</text></g>)}
      {labels.map((l, i) => <text key={l} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#5d6b86">{l}</text>)}
      {kind === 'col' && series.map((s, k) => s.values.map((v, i) => v != null && <rect key={k + '-' + i} x={x(i) - (series.length * bw) / 2 + k * bw} y={y(v)} width={bw - 2} height={Math.max(0, pad.t + ih - y(v))} rx="3" fill={COLORS[k % 5]}><title>{`${s.name} · ${labels[i]} : ${num(v, 1)}${unit}`}</title></rect>))}
      {kind === 'line' && series.map((s, k) => {
        const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)]));
        return <g key={k}><polyline fill="none" stroke={COLORS[k % 5]} strokeWidth="3" points={pts.filter(Boolean).map((p) => p.join(',')).join(' ')} />
          {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r="4" fill={COLORS[k % 5]}><title>{`${s.name} · ${labels[i]} : ${num(s.values[i], 1)}${unit}`}</title></circle>)}</g>;
      })}
    </svg>
      {series.length > 1 && <figcaption>{series.map((s, k) => <span key={s.name}><i style={{ background: COLORS[k % 5] }} />{s.name}</span>)}</figcaption>}</figure>
  );
}
const toneFor = (v, good, bad, inv) => (inv ? (v <= good ? 'ok' : v >= bad ? 'bad' : 'mid') : (v >= good ? 'ok' : v <= bad ? 'bad' : 'mid'));

// ───── 1. Vue générale ─────
function General() {
  const [d, e] = useBi('general'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  return <>
    <div className="kpis"><Kpi label="Élèves" value={d.totals.students} sub={`${d.totals.pending} pré-inscription(s)`} /><Kpi label="Enseignants" value={d.totals.teachers} /><Kpi label="Classes" value={d.totals.classes} />
      <Kpi label="Occupation" value={`${d.totals.occupancy} %`} sub={`${d.totals.students} / ${d.totals.capacity} places`} tone={toneFor(d.totals.occupancy, 70, 40)} /></div>
    <div className="cols2">
      <Panel title="Effectifs par classe (places occupées)"><HBars data={d.byClass.map((c) => ({ label: c.name, value: c.fillRate, tone: c.alert === 'FULL' ? 'bad' : c.alert === 'UNDER' ? 'mid' : '' }))} max={110} unit=" %" />
        <p className="muted small">Rouge : classe quasi pleine (≥ {d.thresholds.full * 100} %) · orange : sous-remplie (&lt; {d.thresholds.under * 100} %).</p></Panel>
      <Panel title="Évolution des inscriptions"><Chart labels={d.evolution.map((y) => y.year.slice(2, 4) + '-' + y.year.slice(7))} series={[{ name: 'Élèves', values: d.evolution.map((y) => y.students) }, { name: 'Nouveaux', values: d.evolution.map((y) => y.newcomers) }]} /></Panel>
    </div>
    <Panel title="Répartition par niveau"><Table cols={[['Niveau', (r) => r.level], ['Classes', (r) => r.classes], ['Élèves', (r) => r.students], ['Capacité', (r) => r.capacity], ['Remplissage', (r) => `${r.fillRate} %`]]} rows={d.byLevel} /></Panel>
    <Panel title="Alertes de capacité">{d.alerts.length ? <ul className="alerts">{d.alerts.map((a) => <li key={a.cls}><Badge tone={a.type === 'FULL' ? 'bad' : 'mid'}>{a.type === 'FULL' ? 'Surchargée' : 'Sous-remplie'}</Badge> <b>{a.cls}</b> — {a.students} élèves pour {a.capacity} places</li>)}</ul> : <p className="muted">Aucune alerte</p>}</Panel>
  </>;
}
// ───── 2. Finances ─────
function Finance() {
  const [d, e] = useBi('finance'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const forecastLabels = [...d.monthly.map((m) => m.month)];
  return <>
    <div className="kpis"><Kpi label="Frais attendus" value={num(d.expected)} /><Kpi label="Encaissé" value={num(d.collected)} tone="ok" /><Kpi label="Reste à payer" value={num(d.remaining)} />
      <Kpi label="Recouvrement (à date)" value={`${d.recoveryToDate} %`} sub={`global : ${d.recoveryRate} %`} tone={toneFor(d.recoveryToDate, 90, 75)} /><Kpi label="Familles en retard" value={d.lateCount} sub={`${num(d.lateTotal)} en retard`} tone={d.lateCount ? 'bad' : 'ok'} /></div>
    <div className="cols2">
      <Panel title="Recettes mensuelles"><Chart labels={forecastLabels} series={[{ name: 'Cette année', values: d.monthly.map((m) => m.current) }, { name: 'Année précédente', values: d.monthly.map((m) => m.previous) }]} /></Panel>
      <Panel title="Prévision des prochains mois" note={d.assumptions}><Chart kind="col" labels={d.forecast.map((f) => f.month)} series={[{ name: 'Recettes prévues', values: d.forecast.map((f) => f.amount) }]} /><p>Total projeté en fin d'année : <b>{num(d.projectedYearEnd)}</b></p></Panel>
    </div>
    <div className="cols2">
      <Panel title="Situation des familles"><HBars data={d.distribution.map((x) => ({ label: x.label, value: x.count, tone: x.label === 'À jour' ? '' : 'bad' }))} /></Panel>
      <Panel title="Recouvrement par classe"><HBars data={d.byClass.map((c) => ({ label: c.cls, value: c.rate, tone: c.rate < 55 ? 'bad' : '' }))} max={100} unit=" %" /></Panel>
    </div>
    <Panel title="Parents en retard de paiement"><Table cols={[['Élève', (r) => r.student], ['Classe', (r) => r.cls], ['Parent', (r) => r.parent], ['Téléphone', (r) => r.phone], ['Retard', (r) => num(r.late)], ['Solde total', (r) => num(r.balance)], ['Dernier paiement', (r) => (r.daysSincePayment == null ? 'aucun' : `il y a ${r.daysSincePayment} j`)]]} rows={d.late.slice(0, 25)} />
      {d.late.length > 25 && <p className="muted small">{d.late.length - 25} autre(s) famille(s) non affichée(s).</p>}</Panel>
  </>;
}
// ───── 3. Pédagogie ─────
function Pedagogy() {
  const [d, e] = useBi('pedagogy'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const T = ['T1', 'T2', 'T3'];
  return <>
    <div className="kpis"><Kpi label="Moyenne générale" value={`${d.overall} / 20`} tone={toneFor(d.overall, 12, 10)} /><Kpi label="Taux de réussite" value={`${d.passRate} %`} tone={toneFor(d.passRate, 80, 65)} sub={`seuil ${d.passMark}/20`} /><Kpi label="Taux d'échec" value={`${d.failRate} %`} tone={toneFor(d.failRate, 15, 30, true)} /><Kpi label="Élèves en difficulté" value={d.strugglingCount} tone={d.strugglingCount ? 'bad' : 'ok'} /></div>
    <div className="cols2">
      <Panel title="Moyenne par classe"><HBars data={d.byClass.map((c) => ({ label: c.cls, value: c.avg, tone: c.avg < 10.5 ? 'bad' : '' }))} max={20} unit="/20" /></Panel>
      <Panel title="Classement des matières"><HBars data={d.bySubject.map((s) => ({ label: `${s.rank}. ${s.name}`, value: s.avg }))} max={20} unit="/20" /></Panel>
    </div>
    <div className="cols2">
      <Panel title="Évolution entre les trimestres" note="T2 et T3 de l'année en cours apparaîtront au fil des évaluations."><Chart kind="line" labels={T} series={[{ name: 'Année en cours', values: d.terms.current }, { name: 'Année précédente', values: d.terms.previous }]} /></Panel>
      <Panel title="Moyenne par niveau"><Table cols={[['Niveau', (r) => r.level], ['Moyenne', (r) => r.avg], ['Réussite', (r) => `${r.passRate} %`], ['Élèves', (r) => r.students]]} rows={d.byLevel} /></Panel>
    </div>
    <Panel title="Élèves nécessitant un accompagnement" note="Moyenne &lt; seuil de réussite, avec tendance (écart entre les évaluations récentes et anciennes)."><Table cols={[['Élève', (r) => r.student], ['Classe', (r) => r.cls], ['Moyenne', (r) => <b>{r.average}</b>], ['Tendance', (r) => <span className={r.trend < 0 ? 'neg' : 'pos'}>{r.trend > 0 ? '+' : ''}{r.trend}</span>], ['Matière la plus faible', (r) => r.weakest ? `${r.weakest.subject} (${r.weakest.avg})` : '—'], ['Absences', (r) => r.absences], ['Soutien', (r) => (r.needsSupport ? <Badge tone="bad">À accompagner</Badge> : <Badge tone="mid">À surveiller</Badge>)]]} rows={d.struggling.slice(0, 30)} /></Panel>
  </>;
}
// ───── 4. Absences ─────
function Absences() {
  const [d, e] = useBi('absences'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  return <>
    <div className="kpis"><Kpi label="Absences" value={d.totalAbsences} sub={`sur ${d.schoolDays} jours de classe`} /><Kpi label="Justifiées" value={d.justified} tone="ok" /><Kpi label="Non justifiées" value={d.unjustified} tone={d.unjustified > d.justified ? 'bad' : 'mid'} /><Kpi label="Taux d'absentéisme" value={`${d.rate} %`} tone={toneFor(d.rate, 3, 6, true)} /><Kpi label="Absences répétitives" value={d.repeatCount} sub={`≥ ${d.repeatThreshold} absences`} tone={d.repeatCount ? 'bad' : 'ok'} /></div>
    <div className="cols2">
      <Panel title="Taux d'absentéisme par classe"><HBars data={d.byClass.map((c) => ({ label: c.cls, value: c.rate, tone: c.rate > 6 ? 'bad' : '' }))} unit=" %" /></Panel>
      <Panel title="Évolution mensuelle"><Chart labels={d.monthly.map((m) => m.month)} series={[{ name: 'Cette année', values: d.monthly.map((m) => m.current) }, { name: 'Année précédente', values: d.monthly.map((m) => m.previous) }]} /></Panel>
    </div>
    <Panel title="Absentéisme et résultats scolaires" note={d.note}><HBars data={d.relation.bands.map((b) => ({ label: `${b.label} absences (${b.students} él.)`, value: b.avg || 0, tone: b.avg && b.avg < 10 ? 'bad' : '' }))} max={20} unit="/20" /><p><b>Corrélation : {d.relation.correlation}</b> — {d.relation.reading}</p></Panel>
    <Panel title="Élèves aux absences répétitives"><Table cols={[['Élève', (r) => r.student], ['Classe', (r) => r.cls], ['Absences', (r) => r.absences], ['Non justifiées', (r) => r.unjustified], ['30 derniers jours', (r) => r.recent], ['Moyenne', (r) => r.average ?? '—']]} rows={d.repeat.slice(0, 25)} /></Panel>
  </>;
}
// ───── 5. Enseignants ─────
function Teachers() {
  const [d, e] = useBi('teachers'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const st = { OVER: ['bad', 'Surcharge'], UNDER: ['mid', 'Sous-charge'], OK: ['ok', 'Normal'] };
  return <>
    <div className="kpis"><Kpi label="Heures / semaine" value={num(d.totalHours)} sub={`moyenne ${d.averageHours} h`} /><Kpi label="En surcharge" value={d.over} sub={`> ${d.thresholds.overload} h`} tone={d.over ? 'bad' : 'ok'} /><Kpi label="En sous-charge" value={d.under} sub={`< ${d.thresholds.underload} h`} tone={d.under ? 'mid' : 'ok'} /><Kpi label="Absences enseignants" value={d.absences.total} sub={`${d.absences.replaced} remplacée(s) · ${d.absences.replacementRate} %`} tone={d.absences.unreplaced ? 'bad' : 'ok'} /></div>
    <div className="cols2">
      <Panel title="Charge horaire hebdomadaire"><HBars data={d.teachers.map((t) => ({ label: t.name, value: t.hours, tone: t.status === 'OVER' ? 'bad' : t.status === 'UNDER' ? 'mid' : '' }))} max={Math.max(25, d.thresholds.overload + 5)} unit=" h" /></Panel>
      <Panel title="Répartition des heures par matière"><HBars data={d.hoursBySubject.map((s) => ({ label: s.subject, value: s.hours }))} unit=" h" /></Panel>
    </div>
    <Panel title="Enseignants par matière et par niveau"><Table cols={[['Matière', (r) => r.subject], ...['CP', 'CE1', 'CE2', 'CM1', 'CM2'].map((lv) => [lv, (r) => r.levels[lv] ?? '—'])]} rows={d.subjectLevel} /></Panel>
    <Panel title="Détail par enseignant"><Table cols={[['Enseignant', (r) => r.name], ['Matières', (r) => r.subjects.join(', ') || '—'], ['Classes', (r) => r.classes], ['Heures', (r) => r.hours], ['Charge', (r) => <Badge tone={st[r.status][0]}>{st[r.status][1]}</Badge>], ['Absences', (r) => r.absences], ['Remplacées', (r) => r.replaced]]} rows={d.teachers} /></Panel>
  </>;
}
// ───── 6. Inscriptions & fidélisation ─────
function Enrolment() {
  const [d, e] = useBi('enrolment'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const c = d.current, L = d.years.map((y) => y.year.slice(2, 4) + '-' + y.year.slice(7));
  return <>
    <div className="kpis"><Kpi label="Nouvelles inscriptions" value={c.newcomers} /><Kpi label="Réinscriptions" value={c.reenrolled} /><Kpi label="Taux de renouvellement" value={c.retention == null ? '—' : `${c.retention} %`} tone={c.retention == null ? '' : toneFor(c.retention, 92, 85)} /><Kpi label="Départs / abandons" value={c.departures} tone={c.departures > 5 ? 'bad' : 'mid'} /><Kpi label="Sorties fin de cycle" value={c.graduates} /></div>
    <div className="cols2">
      <Panel title="Effectifs par année scolaire"><Chart labels={L} series={[{ name: 'Élèves', values: d.years.map((y) => y.students) }, { name: 'Nouveaux', values: d.years.map((y) => y.newcomers) }, { name: 'Réinscrits', values: d.years.map((y) => y.reenrolled) }]} /></Panel>
      <Panel title="Départs et fin de cycle"><Chart labels={L} series={[{ name: 'Départs', values: d.years.map((y) => y.departures) }, { name: 'Fin de cycle', values: d.years.map((y) => y.graduates) }]} /></Panel>
    </div>
    <div className="cols2">
      <Panel title="Origine géographique des élèves"><HBars data={d.byCity.map((x) => ({ label: x.name || 'Non renseignée', value: x.students }))} /></Panel>
      <Panel title="Motifs de départ"><HBars data={d.reasons.map((x) => ({ label: x.name, value: x.count, tone: 'bad' }))} /></Panel>
    </div>
  </>;
}
// ───── 7. Communication ─────
function Communication() {
  const [d, e] = useBi('communication'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const r = d.requests;
  return <>
    <div className="kpis"><Kpi label="Messages envoyés aux parents" value={d.sent} sub={`${d.deliveries} distributions`} /><Kpi label="Taux de lecture" value={`${d.readRate} %`} tone={toneFor(d.readRate, 75, 55)} /><Kpi label="Parents ne lisant pas" value={d.neverReading} sub={`${d.neverReadingRate} % des ${d.parents} parents`} tone={d.neverReadingRate > 15 ? 'bad' : 'mid'} /><Kpi label="Sans connexion récente" value={d.inactiveLogin} sub="plus de 30 jours" /><Kpi label="Demandes / réclamations" value={r.total} sub={`${r.complaints} réclamation(s) · réponse moy. ${r.avgResponseDays ?? '—'} j`} tone={r.open ? 'bad' : 'ok'} /></div>
    <div className="cols2"><Panel title="Messages et taux de lecture par mois"><Chart labels={d.monthly.map((m) => m.month.slice(5))} series={[{ name: 'Messages envoyés', values: d.monthly.map((m) => m.sent) }, { name: 'Taux de lecture (%)', values: d.monthly.map((m) => m.readRate) }]} /></Panel>
      <Panel title="Demandes en attente de réponse"><Table cols={[['Parent', (x) => x.parent], ['Objet', (x) => x.subject], ['Type', (x) => <Badge tone={x.category === 'COMPLAINT' ? 'bad' : 'mid'}>{x.category === 'COMPLAINT' ? 'Réclamation' : 'Demande'}</Badge>], ['Depuis', (x) => `${x.days} j`]]} rows={r.pending} empty="Toutes les demandes ont reçu une réponse" /></Panel></div>
    <Panel title="Situations nécessitant un renforcement du suivi parental" note="Parent qui lit peu ses messages et dont l'enfant présente une difficulté (résultats, absences ou impayé)."><Table cols={[['Élève', (x) => x.student], ['Classe', (x) => x.cls], ['Parent', (x) => x.parent], ['Téléphone', (x) => x.phone], ['Lecture', (x) => `${x.readRate} %`], ['Raisons', (x) => x.reasons.join(' · ')]]} rows={d.reinforce.slice(0, 25)} /></Panel>
  </>;
}
// ───── 8. Emplois du temps & ressources ─────
function Resources() {
  const [d, e] = useBi('resources'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  return <>
    <div className="kpis"><Kpi label="Heures planifiées / semaine" value={num(d.totalHours)} /><Kpi label="Conflits d'horaires" value={d.conflicts.count} tone={d.conflicts.count ? 'bad' : 'ok'} sub="enseignant, classe ou salle" /><Kpi label="Salles sous-utilisées" value={d.underused.length} sub={d.underused.join(', ')} tone={d.underused.length ? 'mid' : 'ok'} /><Kpi label="Équilibre des jours" value={`${d.balance.dayImbalance} %`} sub={d.balance.reading} /></div>
    <div className="cols2">
      <Panel title="Taux d'occupation des salles" note={`Base : ${d.weeklyCapacityH} h de cours possibles par semaine.`}><HBars data={d.rooms.map((r) => ({ label: r.room, value: r.rate, tone: r.status === 'UNDER' ? 'mid' : r.status === 'SATURATED' ? 'bad' : '' }))} max={100} unit=" %" /></Panel>
      <Panel title="Heures de cours par jour"><Chart labels={d.perDay.map((x) => x.day)} series={[{ name: 'Heures', values: d.perDay.map((x) => x.hours) }]} /></Panel>
    </div>
    <Panel title="Heures par classe"><HBars data={d.perClass.map((x) => ({ label: x.cls, value: x.hours }))} unit=" h" /></Panel>
    {d.conflicts.count > 0 && <Panel title="Conflits détectés"><ul className="alerts">{d.conflicts.list.map((c, i) => <li key={i}>{typeof c === 'string' ? c : JSON.stringify(c)}</li>)}</ul></Panel>}
  </>;
}
// ───── 9. Détection des risques ─────
function Risks() {
  const [d, e] = useBi('risks'); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const s = d.summary, tg = { ECHEC: 'Échec', ABANDON: 'Abandon', IMPAYE: 'Impayé', DOUBLE: 'Absences + baisse', ABSENCES_BAISSE: 'Absences + baisse' };
  return <>
    <div className="kpis"><Kpi label="Risque élevé" value={s.high} tone={s.high ? 'bad' : 'ok'} /><Kpi label="Risque moyen" value={s.medium} tone="mid" /><Kpi label="Risque d'échec" value={s.failure} /><Kpi label="Risque d'abandon" value={s.dropout} /><Kpi label="Absences + baisse" value={s.absencesAndDecline} /><Kpi label="Risque d'impayé" value={s.unpaid} /></div>
    <Panel title="Alertes d'intervention précoce" note={d.method}><Table cols={[['Niveau', (a) => <Badge tone={a.level === 'HIGH' ? 'bad' : a.level === 'MEDIUM' ? 'mid' : ''}>{a.level === 'HIGH' ? 'Élevé' : a.level === 'MEDIUM' ? 'Moyen' : 'Faible'} · {a.score}</Badge>], ['Élève', (a) => <b>{a.student}</b>], ['Classe', (a) => a.cls], ['Risques', (a) => a.tags.map((t) => <Badge key={t} tone="bad">{tg[t] || t}</Badge>)], ['Constats', (a) => a.why.join(' · ')], ['Action conseillée', (a) => a.action], ['Parent', (a) => `${a.parent || '—'} ${a.phone || ''}`]]} rows={d.alerts.filter((a) => a.level !== 'LOW').slice(0, 40)} /></Panel>
  </>;
}
// ───── 10. Stratégie & prévisions ─────
function Strategy() {
  const [p, setP] = useState({ newAdj: 0, retAdj: 0, salary: 900, fixedCost: 120 });
  const qs = '?' + new URLSearchParams(p).toString();
  const [d, e] = useBi('strategy', qs); if (e) return <Err>{e}</Err>; if (!d) return <p>Chargement…</p>;
  const sc = [...d.scenarios, { name: 'Personnalisé', ...d.custom }];
  const set = (k) => (ev) => setP({ ...p, [k]: ev.target.value });
  const tone = { HIGH: 'bad', WARN: 'mid', INFO: '' };
  return <>
    <div className="kpis"><Kpi label={`Élèves prévus ${d.nextYear}`} value={d.scenarios[1].students} sub={`actuel : ${d.baseline.currentStudents}`} /><Kpi label="Taux de rétention" value={`${d.baseline.retention} %`} /><Kpi label="Nouvelles inscriptions / an" value={d.baseline.newcomers} /><Kpi label="Classes à prévoir" value={d.scenarios[1].classes} sub={`${d.scenarios[1].classesDelta >= 0 ? '+' : ''}${d.scenarios[1].classesDelta} vs aujourd'hui`} /></div>
    <Panel title="Simulation de scénarios d'effectifs">
      <Table cols={[['Scénario', (s) => <b>{s.name}</b>], ['Élèves', (s) => s.students], ['Classes', (s) => `${s.classes} (${s.classesDelta >= 0 ? '+' : ''}${s.classesDelta})`], ['Enseignants', (s) => `${s.teachers} (${s.teachersDelta >= 0 ? '+' : ''}${s.teachersDelta})`], ['Salles', (s) => `${s.rooms} (${s.roomsDelta >= 0 ? '+' : ''}${s.roomsDelta})`], ['Recettes', (s) => num(s.revenue)], ['Dépenses', (s) => num(s.expenses)], ['Marge', (s) => <span className={s.margin < 0 ? 'neg' : 'pos'}>{num(s.margin)}</span>]]} rows={sc} />
      <div className="simu"><label>Nouvelles inscriptions (%)<input type="number" value={p.newAdj} onChange={set('newAdj')} /></label><label>Rétention (± points)<input type="number" value={p.retAdj} onChange={set('retAdj')} /></label><label>Salaire mensuel moyen<input type="number" value={p.salary} onChange={set('salary')} /></label><label>Coût annuel par élève<input type="number" value={p.fixedCost} onChange={set('fixedCost')} /></label></div>
      <p className="muted small">{d.assumptions.note}</p></Panel>
    <div className="cols2">
      <Panel title="Comparaison entre années scolaires"><Table cols={[['Année', (y) => y.year], ['Moyenne', (y) => y.avg ?? '—'], ['Absences / élève', (y) => y.absencesPerStudent ?? '—'], ['Recouvrement', (y) => (y.recovery == null ? '—' : `${y.recovery} %`)], ['', (y) => (y.partial ? <small className="muted">en cours</small> : '')]]} rows={d.comparison} /></Panel>
      <Panel title="Historique des effectifs"><Chart kind="line" labels={d.history.map((y) => y.year.slice(2, 4) + '-' + y.year.slice(7))} series={[{ name: 'Élèves', values: d.history.map((y) => y.students) }]} /></Panel>
    </div>
    <Panel title="Recommandations automatiques"><ul className="alerts">{d.recommendations.map((r, i) => <li key={i}><Badge tone={tone[r.severity]}>{r.area}</Badge> {r.text}</li>)}</ul></Panel>
  </>;
}

const TABS = [['general', '🏫 Vue générale', General], ['finance', '💰 Finances', Finance], ['pedagogy', '🎓 Pédagogie', Pedagogy], ['absences', '🙋 Absences', Absences], ['teachers', '🧑‍🏫 Enseignants', Teachers], ['enrolment', '📥 Inscriptions', Enrolment], ['communication', '✉️ Communication', Communication], ['resources', '🗓️ Ressources', Resources], ['risks', '🚨 Risques', Risks], ['strategy', '🧭 Stratégie', Strategy]];

export function BI() {
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('bi-tab') || 'general'; } catch { return 'general'; } });
  const pick = (t) => { setTab(t); try { sessionStorage.setItem('bi-tab', t); } catch { /* ignoré */ } };
  const View = (TABS.find((t) => t[0] === tab) || TABS[0])[2];
  return (
    <div className="bi">
      <div className="page-head"><h2>Pilotage & aide à la décision</h2></div>
      <div className="bi-tabs" role="tablist">{TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : 'ghost'} onClick={() => pick(k)}>{label}</button>)}</div>
      <View key={tab} />
    </div>
  );
}
