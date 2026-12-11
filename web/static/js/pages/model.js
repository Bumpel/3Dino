// Detailseite eines Modells: 3D-Ansicht, Teile, Bilder, Bearbeiten, Vorschaubild.

import { api } from '../api.js';
import { $, $$, confirmDialog, dialog, esc, fmtBytes, fmtDate, fmtDims, formData, showError, toast } from '../ui.js';
import { openViewer } from '../viewer.js';
import { FACTIONS, MODEL_CATEGORIES, SCALES } from '../labels.js';

// Wie viel die Ansicht "Alle Teile" höchstens auf einmal lädt (sonst wird der Browser zu langsam)
const ALL_MAX_PARTS = 12;
const ALL_MAX_BYTES = 150e6;

export async function render(view, [id]) {
  const m = await api.get(`/api/models/${id}`);
  const meshes = m.files.filter(f => f.kind === 'mesh');
  const images = m.files.filter(f => f.kind === 'image');
  const bytes = meshes.reduce((a, f) => a + f.bytes, 0);
  const allOk = meshes.length > 1 && meshes.length <= ALL_MAX_PARTS && bytes <= ALL_MAX_BYTES;
  const resin = meshes.reduce((a, f) => a + (f.volume || 0), 0);
  let viewer = null;

  view.innerHTML = `<div class="page-head"><div><a class="dim small" href="#/models">← Alle Modelle</a>
      <h1>${esc(m.title)}</h1>
      <p class="dim">${esc([m.faction, m.category, m.scale].filter(Boolean).join(' · ') || 'Ohne Fraktion und Kategorie')}
        · hochgeladen von ${esc(m.owner_name)} am ${fmtDate(m.created_at)}</p></div>
      ${m.can_edit ? `<div class="row"><button id="edit">Bearbeiten</button><button class="danger" id="del">Löschen</button></div>` : ''}</div>
    <div class="detail">
      <div>
        <div class="stage" id="stage">${meshes.length ? '' : '<div class="msg">Dieses Modell hat keine 3D-Dateien.</div>'}</div>
        <div class="parts" id="parts">${meshes.length > 1 ? `${allOk ? '<button data-p="all">Alle Teile</button>' : ''}
          ${meshes.map((f, i) => `<button data-p="${i}" title="${esc(f.original_name)}">${esc(short(f.original_name))}</button>`).join('')}` : ''}</div>
      </div>
      <div class="side">
        ${m.description || m.tags ? `<div class="panel stack">${m.description ? `<div class="desc">${esc(m.description)}</div>` : ''}
          ${m.tags ? `<div class="row">${m.tags.split(',').map(t => t.trim()).filter(Boolean).map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>` : ''}</div>` : ''}
        <div class="panel stack">
          <div class="spread"><h2>Dateien</h2><span class="dim small">${meshes.length} ${meshes.length === 1 ? 'Teil' : 'Teile'}${resin ? ` · ca. ${(resin / 1000).toFixed(1)} ml Harz` : ''}</span></div>
          <div class="files">${m.files.map(f => fileRow(f, m.can_edit)).join('')}</div>
          ${m.can_edit ? `<div class="row"><button class="small" id="addf">+ Dateien hinzufügen</button>
            <input type="file" id="addpick" multiple accept=".stl,.obj,.3mf,.zip,.jpg,.jpeg,.png,.webp" hidden>
            <span class="dim small" id="addstate"></span></div>` : ''}
        </div>
        ${images.length ? `<div class="panel stack"><h2>Bilder</h2><div class="gallery">${images.map(f =>
          `<img src="/api/files/${f.id}/view" alt="${esc(f.original_name)}" data-img="${f.id}" loading="lazy">`).join('')}</div></div>` : ''}
        ${m.can_edit && meshes.length ? `<div class="panel stack"><h2>Vorschaubild</h2>
          <p class="dim small">Dreh das Modell in eine gute Ansicht und speichere sie als Bild für die Übersicht.</p>
          <button id="snap">Aktuelle Ansicht als Vorschaubild</button></div>` : ''}
      </div>
    </div>`;

  // ── 3D-Ansicht ──
  let token = 0;   // verhindert, dass ein noch ladendes Modell ein neueres überschreibt
  const show = async which => {
    const my = ++token;
    viewer?.dispose();
    viewer = null;
    $$('#parts button', view).forEach(b => b.classList.toggle('on', b.dataset.p === String(which)));
    const list = which === 'all' ? meshes : [meshes[which]];
    const v = await openViewer($('#stage', view), list.filter(f => !f.error));
    if (my !== token) return v.dispose();
    viewer = v;
    // Noch kein Vorschaubild? Dann das erste Bild der 3D-Ansicht nehmen.
    if (viewer.ok && m.can_edit && !m.thumbnail && !images.length) {
      const blob = await viewer.capture();
      if (blob) {
        const r = await api.put(`/api/models/${m.id}/thumbnail`, blob).catch(() => null);
        if (r) { m.thumbnail = r.thumbnail; toast('Vorschaubild erstellt'); }
      }
    }
  };
  if (meshes.length) show(allOk ? 'all' : 0);
  $('#parts', view).onclick = e => { const b = e.target.closest('[data-p]'); if (b) show(b.dataset.p === 'all' ? 'all' : +b.dataset.p); };

  // ── Bearbeiten ──
  $('#snap', view)?.addEventListener('click', async () => {
    const blob = await viewer?.capture();
    if (!blob) return showError('Die 3D-Ansicht ist noch nicht bereit.');
    api.put(`/api/models/${m.id}/thumbnail`, blob).then(r => { m.thumbnail = r.thumbnail; toast('Vorschaubild gespeichert'); }).catch(showError);
  });
  $('#edit', view)?.addEventListener('click', () => editDialog(m));
  $('#del', view)?.addEventListener('click', async () => {
    if (!await confirmDialog(`„${m.title}“ mit allen Dateien löschen? Das lässt sich nicht rückgängig machen.`, 'Löschen', true)) return;
    api.del(`/api/models/${m.id}`).then(() => { toast('Gelöscht'); location.hash = '#/models'; }).catch(showError);
  });
  view.querySelector('.files').onclick = async e => {
    const b = e.target.closest('[data-delfile]');
    if (!b) return;
    const f = m.files.find(x => x.id === +b.dataset.delfile);
    if (!await confirmDialog(`Datei „${f.original_name}“ löschen?`, 'Löschen', true)) return;
    api.del(`/api/models/${m.id}/files/${f.id}`).then(() => window.dispatchEvent(new HashChangeEvent('hashchange'))).catch(showError);
  };
  const addpick = $('#addpick', view);
  if (addpick) {
    $('#addf', view).onclick = () => addpick.click();
    addpick.onchange = async () => {
      const fd = new FormData();
      [...addpick.files].forEach(f => fd.append('files', f, f.name));
      try {
        const r = await api.upload(`/api/models/${m.id}/files`, fd, p => { $('#addstate', view).textContent = `${Math.round(p * 100)} %`; });
        if (r.errors?.length) showError(r.errors.join('; '));
        window.dispatchEvent(new HashChangeEvent('hashchange'));   // Seite neu laden
      } catch (err) { showError(err); $('#addstate', view).textContent = ''; }
    };
  }
  view.querySelector('.gallery')?.addEventListener('click', e => {
    const img = e.target.closest('[data-img]');
    if (img) dialog(`<div class="dlg"><img src="${img.src}" alt="" style="max-width:100%;max-height:78vh;object-fit:contain">
      <div class="actions"><button data-close>Schließen</button></div></div>`);
  });

  return () => { token++; viewer?.dispose(); };   // beim Verlassen der Seite den Grafikspeicher freigeben
}

