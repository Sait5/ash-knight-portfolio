// The knight made of ash: a GPU particle simulation (positions/velocities in
// float textures) that springs every grain toward the current target shape,
// plus the renderer that shades the grains like ash and embers.
import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { noise, target } from './glsl.js';

const velShader = /* glsl */ `
uniform float uDt;
uniform float uAssemble;
uniform vec3 uRayO;
uniform vec3 uRayD;
uniform vec3 uMouseVel;
uniform float uMouseOn;
${noise}
${target}
void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(tPos, uv).xyz;
  vec3 vel = texture2D(tVel, uv).xyz;
  vec4 R = texture2D(uRand, uv);
  vec3 tgt = targetPos(uv, R);
  float trans = sin(3.14159265 * morphT(R));

  // the knight rises from his ash pile: feet first, helm last
  float h = clamp((tgt.y + 2.0) / 4.0, 0.0, 1.0);
  float start = R.w * 0.2 + h * 0.6;
  float formed = smoothstep(start, start + 0.35, uAssemble);

  float ph = loosePhase(R);
  float free = ph > 0.12 ? 1.0 : 0.0;
  float k = formed * (1.0 - 0.85 * trans) * (1.0 - free);

  vec3 F = (tgt - pos) * 42.0 * k;
  float turb = 0.22 + 5.5 * trans + 2.4 * (1.0 - formed) + 1.2 * free;
  F += curlNoise(pos * 0.6 + vec3(0.0, uTime * 0.07, uTime * 0.03)) * turb;
  F += vec3(0.35, 0.6, 0.05) * free * (0.5 + R.z);
  F += vec3(0.2, 0.35, 0.0) * trans;

  // cursor = a gust of wind through the ash
  vec3 w = pos - uRayO;
  vec3 dv = w - uRayD * dot(w, uRayD);
  float dist = length(dv);
  float gust = exp(-dist * dist / 0.12) * uMouseOn;
  F += (dv / max(dist, 1e-3) * 1.6 + uMouseVel * 2.2) * gust * 34.0;

  vel += F * uDt;
  vel *= exp(-uDt * (6.0 * k + 1.1));
  if (ph >= 0.0 && ph < 0.03) vel = vec3(0.0);
  gl_FragColor = vec4(vel, 1.0);
}
`;

const posShader = /* glsl */ `
uniform float uDt;
uniform float uAssemble;
${target}
void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(tPos, uv).xyz + texture2D(tVel, uv).xyz * uDt;
  vec4 R = texture2D(uRand, uv);
  float ph = loosePhase(R);
  // a grain that blew away re-forms on the surface while it is invisible
  if (uAssemble > 1.3 && ph >= 0.0 && ph < 0.03) pos = targetPos(uv, R);
  gl_FragColor = vec4(pos, 1.0);
}
`;

const renderVert = /* glsl */ `
attribute vec2 aRef;
uniform sampler2D tPos;
uniform sampler2D tVel;
uniform sampler2D uInfoFrom;
uniform sampler2D uInfoTo;
uniform float uSize;
uniform float uPixelRatio;
uniform float uAssemble;
varying vec3 vColor;
varying float vAlpha;
${target}
void main() {
  vec4 R = texture2D(uRand, aRef);
  vec3 pos = texture2D(tPos, aRef).xyz;
  vec3 vel = texture2D(tVel, aRef).xyz;
  float t = morphT(R);
  vec4 info = t < 0.5 ? texture2D(uInfoFrom, aRef) : texture2D(uInfoTo, aRef);
  vec3 n = normalize(info.xyz + 1e-4);
  float kind = floor(info.w + 0.001);
  float lum = fract(info.w + 0.001);
  float trans = sin(3.14159265 * t);

  // cold key light from the upper left, ember glow from behind and below
  vec3 L1 = normalize(vec3(-0.55, 0.6, 0.6));
  vec3 L2 = normalize(vec3(0.55, -0.35, -0.75));
  float key = max(dot(n, L1), 0.0);
  float rim = pow(max(dot(n, L2), 0.0), 1.6);
  float edge = pow(1.0 - abs(n.z), 2.5);
  float alb = mix(0.04, 0.5, pow(lum, 1.1));
  if (kind > 1.5 && kind < 2.5) alb = mix(0.16, 0.62, lum); // the blade: steel under the ash
  vec3 ash = alb * vec3(0.72, 0.72, 0.76) * (0.07 + 1.15 * key)
           + vec3(1.0, 0.36, 0.1) * (rim * 0.12 + edge * 0.025) * (0.4 + alb);

  // heat: grains glow while the wind drives them, like blown-on coals
  float speed = length(vel);
  float heat = smoothstep(1.4, 4.0, speed) * 0.8;
  float ph = loosePhase(R);
  if (ph > 0.12) heat = max(heat, (1.0 - smoothstep(0.12, 0.3, ph)) * step(0.75, R.z) * 0.7);
  heat = max(heat, trans * step(0.9, R.z) * 0.8);
  float ember = step(0.997, R.w) * (0.45 + 0.45 * sin(uTime * (2.0 + 5.0 * R.z) + R.x * 40.0));
  heat = max(heat, ember);
  vec3 emberCol = mix(vec3(1.0, 0.24, 0.04), vec3(1.0, 0.62, 0.22), R.z) * 3.4;
  vec3 col = mix(ash, emberCol, heat);
  if (kind > 2.5 && kind < 3.5) {
    float lit = smoothstep(1.05, 1.35, uAssemble);
    col = mix(col, vec3(1.0, 0.45, 0.14) * (1.6 + 0.5 * sin(uTime * 1.7)) * step(0.45, R.z), lit);
  }
  vColor = col;

  vAlpha = 1.0;
  if (ph >= 0.0) vAlpha = smoothstep(0.03, 0.1, ph) * (1.0 - smoothstep(0.5, 1.0, ph));
  vAlpha *= mix(0.55, 1.0, smoothstep(0.0, 1.0, uAssemble));

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = uSize * uPixelRatio * (7.0 / -mv.z) * (0.7 + 0.6 * R.z);
  s *= 1.0 + heat * 0.5;
  gl_PointSize = max(s, 1.0);
}
`;

const renderFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = vAlpha * smoothstep(0.5, 0.32, d);
  if (a < 0.5) discard;
  gl_FragColor = vec4(vColor, 1.0);
}
`;

export class AshSystem {
  /**
   * @param size   simulation texture side (size*size >= count)
   * @param count  grains actually drawn
   * @param start  Float32Array(size*size*4): starting positions (the storm)
   */
  constructor(renderer, size, count, start, half) {
    this.size = size;
    const rand = new Float32Array(size * size * 4);
    for (let i = 0; i < rand.length; i++) rand[i] = Math.random();
    const randTex = new THREE.DataTexture(rand, size, size, THREE.RGBAFormat, THREE.FloatType);
    randTex.needsUpdate = true;

    this.shared = {
      uFrom: { value: null }, uTo: { value: null },
      uInfoFrom: { value: null }, uInfoTo: { value: null },
      uRand: { value: randTex },
      uMix: { value: 0 },
      uPivotFrom: { value: new THREE.Vector3() }, uPivotTo: { value: new THREE.Vector3() },
      uLookFrom: { value: 0 }, uLookTo: { value: 0 },
      uLook: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uDt: { value: 1 / 60 },
      uRelease: { value: 0.09 },
      uAssemble: { value: 0 },
      uRayO: { value: new THREE.Vector3() }, uRayD: { value: new THREE.Vector3(0, 0, -1) },
      uMouseVel: { value: new THREE.Vector3() }, uMouseOn: { value: 0 },
    };

    const gpu = new GPUComputationRenderer(size, size, renderer);
    if (half) gpu.setDataType(THREE.HalfFloatType);
    const pos0 = gpu.createTexture();
    pos0.image.data.set(start);
    const vel0 = gpu.createTexture();
    this.velVar = gpu.addVariable('tVel', velShader, vel0);
    this.posVar = gpu.addVariable('tPos', posShader, pos0);
    gpu.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);
    gpu.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    Object.assign(this.velVar.material.uniforms, this.shared);
    Object.assign(this.posVar.material.uniforms, this.shared);
    const err = gpu.init();
    if (err) throw new Error(err);
    this.gpu = gpu;

    const geo = new THREE.BufferGeometry();
    const ref = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      ref[i * 2] = ((i % size) + 0.5) / size;
      ref[i * 2 + 1] = (Math.floor(i / size) + 0.5) / size;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('aRef', new THREE.BufferAttribute(ref, 2));

    this.material = new THREE.ShaderMaterial({
      vertexShader: renderVert,
      fragmentShader: renderFrag,
      uniforms: {
        ...this.shared,
        tPos: { value: null }, tVel: { value: null },
        uSize: { value: 1.7 }, uPixelRatio: { value: renderer.getPixelRatio() },
      },
      transparent: false,
      depthWrite: true,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
  }

  step(dt) {
    this.shared.uDt.value = dt;
    this.gpu.compute();
    this.material.uniforms.tPos.value = this.gpu.getCurrentRenderTarget(this.posVar).texture;
    this.material.uniforms.tVel.value = this.gpu.getCurrentRenderTarget(this.velVar).texture;
  }
}
