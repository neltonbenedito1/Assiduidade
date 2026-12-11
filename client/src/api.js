export const getToken = () => localStorage.getItem('token');
export async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { localStorage.clear(); location.reload(); }
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || 'Erro');
  return data;
}

export async function upload(file) {
  if (!file) throw new Error('Nenhum ficheiro');
  const fd = new FormData(); fd.append('file', file);
  const r = await fetch('/api/files', { method: 'POST', headers: { Authorization: 'Bearer ' + getToken() }, body: fd }), d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Erro no envio');
  return d.url;
}
export const fileBlob = async (url) => (await fetch(url, { headers: { Authorization: 'Bearer ' + getToken() } })).blob();
export const openFile = async (url) => window.open(URL.createObjectURL(await fileBlob(url)), '_blank');
