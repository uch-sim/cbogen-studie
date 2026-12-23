// Controls, mouse handles on the C-arm, camera presets, image check panel.
import * as THREE from 'three';
import { LIMITS } from './carm.js';
import { M4, cerclageGrip } from './pose.js';
import { VERSION_REF, LOCK_OF, EMPTY, CEMENT_MAX } from './implant.js';
import { zoneAP, zoneLAT } from './checks.js';
import { FRACTURES, FX_ORDER, fracture, SRC, MUSCLES } from './fractures.js';
import { NAIL_KINDS } from './implantsdf.js';
import { initCTImport } from './ctimport.js';
import { initImageCase } from './imgcase.js';

const $ = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined) e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};

export function initUI(app) {
  const STUDY = !!window.STUDY; // study build: no 3D bone, no solutions, no teaching hints, no check panel
  const controls = [];
  // what blocks now (reasons): implant steps, reduction (implant), leg (tight
  // cerclage), cerclage steps
  let LK = {}, RL = null, CL = null, CK = {};
  const refresh = () => {
    LK = app.ready && app.implant ? app.implant.locks() : {};
    RL = app.ready && app.implant ? app.implant.reductionLock() : null;
    CL = app.ready ? app.cerLegLock() : null;
    CK = app.ready ? app.cerLocks() : {};
    for (const c of controls) c.update();
  };

  // ---------- tabs ----------
  const TABS = STUDY ? [['carm', 'C-Bogen'], ['red', 'Reposition'], ['imp', 'Nagel'], ['view', 'Bild']] : [['carm', 'C-Bogen'], ['red', 'Reposition'], ['imp', 'Nagel'], ['view', 'Ansicht & Bild'], ['learn', 'Lernen'], ['case', 'Fall aus Bildern'], ['ct', 'CT-Import']];
  const panes = {};
  // own models from images or CT only for the admin (password at the start)
  for (const [id, label] of TABS.filter(([id]) => (id !== 'case' && id !== 'ct') || window.ADMIN)) {
    const b = h('button', { type: 'button', 'data-tab': id, onclick: () => show(id) }, label);
    $('tabs').append(b);
    panes[id] = h('div', { class: 'pane', id: 'pane-' + id });
    $('panes').append(panes[id]);
  }
  function show(id) {
    for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === id);
    for (const [k, p] of Object.entries(panes)) p.classList.toggle('active', k === id);
  }
  show('carm');

  function slider(parent, o) {
    const id = 'c' + Math.random().toString(36).slice(2, 8);
    const out = h('output', { for: id });
    const inp = h('input', { type: 'range', id, min: o.min, max: o.max, step: o.step ?? 1 });
    const why = h('div', { class: 'why', hidden: '' });
    const st = o.status ? h('div', { class: 'st', hidden: '' }) : null;
    const box = h('div', { class: 'ctl' + (o.cls ? ' ' + o.cls : '') }, h('label', { for: id }, o.label), out, inp, why, st);
    parent.append(box);
    let lastV = null, lastWhy, lastSt;
    const step = parseFloat(o.step ?? 1);
    inp.addEventListener('input', () => {
      const want = parseFloat(inp.value);
      o.set(want);
      // refused or stopped (lock, collision): the slider shows where it really is
      const v = o.get();
      if (Math.abs(v - want) > step / 2) inp.value = v;
      out.textContent = o.fmt(v);
      lastV = v;
    });
    const c = {
      box,
      update() {
        const v = o.get();
        if (v !== lastV) { lastV = v; if (document.activeElement !== inp) inp.value = v; out.textContent = o.fmt(v); }
        if (o.lock) {
          const r = o.lock() || null;
          if (r !== lastWhy) { lastWhy = r; inp.disabled = !!r; box.classList.toggle('locked', !!r); why.hidden = !r; why.textContent = r || ''; }
        }
        if (st) {
          const x = o.status();
          const key = x ? x.cls + '|' + x.text : '';
          if (key !== lastSt) { lastSt = key; st.hidden = !x; if (x) { st.textContent = x.text; st.className = 'st ' + x.cls; } }
        }
      },
    };
    controls.push(c);
    c.update();
    return c;
  }
  const seg = (parent, label, opts, get, set) => {
    const wrap = h('div', { class: 'seg' });
    const btns = opts.map(([v, t]) => { const b = h('button', { type: 'button', onclick: () => { set(v); upd(); } }, t); wrap.append(b); return [v, b]; });
    const upd = () => { for (const [v, b] of btns) b.classList.toggle('sel', get() === v); };
    const row = h('div', { class: 'row' }, h('span', { class: 'lbl' }, label), wrap);
    parent.append(row);
    controls.push({ update: upd });
    upd();
    return row;
  };
  const sgn = (v, u) => `${v > 0 ? '+' : ''}${Math.round(v)}${u}`;

  // ---------- C-arm ----------
  const cs = app.carm.state;
  const ca = (k) => (v) => app.setCarm({ [k]: v });
  const pc = panes.carm;
  const g1 = h('div', { class: 'grid' });
  pc.append(g1);
  const dirName = (p) => (p < 15 ? 'zum Kopf' : p < 70 ? 'diagonal (rechte Hand)' : p < 115 ? 'quer' : 'zum Knie');
  slider(g1, { label: 'Längsverschiebung (proximal ↔ distal)', min: LIMITS.z[0], max: LIMITS.z[1], step: 5, get: () => cs.z, set: ca('z'), fmt: (v) => `${sgn(v, ' mm')}` });
  slider(g1, { cls: 'c-orb', label: 'Orbital: a.p. 0° ↔ lateral 90°', min: LIMITS.theta[0], max: LIMITS.theta[1], step: 1, get: () => cs.theta, set: ca('theta'), fmt: (v) => `${Math.round(v)}°` });
  slider(g1, { cls: 'c-swi', label: 'Schwenk / Zielrichtung des Arms', min: LIMITS.phi[0], max: LIMITS.phi[1], step: 1, get: () => cs.phi, set: ca('phi'), fmt: (v) => `${Math.round(v)}° ${dirName(v)}` });
  slider(g1, { cls: 'c-ang', label: 'Angulation (Kippen um die Armachse)', min: LIMITS.psi[0], max: LIMITS.psi[1], step: 1, get: () => cs.psi, set: ca('psi'), fmt: (v) => `${Math.round(v)}°` });
  slider(g1, { label: 'Höhe Isozentrum über Boden', min: LIMITS.y[0], max: LIMITS.y[1], step: 5, get: () => cs.y, set: ca('y'), fmt: (v) => `${Math.round(v)} mm` });
  slider(g1, { label: 'Querverschiebung (rechts ↔ links)', min: LIMITS.x[0], max: LIMITS.x[1], step: 5, get: () => cs.x, set: ca('x'), fmt: (v) => `${sgn(v, ' mm')}` });
  seg(pc, 'Bildfeld', [[230, '23 cm'], [170, '17 cm'], [130, '13 cm']], () => cs.field, (v) => app.setCarm({ field: v }));
  seg(pc, 'Laser-Fadenkreuz', [['ii', 'am Bildverstärker'], ['tube', 'an der Röhre'], ['both', 'beide'], ['off', 'aus']], () => app.view.laser, (v) => app.setLaser(v));
  if (!STUDY) seg(pc, 'Kollisionsschutz', [[true, 'an'], [false, 'aus']], () => app.view.collide, (v) => app.setCollide(v));
  const neck = () => { const p = app.poses; return p ? M4.apply(p.prox, [20, -4, 22]) : [100, 990, 20]; };
  const presets = {
    ap: () => { const n = neck(); return { theta: 0, psi: 0, phi: 40, x: n[0], z: n[2], y: n[1] - 120 }; },
    ax: () => { const n = neck(); return { theta: 75, psi: 0, phi: 40, x: n[0], z: n[2], y: n[1] }; },
    lat: () => { const n = neck(); return { theta: 90, psi: 0, phi: 40, x: n[0], z: n[2], y: n[1] }; },
    knee: () => { const k = app.poses ? M4.apply(app.poses.shaft, [0, -10, 400]) : [40, 990, 400]; return { theta: 0, psi: 0, phi: 40, x: k[0], z: k[2], y: k[1] - 150 }; },
    park: () => ({ theta: 0, psi: 0, phi: 40, x: 88, y: 995, z: 10 }),
  };
  const row = h('div', { class: 'row', id: 'rowPresets' }, h('span', { class: 'lbl' }, 'Standardeinstellungen'));
  for (const [k, t, tip] of [['ap', 'a.p. Hüfte', 'Strahl senkrecht, Bildverstärker nah an der Haut'], ['ax', 'Axial (AO): lateral −15°', 'Orbital 90° und 15° zurück Richtung a.p. – Strahl in der Ebene des antetorquierten Schenkelhalses'], ['lat', 'Lateral 90°', 'horizontaler Strahl'], ['knee', 'Knie a.p.', 'Rotationskontrolle: Kniescheibe nach vorn, Kondylen symmetrisch'], ['park', 'Ausgangsposition', '']]) {
    row.append(h('button', { type: 'button', title: tip, onclick: () => tweenCarm(app.freePose(presets[k]())) }, t));
  }
  if (!STUDY) pc.append(row);
  // like the circulating nurse: the true views of the head-neck fragment as it lies now
  const goIdeal = (kind, shoot = false) => {
    const v = app.idealView(kind);
    if (v) tween = { path: v.path, t: 0, dur: 0.5 + 0.02 * v.path.length, done: shoot ? () => app.shot() : null };
  };
  const toggleIdeal = (shoot) => { const m = app.metrics(); goIdeal(m && m.view.kind === 'ap' ? 'ax' : 'ap', shoot); };
  if (!STUDY) pc.append(h('div', { class: 'row', id: 'rowQuick' }, h('span', { class: 'lbl' }, 'Schnellwahl'),
    h('button', { type: 'button', title: 'Klassisches a.p. der Hüfte: Strahl senkrecht (Orbital 0°, Angulation 0°), auf den Schenkelhals zentriert, Bildverstärker nah an der Haut (Shift+A: mit Bild)', onclick: () => goIdeal('ap') }, 'a.p.', h('kbd', {}, 'A')),
    h('button', { type: 'button', title: 'Echte Axiale: Strahl in der Hals-Schaft-Ebene des Kopf-Hals-Fragments, senkrecht zum Hals (Shift+X: mit Bild)', onclick: () => goIdeal('ax') }, 'axial', h('kbd', {}, 'X')),
    h('button', { type: 'button', title: 'zwischen a.p. und Axialer wechseln (Shift+W: mit Bild)', onclick: () => toggleIdeal(false) }, 'wechseln', h('kbd', {}, 'W'))));
  const g1b = h('div', { class: 'grid' });
  pc.append(g1b);
  g1b.append(h('h4', { class: 'sub' }, 'OP-Tisch'));
  const TL = app.tableLimits;
  slider(g1b, { label: 'Tischhöhe (bodenwärts ↔ deckenwärts)', min: TL.h[0], max: TL.h[1], step: 5, get: () => app.table.h, set: (v) => app.setTable({ h: v }), fmt: (v) => sgn(v, ' mm') });
  slider(g1b, { label: 'Tischplatte längs (kopfwärts ↔ fußwärts)', min: TL.z[0], max: TL.z[1], step: 5, get: () => app.table.z, set: (v) => app.setTable({ z: v }), fmt: (v) => sgn(v, ' mm') });
  pc.append(h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => app.setTable({ h: 0, z: 0 }) }, 'Tisch in Ausgangsstellung')));
  if (!STUDY) pc.append(h('p', { class: 'note' }, 'Schnellwahl: A fährt ein klassisches a.p. an – Strahl senkrecht, Orbital und Angulation 0°, der Schwenk bleibt. Die Beinrotation wird dabei nicht ausgeglichen: Bei außenrotiertem Bein erscheint der Schenkelhals verkürzt, die Bildkontrolle zeigt die Abweichung von der echten a.p.; korrigiert wird über die Innenrotation des Beins. X fährt die echte Axiale des Kopf-Hals-Fragments an, so wie es gerade liegt. Der Tisch fährt mit Patient, Extension und Beinhalter; Säule und Fuß bleiben stehen, der Kollisionsschutz gilt auch hier.'));
  pc.append(h('p', { class: 'note' }, STUDY
    ? 'Maus in der 3D-Ansicht: C-Bogen-Wagen ziehen = längs verschieben (Shift: quer, Alt: Höhe) · orange Schiene am Bogen = Orbitalrotation · grüner Ring am Boden = Schwenken · violetter Ring am Schlitten = Angulation. Tastatur: ←/→ Orbital · ↑/↓ längs · Q/E Schwenk · Bild↑/Bild↓ Höhe · L Laser · Leertaste Röntgen · F halten Durchleuchten. Röntgenbild drehen: im Bild klicken und ziehen, Doppelklick = zurück.'
    : 'Maus in der 3D-Ansicht: C-Bogen-Wagen ziehen = längs verschieben (Shift: quer, Alt: Höhe) · orange Schiene am Bogen = Orbitalrotation · grüner Ring am Boden = Schwenken · violetter Ring am Schlitten = Angulation. Tastatur: A klassisches a.p. · X ideale Axiale · W wechseln (mit Shift: danach Bild) · K Femur 3D · ←/→ Orbital · ↑/↓ längs · Q/E Schwenk · Bild↑/Bild↓ Höhe · L Laser. Röntgenbild drehen: im Bild klicken und ziehen, Doppelklick = zurück.'));
  pc.append(h('p', { class: 'note' }, 'Das Laserkreuz zeigt, wo der Zentralstrahl die Haut trifft: Beide Laserfächer liegen in Ebenen durch den Zentralstrahl, ihr Schnittpunkt ist die Bildmitte. Der Kollisionsschutz hält den C-Bogen an, sobald er Patient, Tisch, Extension oder Beinhalter berührt.'));

  let tween = null;
  function tweenCarm(target, dur = 0.7, done = null) {
    const from = { ...cs };
    tween = { from, target, t: 0, dur, done };
  }

  // ---------- reduction ----------
  const pr = panes.red;
  const g2 = h('div', { class: 'grid' });
  pr.append(g2);
  const rs = (k) => (v) => { app.setReduction({ [k]: v }); refresh(); };
  const FXF = () => fracture(app.fx);
  const legLock = () => RL || CL;
  slider(g2, { label: 'Zug am Bein (Extension)', min: 0, max: 30, step: 0.5, get: () => app.red.T, set: rs('T'), lock: legLock, fmt: (v) => `${v.toFixed(1)} mm` });
  slider(g2, { label: 'Rotation des Beins (+ außen / − innen)', min: -30, max: 50, step: 1, get: () => app.red.R, set: rs('R'), lock: legLock, fmt: (v) => (v >= 0 ? `${Math.round(v)}° AR` : `${Math.round(-v)}° IR`) });
  slider(g2, { label: 'Adduktion des Beins', min: -10, max: 20, step: 0.5, get: () => app.red.A, set: rs('A'), lock: legLock, fmt: (v) => `${v.toFixed(1)}°` });
  slider(g2, { label: 'Unterstützung von dorsal (gegen das Durchhängen)', min: 0, max: 15, step: 0.5, get: () => app.red.L, set: rs('L'), lock: legLock, fmt: (v) => `${v.toFixed(1)} mm` });
  // reduction aids on the proximal fragment (31A3, subtrochanteric)
  const aidSliders = {
    P: slider(g2, { label: 'Kugelspieß von ventral (gegen die Flexion des proximalen Fragments)', min: 0, max: 25, step: 0.5, get: () => app.red.P || 0, set: rs('P'), lock: () => RL, fmt: (v) => `${v.toFixed(1)} mm` }),
    M: slider(g2, { label: 'Kugelspieß von lateral (gegen die Abduktion des proximalen Fragments)', min: 0, max: 25, step: 0.5, get: () => app.red.M || 0, set: rs('M'), lock: () => RL, fmt: (v) => `${v.toFixed(1)} mm` }),
  };
  // cerclage (subtrochanteric): level, pass, tighten
  const cerWrap = h('div', {});
  const g2c = h('div', { class: 'grid' });
  cerWrap.append(g2c);
  g2c.append(h('h4', { class: 'sub' }, 'Zerklage (Kabel über eine laterale Inzision)'));
  const cerSet = (k) => (v) => { app.setCerclage({ [k]: v }); refresh(); };
  const cerLk = (k) => () => CK[k] || null;
  const pct100 = (v) => `${Math.round(v * 100)} %`;
  const gripLine = () => {
    const g = cerclageGrip(app.fx, app.cer.z);
    return g >= 0.5 ? { cls: 'ok', text: 'fasst beide Fragmente' } : g > 0 ? { cls: 'warn', text: 'am Ende der Fraktur: fasst das zweite Fragment kaum' } : { cls: 'bad', text: 'fasst nur ein Fragment' };
  };
  const passLine = () => {
    const c = app.cer;
    if (c.pass < 0.001) return null;
    if (c.pass < 0.999) return { cls: '', text: 'Zerklagenführer am Knochen entlang, von lateral um die Rückseite' };
    return c.tension < 0.001 ? { cls: 'warn', text: 'Kabel liegt um den Femur, noch locker' } : { cls: 'ok', text: 'Kabel liegt um den Femur, Führer entfernt' };
  };
  // tightened before the length was restored: it holds the shortening
  const cerShort = () => app.red.T < FXF().REF.T - 3;
  const tensionLine = () => {
    const c = app.cer;
    if (c.tension < 0.001) return null;
    if (c.tension < 0.999) return { cls: 'warn', text: 'wird gespannt: Seitversatz schließt sich, Achse nur teilweise' };
    if (c.hold && cerShort()) return { cls: 'warn', text: 'gespannt, hält aber die Verkürzung fest: entspannen, Zug einstellen, neu spannen' };
    if (c.hold) return { cls: 'ok', text: 'gespannt und gesichert: hält die Reposition – Kugelspieße können heraus' };
    return { cls: 'bad', text: cerclageGrip(app.fx, c.z) > 0 ? 'gespannt, hält die Reposition aber nicht: zu weit am Frakturende' : 'gespannt, fasst aber nur ein Fragment' };
  };
  const cerFmt = STUDY
    ? (v) => `${Math.round(((FXF().cerclage && FXF().cerclage.z) || 0) + v)} mm`
    : (v) => (Math.abs(v) < 0.5 ? 'Mitte' : `${Math.abs(v).toFixed(0)} mm ${v < 0 ? 'proximal' : 'distal'}`);
  slider(g2c, { label: STUDY ? 'Höhe der Zerklage (Abstand vom Hüftkopfzentrum)' : 'Höhe der Zerklage (zur Mitte der Frakturlinie)', min: -30, max: 30, step: 1, get: () => app.cer.z, set: cerSet('z'), lock: cerLk('z'), status: STUDY ? undefined : gripLine, fmt: cerFmt });
  slider(g2c, { label: '1 · Zerklagenführer um den Femur führen', min: 0, max: 1, step: 0.01, get: () => app.cer.pass, set: cerSet('pass'), lock: cerLk('pass'), status: passLine, fmt: pct100 });
  slider(g2c, { label: '2 · Zerklage spannen und sichern', min: 0, max: 1, step: 0.01, get: () => app.cer.tension, set: cerSet('tension'), lock: cerLk('tension'), status: STUDY ? undefined : tensionLine, fmt: pct100 });
  cerWrap.append(h('div', { class: 'row' },
    h('button', { type: 'button', title: 'beide Kugelspieße zurückziehen', onclick: () => tweenRed({ P: 0, M: 0 }) }, 'Kugelspieße entfernen'),
    h('button', { type: 'button', title: 'entspannen und herausziehen', onclick: () => { app.setCerclage({ tension: 0, pass: 0 }); refresh(); } }, 'Zerklage entfernen')));
  cerWrap.append(h('p', { class: 'note' }, 'Zerklage: Der Zerklagenführer wird über eine kleine laterale Inzision am Knochen entlang um den Femur geführt, das Kabel durchgezogen, gespannt und mit der Klemmhülse gesichert. Zwei Wege: (1) kurz mit den Kugelspießen reponieren, dann die Zerklage spannen – sie hält die Reposition, die Kugelspieße können heraus. (2) Über die Zerklage reponieren: Länge und Rotation über das Bein einstellen, dann spannen – der Seitversatz schließt sich ganz, die Achsabweichung nur teilweise; den Rest vorher mit den Kugelspießen korrigieren. Gespannt hält die Zerklage auch die Länge fest: Zug vorher einstellen. Liegt sie zu weit am Ende der Fraktur, fasst sie nur ein Fragment.'));
  pr.append(cerWrap);
  // back to the start or the solution: the cerclage comes off first
  const resetRed = (target) => { if (!RL) app.setCerclage({ tension: 0, pass: 0 }, { force: true }); tweenRed(target); };
  const r2 = h('div', { class: 'row' });
  r2.append(
    h('button', { type: 'button', onclick: () => resetRed({ ...FXF().INIT }) }, 'Unfallstellung'),
    STUDY ? null : h('button', { type: 'button', onclick: () => resetRed({ ...FXF().REF }) }, 'Anatomisch reponiert (Lösung)'),
  );
  const redNote = h('p', { class: 'note' }, '');
  const aidNote = h('p', { class: 'note' }, 'Kugelspieße: Sie drücken über Stichinzisionen auf das proximale Fragment und sind im Röntgenbild zu sehen. Sie halten die Reposition, bis eine gespannte Zerklage oder Führungsdraht und Nagel sie übernehmen; spätestens mit dem Nagel werden sie entfernt.');
  pr.append(r2, redNote, aidNote,
    h('p', { class: 'note' }, 'Sobald der Führungsdraht die Fraktur überbrückt oder der Nagel im Markraum liegt, ist die Reposition fixiert. Um nachzureponieren, erst den Draht zurückziehen bzw. den Nagel entfernen.'));
  let redTween = null;
  function tweenRed(target) { redTween = { from: { ...app.red }, target, t: 0, dur: 1.2 }; }

  // ---------- implant ----------
  const pi = panes.imp;
  const g3 = h('div', { class: 'grid' });
  pi.append(g3);
  const is = (k) => (v) => app.setImplant({ [k]: v });
  const ist = () => app.implant ? app.implant.state : { ...EMPTY, bladeLen: 100 };
  const lk = (k) => () => LK[LOCK_OF[k]] || null;
  const pct = (v) => `${Math.round(v * 100)} %`;
  const mm = (v, neg, pos) => (Math.abs(v) < 0.25 ? '0 mm' : `${Math.abs(v).toFixed(1)} mm ${v > 0 ? pos : neg}`);
  const WHERE = { out: 'noch vor dem Knochen', missed: 'am Knochen vorbei – Eintrittspunkt korrigieren', prox: 'im Trochantermassiv (Kopf-Hals-Fragment)', gap: 'im Frakturspalt', canal: 'im Markraum des Schafts', cortex: 'in der Kortikalis', lt: 'im Trochanter-minor-Fragment', extra: 'extramedullär, neben dem Schaft' };
  const wireLine = () => {
    const im = app.ready && app.implant;
    if (!im || im.state.wire1 < 0.001) return null;
    if (im.state.nail >= 0.999) return { cls: 'ok', text: 'Nagel liegt über dem Draht, Draht entfernt' };
    const w = im.w1Status();
    let cls = w.where === 'canal' ? 'ok' : w.where === 'extra' || w.where === 'missed' ? 'bad' : '';
    let t = 'Drahtspitze ' + WHERE[w.where];
    if (w.perf.length) { cls = 'bad'; t += ' · Kortikalis durchbohrt'; }
    else if (w.glance.some((g) => g.wall === 'inner')) t += ' · an der inneren Kortikalis abgeglitten (geführt)';
    else if (w.glance.some((g) => g.wall === 'outer')) { cls = cls || 'warn'; t += ' · außen am Knochen abgeglitten'; }
    if (w.stuck) { cls = 'bad'; t += ' · steckt fest'; }
    return { cls, text: t };
  };
  g3.append(h('h4', { class: 'sub' }, 'Eintrittsdraht (Führungsdraht 1)'));
  slider(g3, { label: '1 · Führungsdraht an der Trochanterspitze einbohren', min: 0, max: 1, step: 0.01, get: () => ist().wire1, set: is('wire1'), fmt: pct, lock: lk('wire1'), status: STUDY ? undefined : wireLine });
  slider(g3, { label: 'Eintrittspunkt medial ↔ lateral (a.p.-Bild)', min: -15, max: 15, step: 0.5, get: () => ist().entryML, set: is('entryML'), fmt: (v) => mm(v, 'medial', 'lateral'), lock: lk('entryML') });
  slider(g3, { label: 'Eintrittspunkt dorsal ↔ ventral (axiales Bild)', min: -15, max: 15, step: 0.5, get: () => ist().entryAP, set: is('entryAP'), fmt: (v) => mm(v, 'dorsal', 'ventral'), lock: lk('entryAP') });
  g3.append(h('h4', { class: 'sub' }, 'Nagel'));
  if (!STUDY) seg(g3, 'Nagellänge', Object.entries(NAIL_KINDS).map(([k, K]) => [k, K.label]), () => ist().nailKind, (v) => app.ready && app.setImplant({ nailKind: v }));
  slider(g3, { label: '2 · Nagel über den Draht einschieben', min: 0, max: 1, step: 0.01, get: () => ist().nail, set: is('nail'), fmt: pct, lock: lk('nail') });
  g3.append(h('h4', { class: 'sub' }, 'Führungsdraht für die Klinge (über den Zielbügel)'));
  slider(g3, { label: 'Draht kranial ↔ kaudal (über die Nageltiefe)', min: -15, max: 15, step: 0.5, get: () => ist().depth, set: is('depth'), fmt: (v) => mm(v, 'höher', 'tiefer'), lock: lk('depth') });
  slider(g3, { label: 'Draht dorsal ↔ ventral (über die Rotation des Zielbügels)', min: -20, max: 30, step: 0.5, get: () => ist().version, set: is('version'), fmt: (v) => `${v.toFixed(1)}° Antetorsion`, lock: lk('version') });
  // measuring device over the blade wire: reads the blade length that puts the blade tip at the wire tip
  const gauge = () => { const im = app.ready && app.implant; if (!im || im.state.wire2 < 0.001 || im.state.blade > 0.001) return null; const d = im.wire2TipDist(); return d <= im.bladeEntry() ? null : { cls: '', text: `Messlehre: ${Math.round(d + 25)} mm` }; };
  slider(g3, { label: '3 · Draht vorschieben (Tiefe im Kopf)', min: 0, max: 1, step: 0.01, get: () => ist().wire2, set: is('wire2'), fmt: pct, lock: lk('wire2'), status: gauge });
  g3.append(h('h4', { class: 'sub' }, 'Klinge, Zement und Verriegelung'));
  slider(g3, { label: '4 · Klinge einschlagen', min: 0, max: 1, step: 0.01, get: () => ist().blade, set: is('blade'), fmt: pct, lock: lk('blade') });
  if (!STUDY) {
    // contrast test before augmentation (TFNA technique guide): contrast agent
    // through the cannulated blade; if it reaches the joint, no cement
    const ctOut = h('div', { class: 'st', hidden: '' });
    const ctBtn = h('button', { type: 'button', id: 'btnContrast', onclick: () => {
      if (!app.ready) return;
      const r = app.implant.contrastTest();
      ctOut.hidden = false; ctOut.className = 'st ' + (r.ok === false ? 'bad' : r.ok ? 'ok' : '');
      ctOut.textContent = r.text;
      if (app.onContrast) app.onContrast(r);
      app.refresh && app.refresh();
    } }, 'Kontrastmittel-Test über die Klinge');
    g3.append(h('div', { class: 'ctl' }, h('label', {}, '5a · Vor dem Zement: Kontrastmittel-Test'), ctBtn, ctOut));
    controls.push({ update() { if (app.implant && !app.implant.contrast && !ctOut.hidden) ctOut.hidden = true; } });
    slider(g3, { label: '5b · Zement über die Klinge (Augmentation, optional; empfohlen 3 ml, max. 6 ml)', min: 0, max: CEMENT_MAX, step: 0.5, get: () => ist().cement, set: is('cement'), fmt: (v) => `${v.toFixed(1)} ml`, lock: lk('cement'),
      status: () => { if (!app.implant) return null; const c = app.implant.cementInfo(); if (!(c.ml > 0)) return null; if (c.busy) return { cls: '', text: 'Zement verteilt sich …' }; if (c.leak > 0) return { cls: 'bad', text: `Zementaustritt ins Gelenk: ca. ${c.leak.toFixed(1)} ml` }; if (c.gap == null) return null; return { cls: c.gap >= 6 ? 'ok' : 'warn', text: `Abstand Zement – Gelenkfläche: ${Math.max(0, c.gap).toFixed(0)} mm (Ziel ≥ 6 mm)` }; } });
  }
  if (!STUDY) slider(g3, { label: '6 · Distale Verriegelung', min: 0, max: 1, step: 0.01, get: () => ist().lock, set: is('lock'), fmt: pct, lock: lk('lock') });
  seg(pi, 'Klingenlänge (mm)', [70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130].map((v) => [v, `${v}`]), () => ist().bladeLen, (v) => app.setImplant({ bladeLen: v })).classList.add('wrap');
  pi.append(h('div', { class: 'row' },
    h('button', { type: 'button', onclick: () => app.setImplant({ ...EMPTY }, { force: true }) }, 'Implantat entfernen'),
    STUDY ? null : h('button', { type: 'button', title: 'setzt auch die Reposition auf die Lösung (subtrochantär: mit Zerklage, Kugelspieße entfernt)', onclick: () => {
      redTween = null;
      const F = FXF();
      app.setCerclage({ tension: 0, pass: 0 }, { force: true });
      app.setReduction({ ...F.REF }, { force: true });
      if (F.cerclage) { app.setCerclage({ z: 0, pass: 1, tension: 1 }, { force: true }); app.setReduction({ P: 0, M: 0 }, { force: true }); }
      app.setImplant({ ...EMPTY, nailKind: F.nail, nail: 1, depth: 1.5, version: VERSION_REF, wire1: 0, wire2: 172.8 / (app.implant.wire2Span || 230), blade: 1, bladeLen: 105, lock: 1 }, { force: true });
    } }, 'Musterlösung einsetzen')));
  pi.append(h('p', { class: 'note' }, 'Vereinfachter Ablauf nach der TFNA-OP-Anleitung (DePuy Synthes): Eintrittspunkt an der Spitze oder leicht lateral der Spitze des Trochanter major in der gebogenen Verlängerung der Markhöhle, Nagel von Hand über den Draht einschieben, Führungsdraht über den Zielbügel zentral in Hals und Kopf bis etwa 10 mm vor die Gelenklinie, Länge mit der Messlehre ablesen, Klinge (70–130 mm) etwa 5–10 mm subchondral, Spitze-Apex-Abstand (TAD) unter 25 mm (Baumgaertner 1995).'));
  pi.append(h('p', { class: 'note' }, 'Wie im echten Knochen: Der Draht bahnt sich seinen Weg selbst. Trifft er flach auf die Kortikalis, gleitet er ab und wird vom Markraum geführt, trifft er steil, bohrt er durch. Ist die Fraktur nicht reponiert, verfehlt er den Markraum des Schafts und läuft extramedullär. Steckt ein Draht im Knochen, lässt sich sein Eintrittspunkt nicht mehr verschieben: erst zurückziehen, dann neu bohren. Gleiches gilt für den Klingendraht und den Zielbügel.'));
  pi.append(h('p', { class: 'note' }, 'Nagellänge: Der kurze Nagel reicht bei stabilen pertrochantären Frakturen. Bei reverse-oblique- und subtrochantären Frakturen muss der Nagel die Fraktur weit nach distal überbrücken: langer Nagel mit Antekurvation, Führungsdraht bis in die distale Metaphyse, distale Verriegelung (im OP freihändig mit „perfekten Kreisen“, hier vereinfacht).'));
  pi.append(h('p', { class: 'note' }, 'Der Nagel folgt dem Eintrittsdraht und kippt dabei um seine Spitze in der Markhöhle. Ein zu lateraler Eintritt stellt den Nagel varisch, ein zu ventraler oder dorsaler Eintritt lässt ihn auf die Kortikalis zielen. Augmentation: Zement über die perforierte Klinge in den spongiösen Kopf, empfohlen 3 ml, höchstens 6 ml, mindestens 6 mm Abstand zur Gelenkfläche; im Röntgenbild als Wolke um die Klingenspitze sichtbar. Vorher Kontrastmittel-Test: Läuft Kontrastmittel ins Gelenk, wird nicht augmentiert (TFNA-OP-Anleitung; Kammerlander 2011). Eingespritzter Zement lässt sich nicht zurückholen.'));

  // ---------- view & image ----------
  const pv = panes.view;
  // study: skin and bone controls appear only once the attempt is finished (body.reveal)
  const rSkin = seg(pv, 'Haut', [['on', 'sichtbar'], ['glass', 'transparent'], ['off', 'ausgeblendet']], () => app.view.skin, (v) => app.setSkin(v));
  const rBone = seg(pv, 'Knochen', [[false, 'undurchsichtig'], [true, 'transparent']], () => app.view.boneGlass, (v) => app.setBoneGlass(v));
  if (STUDY) { rSkin.classList.add('study-hide'); rBone.classList.add('study-hide'); }
  const rBeam = seg(pv, 'Zentralstrahl', [[true, 'anzeigen'], [false, 'aus']], () => app.view.beam, (v) => { app.view.beam = v; app.carm.ray.visible = v; });
  const rAuto = seg(pv, 'Bildausrichtung', [[true, 'automatisch: kranial oben'], [false, 'wie am Gerät']], () => app.img.auto, (v) => { app.img.auto = v; app.img.rot = 0; app.redevelop(); });
  rBeam.id = 'rowBeam'; rAuto.id = 'rowAuto';
  if (STUDY) { rBeam.classList.add('study-hide'); rAuto.classList.add('study-hide'); }
  pv.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Bild'),
    h('button', { type: 'button', title: 'beide Monitore um 90° drehen (oder im Bild klicken und ziehen)', onclick: () => app.rotateMonitors(-90) }, '⟲ 90°'),
    h('button', { type: 'button', title: 'beide Monitore um 90° drehen (oder im Bild klicken und ziehen)', onclick: () => app.rotateMonitors(90) }, '⟳ 90°'),
    h('button', { type: 'button', onclick: () => { app.img.flip = !app.img.flip; app.redevelop(); } }, 'Spiegeln'),
    h('button', { type: 'button', onclick: () => { app.img.invert = !app.img.invert; app.redevelop(); } }, 'Invertieren')));
  const g4 = h('div', { class: 'grid' });
  pv.append(g4);
  slider(g4, { label: 'Kontrast', min: 0.4, max: 2, step: 0.05, get: () => app.img.contrast, set: (v) => { app.img.contrast = v; }, fmt: (v) => v.toFixed(2) });
  slider(g4, { label: 'Helligkeit', min: -1.5, max: 1.5, step: 0.05, get: () => app.img.bright, set: (v) => { app.img.bright = v; }, fmt: (v) => v.toFixed(2) });
  slider(g4, { label: 'Kantenanhebung', min: 0, max: 2, step: 0.05, get: () => app.img.edge, set: (v) => { app.img.edge = v; }, fmt: (v) => v.toFixed(2) });
  slider(g4, { label: 'Dosisstufe (Bildrauschen)', min: 0.25, max: 4, step: 0.25, get: () => app.img.dose, set: (v) => { app.img.dose = v; }, fmt: (v) => `${v.toFixed(2)}×` });
  pv.append(h('p', { class: 'note' }, 'Bildeinstellungen gelten ab dem nächsten Bild. Voreinstellung wie am Bildverstärker: dichte Strukturen dunkel, Weichteile hell.'));

  // ---------- learning ----------
  const learnFx = h('div', { class: 'learn' });
  if (!STUDY) panes.learn.append(learnFx, learnContent());

  // ---------- CT import (development) ----------
  if (!STUDY && panes.case) initImageCase(panes.case, app);
  if (!STUDY && panes.ct) initCTImport(panes.ct);

  // ---------- camera presets ----------
  const cams = {
    'Übersicht': () => [[2300, 2100, 1500], [40, 960, 120]],
    'Operateur': () => [[1150, 1750, -250], [80, 980, 40]],
    'Vom Fußende': () => [[-250, 1700, 2900], [20, 1000, 0]],
    'Von oben': () => [[60, 4200, 260], [60, 960, 240]],
    'Detektorsicht': () => {
      const g = app.carm.geometry();
      // from the detector side towards the tube, narrow lens so the framing
      // matches the X-ray field without strong perspective
      const p = g.iso.clone().addScaledVector(g.b, 820);
      return [p.toArray(), g.iso.toArray(), app.displayUp().toArray(), 15];
    },
  };
  let camTween = null;
  const FOV = app.camera.fov;
  for (const name of Object.keys(cams)) {
    const tips = { 'Detektorsicht': 'Blick vom Bildverstärker zur Röhre, gedreht wie das Monitorbild; OP-Tisch und C-Bogen werden dabei ausgeblendet' };
    $('camBar').append(h('button', { type: 'button', title: tips[name] || '', onclick: () => { const [p, t, up, fov] = cams[name](); app.setEquipment(name !== 'Detektorsicht'); camTween = { p0: app.camera.position.clone(), t0: app.controls.target.clone(), p1: new THREE.Vector3(...p), t1: new THREE.Vector3(...t), u0: app.camera.up.clone(), u1: up ? new THREE.Vector3(...up) : new THREE.Vector3(0, 1, 0), f0: app.camera.fov, f1: fov || FOV, t: 0 }; } }, name));
  }
  // the detector view rolls the camera like the monitor image; orbiting by hand
  // returns to the upright camera
  $('v3d').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !app.controls.enabled) return;
    camTween = null;
    app.setEquipment(true);
    if (app.camera.up.y < 0.9999) app.camera.up.set(0, 1, 0);
    if (Math.abs(app.camera.fov - FOV) > 0.01) {
      // back to the normal lens, keeping the framing of the target
      const c = app.camera, tg = app.controls.target;
      const d = c.position.distanceTo(tg) * Math.tan((c.fov * Math.PI) / 360) / Math.tan((FOV * Math.PI) / 360);
      c.position.sub(tg).setLength(Math.max(d, app.controls.minDistance)).add(tg);
      c.fov = FOV;
    }
  });

  // ---------- header buttons ----------
  $('btnShot').addEventListener('click', () => app.shot());
  const fl = $('btnFluoro');
  const startF = (e) => { e.preventDefault(); app.fluoro = true; fl.classList.add('on'); };
  const stopF = () => { app.fluoro = false; fl.classList.remove('on'); };
  fl.addEventListener('pointerdown', startF);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) fl.addEventListener(ev, stopF);
  $('btnLive').addEventListener('click', () => { app.live = !app.live; $('btnLive').classList.toggle('on', app.live); app.xrayDirty = true; });
  let lastLaser = 'ii';
  const toggleLaser = () => { if (app.view.laser === 'off') app.setLaser(lastLaser); else { lastLaser = app.view.laser; app.setLaser('off'); } };
  $('btnLaser').addEventListener('click', toggleLaser);
  app.onChange(() => { const on = app.view.laser !== 'off'; $('btnLaser').classList.toggle('on', on); $('btnLaser').textContent = 'Laser: ' + (on ? 'an' : 'aus'); });
  const skinModes = ['on', 'glass', 'off'], skinTxt = { on: 'sichtbar', glass: 'transparent', off: 'aus' };
  $('btnSkin').addEventListener('click', () => { const m = skinModes[(skinModes.indexOf(app.view.skin) + 1) % 3]; app.setSkin(m); });
  app.onChange(() => { $('btnSkin').textContent = 'Haut: ' + skinTxt[app.view.skin]; });
  $('btnFemur').addEventListener('click', () => app.femur.toggle());

  // ---------- fracture model ----------
  const sel = $('fxSel');
  for (const id of FX_ORDER) sel.append(h('option', { value: id }, FRACTURES[id].title));
  sel.value = app.fx;
  sel.addEventListener('change', async () => {
    const want = sel.value;
    tween = null; redTween = null;
    await app.setFracture(want);
    sel.value = app.fx;
  });
  const onFx = (fx) => {
    const F = fracture(fx);
    // a patient-specific model gets its own entry in the list
    if (F.custom && ![...sel.options].some((o) => o.value === fx)) sel.append(h('option', { value: fx }, F.title));
    sel.value = fx;
    $('fxHead').textContent = `${F.head} · Rückenlage auf dem Extensionstisch · C-Bogen zwischen den Beinen`;
    for (const k of Object.keys(aidSliders)) aidSliders[k].box.hidden = !F.dofs.includes(k);
    aidNote.hidden = !F.aids;
    cerWrap.hidden = !F.cerclage;
    redNote.textContent = F.redNote;
    learnFx.innerHTML = F.learn + MUSCLES + `<div class="src">Quellen: ${F.src.join(' · ')}</div>`;
    redTween = null;
    refresh();
  };
  app.onFracture(onFx);
  onFx(app.fx);

  // ---------- keyboard ----------
  const held = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const k = e.key, s = e.shiftKey ? 5 : 1;
    if (k === ' ') { e.preventDefault(); if (!e.repeat) app.shot(); return; }
    if (k === 'f' || k === 'F') { if (!e.repeat) { app.fluoro = true; fl.classList.add('on'); } return; }
    const map = { ArrowLeft: ['theta', -s], ArrowRight: ['theta', s], ArrowUp: ['z', -5 * s], ArrowDown: ['z', 5 * s], q: ['phi', -s], e: ['phi', s], PageUp: ['y', 5 * s], PageDown: ['y', -5 * s] };
    const m = map[k] || map[k.toLowerCase?.()];
    if (m && e.target.type !== 'range') { e.preventDefault(); app.setCarm({ [m[0]]: cs[m[0]] + m[1] }); }
    if ((k === 'h' || k === 'H') && (!STUDY || app.studyReveal)) $('btnSkin').click();
    if ((k === 'l' || k === 'L') && !e.repeat) toggleLaser();
    if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const lo = k.toLowerCase();
      if (lo === 'a' && !STUDY) goIdeal('ap', e.shiftKey);
      if (lo === 'x' && !STUDY) goIdeal('ax', e.shiftKey);
      if (lo === 'w' && !STUDY) toggleIdeal(e.shiftKey);
      if (lo === 'k' && (!STUDY || app.studyReveal)) app.femur.toggle();
    }
    held.add(k);
  });
  window.addEventListener('keyup', (e) => { if (e.key === 'f' || e.key === 'F') stopF(); held.delete(e.key); });
  window.addEventListener('blur', stopF);

  // ---------- C-arm handles in the 3D view ----------
  setupHandles(app);

  // ---------- frame hook: tweens, HUD, checks ----------
  let acc = 0;
  app.onFrame = (dt) => {
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const e = tween.t * tween.t * (3 - 2 * tween.t), patch = {};
      if (tween.path) {
        // along the planned waypoints
        const P = tween.path, u = e * (P.length - 1), i = Math.min(P.length - 2, Math.floor(u)), f = u - i;
        for (const k of ['x', 'y', 'z', 'phi', 'theta', 'psi']) patch[k] = P[i][k] + (P[i + 1][k] - P[i][k]) * f;
      } else for (const k of Object.keys(tween.target)) patch[k] = tween.from[k] + (tween.target[k] - tween.from[k]) * e;
      app.setCarm(patch);
      if (tween.t >= 1) { const d = tween.done; tween = null; if (d) d(); }
    }
    if (redTween) {
      redTween.t = Math.min(1, redTween.t + dt / redTween.dur);
      const e = redTween.t * redTween.t * (3 - 2 * redTween.t), patch = {};
      for (const k of Object.keys(redTween.target)) patch[k] = redTween.from[k] + (redTween.target[k] - redTween.from[k]) * e;
      if (app.setReduction(patch) || redTween.t >= 1) redTween = null;
    }
    if (camTween) {
      camTween.t = Math.min(1, camTween.t + dt / 0.8);
      const e = camTween.t * camTween.t * (3 - 2 * camTween.t);
      app.camera.position.lerpVectors(camTween.p0, camTween.p1, e);
      app.controls.target.lerpVectors(camTween.t0, camTween.t1, e);
      app.camera.fov = camTween.f0 + (camTween.f1 - camTween.f0) * e;
      const u = camTween.u0.clone().lerp(camTween.u1, e);
      if (u.lengthSq() > 1e-6) app.camera.up.copy(u.normalize());
      if (camTween.t >= 1) camTween = null;
    }
    acc += dt;
    if (acc > 0.2) { acc = 0; updateHud(app); if (!STUDY) updateChecks(app); }
    for (const k of ['ap', 'ax']) $('mon-' + k).classList.toggle('live', app.fluoro && app.lastKind === k || (app.carm.beam.visible && app.lastKind === k));
  };
  app.onChange(refresh);
  for (const k of ['ap', 'ax']) $('ovl-' + k).innerHTML = '<div class="empty">Noch kein Bild.<br>Röntgen mit Leertaste oder Taste F gedrückt halten.</div>';
}

