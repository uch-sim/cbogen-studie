// Signed-distance primitives in millimetres. Scalar, allocation-free API so the
// mesher can evaluate millions of points without garbage collection.
// Every primitive exposes eval(x,y,z) and a bounding sphere (bc, br) used to
// skip far-away primitives inside unions.

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const mix = (a, b, t) => a + (b - a) * t;
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export function smin(a, b, k) {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}
export function smax(a, b, k) {
  return -smin(-a, -b, k);
}

// ---------- small vector helpers (arrays, only used at build time) ----------
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

// 3x3 rotation matrices stored row-major as length-9 arrays
export const m3 = {
  ident: () => [1, 0, 0, 0, 1, 0, 0, 0, 1],
  axisAngle(ax, ang) {
    const [x, y, z] = v3.norm(ax), c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y,
            t * x * y + s * z, t * y * y + c, t * y * z - s * x,
            t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  },
  mul(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  },
  apply(m, p) {
    return [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];
  },
  transpose: (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]],
  // frame whose local z axis is `zAxis` and local x axis is as close as possible to `xHint`
  frame(zAxis, xHint) {
    const z = v3.norm(zAxis);
    let x = v3.sub(xHint, v3.mul(z, v3.dot(xHint, z)));
    x = v3.norm(x);
    const y = v3.cross(z, x);
    // rows = local axes -> maps world->local
    return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]];
  },
};

// ---------------------------------- primitives ----------------------------------
export class Sphere {
  constructor(c, r) { this.cx = c[0]; this.cy = c[1]; this.cz = c[2]; this.r = r; this.bc = c; this.br = r; }
  eval(x, y, z) { const dx = x - this.cx, dy = y - this.cy, dz = z - this.cz; return Math.sqrt(dx * dx + dy * dy + dz * dz) - this.r; }
}

// ellipsoid, optionally rotated (rot = world->local 3x3)
export class Ellipsoid {
  constructor(c, r, rot) {
    this.cx = c[0]; this.cy = c[1]; this.cz = c[2];
    this.rx = r[0]; this.ry = r[1]; this.rz = r[2];
    this.m = rot || null; this.bc = c; this.br = Math.max(r[0], r[1], r[2]);
  }
  eval(x, y, z) {
    let px = x - this.cx, py = y - this.cy, pz = z - this.cz;
    const m = this.m;
    if (m) { const a = m[0] * px + m[1] * py + m[2] * pz, b = m[3] * px + m[4] * py + m[5] * pz, c = m[6] * px + m[7] * py + m[8] * pz; px = a; py = b; pz = c; }
    const ax = px / this.rx, ay = py / this.ry, az = pz / this.rz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = ax / this.rx, by = ay / this.ry, bz = az / this.rz;
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    if (k1 < 1e-9) return -Math.min(this.rx, this.ry, this.rz);
    return (k0 * (k0 - 1)) / k1;
  }
}

// tapered capsule (exact, Inigo Quilez). r1 at a, r2 at b.
export class RoundCone {
  constructor(a, b, r1, r2 = r1) {
    this.ax = a[0]; this.ay = a[1]; this.az = a[2];
    this.bax = b[0] - a[0]; this.bay = b[1] - a[1]; this.baz = b[2] - a[2];
    this.l2 = this.bax * this.bax + this.bay * this.bay + this.baz * this.baz;
    this.rr = r1 - r2; this.a2 = this.l2 - this.rr * this.rr; this.il2 = 1 / this.l2;
    this.r1 = r1; this.r2 = r2;
    this.bc = v3.lerp(a, b, 0.5); this.br = Math.sqrt(this.l2) / 2 + Math.max(r1, r2);
  }
  eval(x, y, z) {
    const pax = x - this.ax, pay = y - this.ay, paz = z - this.az;
    const l2 = this.l2, bax = this.bax, bay = this.bay, baz = this.baz;
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2, z2 = zz * zz * l2;
    const rr = this.rr, a2 = this.a2, il2 = this.il2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - this.r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - this.r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - this.r1;
  }
}

// round cone with elliptical cross-section: the local "w" axis is squeezed.
export class EllipticCone {
  constructor(a, b, r1, r2, wAxis, squeeze) {
    const ax = v3.norm(v3.sub(b, a));
    this.m = m3.frame(ax, wAxis); // local x = w (squeezed), z = axis
    this.ox = a[0]; this.oy = a[1]; this.oz = a[2];
    this.s = squeeze; this.L = v3.len(v3.sub(b, a));
    this.cone = new RoundCone([0, 0, 0], [0, 0, this.L], r1, r2);
    this.f = (1 + squeeze) / 2;
    this.bc = v3.lerp(a, b, 0.5); this.br = this.L / 2 + Math.max(r1, r2);
  }
  eval(x, y, z) {
    const px = x - this.ox, py = y - this.oy, pz = z - this.oz, m = this.m;
    const lx = (m[0] * px + m[1] * py + m[2] * pz) / this.s;
    const ly = m[3] * px + m[4] * py + m[5] * pz;
    const lz = m[6] * px + m[7] * py + m[8] * pz;
    return this.cone.eval(lx, ly, lz) * this.f;
  }
}

