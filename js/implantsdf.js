// Generic proximal femoral nail with helical blade (dimensions after the
// PFNA technique guide: proximal Ø 16.5 mm, distal Ø 10 mm, length 200 mm,
// 6° mediolateral angle, CCD 130°, blade Ø ~11 mm, locking bolt Ø 4.9 mm).
// The long version (360 mm) follows the anterior bow of the femur (radius of
// curvature 1.5 m) and is locked distally through one of two holes.
// Nail frame N: origin on the nail axis at the bend, +z distal along the
// distal part, +x lateral (the proximal part leans 6° laterally), +y anterior.
import { Sphere, Cylinder, RoundCone, Union, Fn, smax, v3 } from './sdf.js';

const D = Math.PI / 180;
export const NAIL = {
  len: 200, bendFromTop: 80, holeFromTop: 46, ml: 6 * D, ccd: 130 * D,
  rProx: 8.25, rDist: 5.0, rCan: 2.5, rHole: 5.7,
};
export const NAIL_TOP = [NAIL.bendFromTop * Math.sin(NAIL.ml), 0, -NAIL.bendFromTop * Math.cos(NAIL.ml)];
export const NAIL_HOLE = v3.mul(v3.norm(NAIL_TOP), NAIL.bendFromTop - NAIL.holeFromTop);
export const BLADE_DIR = [-Math.sin(NAIL.ccd), 0, Math.cos(NAIL.ccd)]; // towards the head
export const LOCK_Z = 100; // static distal locking hole (distance below the bend)

// the two nail lengths: total length, distal locking holes (distance below the
// bend; the bolt goes through the first) and the bow of the long nail
export const NAIL_KINDS = {
  short: { len: 200, locks: [LOCK_Z], bowR: 0, bowFrom: 0, label: 'kurz (200 mm)' },
  long: { len: 360, locks: [262, 242], bowR: 1500, bowFrom: 72, label: 'lang (360 mm)' },
};
export const nailKind = (k) => NAIL_KINDS[k] || NAIL_KINDS.short;
// anterior bow: offset of the nail axis (y, posterior < 0) at depth z below the bend
export function nailBowY(kind, z) {
  const K = nailKind(kind);
  if (!K.bowR) return 0;
  const t = Math.max(0, z - K.bowFrom);
  return -(t * t) / (2 * K.bowR);
}
// capsule along the (bent) distal nail axis from z0 to z1
const bentRod = (kind, z0, z1, r) => {
  const zm = (z0 + z1) / 2, sag = Math.abs(nailBowY(kind, z1) - nailBowY(kind, z0));
  return new Fn((x, y, z) => {
    const zc = z < z0 ? z0 : z > z1 ? z1 : z;
    return Math.hypot(x, y - nailBowY(kind, zc), z - zc) - r;
  }, [0, nailBowY(kind, zm), zm], (z1 - z0) / 2 + r + sag);
};

export function nailSDF(kind = 'short') {
  if (kind === 'long') return longNailSDF();
  const up = v3.norm(NAIL_TOP);
  const distLen = NAIL.len - NAIL.bendFromTop;
  const body = new Union([
    new Cylinder([0, 0, 0], NAIL_TOP, NAIL.rProx),
    new RoundCone([0, 0, 0], [0, 0, 16], NAIL.rProx, NAIL.rDist),
    new Cylinder([0, 0, 14], [0, 0, distLen - 6], NAIL.rDist),
    new RoundCone([0, 0, distLen - 8], [0, 0, distLen - 4], NAIL.rDist, 4.0),
  ], 1.5);
  const holes = [
    new Cylinder(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, -22)), v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, 22)), NAIL.rHole),
    new Cylinder([0, 0, 0], v3.add(NAIL_TOP, v3.mul(up, 2)), NAIL.rCan),
    new Cylinder(v3.add(NAIL_TOP, v3.mul(up, -22)), v3.add(NAIL_TOP, v3.mul(up, 2)), 5.4),
    new Cylinder([0, 0, -1], [0, 0, distLen + 2], NAIL.rCan),
    new Cylinder([-12, 0, LOCK_Z], [12, 0, LOCK_Z], 2.6),
  ];
  return (x, y, z) => {
    let d = body.eval(x, y, z);
    if (d > 3) return d;
    for (const h of holes) d = smax(d, -h.eval(x, y, z), 0.4);
    // dynamic slot
    const sz = z < LOCK_Z - 16 ? LOCK_Z - 16 : z > LOCK_Z - 9 ? LOCK_Z - 9 : z;
    const slot = Math.max(Math.hypot(y, z - sz) - 2.6, Math.abs(x) - 12);
    return smax(d, -slot, 0.4);
  };
}
export const NAIL_BOX = [[-10, -10, -82], [18, 10, 122]];

