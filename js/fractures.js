// Fracture models of the left proximal femur (femur frame F, see femur.js:
// origin = centre of the head, +x lateral, +y anterior, +z distal).
// Each model defines
//   - the fracture surfaces: main(x,y,z) < 0 is the proximal (head-neck)
//     side, lt(x,y,z) separates a lesser-trochanter fragment (31A2.2 only),
//   - the displacement caused by the muscles and how traction, rotation,
//     adduction, support from dorsal and the reduction aids act (kin),
//   - where a cerclage can grip both fragments (subtrochanteric only),
//   - start position (INIT) and solution (REF) of the reduction state
//     { T traction mm, R rotation of the leg ° (+ external), A adduction °,
//       L support from dorsal mm, P ball-spike pusher from ventral mm,
//       M pusher from lateral mm },
//   - the recommended nail and the teaching texts.
// Pure math (no Three.js): the mesh workers use the same definitions.
import { v3, smin, wobble } from './sdf.js';

const plane = (P, N) => {
  const n = v3.norm(N);
  return (x, y, z) => n[0] * (x - P[0]) + n[1] * (y - P[1]) + n[2] * (z - P[2]);
};

// 31A1/31A2: lateral wall just below the greater trochanter -> medial cortex
// just above the lesser trochanter (lateral wall stays intact above the vastus ridge)
const pertroch = plane([63, 0, 24], [0.538, -0.06, 0.842]);
// 31A2.2: second line isolating the posteromedial lesser-trochanter fragment
const ltLine = plane([22, -10, 90], [0.85, 0.45, 0.36]);
// 31A3.1, reverse obliquity: lateral cortex below the vastus ridge (z ≈ 84)
// running proximally and medially; medially it turns into a short transverse
// part just above the lesser trochanter (z ≈ 50), so the neck stays intact
const roOblique = plane([31, -6, 50], [-0.86, 0.10, 0.50]);
// subtrochanteric, reverse oblique: medial cortex below the lesser trochanter
// (z ≈ 94) to the lateral cortex (z ≈ 136), about 36° to the shaft axis
const stOblique = plane([32.5, -0.5, 115], [-0.80, 0.12, 0.58]);

