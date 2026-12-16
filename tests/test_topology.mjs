// Messpunkte auf einer Platte mit Bohrung:  node tests/test_topology.mjs
import assert from 'node:assert/strict';
import * as THREE from '../frontend/vendor/three/three.module.js';
import { Topology, between, snap } from '../frontend/topology.js';

// 60 x 40 x 5, Ecke gerundet (R8), Bohrung Ø10 bei (20|20), Bohrung Ø6 bei (45|20)
const s = new THREE.Shape();
s.moveTo(0, 0); s.lineTo(60, 0); s.lineTo(60, 32); s.absarc(52, 32, 8, 0, Math.PI / 2); s.lineTo(0, 40); s.lineTo(0, 0);
for (const [x, y, r] of [[20, 20, 5], [45, 20, 3]]) { const h = new THREE.Path(); h.absarc(x, y, r, 0, Math.PI * 2, true); s.holes.push(h); }
const T = new Topology(new THREE.ExtrudeGeometry(s, { depth: 5, bevelEnabled: false, curveSegments: 24 }).toNonIndexed().attributes.position.array);

const near = (a, b, e = 0.02) => assert.ok(Math.abs(a - b) < e, `${a} statt ${b}`);
const at = (p, q) => p.forEach((v, i) => near(v, q[i]));
const top = T.regions.find((r) => r.normal[2] > 0.99), bottom = T.regions.find((r) => r.normal[2] < -0.99);
const o = T.outline(top.id);
assert.equal(o.circles.length, 2);
assert.deepEqual(o.circles.map((c) => +c.r.toFixed(2)).sort(), [3, 5]);
// 3 echte Ecken und die 2 Enden der Rundung
assert.ok(o.corners.length >= 3 && o.corners.length <= 5, `${o.corners.length} Ecken`);
assert.ok(o.edges.length >= 4 && o.edges.length <= 6, `${o.edges.length} Kanten`);

// Mauszeiger: 1 mm = 5 Pixel
const look = (region, x, y, z) => snap(T, region.tris[0], [x, y, z], (p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) * 5);
const corner = look(top, 1, 1, 5), rim = look(top, 25.5, 20, 5), face = look(top, 33, 8, 5), mid = look(top, 30.5, 0.6, 5), edge = look(top, 12, 0.5, 5);
assert.equal(corner.kind, 'corner'); at(corner.p, [0, 0, 5]);
assert.equal(rim.kind, 'circle'); at(rim.p, [20, 20, 5]); near(rim.r, 5);
assert.equal(face.type, 'face');
assert.equal(mid.kind, 'mid'); at(mid.p, [30, 0, 5]);
assert.equal(edge.kind, 'edge'); at(edge.p, [12, 0, 5]); near(edge.edge.len, 60);

// Wände der Bohrungen und der Rundung
const cyls = [...new Set(T.regions.map((r) => T.cylinder(r.id)).filter(Boolean))].sort((a, b) => a.r - b.r);
assert.deepEqual(cyls.map((c) => [+c.r.toFixed(2), c.full, c.hole]), [[3, true, true], [5, true, true], [8, false, false]]);
assert.equal(T.cylinder(top.id), null);
const axis = (c) => ({ type: 'axis', p: c.center, d: c.axis, r: c.r });

near(between(face, look(bottom, 10, 30, 0)).dist, 5);                          // Dicke
near(between(axis(cyls[0]), axis(cyls[1])).dist, 25);                          // Achsabstand
near(between(corner, face).dist, Math.hypot(33, 8));                          // gleiche Ebene: bis zur Klickstelle
near(between(corner, look(bottom, 10, 30, 0)).dist, 5);
const side = T.regions.find((r) => r.normal[0] < -0.99), q = { type: 'face', p: side.point, n: side.normal };
near(between(q, face).angle, 90);
near(between(axis(cyls[1]), q).dist, 20);                                      // Bohrung bis Aussenkante
near(between(q, axis(cyls[1])).from[0], 0);
near(between(corner, rim).dist, Math.hypot(20, 20));
near(between(corner, axis(cyls[1])).dist, Math.hypot(20, 20));

// Würfel: keine Rundungen, 6 Flächen mit je 4 Ecken
const B = new Topology(new THREE.BoxGeometry(10, 10, 10).toNonIndexed().attributes.position.array);
assert.equal(B.regions.length, 6);
assert.ok(B.regions.every((r) => B.outline(r.id).corners.length === 4 && !B.cylinder(r.id)));
// Kugel: frei, kein Zylinder. Grosses Netz bleibt schnell
const S = new Topology(new THREE.SphereGeometry(10, 32, 24).toNonIndexed().attributes.position.array);
assert.ok(S.regions.filter((r) => S.cylinder(r.id)).length < S.regions.length * 0.1);
const t0 = performance.now();
new Topology(new THREE.TorusGeometry(10, 3, 200, 500).toNonIndexed().attributes.position.array);
console.log(`Topologie in Ordnung, 200'000 Dreiecke in ${Math.round(performance.now() - t0)} ms`);
