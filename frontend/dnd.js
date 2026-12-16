// Ziehen und Ablegen: Dateien von aussen hinein, Designs zwischen Projekten.
import { $, state, t, toast, ui } from './app.js';

let ghost = null, target = null;

/** Zeile im Projektbaum oder Hauptbereich unter dem Mauszeiger */
function targetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const row = el && el.closest('.trow');
  if (row && row.drop) return { el: row, ...row.drop };
  if (el && el.closest('.main') && state.nav.lib) return { el: $('grid'), lib: state.nav.lib, project: state.nav.project || '' };
  return null;
}

function mark(x) {
  if (target && target.el !== x?.el) target.el.classList.remove('drop');
  target = x;
  if (x) x.el.classList.add('drop');
}

export function initDnd() {
  // --- innerhalb des Fensters, mit Zeigerereignissen (das Ziehen des Browsers ist aus)
  let start = null;
  $('grid').addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.card');
    if (card && e.button === 0 && !e.target.closest('button')) start = { x: e.clientX, y: e.clientY, file: card.file };
  });
  window.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (!ghost) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return;
      start.files = state.sel.has(start.file.path) ? ui.selection() : [start.file];
      ghost = document.createElement('div');
      ghost.className = 'ghost';
      document.body.appendChild(ghost);
      document.body.classList.add('dragging');
    }
    const row = targetAt(e.clientX, e.clientY);
    mark(row && row.el !== $('grid') ? row : null);
    const what = start.files.length === 1 ? start.files[0].name : t('{n} Dateien', { n: start.files.length });
    ghost.textContent = target ? t(e.ctrlKey ? '{what} nach «{to}» kopieren' : '{what} nach «{to}» verschieben', { what, to: target.project || t('Ohne Projekt') }) : what;
    ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
  });
  const end = (drop, e) => {
    const s = start, to = target, was = !!ghost;
    start = null;
    if (!was) return;
    ghost.remove();
    ghost = null;
    mark(null);
    document.body.classList.remove('dragging');
    // der Klick nach dem Loslassen soll die Auswahl nicht ändern
    const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', swallow, true);
    setTimeout(() => window.removeEventListener('click', swallow, true), 50);
    if (drop && to) ui.transfer(s.files, to.lib, to.project, e.ctrlKey);
  };
  window.addEventListener('pointerup', (e) => end(true, e));
  window.addEventListener('pointercancel', (e) => end(false, e));
  window.addEventListener('keydown', (e) => { if (ghost && e.key === 'Escape') { e.stopPropagation(); end(false, e); } }, true);

  // --- von aussen (Explorer)
  window.fl.onFileDrop((type, at, paths) => {
    if (document.querySelector('dialog[open]')) return;
    if (type === 'leave') { mark(null); $('dropHint').classList.add('hidden'); return; }
    const to = at && targetAt(at.x, at.y);
    if (type !== 'drop') {
      mark(to);
      $('dropHint').textContent = to ? t('In «{to}» ablegen', { to: to.project || t('Ohne Projekt') }) : t('Loslassen, dann Projekt wählen');
      $('dropHint').classList.remove('hidden');
      return;
    }
    mark(null);
    $('dropHint').classList.add('hidden');
    if (!paths.length) return;
    if (!state.roots.length) return toast(t('Zuerst einen Arbeitsordner hinzufügen.'), 'err');
    ui.dropFiles(paths, to);
  });
}