export const SRC = {
  aoClass: '<a href="https://www.aofoundation.org/trauma/clinical-library-and-tools/journals-and-publications/classification" target="_blank" rel="noopener">AO/OTA Fracture and Dislocation Classification Compendium 2018</a>',
  aoInter: '<a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/trochanteric-fracture-intertrochanteric" target="_blank" rel="noopener">AO Surgery Reference – Trochanteric fracture, intertrochanteric</a>',
  aoTroch: '<a href="https://surgeryreference.aofoundation.org/orthopedic-trauma/adult-trauma/proximal-femur/trochanteric-fracture-simple-pertrochanteric-with-posteromedial-involvement/nailing" target="_blank" rel="noopener">AO Surgery Reference – Trochanteric fracture, nailing</a>',
  otaSub: '<a href="https://ota.org/sites/files/2021-06/LE%20Hip4%20Subtrochanteric%20Fractures.pdf" target="_blank" rel="noopener">OTA Core Curriculum – Subtrochanteric Fractures</a>',
  cerMeta: '<a href="https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10125946/" target="_blank" rel="noopener">Cerclage bei subtrochantären und reverse-oblique-Frakturen: Metaanalyse 2023</a>',
  cerMeta2: '<a href="https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12359860/" target="_blank" rel="noopener">Nagelung mit und ohne Cerclage bei subtrochantären Frakturen: Metaanalyse 2025</a>',
  // deforming muscle forces
  garrison: '<a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC8022017/" target="_blank" rel="noopener">Garrison I et al. Subtrochanteric femur fractures: current review of management. EFORT Open Rev 2021;6:145–151</a>',
  lourenco: '<a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC4887449/" target="_blank" rel="noopener">Lourenço PRBT et al. Subtrochanteric fractures of the femur: update. Rev Bras Ortop 2016;51:246–253</a>',
  spIT: '<a href="https://www.ncbi.nlm.nih.gov/books/NBK493161/" target="_blank" rel="noopener">StatPearls: Intertrochanteric Femur Fracture (2023)</a>',
  obIT: '<a href="https://www.orthobullets.com/trauma/1038/intertrochanteric-fractures" target="_blank" rel="noopener">Orthobullets: Intertrochanteric Fractures</a>',
  // implant and augmentation
  tfna: 'DePuy Synthes: TFN-ADVANCED Proximal Femoral Nailing System (TFNA), Surgical Technique, DSUS/TRM/0815/0682',
  tad: '<a href="https://doi.org/10.2106/00004623-199507000-00012" target="_blank" rel="noopener">Baumgaertner MR et al. The value of the tip-apex distance in predicting failure of fixation of peritrochanteric fractures of the hip. J Bone Joint Surg Am 1995;77:1058–1064</a>',
  kam11: '<a href="https://doi.org/10.1016/j.injury.2011.07.010" target="_blank" rel="noopener">Kammerlander C et al. Standardised cement augmentation of the PFNA using a perforated blade. Injury 2011;42:1484–1490</a>',
  kam18: '<a href="https://doi.org/10.1016/j.injury.2018.04.022" target="_blank" rel="noopener">Kammerlander C et al. Cement augmentation of the PFNA – a multicentre randomized controlled trial. Injury 2018;49:1436–1444</a>',
  joeris: '<a href="https://doi.org/10.2106/JBJS.21.01516" target="_blank" rel="noopener">Joeris A et al. Cost-effectiveness of cement augmentation versus no augmentation for the fixation of unstable trochanteric fractures. J Bone Joint Surg Am 2022;104:2026–2034</a>',
  schmutz: '<a href="https://doi.org/10.1186/s13018-016-0389-7" target="_blank" rel="noopener">Schmutz B et al. Quantification of cephalomedullary nail fit in the femur using 3D computer modelling: 1.0 vs 1.5 m bow. J Orthop Surg Res 2016;11:53</a>',
};
// short muscle-pull list for the learning texts (with the sources)
export const MUSCLES = `<h4>Warum die Fragmente so stehen: Muskelzüge</h4>
    <ul>
      <li><b>Proximales Fragment (Kopf, Hals, Trochanter major):</b> Mm. glutei medius und minimus (am Trochanter major) → Abduktion; M. iliopsoas (am Trochanter minor, solange er am proximalen Fragment hängt) → Flexion; kurze Außenrotatoren (Mm. piriformis, gemelli, obturatorii, quadratus femoris) → Außenrotation.</li>
      <li><b>Distales Fragment (Schaft):</b> Adduktoren und M. gracilis → Adduktion und Verkürzung; Mm. quadriceps und ischiocrurale Muskulatur → zusätzliche Verkürzung. Zusammen ergibt das den typischen Varus mit verkürztem, außenrotiertem Bein.</li>
      <li><b>Folge für die Reposition:</b> Zug am Extensionstisch hebt nur die Verkürzung auf. Gegen Flexion und Abduktion des proximalen Fragments helfen Kugelspieß von ventral und Druck von lateral; die Beinrotation richtet sich nach dem außenrotierten proximalen Fragment. Bei pertrochantären Frakturen mit abgelöstem Trochanter minor zieht der M. iliopsoas nur dieses kleine Fragment nach proximal – das Kopf-Hals-Fragment folgt dann eher der Innenrotation.</li>
    </ul>`;

const FRACTURES_A3_LEARN = `<h3>31A3.1 – intertrochantäre Fraktur, reverse oblique</h3>
    <ul>
      <li><b>Verlauf:</b> von lateral-distal (unterhalb der Vastusleiste) schräg nach proximal-medial, medial knapp oberhalb des Trochanter minor. Die laterale Wand ist durchbrochen, der Trochanter minor bleibt am Schaft.</li>
      <li><b>Fehlstellung:</b> Das proximale Fragment wird von den Mm. glutei medius und minimus abduziert und von den kurzen Außenrotatoren außenrotiert. Adduktoren und M. iliopsoas (am Trochanter minor, also am Schaft) ziehen den Schaft nach medial und proximal.</li>
      <li><b>Reposition:</b> Zug stellt die Länge her, nicht aber die Stellung des proximalen Fragments. Kugelspieß von ventral gegen die Flexion, Kugelspieß oder Knochenhaken von lateral gegen die Abduktion. Erst wenn a.p. und axial stimmen, Führungsdraht und Nagel einbringen – der Nagel hält nur die Stellung, die er vorfindet.</li>
      <li><b>Implantat:</b> instabil, keine laterale Abstützung: intramedullärer Nagel, ein langer Nagel wird oft empfohlen. Eine dynamische Hüftschraube ist ungeeignet, weil der Schaft nach medial gleitet.</li>
      <li><b>Fallstricke:</b> Nagel in ein abduziertes Fragment ergibt einen Varus. Beim Aufbohren kann die Reposition verloren gehen.</li>
    </ul>`;

