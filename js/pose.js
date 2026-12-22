// Patient positioning and fracture kinematics. Pure math (no Three.js) so the
// mesh workers can use the same reference poses as the renderer.
// World: mm, +y up, floor y = 0, +x = patient's left, +z = caudal.
// Matrices are column-major arrays of 16 numbers (same layout as THREE.Matrix4).
import { KNEE_F, shaftAxis } from './femur.js';
import { HIP_C } from './pelvis.js';
import { fracture, DEFAULT_FX } from './fractures.js';
import { solveFragmentAngles } from './fragphys.js';

const D = Math.PI / 180;
export const M4 = {
  I: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  T: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  S: (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  Rx(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
  Ry(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
  Rz(a) { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
  mul(...ms) {
    let a = ms[0];
    for (let i = 1; i < ms.length; i++) {
      const b = ms[i], r = new Array(16);
      for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) {
        r[c * 4 + rr] = a[rr] * b[c * 4] + a[4 + rr] * b[c * 4 + 1] + a[8 + rr] * b[c * 4 + 2] + a[12 + rr] * b[c * 4 + 3];
      }
      a = r;
    }
    return a;
  },
  apply: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]],
  dir: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]],
  // inverse of a transform whose 3x3 part is orthogonal (rotations, mirrors)
  inv(m) {
    const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
    const t = M4.dir(r, [m[12], m[13], m[14]]);
    r[12] = -t[0]; r[13] = -t[1]; r[14] = -t[2];
    return r;
  },
};

export const TABLE_Y = 880;          // top of the torso board
export const PELVIS_Y = 995;         // height of the hip centres
export const HIP_L = HIP_C;          // left hip centre, pelvis frame
export const P0 = M4.T(0, PELVIS_Y, 0);

// reduced (anatomical) position and the injured starting position of the
// default fracture (31A2.2); every fracture model has its own (fractures.js)
export const REF = fracture(DEFAULT_FX).REF;
export const INIT = fracture(DEFAULT_FX).INIT;
export const KNEE_FLEX_L = 4 * D;
// well leg in the holder (hemilithotomy), set once before draping: hip flexed
// 105° and abducted 55°, slightly internally rotated, knee flexed 60°, calf
// carried from below. Chosen so that the true a.p. and the true axial of the
// head-neck fragment are free for every fracture and reduction state, without
// tilting the beam (checked against the collision model, _dev/legsearch.js).
export const RIGHT_LEG = { flex: 105 * D, abd: 55 * D, er: -25 * D, knee: 60 * D };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// left femur frame -> world for a leg pose (deg)
export function legMatrix(A, R, off = [0, 0, 0], flex = 0) {
  return M4.mul(P0, M4.T(...HIP_L), M4.Rx(-flex * D), M4.Ry(-A * D), M4.Rz(-R * D), M4.T(...off));
}
export const SKIN_REF_LEG = legMatrix(REF.A, 0);

export function rightFemurMatrix() {
  const r = RIGHT_LEG;
  return M4.mul(M4.S(-1, 1, 1), P0, M4.T(...HIP_L), M4.Rx(-r.flex), M4.Ry(r.abd), M4.Rz(-r.er));
}
export function tibiaOf(femurM, kneeFlex) {
  return M4.mul(femurM, M4.T(...KNEE_F), M4.Rx(kneeFlex));
}
// padded trough of the leg holder: carries the calf from below (gravity), its
// long side along the tibia; returns the centre and the axes of the pad
const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export function holderPad(rt, at = 200, off = 70) {
  const ax = nrm(M4.dir(rt, [0, 0, 1]));
  const c0 = M4.apply(rt, [0, -17, at]); // calf centre line (soft tissue)
  const k = -ax[1];
  const dn = nrm([-k * ax[0], -1 - k * ax[1], -k * ax[2]]); // world down, perpendicular to the calf
  const up = [-dn[0], -dn[1], -dn[2]];
  const x = nrm([up[1] * ax[2] - up[2] * ax[1], up[2] * ax[0] - up[0] * ax[2], up[0] * ax[1] - up[1] * ax[0]]);
  return { c: [c0[0] + dn[0] * off, c0[1] + dn[1] * off, c0[2] + dn[2] * off], x, y: up, z: ax };
}
// the patella glides distally over the trochlea when the knee bends: rotation
// about the centre of the trochlear arc, about two thirds of the knee flexion
const PAT_C = [0, -8, 405];
export function patellaOf(femurM, kneeFlex) {
  return M4.mul(femurM, M4.T(...PAT_C), M4.Rx(0.65 * kneeFlex), M4.T(-PAT_C[0], -PAT_C[1], -PAT_C[2]));
}

