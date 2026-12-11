import { pixelRatio } from './perf.js'; // first: caps frame rate before anything starts drawing
// Tidepop – app controller: screens, flows, progression, leaderboards.

import { Game, replay, SPECIAL } from './engine.js';
import { BlockGame, replayBlocks, RESCUE_LEVELS, RESCUE_SEEDS, rescueLevel } from './blocks.js';
import { getLevel, LEVEL_COUNT, MAX_LEVEL, worldOf, difficultyOf } from './levels.js';
import { dailyConfig, deepConfig, dayKey, weekKey, blocksSeed, ENGINE_VERSION, BOARDS } from './modes.js';
import { ARCADE, ARCADE_BY_ID, arcadeSeed, tierOf, challengeHash, parseChallenge } from './arcade/index.js';
import { hashString } from './rng.js';
import { ChessVersus, ChessCasual, LudoVersus, TIME_CONTROLS, newCode, validCode, rebuild, describe } from './versus.js';
import { CASUAL_LEVELS, Chess } from './arcade/chess.js';
import { tableBackgroundCSS } from './arcade/table.js';
import { TEMPLATES, RULE_INFO, EMOJI, PALETTES, sanitize as ugcSanitize, starterSpec, createSim as ugcCreate, jamTheme } from './maker/engine.js';
import { load, update, save, totalStars, highestUnlocked, exportSave, importSave, resetSave, randomNickname, cleanName, nameProblem, NAME_MIN, NAME_MAX, ADJECTIVES, ANIMALS } from './storage.js';
import { MatchView } from './matchview.js';
import { BlocksView } from './blocksview.js';
import { iconURL, PALETTE, clearSpriteCache } from './creatures.js';
import { sfx, unlockAudio, configureAudio, haptic, purr } from './audio.js';
import { configureVoice, say, unlockVoice } from './voice.js';
import { tideNumber, shareText as tideShareText, moveSquare, tideKey, hardSeed, TideSim } from './arcade/tide.js';
import { SLOTS as POOL_SLOTS, ITEMS as POOL_ITEMS, ITEM as POOL_ITEM, comfortOf, comfortBonus, found as poolFound, newlyFound, drawPool, POLISH, MAX_STARS, itemComfort } from './pool.js';
import { startCloud, syncNow, cloudAccount, cloudStatus, onCloudChange, signUp, logIn, logOut, recoverAccount, changePassword, deleteAccount, setClaudeSync } from './cloud.js';
import { configureCozy, cozyActive, cozySleeping, wakeCozy, onSleep, isNightTime, cozySound, VIBES, VIBE } from './cozy.js';
import * as api from './api.js';
import * as live from './liveops.js';
import { DIVISIONS, PROMOTE, DEMOTE } from './league.js';
import { ACHIEVEMENTS, checkAchievements } from './achievements.js';
import { $, $$, esc, fmt, showScreen, currentScreen, modal, closeModal, isModalOpen, toast, starsHtml, setBackground, setThemeColor } from './ui.js';

let view = null; // active MatchView/BlocksView
let reloadPending = false;

const DAILY_REWARDS = [
  { shells: 20 }, { hammer: 1 }, { shells: 30 }, { shuffle: 1 }, { shells: 40 }, { moves: 1 }, { shells: 100, hammer: 1 },
];
const SHOP = [
  { id: 'hammer', icon: '🔨', name: 'Hammer', desc: 'Smash any one piece or crate. Free action.', price: 40 },
  { id: 'shuffle', icon: '🔀', name: 'Shuffle', desc: 'Mix up the whole board. Free action.', price: 30 },
  { id: 'moves', icon: '➕', name: '+5 Moves', desc: 'Five more moves when you need them.', price: 50 },
  { id: 'line', icon: '🌊', name: 'Wave Pair', desc: 'Start a level with two Waves already on the board.', price: 60, pre: true },
  { id: 'bomb', icon: '🫧', name: 'Bubble Start', desc: 'Start a level with a Bubble Bomb on the board.', price: 80, pre: true },
  { id: 'pearl', icon: '🦪', name: 'Pearl Start', desc: 'Start a level with a Pearl on the board.', price: 120, pre: true },
];
const BOOSTER_ICON = { hammer: '🔨', shuffle: '🔀', moves: '➕', line: '🌊', bomb: '🫧', pearl: '🦪' };
const PRE_BOOSTERS = SHOP.filter((x) => x.pre);
const PRE_BOOSTER_FROM = 7; // after the specials have been taught
let lastPre = []; // the pre-game boosters picked last time (kept for a retry, if you still own them)

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const randSeed = () => (crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32)) >>> 0;

// ------------------------------------------------------------------ boot
/**
 * Installed iPhone app (Home Screen): iOS can report a viewport about a status bar shorter than the
 * real screen, leaving a band of page background under the game. Size the app to the screen itself.
 */
function fitScreen() {
  const root = document.documentElement;
  // iPhone/iPad only: there the installed app's page stops short of the real screen.
  // Android already sizes the page to the space between its status and navigation
  // bars – stretching it to the full screen pushed the bottom buttons off the screen.
  const ios = navigator.standalone === true || /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
  if (!ios || !standalone || !screen?.height) { root.classList.remove('fit-screen'); return; }
  const portrait = innerHeight >= innerWidth;
  const full = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const gap = full - innerHeight;
  if (gap > 4 && gap < 160) { root.style.setProperty('--app-h', `${full}px`); root.classList.add('fit-screen'); }
  else root.classList.remove('fit-screen');
}
fitScreen();
addEventListener('resize', fitScreen);
addEventListener('orientationchange', () => setTimeout(fitScreen, 300));

async function boot() {
  const s = load();
  applySettings();
  window.addEventListener('pointerdown', unlockAudio, { once: false, passive: true });
  for (const ev of ['click', 'touchend']) window.addEventListener(ev, unlockVoice, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: true });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // only reload when an UPDATE takes over – not when the very first install claims the page
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing || !hadController) return;
      if (view) { reloadPending = true; return; }
      refreshing = true;
      location.reload();
    });
  }

  window.addEventListener('popstate', () => {
    if (view && !isModalOpen()) { history.pushState({ g: 1 }, ''); pauseMenu(); }
    else if (isModalOpen()) closeModal(null);
  });

  api.checkServer().then((ok) => { if (ok) api.flushPending().catch(() => {}); });

  onSleep(goodNight);
  onCloudChange((st, merged) => {
    if (merged && !view && !isModalOpen() && currentScreen() === 'hub') showHub();
    if (currentScreen() === 'settings') renderAccountBox();
  });
  startCloud().catch(() => {});
  showHub();
  // anonymous counts: one "open" a day with how long since install (for retention), and share landings
  {
    const today = dayKey();
    if (s.lastOpenDay !== today) {
      // calendar days since install (not 24-hour blocks); each milestone is sent once per player
      const age = daysBetween(dayKey(new Date(s.createdAt || Date.now())), today);
      api.track('open', age === 0 ? 'd0' : 'later');
      const mark = [1, 7, 30].find((n) => age === n || (age > n && !(s.retSent || {})[n] && age < n * 2));
      update((d) => {
        d.lastOpenDay = today;
        if (mark && !(d.retSent || {})[mark]) { d.retSent = { ...(d.retSent || {}), [mark]: 1 }; api.track('ret', 'd' + mark); }
      });
    }
    const ref = new URLSearchParams(location.search).get('ref');
    if (ref) {
      let seen = false;
      try { seen = sessionStorage.getItem('tp-ref') === ref; sessionStorage.setItem('tp-ref', ref); } catch { /* blocked */ }
      if (!seen) api.track('ref', `${ref}-${s.onboarded ? 'ret' : 'new'}`);
    }
  }
  const ch = parseChallenge(location.hash);
  if (!s.onboarded) await onboarding();
  else if (!ch) {
    if (dailyStatus().canClaim) setTimeout(() => toast('🎁 Your daily treasure is ready – tap the gift at the top'), 900);
    maybeSuggestCozy();
  }
  if (ch) acceptChallenge(ch);
  else if (s.onboarded && new URLSearchParams(location.search).has('tide')) {
    const n = Number(new URLSearchParams(location.search).get('tide'));
    try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* sandboxed */ }
    const today = tideNumber(dayKey());
    if (Number.isInteger(n) && n >= 1 && n < today) { toast(`That link was Tide #${n} – playing it as practice. Today's is #${today}!`); playTide({ key: tideKey(n) }); }
    else playTide();
  }
}

try {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener?.('change', (e) => {
    if (load().settings.reducedMotionUser) return;
    update((d) => { d.settings.reducedMotion = e.matches; });
    applySettings();
  });
} catch { /* old browsers */ }

function applySettings() {
  // until you choose yourself, reduce-motion follows the device – read fresh every start, too
  try {
    const dev = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!load().settings.reducedMotionUser && load().settings.reducedMotion !== dev) update((d) => { d.settings.reducedMotion = dev; });
  } catch { /* no matchMedia */ }
  const s = load();
  configureAudio(s.settings);
  configureVoice(s.settings);
  document.body.classList.toggle('reduced-motion', !!s.settings.reducedMotion);
  configureCozy(s.settings);
}

/** Sleep timer finished: dim, then a gentle good-night card with a reason to come back tomorrow. */
async function goodNight() {
  if (isModalOpen()) return;
  const s = load();
  const st = dailyStatus();
  const tomorrowDay = Math.min(7, (s.daily.streak || 0) + 1);
  const r = await modal(`<div class="goodnight"><div class="gn-moon">🌙</div><h2>Sweet dreams, ${esc(s.name)}</h2>
    <p>The sounds have faded. Pip is curled up asleep 🦦💤</p>
    <div class="tip">🌅 <b>Tomorrow:</b> fresh daily challenges, new missions and your <b>day ${tomorrowDay} streak gift</b>${st.canClaim ? '' : ' – keep the streak going'}.</div></div>`, {
    buttons: [{ label: '😴 Good night', value: 'sleep', cls: 'blue' }, { label: "I'm still awake", value: 'wake', cls: 'ghost' }],
  });
  if (r === 'wake') { wakeCozy(); toast('🌧️ The sounds are back'); }
}

/** The vibe picker (🌙 on the Arcade): each vibe re-themes the whole platform. */
async function showVibePicker() {
  const st = load().settings;
  const cur = cozyActive() ? st.cozySound : 'off';
  const card = (id, icon, name, desc) => `<button class="vibe-card ${cur === id ? 'on' : ''}" data-vibe="${id}" aria-pressed="${cur === id}"><span class="vibe-icon" aria-hidden="true">${icon}</span><b>${name}</b><span class="small">${desc}</span></button>`;
  const r = await modal(`<h2>🌙 Choose your vibe</h2>
    <p class="small muted">Each vibe changes the whole platform – sounds, sky, colours, music and even what Pip is up to.</p>
    <div class="vibe-grid">
      ${card('off', '☀️', 'Sunny reef', 'Bright and bubbly – the daytime look')}
      ${VIBES.map((v) => card(v.id, v.icon, v.name, v.desc)).join('')}
    </div>
    <div class="range-row"><span>🔈</span><input type="range" id="vp-vol" min="0" max="100" value="${Math.round((st.cozyVol ?? 0.6) * 100)}" aria-label="Ambience volume"><span>🔊</span></div>
    <p class="small" style="margin:4px 0">⏲️ Sleep timer</p>
    <div class="seg" id="vp-sleep">${[[0, 'Off'], [15, '15 min'], [30, '30 min'], [60, '1 h'], [90, '1½ h']].map(([v, l]) => `<button class="seg-btn ${Number(st.sleepTimer || 0) === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    <label class="vibe-auto"><input type="checkbox" id="vp-night" ${st.cozy === 'night' ? 'checked' : ''}> Switch on by itself at night (9 pm – 6 am)</label>`, {
    buttons: [{ label: 'Done', value: 'done', cls: 'green' }],
    onOpen: (sheet) => {
      const apply = (vibe) => {
        update((d) => {
          if (vibe === 'off') d.settings.cozy = 'off';
          else {
            d.settings.cozySound = vibe;
            d.settings.cozy = $('#vp-night', sheet).checked ? 'night' : 'on';
            d.settings.cozyLast = d.settings.cozy;
          }
        });
        applySettings();
      };
      for (const b of $$('[data-vibe]', sheet)) b.onclick = () => {
        $$('[data-vibe]', sheet).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
        apply(b.dataset.vibe);
        sfx.tap();
        haptic(10);
      };
      $('#vp-vol', sheet).oninput = (e) => { update((d) => { d.settings.cozyVol = Number(e.target.value) / 100; }); applySettings(); };
      for (const b of $$('#vp-sleep .seg-btn', sheet)) b.onclick = () => {
        $$('#vp-sleep .seg-btn', sheet).forEach((x) => x.classList.toggle('on', x === b));
        update((d) => { d.settings.sleepTimer = Number(b.dataset.v); });
        applySettings();
        sfx.tap();
      };
      $('#vp-night', sheet).onchange = (e) => {
        update((d) => { d.settings.cozyLast = e.target.checked ? 'night' : 'on'; if (d.settings.cozy !== 'off') d.settings.cozy = d.settings.cozyLast; });
        applySettings();
      };
    },
  });
  if (r && currentScreen() === 'hub') showHub();
  const v = VIBE[load().settings.cozySound];
  if (cozyActive() && v) toast(`${v.icon} ${v.name} – make yourself comfortable`);
  else if (load().settings.cozy === 'night' && v) toast(`${v.icon} ${v.name} will start by itself at 9 pm`);
}

// One gentle suggestion, the first time someone plays late at night.
function maybeSuggestCozy() {
  const s = load();
  if (!isNightTime() || s.settings.cozy !== 'off' || s.cozySuggested) return;
  update((d) => { d.cozySuggested = true; });
  setTimeout(async () => {
    if (isModalOpen() || view) return;
    const r = await modal(`<h2>🌙 Can't sleep?</h2><p>Pick a <b>cozy vibe</b> – rain, a crackling fire, a snowy cabin, a moonlit ocean or a forest night – with a sleep timer that fades it all out.</p>`, {
      buttons: [{ label: '🌙 Choose a vibe', value: 'pick', cls: 'green' }, { label: 'Not now', value: null, cls: 'ghost' }],
    });
    if (r) {
      update((d) => { if (!d.settings.sleepTimer) d.settings.sleepTimer = 30; });
      await showVibePicker();
    }
  }, 1500);
}

function leaveGame() {
  if (view) { view.destroy(); view = null; }
  if (reloadPending) location.reload();
}

// ------------------------------------------------------------------ player name field
/** A text box for any name the player likes, with a 🎲 for a random one. */
function nameFieldHtml(value) {
  return `<div class="name-field">
      <div class="name-row">
        <input class="name-input" id="nf-input" maxlength="${NAME_MAX}" value="${esc(value)}" autocomplete="nickname" autocapitalize="words" spellcheck="false" aria-label="Your name" aria-describedby="nf-msg">
        <button class="btn sm ghost name-roll" id="nf-roll" type="button" aria-label="Random name">🎲</button>
      </div>
      <p class="name-msg small muted" id="nf-msg">Shown on leaderboards · ${NAME_MIN}–${NAME_MAX} characters · no personal info</p>
    </div>`;
}

/** Wires a name field; returns () => the cleaned name, or null (with the reason shown) if it isn't allowed. */
function wireNameField(root, onValid) {
  const input = $('#nf-input', root), msg = $('#nf-msg', root);
  const hint = msg.textContent;
  const check = () => {
    const p = nameProblem(input.value);
    msg.textContent = p || hint;
    msg.classList.toggle('bad', !!p);
    input.classList.toggle('bad', !!p);
    onValid?.(!p);
    return p ? null : cleanName(input.value);
  };
  input.oninput = check;
  $('#nf-roll', root).onclick = () => { input.value = randomNickname(); sfx.tap(); check(); };
  return check;
}

// ------------------------------------------------------------------ Chess puzzles
function puzzleStats() {
  const p = load().chessPuzzles || {};
  return { rating: p.rating ?? 1000, solved: p.solved || 0, streak: p.streak || 0, best: p.best || 0, days: p.days || {} };
}

let nextPracticeSeed = null;
async function playChessPuzzle({ daily }) {
  const key = dayKey();
  if (daily && puzzleStats().days[key]) {
    const d = puzzleStats().days[key];
    const r = await modal(`<h2>🧩 Today's puzzle</h2><p>${d.solved ? `Solved${d.mistakes ? ` with ${d.mistakes} miss${d.mistakes > 1 ? 'es' : ''}` : ' first try 🎯'}.` : 'You gave this one up.'} A new one arrives in <b>${hms(msToReset())}</b>.</p>`, {
      buttons: [{ label: '🧩 Practice puzzles', value: 'more', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
    });
    if (r === 'more') return playChessPuzzle({ daily: false });
    return arcadeMenu('chess');
  }
  const mod = await VIEWS.chess();
  const { puzzleFor } = await import('./arcade/chess-ai.js');
  const { ChessPuzzleSim } = await import('./arcade/chess-puzzles.js');
  const seed = daily ? hashString('tidepop-chess-puzzle-' + key) : (nextPracticeSeed ?? randSeed());
  if (!daily) nextPracticeSeed = null;
  toast(daily ? '🧩 Setting up today\'s puzzle…' : '🧩 Finding a puzzle…');
  const puzzle = await puzzleFor(seed, daily);
  // get the next practice puzzle ready in the background
  if (!nextPracticeSeed) { nextPracticeSeed = randSeed(); puzzleFor(nextPracticeSeed).catch(() => {}); }
  if (!puzzle) { toast("Couldn't find a puzzle – try again"); return arcadeMenu('chess'); }
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const sim = new ChessPuzzleSim(puzzle, { name: load().name });
  sim.onWrong = (n) => { sfx.bad(); toast(n === 1 ? '🔍 Not quite – look for something stronger' : n === 2 ? '💡 Tip: checks, captures, threats – in that order' : '🤔 Use 💡 Hint if you\'re stuck'); };
  const run = { kind: 'puzzle', id: 'chess', sim };
  currentRun = run;
  setBackground(ARCADE_BY_ID.chess.color);
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Menu">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="Chess puzzle board"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label" id="ar-label">${daily ? '🧩 Daily puzzle · same for everyone' : '🧩 Practice puzzle'} · ${puzzle.side === 'w' ? 'White' : 'Black'} to play · ${puzzle.theme === 'Mate' ? 'find the mate' : 'win material'}</div>`);
  applyTable(el, 'chess');
  const refresh = () => {
    const st = puzzleStats();
    const box = $('#ar-hud', el);
    if (box) box.innerHTML = [
      { label: 'Puzzle', value: puzzle.theme === 'Mate' ? '♚ Mate' : '⚔️ Tactic', big: true },
      { label: 'Rating', value: st.rating },
      { label: 'Streak', value: `🔥 ${st.streak}` },
    ].map((h) => `<div class="hstat ${h.big ? 'big' : ''}"><span class="lbl">${esc(String(h.label))}</span><b>${h.value}</b></div>`).join('');
  };
  const finish = async (solved) => {
    if (run.ended) return;
    run.ended = true;
    const clean = solved && sim.mistakes === 0 && sim.hintsUsed === 0;
    // rating moves like Elo: beating a hard puzzle counts more than an easy one
    const pr = puzzle.difficulty || 1000, me = puzzleStats().rating;
    const expected = 1 / (1 + Math.pow(10, (pr - me) / 400));
    const result = solved ? (clean ? 1 : sim.hintsUsed ? 0.35 : 0.65) : 0;
    const delta = Math.round(32 * (result - expected));
    // show the answer on the board in normal notation before the summary
    const answer = (() => {
      try {
        const g = new Chess();
        for (const u of puzzle.start) g.play(u);
        return puzzle.line.filter((_, i) => i % 2 === 0 || i < puzzle.line.length).map((u) => { const m = g.moves().find((x) => `${'abcdefgh'[x.from & 7]}${8 - (x.from >> 3)}${'abcdefgh'[x.to & 7]}${8 - (x.to >> 3)}${x.promo || ''}` === u); const s = m ? g.toSan(m) : u; g.play(u); return s; });
      } catch { return puzzle.line; }
    })();
    if (!solved && view) {
      const sq = (u) => (8 - Number(u[1])) * 8 + 'abcdefgh'.indexOf(u[0]);
      view.hint = [sq(puzzle.line[0].slice(0, 2)), sq(puzzle.line[0].slice(2, 4))];
      await new Promise((r) => setTimeout(r, 1400));
    }
    update((d) => {
      const p = { rating: 1000, solved: 0, streak: 0, best: 0, days: {}, ...(d.chessPuzzles || {}) };
      p.rating = Math.max(400, p.rating + delta);
      if (solved) { p.solved++; p.streak = clean ? p.streak + 1 : p.streak; p.best = Math.max(p.best, p.streak); } else p.streak = 0;
      if (daily) p.days = { ...p.days, [key]: { solved, mistakes: sim.mistakes, hints: sim.hintsUsed } };
      d.chessPuzzles = p;
      d.shells += solved ? (clean ? 20 : 10) : 0;
    });
    noteGameEnd('chess', false);
    solved ? sfx.win() : sfx.lose();
    const st = puzzleStats();
    const r = await modal(`<h2>${solved ? (clean ? '🎯 Solved – first try!' : '✅ Solved!') : '🏳️ Here\'s the answer'}</h2>
      <p class="muted">${solved ? (clean ? 'Clean and sharp.' : `${sim.mistakes} miss${sim.mistakes === 1 ? '' : 'es'}${sim.hintsUsed ? ` · ${sim.hintsUsed} hint` : ''}`) : `The winning line: <b>${esc(answer.join(' '))}</b>.`}</p>
      <p class="small muted">Puzzle rating ~${pr}</p>
      ${solved ? `<div class="reward">+${clean ? 20 : 10} 🐚</div>` : ''}
      <div class="tide-stats"><div><b>${st.rating}</b><span>Rating ${delta >= 0 ? '+' : ''}${delta}</span></div><div><b>${st.streak}</b><span>Streak</span></div><div><b>${st.best}</b><span>Best streak</span></div><div><b>${st.solved}</b><span>Solved</span></div></div>`, {
      buttons: [{ label: '🧩 Next puzzle', value: 'next', cls: 'green' }, { label: '♟️ Chess menu', value: 'menu', cls: 'ghost' }],
    });
    if (r === 'next') playChessPuzzle({ daily: false });
    else arcadeMenu('chess');
  };
  view = new mod.default({
    canvas: $('#ar-canvas', el), controls: $('#ar-controls', el), sim, reducedMotion: load().settings.reducedMotion,
    hooks: {
      onChange: refresh,
      onOver: () => finish(sim.result?.winner === sim.mySide),
      onRound: () => {},
      onQuit: () => { sim.resign(); finish(false); },
    },
  });
  $('#ar-pause', el).onclick = async () => {
    sfx.tap();
    const r = await modal('<h2>🧩 Puzzle</h2>', { buttons: [{ label: '▶ Keep thinking', value: null, cls: 'green' }, { label: '🏳️ Show me the answer', value: 'give', cls: 'ghost' }, { label: '♟️ Chess menu', value: 'menu', cls: 'ghost' }] });
    if (r === 'give') { sim.resign(); finish(false); }
    else if (r === 'menu') arcadeMenu('chess');
  };
  refresh();
}

// ------------------------------------------------------------------ Cube Twist free solve
const ao = (times, n) => {
  if (times.length < n) return null;
  const last = times.slice(-n).sort((a, b) => a - b);
  const mid = last.slice(1, -1); // drop best & worst, like official averages
  return mid.reduce((a, b) => a + b, 0) / mid.length;
};

// A solve entry: a number (seconds) or { t, p: '+2' | 'dnf' }.
const solveSecs = (e) => (typeof e === 'number' ? e : e.p === 'dnf' ? Infinity : e.t + (e.p === '+2' ? 2 : 0));
const solveText = (e) => (typeof e === 'number' ? e.toFixed(2) : e.p === 'dnf' ? `DNF (${e.t.toFixed(2)})` : `${(e.t + (e.p === '+2' ? 2 : 0)).toFixed(2)}${e.p === '+2' ? '+' : ''}`);
/** WCA average: drop best and worst; more than one DNF = DNF. */
function aoN(list, n) {
  if (list.length < n) return null;
  const xs = list.slice(-n).map(solveSecs).sort((a, b) => a - b);
  const mid = xs.slice(1, -1);
  return mid.some((x) => x === Infinity) ? Infinity : mid.reduce((a, b) => a + b, 0) / mid.length;
}
const fmtAvg = (x) => (x === null ? '–' : x === Infinity ? 'DNF' : x.toFixed(2));

async function playCubeFree(n, { daily = false } = {}) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const mod = await VIEWS.cube();
  const { CubeFree, CubeDaily } = await import('./arcade/cube.js');
  const key = dayKey();
  if (daily && load().cubeDaily?.[key]) {
    const r = load().cubeDaily[key];
    toast(`You've done today's scramble: ${r.solved ? `${r.moves} moves` : 'not solved'} – a new one at reset`);
    return showLeaderboard('scrambleDaily');
  }
  const sim = daily ? new CubeDaily(arcadeSeed('scramble', true, key, 0)) : new CubeFree(randSeed(), n);
  // one try: the daily counts as used the moment it starts (a reload can't fish for a second go)
  if (daily) update((d) => { d.cubeDaily = { ...(d.cubeDaily || {}), [key]: { solved: false, moves: 0, started: true } }; });
  const run = { kind: 'free', id: 'cube', sim, daily };
  currentRun = run;
  setBackground(ARCADE_BY_ID.cube.color);
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Menu">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="Cube"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label" id="ar-label">${daily ? `📅 Daily Scramble ${key} · same for everyone · fewest moves wins · one try` : `⏱️ Free solve · ${n}×${n} · not ranked`}</div>`);
  applyTable(el, 'cube');
  const refresh = () => { const box = $('#ar-hud', el); if (box) box.innerHTML = mod.hud(sim).map((h) => `<div class="hstat ${h.big ? 'big' : ''}"><span class="lbl">${esc(String(h.label))}</span><b>${h.value}</b></div>`).join(''); };
  const tkey = 'n' + n;
  const record = (entry) => update((d) => { d.cubeTimes = { ...(d.cubeTimes || {}) }; d.cubeTimes[tkey] = [...(d.cubeTimes[tkey] || []), entry].slice(-100); });
  const finishDaily = async () => {
    update((d) => { d.cubeDaily = { ...(d.cubeDaily || {}), [key]: { solved: sim.solved && sim.score > 0, moves: sim.htm } }; });
    noteGameEnd('cube', false);
    const res = sim.solved ? await submitRun({ board: 'scrambleDaily', key, seed: 0, log: sim.log, score: sim.score }).catch(() => null) : null;
    const r = await modal(`<h2>📅 Daily Scramble</h2>${sim.solved && sim.reversedScramble ? '<p>That was the scramble played backwards – nice memory, but it doesn\'t count. Solve the state your own way tomorrow!</p>' : ''}${sim.solved && !sim.reversedScramble ? `<div class="big-score">${sim.htm} moves</div><p class="muted">${(view?.lastTime || 0).toFixed(2)} s${res?.rank ? ` · today's rank <b>#${res.rank}</b>` : ''}</p>` : '<p>Not solved this time – tomorrow brings a new one.</p>'}
      <p class="small muted">Everyone gets the same scramble; the fewest moves wins (score = 1000 − moves). The server replays every move.</p>`, {
      buttons: [{ label: '🏆 Leaderboard', value: 'lb', cls: 'blue' }, { label: '⏱️ Free solve', value: 'free', cls: 'ghost' }, { label: '🕹️ Arcade', value: null, cls: 'ghost' }],
    });
    if (r === 'lb') showLeaderboard('scrambleDaily');
    else if (r === 'free') playCubeFree(3);
    else showHub();
  };
  const session = async (entry) => {
    const times = () => load().cubeTimes?.[tkey] || [];
    const show = async () => {
      const list = times();
      if (!list.length) { toast('Session cleared'); return playCubeFree(n); }
      const valid = list.map(solveSecs);
      const best = Math.min(...valid);
      const last = list[list.length - 1];
      const pb = solveSecs(last) <= best && solveSecs(last) !== Infinity;
      const r = await modal(`<h2>🧊 ${last && typeof last === 'object' && last.p === 'dnf' ? 'DNF' : 'Solved!'}</h2><div class="big-score">${last ? solveText(last) : '–'} s</div>
        <p class="muted">${sim.cubeMoves} moves${pb && list.length > 1 ? ' · 🎉 new personal best!' : ''}</p>
        <div class="tide-stats"><div><b>${best === Infinity ? '–' : best.toFixed(2)}</b><span>Best</span></div><div><b>${fmtAvg(aoN(list, 5))}</b><span>ao5</span></div><div><b>${fmtAvg(aoN(list, 12))}</b><span>ao12</span></div><div><b>${list.length}</b><span>Solves</span></div></div>
        <div class="row" style="gap:8px;justify-content:center;margin:8px 0"><button class="btn sm ghost" data-p="ok">OK</button><button class="btn sm ghost" data-p="+2">+2</button><button class="btn sm ghost" data-p="dnf">DNF</button><button class="btn sm ghost" data-p="del">🗑 Delete</button></div>
        <p class="small muted">Session: ${list.slice(-12).map(solveText).join(' · ') || '–'}</p>`, {
        buttons: [{ label: '↻ Next scramble', value: 'again', cls: 'green' }, { label: '🕹️ Arcade', value: null, cls: 'ghost' }],
        onOpen: (sheet) => {
          for (const b of $$('[data-p]', sheet)) b.onclick = () => {
            update((d) => {
              const L = d.cubeTimes[tkey];
              const e = L[L.length - 1];
              const t = typeof e === 'number' ? e : e.t;
              if (b.dataset.p === 'del') L.pop();
              else L[L.length - 1] = b.dataset.p === 'ok' ? t : { t, p: b.dataset.p };
            });
            sfx.tap();
            closeModal('edit');
          };
        },
      });
      if (r === 'edit') return show();
      if (r === 'again') playCubeFree(n);
      else showHub();
    };
    record(entry);
    if (solveSecs(entry) !== Infinity && solveSecs(entry) <= Math.min(...times().map(solveSecs))) sfx.win();
    show();
  };
  view = new mod.default({
    canvas: $('#ar-canvas', el), controls: $('#ar-controls', el), sim, reducedMotion: load().settings.reducedMotion,
    hooks: {
      onChange: refresh,
      onQuit: () => {
        const started = !!view?.t0;
        const elapsed = started ? (performance.now() - view.t0) / 1000 : 0;
        view?.freeze?.();
        sim.quit();
        if (daily) return finishDaily();
        // stopping a started solve records a DNF instead of throwing it away
        if (started) session({ t: elapsed, p: 'dnf' });
        else showHub();
      },
      onOver: async () => {
        if (daily) return finishDaily();
        if (!sim.solved) return showHub();
        const t = Math.round((view?.lastTime || 0) * 100) / 100;
        session(view?.penalty ? { t, p: view.penalty } : t);
      },
    },
  });
  if (load().settings.cubeInspect && !daily) view.inspectT0 = performance.now();
  $('#ar-pause', el).onclick = async () => {
    sfx.tap();
    view?.pause();
    const insp = !!load().settings.cubeInspect;
    const r = await modal(`<h2>⏸ ${daily ? 'Daily Scramble' : 'Free solve'}</h2><p class="small muted">The timer is paused.</p>`, { buttons: [{ label: '▶ Keep solving', value: null, cls: 'green' }, ...(daily ? [] : [{ label: '↻ New scramble', value: 'new', cls: 'blue' }, { label: insp ? '👀 Inspection: on (15 s)' : '👀 Inspection: off', value: 'insp', cls: 'ghost' }]), { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' }] });
    view?.resume();
    if (r === 'new') playCubeFree(n);
    else if (r === 'insp') { update((d) => { d.settings.cubeInspect = !insp; }); toast(`Inspection ${!insp ? 'on – from your next scramble' : 'off'}`); }
    else if (r === 'hub') showHub();
  };
  refresh();
}

// ------------------------------------------------------------------ Tide of the Day
function tideDays() {
  return load().tide?.days || {};
}

/** Played, win %, current & best streak (consecutive solved days), distribution vs par. */
function tideStats() {
  const days = tideDays();
  const keys = Object.keys(days).sort();
  const solved = keys.filter((k) => days[k].solved);
  const dayAfter = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); };
  let best = 0, run = 0, prev = null;
  for (const k of keys) {
    if (days[k].solved && prev && dayAfter(prev) === k && days[prev].solved) run++;
    else run = days[k].solved ? 1 : 0;
    best = Math.max(best, run);
    prev = k;
  }
  // current streak: ends today or yesterday
  let cur = 0;
  const today = dayKey();
  let k = days[today]?.solved ? today : null;
  if (!k) { const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10); if (days[y]?.solved && !days[today]) k = y; }
  while (k && days[k]?.solved) { cur++; const [y, m, d] = k.split('-').map(Number); k = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10); }
  const dist = { P: 0, 0: 0, 1: 0, 2: 0, X: 0 };
  for (const kk of keys) {
    const r = days[kk];
    if (!r.solved) dist.X++;
    else dist[tideBucket(r)]++;
  }
  return { played: keys.length, wins: solved.length, pct: keys.length ? Math.round((solved.length / keys.length) * 100) : 0, cur, best, dist };
}

const tideParCache = {};
/** 'P' (perfect 💎), '0' (par), '1' / '2' (over par) */
function tideBucket(r) {
  const perfect = r.perfect ?? r.par - 1;
  const n = r.moves.length;
  if (n <= perfect) return 'P';
  return String(Math.max(0, Math.min(2, n - (r.par ?? perfect + 1))));
}

function tidePar(key) {
  return (tideParCache[key] ??= ARCADE_BY_ID.tide.create(arcadeSeed('tide', true, key, 0)).par);
}

function tideCardHtml() {
  const key = dayKey();
  const r = tideDays()[key];
  const n = tideNumber(key);
  const st = tideStats();
  const sub = r
    ? `${r.solved ? `✅ Solved in ${r.moves.length}${r.moves.length <= (r.perfect ?? r.par - 1) ? ' 💎' : r.moves.length <= r.par ? ' ⛳' : ''}` : '🌫️ Not this time'}${r.solved && !load().tide?.hard?.[key] ? ' · 🔥 Hard tide unlocked' : ''} · next ${localReset()}`
    : `Same puzzle for everyone · par ${tidePar(key)} · 💎 ${tidePar(key) - 1} · ${st.cur ? `🔥 ${st.cur}-day tide streak` : 'start a tide streak'}`;
  return `<button class="tide-card ${r ? 'done' : ''}" id="u-tide">
    <span class="tide-wave">🌊</span>
    <span class="grow"><small>TIDE OF THE DAY · #${n}</small><b>${r ? 'See your result & share' : "Play today's puzzle"}</b><span class="small">${sub}</span></span>
    <span class="btn sm">${r ? 'Share' : 'Play'}</span></button>`;
}

/** When the next daily puzzles arrive, in the player's own time. */
function localReset() {
  const t = new Date(Date.now() + msToReset());
  return `at ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} your time`;
}

/** opts: { key } an earlier day = practice from the archive · { hard } = today's hard tide */
async function playTide(opts = {}) {
  const today = dayKey();
  const key = opts.key || today;
  const practice = key !== today;
  const hard = !!opts.hard;
  if (!practice && !hard && tideDays()[key]) return showTideResult(key);
  if (hard && load().tide?.hard?.[key]) { toast("You've played today's hard tide – a new one tomorrow"); return showTideResult(key); }
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const g = ARCADE_BY_ID.tide;
  const mod = await VIEWS.tide();
  if (!load().tide?.seenHow) { await arcadeHow('tide'); update((d) => { d.tide = { ...(d.tide || { days: {} }), seenHow: true }; }); }
  const playSeed = hard ? hardSeed(arcadeSeed('tide', true, key, 0)) : arcadeSeed('tide', true, key, 0);
  const sim = hard ? new TideSim(playSeed, true) : g.create(playSeed);
  const slot = hard ? 'hard' : 'main';
  const saved = !practice && load().tide?.live?.[slot];
  if (saved && saved.key === key) { for (const c of saved.moves) sim.pick(c); if (saved.moves.length) toast('🌊 Picking up where you left off'); }
  const run = { kind: 'arcade', id: 'tide', daily: true, key, seed: 0, playSeed, sim, tide: true, practice, hard };
  const saveLive = () => { if (!practice) update((d) => { d.tide = { ...(d.tide || {}), live: { ...(d.tide?.live || {}), [slot]: { key, moves: sim.moves.slice() } } }; }); };
  currentRun = run;
  setBackground(g.color);
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Menu">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="Tide of the Day board"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label" id="ar-label">${hard ? `🔥 Hard tide #${tideNumber(key)} · no spare moves – find the perfect line` : practice ? `📚 Tide #${tideNumber(key)} from the archive · practice, not ranked` : `🌊 Tide #${tideNumber(key)} · only your first try counts`}</div>`);
  applyTable(el, 'tide');
  const refresh = () => {
    const box = $('#ar-hud', el);
    if (box) box.innerHTML = mod.hud(sim).map((h) => `<div class="hstat ${h.big ? 'big' : ''}"><span class="lbl">${esc(String(h.label))}</span><b>${h.value}</b></div>`).join('');
  };
  view = new mod.default({
    canvas: $('#ar-canvas', el), controls: $('#ar-controls', el), sim, reducedMotion: load().settings.reducedMotion,
    hooks: { onChange: () => { refresh(); saveLive(); }, onOver: () => endTide(run) },
  });
  if (sim.over) setTimeout(() => endTide(run), 50);
  $('#ar-pause', el).onclick = async () => {
    sfx.tap();
    const r = await modal('<h2>🌊 Tide of the Day</h2><p class="small muted">Only your first try counts, so giving up now ends today\'s tide.</p>', {
      buttons: [{ label: '▶ Keep playing', value: null, cls: 'green' }, { label: '❓ How to play', value: 'how', cls: 'ghost' }, { label: '🏳️ Give up for today', value: 'quit', cls: 'ghost' }],
    });
    if (r === 'how') arcadeHow('tide');
    if (r === 'quit') { sim.quit(); endTide(run); }
  };
  refresh();
}

async function endTide(run) {
  if (run.ended) return;
  run.ended = true;
  const { sim, key } = run;
  update((d) => { if (d.tide?.live) delete d.tide.live[run.hard ? 'hard' : 'main']; });
  if (run.practice || run.hard) {
    // archive & hard tides: recorded for you, not ranked
    update((d) => {
      d.tide = { ...(d.tide || {}), days: { ...(d.tide?.days || {}) } };
      const rec = { moves: sim.moves.length, solved: sim.solved, perfect: sim.perfect, limit: sim.limit, gains: sim.gains.slice() };
      if (run.hard) d.tide.hard = { ...(d.tide.hard || {}), [key]: rec };
      else d.tide.archive = { ...(d.tide.archive || {}), [key]: rec };
      if (run.hard && sim.solved) d.shells += 40;
    });
    noteGameEnd('tide', false);
    leaveGame();
    showHub();
    const n = tideNumber(key), today = tideNumber(dayKey());
    const r = await modal(`<h2>${run.hard ? '🔥 Hard tide' : '📚 Archive'} #${n}</h2><div class="big-score">${sim.solved ? `${sim.moves.length}/${sim.limit}` : `X/${sim.limit}`}</div>
      <p class="muted">${sim.solved ? (sim.moves.length <= sim.perfect ? '💎 The perfect line!' : 'Solved!') : `The tide reached ${sim.covered}% – the perfect line was ${sim.perfect}.`}${run.hard && sim.solved ? ' +40 🐚' : ''}</p>
      ${run.practice ? `<p class="small muted">This was Tide #${n} – practice, not ranked. Today's is #${today}.</p>` : '<p class="small muted">Hard tides are just for you (and your share text).</p>'}`, {
      buttons: [...(run.hard ? [{ label: '📤 Share', value: 'share', cls: 'green' }] : [...(tideDays()[dayKey()] ? [] : [{ label: `▶ Play today's Tide #${today}`, value: 'today', cls: 'green' }]), { label: '📚 Archive', value: 'arch', cls: 'blue' }]), { label: '🕹️ Arcade', value: null, cls: 'ghost' }],
    });
    if (r === 'today') return playTide();
    if (r === 'arch') showTideArchive();
    if (r === 'share') shareText(tideShareText(key, sim, `${location.origin}${location.pathname}?tide=${n}&ref=share`).replace('Tidepop Tide', 'Tidepop 🔥 Hard tide'));
    return;
  }
  const shells = sim.solved ? 20 + 10 * (sim.limit - sim.moves.length) : 10;
  update((d) => {
    d.tide = { ...(d.tide || {}), days: { ...(d.tide?.days || {}) } };
    if (!d.tide.days[key]) d.tide.days[key] = { moves: sim.moves.slice(), gains: sim.gains.slice(), solved: sim.solved, par: sim.par, perfect: sim.perfect, limit: sim.limit, score: sim.score, covered: sim.covered };
    d.shells += shells;
    d.arcade = { ...(d.arcade || {}), tide: { ...(d.arcade?.tide || { best: 0, games: 0, daily: {} }) } };
    const a = d.arcade.tide;
    a.games = (a.games || 0) + 1;
    a.best = Math.max(a.best || 0, sim.score);
    a.daily = { ...(a.daily || {}), [key]: sim.score };
  });
  noteGameEnd('tide', false, sim.solved ? 'tide' : undefined);
  const sub = submitRun({ board: 'tideDaily', key, seed: 0, log: sim.log, score: sim.score }).catch(() => null);
  leaveGame();
  showHub();
  await showTideResult(key, { shells, sub });
}

