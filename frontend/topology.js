// Findet in einem Dreiecksnetz, was man beim Messen anfassen will: ebene Flächen,
// Ecken, Kanten, Kreise und Zylinder (Bohrungen, Rundungen). Reine Rechnung, ohne three.js.
// Punkte sind Arrays [x, y, z].

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const dist = (a, b) => len(sub(a, b));
const deg = (r) => (r * 180) / Math.PI;

const COS_FLAT = Math.cos((0.6 * Math.PI) / 180);
const COS_SMOOTH = Math.cos((37 * Math.PI) / 180);   // so stark knicken gerundete Flächen höchstens
export const MAX_TRIS = 400000;

/** Kreis durch Punkte in einer Ebene (kleinste Quadrate). null, wenn es keiner ist. */
function fitCircle(pts, normal) {
  const u = unit(Math.abs(normal[0]) < 0.9 ? cross(normal, [1, 0, 0]) : cross(normal, [0, 1, 0]));
  const v = cross(normal, u);
  const o = pts[0];
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  const q = pts.map((p) => { const d = sub(p, o); return [dot(d, u), dot(d, v)]; });
  for (const [x, y] of q) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z; }
  const m = q.length;
  const a = sxx - (sx * sx) / m, b = sxy - (sx * sy) / m, c = syy - (sy * sy) / m;
  const d = (sxz - (sx * sz) / m) / 2, e = (syz - (sy * sz) / m) / 2;
  const det = a * c - b * b;
  if (Math.abs(det) < 1e-12) return null;
  const cx = (d * c - e * b) / det, cy = (a * e - b * d) / det;
  const r = q.reduce((s, [x, y]) => s + Math.hypot(x - cx, y - cy), 0) / m;
  const off = Math.max(...q.map(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r)));
  if (!(off <= r * 0.01 + 0.005)) return null;
  return { center: add(add(o, u, cx), v, cy), r };
}

