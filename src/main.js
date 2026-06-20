import * as THREE from 'three';
import { Engine } from './core/Engine.js';
import { createMaterials } from './materials/BlockMaterial.js';
import { Sky } from './lighting/Sky.js';
import { Sun } from './lighting/Sun.js';
import { World } from './world/World.js';
import { Player } from './player/Player.js';
import { DesktopControls } from './player/DesktopControls.js';
import { TouchControls } from './player/TouchControls.js';
import { BlockInteraction } from './player/BlockInteraction.js';
import { HUD } from './ui/HUD.js';
import { isTouchDevice } from './utils/math.js';

const mobile = isTouchDevice();
if (mobile) document.body.classList.add('touch');

const canvas = document.getElementById('app');
const engine = new Engine(canvas, mobile);
const { scene, camera } = engine;
camera.rotation.order = 'YXZ';

// lighting + materials + world
const materials = createMaterials(engine.renderer);
const sky = new Sky(scene);
const sun = new Sun(scene, { shadowMapSize: mobile ? 2048 : 4096 });
const world = new World(scene, materials, {
  seed: 20240620,
  renderDistance: mobile ? 5 : 8,
  genBudget: 3,
  meshBudget: 2,
});

// spawn
const SX = 8, SZ = 8;
const spawnH = world.heightAt(SX, SZ);
const player = new Player({ x: SX + 0.5, y: spawnH + 3, z: SZ + 0.5 });

// input state shared by control schemes
const input = {
  forward: 0, right: 0, up: 0, jump: false,
  yaw: 0, pitch: -0.2, break: false, place: false,
};

function toggleFly() {
  player.fly = !player.fly;
  player.vel.set(0, 0, 0);
}

const controls = mobile
  ? new TouchControls(input, { onFlyToggle: toggleFly })
  : new DesktopControls(canvas, input, {
      onFlyToggle: toggleFly,
      onSelect: (i) => hud.select(i),
    });

const interaction = new BlockInteraction(scene, world);
const hud = new HUD(materials.atlas, () => {});

// ---- start flow --------------------------------------------------------------
let started = false;
const overlay = document.getElementById('overlay');
const startBtn = document.getElementById('startBtn');
const loadbar = document.getElementById('loadbar');
const loadfill = loadbar.querySelector('i');
let waitingToStart = false;

startBtn.addEventListener('click', () => {
  waitingToStart = true;
  startBtn.textContent = 'GENERATING…';
  loadbar.style.display = 'block';
  if (!mobile) canvas.requestPointerLock();
});

function tryBeginPlay() {
  if (!waitingToStart || started) return;
  if (world.isReady(player.pos.x, player.pos.z)) {
    started = true;
    overlay.style.display = 'none';
    // drop player onto terrain
    player.pos.y = world.heightAt(SX, SZ) + 2;
  } else {
    loadfill.style.width = Math.min(95, world.chunks.size * 4) + '%';
  }
}

// ---- main loop ---------------------------------------------------------------
const eye = new THREE.Vector3();
let fpsAccum = 0, fpsFrames = 0, fpsTimer = 0;

engine.onUpdate = (dt) => {
  controls.update(dt);

  if (started) {
    player.update(dt, world, input);
  }

  world.update(player.pos);

  player.eyePosition(eye);
  camera.position.copy(eye);
  camera.rotation.set(input.pitch, input.yaw, 0);

  sky.update(camera);
  sun.update(player.pos);
  materials.waterUniforms.uTime.value += dt;

  if (started) {
    interaction.update(camera, player, input, hud.selectedBlock());
  } else {
    tryBeginPlay();
  }

  // fps readout
  fpsAccum += dt; fpsFrames++; fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    hud.setFPS(Math.round(fpsFrames / fpsAccum));
    fpsAccum = 0; fpsFrames = 0; fpsTimer = 0;
  }
};

engine.start();
