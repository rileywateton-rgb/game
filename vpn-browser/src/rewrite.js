'use strict';

const { proxify, encodeTarget, PROXY_PREFIX } = require('./urlcodec');

/** Attributes whose value is a single URL. */
const URL_ATTRS = new Set([
  'href',
  'src',
  'action',
  'poster',
  'data-src',
  'data-original',
  'data-lazy-src',
  'formaction',
  'cite',
  'background',
  'longdesc',
  'ping',
  'manifest',
]);

/** Attributes holding a comma-separated candidate list. */
const SRCSET_ATTRS = new Set(['srcset', 'imagesrcset', 'data-srcset']);

/** Attributes we remove because proxying invalidates them. */
const DROP_ATTRS = new Set(['integrity', 'crossorigin', 'nonce']);

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  '#34': '"',
  '#38': '&',
  nbsp: ' ',
};

function decodeEntities(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, name) => {
    const key = name.toLowerCase();
    if (ENTITIES[key] !== undefined) return ENTITIES[key];
    if (key[0] === '#') {
      const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code < 0x110000) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
    }
    return match;
  });
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Rewrite `url(...)` and `@import` targets inside a stylesheet. */
function rewriteCss(css, baseUrl, options = {}) {
  if (!css) return css;
  let out = String(css);

  out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (match, quote, raw) => {
    const proxied = proxify(decodeEntities(raw), baseUrl, options);
    return proxied ? `url(${quote}${proxied}${quote})` : match;
  });

  out = out.replace(/@import\s+(["'])([^"']+)\1/gi, (match, quote, raw) => {
    const proxied = proxify(decodeEntities(raw), baseUrl, options);
    return proxied ? `@import ${quote}${proxied}${quote}` : match;
  });

  return out;
}

/** Rewrite a srcset value, preserving the width/density descriptors. */
function rewriteSrcset(value, baseUrl, options = {}) {
  return String(value)
    .split(',')
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed) return null;
      const spaceIndex = trimmed.search(/\s/);
      const url = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
      const descriptor = spaceIndex === -1 ? '' : trimmed.slice(spaceIndex);
      const proxied = proxify(decodeEntities(url), baseUrl, options);
      return `${proxied || url}${descriptor}`;
    })
    .filter(Boolean)
    .join(', ');
}

