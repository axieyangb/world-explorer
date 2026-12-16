// [feature/street] Main-thread street furniture renderer + road-surface highway shield decals +
// 3D overhead highway gantry signs + roadside traffic signs & street name blades.
import * as THREE from '../../vendor/three.module.js';
import { getSignalPhase } from './signals.js';
import { getDaylight } from './daylight.js';
import { setStreetWorldOrigin, DECAL_CELLS } from './street_worker.js';
import { SURFACE_UNIFORMS } from './surfaces.js'; // [street-props]
import { QUALITY } from './quality.js'; // [ui-mobile]
import { NEAR_CFG, buildNearModels, busStopGlass, patchFurnitureMaterial, FURNITURE_UNIFORMS, PropDamage, PROP_DAMAGE_CFG } from './street_props.js'; // [street-props]

const STRIDE = 5;
const SIG_STRIDE = 8;
const HEAD_STRIDE = 5;
const REFRESH_MOVE_M = 18;
const DETAIL_CULL_M = 1250; // chunk-center distance beyond which per-chunk road detail meshes are hidden
const GANTRY_CULL_M = 460;
const BLADE_CULL_M = 260;

// ---------- geometry helpers (merged, vertex-colored, non-indexed) ----------
function colored(geom, rgb, tx = 0, ty = 0, tz = 0) {
  if (geom.index) geom.computeVertexNormals();
  const g = geom.index ? geom.toNonIndexed() : geom;
  if (!g.attributes.normal) g.computeVertexNormals();
  g.translate(tx, ty, tz);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = rgb[0];
    c[i * 3 + 1] = rgb[1];
    c[i * 3 + 2] = rgb[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}

function merge(parts) {
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3);
    nrm.set(p.attributes.normal.array, o * 3);
    col.set(p.attributes.color.array, o * 3);
    o += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

function uvColored(geom, rgb, u0, v0, u1, v1, tx = 0, ty = 0, tz = 0) {
  if (geom.index) geom.computeVertexNormals();
  const g = geom.index ? geom.toNonIndexed() : geom;
  if (!g.attributes.normal) g.computeVertexNormals();
  g.translate(tx, ty, tz);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const srcUv = g.attributes.uv ? g.attributes.uv.array : null;
  for (let i = 0; i < n; i++) {
    c[i * 3] = rgb[0];
    c[i * 3 + 1] = rgb[1];
    c[i * 3 + 2] = rgb[2];
    const su = srcUv ? srcUv[i * 2] : 0.5;
    const sv = srcUv ? srcUv[i * 2 + 1] : 0.5;
    uv[i * 2] = u0 + (u1 - u0) * su;
    uv[i * 2 + 1] = v0 + (v1 - v0) * sv;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'uv') g.deleteAttribute(k);
  }
  return g;
}

function mergeUV(parts) {
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3);
    nrm.set(p.attributes.normal.array, o * 3);
    col.set(p.attributes.color.array, o * 3);
    uv.set(p.attributes.uv.array, o * 2);
    o += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeBoundingSphere();
  return g;
}

const box = (w, h, d, rgb, x, y, z) => colored(new THREE.BoxGeometry(w, h, d), rgb, x, y, z);
const cyl = (rt, rb, h, rgb, x, y, z, seg = 10) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1);
  g.computeVertexNormals();
  return colored(g, rgb, x, y + h / 2, z);
};
const cylRot = (rt, rb, h, rgb, x, y, z, rx = 0, ry = 0, rz = 0, seg = 10, open = false) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  g.computeVertexNormals();
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return colored(g, rgb, x, y, z);
};
const dome = (r, sx, sy, sz, rgb, x, y, z, ws = 12, hs = 6, th0 = 0, thL = Math.PI) => {
  const g = new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, th0, thL);
  g.computeVertexNormals();
  g.scale(sx, sy, sz);
  return colored(g, rgb, x, y, z);
};
const ring = (r, tubeR, rgb, x, y, z, rx = Math.PI / 2, ry = 0, rz = 0, seg = 12, arc = Math.PI * 2) => {
  const g = new THREE.TorusGeometry(r, tubeR, 6, seg, arc);
  g.computeVertexNormals();
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return colored(g, rgb, x, y, z);
};
function beam(x0, y0, x1, y1, t, rgb, z = 0) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const g = new THREE.CylinderGeometry(t * 0.5, t * 0.5, len, 8, 1);
  g.computeVertexNormals();
  g.rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2);
  return colored(g, rgb, (x0 + x1) / 2, (y0 + y1) / 2, z);
}

const POLE = [0.46, 0.48, 0.5];
const DARK = [0.14, 0.15, 0.16];
const HOUSING = [0.1, 0.11, 0.12];
const LENS_OFF = [0.2, 0.2, 0.2];
const STEEL = [0.58, 0.61, 0.65];
const STEEL_DARK = [0.36, 0.39, 0.43];

// ---------- CanvasTexture Drawing Helpers ----------
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawInterstateShield(ctx, cx, cy, w, h, numStr) {
  const x0 = cx - w * 0.5, y0 = cy - h * 0.5;
  ctx.save();
  // Shield silhouette path
  ctx.beginPath();
  ctx.moveTo(x0 + w * 0.08, y0 + h * 0.06);
  ctx.quadraticCurveTo(x0 + w * 0.28, y0 + h * 0.12, cx, y0 + h * 0.04);
  ctx.quadraticCurveTo(x0 + w * 0.72, y0 + h * 0.12, x0 + w * 0.92, y0 + h * 0.06);
  ctx.bezierCurveTo(x0 + w * 0.98, y0 + h * 0.45, x0 + w * 0.85, y0 + h * 0.82, cx, y0 + h * 0.97);
  ctx.bezierCurveTo(x0 + w * 0.15, y0 + h * 0.82, x0 + w * 0.02, y0 + h * 0.45, x0 + w * 0.08, y0 + h * 0.06);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.clip();

  // Blue lower body
  ctx.fillStyle = '#003f87';
  ctx.fillRect(x0, y0 + h * 0.28, w, h * 0.75);
  // Red crown
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(x0, y0, w, h * 0.30);
  // White divider line
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x0, y0 + h * 0.28, w, h * 0.04);

  // Header text
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(h * 0.11)}px "Arial Black", Impact, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('INTERSTATE', cx, y0 + h * 0.18);

  // Route number
  fitText(ctx, numStr, cx, y0 + h * 0.6, w * (numStr.length >= 3 ? 0.7 : 0.66), Math.round(h * 0.46)); // [ui-mobile] 3-digit routes fit
  ctx.restore();

  // Outer crisp white border
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0 + w * 0.08, y0 + h * 0.06);
  ctx.quadraticCurveTo(x0 + w * 0.28, y0 + h * 0.12, cx, y0 + h * 0.04);
  ctx.quadraticCurveTo(x0 + w * 0.72, y0 + h * 0.12, x0 + w * 0.92, y0 + h * 0.06);
  ctx.bezierCurveTo(x0 + w * 0.98, y0 + h * 0.45, x0 + w * 0.85, y0 + h * 0.82, cx, y0 + h * 0.97);
  ctx.bezierCurveTo(x0 + w * 0.15, y0 + h * 0.82, x0 + w * 0.02, y0 + h * 0.45, x0 + w * 0.08, y0 + h * 0.06);
  ctx.closePath();
  ctx.lineWidth = Math.max(4, w * 0.045);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}

function drawUSRouteShield(ctx, cx, cy, w, h, numStr) {
  const x0 = cx - w * 0.5, y0 = cy - h * 0.5;
  ctx.save();
  roundRectPath(ctx, x0, y0, w, h, w * 0.14);
  ctx.fillStyle = '#181a1e';
  ctx.fill();
  ctx.lineWidth = Math.max(4, w * 0.05);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Inner white shield
  roundRectPath(ctx, x0 + w * 0.08, y0 + h * 0.08, w * 0.84, h * 0.84, w * 0.12);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.fillStyle = '#111315';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * 0.22)}px "Arial Black", Impact, sans-serif`;
  ctx.fillText('US', cx, y0 + h * 0.28);
  fitText(ctx, numStr, cx, y0 + h * 0.65, w * 0.74, Math.round(h * 0.44)); // [ui-mobile]
  ctx.restore();
}

function drawStateShield(ctx, cx, cy, w, h, label, numStr, bg = '#006b3f') {
  const x0 = cx - w * 0.5, y0 = cy - h * 0.5;
  ctx.save();
  roundRectPath(ctx, x0, y0, w, h, w * 0.22);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = Math.max(5, w * 0.055);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, label, cx, y0 + h * 0.27, w * 0.8, Math.round(h * 0.16), 'bold'); // [ui-mobile] fit long labels / numbers
  fitText(ctx, numStr, cx, y0 + h * 0.66, w * 0.82, Math.round(h * 0.46));
  ctx.restore();
}

function drawForwardArrow(ctx, cx, yTop, yBot, w, color = '#ffffff') {
  ctx.save();
  ctx.fillStyle = color;
  const headH = (yBot - yTop) * 0.46;
  const shaftW = w * 0.34;
  ctx.beginPath();
  ctx.moveTo(cx, yTop);
  ctx.lineTo(cx + w * 0.5, yTop + headH);
  ctx.lineTo(cx + shaftW * 0.5, yTop + headH);
  ctx.lineTo(cx + shaftW * 0.5, yBot);
  ctx.lineTo(cx - shaftW * 0.5, yBot);
  ctx.lineTo(cx - shaftW * 0.5, yTop + headH);
  ctx.lineTo(cx - w * 0.5, yTop + headH);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}


// ── [ui-mobile] Route shields from the way's own OSM ref ──────────────────────────────────────────────
// Style by ref + region: US Interstate / US route / state, European E-road, UK M / A / B, French / German
// A N D B, Japanese national route, Chinese G / S, and a plain generic plate for anything else.
function shieldStyle(ref, region) {
  const u = String(ref || '').toUpperCase().replace(/\s+/g, ' ').trim();
  let m;
  if ((m = u.match(/^I[- ]?(\d{1,3}[A-Z]?)\b/))) return { kind: 'interstate', num: m[1] };
  if ((m = u.match(/^US[- ]?(\d{1,3}[A-Z]?)\b/))) return { kind: 'us', num: m[1] };
  if ((m = u.match(/^E[- ]?(\d{1,3})\b/))) return { kind: 'plate', text: `E ${m[1]}`, bg: '#00873c', fg: '#fff' };
  if (region === 'us' && (m = u.match(/^(CA|SR|[A-Z]{2})[- ]?(\d{1,4}[A-Z]?)\b/))) {
    if (m[1] === 'CA') return { kind: 'state', label: 'CALIFORNIA', num: m[2], bg: '#006b3f' };
    return { kind: 'plate', text: m[2], label: m[1] === 'SR' ? 'STATE' : m[1], bg: '#fff', fg: '#111', border: '#111', round: true };
  }
  if (region === 'uk') {
    if ((m = u.match(/^M ?(\d{1,3})\b/))) return { kind: 'plate', text: `M${m[1]}`, bg: '#1d5aa8', fg: '#fff' };
    if ((m = u.match(/^A ?(\d{1,4})(\(M\))?/))) return { kind: 'plate', text: `A${m[1]}${m[2] || ''}`, bg: '#00703c', fg: '#ffd200' };
    if ((m = u.match(/^B ?(\d{1,4})\b/))) return { kind: 'plate', text: `B${m[1]}`, bg: '#fff', fg: '#111', border: '#111' };
  }
  if (region === 'eu') {
    if ((m = u.match(/^A ?(\d{1,3})\b/))) return { kind: 'plate', text: `A ${m[1]}`, bg: '#1d5aa8', fg: '#fff' };
    if ((m = u.match(/^N ?(\d{1,4})\b/))) return { kind: 'plate', text: `N ${m[1]}`, bg: '#c8102e', fg: '#fff' };
    if ((m = u.match(/^([BD]) ?(\d{1,4})\b/))) return { kind: 'plate', text: `${m[1]} ${m[2]}`, bg: '#f6c700', fg: '#111', border: '#111' };
  }
  if (region === 'jp') {
    if ((m = u.match(/^(?:国道)?(\d{1,3})(?:号)?$/))) return { kind: 'jpRoute', num: m[1] };
    if ((m = u.match(/^C ?(\d)\b/))) return { kind: 'plate', text: `C${m[1]}`, bg: '#00873c', fg: '#fff' };
  }
  if (region === 'cn') {
    if ((m = u.match(/^G ?(\d{1,2})\b/))) return { kind: 'plate', text: `G${m[1]}`, bg: '#00873c', fg: '#fff', band: '#c8102e' };
    if ((m = u.match(/^G ?(\d{3})\b/))) return { kind: 'plate', text: `G${m[1]}`, bg: '#c8102e', fg: '#fff' };
    if ((m = u.match(/^S ?(\d{1,3})\b/))) return { kind: 'plate', text: `S${m[1]}`, bg: '#f6c700', fg: '#111', border: '#111' };
  }
  const text = u.split(/[;,]/)[0].slice(0, 7);
  return text ? { kind: 'plate', text, bg: '#fff', fg: '#111', border: '#111' } : null;
}

// Text that shrinks to fit maxW.
function fitText(ctx, text, x, y, maxW, px, weight = 900) {
  let size = px;
  ctx.font = `${weight} ${size}px "Arial Black", Impact, sans-serif`;
  const w = ctx.measureText(text).width;
  if (w > maxW) { size = Math.max(10, Math.floor(size * maxW / w)); ctx.font = `${weight} ${size}px "Arial Black", Impact, sans-serif`; }
  ctx.fillText(text, x, y);
}

function drawPlateShield(ctx, cx, cy, w, h, st) {
  const x0 = cx - w / 2, y0 = cy - h / 2;
  ctx.save();
  roundRectPath(ctx, x0, y0, w, h, st.round ? h * 0.45 : w * 0.1);
  ctx.fillStyle = st.bg;
  ctx.fill();
  ctx.lineWidth = Math.max(4, w * 0.045);
  ctx.strokeStyle = st.border || '#ffffff';
  ctx.stroke();
  ctx.clip();
  let top = y0;
  if (st.band) { ctx.fillStyle = st.band; ctx.fillRect(x0, y0, w, h * 0.24); top = y0 + h * 0.24; }
  ctx.fillStyle = st.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (st.label) {
    ctx.font = `bold ${Math.round(h * 0.17)}px "Arial Black", sans-serif`;
    ctx.fillText(st.label, cx, y0 + h * 0.24);
    fitText(ctx, st.text, cx, y0 + h * 0.64, w * 0.8, Math.round(h * 0.46));
  } else {
    fitText(ctx, st.text, cx, (top + y0 + h) / 2 + h * 0.02, w * 0.84, Math.round(h * 0.5));
  }
  ctx.restore();
}

function drawJpRouteShield(ctx, cx, cy, w, h, num) {
  // Inverted rounded pentagon, blue with a white rim (国道 national route marker).
  const x0 = cx - w / 2, y0 = cy - h / 2;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0 + w * 0.06, y0 + h * 0.04);
  ctx.lineTo(x0 + w * 0.94, y0 + h * 0.04);
  ctx.lineTo(x0 + w * 0.94, y0 + h * 0.58);
  ctx.quadraticCurveTo(x0 + w * 0.9, y0 + h * 0.8, cx, y0 + h * 0.97);
  ctx.quadraticCurveTo(x0 + w * 0.1, y0 + h * 0.8, x0 + w * 0.06, y0 + h * 0.58);
  ctx.closePath();
  ctx.fillStyle = '#1d4fa0';
  ctx.fill();
  ctx.lineWidth = Math.max(4, w * 0.045);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(h * 0.15)}px "Hiragino Sans", "Noto Sans CJK JP", sans-serif`;
  ctx.fillText('国道', cx, y0 + h * 0.2);
  fitText(ctx, num, cx, y0 + h * 0.55, w * 0.7, Math.round(h * 0.42));
  ctx.restore();
}

