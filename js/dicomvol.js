// Reads a dropped folder of DICOM files (one CT series) into a Hounsfield
// volume, with a Protected-Health-Information check on the headers before
// anything is used. Everything here runs in the browser; the files never
// leave the machine. Pure module, no THREE, no UI.
import dicomParser from 'dicom-parser';

// Tags that can carry a real person's identity. Checked on every file (not
// just the first), since some exporters only strip some of them, or only
// on some slices.
export const PHI_TAGS = [
  ['x00100010', 'Patientenname'],
  ['x00100020', 'Patienten-ID'],
  ['x00100030', 'Geburtsdatum'],
  ['x00101040', 'Adresse'],
  ['x00080090', 'Zuweisender Arzt'],
  ['x00081070', 'Bedienername'],
  ['x00080080', 'Institution'],
  ['x00081010', 'Gerätestation'],
];

const UNSUPPORTED_TS = {
  '1.2.840.10008.1.2.4': 'JPEG (komprimiert)',
  '1.2.840.10008.1.2.5': 'RLE (komprimiert)',
};
function tsLabel(ts) {
  if (!ts) return null;
  if (ts === '1.2.840.10008.1.2' || ts === '1.2.840.10008.1.2.1' || ts === '1.2.840.10008.1.2.1.99') return null; // supported, uncompressed
  for (const k of Object.keys(UNSUPPORTED_TS)) if (ts.startsWith(k)) return UNSUPPORTED_TS[k];
  return 'unbekannte Transfer-Syntax ' + ts;
}

function nums(str) { return (str || '').split('\\').map(Number); }
function v3sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function v3len(a) { return Math.hypot(a[0], a[1], a[2]); }
function v3norm(a) { const l = v3len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function v3cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

// One DICOM file -> { ds, meta } or throws with a user-facing message.
function readOne(name, bytes) {
  let ds;
  try { ds = dicomParser.parseDicom(bytes); }
  catch (e) { throw new Error(`${name}: lässt sich nicht als DICOM lesen (${e.message || e})`); }
  const modality = ds.string('x00080060');
  const ts = ds.string('x00020010');
  const bad = tsLabel(ts);
  if (bad) throw new Error(`${name}: ${bad} wird nicht unterstützt – bitte unkomprimiert (Explicit/Implicit VR) exportieren.`);
  const rows = ds.uint16('x00280010'), cols = ds.uint16('x00280011');
  if (!rows || !cols) throw new Error(`${name}: keine Bilddaten (Rows/Columns fehlen) – ist das eine Bildserie?`);
  const bitsAlloc = ds.uint16('x00280100') || 16;
  const signed = (ds.uint16('x00280103') || 0) === 1;
  const slope = parseFloat(ds.string('x00281053') || '1') || 1;
  const intercept = parseFloat(ds.string('x00281052') || '0') || 0;
  const pe = ds.elements.x7fe00010;
  if (!pe) throw new Error(`${name}: keine Pixeldaten.`);
  const off = ds.byteArray.byteOffset + pe.dataOffset; // dataOffset is relative to ds.byteArray, which may itself be a buffer slice
  let raw;
  if (bitsAlloc <= 8) raw = signed ? new Int8Array(ds.byteArray.buffer, off, rows * cols) : new Uint8Array(ds.byteArray.buffer, off, rows * cols);
  else raw = signed ? new Int16Array(ds.byteArray.buffer, off, rows * cols) : new Uint16Array(ds.byteArray.buffer, off, rows * cols);
  const hu = new Float32Array(rows * cols);
  for (let i = 0; i < hu.length; i++) hu[i] = raw[i] * slope + intercept;

  const pos = nums(ds.string('x00200032'));
  const ori = nums(ds.string('x00200037'));
  const sp = nums(ds.string('x00280030')); // [rowSpacing, colSpacing]
  const phi = [];
  for (const [tag, label] of PHI_TAGS) { const val = ds.string(tag); if (val && val.trim()) phi.push({ tag, label, value: val.trim() }); }

  return {
    name, modality, rows, cols, hu, phi,
    rowSpacing: sp[0] || 1, colSpacing: sp[1] || 1,
    sliceThickness: parseFloat(ds.string('x00180050') || '0') || null,
    pos: pos.length === 3 ? pos : null,
    rowCos: ori.length === 6 ? [ori[0], ori[1], ori[2]] : null,
    colCos: ori.length === 6 ? [ori[3], ori[4], ori[5]] : null,
    seriesUID: ds.string('x0020000e') || '(ohne Serien-UID)',
    instance: parseInt(ds.string('x00200013') || '0', 10) || 0,
  };
}

// files: array of {name, bytes: Uint8Array}. Returns { series: [...] } where
// each series has .slices (parsed, unsorted) — call buildVolume on the one
// the user/caller picks (normally the one with the most CT slices).
export function readFiles(files) {
  const series = new Map(); // seriesUID -> { slices: [...] }
  const skipped = [];
  for (const f of files) {
    let s;
    try { s = readOne(f.name, f.bytes); }
    catch (e) { skipped.push(e.message || String(e)); continue; }
    if (s.modality !== 'CT') { skipped.push(`${f.name}: Modalität "${s.modality}" (keine CT) – übersprungen.`); continue; }
    if (!series.has(s.seriesUID)) series.set(s.seriesUID, []);
    series.get(s.seriesUID).push(s);
  }
  const out = [...series.entries()].map(([uid, slices]) => ({ uid, slices })).sort((a, b) => b.slices.length - a.slices.length);
  return { series: out, skipped };
}

// Turns one series' slices into a Hounsfield volume with the affine to true
// DICOM patient (LPS) millimetres: P = origin + x*rowCos + y*colCos + z*sliceDir,
// where (x,y,z) are the "local" pseudo-mm coordinates i*colSpacing, j*rowSpacing,
// k*sliceSpacing used for sampling below (metrically correct, just not yet
// rotated/translated into patient space).
export function buildVolume(slices) {
  const withPos = slices.filter((s) => s.pos && s.rowCos);
  if (withPos.length < 2) throw new Error('Zu wenige Schichten mit Positionsangabe (ImagePositionPatient/ImageOrientationPatient fehlt) – keine zusammenhängende Serie.');
  const rowCos = v3norm(withPos[0].rowCos), colCos = v3norm(withPos[0].colCos);
  const geomNormal = v3norm(v3cross(rowCos, colCos));
  withPos.sort((a, b) => (a.pos[0] * geomNormal[0] + a.pos[1] * geomNormal[1] + a.pos[2] * geomNormal[2]) - (b.pos[0] * geomNormal[0] + b.pos[1] * geomNormal[1] + b.pos[2] * geomNormal[2]));

  const rows = withPos[0].rows, cols = withPos[0].cols;
  const warnings = [];
  for (const s of withPos) if (s.rows !== rows || s.cols !== cols) throw new Error('Schichten haben unterschiedliche Bildgröße – keine einheitliche Serie.');

  const gaps = [];
  for (let k = 1; k < withPos.length; k++) gaps.push(v3len(v3sub(withPos[k].pos, withPos[k - 1].pos)));
  const sliceSpacing = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)] || withPos[0].sliceThickness || 1;
  const uneven = gaps.some((g) => Math.abs(g - sliceSpacing) > 0.25);
  if (uneven) warnings.push('Schichtabstände sind nicht ganz gleichmäßig – das Volumen nähert sie an einen festen Abstand an.');
  const sliceDir = v3norm(v3sub(withPos[withPos.length - 1].pos, withPos[0].pos));
  if (Math.abs(sliceDir[0] * geomNormal[0] + sliceDir[1] * geomNormal[1] + sliceDir[2] * geomNormal[2]) < 0.98) warnings.push('Mögliche Gantry-Kippung erkannt – die Rekonstruktion ist dann nur angenähert.');

  const colSpacing = withPos[0].colSpacing, rowSpacing = withPos[0].rowSpacing;
  const nx = cols, ny = rows, nz = withPos.length;
  const data = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) data.set(withPos[k].hu, k * nx * ny);

  const phi = [];
  const seen = new Set();
  for (const s of slices) for (const p of s.phi) { const key = p.tag + ':' + p.value; if (!seen.has(key)) { seen.add(key); phi.push(p); } }

  return {
    nx, ny, nz, colSpacing, rowSpacing, sliceSpacing, rowCos, colCos, sliceDir,
    origin: withPos[0].pos, data, warnings, phi, nSlices: withPos.length,
  };
}