async function showTideResult(key, { shells, sub } = {}) {
  const r = tideDays()[key];
  if (!r) return;
  const st = tideStats();
  const fake = { moves: r.moves, gains: r.gains || [], solved: r.solved, limit: r.limit, par: r.par, perfect: r.perfect ?? r.par - 1, covered: r.covered ?? 0 };
  const rows = [];
  const gains = r.gains || [];
  for (let i = 0; i < gains.length; i += 8) rows.push(gains.slice(i, i + 8).map(moveSquare).join(''));
  const max = Math.max(1, ...Object.values(st.dist));
  const labels = { P: '💎', 0: 'Par', 1: '+1', 2: '+2', X: '✗' };
  const mine = r.solved ? tideBucket(r) : 'X';
  const bars = ['P', '0', '1', '2', 'X'].map((k) => `<div class="tide-bar"><span>${labels[k]}</span><div class="tb"><i style="width:${Math.max(6, (st.dist[k] / max) * 100)}%" class="${k === mine ? 'me' : ''}">${st.dist[k]}</i></div></div>`).join('');
  const res = await modal(`<h2>🌊 Tide #${tideNumber(key)}</h2>
    <div class="big-score">${r.solved ? `${r.moves.length}/${r.limit}` : `X/${r.limit}`}</div>
    <p class="muted">${r.solved ? (r.moves.length <= fake.perfect ? '💎 Perfect – the best line there is!' : r.moves.length <= r.par ? `⛳ On par! The perfect line was ${fake.perfect}.` : `Par was ${r.par}, perfect ${fake.perfect} – so close!`) : `The tide reached ${r.covered ?? '?'}% of the board.`}</p>
    <p class="small muted">🌊 big flood · 🟩 good · 🟦 small · ⬛ no gain</p>
    <div class="tide-grid">${rows.join('<br>')}</div>
    ${shells ? `<div class="reward">+${shells} 🐚</div>` : ''}
    <p class="small muted" id="t-rank">${sub ? 'Checking today’s ranking…' : ''}</p>
    <div class="tide-stats"><div><b>${st.played}</b><span>Played</span></div><div><b>${st.pct}</b><span>Win %</span></div><div><b>${st.cur}</b><span>Streak</span></div><div><b>${st.best}</b><span>Best</span></div></div>
    <div class="tide-dist">${bars}</div>
    ${load().tide?.hard?.[key] ? `<p class="small">🔥 Hard tide: <b>${load().tide.hard[key].solved ? `${load().tide.hard[key].moves}/${load().tide.hard[key].limit} 💎` : 'not this time'}</b></p>` : ''}
    <p class="small center">Next tide in <b id="t-next">${hms(msToReset())}</b> (${localReset()})</p>`, {
    buttons: [{ label: '📤 Share result', value: 'share', cls: 'green' }, ...(key === dayKey() && r.solved && !load().tide?.hard?.[key] ? [{ label: '🔥 Hard tide – no spare moves', value: 'hard', cls: 'blue' }] : []), { label: '🏆 Today’s ranking', value: 'lb', cls: 'blue' }, { label: '📚 Archive', value: 'arch', cls: 'ghost' }, { label: '🕹️ Arcade', value: null, cls: 'ghost' }],
    onOpen: (sheet) => {
      const t = setInterval(() => { const el = $('#t-next', sheet); if (!el) return clearInterval(t); el.textContent = hms(msToReset()); }, 1000);
      sub?.then((x) => {
        const el = $('#t-rank', sheet);
        if (!el) return;
        el.innerHTML = x?.rank ? `Today's rank: <b>#${x.rank}</b> of everyone's first tries` : x?.queued ? "Offline – we'll submit it later" : x?.skipped ? 'Leaderboard is off in settings' : esc(x?.error || '');
      });
    },
  });
  if (res === 'share') {
    await shareText(tideShareText(key, fake, `${st.cur > 1 ? `🔥 ${st.cur}-day tide streak\n` : ''}${location.origin}${location.pathname}?tide=${tideNumber(key)}&ref=share`));
    showTideResult(key);
  } else if (res === 'lb') showLeaderboard('tideDaily');
  else if (res === 'hard') playTide({ hard: true });
  else if (res === 'arch') showTideArchive();
  else if (currentScreen() !== 'hub') showHub();
}

/** The last two weeks of tides: replay any of them as practice. */
async function showTideArchive() {
  const today = tideNumber(dayKey());
  const days = tideDays(), arch = load().tide?.archive || {};
  const rows = [];
  for (let n = today - 1; n >= Math.max(1, today - 14); n--) {
    const k = tideKey(n), mine = days[k], a = arch[k];
    const st = mine ? (mine.solved ? `✅ ${mine.moves.length}/${mine.limit}` : '🌫️ missed') : a ? (a.solved ? `📚 ${a.moves}/${a.limit}` : '📚 tried') : '–';
    rows.push(`<button class="btn ghost wide" data-n="${n}" style="justify-content:space-between;display:flex"><span>🌊 Tide #${n}</span><span class="small">${st}</span></button>`);
  }
  const r = await modal(`<h2>📚 Tide archive</h2><p class="small muted">Play any of the last two weeks for practice – it doesn't change your streak or ranks.</p>
    <div class="col" style="gap:6px">${rows.join('') || '<p class="muted">The archive fills up as the days go by.</p>'}</div>`, {
    buttons: [{ label: 'Close', value: null, cls: 'ghost' }],
    onOpen: (sheet) => { for (const b of $$('[data-n]', sheet)) b.onclick = () => closeModal(Number(b.dataset.n)); },
  });
  if (Number.isInteger(r)) playTide({ key: tideKey(r) });
}

// ------------------------------------------------------------------ Tide Pool home
let poolRaf = null;
function poolState() {
  const s = load();
  if (!s.pool) {
    // a small housewarming gift so the cove isn't empty
    update((d) => { d.pool = { owned: { towel: 1, candle: 1 }, placed: { rug: 'towel', light: 'candle' } }; });
  }
  return load().pool;
}

