import * as THREE from 'three';
import { rand } from '../core/Rng.js';

function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// Pooled sprite particle system for sparks, blood, smoke, muzzle flashes and explosions.
export class Fx {
  constructor(scene) {
    this.scene = scene;
    this.tex = softTexture();
    this.pool = [];
    this.active = [];
    const N = 400;
    for (let i = 0; i < N; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      m.visible = false; scene.add(m); this.pool.push(m);
    }
  }
  _spawn(p, opts) {
    const s = this.pool.pop(); if (!s) return null;
    s.visible = true; s.position.copy(p);
    s.material.color.set(opts.color); s.material.opacity = opts.opacity ?? 1;
    s.material.blending = opts.blending ?? THREE.AdditiveBlending;
    const sc = opts.size ?? 1; s.scale.set(sc, sc, sc);
    s.userData = { vel: opts.vel || new THREE.Vector3(), life: opts.life || 0.5, age: 0, grow: opts.grow || 0, gravity: opts.gravity || 0, fade: opts.fade ?? 1, drag: opts.drag ?? 0 };
    this.active.push(s); return s;
  }
  _v(spread, up = 0) { return new THREE.Vector3(rand(-spread, spread), rand(0, up || spread), rand(-spread, spread)); }

  muzzle(pos, dir) {
    this._spawn(pos, { color: 0xfff0b0, size: 1.4, life: 0.06, vel: dir.clone().multiplyScalar(2), grow: 6 });
    for (let i = 0; i < 4; i++) this._spawn(pos, { color: 0xffcf6a, size: 0.3, life: 0.18, vel: dir.clone().multiplyScalar(rand(6, 14)).add(this._v(3)), grow: -1, drag: 4 });
  }
  spark(pos, n = 6) {
    for (let i = 0; i < n; i++) this._spawn(pos, { color: 0xffd27a, size: 0.25, life: rand(0.15, 0.4), vel: this._v(8, 6), gravity: 18, grow: -0.6, drag: 3 });
    this._spawn(pos, { color: 0xfff4d0, size: 0.7, life: 0.08, grow: 4 });
  }
  blood(pos, dir) {
    for (let i = 0; i < 8; i++) this._spawn(pos, { color: 0x8a1418, size: 0.3, life: rand(0.25, 0.5), vel: dir.clone().multiplyScalar(rand(2, 7)).add(this._v(3, 4)), gravity: 16, grow: -0.4, blending: THREE.NormalBlending, drag: 2 });
  }
  smoke(pos, color = 0x555555) {
    this._spawn(pos, { color, size: rand(1.5, 3), life: rand(0.8, 1.6), vel: new THREE.Vector3(rand(-1, 1), rand(2, 4), rand(-1, 1)), grow: 3, blending: THREE.NormalBlending, opacity: 0.5, fade: 1, drag: 1 });
  }
  skid(pos) { this._spawn(pos, { color: 0x222222, size: 0.6, life: 0.5, grow: 0.5, blending: THREE.NormalBlending, opacity: 0.35 }); }
  explosion(pos) {
    this._spawn(pos, { color: 0xffd27a, size: 4, life: 0.35, grow: 26 });
    this._spawn(pos, { color: 0xff6a2a, size: 3, life: 0.5, grow: 18 });
    for (let i = 0; i < 16; i++) this._spawn(pos, { color: 0xffb050, size: 0.5, life: rand(0.3, 0.7), vel: this._v(20, 16), gravity: 12, grow: 1, drag: 2 });
    for (let i = 0; i < 8; i++) this._spawn(pos.clone().add(new THREE.Vector3(0, 1, 0)), { color: 0x333333, size: 3, life: rand(1, 2), vel: this._v(4, 8), grow: 6, blending: THREE.NormalBlending, opacity: 0.6 });
  }
  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const s = this.active[i]; const u = s.userData; u.age += dt;
      if (u.age >= u.life) { s.visible = false; this.active.splice(i, 1); this.pool.push(s); continue; }
      if (u.drag) u.vel.multiplyScalar(1 - Math.min(1, u.drag * dt));
      u.vel.y -= u.gravity * dt;
      s.position.addScaledVector(u.vel, dt);
      const k = u.age / u.life;
      s.material.opacity = (u.fade ? (1 - k) : 1) * (u.blending === THREE.NormalBlending ? 0.7 : 1);
      const sc = Math.max(0.01, s.scale.x + u.grow * dt);
      s.scale.set(sc, sc, sc);
    }
  }
}
