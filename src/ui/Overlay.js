import { PRESETS } from '../core/Settings.js';
import { WEAPONS } from '../systems/Combat.js';
import { VEHICLES, vehById, VEHICLE_COLORS } from '../data/vehicles.js';
import { GANGS } from '../data/gangs.js';

const OUTFITS = {
  street: { name: 'Street', price: 0, o: { skin: 0xb98b6a, shirt: 0x2b6ca8, pants: 0x2a2d33, hair: 0x20160f } },
  suit: { name: 'Sharp Suit', price: 1500, o: { skin: 0xb98b6a, shirt: 0x1b1d22, pants: 0x16181c, hair: 0x20160f } },
  track: { name: 'Tracksuit', price: 500, o: { skin: 0xb98b6a, shirt: 0xc0392b, pants: 0x222428, hair: 0x111 } },
  leather: { name: 'Leather Jacket', price: 900, o: { skin: 0xb98b6a, shirt: 0x2a1c12, pants: 0x1c2733, hair: 0x2a2018 } },
  worker: { name: 'Dock Worker', price: 300, o: { skin: 0x8a5a3a, shirt: 0xcf7a2a, pants: 0x33373d, hair: 0x111 } },
};

export class Overlay {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('overlay');
    this.inner = document.getElementById('overlay-inner');
    this.menu = document.getElementById('mainmenu');
    this.open = false; this.context = null;
  }

  _show(html) {
    this.inner.innerHTML = html;
    this.root.classList.remove('hidden');
    this.open = true;
    this.game.setPaused(true);
    this.inner.querySelectorAll('[data-close]').forEach(b => b.onclick = () => this.close());
  }
  close() {
    this.root.classList.add('hidden'); this.open = false; this.context = null;
    this.game.setPaused(false);
  }

  // ---------------- Pause / phone ----------------
  openPhone() {
    const p = this.game.progress;
    const repRows = GANGS.map(g => {
      const r = p.rep[g.id] || 0; const w = (r + 100) / 2;
      return `<div class="row"><div><div class="name">${g.name}</div><div class="desc">${g.desc}</div></div>
        <div class="meter" style="width:140px"><div style="height:100%;width:${w}%;background:#${g.color.toString(16)}"></div></div></div>`;
    }).join('');
    const story = (typeof this.game.missions !== 'undefined') ? this.game.missions : null;
    this._show(`
      <h2>📱 <span class="accent">Dice's Phone</span></h2>
      <div class="sub">New Solace · ${this.game.environment.clockString()} · Day progress</div>
      <div class="row"><div><div class="name">Cash</div></div><div class="price">$${p.money.toLocaleString()}</div></div>
      <div class="row"><div><div class="name">Missions complete</div></div><div>${Object.keys(p.missions).length}/6 story</div></div>
      <div class="row"><div><div class="name">Collectibles</div></div><div>${p.collectibles.length}/30 hidden packages</div></div>
      <div class="row"><div><div class="name">Stats</div><div class="desc">Kills ${p.stats.kills} · Busted ${p.stats.busted} · Wasted ${p.stats.wasted} · Stunts ${p.stats.stunts}</div></div></div>
      <h2 style="margin-top:18px;font-size:18px">Gang Reputation</h2>${repRows}
      <div class="overlay-foot">
        <button class="overlay-btn" id="ph-save">Save Game</button>
        <button class="overlay-btn" id="ph-settings">Settings</button>
        <button class="overlay-btn" id="ph-menu">Quit to Menu</button>
        <button class="overlay-btn" data-close>Resume</button>
      </div>`);
    this.inner.querySelector('#ph-save').onclick = () => { this.game.saveGame(); this.game.hud.toast('Game saved', 'good'); };
    this.inner.querySelector('#ph-settings').onclick = () => this.openSettings(true);
    this.inner.querySelector('#ph-menu').onclick = () => { this.game.saveGame(); this.close(); this.game.toMainMenu(); };
  }

  // ---------------- Settings ----------------
  openSettings(fromPhone = false) {
    const s = this.game.settings; const cur = s.data.preset;
    const presetBtns = Object.keys(PRESETS).map(k => `<button data-preset="${k}" class="${k === cur ? 'active' : ''}">${k}</button>`).join('');
    this._show(`
      <h2>⚙ <span class="accent">Graphics &amp; Settings</span></h2>
      <div class="sub">Tuned for everything from a laptop (Low) to an RTX&nbsp;5060+ (Ultra).</div>
      <div class="row"><div><div class="name">Graphics preset</div><div class="desc">Draw distance, shadows, density, post-FX</div></div><div class="seg">${presetBtns}</div></div>
      <div class="row"><div><div class="name">Mouse sensitivity</div></div><input type="range" id="sens" min="0.3" max="2.5" step="0.05" value="${s.data.mouseSensitivity}"></div>
      <div class="row"><div><div class="name">Invert look Y</div></div><div class="seg"><button data-inv="0" class="${!s.data.invertY ? 'active' : ''}">Off</button><button data-inv="1" class="${s.data.invertY ? 'active' : ''}">On</button></div></div>
      <div class="row"><div><div class="name">Current preset details</div></div><div class="desc" id="pdet"></div></div>
      <div class="overlay-foot"><button class="overlay-btn" data-close>${fromPhone ? 'Back' : 'Done'}</button></div>`);
    const det = () => { const pr = PRESETS[this.game.settings.data.preset]; this.inner.querySelector('#pdet').textContent = `Draw ${pr.drawDistance}m · Shadows ${pr.shadows ? pr.shadowSize : 'off'} · Cars ${pr.vehicleCount} · Peds ${pr.pedCount}`; };
    this.inner.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
      this.inner.querySelectorAll('[data-preset]').forEach(x => x.classList.remove('active')); b.classList.add('active');
      s.set('preset', b.dataset.preset); this.game.applyPreset(); det();
    });
    this.inner.querySelector('#sens').oninput = (e) => s.set('mouseSensitivity', parseFloat(e.target.value));
    this.inner.querySelectorAll('[data-inv]').forEach(b => b.onclick = () => { this.inner.querySelectorAll('[data-inv]').forEach(x => x.classList.remove('active')); b.classList.add('active'); s.set('invertY', b.dataset.inv === '1'); });
    det();
  }

  openControls() {
    const rows = [
      ['Move', 'W A S D'], ['Sprint', 'Shift'], ['Jump', 'Space'], ['Crouch', 'Ctrl / C'],
      ['Climb / vault', 'Hold Space at a wall'], ['Look', 'Mouse'], ['Aim', 'Right Mouse'], ['Fire / Attack', 'Left Mouse'],
      ['Reload', 'R'], ['Switch weapon', '1-4 / Q / E'], ['Enter / Exit vehicle', 'F'], ['Handbrake', 'Space (driving)'],
      ['Interact / Shop', 'E'], ['Phone / Pause', 'Esc / P'], ['Cycle time of day', 'T'],
    ].map(([a, b]) => `<div class="ctrl"><span>${a}</span><kbd>${b}</kbd></div>`).join('');
    this._show(`<h2>🎮 <span class="accent">Controls</span></h2><div class="controls-grid">${rows}</div>
      <div class="overlay-foot"><button class="overlay-btn" data-close>Back</button></div>`);
  }

  openCredits() {
    this._show(`<h2>🌆 <span class="accent">About NEON SOLACE</span></h2>
      <div class="sub">An original open-world crime sandbox prototype.</div>
      <p style="line-height:1.7;color:#cbd6e0">You play <b>Dice Marlowe</b>, a getaway driver back in <b>New Solace</b> to settle a debt.
      Build a reputation across four original gangs — the Crimson Vipers, Harbor Wolves, Southside Nines and the Goldcrest Syndicate —
      through story jobs, races, taxi runs and turf wars, all while dodging a 5-star police response.</p>
      <p style="line-height:1.7;color:#8aa0b5;margin-top:10px">Everything here — the city, characters, gangs, vehicles and missions — is original.
      It is inspired by the feel of early-2000s open-world games but copies none of them.</p>
      <p style="margin-top:10px;color:#8aa0b5">Built with Three.js · procedural city, day/night, weather, AI traffic &amp; police.</p>
      <div class="overlay-foot"><button class="overlay-btn" data-close>Back</button></div>`);
  }

  // ---------------- Shops ----------------
  openShop(type) {
    if (type === 'weapon') return this._weaponShop();
    if (type === 'clothes') return this._clothesShop();
    if (type === 'garage') return this._garage();
    if (type === 'spray') return this._spray();
    if (type === 'dealership') return this._dealership();
  }

  _item(name, desc, price, owned, onBuy, btnLabel = 'Buy') {
    return { html: `<div class="shop-item ${owned ? 'owned' : ''}"><div><div class="name">${name}</div><div class="desc">${desc}</div></div>
      <div style="display:flex;align-items:center;gap:12px"><span class="price">${owned ? 'OWNED' : price ? '$' + price.toLocaleString() : 'FREE'}</span>
      <button ${owned ? 'disabled' : ''}>${owned ? '✓' : btnLabel}</button></div></div>`, onBuy };
  }
  _renderShop(title, sub, items) {
    this._show(`<h2>${title}</h2><div class="sub">${sub}</div><div id="shoplist">${items.map(i => i.html).join('')}</div>
      <div class="overlay-foot"><div class="price" style="margin-right:auto">Cash: $${this.game.progress.money.toLocaleString()}</div><button class="overlay-btn" data-close>Leave</button></div>`);
    const btns = this.inner.querySelectorAll('#shoplist .shop-item button');
    items.forEach((it, i) => { if (btns[i] && !btns[i].disabled) btns[i].onclick = () => it.onBuy(); });
  }

  _buy(price, fn, ok = 'Purchased') {
    if (!this.game.progress.spend(price)) { this.game.hud.toast('Not enough cash', 'bad'); return; }
    fn(); this.game.hud.toast(ok, 'good');
  }

  _weaponShop() {
    const c = this.game.combat, p = this.game.player;
    const items = [
      this._item('Body Armour', 'Restores armour to 100%', 400, false, () => this._buy(400, () => p.armour = 100, 'Armour equipped')),
      this._item('Health Kit', 'Restore full health', 250, false, () => this._buy(250, () => p.heal(100), 'Patched up')),
      this._item('Baseball Bat', 'Heavy melee weapon', 150, c.owned.bat, () => this._buy(150, () => c.give('bat'), 'Bat acquired')),
      this._item('9mm Pistol', 'Reliable sidearm · 48 rounds', 600, c.owned.pistol, () => this._buy(600, () => c.give('pistol', 48), 'Pistol acquired')),
      this._item('Pistol ammo', '+48 rounds', 120, false, () => this._buy(120, () => c.reserve.pistol += 48, 'Ammo added')),
      this._item('Stinger SMG', 'Full-auto · 120 rounds', 2200, c.owned.smg, () => this._buy(2200, () => c.give('smg', 120), 'SMG acquired')),
      this._item('SMG ammo', '+120 rounds', 300, false, () => this._buy(300, () => c.reserve.smg += 120, 'Ammo added')),
      this._item('Breaker Shotgun', 'Close-range stopper · 32 shells', 1800, c.owned.shotgun, () => this._buy(1800, () => c.give('shotgun', 32), 'Shotgun acquired')),
      this._item('Shotgun shells', '+32 shells', 260, false, () => this._buy(260, () => c.reserve.shotgun += 32, 'Ammo added')),
    ];
    const refresh = () => this._weaponShop();
    items.forEach(i => { const o = i.onBuy; i.onBuy = () => { o(); refresh(); }; });
    this._renderShop('🔫 <span class="accent">Hardpoint Firearms</span>', 'No questions asked.', items);
  }

  _clothesShop() {
    const p = this.game.progress, pl = this.game.player;
    const items = Object.entries(OUTFITS).map(([id, o]) => {
      const owned = p.outfits.includes(id);
      return this._item(o.name, id === p.currentOutfit ? 'Currently worn' : 'Change your look', o.price, false,
        () => {
          if (!owned) { if (!this.game.progress.spend(o.price)) { this.game.hud.toast('Not enough cash', 'bad'); return; } p.outfits.push(id); }
          p.currentOutfit = id; pl.setOutfit({ ...o.o, name: o.name }); this.game.combat.reEquip();
          this.game.hud.toast('Outfit changed', 'good'); this._clothesShop();
        }, owned ? (id === p.currentOutfit ? 'Worn' : 'Wear') : 'Buy');
    });
    this._renderShop('👕 <span class="accent">Threadline Outfitters</span>', 'Dress for the job.', items);
  }

  _garage() {
    const p = this.game.progress;
    let items = p.garage.map((c, idx) => {
      const def = vehById(c.id);
      return this._item(def.name, `${def.cls} · stored`, 0, false, () => {
        this.game.spawnFromGarage(c); this.close();
      }, 'Bring out');
    });
    if (!items.length) items = [{ html: `<div class="shop-item"><div class="desc">Your garage is empty. Buy cars at Maxon Auto or store one you're driving here.</div></div>`, onBuy: () => {} }];
    // store current
    const pl = this.game.player;
    if (pl.state === 'drive' && pl.vehicle && !pl.vehicle.dead) {
      items.push(this._item(`Store: ${pl.vehicle.def.name}`, 'Park your current car here', 0, false, () => { p.storeCar(pl.vehicle.def); this._garage(); }, 'Store'));
    }
    this._renderShop('🅿 <span class="accent">Home Garage</span>', `Capacity ${p.garage.length}/6.`, items);
  }

  _spray() {
    const pl = this.game.player;
    if (pl.state !== 'drive' || !pl.vehicle) { this._show(`<h2>🎨 <span class="accent">Slickz Respray</span></h2><div class="sub">Drive a car onto the ramp first.</div><div class="overlay-foot"><button class="overlay-btn" data-close>Leave</button></div>`); return; }
    const v = pl.vehicle;
    const swatches = VEHICLE_COLORS.map(c => `<button data-col="${c}" style="width:34px;height:34px;border-radius:8px;border:2px solid #0006;background:#${c.toString(16).padStart(6, '0')};cursor:pointer"></button>`).join('');
    this._show(`<h2>🎨 <span class="accent">Slickz Respray &amp; Repair</span></h2>
      <div class="sub">Fix the body, change the colour — and lose any wanted level.</div>
      <div class="shop-item"><div><div class="name">Full repair + clean plates</div><div class="desc">Repairs damage, resets wanted level</div></div>
        <div style="display:flex;gap:12px;align-items:center"><span class="price">$200</span><button id="repair">Repair</button></div></div>
      <div class="shop-item"><div><div class="name">Respray</div><div class="desc">Pick a colour ($150)</div></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:6px 2px 0">${swatches}</div>
      <div class="overlay-foot"><div class="price" style="margin-right:auto">Cash: $${this.game.progress.money.toLocaleString()}</div><button class="overlay-btn" data-close>Leave</button></div>`);
    this.inner.querySelector('#repair').onclick = () => this._buy(200, () => { v.repair(); this.game.wanted.reset(); }, 'Repaired — heat cleared');
    this.inner.querySelectorAll('[data-col]').forEach(b => b.onclick = () => this._buy(150, () => v.respray(parseInt(b.dataset.col)), 'Fresh coat'));
  }

  _dealership() {
    const buyable = VEHICLES.filter(v => v.value > 0);
    const items = buyable.map(def => {
      const owned = this.game.progress.garage.find(c => c.id === def.id);
      return this._item(def.name, `${def.cls} · top speed ${Math.round(def.topSpeed * 2.4)} mph`, def.value, !!owned,
        () => this._buy(def.value, () => { this.game.progress.storeCar({ ...def }); this.game.spawnFromGarage({ id: def.id, color: def.color }); this.close(); }, 'Bought — delivered outside'));
    });
    this._renderShop('🚗 <span class="accent">Maxon Auto</span>', 'Drive it home today. Delivered outside, also added to your garage.', items);
  }
}
