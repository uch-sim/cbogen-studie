// Patient-specific fracture model from a few measurements (read off uploaded
// X-rays / CT images, by hand or by Claude): builds a full fracture model in
// the same shape as the presets in fractures.js and registers it there under
// an id derived from its parameters. Parametric, not a reconstruction: the
// procedural femur stays, only the fracture line and the displacement follow
// the case. Pure math (no THREE): mesh workers register the same model from
// the parameters they are sent (parts.js).
import { FRACTURES } from './fractures.js';
import { femurOuter, shaftAxis } from './femur.js';
import { smin, wobble } from './sdf.js';
import { legMatrix } from './pose.js';
import { penetrationAt } from './fragphys.js';

// parameters (femur frame F: heights in mm distal of the head centre along the
// femoral axis; greater-trochanter tip ≈ 0–5, lesser trochanter ≈ 60–65,
// vastus ridge ≈ 80–85, subtrochanteric zone to ≈ 115)
export const CUSTOM_FIELDS = [
  { k: 'zLat', label: 'Frakturlinie lateral (Austritt, mm unter Kopfzentrum)', min: 10, max: 160, step: 1, unit: 'mm', group: 'Frakturverlauf' },
  { k: 'zMed', label: 'Frakturlinie medial (Austritt, mm unter Kopfzentrum)', min: 30, max: 150, step: 1, unit: 'mm', group: 'Frakturverlauf' },
  { k: 'short', label: 'Verkürzung', min: 0, max: 35, step: 0.5, unit: 'mm', group: 'Dislokation (Ausgangslage)' },
  { k: 'med', label: 'Schaft nach medial versetzt (− lateral)', min: -10, max: 20, step: 0.5, unit: 'mm', group: 'Dislokation (Ausgangslage)' },
  { k: 'dorsal', label: 'Schaft nach dorsal durchgehängt', min: 0, max: 15, step: 0.5, unit: 'mm', group: 'Dislokation (Ausgangslage)' },
  { k: 'abd', label: 'Abduktion/Varus des proximalen Fragments', min: -10, max: 30, step: 0.5, unit: '°', group: 'Dislokation (Ausgangslage)' },
  { k: 'flex', label: 'Flexion des proximalen Fragments', min: -10, max: 30, step: 0.5, unit: '°', group: 'Dislokation (Ausgangslage)' },
  { k: 'erProx', label: 'Außenrotation des proximalen Fragments', min: -10, max: 40, step: 1, unit: '°', group: 'Rotation' },
  { k: 'erLeg', label: 'Außenrotation des Beins (Ausgangslage)', min: -10, max: 45, step: 1, unit: '°', group: 'Rotation' },
  { k: 'addLeg', label: 'Adduktion des Beins (Ausgangslage)', min: -5, max: 15, step: 0.5, unit: '°', group: 'Rotation' },
];

export const CUSTOM_DEFAULT = {
  label: 'Eigener Fall', ao: '', note: '',
  zLat: 84, zMed: 50, lt: false,
  short: 15, med: 8, dorsal: 5, abd: 12, flex: 8, erProx: 10, erLeg: 25, addLeg: 5,
};

