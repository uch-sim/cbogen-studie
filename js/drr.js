// Digitally reconstructed radiographs on the GPU.
// Every anatomical structure is a closed mesh carrying the *difference* of its
// linear attenuation coefficient to the structure that encloses it (skin: soft
// tissue; bone outer surface: cortex - soft tissue; inner surface: cancellous
// - cortex; medullary canal: fat - cancellous; implants: metal - bone).
// For a ray from the focal spot, each front face adds -dmu*t and each back
// face +dmu*t (t = distance from the focal spot), so additive blending yields
// the line integral  L = ∫ mu dl  exactly for piecewise homogeneous objects.
// Intensity at the detector: I = I0 * exp(-L).
import * as THREE from 'three';

// linear attenuation coefficients [1/mm] at ~45 keV effective energy
// cement: PMMA with zirconium dioxide filling the pores of cancellous bone
// (cement and trabeculae together, a little denser than cortical bone)
export const MU = { soft: 0.0245, cort: 0.102, canc: 0.035, fat: 0.020, ti: 0.72, steel: 2.1, cement: 0.13 };
export const DMU = {
  skin: MU.soft,
  o: MU.cort - MU.soft,
  i: MU.canc - MU.cort,
  c: MU.fat - MU.canc,
  t: 0.014, // denser trabecular systems inside the cancellous bone
  ti: MU.ti - MU.canc,
  steel: MU.steel - MU.canc,
  cement: MU.cement - MU.canc,
};

// Trabecular texture: a random wave field whose wave vectors are projected
// perpendicular to each ray, so it is constant along the ray and its line
// integral stays exact (Fourier slice theorem). The zero set of the field
// forms a network that reads like trabecular bone in projection. It is fixed
// in the bone frame, so it moves with the fragments.
const NW = 12;
const WAVES = (() => {
  let s = 11;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out = [];
  for (let i = 0; i < NW; i++) {
    const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
    const k = (2 * Math.PI) / (1.4 + 1.6 * rnd());
    out.push(new THREE.Vector4(r * Math.cos(a) * k, r * Math.sin(a) * k, z * k, 2 * Math.PI * rnd()));
  }
  return out;
})();
export const TEX = 0.005; // modulation of the cancellous attenuation [1/mm]

const VS = /* glsl */ `
varying vec3 vW;
varying vec3 vL;
varying vec3 vC0;
varying vec3 vC1;
varying vec3 vC2;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vL = position;
  vC0 = modelMatrix[0].xyz; vC1 = modelMatrix[1].xyz; vC2 = modelMatrix[2].xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FS = /* glsl */ `
