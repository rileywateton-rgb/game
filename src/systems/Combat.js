import * as THREE from 'three';
import { clamp, rand } from '../core/Rng.js';

export const WEAPONS = {
  fists:   { id:'fists',   name:'Fists',         type:'melee', dmg:14, rate:0.34, range:2.3, slot:1 },
  bat:     { id:'bat',     name:'Baseball Bat',  type:'melee', dmg:34, rate:0.5,  range:2.7, slot:1 },
  pistol:  { id:'pistol',  name:'9mm Pistol',    type:'gun', dmg:26, rate:0.2,  range:95, mag:12, auto:false, spread:0.012, recoil:0.02, slot:2 },
  smg:     { id:'smg',     name:'Stinger SMG',   type:'gun', dmg:16, rate:0.072,range:80, mag:30, auto:true,  spread:0.035, recoil:0.012, slot:3 },
  shotgun: { id:'shotgun', name:'Breaker Shotgun',type:'gun', dmg:11, rate:0.82, range:36, mag:6,  auto:false, spread:0.09, pellets:8, recoil:0.05, slot:4 },
};

function mat(c, rough = 0.6, metal = 0.5) { return new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal }); }
function buildWeaponModel(id) {
  const g = new THREE.Group();
  if (id === 'pistol') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.18, 0.34), mat(0x22242a)); const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.2), mat(0x33363c)); bar.position.set(0, 0.06, 0.22); g.add(b, bar); }
  else if (id === 'smg') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.5), mat(0x202227)); const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.1), mat(0x16181c)); m.position.set(0, -0.18, 0.05); g.add(b, m); }
  else if (id === 'shotgun') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.8), mat(0x2a1c12, 0.7, 0.2)); const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 8), mat(0x33363c)); bar.rotation.x = Math.PI / 2; bar.position.z = 0.1; bar.position.y = 0.06; g.add(b, bar); }
  else if (id === 'bat') { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.9, 8), mat(0x9c6a3a, 0.8, 0)); b.rotation.x = Math.PI / 2; g.add(b); }
  g.rotation.x = -Math.PI / 2; // align barrel roughly with arm forward
  g.position.set(0, -0.1, 0.1);
  return g;
}

export class Combat {
  constructor(ctx) {
    this.ctx = ctx;                 // {scene, player, getPeds, getVehicles, fx, city, onCrime, onKill, toast}
    this.owned = { fists: true };
    this.ammo = { pistol: 0, smg: 0, shotgun: 0 };
    this.reserve = { pistol: 0, smg: 0, shotgun: 0 };
    this.current = 'fists';
    this.cd = 0; this.reloadT = 0; this.handModel = null;
    this.raycaster = new THREE.Raycaster();
    this._equip('fists');
  }

  give(id, ammo = 0) {
    this.owned[id] = true;
    if (WEAPONS[id].type === 'gun') { this.reserve[id] = (this.reserve[id] || 0) + ammo; if (!this.ammo[id]) this.ammo[id] = Math.min(WEAPONS[id].mag, this.reserve[id]); this.reserve[id] -= Math.min(WEAPONS[id].mag, this.reserve[id]); }
  }
  hasGun() { return WEAPONS[this.current].type === 'gun'; }

  _equip(id) {
    if (!this.owned[id]) return;
    this.current = id; this.reloadT = 0;
    const hand = this.ctx.player.refs.armR.hand;
    if (this.handModel) hand.remove(this.handModel);
    this.handModel = id === 'fists' ? null : buildWeaponModel(id);
    if (this.handModel) hand.add(this.handModel);
    this.ctx.player.equippedRanged = this.hasGun();
  }

  reEquip() { this._equip(this.current); }

  cycle(n) {
    const order = ['fists', 'bat', 'pistol', 'smg', 'shotgun'].filter(w => this.owned[w]);
    const i = order.indexOf(this.current);
    this._equip(order[(i + n + order.length) % order.length]);
  }
  selectSlot(slot) {
    const found = Object.values(WEAPONS).find(w => w.slot === slot && this.owned[w.id]);
    // prefer a different one if same slot has two (fists/bat, etc.)
    const sameSlot = Object.values(WEAPONS).filter(w => w.slot === slot && this.owned[w.id]);
    if (!sameSlot.length) return;
    const idx = sameSlot.findIndex(w => w.id === this.current);
    this._equip(sameSlot[(idx + 1) % sameSlot.length].id);
  }

  update(dt, input) {
    if (this.cd > 0) this.cd -= dt;
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this._finishReload(); }
    const pl = this.ctx.player; if (pl.dead || pl.state === 'drive') return;

    if (input.hit('Digit1')) this.selectSlot(1);
    if (input.hit('Digit2')) this.selectSlot(2);
    if (input.hit('Digit3')) this.selectSlot(3);
    if (input.hit('Digit4')) this.selectSlot(4);
    if (input.hit('KeyQ')) this.cycle(-1);
    if (input.hit('KeyE')) this.cycle(1);
    if (input.hit('KeyR') && this.hasGun()) this.reload();

