'use strict';

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SHELL_STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #0b0f17; color: #e6ecf5; padding: 32px;
    font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  .card {
    width: min(560px, 100%); background: #121826; border: 1px solid #223049;
    border-radius: 16px; padding: 28px 28px 24px; box-shadow: 0 24px 60px rgba(0,0,0,.45);
  }
  .badge {
    display: inline-flex; align-items: center; gap: 8px; font-size: 12px; letter-spacing: .08em;
    text-transform: uppercase; color: #7dd3a0; background: rgba(125,211,160,.1);
    border: 1px solid rgba(125,211,160,.25); padding: 5px 10px; border-radius: 999px;
  }
  .badge.warn { color: #ffb454; background: rgba(255,180,84,.1); border-color: rgba(255,180,84,.25); }
  h1 { font-size: 21px; margin: 16px 0 8px; letter-spacing: -.01em; }
  p { margin: 0 0 12px; color: #a8b6cc; }
  code, .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px;
    color: #8fb8ff; word-break: break-all;
  }
  .detail {
    margin-top: 16px; padding: 12px 14px; background: #0d1320; border: 1px solid #1e293f;
    border-radius: 10px; color: #8894ab; font-size: 13px;
  }
  .actions { margin-top: 20px; display: flex; gap: 10px; flex-wrap: wrap; }
  a.button, button {
    appearance: none; border: 1px solid #2b3a57; background: #182236; color: #e6ecf5;
    padding: 9px 16px; border-radius: 10px; font-size: 14px; cursor: pointer; text-decoration: none;
  }
  a.button.primary, button.primary { background: #2563eb; border-color: #2563eb; }
  a.button:hover, button:hover { border-color: #3b82f6; }
`;

function page(title, bodyHtml) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>${SHELL_STYLE}</style></head>
<body><div class="card">${bodyHtml}</div></body></html>`;
}

function renderErrorPage({ title, message, detail, url, retry }) {
  return page(
    title,
    `
    <span class="badge warn">Tunnelled request</span>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    ${url ? `<p class="mono">${escapeHtml(url)}</p>` : ''}
    ${detail ? `<div class="detail">${escapeHtml(detail)}</div>` : ''}
    <div class="actions">
      ${retry ? `<a class="button primary" href="${escapeHtml(retry)}">Try again</a>` : ''}
      <button onclick="history.back()">Go back</button>
    </div>`
  );
}

function renderBlockedPage(url, blocked) {
  let host = url;
  try {
    host = new URL(url).hostname;
  } catch {
    /* keep raw */
  }
  return page(
    'Blocked',
    `
    <span class="badge">Tracker blocked</span>
    <h1>${escapeHtml(host)} was blocked</h1>
    <p>This request matched the built-in ad and tracking list, so nothing was
       sent through the tunnel.</p>
    <div class="detail">
      Rule: <code>${escapeHtml(blocked.rule)}</code><br>
      Reason: ${escapeHtml(blocked.reason)}
    </div>
    <div class="actions"><button onclick="history.back()">Go back</button></div>`
  );
}

module.exports = { renderErrorPage, renderBlockedPage, escapeHtml, page };
