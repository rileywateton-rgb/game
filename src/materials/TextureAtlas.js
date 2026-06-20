import * as THREE from 'three';
import { ATLAS_TILES, TILE } from '../world/blocks.js';

// Generates realistic procedural PBR textures (albedo + normal + roughness)
// packed into horizontal atlases — one column per block tile. No image assets:
// everything is synthesized from value-noise so it works fully offline.

const TS = 64; // pixels per tile

// ---- value noise -------------------------------------------------------------
function hashf(x, y, s) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (s | 0) * 2654435761;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(t) {
  return t * t * (3 - 2 * t);
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const tl = hashf(xi, yi, s), tr = hashf(xi + 1, yi, s);
  const bl = hashf(xi, yi + 1, s), br = hashf(xi + 1, yi + 1, s);
  const u = smooth(xf), v = smooth(yf);
  return (
    tl * (1 - u) * (1 - v) +
    tr * u * (1 - v) +
    bl * (1 - u) * v +
    br * u * v
  );
}
function fbm(x, y, s, oct = 4, freq = 1, gain = 0.5) {
  let amp = 1, sum = 0, norm = 0, f = freq;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, s + i * 97);
    norm += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / norm;
}

// Tileable fbm: blends opposite edges so each tile repeats seamlessly.
function tileFbm(px, py, s, scale, oct = 4) {
  const x = (px / TS) * scale;
  const y = (py / TS) * scale;
  const a = fbm(x, y, s, oct);
  const b = fbm(x - scale, y, s, oct);
  const c = fbm(x, y - scale, s, oct);
  const d = fbm(x - scale, y - scale, s, oct);
  const fx = px / TS, fy = py / TS;
  return (
    a * (1 - fx) * (1 - fy) +
    b * fx * (1 - fy) +
    c * (1 - fx) * fy +
    d * fx * fy
  );
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Each generator returns { rgb:[0..1]*3, height:0..1, rough:0..1 } per pixel.
const GEN = {
  [TILE.STONE]: (x, y) => {
    const n = tileFbm(x, y, 11, 5, 5);
    const crack = Math.pow(1 - Math.abs(tileFbm(x, y, 71, 7, 3) - 0.5) * 2, 8);
    const speck = hashf(x, y, 5) > 0.93 ? 0.18 : 0;
    let g = 0.42 + n * 0.28 + speck - crack * 0.35;
    g = clamp01(g);
    const col = mix([0.36, 0.37, 0.4], [0.62, 0.63, 0.66], g);
    return { rgb: col, height: clamp01(g - crack * 0.5), rough: clamp01(0.85 - crack * 0.2) };
  },
  [TILE.DIRT]: (x, y) => {
    const n = tileFbm(x, y, 21, 6, 5);
    const peb = hashf(x, y, 9) > 0.9 ? 0.25 : 0;
    const dark = tileFbm(x, y, 33, 3, 2) * 0.3;
    let v = 0.4 + n * 0.3 + peb - dark;
    v = clamp01(v);
    const col = mix([0.27, 0.18, 0.1], [0.5, 0.36, 0.21], v);
    return { rgb: col, height: clamp01(0.4 + n * 0.4 + peb), rough: 0.95 };
  },
  [TILE.GRASS_TOP]: (x, y) => {
    const blade = tileFbm(x, y, 41, 9, 4);
    const patch = tileFbm(x, y, 17, 3, 3);
    const v = clamp01(0.45 + blade * 0.4 + patch * 0.15);
    const col = mix([0.18, 0.42, 0.12], [0.42, 0.72, 0.26], v);
    // dry patches
    const dry = patch > 0.72 ? (patch - 0.72) * 2 : 0;
    const out = mix(col, [0.55, 0.6, 0.25], clamp01(dry));
    return { rgb: out, height: clamp01(0.45 + blade * 0.5), rough: 0.85 };
  },
  [TILE.GRASS_SIDE]: (x, y) => {
    // dirt with grassy top fringe
    const dirt = GEN[TILE.DIRT](x, y);
    const fringe = 14 + tileFbm(x, 0, 41, 6, 2) * 10; // wavy boundary near top
    if (y < fringe) {
      const blade = tileFbm(x, y, 41, 9, 4);
      const v = clamp01(0.45 + blade * 0.4);
      const g = mix([0.18, 0.42, 0.12], [0.42, 0.72, 0.26], v);
      return { rgb: g, height: clamp01(0.5 + blade * 0.45), rough: 0.85 };
    }
    return dirt;
  },
  [TILE.SAND]: (x, y) => {
    const grain = tileFbm(x, y, 51, 14, 3);
    const dune = tileFbm(x, y, 23, 2, 2);
    const v = clamp01(0.6 + grain * 0.2 + dune * 0.15);
    const col = mix([0.74, 0.66, 0.44], [0.92, 0.85, 0.62], v);
    return { rgb: col, height: clamp01(0.5 + dune * 0.4 + grain * 0.1), rough: 0.9 };
  },
  [TILE.LOG_TOP]: (x, y) => {
    const cx = x - TS / 2, cy = y - TS / 2;
    const r = Math.sqrt(cx * cx + cy * cy) / (TS / 2);
    const rings = 0.5 + 0.5 * Math.sin(r * 26 + tileFbm(x, y, 61, 4, 2) * 4);
    const v = clamp01(0.4 + rings * 0.4);
    const col = mix([0.4, 0.27, 0.13], [0.66, 0.48, 0.27], v);
    return { rgb: col, height: clamp01(0.4 + rings * 0.5), rough: 0.8 };
  },
  [TILE.LOG_SIDE]: (x, y) => {
    const grain = 0.5 + 0.5 * Math.sin(x * 0.7 + tileFbm(x, y, 63, 5, 3) * 6);
    const bark = tileFbm(x, y, 67, 8, 4);
    const v = clamp01(0.35 + grain * 0.3 + bark * 0.25);
    const col = mix([0.27, 0.17, 0.08], [0.5, 0.34, 0.18], v);
    return { rgb: col, height: clamp01(0.35 + grain * 0.45 + bark * 0.2), rough: 0.88 };
  },
  [TILE.LEAVES]: (x, y) => {
    const n = tileFbm(x, y, 81, 11, 4);
    const v = clamp01(0.4 + n * 0.5);
    const col = mix([0.1, 0.3, 0.07], [0.28, 0.56, 0.16], v);
    return { rgb: col, height: clamp01(0.3 + n * 0.6), rough: 0.9 };
  },
  [TILE.WATER]: (x, y) => {
    const n = tileFbm(x, y, 91, 6, 3);
    const col = mix([0.05, 0.2, 0.42], [0.1, 0.34, 0.62], n);
    return { rgb: col, height: clamp01(0.4 + n * 0.3), rough: 0.12 };
  },
  [TILE.PLANKS]: (x, y) => {
    const plankH = TS / 4;
    const row = Math.floor(y / plankH);
    const seam = y % plankH < 1.5 ? 0.4 : 0;
    const off = row * 13.7;
    const grain = 0.5 + 0.5 * Math.sin((x + off) * 0.6 + tileFbm(x + off, y, 64, 5, 3) * 5);
    const v = clamp01(0.4 + grain * 0.3 - seam);
    const col = mix([0.45, 0.31, 0.16], [0.72, 0.53, 0.3], v);
    return { rgb: col, height: clamp01(0.45 + grain * 0.4 - seam), rough: 0.82 };
  },
};

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function buildAtlas(renderer) {
  const W = TS * ATLAS_TILES;
  const H = TS;
  const albedo = makeCanvas(W, H);
  const normal = makeCanvas(W, H);
  const rough = makeCanvas(W, H);
  const aCtx = albedo.getContext('2d');
  const nCtx = normal.getContext('2d');
  const rCtx = rough.getContext('2d');

  const aImg = aCtx.createImageData(W, H);
  const nImg = nCtx.createImageData(W, H);
  const rImg = rCtx.createImageData(W, H);

  for (let tile = 0; tile < ATLAS_TILES; tile++) {
    const gen = GEN[tile];
    if (!gen) continue;
    const baseX = tile * TS;
    // first pass: fill albedo, rough, and a local height field
    const height = new Float32Array(TS * TS);
    for (let y = 0; y < TS; y++) {
      for (let x = 0; x < TS; x++) {
        const p = gen(x, y);
        height[y * TS + x] = p.height;
        const idx = (y * W + (baseX + x)) * 4;
        aImg.data[idx] = (p.rgb[0] * 255) | 0;
        aImg.data[idx + 1] = (p.rgb[1] * 255) | 0;
        aImg.data[idx + 2] = (p.rgb[2] * 255) | 0;
        aImg.data[idx + 3] = 255;
        const rv = (p.rough * 255) | 0;
        rImg.data[idx] = rv;
        rImg.data[idx + 1] = rv;
        rImg.data[idx + 2] = rv;
        rImg.data[idx + 3] = 255;
      }
    }
    // second pass: derive normal map from the height field (tileable wrap)
    const strength = 2.2;
    for (let y = 0; y < TS; y++) {
      for (let x = 0; x < TS; x++) {
        const xl = (x - 1 + TS) % TS, xr = (x + 1) % TS;
        const yt = (y - 1 + TS) % TS, yb = (y + 1) % TS;
        const dx = (height[y * TS + xl] - height[y * TS + xr]) * strength;
        const dy = (height[yt * TS + x] - height[yb * TS + x]) * strength;
        let nx = dx, ny = dy, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        const idx = (y * W + (baseX + x)) * 4;
        nImg.data[idx] = ((nx * 0.5 + 0.5) * 255) | 0;
        nImg.data[idx + 1] = ((ny * 0.5 + 0.5) * 255) | 0;
        nImg.data[idx + 2] = ((nz * 0.5 + 0.5) * 255) | 0;
        nImg.data[idx + 3] = 255;
      }
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;

  function tex(canvas, srgb) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.magFilter = THREE.NearestFilter; // crisp voxel edges
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, maxAniso);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  }

  return {
    albedo: tex(albedo, true),
    normal: tex(normal, false),
    roughness: tex(rough, false),
    tiles: ATLAS_TILES,
    tilePx: TS,
    atlasPx: W,
  };
}