// unsigned distance to a triangle minus half thickness -> thick, rounded plate
export class ThickTri {
  constructor(a, b, c, thick) {
    this.a = a; this.b = b; this.c = c; this.t = thick / 2;
    this.ba = v3.sub(b, a); this.cb = v3.sub(c, b); this.ac = v3.sub(a, c);
    this.nor = v3.cross(this.ba, this.ac);
    this.n2 = v3.dot(this.nor, this.nor);
    this.e0 = v3.cross(this.ba, this.nor); this.e1 = v3.cross(this.cb, this.nor); this.e2 = v3.cross(this.ac, this.nor);
    this.iba = 1 / v3.dot(this.ba, this.ba); this.icb = 1 / v3.dot(this.cb, this.cb); this.iac = 1 / v3.dot(this.ac, this.ac);
    const cen = v3.mul(v3.add(v3.add(a, b), c), 1 / 3);
    this.bc = cen; this.br = Math.max(v3.len(v3.sub(a, cen)), v3.len(v3.sub(b, cen)), v3.len(v3.sub(c, cen))) + this.t;
  }
  eval(x, y, z) {
    const a = this.a, b = this.b, c = this.c;
    const pax = x - a[0], pay = y - a[1], paz = z - a[2];
    const pbx = x - b[0], pby = y - b[1], pbz = z - b[2];
    const pcx = x - c[0], pcy = y - c[1], pcz = z - c[2];
    const e0 = this.e0, e1 = this.e1, e2 = this.e2;
    const s = Math.sign(e0[0] * pax + e0[1] * pay + e0[2] * paz) + Math.sign(e1[0] * pbx + e1[1] * pby + e1[2] * pbz) + Math.sign(e2[0] * pcx + e2[1] * pcy + e2[2] * pcz);
    let d2;
    if (s < 2) {
      const ba = this.ba, cb = this.cb, ac = this.ac;
      let t = clamp((ba[0] * pax + ba[1] * pay + ba[2] * paz) * this.iba, 0, 1);
      let qx = ba[0] * t - pax, qy = ba[1] * t - pay, qz = ba[2] * t - paz;
      d2 = qx * qx + qy * qy + qz * qz;
      t = clamp((cb[0] * pbx + cb[1] * pby + cb[2] * pbz) * this.icb, 0, 1);
      qx = cb[0] * t - pbx; qy = cb[1] * t - pby; qz = cb[2] * t - pbz;
      d2 = Math.min(d2, qx * qx + qy * qy + qz * qz);
      t = clamp((ac[0] * pcx + ac[1] * pcy + ac[2] * pcz) * this.iac, 0, 1);
      qx = ac[0] * t - pcx; qy = ac[1] * t - pcy; qz = ac[2] * t - pcz;
      d2 = Math.min(d2, qx * qx + qy * qy + qz * qz);
    } else {
      const n = this.nor; const d = n[0] * pax + n[1] * pay + n[2] * paz;
      d2 = (d * d) / this.n2;
    }
    return Math.sqrt(d2) - this.t;
  }
}

// capped cylinder along an arbitrary axis (exact), used for holes and bolts
export class Cylinder {
  constructor(a, b, r) {
    this.ax = a[0]; this.ay = a[1]; this.az = a[2];
    this.bax = b[0] - a[0]; this.bay = b[1] - a[1]; this.baz = b[2] - a[2];
    this.baba = this.bax * this.bax + this.bay * this.bay + this.baz * this.baz;
    this.r = r; this.bc = v3.lerp(a, b, 0.5); this.br = Math.sqrt(this.baba) / 2 + r;
  }
  eval(x, y, z) {
    const pax = x - this.ax, pay = y - this.ay, paz = z - this.az;
    const baba = this.baba, paba = pax * this.bax + pay * this.bay + paz * this.baz;
    const cx0 = pax * baba - this.bax * paba, cy0 = pay * baba - this.bay * paba, cz0 = paz * baba - this.baz * paba;
    const xx = Math.sqrt(cx0 * cx0 + cy0 * cy0 + cz0 * cz0) - this.r * baba;
    const yy = Math.abs(paba - baba * 0.5) - baba * 0.5;
    const x2 = xx * xx, y2 = yy * yy * baba;
    const d = Math.max(xx, yy) < 0 ? -Math.min(x2, y2) : (xx > 0 ? x2 : 0) + (yy > 0 ? y2 : 0);
    return (Math.sign(d) * Math.sqrt(Math.abs(d))) / baba;
  }
}

