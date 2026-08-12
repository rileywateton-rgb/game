'use strict';

const { createApp } = require('../src/index');
const { encodeTarget } = require('../src/urlcodec');
const helpers = require('./helpers');

let origin;
let socks;
let httpProxy;
let app;
let uiPort;
let proxyPort;
let sessionCookie = '';

/** Request the browser UI / proxy endpoints as a browser would. */
function ui(path, options = {}) {
  const headers = Object.assign({}, options.headers);
  if (sessionCookie) headers.cookie = sessionCookie;
  return helpers.request(`http://127.0.0.1:${uiPort}${path}`, { ...options, headers });
}

async function boot() {
  origin = await helpers.startOrigin();
  socks = await helpers.startSocks5();
  httpProxy = await helpers.startHttpProxy();

  app = createApp({
    ui: { host: '127.0.0.1', port: 0 },
    proxy: { enabled: true, host: '127.0.0.1', port: 0 },
    logging: { level: 'silent', memoryEvents: 50 },
    dns: { dohEnabled: false },
    tunnel: {
      location: 'socks',
      killSwitch: true,
      healthCheckMs: 0,
      connectTimeoutMs: 8000,
      ipCheckUrls: [`${origin.origin}/ip`],
      locations: [
        { id: 'direct', name: 'Direct', country: 'Local', flag: '🏠', url: 'direct' },
        { id: 'socks', name: 'Test SOCKS5', country: 'Test', flag: '🧦', url: socks.url },
        { id: 'httpproxy', name: 'Test HTTP proxy', country: 'Test', flag: '🌐', url: httpProxy.url },
        { id: 'broken', name: 'Dead endpoint', country: 'Test', flag: '💀', url: 'socks5://127.0.0.1:1' },
      ],
    },
  });

  const addresses = await app.start({ autoConnect: false });
  uiPort = addresses.uiAddress.port;
  proxyPort = addresses.proxyAddress.port;

  const first = await helpers.request(`http://127.0.0.1:${uiPort}/`);
  const setCookie = (first.headers['set-cookie'] || [])[0];
  if (setCookie) sessionCookie = setCookie.split(';')[0];
}

async function teardown() {
  if (app) await app.stop();
  [origin, socks, httpProxy].forEach((s) => s && s.close());
}