export class Topology {
  /** pos: Float32Array mit 9 Werten pro Dreieck */
  constructor(pos) {
    const n = this.count = pos.length / 9;
    // Punkte mit gleicher Lage zusammenlegen
    const ids = this.ids = new Int32Array(n * 3);
    const buckets = new Map(), P = this.P = [];
    for (let i = 0; i < n * 3; i++) {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      const a = Math.round(p[0] * 2000), b = Math.round(p[1] * 2000), c = Math.round(p[2] * 2000);
      const h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) | 0;
      let list = buckets.get(h), id = -1;
      if (!list) buckets.set(h, (list = []));
      for (const j of list) if (Math.abs(P[j][0] - p[0]) < 6e-4 && Math.abs(P[j][1] - p[1]) < 6e-4 && Math.abs(P[j][2] - p[2]) < 6e-4) { id = j; break; }
      if (id < 0) { id = P.length; P.push(p); list.push(id); }
      ids[i] = id;
    }
    const N = this.N = new Array(n), A = new Float64Array(n);
    for (let t = 0; t < n; t++) {
      const x = cross(sub(P[ids[t * 3 + 1]], P[ids[t * 3]]), sub(P[ids[t * 3 + 2]], P[ids[t * 3]]));
      const l = len(x);
      A[t] = l / 2;
      N[t] = l > 1e-10 ? [x[0] / l, x[1] / l, x[2] / l] : null;
    }
    // Nachbar über jede Kante
    const nb = this.nb = new Int32Array(n * 3).fill(-1), open = new Map(), V = P.length;
    for (let e = 0; e < n * 3; e++) {
      const a = ids[e], b = ids[e % 3 === 2 ? e - 2 : e + 1];
      if (a === b) continue;
      const k = a < b ? a * V + b : b * V + a;
      const o = open.get(k);
      if (o === undefined) open.set(k, e);
      else if (o >= 0) { nb[e] = (o / 3) | 0; nb[o] = (e / 3) | 0; open.set(k, -1); }
    }
    // ebene Bereiche: zusammenhängende Dreiecke in derselben Ebene
    const reg = this.reg = new Int32Array(n).fill(-1);
    this.regions = [];
    const order = [...Array(n).keys()].sort((a, b) => A[b] - A[a]);
    for (const s of order) {
      if (reg[s] >= 0 || !N[s]) continue;
      const r = this.regions.length, tris = [s], nrm = N[s], d0 = dot(nrm, P[ids[s * 3]]);
      reg[s] = r;
      let area = 0;
      for (let i = 0; i < tris.length; i++) {
        area += A[tris[i]];
        for (let k = 0; k < 3; k++) {
          const t = nb[tris[i] * 3 + k];
          if (t < 0 || reg[t] >= 0) continue;
          const flat = N[t] ? dot(N[t], nrm) > COS_FLAT : true;
          if (!flat || ![0, 1, 2].every((j) => Math.abs(dot(nrm, P[ids[t * 3 + j]]) - d0) < 0.01)) continue;
          reg[t] = r;
          tris.push(t);
        }
      }
      this.regions.push({ id: r, tris, normal: nrm, area, point: P[ids[s * 3]] });
    }
    // sanft abgewinkelte Nachbarn von ähnlicher Grösse: Teil einer gerundeten Fläche
    for (const r of this.regions) r.smooth = new Set();
    for (let e = 0; e < n * 3; e++) {
      const a = reg[(e / 3) | 0], b = nb[e] < 0 ? -1 : reg[nb[e]];
      if (a < 0 || b < 0 || a === b) continue;
      const R = this.regions[a], S = this.regions[b], q = R.area / S.area;
      if (q > 0.3 && q < 3.4 && dot(R.normal, S.normal) > COS_SMOOTH) R.smooth.add(b);
    }
  }

  /** Umriss einer ebenen Fläche: Ecken, Kanten, Kreise (wird beim ersten Mal berechnet) */
  outline(id) {
    const R = this.regions[id];
    if (R.outline) return R.outline;
    const { P, ids, nb, reg } = this;
    const next = new Map();
    for (const t of R.tris) {
      for (let k = 0; k < 3; k++) {
        const o = nb[t * 3 + k];
        if (o >= 0 && reg[o] === id) continue;
        const a = ids[t * 3 + k], b = ids[t * 3 + ((k + 1) % 3)];
        if (a === b) continue;
        if (!next.has(a)) next.set(a, []);
        next.get(a).push(b);
      }
    }
    const out = { corners: [], edges: [], circles: [] };
    for (const start of next.keys()) {
      while (next.get(start)?.length) {
        const loop = [];
        let v = start;
        do { loop.push(v); v = next.get(v)?.pop(); } while (v !== undefined && v !== start && loop.length < 1e5);
        if (v === start) this._loop(loop.map((i) => P[i]), R.normal, out);
      }
    }
    return (R.outline = out);
  }

  _loop(raw, normal, out) {
    const turnAt = (l, i) => {
      const m = l.length, a = unit(sub(l[i], l[(i + m - 1) % m])), b = unit(sub(l[(i + 1) % m], l[i]));
      return deg(Math.acos(Math.min(1, Math.max(-1, dot(a, b)))));
    };
    const pts = raw.filter((_, i) => turnAt(raw, i) > 0.8);   // Punkte mitten auf geraden Kanten weglassen
    const m = pts.length;
    if (m < 2) return;
    const turn = pts.map((_, i) => turnAt(pts, i));
    if (m >= 10 && turn.every((x) => x < 45)) {
      const c = fitCircle(pts, normal);
      if (c) { out.circles.push({ ...c, normal, pts }); return; }
    }
    // in einem Bogen knicken benachbarte Punkte gleich stark, an einer Ecke nicht
    const round = turn.map((x, i) => x < 37 && [(i + m - 1) % m, (i + 1) % m].some((j) => turn[j] < 37 && Math.abs(turn[j] - x) < 0.3 * Math.max(x, turn[j])));
    pts.forEach((p, i) => {
      if (!round[i]) out.corners.push(p);
      const j = (i + 1) % m;
      if (!(round[i] && round[j])) out.edges.push({ a: p, b: pts[j], len: dist(p, pts[j]), mid: add(add([0, 0, 0], p, 0.5), pts[j], 0.5) });
    });
  }

  /** Zylinder, zu dem ein Bereich gehört (Bohrung, Bolzen, Rundung), sonst null */
  cylinder(id) {
    const R = this.regions[id];
    if (R.cyl !== undefined) return R.cyl;
    R.cyl = null;
    if (!R.smooth.size) return null;
    const set = [id], seen = new Set(set);
    for (let i = 0; i < set.length && set.length < 2000; i++) for (const b of this.regions[set[i]].smooth) if (!seen.has(b)) { seen.add(b); set.push(b); }
    if (set.length < 3) return null;
    const n0 = R.normal;
    let far = null, best = 0;
    for (const i of set) { const l = len(cross(n0, this.regions[i].normal)); if (l > best) { best = l; far = this.regions[i].normal; } }
    if (best < 0.05) return null;
    const axis = unit(cross(n0, far));
    if (set.some((i) => Math.abs(dot(this.regions[i].normal, axis)) > 0.03)) return null;       // Kugel, Kegel, Freiform
    const vs = new Set();
    for (const i of set) for (const t of this.regions[i].tris) for (let k = 0; k < 3; k++) vs.add(this.ids[t * 3 + k]);
    const o = this.P[this.ids[R.tris[0] * 3]];
    const all = [...vs].map((v) => this.P[v]), h = all.map((p) => dot(sub(p, o), axis));
    const c = fitCircle(all.map((p, i) => add(p, axis, -h[i])), axis);
    if (!c) return null;
    const [lo, hi] = [Math.min(...h), Math.max(...h)];
    // Anteil am vollen Umfang, um Bohrungen von Rundungen zu unterscheiden
    const u = unit(n0), w = cross(axis, u);
    const ang = set.map((i) => deg(Math.atan2(dot(this.regions[i].normal, w), dot(this.regions[i].normal, u)))).sort((a, b) => a - b);
    const gap = Math.max(ang[0] + 360 - ang[ang.length - 1], ...ang.slice(1).map((x, i) => x - ang[i]));
    const mid = add(c.center, axis, (lo + hi) / 2);
    const hole = dot(sub(this.P[this.ids[R.tris[0] * 3]], mid), n0) < 0;
    const cyl = { axis, center: mid, r: c.r, height: hi - lo, full: gap < 60, hole, regions: set };
    for (const i of set) this.regions[i].cyl = cyl;
    return cyl;
  }
}

