// Reduction aids: ball-spike pushers on the proximal fragment of the
// reverse-oblique (31A3) and subtrochanteric fractures. P pushes from ventral
// against the flexion, M from lateral against the abduction. Each one sits with
// its ball on the bone surface of the head-neck fragment and moves with it. It
// is steel, so it shows in the X-ray image. It is taken out once the nail holds
// the reduction.
import * as THREE from 'three';
import { DMU } from './drr.js';
import { femurPart } from './femur.js';
import { fracture } from './fractures.js';
import { wireMat } from './scene.js';
import { BALL_R } from './implantsdf.js';
import { v3 } from './sdf.js';

export const AID_KEYS = ['P', 'M'];

export class Aids {
  constructor(parent, drr, geo) {
    this.items = {};
    for (const k of AID_KEYS) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      const vis = new THREE.Mesh(geo, wireMat);
      vis.castShadow = vis.receiveShadow = true;
      g.add(vis, drr.make(geo, DMU.steel));
      g.visible = false;
      parent.add(g);
      this.items[k] = g;
    }
    this.contact = {};
  }

  // where each pusher touches the head-neck fragment: coming from outside
  // along its push direction, the first point on the surface of that fragment
  setFracture(fx) {
    const F = fracture(fx);
    this.contact = {};
    if (!F.aids) return;
    const o = femurPart('prox', fx).o;
    for (const k of Object.keys(F.aids)) {
      const a = F.aids[k], d = v3.norm(a.dir), out = v3.norm(a.out);
      let p = null;
      for (let t = 70; t > -40; t -= 0.5) {
        const q = v3.add(a.from, v3.mul(d, t));
        if (o(q[0], q[1], q[2]) < 0) { p = q; break; }
      }
      if (!p) continue;
      // ball on the surface, the spike in the cortex
      const c = v3.add(p, v3.mul(out, BALL_R - 1));
      const z = new THREE.Vector3(...out);
      const h = Math.abs(z.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const x = new THREE.Vector3().crossVectors(h, z).normalize(), y = new THREE.Vector3().crossVectors(z, x);
      this.contact[k] = { m: new THREE.Matrix4().makeBasis(x, y, z).setPosition(c[0], c[1], c[2]), label: a.label };
    }
  }

  // st: reduction state (P, M in mm); show: false once the nail is in
  update(st, show) {
    for (const k of AID_KEYS) {
      const g = this.items[k], c = this.contact[k];
      const on = !!(show && c && (st[k] || 0) > 0.05);
      g.visible = on;
      if (on) { g.matrix.copy(c.m); g.matrixWorldNeedsUpdate = true; }
    }
  }
}
