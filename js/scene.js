// Operating room (reduced to the essentials), traction table and patient.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { DMU, TEX } from './drr.js';

// weight of the trabecular texture per surface kind (inner surface adds the
// cancellous volume, the medullary canal removes it, dense bands add more)
const TEXW = { o: 0, i: 1, c: -1, t: 0.6 };
import { M4, TABLE_Y, PELVIS_Y, skinWeight, holderPad } from './pose.js';

export function buildRoom(scene) {
  scene.background = new THREE.Color(0x1b2027);
  const hemi = new THREE.HemisphereLight(0xdfe8f5, 0x3a3f47, 0.9);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(900, 3200, -600);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -2200; sc.right = 2200; sc.top = 2200; sc.bottom = -2200; sc.near = 500; sc.far = 6000;
  key.shadow.bias = -0.0004;
  key.target.position.set(0, 0, 200);
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.6);
  fill.position.set(-2000, 1500, 2000);
  scene.add(fill);
  // OR lamp glow above the field (no lamp geometry: keep the room clean)
  const floor = new THREE.Mesh(new THREE.CircleGeometry(4200, 96), new THREE.MeshStandardMaterial({ color: 0x2b323b, roughness: 0.92 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(8000, 32, 0x48525e, 0x343c46);
  grid.position.y = 1;
  grid.material.transparent = true; grid.material.opacity = 0.35;
  scene.add(grid);
}

// rounded box that remembers its corner radius (used by the collision model)
const RB = (w, h, d, seg, r) => { const g = new RoundedBoxGeometry(w, h, d, seg, r); g.userData.round = Math.min(r, w / 2, h / 2, d / 2); return g; };

const tableMat = new THREE.MeshStandardMaterial({ color: 0x5b6573, roughness: 0.6, metalness: 0.2 });
const padMat = new THREE.MeshStandardMaterial({ color: 0x23282f, roughness: 0.85 });
const steelMat = new THREE.MeshStandardMaterial({ color: 0xaab4bf, roughness: 0.3, metalness: 0.8 });

// The table top with everything mounted on it moves with `rig` (height and
// longitudinal shift); base and column stay on the floor, the column follows
// the height.
export const COLUMN_H = 640;
export function buildTable(scene, rig) {
  const g = new THREE.Group(), base = new THREE.Group();
  const put = (grp, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; grp.add(m); return m; };
  const add = (geo, mat, x, y, z) => put(g, geo, mat, x, y, z);
  // column and base at the head end
  put(base, RB(560, 120, 900, 4, 40), tableMat, 0, 60, -900);
  const column = put(base, RB(300, COLUMN_H, 360, 4, 40), tableMat, 0, 120 + COLUMN_H / 2, -900);
  // torso board and narrow sacral support (radiolucent carbon in reality)
  add(RB(520, 50, 700, 4, 20), padMat, 0, TABLE_Y - 25, -620);
  add(RB(300, 50, 320, 4, 20), padMat, 0, TABLE_Y - 25, -110);
  add(RB(260, 60, 1100, 4, 20), tableMat, 0, TABLE_Y - 85, -560);
  // head rest
  add(RB(300, 40, 260, 4, 18), padMat, 0, TABLE_Y - 20, -820 + 0);
  // perineal post
  add(new THREE.CylinderGeometry(42, 42, 230, 32), padMat, 8, TABLE_Y + 70, 112);
  add(new THREE.CylinderGeometry(22, 22, 200, 16), steelMat, 8, TABLE_Y - 120, 112);
  // arm board for the right arm
  add(RB(640, 30, 170, 4, 12), padMat, -540, TABLE_Y - 15, -450);
  add(new THREE.CylinderGeometry(14, 14, 120, 12), steelMat, -300, TABLE_Y - 90, -450);
  rig.add(g);
  scene.add(base);
  return { top: g, base, column };
}

// traction unit (left) and well-leg holder (right); updated from the poses
export class Fixtures {
  constructor(parent) {
    this.g = new THREE.Group();
    parent.add(this.g);
    const box = (sx, sy, sz, mat, r = 6) => { const m = new THREE.Mesh(RB(sx, sy, sz, 3, r), mat); m.castShadow = m.receiveShadow = true; return m; };
    this.pivot = new THREE.Vector3(30, 640, 150);
    this.bar = box(70, 60, 1, tableMat, 0.4);
    this.post = box(46, 1, 46, steelMat, 0.4);
    this.crank = new THREE.Mesh(new THREE.TorusGeometry(70, 9, 8, 32), steelMat);
    this.g.add(this.bar, this.post, this.crank);
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x2f3d55, roughness: 0.75 });
    this.bootL = new THREE.Group(); this.bootR = new THREE.Group();
    for (const b of [this.bootL, this.bootR]) {
      const foot = box(130, 280, 125, bootMat, 30); foot.position.set(0, 55, 408);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(60, 62, 150, 24), bootMat);
      shaft.rotation.x = Math.PI / 2; shaft.position.set(0, -8, 340); shaft.castShadow = shaft.receiveShadow = true;
      b.add(foot, shaft);
      b.matrixAutoUpdate = false;
      this.g.add(b);
    }
    this.holder = box(170, 40, 260, padMat, 12);
    this.holderPole = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 1, 12), steelMat);
    this.g.add(this.holder, this.holderPole);
    for (const m of [this.crank, this.holderPole]) m.castShadow = m.receiveShadow = true;
  }

  // floorY: height of the floor in the frame of the table rig
  update(poses, floorY = 0) {
    const m4 = new THREE.Matrix4();
    this.bootL.matrix.fromArray(poses.tibia); this.bootL.matrixWorldNeedsUpdate = true;
    this.bootR.matrix.fromArray(poses.rt); this.bootR.matrixWorldNeedsUpdate = true;
    // traction bar from the pivot below the post to the point below the boot
    const ankle = new THREE.Vector3(...M4.apply(poses.tibia, [0, 0, 430]));
    const end = new THREE.Vector3(ankle.x, this.pivot.y, ankle.z + 40);
    const d = end.clone().sub(this.pivot);
    const len = d.length();
    this.bar.scale.set(1, 1, len);
    this.bar.position.copy(this.pivot).addScaledVector(d, 0.5);
    this.bar.rotation.set(0, Math.atan2(d.x, d.z), 0);
    const ph = ankle.y - 60 - this.pivot.y;
    this.post.scale.set(1, Math.max(ph, 1), 1);
    this.post.position.set(end.x, this.pivot.y + ph / 2, end.z);
    this.crank.position.set(end.x, this.pivot.y, end.z + 60);
    this.crank.rotation.set(0, Math.atan2(d.x, d.z), 0);
    // well-leg holder: padded trough carrying the right calf from below
    const pad = holderPad(poses.rt);
    m4.makeBasis(new THREE.Vector3(...pad.x), new THREE.Vector3(...pad.y), new THREE.Vector3(...pad.z));
    this.holder.position.set(...pad.c);
    this.holder.quaternion.setFromRotationMatrix(m4);
    const ph2 = Math.max(pad.c[1] - 20 - floorY, 1);
    this.holderPole.scale.y = ph2;
    this.holderPole.position.set(pad.c[0], floorY + ph2 / 2, pad.c[2]);
  }
}

