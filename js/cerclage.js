// Cerclage around both fragments of the subtrochanteric fracture: a steel
// cable (Ø 1.7 mm) passed around the femur with a cerclage passer through a
// small lateral incision, then tightened and secured with a crimp sleeve.
// It runs in a plane perpendicular to the shaft at an adjustable level and
// hugs the bone: the loop is the convex hull of both fragments' cross-sections
// in that plane (a tight cable spans the gaps between them), up to 8 mm loose
// before it is tightened. While it is being passed, the passer (Ø 4 mm) is
// shown instead, from the lateral side around the back of the femur.
// It lives in the frame of the shaft fragment and is steel, so it shows in
// the X-ray image. What it does to the fragments: pose.js (fragmentParams).
import * as THREE from 'three';
import { DMU } from './drr.js';
import { wireMat } from './scene.js';
import { femurPart, shaftAxis } from './femur.js';
import { fracture } from './fractures.js';
import { M4 } from './pose.js';
import { v3 } from './sdf.js';

export const CABLE_R = 0.85, PASSER_R = 2.0, SLACK = 8;
const RAYS = 48, LOOP_N = 96, SEG = 10;
const CLASP = { r: 2.3, len: 9 };

// convex hull of 2D points (monotone chain), counter-clockwise
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}
// distance from the origin to a convex polygon around it, along angle a
function polarRadius(poly, a) {
  const dx = Math.cos(a), dy = Math.sin(a);
  let best = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (p[0] * ey - p[1] * ex) / den, s = (p[0] * dy - p[1] * dx) / den;
    if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.max(best, t);
  }
  return best;
}

// closed tube along a closed planar polyline (plane normal n), outward winding
// as the X-ray renderer needs; open: the ends get no ring between them
function loopGeometry(P, n, r, seg = SEG, open = false) {
  const N = P.length, pos = [], nor = [], idx = [];
  for (let i = 0; i < N; i++) {
    const a0 = open && i === 0 ? 0 : (i - 1 + N) % N, a1 = open && i === N - 1 ? N - 1 : (i + 1) % N;
    const T = v3.norm(v3.sub(P[a1], P[a0]));
    const Nn = v3.norm(v3.cross(n, T)), B = v3.cross(T, Nn);
    for (let k = 0; k < seg; k++) {
      const a = (2 * Math.PI * k) / seg, c = Math.cos(a), s = Math.sin(a);
      const d = [Nn[0] * c + B[0] * s, Nn[1] * c + B[1] * s, Nn[2] * c + B[2] * s];
      pos.push(P[i][0] + r * d[0], P[i][1] + r * d[1], P[i][2] + r * d[2]);
      nor.push(d[0], d[1], d[2]);
    }
  }
  for (let i = 0; i < N; i++) {
    const i1 = (i + 1) % N;
    for (let k = 0; k < seg; k++) {
      const k1 = (k + 1) % seg;
      const a = i * seg + k, b = i * seg + k1, c = i1 * seg + k1, d = i1 * seg + k;
      idx.push(a, b, c, a, c, d);
    }
  }
  return { pos, nor, idx };
}
// open tube with a blunt start and a rounded-off tip (the passer)
function arcGeometry(P, n, r, seg = SEG) {
  const t = loopGeometry(P, n, r, seg, true), N = P.length;
  // drop the closing ring segment, cap both ends
  t.idx.length = (N - 1) * seg * 6;
  const cap = (i, dir) => {
    const c = t.pos.length / 3, q = v3.add(P[i], v3.mul(dir, r * 0.8));
    t.pos.push(q[0], q[1], q[2]); t.nor.push(dir[0], dir[1], dir[2]);
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k, b = i * seg + ((k + 1) % seg);
      if (i === 0) t.idx.push(c, b, a); else t.idx.push(a, b, c);
    }
  };
  cap(0, v3.norm(v3.sub(P[0], P[1])));
  cap(N - 1, v3.norm(v3.sub(P[N - 1], P[N - 2])));
  return t;
}
function toGeometry(parts) {
  const pos = [], nor = [], idx = [];
  for (const p of parts) {
    const off = pos.length / 3;
    pos.push(...p.pos); nor.push(...p.nor);
    for (const k of p.idx) idx.push(k + off);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
// crimp sleeve on the lateral side, along the cable
function claspPart(c, ax, side, up) {
  const cyl = new THREE.CylinderGeometry(CLASP.r, CLASP.r, CLASP.len, 12, 1, false);
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...side), new THREE.Vector3(...ax), new THREE.Vector3(...up)).setPosition(c[0], c[1], c[2]);
  cyl.applyMatrix4(m);
  return { pos: Array.from(cyl.attributes.position.array), nor: Array.from(cyl.attributes.normal.array), idx: Array.from(cyl.index.array) };
}

export class Cerclage {
  constructor(parent, drr) {
    this.empty = new THREE.TetrahedronGeometry(0.1);
    this.g = new THREE.Group();
    this.g.matrixAutoUpdate = false;
    this.vis = new THREE.Mesh(this.empty, wireMat);
    this.vis.castShadow = this.vis.receiveShadow = true;
    this.xray = drr.make(this.empty, DMU.steel);
    this.g.add(this.vis, this.xray);
    this.g.visible = false;
    parent.add(this.g);
    this.C = null; this.sdf = null; this.key = '';
  }

