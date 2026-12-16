"""
Fusion Launcher Bridge – Fusion-Add-in
======================================

Verbindet Fusion mit der Desktop-App "Fusion Launcher".

Ablauf pro Datei:
  1. Launcher ruft  POST /open {"path": "...\\Teil.f3d"}
  2. Add-in importiert die lokale .f3d und speichert sie als Arbeitskopie
     ins Cloud-Projekt "FusionLauncher Workspace".
  3. Während der Arbeit wird die lokale Datei zurückgeschrieben:
       - bei jedem Speichern (Ctrl+S)
       - alle WRITEBACK_MINUTES Minuten, wenn sich etwas geändert hat
       - beim Schliessen des Dokuments
  4. Nach dem Schliessen wird die Cloud-Arbeitskopie gelöscht.

Die lokale .f3d ist immer das Original, die Cloud nur Arbeitsplatz.

Der Launcher spricht über HTTP auf 127.0.0.1:PORT mit dem Add-in.
Jede Anfrage braucht den Header X-FL-Token (Token liegt in
%APPDATA%\\FusionLauncher\\bridge-token), damit Webseiten im Browser
das Add-in nicht fernsteuern können.
"""

import adsk.core
import adsk.fusion
import traceback
import threading
import json
import os
import uuid
import hashlib
import shutil
import re
import time
import secrets
import struct
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------------------------------------------------------- Einstellungen
VERSION = "0.2.1"
APP_DIR_NAME = "FusionLauncher"
PORT = 47890
WORKSPACE_PROJECT = "FusionLauncher Workspace"
WRITEBACK_MINUTES = 5          # periodisches Zurückschreiben
TIMER_SECONDS = 30             # wie oft der Timer prüft
HISTORY_KEEP = 10              # die neusten Versionen bleiben immer ...
HISTORY_DAYS = 30              # ... dazu eine pro Tag (so viele Tage zurück) ...
HISTORY_WEEKS = 52             # ... und eine pro Woche. Benannte bleiben für immer.
PREVIEW_MAX_BODIES = 40        # darüber wird die Vorschau als Ganzes exportiert
SIDECAR_DIR = ".fusionlauncher"

REQUEST_EVENT_ID = "FusionLauncherBridge_Request"
TIMER_EVENT_ID = "FusionLauncherBridge_Timer"
CMD_WRITEBACK_ID = "FusionLauncherBridge_WritebackCmd"
ACTIVATE_EVENT_ID = "FusionLauncherBridge_Activate"

# ---------------------------------------------------------------- Globals
app = None
ui = None
_handlers = []
_server = None
_server_thread = None
_timer_thread = None
_stop = threading.Event()

_pending = {}
_pending_lock = threading.Lock()

_suppress_saved_event = False
_state = {"entries": {}}     # key = normalisierter lokaler Pfad
_live_docs = {}              # key -> adsk.core.Document (nicht persistiert)


# ================================================================ Hilfsfunktionen
def config_dir():
    base = os.environ.get("APPDATA") or os.path.expanduser("~/Library/Application Support")
    d = os.path.join(base, APP_DIR_NAME)
    os.makedirs(d, exist_ok=True)
    return d


def log(msg):
    try:
        with open(os.path.join(config_dir(), "bridge.log"), "a", encoding="utf-8") as f:
            f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S}  {msg}\n")
    except Exception:
        pass


def T(de, en):
    """Meldung in der Sprache, die im Launcher eingestellt ist."""
    try:
        with open(os.path.join(config_dir(), "launcher-settings.json"), "r", encoding="utf-8") as f:
            return en if json.load(f).get("uiLanguage") == "en" else de
    except Exception:
        return de


def key_for(path):
    return os.path.normcase(os.path.abspath(path))


def sidecar_for(path):
    d = os.path.dirname(path)
    stem = os.path.splitext(os.path.basename(path))[0]
    sc = os.path.join(d, SIDECAR_DIR, stem)
    os.makedirs(sc, exist_ok=True)
    return sc


def file_hash(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_token():
    p = os.path.join(config_dir(), "bridge-token")
    if not os.path.exists(p):
        with open(p, "w", encoding="utf-8") as f:
            f.write(secrets.token_hex(24))
    with open(p, "r", encoding="utf-8") as f:
        return f.read().strip()


def state_path():
    return os.path.join(config_dir(), "bridge-state.json")


def save_state():
    try:
        tmp = state_path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_state, f, indent=2)
        os.replace(tmp, state_path())
    except Exception:
        log("save_state: " + traceback.format_exc())


def load_state():
    global _state
    try:
        with open(state_path(), "r", encoding="utf-8") as f:
            _state = json.load(f)
        _state.setdefault("entries", {})
    except Exception:
        _state = {"entries": {}}


def get_design(doc):
    prod = doc.products.itemByProductType("DesignProductType")
    design = adsk.fusion.Design.cast(prod)
    if not design:
        raise RuntimeError(T("Dokument enthält kein Fusion-Design.", "The document contains no Fusion design."))
    return design


