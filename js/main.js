import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { JOBS, COST, FX_JOBS, fractureJobs } from './parts.js';
import { DRR } from './drr.js';
import { CArm, LIMITS } from './carm.js';
import { Collision, MARGIN } from './collide.js';
import { buildRoom, buildTable, Fixtures, Segment, Skin, geometryFrom, boneMat, ltMat, PELVIS_LEFT, PELVIS_RIGHT, COLUMN_H } from './scene.js';
import { computePoses, fragmentParams, cerclageGrip, M4 } from './pose.js';
import { Implant } from './implant.js';
import { Aids } from './aids.js';
import { Cerclage } from './cerclage.js';
import { FRACTURES, DEFAULT_FX, fracture } from './fractures.js';
import { viewMetrics, reductionMetrics, implantMetrics, NCCD_F, LAT_F } from './checks.js';
import { FemurView } from './femview.js';
import { NECK_AX } from './femur.js';
import { initUI } from './ui.js';

const $ = (id) => document.getElementById(id);
const D = Math.PI / 180;

// ---------------- renderer, scene, cameras ----------------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // redrawn only when something moved (app.shadowDirty)
renderer.autoClear = false;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
buildRoom(scene);
// the table top carries the patient, the traction unit and the leg holder; it
// moves up and down and along the body (app.setTable), the column stays
const rig = new THREE.Group();
rig.name = 'table-rig';
scene.add(rig);
const table = buildTable(scene, rig);
const fixtures = new Fixtures(rig);
const carm = new CArm();
scene.add(carm.root);
const drr = new DRR(renderer, 768);

const camera = new THREE.PerspectiveCamera(38, 1, 20, 30000);
camera.position.set(2300, 2100, 1500);
const controls = new OrbitControls(camera, $('v3d'));
controls.target.set(40, 960, 120);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.minDistance = 250;
controls.maxDistance = 8000;
controls.maxPolarAngle = Math.PI * 0.495;
controls.update();

// ---------------- application state ----------------
// fracture model to practise: ?fx=a1|a2|a3|st, otherwise 31A2.2
const FX0 = (() => { if (window.STUDY && FRACTURES[window.STUDY.fx]) return window.STUDY.fx; if (window.PRACTICE_FX && FRACTURES[window.PRACTICE_FX]) return window.PRACTICE_FX; try { const q = new URLSearchParams(location.search).get('fx'); return FRACTURES[q] ? q : DEFAULT_FX; } catch (e) { return DEFAULT_FX; } })();
export const app = {
  THREE, renderer, scene, camera, controls, carm, drr,
  fx: FX0,
  red: { ...fracture(FX0).INIT },
  // cerclage (subtrochanteric): level relative to the middle of the fracture
  // (mm, + distal), passer around the femur (0..1), tension (0..1), reduction
  // it holds once tight
  cer: { z: 0, pass: 0, tension: 0, hold: null },
  table: { h: 0, z: 0 },               // table offset: height (+ up), longitudinal (+ towards the feet)
  tableLimits: { h: [-150, 200], z: [-150, 150] },
  notice: null,                        // last refused action { text, t }
  view: { skin: 'on', boneGlass: false, beam: true, laser: 'ii', collide: true },
  contact: null, shadowDirty: true,
  img: { auto: true, rot: 0, flip: false, invert: false, contrast: 1.0, bright: 0.0, edge: 0.4, dose: 1 },
  live: false, fluoro: false,
  dose: { shots: 0, fluoroS: 0, rel: 0 }, // rel: simulated dose index (kV² · mA · s · field²), relative units
  monitors: {},
  poses: null, local: null, seg: {}, skin: null, implant: null, ready: false,
  dirty: true, xrayDirty: true, listeners: [],
  onChange(fn) { this.listeners.push(fn); },
  emit() { this.shadowDirty = true; for (const f of this.listeners) f(); },
};

// ---------------- monitors (last image hold) ----------------
const blitScene = new THREE.Scene();
const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const blitMat = new THREE.ShaderMaterial({
  // rot: display rotation of the held image (dragged on the monitor), radians
  uniforms: { map: { value: null }, rot: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'uniform sampler2D map; uniform float rot; varying vec2 vUv; void main(){ vec2 d = vUv - 0.5; float c = cos(rot), s = sin(rot); vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y) + 0.5; if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } gl_FragColor = vec4(texture2D(map, q).rgb, 1.0); }',
  depthTest: false, depthWrite: false,
});
const blitQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blitMat);
blitQuad.frustumCulled = false;
blitScene.add(blitQuad);
for (const k of ['ap', 'ax']) {
  app.monitors[k] = {
    key: k, slot: $('slot-' + k), ovl: $('ovl-' + k), cap: $('cap-' + k), fig: $('mon-' + k),
    // mipmapped, so the fine bone texture does not alias on small monitors
    rt: new THREE.WebGLRenderTarget(720, 720, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }),
    has: false, meta: null,
    viewRot: 0, // display rotation in degrees (click and drag in the image; double click = back)
  };
}
// rotating the image on the monitor, as with the image rotation of the C-arm
// console: drag around the centre of the image
function setupMonitorRotation(mon) {
  let drag = null;
  mon.fig.title = 'Bild drehen: im Bild klicken und ziehen · Doppelklick = zurück';
  const angleAt = (e) => { const r = mon.slot.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) / D; };
  mon.fig.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; drag = { a0: angleAt(e), r0: mon.viewRot }; mon.fig.setPointerCapture(e.pointerId); mon.fig.classList.add('rotating'); e.preventDefault(); });
  mon.fig.addEventListener('pointermove', (e) => { if (!drag) return; let r = drag.r0 + (angleAt(e) - drag.a0); r = ((r % 360) + 540) % 360 - 180; mon.viewRot = r; if (mon.meta) placeLabels(mon); });
  const end = () => { if (drag) { drag = null; mon.fig.classList.remove('rotating'); if (app.onImageRotate) app.onImageRotate(mon.key, mon.viewRot); } };
  mon.fig.addEventListener('pointerup', end);
  mon.fig.addEventListener('pointercancel', end);
  mon.fig.addEventListener('dblclick', () => { mon.viewRot = 0; if (mon.meta) placeLabels(mon); });
}
for (const k of ['ap', 'ax']) setupMonitorRotation(app.monitors[k]);
app.rotateMonitors = (deg) => { for (const k of ['ap', 'ax']) { const m = app.monitors[k]; m.viewRot = ((m.viewRot + deg) % 360 + 540) % 360 - 180; if (m.meta) placeLabels(m); } };

