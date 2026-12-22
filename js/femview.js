// Enlarged 3D view of the femur alone: the fragments as they lie in the
// current reduction and the implants, each in its own colour. The bone can be
// made transparent to show what lies in the medullary canal. The view shares
// the geometry of the main scene and copies the matrices every frame, so it
// always shows the live state (wire path, cement cloud included).
// Frame: the table top, so a.p. is "from above" as on the monitor.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { M4 } from './pose.js';
import { NCCD_F, LAT_F } from './checks.js';
import { fracture } from './fractures.js';
import { AID_KEYS } from './aids.js';

export const FEM_PARTS = [
  ['nail', 'Nagel', 0x3d8bff],
  ['blade', 'Klinge', 0xf5a524],
  ['wire2', 'Klingendraht', 0xe55cf0],
  ['wire1', 'Eintrittsdraht', 0xff4d4d],
  ['cement', 'Zement', 0x8ff0ff],
  ['screw', 'Verriegelung', 0x3ccf7a],
];
const BONE = { prox: 0xeadbc0, lt: 0xc9b4ea, shaft: 0xdcd5c4 };
const AID_COL = 0x9aa6b2;
const CER_COL = 0xffd84d;
const AX_REF = new THREE.Vector3(-0.62, 0.26, 0.74).normalize();
const VIEWS = [['ap', 'a.p.'], ['ax', 'axial'], ['lat', 'lateral'], ['dors', 'dorsal'], ['whole', 'ganzer Femur']];