    const w = WEAPONS[this.current];
    const wantFire = w.auto ? input.mouse.left : input.mouse.leftPressed;
    if (wantFire && this.cd <= 0 && this.reloadT <= 0) {
      if (w.type === 'melee') this._melee(w);
      else this._shoot(w);
    }
  }

  reload() {
    const w = WEAPONS[this.current];
    if (this.ammo[w.id] >= w.mag || this.reserve[w.id] <= 0 || this.reloadT > 0) return;
    this.reloadT = 1.4; this.ctx.toast?.('Reloading…');
  }
  _finishReload() {
    const w = WEAPONS[this.current]; const need = w.mag - this.ammo[w.id];
    const take = Math.min(need, this.reserve[w.id]);
    this.ammo[w.id] += take; this.reserve[w.id] -= take;
  }

  _melee(w) {
    this.cd = w.rate; this.ctx.player.punch();
    const pl = this.ctx.player;
    const fwd = new THREE.Vector3(Math.sin(pl.yaw), 0, Math.cos(pl.yaw));
    const origin = pl.pos.clone().add(new THREE.Vector3(0, 1.2, 0));
    let hitAny = false;
    for (const p of this.ctx.getPeds()) {
      if (p.dead) continue;
      const to = p.pos.clone().sub(pl.pos); to.y = 0; const d = to.length();
      if (d < w.range && to.normalize().dot(fwd) > 0.4) { p.hit(w.dmg, fwd, this.ctx.fx, this.ctx.onKill && ((pp) => this.ctx.onKill(pp, 'melee'))); hitAny = true; }
    }
    // smash nearby vehicles a little
    for (const v of this.ctx.getVehicles()) { if (v.isPlayer) continue; if (v.pos.distanceTo(origin) < w.range + 1.5) v.damage(w.dmg * 0.5, this.ctx.fx); }
    if (hitAny) this.ctx.onCrime?.('assault');
  }

  _shoot(w) {
    if (this.ammo[w.id] <= 0) { if (this.reserve[w.id] > 0) this.reload(); else this.ctx.toast?.('Out of ammo'); this.cd = 0.2; return; }
    this.cd = w.rate; this.ammo[w.id]--;
    const pl = this.ctx.player;
    const { origin, dir } = pl.aimRay();
    pl.camPitch = clamp(pl.camPitch - w.recoil, -0.55, 1.1);
    const muzzle = origin.clone().addScaledVector(dir, 1.2);
    this.ctx.fx.muzzle(muzzle, dir);
    const pellets = w.pellets || 1;
    for (let i = 0; i < pellets; i++) {
      const d = dir.clone();
      d.x += rand(-w.spread, w.spread); d.y += rand(-w.spread, w.spread); d.z += rand(-w.spread, w.spread); d.normalize();
      this._raycastHit(origin, d, w);
    }
    this.ctx.onCrime?.('gunfire');
  }

  _raycastHit(origin, dir, w) {
    // wall distance (march)
    let wallDist = w.range;
    for (let t = 2; t < w.range; t += 2.5) {
      const px = origin.x + dir.x * t, pz = origin.z + dir.z * t, py = origin.y + dir.y * t;
      if (py < 0.2) { wallDist = t; break; }
      if (this.ctx.city.collide(px, pz, 0.2).hit && py < 60) { wallDist = t; break; }
    }
    // entity hit
    this.raycaster.set(origin, dir); this.raycaster.far = wallDist;
    const targets = [];
    for (const p of this.ctx.getPeds()) if (!p.dead) targets.push(p.object);
    for (const v of this.ctx.getVehicles()) if (!v.isPlayer) targets.push(v.mesh);
    const hits = this.raycaster.intersectObjects(targets, true);
    if (hits.length) {
      const h = hits[0];
      let obj = h.object; while (obj && !obj.userData.__owner && obj.parent) { obj = obj.parent; }
      const owner = this._ownerOf(h.object);
      if (owner) {
        if (owner.isPed) owner.ref.hit(w.dmg, dir, this.ctx.fx, this.ctx.onKill && ((pp) => this.ctx.onKill(pp, 'gun')));
        else { owner.ref.damage(w.dmg * 0.6, this.ctx.fx); this.ctx.fx.spark(h.point); }
      } else this.ctx.fx.spark(h.point);
      return;
    }
    // hit wall/ground
    const end = origin.clone().addScaledVector(dir, wallDist);
    this.ctx.fx.spark(end, 4);
  }

  _ownerOf(mesh) {
    for (const p of this.ctx.getPeds()) { if (!p.dead && this._inTree(mesh, p.object)) return { isPed: true, ref: p }; }
    for (const v of this.ctx.getVehicles()) { if (!v.isPlayer && this._inTree(mesh, v.mesh)) return { isPed: false, ref: v }; }
    return null;
  }
  _inTree(node, root) { let n = node; while (n) { if (n === root) return true; n = n.parent; } return false; }

  ammoText() {
    const w = WEAPONS[this.current];
    if (w.type === 'melee') return '';
    return `${this.ammo[w.id]} / ${this.reserve[w.id]}`;
  }
  weaponName() { return WEAPONS[this.current].name; }
}
