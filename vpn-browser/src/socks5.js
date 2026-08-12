'use strict';

const net = require('net');

// RFC 1928 / RFC 1929 client. Implemented directly so the browser has no
// third-party dependencies in the path that carries your traffic.
const VERSION = 0x05;
const AUTH_NONE = 0x00;
const AUTH_USERPASS = 0x02;
const AUTH_NO_ACCEPTABLE = 0xff;
const CMD_CONNECT = 0x01;
const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;

const REPLY_MESSAGES = {
  0x00: 'succeeded',
  0x01: 'general SOCKS server failure',
  0x02: 'connection not allowed by ruleset',
  0x03: 'network unreachable',
  0x04: 'host unreachable',
  0x05: 'connection refused',
  0x06: 'TTL expired',
  0x07: 'command not supported',
  0x08: 'address type not supported',
};

/**
 * Reads an exact number of bytes from a socket, buffering partial chunks.
 * SOCKS replies are tiny but TCP is a stream, so short reads are real.
 */
function createReader(socket) {
  let buffer = Buffer.alloc(0);
  let waiting = null;

  const pump = () => {
    if (!waiting) return;
    if (buffer.length < waiting.n) return;
    const { n, resolve } = waiting;
    waiting = null;
    const out = buffer.subarray(0, n);
    buffer = buffer.subarray(n);
    resolve(out);
  };

  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    pump();
  };
  const onEnd = () => {
    if (waiting) {
      const { reject } = waiting;
      waiting = null;
      reject(new Error('SOCKS5 proxy closed the connection unexpectedly'));
    }
  };

  socket.on('data', onData);
  socket.once('end', onEnd);
  socket.once('close', onEnd);

  return {
    read(n) {
      return new Promise((resolve, reject) => {
        waiting = { n, resolve, reject };
        pump();
      });
    },
    // Hand the socket back to normal streaming mode, replaying leftovers.
    release() {
      socket.removeListener('data', onData);
      socket.removeListener('end', onEnd);
      socket.removeListener('close', onEnd);
      if (buffer.length) socket.unshift(buffer);
      buffer = Buffer.alloc(0);
    },
  };
}

function encodeTarget(host, port) {
  let addr;
  if (net.isIPv4(host)) {
    addr = Buffer.concat([Buffer.from([ATYP_IPV4]), Buffer.from(host.split('.').map(Number))]);
  } else if (net.isIPv6(host)) {
    const parts = expandIPv6(host);
    addr = Buffer.concat([Buffer.from([ATYP_IPV6]), parts]);
  } else {
    const name = Buffer.from(host, 'utf8');
    if (name.length > 255) throw new Error(`Hostname too long for SOCKS5: ${host}`);
    addr = Buffer.concat([Buffer.from([ATYP_DOMAIN, name.length]), name]);
  }
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port, 0);
  return Buffer.concat([addr, portBuf]);
}

function expandIPv6(host) {
  const out = Buffer.alloc(16);
  const [head, tail = ''] = host.split('::');
  const headGroups = head ? head.split(':').filter(Boolean) : [];
  const tailGroups = tail ? tail.split(':').filter(Boolean) : [];
  const groups = [...headGroups];
  const missing = 8 - headGroups.length - tailGroups.length;
  for (let i = 0; i < missing; i += 1) groups.push('0');
  groups.push(...tailGroups);
  groups.slice(0, 8).forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return out;
}

/**
 * Perform a SOCKS5 CONNECT on an already-open socket.
 * Hostnames are sent as-is (socks5h behaviour) so DNS resolves at the exit
 * node — resolving locally would leak every site you visit to your ISP.
 */
async function handshake(socket, { host, port, username, password }) {
  const reader = createReader(socket);
  try {
    const methods = username ? [AUTH_NONE, AUTH_USERPASS] : [AUTH_NONE];
    socket.write(Buffer.from([VERSION, methods.length, ...methods]));

    const greeting = await reader.read(2);
    if (greeting[0] !== VERSION) {
      throw new Error(`Not a SOCKS5 proxy (version byte 0x${greeting[0].toString(16)})`);
    }
    if (greeting[1] === AUTH_NO_ACCEPTABLE) {
      throw new Error('SOCKS5 proxy rejected all offered authentication methods');
    }

    if (greeting[1] === AUTH_USERPASS) {
      if (!username) throw new Error('SOCKS5 proxy requires a username and password');
      const u = Buffer.from(username, 'utf8');
      const p = Buffer.from(password || '', 'utf8');
      if (u.length > 255 || p.length > 255) throw new Error('SOCKS5 credentials too long');
      socket.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
      const authReply = await reader.read(2);
      if (authReply[1] !== 0x00) throw new Error('SOCKS5 authentication failed');
    } else if (greeting[1] !== AUTH_NONE) {
      throw new Error(`Unsupported SOCKS5 auth method 0x${greeting[1].toString(16)}`);
    }

    socket.write(
      Buffer.concat([Buffer.from([VERSION, CMD_CONNECT, 0x00]), encodeTarget(host, port)])
    );

    const head = await reader.read(4);
    if (head[1] !== 0x00) {
      throw new Error(`SOCKS5 connect failed: ${REPLY_MESSAGES[head[1]] || `code ${head[1]}`}`);
    }
    // Drain the bound address so the stream starts at the payload.
    if (head[3] === ATYP_IPV4) await reader.read(4 + 2);
    else if (head[3] === ATYP_IPV6) await reader.read(16 + 2);
    else if (head[3] === ATYP_DOMAIN) {
      const len = await reader.read(1);
      await reader.read(len[0] + 2);
    } else {
      throw new Error(`SOCKS5 reply used unknown address type ${head[3]}`);
    }
  } finally {
    reader.release();
  }
  return socket;
}

module.exports = { handshake, encodeTarget, expandIPv6, createReader, REPLY_MESSAGES };