export class FemurView {
  constructor(app, rig, root) {
    this.app = app; this.rig = rig; this.root = root;
    this.slot = root.querySelector('.fem-slot');
    this.open = false; this.ready = false; this.framed = false;
    this.opacity = 0.35; this.canal = false;
    this.items = [];
    this.inv = new THREE.Matrix4();
    const s = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(30, 1, 5, 8000);
    this.camera.up.set(0, 0, -1); // cranial up, like the monitors; orbiting turns about the body axis
    s.add(this.camera);
    s.add(new THREE.HemisphereLight(0xf4f6ff, 0x3a3128, 1.0));
    const head = new THREE.DirectionalLight(0xffffff, 1.7); // headlight
    head.position.set(0.4, 0.7, 0);
    head.target.position.set(0, 0, -1);
    this.camera.add(head, head.target);
    this.controls = new OrbitControls(this.camera, this.slot);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 60, maxDistance: 2500 });
    this.tween = null;
    const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0, ...extra });
    this.boneMats = { prox: mat(BONE.prox), lt: mat(BONE.lt), shaft: mat(BONE.shaft) };
    this.canalMat = mat(0xb03a55, { transparent: true, opacity: 0.45, depthWrite: false });
    this.ui();
  }

  ui() {
    const q = (sel) => this.root.querySelector(sel);
    const op = q('.fem-opacity'), out = q('.fem-opacity-out');
    const setOp = (v) => { this.opacity = v; out.textContent = `${Math.round(v * 100)} %`; this.applyOpacity(); };
    op.value = this.opacity;
    op.addEventListener('input', () => setOp(parseFloat(op.value)));
    setOp(this.opacity);
    const cn = q('.fem-canal');
    cn.checked = this.canal;
    cn.addEventListener('change', () => { this.canal = cn.checked; });
    const views = q('.fem-views');
    for (const [k, t] of VIEWS) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = t;
      b.addEventListener('click', () => this.frame(k));
      views.append(b);
    }
    q('.fem-close').addEventListener('click', () => this.toggle(false));
    const lg = q('.fem-legend');
    const item = (col, t) => { const d = document.createElement('div'); d.innerHTML = `<i style="background:#${col.toString(16).padStart(6, '0')}"></i>${t}`; lg.append(d); return d; };
    for (const [, t, col] of FEM_PARTS) item(col, t);
    this.lgLT = item(BONE.lt, 'Trochanter-minor-Fragment');
    this.lgAid = item(AID_COL, 'Kugelspieß');
    this.lgCer = item(CER_COL, 'Zerklage');
    item(0xb03a55, 'Markraum');
  }
  // legend for the fracture model: lesser-trochanter fragment (31A2), pushers
  // (31A3, subtrochanteric), cerclage (subtrochanteric)
  setFracture(fx) {
    const F = fracture(fx);
    this.lgLT.hidden = !F.lt;
    this.lgAid.hidden = !F.aids;
    this.lgCer.hidden = !F.cerclage;
  }

  applyOpacity() {
    const a = this.opacity, glass = a < 0.98;
    for (const m of Object.values(this.boneMats)) { m.transparent = glass; m.opacity = a; m.depthWrite = !glass; m.needsUpdate = true; }
  }

  // shares geometry with the main scene: segments (outer surface), implant
  // parts, reduction aids and the cerclage. geo() gives the current geometry
  // (wire, cement, nail length, cerclage and the fragments of another fracture
  // model change it)
  build(seg, implant, aids, cerc) {
    const add = (src, geo, material, order = 0, canal = false) => {
      const m = new THREE.Mesh(geo() || new THREE.BufferGeometry(), material);
      m.matrixAutoUpdate = false;
      m.renderOrder = order;
      this.scene.add(m);
      this.items.push({ src, mesh: m, geo, canal });
      return m;
    };
    const metal = (col) => new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.3, emissive: col, emissiveIntensity: 0.22 });
    for (const [k, , col] of FEM_PARTS) { const g = implant[k]; add(g, () => g.children[0].geometry, metal(col)); }
    const aidMat = metal(AID_COL);
    for (const k of AID_KEYS) { const g = aids.items[k]; add(g, () => g.children[0].geometry, aidMat); }
    if (cerc) add(cerc.g, () => cerc.vis.geometry, metal(CER_COL));
    // medullary canal: shaft, and the proximal fragment where the fracture runs through the diaphysis
    const canalOf = (sg) => () => (sg.xk.c && sg.xk.c.visible ? sg.xk.c.geometry : null);
    add(seg.shaft.g, canalOf(seg.shaft), this.canalMat, 1, true);
    add(seg.prox.g, canalOf(seg.prox), this.canalMat, 1, true);
    for (const k of ['prox', 'lt', 'shaft']) add(seg[k].g, () => seg[k].visible.geometry, this.boneMats[k], 2);
    this.ready = true;
    this.applyOpacity();
  }

  toggle(on = !this.open) {
    this.open = on;
    this.root.hidden = !on;
    this.root.parentElement.classList.toggle('fem-open', on);
    const btn = document.getElementById('btnFemur');
    if (btn) btn.classList.toggle('act', on);
    if (on && !this.framed && this.app.local) { this.frame('ap', true); this.framed = true; }
  }

  // camera presets; directions from the current head-neck fragment like the X-ray views
  frame(kind, now = false) {
    const L = this.app.local;
    if (!L) return;
    const P = L.prox;
    let c = new THREE.Vector3(...M4.apply(P, [22, 2, 75])), dist = 460, dir;
    const dirOf = (a) => new THREE.Vector3(...M4.dir(P, a)).normalize();
    if (kind === 'ax') { dir = dirOf(LAT_F); if (dir.dot(AX_REF) < 0) dir.negate(); }
    else if (kind === 'lat') dir = new THREE.Vector3(1, 0.08, 0).normalize();
    else if (kind === 'dors') dir = new THREE.Vector3(0, -1, 0.02).normalize();
    else { dir = dirOf(NCCD_F); if (dir.y < 0) dir.negate(); }
    if (kind === 'whole') { c = new THREE.Vector3(...M4.apply(L.shaft, [8, 0, 190])); dist = 1150; }
    const p = c.clone().addScaledVector(dir, dist);
    if (now) { this.camera.position.copy(p); this.controls.target.copy(c); this.controls.update(); return; }
    this.tween = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: p, t1: c, t: 0 };
  }

  sync() {
    this.app.scene.updateMatrixWorld();
    this.inv.copy(this.rig.matrixWorld).invert();
    for (const it of this.items) {
      const { src, mesh } = it;
      const geo = src.visible && (!it.canal || this.canal) ? it.geo() : null;
      mesh.visible = !!geo;
      if (!geo) continue;
      if (mesh.geometry !== geo) mesh.geometry = geo;
      mesh.matrix.multiplyMatrices(this.inv, src.matrixWorld);
      mesh.matrixWorldNeedsUpdate = true;
    }
  }

  render(renderer, r, dt) {
    if (!this.ready) return;
    if (!this.framed && this.app.local) { this.frame('ap', true); this.framed = true; }
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / 0.6);
      const e = tw.t * tw.t * (3 - 2 * tw.t);
      this.camera.position.lerpVectors(tw.p0, tw.p1, e);
      this.controls.target.lerpVectors(tw.t0, tw.t1, e);
      if (tw.t >= 1) this.tween = null;
    }
    this.camera.aspect = r.w / r.h;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.sync();
    this.scene.environment = this.app.scene.environment;
    renderer.render(this.scene, this.camera);
  }
}
