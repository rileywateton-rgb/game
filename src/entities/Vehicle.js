import * as THREE from 'three';
import { clamp, lerp, rand } from '../core/Rng.js';

// ---- procedural body builder ----
function wheel(r = 0.42, w = 0.34) {
  const g = new THREE.CylinderGeometry(r, r, w, 14);
  g.rotateZ(Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 0.85 }));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.45, w + 0.02, 8), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 }));
  hub.rotateZ(Math.PI / 2); m.add(hub); m.castShadow = true;
  return m;
}

function buildBody(def) {
  const group = new THREE.Group();
  const refs = { wheels: [], steer: [], head: [], tail: [], extras: [] };
  const paint = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.42, metalness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x10171f, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.7 });
  refs.paint = paint;

  const cls = def.cls, body = def.body;
  let L = 4.4, W = 1.95, ground = 0.5, bodyH = 0.62, cabinH = 0.62, cabinL = 0.5, cabZ = -0.1, wb = 1.35;
  if (body === 'sports') { L = 4.5; W = 2.0; ground = 0.38; bodyH = 0.5; cabinH = 0.42; cabinL = 0.42; }
  if (body === 'muscle') { L = 4.9; W = 2.05; bodyH = 0.66; }
  if (body === 'van') { L = 5.2; W = 2.1; bodyH = 1.1; cabinH = 0.0; cabinL = 0.7; ground = 0.55; }
  if (body === 'truck') { L = 7.4; W = 2.5; bodyH = 1.4; cabinH = 0.5; cabinL = 0.32; ground = 0.7; wb = 2.0; }
  if (body === 'bike') { L = 2.2; W = 0.7; bodyH = 0.5; ground = 0.42; }

  if (body === 'bike') {
    const tank = new THREE.Mesh(new THREE.BoxGeometry(W, 0.5, 1.4), paint); tank.position.y = ground + 0.3; group.add(tank); tank.castShadow = true;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, 0.7), dark); seat.position.set(0, ground + 0.45, -0.7); group.add(seat);
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.12), dark); fork.position.set(0, ground + 0.3, 1.0); fork.rotation.x = 0.3; group.add(fork);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.1), new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffe6a0, emissiveIntensity: 0 })); head.position.set(0, ground + 0.45, 1.05); group.add(head); refs.head.push(head.material);
    const f = wheel(0.5, 0.18); f.position.set(0, 0.5, 1.0); group.add(f); refs.wheels.push(f); refs.steer.push(f);
    const r = wheel(0.5, 0.2); r.position.set(0, 0.5, -0.95); group.add(r); refs.wheels.push(r);
    group.userData = { L, W, refs }; return { group, refs, L, W };
  }

  // chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(W, bodyH, L), paint);
  chassis.position.y = ground + bodyH / 2; chassis.castShadow = true; chassis.receiveShadow = true; group.add(chassis);
  refs.chassis = chassis;
  // cabin
  if (cabinH > 0) {
    const cw = W * 0.92, cl = L * cabinL;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(cw, cabinH, cl), paint);
    cabin.position.set(0, ground + bodyH + cabinH / 2 - 0.02, cabZ); cabin.castShadow = true; group.add(cabin); refs.cabin = cabin;
    const win = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.02, cabinH * 0.82, cl - 0.16), glass);
    win.position.copy(cabin.position); group.add(win);
  } else if (body === 'van' || body === 'truck') {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(W * 0.96, 0.7, L * cabinL), paint);
    cab.position.set(0, ground + bodyH + 0.35, L * 0.3); cab.castShadow = true; group.add(cab);
    const win = new THREE.Mesh(new THREE.BoxGeometry(W * 0.98, 0.5, L * cabinL - 0.1), glass);
    win.position.copy(cab.position); group.add(win);
  }
  // bumpers / details
  const trim = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, 0.18, L * 0.98), dark);
  trim.position.y = ground + 0.12; group.add(trim);

  // lights
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff4d0, emissive: 0xffe6a0, emissiveIntensity: 0 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x5a0c0c, emissive: 0xff2222, emissiveIntensity: 0 });
  for (const sx of [-W / 2 + 0.32, W / 2 - 0.32]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.1), headMat); h.position.set(sx, ground + 0.32, L / 2 - 0.02); group.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.08), tailMat); t.position.set(sx, ground + 0.36, -L / 2 + 0.02); group.add(t);
  }
  refs.head.push(headMat); refs.tail.push(tailMat);

  // wheels
  const wr = body === 'truck' ? 0.62 : 0.44;
  const xx = W / 2 - 0.05, zz = L / 2 - 0.9;
  const positions = [[-xx, wr, zz, true], [xx, wr, zz, true], [-xx, wr, -zz, false], [xx, wr, -zz, false]];
  if (body === 'truck') { positions.push([-xx, wr, -zz + 1.3, false], [xx, wr, -zz + 1.3, false]); }
  for (const [px, py, pz, isFront] of positions) {
    const w = wheel(wr, body === 'truck' ? 0.5 : 0.34); w.position.set(px, py, pz); group.add(w); refs.wheels.push(w); if (isFront) refs.steer.push(w);
  }

  // class extras
  if (cls === 'police') {
    const bar = new THREE.Group();
    const blue = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.5), new THREE.MeshStandardMaterial({ color: 0x1133ff, emissive: 0x2244ff, emissiveIntensity: 1 }));
    const red = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.5), new THREE.MeshStandardMaterial({ color: 0xff1133, emissive: 0xff2244, emissiveIntensity: 1 }));
    blue.position.x = -0.25; red.position.x = 0.25; bar.add(blue, red);
    bar.position.set(0, ground + bodyH + cabinH + 0.05, cabZ); group.add(bar);
    refs.lightbar = { blue: blue.material, red: red.material };
  }
  if (cls === 'taxi') {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: 0x222, emissive: 0xffcf3a, emissiveIntensity: 0.4 }));
    sign.position.set(0, ground + bodyH + cabinH + 0.2, cabZ); group.add(sign);
  }
  group.userData = { L, W, refs };
  return { group, refs, L, W };
}