# ================================================================ Cloud-Workspace
def workspace_folder():
    projects = app.data.dataProjects
    for i in range(projects.count):
        p = projects.item(i)
        if p.name == WORKSPACE_PROJECT:
            return p.rootFolder
    p = projects.add(WORKSPACE_PROJECT)
    log(f"Projekt '{WORKSPACE_PROJECT}' erstellt")
    return p.rootFolder


def find_open_doc(entry_key):
    """Sucht das offene Fusion-Dokument zu einem Eintrag."""
    doc = _live_docs.get(entry_key)
    try:
        if doc and doc.isValid:
            return doc
    except Exception:
        pass
    entry = _state["entries"].get(entry_key)
    if not entry or not entry.get("dataFileId"):
        return None
    for i in range(app.documents.count):
        d = app.documents.item(i)
        try:
            if d.isSaved and d.dataFile and d.dataFile.id == entry["dataFileId"]:
                _live_docs[entry_key] = d
                return d
        except Exception:
            continue
    return None


def key_for_doc(doc):
    for k in list(_state["entries"].keys()):
        d = _live_docs.get(k)
        try:
            if d and d.isValid and d == doc:
                return k
        except Exception:
            pass
    try:
        if doc.isSaved and doc.dataFile:
            fid = doc.dataFile.id
            for k, e in _state["entries"].items():
                if e.get("dataFileId") == fid:
                    _live_docs[k] = doc
                    return k
    except Exception:
        pass
    return None


def delete_cloud_copy(entry):
    fid = entry.get("dataFileId")
    if not fid:
        return True
    try:
        df = app.data.findFileById(fid)
        if not df:
            return True
        df.deleteMe()
        log(f"Cloud-Kopie gelöscht: {entry.get('path')}")
        return True
    except Exception as ex:
        log(f"Cloud-Kopie konnte (noch) nicht gelöscht werden: {entry.get('path')} – {ex}")
        return False


# ================================================================ Export / Vorschau
def export_previews(doc, design, path, fit_view):
    """Erzeugt thumb.png, preview.stl und meta.json neben der Datei."""
    sc = sidecar_for(path)
    # Thumbnail (nur möglich, wenn das Dokument aktiv ist)
    try:
        if app.activeDocument == doc:
            vp = app.activeViewport
            if fit_view:
                vp.fit()
            vp.saveAsImageFile(os.path.join(sc, "thumb.png"), 512, 512)
    except Exception:
        log("Thumbnail: " + traceback.format_exc())
    # grobes Vorschau-STL für den 3D-Viewer im Launcher
    try:
        if not export_body_preview(design, sc):
            em = design.exportManager
            opts = em.createSTLExportOptions(design.rootComponent, os.path.join(sc, "preview.stl"))
            opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementLow
            opts.isBinaryFormat = True
            em.execute(opts)
            remove_quiet(os.path.join(sc, "bodies.json"))
    except Exception:
        log("Vorschau-STL: " + traceback.format_exc())
    write_meta(path, geometry_of(design))


def remove_quiet(p):
    try:
        os.remove(p)
    except OSError:
        pass


def read_triangles(path):
    """Dreiecke einer binären STL als Bytes (50 pro Dreieck), sonst None."""
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 84:
        return None
    n = struct.unpack_from("<I", data, 80)[0]
    return data[84:] if len(data) == 84 + n * 50 else None


def sits_right(tri, body):
    """Liegt das exportierte Netz dort, wo der Körper im Modell liegt (in mm)?
    Sonst wären die Körper in der zusammengesetzten Vorschau verschoben."""
    lo, hi = [float("inf")] * 3, [float("-inf")] * 3
    for t in struct.iter_unpack("<12fH", tri):
        for i in range(3):
            lo[i] = min(lo[i], t[3 + i], t[6 + i], t[9 + i])
            hi[i] = max(hi[i], t[3 + i], t[6 + i], t[9 + i])
    box = body.boundingBox
    a, b = box.minPoint, box.maxPoint          # Fusion rechnet intern in cm
    want_lo, want_hi = [a.x * 10, a.y * 10, a.z * 10], [b.x * 10, b.y * 10, b.z * 10]
    tol = 0.5 + 0.03 * max(h - l for l, h in zip(want_lo, want_hi))
    return all(abs(x - y) <= tol for x, y in zip(lo + hi, want_lo + want_hi))


def only_solids(design):
    """Nur wenn alles Sichtbare Volumenkörper sind, darf die Vorschau körperweise entstehen –
    sonst würden Flächen und Netze in der Vorschau fehlen."""
    for comp in design.allComponents:
        if comp.meshBodies.count:
            return False
        for b in comp.bRepBodies:
            if b.isVisible and not b.isSolid:
                return False
    return True


