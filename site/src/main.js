import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { AshSystem } from './ash.js';
import { Atmosphere } from './atmosphere.js';
import { loadClouds, textCloud, Stage } from './targets.js';

const mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
const SIZE = mobile ? 256 : 388;
const COUNT = Math.min(150000, SIZE * SIZE);
const ios = /iP(hone|ad|od)/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const CAM_Z = 7;
const FOV = 35;

const canvas = document.querySelector('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 0, CAM_Z);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.5, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grain = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float g = fract(sin(dot(vUv * 1000.0 + fract(uTime) * 91.0, vec2(12.9898, 78.233))) * 43758.5453);
      c.rgb += (g - 0.5) * 0.035;
      gl_FragColor = c;
    }`,
});
composer.addPass(grain);

const atmo = new Atmosphere(renderer.getPixelRatio(), mobile);
scene.add(atmo.group);

const sections = [...document.querySelectorAll('[data-stage]')];
const loader = document.querySelector('.loader');
let stages = [];
let ash = null;
let glowUv = [];
let pileAt = { pos: new THREE.Vector3(), scale: 1 };

// --- layout: where each shape sits for the current viewport ---------------
function layout() {
  const w = innerWidth, h = innerHeight, aspect = w / h;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  atmo.setAspect(w, h);
  if (!stages.length) return;

  const viewH = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const viewW = viewH * aspect;
  const wide = aspect > 1.05;
  const [knight, helm, sword, text] = stages;

  const ks = wide ? Math.min(1.3, (viewH * 0.78) / 2.67) : Math.min((viewW * 0.9) / 1.1, (viewH * 0.58) / 2.67);
  const kx = wide ? Math.min(viewW * 0.22, 2.6) : 0;
  const ky = -viewH / 2 + (wide ? 0.34 : 0.4);
  knight.layout({ scale: ks, center: [0.05, 0, 0], offset: [kx, ky, 0], pivot: [0.05, 1.5, 0], look: 0.45 });
  pileAt = { pos: new THREE.Vector3(kx, ky, 0), scale: ks };

  const hs = wide ? (viewH * 0.66) / 0.78 : Math.min((viewW * 0.85) / 0.92, (viewH * 0.4) / 0.78);
  const hx = wide ? Math.min(viewW * 0.22, 2.6) : 0;
  const hy = wide ? -0.05 : viewH * 0.18;
  helm.layout({ scale: hs, center: [0, 2.28, 0.05], offset: [hx, hy, 0], look: 1 });

  const ss = wide ? Math.min((viewW * 0.62) / 2.01, 2.4) : (viewW * 0.9) / 2.01;
  const sy = viewH * (wide ? 0.3 : 0.33);
  sword.layout({ scale: ss, center: [0, 1.0, 0.39], offset: [0, sy, 0], rotZ: Math.PI / 2 });

  const tw = wide ? Math.min(viewW * 0.78, 6.4) : viewW * 0.92;
  const ty = viewH * (wide ? 0.17 : 0.24);
  text.layout({ scale: tw, center: [0, 0, 0], offset: [0, ty, 0] });

  const uv = (x, y) => new THREE.Vector2(0.5 + x / viewW, 0.5 + y / viewH);
  glowUv = [uv(kx, ky + ks * 1.4), uv(hx, hy), uv(0, sy), uv(0, ty)];
}

// --- scroll -> stage ------------------------------------------------------
function stageFromScroll() {
  const vh = innerHeight;
  let s = 0;
  for (let k = 1; k < sections.length; k++) {
    const top = sections[k].offsetTop;
    s += THREE.MathUtils.clamp((scrollY - (top - vh * 0.9)) / (vh * 0.75), 0, 1);
  }
  return s;
}

// --- pointer --------------------------------------------------------------
const ndc = new THREE.Vector2(0, 0);
let lastMove = -10;
addEventListener('pointermove', (e) => {
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  lastMove = clock;
});
const raycaster = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const cursor = new THREE.Vector3();
const prevCursor = new THREE.Vector3();
const cursorVel = new THREE.Vector3();
const look = new THREE.Vector2();
const pivot = new THREE.Vector3();

// --- start ----------------------------------------------------------------
async function init() {
  const [clouds] = await Promise.all([
    loadClouds(`${import.meta.env.BASE_URL}points`, ['knight', 'helm', 'sword']),
    document.fonts.load('600 200px "Cormorant Garamond"', 'НАПИШИ МНЕ').catch(() => {}),
  ]);
  const text = textCloud('НАПИШИ МНЕ', '600 {px}px "Cormorant Garamond", serif', COUNT);
  stages = [clouds.knight, clouds.helm, clouds.sword, text].map((c) => new Stage(c, SIZE, COUNT));
  layout();

  // the storm the knight is pulled out of: most grains lie in the pile
  const start = new Float32Array(SIZE * SIZE * 4);
  const { pos: p0, scale: s0 } = pileAt;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const o = i * 4;
    if (Math.random() < 0.65) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 1.2 * s0;
      start[o] = p0.x + Math.cos(a) * r;
      start[o + 1] = p0.y + Math.random() * 0.15 * s0;
      start[o + 2] = Math.sin(a) * r * 0.55;
    } else {
      start[o] = p0.x + (Math.random() - 0.5) * 6;
      start[o + 1] = p0.y + Math.random() * 4;
      start[o + 2] = (Math.random() - 0.5) * 3;
    }
    start[o + 3] = 1;
  }
  ash = new AshSystem(renderer, SIZE, COUNT, start, ios);
  scene.add(ash.points);
  if (import.meta.env.DEV) {
    // headless checks: __ash.advance(seconds) runs the scene without rAF
    window.__ash = { ash, bloom, composer, renderer, stages, atmo, camera, ndc,
      advance(sec, dt = 1 / 60) { for (let k = Math.round(sec / dt); k > 0; k--) tick(dt, k === 1); },
      move(x, y) { ndc.set(x, y); lastMove = clock; } };
  }
  loader.classList.add('done');
  document.body.classList.add('ready');
  requestAnimationFrame(frame);
}

let clock = 0; // seconds since the scene started
let last = 0;
let stageNow = 0;

function frame(ms) {
  requestAnimationFrame(frame);
  const now = ms / 1000;
  const dt = last ? Math.min(now - last, 1 / 30) : 1 / 60;
  last = now;
  tick(dt, true);
}

function tick(dt, draw) {
  clock += dt;
  const t = clock;
  const sh = ash.shared;

  // stage
  const target = stageFromScroll();
  stageNow += (target - stageNow) * (1 - Math.exp(-dt * 2.4));
  if (Math.abs(target - stageNow) < 1e-4) stageNow = target;
  const i = Math.min(Math.floor(stageNow), stages.length - 2);
  const f = stageNow - i;
  const A = stages[i], B = stages[i + 1];
  sh.uFrom.value = A.posTex; sh.uTo.value = B.posTex;
  sh.uInfoFrom.value = A.infoTex; sh.uInfoTo.value = B.infoTex;
  sh.uMix.value = f;
  sh.uPivotFrom.value.copy(A.pivot); sh.uPivotTo.value.copy(B.pivot);
  sh.uLookFrom.value = A.look; sh.uLookTo.value = B.look;
  sh.uTime.value = t;
  sh.uAssemble.value = Math.min(t / 3.8, 1.6);

  // camera drifts with the pointer
  camera.position.x += (ndc.x * 0.14 - camera.position.x) * (1 - Math.exp(-dt * 2));
  camera.position.y += (ndc.y * 0.09 - camera.position.y) * (1 - Math.exp(-dt * 2));
  camera.lookAt(0, 0, 0);

  // cursor wind
  raycaster.setFromCamera(ndc, camera);
  sh.uRayO.value.copy(raycaster.ray.origin);
  sh.uRayD.value.copy(raycaster.ray.direction);
  raycaster.ray.intersectPlane(plane, cursor);
  const v = cursor.clone().sub(prevCursor).divideScalar(Math.max(dt, 1e-3));
  prevCursor.copy(cursor);
  cursorVel.lerp(v.clampLength(0, 8), 1 - Math.exp(-dt * 12));
  sh.uMouseVel.value.copy(cursorVel).multiplyScalar(0.25);
  const active = clock - lastMove < 1.0 ? 1 : 0;
  sh.uMouseOn.value += (active - sh.uMouseOn.value) * (1 - Math.exp(-dt * 4));

  // he looks at the cursor (or around, when nobody moves)
  pivot.lerpVectors(A.pivot, B.pivot, f);
  let yaw, pitch;
  if (clock - lastMove < 4) {
    yaw = Math.atan2(cursor.x - pivot.x, 4.5);
    pitch = -Math.atan2(cursor.y - pivot.y, 4.5) * 0.7;
  } else {
    yaw = Math.sin(t * 0.23) * 0.25;
    pitch = Math.sin(t * 0.17) * 0.06;
  }
  look.x += (THREE.MathUtils.clamp(yaw, -0.6, 0.6) - look.x) * (1 - Math.exp(-dt * 2.5));
  look.y += (THREE.MathUtils.clamp(pitch, -0.3, 0.3) - look.y) * (1 - Math.exp(-dt * 2.5));
  sh.uLook.value.copy(look);

  // atmosphere follows the shape
  const bu = atmo.backdrop.material.uniforms;
  bu.uGlow.value.lerpVectors(glowUv[i], glowUv[i + 1], f);
  atmo.time.value = t;
  atmo.pileUniforms.uCenter.value.copy(pileAt.pos);
  atmo.pileUniforms.uScale.value = pileAt.scale;
  atmo.pileUniforms.uFade.value = 1 - THREE.MathUtils.clamp(stageNow * 1.6, 0, 1);
  grain.uniforms.uTime.value = t;

  ash.step(dt);
  if (!draw) return;
  composer.render();

  document.documentElement.style.setProperty('--stage', stageNow.toFixed(3));
}

addEventListener('resize', layout);
layout();
init().catch((e) => {
  console.error(e);
  loader.textContent = 'Не удалось загрузить сцену';
});

// section markers in the side rail
const rail = [...document.querySelectorAll('.rail a')];
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    const k = sections.indexOf(e.target);
    rail.forEach((a, j) => a.classList.toggle('on', j === k));
    e.target.classList.add('seen');
  }
}, { threshold: 0.45 });
sections.forEach((s) => io.observe(s));
