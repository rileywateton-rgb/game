'use strict';

const net = require('net');
const tls = require('tls');
const socks5 = require('./socks5');

const HOP_TIMEOUT_DEFAULT = 15000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function tcpConnect({ host, port, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const fail = (err) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error(`Timed out connecting to ${host}:${port}`)));
    socket.once('connect', () => {
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.once('error', (err) => fail(new Error(`${err.code || 'ERR'} connecting to ${host}:${port}`)));
  });
}

function tlsUpgrade(socket, servername, timeoutMs) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername, ALPNProtocols: ['http/1.1'] });
    const timer = setTimeout(() => {
      secure.destroy();
      reject(new Error(`TLS handshake with ${servername} timed out`));
    }, timeoutMs);
    secure.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(secure);
    });
    secure.once('error', (err) => {
      clearTimeout(timer);
      secure.destroy();
      reject(err);
    });
  });
}

/** Issue an HTTP CONNECT on an open socket and wait for the 2xx reply. */
function httpConnect(socket, { host, port, username, password, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const target = net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
    const lines = [`CONNECT ${target} HTTP/1.1`, `Host: ${target}`, 'Proxy-Connection: keep-alive'];
    if (username) {
      const token = Buffer.from(`${username}:${password || ''}`).toString('base64');
      lines.push(`Proxy-Authorization: Basic ${token}`);
    }
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);

    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => cleanup(new Error('CONNECT request timed out')), timeoutMs);

    function cleanup(err) {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
      if (err) {
        socket.destroy();
        reject(err);
      }
    }
    function onError(err) {
      cleanup(err);
    }
    function onClose() {
      cleanup(new Error('Proxy closed the connection during CONNECT'));
    }
    function onData(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) {
        if (buffer.length > 64 * 1024) cleanup(new Error('CONNECT reply headers too large'));
        return;
      }
      const head = buffer.subarray(0, end).toString('latin1');
      const status = Number((head.split('\r\n')[0].match(/\s(\d{3})\s?/) || [])[1]);
      if (!(status >= 200 && status < 300)) {
        cleanup(new Error(`Proxy refused CONNECT: ${head.split('\r\n')[0] || 'no status line'}`));
        return;
      }
      const leftover = buffer.subarray(end + 4);
      cleanup(null);
      if (leftover.length) socket.unshift(leftover);
      resolve(socket);
    }

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
  });
}

/**
 * Open a raw TCP stream to host:port through the configured upstream.
 *
 * Every byte the browser sends leaves through this one function, which is why
 * the kill switch can be enforced by simply refusing to call it.
 */
async function dial({ host, port, upstream, resolver, timeoutMs = HOP_TIMEOUT_DEFAULT }) {
  const kind = upstream ? upstream.kind : 'direct';

  if (kind === 'direct') {
    let addresses = [host];
    if (resolver) {
      const result = await resolver.resolve(host);
      addresses = result.addresses.length ? result.addresses : [host];
    }
    let lastError = null;
    for (const address of addresses.slice(0, 3)) {
      try {
        return await tcpConnect({ host: address, port, timeoutMs });
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error(`Could not reach ${host}:${port}`);
  }

  // Reach the proxy itself. Its own address is resolved the same private way.
  let proxyHost = upstream.host;
  if (resolver && !net.isIP(proxyHost)) {
    try {
      const result = await resolver.resolve(proxyHost);
      if (result.addresses.length) proxyHost = result.addresses[0];
    } catch {
      /* fall through and let the OS try */
    }
  }

  let socket = await tcpConnect({ host: proxyHost, port: upstream.port, timeoutMs });

  if (kind === 'https') {
    socket = await tlsUpgrade(socket, upstream.host, timeoutMs);
  }

  if (kind === 'socks5') {
    return withTimeout(
      socks5.handshake(socket, {
        host,
        port,
        username: upstream.username,
        password: upstream.password,
      }),
      timeoutMs,
      `SOCKS5 handshake with ${upstream.host}:${upstream.port} timed out`
    ).catch((err) => {
      socket.destroy();
      throw err;
    });
  }

  return httpConnect(socket, {
    host,
    port,
    username: upstream.username,
    password: upstream.password,
    timeoutMs,
  });
}

module.exports = { dial, tcpConnect, httpConnect, tlsUpgrade, withTimeout };
