import { DISTRICTS, LOCATIONS, CITY } from '../data/world.js';

const ICON = { home: '⌂', police: '★', hospital: '+', car: 'C', gun: 'G', shirt: 'T', spray: 'S', taxi: 'Y', garage: 'P' };

export class Minimap {
  constructor(city) {
    this.city = city;
    this.canvas = document.getElementById('minimap');
    this.ctx = this.canvas.getContext('2d');
    this.size = this.canvas.width; this.range = 150; this.expanded = false;
  }

  draw(player, missions, wanted) {
    const ctx = this.ctx, S = this.size, R = S / 2;
    const yaw = player.camYaw;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const scale = R / this.range;
    const px = player.pos.x, pz = player.pos.z;

    ctx.save();
    ctx.beginPath(); ctx.arc(R, R, R - 2, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#0a1018'; ctx.fillRect(0, 0, S, S);

    // world->screen: translate by -player, rotate by -yaw (so forward is up)
    const w2s = (wx, wz) => {
      const dx = wx - px, dz = wz - pz;
      const rx = dx * cos - dz * sin;
      const rz = dx * sin + dz * cos;
      return [R + rx * scale, R - rz * scale];
    };

    // district fills
    for (const d of DISTRICTS) {
      ctx.fillStyle = '#' + ('000000' + d.ground.toString(16)).slice(-6);
      ctx.beginPath();
      const corners = [[d.x[0], d.z[0]], [d.x[1], d.z[0]], [d.x[1], d.z[1]], [d.x[0], d.z[1]]];
      corners.forEach(([x, z], i) => { const [sx, sy] = w2s(x, z); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      ctx.closePath(); ctx.fill();
    }
    // water outside island
    ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#0c2630'; ctx.fillRect(0, 0, S, S); ctx.globalCompositeOperation = 'source-over';

    // road grid
    ctx.strokeStyle = 'rgba(120,135,150,0.45)'; ctx.lineWidth = 2.5;
    for (let k = -5; k <= 5; k++) {
      const g = k * CITY.block;
      let [ax, ay] = w2s(g, -CITY.half), [bx, by] = w2s(g, CITY.half);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      [ax, ay] = w2s(-CITY.half, g); [bx, by] = w2s(CITY.half, g);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }

    // service blips
    for (const l of LOCATIONS) {
      const [sx, sy] = w2s(l.x, l.z);
      if (Math.hypot(sx - R, sy - R) > R + 8) continue;
      ctx.fillStyle = this._poiColor(l.type);
      ctx.beginPath(); ctx.arc(sx, sy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#04110d'; ctx.font = 'bold 7px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(ICON[l.icon] || '•', sx, sy + 0.5);
    }

    // mission givers
    for (const g of missions.givers()) {
      const [sx, sy] = w2s(g.x, g.z); if (Math.hypot(sx - R, sy - R) > R + 8) continue;
      ctx.fillStyle = g.story ? '#21e6c1' : '#ffb627';
      ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(g.story ? 'M' : '◆', sx, sy);
    }

    // active mission target
    if (missions.target) {
      let [sx, sy] = w2s(missions.target.x, missions.target.z);
      const edge = Math.hypot(sx - R, sy - R);
      if (edge > R - 6) { const a = Math.atan2(sy - R, sx - R); sx = R + Math.cos(a) * (R - 6); sy = R + Math.sin(a) * (R - 6); }
      ctx.fillStyle = '#' + ('000000' + missions.target.color.toString(16)).slice(-6);
      ctx.beginPath(); ctx.arc(sx, sy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }

    // police blips when wanted
    if (wanted && wanted.stars > 0) {
      ctx.fillStyle = '#3a8bff';
      for (const v of wanted.refs.vehicles.vehicles) { if (v.aiMode !== 'police') continue; const [sx, sy] = w2s(v.pos.x, v.pos.z); if (Math.hypot(sx - R, sy - R) <= R) { ctx.beginPath(); ctx.arc(sx, sy, 3, 0, 6.28); ctx.fill(); } }
    }

    // player arrow
    ctx.fillStyle = '#21e6c1';
    ctx.beginPath(); ctx.moveTo(R, R - 7); ctx.lineTo(R - 5, R + 6); ctx.lineTo(R, R + 3); ctx.lineTo(R + 5, R + 6); ctx.closePath(); ctx.fill();
    ctx.restore();

    // north marker (fixed ring label)
    const na = -yaw - Math.PI / 2;
    ctx.fillStyle = '#ff5e6a'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', R + Math.cos(na) * (R - 12), R + Math.sin(na) * (R - 12));
  }

  _poiColor(t) {
    return { safehouse: '#21e6c1', garage: '#21e6c1', police: '#2f7fff', hospital: '#ff5e6a', dealership: '#ffb627', weapon: '#ff2e88', clothes: '#9b59ff', spray: '#4ea3ff', taxidepot: '#f4c20d' }[t] || '#ccc';
  }
}
