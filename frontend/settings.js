// Einstellungen, Einführung, Updates, Fehlerbericht, Speicherplatz.
import { $, attempt, baseName, esc, fmtSize, n, save, state, t, toast, today, ui } from './app.js';
import { lang } from './i18n.js';
import { ask, panel } from './shell.js';
import { chooseSlicer } from './exports.js';

export function applyTheme() {
  const s = state.settings.theme || 'dark';
  const light = s === 'light' || (s === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  Promise.resolve(window.fl.window.setTheme(s === 'auto' ? null : light ? 'light' : 'dark')).catch(() => {});
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => state.settings && applyTheme());

const sel = (id, label, value, opts) => `<label class="fld"><span>${esc(label)}</span><select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const chk = (id, label, on, note) => `<label class="chk"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span></label>`;
const LANGS = () => [['auto', t('Automatisch (wie Windows)')], ['de', 'Deutsch'], ['en', 'English']];
const THEMES = () => [['dark', t('Dunkel')], ['light', t('Hell')], ['auto', t('Automatisch (wie Windows)')]];

async function changeLanguage(v) {
  await save({ language: v });
  location.reload();
}

async function toggleF3d(box) {
  const r = await attempt(() => window.fl.setF3dDefault(box.checked));
  if (!r) { box.checked = !box.checked; return; }
  if (box.checked && r.blocked) {
    box.checked = false;
    toast(t('In Windows ist für .f3d schon ein anderes Programm festgelegt. Wähle dort bei .f3d den Fusion Launcher.'), 'err');
  }
}

async function toggleTray(on) {
  await save({ tray: on });
  await window.fl.applyTray();
}

export async function openSettings(tab = 'general') {
  const s = state.settings;
  const [sys, tpl] = await Promise.all([window.fl.systemState(), window.fl.templates()]);
  const example = () => {
    const p = $('sPattern').value.trim() || '{projekt}_{koerper}';
    const v = { projekt: 'Speedbuild', project: 'Speedbuild', design: t('Rahmen'), modell: t('Rahmen'), model: t('Rahmen'), koerper: 'Arm', body: 'Arm', datum: today(), date: today(), version: '3', nr: '3' };
    $('sExample').textContent = `${t('Beispiel')}: ${p.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m)}.stl`;
  };
  const dlg = panel({
    title: t('Einstellungen'), cls: 'dlg-xl',
    html: `<div class="tabs">${[['general', t('Allgemein')], ['export', t('Export')], ['library', t('Bibliothek')]].map(([k, l]) => `<button type="button" data-tab="${k}">${esc(l)}</button>`).join('')}</div>
      <section data-page="general">
        <div class="two">${sel('sLang', t('Sprache'), s.language || 'auto', LANGS())}${sel('sTheme', t('Design'), s.theme || 'dark', THEMES())}</div>
        ${chk('sF3d', t('Doppelklick auf .f3d-Dateien öffnet den Fusion Launcher'), sys.f3dDefault)}
        ${chk('sTray', t('Im Infobereich weiterlaufen'), s.tray, t('Beim Schliessen des Fensters bleibt der Launcher als Symbol neben der Uhr.'))}
        ${chk('sAuto', t('Mit Windows starten'), sys.autostart)}
        ${chk('sUpd', t('Nach Updates suchen'), s.updateCheck !== false, t('Fragt einmal pro Tag bei fusionlauncher.volarix.ch nach einer neuen Version.'))}
      </section>
      <section data-page="export">
        ${sel('sQuality', t('STL-Qualität'), s.stlQuality, [['low', t('Niedrig')], ['medium', t('Mittel')], ['high', t('Hoch')]])}
        <label class="fld"><span>${esc(t('Dateiname der STL-Dateien'))}</span><input class="txt" id="sPattern" value="${esc(s.exportPattern || '')}" placeholder="${esc(t('Standard: Projekt, bei mehreren Körpern Projekt_Körper'))}" spellcheck="false"></label>
        <div class="chips" id="sTokens">${(lang === 'en' ? ['project', 'design', 'body', 'date', 'version'] : ['projekt', 'design', 'koerper', 'datum', 'version']).map((x) => `<button type="button" class="chip">{${x}}</button>`).join('')}</div>
        <p class="note" id="sExample"></p>
        <p class="note">${esc(t('Mit Datum oder Version im Namen bleiben frühere Exporte liegen, sonst wird der letzte Export ersetzt.'))}</p>
        <div class="fld"><span>${esc(t('Slicer'))}</span><div class="row"><input id="sSlicer" class="txt" readonly placeholder="${esc(t('Noch nicht gewählt'))}" value="${esc(s.slicerPath || '')}"><button type="button" id="sSlicerPick" class="btn">${esc(t('Wählen …'))}</button></div></div>
      </section>
      <section data-page="library">
        <div class="fld"><span>${esc(t('Arbeitsordner'))}</span><ul id="sFolders" class="folder-list"></ul><div><button type="button" id="sAddFolder" class="btn">${esc(t('Hinzufügen …'))}</button></div></div>
        <div class="fld"><span>${esc(t('Fusion-Programm'))}</span><div class="row"><input id="sFusion" class="txt" readonly placeholder="${esc(t('Wird automatisch gefunden'))}" value="${esc(s.fusionPath || '')}"><button type="button" id="sFusionPick" class="btn">${esc(t('Durchsuchen …'))}</button></div></div>
        <div class="fld"><span>${esc(t('Projektvorlagen'))}</span><ul id="sTpl" class="folder-list"></ul><p class="note">${esc(t('Neue Vorlage: Rechtsklick auf ein Projekt › Als Vorlage speichern. {projekt} in Dateinamen wird durch den Projektnamen ersetzt.'))}</p></div>
      </section>`,
  });
  const b = dlg.body;
  const show = (k) => {
    b.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === k));
    b.querySelectorAll('[data-page]').forEach((x) => x.classList.toggle('hidden', x.dataset.page !== k));
  };
  b.querySelectorAll('[data-tab]').forEach((x) => { x.onclick = () => show(x.dataset.tab); });
  show(tab);

  $('sLang').onchange = (e) => changeLanguage(e.target.value);
  $('sTheme').onchange = async (e) => { await save({ theme: e.target.value }); applyTheme(); };
  $('sF3d').onchange = (e) => toggleF3d(e.target);
  $('sTray').onchange = (e) => toggleTray(e.target.checked);
  $('sAuto').onchange = async (e) => { if (!(await attempt(() => window.fl.setAutostart(e.target.checked)))) e.target.checked = !e.target.checked; };
  $('sUpd').onchange = (e) => save({ updateCheck: e.target.checked });

  $('sQuality').onchange = (e) => save({ stlQuality: e.target.value });
  $('sPattern').oninput = example;
  $('sPattern').onchange = (e) => save({ exportPattern: e.target.value.trim() });
  $('sTokens').onclick = (e) => {
    if (!e.target.matches('.chip')) return;
    const i = $('sPattern');
    i.value = i.value ? `${i.value}_${e.target.textContent}` : e.target.textContent;
    example();
    save({ exportPattern: i.value.trim() });
  };
  example();
  $('sSlicerPick').onclick = async () => { if (await chooseSlicer()) $('sSlicer').value = state.settings.slicerPath; };
  $('sFusionPick').onclick = async () => { state.settings = await window.fl.pickFusionExe(); $('sFusion').value = state.settings.fusionPath || ''; };

  const row = (ul, label, fn) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow">${esc(label)}</span><button type="button" class="btn btn-small">${esc(t('Entfernen'))}</button>`;
    li.querySelector('button').onclick = fn;
    ul.appendChild(li);
  };
  const folders = () => {
    $('sFolders').innerHTML = state.roots.length ? '' : `<li class="muted">${esc(t('Noch kein Arbeitsordner'))}</li>`;
    for (const r of state.roots) row($('sFolders'), r.path, async () => { await ui.removeRoot(r); folders(); });
  };
  folders();
  $('sAddFolder').onclick = async () => { await ui.addFolder(); folders(); };
  const templates = (list) => {
    $('sTpl').innerHTML = list.length ? '' : `<li class="muted">${esc(t('Noch keine Vorlagen'))}</li>`;
    for (const x of list) {
      row($('sTpl'), x, async () => {
        const r = await ask({ title: t('Vorlage löschen'), text: t('Vorlage «{name}» in den Papierkorb verschieben?', { name: x }), ok: t('Löschen'), danger: true });
        if (r && (await attempt(() => window.fl.deleteTemplate(x)))) templates(await window.fl.templates());
      });
    }
  };
  templates(tpl);
}

