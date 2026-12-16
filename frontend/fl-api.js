// Verbindung Oberfläche <-> Rust (Tauri). Stellt dieselbe window.fl-Schnittstelle
// bereit wie früher die Electron-Version.
(() => {
  const { invoke, convertFileSrc } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  window.fl = {
    getSettings: () => invoke('get_settings'),
    setSettings: (patch) => invoke('set_settings', { patch }),
    addFolder: () => invoke('add_folder'),
    removeFolder: (folder) => invoke('remove_folder', { folder }),

    scan: async () => {
      const lib = await invoke('scan_library');
      // Vorschaubilder über das Asset-Protokoll laden (mit Zeitstempel gegen Cache)
      for (const f of lib.files) {
        if (f.thumb) f.thumb = `${convertFileSrc(f.thumb)}?t=${f.thumbMtime}`;
      }
      for (const f of lib.stls) if (f.thumb) f.thumb = convertFileSrc(f.thumb);
      for (const f of lib.others) {
        if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(f.ext)) f.thumb = `${convertFileSrc(f.path)}?t=${Math.round(f.mtime)}`;
      }
      return lib;
    },
    readPreview: async (file) => {
      try { return new Uint8Array(await invoke('read_preview', { file })); } catch { return null; }
    },

    bridge: (route, payload) => invoke('bridge_call', { route, payload: payload || {} }),
    launchFusion: () => invoke('launch_fusion'),
    pickFusionExe: () => invoke('pick_fusion_exe'),

    newFileDialog: (folder) => invoke('new_file_dialog', { folder: folder || null }),

    showInFolder: (file) => invoke('show_in_folder', { file }),
    openHistory: (file) => invoke('open_history', { file }).catch(() => {}),
    stlDir: (file) => invoke('stl_dir', { file }),
    openStlFolder: (file) => invoke('open_stl_folder', { file }),
    createProject: (root, name, template) => invoke('create_project', { root, name, template: template || null }),
    openDir: (dir) => invoke('open_dir', { dir }),
    openFile: (file) => invoke('open_file', { file }),

    deleteFiles: (files, withStl) => invoke('delete_files', { files, withStl: !!withStl }),
    moveFiles: (files, root, project) => invoke('move_files', { files, root, project }),
    addFiles: (files, root, project) => invoke('add_files', { files, root, project }),
    deleteProject: (dir) => invoke('delete_project', { dir }),
    renameFile: (file, name) => invoke('rename_file', { file, name }),
    renameProject: (dir, name) => invoke('rename_project', { dir, name }),
    duplicateFile: (file) => invoke('duplicate_file', { file }),
    copyFiles: (files) => invoke('clip_copy_files', { files }),
    pasteFiles: (root, project) => invoke('clip_paste_files', { root, project }),
    readBodies: (file) => invoke('read_bodies', { file }),
    exportStl: (opts) => invoke('export_stl', opts),
    saveStlThumb: async (f, png) => convertFileSrc(await invoke('save_stl_thumb', { path: f.path, size: f.size, mtime: f.mtime, png: Array.from(png) })),

    setInfo: (file, patch) => invoke('set_info', { file, patch }),
    pickPrintPhoto: (file, id) => invoke('pick_print_photo', { file, id }),
    printPhoto: async (file, name) => { const p = await invoke('print_photo_path', { file, name }); return p && convertFileSrc(p); },

    versions: async (file) => {
      const v = await invoke('list_versions', { file });
      for (const x of v) if (x.thumb) x.thumb = convertFileSrc(x.thumb);
      return v;
    },
    labelVersion: (file, version, label) => invoke('label_version', { file, version, label }),
    snapshotVersion: (file, stamp, label) => invoke('snapshot_version', { file, stamp, label: label || '' }),
    restoreVersion: (file, version, stamp) => invoke('restore_version', { file, version, stamp }),
    deleteVersion: (file, version) => invoke('delete_version', { file, version }),

    exportZip: (dir, withVersions) => invoke('export_project_zip', { dir, withVersions }),
    importZip: (root, zip) => invoke('import_project_zip', { root, zip: zip || null }),
    templates: () => invoke('list_templates'),
    saveTemplate: (dir, name) => invoke('save_template', { dir, name }),
    deleteTemplate: (name) => invoke('delete_template', { name }),
    storage: () => invoke('storage_report'),

    slicers: () => invoke('list_slicers'),
    pickSlicer: () => invoke('pick_slicer'),
    openInSlicer: (files) => invoke('open_in_slicer', { files }),

    setLanguage: (language) => invoke('set_language', { language }),
    systemState: () => invoke('system_state'),
    setAutostart: (on) => invoke('set_autostart', { on }),
    setF3dDefault: (on) => invoke('set_f3d_default', { on }),
    applyTray: () => invoke('apply_tray'),
    takeOpenFile: () => invoke('take_open_file'),
    ready: () => invoke('ready'),
    quit: () => invoke('quit'),
    checkUpdate: () => invoke('check_update'),
    installUpdate: (version) => invoke('install_update', { version }),
    logError: (msg) => invoke('log_error', { msg }).catch(() => {}),
    errorReport: (info, stamp) => invoke('error_report', { info, stamp }),

    writeText: (text) => invoke('clip_write_text', { text }),
    readText: () => invoke('clip_read_text'),

    window: window.__TAURI__.window.getCurrentWindow(),

    onOpenFile: (cb) => listen('open-file', (e) => cb(e.payload)),
    onUpdateProgress: (cb) => listen('update-progress', (e) => cb(e.payload)),
    /** Dateien von aussen: cb(art, {x, y}, pfade) mit Koordinaten in CSS-Pixeln */
    onFileDrop: (cb) => window.__TAURI__.webview.getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      const at = p.position ? { x: p.position.x / devicePixelRatio, y: p.position.y / devicePixelRatio } : null;
      cb(p.type, at, p.paths || []);
    }),
    onLibraryChanged: (cb) => listen('library-changed', () => cb()),
  };
})();
