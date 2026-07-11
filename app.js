/* ============================================================
   Bingo Blast — 75-ball bingo with a pounds-sterling balance.
   Plain ES2015-era JavaScript (no optional chaining / nullish
   coalescing) so it also runs on older iPhone Safari.
   ============================================================ */

(function () {
  'use strict';

  // ---------- constants ----------
  var CARD_PRICE = 5;        // £5.00 per ticket
  var START_BALANCE = 50;    // £50.00
  var DAILY_BONUS = 20;      // £20.00
  var RESCUE_CREDIT = 10;    // £10.00
  var LETTERS = ['B', 'I', 'N', 'G', 'O'];

  var STORE = {
    balance: 'bingoBlast.balance',
    legacyCoins: 'bingoBlast.coins',
    bonusDay: 'bingoBlast.lastBonusDay',
    settings: 'bingoBlast.settings',
    stats: 'bingoBlast.stats'
  };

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

  // ---------- storage helpers ----------
  function storeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function storeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  function loadJSON(key, fallback) {
    var raw = storeGet(key);
    if (!raw) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }

  // ---------- elements ----------
  function $(id) { return document.getElementById(id); }

  var balanceAmountEl = $('balanceAmount');
  var balancePillEl = $('balancePill');
  var soundBtn = $('soundBtn');
  var lobbyScreen = $('lobbyScreen');
  var gameScreen = $('gameScreen');
  var statGamesEl = $('statGames');
  var statWinsEl = $('statWins');
  var statBestEl = $('statBest');
  var cardPicker = $('cardPicker');
  var speedPicker = $('speedPicker');
  var autoDaubEl = $('autoDaub');
  var playBtn = $('playBtn');
  var bonusBtn = $('bonusBtn');
  var rescueBtn = $('rescueBtn');
  var currentBallEl = $('currentBall');
  var ballLetterEl = $('ballLetter');
  var ballNumberEl = $('ballNumber');
  var recentBallsEl = $('recentBalls');
  var callCountEl = $('callCount');
  var stakeNoteEl = $('stakeNote');
  var progressFillEl = $('progressFill');
  var pauseBtn = $('pauseBtn');
  var callNowBtn = $('callNowBtn');
  var boardBtn = $('boardBtn');
  var boardPanel = $('boardPanel');
  var boardGrid = $('boardGrid');
  var quitBtn = $('quitBtn');
  var cardsArea = $('cardsArea');
  var overlay = $('overlay');
  var overlayTitle = $('overlayTitle');
  var overlayText = $('overlayText');
  var overlayAmount = $('overlayAmount');
  var playAgainBtn = $('playAgainBtn');
  var overlayBtn = $('overlayBtn');
  var toastEl = $('toast');

  // ---------- money ----------
  function fmt(n) {
    return '£' + n.toFixed(2);
  }

  function loadBalance() {
    var v = storeGet(STORE.balance);
    if (v !== null) {
      var n = parseFloat(v);
      return isNaN(n) ? START_BALANCE : n;
    }
    // migrate the old coin balance (10 coins = £1)
    var legacy = parseInt(storeGet(STORE.legacyCoins), 10);
    if (!isNaN(legacy)) return Math.round(legacy * 10) / 100;
    return START_BALANCE;
  }

  var balance = loadBalance();

  function setBalance(n, animate) {
    balance = Math.max(0, Math.round(n * 100) / 100);
    storeSet(STORE.balance, String(balance));
    balanceAmountEl.textContent = fmt(balance);
    if (animate) {
      balancePillEl.classList.remove('bump');
      // force reflow so the animation can replay
      void balancePillEl.offsetWidth;
      balancePillEl.classList.add('bump');
    }
    refreshLobbyButtons();
  }

  // ---------- stats ----------
  var stats = loadJSON(STORE.stats, { games: 0, wins: 0, best: 0 });

  function saveStats() {
    storeSet(STORE.stats, JSON.stringify(stats));
    statGamesEl.textContent = stats.games;
    statWinsEl.textContent = stats.wins;
    statBestEl.textContent = stats.best > 0 ? fmt(stats.best) : '£0';
  }

  // ---------- settings (persisted) ----------
  var settings = loadJSON(STORE.settings, {});
  var selectedCards = typeof settings.cards === 'number' ? settings.cards : 2;
  var selectedSpeed = typeof settings.speed === 'number' ? settings.speed : 4000;
  var soundOn = settings.sound !== false;
  autoDaubEl.checked = settings.autoDaub === true;

  function saveSettings() {
    storeSet(STORE.settings, JSON.stringify({
      cards: selectedCards,
      speed: selectedSpeed,
      autoDaub: autoDaubEl.checked,
      sound: soundOn
    }));
  }

  function applyPickerSelection(pickerEl, attr, value) {
    var buttons = pickerEl.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) {
      var match = parseInt(buttons[i].getAttribute(attr), 10) === value;
      buttons[i].classList.toggle('selected', match);
    }
  }

  // ---------- daily bonus ----------
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  function bonusAvailable() {
    return storeGet(STORE.bonusDay) !== todayKey();
  }

  function claimBonus() {
    if (!bonusAvailable()) return;
    storeSet(STORE.bonusDay, todayKey());
    setBalance(balance + DAILY_BONUS, true);
    playSound('win');
    toast('Daily bonus added · +' + fmt(DAILY_BONUS));
  }

  // ---------- lobby ----------
  function refreshLobbyButtons() {
    var cost = selectedCards * CARD_PRICE;
    playBtn.disabled = balance < cost;
    playBtn.textContent = balance < cost
      ? 'Insufficient balance'
      : 'Play · ' + fmt(cost);

    if (bonusAvailable()) {
      bonusBtn.disabled = false;
      bonusBtn.textContent = 'Claim daily bonus · ' + fmt(DAILY_BONUS);
    } else {
      bonusBtn.disabled = true;
      bonusBtn.textContent = 'Daily bonus claimed — back tomorrow';
    }

    // free credit only when the player can't afford a single ticket
    rescueBtn.classList.toggle('hidden', balance >= CARD_PRICE);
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
    saveSettings();
    refreshLobbyButtons();
  });

  bindPicker(speedPicker, 'data-speed', function (ms) {
    selectedSpeed = ms;
    saveSettings();
  });

  autoDaubEl.addEventListener('change', saveSettings);

  bonusBtn.addEventListener('click', claimBonus);

  rescueBtn.addEventListener('click', function () {
    setBalance(balance + RESCUE_CREDIT, true);
    toast('Free credit added · +' + fmt(RESCUE_CREDIT));
  });

  // ---------- sound (small WebAudio blips, off switchable) ----------
  var audioCtx = null;

  function ensureAudio() {
    if (!soundOn) return null;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function blip(freq, startIn, duration, volume, type) {
    var ctx = ensureAudio();
    if (!ctx) return;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    var t = ctx.currentTime + startIn;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  function playSound(kind) {
    if (!soundOn) return;
    if (kind === 'call') {
      blip(660, 0, 0.09, 0.06);
    } else if (kind === 'daub') {
      blip(880, 0, 0.08, 0.08);
      blip(1320, 0.05, 0.1, 0.05);
    } else if (kind === 'error') {
      blip(220, 0, 0.12, 0.06, 'square');
    } else if (kind === 'win') {
      blip(523, 0, 0.15, 0.09);
      blip(659, 0.12, 0.15, 0.09);
      blip(784, 0.24, 0.2, 0.09);
      blip(1047, 0.38, 0.35, 0.1);
    }
  }

  function updateSoundBtn() {
    soundBtn.textContent = soundOn ? '🔊' : '🔇';
    soundBtn.classList.toggle('muted', !soundOn);
  }

  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    updateSoundBtn();
    saveSettings();
    if (soundOn) playSound('daub');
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
    var daubed = [];
    for (var i = 0; i < 25; i++) daubed.push(i === 12); // centre pre-marked
    return { grid: grid, daubed: daubed, cellEls: [], cardEl: null, badgeEl: null, won: false };
  }

  function startGame() {
    var stake = selectedCards * CARD_PRICE;
    if (balance < stake) { toast('Insufficient balance'); return; }
    ensureAudio(); // unlock audio inside the tap gesture (iOS requirement)
    stopConfetti(); // don't carry celebration into the next round
    setBalance(balance - stake, true);

    stats.games++;
    saveStats();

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
    renderBoard();
    resetCallerUI();

    overlay.classList.add('hidden');
    lobbyScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');
    window.scrollTo(0, 0);

    // first ball after a short beat, then on the chosen interval
    game.timer = setTimeout(tick, 1200);
  }

  function resetCallerUI() {
    ballLetterEl.textContent = '–';
    ballNumberEl.textContent = '';
    currentBallEl.className = 'current-ball ball-idle';
    recentBallsEl.innerHTML = '';
    callCountEl.textContent = '0 of 75';
    stakeNoteEl.textContent = 'Stake ' + fmt(game.stake);
    progressFillEl.style.width = '0%';
    pauseBtn.textContent = 'Pause';
  }

  // ---------- called-numbers board ----------
  var boardCells = [];

  function renderBoard() {
    boardGrid.innerHTML = '';
    boardCells = [];
    for (var n = 1; n <= 75; n++) {
      var cell = document.createElement('span');
      cell.className = 'board-cell';
      cell.textContent = n;
      boardGrid.appendChild(cell);
      boardCells.push(cell);
    }
  }

  function updateBoard(latestNum) {
    for (var i = 0; i < boardCells.length; i++) {
      boardCells[i].classList.remove('latest');
    }
    if (latestNum) {
      boardCells[latestNum - 1].classList.add('hit');
      boardCells[latestNum - 1].classList.add('latest');
    }
  }

  boardBtn.addEventListener('click', function () {
    var show = boardPanel.classList.contains('hidden');
    boardPanel.classList.toggle('hidden', !show);
    boardBtn.classList.toggle('active', show);
  });

  // ---------- cards ----------
  function renderCards() {
    cardsArea.innerHTML = '';
    cardsArea.classList.toggle('multi', game.cards.length > 1);

    for (var ci = 0; ci < game.cards.length; ci++) {
      var card = game.cards[ci];
      var cardEl = document.createElement('div');
      cardEl.className = 'bingo-card';
      card.cardEl = cardEl;

      var top = document.createElement('div');
      top.className = 'card-top';
      var name = document.createElement('span');
      name.className = 'card-name';
      name.textContent = 'Ticket ' + (ci + 1);
      var badge = document.createElement('span');
      badge.className = 'togo-badge';
      badge.textContent = '4 to go';
      card.badgeEl = badge;
      top.appendChild(name);
      top.appendChild(badge);
      cardEl.appendChild(top);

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
          inner.textContent = card.grid[idx];
          cell.addEventListener('click', makeDaubHandler(ci, idx));
        }
        cell.appendChild(inner);
        gridEl.appendChild(cell);
        card.cellEls.push(cell);
      }

      cardEl.appendChild(gridEl);
      cardsArea.appendChild(cardEl);
      updateBadge(card);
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
        playSound('daub');
        updateBadge(card);
        checkWin();
      } else {
        // not called yet — gentle shake
        playSound('error');
        cell.classList.remove('shake');
        void cell.offsetWidth;
        cell.classList.add('shake');
      }
    };
  }

  // ---------- "N to go" badge ----------
  function bestToGo(card) {
    var best = 5;
    for (var li = 0; li < LINES.length; li++) {
      var need = 0;
      for (var k = 0; k < 5; k++) {
        if (!card.daubed[LINES[li][k]]) need++;
      }
      if (need < best) best = need;
    }
    return best;
  }

  function updateBadge(card) {
    var n = bestToGo(card);
    if (n === 0) {
      card.badgeEl.textContent = 'BINGO';
      card.badgeEl.className = 'togo-badge win';
    } else if (n === 1) {
      card.badgeEl.textContent = '1 to go';
      card.badgeEl.className = 'togo-badge hot';
    } else {
      card.badgeEl.textContent = n + ' to go';
      card.badgeEl.className = 'togo-badge';
    }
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
    playSound('call');

    // recent history (newest first, keep 5)
    var rb = document.createElement('span');
    rb.className = 'recent-ball rb-' + letter.toLowerCase();
    rb.textContent = num;
    recentBallsEl.insertBefore(rb, recentBallsEl.firstChild);
    while (recentBallsEl.children.length > 5) {
      recentBallsEl.removeChild(recentBallsEl.lastChild);
    }

    callCountEl.textContent = game.callIndex + ' of 75';
    progressFillEl.style.width = ((game.callIndex / 75) * 100) + '%';
    updateBoard(num);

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
      if (game.autoDaub) updateBadge(card);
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
      var card = game.cards[ci];
      var line = findWinningLine(card);
      if (line) {
        card.won = true;
        card.cardEl.classList.add('won');
        for (var k = 0; k < 5; k++) {
          card.cellEls[line[k]].classList.add('winline');
        }
        updateBadge(card);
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
      var prize = Math.round(game.stake * mult * 100) / 100;
      setBalance(balance + prize, true);
      stats.wins++;
      if (prize > stats.best) stats.best = prize;
      saveStats();
      overlayTitle.textContent = 'Bingo!';
      overlayTitle.className = 'overlay-title win-title';
      overlayText.textContent =
        'Line completed in ' + game.callIndex + ' calls — a ' + mult + '× payout.';
      overlayAmount.textContent = '+' + fmt(prize);
      playSound('win');
      launchConfetti();
    } else {
      overlayTitle.textContent = 'No luck this time';
      overlayTitle.className = 'overlay-title';
      overlayText.textContent = 'All 75 numbers were called without a line. Better luck next game.';
      overlayAmount.textContent = '';
    }

    var cost = selectedCards * CARD_PRICE;
    playAgainBtn.disabled = balance < cost;
    playAgainBtn.textContent = balance < cost
      ? 'Insufficient balance'
      : 'Play again · ' + fmt(cost);

    overlay.classList.remove('hidden');
  }

  function backToLobby() {
    if (game && game.timer) clearTimeout(game.timer);
    game = null;
    overlay.classList.add('hidden');
    gameScreen.classList.add('hidden');
    boardPanel.classList.add('hidden');
    boardBtn.classList.remove('active');
    lobbyScreen.classList.remove('hidden');
    refreshLobbyButtons();
    window.scrollTo(0, 0);
  }

  // ---------- game controls ----------
  playBtn.addEventListener('click', startGame);
  overlayBtn.addEventListener('click', backToLobby);

  playAgainBtn.addEventListener('click', function () {
    if (game && game.timer) clearTimeout(game.timer);
    game = null;
    startGame();
  });

  function setPaused(paused) {
    if (!game || game.over || game.paused === paused) return;
    game.paused = paused;
    if (paused) {
      if (game.timer) { clearTimeout(game.timer); game.timer = null; }
      pauseBtn.textContent = 'Resume';
    } else {
      pauseBtn.textContent = 'Pause';
      game.timer = setTimeout(tick, 600);
    }
  }

  pauseBtn.addEventListener('click', function () {
    if (!game || game.over) return;
    setPaused(!game.paused);
  });

  // QoL: auto-pause when the app/tab goes to the background so
  // no numbers are called while the player isn't looking
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && game && !game.over && !game.paused) {
      setPaused(true);
      toast('Game paused while you were away');
    }
  });

  callNowBtn.addEventListener('click', function () {
    if (!game || game.over) return;
    if (game.paused) { setPaused(false); return; }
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
    if (window.confirm('Quit this game? Your ' + fmt(game.stake) + ' stake is not refunded.')) {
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
  var CONFETTI_COLORS = ['#e35d6a', '#e0a13e', '#f5c96b', '#3aa99f', '#4a9fd4', '#9b6dd6', '#7dd3ae'];

  function sizeConfetti() {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  }

  window.addEventListener('resize', sizeConfetti);
  sizeConfetti();

  function stopConfetti() {
    confettiPieces = [];
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
  }

  function launchConfetti() {
    confettiPieces = [];
    for (var i = 0; i < 110; i++) {
      confettiPieces.push({
        x: Math.random() * confettiCanvas.width,
        y: -20 - Math.random() * confettiCanvas.height * 0.5,
        w: 5 + Math.random() * 5,
        h: 7 + Math.random() * 7,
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
  applyPickerSelection(cardPicker, 'data-cards', selectedCards);
  applyPickerSelection(speedPicker, 'data-speed', selectedSpeed);
  updateSoundBtn();
  setBalance(balance, false);
  saveStats();
  refreshLobbyButtons();
})();