// display transform: camera image -> monitor (seen from the detector side)
function displayParams(geo) {
  let alpha = app.img.rot * D;
  if (app.img.auto) {
    const cr = new THREE.Vector3(0, 0, -1);
    let dx = cr.dot(geo.u), dy = cr.dot(geo.v);
    if (Math.hypot(dx, dy) < 0.35) { dx = geo.u.y; dy = geo.v.y; } // beam along the body axis: anterior up
    alpha += Math.PI / 2 - Math.atan2(dy, dx);
  }
  const fl = app.img.flip ? -1 : 1;
  const c = Math.cos(alpha), s = Math.sin(alpha);
  // M = Mx * F * R(-alpha); rows: [-fl*c, -fl*s], [-s, c]
  const m00 = -fl * c, m01 = -fl * s, m10 = -s, m11 = c;
  const toDisp = (w) => {
    const a = fl * w.dot(geo.u), b = w.dot(geo.v);
    return [a * c - b * s, a * s + b * c];
  };
  return { rot: [m00, m10, m01, m11], alpha, toDisp };
}

const DIRS = [['kranial', [0, 0, -1]], ['kaudal', [0, 0, 1]], ['lateral', [1, 0, 0]], ['medial', [-1, 0, 0]], ['anterior', [0, 1, 0]], ['posterior', [0, -1, 0]]];
function orientationLabels(dp) {
  const out = [];
  for (const [ex, ey, pos] of [[0, 1, 'top'], [1, 0, 'right'], [0, -1, 'bottom'], [-1, 0, 'left']]) {
    let best = null, bv = 0.55;
    for (const [name, w] of DIRS) {
      const d = dp.toDisp(new THREE.Vector3(...w));
      const l = Math.hypot(d[0], d[1]);
      if (l < 0.3) continue;
      const v = (d[0] * ex + d[1] * ey) / l;
      if (v > bv) { bv = v; best = name; }
    }
    if (best) out.push([pos, best]);
  }
  return out;
}

let seed = 1;
function expose(continuous) {
  if (!app.ready) return;
  const geo = carm.geometry();
  const vm = viewMetrics(geo, app.poses);
  const mon = app.monitors[vm.kind];
  const lmed = drr.integrate(scene, geo);
  if (continuous && mon.lmed != null) mon.lmed += (lmed - mon.lmed) * 0.3; else mon.lmed = lmed;
  const dp = displayParams(geo);
  const photons = (continuous ? 700 : 2200) * app.img.dose;
  drr.develop(mon.rt, { rot: dp.rot, lmed: mon.lmed, contrast: app.img.contrast, bright: app.img.bright, photons, seed: (seed = (seed * 9301 + 49297) % 233280) / 2333, edge: app.img.edge, invert: app.img.invert, fieldR: 1 });
  const kv = Math.round(Math.min(120, Math.max(50, 50 + 6.2 * mon.lmed)));
  const ma = Math.min(9, Math.max(0.5, 0.5 + 0.55 * mon.lmed)).toFixed(1);
  if (!continuous) app.dose.shots += 1;
  // simulated dose index: single image = 0.1 s exposure, fluoroscopy = frame time
  const rate = (kv / 70) ** 2 * +ma * (carm.state.field / 230) ** 2;
  app.dose.rel += rate * (continuous ? (app._dt || 0.016) : 0.1);
  if (app.onExpose) app.onExpose(continuous);
  mon.has = true;
  mon.meta = { n: app.dose.shots, kv, ma, field: carm.state.field / 10, vm, labels: orientationLabels(dp), cont: continuous, time: new Date() };
  app.lastKind = vm.kind;
  carm.beam.visible = true;
  beamUntil = performance.now() + (continuous ? 120 : 260);
  updateMonitorOverlay(mon);
  app.emit();
}
let beamUntil = 0;

