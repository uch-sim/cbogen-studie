// Study mode: consent and experience, one timed attempt on an unseen fracture,
// short questionnaire, then the result (3D femur and measurements).
// Each attempt is saved as one anonymous record: in the artifact database when
// the viewer can write to it, always also in this browser (fallback).
import { app } from './main.js';
import { zoneAP, zoneLAT } from './checks.js';
import { fracture, SRC, MUSCLES } from './fractures.js';
import { EMPTY, VERSION_REF } from './implant.js';
import { cerclageGrip } from './pose.js';

const VERSION = 'studie-2.1';
const PRACTICE = !!window.PRACTICE; // free practice after the attempt (#ueben): full simulator, nothing recorded
const WIRE2_SPAN = 230;          // blade wire may run up to ~50 mm beyond the head
const LOCAL_KEY = 'cbs-studie-runs';
const DEVICE_KEY = 'cbs-studie-device-runs';
const PENDING_KEY = 'cbs-studie-pending';
// Google Apps Script web app that appends each record to the sheet (set in index.html)
const GOOGLE = (typeof window.STUDY_ENDPOINT === 'string' && /^https:\/\/script\.google\.com\//.test(window.STUDY_ENDPOINT)) ? window.STUDY_ENDPOINT : null;
// splitforms: public access key of the form (index.html)
const SPLIT_KEY = (typeof window.STUDY_SPLITFORMS_KEY === 'string' && window.STUDY_SPLITFORMS_KEY.trim()) ? window.STUDY_SPLITFORMS_KEY.trim() : null;
const ENDPOINT = SPLIT_KEY ? 'https://splitforms.com/api/submit' : GOOGLE;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const NAIL_CATS = ['0', '1–3', '4–10', '11–20', '21–50', '51–100', 'über 100'];
export const LIKERT = [
  ['q1', 'Die Bedienung des Simulators war nach kurzer Einweisung verständlich.'],
  ['q2', 'Die Röntgenbilder wirkten realistisch.'],
  ['q3', 'Die Arbeitsschritte entsprechen dem Vorgehen im OP.'],
  ['q4', 'Der Simulator ist sinnvoll, um das Einbringen eines Femurnagels zu üben.'],
  ['q5', 'Ich würde den Simulator für die Aus- und Weiterbildung empfehlen.'],
];

const S = {
  phase: 'intro',               // intro → task → survey → result
  consent: false, nails: null,
  t0: 0, firstAction: null, firstXray: null, firstWire: null, nailIn: null, bladeIn: null, tEnd: null,
  idealAP: 0, idealAX: 0, carmMoves: 0, redMoves: 0, impMoves: 0,
  wire1Retries: 0, wire1Perf: 0, w1InBone: false,
  wire2Retries: 0, w2InBone: false, wire2MinSub: null,
  cerPassed: false, cerTight: false, firstAid: null,
  answers: {}, prior: null, record: null, saved: null,
};
const since = () => +((performance.now() - S.t0) / 1000).toFixed(1);
const mark = (k) => { if (S.phase === 'task' && S[k] == null) S[k] = since(); };
const active = () => S.phase === 'task';

// ---------- hooks: nothing changes outside the attempt, first actions are timed ----------
const orig = {}; // unwrapped functions, for the model solution after the attempt
function wrap(name, onCall, after) {
  const f = app[name];
  orig[name] = f;
  if (PRACTICE) return;
  app[name] = (...a) => { if (!active()) return null; onCall && onCall(...a); mark('firstAction'); const r = f(...a); if (after) after(); return r; };
}
wrap('setCarm', () => { S.carmMoves++; });
wrap('setReduction', () => { S.redMoves++; }, () => watch());
wrap('setImplant', (p) => { S.impMoves++; if (p && p.wire1 > 0) mark('firstWire'); }, () => watch());
wrap('setTable');
wrap('setCerclage', null, () => watch());
wrap('shot');
const idealView = app.idealView;
if (!PRACTICE) app.idealView = (kind) => { if (!active()) return null; if (kind === 'ap') S.idealAP++; else S.idealAX++; mark('firstAction'); return idealView(kind); };
if (!PRACTICE) app.onExpose = () => { mark('firstXray'); };

// state that only shows over time: wire corrections, deepest blade wire, nail and blade in
function watch() {
  if (!active() || !app.ready) { if (!active()) app.fluoro = false; return; }
  const im = app.implant, st = im.state;
  const w1 = st.wire1 > 0.001 && st.nail < 0.999 ? im.w1Status() : null;
  const in1 = !!(w1 && w1.inBone);
  if (S.w1InBone && !in1 && st.nail < 0.001) S.wire1Retries++;
  S.w1InBone = in1;
  if (w1 && w1.perf.length > S.wire1Perf) S.wire1Perf = w1.perf.length;
  const in2 = st.wire2 > 0.001 && im.wire2TipDist() > im.bladeEntry() + 0.5;
  if (S.w2InBone && !in2 && st.blade < 0.001) S.wire2Retries++;
  S.w2InBone = in2;
  if (in2 && st.blade < 0.001) {
    const m = app.metrics();
    if (m && m.imp.sub != null && (S.wire2MinSub == null || m.imp.sub < S.wire2MinSub)) S.wire2MinSub = m.imp.sub;
  }
  const c = app.cer;
  if (c.pass >= 0.999) S.cerPassed = true;
  if (c.pass >= 0.999 && c.tension >= 0.999) S.cerTight = true;
  if ((app.red.P || 0) > 0.5 || (app.red.M || 0) > 0.5) mark('firstAid');
  if (st.nail >= 0.999) mark('nailIn');
  if (st.blade >= 0.999) mark('bladeIn');
}
if (!PRACTICE) setInterval(watch, 250);

// ---------- overlay screens ----------
const ov = $('studyOv'), card = $('studyCard');
function screen(html) { card.innerHTML = html; ov.hidden = false; card.scrollTop = 0; }
function closeScreen() { ov.hidden = true; card.innerHTML = ''; }

function intro() {
  S.phase = 'intro';
  screen(`
    <div class="langrow"><button type="button" data-lang-toggle translate="no">English</button></div>
    <h2>Studie: Femurnagel im C-Bogen-Simulator</h2>
    <p>Sie versorgen am Simulator eine instabile hüftgelenknahe Femurfraktur mit einem Nagel. Sie sehen nur die Röntgenbilder und die Haut des Patienten – wie im OP. Das dauert etwa 15–20 Minuten. Die Teilnahme ist freiwillig und anonym: Es werden keine Namen, Kontaktdaten oder Geräte-Kennungen gespeichert.</p>
    <ol class="phases">
      <li><b>Studienversuch:</b> Sie arbeiten mit einem eingeschränkten Funktionsumfang – ohne 3D-Modell, ohne Schnellwahl, ohne Hilfslinien und ohne Richtungsangaben im Röntgenbild – wie am echten Gerät. Mit „Versuch beenden“ geben Sie ab, danach folgen fünf kurze Fragen.</li>
      <li><b>Ausführliche Auswertung:</b> Ihr Ergebnis, der Femur in 3D und eine Musterlösung mit Erklärung, was bei Reposition und Implantat richtig gewesen wäre.</li>
      <li><b>Freies Üben:</b> anschließend alle Funktionen und Werkzeuge – andere Frakturtypen, 3D-Femur, Haut ausblenden, Schnellwahl, Zentralstrahl, Zement mit Kontrastmittel-Test und mehr, mit kurzer Einführung.</li>
    </ol>
    <form id="fIntro">
      <label class="consent"><input type="checkbox" id="iConsent" required> <span>Ich bin einverstanden, dass die bei diesem Durchgang erfassten Daten (Zeiten, Röntgenbilder, Strahlung, Lage von Reposition und Implantat, meine Antworten) anonym gespeichert und wissenschaftlich ausgewertet werden. Die Daten werden ohne Namen über einen externen Formulardienst an die Studienleitung übertragen.</span></label>
      <fieldset><legend>Wie viele Marknägel am Femur haben Sie bisher insgesamt eingebracht – selbstständig oder unter Anleitung?</legend>
        <div class="opts">${NAIL_CATS.map((c, i) => `<label><input type="radio" name="nails" value="${i}" required> ${c}</label>`).join('')}</div>
      </fieldset>
      <div class="go"><button type="submit" class="primary" id="bStart" disabled>Modell wird geladen …</button></div>
    </form>
    <form class="admin" id="fAdmin" autocomplete="off"><span>Als Admin direkt üben</span><input type="password" id="iAdmin" placeholder="Admin-Passwort" aria-label="Admin-Passwort"><button type="submit">Zur Übungsumgebung</button></form>`);
  // admin shortcut to the practice mode (convenience only, not a protection)
  $('fAdmin').addEventListener('submit', (e) => {
    e.preventDefault();
    const fa = $('fAdmin');
    const pw = $('iAdmin').value.trim().toLowerCase();
    // femur: practice with all tools incl. own models from images/CT; skip: practice without them
    if (pw === 'femur' || pw === 'skip') { try { sessionStorage.setItem('cbs-admin', pw === 'femur' ? '1' : '0'); } catch (err) { /* ignore */ } try { location.hash = 'ueben'; location.reload(); } catch (err) { /* ignore */ } }
    else { fa.classList.add('bad'); $('iAdmin').value = ''; $('iAdmin').placeholder = 'Passwort falsch'; }
  });
  const f = $('fIntro'), b = $('bStart');
  const ready = () => { const ok = app.ready && $('iConsent').checked && f.nails.value !== ''; b.disabled = !ok; b.textContent = app.ready ? 'Simulation starten' : 'Modell wird geladen …'; };
  f.addEventListener('change', ready);
  const iv = setInterval(() => { if (S.phase !== 'intro') clearInterval(iv); else ready(); }, 300);
  f.addEventListener('submit', (e) => { e.preventDefault(); if (b.disabled) return; S.consent = true; S.nails = +f.nails.value; start(); });
}

function start() {
  app.implant.wire2Span = WIRE2_SPAN;
  // no help lines and no automatic image orientation: the image comes as the
  // device makes it, the participant turns it on the monitor (click and drag)
  app.view.beam = false; if (app.carm.ray) app.carm.ray.visible = false;
  app.img.auto = false; app.img.rot = 0; app.redevelop && app.redevelop();
  app.setSkin('on');
  app.setBoneGlass(false);
  if (app.femur.open) app.femur.toggle(false);
  try { S.prior = +(localStorage.getItem(DEVICE_KEY) || 0); } catch (e) { S.prior = null; }
  closeScreen();
  document.body.classList.add('task');
  taskPanel();
  // the short introduction first; nothing can be changed meanwhile, the time starts after it
  S.phase = 'tour';
  tour(0, STUDY_TOUR, () => { S.phase = 'task'; S.t0 = performance.now(); });
}

function taskPanel() {
  $('checks').innerHTML = `
    <h3>Ihre Aufgabe</h3>
    <ol class="task">
      <li>Fraktur reponieren und in a.p. und axial kontrollieren. Dafür stehen Zug, Rotation, Adduktion, Unterstützung, zwei Kugelspieße und eine Zerklage zur Verfügung.</li>
      <li>Führungsdraht an der Trochanterspitze bis in die distale Metaphyse einbringen.</li>
      <li>Langen Nagel über den Draht einschieben.</li>
      <li>Klingendraht über den Zielbügel in den Kopf, Länge messen, Klinge einschlagen.</li>
    </ol>
    <p class="note">Zement und distale Verriegelung sind nicht nötig. Sie können jederzeit röntgen, nachreponieren und Drähte zurückziehen.</p>
    <button type="button" class="primary wide" id="bEnd">Versuch beenden</button>`;
  $('bEnd').addEventListener('click', confirmEnd);
}

function confirmEnd() {
  if (S.phase !== 'task') return;
  const st = app.implant.state;
  const miss = [];
  if (st.nail < 0.999) miss.push('der Nagel ist nicht ganz eingeschoben');
  if (st.blade < 0.999) miss.push('die Klinge ist nicht ganz eingeschlagen');
  screen(`
    <h2>Versuch beenden?</h2>
    ${miss.length ? `<p class="warn">Achtung: ${miss.join(' und ')}. Der Versuch wird trotzdem gewertet.</p>` : '<p>Nach dem Beenden lässt sich am Implantat nichts mehr ändern.</p>'}
    <div class="go"><button type="button" id="bBack">Zurück zur Operation</button><button type="button" class="primary" id="bYes">Ja, beenden</button></div>`);
  $('bBack').addEventListener('click', closeScreen);
  $('bYes').addEventListener('click', () => { S.tEnd = since(); S.phase = 'survey'; app.fluoro = false; app.live = false; survey(); });
}

function survey() {
  const scale = (k) => [1, 2, 3, 4, 5].map((v) => `<label><input type="radio" name="${k}" value="${v}" required><span>${v}</span></label>`).join('');
  screen(`
    <h2>Fast geschafft: 6 kurze Fragen und Ihr Feedback</h2>
    <p>Danach sehen Sie Ihr Ergebnis: den Nagel im 3D-Femur, Spitze-Apex-Abstand, Zeit und Strahlung.</p>
    <form id="fSurvey">
      <p class="scale-key"><span>1 = stimme gar nicht zu</span><span>5 = stimme voll zu</span></p>
      ${LIKERT.map(([k, t]) => `<fieldset class="lik"><legend>${t}</legend><div class="scale">${scale(k)}</div></fieldset>`).join('')}
      <fieldset><legend>Haben Sie diesen Simulator vor diesem Durchgang schon einmal selbst bedient?</legend>
        <div class="opts"><label><input type="radio" name="prior" value="nein" required> nein</label><label><input type="radio" name="prior" value="ja" required> ja</label></div>
      </fieldset>
      <fieldset><legend>Ihr Feedback (freiwillig): Was war unklar, was hat gefehlt, was sollte besser werden?</legend>
        <textarea name="feedback" rows="4" maxlength="2000" placeholder="Bitte keine Namen oder andere persönliche Angaben"></textarea>
      </fieldset>
      <div class="go"><button type="submit" class="primary">Antworten senden und Ergebnis zeigen</button></div>
    </form>`);
  $('fSurvey').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    for (const [k] of LIKERT) S.answers[k] = +f[k].value;
    S.answers.used_before = f.prior.value;
    S.answers.feedback = String(f.feedback.value || '').trim().slice(0, 2000);
    f.querySelector('button').disabled = true;
    f.querySelector('button').textContent = 'Wird gespeichert …';
    await finish();
  });
}

