'use strict';

const httpClient = require('./httpClient');
const { rewriteHtml, rewriteCss, rewriteHeaders } = require('./rewrite');
const { decodeTarget, baseFromReferer, encodeTarget, isLocalHost } = require('./urlcodec');
const { renderErrorPage, renderBlockedPage } = require('./pages');

/** Response headers that would break, or de-anonymise, a proxied page. */
const STRIP_RESPONSE_HEADERS = new Set([
  'content-security-policy',
  'content-security-policy-report-only',
  'x-frame-options',
  'strict-transport-security',
  'public-key-pins',
  'public-key-pins-report-only',
  'expect-ct',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'permissions-policy',
  'feature-policy',
  'clear-site-data',
  'report-to',
  'reporting-endpoints',
  'nel',
  'alt-svc',
  'set-cookie',
  'set-cookie2',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'server-timing',
]);

/** Request headers we always replace or drop before going upstream. */
const STRIP_REQUEST_HEADERS = new Set([
  'host',
  'cookie',
  'referer',
  'origin',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'upgrade',
  'transfer-encoding',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-user',
  'sec-fetch-dest',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-ch-ua-platform-version',
  'sec-ch-ua-full-version',
  'sec-ch-ua-full-version-list',
  'sec-ch-ua-arch',
  'sec-ch-ua-model',
  'sec-ch-ua-bitness',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'via',
  'dnt',
]);

const REWRITABLE = [/^text\/html/i, /^application\/xhtml\+xml/i, /^text\/css/i];

/**
 * Our own CSP, applied to every proxied page. It confines the document to this
 * origin, which means the browser will not open a connection to any host
 * except the proxy — a hard backstop under the rewriting and the JS hooks.
 */
const SELF_ONLY_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'self' 'unsafe-inline' data:",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "frame-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

function isRewritable(contentType) {
  return REWRITABLE.some((re) => re.test(contentType || ''));
}

