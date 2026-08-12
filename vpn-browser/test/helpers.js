'use strict';

const http = require('http');
const net = require('net');

/**
 * Test doubles: a small origin site, a real SOCKS5 proxy and a real HTTP
 * CONNECT proxy. Running the browser against these proves the tunnel code
 * speaks the actual wire protocols rather than a mock of them.
 */

function listen(server, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

async function startOrigin() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url, method: req.method, headers: req.headers });
    const url = new URL(req.url, 'http://origin.test');

    if (url.pathname === '/ip') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ip: '203.0.113.7', country: 'Testland' }));
      return;
    }
    if (url.pathname === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end('body { background: url("/bg.png") no-repeat; }\n@import "/more.css";');
      return;
    }
    if (url.pathname === '/set-cookie') {
      res.writeHead(200, {
        'content-type': 'text/html',
        'set-cookie': ['sid=abc123; Path=/; HttpOnly', 'theme=dark; Path=/'],
      });
      res.end('<html><head></head><body>cookie set</body></html>');
      return;
    }
    if (url.pathname === '/show-cookie') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`cookie:${req.headers.cookie || 'none'}`);
      return;
    }
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: '/target' });
      res.end();
      return;
    }
    if (url.pathname === '/target') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>arrived</body></html>');
      return;
    }
    if (url.pathname === '/echo-ua') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(String(req.headers['user-agent'] || ''));
      return;
    }
    if (url.pathname === '/post') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`posted:${body}`);
      });
      return;
    }
    if (url.pathname === '/frame-protected') {
      res.writeHead(200, {
        'content-type': 'text/html',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'",
      });
      res.end('<html><head></head><body>protected</body></html>');
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html><head>
<base href="/app/">
<link rel="stylesheet" href="theme.css">
<meta http-equiv="content-security-policy" content="default-src 'none'">
</head>
<body>
  <a href="/about">About</a>
  <a href="https://elsewhere.test/page">Elsewhere</a>
  <img src="pic.png" srcset="pic.png 1x, pic2x.png 2x" integrity="sha384-xyz">
  <form action="/search"><input name="q"></form>
  <form method="post"><input name="body"></form>
  <div style="background:url('/inline.png')"></div>
  <script>var s = '<a href="/not-a-link">';</script>
</body></html>`);
  });

  const port = await listen(server);
  return { server, port, hits, origin: `http://127.0.0.1:${port}`, close: () => server.close() };
}

/** Minimal but real RFC 1928 SOCKS5 server. */
async function startSocks5({ username = null, password = null } = {}) {
  const connections = [];
  const server = net.createServer((socket) => {
    let stage = 'greeting';
    let buffer = Buffer.alloc(0);

    socket.on('error', () => socket.destroy());
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      if (stage === 'greeting') {
        if (buffer.length < 2) return;
        const count = buffer[1];
        if (buffer.length < 2 + count) return;
        const methods = [...buffer.subarray(2, 2 + count)];
        buffer = buffer.subarray(2 + count);
        if (username) {
          if (!methods.includes(0x02)) {
            socket.end(Buffer.from([0x05, 0xff]));
            return;
          }
          socket.write(Buffer.from([0x05, 0x02]));
          stage = 'auth';
        } else {
          socket.write(Buffer.from([0x05, 0x00]));
          stage = 'request';
        }
      }

      if (stage === 'auth') {
        if (buffer.length < 2) return;
        const ulen = buffer[1];
        if (buffer.length < 2 + ulen + 1) return;
        const plen = buffer[2 + ulen];
        if (buffer.length < 3 + ulen + plen) return;
        const user = buffer.subarray(2, 2 + ulen).toString();
        const pass = buffer.subarray(3 + ulen, 3 + ulen + plen).toString();
        buffer = buffer.subarray(3 + ulen + plen);
        if (user !== username || pass !== password) {
          socket.end(Buffer.from([0x01, 0x01]));
          return;
        }
        socket.write(Buffer.from([0x01, 0x00]));
        stage = 'request';
      }

      if (stage === 'request') {
        if (buffer.length < 5) return;
        const atyp = buffer[3];
        let host;
        let offset;
        if (atyp === 0x01) {
          if (buffer.length < 10) return;
          host = [...buffer.subarray(4, 8)].join('.');
          offset = 8;
        } else if (atyp === 0x03) {
          const len = buffer[4];
          if (buffer.length < 5 + len + 2) return;
          host = buffer.subarray(5, 5 + len).toString();
          offset = 5 + len;
        } else {
          socket.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          return;
        }
        const port = buffer.readUInt16BE(offset);
        const head = buffer.subarray(offset + 2);
        buffer = Buffer.alloc(0);
        stage = 'piping';
        connections.push({ host, port, atyp });

        const upstream = net.connect(port, host === '0.0.0.0' ? '127.0.0.1' : host, () => {
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (head.length) upstream.write(head);
          upstream.pipe(socket);
          socket.pipe(upstream);
        });
        upstream.on('error', () => {
          if (socket.writable) socket.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        });
      }
    });
  });

  const port = await listen(server);
  return { server, port, connections, url: `socks5://127.0.0.1:${port}`, close: () => server.close() };
}

/** Real HTTP proxy supporting CONNECT and absolute-form requests. */
async function startHttpProxy() {
  const connects = [];
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    let target;
    try {
      target = new URL(req.url);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const proxyReq = http.request(
      {
        host: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => res.writeHead(502).end());
    req.pipe(proxyReq);
  });

  server.on('connect', (req, clientSocket, head) => {
    const [host, port] = req.url.split(':');
    connects.push({ host, port: Number(port) });
    const upstream = net.connect(Number(port), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });

  const port = await listen(server);
  return { server, port, connects, requests, url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

/** Tiny HTTP client used by tests (never routed through the app). */
function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      {
        host: options.proxyHost || target.hostname,
        port: options.proxyPort || target.port,
        path: options.absolute ? url : target.pathname + target.search,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

/** Perform a CONNECT through a proxy and return the raw socket. */
function connectThrough({ proxyHost, proxyPort, target }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(proxyPort, proxyHost, () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    });
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('latin1');
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      socket.removeListener('data', onData);
      resolve({ socket, head: buffer.slice(0, end), status: Number((buffer.match(/\s(\d{3})\s/) || [])[1]) });
    };
    socket.on('data', onData);
    socket.on('error', reject);
    setTimeout(() => reject(new Error('CONNECT timed out')), 8000).unref();
  });
}

module.exports = { startOrigin, startSocks5, startHttpProxy, request, connectThrough, listen };
