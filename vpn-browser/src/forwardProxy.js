'use strict';

const http = require('http');
const net = require('net');
const httpClient = require('./httpClient');

/**
 * A standards-compliant HTTP forward proxy.
 *
 * This is the "system-wide VPN" half of the app: point your OS network
 * settings, curl, or another browser at it and every request is carried
 * through the same tunnel, with the same kill switch and the same blocklist
 * as the built-in browser. CONNECT is supported, so HTTPS stays end-to-end
 * encrypted — this proxy never sees inside it.
 */
class ForwardProxy {
  constructor({ config, tunnel, blocklist, logger }) {
    this.config = config;
    this.tunnel = tunnel;
    this.blocklist = blocklist;
    this.logger = logger;
    this.server = http.createServer();
    this.boundAddress = null;
    this.stats = { requests: 0, connects: 0, blocked: 0, errors: 0, activeTunnels: 0 };

    this.server.on('request', (req, res) => this._onRequest(req, res));
    this.server.on('connect', (req, socket, head) => this._onConnect(req, socket, head));
    this.server.on('clientError', (err, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
  }

  _authOk(req) {
    const { username, password } = this.config.proxy;
    if (!username) return true;
    const header = req.headers['proxy-authorization'] || '';
    const [scheme, token] = header.split(' ');
    if (!/^basic$/i.test(scheme || '') || !token) return false;
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    return decoded.slice(0, sep) === username && decoded.slice(sep + 1) === (password || '');
  }

  static _parseAuthority(authority, defaultPort) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(authority);
    if (match) return { host: match[1], port: Number(match[2] || defaultPort) };
    const index = authority.lastIndexOf(':');
    if (index === -1) return { host: authority, port: defaultPort };
    const port = Number(authority.slice(index + 1));
    if (!Number.isFinite(port)) return { host: authority, port: defaultPort };
    return { host: authority.slice(0, index), port };
  }

  _denyRequest(res, status, message) {
    if (res.headersSent) {
      res.end();
      return;
    }
    const body = JSON.stringify({ error: message }, null, 2);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      ...(status === 407 ? { 'proxy-authenticate': 'Basic realm="vpn-browser"' } : {}),
    });
    res.end(body);
  }

  async _onRequest(req, res) {
    this.stats.requests += 1;

    if (!this._authOk(req)) {
      this.stats.blocked += 1;
      this._denyRequest(res, 407, 'Proxy authentication required');
      return;
    }

    // Absolute-form request-target is what a proxy receives (RFC 7230 §5.3.2).
    let target;
    try {
      target = new URL(/^https?:\/\//i.test(req.url) ? req.url : `http://${req.headers.host}${req.url}`);
    } catch {
      this._denyRequest(res, 400, 'Malformed request target');
      return;
    }

    // Small built-in status endpoint so users can sanity-check the proxy.
    if (target.hostname === 'vpn.local' || target.hostname === 'proxy.vpn') {
      const body = JSON.stringify(this.tunnel.status(), null, 2);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }

    const blocked = this.blocklist.check(target.href);
    if (blocked) {
      this.stats.blocked += 1;
      this.tunnel.stats.blocked += 1;
      this.logger.event('blocked', `Blocked ${target.hostname} (${blocked.reason})`, {
        host: target.hostname,
        rule: blocked.rule,
      });
      this._denyRequest(res, 403, `Blocked by vpn-browser: ${blocked.reason} (${blocked.rule})`);
      return;
    }

    const headers = httpClient.stripHopByHop(req.headers);
    delete headers['proxy-authorization'];
    if (this.config.privacy.stripReferrer) delete headers.referer;
    if (this.config.privacy.doNotTrack) headers.dnt = '1';
    if (this.config.privacy.userAgent) headers['user-agent'] = this.config.privacy.userAgent;

    try {
      const upstreamRes = await httpClient.send(target.href, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? null : req,
        dial: (dialTarget) => this.tunnel.dial(dialTarget),
        timeoutMs: 60000,
      });
      const outHeaders = httpClient.stripHopByHop(upstreamRes.headers);
      res.writeHead(upstreamRes.statusCode, outHeaders);
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => res.destroy());
    } catch (err) {
      this.stats.errors += 1;
      const killed = err.code === 'EKILLSWITCH';
      if (!killed) this.logger.debug(`proxy request failed: ${err.message}`);
      this._denyRequest(res, killed ? 403 : 502, err.message);
    }
  }

  async _onConnect(req, clientSocket, head) {
    this.stats.connects += 1;
    const { host, port } = ForwardProxy._parseAuthority(req.url || '', 443);

    const reject = (status, message) => {
      this.stats.blocked += 1;
      if (clientSocket.writable) {
        clientSocket.write(
          `HTTP/1.1 ${status}\r\ncontent-length: 0\r\n` +
            (status.startsWith('407') ? 'proxy-authenticate: Basic realm="vpn-browser"\r\n' : '') +
            `x-vpn-browser: ${message}\r\n\r\n`
        );
      }
      clientSocket.destroy();
    };

    if (!this._authOk(req)) {
      reject('407 Proxy Authentication Required', 'auth required');
      return;
    }

    const blocked = this.blocklist.check(host, { isHost: true });
    if (blocked) {
      this.tunnel.stats.blocked += 1;
      this.logger.event('blocked', `Blocked ${host} (${blocked.reason})`, {
        host,
        rule: blocked.rule,
      });
      reject('403 Forbidden', `blocked: ${blocked.rule}`);
      return;
    }

    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      reject('400 Bad Request', 'bad port');
      return;
    }

    let upstreamSocket;
    try {
      upstreamSocket = await this.tunnel.dial({ host, port });
    } catch (err) {
      this.stats.errors += 1;
      reject(err.code === 'EKILLSWITCH' ? '403 Forbidden' : '502 Bad Gateway', err.message);
      return;
    }

    if (clientSocket.destroyed) {
      upstreamSocket.destroy();
      return;
    }

    this.stats.activeTunnels += 1;
    clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: vpn-browser\r\n\r\n');
    clientSocket.setNoDelay(true);
    upstreamSocket.setNoDelay(true);
    if (head && head.length) upstreamSocket.write(head);

    const done = () => {
      if (upstreamSocket.__closed) return;
      upstreamSocket.__closed = true;
      this.stats.activeTunnels -= 1;
      upstreamSocket.destroy();
      clientSocket.destroy();
    };
    upstreamSocket.on('error', done);
    clientSocket.on('error', done);
    upstreamSocket.on('close', done);
    clientSocket.on('close', done);

    upstreamSocket.pipe(clientSocket);
    clientSocket.pipe(upstreamSocket);
  }

  listen() {
    const { host, port } = this.config.proxy;
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.removeListener('error', reject);
        this.boundAddress = this.server.address();
        resolve(this.boundAddress);
      });
    });
  }

  close() {
    return new Promise((resolve) => this.server.close(resolve));
  }
}

module.exports = { ForwardProxy };