function updateHud(app) {
  const s = app.carm.state;
  const m = app.metrics();
  const kind = m ? (m.view.kind === 'ap' ? 'a.p.' : 'axial/lateral') : '–';
  const hideIso = !!window.STUDY && !app.studyReveal;
  $('hud').innerHTML = `<div class="chip"><span class="c-orb">Orbital <b>${Math.round(s.theta)}°</b></span> · <span class="c-swi">Schwenk <b>${Math.round(s.phi)}°</b></span> · <span class="c-ang">Angulation <b>${Math.round(s.psi)}°</b></span></div>`
    + (hideIso ? '' : `<div class="chip">Isozentrum: Höhe <b>${Math.round(s.y)} mm</b> · längs <b>${s.z >= 0 ? '+' : ''}${Math.round(s.z)} mm</b> · Strahl: <b>${kind}</b></div>`)
    + `<div class="chip dose">Aufnahmen ${app.dose.shots} · Durchleuchtung ${app.dose.fluoroS.toFixed(1)} s</div>`
    + contactChip(app) + noticeChip(app);
}
function noticeChip(app) {
  const n = app.notice;
  if (!n || performance.now() - n.t > 4000) return '';
  return `<div class="chip lock">${n.text}</div>`;
}
function contactChip(app) {
  const c = app.contact;
  if (!c || performance.now() - c.t > 2500) return '';
  if (c.byLeg) return `<div class="chip hit">Achtung: Das Bein berührt den C-Bogen (<b>${c.part}</b>)</div>`;
  if (c.byTable) return `<div class="chip hit">Tisch gestoppt: <b>${c.obstacle}</b> stößt an <b>${c.part}</b></div>`;
  return `<div class="chip hit">Anschlag: <b>${c.part}</b> stößt an <b>${c.obstacle}</b></div>`;
}

