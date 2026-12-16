// App-Rahmen: Titelleiste, Menüs, Dialoge, Tastatur – alles, was aus der
// Webseite ein Programm macht. Kennt die Bibliothek nicht.
import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICON = {
  open: I('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  folder: I('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>'),
  newFolder: I('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M12 10.5v5M9.5 13h5"/>'),
  stl: I('<path d="M12 4v10M8 10.5l4 4 4-4"/><path d="M5 19h14"/>'),
  copy: I('<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>'),
  paste: I('<rect x="5" y="5" width="14" height="15.5" rx="1.5"/><path d="M9 5V3.5h6V5M9 11h6M9 15h4"/>'),
  rename: I('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>'),
  trash: I('<path d="M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5 7.5 20h9l1-13.5M10 10.5v5.5M14 10.5v5.5"/>'),
  refresh: I('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/>'),
  save: I('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  down: I('<path d="m6 9.5 6 6 6-6"/>'),
  star: I('<path d="m12 4 2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7 9.6 9z"/>'),
  clock: I('<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>'),
  versions: I('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9M12 8v4.5l3 1.8"/>'),
  slicer: I('<path d="M5 7.5 12 4l7 3.5-7 3.5zM5 12l7 3.5 7-3.5M5 16.5 12 20l7-3.5"/>'),
  move: I('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M8.5 13h7M13 10.5l2.5 2.5-2.5 2.5"/>'),
  zip: I('<path d="M6 3.5h9l4 4V20.5H6z"/><path d="M10 3.5v2M12 5.5v2M10 7.5v2M12 9.5v2M10.2 13h2.6v3.5h-2.6z"/>'),
  print: I('<path d="M5 20V5h14v15M3.5 20h17M9 5v4h6V5M12 9v2.5M8.5 17h7M9.5 14.5h5"/>'),
  file: I('<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4"/>'),
  filter: I('<path d="M4 6h16M7 12h10M10 18h4"/>'),
  sort: I('<path d="M8 5v14M8 19l-3-3M8 19l3-3M16 19V5M16 5l-3 3M16 5l3 3"/>'),
  grid: I('<rect x="4.5" y="4.5" width="6" height="6" rx="1"/><rect x="13.5" y="4.5" width="6" height="6" rx="1"/><rect x="4.5" y="13.5" width="6" height="6" rx="1"/><rect x="13.5" y="13.5" width="6" height="6" rx="1"/>'),
  list: I('<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>'),
  more: I('<path d="M6 12h.01M12 12h.01M18 12h.01"/>'),
  check: I('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  close: I('<path d="M6 6l12 12M18 6 6 18"/>'),
  expand: I('<path d="M14 4.5h5.5V10M19.5 4.5l-6 6M10 19.5H4.5V14M4.5 19.5l6-6"/>'),
  cube: I('<path d="M12 3.5 19.5 8v8.5L12 20.5 4.5 16.5V8z"/><path d="m4.5 8 7.5 4.2L19.5 8M12 12.2v8.3"/>'),
  wire: I('<path d="M12 3.5 19.5 8v8.5L12 20.5 4.5 16.5V8z"/><path d="m4.5 8 15 8.5M19.5 8l-15 8.5M12 3.5v17"/>'),
  ruler: I('<path d="M3.5 15.5 15.5 3.5l5 5-12 12z"/><path d="m7 12 2 2M10 9l2.5 2.5M13 6l2 2"/>'),
  section: I('<path d="M12 3v18" stroke-dasharray="2.5 2.5"/><path d="M9 6H5v12h4"/><path d="M15 6h4v12h-4z" fill="currentColor" fill-opacity=".35"/>'),
  layers: I('<path d="M5 8.5 12 5l7 3.5-7 3.5zM5 13.5l7 3.5 7-3.5"/>'),
  info: I('<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>'),
  settings: I('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const isTyping = (el) => !!el && el.matches('input, textarea, select');

// ------------------------------------------------------------ Menüs
// Eintrag: { label, icon, key, action, disabled, danger, checked } oder null = Trennlinie
let menu = null; // { el, onClose }

export function closeMenu() {
  if (!menu) return;
  const m = menu;
  menu = null;
  m.el.remove();
  if (m.onClose) m.onClose();
}

export function openMenu(items, x, y, { onClose, onSide, alignRight } = {}) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  const hasMark = items.some((i) => i && !i.head && (i.icon || i.checked !== undefined));
  for (const it of items) {
    if (it && it.head) { el.appendChild(Object.assign(document.createElement('div'), { className: 'menu-head', textContent: it.head })); continue; }
    if (!it) { el.appendChild(Object.assign(document.createElement('div'), { className: 'menu-sep' })); continue; }
    const row = document.createElement('div');
    row.className = `menu-item ${it.disabled ? 'disabled' : ''} ${it.danger ? 'danger' : ''}`;
    row.setAttribute('role', 'menuitem');
    if (it.disabled) row.setAttribute('aria-disabled', 'true');
    const mark = it.checked ? '✓' : it.icon ? ICON[it.icon] : '';
    row.innerHTML = `${hasMark ? `<span class="menu-ico">${mark}</span>` : ''}<span class="grow">${esc(it.label)}</span>${it.key ? `<span class="menu-key">${esc(it.key)}</span>` : ''}`;
    row.onmouseenter = () => mark_(row);
    row.run = () => { if (it.disabled) return; closeMenu(); it.action(); };
    row.onclick = row.run;
    el.appendChild(row);
  }
  function mark_(row) {
    el.querySelectorAll('.hot').forEach((r) => r.classList.remove('hot'));
    if (row && !row.classList.contains('disabled')) row.classList.add('hot');
  }
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).appendChild(el);
  // am Fensterrand nach links bzw. oben aufklappen
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, alignRight || x + r.width > innerWidth - 4 ? x - r.width : x)}px`;
  el.style.top = `${Math.max(4, y + r.height > innerHeight - 4 ? Math.min(y, innerHeight - 4) - r.height : y)}px`;
  menu = {
    el, onClose,
    key(e) {
      const rows = [...el.querySelectorAll('.menu-item:not(.disabled)')];
      const i = rows.findIndex((x) => x.classList.contains('hot'));
      if (e.key === 'ArrowDown') mark_(rows[(i + 1) % rows.length]);
      else if (e.key === 'ArrowUp') mark_(rows[(i <= 0 ? rows.length : i) - 1]);
      else if (e.key === 'Enter' && i >= 0) rows[i].run();
      else if (e.key === 'ArrowRight' && onSide) onSide(1);
      else if (e.key === 'ArrowLeft' && onSide) onSide(-1);
      else if (e.key === 'Escape' || e.key === 'Alt') closeMenu();
    },
  };
}

// Menüleiste: erster Klick öffnet, danach genügt Darüberfahren (wie in jedem Programm)
function initMenubar(getMenus) {
  const bar = $('menubar');
  const names = Object.keys(getMenus());
  let openIdx = -1;
  const show = (i) => {
    const idx = (i + names.length) % names.length;
    const b = bar.children[idx];
    const r = b.getBoundingClientRect();
    openMenu(getMenus()[names[idx]], r.left, r.bottom, {
      onClose: () => { b.classList.remove('active'); openIdx = -1; },
      onSide: (d) => show(idx + d),
    });
    openIdx = idx;
    b.classList.add('active');
  };
  names.forEach((n, i) => {
    const b = document.createElement('button');
    b.textContent = n;
    b.tabIndex = -1;
    b.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button !== 0) return;
      if (openIdx === i) closeMenu(); else show(i);
    };
    b.onmouseenter = () => { if (openIdx >= 0 && openIdx !== i) show(i); };
    bar.appendChild(b);
  });
}

// ------------------------------------------------------------ Dialoge
/**
 * Dialog im Stil der App. Liefert null bei Abbruch, sonst { value, checked }.
 * opts: { title, text, note, input:{label,value,select}, check:{label,value}, ok, danger, cancel }
 */
export function ask(opts) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'dlg';
    d.innerHTML = `<form method="dialog">
      <div class="dlg-title">${esc(opts.title)}</div>
      <div class="dlg-body">
        ${opts.text ? `<p>${esc(opts.text)}</p>` : ''}
        ${opts.input ? `<label class="fld"><span>${esc(opts.input.label)}</span><input class="txt" autocomplete="off" spellcheck="false"></label>` : ''}
        ${opts.select ? `<label class="fld"><span>${esc(opts.select.label)}</span><select>${opts.select.options.map((o) => `<option value="${esc(o.value)}" ${o.value === opts.select.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>` : ''}
        ${opts.check ? `<label class="chk"><input type="checkbox" ${opts.check.value ? 'checked' : ''}><span>${esc(opts.check.label)}</span></label>` : ''}
        ${opts.note ? `<p class="note">${esc(opts.note)}</p>` : ''}
      </div>
      <div class="dlg-actions">
        <button type="submit" class="btn ${opts.danger ? 'btn-danger-solid' : 'btn-primary'}" value="ok">${esc(opts.ok || 'OK')}</button>
        ${opts.cancel === false ? '' : `<button type="button" class="btn" data-cancel>${esc(t('Abbrechen'))}</button>`}
      </div></form>`;
    const inp = d.querySelector('input.txt, select');
    const chk = d.querySelector('input[type=checkbox]');
    const sel = d.querySelector('select');
    let result = null;
    d.querySelector('form').onsubmit = () => { result = { value: opts.input && inp.value, select: sel && sel.value, checked: !!(chk && chk.checked) }; };
    const c = d.querySelector('[data-cancel]');
    if (c) c.onclick = () => d.close();
    d.onclose = () => { d.remove(); resolve(result); };
    document.body.appendChild(d);
    if (inp && opts.input) inp.value = opts.input.value || '';
    d.showModal();
    if (inp) { inp.focus(); if (opts.input) inp.select(); }
    else d.querySelector(opts.danger && c ? '[data-cancel]' : '[type=submit]').focus();
  });
}

/**
 * Grösserer Dialog mit eigenem Inhalt. Liefert { el, body, close }, `closed` ist
 * ein Promise. Schliesst mit Escape und dem Knopf unten rechts.
 */
export function panel({ title, html, cls = '', actions = [], closeLabel }) {
  const d = document.createElement('dialog');
  d.className = `dlg ${cls}`;
  d.innerHTML = `<div class="dlg-title">${esc(title)}</div><div class="dlg-body">${html || ''}</div>
    <div class="dlg-actions"><span class="grow dlg-left"></span></div>`;
  const bar = d.querySelector('.dlg-actions');
  const close = () => d.close();
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn ${a.primary ? 'btn-primary' : ''}`;
    b.textContent = a.label;
    if (a.id) b.id = a.id;
    b.onclick = () => a.action({ el: d, close });
    if (a.left) d.querySelector('.dlg-left').appendChild(b); else bar.appendChild(b);
  }
  const c = document.createElement('button');
  c.type = 'button';
  c.className = `btn ${actions.some((a) => a.primary) ? '' : 'btn-primary'}`;
  c.textContent = closeLabel || t('Schliessen');
  c.onclick = close;
  bar.appendChild(c);
  const closed = new Promise((ok) => { d.onclose = () => { d.remove(); ok(); }; });
  document.body.appendChild(d);
  d.showModal();
  return { el: d, body: d.querySelector('.dlg-body'), close, closed };
}

export const dialogOpen = () => !!document.querySelector('dialog[open]');

// ------------------------------------------------------------ Textfelder: Ausschneiden/Kopieren/Einfügen
function textMenu(el, x, y) {
  const a = el.selectionStart, b = el.selectionEnd;
  const sel = el.value.slice(a, b);
  const put = (t) => {
    el.focus();
    el.setRangeText(t, a, b, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  openMenu([
    { label: t('Ausschneiden'), key: 'Ctrl+X', disabled: !sel, action: () => { window.fl.writeText(sel); put(''); } },
    { label: t('Kopieren'), key: 'Ctrl+C', disabled: !sel, action: () => window.fl.writeText(sel) },
    { label: t('Einfügen'), key: 'Ctrl+V', action: async () => put((await window.fl.readText()).replace(/\s*[\r\n]+\s*/g, ' ')) },
    null,
    { label: t('Alles markieren'), key: 'Ctrl+A', disabled: !el.value, action: () => { el.focus(); el.select(); } },
  ], x, y);
}

// ------------------------------------------------------------ Start
/** menus: () => ({ Name: [Einträge] }), onContext(e): Kontextmenü der App, onKey(e): Tastenkürzel */
export function initShell({ menus, onContext, onKey }) {
  initMenubar(menus);

  // --- Fenster
  const win = window.fl.window;
  $('winMin').onclick = () => win.minimize();
  $('winMax').onclick = () => win.toggleMaximize();
  $('winClose').onclick = () => win.close();
  const sync = async () => document.body.classList.toggle('maximized', await win.isMaximized());
  win.onResized(sync);
  sync();
  window.addEventListener('blur', () => { document.body.classList.add('inactive'); closeMenu(); });
  window.addEventListener('focus', () => document.body.classList.remove('inactive'));

  // --- nie das Browser-Menü zeigen
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    closeMenu();
    if (e.target.matches('input:not([type=checkbox], [type=range], [type=date], [type=radio]), textarea')) return textMenu(e.target, e.clientX, e.clientY);
    if (!dialogOpen()) onContext(e);
  });
  document.addEventListener('mousedown', (e) => {
    if (menu && !menu.el.contains(e.target)) closeMenu();
    if (e.button === 1) e.preventDefault();               // kein Autoscroll mit der mittleren Taste
    // Symbolleisten nehmen keinen Fokus, sonst löst Enter danach den Knopf nochmals aus
    if (e.target.closest('.titlebar, .toolbar, .statusbar, .tree') && !isTyping(e.target)) {
      if (isTyping(document.activeElement)) document.activeElement.blur();
      if (e.target.closest('button')) e.preventDefault();
    }
  });
  window.addEventListener('resize', closeMenu);
  document.addEventListener('scroll', (e) => { if (menu && !menu.el.contains(e.target)) closeMenu(); }, true);

  // --- Browser-Verhalten abschalten
  document.addEventListener('dragstart', (e) => e.preventDefault());
  for (const t of ['dragover', 'drop']) document.addEventListener(t, (e) => e.preventDefault());
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  // Neu laden, Drucken, Quelltext, Suche, Zoom, Downloads … gehören zum Browser, nicht zur App
  const BROWSER = new Set(['r', 'p', 'u', 'g', 'j', 'h', 's', 'o', 'n', 'd', 'f', '+', '-', '=', '0']);
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && BROWSER.has(k)) e.preventDefault();
    if (['f3', 'f5', 'f7', 'f12', 'browserback', 'browserforward'].includes(k)) e.preventDefault();
    if (e.altKey && (k === 'arrowleft' || k === 'arrowright')) e.preventDefault();
    if (menu) {
      if (k !== 'f4') e.preventDefault();
      return menu.key(e);
    }
    if (!dialogOpen()) onKey(e);
  });

  // --- Trennlinie der Seitenleiste
  const split = $('splitter');
  const setW = (w) => document.documentElement.style.setProperty('--side', `${Math.min(420, Math.max(190, w))}px`);
  try { const w = +localStorage.getItem('side'); if (w) setW(w); } catch { /* egal */ }
  split.onpointerdown = (e) => {
    split.setPointerCapture(e.pointerId);
    split.onpointermove = (m) => { setW(m.clientX); window.dispatchEvent(new Event('resize')); };
    split.onpointerup = () => {
      split.onpointermove = null;
      try { localStorage.setItem('side', parseInt(getComputedStyle(document.documentElement).getPropertyValue('--side'), 10)); } catch { /* egal */ }
    };
  };
}
