import * as THREE from 'three';
import { clamp, lerp, damp } from '../core/Rng.js';

// ---- procedural humanoid rig (boxes + capsules) ----
function limb(w, h, d, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
  m.castShadow = true; return m;
}
function pivot(child, pivotY) { const g = new THREE.Group(); child.position.y = -pivotY; g.add(child); return g; }

export function buildCharacter(outfit = {}) {
  const skin = outfit.skin ?? 0xb98b6a, shirt = outfit.shirt ?? 0x2b6ca8, pants = outfit.pants ?? 0x2a2d33, hair = outfit.hair ?? 0x20160f;
  const root = new THREE.Group();
  const refs = {};
  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips); refs.hips = hips;

  const torso = limb(0.5, 0.62, 0.28, shirt); torso.position.y = 0.34; hips.add(torso); refs.torso = torso;
  const pelvis = limb(0.46, 0.22, 0.26, pants); pelvis.position.y = 0.02; hips.add(pelvis);
  const neck = new THREE.Group(); neck.position.y = 0.66; hips.add(neck); refs.neck = neck;
  const head = limb(0.3, 0.32, 0.3, skin); head.position.y = 0.18; neck.add(head);
  const hairM = limb(0.33, 0.16, 0.33, hair); hairM.position.y = 0.32; neck.add(hairM);

  const mkArm = (side) => {
    const sh = new THREE.Group(); sh.position.set(side * 0.34, 0.56, 0); hips.add(sh);
    const upper = limb(0.16, 0.34, 0.16, shirt); upper.position.y = -0.17; sh.add(upper);
    const el = new THREE.Group(); el.position.y = -0.34; sh.add(el);
    const fore = limb(0.14, 0.32, 0.14, skin); fore.position.y = -0.16; el.add(fore);
    const hand = new THREE.Group(); hand.position.y = -0.32; el.add(hand);
    return { sh, el, hand };
  };
  refs.armL = mkArm(-1); refs.armR = mkArm(1);

  const mkLeg = (side) => {
    const hip = new THREE.Group(); hip.position.set(side * 0.13, 0.0, 0); hips.add(hip);
    const thigh = limb(0.18, 0.4, 0.18, pants); thigh.position.y = -0.2; hip.add(thigh);
    const knee = new THREE.Group(); knee.position.y = -0.4; hip.add(knee);
    const shin = limb(0.16, 0.4, 0.16, pants); shin.position.y = -0.2; knee.add(shin);
    const foot = limb(0.18, 0.12, 0.3, 0x15171b); foot.position.set(0, -0.42, 0.06); knee.add(foot);
    return { hip, knee };
  };
  refs.legL = mkLeg(-1); refs.legR = mkLeg(1);
  root.userData.refs = refs;
  return { root, refs };
}

export class Player {
  constructor(scene, camera, x = -300, z = 295) {
    this.scene = scene; this.camera = camera;
    const built = buildCharacter();
    this.object = built.root; this.refs = built.refs;
    scene.add(this.object);

    this.pos = new THREE.Vector3(x, 0, z);
    this.yaw = 0; this.velY = 0; this.grounded = true;
    this.moveSpeed = 0; this.phase = 0;
    this.state = 'foot';            // 'foot' | 'drive'
    this.anim = 'idle'; this.poseBlend = {};
    this.crouch = false; this.climbing = 0;

    this.camYaw = 0; this.camPitch = 0.2; this.camDist = 6;
    this.health = 100; this.armour = 0; this.maxHealth = 100; this.dead = false;
    this.aiming = false; this.invuln = 0; this.flinch = 0;
    this.attackT = 0; this.attackDur = 0.32; this.equippedRanged = false;
    this.vehicle = null;
    this.outfit = { name: 'Street' };
    this._tmp = new THREE.Vector3();
  }

  setOutfit(o) {
    const built = buildCharacter(o);
    this.scene.remove(this.object);
    this.object = built.root; this.refs = built.refs; this.scene.add(this.object);
    this.outfit = o;
  }