/** Draws the shield for `ref` centred at (cx, cy) inside a w x h box. Returns false when there is nothing to draw. */
function drawRouteShield(ctx, cx, cy, w, h, ref, region) {
  const st = shieldStyle(ref, region);
  if (!st) return false;
  if (st.kind === 'interstate') drawInterstateShield(ctx, cx, cy, w, h, st.num);
  else if (st.kind === 'us') drawUSRouteShield(ctx, cx, cy, w * 0.98, h * 0.97, st.num);
  else if (st.kind === 'state') drawStateShield(ctx, cx, cy, w * 0.96, h * 0.97, st.label, st.num, st.bg);
  else if (st.kind === 'jpRoute') drawJpRouteShield(ctx, cx, cy, w, h, st.num);
  else drawPlateShield(ctx, cx, cy, w, Math.min(h, w * 0.62), st);
  return true;
}

// Painted-on-the-road shields: one 256 px cell per distinct ref (arrow + shield), drawn on demand into a
// 2048 x 1024 atlas (32 cells). A full atlas reclaims cells no loaded chunk still uses.
const SH_COLS = 8, SH_ROWS = 4, SH_CELL = 256, SH_MAX_SLOTS = 16; // slots: distinct refs per chunk
class ShieldAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SH_COLS * SH_CELL;
    this.canvas.height = SH_ROWS * SH_CELL;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.anisotropy = 8;
    if ('colorSpace' in this.tex && THREE.SRGBColorSpace) this.tex.colorSpace = THREE.SRGBColorSpace;
    this.slots = new Map(); // key -> cell index
    this.free = [];
    for (let i = SH_COLS * SH_ROWS - 1; i >= 0; i--) this.free.push(i);
  }

  /** Cell for `key` ('region|ref'), drawing it if new; -1 if the atlas is full of cells in use. */
  cellFor(key, inUse) {
    let c = this.slots.get(key);
    if (c !== undefined) return c;
    if (!this.free.length && inUse) {
      for (const [k, cell] of this.slots) if (!inUse.has(k)) { this.slots.delete(k); this.free.push(cell); }
    }
    if (!this.free.length) return -1;
    c = this.free.pop();
    const sep = key.indexOf('|');
    const region = key.slice(0, sep), ref = key.slice(sep + 1);
    const ctx = this.ctx, ox = (c % SH_COLS) * SH_CELL, oy = Math.floor(c / SH_COLS) * SH_CELL;
    ctx.clearRect(ox, oy, SH_CELL, SH_CELL);
    drawForwardArrow(ctx, ox + 128, oy + 13, oy + 61, 58, '#f5f7fa');
    if (!drawRouteShield(ctx, ox + 128, oy + 156, 170, 165, ref, region)) ctx.clearRect(ox, oy, SH_CELL, SH_CELL);
    this.tex.needsUpdate = true;
    this.slots.set(key, c);
    return c;
  }
}

/**
 * Builds the 2048x2048 Road-Surface Decal CanvasTexture (4x4 grid of 512x512 cells).
 */
function buildRoadDecalAtlasTexture() {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S * 4;
  canvas.height = S * 4;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const cellOrigin = (idx) => [(idx & 3) * S, ((idx >> 2) & 3) * S];

  // 0: I-80 Interstate Shield + forward arrow
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_I80);
    drawForwardArrow(ctx, ox + 256, oy + 26, oy + 122, 115, '#f5f7fa');
    drawInterstateShield(ctx, ox + 256, oy + 312, 340, 330, '80');
  }
  // 1: I-280 Interstate Shield + forward arrow
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_I280);
    drawForwardArrow(ctx, ox + 256, oy + 26, oy + 122, 115, '#f5f7fa');
    drawInterstateShield(ctx, ox + 256, oy + 312, 340, 330, '280');
  }
  // 2: US 101 Highway Shield + forward arrow
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_US101);
    drawForwardArrow(ctx, ox + 256, oy + 26, oy + 122, 115, '#f5f7fa');
    drawUSRouteShield(ctx, ox + 256, oy + 312, 336, 320, '101');
  }
  // 3: CA 1 State Shield + forward arrow
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_CA1);
    drawForwardArrow(ctx, ox + 256, oy + 26, oy + 122, 115, '#f5f7fa');
    drawStateShield(ctx, ox + 256, oy + 312, 326, 320, 'CALIFORNIA', '1', '#006b3f');
  }
  // 4: I-95 Interstate Shield + forward arrow
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_I95);
    drawForwardArrow(ctx, ox + 256, oy + 26, oy + 122, 115, '#f5f7fa');
    drawInterstateShield(ctx, ox + 256, oy + 312, 340, 330, '95');
  }
  // 5: European E15 / A1 Shield
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_EU_E15);
    drawForwardArrow(ctx, ox + 256, oy + 24, oy + 118, 110, '#f5f7fa');
    drawStateShield(ctx, ox + 256, oy + 308, 350, 310, 'EUROPE', 'E 15', '#007a3d');
  }
  // 6: Asia G2 / C1 Expressway Shield
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.SHIELD_ASIA_G2);
    drawForwardArrow(ctx, ox + 256, oy + 24, oy + 118, 110, '#f5f7fa');
    drawStateShield(ctx, ox + 256, oy + 308, 340, 310, 'EXPRESSWAY', 'G 2', '#006837');
  }
  // 7 & 8: Speed Limit Roundels 80 & 50
  for (const [cell, txt] of [[DECAL_CELLS.ROUNDEL_80, '80'], [DECAL_CELLS.ROUNDEL_50, '50']]) {
    const [ox, oy] = cellOrigin(cell);
    const cx = ox + 256, cy = oy + 256;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 205, 0, Math.PI * 2);
    ctx.fillStyle = '#d81e28';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 152, 0, Math.PI * 2);
    ctx.fillStyle = '#f5f6f8';
    ctx.fill();

    ctx.fillStyle = '#141619';
    ctx.font = '900 165px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, cx, cy + 8);
    ctx.restore();
  }
  // 9: STENCIL_STOP
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.STENCIL_STOP);
    ctx.save();
    ctx.fillStyle = '#f4f6f9';
    ctx.fillRect(ox + 36, oy + 46, 440, 42);
    ctx.font = '900 156px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.scale(1.0, 1.45);
    ctx.fillText('STOP', ox + 256, (oy + 310) / 1.45);
    ctx.restore();
  }
  // 10: STENCIL_SLOW
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.STENCIL_SLOW);
    ctx.save();
    ctx.fillStyle = '#f7c824';
    ctx.fillRect(ox + 44, oy + 48, 424, 34);
    ctx.fillRect(ox + 44, oy + 430, 424, 34);
    ctx.font = '900 142px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.scale(1.0, 1.38);
    ctx.fillText('SLOW', ox + 256, (oy + 260) / 1.38);
    ctx.restore();
  }
  // 11: STENCIL_SPEED35
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.STENCIL_SPEED35);
    ctx.save();
    ctx.fillStyle = '#f4f6f9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 102px "Arial Black", Impact, sans-serif';
    ctx.fillText('SPEED', ox + 256, oy + 148);
    ctx.fillStyle = '#f7c824';
    ctx.font = '900 205px "Arial Black", Impact, sans-serif';
    ctx.fillText('35', ox + 256, oy + 348);
    ctx.restore();
  }
  // 12 & 13: STENCIL_ONLY_LEFT & STENCIL_ONLY_RIGHT
  for (const [cell, dir] of [[DECAL_CELLS.STENCIL_ONLY_LEFT, -1], [DECAL_CELLS.STENCIL_ONLY_RIGHT, 1]]) {
    const [ox, oy] = cellOrigin(cell);
    ctx.save();
    ctx.fillStyle = '#f4f6f9';
    ctx.strokeStyle = '#f4f6f9';
    const cx = ox + 256;
    // Vertical stem curving into turn arrow
    ctx.lineWidth = 44;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(cx - dir * 32, oy + 265);
    ctx.lineTo(cx - dir * 32, oy + 165);
    ctx.quadraticCurveTo(cx - dir * 32, oy + 96, cx + dir * 48, oy + 96);
    ctx.lineTo(cx + dir * 92, oy + 96);
    ctx.stroke();
    // Arrowhead
    ctx.beginPath();
    ctx.moveTo(cx + dir * 185, oy + 96);
    ctx.lineTo(cx + dir * 78, oy + 34);
    ctx.lineTo(cx + dir * 78, oy + 158);
    ctx.closePath();
    ctx.fill();
    // "ONLY" text below
    ctx.font = '900 124px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ONLY', cx, oy + 392);
    ctx.restore();
  }
  // 14: STENCIL_ARROW_STRAIGHT
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.STENCIL_ARROW_STRAIGHT);
    drawForwardArrow(ctx, ox + 256, oy + 42, oy + 468, 195, '#f4f6f9');
  }
  // 15: STENCIL_ARROW_COMBO (Straight + Right Turn Arrow)
  {
    const [ox, oy] = cellOrigin(DECAL_CELLS.STENCIL_ARROW_COMBO);
    drawForwardArrow(ctx, ox + 210, oy + 44, oy + 468, 165, '#f4f6f9');
    ctx.save();
    ctx.fillStyle = '#f4f6f9';
    ctx.strokeStyle = '#f4f6f9';
    ctx.lineWidth = 40;
    ctx.beginPath();
    ctx.moveTo(ox + 210, oy + 320);
    ctx.quadraticCurveTo(ox + 290, oy + 230, ox + 365, oy + 230);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ox + 455, oy + 230);
    ctx.lineTo(ox + 355, oy + 168);
    ctx.lineTo(ox + 355, oy + 292);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the 2048x1024 Roadside Traffic Sign CanvasTexture Atlas (4x2 grid of 512x512 cells).
 * Cells:
 *   0: Red Octagon STOP
 *   1: US SPEED LIMIT 35 (white rectangle)
 *   2: US SPEED LIMIT 25 (white rectangle)
 *   3: Circular Red-Bordered 50
 *   4: Circular Red-Bordered 60
 *   5: Yellow Diamond Pedestrian Crossing Warning
 *   6: Yellow Diamond Curve Warning
 *   7: Solid White Swatch (for vertex-colored steel posts/brackets)
 */
