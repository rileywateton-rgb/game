'use strict';

const https = require('https');
const net = require('net');
const dns = require('dns').promises;

/**
 * DNS-over-HTTPS resolver.
 *
 * Plain DNS is the loudest leak in any "private browsing" setup: even with an
 * encrypted tunnel for the page bodies, a plaintext lookup tells your ISP
 * exactly which sites you visit. We talk to the resolver by IP (so no
 * bootstrap lookup is needed) while validating its certificate against the
 * real hostname via SNI.
 */
class DohResolver {
  constructor(options = {}, logger = null) {
    this.enabled = options.dohEnabled !== false;
    this.resolvers = options.resolvers || [];
    this.ttlMs = options.cacheTtlMs || 300000;
    this.logger = logger;
    this.cache = new Map();
    this.stats = { hits: 0, misses: 0, doh: 0, system: 0, failures: 0 };
    this.warnedFallback = false;
  }

  _cacheGet(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expires < Date.now()) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  _cacheSet(key, value, ttlMs) {
    this.cache.set(key, { value, expires: Date.now() + Math.min(ttlMs || this.ttlMs, this.ttlMs) });
    if (this.cache.size > 1000) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
  }

  async _queryResolver(resolver, hostname, type) {
    const params = new URLSearchParams({ name: hostname, type });
    const path = `${resolver.path}?${params.toString()}`;
    const body = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: resolver.ip,
          servername: resolver.name,
          port: 443,
          path,
          method: 'GET',
          headers: { host: resolver.name, accept: 'application/dns-json' },
          timeout: 5000,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if (res.statusCode !== 200) {
              reject(new Error(`DoH ${resolver.name} replied ${res.statusCode}`));
              return;
            }
            resolve(Buffer.concat(chunks).toString('utf8'));
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error(`DoH ${resolver.name} timed out`)));
      req.on('error', reject);
      req.end();
    });

    const parsed = JSON.parse(body);
    const answers = Array.isArray(parsed.Answer) ? parsed.Answer : [];
    const wanted = type === 'AAAA' ? 28 : 1;
    const addresses = answers.filter((a) => a.type === wanted).map((a) => a.data);
    const ttl = answers.length ? Math.max(...answers.map((a) => a.TTL || 60)) * 1000 : 60000;
    return { addresses, ttl };
  }

  /** Resolve a hostname to a list of IP addresses. Never throws for IP input. */
  async resolve(hostname) {
    if (net.isIP(hostname)) return { addresses: [hostname], source: 'literal' };
    const lower = hostname.toLowerCase();
    if (lower === 'localhost') return { addresses: ['127.0.0.1'], source: 'literal' };

    const cached = this._cacheGet(lower);
    if (cached) {
      this.stats.hits += 1;
      return { addresses: cached, source: 'cache' };
    }
    this.stats.misses += 1;

    if (this.enabled) {
      for (const resolver of this.resolvers) {
        try {
          let { addresses, ttl } = await this._queryResolver(resolver, lower, 'A');
          if (!addresses.length) {
            ({ addresses, ttl } = await this._queryResolver(resolver, lower, 'AAAA'));
          }
          if (addresses.length) {
            this.stats.doh += 1;
            this._cacheSet(lower, addresses, ttl);
            return { addresses, source: `doh:${resolver.name}` };
          }
        } catch (err) {
          if (this.logger) this.logger.debug(`DoH ${resolver.name} failed for ${lower}: ${err.message}`);
        }
      }
    }

    // Falling back keeps browsing working on networks that block DoH, but the
    // user deserves to know their lookups just went out in the clear.
    try {
      const addresses = await dns.lookup(lower, { all: true, verbatim: true });
      const ips = addresses.map((a) => a.address);
      this.stats.system += 1;
      if (this.enabled && !this.warnedFallback) {
        this.warnedFallback = true;
        if (this.logger) {
          this.logger.event(
            'warn',
            'DNS-over-HTTPS is unreachable — falling back to system DNS. Lookups are visible to your network.',
            { hostname: lower }
          );
        }
      }
      this._cacheSet(lower, ips, 60000);
      return { addresses: ips, source: 'system' };
    } catch (err) {
      this.stats.failures += 1;
      throw new Error(`Could not resolve ${hostname}: ${err.message}`);
    }
  }

  clear() {
    this.cache.clear();
  }
}

module.exports = { DohResolver };