export class Vehicle {
  constructor(def, scene, x, z, yaw = 0) {
    this.def = def;
    const built = buildBody(def);
    this.mesh = built.group; this.refs = built.refs; this.L = built.L; this.W = built.W;
    this.mesh.position.set(x, 0, z); this.mesh.rotation.y = yaw;
    scene.add(this.mesh);

    this.pos = new THREE.Vector3(x, 0, z);
    this.yaw = yaw; this.speed = 0; this.vy = 0; this.roll = 0; this.airborne = false;
    this.controls = { throttle: 0, steer: 0, brake: 0, handbrake: 0 };
    this.radius = Math.max(this.L, this.W) * 0.42;
    this.topSpeed = def.topSpeed; this.accel = def.accel; this.grip = def.grip;
    this.health = 100; this.dead = false; this.driver = null; this.isPlayer = false;
    this.lateral = 0; this.smokeT = 0; this.prevGround = 0;
    this.brakeLight = 0;
  }

  get speedMph() { return Math.abs(this.speed) * 2.4; }

  damage(amount, fx) {
    if (this.dead) return;
    this.health -= amount;
    if (this.health <= 0) { this.health = 0; this.explode(fx); }
  }
  explode(fx) {
    if (this.dead) return; this.dead = true;
    if (fx) fx.explosion(this.pos.clone().add(new THREE.Vector3(0, 1, 0)));
    if (this.refs.paint) this.refs.paint.color.setHex(0x1a1a1a);
  }
  repair() { this.health = 100; this.dead = false; if (this.refs.paint) this.refs.paint.color.setHex(this.def.color); }
  respray(color) { this.def.color = color; if (this.refs.paint) this.refs.paint.color.setHex(color); }

