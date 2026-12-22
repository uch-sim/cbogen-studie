// Collision model: the C-arm may not pass through the patient, the table or
// the traction and leg-holder hardware.
// Obstacles are point clouds: the vertices of the (deformed) skin mesh and
// points sampled every 15 mm on the hardware surfaces. The moving C-arm parts
// are simple solids (rounded boxes, cylinders, the arc as a torus segment) with
// exact signed distances in their own frames. A uniform grid finds the points
// near each part, so one clearance query takes about a millisecond.
import * as THREE from 'three';

const CELL = 60;          // grid cell (mm)
const STEP = 15;          // spacing of the hardware samples (mm)
export const MARGIN = 3;  // smallest allowed gap (mm)
export const SOURCES = ['Patient', 'OP-Tisch', 'Extension / Beinhalter'];

// ---------------- surface samples (local frame, already scaled) ----------------
function sampleBox(hx, hy, hz, r, out) {
  const H = [hx, hy, hz];
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3;
    const nb = Math.max(1, Math.ceil((2 * H[b]) / STEP)), nc = Math.max(1, Math.ceil((2 * H[c]) / STEP));
    for (const sg of [-1, 1]) {
      for (let i = 0; i <= nb; i++) {
        for (let j = 0; j <= nc; j++) {
          const p = [0, 0, 0];
          p[a] = sg * H[a];
          p[b] = -H[b] + (2 * H[b] * i) / nb;
          p[c] = -H[c] + (2 * H[c] * j) / nc;
          if (r > 0) { // onto the rounded corners
            const q = p.map((v, k) => Math.max(-(H[k] - r), Math.min(H[k] - r, v)));
            const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2], l = Math.hypot(dx, dy, dz) || 1;
            p[0] = q[0] + (r * dx) / l; p[1] = q[1] + (r * dy) / l; p[2] = q[2] + (r * dz) / l;
          }
          out.push(p[0], p[1], p[2]);
        }
      }
    }
  }
}
function ring(r, y, out) {
  const n = Math.max(6, Math.ceil((2 * Math.PI * r) / STEP));
  for (let k = 0; k < n; k++) { const a = (2 * Math.PI * k) / n; out.push(r * Math.cos(a), y, r * Math.sin(a)); }
}
function sampleCyl(rt, rb, h, out) { // axis along y, centred
  const ny = Math.max(1, Math.ceil(h / STEP));
  for (let i = 0; i <= ny; i++) ring(rb + ((rt - rb) * i) / ny, -h / 2 + (h * i) / ny, out);
  for (const [y, R] of [[-h / 2, rb], [h / 2, rt]]) {
    const n = Math.ceil(R / STEP);
    out.push(0, y, 0);
    for (let j = 1; j < n; j++) ring((R * j) / n, y, out);
  }
}
function sampleTorus(R, r, arc, out) { // in the xy-plane
  const nu = Math.max(6, Math.ceil((arc * R) / STEP)), nv = Math.max(6, Math.ceil((2 * Math.PI * r) / STEP));
  for (let i = 0; i <= nu; i++) {
    const u = (arc * i) / nu;
    for (let j = 0; j < nv; j++) {
      const v = (2 * Math.PI * j) / nv, w = R + r * Math.cos(v);
      out.push(w * Math.cos(u), w * Math.sin(u), r * Math.sin(v));
    }
  }
}
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1);
// rel: optional matrix applied before (e.g. world -> table rig)
const _w = new THREE.Matrix4();
function meshSamples(mesh, rel = null) {
  const g = mesh.geometry, P = g.parameters || {}, out = [];
  mesh.updateWorldMatrix(true, false);
  _w.copy(mesh.matrixWorld);
  if (rel) _w.premultiply(rel);
  _w.decompose(_p, _q, _s);
  if (g.type === 'CylinderGeometry') sampleCyl(P.radiusTop * _s.x, P.radiusBottom * _s.x, P.height * _s.y, out);
  else if (g.type === 'TorusGeometry') sampleTorus(P.radius * _s.x, P.tube * _s.x, P.arc, out);
  else {
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox;
    sampleBox(((b.max.x - b.min.x) * _s.x) / 2, ((b.max.y - b.min.y) * _s.y) / 2, ((b.max.z - b.min.z) * _s.z) / 2, g.userData.round || 0, out);
  }
  _m.compose(_p, _q, _one);
  for (let i = 0; i < out.length; i += 3) {
    _v.set(out[i], out[i + 1], out[i + 2]).applyMatrix4(_m);
    out[i] = _v.x; out[i + 1] = _v.y; out[i + 2] = _v.z;
  }
  return out;
}
const meshesOf = (root) => { const a = []; root.traverse((o) => { if (o.isMesh) a.push(o); }); return a; };