def export_body_preview(design, sc):
    """Vorschau körperweise: preview.stl enthält alle Körper hintereinander, bodies.json
    sagt, welche Dreiecke zu welchem Körper gehören (zum Ein-/Ausblenden im Launcher).
    Liefert False, wenn das nicht geht – dann wird das Modell als Ganzes exportiert."""
    tmp = os.path.join(sc, "~body.stl")
    try:
        bodies = collect_bodies(design)
        if not bodies or len(bodies) > PREVIEW_MAX_BODIES or not only_solids(design):
            return False
        em = design.exportManager
        parts, index, start = [], [], 0
        for body, name in bodies:
            opts = em.createSTLExportOptions(body, tmp)
            opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementLow
            opts.isBinaryFormat = True
            try:
                opts.unitType = adsk.fusion.DistanceUnits.MillimeterDistanceUnits
            except Exception:
                pass
            tri = read_triangles(tmp) if em.execute(opts) and os.path.exists(tmp) else None
            remove_quiet(tmp)
            if not tri or not sits_right(tri, body):
                return False
            n = len(tri) // 50
            parts.append(tri)
            index.append({"name": name, "start": start, "count": n})
            start += n
        target = os.path.join(sc, "preview.stl")
        with open(target + ".tmp", "wb") as f:
            f.write(b"Fusion Launcher".ljust(80, b" ") + struct.pack("<I", start))
            for p in parts:
                f.write(p)
        os.replace(target + ".tmp", target)
        with open(os.path.join(sc, "bodies.json"), "w", encoding="utf-8") as f:
            json.dump({"triangles": start, "bodies": index}, f)
        return True
    except Exception:
        log("Körper-Vorschau: " + traceback.format_exc())
        remove_quiet(tmp)
        return False


def geometry_of(design):
    """Kennzahlen aller Körper, die der STL-Export ausgibt. Damit erkennt der Launcher,
    ob sich das Modell seit dem letzten Export geändert hat. None, wenn es nicht geht."""
    try:
        out = []
        for body, name in collect_bodies(design):
            p = body.getPhysicalProperties(adsk.fusion.CalculationAccuracy.HighCalculationAccuracy)
            c = p.centerOfMass
            ok, *inertia = p.getXYZMomentsOfInertia()
            if not ok:
                return None
            # durch die Masse geteilt: ein anderes Material ändert die Form nicht
            mass = p.mass or 1.0
            # einzelne Flächen dazu, sonst ginge eine kleine Änderung an einem grossen Teil unter
            n = body.faces.count
            areas = sorted(f.area for f in body.faces) if n <= 3000 else []
            out.append({"name": name, "faces": n, "v": [round(float(x), 8) for x in (
                p.volume, p.area, c.x, c.y, c.z, *(i / mass for i in inertia), *areas)]})
        return out
    except Exception:
        log("Kennzahlen: " + traceback.format_exc())
        return None


