// STL-Export, Slicer und Druckprotokoll.
import {
  attempt, baseName, bridgeResult, call, ensureFusion, esc, fmtDay, isDesign, n, runBatch, save, state, t, toast, today, ui, withBusy,
} from './app.js';
import { ask, panel } from './shell.js';

const options = (f, bodies, extra) => ({
  file: f.path, bodies: bodies || null, quality: state.settings.stlQuality, pattern: state.settings.exportPattern || '', date: today(), ...extra,
});

/** Jeder Körper wird einzeln als Netz exportiert (wie "Als Netz exportieren" in Fusion). */
async function run(f, bodies, extra) {
  const res = await attempt(() => window.fl.exportStl(options(f, bodies, extra)));
  return res ? bridgeResult(res) : { ok: false };
}

export async function exportStl(f, bodies, extra, thenSlicer) {
  if (!(await ensureFusion())) return;
  const res = await withBusy(f, t('Körper werden als STL exportiert …'), () => run(f, bodies, extra));
  if (!res.ok) return;
  const files = res.files || [], bad = (res.failed || []).length;
  await ui.reload();
  if (thenSlicer) return openInSlicer(files);
  toast(`${files.length === 1 ? t('Exportiert: {name}', { name: baseName(files[0]) }) : n(files.length, '{n} Körper exportiert', '{n} Körper exportiert')}${bad ? ` (${n(bad, '{n} fehlgeschlagen', '{n} fehlgeschlagen')})` : ''}`,
    bad ? 'err' : 'ok', { label: t('Im Slicer öffnen'), run: () => openInSlicer(files) });
}

export async function exportMany(files) {
  const list = files.filter(isDesign);
  if (!list.length) return toast(t('Hier gibt es keine Designs zum Exportieren.'), 'err');
  if (list.length === 1) return exportStl(list[0]);
  if (!(await ensureFusion())) return;
  const r = await runBatch(list, (i, all, f) => t('STL-Export {i} von {all}: {name}', { i, all, name: f.name }), async (f) => {
    if (!state.bridge.online) return false;
    return (await run(f)).ok;
  });
  if (!r) return;
  await ui.reload();
  toast(t('{good} von {all} Designs exportiert.', { good: r.good, all: list.length }), r.good === list.length ? 'ok' : 'err');
}

