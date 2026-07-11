# 🎱 Bingo Blast!

A colorful, browser-based 75-ball bingo game with a coin economy. No build
step, no dependencies — just open `index.html` in any browser. Designed
mobile-first so it runs smoothly on older phones (iPhone 7 and up).

## ▶️ How to play

1. Open `index.html` in a browser (or host the folder on any static server /
   GitHub Pages).
2. Pick how many cards to buy (50 🪙 each), a caller speed, and whether to
   auto-daub.
3. Hit **PLAY** — balls are called automatically. Tap called numbers on your
   cards to daub them.
4. Complete any row, column, or diagonal for **BINGO!** The faster you win,
   the bigger the payout.

## 💰 Coin economy

- Start with **500 🪙**, balance saved in your browser (localStorage).
- Cards cost **50 🪙** each (buy 1–4 per round).
- Prize = stake × multiplier: ×5 (bingo in ≤25 calls), ×4 (≤35), ×3 (≤45),
  ×2 (≤55), ×1.5 (56+).
- **Daily bonus**: +200 🪙 once per day.
- **Rescue coins**: +100 🪙 whenever you can't afford a card, so you're never
  locked out.

## 📱 Older-iPhone friendly

- Plain ES2015-era JavaScript — no optional chaining, no build tooling.
- No flexbox `gap` (unsupported on older iOS Safari); grid + margins instead.
- Square cells via padding-top (no `aspect-ratio`), safe-area insets,
  `touch-action: manipulation` for instant taps, 44px+ touch targets.

## 🗂 Files

| File | Purpose |
|------|---------|
| `index.html` | Markup for lobby, game screen, win overlay |
| `styles.css` | All styling and animations |
| `app.js` | Game logic: caller, cards, win detection, coins, confetti |
