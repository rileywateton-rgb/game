import * as THREE from 'three';
import { LOCATIONS } from '../data/world.js';
import { makeOutfit } from '../entities/Ped.js';
import { rand, pick, clamp } from '../core/Rng.js';

const V = THREE.Vector3;
const loc = (id) => LOCATIONS.find(l => l.id === id);

// ---- Story + side mission definitions ----
// Each mission is a list of steps interpreted by the manager.
export const MISSIONS = [
  {
    id: 'm1', name: 'Smoke Test', giver: { x: -300, z: 300 }, color: 0x21e6c1, story: true,
    intro: "Marisol: \"Welcome home, Dice. Grab the car out front and run a package to Saint Cross. Don't keep me waiting.\"",
    reward: 1500, rep: { vipers: 8 },
    steps: [
      { type: 'getcar', def: 'sentinel', pos: { x: -318, z: 312 }, text: 'Get in the car outside the safehouse' },
      { type: 'deliver', pos: { x: -30, z: 300 }, text: 'Deliver the package to Saint Cross Market' },
      { type: 'goto', pos: { x: -300, z: 300 }, text: 'Return to the safehouse' },
    ],
  },
  {
    id: 'm2', name: 'Turf Burn', giver: { x: -300, z: 300 }, color: 0xc0392b, story: true, requires: 'm1',
    intro: "Marisol: \"Southside Nines are pushing into Rust Row. Go remind them whose block this is.\"",
    reward: 2500, rep: { vipers: 12, southside: -20 },
    steps: [
      { type: 'goto', pos: { x: -300, z: 240 }, text: 'Drive to the Rust Row standoff' },
      { type: 'killgang', gang: 'southside', count: 6, near: { x: -300, z: 220 }, text: 'Wipe out the Southside crew' },
      { type: 'escape', stars: 2, text: 'Lose the cops' },
    ],
  },
  {
    id: 'm3', name: 'Hot Wheels', giver: { x: -300, z: 300 }, color: 0xffb627, story: true, requires: 'm2',
    intro: "Fence: \"There's a Komet Vortex parked in Sterling Heights. Boost it and bring it to the garage. Clean.\"",
    reward: 4000, rep: { vipers: 8 },
    steps: [
      { type: 'getcar', def: 'vortex', pos: { x: 60, z: -300 }, text: 'Steal the Komet Vortex in Sterling Heights' },
      { type: 'escape', stars: 2, keepCar: true, text: 'Shake the heat — keep the car intact' },
      { type: 'deliver', pos: { x: -318, z: 282 }, def: 'vortex', text: 'Drop the Vortex at the home garage' },
    ],
  },
  {
    id: 'm4', name: 'Dock Run', giver: { x: -300, z: 300 }, color: 0x2e86c1, story: true, requires: 'm3',
    intro: "Marisol: \"Harbor Wolves jacked our shipment at Ironport. Take it back and torch their cars.\"",
    reward: 5000, rep: { wolves: -25, vipers: 10 },
    steps: [
      { type: 'goto', pos: { x: 300, z: -40 }, text: 'Get to Ironport Docks' },
      { type: 'destroyveh', spawn: 'stallion', count: 3, gang: 'wolves', text: 'Destroy the Harbor Wolves vehicles' },
      { type: 'deliver', pos: { x: -300, z: 300 }, text: 'Run the shipment back to the safehouse' },
    ],
  },
  {
    id: 'm5', name: 'The Setup', giver: { x: -300, z: 300 }, color: 0x9b59ff, story: true, requires: 'm4',
    intro: "Marisol: \"Before the big score we need our hacker out of Civic alive. Escort him — Goldcrest sent shooters.\"",
    reward: 6500, rep: { syndicate: -20 },
    steps: [
      { type: 'goto', pos: { x: -60, z: 60 }, text: 'Meet the hacker at Saint Veda Hospital' },
      { type: 'protect', from: { x: -60, z: 60 }, to: { x: -300, z: 300 }, gang: 'syndicate', text: 'Escort the hacker to the safehouse' },
    ],
  },
  {
    id: 'm6', name: 'Crown of Solace', giver: { x: -300, z: 300 }, color: 0xff2e88, story: true, requires: 'm5', boss: true,
    intro: "Marisol: \"This is it. Vance Kroll runs the Goldcrest Syndicate from the hills. End him and the city is ours.\"",
    reward: 15000, rep: { syndicate: -60, vipers: 30 },
    steps: [
      { type: 'goto', pos: { x: -300, z: -300 }, text: 'Storm the Goldcrest mansion' },
      { type: 'killgang', gang: 'syndicate', count: 8, near: { x: -300, z: -300 }, text: 'Cut through the Syndicate guards' },
      { type: 'boss', near: { x: -300, z: -300 }, text: 'Take down Vance Kroll' },
      { type: 'escape', stars: 4, text: 'Escape New Solace PD' },
    ],
  },
  // ---- Side missions ----
  {
    id: 'taxi', name: 'Yellow Line (Taxi)', giver: loc('taxi'), color: 0xf4c20d, side: true,
    intro: "Dispatch: \"Need a wheelman on the Yellow Line. Pick up fares, drop 'em off. $250 a head.\"",
    reward: 0, fares: 4,
    steps: [{ type: 'taxi', fares: 4, fare: 280, text: 'Pick up a fare (get in a taxi)' }],
  },
  {
    id: 'race1', name: 'Harbor Sprint (Race)', giver: { x: 250, z: 130 }, color: 0x21e6c1, side: true,
    intro: "Racer: \"Three laps round the docks. Five grand says you can't take it.\"",
    reward: 5000,
    steps: [{ type: 'race', laps: 2, opponents: 3, checkpoints: [{ x: 300, z: -40 }, { x: 300, z: 300 }, { x: 180, z: 300 }, { x: 180, z: -40 }], text: 'Win the Harbor Sprint' }],
  },
];