// ------------------------------------------------------------ Einführung
export async function intro() {
  let step = 0;
  const sys = await window.fl.systemState();
  const s = () => state.settings;
  const pages = [
    () => [t('Willkommen beim Fusion Launcher'), `<p>${esc(t('Deine Fusion-Designs liegen als .f3d-Dateien auf deinem PC. Der Launcher zeigt sie mit Vorschau und öffnet sie per Klick in Fusion.'))}</p>
      <div class="two">${sel('iLang', t('Sprache'), s().language || 'auto', LANGS())}${sel('iTheme', t('Design'), s().theme || 'dark', THEMES())}</div>`],
    () => [t('Wo liegen deine Designs?'), `<p>${esc(t('Jeder Unterordner im Arbeitsordner ist ein Projekt. Darin liegen f3d (Designs), stl (Exporte) und files (Pläne, Bilder, G-Code).'))}</p>
      <ul class="folder-list">${state.roots.map((r) => `<li>${esc(r.path)}</li>`).join('') || `<li class="muted">${esc(t('Noch kein Arbeitsordner'))}</li>`}</ul>
      <div><button type="button" class="btn" id="iFolder">${esc(t('Anderen Ordner hinzufügen …'))}</button></div>`],
    () => [t('Drucken und Windows'), `<div class="fld"><span>${esc(t('Slicer'))}</span><div class="row"><input id="iSlicer" class="txt" readonly placeholder="${esc(t('Noch nicht gewählt'))}" value="${esc(s().slicerPath || '')}"><button type="button" id="iPick" class="btn">${esc(t('Wählen …'))}</button></div></div>
      ${chk('iF3d', t('Doppelklick auf .f3d-Dateien öffnet den Fusion Launcher'), sys.f3dDefault)}
      ${chk('iUpd', t('Nach Updates suchen'), s().updateCheck !== false, t('Fragt einmal pro Tag bei fusionlauncher.volarix.ch nach einer neuen Version.'))}`],
    () => [t('So funktioniert es'), `<ol class="steps"><li>${esc(t('Design öffnen: Doppelklick. Fusion arbeitet mit einer Kopie in der Cloud, gespeichert wird zurück auf deinen PC.'))}</li>
      <li>${esc(t('Exportieren: Ctrl+E legt jeden Körper als STL ab, danach öffnest du ihn direkt im Slicer.'))}</li>
      <li>${esc(t('Ordnen: Dateien ins Fenster ziehen, zwischen Projekten verschieben, mit Tags und Status versehen.'))}</li>
      <li>${esc(t('Zurück: Unter «Versionen» liegen frühere Stände, auch zum Vergleichen in 3D.'))}</li></ol>
      <p class="note">${esc(t('Läuft Fusion gerade, starte es einmal neu, damit das Add-in geladen wird.'))}</p>`],
  ];
  const dlg = panel({
    title: '', cls: 'dlg-intro', closeLabel: t('Überspringen'), actions: [
      { label: t('Zurück'), id: 'iBack', action: () => { step--; draw(); } },
      { label: t('Weiter'), id: 'iNext', primary: true, action: ({ close }) => { if (++step >= pages.length) close(); else draw(); } },
    ],
  });
  const draw = () => {
    const [title, html] = pages[step]();
    dlg.el.querySelector('.dlg-title').textContent = title;
    dlg.body.innerHTML = `${html}<div class="dots">${pages.map((_, i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>`;
    $('iBack').disabled = !step;
    $('iNext').textContent = step === pages.length - 1 ? t('Los gehts') : t('Weiter');
    const on = (id, ev, fn) => { if ($(id)) $(id)[ev] = fn; };
    on('iLang', 'onchange', async (e) => { await save({ introAgain: true }); changeLanguage(e.target.value); });
    on('iTheme', 'onchange', async (e) => { await save({ theme: e.target.value }); applyTheme(); });
    on('iFolder', 'onclick', async () => { await ui.addFolder(); draw(); });
    on('iPick', 'onclick', async () => { if (await chooseSlicer()) $('iSlicer').value = s().slicerPath; });
    on('iF3d', 'onchange', (e) => toggleF3d(e.target));
    on('iUpd', 'onchange', (e) => save({ updateCheck: e.target.checked }));
  };
  draw();
  await dlg.closed;
  await save({ onboarded: true, introAgain: false });
}