export const boneMat = new THREE.MeshStandardMaterial({ color: 0xe9dfc8, roughness: 0.58, metalness: 0.0 });
export const ltMat = new THREE.MeshStandardMaterial({ color: 0xf0cfa0, roughness: 0.58 });
export const implantMat = new THREE.MeshStandardMaterial({ color: 0xa7c3b4, roughness: 0.28, metalness: 0.85 });
export const wireMat = new THREE.MeshStandardMaterial({ color: 0xd5dbe2, roughness: 0.25, metalness: 0.9 });
export const cementMat = new THREE.MeshStandardMaterial({ color: 0xe9f1f7, roughness: 0.8, metalness: 0.0 });
export const skinMat = new THREE.MeshStandardMaterial({ color: 0xc9a48d, roughness: 0.72, transparent: false, opacity: 1 });

// a rigid body: visible mesh (outer surface) + X-ray twins (outer/inner/canal)
export class Segment {
  constructor(parent, drr, geos, mat, { mirror = false } = {}) {
    this.drr = drr;
    this.g = new THREE.Group();
    this.g.matrixAutoUpdate = false;
    parent.add(this.g);
    this.visible = new THREE.Mesh(geos.o || new THREE.BufferGeometry(), mat);
    this.visible.castShadow = this.visible.receiveShadow = true;
    this.g.add(this.visible);
    this.xray = [];
    this.xk = {}; // X-ray mesh per surface kind
    this.setGeometries(geos);
    this.mirror = mirror;
  }
  // (other) meshes, e.g. the fragments of another fracture model; a fragment
  // without outer surface is hidden, a surface kind without mesh drops out
  setGeometries(geos) {
    this.g.visible = !!geos.o;
    if (geos.o) this.visible.geometry = geos.o;
    for (const k of ['o', 'i', 'c', 't']) {
      const geo = geos[k];
      let m = this.xk[k];
      if (geo) {
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        if (m) { m.geometry = geo; m.visible = true; } else {
          m = this.xk[k] = this.drr.make(geo, DMU[k], TEXW[k] * TEX);
          this.g.add(m);
          this.xray.push(m);
        }
      } else if (m) m.visible = false;
    }
  }
  set(m16) { this.g.matrix.fromArray(m16); this.g.matrixWorldNeedsUpdate = true; }
}

