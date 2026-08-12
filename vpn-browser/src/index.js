'use strict';

const configModule = require('./config');
const { Logger } = require('./logger');
const { Tunnel } = require('./tunnel');
const { Blocklist } = require('./blocklist');
const { SessionStore } = require('./sessions');
const { BrowseEngine } = require('./browse');
const { ForwardProxy } = require('./forwardProxy');
const { UiServer } = require('./uiServer');

/**
 * Wire the whole browser together. Everything shares one Tunnel instance, so
 * the built-in browser and the system-wide proxy are governed by the same
 * connection state, the same kill switch and the same blocklist.
 */
function createApp(overrides = {}) {
  const config = configModule.deepMerge(configModule.load(), overrides);
  const logger = new Logger(config.logging);
  const tunnel = new Tunnel(config, logger);
  const blocklist = new Blocklist({ enabled: config.privacy.blockTrackers });
  const sessions = new SessionStore();
  const browser = new BrowseEngine({ config, tunnel, blocklist, logger, sessions });
  const forwardProxy = config.proxy.enabled
    ? new ForwardProxy({ config, tunnel, blocklist, logger })
    : null;
  const ui = new UiServer({ config, tunnel, blocklist, logger, sessions, browser, forwardProxy });

  async function start({ autoConnect = true } = {}) {
    const uiAddress = await ui.listen();
    let proxyAddress = null;
    if (forwardProxy) {
      try {
        proxyAddress = await forwardProxy.listen();
      } catch (err) {
        logger.warn(`Forward proxy could not bind ${config.proxy.host}:${config.proxy.port}: ${err.message}`);
      }
    }

    if (autoConnect) {
      // Connect in the background so the UI is usable immediately; the kill
      // switch keeps traffic blocked until the tunnel actually verifies.
      tunnel.connect(config.tunnel.location).catch((err) => {
        logger.warn(err.message);
      });
    }

    return { uiAddress, proxyAddress };
  }

  async function stop() {
    tunnel.close();
    sessions.close();
    await Promise.all([ui.close(), forwardProxy ? forwardProxy.close() : null]);
  }

  return { config, logger, tunnel, blocklist, sessions, browser, forwardProxy, ui, start, stop };
}

module.exports = { createApp };
