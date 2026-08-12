'use strict';

const { EventEmitter } = require('events');
const { parseUpstream } = require('./config');
const { DohResolver } = require('./doh');
const { dial } = require('./dial');
const httpClient = require('./httpClient');

const STATES = ['disconnected', 'connecting', 'connected', 'error'];

class TunnelError extends Error {
  constructor(message, code = 'ETUNNEL') {
    super(message);
    this.name = 'TunnelError';
    this.code = code;
  }
}

/**
 * Owns every outbound socket the app creates.
 *
 * The kill switch is not a UI toggle that hopes for the best: `dial()` is the
 * only way out of this process, and it refuses to open a socket unless the
 * selected tunnel has been verified. There is no code path that silently
 * falls back to a direct connection when the tunnel drops.
 */
class Tunnel extends EventEmitter {
  constructor(config, logger) {
    super();
    this.config = config;
    this.logger = logger;
    this.resolver = new DohResolver(config.dns, logger);

    this.state = 'disconnected';
    this.locationId = config.tunnel.location || 'direct';
    this.upstream = { kind: 'direct' };
    this.exitIp = null;
    this.exitInfo = null;
    this.baselineIp = null;
    this.lastError = null;
    this.connectedAt = null;
    this.healthTimer = null;
    this.connectPromise = null;

    this.stats = {
      requests: 0,
      blocked: 0,
      bytesUp: 0,
      bytesDown: 0,
      failures: 0,
      sockets: 0,
    };
  }

  get killSwitch() {
    return this.config.tunnel.killSwitch !== false;
  }

  set killSwitch(value) {
    this.config.tunnel.killSwitch = !!value;
    this.emit('update', this.status());
  }

  locations() {
    return this.config.tunnel.locations;
  }

  location(id = this.locationId) {
    return this.locations().find((l) => l.id === id) || null;
  }

  _setState(state, error = null) {
    if (!STATES.includes(state)) throw new Error(`Unknown tunnel state ${state}`);
    const changed = this.state !== state;
    this.state = state;
    this.lastError = error ? error.message || String(error) : state === 'connected' ? null : this.lastError;
    if (changed) {
      this.logger.event('tunnel', `Tunnel ${state}${error ? `: ${this.lastError}` : ''}`, {
        location: this.locationId,
      });
    }
    this.emit('update', this.status());
  }

  status() {
    const location = this.location();
    return {
      state: this.state,
      locationId: this.locationId,
      location: location
        ? { id: location.id, name: location.name, country: location.country, flag: location.flag, note: location.note }
        : null,
      upstreamKind: this.upstream.kind,
      upstreamHost: this.upstream.kind === 'direct' ? null : `${this.upstream.host}:${this.upstream.port}`,
      // "Connected" and "your IP is hidden" are different claims: a direct
      // location verifies fine but masks nothing, and saying otherwise would
      // be the one lie a privacy tool must never tell.
      masking: this.upstream.kind !== 'direct',
      exitIp: this.exitIp,
      exitInfo: this.exitInfo,
      baselineIp: this.baselineIp,
      killSwitch: this.killSwitch,
      connectedAt: this.connectedAt,
      uptimeMs: this.connectedAt ? Date.now() - this.connectedAt : 0,
      lastError: this.lastError,
      stats: { ...this.stats, dns: { ...this.resolver.stats } },
      dohEnabled: this.resolver.enabled,
    };
  }

  /** Raw dial that ignores the kill switch. Only the verifier may use it. */
  _rawDial(target, upstream) {
    return dial({
      host: target.host,
      port: target.port,
      upstream,
      resolver: upstream.kind === 'direct' ? this.resolver : null,
      timeoutMs: this.config.tunnel.connectTimeoutMs,
    }).then((socket) => {
      this.stats.sockets += 1;
      socket.once('close', () => {
        this.stats.bytesUp += socket.bytesWritten || 0;
        this.stats.bytesDown += socket.bytesRead || 0;
      });
      return socket;
    });
  }

