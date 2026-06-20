import * as THREE from 'three';
import { isSolid } from '../world/blocks.js';

const HW = 0.3; // half width
const HEIGHT = 1.8;
const EYE = 1.62;
const EPS = 0.001;
const GRAVITY = 26;
const JUMP_SPEED = 8.6;
const WALK_SPEED = 5.2;
const FLY_SPEED = 11;

export class Player {
  constructor(spawn) {
    this.pos = new THREE.Vector3(spawn.x, spawn.y, spawn.z); // feet
    this.vel = new THREE.Vector3();
    this.onGround = false;
    this.fly = false;
    this.eyeHeight = EYE;
  }

  collides(world, x, y, z) {
    const x0 = Math.floor(x - HW + EPS), x1 = Math.floor(x + HW - EPS);
    const y0 = Math.floor(y + EPS), y1 = Math.floor(y + HEIGHT - EPS);
    const z0 = Math.floor(z - HW + EPS), z1 = Math.floor(z + HW - EPS);
    for (let yy = y0; yy <= y1; yy++)
      for (let zz = z0; zz <= z1; zz++)
        for (let xx = x0; xx <= x1; xx++)
          if (isSolid(world.getBlock(xx, yy, zz))) return true;
    return false;
  }

  update(dt, world, input) {
    const yaw = input.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    let wishX = fx * input.forward + rx * input.right;
    let wishZ = fz * input.forward + rz * input.right;
    const len = Math.hypot(wishX, wishZ);
    if (len > 1) { wishX /= len; wishZ /= len; }

    if (this.fly) {
      const s = FLY_SPEED;
      this.vel.x = wishX * s;
      this.vel.z = wishZ * s;
      this.vel.y = input.up * s;
    } else {
      const s = WALK_SPEED;
      this.vel.x = wishX * s;
      this.vel.z = wishZ * s;
      this.vel.y -= GRAVITY * dt;
      if (this.vel.y < -55) this.vel.y = -55;
      if (input.jump && this.onGround) {
        this.vel.y = JUMP_SPEED;
        this.onGround = false;
      }
    }

    this.onGround = false;
    this._moveAxis(world, 'x', this.vel.x * dt);
    this._moveAxis(world, 'y', this.vel.y * dt);
    this._moveAxis(world, 'z', this.vel.z * dt);
  }

  _moveAxis(world, axis, amount) {
    if (amount === 0) return;
    const p = this.pos;
    p[axis] += amount;
    if (!this.collides(world, p.x, p.y, p.z)) return;

    if (axis === 'x') {
      p.x = amount > 0 ? Math.floor(p.x + HW) - HW - EPS : Math.floor(p.x - HW) + 1 + HW + EPS;
      this.vel.x = 0;
    } else if (axis === 'z') {
      p.z = amount > 0 ? Math.floor(p.z + HW) - HW - EPS : Math.floor(p.z - HW) + 1 + HW + EPS;
      this.vel.z = 0;
    } else {
      if (amount > 0) {
        p.y = Math.floor(p.y + HEIGHT) - HEIGHT - EPS;
      } else {
        p.y = Math.floor(p.y) + 1 + EPS;
        this.onGround = true;
      }
      this.vel.y = 0;
    }
  }

  eyePosition(out) {
    return out.set(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
  }
}
