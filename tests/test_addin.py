"""Prüft die Teile des Fusion-Add-ins, die ohne Fusion laufen:  python tests/test_addin.py"""
import os, sys, tempfile, types, unittest, json, struct
from datetime import datetime, timedelta
from unittest import mock

core, fusion = mock.MagicMock(), mock.MagicMock()
for n in ("CustomEventHandler", "DocumentEventHandler", "CommandCreatedEventHandler", "CommandEventHandler", "Document"):
    setattr(core, n, type(n, (), {}))
adsk = types.ModuleType("adsk"); adsk.core, adsk.fusion = core, fusion
sys.modules.update({"adsk": adsk, "adsk.core": core, "adsk.fusion": fusion})
os.environ["APPDATA"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "addin", "FusionLauncherBridge"))
import FusionLauncherBridge as B

NOW = datetime(2026, 12, 16, 12, 0, 0)
name = lambda t: f"Teil_{t:%Y%m%d-%H%M%S}.f3d"


def stl(path, n):
    with open(path, "wb") as f:
        f.write(b" " * 80 + struct.pack("<I", n) + struct.pack("<12fH", 0, 0, 1, 0, 0, 0, 10, 0, 0, 0, 20, 5, 0) * n)


class Versions(unittest.TestCase):
    def test_busy_hour_keeps_yesterday(self):
        old = [name(NOW - timedelta(days=d)) for d in (1, 2, 9, 40, 80)]
        today = [name(NOW - timedelta(minutes=m)) for m in range(0, 60)]
        drop = B.versions_to_drop(old + today, set(), NOW)
        self.assertFalse(set(old) & set(drop))
        self.assertEqual(len(drop), 50)
        self.assertFalse(set(today[:10]) & set(drop))

    def test_days_weeks_labels(self):
        all_ = [name(NOW - timedelta(hours=6 * i)) for i in range(4 * 800)]
        label = all_[-1]
        left = set(all_) - set(B.versions_to_drop(all_, {label}, NOW))
        self.assertIn(label, left)
        self.assertLess(len(left), 10 + 31 + 53 + 2)
        self.assertGreater(len(left), 70)
        self.assertEqual(B.versions_to_drop(["fremd.f3d"], set(), NOW), [])

    def test_keep_history(self):
        d = tempfile.mkdtemp(); p = os.path.join(d, "Teil.f3d")
        open(p, "w").write("a"); sc = B.sidecar_for(p); stl(os.path.join(sc, "preview.stl"), 1)
        B.write_meta(p); B.keep_history(p); B.keep_history(p)
        h = os.path.join(sc, "history")
        v = [f for f in os.listdir(h) if f.endswith(".f3d")]
        self.assertEqual(len(v), 1)
        self.assertTrue(os.path.exists(os.path.join(h, ".fusionlauncher", v[0][:-4], "preview.stl")))
        # unlesbare Namensliste: nichts löschen
        open(os.path.join(h, "versions.json"), "w").write("{")
        for i in range(30): open(os.path.join(h, name(NOW - timedelta(days=2000 + i))), "w").write(str(i))
        B.prune_history(h)
        self.assertEqual(len([f for f in os.listdir(h) if f.endswith(".f3d")]), 31)


