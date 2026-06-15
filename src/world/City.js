import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY, DISTRICTS, LOCATIONS, STUNTS, districtAt } from '../data/world.js';
import { Rng } from '../core/Rng.js';
import { makeGroundTexture, makeFacade, makeFlatTexture } from './Textures.js';

const HALF = CITY.half, BLOCK = CITY.block, ROAD = 22, SW = 7;
const LOT = BLOCK - ROAD - SW * 2; // ~56

// Per-theme facade + building rules.
const THEME = {
  downtown:   { fac:{wall:'#4a505a',frame:'#2c3038',glass:'#1c2a3a',lit:'#ffe2a0',cols:6,rows:10,glow:0.8}, hMin:48, hMax:130, lots:1, tint:[0.85,1.05], neon:true },
  civic:      { fac:{wall:'#6a6b64',frame:'#444',glass:'#2a2e33',lit:'#fff0c0',cols:5,rows:7,glow:0.5}, hMin:18, hMax:46, lots:2, tint:[0.85,1.1], neon:true },
  commercial: { fac:{wall:'#7a5a4a',frame:'#3a2c24',glass:'#33240f',lit:'#ffcf6a',cols:4,rows:4,glow:0.7}, hMin:9, hMax:22, lots:3, tint:[0.8,1.15], neon:true },
  slums:      { fac:{wall:'#6b5642',frame:'#3a2e22',glass:'#241c12',lit:'#ffb060',cols:4,rows:5,glow:0.45}, hMin:8, hMax:22, lots:3, tint:[0.7,1.05], neon:false },
  rich:       { fac:{wall:'#cdbfa6',frame:'#7a6a52',glass:'#445566',lit:'#fff2c8',cols:5,rows:3,glow:0.4}, hMin:9, hMax:18, lots:1, tint:[0.92,1.08], neon:false, garden:true },
  docks:      { fac:{wall:'#5a5e52',frame:'#33352c',glass:'#23251e',lit:'#ffd070',cols:6,rows:3,glow:0.35}, hMin:10, hMax:22, lots:1, tint:[0.85,1.05], neon:false, docks:true },
  airstrip:   { fac:{wall:'#9aa0a4',frame:'#55585c',glass:'#33363a',lit:'#ffe0a0',cols:6,rows:2,glow:0.3}, hMin:8, hMax:16, lots:0, tint:[0.9,1.05], neon:false, field:true },
};

export class City {
  constructor(scene, settings) {
    this.scene = scene;
    this.settings = settings;
    this.rng = new Rng(CITY.seed);
    this.group = new THREE.Group();
    scene.add(this.group);

    this.colliders = [];          // {x,z,hx,hz}
    this.grid = new Map();        // spatial hash of collider indices
    this.cell = 60;
    this.ramps = [];              // {x,z,yaw,len,w,h}
    this.platforms = [];          // climbable surfaces (containers/stalls/kiosks) {x,z,hx,hz,top}
    this.nightMats = [];          // {mat, base}
    this.glowPools = null;
    this.nodes = [];              // road graph
    this.beacons = [];

    this.buildGround();
    this.buildWater();
    this.buildBuildings();
    this.buildProps();
    this.buildRamps();
    this.buildPOIs();
    this.buildRoadGraph();
  }

