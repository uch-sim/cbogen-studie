// Left femur (intact and split into fragments by one of the fracture models
// in fractures.js), patella, tibia and fibula as signed distance functions (mm).
// Femur frame F: origin = centre of the femoral head, +x lateral, +y anterior,
// +z distal along the mechanical axis (head centre -> knee centre).
// Tibia frame T: origin = knee centre, same orientation, +z along the tibia.
import { Sphere, Ellipsoid, RoundCone, EllipticCone, EllipticDisc, RoundBox, Union, smax, smoothstep, v3, m3 } from './sdf.js';
import { fracture } from './fractures.js';

export const HEAD_R = 23.5;
// head centre -> neck base: CCD angle 130°, femoral offset 42 mm, anteversion 12°
export const NECK_AX = v3.norm([41.1, -8.7, 35]);
export const KNEE_F = [0, -10, 425];
const SZ = [45, 95, 150, 210, 270, 325, 362];
const SR = [17.5, 15.6, 14.4, 13.7, 14.0, 15.4, 18.5];

// anatomical shaft axis with an anterior bow (sagitta ~8 mm)
export function shaftAxis(z) {
  const t = (z - 35) / 365, tc = Math.min(Math.max(t, 0), 1);
  return [41.1 - 39.1 * t, -8 + 5 * t + 10 * Math.sin(Math.PI * tc), z];
}
export function shaftRadius(z) {
  if (z <= SZ[0]) return SR[0];
  for (let i = 1; i < SZ.length; i++) if (z <= SZ[i]) return SR[i - 1] + (SR[i] - SR[i - 1]) * (z - SZ[i - 1]) / (SZ[i] - SZ[i - 1]);
  return SR[SR.length - 1];
}

// half width of the fracture gap
export const GAP = 0.7;

