import * as THREE from 'three';
import { BLOCK } from '../world/blocks.js';

export class BlockInteraction {
  constructor(scene, world) {
    this.world = world;
    const geo = new THREE.BoxGeometry(1.002, 1.002, 1.002);
    const edges = new THREE.EdgesGeometry(geo);
    this.highlight = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5 })
    );
    this.highlight.visible = false;
    this.highlight.frustumCulled = false;
    scene.add(this.highlight);

    this._dir = new THREE.Vector3();
    this._origin = new THREE.Vector3();
  }

  update(camera, player, input, selectedBlock) {
    camera.getWorldDirection(this._dir);
    this._origin.copy(camera.position);
    const hit = this.world.raycast(this._origin, this._dir, 6);

    if (hit) {
      this.highlight.visible = true;
      this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      this.highlight.visible = false;
    }

    if (input.break && hit) {
      this.world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR);
    }
    if (input.place && hit) {
      const tx = hit.x + hit.nx;
      const ty = hit.y + hit.ny;
      const tz = hit.z + hit.nz;
      if (
        this.world.getBlock(tx, ty, tz) === BLOCK.AIR &&
        !this._intersectsPlayer(player, tx, ty, tz)
      ) {
        this.world.setBlock(tx, ty, tz, selectedBlock);
      }
    }
    input.break = false;
    input.place = false;
  }

  _intersectsPlayer(player, bx, by, bz) {
    const HW = 0.3, H = 1.8;
    const px = player.pos.x, py = player.pos.y, pz = player.pos.z;
    return (
      px + HW > bx && px - HW < bx + 1 &&
      py + H > by && py < by + 1 &&
      pz + HW > bz && pz - HW < bz + 1
    );
  }
}