function ck(state, text, val = '') {
  return `<div class="ck ${state}"><span class="d"></span><span>${text}</span><span class="v">${val}</span></div>`;
}
const lvl = (v, a, b) => (v <= a ? 'ok' : v <= b ? 'warn' : 'bad');

function updateChecks(app) {
  const m = app.metrics();
  const el = $('checks');
  if (!m) { el.innerHTML = '<h3>Bildkontrolle</h3><p class="note">Modell wird geladen …</p>'; return; }
  const v = m.view, r = m.red, im = m.imp;
  let s = '<h3>Bildkontrolle <span class="note">(wahre Werte aus dem 3D-Modell)</span></h3>';
  s += '<h4>Aktuelle C-Bogen-Stellung</h4>';
  if (v.kind === 'ap') {
    s += ck(lvl(v.angAP, 6, 15), 'Strahl senkrecht zur Hals-Schaft-Ebene (Hals in voller Länge)', `${v.angAP.toFixed(0)}°`);
  } else {
    s += ck(lvl(v.angAX, 6, 15), 'Strahl in der Schenkelhalsebene: Kopf, Hals und Schaft in einer Linie', `${v.angAX.toFixed(0)}°`);
    s += ck(lvl(Math.abs(v.neckTilt), 6, 15), 'Strahl senkrecht zur Schenkelhalsachse', `${v.neckTilt.toFixed(0)}°`);
  }
  s += ck(v.inField ? lvl(v.headOff, 0.35, 0.7) : 'bad', v.inField ? 'Hüftkopf im Bildfeld zentriert' : 'Hüftkopf außerhalb des Bildfelds', `${Math.round(v.headOff * 100)} %`);
  s += ck(lvl(v.mag, 1.3, 1.5), 'Vergrößerung (Bildverstärker nah an den Patienten)', `${v.mag.toFixed(2)}×`);
  s += '<h4>Reposition</h4>';
  s += ck(r.varus > 5 ? 'bad' : r.varus > 2 ? 'warn' : 'ok', 'Hals-Schaft-Winkel (kein Varus)', `${r.ccd.toFixed(0)}°`);
  s += ck(lvl(Math.abs(r.rot), 5, 12), 'Rotation Schaft gegen Kopf-Hals-Fragment', `${r.rot >= 0 ? 'AR' : 'IR'} ${Math.abs(r.rot).toFixed(0)}°`);
  s += ck(lvl(Math.abs(r.short), 3, 8), r.short >= 0 ? 'Verkürzung' : 'Distraktion', `${Math.abs(r.short).toFixed(0)} mm`);
  s += ck(lvl(Math.abs(r.medial), 2.5, 6), 'Medialisierung des Schafts (a.p.)', `${r.medial.toFixed(0)} mm`);
  s += ck(lvl(Math.abs(r.sag), 2, 5), 'Dorsales Durchhängen (axial)', `${r.sag.toFixed(0)} mm`);
  s += ck(lvl(Math.abs(r.antecurv), 3, 8), 'Antekurvation (axial)', `${r.antecurv.toFixed(0)}°`);
  const c = app.cer;
  if (fracture(app.fx).cerclage && c.pass > 0.001) {
    const g = cerclageGrip(app.fx, c.z), lv = Math.abs(c.z) < 0.5 ? 'Frakturmitte' : `${Math.abs(c.z).toFixed(0)} mm ${c.z < 0 ? 'proximal' : 'distal'}`;
    if (c.pass < 0.999) s += ck('warn', 'Zerklagenführer um den Femur', `${Math.round(c.pass * 100)} %`);
    else if (c.tension < 0.001) s += ck('warn', 'Zerklage liegt, noch nicht gespannt', lv);
    else if (c.tension < 0.999) s += ck('warn', 'Zerklage wird gespannt', `${Math.round(c.tension * 100)} %`);
    else if (c.hold && app.red.T < fracture(app.fx).REF.T - 3) s += ck('warn', 'Zerklage gespannt, hält aber die Verkürzung fest', lv);
    else if (c.hold) s += ck('ok', 'Zerklage gespannt, fasst beide Fragmente', lv);
    else s += ck('bad', g > 0 ? 'Zerklage am Frakturende: hält die Reposition nicht' : 'Zerklage fasst nur ein Fragment', lv);
  }
  s += '<h4>Implantat</h4>';
  if (im.nail < 0.01 && !im.what) s += '<p class="note">Noch kein Implantat. Erst reponieren, dann im Reiter „Nagel“ fortfahren.</p>';
  if (im.entry && (im.nail > 0.01 || im.wire1)) {
    const e = im.entry;
    s += ck(lvl(Math.abs(e.ml), 3, 7), 'Eintrittspunkt im a.p.-Bild', Math.abs(e.ml) < 0.25 ? 'Spitze' : `${Math.abs(e.ml).toFixed(0)} mm ${e.ml > 0 ? 'lateral' : 'medial'}`);
    s += ck(lvl(Math.abs(e.ap), 3, 7), 'Eintrittspunkt im axialen Bild', Math.abs(e.ap) < 0.25 ? 'mittig' : `${Math.abs(e.ap).toFixed(0)} mm ${e.ap > 0 ? 'ventral' : 'dorsal'}`);
  }
  if (im.w1) {
    const w = im.w1, WH = { out: 'vor dem Knochen', missed: 'am Knochen vorbei', prox: 'Trochanterregion', gap: 'Frakturspalt', canal: 'Markraum Schaft', cortex: 'Kortikalis', lt: 'Trochanter minor', extra: 'extramedullär' };
    s += ck(w.perf.length || w.where === 'extra' || w.where === 'missed' ? 'bad' : w.where === 'canal' ? 'ok' : 'warn', 'Lage der Spitze des Führungsdrahts', WH[w.where]);
    if (w.perf.length) s += ck('bad', 'Kortikalis vom Draht durchbohrt', `${w.perf.length}×`);
  }
  if (im.nail > 0.01 || im.wire1) {
    const need = fracture(app.fx).need, long = im.nailKind === 'long';
    const nl = long ? 'lang' : 'kurz';
    if (long) s += ck('ok', 'Nagellänge', need === 'short' ? 'lang (möglich)' : 'lang');
    else if (need === 'long!') s += ck('bad', 'Nagellänge: kurzer Nagel endet nahe der Fraktur – langer Nagel nötig', nl);
    else if (need === 'long') s += ck('warn', 'Nagellänge: langer Nagel empfohlen (keine laterale Abstützung)', nl);
    else s += ck('ok', 'Nagellänge', nl);
  }
  if (im.topBelowGT != null) s += ck(im.topBelowGT > -3 && im.topBelowGT < 11 ? 'ok' : 'warn', 'Nagelende relativ zur Trochanterspitze', `${im.topBelowGT >= 0 ? im.topBelowGT.toFixed(0) + ' mm tiefer' : (-im.topBelowGT).toFixed(0) + ' mm höher'}`);
  if (im.what) {
    s += ck(im.tad < 20 ? 'ok' : im.tad < 25 ? 'warn' : 'bad', `TAD (${im.what})`, `${im.tad.toFixed(0)} mm`);
    s += ck(zoneAP(im.inf) === 'superior' ? 'bad' : 'ok', 'Lage im a.p.-Bild', zoneAP(im.inf));
    s += ck(zoneLAT(im.ant) === 'zentral' ? 'ok' : 'warn', 'Lage im axialen Bild', zoneLAT(im.ant));
    s += ck(im.sub < 0 ? 'bad' : im.sub < 4 ? 'warn' : im.sub > 15 ? 'warn' : 'ok', im.sub < 0 ? 'Perforation des Hüftkopfs!' : 'Abstand zum subchondralen Knochen', `${im.sub.toFixed(0)} mm`);
  }
  const ci = app.implant && app.implant.cementInfo ? app.implant.cementInfo() : null;
  if (ci && ci.hole) s += ck('bad', `Hüftkopf vom ${ci.hole.by} perforiert – das Loch im Knorpel bleibt, auch wenn zurückgezogen`, `${ci.hole.depth.toFixed(0)} mm`);
  if (ci && ci.contrast) s += ck(ci.contrast === 'leak' ? 'bad' : 'ok', 'Kontrastmittel-Test', ci.contrast === 'leak' ? 'Austritt ins Gelenk – keine Augmentation' : 'kein Austritt');
  if (im.cement > 0.001) {
    s += ck(im.cement <= 3.5 ? 'ok' : 'warn', 'Zementmenge (empfohlen 3 ml, max. 6 ml)', `${im.cement.toFixed(1)} ml`);
    if (ci && ci.contrast === 'leak') s += ck('bad', 'Zement trotz Kontrastmittelaustritt – kontraindiziert', '');
    if (ci && ci.leak > 0) s += ck('bad', 'Zementaustritt ins Gelenk! (Gefahr: Chondrolyse, Nekrose)', `ca. ${ci.leak.toFixed(1)} ml`);
    else if (ci && ci.gap != null && !ci.busy) s += ck(ci.gap >= 6 ? 'ok' : 'warn', 'Abstand Zement – Gelenkfläche (≥ 6 mm)', `${Math.max(0, ci.gap).toFixed(0)} mm`);
  }
  if (im.nail > 0.98) s += ck(im.lock ? 'ok' : 'warn', 'Distale Verriegelung', im.lock ? 'ja' : 'nein');
  el.innerHTML = s;
}

