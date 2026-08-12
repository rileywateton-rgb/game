# VPN Private Browser

A private browser with a built-in encrypted tunnel, a system-wide proxy, a
real kill switch, DNS-over-HTTPS, tracker blocking and WebRTC leak protection.

**Zero dependencies.** Nothing is installed, nothing is downloaded at runtime,
and no third-party code sits in the path that carries your traffic — the
SOCKS5 client, the HTTP proxy, the DoH resolver and the rewriting engine are
all implemented here against Node's standard library.

```bash
cd vpn-browser
npm start
# then open http://127.0.0.1:8080
```

Requires Node 18 or newer. That is the whole install.

---

## What it actually is

Read this part before trusting it with anything that matters.

This is **not** a VPN subscription. It does not come with servers, and it
cannot invent an exit node for you. What it *is*: the client half of a VPN —
the tunnelling, the leak protection and the kill switch — that routes your
browsing through an endpoint **you** provide.

Anything speaking SOCKS5 or HTTP CONNECT works as an endpoint:

| Endpoint | How to get one |
| --- | --- |
| **Tor** | Run Tor Browser or `tor`, then use `socks5://127.0.0.1:9050` |
| **Your own server** | `ssh -D 1080 -q -N you@your-server` → `socks5://127.0.0.1:1080` |
| **A commercial VPN** | Most (Mullvad, Proton, PIA, AirVPN…) publish a SOCKS5 gateway |
| **A corporate proxy** | `http://proxy.company:3128` |

Two independent ways to use it, and the difference matters:

1. **The built-in browser** (`http://127.0.0.1:8080`) — a full browser UI with
   tabs, an address bar and history. Pages are fetched by the server, rewritten
   so every link and asset comes back through the tunnel, and displayed in a
   sandboxed frame with a strict `Content-Security-Policy` that forbids the
   frame from contacting any host but the proxy.
2. **The system-wide proxy** (`http://127.0.0.1:8888`) — a standards-compliant
   HTTP proxy with `CONNECT` support. Point your OS network settings, Firefox,
   `curl`, or any other app at it and that traffic uses the same tunnel, the
   same kill switch and the same blocklist. HTTPS stays end-to-end encrypted;
   this proxy tunnels the bytes and never sees inside them.