class Writeback(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.p = os.path.join(self.d, "Teil.f3d")
        open(self.p, "w").write("alt"); os.utime(self.p, (1e9, 1e9))
        self.doc = mock.MagicMock(isModified=False, isSaved=True); self.doc.dataFile.versionNumber = 1
        self.e = {"path": self.p, "lastVersion": 1, "dirtySinceWriteback": False}
        B._state["entries"] = {"k": self.e}
        self.design = mock.MagicMock()
        self.design.exportManager.createFusionArchiveExportOptions.side_effect = lambda t: t
        self.design.exportManager.execute.side_effect = lambda t: open(t, "w").write("neu") > 0
        mock.patch.object(B, "get_design", return_value=self.design).start()

    def versions(self):
        h = os.path.join(B.sidecar_for(self.p), "history")
        return [f for f in os.listdir(h) if f.endswith(".f3d")] if os.path.isdir(h) else []

    def test_unchanged_close(self):
        self.assertTrue(B.surely_unchanged(self.e, self.doc))
        B.writeback("k", self.doc, "geschlossen", previews=False, unchanged=True)
        self.assertEqual(open(self.p).read(), "neu")       # geschrieben wird immer
        self.assertEqual(os.path.getmtime(self.p), 1e9)
        self.assertEqual(self.versions(), [])

    def test_changed(self):
        for k, v in (("isModified", True), ("isSaved", False)):
            doc = mock.MagicMock(isModified=False, isSaved=True); doc.dataFile.versionNumber = 1
            setattr(doc, k, v); self.assertFalse(B.surely_unchanged(self.e, doc))
        self.assertFalse(B.surely_unchanged({}, self.doc))
        B.writeback("k", self.doc, "gespeichert", previews=False)
        self.assertEqual(len(self.versions()), 1)
        self.assertGreater(os.path.getmtime(self.p), 1e9)


class Export(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.design = mock.MagicMock()
        em = self.design.exportManager
        em.createSTLExportOptions.side_effect = lambda b, t: mock.MagicMock(b=b, t=t)
        em.execute.side_effect = lambda o: (stl(o.t, o.b.n), True)[1]
        pt = lambda x, y, z: types.SimpleNamespace(x=x, y=y, z=z)
        mk = lambda n: mock.MagicMock(n=n, boundingBox=types.SimpleNamespace(minPoint=pt(0, 0, 0), maxPoint=pt(1, 2, .5)))
        self.bodies = [(mk(2), "Arm"), (mk(3), "Platte")]
        for a, v in (("get_design", self.design), ("collect_bodies", self.bodies), ("only_solids", True), ("find_open_doc", None)):
            p = mock.patch.object(B, a, return_value=v); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(B, "with_temp_document", side_effect=lambda path, fn: fn(None)); p.start(); self.addCleanup(p.stop)

    def test_never_deletes(self):
        open(os.path.join(self.d, "fremd.stl"), "w").write("x")
        r = B.req_export_stl({"path": "Teil.f3d", "outDir": self.d, "bodies": ["Platte"]})
        self.assertEqual((len(r["files"]), r["total"]), (1, 2))
        self.assertTrue(os.path.exists(os.path.join(self.d, "fremd.stl")))
        with self.assertRaises(RuntimeError):
            B.req_export_stl({"path": "Teil.f3d", "outDir": self.d, "bodies": ["weg"]})
        self.assertEqual(B.req_bodies({"path": "Teil.f3d"})["bodies"], ["Arm", "Platte"])

    def test_misplaced_body_falls_back(self):
        self.bodies[1][0].boundingBox.minPoint.x = 3       # Körper liegt im Modell woanders als im STL
        self.assertFalse(B.export_body_preview(self.design, self.d))
        self.assertEqual(os.listdir(self.d), [])

    def test_geometry(self):
        p = mock.MagicMock(mass=2.0, volume=2.0, area=12.0, centerOfMass=types.SimpleNamespace(x=0, y=1, z=2))
        p.getXYZMomentsOfInertia.return_value = (True, 1, 2, 3, 0, 0, 0)
        for b, _ in self.bodies:
            b.getPhysicalProperties.return_value = p; b.faces = mock.MagicMock(count=2)
            b.faces.__iter__.side_effect = lambda: iter([types.SimpleNamespace(area=7), types.SimpleNamespace(area=5)])
        g = B.geometry_of(self.design)
        self.assertEqual(g[0], {"name": "Arm", "faces": 2, "v": [2, 12, 0, 1, 2, .5, 1, 1.5, 0, 0, 0, 5, 7]})
        f = os.path.join(self.d, "Teil.f3d")
        with open(f, "w") as h: h.write("x")
        B.write_meta(f, g)
        with open(os.path.join(B.sidecar_for(f), "meta.json")) as h: self.assertEqual(json.load(h)["geometry"], g)
        self.bodies[0][0].getPhysicalProperties.side_effect = RuntimeError("gibt es nicht")
        self.assertIsNone(B.geometry_of(self.design))      # dann eben ohne Kennzahlen

    def test_body_preview(self):
        self.assertTrue(B.export_body_preview(self.design, self.d))
        j = json.load(open(os.path.join(self.d, "bodies.json")))
        self.assertEqual(j, {"triangles": 5, "bodies": [{"name": "Arm", "start": 0, "count": 2}, {"name": "Platte", "start": 2, "count": 3}]})
        self.assertEqual(len(B.read_triangles(os.path.join(self.d, "preview.stl"))), 250)
        self.assertEqual(sorted(os.listdir(self.d)), ["bodies.json", "preview.stl"])


unittest.main(warnings="ignore")
