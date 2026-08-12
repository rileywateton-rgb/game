'use strict';

const { parseUpstream, mergeLocations, deepMerge } = require('../src/config');
const { Blocklist } = require('../src/blocklist');
const { CookieJar, parseSetCookie } = require('../src/cookies');
const { rewriteHtml, rewriteCss, rewriteSrcset, rewriteHeaders, findBaseHref } = require('../src/rewrite');
const { encodeTarget, decodeTarget, proxify, baseFromReferer } = require('../src/urlcodec');
const { interpretQuery } = require('../src/uiServer');
const { expandIPv6, encodeTarget: socksTarget } = require('../src/socks5');
const { isRewritable } = require('../src/browse');

describe('config', () => {
  it('parses socks5 upstreams with credentials', () => {
    const upstream = parseUpstream('socks5://alice:s3cret@10.0.0.5:1080');
    assert.equal(upstream.kind, 'socks5');
    assert.equal(upstream.host, '10.0.0.5');
    assert.equal(upstream.port, 1080);
    assert.equal(upstream.username, 'alice');
    assert.equal(upstream.password, 's3cret');
  });

  it('treats socks5h the same as socks5 and defaults the port', () => {
    const upstream = parseUpstream('socks5h://tor.local');
    assert.equal(upstream.kind, 'socks5');
    assert.equal(upstream.port, 1080);
  });

  it('parses http and https proxies', () => {
    assert.equal(parseUpstream('http://proxy:3128').kind, 'http');
    assert.equal(parseUpstream('https://proxy.example.com').port, 443);
  });

  it('recognises direct and rejects nonsense', () => {
    assert.equal(parseUpstream('direct').kind, 'direct');
    assert.equal(parseUpstream(null).kind, 'direct');
    let threw = false;
    try {
      parseUpstream('ftp://nope');
    } catch {
      threw = true;
    }
    assert.ok(threw, 'unsupported schemes must throw');
  });

  it('percent-decodes credentials', () => {
    const upstream = parseUpstream('socks5://user%40mail:pa%3Ass@host:1080');
    assert.equal(upstream.username, 'user@mail');
    assert.equal(upstream.password, 'pa:ss');
  });

  it('merges user locations over the built-ins by id', () => {
    const merged = mergeLocations([{ id: 'tor', name: 'My Tor' }, { id: 'nl', name: 'NL', url: 'socks5://x:1' }]);
    assert.equal(merged.find((l) => l.id === 'tor').name, 'My Tor');
    assert.equal(merged.find((l) => l.id === 'tor').url, 'socks5://127.0.0.1:9050');
    assert.ok(merged.some((l) => l.id === 'nl'));
  });

  it('deep merges objects but replaces arrays', () => {
    const merged = deepMerge({ a: { b: 1, c: 2 }, list: [1, 2] }, { a: { c: 3 }, list: [9] });
    assert.deepEqual(merged, { a: { b: 1, c: 3 }, list: [9] });
  });
});

describe('url codec', () => {
  it('round-trips urls with queries and fragments', () => {
    const url = 'https://example.com/path?a=1&b=two#frag';
    assert.equal(decodeTarget(encodeTarget(url)), url);
  });

  it('round-trips non-ascii urls', () => {
    const url = 'https://ru.wikipedia.org/wiki/%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0?q=привет';
    assert.equal(decodeTarget(encodeTarget(url)), new URL(url).href);
  });

  it('rejects tokens that are not http urls', () => {
    assert.equal(decodeTarget('/p/' + Buffer.from('file:///etc/passwd').toString('base64url')), null);
    assert.equal(decodeTarget('/p/not-base64!!'), null);
    assert.equal(decodeTarget(''), null);
  });

  it('leaves non-network schemes alone', () => {
    assert.equal(proxify('data:image/png;base64,AAA', 'https://a.test/'), null);
    assert.equal(proxify('javascript:void(0)', 'https://a.test/'), null);
    assert.equal(proxify('#anchor', 'https://a.test/'), null);
    assert.equal(proxify('mailto:x@y.z', 'https://a.test/'), null);
  });

  it('resolves relative urls against the page', () => {
    const encoded = proxify('../img/a.png', 'https://a.test/deep/page.html');
    assert.equal(decodeTarget(encoded), 'https://a.test/img/a.png');
  });

  it('upgrades http to https but not for local hosts', () => {
    assert.equal(decodeTarget(proxify('http://a.test/x', 'https://a.test/')), 'https://a.test/x');
    assert.equal(decodeTarget(proxify('http://localhost:3000/x', 'https://a.test/')), 'http://localhost:3000/x');
    assert.equal(decodeTarget(proxify('http://192.168.1.5/x', 'https://a.test/')), 'http://192.168.1.5/x');
  });

  it('recovers the page url from a proxied referer', () => {
    const referer = 'http://127.0.0.1:8080' + encodeTarget('https://site.test/page');
    assert.equal(baseFromReferer(referer), 'https://site.test/page');
    assert.equal(baseFromReferer('http://127.0.0.1:8080/other'), null);
    assert.equal(baseFromReferer(undefined), null);
  });
});

