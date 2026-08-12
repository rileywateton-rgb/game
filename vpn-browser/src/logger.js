'use strict';

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

/**
 * Deliberately memory-only. A private browser that writes a browsing history
 * to disk is not private, so the activity feed lives in a bounded ring buffer
 * and dies with the process.
 */
class Logger {
  constructor({ level = 'info', memoryEvents = 200 } = {}) {
    this.level = LEVELS[level] === undefined ? LEVELS.info : LEVELS[level];
    this.capacity = memoryEvents;
    this.events = [];
    this.seq = 0;
  }

  _push(kind, message, meta) {
    if (this.capacity <= 0) return;
    this.events.push({
      id: ++this.seq,
      at: Date.now(),
      kind,
      message,
      meta: meta || null,
    });
    if (this.events.length > this.capacity) {
      this.events.splice(0, this.events.length - this.capacity);
    }
  }

  _write(levelName, prefix, message) {
    if (this.level < LEVELS[levelName]) return;
    const stream = levelName === 'error' || levelName === 'warn' ? process.stderr : process.stdout;
    stream.write(`${prefix} ${message}\n`);
  }

  error(message, meta) {
    this._push('error', message, meta);
    this._write('error', '\x1b[31m[error]\x1b[0m', message);
  }

  warn(message, meta) {
    this._push('warn', message, meta);
    this._write('warn', '\x1b[33m[warn ]\x1b[0m', message);
  }

  info(message, meta) {
    this._push('info', message, meta);
    this._write('info', '\x1b[36m[info ]\x1b[0m', message);
  }

  debug(message, meta) {
    this._push('debug', message, meta);
    this._write('debug', '\x1b[90m[debug]\x1b[0m', message);
  }

  /** Activity feed entries (blocked trackers, tunnel events) for the UI. */
  event(kind, message, meta) {
    this._push(kind, message, meta);
    if (kind === 'blocked') this._write('debug', '\x1b[90m[block]\x1b[0m', message);
  }

  recent(sinceId = 0, limit = 100) {
    const out = [];
    for (let i = this.events.length - 1; i >= 0 && out.length < limit; i -= 1) {
      if (this.events[i].id <= sinceId) break;
      out.push(this.events[i]);
    }
    return out.reverse();
  }

  clear() {
    this.events.length = 0;
  }
}

module.exports = { Logger, LEVELS };