  /**
   * The single exit from this process. Throws when the tunnel is not up and
   * the kill switch is armed, so a dropped tunnel fails closed.
   */
  dial({ host, port }) {
    if (this.killSwitch && this.state !== 'connected') {
      this.stats.blocked += 1;
      throw new TunnelError(
        `Kill switch active: tunnel is ${this.state}, refusing to send traffic to ${host}`,
        'EKILLSWITCH'
      );
    }
    this.stats.requests += 1;
    return this._rawDial({ host, port }, this.upstream).catch((err) => {
      this.stats.failures += 1;
      throw err;
    });
  }

  /** Fetch a URL through a specific upstream, bypassing the kill switch. */
  async _probe(upstream, timeoutMs) {
    const urls = this.config.tunnel.ipCheckUrls;
    let lastError = null;
    for (const url of urls) {
      try {
        const res = await httpClient.fetch(url, {
          dial: (target) => this._rawDial(target, upstream),
          timeoutMs,
          headers: {
            'user-agent': 'vpn-browser/1.0 (tunnel-check)',
            accept: 'application/json, text/plain;q=0.8, */*;q=0.5',
          },
          maxBytes: 64 * 1024,
        });
        if (res.status !== 200) {
          lastError = new Error(`${url} replied ${res.status}`);
          continue;
        }
        const text = res.body.toString('utf8').trim();
        let ip = null;
        let info = null;
        try {
          const json = JSON.parse(text);
          ip = json.ip || json.query || json.address || null;
          info = {
            country: json.country_name || json.country || null,
            city: json.city || null,
            org: json.org || json.asn_org || json.hostname || null,
          };
        } catch {
          if (/^[0-9a-f.:]+$/i.test(text)) ip = text;
        }
        if (ip) return { ip, info, via: url };
        lastError = new Error(`${url} returned no usable IP`);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('No IP check endpoint responded');
  }

  async connect(locationId = this.locationId) {
    if (this.connectPromise) {
      await this.connectPromise.catch(() => {});
    }
    this.connectPromise = this._connect(locationId).finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  async _connect(locationId) {
    const location = this.location(locationId);
    if (!location) throw new TunnelError(`Unknown location: ${locationId}`, 'ENOLOCATION');

    this._stopHealthChecks();
    this.locationId = location.id;
    this.config.tunnel.location = location.id;
    this.exitIp = null;
    this.exitInfo = null;
    this.connectedAt = null;
    this._setState('connecting');

    let upstream;
    try {
      upstream = parseUpstream(location.url);
    } catch (err) {
      this._setState('error', err);
      throw err;
    }

    try {
      const timeoutMs = this.config.tunnel.connectTimeoutMs;
      const probe = await this._probe(upstream, timeoutMs);
      this.upstream = upstream;
      this.exitIp = probe.ip;
      this.exitInfo = probe.info;
      this.connectedAt = Date.now();
      this._setState('connected');
      this.logger.event(
        'tunnel',
        `Connected via ${location.name} — traffic exits from ${probe.ip}`,
        { location: location.id, exitIp: probe.ip }
      );
      this._startHealthChecks();
      return this.status();
    } catch (err) {
      // Leave `this.upstream` pointing at the failed endpoint: with the kill
      // switch armed nothing can dial anyway, and it must not revert to direct.
      this.upstream = upstream;
      this._setState('error', err);
      const wrapped = new TunnelError(
        `Could not establish the tunnel via ${location.name}: ${err.message}`,
        'ECONNECT'
      );
      throw wrapped;
    }
  }

  disconnect() {
    this._stopHealthChecks();
    this.connectedAt = null;
    this.exitIp = null;
    this.exitInfo = null;
    this._setState('disconnected');
    return this.status();
  }

  _startHealthChecks() {
    const interval = this.config.tunnel.healthCheckMs;
    if (!interval || interval < 5000) return;
    this.healthTimer = setInterval(() => {
      this._probe(this.upstream, Math.min(this.config.tunnel.connectTimeoutMs, 10000))
        .then((probe) => {
          if (this.state !== 'connected') return;
          if (probe.ip !== this.exitIp) {
            this.logger.event('tunnel', `Exit IP changed to ${probe.ip}`, { exitIp: probe.ip });
            this.exitIp = probe.ip;
            this.exitInfo = probe.info;
            this.emit('update', this.status());
          }
        })
        .catch((err) => {
          if (this.state !== 'connected') return;
          this._setState('error', err);
          this.logger.event('tunnel', `Tunnel health check failed — traffic blocked: ${err.message}`);
        });
    }, interval);
    if (this.healthTimer.unref) this.healthTimer.unref();
  }

  _stopHealthChecks() {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  /** What the world sees without the tunnel — used by the leak test. */
  async measureBaseline() {
    try {
      const probe = await this._probe({ kind: 'direct' }, 10000);
      this.baselineIp = probe.ip;
      return probe;
    } catch (err) {
      this.baselineIp = null;
      throw err;
    }
  }

  async leakTest() {
    const result = {
      at: Date.now(),
      tunnel: this.status(),
      checks: [],
      verdict: 'unknown',
    };

    let tunnelIp = null;
    try {
      const probe = await this._probe(this.upstream, 12000);
      tunnelIp = probe.ip;
      this.exitIp = probe.ip;
      this.exitInfo = probe.info;
      result.checks.push({
        name: 'Tunnel exit IP',
        ok: true,
        detail: `${probe.ip}${probe.info && probe.info.country ? ` (${probe.info.country})` : ''}`,
      });
    } catch (err) {
      result.checks.push({ name: 'Tunnel exit IP', ok: false, detail: err.message });
    }

    let realIp = null;
    try {
      const probe = await this.measureBaseline();
      realIp = probe.ip;
      result.checks.push({ name: 'Your real IP (no tunnel)', ok: true, detail: probe.ip });
    } catch (err) {
      result.checks.push({
        name: 'Your real IP (no tunnel)',
        ok: false,
        detail: `Not reachable directly (${err.message}) — everything must use the tunnel.`,
      });
    }

    const isDirect = this.upstream.kind === 'direct';
    if (tunnelIp && realIp) {
      const masked = tunnelIp !== realIp;
      result.checks.push({
        name: 'IP is masked',
        ok: masked,
        detail: masked
          ? `Sites see ${tunnelIp} instead of ${realIp}.`
          : isDirect
            ? 'No tunnel selected, so sites see your real IP. Pick a location to mask it.'
            : 'The tunnel exit matches your real IP — the upstream is not masking you.',
      });
    }

    result.checks.push({
      name: 'DNS-over-HTTPS',
      ok: this.resolver.enabled && this.resolver.stats.system === 0,
      detail: this.resolver.enabled
        ? this.resolver.stats.system === 0
          ? `Encrypted lookups only (${this.resolver.stats.doh} via DoH, ${this.resolver.stats.hits} cached).`
          : `${this.resolver.stats.system} lookups fell back to system DNS.`
        : 'Disabled in settings — lookups are visible to your network.',
    });

    result.checks.push({
      name: 'Kill switch',
      ok: this.killSwitch,
      detail: this.killSwitch
        ? 'Armed: traffic is refused whenever the tunnel is down.'
        : 'Off: traffic would fall back to your real connection if the tunnel drops.',
    });

    result.checks.push({
      name: 'WebRTC leak protection',
      ok: this.config.privacy.blockWebRTC !== false,
      detail:
        this.config.privacy.blockWebRTC !== false
          ? 'RTCPeerConnection is disabled inside pages, so STUN cannot reveal your IP.'
          : 'Off: a page could use WebRTC to discover your real address.',
    });

    const failed = result.checks.filter((c) => !c.ok);
    result.verdict = failed.length === 0 ? 'pass' : failed.length <= 1 ? 'warn' : 'fail';
    return result;
  }

  addLocation(location) {
    if (!location || !location.id) throw new Error('Location needs an id');
    parseUpstream(location.url);
    const existing = this.locations().findIndex((l) => l.id === location.id);
    if (existing >= 0) this.locations()[existing] = { ...this.locations()[existing], ...location };
    else this.locations().push(location);
    this.emit('update', this.status());
    return this.locations();
  }

  removeLocation(id) {
    const list = this.locations();
    const index = list.findIndex((l) => l.id === id);
    if (index >= 0) list.splice(index, 1);
    if (this.locationId === id) this.disconnect();
    this.emit('update', this.status());
    return list;
  }

  close() {
    this._stopHealthChecks();
    this.removeAllListeners();
  }
}

module.exports = { Tunnel, TunnelError, STATES };