export const FRACTURES = {
  a1: {
    id: 'a1', code: '31A1.2',
    title: '31A1.2 · einfach pertrochantär',
    head: 'Einfache pertrochantäre Femurfraktur links (AO/OTA 31A1.2, laterale Wand intakt)',
    main: (x, y, z) => pertroch(x, y, z) + 1.7 * wobble(x, y, z, 1.3),
    lt: null,
    parts: { lt: false, proxCanal: false, shaftTrab: true },
    box: { prox: [[-27, -42, -27], [77, 31, 66]], shaft: [[-50, -48, 14], [76, 40, 444]], shaftTrab: [[0, -38, 14], [66, 10, 92]] },
    INIT: { T: 0, R: 30, A: 5, L: 0, P: 0, M: 0 },
    REF: { T: 12, R: -12, A: 10, L: 4, P: 0, M: 0 },
    dofs: ['T', 'R', 'A', 'L'],
    kin: { short: 10, med: 3, sagU: 1.2, kSag: 0.6, cRot: 0.55, cAdd: 0.4, varU: 7, flexU: 5, kP: 0, kM: 0 },
    pc: [16, -6, 56],
    nail: 'short', need: 'short',
    aids: null,
    redNote: 'Ausgangslage: Bein verkürzt und außenrotiert, Kopf-Hals-Fragment leicht varisch. Der Trochanter minor hängt am Schaft, die laterale Wand ist intakt. Zug, Innenrotation und etwas Adduktion reponieren die Fraktur meist geschlossen; danach stützt sich das Kopf-Hals-Fragment medial ab.',
    learn: `<h3>31A1.2 – einfache pertrochantäre Fraktur (zwei Fragmente)</h3>
    <ul>
      <li><b>Verlauf:</b> eine Frakturlinie von lateral knapp unterhalb des Trochanter major nach medial knapp oberhalb des Trochanter minor. Die mediale Kortikalis ist nur an einer Stelle unterbrochen, der Trochanter minor bleibt am Schaft, die laterale Wand ist intakt.</li>
      <li><b>Fehlstellung:</b> Verkürzung und Außenrotation des Schafts, leichter Varus des Kopf-Hals-Fragments.</li>
      <li><b>Reposition:</b> Zug am Extensionstisch, Innenrotation, leichte Adduktion. a.p.: medialer Kortikaliskontakt, normaler bis leicht valgischer Hals-Schaft-Winkel. Axial: ventrale Kortikalis ohne Stufe.</li>
      <li><b>Implantat:</b> stabile Fraktur – kurzer Nagel reicht (alternativ dynamische Hüftschraube).</li>
      <li><b>Fallstricke:</b> zu viel Zug (Distraktion), Rotationsfehler durch zu viel Innenrotation.</li>
    </ul>`,
    src: [SRC.aoClass, SRC.aoTroch, SRC.spIT, SRC.obIT],
  },

  a2: {
    id: 'a2', code: '31A2.2',
    title: '31A2.2 · mehrfragmentär pertrochantär',
    head: 'Pertrochantäre Femurfraktur links (AO/OTA 31A2.2)',
    main: (x, y, z) => pertroch(x, y, z) + 1.7 * wobble(x, y, z, 1.3),
    lt: (x, y, z) => ltLine(x, y, z) + 1.3 * wobble(x, y, z, 2.9),
    parts: { lt: true, proxCanal: false, shaftTrab: true },
    box: { prox: [[-27, -42, -27], [77, 31, 66]], lt: [[6, -44, 34], [52, 8, 106]], shaft: [[-50, -48, 14], [76, 40, 444]], shaftTrab: [[8, -30, 14], [66, 10, 84]] },
    INIT: { T: 0, R: 35, A: 5, L: 0, P: 0, M: 0 },
    REF: { T: 18, R: -12, A: 10, L: 6, P: 0, M: 0 },
    dofs: ['T', 'R', 'A', 'L'],
    kin: { short: 16, med: 5, sagU: 2.0, kSag: 0.8, cRot: 0.4, cAdd: 0.3, varU: 12, flexU: 9, kP: 0, kM: 0 },
    // the lesser-trochanter fragment is held by the iliopsoas, not by the leg
    ltPose: { off: [-5, -4, -10], c: [26, -22, 66], rx: 15, ry: -10 },
    pc: [16, -6, 56],
    nail: 'short', need: 'short',
    aids: null,
    redNote: 'Ausgangslage: Bein verkürzt und außenrotiert, Kopf-Hals-Fragment in Varus und Flexion, Trochanter-minor-Fragment disloziert. Reponieren Sie mit Zug, Innenrotation und Adduktion, die Unterstützung von dorsal verhindert das Durchhängen. Kontrollieren Sie jeden Schritt im a.p.- und im axialen Bild.',
    learn: `<h3>31A2.2 – mehrfragmentäre pertrochantäre Fraktur</h3>
    <ul>
      <li><b>Verlauf:</b> wie 31A1, zusätzlich ein posteromediales Zwischenfragment mit dem Trochanter minor. Die laterale Wand ist dünn (≤ 20,5 mm) und damit nicht tragfähig.</li>
      <li><b>Fehlstellung:</b> Verkürzung, Außenrotation, Varus und Flexion des Kopf-Hals-Fragments. Der M. iliopsoas zieht das Trochanter-minor-Fragment nach proximal-medial.</li>
      <li><b>Reposition:</b> Zug, Innenrotation, Adduktion und Unterstützung von dorsal gegen das Durchhängen. Das Trochanter-minor-Fragment wird nicht reponiert.</li>
      <li><b>Implantat:</b> intramedullärer Nagel, kurz.</li>
      <li><b>Fallstricke:</b> dorsales Durchhängen und Flexion des Kopf-Hals-Fragments sind nur im axialen Bild zu sehen.</li>
    </ul>`,
    src: [SRC.aoClass, SRC.aoTroch, SRC.spIT, SRC.obIT],
  },

  a3: {
    id: 'a3', code: '31A3.1',
    title: '31A3.1 · reverse oblique (intertrochantär)',
    head: 'Intertrochantäre Femurfraktur links, reverse oblique (AO/OTA 31A3.1)',
    main: (x, y, z) => smin(roOblique(x, y, z), z - 49.5, 8) + 1.5 * wobble(x, y, z, 4.1),
    lt: null,
    parts: { lt: false, proxCanal: false, shaftTrab: true },
    box: { prox: [[-27, -42, -27], [77, 31, 96]], shaft: [[-50, -48, 36], [76, 40, 444]], shaftTrab: [[0, -38, 36], [66, 10, 92]] },
    INIT: { T: 0, R: 25, A: 5, L: 0, P: 0, M: 0 },
    REF: { T: 18, R: -4, A: 10, L: 6, P: 6, M: 10 },
    dofs: ['T', 'R', 'A', 'L', 'P', 'M'],
    // proximal fragment (head, neck, greater trochanter): abducted by the
    // gluteal muscles, externally rotated, slightly flexed; the shaft (with the
    // lesser trochanter) is pulled medially and proximally
    kin: { short: 15, med: 8, sagU: 1.5, kSag: 0.8, cRot: 0.25, cAdd: 0.15, varU: 3, flexU: 2, kP: 1.0, kM: 0.9 },
    pc: [38, -6, 66],
    nail: 'long', need: 'long',
    aids: {
      P: { from: [40, -8, 50], dir: [0, 1, 0], out: [0.3, 1, 0.05], label: 'Kugelspieß von ventral auf das proximale Fragment (gegen die Flexion)' },
      M: { from: [36, -6, 68], dir: [1, 0, 0], out: [1, 0.25, 0.05], label: 'Kugelspieß von lateral auf das proximale Fragment (gegen die Abduktion)' },
    },
    redNote: 'Ausgangslage: Das proximale Fragment (Kopf, Hals, Trochanter major) steht in Abduktion, Außenrotation und leichter Flexion, der Schaft ist nach medial und proximal gezogen. Zug allein reicht nicht: Kugelspieß von ventral gegen die Flexion, Druck von lateral gegen die Abduktion. Die Beinrotation an das außenrotierte proximale Fragment anpassen – weniger Innenrotation als bei 31A2.',
    learn: FRACTURES_A3_LEARN,
    src: [SRC.aoClass, SRC.aoInter, SRC.obIT, SRC.lourenco],
  },

  // study case: reverse oblique like 31A3.1, but its own fracture surface and a
  // stronger initial deformity, so it differs from the case shown in the demo;
  // ball-spike pushers and a cerclage at the middle of the fracture line
  a3s: {
    id: 'a3s', code: '31A3',
    title: '31A3 · Studienfall (reverse oblique)',
    head: 'Instabile intertrochantäre Femurfraktur links, reverse oblique (AO/OTA 31A3)',
    main: (x, y, z) => smin(roOblique(x, y, z), z - 49.5, 8) + 1.8 * wobble(x, y, z, 6.7),
    lt: null,
    parts: { lt: false, proxCanal: false, shaftTrab: true },
    box: { prox: [[-27, -42, -27], [77, 31, 96]], shaft: [[-50, -48, 36], [76, 40, 444]], shaftTrab: [[0, -38, 36], [66, 10, 92]] },
    // fracture line: medial cortex at about z 48, lateral cortex at about z 83
    cerclage: { z: 67, half: 18, ang: 0.7 },
    INIT: { T: 0, R: 32, A: 3, L: 0, P: 0, M: 0 },
    REF: { T: 18, R: -4, A: 10, L: 6, P: 6, M: 10 },
    dofs: ['T', 'R', 'A', 'L', 'P', 'M'],
    kin: { short: 17, med: 9, sagU: 1.8, kSag: 0.8, cRot: 0.25, cAdd: 0.15, varU: 4, flexU: 3, kP: 1.0, kM: 0.9 },
    pc: [38, -6, 66],
    nail: 'long', need: 'long',
    aids: {
      P: { from: [40, -8, 50], dir: [0, 1, 0], out: [0.3, 1, 0.05], label: 'Kugelspieß von ventral auf das proximale Fragment (gegen die Flexion)' },
      M: { from: [36, -6, 68], dir: [1, 0, 0], out: [1, 0.25, 0.05], label: 'Kugelspieß von lateral auf das proximale Fragment (gegen die Abduktion)' },
    },
    redNote: 'Ausgangslage: Das proximale Fragment (Kopf, Hals, Trochanter major) steht in Abduktion, Außenrotation und leichter Flexion, der Schaft ist nach medial und proximal gezogen. Zug stellt nur die Länge her. Kugelspieß von ventral gegen die Flexion, Kugelspieß von lateral gegen die Abduktion; eine Zerklage auf Höhe der Frakturmitte hält die Reposition, danach können die Kugelspieße heraus. Die Beinrotation an das außenrotierte proximale Fragment anpassen – kaum Innenrotation.',
    learn: FRACTURES_A3_LEARN,
    src: [SRC.aoClass, SRC.aoInter, SRC.obIT, SRC.lourenco, SRC.cerMeta],
  },

  st: {
    id: 'st', code: '32A2.1',
    title: '32A2.1 · subtrochantär reverse oblique',
    head: 'Subtrochantäre Femurfraktur links, reverse oblique (AO/OTA 32A2.1)',
    main: (x, y, z) => stOblique(x, y, z) + 1.5 * wobble(x, y, z, 5.3),
    lt: null,
    // cerclage around both fragments at the level of the oblique fracture:
    // middle of the fracture (z, shaft frame), half the height over which the
    // loop grips both fragments, share of the angulation it corrects when it
    // is tightened on an unreduced fracture (the side-to-side shift closes fully)
    cerclage: { z: 115, half: 20, ang: 0.75 },
    parts: { lt: false, proxCanal: true, shaftTrab: false },
    box: { prox: [[-27, -44, -27], [77, 31, 145]], shaft: [[-50, -48, 86], [76, 40, 444]] },
    INIT: { T: 0, R: 20, A: 8, L: 0, P: 0, M: 0 },
    REF: { T: 22, R: 15, A: 10, L: 8, P: 16, M: 14 },
    dofs: ['T', 'R', 'A', 'L', 'P', 'M'],
    // proximal fragment with the lesser trochanter: flexed and externally
    // rotated by the iliopsoas, abducted by the gluteal muscles; the shaft is
    // shortened and pulled medially by the adductors. The leg hardly moves the
    // proximal fragment.
    kin: { short: 25, med: 7, sagU: 3, kSag: 0.9, cRot: 0.08, cAdd: 0.05, varU: 0, flexU: 0, kP: 1.1, kM: 1.0 },
    pc: [32, -1, 115],
    nail: 'long', need: 'long!',
    aids: {
      P: { from: [32, -2, 100], dir: [0, 1, 0], out: [0.3, 1, 0.05], label: 'Kugelspieß von ventral auf das proximale Fragment (gegen die Flexion)' },
      M: { from: [32, -1, 112], dir: [1, 0, 0], out: [1, 0.25, 0.05], label: 'Kugelspieß von lateral auf das proximale Fragment (gegen die Abduktion)' },
    },
    redNote: 'Ausgangslage: Das proximale Fragment mit dem Trochanter minor steht in Flexion (M. iliopsoas), Abduktion (Glutealmuskeln) und Außenrotation, der Schaft ist verkürzt und adduziert. Zug stellt nur die Länge her. Flexion mit dem Kugelspieß von ventral, Abduktion mit Druck von lateral korrigieren, dann mit einer Zerklage halten – oder über die Zerklage reponieren. Rotation: das Bein an das außenrotierte proximale Fragment anpassen, nicht innenrotieren.',
    learn: `<h3>Subtrochantäre Fraktur, reverse oblique (AO/OTA 32A2.1)</h3>
    <ul>
      <li><b>Verlauf:</b> unterhalb des Trochanter minor in der subtrochantären Zone (bis 5 cm distal davon), schräg von lateral-distal nach medial-proximal. Der Trochanter minor bleibt am proximalen Fragment.</li>
      <li><b>Fehlstellung:</b> proximales Fragment in Flexion (M. iliopsoas), Abduktion (Mm. glutei medius und minimus) und Außenrotation; distales Fragment verkürzt und adduziert. Ergebnis: Varus und Antekurvation mit Apex ventral.</li>
      <li><b>Reposition:</b> Zug korrigiert weder Varus noch Flexion. Kugelspieß von ventral auf das proximale Fragment, Druck von lateral; reicht das nicht: Schanz-Schraube als Joystick, perkutane Zange oder offene Reposition. Rotation: das Bein an das proximale Fragment anpassen – Profil des Trochanter minor und Kortikalisdicke beidseits der Fraktur vergleichen.</li>
      <li><b>Zerklage:</b> minimal-invasiv über eine laterale Inzision mit dem Zerklagenführer, auf Höhe der Fraktur und senkrecht zur Schaftachse. Sie hält eine mit den Kugelspießen erreichte Reposition (die Kugelspieße können dann heraus) oder reponiert beim Spannen selbst: den Seitversatz vollständig, den Achsfehler nur teilweise. Vorher die Länge herstellen, sonst wird die Verkürzung fixiert. Den Führer immer am Knochen entlangführen (Perforansäste der A. profunda femoris). In Vergleichsstudien ging die Zerklage mit besserer Reposition und weniger Varus einher, die Daten sind aber überwiegend retrospektiv.</li>
      <li><b>Implantat:</b> langer Nagel mit distaler Verriegelung (freihändig in „perfekte Kreise“-Technik, hier vereinfacht).</li>
      <li><b>Fallstricke:</b> Varus und Flexion werden schlecht toleriert (Pseudarthrose, Implantatversagen) – niedrige Schwelle zur offenen Reposition. Ein zu lateraler Eintrittspunkt verstärkt den Varus. Innenrotation wie bei pertrochantären Frakturen erzeugt einen Rotationsfehler. Eine Zerklage über oder unter der Fraktur fasst nur ein Fragment und hält nichts.</li>
    </ul>`,
    src: [SRC.aoClass, SRC.otaSub, SRC.garrison, SRC.lourenco, SRC.cerMeta, SRC.cerMeta2],
  },
};

export const FX_ORDER = ['a1', 'a2', 'a3', 'st', 'a3s'];
export const DEFAULT_FX = 'a2';
export const fracture = (id) => FRACTURES[id] || FRACTURES[DEFAULT_FX];
