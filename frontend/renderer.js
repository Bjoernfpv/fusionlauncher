// Fusion Launcher – Oberfläche
import { Viewer } from './viewer.js';
import { ICON, ask, initShell, isTyping, openMenu } from './shell.js';

const $ = (id) => document.getElementById(id);
const state = {
  settings: null,
  files: [],
  selected: null,
  filter: 'all',
  nav: { kind: 'all' },        // all | project | f3d | stl  (+ lib, project)
  expanded: new Set(),
  stls: [],
  roots: [],
  query: '',
  bridge: { online: false, docs: [] },
  busy: new Set(),
};
let viewer = null;

// ------------------------------------------------------------ Hilfen
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  setTimeout(() => el.remove(), kind === 'err' ? 7000 : 3500);
}

const fmtDate = (ms) => new Date(ms).toLocaleString('de-CH', { dateStyle: 'medium', timeStyle: 'short' });
const fmtSize = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
const norm = (p) => p.replace(/\//g, '\\').toLowerCase();

// Nur Dokumente, die wirklich in Fusion offen sind (oder als Arbeitskopie verwaist),
// gelten als "in Arbeit". Geschlossene Einträge, deren Cloud-Kopie das Add-in noch
// aufräumt ("closed"/"closing"), werden ausgeblendet.
const ACTIVE_STATES = new Set(['open', 'orphaned']);
const activeDocs = () => state.bridge.docs.filter((d) => ACTIVE_STATES.has(d.state));

function workEntry(file) {
  return activeDocs().find((d) => norm(d.path) === norm(file.path));
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const CUBE_SVG = `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
  <path d="M24 5 41 14v20L24 43 7 34V14z"/><path d="M7 14l17 9 17-9M24 23v20"/></svg>`;

// ------------------------------------------------------------ Bridge
async function call(route, payload, label) {
  if (label) state.busy.add(label);
  try {
    const res = await window.fl.bridge(route, payload);
    if (!res.ok && res.offline) {
      setBridge(false);
      toast('Fusion läuft nicht oder das Bridge-Add-in ist nicht aktiv.', 'err');
    } else if (!res.ok) {
      toast(res.error || 'Unbekannter Fehler', 'err');
    }
    return res;
  } finally {
    if (label) state.busy.delete(label);
  }
}

function setBridge(online, docs) {
  state.bridge.online = online;
  if (docs) state.bridge.docs = docs;
  state.bridge.known = true;
  if (!online) state.bridge.docs = [];
  $('bridgeDot').className = `dot ${online ? 'ok' : 'off'}`;
  $('bridgeText').textContent = online ? 'Mit Fusion verbunden' : 'Fusion läuft nicht';
  $('btnLaunchFusion').classList.toggle('hidden', online);
}

async function pollBridge() {
  const before = JSON.stringify([state.bridge.known, state.bridge.online, state.bridge.docs]);
  const res = await window.fl.bridge('status');
  if (res.ok) setBridge(true, res.docs);
  else setBridge(false);
  // nur neu zeichnen, wenn sich etwas geändert hat – sonst flackert die Ansicht alle 4 Sekunden
  if (before === JSON.stringify([true, state.bridge.online, state.bridge.docs])) return;
  renderWork();
  renderGrid();
  if (state.selected) renderDetailInfo();
}

// ------------------------------------------------------------ Laden
async function reload() {
  const res = await window.fl.scan();
  state.files = res.files;
  state.stls = res.stls;
  state.roots = res.roots;
  // Navigation zurücksetzen, falls Projekt/Ordner verschwunden ist
  const n = state.nav;
  if (n.lib && !state.roots.some((r) => r.path === n.lib)) state.nav = { kind: 'all' };
  else if (n.project && !projectInfo(n.lib, n.project)) state.nav = { kind: 'all' };
  if (state.selected) {
    const pool = state.selected.isStl ? state.stls : state.files;
    state.selected = pool.find((f) => norm(f.path) === norm(state.selected.path)) || null;
  }
  renderTree();
  renderGrid();
  renderDetail(false);
}

function projectInfo(lib, name) {
  const r = state.roots.find((x) => x.path === lib);
  return r && r.projects.find((p) => p.name === name);
}

// ------------------------------------------------------------ Explorer (Seitenleiste)
const ICONS = {
  folder: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
  f3d: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>',
  stl: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 21 19H3z"/><path d="M12 3v16M7.5 11 12 19l4.5-8"/></svg>',
  all: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  explorer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>',
};

const sameNav = (a, b) => a.kind === b.kind && a.lib === b.lib && a.project === b.project;

function navigate(nav) {
  state.nav = nav;
  state.selected = null;
  renderTree();
  renderGrid();
  renderDetail(false);
  $('grid').scrollTop = 0;
}

function treeRow({ cls, caret, icon, label, count, nav, dir, title, menu }) {
  const li = document.createElement('li');
  li.menu = menu;                       // Einträge für den Rechtsklick
  li.className = `trow ${cls || ''} ${nav && sameNav(nav, state.nav) ? 'active' : ''}`;
  if (title) li.title = title;
  li.innerHTML = `${caret === undefined ? '' : `<span class="caret ${caret ? 'open' : ''}">▶</span>`}
    ${icon ? ICONS[icon] : ''}<span class="grow">${esc(label)}</span>
    ${dir ? `<button class="tbtn" tabindex="-1" title="Im Explorer anzeigen">${ICONS.explorer}</button>` : ''}
    ${count !== undefined ? `<span class="cnt">${count}</span>` : ''}`;
  if (dir) li.querySelector('.tbtn').onclick = (e) => { e.stopPropagation(); window.fl.openDir(dir); };
  return li;
}

function renderTree() {
  const ul = $('tree');
  ul.innerHTML = '';
  if (!state.settings.folders.length) {
    ul.innerHTML = '<li class="muted">Noch kein Arbeitsordner</li>';
    return;
  }
  const allNav = { kind: 'all' };
  const li = treeRow({ icon: 'all', label: 'Alle Designs', count: state.files.length, nav: allNav });
  li.onclick = () => navigate(allNav);
  ul.appendChild(li);

  for (const root of state.roots) {
    const rootRow = treeRow({
      cls: 'root', label: root.name, dir: root.path, title: root.path,
      menu: () => [
        { label: 'Neues Projekt …', icon: 'newFolder', action: () => newProjectDialog(root.path) },
        { label: 'Projekt einfügen', icon: 'paste', action: () => paste(root.path, '') },
        null,
        { label: 'Im Explorer anzeigen', icon: 'folder', action: () => window.fl.openDir(root.path) },
        { label: 'Aus dem Launcher entfernen …', icon: 'trash', action: () => removeRoot(root) },
      ],
    });
    ul.appendChild(rootRow);

    for (const p of root.projects) {
      const key = `${root.path}|${p.name}`;
      const open = state.expanded.has(key);
      const f3d = state.files.filter((f) => f.library === root.path && f.project === p.name).length;
      const stl = state.stls.filter((f) => f.library === root.path && f.project === p.name).length;
      const pNav = { kind: 'project', lib: root.path, project: p.name };
      const row = treeRow({ cls: 'lvl1', caret: open, icon: 'folder', label: p.name, nav: pNav, dir: p.path, title: p.path,
        menu: () => projectMenu(root.path, p) });
      row.onclick = (e) => {
        // Klick auf den Pfeil klappt nur auf/zu, Klick auf den Namen öffnet das Projekt
        // Immer nur ein Projekt aufgeklappt: beim Öffnen die anderen schliessen
        if (e.target.classList.contains('caret')) {
          if (open) state.expanded.delete(key);
          else { state.expanded.clear(); state.expanded.add(key); }
          return renderTree();
        }
        state.expanded.clear();
        state.expanded.add(key);
        navigate(pNav);
      };
      ul.appendChild(row);
      if (!open) continue;
      for (const kind of ['f3d', 'stl']) {
        const nav = { kind, lib: root.path, project: p.name };
        const sub = treeRow({ cls: 'lvl2', icon: kind, label: kind, count: kind === 'f3d' ? f3d : stl, nav,
          dir: kind === 'f3d' ? p.f3dDir : p.stlDir,
          menu: () => [
            { label: 'Öffnen', icon: 'open', action: () => navigate(nav) },
            { label: 'Einfügen', icon: 'paste', action: () => paste(root.path, p.name) },
            null,
            { label: 'Im Explorer anzeigen', icon: 'folder', action: () => window.fl.openDir(kind === 'f3d' ? p.f3dDir : p.stlDir) },
          ] });
        sub.onclick = () => navigate(nav);
        ul.appendChild(sub);
      }
    }
    // Designs direkt im Arbeitsordner (ohne Projekt)
    const loose = state.files.filter((f) => f.library === root.path && !f.project).length;
    if (loose) {
      const nav = { kind: 'project', lib: root.path, project: '' };
      const row = treeRow({ cls: 'lvl1', icon: 'folder', label: 'Ohne Projekt', count: loose, nav, dir: root.path });
      row.onclick = () => navigate(nav);
      ul.appendChild(row);
    }
    if (!root.projects.length && !loose) {
      const m = document.createElement('li');
      m.className = 'muted';
      m.textContent = 'Noch keine Projekte';
      ul.appendChild(m);
    }
  }
}

function renderCrumb() {
  const n = state.nav;
  const parts = n.kind === 'all' ? ['Alle Designs']
    : [n.project || 'Ohne Projekt', ...(n.kind === 'f3d' || n.kind === 'stl' ? [n.kind] : [])];
  $('crumb').innerHTML = parts.map(esc).join('<span class="sep">›</span>');
  // Filter "In Arbeit / Ohne Vorschau" gibt es nur für Designs
  $('filterSeg').classList.toggle('hidden', n.kind === 'stl');
}

function renderWork() {
  const ul = $('workList');
  const docs = activeDocs();
  $('workCount').textContent = docs.length;
  ul.innerHTML = docs.length ? '' : '<li class="muted">Nichts geöffnet</li>';
  for (const d of docs) {
    const name = d.path.split(/[\\/]/).pop().replace(/\.f3d$/i, '');
    const li = document.createElement('li');
    li.title = d.path;
    li.menu = () => workMenu(d);
    const label = d.state === 'orphaned' ? 'verwaist' : d.modified ? 'geändert' : 'offen';
    li.innerHTML = `<span class="grow">${esc(name)}</span>
      <span class="work-state ${d.state === 'orphaned' ? 'orphaned' : ''}">${label}</span>`;
    li.onclick = () => {
      const f = state.files.find((x) => norm(x.path) === norm(d.path));
      if (f) select(f);
    };
    ul.appendChild(li);
  }
}

// ------------------------------------------------------------ Raster
function inNav(f) {
  const n = state.nav;
  if (n.kind === 'all') return true;
  return f.library === n.lib && f.project === n.project;
}

function visibleFiles() {
  const q = state.query.trim().toLowerCase();
  if (state.nav.kind === 'stl') {
    return state.stls.filter((f) => inNav(f) && (!q || `${f.name} ${f.model}`.toLowerCase().includes(q)));
  }
  return state.files.filter((f) => {
    if (!inNav(f)) return false;
    if (q && !(`${f.name} ${f.folder}`.toLowerCase().includes(q))) return false;
    if (state.filter === 'work') return !!workEntry(f);
    if (state.filter === 'nopreview') return !f.thumb || f.previewStale;
    return true;
  });
}

function renderGrid() {
  renderCrumb();
  const grid = $('grid');
  const files = visibleFiles();
  const noLib = !state.settings.folders.length;
  $('empty').classList.toggle('hidden', !noLib);
  grid.classList.toggle('hidden', noLib);
  grid.innerHTML = '';
  for (const f of files) {
    const card = document.createElement('div');
    card.file = f;
    card.className = `card ${state.selected && state.selected.path === f.path ? 'selected' : ''}`;
    if (f.isStl) {
      card.innerHTML = `
        <div class="card-body">
          <div class="card-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="card-sub">${esc(f.model)} · ${fmtSize(f.size)}</div>
        </div>
        <div class="thumb"><div class="ph stl">${CUBE_SVG}<span>STL</span></div></div>`;
      card.onclick = () => select(f);
      card.ondblclick = () => window.fl.openFile(f.path);
    } else {
      const w = workEntry(f);
      const tags = [];
      if (w) tags.push(w.state === 'orphaned' ? '<span class="tag orphaned">verwaist</span>' : '<span class="tag work">In Arbeit</span>');
      if (f.previewStale) tags.push('<span class="tag stale">Vorschau alt</span>');
      card.innerHTML = `
        <div class="card-body">
          <div class="card-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="card-sub">${esc(state.nav.kind === 'all' && f.project ? f.project + ' · ' : '')}${fmtDate(f.mtime)}</div>
        </div>
        <div class="thumb">
          ${f.thumb ? `<img src="${esc(f.thumb)}" loading="lazy" alt="">` : `<div class="ph">${CUBE_SVG}<span>Keine Vorschau</span></div>`}
          <div class="card-tags">${tags.join('')}</div>
        </div>`;
      card.onclick = () => select(f);
      card.ondblclick = () => openInFusion(f);
    }
    grid.appendChild(card);
  }
  $('statusCount').textContent = state.nav.kind === 'stl'
    ? `${files.length} STL-Datei${files.length === 1 ? '' : 'en'}` : `${files.length} Design${files.length === 1 ? '' : 's'}`;
  updateCommands();
  if (!noLib && !files.length) {
    const msg = state.nav.kind === 'stl' ? 'Noch keine STL-Dateien. Wähle ein Design und klicke «Körper als STL exportieren».'
      : 'Keine Designs gefunden.';
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><p>${msg}</p></div>`;
  }
}

// ------------------------------------------------------------ Spalten
// Feste Spaltenzahl, berechnet für den Zustand MIT offenem Detail-Panel.
// So bleibt die Anordnung beim Ein-/Ausfahren gleich – die Kacheln werden
// nur fliessend breiter/schmaler, statt dass Spalten wegfallen.
const CARD_MIN = 176, GRID_GAP = 10, GRID_PAD = 24, DETAIL_W = 320;
function updateColumns() {
  const side = document.querySelector('.sidebar').offsetWidth;
  const avail = window.innerWidth - side - DETAIL_W - GRID_PAD;
  const n = Math.max(1, Math.floor((avail + GRID_GAP) / (CARD_MIN + GRID_GAP)));
  $('grid').style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
}

// ------------------------------------------------------------ Detail
function select(f) {
  state.selected = f;
  renderGrid();
  renderDetail(true);
}

function deselect() {
  if (!state.selected) return;
  state.selected = null;
  renderGrid();
  renderDetail(false);
}

async function renderDetail(loadViewer) {
  const f = state.selected;
  const panel = $('detail');
  // Panel fährt per CSS-Übergang ein/aus; der alte Inhalt bleibt beim Ausfahren stehen
  if (!f) { panel.classList.remove('open'); return; }
  const wasOpen = panel.classList.contains('open');
  panel.classList.add('open');
  if (loadViewer && wasOpen) {
    // Modellwechsel bei offenem Panel: Inhalt kurz einblenden
    panel.classList.remove('swap');
    void panel.offsetWidth;
    panel.classList.add('swap');
  }
  panel.classList.toggle('is-stl', !!f.isStl);
  $('dName').textContent = f.name;
  $('dPath').textContent = f.path;
  renderDetailInfo();

  if (!loadViewer) return;
  if (viewer === null) {
    try { viewer = new Viewer($('viewer')); } catch (err) { viewer = false; console.warn('3D-Viewer nicht verfügbar', err); }
  }
  if (viewer) viewer.clear();
  $('viewer').classList.add('hidden');
  $('detailThumb').classList.add('hidden');
  $('viewerHint').classList.add('hidden');
  $('viewerEmpty').classList.add('hidden');

  const model = f.isStl ? f.path : f.preview;
  if (model && viewer) {
    const buf = await window.fl.readPreview(model);
    if (state.selected !== f) return;
    if (buf && viewer.load(buf)) {
      $('viewer').classList.remove('hidden');
      $('viewerHint').classList.remove('hidden');
      viewer.resize();
      return;
    }
  }
  if (!f.isStl && f.thumb) {
    $('detailThumb').src = f.thumb;
    $('detailThumb').classList.remove('hidden');
  } else {
    $('viewerEmpty').classList.remove('hidden');
  }
}

function renderDetailInfo() {
  const f = state.selected;
  if (!f) return;
  $('dDate').textContent = fmtDate(f.mtime);
  $('dSize').textContent = fmtSize(f.size);
  if (f.isStl) {
    $('dModel').textContent = f.model;
    $('dProject').textContent = f.project || 'Ohne Projekt';
    return;
  }
  const w = workEntry(f);
  $('dHistory').textContent = f.history ? `${f.history} lokal` : '–';
  $('dStl').textContent = f.stlCount ? `${f.stlCount} im Ordner stl` : '–';
  $('aStlFolder').classList.toggle('hidden', !f.stlCount);
  $('dWriteback').textContent = w && w.lastWriteback
    ? `${fmtDate(w.lastWriteback * 1000)} (${w.lastWritebackReason || ''})` : '–';

  const badges = [];
  if (w && w.state === 'open') badges.push('<span class="tag work">In Fusion geöffnet</span>');
  if (w && w.state === 'orphaned') badges.push('<span class="tag orphaned">Cloud-Arbeitskopie aus früherer Sitzung</span>');
  if (f.previewStale) badges.push('<span class="tag stale">Vorschau veraltet</span>');
  $('dBadges').innerHTML = badges.join('');

  $('aOpen').textContent = w && w.state === 'open' ? 'In Fusion anzeigen'
    : w && w.state === 'orphaned' ? 'Arbeitskopie wiederherstellen' : 'In Fusion öffnen';
  $('aWriteback').classList.toggle('hidden', !(w && w.state === 'open'));
  $('aDiscard').classList.toggle('hidden', !(w && w.state === 'orphaned'));
  $('aHistory').classList.toggle('hidden', !f.history);

  const busy = state.busy.has(f.path);
  for (const id of ['aOpen', 'aStl', 'aPreview', 'aWriteback', 'aDiscard', 'aDelete']) $(id).disabled = busy;
}

// ------------------------------------------------------------ Neues Projekt
function newProjectDialog(lib) {
  if (!state.roots.length) return toast('Zuerst einen Arbeitsordner hinzufügen.', 'err');
  const sel = $('projectRoot');
  sel.innerHTML = state.roots.map((r) => `<option value="${esc(r.path)}">${esc(r.name)}</option>`).join('');
  if (lib || state.nav.lib) sel.value = lib || state.nav.lib;
  $('projectRootWrap').classList.toggle('hidden', state.roots.length < 2);
  $('projectName').value = '';
  $('dlgProject').showModal();
  $('projectName').focus();
}

async function submitNewProject(e) {
  e.preventDefault();
  const root = $('projectRoot').value;
  const r = await window.fl.createProject(root, $('projectName').value);
  if (!r.ok) return toast(r.error, 'err');
  $('dlgProject').close();
  state.expanded.clear();
  state.expanded.add(`${root}|${r.name}`);
  state.nav = { kind: 'f3d', lib: root, project: r.name };
  await reload();
  toast(`Projekt «${r.name}» angelegt.`, 'ok');
}

// ------------------------------------------------------------ Aktionen
async function withBusy(f, text, fn) {
  state.busy.add(f.path);
  renderDetailInfo();
  if (text) toast(text);
  try { return await fn(); } finally {
    state.busy.delete(f.path);
    renderDetailInfo();
  }
}

async function ensureFusion() {
  if (state.bridge.online) return true;
  const res = await window.fl.bridge('status');
  if (res.ok) { setBridge(true, res.docs); return true; }
  toast('Fusion wird gestartet … das kann eine Minute dauern.');
  const l = await window.fl.launchFusion();
  if (!l.ok) { toast(l.error, 'err'); return false; }
  for (let i = 0; i < 60; i++) {           // max. ~3 Minuten warten
    await new Promise((r) => setTimeout(r, 3000));
    const s = await window.fl.bridge('status');
    if (s.ok) { setBridge(true, s.docs); return true; }
  }
  toast('Fusion wurde gestartet, aber das Bridge-Add-in meldet sich nicht. Ist es aktiviert?', 'err');
  return false;
}

async function openInFusion(f) {
  if (!(await ensureFusion())) return;
  await withBusy(f, `«${f.name}» wird in Fusion geöffnet …`, async () => {
    const res = await call('open', { path: f.path });
    if (res.ok) {
      const msg = { opened: 'Geöffnet – Arbeitskopie liegt im Workspace-Projekt.', activated: 'In Fusion angezeigt.', recovered: 'Arbeitskopie wiederhergestellt.' };
      toast(msg[res.action] || 'Geöffnet.', 'ok');
    }
  });
  pollBridge();
}

// Jeder Körper wird einzeln als Netz exportiert (wie "Als Netz exportieren" in Fusion)
// nach  <Projekt>\stl\<Modell>\ – Dateiname = Projekt (bei mehreren Körpern Projekt_Körper)
async function exportStl(f) {
  if (!(await ensureFusion())) return;
  const outDir = await window.fl.stlDir(f.path);
  await withBusy(f, 'Körper werden als STL exportiert …', async () => {
    const res = await call('export-stl', { path: f.path, outDir, quality: state.settings.stlQuality });
    if (res.ok) {
      const n = (res.files || []).length;
      toast(`${n} Körper exportiert${(res.failed || []).length ? ` (${res.failed.length} fehlgeschlagen)` : ''}: ${n === 1 ? res.files[0].split(/[\\/]/).pop() : `stl\\${f.name}`}`, 'ok');
    }
  });
  reload();
}

async function makePreview(f, quiet) {
  if (!(await ensureFusion())) return false;
  const res = await withBusy(f, quiet ? null : 'Vorschau wird erzeugt …', () => call('previews', { path: f.path }));
  if (res && res.ok && !quiet) toast('Vorschau aktualisiert.', 'ok');
  return res && res.ok;
}

async function batchPreviews() {
  if (state.batch) return;
  const todo = state.files.filter((f) => (!f.thumb || f.previewStale) && !workEntry(f));
  if (!todo.length) return toast('Alle Vorschauen sind aktuell.', 'ok');
  if (!(await ensureFusion())) return;
  state.batch = true;
  let n = 0, good = 0;
  for (const f of todo) {
    $('statusSel').textContent = `Vorschau ${++n} von ${todo.length} wird erzeugt …`;
    const ok = await makePreview(f, true);
    if (ok) good++;
    else if (!state.bridge.online) break;
  }
  state.batch = false;
  toast(`${good} Vorschauen erzeugt.`, 'ok');
  reload();
}

async function newDesign() {
  // im gewählten Projekt anlegen (Unterordner f3d, falls vorhanden)
  const p = state.nav.project ? projectInfo(state.nav.lib, state.nav.project) : null;
  const folder = p ? p.f3dDir : (state.nav.lib || state.settings.folders[0]);
  const file = await window.fl.newFileDialog(folder);
  if (!file) return;
  if (!(await ensureFusion())) return;
  const res = await call('new', { path: file });
  if (res.ok) toast('Neues Design angelegt und in Fusion geöffnet.', 'ok');
  pollBridge();
  reload();
}

// ------------------------------------------------------------ Löschen / Umbenennen / Kopieren
/** Führt fn aus und zeigt Fehler aus dem Rust-Teil als Meldung. */
async function attempt(fn) {
  try { return (await fn()) ?? true; } catch (e) { toast(String(e), 'err'); return null; }
}

/** Dateien, die noch in Fusion offen sind, nicht anfassen: das Add-in würde sie sonst neu anlegen. */
async function inUse(match) {
  if ([...state.busy].some((p) => match(norm(p)))) { toast('Für diese Datei läuft gerade eine Aktion.', 'err'); return true; }
  let docs = state.bridge.docs;
  const res = await window.fl.bridge('status');
  if (res.ok) { setBridge(true, res.docs); docs = res.docs; }
  const hit = docs.find((d) => match(norm(d.path)));
  if (!hit) return false;
  const name = hit.path.split(/[\\/]/).pop().replace(/\.f3d$/i, '');
  toast(hit.state === 'orphaned'
    ? `Von «${name}» gibt es noch eine Cloud-Arbeitskopie. Zuerst wiederherstellen oder verwerfen.`
    : `«${name}» ist in Fusion geöffnet. Zuerst dort schliessen.`, 'err');
  return true;
}
const isFile = (f) => (p) => p === norm(f.path);
const isInside = (dir) => (p) => p.startsWith(`${norm(dir).replace(/\\+$/, '')}\\`);

async function deleteFile(f) {
  if (!f || await inUse(isFile(f))) return;
  const r = await ask({
    title: f.isStl ? 'STL-Datei löschen' : 'Design löschen',
    text: `«${f.name}» in den Papierkorb verschieben?`,
    check: !f.isStl && f.stlCount ? { label: `Auch die ${f.stlCount === 1 ? 'exportierte STL-Datei' : `${f.stlCount} exportierten STL-Dateien`} löschen` } : null,
    note: !f.isStl && f.history ? 'Die Vorschau und die älteren Versionen werden mit verschoben.' : '',
    ok: 'Löschen', danger: true,
  });
  if (!r) return;
  if (!(await attempt(() => window.fl.deleteFile(f.path, r.checked)))) return reload();
  state.selected = null;
  await reload();
  toast(`«${f.name}» ist im Papierkorb.`, 'ok');
}

async function deleteProject(lib, p) {
  if (await inUse(isInside(p.path))) return;
  const here = (f) => f.library === lib && f.project === p.name;
  const n = state.files.filter(here).length, m = state.stls.filter(here).length;
  const r = await ask({
    title: 'Projekt löschen',
    text: `Projekt «${p.name}» mit ${n} Design${n === 1 ? '' : 's'} und ${m} STL-Datei${m === 1 ? '' : 'en'} in den Papierkorb verschieben?`,
    note: `Verschoben wird der ganze Ordner, auch andere Dateien darin: ${p.path}`,
    ok: 'Projekt löschen', danger: true,
  });
  if (!r) return;
  if (!(await attempt(() => window.fl.deleteProject(p.path)))) return reload();
  state.selected = null;
  state.nav = { kind: 'all' };
  await reload();
  toast(`Projekt «${p.name}» ist im Papierkorb.`, 'ok');
}

async function renameFile(f) {
  if (!f || await inUse(isFile(f))) return;
  const r = await ask({ title: 'Umbenennen', input: { label: 'Neuer Name', value: f.name }, ok: 'Umbenennen' });
  if (!r || r.value.trim() === f.name) return;
  const path = await attempt(() => window.fl.renameFile(f.path, r.value));
  if (!path) return;
  if (state.selected && state.selected.path === f.path) state.selected = { ...f, path };
  await reload();
  renderDetail(true);
}

async function renameProject(lib, p) {
  if (await inUse(isInside(p.path))) return;
  const r = await ask({ title: 'Projekt umbenennen', input: { label: 'Neuer Name', value: p.name }, ok: 'Umbenennen' });
  if (!r || r.value.trim() === p.name) return;
  const path = await attempt(() => window.fl.renameProject(p.path, r.value));
  if (!path) return;
  const name = path.split(/[\\/]/).pop();
  state.selected = null;
  state.expanded.clear();
  state.expanded.add(`${lib}|${name}`);
  state.nav = { kind: 'project', lib, project: name };
  reload();
}

async function copyPath(path, name) {
  if (await attempt(() => window.fl.copyFiles([path]))) toast(`«${name}» kopiert.`);
}

async function copyText(text) {
  if (await attempt(() => window.fl.writeText(text))) toast('Pfad kopiert.');
}

async function duplicate(f) {
  const path = await attempt(() => window.fl.duplicateFile(f.path));
  if (path) showNew(f, path);
}

async function paste(lib, project) {
  if (!lib) {
    return toast('Zuerst links das Projekt wählen, in das eingefügt werden soll.', 'err');
  }
  const out = await attempt(() => window.fl.pasteFiles(lib, project));
  if (!out) return;
  const last = out[out.length - 1];
  const isStl = /\.stl$/i.test(last);
  if (isStl || /\.f3d$/i.test(last)) {
    state.nav = project ? { kind: isStl ? 'stl' : 'f3d', lib, project } : state.nav;
    if (project) { state.expanded.clear(); state.expanded.add(`${lib}|${project}`); }
    await showNew({ isStl }, last);
  } else {
    state.selected = null;
    state.nav = { kind: 'project', lib, project: last.split(/[\\/]/).pop() };
    await reload();
  }
  toast(out.length === 1 ? 'Eingefügt.' : `${out.length} Elemente eingefügt.`, 'ok');
}

/** Nach dem Kopieren neu einlesen und die neue Datei auswählen. */
async function showNew(like, path) {
  state.selected = { isStl: like.isStl, path, name: '' };
  const want = state.selected;
  await reload();
  if (state.selected && state.selected !== want) renderDetail(true);
  const card = $('grid').querySelector('.card.selected');
  if (card) card.scrollIntoView({ block: 'nearest' });
}

async function removeRoot(root) {
  if (!(await ask({ title: 'Arbeitsordner entfernen', text: `«${root.name}» aus dem Launcher entfernen?`, note: 'Die Dateien bleiben unverändert auf der Festplatte.', ok: 'Entfernen' }))) return;
  state.settings = await window.fl.removeFolder(root.path);
  state.nav = { kind: 'all' };
  await reload();
  renderSettings();
}

async function discard(path) {
  const r = await ask({ title: 'Cloud-Arbeitskopie verwerfen', text: 'Cloud-Arbeitskopie löschen? Ungesicherte Änderungen darin gehen verloren.', note: 'Die lokale Datei bleibt erhalten.', ok: 'Verwerfen', danger: true });
  if (!r) return;
  const res = await call('discard', { path });
  if (res.ok) toast('Arbeitskopie verworfen.', 'ok');
  pollBridge();
}

async function writeback(path) {
  const r = await call('writeback', path ? { path } : {});
  if (r.ok) toast(path ? 'Lokale Datei aktualisiert.' : `${r.written.length} Datei(en) zurückgeschrieben.`, 'ok');
  pollBridge();
}

async function refreshPreview(f) {
  if (await makePreview(f)) { await reload(); renderDetail(true); }
}

// ------------------------------------------------------------ Rechtsklick-Menüs
const openFileOrDesign = (f) => (f.isStl ? window.fl.openFile(f.path).catch((e) => toast(String(e), 'err')) : openInFusion(f));

function fileMenu(f) {
  const w = !f.isStl && workEntry(f);
  return [
    { label: f.isStl ? 'Mit Standardprogramm öffnen' : 'In Fusion öffnen', icon: 'open', key: 'Enter', action: () => openFileOrDesign(f) },
    ...(f.isStl ? [] : [
      { label: 'Körper als STL exportieren', icon: 'stl', key: 'Ctrl+E', action: () => exportStl(f) },
      { label: 'Vorschau aktualisieren', icon: 'refresh', action: () => refreshPreview(f) },
    ]),
    ...(w && w.state === 'open' ? [{ label: 'Jetzt zurückschreiben', icon: 'save', action: () => writeback(f.path) }] : []),
    null,
    { label: 'Kopieren', icon: 'copy', key: 'Ctrl+C', action: () => copyPath(f.path, f.name) },
    { label: 'Einfügen', icon: 'paste', key: 'Ctrl+V', action: () => paste(f.library, f.project) },
    { label: 'Duplizieren', key: 'Ctrl+D', action: () => duplicate(f) },
    { label: 'Pfad kopieren', key: 'Ctrl+Shift+C', action: () => copyText(f.path) },
    { label: 'Umbenennen …', icon: 'rename', key: 'F2', action: () => renameFile(f) },
    null,
    { label: 'Im Explorer anzeigen', icon: 'folder', action: () => window.fl.showInFolder(f.path) },
    { label: 'Löschen …', icon: 'trash', key: 'Delete', danger: true, action: () => deleteFile(f) },
  ];
}

function projectMenu(lib, p) {
  return [
    { label: 'Öffnen', icon: 'open', action: () => navigate({ kind: 'project', lib, project: p.name }) },
    { label: 'Neues Design …', icon: 'plus', action: () => { navigate({ kind: 'project', lib, project: p.name }); newDesign(); } },
    null,
    { label: 'Kopieren', icon: 'copy', action: () => copyPath(p.path, p.name) },
    { label: 'Einfügen', icon: 'paste', action: () => paste(lib, p.name) },
    { label: 'Pfad kopieren', action: () => copyText(p.path) },
    { label: 'Umbenennen …', icon: 'rename', action: () => renameProject(lib, p) },
    null,
    { label: 'Im Explorer anzeigen', icon: 'folder', action: () => window.fl.openDir(p.path) },
    { label: 'Projekt löschen …', icon: 'trash', danger: true, action: () => deleteProject(lib, p) },
  ];
}

function workMenu(d) {
  const f = state.files.find((x) => norm(x.path) === norm(d.path));
  return [
    { label: d.state === 'orphaned' ? 'Arbeitskopie wiederherstellen' : 'In Fusion anzeigen', icon: 'open',
      action: () => openInFusion(f || { path: d.path, name: d.path.split(/[\\/]/).pop() }) },
    ...(d.state === 'orphaned'
      ? [{ label: 'Cloud-Arbeitskopie verwerfen …', icon: 'trash', danger: true, action: () => discard(d.path) }]
      : [{ label: 'Jetzt zurückschreiben', icon: 'save', action: () => writeback(d.path) }]),
    null,
    { label: 'Im Explorer anzeigen', icon: 'folder', action: () => window.fl.showInFolder(d.path) },
  ];
}

const emptyMenu = () => [
  { label: 'Neues Design …', icon: 'plus', key: 'Ctrl+N', action: newDesign },
  { label: 'Neues Projekt …', icon: 'newFolder', key: 'Ctrl+Shift+N', action: () => newProjectDialog() },
  null,
  { label: 'Einfügen', icon: 'paste', key: 'Ctrl+V', disabled: !state.nav.lib, action: pasteHere },
  { label: 'Aktualisieren', icon: 'refresh', key: 'F5', action: reload },
];

function onContext(e) {
  const card = e.target.closest('.card');
  const row = e.target.closest('.trow, .work-list li');
  if (card) {
    const f = card.file;
    if (!state.selected || state.selected.path !== f.path) select(f);
    openMenu(fileMenu(f), e.clientX, e.clientY);
  } else if (row && row.menu) {
    row.classList.add('ctx');
    openMenu(row.menu(), e.clientX, e.clientY, { onClose: () => row.classList.remove('ctx') });
  } else if (e.target.closest('.detail') && state.selected) {
    openMenu(fileMenu(state.selected), e.clientX, e.clientY);
  } else if (e.target.closest('.main, .sidebar')) {
    openMenu(emptyMenu(), e.clientX, e.clientY);
  }
}

// ------------------------------------------------------------ Befehle (Menüleiste, Symbolleiste, Tastatur)
const currentProject = () => (state.nav.kind === 'project' && state.nav.project ? projectInfo(state.nav.lib, state.nav.project) : null);
const pasteHere = () => paste(state.nav.lib, state.nav.project || '');
// Befehle gelten für die gewählte Datei, sonst für das links gewählte Projekt
const target = (file, project) => {
  if (state.selected) return file(state.selected);
  const p = currentProject();
  if (p) return project(state.nav.lib, p);
};
const cmd = {
  open: () => state.selected && openFileOrDesign(state.selected),
  stl: () => state.selected && !state.selected.isStl && exportStl(state.selected),
  copy: () => target((f) => copyPath(f.path, f.name), (_, p) => copyPath(p.path, p.name)),
  rename: () => target(renameFile, renameProject),
  remove: () => target(deleteFile, deleteProject),
};

function menus() {
  const f = state.selected, any = !!(f || currentProject()), design = !!f && !f.isStl;
  const setFilter = (v) => ({ label: { all: 'Alle Designs', work: 'Nur in Arbeit', nopreview: 'Nur ohne Vorschau' }[v], checked: state.filter === v, action: () => applyFilter(v) });
  return {
    Datei: [
      { label: 'Neues Design …', icon: 'plus', key: 'Ctrl+N', action: newDesign },
      { label: 'Neues Projekt …', icon: 'newFolder', key: 'Ctrl+Shift+N', action: () => newProjectDialog() },
      { label: 'Arbeitsordner hinzufügen …', icon: 'folder', action: addFolder },
      null,
      { label: f && f.isStl ? 'Mit Standardprogramm öffnen' : 'In Fusion öffnen', icon: 'open', key: 'Enter', disabled: !f, action: cmd.open },
      { label: 'Körper als STL exportieren', icon: 'stl', key: 'Ctrl+E', disabled: !design, action: cmd.stl },
      { label: 'Im Explorer anzeigen', disabled: !any, action: () => target((x) => window.fl.showInFolder(x.path), (_, p) => window.fl.openDir(p.path)) },
      null,
      { label: 'Einstellungen …', icon: 'settings', key: 'Ctrl+,', action: openSettings },
      { label: 'Beenden', key: 'Alt+F4', action: () => window.fl.window.close() },
    ],
    Bearbeiten: [
      { label: 'Kopieren', icon: 'copy', key: 'Ctrl+C', disabled: !any, action: cmd.copy },
      { label: 'Einfügen', icon: 'paste', key: 'Ctrl+V', disabled: !state.nav.lib, action: pasteHere },
      { label: 'Duplizieren', key: 'Ctrl+D', disabled: !f, action: () => duplicate(f) },
      null,
      { label: 'Umbenennen …', icon: 'rename', key: 'F2', disabled: !any, action: cmd.rename },
      { label: 'Löschen …', icon: 'trash', key: 'Delete', disabled: !any, danger: true, action: cmd.remove },
      null,
      { label: 'Suchen', key: 'Ctrl+F', action: focusSearch },
    ],
    Ansicht: [
      setFilter('all'), setFilter('work'), setFilter('nopreview'),
      null,
      { label: 'Aktualisieren', key: 'F5', action: reload },
    ],
    Fusion: [
      { label: 'Fusion starten', disabled: state.bridge.online, action: startFusion },
      { label: 'Alle offenen Dateien zurückschreiben', icon: 'save', disabled: !activeDocs().some((d) => d.state === 'open'), action: () => writeback() },
      { label: 'Fehlende Vorschauen erzeugen', icon: 'refresh', disabled: !!state.batch, action: batchPreviews },
    ],
  };
}

function updateCommands() {
  const f = state.selected, any = !!(f || currentProject());
  $('tOpen').disabled = !f;
  $('tStl').disabled = !f || !!f.isStl;
  $('tCopy').disabled = $('tRename').disabled = $('tDelete').disabled = !any;
  $('tPaste').disabled = !state.nav.lib;
  if (!state.batch) $('statusSel').textContent = f ? `${f.name}, ${fmtSize(f.size)}` : '';
}

function applyFilter(v) {
  state.filter = v;
  $('filterSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.dataset.filter === v));
  renderGrid();
}
function focusSearch() { $('search').focus(); $('search').select(); }

async function addFolder() {
  state.settings = await window.fl.addFolder();
  await reload();
  renderSettings();
}
async function startFusion() {
  const r = await window.fl.launchFusion();
  toast(r.ok ? 'Fusion wird gestartet …' : r.error, r.ok ? '' : 'err');
}

function renderSettings() {
  $('selQuality').value = state.settings.stlQuality;
  $('setFusion').value = state.settings.fusionPath || '';
  const ul = $('setFolders');
  ul.innerHTML = state.roots.length ? '' : '<li class="muted">Noch kein Arbeitsordner</li>';
  for (const r of state.roots) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow">${esc(r.path)}</span><button class="btn btn-small">Entfernen</button>`;
    li.querySelector('button').onclick = () => removeRoot(r);
    ul.appendChild(li);
  }
}
function openSettings() { renderSettings(); $('dlgSettings').showModal(); }

/** Pfeiltasten: Auswahl im Raster bewegen */
function moveSelection(key) {
  const files = visibleFiles();
  if (!files.length) return;
  const cols = getComputedStyle($('grid')).gridTemplateColumns.split(' ').length;
  const i = files.findIndex((f) => state.selected && f.path === state.selected.path);
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: -i, End: files.length - 1 - i }[key];
  const to = i < 0 ? 0 : i + step;
  if (to < 0 || to >= files.length || to === i) return;
  select(files[to]);
  $('grid').querySelector('.card.selected').scrollIntoView({ block: 'nearest' });
}

function onKey(e) {
  const k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey;
  if (ctrl && k === 'f') return focusSearch();
  if (ctrl && k === 'n') return e.shiftKey ? newProjectDialog() : newDesign();
  if (ctrl && k === ',') return openSettings();
  if (k === 'f5' || (ctrl && k === 'r')) return reload();
  if (isTyping(document.activeElement)) {
    if (k === 'escape') document.activeElement.blur();
    return;
  }
  if (e.repeat && !k.startsWith('arrow')) return;
  if (ctrl && k === 'c') return e.shiftKey ? state.selected && copyText(state.selected.path) : cmd.copy();
  if (ctrl && k === 'v') return pasteHere();
  if (ctrl && k === 'd') return state.selected && duplicate(state.selected);
  if (ctrl && k === 'e') return cmd.stl();
  if (ctrl || e.altKey) return;
  if (k === 'f2') return cmd.rename();
  if (k === 'delete') return cmd.remove();
  if (k === 'escape') return deselect();
  if (k === 'enter' && document.activeElement.tagName !== 'BUTTON') return cmd.open();
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) { e.preventDefault(); moveSelection(e.key); }
}

