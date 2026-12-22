// Left half of the bony pelvis (hip bone, half sacrum, half L5/L4) as an SDF.
// Pelvis frame P: origin = midpoint between the hip centres, +x patient's left,
// +y anterior, +z caudal. The right half is the mirror image (x -> -x); the
// mesh of this half is closed by a cap at x = 0 that cancels against the
// mirrored cap in the X-ray integral.
import { Sphere, Ellipsoid, RoundCone, EllipticCone, EllipticDisc, ThickTri, Cylinder, Union, Fn, smax, smoothstep, v3 } from './sdf.js';

export const HIP_C = [88, 0, 0];
export const ACET_R = 25.6;
const AAX = v3.norm([0.664, 0.342, 0.664]); // acetabular opening: 45° inclination, 20° anteversion

function hipBone() {
  const H = HIP_C;
  // acetabular bowl
  const mass = new Ellipsoid([86, -3, -2], [30, 35, 37]);
  const bowl = new Fn((x, y, z) => smax(mass.eval(x, y, z), AAX[0] * (x - H[0]) + AAX[1] * (y - H[1]) + AAX[2] * (z - H[2]) - 1, 5), [86, -3, -2], 38);

  // ilium: fan of thick triangles around a laterally bulging centre
  const ASIS = [120, 42, -66], TUB = [134, 14, -108], CREST = [128, -24, -124];
  const PSIS = [44, -88, -92], PIIS = [48, -82, -62], SUPRA = [96, -4, -34];
  const AIIS = [108, 28, -28], NOTCH = [72, -50, -14], MID = [114, -18, -78];
  const wing = new Union([
    new ThickTri(ASIS, TUB, MID, 5), new ThickTri(TUB, CREST, MID, 5), new ThickTri(CREST, PSIS, MID, 5),
    new ThickTri(PSIS, PIIS, MID, 7), new ThickTri(PIIS, NOTCH, MID, 8), new ThickTri(NOTCH, SUPRA, MID, 10),
    new ThickTri(SUPRA, AIIS, MID, 9), new ThickTri(AIIS, ASIS, MID, 7),
  ], 4);
  const rims = new Union([
    new RoundCone(ASIS, TUB, 6, 9), new RoundCone(TUB, CREST, 9, 7), new RoundCone(CREST, PSIS, 7, 9),
    new RoundCone(ASIS, AIIS, 6, 8), new RoundCone(AIIS, [92, 26, -6], 8, 9),
    new RoundCone(PIIS, NOTCH, 7, 9), new RoundCone(NOTCH, [76, -40, 10], 9, 11),
    new RoundCone(PSIS, PIIS, 9, 8),
  ], 4);
  const body = new Union([
    new RoundCone(SUPRA, [62, -60, -62], 15, 12),        // sciatic buttress
    new Ellipsoid([58, -68, -70], [10, 22, 28]),         // auricular part
    new RoundCone([55, -56, -62], [64, -14, -22], 6, 6), // arcuate line
    new RoundCone([64, -14, -22], [72, 20, -2], 6, 7),
  ], 6);
  const ilium = new Union([wing, rims, body], 6);

  // ischium
  const ischium = new Union([
    new RoundCone([84, -24, 16], [68, -38, 58], 15, 13),
    new Ellipsoid([78, -30, 30], [13, 16, 24]),
    new Ellipsoid([64, -45, 66], [13, 17, 21]),
    new RoundCone([72, -40, 16], [60, -52, 20], 7, 3),
    new RoundCone([62, -34, 78], [28, 16, 70], 9, 7),
  ], 6);
  // pubis
  const pubis = new Union([
    new RoundCone([84, 24, 12], [24, 42, 24], 12, 9),
    new Ellipsoid([14, 40, 34], [10, 13, 22]),
    new RoundCone([16, 36, 52], [28, 16, 70], 8, 7),
    new Sphere([22, 50, 22], 5),
  ], 5);
  const quad = new ThickTri([64, -36, -22], [68, 18, -6], [66, -30, 32], 6);
  const all = new Union([bowl, ilium, ischium, pubis, quad], 7);
  return (x, y, z) => {
    const dx = x - H[0], dy = y - H[1], dz = z - H[2];
    return smax(all.eval(x, y, z), -(Math.sqrt(dx * dx + dy * dy + dz * dz) - ACET_R), 2);
  };
}

