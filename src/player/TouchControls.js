const PITCH_LIMIT = Math.PI / 2 - 0.02;

// On-screen joystick (move) + drag-to-look + action buttons. iOS-friendly.
export class TouchControls {
  constructor(input, callbacks = {}) {
    this.input = input;
    this.cb = callbacks;

    this.joyEl = document.getElementById('joystick');
    this.stickEl = document.getElementById('stick');
    this.joyId = null;
    this.joyCenter = { x: 0, y: 0 };

    this.lookId = null;
    this.lookLast = { x: 0, y: 0 };

    this._bindJoystick();
    this._bindLook();
    this._bindButtons();
  }

  _bindJoystick() {
    const radius = 55;
    const start = (t) => {
      const r = this.joyEl.getBoundingClientRect();
      this.joyCenter = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      this.joyId = t.identifier;
      move(t);
    };
    const move = (t) => {
      let dx = t.clientX - this.joyCenter.x;
      let dy = t.clientY - this.joyCenter.y;
      const d = Math.hypot(dx, dy);
      if (d > radius) { dx = (dx / d) * radius; dy = (dy / d) * radius; }
      this.stickEl.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input.right = dx / radius;
      this.input.forward = -dy / radius;
    };
    const end = () => {
      this.joyId = null;
      this.stickEl.style.transform = 'translate(0,0)';
      this.input.forward = 0;
      this.input.right = 0;
    };

    this.joyEl.addEventListener('touchstart', (e) => {
      e.preventDefault();
      start(e.changedTouches[0]);
    }, { passive: false });
    this.joyEl.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === this.joyId) move(t);
    }, { passive: false });
    this.joyEl.addEventListener('touchend', (e) => {
      for (const t of e.changedTouches) if (t.identifier === this.joyId) end();
    });
    this.joyEl.addEventListener('touchcancel', end);
  }

  _bindLook() {
    const canvas = document.getElementById('app');
    canvas.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (this.lookId === null) {
          this.lookId = t.identifier;
          this.lookLast = { x: t.clientX, y: t.clientY };
        }
      }
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === this.lookId) {
          const dx = t.clientX - this.lookLast.x;
          const dy = t.clientY - this.lookLast.y;
          this.lookLast = { x: t.clientX, y: t.clientY };
          this.input.yaw -= dx * 0.005;
          this.input.pitch -= dy * 0.005;
          this.input.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.input.pitch));
        }
      }
    }, { passive: false });
    const clear = (e) => {
      for (const t of e.changedTouches) if (t.identifier === this.lookId) this.lookId = null;
    };
    canvas.addEventListener('touchend', clear);
    canvas.addEventListener('touchcancel', clear);
  }

  _holdButton(id, onDown, onUp) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('touchstart', (e) => { e.preventDefault(); onDown(); }, { passive: false });
    el.addEventListener('touchend', (e) => { e.preventDefault(); onUp && onUp(); }, { passive: false });
    el.addEventListener('touchcancel', () => onUp && onUp());
  }

  _bindButtons() {
    this._holdButton('btnJump',
      () => { this.input.jump = true; this.input.up = 1; },
      () => { this.input.jump = false; this.input.up = 0; });
    this._holdButton('btnBreak', () => { this.input.break = true; });
    this._holdButton('btnPlace', () => { this.input.place = true; });
    this._holdButton('btnFly', () => { this.cb.onFlyToggle && this.cb.onFlyToggle(); });
  }

  update() {}
}
