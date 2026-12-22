// Intramedullary nail assembly.
// The entry guide wire is driven through the fragments (wirepath.js) and lives
// in the frame of the head-neck fragment, like the cement cloud in the head.
// Nail, blade guide wire, blade and locking bolt sit in the frame of the shaft
// fragment. What cannot be done in a real bone is refused with a reason
// (locks): a wire in the bone keeps its entry point until it is pulled back,
// the nail needs a wire in the shaft canal, a wire or blade in the head holds
// the aiming arm, cement fixes the blade. Short or long nail (nailKind); the
// long one needs the wire down to the distal metaphysis.
import * as THREE from 'three';
import { shaftAxis, HEAD_R } from './femur.js';
import { POROSITY } from './cement.js';
import { NAIL, NAIL_TOP, NAIL_HOLE, BLADE_DIR, BLADE_LEN, nailKind, nailBowY } from './implantsdf.js';
import { DEFAULT_FX, fracture } from './fractures.js';
import { DMU } from './drr.js';
import { implantMat, wireMat, cementMat, wireGeometry, tubeGeometry, geometryFrom } from './scene.js';
import { v3, m3 } from './sdf.js';
import { M4 } from './pose.js';
import { simulateWire, wireStatus, classify, STEP } from './wirepath.js';

const B_REF = shaftAxis(80);
const DIR = v3.norm(v3.sub(shaftAxis(200), shaftAxis(80)));
const X_REF = v3.norm(v3.sub([1, 0, 0], v3.mul(DIR, DIR[0])));
const Y_REF = v3.cross(DIR, X_REF);
const UP0 = v3.norm(v3.add(v3.mul(X_REF, Math.sin(NAIL.ml)), v3.mul(DIR, -Math.cos(NAIL.ml)))); // proximal nail axis
const TOP0 = v3.add(B_REF, v3.mul(UP0, NAIL.bendFromTop));
export const VERSION_REF = 12; // aiming-arm anteversion that centres the blade in the head (= neck anteversion)
// entry wire: starts this far before the nail-top point, is driven up to this
// depth past it (a little beyond the tip of the chosen nail); the rest of the
// wire sticks out of the patient
export const WIRE1 = { out: 60, depth: 210, len: 360 };
const WIRE1_LONG = { out: 60, depth: 372, len: 560 };
const wire1Of = (kind) => (kind === 'long' ? WIRE1_LONG : WIRE1);
export const CEMENT_MAX = 6; // ml
// which lock holds which state key
export const LOCK_OF = { entryML: 'entry', entryAP: 'entry', wire1: 'wire1', nail: 'nail', nailKind: 'kind', depth: 'aim', version: 'aim', wire2: 'wire2', blade: 'blade', bladeLen: 'bladeLen', cement: 'cement', lock: 'lock' };
export const EMPTY = { wire1: 0, nail: 0, depth: 0, version: 0, entryML: 0, entryAP: 0, wire2: 0, blade: 0, lock: 0, cement: 0 };

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

export class Implant {
  constructor(segs, drr, geos) {
    this.state = { ...EMPTY, bladeLen: 100, nailKind: 'short' };
    this.fx = DEFAULT_FX;
    this.nailGeo = { short: geos.nail, long: geos.nailLong || geos.nail };
    this.nailGeoKind = 'short';
    this.root = new THREE.Group();
    segs.shaft.g.add(this.root);
    const part = (geo, mat, dmu, parent = this.root) => {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      const vis = new THREE.Mesh(geo, mat);
      vis.castShadow = vis.receiveShadow = true;
      g.add(vis, drr.make(geo, dmu));
      g.visible = false;
      parent.add(g);
      return g;
    };
    this.nail = part(geos.nail, implantMat, DMU.ti);
    this.blade = part(geos.blade, implantMat, DMU.ti);
    this.screw = part(geos.screw, implantMat, DMU.ti);
    this.wire2 = part(wireGeometry(300), wireMat, DMU.steel);
    // entry wire and cement belong to the head-neck fragment
    this.wire1 = part(tubeGeometry([[0, 0, 0], [0, 0, 10]]), wireMat, DMU.steel, segs.prox.g);
    this.cement = part(new THREE.TetrahedronGeometry(0.1), cementMat, DMU.cement, segs.prox.g);
    this.nailM = new THREE.Matrix4();
    this.rel = { lt: M4.I(), shaft: M4.I() }; // head-neck frame -> fragment frames
    this.shaftToProx = M4.I();
    this.path = null; this.pathKey = ''; this.line = null; this.w1Key = '';
    this.eff = { ml: 0, ap: 0 };
    this.cem = { worker: null, busy: false, want: null, have: 0 };
    this.onMesh = null;
  }

