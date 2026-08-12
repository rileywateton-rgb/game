'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { SESSION_COOKIE } = require('./sessions');
const { encodeTarget, PROXY_PREFIX } = require('./urlcodec');
const { save: saveConfig, parseUpstream } = require('./config');
const { renderErrorPage } = require('./pages');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** Turn whatever the user typed in the address bar into a URL. */
function interpretQuery(input, searchEngine) {
  const value = String(input || '').trim();
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).href;
    } catch {
      /* fall through to search */
    }
  }

  // about: pages are handled by the shell, not the network.
  if (/^about:/i.test(value)) return value;

  const looksLikeHost =
    /^[a-z0-9][a-z0-9._-]*\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(value) ||
    /^localhost(:\d+)?(\/.*)?$/i.test(value) ||
    /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(value);

  if (looksLikeHost && !/\s/.test(value)) {
    try {
      return new URL(`https://${value}`).href;
    } catch {
      /* fall through */
    }
  }

  return `${searchEngine}${encodeURIComponent(value)}`;
}

function readJsonBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

class UiServer {
  constructor({ config, tunnel, blocklist, logger, sessions, browser, forwardProxy }) {
    this.config = config;
    this.tunnel = tunnel;
    this.blocklist = blocklist;
    this.logger = logger;
    this.sessions = sessions;
    this.browser = browser;
    this.forwardProxy = forwardProxy;
    this.assetCache = new Map();
    this.boundAddress = null;
    this.server = http.createServer((req, res) => {
      this._handle(req, res).catch((err) => {
        this.logger.error(`unhandled request error: ${err.stack || err.message}`);
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
        }
        res.end(
          renderErrorPage({
            title: 'Internal error',
            message: 'The browser hit an unexpected error handling that request.',
            detail: err.message,
          })
        );
      });
    });
  }

  /**
   * Persist settings and tunnel endpoints. Only configuration is ever written
   * — never cookies, never history, never a single visited URL.
   */
  _persist() {
    try {
      saveConfig(this.config);
    } catch (err) {
      this.logger.warn(`Could not save configuration: ${err.message}`);
    }
  }

  _json(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
    });
    res.end(body);
  }

  _asset(res, name) {
    const safe = path.basename(name);
    const file = path.join(PUBLIC_DIR, safe);
    if (!file.startsWith(PUBLIC_DIR)) {
      res.writeHead(403).end();
      return;
    }
    let data = this.assetCache.get(safe);
    if (!data) {
      try {
        data = fs.readFileSync(file);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        return;
      }
      if (process.env.VPN_BROWSER_DEV !== '1') this.assetCache.set(safe, data);
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(safe)] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-store',
    });
    res.end(data);
  }

  async _handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const { session, isNew } = this.sessions.resolve(req);
    if (isNew) {
      res.setHeader(
        'set-cookie',
        `${SESSION_COOKIE}=${session.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      );
    }

    // A malformed percent-escape must not take the browser down with it.
    let pathname = url.pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      pathname = url.pathname;
    }

    if (pathname === '/' || pathname === '/index.html') {
      this._asset(res, 'index.html');
      return;
    }
    if (pathname.startsWith('/__vpn/')) {
      this._asset(res, pathname.slice('/__vpn/'.length));
      return;
    }
    if (pathname === '/favicon.ico') {
      this._asset(res, 'icon.svg');
      return;
    }
    if (pathname.startsWith('/api/')) {
      await this._api(req, res, url, session);
      return;
    }
    if (pathname.startsWith(PROXY_PREFIX)) {
      await this.browser.handle(req, res, { session, pathname, search: url.search });
      return;
    }

    // Anything else is very likely an un-rewritten relative URL from a proxied
    // page; the engine recovers the origin from the Referer header.
    if (req.headers.referer) {
      await this.browser.handle(req, res, { session, pathname, search: url.search });
      return;
    }

    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      renderErrorPage({
        title: 'Not found',
        message: 'Nothing is served at this address inside the browser.',
        detail: pathname,
      })
    );
  }

  state(session) {
    return {
      tunnel: this.tunnel.status(),
      settings: {
        privacy: this.config.privacy,
        killSwitch: this.tunnel.killSwitch,
        blockTrackers: this.blocklist.enabled,
        dohEnabled: this.tunnel.resolver.enabled,
      },
      locations: this.tunnel.locations(),
      blocklist: {
        enabled: this.blocklist.enabled,
        size: this.blocklist.size,
        blocked: this.blocklist.totalBlocked,
        top: this.blocklist.top(6),
      },
      session: {
        id: session.id.slice(0, 8),
        cookies: session.jar.count(),
        domains: session.jar.domains().length,
        requests: session.stats.requests,
        blocked: session.stats.blocked,
        startedAt: session.createdAt,
      },
      proxy: {
        enabled: this.config.proxy.enabled,
        host: this.config.proxy.host,
        port: this.forwardProxy && this.forwardProxy.boundAddress
          ? this.forwardProxy.boundAddress.port
          : this.config.proxy.port,
        auth: !!this.config.proxy.username,
        stats: this.forwardProxy ? this.forwardProxy.stats : null,
      },
      ui: {
        host: this.config.ui.host,
        port: this.boundAddress ? this.boundAddress.port : this.config.ui.port,
      },
    };
  }

  async _api(req, res, url, session) {
    const route = url.pathname.replace(/^\/api\//, '');
    const method = req.method.toUpperCase();

    try {
      if (route === 'state' && method === 'GET') {
        this._json(res, 200, this.state(session));
        return;
      }

      if (route === 'events' && method === 'GET') {
        const since = Number(url.searchParams.get('since') || 0);
        this._json(res, 200, { events: this.logger.recent(since, 60) });
        return;
      }

      if (route === 'resolve' && method === 'GET') {
        const target = interpretQuery(url.searchParams.get('q'), this.config.privacy.searchEngine);
        if (!target) {
          this._json(res, 400, { error: 'Nothing to resolve' });
          return;
        }
        this._json(res, 200, {
          url: target,
          path: /^https?:/i.test(target) ? encodeTarget(target) : null,
        });
        return;
      }

      if (route === 'connect' && method === 'POST') {
        const body = await readJsonBody(req);
        const status = await this.tunnel.connect(body.locationId || this.tunnel.locationId);
        this._persist();
        this._json(res, 200, { ok: true, tunnel: status });
        return;
      }

      if (route === 'disconnect' && method === 'POST') {
        this._json(res, 200, { ok: true, tunnel: this.tunnel.disconnect() });
        return;
      }

      if (route === 'leaktest' && method === 'POST') {
        this._json(res, 200, await this.tunnel.leakTest());
        return;
      }

      if (route === 'wipe' && method === 'POST') {
        const wiped = this.sessions.wipe(session.id);
        this.blocklist.reset();
        this.tunnel.resolver.clear();
        this.logger.event('privacy', `Session wiped: ${wiped.cookies} cookies discarded`);
        this._json(res, 200, { ok: true, ...wiped });
        return;
      }

      if (route === 'settings' && method === 'POST') {
        const body = await readJsonBody(req);
        if (body.privacy) Object.assign(this.config.privacy, body.privacy);
        if (typeof body.killSwitch === 'boolean') this.tunnel.killSwitch = body.killSwitch;
        if (typeof body.blockTrackers === 'boolean') {
          this.blocklist.enabled = body.blockTrackers;
          this.config.privacy.blockTrackers = body.blockTrackers;
        }
        if (typeof body.dohEnabled === 'boolean') {
          this.tunnel.resolver.enabled = body.dohEnabled;
          this.config.dns.dohEnabled = body.dohEnabled;
        }
        this._persist();
        this.logger.event('settings', 'Settings updated');
        this._json(res, 200, { ok: true, state: this.state(session) });
        return;
      }

      if (route === 'locations' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body.id || !body.url) {
          this._json(res, 400, { error: 'A location needs an id and a url' });
          return;
        }
        try {
          parseUpstream(body.url);
        } catch (err) {
          this._json(res, 400, { error: err.message });
          return;
        }
        this.tunnel.addLocation({
          id: String(body.id).toLowerCase().replace(/[^a-z0-9_-]/g, '-'),
          name: body.name || body.id,
          country: body.country || 'Custom',
          flag: body.flag || '📍',
          url: body.url,
          note: body.note || null,
        });
        this._persist();
        this._json(res, 200, { ok: true, locations: this.tunnel.locations() });
        return;
      }

      if (route.startsWith('locations/') && method === 'DELETE') {
        const id = route.slice('locations/'.length);
        const remaining = this.tunnel.removeLocation(id);
        this._persist();
        this._json(res, 200, { ok: true, locations: remaining });
        return;
      }

      if (route === 'save' && method === 'POST') {
        const file = saveConfig(this.config);
        this.logger.event('settings', `Configuration saved to ${file}`);
        this._json(res, 200, { ok: true, file });
        return;
      }

      this._json(res, 404, { error: `Unknown endpoint: ${route}` });
    } catch (err) {
      this.logger.debug(`api ${route} failed: ${err.message}`);
      this._json(res, err.code === 'ENOLOCATION' ? 404 : 500, { error: err.message });
    }
  }

  listen() {
    const { host, port } = this.config.ui;
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.removeListener('error', reject);
        // Remember what was actually bound rather than mutating the config:
        // a one-off --port must not be written back as a permanent setting.
        this.boundAddress = this.server.address();
        resolve(this.boundAddress);
      });
    });
  }

  close() {
    return new Promise((resolve) => this.server.close(resolve));
  }
}

module.exports = { UiServer, interpretQuery, readJsonBody };
