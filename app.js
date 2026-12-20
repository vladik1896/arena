/* ============================================================
   АРЕНА ПИТОМЦЕВ — логика игры
   Пошаговые бои: игрок выбирает действие, затем отвечает компьютер.
   ============================================================ */
(() => {
  'use strict';

  const CFG = {
    botUrl: 'https://t.me/ArenaPo4initBot/arena',
    channelUrl: 'https://t.me/vlad_po4init',
    instagramUrl: 'https://www.instagram.com/vlad_po4init/',
    storageKey: 'arena_pets_v1',
    playerKey: 'arena_player_id_v1',
    nickKey: 'arena_nick_v1',
    raidDemoKey: 'arena_raid_demo_v1',
  };

  // Константы боевой системы
  const MANA_REGEN = 5;       // сколько маны восстанавливается в начале своего хода
  const RAGE_MAX = 3;         // делений ярости до ультимейта
  const CRIT_CHANCE = 0.12;
  const CRIT_MULT = 1.5;
  const DODGE_PER_SPD = 0.022;
  const DODGE_CAP = 0.22;

  const STRIKE = {
    name: 'Удар',
    icon: '👊',
    cost: 0,
    power: 1.0,
    desc: 'Обычный удар: 100% силы атаки. Не тратит ману.',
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
    lastBattleMode: 'normal',
    raid: null,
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
  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  // Иконка бойца: если у питомца есть картинка (поле image), показываем её,
  // иначе — эмодзи. Так работает и на витрине, и в бою, и в модалках.
  function petVisualHtml(pet, className) {
    if (pet && pet.image) {
      return `<img class="${className || 'pet-img'}" src="${escapeHtml(pet.image)}" alt="${escapeHtml(pet.emoji || '')}" draggable="false">`;
    }
    return escapeHtml(pet && pet.emoji ? pet.emoji : '❓');
  }

  function setPetVisual(el, pet) {
    if (!el) return;
    if (pet && pet.image) {
      el.classList.add('has-img');
      el.innerHTML = petVisualHtml(pet, 'pet-img');
    } else {
      el.classList.remove('has-img');
      el.textContent = pet && pet.emoji ? pet.emoji : '';
    }
  }

  const petImageCache = new Map();
  const petImagePromises = new Map();

  function loadPetImage(pet) {
    if (!pet || !pet.image) return Promise.resolve(null);
    const key = pet.image;
    if (petImageCache.has(key)) return Promise.resolve(petImageCache.get(key));
    if (!petImagePromises.has(key)) {
      const promise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          petImageCache.set(key, img);
          resolve(img);
        };
        img.onerror = () => resolve(null);
        img.src = key;
      });
      petImagePromises.set(key, promise);
    }
    return petImagePromises.get(key);
  }

  function getLoadedPetImage(pet) {
    return pet && pet.image && petImageCache.has(pet.image) ? petImageCache.get(pet.image) : null;
  }

  function normalizeSkill(raw, fallbackName) {
    if (!raw || typeof raw !== 'object') return null;
    const hasBuff = Number(raw.buffMult) > 1;
    const hasPower = Number(raw.power) > 0;
    const healPercent = clampNum(raw.healPercent, 0, 0.9, 0);
    const shieldPercent = clampNum(raw.shieldPercent, 0, 0.9, 0);
    const lifesteal = clampNum(raw.lifesteal, 0, 1, 0);
    const skill = {
      name: String(raw.name || fallbackName || 'Умение').slice(0, 36),
      icon: String(raw.icon || '✨').slice(0, 8),
      cost: clampInt(raw.cost, 0, 99, 0),
      power: hasPower ? clampNum(raw.power, 0, 5, 0) : 0,
      healPercent,
      shieldPercent,
      lifesteal,
      buffMult: hasBuff ? clampNum(raw.buffMult, 1, 3, 1) : 1,
      buffTurns: hasBuff ? clampInt(raw.buffTurns, 1, 5, 2) : 0,
      desc: String(raw.desc || '').slice(0, 260),
    };
    if (skill.power === 0 && healPercent === 0 && shieldPercent === 0 && lifesteal === 0 && skill.buffMult <= 1) {
      return null;
    }
    return skill;
  }

  function defaultSkills() {
    return [
      normalizeSkill({
        name: 'Магический удар', icon: '✨', cost: 8, power: 1.25,
        desc: 'Простой магический удар: 125% урона.',
      }),
      normalizeSkill({
        name: 'Магический щит', icon: '🛡️', cost: 11, shieldPercent: 0.25,
        desc: 'Ставит щит на 25% максимального здоровья.',
      }),
    ];
  }

  function normalizePet(p) {
    if (!p || !p.id || !p.name) return null;
    const color = /^#[0-9a-fA-F]{3,8}$/.test(String(p.color || '')) ? String(p.color) : '#8b7bff';
    let skills = Array.isArray(p.skills)
      ? p.skills.map((s, i) => normalizeSkill(s, 'Умение ' + (i + 1))).filter(Boolean).slice(0, 2)
      : [];
    if (skills.length < 2) {
      const fallback = defaultSkills();
      while (skills.length < 2) skills.push(fallback[skills.length]);
    }
    let ultimate = normalizeSkill(p.ultimate, 'Ультимейт');
    if (!ultimate) {
      ultimate = normalizeSkill({
        name: 'Решающий удар', icon: '💥', power: 1.8,
        desc: 'Мощный удар: 180% урона. Не промахивается.',
      });
    }
    return {
      id: String(p.id),
      name: String(p.name).slice(0, 40),
      emoji: String(p.emoji || '❓').slice(0, 8),
      image: typeof p.image === 'string' ? p.image.trim().slice(0, 200) : '',
      hp: clampInt(p.hp, 1, 999, 100),
      atk: clampInt(p.atk, 1, 99, 15),
      spd: clampInt(p.spd, 1, 99, 5),
      mana: clampInt(p.mana, 1, 200, 40),
      color,
      tagline: String(p.tagline || '').slice(0, 80),
      author: String(p.author || 'Подписчик').slice(0, 30),
      starter: Boolean(p.starter),
      skills,
      ultimate,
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
  // Игрок, ник и мелкие утилиты рейда
  // ----------------------------------------------------------
  let cachedPlayerId = null;

  function getPlayerId() {
    if (cachedPlayerId) return cachedPlayerId;
    let id = '';
    try { id = localStorage.getItem(CFG.playerKey) || ''; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(CFG.playerKey, id); } catch (e) {}
    }
    cachedPlayerId = id;
    return id;
  }

  function tgUser() {
    try { return (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) || null; } catch (e) { return null; }
  }

  function getNick() {
    let saved = '';
    try { saved = localStorage.getItem(CFG.nickKey) || ''; } catch (e) {}
    if (saved) return saved;
    const u = tgUser();
    if (u) {
      if (u.username) return '@' + String(u.username).slice(0, 19);
      const full = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
      if (full) return Array.from(full).slice(0, 20).join('');
    }
    return 'Боец-' + getPlayerId().slice(-4).toUpperCase();
  }

  function setNick(nick) {
    const clean = Array.from(String(nick || '').replace(/\s+/g, ' ').trim()).slice(0, 20).join('').trim();
    if (!clean) return false;
    try { localStorage.setItem(CFG.nickKey, clean); } catch (e) {}
    return true;
  }

  const formatNum = (n) => Number(n || 0).toLocaleString('ru-RU');

  function plural(n, one, few, many) {
    const abs = Math.abs(Number(n) || 0) % 100;
    const n1 = abs % 10;
    if (abs >= 11 && abs <= 19) return many;
    if (n1 === 1) return one;
    if (n1 >= 2 && n1 <= 4) return few;
    return many;
  }

  function makeBattleId() {
    return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  }

  function formatLeft(ms) {
    const totalMin = Math.max(0, Math.floor(ms / 60000));
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return `${d} д ${h} ч`;
    if (h > 0) return `${h} ч ${m} мин`;
    return `${Math.max(1, m)} мин`;
  }

  // ----------------------------------------------------------
  // Загрузка данных
  // ----------------------------------------------------------
  async function loadData() {
    try {
      const [res, raidRes] = await Promise.all([
        fetch('data/pets.json', { cache: 'no-store' }),
        fetch('data/raid.json', { cache: 'no-store' }).catch(() => null),
      ]);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const pets = Array.isArray(data && data.pets) ? data.pets.map(normalizePet).filter(Boolean) : [];
      if (!pets.length) throw new Error('empty pets list');

      state.pets = pets;
      state.season = (data.season && data.season.label) ? String(data.season.label) : 'Сезон 1';

      if (raidRes && raidRes.ok) {
        try { initRaid(await raidRes.json()); } catch (e) { state.raid = null; }
      }

      if (!getPet(store.selectedId)) store.selectedId = null;
      saveStore();

      $('season-label').textContent = state.season;
      $('roster-count').textContent = String(state.pets.length);
      renderRoster();
      renderStats();
      updateCta();
      renderRaidCard();
      refreshRaid();
    } catch (err) {
      $('roster').innerHTML = '<div class="roster-error">Не удалось загрузить бойцов.<br>Открой игру по HTTPS-ссылке или запусти локальный сервер.</div>';
      $('season-label').textContent = 'ошибка загрузки';
    }
  }

  // ----------------------------------------------------------
  // Рейд «Народный босс недели»
  // ----------------------------------------------------------
  function initRaid(data) {
    const cfg = data && data.raid;
    if (!cfg || !cfg.id || !cfg.boss) return;
    const boss = normalizePet(cfg.boss);
    if (!boss) return;
    const apiUrl = String(data.apiUrl || '').trim().replace(/\/+$/, '');
    const endsAt = Date.parse(cfg.endsAt || '');
    state.raid = {
      id: String(cfg.id),
      title: String(cfg.title || 'Народный босс недели'),
      apiUrl,
      local: !apiUrl,
      targetHp: clampInt(cfg.targetHp, 1, 1000000000, 50000),
      endsAt: Number.isFinite(endsAt) ? endsAt : 0,
      boss,
      server: null,
      loading: true,
      error: null,
      fetching: false,
      endedRefreshed: false,
    };
  }

  // Локальный демо-режим (когда apiUrl в raid.json пустой): прогресс в localStorage.
  function demoLoad(raidId) {
    try {
      const all = JSON.parse(localStorage.getItem(CFG.raidDemoKey) || '{}');
      const d = all[raidId];
      if (d && typeof d === 'object' && d.players && typeof d.players === 'object') return d;
    } catch (e) {}
    return { players: {}, seen: {} };
  }

  function demoState(r) {
    const d = demoLoad(r.id);
    const me = getPlayerId();
    const list = Object.keys(d.players).map((id) => Object.assign({ playerId: id }, d.players[id]));
    const damage = list.reduce((sum, p) => sum + (Number(p.damage) || 0), 0);
    const hits = list.reduce((sum, p) => sum + (Number(p.hits) || 0), 0);
    list.sort((a, b) => (b.damage || 0) - (a.damage || 0));
    const now = Date.now();
    const ended = r.endsAt > 0 && now >= r.endsAt;
    const defeated = damage >= r.targetHp;
    const idx = list.findIndex((p) => p.playerId === me);
    const my = idx >= 0 ? list[idx] : null;
    return {
      ok: true,
      local: true,
      raidId: r.id,
      targetHp: r.targetHp,
      damage,
      hits,
      players: list.length,
      hpLeft: Math.max(0, r.targetHp - damage),
      defeated,
      ended,
      active: !defeated && !ended,
      endsAt: r.endsAt || null,
      top: list.slice(0, 10).map((p) => ({ nick: p.nick, damage: p.damage, hits: p.hits, pet: p.pet, petName: p.petName })),
      you: my ? { nick: my.nick, damage: my.damage, hits: my.hits, rank: idx + 1 } : null,
    };
  }

  function demoHit(r, payload) {
    let s = demoState(r);
    if (!s.active) return { ok: true, accepted: false, reason: s.defeated ? 'defeated' : 'ended', state: s };
    try {
      const all = JSON.parse(localStorage.getItem(CFG.raidDemoKey) || '{}');
      const d = (all[r.id] && all[r.id].players && typeof all[r.id].players === 'object') ? all[r.id] : { players: {}, seen: {} };
      if (!d.players) d.players = {};
      if (!d.seen) d.seen = {};
      if (d.seen[payload.battleId]) return { ok: true, accepted: false, reason: 'duplicate', state: s };
      d.seen[payload.battleId] = 1;
      const p = d.players[payload.playerId] || { damage: 0, hits: 0 };
      p.damage = (Number(p.damage) || 0) + payload.damage;
      p.hits = (Number(p.hits) || 0) + 1;
      p.nick = payload.nick;
      p.pet = payload.pet;
      p.petName = payload.petName;
      d.players[payload.playerId] = p;
      all[r.id] = d;
      localStorage.setItem(CFG.raidDemoKey, JSON.stringify(all));
    } catch (e) {}
    s = demoState(r);
    return { ok: true, accepted: true, added: payload.damage, state: s };
  }

  async function refreshRaid() {
    const r = state.raid;
    if (!r || r.fetching) return;
    if (r.local) {
      r.server = demoState(r);
      r.loading = false;
      r.error = null;
      renderRaidCard();
      return;
    }
    r.fetching = true;
    try {
      const url = `${r.apiUrl}/api/raid/${encodeURIComponent(r.id)}?player=${encodeURIComponent(getPlayerId())}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || data.ok === false) throw new Error('bad state');
      r.server = data;
      r.error = null;
    } catch (e) {
      r.error = 'Нет связи с сервером рейда';
    }
    r.fetching = false;
    r.loading = false;
    renderRaidCard();
  }

  function raidTimerText(r) {
    if (!r.endsAt) return '';
    const left = r.endsAt - Date.now();
    if (left <= 0 || (r.server && r.server.ended)) return 'рейд завершён';
    return 'до конца: ' + formatLeft(left);
  }

  function renderRaidCard() {
    const r = state.raid;
    const card = $('raid-card');
    if (!card) return;
    if (!r) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');

    const s = r.server;
    const boss = r.boss;

    $('raid-title').textContent = '⚔️ ' + r.title;
    $('raid-emoji').textContent = boss.emoji;
    $('raid-name').textContent = boss.name;
    $('raid-tagline').textContent = boss.tagline || '';
    $('raid-timer').textContent = raidTimerText(r);

    const hpText = $('raid-hp-text');
    const hpFill = $('raid-hp-fill');
    const statsEl = $('raid-stats');
    const leadersEl = $('raid-leaders');
    const youEl = $('raid-you');
    const btn = $('btn-raid');
    const note = $('raid-note');

    if (s) {
      const target = Number(s.targetHp) || r.targetHp;
      const hpLeft = Math.max(0, Number(s.hpLeft) || 0);
      const pct = target > 0 ? Math.max(0, Math.min(100, (hpLeft / target) * 100)) : 0;
      hpFill.style.width = pct + '%';
      hpText.textContent = `${formatNum(hpLeft)} / ${formatNum(target)} HP`;
      statsEl.innerHTML =
        `<span>${formatNum(s.players)} ${plural(s.players, 'боец', 'бойца', 'бойцов')}</span>` +
        `<span>${formatNum(s.hits)} ${plural(s.hits, 'удар', 'удара', 'ударов')}</span>` +
        `<span>${formatNum(s.damage)} урона</span>`;

      const medals = ['🥇', '🥈', '🥉'];
      const top = Array.isArray(s.top) ? s.top.slice(0, 3) : [];
      if (top.length) {
        leadersEl.innerHTML = top.map((p, i) => `
          <div class="raid-leader">
            <span class="raid-rank">${medals[i] || (i + 1)}</span>
            <span class="raid-leader-name">${escapeHtml(p.pet || '⚔️')} ${escapeHtml(p.nick || 'Аноним')}</span>
            <span class="raid-leader-dmg">${formatNum(p.damage)}</span>
          </div>`).join('');
      } else {
        leadersEl.innerHTML = '<div class="raid-empty">Пока никто не бил — стань первым!</div>';
      }

      const nick = getNick();
      const you = s.you;
      youEl.innerHTML =
        `Ты: <b>${escapeHtml(nick)}</b> ` +
        `<button class="raid-nick-edit" id="raid-nick-edit" type="button" aria-label="Изменить имя">✎</button>` +
        (you && you.damage > 0
          ? ` · <span class="raid-you-stats">${formatNum(you.damage)} урона · #${you.rank}</span>`
          : ' · <span class="raid-you-stats">урона пока 0</span>');
    } else {
      hpFill.style.width = '100%';
      hpText.textContent = r.loading ? 'Загрузка…' : 'Нет данных';
      statsEl.textContent = r.loading ? 'Считаем урон…' : 'Сервер рейда пока не отвечает';
      leadersEl.innerHTML = '';
      youEl.innerHTML = '';
    }

    let stateKind = 'loading';
    if (s) {
      if (s.defeated) stateKind = 'defeated';
      else if (s.ended) stateKind = 'ended';
      else if (r.error) stateKind = 'error';
      else if (s.active) stateKind = 'active';
      else stateKind = 'ended';
    } else if (r.error) {
      stateKind = 'error';
    } else if (!r.loading) {
      stateKind = 'error';
    }

    btn.classList.remove('is-defeated');
    if (stateKind === 'active') {
      btn.disabled = false;
      btn.textContent = 'В БОЙ С БОССОМ ' + boss.emoji;
      note.textContent = 'Каждая победа над боссом снимает HP с общего здоровья. Добейте его всем каналом!';
    } else if (stateKind === 'defeated') {
      btn.disabled = true;
      btn.textContent = 'БОСС ПОВЕРЖЕН 🏆';
      btn.classList.add('is-defeated');
      note.textContent = 'Босс повержен! Спасибо всем бойцам — новый босс появится в следующем рейде.';
    } else if (stateKind === 'ended') {
      btn.disabled = true;
      btn.textContent = 'РЕЙД ЗАВЕРШЁН';
      note.textContent = 'Время вышло — босс выжил. В следующий раз добьём!';
    } else if (stateKind === 'error') {
      btn.disabled = false;
      btn.textContent = 'ПОВТОРИТЬ';
      note.textContent = (r.error || 'Нет связи с сервером рейда') + '. Проверь интернет и попробуй ещё раз.';
    } else {
      btn.disabled = true;
      btn.textContent = 'ЗАГРУЗКА…';
      note.textContent = 'Подключаемся к рейду…';
    }
    if (r.local) {
      note.textContent += ' Локальный режим: прогресс виден только на этом устройстве.';
    }
  }

  let raidTick = 0;
  function startRaidClock() {
    setInterval(() => {
      const r = state.raid;
      if (!r) return;
      const timer = $('raid-timer');
      if (timer) timer.textContent = raidTimerText(r);
      if (r.endsAt > 0 && Date.now() >= r.endsAt && !r.endedRefreshed) {
        r.endedRefreshed = true;
        refreshRaid();
      }
      raidTick += 1;
      const rosterActive = $('screen-roster').classList.contains('is-active');
      if (raidTick % 20 === 0 && rosterActive && document.visibilityState === 'visible' && !r.fetching) {
        refreshRaid();
      }
    }, 1000);
  }

  function canStartRaid() {
    const r = state.raid;
    return !!(r && r.boss && r.server && r.server.active && !r.error);
  }

  function startRaidBattle() {
    const r = state.raid;
    if (!r) return;
    if (r.error) { refreshRaid(); return; }
    if (!getPet(store.selectedId)) {
      toast('Сначала выбери бойца');
      const head = document.querySelector('.roster-head');
      if (head && head.scrollIntoView) head.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!canStartRaid()) {
      toast(r.server && r.server.defeated ? 'Босс уже повержен — ждём нового рейда' : 'Рейд сейчас недоступен');
      return;
    }
    startBattle('raid');
  }

  function renderResultRaid() {
    const res = state.lastResult;
    const info = res && res.raid;
    if (!info) return;
    const r = state.raid;
    const srv = r && r.server;
    const target = srv ? Number(srv.targetHp) : (r ? r.targetHp : 0);
    const hpLeft = srv ? Math.max(0, Number(srv.hpLeft) || 0) : null;
    const defeated = !!(srv && srv.defeated);

    const dmgEl = $('result-raid-dmg');
    if (dmgEl) {
      dmgEl.innerHTML = `${escapeHtml(info.bossEmoji || '👾')} Ты снял <b>${formatNum(info.damage)} HP</b> с босса «${escapeHtml(info.bossName)}»`;
    }
    const fill = $('result-raid-fill');
    const text = $('result-raid-text');
    if (fill && text && srv) {
      const pct = target > 0 ? Math.max(0, Math.min(100, (hpLeft / target) * 100)) : 0;
      fill.style.width = pct + '%';
      text.textContent = `${formatNum(hpLeft)} / ${formatNum(target)} HP`;
    }

    const meta = $('result-raid-meta');
    if (!meta) return;
    if (info.status === 'sending') {
      meta.innerHTML = '<span class="raid-sending">Отправляем урон боссу…</span>';
    } else if (info.status === 'error') {
      meta.innerHTML = `Урон не дошёл: ${escapeHtml(info.error || 'нет связи')}. ` +
        '<button class="raid-retry-btn" id="btn-raid-retry" type="button">Повторить</button>';
    } else {
      const you = srv && srv.you;
      const parts = [];
      if (defeated) parts.push('🏆 БОСС ПОВЕРЖЕН!');
      if (you && you.rank) parts.push(`#${you.rank} в рейтинге`);
      if (srv && srv.players) parts.push(`${formatNum(srv.players)} ${plural(srv.players, 'боец', 'бойца', 'бойцов')}`);
      if (!defeated && hpLeft !== null) parts.push(`осталось ${formatNum(hpLeft)} HP`);
      meta.textContent = parts.join(' · ') || 'Урон записан';
    }
  }

  async function submitRaidDamage(info) {
    const r = state.raid;
    if (!r || !info) return;
    if (info.status === 'sending' || info.status === 'done') return;

    info.status = 'sending';
    renderResultRaid();

    const res = state.lastResult || {};
    const player = res.player || {};
    const payload = {
      playerId: getPlayerId(),
      nick: getNick(),
      pet: player.emoji || '⚔️',
      petName: player.name || '',
      damage: info.damage,
      battleId: info.battleId,
    };

    try {
      let data;
      if (r.local) {
        data = demoHit(r, payload);
      } else if (!r.apiUrl) {
        throw new Error('API не настроен');
      } else {
        const url = `${r.apiUrl}/api/raid/${encodeURIComponent(r.id)}/hit?player=${encodeURIComponent(payload.playerId)}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        data = await response.json().catch(() => null);
        if (!response.ok || !data || data.ok === false) {
          throw new Error((data && data.error) || ('HTTP ' + response.status));
        }
      }
      if (data && data.state) r.server = data.state;
      info.status = 'done';
      info.error = null;
      renderRaidCard();
    } catch (e) {
      info.status = 'error';
      info.error = 'нет связи с сервером';
      renderRaidCard();
    }
    renderResultRaid();
  }

  function retryRaidDamage() {
    const info = state.lastResult && state.lastResult.raid;
    if (!info) return;
    info.status = 'retry';
    submitRaidDamage(info);
  }

  // ----------------------------------------------------------
  // Витрина
  // ----------------------------------------------------------
  function renderRoster() {
    const roster = $('roster');
    roster.innerHTML = '';
    state.pets.forEach((pet) => {
      const selected = pet.id === store.selectedId;
      const wrap = document.createElement('div');
      wrap.className = 'pet-wrap';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pet-card' + (selected ? ' is-selected' : '');
      btn.dataset.id = pet.id;
      btn.style.setProperty('--accent', pet.color);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.innerHTML = `
        <span class="pet-check" aria-hidden="true">✓</span>
        <span class="pet-emoji${pet.image ? ' has-img' : ''}" aria-hidden="true">${petVisualHtml(pet, 'pet-img')}</span>
        <span class="pet-name">${escapeHtml(pet.name)}</span>
        <span class="pet-tagline">${escapeHtml(pet.tagline)}</span>
        <span class="pet-stats">
          <span class="chip"><i>❤️</i>${pet.hp}</span>
          <span class="chip"><i>⚔️</i>${pet.atk}</span>
          <span class="chip"><i>⚡</i>${pet.spd}</span>
          <span class="chip"><i>🔮</i>${pet.mana}</span>
        </span>
        <span class="pet-author">${pet.starter ? 'стартовый боец' : 'от ' + escapeHtml(pet.author)}</span>
      `;
      btn.addEventListener('click', () => selectPet(pet.id));

      const info = document.createElement('button');
      info.type = 'button';
      info.className = 'pet-info';
      info.textContent = 'ⓘ';
      info.setAttribute('aria-label', 'Умения бойца ' + pet.name);
      info.title = 'Умения и характеристики';
      info.addEventListener('click', (e) => {
        e.stopPropagation();
        openSkillsModal(pet);
      });

      wrap.appendChild(btn);
      wrap.appendChild(info);
      roster.appendChild(wrap);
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
    const el = $('cta-pet');
    if (pet) {
      el.innerHTML = `<span class="cta-pet-ico" aria-hidden="true">${petVisualHtml(pet, 'pet-img')}</span><span class="cta-pet-name">${escapeHtml(pet.name)}</span>`;
    } else {
      el.textContent = 'не выбран';
    }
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
    document.body.classList.toggle('in-battle', name === 'battle');
    $(name === 'battle' ? 'screen-battle' : 'screen-roster').classList.add('is-active');
    window.scrollTo(0, 0);
  }

  // ----------------------------------------------------------
  // Модалка умений
  // ----------------------------------------------------------
  function actionHint(a) {
    const parts = [];
    if (a.power > 0) parts.push(`${Math.round(a.power * 100)}% урона`);
    if (a.healPercent > 0) parts.push(`+${Math.round(a.healPercent * 100)}% HP`);
    if (a.shieldPercent > 0) parts.push(`щит ${Math.round(a.shieldPercent * 100)}%`);
    if (a.lifesteal > 0) parts.push(`вампиризм ${Math.round(a.lifesteal * 100)}%`);
    if (a.buffMult > 1) parts.push(`+${Math.round((a.buffMult - 1) * 100)}% атаки`);
    return parts.join(' · ') || 'особое умение';
  }

  function skillRowHtml(skill, badge, rowClass) {
    return `
      <div class="skill-row ${rowClass || ''}">
        <div class="skill-ico">${escapeHtml(skill.icon)}</div>
        <div class="skill-main">
          <div class="skill-top">
            <span class="skill-name">${escapeHtml(skill.name)}</span>
            <span class="skill-badge">${escapeHtml(badge)}</span>
          </div>
          <div class="skill-desc">${escapeHtml(skill.desc || actionHint(skill))}</div>
        </div>
      </div>`;
  }

  function openSkillsModal(pet) {
    if (!pet) return;
    setPetVisual($('skills-emoji'), pet);
    $('skills-title').textContent = pet.name;
    $('skills-tagline').textContent = pet.tagline || '';
    $('skills-stats').innerHTML = `
      <span class="chip"><i>❤️</i>${pet.hp}</span>
      <span class="chip"><i>⚔️</i>${pet.atk}</span>
      <span class="chip"><i>⚡</i>${pet.spd}</span>
      <span class="chip"><i>🔮</i>${pet.mana} MP</span>
    `;
    const rows = [];
    rows.push(skillRowHtml(STRIKE, '0 MP', 'is-strike'));
    pet.skills.forEach((s) => rows.push(skillRowHtml(s, `${s.cost} MP`, '')));
    rows.push(skillRowHtml(pet.ultimate, '🔥 ульта', 'is-ult'));
    $('skills-list').innerHTML = rows.join('');
    $('modal-skills').classList.remove('hidden');
  }

  function closeSkillsModal() {
    $('modal-skills').classList.add('hidden');
  }

  // ----------------------------------------------------------
  // Бой: константы и состояние бойца
  // ----------------------------------------------------------
  function makeFighter(pet, side) {
    return {
      pet,
      side,
      hp: pet.hp,
      maxHp: pet.hp,
      mana: pet.mana,
      maxMana: pet.mana,
      rage: 0,
      shield: 0,
      buffMult: 1,
      buffTurns: 0,
      buffActive: false,
    };
  }

  function pickOpponent(playerId) {
    const pool = state.pets.filter((p) => p.id !== playerId);
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function alive(token) {
    return !!(state.battle && state.battle.token === token && !state.battle.finished);
  }

  function buildActions(pet) {
    return [
      { key: 'strike', type: 'strike', action: Object.assign({}, STRIKE) },
      ...pet.skills.map((s, i) => ({
        key: 'skill-' + i,
        type: 'skill',
        action: Object.assign({}, s, { key: 'skill-' + i, type: 'skill' }),
      })),
      { key: 'ult', type: 'ult', action: Object.assign({}, pet.ultimate, { key: 'ult', type: 'ult' }) },
    ];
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

  // ----------------------------------------------------------
  // HUD
  // ----------------------------------------------------------
  function updateSideHud(side, f) {
    const hpPct = Math.max(0, Math.min(100, (f.hp / f.maxHp) * 100));
    const hpEl = $(side + '-hp');
    hpEl.style.width = hpPct + '%';
    hpEl.classList.toggle('low', f.hp > 0 && hpPct <= 28);
    $(side + '-hptext').textContent = `${Math.max(0, f.hp)}/${f.maxHp}`;

    const mpPct = Math.max(0, Math.min(100, (f.mana / f.maxMana) * 100));
    $(side + '-mp').style.width = mpPct + '%';
    $(side + '-mptext').textContent = `${Math.max(0, f.mana)}/${f.maxMana} MP`;

    const rageEl = $(side + '-rage');
    rageEl.querySelectorAll('span').forEach((pip, i) => {
      pip.classList.toggle('filled', i < f.rage);
    });
    rageEl.classList.toggle('full', f.rage >= RAGE_MAX);

    const status = [];
    if (f.shield > 0) status.push(`<span class="status-chip shield">🛡 ${f.shield}</span>`);
    if (f.buffTurns > 0) {
      status.push(`<span class="status-chip buff">💪 +${Math.round((f.buffMult - 1) * 100)}% ×${f.buffTurns}</span>`);
    }
    $(side + '-status').innerHTML = status.join('');
  }

  function updateHud() {
    const b = state.battle;
    if (!b) return;
    updateSideHud('player', b.p);
    updateSideHud('enemy', b.e);
  }

  // ----------------------------------------------------------
  // Панель действий игрока
  // ----------------------------------------------------------
  function renderActions() {
    const b = state.battle;
    const grid = $('actions-grid');
    const panel = $('actions-panel');
    const label = $('turn-label');
    if (!b) { grid.innerHTML = ''; return; }

    const p = b.p;
    const phase = b.phase;
    panel.classList.toggle('is-enemy', phase === 'enemy');
    panel.classList.toggle('is-wait', !(phase === 'player' || phase === 'enemy'));

    if (phase === 'player') label.textContent = `Раунд ${b.round} · твой ход`;
    else if (phase === 'enemy') label.textContent = `Раунд ${b.round} · ход противника…`;
    else if (phase === 'finished') label.textContent = 'Бой окончен';
    else if (phase === 'intro') label.textContent = 'Бой начинается…';
    else if (phase === 'animating') label.textContent = `Раунд ${b.round} · бой идёт…`;
    else label.textContent = '…';

    const actions = buildActions(p.pet);
    grid.innerHTML = '';
    actions.forEach(({ key, type, action }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      let disabled = phase !== 'player';
      if (type === 'skill' && p.mana < action.cost) disabled = true;
      if (type === 'skill' && action.power === 0 && action.healPercent > 0
          && action.shieldPercent === 0 && action.buffMult <= 1 && p.hp >= p.maxHp) {
        disabled = true; // лечение при полном HP бессмысленно
      }
      if (type === 'ult' && p.rage < RAGE_MAX) disabled = true;
      btn.disabled = disabled;
      btn.className = 'action-btn action-' + type;
      if (type === 'ult' && p.rage >= RAGE_MAX) btn.classList.add('is-ready');

      let badge;
      if (type === 'strike') badge = '0 MP';
      else if (type === 'ult') badge = p.rage >= RAGE_MAX ? '🔥 ГОТОВО' : `🔥 ${p.rage}/${RAGE_MAX}`;
      else badge = `${action.cost} MP`;

      btn.title = action.desc || action.name;
      btn.innerHTML = `
        <span class="action-cost">${escapeHtml(badge)}</span>
        <span class="action-icon">${escapeHtml(action.icon)}</span>
        <span class="action-name">${escapeHtml(action.name)}</span>
        <span class="action-sub">${escapeHtml(actionHint(action))}</span>
      `;
      btn.addEventListener('click', () => onPlayerAction(key));
      grid.appendChild(btn);
    });
  }

  // ----------------------------------------------------------
  // Запуск боя
  // ----------------------------------------------------------
  function startBattle(mode) {
    const isRaid = mode === 'raid';
    const playerPet = getPet(store.selectedId);
    if (!playerPet) { toast('Сначала выбери бойца'); return; }
    let enemyPet;
    if (isRaid) {
      if (!canStartRaid()) { toast('Рейд сейчас недоступен'); return; }
      enemyPet = state.raid.boss;
    } else {
      enemyPet = pickOpponent(playerPet.id) || playerPet;
    }
    state.lastBattleMode = isRaid ? 'raid' : 'normal';

    const token = ++state.battleToken;
    state.battle = {
      token,
      round: 0,
      phase: 'intro',
      finished: false,
      isRaid,
      raidDamage: 0,
      p: makeFighter(playerPet, 'player'),
      e: makeFighter(enemyPet, 'enemy'),
    };
    const b = state.battle;

    $('battle-result').classList.add('hidden');
    $('result-card').className = 'result-card';
    $('result-raid').classList.add('hidden');
    $('float-layer').innerHTML = '';
    $('battle-log').textContent = isRaid ? 'Босс недели выходит на арену…' : 'Бойцы выходят на арену…';
    const chip = $('battle-chip');
    if (chip) {
      chip.textContent = isRaid ? 'РЕЙД' : 'АРЕНА';
      chip.classList.toggle('is-raid', isRaid);
    }

    const arena = $('arena');
    arena.classList.remove('is-intro', 'is-shaking');

    const fp = $('fighter-player');
    const fe = $('fighter-enemy');
    fp.className = 'fighter fighter-player';
    fe.className = 'fighter fighter-enemy';
    fp.style.setProperty('--accent', playerPet.color);
    fe.style.setProperty('--accent', enemyPet.color);
    setPetVisual($('player-emoji'), playerPet);
    setPetVisual($('enemy-emoji'), enemyPet);
    $('player-name').textContent = playerPet.name;
    $('enemy-name').textContent = enemyPet.name;
    $('battle-back').disabled = true;

    updateHud();
    renderActions();
    showScreen('battle');
    runIntro(token);
  }

  async function runIntro(token) {
    const b = state.battle;
    if (!b || b.token !== token) return;
    const arena = $('arena');
    arena.classList.remove('is-intro');
    void arena.offsetWidth;
    arena.classList.add('is-intro');
    setLog(`${b.isRaid ? '👾 РЕЙД: ' : ''}${b.p.pet.emoji} ${b.p.pet.name} против ${b.e.pet.emoji} ${b.e.pet.name}`);
    hapticImpact('light');
    await sleep(950);
    if (!alive(token)) return;
    arena.classList.remove('is-intro');
    startPlayerTurn(token);
  }

  function startPlayerTurn(token) {
    const b = state.battle;
    if (!b || b.token !== token || b.finished) return;
    b.round += 1;
    const p = b.p;
    p.mana = Math.min(p.maxMana, p.mana + MANA_REGEN);
    p.rage = Math.min(RAGE_MAX, p.rage + 1);
    p.buffActive = p.buffTurns > 0;
    b.phase = 'player';
    updateHud();
    renderActions();
    setLog(`Раунд ${b.round}. Твой ход — выбери действие${p.rage >= RAGE_MAX ? '. Ультимейт готов! 🔥' : ''}`);
  }

  // ----------------------------------------------------------
  // Действия игрока
  // ----------------------------------------------------------
  function onPlayerAction(key) {
    const b = state.battle;
    if (!b || b.phase !== 'player' || b.finished) return;
    const p = b.p;
    const entry = buildActions(p.pet).find((x) => x.key === key);
    if (!entry) return;
    const action = entry.action;

    if (entry.type === 'skill' && p.mana < action.cost) return;
    if (entry.type === 'ult' && p.rage < RAGE_MAX) return;

    hapticImpact('light');
    b.phase = 'animating';
    if (entry.type === 'skill') p.mana -= action.cost;
    if (entry.type === 'ult') p.rage = 0;
    updateHud();
    renderActions();

    const token = b.token;
    (async () => {
      const res = await executeAction(token, 'player', action);
      if (!alive(token) || !res) return;
      if (b.e.hp <= 0) {
        await endBattle(token, true);
        return;
      }
      await sleep(480);
      if (!alive(token)) return;
      await enemyTurn(token);
    })();
  }

  // ----------------------------------------------------------
  // Ход компьютера (всегда после игрока)
  // ----------------------------------------------------------
  function chooseEnemyAction(e, target) {
    const pet = e.pet;
    if (e.rage >= RAGE_MAX) {
      return Object.assign({}, pet.ultimate, { type: 'ult', key: 'ult' });
    }
    const skills = pet.skills.map((s, i) => Object.assign({}, s, { type: 'skill', key: 'skill-' + i }));
    const affordable = skills.filter((s) => e.mana >= s.cost);
    const hpRatio = e.hp / e.maxHp;

    const heal = affordable
      .filter((s) => s.healPercent > 0)
      .sort((a, b) => b.healPercent - a.healPercent)[0];
    if (heal && hpRatio <= 0.45) return heal;

    const shield = affordable
      .filter((s) => s.shieldPercent > 0)
      .sort((a, b) => b.shieldPercent - a.shieldPercent)[0];
    if (shield && hpRatio <= 0.65 && e.shield < e.maxHp * 0.1) return shield;

    const buff = affordable
      .filter((s) => s.buffMult > 1)
      .sort((a, b) => b.buffMult - a.buffMult)[0];
    if (buff && e.buffTurns === 0 && hpRatio > 0.5) return buff;

    const dmg = affordable
      .filter((s) => s.power > 0)
      .sort((a, b) => (b.power * (1 + (b.lifesteal || 0))) - (a.power * (1 + (a.lifesteal || 0))));
    if (dmg.length) return dmg[0];

    return Object.assign({}, STRIKE, { type: 'strike', key: 'strike' });
  }

  async function enemyTurn(token) {
    const b = state.battle;
    if (!b || b.token !== token || b.finished) return;
    const e = b.e;
    e.mana = Math.min(e.maxMana, e.mana + MANA_REGEN);
    e.rage = Math.min(RAGE_MAX, e.rage + 1);
    e.buffActive = e.buffTurns > 0;
    b.phase = 'enemy';
    updateHud();
    renderActions();
    await sleep(650);
    if (!alive(token)) return;

    const action = chooseEnemyAction(e, b.p);
    if (action.type === 'skill') e.mana -= action.cost;
    if (action.type === 'ult') e.rage = 0;
    updateHud();

    const res = await executeAction(token, 'enemy', action);
    if (!alive(token) || !res) return;
    if (b.p.hp <= 0) {
      await endBattle(token, false);
      return;
    }
    await sleep(520);
    if (!alive(token)) return;
    startPlayerTurn(token);
  }

  // ----------------------------------------------------------
  // Выполнение действия (общее для игрока и компьютера)
  // ----------------------------------------------------------
  async function executeAction(token, side, action) {
    const b = state.battle;
    if (!b) return null;
    const isPlayer = side === 'player';
    const me = isPlayer ? b.p : b.e;
    const foe = isPlayer ? b.e : b.p;
    const atkEl = $(isPlayer ? 'fighter-player' : 'fighter-enemy');
    const defEl = $(isPlayer ? 'fighter-enemy' : 'fighter-player');
    const foeSide = isPlayer ? 'enemy' : 'player';
    const isUlt = action.type === 'ult';
    const hasDamage = (action.power || 0) > 0;

    let dealt = 0;
    let dodged = false;
    let crit = false;

    setLog(`${isPlayer ? '' : '🤖 '}${action.icon} ${me.pet.name} использует «${action.name}»`);
    hapticImpact('light');

    atkEl.classList.remove('is-attacking', 'is-casting');
    void atkEl.offsetWidth;
    atkEl.classList.add(hasDamage ? 'is-attacking' : 'is-casting');
    await sleep(190);
    if (!alive(token)) return null;

    if (hasDamage) {
      const dodgeChance = isUlt
        ? 0
        : Math.max(0, Math.min(DODGE_CAP, (foe.pet.spd - me.pet.spd) * DODGE_PER_SPD));
      dodged = Math.random() < dodgeChance;

      if (dodged) {
        spawnFloat(foeSide, 'мимо', 'miss');
        setLog(`💨 ${foe.pet.emoji} ${foe.pet.name} уклоняется от «${action.name}»!`);
      } else {
        crit = Math.random() < CRIT_CHANCE;
        const effAtk = Math.round(me.pet.atk * (me.buffActive ? me.buffMult : 1));
        const rawDmg = Math.max(1, Math.round(
          effAtk * action.power * (0.92 + Math.random() * 0.16) * (crit ? CRIT_MULT : 1)
        ));

        let absorbed = 0;
        if (foe.shield > 0) {
          absorbed = Math.min(foe.shield, rawDmg);
          foe.shield -= absorbed;
        }
        const hpDmg = Math.min(foe.hp, rawDmg - absorbed);
        foe.hp = Math.max(0, foe.hp - hpDmg);
        dealt = hpDmg;
        if (isPlayer && b.isRaid) b.raidDamage = (b.raidDamage || 0) + rawDmg;

        spawnFloat(foeSide, crit ? `КРИТ ${rawDmg}!` : `-${rawDmg}`, crit ? 'crit' : '');
        defEl.classList.remove('is-hit');
        void defEl.offsetWidth;
        defEl.classList.add('is-hit');

        if (crit) {
          const arena = $('arena');
          arena.classList.remove('is-shaking');
          void arena.offsetWidth;
          arena.classList.add('is-shaking');
          hapticImpact('heavy');
        } else {
          hapticImpact('light');
        }

        const shieldNote = absorbed > 0 ? ` (щит поглотил ${absorbed})` : '';
        setLog(`${crit ? '🔥 КРИТ! ' : ''}${action.icon} ${me.pet.name}: ${rawDmg} урона${shieldNote}`);
        updateHud();
      }
    }

    await sleep(dodged ? 320 : (hasDamage ? (crit ? 560 : 470) : 330));
    if (!alive(token)) return null;

    // собственные эффекты умения
    const effects = [];

    if (action.lifesteal > 0 && dealt > 0) {
      const heal = Math.max(1, Math.round(dealt * action.lifesteal));
      const before = me.hp;
      me.hp = Math.min(me.maxHp, me.hp + heal);
      const healed = me.hp - before;
      if (healed > 0) {
        effects.push(`+${healed} HP`);
        spawnFloat(side, `+${healed}`, 'heal');
      }
    }
    if (action.healPercent > 0) {
      const heal = Math.max(1, Math.round(me.maxHp * action.healPercent));
      const before = me.hp;
      me.hp = Math.min(me.maxHp, me.hp + heal);
      const healed = me.hp - before;
      if (healed > 0) {
        effects.push(`+${healed} HP`);
        spawnFloat(side, `+${healed}`, 'heal');
      }
    }
    if (action.shieldPercent > 0) {
      const gain = Math.max(1, Math.round(me.maxHp * action.shieldPercent));
      const before = me.shield;
      me.shield = Math.min(me.maxHp, me.shield + gain);
      const added = me.shield - before;
      if (added > 0) {
        effects.push(`щит +${added}`);
        spawnFloat(side, `🛡 +${added}`, 'shield');
      }
    }
    if (action.buffMult > 1) {
      me.buffMult = action.buffMult;
      me.buffTurns = action.buffTurns || 2;
      effects.push(`+${Math.round((action.buffMult - 1) * 100)}% к атаке на ${me.buffTurns} хода`);
      spawnFloat(side, '💪 UP', 'buff');
    }

    if (effects.length) {
      setLog(
        `${dodged ? '💨 Уклонение! ' : ''}${action.icon} ${me.pet.name} — «${action.name}»: ` +
        effects.join(', ') +
        (dealt > 0 ? ` (урон ${dealt})` : '')
      );
    }
    updateHud();
    await sleep(effects.length ? 520 : 150);
    if (!alive(token)) return null;

    atkEl.classList.remove('is-attacking', 'is-casting');
    defEl.classList.remove('is-hit');

    // конец хода: бафф тикает, если был активен с начала хода и не перекастован
    if (me.buffActive && !(action.buffMult > 1)) {
      me.buffTurns = Math.max(0, me.buffTurns - 1);
      if (me.buffTurns === 0) me.buffMult = 1;
    }
    me.buffActive = false;
    updateHud();
    return { dealt, dodged };
  }

  // ----------------------------------------------------------
  // Конец боя
  // ----------------------------------------------------------
  async function endBattle(token, playerWon) {
    const b = state.battle;
    if (!b || b.token !== token || b.finished) return;
    b.finished = true;
    b.phase = 'finished';
    const defeated = playerWon ? b.e : b.p;
    $(playerWon ? 'fighter-enemy' : 'fighter-player').classList.add('is-defeated');
    setLog(`💀 ${defeated.pet.name} повержен!`);
    updateHud();
    renderActions();
    await sleep(950);
    if (!state.battle || state.battle.token !== token) return;
    finishBattle(token, playerWon);
  }

  function finishBattle(token, playerWon) {
    const b = state.battle;
    if (!b || b.token !== token) return;

    const player = b.p.pet;
    const enemy = b.e.pet;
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
      bestStreak: stats.bestStreak, rounds: b.round,
    };

    $('battle-back').disabled = false;

    $('result-card').className = 'result-card ' + (playerWon ? 'win' : 'lose');
    $('result-title').textContent = playerWon ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ';
    setPetVisual($('result-emoji'), winner);

    if (playerWon) {
      const enemyLabel = b.isRaid
        ? `босса ${escapeHtml(enemy.emoji + ' ' + enemy.name)}`
        : escapeHtml(enemy.emoji + ' ' + enemy.name);
      $('result-text').innerHTML =
        `<b>${escapeHtml(player.emoji + ' ' + player.name)}</b> разносит ${enemyLabel}!`;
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

    if (b.isRaid) {
      const raidEl = $('result-raid');
      if (playerWon) {
        const info = {
          bossName: enemy.name,
          bossEmoji: enemy.emoji,
          damage: Math.max(1, Math.round(b.raidDamage || 0)),
          battleId: makeBattleId(),
          status: 'pending',
          error: null,
        };
        state.lastResult.raid = info;
        raidEl.classList.remove('hidden');
        renderResultRaid();
        submitRaidDamage(info);
      } else {
        raidEl.classList.add('hidden');
      }
    } else {
      $('result-raid').classList.add('hidden');
    }

    $('battle-result').classList.remove('hidden');
    hapticNotify(playerWon ? 'success' : 'error');
  }

  function backToRoster() {
    state.battleToken++;
    state.battle = null;
    closeShareModal();
    closeSkillsModal();
    closeNickModal();
    showScreen('roster');
    renderStats();
    updateCta();
    renderRaidCard();
    refreshRaid();
  }

  // ----------------------------------------------------------
  // Шаринг результата
  // ----------------------------------------------------------
  function buildShareText(res) {
    if (res.raid) {
      const srv = state.raid && state.raid.server;
      const boss = res.raid.bossName;
      if (srv && srv.defeated) {
        return `👾 Я снял ${res.raid.damage} урона с босса «${boss}» в «Арене питомцев» — и мы его добили! Босс недели повержен 🏆 Сыграй в Арене:`;
      }
      const left = (srv && typeof srv.hpLeft === 'number') ? ` Осталось ${formatNum(srv.hpLeft)} HP —` : '';
      return `👾 Я снял ${res.raid.damage} урона с босса «${boss}» в «Арене питомцев»!${left} помоги добить босса недели:`;
    }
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
    const imagesReady = Promise.all([loadPetImage(res.player), loadPetImage(res.enemy)]);
    const ready = Promise.all([
      Promise.race([fontsReady, sleep(700)]),
      Promise.race([imagesReady, sleep(1200)]),
    ]);
    ready.then(draw, draw);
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
    ctx.fillText(res.raid ? 'ВЛАД ПОЧИНИТ  ·  РЕЙД НАРОДНЫЙ БОСС' : 'ВЛАД ПОЧИНИТ  ·  ВАЙБКОДИМ С ПОДПИСЧИКАМИ', W / 2, 124);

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
      const petImg = getLoadedPetImage(pet);
      if (petImg) {
        // иконка-картинка: рисуем квадратом со скруглением, как на витрине и в бою
        const side = Math.round(radius * 1.62);
        const ix = cx - side / 2;
        const iy = y - side / 2;
        const ir = side * 0.22;
        ctx.save();
        ctx.globalAlpha = isWinner ? 1 : 0.62;
        roundRectPath(ctx, ix, iy, side, side, ir);
        ctx.save();
        ctx.clip();
        ctx.drawImage(petImg, ix, iy, side, side);
        ctx.restore();
        ctx.strokeStyle = rgba(accent, isWinner ? 0.9 : 0.45);
        ctx.lineWidth = 6;
        roundRectPath(ctx, ix, iy, side, side, ir);
        ctx.stroke();
        ctx.restore();
      } else {
        // эмодзи в canvas наследует альфу fillStyle, поэтому цвет обязательно непрозрачный
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = isWinner ? 1 : 0.62;
        ctx.textBaseline = 'middle';
        ctx.font = `210px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.fillText(pet.emoji, cx, y + 8);
        ctx.restore();
      }
      if (isWinner) {
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 1;
        ctx.textBaseline = 'middle';
        ctx.font = '96px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        ctx.fillText('👑', cx, y - radius - 66);
        ctx.restore();
      }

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
    if (res.raid) {
      const raidSrv = state.raid && state.raid.server;
      const bossUp = String(res.raid.bossName || 'БОСС').toUpperCase();
      ctx.fillStyle = '#f4f6ff';
      ctx.font = '700 38px Rubik, Arial, sans-serif';
      wrapCanvasText(ctx, `Я СНЯЛ ${res.raid.damage} HP С БОССА ${bossUp}`, W / 2, 1612, W - 160, 44, 2);
      ctx.fillStyle = '#8d93b8';
      ctx.font = '400 30px Rubik, Arial, sans-serif';
      let raidLine = 'Народный босс недели в Арене питомцев';
      if (raidSrv && raidSrv.defeated) raidLine = 'Босс недели повержен — спасибо всем!';
      else if (raidSrv && typeof raidSrv.hpLeft === 'number') raidLine = `Осталось ${formatNum(raidSrv.hpLeft)} HP — помоги добить`;
      ctx.fillText(raidLine, W / 2, 1694);
    } else {
      ctx.fillStyle = '#f4f6ff';
      ctx.font = '700 40px Rubik, Arial, sans-serif';
      ctx.fillText('Кидай идею бойца в комменты', W / 2, 1622);
      ctx.fillStyle = '#8d93b8';
      ctx.font = '400 30px Rubik, Arial, sans-serif';
      ctx.fillText('Самый залайканный попадёт в Арену', W / 2, 1682);
    }

    ctx.fillStyle = '#4de3c1';
    ctx.font = '700 34px Rubik, Arial, sans-serif';
    ctx.fillText('@vlad_po4init  ·  t.me/vlad_po4init', W / 2, 1790);

    return canvas.toDataURL('image/png');
  }

  // ----------------------------------------------------------
  // События
  // ----------------------------------------------------------
  function openNickModal() {
    const input = $('nick-input');
    if (!input) return;
    input.value = getNick();
    $('modal-nick').classList.remove('hidden');
    setTimeout(() => { try { input.focus(); input.select(); } catch (e) {} }, 30);
  }
  function closeNickModal() {
    const el = $('modal-nick');
    if (el) el.classList.add('hidden');
  }
  function saveNickFromModal() {
    const input = $('nick-input');
    if (!input) return;
    if (!setNick(input.value)) { toast('Введи имя — хотя бы одну букву'); return; }
    closeNickModal();
    renderRaidCard();
    refreshRaid();
    toast('Имя сохранено');
  }

  function bindEvents() {
    $('btn-fight').addEventListener('click', () => startBattle('normal'));
    $('btn-raid').addEventListener('click', startRaidBattle);

    $('raid-you').addEventListener('click', (e) => {
      if (e.target.closest('#raid-nick-edit')) openNickModal();
    });
    $('result-raid').addEventListener('click', (e) => {
      if (e.target.closest('#btn-raid-retry')) retryRaidDamage();
    });

    $('nick-close').addEventListener('click', closeNickModal);
    $('nick-save').addEventListener('click', saveNickFromModal);
    $('nick-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveNickFromModal(); }
    });
    $('modal-nick').addEventListener('click', (e) => {
      if (e.target === $('modal-nick')) closeNickModal();
    });

    $('battle-back').addEventListener('click', () => {
      if (state.battle && !state.battle.finished) return;
      backToRoster();
    });

    $('btn-again').addEventListener('click', () => {
      hapticImpact('light');
      startBattle(state.lastBattleMode || 'normal');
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

    $('btn-skills-battle').addEventListener('click', () => {
      const b = state.battle;
      if (b) openSkillsModal(b.p.pet);
      else {
        const pet = getPet(store.selectedId);
        if (pet) openSkillsModal(pet);
      }
    });
    $('skills-close').addEventListener('click', closeSkillsModal);
    $('modal-skills').addEventListener('click', (e) => {
      if (e.target === $('modal-skills')) closeSkillsModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeShareModal();
        closeSkillsModal();
        closeNickModal();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && $('screen-roster').classList.contains('is-active')) {
        refreshRaid();
      }
    });
  }

  // ----------------------------------------------------------
  // Старт
  // ----------------------------------------------------------
  initTelegram();
  bindEvents();
  startRaidClock();
  loadData();
})();