function showPool(slotId = 'sky') {
  leaveGame();
  update((d) => { if (d.missions?.day !== dayKey()) d.missions = { day: dayKey(), best: 0, hot: 0, claimed: false }; d.missions.cove = 1; });
  setBackground(['#4fc3f7', '#1e88e5']);
  poolState();
  let selected = slotId;
  const el = showScreen('pool', `
    <div class="topbar"><button class="icon-btn" id="p-back" aria-label="Back">←</button><h2 class="grow">🏝️ Your Cozy Cove</h2><span class="pill" id="p-shells"></span></div>
    <div class="scroll">
      <div class="pool-comfort" id="p-comfort"></div>
      <div class="pool-stage"><canvas id="p-canvas" aria-label="Your cozy cove – tap a spot to decorate it"></canvas></div>
      <p class="small muted center" style="margin:6px 0 2px">Tap a spot in your cove to decorate it · tap Pip to say hi</p>
      <div class="pool-slots" id="p-slots"></div>
      <div id="p-items"></div>
    </div>`);
  const canvas = $('#p-canvas', el);
  const ctx = canvas.getContext('2d');
  let hits = [];
  const fit = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = pixelRatio(2.5);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  fit();
  const render = () => {
    const s = load();
    const c = comfortOf(s.pool);
    $('#p-shells', el).textContent = `🐚 ${fmt(s.shells)}`;
    $('#p-comfort', el).innerHTML = `<b>Comfort ${'⭐'.repeat(c.level)}${'☆'.repeat(MAX_STARS - c.level)}</b><span class="small">${c.level ? `+${c.level * 5} 🐚 on every daily treasure` : 'Decorate to earn a daily bonus'}${c.next ? ` · next star at ${c.next} comfort (now ${c.pts})` : ' · the coziest cove there is!'}</span>`;
    $('#p-slots', el).innerHTML = POOL_SLOTS.map((sl) => `<button class="seg-btn ${sl.id === selected ? 'on' : ''}" data-slot="${sl.id}">${POOL_ITEM[s.pool.placed[sl.id]]?.icon || '＋'} ${sl.name}</button>`).join('');
    const seasonNow = live.decorSeason(live.seasonAt(dayKey()));
    const items = POOL_ITEMS.filter((i) => i.slot === selected && (!i.season || i.season === seasonNow || s.pool.owned[i.id]));
    $('#p-items', el).innerHTML = `<div class="pool-items">${items.map((it) => {
      const owned = !!s.pool.owned[it.id];
      const placed = s.pool.placed[selected] === it.id;
      const ok = poolFound(it, s);
      const state = placed ? '<span class="pi-state on">✓ Placed</span>'
        : owned ? '<span class="pi-state">Place</span>'
        : it.find ? (ok ? '<span class="pi-state new">🎁 Found! Collect</span>' : `<span class="pi-state lock">🔍 ${esc(it.find.text)}</span>`)
        : `<span class="pi-state ${s.shells >= it.price ? 'buy' : 'lock'}">🐚 ${it.price}</span>`;
      return `<button class="pool-item ${placed ? 'placed' : ''}" data-item="${it.id}"><span class="pi-icon">${it.icon}</span><b>${esc(it.name)}</b><span class="small muted">+${it.comfort} comfort${it.glow ? ' · glows' : ''}${it.season && !owned ? ` · ⏳ ${live.seasonDaysLeft(live.seasonAt(dayKey()), dayKey())} days left` : ''}</span>${state}</button>`;
    }).join('')}</div>${(() => {
      const pid = s.pool.placed[selected];
      if (!pid) return '';
      const lv = s.pool.lvl?.[pid] || 1;
      const polish = lv < 3 ? `<button class="btn sm ${s.shells >= POLISH[lv + 1] ? 'blue' : 'ghost'}" id="p-polish" style="margin-top:8px">✨ Polish ${esc(POOL_ITEM[pid].name)} to ${'★'.repeat(lv + 1)} · 🐚 ${fmt(POLISH[lv + 1])} (+3 comfort)</button>` : `<p class="small muted">✨ ${esc(POOL_ITEM[pid].name)} is fully polished ★★★</p>`;
      return `${polish}<button class="btn sm ghost" id="p-clear" style="margin-top:8px">Leave this spot empty</button>`;
    })()}`;
    for (const b of $$('[data-slot]', el)) b.onclick = () => { selected = b.dataset.slot; sfx.tap(); render(); };
    for (const b of $$('[data-item]', el)) b.onclick = () => pickItem(b.dataset.item);
    $('#p-clear', el)?.addEventListener('click', () => { update((d) => { delete d.pool.placed[selected]; }); sfx.tap(); render(); });
    $('#p-polish', el)?.addEventListener('click', () => {
      const pid = load().pool.placed[selected];
      const lv = load().pool.lvl?.[pid] || 1;
      const price = POLISH[lv + 1];
      if (load().shells < price) { toast(`You need ${fmt(price - load().shells)} more 🐚`); sfx.bad(); return; }
      const before = comfortOf(load().pool).level;
      update((d) => { d.shells -= price; d.pool.lvl = { ...(d.pool.lvl || {}), [pid]: lv + 1 }; });
      sfx.win();
      const after = comfortOf(load().pool).level;
      toast(after > before ? `⭐ Your cove reached ${after} stars! Daily treasure +${after * 5} 🐚` : `✨ ${POOL_ITEM[pid].name} sparkles (${'★'.repeat(lv + 1)})`);
      render();
    });
  };
  const pickItem = async (id) => {
    const it = POOL_ITEM[id];
    const s = load();
    if (s.pool.owned[id]) {
      update((d) => { d.pool.placed[it.slot] = id; });
      sfx.place();
      haptic(10);
    } else if (it.find) {
      if (!poolFound(it, s)) { toast(`🔍 ${it.find.text} to find the ${it.name}`); sfx.bad(); return; }
      update((d) => { d.pool.owned[id] = 1; d.pool.placed[it.slot] = id; });
      sfx.win();
      toast(`🎁 You found the ${it.name}!`);
    } else {
      if (s.shells < it.price) { toast(`You need ${it.price - s.shells} more 🐚 – play any game to earn shells`); sfx.bad(); return; }
      const ok = await modal(`<h2>${it.icon} ${esc(it.name)}</h2><p>Add it to your cove for <b>${it.price} 🐚</b>? (+${it.comfort} comfort)</p>`, { buttons: [{ label: `Buy for ${it.price} 🐚`, value: true, cls: 'green' }, { label: 'Not now', value: false, cls: 'ghost' }], row: true });
      if (!ok) return;
      update((d) => { d.shells -= it.price; d.pool.owned[id] = 1; d.pool.placed[it.slot] = id; });
      sfx.coin();
      haptic(20);
    }
    const before = comfortOf(s.pool).level, after = comfortOf(load().pool).level;
    if (after > before) { sfx.win(); toast(`⭐ Your cove is cozier! Daily treasure bonus is now +${after * 5} 🐚`); }
    render();
  };
  canvas.onpointerdown = (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // Pip first (he sits on top), then the smallest spot under the finger
    const hit = hits.filter((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h).sort((a, b) => (a.id === 'pip' ? -1 : b.id === 'pip' ? 1 : a.w - b.w))[0];
    if (!hit) return;
    if (hit.id === 'pip') { purr(); haptic(12); toast(['🦦 Pip wiggles happily', '🦦 Purrrr…', '🦦 Pip rolls over for a belly rub', '🦦 Pip loves the new look!'][Math.floor(Math.random() * 4)]); return; }
    selected = hit.id;
    sfx.tap();
    render();
    $('#p-items', el)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  window.addEventListener('resize', fit);
  cancelAnimationFrame(poolRaf);
  const frame = () => {
    if (currentScreen() !== 'pool' || !document.body.contains(canvas)) { window.removeEventListener('resize', fit); return; }
    const r = canvas.getBoundingClientRect();
    const sound = cozySound();
    hits = drawPool(ctx, r.width, r.height, load().pool, { night: cozyActive(), vibe: cozyActive() ? sound : null, raining: cozyActive() && (sound === 'rain' || sound === 'rainfire'), highlight: selected, showEmpty: true });
    poolRaf = requestAnimationFrame(frame);
  };
  poolRaf = requestAnimationFrame(frame);
  $('#p-back', el).onclick = () => { sfx.tap(); showHub(); };
  render();
  // anything found by playing since last time?
  const finds = newlyFound(load());
  if (finds.length) setTimeout(() => toast(`🎁 You found ${finds.length === 1 ? `the ${finds[0].name}` : `${finds.length} new items`} while playing – collect ${finds.length === 1 ? 'it' : 'them'} in the list!`), 500);
}

// ------------------------------------------------------------------ accounts & cloud save
const ago = (t) => {
  if (!t) return 'not yet';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString();
};

/** Username/password form inside a sheet. fields: [{k, label, type, auto}] */
function authForm({ title, intro = '', fields, submit, footer = '', onSubmit }) {
  return modal(`<h2>${title}</h2>${intro}
    <form class="auth-form" novalidate>
      ${fields.map((f) => `<label class="auth-field"><span>${f.label}</span>
        <div class="auth-input"><input name="${f.k}" type="${f.type || 'text'}" autocomplete="${f.auto || 'off'}" ${f.type === 'password' ? 'minlength="8"' : ''} autocapitalize="none" spellcheck="false" required>
        ${f.type === 'password' ? '<button type="button" class="auth-eye" aria-label="Show password">👁️</button>' : ''}</div></label>`).join('')}
      <p class="auth-msg small" role="alert"></p>
      <button class="btn green auth-go" type="submit">${submit}</button>
      ${footer}
    </form>`, {
    buttons: [{ label: 'Cancel', value: null, cls: 'ghost' }],
    onOpen: (sheet) => {
      const form = $('.auth-form', sheet), msg = $('.auth-msg', sheet), go = $('.auth-go', sheet);
      for (const eye of $$('.auth-eye', sheet)) eye.onclick = () => { const i = eye.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password'; };
      setTimeout(() => form.querySelector('input')?.focus(), 50);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const vals = Object.fromEntries(new FormData(form).entries());
        go.disabled = true;
        msg.textContent = 'One moment…';
        msg.classList.remove('bad');
        try {
          const out = await onSubmit(vals, sheet);
          closeModal(out ?? true);
        } catch (err) {
          msg.textContent = err.status === 503 || !err.status ? "Can't reach the server – check your connection" : err.message;
          msg.classList.add('bad');
          go.disabled = false;
        }
      };
      for (const a of $$('[data-close]', sheet)) a.onclick = (e) => { e.preventDefault(); closeModal(a.dataset.close); };
    },
  });
}

async function showRecoveryCode(code, first) {
  await modal(`<h2>🔑 Your recovery code</h2>
    <p>${first ? 'Your account is ready! ' : ''}If you ever forget your password, this code lets you reset it. <b>Write it down or screenshot it now</b> – we can't show it again.</p>
    <div class="recovery-code" id="rc">${esc(code)}</div>
    <button class="btn sm blue" id="rc-copy" type="button">📋 Copy code</button>`, {
    dismissable: false,
    buttons: [{ label: "I've saved it", value: true, cls: 'green' }],
    onOpen: (sheet) => { $('#rc-copy', sheet).onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Copied'); } catch { toast('Select the code and copy it'); } }; },
  });
}

async function openSignUp() {
  if ((await askAge()) === 'u13') { toast('Accounts are for players 13 and older – your progress stays safe on this device'); return null; }
  const r = await authForm({
    title: '☁️ Create your account',
    intro: '<p class="small muted">Free. Keeps your levels, scores and shells safe, and lets you play on any phone, tablet or computer. No email needed.</p>',
    fields: [
      { k: 'username', label: 'Username', auto: 'username' },
      { k: 'password', label: 'Password (8+ characters)', type: 'password', auto: 'new-password' },
    ],
    submit: 'Create account',
    footer: '<p class="small center" style="margin-top:10px">Already have one? <a href="#" data-close="login">Log in</a></p>',
    onSubmit: (v) => signUp(v.username, v.password),
  });
  if (r === 'login') return openLogIn();
  if (r?.recovery) {
    await showRecoveryCode(r.recovery, true);
    toast(`☁️ Signed in as ${r.username} – progress now saves to the cloud`);
  }
  return r;
}

async function openLogIn() {
  const r = await authForm({
    title: '☁️ Log in',
    intro: '<p class="small muted">Your progress from other devices will be combined with this one – nothing is lost.</p>',
    fields: [
      { k: 'username', label: 'Username', auto: 'username' },
      { k: 'password', label: 'Password', type: 'password', auto: 'current-password' },
    ],
    submit: 'Log in',
    footer: '<p class="small center" style="margin-top:10px"><a href="#" data-close="forgot">Forgot password?</a> · <a href="#" data-close="signup">Create account</a></p>',
    onSubmit: (v) => logIn(v.username, v.password),
  });
  if (r === 'forgot') return openRecover();
  if (r === 'signup') return openSignUp();
  if (r?.session) toast(`☁️ Welcome back, ${r.username}!`);
  return r;
}

async function openRecover() {
  const r = await authForm({
    title: '🔑 Reset your password',
    intro: '<p class="small muted">Use the recovery code you saved when you created your account.</p>',
    fields: [
      { k: 'username', label: 'Username', auto: 'username' },
      { k: 'code', label: 'Recovery code (XXXX-XXXX-…)' },
      { k: 'password', label: 'New password', type: 'password', auto: 'new-password' },
    ],
    submit: 'Reset password',
    onSubmit: (v) => recoverAccount(v.username, v.code, v.password),
  });
  if (r?.recovery) { await showRecoveryCode(r.recovery, false); toast('🔑 Password changed – you are logged in'); }
  return r;
}

/** The Account box at the top of Settings. */
async function renderAccountBox() {
  const box = $('#s-account');
  if (!box) return;
  const acc = cloudAccount();
  const st = cloudStatus();
  const state = st.state === 'syncing' ? '⏳ Syncing…' : st.error ? `⚠️ ${esc(st.error)}` : `✅ Saved ${ago(acc?.syncedAt)}`;
  if (acc?.mode === 'server') {
    box.innerHTML = `<div class="account-card">
      <div class="account-who"><span class="account-avatar">☁️</span><div><b>${esc(acc.username)}</b><div class="small muted">${state}</div></div></div>
      <p class="small muted">Your progress syncs to every device you log in on.</p>
      <div class="row" style="flex-wrap:wrap;gap:8px">
        <button class="btn sm blue" data-acc="sync">🔄 Sync now</button>
        <button class="btn sm ghost" data-acc="password">🔑 Change password</button>
        <button class="btn sm ghost" data-acc="logout">Log out</button>
        <button class="btn sm red" data-acc="delete">Delete account</button>
      </div></div>`;
  } else if (api.inArtifact()) {
    const on = acc?.mode === 'claude';
    box.innerHTML = `<div class="account-card">
      <div class="account-who"><span class="account-avatar">✳️</span><div><b>Your Claude account</b><div class="small muted">${on ? state : 'Cloud save is off on this device'}</div></div></div>
      <p class="small muted">${on ? 'Progress saves privately to your Claude account – open Tidepop on any device signed in to Claude to continue.' : 'Turn it on to keep your progress in sync across devices.'}</p>
      <div class="row" style="gap:8px">${on ? '<button class="btn sm blue" data-acc="sync">🔄 Sync now</button><button class="btn sm ghost" data-acc="claude-off">Turn off</button>' : '<button class="btn sm green" data-acc="claude-on">☁️ Turn on cloud save</button>'}</div></div>`;
  } else {
    box.innerHTML = '<div class="account-card"><p class="small muted">Checking for the Tidepop server…</p></div>';
    const ok = await api.accountsAvailable();
    if (!$('#s-account')) return;
    box.innerHTML = ok
      ? `<div class="account-card">
          <div class="account-who"><span class="account-avatar">☁️</span><div><b>Save your progress</b><div class="small muted">Right now it lives only on this device</div></div></div>
          <p class="small muted">Create a free account to keep your levels, scores and shells safe and play on any device.</p>
          <div class="row" style="gap:8px"><button class="btn sm green" data-acc="signup">Create account</button><button class="btn sm blue" data-acc="login">Log in</button></div></div>`
      : `<div class="account-card"><p class="small muted">☁️ Accounts need the Tidepop server, which this copy of the game isn't connected to. You can still move progress with a save code below.</p></div>`;
  }
  for (const b of $$('[data-acc]', box)) b.onclick = () => accountAction(b.dataset.acc);
}

async function accountAction(a) {
  sfx.tap();
  if (a === 'signup') await openSignUp();
  else if (a === 'login') await openLogIn();
  else if (a === 'sync') { const ok = await syncNow(); toast(ok ? '☁️ Progress synced' : `⚠️ ${cloudStatus().error || 'Sync failed'}`); }
  else if (a === 'claude-on') await setClaudeSync(true);
  else if (a === 'claude-off') await setClaudeSync(false);
  else if (a === 'logout') {
    const ok = await modal('<h2>Log out?</h2><p>Your progress stays on this device and in your account.</p>', { buttons: [{ label: 'Log out', value: true, cls: 'blue' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true });
    if (ok) { await logOut(); toast('Logged out'); }
  } else if (a === 'password') {
    const r = await authForm({
      title: '🔑 Change password',
      fields: [{ k: 'current', label: 'Current password', type: 'password', auto: 'current-password' }, { k: 'password', label: 'New password', type: 'password', auto: 'new-password' }],
      submit: 'Change password',
      onSubmit: (v) => changePassword(v.current, v.password),
    });
    if (r) toast('🔑 Password changed – other devices will ask you to log in again');
  } else if (a === 'delete') {
    const r = await authForm({
      title: '🗑️ Delete your account?',
      intro: '<p>This permanently deletes your account and its cloud save. Progress on <b>this</b> device stays. Your leaderboard scores stay unless you also delete them below ("Delete online scores").</p>',
      fields: [{ k: 'password', label: 'Type your password to confirm', type: 'password', auto: 'current-password' }],
      submit: 'Delete my account',
      onSubmit: (v) => deleteAccount(v.password),
    });
    if (r) toast('Account deleted');
  }
  if (currentScreen() === 'settings') renderAccountBox();
}

/** Pip, the Arcade's sleepy otter, and a greeting for the time of day. */
function greetingFor(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Cozy night';
}
function pipHtml(s) {
  const night = cozyActive() || isNightTime();

  const petted = s.pip?.day === localDay();
  const line = cozyActive() ? `Pip is ${VIBE[cozySound()]?.pip || 'snoozing'}.` : night ? 'Pip is getting sleepy… tap 🌙 to pick a cozy vibe.' : 'Pip is waiting for you to play!';
  return `<button class="pip-card ${night ? 'night' : ''}" id="u-pip" aria-label="Pet Pip the otter">
    <span class="pip"><span class="pip-otter">🦦</span>${live.OUTFIT[s.pipOutfit] ? `<span class="pip-outfit" aria-hidden="true">${live.OUTFIT[s.pipOutfit].icon}</span>` : ''}${night ? '<span class="pip-z">z<span>z</span><span>z</span></span>' : ''}</span>
    <span class="grow"><b>${greetingFor()}, ${esc(s.name)}</b><span class="small">${line}${petted ? '' : ' <b>Pet Pip 🐾</b>'}</span></span>
  </button>`;
}
async function petPip(btn) {
  haptic(12);
  purr();
  const heart = document.createElement('span');
  heart.className = 'pip-heart';
  heart.textContent = ['💛', '💙', '🩷', '✨'][Math.floor(Math.random() * 4)];
  btn.querySelector('.pip')?.appendChild(heart);
  setTimeout(() => heart.remove(), 1200);
  const today = localDay();
  if (load().pip?.day !== today) {
    // once a day Pip has a little present – a reason to say hello tomorrow too
    const gift = 5 + Math.floor(Math.random() * 11);
    update((d) => { d.pip = { day: today, pets: (d.pip?.pets || 0) + 1 }; d.shells += gift; });
    setTimeout(() => { toast(`🦦 Pip found ${gift} 🐚 for you!`); showHub(); }, 900);
  } else update((d) => { d.pip.pets = (d.pip.pets || 0) + 1; });
}

/** A gentle nudge on the Arcade once someone has played a bit. */
function accountNudgeHtml(s) {
  if (cloudAccount() || api.inArtifact() || !api.isOnline()) return '';
  const played = Object.values(s.arcade || {}).reduce((n, g) => n + (g.games || 0), 0) + (s.stats.gamesPlayed || 0);
  if (played < 3 || (s.nudgeHiddenUntil || 0) > Date.now()) return '';
  return `<div class="account-nudge" id="u-nudge"><span>☁️</span><div class="grow"><b>Don't lose your progress</b><div class="small">Free account · play on any device</div></div>
    <button class="btn sm green" id="u-nudge-go">Save it</button><button class="icon-btn sm" id="u-nudge-x" aria-label="Not now">✕</button></div>`;
}

// ------------------------------------------------------------------ onboarding
/** Asks the age band once (under 13 → random names only, no publishing or accounts). */
async function askAge() {
  if (load().ageBand) return load().ageBand;
  const r = await modal(`<h2>👋 Quick question</h2><p>How old are you? This keeps Tidepop safe and friendly – we don't store your birthday.</p>`, {
    dismissable: false, row: true,
    buttons: [{ label: 'Under 13', value: 'u13', cls: 'blue' }, { label: '13 or older', value: '13+', cls: 'green' }],
  });
  update((d) => { d.ageBand = r; if (r === 'u13') d.name = randomNickname(); });
  return r;
}
const isKid = () => load().ageBand === 'u13';

async function onboarding() {
  await askAge();
  let name = load().name;
  const kid = isKid();
  const res = await modal(`
    <h2 class="sr-only">Welcome to Tidepop</h2>
    <div class="logo" aria-hidden="true">Tide<span>pop</span></div>
    <p>Welcome to <b>Tidepop</b> – a cozy arcade by the sea. A new shared puzzle every day, match-3, block puzzles, chess, ludo and bluff, and more.</p>
    <p class="small muted">Free to play · plays offline</p>
    <div class="tip name-tip"><label for="nf-input"><b>${kid ? 'Your player name' : 'Choose your name'}</b></label>${nameFieldHtml(name)}${kid ? '<p class="small muted">Tap 🎲 for a new one.</p>' : ''}</div>
    ${api.inArtifact() || kid ? '' : '<p class="small center" id="ob-login-row" style="display:none">Played before? <a href="#" id="ob-login">Log in to your account</a></p>'}
    <p class="small muted center"><a href="privacy.html" target="_blank" rel="noopener">Privacy &amp; terms</a></p>
  `, {
    dismissable: false,
    buttons: [{ label: "Let's play!", value: 'go' }],
    onOpen: (sheet) => {
      const go = $$('.modal.open .btn', document).find((b) => /Let's play/.test(b.textContent));
      const check = wireNameField(sheet, (ok) => { if (go) go.disabled = !ok; });
      const input = $('#nf-input', sheet);
      if (kid) input.readOnly = true;
      input.addEventListener('change', () => { const v = check(); if (v) name = v; });
      input.addEventListener('input', () => { const v = check(); if (v) name = v; });
      $('#nf-roll', sheet).addEventListener('click', () => { name = cleanName(input.value); });
      input.onkeydown = (e) => { if (e.key === 'Enter' && check()) go?.click(); };
      const lr = $('#ob-login-row', sheet);
      if (lr) api.accountsAvailable().then((ok) => { if (ok) lr.style.display = ''; });
      $('#ob-login', sheet)?.addEventListener('click', (e) => { e.preventDefault(); closeModal('login'); });
    },
  });
  if (res === 'login') {
    const r = await openLogIn();
    if (!r?.session) return onboarding();
    update((d) => { d.onboarded = true; });
    claimDaily(true);
    showHub();
    return;
  }
  if (res === 'go') {
    update((d) => { d.name = name; d.onboarded = true; });
    api.track('onboard', new URLSearchParams(location.search).get('ref') ? 'ref' : 'direct');
    claimDaily(true);
    showHub(); // land on the Tidepop Arcade with every game to pick from
  }
}

// ------------------------------------------------------------------ daily reward
const MAX_FREEZES = 2;
/** Days between two local day keys. */
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

function dailyStatus() {
  const s = load();
  const today = localDay();
  const freezes = s.daily.freezes || 0;
  if (s.daily.lastClaim === today) return { canClaim: false, streak: s.daily.streak, freezes };
  if (!s.daily.lastClaim) return { canClaim: true, streak: 1, freezes };
  const gap = daysBetween(s.daily.lastClaim, today);
  const missed = gap - 1;
  // missed days are covered by streak freezes, if you have enough
  if (missed <= 0) return { canClaim: true, streak: s.daily.streak + 1, freezes };
  if (missed <= freezes) return { canClaim: true, streak: s.daily.streak + 1, freezes, usedFreezes: missed };
  return { canClaim: true, streak: 1, freezes, lostStreak: s.daily.streak, away: gap };
}

function claimDaily(silent) {
  const st = dailyStatus();
  if (!st.canClaim) return null;
  const reward = DAILY_REWARDS[(st.streak - 1) % 7];
  const welcome = st.away >= 3 ? 40 + Math.min(10, st.away) * 10 : 0; // welcome back after a break
  const cove = comfortBonus(load().pool);
  update((d) => {
    d.daily.lastClaim = localDay();
    d.daily.streak = st.streak;
    if (st.usedFreezes) d.daily.freezes = Math.max(0, (d.daily.freezes || 0) - st.usedFreezes);
    d.shells += (reward.shells || 0) + welcome + cove;
    for (const k of ['hammer', 'shuffle', 'moves']) d.boosters[k] += reward[k] || 0;
  });
  if (!silent) sfx.coin();
  return { ...reward, welcome, cove };
}

function rewardText(r) {
  const parts = [];
  if (r.shells) parts.push(`🐚 ${r.shells}`);
  for (const k of ['hammer', 'shuffle', 'moves']) if (r[k]) parts.push(`${BOOSTER_ICON[k]} ×${r[k]}`);
  return parts.join(' + ');
}

async function maybeDailyReward() {
  const st = dailyStatus();
  if (!st.canClaim) return;
  const day = (st.streak - 1) % 7;
  const cal = DAILY_REWARDS.map((r, i) => `<div class="day ${i < day ? 'claimed' : ''} ${i === day ? 'today' : ''}">Day ${i + 1}<span class="r">${i < day ? '✅' : r.shells && !r.hammer ? '🐚' : r.hammer && r.shells ? '🎁' : BOOSTER_ICON[Object.keys(r)[0]]}</span>${rewardText(r)}</div>`).join('');
  const note = st.usedFreezes
    ? `<div class="tip">🧊 You missed ${st.usedFreezes === 1 ? 'a day' : `${st.usedFreezes} days`} – ${st.usedFreezes === 1 ? 'a streak freeze' : 'streak freezes'} kept your streak safe!</div>`
    : st.away >= 3 ? `<div class="tip">🌊 <b>Welcome back!</b> The tide brought you a gift: <b>+${40 + Math.min(10, st.away) * 10} 🐚</b>. Your streak starts fresh – no worries.</div>` : '';
  const res = await modal(`
    <h2>Daily Treasure</h2>
    <p class="muted">Streak: <b>🔥 ${st.streak} day${st.streak > 1 ? 's' : ''}</b>${st.freezes ? ` · 🧊 ${st.freezes} freeze${st.freezes > 1 ? 's' : ''}` : ''}. Come back tomorrow for more!</p>
    ${note}
    <div class="calendar">${cal}</div>
    ${comfortBonus(load().pool) ? `<p class="small">🏝️ Your cozy cove adds <b>+${comfortBonus(load().pool)} 🐚</b> to every daily treasure.</p>` : ''}
    <p class="small muted">🧊 Open the daily mission chest to earn streak freezes (hold up to ${MAX_FREEZES}). They protect your streak if you miss a day.</p>`, { buttons: [{ label: 'Claim!', value: 'claim', cls: 'green' }] });
  if (res === 'claim') {
    const r = claimDaily();
    toast(`Got ${rewardText(r)}${r.welcome ? ` + 🐚 ${r.welcome} welcome gift` : ''}${r.cove ? ` + 🐚 ${r.cove} cozy cove bonus` : ''}`);
    announceAchievements();
    if (currentScreen() === 'home') goHome();
    if (currentScreen() === 'hub') showHub();
  }
}

/** New achievements slide in as a banner, one after another, with a fanfare and a spoken "Achievement unlocked!". */
const achQueue = [];
function announceAchievements() {
  const fresh = checkAchievements();
  if (!fresh.length) return;
  achQueue.push(...fresh);
  if (achQueue.length === fresh.length) showNextAchievement();
}
function showNextAchievement() {
  const a = achQueue[0];
  if (!a) return;
  const el = document.createElement('div');
  el.className = 'ach-banner';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="ach-icon">${a.icon}</span><span class="ach-text"><span class="ach-kicker">Achievement unlocked!</span><b>${esc(a.name)}</b><span class="ach-desc">${esc(a.desc)}</span></span><span class="ach-reward">+${a.reward} 🐚</span>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  sfx.star(2); setTimeout(() => sfx.coin(), 250);
  haptic(25);
  say(`Achievement unlocked! ${a.name}`, { big: true });
  const done = () => {
    el.classList.remove('in');
    setTimeout(() => { el.remove(); achQueue.shift(); showNextAchievement(); }, 350);
  };
  const t = setTimeout(done, 3200);
  el.onclick = () => { clearTimeout(t); done(); };
}

// ------------------------------------------------------------------ home
function goHome() {
  leaveGame();
  setBackground(['#4fc3f7', '#1e88e5']);
  const s = load();
  const next = Math.min(highestUnlocked(s), MAX_LEVEL);
  const dKey = dayKey();
  const dd = s.dailyDive[dKey];
  const dailyTag = dd?.best !== undefined ? `<span class="tag done">✓ ${fmt(dd.best)}</span>` : dd?.log ? '<span class="tag">Resume</span>' : '<span class="tag">New!</span>';
  const deepBest = s.deep[weekKey()];
  const bd = s.blocksDaily[dKey];
  const st = dailyStatus();
  const creatures = PALETTE.map((_, i) => `<img alt="" src="${iconURL(i, 76)}">`).join('');
  const el = showScreen('home', `
    <div class="topbar">
      <button class="icon-btn" id="h-arcade" aria-label="Back to the arcade">←</button>
      <span class="pill" title="Shells">🐚 ${fmt(s.shells)}</span>
      <span class="pill" title="Stars">⭐ ${totalStars(s)}</span>
      <span class="pill" title="Login streak">🔥 ${s.daily.streak}</span>
      <span class="spacer"></span>
      <button class="icon-btn ${st.canClaim ? 'badge-dot' : ''}" id="h-gift" aria-label="Daily treasure">🎁</button>
      <button class="icon-btn" id="h-settings" aria-label="Settings">⚙️</button>
    </div>
    <div class="scroll">
      <div class="home-hero">
        <div class="logo game-logo">Shell <span>Swap</span></div>
        <div class="creatures">${creatures}</div>
      </div>
      <button class="btn wide play-big" id="h-play">▶ Play Level ${next}</button>
      <div class="mode-grid">
        <button class="card" id="h-map"><span class="emoji">🗺️</span><b>Adventure</b><span class="sub">Endless levels · new worlds every 10</span></button>
        <button class="card" id="h-daily">${dailyTag}<span class="emoji">📅</span><b>Daily Dive</b><span class="sub">Same board for everyone today</span></button>
        <button class="card" id="h-deep">${deepBest ? `<span class="tag done">${fmt(deepBest)}</span>` : ''}<span class="emoji">🐋</span><b>Deep Dive</b><span class="sub">Endless weekly challenge</span></button>
        <button class="card" id="h-blocks">${bd !== undefined ? `<span class="tag done">${fmt(bd)}</span>` : ''}<span class="emoji">🧱</span><b>Reef Blocks</b><span class="sub">Block puzzle · best ${fmt(s.blocks.best)}</span></button>
        <button class="card" id="h-lb"><span class="emoji">🏆</span><b>Leaderboards</b><span class="sub">Verified, fair scores</span></button>
        <button class="card" id="h-ach"><span class="emoji">🎖️</span><b>Achievements</b><span class="sub">${Object.keys(s.achievements).length}/${ACHIEVEMENTS.length} unlocked</span></button>
        <button class="card" id="h-shop"><span class="emoji">🛍️</span><b>Shell Shop</b><span class="sub">Boosters for shells – never real money</span></button>
        <button class="card" id="h-help"><span class="emoji">❓</span><b>How to play</b><span class="sub">Specials, combos & tips</span></button>
      </div>
      <p class="center small muted" style="margin-top:16px">Playing as <b>${esc(s.name)}</b> · free to play</p>
    </div>`);
  const on = (id, fn) => { $(id, el).onclick = () => { sfx.tap(); fn(); }; };
  on('#h-play', () => startLevel(next));
  on('#h-arcade', showHub);
  on('#h-map', showMap);
  on('#h-daily', startDaily);
  on('#h-deep', startDeep);
  on('#h-blocks', blocksMenu);
  on('#h-lb', () => showLeaderboard());
  on('#h-ach', showAchievements);
  on('#h-shop', showShop);
  on('#h-help', howToPlay);
  on('#h-settings', showSettings);
  on('#h-gift', () => (dailyStatus().canClaim ? maybeDailyReward() : toast('Already claimed today – see you tomorrow! 🔥')));
}

// ------------------------------------------------------------------ map
function showMap(scrollTo) {
  leaveGame();
  const s = load();
  const unlocked = highestUnlocked(s);
  let html = '';
  // show every world up to the one after the player's current world
  const worldsShown = Math.min(Math.ceil(MAX_LEVEL / 10), Math.max(LEVEL_COUNT / 10, Math.floor((unlocked - 1) / 10) + 2));
  for (let w = 0; w < worldsShown; w++) {
    let stars = 0;
    for (let n = w * 10 + 1; n <= w * 10 + 10; n++) stars += s.levels[n]?.stars || 0;
    const info = worldOf(w * 10 + 1);
    html += `<div class="world-banner" style="background:linear-gradient(90deg,${info.bg[1]}cc,${info.bg[0]}66)"><b>${w + 1}. ${esc(info.name)}</b><span>⭐ ${stars}/30</span></div>`;
    for (let n = w * 10 + 1; n <= w * 10 + 10; n++) {
      const off = Math.round(Math.sin(n * 0.9) * 90);
      const lv = s.levels[n];
      const locked = n > unlocked;
      const cls = ['level-node', n % 10 === 0 ? 'boss' : '', locked ? 'locked' : '', n === unlocked ? 'current' : ''].join(' ');
      html += `<div class="level-row"><button class="${cls}" data-n="${n}" style="transform:translateX(${off}px)" ${locked ? 'aria-disabled="true"' : ''} aria-label="Level ${n}${locked ? ' locked' : ''}">
        ${locked ? '🔒' : n}${lv?.stars ? `<span class="stars">${starsHtml(lv.stars)}</span>` : ''}</button></div>`;
    }
  }
  const el = showScreen('map', `
    <div class="topbar">
      <button class="icon-btn" id="m-back" aria-label="Back">←</button>
      <h2 class="grow">Adventure</h2>
      <span class="pill">⭐ ${totalStars(s)}</span>
    </div>
    <div class="scroll"><div class="map">${html}<p class="center muted small">🌊 The reef goes on forever – a new world opens every 10 levels!</p></div></div>`);
  $('#m-back', el).onclick = () => { sfx.tap(); goHome(); };
  for (const b of $$('.level-node', el)) {
    b.onclick = () => {
      const n = Number(b.dataset.n);
      if (n > unlocked) { toast('Win the previous level to unlock this one'); sfx.bad(); return; }
      sfx.tap();
      startLevel(n);
    };
  }
  const target = $(`.level-node[data-n="${scrollTo || unlocked}"]`, el);
  target?.scrollIntoView({ block: 'center' });
}

// ------------------------------------------------------------------ goals
function goalHtml(o, big) {
  const val = (cur, tgt) => (big ? fmt(tgt) : `${fmt(Math.max(0, tgt - cur))}`);
  switch (o.type) {
    case 'collect': return `<div class="goal ${o.done ? 'done' : ''}"><img alt="${PALETTE[o.color].name}" src="${iconURL(o.color, 64)}">${o.done ? '✓' : val(o.current || 0, o.count)}</div>`;
    case 'jelly': return `<div class="goal ${o.done ? 'done' : ''}"><span class="gi" aria-label="Algae">🌿</span>${o.done ? '✓' : big ? 'Clean all' : o.left}</div>`;
    case 'crate': return `<div class="goal ${o.done ? 'done' : ''}"><span class="gi" aria-label="Crates">📦</span>${o.done ? '✓' : big ? 'Break all' : o.left}</div>`;
    case 'kelp': return `<div class="goal ${o.done ? 'done' : ''}"><span class="gi" aria-label="Kelp">🪢</span>${o.done ? '✓' : big ? 'Free all' : o.left}</div>`;
    case 'ink': return `<div class="goal ${o.done ? 'done' : ''}"><span class="gi" aria-label="Ink">🦑</span>${o.done ? '✓' : big ? 'Clear all' : o.left}</div>`;
    case 'score': return `<div class="goal ${o.done ? 'done' : ''}"><span class="gi" aria-label="Score">🎯</span>${fmt(o.target)}</div>`;
    default: return '';
  }
}

function levelTips(n) {
  const tips = {
    1: 'Swipe (or tap two) neighbouring creatures to swap them. Line up <b>3 or more</b> of the same kind!',
    2: 'Match <b>4 in a line</b> to make a <b>Wave</b> 🌊 that clears a whole row or column.',
    3: 'Match in an <b>L or T</b> shape to make a <b>Bubble Bomb</b> 🫧. Match <b>5 in a line</b> for a <b>Pearl</b> 🦪!',
    4: 'New goal: <b>collect</b> the creatures shown by matching them.',
    5: 'Match <b>4 in a 2×2 square</b> to make a <b>Wish Star</b> 🌟 – it swims straight to something you need (algae, a crate or a goal creature) and clears it.',
    6: 'New goal: <b>clean the algae</b> 🌿 by making matches on top of it.',
    9: 'Tip: swap two special pieces together for a giant combo!',
    11: 'New goal: <b>break the barnacle crates</b> 📦 by matching next to them or blasting them.',
    16: 'Some crates are tough: they show how many hits they need.',
    18: 'New goal: <b>free the shells caught in kelp</b> 🪢. A kelp-wrapped shell can\'t be moved – make a match with it (or blast it with a special) to cut it free.',
    24: 'New goal: <b>clear the squid ink</b> 🦑. Match next to it or blast it. Careful – <b>every move that doesn\'t clear any ink, it spreads</b> onto a neighbouring shell!',
  };
  return tips[n] ? `<div class="tip">💡 ${tips[n]}</div>` : '';
}

// ------------------------------------------------------------------ match modes
async function startLevel(n) {
  leaveGame();
  const cfg = getLevel(n, randSeed());
  const world = worldOf(n);
  setBackground(world.bg);
  const best = load().levels[n];
  const goals = new Game({ ...cfg }).objectiveProgress();
  const res = await modal(`
    <h2>${world.boss ? '👑 ' : ''}Level ${n}${difficultyOf(n) === 'super' ? ' <span class="diff super">Super hard</span>' : difficultyOf(n) === 'hard' ? ' <span class="diff hard">Hard</span>' : ''}</h2>
    ${(load().winStreak || 0) >= 2 ? `<p class="small">🔥 ${load().winStreak}-level win streak – keep it going for free boosters!</p>` : ''}
    <p class="muted small">${esc(world.name)}${n % 10 === 1 && n > 1 && !best ? ' · <b>new world!</b>' : ''}${best?.stars ? ` · best ${starsHtml(best.stars)}` : ''}</p>
    <div class="goal-list">${goals.map((g) => goalHtml(g, true)).join('')}</div>
    <p><b>${cfg.moves}</b> moves</p>
    ${levelTips(n)}
    ${cfg.tideEvery ? `<div class="tip">🌊 <b>Tide level!</b> Every ${cfg.tideEvery} moves a wave sweeps the bottom row – it clears what's there and fires any specials. Set them up low!</div>` : ''}
    ${n >= PRE_BOOSTER_FROM ? preBoosterPicker() : ''}`, {
    buttons: [{ label: '▶ Play', value: 'play', cls: 'green' }, { label: 'Back', value: 'back', cls: 'ghost' }], row: true,
    onOpen: (sheet) => wirePreBoosters(sheet),
  });
  if (res !== 'play') { if (currentScreen() !== 'map') showMap(n); return; }
  // pay for the picked boosters: ones you own first, then shells
  const pre = n >= PRE_BOOSTER_FROM ? pickedPre.filter((k) => { const it = SHOP.find((x) => x.id === k); return load().boosters[k] > 0 || load().shells >= it.price; }) : [];
  if (pre.length) update((d) => { for (const k of pre) { if (d.boosters[k] > 0) d.boosters[k]--; else d.shells -= SHOP.find((x) => x.id === k).price; } });
  lastPre = pre;
  playMatch({ kind: 'level', n, cfg, pre });
}

// ------------------------------------------------------------------ pre-game boosters
let pickedPre = [];
function preBoosterPicker() {
  const s = load();
  // keep last time's picks for a retry, but only ones you still own (never spend shells without a tap)
  pickedPre = lastPre.filter((k) => s.boosters[k] > 0);
  return `<div class="pre-boosters"><div class="small muted">Start with a booster</div><div class="pre-row">${PRE_BOOSTERS.map((it) => {
    const have = s.boosters[it.id] || 0;
    const on = pickedPre.includes(it.id);
    return `<button class="pre ${on ? 'on' : ''}" data-pre="${it.id}" aria-pressed="${on}" aria-label="${esc(it.name)}: ${esc(it.desc)}">
      <span class="pi">${it.icon}</span><span class="pn">${esc(it.name)}</span><span class="pc">${have > 0 ? `×${have}` : `🐚 ${it.price}`}</span></button>`;
  }).join('')}</div><div class="small muted" id="pre-note">${pickedPre.length ? 'Picked boosters go on the board when you press Play.' : 'Tap one to add it.'}</div></div>`;
}
function wirePreBoosters(sheet) {
  for (const b of $$('[data-pre]', sheet)) {
    b.onclick = () => {
      const k = b.dataset.pre;
      const it = SHOP.find((x) => x.id === k);
      const s = load();
      if (!pickedPre.includes(k)) {
        const cost = pickedPre.filter((x) => s.boosters[x] <= 0).reduce((a, x) => a + SHOP.find((y) => y.id === x).price, 0);
        if (s.boosters[k] <= 0 && s.shells < cost + it.price) { toast('Not enough shells – win levels to earn more!'); sfx.bad?.(); return; }
        pickedPre.push(k);
      } else pickedPre = pickedPre.filter((x) => x !== k);
      sfx.tap();
      const on = pickedPre.includes(k);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      const spend = pickedPre.filter((x) => s.boosters[x] <= 0).reduce((a, x) => a + SHOP.find((y) => y.id === x).price, 0);
      $('#pre-note', sheet).textContent = !pickedPre.length ? 'Tap one to add it.' : spend ? `Costs 🐚 ${spend} when you press Play.` : 'Picked boosters go on the board when you press Play.';
    };
  }
}

async function startDaily() {
  const key = dayKey();
  const s = load();
  const entry = s.dailyDive[key];
  const cfg = dailyConfig(key);
  if (entry?.best !== undefined) {
    const r = await modal(`<h2>Daily Dive</h2><p>You scored <b class="big-score">${fmt(entry.best)}</b> today.</p>
      <p class="muted small">Your first finished dive is the one that counts. You can keep practising – practice scores aren't ranked.</p>`,
    { buttons: [{ label: '🏆 Leaderboard', value: 'lb', cls: 'blue' }, { label: 'Practice', value: 'practice', cls: 'ghost' }, { label: 'Close', value: null, cls: 'ghost' }] });
    if (r === 'lb') showLeaderboard('daily');
    else if (r === 'practice') playMatch({ kind: 'daily', key, cfg, practice: true });
    return;
  }
  if (entry?.log) return playMatch({ kind: 'daily', key, cfg, resumeLog: entry.log });
  const r = await modal(`<h2>📅 Daily Dive</h2><p>Everyone on Earth gets <b>the same board</b> today.</p>
    <p><b>25 moves</b> – score as much as you can. Algae 🌿 gives bonus points.</p>
    <div class="tip">Your <b>first finished dive</b> goes on the leaderboard – make it count! If you leave, you'll resume where you were. New board at 00:00 UTC.</div>`,
  { buttons: [{ label: '▶ Dive in', value: 'go', cls: 'green' }, { label: 'Later', value: null, cls: 'ghost' }], row: true });
  if (r === 'go') playMatch({ kind: 'daily', key, cfg });
}

async function startDeep() {
  const key = weekKey();
  const r = await modal(`<h2>🐋 Deep Dive</h2><p>This week's endless board. Start with <b>20 moves</b>.</p>
    <div class="tip">Every special piece you make gives <b>+1 move</b> (Pearls give +2), and big cascades give bonus moves too. How deep can you go?</div>
    <p class="muted small">Best score this week counts · new board every Monday (UTC) · ${load().deep[key] ? `your best: <b>${fmt(load().deep[key])}</b>` : 'no score yet'}</p>`,
  { buttons: [{ label: '▶ Dive', value: 'go', cls: 'green' }, { label: '🏆', value: 'lb', cls: 'blue' }], row: true });
  if (r === 'go') playMatch({ kind: 'deep', key, cfg: deepConfig(key) });
  else if (r === 'lb') showLeaderboard('deep');
}

function playMatch(run) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  let game;
  if (run.resumeLog) {
    const r = replay(run.cfg, run.resumeLog, { maxBoosters: 0 });
    game = r.ok ? r.game : new Game(run.cfg);
    if (r.ok) toast('Resumed your dive');
  } else game = new Game(run.cfg);
  run.game = game;
  // Daily Dive: race today's #1 run, move by move
  if (run.kind === 'daily' && !run.practice) api.ghost('daily', run.key).then((gh) => {
    if (!gh || gh.me || currentRun !== run || !Array.isArray(gh.log)) return;
    const scores = [0];
    for (let k = 1; k <= gh.log.length && k < 80; k++) {
      const r = replay(run.cfg, gh.log.slice(0, k), { maxBoosters: 0 });
      if (!r.ok) break;
      scores[r.game.movesMade] = r.game.score;
    }
    for (let i = 1; i < scores.length; i++) if (scores[i] === undefined) scores[i] = scores[i - 1];
    run.ghost = { name: gh.name, score: gh.score, scores };
  }).catch(() => {});
  const isLevel = run.kind === 'level';
  const title = isLevel ? `Level ${run.n}` : run.kind === 'daily' ? `Daily Dive ${run.practice ? '(practice)' : ''}` : 'Deep Dive';
  if (!isLevel) setBackground(run.kind === 'daily' ? ['#ffb07c', '#d1495b'] : ['#3d5afe', '#0d1638']);
  const s = load();
  const el = showScreen('match', `
    <div class="hud">
      <button class="icon-btn" id="g-pause" aria-label="Pause">⏸</button>
      <div class="box goals" id="g-goals"></div>
      <div class="box moves" id="g-moves-box"><span class="n" id="g-moves">0</span><span class="lbl">moves</span></div>
      ${run.cfg.tideEvery ? '<div class="box moves" id="g-tide-box"><span class="n" id="g-tide">0</span><span class="lbl">🌊 tide</span></div>' : ''}
      ${run.kind === 'daily' && !run.practice ? '<div class="box" id="g-ghost-box" hidden><span class="lbl" id="g-ghost-name">👻</span><b id="g-ghost">–</b></div>' : ''}
    </div>
    <div class="scorebar">
      <div class="score" id="g-score">0</div>
      ${isLevel ? '<div class="meter" id="g-meter"><div class="fill"></div></div>' : `<div class="grow mode-label">${esc(title)}</div>`}
    </div>
    <div class="board-wrap"><canvas id="g-canvas" aria-label="Game board. Use arrow keys and Enter to play."></canvas>${run.n === 1 && !s.levels[1] ? '<div class="coach" id="g-coach">👆 Swipe a creature to swap it with a neighbour – make a line of 3!</div>' : ''}</div>
    ${isLevel ? `<div class="boosters">
      <button class="booster" data-b="hammer" aria-label="Hammer booster">🔨<span class="cnt"></span></button>
      <button class="booster" data-b="shuffle" aria-label="Shuffle booster">🔀<span class="cnt"></span></button>
      <button class="booster" data-b="moves" aria-label="Plus five moves booster">➕<span class="cnt"></span></button>
      <button class="booster" data-b="hint" aria-label="Show a hint">💡</button>
    </div>` : '<div class="boosters"><button class="booster" data-b="hint" aria-label="Show a hint">💡</button></div>'}`);

  const refreshHud = (score = game.score) => {
    $('#g-score', el).textContent = fmt(score);
    $('#g-moves', el).textContent = game.movesLeft;
    if (run.cfg.tideEvery) { $('#g-tide', el).textContent = game.tideIn; $('#g-tide-box', el).classList.toggle('low', game.tideIn === 1); }
    if (run.ghost) {
      const gs = run.ghost.scores[Math.min(game.movesMade, run.ghost.scores.length - 1)];
      $('#g-ghost-box', el).hidden = false;
      $('#g-ghost-name', el).textContent = `👻 #1 ${run.ghost.name}`;
      $('#g-ghost', el).textContent = `${fmt(gs)}${score >= gs ? ' ✓' : ''}`;
    }
    $('#g-moves-box', el).classList.toggle('low', game.movesLeft <= 3 && game.state === 'playing');
    const prog = game.objectiveProgress();
    $('#g-goals', el).innerHTML = prog.length ? prog.map((g) => goalHtml(g)).join('') : `<span class="lbl">${esc(title)}</span>`;
    if (isLevel) {
      const t = run.cfg.stars;
      const max = t[2] * 1.1;
      $('#g-meter .fill', el).style.width = `${Math.min(100, (score / max) * 100)}%`;
      const meter = $('#g-meter', el);
      if (!meter.dataset.marks) {
        meter.dataset.marks = '1';
        for (let i = 0; i < 3; i++) meter.insertAdjacentHTML('beforeend', `<span class="mark" style="left:${(t[i] / max) * 100}%">★</span>`);
      }
      $$('.mark', meter).forEach((m, i) => m.classList.toggle('star-on', score >= t[i]));
    }
    for (const b of $$('.booster[data-b]', el)) {
      const k = b.dataset.b;
      if (k === 'hint') continue;
      const n = load().boosters[k];
      $('.cnt', b).textContent = n > 0 ? n : '🐚';
    }
  };

  view = new MatchView($('#g-canvas', el), game, {
    reducedMotion: s.settings.reducedMotion,
    onUpdate: (score) => {
      refreshHud(score);
      if (run.kind === 'level' && game.state === 'won' && !run.win) saveLevelWin(run);
    },
    onInvalid: () => {},
    onSettled: () => {
      $('#g-coach', el)?.remove();
      if (run.kind === 'daily' && !run.practice) update((d) => { d.dailyDive[run.key] = { log: game.log }; });
      if (game.state !== 'playing') setTimeout(() => endMatch(run), 350);
    },
    onCellTap: (cell) => {
      if (view.mode === 'hammer') {
        const r = game.hammer(cell[0], cell[1]);
        setBoosterMode(null);
        if (r.ok) {
          useBooster('hammer');
          view.play(r.steps);
        }
      }
    },
  });
  refreshHud();
  if (run.n === 1 && !s.levels[1]) setTimeout(() => view?.showHint(true), 800);
  if (run.pre?.length) {
    const steps = run.pre.flatMap((k) => game.preBooster(k).steps);
    if (steps.length) setTimeout(() => { if (view && run.game === game) view.play(steps); }, 450);
  }

  const setBoosterMode = (mode) => {
    view.mode = mode || 'swap';
    for (const b of $$('.booster', el)) b.classList.toggle('active', b.dataset.b === mode);
    if (mode === 'hammer') toast('Tap a piece or crate to smash it');
  };
  const useBooster = (k) => {
    update((d) => {
      if (d.boosters[k] > 0) d.boosters[k]--;
      else d.shells -= SHOP.find((x) => x.id === k).price;
    });
    refreshHud();
  };
  const canAfford = (k) => load().boosters[k] > 0 || load().shells >= SHOP.find((x) => x.id === k).price;

  $('#g-pause', el).onclick = () => { sfx.tap(); pauseMenu(); };
  for (const b of $$('.booster', el)) {
    b.onclick = async () => {
      if (view.busy || game.state !== 'playing') return;
      const k = b.dataset.b;
      sfx.tap();
      if (k === 'hint') { view.showHint(true); return; }
      if (view.mode === k) { setBoosterMode(null); return; }
      if (!canAfford(k)) { toast(`Not enough shells – earn more by winning levels!`); return; }
      if (load().boosters[k] <= 0) {
        const price = SHOP.find((x) => x.id === k).price;
        const ok = await modal(`<h2>${BOOSTER_ICON[k]} Use for ${price} 🐚?</h2><p class="muted">You're out of this booster. Spend shells you've earned?</p>`,
          { buttons: [{ label: `Yes (🐚 ${price})`, value: true }, { label: 'No', value: false, cls: 'ghost' }], row: true });
        if (!ok) return;
      }
      if (k === 'hammer') setBoosterMode('hammer');
      else if (k === 'shuffle') { useBooster('shuffle'); view.play(game.shuffleBooster().steps); }
      else if (k === 'moves') { useBooster('moves'); game.addMoves(5); refreshHud(); toast('+5 moves!'); sfx.coin(); }
    };
  }
  currentRun = run;
}

let currentRun = null;

async function pauseMenu() {
  if (!view) return;
  if (currentRun?.kind === 'versus') return versusPause(currentRun);
  const s = load();
  const run = currentRun;
  const r = await modal(`<h2>Paused</h2>
    <div class="setting"><span>🔊 Sound effects</span><button class="switch" role="switch" data-k="sfx" aria-checked="${s.settings.sfx}"></button></div>
    <div class="setting"><span>🎵 Music</span><button class="switch" role="switch" data-k="music" aria-checked="${s.settings.music}"></button></div>`, {
    buttons: [
      { label: '▶ Resume', value: 'resume', cls: 'green' },
      ...(run?.kind === 'level' || run?.kind === 'deep' || run?.practice || run?.kind === 'blocks' || run?.kind === 'arcade' || run?.kind === 'bluffParty' ? [{ label: run?.kind === 'bluffParty' ? '🔀 New deal' : '↻ Restart', value: 'restart', cls: 'blue' }] : []),
      ...(run?.kind === 'arcade' && (run.id === 'ludo' || run.id === 'bluff') ? [{ label: '🏳️ Leave table (save score)', value: 'leave', cls: 'blue' }] : []),
      ...(run?.kind === 'bluffOnline' ? [{ label: '🚪 Leave the table (a bot takes your seat)', value: 'leave', cls: 'blue' }] : []),
      { label: '❓ How to play', value: 'help', cls: 'ghost' },
      { label: run?.kind === 'daily' && !run.practice ? '🏠 Home (progress saved)' : '🏠 Quit to home', value: 'quit', cls: 'ghost' },
    ],
    onOpen: (sheet) => wireSwitches(sheet),
  });
  if (r === 'restart') {
    if (run.kind === 'level') startLevel(run.n);
    else if (run.kind === 'deep') playMatch({ kind: 'deep', key: run.key, cfg: deepConfig(run.key) });
    else if (run.kind === 'daily') playMatch({ kind: 'daily', key: run.key, cfg: run.cfg, practice: true });
    else if (run.kind === 'blocks') { update((d) => { d.blocksRun = null; }); playBlocks({ daily: run.daily }); }
    else if (run.kind === 'arcade') playArcade(run.id, { daily: run.daily });
    else if (run.kind === 'bluffParty') bluffParty(run.conf);
  } else if (r === 'leave') view?.hooks.onQuit?.();
  else if (r === 'help') { if (run?.kind === 'arcade' || run?.kind === 'bluffParty' || run?.kind === 'bluffOnline') await arcadeHow(run.id); else await howToPlay(); pauseMenu(); }
  else if (r === 'quit') {
    if (run?.kind === 'level') showMap(run.n);
    else if (run?.kind === 'blocks' || run?.kind === 'arcade') showHub();
    else if (run?.kind === 'bluffParty') arcadeMenu('bluff');
    else if (run?.kind === 'bluffOnline') arcadeMenu('bluff'); // the seat stays yours: come back from Bluff → Play online
    else goHome();
  }
}

function recordMatchStats(game) {
  update((d) => {
    d.stats.gamesPlayed++;
    d.stats.specials += game.stats.specialsMade;
    d.stats.rainbows += game.stats.rainbowsMade;
    d.stats.bestCascade = Math.max(d.stats.bestCascade, game.stats.maxCascade);
    d.stats.specialCombos = (d.stats.specialCombos || 0) + (game.stats.combos || 0);
    d.stats.shellsCleared = (d.stats.shellsCleared || 0) + (game.stats.cleared || 0);
    d.stats.kelpCut = (d.stats.kelpCut || 0) + (game.stats.kelpCut || 0);
    d.stats.inkCleared = (d.stats.inkCleared || 0) + (game.stats.inkCleared || 0);
    d.stats.preBoostersUsed = (d.stats.preBoostersUsed || 0) + (game.preBoosters?.length || 0);
    if (game.state === 'won' && (game.stats.finaleMoves || 0) >= 10) d.stats.bigFinishes = (d.stats.bigFinishes || 0) + 1;
  });
}

async function endMatch(run) {
  const game = run.game;
  if (run.ended) return;
  if (run.kind === 'level') return endLevel(run);
  run.ended = true;
  recordMatchStats(game);
  noteGameEnd('tidepop', run.kind === 'deep' && game.score > (load().deep[run.key] || 0), 'level');
  const score = game.score;
  let rankLine = '<p class="muted small" id="r-rank">Checking leaderboard…</p>';
  let ranked = false;
  let isBest = false;
  if (run.kind === 'daily') {
    if (!run.practice) {
      ranked = true;
      update((d) => { d.dailyDive[run.key] = { best: score, ranked: true }; });
    } else rankLine = '<p class="muted small">Practice run – not ranked.</p>';
  } else {
    const prev = load().deep[run.key] || 0;
    isBest = score > prev;
    if (isBest) update((d) => { d.deep[run.key] = score; });
    ranked = true;
  }
  const shells = Math.min(40, 5 + Math.floor(score / 2500));
  update((d) => { d.shells += shells; });
  sfx.win();
  announceAchievements();
  const share = run.kind === 'daily' && !run.practice;
  const p = modal(`<h2>${run.kind === 'daily' ? '📅 Daily Dive' : '🐋 Deep Dive'} complete!</h2>
    <div class="big-score">${fmt(score)}</div>
    ${isBest ? '<p>🎉 New weekly best!</p>' : ''}
    ${run.kind === 'deep' ? `<p class="muted small">${game.movesMade} moves played · ${game.stats.bonusMovesEarned} bonus moves earned</p>` : ''}
    ${run.ghost ? `<p>${score > run.ghost.score ? `👻 You beat today's #1 run by <b>${esc(run.ghost.name)}</b>!` : `👻 Today's #1, <b>${esc(run.ghost.name)}</b>, scored ${fmt(run.ghost.score)}.`}</p>` : ''}
    <div class="reward">+${shells} 🐚</div>
    ${rankLine}`, {
    buttons: [
      ...(share ? [{ label: '📤 Share', value: 'share', cls: 'blue' }] : []),
      { label: '🏆 Leaderboard', value: 'lb', cls: share ? 'ghost' : 'blue' },
      ...(run.kind === 'deep' ? [{ label: '↻ Dive again', value: 'again', cls: 'green' }] : []),
      { label: '🏠 Home', value: 'home', cls: 'ghost' },
    ],
    dismissable: false,
  });
  let rank = null;
  if (ranked) {
    submitRun({ board: run.kind === 'daily' ? 'daily' : 'deep', key: run.key, log: game.log, score })
      .then((res) => {
        rank = res?.rank;
        const el = $('#r-rank');
        if (!el) return;
        if (res?.queued) el.textContent = "You're offline – your score will be submitted when you reconnect.";
        else if (res?.skipped) el.textContent = 'Leaderboard is turned off in settings.';
        else if (res?.rank) el.innerHTML = `World rank: <b>#${res.rank}</b>${run.kind === 'deep' && res.best ? ` · weekly best ${fmt(res.best)}` : ''}`;
        else el.textContent = res?.error || '';
      });
  }
  const r = await p;
  if (r === 'share') {
    await shareText(`🐚 Tidepop Daily Dive ${run.key}\nScore: ${fmt(score)}${rank ? ` · Rank #${rank}` : ''}\nCan you beat me? ${location.origin}${location.pathname}?ref=score`);
    goHome();
  } else if (r === 'lb') showLeaderboard(run.kind === 'daily' ? 'daily' : 'deep');
  else if (r === 'again') playMatch({ kind: 'deep', key: run.key, cfg: deepConfig(run.key) });
  else goHome();
}

async function submitRun(entry) {
  try {
    return await api.submit({ ...entry, v: ENGINE_VERSION });
  } catch (e) {
    const error = e.status === 409 ? 'A game update is available – reload to submit scores.' : `Couldn't submit: ${e.message}`;
    // a silent failure on a level win would lose the star sync – say so once
    if (entry.board === 'stars' && !submitRun.warned) { submitRun.warned = true; toast(`⚠️ ${error}`); }
    return { error };
  }
}

/** Records a won level once – called as soon as the win happens, before the celebration. */
function saveLevelWin(run) {
  if (run.win) return run.win;
  const game = run.game, n = run.n;
  recordMatchStats(game);
  noteGameEnd('tidepop', game.score > (load().levels[n]?.best || 0), 'level');
  const stars = game.stars();
  const prev = load().levels[n];
  const prevStars = prev?.stars || 0;
  const shells = prevStars === 0 ? 10 + stars * 5 : Math.max(0, stars - prevStars) * 5;
  let gift = null;
  if (prevStars === 0 && n % 5 === 0) gift = n >= PRE_BOOSTER_FROM ? ['hammer', 'line', 'shuffle', 'bomb', 'moves', 'pearl'][(n / 5) % 6] : ['hammer', 'shuffle', 'moves'][(n / 5) % 3];
  const streak = (load().winStreak || 0) + 1;
  const streakGift = streak === 3 ? { hammer: 1 } : streak === 5 ? { hammer: 1, moves: 1 } : streak % 10 === 0 ? { hammer: 1, shuffle: 1, moves: 1 } : null;
  update((d) => {
    d.winStreak = streak;
    d.stats.bestWinStreak = Math.max(d.stats.bestWinStreak || 0, streak);
    if (streakGift) for (const [k, v] of Object.entries(streakGift)) d.boosters[k] += v;
    d.levels[n] = { stars: Math.max(prevStars, stars), best: Math.max(prev?.best || 0, game.score) };
    d.shells += shells;
    if (prevStars === 0) d.stats.levelsWon++;
    if (gift) d.boosters[gift]++;
  });
  submitRun({ board: 'stars', level: n, seed: run.cfg.seed, log: game.log }).then((r) => { if (r?.error && !submitRun.warned) { submitRun.warned = true; toast(`⚠️ ${r.error}`); } });
  run.win = { stars, prev, shells, gift, streak, streakGift };
  return run.win;
}

async function endLevel(run) {
  const game = run.game;
  const n = run.n;
  if (game.state === 'lost') {
    sfx.lose();
    const prog = game.objectiveProgress().filter((o) => !o.done);
    const s = load();
    const haveMoves = s.boosters.moves > 0;
    const affordable = haveMoves || s.shells >= 50;
    say('Out of moves!', { big: true, pitch: 1.05 });
    const r = await modal(`<h2>Out of moves!</h2>
      <p class="muted">${prog.every((g) => (g.current || 0) >= (g.target || 1) * 0.8) ? 'So close! Still needed:' : 'Still needed:'}</p>
      <div class="goal-list">${prog.map((g) => goalHtml(g)).join('')}</div>`, {
      dismissable: false,
      buttons: [
        ...(affordable ? [{ label: haveMoves ? `➕ 5 moves (have ${s.boosters.moves})` : '➕ 5 moves for 🐚 50', value: 'more', cls: 'green' }] : []),
        { label: '↻ Try again', value: 'retry', cls: 'blue' },
        { label: '🗺️ Map', value: 'map', cls: 'ghost' },
      ],
    });
    if (r === 'more') {
      update((d) => { if (d.boosters.moves > 0) d.boosters.moves--; else d.shells -= 50; });
      game.addMoves(5);
      view.hooks.onUpdate(game.score);
      return;
    }
    run.ended = true;
    recordMatchStats(game);
    update((d) => { d.winStreak = 0; });
    if (r === 'retry') startLevel(n);
    else showMap(n);
    return;
  }
  run.ended = true;
  const { stars, prev, shells, gift, streak, streakGift } = run.win || saveLevelWin(run);
  sfx.win();
  haptic(50);
  announceAchievements();
  const next = Math.min(n + 1, MAX_LEVEL);
  const worldEnd = n % 10 === 0;
  say(stars === 3 ? (worldEnd ? 'World complete! Three stars!' : 'Three stars! Shell-ebration!') : worldEnd ? 'World complete!' : 'Level complete!', { big: true });
  const p = modal(`<h2>${worldEnd ? '👑 World complete!' : 'Level complete!'}</h2>
    <div class="big-stars" role="img" aria-label="${stars} of 3 stars">${[0, 1, 2].map((i) => `<span class="${i < stars ? 'star-on' : 'star-off'}" aria-hidden="true">★</span>`).join('')}</div>
    <div class="big-score">${fmt(game.score)}</div>
    ${prev?.best && game.score > prev.best ? '<p>🎉 New best!</p>' : ''}
    ${shells ? `<div class="reward">+${shells} 🐚</div>` : ''}${gift ? `<div class="reward">🎁 ${BOOSTER_ICON[gift]} +1</div>` : ''}
    ${streak >= 2 ? `<p class="small">🔥 Win streak: <b>${streak}</b>${streakGift ? ` – free ${Object.keys(streakGift).map((k) => BOOSTER_ICON[k]).join(' ')}!` : streak < 3 ? ' – win 3 in a row for a free 🔨' : streak < 5 ? ' – 5 in a row for more boosters' : ''}</p>` : ''}
    ${worldEnd ? `<p>Next stop: <b>${esc(worldOf(next).name)}</b></p>` : ''}`, {
    dismissable: false,
    buttons: [
      ...(n < MAX_LEVEL ? [{ label: `▶ Level ${next}`, value: 'next', cls: 'green' }] : []),
      { label: '↻ Replay', value: 'retry', cls: 'blue' },
      { label: '🗺️ Map', value: 'map', cls: 'ghost' },
    ],
    row: false,
  });
  // star reveal animation
  $$('.big-stars span').forEach((sp, i) => setTimeout(() => { sp.classList.add('show'); if (i < stars) sfx.star(i); }, 250 + i * 280));
  const r = await p;
  if (r === 'next') startLevel(next);
  else if (r === 'retry') startLevel(n);
  else showMap(next);
}

// ------------------------------------------------------------------ arcade hub
const VIEWS = {
  miner: () => import('./arcade/miner-view.js'),
  puffer: () => import('./arcade/puffer-view.js'),
  serpent: () => import('./arcade/serpent-view.js'),
  merge: () => import('./arcade/merge-view.js'),
  stack: () => import('./arcade/stack-view.js'),
  sort: () => import('./arcade/sort-view.js'),
  breaker: () => import('./arcade/breaker-view.js'),
  catch: () => import('./arcade/catch-view.js'),
  chess: () => import('./arcade/chess-view.js'),
  ludo: () => import('./arcade/ludo-view.js'),
  bluff: () => import('./arcade/bluff-view.js'),
  tide: () => import('./arcade/tide-view.js'),
  cube: () => import('./arcade/cube-view.js'),
};

function arcadeStats(id) {
  const a = load().arcade || {};
  return { best: 0, games: 0, daily: {}, ...(a[id] || {}) };
}

function hubGames() {
  const s = load();
  return [
    { id: 'tidepop', title: 'Shell Swap', icon: '🐚', tagline: 'Match-3 adventure · endless levels', best: `⭐ ${totalStars(s)}`, played: s.dailyDive[dayKey()]?.best !== undefined, everPlayed: (s.stats.gamesPlayed || 0) > 0 || Object.keys(s.levels || {}).length > 0, dailyBoard: 'daily', open: goHome },
    { id: 'reef', title: 'Reef Blocks', icon: '🧱', tagline: 'Drag blocks, clear lines, chain combos', best: fmt(s.blocks.best), played: s.blocksDaily[dayKey()] !== undefined, everPlayed: (s.blocks.games || 0) > 0, dailyBoard: 'blocksDaily', open: blocksMenu },
    ...ARCADE.filter((g) => !g.special).map((g) => {
      const st = arcadeStats(g.id);
      const t = tierOf(g, st.best).tier;
      return { id: g.id, title: g.title, icon: g.icon, tagline: g.tagline, best: `${fmt(st.best)}${t ? ` · ${t.icon}` : ''}`, played: st.daily[dayKey()] !== undefined, everPlayed: (st.games || 0) > 0, dailyBoard: g.id + 'Daily', open: () => arcadeMenu(g.id) };
    }),
  ];
}

/** Shell Swap first, then the games you play most (or a good starter set), at most 6 + the hot game. */
function featuredGames(games, hot) {
  const s = load();
  const starters = ['tidepop', 'reef', 'chess', 'ludo', 'bluff', 'miner'];
  const score = (g) => (s.played?.[g.id] || 0) * 10 + (starters.includes(g.id) ? 6 - starters.indexOf(g.id) : 0);
  const pick = [games.find((g) => g.id === 'tidepop'), ...games.filter((g) => g.id !== 'tidepop').sort((a, b) => score(b) - score(a))].filter(Boolean).slice(0, 6);
  if (hot && !pick.includes(hot)) pick[pick.length - 1] = hot;
  return pick;
}

function hotGameId() {
  const ids = hubGames().map((g) => g.id);
  return ids[hashString('hot-' + dayKey()) % ids.length];
}

function missionState() {
  const s = load();
  const day = dayKey();
  return s.missions?.day === day ? s.missions : { day, best: 0, hot: 0, claimed: false };
}

function missions() {
  const m = missionState();
  const games = hubGames();
  const hot = games.find((g) => g.id === hotGameId());
  const dailies = games.filter((g) => g.played).length + (load().tide?.days?.[dayKey()] ? 1 : 0);
  const ctx = { hot, dailies };
  return {
    claimed: m.claimed,
    list: live.pickMissions(dayKey()).map((t) => ({ text: t.text(ctx), cur: Math.min(t.goal, t.cur(m, ctx)), goal: t.goal })),
  };
}

function weekly() {
  const w = live.weekState(load(), weekKey());
  return { claimed: w.claimed, list: live.WEEKLY.map((t) => ({ text: t.text, cur: Math.min(t.goal, t.cur(w)), goal: t.goal })) };
}

/**
 * Records a finished game for missions, the weekly tier, Tide Pass XP and
 * game stickers; returns true if it was the hot game (2x shells).
 * kind: 'level' (Shell Swap), 'tide' (Tide of the Day solved), 'versus'.
 */
function noteGameEnd(id, isBest, kind) {
  const hot = id === hotGameId();
  const day = dayKey();
  const season = live.seasonAt(day);
  api.track('game', id);
  if (kind === 'tide') api.track('tide', 'solved');
  const before = live.tierOfXp(live.passState(load(), season).xp, season);
  let sticker = null;
  update((d) => {
    live.noteMissionGame(d, day, id, { best: isBest, hot, kind });
    live.noteWeekGame(d, weekKey(), id);
    live.addXp(d, season, day, live.XP.game, { game: true });
    if (kind === 'tide') live.addXp(d, season, day, live.XP.tide);
    sticker = live.grantGameSticker(d, id);
    d.played ||= {};
    d.played[id] = (d.played[id] || 0) + 1;
  });
  const after = live.tierOfXp(live.passState(load(), season).xp, season);
  setTimeout(() => {
    if (sticker) toast(`📒 New sticker: ${sticker.icon} ${sticker.name}`);
    if (after > before) setTimeout(() => toast(`${season.icon} Tide Pass tier ${after} reached – claim it on the home screen!`), sticker ? 2400 : 0);
  }, 1500);
  return hot;
}

function msToReset() {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime();
}
const hms = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(t / 3600)).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
let hubTimer = null;

function weeklyHtml() {
  const wk = weekly();
  const done = wk.list.every((m) => m.cur >= m.goal);
  return `<div class="weekly">
    <div class="row"><b class="grow" style="white-space:nowrap">🗓️ This week</b><span class="small muted">🐚 ${live.WEEKLY_REWARD.shells} + 2 📒 · ${weekLeft()} left</span></div>
    ${wk.list.map((m) => `<div class="mission ${m.cur >= m.goal ? 'done' : ''}"><span>${m.cur >= m.goal ? '✅' : '◻️'} ${esc(m.text)}</span><span class="small">${m.cur}/${m.goal}</span></div>`).join('')}
    ${wk.claimed ? '<p class="small muted center">Weekly chest claimed – new goals on Monday!</p>' : done ? '<button class="btn wide green" id="u-weekly">🎁 Open the weekly chest</button>' : ''}
  </div>`;
}

function passCardHtml() {
  const day = dayKey(), season = live.seasonAt(day), p = live.passState(load(), season);
  const per = live.tierXp(season);
  const tier = live.tierOfXp(p.xp, season), unclaimed = tier - p.claimed;
  const into = p.xp - tier * per;
  return `<button class="card pass-card" id="u-pass" aria-label="Tide Pass ${esc(season.name)}, tier ${tier} of ${live.TIERS}">
    ${unclaimed > 0 ? `<span class="tag hot">${unclaimed} to claim!</span>` : ''}
    <span class="row" style="gap:10px;width:100%"><span class="emoji" aria-hidden="true">${season.icon}</span>
    <span class="grow" style="text-align:left"><b>Tide Pass · ${esc(season.name)}</b><span class="sub">${tier > live.TIERS ? `Tier ${live.TIERS}/${live.TIERS} + ${tier - live.TIERS} bonus` : `Tier ${tier}/${live.TIERS}`} · ${live.seasonDaysLeft(season, day)} days left · free rewards</span></span></span>
    <span class="pass-bar"><span style="width:${Math.round((into / per) * 100)}%"></span></span>
  </button>`;
}

const albumCount = (s) => live.STICKERS.filter((x) => s.stickers?.[x.id]).length;

function showRewards(title, lines) {
  return modal(`<h2>${title}</h2><div class="reward-list">${lines.map((l) => `<div class="reward">${esc(l)}</div>`).join('')}</div>`, { buttons: [{ label: 'Lovely!', value: 'ok', cls: 'green' }] }).then(() => {
    const pages = [];
    update((d) => { pages.push(...live.claimPages(d)); });
    for (const p of pages) toast(`📒 Album page complete: ${p.name}! +${p.shells} 🐚`);
    showHub();
  });
}

async function leagueResult(r) {
  const was = DIVISIONS[r.division] || DIVISIONS[0], now = DIVISIONS[r.division + r.move] || was;
  const ok = await modal(`<h2>🏅 Last week's league</h2>
    <div class="big-score">#${r.rank}</div><p class="muted">of ${r.size} in ${was.icon} ${was.name}</p>
    ${r.move > 0 ? `<div class="reward">⬆️ Promoted to ${now.icon} ${now.name}!</div>` : r.move < 0 ? `<p>⬇️ Back to ${now.icon} ${now.name} – you'll bounce back.</p>` : `<p>You stay in ${was.icon} ${was.name}.</p>`}
    ${r.shells ? `<div class="reward">+${r.shells} 🐚</div>` : ''}`, { buttons: [{ label: r.shells ? 'Collect' : 'OK', value: 'ok', cls: 'green' }] });
  if (!ok) return;
  try {
    const res = await api.league.claim();
    if (res?.shells) { update((d) => { d.shells += res.shells; }); sfx.win(); toast(`+${res.shells} 🐚 from the league`); }
  } catch { /* try again next time */ }
  if (currentScreen() === 'hub') showHub();
}

async function showLeague() {
  leaveGame();
  const el = showScreen('league', `
    <div class="topbar"><button class="icon-btn" id="lg-back" aria-label="Back">←</button><h2 class="grow">🏅 Weekly league</h2><span class="pill">${weekLeft()} left</span></div>
    <div class="scroll"><div id="lg-body"><p class="center muted">Loading…</p></div></div>`);
  $('#lg-back', el).onclick = () => { sfx.tap(); showHub(); };
  let lg;
  try { lg = await api.league.get(); } catch { $('#lg-body', el).innerHTML = `<div class="tip">${api.inArtifact() ? 'Sign in to Claude to join leagues.' : "📡 Can't reach the league right now."}</div>`; return; }
  if (currentScreen() !== 'league') return;
  const dv = DIVISIONS[lg.division] || DIVISIONS[0];
  const n = lg.group.length;
  $('#lg-body', el).innerHTML = `
    <div class="card" style="text-align:left"><b>${dv.icon} ${dv.name} division</b>
      <p class="small muted">Every game you finish (with leaderboards on) earns <b>10 points</b> – up to 30 games a day – and beating your own best on a board earns <b>20 more</b>. When the week ends, the top ${PROMOTE} move up a division and the bottom ${DEMOTE} move down (in leagues of 10 or more). Top 3 win 🐚 400 / 300 / 200.</p></div>
    ${lg.joined ? `<div class="league-list">${lg.group.map((m, i) => {
      const zone = n >= 10 && i < PROMOTE ? 'up' : n >= 10 && i >= n - DEMOTE ? 'down' : '';
      return `<div class="league-row ${zone} ${m.me ? 'me' : ''}"><b>${i + 1}</b><span class="grow">${esc(m.name)}${m.me ? ' (you)' : ''}</span><span>${fmt(m.pts)} pts</span></div>`;
    }).join('')}</div>` : '<div class="tip">You\'re not in a league yet this week – finish any game with leaderboards on to join one.</div>'}`;
}

function showPass() {
  leaveGame();
  const day = dayKey(), season = live.seasonAt(day), p = live.passState(load(), season);
  const per = live.tierXp(season);
  const tier = live.tierOfXp(p.xp, season);
  const el = showScreen('pass', `
    <div class="topbar"><button class="icon-btn" id="ps-back" aria-label="Back">←</button><h2 class="grow">${season.icon} Tide Pass</h2><span class="pill">${fmt(p.xp)} XP</span></div>
    <div class="scroll">
      <div class="card" style="text-align:left">
        <b>Season: ${esc(season.name)}</b>
        <p class="small muted">${live.seasonDaysLeft(season, day)} days left · always free – there is no paid track. Earn XP by playing anything: +${live.XP.game} per game (up to ${live.XP.gameCapPerDay} games a day), +${live.XP.tide} for solving Tide of the Day, +${live.XP.chest} for the daily mission chest, +${live.XP.weekly} for the weekly chest.</p>
        ${tier > p.claimed ? `<button class="btn wide green" id="ps-claim">🎁 Claim ${tier - p.claimed} reward${tier - p.claimed > 1 ? 's' : ''}</button>` : ''}
      </div>
      <div class="pass-list" role="list">${Array.from({ length: live.TIERS }, (_, i) => {
        const t = i + 1, r = live.tierReward(season, t);
        const state = t <= p.claimed ? 'got' : t <= tier ? 'ready' : 'locked';
        return `<div class="pass-tier ${state}" role="listitem" aria-label="Tier ${t}: ${esc(r.label)} – ${state === 'got' ? 'claimed' : state === 'ready' ? 'ready to claim' : `unlocks at ${t * per} XP`}"><b>${t}</b><span class="grow">${esc(r.label)}</span><span>${state === 'got' ? '✅' : state === 'ready' ? '🎁' : `${t * per} XP`}</span></div>`;
      }).join('')}
      <div class="pass-tier ${tier > live.TIERS ? 'ready' : 'locked'}"><b>∞</b><span class="grow">Bonus tiers: every ${per} XP after tier ${live.TIERS} – a sticker pack + 50 🐚</span><span>${tier > live.TIERS ? `${tier - live.TIERS} reached` : ''}</span></div></div>
      <p class="small muted">🛍️ This season's limited decor is in your Cozy Cove shop, and its limited sticker page fills from this season's packs.</p>
    </div>`);
  $('#ps-back', el).onclick = () => { sfx.tap(); showHub(); };
  const c = $('#ps-claim', el);
  if (c) c.onclick = () => {
    let got = [];
    update((d) => { got = live.claimTiers(d, season); });
    sfx.win();
    haptic(30);
    showRewards(`${season.icon} Tide Pass rewards`, got.map((g) => (g.tier ? `Tier ${g.tier}: ${g.label}` : g.label))).then(() => showPass());
  };
}

function showAlbum() {
  leaveGame();
  const s = load();
  const el = showScreen('album', `
    <div class="topbar"><button class="icon-btn" id="al-back" aria-label="Back">←</button><h2 class="grow">📒 Sticker album</h2><span class="pill">${albumCount(s)}/${live.STICKERS.length}</span></div>
    <div class="scroll">
      <button class="btn wide ${s.shells >= live.PACK_PRICE ? 'blue' : 'ghost'}" id="al-buy">🛍️ Buy a sticker pack · 🐚 ${live.PACK_PRICE}</button>
      <p class="small muted">Game stickers come from playing each game. Sea-life stickers come in packs from the Tide Pass and the weekly chest. Spares turn into shells. Finish a page for a bonus!</p>
      ${live.PAGES.map((name, pi) => {
        const list = live.STICKERS.filter((x) => x.page === pi);
        if (list[0]?.season && list[0].season !== live.decorSeason(live.seasonAt(dayKey())) && !list.some((x) => s.stickers?.[x.id])) return '';
        const have = list.filter((x) => s.stickers?.[x.id]).length;
        return `<div class="album-page"><div class="row"><b class="grow">${esc(name)}</b><span class="small muted">${have}/${list.length} · ${s.albumPaid?.[pi] ? '✅ bonus claimed' : `bonus ${live.PAGE_REWARD[pi]} 🐚`}</span></div>
          <div class="sticker-grid" role="list">${list.map((x) => {
            const n = s.stickers?.[x.id] || 0;
            const label = n ? `${x.name}: collected${n > 1 ? `, ${n} copies` : ''}` : x.game ? `${x.name}: not yet – play ${x.name} to get it` : `${x.rarity} sticker: not found yet`;
            return `<div class="sticker ${n ? 'have' : ''} ${x.rarity || ''}" role="listitem" aria-label="${esc(label)}"><span aria-hidden="true">${n ? x.icon : '?'}</span><small aria-hidden="true">${n ? esc(x.name) : x.game ? `Play ${esc(x.name)}` : esc(x.rarity)}</small>${n > 1 ? `<i aria-hidden="true">×${n}</i>` : ''}</div>`;
          }).join('')}</div></div>`;
      }).join('')}
    </div>`);
  $('#al-back', el).onclick = () => { sfx.tap(); showHub(); };
  $('#al-buy', el).onclick = () => {
    let got = null;
    update((d) => { got = live.buyPack(d, live.decorSeason(live.seasonAt(dayKey()))); });
    if (!got) { sfx.bad(); toast(`You need ${fmt(live.PACK_PRICE - load().shells)} more 🐚`); return; }
    sfx.win();
    showRewards('🛍️ Sticker pack', got.map((g) => g.label)).then(() => showAlbum());
  };
}

function showWardrobe() {
  leaveGame();
  const s = load();
  const cur = live.OUTFIT[s.pipOutfit];
  const el = showScreen('wardrobe', `
    <div class="topbar"><button class="icon-btn" id="wd-back" aria-label="Back">←</button><h2 class="grow">🦦 Pip's wardrobe</h2><span class="pill">🐚 ${fmt(s.shells)}</span></div>
    <div class="scroll">
      <div class="card center"><span class="pip big"><span class="pip-otter">🦦</span>${cur ? `<span class="pip-outfit">${cur.icon}</span>` : ''}</span><p class="small muted">${cur ? `Pip is wearing the ${esc(cur.name)}.` : 'Pip has nothing on (and is very happy about it).'}</p></div>
      <div class="sticker-grid wardrobe">
        <button class="sticker have" data-o="">🦦<small>No outfit</small></button>
        ${live.OUTFITS.map((o) => {
          const own = !!s.outfits?.[o.id];
          const label = own ? (s.pipOutfit === o.id ? 'Wearing' : 'Wear') : o.price ? `🐚 ${fmt(o.price)}` : `${esc(o.season)} season`;
          return `<button class="sticker ${own ? 'have' : ''}" data-o="${o.id}" ${!own && (!o.price || s.shells < o.price) ? 'aria-disabled="true"' : ''}><span aria-hidden="true">${o.icon}</span><small>${esc(o.name)}</small><small><b>${label}</b></small></button>`;
        }).join('')}
      </div>
    </div>`);
  $('#wd-back', el).onclick = () => { sfx.tap(); showHub(); };
  for (const b of $$('[data-o]', el)) b.onclick = () => {
    const id = b.dataset.o;
    const o = live.OUTFIT[id];
    if (!id || load().outfits?.[id]) { update((d) => { d.pipOutfit = id || null; }); sfx.tap(); showWardrobe(); return; }
    if (!o.price) { toast(`Earn it at the end of the ${o.season} Tide Pass`); return; }
    if (load().shells < o.price) { sfx.bad(); toast(`You need ${fmt(o.price - load().shells)} more 🐚`); return; }
    let ok = false;
    update((d) => { ok = live.buyOutfit(d, id); });
    if (ok) { sfx.win(); toast(`Pip loves the ${o.name}! ${o.icon}`); }
    showWardrobe();
  };
}

function showHub() {
  leaveGame();
  setBackground(['#4fc3f7', '#283593']);
  const s = load();
  const games = hubGames();
  const hot = games.find((g) => g.id === hotGameId());
  const ms = missions();
  const allDone = ms.list.every((m) => m.cur >= m.goal);
  const st = dailyStatus();
  const ranks = s.lastRanks || {};
  const el = showScreen('hub', `
    <div class="topbar">
      <span class="pill" title="Shells">🐚 ${fmt(s.shells)}</span>
      <span class="pill" title="Login streak">🔥 ${s.daily.streak}</span>
      <span class="spacer"></span>
      <button class="icon-btn" id="u-lb" aria-label="Leaderboards">🏆</button>
      <button class="icon-btn ${st.canClaim ? 'badge-dot' : ''}" id="u-gift" aria-label="Daily treasure">🎁</button>
      <button class="icon-btn ${cozyActive() ? 'on' : ''}" id="u-cozy" aria-label="Choose your vibe" title="Choose your vibe">${cozyActive() ? VIBE[cozySound()]?.icon || '🌙' : '🌙'}</button>
      <button class="icon-btn" id="u-settings" aria-label="Settings">⚙️</button>
    </div>
    <div class="scroll">
      <div class="hub-head"><div class="logo small-logo">Tide<span>pop</span></div><div class="hub-timer" aria-live="off">New challenges in <b id="u-timer">${hms(msToReset())}</b></div></div>
      ${tideCardHtml()}
      <h3 class="hub-h">🎮 Games</h3>
      <div class="game-grid">${featuredGames(games, hot).map((g) => {
        const rk = ranks[g.dailyBoard + ':' + dayKey()];
        const fresh = !g.everPlayed && games.filter((x) => x.everPlayed).length >= 3;
        const tag = g.id === hot.id ? '<span class="tag hot">🔥 2× today</span>' : g.played ? `<span class="tag done">${rk ? '#' + rk : '✓'} today</span>` : fresh ? '<span class="tag new">New</span>' : '';
        return `<button class="game-card ${g.id === hot.id ? 'hot' : ''}" data-g="${g.id}" aria-label="${esc(g.title)}. ${esc(g.tagline)}. Best ${esc(String(g.best).replace(/<[^>]+>/g, ''))}${g.id === hot.id ? '. Hot game: double shells today' : g.played ? '. Played today' : ''}">
          ${tag}<span class="game-icon" aria-hidden="true">${g.icon}</span><b>${esc(g.title)}</b><span class="sub">${esc(g.tagline)}</span><span class="sub">Best: <b>${g.best}</b></span></button>`;
      }).join('')}</div>
      ${games.length > featuredGames(games, hot).length ? `<details class="more-games"${load().moreGamesOpen ? ' open' : ''}><summary>🕹️ More games (${games.length - featuredGames(games, hot).length})</summary><div class="game-grid">${games.filter((g) => !featuredGames(games, hot).includes(g)).map((g) => `<button class="game-card" data-g="${g.id}" aria-label="${esc(g.title)}. ${esc(g.tagline)}"><span class="game-icon" aria-hidden="true">${g.icon}</span><b>${esc(g.title)}</b><span class="sub">${esc(g.tagline)}</span><span class="sub">Best: <b>${g.best}</b></span></button>`).join('')}</div></details>` : ''}
      ${accountNudgeHtml(load())}
      ${pipHtml(load())}
      <div class="missions">
        <div class="row"><b class="grow">🎯 Daily missions</b><span class="small muted">reward: 🐚 80 + 🧊</span></div>
        ${ms.list.map((m) => `<div class="mission ${m.cur >= m.goal ? 'done' : ''}"><span>${m.cur >= m.goal ? '✅' : '◻️'} ${esc(m.text)}</span><span class="small">${m.cur}/${m.goal}</span></div>`).join('')}
        ${ms.claimed ? '<p class="small muted center">Chest claimed – new missions at reset!</p>' : `<button class="btn wide ${allDone ? 'green' : 'ghost'}" id="u-chest" ${allDone ? '' : 'aria-disabled="true"'}>${allDone ? '🎁 Open the mission chest' : 'Complete all 3 to open the chest'}</button>`}
        ${weeklyHtml()}
      </div>
      ${(() => { const door = live.adventDoor(dayKey()); return door && !load().advent?.[dayKey()] ? `<button class="card pass-card" id="u-advent"><span class="row" style="gap:10px;width:100%"><span class="emoji" aria-hidden="true">🎄</span><span class="grow" style="text-align:left"><b>Advent door ${door.n} is ready!</b><span class="sub">Winter Lights · open one door a day until Dec 24</span></span></span></button>` : ''; })()}
      ${passCardHtml()}
      ${load().settings.leaderboard ? `<button class="card league-card" id="u-league"><span class="row" style="gap:10px;width:100%"><span class="emoji" aria-hidden="true">🏅</span><span class="grow" style="text-align:left"><b>Weekly league</b><span class="sub" id="u-league-sub">Play any game to join a league of up to 30 · top ${PROMOTE} move up</span></span></span></button>` : ''}
      <div class="community-row">
        <button class="card pool-card" id="u-pool">${newlyFound(load()).length ? '<span class="tag">New find!</span>' : ''}<span class="emoji" aria-hidden="true">🏝️</span><b>Your Cozy Cove</b><span class="sub">${(() => { const c = comfortOf(load().pool); return `${'⭐'.repeat(c.level) || 'Decorate your own little cove'}${c.level ? ` · +${c.level * 5} 🐚 a day` : ''}`; })()}</span></button>
        <button class="card" id="u-community"><span class="emoji" aria-hidden="true">🌟</span><b>Community games</b><span class="sub">Made by players · play, rate & compete</span></button>
        <button class="card" id="u-studio"><span class="emoji" aria-hidden="true">🛠️</span><b>Creator Studio</b><span class="sub">Build your own game – no coding</span></button>
        <button class="card" id="u-album"><span class="emoji" aria-hidden="true">📒</span><b>Sticker album</b><span class="sub">${albumCount(load())} / ${live.STICKERS.length} collected</span></button>
        <button class="card" id="u-wardrobe"><span class="emoji" aria-hidden="true">${live.OUTFIT[load().pipOutfit]?.icon || '🧣'}</span><b>Pip's wardrobe</b><span class="sub">Dress up your otter</span></button>
      </div>
      <p class="center small muted" style="margin-top:14px">${games.length + 1} games · free to play · playing as <b>${esc(s.name)}</b></p>
    </div>`);
  const on = (id, fn) => { const b = $(id, el); if (b) b.onclick = () => { sfx.tap(); fn(); }; };
  on('#u-lb', () => showLeaderboard());
  on('#u-settings', showSettings);
  on('#u-cozy', showVibePicker);
  const pipBtn = $('#u-pip', el);
  if (pipBtn) pipBtn.onclick = () => petPip(pipBtn);
  on('#u-nudge-go', async () => { await openSignUp(); showHub(); });
  on('#u-nudge-x', () => { update((d) => { d.nudgeHiddenUntil = Date.now() + 3 * 86400000; }); showHub(); });
  on('#u-gift', () => (dailyStatus().canClaim ? maybeDailyReward() : toast('Already claimed today – see you tomorrow! 🔥')));
  on('#u-community', () => showCommunity());
  on('#u-studio', () => showStudio());
  on('#u-pool', () => showPool());
  on('#u-pass', () => showPass());
  on('#u-advent', () => {
    let res = null;
    update((d) => { res = live.openAdvent(d, dayKey()); });
    if (!res) return showHub();
    sfx.win();
    showRewards(`🎄 Advent door ${res.door.n}`, res.got);
  });
  on('#u-league', () => showLeague());
  if ($('#u-league', el)) api.league.get().then((lg) => {
    const sub = $('#u-league-sub');
    if (!sub || currentScreen() !== 'hub') return;
    const dv = DIVISIONS[lg.division] || DIVISIONS[0];
    const me = lg.group.findIndex((m) => m.me) + 1;
    sub.textContent = lg.joined ? `${dv.icon} ${dv.name} · you're #${me} of ${lg.group.length} with ${lg.group[me - 1]?.pts || 0} pts · ends in ${weekLeft()}` : `${dv.icon} ${dv.name} division · play any game to join this week's league`;
    if (lg.last && !lg.last.claimed && !isModalOpen()) leagueResult(lg.last);
  }).catch(() => {});
  on('#u-album', () => showAlbum());
  on('#u-wardrobe', () => showWardrobe());
  on('#u-weekly', () => {
    if (!weekly().list.every((m) => m.cur >= m.goal)) return;
    const R = live.WEEKLY_REWARD;
    let got = [];
    update((d) => {
      const w = (d.week = live.weekState(d, weekKey()));
      if (w.claimed) return;
      w.claimed = true;
      d.shells += R.shells;
      for (let i = 0; i < R.packs; i++) got.push(...live.openPack(d, Math.random, live.decorSeason(live.seasonAt(dayKey()))));
      live.addXp(d, live.seasonAt(dayKey()), dayKey(), R.xp);
    });
    sfx.win();
    showRewards('🗓️ Weekly chest', [`+${R.shells} 🐚`, `+${R.xp} Tide Pass XP`, ...got.map((g) => g.label)]);
  });
  on('#u-tide', () => playTide());
  on('#u-chest', () => {
    if (!missions().list.every((m) => m.cur >= m.goal)) { toast('Finish all 3 missions first'); return; }
    const freeze = (load().daily.freezes || 0) < MAX_FREEZES;
    update((d) => {
      d.missions = { ...missionState(), claimed: true }; d.shells += 80; d.boosters.hammer++; d.boosters.moves++; if (freeze) d.daily.freezes = (d.daily.freezes || 0) + 1;
      const w = (d.week = live.weekState(d, weekKey()));
      w.chests = (w.chests || 0) + 1;
      live.addXp(d, live.seasonAt(dayKey()), dayKey(), live.XP.chest);
    });
    sfx.win();
    toast(`Mission chest: +80 🐚, 🔨 +1, ➕ +1${freeze ? ', 🧊 streak freeze' : ''}, +${live.XP.chest} XP`);
    announceAchievements();
    showHub();
  });
  for (const b of $$('.game-card', el)) b.onclick = () => { sfx.tap(); games.find((g) => g.id === b.dataset.g).open(); };
  clearInterval(hubTimer);
  hubTimer = setInterval(() => {
    const t = $('#u-timer');
    if (!t || currentScreen() !== 'hub') { clearInterval(hubTimer); return; }
    const left = msToReset();
    t.textContent = hms(left);
    const tt = $('#u-tide-next');
    if (tt) tt.textContent = hms(left);
    if (left < 3600000 && !(cozyActive() && isNightTime())) t.closest('.hub-timer')?.classList.add('urgent');
  }, 1000);
  checkRankAlerts(games);
}

function weekLeft() {
  const now = new Date();
  const day = now.getUTCDay() || 7; // Monday = 1
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + (8 - day));
  const ms = end - now.getTime();
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000);
  return d ? `${d}d ${h}h` : `${h}h ${Math.floor((ms % 3600000) / 60000)}m`;
}

const WEEK_PRIZES = [300, 200, 150, 75, 75, 75, 75, 75, 75, 75];
let weeklyChecked = false;
/** When a new week starts, award shells for last week's top-10 finishes. */
async function claimWeeklyPrizes() {
  if (weeklyChecked || !load().settings.leaderboard) return;
  weeklyChecked = true;
  const lastWeek = weekKey(new Date(Date.now() - 7 * 86400000));
  const s = load();
  if (s.weeklyClaimed === lastWeek) return;
  const played = ARCADE.filter((g) => !g.special && arcadeStats(g.id).week?.[lastWeek] !== undefined);
  if (!played.length) { update((d) => { d.weeklyClaimed = lastWeek; }); return; }
  const wins = [];
  try {
    for (const g of played) {
      const data = await api.top(g.id + 'Week', lastWeek);
      if (data.me && data.me.rank <= WEEK_PRIZES.length) wins.push({ g, rank: data.me.rank, prize: WEEK_PRIZES[data.me.rank - 1] });
    }
  } catch {
    weeklyChecked = false; // offline – try again later
    return;
  }
  const total = wins.reduce((a, w) => a + w.prize, 0);
  update((d) => { d.weeklyClaimed = lastWeek; d.shells += total; });
  if (wins.length) {
    sfx.win();
    await modal(`<h2>🗓️ Weekly tournament results</h2><p class="muted small">Week ${esc(lastWeek)}</p>
      <div class="list">${wins.map((w) => `<div class="item"><span class="rank">#${w.rank}</span><span class="name">${w.g.icon} ${esc(w.g.title)}</span><span class="val">+${w.prize} 🐚</span></div>`).join('')}</div>
      <p>A new tournament has started – defend your spot!</p>`, { buttons: [{ label: `Collect ${total} 🐚`, value: true, cls: 'green' }] });
    if (currentScreen() === 'hub') showHub();
  }
}

const nameFromParts = ([a, n, num]) => `${ADJECTIVES[a] || 'Mystery'} ${ANIMALS[n] || 'Fish'} ${num}`; // older challenge links

async function acceptChallenge(ch) {
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sandboxed */ }
  const g = ARCADE_BY_ID[ch.game];
  // names from links are re-checked: anything not allowed shows as "A friend"
  const who = typeof ch.name === 'string' ? (nameProblem(ch.name) ? 'A friend' : cleanName(ch.name)) : nameFromParts(ch.name);
  const r = await modal(`<h2>⚔️ Challenge!</h2>
    <p><b>${esc(who)}</b> challenges you to beat</p>
    <div class="big-score">${fmt(ch.score)}</div>
    <p>in ${g.icon} <b>${esc(g.title)}</b> – on the exact same run they played.</p>`, {
    buttons: [{ label: '⚔️ Accept', value: 'go', cls: 'green' }, { label: 'Not now', value: null, cls: 'ghost' }], row: true,
  });
  if (r === 'go') playArcade(ch.game, { daily: false, seed: ch.seed, challenge: { score: ch.score, who } });
}

let rankCheckAt = 0;
/** FOMO: tell players when someone overtook them on a daily board. */
async function checkRankAlerts(games) {
  if (Date.now() - rankCheckAt < 60000 || !load().settings.leaderboard) return;
  rankCheckAt = Date.now();
  const key = dayKey();
  for (const g of games.filter((x) => x.played)) {
    try {
      const data = await api.top(g.dailyBoard, key);
      if (!data.me) continue;
      const id = g.dailyBoard + ':' + key;
      const prev = load().lastRanks?.[id];
      update((d) => { d.lastRanks = { ...(d.lastRanks || {}), [id]: data.me.rank }; });
      if (prev && data.me.rank > prev) {
        toast(`📉 ${data.me.rank - prev} player${data.me.rank - prev > 1 ? 's' : ''} passed you in ${g.title}! You're #${data.me.rank} – win it back!`);
        sfx.bad();
      }
      const tag = $(`.game-card[data-g="${g.id}"] .tag.done`);
      if (tag) tag.textContent = `#${data.me.rank} today`;
    } catch {
      return; // offline / signed out – skip quietly
    }
  }
}

async function arcadeHow(id) {
  const mod = await VIEWS[id]();
  return modal(`<h2>${ARCADE_BY_ID[id].icon} How to play</h2>${mod.HOW}`, { buttons: [{ label: 'Got it!', value: true }] });
}

async function arcadeMenu(id) {
  const g = ARCADE_BY_ID[id];
  const st = arcadeStats(id);
  const today = st.daily[dayKey()];
  const hot = id === hotGameId();
  const r = await modal(`<h2>${g.icon} ${esc(g.title)}</h2>
    <p class="muted">${esc(g.tagline)}</p>
    ${hot ? '<div class="reward">🔥 Hot today: 2× shells</div>' : ''}
    <p class="small muted">Your best: <b>${fmt(st.best)}</b> · Today's daily: <b>${today !== undefined ? fmt(today) : 'not played'}</b></p>
    ${(() => { const t = tierOf(g, st.best); return `<p class="small">${t.tier ? `Rank: <b>${t.tier.icon} ${t.tier.name}</b>` : 'Unranked'}${t.next ? ` · ${t.next.icon} ${t.next.name} at <b>${fmt(t.nextAt)}</b>` : ' · top tier!'}</p>`; })()}
    <div class="tip">📅 The <b>daily challenge</b> is the same for every player today. Best score of the day wins – it ends in <b>${hms(msToReset())}</b>.</div>`, {
    buttons: [
      { label: g.board ? '▶ Play the ladder' : id === 'bluff' ? '▶ Play the league · vs 3 bots (offline)' : '▶ Play', value: 'play', cls: 'green' },
      ...(id === 'ludo' ? [{ label: '👥 Pass & play · 2–4 players (offline)', value: 'party', cls: 'blue' }, { label: '🤖 Quick game vs computer', value: 'cpu', cls: 'blue' }] : []),
      ...(id === 'chess' ? [{ label: `🧩 Daily puzzle${load().chessPuzzles?.days?.[dayKey()] ? ' ✓' : ''}`, value: 'pz-daily', cls: 'green' }, { label: '🧩 Practice puzzles', value: 'pz-more', cls: 'blue' }, { label: '🤖 Play a sea-creature bot', value: 'cpu', cls: 'blue' }, { label: '👥 Pass & play · 2 players (offline)', value: 'party', cls: 'blue' }] : []),
      ...(id === 'bluff' ? [{ label: '🌐 Play online with friends', value: 'online', cls: 'blue' }, { label: '👥 Pass & play · 2–4 players (offline)', value: 'party', cls: 'blue' }] : []),
      ...(id === 'cube' ? [{ label: `📅 Daily Scramble – fewest moves${load().cubeDaily?.[dayKey()] ? ' ✓' : ''}`, value: 'dscr', cls: 'blue' }, { label: '⏱️ Free solve · 3×3 (timer, no limit)', value: 'free3', cls: 'blue' }, { label: '⏱️ Free solve · 2×2', value: 'free2', cls: 'blue' }] : []),
      ...(g.board ? [{ label: '👥 Play a friend', value: 'friend', cls: 'blue' }] : []),
      { label: `📅 Daily challenge${today === undefined ? ' (new!)' : ''}`, value: 'daily', cls: 'blue' },
      { label: '🏆 Leaderboard', value: 'lb', cls: 'ghost' },
      { label: '❓ How to play', value: 'how', cls: 'ghost' },
    ],
  });
  if (r === 'play') playArcade(id, { daily: false });
  else if (r === 'daily') playArcade(id, { daily: true });
  else if (r === 'lb') showLeaderboard(id + 'Daily');
  else if (r === 'how') { await arcadeHow(id); arcadeMenu(id); }
  else if (r === 'friend') versusMenu(id);
  else if (r === 'online') bluffOnlineMenu();
  else if (r === 'cpu') (id === 'chess' ? chessSetup() : ludoVsComputer());
  else if (r === 'party') (id === 'chess' ? chessParty() : id === 'bluff' ? bluffParty() : ludoParty());
  else if (r === 'free3' || r === 'free2') playCubeFree(r === 'free3' ? 3 : 2);
  else if (r === 'dscr') playCubeFree(3, { daily: true });
  else if (r === 'pz-daily' || r === 'pz-more') playChessPuzzle({ daily: r === 'pz-daily' });
}

/** Chess, Ludo & Bluff are played on a real-looking wooden table instead of the arcade frame. */
const TABLE_THEME = '#24170f';
function applyTable(el, id) {
  const on = id === 'chess' || id === 'ludo' || id === 'bluff';
  el.classList.toggle('table-mode', on);
  el.classList.toggle('ludo-clean', id === 'ludo');
  el.classList.toggle('bluff-clean', id === 'bluff');
  el.style.backgroundImage = on ? tableBackgroundCSS() : '';
  // Android tints its status and navigation bars with the theme colour: match the wooden table
  setThemeColor(on ? TABLE_THEME : undefined);
  if (id === 'bluff') addBluffViewButton(el);
}

// Bluff's table look: Normal (flat) ↔ 3D (a real 3D table)
const BLUFF_VIEWS = { flat: ['2D', 'Normal table'], '3d': ['3D', '3D table'] };
function addBluffViewButton(el) {
  const hud = $('.hud', el);
  if (!hud || $('#bluff-view', hud)) return;
  const b = document.createElement('button');
  b.className = 'icon-btn bluff-view-btn';
  b.id = 'bluff-view';
  const paint = () => {
    const m = load().settings.bluffView === 'glasses' ? '3d' : BLUFF_VIEWS[load().settings.bluffView] ? load().settings.bluffView : 'flat';
    b.textContent = BLUFF_VIEWS[m][0];
    b.setAttribute('aria-label', `Table view: ${BLUFF_VIEWS[m][1]} – tap to change`);
  };
  paint();
  b.onclick = async () => {
    sfx.tap();
    const order = Object.keys(BLUFF_VIEWS);
    const cur = load().settings.bluffView === 'glasses' ? '3d' : BLUFF_VIEWS[load().settings.bluffView] ? load().settings.bluffView : 'flat';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    update((d) => { d.settings.bluffView = next; });
    view?.setMode?.(next);
    paint();
    if (next !== 'flat') {
      // the 3D table loads on first use; if this device can't draw it, say so and stay flat
      await view?.load3d?.();
      if (view?.failed3d) { update((d) => { d.settings.bluffView = 'flat'; }); paint(); toast("This device can't show the 3D table – staying on the normal one"); return; }
    }
    toast(BLUFF_VIEWS[next][1]);
  };
  $('#ar-pause', hud)?.after(b);
}

// ------------------------------------------------------------------ play a friend (chess / ludo)
async function versusMenu(id) {
  const g = ARCADE_BY_ID[id];
  const recent = Object.entries(load().versus || {}).filter(([, v]) => v.game === id && Date.now() - v.at < 7 * 86400000);
  const r = await modal(`<h2>${g.icon} Play a friend</h2>
    <p class="muted small">Friendly games aren't ranked – just bragging rights.</p>
    ${recent.length ? `<div class="list">${recent.map(([code, v]) => `<button class="item" data-code="${code}"><span class="grow" style="text-align:left"><b>${code}</b> · ${v.role === 'host' ? 'you created' : 'you joined'}</span><span class="val">Resume ▶</span></button>`).join('')}</div>` : ''}`, {
    buttons: [
      { label: '📱 Same device (pass & play)', value: 'local', cls: 'green' },
      { label: '🌐 Create online match', value: 'create', cls: 'blue' },
      { label: '🔑 Join with a code', value: 'join', cls: 'blue' },
      { label: 'Back', value: 'back', cls: 'ghost' },
    ],
    onOpen: (sheet) => {
      for (const b of $$('[data-code]', sheet)) b.onclick = () => { closeModal('resume:' + b.dataset.code); };
    },
  });
  if (!r || r === 'back') return arcadeMenu(id);
  if (r === 'local') return localVersus(id);
  if (r.startsWith('resume:')) return openOnline(r.slice(7));
  if (!(await api.matches.available())) {
    await modal(`<h2>Online play unavailable</h2><p>${api.inArtifact() ? 'Sign in to Claude to play friends online.' : "Can't reach the game server right now."} You can still play on the same device.</p>`, { buttons: [{ label: 'OK', value: null }] });
    return versusMenu(id);
  }
  if (r === 'create') return createOnline(id);
  if (r === 'join') return joinOnline();
}

const LUDO_COLOURS = [['red', '#e53935', '🔴'], ['green', '#43a047', '🟢'], ['yellow', '#fdd835', '🟡'], ['blue', '#1e88e5', '🔵']];

/** Real-table colour picker. Resolves to a seat 0-3 or null. */
function pickLudoColour(title = 'Pick your colour') {
  const last = load().ludoColour ?? 0;
  return new Promise((resolve) => {
    modal(`<h2>🎲 ${esc(title)}</h2><p class="muted small">Your colour always sits at the bottom-left of the board.</p>
      <div class="colour-pick">${LUDO_COLOURS.map(([n, hex, dot], i) => `<button class="colour-btn ${i === last ? 'on' : ''}" data-c="${i}" style="--c:${hex}" aria-label="${n}"><span>${dot}</span>${n[0].toUpperCase() + n.slice(1)}</button>`).join('')}</div>`, {
      buttons: [{ label: 'Cancel', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        for (const b of $$('[data-c]', sheet)) b.onclick = () => {
          const c = Number(b.dataset.c);
          update((d) => { d.ludoColour = c; });
          sfx.tap();
          closeModal('c' + c);
        };
      },
    }).then((r) => resolve(r && r.startsWith('c') ? Number(r.slice(1)) : null));
  });
}

/** Seats for "you + N opponents": 1 opponent sits opposite, like a real table. */
function ludoSeats(me, opponents, kind) {
  const order = opponents === 1 ? [(me + 2) % 4] : opponents === 2 ? [(me + 1) % 4, (me + 3) % 4] : [(me + 1) % 4, (me + 2) % 4, (me + 3) % 4];
  return [0, 1, 2, 3].map((i) => (i === me ? 'human' : order.includes(i) ? kind : null));
}

const LUDO_RULES = [
  ['master', '🏁 Capture before home', 'A token can only enter its home lane after you have captured someone'],
  ['joda', '🧱 Joda blocks', 'Two of your tokens on one square can\'t be captured'],
  ['quick', '⚡ Quick start', 'Everyone starts with one token already out'],
];
const BOT_SKILL = [[0.3, '🙂 Easy'], [0.6, '😀 Normal'], [0.95, '😈 Hard']];

/** Toggles for house rules (+ optionally bot skill and Team Up). Returns HTML; read back with readLudoSetup. */
function ludoSetupHtml({ bots = true, teams = false } = {}) {
  const r = { ...(load().ludoRules || {}) };
  const skill = load().ludoSkill ?? 0.6;
  return `<h3 style="margin-top:12px">🏠 House rules</h3>
    <div class="rule-list">${LUDO_RULES.map(([k, name, desc]) => `<label class="rule"><input type="checkbox" data-rule="${k}" ${r[k] ? 'checked' : ''}><span><b>${name}</b><span class="small muted">${desc}</span></span></label>`).join('')}
    ${teams ? `<label class="rule"><input type="checkbox" data-rule="teams" ${r.teams ? 'checked' : ''}><span><b>🤝 Team Up 2v2</b><span class="small muted">Red + Yellow vs Green + Blue. Partners never capture each other; a team wins when both are home. Uses all 4 seats.</span></span></label>` : ''}</div>
    ${bots ? `<h3 style="margin-top:12px">🤖 Bots</h3><div class="seg" id="ls-skill">${BOT_SKILL.map(([v, l]) => `<button class="seg-btn ${Math.abs(skill - v) < 0.01 ? 'on' : ''}" data-v="${v}" aria-pressed="${Math.abs(skill - v) < 0.01}">${l}</button>`).join('')}</div>
    <label class="rule" style="margin-top:8px"><input type="checkbox" id="ls-fast" ${load().settings.ludoFast ? 'checked' : ''}><span><b>⏩ Fast bots</b><span class="small muted">Bots roll and move quicker</span></span></label>` : ''}`;
}
function wireLudoSetup(sheet) {
  for (const b of $$('#ls-skill .seg-btn', sheet)) b.onclick = () => { $$('#ls-skill .seg-btn', sheet).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); sfx.tap(); };
}
function readLudoSetup(sheet) {
  const rules = {};
  for (const c of $$('[data-rule]', sheet)) rules[c.dataset.rule] = c.checked;
  const sk = $('#ls-skill .seg-btn.on', sheet);
  const skill = sk ? Number(sk.dataset.v) : load().ludoSkill ?? 0.6;
  const fast = $('#ls-fast', sheet) ? $('#ls-fast', sheet).checked : !!load().settings.ludoFast;
  update((d) => { d.ludoRules = { ...(d.ludoRules || {}), ...rules }; d.ludoSkill = skill; d.settings.ludoFast = fast; });
  return { rules, skill };
}

async function ludoVsComputer() {
  const me = await pickLudoColour();
  if (me === null) return arcadeMenu('ludo');
  let setup = null;
  const n = await modal(`<h2>🤖 Play the computer</h2><h3>How many bots?</h3>${ludoSetupHtml({ bots: true, teams: true })}`, {
    buttons: [{ label: '1 bot (head to head)', value: '1' }, { label: '2 bots', value: '2', cls: 'blue' }, { label: '3 bots (full table)', value: '3', cls: 'blue' }],
    onOpen: (sheet) => {
      wireLudoSetup(sheet);
      for (const b of $$('.actions .btn', sheet)) b.addEventListener('click', () => { setup = readLudoSetup(sheet); }, true);
      // Team Up always uses the whole table: say so on the buttons
      const tm = $('[data-rule="teams"]', sheet);
      const btns = $$('.actions .btn', sheet);
      const labels = btns.map((b) => b.textContent);
      const relabel = () => btns.forEach((b, i) => { b.textContent = tm?.checked && i === 0 ? '🤝 Start Team Up (you + a bot partner vs 2 bots)' : labels[i]; b.hidden = !!tm?.checked && i > 0; });
      tm?.addEventListener('change', relabel);
      relabel();
    },
  });
  if (!n) return arcadeMenu('ludo');
  setup ||= { rules: load().ludoRules || {}, skill: load().ludoSkill ?? 0.6 };
  const teams = !!setup.rules.teams;
  return playVersus('ludo', new LudoVersus({ seed: randSeed(), seats: ludoSeats(me, teams ? 3 : Number(n), 'ai'), mine: [me], first: me, rules: setup.rules, skill: setup.skill }), null);
}

// ---------------------------------------------------------------- chess setup
function pickChessSide(title) {
  return new Promise((resolve) => {
    modal(`<h2>♟️ ${esc(title)}</h2><div class="colour-pick">
      <button class="colour-btn side-w" data-s="w"><span>♔</span>White<small>moves first</small></button>
      <button class="colour-btn side-b" data-s="b"><span>♚</span>Black</button></div>
      <button class="btn sm ghost" data-s="r" style="margin-top:10px">🎲 Random</button>`, {
      buttons: [{ label: 'Cancel', value: null, cls: 'ghost' }],
      onOpen: (sheet) => { for (const b of $$('[data-s]', sheet)) b.onclick = () => { sfx.tap(); closeModal(b.dataset.s); }; },
    }).then((r) => resolve(r === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : r === 'w' || r === 'b' ? r : null));
  });
}

/** Settings sheet: side, bot level, clock, auto-flip. Remembers your last choice. */
function chessOptions({ title, side = true, level = true, flip = false }) {
  const prev = { side: 'w', level: 3, clock: 'none', flip: true, ...(load().chessPrefs || {}) };
  const rec = load().chessRecord || {};
  const seg = (key, items, cur) => `<div class="seg" data-key="${key}">${items.map(([v, l]) => `<button class="seg-btn ${String(v) === String(cur) ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>`;
  return new Promise((resolve) => {
    let state = { ...prev };
    modal(`<h2>${title}</h2>
      ${side ? `<h3>Your side</h3>${seg('side', [['w', '♔ White'], ['b', '♚ Black'], ['r', '🎲 Random']], prev.side)}` : ''}
      ${level ? `<h3>Opponent</h3>${seg('level', CASUAL_LEVELS.map((L, i) => [i + 1, `${L.name}<small>${L.elo}${rec[i + 1] ? ` · ${rec[i + 1].w}-${rec[i + 1].d}-${rec[i + 1].l}` : ''}</small>`]), prev.level)}` : ''}
      <h3>Time control</h3>${seg('clock', TIME_CONTROLS.map((t) => [t.id, t.label]), prev.clock)}
      ${flip ? `<h3>Board</h3>${seg('flip', [['true', '🔄 Turn board each move'], ['false', 'Keep White at bottom']], prev.flip)}` : ''}`, {
      buttons: [{ label: '▶ Start game', value: 'go', cls: 'green' }, { label: 'Cancel', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        for (const group of $$('.seg', sheet)) {
          for (const b of $$('.seg-btn', group)) b.onclick = () => {
            $$('.seg-btn', group).forEach((x) => x.classList.toggle('on', x === b));
            const k = group.dataset.key;
            state[k] = k === 'level' ? Number(b.dataset.v) : k === 'flip' ? b.dataset.v === 'true' : b.dataset.v;
            sfx.tap();
          };
        }
      },
    }).then((r) => {
      if (r !== 'go') return resolve(null);
      update((d) => { d.chessPrefs = state; });
      resolve({ ...state, side: state.side === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : state.side });
    });
  });
}

async function chessSetup(again) {
  const opts = again || (await chessOptions({ title: '🤖 Play vs computer' }));
  if (!opts) return arcadeMenu('chess');
  playVersus('chess', new ChessCasual({ mySide: opts.side, level: opts.level, clock: opts.clock, name: load().name }), null, { casual: opts });
}

/** Post-game review: the engine checks every move, marks mistakes and shows the better move. */
async function chessReview(sim) {
  const ucis = sim.game.history.map((h) => h.uci);
  const sans = sim.game.history.map((h) => h.san);
  const { reviewGame } = await import('./arcade/chess-ai.js');
  modal('<h2>📈 Reviewing your game…</h2><p class="muted" id="rv-prog">The coach is looking at every move.</p>', { dismissable: false });
  const rv = await reviewGame(ucis, (p) => { const el = $('#rv-prog'); if (el) el.textContent = `Looking at every move… ${Math.round(p * 100)}%`; });
  if (!rv) { closeModal(null); toast("Couldn't review this game"); return showHub(); }
  const sanOf = (i, uci) => {
    if (!uci) return '';
    const g = new Chess();
    for (let k = 0; k < i; k++) g.play(ucis[k]);
    const m = g.moves().find((x) => `${'abcdefgh'[x.from & 7]}${8 - (x.from >> 3)}${'abcdefgh'[x.to & 7]}${8 - (x.to >> 3)}${x.promo || ''}` === uci);
    return m ? g.toSan(m) : uci;
  };
  const cap = (x) => Math.max(-1000, Math.min(1000, x));
  const rows = rv.map((r, i) => {
    const loss = Math.max(0, cap(r.bestScore) - cap(r.played));
    const tag = r.best === ucis[i] || loss < 15 ? 'best' : loss >= 300 ? 'blunder' : loss >= 200 ? 'mistake' : loss >= 90 ? 'inaccuracy' : 'ok';
    return { i, side: i % 2 ? 'b' : 'w', loss, tag, san: sans[i], better: tag === 'ok' || tag === 'best' ? '' : sanOf(i, r.best) };
  });
  const mine = sim.mySide || 'w';
  const myRows = rows.filter((r) => r.side === mine);
  const count = (t) => myRows.filter((r) => r.tag === t).length;
  const acc = Math.round(100 - myRows.reduce((a, r) => a + Math.min(300, r.loss), 0) / Math.max(1, myRows.length) / 3);
  const key = myRows.slice().sort((a, b) => b.loss - a.loss)[0];
  const mark = { blunder: '??', mistake: '?', inaccuracy: '?!', best: '★', ok: '' };
  const list = rows.map((r) => `<button class="rv-row ${r.tag} ${r.side === mine ? 'mine' : ''}" role="listitem" data-ply="${r.i}" aria-label="Move ${Math.floor(r.i / 2) + 1}${r.i % 2 ? ' black' : ''}: ${esc(r.san)} ${r.tag}${r.better ? `, better ${esc(r.better)}` : ''}"><span class="rv-n">${r.i % 2 ? '' : `${r.i / 2 + 1}.`}</span><b>${esc(r.san)}${mark[r.tag]}</b>${r.better ? `<span class="small">better: ${esc(r.better)}</span>` : ''}</button>`).join('');
  // a small board: tap a move to see the position, your move (blue) and the better one (green)
  const GLYPH = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const sq = (u) => (8 - Number(u[1])) * 8 + 'abcdefgh'.indexOf(u[0]);
  const boardHtml = (ply) => {
    const g = new Chess();
    for (let k = 0; k < ply; k++) g.play(ucis[k]);
    const played = [sq(ucis[ply].slice(0, 2)), sq(ucis[ply].slice(2, 4))];
    const better = rv[ply].best && rv[ply].best !== ucis[ply] && rows[ply].better ? [sq(rv[ply].best.slice(0, 2)), sq(rv[ply].best.slice(2, 4))] : [];
    const flip = mine === 'b';
    let html = '';
    for (let k = 0; k < 64; k++) {
      const i = flip ? 63 - k : k;
      const dark = ((i >> 3) + (i & 7)) % 2 === 1;
      const p = g.board[i];
      html += `<span class="rv-sq ${dark ? 'd' : 'l'} ${played.includes(i) ? 'pl' : ''} ${better.includes(i) ? 'bt' : ''}">${p ? GLYPH[p] : ''}</span>`;
    }
    return `<div class="rv-board" role="img" aria-label="Position before move ${Math.floor(ply / 2) + 1}">${html}</div><p class="small center">${esc(rows[ply].san)}${rows[ply].better ? ` · <span style="color:#7cffb2">better: ${esc(rows[ply].better)}</span>` : ''}</p>`;
  };
  const firstPly = key && key.loss >= 90 ? key.i : 0;
  await modal(`<h2>📈 Game review</h2>
    <div class="tide-stats"><div><b>${acc}%</b><span>Accuracy</span></div><div><b>${count('blunder')}</b><span>Blunders ??</span></div><div><b>${count('mistake')}</b><span>Mistakes ?</span></div><div><b>${count('best')}</b><span>Best moves ★</span></div></div>
    ${key && key.loss >= 70 ? `<div class="tip">🔑 <b>Key moment:</b> move ${Math.floor(key.i / 2) + 1}, you played <b>${esc(key.san)}</b>${key.better ? ` – <b>${esc(key.better)}</b> was stronger` : ''}.</div>` : '<div class="tip">🌊 A clean game – no big mistakes!</div>'}
    <div id="rv-board">${boardHtml(firstPly)}</div>
    <div class="rv-list" role="list">${list}</div>`, {
    buttons: [{ label: 'Back to the game result', value: null, cls: 'green' }],
    onOpen: (sheet) => {
      for (const b of $$('[data-ply]', sheet)) b.onclick = () => { $('#rv-board', sheet).innerHTML = boardHtml(Number(b.dataset.ply)); sfx.tap(); };
    },
  });
}

function toPgn(sim) {
  const r = sim.result;
  const res = !r ? '*' : r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2';
  const d = new Date();
  const tags = [['Event', 'Tidepop casual game'], ['Site', 'Tidepop'], ['Date', `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`],
    ['White', sim.names?.w || 'White'], ['Black', sim.names?.b || 'Black'], ['Result', res], ...(r ? [['Termination', r.reason]] : [])];
  const h = sim.game.history;
  let moves = '';
  for (let i = 0; i < h.length; i += 2) moves += `${i / 2 + 1}. ${h[i].san}${h[i + 1] ? ' ' + h[i + 1].san : ''} `;
  return `${tags.map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n')}\n\n${moves}${res}`;
}

async function localVersus(id) {
  if (id === 'chess') return chessParty();
  return ludoParty();
}

// ---------------------------------------------------------------- chess pass & play (offline, 2 players)
/** Two people, one phone: names, colours, clock and board orientation. */
async function chessParty(again) {
  const saved = { white: '', black: '', clock: 'none', flip: 'true', ...(load().chessParty || {}) };
  const conf = again || await new Promise((resolve) => {
    const st = { ...saved };
    const seg = (key, items) => `<div class="seg" data-key="${key}">${items.map(([v, l]) => `<button class="seg-btn ${String(v) === String(st[key]) ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>`;
    modal(`<h2>👥 Pass & play</h2>
      <p class="muted small">One phone between two players – no internet needed. White moves first.</p>
      <div class="party-rows">
        <div class="party-row chess-seat" style="--c:#f1e9da"><span class="party-dot">♔</span><input class="party-name" data-k="white" maxlength="14" placeholder="White" value="${esc(st.white)}" aria-label="White player name"></div>
        <button class="btn sm ghost" id="cp-swap" type="button">⇅ Swap colours</button>
        <div class="party-row chess-seat" style="--c:#2e2b33"><span class="party-dot">♚</span><input class="party-name" data-k="black" maxlength="14" placeholder="Black" value="${esc(st.black)}" aria-label="Black player name"></div>
      </div>
      <h3>Time control</h3>${seg('clock', TIME_CONTROLS.map((t) => [t.id, t.label]))}
      <h3>Board</h3>${seg('flip', [['true', '🔄 Turn to the player to move'], ['false', '♔ Keep White at the bottom']])}`, {
      buttons: [{ label: '▶ Start game', value: 'go', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        for (const inp of $$('.party-name', sheet)) inp.oninput = () => { st[inp.dataset.k] = inp.value.trim(); };
        $('#cp-swap', sheet).onclick = () => {
          [st.white, st.black] = [st.black, st.white];
          $('[data-k="white"]', sheet).value = st.white;
          $('[data-k="black"]', sheet).value = st.black;
          sfx.tap();
        };
        for (const group of $$('.seg', sheet)) {
          for (const b of $$('.seg-btn', group)) b.onclick = () => {
            $$('.seg-btn', group).forEach((x) => x.classList.toggle('on', x === b));
            st[group.dataset.key] = b.dataset.v;
            sfx.tap();
          };
        }
      },
    }).then((r) => resolve(r === 'go' ? st : null));
  });
  if (!conf) return arcadeMenu('chess');
  update((d) => { d.chessParty = conf; });
  const names = { w: conf.white || 'White', b: conf.black || 'Black' };
  return playVersus('chess', new ChessVersus({ names, clock: conf.clock, autoFlip: String(conf.flip) === 'true' }), null, { chessParty: conf });
}

// ---------------------------------------------------------------- bluff pass & play (offline, 2-4 seats)
const BLUFF_SKILLS = [['Easy', 0.3], ['Normal', 0.6], ['Sharp', 0.9]];
const BLUFF_SEAT_TINT = ['#4fc3f7', '#f06292', '#ffb74d', '#ba68c8'];

/** One phone passed round the table. Cards stay hidden behind a "pass the phone" screen between people. */
async function bluffParty(again) {
  const saved = load().bluffParty || {};
  const seats = (again?.seats || saved.seats || ['human', 'human', 'ai', null]).slice();
  const names = [0, 1, 2, 3].map((i) => (again?.names || saved.names || [])[i] || '');
  let skill = again?.skill ?? saved.skill ?? 0.6;
  let fours = again?.fours ?? saved.fours ?? false;
  const people = (ss) => ss.filter((x) => x === 'human').length;
  const conf = again || await new Promise((resolve) => {
    const rowHtml = (i) => `<div class="party-row" data-i="${i}" style="--c:${BLUFF_SEAT_TINT[i]}">
        <span class="party-dot">${['♠️', '♥️', '♦️', '♣️'][i]}</span>
        <input class="party-name" maxlength="14" placeholder="Player ${i + 1}" value="${esc(names[i])}" aria-label="Seat ${i + 1} name">
        <div class="seg party-seat">${[['human', '🙂 Player'], ['ai', '🤖 Bot'], ['', '— Empty']].map(([v, l]) => `<button class="seg-btn" data-v="${v}">${l}</button>`).join('')}</div>
      </div>`;
    modal(`<h2>🃏 Bluff · pass & play</h2>
      <p class="muted small">One phone, passed round the table – no internet needed. Between turns the cards hide behind a <b>“pass the phone”</b> screen so nobody peeks.</p>
      <div class="party-rows">${[0, 1, 2, 3].map(rowHtml).join('')}</div>
      <h3>Bot skill</h3>
      <div class="seg bluff-skill">${BLUFF_SKILLS.map(([l, v]) => `<button class="seg-btn" data-s="${v}">${l}</button>`).join('')}</div>
      <h3>House rule</h3>
      <label class="rule"><input type="checkbox" id="bp-fours" ${fours ? 'checked' : ''}><span><b>🂡 Four of a kind is discarded</b><span class="small muted">Hold all four of a rank and you show them and throw them out. Off in the standard rules.</span></span></label>
      <p class="small muted party-hint"></p>`, {
      buttons: [{ label: '▶ Deal the cards', value: 'go', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        const sync = () => {
          for (const row of $$('.party-row', sheet)) {
            const i = Number(row.dataset.i);
            $$('.seg-btn', row).forEach((b) => b.classList.toggle('on', b.dataset.v === String(seats[i] || '')));
            $('.party-name', row).disabled = seats[i] !== 'human';
            row.classList.toggle('off', !seats[i]);
          }
          $$('.bluff-skill .seg-btn', sheet).forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === skill));
          const p = people(seats), total = seats.filter(Boolean).length;
          $('.bluff-skill', sheet).style.opacity = seats.includes('ai') ? 1 : 0.45;
          const each = total ? `${Math.floor(52 / total)}${52 % total ? '–' + Math.ceil(52 / total) : ''} cards each` : '';
          $('.party-hint', sheet).textContent = p < 1 ? 'Add at least one player.' : total < 2 ? 'A game needs at least 2 seats.' : `${p} player${p === 1 ? '' : 's'}${total > p ? ` + ${total - p} bot${total - p === 1 ? '' : 's'}` : ''} · ${each}`;
          const go = $$('.modal.open .btn', document).find((b) => /Deal the cards/.test(b.textContent));
          if (go) go.disabled = p < 1 || total < 2;
        };
        for (const row of $$('.party-row', sheet)) {
          const i = Number(row.dataset.i);
          for (const b of $$('.seg-btn', row)) b.onclick = () => { seats[i] = b.dataset.v || null; sfx.tap(); sync(); };
          $('.party-name', row).oninput = (e) => { names[i] = e.target.value.trim(); };
        }
        for (const b of $$('.bluff-skill .seg-btn', sheet)) b.onclick = () => { skill = Number(b.dataset.s); sfx.tap(); sync(); };
        $('#bp-fours', sheet).onchange = (e) => { fours = e.target.checked; sfx.tap(); };
        sync();
      },
    }).then((r) => resolve(r === 'go' ? { seats: seats.slice(), names: names.slice(), skill, fours } : null));
  });
  if (!conf || people(conf.seats) < 1 || conf.seats.filter(Boolean).length < 2) return arcadeMenu('bluff');
  update((d) => { d.bluffParty = conf; });
  const players = [];
  conf.seats.forEach((x, i) => { if (x) players.push({ human: x === 'human', name: x === 'human' ? (conf.names[i] || `Player ${i + 1}`).slice(0, 14) : '' }); });
  const seed = randSeed();
  const { BluffParty } = await import('./arcade/bluff.js');
  const sim = new BluffParty({ seed, players, skill: conf.skill, first: seed % players.length, rules: { fours: !!conf.fours } });
  return playBluffTable(sim, conf);
}

async function playBluffTable(sim, conf) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const mod = await VIEWS.bluff();
  const run = { kind: 'bluffParty', id: 'bluff', sim, conf };
  currentRun = run;
  setBackground(ARCADE_BY_ID.bluff.color);
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Pause">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="Bluff card table"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label">👥 Pass & play · ${sim.players.map((p) => esc(p.name)).join(' · ')}</div>`);
  applyTable(el, 'bluff');
  view = new mod.default({
    canvas: $('#ar-canvas', el),
    controls: $('#ar-controls', el),
    sim,
    reducedMotion: load().settings.reducedMotion,
    hooks: { onOver: () => endBluffParty(run), onQuit: () => arcadeMenu('bluff') },
  });
  $('#ar-pause', el).onclick = () => { sfx.tap(); pauseMenu(); };
}

async function endBluffParty(run) {
  if (run.ended || currentRun !== run || !run.sim.result) return;
  run.ended = true;
  const { sim } = run;
  const res = sim.result;
  const P = sim.players;
  P[res.order[0]].human ? sfx.win() : sfx.lose();
  noteGameEnd('bluff', false, 'versus');
  const medals = ['🥇', '🥈', '🥉', '4️⃣'];
  const rows = res.order.map((p, i) => `<div class="party-result ${i === 0 ? 'first' : ''}"><span class="medal">${medals[i]}</span><span class="grow"><b>${P[p].icon} ${esc(P[p].name)}</b><span class="small muted"> ${res.counts[p] ? `${res.counts[p]} card${res.counts[p] === 1 ? '' : 's'} left` : 'went out'} · 🕵️ ${res.caught[p]} caught · 🤫 ${res.escaped[p]} got away</span></span></div>`).join('');
  const r = await modal(`<h2>🃏 ${P[res.order[0]].icon} ${esc(P[res.order[0]].name)} wins!</h2><div class="party-results">${rows}</div>`, {
    dismissable: false,
    buttons: [
      { label: '🔀 Deal again (same players)', value: 'again', cls: 'green' },
      { label: '👥 Change players', value: 'setup', cls: 'blue' },
      { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' },
    ],
  });
  if (r === 'again') bluffParty(run.conf);
  else if (r === 'setup') bluffParty();
  else showHub();
}

// ---------------------------------------------------------------- bluff online (2–4 friends, each on their own phone)
const BLUFF_TABLE_TTL = 20 * 3600000;

function bluffTables() {
  const all = load().bluffOnline || {};
  return Object.entries(all).filter(([, t]) => Date.now() - (t.at || 0) < BLUFF_TABLE_TTL).sort((a, b) => b[1].at - a[1].at);
}
function rememberBluffTable(code, key) {
  update((d) => {
    d.bluffOnline = Object.fromEntries(Object.entries(d.bluffOnline || {}).filter(([, t]) => Date.now() - (t.at || 0) < BLUFF_TABLE_TTL));
    d.bluffOnline[code] = { key, at: Date.now() };
  });
}
function forgetBluffTable(code) { update((d) => { if (d.bluffOnline) delete d.bluffOnline[code]; }); }

async function bluffOnlineMenu() {
  if (!(await api.bluff.available())) {
    await modal(`<h2>🌐 Online Bluff</h2><p>Online Bluff needs the Tidepop game server – the server deals the cards and keeps everyone's hand secret.</p><p class="small muted">${api.inArtifact() ? 'This copy of the game runs without a server.' : 'You seem to be offline right now.'} You can still play against the bots, or pass one phone around.</p>`, { buttons: [{ label: 'OK', value: true }] });
    return arcadeMenu('bluff');
  }
  const open = bluffTables()[0];
  const r = await modal(`<h2>🌐 Bluff with friends</h2>
    <p class="muted small">Everyone plays on their own phone. The server deals and keeps every hand secret – you only ever see your own cards. Anyone can shout BLUFF the moment they doubt a play.</p>`, {
    buttons: [
      ...(open ? [{ label: `↩️ Back to table ${open[0]}`, value: 'back', cls: 'green' }] : []),
      { label: '➕ Create a table', value: 'create', cls: open ? 'blue' : 'green' },
      { label: '🔑 Join with a code', value: 'join', cls: 'blue' },
      { label: 'Back', value: null, cls: 'ghost' },
    ],
  });
  if (r === 'create') return bluffCreate();
  if (r === 'join') return bluffJoin();
  if (r === 'back') return bluffOpen(open[0], open[1].key);
  return arcadeMenu('bluff');
}

async function bluffCreate() {
  const saved = load().bluffOnlineOpts || {};
  let size = saved.size || 4, bots = saved.bots ?? true, fours = !!saved.fours, skill = saved.skill ?? 0.6;
  const r = await modal(`<h2>➕ New Bluff table</h2>
    <h3>Seats at the table</h3>
    <div class="seg" id="bo-size">${[2, 3, 4].map((n) => `<button class="seg-btn ${n === size ? 'on' : ''}" data-n="${n}">${n} seats</button>`).join('')}</div>
    <label class="rule"><input type="checkbox" id="bo-bots" ${bots ? 'checked' : ''}><span><b>🤖 Fill empty seats with bots</b><span class="small muted">Otherwise the table is just the people who joined</span></span></label>
    <div class="seg bluff-skill" id="bo-skill">${BLUFF_SKILLS.map(([l, v]) => `<button class="seg-btn ${v === skill ? 'on' : ''}" data-s="${v}">${l} bots</button>`).join('')}</div>
    <label class="rule"><input type="checkbox" id="bo-fours" ${fours ? 'checked' : ''}><span><b>🂡 Four of a kind is discarded</b><span class="small muted">House rule – off in the standard rules</span></span></label>`, {
    buttons: [{ label: '▶ Create the table', value: 'go', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
    onOpen: (sheet) => {
      for (const b of $$('#bo-size .seg-btn', sheet)) b.onclick = () => { size = Number(b.dataset.n); $$('#bo-size .seg-btn', sheet).forEach((x) => x.classList.toggle('on', x === b)); sfx.tap(); };
      for (const b of $$('#bo-skill .seg-btn', sheet)) b.onclick = () => { skill = Number(b.dataset.s); $$('#bo-skill .seg-btn', sheet).forEach((x) => x.classList.toggle('on', x === b)); sfx.tap(); };
      $('#bo-bots', sheet).onchange = (e) => { bots = e.target.checked; $('#bo-skill', sheet).style.opacity = bots ? 1 : 0.45; };
      $('#bo-skill', sheet).style.opacity = bots ? 1 : 0.45;
      $('#bo-fours', sheet).onchange = (e) => { fours = e.target.checked; };
    },
  });
  if (r !== 'go') return bluffOnlineMenu();
  update((d) => { d.bluffOnlineOpts = { size, bots, fours, skill }; });
  const code = newCode();
  try {
    const s = await api.bluff.create(code, { size, bots, fours, skill });
    rememberBluffTable(code, s.key);
    return bluffLobby(code, s.key, s);
  } catch (e) {
    toast(e.message || "Couldn't create the table");
    return bluffOnlineMenu();
  }
}

async function bluffJoin(prefill = '') {
  let code = prefill;
  if (!code) {
    const r = await modal(`<h2>🔑 Join a Bluff table</h2><p class="muted small">Ask your friend for their 5-letter code.</p>
      <input id="bj-code" maxlength="5" autocomplete="off" autocapitalize="characters" placeholder="ABCDE" style="text-align:center;font-size:1.6rem;letter-spacing:6px;width:100%;text-transform:uppercase">`, {
      buttons: [{ label: 'Join', value: 'go', cls: 'green' }, { label: 'Cancel', value: null, cls: 'ghost' }],
      row: true,
      onOpen: (sheet) => { const i = $('#bj-code', sheet); i.oninput = () => { code = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); i.value = code; }; setTimeout(() => i.focus(), 50); },
    });
    if (r !== 'go') return bluffOnlineMenu();
    if (!validCode(code)) { toast('Codes are 5 letters/numbers, like K7PQX'); return bluffJoin(); }
  }
  try {
    const s = await api.bluff.join(code);
    rememberBluffTable(code, s.key);
    return s.started ? playBluffOnline(code, s.key) : bluffLobby(code, s.key, s);
  } catch (e) {
    toast(e.message || "Couldn't join that table");
    return prefill ? showHub() : bluffJoin();
  }
}

async function bluffOpen(code, key) {
  try {
    const s = await api.bluff.get(code, key);
    if (!s.started) return bluffLobby(code, key, s);
    return playBluffOnline(code, key, s);
  } catch {
    forgetBluffTable(code);
    toast('That table has closed');
    return bluffOnlineMenu();
  }
}

/** Waiting room: the code to share, who's here, and (for the host) the Deal button. */
async function bluffLobby(code, key, first) {
  let state = first, stop = false, timer = null;
  const seatsHtml = (s) => {
    const rows = [];
    for (let i = 0; i < s.size; i++) {
      const p = s.seats[i];
      rows.push(p ? `<div class="party-result ${p.you ? 'first' : ''}"><span class="medal">${['♠️', '♥️', '♦️', '♣️'][i]}</span><span class="grow"><b>${esc(p.name)}</b>${i === 0 ? ' <span class="small muted">· host</span>' : ''}${p.you ? ' <span class="small muted">· you</span>' : ''}</span></div>`
        : `<div class="party-result" style="opacity:.55"><span class="medal">${['♠️', '♥️', '♦️', '♣️'][i]}</span><span class="grow small muted">${s.bots ? '🤖 a bot will sit here' : 'waiting for a friend…'}</span></div>`);
    }
    return rows.join('');
  };
  const people = (s) => s.seats.filter((x) => !x.bot).length;
  const hint = (s) => (s.host ? (people(s) < 2 ? 'Share the code – you need at least one friend at the table.' : `Ready! ${people(s)} people${s.bots && s.size > people(s) ? ` + ${s.size - people(s)} bot${s.size - people(s) === 1 ? '' : 's'}` : ''}. Deal when everyone's here.`) : `Waiting for ${esc(s.seats[0]?.name || 'the host')} to deal…`);
  const r = await modal(`<h2>🃏 Bluff table</h2>
    <p class="small muted center">Table code</p>
    <div class="center" style="font:800 2.2rem ui-monospace,Menlo,monospace;letter-spacing:8px;margin:2px 0 6px">${code}</div>
    <div class="party-results" id="bl-seats">${seatsHtml(first)}</div>
    <p class="small muted center" id="bl-hint">${hint(first)}</p>`, {
    dismissable: false,
    buttons: [
      ...(first.host ? [{ label: '🃏 Deal the cards', value: 'deal', cls: 'green' }] : []),
      { label: '📤 Share the code', value: 'share', cls: 'blue' },
      { label: first.host ? 'Close the table' : 'Leave', value: 'leave', cls: 'ghost' },
    ],
    onOpen: (sheet) => {
      const deal = $$('.modal.open .btn', document).find((b) => /Deal the cards/.test(b.textContent));
      const paint = () => {
        $('#bl-seats', sheet).innerHTML = seatsHtml(state);
        $('#bl-hint', sheet).innerHTML = hint(state);
        if (deal) deal.disabled = people(state) < 2;
      };
      paint();
      const poll = async () => {
        if (stop) return;
        try {
          state = await api.bluff.get(code, key);
          if (state.started) { stop = true; closeModal('started'); return; }
          paint();
        } catch (e) {
          if (e.status === 404 || e.status === 403) { stop = true; closeModal('closed'); return; }
        }
        if (!stop) timer = setTimeout(poll, 1500);
      };
      timer = setTimeout(poll, 1500);
    },
  });
  stop = true;
  clearTimeout(timer);
  if (r === 'started') return playBluffOnline(code, key);
  if (r === 'closed') { forgetBluffTable(code); toast('The host closed the table'); return bluffOnlineMenu(); }
  if (r === 'share') {
    await shareText(`🃏 Play Bluff with me on Tidepop! Open Bluff → Play online → Join with code ${code}\n${location.origin}${location.pathname}?ref=bluff`);
    return bluffLobby(code, key, state);
  }
  if (r === 'deal') {
    try {
      await api.bluff.act(code, key, 'start');
      return playBluffOnline(code, key);
    } catch (e) {
      toast(e.message || "Couldn't deal");
      return bluffLobby(code, key, state);
    }
  }
  // leave
  api.bluff.act(code, key, 'leave').catch(() => {});
  forgetBluffTable(code);
  return bluffOnlineMenu();
}

async function playBluffOnline(code, key, s0) {
  let s = s0;
  try { s = await api.bluff.get(code, key, 0); } catch { if (!s) { toast('That table has closed'); return bluffOnlineMenu(); } }
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const mod = await VIEWS.bluff();
  const { OnlineBluff } = await import('./arcade/bluff-online.js');
  rememberBluffTable(code, key);
  const run = { kind: 'bluffOnline', id: 'bluff', code, key, round: s.round };
  const sim = new OnlineBluff({
    code, key, state: s,
    onEvents: (evs) => { if (currentRun === run && view) view.enqueue(evs); },
    onState: () => { if (currentRun === run) view?.refresh(); },
    onError: (msg) => toast(msg),
  });
  run.sim = sim;
  currentRun = run;
  setBackground(ARCADE_BY_ID.bluff.color);
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Pause">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="Bluff card table"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label">🌐 Table ${code} · ${sim.players.map((p) => esc(p.name)).join(' · ')}</div>`);
  applyTable(el, 'bluff');
  view = new mod.default({
    canvas: $('#ar-canvas', el),
    controls: $('#ar-controls', el),
    sim,
    reducedMotion: load().settings.reducedMotion,
    hooks: { onOver: () => endBluffOnline(run), onQuit: () => leaveBluffOnline(run) },
  });
  $('#ar-pause', el).onclick = () => { sfx.tap(); pauseMenu(); };
  sim.start();
}

async function leaveBluffOnline(run) {
  const ok = await modal('<h2>Leave the table?</h2><p>A bot will take your seat so your friends can play on.</p>', { buttons: [{ label: 'Leave', value: true, cls: 'green' }, { label: 'Stay', value: false, cls: 'ghost' }], row: true });
  if (!ok) return;
  run.sim.quit();
  forgetBluffTable(run.code);
  arcadeMenu('bluff');
}

async function endBluffOnline(run) {
  if (run.ended || currentRun !== run || !run.sim.result) return;
  run.ended = true;
  const { sim } = run;
  sim.stop();
  const res = sim.result;
  const P = sim.players;
  res.order[0] === sim.me ? sfx.win() : sfx.lose();
  noteGameEnd('bluff', false, 'versus');
  const medals = ['🥇', '🥈', '🥉', '4️⃣'];
  const rows = res.order.map((p, i) => `<div class="party-result ${p === sim.me ? 'first' : ''}"><span class="medal">${medals[i]}</span><span class="grow"><b>${P[p].icon} ${esc(P[p].name)}</b>${p === sim.me ? ' <span class="small muted">· you</span>' : ''}<span class="small muted"> ${res.counts[p] ? `${res.counts[p]} card${res.counts[p] === 1 ? '' : 's'} left` : 'went out'} · 🕵️ ${res.caught[p]} caught · 🤫 ${res.escaped[p]} got away</span></span></div>`).join('');
  const host = sim.state.host;
  const r = await modal(`<h2>🃏 ${P[res.order[0]].icon} ${esc(P[res.order[0]].name)} wins!</h2><div class="party-results">${rows}</div>${host ? '' : '<p class="small muted center">The host can deal again for everyone.</p>'}`, {
    dismissable: false,
    buttons: [
      ...(host ? [{ label: '🔀 Deal again', value: 'again', cls: 'green' }] : [{ label: '⏳ Wait for the next deal', value: 'wait', cls: 'green' }]),
      { label: '🚪 Leave the table', value: 'leave', cls: 'ghost' },
    ],
  });
  if (r === 'again') {
    try { await api.bluff.act(run.code, run.key, 'start'); return playBluffOnline(run.code, run.key); } catch (e) { toast(e.message || "Couldn't deal"); return bluffOnlineMenu(); }
  }
  if (r === 'wait') return bluffWaitNextDeal(run);
  api.bluff.act(run.code, run.key, 'leave').catch(() => {});
  forgetBluffTable(run.code);
  return arcadeMenu('bluff');
}

async function bluffWaitNextDeal(run) {
  let stop = false, timer = null;
  const r = await modal(`<h2>⏳ Next deal</h2><p class="center">Waiting for the host to deal again…</p>`, {
    dismissable: false,
    buttons: [{ label: '🚪 Leave the table', value: 'leave', cls: 'ghost' }],
    onOpen: () => {
      const poll = async () => {
        if (stop) return;
        try {
          const s = await api.bluff.get(run.code, run.key);
          if (s.started && s.round > run.round && !s.over) { stop = true; closeModal('dealt'); return; }
        } catch (e) { if (e.status === 404 || e.status === 403) { stop = true; closeModal('closed'); return; } }
        timer = setTimeout(poll, 1500);
      };
      timer = setTimeout(poll, 1500);
    },
  });
  stop = true;
  clearTimeout(timer);
  if (r === 'dealt') return playBluffOnline(run.code, run.key);
  if (r === 'leave') api.bluff.act(run.code, run.key, 'leave').catch(() => {});
  forgetBluffTable(run.code);
  return arcadeMenu('bluff');
}

// ---------------------------------------------------------------- ludo pass & play (offline, 2-4 players)
const PARTY_PRESETS = {
  2: ['human', null, 'human', null],
  3: ['human', 'human', 'human', null],
  4: ['human', 'human', 'human', 'human'],
};

/** One phone on the table, 2-4 people (plus optional bots). Works fully offline. */
async function ludoParty(again) {
  const saved = load().ludoParty || {};
  let seats = again?.seats || saved.seats || PARTY_PRESETS[2].slice();
  const names = [0, 1, 2, 3].map((i) => (again?.names || saved.names || [])[i] || '');
  let bots = again?.bots ?? saved.bots ?? false;
  const playersOf = (ss) => ss.filter((x) => x === 'human').length;
  let setupRead = null;
  const conf = again || await new Promise((resolve) => {
    const rowHtml = (i) => {
      const [n, hex, dot] = LUDO_COLOURS[i];
      const cap = n[0].toUpperCase() + n.slice(1);
      return `<div class="party-row" data-i="${i}" style="--c:${hex}">
        <span class="party-dot">${dot}</span>
        <input class="party-name" maxlength="14" placeholder="${cap}" value="${esc(names[i])}" aria-label="${cap} player name" ${seats[i] === 'human' ? '' : 'disabled'}>
        <div class="seg party-seat">${[['human', '🙂 Player'], ['ai', '🤖 Bot'], ['', '— Empty']].map(([v, l]) => `<button class="seg-btn ${String(seats[i] || '') === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
      </div>`;
    };
    modal(`<h2>👥 Pass & play</h2>
      <p class="muted small">One phone, passed around the table – no internet needed. Each player taps the dice on their turn.</p>
      <h3>How many players?</h3>
      <div class="seg party-count">${[2, 3, 4].map((n) => `<button class="seg-btn ${playersOf(seats) === n ? 'on' : ''}" data-n="${n}">${n} players</button>`).join('')}</div>
      <div class="party-rows">${[0, 1, 2, 3].map(rowHtml).join('')}</div>
      <p class="small muted party-hint"></p>
      ${ludoSetupHtml({ bots: true, teams: true })}`, {
      buttons: [{ label: '▶ Start game', value: 'go', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        const sync = () => {
          for (const row of $$('.party-row', sheet)) {
            const i = Number(row.dataset.i);
            $$('.seg-btn', row).forEach((b) => b.classList.toggle('on', b.dataset.v === String(seats[i] || '')));
            const inp = $('.party-name', row);
            inp.disabled = seats[i] !== 'human';
            row.classList.toggle('off', !seats[i]);
          }
          const p = playersOf(seats);
          $$('.party-count .seg-btn', sheet).forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === p));
          const total = seats.filter(Boolean).length;
          const hint = $('.party-hint', sheet);
          hint.textContent = p < 1 ? 'Add at least one player.' : total < 2 ? 'A game needs at least 2 seats.' : `${p} player${p === 1 ? '' : 's'}${total > p ? ` + ${total - p} bot${total - p === 1 ? '' : 's'}` : ''} · the first player sits bottom-left`;
          const go = $$('.modal.open .btn', document).find((b) => /Start game/.test(b.textContent));
          if (go) go.disabled = p < 1 || total < 2;
        };
        for (const b of $$('.party-count .seg-btn', sheet)) b.onclick = () => {
          seats = PARTY_PRESETS[Number(b.dataset.n)].slice();
          if (bots) seats = seats.map((x) => x || 'ai');
          sfx.tap(); sync();
        };
        for (const row of $$('.party-row', sheet)) {
          const i = Number(row.dataset.i);
          for (const b of $$('.seg-btn', row)) b.onclick = () => { seats[i] = b.dataset.v || null; bots = seats.includes('ai'); sfx.tap(); sync(); };
          $('.party-name', row).oninput = (e) => { names[i] = e.target.value.trim(); };
        }
        wireLudoSetup(sheet);
        for (const b of $$('.actions .btn', sheet)) b.addEventListener('click', () => { setupRead = readLudoSetup(sheet); }, true);
        sync();
      },
    }).then((r) => resolve(r === 'go' ? { seats: seats.slice(), names: names.slice(), bots, ...(setupRead || {}) } : null));
  });
  if (!conf || playersOf(conf.seats) < 1 || conf.seats.filter(Boolean).length < 2) return arcadeMenu('ludo');
  update((d) => { d.ludoParty = conf; });
  const nm = {};
  conf.seats.forEach((x, i) => { if (x === 'human' && conf.names[i]) nm[i] = conf.names[i]; });
  const first = conf.seats.findIndex((x) => x === 'human');
  const rules = conf.rules || load().ludoRules || {};
  // Team Up needs all four seats: empty seats become bots
  const tableSeats = rules.teams ? conf.seats.map((x) => x || 'ai') : conf.seats;
  return playVersus('ludo', new LudoVersus({ seed: randSeed(), seats: tableSeats, names: nm, first, rules, skill: conf.skill ?? load().ludoSkill ?? 0.6 }), null, { party: conf });
}

