// Path of a guide wire through the fragments of the proximal femur.
// The wire is driven straight ahead. Each step checks what the tip is in:
// soft tissue, the cortex, or the cancellous/medullary space of a fragment.
// Where the tip meets a cortical wall it either glances off and slides along
// the wall (shallow angle: inside the canal the wire is guided by the inner
// cortex), or it drills through (steep angle). Fragment surfaces at the
// fracture are open, so a wire that leaves the head-neck fragment enters the
// shaft canal only if the canal lies in its way, otherwise it runs on outside
// the bone. All coordinates are in the frame of the head-neck fragment.
import { femurPart, femurBox } from './femur.js';
import { fracture, DEFAULT_FX } from './fractures.js';
import { M4 } from './pose.js';

const D = Math.PI / 180;
export const FRAGS = ['prox', 'lt', 'shaft'];
export const STEP = 1.0;                // mm per step
export const GLANCE_INNER = 25 * D;     // largest angle that still glances off the inner cortex
export const GLANCE_OUTER = 30 * D;     // ... off the outer surface of a fragment

// fragment SDFs per fracture model (fx); fragments the model does not have are left out
const SDF = {};
function sdfs(fx = DEFAULT_FX) {
  if (!SDF[fx]) {
    const S = {}, F = fracture(fx);
    for (const k of FRAGS) {
      if (k === 'lt' && !F.lt) continue;
      const p = femurPart(k, fx); S[k] = { o: p.o, i: p.i, box: femurBox(k, fx) };
    }
    SDF[fx] = S;
  }
  return SDF[fx];
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const inBox = (q, b, m) => q[0] > b[0][0] - m && q[0] < b[1][0] + m && q[1] > b[0][1] - m && q[1] < b[1][1] + m && q[2] > b[0][2] - m && q[2] < b[1][2] + m;

// what the point p lies in: { kind: 'soft' | 'marrow' | 'cortex', frag }
export function classify(p, T, fx) {
  const S = sdfs(fx);
  let cortex = null, marrow = null;
  for (const k of FRAGS) {
    if (!S[k] || !T[k]) continue;
    const q = M4.apply(T[k], p);
    if (!inBox(q, S[k].box, 3)) continue;
    if (S[k].o(q[0], q[1], q[2]) >= 0) continue;
    if (S[k].i(q[0], q[1], q[2]) < 0) { if (!marrow) marrow = k; } else if (!cortex) cortex = k;
  }
  if (cortex) return { kind: 'cortex', frag: cortex };
  if (marrow) return { kind: 'marrow', frag: marrow };
  return { kind: 'soft', frag: null };
}

// unit gradient of a fragment SDF at p, in the head-neck frame
function gradient(f, M, p) {
  const q = M4.apply(M, p), h = 0.35;
  const g = [
    f(q[0] + h, q[1], q[2]) - f(q[0] - h, q[1], q[2]),
    f(q[0], q[1] + h, q[2]) - f(q[0], q[1] - h, q[2]),
    f(q[0], q[1], q[2] + h) - f(q[0], q[1], q[2] - h),
  ];
  // back with the transposed rotation (M is rigid)
  return norm([M[0] * g[0] + M[1] * g[1] + M[2] * g[2], M[4] * g[0] + M[5] * g[1] + M[6] * g[2], M[8] * g[0] + M[9] * g[1] + M[10] * g[2]]);
}

// start, dir: in the head-neck frame; T: { prox, lt, shaft } head-neck frame -> fragment frame
// fx: fracture model. Returns the polyline (one point per mm), the medium at
// each point and the events
export function simulateWire(start, dir, T, len, fx) {
  const S = sdfs(fx);
  let p = start.slice(), d = norm(dir);
  let cur = classify(p, T, fx);
  const pts = [p.slice()], media = [cur], events = [];
  let s = 0, sEntry = null, sLeave = null, inProx = false, stuck = false;
  while (s < len - 1e-6) {
    let np = add(p, mul(d, STEP));
    let nx = classify(np, T, fx);
    if (nx.kind === 'cortex' && cur.kind !== 'cortex') {
      for (let tries = 0; nx.kind === 'cortex'; tries++) {
        const k = nx.frag;
        // wall normal pointing into the cortex
        const n = cur.kind === 'marrow' && cur.frag === k ? gradient(S[k].i, T[k], np) : mul(gradient(S[k].o, T[k], np), -1);
        const sa = dot(d, n);
        const limit = cur.kind === 'marrow' ? GLANCE_INNER : GLANCE_OUTER;
        if (sa > Math.sin(limit)) {
          events.push({ type: 'perforation', frag: k, from: cur.kind, s, angle: Math.asin(Math.min(1, sa)) / D });
          break;
        }
        if (tries >= 4) { stuck = true; break; }
        const last = events[events.length - 1];
        if (!last || last.type !== 'glance' || last.frag !== k || s - last.s2 > 3) events.push({ type: 'glance', frag: k, wall: cur.kind === 'marrow' ? 'inner' : 'outer', s, s2: s, angle: Math.asin(Math.max(0, sa)) / D });
        else last.s2 = s;
        // turned parallel to the wall and a little away from it (a wall that
        // curves into the path, like the narrowing canal, pushes it on)
        d = norm(add(d, mul(n, -Math.max(sa * 1.06, sa + 0.03 + 0.05 * tries))));
        np = add(p, mul(d, STEP));
        nx = classify(np, T, fx);
      }
      if (stuck) break;
    }
    p = np; s += STEP; cur = nx;
    if (sEntry == null && cur.kind !== 'soft') sEntry = s;
    if (cur.frag === 'prox') inProx = true;
    else if (inProx && sLeave == null) sLeave = s;
    pts.push(p.slice()); media.push(cur);
  }
  return { pts, media, events, sEntry, sLeave, stuck, len: s };
}

// summary of the wire state when its tip is at arc length s
export function wireStatus(path, s) {
  const i = Math.max(0, Math.min(path.pts.length - 1, Math.round(s / STEP)));
  const m = path.media[i];
  const perf = path.events.filter((e) => e.type === 'perforation' && e.s <= s && e.s > (path.sEntry ?? 0) + 2);
  const glance = path.events.filter((e) => e.type === 'glance' && e.s <= s);
  const left = path.sLeave != null && s >= path.sLeave;
  let where;
  if (path.sEntry == null) where = glance.length || s > 90 ? 'missed' : 'out'; // slid past the bone
  else if (s < path.sEntry) where = 'out';
  else if (m.kind === 'marrow' && m.frag === 'shaft') where = 'canal';
  else if (m.kind === 'marrow' && m.frag === 'prox') where = 'prox';
  else if (m.kind === 'cortex') where = 'cortex';
  else if (m.kind === 'soft') where = left ? 'extra' : 'gap';
  else where = 'lt';
  return { where, inBone: path.sEntry != null && s > path.sEntry + 0.5, crossed: left, perf, glance, stuck: path.stuck && s >= path.len - 0.5 };
}