function updateMonitorOverlay(mon) {
  const m = mon.meta;
  const t = m.time;
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
  // study attempt: no anatomical direction labels, as on the real device
  const lab = window.STUDY && !app.studyReveal ? '' : m.labels.map(([pos, name]) => `<span class="dir" data-pos="${pos}">${name}</span>`).join('');
  mon.ovl.innerHTML = `<div class="tl">${m.cont ? 'DL' : 'Bild'} ${m.n}<br>${hhmm}</div><div class="tr">${m.kv} kV<br>${m.ma} mA</div>`
    + `<div class="bl">II ${m.field.toFixed(0)} cm</div><div class="br">Vergr. ${m.vm.mag.toFixed(2)}×</div><div class="xr">● STRAHL</div>${lab}`;
  const q = m.vm.kind === 'ap' ? m.vm.angAP : m.vm.angAX;
  // study attempt: no rating of the image quality on the monitor
  mon.cap.textContent = window.STUDY && !app.studyReveal ? `Bild ${m.n} · ${hhmm}` : `${m.vm.kind === 'ap' ? 'Abweichung von echter a.p.' : 'Abweichung von echter Axialen'}: ${q.toFixed(0)}°`;
  placeLabels(mon);
}
app.refreshOverlays = () => { for (const k of ['ap', 'ax']) { const m = app.monitors[k]; if (m.meta) updateMonitorOverlay(m); } };
function placeLabels(mon) {
  const r = mon.slot.getBoundingClientRect();
  const s = Math.min(r.width, r.height), cx = r.width / 2, cy = r.height / 2;
  const BASE = { top: -90, right: 0, bottom: 90, left: 180 };
  for (const el of mon.ovl.querySelectorAll('.dir')) {
    // the orientation labels turn with the image (screen y points down)
    const a = (BASE[el.dataset.pos] + mon.viewRot) * D, k = s / 2 - 14 - 10 * Math.abs(Math.cos(a));
    el.style.left = cx + Math.cos(a) * k + 'px'; el.style.top = cy + Math.sin(a) * k + 'px';
  }
}

// ---------------- poses ----------------
// computePoses works in the frame of the table top; app.poses are world poses
const WORLD_KEYS = ['prox', 'lt', 'shaft', 'tibia', 'rf', 'rt', 'patL', 'patR'];
function applyPoses() {
  const p = (app.local = computePoses(app.red, app.fx, app.cer));
  const s = app.seg;
  s.prox.set(p.prox); s.lt.set(p.lt); s.shaft.set(p.shaft); s.patL.set(p.patL);
  s.tibL.set(p.tibia); s.fibL.set(p.tibia);
  s.femR.set(p.rf); s.patR.set(p.patR); s.tibR.set(p.rt); s.fibR.set(p.rt);
  app.skin.update(p.skinDelta);
  fixtures.update(p, -app.table.h);
  app.implant.setPoses(p);
  updateAids();
  if (app.cerc) app.cerc.update(app.cer, app.implant.shaftToProx);
  const R = M4.T(0, app.table.h, app.table.z), w = { ...p };
  for (const k of WORLD_KEYS) w[k] = M4.mul(R, p[k]);
  app.poses = w;
  if (app.collide) {
    // the leg may have been moved against the C-arm: report it, do not block
    app.collide.dirty = true;
    const c = app.collide.clearance(carm.solids());
    if (c.d < 0) app.contact = { part: c.part, obstacle: c.obstacle, byLeg: true, t: performance.now() };
  }
}
// poses of a reduction change that no frame has applied yet (ideal views, checks)
function syncPoses() { if (app.ready && app.dirty) { applyPoses(); app.dirty = false; app.emit(); } }
// ball-spike pushers: shown while they hold the reduction, out once the nail is in
function updateAids() { if (app.aids) app.aids.update(app.red, app.implant.state.nail < 0.999); }
// a refused action is reported in the HUD
app.note = (text) => { app.notice = { text, t: performance.now() }; app.emit(); };
// an implant that bridges the fracture holds the fragments; a tightened
// cerclage holds them against the leg (the pushers stay free)
const LEG_KEYS = ['T', 'R', 'A', 'L'];
app.setReduction = (patch, opt = {}) => {
  const why = !opt.force && app.implant ? app.implant.reductionLock() : null;
  if (why) { app.note('Reposition gesperrt: ' + why); return why; }
  patch = { ...patch };
  const cl = opt.force ? null : app.cerLegLock();
  let refused = null;
  if (cl) for (const k of LEG_KEYS) if (k in patch && Math.abs(patch[k] - app.red[k]) > 1e-9) { refused = cl; delete patch[k]; }
  Object.assign(app.red, patch); app.dirty = true; app.xrayDirty = true;
  if (refused) app.note('Reposition gesperrt: ' + refused);
  return refused;
};