describe('integration: tunnel', () => {
  it('boots the UI and the forward proxy', async () => {
    await boot();
    assert.ok(uiPort > 0, 'UI must be listening');
    assert.ok(proxyPort > 0, 'forward proxy must be listening');
  });

  it('refuses traffic before the tunnel is up (kill switch)', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/`));
    assert.equal(res.status, 403);
    assert.includes(res.body, 'kill switch');
    assert.equal(origin.hits.length, 0, 'nothing may reach the network while disconnected');
  });

  it('connects through a real SOCKS5 handshake', async () => {
    const status = await app.tunnel.connect('socks');
    assert.equal(status.state, 'connected');
    assert.equal(status.exitIp, '203.0.113.7');
    assert.ok(socks.connections.length >= 1, 'the SOCKS5 server must have seen the connection');
    assert.equal(socks.connections[0].port, origin.port);
  });

  it('reports an honest status object', () => {
    const status = app.tunnel.status();
    assert.equal(status.locationId, 'socks');
    assert.equal(status.upstreamKind, 'socks5');
    assert.equal(status.killSwitch, true);
    assert.ok(status.uptimeMs >= 0);
  });

  it('fails closed when the endpoint is unreachable', async () => {
    const before = app.tunnel.status().state;
    assert.equal(before, 'connected');
    const error = await assert.rejects(app.tunnel.connect('broken'));
    assert.includes(error.message, 'Could not establish the tunnel');
    assert.equal(app.tunnel.state, 'error');

    const res = await ui(encodeTarget(`${origin.origin}/`));
    assert.equal(res.status, 403, 'a dead tunnel must not fall back to a direct connection');
    await app.tunnel.connect('socks');
  });

  it('connects through an HTTP CONNECT upstream too', async () => {
    const status = await app.tunnel.connect('httpproxy');
    assert.equal(status.state, 'connected');
    assert.equal(status.upstreamKind, 'http');
    assert.ok(
      httpProxy.requests.length + httpProxy.connects.length > 0,
      'the HTTP proxy must have carried the request'
    );
    await app.tunnel.connect('socks');
  });

  it('runs a leak test with real checks', async () => {
    const result = await app.tunnel.leakTest();
    assert.ok(result.checks.length >= 4);
    const names = result.checks.map((c) => c.name);
    assert.ok(names.includes('Tunnel exit IP'));
    assert.ok(names.includes('Kill switch'));
    assert.ok(['pass', 'warn', 'fail'].includes(result.verdict));
  });
});

describe('integration: browsing', () => {
  it('serves the browser shell', async () => {
    const res = await ui('/');
    assert.equal(res.status, 200);
    assert.includes(res.body, 'VPN Private Browser');
    assert.includes(res.body, '/__vpn/app.js');
  });

  it('serves the injected runtime script', async () => {
    const res = await ui('/__vpn/inject.js');
    assert.equal(res.status, 200);
    assert.includes(res.body, 'RTCPeerConnection');
  });

  it('loads a page through the tunnel and rewrites its links', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/`));
    assert.equal(res.status, 200);
    assert.includes(res.body, encodeTarget(`${origin.origin}/app/theme.css`));
    assert.includes(res.body, encodeTarget(`${origin.origin}/about`));
    assert.includes(res.body, encodeTarget('https://elsewhere.test/page'));
    assert.excludes(res.body, '<base');
    assert.excludes(res.body, 'integrity=');
  });

  it('injects the runtime hooks with the real page address', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/`));
    assert.includes(res.body, 'window.__VPN__=');
    assert.includes(res.body, `"base":"${origin.origin}/"`);
    assert.includes(res.body, '<script src="/__vpn/inject.js">');
  });

  it('strips framing and CSP headers that would break or track the page', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/frame-protected`));
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-frame-options'], undefined);
    assert.includes(res.headers['content-security-policy'], "default-src 'self'");
    assert.includes(res.headers['content-security-policy'], "connect-src 'self'");
  });

  it('rewrites stylesheets fetched through the proxy', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/style.css`));
    assert.equal(res.status, 200);
    assert.includes(res.body, encodeTarget(`${origin.origin}/bg.png`));
    assert.includes(res.body, encodeTarget(`${origin.origin}/more.css`));
  });

  it('keeps site cookies in the server-side jar, not in the real browser', async () => {
    const set = await ui(encodeTarget(`${origin.origin}/set-cookie`));
    assert.equal(set.status, 200);
    const passedThrough = set.headers['set-cookie'] || [];
    assert.ok(
      !passedThrough.some((c) => c.includes('sid=abc123')),
      'site cookies must never reach the real browser'
    );

    const show = await ui(encodeTarget(`${origin.origin}/show-cookie`));
    assert.includes(show.body, 'sid=abc123');
    assert.includes(show.body, 'theme=dark');
  });

  it('passes redirects to the shell with a rewritten Location', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/redirect`));
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, encodeTarget(`${origin.origin}/target`));
  });

  it('forwards POST bodies', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/post`), {
      method: 'POST',
      body: 'hello=world',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(res.status, 200);
    assert.includes(res.body, 'posted:hello=world');
  });

  it('folds GET form queries into the target url', async () => {
    const res = await ui(`${encodeTarget(`${origin.origin}/show-cookie`)}?q=searchterm`);
    assert.equal(res.status, 200);
    const hit = origin.hits[origin.hits.length - 1];
    assert.includes(hit.url, 'q=searchterm');
  });

  it('recovers un-rewritten relative urls using the referer', async () => {
    const res = await ui('/stray-asset.png', {
      headers: { referer: `http://127.0.0.1:${uiPort}${encodeTarget(`${origin.origin}/`)}` },
    });
    assert.equal(res.status, 200);
    const hit = origin.hits[origin.hits.length - 1];
    assert.equal(hit.url, '/stray-asset.png');
  });

  it('replaces the user agent and strips client-hint fingerprints', async () => {
    const res = await ui(encodeTarget(`${origin.origin}/echo-ua`), {
      headers: { 'user-agent': 'RealBrowser/1.0 (my-machine)', 'sec-ch-ua-platform': '"Linux"' },
    });
    assert.includes(res.body, 'Chrome/');
    assert.excludes(res.body, 'my-machine');
    const hit = origin.hits[origin.hits.length - 1];
    assert.equal(hit.headers['sec-ch-ua-platform'], undefined);
    assert.equal(hit.headers['x-forwarded-for'], undefined);
  });

  it('blocks tracker domains before they touch the network', async () => {
    const before = origin.hits.length;
    const res = await ui(encodeTarget('https://www.google-analytics.com/analytics.js'));
    assert.equal(res.status, 403);
    assert.includes(res.body, 'was blocked');
    assert.equal(origin.hits.length, before);
  });

  it('rejects paths that are not decodable urls', async () => {
    const res = await ui('/p/%%%not-base64%%%');
    assert.equal(res.status, 400);
  });
});