// ------------------------------------------------------------ Updates vom eigenen Server
let latest = null;

export async function checkUpdate(manual) {
  if (!manual) {
    if (state.settings.updateCheck === false || Date.now() - (state.settings.lastUpdateCheck || 0) < 20 * 3600e3) return;
  }
  let r;
  try { r = await window.fl.checkUpdate(); } catch (e) { if (manual) toast(String(e), 'err'); return; }
  await save({ lastUpdateCheck: Date.now() });
  if (!r.newer) { if (manual) toast(t('Du hast die neuste Version.'), 'ok'); return; }
  latest = r.latest;
  const b = $('btnUpdate');
  b.textContent = t('Version {v} ist da', { v: latest.version });
  b.classList.remove('hidden');
  if (manual) updateDialog();
}

export function updateDialog() {
  if (!latest) return;
  const notes = latest.notes?.[lang] || latest.notes?.de || t('Was neu ist, steht auf fusionlauncher.volarix.ch.');
  const dlg = panel({
    title: t('Version {v} ist da', { v: latest.version }), closeLabel: t('Später'),
    html: `<p class="pre">${esc(notes)}</p><p class="note">${esc(t('Der Launcher lädt die Setup-Datei ({size}), prüft sie und startet danach neu. Einstellungen und Designs bleiben. Läuft Fusion, starte es danach einmal neu.', { size: fmtSize(latest.size) }))}</p>
      <progress id="uBar" class="hidden" max="100" value="0"></progress>`,
    actions: [{ label: t('Jetzt installieren'), primary: true, id: 'uGo', action: async () => {
      if (state.batch || state.busy.size) return toast(t('Es läuft noch eine Aufgabe. Bitte zuerst abwarten.'), 'err');
      $('uGo').disabled = true;
      $('uBar').classList.remove('hidden');
      if (!(await attempt(() => window.fl.installUpdate(latest.version))) && $('uGo')) {
        $('uGo').disabled = false;
        $('uBar').classList.add('hidden');
      }
    } }],
  });
  return dlg;
}