function segDist(x, y, z, a, b) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  let t = (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = pax - bax * t, dy = pay - bay * t, dz = paz - baz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// cortical thickness: thin shell in the metaphyses, thick diaphysis, calcar
const CAL_A = [-6, -3, 22], CAL_B = [24, -10, 72];
export function femCortex(x, y, z) {
  const dia = smoothstep(75, 150, z) * (1 - smoothstep(290, 365, z));
  const cal = 1 - smoothstep(5, 15, segDist(x, y, z, CAL_A, CAL_B));
  return 1.3 + 5.2 * dia + 3.0 * cal * (1 - dia);
}

export function femurOuter() {
  const head = new Sphere([0, 0, 0], HEAD_R);
  const ccdN = v3.norm(v3.cross([0, 0, 1], NECK_AX));
  const neck = new EllipticCone([0, 0, 0], v3.mul(NECK_AX, 52), 14.2, 19.5, ccdN, 0.8);
  const headNeck = new Union([head, neck], 4);
  // intertrochanteric mass, greater trochanter (flat lateral face in line with
  // the lateral cortex, apex at the level of the head centre) and its apex
  const troch = new Ellipsoid([40, -10, 42], [17, 16, 24]);
  const gt = new RoundBox([51.5, -10, 17], [10, 17, 19], m3.frame([-0.105, 0, 1], [1, 0, 0]), 7.5);
  const gtTip = new Ellipsoid([47, -18, 4], [9, 9.5, 8.5]);
  const shaft = [];
  for (let i = 0; i < SZ.length - 1; i++) shaft.push(new RoundCone(shaftAxis(SZ[i]), shaftAxis(SZ[i + 1]), SR[i], SR[i + 1]));
  const proxCore = new Union([headNeck, troch, gt, gtTip, shaft[0]], 9);
  const lt = new RoundCone([34, -12, 60], [21, -30, 65], 10, 6.5);
  const crest = new RoundCone([50, -25, 12], [27, -27, 60], 6, 5);
  const prox = new Union([proxCore, lt, crest], 5);
  // linea aspera
  const asp = [];
  const zz = [95, 210, 325];
  for (let i = 0; i < 2; i++) {
    const a = v3.add(shaftAxis(zz[i]), [0, -(shaftRadius(zz[i]) - 2.5), 0]);
    const b = v3.add(shaftAxis(zz[i + 1]), [0, -(shaftRadius(zz[i + 1]) - 2.5), 0]);
    asp.push(new RoundCone(a, b, i === 0 ? 3.5 : 4.5, i === 0 ? 4.5 : 3.5));
  }
  const shaftU = new Union([new Union(shaft.slice(1), 2), ...asp], 6);
  // distal femur
  const meta = new EllipticCone(shaftAxis(325), [1, -6, 393], 15.4, 33, [0, 1, 0], 0.7);
  const latC = new Ellipsoid([21, -12, 413], [15.5, 29, 23]);
  const medC = new Ellipsoid([-21, -12, 415], [16.5, 29, 23]);
  const troc = new Ellipsoid([0, 8, 400], [29, 15, 22]);
  const epiL = new Sphere([36, -8, 404], 7), epiM = new Sphere([-37, -8, 405], 8);
  const distal = new Union([meta, latC, medC, troc, epiL, epiM], 7);
  const all = new Union([prox, shaftU, distal], 6);
  const notch = new Ellipsoid([0, -22, 433], [9.5, 24, 16]);
  return (x, y, z) => {
    let d = all.eval(x, y, z);
    if (z > 405 && y < 8) d = smax(d, -notch.eval(x, y, z), 3);
    return d;
  };
}

// trabecular systems of the proximal femur (denser cancellous bone):
// principal compressive group (calcar -> weight-bearing dome of the head),
// principal tensile group (lateral cortex below the greater trochanter, arching
// over the superior neck into the inferior head) and the secondary compressive
// group (medial cortex -> greater trochanter). Ward's triangle stays between them.
export function femTrab() {
  const comp = new Union([
    new RoundCone([26, -7, 58], [8, -4, 22], 4, 7.5),
    new RoundCone([8, -4, 22], [-5, -2, -12], 7.5, 10.5),
  ], 4);
  const tens = new Union([
    new RoundCone([56, -9, 40], [42, -10, 10], 3.5, 4),
    new RoundCone([42, -10, 10], [20, -6, -4], 4, 4.5),
    new RoundCone([20, -6, -4], [0, -3, 2], 4.5, 4.5),
    new RoundCone([0, -3, 2], [-14, -1, 14], 4.5, 4),
  ], 3);
  const sec = new RoundCone([28, -10, 74], [50, -10, 22], 3.5, 7);
  const u = new Union([comp, tens, sec], 3);
  return (x, y, z) => u.eval(x, y, z);
}

// returns {o, i, c, t} for one fragment ('prox' | 'lt' | 'shaft' | 'intact')
// of the fracture model fx; a fragment the model does not have is empty
const NONE = () => 50;
export function femurPart(which, fx) {
  const fo = femurOuter();
  const fi = (x, y, z) => fo(x, y, z) + femCortex(x, y, z);
  const fc = (x, y, z) => smax(fi(x, y, z) + 0.3, Math.max(105 - z, z - 335), 20);
  const tr = femTrab();
  const ft = (x, y, z) => (z > 90 ? 50 : smax(tr(x, y, z), fi(x, y, z) + 0.6, 1.5));
  let cut = null;
  if (which !== 'intact') {
    const F = fracture(fx), g = F.main, h = F.lt;
    if (which === 'prox') cut = (x, y, z) => g(x, y, z) + GAP;
    else if (which === 'lt') {
      if (!h) return { o: NONE, i: NONE, c: NONE, t: NONE };
      cut = (x, y, z) => Math.max(-g(x, y, z) + GAP, h(x, y, z) + GAP);
    } else if (which === 'shaft') cut = h ? (x, y, z) => Math.max(-g(x, y, z) + GAP, -h(x, y, z) + GAP) : (x, y, z) => -g(x, y, z) + GAP;
  }
  const wrap = (f) => (cut ? (x, y, z) => Math.max(f(x, y, z), cut(x, y, z)) : f);
  return { o: wrap(fo), i: wrap(fi), c: wrap(fc), t: wrap(ft) };
}

// bounding boxes (femur frame); the fragment boxes depend on the fracture
export const FEMUR_BOX = { intact: [[-50, -48, -27], [78, 40, 444]] };
export function femurBox(which, fx) {
  if (which === 'intact') return FEMUR_BOX.intact;
  const b = fracture(fx).box;
  return b[which] || [[0, 0, 0], [1, 1, 1]];
}

// ---------------- patella (F frame, knee extended) ----------------
export function patellaOuter() {
  const p = new Ellipsoid([2, 40, 398], [21, 10.5, 23]);
  const ridge = new Ellipsoid([2, 31, 398], [8, 5, 17]);
  const u = new Union([p, ridge], 3);
  return (x, y, z) => u.eval(x, y, z);
}
export const PATELLA_BOX = [[-22, 26, 372], [26, 53, 424]];

// ---------------- tibia & fibula (T frame) ----------------
export function tibiaOuter() {
  const plateau = new EllipticDisc([0, -4, 17], [0, -4, 44], 38, 25, [1, 0, 0], 6);
  const emin = new Ellipsoid([0, -4, 17], [9, 6, 5]);
  const tub = new Ellipsoid([0, 21, 62], [10, 7, 15]);
  const meta = new EllipticCone([0, -3, 40], [0, 1, 115], 30, 15, [0, 1, 0], 0.8);
  const sh1 = new RoundCone([0, 1, 115], [0, 3, 270], 15, 11.5);
  const sh2 = new RoundCone([0, 3, 270], [0, 1, 330], 11.5, 14.5);
  const dmeta = new EllipticCone([0, 1, 330], [0, 0, 366], 14.5, 23, [0, 1, 0], 0.85);
  const mall = new RoundCone([-18, 2, 360], [-20, 4, 388], 10, 7);
  const u = new Union([new Union([plateau, emin], 3), tub, meta, sh1, sh2, dmeta, mall], 6);
  return (x, y, z) => u.eval(x, y, z);
}
export const tibCortex = (x, y, z) => 1.2 + 4.0 * smoothstep(80, 140, z) * (1 - smoothstep(280, 340, z));
export const TIBIA_BOX = [[-42, -32, 10], [42, 32, 398]];

export function fibulaOuter() {
  const head = new Ellipsoid([31, -20, 52], [11, 11, 13]);
  const s1 = new RoundCone([31, -20, 58], [27, -15, 290], 8, 6.2);
  const s2 = new RoundCone([27, -15, 290], [24, -9, 375], 6.2, 8.5);
  const mal = new Ellipsoid([24, -8, 385], [8.5, 11, 16]);
  const u = new Union([head, s1, s2, mal], 4);
  return (x, y, z) => u.eval(x, y, z);
}
export const fibCortex = (x, y, z) => 1.0 + 1.6 * smoothstep(90, 140, z) * (1 - smoothstep(300, 350, z));
export const FIBULA_BOX = [[12, -34, 36], [44, 6, 404]];