// ---------------- signed distances of the C-arm solids (local frame) ----------------
function sdBox(s, x, y, z) {
  const qx = Math.abs(x - s.c[0]) - (s.h[0] - s.r), qy = Math.abs(y - s.c[1]) - (s.h[1] - s.r), qz = Math.abs(z - s.c[2]) - (s.h[2] - s.r);
  const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, oz = qz > 0 ? qz : 0;
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - s.r;
}
function sdCyl(s, x, y, z) { // axis along y
  const dr = Math.hypot(x - s.c[0], z - s.c[2]) - s.r, dy = Math.abs(y - s.c[1]) - s.hh;
  const a = dr > 0 ? dr : 0, b = dy > 0 ? dy : 0;
  return Math.sqrt(a * a + b * b) + Math.min(Math.max(dr, dy), 0);
}
const TAU = Math.PI * 2;
function sdArc(s, x, y, z) { // torus segment in the xy-plane, elliptic tube section
  let a = Math.atan2(y, x) - s.a0;
  a -= TAU * Math.floor(a / TAU);
  if (a <= s.span) {
    const k = Math.hypot((Math.hypot(x, y) - s.R) / s.r, z / s.rz);
    return (k - 1) * s.rz; // exact on the minor axis, conservative elsewhere
  }
  let best = 1e9;
  for (const e of [s.a0, s.a0 + s.span]) best = Math.min(best, Math.hypot(x - s.R * Math.cos(e), y - s.R * Math.sin(e), z));
  return best - s.r;
}
const SD = { box: sdBox, cyl: sdCyl, arc: sdArc };
// bounding spheres [cx, cy, cz, r] of a solid (local frame)
function bounds(s) {
  if (s.kind === 'box') return [[...s.c, Math.hypot(...s.h)]];
  if (s.kind === 'cyl') return [[...s.c, Math.hypot(s.r, s.hh)]];
  const n = 10, out = [], half = s.R * Math.sin(s.span / (2 * n));
  for (let i = 0; i < n; i++) {
    const a = s.a0 + (s.span * (i + 0.5)) / n;
    out.push([s.R * Math.cos(a), s.R * Math.sin(a), 0, half + s.r]);
  }
  return out;
}

