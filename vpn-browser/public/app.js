/* VPN Private Browser — shell UI: tabs, navigation and the tunnel panel. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var PREFIX = '/p/';
  var HOME = 'about:home';

  var state = { tunnel: null, settings: null, locations: [], blocklist: null, session: null, proxy: null };
  var tabs = [];
  var activeId = null;
  var nextId = 1;
  var lastEventId = 0;

  /* ------------------------------------------------------------ helpers */

  function encodeTarget(url) {
    var bytes = new TextEncoder().encode(url);
    var binary = '';
    for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return PREFIX + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function api(path, options) {
    return fetch('/api/' + path, Object.assign({ headers: { 'content-type': 'application/json' } }, options))
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) throw new Error(data.error || res.statusText);
          return data;
        });
      });
  }

  function toast(message, kind) {
    var node = document.createElement('div');
    node.className = 'toast' + (kind ? ' ' + kind : '');
    node.textContent = message;
    $('toasts').appendChild(node);
    setTimeout(function () {
      node.style.opacity = '0';
      setTimeout(function () { node.remove(); }, 300);
    }, 3600);
  }

  function prettyUrl(url) {
    if (!url || url === HOME) return '';
    try {
      var parsed = new URL(url);
      return parsed.host + (parsed.pathname === '/' ? '' : parsed.pathname) + parsed.search;
    } catch (err) {
      return url;
    }
  }

  function hostOf(url) {
    try { return new URL(url).host; } catch (err) { return url; }
  }

  function bytes(n) {
    if (!n) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + units[i];
  }

  function duration(ms) {
    if (!ms) return '—';
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    return (h ? h + 'h ' : '') + m + 'm ' + (s % 60) + 's';
  }

  /* --------------------------------------------------------------- tabs */

  function activeTab() {
    return tabs.find(function (t) { return t.id === activeId; }) || null;
  }

  function newTab(url, focus) {
    var tab = {
      id: nextId++,
      title: 'New tab',
      url: url || HOME,
      history: [],
      index: -1,
      loading: false,
      frame: null,
      programmatic: false,
    };
    tabs.push(tab);

    var frame = document.createElement('iframe');
    // allow-top-navigation is deliberately absent: a proxied page must not be
    // able to steer the shell window somewhere outside the tunnel.
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-same-origin allow-popups allow-modals allow-downloads'
    );
    frame.setAttribute('title', 'Browsing frame');
    frame.addEventListener('load', function () {
      tab.loading = false;
      renderTabs();
      updateLoadbar();
    });
    tab.frame = frame;
    $('frames').appendChild(frame);

    if (focus !== false) select(tab.id);
    if (url && url !== HOME) navigate(url, tab);
    else renderTabs();
    return tab;
  }

  function closeTab(id) {
    var index = tabs.findIndex(function (t) { return t.id === id; });
    if (index === -1) return;
    var tab = tabs[index];
    if (tab.frame) tab.frame.remove();
    tabs.splice(index, 1);
    if (!tabs.length) {
      newTab(HOME);
      return;
    }
    if (activeId === id) select(tabs[Math.max(0, index - 1)].id);
    renderTabs();
  }

  function select(id) {
    activeId = id;
    tabs.forEach(function (tab) {
      if (tab.frame) tab.frame.classList.toggle('active', tab.id === id);
    });
    var tab = activeTab();
    if (tab) {
      $('omni').value = tab.url === HOME ? '' : tab.url;
      $('startpage').classList.toggle('visible', tab.url === HOME);
      updateSecurityBadge(tab.url);
    }
    renderTabs();
    updateNavButtons();
    updateLoadbar();
  }

  function renderTabs() {
    var strip = $('tabs');
    strip.innerHTML = '';
    tabs.forEach(function (tab) {
      var node = document.createElement('div');
      node.className = 'tab' + (tab.id === activeId ? ' active' : '');
      node.setAttribute('role', 'button');

      if (tab.loading) {
        var spinner = document.createElement('div');
        spinner.className = 'spinner';
        node.appendChild(spinner);
      }

      var label = document.createElement('span');
      label.className = 'label';
      label.textContent = tab.title || prettyUrl(tab.url) || 'New tab';
      label.title = tab.url === HOME ? 'Start page' : tab.url;
      node.appendChild(label);

      var close = document.createElement('button');
      close.className = 'close';
      close.textContent = '×';
      close.title = 'Close tab';
      close.addEventListener('click', function (event) {
        event.stopPropagation();
        closeTab(tab.id);
      });
      node.appendChild(close);

      node.addEventListener('click', function () { select(tab.id); });
      node.addEventListener('auxclick', function (event) {
        if (event.button === 1) closeTab(tab.id);
      });
      strip.appendChild(node);
    });
  }

  function updateNavButtons() {
    var tab = activeTab();
    $('back').disabled = !tab || tab.index <= 0;
    $('forward').disabled = !tab || !tab.history.length || tab.index >= tab.history.length - 1;
  }

  function updateLoadbar() {
    var tab = activeTab();
    var bar = $('loadbar');
    if (tab && tab.loading) {
      bar.classList.add('active');
      bar.style.width = '70%';
    } else {
      bar.style.width = '100%';
      setTimeout(function () {
        bar.classList.remove('active');
        bar.style.width = '0';
      }, 260);
    }
  }

  function updateSecurityBadge(url) {
    var badge = $('omniBadge');
    var secure = /^https:/i.test(url || '');
    badge.classList.toggle('insecure', !!url && url !== HOME && !secure);
    badge.title = url === HOME || !url
      ? 'Start page'
      : secure
        ? 'Encrypted, and carried through the tunnel'
        : 'This site is not using HTTPS — the tunnel still hides it from your network';
  }

  /* --------------------------------------------------------- navigation */

  function navigate(url, tabOverride, options) {
    var tab = tabOverride || activeTab();
    if (!tab) return;
    var opts = options || {};

    if (url === HOME) {
      tab.url = HOME;
      tab.title = 'Start page';
      tab.loading = false;
      if (!opts.fromHistory) pushHistory(tab, HOME);
      if (tab.frame) tab.frame.src = 'about:blank';
      if (tab.id === activeId) {
        $('startpage').classList.add('visible');
        $('omni').value = '';
        updateSecurityBadge(HOME);
      }
      renderTabs();
      updateNavButtons();
      return;
    }

    tab.url = url;
    tab.loading = true;
    tab.programmatic = true;
    if (!opts.fromHistory) pushHistory(tab, url);
    if (tab.id === activeId) {
      $('startpage').classList.remove('visible');
      $('omni').value = url;
      updateSecurityBadge(url);
      updateLoadbar();
    }
    renderTabs();
    updateNavButtons();

    var path = encodeTarget(url);
    if (tab.frame) {
      // replace() keeps the real browser's history out of our way; the shell
      // owns back/forward so that every entry stays inside the tunnel.
      try {
        tab.frame.contentWindow.location.replace(path);
      } catch (err) {
        tab.frame.src = path;
      }
    }
  }

  function pushHistory(tab, url) {
    if (tab.history[tab.index] === url) return;
    tab.history = tab.history.slice(0, tab.index + 1);
    tab.history.push(url);
    tab.index = tab.history.length - 1;
    if (tab.history.length > 100) {
      tab.history.shift();
      tab.index -= 1;
    }
  }

  function goBack() {
    var tab = activeTab();
    if (!tab || tab.index <= 0) return;
    tab.index -= 1;
    navigate(tab.history[tab.index], tab, { fromHistory: true });
  }

  function goForward() {
    var tab = activeTab();
    if (!tab || tab.index >= tab.history.length - 1) return;
    tab.index += 1;
    navigate(tab.history[tab.index], tab, { fromHistory: true });
  }

  function go(input) {
    var value = String(input || '').trim();
    if (!value) return;
    if (value === HOME || value === 'about:blank') {
      navigate(HOME);
      return;
    }
    api('resolve?q=' + encodeURIComponent(value))
      .then(function (data) { navigate(data.url); })
      .catch(function (err) { toast(err.message, 'bad'); });
  }

  /* --------------------------------------------- messages from the page */

  window.addEventListener('message', function (event) {
    if (event.origin !== location.origin) return;
    var data = event.data;
    if (!data || !data.vpn) return;

    var tab = tabs.find(function (t) { return t.frame && t.frame.contentWindow === event.source; });

    if (data.type === 'vpn:location' && tab) {
      tab.url = data.url;
      tab.title = data.title || prettyUrl(data.url);
      tab.loading = false;
      if (tab.programmatic && tab.history[tab.index] &&
          hostOf(tab.history[tab.index]) === hostOf(data.url)) {
        tab.history[tab.index] = data.url;
        tab.programmatic = false;
      } else {
        pushHistory(tab, data.url);
      }
      if (tab.id === activeId) {
        $('omni').value = data.url;
        updateSecurityBadge(data.url);
        updateLoadbar();
      }
      renderTabs();
      updateNavButtons();
    } else if (data.type === 'vpn:open') {
      newTab(data.url, true);
    } else if (data.type === 'vpn:blocked') {
      toast('Blocked: ' + (data.reason || 'tracker'), 'bad');
    }
  });

  /* -------------------------------------------------------- tunnel panel */

  function openPanel(open) {
    $('panel').classList.toggle('open', open);
    $('panel').setAttribute('aria-hidden', String(!open));
    $('scrim').classList.toggle('show', open);
    if (open) refreshState();
  }

  function stateLabel(tunnel) {
    if (!tunnel) return 'Unknown';
    if (tunnel.state === 'connected') return tunnel.masking ? 'Protected' : 'Not masked';
    return {
      connecting: 'Connecting…',
      disconnected: 'Not connected',
      error: 'Tunnel down',
    }[tunnel.state] || tunnel.state;
  }

  function renderState() {
    var tunnel = state.tunnel;
    if (!tunnel) return;

    var dot = $('vpnDot');
    dot.className = 'dot ' + (tunnel.state === 'connected' && !tunnel.masking ? 'connecting' : tunnel.state);
    $('vpnLabel').textContent =
      tunnel.state === 'connected'
        ? (tunnel.location ? tunnel.location.flag + ' ' + tunnel.location.name : 'Protected')
        : stateLabel(tunnel);

    $('stateText').textContent = stateLabel(tunnel);
    $('stateSub').textContent =
      tunnel.state === 'connected'
        ? tunnel.masking
          ? 'All traffic is tunnelled' + (tunnel.location ? ' via ' + tunnel.location.name : '')
          : 'Working, but this location has no tunnel — sites still see your real IP'
        : tunnel.lastError || (tunnel.killSwitch ? 'Kill switch is blocking all traffic' : 'Traffic is not protected');

    $('exitIp').textContent = tunnel.exitIp || '—';
    $('realIp').textContent = tunnel.baselineIp || '—';
    $('uptime').textContent = tunnel.state === 'connected' ? duration(tunnel.uptimeMs) : '—';
    $('dataUsed').textContent = bytes((tunnel.stats.bytesUp || 0) + (tunnel.stats.bytesDown || 0));

    var connect = $('connectBtn');
    connect.textContent = tunnel.state === 'connected' ? 'Disconnect' : 'Connect';
    connect.classList.toggle('on', tunnel.state === 'connected');
    connect.disabled = tunnel.state === 'connecting';

    $('blockedCount').textContent = state.blocklist ? state.blocklist.blocked : 0;
    $('blockCountLabel').textContent = state.blocklist
      ? state.blocklist.size + ' domains · ' + state.blocklist.blocked + ' blocked'
      : 'Built-in list';

    if (state.session) {
      $('sessCookies').textContent = state.session.cookies;
      $('sessRequests').textContent = state.session.requests;
      $('sessBlocked').textContent = state.session.blocked;
    }

    if (state.proxy) {
      $('proxyAddr').textContent = state.proxy.host + ':' + state.proxy.port;
      var s = state.proxy.stats;
      $('proxyStats').textContent = s
        ? s.connects + ' tunnelled connections · ' + s.requests + ' requests · ' + s.blocked + ' blocked'
        : 'Not running';
    }

    var settings = state.settings || {};
    setToggle('killSwitch', settings.killSwitch);
    setToggle('blockTrackers', settings.blockTrackers);
    setToggle('dohEnabled', settings.dohEnabled);
    setToggle('blockWebRTC', settings.privacy && settings.privacy.blockWebRTC);
    setToggle('blockFingerprinting', settings.privacy && settings.privacy.blockFingerprinting);
    setToggle('upgradeToHttps', settings.privacy && settings.privacy.upgradeToHttps);

    renderLocations();
    renderStartPage();
  }

  function setToggle(id, value) {
    var node = $(id);
    if (node && document.activeElement !== node) node.checked = !!value;
  }

  function renderLocations() {
    var host = $('locations');
    host.innerHTML = '';
    (state.locations || []).forEach(function (loc) {
      var node = document.createElement('button');
      node.className = 'loc' + (state.tunnel && state.tunnel.locationId === loc.id ? ' active' : '');
      node.type = 'button';
      node.innerHTML =
        '<span class="flag"></span><span class="meta"><b></b><small></small></span>';
      node.querySelector('.flag').textContent = loc.flag || '📍';
      node.querySelector('b').textContent = loc.name;
      node.querySelector('small').textContent = loc.note || loc.url;
      node.addEventListener('click', function () { connectTo(loc.id); });

      if (['direct', 'tor', 'ssh', 'env'].indexOf(loc.id) === -1) {
        var remove = document.createElement('button');
        remove.className = 'remove';
        remove.textContent = '×';
        remove.title = 'Remove';
        remove.addEventListener('click', function (event) {
          event.stopPropagation();
          api('locations/' + encodeURIComponent(loc.id), { method: 'DELETE' })
            .then(refreshState)
            .catch(function (err) { toast(err.message, 'bad'); });
        });
        node.appendChild(remove);
      }
      host.appendChild(node);
    });
  }

  function renderStartPage() {
    var tunnel = state.tunnel;
    if (!tunnel) return;
    var protectedNow = tunnel.state === 'connected' && tunnel.masking;
    $('startStatus').textContent = protectedNow
      ? 'Tunnelled through ' + (tunnel.location ? tunnel.location.name : 'your tunnel') +
        (tunnel.exitIp ? ' · sites see ' + tunnel.exitIp : '')
      : tunnel.state === 'connected'
        ? 'No tunnel selected · sites see your real IP' + (tunnel.exitIp ? ' (' + tunnel.exitIp + ')' : '')
        : stateLabel(tunnel) + (tunnel.killSwitch ? ' · kill switch is blocking traffic' : '');

    var facts = [
      {
        cls: protectedNow ? 'good' : tunnel.state === 'connected' ? 'warn' : 'bad',
        value: protectedNow ? 'Protected' : stateLabel(tunnel),
        label: tunnel.location ? tunnel.location.name : 'No location',
      },
      { cls: '', value: tunnel.exitIp || '—', label: 'Exit IP seen by sites' },
      {
        cls: state.blocklist && state.blocklist.blocked ? 'good' : '',
        value: state.blocklist ? String(state.blocklist.blocked) : '0',
        label: 'Trackers blocked',
      },
      {
        cls: tunnel.dohEnabled ? 'good' : 'warn',
        value: tunnel.dohEnabled ? 'Encrypted' : 'Plain',
        label: 'DNS lookups',
      },
    ];
    $('startFacts').innerHTML = facts
      .map(function (f) {
        return '<div class="fact ' + f.cls + '"><b>' + f.value + '</b><span>' + f.label + '</span></div>';
      })
      .join('');
  }

  var TILES = [
    { name: 'DuckDuckGo', url: 'https://duckduckgo.com/', glyph: '🦆' },
    { name: 'Wikipedia', url: 'https://en.wikipedia.org/', glyph: '📚' },
    { name: 'Hacker News', url: 'https://news.ycombinator.com/', glyph: '🟠' },
    { name: 'BBC News', url: 'https://www.bbc.co.uk/news', glyph: '📰' },
    { name: 'Reddit', url: 'https://old.reddit.com/', glyph: '👽' },
    { name: 'What is my IP', url: 'https://ifconfig.co/', glyph: '🌍' },
    { name: 'Example', url: 'https://example.com/', glyph: '🧪' },
    { name: 'GitHub', url: 'https://github.com/', glyph: '🐙' },
  ];

  function renderTiles() {
    $('tiles').innerHTML = '';
    TILES.forEach(function (tile) {
      var node = document.createElement('button');
      node.className = 'tile';
      node.type = 'button';
      node.innerHTML = '<span class="glyph"></span><span class="name"></span>';
      node.querySelector('.glyph').textContent = tile.glyph;
      node.querySelector('.name').textContent = tile.name;
      node.addEventListener('click', function () { navigate(tile.url); });
      $('tiles').appendChild(node);
    });
  }

  function renderActivity(events) {
    if (!events || !events.length) return;
    var host = $('activity');
    events.forEach(function (event) {
      lastEventId = Math.max(lastEventId, event.id);
      var node = document.createElement('div');
      node.className = 'act ' + event.kind;
      var time = new Date(event.at).toTimeString().slice(0, 8);
      node.innerHTML = '<time></time><span></span>';
      node.querySelector('time').textContent = time;
      node.querySelector('span').textContent = event.message;
      host.prepend(node);
    });
    while (host.children.length > 80) host.lastChild.remove();
  }

  /* -------------------------------------------------------------- wiring */

  function refreshState() {
    return api('state')
      .then(function (data) {
        state = data;
        renderState();
      })
      .catch(function () { /* server restarting */ });
  }

  function pollEvents() {
    api('events?since=' + lastEventId)
      .then(function (data) { renderActivity(data.events); })
      .catch(function () { /* ignore */ });
  }

  function connectTo(locationId) {
    $('connectBtn').disabled = true;
    api('connect', { method: 'POST', body: JSON.stringify({ locationId: locationId }) })
      .then(function (data) {
        state.tunnel = data.tunnel;
        renderState();
        toast('Connected · exit IP ' + (data.tunnel.exitIp || 'unknown'), 'good');
      })
      .catch(function (err) { toast(err.message, 'bad'); })
      .finally(function () {
        $('connectBtn').disabled = false;
        refreshState();
      });
  }

  function saveSettings(patch) {
    return api('settings', { method: 'POST', body: JSON.stringify(patch) })
      .then(function (data) {
        state = data.state;
        renderState();
      })
      .catch(function (err) { toast(err.message, 'bad'); });
  }

  function bind() {
    $('newTab').addEventListener('click', function () { newTab(HOME); });
    $('back').addEventListener('click', goBack);
    $('forward').addEventListener('click', goForward);
    $('home').addEventListener('click', function () { navigate(HOME); });
    $('reload').addEventListener('click', function () {
      var tab = activeTab();
      if (tab && tab.url !== HOME) navigate(tab.url, tab, { fromHistory: true });
    });

    $('omniForm').addEventListener('submit', function (event) {
      event.preventDefault();
      go($('omni').value);
      $('omni').blur();
    });
    $('omni').addEventListener('focus', function () { this.select(); });

    $('startForm').addEventListener('submit', function (event) {
      event.preventDefault();
      go($('startInput').value);
      $('startInput').value = '';
    });

    $('panelBtn').addEventListener('click', function () { openPanel(!$('panel').classList.contains('open')); });
    $('panelClose').addEventListener('click', function () { openPanel(false); });
    $('scrim').addEventListener('click', function () { openPanel(false); });
    $('vpnPill').addEventListener('click', function () { openPanel(true); });
    $('shieldBtn').addEventListener('click', function () { openPanel(true); });

    $('connectBtn').addEventListener('click', function () {
      if (state.tunnel && state.tunnel.state === 'connected') {
        api('disconnect', { method: 'POST' }).then(refreshState);
      } else {
        connectTo(state.tunnel ? state.tunnel.locationId : 'direct');
      }
    });

    $('leakBtn').addEventListener('click', function () {
      var button = $('leakBtn');
      button.disabled = true;
      button.textContent = 'Testing…';
      $('leakResults').innerHTML = '';
      api('leaktest', { method: 'POST' })
        .then(function (result) {
          $('leakResults').innerHTML = result.checks
            .map(function (check) {
              return (
                '<div class="leak-row ' + (check.ok ? 'ok' : 'no') + '">' +
                '<span class="mark">' + (check.ok ? '✓' : '✕') + '</span>' +
                '<span><b></b><small></small></span></div>'
              );
            })
            .join('');
          var rows = $('leakResults').querySelectorAll('.leak-row');
          result.checks.forEach(function (check, i) {
            rows[i].querySelector('b').textContent = check.name;
            rows[i].querySelector('small').textContent = check.detail;
          });
          refreshState();
        })
        .catch(function (err) { toast(err.message, 'bad'); })
        .finally(function () {
          button.disabled = false;
          button.textContent = 'Run leak test';
        });
    });

    $('wipeBtn').addEventListener('click', function () {
      api('wipe', { method: 'POST' })
        .then(function (data) {
          toast('Wiped ' + data.cookies + ' cookies and ' + data.visited + ' history entries', 'good');
          tabs.slice().forEach(function (tab) { closeTab(tab.id); });
          try { sessionStorage.clear(); } catch (err) { /* ignore */ }
          refreshState();
        })
        .catch(function (err) { toast(err.message, 'bad'); });
    });

    [
      ['killSwitch', function (v) { return { killSwitch: v }; }],
      ['blockTrackers', function (v) { return { blockTrackers: v }; }],
      ['dohEnabled', function (v) { return { dohEnabled: v }; }],
      ['blockWebRTC', function (v) { return { privacy: { blockWebRTC: v } }; }],
      ['blockFingerprinting', function (v) { return { privacy: { blockFingerprinting: v } }; }],
      ['upgradeToHttps', function (v) { return { privacy: { upgradeToHttps: v } }; }],
    ].forEach(function (pair) {
      $(pair[0]).addEventListener('change', function () {
        saveSettings(pair[1](this.checked));
      });
    });

    $('locAdd').addEventListener('click', function () {
      var name = $('locName').value.trim();
      var url = $('locUrl').value.trim();
      $('locError').textContent = '';
      if (!name || !url) {
        $('locError').textContent = 'Both a name and a proxy URL are needed.';
        return;
      }
      api('locations', {
        method: 'POST',
        body: JSON.stringify({ id: name.toLowerCase().replace(/\s+/g, '-'), name: name, url: url }),
      })
        .then(function () {
          $('locName').value = '';
          $('locUrl').value = '';
          toast('Location added', 'good');
          refreshState();
        })
        .catch(function (err) { $('locError').textContent = err.message; });
    });

    $('proxyAddr').addEventListener('click', function () {
      var text = this.textContent;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(function () { toast('Copied ' + text, 'good'); });
      }
    });

    document.addEventListener('keydown', function (event) {
      var meta = event.ctrlKey || event.metaKey;
      if (meta && event.key === 't') { event.preventDefault(); newTab(HOME); }
      else if (meta && event.key === 'w') { event.preventDefault(); if (activeId) closeTab(activeId); }
      else if (meta && (event.key === 'l' || event.key === 'k')) { event.preventDefault(); $('omni').focus(); }
      else if (meta && event.key === 'r') { event.preventDefault(); $('reload').click(); }
      else if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); goBack(); }
      else if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); goForward(); }
      else if (event.key === 'Escape') { openPanel(false); }
    });
  }

  /* ---------------------------------------------------------------- init */

  bind();
  renderTiles();
  newTab(HOME);
  refreshState();
  pollEvents();
  setInterval(refreshState, 3000);
  setInterval(pollEvents, 2500);
})();
