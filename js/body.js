// Skin surface of the whole patient in world coordinates (reference pose):
// supine on the traction table, left leg in the traction boot (adducted,
// patella up), right leg flexed and abducted in the well-leg holder,
// right arm on an arm board, left arm folded across the chest.
import { Sphere, Ellipsoid, RoundCone, EllipticCone, Union, smin } from './sdf.js';
import { M4, PELVIS_Y, TABLE_Y, SKIN_REF_LEG, KNEE_FLEX_L, RIGHT_LEG, rightFemurMatrix, tibiaOf, patellaOf } from './pose.js';
import { femurPart, FEMUR_BOX, patellaOuter, PATELLA_BOX, tibiaOuter, TIBIA_BOX, fibulaOuter, FIBULA_BOX } from './femur.js';
import { pelvisHalf, PELVIS_BOX } from './pelvis.js';

const W = (p) => [p[0], p[1] + PELVIS_Y, p[2]];

// Minimal soft-tissue cover: every bone, dilated by TISSUE, is merged into the
// skin, so subcutaneous bone (patella, tibial crest, malleoli, sacrum) never
// pierces it. Far from a bone's box only a cheap lower bound is returned.
const TISSUE = 5;
function cover(f, box, M, zmin = -1e9) {
  const Mi = M4.inv(M);
  const lo = box[0], hi = box[1];
  return (x, y, z) => {
    const lx = Mi[0] * x + Mi[4] * y + Mi[8] * z + Mi[12];
    const ly = Mi[1] * x + Mi[5] * y + Mi[9] * z + Mi[13];
    const lz = Mi[2] * x + Mi[6] * y + Mi[10] * z + Mi[14];
    if (lz < zmin) return 1e3; // deep part of the bone: not needed
    const dx = Math.max(lo[0] - lx, lx - hi[0], 0), dy = Math.max(lo[1] - ly, ly - hi[1], 0), dz = Math.max(lo[2] - lz, lz - hi[2], 0);
    const db = Math.sqrt(dx * dx + dy * dy + dz * dz) - TISSUE;
    if (db > 22) return db;
    return f(lx, ly, lz) - TISSUE;
  };
}
function boneCover() {
  const fem = femurPart('intact').o, pat = patellaOuter(), tib = tibiaOuter(), fib = fibulaOuter(), pel = pelvisHalf().o;
  const tibL = tibiaOf(SKIN_REF_LEG, KNEE_FLEX_L), rf = rightFemurMatrix(), tibR = tibiaOf(rf, RIGHT_LEG.knee);
  const parts = [
    cover(pel, PELVIS_BOX, M4.T(0, PELVIS_Y, 0)),
    cover(pel, PELVIS_BOX, M4.mul(M4.S(-1, 1, 1), M4.T(0, PELVIS_Y, 0))),
    cover(fem, FEMUR_BOX.intact, SKIN_REF_LEG, 300),
    cover(fem, FEMUR_BOX.intact, rf, 300),
    cover(pat, PATELLA_BOX, patellaOf(SKIN_REF_LEG, KNEE_FLEX_L)),
    cover(pat, PATELLA_BOX, patellaOf(rf, RIGHT_LEG.knee)),
    cover(tib, TIBIA_BOX, tibL), cover(fib, FIBULA_BOX, tibL),
    cover(tib, TIBIA_BOX, tibR), cover(fib, FIBULA_BOX, tibR),
  ];
  return (x, y, z) => { let d = 1e3; for (const p of parts) { const v = p(x, y, z); if (v < d) d = v; } return d; };
}

function leg(Mf, Mt) {
  const F = (p) => M4.apply(Mf, p), T = (p) => M4.apply(Mt, p);
  return new Union([
    new RoundCone(F([8, -14, 30]), F([0, -8, 370]), 92, 58),
    new Sphere(F([0, -8, 425]), 54),
    new RoundCone(T([0, -12, 40]), T([0, -22, 130]), 54, 56),
    new RoundCone(T([0, -22, 130]), T([0, -6, 370]), 56, 34),
    new RoundCone(T([0, -22, 405]), T([0, 150, 425]), 32, 26),
  ], 28);
}

export function skinSDF() {
  const torso = new Union([
    new Ellipsoid(W([0, -12, 15]), [178, 102, 125]),
    new Ellipsoid(W([88, -62, 30]), [92, 60, 88]),
    new Ellipsoid(W([-88, -62, 30]), [92, 60, 88]),
    new Ellipsoid(W([0, 18, -120]), [158, 92, 150]),
    new EllipticCone(W([0, -5, -220]), W([0, -5, -420]), 150, 168, [0, 1, 0], 0.66),
    new Ellipsoid(W([0, 20, -380]), [165, 105, 125]),
    new RoundCone(W([-175, -45, -470]), W([175, -45, -470]), 58, 58),
  ], 45);
  const head = new Union([
    new RoundCone(W([0, -30, -530]), W([0, -20, -620]), 55, 50),
    new Ellipsoid(W([0, 0, -720]), [78, 95, 108]),
  ], 25);
  const arms = new Union([
    new RoundCone(W([-185, -55, -470]), W([-470, -62, -450]), 46, 38),
    new RoundCone(W([-470, -62, -450]), W([-730, -58, -440]), 36, 27),
    new Ellipsoid(W([-790, -60, -440]), [48, 16, 28]),
    new RoundCone(W([185, -45, -470]), W([212, 25, -300]), 45, 37),
    new RoundCone(W([212, 25, -300]), W([-30, 120, -385]), 35, 27),
    new Ellipsoid(W([-85, 125, -395]), [42, 18, 30]),
  ], 14);
  const legL = leg(SKIN_REF_LEG, tibiaOf(SKIN_REF_LEG, KNEE_FLEX_L));
  const rf = rightFemurMatrix();
  const legR = leg(rf, tibiaOf(rf, RIGHT_LEG.knee));
  const body = new Union([torso, head], 30);
  const all = new Union([body, arms, legL, legR], 32);
  const bones = boneCover();
  const tableTop = TABLE_Y - 2;
  return (x, y, z) => {
    let d = all.eval(x, y, z);
    const b = bones(x, y, z);
    if (b < d + 18) d = smin(d, b, 18);
    if (z < 160) d = Math.max(d, tableTop - y); // flattened where the body rests on the board
    return d;
  };
}
export const SKIN_BOX = [[-880, 850, -840], [330, 1400, 1000]];