  // local poses of the fragments (computePoses); only their relation matters
  setPoses(p) {
    this.rel = { lt: M4.mul(M4.inv(p.lt), p.prox), shaft: M4.mul(M4.inv(p.shaft), p.prox) };
    this.shaftToProx = M4.mul(M4.inv(p.prox), p.shaft);
    this.apply();
  }

  // a new fracture model: implants out, wire paths recomputed
  setFracture(fx) {
    this.fx = fx;
    Object.assign(this.state, EMPTY, { bladeLen: 100, nailKind: fracture(fx).nail });
    this.pathKey = ''; this.beKey = ''; this.w1Key = '';
    this.headHole = null; this.contrast = null; this.cem.leak = 0;
    this.apply();
  }
  kind() { return nailKind(this.state.nailKind); }
  run() { const w = wire1Of(this.state.nailKind); return w.out + w.depth; }

  // ---------------- entry wire ----------------
  // line of the wire in the head-neck frame: the proximal nail axis through the
  // tip of the greater trochanter; an entry offset (mm at the nail top) tilts
  // it about the future nail tip in the canal
  wire1Line() {
    const s = this.state, ml = s.entryML || 0, ap = s.entryAP || 0;
    let top = TOP0, up = UP0;
    if (ml || ap) {
      const L = this.kind().len;
      const tip = v3.add(B_REF, v3.mul(DIR, L - NAIL.bendFromTop));
      const d = v3.add(v3.mul(X_REF, ml), v3.mul(Y_REF, ap));
      const R = m3.axisAngle(v3.cross(v3.mul(DIR, -1), d), Math.atan2(Math.hypot(ml, ap), L));
      top = v3.add(tip, m3.apply(R, v3.sub(top, tip)));
      up = m3.apply(R, up);
    }
    return { top, up, start: v3.add(top, v3.mul(up, WIRE1.out)) };
  }
  ensurePath() {
    const s = this.state, r = this.rel;
    const key = this.fx + s.nailKind + [s.entryML, s.entryAP, ...r.lt, ...r.shaft].map((v) => (+v).toFixed(3)).join(',');
    if (key !== this.pathKey) {
      this.line = this.wire1Line();
      this.path = simulateWire(this.line.start, v3.mul(this.line.up, -1), { prox: M4.I(), lt: r.lt, shaft: r.shaft }, this.run(), this.fx);
      this.pathKey = key;
    }
    return this.path;
  }
  w1s() { return this.state.wire1 * this.run(); }
  w1Status() { const p = this.ensurePath(); return wireStatus(p, Math.min(this.w1s(), p.len)); }
  // the nail goes in along the wire: offset of the wire at the nail top, in the shaft frame
  effEntry() {
    this.ensurePath();
    const d = v3.sub(M4.apply(this.rel.shaft, this.line.top), TOP0);
    return { ml: v3.dot(d, X_REF), ap: v3.dot(d, Y_REF) };
  }
  buildWire1() {
    const p = this.ensurePath(), sTip = Math.min(this.w1s(), p.len);
    const key = this.pathKey + '|' + sTip.toFixed(2);
    if (key === this.w1Key) return;
    this.w1Key = key;
    const iTip = Math.max(0, Math.min(p.pts.length - 1, Math.round(sTip / STEP)));
    const L = this.line;
    const pts = [v3.add(L.start, v3.mul(L.up, Math.max(wire1Of(this.state.nailKind).len - sTip, 2)))];
    for (let i = 0; i <= iTip; i++) {
      const q = p.pts[i];
      if (i > 0 && i < iTip) {
        const a = v3.norm(v3.sub(q, p.pts[i - 1])), b = v3.norm(v3.sub(p.pts[i + 1], q));
        if (v3.dot(a, b) > 0.99995 && i % 25) continue;
      }
      pts.push(q);
    }
    if (pts.length > 2 && v3.len(v3.sub(pts[pts.length - 1], pts[pts.length - 2])) < 0.5) pts.splice(pts.length - 2, 1);
    const g = tubeGeometry(pts, 1.6, 10);
    for (const m of this.wire1.children) { if (m.geometry !== g) { const old = m.geometry; m.geometry = g; if (old !== g && !this.wire1.children.some((c) => c.geometry === old)) old.dispose(); } }
  }