/** Körper auswählen und einzeln exportieren */
export async function exportDialog(f) {
  let names = null;
  const info = !f.previewStale && f.preview ? await window.fl.readBodies(f.path).catch(() => null) : null;
  if (info && info.bodies) names = info.bodies.map((b) => b.name);
  else {
    if (!(await ensureFusion())) return;
    const r = await withBusy(f, t('Körper werden gelesen …'), () => call('bodies', { path: f.path }));
    if (!r.ok) return;
    names = r.bodies;
  }
  if (!names.length) return toast(t('Das Modell enthält keine Volumenkörper.'), 'err');
  const q = state.settings.stlQuality;
  const dlg = panel({
    title: t('«{name}» exportieren', { name: f.name }),
    html: `<div class="row-between"><span class="muted">${esc(t('Körper'))}</span><label class="chk"><input type="checkbox" id="xAll" checked><span>${esc(t('Alle'))}</span></label></div>
      <div class="pick-list">${names.map((x) => `<label class="chk"><input type="checkbox" checked value="${esc(x)}"><span>${esc(x)}</span></label>`).join('')}</div>
      <label class="fld"><span>${esc(t('STL-Qualität'))}</span><select id="xQuality">${[['low', 'Niedrig'], ['medium', 'Mittel'], ['high', 'Hoch']].map(([v, l]) => `<option value="${v}" ${v === q ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select></label>
      <label class="chk"><input type="checkbox" id="xSlicer"><span>${esc(t('Danach im Slicer öffnen'))}</span></label>`,
    closeLabel: t('Abbrechen'),
    actions: [{ label: t('Exportieren'), primary: true, id: 'xGo', action: ({ el, close }) => {
      const on = boxes().filter((b) => b.checked).map((b) => b.value);
      const [quality, slicer] = [el.querySelector('#xQuality').value, el.querySelector('#xSlicer').checked];
      close();
      exportStl(f, on.length === names.length ? null : on, { quality }, slicer);
    } }],
  });
  const boxes = () => [...dlg.body.querySelectorAll('.pick-list input')];
  const all = dlg.body.querySelector('#xAll');
  const sync = () => {
    const k = boxes().filter((b) => b.checked).length;
    all.checked = k === names.length;
    all.indeterminate = k > 0 && k < names.length;
    dlg.el.querySelector('#xGo').disabled = !k;
  };
  all.onchange = () => { boxes().forEach((b) => { b.checked = all.checked; }); sync(); };
  boxes().forEach((b) => { b.onchange = sync; });
}

// ------------------------------------------------------------ Slicer
export async function chooseSlicer() {
  const found = await window.fl.slicers().catch(() => []);
  const cur = state.settings.slicerPath;
  const opts = found.map((s) => ({ value: s.path, label: s.name }));
  if (cur && !opts.some((o) => o.value === cur)) opts.push({ value: cur, label: baseName(cur) });
  opts.push({ value: '?', label: t('Anderes Programm …') });
  const r = await ask({ title: t('Slicer wählen'), select: { label: t('Slicer'), options: opts, value: cur || opts[0].value }, ok: t('Übernehmen') });
  if (!r) return false;
  const v = r.select === '?' ? await window.fl.pickSlicer() : r.select;
  if (!v) return false;
  await save({ slicerPath: v });
  return true;
}

export async function openInSlicer(paths) {
  if (!paths.length) return;
  if (!state.settings.slicerPath && !(await chooseSlicer())) return;
  if (await attempt(() => window.fl.openInSlicer(paths))) toast(t('Wird im Slicer geöffnet …'));
}

/** STL-Dateien eines Designs; fehlen sie oder sind sie veraltet, wird zuerst exportiert. */
export async function designInSlicer(f) {
  if (f.stlCount && (f.stlStale || f.stlUnsure)) {
    const r = await ask({ title: f.stlStale ? t('STL veraltet') : t('STL evtl. älter'), text: f.stlStale ? t('Das Design wurde nach dem letzten Export geändert. Zuerst neu exportieren?') : t('Das Design wurde nach dem letzten Export gespeichert, vielleicht ohne Änderung am Modell. Zuerst neu exportieren?'), check: { label: t('Alte STL-Dateien trotzdem verwenden') }, ok: t('Weiter') });
    if (!r) return;
    if (!r.checked) return exportStl(f, null, null, true);
  } else if (!f.stlCount) return exportStl(f, null, null, true);
  const list = state.stls.filter((s) => s.library === f.library && s.project === f.project && s.model === f.name);
  openInSlicer(list.map((s) => s.path));
}

// ------------------------------------------------------------ Druckprotokoll
const RESULT = { ok: 'Gut', partial: 'Brauchbar', failed: 'Fehldruck' };

export function renderPrints(f, box) {
  const list = [...f.info.prints].sort((a, b) => b.date.localeCompare(a.date));
  box.innerHTML = list.length ? '' : `<p class="muted">${esc(t('Noch keine Drucke eingetragen.'))}</p>`;
  for (const p of list) {
    const b = document.createElement('button');
    b.className = 'print-row';
    b.innerHTML = `<span class="res ${esc(p.result)}"></span><span class="grow"><b>${esc(fmtDay(p.date))}</b><small>${esc([p.material, RESULT[p.result] && t(RESULT[p.result])].filter(Boolean).join(' · '))}</small></span>`;
    if (p.photo) window.fl.printPhoto(f.path, p.photo).then((u) => { if (u) b.insertAdjacentHTML('beforeend', `<img src="${esc(u)}" alt="">`); });
    b.onclick = () => printDialog(f, p);
    box.appendChild(b);
  }
}

export async function printDialog(f, entry) {
  const p = entry ? { ...entry } : { id: `p${Date.now().toString(36)}`, date: today(), material: f.info.prints.at(-1)?.material || '', settings: '', result: 'ok', note: '', photo: '' };
  const store = async (prints) => {
    const info = await attempt(() => window.fl.setInfo(f.path, { prints }));
    if (info) { f.info = info; ui.renderDetailInfo(); }
    return info;
  };
  // immer vom neusten Stand ausgehen, falls inzwischen neu eingelesen wurde
  const others = () => (state.files.find((x) => x.path === f.path) || f).info.prints.filter((x) => x.id !== p.id);
  const dlg = panel({
    title: entry ? t('Druck bearbeiten') : t('Druck eintragen'), closeLabel: t('Abbrechen'),
    html: `<div class="two"><label class="fld"><span>${esc(t('Datum'))}</span><input type="date" class="txt" id="pDate" value="${esc(p.date)}"></label>
      <label class="fld"><span>${esc(t('Ergebnis'))}</span><select id="pResult">${Object.entries(RESULT).map(([v, l]) => `<option value="${v}" ${v === p.result ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select></label></div>
      <label class="fld"><span>${esc(t('Material'))}</span><input class="txt" id="pMat" value="${esc(p.material)}" placeholder="${esc(t('z.B. PETG schwarz'))}"></label>
      <label class="fld"><span>${esc(t('Einstellungen'))}</span><input class="txt" id="pSet" value="${esc(p.settings)}" placeholder="${esc(t('z.B. 0.2 mm, 4 Wände, 30 % Infill'))}"></label>
      <label class="fld"><span>${esc(t('Notiz'))}</span><textarea class="txt" id="pNote" rows="3">${esc(p.note)}</textarea></label>
      <div class="row-between"><button type="button" class="btn" id="pPhoto">${esc(t('Foto wählen …'))}</button><span id="pImg" class="print-photo"></span></div>`,
    actions: [
      ...(entry ? [{ label: t('Eintrag löschen'), left: true, action: async ({ close }) => {
        const r = await ask({ title: t('Eintrag löschen'), text: t('Diesen Druck aus dem Protokoll löschen?'), ok: t('Löschen'), danger: true });
        if (r && (await store(others()))) close();
      } }] : []),
      { label: t('Speichern'), primary: true, action: async ({ el, close }) => {
        const v = (id) => el.querySelector(id).value.trim();
        Object.assign(p, { date: v('#pDate') || today(), result: v('#pResult'), material: v('#pMat'), settings: v('#pSet'), note: v('#pNote') });
        if (await store([...others(), p])) close();
      } },
    ],
  });
  const img = async () => {
    const u = p.photo && (await window.fl.printPhoto(f.path, p.photo));
    dlg.body.querySelector('#pImg').innerHTML = u ? `<img src="${esc(u)}?t=${Date.now()}" alt="">` : '';
  };
  dlg.body.querySelector('#pPhoto').onclick = async () => {
    const name = await attempt(() => window.fl.pickPrintPhoto(f.path, p.id));
    if (typeof name === 'string') { p.photo = name; img(); }
  };
  img();
}

