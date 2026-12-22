// Collision between the fracture fragments: the kinematic deformity formula
// in pose.js (fragmentParams) gives a *target* flexion/varus for the
// head-neck fragment (where the muscles and the reduction aids would pull it
// without anything in the way); this module corrects that target, by the
// smallest amount, so the fragment's own bone surface never passes through
// the shaft fragment's. Point sets are precomputed once per fracture model
// (one-time cost); the per-state solve below only evaluates the two existing
// fragment SDFs (femur.js: femurPart) at those points, a few times. Pure
// math, no THREE — same frame F as femur.js/fractures.js.
import { femurPart, femurBox } from './femur.js';
import { fracture } from './fractures.js';

// small 4x4 matrix helpers, independent of pose.js's M4 (kept decoupled:
// pose.js calls into this module, so this module must not import pose.js back)
const MM = {
  apply: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]],
  mul(a, b) {
    const r = new Array(16);
    for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) r[c * 4 + rr] = a[rr] * b[c * 4] + a[4 + rr] * b[c * 4 + 1] + a[8 + rr] * b[c * 4 + 2] + a[12 + rr] * b[c * 4 + 3];
    return r;
  },
  inv(m) {
    const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
    const t = [r[0] * m[12] + r[4] * m[13] + r[8] * m[14], r[1] * m[12] + r[5] * m[13] + r[9] * m[14], r[2] * m[12] + r[6] * m[13] + r[10] * m[14]];
    r[12] = -t[0]; r[13] = -t[1]; r[14] = -t[2];
    return r;
  },
};

const GAP = 0.7;   // same fracture-gap half-width as femur.js
const SLAB = 16;   // mm into each fragment from the cut that we watch for contact
const COARSE = 8, FINE = 3.2, TARGET_PTS = 70;

// grid-scan a fragment's own box for points that are (a) real bone of that
// fragment and (b) within SLAB mm of the cut face; two passes (coarse to find
// the z-range that matters, then fine within it) so this stays cheap even
// though the shaft's box spans the whole bone.
function scanBox(sdf, main, side, box, grid) {
  const pts = [];
  const [[x0, y0, z0], [x1, y1, z1]] = box;
  for (let z = z0; z <= z1; z += grid) {
    const m0 = main(x0, y0 + (y1 - y0) / 2, z);
    if (side > 0 ? (m0 < -SLAB - 10 || m0 > GAP + SLAB + 10) : true) { /* z-only prefilter is unreliable in x/y, keep going */ }
    for (let y = y0; y <= y1; y += grid) {
      for (let x = x0; x <= x1; x += grid) {
        const m = main(x, y, z);
        if (side > 0 ? (m < GAP || m > GAP + SLAB) : (m > -GAP || m < -GAP - SLAB)) continue;
        if (sdf(x, y, z) > 0.5) continue;
        pts.push([x, y, z]);
      }
    }
  }
  return pts;
}
function zRange(main, side, box) {
  const [[x0, y0, z0], [x1, y1, z1]] = box;
  let lo = null, hi = null;
  for (let z = z0; z <= z1; z += COARSE) {
    let hit = false;
    for (let y = y0; y <= y1; y += COARSE * 2) for (let x = x0; x <= x1; x += COARSE * 2) {
      const m = main(x, y, z);
      if (side > 0 ? (m >= GAP && m <= GAP + SLAB) : (m <= -GAP && m >= -GAP - SLAB)) { hit = true; break; }
    }
    if (hit) { if (lo === null) lo = z; hi = z; }
  }
  if (lo === null) return null;
  return [Math.max(z0, lo - COARSE), Math.min(z1, hi + COARSE)];
}
function fragPoints(fx, which, side) {
  const F = fracture(fx), sdf = femurPart(which, fx).o, box = femurBox(which, fx);
  const zr = zRange(F.main, side, box);
  if (!zr) return [];
  const b2 = [[box[0][0], box[0][1], zr[0]], [box[1][0], box[1][1], zr[1]]];
  let pts = scanBox(sdf, F.main, side, b2, FINE);
  if (pts.length > TARGET_PTS) {
    const stride = Math.ceil(pts.length / TARGET_PTS);
    pts = pts.filter((_, i) => i % stride === 0);
  }
  return pts;
}