  setFracture(fx) {
    this.C = fracture(fx).cerclage || null;
    this.sdf = this.C ? { shaft: femurPart('shaft', fx).o, prox: femurPart('prox', fx).o } : null;
    this.key = '';
    this.g.visible = false;
  }

  // cer = { z, pass, tension }; s2p: shaft frame -> head-neck frame
  update(cer, s2p) {
    const on = !!(this.C && cer && cer.pass > 0.001);
    this.g.visible = on;
    if (!on) return;
    const key = [cer.z, cer.pass, cer.tension, ...s2p].map((v) => (+v).toFixed(3)).join(',');
    if (key === this.key) return;
    this.key = key;
    const geo = this.build(cer, s2p), old = this.vis.geometry;
    this.vis.geometry = geo; this.xray.geometry = geo;
    if (old !== this.empty) old.dispose();
  }

  // plane of the loop: perpendicular to the shaft at the chosen level
  frame(dz) {
    const z = this.C.z + dz, c = shaftAxis(z);
    const t = v3.norm(v3.sub(shaftAxis(z + 1), shaftAxis(z - 1)));
    const e1 = v3.norm(v3.sub([1, 0, 0], v3.mul(t, t[0]))); // lateral
    const e2 = v3.cross(t, e1);                              // anterior
    return { c, c0: c, t, e1, e2 };
  }

  // outer contour of both fragments in that plane (2D, mm from the shaft
  // axis): rays from the axis of each fragment (they may lie far apart while
  // the fracture is displaced), from outside inwards to the first bone surface
  section(F, s2p) {
    const fS = this.sdf.shaft, fP = this.sdf.prox;
    const dist = (q) => { const p = M4.apply(s2p, q); return Math.min(fS(q[0], q[1], q[2]), fP(p[0], p[1], p[2])); };
    const in2 = (q) => { const d = v3.sub(q, F.c); return [v3.dot(d, F.e1), v3.dot(d, F.e2)]; };
    const pa = M4.apply(M4.inv(s2p), F.c0);       // axis of the head-neck fragment at that level
    const centres = [[0, 0], in2(pa)];
    const at = (o, a, r) => v3.add(F.c, v3.add(v3.mul(F.e1, o[0] + r * Math.cos(a)), v3.mul(F.e2, o[1] + r * Math.sin(a))));
    const pts = [];
    for (const o of centres) {
      for (let i = 0; i < RAYS; i++) {
        const a = (2 * Math.PI * i) / RAYS;
        let r = 60, hit = false;
        for (let k = 0; k < 80 && r > 0; k++) {          // sphere tracing
          const d = dist(at(o, a, r));
          if (d < 0) { hit = true; break; }
          r -= Math.max(0.4, d * 0.9);
        }
        if (!hit) continue;
        let lo = r, hi = r + 1;
        while (dist(at(o, a, hi)) < 0 && hi < 60) { lo = hi; hi += 1; }
        for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (dist(at(o, a, m)) < 0) lo = m; else hi = m; }
        pts.push([o[0] + lo * Math.cos(a), o[1] + lo * Math.sin(a)]);
      }
    }
    return pts.length >= 3 ? pts : [[15, 0], [0, 15], [-15, 0], [0, -15]];
  }

  build(cer, s2p) {
    const F = this.frame(cer.z || 0);
    const sec = this.section(F, s2p);
    const passing = cer.pass < 0.999;
    const r0 = passing ? PASSER_R + 1 : CABLE_R + 0.2 + SLACK * (1 - cer.tension);
    // offset contour: hull of the section grown by r0 (Minkowski sum with a circle)
    const grown = [];
    for (const p of hull(sec)) for (let k = 0; k < 12; k++) { const a = (2 * Math.PI * k) / 12; grown.push([p[0] + r0 * Math.cos(a), p[1] + r0 * Math.sin(a)]); }
    // polar about the middle of the contour (always inside it), angle 0 = lateral
    let poly = hull(grown);
    const m = poly.reduce((s, p) => [s[0] + p[0] / poly.length, s[1] + p[1] / poly.length], [0, 0]);
    poly = poly.map((p) => [p[0] - m[0], p[1] - m[1]]);
    const O = v3.add(F.c, v3.add(v3.mul(F.e1, m[0]), v3.mul(F.e2, m[1])));
    const P3 = (a) => { const r = polarRadius(poly, a); return v3.add(O, v3.add(v3.mul(F.e1, r * Math.cos(a)), v3.mul(F.e2, r * Math.sin(a)))); };
    if (passing) {
      // passer: from lateral around the back of the femur (towards medial)
      const n = Math.max(2, Math.ceil(LOOP_N * cer.pass));
      const P = [];
      for (let i = 0; i <= n; i++) P.push(P3((-2 * Math.PI * cer.pass * i) / n));
      return toGeometry([arcGeometry(P, F.t, PASSER_R)]);
    }
    const P = [];
    for (let i = 0; i < LOOP_N; i++) P.push(P3((-2 * Math.PI * i) / LOOP_N));
    const lat = P3(0), out = F.e1;
    const clasp = claspPart(v3.add(lat, v3.mul(out, CLASP.r - CABLE_R)), F.e2, out, F.t);
    return toGeometry([loopGeometry(P, F.t, CABLE_R), clasp]);
  }
}