  update(dt, city, env, fx) {
    if (this.dead) { this.speed *= 0.9; }
    const c = this.controls;
    const reverse = c.throttle < 0;
    const maxF = this.topSpeed, maxR = this.topSpeed * 0.45;

    // longitudinal
    if (!this.dead) {
      if (c.throttle !== 0) this.speed += c.throttle * this.accel * dt;
      const drag = this.speed > 0 ? 2.2 : 2.2;
      this.speed -= this.speed * (1 - Math.exp(-(drag / this.topSpeed) * dt));
      if (c.brake) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), this.accel * 1.7 * dt);
      this.speed = clamp(this.speed, -maxR, maxF);
    } else this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), 6 * dt);

    this.brakeLight = (c.brake || reverse) ? 1 : 0;

    // steering (scales down with speed, more agile slow)
    const speedFrac = Math.abs(this.speed) / this.topSpeed;
    const steerAuthority = lerp(2.6, 1.0, clamp(speedFrac, 0, 1)) * this.grip;
    const dirSign = this.speed >= 0 ? 1 : -1;
    let turn = c.steer * steerAuthority * dt * clamp(Math.abs(this.speed) / 4, 0, 1) * dirSign;
    if (c.handbrake) turn *= 1.8;
    this.yaw += turn;

    // drift / lateral slide under handbrake or hard turns
    const driftAmt = (c.handbrake ? 0.5 : 0) + clamp(Math.abs(c.steer) * speedFrac - 0.4, 0, 0.5);
    this.lateral = lerp(this.lateral, c.steer * driftAmt * this.speed * 0.5, 1 - Math.exp(-6 * dt));

    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    let nx = this.pos.x + (fwd.x * this.speed + right.x * this.lateral) * dt;
    let nz = this.pos.z + (fwd.z * this.speed + right.z * this.lateral) * dt;

    // collision with buildings
    const col = city.collide(nx, nz, this.radius);
    if (col.hit) {
      const impact = Math.abs(this.speed) * (Math.abs(col.nx) + Math.abs(col.nz) > 0 ? 1 : 0);
      if (impact > 9) { this.damage(impact * 0.7, fx); if (fx) fx.spark(this.pos.clone().add(new THREE.Vector3(0, 0.8, 0))); }
      this.speed *= 0.35; this.lateral = 0;
    }
    nx = col.x; nz = col.z;

    // vertical (ramps + air)
    const groundH = city.groundHeightAt(nx, nz);
    if (!this.airborne) {
      if (groundH > this.pos.y + 0.02) {
        // climbing a ramp gathers upward velocity
        this.vy = Math.max(this.vy, (groundH - this.prevGround) / Math.max(dt, 0.001) * 0.9);
        this.pos.y = groundH;
      } else if (this.pos.y > groundH + 0.05) {
        this.airborne = true;
      } else { this.pos.y = groundH; this.vy = 0; }
    }
    if (this.airborne) {
      this.vy -= 26 * dt; this.pos.y += this.vy * dt;
      if (this.pos.y <= groundH) { this.pos.y = groundH; this.airborne = false; if (this.vy < -16) this.damage((-this.vy - 16) * 1.2, fx); this.vy = 0; }
    }
    this.prevGround = groundH;

    this.pos.x = nx; this.pos.z = nz;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.yaw;

    // visual roll/pitch
    const targetRoll = this.def.body === 'bike' ? -c.steer * clamp(speedFrac, 0, 1) * 0.5 : -c.steer * speedFrac * 0.05;
    this.roll = lerp(this.roll, targetRoll, 1 - Math.exp(-8 * dt));
    this.mesh.rotation.z = this.roll;
    this.mesh.rotation.x = clamp(-this.vy * 0.01, -0.25, 0.25) + (this.airborne ? clamp(-this.vy * 0.02, -0.4, 0.4) : 0);

    // wheels spin & steer
    const spin = this.speed * dt / 0.44;
    for (const w of this.refs.wheels) w.rotation.x += spin;
    for (const w of this.refs.steer) w.rotation.y = c.steer * 0.5;

    // lights
    const nf = env.nightFactor;
    const headOn = nf * 2.2;
    for (const m of this.refs.head) m.emissiveIntensity = headOn;
    for (const m of this.refs.tail) m.emissiveIntensity = this.brakeLight ? 2.2 : nf * 0.8;
    if (this.refs.lightbar) {
      const f = (performance.now() % 600) < 300;
      this.refs.lightbar.blue.emissiveIntensity = f ? 2.5 : 0.1;
      this.refs.lightbar.red.emissiveIntensity = f ? 0.1 : 2.5;
    }

    // skid marks + smoke
    if ((c.handbrake && Math.abs(this.speed) > 8) || Math.abs(this.lateral) > 6) {
      if (fx && Math.random() < 0.5) fx.skid(this.pos.clone().add(new THREE.Vector3(rand(-1, 1), 0.06, rand(-1, 1))));
    }
    if (this.health < 40 && fx) { this.smokeT -= dt; if (this.smokeT <= 0) { this.smokeT = this.health < 15 ? 0.08 : 0.25; fx.smoke(this.pos.clone().add(new THREE.Vector3(0, 1, this.health < 15 ? 0 : 0)), this.health < 15 ? 0x331a0a : 0x444444); if (this.health < 15) fx.spark(this.pos.clone().add(new THREE.Vector3(0, 0.8, 1.5)), 2); } }
  }

  dispose(scene) { scene.remove(this.mesh); this.mesh.traverse(o => { o.geometry?.dispose?.(); }); }
}

export { buildBody };
