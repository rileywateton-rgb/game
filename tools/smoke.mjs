// Headless smoke test: stubs the DOM/canvas and runs the actual game systems for
// many ticks to catch runtime errors without a browser/WebGL.
import * as THREE from 'three';

// ---- minimal DOM / canvas stubs ----
function makeCtx(w, h) {
  const noop = () => {};
  return {
    canvas: { width: w, height: h },
    fillRect: noop, strokeRect: noop, clearRect: noop, fillText: noop, strokeText: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop, rect: noop,
    stroke: noop, fill: noop, clip: noop, save: noop, restore: noop, setLineDash: noop,
    translate: noop, rotate: noop, scale: noop, drawImage: noop, measureText: () => ({ width: 0 }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createLinearGradient: () => ({ addColorStop: noop }),
    getImageData: (x, y, gw, gh) => ({ data: new Uint8ClampedArray((gw || w) * (gh || h) * 4) }),
    putImageData: noop,
    set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {}, set font(v) {},
    set textAlign(v) {}, set textBaseline(v) {}, set globalAlpha(v) {}, set globalCompositeOperation(v) {}, set lineCap(v) {},
    get globalAlpha() { return 1; },
  };
}
function fakeCanvas(w = 300, h = 150) {
  const cv = { width: w, height: h, style: {} };
  cv.getContext = (type) => type === '2d' ? makeCtx(cv.width, cv.height) : null;
  cv.requestPointerLock = () => {}; cv.addEventListener = () => {};
  return cv;
}
const elements = {};
global.document = {
  createElement: (t) => t === 'canvas' ? fakeCanvas() : { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, getContext: () => null },
  getElementById: (id) => elements[id] || (elements[id] = { id, style: {}, classList: { add() {}, remove() {}, contains: () => false }, appendChild() {}, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, textContent: '', innerHTML: '', width: 220, height: 220, getContext: (t) => t === '2d' ? makeCtx(220, 220) : null }),
  body: { appendChild() {} },
  addEventListener() {}, exitPointerLock() {}, activeElement: null, pointerLockElement: null,
};
global.window = global; global.addEventListener = () => {}; global.removeEventListener = () => {};
global.localStorage = { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = v; }, removeItem(k) { delete this._d[k]; } };
if (!global.navigator || global.navigator.hardwareConcurrency == null) { try { Object.defineProperty(global, 'navigator', { value: { hardwareConcurrency: 8 }, configurable: true }); } catch (e) {} }
global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
if (typeof performance === 'undefined') global.performance = { now: () => Date.now() };
global.innerWidth = 1280; global.innerHeight = 720; global.devicePixelRatio = 1;

// ---- imports (after stubs) ----
const { Settings } = await import('../src/core/Settings.js');
const { City } = await import('../src/world/City.js');
const { Environment } = await import('../src/world/Environment.js');
const { Fx } = await import('../src/systems/Fx.js');
const { Player } = await import('../src/entities/Player.js');
const { VehicleManager } = await import('../src/entities/VehicleManager.js');
const { PedManager } = await import('../src/entities/PedManager.js');
const { Combat } = await import('../src/systems/Combat.js');
const { Wanted } = await import('../src/systems/Wanted.js');
const { Missions } = await import('../src/systems/Missions.js');
const { Progress } = await import('../src/systems/Progress.js');
const { bindSettings } = await import('../src/entities/Player.js');

