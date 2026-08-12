'use strict';

/**
 * In-memory cookie jar, one per browsing session.
 *
 * Cookies from proxied sites never reach the real browser and never touch
 * disk: they live here until the tab is closed or "Wipe session" is pressed,
 * which is what makes every window a genuinely fresh identity.
 */

function parseSetCookie(line) {
  const parts = String(line).split(';');
  const [nameValue, ...attrs] = parts;
  const eq = nameValue.indexOf('=');
  if (eq === -1) return null;
  const cookie = {
    name: nameValue.slice(0, eq).trim(),
    value: nameValue.slice(eq + 1).trim(),
    domain: null,
    path: null,
    expires: null,
    secure: false,
    httpOnly: false,
    sameSite: null,
    hostOnly: true,
  };
  if (!cookie.name) return null;

  for (const attr of attrs) {
    const idx = attr.indexOf('=');
    const key = (idx === -1 ? attr : attr.slice(0, idx)).trim().toLowerCase();
    const val = idx === -1 ? '' : attr.slice(idx + 1).trim();
    switch (key) {
      case 'domain':
        if (val) {
          cookie.domain = val.replace(/^\./, '').toLowerCase();
          cookie.hostOnly = false;
        }
        break;
      case 'path':
        cookie.path = val || '/';
        break;
      case 'expires': {
        const time = Date.parse(val);
        if (!Number.isNaN(time) && cookie.expires === null) cookie.expires = time;
        break;
      }
      case 'max-age': {
        const seconds = Number(val);
        if (Number.isFinite(seconds)) cookie.expires = Date.now() + seconds * 1000;
        break;
      }
      case 'secure':
        cookie.secure = true;
        break;
      case 'httponly':
        cookie.httpOnly = true;
        break;
      case 'samesite':
        cookie.sameSite = val.toLowerCase();
        break;
      default:
        break;
    }
  }
  return cookie;
}

function defaultPath(pathname) {
  if (!pathname || !pathname.startsWith('/')) return '/';
  const lastSlash = pathname.lastIndexOf('/');
  if (lastSlash <= 0) return '/';
  return pathname.slice(0, lastSlash);
}

function domainMatch(host, domain) {
  if (host === domain) return true;
  return host.endsWith(`.${domain}`);
}

function pathMatch(requestPath, cookiePath) {
  if (cookiePath === requestPath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith('/')) return true;
  return requestPath[cookiePath.length] === '/';
}

class CookieJar {
  constructor() {
    this.cookies = new Map(); // key -> cookie
  }

  static key(cookie) {
    return `${cookie.domain}|${cookie.path}|${cookie.name}`;
  }

  setFromResponse(url, setCookieHeaders) {
    if (!setCookieHeaders) return 0;
    const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
    const target = new URL(url);
    let stored = 0;

    for (const line of list) {
      const cookie = parseSetCookie(line);
      if (!cookie) continue;

      const host = target.hostname.toLowerCase();
      if (cookie.domain) {
        // A site may only widen a cookie to its own registrable parent.
        if (!domainMatch(host, cookie.domain)) continue;
      } else {
        cookie.domain = host;
      }
      if (!cookie.path) cookie.path = defaultPath(target.pathname);

      const key = CookieJar.key(cookie);
      if (cookie.expires !== null && cookie.expires <= Date.now()) {
        this.cookies.delete(key);
        continue;
      }
      this.cookies.set(key, cookie);
      stored += 1;
    }
    return stored;
  }

  /** Cookie header value for a request, or '' when nothing matches. */
  headerFor(url) {
    let target;
    try {
      target = new URL(url);
    } catch {
      return '';
    }
    const host = target.hostname.toLowerCase();
    const path = target.pathname || '/';
    const isSecure = target.protocol === 'https:';
    const now = Date.now();
    const matches = [];

    for (const [key, cookie] of this.cookies) {
      if (cookie.expires !== null && cookie.expires <= now) {
        this.cookies.delete(key);
        continue;
      }
      if (cookie.secure && !isSecure) continue;
      if (cookie.hostOnly ? host !== cookie.domain : !domainMatch(host, cookie.domain)) continue;
      if (!pathMatch(path, cookie.path)) continue;
      matches.push(cookie);
    }

    // Longer paths first, as required by RFC 6265 §5.4.
    matches.sort((a, b) => b.path.length - a.path.length);
    return matches.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  count() {
    return this.cookies.size;
  }

  domains() {
    const set = new Set();
    for (const cookie of this.cookies.values()) set.add(cookie.domain);
    return [...set];
  }

  clear() {
    const n = this.cookies.size;
    this.cookies.clear();
    return n;
  }
}

module.exports = { CookieJar, parseSetCookie, domainMatch, pathMatch, defaultPath };
