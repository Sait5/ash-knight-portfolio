// Target shapes for the ash: point clouds sampled from the knight in Blender
// (tools/export_points.py) and text sampled from a canvas.
import * as THREE from 'three';

const KIND_TEXT = 4;

/** Loads the quantised clouds written by export_points.py. */
export async function loadClouds(base, names) {
  const meta = await (await fetch(`${base}/points.json`)).json();
  const n = meta.count;
  const out = {};
  await Promise.all(names.map(async (name) => {
    const buf = await (await fetch(`${base}/${name}.bin`)).arrayBuffer();
    const q = new Int16Array(buf, 0, n * 3);
    const nq = new Int8Array(buf, n * 6, n * 3);
    const lq = new Uint8Array(buf, n * 9, n);
    const kq = new Uint8Array(buf, n * 10, n);
    const { min, max } = meta[name];
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) {
      const a = i % 3;
      pos[i] = ((q[i] + 32768) / 65535) * (max[a] - min[a]) + min[a];
      nrm[i] = nq[i] / 127;
    }
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = lq[i] / 255;
    out[name] = { count: n, pos, nrm, lum, kind: kq };
  }));
  return out;
}

/** Samples `count` points inside the glyphs of `text`; width 1, centred. */
export function textCloud(text, font, count) {
  const W = 2048, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let px = 300;
  g.font = font.replace('{px}', px);
  const fit = (W * 0.94) / g.measureText(text).width;
  if (fit < 1) { px = Math.floor(px * fit); g.font = font.replace('{px}', px); }
  g.fillText(text, W / 2, H / 2);
  const data = g.getImageData(0, 0, W, H).data;
  const cells = [];
  let minX = W, maxX = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] > 128) {
        cells.push(x, y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  const span = Math.max(1, maxX - minX);
  const cx = (minX + maxX) / 2;
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const lum = new Float32Array(count);
  const kind = new Uint8Array(count).fill(KIND_TEXT);
  const cellCount = cells.length / 2;
  for (let i = 0; i < count; i++) {
    const k = Math.floor(Math.random() * cellCount) * 2;
    const x = cells[k] + Math.random(), y = cells[k + 1] + Math.random();
    pos[i * 3] = (x - cx) / span;
    pos[i * 3 + 1] = -(y - H / 2) / span;
    pos[i * 3 + 2] = (Math.random() + Math.random() - 1) * 0.012;
    // faceted normals so the letters catch the key light like carved stone
    const a = Math.random() * Math.PI * 2, r = 0.45 * Math.random();
    nrm[i * 3] = Math.cos(a) * r;
    nrm[i * 3 + 1] = Math.sin(a) * r;
    nrm[i * 3 + 2] = 1;
    lum[i] = 0.55 + 0.4 * Math.random();
  }
  return { count, pos, nrm, lum, kind };
}

/**
 * A target shape laid out in the scene, stored in two float textures
 * (position; normal + kind/lum) read by the simulation and renderer.
 */
export class Stage {
  constructor(cloud, size, count) {
    this.cloud = cloud;
    this.size = size;
    this.count = count;
    this.posData = new Float32Array(size * size * 4);
    this.infoData = new Float32Array(size * size * 4);
    this.posTex = new THREE.DataTexture(this.posData, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.infoTex = new THREE.DataTexture(this.infoData, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.pivot = new THREE.Vector3();
    this.look = 0;
  }

  /**
   * center: model-space point that lands on `offset`; rotZ in radians.
   * pivot: model-space point the shape turns around when it looks at the cursor.
   */
  layout({ scale, center, offset, rotZ = 0, pivot = center, look = 0 }) {
    const { cloud, posData, infoData, size, count } = this;
    const cz = Math.cos(rotZ), sz = Math.sin(rotZ);
    const place = (x, y, z, out, o) => {
      x -= center[0]; y -= center[1]; z -= center[2];
      out[o] = (cz * x - sz * y) * scale + offset[0];
      out[o + 1] = (sz * x + cz * y) * scale + offset[1];
      out[o + 2] = z * scale + offset[2];
    };
    const n = cloud.count;
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      if (i >= count) {
        posData[o] = 0; posData[o + 1] = -50; posData[o + 2] = 0; posData[o + 3] = 1;
        infoData[o + 2] = 1;
        continue;
      }
      const j = (i % n) * 3;
      place(cloud.pos[j], cloud.pos[j + 1], cloud.pos[j + 2], posData, o);
      posData[o + 3] = 1;
      const nx = cloud.nrm[j], ny = cloud.nrm[j + 1];
      infoData[o] = cz * nx - sz * ny;
      infoData[o + 1] = sz * nx + cz * ny;
      infoData[o + 2] = cloud.nrm[j + 2];
      infoData[o + 3] = cloud.kind[i % n] + Math.min(cloud.lum[i % n], 0.998);
    }
    const p = [0, 0, 0];
    place(pivot[0], pivot[1], pivot[2], p, 0);
    this.pivot.set(p[0], p[1], p[2]);
    this.look = look;
    this.posTex.needsUpdate = true;
    this.infoTex.needsUpdate = true;
  }
}
