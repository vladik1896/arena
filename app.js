/* ============================================================
   АРЕНА ПИТОМЦЕВ — логика игры
   ============================================================ */
(() => {
  'use strict';

  const CFG = {
    botUrl: 'https://t.me/ArenaPo4initBot/arena',
    channelUrl: 'https://t.me/vlad_po4init',
    instagramUrl: 'https://www.instagram.com/vlad_po4init/',
    storageKey: 'arena_pets_v1',
  };

  const tg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
  const $ = (id) => document.getElementById(id);

  // ----------------------------------------------------------
  // Telegram SDK (мягко: если открыто в браузере — всё работает)
  // ----------------------------------------------------------
  function initTelegram() {
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      if (tg.setHeaderColor) tg.setHeaderColor('#090c17');
      if (tg.setBackgroundColor) tg.setBackgroundColor('#070912');
    } catch (e) { /* ignore */ }
  }
  function hapticImpact(style = 'light') {
    try { if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred(style); } catch (e) {}
  }
  function hapticNotify(type = 'success') {
    try { if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(type); } catch (e) {}
  }
  function hapticSelect() {
    try { if (tg && tg.HapticFeedback) tg.HapticFeedback.selectionChanged(); } catch (e) {}
  }

  // ----------------------------------------------------------
  // Хранилище (localStorage)
  // ----------------------------------------------------------
  const DEFAULTS = {
    selectedId: null,
    stats: { wins: 0, losses: 0, streak: 0, bestStreak: 0, battles: 0 },
  };

  function loadStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(CFG.storageKey) || 'null');
      if (!raw || typeof raw !== 'object') return JSON.parse(JSON.stringify(DEFAULTS));
      return {
        selectedId: raw.selectedId || null,
        stats: Object.assign({}, DEFAULTS.stats, raw.stats || {}),
      };
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULTS));
    }
  }
  function saveStore() {
    try { localStorage.setItem(CFG.storageKey, JSON.stringify(store)); } catch (e) {}
  }

  const store = loadStore();

  // ----------------------------------------------------------
  // Состояние
  // ----------------------------------------------------------
  const state = {
    pets: [],
    season: '',
    battle: null,
    battleToken: 0,
    lastResult: null,
  };
  let lastShareText = '';
  let toastTimer = null;

  // ----------------------------------------------------------
  // Утилиты
  // ----------------------------------------------------------
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function clampInt(val, min, max, fallback) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function normalizePet(p) {
    if (!p || !p.id || !p.name) return null;
    const color = /^#[0-9a-fA-F]{3,8}$/.test(String(p.color || '')) ? String(p.color) : '#8b7bff';
    return {
      id: String(p.id),
      name: String(p.name).slice(0, 40),
      emoji: String(p.emoji || '❓').slice(0, 8),
      hp: clampInt(p.hp, 1, 999, 100),
      atk: clampInt(p.atk, 1, 99, 15),
      spd: clampInt(p.spd, 1, 99, 5),
      color,
      tagline: String(p.tagline || '').slice(0, 80),
      author: String(p.author || 'Подписчик').slice(0, 30),
      starter: Boolean(p.starter),
    };
  }

  function getPet(id) {
    return state.pets.find((p) => p.id === id) || null;
  }

  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ----------------------------------------------------------
  // Загрузка данных
  // ----------------------------------------------------------
  async function loadData() {
    try {
      const res = await fetch('data/pets.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const pets = Array.isArray(data && data.pets) ? data.pets.map(normalizePet).filter(Boolean) : [];
      if (!pets.length) throw new Error('empty pets list');

      state.pets = pets;
      state.season = (data.season && data.season.label) ? String(data.season.label) : 'Сезон 1';

      if (!getPet(store.selectedId)) store.selectedId = null;
      saveStore();

      $('season-label').textContent = state.season;
      $('roster-count').textContent = String(state.pets.length);
      renderRoster();
      renderStats();
      updateCta();
    } catch (err) {
      $('roster').innerHTML = '<div class="roster-error">Не удалось загрузить бойцов.<br>Открой игру по HTTPS-ссылке или запусти локальный сервер.</div>';
      $('season-label').textContent = 'ошибка загрузки';
    }
  }

  // ----------------------------------------------------------
  // Витрина
  // ----------------------------------------------------------
  function renderRoster() {
    const roster = $('roster');
    roster.innerHTML = '';
    state.pets.forEach((pet) => {
      const selected = pet.id === store.selectedId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pet-card' + (selected ? ' is-selected' : '');
      btn.dataset.id = pet.id;
      btn.style.setProperty('--accent', pet.color);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.innerHTML = `
        <span class="pet-check" aria-hidden="true">✓</span>
        <span class="pet-emoji" aria-hidden="true">${escapeHtml(pet.emoji)}</span>
        <span class="pet-name">${escapeHtml(pet.name)}</span>
        <span class="pet-tagline">${escapeHtml(pet.tagline)}</span>
        <span class="pet-stats">
          <span class="chip"><i>❤️</i>${pet.hp}</span>
          <span class="chip"><i>⚔️</i>${pet.atk}</span>
          <span class="chip"><i>⚡</i>${pet.spd}</span>
        </span>
        <span class="pet-author">${pet.starter ? 'стартовый боец' : 'от ' + escapeHtml(pet.author)}</span>
      `;
      btn.addEventListener('click', () => selectPet(pet.id));
      roster.appendChild(btn);
    });
  }

  function selectPet(id) {
    if (!getPet(id)) return;
    if (store.selectedId === id) return;
    store.selectedId = id;
    saveStore();
    hapticSelect();
    renderRoster();
    updateCta();
  }

  function updateCta() {
    const pet = getPet(store.selectedId);
    $('cta-pet').textContent = pet ? `${pet.emoji} ${pet.name}` : 'не выбран';
    $('btn-fight').disabled = !pet;
  }

  function renderStats() {
    const s = store.stats;
    $('stat-wins').textContent = String(s.wins || 0);
    $('stat-losses').textContent = String(s.losses || 0);
    $('stat-streak').textContent = String(s.streak || 0);
  }

  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((el) => el.classList.remove('is-active'));
    $(name === 'battle' ? 'screen-battle' : 'screen-roster').classList.add('is-active');
    window.scrollTo(0, 0);
  }

  // ----------------------------------------------------------
  // Бой: запуск и UI
  // ----------------------------------------------------------
  function pickOpponent(playerId) {
    const pool = state.pets.filter((p) => p.id !== playerId);
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function alive(token) {
    return state.battle && state.battle.token === token;
  }

  function setHp(side, hp, max) {
    const pct = Math.max(0, Math.min(100, (hp / max) * 100));
    const bar = $(side + '-hp');
    bar.style.width = pct + '%';
    bar.classList.toggle('low', hp > 0 && pct <= 28);
    $(side + '-hptext').textContent = `${Math.max(0, hp)}/${max}`;
  }

  function setLog(text) {
    const el = $('battle-log');
    el.textContent = text;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function spawnFloat(side, text, cls) {
    const layer = $('float-layer');
    const el = document.createElement('div');
    el.className = 'float-num' + (cls ? ' ' + cls : '');
    const baseX = side === 'enemy' ? 72 : 28;
    const x = baseX + (Math.random() * 10 - 5);
    const y = 40 + Math.random() * 10;
    el.style.left = x + '%';
    el.style.top = y + '%';
    el.textContent = text;
    layer.appendChild(el);
    const remove = () => el.remove();
    el.addEventListener('animationend', remove, { once: true });
    setTimeout(remove, 1200);
  }

  function startBattle() {
    const player = getPet(store.selectedId);
    if (!player) { toast('Сначала выбери бойца'); return; }
    const enemy = pickOpponent(player.id) || player;

    const token = ++state.battleToken;
    state.battle = { player, enemy, token, finished: false };

    const result = $('battle-result');
    result.classList.add('hidden');
    $('result-card').className = 'result-card';
    $('float-layer').innerHTML = '';
    $('battle-log').textContent = 'Бойцы выходят на арену…';

    const arena = $('arena');
    arena.classList.remove('is-intro', 'is-shaking');

    const fp = $('fighter-player');
    const fe = $('fighter-enemy');
    fp.className = 'fighter fighter-player';
    fe.className = 'fighter fighter-enemy';
    fp.style.setProperty('--accent', player.color);
    fe.style.setProperty('--accent', enemy.color);
    $('player-emoji').textContent = player.emoji;
    $('enemy-emoji').textContent = enemy.emoji;
    $('player-name').textContent = player.name;
    $('enemy-name').textContent = enemy.name;
    setHp('player', player.hp, player.hp);
    setHp('enemy', enemy.hp, enemy.hp);
    $('battle-back').disabled = true;

    showScreen('battle');
    runBattle(token);
  }

  async function runBattle(token) {
    const b = state.battle;
    if (!b || b.token !== token) return;
    const { player, enemy } = b;
    const arena = $('arena');

    // интро VS
    arena.classList.remove('is-intro');
    void arena.offsetWidth;
    arena.classList.add('is-intro');
    setLog(`${player.emoji} ${player.name} против ${enemy.emoji} ${enemy.name}`);
    await sleep(950);
    if (!alive(token)) return;
    arena.classList.remove('is-intro');

    let hpP = player.hp;
    let hpE = enemy.hp;

    let playerTurn;
    if (player.spd === enemy.spd) playerTurn = Math.random() < 0.5;
    else playerTurn = player.spd > enemy.spd;

    setLog(playerTurn
      ? `⚡ ${player.name} быстрее — бьёт первым!`
      : `⚡ ${enemy.name} быстрее — бьёт первым!`);
    await sleep(600);
    if (!alive(token)) return;

    let guard = 0;
    while (hpP > 0 && hpE > 0 && guard++ < 300) {
      if (!alive(token)) return;
      if (playerTurn) {
        const res = await performAttack(token, 'player', player, enemy);
        if (!res) return;
        if (res.hit) hpE = Math.max(0, hpE - res.dmg);
        setHp('enemy', hpE, enemy.hp);
        if (hpE <= 0) break;
      } else {
        const res = await performAttack(token, 'enemy', enemy, player);
        if (!res) return;
        if (res.hit) hpP = Math.max(0, hpP - res.dmg);
        setHp('player', hpP, player.hp);
        if (hpP <= 0) break;
      }
      playerTurn = !playerTurn;
    }
    if (!alive(token)) return;

    const playerWon = hpE <= 0;
    const defeatedSide = playerWon ? 'enemy' : 'player';
    const defeated = playerWon ? enemy : player;
    $(defeatedSide === 'enemy' ? 'fighter-enemy' : 'fighter-player').classList.add('is-defeated');
    setLog(`💀 ${defeated.name} повержен!`);
    await sleep(950);
    if (!alive(token)) return;

    finishBattle(token, playerWon);
  }

  async function performAttack(token, side, attacker, defender) {
    const isPlayer = side === 'player';
    const atkEl = $(isPlayer ? 'fighter-player' : 'fighter-enemy');
    const defEl = $(isPlayer ? 'fighter-enemy' : 'fighter-player');
    const defSide = isPlayer ? 'enemy' : 'player';
    const arena = $('arena');

    // шанс уклонения у более быстрого
    const dodgeChance = Math.max(0, Math.min(0.2, (defender.spd - attacker.spd) * 0.015));
    const dodged = Math.random() < dodgeChance;

    atkEl.classList.remove('is-attacking');
    void atkEl.offsetWidth;
    atkEl.classList.add('is-attacking');
    hapticImpact('light');

    if (dodged) {
      await sleep(170);
      if (!alive(token)) return null;
      spawnFloat(defSide, 'мимо', 'miss');
      setLog(`💨 ${defender.emoji} ${defender.name} уклоняется!`);
      await sleep(540);
      if (!alive(token)) return null;
      atkEl.classList.remove('is-attacking');
      return { hit: false, dmg: 0 };
    }

    const crit = Math.random() < 0.12;
    const dmg = Math.max(1, Math.round(attacker.atk * (0.85 + Math.random() * 0.3) * (crit ? 1.55 : 1)));

    await sleep(170);
    if (!alive(token)) return null;

    defEl.classList.remove('is-hit');
    void defEl.offsetWidth;
    defEl.classList.add('is-hit');
    spawnFloat(defSide, crit ? `КРИТ ${dmg}!` : `-${dmg}`, crit ? 'crit' : '');

    if (crit) {
      arena.classList.remove('is-shaking');
      void arena.offsetWidth;
      arena.classList.add('is-shaking');
      hapticImpact('heavy');
      setLog(`🔥 КРИТ! ${attacker.emoji} ${attacker.name} наносит ${dmg} урона!`);
    } else {
      setLog(`${attacker.emoji} ${attacker.name} бьёт на ${dmg}`);
    }

    await sleep(crit ? 720 : 610);
    if (!alive(token)) return null;
    atkEl.classList.remove('is-attacking');
    defEl.classList.remove('is-hit');
    return { hit: true, dmg, crit };
  }

  function finishBattle(token, playerWon) {
    const b = state.battle;
    if (!b || b.token !== token) return;
    b.finished = true;

    const { player, enemy } = b;
    const stats = store.stats;
    stats.battles = (stats.battles || 0) + 1;
    if (playerWon) {
      stats.wins = (stats.wins || 0) + 1;
      stats.streak = (stats.streak || 0) + 1;
      stats.bestStreak = Math.max(stats.bestStreak || 0, stats.streak);
    } else {
      stats.losses = (stats.losses || 0) + 1;
      stats.streak = 0;
    }
    saveStore();
    renderStats();

    const winner = playerWon ? player : enemy;
    const loser = playerWon ? enemy : player;
    state.lastResult = {
      player, enemy, playerWon, winner, loser,
      streak: stats.streak, wins: stats.wins, losses: stats.losses,
      bestStreak: stats.bestStreak,
    };

    $('battle-back').disabled = false;

    $('result-card').className = 'result-card ' + (playerWon ? 'win' : 'lose');
    $('result-title').textContent = playerWon ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ';
    $('result-emoji').textContent = winner.emoji;

    if (playerWon) {
      $('result-text').innerHTML =
        `<b>${escapeHtml(player.emoji + ' ' + player.name)}</b> разносит ${escapeHtml(enemy.emoji + ' ' + enemy.name)}!`;
    } else {
      $('result-text').innerHTML =
        `<b>${escapeHtml(winner.emoji + ' ' + winner.name)}</b> одолел твоего бойца. Реванш?`;
    }

    let statsHtml = `
      <span>🏆 Побед: ${stats.wins}</span>
      <span>💀 Поражений: ${stats.losses}</span>
      <span>🔥 Серия: ${stats.streak}</span>
    `;
    if (stats.bestStreak > 1) {
      statsHtml += `<span>⭐ Рекорд серии: ${stats.bestStreak}</span>`;
    }
    $('result-stats').innerHTML = statsHtml;

    $('battle-result').classList.remove('hidden');
    hapticNotify(playerWon ? 'success' : 'error');
  }

  function backToRoster() {
    state.battleToken++;
    state.battle = null;
    closeShareModal();
    showScreen('roster');
    renderStats();
    updateCta();
  }

  // ----------------------------------------------------------
  // Шаринг результата
  // ----------------------------------------------------------
  function buildShareText(res) {
    if (res.playerWon) {
      return `⚔️ ${res.player.emoji} ${res.player.name} побеждает ${res.enemy.emoji} ${res.enemy.name} в «Арене питомцев»! Серия побед: ${res.streak} 🔥 Выбери своего бойца:`;
    }
    return `⚔️ ${res.winner.emoji} ${res.winner.name} одолел моего ${res.player.emoji} ${res.player.name} в «Арене питомцев». Пойду возьму реванш! Свой боец:`;
  }

  function openShareModal() {
    const res = state.lastResult;
    if (!res) return;
    lastShareText = buildShareText(res);
    const draw = () => {
      try {
        const dataUrl = drawShareCard(res);
        $('share-preview').src = dataUrl;
        $('btn-download').href = dataUrl;
        $('btn-download').setAttribute('download', `arena-result-${Date.now()}.png`);
      } catch (e) {
        toast('Не удалось нарисовать карточку');
      }
    };
    const fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    Promise.race([fontsReady, sleep(700)]).then(draw, draw);
    $('modal-share').classList.remove('hidden');
  }

  function closeShareModal() {
    $('modal-share').classList.add('hidden');
  }

  function shareToTelegram() {
    const text = lastShareText || buildShareText(state.lastResult || {
      playerWon: true,
      player: { emoji: '⚔️', name: 'Мой боец' },
      enemy: { emoji: '🐱', name: 'Соперник' },
      winner: { emoji: '⚔️', name: 'Мой боец' },
      streak: 0,
    });
    const url = `https://t.me/share/url?url=${encodeURIComponent(CFG.botUrl)}&text=${encodeURIComponent(text)}`;
    if (tg && tg.openTelegramLink) {
      try { tg.openTelegramLink(url); return; } catch (e) {}
    }
    window.open(url, '_blank', 'noopener');
  }

  function hexToRgb(hex) {
    let h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return [139, 123, 255];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, cx, y, maxWidth, lineHeight, maxLines = 2) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width <= maxWidth || !line) {
        line = test;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    const shown = lines.slice(0, maxLines);
    const startY = y - ((shown.length - 1) * lineHeight) / 2;
    shown.forEach((ln, i) => {
      let txt = ln;
      if (i === maxLines - 1 && lines.length > maxLines) {
        txt = ln.replace(/\s*\S*$/, '') + '…';
      }
      ctx.fillText(txt, cx, startY + i * lineHeight);
    });
  }

  function drawShareCard(res) {
    const W = 1080, H = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const win = res.playerWon;

    // фон
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#080b18');
    bg.addColorStop(0.5, '#111330');
    bg.addColorStop(1, '#1c1035');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // цветные свечения
    const blob = (x, y, r, color) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    blob(900, 180, 560, 'rgba(139,123,255,0.5)');
    blob(120, 820, 460, 'rgba(77,227,193,0.22)');
    blob(540, 1760, 680, win ? 'rgba(255,150,60,0.35)' : 'rgba(255,77,109,0.3)');

    // сетка
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= W; x += 90) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 90) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // рамка
    roundRectPath(ctx, 30, 30, W - 60, H - 60, 56);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    // шапка
    ctx.fillStyle = '#8d93b8';
    ctx.font = '600 28px Rubik, Arial, sans-serif';
    ctx.fillText('ВЛАД ПОЧИНИТ  ·  ВАЙБКОДИМ С ПОДПИСЧИКАМИ', W / 2, 124);

    ctx.fillStyle = '#f4f6ff';
    ctx.font = '400 78px "Russo One", "Arial Black", sans-serif';
    ctx.fillText('АРЕНА ПИТОМЦЕВ', W / 2, 232);

    // бейдж результата
    const label = win ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ';
    ctx.font = '400 104px "Russo One", "Arial Black", sans-serif';
    const tw = ctx.measureText(label).width;
    const bw = tw + 130, bh = 154;
    const bx = (W - bw) / 2, by = 300;
    roundRectPath(ctx, bx, by, bw, bh, 77);
    if (win) {
      const badgeGrad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      badgeGrad.addColorStop(0, '#ffe08a');
      badgeGrad.addColorStop(0.45, '#ffb347');
      badgeGrad.addColorStop(1, '#ff7a45');
      ctx.fillStyle = badgeGrad;
      ctx.fill();
      ctx.fillStyle = '#1b1024';
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,77,109,0.5)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#ff8aa0';
    }
    ctx.textBaseline = 'middle';
    ctx.fillText(label, W / 2, by + bh / 2 + 6);

    // бойцы: игрок слева, соперник справа
    const drawFighter = (pet, cx, y, radius, isWinner) => {
      const accent = pet.color || '#8b7bff';
      if (isWinner) {
        blob(cx, y, radius * 2.2, rgba(accent, 0.55));
        roundRectPath(ctx, cx - radius - 14, y - radius - 14, (radius + 14) * 2, (radius + 14) * 2, (radius + 14) * 2);
        ctx.fillStyle = rgba(accent, 0.16);
        ctx.fill();
        ctx.strokeStyle = rgba(accent, 0.85);
        ctx.lineWidth = 6;
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.62;
        roundRectPath(ctx, cx - radius - 14, y - radius - 14, (radius + 14) * 2, (radius + 14) * 2, (radius + 14) * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // эмодзи в canvas наследует альфу fillStyle, поэтому цвет обязательно непрозрачный
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = isWinner ? 1 : 0.62;
      ctx.textBaseline = 'middle';
      ctx.font = `210px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.fillText(pet.emoji, cx, y + 8);
      if (isWinner) {
        ctx.globalAlpha = 1;
        ctx.font = '96px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        ctx.fillText('👑', cx, y - radius - 66);
      }
      ctx.restore();

      // имя
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = isWinner ? '#ffffff' : '#b9bedf';
      ctx.font = '700 42px Rubik, Arial, sans-serif';
      wrapCanvasText(ctx, pet.name, cx, 1068, radius * 1.9, 46, 2);
    };

    const leftX = 300, rightX = 780, fy = 760, fr = 200;
    drawFighter(res.player, leftX, fy, fr, win);
    drawFighter(res.enemy, rightX, fy, fr, !win);

    // VS по центру
    ctx.textBaseline = 'middle';
    ctx.font = '400 54px "Russo One", "Arial Black", sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.shadowColor = 'rgba(255,122,69,0.9)';
    ctx.shadowBlur = 24;
    ctx.fillText('VS', W / 2, fy - 40);
    ctx.shadowBlur = 0;

    // панель счёта
    const px = 100, py = 1230, pw = W - 200, ph = 190;
    roundRectPath(ctx, px, py, pw, ph, 40);
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const cells = [
      { num: res.wins, label: 'ПОБЕД' },
      { num: res.losses, label: 'ПОРАЖЕНИЙ' },
      { num: res.streak, label: 'СЕРИЯ' },
    ];
    cells.forEach((cell, i) => {
      const cx = px + pw * ((i + 0.5) / 3);
      ctx.fillStyle = '#ffffff';
      ctx.font = '400 68px "Russo One", "Arial Black", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(cell.num), cx, py + 78);
      ctx.fillStyle = '#8d93b8';
      ctx.font = '600 22px Rubik, Arial, sans-serif';
      ctx.fillText(cell.label, cx, py + 142);
      if (i < cells.length - 1) {
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px + pw * ((i + 1) / 3), py + 42);
        ctx.lineTo(px + pw * ((i + 1) / 3), py + ph - 42);
        ctx.stroke();
      }
    });

    // подвал
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(140, 1520);
    ctx.lineTo(W - 140, 1520);
    ctx.stroke();

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f4f6ff';
    ctx.font = '700 40px Rubik, Arial, sans-serif';
    ctx.fillText('Кидай идею бойца в комменты', W / 2, 1622);
    ctx.fillStyle = '#8d93b8';
    ctx.font = '400 30px Rubik, Arial, sans-serif';
    ctx.fillText('Самый залайканный попадёт в Арену', W / 2, 1682);

    ctx.fillStyle = '#4de3c1';
    ctx.font = '700 34px Rubik, Arial, sans-serif';
    ctx.fillText('@vlad_po4init  ·  t.me/vlad_po4init', W / 2, 1790);

    return canvas.toDataURL('image/png');
  }

  // ----------------------------------------------------------
  // События
  // ----------------------------------------------------------
  function bindEvents() {
    $('btn-fight').addEventListener('click', startBattle);

    $('battle-back').addEventListener('click', () => {
      if (state.battle && !state.battle.finished) return;
      backToRoster();
    });

    $('btn-again').addEventListener('click', () => {
      hapticImpact('light');
      startBattle();
    });

    $('btn-to-roster').addEventListener('click', backToRoster);
    $('btn-share').addEventListener('click', openShareModal);

    $('modal-close').addEventListener('click', closeShareModal);
    $('modal-share').addEventListener('click', (e) => {
      if (e.target === $('modal-share')) closeShareModal();
    });
    $('btn-tg-share').addEventListener('click', shareToTelegram);
    $('btn-download').addEventListener('click', () => {
      toast('Карточка сохраняется…');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeShareModal();
    });
  }

  // ----------------------------------------------------------
  // Старт
  // ----------------------------------------------------------
  initTelegram();
  bindEvents();
  loadData();
})();
