// "Fall aus Bildern" tab: upload a few images of a fracture (X-ray a.p. with
// planning ball, Lauenstein, CT slices with a measurement, photos of a 3D
// reconstruction), measure on them (calibration by a known distance or the
// ball, distances, angles), optionally let Claude estimate the parameters,
// adjust them, and load the resulting parametric fracture model (customfx.js)
// into the operation. Images stay in the browser unless Claude is asked to
// read them.
import { fracture } from './fractures.js';
import { CUSTOM_FIELDS, CUSTOM_DEFAULT, CUSTOM_EXAMPLE, sanitize, familyOf, FAMILY_TXT, ltPossible, registerCustom } from './customfx.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined) e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};

const KINDS = [
  ['xap', 'Röntgen a.p. / Beckenübersicht'],
  ['xlat', 'Röntgen axial / Lauenstein'],
  ['ctcor', 'CT koronar'],
  ['ctax', 'CT axial'],
  ['ctsag', 'CT sagittal'],
  ['3d', 'Foto der 3D-Rekonstruktion'],
];
const guessKind = (name) => {
  const n = name.toLowerCase();
  if (/lauen|axial.*r[öo]|lat/.test(n)) return 'xlat';
  if (/kor|cor/.test(n)) return 'ctcor';
  if (/sag/.test(n)) return 'ctsag';
  if (/ax/.test(n)) return 'ctax';
  if (/3d|vr|rekon/.test(n)) return '3d';
  return 'xap';
};

