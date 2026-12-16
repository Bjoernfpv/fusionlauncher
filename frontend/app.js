// Gemeinsamer Zustand und Hilfen für alle Teile der Oberfläche.
import { locale, n, t } from './i18n.js';

export const $ = (id) => document.getElementById(id);

export const state = {
  settings: null,
  files: [],                  // Designs (.f3d)
  stls: [],
  others: [],                 // weitere Dateien (PDF, Bilder, STEP, G-Code …)
  roots: [],
  selected: null,             // zuletzt gewählte Datei (Detailbereich)
  sel: new Set(),             // Pfade aller gewählten Dateien
  nav: { kind: 'all' },       // all | fav | recent | project | f3d | stl | files  (+ lib, project)
  expanded: new Set(),
  query: '',
  filter: { show: 'all', status: '', tag: '', days: 0 },
  bridge: { online: false, docs: [] },
  busy: new Set(),
  batch: null,                // { cancel }
};

// Funktionen, die mehrere Teile brauchen; renderer.js trägt sie ein
export const ui = {};

// ------------------------------------------------------------ Formate
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtDate = (ms) => new Date(ms).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDay = (iso) => { const d = new Date(`${iso}T12:00`); return Number.isNaN(+d) ? iso : d.toLocaleDateString(locale(), { dateStyle: 'medium' }); };
export const fmtSize = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b ? `${Math.max(1, Math.round(b / 1e3))} kB` : '0 kB');
export const fmtMm = (v) => (v >= 100 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, '');
export const fmtDims = (d) => `${d.map(fmtMm).join(' × ')} mm`;
export const norm = (p) => p.replace(/\//g, '\\').toLowerCase();
export const baseName = (p) => p.split(/[\\/]/).pop();

const two = (x) => String(x).padStart(2, '0');
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** Ortszeit als JJJJMMTT-HHMMSS (Name einer Version) */
export const stampNow = () => { const d = new Date(); return `${today().replace(/-/g, '')}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; };
export const stampDate = (s) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15));

export const STATUS = { draft: 'Entwurf', ready: 'Druckbereit', done: 'Fertig' };
export const statusLabel = (s) => (STATUS[s] ? t(STATUS[s]) : '');

// ------------------------------------------------------------ Meldungen
export function toast(msg, kind = '', action) {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.onclick = () => { el.remove(); action.run(); };
    el.appendChild(b);
  }
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  // als Popover liegt die Meldung auch über offenen Dialogen
  try { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch { /* egal */ }
  setTimeout(() => el.remove(), kind === 'err' ? 8000 : action ? 9000 : 3500);
}

/** Führt fn aus und zeigt Fehler aus dem Rust-Teil als Meldung. Liefert null bei Fehler. */
export async function attempt(fn) {
  try { return (await fn()) ?? true; } catch (e) { toast(String(e), 'err'); window.fl.logError(String(e)); return null; }
}

export async function save(patch) {
  state.settings = await window.fl.setSettings(patch);
}

// ------------------------------------------------------------ Dateien
export const kindOf = (f) => (f.isStl ? 'stl' : f.isOther ? 'other' : 'f3d');
export const isDesign = (f) => !!f && !f.isStl && !f.isOther;
export const everything = () => [...state.files, ...state.stls, ...state.others];
export const byPath = (p) => everything().find((f) => norm(f.path) === norm(p));
/** Gewählte Dateien in der Reihenfolge der Bibliothek */
export const selection = () => everything().filter((f) => state.sel.has(f.path));
export const projectInfo = (lib, name) => state.roots.find((x) => x.path === lib)?.projects.find((p) => p.name === name);
export const allTags = () => {
  const m = new Map();
  for (const f of state.files) for (const x of f.info.tags) m.set(x.toLowerCase(), m.get(x.toLowerCase()) || x);
  return [...m.values()].sort((a, b) => a.localeCompare(b));
};

// Nur Dokumente, die wirklich in Fusion offen sind (oder als Arbeitskopie verwaist),
// gelten als "in Arbeit". Geschlossene Einträge, deren Cloud-Kopie das Add-in noch
// aufräumt ("closed"/"closing"), werden ausgeblendet.
const ACTIVE_STATES = new Set(['open', 'orphaned']);
export const activeDocs = () => state.bridge.docs.filter((d) => ACTIVE_STATES.has(d.state));
export const workEntry = (file) => activeDocs().find((d) => norm(d.path) === norm(file.path));

// ------------------------------------------------------------ Verbindung zu Fusion
export function setBridge(online, docs) {
  state.bridge.online = online;
  if (docs) state.bridge.docs = docs;
  state.bridge.known = true;
  if (!online) state.bridge.docs = [];
  $('bridgeDot').className = `dot ${online ? 'ok' : 'off'}`;
  $('bridgeText').textContent = online ? t('Mit Fusion verbunden') : t('Fusion läuft nicht');
  $('btnLaunchFusion').classList.toggle('hidden', online);
}

export function bridgeResult(res) {
  if (!res.ok && res.offline) {
    setBridge(false);
    toast(t('Fusion läuft nicht oder das Bridge-Add-in ist nicht aktiv.'), 'err');
  } else if (!res.ok) {
    toast(res.error || t('Unbekannter Fehler'), 'err');
  }
  return res;
}
export const call = async (route, payload) => bridgeResult(await window.fl.bridge(route, payload));

export async function ensureFusion() {
  if (state.bridge.online) return true;
  const res = await window.fl.bridge('status');
  if (res.ok) { setBridge(true, res.docs); return true; }
  toast(t('Fusion wird gestartet … das kann eine Minute dauern.'));
  const l = await window.fl.launchFusion();
  if (!l.ok) { toast(l.error, 'err'); return false; }
  for (let i = 0; i < 60; i++) {           // max. ~3 Minuten warten
    await new Promise((r) => setTimeout(r, 3000));
    const s = await window.fl.bridge('status');
    if (s.ok) { setBridge(true, s.docs); return true; }
  }
  toast(t('Fusion wurde gestartet, aber das Bridge-Add-in meldet sich nicht. Ist es aktiviert?'), 'err');
  return false;
}

export async function withBusy(f, text, fn) {
  state.busy.add(f.path);
  ui.renderDetailInfo();
  if (text) toast(text);
  try { return await fn(); } finally {
    state.busy.delete(f.path);
    ui.renderDetailInfo();
  }
}

/** Dateien, die noch in Fusion offen sind, nicht anfassen: das Add-in würde sie sonst neu anlegen. */
export async function inUse(match) {
  if ([...state.busy].some((p) => match(norm(p)))) { toast(t('Für diese Datei läuft gerade eine Aktion.'), 'err'); return true; }
  let docs = state.bridge.docs;
  const res = await window.fl.bridge('status');
  if (res.ok) { setBridge(true, res.docs); docs = res.docs; }
  const hit = docs.find((d) => match(norm(d.path)));
  if (!hit) return false;
  const name = baseName(hit.path).replace(/\.f3d$/i, '');
  toast(hit.state === 'orphaned'
    ? t('Von «{name}» gibt es noch eine Cloud-Arbeitskopie. Zuerst wiederherstellen oder verwerfen.', { name })
    : t('«{name}» ist in Fusion geöffnet. Zuerst dort schliessen.', { name }), 'err');
  return true;
}
export const isOneOf = (files) => { const s = new Set(files.map((f) => norm(f.path))); return (p) => s.has(p); };
export const isInside = (dir) => (p) => p.startsWith(`${norm(dir).replace(/\\+$/, '')}\\`);

/** Arbeitet eine Liste nacheinander ab, mit Anzeige und Abbrechen in der Statusleiste. */
export async function runBatch(items, text, fn) {
  if (state.batch) { toast(t('Es läuft schon eine Aufgabe. Bitte warten oder abbrechen.'), 'err'); return null; }
  const b = { stop: false };
  state.batch = b;
  $('btnCancelBatch').classList.remove('hidden');
  let good = 0, i = 0;
  try {
    for (const x of items) {
      if (b.stop) break;
      $('statusSel').textContent = text(++i, items.length, x);
      if (await fn(x)) good++;
    }
  } finally {
    state.batch = null;
    $('btnCancelBatch').classList.add('hidden');
  }
  return { good, stopped: b.stop };
}

export { n, t };
