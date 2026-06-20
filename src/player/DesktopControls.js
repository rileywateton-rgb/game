import * as THREE from 'three';

const PITCH_LIMIT = Math.PI / 2 - 0.02;

export class DesktopControls {
  constructor(canvas, input, callbacks = {}) {
    this.canvas = canvas;
    this.input = input;
    this.cb = callbacks;
    this.locked = false;
    this.keys = new Set();
    this._lastShift = 0;

    canvas.addEventListener('click', () => {
      if (!this.locked) canvas.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
    });
    document.addEventListener('mousemove', (e) => this._onMouse(e));
    document.addEventListener('keydown', (e) => this._onKey(e, true));
    document.addEventListener('keyup', (e) => this._onKey(e, false));
    canvas.addEventListener('mousedown', (e) => this._onMouseBtn(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _onMouse(e) {
    if (!this.locked) return;
    this.input.yaw -= e.movementX * 0.0022;
    this.input.pitch -= e.movementY * 0.0022;
    this.input.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.input.pitch));
  }

  _onMouseBtn(e) {
    if (!this.locked) return;
    if (e.button === 0) this.input.break = true;
    else if (e.button === 2) this.input.place = true;
  }

  _onKey(e, down) {
    const k = e.code;
    if (down) this.keys.add(k);
    else this.keys.delete(k);

    if (down && k === 'KeyF') this.cb.onFlyToggle && this.cb.onFlyToggle();
    if (down && k === 'ShiftLeft') {
      const now = performance.now();
      if (now - this._lastShift < 300) this.cb.onFlyToggle && this.cb.onFlyToggle();
      this._lastShift = now;
    }
    if (down && k.startsWith('Digit')) {
      const n = parseInt(k.slice(5), 10);
      if (n >= 1 && n <= 9) this.cb.onSelect && this.cb.onSelect(n - 1);
    }
    this._updateMove();
  }

  _updateMove() {
    const k = this.keys;
    this.input.forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    this.input.right = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    this.input.jump = k.has('Space');
    this.input.up = (k.has('Space') ? 1 : 0) - (k.has('ShiftLeft') ? 1 : 0);
  }

  update() {
    this._updateMove();
  }
}
