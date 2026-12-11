// Neues Modell hochladen: Dateien wählen oder hineinziehen, Angaben ausfüllen, hochladen.
// Danach geht es zur Detailseite, die automatisch ein Vorschaubild aus der 3D-Ansicht erzeugt.

import { api } from '../api.js';
import { $, esc, fmtBytes, formData, showError } from '../ui.js';
import { FACTIONS, MODEL_CATEGORIES, SCALES } from '../labels.js';

const ACCEPT = '.stl,.obj,.3mf,.zip,.jpg,.jpeg,.png,.webp';

/** Aus "Night_Lords-Raptor_v2_presupported.stl" wird "Night Lords Raptor v2 presupported". */
export const titleFromName = n => n.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

export async function render(view) {
  const facets = await api.get('/api/models/facets');
  const known = list => [...new Set([...facets[list].map(f => f.v).filter(v => v !== '(none)')])];
  const datalist = (id, values) => `<datalist id="${id}">${[...new Set(values)].map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;

  view.innerHTML = `<div class="upload"><div class="page-head"><div><h1>Modell hochladen</h1>
    <p class="dim">STL, OBJ, 3MF, Bilder oder eine ZIP mit allem. Mehrere Dateien werden Teile desselben Modells.</p></div></div>
    <form class="stack panel" id="f">
      <div class="drop" id="drop" tabindex="0" role="button">Dateien hierher ziehen oder <u>auswählen</u>
        <input type="file" id="pick" multiple accept="${ACCEPT}" hidden></div>
      <div class="picked" id="picked"></div>
      <div class="grid2">
        <label class="field"><span>Titel *</span><input name="title" id="title" required maxlength="200"></label>
        <label class="field"><span>Fraktion</span><input name="faction" list="dl-f" maxlength="200"></label>
        <label class="field"><span>Kategorie</span><input name="category" list="dl-c" maxlength="200"></label>
        <label class="field"><span>Maßstab</span><input name="scale" list="dl-s" maxlength="200"></label>
      </div>
      <label class="field"><span>Tags (durch Komma getrennt)</span><input name="tags" placeholder="z. B. vorgestützt, Proxy, Umbau" maxlength="200"></label>
      <label class="field"><span>Beschreibung</span><textarea name="description" maxlength="4000" placeholder="Woher stammt das Modell, Druckeinstellungen, Hinweise…"></textarea></label>
      ${datalist('dl-f', [...known('faction'), ...FACTIONS])}${datalist('dl-c', [...known('category'), ...MODEL_CATEGORIES])}${datalist('dl-s', SCALES)}
      <progress id="prog" max="1" value="0" hidden></progress>
      <div class="row"><button class="primary" id="go">Hochladen</button><span class="dim small" id="state"></span></div>
    </form></div>`;

  const files = [];
  const drop = $('#drop', view), pick = $('#pick', view), title = $('#title', view);
  let titleTouched = false;
  title.oninput = () => { titleTouched = true; };

  const show = () => {
    $('#picked', view).innerHTML = files.map((f, i) => `<div><span>${esc(f.name)} <span class="dim small">${fmtBytes(f.size)}</span></span>
      <button type="button" class="small ghost" data-rm="${i}" aria-label="Entfernen">✕</button></div>`).join('');
    if (!titleTouched) title.value = files.length ? titleFromName(files[0].name) : '';
  };
  const add = list => {
    for (const f of list) {
      if (!ACCEPT.split(',').some(e => f.name.toLowerCase().endsWith(e))) { showError(`${f.name}: Dateityp wird nicht unterstützt`); continue; }
      files.push(f);
    }
    show();
  };
  $('#picked', view).onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(+b.dataset.rm, 1); show(); } };
  drop.onclick = () => pick.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } };
  pick.onchange = () => { add(pick.files); pick.value = ''; };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); };

  $('#f', view).onsubmit = async e => {
    e.preventDefault();
    if (!files.length) return showError('Bitte mindestens eine Datei auswählen.');
    const fd = new FormData();
    for (const [k, v] of Object.entries(formData(e.target))) fd.append(k, v);
    files.forEach(f => fd.append('files', f, f.name));
    const prog = $('#prog', view), state = $('#state', view), go = $('#go', view);
    prog.hidden = false;
    go.disabled = true;
    try {
      const res = await api.upload('/api/models', fd, p => {
        prog.value = p;
        state.textContent = p < 1 ? `Hochladen… ${Math.round(p * 100)} %` : 'Wird verarbeitet…';
      });
      if (res.errors?.length) showError('Gespeichert, aber nicht alles lesbar: ' + res.errors.join('; '));
      location.hash = `#/models/${res.id}`;
    } catch (err) {
      showError(err);
      state.textContent = '';
      prog.hidden = true;
      go.disabled = false;
    }
  };
}
