// Alle Aufrufe an den Server laufen hierüber. Bei HTTP 401 (nicht angemeldet) wird das Ereignis
// "auth-required" ausgelöst; app.js zeigt dann die Anmeldeseite.

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function handle(r) {
  if (r.status === 401) window.dispatchEvent(new Event('auth-required'));
  const type = r.headers.get('Content-Type') || '';
  const body = type.includes('json') ? await r.json().catch(() => null) : await r.text();
  if (!r.ok) {
    let msg = body?.detail ?? body ?? r.statusText;
    if (Array.isArray(msg)) msg = msg.map(d => d.msg).join(', ');   // Validierungsfehler von FastAPI
    throw new ApiError(r.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return body;
}

export const api = {
  get: url => fetch(url).then(handle),
  post: (url, data) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data ?? {}) }).then(handle),
  patch: (url, data) => fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(handle),
  del: url => fetch(url, { method: 'DELETE' }).then(handle),
  put: (url, blob) => fetch(url, { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob }).then(handle),

  /** Hochladen mit Fortschritt (fetch kann keinen Upload-Fortschritt melden, XMLHttpRequest schon). */
  upload(url, formData, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        let body = null;
        try { body = JSON.parse(x.responseText); } catch { body = x.responseText; }
        if (x.status === 401) window.dispatchEvent(new Event('auth-required'));
        if (x.status >= 200 && x.status < 300) resolve(body);
        else reject(new ApiError(x.status, body?.detail || `Fehler ${x.status}`));
      };
      x.onerror = () => reject(new ApiError(0, 'Verbindung zum Server unterbrochen.'));
      x.send(formData);
    });
  },
};
