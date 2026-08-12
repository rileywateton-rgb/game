'use strict';

const PROXY_PREFIX = '/p/';

/**
 * Target URLs are carried base64url-encoded in the path so that query strings,
 * fragments and non-ASCII characters survive intact — percent-encoding a URL
 * inside another URL's path is a reliable source of double-decoding bugs.
 */
function encodeTarget(absoluteUrl) {
  return PROXY_PREFIX + Buffer.from(String(absoluteUrl), 'utf8').toString('base64url');
}

function decodeTarget(pathOrToken) {
  if (!pathOrToken) return null;
  let token = String(pathOrToken);
  if (token.startsWith(PROXY_PREFIX)) token = token.slice(PROXY_PREFIX.length);
  // Tolerate trailing slashes and stray path segments appended by a page.
  const [first] = token.split('/');
  if (!first) return null;
  let decoded;
  try {
    decoded = Buffer.from(first, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!/^https?:\/\//i.test(decoded)) return null;
  try {
    return new URL(decoded).href;
  } catch {
    return null;
  }
}

const SKIP_SCHEMES = /^(data|blob|javascript|mailto|tel|about|file|ftp|chrome|view-source|intent|sms|magnet|ws|wss):/i;

/**
 * Rewrite a single URL found in a document to its proxied form.
 * Returns null when the URL should be left exactly as it is.
 */
function proxify(rawUrl, baseUrl, { upgradeToHttps = true } = {}) {
  if (rawUrl == null) return null;
  const value = String(rawUrl).trim();
  if (!value) return null;
  if (value.startsWith('#')) return null;
  if (SKIP_SCHEMES.test(value)) return null;
  // Already proxied (e.g. re-rewriting our own output).
  if (value.startsWith(PROXY_PREFIX) || value.startsWith('/__vpn/')) return null;

  let absolute;
  try {
    absolute = new URL(value, baseUrl);
  } catch {
    return null;
  }
  if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return null;

  // HTTPS-Only: never request a page in the clear when the site supports TLS.
  // Falls back to http automatically in the fetcher if the upgrade fails.
  if (upgradeToHttps && absolute.protocol === 'http:' && !isLocalHost(absolute.hostname)) {
    absolute.protocol = 'https:';
  }

  return encodeTarget(absolute.href);
}

function isLocalHost(hostname) {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.endsWith('.local') ||
    /^10\./.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
  );
}

/** Recover the page a request came from, so unrewritten relative URLs still work. */
function baseFromReferer(referer) {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    if (!url.pathname.startsWith(PROXY_PREFIX)) return null;
    return decodeTarget(url.pathname);
  } catch {
    return null;
  }
}

module.exports = {
  PROXY_PREFIX,
  encodeTarget,
  decodeTarget,
  proxify,
  baseFromReferer,
  isLocalHost,
  SKIP_SCHEMES,
};
