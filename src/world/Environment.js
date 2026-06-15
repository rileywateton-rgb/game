import * as THREE from 'three';
import { clamp, lerp, damp, rand, chance } from '../core/Rng.js';

// Sky gradient shader — cheap full-control atmosphere we tint by time of day.
const SKY_VERT = `
varying vec3 vDir;
void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunI;
void main(){
  float h = vDir.y;
  vec3 col = h > 0.0 ? mix(horizon, top, pow(clamp(h,0.0,1.0),0.55))
                     : mix(horizon, bottom, clamp(-h*2.0,0.0,1.0));
  float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  col += sunCol * pow(s, 220.0) * sunI * 1.4;       // sun disc
  col += sunCol * pow(s, 6.0) * 0.18 * sunI;        // glow
  gl_FragColor = vec4(col, 1.0);
}`;

// Time-of-day colour keyframes (hour -> palette). Interpolated each frame.
const KEYS = [
  { h:0,  top:[0.02,0.03,0.07], hor:[0.05,0.06,0.12], sun:[0.2,0.25,0.5],  sunI:0.0, amb:[0.06,0.07,0.12], dir:[0.10,0.12,0.22], fog:[0.04,0.05,0.10] },
  { h:5.5,top:[0.10,0.10,0.20], hor:[0.45,0.30,0.30], sun:[1.0,0.5,0.3],   sunI:0.4, amb:[0.18,0.16,0.20], dir:[0.6,0.45,0.4],  fog:[0.30,0.26,0.30] },
  { h:7,  top:[0.20,0.40,0.72], hor:[0.85,0.62,0.45], sun:[1.0,0.85,0.65], sunI:0.9, amb:[0.35,0.38,0.42], dir:[1.0,0.92,0.8],  fog:[0.62,0.66,0.72] },
  { h:12, top:[0.25,0.50,0.85], hor:[0.70,0.80,0.92], sun:[1.0,0.98,0.92], sunI:1.0, amb:[0.5,0.54,0.58],  dir:[1.0,0.98,0.94], fog:[0.72,0.78,0.86] },
  { h:17, top:[0.22,0.42,0.74], hor:[0.85,0.66,0.50], sun:[1.0,0.85,0.6],  sunI:0.85,amb:[0.42,0.42,0.44], dir:[1.0,0.9,0.78],  fog:[0.66,0.62,0.62] },
  { h:19, top:[0.12,0.12,0.28], hor:[0.85,0.40,0.30], sun:[1.0,0.45,0.28], sunI:0.5, amb:[0.22,0.18,0.24], dir:[0.8,0.45,0.4],  fog:[0.34,0.24,0.30] },
  { h:21, top:[0.03,0.04,0.10], hor:[0.10,0.09,0.18], sun:[0.3,0.3,0.6],   sunI:0.05,amb:[0.08,0.09,0.15], dir:[0.14,0.16,0.3], fog:[0.05,0.06,0.13] },
  { h:24, top:[0.02,0.03,0.07], hor:[0.05,0.06,0.12], sun:[0.2,0.25,0.5],  sunI:0.0, amb:[0.06,0.07,0.12], dir:[0.10,0.12,0.22], fog:[0.04,0.05,0.10] },
];

function sample(h) {
  for (let i = 0; i < KEYS.length - 1; i++) {
    const a = KEYS[i], b = KEYS[i + 1];
    if (h >= a.h && h <= b.h) {
      const t = (h - a.h) / (b.h - a.h);
      const mix = (k) => a[k].map((v, j) => lerp(v, b[k][j], t));
      return { top: mix('top'), hor: mix('hor'), sun: mix('sun'), sunI: lerp(a.sunI, b.sunI, t), amb: mix('amb'), dir: mix('dir'), fog: mix('fog') };
    }
  }
  return KEYS[0];
}

