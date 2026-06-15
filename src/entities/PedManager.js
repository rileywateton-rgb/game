import * as THREE from 'three';
import { Ped, makeOutfit } from './Ped.js';
import { districtAt } from '../data/world.js';
import { rand, chance } from '../core/Rng.js';

export class PedManager {
  constructor(scene, city, fx, settings) {
    this.scene = scene; this.city = city; this.fx = fx; this.settings = settings;
    this.peds = []; this.refs = {}; this.spawnCd = 0;
  }
  setRefs(r) { this.refs = r; }

  _outfitFor(x, z) {
    const d = districtAt(x, z);
    const r = Math.random();
    if (d.gang && d.theme === 'slums' && r < 0.32) return makeOutfit('gang', d.gang);
    if (d.gang && d.theme === 'downtown' && r < 0.18) return makeOutfit('gang', d.gang);
    if (d.theme === 'docks' && r < 0.4) return makeOutfit('worker');
    if (r < 0.06) return makeOutfit('taxi');
    return makeOutfit('civilian');
  }

  spawnPed(x, z, outfit) {
    const p = new Ped(this.scene, x, z, outfit || this._outfitFor(x, z));
    this.peds.push(p); return p;
  }

  spawnNear(playerPos) {
    const cap = this.settings.preset.pedCount;
    if (this.peds.filter(p => !p.dead).length >= cap) return;
    for (let i = 0; i < 12; i++) {
      const rp = this.city.randomRoadPoint();
      // push onto sidewalk
      const x = rp.x + rp.dir.y * 7, z = rp.z - rp.dir.x * 7;
      const d = Math.hypot(x - playerPos.x, z - playerPos.z);
      if (d > 26 && d < this.settings.preset.drawDistance * 0.55) { this.spawnPed(x, z); return; }
    }
  }

  broadcastAlarm(pos, radius = 30, intensity = 1) {
    for (const p of this.peds) {
      if (p.dead) continue;
      if (p.pos.distanceTo(pos) < radius) p.alarm(pos, intensity);
    }
  }

  // make all gang peds of a faction within radius hostile (turf war / mission)
  makeHostile(gangId, pos, radius = 9999) {
    for (const p of this.peds) {
      if (p.dead || p.kind !== 'gang') continue;
      if (gangId && p.gang !== gangId) continue;
      if (p.pos.distanceTo(pos) < radius) { p.hostile = true; p.state = 'attack'; }
    }
  }

  countHostile() { return this.peds.filter(p => !p.dead && (p.hostile || p.kind === 'police') && p.state === 'attack').length; }

  update(dt, env) {
    const pl = this.refs.player; const ppos = pl ? pl.pos : new THREE.Vector3();
    const ctx = { damagePlayer: this.refs.damagePlayer };
    for (const p of this.peds) p.update(dt, this.city, pl, this.fx, ctx);

    // streaming despawn
    const dd = this.settings.preset.drawDistance;
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      const dist = p.pos.distanceTo(ppos);
      const goneDead = p.dead && (p._t = (p._t || 0) + dt) > 14;
      if ((dist > dd * 0.6 && !p.hostile) || goneDead) { p.dispose(); this.peds.splice(i, 1); }
    }

    this.spawnCd -= dt;
    if (this.spawnCd <= 0) { this.spawnCd = 0.4; if (pl) this.spawnNear(ppos); }
  }

  clear(keepHostile = false) {
    for (let i = this.peds.length - 1; i >= 0; i--) {
      if (keepHostile && this.peds[i].hostile) continue;
      this.peds[i].dispose(); this.peds.splice(i, 1);
    }
  }
}
