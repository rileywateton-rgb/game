import * as THREE from 'three';
import { CX, CY, CZ, Chunk, chunkKey } from './Chunk.js';
import { BLOCK } from './blocks.js';
import { TerrainGenerator } from './TerrainGenerator.js';
import { buildChunkGeometry } from './ChunkMesher.js';

export class World {
  constructor(scene, materials, opts = {}) {
    this.scene = scene;
    this.materials = materials;
    this.gen = new TerrainGenerator(opts.seed ?? 1337);
    this.renderDistance = opts.renderDistance ?? 6;
    this.genBudget = opts.genBudget ?? 2;
    this.meshBudget = opts.meshBudget ?? 2;

    this.chunks = new Map();
    this.group = new THREE.Group();
    scene.add(this.group);
    this._lastPCX = null;
    this._lastPCZ = null;
  }

  worldToChunk(w, size) {
    return Math.floor(w / size);
  }

  getChunk(cx, cz) {
    return this.chunks.get(chunkKey(cx, cz));
  }

  getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CY) return BLOCK.AIR;
    const cx = Math.floor(wx / CX);
    const cz = Math.floor(wz / CZ);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return BLOCK.AIR;
    return chunk.get(wx - cx * CX, wy, wz - cz * CZ);
  }

  setBlock(wx, wy, wz, id) {
    if (wy < 0 || wy >= CY) return false;
    const cx = Math.floor(wx / CX);
    const cz = Math.floor(wz / CZ);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk || !chunk.generated) return false;
    const lx = wx - cx * CX;
    const lz = wz - cz * CZ;
    chunk.set(lx, wy, lz, id);
    // remesh neighbors if on a border so seams stay correct
    if (lx === 0) this._dirty(cx - 1, cz);
    if (lx === CX - 1) this._dirty(cx + 1, cz);
    if (lz === 0) this._dirty(cx, cz - 1);
    if (lz === CZ - 1) this._dirty(cx, cz + 1);
    return true;
  }

  _dirty(cx, cz) {
    const c = this.chunks.get(chunkKey(cx, cz));
    if (c) c.dirty = true;
  }

  heightAt(wx, wz) {
    return this.gen.heightAt(wx, wz);
  }

  update(playerPos) {
    const pcx = Math.floor(playerPos.x / CX);
    const pcz = Math.floor(playerPos.z / CZ);
    const R = this.renderDistance;

    // unload far chunks
    for (const [key, chunk] of this.chunks) {
      const dx = chunk.cx - pcx;
      const dz = chunk.cz - pcz;
      if (Math.max(Math.abs(dx), Math.abs(dz)) > R + 1) {
        this._disposeChunk(chunk);
        this.chunks.delete(key);
      }
    }

    // generate near chunks (closest first), budgeted
    let gens = 0;
    const toGen = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        if (dx * dx + dz * dz > (R + 0.5) * (R + 0.5)) continue;
        const key = chunkKey(cx, cz);
        if (!this.chunks.has(key)) {
          toGen.push([dx * dx + dz * dz, cx, cz, key]);
        }
      }
    }
    toGen.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cz, key] of toGen) {
      if (gens >= this.genBudget) break;
      const chunk = new Chunk(cx, cz);
      this.gen.generateChunk(chunk);
      this.chunks.set(key, chunk);
      // neighbors must remesh so shared borders cull correctly
      this._dirty(cx - 1, cz);
      this._dirty(cx + 1, cz);
      this._dirty(cx, cz - 1);
      this._dirty(cx, cz + 1);
      gens++;
    }

    // mesh dirty chunks (closest first), budgeted
    let meshes = 0;
    const toMesh = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.generated && chunk.dirty) {
        const dx = chunk.cx - pcx, dz = chunk.cz - pcz;
        toMesh.push([dx * dx + dz * dz, chunk]);
      }
    }
    toMesh.sort((a, b) => a[0] - b[0]);
    for (const [, chunk] of toMesh) {
      if (meshes >= this.meshBudget) break;
      this._remesh(chunk);
      meshes++;
    }
  }

  _remesh(chunk) {
    const { opaque, water } = buildChunkGeometry(chunk, this);

    // opaque
    if (chunk.opaqueMesh) {
      this.group.remove(chunk.opaqueMesh);
      chunk.opaqueMesh.geometry.dispose();
      chunk.opaqueMesh = null;
    }
    if (opaque) {
      const m = new THREE.Mesh(opaque, this.materials.opaque);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      chunk.opaqueMesh = m;
    }

    // water
    if (chunk.waterMesh) {
      this.group.remove(chunk.waterMesh);
      chunk.waterMesh.geometry.dispose();
      chunk.waterMesh = null;
    }
    if (water) {
      const m = new THREE.Mesh(water, this.materials.water);
      m.castShadow = false;
      m.receiveShadow = true;
      this.group.add(m);
      chunk.waterMesh = m;
    }

    chunk.dirty = false;
  }

  _disposeChunk(chunk) {
    if (chunk.opaqueMesh) {
      this.group.remove(chunk.opaqueMesh);
      chunk.opaqueMesh.geometry.dispose();
    }
    if (chunk.waterMesh) {
      this.group.remove(chunk.waterMesh);
      chunk.waterMesh.geometry.dispose();
    }
  }

  // Returns true once the chunk containing the spawn point is meshed & ready.
  isReady(wx, wz) {
    const c = this.getChunk(Math.floor(wx / CX), Math.floor(wz / CZ));
    return !!(c && c.generated);
  }

  // Amanatides–Woo voxel DDA. Returns { x,y,z, nx,ny,nz, id } or null.
  raycast(origin, dir, maxDist = 6) {
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);
    const stepX = Math.sign(dir.x);
    const stepY = Math.sign(dir.y);
    const stepZ = Math.sign(dir.z);
    const tDeltaX = dir.x !== 0 ? Math.abs(1 / dir.x) : Infinity;
    const tDeltaY = dir.y !== 0 ? Math.abs(1 / dir.y) : Infinity;
    const tDeltaZ = dir.z !== 0 ? Math.abs(1 / dir.z) : Infinity;
    const fx = stepX > 0 ? x + 1 - origin.x : origin.x - x;
    const fy = stepY > 0 ? y + 1 - origin.y : origin.y - y;
    const fz = stepZ > 0 ? z + 1 - origin.z : origin.z - z;
    let tMaxX = dir.x !== 0 ? tDeltaX * fx : Infinity;
    let tMaxY = dir.y !== 0 ? tDeltaY * fy : Infinity;
    let tMaxZ = dir.z !== 0 ? tDeltaZ * fz : Infinity;
    let nx = 0, ny = 0, nz = 0;
    let t = 0;

    while (t <= maxDist) {
      const id = this.getBlock(x, y, z);
      if (id !== BLOCK.AIR && id !== BLOCK.WATER) {
        return { x, y, z, nx, ny, nz, id };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX; t = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY; t = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
    }
    return null;
  }
}
