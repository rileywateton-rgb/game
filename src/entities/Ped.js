import * as THREE from 'three';
import { clamp, lerp, rand, pick, chance } from '../core/Rng.js';
import { GANGS } from '../data/gangs.js';

const CIV_SHIRTS = [0x3b6ca8, 0x9c3b3b, 0x3b9c5e, 0xb59a2e, 0x6a4a8a, 0x444a52, 0xcfd2d6, 0x2a7a7a];
const PANTS = [0x2a2d33, 0x3a2e22, 0x444, 0x223, 0x554];
const SKINS = [0xb98b6a, 0x8a5a3a, 0xd8b48c, 0x6a4326, 0xe0b896];

function lp(w, h, d, color) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85 })); m.castShadow = true; return m; }

// Lightweight 6-part ped rig.
function buildPed(outfit) {
  const g = new THREE.Group();
  const torso = lp(0.46, 0.62, 0.26, outfit.shirt); torso.position.y = 1.2; g.add(torso);
  const head = lp(0.28, 0.3, 0.28, outfit.skin); head.position.y = 1.66; g.add(head);
  const hair = lp(0.3, 0.12, 0.3, outfit.hair); hair.position.y = 1.8; g.add(hair);
  const armL = new THREE.Group(); armL.position.set(-0.32, 1.46, 0); const aL = lp(0.14, 0.5, 0.14, outfit.skin); aL.position.y = -0.25; armL.add(aL); g.add(armL);
  const armR = new THREE.Group(); armR.position.set(0.32, 1.46, 0); const aR = lp(0.14, 0.5, 0.14, outfit.skin); aR.position.y = -0.25; armR.add(aR); g.add(armR);
  const legL = new THREE.Group(); legL.position.set(-0.12, 0.9, 0); const lL = lp(0.17, 0.5, 0.17, outfit.pants); lL.position.y = -0.25; legL.add(lL); g.add(legL);
  const legR = new THREE.Group(); legR.position.set(0.12, 0.9, 0); const lR = lp(0.17, 0.5, 0.17, outfit.pants); lR.position.y = -0.25; legR.add(lR); g.add(legR);
  if (outfit.vest) { const v = lp(0.5, 0.4, 0.3, outfit.vest); v.position.y = 1.28; g.add(v); }
  return { g, refs: { torso, armL, armR, legL, legR, head } };
}

export function makeOutfit(kind, gangId) {
  const base = { skin: pick(SKINS), hair: pick([0x20160f, 0x111, 0x4a3018, 0x6a6a6a]), pants: pick(PANTS) };
  if (kind === 'gang') { const g = GANGS.find(x => x.id === gangId) || GANGS[0]; return { ...base, shirt: g.color, kind, gang: gangId }; }
  if (kind === 'police') return { ...base, shirt: 0x18305a, pants: 0x10203a, vest: 0x0c1830, kind };
  if (kind === 'worker') return { ...base, shirt: 0xcf7a2a, vest: 0xffb627, pants: 0x33373d, kind };
  if (kind === 'taxi') return { ...base, shirt: 0xf4c20d, kind };
  return { ...base, shirt: pick(CIV_SHIRTS), kind: 'civilian' };
}

export class Ped {
  constructor(scene, x, z, outfit) {
    this.scene = scene; this.outfit = outfit;
    const built = buildPed(outfit); this.object = built.g; this.refs = built.refs;
    this.object.position.set(x, 0, z); scene.add(this.object);
    this.pos = new THREE.Vector3(x, 0, z);
    this.yaw = rand(0, 6.28); this.phase = rand(0, 6.28); this.speed = 0;
    this.state = 'wander'; this.target = null; this.repath = 0;
    this.health = outfit.kind === 'police' ? 130 : outfit.kind === 'gang' ? 90 : 60;
    this.dead = false; this.fallT = 0; this.alarmTimer = 0; this.shootCd = rand(0, 2);
    this.kind = outfit.kind; this.gang = outfit.gang;
    this.armed = outfit.kind === 'gang' ? chance(0.6) : outfit.kind === 'police' ? true : false;
    this.ragYaw = 0;
  }

  alarm(threatPos, intensity = 1) {
    if (this.dead) return;
    if (this.kind === 'gang' && this.hostile) { this.state = 'attack'; return; }
    if (this.kind === 'police') { this.state = 'attack'; return; }
    this.threat = threatPos.clone();
    this.state = chance(0.65) ? 'flee' : 'cower';
    this.alarmTimer = rand(4, 8);
  }

  hit(amount, dir, fx, onDeath) {
    if (this.dead) return;
    this.health -= amount;
    if (fx) fx.blood(this.pos.clone().add(new THREE.Vector3(0, 1.3, 0)), (dir || new THREE.Vector3()).clone());
    if (this.health <= 0) { this.die(dir); onDeath?.(this); }
    else if (this.kind !== 'gang' && this.kind !== 'police') this.alarm(this.pos.clone().add(dir ? dir.clone().multiplyScalar(-5) : new THREE.Vector3()), 2);
    else { this.hostile = true; this.state = 'attack'; }
  }
  die(dir) { this.dead = true; this.state = 'dead'; this.fallT = 0; this.ragYaw = Math.atan2(dir?.x || 0, dir?.z || 1); }

