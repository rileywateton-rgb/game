import { BLOCK } from './blocks.js';

export const CX = 16;
export const CY = 128;
export const CZ = 16;
export const SEA_LEVEL = 30;

export function chunkKey(cx, cz) {
  return cx + ',' + cz;
}

export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CX * CY * CZ); // all AIR (0)
    this.dirty = true;
    this.generated = false;
    this.opaqueMesh = null;
    this.waterMesh = null;
  }

  static index(x, y, z) {
    return x + z * CX + y * CX * CZ;
  }

  // local coords
  get(x, y, z) {
    if (x < 0 || x >= CX || y < 0 || y >= CY || z < 0 || z >= CZ) return BLOCK.AIR;
    return this.data[Chunk.index(x, y, z)];
  }
  set(x, y, z, id) {
    if (x < 0 || x >= CX || y < 0 || y >= CY || z < 0 || z >= CZ) return;
    this.data[Chunk.index(x, y, z)] = id;
    this.dirty = true;
  }
}
