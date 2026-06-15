import { clamp } from '../core/Rng.js';
import { makeOutfit } from '../entities/Ped.js';

const CRIME_HEAT = {
  gunfire: 6, assault: 8, carjack: 10, reckless: 2,
  kill_civ: 26, kill_gang: 14, kill_cop: 70, vehicle: 22, explosion: 40, shopRob: 60,
};
const STAR_THRESH = [22, 70, 150, 260, 400];
const DESIRED_CARS = [0, 1, 2, 3, 4, 6];
const DESIRED_COPS = [0, 0, 2, 4, 6, 9];

export class Wanted {
  constructor(refs) {
    this.refs = refs;       // {vehicles, peds, player, toast, fx}
    this.heat = 0; this.lastCrime = 99; this.stars = 0;
    this.carCd = 0; this.copCd = 0; this.bustT = 0; this.locked = false;
  }

  add(type, mult = 1) {
    if (this.locked) return;
    this.heat += (CRIME_HEAT[type] || 4) * mult;
    this.heat = clamp(this.heat, 0, 520);
    this.lastCrime = 0;
    const ns = this._calcStars();
    if (ns > this.stars) this.refs.toast?.(`Wanted level: ${ns} star${ns > 1 ? 's' : ''}`, 'bad');
    this.stars = ns;
  }
  _calcStars() { let s = 0; for (const t of STAR_THRESH) if (this.heat >= t) s++; return Math.min(5, s); }

  reset() {
    this.heat = 0; this.stars = 0; this.bustT = 0;
    // remove police units
    const vm = this.refs.vehicles;
    for (let i = vm.vehicles.length - 1; i >= 0; i--) { const v = vm.vehicles[i]; if (v.aiMode === 'police') { v.dispose(vm.scene); vm.vehicles.splice(i, 1); } }
    for (const p of this.refs.peds.peds) if (p.kind === 'police') { p.hostile = false; p.state = 'flee'; p.alarmTimer = 3; }
  }

  update(dt) {
    this.lastCrime += dt;
    const pl = this.refs.player;
    // decay
    const copsNear = this._copsNear(90);
    if (this.lastCrime > 5 && (!copsNear || this.stars === 0)) this.heat -= dt * (this.stars >= 4 ? 5 : 8);
    else if (this.lastCrime > 12) this.heat -= dt * 3;
    this.heat = Math.max(0, this.heat);
    const ns = this._calcStars();
    if (ns < this.stars) this.refs.toast?.(ns === 0 ? 'You lost the cops' : `Wanted level: ${ns}`, ns === 0 ? 'good' : 'bad');
    this.stars = ns;

    if (this.stars === 0) return;

    // spawn police cars
    this.carCd -= dt;
    const cars = this.refs.vehicles.vehicles.filter(v => v.aiMode === 'police').length;
    if (this.carCd <= 0 && cars < DESIRED_CARS[this.stars]) { this.carCd = 3.5; this.refs.vehicles.spawnPoliceCar(pl.pos); }

    // spawn foot cops
    this.copCd -= dt;
    const cops = this.refs.peds.peds.filter(p => p.kind === 'police' && !p.dead).length;
    if (this.copCd <= 0 && cops < DESIRED_COPS[this.stars]) {
      this.copCd = 2.5;
      const a = Math.random() * 6.28, r = 22 + Math.random() * 16;
      const x = pl.pos.x + Math.cos(a) * r, z = pl.pos.z + Math.sin(a) * r;
      const cop = this.refs.peds.spawnPed(x, z, makeOutfit('police'));
      cop.hostile = true; cop.state = 'attack'; cop.armed = true;
    }

    // busted: a cop right next to you on foot
    if (pl.state === 'foot' && !pl.dead) {
      const close = this.refs.peds.peds.some(p => p.kind === 'police' && !p.dead && p.pos.distanceTo(pl.pos) < 2.6);
      if (close) { this.bustT += dt; if (this.bustT > 1.4) this.refs.onBusted?.(); }
      else this.bustT = Math.max(0, this.bustT - dt);
    } else this.bustT = 0;
  }

  _copsNear(r) {
    const pl = this.refs.player;
    return this.refs.vehicles.vehicles.some(v => v.aiMode === 'police' && v.pos.distanceTo(pl.pos) < r)
      || this.refs.peds.peds.some(p => p.kind === 'police' && !p.dead && p.pos.distanceTo(pl.pos) < r);
  }
}
