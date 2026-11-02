// Everything around the knight: smoky backdrop, drifting dust, rising sparks
// and the ash pile he stands in.
import * as THREE from 'three';

const backdropVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const backdropFrag = /* glsl */ `
uniform float uTime;
uniform vec2 uAspect;
uniform vec2 uGlow;
uniform float uGlowAmt;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

void main() {
  vec2 p = (vUv - 0.5) * uAspect;
  vec2 g = (uGlow - 0.5) * uAspect;
  float t = uTime * 0.025;
  float smoke = fbm(p * 1.6 + vec2(t * 2.0, -t));
  smoke = fbm(p * 1.3 + smoke * 1.4 + vec2(-t, t * 0.6));
  vec3 col = vec3(0.009, 0.009, 0.012);
  col += vec3(0.034, 0.036, 0.044) * smoothstep(0.35, 0.85, smoke);
  float d = length((p - g) * vec2(1.0, 0.75));
  float glow = exp(-d * d * 2.2) * uGlowAmt;
  col += vec3(0.075, 0.034, 0.016) * glow * (0.5 + 0.8 * smoke);
  // the horizon line of a burnt plain, low in the frame
  float ground = smoothstep(0.02, -0.25, p.y + 0.38 * uAspect.y * 0.9);
  col = mix(col, vec3(0.012, 0.01, 0.012), ground * 0.6);
  col *= 1.0 - 0.55 * dot(vUv - 0.5, vUv - 0.5) * 2.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const motesVert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float spark = step(0.975, aSeed.w);
  vec3 box = vec3(16.0, 10.0, 9.0);
  vec3 p = aSeed.xyz * box - box * 0.5;
  p.z -= 2.0;
  float tt = uTime * (spark > 0.5 ? 0.06 + 0.05 * aSeed.x : 0.012 + 0.01 * aSeed.y);
  p.y = mod(p.y + box.y * 0.5 + tt * box.y, box.y) - box.y * 0.5;
  p.x += sin(uTime * 0.3 + aSeed.z * 30.0) * 0.4 + uTime * 0.05;
  p.x = mod(p.x + box.x * 0.5, box.x) - box.x * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float flick = 0.6 + 0.4 * sin(uTime * (3.0 + 4.0 * aSeed.y) + aSeed.x * 50.0);
  vColor = spark > 0.5 ? vec3(1.0, 0.36, 0.08) * 1.8 * flick : vec3(0.3, 0.29, 0.31);
  float edge = smoothstep(box.y * 0.5, box.y * 0.35, abs(p.y));
  vAlpha = (spark > 0.5 ? 0.8 : 0.22 + 0.25 * aSeed.z) * edge;
  gl_PointSize = (spark > 0.5 ? 2.2 : 1.4 + 2.0 * aSeed.y) * uPixelRatio * (7.0 / -mv.z);
}
`;

const pileVert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPixelRatio;
uniform vec3 uCenter;
uniform float uScale;
uniform float uFade;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float a = aSeed.x * 6.2831853;
  float r = pow(aSeed.y, 0.75) * 1.15;
  vec3 p = vec3(cos(a) * r, 0.0, sin(a) * r * 0.6);
  p.y = 0.16 * exp(-r * r * 3.0) * (0.5 + 0.8 * aSeed.z) - 0.02;
  p = uCenter + p * uScale;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float ember = step(0.993, aSeed.w) * (0.5 + 0.5 * sin(uTime * 2.0 + aSeed.z * 40.0));
  vec3 ash = vec3(0.13, 0.125, 0.13) * (0.25 + 0.9 * aSeed.z) * (1.0 - 0.5 * smoothstep(0.3, 1.1, r));
  vColor = mix(ash, vec3(1.0, 0.33, 0.07) * 2.0, ember);
  vAlpha = uFade * (1.0 - smoothstep(0.8, 1.25, r));
  gl_PointSize = (1.5 + 1.5 * aSeed.z) * uPixelRatio * (7.0 / -mv.z);
}
`;

const dotFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.1, d));
}
`;

function seeds(n) {
  const a = new Float32Array(n * 4);
  for (let i = 0; i < a.length; i++) a[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(a, 4));
  return g;
}

export class Atmosphere {
  constructor(pixelRatio, mobile) {
    this.group = new THREE.Group();
    this.time = { value: 0 };
    const pr = { value: pixelRatio };

    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: backdropVert, fragmentShader: backdropFrag,
        uniforms: {
          uTime: this.time, uAspect: { value: new THREE.Vector2(1, 1) },
          uGlow: { value: new THREE.Vector2(0.6, 0.45) }, uGlowAmt: { value: 1 },
        },
        depthWrite: false, depthTest: false,
      }),
    );
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -10;
    this.group.add(this.backdrop);

    const motes = new THREE.Points(seeds(mobile ? 1600 : 3200), new THREE.ShaderMaterial({
      vertexShader: motesVert, fragmentShader: dotFrag,
      uniforms: { uTime: this.time, uPixelRatio: pr },
      transparent: true, depthWrite: false,
    }));
    motes.frustumCulled = false;
    this.group.add(motes);

    this.pileUniforms = {
      uTime: this.time, uPixelRatio: pr,
      uCenter: { value: new THREE.Vector3() }, uScale: { value: 1 }, uFade: { value: 1 },
    };
    const pile = new THREE.Points(seeds(mobile ? 12000 : 26000), new THREE.ShaderMaterial({
      vertexShader: pileVert, fragmentShader: dotFrag,
      uniforms: this.pileUniforms, transparent: true, depthWrite: false,
    }));
    pile.frustumCulled = false;
    this.group.add(pile);
    this.pixelRatio = pr;
  }

  setAspect(w, h) {
    const a = w / h;
    this.backdrop.material.uniforms.uAspect.value.set(a > 1 ? a : 1, a > 1 ? 1 : 1 / a);
  }
}
