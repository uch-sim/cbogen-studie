// CT-Import tab: drag a folder of DICOM files in, read it into a Hounsfield
// volume entirely in the browser (nothing is uploaded anywhere), check the
// headers for identifying patient data, and mesh the bone out of it for a
// first look. This is step 1 of the real-CT pipeline: it only displays the
// extracted bone in its own small viewer; it is not yet wired into the
// fracture/reduction/nail simulation (js/pose.js, js/fractures.js) — that is
// the next step, once this pipeline is confirmed against real data.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { readFiles, buildVolume, boneField, volumeBoxLocal, localToPatient, PHI_TAGS } from './dicomvol.js';
import { polygonize } from './mesher.js';
import { boneMat } from './scene.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined) e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};

// recursively collect File objects from a drag-and-drop DataTransferItemList
async function filesFromDrop(items) {
  const out = [];
  const walk = (entry) => new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((file) => { out.push(file); resolve(); }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readBatch = () => reader.readEntries(async (entries) => {
        if (!entries.length) { resolve(); return; }
        await Promise.all(entries.map(walk));
        readBatch(); // readEntries only returns a batch at a time
      }, () => resolve());
      readBatch();
    } else resolve();
  });
  const entries = [...items].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) await Promise.all(entries.map(walk));
  return out;
}

