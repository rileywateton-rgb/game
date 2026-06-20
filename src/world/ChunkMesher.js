import * as THREE from 'three';
import { BLOCK, BLOCKS, ATLAS_TILES } from './blocks.js';
import { CX, CY, CZ, Chunk } from './Chunk.js';

// Atlas tile pixel sizes (must match TextureAtlas.js)
const TILE_PX = 64;
const ATLAS_PX = TILE_PX * ATLAS_TILES;
const EPS_U = 0.5 / ATLAS_PX;
const EPS_V = 0.5 / TILE_PX;

// Brightness ramp for baked AO (0..3 occluders).
const AO_LEVELS = [0.4, 0.62, 0.82, 1.0];
// Directional face shading for extra depth (Minecraft-style).
const FACE_SHADE = { top: 1.0, side: 0.84, bottom: 0.62 };

// Faces: 4 perimeter corners (cube space 0..1), normal, tangent/bitangent
// (positive axes), tile slot, and shade key. Winding is auto-corrected.
const FACES = [
  { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], tu: [0, 0, 1], tv: [0, 1, 0], slot: 1, shade: 'side' },
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], tu: [0, 0, 1], tv: [0, 1, 0], slot: 1, shade: 'side' },
  { dir: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], tu: [1, 0, 0], tv: [0, 0, 1], slot: 0, shade: 'top' },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], tu: [1, 0, 0], tv: [0, 0, 1], slot: 2, shade: 'bottom' },
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], tu: [1, 0, 0], tv: [0, 1, 0], slot: 1, shade: 'side' },
  { dir: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], tu: [1, 0, 0], tv: [0, 1, 0], slot: 1, shade: 'side' },
];

function dot(p, a) {
  return p[0] * a[0] + p[1] * a[1] + p[2] * a[2];
}

function vertexAO(s1, s2, c) {
  if (s1 && s2) return 0;
  return 3 - (s1 + s2 + c);
}

// Anything that visually fills a cell for culling/AO (not air, not water).
function occludes(id) {
  return id !== BLOCK.AIR && id !== BLOCK.WATER;
}

class MeshBuf {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.v = 0;
  }
  geometry() {
    if (this.v === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

export function buildChunkGeometry(chunk, world) {
  const opaque = new MeshBuf();
  const water = new MeshBuf();
  const ox = chunk.cx * CX;
  const oy = 0;
  const oz = chunk.cz * CZ;

  const get = (wx, wy, wz) => world.getBlock(wx, wy, wz);

  for (let y = 0; y < CY; y++) {
    for (let z = 0; z < CZ; z++) {
      for (let x = 0; x < CX; x++) {
        const id = chunk.data[Chunk.index(x, y, z)];
        if (id === BLOCK.AIR) continue;
        const def = BLOCKS[id];
        const wx = ox + x, wy = oy + y, wz = oz + z;
        const isWater = id === BLOCK.WATER;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nb = get(wx + face.dir[0], wy + face.dir[1], wz + face.dir[2]);

          let visible;
          if (isWater) {
            visible = nb === BLOCK.AIR;
          } else {
            visible = !occludes(nb);
          }
          if (!visible) continue;

          const buf = isWater ? water : opaque;
          const tile = def.tiles[face.slot];
          const shade = FACE_SHADE[face.shade];

          // build 4 vertices
          const baseV = buf.v;
          const ao = [0, 0, 0, 0];
          for (let i = 0; i < 4; i++) {
            const c = face.corners[i];
            let px = wx + c[0];
            let py = wy + c[1];
            let pz = wz + c[2];
            if (isWater && face.dir[1] === 1) py -= 0.12; // sink water surface

            buf.pos.push(px, py, pz);
            buf.nor.push(face.dir[0], face.dir[1], face.dir[2]);

            // UV into atlas tile
            const lu = dot(c, face.tu);
            const lv = dot(c, face.tv);
            const u0 = tile / ATLAS_TILES + EPS_U;
            const u1 = (tile + 1) / ATLAS_TILES - EPS_U;
            buf.uv.push(u0 + (u1 - u0) * lu, EPS_V + (1 - 2 * EPS_V) * lv);

            // baked AO
            let aoLevel = 3;
            if (!isWater) {
              const su = lu * 2 - 1;
              const sv = lv * 2 - 1;
              const nbx = wx + face.dir[0];
              const nby = wy + face.dir[1];
              const nbz = wz + face.dir[2];
              const s1 = occludes(
                get(nbx + face.tu[0] * su, nby + face.tu[1] * su, nbz + face.tu[2] * su)
              ) ? 1 : 0;
              const s2 = occludes(
                get(nbx + face.tv[0] * sv, nby + face.tv[1] * sv, nbz + face.tv[2] * sv)
              ) ? 1 : 0;
              const cc = occludes(
                get(
                  nbx + face.tu[0] * su + face.tv[0] * sv,
                  nby + face.tu[1] * su + face.tv[1] * sv,
                  nbz + face.tu[2] * su + face.tv[2] * sv
                )
              ) ? 1 : 0;
              aoLevel = vertexAO(s1, s2, cc);
            }
            ao[i] = aoLevel;
            const b = AO_LEVELS[aoLevel] * shade;
            buf.col.push(b, b, b);
          }

          // winding: ensure outward-facing (normal · cross > 0)
          const p0 = [buf.pos[baseV * 3], buf.pos[baseV * 3 + 1], buf.pos[baseV * 3 + 2]];
          const p1 = [buf.pos[(baseV + 1) * 3], buf.pos[(baseV + 1) * 3 + 1], buf.pos[(baseV + 1) * 3 + 2]];
          const p2 = [buf.pos[(baseV + 2) * 3], buf.pos[(baseV + 2) * 3 + 1], buf.pos[(baseV + 2) * 3 + 2]];
          const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
          const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
          const cr = [
            e1[1] * e2[2] - e1[2] * e2[1],
            e1[2] * e2[0] - e1[0] * e2[2],
            e1[0] * e2[1] - e1[1] * e2[0],
          ];
          const outward = dot(cr, face.dir) >= 0;

          // AO-aware triangulation flip to avoid interpolation seams
          const flip = ao[0] + ao[2] > ao[1] + ao[3];
          let tris;
          if (flip) {
            tris = outward ? [1, 2, 3, 1, 3, 0] : [1, 3, 2, 1, 0, 3];
          } else {
            tris = outward ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
          }
          for (const t of tris) buf.idx.push(baseV + t);
          buf.v += 4;
        }
      }
    }
  }

  return { opaque: opaque.geometry(), water: water.geometry() };
}