const short = n => { const b = n.split('/').pop(); return b.length > 28 ? b.slice(0, 26) + '…' : b; };

function fileRow(f, canEdit) {
  const info = f.kind === 'image' ? 'Bild' : f.error ? `<span class="pill bad">${esc(f.error)}</span>`
    : [fmtDims(f), f.tris ? `${f.tris.toLocaleString('de-DE')} Dreiecke` : '', f.volume ? `${(f.volume / 1000).toFixed(1)} ml` : ''].filter(Boolean).join(' · ');
  return `<div class="file"><div class="n" title="${esc(f.original_name)}">${esc(f.original_name)}</div>
    <div class="a"><a class="btn small" href="/api/files/${f.id}/download" title="Original herunterladen">↓</a>
      ${canEdit ? `<button class="small ghost danger" data-delfile="${f.id}" title="Datei löschen" aria-label="Datei löschen">✕</button>` : ''}</div>
    <div class="dim small">${info} · ${fmtBytes(f.bytes)}${f.converted ? ' · für die Ansicht umgewandelt' : ''}</div></div>`;
}

function editDialog(m) {
  const dl = (id, values) => `<datalist id="${id}">${values.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const d = dialog(`<form><h2>Modell bearbeiten</h2>
    <label class="field"><span>Titel *</span><input name="title" required maxlength="200" value="${esc(m.title)}"></label>
    <div class="grid2">
      <label class="field"><span>Fraktion</span><input name="faction" list="e-f" value="${esc(m.faction)}"></label>
      <label class="field"><span>Kategorie</span><input name="category" list="e-c" value="${esc(m.category)}"></label>
      <label class="field"><span>Maßstab</span><input name="scale" list="e-s" value="${esc(m.scale)}"></label>
      <label class="field"><span>Tags</span><input name="tags" value="${esc(m.tags)}"></label>
    </div>
    <label class="field"><span>Beschreibung</span><textarea name="description" maxlength="4000">${esc(m.description)}</textarea></label>
    ${dl('e-f', FACTIONS)}${dl('e-c', MODEL_CATEGORIES)}${dl('e-s', SCALES)}
    <div class="actions"><button type="button" data-close>Abbrechen</button><button class="primary">Speichern</button></div></form>`);
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try {
      await api.patch(`/api/models/${m.id}`, formData(e.target));
      d.close();
      toast('Gespeichert');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { showError(err); }
  };
}