// ---------------- measurement on one image ----------------
// tools: calibrate by a line of known length or a circle (planning ball),
// distance, angle between two lines; results can be taken over into a field
function openMeasure(img, onApply) {
  const W = Math.min(window.innerWidth - 40, 1400), H = Math.min(window.innerHeight - 40, 950);
  const ov = h('div', { style: 'position:fixed; inset:0; z-index:9999; background:rgba(5,7,10,.88); display:flex; align-items:center; justify-content:center;' });
  const box = h('div', { style: `width:${W}px; height:${H}px; background:var(--panel2,#1b2129); border:1px solid var(--line,#333); border-radius:10px; display:flex; overflow:hidden;` });
  const cv = h('canvas', { style: 'flex:1; min-width:0; cursor:crosshair; background:#000;' });
  const side = h('div', { style: 'width:300px; padding:10px; overflow:auto; display:flex; flex-direction:column; gap:8px; font-size:12.5px;' });
  ov.append(box); box.append(cv, side);
  document.body.append(ov);

  const st = img.measure || (img.measure = { mmPerPx: null, calib: null, items: [] });
  let tool = 'line', pts = [];
  const hint = h('div', { class: 'note' });
  const scaleTxt = h('div', {});
  const list = h('div', { style: 'display:flex; flex-direction:column; gap:6px;' });
  const toolBtns = {};
  const TOOLS = [
    ['calLine', 'Kalibrieren: Strecke', 'Zwei Punkte an den Enden einer bekannten Strecke (z. B. eingeblendete Messung) klicken, dann die Länge in mm eingeben.'],
    ['calBall', 'Kalibrieren: Kugel', 'Drei Punkte auf dem Rand der Planungskugel klicken (Durchmesser wird abgefragt, Standard 25 mm).'],
    ['line', 'Strecke messen', 'Zwei Punkte klicken.'],
    ['angle', 'Winkel (2 Linien)', 'Vier Punkte: zwei für die erste Achse, zwei für die zweite (z. B. Schenkelhals- und Schaftachse).'],
  ];
  const toolRow = h('div', { style: 'display:flex; flex-wrap:wrap; gap:4px;' });
  for (const [k, label, tip] of TOOLS) {
    toolBtns[k] = h('button', { type: 'button', title: tip, onclick: () => { tool = k; pts = []; upd(); } }, label);
    toolRow.append(toolBtns[k]);
  }
  side.append(h('b', {}, img.name), h('div', { class: 'note' }, KINDS.find((x) => x[0] === img.kind)?.[1] || ''), toolRow, hint, scaleTxt, list,
    h('button', { type: 'button', class: 'primary', onclick: () => { ov.remove(); window.removeEventListener('resize', fit); } }, 'Fertig'));

  const im = new Image();
  im.src = img.url;
  let sc = 1, ox = 0, oy = 0;
  const fit = () => {
    cv.width = cv.clientWidth * devicePixelRatio; cv.height = cv.clientHeight * devicePixelRatio;
    sc = Math.min(cv.width / im.naturalWidth, cv.height / im.naturalHeight);
    ox = (cv.width - im.naturalWidth * sc) / 2; oy = (cv.height - im.naturalHeight * sc) / 2;
    draw();
  };
  im.onload = fit;
  window.addEventListener('resize', fit);
  const toImg = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) * devicePixelRatio - ox) / sc, ((e.clientY - r.top) * devicePixelRatio - oy) / sc]; };
  const P = (p) => [ox + p[0] * sc, oy + p[1] * sc];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function circle3(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-6) return null;
    const s = (p) => p[0] * p[0] + p[1] * p[1];
    const ux = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
    const uy = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
    return { c: [ux, uy], r: dist([ux, uy], a) };
  }
  const angleOf = (a, b, c, d) => {
    const u = [b[0] - a[0], b[1] - a[1]], v = [d[0] - c[0], d[1] - c[1]];
    let t = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) * 180 / Math.PI;
    return t;
  };

  function draw() {
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    if (im.naturalWidth) g.drawImage(im, ox, oy, im.naturalWidth * sc, im.naturalHeight * sc);
    g.lineWidth = 2 * devicePixelRatio; g.font = `${13 * devicePixelRatio}px system-ui`;
    const line = (a, b, col) => { g.strokeStyle = col; g.beginPath(); g.moveTo(...P(a)); g.lineTo(...P(b)); g.stroke(); };
    const dot = (p, col) => { g.fillStyle = col; g.beginPath(); g.arc(...P(p), 3.5 * devicePixelRatio, 0, 7); g.fill(); };
    const label = (p, t, col) => { g.fillStyle = 'rgba(0,0,0,.6)'; const w = g.measureText(t).width; const q = P(p); g.fillRect(q[0] + 6, q[1] - 16 * devicePixelRatio, w + 8, 19 * devicePixelRatio); g.fillStyle = col; g.fillText(t, q[0] + 10, q[1] - 2 * devicePixelRatio); };
    if (st.calib) {
      const c = st.calib;
      if (c.kind === 'line') { line(c.pts[0], c.pts[1], '#5fd38d'); label(c.pts[1], `${c.mm} mm (Referenz)`, '#5fd38d'); }
      else { g.strokeStyle = '#5fd38d'; g.beginPath(); g.arc(...P(c.c), c.r * sc, 0, 7); g.stroke(); label([c.c[0] + c.r, c.c[1]], `Ø ${c.mm} mm (Referenz)`, '#5fd38d'); }
    }
    for (const it of st.items) {
      line(it.pts[0], it.pts[1], '#ffd166');
      if (it.kind === 'angle') line(it.pts[2], it.pts[3], '#ffd166');
      label(it.pts[it.pts.length - 1], it.text(), '#ffd166');
    }
    for (const p of pts) dot(p, '#ff6b6b');
  }
  const fmtLen = (px) => (st.mmPerPx ? `${(px * st.mmPerPx).toFixed(1)} mm` : `${px.toFixed(0)} px (nicht kalibriert)`);
  function upd() {
    for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle('act', k === tool);
    hint.textContent = TOOLS.find((t) => t[0] === tool)[2];
    scaleTxt.textContent = st.mmPerPx ? `Maßstab: ${st.mmPerPx.toFixed(3)} mm/Pixel` : 'Noch nicht kalibriert – Strecken in Pixeln.';
    list.replaceChildren();
    st.items.forEach((it, i) => {
      const val = it.value();
      const sel = h('select', { style: 'font-size:12px; padding:2px 4px;' }, h('option', { value: '' }, 'übernehmen als …'));
      for (const f of CUSTOM_FIELDS) if ((f.unit === '°') === (it.kind === 'angle')) sel.append(h('option', { value: f.k }, f.label));
      sel.addEventListener('change', () => { if (sel.value && val != null) { onApply(sel.value, val); sel.value = ''; } });
      list.append(h('div', { style: 'display:flex; flex-direction:column; gap:3px; border-top:1px solid var(--line,#333); padding-top:5px;' },
        h('div', { style: 'display:flex; justify-content:space-between; gap:6px;' }, h('span', {}, `${i + 1}. ${it.text()}`),
          h('button', { type: 'button', style: 'padding:1px 6px;', onclick: () => { st.items.splice(i, 1); upd(); } }, '×')),
        (it.kind === 'angle' || st.mmPerPx) ? sel : null));
    });
    draw();
  }
  cv.addEventListener('click', (e) => {
    pts.push(toImg(e));
    if (tool === 'calLine' && pts.length === 2) {
      const mm = parseFloat((prompt('Länge dieser Strecke in mm?', '') || '').replace(',', '.'));
      if (mm > 0) { st.calib = { kind: 'line', pts: pts.slice(), mm }; st.mmPerPx = mm / dist(pts[0], pts[1]); }
      pts = []; tool = 'line';
    } else if (tool === 'calBall' && pts.length === 3) {
      const c = circle3(...pts);
      const mm = c ? parseFloat((prompt('Durchmesser der Kugel in mm?', '25') || '').replace(',', '.')) : 0;
      if (c && mm > 0) { st.calib = { kind: 'ball', c: c.c, r: c.r, mm }; st.mmPerPx = mm / (2 * c.r); }
      pts = []; tool = 'line';
    } else if (tool === 'line' && pts.length === 2) {
      const p = pts.slice();
      st.items.push({ kind: 'line', pts: p, value: () => (st.mmPerPx ? +(dist(p[0], p[1]) * st.mmPerPx).toFixed(1) : null), text: () => fmtLen(dist(p[0], p[1])) });
      pts = [];
    } else if (tool === 'angle' && pts.length === 4) {
      const p = pts.slice(), a = angleOf(...p);
      st.items.push({ kind: 'angle', pts: p, value: () => +a.toFixed(1), text: () => `${a.toFixed(1)}° (Ergänzung ${(180 - a).toFixed(1)}°)` });
      pts = [];
    }
    upd();
  });
  upd();
}