  // ---------- damage ----------
  damage(amount, fromDir, fx) {
    if (this.dead || this.invuln > 0) return;
    this.flinch = 0.25;
    if (this.armour > 0) { const a = Math.min(this.armour, amount * 0.7); this.armour -= a; amount -= a; }
    this.health -= amount;
    if (fx) fx.blood(this.headPos(), (fromDir || new THREE.Vector3(0, 0, 1)).clone());
    if (this.health <= 0) { this.health = 0; this.dead = true; }
  }
  headPos() { return this.pos.clone().add(new THREE.Vector3(0, 1.6, 0)); }
  heal(h) { this.health = clamp(this.health + h, 0, this.maxHealth); }

  // ---------- vehicle ----------
  enterVehicle(v) {
    this.vehicle = v; v.driver = this; v.isPlayer = true; this.state = 'drive';
    this.object.visible = false;
    this.camYaw = v.yaw;
  }
  exitVehicle() {
    const v = this.vehicle; if (!v) return;
    v.driver = null; v.isPlayer = false; v.controls = { throttle: 0, steer: 0, brake: 0, handbrake: 0 };
    const side = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw)).multiplyScalar(2.2);
    this.pos.copy(v.pos).add(side); this.pos.y = 0;
    this.yaw = v.yaw; this.object.visible = true; this.state = 'foot'; this.vehicle = null;
  }

  // ---------- input → look ----------
  _look(input, settings) {
    const s = settings.data.mouseSensitivity * 0.0024;
    this.camYaw -= input.mouse.dx * s;
    this.camPitch += input.mouse.dy * s * (settings.data.invertY ? -1 : 1);
    this.camPitch = clamp(this.camPitch, -0.55, 1.1);
    if (input.mouse.wheel) this.camDist = clamp(this.camDist + input.mouse.wheel * 0.6, 3, 11);
  }

  update(dt, input, city, env, fx) {
    if (this.invuln > 0) this.invuln -= dt;
    if (this.flinch > 0) this.flinch -= dt;
    this._look(input, settingsRef);
    if (this.state === 'drive') this._drive(dt, input, city, env, fx);
    else this._foot(dt, input, city, env, fx);
  }

  _drive(dt, input, city, env, fx) {
    const v = this.vehicle; if (!v || v.dead && v.speed === 0 && input.hit('KeyF')) { /* allow exit below */ }
    const ax = input.axis();
    v.controls.throttle = ax.y;
    v.controls.steer = ax.x;
    v.controls.brake = (ax.y < 0 && v.speed > 2) || (ax.y > 0 && v.speed < -2);
    v.controls.handbrake = input.down('Space') ? 1 : 0;
    if (v.dead) this.exitVehicle();      // forced bail-out; manual exit (F) handled by Game
    // sync logical pos for systems
    this.pos.copy(v.pos);
  }

  _foot(dt, input, city, env, fx) {
    const ax = input.axis();
    const sprint = input.down('ShiftLeft') || input.down('ShiftRight');
    this.crouch = input.down('ControlLeft') || input.down('KeyC');
    this.aiming = input.mouse.right || (this.equippedRanged && false);

    // camera-relative movement
    const forward = new THREE.Vector3(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
    const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    const move = forward.multiplyScalar(ax.y).add(right.multiplyScalar(ax.x));
    const has = move.lengthSq() > 0.001;
    if (has) move.normalize();

    let target = this.crouch ? 2.2 : (sprint && !this.aiming ? 8.2 : 4.4);
    if (this.aiming) target = Math.min(target, 2.6);
    this.moveSpeed = damp(this.moveSpeed, has ? target : 0, 12, dt);

    let nx = this.pos.x + move.x * this.moveSpeed * dt;
    let nz = this.pos.z + move.z * this.moveSpeed * dt;
    const col = city.collide(nx, nz, 0.5);
    nx = col.x; nz = col.z;

    // climb / vault: hold space against a wall to scramble up onto low ledges
    if (input.down('Space') && col.hit && has && this.grounded) { this.climbing = Math.min(this.climbing + dt * 3.2, 4.6); }
    else if (this.grounded) this.climbing = damp(this.climbing, 0, 6, dt);

    // facing
    if (this.aiming) this.yaw = this.camYaw;
    else if (has) { const ty = Math.atan2(move.x, move.z); this.yaw = dampAngle(this.yaw, ty, 12, dt); }

    // gravity / jump
    const groundH = city.groundHeightAt(nx, nz, true) + this.climbing;
    if (this.grounded && input.hit('Space') && !col.hit) { this.velY = 7.6; this.grounded = false; }
    this.velY -= 24 * dt;
    let ny = this.pos.y + this.velY * dt;
    if (ny <= groundH) {
      if (!this.grounded && this.velY < -16 && this.climbing < 0.1) this.damage((-this.velY - 16) * 1.5, null, fx);
      ny = groundH; this.velY = 0; this.grounded = true;
    } else this.grounded = false;

    this.pos.set(nx, ny, nz);
    this.object.position.copy(this.pos);
    this.object.rotation.y = this.yaw;

    // animation selection
    if (!this.grounded) this.anim = 'air';
    else if (this.aiming) this.anim = 'aim';
    else if (this.crouch && has) this.anim = 'crouchwalk';
    else if (this.crouch) this.anim = 'crouch';
    else if (this.moveSpeed > 6) this.anim = 'run';
    else if (this.moveSpeed > 0.4) this.anim = 'walk';
    else this.anim = 'idle';
    this._animate(dt);
  }

  // ---------- procedural animation ----------
  _animate(dt) {
    const r = this.refs;
    const speedN = this.moveSpeed / 8;
    this.phase += dt * (this.anim === 'run' ? 12 : this.anim === 'walk' || this.anim === 'crouchwalk' ? 8 : 2);
    const s = Math.sin(this.phase), c = Math.cos(this.phase);

    // targets
    let tgt = {
      torsoPitch: 0, hipsY: 0.95, legAmp: 0, armAmp: 0, armFwd: 0, crouch: 0,
    };
    if (this.anim === 'run') { tgt = { torsoPitch: 0.28, hipsY: 0.92, legAmp: 0.9, armAmp: 1.0, armFwd: 0.2, crouch: 0 }; }
    else if (this.anim === 'walk') { tgt = { torsoPitch: 0.08, hipsY: 0.95, legAmp: 0.5, armAmp: 0.5, armFwd: 0, crouch: 0 }; }
    else if (this.anim === 'crouchwalk') { tgt = { torsoPitch: 0.2, hipsY: 0.7, legAmp: 0.4, armAmp: 0.25, armFwd: 0.1, crouch: 1 }; }
    else if (this.anim === 'crouch') { tgt = { torsoPitch: 0.15, hipsY: 0.7, legAmp: 0, armAmp: 0, armFwd: 0.1, crouch: 1 }; }
    else if (this.anim === 'aim') { tgt = { torsoPitch: 0.05, hipsY: 0.95, legAmp: 0.0, armAmp: 0, armFwd: 0, crouch: 0 }; }
    else if (this.anim === 'air') { tgt = { torsoPitch: 0.1, hipsY: 0.95, legAmp: 0.3, armAmp: 0.3, armFwd: -0.3, crouch: 0 }; }
    else { tgt = { torsoPitch: 0, hipsY: 0.95, legAmp: 0, armAmp: 0, armFwd: 0, crouch: 0 }; }

    const b = this.poseBlend;
    for (const k in tgt) b[k] = b[k] === undefined ? tgt[k] : lerp(b[k], tgt[k], 1 - Math.exp(-10 * dt));

    r.hips.position.y = b.hipsY + (this.anim === 'idle' ? Math.sin(this.phase) * 0.01 : Math.abs(s) * 0.03 * b.legAmp);
    r.torso.rotation.x = b.torsoPitch + this.flinch * 0.6;
    r.hips.rotation.x = b.crouch * 0.05;

    // legs
    r.legL.hip.rotation.x = s * b.legAmp - b.crouch * 0.9;
    r.legR.hip.rotation.x = -s * b.legAmp - b.crouch * 0.9;
    r.legL.knee.rotation.x = Math.max(0, -s) * b.legAmp * 1.4 + b.crouch * 1.2;
    r.legR.knee.rotation.x = Math.max(0, s) * b.legAmp * 1.4 + b.crouch * 1.2;

    // arms
    if (this.anim === 'aim' || this.attackT > 0) {
      const jab = this.attackT > 0 ? Math.sin((1 - this.attackT / this.attackDur) * Math.PI) : 0;
      r.armR.sh.rotation.x = -1.4 - jab * 0.4; r.armR.el.rotation.x = -0.2;
      r.armR.sh.rotation.y = -0.2;
      r.armL.sh.rotation.x = this.aiming ? -1.3 : -0.2 - jab * 0.3; r.armL.el.rotation.x = this.aiming ? -0.4 : 0;
      r.armL.sh.rotation.y = 0.3;
    } else {
      r.armL.sh.rotation.x = -s * b.armAmp + b.armFwd; r.armR.sh.rotation.x = s * b.armAmp + b.armFwd;
      r.armL.sh.rotation.y = 0; r.armR.sh.rotation.y = 0;
      r.armL.el.rotation.x = -0.2 - Math.max(0, s) * 0.4; r.armR.el.rotation.x = -0.2 - Math.max(0, -s) * 0.4;
    }
    r.neck.rotation.x = clamp(this.camPitch * 0.3, -0.3, 0.3);
    if (this.attackT > 0) this.attackT -= dt;
  }

  punch() { if (this.attackT > 0) return; this.attackDur = 0.32; this.attackT = this.attackDur; }

  // ---------- camera ----------
  updateCamera(dt, city) {
    let targetPos, baseYaw, dist, height;
    if (this.state === 'drive' && this.vehicle) {
      const v = this.vehicle;
      this.camYaw = dampAngle(this.camYaw, v.yaw, 4, dt);
      targetPos = v.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
      dist = 7 + v.speedMph * 0.012; height = 1.2 + this.camPitch * 4;
      baseYaw = this.camYaw;
    } else {
      targetPos = this.pos.clone().add(new THREE.Vector3(0, this.crouch ? 1.0 : 1.5, 0));
      dist = this.aiming ? 2.6 : this.camDist; height = 0;
      baseYaw = this.camYaw;
      if (this.aiming) targetPos.add(new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).multiplyScalar(0.7));
    }
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const offset = new THREE.Vector3(
      -Math.sin(baseYaw) * cp, sp, -Math.cos(baseYaw) * cp
    ).multiplyScalar(dist);
    let camPos = targetPos.clone().add(offset).add(new THREE.Vector3(0, height + dist * 0.3, 0));

    // crude camera collision: pull in if inside a building
    const probe = city.collide(camPos.x, camPos.z, 0.6);
    if (probe.hit) { camPos.x = probe.x; camPos.z = probe.z; }
    const minY = city.groundHeightAt(camPos.x, camPos.z, false) + 0.6;
    if (camPos.y < minY) camPos.y = minY;

    this.camera.position.lerp(camPos, 1 - Math.exp(-(this.state === 'drive' ? 10 : 14) * dt));
    this.camera.lookAt(targetPos);
  }

  // aiming ray for shooting
  aimRay() {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const origin = this.headPos();
    return { origin, dir: dir.normalize() };
  }
}

function dampAngle(a, b, l, dt) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * (1 - Math.exp(-l * dt));
}

// settings reference injected by main (avoids circular import)
let settingsRef = { data: { mouseSensitivity: 1, invertY: false } };
export function bindSettings(s) { settingsRef = s; }