// ---------- the record ----------
const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
function buildRecord() {
  const m = app.metrics(), im = m.imp, red = m.red, st = app.implant.state;
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const blade = st.blade >= 0.999 && im.what === 'Klinge';
  const rec = {
    id: (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)),
    version: VERSION, datum: day, fraktur: fracture(app.fx).code,
    einwilligung: true, naegel_kategorie: NAIL_CATS[S.nails], naegel_stufe: S.nails,
    zeit_gesamt_s: S.tEnd, zeit_erste_aktion_s: S.firstAction, zeit_erstes_bild_s: S.firstXray, zeit_erster_draht_s: S.firstWire,
    zeit_nagel_drin_s: S.nailIn, zeit_klinge_drin_s: S.bladeIn,
    roentgenbilder: app.dose.shots, durchleuchtung_s: r1(app.dose.fluoroS), dosisindex_rel: r1(app.dose.rel),
    ideal_ap_genutzt: S.idealAP, ideal_axial_genutzt: S.idealAX,
    aktionen_cbogen: S.carmMoves, aktionen_reposition: S.redMoves, aktionen_implantat: S.impMoves,
    eintritt_ml_mm: r1(im.entry.ml), eintritt_ap_mm: r1(im.entry.ap),
    draht1_neu_gesetzt: S.wire1Retries, draht1_kortikalis_perforiert: S.wire1Perf,
    draht2_neu_gesetzt: S.wire2Retries, draht2_min_abstand_subchondral_mm: r1(S.wire2MinSub), draht2_perforiert: S.wire2MinSub != null && S.wire2MinSub < 0,
    nagel_komplett: st.nail >= 0.999, nagelende_unter_trochanterspitze_mm: r1(im.topBelowGT),
    klinge_komplett: st.blade >= 0.999, klingenlaenge_mm: st.bladeLen,
    tad_mm: blade ? r1(im.tad) : null, zone_ap: blade ? zoneAP(im.inf) : null, zone_axial: blade ? zoneLAT(im.ant) : null,
    klinge_inferior_mm: blade ? r1(im.inf) : null, klinge_anterior_mm: blade ? r1(im.ant) : null,
    klinge_abstand_subchondral_mm: blade ? r1(im.sub) : null, klinge_perforiert: blade ? im.sub < 0 : null,
    repo_ccd_grad: r1(red.ccd), repo_rotation_grad: r1(red.rot), repo_verkuerzung_mm: r1(red.short),
    repo_medialisierung_mm: r1(red.medial), repo_durchhang_mm: r1(red.sag), repo_antekurvation_grad: r1(red.antecurv),
    nageltyp: st.nailKind, distal_verriegelt: st.lock >= 0.999,
    kugelspiess_ventral_mm: r1(app.red.P || 0), kugelspiess_lateral_mm: r1(app.red.M || 0), zeit_erster_kugelspiess_s: S.firstAid,
    zerklage_herumgefuehrt: S.cerPassed, zerklage_gespannt: S.cerTight,
    zerklage_am_ende_gespannt: app.cer.pass >= 0.999 && app.cer.tension >= 0.999, zerklage_hoehe_zur_frakturmitte_mm: r1(app.cer.z),
    zerklage_fasst_beide_fragmente: app.cer.pass >= 0.999 && cerclageGrip(app.fx, app.cer.z) >= 0.5,
    zerklage_haelt_reposition: !!app.cer.hold, zerklage_fixiert_verkuerzung: !!app.cer.hold && app.red.T < fracture(app.fx).REF.T - 3,
    versuch_komplett: st.nail >= 0.999 && st.blade >= 0.999,
    sprache: (window.getLang && window.getLang()) || 'de',
    frueher_benutzt: S.answers.used_before, vorherige_versuche_dieser_browser: S.prior, feedback: S.answers.feedback || '',
    ...Object.fromEntries(LIKERT.map(([k]) => ['likert_' + k, S.answers[k]])),
  };
  // possibly not a first attempt: said so, or this browser has finished one before
  rec.verdacht_wiederholung = rec.frueher_benutzt === 'ja' || (S.prior != null && S.prior > 0);
  return rec;
}