// uniform grid over point sets: chunks = [[Float32Array|Array xyz, source id], ...]
function buildGrid(chunks) {
  let n = 0;
  for (const [a] of chunks) n += a.length / 3;
  const P = new Float32Array(n * 3), S = new Uint8Array(n);
  let k = 0;
  for (const [a, src] of chunks) {
    for (let i = 0; i < a.length; i += 3, k++) { P[k * 3] = a[i]; P[k * 3 + 1] = a[i + 1]; P[k * 3 + 2] = a[i + 2]; S[k] = src; }
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = P[i * 3 + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }
  if (!n) { lo.fill(0); hi.fill(0); }
  const dims = lo.map((l, c) => Math.max(1, Math.ceil((hi[c] - l) / CELL) + 1));
  const cellOf = (i) => {
    const ix = Math.floor((P[i * 3] - lo[0]) / CELL), iy = Math.floor((P[i * 3 + 1] - lo[1]) / CELL), iz = Math.floor((P[i * 3 + 2] - lo[2]) / CELL);
    return (iz * dims[1] + iy) * dims[0] + ix;
  };
  const nc = dims[0] * dims[1] * dims[2];
  const start = new Int32Array(nc + 1), cell = new Int32Array(n);
  for (let i = 0; i < n; i++) { cell[i] = cellOf(i); start[cell[i] + 1]++; }
  for (let c = 0; c < nc; c++) start[c + 1] += start[c];
  const fill = start.slice(0, nc), order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[fill[cell[i]]++] = i;
  const SP = new Float32Array(n * 3), SS = new Uint8Array(n);
  for (let j = 0; j < n; j++) { const i = order[j]; SP[j * 3] = P[i * 3]; SP[j * 3 + 1] = P[i * 3 + 1]; SP[j * 3 + 2] = P[i * 3 + 2]; SS[j] = S[i]; }
  return { lo, dims, start, P: SP, S: SS };
}

// smallest gap between the solids and the points of one grid; pre maps world -> grid frame
const _e = new THREE.Matrix4();
function query(grid, solids, pre, best) {
  const { lo, dims, start, P, S } = grid;
  for (const s of solids) {
    _e.copy(s.frame.matrixWorld);
    if (pre) _e.premultiply(pre);
    const e = _e.elements, f = SD[s.kind];
    for (const [cx, cy, cz, br] of bounds(s)) {
      const R = br + MARGIN + 2, R2 = R * R;
      const wx = e[0] * cx + e[4] * cy + e[8] * cz + e[12], wy = e[1] * cx + e[5] * cy + e[9] * cz + e[13], wz = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
      const i0 = Math.max(0, Math.floor((wx - R - lo[0]) / CELL)), i1 = Math.min(dims[0] - 1, Math.floor((wx + R - lo[0]) / CELL));
      const j0 = Math.max(0, Math.floor((wy - R - lo[1]) / CELL)), j1 = Math.min(dims[1] - 1, Math.floor((wy + R - lo[1]) / CELL));
      const k0 = Math.max(0, Math.floor((wz - R - lo[2]) / CELL)), k1 = Math.min(dims[2] - 1, Math.floor((wz + R - lo[2]) / CELL));
      if (i0 > i1 || j0 > j1 || k0 > k1) continue;
      for (let k = k0; k <= k1; k++) {
        for (let j = j0; j <= j1; j++) {
          const row = (k * dims[1] + j) * dims[0];
          for (let c = start[row + i0], c1 = start[row + i1 + 1]; c < c1; c++) {
            const px = P[c * 3], py = P[c * 3 + 1], pz = P[c * 3 + 2];
            const qx = px - wx, qy = py - wy, qz = pz - wz;
            if (qx * qx + qy * qy + qz * qz > R2) continue;
            const dx = px - e[12], dy = py - e[13], dz = pz - e[14];
            const d = f(s, e[0] * dx + e[1] * dy + e[2] * dz, e[4] * dx + e[5] * dy + e[6] * dz, e[8] * dx + e[9] * dy + e[10] * dz);
            if (d < best.d) { best.d = d; best.part = s.name; best.src = S[c]; }
          }
        }
      }
    }
  }
}

// The table top, the patient and the fixtures ride on the table rig: their
// points are kept in rig coordinates, so moving the table needs no rebuild.
// Base and column stay on the floor (second grid, world coordinates).
const _inv = new THREE.Matrix4();
export class Collision {
  constructor({ rig, skin, top, fixtures, base }) {
    this.rig = rig;
    this.skinGeo = skin.geometry;
    this.fixtures = fixtures;
    this.base = base;
    rig.updateMatrixWorld(true);
    const toRig = _inv.copy(rig.matrixWorld).invert();
    const st = [];
    for (const m of meshesOf(top)) st.push(...meshSamples(m, toRig));
    this.topPts = new Float32Array(st);
    this.dirty = true;      // skin or fixtures moved
    this.dirtyBase = true;  // table column changed its height
  }

  rebuild() {
    this.dirty = false;
    this.rig.updateMatrixWorld(true);
    const toRig = new THREE.Matrix4().copy(this.rig.matrixWorld).invert();
    const fx = [];
    for (const m of meshesOf(this.fixtures)) fx.push(...meshSamples(m, toRig));
    this.gridA = buildGrid([[this.skinGeo.attributes.position.array, 0], [this.topPts, 1], [fx, 2]]);
  }
  rebuildBase() {
    this.dirtyBase = false;
    const sb = [];
    for (const m of meshesOf(this.base)) sb.push(...meshSamples(m));
    this.gridB = buildGrid([[sb, 1]]);
  }

  // smallest signed gap between the C-arm solids and the obstacles; rigMatrix:
  // test a table position other than the current one
  clearance(solids, rigMatrix = null) {
    if (this.dirty) this.rebuild();
    if (this.dirtyBase) this.rebuildBase();
    _inv.copy(rigMatrix || this.rig.matrixWorld).invert();
    const best = { d: Infinity, part: null, src: -1 };
    query(this.gridA, solids, _inv, best);
    query(this.gridB, solids, null, best);
    return { d: best.d, part: best.part, obstacle: best.src >= 0 ? SOURCES[best.src] : null };
  }
}
