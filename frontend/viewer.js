// 3D-Viewer für STL-Vorschauen (three.js, ohne Zusatzmodule):
// Körper einzeln, Standardansichten, Drahtgitter, Messen, Schnitt, Vergleich.
import * as THREE from './vendor/three/three.module.js';
import { MAX_TRIS, Topology, between, snap } from './topology.js';

/** Liest binäre oder Text-STL und liefert die Eckpunkte als Float32Array (9 Werte pro Dreieck). */
export function parseSTL(buffer) {
  const data = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
  const triCount = data.byteLength >= 84 ? data.getUint32(80, true) : 0;
  if (data.byteLength === 84 + triCount * 50) {
    const pos = new Float32Array(triCount * 9);
    for (let i = 0; i < triCount; i++) {
      const off = 84 + i * 50 + 12; // Normale überspringen
      for (let v = 0; v < 9; v++) pos[i * 9 + v] = data.getFloat32(off + v * 4, true);
    }
    return pos;
  }
  const text = new TextDecoder().decode(buffer);
  const nums = [];
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  let m;
  while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
  return new Float32Array(nums);
}

/** Masse in mm (X, Y, Z wie in Fusion) aus Eckpunkten, sonst null. */
export function measureBox(pos) {
  if (!pos.length) return null;
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    const k = i % 3, v = pos[i];
    if (v < a[k]) a[k] = v;
    if (v > b[k]) b[k] = v;
  }
  return b.map((v, k) => v - a[k]);
}

/**
 * Teilt ein Netz ohne Körperliste in zusammenhängende Teile (Punkte mit gleicher
 * Lage gehören zusammen). Liefert [{ name, pos }] oder null, wenn das nichts bringt.
 */
export function splitParts(pos, label, { maxTris = 400000, maxParts = 60 } = {}) {
  const tris = pos.length / 9;
  if (!tris || tris > maxTris) return null;
  const ids = new Map(), parent = [];
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const first = new Uint32Array(tris);
  for (let i = 0; i < tris; i++) {
    let root = -1;
    for (let v = 0; v < 3; v++) {
      const o = i * 9 + v * 3;
      const key = `${Math.round(pos[o] * 1e3)},${Math.round(pos[o + 1] * 1e3)},${Math.round(pos[o + 2] * 1e3)}`;
      let id = ids.get(key);
      if (id === undefined) { id = parent.length; parent.push(id); ids.set(key, id); }
      const r = find(id);
      if (root < 0) root = r; else if (r !== root) parent[r] = root;
    }
    first[i] = root;
  }
  const groups = new Map();
  for (let i = 0; i < tris; i++) {
    const r = find(first[i]);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }
  if (groups.size < 2 || groups.size > maxParts) return null;
  return [...groups.values()].sort((a, b) => b.length - a.length).map((list, k) => {
    const out = new Float32Array(list.length * 9);
    list.forEach((tri, j) => out.set(pos.subarray(tri * 9, tri * 9 + 9), j * 9));
    return { name: label(k + 1), pos: out };
  });
}

const COLORS = { model: 0xb9c0cc, old: 0xff8c1a, now: 0x4da3ff, cut: 0xff8c1a };