describe('blocklist', () => {
  const list = new Blocklist();

  it('blocks known trackers and their subdomains', () => {
    assert.ok(list.check('https://doubleclick.net/x'));
    assert.ok(list.check('https://stats.g.doubleclick.net/collect'));
    assert.ok(list.check('https://www.google-analytics.com/analytics.js'));
  });

  it('allows ordinary sites', () => {
    assert.equal(list.check('https://example.com/'), null);
    assert.equal(list.check('https://en.wikipedia.org/wiki/Privacy'), null);
  });

  it('does not match a suffix that is not a domain boundary', () => {
    assert.equal(list.check('https://notdoubleclick.net/'), null);
    assert.equal(list.check('https://mydoubleclick.net.example.org/'), null);
  });

  it('blocks by host only for CONNECT', () => {
    assert.ok(list.check('sentry.io', { isHost: true }));
    assert.equal(list.check('example.org', { isHost: true }), null);
  });

  it('blocks known tracking paths on any host', () => {
    const hit = list.check('https://cdn.example.com/pagead/js/adsbygoogle.js');
    assert.ok(hit);
    assert.equal(hit.reason, 'tracking endpoint');
  });

  it('honours an allowlist entry', () => {
    const permissive = new Blocklist({ allowDomains: ['sentry.io'] });
    assert.equal(permissive.check('https://sentry.io/api'), null);
    assert.ok(permissive.check('https://hotjar.com/x'));
  });

  it('can be disabled wholesale', () => {
    const off = new Blocklist({ enabled: false });
    assert.equal(off.check('https://doubleclick.net/'), null);
  });

  it('counts hits for the UI', () => {
    const counter = new Blocklist();
    counter.check('https://doubleclick.net/a');
    counter.check('https://doubleclick.net/b');
    counter.check('https://hotjar.com/c');
    assert.equal(counter.totalBlocked, 3);
    assert.equal(counter.top(1)[0].rule, 'doubleclick.net');
  });
});

describe('cookies', () => {
  it('parses attributes', () => {
    const cookie = parseSetCookie('sid=1; Domain=Example.com; Path=/app; Secure; HttpOnly; SameSite=Lax');
    assert.equal(cookie.name, 'sid');
    assert.equal(cookie.domain, 'example.com');
    assert.equal(cookie.path, '/app');
    assert.equal(cookie.secure, true);
    assert.equal(cookie.hostOnly, false);
  });

  it('stores and returns cookies for matching requests', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/a/b', ['sid=abc; Path=/', 'tmp=1']);
    assert.equal(jar.headerFor('https://site.test/'), 'sid=abc');
    assert.includes(jar.headerFor('https://site.test/a/x'), 'tmp=1');
  });

  it('keeps host-only cookies off subdomains', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['a=1']);
    assert.equal(jar.headerFor('https://sub.site.test/'), '');
  });

  it('shares domain cookies with subdomains', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['a=1; Domain=site.test']);
    assert.equal(jar.headerFor('https://sub.site.test/'), 'a=1');
  });

  it('refuses cookies scoped to another domain', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['evil=1; Domain=other.test']);
    assert.equal(jar.count(), 0);
  });

  it('never sends secure cookies over plain http', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['s=1; Secure']);
    assert.equal(jar.headerFor('http://site.test/'), '');
  });

  it('drops expired cookies', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['gone=1; Max-Age=0']);
    assert.equal(jar.count(), 0);
    jar.setFromResponse('https://site.test/', ['old=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
    assert.equal(jar.headerFor('https://site.test/'), '');
  });

  it('orders longer paths first', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['a=root; Path=/']);
    jar.setFromResponse('https://site.test/deep/', ['a=deep; Path=/deep']);
    assert.equal(jar.headerFor('https://site.test/deep/x'), 'a=deep; a=root');
  });

  it('clears everything on wipe', () => {
    const jar = new CookieJar();
    jar.setFromResponse('https://site.test/', ['a=1', 'b=2']);
    assert.equal(jar.clear(), 2);
    assert.equal(jar.count(), 0);
  });
});

