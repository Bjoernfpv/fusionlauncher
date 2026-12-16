// Fusion Launcher – Bibliothek: Projektbaum, Raster/Liste, Detailbereich, Befehle.
import {
  $, STATUS, activeDocs, allTags, attempt, baseName, byPath, call, ensureFusion, esc, everything, fmtDate, fmtDims, fmtSize, inUse,
  isDesign, isInside, isOneOf, kindOf, norm, projectInfo, runBatch, save, selection, setBridge, state, statusLabel, toast, ui, withBusy, workEntry,
} from './app.js';
import { initDnd } from './dnd.js';
import { designInSlicer, exportDialog, exportMany, exportStl, openInSlicer, printDialog, renderPrints } from './exports.js';
import { locale, n, setLang, t, translateDom, lang } from './i18n.js';
import { about, applyTheme, checkUpdate, errorReport, intro, openSettings, storageDialog, updateDialog } from './settings.js';
import { ICON, ask, initShell, isTyping, openMenu } from './shell.js';
import { snapshot, versionsDialog } from './versions.js';
import { initViewPane, openFull, resizeView, showModel, viewKey } from './viewpane.js';
import { ThumbMaker } from './viewer.js';

window.addEventListener('error', (e) => window.fl.logError(`${e.message} ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => window.fl.logError(`Promise: ${e.reason && (e.reason.stack || e.reason)}`));

const BIG = { f3d: ICON.cube, stl: ICON.layers, other: ICON.file };

// ------------------------------------------------------------ Laden
let viewed = null;            // welches Modell der Viewer zeigt (Pfad + Stand)
const viewKeyOf = (f) => (f ? `${f.path}|${f.isStl || f.isOther ? f.mtime : f.previewMtime}` : null);

async function reload() {
  const res = await attempt(() => window.fl.scan());
  if (!res) return;
  Object.assign(state, { files: res.files, stls: res.stls, others: res.others, roots: res.roots });
  // Navigation zurücksetzen, falls Projekt/Ordner verschwunden ist
  const v = state.nav;
  if (v.lib && !state.roots.some((r) => r.path === v.lib)) state.nav = { kind: 'all' };
  else if (v.project && !projectInfo(v.lib, v.project)) state.nav = { kind: 'all' };
  const have = new Map(everything().map((f) => [norm(f.path), f]));
  state.sel = new Set([...state.sel].map((p) => have.get(norm(p))?.path).filter(Boolean));
  if (state.selected) state.selected = have.get(norm(state.selected.path)) || null;
  if (state.selected) state.sel.add(state.selected.path);
  renderTree();
  renderGrid();
  // den Viewer nur neu laden, wenn sich das Modell wirklich geändert hat
  renderDetail(!!state.selected && viewed !== viewKeyOf(state.selected));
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
  renderDetailInfo();
}

// ------------------------------------------------------------ Projektbaum
const sameNav = (a, b) => a.kind === b.kind && a.lib === b.lib && a.project === b.project;

function navigate(nav) {
  state.nav = nav;
  state.selected = null;
  state.sel.clear();
  renderTree();
  renderGrid();
  renderDetail(false);
  $('grid').scrollTop = 0;
}

function treeRow({ cls, caret, icon, label, count, nav, dir, title, menu, drop }) {
  const li = document.createElement('li');
  li.menu = menu;                       // Einträge für den Rechtsklick
  li.drop = drop;                       // Ziel beim Ziehen und Ablegen
  li.className = `trow ${cls || ''} ${nav && sameNav(nav, state.nav) ? 'active' : ''}`;
  if (title) li.title = title;
  li.innerHTML = `${caret === undefined ? '' : `<span class="caret ${caret ? 'open' : ''}">▶</span>`}
    ${icon ? `<span class="ico">${ICON[icon]}</span>` : ''}<span class="grow">${esc(label)}</span>
    ${dir ? `<button class="tbtn" tabindex="-1" title="${esc(t('Im Explorer anzeigen'))}">${ICON.open}</button>` : ''}
    ${count !== undefined ? `<span class="cnt">${count}</span>` : ''}`;
  if (dir) li.querySelector('.tbtn').onclick = (e) => { e.stopPropagation(); attempt(() => window.fl.openDir(dir)); };
  return li;
}

const KINDS = { f3d: { icon: 'cube', list: () => state.files }, stl: { icon: 'layers', list: () => state.stls }, files: { icon: 'file', list: () => state.others } };
const kindLabel = (k) => (k === 'files' ? t('Dateien') : k);

function renderTree() {
  const ul = $('tree');
  ul.innerHTML = '';
  if (!state.settings.folders.length) {
    ul.innerHTML = `<li class="muted">${esc(t('Noch kein Arbeitsordner'))}</li>`;
    return;
  }
  const top = (kind, icon, label, count) => {
    const nav = { kind };
    const li = treeRow({ icon, label, count, nav });
    li.onclick = () => navigate(nav);
    ul.appendChild(li);
  };
  top('all', 'grid', t('Alle Designs'), state.files.length);
  top('fav', 'star', t('Favoriten'), state.files.filter((f) => f.info.favorite).length);
  top('recent', 'clock', t('Zuletzt geöffnet'));

  for (const root of state.roots) {
    ul.appendChild(treeRow({
      cls: 'root', label: root.name, dir: root.path, title: root.path, drop: { lib: root.path, project: '' },
      menu: () => [
        { label: t('Neues Projekt …'), icon: 'newFolder', action: () => newProjectDialog(root.path) },
        { label: t('Projekt aus ZIP importieren …'), icon: 'zip', action: () => importZip(root.path) },
        { label: t('Projekt einfügen'), icon: 'paste', action: () => paste(root.path, '') },
        null,
        { label: t('Im Explorer anzeigen'), icon: 'folder', action: () => attempt(() => window.fl.openDir(root.path)) },
        { label: t('Aus dem Launcher entfernen …'), icon: 'trash', action: () => removeRoot(root) },
      ],
    }));

    for (const p of root.projects) {
      const key = `${root.path}|${p.name}`;
      const open = state.expanded.has(key);
      const nav = { kind: 'project', lib: root.path, project: p.name };
      const drop = { lib: root.path, project: p.name };
      const row = treeRow({ cls: 'lvl1', caret: open, icon: 'folder', label: p.name, nav, dir: p.path, title: p.path, drop, menu: () => projectMenu(root.path, p) });
      row.onclick = (e) => {
        // Klick auf den Pfeil klappt nur auf/zu, Klick auf den Namen öffnet das Projekt.
        // Immer nur ein Projekt aufgeklappt: beim Öffnen die anderen schliessen
        if (e.target.classList.contains('caret')) {
          if (open) state.expanded.delete(key);
          else { state.expanded.clear(); state.expanded.add(key); }
          return renderTree();
        }
        state.expanded.clear();
        state.expanded.add(key);
        navigate(nav);
      };
      ul.appendChild(row);
      if (!open) continue;
      for (const kind of ['f3d', 'stl', 'files']) {
        const list = KINDS[kind].list().filter((f) => f.library === root.path && f.project === p.name);
        if (kind === 'files' && !list.length) continue;
        const sub = { kind, lib: root.path, project: p.name };
        const dir = { f3d: p.f3dDir, stl: p.stlDir, files: `${p.path}\\files` }[kind];
        const li = treeRow({ cls: 'lvl2', icon: KINDS[kind].icon, label: kindLabel(kind), count: list.length, nav: sub, dir, drop,
          menu: () => [
            { label: t('Öffnen'), icon: 'open', action: () => navigate(sub) },
            { label: t('Einfügen'), icon: 'paste', action: () => paste(root.path, p.name) },
            null,
            { label: t('Im Explorer anzeigen'), icon: 'folder', action: () => attempt(() => window.fl.openDir(dir)) },
          ] });
        li.onclick = () => navigate(sub);
        ul.appendChild(li);
      }
    }
    // Designs direkt im Arbeitsordner (ohne Projekt)
    const loose = [...state.files, ...state.others].filter((f) => f.library === root.path && !f.project).length;
    if (loose) {
      const nav = { kind: 'project', lib: root.path, project: '' };
      const row = treeRow({ cls: 'lvl1', icon: 'folder', label: t('Ohne Projekt'), count: loose, nav, dir: root.path, drop: { lib: root.path, project: '' } });
      row.onclick = () => navigate(nav);
      ul.appendChild(row);
    }
    if (!root.projects.length && !loose) {
      const m = document.createElement('li');
      m.className = 'muted';
      m.textContent = t('Noch keine Projekte');
      ul.appendChild(m);
    }
  }
}

function renderCrumb() {
  const v = state.nav;
  const top = { all: 'Alle Designs', fav: 'Favoriten', recent: 'Zuletzt geöffnet' }[v.kind];
  const parts = top ? [t(top)] : [v.project || t('Ohne Projekt'), ...(KINDS[v.kind] ? [kindLabel(v.kind)] : [])];
  $('crumb').innerHTML = parts.map(esc).join('<span class="sep">›</span>');
}

function renderWork() {
  const ul = $('workList');
  const docs = activeDocs();
  $('workCount').textContent = docs.length;
  ul.innerHTML = docs.length ? '' : `<li class="muted">${esc(t('Nichts geöffnet'))}</li>`;
  for (const d of docs) {
    const li = document.createElement('li');
    li.title = d.path;
    li.menu = () => workMenu(d);
    const label = d.state === 'orphaned' ? t('verwaist') : d.modified ? t('geändert') : t('offen');
    li.innerHTML = `<span class="grow">${esc(baseName(d.path).replace(/\.f3d$/i, ''))}</span>
      <span class="work-state ${d.state === 'orphaned' ? 'orphaned' : ''}">${esc(label)}</span>`;
    li.onclick = () => { const f = byPath(d.path); if (f) select(f); };
    ul.appendChild(li);
  }
}

// ------------------------------------------------------------ Filtern, Suchen, Sortieren
const SHOW = {
  all: ['Alle anzeigen', () => true], work: ['In Arbeit', (f) => !!workEntry(f)],
  nopreview: ['Ohne aktuelle Vorschau', (f) => !f.thumb || f.previewStale],
  stale: ['STL veraltet', (f) => f.stlStale], nostl: ['Ohne STL', (f) => !f.stlCount],
};
const DAYS = { 1: 'Letzte 24 Stunden', 7: 'Letzte 7 Tage', 30: 'Letzte 30 Tage', 365: 'Letztes Jahr' };
const SORTS = { mtime: 'Änderungsdatum', name: 'Name', size: 'Grösse', project: 'Projekt', status: 'Status' };
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

/** Suchtext eines Eintrags; tag: und status: suchen gezielt */
function matches(f, words) {
  if (!words.length) return true;
  const i = f.info;
  const tags = i ? i.tags.map(fold) : [];
  const hay = fold([f.name, f.folder, f.project, f.model, i && [i.note, statusLabel(i.status), ...i.tags, ...i.prints.flatMap((p) => [p.material, p.note, p.settings])].join(' ')].filter(Boolean).join(' '));
  return words.every((w) => {
    if (w.startsWith('tag:') || w.startsWith('#')) { const x = w.replace(/^(tag:|#)/, ''); return tags.some((g) => g.startsWith(x)); }
    if (w.startsWith('status:')) return !!i && !!i.status && fold(statusLabel(i.status)).startsWith(w.slice(7));
    return hay.includes(w);
  });
}

function visibleFiles() {
  const v = state.nav, F = state.filter;
  const here = (f) => f.library === v.lib && f.project === v.project;
  let list;
  if (v.kind === 'stl' || v.kind === 'files') list = KINDS[v.kind].list().filter(here);
  else if (v.kind === 'fav') list = state.files.filter((f) => f.info.favorite);
  else if (v.kind === 'recent') list = state.files.filter((f) => f.info.lastOpened);
  else if (v.kind === 'all') list = state.files;
  else list = [...state.files, ...(v.kind === 'project' && !v.project ? state.others : [])].filter(here);

  const words = fold(state.query.trim()).split(/\s+/).filter(Boolean);
  const since = F.days ? Date.now() - F.days * 86400e3 : 0;
  list = list.filter((f) => {
    if (since && f.mtime < since) return false;
    if (isDesign(f)) {
      if (!SHOW[F.show][1](f)) return false;
      if (F.status && f.info.status !== F.status) return false;
      if (F.tag && !f.info.tags.some((x) => x.toLowerCase() === F.tag.toLowerCase())) return false;
    }
    return matches(f, words);
  });
  if (v.kind === 'recent') return list.sort((a, b) => b.info.lastOpened - a.info.lastOpened).slice(0, 40);

  const { sort = 'mtime', sortDesc = true } = state.settings;
  const txt = (a, b) => a.localeCompare(b, locale(), { numeric: true, sensitivity: 'base' });
  const rank = { ready: 1, draft: 2, done: 3 };
  const cmp = {
    name: (a, b) => txt(a.name, b.name), size: (a, b) => a.size - b.size, mtime: (a, b) => a.mtime - b.mtime,
    project: (a, b) => txt(a.project, b.project), status: (a, b) => (rank[a.info?.status] || 9) - (rank[b.info?.status] || 9),
  }[sort] || (() => 0);
  return [...list].sort((a, b) => (sortDesc ? -1 : 1) * cmp(a, b) || txt(a.name, b.name));
}

const filterCount = () => (state.filter.show !== 'all') + !!state.filter.status + !!state.filter.tag + !!state.filter.days;

function setFilter(patch) { Object.assign(state.filter, patch); renderGrid(); }

function filterMenu() {
  const F = state.filter, tags = allTags();
  const opt = (key, v, label, off) => ({ label, checked: F[key] === v, action: () => setFilter({ [key]: F[key] === v ? off : v }) });
  return [
    ...Object.entries(SHOW).map(([k, [l]]) => opt('show', k, t(l), 'all')),
    null, { head: t('Status') }, ...Object.keys(STATUS).map((k) => opt('status', k, statusLabel(k), '')),
    null, { head: t('Geändert') }, ...Object.entries(DAYS).map(([k, l]) => opt('days', +k, t(l), 0)),
    ...(tags.length ? [null, { head: t('Tags') }, ...tags.slice(0, 40).map((x) => opt('tag', x, x, ''))] : []),
    null, { label: t('Filter zurücksetzen'), disabled: !filterCount(), action: resetFilter },
  ];
}
const resetFilter = () => setFilter({ show: 'all', status: '', tag: '', days: 0 });

function sortMenu() {
  const { sort = 'mtime', sortDesc = true } = state.settings;
  const set = async (p) => { await save(p); renderGrid(); };
  return [
    ...Object.entries(SORTS).map(([k, l]) => ({ label: t(l), checked: sort === k, action: () => set({ sort: k, sortDesc: ['mtime', 'size'].includes(k) }) })),
    null,
    { label: t('Aufsteigend'), checked: !sortDesc, action: () => set({ sortDesc: false }) },
    { label: t('Absteigend'), checked: sortDesc, action: () => set({ sortDesc: true }) },
  ];
}

function renderFilters() {
  const F = state.filter, c = filterCount();
  $('btnFilter').classList.toggle('on', c > 0);
  const chips = [
    F.show !== 'all' && ['show', 'all', t(SHOW[F.show][0])], F.status && ['status', '', statusLabel(F.status)],
    F.tag && ['tag', '', `#${F.tag}`], F.days && ['days', 0, t(DAYS[F.days])],
  ].filter(Boolean);
  const box = $('filterChips');
  box.classList.toggle('hidden', !chips.length);
  box.innerHTML = '';
  for (const [k, off, l] of chips) {
    const b = document.createElement('button');
    b.className = 'chip on';
    b.innerHTML = `${esc(l)} <span aria-hidden="true">×</span>`;
    b.title = t('Filter entfernen');
    b.onclick = () => setFilter({ [k]: off });
    box.appendChild(b);
  }
}