// worked example from the images uploaded on 2026-12-07 (left side): reverse
// oblique intertrochanteric fracture with a long lateral spike on the
// proximal fragment, separate lesser trochanter, shaft shortened and
// medialised (estimated from BÜS with 25 mm ball, coronal/axial CT, 3D)
export const CUSTOM_EXAMPLE = {
  label: 'Beispielfall 07.12.', ao: '31A3.3',
  note: 'Intertrochantäre Fraktur links, reverse oblique mit langem lateralem Spieß am proximalen Fragment und separatem Trochanter minor; Schaft verkürzt und nach medial gezogen, proximales Fragment abduziert, leicht flektiert und außenrotiert. Werte geschätzt aus BÜS (Planungskugel 25 mm), koronarem und axialem CT und 3D-Rekonstruktion.',
  zLat: 100, zMed: 48, lt: true,
  short: 18, med: 8, dorsal: 5, abd: 15, flex: 10, erProx: 15, erLeg: 25, addLeg: 5,
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (v, d) => (Number.isFinite(+v) ? +v : d);

// parameters cleaned to the allowed ranges (input may come from Claude)
export function sanitize(cp) {
  const o = { ...CUSTOM_DEFAULT };
  for (const f of CUSTOM_FIELDS) o[f.k] = clamp(num(cp?.[f.k], CUSTOM_DEFAULT[f.k]), f.min, f.max);
  o.lt = !!cp?.lt;
  for (const k of ['label', 'ao', 'note']) o[k] = typeof cp?.[k] === 'string' ? cp[k].slice(0, k === 'note' ? 800 : 60) : CUSTOM_DEFAULT[k];
  return o;
}

// fracture family: decides how the fragments behave (who holds the proximal
// fragment, which aids reduce it) – same split as the presets
export function familyOf(cp) {
  if (Math.min(cp.zLat, cp.zMed) >= 80) return 'subtroch';
  if (cp.zLat > cp.zMed + 4) return 'reverse';
  return 'pertroch';
}
export const FAMILY_TXT = {
  pertroch: 'pertrochantär (Frakturlinie von lateral-proximal nach medial-distal)',
  reverse: 'intertrochantär reverse oblique (lateral distal, medial proximal)',
  subtroch: 'subtrochantär',
};
// the lesser-trochanter fragment needs the fracture to pass above it medially
export const ltPossible = (cp) => familyOf(cp) !== 'subtroch' && cp.zMed <= 58;

// bone surface along x at height z (on the shaft axis' y)
let FO = null;
function surfaceX(z, fromLateral) {
  FO = FO || femurOuter();
  const y = shaftAxis(Math.max(z, 35))[1];
  if (fromLateral) { for (let x = 100; x > -10; x -= 0.5) if (FO(x, y, z) < 0) return x; return 60; }
  for (let x = -60; x < 80; x += 0.5) if (FO(x, y, z) < 0) return x; return 20;
}

const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
export const customId = (cp) => 'cu' + hash(JSON.stringify(sanitize(cp)));

function build(cp, id) {
  const fam = familyOf(cp);
  const lt = cp.lt && ltPossible(cp);
  const zL = cp.zLat, zM = cp.zMed, zMid = (zL + zM) / 2;
  const L = [surfaceX(zL, true), 0, zL], M = [surfaceX(zM, false), 0, zM];
  // plane through both exit points, perpendicular to the frontal plane; the
  // head centre lies on its negative (proximal) side
  let nx = zM - zL, nz = -(M[0] - L[0]);
  const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
  if (nx * (0 - L[0]) + nz * (0 - L[2]) > 0) { nx = -nx; nz = -nz; }
  const plane = (x, y, z) => nx * (x - L[0]) + nz * (z - L[2]);
  // reverse obliquity: medially the line turns transverse at its medial exit,
  // so the plane does not run on up through the neck (as in 31A3.1)
  const main = zL > zM + 4
    ? (x, y, z) => smin(plane(x, y, z), z - zM, 8) + 1.5 * wobble(x, y, z, 4.1)
    : (x, y, z) => plane(x, y, z) + 1.6 * wobble(x, y, z, 1.3);
  const ltLine = (x, y, z) => { const n = [0.85, 0.45, 0.36], l = Math.hypot(...n); return (n[0] * (x - 22) + n[1] * (y + 10) + n[2] * (z - 90)) / l; };

  const zTop = Math.max(zL, zM) + 14, zBot = Math.max(10, Math.min(zL, zM) - 14);
  const box = { prox: [[-27, -44, -27], [77, 31, zTop]], shaft: [[-50, -48, zBot], [76, 40, 444]] };
  if (zBot < 92) box.shaftTrab = [[0, -38, zBot], [66, 10, 92]];
  if (lt) box.lt = [[6, -44, 34], [52, 8, 106]];

  // kinematics: where the deformity comes from and what corrects it
  const K = { short: cp.short, med: cp.med, kSag: 0.8, sagU: 0, cRot: 0.45, cAdd: 0.35, varU: 0, flexU: 0, kP: 0, kM: 0 };
  const REF = { T: clamp(cp.short + 3, 6, 28), R: -12, A: 10, L: 0, P: 0, M: 0 };
  REF.L = Math.min(6, cp.dorsal / K.kSag);
  K.sagU = Math.max(0, cp.dorsal - K.kSag * REF.L);
  let aids = null, dofs = ['T', 'R', 'A', 'L'], cerclage;
  if (fam === 'pertroch') {
    // the head-neck fragment follows the leg: traction corrects varus and flexion
    K.varU = cp.abd; K.flexU = cp.flex;
  } else {
    // held by the muscles: the leg barely moves it, the ball-spike pushers do
    Object.assign(K, fam === 'reverse' ? { cRot: 0.25, cAdd: 0.15, kP: 1.0, kM: 0.9 } : { cRot: 0.08, cAdd: 0.05, kP: 1.1, kM: 1.0 });
    const vu = fam === 'reverse' ? clamp(cp.abd * 0.25, 0, 3) : 0, fu = fam === 'reverse' ? clamp(cp.flex * 0.2, 0, 2) : 0;
    REF.M = clamp((cp.abd - vu) / K.kM, 0, 25); K.varU = cp.abd - K.kM * REF.M;
    REF.P = clamp((cp.flex - fu) / K.kP, 0, 25); K.flexU = cp.flex - K.kP * REF.P;
    REF.R = -12 + cp.erProx;
    dofs = ['T', 'R', 'A', 'L', 'P', 'M'];
    const zP = Math.max(zM, zMid - 16);
    aids = {
      P: { from: [shaftAxis(zP)[0], -5, zP], dir: [0, 1, 0], out: [0.3, 1, 0.05], label: 'Kugelspieß von ventral auf das proximale Fragment (gegen die Flexion)' },
      M: { from: [shaftAxis(zMid)[0] - 1.5, -4, zMid], dir: [1, 0, 0], out: [1, 0.25, 0.05], label: 'Kugelspieß von lateral auf das proximale Fragment (gegen die Abduktion)' },
    };
    if (fam === 'subtroch') cerclage = { z: zMid, half: Math.max(12, Math.abs(zL - zM) / 2), ang: 0.75 };
  }
  const INIT = { T: 0, R: cp.erLeg, A: cp.addLeg, L: 0, P: 0, M: 0 };
  const pc = fam === 'pertroch' ? [M[0] + 6, -6, zM - 2] : [shaftAxis(zMid)[0], -5, zMid];
  const long = fam !== 'pertroch' || Math.max(zL, zM) > 75;
  const code = cp.ao || { pertroch: '31A1/A2', reverse: '31A3', subtroch: '32' }[fam];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r = (v) => Math.round(v);
  const defo = `Verkürzung ${r(cp.short)} mm, Schaft ${cp.med >= 0 ? r(cp.med) + ' mm medial' : r(-cp.med) + ' mm lateral'}, ${r(cp.dorsal)} mm dorsal; proximales Fragment ${r(cp.abd)}° abduziert, ${r(cp.flex)}° flektiert`;
  const redNote = fam === 'pertroch'
    ? `Eigener Fall (${FAMILY_TXT[fam]}). Ausgangslage: ${defo}, Bein ${r(cp.erLeg)}° außenrotiert. Das Kopf-Hals-Fragment folgt dem Bein: Zug, Innenrotation und Adduktion reponieren.`
    : `Eigener Fall (${FAMILY_TXT[fam]}). Ausgangslage: ${defo}, ${r(cp.erProx)}° außenrotiert. Zug stellt nur die Länge her: Kugelspieß von ventral gegen die Flexion, von lateral gegen die Abduktion${fam === 'subtroch' ? ', Zerklage zum Halten' : ''}. Die Beinrotation an das proximale Fragment anpassen.`;
  return {
    id, code, custom: true, cp: { ...cp }, family: fam,
    title: `Eigener Fall · ${cp.label}`,
    head: `Eigener Fall: ${cp.label}${cp.ao ? ' (' + cp.ao + ')' : ''} – parametrisches Modell, linkes Femur`,
    main, lt: lt ? (x, y, z) => ltLine(x, y, z) + 1.3 * wobble(x, y, z, 2.9) : null,
    parts: { lt, proxCanal: Math.max(zL, zM) > 100, shaftTrab: zBot < 92 },
    box, INIT, REF, dofs, kin: K, pc,
    ...(lt ? { ltPose: { off: [-5, -4, -10], c: [26, -22, 66], rx: 15, ry: -10 } } : {}),
    ...(cerclage ? { cerclage } : {}),
    nail: long ? 'long' : 'short', need: fam === 'subtroch' ? 'long!' : long ? 'long' : 'short',
    aids, redNote,
    learn: `<h3>Eigener Fall: ${esc(cp.label)}${cp.ao ? ' · ' + esc(cp.ao) : ''}</h3>
    <ul>
      <li><b>Typ im Modell:</b> ${FAMILY_TXT[fam]}${lt ? ', separates Trochanter-minor-Fragment' : ''}.</li>
      <li><b>Frakturlinie:</b> lateral ${r(zL)} mm, medial ${r(zM)} mm unter dem Kopfzentrum.</li>
      <li><b>Ausgangslage:</b> ${defo}; Bein ${r(cp.erLeg)}° außenrotiert, ${r(cp.addLeg)}° adduziert.</li>
      ${cp.note ? `<li><b>Befund:</b> ${esc(cp.note)}</li>` : ''}
      <li><b>Grenzen:</b> parametrisches Modell auf dem Standard-Femur – Frakturverlauf und Fehlstellung folgen dem Fall, Knochenform, Trümmerzonen und kleine Fragmente nicht.</li>
    </ul>`,
    src: ['Eigene Bilddaten (parametrische Näherung)'],
  };
}

// The measured angles and displacements come from one real configuration, but
// on the standard femur they need not fit the fracture plane exactly: the
// fragments may overlap in the starting position. Keep the angles (what the
// images show best) and change the shaft's displacement by the least amount
// that brings the fragments into contact: less shortening, another medial
// shift, or more dorsal sag (weighted half – hardly visible on an a.p. image,
// and how a shortened trochanteric fracture really telescopes).
function fitContact(F) {
  const K = F.kin, RF = F.REF, I = F.INIT;
  const prox = legMatrix(RF.A + K.cAdd * (I.A - RF.A) - (K.varU + K.kM * RF.M), RF.R + K.cRot * (I.R - RF.R), [0, 0, 0], K.flexU + K.kP * RF.P);
  const sag0 = -K.kSag * RF.L - K.sagU;
  const worst = (ds, dm, dd) => penetrationAt(F.id, legMatrix(I.A, I.R, [-(K.med + dm), sag0 - dd, -(K.short - ds)]), prox).worst;
  if (worst(0, 0, 0) < 0.5) return;
  const cand = [];
  for (let ds = 0; ds <= K.short + 1e-9; ds += 2) for (let dm = -8; dm <= 12; dm += 2) for (let dd = 0; dd <= 20; dd += 2) cand.push([ds + Math.abs(dm) + 0.5 * dd, ds, dm, dd]);
  cand.sort((a, b) => a[0] - b[0]);
  for (const [, ds, dm, dd] of cand) {
    if (worst(ds, dm, dd) >= 0.5) continue;
    const r = Math.round, dors0 = -sag0;
    F.fit = { short: [K.short, K.short - ds], med: [K.med, K.med + dm], dorsal: [dors0, dors0 + dd] };
    K.short -= ds; K.med += dm; K.sagU += dd;
    const parts = [];
    if (ds) parts.push(`Verkürzung ${r(F.fit.short[0])} → ${r(F.fit.short[1])} mm`);
    if (dm) parts.push(`Medialisierung ${r(F.fit.med[0])} → ${r(F.fit.med[1])} mm`);
    if (dd) parts.push(`dorsales Durchhängen ${r(F.fit.dorsal[0])} → ${r(F.fit.dorsal[1])} mm`);
    F.fit.text = `Angepasst, damit sich die Fragmente im Modell nicht durchdringen: ${parts.join(', ')} (Winkel wie gemessen).`;
    F.redNote += ' ' + F.fit.text;
    F.learn = F.learn.replace('</ul>', `<li><b>Anpassung:</b> ${F.fit.text}</li></ul>`);
    return;
  }
  // nothing within reach: the fragment physics will tilt the head-neck fragment instead
}

// registers the model for these parameters (idempotent) and returns its id;
// fit: also make the starting position consistent (main thread only – the
// mesh workers need the geometry, not the kinematics)
export function registerCustom(raw, { fit = false } = {}) {
  const cp = sanitize(raw);
  const id = customId(cp);
  if (!FRACTURES[id]) FRACTURES[id] = build(cp, id);
  if (fit && !FRACTURES[id].fitted) { FRACTURES[id].fitted = true; fitContact(FRACTURES[id]); }
  return id;
}