/**
 * Was liegt unter dem Mauszeiger? `screen(p)` liefert den Abstand eines Punkts zum
 * Zeiger in Pixeln. Ergebnis: { type: point|face|axis, p, … }
 */
export function snap(topo, tri, hit, screen) {
  const id = topo.reg[tri];
  const free = { type: 'point', kind: 'free', p: hit };
  if (id < 0) return free;
  const R = topo.regions[id];
  const cyl = topo.cylinder(id);
  const o = topo.outline(id);
  const near = (list, get, max) => {
    let best = null, d = max;
    for (const x of list) { const s = screen(get(x)); if (s < d) { d = s; best = x; } }
    return best;
  };
  if (!cyl) {
    const c = near(o.corners, (x) => x, 13);
    if (c) return { type: 'point', kind: 'corner', p: c };
  }
  // Kreisrand oder Kreismitte in der Nähe -> Mittelpunkt
  let circle = null, cd = 10;
  for (const c of o.circles) {
    const inPlane = add(sub(hit, c.center), c.normal, -dot(sub(hit, c.center), c.normal));
    const rim = add(c.center, unit(inPlane), c.r);
    const s = Math.min(screen(rim), screen(c.center));
    if (s < cd) { cd = s; circle = c; }
  }
  if (circle) return { type: 'point', kind: 'circle', p: circle.center, r: circle.r, pts: circle.pts };
  if (cyl) return { type: 'axis', kind: cyl.full ? (cyl.hole ? 'hole' : 'cylinder') : 'round', p: cyl.center, d: cyl.axis, r: cyl.r, h: cyl.height, regions: cyl.regions };
  const m = near(o.edges, (x) => x.mid, 9);
  if (m) return { type: 'point', kind: 'mid', p: m.mid, edge: m };
  let edge = null, at = null, ed = 8;
  for (const x of o.edges) {
    const ab = sub(x.b, x.a), k = Math.min(1, Math.max(0, dot(sub(hit, x.a), ab) / (dot(ab, ab) || 1)));
    const p = add(x.a, ab, k), s = screen(p);
    if (s < ed) { ed = s; edge = x; at = p; }
  }
  if (edge) return { type: 'point', kind: 'edge', p: at, edge };
  if (!R.smooth.size) return { type: 'face', kind: 'face', p: hit, n: R.normal, region: id };
  return free;
}

/** Abstand (und Winkel) zwischen zwei gewählten Stellen. from/to = Enden der Masslinie */
export function between(a, b) {
  if (a.type === 'point' && b.type !== 'point') { const r = between(b, a); return { ...r, from: r.to, to: r.from }; }
  const ang = (x, y) => deg(Math.acos(Math.min(1, Math.abs(dot(x, y)))));
  const res = (from, to, extra) => ({ dist: dist(from, to), from, to, ...extra });
  const onPlane = (f, p) => add(p, f.n, -dot(sub(p, f.p), f.n));
  const onAxis = (x, p) => add(x.p, x.d, dot(sub(p, x.p), x.d));
  if (a.type === 'point') return res(a.p, b.p, { how: 'points' });
  if (b.type === 'point') {
    const r = a.type === 'face' ? res(onPlane(a, b.p), b.p, { how: 'normal' }) : res(onAxis(a, b.p), b.p, { how: 'axis' });
    // der Punkt liegt auf der Fläche selbst: dann zählt die angeklickte Stelle, nicht «0 mm»
    return a.type === 'face' && r.dist < 0.005 ? res(a.p, b.p, { how: 'points' }) : r;
  }
  if (a.type === 'face' && b.type === 'face') {
    const w = ang(a.n, b.n);
    return w < 0.6 ? res(onPlane(a, b.p), b.p, { how: 'normal' }) : { ...res(a.p, b.p), how: 'angle', angle: w };
  }
  if (a.type === 'axis' && b.type === 'axis') {
    const w = ang(a.d, b.d);
    if (w < 0.6) return res(onAxis(a, b.p), b.p, { how: 'axis' });
    const n = unit(cross(a.d, b.d)), d = sub(b.p, a.p), den = 1 - dot(a.d, b.d) ** 2;
    const s = (dot(d, a.d) - dot(d, b.d) * dot(a.d, b.d)) / den, p = add(a.p, a.d, s);
    return res(p, add(p, n, dot(d, n)), { how: 'axis', angle: w });
  }
  const [f, x] = a.type === 'face' ? [a, b] : [b, a];
  const w = 90 - ang(f.n, x.d);
  if (w >= 0.6) return { ...res(f.p, x.p), how: 'angle', angle: w };
  const r = res(onPlane(f, x.p), x.p, { how: 'normal' });
  return a === f ? r : { ...r, from: r.to, to: r.from };
}
