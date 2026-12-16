// Ältere Versionen: ansehen, benennen, vergleichen, wiederherstellen.
import { attempt, baseName, call, ensureFusion, esc, fmtDate, fmtSize, inUse, isOneOf, stampDate, stampNow, state, t, toast, ui } from './app.js';
import { ICON, ask, panel } from './shell.js';
import { compare } from './viewpane.js';

const when = (v) => fmtDate(v.stamp ? +stampDate(v.stamp) : v.mtime);

export async function versionsDialog(f) {
  let dlg;
  const draw = async () => {
    const list = (await attempt(() => window.fl.versions(f.path))) || [];
    if (!Array.isArray(list)) return;
    dlg.body.innerHTML = `<p class="note">${esc(t('Der Launcher behält die neusten 10 Versionen, dazu eine pro Tag (30 Tage) und eine pro Woche (1 Jahr). Versionen mit Namen bleiben für immer.'))}</p>
      <ul class="ver-list">${list.length ? '' : `<li class="muted">${esc(t('Noch keine älteren Versionen. Sie entstehen, sobald du das Design in Fusion änderst.'))}</li>`}</ul>`;
    const ul = dlg.body.querySelector('ul');
    for (const v of list) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="ver-img">${v.thumb ? `<img src="${esc(v.thumb)}" alt="">` : ICON.versions}</span>
        <span class="grow"><b>${esc(v.label || when(v))}</b><small>${v.label ? `${esc(when(v))} · ` : ''}${fmtSize(v.size)}</small></span>
        <button class="btn btn-small" data-a="restore">${esc(t('Wiederherstellen'))}</button>
        <button class="btn btn-small" data-a="compare">${esc(t('Vergleichen'))}</button>
        <button class="icon-btn" data-a="name" title="${esc(t('Benennen'))}">${ICON.rename}</button>
        <button class="icon-btn" data-a="del" title="${esc(t('Löschen'))}">${ICON.trash}</button>`;
      li.onclick = (e) => {
        const a = e.target.closest('button')?.dataset.a;
        if (a) ({ restore, compare: cmp, name, del })[a](v);
      };
      ul.appendChild(li);
    }
  };
  const restore = async (v) => {
    if (await inUse(isOneOf([f]))) return;
    const r = await ask({
      title: t('Version wiederherstellen'), text: t('«{name}» auf den Stand vom {date} zurücksetzen?', { name: f.name, date: when(v) }),
      note: t('Der jetzige Stand wird vorher als Version gesichert.'), ok: t('Wiederherstellen'),
    });
    if (!r || !(await attempt(() => window.fl.restoreVersion(f.path, v.file, stampNow())))) return;
    toast(t('Version wiederhergestellt.'), 'ok');
    dlg.close();
    await ui.reload();
    ui.renderDetail(true);
  };
  const cmp = async (v) => {
    const now = state.files.find((x) => x.path === f.path);
    if (!now) return;
    // fehlende Vorschauen kann nur Fusion erzeugen
    if (!v.preview || !now.preview) {
      const r = await ask({ title: t('Vorschau fehlt'), text: t('Für den Vergleich muss Fusion zuerst eine Vorschau erzeugen. Das dauert einen Moment.'), ok: t('Vorschau erzeugen') });
      if (!r || !(await ensureFusion())) return;
      for (const p of [!v.preview && v.path, !now.preview && now.path].filter(Boolean)) {
        toast(t('Vorschau wird erzeugt …'));
        if (!(await call('previews', { path: p })).ok) return;
      }
      await ui.reload();
      const fresh = ((await attempt(() => window.fl.versions(f.path))) || []).find((x) => x.file === v.file);
      const cur = state.files.find((x) => x.path === f.path);
      if (!fresh?.preview || !cur?.preview) return toast(t('Für den Vergleich fehlt eine Vorschau.'), 'err');
      v = fresh;
    }
    const cur = state.files.find((x) => x.path === f.path);
    dlg.close();
    if (cur.previewStale) toast(t('Die Vorschau des jetzigen Stands ist veraltet. Der Vergleich zeigt den letzten bekannten Stand.'));
    compare({ oldFile: v.preview, nowFile: cur.preview, oldLabel: v.label || when(v), nowLabel: t('Jetzt') }, () => { ui.renderDetail(true); versionsDialog(cur); });
  };
  const name = async (v) => {
    const r = await ask({ title: t('Version benennen'), input: { label: t('Name, z.B. «gedruckt, passt»'), value: v.label }, note: t('Versionen mit Namen werden nie automatisch gelöscht.'), ok: t('Speichern') });
    if (r && (await attempt(() => window.fl.labelVersion(f.path, v.file, r.value)))) draw();
  };
  const del = async (v) => {
    const r = await ask({ title: t('Version löschen'), text: t('Version «{name}» in den Papierkorb verschieben?', { name: v.label || when(v) }), ok: t('Löschen'), danger: true });
    if (r && (await attempt(() => window.fl.deleteVersion(f.path, v.file)))) draw();
  };
  dlg = panel({
    title: t('Versionen von «{name}»', { name: f.name }), cls: 'dlg-xl', actions: [
      { label: t('Jetzigen Stand sichern …'), left: true, action: async () => { if (await snapshot(f)) draw(); } },
      { label: t('Im Explorer anzeigen'), left: true, action: () => attempt(() => window.fl.openHistory(f.path)) },
    ],
  });
  await draw();
  await dlg.closed;
  ui.reload();
}

export async function snapshot(f) {
  const r = await ask({ title: t('Jetzigen Stand sichern'), input: { label: t('Name, z.B. «gedruckt, passt»'), value: '' }, note: t('Versionen mit Namen werden nie automatisch gelöscht.'), ok: t('Sichern') });
  if (!r) return false;
  const ok = await attempt(() => window.fl.snapshotVersion(f.path, stampNow(), r.value));
  if (ok) toast(t('Stand von «{name}» gesichert.', { name: baseName(f.path) }), 'ok');
  return ok;
}