uniform vec3 uSrc;
uniform float uMu;
uniform float uRef;
uniform float uTex;
uniform vec4 uWaves[${NW}];
varying vec3 vW;
varying vec3 vL;
varying vec3 vC0;
varying vec3 vC1;
varying vec3 vC2;
void main() {
  float t = distance(vW, uSrc) - uRef;
  float sg = gl_FrontFacing ? -1.0 : 1.0;
  float tex = 0.0;
  if (uTex != 0.0) {
    vec3 d = normalize(vW - uSrc);
    vec3 b = normalize(vec3(dot(vC0, d), dot(vC1, d), dot(vC2, d)));
    float T = 0.0;
    for (int j = 0; j < ${NW}; j++) {
      vec3 k = uWaves[j].xyz;
      T += cos(dot(k - dot(k, b) * b, vL) + uWaves[j].w);
    }
    T *= ${Math.sqrt(2 / NW).toFixed(4)};
    tex = uTex * (exp(-1.8 * T * T) - 0.466 + 0.12 * T);
  }
  gl_FragColor = vec4(sg * uMu * t, sg * tex * t, 0.0, 1.0);
}`;

const QUAD_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// fluoroscopy image chain: II blur, edge enhancement, quantum noise,
// characteristic curve (dense = dark), vignetting, pincushion, round field
const DISPLAY_FS = /* glsl */ `
precision highp float;
uniform sampler2D uL;
uniform vec2 uTexel;
uniform mat2 uRot;
uniform float uLmed;
uniform float uContrast;
uniform float uBright;
uniform float uPhotons;
uniform float uSeed;
uniform float uEdge;
uniform float uInvert;
uniform float uFieldR;
varying vec2 vUv;
float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sampleL(vec2 c) { vec4 s = texture2D(uL, c * 0.5 + 0.5); return s.r + s.g; }
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 q = p * (1.0 - 0.045 * r2) * uFieldR;
  vec2 c = uRot * q;
  vec2 d1 = uTexel * 2.0 * 1.3, d2 = uTexel * 2.0 * 4.0;
  float L0 = sampleL(c);
  float Lb = 0.25 * (sampleL(c + vec2(d1.x, 0.0)) + sampleL(c - vec2(d1.x, 0.0)) + sampleL(c + vec2(0.0, d1.y)) + sampleL(c - vec2(0.0, d1.y)));
  float Lw = 0.125 * (sampleL(c + vec2(d2.x, 0.0)) + sampleL(c - vec2(d2.x, 0.0)) + sampleL(c + vec2(0.0, d2.y)) + sampleL(c - vec2(0.0, d2.y))
    + sampleL(c + d2 * 0.7071) + sampleL(c - d2 * 0.7071) + sampleL(c + vec2(d2.x, -d2.y) * 0.7071) + sampleL(c + vec2(-d2.x, d2.y) * 0.7071));
  float Ls = mix(L0, Lb, 0.55);
  float Le = Ls + uEdge * (Ls - Lw);
  // quantum noise: photons per pixel follow exp(-L), normalised by the ABC
  vec2 g = floor(gl_FragCoord.xy / 1.4);
  float u1 = max(h12(g + uSeed), 1e-4), u2 = h12(g.yx + uSeed * 1.37);
  float n = sqrt(-2.0 * log(u1)) * cos(6.2831853 * u2);
  // thick projections exhaust the tube power: fewer quanta, more noise
  float N = uPhotons * exp(-clamp(Le - uLmed, -6.0, 8.0)) * exp(-0.8 * max(uLmed - 6.0, 0.0));
  float Ln = Le + n * inversesqrt(max(N, 1.0));
  // camera/monitor characteristic: brightness ~ (I/I_abc)^gamma with a soft
  // shoulder towards white (air) and a long toe towards black (metal)
  // higher kV for thick projections hardens the beam and lowers the contrast
  float gam = 1.5 * uContrast * clamp(5.3 / max(uLmed, 1.0), 0.6, 1.15);
  float y = 0.85 * exp(uBright - gam * (Ln - uLmed));
  float b = 1.0 - exp(-y);
  b *= 1.0 - 0.2 * r2;
  b = mix(b, 1.0 - b, uInvert);
  float edge = smoothstep(1.0, 0.985, sqrt(r2));
  gl_FragColor = vec4(vec3(b * edge), 1.0);
}`;

const ABC_FS = /* glsl */ `
uniform sampler2D uL;
varying vec2 vUv;
void main() { vec4 s = texture2D(uL, vUv); gl_FragColor = vec4(s.r + s.g, 0.0, 0.0, 1.0); }`;

export class DRR {
  constructor(renderer, size = 768) {
    this.r = renderer;
    const gl = renderer.getContext();
    this.floatBlend = !!gl.getExtension('EXT_float_blend');
    const type = this.floatBlend ? THREE.FloatType : THREE.HalfFloatType;
    const opts = { type, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false };
    this.size = size;
    this.rt = new THREE.WebGLRenderTarget(size, size, opts);
    this.abcRT = new THREE.WebGLRenderTarget(48, 48, { ...opts, type: THREE.FloatType });
    this.abcBuf = new Float32Array(48 * 48 * 4);
    this.uSrc = { value: new THREE.Vector3() };
    this.cam = new THREE.PerspectiveCamera(15, 1, 20, 1400);
    this.cam.layers.set(1);
    this.items = [];
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.displayMat = new THREE.ShaderMaterial({
      uniforms: {
        uL: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2(1 / size, 1 / size) },
        uRot: { value: new Float32Array([1, 0, 0, 1]) }, uLmed: { value: 5 }, uContrast: { value: 1.0 }, uBright: { value: 0.0 },
        uPhotons: { value: 900 }, uSeed: { value: 0 }, uEdge: { value: 0.6 }, uInvert: { value: 0 }, uFieldR: { value: 1 },
      },
      vertexShader: QUAD_VS, fragmentShader: DISPLAY_FS, depthTest: false, depthWrite: false,
    });
    this.abcMat = new THREE.ShaderMaterial({ uniforms: { uL: { value: this.rt.texture } }, vertexShader: QUAD_VS, fragmentShader: ABC_FS, depthTest: false, depthWrite: false });
    this.quadScene = new THREE.Scene();
    this.quad = new THREE.Mesh(this.quadGeo, this.displayMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.tmpV = new THREE.Vector3();
    this.lmedSmooth = null;
  }

  material(mu, tex = 0) {
    return new THREE.ShaderMaterial({
      uniforms: { uSrc: this.uSrc, uMu: { value: mu }, uRef: { value: 0 }, uTex: { value: tex }, uWaves: { value: WAVES } },
      vertexShader: VS, fragmentShader: FS,
      side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
  }

  // creates the X-ray twin of a geometry; caller adds it next to the visible mesh
  make(geometry, mu, tex = 0) {
    const m = new THREE.Mesh(geometry, this.material(mu, tex));
    m.layers.set(1);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    this.items.push(m);
    return m;
  }

  // geo: { src: Vector3, center: Vector3 (detector centre), u, v, b: unit Vector3, sid, half }
  integrate(scene, geo) {
    const cam = this.cam;
    cam.position.copy(geo.src);
    // camera looks along +b, image right = -u (display is mirrored back), up = v
    const z = geo.b.clone().negate(), y = geo.v.clone(), x = new THREE.Vector3().crossVectors(y, z);
    cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    cam.fov = (2 * Math.atan(geo.half / geo.sid) * 180) / Math.PI;
    cam.near = 20; cam.far = geo.sid + 30;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.uSrc.value.copy(geo.src);
    for (const it of this.items) {
      const bs = it.geometry.boundingSphere;
      this.tmpV.copy(bs.center).applyMatrix4(it.matrixWorld);
      it.material.uniforms.uRef.value = this.tmpV.distanceTo(geo.src);
    }
    const bg = scene.background, env = scene.environment, fog = scene.fog;
    scene.background = null; scene.environment = null; scene.fog = null;
    const r = this.r, oldClear = r.getClearColor(new THREE.Color()), oldAlpha = r.getClearAlpha();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.render(scene, cam);
    scene.background = bg; scene.environment = env; scene.fog = fog;
    // automatic brightness/dose control: regulates on the median attenuation
    // of the central measuring field, ignoring unattenuated (direct) radiation
    let lmed = this.lmedSmooth ?? 5;
    try {
      this.quad.material = this.abcMat;
      r.setRenderTarget(this.abcRT);
      r.render(this.quadScene, this.quadCam);
      r.readRenderTargetPixels(this.abcRT, 0, 0, 48, 48, this.abcBuf);
      const vals = [];
      for (let j = 0; j < 48; j++) for (let i = 0; i < 48; i++) {
        const dx = (i + 0.5) / 24 - 1, dy = (j + 0.5) / 24 - 1;
        const L = this.abcBuf[(j * 48 + i) * 4];
        if (dx * dx + dy * dy < 0.36 && L > 2) vals.push(L);
      }
      if (vals.length > 20) { vals.sort((a, b) => a - b); lmed = vals[Math.floor(vals.length * 0.5)]; } else lmed = 2;
    } catch (e) { /* keep previous level */ }
    this.quad.material = this.displayMat;
    r.setRenderTarget(null);
    r.setClearColor(oldClear, oldAlpha);
    return lmed;
  }

  // renders the processed fluoroscopy image into target (8-bit render target)
  develop(target, p) {
    const u = this.displayMat.uniforms;
    u.uRot.value.set(p.rot); // column-major 2x2
    u.uLmed.value = p.lmed;
    u.uContrast.value = p.contrast;
    u.uBright.value = p.bright;
    u.uPhotons.value = p.photons;
    u.uSeed.value = p.seed;
    u.uEdge.value = p.edge;
    u.uInvert.value = p.invert ? 1 : 0;
    u.uFieldR.value = p.fieldR ?? 1;
    this.quad.material = this.displayMat;
    this.r.setRenderTarget(target);
    this.r.render(this.quadScene, this.quadCam);
    this.r.setRenderTarget(null);
  }
}
