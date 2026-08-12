'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_DIR = process.env.VPN_BROWSER_HOME || path.join(os.homedir(), '.vpn-browser');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

/**
 * A "location" is an upstream tunnel endpoint. Anything that speaks SOCKS5 or
 * HTTP CONNECT can be a location: a commercial VPN provider's SOCKS5 gateway,
 * a self-hosted server, an SSH dynamic tunnel (ssh -D), or Tor.
 *
 * url forms:
 *   direct                        - no upstream hop (DNS still goes over DoH)
 *   socks5://host:port            - SOCKS5, hostnames resolved at the exit
 *   socks5://user:pass@host:port  - SOCKS5 with username/password auth
 *   http://host:port              - HTTP proxy (CONNECT for https)
 *   https://host:port             - HTTP proxy reached over TLS
 */
const DEFAULT_LOCATIONS = [
  {
    id: 'direct',
    name: 'No tunnel (direct)',
    country: 'Local',
    flag: '🏠',
    url: 'direct',
    note: 'Traffic leaves from your own IP. DNS still uses DNS-over-HTTPS.',
  },
  {
    id: 'tor',
    name: 'Tor network',
    country: 'Onion',
    flag: '🧅',
    url: 'socks5://127.0.0.1:9050',
    note: 'Requires the Tor daemon or Tor Browser running locally.',
  },
  {
    id: 'ssh',
    name: 'SSH dynamic tunnel',
    country: 'Custom',
    flag: '🔐',
    url: 'socks5://127.0.0.1:1080',
    note: 'Start with: ssh -D 1080 -q -N user@your-server',
  },
];

const DEFAULTS = {
  ui: {
    host: '127.0.0.1',
    port: 8080,
  },
  proxy: {
    // System-wide forward proxy: point any app or your OS network settings here.
    enabled: true,
    host: '127.0.0.1',
    port: 8888,
    // Optional Basic auth for the forward proxy (username/password or null).
    username: null,
    password: null,
  },
  tunnel: {
    // Which location id to use. Overridden at runtime from the UI.
    location: 'direct',
    // Extra user-defined locations are merged on top of the defaults.
    locations: DEFAULT_LOCATIONS,
    // Refuse to pass any traffic when the tunnel is not verified up.
    killSwitch: true,
    // Verify the tunnel by fetching the exit IP on connect + every interval.
    healthCheckMs: 60000,
    connectTimeoutMs: 15000,
    // Endpoints used to discover the exit IP. Tried in order.
    ipCheckUrls: [
      'https://api.ipify.org?format=json',
      'https://ifconfig.co/json',
      'https://ipinfo.io/json',
    ],
  },
  dns: {
    // DNS-over-HTTPS stops your ISP seeing which hostnames you look up.
    // Only used for direct connections; through a proxy the exit resolves.
    dohEnabled: true,
    // resolver host + a hardcoded IP so we never need plaintext DNS to bootstrap
    resolvers: [
      { name: 'cloudflare-dns.com', ip: '1.1.1.1', path: '/dns-query' },
      { name: 'dns.google', ip: '8.8.8.8', path: '/resolve' },
      { name: 'dns.quad9.net', ip: '9.9.9.9', path: '/dns-query' },
    ],
    cacheTtlMs: 300000,
  },
  privacy: {
    blockTrackers: true,
    blockWebRTC: true,
    blockFingerprinting: true,
    stripReferrer: true,
    doNotTrack: true,
    upgradeToHttps: true,
    // null = pass through a generic desktop UA. Set a string to force one.
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    // Search engine used when the address bar contains a query, not a URL.
    searchEngine: 'https://duckduckgo.com/?q=',
    homePage: 'about:home',
  },
  logging: {
    // Nothing is ever written to disk. This only controls console noise.
    level: 'info',
    // Keep the last N events in memory for the activity panel (0 disables).
    memoryEvents: 200,
  },
};

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  if (!isPlainObject(override)) return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Merge user locations with the built-ins, user entries winning by id. */
function mergeLocations(userLocations) {
  if (!Array.isArray(userLocations) || userLocations.length === 0) {
    return clone(DEFAULT_LOCATIONS);
  }
  const byId = new Map();
  for (const loc of DEFAULT_LOCATIONS) byId.set(loc.id, clone(loc));
  for (const loc of userLocations) {
    if (!loc || typeof loc.id !== 'string') continue;
    byId.set(loc.id, deepMerge(byId.get(loc.id) || {}, loc));
  }
  return [...byId.values()];
}