  update(dt, city, player, fx, ctx) {
    if (this.dead) {
      this.fallT = Math.min(1, this.fallT + dt * 3);
      this.object.rotation.z = lerp(0, Math.PI / 2, this.fallT);
      this.object.position.y = lerp(0, -0.2, this.fallT);
      return;
    }
    const toPlayer = player.pos.clone().sub(this.pos); const distP = toPlayer.length();

    // behaviour
    let desired = null, targetSpeed = 1.3;
    if (this.alarmTimer > 0) this.alarmTimer -= dt;

    if (this.state === 'attack' && (this.hostile || this.kind === 'police')) {
      targetSpeed = 3.2;
      if (distP > (this.armed ? 16 : 2.2)) desired = toPlayer.clone().normalize();
      else desired = null;
      // shoot / punch
      this.shootCd -= dt;
      if (this.shootCd <= 0 && distP < (this.armed ? 38 : 2.4) && !player.dead) {
        this.shootCd = this.armed ? rand(0.8, 1.6) : rand(0.6, 1.0);
        this.yaw = Math.atan2(toPlayer.x, toPlayer.z);
        if (this.armed) {
          if (fx) fx.muzzle(this.pos.clone().add(new THREE.Vector3(0, 1.4, 0)).add(toPlayer.clone().normalize()), toPlayer.clone().normalize());
          if (chance(clamp(0.55 - distP * 0.008, 0.12, 0.55))) ctx?.damagePlayer?.(rand(5, 11), toPlayer.clone().normalize().negate());
        } else { if (distP < 2.4 && chance(0.7)) ctx?.damagePlayer?.(rand(4, 8), toPlayer.clone().normalize().negate()); }
      }
      if (this.alarmTimer <= 0 && this.kind === 'gang' && distP > 60) { this.hostile = false; this.state = 'wander'; }
    } else if (this.state === 'flee') {
      targetSpeed = 4.2;
      const away = this.pos.clone().sub(this.threat || player.pos); if (away.lengthSq() < 0.01) away.set(rand(-1, 1), 0, rand(-1, 1));
      desired = away.normalize();
      if (this.alarmTimer <= 0) this.state = 'wander';
    } else if (this.state === 'cower') {
      targetSpeed = 0; desired = null;
      if (this.alarmTimer <= 0) this.state = 'wander';
    } else { // wander
      this.repath -= dt;
      if (!this.target || this.repath <= 0 || this.pos.distanceTo(this.target) < 2) {
        const ang = rand(0, 6.28); this.target = this.pos.clone().add(new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)).multiplyScalar(rand(8, 24)));
        this.repath = rand(3, 7);
      }
      desired = this.target.clone().sub(this.pos); if (desired.lengthSq() > 0.01) desired.normalize(); else desired = null;
      targetSpeed = 1.3;
      // dodge oncoming player vehicle
      if (player.state === 'drive' && player.vehicle && player.vehicle.speedMph > 12 && distP < 12) {
        const v = player.vehicle; const rel = this.pos.clone().sub(v.pos);
        const side = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
        desired = side.multiplyScalar(Math.sign(rel.dot(side)) || 1); targetSpeed = 4; this.alarmTimer = 1;
      }
    }

    this.speed = lerp(this.speed, desired ? targetSpeed : 0, 1 - Math.exp(-8 * dt));
    if (desired) {
      this.yaw = Math.atan2(desired.x, desired.z);
      let nx = this.pos.x + desired.x * this.speed * dt;
      let nz = this.pos.z + desired.z * this.speed * dt;
      const col = city.collide(nx, nz, 0.4); nx = col.x; nz = col.z;
      this.pos.x = nx; this.pos.z = nz;
    }
    this.pos.y = city.groundHeightAt(this.pos.x, this.pos.z);
    this.object.position.copy(this.pos);
    this.object.rotation.y = this.yaw;
    this._animate(dt);
  }

  _animate(dt) {
    this.phase += dt * (4 + this.speed * 1.6);
    const s = Math.sin(this.phase) * clamp(this.speed / 3, 0, 1);
    const r = this.refs;
    if (this.state === 'cower') { r.torso.rotation.x = 0.6; r.armL.rotation.x = -2; r.armR.rotation.x = -2; r.legL.rotation.x = 0; r.legR.rotation.x = 0; return; }
    r.legL.rotation.x = s; r.legR.rotation.x = -s;
    r.armL.rotation.x = (this.state === 'attack' && this.armed) ? -1.4 : -s * 0.8;
    r.armR.rotation.x = (this.state === 'attack' && this.armed) ? -1.4 : s * 0.8;
    r.torso.rotation.x = clamp(this.speed * 0.03, 0, 0.2) * (this.state === 'flee' ? 2 : 1);
  }

  dispose() { this.scene.remove(this.object); this.object.traverse(o => o.geometry?.dispose?.()); }
}