  // ---------- ground & water ----------
  buildGround() {
    const tex = makeGroundTexture(this.settings.preset.shadowSize >= 2048 ? 2048 : 1024);
    this.groundMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.0 });
    const g = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2), this.groundMat);
    g.rotation.x = -Math.PI / 2; g.receiveShadow = true; g.position.y = 0.0;
    this.group.add(g);
    // seawall ring
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 1 });
    const t = 4, dh = 2;
    for (const [x, z, w, d] of [[0, HALF, HALF * 2, t], [0, -HALF, HALF * 2, t], [HALF, 0, t, HALF * 2], [-HALF, 0, t, HALF * 2]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, dh, d), wallMat);
      m.position.set(x, -dh / 2 + 0.1, z); m.receiveShadow = true; this.group.add(m);
    }
  }

  buildWater() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x14323f, roughness: 0.18, metalness: 0.5, transparent: true, opacity: 0.93 });
    const w = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000, 1, 1), mat);
    w.rotation.x = -Math.PI / 2; w.position.y = CITY.seaLevel; this.group.add(w);
    this.waterMat = mat; this.water = w;
  }

  // ---------- buildings ----------
  _facadeFor(theme) {
    if (!this._facades) this._facades = {};
    if (!this._facades[theme]) {
      const f = makeFacade(THEME[theme].fac);
      const mat = new THREE.MeshStandardMaterial({
        map: f.map, emissiveMap: f.emap, emissive: 0xffffff, emissiveIntensity: 0,
        roughness: 0.78, metalness: 0.04, vertexColors: true,
      });
      this.nightMats.push({ mat, base: 1.0 });
      this._facades[theme] = mat;
      if (!this._roofMat) this._roofMat = new THREE.MeshStandardMaterial({ map: makeFlatTexture('#2b2d31', 24), roughness: 0.95 });
    }
    return this._facades[theme];
  }

  _box(w, h, d, x, z, color) {
    const geo = new THREE.BoxGeometry(w, h, d);
    // tile facade UVs by floor size on the 4 side faces
    const fw = 3.4, fh = 3.6;
    const tiles = [
      [d / fw, h / fh], [d / fw, h / fh],   // px, nx
      [1, 1], [1, 1],                       // py, ny (roof)
      [w / fw, h / fh], [w / fw, h / fh],   // pz, nz
    ];
    const uv = geo.attributes.uv;
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
      const i = f * 4 + v; uv.setXY(i, uv.getX(i) * tiles[f][0], uv.getY(i) * tiles[f][1]);
    }
    // vertex colour tint
    const c = new THREE.Color(color);
    const col = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < geo.attributes.position.count; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.translate(x, h / 2, z);
    return geo;
  }

  buildBuildings() {
    const byTheme = {}; // theme -> geometry list
    const poiNear = (x, z) => LOCATIONS.some(l => Math.hypot(l.x - x, l.z - z) < 46);

    for (let gx = -5; gx < 5; gx++) {
      for (let gz = -5; gz < 5; gz++) {
        const cx = gx * BLOCK + BLOCK / 2, cz = gz * BLOCK + BLOCK / 2; // lot centre
        const d = districtAt(cx, cz); const th = THEME[d.theme];
        if (th.lots === 0) continue; // airstrip handled in props
        if (poiNear(cx, cz)) continue;
        (byTheme[d.theme] ||= []);
        const tintRange = th.tint;
        const sub = th.lots;
        if (th.garden && this.rng.chance(0.5)) { this._mansionLot(cx, cz, byTheme[d.theme]); continue; }
        const cellW = LOT / sub;
        for (let i = 0; i < sub; i++) {
          for (let j = 0; j < sub; j++) {
            if (sub > 1 && this.rng.chance(0.12)) continue; // gaps/alleys
            const w = cellW * this.rng.range(0.7, 0.92);
            const dd = cellW * this.rng.range(0.7, 0.92);
            const bx = cx - LOT / 2 + cellW * (i + 0.5);
            const bz = cz - LOT / 2 + cellW * (j + 0.5);
            const h = this.rng.range(th.hMin, th.hMax) * (sub === 1 ? 1 : 0.7);
            const tint = this.rng.range(tintRange[0], tintRange[1]);
            byTheme[d.theme].push(this._box(w, h, dd, bx, bz, new THREE.Color(tint, tint, tint)));
            this._addCollider(bx, bz, w / 2, dd / 2);
            if (th.neon && h < 30 && this.rng.chance(0.5)) this._neon(bx, bz, w, dd, h);
          }
        }
      }
    }
    // merge per theme -> few draw calls
    for (const theme in byTheme) {
      if (!byTheme[theme].length) continue;
      const merged = mergeGeometries(byTheme[theme], false);
      const mesh = new THREE.Mesh(merged, this._facadeFor(theme));
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  _mansionLot(cx, cz, list) {
    // wide low mansion + garden + wall
    const w = LOT * this.rng.range(0.5, 0.7), d = LOT * this.rng.range(0.4, 0.6);
    const h = this.rng.range(9, 15);
    list.push(this._box(w, h, d, cx, cz, new THREE.Color(0.95, 0.92, 0.85)));
    this._addCollider(cx, cz, w / 2, d / 2);
    // garden hedges
    const hedge = new THREE.MeshStandardMaterial({ color: 0x2f5a31, roughness: 1 });
    const ring = new THREE.Mesh(new THREE.BoxGeometry(LOT * 0.9, 1.4, 1), hedge);
    ring.position.set(cx, 0.7, cz - LOT * 0.42); ring.castShadow = true; this.group.add(ring);
  }

  _neon(x, z, w, d, h) {
    const col = this.rng.pick([0x21e6c1, 0xff2e88, 0xffb627, 0x4ea3ff, 0xff5e3a, 0x9b59ff]);
    const mat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0, roughness: 0.4 });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w * 0.7, 6), 1.6, 0.4), mat);
    const side = this.rng.pick([[0, d / 2 + 0.3], [0, -d / 2 - 0.3], [w / 2 + 0.3, 0], [-w / 2 - 0.3, 0]]);
    sign.position.set(x + side[0], this.rng.range(4, Math.max(5, h - 3)), z + side[1]);
    if (Math.abs(side[0]) > 0) sign.rotation.y = Math.PI / 2;
    this.group.add(sign);
    this.nightMats.push({ mat, base: 2.2 });
  }

  // ---------- POIs ----------
  buildPOIs() {
    const colorByType = {
      safehouse: 0x21e6c1, garage: 0x21e6c1, police: 0x2f7fff, hospital: 0xff5e6a,
      dealership: 0xffb627, weapon: 0xff2e88, clothes: 0x9b59ff, spray: 0x4ea3ff, taxidepot: 0xf4c20d,
    };
    for (const loc of LOCATIONS) {
      const col = colorByType[loc.type] || 0xffffff;
      // ground pad
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 0.2, 24),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, roughness: 0.5, transparent: true, opacity: 0.5 }));
      pad.position.set(loc.x, 0.12, loc.z); this.group.add(pad);
      // beacon pillar
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 40, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }));
      beam.position.set(loc.x, 20, loc.z); this.group.add(beam);
      // kiosk
      if (loc.type !== 'garage') {
        const kiosk = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10),
          new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.8 }));
        kiosk.position.set(loc.x, 3, loc.z - 11); kiosk.castShadow = true; this.group.add(kiosk);
        this._addCollider(loc.x, loc.z - 11, 5, 5);
        this.platforms.push({ x: loc.x, z: loc.z - 11, hx: 5, hz: 5, top: 6 });
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(10.2, 1.2, 10.2),
          new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.6, roughness: 0.4 }));
        stripe.position.set(loc.x, 6.2, loc.z - 11); this.group.add(stripe);
      }
      this.beacons.push({ loc, pad, beam });
    }
  }

  // ---------- props ----------
  _instanced(geo, mat, mats, cast = true) {
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    const d = new THREE.Object3D();
    mats.forEach((t, i) => { d.position.copy(t.p); d.rotation.set(0, t.y || 0, 0); d.scale.copy(t.s || new THREE.Vector3(1, 1, 1)); d.updateMatrix(); m.setMatrixAt(i, d.matrix); });
    m.castShadow = cast; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
    this.group.add(m); return m;
  }

  buildProps() {
    const dens = this.settings.preset.propDensity;
    const V = THREE.Vector3;
    const lights = [], lamps = [], pools = [], trees = [], foliage = [], bins = [], hydrants = [], containers = [], stalls = [], benches = [];

    const lines = []; for (let k = -5; k <= 5; k++) lines.push(k * BLOCK);
    // streetlights along roads
    for (const lx of lines) {
      for (let z = -HALF + 20; z < HALF; z += 46) {
        for (const off of [ROAD / 2 + 3]) {
          lights.push({ p: new V(lx + off, 4.5, z) }); lamps.push({ p: new V(lx + off - 2.4, 8.6, z) }); pools.push({ p: new V(lx + off - 3, 0.05, z) });
        }
      }
    }
    for (const lz of lines) {
      for (let x = -HALF + 43; x < HALF; x += 46) {
        lights.push({ p: new V(x, 4.5, lz + ROAD / 2 + 3), y: Math.PI / 2 }); lamps.push({ p: new V(x, 8.6, lz + ROAD / 2 + 0.6), y: Math.PI / 2 }); pools.push({ p: new V(x, 0.05, lz + ROAD / 2 + 0.3) });
      }
    }
    // sidewalk clutter, trees, dock containers — sample lots
    for (let gx = -5; gx < 5; gx++) for (let gz = -5; gz < 5; gz++) {
      const cx = gx * BLOCK + BLOCK / 2, cz = gz * BLOCK + BLOCK / 2;
      const d = districtAt(cx, cz); const th = THEME[d.theme];
      const edge = LOT / 2 + 2;
      const place = (arr, count, yfn, jitter = LOT) => { for (let i = 0; i < count * dens; i++) { const sx = cx + this.rng.range(-jitter / 2, jitter / 2); const sz = cz + (this.rng.chance(0.5) ? edge : -edge); arr.push({ p: new V(sx, yfn(), sz), y: this.rng.range(0, 6.28) }); } };
      if (d.theme === 'rich' || d.theme === 'airstrip') { place(trees, 2, () => 3); place(foliage, 2, () => 6.4); }
      if (d.theme === 'docks') { for (let i = 0; i < 5 * dens; i++) { const sx = cx + this.rng.range(-LOT / 2, LOT / 2); const sz = cz + this.rng.range(-LOT / 2, LOT / 2); const rot = this.rng.chance(0.5) ? 0 : Math.PI / 2; const sy = this.rng.chance(0.3) ? 2 : 1; containers.push({ p: new V(sx, 2.0, sz), y: rot, s: new V(1, sy, 1) }); this.platforms.push({ x: sx, z: sz, hx: rot === 0 ? 3 : 1.3, hz: rot === 0 ? 1.3 : 3, top: 2.0 + 1.3 * sy }); } }
      if (d.theme === 'commercial') place(stalls, 3, () => 1.4);
      place(bins, 1.5, () => 0.7); place(hydrants, 0.6, () => 0.55); place(benches, 0.8, () => 0.5);
    }

    // streetlight pole + lamp
    const poleGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.16, 0.2, 9, 6).translate(0, 0, 0),
    ]);
    this._poles = this._instanced(poleGeo, new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.7, metalness: 0.4 }), lights);
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffe6a8, emissive: 0xffd27a, emissiveIntensity: 0, roughness: 0.4 });
    this._lamps = this._instanced(new THREE.BoxGeometry(1.4, 0.4, 0.8), lampMat, lamps, false);
    this.nightMats.push({ mat: lampMat, base: 3.0 });
    // ground glow pools (additive, night only)
    const poolMat = new THREE.MeshBasicMaterial({ color: 0xffdfa0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.glowPools = this._instanced(new THREE.CircleGeometry(5, 16).rotateX(-Math.PI / 2), poolMat, pools, false);
    this._poolMat = poolMat;

    if (trees.length) {
      this._instanced(new THREE.CylinderGeometry(0.4, 0.5, 6, 6), new THREE.MeshStandardMaterial({ color: 0x4a3724, roughness: 1 }), trees);
      this._instanced(new THREE.IcosahedronGeometry(3.4, 0), new THREE.MeshStandardMaterial({ color: 0x2f6b34, roughness: 1, flatShading: true }), foliage);
    }
    if (bins.length) this._instanced(new THREE.BoxGeometry(1.1, 1.4, 1.1), new THREE.MeshStandardMaterial({ color: 0x2c4a33, roughness: 0.8 }), bins);
    if (hydrants.length) this._instanced(new THREE.CylinderGeometry(0.3, 0.35, 1.1, 6), new THREE.MeshStandardMaterial({ color: 0xb53227, roughness: 0.6 }), hydrants);
    if (benches.length) this._instanced(new THREE.BoxGeometry(2.4, 0.5, 0.8), new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 }), benches);
    if (containers.length) {
      const cols = [0x9c3b3b, 0x3b6e9c, 0x3b9c5e, 0xb59a2e, 0x7a4a9c];
      // group into a few colours via separate instanced meshes
      const groups = {};
      containers.forEach(c => { const col = cols[Math.floor(this.rng.next() * cols.length)]; (groups[col] ||= []).push(c); });
      for (const col in groups) this._instanced(new THREE.BoxGeometry(6, 2.6, 2.6), new THREE.MeshStandardMaterial({ color: +col, roughness: 0.85, metalness: 0.2 }), groups[col]);
    }
    if (stalls.length) {
      this._instanced(new THREE.BoxGeometry(3, 0.3, 2), new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.9 }), stalls.map(s => ({ p: s.p, y: s.y })));
      this._instanced(new THREE.BoxGeometry(3.4, 0.2, 2.4), new THREE.MeshStandardMaterial({ color: this.rng.pick([0xc0392b, 0x2980b9, 0x27ae60]), roughness: 0.9 }), stalls.map(s => ({ p: new THREE.Vector3(s.p.x, 2.4, s.p.z), y: s.y })), false);
    }

    // Airstrip: runway + hangars + tower
    this._buildAirstrip();
  }

  _buildAirstrip() {
    const d = DISTRICTS.find(x => x.theme === 'airstrip'); if (!d) return;
    const cx = (d.x[0] + d.x[1]) / 2, cz = (d.z[0] + d.z[1]) / 2;
    const runway = new THREE.Mesh(new THREE.BoxGeometry(60, 0.2, 220), new THREE.MeshStandardMaterial({ color: 0x222328, roughness: 0.95 }));
    runway.position.set(cx, 0.12, cz); runway.rotation.y = 0.2; runway.receiveShadow = true; this.group.add(runway);
    const stripe = new THREE.MeshStandardMaterial({ color: 0xddddcc, emissive: 0x222200, roughness: 0.8 });
    for (let i = -90; i < 90; i += 18) { const s = new THREE.Mesh(new THREE.BoxGeometry(2, 0.22, 8), stripe); s.position.set(cx, 0.16, cz + i); s.rotation.y = 0.2; this.group.add(s); }
    const hangarMat = new THREE.MeshStandardMaterial({ color: 0x6a6e72, roughness: 0.8, metalness: 0.2 });
    for (const off of [[-70, -60], [-70, 30]]) { const hg = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 40, 12, 1, false, 0, Math.PI), hangarMat); hg.rotation.z = Math.PI / 2; hg.position.set(cx + off[0], 8, cz + off[1]); hg.castShadow = true; this.group.add(hg); this._addCollider(cx + off[0], cz + off[1], 20, 8); }
    const tower = new THREE.Mesh(new THREE.BoxGeometry(8, 24, 8), hangarMat); tower.position.set(cx + 80, 12, cz - 80); tower.castShadow = true; this.group.add(tower); this._addCollider(cx + 80, cz - 80, 4, 4);
  }

  // ---------- ramps ----------
  buildRamps() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x6a5a3a, roughness: 0.85 });
    for (const s of STUNTS) {
      const len = s.len, w = 9, ang = 0.38, h = Math.sin(ang) * len;
      const plank = new THREE.Mesh(new THREE.BoxGeometry(w, 0.6, len), mat);
      plank.rotation.y = s.yaw; plank.rotation.x = -ang;
      plank.position.set(s.x, h / 2 - 0.1, s.z); plank.castShadow = true; plank.receiveShadow = true;
      // shift so low edge sits on ground
      plank.position.x -= Math.sin(s.yaw) * 0; plank.position.y = (Math.sin(ang) * len) / 2;
      this.group.add(plank);
      this.ramps.push({ x: s.x, z: s.z, yaw: s.yaw, len, w, h });
    }
  }

  // ---------- road graph ----------
  buildRoadGraph() {
    const lines = []; for (let k = -5; k <= 5; k++) lines.push(k * BLOCK);
    const index = (i, j) => i * lines.length + j;
    for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
      this.nodes.push({ x: lines[i], z: lines[j], nbrs: [] });
    }
    for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
      const n = this.nodes[index(i, j)];
      if (i > 0) n.nbrs.push(index(i - 1, j));
      if (i < lines.length - 1) n.nbrs.push(index(i + 1, j));
      if (j > 0) n.nbrs.push(index(i, j - 1));
      if (j < lines.length - 1) n.nbrs.push(index(i, j + 1));
    }
  }

  randomRoadPoint() {
    const a = this.nodes[Math.floor(Math.random() * this.nodes.length)];
    const bi = a.nbrs[Math.floor(Math.random() * a.nbrs.length)];
    const b = this.nodes[bi];
    const t = 0.2 + Math.random() * 0.6;
    const dir = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
    const lane = 5; // right-hand lane offset
    const nx = -dir.y, nz = dir.x;
    return { x: a.x + (b.x - a.x) * t + nx * lane, z: a.z + (b.z - a.z) * t + nz * lane, dir, fromNode: this.nodes.indexOf(a), toNode: bi };
  }

  // ---------- collision ----------
  _addCollider(x, z, hx, hz) {
    const idx = this.colliders.length;
    this.colliders.push({ x, z, hx, hz });
    const c0 = Math.floor((x - hx) / this.cell), c1 = Math.floor((x + hx) / this.cell);
    const r0 = Math.floor((z - hz) / this.cell), r1 = Math.floor((z + hz) / this.cell);
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
      const key = c + ',' + r; (this.grid.get(key) || this.grid.set(key, []).get(key)).push(idx);
    }
  }

  // Push a circle (entity) out of building AABBs. Returns {x,z,hit,nx,nz}.
  collide(x, z, radius) {
    let hit = false, nx = 0, nz = 0;
    const c = Math.floor(x / this.cell), r = Math.floor(z / this.cell);
    for (let cc = c - 1; cc <= c + 1; cc++) for (let rr = r - 1; rr <= r + 1; rr++) {
      const arr = this.grid.get(cc + ',' + rr); if (!arr) continue;
      for (const idx of arr) {
        const b = this.colliders[idx];
        const dx = x - b.x, dz = z - b.z;
        const px = b.hx + radius - Math.abs(dx);
        const pz = b.hz + radius - Math.abs(dz);
        if (px > 0 && pz > 0) {
          hit = true;
          if (px < pz) { const s = Math.sign(dx) || 1; x += s * px; nx += s; }
          else { const s = Math.sign(dz) || 1; z += s * pz; nz += s; }
        }
      }
    }
    // clamp to island
    const lim = HALF - 3;
    if (x > lim) { x = lim; nx = -1; hit = true; } if (x < -lim) { x = -lim; nx = 1; hit = true; }
    if (z > lim) { z = lim; nz = -1; hit = true; } if (z < -lim) { z = -lim; nz = 1; hit = true; }
    return { x, z, hit, nx, nz };
  }

  groundHeightAt(x, z, forPlayer = false) {
    let h = 0;
    for (const r of this.ramps) {
      const dx = x - r.x, dz = z - r.z;
      const cos = Math.cos(-r.yaw), sin = Math.sin(-r.yaw);
      const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
      if (Math.abs(lx) <= r.w / 2 && lz >= -r.len / 2 && lz <= r.len / 2) {
        const t = (lz + r.len / 2) / r.len; h = Math.max(h, t * r.h);
      }
    }
    if (forPlayer) {
      for (const p of this.platforms) {
        if (Math.abs(x - p.x) <= p.hx && Math.abs(z - p.z) <= p.hz) h = Math.max(h, p.top);
      }
    }
    return h;
  }

  // ---------- per-frame ----------
  update(dt, env) {
    const nf = env.nightFactor;
    for (const nm of this.nightMats) nm.mat.emissiveIntensity = nm.base * (nm.base > 1.5 ? nf : nf * 0.9 + 0.05);
    if (this._poolMat) this._poolMat.opacity = nf * 0.5;
    // wet roads
    this.groundMat.roughness = THREE.MathUtils.lerp(0.92, 0.22, env.wetness);
    this.groundMat.metalness = THREE.MathUtils.lerp(0.0, 0.35, env.wetness);
    this.groundMat.needsUpdate = false;
    if (this.beacons) for (const b of this.beacons) b.beam.rotation.y += dt * 0.6;
  }
}
