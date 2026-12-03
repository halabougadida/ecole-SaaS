import { useEffect, useState, useCallback } from 'react';
import { api } from './api';

export const fullName = (s) => (s ? `${s.firstName} ${s.lastName}` : '—');
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : '—');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const toLocalInput = (d) => (d ? new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

// Références : endpoint + libellé pour afficher des noms à la place des identifiants
export const REFS = {
  classes: { url: '/api/classes', label: (c) => `${c.level} ${c.section}` },
  subjects: { url: '/api/subjects', label: (s) => s.name },
  rooms: { url: '/api/rooms', label: (r) => r.name },
  teachers: { url: '/api/users?role=TEACHER', label: (u) => u.name },
  parents: { url: '/api/users?role=PARENT', label: (u) => u.name },
  studentUsers: { url: '/api/users?role=STUDENT', label: (u) => u.name },
  students: { url: '/api/students', label: fullName },
  evaluations: { url: '/api/evaluations', label: (e) => e.title },
  plans: { url: '/api/platform/plans', label: (p) => p.name },
};

export function useList(url) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let alive = true;
    api('GET', url).then((r) => alive && setRows(Array.isArray(r) ? r : [])).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [url]);
  return rows;
}

export function useRefs(...keys) {
  const out = {};
  for (const k of keys) out[k] = useList(REFS[k].url); // eslint-disable-line react-hooks/rules-of-hooks
  const label = (k, id) => {
    const row = out[k].find((r) => r.id === id);
    return row ? REFS[k].label(row) : '—';
  };
  return { ...out, label };
}

export function Modal({ title, onClose, children, wide }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className={'modal' + (wide ? ' wide' : '')} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h3>{title}</h3><button className="ghost" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

export const Err = ({ error }) => (error ? <div className="error">{error}</div> : null);

function Select({ field, value, onChange }) {
  const list = useList(field.ref ? REFS[field.ref].url : '/api/none');
  const opts = field.ref ? list.map((r) => [r.id, REFS[field.ref].label(r)]) : field.options;
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={field.required}>
      <option value="">—</option>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export const todayStr = () => new Intl.DateTimeFormat('en-CA').format(new Date());
// Contraintes HTML de saisie (min/max/longueur/motif) : première barrière avant le contrôle du serveur
const attrs = (f, edit) => {
  const r = (v) => { const x = typeof v === 'function' ? v(edit) : v; return x === 'today' ? todayStr() : x; };
  return { required: f.required, maxLength: f.maxLength, minLength: f.minLength, pattern: f.pattern, placeholder: f.placeholder, title: f.title, min: r(f.min), max: r(f.max), step: f.step };
};

function FieldInput({ field, value, onChange, edit }) {
  const a = attrs(field, edit);
  switch (field.type) {
    case 'select': return <Select field={field} value={value} onChange={onChange} />;
    case 'textarea': return <textarea rows={4} maxLength={field.maxLength} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'checkbox': return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case 'date': return <input type="date" value={value ? String(value).slice(0, 10) : ''} onChange={(e) => onChange(e.target.value)} {...a} />;
    case 'datetime': return <input type="datetime-local" value={toLocalInput(value)} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : '')} {...a} min={a.min === todayStr() ? toLocalInput(new Date()) : a.min} />;
    case 'number': return <input type="number" step="any" {...a} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />;
    default: return <input type={field.type || 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...a} />;
  }
}

/**
 * Page CRUD générique : liste + Ajouter / Modifier / Supprimer.
 * columns: [{ key, label, ref?, render? }]   fields: [{ key, label, type?, ref?, options?, required? }]
 */
export function Crud({ title, endpoint, columns, fields, write = true, defaults = {}, actions, query = '', onSaved, hint, sort, listUrl, onAdd, onEdit, canEdit, canDelete, toolbar, filter, emptyText }) {
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState('');
  const refKeys = [...new Set(columns.filter((c) => c.ref).map((c) => c.ref))];
  const refs = useRefs(...refKeys);

  const load = useCallback(() => api('GET', (listUrl || endpoint) + query).then((r) => setRows((filter ? r.filter(filter) : r).slice().sort(sort || (() => 0)))).catch((e) => setError(e.message)), [endpoint, listUrl, query]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const body = { ...edit };
      delete body.id; delete body.createdAt; delete body.schoolId; delete body.deletedAt;
      let force = '';
      for (;;) {
        try {
          const saved = edit.id ? await api('PUT', `${endpoint}/${edit.id}`, body) : await api('POST', endpoint + force, { ...defaults, ...body });
          setEdit(null); load(); onSaved?.(saved);
          return;
        } catch (err) {
          if (err.data?.needsConfirm && confirm(err.message + '\n\nContinuer quand même ?')) { body.force = true; continue; }
          throw err;
        }
      }
    } catch (err) { setError(err.message); }
  };

  const remove = async (row) => {
    if (!confirm('Supprimer cet élément ?')) return;
    try {
      try { await api('DELETE', `${endpoint}/${row.id}`); }
      catch (err) {
        if (err.data?.needsConfirm && confirm(err.message + '\n\nSupprimer quand même ?')) await api('DELETE', `${endpoint}/${row.id}?confirm=true`);
        else throw err;
      }
      load();
    } catch (err) { setError(err.message); }
  };

  const cell = (c, row) => {
    if (c.render) return c.render(row, refs);
    const v = row[c.key];
    if (c.ref) return refs.label(c.ref, v);
    if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
    if (c.type === 'date') return fmtDate(v);
    if (c.type === 'datetime') return fmtDateTime(v);
    return v ?? '—';
  };

  return (
    <div>
      <div className="page-head">
        <h2>{title}</h2>
        <div className="inline">{toolbar}{write && <button onClick={() => (onAdd ? onAdd() : setEdit({ ...defaults }))}>+ Ajouter</button>}</div>
      </div>
      {hint && <p className="muted">{hint}</p>}
      <Err error={!edit && error} />
      <div className="table-wrap">
        <table>
          <thead><tr>{columns.map((c) => <th key={c.label}>{c.label}</th>)}<th></th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((c) => <td key={c.label}>{cell(c, row)}</td>)}
                <td className="row-actions">
                  {actions?.(row, load)}
                  {write && (!canEdit || canEdit(row)) && <button className="ghost" onClick={() => { setError(''); onEdit ? onEdit(row, load) : setEdit(row); }}>Modifier</button>}
                  {write && (!canDelete || canDelete(row)) && <button className="ghost danger" onClick={() => remove(row)}>Supprimer</button>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={columns.length + 1} className="muted center">{emptyText || 'Aucun enregistrement'}</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && (
        <Modal title={edit.id ? 'Modifier' : 'Ajouter'} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="form">
            {fields.filter((f) => !f.show || f.show(edit)).map((f) => (f.type === 'section'
              ? <h4 key={f.label} className="form-section">{f.label}</h4>
              : (
                <label key={f.key} className={f.type === 'checkbox' ? 'check' : ''}>
                  <span>{f.label}{f.required ? ' *' : ''}</span>
                  <FieldInput field={f} edit={edit} value={edit[f.key]} onChange={(v) => setEdit({ ...edit, [f.key]: v })} />
                  {f.hint && <small className="muted">{f.hint}</small>}
                </label>
              )))}
            <Err error={error} />
            <div className="form-actions"><button type="button" className="ghost" onClick={() => setEdit(null)}>Annuler</button><button>Enregistrer</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
