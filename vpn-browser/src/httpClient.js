'use strict';

const http = require('http');
const https = require('https');
const tls = require('tls');
const zlib = require('zlib');

const MAX_BUFFERED_BYTES = 24 * 1024 * 1024;

/**
 * Hop-by-hop headers must never be forwarded (RFC 7230 §6.1). Passing
 * `connection: keep-alive` upstream is a classic proxy bug that breaks
 * responses in subtle ways.
 */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function stripHopByHop(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}

function defaultPort(protocol) {
  return protocol === 'https:' ? 443 : 80;
}

/**
 * Send one request over a socket produced by `dial`. Resolves with the live
 * IncomingMessage so callers can stream large bodies instead of buffering.
 */
function send(urlString, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body = null,
    dial,
    timeoutMs = 30000,
    onSocket = null,
  } = options;

  const url = new URL(urlString);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new Error(`Unsupported protocol: ${url.protocol}`));
  }
  const isHttps = url.protocol === 'https:';
  const port = url.port ? Number(url.port) : defaultPort(url.protocol);

  return Promise.resolve(dial({ host: url.hostname, port })).then(
    (socket) =>
      new Promise((resolve, reject) => {
        if (onSocket) onSocket(socket);

        const requestHeaders = stripHopByHop(headers);
        requestHeaders.host = requestHeaders.host || url.host;
        // We give each request its own socket, so no keep-alive bookkeeping.
        requestHeaders.connection = 'close';

        const transport = isHttps ? https : http;
        let settled = false;

        const req = transport.request(
          {
            protocol: url.protocol,
            method,
            path: `${url.pathname}${url.search}`,
            headers: requestHeaders,
            host: url.hostname,
            port,
            setHost: false,
            // No `agent` key at all: Node only honours createConnection when
            // the agent option is left undefined.
            createConnection: () =>
              isHttps
                ? tls.connect({
                    socket,
                    servername: url.hostname,
                    ALPNProtocols: ['http/1.1'],
                  })
                : socket,
          },
          (res) => {
            settled = true;
            clearTimeout(timer);
            res.requestUrl = url.href;
            resolve(res);
          }
        );

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          req.destroy(new Error(`Request to ${url.host} timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        req.on('error', (err) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          try {
            socket.destroy();
          } catch {
            /* already gone */
          }
          reject(err);
        });

        if (body && typeof body.pipe === 'function') {
          body.pipe(req);
        } else if (body) {
          req.end(body);
        } else {
          req.end();
        }
      })
  );
}

function decompress(buffer, encoding) {
  const enc = String(encoding || '').toLowerCase().trim();
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer);
    if (enc === 'deflate') {
      try {
        return zlib.inflateSync(buffer);
      } catch {
        return zlib.inflateRawSync(buffer);
      }
    }
    if (enc === 'br') return zlib.brotliDecompressSync(buffer);
    if (enc === 'zstd' && typeof zlib.zstdDecompressSync === 'function') {
      return zlib.zstdDecompressSync(buffer);
    }
  } catch (err) {
    const wrapped = new Error(`Failed to decompress ${enc} response: ${err.message}`);
    wrapped.code = 'EDECOMPRESS';
    throw wrapped;
  }
  return buffer;
}

function readBody(res, limit = MAX_BUFFERED_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    res.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        res.destroy();
        reject(new Error(`Response larger than ${limit} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  });
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * Buffered request with redirect following and content decoding. Used for
 * pages we rewrite, and for the tunnel's own health checks.
 */
async function fetch(urlString, options = {}) {
  const { maxRedirects = 5, onRedirect = null } = options;
  let current = urlString;
  let method = options.method || 'GET';
  let body = options.body || null;
  let headers = { ...(options.headers || {}) };
  const chain = [];

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await send(current, { ...options, method, headers, body });
    const status = res.statusCode;

    if (REDIRECT_CODES.has(status) && res.headers.location && hop < maxRedirects) {
      res.resume();
      const next = new URL(res.headers.location, current).href;
      chain.push({ from: current, to: next, status });
      if (onRedirect) onRedirect({ from: current, to: next, status, headers: res.headers });
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        method = 'GET';
        body = null;
        delete headers['content-length'];
        delete headers['content-type'];
      }
      if (new URL(next).host !== new URL(current).host) delete headers.cookie;
      current = next;
      continue;
    }

    const raw = await readBody(res, options.maxBytes);
    let decoded = raw;
    let decodeError = null;
    try {
      decoded = decompress(raw, res.headers['content-encoding']);
    } catch (err) {
      decodeError = err;
    }
    return {
      url: current,
      status,
      statusMessage: res.statusMessage,
      headers: res.headers,
      body: decoded,
      raw,
      redirects: chain,
      decodeError,
    };
  }

  throw new Error(`Too many redirects starting at ${urlString}`);
}

module.exports = { send, fetch, readBody, decompress, stripHopByHop, HOP_BY_HOP };
