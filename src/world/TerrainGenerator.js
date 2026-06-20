import { createNoise2D } from 'simplex-noise';
import { mulberry32, hash2 } from '../utils/prng.js';
import { BLOCK } from './blocks.js';
import { CX, CY, CZ, SEA_LEVEL, Chunk } from './Chunk.js';

export class TerrainGenerator {
  constructor(seed = 1337) {
    this.seed = seed;
    const rng = mulberry32(seed);
    this.base = createNoise2D(rng);
    const rng2 = mulberry32(seed ^ 0x9e3779b9);
    this.detail = createNoise2D(rng2);
  }

  heightAt(wx, wz) {
    const n = this.base(wx * 0.0075, wz * 0.0075); // -1..1 continents
    const m = this.detail(wx * 0.032, wz * 0.032); // -1..1 hills
    const r = this.detail(wx * 0.12, wz * 0.12) * 0.5; // roughness
    const e = n * 0.65 + m * 0.28 + r * 0.07;
    return Math.floor(SEA_LEVEL + 6 + e * 26);
  }

  generateChunk(chunk) {
    const ox = chunk.cx * CX;
    const oz = chunk.cz * CZ;

    for (let x = 0; x < CX; x++) {
      for (let z = 0; z < CZ; z++) {
        const wx = ox + x;
        const wz = oz + z;
        const h = Math.max(1, Math.min(CY - 1, this.heightAt(wx, wz)));
        const beach = h <= SEA_LEVEL + 1 && h >= SEA_LEVEL - 2;
        const mountain = h > SEA_LEVEL + 20;

        for (let y = 0; y <= h; y++) {
          let id;
          if (y === 0) id = BLOCK.STONE;
          else if (y === h) {
            if (h < SEA_LEVEL) id = BLOCK.DIRT;
            else if (beach) id = BLOCK.SAND;
            else if (mountain) id = BLOCK.STONE;
            else id = BLOCK.GRASS;
          } else if (y > h - 4) {
            id = beach ? BLOCK.SAND : BLOCK.DIRT;
          } else {
            id = BLOCK.STONE;
          }
          chunk.data[Chunk.index(x, y, z)] = id;
        }

        // water fill up to sea level
        if (h < SEA_LEVEL) {
          for (let y = h + 1; y <= SEA_LEVEL; y++) {
            chunk.data[Chunk.index(x, y, z)] = BLOCK.WATER;
          }
        }

        // trees on grass above water
        const top = chunk.data[Chunk.index(x, h, z)];
        if (top === BLOCK.GRASS && h > SEA_LEVEL + 1) {
          if (hash2(wx, wz, this.seed) > 0.987) {
            this.placeTree(chunk, x, h + 1, z);
          }
        }
      }
    }

    chunk.generated = true;
    chunk.dirty = true;
  }

  placeTree(chunk, x, baseY, z) {
    const trunk = 4 + Math.floor(hash2(x, z, this.seed + 7) * 3);
    for (let i = 0; i < trunk; i++) {
      const y = baseY + i;
      if (y < CY) chunk.data[Chunk.index(x, y, z)] = BLOCK.WOOD;
    }
    const topY = baseY + trunk;
    // canopy (clipped to chunk bounds at edges)
    for (let dy = -2; dy <= 1; dy++) {
      const r = dy >= 0 ? 1 : 2;
      const y = topY + dy;
      if (y < 0 || y >= CY) continue;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && r === 2) continue; // round corners
          const lx = x + dx, lz = z + dz;
          if (lx < 0 || lx >= CX || lz < 0 || lz >= CZ) continue;
          const idx = Chunk.index(lx, y, lz);
          if (chunk.data[idx] === BLOCK.AIR) chunk.data[idx] = BLOCK.LEAVES;
        }
      }
    }
  }
}
