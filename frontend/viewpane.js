// Bedienung des 3D-Viewers: Leiste, Vollbild, Körperliste, Schnitt, Messen, Vergleich.
import { $, esc, fmtDims, fmtMm, t, toast } from './app.js';
import { ICON, openMenu } from './shell.js';
import { Viewer, measureBox, parseSTL, splitParts } from './viewer.js';

let viewer = null;
let token = 0;                // gehört zur zuletzt angeforderten Datei
let mode = null;              // null | 'model' | 'compare'
let restore = null;           // nach dem Vergleich das vorherige Modell zeigen
export let current = null;    // { path, dims }
const wrap = () => $('viewerWrap');

const light = () => document.documentElement.dataset.theme === 'light';

function get() {
  if (viewer === null) {
    try {
      viewer = new Viewer($('viewer'));
      viewer.setLight(light());
      viewer.onMeasure = showMeasure;
    } catch (err) {
      viewer = false;
      window.fl.logError(`3D-Viewer: ${err}`);
    }
  }
  return viewer;
}

export function initViewPane() {
  const b = (id, icon, fn) => { $(id).innerHTML = ICON[icon]; $(id).onclick = fn; };
  b('vViews', 'cube', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu([['iso', 'Schräg', '0'], ['front', 'Vorne', '1'], ['back', 'Hinten', '2'], ['left', 'Links', '3'], ['right', 'Rechts', '4'], ['top', 'Oben', '5'], ['bottom', 'Unten', '6']]
      .map(([k, l, key]) => ({ label: t(l), key, action: () => viewer && viewer.view(k) })), r.left, r.bottom + 2);
  });
  b('vWire', 'wire', () => { if (viewer) { viewer.setWireframe(!viewer.wireframe); sync(); } });
  b('vMeasure', 'ruler', () => { if (viewer) { viewer.setMeasuring(!viewer.measuring); sync(); } });
  b('vSection', 'section', () => { if (viewer) { viewer.setSection({ on: !viewer.section.on }); sync(); } });
  b('vParts', 'layers', () => { wrap().classList.toggle('show-parts'); sync(); });
  b('vFull', 'expand', () => full(!wrap().classList.contains('full')));
  for (const x of document.querySelectorAll('#secAxis button')) x.onclick = () => { viewer.setSection({ axis: x.dataset.axis }); sync(); };
  $('secPos').oninput = (e) => viewer.setSection({ pos: e.target.value / 1000 });
  $('secFlip').onclick = () => viewer.setSection({ flip: !viewer.section.flip });
  new MutationObserver(() => viewer && viewer.setLight(light())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/** Tasten im Vollbild. Liefert true, wenn die Taste verbraucht ist. */
export function viewKey(e) {
  if (!wrap().classList.contains('full')) return false;
  const k = e.key;
  // sonst schliesst dieselbe Taste gleich noch den Dialog, der danach wieder aufgeht
  if (k === 'Escape') {
    e.preventDefault();
    if (viewer && viewer.measuring) { viewer.setMeasuring(false); sync(); } else full(false);
  }
  const v = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'][+k];
  if (/^[0-6]$/.test(k) && v && viewer) viewer.view(v);
  return true;
}

export const isFull = () => wrap().classList.contains('full');

function full(on) {
  if (!on && mode === 'compare') { endCompare(); return; }
  wrap().classList.toggle('full', on);
  // das Vollbild liegt ausserhalb des animierten Detailbereichs, sonst wäre es darin gefangen
  (on ? document.body : $('detail')).insertBefore(wrap(), on ? null : $('detail').firstChild);
  $('vFull').innerHTML = ICON[on ? 'close' : 'expand'];
  $('vFull').title = on ? t('Vollbild schliessen (Esc)') : t('Vollbild');
  if (on) wrap().classList.add('show-parts');
  else wrap().classList.remove('show-parts');
  sync();
  if (viewer) { viewer.resize(); viewer.view('iso', true); }
}
export const openFull = () => full(true);

function sync() {
  if (!viewer) return;
  const on = (id, v) => { $(id).classList.toggle('on', !!v); $(id).setAttribute('aria-pressed', !!v); };
  on('vWire', viewer.wireframe);
  on('vMeasure', viewer.measuring);
  on('vSection', viewer.section.on);
  on('vParts', wrap().classList.contains('show-parts'));
  $('secBar').classList.toggle('hidden', !viewer.section.on);
  for (const x of document.querySelectorAll('#secAxis button')) x.classList.toggle('active', x.dataset.axis === viewer.section.axis);
  $('secPos').value = viewer.section.pos * 1000;
}

/** Beschreibt eine Stelle, z.B. «Bohrung Ø 5 mm» */
function what(s) {
  const d = (r) => `Ø ${fmtMm(r * 2)} mm`;
  switch (s.kind) {
    case 'corner': return t('Ecke');
    case 'mid': return `${t('Kantenmitte')} (${fmtMm(s.edge.len)} mm)`;
    case 'edge': return `${t('Kante')} ${fmtMm(s.edge.len)} mm`;
    case 'circle': return `${t('Kreismitte')} ${d(s.r)}`;
    case 'hole': return `${t('Bohrung')} ${d(s.r)}`;
    case 'cylinder': return `${t('Zylinder')} ${d(s.r)}`;
    case 'round': return `${t('Rundung')} R ${fmtMm(s.r)} mm`;
    case 'face': return t('Fläche');
    default: return t('Punkt');
  }
}

function showMeasure(m) {
  const el = $('measureText');
  el.classList.toggle('hidden', !viewer || !viewer.measuring);
  const { a, b, res, hover } = m;
  const main = !a ? t('Ecke, Kante, Fläche oder Bohrung anklicken')
    : !b ? `${what(a)} · ${t('zweite Stelle anklicken')}`
    : res.how === 'angle' ? `${t('Winkel')} ${fmtMm(res.angle)}°`
    : `${{ points: t('Abstand'), normal: t('Abstand'), axis: t('Achsabstand') }[res.how]} ${fmtMm(res.dist)} mm`;
  const more = b ? (res.how === 'points' ? `X ${fmtMm(res.dx)} · Y ${fmtMm(res.dy)} · Z ${fmtMm(res.dz)}` : `${what(a)} – ${what(b)}`) : '';
  el.innerHTML = `<b>${esc(main)}</b>${more ? `<small>${esc(more)}</small>` : ''}<small class="hint">${esc(hover ? what(hover) : t('Alt gedrückt halten: ohne Einrasten'))}</small>`;
}

function renderParts() {
  const box = $('partList');
  box.innerHTML = '';
  $('vParts').classList.toggle('hidden', mode === 'compare' ? false : !viewer || viewer.parts.length < 2);
  if (!viewer || mode === 'compare') return;
  viewer.parts.forEach((p, i) => {
    const l = document.createElement('label');
    l.className = 'chk';
    l.title = p.dims ? fmtDims(p.dims) : '';
    l.innerHTML = `<input type="checkbox" checked><span class="grow">${esc(p.name)}</span><small>${p.dims ? esc(p.dims.map((x) => fmtMm(x)).join('×')) : ''}</small>`;
    l.firstChild.onchange = (e) => viewer.setVisible(i, e.target.checked);
    // Doppelklick: nur diesen Körper zeigen
    l.ondblclick = (e) => {
      e.preventDefault();
      const alone = [...box.querySelectorAll('input')].every((x, j) => x.checked === (j === i));
      box.querySelectorAll('input').forEach((x, j) => { x.checked = alone || j === i; viewer.setVisible(j, x.checked); });
    };
    box.appendChild(l);
  });
}

function bodiesOf(pos, info) {
  const tris = pos.length / 9;
  if (info && info.triangles === tris && Array.isArray(info.bodies) && info.bodies.length) {
    return info.bodies.map((b) => ({ name: b.name, pos: pos.subarray(b.start * 9, (b.start + b.count) * 9) }));
  }
  return splitParts(pos, (i) => t('Teil {i}', { i })) || [{ name: t('Modell'), pos }];
}

/** Zeigt ein Modell. Liefert die Masse oder null, wenn es keine 3D-Vorschau gibt. */
export async function showModel({ path, design }) {
  const my = ++token;
  mode = 'model';
  current = null;
  const v = get();
  if (v) v.clear();
  wrap().classList.add('no-model');
  if (!path || !v) return null;
  const [buf, info] = await Promise.all([window.fl.readPreview(path), design ? window.fl.readBodies(design).catch(() => null) : null]);
  if (my !== token || mode !== 'model') return undefined;       // inzwischen etwas anderes gewählt
  if (!buf) return null;
  const pos = parseSTL(buf);
  if (!v.load(bodiesOf(pos, info))) return null;
  wrap().classList.remove('no-model');
  $('viewer').classList.remove('hidden');
  v.resize();
  renderParts();
  sync();
  current = { path, dims: v.dims };
  return v.dims;
}

export function resizeView() { if (viewer) viewer.resize(); }

/** Zwei Stände übereinander: oldFile/nowFile = STL-Pfade */
export async function compare({ oldFile, nowFile, oldLabel, nowLabel }, after) {
  const v = get();
  if (!v) return toast(t('Die 3D-Ansicht ist auf diesem PC nicht verfügbar.'), 'err');
  const [a, b] = await Promise.all([window.fl.readPreview(oldFile), window.fl.readPreview(nowFile)]);
  if (!a || !b) return toast(t('Für den Vergleich fehlt eine Vorschau.'), 'err');
  token++;
  mode = 'compare';
  restore = after;
  const pa = parseSTL(a), pb = parseSTL(b);
  $('detailThumb').classList.add('hidden');
  $('viewerEmpty').classList.add('hidden');
  $('viewer').classList.remove('hidden');
  wrap().classList.remove('no-model');
  if (!isFull()) full(true);
  if (!v.load([{ name: oldLabel, pos: pa, layer: 'old' }, { name: nowLabel, pos: pb, layer: 'now' }])) return endCompare();
  const da = measureBox(pa), db = measureBox(pb);
  const box = $('partList');
  const row = (layer, label, d) => `<div class="cmp"><span class="cmp-dot ${layer}"></span><b class="grow">${esc(label)}</b></div>
    <small>${esc(fmtDims(d))}</small><input type="range" min="0" max="100" value="${layer === 'old' ? 40 : 100}" data-layer="${layer}" aria-label="${esc(label)}">`;
  const diff = db.map((x, i) => x - da[i]);
  const same = diff.every((x) => Math.abs(x) < 0.005);
  box.innerHTML = `${row('old', oldLabel, da)}${row('now', nowLabel, db)}
    <small>${same ? esc(t('Aussenmasse unverändert')) : `${esc(t('Unterschied'))}: ${diff.map((x, i) => `${'XYZ'[i]} ${x > 0 ? '+' : ''}${x.toFixed(2)}`).join(' · ')} mm`}</small>`;
  for (const x of box.querySelectorAll('input')) x.oninput = () => v.setOpacity(x.dataset.layer, x.value / 100);
  $('vParts').classList.remove('hidden');
  wrap().classList.add('show-parts');
  sync();
}

function endCompare() {
  mode = null;
  if (viewer) viewer.clear();
  $('partList').innerHTML = '';
  full(false);
  const r = restore;
  restore = null;
  if (r) r();
}