// Cerclage (fracture models with F.cerclage): share of the fracture the loop
// grips at its level, 1 in the middle of the oblique fracture, 0 where it
// holds one fragment only; dz = level relative to the middle of the fracture (mm)
export function cerclageGrip(fx, dz) {
  const C = fracture(fx).cerclage;
  if (!C) return 0;
  const t = dz / C.half;
  return Math.max(0, 1 - t * t);
}

// Deformity of the proximal fragment (flex, abd in °) and displacement of the
// shaft (med, sag in mm) for a reduction state {T, R, A, L, P, M} of the
// fracture model fx. The leg (traction T, rotation R, adduction A, support L)
// moves the shaft fragment; the head-neck fragment follows it only in part
// (cRot, cAdd) and is held by the muscles: until the length is restored (u)
// it stays shortened, medialised, in varus and flexion. The ball-spike pushers
// act on the proximal fragment: P from ventral against its flexion, M from
// lateral against its abduction (varus).
// cer = { z, pass, tension, hold }: a cerclage that is being tightened pulls
// the shaft against the head-neck fragment at its level (the side-to-side
// displacement there closes) and corrects part of the angulation; while the
// fracture is still short it does neither and only fixes the shortening. Once
// tight it holds what it was tightened on (hold), whatever the pushers do.
let lastSolveKey = null, lastSolveOut = null;
export function fragmentParams(st, fx = DEFAULT_FX, cer = null) {
  const F = fracture(fx), K = F.kin, RF = F.REF, g = (k) => st[k] ?? 0;
  const u = clamp((RF.T - g('T')) / RF.T, 0, 1.5);   // 1 = unreduced, 0 = length restored
  let flex0 = K.flexU * u + K.kP * (RF.P - g('P'));
  let abd0 = K.varU * u + K.kM * (RF.M - g('M'));
  let med = K.med * u, sag = -K.kSag * (RF.L - g('L')) - K.sagU * u;
  // the formula above is where the muscles/aids would pull the head-neck
  // fragment with nothing in the way; the fragment's own bone surface cannot
  // pass through the shaft's, so correct that target by the smallest amount
  // that keeps the two apart (js/fragphys.js). Cached on the state that can
  // change it, since this runs every frame but the state rarely does.
  const distr0 = Math.max(0, g('T') - RF.T);
  const shaftMatrix0 = legMatrix(g('A'), g('R'), [-med, sag, -K.short * u + distr0]);
  const solveKey = fx + '|' + g('T') + '|' + g('R') + '|' + g('A') + '|' + g('L') + '|' + g('P') + '|' + g('M');
  let flex, abd;
  if (solveKey === lastSolveKey) ({ flex, abd } = lastSolveOut);
  else {
    const proxPoseFn = (fl, ab) => proxPose(F, g, ab, fl);
    const solved = solveFragmentAngles(fx, shaftMatrix0, proxPoseFn, flex0, abd0);
    flex = solved.flex; abd = solved.abd;
    lastSolveKey = solveKey; lastSolveOut = { flex, abd, mm: solved.mm };
  }
  if (F.cerclage && cer && cer.pass >= 0.999 && cer.tension > 0) {
    if (cer.hold) ({ flex, abd, med, sag } = cer.hold);
    else {
      const e = cer.tension * cerclageGrip(fx, cer.z || 0) * (1 - Math.min(1, u));
      flex *= 1 - e * F.cerclage.ang; abd *= 1 - e * F.cerclage.ang;
      // where the shaft has to be for its axis to meet that of the head-neck
      // fragment at the level of the loop (femur frame, leg without offset)
      const X = shaftAxis(F.cerclage.z + (cer.z || 0));
      const q = M4.apply(M4.inv(legMatrix(g('A'), g('R'))), M4.apply(proxPose(F, g, abd, flex), X));
      med += (X[0] - q[0] - med) * e; sag += (q[1] - X[1] - sag) * e;
    }
  }
  return { u, flex, abd, med, sag };
}
// the head-neck fragment follows the leg only in part (cRot, cAdd)
function proxPose(F, g, abd, flex) {
  const K = F.kin, RF = F.REF;
  return legMatrix(RF.A + K.cAdd * (g('A') - RF.A) - abd, RF.R + K.cRot * (g('R') - RF.R), [0, 0, 0], flex);
}