// downscale for sending (long side ≤ 1568 px, JPEG)
async function toBlob(img) {
  const im = new Image();
  im.src = img.url;
  await im.decode();
  const s = Math.min(1, 1568 / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}

function prompt4Claude(imgs) {
  const fields = CUSTOM_FIELDS.map((f) => `  "${f.k}": Zahl in ${f.unit} (${f.min} bis ${f.max}) – ${f.label}`).join(',\n');
  const list = imgs.map((m, i) => {
    const cal = m.measure?.mmPerPx ? `; im Bild kalibriert: ${m.measure.mmPerPx.toFixed(3)} mm/Pixel` : '';
    const ms = (m.measure?.items || []).map((it) => it.text()).join(', ');
    return `Bild ${i + 1}: ${KINDS.find((k) => k[0] === m.kind)?.[1]}${m.note ? ` – Hinweis: ${m.note}` : ''}${cal}${ms ? `; Messungen des Nutzers: ${ms}` : ''}`;
  }).join('\n');
  return `Du bist erfahrene*r Unfallchirurg*in und befundest Bilder einer proximalen Femurfraktur für einen OP-Simulator (Marknagelung). Schätze daraus die Parameter eines vereinfachten, parametrischen Frakturmodells.

Bilder (in dieser Reihenfolge angehängt):
${list}

Modell:
- Standard-Femur, immer LINKS. Ist die Fraktur rechts, übertrage sie spiegelbildlich (medial/lateral bleiben medial/lateral).
- Höhen in mm distal des Hüftkopfzentrums entlang der Femurachse. Orientierung am Modell: Spitze Trochanter major ≈ 0–5, Unterrand Schenkelhals medial ≈ 35–45, Trochanter minor ≈ 60–65, Vastusleiste lateral ≈ 80–85, subtrochantäre Zone bis ≈ 115.
- Eine Hauptfrakturlinie, beschrieben durch ihren lateralen und medialen Kortikalis-Austritt am proximalen Fragment (zLat, zMed). zLat > zMed = reverse oblique; zLat < zMed = pertrochantär; beide ≥ 80 = subtrochantär. Ein langer lateraler Spieß am proximalen Fragment heißt: zLat weit distal.
- Optional ein separates Trochanter-minor-Fragment ("lt": true), nur möglich wenn zMed ≤ 58.
- Dislokation in der Ausgangslage (Patient liegend, vor Zug): Verkürzung, Versatz des Schafts (medial positiv), dorsales Durchhängen, Abduktion (≈ Varus) und Flexion des proximalen Fragments gegenüber der anatomischen Stellung, Außenrotation des proximalen Fragments und des Beins.
- Maßstab: eingeblendete Messlinien mit mm-Wert, die Planungskugel (Standard 25 mm) oder die Kalibrierung oben; sonst Hüftkopfdurchmesser ≈ 47 mm.
- Was du nicht sicher erkennst, schätze klinisch typisch für den Frakturtyp und nenne es unter "unsicher".

Antworte ausschließlich mit JSON in genau dieser Form:
{
  "label": kurzer Fallname (max. 40 Zeichen),
  "ao": AO/OTA-Klassifikation, z. B. "31A3.3",
  "seite": "links" oder "rechts",
  "lt": true oder false,
${fields},
  "befund": Befund in 2–4 Sätzen auf Deutsch,
  "begruendung": wie die wichtigsten Werte abgeleitet wurden (Deutsch, knapp),
  "unsicher": [Liste der unsicheren Punkte, Deutsch]
}`;
}

export function initImageCase(pane, app) {
  const imgs = [];
  let params = { ...CUSTOM_DEFAULT };

  // ---------- images ----------
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: '', style: 'display:none' });
  const drop = h('div', { style: 'border:2px dashed var(--line); border-radius:10px; padding:16px; text-align:center; color:var(--dim); cursor:pointer;' },
    'Bilder der Fraktur hier hineinziehen', h('br'), h('small', {}, 'Röntgen a.p. (mit Planungskugel), Lauenstein, CT-Schnitte mit Messung, Fotos der 3D-Rekonstruktion – oder klicken'));
  const gallery = h('div', { style: 'display:grid; grid-template-columns:repeat(auto-fill, minmax(170px, 1fr)); gap:8px; margin-top:8px;' });
  const addFiles = (files) => {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      imgs.push({ name: f.name, url: URL.createObjectURL(f), kind: guessKind(f.name), note: '', file: f });
    }
    renderGallery();
  };
  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.style.borderColor = 'var(--accent)'; });
  drop.addEventListener('dragleave', () => { drop.style.borderColor = ''; });
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.style.borderColor = ''; addFiles(e.dataTransfer.files); });

  function renderGallery() {
    gallery.replaceChildren();
    imgs.forEach((m, i) => {
      const kind = h('select', { style: 'font-size:12px; padding:3px 4px;' });
      for (const [k, l] of KINDS) kind.append(h('option', { value: k }, l));
      kind.value = m.kind;
      kind.addEventListener('change', () => { m.kind = kind.value; });
      const note = h('input', { type: 'text', placeholder: 'Hinweis, z. B. „12,9 mm = Markraum“', style: 'font-size:12px; padding:3px 5px; background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:5px;' });
      note.value = m.note;
      note.addEventListener('input', () => { m.note = note.value; });
      const cal = m.measure?.mmPerPx ? ` · kalibriert` : '';
      gallery.append(h('div', { style: 'display:flex; flex-direction:column; gap:4px; border:1px solid var(--line); border-radius:8px; padding:6px;' },
        h('img', { src: m.url, alt: m.name, style: 'width:100%; height:110px; object-fit:contain; background:#000; border-radius:5px; cursor:zoom-in;', onclick: () => openMeasure(m, applyField) }),
        kind, note,
        h('div', { style: 'display:flex; gap:4px;' },
          h('button', { type: 'button', style: 'flex:1; padding:3px 6px; font-size:12px;', onclick: () => openMeasure(m, applyField) }, 'Messen' + cal),
          h('button', { type: 'button', style: 'padding:3px 8px; font-size:12px;', title: 'Bild entfernen', onclick: () => { URL.revokeObjectURL(m.url); imgs.splice(i, 1); renderGallery(); } }, '×'))));
    });
    updClaude();
  }

  // ---------- Claude ----------
  const anonChk = h('input', { type: 'checkbox' });
  const anonRow = h('label', { style: 'display:flex; gap:6px; align-items:flex-start; font-size:12px; color:var(--warn);' }, anonChk,
    h('span', {}, 'Die Bilder sind anonymisiert (kein Name, keine Patienten-ID, kein Geburtsdatum im Bild). Zur Auswertung werden sie an Claude gesendet; sonst bleiben sie im Browser.'));
  const askBtn = h('button', { type: 'button', class: 'primary', disabled: '' }, 'Von Claude auswerten lassen');
  const askState = h('div', { class: 'note' });
  const finding = h('div', { style: 'font-size:12.5px; line-height:1.4; display:flex; flex-direction:column; gap:4px;' });
  let sample = null;
  const claudeBox = h('div', { style: 'display:flex; flex-direction:column; gap:6px; margin-top:8px;' }, anonRow, askBtn, askState, finding);
  function updClaude() {
    askBtn.disabled = !sample || !imgs.length || !anonChk.checked;
    if (!sample) askState.textContent = 'Auswertung durch Claude ist nur in der veröffentlichten Version auf claude.ai verfügbar – die Werte lassen sich unten auch von Hand setzen.';
    else if (!imgs.length) askState.textContent = 'Erst Bilder hinzufügen.';
    else if (!anonChk.checked) askState.textContent = 'Bitte die Anonymisierung bestätigen.';
    else askState.textContent = '';
  }
  anonChk.addEventListener('change', updClaude);
  (async () => {
    try {
      const s = window.claude && (await window.claude.use('sample'));
      if (s) { const lim = await s.limits?.(); if (!lim || lim.images) sample = s; }
    } catch (e) { sample = null; }
    updClaude();
  })();
  askBtn.addEventListener('click', async () => {
    askBtn.disabled = true;
    askState.textContent = 'Claude wertet die Bilder aus … (dauert meist 20–60 s)';
    finding.replaceChildren();
    try {
      const blobs = [];
      for (const m of imgs) blobs.push(await toBlob(m));
      const out = await sample.json(prompt4Claude(imgs), { images: blobs, modelTier: 'complex', cache: false });
      if (!out || typeof out !== 'object') throw new Error('keine verwertbare Antwort');
      params = sanitize({ ...params, ...out });
      renderParams();
      askState.textContent = 'Vorschlag von Claude übernommen – bitte prüfen und bei Bedarf anpassen.';
      const row = (k, v) => { if (v) finding.append(h('div', {}, h('b', {}, k + ': '), String(v))); };
      row('Klassifikation', [out.ao, out.seite].filter(Boolean).join(', '));
      row('Befund', out.befund);
      row('Herleitung', out.begruendung);
      if (Array.isArray(out.unsicher) && out.unsicher.length) {
        const ul = h('ul', { style: 'margin:2px 0 0 18px; padding:0;' });
        for (const u of out.unsicher) ul.append(h('li', {}, String(u)));
        finding.append(h('b', {}, 'Unsicher:'), ul);
      }
      if (out.befund) params.note = String(out.befund).slice(0, 800);
    } catch (e) {
      const code = e && e.code;
      askState.textContent = code === 'not_granted' ? 'Claude-Auswertung wurde nicht erlaubt.' : code === 'rate_limited' ? 'Gerade zu viele Anfragen – bitte später erneut versuchen.' : 'Auswertung fehlgeschlagen: ' + ((e && e.message) || e);
    } finally { updClaude(); askBtn.disabled = !sample || !imgs.length || !anonChk.checked; }
  });

  // ---------- parameters ----------
  const paramBox = h('div', {});
  const famTxt = h('div', { class: 'note' });
  const ctl = {};
  function applyField(k, v) { params[k] = v; params = sanitize(params); renderParams(); }
  function renderParams() {
    paramBox.replaceChildren();
    const grid = h('div', { class: 'grid' });
    const name = h('input', { type: 'text', value: params.label, maxlength: '40', style: 'width:100%; padding:4px 6px; background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:5px;' });
    name.addEventListener('input', () => { params.label = name.value || 'Eigener Fall'; });
    const ao = h('input', { type: 'text', value: params.ao, maxlength: '20', placeholder: 'z. B. 31A3.3', style: 'width:100%; padding:4px 6px; background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:5px;' });
    ao.addEventListener('input', () => { params.ao = ao.value; });
    grid.append(h('div', { class: 'ctl' }, h('label', {}, 'Fallname'), h('span', {}), name), h('div', { class: 'ctl' }, h('label', {}, 'AO/OTA'), h('span', {}), ao));
    let group = '';
    for (const f of CUSTOM_FIELDS) {
      if (f.group !== group) { group = f.group; grid.append(h('h4', { class: 'sub' }, group)); }
      const out = h('output', {}, `${params[f.k]} ${f.unit}`);
      const inp = h('input', { type: 'range', min: f.min, max: f.max, step: f.step, value: params[f.k] });
      inp.addEventListener('input', () => { params[f.k] = parseFloat(inp.value); out.textContent = `${params[f.k]} ${f.unit}`; updFam(); });
      ctl[f.k] = inp;
      grid.append(h('div', { class: 'ctl' }, h('label', {}, f.label), out, inp));
      if (f.k === 'zMed') {
        const ltChk = h('input', { type: 'checkbox' });
        ltChk.checked = params.lt;
        ltChk.addEventListener('change', () => { params.lt = ltChk.checked; updFam(); });
        grid.append(h('label', { style: 'display:flex; gap:6px; align-items:center; font-size:12px; color:var(--dim);' }, ltChk, 'Trochanter minor als eigenes Fragment'));
      }
    }
    paramBox.append(grid, famTxt);
    updFam();
  }
  function updFam() {
    const p = sanitize(params), fam = familyOf(p);
    let t = `Modelltyp: ${FAMILY_TXT[fam]}.`;
    if (p.lt && !ltPossible(p)) t += ' Trochanter-minor-Fragment nur möglich, wenn die Frakturlinie medial oberhalb davon (≤ 58 mm) verläuft – wird ignoriert.';
    if (fam === 'pertroch') t += ' Das Kopf-Hals-Fragment folgt hier dem Bein (Außenrotation des proximalen Fragments ergibt sich aus der Beinstellung).';
    else t += ' Das proximale Fragment wird von den Muskeln gehalten: Reposition mit Kugelspießen' + (fam === 'subtroch' ? ' und Zerklage.' : '.');
    famTxt.textContent = t;
  }

  const loadBtn = h('button', { type: 'button', class: 'primary' }, 'Modell erzeugen und in den OP laden');
  const exBtn = h('button', { type: 'button' }, 'Beispielfall (Bilder vom 07.12.) laden');
  const loadState = h('div', { class: 'note' });
  exBtn.addEventListener('click', () => { params = { ...CUSTOM_EXAMPLE }; renderParams(); finding.replaceChildren(h('div', {}, h('b', {}, 'Befund: '), CUSTOM_EXAMPLE.note)); });
  loadBtn.addEventListener('click', async () => {
    loadState.textContent = 'Frakturmodell wird berechnet …';
    await new Promise((r) => setTimeout(r, 30));
    const id = registerCustom(params, { fit: true });
    await app.setFracture(id);
    const fit = fracture(id).fit;
    loadState.textContent = app.fx !== id ? 'Konnte nicht geladen werden (läuft gerade ein anderer Wechsel?).'
      : 'Geladen – im Tab „Reposition“ geht es weiter (Ausgangslage = Ihr Fall).' + (fit ? ' ' + fit.text : '');
  });

  pane.append(
    h('h4', { class: 'sub' }, 'Fall aus Bildern (parametrisch)'),
    h('p', { class: 'note' }, 'Aus wenigen Bildern wird ein vereinfachtes Frakturmodell abgeleitet: Verlauf der Frakturlinie und Fehlstellung folgen Ihrem Fall, der Knochen bleibt das Standard-Femur. So lässt sich abschätzen, wie sich die Fraktur bei Zug, Rotation und Reposition verhält.'),
    drop, fileInput, gallery, claudeBox,
    h('h4', { class: 'sub', style: 'margin-top:12px;' }, 'Parameter'),
    paramBox,
    h('div', { style: 'display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;' }, loadBtn, exBtn),
    loadState,
  );
  renderParams();
  updClaude();
}