// ---------------- cerclage (subtrochanteric fracture) ----------------
// Passed around the femur at a level where it grips both fragments and then
// tightened, it closes the side-to-side displacement and part of the
// angulation (pose.js); once tight it holds the reduction it was tightened on,
// so the ball-spike pushers can come out. Order as in the OR: level, pass,
// tighten; loosen before it is pulled out or moved.
export const CER_HOLD_GRIP = 0.5; // grip it needs at full tension to hold the reduction
const cerModel = () => fracture(app.fx).cerclage;
const cerGrips = () => { const c = app.cer; return !!cerModel() && c.pass >= 0.999 && c.tension > 0.001 && cerclageGrip(app.fx, c.z) > 0.05; };
app.cerLegLock = () => (cerGrips() ? 'Die gespannte Zerklage hält die Fragmente – zum Nachreponieren erst entspannen' : null);
// what blocks each cerclage control now (reasons)
app.cerLocks = () => {
  const c = app.cer, L = {};
  if (!cerModel()) return L;
  const RL = app.implant ? app.implant.reductionLock() : null;
  if (RL) return { z: RL, pass: RL, tension: RL };
  if (c.pass > 0.001) L.z = 'Erst den Zerklagenführer zurückziehen';
  if (c.tension > 0.001) L.pass = 'Erst die Zerklage entspannen';
  if (c.pass < 0.999) L.tension = 'Erst die Zerklage ganz um den Femur führen';
  return L;
};
app.cerHolds = () => !!app.cer.hold;
app.setCerclage = (patch, opt = {}) => {
  if (!cerModel()) return null;
  const c = app.cer, want = { ...patch };
  let why = null;
  if (!opt.force) {
    const RL = app.implant ? app.implant.reductionLock() : null;
    if (RL) { app.note('Zerklage gesperrt: ' + RL); return RL; }
    const pass = want.pass ?? c.pass, ten = want.tension ?? c.tension;
    if ('z' in want && Math.abs(want.z - c.z) > 1e-9 && c.pass > 0.001 && pass > 0.001) { why = 'Erst den Zerklagenführer zurückziehen, dann die Höhe ändern'; delete want.z; }
    if ('pass' in want && want.pass < c.pass && ten > 0.001) { why = why || 'Erst die Zerklage entspannen'; delete want.pass; }
    if ('tension' in want && want.tension > 0.001 && (want.pass ?? c.pass) < 0.999) { why = why || 'Erst die Zerklage ganz um den Femur führen'; delete want.tension; }
  }
  Object.assign(c, want);
  if (c.pass < 0.999) c.tension = 0;
  // tight at a level where it grips both fragments: it keeps the reduction it
  // was tightened on, whatever the pushers do; loosened, it lets go
  const tight = c.pass >= 0.999 && c.tension >= 0.999 && cerclageGrip(app.fx, c.z) >= CER_HOLD_GRIP;
  if (!tight) c.hold = null;
  else if (!c.hold) { const f = fragmentParams(app.red, app.fx, { ...c, hold: null }); c.hold = { flex: f.flex, abd: f.abd, med: f.med, sag: f.sag }; }
  if (why) app.note(why);
  app.dirty = true; app.xrayDirty = true; app.emit();
  return why;
};
// C-arm motion with collision protection: the path from the current to the
// requested state is walked in small steps (no tunnelling through thin parts);
// at the first contact the motion stops there. A blocked combined motion still
// slides along the axes that are free.
const MOTION = { x: 12, y: 12, z: 12, phi: 1.5, theta: 1.5, psi: 1.5 }; // step size per key
const clampCarm = (st) => { for (const k of Object.keys(LIMITS)) st[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], st[k])); return st; };
const putCarm = (st) => { Object.assign(carm.state, st); carm.apply(); };
const lerpCarm = (a, b, t) => { const o = { ...b }; for (const k of Object.keys(MOTION)) o[k] = a[k] + (b[k] - a[k]) * t; return o; };
const gap = () => app.collide.clearance(carm.solids());
function advance(from, target, c0) {
  const ok = (c) => c.d >= MARGIN || c.d >= c0.d - 0.05; // never deeper than before
  let n = 1;
  for (const k of Object.keys(MOTION)) n = Math.max(n, Math.ceil(Math.abs(target[k] - from[k]) / MOTION[k]));
  for (let i = 1; i <= n; i++) {
    putCarm(lerpCarm(from, target, i / n));
    const c = gap();
    if (ok(c)) continue;
    let lo = (i - 1) / n, hi = i / n;
    for (let j = 0; j < 6; j++) { const m = (lo + hi) / 2; putCarm(lerpCarm(from, target, m)); if (ok(gap())) lo = m; else hi = m; }
    const reached = lerpCarm(from, target, lo);
    putCarm(reached);
    return { reached, hit: c };
  }
  return { reached: target, hit: null };
}
app.setCarm = (patch) => {
  const from = { ...carm.state }, target = clampCarm({ ...from, ...patch });
  const moved = Object.keys(MOTION).filter((k) => Math.abs(target[k] - from[k]) > 1e-9);
  if (!app.collide || !app.view.collide || !moved.length) putCarm(target);
  else {
    const c0 = gap();
    let r = advance(from, target, c0);
    if (r.hit && moved.length > 1) {
      for (const k of moved) { const s = { ...carm.state }; const r2 = advance(s, { ...s, [k]: target[k] }, c0); if (!r2.hit) r = { ...r2, hit: r.hit }; }
    }
    if (r.hit) app.contact = { part: r.hit.part, obstacle: r.hit.obstacle, t: performance.now() };
  }
  app.xrayDirty = true; app.emit();
};
// a preset pose made reachable: if it collides, the C-arm is shifted along its
// central ray (the image centre stays on target, only the magnification
// changes) to the nearest free position
app.freePose = (target) => {
  if (!app.collide || !app.view.collide) return target;
  const save = { ...carm.state }, t = clampCarm({ ...save, ...target });
  putCarm(t);
  const b = carm.geometry().b.clone();
  let best = t;
  search: for (let k = 0; k <= 30; k++) {
    for (const sg of k ? [1, -1] : [1]) {
      const d = sg * k * 10, st = clampCarm({ ...t, x: t.x + b.x * d, y: t.y + b.y * d, z: t.z + b.z * d });
      putCarm(st);
      if (gap().d >= MARGIN + 8) { best = st; break search; }
    }
  }
  putCarm(save);
  return best;
};
app.setLaser = (mode) => { app.view.laser = mode; carm.setLaser(mode); app.emit(); };
app.setCollide = (on) => { app.view.collide = on; app.emit(); };
// what a real bone does not allow is refused (implant.locks); force: reset buttons
app.setImplant = (patch, opt = {}) => {
  syncPoses(); // the wire runs through the fragments as they lie now
  const why = app.implant.set(patch, !!opt.force);
  if (why) app.note(why);
  updateAids();
  app.xrayDirty = true; app.emit();
  return why;
};

