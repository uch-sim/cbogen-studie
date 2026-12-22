// Narrow-band marching tetrahedra.
// The Kuhn (Freudenthal) split of every cube into six tetrahedra has no
// ambiguous cases, so the output is a closed, consistently oriented surface.
// Closed surfaces are a hard requirement of the X-ray renderer, which
// integrates attenuation from the entry/exit faces of every mesh.

const OFF = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const TETS = [[0, 1, 2, 6], [0, 1, 5, 6], [0, 3, 2, 6], [0, 3, 7, 6], [0, 4, 5, 6], [0, 4, 7, 6]];

// EDGE[a*8+b] -> (lowerCorner << 3) | type ; type = dx + 2dy + 4dz - 1
const EDGE = new Int32Array(64).fill(-1);
for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) {
  if (a === b) continue;
  const A = OFF[a], B = OFF[b];
  let lo = -1, hi = -1;
  if (A[0] <= B[0] && A[1] <= B[1] && A[2] <= B[2]) { lo = a; hi = b; }
  else if (B[0] <= A[0] && B[1] <= A[1] && B[2] <= A[2]) { lo = b; hi = a; }
  if (lo < 0) continue;
  const d = [OFF[hi][0] - OFF[lo][0], OFF[hi][1] - OFF[lo][1], OFF[hi][2] - OFF[lo][2]];
  EDGE[a * 8 + b] = (lo << 3) | (d[0] + 2 * d[1] + 4 * d[2] - 1);
}