function learnContent() {
  const d = document.createElement('div');
  d.className = 'learn';
  d.innerHTML = `
  <h3>Bildgebung am proximalen Femur auf dem Extensionstisch</h3>
  <ol>
    <li><b>Lagerung:</b> Rückenlage, Gegenzug am Perinealpfosten, verletztes Bein im Extensionsschuh, gesundes Bein gebeugt und abduziert im Beinhalter. Der C-Bogen kommt zwischen den Beinen, etwa 30–45° zur Beinachse geschwenkt. Vor dem Abdecken prüfen, ob a.p. und axial frei einstellbar sind.</li>
    <li><b>a.p.-Bild:</b> Orbital 0°, Bildverstärker oben, Röhre unter dem Tisch. Der Hals ist nur dann in voller Länge zu sehen, wenn der Strahl senkrecht auf der Hals-Schaft-Ebene steht. Wegen der Antetorsion von etwa 10–15° gelingt das durch Innenrotation des Beins.</li>
    <li><b>Axiales Bild:</b> Orbital erst auf 90° (horizontaler Strahl), dann etwa 15° zurück Richtung a.p. Röhre lateral-dorsal, Bildverstärker zwischen den Beinen. So verläuft der Strahl in der antetorquierten Halsebene, und Kopf, Hals und Schaft stehen in einer Linie.</li>
    <li><b>Reposition (pertrochantär, 31A1/A2):</b> Zug stellt die Länge wieder her und korrigiert den Varus. Die Innenrotation korrigiert die Rotation. Bei reverse-oblique- und subtrochantären Frakturen reicht das nicht (siehe oben). Im a.p.-Bild auf einen normalen oder leicht valgischen Hals-Schaft-Winkel und den Kortikaliskontakt medial achten. Im axialen Bild auf die ventrale Kortikalis achten: keine Stufe und kein dorsales Durchhängen.</li>
    <li><b>Nagel:</b> Eintritt im a.p.-Bild an der Spitze des Trochanter major oder leicht lateral davon, in der gebogenen Verlängerung der Markhöhle (der TFNA hat einen mediolateralen Winkel von 5°); im seitlichen Bild mittig im Trochanter und in Linie mit dem Markraum. Der Führungsdraht für die Klinge liegt im a.p.-Bild zentral bis leicht kaudal und axial zentral. Die Klingenspitze liegt subchondral bei einem TAD unter 25 mm.</li>
  </ol>
  <h3>TFNA: Kopfelement, Augmentation, Verriegelung</h3>
  <ul>
    <li><b>Führungsdraht für die Klinge:</b> zentral in Kopf und Hals (a.p. und seitlich), etwa 10 mm vor der Gelenklinie stoppen. Die Messlehre zeigt die Länge direkt an, ohne Umrechnen. Klingen und Schrauben gibt es von 70 bis 130 mm in 5-mm-Schritten.</li>
    <li><b>Spitze-Apex-Abstand (TAD):</b> Summe der Abstände Klingenspitze–Kopfapex im a.p.- und im seitlichen Bild, um die Vergrößerung korrigiert. Über 25 mm steigt das Cut-out-Risiko deutlich.</li>
    <li><b>Augmentation:</b> nur über die perforierte Klinge oder Schraube. Vorher Kontrastmittel über die Kanüle geben: Läuft es ins Gelenk, nicht augmentieren. Empfohlen sind 3 ml Zement, höchstens 6 ml; unter Durchleuchtung mindestens 6 mm Abstand zwischen Zement und Gelenkfläche halten. Kontraindiziert bei Risiko eines intraartikulären Austritts, bei akuten Frakturen mit guter Knochenqualität und bei intrakapsulären Frakturen. Ein Loch im Kopf – etwa durch einen zu weit vorgeschobenen Führungsdraht – bleibt bestehen, auch wenn der Draht zurückgezogen wird.</li>
    <li><b>Lange Nägel:</b> 10° Antetorsion und ein Biegeradius von 1,0 m, der sich der Antekurvation des Femurs besser anpasst als 1,5 m. Den Zielbügel bis zum Isthmus nach ventral halten, dann nach lateral drehen. Distale Verriegelungsschraube beim langen Nagel höchstens 2 mm, beim kurzen höchstens 4 mm über die Gegenkortikalis.</li>
  </ul>
  ${MUSCLES}
  <p><b>Übung:</b> Stellen Sie aus der Ausgangsposition ein echtes a.p.- und ein echtes axiales Bild ein. Die Bildkontrolle rechts zeigt die Abweichung in Grad. Beobachten Sie, wie sich die Projektion des Trochanter minor bei Rotation des Beins verändert. Verschieben Sie den C-Bogen in der Höhe und vergleichen Sie die Vergrößerung.</p>
  <p><b>Hinweis zum Modell:</b> Knochen und Weichteile sind vereinfacht und mit typischen Schwächungskoeffizienten modelliert. Das ist ein Lernmodell, kein Planungswerkzeug.</p>
  <div class="src">Quellen:
    <a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/further-reading/intraoperative-imaging-of-the-proximal-femur" target="_blank" rel="noopener">AO Surgery Reference – Intraoperative imaging of the proximal femur</a> ·
    <a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/preparation/supine-position-on-fracture-table" target="_blank" rel="noopener">Supine position on fracture table</a> ·
    <a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/trochanteric-fracture-simple-pertrochanteric-with-posteromedial-involvement/nailing" target="_blank" rel="noopener">Trochanteric fracture – nailing</a> ·
    <a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/further-reading/assessment-of-reduction-quality-trochanteric-fractures" target="_blank" rel="noopener">Assessment of reduction quality</a> ·
    <a href="https://rch.org.au/uploadedFiles/Main/Content/ortho/PFNA-Proximal_Femoral_Nailing-A_System.pdf" target="_blank" rel="noopener">PFNA Surgical Technique (Synthes)</a> ·
    ${SRC.tfna} · ${SRC.tad} · ${SRC.kam11} · ${SRC.kam18} · ${SRC.joeris} · ${SRC.schmutz} · ${SRC.garrison} · ${SRC.lourenco} · ${SRC.spIT} · ${SRC.obIT}
  </div>`;
  return d;
}