// ------------------------------------------------------------ Raster und Liste
const tagsHtml = (f) => {
  const out = [];
  const w = workEntry(f);
  if (w) out.push(w.state === 'orphaned' ? `<span class="tag orphaned">${esc(t('verwaist'))}</span>` : `<span class="tag work">${esc(t('In Arbeit'))}</span>`);
  if (f.previewStale) out.push(`<span class="tag stale">${esc(t('Vorschau alt'))}</span>`);
  if (f.stlStale) out.push(`<span class="tag warn">${esc(t('STL veraltet'))}</span>`);
  return out.join('');
};

function thumbHtml(f) {
  if (f.thumb) return `<img src="${esc(f.thumb)}" loading="lazy" alt="">`;
  const label = f.isStl ? 'STL' : f.isOther ? f.ext.toUpperCase() : t('Keine Vorschau');
  return `<div class="ph">${BIG[kindOf(f)]}<span>${esc(label)}</span></div>`;
}

function card(f, list) {
  const el = document.createElement('div');
  el.file = f;
  el.className = `card ${state.sel.has(f.path) ? 'selected' : ''}`;
  const d = isDesign(f);
  const star = d ? `<button class="star ${f.info.favorite ? 'on' : ''}" tabindex="-1" title="${esc(f.info.favorite ? t('Aus Favoriten entfernen') : t('Zu Favoriten'))}">${ICON.star}</button>` : '';
  const dot = d && f.info.status ? `<span class="st st-${f.info.status}" title="${esc(statusLabel(f.info.status))}"></span>` : '';
  const proj = !state.nav.lib && f.project ? `${f.project} · ` : '';
  if (list) {
    el.classList.add('row');
    el.innerHTML = `<div class="thumb">${thumbHtml(f)}</div><span class="c-name">${esc(f.name)}${star}</span><span>${esc(f.project)}</span>
      <span class="c-st">${dot}${d ? esc(statusLabel(f.info.status)) : ''}</span><span class="c-tags">${d ? f.info.tags.map((x) => `<i>${esc(x)}</i>`).join('') + tagsHtml(f) : esc(f.model || '')}</span>
      <span>${esc(fmtDate(f.mtime))}</span><span class="c-size">${fmtSize(f.size)}</span>`;
  } else {
    el.innerHTML = `<div class="card-body"><div class="card-name" title="${esc(f.name)}">${dot}${esc(f.name)}</div>
        <div class="card-sub">${esc(d ? proj + fmtDate(f.mtime) : `${f.isStl ? `${f.model} · ` : ''}${fmtSize(f.size)}`)}</div></div>
      <div class="thumb">${thumbHtml(f)}<div class="card-tags">${d ? tagsHtml(f) : ''}</div>${star}</div>`;
  }
  el.onclick = (e) => (e.target.closest('.star') ? patchInfo([f], { favorite: !f.info.favorite }) : pick(f, e));
  el.ondblclick = (e) => { if (!e.target.closest('.star') && !e.ctrlKey && !e.shiftKey) openFile(f); };
  return el;
}

