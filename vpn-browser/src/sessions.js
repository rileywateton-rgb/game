'use strict';

const crypto = require('crypto');
const { CookieJar } = require('./cookies');

const SESSION_COOKIE = 'vpnb_sid';
const IDLE_TIMEOUT_MS = 6 * 60 * 60 * 1000;

/**
 * Browsing sessions live only in this process's memory. Closing the app, or
 * pressing "Wipe session", destroys every cookie and every trace of where you
 * went — there is no history file to forget to delete.
 */
class SessionStore {
  constructor({ idleTimeoutMs = IDLE_TIMEOUT_MS } = {}) {
    this.sessions = new Map();
    this.idleTimeoutMs = idleTimeoutMs;
    this.sweeper = setInterval(() => this.sweep(), 10 * 60 * 1000);
    if (this.sweeper.unref) this.sweeper.unref();
  }

  create() {
    const id = crypto.randomBytes(24).toString('base64url');
    const session = {
      id,
      createdAt: Date.now(),
      lastSeen: Date.now(),
      jar: new CookieJar(),
      // Kept in memory purely so the address bar and back button work.
      visited: [],
      stats: { requests: 0, blocked: 0, bytes: 0 },
    };
    this.sessions.set(id, session);
    return session;
  }

  get(id) {
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    session.lastSeen = Date.now();
    return session;
  }

  /** Get the session named by the request's cookie, creating one if needed. */
  resolve(req) {
    const raw = req.headers.cookie || '';
    let id = null;
    for (const part of raw.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === SESSION_COOKIE) {
        id = rest.join('=');
        break;
      }
    }
    const existing = this.get(id);
    if (existing) return { session: existing, isNew: false };
    return { session: this.create(), isNew: true };
  }

  note(session, url) {
    if (!session) return;
    session.stats.requests += 1;
    if (!url) return;
    if (session.visited[session.visited.length - 1] !== url) {
      session.visited.push(url);
      if (session.visited.length > 200) session.visited.shift();
    }
  }

  wipe(id) {
    const session = this.sessions.get(id);
    if (!session) return { cookies: 0, visited: 0 };
    const cookies = session.jar.clear();
    const visited = session.visited.length;
    session.visited.length = 0;
    session.stats = { requests: 0, blocked: 0, bytes: 0 };
    return { cookies, visited };
  }

  destroy(id) {
    this.wipe(id);
    return this.sessions.delete(id);
  }

  sweep() {
    const cutoff = Date.now() - this.idleTimeoutMs;
    for (const [id, session] of this.sessions) {
      if (session.lastSeen < cutoff) {
        session.jar.clear();
        this.sessions.delete(id);
      }
    }
  }

  close() {
    clearInterval(this.sweeper);
    for (const session of this.sessions.values()) session.jar.clear();
    this.sessions.clear();
  }

  get size() {
    return this.sessions.size;
  }
}

module.exports = { SessionStore, SESSION_COOKIE };
