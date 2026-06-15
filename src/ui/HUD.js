// Heads-up display: writes game state into the DOM overlay each frame.
export class HUD {
  constructor() {
    this.el = {
      hud: document.getElementById('hud'),
      money: document.getElementById('money'),
      health: document.getElementById('health'),
      armour: document.getElementById('armour'),
      wanted: document.getElementById('wanted'),
      clock: document.getElementById('clock'),
      weather: document.getElementById('weather-tag'),
      weaponName: document.getElementById('weapon-name'),
      weaponAmmo: document.getElementById('weapon-ammo'),
      objective: document.getElementById('objective'),
      prompt: document.getElementById('prompt'),
      subtitle: document.getElementById('subtitle'),
      toasts: document.getElementById('toast-stack'),
      vehinfo: document.getElementById('vehicleinfo'),
      speedo: document.getElementById('speedo'),
      vignette: document.getElementById('vignette'),
      weaponbox: document.getElementById('weaponbox'),
    };
    this._subT = 0; this._promptT = 0;
    // build crosshair
    this.crosshair = document.createElement('div'); this.crosshair.id = 'crosshair'; document.body.appendChild(this.crosshair);
  }
  show() { this.el.hud.classList.remove('hidden'); }
  hide() { this.el.hud.classList.add('hidden'); }

  update(dt, game) {
    const p = game.player, prog = game.progress, env = game.environment, w = game.wanted, c = game.combat;
    this.el.money.textContent = '$' + prog.money.toLocaleString();
    this.el.health.style.width = Math.max(0, p.health) + '%';
    this.el.armour.style.width = Math.max(0, p.armour) + '%';
    this.el.clock.textContent = env.clockString();
    this.el.weather.textContent = env.weatherName();
    // wanted stars
    let stars = '';
    for (let i = 0; i < 5; i++) stars += `<span class="star ${i < w.stars ? 'on' : ''}">★</span>`;
    this.el.wanted.innerHTML = stars;
    // weapon
    if (p.state === 'drive') { this.el.weaponbox.classList.add('hidden'); }
    else {
      this.el.weaponbox.classList.remove('hidden');
      this.el.weaponName.textContent = c.weaponName();
      this.el.weaponAmmo.textContent = c.ammoText();
    }
    // vehicle speedo
    if (p.state === 'drive' && p.vehicle) { this.el.vehinfo.classList.remove('hidden'); this.el.speedo.textContent = Math.round(p.vehicle.speedMph); }
    else this.el.vehinfo.classList.add('hidden');
    // crosshair when aiming a gun
    this.crosshair.style.display = (p.state === 'foot' && p.aiming && c.hasGun()) ? 'block' : 'none';
    // damage vignette
    const hurt = 1 - Math.max(0, p.health) / 100;
    this.el.vignette.style.background = `radial-gradient(120% 120% at 50% 50%, transparent ${55 - hurt * 30}%, rgba(150,0,20,${hurt * 0.5}) 100%)`;

    if (this._subT > 0) { this._subT -= dt; if (this._subT <= 0) this.el.subtitle.classList.add('hidden'); }
    if (this._promptT > 0) { this._promptT -= dt; if (this._promptT <= 0) this.el.prompt.classList.add('hidden'); }
  }

  objective(title, text) {
    if (!text) { this.el.objective.classList.add('hidden'); return; }
    this.el.objective.classList.remove('hidden');
    this.el.objective.innerHTML = `<div class="otitle">${title}</div>${text}`;
  }
  prompt(text) { this.el.prompt.textContent = text; this.el.prompt.classList.remove('hidden'); this._promptT = 0.2; }
  subtitle(text, time = 3) {
    const m = text.match(/^([^:]+):\s*(.*)$/);
    this.el.subtitle.innerHTML = m ? `<span class="who">${m[1]}</span>${m[2]}` : text;
    this.el.subtitle.classList.remove('hidden'); this._subT = time;
  }
  toast(text, kind = '') {
    const t = document.createElement('div'); t.className = 'toast ' + kind; t.innerHTML = text;
    this.el.toasts.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(-8px)'; }, 2600);
    setTimeout(() => t.remove(), 3100);
  }
  cashToast(text, reason) { this.toast(`<span class="big">${text}</span>${reason ? `<br><small>${reason}</small>` : ''}`, 'cash'); }
  bigToast(title, sub) {
    const t = document.createElement('div'); t.className = 'toast good'; t.innerHTML = `<span class="big">${title}</span><br>${sub}`;
    this.el.toasts.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; }, 3600); setTimeout(() => t.remove(), 4100);
  }
}
