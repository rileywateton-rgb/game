// Graphics presets. Each tier scales draw distance, shadow quality, world density and
// post effects so the game can target a Low laptop up to an Ultra desktop (e.g. an RTX 5060).
export const PRESETS = {
  Low: {
    pixelRatio: 0.75, shadows: false, shadowSize: 1024, fog: 1.0,
    drawDistance: 320, vehicleCount: 14, pedCount: 22, propDensity: 0.45,
    antialias: false, bloom: false, reflections: false, rainParticles: 600, label: 'Low',
  },
  Medium: {
    pixelRatio: 1.0, shadows: true, shadowSize: 1024, fog: 1.0,
    drawDistance: 480, vehicleCount: 24, pedCount: 40, propDensity: 0.7,
    antialias: false, bloom: false, reflections: true, rainParticles: 1400, label: 'Medium',
  },
  High: {
    pixelRatio: 1.0, shadows: true, shadowSize: 2048, fog: 1.0,
    drawDistance: 700, vehicleCount: 36, pedCount: 64, propDensity: 1.0,
    antialias: true, bloom: true, reflections: true, rainParticles: 2600, label: 'High',
  },
  Ultra: {
    pixelRatio: Math.min(2, (typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1)),
    shadows: true, shadowSize: 4096, fog: 1.0,
    drawDistance: 1000, vehicleCount: 48, pedCount: 90, propDensity: 1.25,
    antialias: true, bloom: true, reflections: true, rainParticles: 4200, label: 'Ultra',
  },
};

const DEFAULTS = {
  preset: 'High',
  invertY: false,
  mouseSensitivity: 1.0,
  masterVolume: 0.8,
};

export class Settings {
  constructor() {
    this.data = { ...DEFAULTS };
    this.load();
  }
  get preset() { return PRESETS[this.data.preset] || PRESETS.High; }
  set(key, value) { this.data[key] = value; this.save(); }
  load() {
    try {
      const raw = localStorage.getItem('neon_solace_settings');
      if (raw) this.data = { ...DEFAULTS, ...JSON.parse(raw) };
    } catch (e) { /* ignore */ }
    // Auto-detect a sensible default the first time.
    if (!localStorage.getItem('neon_solace_settings')) {
      const cores = (navigator.hardwareConcurrency || 4);
      this.data.preset = cores >= 12 ? 'Ultra' : cores >= 8 ? 'High' : cores >= 4 ? 'Medium' : 'Low';
    }
  }
  save() {
    try { localStorage.setItem('neon_solace_settings', JSON.stringify(this.data)); } catch (e) {}
  }
}