// ---------------- OR table ----------------
// The table moves like the C-arm: in small steps, stopping at the first contact.
// The collision grid of everything on the table is kept in table coordinates,
// so a position is tested by a matrix alone.
const rigMatrix = (t) => new THREE.Matrix4().makeTranslation(0, t.h, t.z);
function placeTable(t) {
  app.table = { h: t.h, z: t.z };
  rig.position.set(0, t.h, t.z);
  rig.updateMatrixWorld(true);
  const H = COLUMN_H + t.h;
  table.column.scale.y = H / COLUMN_H;
  table.column.position.y = 120 + H / 2;
  table.column.updateMatrixWorld(true);
}
app.setTable = (patch) => {
  const from = { ...app.table }, target = { ...from, ...patch }, L = app.tableLimits;
  for (const k of ['h', 'z']) target[k] = Math.min(L[k][1], Math.max(L[k][0], target[k]));
  let reached = target;
  if (app.collide && app.view.collide) {
    const solids = carm.solids();
    const at = (f) => ({ h: from.h + (target.h - from.h) * f, z: from.z + (target.z - from.z) * f });
    const test = (f) => app.collide.clearance(solids, rigMatrix(at(f)));
    const c0 = test(0);
    const ok = (c) => c.d >= MARGIN || c.d >= c0.d - 0.05;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(target.h - from.h), Math.abs(target.z - from.z)) / 10));
    for (let i = 1; i <= n; i++) {
      const c = test(i / n);
      if (ok(c)) continue;
      let lo = (i - 1) / n, hi = i / n;
      for (let j = 0; j < 6; j++) { const m = (lo + hi) / 2; if (ok(test(m))) lo = m; else hi = m; }
      reached = at(lo);
      app.contact = { part: c.part, obstacle: c.obstacle, byTable: true, t: performance.now() };
      break;
    }
  }
  placeTable(reached);
  if (app.collide) { app.collide.dirty = true; app.collide.dirtyBase = true; }
  app.dirty = true; app.xrayDirty = true;
  app.emit();
};

