// Kleine Helfer für die Oberfläche: HTML sicher bauen, Zahlen und Daten formatieren, Meldungen, Dialoge.

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

/** Text für HTML unschädlich machen. JEDEN Wert aus der Datenbank damit einsetzen, sonst droht XSS. */
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = {};
export function fmtMoney(v, cur = 'EUR') {
  if (v == null) return '–';
  money[cur] ??= new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur });
  return money[cur].format(v);
}
export const fmtDate = t => t ? new Date(typeof t === 'number' ? t * 1000 : t).toLocaleDateString('de-DE') : '–';
export const fmtDateTime = t => t ? new Date(t * 1000).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–';
export const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
export const fmtMm = v => v == null ? '?' : v >= 100 ? Math.round(v) : v.toFixed(1);
export const fmtDims = f => f.dx == null ? '' : `${fmtMm(f.dx)} × ${fmtMm(f.dy)} × ${fmtMm(f.dz)} mm`;

export function ago(t) {
  if (!t) return 'nie';
  const s = Date.now() / 1000 - t;
  if (s < 0) { const m = -s / 60; return m < 60 ? `in ${Math.max(1, Math.round(m))} Min.` : `in ${Math.round(m / 60)} Std.`; }
  if (s < 90) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400 * 2) return `vor ${Math.round(s / 3600)} Std.`;
  return `vor ${Math.round(s / 86400)} Tagen`;
}

let toastTimer;
export function toast(text, ms = 3200) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/** Zeigt einen Fehler als Meldung. Für `catch`-Blöcke: .catch(showError) */
export const showError = e => toast(e?.message || String(e), 6000);

/** Öffnet einen <dialog> mit dem gegebenen HTML. Gibt das Element zurück; es wird beim Schließen entfernt. */
export function dialog(html) {
  const d = document.createElement('dialog');
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d) d.close(); });  // Klick neben den Dialog schließt ihn
  d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close());
  d.showModal();
  return d;
}

export function confirmDialog(text, okLabel = 'Ja', danger = false) {
  return new Promise(resolve => {
    const d = dialog(`<div class="dlg"><p>${esc(text)}</p><div class="actions">
      <button data-close>Abbrechen</button><button class="${danger ? 'primary danger' : 'primary'}" data-ok>${esc(okLabel)}</button></div></div>`);
    let ok = false;
    d.querySelector('[data-ok]').onclick = () => { ok = true; d.close(); };
    d.addEventListener('close', () => resolve(ok));
  });
}

/** Werte eines Formulars als Objekt. */
export const formData = form => Object.fromEntries(new FormData(form).entries());

export const options = (list, selected) => list.map(([v, l]) =>
  `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