describe('rewriter', () => {
  const base = 'https://site.test/dir/page.html';

  it('rewrites href and src to proxied paths', () => {
    const html = rewriteHtml('<a href="/about">x</a><img src="pic.png">', base);
    assert.includes(html, `href="${encodeTarget('https://site.test/about')}"`);
    assert.includes(html, `src="${encodeTarget('https://site.test/dir/pic.png')}"`);
  });

  it('honours <base href> and then removes it', () => {
    const html = rewriteHtml('<head><base href="/app/"></head><body><a href="x">y</a>', base);
    assert.excludes(html, '<base');
    assert.includes(html, encodeTarget('https://site.test/app/x'));
  });

  it('finds the base href independently', () => {
    assert.equal(findBaseHref('<base href="https://cdn.test/">', base), 'https://cdn.test/');
    assert.equal(findBaseHref('<p>no base</p>', base), base);
  });

  it('rewrites srcset candidates and keeps descriptors', () => {
    const out = rewriteSrcset('a.png 1x, b.png 2x', base);
    assert.includes(out, `${encodeTarget('https://site.test/dir/a.png')} 1x`);
    assert.includes(out, `${encodeTarget('https://site.test/dir/b.png')} 2x`);
  });

  it('rewrites css url() and @import', () => {
    const css = rewriteCss('a{background:url("/bg.png")}@import "/other.css";', base);
    assert.includes(css, encodeTarget('https://site.test/bg.png'));
    assert.includes(css, encodeTarget('https://site.test/other.css'));
  });

  it('rewrites inline style attributes', () => {
    const html = rewriteHtml('<div style="background:url(/x.png)"></div>', base);
    assert.includes(html, encodeTarget('https://site.test/x.png'));
  });

  it('rewrites <style> blocks but leaves script bodies alone', () => {
    const html = rewriteHtml(
      '<style>a{background:url(/s.png)}</style><script>var x = "<a href=\'/nope\'>";</script>',
      base
    );
    assert.includes(html, encodeTarget('https://site.test/s.png'));
    assert.includes(html, `var x = "<a href='/nope'>";`);
  });

  it('strips integrity and CSP meta tags', () => {
    const html = rewriteHtml(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
        '<script src="/a.js" integrity="sha384-x"></script>',
      base
    );
    assert.excludes(html, 'integrity');
    assert.excludes(html, 'Content-Security-Policy');
  });

  it('decodes entities before building the target url', () => {
    const html = rewriteHtml('<a href="/s?a=1&amp;b=2">x</a>', base);
    assert.includes(html, encodeTarget('https://site.test/s?a=1&b=2'));
  });

  it('gives action-less forms an explicit target', () => {
    const html = rewriteHtml('<form method="post"><input name="a"></form>', base);
    assert.includes(html, `action="${encodeTarget(base)}"`);
  });

  it('injects the runtime hooks exactly once, inside head', () => {
    const html = rewriteHtml('<html><head><title>t</title></head><body>b</body></html>', base, {
      injection: '<script>INJECTED</script>',
    });
    assert.equal(html.split('INJECTED').length - 1, 1);
    assert.ok(html.indexOf('INJECTED') < html.indexOf('<title>'), 'hooks must run before page scripts');
  });

  it('injects even when the document has no head', () => {
    const html = rewriteHtml('<html><body>hi</body></html>', base, { injection: '<script>INJECTED</script>' });
    assert.includes(html, 'INJECTED');
  });

  it('rewrites meta refresh targets', () => {
    const html = rewriteHtml('<meta http-equiv="refresh" content="3; url=/next">', base);
    assert.includes(html, encodeTarget('https://site.test/next'));
  });

  it('leaves comments untouched', () => {
    const html = rewriteHtml('<!-- <a href="/x">c</a> --><a href="/y">v</a>', base);
    assert.includes(html, '<!-- <a href="/x">c</a> -->');
    assert.includes(html, encodeTarget('https://site.test/y'));
  });

  it('rewrites location and link response headers', () => {
    const out = rewriteHeaders({ Location: '/next', link: '</a.css>; rel=preload', 'x-thing': '1' }, base);
    assert.equal(out.location, encodeTarget('https://site.test/next'));
    assert.includes(out.link, encodeTarget('https://site.test/a.css'));
    assert.equal(out['x-thing'], '1');
  });

  it('handles unquoted and valueless attributes', () => {
    const html = rewriteHtml('<img src=pic.png alt hidden>', base);
    assert.includes(html, `src="${encodeTarget('https://site.test/dir/pic.png')}"`);
    assert.includes(html, 'hidden');
  });

  it('is stable when run twice', () => {
    const once = rewriteHtml('<a href="/x">y</a>', base);
    const twice = rewriteHtml(once, base);
    assert.equal(once, twice);
  });
});