let phase = 'init';
function ok(p) { console.log('  ✓', p); }
try {
  const settings = new Settings(); settings.data.preset = 'High'; bindSettings(settings);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.2, 1200);
  const renderer = { setClearColor() {}, shadowMap: {}, setPixelRatio() {}, setSize() {} };

  phase = 'environment'; const env = new Environment(scene, renderer, settings); ok('Environment built');
  phase = 'city'; const city = new City(scene, settings); ok(`City built: ${city.colliders.length} colliders, ${city.nodes.length} nodes, ${city.platforms.length} platforms, ${city.ramps.length} ramps`);
  phase = 'fx'; const fx = new Fx(scene); ok('Fx built');

  const hud = new Proxy({}, { get: () => () => {} });
  phase = 'player'; const player = new Player(scene, camera, -300, 295); ok('Player built');
  const progress = new Progress(hud); progress.money = 50000;
  const vehicles = new VehicleManager(scene, city, fx, settings);
  const peds = new PedManager(scene, city, fx, settings);
  const combat = new Combat({ scene, player, city, fx, getPeds: () => peds.peds, getVehicles: () => vehicles.vehicles, onCrime: () => {}, onKill: () => { progress.stats.kills++; }, toast: () => {} });
  const wanted = new Wanted({ vehicles, peds, player, fx, toast: () => {}, damagePlayer: (a, d) => player.damage(a, d, fx), onBusted: () => {} });
  vehicles.setRefs({ player, peds: peds.peds, wanted, damagePlayer: (a, d) => player.damage(a, d, fx), onPedKilled: () => {}, onPlayerKill: () => {} });
  peds.setRefs({ player, damagePlayer: (a, d) => player.damage(a, d, fx) });
  const missions = new Missions({ scene, player, vehicles, peds, city, fx, progress, wanted, hud, toast: () => {} });
  progress.setRefs({ combat, player, env });
  ok('All systems wired');

  // fake input
  const input = {
    _down: new Set(), _hit: new Set(), mouse: { dx: 0, dy: 0, left: false, right: false, leftPressed: false, wheel: 0 },
    axis() { let x = 0, y = 0; if (this._down.has('KeyW')) y += 1; if (this._down.has('KeyD')) x += 1; return { x, y }; },
    down(c) { return this._down.has(c); }, hit(c) { return this._hit.has(c); }, endFrame() { this._hit.clear(); this.mouse.dx = this.mouse.dy = this.mouse.wheel = 0; this.mouse.leftPressed = false; },
  };

  phase = 'foot-loop';
  input._down.add('KeyW');
  combat.give('pistol', 60); combat.give('smg', 90); combat.give('shotgun', 30); combat._equip('pistol');
  for (let i = 0; i < 120; i++) {
    const dt = 0.016;
    if (i % 30 === 0) { input.mouse.right = true; input.mouse.left = true; input.mouse.leftPressed = true; }
    else { input.mouse.left = false; input.mouse.leftPressed = false; }
    player.update(dt, input, city, env, fx);
    combat.update(dt, input);
    vehicles.update(dt, env);
    peds.update(dt, env);
    wanted.update(dt);
    missions.update(dt);
    env.update(dt, camera.position);
    city.update(dt, env);
    fx.update(dt);
    player.updateCamera(dt, city);
    input.endFrame();
  }
  ok(`Foot loop ran. peds=${peds.peds.length} vehicles=${vehicles.vehicles.length}`);

  phase = 'combat-on-ped';
  const victim = peds.spawnPed(player.pos.x + 1.5, player.pos.z + 1, peds._outfitFor(player.pos.x, player.pos.z));
  combat._equip('fists'); input.mouse.leftPressed = true; combat.update(0.016, input);
  combat._equip('shotgun'); player.aiming = true; for (let i = 0; i < 5; i++) { input.mouse.leftPressed = true; combat.update(0.2, input); input.endFrame(); }
  ok(`Combat fired. victim hp=${victim.health.toFixed(0)} dead=${victim.dead}`);

  phase = 'enter-drive';
  const car = vehicles.spawn('sentinel', player.pos.x + 2, player.pos.z, 0, 'parked');
  player.enterVehicle(car);
  input._down.clear(); input._down.add('KeyW');
  for (let i = 0; i < 90; i++) { const dt = 0.016; player.update(dt, input, city, env, fx); vehicles.update(dt, env); peds.update(dt, env); env.update(dt, camera.position); city.update(dt, env); player.updateCamera(dt, city); input.endFrame(); }
  ok(`Drove. speed=${car.speedMph.toFixed(1)}mph pos=(${car.pos.x.toFixed(0)},${car.pos.z.toFixed(0)}) hp=${car.health.toFixed(0)}`);
  player.exitVehicle(); ok('Exited vehicle');

  phase = 'wanted-police';
  wanted.add('kill_cop'); wanted.add('kill_cop');
  for (let i = 0; i < 120; i++) { const dt = 0.05; vehicles.update(dt, env); peds.update(dt, env); wanted.update(dt); env.update(dt, camera.position); }
  ok(`Wanted system: stars=${wanted.stars} policeCars=${vehicles.vehicles.filter(v => v.aiMode === 'police').length} cops=${peds.peds.filter(p => p.kind === 'police').length}`);

  phase = 'missions';
  player.pos.set(-300, 0, 300);
  missions.start('m1'); ok(`Mission m1 active: ${!!missions.active}, step text "${missions.active?.steps[0].text}"`);
  for (let i = 0; i < 30; i++) missions.update(0.05);
  // simulate entering the mission car & reaching deliver point quickly
  if (missions.data.car) { player.enterVehicle(missions.data.car); for (let i = 0; i < 5; i++) missions.update(0.05); }
  missions.fail('smoke'); ok('Mission fail path ok');
  missions.start('race1'); for (let i = 0; i < 10; i++) missions.update(0.05); ok(`Race mission active, opponents=${missions.data.opps?.length}`); missions.fail('smoke');
  missions.start('taxi'); for (let i = 0; i < 5; i++) missions.update(0.05); ok('Taxi mission ok'); missions.fail('smoke');

  phase = 'save';
  const snap = progress.serialize(); progress.apply(snap); ok('Save/serialize/apply ok');

  console.log('\nSMOKE TEST PASSED — all phases ran without throwing.');
} catch (e) {
  console.error(`\nSMOKE TEST FAILED in phase "${phase}":`);
  console.error(e);
  process.exit(1);
}