describe('integration: system-wide proxy', () => {
  it('serves absolute-form requests through the tunnel', async () => {
    const socksBefore = socks.connections.length;
    const res = await helpers.request(`${origin.origin}/target`, {
      absolute: true,
      proxyHost: '127.0.0.1',
      proxyPort,
    });
    assert.equal(res.status, 200);
    assert.includes(res.body, 'arrived');
    assert.ok(socks.connections.length > socksBefore, 'the request must have gone through the tunnel');
  });

  it('establishes CONNECT tunnels', async () => {
    const { socket, status } = await helpers.connectThrough({
      proxyHost: '127.0.0.1',
      proxyPort,
      target: `127.0.0.1:${origin.port}`,
    });
    assert.equal(status, 200);

    const body = await new Promise((resolve, reject) => {
      let data = '';
      socket.on('data', (chunk) => {
        data += chunk;
        if (data.includes('arrived')) resolve(data);
      });
      socket.on('error', reject);
      socket.write(`GET /target HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
      setTimeout(() => reject(new Error('no response through the CONNECT tunnel')), 5000).unref();
    });
    assert.includes(body, 'arrived');
    socket.destroy();
  });

  it('blocks trackers at CONNECT time', async () => {
    const { status } = await helpers.connectThrough({
      proxyHost: '127.0.0.1',
      proxyPort,
      target: 'doubleclick.net:443',
    });
    assert.equal(status, 403);
  });

  it('refuses everything when the tunnel is down', async () => {
    app.tunnel.disconnect();
    const res = await helpers.request(`${origin.origin}/target`, {
      absolute: true,
      proxyHost: '127.0.0.1',
      proxyPort,
    });
    assert.equal(res.status, 403);
    assert.includes(res.body, 'Kill switch');

    const connect = await helpers.connectThrough({
      proxyHost: '127.0.0.1',
      proxyPort,
      target: `127.0.0.1:${origin.port}`,
    });
    assert.equal(connect.status, 403);
    connect.socket.destroy();
    await app.tunnel.connect('socks');
  });

  it('answers its own status endpoint', async () => {
    const res = await helpers.request('http://vpn.local/', {
      absolute: true,
      proxyHost: '127.0.0.1',
      proxyPort,
    });
    assert.equal(res.status, 200);
    const status = JSON.parse(res.body);
    assert.equal(status.state, 'connected');
  });
});

describe('integration: control API', () => {
  it('reports state', async () => {
    const res = await ui('/api/state');
    const state = JSON.parse(res.body);
    assert.equal(state.tunnel.state, 'connected');
    assert.ok(state.locations.length >= 4);
    assert.ok(state.blocklist.size > 100);
    assert.equal(state.proxy.port, proxyPort);
  });

  it('resolves address bar input', async () => {
    const res = await ui('/api/resolve?q=' + encodeURIComponent('example.com/x'));
    const data = JSON.parse(res.body);
    assert.equal(data.url, 'https://example.com/x');
    assert.equal(data.path, encodeTarget('https://example.com/x'));
  });

  it('adds and removes locations', async () => {
    const added = await ui('/api/locations', {
      method: 'POST',
      body: JSON.stringify({ id: 'extra', name: 'Extra', url: 'socks5://127.0.0.1:9999' }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(added.status, 200);
    assert.ok(JSON.parse(added.body).locations.some((l) => l.id === 'extra'));

    const removed = await ui('/api/locations/extra', { method: 'DELETE' });
    assert.ok(!JSON.parse(removed.body).locations.some((l) => l.id === 'extra'));
  });

  it('rejects a malformed location', async () => {
    const res = await ui('/api/locations', {
      method: 'POST',
      body: JSON.stringify({ id: 'bad', name: 'Bad', url: 'gopher://nope' }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 400);
  });

  it('toggles protection settings', async () => {
    const res = await ui('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ blockTrackers: false }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 200);
    assert.equal(app.blocklist.enabled, false);

    const allowed = await ui(encodeTarget('https://www.google-analytics.com/analytics.js'));
    assert.ok(allowed.status !== 403, 'with blocking off the request should be attempted');

    await ui('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ blockTrackers: true }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(app.blocklist.enabled, true);
  });

  it('wipes the session', async () => {
    await ui(encodeTarget(`${origin.origin}/set-cookie`));
    const wipe = await ui('/api/wipe', { method: 'POST' });
    assert.equal(wipe.status, 200);
    assert.ok(JSON.parse(wipe.body).cookies >= 1);

    const show = await ui(encodeTarget(`${origin.origin}/show-cookie`));
    assert.includes(show.body, 'cookie:none');
  });

  it('exposes an in-memory activity feed only', async () => {
    const res = await ui('/api/events?since=0');
    const data = JSON.parse(res.body);
    assert.ok(Array.isArray(data.events));
    assert.ok(data.events.some((e) => e.kind === 'tunnel' || e.kind === 'blocked' || e.kind === 'privacy'));
  });

  it('shuts down cleanly', async () => {
    await teardown();
    app = null;
    let refused = false;
    try {
      await helpers.request(`http://127.0.0.1:${uiPort}/`);
    } catch {
      refused = true;
    }
    assert.ok(refused, 'the UI port must be released on shutdown');
  });
});