function lights(scene) {
  scene.add(new THREE.HemisphereLight(0xdfe6f2, 0x20242b, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(1, 1.4, 1.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xf29b38, 0.5);
  rim.position.set(-1.2, 0.4, -1);
  scene.add(rim);
}

// Fusion-Achsen (Z oben) -> three.js (Y oben)
const toScene = (x, y, z) => new THREE.Vector3(x, z, -y);

function geometry(pos, origin) {
  const p = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    p[i] = pos[i] - origin[0];
    p[i + 1] = pos[i + 2] - origin[2];
    p[i + 2] = -(pos[i + 1] - origin[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

const VIEWS = {
  iso: [Math.PI / 4, Math.PI / 3], front: [0, Math.PI / 2], back: [Math.PI, Math.PI / 2],
  right: [Math.PI / 2, Math.PI / 2], left: [-Math.PI / 2, Math.PI / 2], top: [0, 0.001], bottom: [0, Math.PI - 0.001],
};

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.localClippingEnabled = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);
    lights(this.scene);

    this.parts = [];           // { name, mesh, cap, layer }
    this.grid = null;
    this.light = false;        // helles Design
    this.wireframe = false;
    this.section = { on: false, axis: 'x', pos: 0.5, flip: false };
    this.plane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
    this.marks = new THREE.Group();
    this.scene.add(this.marks);
    this.measuring = false;
    this.points = [];
    this.hover = null;         // Stelle unter dem Mauszeiger
    this.onMeasure = null;     // ({ a, b, res, hover }) => void

    this.theta = VIEWS.iso[0];
    this.phi = VIEWS.iso[1];
    this.radius = 10;
    this.target = new THREE.Vector3();
    this.anim = null;
    this._bindControls();

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this._loop();
  }

  draw() { this.dirty = true; }

  _bindControls() {
    let drag = null;
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, pan: e.shiftKey || e.button === 1 };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag) { if (this.measuring) this._hover(e); return; }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      // ein paar Pixel Zittern beim Klicken zählen noch nicht als Drehen
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
      drag.moved = true;
      if (drag.pan) {
        const k = (this.radius * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 2) / c.clientHeight;
        const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
        this.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      } else {
        this.theta -= dx * 0.008;
        this.phi = Math.min(Math.PI - 0.001, Math.max(0.001, this.phi - dy * 0.008));
      }
      drag.x = e.clientX; drag.y = e.clientY;
      this.autoRotate = false;
      this.anim = null;
      this.draw();
    });
    c.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && this.measuring && e.button === 0) this._pick(e);
      drag = null;
    });
    c.addEventListener('pointerleave', () => { if (this.measuring && this.hover) { this.hover = null; this._marks(); this._tell(); } });
    c.addEventListener('pointercancel', () => { drag = null; });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.radius *= e.deltaY > 0 ? 1.12 : 1 / 1.12;
      this.anim = null;
      this.draw();
    }, { passive: false });
    c.addEventListener('dblclick', () => { if (!this.measuring) this.frame(); });
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.draw();
  }

  clear() {
    for (const p of this.parts) {
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      p.cap.material.dispose();
    }
    this.parts = [];
    this.size = null;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid = null; }
    this.setMeasuring(false);
    this.section.on = false;
    this.draw();
  }

  /** parts: [{ name, pos, layer }] – layer 'old'/'now' nur beim Vergleich. */
  load(parts, { keepView } = {}) {
    this.clear();
    const list = parts.filter((p) => p.pos.length);
    if (!list.length) return false;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const { pos } of list) {
      for (let i = 0; i < pos.length; i++) {
        const k = i % 3;
        if (pos[i] < lo[k]) lo[k] = pos[i];
        if (pos[i] > hi[k]) hi[k] = pos[i];
      }
    }
    if (![...lo, ...hi].every(Number.isFinite)) return false;
    // alle Teile mit demselben Nullpunkt: Mitte der Grundfläche
    const origin = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
    this.dims = hi.map((v, k) => v - lo[k]);
    this.size = new THREE.Vector3(this.dims[0], this.dims[2], this.dims[1]);
    for (const p of list) {
      const ghost = !!p.layer, old = p.layer === 'old';
      const mat = new THREE.MeshStandardMaterial({
        color: COLORS[p.layer || 'model'], metalness: 0.15, roughness: 0.55, wireframe: this.wireframe,
        transparent: ghost, opacity: old ? 0.4 : 1, depthWrite: !old, side: THREE.FrontSide,
        // deckungsgleiche Flächen: der neue Stand liegt vorne
        polygonOffset: old, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const g = geometry(p.pos, origin);
      const mesh = new THREE.Mesh(g, mat);
      if (old) mesh.renderOrder = 2;
      // Innenseiten in einer Farbe ohne Licht: wirkt im Schnitt wie eine gefüllte Fläche
      const cap = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: COLORS.cut, side: THREE.BackSide, clippingPlanes: [this.plane] }));
      cap.visible = false;
      mesh.add(cap);
      this.scene.add(mesh);
      this.parts.push({ name: p.name, layer: p.layer, mesh, cap, dims: measureBox(p.pos) });
    }
    this._grid();
    if (!keepView) { this.frame(true); this.autoRotate = !list[0].layer; }
    this.draw();
    return true;
  }

  setLight(on) { this.light = on; this._grid(); this.draw(); }

  _grid() {
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid = null; }
    if (!this.size) return;
    const max = Math.max(this.size.x, this.size.y, this.size.z) || 1;
    this.grid = new THREE.GridHelper(max * 2.4, 12, this.light ? 0xa7aebb : 0x3a414d, this.light ? 0xcdd2da : 0x262b33);
    this.scene.add(this.grid);
  }

  _fit() {
    // Abstand so wählen, dass die Bounding-Kugel sicher ins Bild passt
    const sphere = this.size.length() / 2 || 1;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.camera.aspect));
    return (sphere / Math.sin(fit / 2)) * 1.1;
  }

  frame(now) { this.view('iso', now); }

  view(name, now) {
    if (!this.size || !VIEWS[name]) return;
    this.autoRotate = false;
    let [theta, phi] = VIEWS[name];
    // auf dem kürzesten Weg drehen
    theta += Math.round((this.theta - theta) / (2 * Math.PI)) * 2 * Math.PI;
    const to = { theta, phi, radius: this._fit(), target: new THREE.Vector3(0, this.size.y / 2, 0) };
    if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(this, { theta, phi, radius: to.radius });
      this.target.copy(to.target);
      this.anim = null;
    } else {
      this.anim = { t: 0, from: { theta: this.theta, phi: this.phi, radius: this.radius, target: this.target.clone() }, to };
    }
    this.draw();
  }

  setWireframe(on) {
    this.wireframe = on;
    for (const p of this.parts) p.mesh.material.wireframe = on;
    this.draw();
  }

  setVisible(i, on) { if (this.parts[i]) { this.parts[i].mesh.visible = on; this.draw(); } }

  setOpacity(layer, v) {
    for (const p of this.parts) if (p.layer === layer) { p.mesh.material.opacity = v; p.mesh.material.depthWrite = v > 0.99 && layer === 'now'; p.mesh.visible = v > 0.01; }
    this.draw();
  }

  /** axis x/y/z wie in Fusion, pos 0..1 entlang der Achse */
  setSection(patch) {
    Object.assign(this.section, patch);
    const { on, axis, pos, flip } = this.section;
    if (this.size) {
      const k = { x: 0, y: 1, z: 2 }[axis];
      const at = k === 2 ? pos * this.dims[2] : (pos - 0.5) * this.dims[k];
      const dir = toScene(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).multiplyScalar(flip ? 1 : -1);
      this.plane.setFromNormalAndCoplanarPoint(dir, toScene(k === 0 ? at : 0, k === 1 ? at : 0, k === 2 ? at : 0));
    }
    for (const p of this.parts) {
      p.mesh.material.clippingPlanes = on ? [this.plane] : [];
      p.mesh.material.needsUpdate = true;
      p.cap.visible = on && !p.layer;
    }
    this.draw();
  }

  setMeasuring(on) {
    this.measuring = on;
    this.points = [];
    this.hover = null;
    this._marks();
    this.canvas.style.cursor = on ? 'crosshair' : '';
    this._tell();
  }

  /** Sucht die markante Stelle unter dem Mauszeiger (Alt: ohne Einrasten). */
  _locate(e) {
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const parts = this.parts.filter((p) => p.mesh.visible);
    for (const p of parts) p.mesh.material.side = THREE.DoubleSide;
    const hit = ray.intersectObjects(parts.map((p) => p.mesh), false).find((h) => !this.section.on || this.plane.distanceToPoint(h.point) >= -1e-6);
    for (const p of parts) p.mesh.material.side = THREE.FrontSide;
    if (!hit) return null;
    const at = hit.point.toArray();
    const part = parts.find((p) => p.mesh === hit.object);
    const pos = hit.object.geometry.attributes.position.array;
    if (e.altKey || pos.length / 9 > MAX_TRIS) return { type: 'point', kind: 'free', p: at, part };
    if (!part.topo) part.topo = new Topology(pos);
    const screen = (q) => {
      const s = new THREE.Vector3(...q).project(this.camera);
      return Math.hypot(((s.x + 1) / 2) * r.width + r.left - e.clientX, ((1 - s.y) / 2) * r.height + r.top - e.clientY);
    };
    return { ...snap(part.topo, hit.faceIndex, at, screen), part };
  }

  _hover(e) {
    if (this.hoverAt) { this.hoverAt = e; return; }        // höchstens einmal pro Bild suchen
    this.hoverAt = e;
    requestAnimationFrame(() => {
      const at = this.hoverAt;
      this.hoverAt = null;
      if (!this.measuring) return;
      this.hover = this._locate(at);
      this._marks();
      this._tell();
    });
  }

  _pick(e) {
    const s = this._locate(e);
    if (!s) return;
    if (this.points.length === 2) this.points = [];
    this.points.push(s);
    this.hover = null;
    this._marks();
    this._tell();
  }

  _tell() {
    if (!this.onMeasure) return;
    const [a, b] = this.points;
    let res = null;
    if (b) {
      res = between(a, b);
      // Szene -> Fusion-Achsen
      Object.assign(res, { dx: Math.abs(res.from[0] - res.to[0]), dy: Math.abs(res.from[2] - res.to[2]), dz: Math.abs(res.from[1] - res.to[1]) });
    }
    this.onMeasure({ a, b, res, hover: this.hover });
  }

  _marks() {
    for (const m of [...this.marks.children]) { this.marks.remove(m); m.geometry.dispose(); m.material.dispose(); }
    const PICK = 0xff3b5c, HOVER = 0x35c6ff;
    const flat = (color, opacity = 1) => ({ color, depthTest: false, transparent: true, opacity });
    const dot = (p, color) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial(flat(color)));
      m.position.set(...p);
      m.renderOrder = 10;
      m.userData.dot = true;
      this.marks.add(m);
    };
    const line = (pts, color, closed) => {
      const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)));
      const l = new (closed ? THREE.LineLoop : THREE.Line)(g, new THREE.LineBasicMaterial(flat(color)));
      l.renderOrder = 9;
      this.marks.add(l);
    };
    const show = (s, color) => {
      const ids = s.type === 'face' ? [s.region] : s.regions ? [...s.regions] : [];
      if (ids.length) {
        // gewählte Fläche einfärben
        const src = s.part.mesh.geometry.attributes.position.array, tris = ids.flatMap((i) => s.part.topo.regions[i].tris);
        const out = new Float32Array(tris.length * 9);
        tris.forEach((x, i) => out.set(src.subarray(x * 9, x * 9 + 9), i * 9));
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(out, 3));
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
        m.renderOrder = 8;
        this.marks.add(m);
      }
      if (s.type === 'axis') {
        const h = s.h / 2 + s.r * 0.4, e = (k) => s.p.map((x, i) => x + s.d[i] * k);
        line([e(-h), e(h)], color);
      }
      if (s.pts) line(s.pts, color, true);
      if (s.edge) line([s.edge.a, s.edge.b], color);
      if (s.type === 'point') dot(s.p, color);
    };
    for (const s of this.points) show(s, PICK);
    if (this.hover) show(this.hover, HOVER);
    if (this.points.length === 2) {
      const r = between(...this.points);
      if (r.how !== 'angle') { line([r.from, r.to], PICK); dot(r.from, PICK); dot(r.to, PICK); }
    }
    this.draw();
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + 0.07);
      const k = 1 - (1 - a.t) ** 3;
      for (const n of ['theta', 'phi', 'radius']) this[n] = a.from[n] + (a.to[n] - a.from[n]) * k;
      this.target.lerpVectors(a.from.target, a.to.target, k);
      if (a.t === 1) this.anim = null;
      this.dirty = true;
    }
    if (this.autoRotate) { this.theta += 0.003; this.dirty = true; }
    if (!this.dirty || !this.canvas.offsetParent && getComputedStyle(this.canvas).position !== 'fixed') return;
    this.dirty = false;
    this._render();
  }

  _render() {
    const r = this.radius;
    this.camera.position.set(
      this.target.x + r * Math.sin(this.phi) * Math.sin(this.theta),
      this.target.y + r * Math.cos(this.phi),
      this.target.z + r * Math.sin(this.phi) * Math.cos(this.theta),
    );
    this.camera.near = r / 100;
    this.camera.far = r * 100;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    for (const m of this.marks.children) if (m.userData.dot) m.scale.setScalar(this.camera.position.distanceTo(m.position) * 0.006);
    // von unten gesehen würde das Raster das Modell verdecken
    if (this.grid) this.grid.visible = this.phi < Math.PI / 2 + 0.02 && !this.section.on;
    this.renderer.render(this.scene, this.camera);
  }
}

