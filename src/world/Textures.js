import * as THREE from 'three';
import { DISTRICTS, CITY } from '../data/world.js';

// --- helpers ---
function noise(ctx, w, h, amount, alpha) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
    if (alpha) d[i + 3] = Math.min(255, d[i + 3]);
  }
  ctx.putImageData(img, 0, 0);
}
function hex(c) { return '#' + ('000000' + c.toString(16)).slice(-6); }

// Bakes the entire street layout (roads, lane lines, sidewalks, lot colours) into one
// top-down texture mapped across the island. One material -> one draw call for the ground.
export function makeGroundTexture(size = 2048) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const HALF = CITY.half, BLOCK = CITY.block, ROAD = 22, SW = 7;
  const w2p = (v) => ((v + HALF) / (HALF * 2)) * size;       // world -> pixel
  const s = size / (HALF * 2);                                // metres -> pixels

  // District lot fills
  for (const d of DISTRICTS) {
    ctx.fillStyle = hex(d.ground);
    const x0 = w2p(d.x[0]), z0 = w2p(d.z[0]);
    ctx.fillRect(x0, z0, (d.x[1] - d.x[0]) * s, (d.z[1] - d.z[0]) * s);
  }
  // grime
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.06})`;
    ctx.fillRect(Math.random() * size, Math.random() * size, Math.random() * 18, Math.random() * 18);
  }

  const lines = [];
  for (let k = -5; k <= 5; k++) lines.push(k * BLOCK);

  // sidewalks (lighter band) then asphalt on top
  const drawStrip = (a, b, horiz, width, color) => {
    ctx.fillStyle = color;
    if (horiz) ctx.fillRect(0, w2p(a) - (width * s) / 2, size, width * s);
    else ctx.fillRect(w2p(a) - (width * s) / 2, 0, width * s, size);
  };
  for (const l of lines) { drawStrip(l, 0, false, ROAD + SW * 2, '#3a3d42'); drawStrip(l, 0, true, ROAD + SW * 2, '#3a3d42'); }
  for (const l of lines) { drawStrip(l, 0, false, ROAD, '#22242a'); drawStrip(l, 0, true, ROAD, '#22242a'); }

  // lane markings
  ctx.strokeStyle = '#d8c24a'; ctx.lineWidth = Math.max(1, 0.5 * s);
  for (const l of lines) {
    ctx.setLineDash([10 * s, 10 * s]);
    ctx.beginPath(); ctx.moveTo(0, w2p(l)); ctx.lineTo(size, w2p(l)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w2p(l), 0); ctx.lineTo(w2p(l), size); ctx.stroke();
  }
  ctx.setLineDash([]);
  // white edge lines
  ctx.strokeStyle = 'rgba(220,225,230,0.5)'; ctx.lineWidth = Math.max(1, 0.35 * s);
  for (const l of lines) {
    for (const off of [-ROAD / 2 + 1.4, ROAD / 2 - 1.4]) {
      ctx.beginPath(); ctx.moveTo(0, w2p(l + off)); ctx.lineTo(size, w2p(l + off)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w2p(l + off), 0); ctx.lineTo(w2p(l + off), size); ctx.stroke();
    }
  }
  // crosswalks at intersections
  ctx.fillStyle = 'rgba(230,232,236,0.45)';
  for (const lx of lines) for (const lz of lines) {
    for (let i = -2; i <= 2; i++) {
      ctx.fillRect(w2p(lx + i * 2.0) - 0.5 * s, w2p(lz - ROAD / 2) - 4 * s, 1.0 * s, 3 * s);
      ctx.fillRect(w2p(lx + i * 2.0) - 0.5 * s, w2p(lz + ROAD / 2) + 1 * s, 1.0 * s, 3 * s);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Facade texture (diffuse + emissive window mask) for a building style.
export function makeFacade(opts) {
  const { wall = '#5a5e66', frame = '#3a3d42', glass = '#26303a', lit = '#ffd27a', cols = 6, rows = 8, glow = 0.7 } = opts;
  const W = 256, H = 256;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ec = document.createElement('canvas'); ec.width = W; ec.height = H;
  const ctx = cv.getContext('2d'), ex = ec.getContext('2d');
  ctx.fillStyle = wall; ctx.fillRect(0, 0, W, H);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  const pad = 6, cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = c * cw + pad, y = r * ch + pad, ww = cw - pad * 2, hh = ch - pad * 2;
    ctx.fillStyle = frame; ctx.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
    ctx.fillStyle = glass; ctx.fillRect(x, y, ww, hh);
    const on = Math.random() < glow * 0.6;
    if (on) {
      ctx.fillStyle = lit; ctx.globalAlpha = 0.5; ctx.fillRect(x, y, ww, hh); ctx.globalAlpha = 1;
      ex.fillStyle = lit; ex.fillRect(x, y, ww, hh);
    }
  }
  noise(ctx, W, H, 16);
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const emap = new THREE.CanvasTexture(ec); emap.wrapS = emap.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return { map, emap };
}

export function makeFlatTexture(color, n = 18) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const ctx = cv.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 128, 128);
  noise(ctx, 128, 128, n);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