// ------------------------------------------------------------ Fehlerbericht, Über
export async function errorReport() {
  const r = await ask({
    title: t('Fehlerbericht erstellen'), ok: t('ZIP speichern …'),
    text: t('Erstellt ein ZIP mit Logdateien, Einstellungen und Versionsangaben. Es wird nichts gesendet, du entscheidest, wem du die Datei gibst.'),
    note: t('Enthält Datei- und Projektnamen, aber keine Designs und kein Zugriffstoken.'),
  });
  if (!r) return;
  const info = [`UI ${lang}, ${innerWidth}x${innerHeight} @${devicePixelRatio}`, navigator.userAgent, `${state.files.length} designs, ${state.stls.length} stl, ${state.roots.length} roots`, `Fusion ${state.bridge.online ? 'online' : 'offline'}`].join('\n');
  if (await attempt(() => window.fl.errorReport(info, today()))) return;
}

export async function about() {
  const s = await window.fl.systemState();
  ask({ title: 'Fusion Launcher', text: `${t('Version')} ${s.version}`, note: t('Nicht verbunden mit Autodesk. Autodesk Fusion ist eine Marke von Autodesk, Inc.'), cancel: false });
}

// ------------------------------------------------------------ Speicherplatz und Duplikate
export async function storageDialog() {
  const dlg = panel({ title: t('Speicherplatz und Duplikate'), cls: 'dlg-xl', html: `<p class="muted">${esc(t('Wird berechnet …'))}</p>` });
  const PARTS = [['designs', 'Designs'], ['stl', 'STL'], ['versions', 'Versionen'], ['previews', 'Vorschauen'], ['other', 'Andere']];
  const draw = async () => {
    const r = await attempt(() => window.fl.storage());
    if (!r || !dlg.el.open) return;
    const sum = (k) => r.projects.reduce((a, p) => a + p[k], 0);
    const total = sum('total'), max = Math.max(1, ...r.projects.map((p) => p.total));
    const waste = r.duplicates.reduce((a, d) => a + d.size * (d.files.length - 1), 0);
    dlg.body.innerHTML = `<div class="legend">${PARTS.map(([k, l]) => `<span><i class="seg-${k}"></i>${esc(t(l))} ${fmtSize(sum(k))}</span>`).join('')}<b>${esc(t('Total'))} ${fmtSize(total)}</b></div>
      <div class="usage">${r.projects.map((p) => `<div class="u-row"><span class="u-name" title="${esc(p.library)}">${esc(p.project || t('Ohne Projekt'))}</span>
        <span class="u-bar">${PARTS.map(([k, l]) => (p[k] ? `<i class="seg-${k}" style="width:${(p[k] / max) * 100}%" title="${esc(t(l))}: ${fmtSize(p[k])}"></i>` : '')).join('')}</span><span class="u-size">${fmtSize(p.total)}</span></div>`).join('')}</div>
      <h3>${esc(t('Duplikate'))}</h3>
      <p class="note">${r.duplicates.length ? esc(n(r.duplicates.length, '{n} Datei liegt mehrfach gleich vor ({size} zu viel).', '{n} Dateien liegen mehrfach gleich vor ({size} zu viel).', { size: fmtSize(waste) })) : esc(t('Keine doppelten Dateien gefunden.'))}</p>
      <ul class="dup-list">${r.duplicates.slice(0, 100).map((d, i) => `<li><b>${esc(baseName(d.files[0]))}</b> <small>${fmtSize(d.size)}</small>${d.files.map((f, j) => `<div class="dup"><span class="grow" title="${esc(f)}">${esc(f)}</span><button type="button" class="btn btn-small" data-show="${i}.${j}">${esc(t('Anzeigen'))}</button><button type="button" class="btn btn-small btn-danger" data-del="${i}.${j}">${esc(t('Löschen'))}</button></div>`).join('')}</li>`).join('')}</ul>`;
    dlg.body.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const [i, j] = (b.dataset.show || b.dataset.del).split('.').map(Number);
      const path = r.duplicates[i].files[j];
      if (b.dataset.show) return attempt(() => window.fl.showInFolder(path));
      const f = [...state.files, ...state.stls, ...state.others].find((x) => x.path === path);
      if (!f) return toast(t('Diese Datei lässt sich nur im Explorer löschen.'), 'err');
      if (await ui.deleteFiles([f])) draw();
    };
  };
  draw();
}
