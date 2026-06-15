import * as THREE from 'three';
import { Vehicle } from './Vehicle.js';
import { VEHICLES, vehById, VEHICLE_COLORS } from '../data/vehicles.js';
import { clamp, rand, pick, chance } from '../core/Rng.js';

const V = THREE.Vector3;
function angleDiff(a, b) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return d; }

export class VehicleManager {
  constructor(scene, city, fx, settings) {
    this.scene = scene; this.city = city; this.fx = fx; this.settings = settings;
    this.vehicles = [];
    this.refs = {};
    this.spawnCd = 0;
  }
  setRefs(r) { this.refs = r; }

  spawn(defId, x, z, yaw = 0, aiMode = 'traffic', color) {
    const def = { ...vehById(defId) };
    if (color !== undefined) def.color = color;
    else if (def.spawn === 'civilian') def.color = pick(VEHICLE_COLORS);
    const v = new Vehicle(def, this.scene, x, z, yaw);
    v.aiMode = aiMode; v.scared = 0; v.honk = 0;
    this.vehicles.push(v);
    return v;
  }

  _spawnPointNear(pos, min, max) {
    for (let i = 0; i < 16; i++) {
      const p = this.city.randomRoadPoint();
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d > min && d < max) { p.yaw = Math.atan2(p.dir.x, p.dir.y); return p; }
    }
    return null;
  }

  spawnTraffic(playerPos) {
    const cap = this.settings.preset.vehicleCount;
    const ambient = this.vehicles.filter(v => v.aiMode === 'traffic' && !v.isPlayer);
    if (ambient.length >= cap) return;
    const p = this._spawnPointNear(playerPos, 70, this.settings.preset.drawDistance * 0.7);
    if (!p) return;
    const roll = Math.random();
    const id = roll < 0.12 ? 'citycab' : roll < 0.2 ? 'hauler' : roll < 0.26 ? 'goliath' : roll < 0.32 ? 'razor' : roll < 0.42 ? 'stallion' : roll < 0.48 ? 'reef' : 'sentinel';
    const v = this.spawn(id, p.x, p.z, p.yaw, 'traffic');
    v.route = null; v.desiredSpeed = v.topSpeed * rand(0.45, 0.62);
  }

  spawnPoliceCar(playerPos) {
    const p = this._spawnPointNear(playerPos, 90, 240) || { x: playerPos.x + 60, z: playerPos.z, yaw: 0 };
    const v = this.spawn('enforcer', p.x, p.z, p.yaw, 'police');
    v.siren = true;
    return v;
  }

  parkedAt(defId, x, z, yaw, color) { return this.spawn(defId, x, z, yaw, 'parked', color); }

  nearestEnterable(pos, maxDist = 4.5) {
    let best = null, bd = maxDist;
    for (const v of this.vehicles) {
      if (v.isPlayer || v.dead) continue;
      const d = Math.hypot(v.pos.x - pos.x, v.pos.z - pos.z);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  scareNear(pos, radius) {
    for (const v of this.vehicles) {
      if (v.isPlayer || v.aiMode !== 'traffic') continue;
      if (Math.hypot(v.pos.x - pos.x, v.pos.z - pos.z) < radius) { v.scared = rand(4, 7); v.honk = 1; }
    }
  }

  // ---- AI ----
  _initRoute(v) {
    // nearest graph node
    let best = 0, bd = Infinity;
    this.city.nodes.forEach((n, i) => { const d = Math.hypot(n.x - v.pos.x, n.z - v.pos.z); if (d < bd) { bd = d; best = i; } });
    const cur = this.city.nodes[best];
    const next = cur.nbrs[Math.floor(Math.random() * cur.nbrs.length)];
    v.route = { cur: best, next };
  }
  _advance(v) {
    const nextNode = this.city.nodes[v.route.next];
    const options = nextNode.nbrs.filter(n => n !== v.route.cur);
    const pickNext = options.length ? pick(options) : v.route.cur;
    v.route.cur = v.route.next; v.route.next = pickNext;
  }

  _aiTraffic(v, dt) {
    if (!v.route) this._initRoute(v);
    const node = this.city.nodes[v.route.next];
    const from = this.city.nodes[v.route.cur];
    const dx = node.x - from.x, dz = node.z - from.z; const dl = Math.hypot(dx, dz) || 1;
    const rx = dz / dl, rz = -dx / dl;           // right of travel
    const lane = 4.5;
    const tx = node.x + rx * lane, tz = node.z + rz * lane;
    if (Math.hypot(node.x - v.pos.x, node.z - v.pos.z) < 8) this._advance(v);

    const desiredYaw = Math.atan2(tx - v.pos.x, tz - v.pos.z);
    const diff = angleDiff(v.yaw, desiredYaw);
    v.controls.steer = clamp(diff * 1.8, -1, 1);

    let desired = v.scared > 0 ? v.topSpeed * 0.85 : v.desiredSpeed;
    if (Math.abs(diff) > 0.5) desired *= 0.4;            // slow for turns

    // obstacle ahead
    const fwd = new V(Math.sin(v.yaw), 0, Math.cos(v.yaw));
    const ahead = v.pos.clone().addScaledVector(fwd, 4 + v.speed * 0.35);
    let blocked = false;
    for (const o of this.vehicles) { if (o === v || o.dead) continue; if (o.pos.distanceTo(ahead) < 4) { blocked = true; break; } }
    const pl = this.refs.player;
    if (pl && pl.state === 'foot' && pl.pos.distanceTo(ahead) < 3 && v.scared <= 0) blocked = true;
    if (blocked) desired = 0;

    if (v.speed < desired) { v.controls.throttle = 1; v.controls.brake = false; }
    else { v.controls.throttle = 0; v.controls.brake = v.speed > desired + 3; }
    v.controls.handbrake = 0;
    if (v.scared > 0) v.scared -= dt;
  }

  _aiPolice(v, dt) {
    const pl = this.refs.player; if (!pl) return;
    const target = pl.state === 'drive' && pl.vehicle ? pl.vehicle.pos : pl.pos;
    const desiredYaw = Math.atan2(target.x - v.pos.x, target.z - v.pos.z);
    const diff = angleDiff(v.yaw, desiredYaw);
    v.controls.steer = clamp(diff * 2.0, -1, 1);
    const dist = v.pos.distanceTo(target);
    let desired = v.topSpeed * (dist > 16 ? 0.95 : 0.5);
    if (Math.abs(diff) > 0.7) desired *= 0.5;
    // avoid piling into buildings handled by physics; basic forward obstacle slow
    v.controls.throttle = v.speed < desired ? 1 : 0;
    v.controls.brake = v.speed > desired + 4;
    v.controls.handbrake = (dist < 10 && Math.abs(diff) > 1) ? 1 : 0;

    // drive-by fire
    v._fireCd = (v._fireCd || rand(0.5, 2)) - dt;
    if (v._fireCd <= 0 && dist < 34 && !pl.dead && this.refs.wanted?.stars >= 2) {
      v._fireCd = rand(0.7, 1.5);
      const dir = target.clone().sub(v.pos).normalize();
      this.fx.muzzle(v.pos.clone().add(new V(0, 1.3, 0)).addScaledVector(dir, 2.5), dir);
      if (chance(clamp(0.4 - dist * 0.006, 0.1, 0.4))) this.refs.damagePlayer?.(rand(5, 10), dir.clone().negate());
    }
  }

  update(dt, env) {
    const pl = this.refs.player; const ppos = pl ? pl.pos : new V();
    // AI
    for (const v of this.vehicles) {
      if (v.isPlayer || v.dead) continue;
      if (v.aiMode === 'traffic') this._aiTraffic(v, dt);
      else if (v.aiMode === 'police') this._aiPolice(v, dt);
      else if (v.aiMode === 'parked') { v.controls.throttle = 0; v.controls.steer = 0; v.controls.brake = 1; }
    }
    // physics
    for (const v of this.vehicles) v.update(dt, this.city, env, this.fx);

    // vehicle-vehicle separation + vehicle-ped run over
    for (let i = 0; i < this.vehicles.length; i++) {
      const a = this.vehicles[i];
      for (let j = i + 1; j < this.vehicles.length; j++) {
        const b = this.vehicles[j];
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; const d = Math.hypot(dx, dz);
        const min = a.radius + b.radius;
        if (d < min && d > 0.001) {
          const push = (min - d) / 2, nx = dx / d, nz = dz / d;
          a.pos.x -= nx * push; a.pos.z -= nz * push; b.pos.x += nx * push; b.pos.z += nz * push;
          const rel = Math.abs(a.speed) + Math.abs(b.speed);
          if (rel > 16) { a.damage(rel * 0.2, this.fx); b.damage(rel * 0.2, this.fx); if (a.aiMode === 'traffic') a.scared = 5; if (b.aiMode === 'traffic') b.scared = 5; }
          a.speed *= 0.6; b.speed *= 0.6;
        }
      }
      // run over peds
      const peds = this.refs.peds; if (peds && Math.abs(a.speed) > 6) {
        for (const p of peds) {
          if (p.dead) continue;
          if (Math.hypot(p.pos.x - a.pos.x, p.pos.z - a.pos.z) < a.radius + 0.5) {
            const dir = new V(Math.sin(a.yaw), 0, Math.cos(a.yaw));
            p.hit(60 + Math.abs(a.speed) * 2, dir, this.fx, this.refs.onPedKilled);
            if (a.isPlayer) this.refs.onPlayerKill?.(p, 'vehicle');
            a.speed *= 0.92;
          }
        }
      }
    }

    // streaming despawn
    const dd = this.settings.preset.drawDistance;
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.isPlayer || v.protectedFromDespawn) continue;
      const dist = v.pos.distanceTo(ppos);
      const explodedGone = v.dead && Math.abs(v.speed) < 0.5 && (v._deadT = (v._deadT || 0) + dt) > 8;
      if ((dist > dd * 0.95 && v.aiMode === 'traffic') || explodedGone || (v.aiMode === 'police' && dist > dd)) {
        v.dispose(this.scene); this.vehicles.splice(i, 1);
      }
    }

    // spawn ambient
    this.spawnCd -= dt;
    if (this.spawnCd <= 0) { this.spawnCd = 0.6; if (pl) this.spawnTraffic(ppos); }
  }

  clearAI() { for (let i = this.vehicles.length - 1; i >= 0; i--) { const v = this.vehicles[i]; if (!v.isPlayer && v.aiMode !== 'parked') { v.dispose(this.scene); this.vehicles.splice(i, 1); } } }
}