def write_meta(path, geometry=None):
    try:
        st = os.stat(path)
        meta = {
            "source": os.path.basename(path),
            "sourceSize": st.st_size,
            "sourceMtime": st.st_mtime,
            "sourceHash": file_hash(path),
            "updated": datetime.now().isoformat(timespec="seconds"),
            "bridgeVersion": VERSION,
        }
        if geometry is not None:
            meta["geometry"] = geometry
        with open(os.path.join(sidecar_for(path), "meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)
    except Exception:
        log("meta.json: " + traceback.format_exc())


def parse_stamp(name):
    """Zeitpunkt aus  Teil_20261216-083000.f3d , sonst None."""
    m = re.search(r"_(\d{8}-\d{6})\.f3d$", name, re.I)
    try:
        return datetime.strptime(m.group(1), "%Y%m%d-%H%M%S") if m else None
    except ValueError:
        return None


def versions_to_drop(names, labeled, now):
    """Welche Versionen weg dürfen. Bleiben: benannte, die neusten HISTORY_KEEP,
    die letzte jedes Tages und die letzte jeder Woche."""
    dated = sorted(((parse_stamp(n), n) for n in names if n not in labeled and parse_stamp(n)), reverse=True)
    keep = {n for _, n in dated[:HISTORY_KEEP]}
    days, weeks = set(), set()
    for t, n in dated:
        day, week = t.date(), tuple(t.isocalendar())[:2]
        if day not in days and now - t <= timedelta(days=HISTORY_DAYS):
            keep.add(n)
        if week not in weeks and now - t <= timedelta(weeks=HISTORY_WEEKS):
            keep.add(n)
        days.add(day)
        weeks.add(week)
    return [n for _, n in dated if n not in keep]


def version_labels(hist):
    """Namen aus versions.json. None = Datei unlesbar, dann wird nichts aufgeräumt."""
    p = os.path.join(hist, "versions.json")
    if not os.path.exists(p):
        return set()
    try:
        with open(p, "r", encoding="utf-8") as f:
            return set(json.load(f).keys())
    except Exception:
        return None


def prune_history(hist):
    labeled = version_labels(hist)
    if labeled is None:
        log(f"versions.json unlesbar, nichts aufgeräumt: {hist}")
        return
    names = [f for f in os.listdir(hist) if f.lower().endswith(".f3d")]
    for n in versions_to_drop(names, labeled, datetime.now()):
        remove_quiet(os.path.join(hist, n))
        shutil.rmtree(os.path.join(hist, SIDECAR_DIR, os.path.splitext(n)[0]), ignore_errors=True)


def keep_history(path):
    if not os.path.exists(path):
        return
    sc = sidecar_for(path)
    hist = os.path.join(sc, "history")
    os.makedirs(hist, exist_ok=True)
    stem = os.path.splitext(os.path.basename(path))[0]
    # derselbe Stand liegt schon als neuste Version da -> nicht doppelt ablegen
    dated = sorted((parse_stamp(f), f) for f in os.listdir(hist) if parse_stamp(f))
    if dated:
        last = os.path.join(hist, dated[-1][1])
        if os.path.getsize(last) == os.path.getsize(path) and file_hash(last) == file_hash(path):
            return
    name = f"{stem}_{datetime.now():%Y%m%d-%H%M%S}"
    shutil.copy2(path, os.path.join(hist, name + ".f3d"))
    # Vorschau dieses Standes mitnehmen (für den 3D-Vergleich), falls sie aktuell ist
    try:
        with open(os.path.join(sc, "meta.json"), "r", encoding="utf-8") as f:
            meta = json.load(f)
        st = os.stat(path)
        if meta.get("sourceSize") == st.st_size and abs(meta.get("sourceMtime", 0) - st.st_mtime) < 2:
            vs = os.path.join(hist, SIDECAR_DIR, name)
            os.makedirs(vs, exist_ok=True)
            if meta.get("geometry") is not None:
                with open(os.path.join(vs, "geometry.json"), "w", encoding="utf-8") as f:
                    json.dump(meta["geometry"], f)
            for n in ("thumb.png", "preview.stl", "bodies.json"):
                if os.path.exists(os.path.join(sc, n)):
                    shutil.copy2(os.path.join(sc, n), os.path.join(vs, n))
    except Exception:
        pass
    prune_history(hist)


def writeback(entry_key, doc, reason, previews=True, unchanged=False):
    """Schreibt das Fusion-Dokument als .f3d in die lokale Datei zurück.
    unchanged: seit dem letzten Mal wurde nichts geändert. Geschrieben wird trotzdem
    (sicher ist sicher), aber ohne neue Version und mit dem alten Änderungsdatum –
    sonst gälten die STL-Exporte nach jedem Öffnen und Schliessen als veraltet."""
    entry = _state["entries"][entry_key]
    path = entry["path"]
    design = get_design(doc)
    folder = os.path.dirname(path)
    stem = os.path.splitext(os.path.basename(path))[0]
    tmp = os.path.join(folder, f".~{stem}.fltmp.f3d")
    if os.path.exists(tmp):
        os.remove(tmp)

    em = design.exportManager
    opts = em.createFusionArchiveExportOptions(tmp)
    if not em.execute(opts) or not os.path.exists(tmp) or os.path.getsize(tmp) == 0:
        raise RuntimeError(T("Export als .f3d fehlgeschlagen.", "Export as .f3d failed."))

    old = os.stat(path) if unchanged and os.path.exists(path) else None
    if not old:
        keep_history(path)
    os.replace(tmp, path)          # atomar: nie eine halbe Datei im Archiv
    if old:
        os.utime(path, ns=(old.st_atime_ns, old.st_mtime_ns))

    entry["lastWriteback"] = time.time()
    entry["lastWritebackReason"] = reason
    try:
        entry["lastVersion"] = doc.dataFile.versionNumber if doc.isSaved else None
    except Exception:
        pass
    entry["dirtySinceWriteback"] = False
    save_state()
    log(f"Zurückgeschrieben ({reason}): {path}")

    if previews:
        export_previews(doc, design, path, fit_view=False)
    else:
        write_meta(path, geometry_of(design))


def needs_writeback(entry, doc):
    if entry.get("dirtySinceWriteback"):
        return True
    try:
        if doc.isModified:
            return True
        if doc.isSaved and doc.dataFile and doc.dataFile.versionNumber != entry.get("lastVersion"):
            return True
    except Exception:
        pass
    return False


def surely_unchanged(entry, doc):
    """Nur True, wenn eindeutig nichts geändert wurde. Im Zweifel False."""
    try:
        return (not entry.get("dirtySinceWriteback") and entry.get("lastVersion") is not None
                and not doc.isModified and doc.isSaved
                and doc.dataFile.versionNumber == entry["lastVersion"])
    except Exception:
        return False


def with_temp_document(path, fn):
    """Öffnet eine lokale .f3d ohne Cloud-Upload, führt fn(doc) aus, schliesst wieder."""
    im = app.importManager
    opts = im.createFusionArchiveImportOptions(path)
    doc = im.importToNewDocument(opts)
    if not isinstance(doc, adsk.core.Document):
        doc = app.activeDocument
    try:
        return fn(doc)
    finally:
        try:
            doc.close(False)
        except Exception:
            pass


# ================================================================ Dokument anzeigen
def _is_blank_startup_doc(d):
    """Leeres 'Unbenannt'-Dokument, das Fusion beim Start selbst anlegt."""
    try:
        return (not d.isSaved) and (not d.isModified) and key_for_doc(d) is None
    except Exception:
        return False


def show_doc(doc):
    """Holt das Dokument nach vorne: Tab aktivieren, Ansicht einpassen,
    leeres Start-Dokument von Fusion schliessen."""
    try:
        doc.activate()
    except Exception:
        log("activate: " + traceback.format_exc())
    try:
        for i in range(app.documents.count - 1, -1, -1):
            d = app.documents.item(i)
            if d != doc and _is_blank_startup_doc(d):
                d.close(False)
    except Exception:
        log("Start-Dokument schliessen: " + traceback.format_exc())
    try:
        if app.activeDocument == doc and app.activeViewport:
            app.activeViewport.fit()
    except Exception:
        pass


def show_doc_later(entry_key, delay=1.5):
    """Fusion wechselt nach dem Speichern in die Cloud manchmal zurück auf die
    Startseite – darum kurz danach noch einmal aktivieren."""
    def fire():
        try:
            app.fireCustomEvent(ACTIVATE_EVENT_ID, entry_key)
        except Exception:
            pass
    t = threading.Timer(delay, fire)
    t.daemon = True
    t.start()


# ================================================================ Anfragen
def req_status(_):
    docs = []
    for k, e in _state["entries"].items():
        doc = find_open_doc(k)
        st = e.get("state", "orphaned")
        if doc:
            st = "open"
        elif st == "closed":
            continue          # geschlossen, nur noch Cloud-Kopie aufräumen -> nicht mehr "in Arbeit"
        elif st == "open":
            st = "closing"    # Dokument ist weg, Timer gleicht gleich ab
        docs.append({
            "path": e["path"],
            "state": st,
            "lastWriteback": e.get("lastWriteback"),
            "lastWritebackReason": e.get("lastWritebackReason"),
            "modified": bool(doc and needs_writeback(e, doc)),
        })
    return {
        "ok": True,
        "version": VERSION,
        "workspaceProject": WORKSPACE_PROJECT,
        "writebackMinutes": WRITEBACK_MINUTES,
        "docs": docs,
    }


def _track(path, doc):
    global _suppress_saved_event
    k = key_for(path)
    stem = os.path.splitext(os.path.basename(path))[0]
    _suppress_saved_event = True
    try:
        ok = doc.saveAs(stem, workspace_folder(), "Fusion Launcher Arbeitskopie", "")
    finally:
        _suppress_saved_event = False
    if not ok:
        raise RuntimeError(T("Arbeitskopie konnte nicht in der Cloud gespeichert werden.", "The working copy could not be saved to the cloud."))
    _state["entries"][k] = {
        "path": os.path.abspath(path),
        "dataFileId": doc.dataFile.id,
        "lastVersion": doc.dataFile.versionNumber,
        "opened": time.time(),
        "lastWriteback": None,
        "state": "open",
        "dirtySinceWriteback": False,
    }
    _live_docs[k] = doc
    save_state()
    return k


def req_open(p):
    path = p["path"]
    k = key_for(path)
    entry = _state["entries"].get(k)

    doc = find_open_doc(k) if entry else None
    if doc:
        show_doc(doc)
        return {"ok": True, "action": "activated"}

    if entry and entry.get("state") == "orphaned":
        # Arbeitskopie aus einer früheren Sitzung (z.B. nach Absturz) – aus der Cloud wieder öffnen
        df = app.data.findFileById(entry["dataFileId"])
        if df:
            doc = app.documents.open(df, True)
            _live_docs[k] = doc
            entry["state"] = "open"
            entry["dirtySinceWriteback"] = True   # Cloud-Stand sicherheitshalber zurückschreiben
            save_state()
            show_doc(doc)
            show_doc_later(k)
            return {"ok": True, "action": "recovered"}
        del _state["entries"][k]
        save_state()

    if not os.path.exists(path):
        raise RuntimeError(T("Datei nicht gefunden: ", "File not found: ") + path)

    im = app.importManager
    doc = im.importToNewDocument(im.createFusionArchiveImportOptions(path))
    if not isinstance(doc, adsk.core.Document):
        doc = app.activeDocument
    _track(path, doc)
    show_doc(doc)
    show_doc_later(key_for(path))
    log(f"Geöffnet: {path}")
    return {"ok": True, "action": "opened"}


def req_new(p):
    path = p["path"]
    if not path.lower().endswith(".f3d"):
        path += ".f3d"
    if os.path.exists(path):
        raise RuntimeError(T("Datei existiert bereits.", "The file already exists."))
    doc = app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
    k = _track(path, doc)
    writeback(k, doc, "neu", previews=False)
    show_doc(doc)
    show_doc_later(k)
    return {"ok": True, "path": path}


def req_writeback(p):
    keys = [key_for(p["path"])] if p.get("path") else list(_state["entries"].keys())
    done = []
    for k in keys:
        doc = find_open_doc(k)
        if doc:
            writeback(k, doc, "manuell")
            done.append(_state["entries"][k]["path"])
    return {"ok": True, "written": done}


def _refinement(name):
    m = adsk.fusion.MeshRefinementSettings
    return {"low": m.MeshRefinementLow, "medium": m.MeshRefinementMedium,
            "high": m.MeshRefinementHigh}.get(name or "medium", m.MeshRefinementMedium)


def _safe_name(name):
    n = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", name or "").strip(" .")
    return n or "Koerper"


def collect_bodies(design):
    """Alle Volumenkörper inkl. Unterkomponenten, in Baugruppen-Lage.
    Liefert (Körper, Dateiname ohne Endung). Ausgeblendete Körper werden
    übersprungen – ausser es ist gar keiner sichtbar."""
    root = design.rootComponent
    found = []
    for b in root.bRepBodies:
        found.append((b, None, b.isVisible))
    for occ in root.allOccurrences:
        for b in occ.component.bRepBodies:
            try:
                proxy = b.createForAssemblyContext(occ)
            except Exception:
                proxy = b
            found.append((proxy, occ.component.name, proxy.isVisible))
    solids = [x for x in found if x[0].isSolid]
    visible = [x for x in solids if x[2]]
    chosen = visible or solids
    multi_comp = len({c for _, c, _ in chosen}) > 1
    names, out = set(), []
    for body, comp, _ in chosen:
        base = _safe_name(f"{comp}_{body.name}" if (comp and multi_comp) else body.name)
        name, i = base, 2
        while name.lower() in names:
            name = f"{base}_{i}"; i += 1
        names.add(name.lower())
        out.append((body, name))
    return out


def req_bodies(p):
    """Namen aller Körper, die der STL-Export anbietet."""
    def names(doc):
        return {"ok": True, "bodies": [n for _, n in collect_bodies(get_design(doc))]}
    doc = find_open_doc(key_for(p["path"]))
    return names(doc) if doc else with_temp_document(p["path"], names)


def req_export_stl(p):
    """Exportiert Körper einzeln als STL (wie 'Als Netz exportieren') in den Ordner outDir.
    Löscht dort nichts: der Launcher übergibt einen leeren Zwischenordner und legt die
    Dateien danach selbst ab. bodies = nur diese Körper (Namen aus req_bodies)."""
    path = p["path"]
    out_dir = p.get("outDir") or os.path.join(
        os.path.dirname(path), "STL", os.path.splitext(os.path.basename(path))[0])
    refinement = _refinement(p.get("quality"))
    wanted = p.get("bodies")

    def do_export(doc):
        design = get_design(doc)
        bodies = collect_bodies(design)
        total = len(bodies)
        if wanted:
            bodies = [x for x in bodies if x[1] in wanted]
            if not bodies and total:
                raise RuntimeError(T("Die gewählten Körper gibt es im Modell nicht mehr.",
                                     "The selected bodies no longer exist in the model."))
        if not bodies:
            raise RuntimeError(T("Das Modell enthält keine Volumenkörper.", "The model contains no solid bodies."))
        os.makedirs(out_dir, exist_ok=True)
        em = design.exportManager
        files, failed = [], []
        for body, name in bodies:
            target = os.path.join(out_dir, name + ".stl")
            try:
                opts = em.createSTLExportOptions(body, target)
                opts.meshRefinement = refinement
                opts.isBinaryFormat = True
                if em.execute(opts) and os.path.exists(target):
                    files.append(target)
                else:
                    failed.append(name)
            except Exception as ex:
                log(f"STL-Export '{name}': {ex}")
                failed.append(name)
        if not files:
            raise RuntimeError(T("STL-Export fehlgeschlagen.", "STL export failed."))
        log(f"STL exportiert ({len(files)} Körper): {out_dir}")
        return {"ok": True, "outDir": out_dir, "files": files, "failed": failed, "total": total,
                "geometry": geometry_of(design)}

    k = key_for(path)
    doc = find_open_doc(k)
    if doc:
        # zuerst lokal sichern, damit Export und .f3d denselben Stand haben
        if needs_writeback(_state["entries"][k], doc):
            writeback(k, doc, "export", previews=(app.activeDocument == doc))
        return do_export(doc)
    return with_temp_document(path, do_export)


def req_previews(p):
    path = p["path"]
    doc = find_open_doc(key_for(path))
    if doc:
        doc.activate()
        export_previews(doc, get_design(doc), path, fit_view=False)
        return {"ok": True}

    def do(doc):
        export_previews(doc, get_design(doc), path, fit_view=True)
        return {"ok": True}
    return with_temp_document(path, do)


def req_discard(p):
    """Verwaiste Arbeitskopie verwerfen (Cloud-Kopie löschen, lokale Datei bleibt)."""
    k = key_for(p["path"])
    entry = _state["entries"].get(k)
    if not entry:
        return {"ok": True}
    if find_open_doc(k):
        raise RuntimeError(T("Datei ist noch in Fusion geöffnet – bitte zuerst schliessen.", "The file is still open in Fusion – please close it first."))
    delete_cloud_copy(entry)
    del _state["entries"][k]
    save_state()
    return {"ok": True}


ROUTES = {
    "status": req_status,
    "open": req_open,
    "new": req_new,
    "writeback": req_writeback,
    "export-stl": req_export_stl,
    "bodies": req_bodies,
    "previews": req_previews,
    "discard": req_discard,
}


# ================================================================ Timer: periodisch zurückschreiben + aufräumen
def timer_tick():
    now = time.time()
    changed = False
    for k, e in list(_state["entries"].items()):
        doc = find_open_doc(k)
        if doc and e.get("state") != "open":
            # z.B. Schliessen in Fusion abgebrochen -> wieder als offen führen
            e["state"] = "open"
            changed = True
        if doc:
            last = e.get("lastWriteback") or e.get("opened") or 0
            if now - last >= WRITEBACK_MINUTES * 60 and needs_writeback(e, doc):
                try:
                    # Thumbnail nur, wenn das Dokument gerade sichtbar ist
                    writeback(k, doc, "intervall", previews=(app.activeDocument == doc))
                except Exception as ex:
                    log(f"Intervall-Zurückschreiben fehlgeschlagen: {e['path']} – {ex}")
        elif e.get("state") == "open":
            # Dokument ist nicht mehr offen, das Schliessen-Event kam aber nicht an
            reconcile_lost(k, e)
            changed = True
        elif e.get("state") == "closed":
            # sauber geschlossen und zurückgeschrieben -> Cloud-Kopie entfernen
            if delete_cloud_copy(e):
                del _state["entries"][k]
                _live_docs.pop(k, None)
                changed = True
            else:
                e["deleteAttempts"] = e.get("deleteAttempts", 0) + 1
                changed = True
    if changed:
        save_state()


def reconcile_lost(k, e):
    """Eintrag ist 'open', aber kein Dokument mehr offen.
    Stimmt die Cloud-Version mit dem zuletzt zurückgeschriebenen Stand überein,
    ist nichts verloren -> wie sauber geschlossen behandeln. Sonst als verwaist
    markieren, damit die Arbeitskopie im Launcher wiederhergestellt werden kann."""
    _live_docs.pop(k, None)
    try:
        df = app.data.findFileById(e["dataFileId"]) if e.get("dataFileId") else None
    except Exception:
        df = None
    clean = (not e.get("dirtySinceWriteback")) and (df is None or df.versionNumber == e.get("lastVersion"))
    e["state"] = "closed" if clean else "orphaned"
    log(f"Dokument nicht mehr offen ({'sauber' if clean else 'verwaist'}): {e.get('path')}")


# ================================================================ Event-Handler
class RequestHandler(adsk.core.CustomEventHandler):
    def notify(self, args):
        rid = args.additionalInfo
        with _pending_lock:
            job = _pending.get(rid)
        if not job:
            return
        try:
            job["result"] = ROUTES[job["route"]](job["payload"])
        except Exception as ex:
            log(f"{job['route']}: " + traceback.format_exc())
            job["result"] = {"ok": False, "error": str(ex)}
        finally:
            job["done"].set()


class TimerHandler(adsk.core.CustomEventHandler):
    def notify(self, args):
        try:
            timer_tick()
        except Exception:
            log("timer: " + traceback.format_exc())


class ActivateHandler(adsk.core.CustomEventHandler):
    def notify(self, args):
        try:
            doc = find_open_doc(args.additionalInfo)
            if doc:
                show_doc(doc)
        except Exception:
            log("activate-event: " + traceback.format_exc())


class DocSavedHandler(adsk.core.DocumentEventHandler):
    def notify(self, args):
        if _suppress_saved_event:
            return
        try:
            doc = args.document
            k = key_for_doc(doc)
            if k:
                writeback(k, doc, "gespeichert", previews=True)
        except Exception:
            log("documentSaved: " + traceback.format_exc())


class DocClosingHandler(adsk.core.DocumentEventHandler):
    def notify(self, args):
        try:
            doc = args.document
            k = key_for_doc(doc)
            if not k:
                return
            # letzten Stand (auch ungespeicherte Änderungen) sichern
            try:
                writeback(k, doc, "geschlossen", previews=False,
                          unchanged=surely_unchanged(_state["entries"][k], doc))
                _state["entries"][k]["state"] = "closed"
            except Exception as ex:
                log(f"Zurückschreiben beim Schliessen fehlgeschlagen – Cloud-Kopie bleibt erhalten: {ex}")
                _state["entries"][k]["state"] = "orphaned"
            _live_docs.pop(k, None)
            save_state()
        except Exception:
            log("documentClosing: " + traceback.format_exc())


class DocClosedHandler(adsk.core.DocumentEventHandler):
    def notify(self, args):
        try:
            timer_tick()   # Cloud-Kopien sofort aufräumen (Wiederholung über Timer)
        except Exception:
            log("documentClosed: " + traceback.format_exc())


class WritebackCmdCreated(adsk.core.CommandCreatedEventHandler):
    def notify(self, args):
        cmd = args.command
        h = WritebackCmdExecute()
        cmd.execute.add(h)
        _handlers.append(h)


class WritebackCmdExecute(adsk.core.CommandEventHandler):
    def notify(self, args):
        doc = app.activeDocument
        k = key_for_doc(doc)
        if not k:
            ui.messageBox(T("Dieses Dokument wurde nicht über den Fusion Launcher geöffnet.", "This document was not opened via Fusion Launcher."))
            return
        try:
            writeback(k, doc, "manuell")
            ui.messageBox(T("Lokal gespeichert:\n", "Saved locally:\n") + _state["entries"][k]["path"])
        except Exception as ex:
            ui.messageBox(T("Fehler beim lokalen Speichern:\n", "Saving locally failed:\n") + str(ex))


# ================================================================ HTTP-Server (läuft im Hintergrund-Thread)
def dispatch(route, payload, timeout):
    rid = uuid.uuid4().hex
    job = {"route": route, "payload": payload, "done": threading.Event(), "result": None}
    with _pending_lock:
        _pending[rid] = job
    try:
        app.fireCustomEvent(REQUEST_EVENT_ID, rid)
        if not job["done"].wait(timeout):
            return 504, {"ok": False, "error": T("Fusion ist beschäftigt (Timeout).", "Fusion is busy (timeout).")}
        return (200 if job["result"].get("ok") else 500), job["result"]
    finally:
        with _pending_lock:
            _pending.pop(rid, None)


def make_http_handler(token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, obj):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self):
            # Browser schicken immer einen Origin-Header mit -> ablehnen
            if self.headers.get("Origin"):
                return False
            return secrets.compare_digest(self.headers.get("X-FL-Token", ""), token)

        def _route(self):
            return self.path.strip("/").split("?")[0]

        def do_GET(self):
            if not self._authorized():
                return self._send(403, {"ok": False, "error": "forbidden"})
            if self._route() != "status":
                return self._send(404, {"ok": False, "error": "not found"})
            code, res = dispatch("status", {}, timeout=5)
            self._send(code, res)

        def do_POST(self):
            if not self._authorized():
                return self._send(403, {"ok": False, "error": "forbidden"})
            route = self._route()
            if route not in ROUTES:
                return self._send(404, {"ok": False, "error": "not found"})
            try:
                n = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(n) or b"{}")
            except Exception:
                return self._send(400, {"ok": False, "error": "bad json"})
            code, res = dispatch(route, payload, timeout=600)
            self._send(code, res)

    return Handler