describe('content types', () => {
  it('only rewrites markup and stylesheets', () => {
    assert.ok(isRewritable('text/html; charset=utf-8'));
    assert.ok(isRewritable('application/xhtml+xml'));
    assert.ok(isRewritable('text/css'));
    assert.equal(isRewritable('application/javascript'), false);
    assert.equal(isRewritable('image/png'), false);
    assert.equal(isRewritable('application/json'), false);
    assert.equal(isRewritable(''), false);
  });
});

describe('address bar', () => {
  const search = 'https://duckduckgo.com/?q=';

  it('keeps full urls', () => {
    assert.equal(interpretQuery('https://a.test/x?y=1', search), 'https://a.test/x?y=1');
  });

  it('adds https to bare hosts', () => {
    assert.equal(interpretQuery('example.com', search), 'https://example.com/');
    assert.equal(interpretQuery('news.bbc.co.uk/news', search), 'https://news.bbc.co.uk/news');
    assert.equal(interpretQuery('localhost:3000', search), 'https://localhost:3000/');
  });

  it('searches for anything else', () => {
    assert.equal(interpretQuery('how to pick a vpn', search), `${search}how%20to%20pick%20a%20vpn`);
    assert.equal(interpretQuery('single', search), `${search}single`);
  });

  it('ignores empty input', () => {
    assert.equal(interpretQuery('   ', search), null);
  });
});

describe('socks5 encoding', () => {
  it('encodes ipv4 targets', () => {
    const buf = socksTarget('127.0.0.1', 8080);
    assert.deepEqual([...buf], [0x01, 127, 0, 0, 1, 0x1f, 0x90]);
  });

  it('encodes hostnames so DNS resolves at the exit', () => {
    const buf = socksTarget('example.com', 443);
    assert.equal(buf[0], 0x03);
    assert.equal(buf[1], 'example.com'.length);
    assert.equal(buf.subarray(2, 2 + 11).toString(), 'example.com');
    assert.equal(buf.readUInt16BE(buf.length - 2), 443);
  });

  it('expands compressed ipv6 addresses', () => {
    assert.equal(expandIPv6('::1').toString('hex'), '00000000000000000000000000000001');
    assert.equal(expandIPv6('2001:db8::1').toString('hex'), '20010db8000000000000000000000001');
  });
});