// rounded box: centre c, half extents h, rot = world->local 3x3 (optional), edge radius r
export class RoundBox {
  constructor(c, h, rot, r) {
    this.cx = c[0]; this.cy = c[1]; this.cz = c[2];
    this.hx = h[0] - r; this.hy = h[1] - r; this.hz = h[2] - r; this.r = r;
    this.m = rot || null; this.bc = c; this.br = Math.hypot(h[0], h[1], h[2]);
  }
  eval(x, y, z) {
    let px = x - this.cx, py = y - this.cy, pz = z - this.cz;
    const m = this.m;
    if (m) { const a = m[0] * px + m[1] * py + m[2] * pz, b = m[3] * px + m[4] * py + m[5] * pz, c = m[6] * px + m[7] * py + m[8] * pz; px = a; py = b; pz = c; }
    const qx = Math.abs(px) - this.hx, qy = Math.abs(py) - this.hy, qz = Math.abs(pz) - this.hz;
    const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0, oz = qz > 0 ? qz : 0;
    const inner = Math.max(qx, qy, qz);
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + (inner < 0 ? inner : 0) - this.r;
  }
}

// rounded elliptic cylinder (vertebral body): axis a->b, radii rx (along xHint), ry, rounding rr
export class EllipticDisc {
  constructor(a, b, rx, ry, xHint, round = 3) {
    const ax = v3.sub(b, a); this.h = v3.len(ax) / 2;
    this.m = m3.frame(ax, xHint); const c = v3.lerp(a, b, 0.5);
    this.cx = c[0]; this.cy = c[1]; this.cz = c[2]; this.rx = rx - round; this.ry = ry - round; this.rd = round;
    this.bc = c; this.br = Math.hypot(Math.max(rx, ry), this.h);
  }
  eval(x, y, z) {
    const px = x - this.cx, py = y - this.cy, pz = z - this.cz, m = this.m;
    const lx = m[0] * px + m[1] * py + m[2] * pz, ly = m[3] * px + m[4] * py + m[5] * pz, lz = m[6] * px + m[7] * py + m[8] * pz;
    const k = Math.sqrt((lx / this.rx) ** 2 + (ly / this.ry) ** 2);
    const dr = (k - 1) * Math.min(this.rx, this.ry);
    const dz = Math.abs(lz) - (this.h - this.rd);
    const ox = Math.max(dr, 0), oz = Math.max(dz, 0);
    return Math.min(Math.max(dr, dz), 0) + Math.sqrt(ox * ox + oz * oz) - this.rd;
  }
}

// ---------------------------------- combinators ----------------------------------
// smooth union with bounding-sphere culling
export class Union {
  constructor(children, k = 0) {
    this.c = children; this.k = k;
    // bounding sphere of the union (loose)
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const ch of children) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], ch.bc[i] - ch.br); hi[i] = Math.max(hi[i], ch.bc[i] + ch.br); }
    this.bc = v3.lerp(lo, hi, 0.5); this.br = v3.len(v3.sub(hi, lo)) / 2;
  }
  eval(x, y, z) {
    let d = 1e9; const k = this.k, c = this.c;
    for (let i = 0; i < c.length; i++) {
      const ch = c[i];
      const dx = x - ch.bc[0], dy = y - ch.bc[1], dz = z - ch.bc[2];
      const lb = Math.sqrt(dx * dx + dy * dy + dz * dz) - ch.br;
      if (lb > d + k) continue;
      d = smin(d, ch.eval(x, y, z), k);
    }
    return d;
  }
}

// generic function node with bounding sphere
export class Fn {
  constructor(fn, bc, br) { this.fn = fn; this.bc = bc; this.br = br; }
  eval(x, y, z) { return this.fn(x, y, z); }
}

// deterministic smooth pseudo-noise (sum of sine products), amplitude ~ +-1
export function wobble(x, y, z, s) {
  return 0.55 * Math.sin(0.23 * x + 0.11 * y + s) * Math.sin(0.19 * z - 0.07 * x + 1.7 * s)
    + 0.30 * Math.sin(0.47 * y + 0.31 * z + 2.1 * s) * Math.sin(0.41 * x + 0.9 + s)
    + 0.15 * Math.sin(1.1 * x + 0.7 * z + 3.3 * s) * Math.sin(0.9 * y - 0.6 * z + 0.4);
}