export function polygonize(f, bmin, bmax, h, opt = {}) {
  const C = opt.coarse || 4;
  const ox = bmin[0], oy = bmin[1], oz = bmin[2];
  const nx = Math.max(2, Math.ceil((bmax[0] - ox) / h) + 1);
  const ny = Math.max(2, Math.ceil((bmax[1] - oy) / h) + 1);
  const nz = Math.max(2, Math.ceil((bmax[2] - oz) / h) + 1);
  let evals = 0;

  // ---- coarse grid ----
  const ncx = Math.ceil((nx - 1) / C) + 1, ncy = Math.ceil((ny - 1) / C) + 1, ncz = Math.ceil((nz - 1) / C) + 1;
  const cv = new Float32Array(ncx * ncy * ncz);
  let q = 0;
  for (let K = 0; K < ncz; K++) {
    const z = oz + K * C * h;
    for (let J = 0; J < ncy; J++) {
      const y = oy + J * C * h;
      for (let I = 0; I < ncx; I++) cv[q++] = f(ox + I * C * h, y, z);
    }
  }
  evals += q;
  const ccx = ncx - 1, ccy = ncy - 1, ccz = ncz - 1;
  const thr = C * h * 1.7320508 * 1.2 + 0.3;
  const act = new Uint8Array(ccx * ccy * ccz);
  for (let K = 0; K < ccz; K++) for (let J = 0; J < ccy; J++) for (let I = 0; I < ccx; I++) {
    let mn = 1e9;
    for (let c = 0; c < 8; c++) {
      const o = OFF[c];
      const v = Math.abs(cv[((K + o[2]) * ncy + (J + o[1])) * ncx + I + o[0]]);
      if (v < mn) mn = v;
    }
    if (mn < thr) act[(K * ccy + J) * ccx + I] = 1;
  }
  const actD = new Uint8Array(act.length);
  for (let K = 0; K < ccz; K++) for (let J = 0; J < ccy; J++) for (let I = 0; I < ccx; I++) {
    if (!act[(K * ccy + J) * ccx + I]) continue;
    for (let dk = -1; dk <= 1; dk++) {
      const kk = K + dk; if (kk < 0 || kk >= ccz) continue;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = J + dj; if (jj < 0 || jj >= ccy) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = I + di; if (ii < 0 || ii >= ccx) continue;
          actD[(kk * ccy + jj) * ccx + ii] = 1;
        }
      }
    }
  }

  // ---- fine layers ----
  const NP = nx * ny;
  let L0 = new Float32Array(NP), L1 = new Float32Array(NP);
  const fillLayer = (k, arr) => {
    const K = Math.min((k / C) | 0, ccz - 1);
    const z = oz + k * h;
    const zEdge = k === 0 || k === nz - 1;
    for (let j = 0; j < ny; j++) {
      const J = Math.min((j / C) | 0, ccy - 1);
      const y = oy + j * h, row = j * nx;
      const cb = (K * ccy + J) * ccx, cvb = (K * ncy + J) * ncx;
      const yEdge = zEdge || j === 0 || j === ny - 1;
      for (let i = 0; i < nx; i++) {
        const I = Math.min((i / C) | 0, ccx - 1);
        let v;
        if (actD[cb + I]) {
          v = f(ox + i * h, y, z); evals++;
          if (v > -1e-5 && v < 1e-5) v = 1e-5;
        } else v = cv[cvb + I] < 0 ? -1e3 : 1e3;
        if ((yEdge || i === 0 || i === nx - 1) && v < 1e-3) v = 1e-3; // close the surface at the box
        arr[row + i] = v;
      }
    }
  };

  // ---- output buffers ----
  let pos = new Float32Array(1 << 15), pn = 0;
  let ind = new Uint32Array(1 << 16), inn = 0;
  const cacheK = []; for (let t = 0; t < 7; t++) cacheK.push(new Int32Array(NP).fill(-1));
  const cacheK1 = []; for (let t = 0; t < 3; t++) cacheK1.push(new Int32Array(NP).fill(-1));
  const cval = new Float64Array(8);
  let ci = 0, cj = 0, ck = 0;

  const vert = (a, b) => {
    const e = EDGE[a * 8 + b];
    const lo = e >> 3, type = e & 7;
    const hi = lo === a ? b : a;
    const o = OFF[lo];
    const arr = o[2] === 0 ? cacheK[type] : cacheK1[type];
    const key = (cj + o[1]) * nx + ci + o[0];
    const got = arr[key];
    if (got >= 0) return got;
    const va = cval[lo], vb = cval[hi];
    const t = va / (va - vb);
    const u = OFF[hi];
    if (pn + 3 > pos.length) { const n = new Float32Array(pos.length * 2); n.set(pos); pos = n; }
    pos[pn] = ox + (ci + o[0] + (u[0] - o[0]) * t) * h;
    pos[pn + 1] = oy + (cj + o[1] + (u[1] - o[1]) * t) * h;
    pos[pn + 2] = oz + (ck + o[2] + (u[2] - o[2]) * t) * h;
    const id = pn / 3; pn += 3; arr[key] = id;
    return id;
  };
  const tri = (a, b, c, gx, gy, gz) => {
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
    const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
    const nx_ = uy * vz - uz * vy, ny_ = uz * vx - ux * vz, nz_ = ux * vy - uy * vx;
    if (inn + 3 > ind.length) { const n = new Uint32Array(ind.length * 2); n.set(ind); ind = n; }
    if (nx_ * gx + ny_ * gy + nz_ * gz >= 0) { ind[inn] = a; ind[inn + 1] = b; ind[inn + 2] = c; }
    else { ind[inn] = a; ind[inn + 1] = c; ind[inn + 2] = b; }
    inn += 3;
  };
  const ins = new Int32Array(4), outs = new Int32Array(4);

  fillLayer(0, L0);
  for (let k = 0; k < nz - 1; k++) {
    fillLayer(k + 1, L1);
    ck = k;
    for (let j = 0; j < ny - 1; j++) {
      cj = j;
      for (let i = 0; i < nx - 1; i++) {
        const p = j * nx + i;
        const v0 = L0[p], v1 = L0[p + 1], v2 = L0[p + 1 + nx], v3 = L0[p + nx];
        const v4 = L1[p], v5 = L1[p + 1], v6 = L1[p + 1 + nx], v7 = L1[p + nx];
        const neg = (v0 < 0) + (v1 < 0) + (v2 < 0) + (v3 < 0) + (v4 < 0) + (v5 < 0) + (v6 < 0) + (v7 < 0);
        if (neg === 0 || neg === 8) continue;
        ci = i;
        cval[0] = v0; cval[1] = v1; cval[2] = v2; cval[3] = v3; cval[4] = v4; cval[5] = v5; cval[6] = v6; cval[7] = v7;
        for (let tt = 0; tt < 6; tt++) {
          const T = TETS[tt];
          let ni = 0, no = 0;
          for (let c = 0; c < 4; c++) { const cc = T[c]; if (cval[cc] < 0) ins[ni++] = cc; else outs[no++] = cc; }
          if (ni === 0 || no === 0) continue;
          // outward reference direction: from inside corners towards outside corners
          let gx = 0, gy = 0, gz = 0;
          for (let c = 0; c < no; c++) { const o = OFF[outs[c]]; gx += o[0] / no; gy += o[1] / no; gz += o[2] / no; }
          for (let c = 0; c < ni; c++) { const o = OFF[ins[c]]; gx -= o[0] / ni; gy -= o[1] / ni; gz -= o[2] / ni; }
          if (ni === 1) {
            tri(vert(ins[0], outs[0]), vert(ins[0], outs[1]), vert(ins[0], outs[2]), gx, gy, gz);
          } else if (ni === 3) {
            tri(vert(outs[0], ins[0]), vert(outs[0], ins[1]), vert(outs[0], ins[2]), gx, gy, gz);
          } else {
            const A = vert(ins[0], outs[0]), B = vert(ins[0], outs[1]), Cc = vert(ins[1], outs[1]), D = vert(ins[1], outs[0]);
            tri(A, B, Cc, gx, gy, gz);
            tri(A, Cc, D, gx, gy, gz);
          }
        }
      }
    }
    // roll layers and edge caches
    const tmp = L0; L0 = L1; L1 = tmp;
    for (let t = 0; t < 3; t++) { const a = cacheK[t]; cacheK[t] = cacheK1[t]; cacheK1[t] = a; a.fill(-1); }
    for (let t = 3; t < 7; t++) cacheK[t].fill(-1);
  }

  const positions = pos.slice(0, pn);
  const indices = ind.slice(0, inn);
  // area-weighted vertex normals
  const normals = new Float32Array(pn);
  for (let t = 0; t < inn; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx_ = uy * vz - uz * vy, ny_ = uz * vx - ux * vz, nz_ = ux * vy - uy * vx;
    normals[a] += nx_; normals[a + 1] += ny_; normals[a + 2] += nz_;
    normals[b] += nx_; normals[b + 1] += ny_; normals[b + 2] += nz_;
    normals[c] += nx_; normals[c + 1] += ny_; normals[c + 2] += nz_;
  }
  for (let v = 0; v < pn; v += 3) {
    const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1;
    normals[v] /= l; normals[v + 1] /= l; normals[v + 2] /= l;
  }
  return { positions, normals, indices, evals, grid: [nx, ny, nz] };
}

// Checks that every edge is shared by exactly two triangles with opposite
// orientation. Returns the number of offending edges (0 = watertight).
export function openEdges(indices) {
  const m = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e], b = indices[t + ((e + 1) % 3)];
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      m.set(key, (m.get(key) || 0) + (a < b ? 1 : -1));
    }
  }
  let bad = 0;
  for (const v of m.values()) if (v !== 0) bad++;
  return bad;
}