async function createOnline(id) {
  let opts;
  if (id === 'chess') {
    const side = await modal('<h2>♟️ Pick your colour</h2>', { buttons: [{ label: '♔ White (moves first)', value: 'w' }, { label: '♚ Black', value: 'b', cls: 'blue' }, { label: '🎲 Random', value: 'r', cls: 'ghost' }] });
    if (!side) return versusMenu(id);
    opts = { hostSide: side === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : side };
  } else {
    const me = await pickLudoColour();
    if (me === null) return versusMenu(id);
    const hr = { ...(load().ludoRules || {}) };
    let players = 2, bots = false;
    const b = await modal(`<h2>🎲 Online Ludo</h2><p class="small">You are <b>${LUDO_COLOURS[me][2]} ${LUDO_COLOURS[me][0]}</b>. Everyone rolls on their own phone – the server rolls the dice. The first friend to join sits opposite you (your partner in Team Up).</p>
      <div class="seg" role="group" aria-label="How many people"><button class="seg-btn on" data-n="2">2 people</button><button class="seg-btn" data-n="3">3 people</button><button class="seg-btn" data-n="4">4 people</button></div>
      <label class="rule"><input type="checkbox" id="ol-bots"><span><b>Fill empty seats with bots</b></span></label>
      <label class="rule"><input type="checkbox" data-rule="teams" ${hr.teams ? 'checked' : ''}><span><b>🤝 Team Up</b><span class="small muted">You and the person opposite play together (4 people, or 2 + bots)</span></span></label>
      <div class="rule-list">${LUDO_RULES.map(([k, name, desc]) => `<label class="rule"><input type="checkbox" data-rule="${k}" ${hr[k] ? 'checked' : ''}><span><b>${name}</b><span class="small muted">${desc}</span></span></label>`).join('')}</div>`, {
      buttons: [{ label: '▶ Create the table', value: 'go', cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
      onOpen: (sheet) => {
        for (const bt of $$('[data-n]', sheet)) bt.onclick = () => { players = Number(bt.dataset.n); $$('[data-n]', sheet).forEach((x) => x.classList.toggle('on', x === bt)); };
        $('#ol-bots', sheet).onchange = (e) => { bots = e.target.checked; };
        for (const cb of $$('[data-rule]', sheet)) cb.onchange = () => { hr[cb.dataset.rule] = cb.checked; };
      },
    });
    if (!b) return versusMenu(id);
    update((d) => { d.ludoRules = { ...(d.ludoRules || {}), ...hr }; });
    opts = { bots: bots || (hr.teams && players < 4), hostColour: me, players, rules: { master: !!hr.master, joda: !!hr.joda, quick: !!hr.quick, teams: !!hr.teams && (players === 4 || bots || players === 2) } };
  }
  const code = newCode();
  try {
    await api.matches.create(code, id, randSeed(), opts);
  } catch (e) {
    toast(e.message || "Couldn't create the match");
    return versusMenu(id);
  }
  update((d) => { d.versus = { ...(d.versus || {}), [code]: { game: id, role: 'host', at: Date.now() } }; });
  openOnline(code, true);
}

async function joinOnline() {
  let code = '';
  const r = await modal(`<h2>🔑 Join a match</h2><p class="muted small">Ask your friend for their 5-letter code.</p>
    <input id="j-code" maxlength="5" autocomplete="off" autocapitalize="characters" placeholder="ABCDE" style="text-align:center;font-size:1.6rem;letter-spacing:6px;width:100%;text-transform:uppercase">`, {
    buttons: [{ label: 'Join', value: 'go', cls: 'green' }, { label: 'Cancel', value: null, cls: 'ghost' }],
    row: true,
    onOpen: (sheet) => { const i = $('#j-code', sheet); i.oninput = () => { code = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); i.value = code; }; setTimeout(() => i.focus(), 50); },
  });
  if (r !== 'go') return showHub();
  if (!validCode(code)) { toast('Codes are 5 letters/numbers, like K7PQX'); return joinOnline(); }
  try {
    let m;
    try { m = await api.matches.join(code); } catch (e) {
      if (e.status !== 404 || !(await api.bluff.available())) throw e;
      return bluffJoin(code); // a Bluff table code
    }
    update((d) => { d.versus = { ...(d.versus || {}), [code]: { game: m.game, role: m.me || 'guest', at: Date.now() } }; });
    if (m.game === 'ludo') {
      const r2 = m.opts.rules || {};
      const on = LUDO_RULES.filter(([k]) => r2[k]).map(([, n, desc]) => `<li><b>${esc(n)}</b> – ${esc(desc)}</li>`);
      await modal(`<h2>🎲 You're in!</h2><p>${Number.isInteger(m.mySeat) ? `You play <b>${LUDO_COLOURS[m.mySeat][2]} ${LUDO_COLOURS[m.mySeat][0]}</b>.` : ''} ${(m.players || 2) > 2 ? `A table for ${m.players}.` : ''}</p><p class="small"><b>House rules:</b></p><ul class="small">${on.length ? on.join('') : '<li>Classic rules</li>'}</ul>`, { buttons: [{ label: '▶ Play', value: true, cls: 'green' }] });
    }
    openOnline(code);
  } catch (e) {
    toast(e.message || "Couldn't join that match");
    joinOnline();
  }
}

async function openOnline(code, justCreated) {
  let m;
  try { m = await api.matches.get(code); } catch { m = null; }
  if (!m || !m.me) { toast('That match has expired'); update((d) => { if (d.versus) delete d.versus[code]; }); return showHub(); }
  const sim = rebuild(m, m.me);
  playVersus(m.game, sim, { code, role: m.me, match: m, justCreated });
}

function myMovesOf(sim, id, role, match) {
  if (id === 'chess') {
    const side = role === 'host' ? match.opts.hostSide : match.opts.hostSide === 'w' ? 'b' : 'w';
    return sim.moves.filter((_, i) => (i % 2 === 0 ? 'w' : 'b') === side);
  }
  const hs = Number.isInteger(match.opts.hostColour) ? match.opts.hostColour : 0;
  const seat = Number.isInteger(match.mySeat) ? match.mySeat : role === 'host' ? hs : (hs + 2) % 4;
  return sim.moves.filter(([x]) => x === seat).map(([, t]) => t);
}

async function playVersus(id, sim, online, extra = {}) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const g = ARCADE_BY_ID[id];
  const mod = await VIEWS[id]();
  setBackground(g.color);
  const run = { kind: 'versus', id, sim, online, casual: extra.casual, party: extra.party, chessParty: extra.chessParty };
  currentRun = run;
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Menu">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="${esc(g.title)} board"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label" id="ar-label"></div>`);
  applyTable(el, id);
  const refresh = () => {
    const box = $('#ar-hud', el);
    if (!box) return;
    let stats;
    if (id === 'chess') {
      const c = sim.game.history.filter((h) => h.captured);
      stats = [
        { label: 'Mode', value: online ? `🌐 ${online.code}` : sim.level ? `🤖 ${CASUAL_LEVELS[sim.level - 1].name}` : '📱 Pass & play', big: true },
        { label: 'Move', value: Math.floor(sim.game.ply / 2) + 1 },
        { label: 'Captures', value: c.length },
      ];
    } else {
      stats = [
        { label: 'Mode', value: online ? `🌐 ${online.code}` : '📱 Pass & play', big: true },
        { label: 'Turn', value: `${LUDO_COLOURS[sim.game.turn][2]} ${esc(sim.labelOf(sim.game.turn))}` },
      ];
    }
    box.innerHTML = stats.map((h) => `<div class="hstat ${h.big ? 'big' : ''}"><span class="lbl">${esc(String(h.label))}</span><b>${h.value}</b></div>`).join('');
    const lbl = $('#ar-label', el);
    if (lbl) lbl.innerHTML = online ? (online.match.joined || online.joinedNow ? `Playing ${Array.isArray(online.match.seats) && online.match.seats.length > 2 ? `${online.match.seats.length} friends` : esc(online.role === 'host' ? online.match.guestName || 'your friend' : online.match.hostName || 'your friend')} · moves sync automatically` : `Waiting for a friend to join with code <b>${online.code}</b>`) : sim.level ? `Casual game vs ${esc(CASUAL_LEVELS[sim.level - 1].name)} (${CASUAL_LEVELS[sim.level - 1].elo})${sim.clock ? '' : ' · no clock'}` : 'Friendly game · not ranked';
  };
  let pushed = online ? myMovesOf(sim, id, online.role, online.match).length : 0;
  let applied = online ? (online.role === 'host' ? online.match.guestMoves : online.match.hostMoves).length : 0;
  if (online && id === 'ludo' && sim.dice) {
    // server dice: post the roll, the server answers with the die
    sim.onNeedDie = async (seat) => {
      const mine = [...myMovesOf(sim, id, online.role, online.match), 'r'];
      const res = await api.matches.push(online.code, mine);
      if (!Array.isArray(res?.dice)) throw new Error('no die');
      sim.dice[seat] = res.dice;
      pushed = mine.length;
    };
  }
  const pushMine = () => {
    if (!online) return;
    const mine = myMovesOf(sim, id, online.role, online.match);
    if (mine.length === pushed) return;
    pushed = mine.length;
    api.matches.push(online.code, mine).catch(() => toast('Move not sent yet – check your connection'));
  };
  view = new mod.default({
    canvas: $('#ar-canvas', el),
    controls: $('#ar-controls', el),
    sim,
    reducedMotion: load().settings.reducedMotion,
    hooks: {
      onChange: () => { refresh(); pushMine(); },
      onRound: () => { pushMine(); },
      onReact: online ? (emoji) => { api.matches.react(online.code, emoji).catch(() => {}); } : undefined,
      onOver: () => endVersus(run),
      onDraw: async () => {
        if (sim.offerDraw) {
          const ok = sim.offerDraw();
          if (ok) { toast('🤝 The bot accepts a draw'); endVersus(run); }
          else toast(sim.moves.length < 20 ? 'The bot wants to play on – too early for a draw' : 'The bot declines – it thinks it is better');
          return;
        }
        if (sim.local) {
          const asker = sim.names[sim.game.turn], other = sim.names[sim.game.turn === 'w' ? 'b' : 'w'];
          const r = await modal(`<h2>½ Draw offer</h2><p><b>${esc(asker)}</b> offers a draw. <b>${esc(other)}</b>, do you accept?</p>`, { buttons: [{ label: 'Accept draw', value: true, cls: 'green' }, { label: 'Play on', value: false, cls: 'ghost' }], row: true });
          if (r) { sim.agreeDraw(); endVersus(run); }
        }
      },
      onQuit: async () => {
        const chessy = id === 'chess';
        const ok = await modal(`<h2>${online || chessy ? 'Resign this game?' : 'End this game?'}</h2>${chessy ? `<p class="muted">${sim.local ? `${esc(sim.names[sim.game.turn])} resigns – the other side wins.` : 'Your opponent wins the game.'}</p>` : ''}`, { buttons: [{ label: online || chessy ? '🏳️ Resign' : 'End game', value: true, cls: 'red' }, { label: 'Keep playing', value: false, cls: 'ghost' }], row: true });
        if (!ok) return;
        if (online) api.matches.resign(online.code).catch(() => {});
        sim.resign();
        endVersus(run);
      },
    },
  });
  if (id === 'chess' && sim.game.history.length) {
    const h = sim.game.history[sim.game.history.length - 1];
    view.lastMove = [h.uci.slice(0, 2), h.uci.slice(2, 4)].map((x) => 'abcdefgh'.indexOf(x[0]) + (8 - Number(x[1])) * 8);
  }
  $('#ar-pause', el).onclick = () => { sfx.tap(); versusPause(run); };
  refresh();
  if (online) {
    const flush = () => { if (document.hidden) pushMine(); };
    document.addEventListener('visibilitychange', flush);
    const stopFlush = () => document.removeEventListener('visibilitychange', flush);
    run.stopFlush = stopFlush;
    if (online.justCreated) shareCode(online.code, id);
    // a table where nobody moves for a while: say who we're waiting for, then offer their seat to a bot
    const checkStall = (m) => {
      if (id !== 'ludo' || !Array.isArray(m?.seats) || sim.over || currentRun !== run) return;
      const mySeat = sim.mySide;
        const total = (m.seats || []).reduce((n, x) => n + (x.moves?.length || 0), 0);
        if (online.stallTotal !== total || sim.game.turn === mySeat || sim.over) { online.stallTotal = total; online.stallAt = Date.now(); online.stallAsked = false; }
        else if (!online.stallAsked && Date.now() - online.stallAt > 50000 && !sim.isAi(sim.game.turn)) {
          online.stallAsked = true;
          api.matches.botify(online.code, sim.game.turn).catch(() => { online.stallAsked = false; online.stallAt = Date.now(); });
        } else if (Date.now() - online.stallAt > 12000 && Date.now() - (online.stallToastAt || 0) > 20000) { online.stallToastAt = Date.now(); toast(`Waiting for ${sim.labelOf(sim.game.turn)}… a bot steps in after a minute`); }
    };
    run.stopWatch = api.matches.watch(online.code, (m) => {
      if (!m || currentRun !== run) return;
      if (m.joined && !online.match.joined) { online.match = m; online.joinedNow = true; toast(`🎉 ${m.me === 'host' ? m.guestName : m.hostName} joined!`); sfx.win(); }
      // the other player's reaction floats up from their name tag
      const theirs = online.role === 'host' ? m.guestReact : m.hostReact;
      if (id === 'ludo' && !Array.isArray(m.seats) && theirs && theirs.at !== online.lastReact && view?.react) {
        if (online.lastReact !== undefined) {
          const hs0 = Number.isInteger(m.opts.hostColour) ? m.opts.hostColour : 0;
          view.react(online.role === 'host' ? (hs0 + 2) % 4 : hs0, theirs.e);
        }
        online.lastReact = theirs.at;
      } else if (online.lastReact === undefined) online.lastReact = theirs?.at ?? null;
      online.match = m;
      if (id === 'chess') {
        const hs = m.opts.hostSide, gs = hs === 'w' ? 'b' : 'w';
        sim.names = { [hs]: m.hostName || 'Host', [gs]: m.guestName || 'Guest' };
      } else {
        const hs = Number.isInteger(m.opts.hostColour) ? m.opts.hostColour : 0;
        sim.names = { [hs]: online.role === 'host' ? 'You' : m.hostName || 'Host', [(hs + 2) % 4]: online.role === 'guest' ? 'You' : m.guestName || 'Guest' };
      }
      // Ludo for 2–4: play every other person's moves in turn order (bots move by themselves)
      if (id === 'ludo' && Array.isArray(m.seats)) {
        const mySeat = sim.mySide;
        for (const x of m.seats) {
          if (x.seat === mySeat) continue;
          if (x.react && x.react.at !== online.reacts?.[x.seat]) {
            if (online.reacts && online.reacts[x.seat] !== undefined) view?.react?.(x.seat, x.react.e);
            (online.reacts ||= {})[x.seat] = x.react.at;
          } else (online.reacts ||= {})[x.seat] ??= x.react?.at ?? null;
          if (x.name) sim.names[x.seat] = x.name;
        }
        if (m.botFrom && Object.keys(m.botFrom).some((k) => sim.botFrom[k] === undefined)) {
          Object.assign(sim.botFrom, m.botFrom);
          sim.runBots();
          toast('🤖 A bot is playing for the friend who left');
        }
        for (let guard = 0; guard < 400 && !sim.over; guard++) {
          const seat = sim.game.turn;
          if (seat === mySeat) break;
          const x = m.seats.find((y) => y.seat === seat);
          if (!x) break; // a bot, or nobody has joined that seat yet
          const done = sim.moves.filter(([s0]) => s0 === seat).length;
          const mv = x.moves[done];
          if (mv === undefined) break;
          if (sim.dice && Array.isArray(x.dice)) sim.dice[seat] = [...x.dice];
          const res = sim.apply(seat, mv);
          if (!res.ok) break;
          view.remoteEvents(res.events);
        }
        refresh();
      }
      const opp = online.role === 'host' ? m.guestMoves : m.hostMoves;
      while (!(id === 'ludo' && Array.isArray(m.seats)) && applied < opp.length && !sim.over) {
        const mv = opp[applied];
        let res;
        if (id === 'chess') {
          if (sim.game.turn === sim.mySide) break;
          res = sim.apply(mv);
          if (res.ok) view.remoteMoved(res.human);
        } else {
          const hs = Number.isInteger(m.opts.hostColour) ? m.opts.hostColour : 0;
          const seat = online.role === 'host' ? (hs + 2) % 4 : hs;
          if (sim.game.turn !== seat) break;
          if (sim.dice) sim.dice[seat] = [...((online.role === 'host' ? m.guestDice : m.hostDice) || [])];
          res = sim.apply(seat, mv);
          if (res.ok) view.remoteEvents(res.events);
        }
        if (!res.ok) break;
        applied++;
        if (res.end && id === 'chess') setTimeout(() => endVersus(run), 900);
      }
      if (m.resigned && !sim.over) {
        const them = m.resigned !== online.role;
        sim.resign(id === 'chess' ? (them ? (sim.mySide === 'w' ? 'b' : 'w') : sim.mySide) : undefined);
        toast(them ? '🏳️ Your friend resigned' : 'You resigned');
        endVersus(run);
      }
      refresh();
      if (id === 'ludo' && sim.over) setTimeout(() => endVersus(run), 1500);
      checkStall(m);
    }, 2500, checkStall);
  }
}

function shareCode(code, id) {
  const g = ARCADE_BY_ID[id];
  modal(`<h2>${g.icon} Match created!</h2><p>Send this code to a friend. They open Tidepop → ${esc(g.title)} → Play a friend → Join.</p>
    <div class="big-score" style="letter-spacing:8px">${code}</div>
    <p class="muted small">You can start ${id === 'chess' ? 'if you play White' : 'right away'} – their moves appear here as soon as they play.</p>`, {
    buttons: [{ label: '📤 Share code', value: 'share', cls: 'blue' }, { label: 'Got it', value: null, cls: 'ghost' }], row: true,
  }).then((r) => { if (r === 'share') shareText(`Play ${g.title} with me on Tidepop! Join code: ${code}\n${location.origin}${location.pathname}?ref=code`); });
}

async function versusPause(run) {
  // Ludo: the 3D table look can be switched off (raised board, cube-shaped die)
  const view3d = run.id === 'ludo' ? `<div class="setting"><span>🧊 3D view</span><button class="switch" role="switch" data-k="ludo3d" aria-checked="${load().settings.ludo3d !== false}"></button></div>` : '';
  const r = await modal(`<h2>Menu</h2>${view3d}`, { buttons: [{ label: '▶ Resume', value: null, cls: 'green' }, { label: run.online ? '🏳️ Resign' : '🏁 End game', value: 'end', cls: 'ghost' }, { label: run.online ? '🕹️ Back to arcade (match stays open)' : '🕹️ Back to arcade', value: 'hub', cls: 'ghost' }], onOpen: (sheet) => wireSwitches(sheet) });
  if (run.id === 'ludo' && view) { view.trayPos = null; view.placeReactions?.(); }
  if (r === 'end') view?.hooks.onQuit?.();
  else if (r === 'hub') { run.stopWatch?.(); showHub(); }
}

async function endVersus(run) {
  if (run.ended) return;
  run.ended = true;
  run.stopWatch?.();
  run.stopFlush?.();
  const { sim, id, online } = run;
  const firstShow = !run.recorded;
  run.recorded = true;
  if (firstShow) noteGameEnd(id, false, 'versus');
  if (online) update((d) => { if (d.versus) delete d.versus[online.code]; });
  let html;
  if (id === 'chess') {
    const r = sim.result || { reason: 'Game over' };
    const mine = sim.mySide;
    const won = mine && r.winner === mine;
    const res = !r.winner ? '½–½' : r.winner === 'w' ? '1–0' : '0–1';
    html = `<h2>${r.winner ? (mine ? (won ? '🏆 You win!' : 'You lost') : `${esc(sim.names[r.winner])} wins!`) : '🤝 Draw'}</h2>
      <div class="big-score">${res}</div><p class="muted">${esc(r.reason)} · ${Math.ceil(sim.game.ply / 2)} moves</p>`;
    if (run.casual) {
      const lvl = sim.level;
      if (firstShow) update((d) => {
        const rec = { w: 0, d: 0, l: 0, ...((d.chessRecord || {})[lvl] || {}) };
        rec[!r.winner ? 'd' : won ? 'w' : 'l']++;
        d.chessRecord = { ...(d.chessRecord || {}), [lvl]: rec };
        if (won) d.shells += 5 * lvl;
      });
      const rec = load().chessRecord[lvl];
      html += `<p class="small">Your record vs ${esc(CASUAL_LEVELS[lvl - 1].name)}: <b>${rec.w}W · ${rec.d}D · ${rec.l}L</b></p>${won ? `<div class="reward">+${5 * lvl} 🐚</div>` : ''}${won && lvl < 6 ? `<p class="small muted">Ready for ${esc(CASUAL_LEVELS[lvl].name)} (${CASUAL_LEVELS[lvl].elo})?</p>` : ''}`;
    }
    if (mine) won ? sfx.win() : r.winner ? sfx.lose() : sfx.coin();
    const out = await modal(html, {
      dismissable: false,
      buttons: [
        ...(run.casual ? [{ label: '↻ Rematch', value: 'rematch', cls: 'green' }] : []),
        ...(run.chessParty ? [{ label: '↻ Rematch (swap colours)', value: 'prematch', cls: 'green' }, { label: '⚙️ Change players', value: 'psetup', cls: 'blue' }] : []),
        ...(run.casual && won && sim.level < 6 ? [{ label: `⬆️ Next level: ${CASUAL_LEVELS[sim.level].name}`, value: 'up', cls: 'blue' }] : []),
        ...(run.chessParty ? [] : [{ label: run.casual ? '⚙️ New game' : '↻ Play again', value: 'again', cls: run.casual ? 'ghost' : 'green' }]),
        ...(sim.game.history.length >= 4 ? [{ label: '📈 Review the game', value: 'review', cls: 'blue' }] : []),
        { label: '📋 Copy PGN', value: 'pgn', cls: 'ghost' },
        { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' },
      ],
    });
    if (out === 'review') { await chessReview(sim); run.ended = false; return endVersus(run); }
    if (out === 'pgn') { await shareText(toPgn(sim)); return showHub(); }
    if (out === 'rematch') return chessSetup(run.casual);
    if (out === 'prematch') return chessParty({ ...run.chessParty, white: run.chessParty.black, black: run.chessParty.white });
    if (out === 'psetup') return chessParty();
    if (out === 'up') return chessSetup({ ...run.casual, level: sim.level + 1 });
    if (out === 'again') return run.casual ? chessSetup() : versusMenu(id);
    return showHub();
  } else {
    const places = sim.places();
    const wt = sim.game.winningTeam;
    if (wt) {
      const label = (i) => esc(sim.labelOf(i));
      html = `<h2>🤝 Team ${label(wt[0])} & ${label(wt[1])} win!</h2><p class="muted">${wt.map((i) => LUDO_COLOURS[i][2]).join(' + ')} brought every token home.</p>`;
      sfx.win();
    } else html = '';
    if (!wt) html = `<h2>🎲 Final standings</h2><div class="list">${places.map((p) => `<div class="item"><span class="rank">${['🥇', '🥈', '🥉', '4️⃣'][p.place - 1]}</span><span class="name">${esc(p.name)}</span></div>`).join('')}</div>`;
    sfx.win();
  }
  const r = await modal(html, { dismissable: false, buttons: [
    ...(run.party ? [{ label: '↻ Rematch (same players)', value: 'rematch', cls: 'green' }, { label: '⚙️ Change players', value: 'setup', cls: 'blue' }] : [{ label: '↻ Play again', value: 'again', cls: 'green' }]),
    { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' },
  ] });
  if (r === 'rematch') ludoParty(run.party);
  else if (r === 'setup') ludoParty();
  else if (r === 'again') (sim.mySide !== undefined && !online ? ludoVsComputer() : versusMenu(id));
  else showHub();
}

async function playArcade(id, { daily, seed: forcedSeed, challenge } = {}) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const g = ARCADE_BY_ID[id];
  const mod = await VIEWS[id]();
  const key = dayKey();
  let colour = null;
  if (id === 'chess') {
    colour = await pickChessSide(daily ? "Today's ladder – choose your side" : 'Ladder – choose your side');
    if (colour === null) return arcadeMenu(id);
  }
  if (id === 'ludo') {
    colour = await pickLudoColour(daily ? "Today's league – pick your colour" : 'League – pick your colour');
    if (colour === null) return arcadeMenu(id);
  }
  // Puffer Dash & Sea Serpent: the endless course stays the same all week, so your ghost has a course to race on
  const weeklyCourse = !daily && forcedSeed === undefined && (id === 'puffer' || id === 'serpent');
  const runSeed = forcedSeed !== undefined ? forcedSeed : weeklyCourse ? hashString(`${id}-course-${weekKey()}`) : randSeed();
  const playSeed = forcedSeed !== undefined ? forcedSeed : arcadeSeed(id, daily, key, runSeed);
  const sim = g.create(playSeed);
  if (colour !== null && sim.setColour) sim.setColour(colour);
  const run = { kind: 'arcade', id, daily, key, seed: runSeed, playSeed, sim, challenge };
  currentRun = run;
  setBackground(g.color);
  const s = load();
  const el = showScreen('arcade', `
    <div class="hud">
      <button class="icon-btn" id="ar-pause" aria-label="Pause">⏸</button>
      <div class="box grow arcade-hud" id="ar-hud"></div>
    </div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="${esc(g.title)} game area"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label" id="ar-label">${challenge ? `⚔️ Beat <b>${fmt(challenge.score)}</b> by ${esc(challenge.who)}` : daily ? `📅 Daily challenge · ends in ${hms(msToReset())}` : `${g.icon} ${esc(g.title)} · best ${fmt(arcadeStats(id).best)}`}</div>`);
  applyTable(el, id);
  const refresh = () => {
    const box = $('#ar-hud', el);
    if (box) box.innerHTML = mod.hud(sim).map((h) => `<div class="hstat ${h.warn ? 'warn' : ''} ${h.big ? 'big' : ''}"><span class="lbl">${esc(h.label)}</span><b>${h.value}</b></div>`).join('');
  };
  view = new mod.default({
    canvas: $('#ar-canvas', el),
    controls: $('#ar-controls', el),
    sim,
    reducedMotion: s.settings.reducedMotion,
    hooks: {
      onChange: refresh,
      onOver: () => endArcade(run),
      onRound: (end) => {
        if (end.winner && end.winner === (sim.mySide || 'w')) toast(`🏆 ${end.reason}! +${fmt(end.gained)} · next: ${sim.opponent}`);
        else if (end.place && run.id === 'bluff') toast(end.place <= 2 ? `🃏 ${end.reason}! +${fmt(end.gained)} · next table: sharper bots` : `🃏 ${end.reason} · +${fmt(end.gained)}`);
        else if (end.place) toast(end.place <= 2 ? `🎲 ${end.reason}! +${fmt(end.gained)} · next table: smarter bots` : `🎲 ${end.reason} · +${fmt(end.gained)}`);
        else if (!end.winner) toast(`🤝 ${end.reason} · +${fmt(end.gained)} · rematch!`);
      },
      onQuit: async () => {
        const ok = await modal('<h2>End this run?</h2><p>Your score so far will be saved and submitted.</p>', { buttons: [{ label: 'End run', value: true, cls: 'green' }, { label: 'Keep playing', value: false, cls: 'ghost' }], row: true });
        if (ok && !sim.over) { sim.quit(); endArcade(run); }
      },
    },
  });
  $('#ar-pause', el).onclick = () => { sfx.tap(); pauseMenu(); };
  refresh();
  // first time: a short in-game tip instead of a wall of rules (How to play stays in the menu)
  if (!arcadeStats(id).games) {
    const first = (mod.HOW || '').match(/<div class="tip">([\s\S]*?)<\/div>/);
    if (first) setTimeout(() => toast(first[1].replace(/<[^>]+>/g, '').trim()), 600);
  }
}

