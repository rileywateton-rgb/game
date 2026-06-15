import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { Settings } from './core/Settings.js';
import { Input } from './core/Input.js';
import { Rng, rand, pick, chance } from './core/Rng.js';
import { City } from './world/City.js';
import { Environment } from './world/Environment.js';
import { Fx } from './systems/Fx.js';
import { Player, bindSettings } from './entities/Player.js';
import { VehicleManager } from './entities/VehicleManager.js';
import { PedManager } from './entities/PedManager.js';
import { Combat } from './systems/Combat.js';
import { Wanted } from './systems/Wanted.js';
import { Missions } from './systems/Missions.js';
import { Progress } from './systems/Progress.js';
import { Save } from './systems/Save.js';
import { HUD } from './ui/HUD.js';
import { Minimap } from './ui/Minimap.js';
import { Overlay } from './ui/Overlay.js';
import { LOCATIONS, COLLECTIBLE_COUNT, CITY } from './data/world.js';
import { vehById } from './data/vehicles.js';

class Game {
  constructor() {
    this.canvas = document.getElementById('game');
    this.settings = new Settings();
    bindSettings(this.settings);
    this.input = new Input(this.canvas);
    this.playing = false; this.paused = false; this.started = false;
    this.clock = new THREE.Clock();
    this.pickups = []; this.eventCd = 80; this.stunt = null;
    this._setupRenderer();
    this._bindUI();
  }