/** Kleine Vorschaubilder für STL-Dateien. */
export class ThumbMaker {
  constructor(size = 320) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = size;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setSize(size, size, false);
    this.scene = new THREE.Scene();
    lights(this.scene);
    this.material = new THREE.MeshStandardMaterial({ color: COLORS.model, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 1000);
  }

  async make(buffer) {
    const pos = parseSTL(buffer);
    const d = measureBox(pos);
    if (!d || !d.every(Number.isFinite)) return null;
    const g = geometry(pos, [0, 0, 0]);
    const mesh = new THREE.Mesh(g, this.material);
    this.scene.add(mesh);
    const s = g.boundingSphere, r = (s.radius / Math.sin(THREE.MathUtils.degToRad(15))) * 1.02 || 1;
    const [th, ph] = VIEWS.iso;
    this.camera.position.set(s.center.x + r * Math.sin(ph) * Math.sin(th), s.center.y + r * Math.cos(ph), s.center.z + r * Math.sin(ph) * Math.cos(th));
    this.camera.near = r / 100;
    this.camera.far = r * 10;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(s.center);
    this.renderer.render(this.scene, this.camera);
    this.scene.remove(mesh);
    g.dispose();
    const blob = await new Promise((ok) => this.canvas.toBlob(ok, 'image/png'));
    return blob && new Uint8Array(await blob.arrayBuffer());
  }
}