// all segment transforms for a reduction state of the fracture model fx
export function computePoses(st, fx = DEFAULT_FX, cer = null) {
  const F = fracture(fx), K = F.kin, RF = F.REF, g = (k) => st[k] ?? 0;
  const { u, flex, abd, med, sag } = fragmentParams(st, fx, cer);
  const distr = Math.max(0, g('T') - RF.T);
  const shaft = legMatrix(g('A'), g('R'), [-med, sag, -K.short * u + distr]);
  const prox = proxPose(F, g, abd, flex);
  // the lesser-trochanter fragment (31A2) is held by the iliopsoas, not by the leg;
  // without one the (empty) segment rides with the shaft
  let lt = shaft;
  if (F.ltPose) {
    const q = F.ltPose;
    lt = M4.mul(legMatrix(RF.A, RF.R, q.off), M4.T(...q.c), M4.Rx(q.rx * D), M4.Ry(q.ry * D), M4.T(-q.c[0], -q.c[1], -q.c[2]));
  }
  const tibia = tibiaOf(shaft, KNEE_FLEX_L);
  const rf = rightFemurMatrix();
  const rt = tibiaOf(rf, RIGHT_LEG.knee);
  const skinDelta = M4.mul(shaft, M4.inv(SKIN_REF_LEG));
  const patL = patellaOf(shaft, KNEE_FLEX_L), patR = patellaOf(rf, RIGHT_LEG.knee);
  return { u, shaft, prox, lt, tibia, rf, rt, patL, patR, skinDelta };
}

// skinning weight of a skin vertex (world coordinates, reference pose):
// blends in along the left thigh and is 1 for the whole left leg below,
// wherever the leg lies (also across the midline when adducted), but not for
// skin that is closer to the right leg
const REF_AX = M4.dir(SKIN_REF_LEG, [0, 0, 1]);
const REF_O = M4.apply(SKIN_REF_LEG, [0, 0, 0]);
const legLine = (fm, tm) => [M4.apply(fm, [0, 0, 0]), M4.apply(fm, KNEE_F), M4.apply(tm, [0, -5, 385]), M4.apply(tm, [0, 130, 422])];
const LINE_L = legLine(SKIN_REF_LEG, tibiaOf(SKIN_REF_LEG, KNEE_FLEX_L));
const LINE_R = legLine(rightFemurMatrix(), tibiaOf(rightFemurMatrix(), RIGHT_LEG.knee));
function lineDist(x, y, z, L) {
  let best = 1e9;
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i], b = L[i + 1];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    const t = clamp(((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / (ex * ex + ey * ey + ez * ez), 0, 1);
    const d = Math.hypot(x - a[0] - t * ex, y - a[1] - t * ey, z - a[2] - t * ez);
    if (d < best) best = d;
  }
  return best;
}
export function skinWeight(x, y, z) {
  const s = (x - REF_O[0]) * REF_AX[0] + (y - REF_O[1]) * REF_AX[1] + (z - REF_O[2]) * REF_AX[2];
  const t = clamp((s - 60) / 160, 0, 1), w = t * t * (3 - 2 * t);
  if (w === 0) return 0;
  const m = clamp((lineDist(x, y, z, LINE_R) - lineDist(x, y, z, LINE_L) + 25) / 50, 0, 1);
  return w * m * m * (3 - 2 * m);
}