function load() {
  let config = clone(DEFAULTS);
  let fileConfig = null;

  try {
    if (fs.existsSync(CONFIG_FILE)) {
      fileConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      config = deepMerge(config, fileConfig);
    }
  } catch (err) {
    process.stderr.write(`[config] ignoring unreadable ${CONFIG_FILE}: ${err.message}\n`);
  }

  config.tunnel.locations = mergeLocations(fileConfig && fileConfig.tunnel && fileConfig.tunnel.locations);

  // Environment overrides, useful for one-off runs and for containers.
  if (process.env.VPN_BROWSER_UI_PORT) config.ui.port = Number(process.env.VPN_BROWSER_UI_PORT);
  if (process.env.VPN_BROWSER_UI_HOST) config.ui.host = process.env.VPN_BROWSER_UI_HOST;
  if (process.env.VPN_BROWSER_PROXY_PORT) config.proxy.port = Number(process.env.VPN_BROWSER_PROXY_PORT);
  if (process.env.VPN_BROWSER_LOCATION) config.tunnel.location = process.env.VPN_BROWSER_LOCATION;
  if (process.env.VPN_BROWSER_KILL_SWITCH) {
    config.tunnel.killSwitch = process.env.VPN_BROWSER_KILL_SWITCH !== '0';
  }

  // If the machine already exports an HTTPS proxy, offer it as a location so
  // the browser works out of the box inside corporate networks / containers.
  const envProxy = process.env.VPN_BROWSER_UPSTREAM || process.env.HTTPS_PROXY || process.env.https_proxy;
  if (envProxy && !config.tunnel.locations.some((l) => l.id === 'env')) {
    config.tunnel.locations.push({
      id: 'env',
      name: 'System proxy (from environment)',
      country: 'Env',
      flag: '⚙️',
      url: envProxy,
      note: 'Picked up from HTTPS_PROXY / VPN_BROWSER_UPSTREAM.',
    });
  }

  return config;
}

function save(config) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const toWrite = {
    ui: config.ui,
    proxy: config.proxy,
    tunnel: {
      location: config.tunnel.location,
      locations: config.tunnel.locations,
      killSwitch: config.tunnel.killSwitch,
    },
    dns: config.dns,
    privacy: config.privacy,
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(toWrite, null, 2), { mode: 0o600 });
  return CONFIG_FILE;
}

/**
 * Parse a location url into a dial target.
 * Returns { kind: 'direct' } or { kind: 'socks5'|'http'|'https', host, port, username, password }.
 */
function parseUpstream(url) {
  if (!url || url === 'direct' || url === 'none') return { kind: 'direct' };

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid upstream url: ${url}`);
  }

  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  const kinds = {
    socks5: 'socks5',
    socks5h: 'socks5',
    socks: 'socks5',
    http: 'http',
    https: 'https',
  };
  const kind = kinds[scheme];
  if (!kind) throw new Error(`Unsupported upstream scheme: ${scheme}`);

  const port = parsed.port ? Number(parsed.port) : kind === 'https' ? 443 : kind === 'http' ? 8080 : 1080;
  if (!parsed.hostname) throw new Error(`Upstream url has no host: ${url}`);

  return {
    kind,
    host: parsed.hostname,
    port,
    username: parsed.username ? decodeURIComponent(parsed.username) : null,
    password: parsed.password ? decodeURIComponent(parsed.password) : null,
  };
}

module.exports = {
  CONFIG_DIR,
  CONFIG_FILE,
  DEFAULTS,
  DEFAULT_LOCATIONS,
  load,
  save,
  deepMerge,
  parseUpstream,
  mergeLocations,
};