// one-time per fracture: point clouds + cached SDFs
const cache = new Map();
export function fragContact(fx) {
  let c = cache.get(fx);
  if (c) return c;
  const shaftPts = fragPoints(fx, 'shaft', +1);
  const proxPts = fragPoints(fx, 'prox', -1);
  c = { shaftSDF: femurPart('shaft', fx).o, proxSDF: femurPart('prox', fx).o, shaftPts, proxPts };
  cache.set(fx, c);
  return c;
}

// deepest overlap (mm) of the two fragments for these two poses
export function penetrationAt(fx, shaftMatrix, proxMatrix) { return penetration(fragContact(fx), shaftMatrix, proxMatrix); }

function penetration(c, shaftMatrix, proxMatrix) {
  const s2p = MM.mul(MM.inv(proxMatrix), shaftMatrix);
  const p2s = MM.inv(s2p);
  let cost = 0, worst = 0;
  for (const p of c.shaftPts) {
    const q = MM.apply(s2p, p);
    const d = c.proxSDF(q[0], q[1], q[2]);
    if (d < 0) { cost += d * d; if (-d > worst) worst = -d; }
  }
  for (const p of c.proxPts) {
    const q = MM.apply(p2s, p);
    const d = c.shaftSDF(q[0], q[1], q[2]);
    if (d < 0) { cost += d * d; if (-d > worst) worst = -d; }
  }
  return { cost, worst };
}

const ITERS = 28, H = 0.4, MAX_STEP = 4;
// proxPoseFn(flex, abd) -> 4x4 world matrix of the head-neck fragment for that
// candidate deformity (pose.js builds this closure with its own F/g/proxPose).
// Returns the smallest-deviation {flex, abd} from (flex0, abd0) with no
// remaining fragment-surface overlap (or the best it could reach in the
// iteration budget); also the residual penetration in mm, for `checks.js`-style
// status display if ever wanted.
export function solveFragmentAngles(fx, shaftMatrix, proxPoseFn, flex0, abd0) {
  const c = fragContact(fx);
  if (!c.shaftPts.length && !c.proxPts.length) return { flex: flex0, abd: abd0, mm: 0 };
  let flex = flex0, abd = abd0;
  let last = penetration(c, shaftMatrix, proxPoseFn(flex, abd));
  if (last.cost === 0) return { flex, abd, mm: 0 };
  for (let it = 0; it < ITERS; it++) {
    const c0 = last.cost;
    if (c0 <= 1e-8) break;
    const cF = penetration(c, shaftMatrix, proxPoseFn(flex + H, abd)).cost;
    const cA = penetration(c, shaftMatrix, proxPoseFn(flex, abd + H)).cost;
    const gF = (cF - c0) / H, gA = (cA - c0) / H;
    const gmag = Math.hypot(gF, gA);
    if (gmag < 1e-9) break;
    // backtracking line search along the steepest-descent direction: start
    // from an estimate of the remaining penetration depth and halve it a few
    // times if that overshoots, instead of giving up on the first overshoot
    let step = Math.min(MAX_STEP, Math.sqrt(c0) * 0.9 + 0.05), next = null;
    for (let bt = 0; bt < 6; bt++) {
      const fF = flex - (step * gF) / gmag, fA = abd - (step * gA) / gmag;
      const cand = penetration(c, shaftMatrix, proxPoseFn(fF, fA));
      if (cand.cost < c0) { flex = fF; abd = fA; next = cand; break; }
      step *= 0.5;
    }
    if (!next) break; // even a tiny step along the gradient doesn't help: stuck
    last = next;
  }
  return { flex, abd, mm: last.worst };
}