export function initCTImport(pane) {
  const status = h('div', { class: 'note' }, 'Noch kein CT geladen.');
  const drop = h('div', {
    class: 'ct-drop',
    style: 'border:2px dashed var(--line); border-radius: 10px; padding: 22px; text-align:center; color:var(--dim); cursor:pointer;',
  }, 'CT-Ordner (DICOM-Dateien) hier hineinziehen', h('br'), h('small', {}, 'oder klicken, um einen Ordner zu wählen'));
  const fileInput = h('input', { type: 'file', multiple: '', webkitdirectory: '', style: 'display:none' });
  const phiBox = h('div', { class: 'ck bad', hidden: '' });
  const confirmRow = h('label', { hidden: '', style: 'display:flex; gap:6px; align-items:flex-start; font-size:12px; color:var(--warn);' });
  const confirmChk = h('input', { type: 'checkbox' });
  confirmRow.append(confirmChk, h('span', {}, 'Ich bestätige: diese Daten sind anonymisiert bzw. ich bin zur Verarbeitung berechtigt.'));
  const seriesSel = h('select', { hidden: '' });
  const buildBtn = h('button', { type: 'button', disabled: '' }, 'Volumen berechnen');
  const viewWrap = h('div', { style: 'position:relative; height:260px; margin-top:8px; border:1px solid var(--line); border-radius:8px; overflow:hidden; background:#0c0f13;', hidden: '' });
  const meshNote = h('div', { class: 'note' });

  pane.append(
    h('h4', { class: 'sub' }, 'CT-Import (Entwicklung)'),
    h('p', { class: 'note' }, 'Liest eine CT-Serie lokal im Browser ein (nichts wird hochgeladen), extrahiert den Knochen und zeigt ihn zur Kontrolle. Noch nicht mit Fraktur/Reposition/Nagel verbunden.'),
    drop, fileInput, status, phiBox, confirmRow, seriesSel, buildBtn, viewWrap, meshNote,
  );

  let scene, camera, renderer, controls, raf = null;
  function ensureViewer() {
    if (renderer) return;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1, 1, 5000);
    scene.add(new THREE.HemisphereLight(0xf4f6ff, 0x3a3128, 1.1));
    const dl = new THREE.DirectionalLight(0xffffff, 1.4); dl.position.set(200, 400, 300); scene.add(dl);
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    viewWrap.append(renderer.domElement);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.12;
    const resize = () => {
      const w = viewWrap.clientWidth || 1, hh = viewWrap.clientHeight || 1;
      renderer.setSize(w, hh); camera.aspect = w / hh; camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(viewWrap);
    resize();
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
    loop();
  }

  let state = { groups: null, picked: null };

  function setStatus(text, cls) { status.textContent = text; status.className = 'note' + (cls ? ' ' + cls : ''); }

  async function handleFiles(fileList) {
    seriesSel.hidden = true; buildBtn.disabled = true; phiBox.hidden = true; confirmRow.hidden = true; confirmChk.checked = false;
    setStatus(`Lese ${fileList.length} Datei(en) …`);
    const read = [];
    for (const f of fileList) {
      try { const buf = await f.arrayBuffer(); read.push({ name: f.name, bytes: new Uint8Array(buf) }); }
      catch (e) { /* unreadable, skip */ }
    }
    let res;
    try { res = readFiles(read); }
    catch (e) { setStatus('Fehler beim Lesen: ' + (e.message || e), 'bad'); return; }
    if (!res.series.length) {
      setStatus('Keine CT-Bildserie gefunden.' + (res.skipped.length ? ' (' + res.skipped[0] + (res.skipped.length > 1 ? ` + ${res.skipped.length - 1} weitere` : '') + ')' : ''), 'bad');
      return;
    }
    state.groups = res.series;
    seriesSel.replaceChildren(...res.series.map((s, i) => h('option', { value: i }, `Serie ${i + 1} · ${s.slices.length} Schicht(en)`)));
    seriesSel.hidden = res.series.length <= 1;
    setStatus(`${res.series.length} Serie(n) gefunden, ${res.skipped.length} Datei(en) übersprungen.`);
    pickSeries(0);
  }

  function pickSeries(idx) {
    state.picked = state.groups[idx];
    const phi = [];
    const seen = new Set();
    for (const s of state.picked.slices) for (const p of s.phi) { const k = p.tag + ':' + p.value; if (!seen.has(k)) { seen.add(k); phi.push(p); } }
    if (phi.length) {
      phiBox.hidden = false;
      phiBox.replaceChildren(
        h('span', { class: 'd' }),
        h('span', {}, 'Mögliche Patientendaten im Header gefunden: ' + phi.map((p) => `${p.label} = "${p.value}"`).join(', ')),
      );
      confirmRow.hidden = false;
    } else {
      phiBox.hidden = true; confirmRow.hidden = true;
    }
    buildBtn.disabled = phi.length > 0;
    confirmChk.onchange = () => { buildBtn.disabled = phi.length > 0 && !confirmChk.checked; };
  }
  seriesSel.addEventListener('change', () => pickSeries(parseInt(seriesSel.value, 10)));

  buildBtn.addEventListener('click', () => {
    buildBtn.disabled = true;
    setStatus('Volumen wird rekonstruiert …');
    setTimeout(() => { // yield so the status text paints before the heavy work
      try {
        const vol = buildVolume(state.picked.slices);
        setStatus(`Volumen: ${vol.nx}×${vol.ny}×${vol.nSlices} Voxel, Spacing ${vol.colSpacing.toFixed(2)}×${vol.rowSpacing.toFixed(2)}×${vol.sliceSpacing.toFixed(2)} mm.` + (vol.warnings.length ? ' ' + vol.warnings.join(' ') : ''));
        const h0 = Math.max(0.8, Math.min(2, (vol.colSpacing + vol.rowSpacing) / 2));
        const [bmin, bmax] = volumeBoxLocal(vol);
        const t0 = performance.now();
        const geo = polygonize(boneField(vol), bmin, bmax, h0);
        const dt = (performance.now() - t0).toFixed(0);
        const pos = geo.positions;
        for (let i = 0; i < pos.length; i += 3) { const p = localToPatient(vol, [pos[i], pos[i + 1], pos[i + 2]]); pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2]; }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        bg.setIndex(new THREE.BufferAttribute(geo.indices, 1));
        bg.computeVertexNormals();
        bg.computeBoundingSphere();
        ensureViewer();
        viewWrap.hidden = false;
        for (const o of [...scene.children]) if (o.isMesh) scene.remove(o);
        const mesh = new THREE.Mesh(bg, boneMat);
        scene.add(mesh);
        const r = bg.boundingSphere.radius, c = bg.boundingSphere.center;
        camera.position.set(c.x + r * 1.8, c.y + r * 1.2, c.z + r * 1.8);
        camera.near = Math.max(1, r * 0.02); camera.far = r * 20; camera.updateProjectionMatrix();
        controls.target.copy(c); controls.update();
        meshNote.textContent = `Netz: ${pos.length / 3} Punkte, ${geo.indices.length / 3} Dreiecke (${dt} ms). Platzhalter-Ansicht – noch nicht im OP-Koordinatensystem.`;
        setStatus('Fertig.', 'ok');
      } catch (e) {
        setStatus('Fehler bei der Rekonstruktion: ' + (e.message || e), 'bad');
      } finally {
        buildBtn.disabled = false;
      }
    }, 10);
  });

  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files.length) handleFiles(fileInput.files); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.style.borderColor = 'var(--accent)'; });
  drop.addEventListener('dragleave', () => { drop.style.borderColor = 'var(--line)'; });
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    drop.style.borderColor = 'var(--line)';
    const items = e.dataTransfer.items;
    let files;
    if (items && items.length && items[0].webkitGetAsEntry) files = await filesFromDrop(items);
    else files = [...(e.dataTransfer.files || [])];
    if (files.length) handleFiles(files);
  });
}
