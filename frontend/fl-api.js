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
    createProject: (root, name) => invoke('create_project', { root, name }),
    openDir: (dir) => invoke('open_dir', { dir }),
    openFile: (file) => invoke('open_file', { file }),

    deleteFile: (file, withStl) => invoke('delete_file', { file, withStl: !!withStl }),
    deleteProject: (dir) => invoke('delete_project', { dir }),
    renameFile: (file, name) => invoke('rename_file', { file, name }),
    renameProject: (dir, name) => invoke('rename_project', { dir, name }),
    duplicateFile: (file) => invoke('duplicate_file', { file }),
    copyFiles: (files) => invoke('clip_copy_files', { files }),
    pasteFiles: (root, project) => invoke('clip_paste_files', { root, project }),
    writeText: (text) => invoke('clip_write_text', { text }),
    readText: () => invoke('clip_read_text'),

    window: window.__TAURI__.window.getCurrentWindow(),

    onLibraryChanged: (cb) => listen('library-changed', () => cb()),
  };
})();