// ---------------- ideal views (the circulating nurse sets the C-arm) ----------------
// Beam direction of a true a.p. (perpendicular to the neck-shaft plane) or a true
// axial (in that plane, perpendicular to the neck) of the head-neck fragment as
// it lies now, and the C-arm angles that produce it.
const AX_REF = new THREE.Vector3(-0.62, 0.26, 0.74).normalize(); // axial with the II between the legs
app.idealBeam = (kind) => {
  const P = app.poses.prox;
  if (kind === 'ap') { const b = new THREE.Vector3(...M4.dir(P, NCCD_F)).normalize(); return b.y < 0 ? b.negate() : b; }
  const b = new THREE.Vector3(...M4.dir(P, LAT_F)).normalize();
  return b.dot(AX_REF) < 0 ? b.negate() : b;
};
// orbital (theta) and angulation (psi) that give beam direction b at swivel phi;
// null if the C-arm cannot reach it
const fitsLimits = (a) => a.theta >= LIMITS.theta[0] && a.theta <= LIMITS.theta[1] && a.psi >= LIMITS.psi[0] && a.psi <= LIMITS.psi[1];
function carmAngles(b, phi) {
  const a = (90 - phi) * D, ca = Math.cos(a), sa = Math.sin(a);
  const cx = b.x * ca - b.z * sa, cy = b.y, cz = b.x * sa + b.z * ca;
  const t1 = -Math.asin(Math.max(-1, Math.min(1, cx)));
  const wrap = (x) => ((x + 540) % 360) - 180;
  const sols = [{ theta: t1 / D, psi: Math.atan2(cz, cy) / D }, { theta: wrap((Math.PI - t1) / D), psi: Math.atan2(-cz, -cy) / D }];
  return sols.find(fitsLimits) || null;
}
// the pose moved along its central ray to the nearest place without contact
function freeAlongBeam(st, b, reach = 120, step = 20) {
  for (let k = 0; k <= reach / step; k++) {
    for (const sg of k ? [1, -1] : [1]) {
      const d = sg * k * step, s = clampCarm({ ...st, x: st.x + b.x * d, y: st.y + b.y * d, z: st.z + b.z * d });
      putCarm(s);
      if (gap().d >= MARGIN + 6) return s;
    }
  }
  return null;
}
const NECK_PT = [20, -4, 22];
const GAMMAS = [0, 3, -3, 6, -6, 9, -9, 12, -12, 16, -16, 20, -20, 25, -25];
const DPHI = [0, -4, 4, -8, 8, -12, 12, -16, 16];
const UP = new THREE.Vector3(0, 1, 0);
// Pose for a view.
// a.p.: the classic hip a.p. as in the OR. The beam is vertical (orbital 0°,
// angulation 0°), centred on the femoral neck, with the image intensifier close
// to the skin, and the swivel stays where it is. The rotation of the leg is not
// compensated: with the leg externally rotated the neck looks short, and the
// image check gives the deviation from the true a.p.
// Axial: in the plane of the neck of the head-neck fragment as it lies now; the
// swivel is the one that gives the axial without angulation. If the leg holder
// or the patient is in the way, the axial beam is turned about the neck axis
// (the neck stays in profile, only the shaft leaves the image plane). For both
// views the swivel is varied, nearest first.
function idealPose(kind) {
  const P = app.poses.prox;
  const classic = kind === 'ap';
  const b0 = classic ? UP.clone() : app.idealBeam('ax');
  const nAx = new THREE.Vector3(...M4.dir(P, NECK_AX)).normalize();
  const neck = new THREE.Vector3(...M4.apply(P, NECK_PT));
  const phi0 = classic ? Math.min(65, Math.max(15, carm.state.phi)) : Math.min(60, Math.max(20, 90 - Math.atan2(b0.z, -b0.x) / D));
  const useCol = app.collide && app.view.collide, save = { ...carm.state };
  let first = null, found = null;
  search: for (const g of classic ? [0] : GAMMAS) {
    const b = b0.clone().applyAxisAngle(nAx, g * D);
    for (const dp of DPHI) {
      const phi = phi0 + dp, ang = phi >= LIMITS.phi[0] && phi <= LIMITS.phi[1] ? carmAngles(b, phi) : null;
      if (!ang) continue;
      // a.p.: image intensifier close to the skin (isocentre 12 cm towards the tube)
      const iso = kind === 'ap' ? neck.clone().addScaledVector(b, -120) : neck;
      const st = clampCarm({ ...save, ...ang, phi, x: iso.x, y: iso.y, z: iso.z });
      if (!first) first = { st, g };
      if (!useCol) { found = first; break search; }
      const s = freeAlongBeam(st, b);
      if (s) { found = { st: s, g }; break search; }
    }
  }
  putCarm(save);
  return found ? { ...found, free: true } : first ? { ...first, free: !useCol } : null;
}
// Path from the current pose to the ideal one: where the straight way would run
// into the patient or the leg holder, the C-arm is moved around the obstacle
// (isocentre offsets on a 25 mm grid, the one nearest to the previous offset
// first, so the detour is smooth), as the nurse would steer it.
const OFFS = [];
for (let x = -150; x <= 150; x += 25) for (let y = -150; y <= 150; y += 25) for (let z = -150; z <= 150; z += 25) if (x * x + y * y + z * z <= 150 * 150) OFFS.push([x, y, z]);
function freeNear(st, prev) {
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const order = OFFS.map((o) => [len([o[0] - prev[0], o[1] - prev[1], o[2] - prev[2]]) + 0.5 * len(o), o]).sort((p, q) => p[0] - q[0]);
  for (const [, o] of order) {
    const s = clampCarm({ ...st, x: st.x + o[0], y: st.y + o[1], z: st.z + o[2] });
    putCarm(s);
    if (gap().d >= MARGIN + 4) return { s, o };
  }
  return null;
}
app.idealView = (kind) => {
  if (!app.ready) return null;
  syncPoses();
  const r = idealPose(kind);
  if (!r) return null;
  const from = { ...carm.state }, target = r.st, path = [from];
  let blocked = false;
  if (app.collide && app.view.collide) {
    const N = 30;
    let prev = [0, 0, 0];
    for (let i = 1; i < N; i++) {
      const s = lerpCarm(from, target, i / N);
      putCarm(s);
      if (!prev[0] && !prev[1] && !prev[2] && gap().d >= MARGIN + 4) { path.push(s); continue; }
      const f = freeNear(s, prev);
      if (f) { path.push(f.s); prev = f.o; } else { path.push(s); blocked = true; }
    }
    path.push(target);
    // where the way between two waypoints still touches, insert a free midpoint
    const segFree = (A, B) => [0.25, 0.5, 0.75].every((f) => { putCarm(lerpCarm(A, B, f)); return gap().d >= MARGIN; });
    for (let depth = 0; depth < 3; depth++) {
      let changed = false;
      for (let i = path.length - 1; i > 0; i--) {
        if (segFree(path[i - 1], path[i])) continue;
        const m = freeNear(lerpCarm(path[i - 1], path[i], 0.5), [0, 0, 0]);
        if (m) { path.splice(i, 0, m.s); changed = true; }
      }
      if (!changed) break;
    }
    putCarm(from);
  } else path.push(target);
  const name = kind === 'ap' ? 'Klassisches a.p.' : 'Ideale Axiale';
  if (!r.free) app.note(`${name} nicht frei erreichbar: Bein, Beinhalter oder Tisch im Weg`);
  else if (blocked) app.note('Kein freier Weg gefunden: Der C-Bogen bleibt am Hindernis stehen');
  else if (r.g) app.note(`${name} durch das gesunde Bein verstellt: Strahl um ${Math.abs(r.g)}° um die Halsachse gekippt (Hals weiter im Profil)`);
  return { target, path, tilt: r.g };
};

app.setSkin = (mode) => { app.view.skin = mode; app.skin && app.skin.setMode(mode); app.emit(); };
app.setBoneGlass = (on) => {
  app.view.boneGlass = on;
  for (const m of [boneMat, ltMat]) { m.transparent = on; m.opacity = on ? 0.38 : 1; m.depthWrite = !on; m.needsUpdate = true; }
};
app.shot = () => expose(false);
// OR equipment (hidden in the detector view so the patient is visible)
app.setEquipment = (on) => { table.top.visible = table.base.visible = fixtures.g.visible = on; carm.setHardwareVisible(on); app.shadowDirty = true; };
// world direction that the monitor shows at the top (for the detector view)
app.displayUp = () => {
  const geo = carm.geometry(), dp = displayParams(geo), fl = app.img.flip ? -1 : 1;
  return geo.u.clone().multiplyScalar(fl * Math.sin(dp.alpha)).addScaledVector(geo.v, Math.cos(dp.alpha)).normalize();
};
app.redevelop = () => { if (app.ready) app.xrayDirty = true; };
app.metrics = () => {
  if (!app.ready) return null;
  syncPoses();
  const geo = carm.geometry();
  return { view: viewMetrics(geo, app.poses), red: reductionMetrics(app.poses, app.fx), imp: implantMetrics(app.implant, app.poses), carm: carm.state };
};

