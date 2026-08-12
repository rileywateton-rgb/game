# Bingo Blast

A browser-based 75-ball bingo game with a pounds-sterling balance and a
clean, professional dark UI. No build step, no dependencies — open
`index.html` in any browser. Mobile-first and optimised for iPhone 12,
while staying compatible with older iOS Safari.

## How to play

1. Open `index.html` in a browser (or host the folder on any static server /
   GitHub Pages).
2. Choose how many tickets to buy (£5.00 each), a caller speed, and whether
   to auto-mark.
3. Hit **Play** — numbers are called automatically. Tap called numbers on
   your tickets to mark them.
4. Complete any row, column, or diagonal for bingo. The faster you win, the
   bigger the payout.

## Balance (£)

- Start with **£50.00**, stored on-device in localStorage (old coin balances
  migrate automatically at 10 coins = £1).
- Tickets cost **£5.00** each (1–4 per game).
- Prize = stake × multiplier: 5× (bingo in ≤25 calls), 4× (≤35), 3× (≤45),
  2× (≤55), 1.5× (56+).
- **Daily bonus**: +£20.00 once per day.
- **Free credit**: +£10.00 whenever you can't afford a ticket, so you're
  never locked out.

## Quality-of-life features

- Lifetime stats (games, wins, best win) shown in the lobby
- "N to go" badge on every ticket, highlighting when you're 1 away
- Full 1–75 call board (Board button) with the latest number highlighted
- Play again straight from the win screen
- Auto-pause when the app goes to the background
- Subtle sound effects with a mute toggle in the header
- Ticket count, speed, auto-mark, and sound settings all persist

## Device support

- Optimised for iPhone 12 (390pt width, notch-safe areas), works down to
  iPhone 7.
- Plain ES2015-era JavaScript — no optional chaining, no build tooling.
- No flexbox `gap` or `aspect-ratio` (unsupported on older iOS Safari);
  grid gaps and padding-top squares instead.
- Safe-area insets, `touch-action: manipulation` for instant taps, 44px+
  touch targets.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Markup for lobby, game screen, call board, win overlay |
| `styles.css` | All styling and animations |
| `app.js` | Game logic: caller, tickets, win detection, balance, stats, sound, confetti |

---

## Also in this repository: VPN Private Browser

[`vpn-browser/`](vpn-browser/) is a separate, self-contained application — a
private browser with a built-in encrypted tunnel, a system-wide proxy, a kill
switch, DNS-over-HTTPS, tracker blocking and WebRTC leak protection. It has
zero dependencies and needs Node 18+.

```bash
cd vpn-browser
npm start          # then open http://127.0.0.1:8080
npm test           # 90 tests
```

It is a Node application, so unlike the bingo game it does not run on GitHub
Pages. See [`vpn-browser/README.md`](vpn-browser/README.md) for what it
protects against, what it does not, and how to point it at a tunnel endpoint.
