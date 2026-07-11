/* ============================================================
   Bingo Blast! — 75-ball bingo with a coin economy.
   Plain ES2015-era JavaScript so it runs on older iPhone Safari
   (no optional chaining, no nullish coalescing, no flat()).
   ============================================================ */

(function () {
  'use strict';

  // ---------- constants ----------
  var CARD_PRICE = 50;
  var START_COINS = 500;
  var DAILY_BONUS = 200;
  var RESCUE_COINS = 100;
  var LETTERS = ['B', 'I', 'N', 'G', 'O'];
  var STORAGE_COINS = 'bingoBlast.coins';
  var STORAGE_BONUS = 'bingoBlast.lastBonusDay';

  // 12 winning lines: 5 rows, 5 cols, 2 diagonals (indices into a 25-cell grid, row-major)
  var LINES = (function () {
    var lines = [];
    var r, c;
    for (r = 0; r < 5; r++) {
      var row = [];
      for (c = 0; c < 5; c++) row.push(r * 5 + c);
      lines.push(row);
    }
    for (c = 0; c < 5; c++) {
      var col = [];
      for (r = 0; r < 5; r++) col.push(r * 5 + c);
      lines.push(col);
    }
    lines.push([0, 6, 12, 18, 24]);
    lines.push([4, 8, 12, 16, 20]);
    return lines;
  })();

  // ---------- elements ----------
  function $(id) { return document.getElementById(id); }

  var coinAmountEl = $('coinAmount');
  var coinPillEl = $('coinPill');
  var lobbyScreen = $('lobbyScreen');
  var gameScreen = $('gameScreen');
  var cardPicker = $('cardPicker');
  var speedPicker = $('speedPicker');
  var costLabel = $('costLabel');
  var autoDaubEl = $('autoDaub');
  var playBtn = $('playBtn');
  var bonusBtn = $('bonusBtn');
  var rescueBtn = $('rescueBtn');
  var currentBallEl = $('currentBall');
  var ballLetterEl = $('ballLetter');
  var ballNumberEl = $('ballNumber');
  var recentBallsEl = $('recentBalls');
  var callCountEl = $('callCount');
  var progressFillEl = $('progressFill');
  var pauseBtn = $('pauseBtn');
  var callNowBtn = $('callNowBtn');
  var quitBtn = $('quitBtn');
  var cardsArea = $('cardsArea');
  var overlay = $('overlay');
  var overlayEmoji = $('overlayEmoji');
  var overlayTitle = $('overlayTitle');
  var overlayText = $('overlayText');
  var overlayCoins = $('overlayCoins');
  var overlayBtn = $('overlayBtn');
  var toastEl = $('toast');

  // ---------- persistent state (coins) ----------
  function loadCoins() {
    var v = null;
    try { v = localStorage.getItem(STORAGE_COINS); } catch (e) {}
    var n = parseInt(v, 10);
    return isNaN(n) ? START_COINS : n;
  }

  function saveCoins() {
    try { localStorage.setItem(STORAGE_COINS, String(coins)); } catch (e) {}
  }

  var coins = loadCoins();

  function setCoins(n, animate) {
    coins = Math.max(0, Math.round(n));
    saveCoins();
    coinAmountEl.textContent = coins.toLocaleString();
    if (animate) {
      coinPillEl.classList.remove('bump');
      // force reflow so the animation can replay
      void coinPillEl.offsetWidth;
      coinPillEl.classList.add('bump');
    }
    refreshLobbyButtons();
  }

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  function bonusAvailable() {
    var last = null;
    try { last = localStorage.getItem(STORAGE_BONUS); } catch (e) {}
    return last !== todayKey();
  }

  function claimBonus() {
    if (!bonusAvailable()) return;
    try { localStorage.setItem(STORAGE_BONUS, todayKey()); } catch (e) {}
    setCoins(coins + DAILY_BONUS, true);
    toast('🎁 Daily bonus claimed! +' + DAILY_BONUS + ' coins');
  }

  // ---------- lobby ----------
  var selectedCards = 2;
  var selectedSpeed = 4000;

  function refreshLobbyButtons() {
    var cost = selectedCards * CARD_PRICE;
    costLabel.textContent = cost;
    playBtn.disabled = coins < cost;
    playBtn.textContent = coins < cost ? 'NOT ENOUGH COINS' : 'PLAY  ▶';

    if (bonusAvailable()) {
      bonusBtn.disabled = false;
      bonusBtn.textContent = '🎁 Daily Bonus: +' + DAILY_BONUS + ' 🪙';
    } else {
      bonusBtn.disabled = true;
      bonusBtn.textContent = '🎁 Daily bonus claimed — come back tomorrow!';
    }

    // rescue coins only when the player can't afford a single card
    if (coins < CARD_PRICE) {
      rescueBtn.classList.remove('hidden');
    } else {
      rescueBtn.classList.add('hidden');
    }
  }

  function bindPicker(pickerEl, attr, onPick) {
    pickerEl.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('button') : null;
      if (!btn || !pickerEl.contains(btn)) return;
      var buttons = pickerEl.querySelectorAll('button');
      for (var i = 0; i < buttons.length; i++) buttons[i].classList.remove('selected');
      btn.classList.add('selected');
      onPick(parseInt(btn.getAttribute(attr), 10));
    });
  }

  bindPicker(cardPicker, 'data-cards', function (n) {
    selectedCards = n;
    refreshLobbyButtons();
  });

  bindPicker(speedPicker, 'data-speed', function (ms) {
    selectedSpeed = ms;
  });

  bonusBtn.addEventListener('click', claimBonus);

  rescueBtn.addEventListener('click', function () {
    setCoins(coins + RESCUE_COINS, true);
    toast('💝 Rescue coins added! +' + RESCUE_COINS);
  });

  // ---------- game state ----------
  var game = null; // null = in lobby

  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function makeCard() {
    // grid[r*5+c]; column ranges: B 1-15, I 16-30, N 31-45, G 46-60, O 61-75
    var grid = new Array(25);
    for (var c = 0; c < 5; c++) {
      var pool = [];
      for (var n = c * 15 + 1; n <= c * 15 + 15; n++) pool.push(n);
      shuffle(pool);
      for (var r = 0; r < 5; r++) grid[r * 5 + c] = pool[r];
    }
    grid[12] = 0; // FREE space
    return {
      grid: grid,
      daubed: [false, false, false, false, false, false, false, false, false, false,
               false, false, true,  false, false, false, false, false, false, false,
               false, false, false, false, false], // center pre-daubed
      cellEls: [],
      won: false
    };
  }

  function startGame() {
    var stake = selectedCards * CARD_PRICE;
    if (coins < stake) { toast('Not enough coins!'); return; }
    setCoins(coins - stake, true);

    var pool = [];
    for (var n = 1; n <= 75; n++) pool.push(n);
    shuffle(pool);

    game = {
      stake: stake,
      pool: pool,
      called: {},        // number -> true
      callIndex: 0,      // how many drawn
      cards: [],
      autoDaub: autoDaubEl.checked,
      speed: selectedSpeed,
      timer: null,
      paused: false,
      over: false
    };

    for (var i = 0; i < selectedCards; i++) game.cards.push(makeCard());

    renderCards();
    resetCallerUI();

    lobbyScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');
    window.scrollTo(0, 0);

    // first ball after a short beat, then on the chosen interval
    game.timer = setTimeout(tick, 1200);
  }

  function resetCallerUI() {
    ballLetterEl.textContent = '?';
    ballNumberEl.textContent = '–';
    currentBallEl.className = 'current-ball ball-idle';
    recentBallsEl.innerHTML = '';
    callCountEl.textContent = '0 / 75 called';
    progressFillEl.style.width = '0%';
    pauseBtn.textContent = '⏸ Pause';
  }

  function renderCards() {
    cardsArea.innerHTML = '';
    if (game.cards.length > 1) cardsArea.classList.add('multi');
    else cardsArea.classList.remove('multi');

    for (var ci = 0; ci < game.cards.length; ci++) {
      var card = game.cards[ci];
      var cardEl = document.createElement('div');
      cardEl.className = 'bingo-card';

      var header = document.createElement('div');
      header.className = 'card-header';
      for (var h = 0; h < 5; h++) {
        var hs = document.createElement('span');
        hs.className = 'ch-' + LETTERS[h].toLowerCase();
        hs.textContent = LETTERS[h];
        header.appendChild(hs);
      }
      cardEl.appendChild(header);

      var gridEl = document.createElement('div');
      gridEl.className = 'card-grid';

      for (var idx = 0; idx < 25; idx++) {
        var cell = document.createElement('button');
        cell.type = 'button';
        var inner = document.createElement('span');
        if (idx === 12) {
          cell.className = 'cell free daubed';
          inner.textContent = 'FREE';
        } else {
          cell.className = 'cell';
          inner.textContent = game.cards[ci].grid[idx];
          cell.addEventListener('click', makeDaubHandler(ci, idx));
        }
        cell.appendChild(inner);
        gridEl.appendChild(cell);
        card.cellEls.push(cell);
      }

      cardEl.appendChild(gridEl);

      var label = document.createElement('div');
      label.className = 'card-label';
      label.textContent = 'Card ' + (ci + 1);
      cardEl.appendChild(label);

      cardsArea.appendChild(cardEl);
    }
  }

  function makeDaubHandler(ci, idx) {
    return function () {
      if (!game || game.over) return;
      var card = game.cards[ci];
      var num = card.grid[idx];
      var cell = card.cellEls[idx];
      if (card.daubed[idx]) return;
      if (game.called[num]) {
        card.daubed[idx] = true;
        cell.classList.add('daubed');
        cell.classList.remove('called');
        checkWin();
      } else {
        // not called yet — gentle shake
        cell.classList.remove('shake');
        void cell.offsetWidth;
        cell.classList.add('shake');
      }
    };
  }

  // ---------- caller ----------
  function tick() {
    if (!game || game.over || game.paused) return;
    callNext();
    if (game.over) return;
    if (game.callIndex >= 75) { endGame(false); return; }
    game.timer = setTimeout(tick, game.speed);
  }

  function letterFor(num) {
    return LETTERS[Math.floor((num - 1) / 15)];
  }

  function callNext() {
    if (game.callIndex >= 75) return;
    var num = game.pool[game.callIndex];
    game.callIndex++;
    game.called[num] = true;

    var letter = letterFor(num);
    ballLetterEl.textContent = letter;
    ballNumberEl.textContent = num;
    currentBallEl.className = 'current-ball ball-' + letter.toLowerCase();
    currentBallEl.classList.remove('pop');
    void currentBallEl.offsetWidth;
    currentBallEl.classList.add('pop');

    // recent history (newest first, keep 6)
    var rb = document.createElement('span');
    rb.className = 'recent-ball mb-' + letter.toLowerCase();
    rb.textContent = num;
    recentBallsEl.insertBefore(rb, recentBallsEl.firstChild);
    while (recentBallsEl.children.length > 6) {
      recentBallsEl.removeChild(recentBallsEl.lastChild);
    }

    callCountEl.textContent = game.callIndex + ' / 75 called';
    progressFillEl.style.width = ((game.callIndex / 75) * 100) + '%';

    // mark matching cells; auto-daub if enabled
    for (var ci = 0; ci < game.cards.length; ci++) {
      var card = game.cards[ci];
      for (var idx = 0; idx < 25; idx++) {
        if (card.grid[idx] === num && !card.daubed[idx]) {
          if (game.autoDaub) {
            card.daubed[idx] = true;
            card.cellEls[idx].classList.add('daubed');
          } else {
            card.cellEls[idx].classList.add('called');
          }
        }
      }
    }
    if (game.autoDaub) checkWin();
  }

  // ---------- winning ----------
  function findWinningLine(card) {
    for (var li = 0; li < LINES.length; li++) {
      var line = LINES[li];
      var complete = true;
      for (var k = 0; k < 5; k++) {
        if (!card.daubed[line[k]]) { complete = false; break; }
      }
      if (complete) return line;
    }
    return null;
  }

  function checkWin() {
    if (!game || game.over) return;
    for (var ci = 0; ci < game.cards.length; ci++) {
      var line = findWinningLine(game.cards[ci]);
      if (line) {
        var card = game.cards[ci];
        card.won = true;
        card.cellEls[0].parentNode.parentNode.classList.add('won');
        for (var k = 0; k < 5; k++) {
          card.cellEls[line[k]].classList.add('winline');
        }
        endGame(true);
        return;
      }
    }
  }

  function multiplierFor(calls) {
    if (calls <= 25) return 5;
    if (calls <= 35) return 4;
    if (calls <= 45) return 3;
    if (calls <= 55) return 2;
    return 1.5;
  }

  function endGame(won) {
    game.over = true;
    if (game.timer) { clearTimeout(game.timer); game.timer = null; }

    if (won) {
      var mult = multiplierFor(game.callIndex);
      var prize = Math.round(game.stake * mult);
      setCoins(coins + prize, true);
      overlayEmoji.textContent = '🎉';
      overlayTitle.textContent = 'BINGO!';
      overlayText.textContent =
        'You hit bingo in ' + game.callIndex + ' calls — that’s a ×' + mult + ' payout!';
      overlayCoins.textContent = '+' + prize.toLocaleString() + ' 🪙';
      launchConfetti();
    } else {
      overlayEmoji.textContent = '😅';
      overlayTitle.textContent = 'So close!';
      overlayText.textContent = 'All 75 balls were called with no bingo. Better luck next round!';
      overlayCoins.textContent = '';
    }
    overlay.classList.remove('hidden');
  }

  function backToLobby() {
    if (game && game.timer) clearTimeout(game.timer);
    game = null;
    overlay.classList.add('hidden');
    gameScreen.classList.add('hidden');
    lobbyScreen.classList.remove('hidden');
    refreshLobbyButtons();
    window.scrollTo(0, 0);
  }

  // ---------- game controls ----------
  playBtn.addEventListener('click', startGame);
  overlayBtn.addEventListener('click', backToLobby);

  pauseBtn.addEventListener('click', function () {
    if (!game || game.over) return;
    game.paused = !game.paused;
    if (game.paused) {
      if (game.timer) { clearTimeout(game.timer); game.timer = null; }
      pauseBtn.textContent = '▶ Resume';
    } else {
      pauseBtn.textContent = '⏸ Pause';
      game.timer = setTimeout(tick, 600);
    }
  });

  callNowBtn.addEventListener('click', function () {
    if (!game || game.over || game.paused) return;
    if (game.timer) { clearTimeout(game.timer); game.timer = null; }
    callNext();
    if (game.over) return;
    if (game.callIndex >= 75) { endGame(false); return; }
    game.timer = setTimeout(tick, game.speed);
  });

  quitBtn.addEventListener('click', function () {
    if (!game) return;
    if (game.over) { backToLobby(); return; }
    // quitting forfeits the stake — confirm so it isn't a mis-tap
    if (window.confirm('Quit this round? Your stake is not refunded.')) {
      backToLobby();
    }
  });

  // ---------- toast ----------
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.add('hidden');
    }, 2200);
  }

  // ---------- confetti ----------
  var confettiCanvas = $('confetti');
  var confettiCtx = confettiCanvas.getContext('2d');
  var confettiPieces = [];
  var confettiRunning = false;
  var CONFETTI_COLORS = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6', '#4cc9f0', '#a855f7', '#34d399'];

  function sizeConfetti() {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }

  window.addEventListener('resize', sizeConfetti);
  sizeConfetti();

  function launchConfetti() {
    confettiPieces = [];
    for (var i = 0; i < 120; i++) {
      confettiPieces.push({
        x: Math.random() * confettiCanvas.width,
        y: -20 - Math.random() * confettiCanvas.height * 0.5,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        vy: 2 + Math.random() * 3,
        vx: -1.5 + Math.random() * 3,
        rot: Math.random() * Math.PI,
        vrot: -0.1 + Math.random() * 0.2,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)]
      });
    }
    if (!confettiRunning) {
      confettiRunning = true;
      requestAnimationFrame(stepConfetti);
    }
  }

  function stepConfetti() {
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    var alive = false;
    for (var i = 0; i < confettiPieces.length; i++) {
      var p = confettiPieces[i];
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      if (p.y < confettiCanvas.height + 20) alive = true;
      confettiCtx.save();
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rot);
      confettiCtx.fillStyle = p.color;
      confettiCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      confettiCtx.restore();
    }
    if (alive) {
      requestAnimationFrame(stepConfetti);
    } else {
      confettiRunning = false;
      confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    }
  }

  // ---------- init ----------
  setCoins(coins, false);
  refreshLobbyButtons();
})();