export class Environment {
  constructor(scene, renderer, settings) {
    this.scene = scene;
    this.renderer = renderer;
    this.settings = settings;
    this.time = 9.5;            // start mid-morning
    this.daySpeed = 1 / 45;     // in-game hours per real second -> ~18 min/day
    this.wetness = 0;
    this.weather = 'clear';
    this.weatherTimer = 30;
    this.targetFog = 0.0025;
    this.fogDensity = 0.0025;
    this.fogScale = 1;          // set from graphics preset (draw distance)
    this.lightning = 0;

    // Sky dome
    const skyGeo = new THREE.SphereGeometry(2400, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() }, sunI: { value: 1 },
      }, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    });
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // Lights
    this.sun = new THREE.DirectionalLight(0xffffff, 1.0);
    this.sun.castShadow = settings.preset.shadows;
    const ss = settings.preset.shadowSize;
    this.sun.shadow.mapSize.set(ss, ss);
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 1400;
    const d = 420;
    Object.assign(this.sun.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0x9bb8ff, 0x2b2620, 0.6);
    scene.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x4060a0, 0.0);
    scene.add(this.moon);

    scene.fog = new THREE.FogExp2(0x223344, this.fogDensity);

    // Rain
    this.buildRain();
    this.flashEl = document.getElementById('flash');
  }

  buildRain() {
    const n = this.settings.preset.rainParticles;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rand(-160, 160); pos[i * 3 + 1] = rand(0, 220); pos[i * 3 + 2] = rand(-160, 160);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rainMat = new THREE.PointsMaterial({ color: 0xaac4dd, size: 0.5, transparent: true, opacity: 0, depthWrite: false });
    this.rain = new THREE.Points(g, this.rainMat);
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
    this.rainCount = n;
  }

  get isNight() { return this.time < 6.2 || this.time > 19.3; }
  get nightFactor() {
    // 0 day, 1 deep night — used to fade neon/headlights/streetlights on.
    const h = this.time;
    if (h < 5.5 || h > 20) return 1;
    if (h < 7) return clamp((7 - h) / 1.5, 0, 1);
    if (h > 18) return clamp((h - 18) / 2, 0, 1);
    return 0;
  }

  setTime(h) { this.time = ((h % 24) + 24) % 24; }

  setWeather(w) {
    this.weather = w;
    if (w === 'clear') { this.targetFog = 0.0022; this._rainTarget = 0; }
    else if (w === 'cloudy') { this.targetFog = 0.004; this._rainTarget = 0; }
    else if (w === 'rain') { this.targetFog = 0.006; this._rainTarget = 0.85; }
    else if (w === 'storm') { this.targetFog = 0.009; this._rainTarget = 1; }
    else if (w === 'fog') { this.targetFog = 0.016; this._rainTarget = 0; }
  }

  weatherName() {
    return { clear: 'Clear', cloudy: 'Overcast', rain: 'Rain', storm: 'Thunderstorm', fog: 'Heavy Fog' }[this.weather] || 'Clear';
  }

  update(dt, camPos) {
    this.time = (this.time + dt * this.daySpeed) % 24;

    // Weather scheduler
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      this.weatherTimer = rand(45, 110);
      const roll = Math.random();
      this.setWeather(roll < 0.5 ? 'clear' : roll < 0.7 ? 'cloudy' : roll < 0.86 ? 'rain' : roll < 0.95 ? 'fog' : 'storm');
    }

    const p = sample(this.time);
    // Sun direction from time (rises east ~6h, sets west ~18h)
    const ang = ((this.time - 6) / 12) * Math.PI; // 0..PI across daytime
    const sx = Math.cos(ang), sy = Math.sin(ang);
    const dir = new THREE.Vector3(-sx, Math.max(sy, -0.25), 0.35).normalize();
    this.skyMat.uniforms.top.value.setRGB(...p.top);
    this.skyMat.uniforms.horizon.value.setRGB(...p.hor);
    this.skyMat.uniforms.bottom.value.setRGB(p.hor[0] * 0.4, p.hor[1] * 0.4, p.hor[2] * 0.45);
    this.skyMat.uniforms.sunCol.value.setRGB(...p.sun);
    this.skyMat.uniforms.sunDir.value.copy(dir);
    this.skyMat.uniforms.sunI.value = p.sunI;

    const cloudDim = (this.weather === 'rain' || this.weather === 'storm') ? 0.45 : this.weather === 'cloudy' || this.weather === 'fog' ? 0.7 : 1;
    this.sun.position.copy(dir).multiplyScalar(600).add(camPos);
    this.sun.target.position.copy(camPos);
    this.sun.color.setRGB(...p.dir);
    this.sun.intensity = (sy > -0.1 ? p.sunI * 2.2 : 0) * cloudDim + this.lightning * 3;
    this.sun.visible = this.sun.intensity > 0.01;

    this.hemi.color.setRGB(p.top[0] + 0.2, p.top[1] + 0.25, p.top[2] + 0.3);
    this.hemi.groundColor.setRGB(0.12, 0.1, 0.08);
    this.hemi.intensity = lerp(0.25, 0.75, p.sunI) * cloudDim;
    this.moon.intensity = this.nightFactor * 0.35;
    this.moon.position.set(camPos.x + 200, camPos.y + 400, camPos.z - 200);
    this.moon.target = this.sun.target;

    this.skyMat.uniforms.sunI.value += this.lightning; // brighten sky during flash

    // Fog
    this.fogDensity = damp(this.fogDensity, this.targetFog * this.fogScale, 0.5, dt);
    this.scene.fog.density = this.fogDensity;
    this.scene.fog.color.setRGB(
      lerp(p.fog[0], 0.5, this.weather === 'fog' ? 0.4 : 0),
      lerp(p.fog[1], 0.5, this.weather === 'fog' ? 0.4 : 0),
      lerp(p.fog[2], 0.5, this.weather === 'fog' ? 0.4 : 0)
    );
    this.renderer.setClearColor(this.scene.fog.color);

    // Wetness eases up while raining, dries slowly after.
    const rainNow = (this._rainTarget || 0);
    this.wetness = damp(this.wetness, rainNow > 0 ? 1 : 0, rainNow > 0 ? 0.4 : 0.12, dt);

    // Rain particles
    const targetOpacity = (this._rainTarget || 0) * 0.55;
    this.rainMat.opacity = damp(this.rainMat.opacity, targetOpacity, 1.5, dt);
    if (this.rainMat.opacity > 0.02) {
      const arr = this.rain.geometry.attributes.position.array;
      const fall = 180 * dt;
      for (let i = 0; i < this.rainCount; i++) {
        let y = arr[i * 3 + 1] - fall;
        if (y < 0) { y = 220; arr[i * 3] = camPos.x + rand(-150, 150); arr[i * 3 + 2] = camPos.z + rand(-150, 150); }
        arr[i * 3 + 1] = y;
      }
      this.rain.position.set(0, 0, 0);
      this.rain.geometry.attributes.position.needsUpdate = true;
      this.rain.visible = true;
    } else this.rain.visible = false;

    // Lightning during storms
    this.lightning = Math.max(0, this.lightning - dt * 6);
    if (this.weather === 'storm' && chance(dt * 0.25)) this.lightning = 1.2;
    if (this.flashEl) this.flashEl.style.opacity = (this.lightning * 0.5).toFixed(2);

    this.sky.position.copy(camPos);
  }

  clockString() {
    const h = Math.floor(this.time);
    const m = Math.floor((this.time - h) * 60);
    const ap = h < 12 ? 'AM' : 'PM';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}:${m.toString().padStart(2, '0')} ${ap}`;
  }
}