function buildTrafficSignAtlasTexture() {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S * 4;
  canvas.height = S * 2;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const cellOrigin = (idx) => [(idx & 3) * S, ((idx >> 2) & 1) * S];

  // Cell 0: Red Octagon STOP Sign
  {
    const [ox, oy] = cellOrigin(0);
    const cx = ox + 256, cy = oy + 256;
    const drawOct = (r) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    ctx.save();
    drawOct(242);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    drawOct(224);
    ctx.fillStyle = '#c8102e';
    ctx.fill();
    drawOct(208);
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 134px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', cx, cy + 6);
    ctx.restore();
  }

  // Cells 1 & 2: US Rectangular SPEED LIMIT 35 / 25
  for (const [idx, mph] of [[1, '35'], [2, '25']]) {
    const [ox, oy] = cellOrigin(idx);
    ctx.save();
    roundRectPath(ctx, ox + 56, oy + 18, 400, 476, 36);
    ctx.fillStyle = '#f6f7f9';
    ctx.fill();
    roundRectPath(ctx, ox + 72, oy + 34, 368, 444, 26);
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#141618';
    ctx.stroke();

    ctx.fillStyle = '#141618';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 72px "Arial Black", sans-serif';
    ctx.fillText('SPEED', ox + 256, oy + 112);
    ctx.font = '900 68px "Arial Black", sans-serif';
    ctx.fillText('LIMIT', ox + 256, oy + 190);
    ctx.font = '900 205px "Arial Black", Impact, sans-serif';
    ctx.fillText(mph, ox + 256, oy + 356);
    ctx.restore();
  }

  // Cells 3 & 4: Intl Circular Red-Bordered Speed Limit 50 & 60
  for (const [idx, kph] of [[3, '50'], [4, '60']]) {
    const [ox, oy] = cellOrigin(idx);
    const cx = ox + 256, cy = oy + 256;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 236, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 226, 0, Math.PI * 2);
    ctx.fillStyle = '#d81920';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 166, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f9fa';
    ctx.fill();

    ctx.fillStyle = '#121417';
    ctx.font = '900 182px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(kph, cx, cy + 8);
    ctx.restore();
  }

  // Cells 5 & 6: Yellow Diamond Warning Signs (Pedestrian Crossing & Curve Ahead)
  for (const [idx, kind] of [[5, 'ped'], [6, 'curve']]) {
    const [ox, oy] = cellOrigin(idx);
    const cx = ox + 256, cy = oy + 256;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    roundRectPath(ctx, -168, -168, 336, 336, 26);
    ctx.fillStyle = '#f7b500';
    ctx.fill();
    roundRectPath(ctx, -150, -150, 300, 300, 18);
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#141517';
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#141517';
    ctx.strokeStyle = '#141517';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (kind === 'ped') {
      // Head
      ctx.beginPath();
      ctx.arc(cx, cy - 86, 26, 0, Math.PI * 2);
      ctx.fill();
      // Torso + walking legs + arms
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 52);
      ctx.lineTo(cx - 6, cy + 16);
      ctx.lineTo(cx - 48, cy + 92);
      ctx.moveTo(cx - 6, cy + 16);
      ctx.lineTo(cx + 42, cy + 92);
      ctx.moveTo(cx - 52, cy - 8);
      ctx.lineTo(cx + 48, cy - 24);
      ctx.stroke();
      // Crosswalk dashes
      ctx.lineWidth = 10;
      for (let k = -80; k <= 80; k += 40) {
        ctx.fillRect(cx + k - 12, cy + 108, 24, 12);
      }
    } else {
      // Sweeping curve warning arrow
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.moveTo(cx - 36, cy + 105);
      ctx.lineTo(cx - 36, cy + 10);
      ctx.quadraticCurveTo(cx - 36, cy - 68, cx + 52, cy - 68);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + 112, cy - 68);
      ctx.lineTo(cx + 34, cy - 122);
      ctx.lineTo(cx + 34, cy - 14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Cell 7: Solid white swatch (for steel posts / brackets using vertexColors)
  {
    const [ox, oy] = cellOrigin(7);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox, oy, S, S);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a 512x256 CanvasTexture for an Overhead Highway Gantry Guide Sign Panel.
 */
// Sign textures cached per text (LRU). 64 is ~4x the most seen on screen at once (dense Tokyo/Paris).
const SIGN_MAT_CACHE_MAX = 64;

function buildGantryPanelTexture(region, isMotorway, refStr, mainText, subText, exitStr, isExitPanel = false) {
  const W = 512, H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Reflective highway green (or EU motorway blue)
  const bg = (region === 'eu' && isMotorway) ? '#004696' : '#00593f';
  ctx.fillStyle = '#1b2024';
  ctx.fillRect(0, 0, W, H);

  roundRectPath(ctx, 6, 6, W - 12, H - 12, 18);
  ctx.fillStyle = bg;
  ctx.fill();

  roundRectPath(ctx, 14, 14, W - 28, H - 28, 13);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#f4f7f9';
  ctx.stroke();

  if (isExitPanel) {
    // Top exit number tab badge
    roundRectPath(ctx, W - 188, 22, 162, 42, 8);
    ctx.fillStyle = '#00422e';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 24px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(exitStr || 'EXIT 42B', W - 107, 44);

    // Destination text
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    const title = String(mainText || 'Downtown').slice(0, 18);
    const fSize = title.length > 13 ? 38 : 44;
    ctx.font = `900 ${fSize}px "Arial Black", sans-serif`;
    ctx.fillText(title, W * 0.5, 112);

    // Yellow EXIT ONLY banner at bottom + diagonal exit arrow
    roundRectPath(ctx, 26, H - 72, W - 52, 48, 8);
    ctx.fillStyle = '#f7b500';
    ctx.fill();
    ctx.fillStyle = '#121417';
    ctx.font = '900 28px "Arial Black", sans-serif';
    ctx.fillText('EXIT   ONLY     ↗', W * 0.5, H - 47);
  } else {
    // [ui-mobile] Route shield from the way's own ref (none when the way has no ref: text moves left)
    const hasShield = Boolean(refStr) && drawRouteShield(ctx, 84, 88, 108, 106, String(refStr).trim(), region);
    const textX = hasShield ? 154 : 40;

    // Primary street / highway destination
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const primary = String(mainText || 'The Embarcadero').slice(0, 22);
    const pFont = primary.length > 17 ? 31 : primary.length > 14 ? 36 : 42;
    ctx.font = `900 ${pFont}px "Arial Black", sans-serif`;
    ctx.fillText(primary, textX, 66);

    // Secondary destination + distance
    ctx.fillStyle = '#d9ece4';
    const secondary = String(subText || 'Downtown').slice(0, 18);
    ctx.font = 'bold 28px Arial, sans-serif';
    ctx.fillText(`${secondary}   1/2 MI`, textX, 122);

    // Divider rule
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(28, 158, W - 56, 3);

    // Crisp downward lane arrows + exit arrow
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 48px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('↓          ↓          ↗', W * 0.5, 206);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a 512x128 CanvasTexture for a Green Street Name Blade Sign.
 */
function buildStreetBladeTexture(streetName) {
  const W = 512, H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  roundRectPath(ctx, 4, 8, W - 8, H - 16, 18);
  ctx.fillStyle = '#006845';
  ctx.fill();

  roundRectPath(ctx, 12, 16, W - 24, H - 32, 12);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const label = String(streetName || 'MARKET ST').toUpperCase().slice(0, 20);
  const fSize = label.length > 15 ? 40 : label.length > 11 ? 48 : 54;
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${fSize}px "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, W * 0.5, H * 0.52);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildModels() {
  const m = {};
  const LED = [0.92, 0.9, 0.84];
  const CAST = [0.07, 0.09, 0.08];
  const BRASS = [0.72, 0.58, 0.22];
  const REFL_W = [0.92, 0.92, 0.88];
  const REFL_Y = [0.86, 0.64, 0.06];

  // Generic single-arm light (JP/EU/intl major roads). Bulb at (2.3, 8.35).
  // Fluted octagonal base plinth, decorative collar rings, curved gooseneck arm + scroll strut, cobra luminaire & LED diffuser.
  m.lampArm = merge([
    cyl(0.24, 0.28, 0.08, [0.5, 0.49, 0.46], 0, 0, 0, 8),
    cyl(0.14, 0.19, 0.72, POLE, 0, 0.08, 0, 8),
    ring(0.15, 0.018, STEEL_DARK, 0, 0.8, 0),
    cyl(0.072, 0.12, 7.5, POLE, 0, 0.8, 0, 10),
    ring(0.105, 0.016, STEEL_DARK, 0, 4.2, 0),
    ring(0.082, 0.015, STEEL_DARK, 0, 7.95, 0),
    dome(0.08, 1, 0.6, 1, POLE, 0, 8.3, 0, 10, 4, 0, Math.PI / 2),
    beam(0, 7.98, 0.75, 8.38, 0.085, POLE),
    beam(0.72, 8.38, 1.95, 8.5, 0.075, POLE),
    beam(0.06, 7.55, 0.95, 8.41, 0.04, STEEL_DARK),
    dome(1, 0.44, 0.09, 0.18, DARK, 2.3, 8.44, 0, 14, 5, 0, Math.PI / 2),
    box(0.76, 0.06, 0.32, POLE, 2.3, 8.43, 0),
    box(0.6, 0.018, 0.22, LED, 2.3, 8.382, 0),
  ]);

  // US cobra-head: tall pole, fluted transformer plinth, collar rings, curved davit mast arm, cobra head & refractor lens. Bulb at (2.6, 8.75).
  const G_POLE = [0.55, 0.56, 0.55];
  m.lampCobra = merge([
    cyl(0.26, 0.3, 0.08, [0.5, 0.49, 0.46], 0, 0, 0, 8),
    cyl(0.14, 0.2, 0.74, G_POLE, 0, 0.08, 0, 8),
    ring(0.155, 0.018, STEEL_DARK, 0, 0.82, 0),
    cyl(0.082, 0.13, 7.85, G_POLE, 0, 0.82, 0, 10),
    ring(0.115, 0.016, STEEL_DARK, 0, 4.6, 0),
    ring(0.092, 0.016, STEEL_DARK, 0, 8.15, 0),
    dome(0.09, 1, 0.6, 1, G_POLE, 0, 8.67, 0, 10, 4, 0, Math.PI / 2),
    beam(0, 8.2, 0.9, 8.86, 0.09, G_POLE),
    beam(0.88, 8.86, 2.2, 8.99, 0.08, G_POLE),
    beam(0.08, 7.75, 1.35, 8.9, 0.042, STEEL_DARK),
    dome(1, 0.58, 0.16, 0.24, [0.42, 0.44, 0.45], 2.66, 8.82, 0, 14, 5, 0, Math.PI / 2),
    box(0.96, 0.05, 0.38, [0.48, 0.5, 0.5], 2.64, 8.81, 0),
    dome(1, 0.42, 0.075, 0.18, LED, 2.66, 8.79, 0, 12, 4, Math.PI / 2, Math.PI / 2),
    cyl(0.035, 0.035, 0.06, DARK, 2.48, 8.96, 0, 8),
  ]);

  // Chinese boulevard double-arm light. Bulbs at (+-2.4, 9.85).
  const B_POLE = [0.62, 0.64, 0.66];
  m.lampDouble = merge([
    cyl(0.34, 0.38, 0.1, [0.5, 0.49, 0.46], 0, 0, 0, 10),
    cyl(0.17, 0.25, 0.98, [0.5, 0.52, 0.54], 0, 0.1, 0, 10),
    ring(0.185, 0.02, STEEL_DARK, 0, 1.08, 0),
    cyl(0.1, 0.16, 8.7, B_POLE, 0, 1.08, 0, 12),
    ring(0.135, 0.018, STEEL_DARK, 0, 5.2, 0),
    ring(0.11, 0.018, STEEL_DARK, 0, 9.25, 0),
    dome(0.12, 1, 0.7, 1, B_POLE, 0, 9.78, 0, 10, 4, 0, Math.PI / 2),
    cyl(0.02, 0.045, 0.24, BRASS, 0, 9.85, 0, 8),
    beam(0, 9.25, 1.25, 9.94, 0.09, B_POLE),
    beam(1.22, 9.94, 2.1, 10.04, 0.078, B_POLE),
    beam(0, 8.88, 0.95, 9.86, 0.045, STEEL_DARK),
    beam(0, 9.25, -1.25, 9.94, 0.09, B_POLE),
    beam(-1.22, 9.94, -2.1, 10.04, 0.078, B_POLE),
    beam(0, 8.88, -0.95, 9.86, 0.045, STEEL_DARK),
    dome(1, 0.46, 0.1, 0.19, [0.3, 0.32, 0.34], 2.42, 9.95, 0, 12, 4, 0, Math.PI / 2),
    box(0.84, 0.06, 0.35, B_POLE, 2.42, 9.93, 0),
    box(0.64, 0.018, 0.24, LED, 2.42, 9.88, 0),
    dome(1, 0.46, 0.1, 0.19, [0.3, 0.32, 0.34], -2.42, 9.95, 0, 12, 4, 0, Math.PI / 2),
    box(0.84, 0.06, 0.35, B_POLE, -2.42, 9.93, 0),
    box(0.64, 0.018, 0.24, LED, -2.42, 9.88, 0),
  ]);

  // European post-top lantern (residential). Glass at y 3.6..4.1.
  m.lampPost = merge([
    cyl(0.22, 0.25, 0.08, CAST, 0, 0, 0, 8),
    cyl(0.11, 0.17, 0.78, CAST, 0, 0.08, 0, 8),
    ring(0.12, 0.018, CAST, 0, 0.86, 0),
    cyl(0.052, 0.075, 2.74, CAST, 0, 0.86, 0, 10),
    ring(0.078, 0.016, CAST, 0, 1.6, 0),
    ring(0.075, 0.016, CAST, 0, 3.1, 0),
    cylRot(0.014, 0.014, 0.44, CAST, 0, 3.02, 0, Math.PI / 2, 0, 0, 8),
    box(0.4, 0.035, 0.4, CAST, 0, 3.61, 0),
    box(0.028, 0.48, 0.028, CAST, 0.17, 3.85, 0.17),
    box(0.028, 0.48, 0.028, CAST, 0.17, 3.85, -0.17),
    box(0.028, 0.48, 0.028, CAST, -0.17, 3.85, 0.17),
    box(0.028, 0.48, 0.028, CAST, -0.17, 3.85, -0.17),
    box(0.42, 0.035, 0.42, CAST, 0, 4.09, 0),
    cyl(0.025, 0.3, 0.22, CAST, 0, 4.1, 0, 4),
    dome(0.04, 1, 1, 1, BRASS, 0, 4.38, 0, 8, 5),
  ]);
  m.bulb = merge([box(0.55, 0.05, 0.26, [1, 1, 1], 0, 0, 0)]);
  m.bulbPost = merge([box(0.34, 0.46, 0.34, [1, 1, 1], 0, 0, 0)]);

  // Traffic signals: pole with anchor flange, controller cabinet, pedestrian walk/don't-walk box & crosswalk push-button box
  const TL_POLE = [0.32, 0.34, 0.36];
  m.tlPole = merge([
    cyl(0.28, 0.32, 0.08, [0.5, 0.49, 0.46], 0, 0, 0, 8),
    cyl(0.22, 0.24, 0.04, TL_POLE, 0, 0.08, 0, 8),
    cyl(0.11, 0.15, 6.65, TL_POLE, 0, 0.12, 0, 12),
    ring(0.14, 0.016, STEEL_DARK, 0, 2.4, 0),
    box(0.12, 0.36, 0.3, STEEL_DARK, 0.13, 5.92, 0),
    box(0.08, 0.14, 0.14, STEEL_DARK, 0.12, 6.62, 0),
    dome(0.115, 1, 0.6, 1, TL_POLE, 0, 6.77, 0, 10, 4, 0, Math.PI / 2),
    // Crosswalk push-button box (+X)
    box(0.08, 0.2, 0.12, REFL_Y, 0.18, 1.1, 0),
    box(0.015, 0.09, 0.09, REFL_W, 0.222, 1.14, 0),
    cylRot(0.025, 0.025, 0.03, DARK, 0.225, 1.05, 0, 0, 0, Math.PI / 2, 8),
    // Pedestrian walk/don't-walk box (+X) with visor hood
    box(0.18, 0.045, 0.045, STEEL_DARK, 0.18, 2.7, 0),
    box(0.24, 0.4, 0.36, HOUSING, 0.38, 2.7, 0),
    box(0.02, 0.3, 0.3, [0.04, 0.04, 0.05], 0.502, 2.7, 0),
    box(0.02, 0.11, 0.09, [0.95, 0.42, 0.08], 0.51, 2.78, -0.05),
    box(0.02, 0.11, 0.08, [0.82, 0.88, 0.92], 0.51, 2.61, 0.05),
    box(0.14, 0.03, 0.36, HOUSING, 0.56, 2.9, 0),
  ]);
  // Tapered signal mast arm + upper tie-rod + signal hanger clamps
  m.tlArm = merge([
    cylRot(0.07, 0.098, 0.92, TL_POLE, 0.54, 5.92, 0, 0, 0, -Math.PI / 2, 10),
    beam(0.08, 6.62, 0.58, 5.96, 0.042, STEEL_DARK),
    box(0.03, 0.22, 0.18, STEEL, 0.58, 5.92, 0),
    box(0.03, 0.22, 0.18, STEEL, 0.96, 5.92, 0),
    cyl(0.03, 0.03, 0.18, STEEL_DARK, 0.995, 5.84, 0, 8),
  ]);
  // Ribbed signal heads (vertical & horizontal) with high-contrast bordered backplates, 3 R/Y/G lenses, and tunnel sun visors
  const SIG_YEL = [0.76, 0.55, 0.05];
  const LENS_COLS = [[0.24, 0.03, 0.02], [0.28, 0.16, 0.02], [0.02, 0.18, 0.11]];
  const vParts = [
    box(0.3, 1.06, 0.39, HOUSING, 0, 0, 0),
    box(0.022, 1.28, 0.6, [0.04, 0.04, 0.05], -0.165, 0, 0),
    box(0.028, 0.045, 0.64, REFL_W, -0.165, 0.62, 0),
    box(0.028, 0.045, 0.64, REFL_W, -0.165, -0.62, 0),
    box(0.028, 1.28, 0.045, REFL_W, -0.165, 0, 0.3),
    box(0.028, 1.28, 0.045, REFL_W, -0.165, 0, -0.3),
    cyl(0.032, 0.032, 0.26, STEEL_DARK, 0, 0.53, 0, 8),
  ];
  const hParts = [
    box(0.3, 0.39, 1.06, HOUSING, 0, 0, 0),
    box(0.022, 0.6, 1.28, [0.04, 0.04, 0.05], -0.165, 0, 0),
    box(0.028, 0.045, 1.32, REFL_W, -0.165, 0.3, 0),
    box(0.028, 0.045, 1.32, REFL_W, -0.165, -0.3, 0),
    box(0.028, 0.6, 0.045, REFL_W, -0.165, 0, 0.62),
    box(0.028, 0.6, 0.045, REFL_W, -0.165, 0, -0.62),
    cyl(0.032, 0.032, 0.26, STEEL_DARK, 0, 0.195, 0, 8),
  ];
  for (const ro of [-0.33, -0.165, 0, 0.165, 0.33]) {
    vParts.push(box(0.28, 0.02, 0.41, SIG_YEL, -0.01, ro, 0));
    hParts.push(box(0.28, 0.41, 0.02, SIG_YEL, -0.01, 0, ro));
  }
  [0.33, 0, -0.33].forEach((o, idx) => {
    const lc = LENS_COLS[idx];
    const visorV = new THREE.CylinderGeometry(0.15, 0.15, 0.24, 12, 1, true, Math.PI * 0.8, Math.PI * 1.4);
    visorV.computeVertexNormals();
    visorV.rotateZ(-Math.PI / 2);
    vParts.push(
      ring(0.128, 0.016, HOUSING, 0.152, o, 0, 0, Math.PI / 2, 0, 12),
      dome(1, 0.02, 0.12, 0.12, lc, 0.145, o, 0, 12, 4),
      colored(visorV, HOUSING, 0.27, o + 0.005, 0),
    );
    const visorH = new THREE.CylinderGeometry(0.15, 0.15, 0.24, 12, 1, true, Math.PI * 0.8, Math.PI * 1.4);
    visorH.computeVertexNormals();
    visorH.rotateZ(-Math.PI / 2);
    hParts.push(
      ring(0.128, 0.016, HOUSING, 0.152, 0, -o, 0, Math.PI / 2, 0, 12),
      dome(1, 0.02, 0.12, 0.12, lc, 0.145, 0, -o, 12, 4),
      colored(visorH, HOUSING, 0.27, 0.005, -o),
    );
  });
  m.tlHeadV = merge(vParts);
  m.tlHeadH = merge(hParts);
  const lamp = new THREE.CircleGeometry(0.125, 14);
  lamp.computeVertexNormals();
  lamp.rotateY(Math.PI / 2);
  m.tlLamp = merge([colored(lamp, [1, 1, 1])]);

  // 3D Overhead Highway Gantry Support Column (height = 7.45m, bolted concrete pedestal + braced steel column)
  const gantryLegParts = [
    box(0.72, 0.65, 0.72, [0.68, 0.69, 0.67], 0, 0.32, 0),
    box(0.54, 0.05, 0.54, STEEL_DARK, 0, 0.66, 0),
    cyl(0.18, 0.22, 7.45, STEEL, 0, 0, 0, 12),
    ring(0.21, 0.022, STEEL_DARK, 0, 3.8, 0),
    box(0.46, 0.26, 0.76, STEEL_DARK, 0, 7.38, 0),
    beam(0, 5.5, 0.98, 6.82, 0.14, STEEL_DARK),
    beam(0, 6.2, 0.58, 6.82, 0.09, STEEL),
  ];
  for (const [bx, bz] of [[-0.2, -0.2], [-0.2, 0.2], [0.2, -0.2], [0.2, 0.2]]) {
    gantryLegParts.push(cyl(0.024, 0.024, 0.08, STEEL_DARK, bx, 0.68, bz, 6));
  }
  m.gantryLeg = merge(gantryLegParts);

  // 3D Overhead Highway Gantry Truss Arch (unit length [-0.5..+0.5] along X, scaled by spanW = roadWidth + 3m, clearance = 6.8m)
  const trussParts = [
    box(1.0, 0.14, 0.14, STEEL, 0, 7.42, 0.28),
    box(1.0, 0.14, 0.14, STEEL, 0, 7.42, -0.28),
    box(1.0, 0.14, 0.14, STEEL, 0, 6.72, 0.28),
    box(1.0, 0.14, 0.14, STEEL, 0, 6.72, -0.28),
    box(1.0, 0.05, 0.64, STEEL_DARK, 0, 6.66, 0),
  ];
  for (let k = -4; k <= 4; k++) {
    const xk = k * 0.11;
    trussParts.push(
      box(0.024, 0.72, 0.04, STEEL_DARK, xk, 7.07, 0.28),
      box(0.024, 0.72, 0.04, STEEL_DARK, xk, 7.07, -0.28),
      box(0.024, 0.04, 0.58, STEEL_DARK, xk, 7.42, 0),
      box(0.024, 0.04, 0.58, STEEL_DARK, xk, 6.72, 0),
    );
    if (k < 4) {
      const xn = (k + 1) * 0.11;
      trussParts.push(
        beam(xk, 6.74, xn, 7.4, 0.028, STEEL_DARK, 0.28),
        beam(xk, 7.4, xn, 6.74, 0.028, STEEL_DARK, -0.28),
      );
    }
  }
  m.gantryTruss = merge(trussParts);

  // Intersection Street Name Blade Sign Post (fluted base plinth, decorative rings, finial ball cap)
  m.bladePost = merge([
    cyl(0.14, 0.16, 0.05, STEEL_DARK, 0, 0, 0, 8),
    cyl(0.08, 0.12, 0.42, STEEL_DARK, 0, 0.05, 0, 8),
    ring(0.085, 0.015, STEEL, 0, 0.47, 0),
    cyl(0.048, 0.065, 2.72, STEEL, 0, 0.47, 0, 10),
    ring(0.062, 0.014, STEEL_DARK, 0, 2.86, 0),
    cyl(0.072, 0.072, 0.09, STEEL_DARK, 0, 3.15, 0, 10),
    dome(0.058, 1, 1, 1, BRASS, 0, 3.27, 0, 10, 5),
  ]);

  // Bus stop shelter: arched tempered-glass canopy, rear windbreak panels with mullions, illuminated ad lightbox, wooden slat bench, route totem
  const frame = [0.3, 0.32, 0.35];
  const glass = [0.55, 0.68, 0.74];
  const canopyArc = new THREE.CylinderGeometry(3.2, 3.2, 4.7, 18, 1, true, -0.3, 0.6);
  canopyArc.computeVertexNormals();
  canopyArc.rotateX(Math.PI / 2);
  canopyArc.rotateZ(Math.PI / 2);
  const busStopParts = [
    colored(canopyArc, [0.85, 0.86, 0.88], -0.06, 2.56 - 3.2, 0),
    box(0.09, 0.1, 4.56, frame, -0.72, 2.48, 0),
    box(0.09, 0.1, 4.56, frame, 0.6, 2.48, 0),
    box(0.03, 1.96, 4.28, glass, -0.72, 1.22, 0),
    box(1.24, 1.96, 0.03, glass, -0.06, 1.22, 2.18),
    cyl(0.048, 0.048, 2.5, frame, -0.72, 0, -2.2, 10),
    cyl(0.048, 0.048, 2.5, frame, -0.72, 0, 2.2, 10),
    cyl(0.048, 0.048, 2.5, frame, 0.6, 0, -2.2, 10),
    cyl(0.048, 0.048, 2.5, frame, 0.6, 0, 2.2, 10),
    // Rear window mullions
    box(0.045, 2.0, 0.045, frame, -0.72, 1.22, -1.45),
    box(0.045, 2.0, 0.045, frame, -0.72, 1.22, -0.72),
    box(0.045, 2.0, 0.045, frame, -0.72, 1.22, 0),
    box(0.045, 2.0, 0.045, frame, -0.72, 1.22, 0.72),
    box(0.045, 2.0, 0.045, frame, -0.72, 1.22, 1.45),
    // Illuminated double-sided ad lightbox at -Z
    box(1.26, 1.88, 0.14, frame, -0.08, 1.3, -2.25),
    box(1.1, 1.7, 0.16, [0.95, 0.94, 0.88], -0.08, 1.3, -2.25),
    // Contoured wooden slat bench & brackets
    box(0.16, 0.035, 2.1, [0.48, 0.32, 0.18], -0.38, 0.47, 0.62),
    box(0.16, 0.035, 2.1, [0.42, 0.27, 0.15], -0.56, 0.47, 0.62),
    box(0.03, 0.18, 2.1, [0.48, 0.32, 0.18], -0.68, 0.66, 0.62),
    box(0.36, 0.05, 0.05, frame, -0.5, 0.42, -0.22),
    box(0.36, 0.05, 0.05, frame, -0.5, 0.42, 1.46),
    // Curbside bus route totem sign
    cyl(0.042, 0.046, 2.9, STEEL, 0.75, 0, -2.6, 10),
    box(0.07, 0.52, 0.56, [0.06, 0.24, 0.58], 0.75, 2.52, -2.6),
    box(0.08, 0.14, 0.44, REFL_W, 0.75, 2.62, -2.6),
    box(0.05, 0.5, 0.32, REFL_W, 0.75, 1.6, -2.6),
  ];
  m.busStop = merge(busStopParts);

  // Park/street bench: curved wooden slat seat & backrest on ornate cast-iron scroll armrests
  const wood1 = [0.52, 0.34, 0.2];
  const wood2 = [0.44, 0.28, 0.16];
  const benchParts = [
    cylRot(0.018, 0.018, 1.72, CAST, -0.02, 0.24, 0, Math.PI / 2, 0, 0, 8),
  ];
  for (const z of [-0.84, 0, 0.84]) {
    benchParts.push(
      box(0.08, 0.45, 0.055, CAST, 0.2, 0.22, z),
      box(0.08, 0.94, 0.055, CAST, -0.26, 0.47, z),
      box(0.52, 0.055, 0.055, CAST, -0.03, 0.42, z),
    );
    if (z !== 0) {
      benchParts.push(
        box(0.36, 0.042, 0.055, CAST, 0.06, 0.63, z),
        ring(0.065, 0.016, CAST, 0.21, 0.57, z, 0, 0, 0, 12),
        ring(0.052, 0.014, CAST, -0.04, 0.55, z, 0, 0, 0, 10),
      );
    }
  }
  for (let i = 0; i < 5; i++) {
    benchParts.push(box(0.075, 0.03, 1.88, i % 2 ? wood2 : wood1, 0.18 - i * 0.09, 0.46 + (i === 1 || i === 2 ? 0.012 : 0), 0));
  }
  for (let i = 0; i < 3; i++) {
    benchParts.push(box(0.03, 0.09, 1.88, i % 2 ? wood1 : wood2, -0.23 - i * 0.03, 0.6 + i * 0.13, 0));
  }
  m.bench = merge(benchParts);

  // Bollard: bolted octagonal base flange, tapered cast-iron body, dual reflective bands, domed finial cap & chain rings
  m.bollard = merge([
    cyl(0.135, 0.145, 0.035, CAST, 0, 0, 0, 8),
    cyl(0.09, 0.105, 0.84, [0.22, 0.24, 0.26], 0, 0.035, 0, 14),
    cyl(0.095, 0.095, 0.05, REFL_W, 0, 0.72, 0, 14),
    cyl(0.095, 0.095, 0.04, REFL_Y, 0, 0.64, 0, 14),
    dome(0.092, 1, 0.75, 1, [0.22, 0.24, 0.26], 0, 0.875, 0, 14, 5, 0, Math.PI / 2),
    ring(0.024, 0.007, CAST, 0, 0.78, 0.095, 0, Math.PI / 2, 0, 8),
    ring(0.024, 0.007, CAST, 0, 0.78, -0.095, 0, Math.PI / 2, 0, 8),
  ]);

  // Fire hydrant: base flange, barrel, upper flange ring, domed bonnet, pentagon nut, 2 side hose nozzles + 1 front steamer nozzle
  const red = [0.76, 0.1, 0.08];
  const capCol = [0.78, 0.78, 0.74];
  m.hydrant = merge([
    cyl(0.175, 0.185, 0.05, red, 0, 0, 0, 12),
    cyl(0.12, 0.13, 0.46, red, 0, 0.05, 0, 14),
    cyl(0.152, 0.152, 0.05, red, 0, 0.51, 0, 14),
    dome(0.13, 1, 1.15, 1, red, 0, 0.56, 0, 14, 5, 0, Math.PI / 2),
    cyl(0.036, 0.036, 0.06, capCol, 0, 0.69, 0, 5),
    // Front pumper steamer nozzle (+X)
    cylRot(0.068, 0.072, 0.08, red, 0.14, 0.37, 0, 0, 0, -Math.PI / 2, 12),
    cylRot(0.078, 0.078, 0.038, capCol, 0.19, 0.37, 0, 0, 0, -Math.PI / 2, 12),
    cylRot(0.032, 0.032, 0.03, capCol, 0.22, 0.37, 0, 0, 0, -Math.PI / 2, 5),
    // Side 2.5" hose nozzles (+Z and -Z)
    cylRot(0.044, 0.048, 0.07, red, 0, 0.41, 0.135, Math.PI / 2, 0, 0, 10),
    cylRot(0.052, 0.052, 0.032, capCol, 0, 0.41, 0.18, Math.PI / 2, 0, 0, 10),
    cylRot(0.044, 0.048, 0.07, red, 0, 0.41, -0.135, -Math.PI / 2, 0, 0, 10),
    cylRot(0.052, 0.052, 0.032, capCol, 0, 0.41, -0.18, -Math.PI / 2, 0, 0, 10),
  ]);

  // Litter bin: stepped base plinth, slatted body with gold bands, dark inner liner, domed hood with apertures & brass stubber plate
  const binG = [0.07, 0.16, 0.11];
  m.bin = merge([
    cyl(0.28, 0.29, 0.07, binG, 0, 0, 0, 14),
    cyl(0.26, 0.245, 0.79, binG, 0, 0.07, 0, 14),
    ring(0.268, 0.015, BRASS, 0, 0.46, 0, Math.PI / 2, 0, 0, 14),
    ring(0.272, 0.015, binG, 0, 0.82, 0, Math.PI / 2, 0, 0, 14),
    dome(0.29, 1, 0.62, 1, binG, 0, 0.86, 0, 14, 5, 0, Math.PI / 2),
    box(0.52, 0.1, 0.32, [0.02, 0.02, 0.02], 0, 0.92, 0),
    cyl(0.07, 0.07, 0.016, BRASS, 0, 1.035, 0, 10),
  ]);
  return m;
}

/**
 * Builds UV-mapped 3D roadside traffic sign geometries (flanged base + steel post + cap + mounting clasps + double-sided sign face)
 * referencing cells in buildTrafficSignAtlasTexture() (4x2 grid).
 */
export function buildSignModels() {
  const sm = {};
  // Swatch UV in Cell 7 (col=3, row=1 -> u in [0.82, 0.94], v in [0.12, 0.38])
  const su0 = 0.82, sv0 = 0.12, su1 = 0.94, sv1 = 0.38;

  const makeRoadsideSign = (cellIdx, boardW, boardH, centerY = 2.55, postH = 2.85) => {
    const col = cellIdx & 3;
    const row = (cellIdx >> 2) & 1;
    const pad = 0.008;
    const u0 = (col + pad) * 0.25;
    const u1 = (col + 1 - pad) * 0.25;
    const v1 = 1.0 - (row + pad) * 0.5;
    const v0 = 1.0 - (row + 1 - pad) * 0.5;

    const frontFace = new THREE.PlaneGeometry(boardW, boardH);
    frontFace.rotateY(Math.PI / 2); // faces +X (approaching traffic)
    const backFace = new THREE.PlaneGeometry(boardW, boardH);
    backFace.rotateY(-Math.PI / 2); // faces -X

    return mergeUV([
      uvColored(new THREE.CylinderGeometry(0.044, 0.056, postH, 10, 1), STEEL, su0, sv0, su1, sv1, 0, postH * 0.5, 0),
      uvColored(new THREE.CylinderGeometry(0.12, 0.14, 0.04, 8, 1), STEEL_DARK, su0, sv0, su1, sv1, 0, 0.02, 0),
      uvColored(new THREE.BoxGeometry(0.18, 0.16, 0.18), STEEL_DARK, su0, sv0, su1, sv1, 0, 0.08, 0),
      uvColored(new THREE.CylinderGeometry(0.058, 0.058, 0.05, 10, 1), STEEL_DARK, su0, sv0, su1, sv1, 0, postH + 0.02, 0),
      uvColored(new THREE.BoxGeometry(0.105, 0.08, 0.22), STEEL_DARK, su0, sv0, su1, sv1, 0, centerY + boardH * 0.28, 0),
      uvColored(new THREE.BoxGeometry(0.105, 0.08, 0.22), STEEL_DARK, su0, sv0, su1, sv1, 0, centerY - boardH * 0.28, 0),
      uvColored(frontFace, [1, 1, 1], u0, v0, u1, v1, 0.048, centerY, 0),
      uvColored(backFace, [0.92, 0.92, 0.92], u0, v0, u1, v1, -0.048, centerY, 0),
    ]);
  };

  sm.signStop = makeRoadsideSign(0, 0.96, 0.96, 2.52, 2.82);
  sm.signSpeed35 = makeRoadsideSign(1, 0.92, 1.12, 2.58, 2.92);
  sm.signSpeed25 = makeRoadsideSign(2, 0.92, 1.12, 2.58, 2.92);
  sm.signSpeed50 = makeRoadsideSign(3, 0.96, 0.96, 2.55, 2.85);
  sm.signSpeed60 = makeRoadsideSign(4, 0.96, 0.96, 2.55, 2.85);
  sm.signWarnPed = makeRoadsideSign(5, 1.02, 1.02, 2.58, 2.88);
  sm.signWarnCurve = makeRoadsideSign(6, 1.02, 1.02, 2.58, 2.88);
  return sm;
}

// Per-type cull radius (m), capacity and whether it casts shadows
const TYPE_CFG = {
  lampArm: [450, 3000, true], lampCobra: [450, 3000, true], lampDouble: [450, 2000, true], lampPost: [300, 2000, true],
  tlPole: [450, 1500, true], tlArm: [450, 1500, true], tlHeadV: [450, 1500, false], tlHeadH: [450, 1500, false],
  gantryLeg: [480, 600, true], gantryTruss: [480, 350, true], bladePost: [280, 1200, false],
  busStop: [350, 400, true], bench: [220, 1000, false], bollard: [180, 3000, false], hydrant: [180, 1500, false],
  bin: [200, 1500, false],
};

const SIGN_TYPE_CFG = {
  signStop: [320, 1500, true],
  signSpeed35: [320, 1500, true],
  signSpeed25: [300, 1500, false],
  signSpeed50: [320, 1500, true],
  signSpeed60: [320, 1200, true],
  signWarnPed: [300, 1500, false],
  signWarnCurve: [300, 1500, false],
};

const HEAD_CULL = 450;
const PAVER_REGIONS = new Set(['eu', 'jp', 'cn', 'kr', 'intl']); // [street-props] block pavers; us / uk / au: concrete flags
const WALKER_CELL = 8;
// Physical 3D walker colliders per prop kind: radial cylinder ({ r, h }) or oriented footprint ({ hx, hz, h })
const WALKER_PROP_CFG = {
  hydrant: { r: 0.32, h: 0.95 },
  lampArm: { r: 0.24, h: 6.0 },
  lampCobra: { r: 0.24, h: 6.0 },
  lampDouble: { r: 0.26, h: 6.0 },
  lampPost: { r: 0.24, h: 4.5 },
  tlPole: { r: 0.24, h: 6.8 },
  gantryLeg: { r: 0.38, h: 6.8 },
  bladePost: { r: 0.20, h: 3.2 },
  bollard: { r: 0.20, h: 0.95 },
  bin: { r: 0.36, h: 1.05 },
  bench: { hx: 0.34, hz: 0.96, h: 0.95 },
  busStop: { hx: 0.78, hz: 2.30, h: 2.60 },
  signStop: { r: 0.20, h: 3.2 },
  signSpeed35: { r: 0.20, h: 3.2 },
  signSpeed25: { r: 0.20, h: 3.2 },
  signSpeed50: { r: 0.20, h: 3.2 },
  signSpeed60: { r: 0.20, h: 3.2 },
  signWarnPed: { r: 0.20, h: 3.2 },
  signWarnCurve: { r: 0.20, h: 3.2 },
};

const HALO_VS = `
uniform float uSize;
varying vec2 vUv;
varying vec3 vCol;
float haloHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
void main() {
  vUv = uv;
  vec3 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float led = step(0.55, haloHash(floor(wp.xz / 180.0) + 7.0));
  vCol = mix(vec3(1.0, 0.68, 0.36), vec3(0.80, 0.88, 1.0), led);
  vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float distScale = clamp(-c.z * 0.012, 0.75, 2.2);
  float hScale = wp.y < 6.0 ? 0.72 : 1.0;
  c.xy += position.xy * uSize * distScale * hScale;
  gl_Position = projectionMatrix * c;
}`;
const HALO_FS = `
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  // [night] smooth Gaussian core + soft Mie bloom skirt, fading cleanly to 0 at d = 1.0
  float edge = 1.0 - smoothstep(0.65, 1.0, d);
  float a = (exp(-d * d * 9.5) * 0.85 + exp(-d * d * 2.4) * 0.22) * edge * uIntensity;
  gl_FragColor = vec4(vCol * a, a);
}`;
// [night] glow around lit traffic-signal lamps: shares the lamps' instanceMatrix / instanceColor
const SIG_HALO_VS = `
uniform float uSize;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  vUv = uv;
  vCol = instanceColor;
  vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  c.xy += position.xy * uSize;
  c.z += 0.25; // pull toward the camera so the housing visor does not clip it
  gl_Position = projectionMatrix * c;
}`;
const SIG_HALO_FS = `
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = (pow(max(0.0, 1.0 - d * 2.2), 2.0) * 1.2 + 0.25 * pow(max(0.0, 1.0 - d), 2.5)) * uIntensity;
  gl_FragColor = vec4(vCol * a, a);
}`;
const POOL_VS = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const POOL_FS = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a = a * a * uIntensity;
  gl_FragColor = vec4(uColor * a, a);
}`;

function makeDoubleSidedSignGeom(w, h) {
  const f = new THREE.PlaneGeometry(w, h);
  f.rotateY(Math.PI / 2);
  f.translate(0.06, 0, 0);
  const b = new THREE.PlaneGeometry(w, h);
  b.rotateY(-Math.PI / 2);
  b.translate(-0.06, 0, 0);
  const g = new THREE.BufferGeometry();
  const n = f.attributes.position.count;
  const pos = new Float32Array(n * 2 * 3);
  const nrm = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  const idx = new Uint16Array(f.index.count * 2);
  pos.set(f.attributes.position.array, 0);
  pos.set(b.attributes.position.array, n * 3);
  nrm.set(f.attributes.normal.array, 0);
  nrm.set(b.attributes.normal.array, n * 3);
  uv.set(f.attributes.uv.array, 0);
  uv.set(b.attributes.uv.array, n * 2);
  idx.set(f.index.array, 0);
  for (let i = 0; i < b.index.count; i++) idx[f.index.count + i] = b.index.array[i] + n;
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

export class StreetFeatures {
  /**
   * @param {THREE.Scene} scene
   * @param {object} mats shared chunk materials (street materials are added to it; surfaces.js patches them)
   */
  constructor(scene, mats) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'street_furniture';
    scene.add(this.root);

    // Road detail materials referenced by worker payload matKeys
    this.lineMat = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -6,
    });
    this.lineMat.name = 'streetLineMat';
    this.wearMat = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.08, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4,
    });
    this.wearMat.name = 'streetWearMat';
    this.curbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0, side: THREE.DoubleSide });
    this.curbMat.name = 'streetCurbMat';

    // Road-surface highway shields & stencils decal material (y = roadY + 0.06m, polygonOffset so zero z-fighting)
    this.decalAtlasTex = buildRoadDecalAtlasTexture();
    this.decalMat = new THREE.MeshBasicMaterial({
      map: this.decalAtlasTex,
      side: THREE.DoubleSide,
      transparent: true,
      alphaTest: 0.06,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -10,
    });
    this.decalMat.name = 'streetDecalMat';
    this.shieldAtlas = new ShieldAtlas(); // [ui-mobile] route shields from OSM refs (cells drawn on demand)
    this.shieldMat = this.decalMat.clone();
    this.shieldMat.map = this.shieldAtlas.tex;
    this.shieldMat.name = 'streetShieldMat';
    this.shieldUniforms = { uShieldCells: { value: new Float32Array(SH_MAX_SLOTS).fill(-1) } };
    this.shieldMat.onBeforeCompile = (shader) => {
      shader.uniforms.uShieldCells = this.shieldUniforms.uShieldCells;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uShieldCells[${SH_MAX_SLOTS}];`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_MAP
  {
    float slot = floor(uv.x * 0.5);
    float u01 = uv.x - slot * 2.0;
    int si = int(slot);
    float cell = si < ${SH_MAX_SLOTS} ? uShieldCells[si] : -1.0;
    if (cell < 0.0) vMapUv = vec2(0.0); // clear atlas corner -> alpha-tested away
    else {
      float col = mod(cell, ${SH_COLS}.0), row = floor(cell / ${SH_COLS}.0);
      vMapUv = vec2((col + 0.004 + u01 * 0.992) / ${SH_COLS}.0, 1.0 - (row + 0.996 - uv.y * 0.992) / ${SH_ROWS}.0);
    }
  }
#endif`);
    };
    this.shieldMat.customProgramCacheKey = () => 'we-route-shields-v1';
    const noCells = this.shieldUniforms.uShieldCells.value;
    this.shieldMat.onBeforeRender = (renderer, scene, camera, geometry, object) => { // per-mesh slot table
      this.shieldUniforms.uShieldCells.value = object.userData.shieldCells || noCells;
      this.shieldMat.uniformsNeedUpdate = true;
    };

    if (mats) {
      mats.streetLineMat = this.lineMat;
      mats.streetWearMat = this.wearMat;
      mats.streetCurbMat = this.curbMat;
      mats.streetDecalMat = this.decalMat;
      mats.streetShieldMat = this.shieldMat; // [ui-mobile]
      // asphalt / paving / kerb / line-wear detail lives in surfaces.js (installSurfaceShaders) [street-props]
    }
    this.detailMats = new Set([this.lineMat, this.wearMat, this.curbMat, this.decalMat, this.shieldMat]);

    const models = buildModels();
    const furnMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.3 });
    patchFurnitureMaterial(furnMat); // [street-props]
    this.meshes = {};
    for (const [type, [cull, cap, shadow]] of Object.entries(TYPE_CFG)) {
      const mesh = new THREE.InstancedMesh(models[type], furnMat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = false;
      mesh.name = `street_${type}`;
      mesh.userData.cull = cull;
      this.meshes[type] = mesh;
      this.root.add(mesh);
    }

    // [street-props] detailed near-LOD twins (`<type>Near`), filled in _refresh for instances within NEAR_CFG range
    const nearModels = buildNearModels();
    const nearMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.3, side: THREE.DoubleSide });
    patchFurnitureMaterial(nearMat);
    this.nearOf = {};
    for (const [type, [dist, cap, shadow]] of Object.entries(NEAR_CFG)) {
      const mesh = new THREE.InstancedMesh(nearModels[type], nearMat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.name = `street_${type}Near`;
      mesh.userData.near2 = dist * dist;
      this.meshes[`${type}Near`] = mesh;
      this.nearOf[type] = mesh;
      this.root.add(mesh);
    }
    // bus shelter glazing: same matrices as busStopNear, written alongside it
    this.glassMesh = new THREE.InstancedMesh(busStopGlass(), new THREE.MeshStandardMaterial({
      color: 0xa9c4cf, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
    }), NEAR_CFG.busStop[1]);
    this.glassMesh.instanceMatrix = this.nearOf.busStop.instanceMatrix;
    this.glassMesh.count = 0;
    this.glassMesh.frustumCulled = false;
    this.glassMesh.name = 'street_busStopGlass';
    this.root.add(this.glassMesh); // [/street-props]

    // Roadside Traffic Signs InstancedMeshes (STOP, Speed Limit, Warning Diamonds)
    this.signAtlasTex = buildTrafficSignAtlasTexture();
    this.signAtlasMat = new THREE.MeshStandardMaterial({
      map: this.signAtlasTex,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.15,
      alphaTest: 0.35,
    });
    const signModels = buildSignModels();
    for (const [type, [cull, cap, shadow]] of Object.entries(SIGN_TYPE_CFG)) {
      const mesh = new THREE.InstancedMesh(signModels[type], this.signAtlasMat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = false;
      mesh.name = `street_${type}`;
      mesh.userData.cull = cull;
      this.meshes[type] = mesh;
      this.root.add(mesh);
    }

    // Dynamic Overhead Highway Gantry Guide Sign Panels & Intersection Street Name Blade Signs
    this.gantrySignGroup = new THREE.Group();
    this.gantrySignGroup.name = 'street_gantry_panels';
    this.root.add(this.gantrySignGroup);

    this.bladeSignGroup = new THREE.Group();
    this.bladeSignGroup.name = 'street_name_blades';
    this.root.add(this.bladeSignGroup);

    this._gantryMainGeom = makeDoubleSidedSignGeom(4.6, 2.25);
    this._gantryMainGeom.rotateY(-Math.PI / 2);
    this._gantryExitGeom = makeDoubleSidedSignGeom(3.3, 2.05);
    this._gantryExitGeom.rotateY(-Math.PI / 2);
    this._gantryBackBoxMain = new THREE.BoxGeometry(4.64, 2.28, 0.11);
    this._gantryBackBoxExit = new THREE.BoxGeometry(3.34, 2.08, 0.11);
    this._gantryBackMat = new THREE.MeshStandardMaterial({ color: 0x22262a, roughness: 0.5, metalness: 0.6 });
    this._bladeGeomA = makeDoubleSidedSignGeom(1.36, 0.28);
    this._bladeGeomB = makeDoubleSidedSignGeom(1.36, 0.28);
    this._bladeGeomB.rotateY(Math.PI / 2);

    this._gantryMatCache = new Map();
    this._bladeMatCache = new Map();

    // Night lighting: bulbs (emissive), halos (billboards), pools (ground decals)
    this.bulbMat = new THREE.MeshBasicMaterial({ color: 0x8a8a84, toneMapped: false });
    this.bulbs = new THREE.InstancedMesh(models.bulb, this.bulbMat, 6000);
    this.bulbsPost = new THREE.InstancedMesh(models.bulbPost, this.bulbMat, 2000);
    this.haloMat = new THREE.ShaderMaterial({
      uniforms: { uSize: { value: 6.0 }, uColor: { value: new THREE.Color(1.0, 0.78, 0.5) }, uIntensity: { value: 0 } }, // [night] 3.4 -> 6 for the bloom skirt
      vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.haloMat, 8000);
    const poolGeom = new THREE.PlaneGeometry(1, 1);
    poolGeom.rotateX(-Math.PI / 2);
    this.poolMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.66, 0.34) }, uIntensity: { value: 0 } },
      vertexShader: POOL_VS, fragmentShader: POOL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -8,
    });
    this.pools = new THREE.InstancedMesh(poolGeom, this.poolMat, 8000);
    for (const m of [this.bulbs, this.bulbsPost, this.halos, this.pools]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.visible = false;
      this.root.add(m);
    }
    this.halos.renderOrder = 3;
    this.pools.renderOrder = 2;

    // Signal lamps (per-instance color, updated every frame)
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.lamps = new THREE.InstancedMesh(models.tlLamp, this.lampMat, 1500);
    this.lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.lamps.setColorAt(0, new THREE.Color(1, 1, 1));
    this.lamps.count = 0;
    this.lamps.frustumCulled = false;
    this.root.add(this.lamps);
    // [night] signal glow sprites (same instances as the lamps)
    this.sigHaloMat = new THREE.ShaderMaterial({
      uniforms: { uSize: { value: 1.7 }, uIntensity: { value: 0 } },
      vertexShader: SIG_HALO_VS, fragmentShader: SIG_HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.sigHalos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.sigHaloMat, 1);
    this.sigHalos.instanceMatrix = this.lamps.instanceMatrix;
    this.sigHalos.instanceColor = this.lamps.instanceColor;
    this.sigHalos.count = 0;
    this.sigHalos.frustumCulled = false;
    this.sigHalos.visible = false;
    this.sigHalos.renderOrder = 3;
    this.root.add(this.sigHalos);

    this.activeSignals = [];
    this.damage = new PropDamage(); // [prop-damage] knocked-over props (persist across refreshes)
    this._hitList = []; // [prop-damage] damageable props near the camera, rebuilt each refresh
    this._walkerCells = new Map(); // 8 m spatial grid of solid ground props for walker collision
    this.lastRefresh = { x: Infinity, z: Infinity, sig: '', vis: true };
    this.stats = { instances: 0, signals: 0, heads: 0, gantries: 0, blades: 0, refreshMs: 0 };
    this._col = { green: new THREE.Color(0.15, 1.0, 0.45), yellow: new THREE.Color(1.0, 0.72, 0.05), red: new THREE.Color(1.0, 0.12, 0.08) };
    this._lightOn = -1;
  }

  _getGantryMat(region, isMotorway, refStr, mainText, subText, exitStr, isExitPanel) {
    const key = `${region}|${isMotorway}|${refStr}|${mainText}|${subText}|${exitStr}|${isExitPanel ? 1 : 0}`;
    let mat = this._gantryMatCache.get(key);
    if (mat) {
      // LRU: move to the newest end, so eviction only hits signs nobody has asked for in a while.
      this._gantryMatCache.delete(key);
      this._gantryMatCache.set(key, mat);
    } else {
      // Each panel is a 512x256 canvas texture (~0.7 MB on the GPU); at most a few are on screen at once.
      if (this._gantryMatCache.size > SIGN_MAT_CACHE_MAX) {
        const firstKey = this._gantryMatCache.keys().next().value;
        const old = this._gantryMatCache.get(firstKey);
        if (old && old.map) old.map.dispose();
        if (old) old.dispose();
        this._gantryMatCache.delete(firstKey);
      }
      const tex = buildGantryPanelTexture(region, isMotorway, refStr, mainText, subText, exitStr, isExitPanel);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0.12 });
      this._gantryMatCache.set(key, mat);
    }
    return mat;
  }

  _getBladeMat(streetName) {
    const key = String(streetName || 'MAIN ST').toUpperCase();
    let mat = this._bladeMatCache.get(key);
    if (mat) {
      this._bladeMatCache.delete(key); // LRU, as above
      this._bladeMatCache.set(key, mat);
    } else {
      // 512x128 canvas texture each; ~16 street-name blades are in view at most in dense cities.
      if (this._bladeMatCache.size > SIGN_MAT_CACHE_MAX) {
        const firstKey = this._bladeMatCache.keys().next().value;
        const old = this._bladeMatCache.get(firstKey);
        if (old && old.map) old.map.dispose();
        if (old) old.dispose();
        this._bladeMatCache.delete(firstKey);
      }
      const tex = buildStreetBladeTexture(key);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.1, alphaTest: 0.3 });
      this._bladeMatCache.set(key, mat);
    }
    return mat;
  }

  // [ui-mobile] Worker shield decals carry uv.x = slot * 2 + [0..1] into the chunk's st.shieldKeys. Each mesh gets
  // its slot -> atlas-cell table, uploaded in onBeforeRender (the geometry arrays are already released to the GPU).
  // Cells come back when no loaded chunk lists their key any more.
  _mapShields(mesh, st, loadedChunks) {
    const keys = (st && st.shieldKeys) || [];
    const cells = new Float32Array(SH_MAX_SLOTS).fill(-1);
    let inUse = null;
    for (let i = 0; i < Math.min(keys.length, SH_MAX_SLOTS); i++) {
      let c = this.shieldAtlas.cellFor(keys[i], null);
      if (c < 0) {
        if (!inUse) { inUse = new Set(); for (const g of loadedChunks.values()) for (const k of (g.userData.street && g.userData.street.shieldKeys) || []) inUse.add(k); }
        c = this.shieldAtlas.cellFor(keys[i], inUse);
      }
      cells[i] = c;
    }
    mesh.userData.shieldCells = cells;
  }

  _chunkSignature(loadedChunks) {
    let s = loadedChunks.size * 7919;
    for (const g of loadedChunks.values()) s = (s + g.id * 2654435761) % 4294967296;
    return String(s);
  }

  _refresh(cam, loadedChunks) {
    const t0 = performance.now();
    const counts = {};
    for (const k of Object.keys(this.meshes)) counts[k] = 0;
    let nBulb = 0, nBulbPost = 0, nHalo = 0, nPool = 0;
    this.activeSignals.length = 0;
    const cx = cam.x, cz = cam.z;
    const bulbArr = this.bulbs.instanceMatrix.array, bulbPostArr = this.bulbsPost.instanceMatrix.array;
    const haloArr = this.halos.instanceMatrix.array, poolArr = this.pools.instanceMatrix.array;

    // Clear dynamic sign panel groups
    while (this.gantrySignGroup.children.length > 0) this.gantrySignGroup.remove(this.gantrySignGroup.children[0]);
    while (this.bladeSignGroup.children.length > 0) this.bladeSignGroup.remove(this.bladeSignGroup.children[0]);
    let gantryCount = 0, bladeCount = 0;
    let pavD = Infinity, pavRegion = ''; // [street-props] sidewalk paving style follows the nearest chunk's region
    const dmgList = this.damage.list, hitList = this._hitList; // [prop-damage]
    for (const e of dmgList) e.slots.length = 0;
    hitList.length = 0;
    const wCells = this._walkerCells;
    wCells.clear();

    // [feature/street-detail] real OSM furniture as a pseudo chunk (world coords) + suppression of nearby procedural duplicates
    const sd = this.streetDetail && this.streetDetail.st ? this.streetDetail : null;
    const groups = sd ? [...loadedChunks.values(), sd.pseudo] : loadedChunks.values();
    for (const group of groups) {
      const st = group.userData && group.userData.street;
      const isReal = !!group.userData.realDetail;
      const sup = sd && !isReal ? sd.suppress : null; // [/feature/street-detail]
      const ox = group.userData.ox, oz = group.userData.oz;
      const chunkD = Math.hypot(ox - cx, oz - cz);
      const sg = group.userData.subGroups;
      if (sg && sg.markings) {
        for (const m of sg.markings.children) {
          if (m.material === this.shieldMat && !m.userData.shieldCells) this._mapShields(m, st, loadedChunks); // [ui-mobile]
          if (this.detailMats.has(m.material)) m.visible = chunkD < (m.material === this.wearMat ? (QUALITY.wear ? DETAIL_CULL_M - 350 : -1) : DETAIL_CULL_M); // [ui-mobile] Low drops the wear overlay
        }
      }
      if (!st || (chunkD > 1300 && !isReal)) continue;
      const region = st.region || 'us';
      if (!isReal && chunkD < pavD) { pavD = chunkD; pavRegion = region; } // [street-props]

      for (const [type, arr] of Object.entries(st.types || {})) {
        const mesh = this.meshes[type];
        if (!mesh) continue;
        const r2 = (mesh.userData.cull * QUALITY.props) ** 2; // [ui-mobile] tier scales prop draw distance
        const cap = mesh.instanceMatrix.count;
        const out = mesh.instanceMatrix.array;
        const supG = sup && sup[type]; // [feature/street-detail]
        const near = this.nearOf[type], nearKey = `${type}Near`; // [street-props]
        const near2 = near ? near.userData.near2 : -1, nearCap = near ? near.instanceMatrix.count : 0;
        for (let i = 0; i < arr.length; i += STRIDE) {
          const x = arr[i] + ox, z = arr[i + 2] + oz;
          const dx = x - cx, dz = z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 > r2) continue;
          if (supG && supG.near(x, z)) continue; // [feature/street-detail]
          const dmg = dmgList.length ? this.damage.find(type, x, z) : null; // [prop-damage]
          if (!dmg && d2 < 8100) {
            if (PROP_DAMAGE_CFG[type] || type === 'tlArm' || type === 'tlHeadV' || type === 'tlHeadH') {
              hitList.push({ type, x, y: arr[i + 1], z, rot: arr[i + 3], sx: arr[i + 4] });
            }
            const wCfg = WALKER_PROP_CFG[type];
            if (wCfg) {
              const wk = (Math.floor(x / WALKER_CELL) + 8192) * 16384 + (Math.floor(z / WALKER_CELL) + 8192);
              let bucket = wCells.get(wk);
              if (!bucket) wCells.set(wk, (bucket = []));
              bucket.push({ type, x, y: arr[i + 1], z, rot: arr[i + 3], cfg: wCfg });
            }
          }
          if (d2 < near2 && counts[nearKey] < nearCap) { // [street-props]
            const k = counts[nearKey]++;
            writeMatrix(near.instanceMatrix.array, k * 16, x, arr[i + 1], z, arr[i + 3], arr[i + 4]);
            if (dmg) this.damage.place(dmg, near, k); // [prop-damage]
            continue;
          }
          const n = counts[type];
          if (n >= cap) break;
          writeMatrix(out, n * 16, x, arr[i + 1], z, arr[i + 3], arr[i + 4]);
          if (dmg) this.damage.place(dmg, mesh, n); // [prop-damage]
          counts[type] = n + 1;
        }
      }

      // Dynamic Overhead Highway Gantry Guide Sign Panels
      const gantries = st.gantries;
      if (gantries && gantries.length > 0) {
        const gCull2 = GANTRY_CULL_M * GANTRY_CULL_M;
        for (let i = 0; i < gantries.length; i++) {
          if (gantryCount >= 48) break;
          const g = gantries[i];
          const gx = g[0] + ox, gy = g[1], gz = g[2] + oz;
          const dx = gx - cx, dz = gz - cz;
          if (dx * dx + dz * dz > gCull2) continue;
          const rot = g[3], spanW = g[4], isMoto = g[6], refStr = g[7], nameStr = g[8], dest2Str = g[9], exitStr = g[10];

          const holder = new THREE.Group();
          holder.position.set(gx, gy + 6.85, gz);
          holder.rotation.y = rot;

          const mainMat = this._getGantryMat(region, isMoto, refStr, nameStr, dest2Str, exitStr, false);
          if (spanW >= 11.8) {
            // Two overhead highway guide panels side-by-side along the truss (Main Through Panel + Exit Panel)
            const m1 = new THREE.Mesh(this._gantryMainGeom, mainMat);
            const b1 = new THREE.Mesh(this._gantryBackBoxMain, this._gantryBackMat);
            m1.position.set(-2.05, 0, 0.56);
            b1.position.set(-2.05, 0, 0.48);
            holder.add(m1, b1);

            const exitMat = this._getGantryMat(region, isMoto, refStr, dest2Str, nameStr, exitStr, true);
            const m2 = new THREE.Mesh(this._gantryExitGeom, exitMat);
            const b2 = new THREE.Mesh(this._gantryBackBoxExit, this._gantryBackMat);
            m2.position.set(2.35, 0, 0.56);
            b2.position.set(2.35, 0, 0.48);
            holder.add(m2, b2);
          } else {
            const m1 = new THREE.Mesh(this._gantryMainGeom, mainMat);
            const b1 = new THREE.Mesh(this._gantryBackBoxMain, this._gantryBackMat);
            m1.position.set(0, 0, 0.56);
            b1.position.set(0, 0, 0.48);
            holder.add(m1, b1);
          }
          this.gantrySignGroup.add(holder);
          gantryCount++;
        }
      }

      // Dynamic Intersection Green Street Name Blade Signs
      const blades = st.blades;
      if (blades && blades.length > 0) {
        const bCull2 = BLADE_CULL_M * BLADE_CULL_M;
        for (let i = 0; i < blades.length; i++) {
          if (bladeCount >= 90) break;
          const b = blades[i];
          const bx = b[0] + ox, by = b[1], bz = b[2] + oz;
          const dx = bx - cx, dz = bz - cz;
          if (dx * dx + dz * dz > bCull2) continue;
          const rot = b[3], streetA = b[4], streetB = b[5];

          const holder = new THREE.Group();
          holder.position.set(bx, by, bz);
          holder.rotation.y = rot;

          const matA = this._getBladeMat(streetA);
          const matB = this._getBladeMat(streetB);
          const meshA = new THREE.Mesh(this._bladeGeomA, matA);
          meshA.position.set(0, 0, 0);
          const meshB = new THREE.Mesh(this._bladeGeomB, matB);
          meshB.position.set(0, 0.28, 0);
          holder.add(meshA, meshB);
          this.bladeSignGroup.add(holder);
          bladeCount++;
        }
      }

      const heads = st.heads;
      if (heads) {
        const r2 = HEAD_CULL * HEAD_CULL;
        for (let i = 0; i < heads.length; i += HEAD_STRIDE) {
          const x = heads[i] + ox, y = heads[i + 1], z = heads[i + 2] + oz;
          const dx = x - cx, dz = z - cz;
          if (dx * dx + dz * dz > r2) continue;
          if (sup && sup._lamp) { // [feature/street-detail] drop bulbs of suppressed procedural lamps (test the pole position)
            const hh = y - heads[i + 4], ho = hh > 9.5 ? 2.4 : hh > 8.5 ? 2.6 : hh > 8 ? 2.3 : 0;
            if (sup._lamp.near(x - Math.cos(heads[i + 3]) * ho, z + Math.sin(heads[i + 3]) * ho)) continue;
          }
          if (dmgList.length && this.damage.lampDown(x, z, heads[i + 3], y - heads[i + 4])) continue; // [prop-damage] bulb is out
          const isPost = y - heads[i + 4] < 5;
          if (isPost) {
            if (nBulbPost < 2000) writeMatrix(bulbPostArr, nBulbPost++ * 16, x, y, z, heads[i + 3], 1);
          } else if (nBulb < 6000) writeMatrix(bulbArr, nBulb++ * 16, x, y, z, heads[i + 3], 1);
          if (nHalo < 8000) writeMatrix(haloArr, nHalo++ * 16, x, y - (isPost ? 0 : 0.1), z, 0, 1);
          if (nPool < 8000) {
            const sc = isPost ? 8 : 12;
            writeMatrixScaled(poolArr, nPool++ * 16, x, heads[i + 4] + 0.08, z, sc);
          }
        }
      }
      const sig = st.signals;
      if (sig) {
        for (let i = 0; i < sig.length; i += SIG_STRIDE) {
          const x = sig[i] + ox, z = sig[i + 2] + oz;
          const dx = x - cx, dz = z - cz;
          if (dx * dx + dz * dz > HEAD_CULL * HEAD_CULL) continue;
          if (dmgList.length && (this.damage.find('tlHeadV', x, z, 0.6) || this.damage.find('tlHeadH', x, z, 0.6))) continue; // [prop-damage]
          const nx = sig[i + 5] + ox, nz = sig[i + 6] + oz;
          this.activeSignals.push({
            x, y: sig[i + 1], z, c: Math.cos(sig[i + 3]), s: Math.sin(sig[i + 3]), axis: sig[i + 4],
            key: `${Math.round(nx)},${Math.round(nz)}`, horiz: sig[i + 7] > 0.5, phase: '',
          });
        }
      }
    }

    let total = 0;
    for (const [type, mesh] of Object.entries(this.meshes)) {
      mesh.count = counts[type];
      mesh.visible = counts[type] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      total += counts[type];
    }
    if (pavRegion) SURFACE_UNIFORMS.uPaving.value = PAVER_REGIONS.has(pavRegion) ? 1 : 0; // [street-props]
    this.glassMesh.count = counts.busStopNear; // [street-props]
    this.glassMesh.visible = counts.busStopNear > 0;
    this.bulbs.count = nBulb;
    this.bulbsPost.count = nBulbPost;
    this.halos.count = nHalo;
    this.pools.count = nPool;
    for (const m of [this.bulbs, this.bulbsPost, this.halos, this.pools]) m.instanceMatrix.needsUpdate = true;
    this.bulbs.visible = nBulb > 0;
    this.bulbsPost.visible = nBulbPost > 0;
    this._lightOn = -1;
    this.stats.instances = total;
    this.stats.heads = nHalo;
    this.stats.signals = this.activeSignals.length;
    this.stats.gantries = gantryCount;
    this.stats.blades = bladeCount;
    this.stats.refreshMs = +(performance.now() - t0).toFixed(2);
  }

  _updateSignals() {
    const sigs = this.activeSignals;
    const n = Math.min(sigs.length, this.lamps.instanceMatrix.count);
    const arr = this.lamps.instanceMatrix.array;
    let changed = false;
    for (let i = 0; i < n; i++) {
      const g = sigs[i];
      const phase = getSignalPhase(g.key, undefined, g.axis ? 'ew' : 'ns') || 'red';
      if (phase === g.phase) continue;
      g.phase = phase;
      changed = true;
      const slot = phase === 'red' ? 0.33 : phase === 'yellow' ? 0 : -0.33;
      const lx = 0.168, ly = g.horiz ? 0 : slot, lz = g.horiz ? -slot : 0;
      const wx = g.x + g.c * lx + g.s * lz;
      const wz = g.z - g.s * lx + g.c * lz;
      writeMatrix(arr, i * 16, wx, g.y + ly, wz, Math.atan2(g.s, g.c), 1);
      this.lamps.setColorAt(i, this._col[phase] || this._col.red);
    }
    if (this.lamps.count !== n) {
      this.lamps.count = n;
      changed = true;
    }
    this.sigHalos.count = n; // [night]
    if (changed) {
      this.lamps.instanceMatrix.needsUpdate = true;
      if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
    }
  }

  /** Per-frame update. Cheap unless the camera moved > REFRESH_MOVE_M or the chunk set changed. */
  update(dt, camPos, loadedChunks, layerVisibility, worldOrigin) {
    if (worldOrigin !== this._origin) {
      this._origin = worldOrigin;
      setStreetWorldOrigin(worldOrigin);
      this.damage.clear(); // [prop-damage]
    }
    const vis = !layerVisibility || layerVisibility.facilities !== false;
    this.root.visible = vis && !this._forceHidden;
    if (!vis || !loadedChunks) return;
    const sig = this._chunkSignature(loadedChunks) + (this.streetDetail ? `|sd${this.streetDetail.version}` : ''); // [feature/street-detail]
    const lr = this.lastRefresh;
    this.damage.update(dt); // [prop-damage] falling props
    if (this.damage.dirty) { this.damage.dirty = false; lr.sig = ''; } // bulbs / signal lamps of a downed prop go out
    if (sig !== lr.sig || Math.hypot(camPos.x - lr.x, camPos.z - lr.z) > REFRESH_MOVE_M) {
      lr.sig = sig;
      lr.x = camPos.x;
      lr.z = camPos.z;
      this._refresh(camPos, loadedChunks);
    }
    this._updateSignals();

    const day = getDaylight();
    const on = 1 - smooth(0.15, 0.6, day);
    const rain = SURFACE_UNIFORMS.uRain.value || 0;
    if (Math.abs(on - this._lightOn) > 0.005) {
      this._lightOn = on;
      this.bulbMat.color.setRGB(0.54 + 0.46 * on, 0.54 + 0.36 * on, 0.5 + 0.2 * on);
      FURNITURE_UNIFORMS.uFurnNight.value = on; // [street-props] lit refractors, LED panels, ad boxes
      this.poolMat.uniforms.uIntensity.value = 0.55 * on;
      this.halos.visible = on > 0.02 && this.halos.count > 0;
      this.sigHaloMat.uniforms.uIntensity.value = on; // [night]
      this.sigHalos.visible = on > 0.02;
      this.pools.visible = false; // [night] pools now light the ground through night_lights.js (shares this instanceMatrix)
    }
    this.haloMat.uniforms.uIntensity.value = on * (1.0 + 0.35 * rain);
  }

  // ---------- [prop-damage] ----------

  /** Knocks over prop `p` (a _hitList entry) toward (fx, fz); a signal pole takes its arm and head with it. */
  _knock(p, fx, fz) {
    if (p.type === 'tlArm' || p.type === 'tlHeadV' || p.type === 'tlHeadH') {
      // hit the arm / head: find the pole it hangs from
      const pole = this._hitList.find((q) => q.type === 'tlPole' && Math.abs(q.x - p.x) < 8.5 && Math.abs(q.z - p.z) < 8.5 &&
        (p.type === 'tlArm' ? Math.abs(q.x - p.x) < 0.3 && Math.abs(q.z - p.z) < 0.3 : true) && this._headOf(q, p));
      if (!pole) return false;
      p = pole;
    }
    if (p.type === 'tlPole' || p.type === 'lampArm' || p.type === 'lampCobra' || p.type === 'lampDouble') {
      // poles with a mast arm fall sideways to it, so the arm lands flat instead of spearing the road
      const px = Math.sin(p.rot), pz = Math.cos(p.rot), sg = fx * px + fz * pz < 0 ? -1 : 1;
      fx = px * sg; fz = pz * sg;
    }
    const e = this.damage.topple(p.type, p.x, p.y, p.z, fx, fz);
    if (!e) return false;
    if (p.type === 'tlPole') {
      const piv = [p.x + fx * 0.18 / (Math.hypot(fx, fz) || 1), p.y, p.z + fz * 0.18 / (Math.hypot(fx, fz) || 1)];
      for (const q of this._hitList) {
        if (q.type === 'tlArm' && Math.abs(q.x - p.x) < 0.3 && Math.abs(q.z - p.z) < 0.3) this.damage.topple('tlArm', q.x, q.y, q.z, fx, fz, piv, 'tlPole', e);
        else if ((q.type === 'tlHeadV' || q.type === 'tlHeadH') && this._headOf(p, q)) this.damage.topple(q.type, q.x, q.y, q.z, fx, fz, piv, 'tlPole', e);
      }
    }
    return true;
  }

  /** True when signal head h hangs at the end of pole's mast arm. */
  _headOf(pole, h) {
    if (h.type === 'tlArm') return true;
    for (const q of this._hitList) {
      if (q.type !== 'tlArm' || Math.abs(q.x - pole.x) > 0.3 || Math.abs(q.z - pole.z) > 0.3) continue;
      const ex = pole.x + Math.cos(q.rot) * q.sx, ez = pole.z - Math.sin(q.rot) * q.sx;
      if (Math.abs(ex - h.x) < 0.7 && Math.abs(ez - h.z) < 0.7) return true;
    }
    return false;
  }

  /**
   * Weapon impact (walker_weapons _applyImpact): explosions knock over everything in the splash radius; bullets
   * chip hit points off the first prop along the shot (from -> to) or right at the impact point.
   */
  weaponHit(from, to, splash) {
    const L = this._hitList;
    if (!L.length) return 0;
    let n = 0;
    if (splash > 0) {
      for (const p of L) {
        const dx = p.x - to.x, dz = p.z - to.z, d = Math.hypot(dx, dz);
        if (d > splash + 0.5 || to.y > p.y + 12) continue;
        if (this.damage.hit(p.type, p.x, p.z, d < splash * 0.6 ? 99 : 4) && this._knock(p, dx || Math.random() - 0.5, dz || Math.random() - 0.5)) n++;
      }
      return n;
    }
    const ox = from.x, oy = from.y + 1.4, oz = from.z, sx = to.x - ox, sy = to.y - oy, sz = to.z - oz;
    const len2 = sx * sx + sz * sz;
    let best = null, bt = 2;
    for (const p of L) {
      if (p.type === 'tlArm' || p.type === 'tlHeadV' || p.type === 'tlHeadH') continue;
      const c = PROP_DAMAGE_CFG[p.type];
      // closest approach of the shot (2D) to the prop's axis, then height check at that point
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((p.x - ox) * sx + (p.z - oz) * sz) / len2)) : 1;
      const qx = ox + sx * t - p.x, qz = oz + sz * t - p.z, qy = oy + sy * t;
      if (qx * qx + qz * qz > (c[2] + 0.12) * (c[2] + 0.12) || qy < p.y - 0.1 || qy > p.y + c[3]) continue;
      if (t < bt) { bt = t; best = p; }
    }
    if (best && this.damage.hit(best.type, best.x, best.z, 1) && this._knock(best, sx, sz)) n++;
    return n;
  }

  /**
   * Player vehicle sweep (main.js drive step): props inside the car's footprint go over in the travel direction.
   * Returns the factor the car keeps of its speed (1 when nothing was hit).
   */
  collideVehicle(pos, yaw, speed, spec) {
    const L = this._hitList;
    if (!L.length || Math.abs(speed) < 2.5) return 1;
    const sy = Math.sin(yaw), cy = Math.cos(yaw), hl = (spec && spec.length ? spec.length : 4.6) * 0.5, hw = (spec && spec.width ? spec.width : 2.0) * 0.5;
    const dir = Math.sign(speed);
    let keep = 1;
    for (const p of L) {
      if (p.type === 'tlArm' || p.type === 'tlHeadV' || p.type === 'tlHeadH') continue;
      const dx = p.x - pos.x, dz = p.z - pos.z;
      if (dx * dx + dz * dz > 64 || Math.abs(p.y - pos.y) > 3) continue;
      const c = PROP_DAMAGE_CFG[p.type];
      const f = dx * sy + dz * cy, l = dx * cy - dz * sy;
      if (Math.abs(f) > hl + c[2] || Math.abs(l) > hw + c[2]) continue;
      if (this.damage.find(p.type, p.x, p.z)) continue;
      // pushed along the travel direction, a little away from the car's centre line
      const side = Math.sign(l) * 0.35;
      if (this._knock(p, (sy + cy * side) * dir, (cy - sy * side) * dir)) keep *= c[4];
    }
    return keep;
  }

  /**
   * 3D physical collision for walkers/pedestrians against upright street furniture in the 3x3 spatial cells
   * around (pos.x, pos.z). Respects prop height so jumpers can clear low hydrants/bollards.
   */
  collideWalker(pos, playerRadius = 0.36) {
    if (!pos || !this._walkerCells.size) return false;
    const cx = Math.floor(pos.x / WALKER_CELL);
    const cz = Math.floor(pos.z / WALKER_CELL);
    const hasDmg = this.damage && this.damage.list.length > 0;
    let hit = false;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = this._walkerCells.get((cx + dx + 8192) * 16384 + (cz + dz + 8192));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (hasDmg && this.damage.find(p.type, p.x, p.z)) continue;
          const cfg = p.cfg;
          if (pos.y >= p.y + cfg.h - 0.12 || pos.y + 1.75 <= p.y) continue;
          if (cfg.r) {
            const ox = pos.x - p.x;
            const oz = pos.z - p.z;
            const minDist = playerRadius + cfg.r;
            const d2 = ox * ox + oz * oz;
            if (d2 < minDist * minDist) {
              const d = Math.sqrt(d2);
              if (d > 1e-5) {
                pos.x = p.x + (ox / d) * minDist;
                pos.z = p.z + (oz / d) * minDist;
              } else {
                pos.x = p.x + minDist;
              }
              hit = true;
            }
          } else {
            const c = Math.cos(p.rot), s = Math.sin(p.rot);
            const wx = pos.x - p.x, wz = pos.z - p.z;
            let lx = wx * c - wz * s;
            let lz = wx * s + wz * c;
            const hx = cfg.hx, hz = cfg.hz;
            const clx = Math.max(-hx, Math.min(hx, lx));
            const clz = Math.max(-hz, Math.min(hz, lz));
            const dlx = lx - clx, dlz = lz - clz;
            const d2 = dlx * dlx + dlz * dlz;
            if (d2 >= playerRadius * playerRadius) continue;
            if (d2 > 1e-8) {
              const d = Math.sqrt(d2);
              lx = clx + (dlx / d) * playerRadius;
              lz = clz + (dlz / d) * playerRadius;
            } else {
              const penX = hx - Math.abs(lx);
              const penZ = hz - Math.abs(lz);
              if (penX < penZ) lx = (lx >= 0 ? 1 : -1) * (hx + playerRadius);
              else lz = (lz >= 0 ? 1 : -1) * (hz + playerRadius);
            }
            pos.x = p.x + lx * c + lz * s;
            pos.z = p.z - lx * s + lz * c;
            hit = true;
          }
        }
      }
    }
    return hit;
  }

  debugStats() {
    const drawn = Object.values(this.meshes).filter((m) => m.visible).length +
      [this.bulbs, this.bulbsPost, this.halos, this.pools, this.lamps].filter((m) => m.visible && m.count > 0).length;
    return { ...this.stats, drawCalls: drawn, lightOn: +this._lightOn.toFixed(2) };
  }
}

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Column-major TRS: rotation about Y by `rot`, scale X by `sx`
function writeMatrix(out, o, x, y, z, rot, sx) {
  const c = Math.cos(rot), s = Math.sin(rot);
  out[o] = c * sx; out[o + 1] = 0; out[o + 2] = -s * sx; out[o + 3] = 0;
  out[o + 4] = 0; out[o + 5] = 1; out[o + 6] = 0; out[o + 7] = 0;
  out[o + 8] = s; out[o + 9] = 0; out[o + 10] = c; out[o + 11] = 0;
  out[o + 12] = x; out[o + 13] = y; out[o + 14] = z; out[o + 15] = 1;
}
function writeMatrixScaled(out, o, x, y, z, sc) {
  out[o] = sc; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0;
  out[o + 4] = 0; out[o + 5] = 1; out[o + 6] = 0; out[o + 7] = 0;
  out[o + 8] = 0; out[o + 9] = 0; out[o + 10] = sc; out[o + 11] = 0;
  out[o + 12] = x; out[o + 13] = y; out[o + 14] = z; out[o + 15] = 1;
}