function jsonEscape(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

class BrowseEngine {
  constructor({ config, tunnel, blocklist, logger, sessions }) {
    this.config = config;
    this.tunnel = tunnel;
    this.blocklist = blocklist;
    this.logger = logger;
    this.sessions = sessions;
  }

  /** Resolve the request path (plus any form query) into an absolute URL. */
  resolveTarget(req, pathname, search) {
    let target = decodeTarget(pathname);

    if (!target) {
      // A URL we failed to rewrite: recover the page it came from and resolve
      // the stray path against it, so the site still loads.
      const base = baseFromReferer(req.headers.referer);
      if (!base) return null;
      try {
        target = new URL(pathname + (search || ''), base).href;
      } catch {
        return null;
      }
      return { url: target, recovered: true };
    }

    if (search && search.length > 1) {
      // GET form submission: the browser appended ?a=b to the encoded path.
      try {
        const url = new URL(target);
        url.search = search;
        target = url.href;
      } catch {
        /* keep the decoded target */
      }
    }
    return { url: target, recovered: false };
  }

  buildRequestHeaders(req, targetUrl, session) {
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (STRIP_REQUEST_HEADERS.has(lower)) continue;
      if (lower === 'accept-encoding') continue;
      headers[lower] = value;
    }

    const target = new URL(targetUrl);
    headers.host = target.host;
    headers['accept-encoding'] = 'gzip, deflate, br';

    if (this.config.privacy.userAgent) headers['user-agent'] = this.config.privacy.userAgent;
    if (this.config.privacy.doNotTrack) headers.dnt = '1';

    const cookie = session.jar.headerFor(targetUrl);
    if (cookie) headers.cookie = cookie;

    // Mirror a modern browser's strict-origin-when-cross-origin policy: sites
    // that check the referrer keep working, but other origins learn nothing.
    const pageUrl = baseFromReferer(req.headers.referer);
    if (pageUrl) {
      try {
        const page = new URL(pageUrl);
        if (page.host === target.host) {
          headers.referer = this.config.privacy.stripReferrer ? `${page.origin}/` : page.href;
          if (req.method !== 'GET' && req.method !== 'HEAD') headers.origin = page.origin;
        }
      } catch {
        /* no referrer */
      }
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      headers.origin = target.origin;
    }

    return headers;
  }

  buildInjection(pageUrl) {
    const settings = {
      base: pageUrl,
      prefix: '/p/',
      blockWebRTC: this.config.privacy.blockWebRTC !== false,
      blockFingerprinting: this.config.privacy.blockFingerprinting !== false,
      blockTrackers: this.blocklist.enabled,
      stripReferrer: this.config.privacy.stripReferrer !== false,
    };
    return (
      `<script>window.__VPN__=${jsonEscape(settings)};</script>` +
      '<script src="/__vpn/inject.js"></script>'
    );
  }

  async fetchUpstream(targetUrl, { method, headers, body }) {
    const attempt = (url, hdrs) =>
      httpClient.send(url, {
        method,
        headers: hdrs,
        body,
        dial: (target) => this.tunnel.dial(target),
        timeoutMs: 45000,
      });

    try {
      return { res: await attempt(targetUrl, headers), url: targetUrl };
    } catch (err) {
      // HTTPS-Only upgraded this URL but the site has no TLS: fall back once,
      // and only for a request that has no body to replay.
      const url = new URL(targetUrl);
      const canRetry =
        url.protocol === 'https:' &&
        !isLocalHost(url.hostname) &&
        (method === 'GET' || method === 'HEAD') &&
        this.config.privacy.upgradeToHttps !== false;
      if (!canRetry || err.code === 'EKILLSWITCH') throw err;

      url.protocol = 'http:';
      const downgraded = url.href;
      this.logger.debug(`HTTPS failed for ${targetUrl} (${err.message}), retrying over http`);
      const retryHeaders = { ...headers, host: url.host };
      return { res: await attempt(downgraded, retryHeaders), url: downgraded, downgraded: true };
    }
  }

  async handle(req, res, { session, pathname, search }) {
    const resolved = this.resolveTarget(req, pathname, search);
    if (!resolved) {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        renderErrorPage({
          title: 'Unreadable address',
          message: 'This link could not be decoded back into a web address.',
          detail: pathname,
        })
      );
      return;
    }

    const targetUrl = resolved.url;
    const blocked = this.blocklist.check(targetUrl);
    if (blocked) {
      this.tunnel.stats.blocked += 1;
      session.stats.blocked += 1;
      this.logger.event('blocked', `Blocked ${new URL(targetUrl).hostname} (${blocked.reason})`, {
        host: new URL(targetUrl).hostname,
        rule: blocked.rule,
      });
      res.writeHead(403, {
        'content-type': 'text/html; charset=utf-8',
        'x-vpn-blocked': blocked.rule,
        'cache-control': 'no-store',
      });
      res.end(renderBlockedPage(targetUrl, blocked));
      return;
    }

    const headers = this.buildRequestHeaders(req, targetUrl, session);
    const hasBody = !['GET', 'HEAD', 'DELETE', 'OPTIONS'].includes(req.method);

    let upstream;
    try {
      upstream = await this.fetchUpstream(targetUrl, {
        method: req.method,
        headers,
        body: hasBody ? req : null,
      });
    } catch (err) {
      const killed = err.code === 'EKILLSWITCH';
      this.logger.debug(`fetch failed for ${targetUrl}: ${err.message}`);
      res.writeHead(killed ? 403 : 502, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(
        renderErrorPage({
          title: killed ? 'Blocked by the kill switch' : 'Could not load this page',
          message: killed
            ? 'The tunnel is not connected, so nothing was sent. Your real IP was not exposed.'
            : 'The site did not respond through the tunnel.',
          detail: err.message,
          url: targetUrl,
          retry: encodeTarget(targetUrl),
        })
      );
      return;
    }

    const { res: upstreamRes } = upstream;
    const finalUrl = upstream.url;
    this.sessions.note(session, finalUrl);

    const stored = session.jar.setFromResponse(finalUrl, upstreamRes.headers['set-cookie']);
    if (stored) this.logger.debug(`stored ${stored} cookie(s) for ${new URL(finalUrl).hostname}`);

    const rewriteOptions = { upgradeToHttps: this.config.privacy.upgradeToHttps !== false };
    const headersOut = rewriteHeaders(upstreamRes.headers, finalUrl, rewriteOptions);
    for (const name of STRIP_RESPONSE_HEADERS) delete headersOut[name];
    headersOut['x-vpn-browser'] = 'tunnelled';
    headersOut['referrer-policy'] = 'no-referrer';

    const contentType = upstreamRes.headers['content-type'] || '';
    const status = upstreamRes.statusCode;
    const isRedirect = status >= 300 && status < 400 && headersOut.location;
    const noBody = status === 204 || status === 304 || req.method === 'HEAD';

    if (isRedirect || noBody) {
      res.writeHead(status, headersOut);
      upstreamRes.resume();
      res.end();
      return;
    }

    if (!isRewritable(contentType)) {
      // Everything else — images, fonts, video, JSON, scripts — is streamed
      // through untouched so the page behaves exactly as the site intended.
      res.writeHead(status, headersOut);
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => res.destroy());
      return;
    }

    let bodyBuffer;
    try {
      const raw = await httpClient.readBody(upstreamRes);
      bodyBuffer = httpClient.decompress(raw, upstreamRes.headers['content-encoding']);
    } catch (err) {
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        renderErrorPage({
          title: 'Could not read this page',
          message: 'The response ended before it could be read through the tunnel.',
          detail: err.message,
          url: finalUrl,
          retry: encodeTarget(finalUrl),
        })
      );
      return;
    }

    const charset = /charset=([^;\s]+)/i.exec(contentType);
    const encoding = charset && /^(utf-?8|ascii|latin1|iso-8859-1|windows-1252)$/i.test(charset[1])
      ? /^(latin1|iso-8859-1|windows-1252)$/i.test(charset[1])
        ? 'latin1'
        : 'utf8'
      : 'utf8';

    const text = bodyBuffer.toString(encoding);
    const isCss = /^text\/css/i.test(contentType);
    const output = isCss
      ? rewriteCss(text, finalUrl, rewriteOptions)
      : rewriteHtml(text, finalUrl, {
          ...rewriteOptions,
          injection: this.buildInjection(finalUrl),
        });

    const buffer = Buffer.from(output, encoding);
    delete headersOut['content-encoding'];
    // Defence in depth: even if a URL escapes the rewriter, the browser itself
    // refuses to fetch it from anywhere but this proxy, so nothing leaks.
    headersOut['content-security-policy'] = SELF_ONLY_CSP;
    headersOut['content-length'] = String(buffer.length);
    headersOut['x-vpn-target'] = encodeURI(finalUrl);
    if (!isCss) headersOut['content-type'] = `text/html; charset=${encoding === 'latin1' ? 'iso-8859-1' : 'utf-8'}`;

    res.writeHead(status, headersOut);
    res.end(buffer);
  }
}

module.exports = { BrowseEngine, isRewritable, STRIP_RESPONSE_HEADERS, STRIP_REQUEST_HEADERS };