// CPU-skinned skin: the left thigh follows the shaft fragment
export class Skin {
  constructor(parent, drr, geo) {
    this.geo = geo;
    this.ref = geo.attributes.position.array.slice();
    this.refN = geo.attributes.normal.array.slice();
    const n = this.ref.length / 3;
    this.w = new Float32Array(n);
    this.active = [];
    for (let i = 0; i < n; i++) {
      const w = skinWeight(this.ref[i * 3], this.ref[i * 3 + 1], this.ref[i * 3 + 2]);
      this.w[i] = w;
      if (w > 0) this.active.push(i);
    }
    this.mesh = new THREE.Mesh(geo, skinMat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.xray = drr.make(geo, DMU.skin);
    parent.add(this.mesh, this.xray);
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.15;
  }
  update(D) {
    const p = this.geo.attributes.position.array, nn = this.geo.attributes.normal.array, r = this.ref, rn = this.refN;
    for (const i of this.active) {
      const w = this.w[i], k = i * 3;
      const x = r[k], y = r[k + 1], z = r[k + 2];
      const tx = D[0] * x + D[4] * y + D[8] * z + D[12], ty = D[1] * x + D[5] * y + D[9] * z + D[13], tz = D[2] * x + D[6] * y + D[10] * z + D[14];
      p[k] = x + (tx - x) * w; p[k + 1] = y + (ty - y) * w; p[k + 2] = z + (tz - z) * w;
      const a = rn[k], b = rn[k + 1], c = rn[k + 2];
      const nx = a + (D[0] * a + D[4] * b + D[8] * c - a) * w, ny = b + (D[1] * a + D[5] * b + D[9] * c - b) * w, nz = c + (D[2] * a + D[6] * b + D[10] * c - c) * w;
      const l = Math.hypot(nx, ny, nz) || 1;
      nn[k] = nx / l; nn[k + 1] = ny / l; nn[k + 2] = nz / l;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
  }
  setMode(mode) {
    this.mesh.visible = mode !== 'off';
    this.mesh.castShadow = mode === 'on'; // the transparent skin lets light (and the laser) through
    skinMat.transparent = mode === 'glass';
    skinMat.opacity = mode === 'glass' ? 0.28 : 1;
    skinMat.depthWrite = mode !== 'glass';
    skinMat.needsUpdate = true;
  }
}

export function geometryFrom(msg) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(msg.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(msg.normals, 3));
  g.setIndex(new THREE.BufferAttribute(msg.indices, 1));
  g.computeBoundingSphere();
  return g;
}

// pointed guide wire Ø 3.2 mm (closed surface of revolution along +z)
export function wireGeometry(len, r = 1.6) {
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(r, 4), new THREE.Vector2(r, len), new THREE.Vector2(0, len)];
  const g = new THREE.LatheGeometry(pts, 16);
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// bent guide wire: closed tube along a polyline (first point = blunt end,
// last point = pointed tip), outward winding as the X-ray renderer needs
export function tubeGeometry(points, r = 1.6, seg = 10) {
  const P = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const n = P.length;
  const tipLen = Math.min(4, P[n - 1].distanceTo(P[n - 2]) * 0.9);
  const tipDir = P[n - 1].clone().sub(P[n - 2]).normalize();
  const apex = P[n - 1].clone();
  P[n - 1] = apex.clone().addScaledVector(tipDir, -tipLen);
  const T = P.map((p, i) => (i === 0 ? P[1].clone().sub(P[0]) : i === n - 1 ? P[n - 1].clone().sub(P[n - 2]) : P[i + 1].clone().sub(P[i - 1])).normalize());
  let N = new THREE.Vector3(0, 1, 0);
  if (Math.abs(N.dot(T[0])) > 0.9) N.set(1, 0, 0);
  N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
  const pos = [], nor = [], idx = [];
  const ring = [];
  for (let i = 0; i < n; i++) {
    if (i) N.sub(T[i].clone().multiplyScalar(N.dot(T[i]))).normalize();
    const B = new THREE.Vector3().crossVectors(T[i], N);
    const start = pos.length / 3;
    ring.push(start);
    for (let k = 0; k < seg; k++) {
      const a = (2 * Math.PI * k) / seg, c = Math.cos(a), s = Math.sin(a);
      const d = N.clone().multiplyScalar(c).addScaledVector(B, s);
      pos.push(P[i].x + r * d.x, P[i].y + r * d.y, P[i].z + r * d.z);
      nor.push(d.x, d.y, d.z);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < seg; k++) {
      const a = ring[i] + k, b = ring[i] + ((k + 1) % seg), c = ring[i + 1] + ((k + 1) % seg), d = ring[i + 1] + k;
      idx.push(a, b, c, a, c, d);
    }
  }
  // blunt end
  const c0 = pos.length / 3;
  pos.push(P[0].x, P[0].y, P[0].z); nor.push(-T[0].x, -T[0].y, -T[0].z);
  const e0 = pos.length / 3;
  for (let k = 0; k < seg; k++) { const j = (ring[0] + k) * 3; pos.push(pos[j], pos[j + 1], pos[j + 2]); nor.push(-T[0].x, -T[0].y, -T[0].z); }
  for (let k = 0; k < seg; k++) idx.push(c0, e0 + ((k + 1) % seg), e0 + k);
  // pointed tip
  const a0 = pos.length / 3;
  pos.push(apex.x, apex.y, apex.z); nor.push(tipDir.x, tipDir.y, tipDir.z);
  for (let k = 0; k < seg; k++) idx.push(ring[n - 1] + k, ring[n - 1] + ((k + 1) % seg), a0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export const PELVIS_LEFT = M4.T(0, PELVIS_Y, 0);
export const PELVIS_RIGHT = M4.mul(M4.S(-1, 1, 1), M4.T(0, PELVIS_Y, 0));