  // ---------------- renderer ----------------
  _setupRenderer() {
    const pr = this.settings.preset;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: pr.antialias, powerPreference: 'high-performance' });
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.setPixelRatio(pr.pixelRatio);
    this.renderer.shadowMap.enabled = pr.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, pr.drawDistance + 400);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.5, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
      this.renderer.setSize(innerWidth, innerHeight);
      this.composer.setSize(innerWidth, innerHeight);
    });
  }

  applyPreset() {
    const pr = this.settings.preset;
    this.renderer.setPixelRatio(pr.pixelRatio);
    this.renderer.shadowMap.enabled = pr.shadows;
    if (this.environment) {
      this.environment.sun.castShadow = pr.shadows;
      if (this.environment.sun.shadow.map) { this.environment.sun.shadow.map.dispose(); this.environment.sun.shadow.map = null; }
      this.environment.sun.shadow.mapSize.set(pr.shadowSize, pr.shadowSize);
      this.environment.fogScale = 480 / pr.drawDistance;
    }
    this.camera.far = pr.drawDistance + 400; this.camera.updateProjectionMatrix();
    this.useBloom = pr.bloom;
  }

  // ---------------- world build ----------------
  async build(onProgress) {
    onProgress(8, 'Surveying New Solace…'); await frame();
    this.environment = new Environment(this.scene, this.renderer, this.settings);
    this.environment.fogScale = 480 / this.settings.preset.drawDistance;
    onProgress(20, 'Pouring concrete & laying roads…'); await frame();
    this.city = new City(this.scene, this.settings);
    onProgress(55, 'Raising the skyline…'); await frame();
    this.fx = new Fx(this.scene);
    this.hud = new HUD();
    this.progress = new Progress(this.hud);
    this.minimap = new Minimap(this.city);
    onProgress(68, 'Hiring a cast of thousands…'); await frame();

    this.player = new Player(this.scene, this.camera, -285, 300);
    this.player.camYaw = -Math.PI / 2;   // start looking west toward the safehouse marker
    this.vehicles = new VehicleManager(this.scene, this.city, this.fx, this.settings);
    this.peds = new PedManager(this.scene, this.city, this.fx, this.settings);

    this.combat = new Combat({
      scene: this.scene, player: this.player, city: this.city, fx: this.fx,
      getPeds: () => this.peds.peds, getVehicles: () => this.vehicles.vehicles,
      onCrime: (t) => this._onCrime(t),
      onKill: (ped, method) => this._onKill(ped, method),
      toast: (t) => this.hud.toast(t),
    });

    this.wanted = new Wanted({
      vehicles: this.vehicles, peds: this.peds, player: this.player, fx: this.fx,
      toast: (t, k) => this.hud.toast(t, k),
      damagePlayer: (amt, dir) => this.player.damage(amt, dir, this.fx),
      onBusted: () => this._busted(),
    });

    this.vehicles.setRefs({
      player: this.player, peds: this.peds.peds, wanted: this.wanted,
      damagePlayer: (amt, dir) => this.player.damage(amt, dir, this.fx),
      onPedKilled: (p) => this._onKill(p, 'vehicle'),
      onPlayerKill: (p) => this._onKill(p, 'vehicle'),
    });
    this.peds.setRefs({ player: this.player, damagePlayer: (amt, dir) => this.player.damage(amt, dir, this.fx) });

    this.missions = new Missions({
      scene: this.scene, player: this.player, vehicles: this.vehicles, peds: this.peds, city: this.city,
      fx: this.fx, progress: this.progress, wanted: this.wanted, hud: this.hud, toast: (t, k) => this.hud.toast(t, k),
    });
    this.progress.setRefs({ combat: this.combat, player: this.player, env: this.environment });
    this.overlay = new Overlay(this);

    onProgress(85, 'Scattering hidden packages…'); await frame();
    this._buildCollectibles();
    this._spawnStarterCars();
    this.applyPreset();
    onProgress(100, 'Welcome to New Solace'); await frame();
  }

  _buildCollectibles() {
    const rng = new Rng(777);
    this.collectibleMeshes = [];
    for (let i = 0; i < COLLECTIBLE_COUNT; i++) {
      const rp = this.city.randomRoadPoint();
      const x = rp.x + rp.dir.y * rand(8, 14) * (chance(0.5) ? 1 : -1);
      const z = rp.z - rp.dir.x * rand(8, 14) * (chance(0.5) ? 1 : -1);
      const found = this.progress.collectibles.includes(i);
      if (found) { this.collectibleMeshes.push(null); continue; }
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: 0x21e6c1, emissive: 0x21e6c1, emissiveIntensity: 1.2, roughness: 0.3 }));
      m.position.set(x, 1.2, z); this.scene.add(m);
      this.collectibleMeshes.push(m);
      this.pickups.push({ mesh: m, x, z, type: 'package', value: 250, idx: i });
    }
  }

  _spawnStarterCars() {
    // a car waiting outside the safehouse + dealership lot
    this.vehicles.parkedAt('stallion', -312, 308, 0.4).protectedFromDespawn = true;
    this.vehicles.parkedAt('sentinel', 70, 308, 0).protectedFromDespawn = true;
    this.vehicles.parkedAt('citycab', -30, 132, Math.PI).protectedFromDespawn = true;
    // garage-stored cars also exist conceptually; spawned on demand
  }

  // ---------------- crime / kills ----------------
  _onCrime(type) {
    if (type === 'gunfire') {
      // only meaningful near witnesses
      const near = this.peds.peds.some(p => !p.dead && p.pos.distanceTo(this.player.pos) < 35);
      if (near || this.wanted.stars > 0) this.wanted.add('gunfire', 0.5);
      this.peds.broadcastAlarm(this.player.pos, 34, 1);
    } else if (type === 'assault') { this.wanted.add('assault', 0.5); this.peds.broadcastAlarm(this.player.pos, 22); }
    else if (type === 'explosion') { this.wanted.add('explosion'); this.peds.broadcastAlarm(this.player.pos, 50, 2); }
  }

  _onKill(ped, method) {
    if (ped.__counted) return; ped.__counted = true;
    this.progress.stats.kills++;
    if (ped.kind === 'police') this.wanted.add('kill_cop');
    else if (ped.kind === 'gang') { this.wanted.add('kill_gang'); }
    else { this.wanted.add('kill_civ'); if (chance(0.4)) this._dropCash(ped.pos, rand(20, 90)); }
    this.peds.broadcastAlarm(ped.pos, 30, 2);
  }

  _dropCash(pos, amount) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.6), new THREE.MeshStandardMaterial({ color: 0x2ecc71, emissive: 0x114422, emissiveIntensity: 0.5 }));
    m.position.set(pos.x, 0.4, pos.z); this.scene.add(m);
    this.pickups.push({ mesh: m, x: pos.x, z: pos.z, type: 'cash', value: Math.round(amount), life: 25 });
  }

  // ---------------- death / respawn ----------------
  _wasted() {
    this.progress.stats.wasted++;
    this.hud.bigToast('WASTED', 'You were taken down');
    this._respawn(LOCATIONS.find(l => l.type === 'hospital'), Math.round(this.progress.money * 0.1));
  }
  _busted() {
    this.progress.stats.busted++;
    this.hud.bigToast('BUSTED', 'Arrested by New Solace PD');
    this._respawn(LOCATIONS.find(l => l.type === 'police'), Math.round(this.progress.money * 0.12) + 200);
  }
  _respawn(at, fine) {
    if (this.missions.active) this.missions.fail('you were taken out');
    if (this.player.state === 'drive') this.player.exitVehicle();
    this.wanted.reset(); this.peds.clear(); this.vehicles.clearAI();
    this.player.dead = false; this.player.health = this.player.maxHealth; this.player.armour = Math.min(this.player.armour, 50);
    this.player.pos.set(at.x + 4, 0, at.z + 6); this.player.velY = 0; this.player.invuln = 3;
    if (fine > 0) this.progress.addMoney(-Math.min(fine, this.progress.money), 'Fees');
    this.progress.save();
  }

  // ---------------- pickups / collectibles ----------------
  _updatePickups(dt) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.mesh.rotation.y += dt * 2; pk.mesh.position.y = (pk.type === 'package' ? 1.2 : 0.4) + Math.sin(performance.now() * 0.004 + i) * 0.12;
      if (pk.life !== undefined) { pk.life -= dt; if (pk.life <= 0) { this.scene.remove(pk.mesh); this.pickups.splice(i, 1); continue; } }
      if (Math.hypot(this.player.pos.x - pk.x, this.player.pos.z - pk.z) < 2.2) {
        if (pk.type === 'package') { this.progress.collectibles.push(pk.idx); this.progress.addMoney(pk.value, `Hidden package ${this.progress.collectibles.length}/30`); if (this.progress.collectibles.length === 30) this.hud.bigToast('100%!', 'All hidden packages found'); }
        else if (pk.type === 'cash') this.progress.addMoney(pk.value, 'Cash');
        else if (pk.type === 'health') this.player.heal(pk.value);
        else if (pk.type === 'armour') this.player.armour = Math.min(100, this.player.armour + pk.value);
        this.scene.remove(pk.mesh); this.pickups.splice(i, 1);
        this.progress.save();
      }
    }
  }

  // ---------------- stunts ----------------
  _updateStunt(dt) {
    const p = this.player; if (p.state !== 'drive' || !p.vehicle) { this.stunt = null; return; }
    const v = p.vehicle;
    if (v.airborne && !this.stunt) this.stunt = { t: 0, start: v.pos.clone() };
    else if (v.airborne && this.stunt) this.stunt.t += dt;
    else if (!v.airborne && this.stunt) {
      const dist = v.pos.distanceTo(this.stunt.start);
      if (this.stunt.t > 0.7 || dist > 16) {
        const reward = Math.round((this.stunt.t * 200 + dist * 30));
        this.progress.stats.stunts++; this.progress.addMoney(reward, 'Insane Stunt Bonus!');
        this.hud.bigToast('INSANE STUNT', `${dist.toFixed(0)}m airborne · +$${reward}`);
      }
      this.stunt = null;
    }
  }

  // ---------------- random events ----------------
  _maybeEvent(dt) {
    if (this.missions.active || this.wanted.stars > 0) return;
    this.eventCd -= dt; if (this.eventCd > 0) return;
    this.eventCd = rand(90, 160);
    const roll = Math.random();
    if (roll < 0.4) {
      // loose supercar to steal
      const a = rand(0, 6.28), r = 40; const x = this.player.pos.x + Math.cos(a) * r, z = this.player.pos.z + Math.sin(a) * r;
      const v = this.vehicles.parkedAt('vortex', x, z, rand(0, 6.28)); v.protectedFromDespawn = true;
      setTimeout(() => { if (v && !v.isPlayer) v.protectedFromDespawn = false; }, 60000);
      this.hud.toast('A rare Komet Vortex was spotted nearby…', 'good');
    } else if (roll < 0.75) {
      // gang ambush bounty
      const gang = pick(['southside', 'wolves']);
      const a = rand(0, 6.28), r = 24; const c = new THREE.Vector3(this.player.pos.x + Math.cos(a) * r, 0, this.player.pos.z + Math.sin(a) * r);
      for (let i = 0; i < 3; i++) { const p = this.peds.spawnPed(c.x + rand(-6, 6), c.z + rand(-6, 6), require_makeOutfit('gang', gang)); p.hostile = true; p.state = 'attack'; p.armed = chance(0.6); }
      this.hud.toast('Ambush! Survivors get paid.', 'bad');
      this._ambushReward = { gang, paid: false };
    } else {
      // cash courier
      this._dropCash(new THREE.Vector3(this.player.pos.x + rand(-20, 20), 0, this.player.pos.z + rand(-20, 20)), rand(300, 700));
      this.hud.toast('Dropped cash spotted nearby', 'good');
    }
  }

  // ---------------- interaction ----------------
  _interaction() {
    const p = this.player;
    if (p.state === 'foot') {
      for (const g of this.missions.givers()) {
        if (Math.hypot(p.pos.x - g.x, p.pos.z - g.z) < 5) return { kind: 'mission', id: g.id, label: `[E] Start mission: ${g.name}` };
      }
      for (const l of LOCATIONS) {
        if (l.type === 'spray' || l.type === 'police') continue;
        if (Math.hypot(p.pos.x - l.x, p.pos.z - l.z) < 6) {
          const labels = { safehouse: 'Save & Rest', hospital: 'Buy Health ($250)', dealership: 'Browse Maxon Auto', weapon: 'Hardpoint Firearms', clothes: 'Threadline Outfitters', garage: 'Open Garage', taxidepot: 'Yellow Line Depot' };
          return { kind: 'poi', loc: l, label: `[E] ${labels[l.type] || l.name}` };
        }
      }
    } else if (p.state === 'drive') {
      const spray = LOCATIONS.find(l => l.type === 'spray');
      if (Math.hypot(p.pos.x - spray.x, p.pos.z - spray.z) < 9) return { kind: 'shop', shop: 'spray', label: '[E] Slickz Respray & Repair' };
      const garage = LOCATIONS.find(l => l.type === 'garage');
      if (Math.hypot(p.pos.x - garage.x, p.pos.z - garage.z) < 9) return { kind: 'shop', shop: 'garage', label: '[E] Store car / Garage' };
    }
    return null;
  }

  _doInteraction(it) {
    if (it.kind === 'mission') { this.missions.start(it.id); return; }
    if (it.kind === 'shop') { this.overlay.openShop(it.shop); return; }
    const l = it.loc;
    if (l.type === 'safehouse') { this.player.heal(40); this.progress.save(); this.hud.toast('Saved. Health topped up.', 'good'); }
    else if (l.type === 'hospital') { if (this.progress.spend(250)) { this.player.heal(100); this.hud.toast('Full health', 'good'); } else this.hud.toast('Not enough cash', 'bad'); }
    else if (l.type === 'dealership') this.overlay.openShop('dealership');
    else if (l.type === 'weapon') this.overlay.openShop('weapon');
    else if (l.type === 'clothes') this.overlay.openShop('clothes');
    else if (l.type === 'garage') this.overlay.openShop('garage');
  }

  spawnFromGarage(car) {
    const g = LOCATIONS.find(l => l.type === 'garage');
    const v = this.vehicles.spawn(car.id, g.x + 6, g.z + 8, 0, 'parked', car.color);
    v.protectedFromDespawn = true;
    this.hud.toast(`${vehById(car.id).name} delivered`, 'good');
  }

  // ---------------- vehicle enter/exit ----------------
  _handleVehicleKey() {
    if (!this.input.hit('KeyF')) return;
    const p = this.player;
    if (p.state === 'drive') { p.exitVehicle(); return; }
    const v = this.vehicles.nearestEnterable(p.pos, 4.5);
    if (v) {
      const wasTraffic = v.aiMode === 'traffic';
      v.aiMode = 'parked'; v.protectedFromDespawn = true; p.enterVehicle(v);
      if (wasTraffic) { this.wanted.add('carjack', 0.6); this.peds.broadcastAlarm(p.pos, 16); this.vehicles.scareNear(p.pos, 26); }
    }
  }

  // ---------------- loop ----------------
  start() {
    this.playing = true; this.clock.start();
    const loop = () => { requestAnimationFrame(loop); this._frame(); };
    loop();
  }

  _frame() {
    let dt = this.clock.getDelta(); dt = Math.min(dt, 0.05);
    if (!this.playing) return;

    // global keys
    if (this.input.hit('Escape') || this.input.hit('KeyP')) {
      if (this.overlay.open) this.overlay.close(); else this.overlay.openPhone();
    }
    if (!this.paused) {
      if (this.input.hit('KeyT')) { this.environment.setTime(this.environment.time + 2); this.hud.toast(`Time: ${this.environment.clockString()}`); }
      this._update(dt);
    }
    this._render();
    this.input.endFrame();
  }

  _update(dt) {
    const p = this.player;
    this._handleVehicleKey();
    p.update(dt, this.input, this.city, this.environment, this.fx);

    // interaction prompt + E
    const it = this._interaction();
    if (it) { this.hud.prompt(it.label); if (this.input.hit('KeyE')) this._doInteraction(it); }

    this.combat.update(dt, this.input);
    this.vehicles.update(dt, this.environment);
    this.peds.update(dt, this.environment);
    this.wanted.update(dt);
    this.missions.update(dt);
    this.environment.update(dt, this.camera.position);
    this.city.update(dt, this.environment);
    this.fx.update(dt);
    this._updatePickups(dt);
    this._updateStunt(dt);
    this._maybeEvent(dt);

    // ambush reward check
    if (this._ambushReward && !this._ambushReward.paid) {
      const left = this.peds.peds.filter(pp => !pp.dead && pp.hostile && pp.gang === this._ambushReward.gang).length;
      if (left === 0) { this._ambushReward.paid = true; this.progress.addMoney(800, 'Ambush survived'); this._ambushReward = null; }
    }

    p.updateCamera(dt, this.city);
    if (p.dead && !this._dying) { this._dying = true; setTimeout(() => { this._wasted(); this._dying = false; }, 1200); }

    this.hud.update(dt, this);
    this.minimap.draw(p, this.missions, this.wanted);
  }

  _render() {
    if (this.useBloom) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }

  // ---------------- session control ----------------
  setPaused(v) { this.paused = v; this.input.enabled = !v; if (v) this.input.unlock(); }

  beginPlay(loaded) {
    document.getElementById('mainmenu').classList.add('hidden');
    this.hud.show();
    this.started = true; this.playing = true; this.paused = false;
    this.input.enabled = true;
    if (loaded) this._applyLoad(loaded);
    if (!this._loopStarted) { this._loopStarted = true; this.start(); }
    this.hud.subtitle("Dice: \"Back in New Solace. Time to get to work.\"", 5);
    this.hud.toast('Head to the M marker at your safehouse to start the story.', 'good');
  }

  _applyLoad(data) {
    this.progress.apply(data);
    const pend = this.progress._pending;
    if (pend) {
      if (pend.weapons) { this.combat.owned = pend.weapons.owned || { fists: true }; this.combat.ammo = pend.weapons.ammo || this.combat.ammo; this.combat.reserve = pend.weapons.reserve || this.combat.reserve; this.combat.reEquip(); if (pend.weapons.current) this.combat._equip(pend.weapons.current); }
      if (pend.time !== undefined) this.environment.setTime(pend.time);
      if (pend.pos) this.player.pos.set(pend.pos.x, 0, pend.pos.z);
    }
    // apply outfit
    const oid = this.progress.currentOutfit;
    if (oid && oid !== 'street') { /* outfit visual applied lazily next clothes change; keep simple */ }
    this.hud.toast('Game loaded', 'good');
  }

  saveGame() { this.progress.save(); }

  toMainMenu() {
    this.playing = false; this.hud.hide(); this.input.enabled = false; this.input.unlock();
    location.reload(); // simplest clean reset back to menu
  }

  // ---------------- bind menu ----------------
  _bindUI() {
    this.menuEl = document.getElementById('mainmenu');
    this.menuEl.querySelectorAll('[data-action]').forEach(b => b.onclick = () => this._menuAction(b.dataset.action));
    const cont = this.menuEl.querySelector('[data-action="continue"]');
    if (!Save.exists()) cont.disabled = true;
  }
  _menuAction(a) {
    if (a === 'play') { Save.clear(); this.beginPlay(null); }
    else if (a === 'continue') { this.beginPlay(Save.read()); }
    else if (a === 'settings') { this.overlay.open ? this.overlay.close() : this.overlay.openSettings(); }
    else if (a === 'controls') this.overlay.openControls();
    else if (a === 'credits') this.overlay.openCredits();
  }
}

function frame() { return new Promise(r => requestAnimationFrame(() => r())); }
// late import helper to avoid top-level churn
import { makeOutfit as require_makeOutfit } from './entities/Ped.js';

// ---------------- bootstrap ----------------
(async function boot() {
  // capability check
  try {
    const test = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!test) throw new Error('no webgl');
  } catch (e) {
    document.getElementById('loading').classList.add('hidden');
    document.getElementById('nosupport').classList.remove('hidden');
    return;
  }

  const game = new Game();
  window.__game = game;
  const bar = document.getElementById('loadbar'), txt = document.getElementById('loadtext');
  try {
    await game.build((pct, msg) => { bar.style.width = pct + '%'; if (msg) txt.textContent = msg; });
  } catch (err) {
    txt.textContent = 'Failed to load: ' + err.message; console.error(err); return;
  }
  // When pausing/closing overlay, manage pointer lock requests on canvas click handled by Input.
  document.getElementById('loading').classList.add('hidden');
  document.getElementById('mainmenu').classList.remove('hidden');

  // Settings/controls/credits buttons reachable from menu via overlay close returns to menu (paused state irrelevant pre-play)
})();