  // ---------------- nail, blade wire, blade ----------------
  // nail frame N -> shaft frame F; before full insertion the nail sits back along its axis
  nailFrame(insertion = 1) {
    const s = this.state;
    const a = -s.version * Math.PI / 180;
    const x = v3.add(v3.mul(X_REF, Math.cos(a)), v3.mul(Y_REF, Math.sin(a)));
    const y = v3.cross(DIR, x);
    const o = v3.add(B_REF, v3.mul(DIR, s.depth));
    const N = new THREE.Matrix4().makeBasis(V(x), V(y), V(DIR)).setPosition(o[0], o[1], o[2]);
    const { ml, ap } = this.eff;
    const L = this.kind().len;
    if (Math.abs(ml) > 1e-3 || Math.abs(ap) > 1e-3) {
      const tip = v3.add(o, v3.mul(DIR, L - NAIL.bendFromTop));
      const d = v3.add(v3.mul(X_REF, ml), v3.mul(Y_REF, ap));
      const axis = v3.norm(v3.cross(v3.mul(DIR, -1), d));
      const ang = Math.atan2(Math.hypot(ml, ap), L);
      const R = new THREE.Matrix4().makeRotationAxis(V(axis), ang);
      N.premultiply(new THREE.Matrix4().makeTranslation(-tip[0], -tip[1], -tip[2])).premultiply(R).premultiply(new THREE.Matrix4().makeTranslation(tip[0], tip[1], tip[2]));
    }
    const back = (1 - insertion) * (L + 30);
    if (back) {
      const e = N.elements;
      N.elements[12] -= e[8] * back; N.elements[13] -= e[9] * back; N.elements[14] -= e[10] * back;
    }
    return N;
  }

