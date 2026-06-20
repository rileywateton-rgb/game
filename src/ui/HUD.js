import { HOTBAR, BLOCKS } from '../world/blocks.js';

export class HUD {
  constructor(atlas, onSelect) {
    this.onSelect = onSelect;
    this.selected = 0;
    this.fpsEl = document.getElementById('fpsTag');
    this.bar = document.getElementById('hotbar');
    this.slots = [];

    const src = atlas.albedo.image; // source canvas
    const tilePx = atlas.tilePx;

    HOTBAR.forEach((blockId, i) => {
      const def = BLOCKS[blockId];
      const tile = def.tiles[1]; // side texture as icon
      const c = document.createElement('canvas');
      c.width = c.height = tilePx;
      c.getContext('2d').drawImage(src, tile * tilePx, 0, tilePx, tilePx, 0, 0, tilePx, tilePx);

      const slot = document.createElement('div');
      slot.className = 'slot' + (i === 0 ? ' active' : '');
      slot.style.backgroundImage = `url(${c.toDataURL()})`;
      const label = document.createElement('span');
      label.textContent = i + 1;
      slot.appendChild(label);
      slot.addEventListener('click', () => this.select(i));
      slot.addEventListener('touchstart', (e) => { e.preventDefault(); this.select(i); }, { passive: false });
      this.bar.appendChild(slot);
      this.slots.push(slot);
    });
  }

  select(i) {
    if (i < 0 || i >= this.slots.length) return;
    this.slots[this.selected].classList.remove('active');
    this.selected = i;
    this.slots[i].classList.add('active');
    this.onSelect && this.onSelect(HOTBAR[i]);
  }

  selectedBlock() {
    return HOTBAR[this.selected];
  }

  setFPS(fps) {
    this.fpsEl.textContent = fps + ' fps';
  }
}