async function getDb() {
  try {
    if (!window.claude || !window.claude.use) return null;
    return await Promise.race([window.claude.use('db'), new Promise((r) => setTimeout(() => r(null), 10000))]);
  } catch (e) { return null; }
}
// send to the sheet; the answer of a no-cors request cannot be read, so a request
// that went out counts as sent (the script ignores a record it already has)
async function send(rec) {
  if (!ENDPOINT) return false;
  if (SPLIT_KEY) {
    try {
      const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ access_key: SPLIT_KEY, subject: 'C-Bogen-Studie Durchgang', ...rec }), keepalive: true });
      let ok = res.ok;
      try { const j = await res.json(); if (j && j.success === false) ok = false; } catch (e) { /* no JSON */ }
      return ok;
    } catch (e) { return false; }
  }
  try {
    await fetch(ENDPOINT, { method: 'POST', mode: 'no-cors', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(rec) });
    return true;
  } catch (e) { return false; }
}
const pending = { get() { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch (e) { return []; } }, set(a) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(a)); } catch (e) { /* ignore */ } } };
// records that could not be sent (offline) go out on the next visit
async function flushPending() {
  const a = pending.get(), left = [];
  for (const r of a) if (!(await send(r))) left.push(r);
  pending.set(left);
}
async function save(rec) {
  try { const a = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); a.push(rec); localStorage.setItem(LOCAL_KEY, JSON.stringify(a)); } catch (e) { /* private mode */ }
  try { localStorage.setItem(DEVICE_KEY, String((S.prior || 0) + 1)); } catch (e) { /* ignore */ }
  if (ENDPOINT) {
    if (await send(rec)) return true;
    pending.set([...pending.get(), rec]);
    return false;
  }
  const db = await getDb();
  if (!db) return false;
  try { await db.doc('runs/' + rec.id).set(rec); return true; } catch (e) { console.warn('db write failed', e); return false; }
}

async function finish() {
  S.record = buildRecord();
  S.saved = await save(S.record);
  S.phase = 'result';
  closeScreen();
  result();
}