async function endArcade(run) {
  if (run.ended) return;
  run.ended = true;
  const g = ARCADE_BY_ID[run.id];
  const score = run.sim.score;
  const prev = arcadeStats(run.id);
  const prevBest = run.daily ? prev.daily[run.key] || 0 : prev.best;
  const isBest = score > prev.best;
  const hot = noteGameEnd(run.id, isBest);
  const shells = Math.min(60, 2 + Math.floor(score / g.shellsPer)) * (hot ? 2 : 1);
  update((d) => {
    d.arcade ||= {};
    const a = { best: 0, games: 0, daily: {}, ...(d.arcade[run.id] || {}) };
    a.games++;
    a.best = Math.max(a.best, score);
    if (run.id === 'stack') a.bestFloors = Math.max(a.bestFloors || 0, run.sim?.floors || 0);
    if (run.daily) a.daily = { ...a.daily, [run.key]: Math.max(a.daily[run.key] || 0, score) };
    else {
      const wk = weekKey();
      a.week = { ...(a.week || {}), [wk]: Math.max(a.week?.[wk] || 0, score) };
      for (const k of Object.keys(a.week)) if (k < weekKey(new Date(Date.now() - 35 * 86400000))) delete a.week[k];
    }
    // keep only the last 30 days of daily scores
    for (const k of Object.keys(a.daily)) if (k < dayKey(new Date(Date.now() - 30 * 86400000))) delete a.daily[k];
    d.arcade[run.id] = a;
    d.shells += shells;
  });
  isBest || score > prevBest ? sfx.win() : sfx.lose();
  announceAchievements();
  const board = run.daily ? run.id + 'Daily' : run.id;
  const p = modal(`<h2>${g.icon} ${run.sim.overReason || 'Game over!'}</h2>
    <div class="big-score">${fmt(score)}</div>
    ${isBest ? '<p>🎉 New personal best!</p>' : `<p class="muted">Best: ${fmt(prev.best)}</p>`}
    ${run.daily ? `<p class="small muted">Daily challenge · ${score > prevBest && prevBest ? 'improved your best today!' : prevBest ? `today's best ${fmt(Math.max(prevBest, score))}` : 'first try today'}</p>` : ''}
    ${run.challenge && score === run.challenge.score ? `<div class="tip">⚔️ <b>It's a tie</b> with ${esc(run.challenge.who)} at ${fmt(score)}! Rematch to settle it.</div>` : ''}
    ${run.challenge && score !== run.challenge.score ? (score > run.challenge.score ? `<div class="tip">⚔️ <b>You beat ${esc(run.challenge.who)}!</b> ${fmt(score)} vs ${fmt(run.challenge.score)} – send it back to them!</div>` : `<div class="tip">⚔️ ${esc(run.challenge.who)} wins this one: ${fmt(run.challenge.score)} vs ${fmt(score)}. Rematch?</div>`) : ''}
    ${(() => { const before = tierOf(g, prev.best).tier, after = tierOf(g, Math.max(prev.best, score)).tier; return after && after !== before ? `<div class="reward">🎖️ Ranked up: ${after.icon} ${after.name}!</div>` : ''; })()}
    <div class="reward">+${shells} 🐚${hot ? ' (🔥 2×)' : ''}</div>
    <p class="muted small" id="r-rank">Checking leaderboard…</p>`, {
    dismissable: false,
    buttons: [
      { label: run.challenge && score <= run.challenge.score ? '⚔️ Rematch (same run)' : '↻ Play again', value: run.challenge && score <= run.challenge.score ? 'rematch' : 'again', cls: 'green' },
      { label: '⚔️ Challenge a friend', value: 'challenge', cls: 'blue' },
      ...(run.daily ? [{ label: '📤 Share', value: 'share', cls: 'ghost' }] : []),
      { label: '🏆 Leaderboard', value: 'lb', cls: 'ghost' },
      ...(cozyActive() && isNightTime() ? [{ label: '🌙 Tuck in for the night', value: 'tuck', cls: 'ghost' }] : []),
      { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' },
    ],
  });
  let rank = null;
  (score > 0 ? submitRun({ board, key: run.daily ? run.key : 'all', seed: run.seed, log: run.sim.log, score }) : Promise.resolve({ error: 'Score some points to get on the leaderboard.' })).then((res) => {
    rank = res?.rank;
    if (res?.rank && run.daily) update((d) => { d.lastRanks = { ...(d.lastRanks || {}), [`${board}:${run.key}`]: res.rank }; });
    const el = $('#r-rank');
    if (!el) return;
    if (res?.queued) el.textContent = "Offline – we'll submit your score later.";
    else if (res?.skipped) el.textContent = 'Leaderboard is turned off in settings.';
    else if (res?.rank) el.innerHTML = `${run.daily ? "Today's" : 'All-time'} rank: <b>#${res.rank}</b>${res.weekRank ? ` · this week: <b>#${res.weekRank}</b>` : ''}${res.rank > 1 ? (cozyActive() && isNightTime() ? ' – lovely run' : ' – one more try?') : ' 👑'}`;
    else el.textContent = res?.error || '';
  });
  const r = await p;
  if (r === 'again') playArcade(run.id, { daily: run.daily });
  else if (r === 'rematch') playArcade(run.id, { daily: false, seed: run.playSeed, challenge: run.challenge });
  else if (r === 'challenge') {
    const link = `${location.origin}${location.pathname}?ref=challenge#${challengeHash(run.id, run.playSeed, score, load().name)}`;
    await shareText(`${g.icon} I scored ${fmt(score)} in ${g.title} on Tidepop. Same run, can you beat me? ${link}`);
    showHub();
  }
  else if (r === 'share') { await shareText(`${g.icon} Tidepop ${g.title} daily ${run.key}\nScore: ${fmt(score)}${rank ? ` · Rank #${rank}` : ''}\nBeat me: ${location.origin}${location.pathname}?ref=score`); showHub(); }
  else if (r === 'lb') showLeaderboard(board);
  else if (r === 'tuck') { showHub(); goodNight(); }
  else showHub();
}

// ------------------------------------------------------------------ community games + creator studio
const stars5 = (r) => '★★★★★'.slice(0, Math.round(r)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(r));
function ugcCard(g) {
  const [c1, c2] = PALETTES[g.palette] || PALETTES[0];
  return `<button class="ugc-card" data-id="${g.id}" style="--c1:${c1};--c2:${c2}">
    <span class="ugc-hero">${g.hero}</span>
    <span class="grow" style="min-width:0;text-align:left"><b class="ugc-title">${esc(g.title)}</b>
      <span class="sub">by ${esc(g.owner)}${g.mine ? ' (you)' : ''} · ${TEMPLATES[g.template]?.icon || ''} ${TEMPLATES[g.template]?.name || ''} · v${g.version}</span>
      <span class="sub"><span class="star-on">${stars5(g.rating)}</span> ${g.ratings ? g.rating.toFixed(1) + ` (${g.ratings})` : 'no ratings yet'} · ▶ ${fmt(g.plays)}</span>
      ${g.remix ? `<span class="sub">🔁 remix of <b>${esc(g.remix.title)}</b> by ${esc(g.remix.owner)}</span>` : ''}
      ${g.jam === weekKey() ? `<span class="sub">🎨 Jam entry: ${esc(jamTheme(g.jam))}</span>` : ''}
      ${g.underReview ? '<span class="sub warn">⏸ Under review – hidden from the shelves until a moderator checks it</span>' : ''}</span></button>`;
}

async function showCommunity(tab = 'trending') {
  leaveGame();
  setBackground(['#ffb74d', '#4a148c']);
  const el = showScreen('community', `
    <div class="topbar"><button class="icon-btn" id="c-back" aria-label="Back">←</button><h2 class="grow">Community games</h2>
      <button class="icon-btn" id="c-studio" aria-label="Creator Studio">🛠️</button></div>
    <div class="tabs wrap" role="tablist">${[['trending', '🔥 Trending'], ['top', '⭐ Top'], ['jam', '🎨 Jam'], ['new', '🆕 New'], ['mine', '🛠️ Mine']].map(([k, l]) => `<button class="tab ${k === tab ? 'on' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll"><div class="list" id="c-list"><p class="center muted">Loading…</p></div></div>`);
  $('#c-back', el).onclick = () => { sfx.tap(); showHub(); };
  $('#c-studio', el).onclick = () => { sfx.tap(); showStudio(); };
  for (const b of $$('.tab', el)) b.onclick = () => { sfx.tap(); showCommunity(b.dataset.t); };
  const list = $('#c-list', el);
  if (await api.ugc.canModerate().catch(() => false)) {
    const tabs = $('.tabs', el);
    if (tabs && !$('[data-t="held"]', tabs)) { tabs.insertAdjacentHTML('beforeend', `<button class="tab ${tab === 'held' ? 'on' : ''}" data-t="held">⏸ Held</button>`); $('[data-t="held"]', tabs).onclick = () => { sfx.tap(); showCommunity('held'); }; }
    if (tab === 'held') {
      const held = await api.ugc.held().catch(() => []);
      list.innerHTML = held.length ? held.map((g) => `${ugcCard(g)}${g.appeal ? `<p class="small">✉️ Appeal: ${esc(g.appeal.note || '(no note)')}</p>` : ''}<div class="row" style="gap:8px;margin:4px 0 12px"><button class="btn sm green" data-mod="clear" data-id="${g.id}">✓ Clear</button><button class="btn sm red" data-mod="remove" data-id="${g.id}">🗑 Remove</button></div>`).join('') : '<div class="tip">Nothing is waiting for review. 🌊</div>';
      for (const b of $$('[data-mod]', list)) b.onclick = async () => { try { await api.ugc.moderate(b.dataset.id, b.dataset.mod); toast(b.dataset.mod === 'remove' ? 'Removed' : 'Cleared – back on the shelves'); } catch (e) { toast(e.message); } showCommunity('held'); };
      for (const b of $$('.ugc-card', list)) b.onclick = () => ugcDetail(b.dataset.id);
      return;
    }
  }
  if (!(await api.ugc.available())) {
    list.innerHTML = `<div class="tip">${api.inArtifact() ? 'Sign in to Claude to browse and play community games.' : "Can't reach the game server right now."}</div>`;
    return;
  }
  let games;
  try { games = await api.ugc.list(); } catch { list.innerHTML = '<div class="tip">📡 Couldn\'t load community games. Try again in a moment.</div>'; return; }
  if (currentScreen() !== 'community') return;
  const bayes = (g) => (g.rating * g.ratings + 3.5 * 3) / (g.ratings + 3);
  const sorted = {
    trending: [...games].sort((a, b) => b.recentPlays * 2 + bayes(b) * 3 - (a.recentPlays * 2 + bayes(a) * 3)),
    top: [...games].filter((g) => g.ratings).sort((a, b) => bayes(b) - bayes(a)),
    new: [...games].sort((a, b) => b.createdAt - a.createdAt),
    jam: games.filter((g) => g.jam === weekKey()).sort((a, b) => bayes(b) - bayes(a)),
    mine: games.filter((g) => g.mine),
  }[tab];
  // featured shelf: well-rated games that real players keep coming back to
  const featured = tab === 'trending' ? games.filter((g) => !g.mine && g.ratings >= 3 && bayes(g) >= 3.9 && g.players >= 3).sort((a, b) => bayes(b) - bayes(a)).slice(0, 3) : [];
  const jamHead = tab === 'jam' ? `<div class="tip">🎨 <b>This week's jam: ${esc(jamTheme(weekKey()))}</b><br>Make a game on the theme and tick "Enter the jam" when you publish. Entries get this shelf until Sunday night.</div>` : '';
  list.innerHTML = (featured.length ? `<h3 class="hub-h">⭐ Featured</h3>${featured.map(ugcCard).join('')}<h3 class="hub-h">🔥 Trending</h3>` : '') + jamHead + (sorted.length ? sorted.map(ugcCard).join('') : `<div class="tip">${tab === 'mine' ? "You haven't published a game yet. Open the 🛠️ Creator Studio to make one!" : tab === 'jam' ? 'No entries yet – yours could be the first!' : 'No games here yet – be the first to create one in the 🛠️ Creator Studio!'}</div>`);
  for (const b of $$('.ugc-card', list)) b.onclick = () => { sfx.tap(); ugcDetail(b.dataset.id); };
}

async function ugcDetail(id) {
  let g;
  try { g = await api.ugc.get(id); } catch (e) { toast(e.message || "Couldn't open that game"); return; }
  const key = `${g.id}-${g.version}`;
  const played = (load().ugcPlayed || {})[id];
  const r = await modal(`<div style="font-size:3rem">${g.hero}</div><h2>${esc(g.title)}</h2>
    <p class="muted small">by <b>${esc(g.owner)}</b> · ${TEMPLATES[g.template].icon} ${TEMPLATES[g.template].name} · version ${g.version}</p>
    ${g.description ? `<p>${esc(g.description)}</p>` : ''}
    ${g.remix ? `<p class="small">🔁 Remix of <b>${esc(g.remix.title)}</b> by ${esc(g.remix.owner)}</p>` : ''}
    ${g.underReview && g.mine ? `<div class="tip">⏸ <b>Under review.</b> A few players reported this version, so it is off the shelves until a moderator checks it. Publishing a fixed version starts a fresh review.${g.appeal ? '<br>✉️ You asked for a review – a moderator will look.' : ''}</div>` : ''}
    ${g.remixes ? `<p class="small">🔁 Remixed ${g.remixes} time${g.remixes > 1 ? 's' : ''} by the community</p>` : ''}
    <p><span class="star-on">${stars5(g.rating)}</span> ${g.ratings ? `${g.rating.toFixed(1)} from ${g.ratings} rating${g.ratings > 1 ? 's' : ''}` : 'Not rated yet'} · ▶ ${fmt(g.plays)} plays</p>
    ${g.mine ? '<p class="small muted">🛠️ You made this – players rate it after they play.</p>' : played ? `<div class="rate-row" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map((n) => `<button class="rate-star ${n <= (g.myRating || 0) ? 'on' : ''}" data-s="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</div><p class="small muted">${g.myRating ? 'Your rating – tap to change' : 'Tap to rate this game'}</p>` : '<p class="small muted">Play once to rate it.</p>'}
    <div class="tip"><b>What's new</b><br>${(g.history || []).slice(-3).reverse().map((h) => `v${h.v} · ${new Date(h.at).toLocaleDateString()} – ${esc(h.note)}`).join('<br>')}</div>
    <div class="tip"><b>🏆 Top scores (v${g.version})</b><div id="u-top" class="small">Loading…</div></div>`, {
    buttons: [
      { label: '▶ Play', value: 'play', cls: 'green' },
      ...(g.mine ? [{ label: '✏️ Edit & publish update', value: 'edit', cls: 'blue' }] : [{ label: '🔁 Remix it', value: 'remix', cls: 'blue' }]),
      ...(g.mine && g.underReview && !g.appeal ? [{ label: '✉️ Ask a moderator to look', value: 'appeal', cls: 'ghost' }] : []),
      ...(!g.mine && played ? [{ label: '🚩 Report', value: 'report', cls: 'ghost' }] : []),
      { label: 'Back', value: 'back', cls: 'ghost' },
    ],
    onOpen: (sheet) => {
      for (const b of $$('.rate-star', sheet)) b.onclick = async () => {
        const n = Number(b.dataset.s);
        $$('.rate-star', sheet).forEach((x) => x.classList.toggle('on', Number(x.dataset.s) <= n));
        sfx.star(n - 1);
        try { await api.ugc.rate(id, n); toast(`Rated ${n}★ – thanks!`); } catch (e) { toast(e?.message ? `Rating not saved: ${e.message}` : "Couldn't save your rating"); }
      };
      api.top('ugc', key).then((d) => {
        const t = $('#u-top', sheet);
        if (t) t.innerHTML = d.entries.length ? d.entries.slice(0, 5).map((e) => `${['🥇', '🥈', '🥉', '4.', '5.'][e.rank - 1]} ${esc(e.name)}${e.me ? ' (you)' : ''} – <b>${fmt(e.score)}</b>`).join('<br>') : 'No scores yet – set the first one!';
      }).catch(() => { const t = $('#u-top', sheet); if (t) t.textContent = '–'; });
    },
  });
  if (r === 'play') playUgc(g);
  else if (r === 'edit') editGame(g.spec, g.id, g.version);
  else if (r === 'appeal') {
    let note = '';
    const ok = await modal('<h2>✉️ Ask for a review</h2><p class="small">Tell the moderator what your game is about (optional).</p><input id="ap-note" maxlength="200" style="width:100%">', { buttons: [{ label: 'Send', value: true, cls: 'green' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true, onOpen: (sh) => { $('#ap-note', sh).oninput = (e) => { note = e.target.value; }; } });
    if (ok) { try { await api.ugc.appeal(id, note); toast('Sent – a moderator will take a look'); } catch (e) { toast(e.message || "Couldn't send"); } }
    ugcDetail(id);
  }
  else if (r === 'remix') {
    // start a new draft from this game's rules, crediting the original
    const nid = api.newUgcId();
    const spec = { ...g.spec, title: `${g.spec.title}`.slice(0, 23) + ' remix', jam: undefined, remix: { id: g.id, title: g.spec.title, owner: g.owner } };
    saveDraft(nid, spec, 0);
    editGame(spec, nid, 0);
  }
  else if (r === 'report') {
    const ok = await modal('<h2>🚩 Report this game?</h2><p>Report games that are mean, scary or inappropriate. When several players report a version it is held for a moderator to check.</p>', { buttons: [{ label: 'Report', value: true, cls: 'red' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true });
    if (ok) {
      try { await api.ugc.report(id); toast('Thanks – our community keeps Tidepop kind.'); }
      catch (e) { toast(e?.message ? `Report not sent: ${e.message}` : 'Report not sent – check your connection'); }
    }
    showCommunity();
  } else if (r === 'back' && currentScreen() !== 'community') showCommunity();
}

async function playUgc(g, { test = false } = {}) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  const mod = await import('./maker/view.js');
  const spec = test ? g.spec : g.specs[g.version];
  const seed = randSeed();
  const sim = ugcCreate(spec, seed);
  const run = { kind: 'ugc', g, spec, seed, sim, test };
  currentRun = run;
  setBackground(PALETTES[spec.palette] || PALETTES[0]);
  const el = showScreen('arcade', `
    <div class="hud"><button class="icon-btn" id="ar-pause" aria-label="Pause">⏸</button><div class="box grow arcade-hud" id="ar-hud"></div></div>
    <div class="board-wrap"><canvas id="ar-canvas" aria-label="${esc(spec.title)}"></canvas></div>
    <div id="ar-controls" class="arcade-controls"></div>
    <div class="mode-label">${test ? '🧪 Test play – not ranked' : `${spec.hero} ${esc(spec.title)} · by ${esc(g.owner)}`}</div>`);
  applyTable(el, 'ugc');
  const refresh = () => { const box = $('#ar-hud', el); if (box) box.innerHTML = mod.hud(sim).map((h) => `<div class="hstat ${h.warn ? 'warn' : ''} ${h.big ? 'big' : ''}"><span class="lbl">${esc(h.label)}</span><b>${h.value}</b></div>`).join(''); };
  view = new mod.default({
    canvas: $('#ar-canvas', el), controls: $('#ar-controls', el), sim, reducedMotion: load().settings.reducedMotion,
    hooks: { onChange: refresh, onOver: () => endUgc(run), onQuit: () => { sim.quit(); endUgc(run); } },
  });
  $('#ar-pause', el).onclick = async () => {
    sfx.tap();
    const r = await modal('<h2>Paused</h2>', { buttons: [{ label: '▶ Resume', value: null, cls: 'green' }, { label: '↻ Restart', value: 'restart', cls: 'blue' }, { label: test ? '✏️ Back to editor' : '🌟 Back to community', value: 'quit', cls: 'ghost' }] });
    if (r === 'restart') playUgc(g, { test });
    else if (r === 'quit') { if (test) editGame(g.spec, g.id, g.version, true); else showCommunity(); }
  };
  refresh();
}

async function endUgc(run) {
  if (run.ended) return;
  run.ended = true;
  const { g, sim, test } = run;
  const score = sim.score;
  if (test) {
    const r = await modal(`<h2>🧪 Test run over</h2><div class="big-score">${fmt(score)}</div><p class="muted">${esc(sim.overReason)} · lasted ${Math.round(sim.tick / 60)}s</p>
      <p class="small muted">Tip: a good game lasts 30–120 seconds for a new player. Tweak speed, spawn rate and lives until it feels right.</p>`, { dismissable: false, buttons: [{ label: '↻ Test again', value: 'again', cls: 'green' }, { label: '✏️ Back to editor', value: 'edit', cls: 'blue' }] });
    if (r === 'again') playUgc(g, { test: true });
    else editGame(g.spec, g.id, g.version, true);
    return;
  }
  const best = (load().ugcBest || {})[`${g.id}-${g.version}`] || 0;
  const firstPlay = !(load().ugcPlayed || {})[g.id];
  const shells = Math.min(30, 2 + Math.floor(score / 100));
  update((d) => {
    d.ugcPlayed = { ...(d.ugcPlayed || {}), [g.id]: ((d.ugcPlayed || {})[g.id] || 0) + 1 };
    d.ugcBest = { ...(d.ugcBest || {}), [`${g.id}-${g.version}`]: Math.max(best, score) };
    d.shells += shells;
  });
  noteGameEnd('community', score > best);
  const playedRun = { seed: run.seed, log: sim.log, version: g.version };
  // record the play (one retry – a busy network shouldn't cost you your rating)
  const playedP = api.ugc.played(g.id, playedRun).catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => api.ugc.played(g.id, playedRun))).catch(() => toast("Couldn't record your play – ratings need a recorded play"));
  score > best ? sfx.win() : sfx.lose();
  announceAchievements();
  const p = modal(`<h2>${g.hero} ${esc(sim.overReason || 'Game over')}</h2><div class="big-score">${fmt(score)}</div>
    ${score > best ? '<p>🎉 New personal best!</p>' : `<p class="muted">Best: ${fmt(best)}</p>`}
    <div class="reward">+${shells} 🐚</div><p class="muted small" id="r-rank">Checking leaderboard…</p>
    ${firstPlay && !g.mine ? `<div class="tip">How was <b>${esc(g.title)}</b>?<div class="rate-row">${[1, 2, 3, 4, 5].map((n) => `<button class="rate-star" data-s="${n}" aria-label="${n} stars">★</button>`).join('')}</div></div>` : ''}`, {
    dismissable: false,
    buttons: [{ label: '↻ Play again', value: 'again', cls: 'green' }, { label: '🌟 More community games', value: 'more', cls: 'blue' }, { label: '🕹️ Arcade', value: 'hub', cls: 'ghost' }],
    onOpen: (sheet) => {
      for (const b of $$('.rate-star', sheet)) b.onclick = () => {
        const n = Number(b.dataset.s);
        $$('.rate-star', sheet).forEach((x) => x.classList.toggle('on', Number(x.dataset.s) <= n));
        sfx.star(n - 1);
        playedP.then(() => api.ugc.rate(g.id, n)).then(() => toast(`Rated ${n}★ – the creator thanks you!`)).catch((e) => toast(e?.message ? `Rating not saved: ${e.message}` : "Rating not saved – check your connection"));
      };
    },
  });
  api.ugc.submit(g, g.version, run.seed, sim.log).then((res) => {
    const el = $('#r-rank');
    if (el) el.innerHTML = res?.rank ? `Rank on v${g.version}: <b>#${res.rank}</b>${res.rank > 1 ? ' – one more try?' : ' 👑'}` : '';
  }).catch((e) => { const el = $('#r-rank'); if (el) el.textContent = e.status === 401 || api.inArtifact() ? 'Sign in to Claude to post scores.' : ''; });
  const r = await p;
  if (r === 'again') playUgc(g);
  else if (r === 'more') showCommunity();
  else showHub();
}

// ---- studio
function drafts() {
  return load().drafts || {};
}
function saveDraft(id, spec, version) {
  update((d) => { d.drafts = { ...(d.drafts || {}), [id]: { spec, version: version || 0, at: Date.now() } }; });
}

async function showStudio() {
  leaveGame();
  setBackground(['#80cbc4', '#1a237e']);
  const ds = Object.entries(drafts()).sort((a, b) => b[1].at - a[1].at);
  const el = showScreen('studio', `
    <div class="topbar"><button class="icon-btn" id="st-back" aria-label="Back">←</button><h2 class="grow">Creator Studio</h2>
      <button class="icon-btn" id="st-community" aria-label="Community games">🌟</button></div>
    <div class="scroll">
      <p class="muted">Build a game from a template, test it, publish it – then improve it based on what players think. No coding needed!</p>
      <h3>Start a new game</h3>
      <div class="mode-grid">${Object.entries(TEMPLATES).map(([k, t]) => `<button class="card" data-tpl="${k}"><span class="emoji">${t.icon}</span><b>${t.name}</b><span class="sub">${esc(t.blurb)}</span></button>`).join('')}</div>
      ${ds.length ? `<h3 style="margin-top:16px">Drafts on this device</h3><div class="list">${ds.map(([id, d]) => `<button class="item" data-draft="${id}"><span style="font-size:1.6rem">${d.spec.hero}</span><span class="grow" style="text-align:left"><b>${esc(d.spec.title || 'Untitled')}</b><div class="small muted">${TEMPLATES[d.spec.template].name}${d.version ? ` · update to v${d.version}` : ' · not published yet'}</div></span><span class="val">Edit ✏️</span></button>`).join('')}</div>` : ''}
      <h3 style="margin-top:16px">Your published games</h3>
      <div class="list" id="st-mine"><p class="muted small">Loading…</p></div>
    </div>`);
  $('#st-back', el).onclick = () => { sfx.tap(); showHub(); };
  $('#st-community', el).onclick = () => { sfx.tap(); showCommunity(); };
  for (const b of $$('[data-tpl]', el)) b.onclick = () => { sfx.tap(); editGame(starterSpec(b.dataset.tpl), api.newUgcId(), 0); };
  for (const b of $$('[data-draft]', el)) b.onclick = () => { const d = drafts()[b.dataset.draft]; editGame(d.spec, b.dataset.draft, d.version); };
  const mine = $('#st-mine', el);
  if (!(await api.ugc.available())) { mine.innerHTML = `<div class="tip">${api.inArtifact() ? 'Sign in to Claude to publish games.' : "Can't reach the game server – drafts are saved on this device."}</div>`; return; }
  let games = [];
  try { games = (await api.ugc.list()).filter((g) => g.mine); } catch { mine.innerHTML = '<p class="muted small">Couldn\'t load your games.</p>'; return; }
  if (currentScreen() !== 'studio') return;
  const claimed = load().creatorClaimed || {};
  const others = (g) => Math.max(0, g.players - (g.mePlayed ? 1 : 0));
  const owed = games.reduce((sum, g) => sum + Math.max(0, others(g) - (claimed[g.id] || 0)) * 5, 0);
  mine.innerHTML = games.length ? `${owed ? `<button class="btn wide green" id="st-claim">🎁 Collect ${owed} 🐚 creator rewards</button>` : ''}
    ${games.map((g) => `<div class="item"><span style="font-size:1.6rem">${g.hero}</span><span class="grow" style="text-align:left;min-width:0"><b>${esc(g.title)}</b> <span class="small muted">v${g.version}</span>
      <div class="small muted">▶ ${fmt(g.plays)} plays · 👥 ${g.players} players · <span class="star-on">★</span> ${g.ratings ? g.rating.toFixed(1) + ` (${g.ratings})` : '–'}${g.held ? ' · ⏸ Under review' : g.reports ? ` · 🚩 ${g.reports}` : ''}</div></span>
      <button class="btn sm blue" data-edit="${g.id}">✏️</button><button class="btn sm ghost" data-del="${g.id}" aria-label="Unpublish">🗑️</button></div>`).join('')}
    <p class="small muted">You earn 5 🐚 for every new player who tries your games.</p>` : '<p class="muted small">Nothing published yet – pick a template above to start.</p>';
  $('#st-claim', mine) && ($('#st-claim', mine).onclick = () => {
    update((d) => { d.shells += owed; d.creatorClaimed = { ...(d.creatorClaimed || {}), ...Object.fromEntries(games.map((g) => [g.id, others(g)])) }; });
    sfx.coin(); toast(`+${owed} 🐚 – players love your games!`); showStudio();
  });
  for (const b of $$('[data-edit]', mine)) b.onclick = async () => { const g = await api.ugc.get(b.dataset.edit); editGame(g.spec, g.id, g.version); };
  for (const b of $$('[data-del]', mine)) b.onclick = async () => {
    const ok = await modal('<h2>Unpublish this game?</h2><p>It will disappear from the community along with its leaderboards.</p>', { buttons: [{ label: 'Unpublish', value: true, cls: 'red' }, { label: 'Keep it', value: false, cls: 'ghost' }], row: true });
    if (ok) { await api.ugc.remove(b.dataset.del).catch(() => toast("Couldn't unpublish")); showStudio(); }
  };
}

function editGame(spec0, id, version, fromTest) {
  leaveGame();
  const spec = JSON.parse(JSON.stringify(spec0));
  spec.rules = { ...TEMPLATES[spec.template].rules, ...spec.rules };
  const tpl = TEMPLATES[spec.template];
  setBackground(PALETTES[spec.palette] || PALETTES[0]);
  const emojiGrid = (list, field, cur) => `<div class="emoji-grid" data-field="${field}">${list.map((e) => `<button class="emoji-pick ${e === cur ? 'on' : ''}" data-e="${e}" aria-label="${e}">${e}</button>`).join('')}</div>`;
  const el = showScreen('editor', `
    <div class="topbar"><button class="icon-btn" id="ed-back" aria-label="Back">←</button><h2 class="grow">${tpl.icon} ${version ? `Update v${version} → v${version + 1}` : `New ${tpl.name} game`}</h2></div>
    <div class="scroll editor">
      <div class="preview-wrap"><canvas id="ed-preview" aria-label="Live preview"></canvas><span class="small muted">Live preview – it replays as you edit</span></div>
      <label>Title<input id="ed-title" maxlength="30" value="${esc(spec.title)}" placeholder="e.g. Starfish Storm"></label>
      <label>Description<textarea id="ed-desc" maxlength="160" placeholder="One line that makes people want to play">${esc(spec.description)}</textarea></label>
      <h3>Hero</h3>${emojiGrid(EMOJI.heroes, 'hero', spec.hero)}
      <h3>Goodies <span class="small muted">(up to 3 – tap to add/remove)</span></h3>
      ${emojiGrid(EMOJI.items, 'good', null)}
      <div id="ed-goods" class="pill-row"></div>
      <h3>Hazards <span class="small muted">(up to 3)</span></h3>
      ${emojiGrid(EMOJI.hazards, 'bad', null)}
      <div id="ed-bads" class="pill-row"></div>
      <h3>Colours</h3>
      <div class="swatches">${PALETTES.map(([a, b], i) => `<button class="swatch ${i === spec.palette ? 'on' : ''}" data-p="${i}" style="background:linear-gradient(${a},${b})" aria-label="Palette ${i + 1}"></button>`).join('')}</div>
      <h3>Rules</h3>
      ${Object.keys(tpl.rules).map((k) => { const ri = RULE_INFO[k]; return `<label class="rule">${ri.label} <b id="rv-${k}">${spec.rules[k]}</b><input type="range" id="r-${k}" min="${ri.min}" max="${ri.max}" step="${ri.step || 1}" value="${spec.rules[k]}"></label>`; }).join('')}
      <div class="row" style="gap:10px;margin:16px 0;flex-wrap:wrap">
        <button class="btn blue grow" id="ed-test">🧪 Test play</button>
        <button class="btn green grow" id="ed-publish">🚀 ${version ? 'Publish update' : 'Publish'}</button>
      </div>
      <p class="small muted">Drafts save automatically on this device. Published games can be updated any time – every version gets its own leaderboard.</p>
    </div>`);
  let previewView = null;
  const restartPreview = async () => {
    previewView?.destroy();
    let clean;
    try { clean = ugcSanitize({ ...spec, title: spec.title.length >= 3 ? spec.title : 'Preview' }); } catch { return; }
    const mod = await import('./maker/view.js');
    if (currentScreen() !== 'editor') return;
    const sim = ugcCreate(clean, 12345);
    if (clean.template === 'flap') sim.flap();
    // a tiny autopilot so the preview shows the game in motion
    const cv = $('#ed-preview', el);
    previewView = new mod.default({ canvas: cv, controls: null, sim, reducedMotion: true, hooks: { onOver: () => setTimeout(restartPreview, 400) } });
    previewView.auto = setInterval(() => {
      if (sim.over) return;
      if (clean.template === 'flap') { const w = sim.objs.find((o) => o.kind === 'wall' && o.x > 18); if (w && sim.hy > w.gy + 4 && sim.vy > 0) sim.flap(); }
      else if (clean.template === 'tap') { const o = sim.objs.find((o) => o.good && sim.tick - o.born > 25); if (o) sim.tap(o.x, o.y); }
      else { const o = sim.objs.filter((o) => o.good).sort((a, b) => b.y - a.y)[0]; if (o) previewView.pointer = [o.x, o.y]; }
    }, 120);
    const destroy = previewView.destroy.bind(previewView);
    previewView.destroy = () => { clearInterval(previewView.auto); destroy(); };
    view = previewView;
  };
  const persist = () => saveDraft(id, spec, version);
  const renderPicks = () => {
    $('#ed-goods', el).innerHTML = spec.good.map((g, i) => `<span class="pill">${g.e} <select data-gi="${i}" aria-label="Points">${[5, 10, 15, 25, 50, 100].map((p) => `<option ${p === g.pts ? 'selected' : ''}>${p}</option>`).join('')}</select> pts <button class="x" data-rg="${i}" aria-label="Remove">✕</button></span>`).join('') || '<span class="small muted">Pick at least one goodie</span>';
    $('#ed-bads', el).innerHTML = spec.bad.map((b, i) => `<span class="pill">${b.e} <button class="x" data-rb="${i}" aria-label="Remove">✕</button></span>`).join('') || '<span class="small muted">Pick at least one hazard</span>';
    for (const s2 of $$('[data-gi]', el)) s2.onchange = () => { spec.good[Number(s2.dataset.gi)].pts = Number(s2.value); persist(); };
    for (const b of $$('[data-rg]', el)) b.onclick = () => { spec.good.splice(Number(b.dataset.rg), 1); renderPicks(); persist(); restartPreview(); };
    for (const b of $$('[data-rb]', el)) b.onclick = () => { spec.bad.splice(Number(b.dataset.rb), 1); renderPicks(); persist(); restartPreview(); };
  };
  renderPicks();
  $('#ed-title', el).oninput = (e) => { spec.title = e.target.value; persist(); };
  $('#ed-desc', el).oninput = (e) => { spec.description = e.target.value; persist(); };
  for (const grid of $$('.emoji-grid', el)) {
    for (const b of $$('.emoji-pick', grid)) b.onclick = () => {
      const f = grid.dataset.field, e = b.dataset.e;
      sfx.tap();
      if (f === 'hero') { spec.hero = e; $$('.emoji-pick', grid).forEach((x) => x.classList.toggle('on', x === b)); }
      else if (f === 'good') { const i = spec.good.findIndex((g) => g.e === e); if (i >= 0) spec.good.splice(i, 1); else if (spec.good.length < 3) spec.good.push({ e, pts: 10 }); else toast('Up to 3 goodies'); renderPicks(); }
      else { const i = spec.bad.findIndex((g) => g.e === e); if (i >= 0) spec.bad.splice(i, 1); else if (spec.bad.length < 3) spec.bad.push({ e }); else toast('Up to 3 hazards'); renderPicks(); }
      persist();
      restartPreview();
    };
  }
  for (const b of $$('.swatch', el)) b.onclick = () => { spec.palette = Number(b.dataset.p); $$('.swatch', el).forEach((x) => x.classList.toggle('on', x === b)); setBackground(PALETTES[spec.palette]); persist(); restartPreview(); };
  for (const k of Object.keys(tpl.rules)) {
    const inp = $(`#r-${k}`, el);
    inp.oninput = () => { spec.rules[k] = Number(inp.value); $(`#rv-${k}`, el).textContent = inp.value; persist(); };
    inp.onchange = restartPreview;
  }
  $('#ed-back', el).onclick = () => { sfx.tap(); showStudio(); };
  $('#ed-test', el).onclick = () => {
    let clean;
    try { clean = ugcSanitize(spec); } catch (e) { toast(e.message); return; }
    playUgc({ id, version, owner: load().name, spec: clean, specs: {}, hero: clean.hero }, { test: true });
  };
  $('#ed-publish', el).onclick = async () => {
    if ((await askAge()) === 'u13') { toast('Publishing is for creators 13 and older – you can still build and test-play your games!'); return; }
    let clean;
    try { clean = ugcSanitize(spec); } catch (e) { toast(e.message); return; }
    if (!(await api.ugc.available())) { toast(api.inArtifact() ? 'Sign in to Claude to publish' : "Can't reach the server – your draft is saved"); return; }
    let note = '';
    const ok = await modal(`<h2>🚀 ${version ? `Publish version ${version + 1}` : 'Publish your game'}</h2>
      <p>${clean.hero} <b>${esc(clean.title)}</b> will be playable by everyone in the community.</p>
      <label class="small">${version ? "What's new? (players see this)" : 'Release note (optional)'}<input id="pub-note" maxlength="120" placeholder="${version ? 'e.g. Easier start, new 🍩 goodie' : 'First release'}" style="width:100%"></label>
      <label class="rule"><input type="checkbox" id="pub-jam" ${clean.jam === weekKey() ? 'checked' : ''}> <span>🎨 Enter this week's jam: <b>${esc(jamTheme(weekKey()))}</b></span></label>
      ${clean.remix ? `<p class="small">🔁 Credits <b>${esc(clean.remix.title)}</b> by ${esc(clean.remix.owner)} as the original.</p>` : ''}
      <p class="small muted">Keep it friendly for all ages – versions reported by several players are held for a moderator to check.</p>`, {
      buttons: [{ label: 'Publish', value: true, cls: 'green' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true,
      onOpen: (sheet) => { $('#pub-note', sheet).oninput = (e) => { note = e.target.value; }; $('#pub-jam', sheet).onchange = (e) => { clean.jam = e.target.checked ? weekKey() : undefined; if (!clean.jam) delete clean.jam; }; },
    });
    if (!ok) return;
    try {
      const res = await api.ugc.publish(id, clean, note);
      update((d) => { if (d.drafts) delete d.drafts[id]; d.published = (d.published || 0) + (version ? 0 : 1); });
      sfx.win();
      announceAchievements();
      toast(`🚀 Published v${res.version}!`);
      ugcDetail(id);
    } catch (e) {
      toast(e.message || "Couldn't publish");
    }
  };
  if (!fromTest && !version && !spec.title) setTimeout(() => $('#ed-title', el)?.focus(), 300);
  restartPreview();
}

// ------------------------------------------------------------------ Reef Blocks
async function blocksMenu() {
  const s = load();
  const key = dayKey();
  const r = await modal(`<h2>🧱 Reef Blocks</h2>
    <p>Drag pieces onto the reef. Fill a <b>row or column</b> to clear it. Clear several at once or keep clearing turn after turn for <b>combos</b>!</p>
    <p class="muted small">Best: <b>${fmt(s.blocks.best)}</b> · Today's daily: <b>${s.blocksDaily[key] !== undefined ? fmt(s.blocksDaily[key]) : '–'}</b></p>`, {
    buttons: [
      ...(s.blocksRun ? [{ label: '▶ Continue run', value: 'continue', cls: 'green' }] : []),
      { label: s.blocksRun ? 'New endless run' : '▶ Endless', value: 'endless', cls: s.blocksRun ? 'blue' : 'green' },
      { label: '📅 Daily Reef (same pieces for all)', value: 'daily', cls: 'blue' },
      { label: `🐠 Rescue – free the trapped fish (${Object.keys(s.blocksRescue || {}).length}/${RESCUE_LEVELS})`, value: 'rescue', cls: 'blue' },
      { label: '🏆 Leaderboard', value: 'lb', cls: 'ghost' },
    ],
  });
  if (r === 'continue') playBlocks({ resume: true });
  else if (r === 'endless') { update((d) => { d.blocksRun = null; }); playBlocks({}); }
  else if (r === 'daily') playBlocks({ daily: true });
  else if (r === 'rescue') rescueMap();
  else if (r === 'lb') showLeaderboard('blocks');
}

async function rescueMap() {
  const done = load().blocksRescue || {};
  const next = Math.min(RESCUE_LEVELS, Object.keys(done).length + 1);
  const r = await modal(`<h2>🐠 Reef Rescue</h2><p class="small">Fish are stuck in the coral. Finish the row or column a fish is in to set it free – before you run out of pieces. From level 5 the <b>tide</b> pushes a new row up every few pieces: don't let a fish get swept off the top!</p>
    <div class="rescue-grid">${Array.from({ length: RESCUE_LEVELS }, (_, i) => {
      const n = i + 1, st = done[n] || 0, open = n <= next;
      return `<button class="rescue-lv ${st ? 'done' : ''}" data-n="${n}" ${open ? '' : 'disabled'} aria-label="Level ${n}${st ? `, ${st} stars` : open ? '' : ', locked'}"><b>${n}</b><small>${st ? '★'.repeat(st) : open ? '🐠'.repeat(Math.min(3, rescueLevel(n).fish)) : '🔒'}</small></button>`;
    }).join('')}</div>`, {
    buttons: [{ label: `▶ Level ${next}`, value: next, cls: 'green' }, { label: 'Back', value: null, cls: 'ghost' }],
    onOpen: (sheet) => { for (const b of $$('[data-n]', sheet)) b.onclick = () => closeModal(Number(b.dataset.n)); },
  });
  if (Number.isInteger(r)) playBlocks({ rescue: r });
  else blocksMenu();
}

function playBlocks(opts) {
  leaveGame();
  try { history.pushState({ g: 1 }, ''); } catch { /* sandboxed */ }
  setBackground(['#4be3c0', '#0b6e8a']);
  const s = load();
  const key = dayKey();
  let seed, game;
  if (opts.resume && s.blocksRun) {
    seed = s.blocksRun.seed;
    const r = replayBlocks(seed, s.blocksRun.log);
    game = r.ok ? r.game : new BlockGame({ seed });
  } else if (opts.rescue) {
    seed = RESCUE_SEEDS[opts.rescue - 1];
    game = new BlockGame({ seed, rescue: opts.rescue });
  } else {
    seed = opts.daily ? blocksSeed('blocksDaily', key) : randSeed();
    game = new BlockGame({ seed });
  }
  const run = { kind: 'blocks', daily: !!opts.daily, rescue: opts.rescue || 0, seed, key, game };
  // Daily: race today's #1 run as a ghost
  if (run.daily) api.ghost('blocksDaily', key).then((gh) => {
    if (!gh || gh.me || currentRun !== run) return;
    const r = replayBlocks(seed, []);
    const g2 = r.game, scores = [0];
    for (const a of gh.log) { if (a[0] === 'p') { g2.place(a[1], a[2], a[3]); scores.push(g2.score); } else if (a[0] === 'u') { g2.undo(); scores.pop(); } }
    run.ghost = { name: gh.name, score: gh.score, scores };
    refresh();
  });
  currentRun = run;
  const best = () => (run.daily ? load().blocksDaily[key] || 0 : load().blocks.best);
  const el = showScreen('blocks', `
    <div class="hud">
      <button class="icon-btn" id="b-pause" aria-label="Pause">⏸</button>
      <div class="box grow"><span class="lbl">Score</span><span class="n" id="b-score" style="font-size:1.6rem;font-weight:900">0</span></div>
      ${run.rescue ? `<div class="box"><span class="lbl">Fish</span><b id="b-fish">🐠 0/${game.fish.size}</b></div><div class="box"><span class="lbl">Pieces</span><b id="b-left">${game.piecesLeft}</b></div>` : `<div class="box"><span class="lbl">${run.daily ? 'Today best' : 'Best'}</span><b id="b-best">${fmt(best())}</b></div>`}
      ${run.daily ? '<div class="box" id="b-ghost-box" hidden><span class="lbl" id="b-ghost-name">👻</span><b id="b-ghost">–</b></div>' : ''}
    </div>
    <div class="board-wrap"><canvas id="b-canvas" aria-label="Reef Blocks board. Press 1, 2 or 3 to pick a piece, arrows to move, Enter to place."></canvas></div>
    <div class="boosters">
      <button class="booster" id="b-undo" aria-label="Undo last move">↶<span class="cnt">${game.undosLeft}</span></button>
      <div class="mode-label" style="align-self:center">${run.rescue ? `🐠 Rescue ${run.rescue}${game.rescue.tideEvery ? ` · 🌊 tide every ${game.rescue.tideEvery}` : ''}` : run.daily ? '📅 Daily Reef' : '🧱 Endless'} · combo <b id="b-combo">–</b></div>
    </div>`);
  const totalFish = game.fish.size;
  function refresh() {
    $('#b-score', el).textContent = fmt(game.score);
    if (run.rescue) { $('#b-fish', el).textContent = `🐠 ${game.freed}/${totalFish}`; $('#b-left', el).textContent = game.piecesLeft; }
    else $('#b-best', el).textContent = fmt(Math.max(best(), game.score));
    if (run.ghost) {
      const gs = run.ghost.scores[Math.min(game.placed, run.ghost.scores.length - 1)];
      $('#b-ghost-box', el).hidden = false;
      $('#b-ghost-name', el).textContent = `👻 #1 ${run.ghost.name}`;
      $('#b-ghost', el).textContent = `${fmt(gs)}${game.score >= gs ? ' ✓' : ''}`;
    }
    $('#b-combo', el).textContent = game.combo > 1 ? `x${game.combo}` : '–';
    $('#b-undo .cnt', el).textContent = game.undosLeft;
    $('#b-undo', el).disabled = !(game.undosLeft > 0 && game.prev);
  }
  view = new BlocksView($('#b-canvas', el), game, {
    reducedMotion: s.settings.reducedMotion,
    onPlaced: async (res) => {
      refresh();
      if (!run.daily && !run.rescue) update((d) => { d.blocksRun = game.state === 'playing' ? { seed, log: game.log } : null; });
      if (res.perfect) update((d) => { d.stats.perfectClears++; });
      if (res.freed?.length) { sfx.win(); view?.popup?.(`🐠 ${res.freed.length > 1 ? `${res.freed.length} fish` : 'Fish'} free!`, '#7CFFB2', 0.6); }
      if (res.tide) { sfx.zap(); view?.popup?.('🌊 Tide pushed up!', '#7FD4FF', 0.9); }
      if (game.state === 'won') return setTimeout(() => endRescue(run), 700);
      if (game.state === 'over') {
        // an unused undo is offered before the run ends
        if (game.undosLeft > 0 && game.prev && !run.rescue) {
          const u = await modal('<h2>Out of room!</h2><p>You still have an undo – take back your last piece?</p>', { buttons: [{ label: '↶ Undo last piece', value: 'undo', cls: 'green' }, { label: 'End the run', value: 'end', cls: 'ghost' }], dismissable: false });
          if (u === 'undo' && game.undo()) { sfx.swap(); refresh(); view?.sync?.(); return; }
        }
        setTimeout(() => (run.rescue ? endRescue(run) : endBlocks(run)), 600);
      }
    },
  });
  $('#b-pause', el).onclick = () => { sfx.tap(); pauseMenu(); };
  $('#b-undo', el).onclick = () => {
    if (game.undo()) { sfx.swap(); refresh(); if (!run.daily && !run.rescue) update((d) => { d.blocksRun = { seed, log: game.log }; }); }
  };
  refresh();
  if (!load().blocks.games && !opts.resume) toast('Drag a piece from the tray onto the reef!');
}

async function endRescue(run) {
  if (run.ended) return;
  run.ended = true;
  const game = run.game, n = run.rescue, L = game.rescue;
  const won = game.state === 'won';
  const stars = won ? (game.piecesLeft >= L.pieces * 0.3 ? 3 : game.piecesLeft >= L.pieces * 0.12 ? 2 : 1) : 0;
  const prev = load().blocksRescue?.[n] || 0;
  const shells = won ? (prev ? Math.max(0, stars - prev) * 10 : 15 + stars * 5) : 2;
  update((d) => { d.blocksRescue = { ...(d.blocksRescue || {}) }; if (won) d.blocksRescue[n] = Math.max(prev, stars); d.shells += shells; d.blocks.games++; });
  noteGameEnd('reef', won && stars > prev);
  won ? sfx.win() : sfx.lose();
  const r = await modal(`<h2>${won ? '🐠 All fish rescued!' : game.overReason || 'No more room!'}</h2>
    ${won ? `<div class="big-stars" role="img" aria-label="${stars} of 3 stars">${[0, 1, 2].map((i) => `<span class="${i < stars ? 'star-on' : 'star-off'}" aria-hidden="true">★</span>`).join('')}</div>` : `<p class="muted">${game.freed} of ${game.freed + game.fish.size} fish freed.</p>`}
    <p class="muted small">${game.piecesLeft} piece${game.piecesLeft === 1 ? '' : 's'} left · ${fmt(game.score)} points</p>
    ${shells ? `<div class="reward">+${shells} 🐚</div>` : ''}`, {
    dismissable: false,
    buttons: [...(won && n < RESCUE_LEVELS ? [{ label: `▶ Level ${n + 1}`, value: 'next', cls: 'green' }] : []), { label: '↻ Try again', value: 'again', cls: won ? 'blue' : 'green' }, { label: '🗺️ Levels', value: 'map', cls: 'ghost' }],
  });
  if (r === 'next') playBlocks({ rescue: n + 1 });
  else if (r === 'again') playBlocks({ rescue: n });
  else rescueMap();
}

async function endBlocks(run) {
  if (run.ended) return;
  run.ended = true;
  const game = run.game;
  const score = game.score;
  const s = load();
  const prevBest = run.daily ? s.blocksDaily[run.key] || 0 : s.blocks.best;
  const isBest = score > prevBest;
  const hotBonus = noteGameEnd('reef', isBest) ? 2 : 1;
  const shells = Math.min(40, 3 + Math.floor(score / 100)) * hotBonus;
  update((d) => {
    d.blocks.games++;
    if (score > d.blocks.best) d.blocks.best = score;
    if (run.daily) d.blocksDaily[run.key] = Math.max(d.blocksDaily[run.key] || 0, score);
    d.blocksRun = null;
    d.stats.lines += game.linesCleared;
    d.stats.bestCombo = Math.max(d.stats.bestCombo, game.bestCombo);
    d.shells += shells;
  });
  isBest ? sfx.win() : sfx.lose();
  announceAchievements();
  const board = run.daily ? 'blocksDaily' : 'blocks';
  const p = modal(`<h2>No more room!</h2>
    <div class="big-score">${fmt(score)}</div>
    ${isBest ? '<p>🎉 New best!</p>' : `<p class="muted">Best: ${fmt(prevBest)}</p>`}
    <p class="muted small">${game.linesCleared} lines · best combo x${game.bestCombo || 0} · ${game.placed} pieces</p>
    ${run.ghost ? `<p>${score > run.ghost.score ? `👻 You beat today's #1 run by <b>${esc(run.ghost.name)}</b>!` : `👻 Today's #1, <b>${esc(run.ghost.name)}</b>, finished with ${fmt(run.ghost.score)}.`}</p>` : ''}
    <div class="reward">+${shells} 🐚</div>
    <p class="muted small" id="r-rank">Checking leaderboard…</p>`, {
    dismissable: false,
    buttons: [
      { label: '↻ Play again', value: 'again', cls: 'green' },
      ...(run.daily ? [{ label: '📤 Share', value: 'share', cls: 'blue' }] : []),
      { label: '🏆 Leaderboard', value: 'lb', cls: 'ghost' },
      { label: '🏠 Home', value: 'home', cls: 'ghost' },
    ],
  });
  let rank = null;
  submitRun({ board, key: run.daily ? run.key : 'all', seed: run.seed, log: game.log, score }).then((res) => {
    rank = res?.rank;
    const el = $('#r-rank');
    if (!el) return;
    if (res?.queued) el.textContent = "Offline – we'll submit your score later.";
    else if (res?.skipped) el.textContent = 'Leaderboard is turned off in settings.';
    else if (res?.rank) el.innerHTML = `World rank: <b>#${res.rank}</b>`;
    else el.textContent = res?.error || '';
  });
  const r = await p;
  if (r === 'again') playBlocks({ daily: run.daily });
  else if (r === 'share') { await shareText(`🧱 Tidepop Daily Reef ${run.key}\nScore: ${fmt(score)}${rank ? ` · Rank #${rank}` : ''}\n${location.origin}${location.pathname}`); showHub(); }
  else if (r === 'lb') showLeaderboard(board);
  else showHub();
}

// ------------------------------------------------------------------ leaderboards
const LB_GAMES = () => [
  { id: 'tidepop', label: '🐚 Shell Swap', boards: [['daily', '📅 Daily Dive'], ['deep', '🐋 Deep Dive'], ['stars', '⭐ Adventure']] },
  { id: 'reef', label: '🧱 Reef Blocks', boards: [['blocksDaily', '📅 Today'], ['blocks', '🏆 All-time']] },
  ...ARCADE.map((g) => ({ id: g.id, label: `${g.icon} ${g.title}`, boards: g.special ? [[g.id + 'Daily', '📅 Today']] : [[g.id + 'Daily', '📅 Today'], [g.id + 'Week', '🗓️ This week'], [g.id, '🏆 All-time']] })),
];
const boardKey = (board) => (BOARDS[board].period === 'day' ? dayKey() : BOARDS[board].period === 'week' ? weekKey() : 'all');

function localBest(board) {
  const s = load();
  const def = BOARDS[board];
  if (def?.arcade) {
    const st = arcadeStats(def.arcade);
    return def.daily ? st.daily[dayKey()] : def.weekly ? st.week?.[weekKey()] : st.best || undefined;
  }
  switch (board) {
    case 'daily': return s.dailyDive[dayKey()]?.best;
    case 'deep': return s.deep[weekKey()];
    case 'blocksDaily': return s.blocksDaily[dayKey()];
    case 'blocks': return s.blocks.best || undefined;
    case 'stars': return totalStars(s) || undefined;
  }
}

async function showLeaderboard(board = 'daily') {
  leaveGame();
  setBackground(['#7c4dff', '#1a237e']);
  const s = load();
  if (!BOARDS[board]) board = 'daily';
  const games = LB_GAMES();
  const game = games.find((g) => g.boards.some(([b]) => b === board)) || games[0];
  const tab = { board, key: () => boardKey(board) };
  const el = showScreen('leaderboard', `
    <div class="topbar"><button class="icon-btn" id="l-back" aria-label="Back">←</button><h2 class="grow">Leaderboards</h2>
      <button class="icon-btn" id="l-refresh" aria-label="Refresh">⟳</button></div>
    <div class="tabs" role="tablist" aria-label="Game">${games.map((g) => `<button role="tab" class="tab ${g.id === game.id ? 'on' : ''}" data-b="${g.boards[0][0]}" aria-selected="${g.id === game.id}">${g.label}</button>`).join('')}</div>
    <div class="tabs sub" role="tablist" aria-label="Board">${game.boards.map(([b, label]) => `<button role="tab" class="tab ${b === board ? 'on' : ''}" data-b="${b}" aria-selected="${b === board}">${label}</button>`).join('')}</div>
    <p class="small muted" id="l-sub">${BOARDS[tab.board].period === 'day' ? `Today (${tab.key()} UTC)` : BOARDS[tab.board].period === 'week' ? `This week (${tab.key()})` : 'All time'} · every score is verified by replaying the game${api.backendKind() === 'shared' ? '' : ' on the server'}</p>
    <div class="scroll"><div class="list" id="l-list"><p class="center muted">Loading…</p></div></div>
    <p class="center small muted">You are <b>${esc(s.name)}</b> · <button class="btn sm ghost" id="l-name">Change name</button></p>`);
  $('#l-back', el).onclick = () => { sfx.tap(); showHub(); };
  $('#l-refresh', el).onclick = () => { sfx.tap(); showLeaderboard(tab.board); };
  $('#l-name', el).onclick = () => { sfx.tap(); showSettings(); };
  for (const b of $$('.tab', el)) b.onclick = () => { sfx.tap(); showLeaderboard(b.dataset.b); };
  $('.tab.on', el)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const list = $('#l-list', el);
  const unit = tab.board === 'stars' ? '⭐' : '';
  if (!s.settings.leaderboard) {
    list.innerHTML = `<div class="tip">The online leaderboard is turned off in Settings. Your best here: <b>${localBest(tab.board) !== undefined ? fmt(localBest(tab.board)) : '–'}</b></div>`;
    return;
  }
  try {
    await api.flushPending().catch(() => {});
    const data = await api.top(tab.board, tab.key());
    if (currentScreen() !== 'leaderboard') return;
    $('#l-sub', el)?.insertAdjacentHTML('beforeend', api.backendKind() === 'shared' ? ' · shared with everyone who plays this page' : '');
    if (!data.entries.length) {
      list.innerHTML = `<p class="center muted">No scores yet – be the first! 🐚</p>`;
      return;
    }
    list.innerHTML = data.entries.map((e) => `<div class="item ${e.me ? 'me' : ''}"><span class="rank ${e.rank <= 3 ? 'medal-' + e.rank : ''}">${e.rank <= 3 ? ['🥇', '🥈', '🥉'][e.rank - 1] : '#' + e.rank}</span><span class="name">${esc(e.name)}${e.me ? ' (you)' : ''}</span><span class="val">${fmt(e.score)} ${unit}</span></div>`).join('')
      + (data.me && !data.entries.some((e) => e.me) ? `<div class="item me"><span class="rank">#${data.me.rank}</span><span class="name">${esc(s.name)} (you)</span><span class="val">${fmt(data.me.score)} ${unit}</span></div>` : '')
      + `<p class="center small muted">${data.total} player${data.total === 1 ? '' : 's'}</p>`;
  } catch (e) {
    if (currentScreen() !== 'leaderboard') return;
    const lb = localBest(tab.board);
    if (e?.status === 403 || e?.status === 401) { list.innerHTML = `<div class="tip">${esc(e.message)} Your best here: <b>${lb !== undefined ? fmt(lb) : '–'}</b></div>`; return; }
    list.innerHTML = `<div class="tip">📡 Can't reach the leaderboard server right now (offline, or no server is set up for this copy of the game).<br><br>Your best here: <b>${lb !== undefined ? fmt(lb) + ' ' + unit : '–'}</b>${s.pending.length ? `<br>${s.pending.length} score(s) waiting to be sent.` : ''}</div>`;
  }
}

// ------------------------------------------------------------------ achievements / shop / help
function showAchievements() {
  leaveGame();
  const s = load();
  const el = showScreen('achievements', `
    <div class="topbar"><button class="icon-btn" id="a-back" aria-label="Back">←</button><h2 class="grow">Achievements</h2>
      <span class="pill">${Object.keys(s.achievements).length}/${ACHIEVEMENTS.length}</span></div>
    <div class="scroll ach"><div class="list">${ACHIEVEMENTS.map((a) => {
    const got = !!s.achievements[a.id];
    const v = Math.min(a.goal, a.get(s) || 0);
    return `<div class="item ${got ? '' : 'locked'}"><span style="font-size:1.6rem">${got ? a.icon : '🔒'}</span>
      <div class="grow" style="text-align:left"><b>${esc(a.name)}</b><div class="small muted">${esc(a.desc)}</div>
      ${got ? '' : `<div class="progress"><div style="width:${(v / a.goal) * 100}%"></div></div>`}</div>
      <span class="val">${got ? '✅' : `+${a.reward}🐚`}</span></div>`;
  }).join('')}</div></div>`);
  $('#a-back', el).onclick = () => { sfx.tap(); showHub(); };
}

async function showShop() {
  const s = load();
  const r = await modal(`<h2>🛍️ Shell Shop</h2><p class="muted small">Shells are earned by playing – win levels, finish dives, claim daily treasure and unlock achievements. There's nothing to buy with real money, ever.</p>
    <p><span class="pill">🐚 ${fmt(s.shells)}</span></p>
    <div class="list">${SHOP.map((it) => `<div class="item"><span style="font-size:1.6rem">${it.icon}</span><div class="grow" style="text-align:left"><b>${it.name}</b> <span class="small muted">(have ${s.boosters[it.id]})</span><div class="small muted">${it.desc}</div></div>
      <button class="btn sm" data-buy="${it.id}" ${s.shells < it.price ? 'disabled' : ''}>🐚 ${it.price}</button></div>`).join('')}</div>`,
  {
    buttons: [{ label: 'Done', value: null, cls: 'ghost' }],
    onOpen: (sheet) => {
      for (const b of $$('[data-buy]', sheet)) {
        b.onclick = () => {
          const it = SHOP.find((x) => x.id === b.dataset.buy);
          if (load().shells < it.price) return;
          update((d) => { d.shells -= it.price; d.boosters[it.id]++; });
          sfx.coin();
          toast(`Bought ${it.icon} ${it.name}`);
          closeModal('again');
        };
      }
    },
  });
  if (r === 'again') showShop();
  else if (currentScreen() === 'home') goHome();
  else if (currentScreen() === 'hub') showHub();
}

function howToPlay() {
  const ic = (c) => `<img alt="" src="${iconURL(c, 48)}" style="width:26px;height:26px;vertical-align:middle">`;
  return modal(`<h2>How to play</h2>
    <div class="tip"><b>Match 3+</b> ${ic(0)}${ic(0)}${ic(0)} by swiping a creature into a neighbour's spot (or tap one, then tap its neighbour). Only swaps that make a match count.</div>
    <div class="tip"><b>Specials</b><br>🌊 <b>Wave</b> – match 4 in a line. Clears a whole row or column.<br>🫧 <b>Bubble Bomb</b> – match in an L or T shape. Blasts the 3×3 area.<br>🦪 <b>Pearl</b> – match 5 in a line. Swap it with any creature to clear every one of that kind.</div>
    <div class="tip">🌟 <b>Wish Star</b> – match 4 in a 2×2 square. It swims to something you need (algae, a crate, a goal creature) and clears it – swap it with another special to carry that special there.</div>
    <div class="tip">🌊 <b>Tide levels</b> – every few moves a wave sweeps the bottom row and fires any specials in it.</div>
    <div class="tip"><b>Combos</b> – swap two specials together! Wave+Wave = cross, Wave+Bomb = giant cross, Bomb+Bomb = huge blast, Pearl+special = transform them all, Pearl+Pearl = clear the board!</div>
    <div class="tip"><b>Goals</b> – 🎯 reach a score, collect creatures, 🌿 clean algae (match on top of it), 📦 break crates (match next to them). Leftover moves become a <b>Tidal Finale</b> for bonus points.</div>
    <div class="tip"><b>Blockers</b> – 🪢 <b>Kelp</b> holds a shell in place: match it (or blast it) to cut it free. 🦑 <b>Squid ink</b> blocks a cell like a crate, and <b>spreads to a neighbour after every move that clears none of it</b> – deal with it early!</div>
    <div class="tip"><b>Pre-game boosters</b> (from level ${PRE_BOOSTER_FROM}) – pick them on the level card before you press Play: 🌊 <b>Wave Pair</b> (two Waves), 🫧 <b>Bubble Start</b> (a Bubble Bomb) or 🦪 <b>Pearl Start</b> (a Pearl). Earn them as gifts or buy them with shells in the Shell Shop.</div>
    <div class="tip"><b>Reef Blocks</b> – drag pieces onto the 8×8 reef. Full rows and columns clear. Keep clearing for combos; one undo per run.</div>
    <div class="tip"><b>Keyboard</b> – arrows move, Enter selects; in Reef Blocks press 1/2/3 to pick a piece.</div>`,
  { buttons: [{ label: 'Got it!', value: true }] });
}

// ------------------------------------------------------------------ settings
function wireSwitches(root) {
  for (const sw of $$('.switch', root)) {
    sw.onclick = () => {
      const k = sw.dataset.k;
      const v = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(v));
      update((d) => { d.settings[k] = v; if (k === 'reducedMotion') d.settings.reducedMotionUser = true; });
      applySettings();
      if (k === 'reducedMotion') clearSpriteCache();
      sfx.tap();
    };
  }
}

async function shareText(text) {
  const kind = /ref=(\w+)/.exec(text)?.[1] || 'other';
  try {
    if (navigator.share) { await navigator.share({ text }); api.track('share', kind); return; }
  } catch { return; } // cancelled
  try {
    await navigator.clipboard.writeText(text);
    api.track('share', kind);
    toast('Copied to clipboard!');
  } catch {
    await modal(`<h2>Share</h2><textarea readonly>${esc(text)}</textarea>`, { buttons: [{ label: 'Close', value: null }] });
  }
}

function showSettings() {
  leaveGame();
  const s = load();
  const sw = (k, label, sub = '') => `<div class="setting"><span>${label}${sub ? `<br><span class="small muted">${sub}</span>` : ''}</span><button class="switch" role="switch" aria-label="${label}" data-k="${k}" aria-checked="${!!s.settings[k]}"></button></div>`;
  const el = showScreen('settings', `
    <div class="topbar"><button class="icon-btn" id="s-back" aria-label="Back">←</button><h2 class="grow">Settings</h2></div>
    <div class="scroll">
      <h3>☁️ Account</h3>
      <div id="s-account"></div>
      <h3 style="margin-top:18px">Your name</h3>
      <div class="name-settings">${nameFieldHtml(s.name)}<button class="btn sm" id="s-save-name">Save name</button></div>
      ${isKid() ? '<p class="small muted">Players under 13 get a random friendly name – tap 🎲 to pick another.</p>' : ''}
      <h3 style="margin-top:18px">Sound & feel</h3>
      ${sw('sfx', '🔊 Sound effects')}${sw('voice', '🗣️ Voice callouts')}${sw('music', '🎵 Music')}${sw('haptics', '📳 Vibration')}
      ${sw('reducedMotion', '🧘 Reduced motion', 'Calmer animations, no screen shake')}
      <h3 style="margin-top:18px">🌙 Cozy mode</h3>
      <p class="small muted">A calm night ambience for the whole game: soundscape, warm lamp light, a slow lullaby instead of the day music, and a sleep timer.</p>
      <div class="seg" data-cozy="cozy">${[['off', 'Off'], ['on', 'On'], ['night', '🌙 Only at night']].map(([v, l]) => `<button class="seg-btn ${s.settings.cozy === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
      <p class="small" style="margin:10px 0 4px">Vibe</p>
      <div class="seg" data-cozy="cozySound">${VIBES.map((v) => [v.id, `${v.icon} ${v.name}`]).map(([v, l]) => `<button class="seg-btn ${(s.settings.cozySound || 'rain') === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
      <div class="range-row"><span>🔈</span><input type="range" id="s-cozyvol" min="0" max="100" value="${Math.round((s.settings.cozyVol ?? 0.6) * 100)}" aria-label="Rain volume"><span>🔊</span></div>
      ${sw('thunder', '⛈️ Distant thunder', 'With rain · a soft sky glow, no flashes with Reduced motion')}
      ${sw('cozyWindow', '💧 Raindrops on the window', 'Drops trickle down the screen glass – they never block taps')}
      <p class="small" style="margin:8px 0 4px">⏲️ Sleep timer – fade the rain out after</p>
      <div class="seg" data-cozy="sleepTimer">${[[0, 'Off'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '1½ h']].map(([v, l]) => `<button class="seg-btn ${Number(s.settings.sleepTimer || 0) === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
      ${cozySleeping() ? '<button class="btn sm blue" id="s-wake" style="margin-top:8px">🌧️ Bring the rain back</button>' : ''}
      <h3 style="margin-top:18px">Leaderboards</h3>
      ${sw('leaderboard', '🏆 Take part in online leaderboards', 'Only your name and scores are shared')}
      ${sw('analytics', '📊 Send anonymous usage counts', 'No player ID, no cookies – just tallies like "a game ended"')}
      <div class="row" style="margin-top:10px;flex-wrap:wrap;gap:10px">
        <button class="btn sm ghost" id="s-forget">Delete my online scores</button>
      </div>
      <h3 style="margin-top:18px">Your progress</h3>
      <p class="small muted">Progress is saved on this device. Move it to another device with a save code.</p>
      <div class="row" style="flex-wrap:wrap;gap:10px">
        <button class="btn sm blue" id="s-export">Export save code</button>
        <button class="btn sm blue" id="s-import">Import save code</button>
        <button class="btn sm red" id="s-reset">Reset progress</button>
      </div>
      <h3 style="margin-top:18px">About</h3>
      <div class="row" style="flex-wrap:wrap;gap:10px"><button class="btn sm ghost" id="s-help">❓ How to play</button><button class="btn sm ghost" id="s-privacy">🔒 Privacy</button></div>
      <p class="small muted">Tidepop v1.0 (engine ${ENGINE_VERSION}) · free to play.</p>
    </div>`);
  wireSwitches(el);
  renderAccountBox();
  for (const group of $$('[data-cozy]', el)) {
    for (const b of $$('.seg-btn', group)) b.onclick = () => {
      $$('.seg-btn', group).forEach((x) => x.classList.toggle('on', x === b));
      const k = group.dataset.cozy;
      update((d) => { d.settings[k] = k === 'sleepTimer' ? Number(b.dataset.v) : b.dataset.v; if (k === 'cozy' && b.dataset.v !== 'off') d.settings.cozyLast = b.dataset.v; });
      applySettings();
      sfx.tap();
    };
  }
  const vol = $('#s-cozyvol', el);
  vol.oninput = () => { update((d) => { d.settings.cozyVol = Number(vol.value) / 100; }); applySettings(); };
  $('#s-wake', el)?.addEventListener('click', () => { wakeCozy(); sfx.tap(); showSettings(); });
  $('#s-back', el).onclick = () => { sfx.tap(); showHub(); };
  $('#s-help', el).onclick = () => howToPlay();
  const checkName = wireNameField(el, (ok) => { $('#s-save-name', el).disabled = !ok; });
  if (isKid()) $('#nf-input', el).readOnly = true;
  $('#s-save-name', el).onclick = async () => {
    const name = checkName();
    if (!name) { sfx.bad?.(); return; }
    if (name === load().name) { toast('That is already your name'); return; }
    update((d) => { d.name = name; });
    sfx.coin();
    toast(`You are now ${name}`);
    if (load().token || api.backendKind() === 'shared') api.rename(name).catch(() => toast('Name saved – it will sync to the leaderboard later'));
  };
  $('#s-forget', el).onclick = async () => {
    const ok = await modal('<h2>Delete online scores?</h2><p>This removes your name and all your scores from the online leaderboards. Your progress on this device stays.</p>',
      { buttons: [{ label: 'Delete', value: true, cls: 'red' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true });
    if (!ok) return;
    try { await api.forgetMe(); toast('Your online scores were deleted'); } catch { toast("Couldn't reach the server – try again when online"); }
  };
  $('#s-export', el).onclick = () => {
    const code = exportSave();
    modal(`<h2>Your save code</h2><p class="small muted">Keep it private – it contains your leaderboard key.</p><textarea readonly id="s-code">${code}</textarea>`,
      { buttons: [{ label: 'Copy', value: 'copy', cls: 'blue' }, { label: 'Close', value: null, cls: 'ghost' }], row: true })
      .then((r) => { if (r === 'copy') navigator.clipboard?.writeText(code).then(() => toast('Copied!'), () => toast('Select the text and copy it')); });
  };
  $('#s-import', el).onclick = async () => {
    let code = '';
    const r = await modal('<h2>Import save</h2><p class="small muted">This replaces the progress on this device.</p><textarea id="s-in" placeholder="Paste your save code"></textarea>',
      { buttons: [{ label: 'Import', value: 'go', cls: 'green' }, { label: 'Cancel', value: null, cls: 'ghost' }], row: true, onOpen: (sh) => { $('#s-in', sh).oninput = (e) => (code = e.target.value); } });
    if (r !== 'go') return;
    try { importSave(code); applySettings(); toast('Progress imported!'); showSettings(); } catch (e) { toast(e.message || 'That code didn’t work'); }
  };
  $('#s-reset', el).onclick = async () => {
    const a = await modal('<h2>Reset all progress?</h2><p>Levels, stars, shells, boosters and achievements on this device will be erased.</p>',
      { buttons: [{ label: 'Yes, reset', value: true, cls: 'red' }, { label: 'Cancel', value: false, cls: 'ghost' }], row: true });
    if (!a) return;
    const b = await modal('<h2>Are you really sure?</h2><p>This can’t be undone.</p>',
      { buttons: [{ label: 'Erase everything', value: true, cls: 'red' }, { label: 'Keep my progress', value: false, cls: 'green' }] });
    if (!b) return;
    resetSave();
    applySettings();
    toast('Progress reset. Welcome back to the reef!');
    showHub();
    onboarding();
  };
  $('#s-privacy', el).onclick = () => modal(`<h2>🔒 Privacy</h2><p class="small"><a href="privacy.html" target="_blank" rel="noopener">Read the full privacy policy &amp; terms</a></p><div class="tip">
    • Accounts are optional and need no email. With one, we store your username, a salted hash of your password (never the password itself) and your game save, so you can play on any device. Delete it any time in Settings.<br>
    • Without an account, your progress stays on your device.<br>
    • Inside claude.ai, your save is kept privately in your Claude account's area of this game's database.<br>
    • If online leaderboards are on, only the name you chose, a random player ID and your game moves/scores are sent – to verify scores fairly.<br>
    • Daily boards are deleted after 30 days, weekly boards after 12 weeks.<br>
    • You can delete your online scores at any time in Settings.<br>
    • Anonymous usage counts carry no ID or cookie and can be switched off above.</div>`, { buttons: [{ label: 'OK', value: null }] });
}

// double-tap zoom is off on game boards via touch-action; pinch-zoom stays available (WCAG 1.4.4)
document.addEventListener('dblclick', (e) => { if (e.target.closest?.('canvas')) e.preventDefault(); }, { passive: false });

// handy for debugging from the console
window.tidepop = { load, save, getLevel, SPECIAL, view: () => view };

// warm today's chess puzzle in the background (a worker; it takes a while on a phone) so opening it is instant
setTimeout(() => {
  try {
    if (puzzleStats().days[dayKey()]) return;
    import('./arcade/chess-ai.js').then((m) => m.puzzleFor(hashString('tidepop-chess-puzzle-' + dayKey()), true)).catch(() => {});
  } catch { /* optional */ }
}, 8000);
boot();
