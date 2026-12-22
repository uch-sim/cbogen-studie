// Registry of all meshes generated from signed distance functions.
// Each job yields one closed triangle mesh in its own local frame.
import { polygonize } from './mesher.js';
import { femurPart, femurBox, FEMUR_BOX, patellaOuter, PATELLA_BOX, tibiaOuter, tibCortex, TIBIA_BOX, fibulaOuter, fibCortex, FIBULA_BOX } from './femur.js';
import { pelvisHalf, PELVIS_BOX } from './pelvis.js';
import { skinSDF, SKIN_BOX } from './body.js';
import { nailSDF, nailBox, bladeSDF, BLADE_BOX, screwSDF, SCREW_BOX, pusherSDF, PUSHER_BOX } from './implantsdf.js';
import { cementJob } from './cement.js';
import { fracture } from './fractures.js';
import { registerCustom } from './customfx.js';

const withInner = (fo, cortex) => (x, y, z) => fo(x, y, z) + cortex(x, y, z);
// fragment meshes of the injured femur: they depend on the fracture model (params.fx)
const fxJob = (frag, k, h, boxKey = frag) => (p = {}) => ({ f: femurPart(frag, p.fx)[k], box: femurBox(boxKey, p.fx), h });
export const FX_JOBS = ['prox.o', 'prox.i', 'prox.t', 'prox.c', 'lt.o', 'lt.i', 'lt.t', 'shaft.o', 'shaft.i', 'shaft.c', 'shaft.t'];
// the fragment meshes one fracture model needs
export function fractureJobs(fx) {
  const P = fracture(fx).parts, out = ['prox.o', 'prox.i', 'prox.t', 'shaft.o', 'shaft.i', 'shaft.c'];
  if (P.proxCanal) out.push('prox.c');
  if (P.shaftTrab) out.push('shaft.t');
  if (P.lt) out.push('lt.o', 'lt.i', 'lt.t');
  return out;
}

export const JOBS = {
  'prox.o': fxJob('prox', 'o', 1.1),
  'prox.i': fxJob('prox', 'i', 1.1),
  'prox.t': fxJob('prox', 't', 1.2),
  'prox.c': fxJob('prox', 'c', 1.6),
  'lt.o': fxJob('lt', 'o', 1.0),
  'lt.i': fxJob('lt', 'i', 1.0),
  'lt.t': fxJob('lt', 't', 1.2),
  'shaft.o': fxJob('shaft', 'o', 1.4),
  'shaft.i': fxJob('shaft', 'i', 1.4),
  'shaft.c': fxJob('shaft', 'c', 1.6),
  'shaft.t': fxJob('shaft', 't', 1.2, 'shaftTrab'),
  'femur.o': () => ({ f: femurPart('intact').o, box: FEMUR_BOX.intact, h: 2.3 }),
  'femur.i': () => ({ f: femurPart('intact').i, box: FEMUR_BOX.intact, h: 2.3 }),
  'femur.c': () => ({ f: femurPart('intact').c, box: FEMUR_BOX.intact, h: 2.6 }),
  'patella.o': () => ({ f: patellaOuter(), box: PATELLA_BOX, h: 1.2 }),
  'patella.i': () => ({ f: withInner(patellaOuter(), () => 1.3), box: PATELLA_BOX, h: 1.2 }),
  'tibia.o': () => ({ f: tibiaOuter(), box: TIBIA_BOX, h: 2.4 }),
  'tibia.i': () => ({ f: withInner(tibiaOuter(), tibCortex), box: TIBIA_BOX, h: 2.4 }),
  'fibula.o': () => ({ f: fibulaOuter(), box: FIBULA_BOX, h: 1.9 }),
  'fibula.i': () => ({ f: withInner(fibulaOuter(), fibCortex), box: FIBULA_BOX, h: 1.9 }),
  'pelvis.o': () => ({ f: pelvisHalf().o, box: PELVIS_BOX, h: 1.7, openMinX: true }),
  'pelvis.i': () => ({ f: pelvisHalf().i, box: PELVIS_BOX, h: 1.7, openMinX: true }),
  'skin': () => ({ f: skinSDF(), box: SKIN_BOX, h: 7 }),
  'nail': () => ({ f: nailSDF('short'), box: nailBox('short'), h: 0.7 }),
  'nailLong': () => ({ f: nailSDF('long'), box: nailBox('long'), h: 0.7 }),
  'blade': () => ({ f: bladeSDF(), box: BLADE_BOX, h: 0.55 }),
  'screw': () => ({ f: screwSDF(), box: SCREW_BOX, h: 0.45 }),
  'pusher': () => ({ f: pusherSDF(), box: PUSHER_BOX, h: 0.9 }),
};

// meshes made on demand during the operation (not part of the start-up set)
export const DYNAMIC = {
  'cement': (p) => cementJob(p),
};

// rough relative cost, used to schedule the big jobs first
export const COST = { skin: 9, 'pelvis.o': 8, 'pelvis.i': 8, 'shaft.o': 5, 'shaft.i': 6, 'shaft.c': 4, 'femur.o': 3, 'femur.i': 3, 'femur.c': 2, 'prox.o': 2, 'prox.i': 2, nailLong: 2 };

export function runJob(name, params) {
  // a patient-specific model travels as its parameters (workers have their own registry)
  if (params && params.cp) registerCustom(params.cp);
  const j = (JOBS[name] || DYNAMIC[name])(params);
  const p = j.h * 2.5;
  const bmin = [j.openMinX ? j.box[0][0] : j.box[0][0] - p, j.box[0][1] - p, j.box[0][2] - p];
  const bmax = [j.box[1][0] + p, j.box[1][1] + p, j.box[1][2] + p];
  return polygonize(j.f, bmin, bmax, j.h);
}
