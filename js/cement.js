// Augmentation: bone cement injected through the perforated blade. The cement
// spreads into the pores of the cancellous bone around the tip zone of the
// blade, so it forms an irregular cloud that stays inside the cancellous bone
// of the head-neck fragment. Frame: head-neck fragment (femur frame F).
import { femurPart } from './femur.js';
import { smin, smax, wobble, v3 } from './sdf.js';

export const POROSITY = 0.8;   // cement fills the pores: cloud volume = cement volume / porosity
const BLADE_R = 5.6;

function segDist(x, y, z, a, b) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  let t = ((x - a[0]) * bx + (y - a[1]) * by + (z - a[2]) * bz) / (bx * bx + by * by + bz * bz);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - a[0] - bx * t, y - a[1] - by * t, z - a[2] - bz * t);
}

// tip: blade tip, axis: unit vector from the tip towards the lateral end.
// A core around the perforated tip zone of the blade, lobes where the cement
// found its way through the trabeculae, and a rough margin (interdigitation).
function cloud(tip, axis, R, seed) {
  const h = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = v3.norm(v3.cross(axis, h)), e2 = v3.cross(axis, e1);
  let st = Math.floor(seed * 1000) + 7;
  const rnd = () => (st = (st * 16807) % 2147483647) / 2147483647;
  // the TFNA blade releases the cement through its perforations around the tip
  // zone: the cloud surrounds the front third of the blade and spreads mostly
  // sideways and back along it, only a little beyond the tip
  const c0 = v3.add(tip, v3.mul(axis, 9));
  const B = [[...c0, R], [...v3.add(tip, v3.mul(axis, 21)), 0.75 * R], [...v3.add(tip, v3.mul(axis, 2)), 0.55 * R]];
  for (let i = 0; i < 7; i++) {
    const a = rnd() * 2 * Math.PI, z = rnd() * 1.25 - 0.25, r = Math.sqrt(1 - z * z);
    const dir = v3.norm(v3.add(v3.add(v3.mul(e1, r * Math.cos(a)), v3.mul(e2, r * Math.sin(a))), v3.mul(axis, 0.8 * z)));
    B.push([...v3.add(c0, v3.mul(dir, (0.65 + 0.45 * rnd()) * R)), (0.32 + 0.25 * rnd()) * R]);
  }
  const back = v3.add(tip, v3.mul(axis, 120));
  const k = 0.45 * R, s1 = 9 / R, s2 = 2.2;
  const f = (x, y, z) => {
    let d = 1e9;
    for (const c of B) d = smin(d, Math.hypot(x - c[0], y - c[1], z - c[2]) - c[3], k);
    const qx = x - tip[0], qy = y - tip[1], qz = z - tip[2];
    d += 0.18 * R * wobble(qx * s1, qy * s1, qz * s1, seed) + 0.9 * wobble(qx * s2, qy * s2, qz * s2, seed + 1.3);
    // the blade itself stays free of cement
    return smax(d, BLADE_R - segDist(x, y, z, tip, back), 0.6);
  };
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], m = 0.2 * R + 4;
  for (const c of B) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c[i] - c[3] - m); hi[i] = Math.max(hi[i], c[i] + c[3] + m); }
  return { f, box: [lo, hi] };
}

function volume(c, step = 1.5) {
  let n = 0;
  for (let x = c.box[0][0]; x < c.box[1][0]; x += step)
    for (let y = c.box[0][1]; y < c.box[1][1]; y += step)
      for (let z = c.box[0][2]; z < c.box[1][2]; z += step) if (c.f(x, y, z) < 0) n++;
  return n * step * step * step;
}

// p: { tip, axis, ml, seed, fx, leak? }; returns the job for the mesher.
// leak { p, ml }: cement that left the head through a hole in the subchondral
// bone (point p on the head surface). It spreads as a thin layer in the joint
// space around the hole and is connected to the cloud by a channel.
export function cementJob(p) {
  const leakMl = p.leak ? Math.min(p.ml, p.leak.ml) : 0;
  const target = ((p.ml - leakMl) * 1000) / POROSITY;
  let a = 2, b = 22;
  for (let i = 0; i < 9; i++) { const m = (a + b) / 2; if (volume(cloud(p.tip, p.axis, m, p.seed)) < target) a = m; else b = m; }
  const c = cloud(p.tip, p.axis, (a + b) / 2, p.seed);
  const part = femurPart('prox', p.fx), bone = part.i, outer = part.o;
  const inner = (x, y, z) => Math.max(c.f(x, y, z), bone(x, y, z) + 1.0);
  if (!(leakMl > 0.01)) return { f: inner, box: c.box, h: 0.8 };
  const q = p.leak.p, T = 2.6;                         // joint layer about 2.6 mm thick
  const r = Math.sqrt((leakMl * 1000) / (Math.PI * T)); // radius of the spread
  const f = (x, y, z) => {
    const layer = Math.max(Math.hypot(x - q[0], y - q[1], z - q[2]) - r, Math.abs(outer(x, y, z) - T / 2) - T / 2)
      + 0.6 * wobble(x * 0.35, y * 0.35, z * 0.35, p.seed + 2.1);
    const channel = segDist(x, y, z, p.tip, q) - 1.6;
    return Math.min(inner(x, y, z), layer, channel);
  };
  const lo = c.box[0].slice(), hi = c.box[1].slice();
  for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i] - r - 4); hi[i] = Math.max(hi[i], q[i] + r + 4); }
  return { f, box: [lo, hi], h: 0.8 };
}
