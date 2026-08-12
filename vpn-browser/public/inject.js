/*
 * Runtime hooks injected into every proxied page.
 *
 * Rewriting the HTML at the server covers links and markup, but a modern page
 * builds most of its requests in JavaScript. Anything this file misses would
 * be fetched by the real browser straight from the site — bypassing the tunnel
 * and exposing the user's IP — so the goal here is to leave no path from page
 * code to the network that has not been redirected back through the proxy.
 *
 * Every hook is defensive: if a browser refuses a patch, the page still works.
 */
(function () {
  'use strict';

  var CFG = window.__VPN__ || {};
  var PREFIX = CFG.prefix || '/p/';
  var ORIGIN = location.origin;
  var SKIP = /^(data|blob|javascript|mailto|tel|about|file|chrome|view-source|intent|sms|magnet):/i;

  if (window.__VPN_READY__) return;
  window.__VPN_READY__ = true;

  /* ---------------------------------------------------------------- utils */

  function toBase64Url(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(token) {
    var padded = token.replace(/-/g, '+').replace(/_/g, '/');
    while (padded.length % 4) padded += '=';
    var binary = atob(padded);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /** The real address of the page currently displayed. */
  function currentReal() {
    var path = location.pathname;
    if (path.indexOf(PREFIX) === 0) {
      try {
        var decoded = fromBase64Url(path.slice(PREFIX.length).split('/')[0]);
        if (/^https?:\/\//i.test(decoded)) {
          return decoded + (location.search || '') + (location.hash || '');
        }
      } catch (err) {
        /* fall through to the injected base */
      }
    }
    return CFG.base || 'https://example.com/';
  }

  function isProxiedPath(value) {
    return (
      value.indexOf(PREFIX) === 0 ||
      value.indexOf(ORIGIN + PREFIX) === 0 ||
      value.indexOf('/__vpn/') === 0 ||
      value.indexOf(ORIGIN + '/__vpn/') === 0
    );
  }

  /** Convert any URL a page produces into its proxied equivalent. */
  function enc(input) {
    if (input == null) return input;
    var value = String(input);
    if (!value) return value;
    if (value.charAt(0) === '#') return value;
    if (SKIP.test(value)) return value;
    if (isProxiedPath(value)) return value;

    var absolute;
    try {
      absolute = new URL(value, currentReal());
    } catch (err) {
      return value;
    }
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return value;
    return PREFIX + toBase64Url(absolute.href);
  }

  function safe(fn) {
    try {
      fn();
    } catch (err) {
      /* never let a hardening step break the page */
    }
  }

  function tell(type, payload) {
    safe(function () {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ vpn: true, type: type }, payload || {}), ORIGIN);
      }
    });
  }

  /* ------------------------------------------------------- network hooks */

  safe(function () {
    var nativeFetch = window.fetch;
    if (!nativeFetch) return;
    window.fetch = function (input, init) {
      try {
        if (typeof input === 'string' || input instanceof URL) {
          input = enc(String(input));
        } else if (input && input.url) {
          var cloned = new Request(enc(input.url), input);
          input = cloned;
        }
      } catch (err) {
        /* pass the original through */
      }
      return nativeFetch.call(this, input, init);
    };
  });

  safe(function () {
    var open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      args[1] = enc(url);
      return open.apply(this, args);
    };
  });

  safe(function () {
    var beacon = navigator.sendBeacon;
    if (!beacon) return;
    navigator.sendBeacon = function (url, data) {
      return beacon.call(navigator, enc(url), data);
    };
  });

  safe(function () {
    var NativeES = window.EventSource;
    if (!NativeES) return;
    window.EventSource = function (url, config) {
      return new NativeES(enc(url), config);
    };
    window.EventSource.prototype = NativeES.prototype;
  });

  safe(function () {
    // WebSockets cannot be carried by an HTTP rewriting proxy, and letting one
    // through would open a direct connection from the user's machine.
    var NativeWS = window.WebSocket;
    if (!NativeWS) return;
    window.WebSocket = function (url) {
      var target = String(url || '');
      if (target.indexOf(ORIGIN) !== 0 && !/^wss?:\/\/(localhost|127\.0\.0\.1)/.test(target)) {
        tell('vpn:blocked', { url: target, reason: 'WebSocket (would bypass the tunnel)' });
        throw new DOMException('WebSocket blocked by VPN Private Browser', 'SecurityError');
      }
      return new NativeWS(url);
    };
    window.WebSocket.prototype = NativeWS.prototype;
    window.WebSocket.CONNECTING = 0;
    window.WebSocket.OPEN = 1;
    window.WebSocket.CLOSING = 2;
    window.WebSocket.CLOSED = 3;
  });

  safe(function () {
    var NativeWorker = window.Worker;
    if (!NativeWorker) return;
    window.Worker = function (url, options) {
      return new NativeWorker(enc(url), options);
    };
    window.Worker.prototype = NativeWorker.prototype;
  });

  safe(function () {
    if (!navigator.serviceWorker) return;
    // A service worker would keep serving cached responses outside our control.
    navigator.serviceWorker.register = function () {
      return Promise.reject(new Error('Service workers are disabled in private browsing'));
    };
  });

  /* ------------------------------------------------- DOM URL interception */

  var URL_PROPS = [
    ['HTMLImageElement', 'src'],
    ['HTMLImageElement', 'srcset'],
    ['HTMLScriptElement', 'src'],
    ['HTMLLinkElement', 'href'],
    ['HTMLIFrameElement', 'src'],
    ['HTMLAnchorElement', 'href'],
    ['HTMLAreaElement', 'href'],
    ['HTMLFormElement', 'action'],
    ['HTMLMediaElement', 'src'],
    ['HTMLSourceElement', 'src'],
    ['HTMLSourceElement', 'srcset'],
    ['HTMLTrackElement', 'src'],
    ['HTMLEmbedElement', 'src'],
    ['HTMLObjectElement', 'data'],
    ['HTMLInputElement', 'formAction'],
    ['HTMLButtonElement', 'formAction'],
  ];

  URL_PROPS.forEach(function (pair) {
    safe(function () {
      var ctor = window[pair[0]];
      if (!ctor) return;
      var name = pair[1];
      var descriptor = Object.getOwnPropertyDescriptor(ctor.prototype, name);
      if (!descriptor || !descriptor.set || !descriptor.configurable) return;
      Object.defineProperty(ctor.prototype, name, {
        configurable: true,
        enumerable: descriptor.enumerable,
        get: function () {
          return descriptor.get.call(this);
        },
        set: function (value) {
          return descriptor.set.call(this, name === 'srcset' ? encSrcset(value) : enc(value));
        },
      });
    });
  });

  function encSrcset(value) {
    return String(value)
      .split(',')
      .map(function (candidate) {
        var trimmed = candidate.trim();
        if (!trimmed) return '';
        var space = trimmed.search(/\s/);
        var url = space === -1 ? trimmed : trimmed.slice(0, space);
        var rest = space === -1 ? '' : trimmed.slice(space);
        return enc(url) + rest;
      })
      .filter(Boolean)
      .join(', ');
  }

  var URL_ATTRS = {
    href: 1, src: 1, action: 1, poster: 1, formaction: 1, data: 1, cite: 1, background: 1, ping: 1,
  };

  /** Rewrite url() and @import inside a stylesheet built at runtime. */
  function encCss(css) {
    if (!css || String(css).indexOf('url(') === -1 && String(css).indexOf('@import') === -1) return css;
    return String(css)
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, function (match, quote, raw) {
        var proxied = enc(raw);
        return proxied === raw ? match : 'url(' + quote + proxied + quote + ')';
      })
      .replace(/@import\s+(["'])([^"']+)\1/gi, function (match, quote, raw) {
        var proxied = enc(raw);
        return proxied === raw ? match : '@import ' + quote + proxied + quote;
      });
  }

  // Frameworks inject <style> blocks whose url()s never pass through the HTML
  // rewriter; without this their icons and backgrounds are dropped by our CSP.
  function sweepStyle(node) {
    var element = node && node.nodeType === 3 ? node.parentNode : node;
    if (!element || element.nodeName !== 'STYLE') return;
    if (element.__vpnCss === element.textContent) return;
    var rewritten = encCss(element.textContent);
    if (rewritten !== element.textContent) element.textContent = rewritten;
    element.__vpnCss = element.textContent;
  }

  safe(function () {
    var insertRule = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, index) {
      return insertRule.call(this, encCss(rule), index);
    };
  });

  safe(function () {
    var setProperty = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
      return setProperty.call(this, name, encCss(value), priority);
    };
    ['background', 'backgroundImage', 'borderImage', 'borderImageSource', 'listStyleImage',
     'maskImage', 'cursor', 'content', 'cssText'].forEach(function (prop) {
      safe(function () {
        var descriptor = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, prop);
        if (!descriptor || !descriptor.set || !descriptor.configurable) return;
        Object.defineProperty(CSSStyleDeclaration.prototype, prop, {
          configurable: true,
          enumerable: descriptor.enumerable,
          get: descriptor.get,
          set: function (value) { return descriptor.set.call(this, encCss(value)); },
        });
      });
    });
  });

  safe(function () {
    var setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      var lower = String(name).toLowerCase();
      if (URL_ATTRS[lower]) return setAttribute.call(this, name, enc(value));
      if (lower === 'srcset' || lower === 'imagesrcset') {
        return setAttribute.call(this, name, encSrcset(value));
      }
      return setAttribute.call(this, name, value);
    };

    var setAttributeNS = Element.prototype.setAttributeNS;
    Element.prototype.setAttributeNS = function (ns, name, value) {
      var lower = String(name).toLowerCase();
      if (URL_ATTRS[lower]) return setAttributeNS.call(this, ns, name, enc(value));
      return setAttributeNS.call(this, ns, name, value);
    };
  });

  /**
   * Safety net for markup injected as a string (innerHTML, insertAdjacentHTML,
   * document.write) which never passes through setAttribute.
   */
  function sweep(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      sweepStyle(root);
      return;
    }
    if (root.nodeType !== 1) return;
    sweepStyle(root);
    var nodes = [root];
    if (root.querySelectorAll) {
      nodes = nodes.concat(
        Array.prototype.slice.call(root.querySelectorAll('[src],[href],[action],[srcset],[poster],[data]'))
      );
      Array.prototype.forEach.call(root.querySelectorAll('style'), sweepStyle);
    }
    nodes.forEach(function (node) {
      if (!node.getAttribute) return;
      Object.keys(URL_ATTRS).forEach(function (attr) {
        var value = node.getAttribute(attr);
        if (value && !isProxiedPath(value) && !SKIP.test(value) && value.charAt(0) !== '#') {
          var proxied = enc(value);
          if (proxied !== value) node.setAttribute(attr, proxied);
        }
      });
      var srcset = node.getAttribute('srcset');
      if (srcset && srcset.indexOf(PREFIX) === -1) node.setAttribute('srcset', encSrcset(srcset));
    });
  }

  safe(function () {
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i += 1) {
        var record = records[i];
        if (record.type === 'childList') {
          for (var j = 0; j < record.addedNodes.length; j += 1) sweep(record.addedNodes[j]);
        } else if (record.type === 'characterData') {
          sweepStyle(record.target);
        } else if (record.type === 'attributes') {
          sweep(record.target);
        }
      }
    });
    var start = function () {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
        attributeFilter: ['src', 'href', 'action', 'srcset', 'poster', 'data'],
      });
    };
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start);
  });

  /* ------------------------------------------------ navigation and forms */

  safe(function () {
    var pushState = history.pushState;
    var replaceState = history.replaceState;
    var wrap = function (original) {
      return function (state, title, url) {
        var next = url == null ? url : enc(url);
        var result = original.call(this, state, title, next);
        announce();
        return result;
      };
    };
    history.pushState = wrap(pushState);
    history.replaceState = wrap(replaceState);
    window.addEventListener('popstate', announce);
    window.addEventListener('hashchange', announce);
  });

  safe(function () {
    var nativeOpen = window.open;
    window.open = function (url, name, features) {
      if (!url) return nativeOpen.call(window, url, name, features);
      tell('vpn:open', { url: String(new URL(String(url), currentReal()).href) });
      return null;
    };
  });

  // Anchors created after rewriting, or with target="_blank".
  document.addEventListener(
    'click',
    function (event) {
      var node = event.target;
      while (node && node.nodeName !== 'A') node = node.parentNode;
      if (!node || !node.getAttribute) return;
      var href = node.getAttribute('href');
      if (!href || href.charAt(0) === '#' || SKIP.test(href)) return;

      if (node.target === '_blank' || node.target === '_new') {
        event.preventDefault();
        var real = href;
        if (isProxiedPath(href)) {
          try {
            real = fromBase64Url(href.replace(ORIGIN, '').slice(PREFIX.length).split('/')[0]);
          } catch (err) {
            real = href;
          }
        } else {
          real = new URL(href, currentReal()).href;
        }
        tell('vpn:open', { url: real });
        return;
      }
      if (!isProxiedPath(href)) {
        var proxied = enc(href);
        if (proxied !== href) node.setAttribute('href', proxied);
      }
    },
    true
  );

  // GET forms would append ?query to the encoded path; fold it into the target.
  document.addEventListener(
    'submit',
    function (event) {
      var form = event.target;
      if (!form || form.nodeName !== 'FORM') return;
      var method = (form.getAttribute('method') || 'GET').toUpperCase();
      if (method !== 'GET') return;

      var action = form.getAttribute('action') || '';
      var real = currentReal();
      if (isProxiedPath(action)) {
        try {
          real = fromBase64Url(action.replace(ORIGIN, '').slice(PREFIX.length).split('/')[0]);
        } catch (err) {
          real = currentReal();
        }
      } else if (action) {
        real = new URL(action, currentReal()).href;
      }

      var target = new URL(real);
      target.search = new URLSearchParams(new FormData(form)).toString();
      event.preventDefault();
      location.href = enc(target.href);
    },
    true
  );

  /* ------------------------------------------------------ leak hardening */

  if (CFG.blockWebRTC !== false) {
    ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection', 'RTCDataChannel'].forEach(
      function (name) {
        safe(function () {
          if (!(name in window)) return;
          Object.defineProperty(window, name, {
            configurable: true,
            writable: true,
            value: function () {
              throw new DOMException('WebRTC is disabled to prevent IP leaks', 'NotAllowedError');
            },
          });
        });
      }
    );
    safe(function () {
      if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices.enumerateDevices = function () {
          return Promise.resolve([]);
        };
      }
    });
  }

  safe(function () {
    if (!navigator.geolocation) return;
    var deny = function (success, failure) {
      if (failure) {
        failure({ code: 1, message: 'Location access is disabled in private browsing' });
      }
    };
    navigator.geolocation.getCurrentPosition = deny;
    navigator.geolocation.watchPosition = function () {
      return 0;
    };
  });

  if (CFG.blockFingerprinting !== false) {
    // A small, stable-per-session perturbation: enough to poison canvas and
    // WebGL hashes without visibly corrupting anything the user sees.
    var seed = (function () {
      var value = sessionStorage.getItem('__vpn_seed');
      if (!value) {
        value = String(Math.floor(Math.random() * 1e9));
        try {
          sessionStorage.setItem('__vpn_seed', value);
        } catch (err) {
          /* storage disabled */
        }
      }
      return Number(value);
    })();

    safe(function () {
      var toDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        noise(this);
        return toDataURL.apply(this, arguments);
      };
      var toBlob = HTMLCanvasElement.prototype.toBlob;
      if (toBlob) {
        HTMLCanvasElement.prototype.toBlob = function () {
          noise(this);
          return toBlob.apply(this, arguments);
        };
      }
      function noise(canvas) {
        safe(function () {
          if (canvas.width === 0 || canvas.height === 0) return;
          var ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.save();
          ctx.globalAlpha = 0.008;
          ctx.fillStyle = 'rgb(' + (seed % 255) + ',' + ((seed >> 8) % 255) + ',' + ((seed >> 16) % 255) + ')';
          ctx.fillRect((seed % 7), (seed % 5), 1, 1);
          ctx.restore();
        });
      }
    });

    safe(function () {
      var contexts = [window.WebGLRenderingContext, window.WebGL2RenderingContext];
      contexts.forEach(function (ctor) {
        if (!ctor) return;
        var getParameter = ctor.prototype.getParameter;
        ctor.prototype.getParameter = function (parameter) {
          if (parameter === 37445) return 'Mesa/X.org';
          if (parameter === 37446) return 'llvmpipe (LLVM 15.0.7, 256 bits)';
          return getParameter.call(this, parameter);
        };
      });
    });

    [
      ['hardwareConcurrency', 4],
      ['deviceMemory', 8],
      ['maxTouchPoints', 0],
    ].forEach(function (pair) {
      safe(function () {
        Object.defineProperty(navigator, pair[0], { configurable: true, get: function () { return pair[1]; } });
      });
    });

    safe(function () {
      Object.defineProperty(navigator, 'plugins', { configurable: true, get: function () { return []; } });
      Object.defineProperty(navigator, 'languages', {
        configurable: true,
        get: function () { return ['en-US', 'en']; },
      });
    });

    safe(function () {
      if (navigator.getBattery) navigator.getBattery = function () { return Promise.reject(new Error('disabled')); };
    });
  }

  /* -------------------------------------------------- storage isolation */

  // Every proxied site shares one real origin, so namespace storage per site
  // to stop one site reading another's data.
  safe(function () {
    var siteKey = (function () {
      try {
        return new URL(currentReal()).origin;
      } catch (err) {
        return 'unknown';
      }
    })();

    function isolate(realStorage, label) {
      var prefix = '__vpn:' + label + ':' + siteKey + ':';
      var api = {
        getItem: function (key) {
          var value = realStorage.getItem(prefix + key);
          return value === null ? null : value;
        },
        setItem: function (key, value) {
          realStorage.setItem(prefix + key, String(value));
        },
        removeItem: function (key) {
          realStorage.removeItem(prefix + key);
        },
        clear: function () {
          Object.keys(realStorage)
            .filter(function (k) { return k.indexOf(prefix) === 0; })
            .forEach(function (k) { realStorage.removeItem(k); });
        },
        key: function (index) {
          var keys = Object.keys(realStorage).filter(function (k) { return k.indexOf(prefix) === 0; });
          return index < keys.length ? keys[index].slice(prefix.length) : null;
        },
      };
      Object.defineProperty(api, 'length', {
        get: function () {
          return Object.keys(realStorage).filter(function (k) { return k.indexOf(prefix) === 0; }).length;
        },
      });

      return new Proxy(api, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop === 'string') return target.getItem(prop);
          return undefined;
        },
        set: function (target, prop, value) {
          if (prop in target) return true;
          target.setItem(String(prop), value);
          return true;
        },
        deleteProperty: function (target, prop) {
          target.removeItem(String(prop));
          return true;
        },
        has: function (target, prop) {
          return prop in target || target.getItem(String(prop)) !== null;
        },
      });
    }

    ['localStorage', 'sessionStorage'].forEach(function (name) {
      safe(function () {
        var real = window[name];
        if (!real) return;
        var descriptor = Object.getOwnPropertyDescriptor(window, name) ||
          Object.getOwnPropertyDescriptor(Window.prototype, name);
        if (descriptor && descriptor.configurable === false) return;
        var isolated = isolate(real, name === 'localStorage' ? 'ls' : 'ss');
        Object.defineProperty(window, name, {
          configurable: true,
          get: function () { return isolated; },
        });
      });
    });

    // document.cookie is kept per-site and in memory only: the server-side jar
    // handles real HTTP cookies, and nothing survives closing the app.
    safe(function () {
      var descriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
      if (!descriptor || !descriptor.configurable) return;
      var storeKey = '__vpn:cookie:' + siteKey;
      var read = function () {
        try {
          return JSON.parse(sessionStorage.getItem(storeKey) || '{}');
        } catch (err) {
          return {};
        }
      };
      var write = function (map) {
        try {
          sessionStorage.setItem(storeKey, JSON.stringify(map));
        } catch (err) {
          /* quota or disabled */
        }
      };
      Object.defineProperty(Document.prototype, 'cookie', {
        configurable: true,
        get: function () {
          var map = read();
          return Object.keys(map)
            .map(function (name) { return name + '=' + map[name]; })
            .join('; ');
        },
        set: function (value) {
          var parts = String(value).split(';');
          var pair = parts[0];
          var eq = pair.indexOf('=');
          if (eq === -1) return;
          var name = pair.slice(0, eq).trim();
          var val = pair.slice(eq + 1).trim();
          var map = read();
          var expired = /(^|;)\s*(expires|max-age)\s*=\s*([^;]+)/i.exec(value);
          if (expired) {
            var attr = expired[2].toLowerCase();
            var raw = expired[3].trim();
            var gone = attr === 'max-age' ? Number(raw) <= 0 : Date.parse(raw) <= Date.now();
            if (gone) {
              delete map[name];
              write(map);
              return;
            }
          }
          map[name] = val;
          write(map);
        },
      });
    });
  });

  /* -------------------------------------------------------- shell bridge */

  safe(function () {
    Object.defineProperty(document, 'baseURI', {
      configurable: true,
      get: function () { return currentReal(); },
    });
  });

  function announce() {
    tell('vpn:location', {
      url: currentReal(),
      title: document.title || '',
      canGoBack: history.length > 1,
    });
  }

  window.__vpnEncode = enc;
  window.__vpnCurrent = currentReal;

  document.addEventListener('DOMContentLoaded', function () {
    sweep(document.documentElement);
    announce();
    safe(function () {
      var titleNode = document.querySelector('title');
      if (!titleNode) return;
      new MutationObserver(announce).observe(titleNode, { childList: true });
    });
  });
  window.addEventListener('load', announce);
  announce();
})();