// ---------------- pointer interaction with the C-arm ----------------
function setupHandles(app) {
  const stage = $('stage'), v3d = $('v3d');
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const targets = () => [...app.carm.handles.move, ...app.carm.handles.orbit, ...app.carm.handles.swivel, ...app.carm.handles.tilt];
  const TIPS = {
    move: 'C-Bogen längs verschieben (Shift: quer · Alt: Höhe)',
    orbit: 'Orbitalrotation: a.p. ↔ lateral',
    swivel: 'Schwenken: Zielrichtung des C-Bogens',
    tilt: 'Angulation: C-Bogen um die Armachse kippen',
  };
  const pick = (e) => {
    const r = v3d.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, app.camera);
    const hit = ray.intersectObjects(targets(), false)[0];
    return hit ? { kind: hit.object.userData.handle, point: hit.point } : null;
  };
  let drag = null, hover = null;
  const tip = $('tip');
  const planeHit = (e, y) => {
    const r = v3d.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, app.camera);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : null;
  };
  const screenOf = (v) => { const p = v.clone().project(app.camera); const r = v3d.getBoundingClientRect(); return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; };

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !app.ready) return;
    if (!v3d.contains(e.target) && e.target !== v3d) return;
    const hit = pick(e);
    if (!hit) return;
    e.stopPropagation();
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    const cs = app.carm.state;
    drag = { kind: hit.kind, start: { ...cs }, x: e.clientX, y: e.clientY, p0: hit.point.clone(), id: e.pointerId };
    if (hit.kind === 'orbit') {
      const g = app.carm.geometry();
      const [cx, cy] = screenOf(g.iso);
      const n = new THREE.Vector3(0, 0, 1).transformDirection(app.carm.prop.matrixWorld);
      drag.c = [cx, cy];
      drag.a0 = Math.atan2(-(e.clientY - cy), e.clientX - cx);
      drag.sign = n.dot(app.camera.position.clone().sub(g.iso)) > 0 ? 1 : -1;
    }
    if (hit.kind === 'swivel') {
      const p = planeHit(e, 4) || hit.point;
      drag.s0 = Math.atan2(-(p.x - cs.x), p.z - cs.z);
    }
    if (hit.kind === 'move') drag.plane = hit.point.y;
    v3d.classList.add('grab');
    app.controls.enabled = false;
  }, true);

  stage.addEventListener('pointermove', (e) => {
    if (!app.ready) return;
    if (!drag) {
      if (e.buttons) return;
      const hit = pick(e);
      const k = hit ? hit.kind : null;
      if (k !== hover) {
        hover = k;
        app.carm.setHighlight(k);
        v3d.classList.toggle('handle', !!k);
        tip.hidden = !k;
        if (k) tip.textContent = TIPS[k];
      }
      return;
    }
    const cs = app.carm.state, st = drag.start;
    if (drag.kind === 'move') {
      if (e.altKey) {
        app.setCarm({ y: st.y - (e.clientY - drag.y) * 1.5 });
      } else {
        const p = planeHit(e, drag.plane);
        if (!p) return;
        const dx = p.x - drag.p0.x, dz = p.z - drag.p0.z;
        app.setCarm(e.shiftKey ? { x: st.x + dx, z: st.z } : { z: st.z + dz, x: st.x });
      }
    } else if (drag.kind === 'orbit') {
      const a = Math.atan2(-(e.clientY - drag.c[1]), e.clientX - drag.c[0]);
      let da = a - drag.a0;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      app.setCarm({ theta: st.theta + drag.sign * da * 180 / Math.PI });
    } else if (drag.kind === 'swivel') {
      const p = planeHit(e, 4);
      if (!p) return;
      const s = Math.atan2(-(p.x - cs.x), p.z - cs.z);
      let ds = s - drag.s0;
      while (ds > Math.PI) ds -= 2 * Math.PI;
      while (ds < -Math.PI) ds += 2 * Math.PI;
      app.setCarm({ phi: st.phi + ds * 180 / Math.PI });
    } else if (drag.kind === 'tilt') {
      app.setCarm({ psi: st.psi + (e.clientY - drag.y) * 0.25 });
    }
  }, true);

  const end = (e) => {
    if (!drag) return;
    try { stage.releasePointerCapture(drag.id); } catch (err) { /* ignore */ }
    drag = null;
    v3d.classList.remove('grab');
    app.controls.enabled = true;
    e && e.stopPropagation();
  };
  stage.addEventListener('pointerup', end, true);
  stage.addEventListener('pointercancel', end, true);
}