  // frame with origin p and +z along dir (all in nail coordinates)
  static along(p, dir) {
    const z = V(dir).normalize();
    const h = Math.abs(z.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const x = new THREE.Vector3().crossVectors(h, z).normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    return new THREE.Matrix4().makeBasis(x, y, z).setPosition(p[0], p[1], p[2]);
  }

  bladeTipDist() {
    const s = this.state, L = s.bladeLen;
    return -(L + 70) + (L - 25 + L + 70) * s.blade;
  }
  wire2TipDist() { return -90 + (this.wire2Span || 230) * this.state.wire2; } // span 230: the wire can run ~50 mm through the head (as in the OR)
  // where the blade line enters the bone (distance from the nail hole, negative = lateral)
  bladeEntry() {
    const s = this.state;
    const key = this.fx + s.nailKind + [s.depth, s.version, this.eff.ml, this.eff.ap, ...this.shaftToProx].map((v) => (+v).toFixed(3)).join(',');
    if (key === this.beKey) return this.be;
    const N = this.nailFrame(1), T = { prox: M4.I(), lt: this.rel.lt, shaft: this.rel.shaft };
    let t = -90;
    for (; t < 30; t += 1) {
      const p = V(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, t))).applyMatrix4(N).toArray();
      if (classify(M4.apply(this.shaftToProx, p), T, this.fx).kind !== 'soft') break;
    }
    this.beKey = key; this.be = t;
    return t;
  }

  // ---------------- what can be done now ----------------
  locks() {
    const s = this.state, L = {};
    const nailIn = s.nail > 0.001;
    const w1 = this.w1Status();
    const be = this.bladeEntry();
    const w2In = s.wire2 > 0.001 && this.wire2TipDist() > be + 0.5;
    const bladeIn = s.blade > 0.001 && this.bladeTipDist() > be;
    if (nailIn) L.entry = 'Der Nagel steckt – der Eintrittspunkt ist festgelegt';
    else if (w1.inBone) L.entry = 'Der Draht steckt im Knochen – erst ganz zurückziehen, dann neu bohren';
    if (nailIn) L.wire1 = 'Der Nagel liegt über dem Draht';
    if (nailIn) L.kind = 'Der Nagel steckt – erst entfernen, dann die Länge wechseln';
    if (!nailIn) {
      if (!w1.inBone) L.nail = w1.where === 'missed' ? 'Der Draht verfehlt den Knochen – Eintrittspunkt korrigieren' : 'Erst den Führungsdraht einbringen';
      else if (w1.perf.length) L.nail = 'Der Draht hat die Kortikalis durchbohrt – zurückziehen, Reposition prüfen, neu bohren';
      else if (w1.where === 'prox' || w1.where === 'gap') L.nail = 'Den Draht erst bis in den Markraum des Schafts vorschieben';
      else if (w1.where !== 'canal') L.nail = 'Der Draht liegt nicht im Markraum – so lässt sich kein Nagel einbringen';
      else if (s.nailKind === 'long' && this.w1s() < WIRE1_LONG.out + this.kind().len - 12) L.nail = 'Für den langen Nagel den Draht bis in die distale Metaphyse vorschieben';
    }
    if (s.lock > 0.001) L.nail = 'Die Verriegelungsschraube steckt';
    if (w2In || bladeIn) { L.nail = 'Klingendraht bzw. Klinge stecken im Kopf'; L.aim = 'Der Klingendraht steckt im Knochen – erst zurückziehen'; }
    if (s.nail < 0.999) { L.wire2 = 'Erst den Nagel ganz einschieben'; L.lock = 'Erst den Nagel ganz einschieben'; }
    else if (s.blade > 0.001) L.wire2 = 'Die Klinge liegt über dem Draht';
    if (s.cement > 0.001) L.blade = 'Die Klinge ist einzementiert';
    else if (s.blade < 0.001 && this.wire2TipDist() < s.bladeLen - 25) L.blade = 'Erst den Klingendraht bis zur geplanten Klingenspitze vorschieben';
    if (s.blade > 0.001) L.bladeLen = 'Die Klinge steckt';
    if (s.blade < 0.999) L.cement = 'Erst die Klinge ganz einschlagen';
    else if (s.cement < 0.001 && !this.contrast) L.cement = 'Erst den Kontrastmittel-Test durchführen (Knopf darunter)';
    return L;
  }
  // the reduction cannot change while an implant bridges the fracture
  reductionLock() {
    const s = this.state;
    if (s.nail > 0.001) return 'Der Nagel liegt im Markraum';
    const w = this.w1Status();
    if (w.crossed) return w.where === 'extra' || w.where === 'gap' ? 'Der Führungsdraht ragt aus dem Kopf-Hals-Fragment heraus – erst zurückziehen' : 'Der Führungsdraht überbrückt die Fraktur – erst zurückziehen';
    return null;
  }

  // applies a change unless it is blocked; returns the reason if something was refused
  set(patch, force = false) {
    let why = null;
    patch = { ...patch };
    if (!force) {
      const L = this.locks();
      for (const k of Object.keys(patch)) {
        if (patch[k] === this.state[k]) continue;
        const g = LOCK_OF[k];
        if (g && L[g]) { why = why || L[g]; delete patch[k]; continue; }
        if (k === 'cement' && patch[k] < this.state.cement) { why = why || 'Eingespritzter Zement lässt sich nicht zurückholen'; delete patch[k]; }
      }
    }
    // a changed blade position needs a new contrast test
    if (('blade' in patch && patch.blade !== this.state.blade) || ('bladeLen' in patch && patch.bladeLen !== this.state.bladeLen)) this.contrast = null;
    // another nail length: the wire keeps its depth in the bone
    const sOld = this.w1s(), kindOld = this.state.nailKind;
    Object.assign(this.state, patch);
    if (this.state.nailKind !== kindOld) this.state.wire1 = Math.min(1, sOld / this.run());
    const p = this.ensurePath(), mx = p.len / this.run();
    if (this.state.wire1 > mx + 1e-6) { this.state.wire1 = mx; why = why || 'Der Draht steckt fest und lässt sich nicht weiter vorschieben'; }
    this.apply();
    return why;
  }

  apply() {
    const s = this.state;
    this.ensurePath();
    this.eff = this.effEntry();
    const N = this.nailFrame(1);
    this.nailM.copy(N);
    const put = (g, local, show) => { g.visible = show; if (show) { g.matrix.multiplyMatrices(N, local); g.matrixWorldNeedsUpdate = true; } };
    // nail slides in along the canal
    if (this.nailGeoKind !== s.nailKind) {
      const g = this.nailGeo[s.nailKind] || this.nailGeo.short;
      if (!g.boundingSphere) g.computeBoundingSphere();
      for (const m of this.nail.children) m.geometry = g;
      this.nailGeoKind = s.nailKind;
    }
    this.nail.visible = s.nail > 0.001;
    if (this.nail.visible) { this.nail.matrix.copy(this.nailFrame(s.nail)); this.nail.matrixWorldNeedsUpdate = true; }
    // entry wire (removed once the nail is in)
    this.wire1.visible = s.wire1 > 0.001 && s.nail < 0.999;
    if (this.wire1.visible) this.buildWire1();
    // blade guide wire and blade through the aiming arm
    const bOut = v3.mul(BLADE_DIR, -1);
    put(this.wire2, Implant.along(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, this.wire2TipDist())), bOut), s.wire2 > 0.001 && s.blade < 0.999);
    const bl = Implant.along(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, this.bladeTipDist())), bOut);
    bl.multiply(new THREE.Matrix4().makeScale(1, 1, s.bladeLen / BLADE_LEN));
    put(this.blade, bl, s.blade > 0.001);
    // distal locking bolt from lateral (long nail: through the lower hole)
    const lz = this.kind().locks[0], lx = s.nailKind === 'long' ? 21 : 18;
    put(this.screw, Implant.along([lx + (1 - s.lock) * 70, nailBowY(s.nailKind, lz), lz], [-1, 0, 0]), s.lock > 0.001);
    this.trackHole();
    // cement cloud in the head
    if (s.cement < 0.001) { this.cement.visible = false; this.cem.have = 0; this.cem.want = null; }
    else if (Math.abs(s.cement - this.cem.have) > 1e-6 && this.cem.want !== s.cement) { this.cem.want = s.cement; if (!this.cem.busy) this.runCement(); }
    this.cement.visible = s.cement > 0.001 && this.cem.have > 0;
  }

  // ---------------- perforation of the head, contrast test, cement leak ----------------
  // tip of the blade wire or blade in the frame of the head-neck fragment (head centre = origin)
  tipInHead() {
    const pts = this.points(), t = pts.bladeTip || pts.wireTip;
    if (!t || !this.shaftToProx) return null;
    return M4.apply(this.shaftToProx, t.toArray());
  }
  // the deepest point where the wire or the blade went through the head: it
  // stays a hole in the cartilage even after the wire is pulled back
  trackHole() {
    try {
      const p = this.tipInHead();
      if (!p) return;
      const r = v3.len(p), over = r - HEAD_R;
      if (over > 0.5 && (!this.headHole || over > this.headHole.depth)) this.headHole = { p: v3.mul(p, HEAD_R / r), depth: over, by: this.state.blade > 0.001 ? 'Klinge' : 'Führungsdraht' };
    } catch (e) { /* poses not ready */ }
  }
  // blade tip below the subchondral bone (mm, < 0 = through)
  bladeSub() { const p = this.state.blade > 0.001 ? this.tipInHead() : null; return p ? HEAD_R - v3.len(p) : null; }
  // estimate of the gap between the cement cloud and the joint surface: the
  // cloud grows around the perforated tip zone (radius from its volume)
  cementGap(ml) {
    const sub = this.bladeSub();
    if (sub == null || !(ml > 0)) return null;
    const R = Math.cbrt((3 * (ml * 1000) / POROSITY) / (4 * Math.PI));
    return sub - Math.max(0, 1.2 * R - 10.3); // fitted to the meshed cloud (cement.js)
  }
  // where and how much cement would leak into the joint
  leakFor(ml) {
    if (!(ml > 0)) return null;
    const tip = this.tipInHead();
    if (this.headHole) return { p: this.headHole.p, ml: Math.min(ml, 0.15 + 0.35 * ml), why: `Perforation durch den ${this.headHole.by}` };
    // blade tip at the subchondral plate: the thin plate gives way under the injection pressure
    const sub = this.bladeSub();
    if (tip && sub != null && sub < 1) return { p: v3.mul(tip, HEAD_R / v3.len(tip)), ml: Math.min(ml, 0.2 + 0.25 * ml), why: 'Klingenspitze direkt an der Gelenkfläche' };
    return null;
  }
  // contrast agent through the cannula before the cement (DePuy Synthes TFNA technique)
  contrastTest() {
    if (this.state.blade < 0.999) return { ok: null, text: 'Erst die Klinge ganz einschlagen' };
    const leak = !!this.headHole || (this.bladeSub() != null && this.bladeSub() < 1);
    this.contrast = leak ? 'leak' : 'ok';
    return leak
      ? { ok: false, text: 'Kontrastmittel läuft ins Gelenk – nicht augmentieren (Gefahr intraartikulärer Zementleckage), mit der distalen Verriegelung fortfahren' }
      : { ok: true, text: 'Kein Kontrastmittel im Gelenk – Augmentation möglich (empfohlen 3 ml, höchstens 6 ml, mind. 6 mm Abstand zur Gelenkfläche)' };
  }
  cementInfo() {
    const ml = this.state.cement || 0;
    const measured = this.cem.have === ml && this.cem.gap != null;
    return { ml, gap: measured ? this.cem.gap : this.cementGap(ml), measured, leak: this.cem.leak || 0, hole: this.headHole, contrast: this.contrast, busy: this.cem.busy };
  }

  // ---------------- cement (meshed in a worker) ----------------
  runCement() {
    const ml = this.cem.want;
    this.cem.want = null;
    if (ml == null || ml < 0.001) return;
    this.cem.busy = true;
    const N = this.nailFrame(1);
    const tipS = V(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, this.bladeTipDist()))).applyMatrix4(N).toArray();
    const axS = V(v3.mul(BLADE_DIR, -1)).transformDirection(N).toArray();
    const params = { tip: M4.apply(this.shaftToProx, tipS), axis: v3.norm(M4.dir(this.shaftToProx, axS)), ml, seed: 1.7, fx: this.fx };
    // a hole in the head (wire or blade through the subchondral bone): part of
    // the cement takes the way of least resistance into the joint
    const leak = this.leakFor(ml);
    if (leak) params.leak = { p: leak.p, ml: leak.ml };
    this.cem.leak = leak ? leak.ml : 0;
    const dir = v3.norm(params.tip);
    const done = (m) => {
      this.cem.busy = false;
      // smallest distance of the cement cloud to the joint surface, measured on
      // the mesh (vertices in the head around the blade tip, leak layer excluded)
      let gap = Infinity;
      const P = m.positions;
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2], r = Math.hypot(x, y, z);
        if (r > HEAD_R + 0.3 || x * dir[0] + y * dir[1] + z * dir[2] < 0.5 * r) continue;
        gap = Math.min(gap, HEAD_R - r);
      }
      this.cem.gap = isFinite(gap) ? gap : null;
      if (this.state.cement > 0.001) {
        const g = geometryFrom(m);
        for (const c of this.cement.children) { const old = c.geometry; c.geometry = g; if (!this.cement.children.some((x) => x.geometry === old)) old.dispose(); }
        this.cem.have = ml;
        this.cement.visible = true;
      }
      if (this.cem.want != null) this.runCement();
      if (this.onMesh) this.onMesh();
    };
    const local = async () => { const { runJob } = await import('./parts.js'); done(runJob('cement', params)); };
    try {
      if (!this.cem.worker) {
        this.cem.worker = new Worker(new URL('./mesh-worker.js', import.meta.url), { type: 'module' });
        this.cem.worker.onerror = () => { this.cem.worker = null; local(); };
      }
      this.cem.worker.onmessage = (e) => { if (e.data.error) { console.error(e.data.error); this.cem.busy = false; return; } done(e.data); };
      this.cem.worker.postMessage({ id: 'cement', name: 'cement', params });
    } catch (err) { local(); }
  }

  // positions of interest in the shaft frame (for the image checks)
  points() {
    const N = this.nailFrame(1);
    const tip = (d) => V(v3.add(NAIL_HOLE, v3.mul(BLADE_DIR, d))).applyMatrix4(N);
    return {
      bladeTip: this.state.blade > 0.001 ? tip(this.bladeTipDist()) : null,
      wireTip: this.state.wire2 > 0.001 ? tip(this.wire2TipDist()) : null,
      nailTop: this.state.nail > 0.001 ? V(NAIL_TOP).applyMatrix4(this.nailFrame(this.state.nail)) : null,
      axisDir: V(BLADE_DIR).transformDirection(N),
    };
  }
}
