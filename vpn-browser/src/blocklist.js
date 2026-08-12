'use strict';

/**
 * Domain-suffix blocklist for ad, tracking and fingerprinting endpoints.
 *
 * Kept as data rather than a downloaded list so the browser works offline and
 * so nothing external can change what your traffic does. Matching is on the
 * registrable suffix, i.e. blocking `doubleclick.net` also blocks
 * `stats.g.doubleclick.net`.
 */
const TRACKER_DOMAINS = [
  // Advertising exchanges and networks
  'doubleclick.net',
  'googleadservices.com',
  'googlesyndication.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'partner.googleadservices.com',
  'adnxs.com',
  'adsrvr.org',
  'advertising.com',
  'adform.net',
  'adroll.com',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'smartadserver.com',
  'sharethrough.com',
  'teads.tv',
  'indexww.com',
  'casalemedia.com',
  '33across.com',
  'bidswitch.net',
  'yieldmo.com',
  'zemanta.com',
  'media.net',
  'revcontent.com',
  'mgid.com',
  'popads.net',
  'propellerads.com',
  'exoclick.com',
  'trafficjunky.net',
  'adcolony.com',
  'applovin.com',
  'unityads.unity3d.com',
  'inmobi.com',
  'chartboost.com',
  'vungle.com',
  'moatads.com',
  'serving-sys.com',
  'flashtalking.com',
  'everesttech.net',
  'demdex.net',
  'omtrdc.net',
  '2o7.net',
  'adobedtm.com',

  // Analytics and product telemetry
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'googletagservices.com',
  'scorecardresearch.com',
  'quantserve.com',
  'quantcount.com',
  'chartbeat.com',
  'chartbeat.net',
  'parsely.com',
  'newrelic.com',
  'nr-data.net',
  'segment.com',
  'segment.io',
  'mixpanel.com',
  'amplitude.com',
  'heapanalytics.com',
  'fullstory.com',
  'hotjar.com',
  'hotjar.io',
  'mouseflow.com',
  'crazyegg.com',
  'luckyorange.com',
  'inspectlet.com',
  'clarity.ms',
  'statcounter.com',
  'sitemeter.com',
  'histats.com',
  'kissmetrics.com',
  'kissmetrics.io',
  'optimizely.com',
  'vwo.com',
  'visualwebsiteoptimizer.com',
  'branch.io',
  'appsflyer.com',
  'adjust.com',
  'kochava.com',
  'singular.net',
  'tune.com',
  'mparticle.com',
  'braze.com',
  'appboy.com',
  'iterable.com',
  'customer.io',
  'klaviyo.com',
  'mailchimp.com',
  'list-manage.com',
  'hubspot.com',
  'hs-analytics.net',
  'hsforms.net',
  'marketo.net',
  'mktoresp.com',
  'pardot.com',
  'drift.com',
  'intercom.io',
  'intercomcdn.com',

  // Social widgets and pixels
  'connect.facebook.net',
  'facebook.net',
  'fbcdn-photos-a.akamaihd.net',
  'pixel.facebook.com',
  'ads-twitter.com',
  'analytics.twitter.com',
  'static.ads-twitter.com',
  't.co',
  'ads.linkedin.com',
  'px.ads.linkedin.com',
  'snap.licdn.com',
  'analytics.tiktok.com',
  'ads.tiktok.com',
  'business-api.tiktok.com',
  'ads.pinterest.com',
  'ct.pinterest.com',
  'sc-static.net',
  'tr.snapchat.com',
  'ads.reddit.com',
  'redditstatic.com/ads',
  'ads.yahoo.com',
  'analytics.yahoo.com',
  'bat.bing.com',
  'ads.microsoft.com',

  // Error/session capture and fingerprinting
  'sentry.io',
  'bugsnag.com',
  'rollbar.com',
  'raygun.io',
  'logrocket.com',
  'logrocket.io',
  'smartlook.com',
  'fingerprintjs.com',
  'fpjs.io',
  'fingerprint.com',
  'deviceatlas.com',
  'perimeterx.net',
  'px-cdn.net',
  'datadoghq.com',
  'browser-intake-datadoghq.com',

  // Consent walls / data brokers
  'onetrust.com',
  'cookielaw.org',
  'trustarc.com',
  'quantcast.mgr.consensu.org',
  'privacy-mgmt.com',
  'sourcepoint.com',
  'liveramp.com',
  'rlcdn.com',
  'crwdcntrl.net',
  'lotame.com',
  'bluekai.com',
  'agkn.com',
  'exelator.com',
  'tapad.com',
  'id5-sync.com',
  'zeotap.com',
  'nielsen.com',
  'imrworldwide.com',
];

/** URL substrings that are almost always advertising or beacon endpoints. */
const PATH_PATTERNS = [
  '/pagead/',
  '/adsbygoogle',
  '/ad_status.js',
  '/analytics.js',
  '/gtag/js',
  '/gtm.js',
  '/fbevents.js',
  '/collect?',
  '/beacon?',
  '/track/pixel',
  '/tracking-pixel',
  '/telemetry/',
];

function normaliseHost(host) {
  return String(host || '')
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/:\d+$/, '');
}

class Blocklist {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.domains = new Set();
    this.allow = new Set();
    this.paths = [...PATH_PATTERNS];
    this.hits = new Map();
    this.totalBlocked = 0;
    for (const domain of TRACKER_DOMAINS) this.add(domain);
    for (const domain of options.extraDomains || []) this.add(domain);
    for (const domain of options.allowDomains || []) this.allowDomain(domain);
  }

  add(domain) {
    const clean = normaliseHost(domain);
    if (clean) this.domains.add(clean);
    return this;
  }

  allowDomain(domain) {
    const clean = normaliseHost(domain);
    if (clean) this.allow.add(clean);
    return this;
  }

  /** True when `host` equals or is a subdomain of a listed domain. */
  matchHost(host) {
    const clean = normaliseHost(host);
    if (!clean) return null;
    const labels = clean.split('.');
    for (let i = 0; i < labels.length; i += 1) {
      const candidate = labels.slice(i).join('.');
      if (this.allow.has(candidate)) return null;
      if (this.domains.has(candidate)) return candidate;
    }
    return null;
  }

  /**
   * Decide whether a request should be dropped.
   * Returns null to allow, or { reason, rule } to block.
   */
  check(urlOrHost, { isHost = false } = {}) {
    if (!this.enabled) return null;

    let host = urlOrHost;
    let path = '';
    if (!isHost) {
      try {
        const url = new URL(urlOrHost);
        host = url.hostname;
        path = `${url.pathname}${url.search}`;
      } catch {
        host = urlOrHost;
      }
    }

    const domainRule = this.matchHost(host);
    if (domainRule) return this._record({ reason: 'tracker domain', rule: domainRule, host });

    if (path && !this.allow.has(normaliseHost(host))) {
      for (const pattern of this.paths) {
        if (path.includes(pattern)) {
          return this._record({ reason: 'tracking endpoint', rule: pattern, host });
        }
      }
    }
    return null;
  }

  _record(result) {
    this.totalBlocked += 1;
    this.hits.set(result.rule, (this.hits.get(result.rule) || 0) + 1);
    return result;
  }

  top(limit = 10) {
    return [...this.hits.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([rule, count]) => ({ rule, count }));
  }

  reset() {
    this.hits.clear();
    this.totalBlocked = 0;
  }

  get size() {
    return this.domains.size;
  }
}

module.exports = { Blocklist, TRACKER_DOMAINS, PATH_PATTERNS, normaliseHost };