// ------------------------------------------------------------ Start
async function init() {
  state.settings = await window.fl.getSettings();

  const tool = (id, icon, label) => { $(id).innerHTML = ICON[icon] + (label ? `<span>${label}</span>` : ''); };
  tool('btnNew', 'plus', 'Neues Design');
  tool('btnNewProject', 'newFolder', 'Neues Projekt');
  tool('tOpen', 'open', 'Öffnen');
  tool('tStl', 'stl', 'STL exportieren');
  tool('tCopy', 'copy'); tool('tPaste', 'paste'); tool('tRename', 'rename'); tool('tDelete', 'trash');
  $('btnNew').onclick = newDesign;
  $('btnNewProject').onclick = () => newProjectDialog();
  $('tOpen').onclick = cmd.open;
  $('tStl').onclick = cmd.stl;
  $('tCopy').onclick = cmd.copy;
  $('tPaste').onclick = pasteHere;
  $('tRename').onclick = cmd.rename;
  $('tDelete').onclick = cmd.remove;

  initShell({ menus, onContext, onKey });

  $('btnAddFolder').onclick = $('btnEmptyAdd').onclick = addFolder;
  $('btnLaunchFusion').onclick = startFusion;
  $('btnPickFusion').onclick = async () => { state.settings = await window.fl.pickFusionExe(); renderSettings(); };
  $('selQuality').onchange = async (e) => {
    state.settings = await window.fl.setSettings({ stlQuality: e.target.value });
  };
  $('search').oninput = (e) => { state.query = e.target.value; renderGrid(); };
  for (const b of $('filterSeg').querySelectorAll('button')) b.onclick = () => applyFilter(b.dataset.filter);
  $('projectForm').onsubmit = submitNewProject;
  for (const b of document.querySelectorAll('dialog [data-close]')) b.onclick = () => b.closest('dialog').close();
  // Klick ins Leere (neben den Kacheln) -> zurück zur Hauptansicht
  $('grid').onclick = (e) => { if (!e.target.closest('.card')) deselect(); };

  const sel = (fn) => () => state.selected && fn(state.selected);
  $('aOpen').onclick = $('aOpenStl').onclick = cmd.open;
  $('aStl').onclick = cmd.stl;
  $('aPreview').onclick = sel(refreshPreview);
  $('aShow').onclick = sel((f) => window.fl.showInFolder(f.path));
  $('aDelete').onclick = sel(deleteFile);
  $('aStlFolder').onclick = sel((f) => window.fl.openStlFolder(f.path));
  $('aHistory').onclick = sel((f) => window.fl.openHistory(f.path));
  $('aWriteback').onclick = sel((f) => writeback(f.path));
  $('aDiscard').onclick = sel((f) => discard(f.path));

  $('detail').addEventListener('transitionend', (e) => {
    if (e.propertyName !== 'width') return;
    if (viewer) viewer.resize();
    // gewählte Kachel nach dem Einfahren sichtbar halten
    const sel = $('grid').querySelector('.card.selected');
    if (sel) sel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  updateColumns();
  window.addEventListener('resize', updateColumns);

  window.fl.onLibraryChanged(() => reload().then(() => state.selected && renderDetail(true)));

  await reload();
  await pollBridge();
  setInterval(pollBridge, 4000);
}

init();
