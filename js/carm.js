// Mobile C-arm with image intensifier.
// Geometry: focal spot 680 mm below the iso-centre, input screen 320 mm above
// (SID 1000 mm), arc radius 720 mm. Degrees of freedom:
//   x/y/z  position of the iso-centre (cart moved, column height)
//   phi    swivel = aiming direction of the arm (0° = towards the head,
//          90° = across the patient, towards the injured side)
//   theta  orbital rotation of the C in its rail (0° = AP, II up; 90° =
//          horizontal beam along the arm, II towards the cart)
//   psi    angulation of the C about the arm axis
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const CA = { SID: 1000, SOD: 680, R: 720, II_R: 160, FIELDS: [230, 170, 130] }; // 9" image intensifier
export const LIMITS = {
  x: [-250, 450], y: [820, 1300], z: [-450, 1000],
  phi: [-40, 180], theta: [-45, 105], psi: [-45, 45],
};
const D = Math.PI / 180;
// colour code of the three rotations, the same in the HUD and on the sliders
export const CARM_COLORS = { orbit: 0xf39a2b, swivel: 0x35b56a, tilt: 0xa877ff };

// mask of the laser cross: two thin lines through the centre with a faint glow
function laserTexture() {
  const N = 1024, data = new Uint8Array(N * N * 4);
  const line = (d) => Math.exp(-(d * d) / (2 * 1.5 * 1.5)) + 0.08 * Math.exp(-(d * d) / (2 * 6 * 6));
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const v = Math.min(1, line(i + 0.5 - N / 2) + line(j + 0.5 - N / 2));
      const q = (j * N + i) * 4;
      data[q] = data[q + 1] = data[q + 2] = Math.round(255 * v);
      data[q + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class CArm {
  constructor() {
    this.state = { x: 88, y: 995, z: 10, phi: 40, theta: 0, psi: 0, field: 230 };
    this.root = new THREE.Group();
    this.prop = new THREE.Group();
    this.orb = new THREE.Group();
    this.root.add(this.prop);
    this.prop.add(this.orb);
    this.handles = { move: [], orbit: [], swivel: [], tilt: [] };
    this.highlightable = [];
    this.build();
    this.apply();
  }

  mat(color, rough = 0.45, metal = 0.05) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    this.highlightable.push(m);
    return m;
  }

  build() {
    const shellO = this.mat(0xe9edf1, 0.38), shellM = this.mat(0xe9edf1, 0.38), shellT = this.mat(0xe9edf1, 0.38);
    const shell = shellO, dark = this.mat(0x3a4048, 0.6), accent = this.mat(0x3e7bd6, 0.5);
    const tag = (mesh, kind) => { mesh.userData.handle = kind; this.handles[kind].push(mesh); mesh.castShadow = true; return mesh; };

    // ---- the C (orbital group) ----
    const arcGeo = new THREE.TorusGeometry(CA.R, 52, 18, 96, Math.PI * 1.06);
    const arc = tag(new THREE.Mesh(arcGeo, shell), 'orbit');
    arc.rotation.z = Math.PI / 2 - Math.PI * 0.03;
    arc.scale.z = 0.8;
    this.orb.add(arc);
    // orbital: coloured rail along the outside of the C
    const orbMat = new THREE.MeshStandardMaterial({ color: CARM_COLORS.orbit, roughness: 0.5, emissive: 0x5a2c00, emissiveIntensity: 0.35 });
    this.highlightable.push(orbMat);
    const rail = tag(new THREE.Mesh(new THREE.TorusGeometry(CA.R + 50, 13, 8, 96, Math.PI * 1.06), orbMat), 'orbit');
    rail.rotation.z = arc.rotation.z;
    this.orb.add(rail);
    // image intensifier
    const ii = new THREE.Group();
    const iiBody = tag(new THREE.Mesh(new THREE.CylinderGeometry(CA.II_R, CA.II_R + 8, 240, 64), shell), 'orbit');
    iiBody.position.y = 320 + 120;
    const iiFace = new THREE.Mesh(new THREE.CylinderGeometry(CA.II_R - 6, CA.II_R - 6, 4, 64), dark);
    iiFace.position.y = 320 + 1;
    const iiRing = new THREE.Mesh(new THREE.TorusGeometry(CA.II_R - 2, 7, 10, 64), accent);
    iiRing.rotation.x = Math.PI / 2; iiRing.position.y = 322;
    const cam = tag(new THREE.Mesh(new THREE.CylinderGeometry(110, 140, 170, 48), shell), 'orbit');
    cam.position.y = 560 + 85;
    ii.add(iiBody, iiFace, iiRing, cam);
    this.orb.add(ii);
    // tube housing with collimator
    const tube = tag(new THREE.Mesh(new RoundedBoxGeometry(170, 150, 300, 4, 22), shell), 'orbit');
    tube.position.set(0, -CA.SOD - 20, 0);
    const coll = new THREE.Mesh(new RoundedBoxGeometry(130, 70, 130, 3, 10), dark);
    coll.position.set(0, -CA.SOD + 80, 0);
    this.orb.add(tube, coll);
    // beam (shown during exposure) and central ray
    const half = CA.FIELDS[0] / 2;
    const beamGeo = new THREE.ConeGeometry(half, CA.SID, 64, 1, true);
    this.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    this.beam.rotation.x = Math.PI;
    this.beam.position.y = -CA.SOD + CA.SID / 2;
    this.beam.visible = false;
    this.beam.renderOrder = 10;
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -CA.SOD, 0), new THREE.Vector3(0, CA.SID - CA.SOD, 0)]);
    this.ray = new THREE.Line(rayGeo, new THREE.LineDashedMaterial({ color: 0xff5a3c, dashSize: 14, gapSize: 9, transparent: true, opacity: 0.9, depthTest: false }));
    this.ray.computeLineDistances();
    this.ray.renderOrder = 11;
    this.orb.add(this.beam, this.ray);

    // ---- carriage (rotates with angulation, not with the orbit) ----
    const carriage = tag(new THREE.Mesh(new RoundedBoxGeometry(150, 300, 230, 4, 25), shellT), 'tilt');
    carriage.position.set(-CA.R - 85, 0, 0);
    this.prop.add(carriage);
    // angulation: coloured ring around the arm axis at the carriage
    const angMat = new THREE.MeshStandardMaterial({ color: CARM_COLORS.tilt, roughness: 0.5, emissive: 0x2a1060, emissiveIntensity: 0.35 });
    this.highlightable.push(angMat);
    const angRing = tag(new THREE.Mesh(new THREE.TorusGeometry(118, 12, 10, 48), angMat), 'tilt');
    angRing.rotation.y = Math.PI / 2;
    angRing.position.set(-CA.R - 168, 0, 0);
    this.prop.add(angRing);

    // ---- arm, column and cart (fixed to the swivel frame) ----
    const arm = tag(new THREE.Mesh(new RoundedBoxGeometry(420, 150, 170, 4, 30), shellM), 'move');
    arm.position.set(-CA.R - 160 - 210, 0, 0);
    const armBand = new THREE.Mesh(new THREE.BoxGeometry(400, 12, 172), accent);
    armBand.position.set(-CA.R - 370, -40, 0);
    this.column = tag(new THREE.Mesh(new THREE.BoxGeometry(170, 1, 210), shellM), 'move');
    this.cart = new THREE.Group();
    const base = tag(new THREE.Mesh(new RoundedBoxGeometry(980, 260, 700, 5, 60), shellM), 'move');
    base.position.set(0, 130 + 60, 0);
    const baseBand = new THREE.Mesh(new THREE.BoxGeometry(984, 30, 704), dark);
    baseBand.position.set(0, 70, 0);
    const handle = tag(new THREE.Mesh(new THREE.TorusGeometry(260, 18, 10, 40, Math.PI), dark), 'move');
    handle.rotation.y = Math.PI / 2; handle.position.set(-520, 420, 0);
    const wheelGeo = new THREE.CylinderGeometry(55, 55, 40, 24);
    for (const [wx, wz] of [[-400, 300], [-400, -300], [400, 300], [400, -300]]) {
      const w = new THREE.Mesh(wheelGeo, dark);
      w.rotation.x = Math.PI / 2; w.position.set(wx, 55, wz);
      this.cart.add(w);
    }
    this.cart.add(base, baseBand, handle);
    this.cart.position.set(-CA.R - 520 - 300, 0, 0);
    this.root.add(arm, armBand, this.column, this.cart);

    // ---- swivel handle: ring segment on the floor around the iso-centre ----
    const ringGeo = new THREE.TorusGeometry(520, 16, 10, 80, Math.PI * 0.55);
    this.swivelRing = tag(new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({ color: CARM_COLORS.swivel, roughness: 0.5, emissive: 0x0b4a22, emissiveIntensity: 0.4 })), 'swivel');
    this.highlightable.push(this.swivelRing.material);
    this.swivelRing.rotation.x = -Math.PI / 2;
    this.swivelRing.rotation.z = Math.PI - Math.PI * 0.275;
    this.swivelFloor = new THREE.Group();
    this.swivelFloor.add(this.swivelRing);
    this.root.add(this.swivelFloor);
    this.root.traverse((o) => { if (o.isMesh && o !== this.beam) o.castShadow = o.receiveShadow = true; });

    // ---- laser crosshair: two fan beams whose planes contain the central
    // ray, one emitter in the image intensifier, one at the collimator. A
    // spot light with a cross-shaped mask and a shadow map, so the cross only
    // appears on the first surface the beam meets. The colour is red with
    // negative green/blue, so the lines read as saturated red on any surface.
    this.hardware = [];
    this.root.traverse((o) => { if ((o.isMesh || o.isLine) && o !== this.beam && o !== this.ray) this.hardware.push(o); });
    const tex = laserTexture();
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    this.lasers = {};
    for (const [k, y0, y1] of [['ii', 310, -CA.SOD], ['tube', -CA.SOD + 118, CA.SID - CA.SOD]]) {
      // range 3 m: the shadow camera's far plane follows it, and beyond that
      // plane three.js would light without the cross mask (a red wash)
      const L = new THREE.SpotLight(0xffffff, 30, 3000, 36 * D, 0.35, 0);
      L.color.setRGB(1, -0.5, -0.5);
      L.position.set(0, y0, 0);
      L.target.position.set(0, y1, 0);
      L.map = tex;
      L.castShadow = true;
      L.shadow.mapSize.set(1024, 1024);
      L.shadow.camera.near = 4;
      L.shadow.bias = -0.0004;
      L.shadow.normalBias = 0.8;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(4, 12, 8), dotMat);
      dot.position.set(0, y0 + (y1 > y0 ? -3 : 3), 0);
      L.userData.dot = dot;
      this.orb.add(L, L.target, dot);
      this.lasers[k] = L;
    }
    this.setLaser('ii');
  }

  // 'ii' | 'tube' | 'both' | 'off'
  setLaser(mode) {
    this.laserMode = mode;
    for (const [k, L] of Object.entries(this.lasers)) {
      L.visible = mode === 'both' || mode === k;
      L.userData.dot.visible = L.visible && this.hardwareOn !== false;
    }
  }

  // C-arm housing on/off (the detector view hides it); lasers stay on
  setHardwareVisible(on) {
    this.hardwareOn = on;
    for (const o of this.hardware) o.visible = on;
    this.setLaser(this.laserMode);
  }

  // simple solids for the collision model, in the frames of the moving parts
  // (same dimensions as the visible housings above)
  solids() {
    const s = this.state, h = s.y - 150;
    const ROT = Math.PI / 2 - Math.PI * 0.03, SPAN = Math.PI * 1.06;
    return [
      { name: 'Bogen', frame: this.orb, kind: 'arc', R: CA.R, r: 52, rz: 52 * 0.8, a0: ROT, span: SPAN },
      { name: 'Bildverstärker', frame: this.orb, kind: 'cyl', c: [0, 437.5, 0], r: CA.II_R + 8, hh: 122.5 },
      { name: 'Bildverstärker', frame: this.orb, kind: 'cyl', c: [0, 645, 0], r: 140, hh: 85 },
      { name: 'Röhre', frame: this.orb, kind: 'box', c: [0, -CA.SOD - 20, 0], h: [85, 75, 150], r: 22 },
      { name: 'Röhre', frame: this.orb, kind: 'box', c: [0, -CA.SOD + 80, 0], h: [65, 35, 65], r: 10 },
      { name: 'Schlitten', frame: this.prop, kind: 'box', c: [-CA.R - 85, 0, 0], h: [75, 150, 115], r: 25 },
      { name: 'Arm', frame: this.root, kind: 'box', c: [-CA.R - 370, 0, 0], h: [210, 75, 86], r: 30 },
      { name: 'Säule', frame: this.root, kind: 'box', c: [-CA.R - 620, -s.y + 150 + h / 2, 0], h: [85, h / 2, 105], r: 0 },
      { name: 'Gerätewagen', frame: this.root, kind: 'box', c: [-CA.R - 820, -s.y + 190, 0], h: [490, 130, 350], r: 60 },
    ];
  }

  clampState() {
    const s = this.state;
    for (const k of Object.keys(LIMITS)) s[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], s[k]));
  }

  apply() {
    this.clampState();
    const s = this.state;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(0, Math.PI / 2 - s.phi * D, 0);
    this.prop.rotation.set(s.psi * D, 0, 0);
    this.orb.rotation.set(0, 0, s.theta * D);
    // column from the floor to the arm
    const h = s.y - 150;
    this.column.scale.y = h;
    this.column.position.set(-CA.R - 520 - 100, -s.y + 150 + h / 2, 0);
    this.cart.position.y = -s.y;
    this.swivelFloor.position.y = -s.y + 4;
    // beam cone matches the selected field
    const k = s.field / CA.FIELDS[0];
    this.beam.scale.set(k, 1, k);
    this.root.updateMatrixWorld(true);
    // laser cross aligned with the image axes
    if (this.lasers) {
      const e = this.orb.matrixWorld.elements;
      for (const L of Object.values(this.lasers)) L.shadow.camera.up.set(e[0], e[1], e[2]).normalize();
    }
  }

  // imaging geometry in world coordinates
  geometry() {
    const o = this.orb;
    o.updateMatrixWorld(true);
    const src = new THREE.Vector3(0, -CA.SOD, 0).applyMatrix4(o.matrixWorld);
    const det = new THREE.Vector3(0, CA.SID - CA.SOD, 0).applyMatrix4(o.matrixWorld);
    const iso = new THREE.Vector3(0, 0, 0).applyMatrix4(o.matrixWorld);
    const e = o.matrixWorld.elements;
    const v = new THREE.Vector3(e[0], e[1], e[2]).normalize();   // local +X: image up
    const b = new THREE.Vector3(e[4], e[5], e[6]).normalize();   // local +Y: beam
    const u = new THREE.Vector3(e[8], e[9], e[10]).normalize();  // local +Z: image right (seen from the II side)
    return { src, det, iso, u, v, b, sid: CA.SID, sod: CA.SOD, half: this.state.field / 2 };
  }

  setHighlight(kind) {
    for (const k of Object.keys(this.handles)) {
      for (const m of this.handles[k]) {
        const mat = m.material;
        if (!mat.emissive) continue;
        if (!mat.userData.base) mat.userData.base = mat.emissive.getHex();
        mat.emissive.setHex(k === kind ? 0x24508f : mat.userData.base);
      }
    }
  }
}
