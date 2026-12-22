// Geometric image and reduction checks (ground truth from the 3D model).
import * as THREE from 'three';
import { NECK_AX, HEAD_R, shaftAxis } from './femur.js';
import { M4 } from './pose.js';
import { v3 } from './sdf.js';
import { fracture } from './fractures.js';

const R2D = 180 / Math.PI;
const S_F = v3.norm(v3.sub(shaftAxis(150), shaftAxis(45)));      // proximal shaft axis
export const NCCD_F = v3.norm(v3.cross(S_F, NECK_AX));            // normal of the neck-shaft plane (≈ anterior)
export const LAT_F = v3.norm(v3.cross(NECK_AX, NCCD_F));          // ⟂ neck within that plane (inferior)
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const acosd = (x) => Math.acos(Math.min(1, Math.abs(x))) * R2D;

// quality of the current projection for the proximal femur
export function viewMetrics(geo, poses) {
  const P = poses.prox;
  const b = geo.b;
  const n = V(M4.dir(P, NECK_AX)).normalize();
  const c = V(M4.dir(P, NCCD_F)).normalize();
  const l = V(M4.dir(P, LAT_F)).normalize();
  const angAP = acosd(b.dot(c));      // 0° = beam ⟂ neck-shaft plane (true AP of the neck)
  const angAX = acosd(b.dot(l));      // 0° = beam in that plane and ⟂ neck (true axial)
  const neckTilt = 90 - acosd(b.dot(n));
  const head = V(M4.apply(P, [0, 0, 0]));
  const t = head.clone().sub(geo.src).dot(b);
  const onDet = geo.src.clone().addScaledVector(head.clone().sub(geo.src), geo.sid / t);
  const off = onDet.sub(geo.det);
  const headOff = Math.hypot(off.dot(geo.u), off.dot(geo.v)) / geo.half;
  const vertical = acosd(b.y);
  return { kind: vertical < 45 ? 'ap' : 'ax', angAP, angAX, neckTilt, headOff, mag: geo.sid / t, sod: t, inField: headOff < 0.95 };
}

// relative position of the shaft fragment in the frame of the head-neck fragment;
// displacements are measured at the fracture (point pc of the fracture model fx)
export function reductionMetrics(poses, fx) {
  const R = M4.mul(M4.inv(poses.prox), poses.shaft);
  const s = M4.dir(R, S_F);
  const varus = (Math.atan2(S_F[0], S_F[2]) - Math.atan2(s[0], s[2])) * R2D;
  const antecurv = (Math.atan2(S_F[1], S_F[2]) - Math.atan2(s[1], s[2])) * R2D;
  const xr = v3.norm(v3.sub([1, 0, 0], v3.mul(S_F, S_F[0])));
  let x2 = M4.dir(R, [1, 0, 0]);
  x2 = v3.norm(v3.sub(x2, v3.mul(s, v3.dot(x2, s))));
  const rot = -Math.atan2(v3.dot(v3.cross(xr, x2), s), v3.dot(xr, x2)) * R2D; // + = shaft externally rotated
  const pc = fracture(fx).pc;
  const d = v3.sub(M4.apply(R, pc), pc);
  return { varus, ccd: 130 - varus, antecurv, rot, medial: -d[0], sag: -d[1], short: -d[2] };
}

// blade / guide-wire position in the femoral head
export function implantMetrics(implant, poses) {
  const pts = implant.points();
  const st = implant.state;
  const res = { nail: st.nail, nailKind: st.nailKind, lock: st.lock >= 0.999, wire1: st.wire1 > 0.001, entry: { ml: st.entryML || 0, ap: st.entryAP || 0 }, cement: st.cement || 0 };
  if (st.wire1 > 0.001 && st.nail < 0.999) res.w1 = implant.w1Status();
  const R = M4.mul(M4.inv(poses.prox), poses.shaft);
  if (pts.nailTop && st.nail > 0.98) {
    const top = M4.apply(R, pts.nailTop.toArray());
    res.topBelowGT = top[2] - -5; // + = below the tip of the greater trochanter
  }
  const tipF = pts.bladeTip || pts.wireTip;
  if (!tipF) return res;
  const tip = M4.apply(R, tipF.toArray());
  const apex = v3.mul(NECK_AX, -HEAD_R);
  const d = v3.sub(tip, apex);
  const dAP = v3.len(v3.sub(d, v3.mul(NCCD_F, v3.dot(d, NCCD_F))));
  const dLAT = v3.len(v3.sub(d, v3.mul(LAT_F, v3.dot(d, LAT_F))));
  res.what = pts.bladeTip ? 'Klinge' : 'Führungsdraht';
  res.tad = dAP + dLAT;
  res.inf = v3.dot(tip, LAT_F);     // + = inferior (AP)
  res.ant = v3.dot(tip, NCCD_F);    // + = anterior (axial)
  res.sub = HEAD_R - v3.len(tip);   // distance to the subchondral bone
  res.inHead = v3.dot(tip, v3.mul(NECK_AX, -1)) > -20;
  return res;
}

export const zoneAP = (inf) => (inf > 7 ? 'inferior' : inf < -7 ? 'superior' : 'zentral');
export const zoneLAT = (ant) => (ant > 7 ? 'anterior' : ant < -7 ? 'posterior' : 'zentral');
