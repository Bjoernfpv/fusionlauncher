// Einfacher 3D-Viewer für die Vorschau-STLs (three.js, ohne Zusatzmodule)
import * as THREE from './vendor/three/three.module.js';

export function parseSTL(buffer) {
  const data = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
  const triCount = data.byteLength >= 84 ? data.getUint32(80, true) : 0;
  const isBinary = data.byteLength === 84 + triCount * 50;
  const geo = new THREE.BufferGeometry();

  if (isBinary) {
    const pos = new Float32Array(triCount * 9);
    for (let i = 0; i < triCount; i++) {
      const off = 84 + i * 50 + 12; // Normale überspringen
      for (let v = 0; v < 9; v++) pos[i * 9 + v] = data.getFloat32(off + v * 4, true);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  } else {
    const text = new TextDecoder().decode(buffer);
    const nums = [];
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
    let m;
    while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nums), 3));
  }
  geo.computeVertexNormals();
  return geo;
}

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);

    this.scene.add(new THREE.HemisphereLight(0xdfe6f2, 0x20242b, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 1.4, 1.2);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xf29b38, 0.5);
    rim.position.set(-1.2, 0.4, -1);
    this.scene.add(rim);

    this.material = new THREE.MeshStandardMaterial({ color: 0xb9c0cc, metalness: 0.15, roughness: 0.55 });
    this.mesh = null;
    this.grid = null;

    // Orbit-Steuerung (Kugelkoordinaten um den Mittelpunkt)
    this.theta = Math.PI / 4;
    this.phi = Math.PI / 3;
    this.radius = 10;
    this.target = new THREE.Vector3();
    this._bindControls();

    this._resize = () => this.resize();
    new ResizeObserver(this._resize).observe(canvas);
    this.resize();
    this._loop();
  }

  _bindControls() {
    let drag = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.theta -= (e.clientX - drag.x) * 0.008;
      this.phi = Math.min(Math.PI - 0.05, Math.max(0.05, this.phi - (e.clientY - drag.y) * 0.008));
      drag = { x: e.clientX, y: e.clientY };
      this.autoRotate = false;
    });
    this.canvas.addEventListener('pointerup', () => (drag = null));
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.radius *= e.deltaY > 0 ? 1.12 : 1 / 1.12;
    }, { passive: false });
    this.canvas.addEventListener('dblclick', () => this.frame());
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear() {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.grid) { this.scene.remove(this.grid); this.grid = null; }
  }

  load(buffer) {
    this.clear();
    const geo = parseSTL(buffer);
    if (!geo.attributes.position.count) return false;
    // Fusion exportiert Z-oben -> für three.js Y-oben drehen
    geo.rotateX(-Math.PI / 2);
    geo.computeBoundingBox();
    const box = geo.boundingBox;
    const center = box.getCenter(new THREE.Vector3());
    geo.translate(-center.x, -box.min.y, -center.z);
    geo.computeBoundingBox();
    this.mesh = new THREE.Mesh(geo, this.material);
    this.scene.add(this.mesh);

    const size = geo.boundingBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    this.grid = new THREE.GridHelper(maxDim * 2.4, 12, 0x3a414d, 0x262b33);
    this.scene.add(this.grid);

    this.size = size;
    this.frame();
    this.autoRotate = true;
    return true;
  }

  frame() {
    if (!this.size) return;
    // Abstand so wählen, dass die Bounding-Kugel sicher ins Bild passt
    const sphere = this.size.length() / 2 || 1;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.camera.aspect));
    this.target.set(0, this.size.y / 2, 0);
    this.radius = (sphere / Math.sin(fit / 2)) * 1.1;
    this.theta = Math.PI / 4;
    this.phi = Math.PI / 3;
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (this.autoRotate) this.theta += 0.003;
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
    this.renderer.render(this.scene, this.camera);
  }
}