function renderGrid() {
  renderCrumb();
  renderFilters();
  const grid = $('grid');
  const files = visibleFiles();
  const noLib = !state.settings.folders.length;
  const list = state.settings.view === 'list';
  const keep = grid.scrollTop;
  $('empty').classList.toggle('hidden', !noLib);
  grid.classList.toggle('hidden', noLib);
  grid.classList.toggle('list', list);
  $('vGrid').classList.toggle('on', !list);
  $('vList').classList.toggle('on', list);
  $('tileSize').classList.toggle('hidden', list);
  grid.innerHTML = '';
  if (list && files.length) {
    const { sort = 'mtime', sortDesc = true } = state.settings;
    const h = document.createElement('div');
    h.className = 'row list-head';
    h.innerHTML = [['', ''], ['name', 'Name'], ['project', 'Projekt'], ['status', 'Status'], ['', state.nav.kind === 'stl' ? 'Modell' : 'Tags'], ['mtime', 'Geändert'], ['size', 'Grösse']]
      .map(([k, l]) => (k ? `<button data-sort="${k}">${esc(t(l))}${sort === k ? (sortDesc ? ' ↓' : ' ↑') : ''}</button>` : `<span>${l ? esc(t(l)) : ''}</span>`)).join('');
    h.onclick = async (e) => {
      const k = e.target.dataset.sort;
      if (!k) return;
      await save({ sort: k, sortDesc: sort === k ? !sortDesc : ['mtime', 'size'].includes(k) });
      renderGrid();
    };
    grid.appendChild(h);
  }
  const frag = document.createDocumentFragment();
  for (const f of files) frag.appendChild(card(f, list));
  grid.appendChild(frag);
  grid.scrollTop = keep;
  const k = state.nav.kind;
  $('statusCount').textContent = k === 'stl' ? n(files.length, '{n} STL-Datei', '{n} STL-Dateien') : k === 'files' ? n(files.length, '{n} Datei', '{n} Dateien') : n(files.length, '{n} Design', '{n} Designs');
  updateCommands();
  if (!noLib && !files.length) {
    const msg = state.query || filterCount() ? t('Nichts gefunden. Suche oder Filter anpassen.')
      : k === 'stl' ? t('Noch keine STL-Dateien. Wähle ein Design und klicke «STL exportieren».')
      : k === 'fav' ? t('Noch keine Favoriten. Klicke bei einem Design auf den Stern.')
      : k === 'recent' ? t('Hier erscheinen Designs, die du aus dem Launcher geöffnet hast.')
      : t('Noch keine Designs. Zieh .f3d-Dateien hierher oder klicke «Neues Design».');
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><p>${esc(msg)}</p></div>`;
  }
  stlThumbs(files);
}

// Vorschaubilder für STL-Dateien entstehen hier im Hintergrund, eines nach dem anderen
let maker, thumbRun = 0;
const noThumb = new Set();
async function stlThumbs(files) {
  const run = ++thumbRun;
  for (const f of files) {
    const key = `${f.path}|${f.mtime}`;
    if (!f.isStl || f.thumb || f.size > 120e6 || noThumb.has(key)) continue;
    await new Promise((r) => setTimeout(r, 30));
    if (run !== thumbRun) return;
    try {
      if (maker === undefined) maker = new ThumbMaker();
      const buf = await window.fl.readPreview(f.path);
      const png = buf && (await maker.make(buf));
      if (!png) { noThumb.add(key); continue; }
      f.thumb = await window.fl.saveStlThumb(f, png);
    } catch (e) {
      noThumb.add(key);
      if (!maker) { maker = null; window.fl.logError(`STL-Vorschaubild: ${e}`); return; }
      continue;
    }
    const el = [...$('grid').children].find((c) => c.file === f);
    const ph = el && el.querySelector('.ph');
    if (ph) ph.outerHTML = `<img src="${esc(f.thumb)}" alt="">`;
  }
}

// ------------------------------------------------------------ Spalten
// Feste Spaltenzahl, berechnet für den Zustand MIT offenem Detail-Panel.
// So bleibt die Anordnung beim Ein-/Ausfahren gleich – die Kacheln werden
// nur fliessend breiter/schmaler, statt dass Spalten wegfallen.
const GRID_GAP = 10, GRID_PAD = 24, DETAIL_W = 320;
function updateColumns() {
  const side = document.querySelector('.sidebar').offsetWidth;
  const avail = window.innerWidth - side - DETAIL_W - GRID_PAD;
  const min = +(state.settings.tileSize || 176);
  const c = Math.max(1, Math.floor((avail + GRID_GAP) / (min + GRID_GAP)));
  $('grid').style.setProperty('--cols', c);
}

// ------------------------------------------------------------ Auswahl
/** Klick auf eine Kachel: Ctrl nimmt dazu oder weg, Shift wählt einen Bereich. */
function pick(f, e = {}) {
  if (isTyping(document.activeElement)) document.activeElement.blur(); // Notiz oder Tag zuerst speichern
  if (e.ctrlKey) {
    if (state.sel.has(f.path)) {
      state.sel.delete(f.path);
      if (state.selected === f) state.selected = selection().at(-1) || null;
    } else { state.sel.add(f.path); state.selected = f; }
  } else if (e.shiftKey && state.selected) {
    const list = visibleFiles();
    const [a, b] = [list.indexOf(state.selected), list.indexOf(f)];
    if (a >= 0) state.sel = new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.path));
  } else {
    state.sel = new Set([f.path]);
    state.selected = f;
  }
  showSelection();
}
const select = (f) => pick(f);

function showSelection() {
  for (const el of $('grid').children) if (el.file) el.classList.toggle('selected', state.sel.has(el.file.path));
  updateCommands();
  renderDetail(!!state.selected && viewed !== viewKeyOf(state.selected));
}

function deselect() {
  if (!state.selected) return;
  state.selected = null;
  state.sel.clear();
  showSelection();
}

function selectAll() {
  const list = visibleFiles();
  if (!list.length) return;
  state.sel = new Set(list.map((f) => f.path));
  if (!state.selected || !state.sel.has(state.selected.path)) state.selected = list[0];
  showSelection();
}

// ------------------------------------------------------------ Detail
async function renderDetail(loadViewer) {
  const f = state.selected;
  const panel = $('detail');
  // Panel fährt per CSS-Übergang ein/aus; der alte Inhalt bleibt beim Ausfahren stehen
  if (!f) { panel.classList.remove('open'); viewed = null; return; }
  const wasOpen = panel.classList.contains('open');
  panel.classList.add('open');
  const many = state.sel.size > 1;
  panel.classList.toggle('is-many', many);
  if (many) { viewed = null; renderMany(); return; }
  if (loadViewer && wasOpen) {
    // Modellwechsel bei offenem Panel: Inhalt kurz einblenden
    panel.classList.remove('swap');
    void panel.offsetWidth;
    panel.classList.add('swap');
  }
  panel.dataset.kind = kindOf(f);
  renderDetailInfo();
  if (!loadViewer) return;

  const key = viewKeyOf(f);
  viewed = key;
  $('viewer').classList.add('hidden');
  $('detailThumb').classList.add('hidden');
  $('viewerEmpty').classList.add('hidden');
  $('dDims').textContent = '–';
  const dims = await showModel({ path: f.isStl ? f.path : f.preview, design: isDesign(f) ? f.path : null });
  if (dims === undefined || viewed !== key) return;
  if (dims) { $('dDims').textContent = fmtDims(dims); return; }
  if (f.thumb) {
    $('detailThumb').src = f.thumb;
    $('detailThumb').classList.remove('hidden');
  } else {
    $('viewerEmpty').classList.remove('hidden');
  }
}

function renderMany() {
  const list = selection();
  const designs = list.filter(isDesign), stls = list.filter((f) => f.isStl);
  $('mTitle').textContent = n(list.length, '{n} Datei gewählt', '{n} Dateien gewählt');
  $('mSub').textContent = fmtSize(list.reduce((a, f) => a + f.size, 0));
  const box = $('mActions');
  box.innerHTML = '';
  const add = (label, fn, cls = '') => {
    const b = document.createElement('button');
    b.className = `btn ${cls}`;
    b.textContent = label;
    b.onclick = fn;
    box.appendChild(b);
  };
  if (designs.length) add(n(designs.length, '{n} Design als STL exportieren', '{n} Designs als STL exportieren'), () => exportMany(designs), 'btn-primary');
  if (stls.length) add(t('Im Slicer öffnen'), () => openInSlicer(stls.map((s) => s.path)), designs.length ? '' : 'btn-primary');
  if (designs.length) {
    add(t('Status setzen …'), () => askStatus(designs));
    add(t('Tag hinzufügen …'), () => askTag(designs));
    add(t('Zu Favoriten'), () => patchInfo(designs, { favorite: true }));
  }
  add(t('In anderes Projekt verschieben …'), () => moveDialog(list));
  add(t('Kopieren'), () => copyFiles(list));
  add(t('Löschen …'), () => deleteFiles(list), 'btn-danger');
}

function renderDetailInfo() {
  const f = state.selected;
  if (!f || state.sel.size > 1) return;
  $('dName').textContent = f.name;
  $('dPath').textContent = f.path;
  $('dDate').textContent = fmtDate(f.mtime);
  $('dSize').textContent = fmtSize(f.size);
  $('dProject').textContent = f.project || t('Ohne Projekt');
  const busy = state.busy.has(f.path);
  $('aDelete').disabled = busy;
  if (f.isStl) $('dModel').textContent = f.model;
  if (!isDesign(f)) return;

  const w = workEntry(f);
  $('dHistory').textContent = f.history || '–';
  $('dStl').innerHTML = f.stlCount ? `${f.stlCount}${f.stlStale ? ` <span class="warn-text">${esc(t('veraltet'))}</span>` : f.stlUnsure ? ` <span title="${esc(t('Das Design wurde nach dem Export gespeichert. Ob sich das Modell geändert hat, ist nicht bekannt. Nach dem nächsten Export weiss es der Launcher genau.'))}">(${esc(t('evtl. älter'))})</span>` : ''}` : '–';
  $('dWriteback').textContent = w && w.lastWriteback ? fmtDate(w.lastWriteback * 1000) : '–';
  $('dStar').classList.toggle('on', f.info.favorite);
  $('dStar').title = f.info.favorite ? t('Aus Favoriten entfernen') : t('Zu Favoriten');
  const badges = [];
  if (w && w.state === 'open') badges.push(`<span class="tag work">${esc(t('In Fusion geöffnet'))}</span>`);
  if (w && w.state === 'orphaned') badges.push(`<span class="tag orphaned">${esc(t('Cloud-Arbeitskopie aus früherer Sitzung'))}</span>`);
  if (f.previewStale) badges.push(`<span class="tag stale">${esc(t('Vorschau veraltet'))}</span>`);
  $('dBadges').innerHTML = badges.join('');

  $('dStatus').value = f.info.status;
  renderTagEditor(f);
  // nicht überschreiben, während jemand tippt
  if (document.activeElement !== $('dNote')) $('dNote').value = f.info.note;
  renderPrints(f, $('dPrints'));

  $('aOpen').textContent = w && w.state === 'open' ? t('In Fusion anzeigen') : w && w.state === 'orphaned' ? t('Arbeitskopie wiederherstellen') : t('In Fusion öffnen');
  $('aWriteback').classList.toggle('hidden', !(w && w.state === 'open'));
  $('aDiscard').classList.toggle('hidden', !(w && w.state === 'orphaned'));
  for (const id of ['aOpen', 'aStl', 'aStlMore', 'aSlicer', 'aPreview', 'aWriteback', 'aDiscard']) $(id).disabled = busy;
}

function renderTagEditor(f) {
  const box = $('dTags');
  const typing = box.contains(document.activeElement);
  const draft = box.querySelector('input')?.value || '';
  box.innerHTML = f.info.tags.map((x, i) => `<span class="chip on">${esc(x)}<button data-i="${i}" title="${esc(t('Tag entfernen'))}" aria-label="${esc(t('Tag entfernen'))}">×</button></span>`).join('')
    + `<input class="tag-in" list="tagList" placeholder="${esc(t('Tag hinzufügen'))}" spellcheck="false">`;
  $('tagList').innerHTML = allTags().filter((x) => !f.info.tags.includes(x)).map((x) => `<option value="${esc(x)}">`).join('');
  const inp = box.querySelector('input');
  const add = () => { const v = inp.value.trim(); if (v) { inp.value = ''; patchInfo([f], { tags: [...f.info.tags, ...v.split(',')] }); } };
  inp.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
    if (e.key === 'Backspace' && !inp.value && f.info.tags.length) patchInfo([f], { tags: f.info.tags.slice(0, -1) });
  };
  inp.onchange = add;
  box.querySelectorAll('button').forEach((b) => { b.onclick = () => patchInfo([f], { tags: f.info.tags.filter((_, i) => i !== +b.dataset.i) }); });
  if (typing) { inp.value = draft; inp.focus(); }
}

/** Angaben speichern. patch darf auch eine Funktion (Design) => Felder sein. */
async function patchInfo(files, patch) {
  for (const f of files) {
    const info = await attempt(() => window.fl.setInfo(f.path, typeof patch === 'function' ? patch(f) : patch));
    if (!info) break;
    // inzwischen neu eingelesen? dann den aktuellen Eintrag anpassen
    const cur = byPath(f.path) || f;
    cur.info = info;
    f.info = info;
  }
  renderTree();
  renderGrid();
  renderDetailInfo();
}

async function askStatus(files) {
  const r = await ask({ title: t('Status setzen'), select: { label: t('Status'), value: '', options: [{ value: '', label: t('Kein Status') }, ...Object.keys(STATUS).map((k) => ({ value: k, label: statusLabel(k) }))] }, ok: t('Übernehmen') });
  if (r) patchInfo(files, { status: r.select });
}
async function askTag(files) {
  const r = await ask({ title: t('Tag hinzufügen'), input: { label: t('Tags, mit Komma getrennt'), value: '' }, ok: t('Hinzufügen') });
  if (r && r.value.trim()) patchInfo(files, (f) => ({ tags: [...f.info.tags, ...r.value.split(',')] }));
}

// ------------------------------------------------------------ Projekte
async function newProjectDialog(lib) {
  if (!state.roots.length) return toast(t('Zuerst einen Arbeitsordner hinzufügen.'), 'err');
  const tpl = await window.fl.templates().catch(() => []);
  $('projectRoot').innerHTML = state.roots.map((r) => `<option value="${esc(r.path)}">${esc(r.name)}</option>`).join('');
  if (lib || state.nav.lib) $('projectRoot').value = lib || state.nav.lib;
  $('projectRootWrap').classList.toggle('hidden', state.roots.length < 2);
  $('projectTpl').innerHTML = `<option value="">${esc(t('Leeres Projekt'))}</option>${tpl.map((x) => `<option>${esc(x)}</option>`).join('')}`;
  $('projectTplWrap').classList.toggle('hidden', !tpl.length);
  $('projectName').value = '';
  $('dlgProject').showModal();
  $('projectName').focus();
}

async function submitNewProject(e) {
  e.preventDefault();
  const root = $('projectRoot').value;
  const r = await window.fl.createProject(root, $('projectName').value, $('projectTpl').value);
  if (!r.ok) return toast(r.error, 'err');
  $('dlgProject').close();
  openProject(root, r.name, 'f3d');
  await reload();
  toast(t('Projekt «{name}» angelegt.', { name: r.name }), 'ok');
}

function openProject(lib, project, kind = 'project') {
  state.expanded.clear();
  state.expanded.add(`${lib}|${project}`);
  state.nav = { kind, lib, project };
  state.selected = null;
  state.sel.clear();
}

async function exportZip(p) {
  const has = state.files.some((f) => isInside(p.path)(norm(f.path)) && f.history);
  let versions = false;
  if (has) {
    const r = await ask({ title: t('Projekt als ZIP speichern'), text: t('Packt «{name}» mit Designs, STL, Dateien, Tags und Druckprotokoll in eine ZIP-Datei.', { name: p.name }), check: { label: t('Ältere Versionen mit einpacken') }, ok: t('Weiter') });
    if (!r) return;
    versions = r.checked;
  }
  const to = await attempt(() => window.fl.exportZip(p.path, versions));
  if (typeof to === 'string') toast(t('Gespeichert: {name}', { name: baseName(to) }), 'ok', { label: t('Anzeigen'), run: () => attempt(() => window.fl.showInFolder(to)) });
}

async function importZip(root, zip) {
  const lib = root || state.nav.lib || state.roots[0]?.path;
  if (!lib) return toast(t('Zuerst einen Arbeitsordner hinzufügen.'), 'err');
  const p = await attempt(() => window.fl.importZip(lib, zip));
  if (typeof p !== 'string') return;
  openProject(lib, baseName(p));
  await reload();
  toast(t('Projekt «{name}» importiert.', { name: baseName(p) }), 'ok');
}

async function saveTemplate(p) {
  const r = await ask({ title: t('Als Vorlage speichern'), input: { label: t('Name der Vorlage'), value: p.name }, note: t('Übernimmt Ordner, Designs und Dateien, aber keine STL-Exporte und Versionen.'), ok: t('Speichern') });
  if (r && (await attempt(() => window.fl.saveTemplate(p.path, r.value)))) toast(t('Vorlage gespeichert. Du findest sie bei «Neues Projekt».'), 'ok');
}

async function deleteProject(lib, p) {
  if (await inUse(isInside(p.path))) return;
  const here = (f) => f.library === lib && f.project === p.name;
  const r = await ask({
    title: t('Projekt löschen'),
    text: t('Projekt «{name}» mit {a} Designs und {b} STL-Dateien in den Papierkorb verschieben?', { name: p.name, a: state.files.filter(here).length, b: state.stls.filter(here).length }),
    note: `${t('Verschoben wird der ganze Ordner, auch andere Dateien darin:')} ${p.path}`,
    ok: t('Projekt löschen'), danger: true,
  });
  if (!r) return;
  if (!(await attempt(() => window.fl.deleteProject(p.path)))) return reload();
  navigate({ kind: 'all' });
  await reload();
  toast(t('Projekt «{name}» ist im Papierkorb.', { name: p.name }), 'ok');
}

async function renameProject(lib, p) {
  if (await inUse(isInside(p.path))) return;
  const r = await ask({ title: t('Projekt umbenennen'), input: { label: t('Neuer Name'), value: p.name }, ok: t('Umbenennen') });
  if (!r || r.value.trim() === p.name) return;
  const path = await attempt(() => window.fl.renameProject(p.path, r.value));
  if (!path) return;
  openProject(lib, baseName(path));
  reload();
}

async function removeRoot(root) {
  if (!(await ask({ title: t('Arbeitsordner entfernen'), text: t('«{name}» aus dem Launcher entfernen?', { name: root.name }), note: t('Die Dateien bleiben unverändert auf der Festplatte.'), ok: t('Entfernen') }))) return;
  state.settings = await window.fl.removeFolder(root.path);
  state.nav = { kind: 'all' };
  await reload();
}

async function addFolder() {
  state.settings = await window.fl.addFolder();
  await reload();
}

// ------------------------------------------------------------ Dateien
function openFile(f) {
  if (isDesign(f)) openInFusion(f);
  else attempt(() => window.fl.openFile(f.path));
}

async function openInFusion(f) {
  if (!(await ensureFusion())) return;
  await withBusy(f, t('«{name}» wird in Fusion geöffnet …', { name: f.name }), async () => {
    const res = await call('open', { path: f.path });
    if (!res.ok) return;
    const msg = { opened: 'Geöffnet – Arbeitskopie liegt im Workspace-Projekt.', activated: 'In Fusion angezeigt.', recovered: 'Arbeitskopie wiederhergestellt.' };
    toast(t(msg[res.action] || 'Geöffnet.'), 'ok');
    if (f.info) patchInfo([f], { lastOpened: Date.now() });
  });
  pollBridge();
}

async function makePreview(f, quiet) {
  if (!(await ensureFusion())) return false;
  const res = await withBusy(f, quiet ? null : t('Vorschau wird erzeugt …'), () => call('previews', { path: f.path }));
  if (res && res.ok && !quiet) toast(t('Vorschau aktualisiert.'), 'ok');
  return res && res.ok;
}

async function batchPreviews() {
  const todo = state.files.filter((f) => (!f.thumb || f.previewStale) && !workEntry(f));
  if (!todo.length) return toast(t('Alle Vorschauen sind aktuell.'), 'ok');
  if (!(await ensureFusion())) return;
  const r = await runBatch(todo, (i, all) => t('Vorschau {i} von {all} wird erzeugt …', { i, all }), (f) => state.bridge.online && makePreview(f, true));
  if (!r) return;
  toast(n(r.good, '{n} Vorschau erzeugt.', '{n} Vorschauen erzeugt.'), 'ok');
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
  if (res.ok) toast(t('Neues Design angelegt und in Fusion geöffnet.'), 'ok');
  pollBridge();
  reload();
}

/** Liefert true, wenn gelöscht wurde. */
async function deleteFiles(files) {
  if (!files.length || await inUse(isOneOf(files))) return false;
  const one = files.length === 1 ? files[0] : null;
  const stl = files.reduce((a, f) => a + (f.stlCount || 0), 0);
  const r = await ask({
    title: one ? (one.isStl ? t('STL-Datei löschen') : one.isOther ? t('Datei löschen') : t('Design löschen')) : t('Dateien löschen'),
    text: one ? t('«{name}» in den Papierkorb verschieben?', { name: one.name }) : t('{n} Dateien in den Papierkorb verschieben?', { n: files.length }),
    check: stl ? { label: n(stl, 'Auch die exportierte STL-Datei löschen', 'Auch die {n} exportierten STL-Dateien löschen') } : null,
    note: files.some((f) => f.history) ? t('Vorschau, ältere Versionen und Druckprotokoll werden mit verschoben.') : '',
    ok: t('Löschen'), danger: true,
  });
  if (!r) return false;
  const ok = await attempt(() => window.fl.deleteFiles(files.map((f) => f.path), r.checked));
  if (ok) { state.selected = null; state.sel.clear(); }
  await reload();
  if (ok) toast(one ? t('«{name}» ist im Papierkorb.', { name: one.name }) : t('{n} Dateien sind im Papierkorb.', { n: files.length }), 'ok');
  return !!ok;
}

async function renameFile(f) {
  if (!f || await inUse(isOneOf([f]))) return;
  const r = await ask({ title: t('Umbenennen'), input: { label: t('Neuer Name'), value: f.isOther ? f.name.replace(/\.[^.]+$/, '') : f.name }, ok: t('Umbenennen') });
  if (!r || !r.value.trim() || r.value.trim() === f.name) return;
  const path = await attempt(() => window.fl.renameFile(f.path, r.value));
  if (path) showNew([path]);
}

async function copyFiles(files) {
  if (files.length && await attempt(() => window.fl.copyFiles(files.map((f) => f.path)))) toast(files.length === 1 ? t('«{name}» kopiert.', { name: files[0].name }) : t('{n} Dateien kopiert.', { n: files.length }));
}
async function copyProject(p) {
  if (await attempt(() => window.fl.copyFiles([p.path]))) toast(t('«{name}» kopiert.', { name: p.name }));
}
async function copyText(text) {
  if (await attempt(() => window.fl.writeText(text))) toast(t('Pfad kopiert.'));
}

async function duplicate(files) {
  const out = [];
  for (const f of files) { const p = await attempt(() => window.fl.duplicateFile(f.path)); if (p) out.push(p); }
  if (out.length) showNew(out);
}

async function added(out, lib, project) {
  if (!Array.isArray(out) || !out.length) return;
  const last = out[out.length - 1];
  await reload();
  const folder = state.roots.find((r) => r.path === lib)?.projects.find((p) => norm(p.path) === norm(last));
  if (folder) {                              // ein ganzes Projekt wurde kopiert
    openProject(lib, folder.name);
  } else if (project) {
    const kind = /\.stl$/i.test(last) ? 'stl' : /\.f3d$/i.test(last) ? 'f3d' : 'files';
    if (state.nav.kind !== kind || state.nav.project !== project || state.nav.lib !== lib) openProject(lib, project, kind);
  }
  await showNew(folder ? [] : out);
  toast(n(out.length, '{n} Element eingefügt.', '{n} Elemente eingefügt.'), 'ok');
}

async function paste(lib, project) {
  if (!lib) return toast(t('Zuerst links das Projekt wählen, in das eingefügt werden soll.'), 'err');
  added(await attempt(() => window.fl.pasteFiles(lib, project)), lib, project);
}

/** Nach dem Kopieren neu einlesen und die neuen Dateien auswählen. */
async function showNew(paths) {
  await reload();
  const list = paths.map(byPath).filter(Boolean);
  if (!list.length) return;
  state.sel = new Set(list.map((f) => f.path));
  state.selected = list[list.length - 1];
  showSelection();
  $('grid').querySelector('.card.selected')?.scrollIntoView({ block: 'nearest' });
}

const projectOptions = () => state.roots.flatMap((r) => [
  ...r.projects.map((p) => ({ value: JSON.stringify([r.path, p.name]), label: state.roots.length > 1 ? `${r.name} › ${p.name}` : p.name })),
  { value: JSON.stringify([r.path, '']), label: state.roots.length > 1 ? `${r.name} › ${t('Ohne Projekt')}` : t('Ohne Projekt') },
]);

async function askProject(title, ok) {
  const options = projectOptions();
  const here = JSON.stringify([state.nav.lib, state.nav.project]);
  const r = await ask({ title, select: { label: t('Projekt'), options, value: options.some((o) => o.value === here) ? here : options[0].value }, ok });
  return r && JSON.parse(r.select);
}

async function moveDialog(files) {
  const to = await askProject(t('In anderes Projekt verschieben'), t('Verschieben'));
  if (to) transfer(files, ...to, false);
}

/** Verschieben oder (mit Ctrl) kopieren in ein anderes Projekt */
async function transfer(files, lib, project, copy) {
  if (!copy && await inUse(isOneOf(files))) return;
  const paths = files.map((f) => f.path);
  if (copy) return added(await attempt(() => window.fl.addFiles(paths, lib, project)), lib, project);
  const out = await attempt(() => window.fl.moveFiles(paths, lib, project));
  await reload();
  if (!Array.isArray(out) || !out.length) return;
  state.selected = null;
  state.sel.clear();
  showSelection();
  toast(t('{what} nach «{to}» verschoben.', { what: out.length === 1 ? `«${files[0].name}»` : n(out.length, '{n} Datei', '{n} Dateien'), to: project || t('Ohne Projekt') }), 'ok',
    { label: t('Anzeigen'), run: () => { if (project) openProject(lib, project, { f3d: 'f3d', stl: 'stl', other: 'files' }[kindOf(files[0])]); showNew(out); } });
}

/** Dateien von aussen. ZIP ohne Zielprojekt gelten als gepackte Projekte. */
async function dropFiles(paths, to) {
  const zips = to && to.project ? [] : paths.filter((p) => /\.zip$/i.test(p));
  for (const z of zips) await importZip(to?.lib, z);
  const rest = paths.filter((p) => !zips.includes(p));
  if (!rest.length) return;
  const at = to ? [to.lib, to.project] : await askProject(t('Dateien hinzufügen'), t('Hinzufügen'));
  if (at) added(await attempt(() => window.fl.addFiles(rest, ...at)), ...at);
}

/** Doppelklick auf eine .f3d im Explorer */
async function openFromOutside(path) {
  const f = byPath(path);
  if (f) {
    if (f.project) openProject(f.library, f.project, 'f3d'); else state.nav = { kind: 'all' };
    resetFilter();
    state.query = $('search').value = '';
    return showNew([f.path]);
  }
  const name = baseName(path);
  if (!state.roots.length) return openInFusion({ path, name });
  const r = await ask({ title: name, text: t('Diese Datei liegt ausserhalb deiner Arbeitsordner.'), select: { label: t('Was soll passieren?'), value: 'add', options: [{ value: 'add', label: t('In ein Projekt kopieren') }, { value: 'open', label: t('Nur in Fusion öffnen') }] }, ok: t('Weiter') });
  if (!r) return;
  if (r.select === 'open') openInFusion({ path, name });
  else dropFiles([path], null);
}

async function discard(path) {
  const r = await ask({ title: t('Cloud-Arbeitskopie verwerfen'), text: t('Cloud-Arbeitskopie löschen? Ungesicherte Änderungen darin gehen verloren.'), note: t('Die lokale Datei bleibt erhalten.'), ok: t('Verwerfen'), danger: true });
  if (!r) return;
  const res = await call('discard', { path });
  if (res.ok) toast(t('Arbeitskopie verworfen.'), 'ok');
  pollBridge();
}

async function writeback(path) {
  const r = await call('writeback', path ? { path } : {});
  if (r.ok) toast(path ? t('Lokale Datei aktualisiert.') : n(r.written.length, '{n} Datei zurückgeschrieben.', '{n} Dateien zurückgeschrieben.'), 'ok');
  pollBridge();
}

async function refreshPreview(f) {
  if (await makePreview(f)) await reload();
}

// ------------------------------------------------------------ Rechtsklick-Menüs
function fileMenu(f) {
  if (state.sel.size > 1) {
    const list = selection(), designs = list.filter(isDesign), stls = list.filter((x) => x.isStl);
    return [
      ...(designs.length ? [{ label: n(designs.length, '{n} Design als STL exportieren', '{n} Designs als STL exportieren'), icon: 'stl', key: 'Ctrl+E', action: () => exportMany(designs) }] : []),
      ...(stls.length ? [{ label: t('Im Slicer öffnen'), icon: 'slicer', action: () => openInSlicer(stls.map((s) => s.path)) }] : []),
      ...(designs.length ? [{ label: t('Status setzen …'), icon: 'check', action: () => askStatus(designs) }, { label: t('Tag hinzufügen …'), icon: 'plus', action: () => askTag(designs) }] : []),
      null,
      { label: t('Kopieren'), icon: 'copy', key: 'Ctrl+C', action: cmd.copy },
      { label: t('In anderes Projekt verschieben …'), icon: 'move', action: () => moveDialog(list) },
      null,
      { label: t('Löschen …'), icon: 'trash', key: 'Delete', danger: true, action: cmd.remove },
    ];
  }
  const d = isDesign(f), w = d && workEntry(f);
  return [
    { label: d ? t('In Fusion öffnen') : t('Mit Standardprogramm öffnen'), icon: 'open', key: 'Enter', action: () => openFile(f) },
    ...(f.isOther ? [] : [{ label: t('Im Slicer öffnen'), icon: 'slicer', key: 'Ctrl+P', action: () => (d ? designInSlicer(f) : openInSlicer([f.path])) }]),
    ...(d ? [
      { label: t('STL exportieren'), icon: 'stl', key: 'Ctrl+E', action: () => exportStl(f) },
      { label: t('Körper auswählen und exportieren …'), action: () => exportDialog(f) },
      { label: t('Versionen …'), icon: 'versions', action: () => versionsDialog(f) },
      { label: t('Jetzigen Stand sichern …'), icon: 'save', action: async () => { if (await snapshot(f)) reload(); } },
      { label: t('Druck eintragen …'), icon: 'print', action: () => printDialog(f) },
      { label: t('Vorschau aktualisieren'), icon: 'refresh', action: () => refreshPreview(f) },
      { label: f.info.favorite ? t('Aus Favoriten entfernen') : t('Zu Favoriten'), icon: 'star', action: () => patchInfo([f], { favorite: !f.info.favorite }) },
    ] : []),
    ...(w && w.state === 'open' ? [{ label: t('Jetzt zurückschreiben'), icon: 'save', action: () => writeback(f.path) }] : []),
    null,
    { label: t('Kopieren'), icon: 'copy', key: 'Ctrl+C', action: () => copyFiles([f]) },
    { label: t('Einfügen'), icon: 'paste', key: 'Ctrl+V', action: () => paste(f.library, f.project) },
    { label: t('Duplizieren'), key: 'Ctrl+D', action: () => duplicate([f]) },
    { label: t('In anderes Projekt verschieben …'), icon: 'move', action: () => moveDialog([f]) },
    { label: t('Pfad kopieren'), key: 'Ctrl+Shift+C', action: () => copyText(f.path) },
    { label: t('Umbenennen …'), icon: 'rename', key: 'F2', action: () => renameFile(f) },
    null,
    { label: t('Im Explorer anzeigen'), icon: 'folder', action: () => attempt(() => window.fl.showInFolder(f.path)) },
    ...(d && f.stlCount ? [{ label: t('STL-Ordner öffnen'), action: () => attempt(() => window.fl.openStlFolder(f.path)) }] : []),
    { label: t('Löschen …'), icon: 'trash', key: 'Delete', danger: true, action: () => deleteFiles([f]) },
  ];
}

const designsOf = (lib, p) => state.files.filter((f) => f.library === lib && f.project === p.name);

function projectMenu(lib, p) {
  const go = { kind: 'project', lib, project: p.name };
  return [
    { label: t('Öffnen'), icon: 'open', action: () => navigate(go) },
    { label: t('Neues Design …'), icon: 'plus', action: () => { navigate(go); newDesign(); } },
    { label: t('Ganzes Projekt als STL exportieren'), icon: 'stl', disabled: !designsOf(lib, p).length, action: () => exportMany(designsOf(lib, p)) },
    null,
    { label: t('Als ZIP speichern …'), icon: 'zip', action: () => exportZip(p) },
    { label: t('Als Vorlage speichern …'), icon: 'save', action: () => saveTemplate(p) },
    null,
    { label: t('Kopieren'), icon: 'copy', action: () => copyProject(p) },
    { label: t('Einfügen'), icon: 'paste', action: () => paste(lib, p.name) },
    { label: t('Pfad kopieren'), action: () => copyText(p.path) },
    { label: t('Umbenennen …'), icon: 'rename', action: () => renameProject(lib, p) },
    null,
    { label: t('Im Explorer anzeigen'), icon: 'folder', action: () => attempt(() => window.fl.openDir(p.path)) },
    { label: t('Projekt löschen …'), icon: 'trash', danger: true, action: () => deleteProject(lib, p) },
  ];
}

function workMenu(d) {
  return [
    { label: d.state === 'orphaned' ? t('Arbeitskopie wiederherstellen') : t('In Fusion anzeigen'), icon: 'open', action: () => openInFusion(byPath(d.path) || { path: d.path, name: baseName(d.path) }) },
    ...(d.state === 'orphaned'
      ? [{ label: t('Cloud-Arbeitskopie verwerfen …'), icon: 'trash', danger: true, action: () => discard(d.path) }]
      : [{ label: t('Jetzt zurückschreiben'), icon: 'save', action: () => writeback(d.path) }]),
    null,
    { label: t('Im Explorer anzeigen'), icon: 'folder', action: () => attempt(() => window.fl.showInFolder(d.path)) },
  ];
}

const emptyMenu = () => [
  { label: t('Neues Design …'), icon: 'plus', key: 'Ctrl+N', action: newDesign },
  { label: t('Neues Projekt …'), icon: 'newFolder', key: 'Ctrl+Shift+N', action: () => newProjectDialog() },
  null,
  { label: t('Einfügen'), icon: 'paste', key: 'Ctrl+V', disabled: !state.nav.lib, action: pasteHere },
  { label: t('Alle auswählen'), key: 'Ctrl+A', action: selectAll },
  { label: t('Aktualisieren'), icon: 'refresh', key: 'F5', action: reload },
];

function onContext(e) {
  const c = e.target.closest('.card');
  const row = e.target.closest('.trow, .work-list li');
  if (e.target.closest('#viewerWrap')) return;
  if (c) {
    if (!state.sel.has(c.file.path)) select(c.file);
    openMenu(fileMenu(c.file), e.clientX, e.clientY);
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
const currentProject = () => (state.nav.project ? projectInfo(state.nav.lib, state.nav.project) : null);
const pasteHere = () => paste(state.nav.lib, state.nav.project || '');
// Befehle gelten für die gewählten Dateien, sonst für das links gewählte Projekt
const target = (files, project) => {
  if (state.sel.size) return files(selection());
  const p = state.nav.kind === 'project' && currentProject();
  if (p) return project(state.nav.lib, p);
};
const cmd = {
  open: () => state.selected && state.sel.size === 1 && openFile(state.selected),
  stl: () => target((l) => l.some(isDesign) && exportMany(l), (lib, p) => exportMany(designsOf(lib, p))),
  slicer: () => {
    const l = selection();
    if (l.length === 1 && isDesign(l[0])) return designInSlicer(l[0]);
    const s = l.filter((f) => f.isStl).map((f) => f.path);
    if (s.length) openInSlicer(s);
  },
  copy: () => target(copyFiles, (_, p) => copyProject(p)),
  rename: () => target((l) => l.length === 1 && renameFile(l[0]), renameProject),
  remove: () => target(deleteFiles, deleteProject),
};

function menus() {
  const f = state.selected, one = state.sel.size === 1, p = currentProject();
  const any = !!state.sel.size || (state.nav.kind === 'project' && !!p), design = one && isDesign(f);
  return {
    [t('Datei')]: [
      { label: t('Neues Design …'), icon: 'plus', key: 'Ctrl+N', action: newDesign },
      { label: t('Neues Projekt …'), icon: 'newFolder', key: 'Ctrl+Shift+N', action: () => newProjectDialog() },
      { label: t('Arbeitsordner hinzufügen …'), icon: 'folder', action: addFolder },
      null,
      { label: f && !isDesign(f) ? t('Mit Standardprogramm öffnen') : t('In Fusion öffnen'), icon: 'open', key: 'Enter', disabled: !one, action: cmd.open },
      { label: t('STL exportieren'), icon: 'stl', key: 'Ctrl+E', disabled: !any, action: cmd.stl },
      { label: t('Im Slicer öffnen'), icon: 'slicer', key: 'Ctrl+P', disabled: !state.sel.size, action: cmd.slicer },
      { label: t('Im Explorer anzeigen'), disabled: !any, action: () => target((l) => attempt(() => window.fl.showInFolder(l[0].path)), (_, x) => attempt(() => window.fl.openDir(x.path))) },
      null,
      { label: t('Projekt aus ZIP importieren …'), icon: 'zip', action: () => importZip() },
      { label: t('Projekt als ZIP speichern …'), disabled: !p, action: () => exportZip(p) },
      null,
      { label: t('Einstellungen …'), icon: 'settings', key: 'Ctrl+,', action: () => openSettings() },
      { label: t('Beenden'), key: state.settings.tray ? '' : 'Alt+F4', action: () => window.fl.quit() },
    ],
    [t('Bearbeiten')]: [
      { label: t('Kopieren'), icon: 'copy', key: 'Ctrl+C', disabled: !any, action: cmd.copy },
      { label: t('Einfügen'), icon: 'paste', key: 'Ctrl+V', disabled: !state.nav.lib, action: pasteHere },
      { label: t('Duplizieren'), key: 'Ctrl+D', disabled: !state.sel.size, action: () => duplicate(selection()) },
      { label: t('In anderes Projekt verschieben …'), icon: 'move', disabled: !state.sel.size, action: () => moveDialog(selection()) },
      null,
      { label: t('Umbenennen …'), icon: 'rename', key: 'F2', disabled: !any || state.sel.size > 1, action: cmd.rename },
      { label: t('Löschen …'), icon: 'trash', key: 'Delete', disabled: !any, danger: true, action: cmd.remove },
      null,
      { label: t('Alle auswählen'), key: 'Ctrl+A', action: selectAll },
      { label: t('Suchen'), key: 'Ctrl+F', action: focusSearch },
    ],
    [t('Ansicht')]: [
      { label: t('Kacheln'), checked: state.settings.view !== 'list', action: () => setView('grid') },
      { label: t('Liste'), checked: state.settings.view === 'list', action: () => setView('list') },
      null,
      ...Object.entries(SHOW).map(([k, [l]]) => ({ label: t(l), checked: state.filter.show === k, action: () => setFilter({ show: k }) })),
      null,
      { label: t('3D-Ansicht im Vollbild'), key: 'F11', disabled: !one, action: openFull },
      { label: t('Aktualisieren'), icon: 'refresh', key: 'F5', action: reload },
    ],
    Fusion: [
      { label: t('Fusion starten'), disabled: state.bridge.online, action: startFusion },
      { label: t('Alle offenen Dateien zurückschreiben'), icon: 'save', disabled: !activeDocs().some((d) => d.state === 'open'), action: () => writeback() },
      { label: t('Fehlende Vorschauen erzeugen'), icon: 'refresh', disabled: !!state.batch, action: batchPreviews },
      { label: t('Versionen …'), icon: 'versions', disabled: !design, action: () => versionsDialog(f) },
    ],
    [t('Hilfe')]: [
      { label: t('Einführung'), icon: 'info', action: intro },
      { label: t('Speicherplatz und Duplikate …'), icon: 'layers', action: storageDialog },
      null,
      { label: t('Nach Updates suchen …'), icon: 'refresh', action: () => checkUpdate(true) },
      { label: t('Fehlerbericht erstellen …'), icon: 'file', action: errorReport },
      { label: t('Über Fusion Launcher'), action: about },
    ],
  };
}

function updateCommands() {
  const k = state.sel.size, f = state.selected;
  const any = k > 0 || (state.nav.kind === 'project' && !!currentProject());
  const list = selection();
  $('tOpen').disabled = k !== 1;
  $('tStl').disabled = !(k ? list.some(isDesign) : any);
  $('tSlicer').disabled = !list.some((x) => x.isStl) && !(k === 1 && isDesign(f));
  $('tCopy').disabled = $('tDelete').disabled = !any;
  $('tRename').disabled = !any || k > 1;
  $('tPaste').disabled = !state.nav.lib;
  if (!state.batch) $('statusSel').textContent = k > 1 ? n(k, '{n} Datei gewählt', '{n} Dateien gewählt') : f ? `${f.name}, ${fmtSize(f.size)}` : '';
}

async function setView(view) { await save({ view }); renderGrid(); }
function focusSearch() { $('search').focus(); $('search').select(); }

async function startFusion() {
  const r = await window.fl.launchFusion();
  toast(r.ok ? t('Fusion wird gestartet …') : r.error, r.ok ? '' : 'err');
}

/** Pfeiltasten: Auswahl bewegen, mit Shift erweitern */
let anchor = null;
function moveSelection(e) {
  const files = visibleFiles();
  if (!files.length) return;
  const cols = state.settings.view === 'list' ? 1 : getComputedStyle($('grid')).gridTemplateColumns.split(' ').length;
  const i = files.findIndex((f) => state.selected && f.path === state.selected.path);
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: -i, End: files.length - 1 - i }[e.key];
  const to = i < 0 ? 0 : i + step;
  if (to < 0 || to >= files.length || to === i) return;
  if (e.shiftKey && i >= 0) {
    if (anchor === null || !files[anchor] || state.sel.size < 2) anchor = i;
    state.sel = new Set(files.slice(Math.min(anchor, to), Math.max(anchor, to) + 1).map((f) => f.path));
    state.selected = files[to];
    showSelection();
  } else { anchor = null; select(files[to]); }
  [...$('grid').children].find((c) => c.file === files[to])?.scrollIntoView({ block: 'nearest' });
}

function onKey(e) {
  if (viewKey(e)) return;
  const k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey;
  if (ctrl && k === 'f') return focusSearch();
  if (ctrl && k === 'n') return e.shiftKey ? newProjectDialog() : newDesign();
  if (ctrl && k === ',') return openSettings();
  if (k === 'f5' || (ctrl && k === 'r')) return reload();
  if (k === 'f11') { e.preventDefault(); return state.sel.size === 1 && openFull(); }
  if (isTyping(document.activeElement)) {
    if (k === 'escape') document.activeElement.blur();
    return;
  }
  if (e.repeat && !k.startsWith('arrow')) return;
  if (ctrl && k === 'a') { e.preventDefault(); return selectAll(); }
  if (ctrl && k === 'c') return e.shiftKey ? state.selected && copyText(selection().map((f) => f.path).join('\r\n')) : cmd.copy();
  if (ctrl && k === 'v') return pasteHere();
  if (ctrl && k === 'd') return state.sel.size && duplicate(selection());
  if (ctrl && k === 'e') return cmd.stl();
  if (ctrl && k === 'p') return cmd.slicer();
  if (ctrl || e.altKey) return;
  if (k === 'f2') return cmd.rename();
  if (k === 'delete') return cmd.remove();
  if (k === 'escape') return deselect();
  if (k === 'enter' && document.activeElement.tagName !== 'BUTTON') return cmd.open();
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) { e.preventDefault(); moveSelection(e); }
}

// ------------------------------------------------------------ Start
Object.assign(ui, { reload, renderDetail, renderDetailInfo, selection, transfer, dropFiles, deleteFiles, addFolder, removeRoot });

async function init() {
  state.settings = await window.fl.getSettings();
  setLang(state.settings.language);
  await window.fl.setLanguage(lang);
  state.settings = await window.fl.getSettings();
  translateDom(document.body);
  applyTheme();

  const tool = (id, icon, label) => { $(id).innerHTML = ICON[icon] + (label ? `<span>${esc(t(label))}</span>` : ''); };
  tool('btnNew', 'plus', 'Neues Design');
  tool('btnNewProject', 'newFolder', 'Neues Projekt');
  tool('tOpen', 'open', 'Öffnen');
  tool('tStl', 'stl', 'STL exportieren');
  tool('tSlicer', 'slicer', 'Slicer');
  tool('tCopy', 'copy'); tool('tPaste', 'paste'); tool('tRename', 'rename'); tool('tDelete', 'trash');
  tool('btnFilter', 'filter', 'Filter'); tool('btnSort', 'sort', 'Sortieren'); tool('vGrid', 'grid'); tool('vList', 'list');
  $('btnNew').onclick = newDesign;
  $('btnNewProject').onclick = () => newProjectDialog();
  $('tOpen').onclick = cmd.open;
  $('tStl').onclick = cmd.stl;
  $('tSlicer').onclick = cmd.slicer;
  $('tCopy').onclick = cmd.copy;
  $('tPaste').onclick = pasteHere;
  $('tRename').onclick = cmd.rename;
  $('tDelete').onclick = cmd.remove;
  const drop = (id, items) => { $(id).onclick = () => { const r = $(id).getBoundingClientRect(); openMenu(items(), r.left, r.bottom + 2); }; };
  drop('btnFilter', filterMenu);
  drop('btnSort', sortMenu);
  $('vGrid').onclick = () => setView('grid');
  $('vList').onclick = () => setView('list');
  $('tileSize').value = state.settings.tileSize || 176;
  $('tileSize').oninput = (e) => { state.settings.tileSize = +e.target.value; updateColumns(); };
  $('tileSize').onchange = (e) => save({ tileSize: +e.target.value });

  initShell({ menus, onContext, onKey });
  initViewPane();
  initDnd();

  $('btnEmptyAdd').onclick = addFolder;
  $('btnLaunchFusion').onclick = startFusion;
  $('btnCancelBatch').onclick = () => { if (state.batch) state.batch.stop = true; };
  $('btnUpdate').onclick = updateDialog;
  $('search').oninput = (e) => { state.query = e.target.value; renderGrid(); };
  $('projectForm').onsubmit = submitNewProject;
  for (const b of document.querySelectorAll('dialog [data-close]')) b.onclick = () => b.closest('dialog').close();
  // Klick ins Leere (neben den Kacheln) -> zurück zur Hauptansicht
  $('grid').onclick = (e) => { if (!e.target.closest('.card, .list-head')) deselect(); };

  const sel = (fn) => () => state.selected && fn(state.selected);
  $('aOpen').onclick = $('aOpenFile').onclick = cmd.open;
  $('aStl').onclick = sel((f) => exportStl(f));
  $('aStlMore').innerHTML = ICON.down;
  $('aStlMore').onclick = sel((f) => {
    const r = $('aStlMore').getBoundingClientRect();
    const quality = async (q) => save({ stlQuality: q });
    openMenu([
      { label: t('Körper auswählen …'), icon: 'layers', action: () => exportDialog(f) },
      { label: t('STL-Ordner öffnen'), icon: 'folder', disabled: !f.stlCount, action: () => attempt(() => window.fl.openStlFolder(f.path)) },
      null, { head: t('STL-Qualität') },
      ...[['low', 'Niedrig'], ['medium', 'Mittel'], ['high', 'Hoch']].map(([q, l]) => ({ label: t(l), checked: state.settings.stlQuality === q, action: () => quality(q) })),
    ], r.right, r.bottom + 2, { alignRight: true });
  });
  $('aSlicer').onclick = cmd.slicer;
  $('aVersions').onclick = sel(versionsDialog);
  $('aPreview').onclick = sel(refreshPreview);
  $('aShow').onclick = sel((f) => attempt(() => window.fl.showInFolder(f.path)));
  $('aDelete').onclick = sel((f) => deleteFiles([f]));
  $('aWriteback').onclick = sel((f) => writeback(f.path));
  $('aDiscard').onclick = sel((f) => discard(f.path));
  $('aPrint').onclick = sel((f) => printDialog(f));
  $('dStar').innerHTML = ICON.star;
  $('dStar').onclick = sel((f) => patchInfo([f], { favorite: !f.info.favorite }));
  $('dStatus').innerHTML = `<option value="">${esc(t('Kein Status'))}</option>${Object.keys(STATUS).map((k) => `<option value="${k}">${esc(statusLabel(k))}</option>`).join('')}`;
  $('dStatus').onchange = sel((f) => patchInfo([f], { status: $('dStatus').value }));
  // die Notiz gehört zu dem Design, bei dem das Feld betreten wurde
  let noteOf = null;
  $('dNote').onfocus = () => { noteOf = state.selected; };
  $('dNote').onblur = () => { const f = noteOf; noteOf = null; if (f && f.info && $('dNote').value !== f.info.note) patchInfo([f], { note: $('dNote').value }); };

  $('detail').addEventListener('transitionend', (e) => {
    if (e.propertyName !== 'width') return;
    resizeView();
    // gewählte Kachel nach dem Einfahren sichtbar halten
    $('grid').querySelector('.card.selected')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  updateColumns();
  window.addEventListener('resize', updateColumns);

  window.fl.onLibraryChanged(reload);
  window.fl.onOpenFile(openFromOutside);
  window.fl.onUpdateProgress((p) => { if ($('uBar')) $('uBar').value = p; });

  await reload();
  renderWork();
  await window.fl.ready();
  pollBridge();
  setInterval(pollBridge, 4000);

  // Wer den Launcher schon benutzt, braucht keine Einführung (sie steht unter «Hilfe»)
  if (state.settings.introAgain || (!state.settings.onboarded && !state.files.length)) await intro();
  else if (!state.settings.onboarded) save({ onboarded: true });
  const start = await window.fl.takeOpenFile();
  if (start) openFromOutside(start);
  checkUpdate(false);
  setInterval(() => checkUpdate(false), 3600e3);
}

init().catch((e) => { window.fl.logError(`Start: ${e.stack || e}`); window.fl.ready(); });