// ---------- result ----------
function summaryHtml(r) {
  const fmtT = (s) => (s == null ? '–' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} min`);
  const row = (cls, k, v, hint = '') => `<div class="res ${cls}"><span>${k}${hint ? `<small>${hint}</small>` : ''}</span><b>${esc(v)}</b></div>`;
  const tadCls = r.tad_mm == null ? '' : r.tad_mm < 20 ? 'ok' : r.tad_mm <= 25 ? 'warn' : 'bad';
  const subCls = r.klinge_abstand_subchondral_mm == null ? '' : r.klinge_abstand_subchondral_mm < 0 ? 'bad' : r.klinge_abstand_subchondral_mm < 4 || r.klinge_abstand_subchondral_mm > 15 ? 'warn' : 'ok';
  const repoOk = Math.abs(r.repo_rotation_grad) <= 5 && r.repo_ccd_grad >= 125 && Math.abs(r.repo_verkuerzung_mm) <= 3;
  const n = (v, d = 0) => (v == null ? '–' : Math.abs(v).toFixed(d));
  return `
    <div class="big ${tadCls}"><span>Spitze-Apex-Abstand (TAD)</span><b>${r.tad_mm == null ? 'keine Klinge' : r.tad_mm.toFixed(0) + ' mm'}</b><small>Ziel unter 25 mm (Baumgaertner 1995)</small></div>
    ${row(subCls, 'Abstand Klingenspitze zum Kopfrand', r.klinge_abstand_subchondral_mm == null ? '–' : r.klinge_perforiert ? 'Perforation' : r.klinge_abstand_subchondral_mm.toFixed(0) + ' mm', 'Ziel etwa 5–10 mm')}
    ${row(r.zone_ap === 'superior' ? 'bad' : r.zone_ap ? 'ok' : '', 'Klingenlage im a.p.-Bild', r.zone_ap || '–')}
    ${row(r.zone_axial === 'zentral' ? 'ok' : r.zone_axial ? 'warn' : '', 'Klingenlage im axialen Bild', r.zone_axial || '–')}
    ${row('', 'Klingenlänge', r.klingenlaenge_mm != null && r.klinge_komplett ? r.klingenlaenge_mm + ' mm' : '–')}
    ${row(r.zerklage_am_ende_gespannt ? (r.zerklage_haelt_reposition && !r.zerklage_fixiert_verkuerzung ? 'ok' : 'warn') : '', 'Zerklage', r.zerklage_am_ende_gespannt ? (r.zerklage_haelt_reposition ? (r.zerklage_fixiert_verkuerzung ? 'hält, aber in Verkürzung' : 'hält die Reposition') : 'gespannt, fasst nicht beide Fragmente') : 'nicht verwendet')}
    ${row(r.draht2_perforiert ? 'bad' : '', 'Klingendraht über den Kopf hinaus', r.draht2_perforiert ? `ja, ${n(r.draht2_min_abstand_subchondral_mm)} mm` : 'nein')}
    ${row(r.draht1_kortikalis_perforiert ? 'bad' : '', 'Führungsdraht: neu gesetzt · Kortikalis perforiert', `${r.draht1_neu_gesetzt ?? 0}× · ${r.draht1_kortikalis_perforiert ?? 0}×`)}
    ${row(repoOk ? 'ok' : 'warn', 'Reposition: CCD · Rotation · Verkürzung', `${n(r.repo_ccd_grad)}° · ${n(r.repo_rotation_grad)}° · ${n(r.repo_verkuerzung_mm)} mm`)}
    ${row('', 'Eintrittspunkt (a.p. · axial)', `${n(r.eintritt_ml_mm)} · ${n(r.eintritt_ap_mm)} mm`, 'Abweichung von der Trochanterspitze')}
    <h4>Zeit und Strahlung</h4>
    ${row('', 'Gesamtdauer', fmtT(r.zeit_gesamt_s))}
    ${row('', 'Röntgenbilder', r.roentgenbilder)}
    ${row('', 'Durchleuchtungszeit', `${(r.durchleuchtung_s ?? 0).toFixed(1)} s`)}
    ${row('', 'Dosisindex (Simulation)', (r.dosisindex_rel ?? 0).toFixed(1), 'relative Einheit, nur zum Vergleich der Versuche')}`;
}
function result() {
  const r = S.record;
  app.studyReveal = true;
  if (app.refreshOverlays) app.refreshOverlays();
  document.body.classList.remove('task');
  document.body.classList.add('reveal');
  app.setSkin('glass');
  if (!app.femur.open) app.femur.toggle(true);
  mine = { red: { ...app.red }, imp: { ...app.implant.state }, cer: { ...app.cer } };
  $('checks').innerHTML = `
    <div class="seg2" role="tablist"><button type="button" id="tMine" class="sel">Ihr Ergebnis</button><button type="button" id="tSol">Musterlösung</button></div>
    <div id="resSol" hidden></div>
    <div id="resMine">
    <h3>Ihr Ergebnis</h3>
    ${summaryHtml(r)}
    <p class="note">${S.saved ? 'Ihr Ergebnis wurde anonym übermittelt.' : 'Keine Verbindung: Ihr Ergebnis wird beim nächsten Öffnen dieser Seite übermittelt.'} Sie können den Bildschirm gern fotografieren. Rechts sehen Sie den Nagel im Femur (Maus ziehen = drehen).</p>
    <p class="note">Vielen Dank für Ihre Teilnahme! Unter „Musterlösung“ sehen Sie, wie die Fraktur ideal reponiert und versorgt wird, und warum.</p>
    </div>
    <button type="button" class="wide primary" id="bPractice">Weiter zum freien Üben (alle Funktionen)</button>
    <button type="button" class="wide" id="bNext">Nächste Person</button>`;
  $('bPractice').addEventListener('click', () => { try { sessionStorage.setItem('cbs-admin', '0'); } catch (e) { /* ignore */ } try { location.hash = 'ueben'; location.reload(); } catch (e) { /* ignore */ } });
  $('tMine').addEventListener('click', () => toggle('mine'));
  $('tSol').addEventListener('click', () => toggle('sol'));
  $('bNext').addEventListener('click', () => { try { location.reload(); } catch (e) { /* ignore */ } });
}

// ---------- model solution: reduction and implant as they should be, compared with the attempt ----------
let mine = null, showing = 'mine', busy = false;
const frame2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const SOL_WIRE2 = (80 + 90) / WIRE2_SPAN; // blade wire tip 80 mm past the nail hole
function solImplant(F) { return { ...EMPTY, nailKind: F.nail, wire1: 0, nail: 1, depth: 1.5, version: VERSION_REF, wire2: SOL_WIRE2, blade: 1, bladeLen: 105, lock: F.nail === 'long' ? 1 : 0 }; }
// both standard views of the state now shown, as the circulating nurse would set them
async function shootViews() {
  for (const k of ['ap', 'ax']) {
    await frame2();
    const v = idealView(k);
    if (v) orig.setCarm(v.target);
    await frame2();
    orig.shot();
  }
}
async function toggle(which) {
  if (busy || which === showing) return;
  busy = true;
  $('tMine').classList.toggle('sel', which === 'mine');
  $('tSol').classList.toggle('sel', which === 'sol');
  const F = fracture(app.fx);
  if (which === 'sol') { orig.setCerclage({ tension: 0, pass: 0, z: 0, hold: null }, { force: true }); orig.setReduction({ ...F.REF }, { force: true }); orig.setImplant(solImplant(F), { force: true }); }
  else { orig.setCerclage({ ...mine.cer }, { force: true }); orig.setReduction({ ...mine.red }, { force: true }); orig.setImplant({ ...mine.imp }, { force: true }); }
  showing = which;
  await shootViews();
  if (which === 'sol') solPanel();
  $('resSol').hidden = which !== 'sol';
  $('resMine').hidden = which === 'sol';
  busy = false;
}
const fmtR = (v) => (v >= 0 ? `${Math.round(v)}° AR` : `${Math.round(-v)}° IR`);
function solPanel() {
  const F = fracture(app.fx), r = S.record, m = app.metrics(), red = m.red, im = m.imp, mr = mine.red;
  const rows = [
    ['Zug am Bein', `${mr.T.toFixed(1)} mm`, `${F.REF.T.toFixed(1)} mm`],
    ['Rotation des Beins', fmtR(mr.R), fmtR(F.REF.R)],
    ['Adduktion', `${mr.A.toFixed(1)}°`, `${F.REF.A.toFixed(1)}°`],
    ['Unterstützung von dorsal', `${mr.L.toFixed(1)} mm`, `${F.REF.L.toFixed(1)} mm`],
    ...(F.dofs.includes('P') ? [['Kugelspieß von ventral', `${(mr.P || 0).toFixed(1)} mm`, `${F.REF.P.toFixed(1)} mm`], ['Kugelspieß von lateral', `${(mr.M || 0).toFixed(1)} mm`, `${F.REF.M.toFixed(1)} mm`]] : []),
    ...(F.cerclage ? [['Zerklage', r.zerklage_am_ende_gespannt ? (r.zerklage_haelt_reposition ? 'hält' : 'greift nicht') : 'keine', 'optional, auf Frakturmitte']] : []),
    ['Hals-Schaft-Winkel', `${r.repo_ccd_grad.toFixed(0)}°`, `${red.ccd.toFixed(0)}°`],
    ['Rotationsfehler', `${Math.abs(r.repo_rotation_grad).toFixed(0)}°`, `${Math.abs(red.rot).toFixed(0)}°`],
    ['Verkürzung', `${Math.abs(r.repo_verkuerzung_mm).toFixed(0)} mm`, `${Math.abs(red.short).toFixed(0)} mm`],
    ['Dorsales Durchhängen', `${Math.abs(r.repo_durchhang_mm).toFixed(0)} mm`, `${Math.abs(red.sag).toFixed(0)} mm`],
    ['Eintrittspunkt (a.p. · axial)', `${Math.abs(r.eintritt_ml_mm).toFixed(0)} · ${Math.abs(r.eintritt_ap_mm).toFixed(0)} mm`, '0 · 0 mm'],
    ['TAD', r.tad_mm == null ? '–' : `${r.tad_mm.toFixed(0)} mm`, im.tad != null ? `${im.tad.toFixed(0)} mm` : '–'],
    ['Klingenlage a.p. · axial', r.zone_ap ? `${r.zone_ap} · ${r.zone_axial}` : '–', `${zoneAP(im.inf)} · ${zoneLAT(im.ant)}`],
    ['Abstand zum Kopfrand', r.klinge_abstand_subchondral_mm == null ? '–' : `${r.klinge_abstand_subchondral_mm.toFixed(0)} mm`, im.sub != null ? `${im.sub.toFixed(0)} mm` : '–'],
  ];
  // what would have been right, from the differences
  const tips = [];
  if (mr.T < F.REF.T - 3) tips.push('<b>Zug:</b> zu wenig Zug am Bein. Verkürzung und Varus bleiben bestehen. Ziehen, bis die Länge wiederhergestellt ist und der Hals-Schaft-Winkel im a.p.-Bild normal bis leicht valgisch ist.');
  else if (mr.T > F.REF.T + 4) tips.push('<b>Zug:</b> zu viel Zug. Der Frakturspalt klafft (Distraktion) und die Fragmente stützen sich nicht mehr ab.');
  if (Math.abs(mr.R - F.REF.R) > 6) tips.push(mr.R > F.REF.R
    ? `<b>Rotation:</b> das Bein steht noch zu weit außenrotiert (Muster: ${fmtR(F.REF.R)}). Kontrolle: im a.p.-Bild ist der Schenkelhals in voller Länge sichtbar, im Knie-a.p. zeigt die Patella nach vorn. ${F.cerclage || F.dofs.includes('P') ? 'Bei dieser Fraktur drehen die kurzen Außenrotatoren das proximale Fragment nach außen – das Bein wird daran angepasst, nicht maximal innenrotiert.' : 'Der Schaft ist durch Schwerkraft und Muskelzug außenrotiert; die Innenrotation bringt ihn unter das Kopf-Hals-Fragment.'}`
    : `<b>Rotation:</b> zu viel Innenrotation – das erzeugt einen Rotationsfehler in die andere Richtung (Muster: ${fmtR(F.REF.R)}).`);
  if (Math.abs(mr.A - F.REF.A) > 4) tips.push('<b>Adduktion:</b> leichte Adduktion des Beins hilft gegen den Varus und macht die Trochanterspitze für den Eintrittsdraht frei.');
  if (Math.abs(mr.L - F.REF.L) > 3) tips.push('<b>Unterstützung von dorsal:</b> sie verhindert, dass der Schaft nach dorsal durchhängt. Kontrolle im axialen Bild: ventrale Kortikalis ohne Stufe.');
  if (F.dofs.includes('P') && Math.abs((mr.P || 0) - F.REF.P) > 3 && !r.zerklage_haelt_reposition) tips.push(`<b>Kugelspieß von ventral:</b> er drückt das proximale Fragment gegen die Flexion durch den M. iliopsoas nach dorsal (Muster: ${F.REF.P} mm). Kontrolle im axialen Bild: Kopf-Hals-Achse in Verlängerung des Schafts, ventrale Kortikalis ohne Stufe.`);
  if (F.dofs.includes('M') && Math.abs((mr.M || 0) - F.REF.M) > 3 && !r.zerklage_haelt_reposition) tips.push(`<b>Kugelspieß von lateral:</b> er korrigiert die Abduktion des proximalen Fragments durch die Mm. glutei medius und minimus, sonst bleibt ein Varus (Muster: ${F.REF.M} mm). Kontrolle im a.p.-Bild: Hals-Schaft-Winkel normal, mediale Kortikalis ohne Stufe.`);
  if (F.cerclage && r.zerklage_am_ende_gespannt && !r.zerklage_fasst_beide_fragmente) tips.push('<b>Zerklage:</b> sie liegt zu weit am Ende der Frakturlinie und fasst nur ein Fragment. Auf Höhe der Frakturmitte anlegen, senkrecht zur Schaftachse.');
  if (F.cerclage && r.zerklage_fixiert_verkuerzung) tips.push('<b>Zerklage:</b> sie wurde gespannt, bevor die Länge wiederhergestellt war, und hält jetzt die Verkürzung fest. Erst Zug einstellen, dann spannen.');
  if (F.cerclage && !r.zerklage_am_ende_gespannt && (Math.abs(r.repo_antekurvation_grad) > 5 || r.repo_ccd_grad < 125)) tips.push('<b>Zerklage:</b> bei dieser instabilen Fraktur kann eine Zerklage auf Höhe der Frakturmitte die mit den Kugelspießen erreichte Reposition halten, während Draht und Nagel eingebracht werden.');
  if (Math.abs(r.eintritt_ml_mm) > 3 || Math.abs(r.eintritt_ap_mm) > 3) tips.push('<b>Eintrittspunkt:</b> im a.p.-Bild an der Spitze oder leicht lateral der Spitze des Trochanter major, in der gebogenen Verlängerung der Markhöhle (5° mediolateraler Winkel des TFNA), im seitlichen Bild mittig und in Linie mit dem Markraum. Deutlich zu lateral stellt den Nagel varisch. <i>(TFNA-OP-Anleitung)</i>');
  if (r.tad_mm == null || r.tad_mm > 25 || r.zone_ap === 'superior' || r.zone_axial !== 'zentral') tips.push('<b>Klinge:</b> im a.p.-Bild zentral bis leicht kaudal, im axialen Bild zentral, 5–10 mm unter dem Kopfrand; Spitze-Apex-Abstand unter 25 mm, darüber steigt das Cut-out-Risiko (Baumgaertner 1995). Korrigiert wird über die Nageltiefe (kranial/kaudal) und die Rotation des Zielbügels (ventral/dorsal). Den Führungsdraht etwa 10 mm vor der Gelenklinie stoppen und die Klingenlänge an der Messlehre ablesen (TFNA-OP-Anleitung).');
  if (r.draht2_perforiert) tips.push('<b>Klingendraht:</b> er ist über den Kopf hinaus gelaufen. Im OP droht die Perforation ins Gelenk und ins Becken: Draht unter Bildkontrolle vorschieben, Länge messen, die Klinge danach wählen. Das Loch im Knorpel bleibt – eine Zementaugmentation ist dann wegen der Gefahr eines Zementaustritts ins Gelenk nicht mehr möglich (Kammerlander 2011).');
  if (!tips.length) tips.push('Ihre Versorgung entspricht weitgehend der Musterlösung.');
  $('resSol').innerHTML = `
    <h3>Musterlösung</h3>
    <p class="note">Die Monitore und der 3D-Femur zeigen jetzt die ideale Reposition mit korrekt liegendem Nagel. Mit „Ihr Ergebnis“ wechseln Sie zurück.</p>
    <table class="cmp"><thead><tr><th></th><th>Sie</th><th>Muster</th></tr></thead><tbody>
      ${rows.map(([k, a, b]) => `<tr><td>${k}</td><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}
    </tbody></table>
    <h4>Was wäre richtig gewesen?</h4>
    <ul class="tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>
    <p class="note">${F.redNote}</p>
    <div class="learn">${MUSCLES}</div>
    <div class="src">Literatur: ${[...F.src, SRC.tfna, SRC.tad, SRC.kam11].join(' · ')}</div>`;
}

// ---------- evaluation view (#auswertung): all records, copy as CSV for Excel ----------
const COLS = () => Object.keys(buildBlank());
function buildBlank() {
  return { id: 0, version: 0, datum: 0, fraktur: 0, einwilligung: 0, naegel_kategorie: 0, naegel_stufe: 0, zeit_gesamt_s: 0, zeit_erste_aktion_s: 0, zeit_erstes_bild_s: 0, zeit_erster_draht_s: 0, zeit_nagel_drin_s: 0, zeit_klinge_drin_s: 0, roentgenbilder: 0, durchleuchtung_s: 0, dosisindex_rel: 0, ideal_ap_genutzt: 0, ideal_axial_genutzt: 0, aktionen_cbogen: 0, aktionen_reposition: 0, aktionen_implantat: 0, eintritt_ml_mm: 0, eintritt_ap_mm: 0, draht1_neu_gesetzt: 0, draht1_kortikalis_perforiert: 0, draht2_neu_gesetzt: 0, draht2_min_abstand_subchondral_mm: 0, draht2_perforiert: 0, nagel_komplett: 0, nagelende_unter_trochanterspitze_mm: 0, klinge_komplett: 0, klingenlaenge_mm: 0, tad_mm: 0, zone_ap: 0, zone_axial: 0, klinge_inferior_mm: 0, klinge_anterior_mm: 0, klinge_abstand_subchondral_mm: 0, klinge_perforiert: 0, repo_ccd_grad: 0, repo_rotation_grad: 0, repo_verkuerzung_mm: 0, repo_medialisierung_mm: 0, repo_durchhang_mm: 0, repo_antekurvation_grad: 0, nageltyp: 0, distal_verriegelt: 0, kugelspiess_ventral_mm: 0, kugelspiess_lateral_mm: 0, zeit_erster_kugelspiess_s: 0, zerklage_herumgefuehrt: 0, zerklage_gespannt: 0, zerklage_am_ende_gespannt: 0, zerklage_hoehe_zur_frakturmitte_mm: 0, zerklage_fasst_beide_fragmente: 0, zerklage_haelt_reposition: 0, zerklage_fixiert_verkuerzung: 0, versuch_komplett: 0, sprache: 0, frueher_benutzt: 0, feedback: 0, vorherige_versuche_dieser_browser: 0, likert_q1: 0, likert_q2: 0, likert_q3: 0, likert_q4: 0, likert_q5: 0, verdacht_wiederholung: 0 };
}
function csv(rows) {
  const cols = COLS();
  const cell = (v) => { if (v == null) return ''; if (typeof v === 'number') return String(v).replace('.', ','); if (typeof v === 'boolean') return v ? '1' : '0'; const s = String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\r\n');
}
async function evaluation() {
  S.phase = 'eval';
  screen('<h2>Auswertung</h2><p>Daten werden geladen …</p>');
  let local = [];
  try { local = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); } catch (e) { /* ignore */ }
  let remote = null;
  const db = await getDb();
  if (db) { try { const q = await db.collection('runs').get(); remote = q.docs.map((d) => d.data()); } catch (e) { remote = null; } }
  const byId = new Map();
  for (const r of [...(remote || []), ...local]) if (r && r.id && !byId.has(r.id)) byId.set(r.id, r);
  const rows = [...byId.values()].sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
  const text = csv(rows);
  screen(`
    <h2>Auswertung</h2>
    <p>${rows.length} Versuche · Datenbank: ${remote ? remote.length + ' Einträge' : 'nicht erreichbar'} · dieser Browser: ${local.length}</p>
    <p class="note">„Kopieren“ legt die Tabelle (Semikolon getrennt, deutsches Dezimalkomma) in die Zwischenablage; in Excel einfügen. Oder Claude bitten, die Datenbank als Excel-Datei auszugeben.</p>
    <textarea readonly id="tCsv" rows="8">${esc(text)}</textarea>
    <div class="go"><button type="button" id="bCopy" class="primary">Kopieren</button><button type="button" id="bClose">Schließen</button></div>`);
  $('bCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); $('bCopy').textContent = 'Kopiert'; } catch (e) { $('tCsv').select(); $('bCopy').textContent = 'Markiert – mit Strg/Cmd+C kopieren'; } });
  $('bClose').addEventListener('click', () => { history.replaceState(null, '', location.pathname); intro(); });
}

// ---------- practice: what you did, then a short tour of all functions ----------
function practiceBanner() {
  const b = document.createElement('div');
  b.id = 'practiceBar';
  b.innerHTML = '<span>Übungsmodus – alle Funktionen frei, nichts wird gespeichert</span><button type="button" id="bTour">Funktionen zeigen</button><button type="button" id="bLast">Mein Studienversuch</button><button type="button" id="bNewRun">Neue Teilnahme</button>';
  document.body.append(b);
  $('bNewRun').addEventListener('click', () => { try { sessionStorage.removeItem('cbs-admin'); } catch (e) { /* ignore */ } try { history.replaceState(null, '', location.pathname + location.search); location.reload(); } catch (e) { /* ignore */ } });
  $('bTour').addEventListener('click', () => tour(0));
  $('bLast').addEventListener('click', () => overview(false));
  if (!lastRecord()) $('bLast').hidden = true;
}
function lastRecord() {
  try { const a = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); return a.length ? a[a.length - 1] : null; } catch (e) { return null; }
}
function overview(thenTour) {
  const r = lastRecord();
  if (!r) { if (thenTour) tour(0); return; }
  screen(`
    <h2>Ihr Studienversuch im Überblick</h2>
    <p class="note">So haben Sie die Studienaufgabe gelöst (${esc(r.fraktur)}, ${esc(r.datum)}). Die Daten bleiben auf diesem Gerät; im Übungsmodus wird nichts mehr gespeichert.</p>
    ${summaryHtml(r)}
    ${r.feedback ? `<h4>Ihr Feedback</h4><p class="note" translate="no">${esc(r.feedback)}</p>` : ''}
    <div class="go"><button type="button" class="primary" id="bOvGo">${thenTour ? 'Weiter: die Übungsfunktionen kennenlernen' : 'Schließen'}</button>${thenTour ? '<button type="button" id="bOvSkip">Gleich frei üben</button>' : ''}</div>`);
  $('bOvGo').addEventListener('click', () => { closeScreen(); if (thenTour) tour(0); });
  if (thenTour) $('bOvSkip').addEventListener('click', closeScreen);
}

const TOUR = [
  { t: 'Willkommen im Übungsmodus', x: 'Jetzt sind alle Funktionen frei. In wenigen Schritten sehen Sie, was neu ist. Jeder Hinweis zeigt auf das zugehörige Bedienelement; mit „Weiter“ geht es zum nächsten.' },
  { el: '#fxSel', t: 'Frakturtyp wählen', x: 'Hier wechseln Sie zwischen 31A1 (einfach pertrochantär), 31A2 (mehrfragmentär), 31A3 (reverse oblique), der subtrochantären Fraktur und dem Studienfall. Ein Wechsel setzt Reposition, Implantat und Bilder zurück.' },
  { el: '#btnSkin', t: 'Haut ausblenden', x: 'Haut sichtbar, transparent oder aus – so sehen Sie Knochen, Drähte und Nagel direkt im OP-Situs. Die Röntgenbilder bleiben gleich.' },
  { el: '#btnFemur', t: 'Femur in 3D', x: 'Öffnet den Femur mit Reposition und Implantat als 3D-Modell (Taste K): ziehen = drehen, Rad = zoomen. Ideal, um zu verstehen, was das Röntgenbild zeigt.' },
  { el: '#hud', t: 'Wo steht der C-Bogen?', x: 'Die Anzeige zeigt jetzt auch das Isozentrum (Höhe, längs) und ob der Strahl a.p. oder seitlich verläuft. Die Farben gehören zu den Bewegungen: Orbital orange, Schwenk grün, Angulation violett – genauso am C-Bogen und an den Reglern.' },
  { el: '#v3d', t: 'C-Bogen mit der Maus', x: 'Orange Schiene am Bogen ziehen = Orbitalrotation, grüner Ring am Boden = Schwenken, violetter Ring am Schlitten = Angulation, Wagen ziehen = verschieben (Shift: quer, Alt: Höhe).' },
  { el: '#rowPresets', tab: 'carm', t: 'Standardeinstellungen', x: 'Ein Klick fährt den C-Bogen in a.p., axial, lateral, auf das Knie oder in die Parkposition – wie auf Zuruf an die OP-Pflege.' },
  { el: '#rowQuick', tab: 'carm', t: 'Schnellwahl A · X · W', x: 'A fährt in das ideale a.p.-Bild, X in die ideale Axiale, W wechselt zwischen beiden (mit Shift: danach sofort röntgen). Damit können Sie sich ganz auf Reposition und Implantat konzentrieren.' },
  { el: '#rowBeam', tab: 'view', t: 'Zentralstrahl und Bildausrichtung', x: 'Der Zentralstrahl zeigt als Linie, wohin der C-Bogen zielt. „Automatisch: kranial oben“ dreht jedes Bild so, dass kranial oben ist; „wie am Gerät“ zeigt es so, wie der Bildverstärker es aufnimmt.' },
  { el: '#mon-ap', t: 'Röntgenbild drehen', x: 'Klicken und ziehen Sie im Bild, um es wie an der C-Bogen-Konsole zu drehen. Im Übungsmodus zeigen Buchstaben (kranial, medial …) die Richtung an und drehen mit; im Studienversuch fehlen sie, wie am echten Gerät. Doppelklick stellt das Bild zurück.' },
  { el: '#pane-red', tab: 'red', t: 'Reposition mit Lösung', x: 'Neben Zug, Rotation, Kugelspießen und Zerklage gibt es jetzt „Anatomisch reponiert (Lösung)“. Probieren Sie aus, welcher Muskelzug welche Fehlstellung macht: Glutei abduzieren, Iliopsoas flektiert, Außenrotatoren drehen das proximale Fragment, Adduktoren ziehen den Schaft nach medial und kranial.' },
  { el: '#btnContrast', tab: 'imp', t: 'Zement mit Kontrastmittel-Test', x: 'Nach dem Einschlagen der Klinge: erst Kontrastmittel über die Klinge geben. Läuft es ins Gelenk (etwa weil der Führungsdraht den Kopf perforiert hat), nicht augmentieren. Sonst Zement, empfohlen 3 ml, höchstens 6 ml, mindestens 6 mm Abstand zur Gelenkfläche. Ein Austritt ins Gelenk wird angezeigt und im Röntgenbild sichtbar.' },
  { el: '#pane-imp', tab: 'imp', t: 'Nagel und Musterlösung', x: 'Hier wählen Sie kurzen oder langen Nagel, Klingenlänge (70–130 mm), die distale Verriegelung und „Musterlösung einsetzen“, die Reposition und Implantat ideal setzt.' },
  { el: '#checks', t: 'Bildkontrolle', x: 'Rechts bewertet der Simulator laufend Bildeinstellung, Reposition, Eintrittspunkt, TAD, Klingenlage und Zement – grün, gelb, rot.' },
  { el: '#tabs', tab: 'learn', t: 'Lernen', x: 'Im Reiter „Lernen“ stehen zu jeder Fraktur Verlauf, Muskelzüge, Reposition und Implantat mit Literatur.' },
  { t: 'Viel Spaß beim Üben', x: 'Die Einführung können Sie oben mit „Funktionen zeigen“ jederzeit wieder öffnen, Ihren Studienversuch mit „Mein Studienversuch“.' },
];
// short introduction before the study attempt (the time starts afterwards)
const STUDY_TOUR = [
  { t: 'Kurze Einführung', x: 'In sechs Schritten die wichtigsten Bedienelemente. Die Zeit für den Versuch startet erst danach.' },
  { el: '#btnShot', t: 'Röntgen', x: 'Einzelbild mit der Leertaste oder diesem Knopf. Durchleuchten: Taste F gedrückt halten. Bilder und Durchleuchtungszeit werden gezählt.' },
  { el: '#v3d', t: 'C-Bogen mit der Maus', x: 'Orange Schiene am Bogen ziehen = Orbital, grüner Ring am Boden = Schwenk, violetter Ring am Schlitten = Angulation, Wagen ziehen = verschieben (Shift: quer, Alt: Höhe). Oben rechts wechseln Sie den Blickwinkel auf den OP-Saal.' },
  { el: '#pane-carm', tab: 'carm', t: 'Oder mit den Schiebereglern', x: 'Alle Bewegungen gehen auch hier, in denselben Farben. Tastatur: ←/→ Orbital, ↑/↓ längs, Q/E Schwenk, Bild↑/Bild↓ Höhe.' },
  { el: '#monitors', t: 'Röntgenbild drehen', x: 'Im Bild klicken und ziehen dreht es wie an der Konsole, Doppelklick stellt es zurück. Die Bilder erscheinen je nach Strahlrichtung auf Monitor 1 (a.p.) oder Monitor 2 (axial).' },
  { el: '#tabs', tab: 'red', t: 'Reposition und Nagel', x: 'Reiter „Reposition“: Zug, Rotation, Kugelspieße und Zerklage. Reiter „Nagel“: Eintrittspunkt, Drähte, Nagel und Klinge in nummerierten Schritten. Ist ein Schritt gesperrt, steht dort, was vorher nötig ist.' },
  { el: '#bEnd', t: 'Abgeben', x: 'Wenn Sie fertig sind: „Versuch beenden“. Danach folgen kurze Fragen, dann Ihr Ergebnis und die Musterlösung.' },
];
let tourBox = null, tourPop = null, tourI = 0, curTour = TOUR, onTourEnd = null;
function tourEnd() { if (tourBox) tourBox.remove(); if (tourPop) tourPop.remove(); tourBox = tourPop = null; window.removeEventListener('resize', tourPlace); const f = onTourEnd; onTourEnd = null; if (f) f(); }
function tourPlace() {
  const st = curTour[tourI]; if (!tourPop) return;
  const el = st.el && document.querySelector(st.el);
  const r = el && el.getClientRects().length ? el.getBoundingClientRect() : null;
  const W = innerWidth, H = innerHeight, pw = Math.min(360, W - 24);
  tourPop.style.width = pw + 'px';
  if (!r || r.width === 0) { tourBox.hidden = false; tourBox.classList.add('none'); Object.assign(tourBox.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px' }); tourPop.style.left = (W - pw) / 2 + 'px'; tourPop.style.top = Math.max(12, H / 2 - tourPop.offsetHeight / 2) + 'px'; return; }
  tourBox.hidden = false; tourBox.classList.remove('none');
  Object.assign(tourBox.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
  const ph = tourPop.offsetHeight;
  let top = r.bottom + 10 + ph < H ? r.bottom + 10 : r.top - 10 - ph >= 0 ? r.top - 10 - ph : Math.max(12, H - ph - 12);
  let left = Math.min(Math.max(12, r.left), W - pw - 12);
  tourPop.style.left = left + 'px'; tourPop.style.top = top + 'px';
}
function tour(i, list, onEnd) {
  if (list) { curTour = list; onTourEnd = onEnd || null; } else if (i === 0 && !tourBox) { curTour = TOUR; onTourEnd = null; }
  const TOUR_ = curTour;
  tourI = Math.max(0, Math.min(TOUR_.length - 1, i));
  if (!tourBox) {
    tourBox = document.createElement('div'); tourBox.id = 'tourBox';
    tourPop = document.createElement('div'); tourPop.id = 'tourPop';
    document.body.append(tourBox, tourPop);
    window.addEventListener('resize', tourPlace);
  }
  const st = TOUR_[tourI];
  if (st.tab) { const b = document.querySelector(`#tabs [data-tab="${st.tab}"]`); if (b) b.click(); }
  const el = st.el && document.querySelector(st.el);
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  const last = tourI === TOUR_.length - 1;
  tourPop.innerHTML = `<div class="tstep">${tourI + 1} / ${TOUR_.length}</div><h4>${st.t}</h4><p>${st.x}</p>
    <div class="go">${tourI > 0 ? '<button type="button" id="tBack">Zurück</button>' : ''}<button type="button" class="primary" id="tNext">${last ? (TOUR_ === STUDY_TOUR ? 'Los geht’s – Zeit startet' : 'Los geht’s') : 'Weiter'}</button>${!last ? '<button type="button" id="tSkip">Überspringen</button>' : ''}</div>`;
  $('tNext').addEventListener('click', () => (last ? tourEnd() : tour(tourI + 1)));
  if ($('tBack')) $('tBack').addEventListener('click', () => tour(tourI - 1));
  if ($('tSkip')) $('tSkip').addEventListener('click', tourEnd);
  requestAnimationFrame(tourPlace);
}
function practiceStart() {
  practiceBanner();
  const go = () => { if (!app.ready) return setTimeout(go, 300); if (lastRecord()) overview(true); else tour(0); };
  go();
}

// ---------- boot ----------
function route() { if (location.hash === '#auswertung') evaluation(); else if (S.phase === 'eval') intro(); }
if (PRACTICE) practiceStart();
else {
  window.addEventListener('hashchange', route);
  if (location.hash === '#auswertung') evaluation(); else intro();
}
if (ENDPOINT) flushPending();