export class Missions {
  constructor(ctx) {
    this.ctx = ctx;        // {scene, player, vehicles, peds, city, fx, progress, wanted, hud}
    this.active = null; this.step = 0; this.spawned = { peds: [], vehicles: [] };
    this.target = null;    // {x,z,color,r}
    this.data = {};        // per-step scratch
    this._buildMarker();
    this.cooldownGivers = {};
  }

  _buildMarker() {
    this.marker = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.18, 8, 24), new THREE.MeshBasicMaterial({ color: 0xffb627 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.4;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 50, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffb627, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
    beam.position.y = 25;
    this.marker.add(ring, beam); this.marker.visible = false;
    this.ctx.scene.add(this.marker);
    this.markerRing = ring; this.markerBeam = beam;
  }

  givers() {
    const p = this.ctx.progress;
    return MISSIONS.filter(m => {
      if (p.missions[m.id] && m.story) return false;          // story one-shot
      if (m.requires && !p.missions[m.requires]) return false; // gated
      if (this.active && this.active.id === m.id) return false;
      return true;
    }).map(m => ({ id: m.id, x: m.giver.x, z: m.giver.z, color: m.color, name: m.name, story: m.story }));
  }

  canStart(id) {
    if (this.active) return false;
    return this.givers().some(g => g.id === id);
  }

  start(id) {
    const m = MISSIONS.find(x => x.id === id); if (!m || this.active) return;
    this.active = m; this.step = 0; this.data = {};
    this.ctx.hud.subtitle(m.intro, 6);
    this.ctx.toast?.(`Mission started: ${m.name}`, 'good');
    this._begin();
  }

  _begin() {
    const s = this.active.steps[this.step]; this.data = {};
    this.ctx.hud.objective(this.active.name, s.text);
    this._cleanupSpawned();
    if (s.pos) this._setTarget(s.pos.x, s.pos.z, this.active.color, s.inVehicle ? 8 : 6);
    else this.target = null;

    if (s.type === 'getcar' && s.def && s.pos) {
      const v = this.ctx.vehicles.parkedAt(s.def, s.pos.x, s.pos.z, 0);
      v.protectedFromDespawn = true; this.spawned.vehicles.push(v); this.data.car = v;
      this._setTarget(s.pos.x, s.pos.z, this.active.color, 4);
    }
    if (s.type === 'killgang') this.data.spawnArea = s.near;
    if (s.type === 'protect') this._startProtect(s);
    if (s.type === 'race') this._startRace(s);
    if (s.type === 'taxi') { this.data.fares = 0; this.data.phase = 'pickup'; }
    if (s.type === 'destroyveh') this.data.spawnArea = { x: this.active.steps[this.step].pos?.x ?? this.ctx.player.pos.x };
  }

  _setTarget(x, z, color, r = 6) {
    this.target = { x, z, color, r };
    this.marker.position.set(x, 0, z); this.marker.visible = true;
    this.markerRing.material.color.setHex(color); this.markerBeam.material.color.setHex(color);
  }

  _spawnHostiles(count, center, gang) {
    const arr = [];
    for (let i = 0; i < count; i++) {
      const a = rand(0, 6.28), r = rand(6, 22);
      const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
      const p = this.ctx.peds.spawnPed(x, z, makeOutfit('gang', gang));
      p.hostile = true; p.state = 'attack'; p.armed = rand() < 0.7; p.health = 90;
      this.spawned.peds.push(p); arr.push(p);
    }
    return arr;
  }

  _startProtect(s) {
    const ally = this.ctx.peds.spawnPed(s.from.x, s.from.z, makeOutfit('civilian'));
    ally.isAlly = true; ally.health = 100; ally.maxHealth = 100;
    this.spawned.peds.push(ally); this.data.ally = ally; this.data.to = s.to; this.data.ambushCd = 4;
    this._setTarget(s.to.x, s.to.z, this.active.color, 7);
  }

  _startRace(s) {
    this.data.cp = 0; this.data.lap = 0; this.data.checkpoints = s.checkpoints; this.data.laps = s.laps;
    this.data.opps = [];
    for (let i = 0; i < s.opponents; i++) {
      const v = this.ctx.vehicles.spawn('stallion', s.checkpoints[0].x + rand(-5, 5), s.checkpoints[0].z + rand(-5, 5), 0, 'scripted');
      v.protectedFromDespawn = true; this.spawned.vehicles.push(v);
      this.data.opps.push({ v, cp: 0, lap: 0 });
    }
    const c0 = s.checkpoints[0]; this._setTarget(c0.x, c0.z, this.active.color, 9);
  }

  fail(reason) {
    this.ctx.toast?.(`Mission failed: ${reason}`, 'bad');
    this.ctx.hud.objective('', '');
    this._cleanupSpawned(); this.active = null; this.marker.visible = false; this.target = null;
  }

  complete() {
    const m = this.active;
    this.ctx.progress.addMoney(m.reward, 'Mission reward');
    if (m.rep) for (const g in m.rep) this.ctx.progress.addRep(g, m.rep[g]);
    if (m.story) this.ctx.progress.missions[m.id] = true;
    this.ctx.hud.bigToast(`MISSION PASSED`, `${m.name}  ·  +$${m.reward.toLocaleString()}`);
    this.ctx.hud.objective('', '');
    this._cleanupSpawned(); this.active = null; this.marker.visible = false; this.target = null;
    this.ctx.progress.save();
  }

  _cleanupSpawned() {
    for (const v of this.spawned.vehicles) { if (!v.isPlayer) { const i = this.ctx.vehicles.vehicles.indexOf(v); if (i >= 0) { v.dispose(this.ctx.scene); this.ctx.vehicles.vehicles.splice(i, 1); } } }
    for (const p of this.spawned.peds) { if (!p.dead) { const i = this.ctx.peds.peds.indexOf(p); if (i >= 0) { p.dispose(); this.ctx.peds.peds.splice(i, 1); } } }
    this.spawned = { peds: [], vehicles: [] };
  }

  update(dt) {
    if (this.marker.visible) { this.markerRing.rotation.z += dt * 1.5; this.marker.position.y = 0; }
    if (!this.active) return;
    if (this.ctx.player.dead) { return; } // handled by respawn; mission persists or fail on wasted handled in main
    const s = this.active.steps[this.step];
    let done = false;
    switch (s.type) {
      case 'goto': case 'deliver': done = this._upGoto(s, dt); break;
      case 'getcar': done = this._upGetcar(s); break;
      case 'killgang': done = this._upKill(s, dt); break;
      case 'destroyveh': done = this._upDestroy(s, dt); break;
      case 'escape': done = this._upEscape(s, dt); break;
      case 'protect': done = this._upProtect(s, dt); break;
      case 'boss': done = this._upBoss(s, dt); break;
      case 'race': done = this._upRace(s, dt); break;
      case 'taxi': done = this._upTaxi(s, dt); break;
    }
    if (done) {
      this.step++;
      if (this.step >= this.active.steps.length) this.complete();
      else this._begin();
    }
  }

  _playerPos() { return this.ctx.player.pos; }

  _upGoto(s, dt) {
    const inCar = this.ctx.player.state === 'drive';
    if (s.type === 'deliver') {
      if (s.def && (!inCar || this.ctx.player.vehicle?.def.id !== s.def)) { this.ctx.hud.subtitle('Keep the target car!', 1); }
    }
    const d = Math.hypot(this._playerPos().x - s.pos.x, this._playerPos().z - s.pos.z);
    if (s.type === 'deliver' && s.def) { if (!inCar || this.ctx.player.vehicle?.def.id !== s.def) return false; }
    return d < (s.r || (inCar ? 7 : 5));
  }

  _upGetcar(s) {
    if (this.ctx.player.state !== 'drive') return false;
    if (s.def && this.data.car) return this.ctx.player.vehicle === this.data.car;
    return true;
  }

  _upKill(s, dt) {
    const center = s.near; const d = Math.hypot(this._playerPos().x - center.x, this._playerPos().z - center.z);
    if (!this.data.spawnedEnemies) { if (d < 55) { this.data.spawnedEnemies = this._spawnHostiles(s.count, center, s.gang); this.ctx.hud.objective(this.active.name, `Defeat the ${s.gang} crew (0/${s.count})`); } else { this._setTarget(center.x, center.z, this.active.color, 10); return false; } }
    this.target = null; this.marker.visible = false;
    const alive = this.data.spawnedEnemies.filter(p => !p.dead).length;
    this.ctx.hud.objective(this.active.name, `Defeat the crew (${s.count - alive}/${s.count})`);
    return alive === 0;
  }

  _upDestroy(s, dt) {
    if (!this.data.targets) {
      this.data.targets = [];
      for (let i = 0; i < s.count; i++) {
        const a = rand(0, 6.28), r = rand(12, 30); const px = this._playerPos().x + Math.cos(a) * r, pz = this._playerPos().z + Math.sin(a) * r;
        const v = this.ctx.vehicles.spawn(s.spawn, px, pz, rand(0, 6.28), 'traffic');
        v.protectedFromDespawn = true; v.scared = 9999; v.desiredSpeed = v.topSpeed * 0.8;
        this.spawned.vehicles.push(v); this.data.targets.push(v);
      }
    }
    const t = this.data.targets.find(v => !v.dead);
    if (t) this._setTarget(t.pos.x, t.pos.z, this.active.color, 5);
    const left = this.data.targets.filter(v => !v.dead).length;
    this.ctx.hud.objective(this.active.name, `Destroy enemy vehicles (${s.count - left}/${s.count})`);
    return left === 0;
  }

  _upEscape(s, dt) {
    if (!this.data.set) { this.ctx.wanted.heat = [22, 70, 150, 260, 400][clamp(s.stars - 1, 0, 4)] + 10; this.data.set = true; this.marker.visible = false; this.target = null; }
    if (s.keepCar && this.ctx.player.state === 'drive' && this.ctx.player.vehicle?.dead) { this.fail('the car was wrecked'); return false; }
    this.ctx.hud.objective(this.active.name, `Lose the cops (${this.ctx.wanted.stars}★)`);
    return this.ctx.wanted.stars === 0;
  }

  _upProtect(s, dt) {
    const ally = this.data.ally; if (!ally || ally.dead) { this.fail('the escort was killed'); return false; }
    // walk ally toward goal
    ally.target = new V(this.data.to.x, 0, this.data.to.z); ally.repath = 99; if (ally.state === 'wander') ally.state = 'wander';
    // enemies near ally damage it
    for (const p of this.spawned.peds) { if (p.hostile && !p.dead && p.pos.distanceTo(ally.pos) < 2.6) ally.health -= dt * 14; }
    if (ally.health <= 0) { ally.die(new V()); this.fail('the escort was killed'); return false; }
    // ambush waves
    this.data.ambushCd -= dt;
    if (this.data.ambushCd <= 0 && Math.hypot(ally.pos.x - this.data.to.x, ally.pos.z - this.data.to.z) > 25) {
      this.data.ambushCd = rand(9, 14); this._spawnHostiles(2, ally.pos.clone().add(new V(rand(-18, 18), 0, rand(-18, 18))), s.gang);
    }
    this._setTarget(this.data.to.x, this.data.to.z, this.active.color, 7);
    this.ctx.hud.objective(this.active.name, `Escort the hacker  ·  HP ${Math.max(0, Math.round(ally.health))}`);
    return Math.hypot(ally.pos.x - this.data.to.x, ally.pos.z - this.data.to.z) < 6;
  }

  _upBoss(s, dt) {
    if (!this.data.boss) {
      const b = this.ctx.peds.spawnPed(s.near.x + 6, s.near.z, makeOutfit('gang', 'syndicate'));
      b.health = 420; b.hostile = true; b.state = 'attack'; b.armed = true; b.isBoss = true;
      b.object.scale.set(1.18, 1.18, 1.18); this.spawned.peds.push(b); this.data.boss = b;
      // bodyguards
      this._spawnHostiles(3, s.near, 'syndicate');
    }
    const b = this.data.boss;
    if (b.dead) return true;
    this._setTarget(b.pos.x, b.pos.z, this.active.color, 4); this.marker.visible = true;
    this.ctx.hud.objective(this.active.name, `Vance Kroll  ·  HP ${Math.max(0, Math.round(b.health))}`);
    return false;
  }

  _upRace(s, dt) {
    const cps = this.data.checkpoints; const next = cps[this.data.cp % cps.length];
    this._setTarget(next.x, next.z, this.active.color, 9);
    const pp = this._playerPos();
    if (this.ctx.player.state !== 'drive') this.ctx.hud.subtitle('Get in a car!', 0.5);
    if (Math.hypot(pp.x - next.x, pp.z - next.z) < 11 && this.ctx.player.state === 'drive') {
      this.data.cp++; if (this.data.cp % cps.length === 0) this.data.lap++;
      this.ctx.fx.spark(new V(next.x, 1, next.z), 8);
    }
    // opponents
    for (const o of this.data.opps) {
      const ocp = cps[o.cp % cps.length];
      const v = o.v; const dy = Math.atan2(ocp.x - v.pos.x, ocp.z - v.pos.z); let diff = ((dy - v.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      v.controls.steer = clamp(diff * 2, -1, 1); v.controls.throttle = 1; v.controls.brake = false; v.controls.handbrake = 0;
      if (Math.hypot(v.pos.x - ocp.x, v.pos.z - ocp.z) < 11) { o.cp++; if (o.cp % cps.length === 0) o.lap++; }
      if (o.lap >= this.data.laps) { this.fail('you were beaten'); return false; }
    }
    const total = this.data.laps * cps.length;
    this.ctx.hud.objective(this.active.name, `Lap ${Math.min(this.data.lap + 1, this.data.laps)}/${this.data.laps}  ·  CP ${this.data.cp % cps.length + 1}/${cps.length}`);
    return this.data.cp >= total;
  }

  _upTaxi(s, dt) {
    if (this.ctx.player.state !== 'drive' || this.ctx.player.vehicle?.def.cls !== 'taxi') {
      this.ctx.hud.objective(this.active.name, `Get in a taxi  ·  Fares ${this.data.fares}/${s.fares}`);
      this._setTarget(LOCATIONS.find(l => l.type === 'taxidepot').x, LOCATIONS.find(l => l.type === 'taxidepot').z, this.active.color, 8);
      return false;
    }
    if (this.data.phase === 'pickup') {
      if (!this.data.pickPos) { const p = this.ctx.city.randomRoadPoint(); this.data.pickPos = p; }
      this._setTarget(this.data.pickPos.x, this.data.pickPos.z, 0xf4c20d, 7);
      this.ctx.hud.objective(this.active.name, `Pick up fare ${this.data.fares + 1}/${s.fares}`);
      if (Math.hypot(this._playerPos().x - this.data.pickPos.x, this._playerPos().z - this.data.pickPos.z) < 8) {
        this.data.phase = 'dropoff'; this.data.pickPos = null;
        const d = this.ctx.city.randomRoadPoint(); this.data.dropPos = d; this.ctx.hud.subtitle('Fare: "Take me across town, step on it!"', 3);
      }
    } else {
      this._setTarget(this.data.dropPos.x, this.data.dropPos.z, 0x21e6c1, 7);
      this.ctx.hud.objective(this.active.name, `Drop off fare  ·  $${s.fare}`);
      if (Math.hypot(this._playerPos().x - this.data.dropPos.x, this._playerPos().z - this.data.dropPos.z) < 8) {
        this.ctx.progress.addMoney(s.fare, 'Taxi fare'); this.data.fares++; this.data.phase = 'pickup';
        if (this.data.fares >= s.fares) return true;
      }
    }
    return false;
  }
}
