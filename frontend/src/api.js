let token = localStorage.getItem('token');

export const setToken = (t) => {
  token = t;
  t ? localStorage.setItem('token', t) : localStorage.removeItem('token');
};
export const hasToken = () => !!token;

export async function api(method, url, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(url, {
    method,
    headers: { ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { setToken(null); location.reload(); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erreur'), { status: res.status, data });
  return data;
}

// Ouvre un fichier protégé (PDF, pièce jointe) en envoyant le jeton
export async function openFile(url) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) return alert('Fichier inaccessible');
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), '_blank');
}

// Télécharge un fichier protégé (CSV, PDF) sous le nom donné
export async function downloadFile(url, filename) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) return alert('Téléchargement impossible');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