// ---------------- mesh generation ----------------
// names: jobs of parts.js; params go to every job (fx: fracture model)
async function buildMeshes(names, params, onProgress) {
  names = names.slice().sort((a, b) => (COST[b] || 1) - (COST[a] || 1));
  const out = {};
  let done = 0;
  const finish = (m) => { out[m.name] = m; done++; onProgress(done / names.length, m.name); };
  const runLocal = async (list) => {
    const { runJob } = await import('./parts.js');
    for (const n of list) { await new Promise((r) => setTimeout(r, 0)); const m = runJob(n, params); finish({ name: n, ...m }); }
  };
  let workers = [];
  try {
    const nW = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < nW; i++) workers.push(new Worker(new URL('./mesh-worker.js', import.meta.url), { type: 'module' }));
  } catch (e) { workers = []; }
  if (!workers.length) { await runLocal(names); return out; }
  await new Promise((resolve) => {
    let next = 0, failed = false;
    const pending = new Set();
    const feed = (w) => { if (next < names.length) { const n = names[next++]; pending.add(n); w.postMessage({ id: n, name: n, params }); } };
    const fail = async () => {
      if (failed) return; failed = true;
      workers.forEach((w) => w.terminate());
      const rest = names.filter((n) => !out[n]);
      await runLocal(rest);
      resolve();
    };
    for (const w of workers) {
      w.onmessage = (e) => {
        const m = e.data;
        if (failed) return;
        if (m.error) { console.error(m.error); fail(); return; }
        pending.delete(m.name);
        finish(m);
        if (done === names.length) { workers.forEach((x) => x.terminate()); resolve(); } else feed(w);
      };
      w.onerror = (ev) => { console.warn('worker failed, meshing on main thread', ev.message); fail(); };
      feed(w);
    }
  });
  return out;
}

// fragment meshes of the injured femur per fracture model (switching back is instant)
const fxGeos = {};
const fragGeos = (geo) => ({
  prox: { o: geo['prox.o'], i: geo['prox.i'], c: geo['prox.c'], t: geo['prox.t'] },
  lt: { o: geo['lt.o'], i: geo['lt.i'], t: geo['lt.t'] },
  shaft: { o: geo['shaft.o'], i: geo['shaft.i'], c: geo['shaft.c'], t: geo['shaft.t'] },
});
function buildPatient(meshes) {
  const geo = {};
  for (const n of Object.keys(meshes)) geo[n] = geometryFrom(meshes[n]);
  const fg = (fxGeos[app.fx] = fragGeos(geo));
  const P = new THREE.Group();
  rig.add(P);
  const S = (g, mat = boneMat) => new Segment(P, drr, g, mat);
  const pel = { o: geo['pelvis.o'], i: geo['pelvis.i'] };
  const s = app.seg;
  s.pelvisL = S(pel); s.pelvisR = S(pel);
  s.pelvisL.set(PELVIS_LEFT); s.pelvisR.set(PELVIS_RIGHT);
  s.prox = S(fg.prox);
  s.lt = S(fg.lt, ltMat);
  s.shaft = S(fg.shaft);
  const pat = { o: geo['patella.o'], i: geo['patella.i'] }, tib = { o: geo['tibia.o'], i: geo['tibia.i'] }, fib = { o: geo['fibula.o'], i: geo['fibula.i'] };
  s.patL = S(pat); s.tibL = S(tib); s.fibL = S(fib);
  s.femR = S({ o: geo['femur.o'], i: geo['femur.i'], c: geo['femur.c'] });
  s.patR = S(pat); s.tibR = S(tib); s.fibR = S(fib);
  app.skin = new Skin(rig, drr, geo.skin);
  app.implant = new Implant({ prox: s.prox, shaft: s.shaft }, drr, { nail: geo.nail, nailLong: geo.nailLong, blade: geo.blade, screw: geo.screw });
  app.implant.onMesh = () => { app.xrayDirty = true; app.emit(); }; // cement cloud meshed
  app.implant.setFracture(app.fx);
  app.aids = new Aids(s.prox.g, drr, geo.pusher);
  app.aids.setFracture(app.fx);
  app.cerc = new Cerclage(s.shaft.g, drr);
  app.cerc.setFracture(app.fx);
  app.collide = new Collision({ rig, skin: app.skin.mesh, top: table.top, fixtures: fixtures.g, base: table.base });
  app.femur.build(s, app.implant, app.aids, app.cerc);
  app.femur.setFracture(app.fx);
}