function sacrumHalf() {
  const s1 = new EllipticDisc([0, -40, -108], [0, -58, -86.5], 26, 18, [1, 0, 0], 4);
  const chain = new Union([
    new EllipticCone([0, -58, -86], [0, -68, -52], 20, 15, [0, 1, 0], 0.62),
    new EllipticCone([0, -68, -52], [0, -72, -22], 15, 11, [0, 1, 0], 0.62),
    new EllipticCone([0, -72, -22], [0, -68, 2], 11, 7, [0, 1, 0], 0.62),
    new RoundCone([0, -68, 4], [0, -58, 28], 6, 3),
  ], 3);
  const wings = new Union([
    new Ellipsoid([28, -56, -90], [22, 18, 19]),
    new Ellipsoid([33, -64, -66], [14, 18, 30]),
    new RoundCone([32, -66, -50], [14, -72, -8], 12, 7),
  ], 8);
  const sac = new Union([s1, chain, wings], 8);
  const holes = [[-76, 5.5], [-54, 5], [-32, 4.5], [-13, 3.5]].map(([z, r]) => new Cylinder([24 - (z + 76) * 0.08, -15, z], [24 - (z + 76) * 0.08, -110, z], r));
  return (x, y, z) => {
    let d = sac.eval(x, y, z);
    if (x > 8 && x < 36 && z > -86 && z < -5) for (const h of holes) d = smax(d, -h.eval(x, y, z), 1);
    return d;
  };
}

function lumbarHalf() {
  const l5 = new Union([
    new EllipticDisc([0, -32.9, -116.4], [0, -22.1, -141.2], 25, 18, [1, 0, 0], 4),
    new RoundCone([14, -46, -130], [16, -62, -128], 6, 5),
    new RoundCone([16, -62, -128], [3, -72, -124], 5, 5),
    new RoundCone([0, -72, -126], [0, -98, -120], 6, 5),
    new RoundCone([16, -58, -130], [48, -58, -126], 7, 5),
    new Sphere([16, -66, -116], 6),
  ], 3);
  const l4 = new Union([
    new EllipticDisc([0, -19.1, -150.7], [0, -13.7, -177.2], 24, 17, [1, 0, 0], 4),
    new RoundCone([14, -34, -164], [16, -52, -163], 6, 5),
    new RoundCone([16, -52, -163], [3, -62, -160], 5, 5),
    new RoundCone([0, -62, -160], [0, -90, -158], 6, 5),
    new RoundCone([16, -48, -165], [42, -50, -163], 5, 4),
    new Sphere([16, -56, -150], 5.5),
  ], 3);
  return (x, y, z) => Math.min(l5.eval(x, y, z), l4.eval(x, y, z));
}

export function pelvisHalf() {
  const hb = hipBone(), sc = sacrumHalf(), lu = lumbarHalf();
  const fo = (x, y, z) => Math.min(hb(x, y, z), sc(x, y, z), lu(x, y, z));
  const H = HIP_C;
  const cortex = (x, y, z) => {
    const r = Math.hypot(x - H[0], y - H[1], z - H[2]);
    const sub = 1 - smoothstep(ACET_R + 1, ACET_R + 6, r);      // dense acetabular roof (sourcil)
    const vert = z < -100 && Math.abs(x) < 28 && y > -50 ? 0.4 : 0; // thin vertebral shells
    return 1.15 + 1.7 * sub - vert;
  };
  return { o: fo, i: (x, y, z) => fo(x, y, z) + cortex(x, y, z) };
}
export const PELVIS_BOX = [[0, -112, -196], [152, 70, 96]];