function rewriteRefresh(value, baseUrl, options = {}) {
  const match = /^\s*(\d+)\s*;\s*url\s*=\s*(["']?)([^"']+)\2\s*$/i.exec(String(value));
  if (!match) return null;
  const proxied = proxify(decodeEntities(match[3]), baseUrl, options);
  return proxied ? `${match[1]}; url=${proxied}` : null;
}

const ATTR_RE = /([^\s=/>]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(attrText) {
  const attrs = [];
  if (!attrText) return attrs;
  ATTR_RE.lastIndex = 0;
  let match;
  while ((match = ATTR_RE.exec(attrText))) {
    if (!match[0].trim()) {
      if (ATTR_RE.lastIndex === match.index) ATTR_RE.lastIndex += 1;
      continue;
    }
    const value = match[3] !== undefined ? match[3] : match[4] !== undefined ? match[4] : match[5];
    attrs.push({
      name: match[1],
      hasValue: match[2] !== undefined,
      value: value === undefined ? '' : value,
    });
  }
  return attrs;
}

function serialiseAttrs(attrs) {
  return attrs
    .map((attr) => (attr.hasValue ? ` ${attr.name}="${escapeAttr(attr.value)}"` : ` ${attr.name}`))
    .join('');
}

/**
 * Split HTML into rewritable regions so that tag-matching never runs inside a
 * <script> body or a comment, where `<a href=...>` may appear as plain text.
 */
function segment(html) {
  const segments = [];
  const re = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>/gi;
  let last = 0;
  let match;
  while ((match = re.exec(html))) {
    if (match.index > last) segments.push({ type: 'html', text: html.slice(last, match.index) });
    const text = match[0];
    if (/^<!--/.test(text)) segments.push({ type: 'comment', text });
    else if (/^<script/i.test(text)) segments.push({ type: 'script', text });
    else if (/^<style/i.test(text)) segments.push({ type: 'style', text });
    else segments.push({ type: 'raw', text });
    last = match.index + text.length;
  }
  if (last < html.length) segments.push({ type: 'html', text: html.slice(last) });
  return segments;
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:._-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;

function findBaseHref(html, pageUrl) {
  const match = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(html);
  if (!match) return pageUrl;
  const raw = decodeEntities(match[1] || match[2] || match[3] || '');
  try {
    return new URL(raw, pageUrl).href;
  } catch {
    return pageUrl;
  }
}

function rewriteTag(tagText, { baseUrl, options, state }) {
  TAG_RE.lastIndex = 0;
  const match = TAG_RE.exec(tagText);
  if (!match) return tagText;
  const [, closing, rawName, attrText, selfClose] = match;
  const name = rawName.toLowerCase();

  if (closing) return tagText;

  // <base> is dropped: every URL in our output is already absolute+proxied,
  // so leaving it would send relative requests to the wrong origin.
  if (name === 'base') return '';

  const attrs = parseAttrs(attrText);
  const byName = (n) => attrs.find((a) => a.name.toLowerCase() === n);

  if (name === 'meta') {
    const httpEquiv = byName('http-equiv');
    const equiv = httpEquiv ? httpEquiv.value.toLowerCase() : '';
    if (equiv === 'content-security-policy' || equiv === 'content-security-policy-report-only') {
      return '';
    }
    if (equiv === 'refresh') {
      const content = byName('content');
      if (content) {
        const rewritten = rewriteRefresh(content.value, baseUrl, options);
        if (rewritten) content.value = rewritten;
      }
    }
  }

  const out = [];
  for (const attr of attrs) {
    const lower = attr.name.toLowerCase();
    if (DROP_ATTRS.has(lower)) continue;

    if (attr.hasValue && URL_ATTRS.has(lower)) {
      const proxied = proxify(decodeEntities(attr.value), baseUrl, options);
      if (proxied) attr.value = proxied;
    } else if (attr.hasValue && SRCSET_ATTRS.has(lower)) {
      attr.value = rewriteSrcset(decodeEntities(attr.value), baseUrl, options);
    } else if (attr.hasValue && lower === 'style') {
      attr.value = rewriteCss(decodeEntities(attr.value), baseUrl, options);
    } else if (lower.startsWith('on') && options.stripInlineHandlers) {
      continue;
    }
    out.push(attr);
  }

  // A form with no action posts to the current page; make that explicit so it
  // does not post to the proxy root.
  if (name === 'form' && !byName('action')) {
    out.push({ name: 'action', hasValue: true, value: encodeTarget(baseUrl) });
  }
  // Forms must keep working across the proxy: GET forms would otherwise append
  // ?query to the encoded path, which we cannot decode back into the target.
  if (name === 'form') {
    const method = byName('method');
    const isGet = !method || method.value.toLowerCase() === 'get';
    if (isGet) out.push({ name: 'data-vpn-get', hasValue: true, value: '1' });
  }

  let rebuilt = `<${rawName}${serialiseAttrs(out)}${selfClose ? ' /' : ''}>`;

  if (name === 'head' && !state.injected) {
    state.injected = true;
    rebuilt += state.injection;
  }
  return rebuilt;
}

function rewriteHtmlSegment(text, context) {
  TAG_RE.lastIndex = 0;
  return text.replace(TAG_RE, (tag) => rewriteTag(tag, context));
}

function rewriteScriptSegment(text, context) {
  // Only the opening tag is touched; script bodies are left byte-for-byte
  // intact and handled at runtime by the injected hooks.
  return text.replace(/^<script\b[^>]*>/i, (openTag) => rewriteHtmlSegment(openTag, context));
}

function rewriteStyleSegment(text, context) {
  const match = /^(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)$/i.exec(text);
  if (!match) return text;
  return (
    rewriteHtmlSegment(match[1], context) +
    rewriteCss(match[2], context.baseUrl, context.options) +
    match[3]
  );
}

/**
 * Rewrite a full HTML document so every resource it needs is fetched back
 * through the tunnel instead of directly from the user's machine.
 */
function rewriteHtml(html, pageUrl, options = {}) {
  const source = String(html);
  const baseUrl = findBaseHref(source, pageUrl);
  const injection = options.injection || '';
  const context = {
    baseUrl,
    options: {
      upgradeToHttps: options.upgradeToHttps !== false,
      stripInlineHandlers: options.stripInlineHandlers === true,
    },
    state: { injected: false, injection },
  };

  const rewritten = segment(source)
    .map((part) => {
      switch (part.type) {
        case 'html':
          return rewriteHtmlSegment(part.text, context);
        case 'script':
          return rewriteScriptSegment(part.text, context);
        case 'style':
          return rewriteStyleSegment(part.text, context);
        default:
          return part.text;
      }
    })
    .join('');

  if (context.state.injected || !injection) return rewritten;

  // No <head> in the document (fragments, malformed pages): put the hooks
  // first so they still run before any inline script.
  const htmlTag = /<html\b[^>]*>/i.exec(rewritten);
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length;
    return rewritten.slice(0, at) + injection + rewritten.slice(at);
  }
  return injection + rewritten;
}

/** Rewrite Location / Refresh / Link headers on a proxied response. */
function rewriteHeaders(headers, baseUrl, options = {}) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'location' && value) {
      out[lower] = proxify(value, baseUrl, options) || value;
    } else if (lower === 'refresh' && value) {
      out[lower] = rewriteRefresh(value, baseUrl, options) || value;
    } else if (lower === 'link' && value) {
      out[lower] = String(value).replace(/<([^>]+)>/g, (match, url) => {
        const proxied = proxify(url, baseUrl, options);
        return proxied ? `<${proxied}>` : match;
      });
    } else {
      out[lower] = value;
    }
  }
  return out;
}

module.exports = {
  rewriteHtml,
  rewriteCss,
  rewriteSrcset,
  rewriteHeaders,
  rewriteRefresh,
  decodeEntities,
  parseAttrs,
  serialiseAttrs,
  segment,
  findBaseHref,
  URL_ATTRS,
  PROXY_PREFIX,
};