// trilinear HU sample at local pseudo-mm (x,y,z); outside the volume -> -1000 (air)
export function sampleHU(vol, x, y, z) {
  const fi = x / vol.colSpacing, fj = y / vol.rowSpacing, fk = z / vol.sliceSpacing;
  const i0 = Math.floor(fi), j0 = Math.floor(fj), k0 = Math.floor(fk);
  if (i0 < -1 || j0 < -1 || k0 < -1 || i0 > vol.nx || j0 > vol.ny || k0 > vol.nz) return -1000;
  const ti = fi - i0, tj = fj - j0, tk = fk - k0;
  const at = (i, j, k) => {
    if (i < 0 || j < 0 || k < 0 || i >= vol.nx || j >= vol.ny || k >= vol.nz) return -1000;
    return vol.data[(k * vol.ny + j) * vol.nx + i];
  };
  const c00 = at(i0, j0, k0) * (1 - ti) + at(i0 + 1, j0, k0) * ti;
  const c10 = at(i0, j0 + 1, k0) * (1 - ti) + at(i0 + 1, j0 + 1, k0) * ti;
  const c01 = at(i0, j0, k0 + 1) * (1 - ti) + at(i0 + 1, j0, k0 + 1) * ti;
  const c11 = at(i0, j0 + 1, k0 + 1) * (1 - ti) + at(i0 + 1, j0 + 1, k0 + 1) * ti;
  const c0 = c00 * (1 - tj) + c10 * tj, c1 = c01 * (1 - tj) + c11 * tj;
  return c0 * (1 - tk) + c1 * tk;
}

// local pseudo-mm (metrically correct) -> true DICOM patient (LPS) mm
export function localToPatient(vol, p) {
  const o = vol.origin, r = vol.rowCos, c = vol.colCos, s = vol.sliceDir;
  return [
    o[0] + p[0] * r[0] + p[1] * c[0] + p[2] * s[0],
    o[1] + p[0] * r[1] + p[1] * c[1] + p[2] * s[1],
    o[2] + p[0] * r[2] + p[1] * c[2] + p[2] * s[2],
  ];
}
export function localDirToPatient(vol, d) {
  const r = vol.rowCos, c = vol.colCos, s = vol.sliceDir;
  return [d[0] * r[0] + d[1] * c[0] + d[2] * s[0], d[0] * r[1] + d[1] * c[1] + d[2] * s[1], d[0] * r[2] + d[1] * c[2] + d[2] * s[2]];
}

// pseudo-SDF for the mesher: negative inside bone. grad ~ HU change per mm
// across the cortical edge; the default is a mid-range estimate for CT.
export function boneField(vol, threshold = 200, grad = 150) {
  return (x, y, z) => (threshold - sampleHU(vol, x, y, z)) / grad;
}
export function volumeBoxLocal(vol) {
  return [[0, 0, 0], [vol.nx * vol.colSpacing, vol.ny * vol.rowSpacing, vol.nz * vol.sliceSpacing]];
}
