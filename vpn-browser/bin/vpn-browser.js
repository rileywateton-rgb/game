#!/usr/bin/env node
'use strict';

const { createApp } = require('../src/index');
const { CONFIG_FILE } = require('../src/config');

const ARGS = process.argv.slice(2);

function arg(name, fallback = null) {
  const withValue = ARGS.find((a) => a.startsWith(`--${name}=`));
  if (withValue) return withValue.split('=').slice(1).join('=');
  const index = ARGS.indexOf(`--${name}`);
  if (index !== -1 && ARGS[index + 1] && !ARGS[index + 1].startsWith('--')) return ARGS[index + 1];
  if (index !== -1) return true;
  return fallback;
}

function has(name) {
  return ARGS.includes(`--${name}`);
}

if (has('help') || has('h')) {
  process.stdout.write(`
vpn-browser — a private browser with a built-in encrypted tunnel

  npm start                       start with the saved configuration
  npm start -- --location tor     start and connect through a location
  npm start -- --upstream socks5://127.0.0.1:9050
  npm start -- --port 8080 --proxy-port 8888
  npm start -- --no-kill-switch   allow traffic when the tunnel is down
  npm start -- --no-proxy         do not start the system-wide proxy
  npm start -- --no-connect       start disconnected

Config file: ${CONFIG_FILE}
`);
  process.exit(0);
}

const overrides = { ui: {}, proxy: {}, tunnel: {} };
if (arg('port')) overrides.ui.port = Number(arg('port'));
if (arg('host')) overrides.ui.host = String(arg('host'));
if (arg('proxy-port')) overrides.proxy.port = Number(arg('proxy-port'));
if (has('no-proxy')) overrides.proxy.enabled = false;
if (has('no-kill-switch')) overrides.tunnel.killSwitch = false;
if (arg('location')) overrides.tunnel.location = String(arg('location'));

const upstream = arg('upstream');
if (upstream && typeof upstream === 'string') {
  overrides.tunnel.locations = [
    {
      id: 'cli',
      name: 'Command-line upstream',
      country: 'Custom',
      flag: '⚡',
      url: upstream,
      note: `Passed with --upstream ${upstream}`,
    },
  ];
  overrides.tunnel.location = 'cli';
}

const app = createApp(overrides);

app
  .start({ autoConnect: !has('no-connect') })
  .then(({ uiAddress, proxyAddress }) => {
    const uiUrl = `http://${app.config.ui.host}:${uiAddress.port}`;
    const line = '─'.repeat(58);
    process.stdout.write(`\n\x1b[36m${line}\x1b[0m\n`);
    process.stdout.write('  \x1b[1mVPN Private Browser\x1b[0m\n');
    process.stdout.write(`${' '.repeat(2)}Open  \x1b[4m${uiUrl}\x1b[0m\n`);
    if (proxyAddress) {
      process.stdout.write(
        `  Proxy http://${app.config.proxy.host}:${proxyAddress.port}  ` +
          '(set as your system HTTP+HTTPS proxy to tunnel every app)\n'
      );
    }
    process.stdout.write(
      `  Tunnel ${app.config.tunnel.location} · kill switch ${app.config.tunnel.killSwitch ? 'on' : 'off'}\n`
    );
    process.stdout.write(`\x1b[36m${line}\x1b[0m\n\n`);
  })
  .catch((err) => {
    process.stderr.write(`\nCould not start: ${err.message}\n`);
    if (err.code === 'EADDRINUSE') {
      process.stderr.write('Another process is using that port. Try --port 8081.\n');
    }
    process.exit(1);
  });

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write(`\n${signal} received — wiping session and shutting down.\n`);
  await app.stop().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => {
  app.logger.error(`unhandled rejection: ${(err && err.message) || err}`);
});