function longNailSDF() {
  const K = NAIL_KINDS.long, up = v3.norm(NAIL_TOP);
  const distLen = K.len - NAIL.bendFromTop, y = (z) => nailBowY('long', z);
  const body = new Union([
    new Cylinder([0, 0, 0], NAIL_TOP, NAIL.rProx),
    new RoundCone([0, 0, 0], [0, 0, 16], NAIL.rProx, NAIL.rDist),
    bentRod('long', 14, distLen - 8, NAIL.rDist),
    new RoundCone([0, y(distLen - 8), distLen - 8], [0, y(distLen - 4), distLen - 4], NAIL.rDist, 4.0),
  ], 1.5);
  const holes = [
    new Cylinder(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, -22)), v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, 22)), NAIL.rHole),
    new Cylinder([0, 0, 0], v3.add(NAIL_TOP, v3.mul(up, 2)), NAIL.rCan),
    new Cylinder(v3.add(NAIL_TOP, v3.mul(up, -22)), v3.add(NAIL_TOP, v3.mul(up, 2)), 5.4),
    bentRod('long', -1, distLen + 2, NAIL.rCan),
    ...K.locks.map((z) => new Cylinder([-12, y(z), z], [12, y(z), z], 2.6)),
  ];
  return (x, yy, z) => {
    let d = body.eval(x, yy, z);
    if (d > 3) return d;
    for (const h of holes) d = smax(d, -h.eval(x, yy, z), 0.4);
    return d;
  };
}
export function nailBox(kind = 'short') {
  if (kind !== 'long') return NAIL_BOX;
  const K = NAIL_KINDS.long, zEnd = K.len - NAIL.bendFromTop;
  return [[-10, nailBowY('long', zEnd) - 10, -82], [18, 10, zEnd + 2]];
}

// helical blade, frame B: origin at the tip, +z towards the lateral end
export const BLADE_LEN = 100;
export function bladeSDF() {
  const L = BLADE_LEN;
  const core = new Union([
    new RoundCone([0, 0, 1.5], [0, 0, 10], 1.5, 5.4),
    new Cylinder([0, 0, 8], [0, 0, L], 5.4),
  ], 1);
  const can = new Cylinder([0, 0, -2], [0, 0, L + 2], 1.65);
  return (x, y, z) => {
    let d = core.eval(x, y, z);
    if (z > 5 && z < 50) {
      // four helical fins (quarter turn over 45 mm)
      const a = ((z - 5) / 45) * (Math.PI / 2);
      const c = Math.cos(a), s = Math.sin(a);
      const u = c * x + s * y, v = -s * x + c * y;
      const r = Math.hypot(x, y);
      const fin = Math.max(Math.min(Math.abs(u), Math.abs(v)) - 0.9, r - 6.6, 5 - z, z - 50);
      d = Math.min(d, fin);
    }
    return smax(d, -can.eval(x, y, z), 0.3);
  };
}
export const BLADE_BOX = [[-8, -8, -1], [8, 8, BLADE_LEN + 1]];

// distal locking bolt Ø 4.9 mm, frame S: origin at the head top, +z towards the tip
export const SCREW_LEN = 40;
export function screwSDF() {
  const u = new Union([
    new Cylinder([0, 0, 0], [0, 0, 4], 4.2),
    new RoundCone([0, 0, 4], [0, 0, SCREW_LEN - 2], 2.45, 2.45),
  ], 0.6);
  return (x, y, z) => u.eval(x, y, z);
}
export const SCREW_BOX = [[-5, -5, -1], [5, 5, SCREW_LEN + 1]];

// ball-spike pusher (reduction aid, aids.js), frame A: origin at the centre of
// the ball, +z along the shaft towards the handle
export const BALL_R = 6;
export function pusherSDF() {
  const u = new Union([
    new Sphere([0, 0, 0], BALL_R),
    new RoundCone([0, 0, -3], [0, 0, -9], 1.8, 0.5),     // spike
    new RoundCone([0, 0, 3], [0, 0, 230], 4, 4),         // shaft Ø 8 mm
    new RoundCone([0, 0, 232], [0, 0, 330], 11, 11),     // handle
  ], 1.2);
  return (x, y, z) => u.eval(x, y, z);
}
export const PUSHER_BOX = [[-12, -12, -10], [12, 12, 342]];