// ---------------- fracture model ----------------
const loading = {
  show(title) { $('loadTitle').textContent = title; $('loadBar').style.width = '0%'; $('loading').hidden = false; },
  progress(f, name) { $('loadBar').style.width = (f * 100).toFixed(0) + '%'; $('loadTxt').textContent = `${Math.round(f * 100)} % · ${name}`; },
  hide() { $('loading').hidden = true; },
};
// another fracture: its fragment meshes (made once, then cached), reduction in
// the starting position, implants out, monitors cleared
app.setFracture = async (fx) => {
  if (!FRACTURES[fx] || !app.ready || app.switching || fx === app.fx) return;
  const F = fracture(fx);
  app.switching = true;
  try {
    if (!fxGeos[fx]) {
      loading.show(`Frakturmodell ${F.code} wird berechnet …`);
      const meshes = await buildMeshes(fractureJobs(fx), { fx, cp: F.cp }, loading.progress);
      const geo = {};
      for (const n of Object.keys(meshes)) geo[n] = geometryFrom(meshes[n]);
      fxGeos[fx] = fragGeos(geo);
    }
    const fg = fxGeos[fx], s = app.seg;
    s.prox.setGeometries(fg.prox); s.lt.setGeometries(fg.lt); s.shaft.setGeometries(fg.shaft);
    app.fx = fx;
    app.implant.setFracture(fx);
    app.aids.setFracture(fx);
    app.cerc.setFracture(fx);
    app.femur.setFracture(fx);
    app.red = { ...F.INIT };
    app.cer = { z: 0, pass: 0, tension: 0, hold: null };
    for (const k of ['ap', 'ax']) {
      const mon = app.monitors[k];
      mon.has = false; mon.meta = null; mon.lmed = null;
      mon.ovl.innerHTML = '<div class="empty">Noch kein Bild.<br>Röntgen mit Leertaste oder Taste F gedrückt halten.</div>';
      mon.cap.textContent = 'noch kein Bild';
    }
    if (!F.custom) try { history.replaceState(null, '', `${location.pathname}?fx=${fx}`); } catch (e) { /* ignore */ }
    app.dirty = true; app.xrayDirty = true;
    for (const f of app.fxListeners) f(fx);
  } catch (err) {
    console.error(err);
    app.note('Frakturmodell konnte nicht erzeugt werden: ' + err.message);
  } finally {
    loading.hide();
    app.switching = false;
    app.emit();
  }
};
app.fxListeners = [];
app.onFracture = (fn) => app.fxListeners.push(fn);

// ---------------- render loop ----------------
function slotRect(el) {
  const r = el.getBoundingClientRect();
  const H = window.innerHeight;
  if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > H) return null;
  return { x: r.left, y: H - r.bottom, w: r.width, h: r.height };
}
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  for (const k of ['ap', 'ax']) if (app.monitors[k].meta) placeLabels(app.monitors[k]);
}
window.addEventListener('resize', resize);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  controls.update();
  app._dt = dt;
  if (app.shadowDirty) { renderer.shadowMap.needsUpdate = true; app.shadowDirty = false; }
  if (app.ready) {
    if (app.dirty) { applyPoses(); app.dirty = false; app.emit(); }
    if (app.fluoro) { expose(true); app.dose.fluoroS += dt; }
    else if (app.live && app.xrayDirty) { expose(true); app.dose.fluoroS += dt; }
    app.xrayDirty = false;
  }
  if (now > beamUntil) carm.beam.visible = app.fluoro;
  if (app.onFrame) app.onFrame(dt);
  renderer.setScissorTest(true);
  const femOpen = app.femur.open;
  const v = slotRect($('v3d')); // left half of the stage while the femur view is open
  if (v) {
    renderer.setViewport(v.x, v.y, v.w, v.h);
    renderer.setScissor(v.x, v.y, v.w, v.h);
    camera.aspect = v.w / v.h;
    camera.updateProjectionMatrix();
    renderer.setClearColor(0x1b2027, 1);
    renderer.clear();
    renderer.render(scene, camera);
  }
  for (const k of ['ap', 'ax']) {
    const mon = app.monitors[k];
    const r = slotRect(mon.slot);
    if (!r) continue;
    renderer.setViewport(r.x, r.y, r.w, r.h);
    renderer.setScissor(r.x, r.y, r.w, r.h);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    if (!mon.has) continue;
    const s = Math.min(r.w, r.h);
    const x = r.x + (r.w - s) / 2, y = r.y + (r.h - s) / 2;
    renderer.setViewport(x, y, s, s);
    blitMat.uniforms.map.value = mon.rt.texture;
    blitMat.uniforms.rot.value = -mon.viewRot * D;
    renderer.render(blitScene, blitCam);
  }
  if (femOpen) {
    const r = slotRect(app.femur.slot);
    if (r) {
      renderer.setViewport(r.x, r.y, r.w, r.h);
      renderer.setScissor(r.x, r.y, r.w, r.h);
      renderer.setClearColor(0x161b22, 1);
      renderer.clear();
      app.femur.render(renderer, r, dt);
    }
  }
  renderer.setScissorTest(false);
  requestAnimationFrame(frame);
}

// debugging hook (inspection in the browser console)
window.__cbogen = app;
app.snapshot = (k) => {
  const mon = app.monitors[k];
  const W = mon.rt.width, buf = new Uint8Array(W * W * 4);
  renderer.readRenderTargetPixels(mon.rt, 0, 0, W, W, buf);
  const c = document.createElement('canvas'); c.width = c.height = W;
  const ctx = c.getContext('2d'), im = ctx.createImageData(W, W);
  for (let y = 0; y < W; y++) im.data.set(buf.subarray((W - 1 - y) * W * 4, (W - y) * W * 4), y * W * 4);
  ctx.putImageData(im, 0, 0);
  return c.toDataURL('image/png');
};

// ---------------- boot ----------------
app.femur = new FemurView(app, rig, $('femur'));
initUI(app);
requestAnimationFrame(frame);
const t0 = performance.now();
const bootJobs = [...Object.keys(JOBS).filter((n) => !FX_JOBS.includes(n)), ...fractureJobs(app.fx)];
buildMeshes(bootJobs, { fx: app.fx }, loading.progress).then((meshes) => {
  buildPatient(meshes);
  applyPoses();
  app.ready = true;
  app.setSkin(app.view.skin);
  loading.hide();
  console.info(`meshes ready in ${((performance.now() - t0) / 1000).toFixed(1)} s, float blending: ${drr.floatBlend}`);
  for (const f of app.fxListeners) f(app.fx);
  app.emit();
}).catch((err) => {
  console.error(err);
  $('loadTxt').textContent = 'Fehler beim Erzeugen des Modells: ' + err.message;
});