Use mode 2 for the strongest guarantee — an OS-level proxy leaves a page no
route around the tunnel at all. Mode 1 is more convenient and, as measured
below, leaks nothing in practice, but it is a rewriting proxy: see
[Honest limitations](#honest-limitations).

---

## What it protects against

| Protection | How it works |
| --- | --- |
| **IP exposure** | Every socket the process opens goes through one `dial()` function that only ever connects via the selected upstream |
| **Kill switch** | `dial()` refuses to open a socket unless the tunnel is verified up. There is no code path that falls back to a direct connection — a dropped tunnel fails closed |
| **DNS leaks** | Lookups go over DNS-over-HTTPS to a resolver addressed by IP (so no bootstrap lookup) and validated by SNI. Through a SOCKS5 proxy, hostnames are sent to the exit (`socks5h` behaviour) so nothing is resolved locally at all |
| **WebRTC leaks** | `RTCPeerConnection` is disabled inside pages — the classic way a site gets your real IP even behind a VPN |
| **Trackers and ads** | ~160 tracker/ad domains blocked by registrable-suffix match, plus known beacon paths, applied to both the browser and the system proxy |
| **Fingerprinting** | Canvas and WebGL readbacks are perturbed with a per-session seed; `hardwareConcurrency`, `deviceMemory`, `plugins` and `languages` are normalised; a generic desktop User-Agent replaces yours and `Sec-CH-UA-*` client hints are stripped |
| **Cross-site state** | Site cookies live in a server-side in-memory jar and never reach your real browser. `localStorage`, `sessionStorage` and `document.cookie` are namespaced per site inside pages |
| **Referrer leakage** | Same-origin requests send an origin-only referrer; cross-origin requests send none |
| **Downgrade attacks** | HTTPS-Only upgrades `http://` to `https://`, falling back only if the site genuinely has no TLS |
| **Disk forensics** | No history file, no cookie jar on disk, no cache, no logs. Only settings are ever written (`~/.vpn-browser/config.json`); closing the app erases everything else |

## What it does *not* protect against

- **A malicious exit node.** Whoever runs your endpoint sees the same traffic
  any VPN provider would. Choose it as carefully as you would a VPN.
- **Logging in.** Sign into an account and you have identified yourself,
  tunnel or not.
- **Browser fingerprinting in the round.** The measures here raise the cost;
  they are not Tor Browser's letterboxing-and-uniformity approach.
- **Traffic analysis** by an observer who can watch both ends of the tunnel.
- **Malware already on your machine.**

---

## Using it

```bash
npm start                                    # saved configuration
npm start -- --location tor                  # connect through a saved location
npm start -- --upstream socks5://127.0.0.1:9050
npm start -- --port 8080 --proxy-port 8888
npm start -- --no-kill-switch                # allow traffic when the tunnel is down
npm start -- --no-proxy                      # browser only, no system-wide proxy
npm start -- --no-connect                    # start disconnected
npm start -- --help
```

Add endpoints from the UI (**Tunnel & privacy → Location → Add a tunnel
endpoint**) or by editing `~/.vpn-browser/config.json`:

```json
{
  "tunnel": {
    "location": "amsterdam",
    "killSwitch": true,
    "locations": [
      {
        "id": "amsterdam",
        "name": "Amsterdam",
        "country": "Netherlands",
        "flag": "🇳🇱",
        "url": "socks5://user:pass@nl.example-vpn.net:1080"
      }
    ]
  }
}
```

Endpoints added in the UI are saved here automatically, so they survive a
restart. Browsing data never is.

### Keyboard shortcuts

`Ctrl/Cmd+T` new tab · `Ctrl/Cmd+W` close tab · `Ctrl/Cmd+L` focus address bar
· `Ctrl/Cmd+R` reload · `Alt+←/→` back and forward · `Esc` close the panel

### Routing your whole machine

Set your OS HTTP **and** HTTPS proxy to `127.0.0.1:8888`, or per-app:

```bash
curl -x http://127.0.0.1:8888 https://example.com
export https_proxy=http://127.0.0.1:8888
```

The proxy answers `http://vpn.local/` with a JSON status object, which is a
quick way to confirm an app is really going through it.

---

## Verifying it works

Do not take the badge's word for it.

- **Leak test** in the panel compares the exit IP against your real IP and
  reports DoH, kill-switch and WebRTC status.
- **Kill switch**: hit Disconnect, then try to load a page. You should get
  *"Blocked by the kill switch"* and nothing should reach the network.
- **The test suite** covers the wire protocols against real servers:

```bash
npm test    # 90 tests
```

The integration tests stand up an actual origin site, an actual RFC 1928
SOCKS5 server and an actual HTTP CONNECT proxy, then drive the whole browser
through them — including asserting that a dead tunnel serves 403 rather than
quietly connecting directly.

Measured against live sites during development (Chromium, network-level
instrumentation on every request the browser made):

- Wikipedia, Hacker News and example.com render correctly, images and
  stylesheets included
- **0 of ~1,600 requests reached the internet outside the tunnel**
- Link clicks, back/forward, tabs and form submission behave normally
- Leak test: real IP `35.232.x.x` → sites saw `160.79.x.x`

---

## Honest limitations

**The built-in browser is a rewriting proxy.** Server-side rewriting plus
runtime hooks (`fetch`, `XMLHttpRequest`, `sendBeacon`, `EventSource`,
`Worker`, `setAttribute`, every URL-bearing DOM property, CSSOM writes, and a
`MutationObserver` sweeping injected markup) redirect page requests back
through the tunnel. A strict `Content-Security-Policy` restricting the frame to
`'self'` is the backstop: anything the rewriter misses is refused by the
browser itself rather than leaking. During testing that backstop caught 7
dynamically-injected CSS URLs — which is exactly why the CSP exists — and those
have since been rewritten properly too.

The residual gap: a **deliberately hostile page** could navigate its own frame
to an absolute URL. `window.location` is unforgeable in browsers and cannot be
patched, so that one navigation would go direct. Ordinary sites never do this.
If your threat model includes hostile JavaScript, use the system-wide proxy —
there, even that navigation is tunnelled.

**Other known limits:**

- **WebSockets are blocked** in the built-in browser rather than proxied. A
  rewriting proxy cannot carry them, and allowing one would open a direct
  connection from your machine. Chat and live-update features degrade. They
  work normally through the system-wide proxy.
- **Service workers are disabled** — they would serve cached responses outside
  the proxy's control.
- Heavily client-rendered apps (Google Docs, Figma) may misbehave in the
  built-in browser. Use the system-wide proxy for those.
- Fingerprinting protection is best-effort, not Tor-grade uniformity.
- The blocklist is a curated built-in list, not a subscription to EasyList.

---

## How it fits together

```
        ┌──────────────────────────────────────────────┐
        │  Browser UI  (tabs, address bar, VPN panel)  │  :8080
        └───────────────────────┬──────────────────────┘
                                │  /p/<base64url(target)>
        ┌───────────────────────▼──────────────────────┐
        │  BrowseEngine — rewrite HTML/CSS, inject     │
        │  runtime hooks, per-session cookie jar, CSP  │
        └───────────────────────┬──────────────────────┘
                                │
  any app ──► ForwardProxy :8888 (CONNECT + absolute-form)
                                │
        ┌───────────────────────▼──────────────────────┐
        │  Blocklist  ──►  Tunnel  ──►  kill switch    │
        └───────────────────────┬──────────────────────┘
                                │  dial()  ← the only way out
        ┌───────────────────────▼──────────────────────┐
        │  direct (DoH)  │  SOCKS5  │  HTTP/HTTPS proxy │
        └───────────────────────┬──────────────────────┘
                                ▼
                            the internet
```

| File | Responsibility |
| --- | --- |
| `src/dial.js` | The single exit: TCP, TLS upgrade, HTTP `CONNECT` |
| `src/socks5.js` | RFC 1928/1929 client, hostnames resolved at the exit |
| `src/doh.js` | DNS-over-HTTPS with caching and an honest fallback warning |
| `src/tunnel.js` | Connection state, verification, kill switch, leak test, stats |
| `src/forwardProxy.js` | System-wide HTTP proxy with `CONNECT` |
| `src/browse.js` | Fetch, header hygiene, CSP, streaming vs rewriting |
| `src/rewrite.js` | HTML/CSS/srcset/header URL rewriting |
| `src/urlcodec.js` | `/p/<base64url>` encoding and HTTPS upgrade |
| `src/cookies.js` | RFC 6265 in-memory jar |
| `src/blocklist.js` | Tracker/ad matching |
| `public/inject.js` | In-page runtime hooks and leak hardening |

---

## Legal

Provided as-is under the MIT licence, for lawful use: protecting your traffic
on untrusted networks, keeping your browsing from your ISP, and research. You
are responsible for complying with the laws where you are and with the terms
of whatever endpoint you route through.
