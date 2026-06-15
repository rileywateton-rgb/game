import { Save } from './Save.js';
import { GANGS } from '../data/gangs.js';

// Persistent player progression: money, gang reputation, garage, outfits, missions, collectibles.
export class Progress {
  constructor(hud) {
    this.hud = hud;
    this.money = 500;
    this.rep = {}; for (const g of GANGS) this.rep[g.id] = 0;
    this.garage = [];            // [{id, color}]
    this.outfits = ['street'];   // owned outfit ids
    this.currentOutfit = 'street';
    this.missions = {};          // id -> true
    this.collectibles = [];      // found indices
    this.stats = { kills: 0, busted: 0, wasted: 0, stunts: 0, missionsDone: 0, distance: 0 };
    this.refs = {};
  }
  setRefs(r) { this.refs = { ...this.refs, ...r }; }

  addMoney(amount, reason) {
    this.money += amount;
    if (amount > 0) this.hud?.cashToast(`+$${amount.toLocaleString()}`, reason);
    else if (amount < 0) this.hud?.cashToast(`-$${(-amount).toLocaleString()}`, reason);
  }
  spend(amount) { if (this.money < amount) return false; this.money -= amount; this.hud?.cashToast(`-$${amount.toLocaleString()}`); return true; }
  addRep(gang, amount) {
    this.rep[gang] = Math.max(-100, Math.min(100, (this.rep[gang] || 0) + amount));
    if (amount > 0) this.hud?.toast(`Reputation up with ${GANGS.find(g => g.id === gang)?.name}`, 'good');
  }

  storeCar(def) {
    if (this.garage.find(c => c.id === def.id)) { this.hud?.toast('That car is already in your garage'); return false; }
    if (this.garage.length >= 6) { this.hud?.toast('Garage is full (6)'); return false; }
    this.garage.push({ id: def.id, color: def.color }); this.hud?.toast('Car stored in garage', 'good'); this.save(); return true;
  }

  serialize() {
    const c = this.refs.combat, p = this.refs.player, env = this.refs.env;
    return {
      money: this.money, rep: this.rep, garage: this.garage, outfits: this.outfits, currentOutfit: this.currentOutfit,
      missions: this.missions, collectibles: this.collectibles, stats: this.stats,
      weapons: c ? { owned: c.owned, ammo: c.ammo, reserve: c.reserve, current: c.current } : null,
      time: env ? env.time : 9.5,
      pos: p ? { x: p.pos.x, z: p.pos.z } : null,
    };
  }
  apply(data) {
    if (!data) return;
    Object.assign(this, { money: data.money ?? 500, rep: data.rep || this.rep, garage: data.garage || [], outfits: data.outfits || ['street'], currentOutfit: data.currentOutfit || 'street', missions: data.missions || {}, collectibles: data.collectibles || [], stats: data.stats || this.stats });
    this._pending = data;          // weapons/time/pos applied by main after systems exist
  }
  save() { Save.write(this.serialize()); }
}