def timer_loop():
    while not _stop.wait(TIMER_SECONDS):
        try:
            app.fireCustomEvent(TIMER_EVENT_ID, "")
        except Exception:
            pass


# ================================================================ Start / Stop
def run(context):
    global app, ui, _server, _server_thread, _timer_thread
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        load_state()

        # Einträge aus früherer Sitzung, die nicht sauber geschlossen wurden
        for e in _state["entries"].values():
            if e.get("state") == "open":
                e["state"] = "orphaned"
        save_state()

        ev = app.registerCustomEvent(REQUEST_EVENT_ID)
        h = RequestHandler(); ev.add(h); _handlers.append(h)
        ev = app.registerCustomEvent(TIMER_EVENT_ID)
        h = TimerHandler(); ev.add(h); _handlers.append(h)
        ev = app.registerCustomEvent(ACTIVATE_EVENT_ID)
        h = ActivateHandler(); ev.add(h); _handlers.append(h)

        h = DocSavedHandler(); app.documentSaved.add(h); _handlers.append(h)
        h = DocClosingHandler(); app.documentClosing.add(h); _handlers.append(h)
        h = DocClosedHandler(); app.documentClosed.add(h); _handlers.append(h)

        # Button "Lokal speichern" im Werkzeugkasten (UTILITIES > Add-Ins)
        cmd_def = ui.commandDefinitions.itemById(CMD_WRITEBACK_ID)
        if not cmd_def:
            cmd_def = ui.commandDefinitions.addButtonDefinition(
                CMD_WRITEBACK_ID, T("Lokal speichern (Fusion Launcher)", "Save locally (Fusion Launcher)"),
                T("Schreibt das aktuelle Dokument sofort in die lokale .f3d-Datei zurück.",
                  "Writes the current document back to the local .f3d file immediately."))
        h = WritebackCmdCreated(); cmd_def.commandCreated.add(h); _handlers.append(h)
        panel = ui.allToolbarPanels.itemById("SolidScriptsAddinsPanel")
        if panel and not panel.controls.itemById(CMD_WRITEBACK_ID):
            panel.controls.addCommand(cmd_def)

        token = load_token()
        _stop.clear()
        _server = ThreadingHTTPServer(("127.0.0.1", PORT), make_http_handler(token))
        _server.daemon_threads = True
        _server_thread = threading.Thread(target=_server.serve_forever, daemon=True)
        _server_thread.start()
        _timer_thread = threading.Thread(target=timer_loop, daemon=True)
        _timer_thread.start()
        log(f"Bridge {VERSION} gestartet auf Port {PORT}")
    except Exception:
        log("run: " + traceback.format_exc())
        if ui:
            ui.messageBox(T("Fusion Launcher Bridge konnte nicht starten:\n", "Fusion Launcher Bridge could not start:\n") + traceback.format_exc())


def stop(context):
    global _server
    try:
        _stop.set()
        if _server:
            _server.shutdown()
            _server.server_close()
            _server = None
        for ev_id in (REQUEST_EVENT_ID, TIMER_EVENT_ID, ACTIVATE_EVENT_ID):
            try:
                app.unregisterCustomEvent(ev_id)
            except Exception:
                pass
        panel = ui.allToolbarPanels.itemById("SolidScriptsAddinsPanel")
        if panel:
            c = panel.controls.itemById(CMD_WRITEBACK_ID)
            if c:
                c.deleteMe()
        d = ui.commandDefinitions.itemById(CMD_WRITEBACK_ID)
        if d:
            d.deleteMe()
        _handlers.clear()
        save_state()
        log("Bridge gestoppt")
    except Exception:
        log("stop: " + traceback.format_exc())
