// Live-ops: rotating daily missions + a weekly tier, the free Tide Pass
// (seasonal XP track with cosmetic rewards, no paid track), the sticker
// album and Pip's wardrobe (a shell sink that never runs dry).
// Pure functions over the save object – the UI lives in main.js.

import { hashString, Rng } from './rng.js';

// ---------------------------------------------------------------- missions
// Each template reads the day's counters in d.missions:
// { day, best, hot, games, ids: [], tide, versus, levels, cove, claimed }
export const MISSION_POOL = [
  { id: 'dailies', easy: true, text: () => 'Play 3 daily challenges', goal: 3, cur: (m, ctx) => ctx.dailies },
  { id: 'games5', easy: true, text: () => 'Finish 5 games', goal: 5, cur: (m) => m.games || 0 },
  { id: 'games3', easy: true, text: () => 'Finish 3 games', goal: 3, cur: (m) => m.games || 0 },
  { id: 'best', text: () => 'Beat one of your personal bests', goal: 1, cur: (m) => m.best || 0 },
  { id: 'hot', text: (ctx) => `Play today's hot game: ${ctx.hot.icon} ${ctx.hot.title}`, goal: 1, cur: (m) => m.hot || 0 },
  { id: 'variety', text: () => 'Play 3 different games', goal: 3, cur: (m) => (m.ids || []).length },
  { id: 'friends', text: () => 'Play a game of Chess or Ludo', goal: 1, cur: (m) => m.versus || 0 },
  { id: 'swap', text: () => 'Play 2 Shell Swap levels', goal: 2, cur: (m) => m.levels || 0 },
  { id: 'bluff', text: () => 'Play a round of Bluff', goal: 1, cur: (m) => ((m.ids || []).includes('bluff') ? 1 : 0) },
  { id: 'tower', text: () => 'Build a Reef Tower', goal: 1, cur: (m) => ((m.ids || []).includes('stack') ? 1 : 0) },
  { id: 'cove', text: () => 'Visit your Cozy Cove', goal: 1, cur: (m) => m.cove || 0 },
  { id: 'wordreef', text: () => 'Spell your way through a Word Reef dive', goal: 1, cur: (m) => ((m.ids || []).includes('wordreef') ? 1 : 0) },
  { id: 'carrom', text: () => 'Play a board of Carrom', goal: 1, cur: (m) => ((m.ids || []).includes('carrom') ? 1 : 0) },
  { id: 'brainy', text: () => 'Play Reef Quiz or Word Wise', goal: 1, cur: (m) => ((m.ids || []).some((i) => i === 'quiz' || i === 'words') ? 1 : 0) },
  { id: 'cards', text: () => 'Deal a game of Shell Solitaire', goal: 1, cur: (m) => ((m.ids || []).includes('solitaire') ? 1 : 0) },
];

/** The 3 missions for a day: one easy, two rotating (same for everyone). */
export function pickMissions(day) {
  const rng = new Rng(hashString('missions:' + day));
  const easy = MISSION_POOL.filter((m) => m.easy);
  const rest = MISSION_POOL.filter((m) => !m.easy);
  const a = easy[rng.int(easy.length)];
  const pool = rng.shuffle(rest.slice());
  return [a, pool[0], pool[1]];
}

/** Counters for a finished game. kind: 'versus' | 'level' | undefined */
export function noteMissionGame(d, day, id, { best = false, hot = false, kind } = {}) {
  if (d.missions?.day !== day) d.missions = { day, best: 0, hot: 0, claimed: false };
  const m = d.missions;
  m.games = (m.games || 0) + 1;
  if (best) m.best = (m.best || 0) + 1;
  if (hot) m.hot = (m.hot || 0) + 1;
  if (kind === 'versus' || id === 'chess' || id === 'ludo') m.versus = (m.versus || 0) + 1;
  if (kind === 'level') m.levels = (m.levels || 0) + 1;
  m.ids = [...new Set([...(m.ids || []), id])];
}

// ---------------------------------------------------------------- weekly
// d.week = { week, chests, ids: [], tideDays, games, claimed }
export const WEEKLY = [
  { id: 'chests', text: 'Open the daily mission chest on 4 days', goal: 4, cur: (w) => w.chests || 0 },
  { id: 'variety', text: 'Play 4 different games', goal: 4, cur: (w) => (w.ids || []).length },
  { id: 'games', text: 'Finish 25 games', goal: 25, cur: (w) => w.games || 0 },
];
export const WEEKLY_REWARD = { shells: 250, packs: 2, xp: 250 };

export function weekState(d, week) {
  return d.week?.week === week ? d.week : { week, chests: 0, ids: [], games: 0, claimed: false };
}
export function noteWeekGame(d, week, id) {
  const w = (d.week = weekState(d, week));
  w.games = (w.games || 0) + 1;
  w.ids = [...new Set([...(w.ids || []), id])];
}

// ---------------------------------------------------------------- Tide Pass
// Free seasons. XP from finishing any game, chests and Tide of the Day.
export const SEASONS = [
  { id: 's0', name: 'First Tide', icon: '🌊', from: '2026-10-01', to: '2026-11-30', outfit: 'snorkel' },
  { id: 's1', name: 'Winter Lights', icon: '🏮', from: '2026-12-01', to: '2027-02-28', outfit: 'scarf' },
  { id: 's2', name: 'Abyss', icon: '🐙', from: '2027-03-01', to: '2027-05-31', outfit: 'lantern' },
  { id: 's3', name: 'Coral Bloom', icon: '🪸', from: '2027-06-01', to: '2027-08-31', outfit: 'flower' },
];
export const TIERS = 30;
export const XP_PER_TIER = 400;
/** First Tide started under the old pace and keeps it, so its snorkel stays earnable. */
export const tierXp = (season) => (season?.id === 's0' ? 120 : XP_PER_TIER);
/** Which scripted season's decor & stickers a season uses ("Open Sea" quarters cycle through them). */
export const decorSeason = (season) => season?.decor || season?.id;
export const PACK_PRICE = 300;
export const XP = { game: 10, gameCapPerDay: 30, chest: 60, weekly: 250 };

export function seasonAt(day) {
  const s = SEASONS.find((x) => day >= x.from && day <= x.to);
  if (s) return s;
  // after the scripted seasons: a quarterly "Open Sea" season keeps running
  const [y, mo] = day.split('-').map(Number);
  const q = Math.floor((mo - 1) / 3);
  const from = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  const endMonth = q * 3 + 3;
  const to = `${y}-${String(endMonth).padStart(2, '0')}-${[31, 30, 30, 31][q]}`;
  const outfits = ['captain', 'bubble', 'pearl', 'ribbon'];
  return { id: `q${y}${q}`, name: 'Open Sea', icon: '⛵', from, to, outfit: outfits[(y * 4 + q) % outfits.length], decor: ['s0', 's1', 's2', 's3'][(y * 4 + q) % 4] };
}

/** Days left in the season (inclusive of today). */
export function seasonDaysLeft(season, day) {
  return Math.max(0, Math.round((Date.parse(season.to + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400000) + 1);
}

/** Reward for reaching a tier (1-based). Cosmetics on milestones, shells & packs between. */
export function tierReward(season, tier) {
  if (tier > TIERS) return { packs: 1, shells: 50, label: 'Bonus tier: sticker pack + 50 🐚' };
  if (tier === TIERS) return { outfit: season.outfit, shells: 300, label: `${OUTFIT[season.outfit]?.icon || '🎁'} ${OUTFIT[season.outfit]?.name || 'Season outfit'} for Pip + 300 🐚` };
  if (tier % 10 === 0) return { packs: 3, shells: 150, label: '3 sticker packs + 150 🐚' };
  if (tier % 5 === 0) return { packs: 2, label: '2 sticker packs' };
  if (tier % 2 === 0) return { packs: 1, label: '1 sticker pack' };
  return { shells: 40 + tier * 3, label: `${40 + tier * 3} 🐚` };
}

export function passState(d, season) {
  return d.pass?.season === season.id ? d.pass : { season: season.id, xp: 0, claimed: 0, day: '', dayGames: 0 };
}
/** Tiers reached; past tier 30 every XP_PER_TIER more is a repeatable bonus tier. */
export const tierOfXp = (xp, season) => Math.floor(xp / tierXp(season));

/** Adds XP (game XP is capped per day). Returns the XP actually added. */
export function addXp(d, season, day, amount, { game = false } = {}) {
  const p = (d.pass = passState(d, season));
  if (p.day !== day) { p.day = day; p.dayGames = 0; }
  if (game) {
    if (p.dayGames >= XP.gameCapPerDay) return 0;
    p.dayGames++;
  }
  p.xp += amount;
  return amount;
}

/** Claims every reached tier; returns the list of rewards granted. */
export function claimTiers(d, season, rollPack) {
  const p = (d.pass = passState(d, season));
  const reached = tierOfXp(p.xp, season);
  const got = [];
  while (p.claimed < reached) {
    p.claimed++;
    const r = tierReward(season, p.claimed);
    got.push({ tier: p.claimed, label: r.label });
    if (r.shells) d.shells += r.shells;
    if (r.outfit) {
      if (d.outfits?.[r.outfit]) { d.shells += 500; got.push({ label: 'You already have this outfit: +500 🐚 instead' }); }
      else d.outfits = { ...(d.outfits || {}), [r.outfit]: 1 };
    }
    if (r.packs) for (let i = 0; i < r.packs; i++) got.push(...openPack(d, rollPack, decorSeason(season)));
  }
  return got;
}

// ---------------------------------------------------------------- stickers
// Game stickers come from playing that game; sea-life stickers from packs.
export const STICKERS = [
  // page 1 – the games (earned by playing)
  { id: 'g-tidepop', icon: '🐚', name: 'Shell Swap', page: 0, game: 'tidepop' },
  { id: 'g-chess', icon: '♟️', name: 'Chess', page: 0, game: 'chess' },
  { id: 'g-ludo', icon: '🎲', name: 'Ludo', page: 0, game: 'ludo' },
  { id: 'g-bluff', icon: '🃏', name: 'Bluff', page: 0, game: 'bluff' },
  { id: 'g-stack', icon: '🗼', name: 'Reef Tower', page: 0, game: 'stack' },
  { id: 'g-wordreef', icon: '🔤', name: 'Word Reef', page: 0, game: 'wordreef' },
  { id: 'g-carrom', icon: '🎯', name: 'Carrom', page: 0, game: 'carrom' },
  { id: 'g-solitaire', icon: '🂡', name: 'Shell Solitaire', page: 0, game: 'solitaire' },
  { id: 'g-quiz', icon: '🧠', name: 'Reef Quiz', page: 0, game: 'quiz' },
  { id: 'g-words', icon: '📖', name: 'Word Wise', page: 0, game: 'words' },
  { id: 'g-eels', icon: '🪜', name: 'Eels & Ladders', page: 0, game: 'eels' },
  { id: 'g-tictac', icon: '⭕', name: 'Tic-Tac-Shell', page: 0, game: 'tictac' },
  // page 2 – shallows (common)
  ...[['🐟', 'Minnow'], ['🐠', 'Clownfish'], ['🦐', 'Shrimp'], ['🐌', 'Sea snail'], ['🦀', 'Hermit crab'], ['⭐', 'Starfish'], ['🪼', 'Moon jelly'], ['🐚', 'Conch'], ['🪸', 'Brain coral'], ['🦆', 'Sea duck'], ['🐸', 'Tide-pool frog'], ['🦞', 'Lobster']]
    .map(([icon, name], i) => ({ id: `s${i}`, icon, name, page: 1, rarity: 'common' })),
  // page 3 – open sea (rare)
  ...[['🐢', 'Sea turtle'], ['🐬', 'Dolphin'], ['🦭', 'Seal'], ['🦦', 'Otter (Pip!)'], ['🐙', 'Octopus'], ['🦑', 'Squid'], ['🐡', 'Pufferfish'], ['🦩', 'Flamingo'], ['🐧', 'Penguin']]
    .map(([icon, name], i) => ({ id: `o${i}`, icon, name, page: 2, rarity: 'rare' })),
  // page 4 – the deep (epic)
  ...[['🦈', 'Shark'], ['🐋', 'Blue whale'], ['🐳', 'Humpback'], ['🧜', 'Merfolk'], ['🔱', 'Trident'], ['💎', 'Deep gem']]
    .map(([icon, name], i) => ({ id: `d${i}`, icon, name, page: 3, rarity: 'epic' })),
];
// One limited sticker page per season: only in that season's packs.
export const SEASON_PAGES = [
  { season: 's0', name: 'First Tide', list: [['🛟', 'Life ring'], ['🏄', 'Surfer'], ['🌅', 'Sunrise'], ['🪁', 'Beach kite'], ['🍦', 'Ice cream'], ['🏖️', 'Beach day']] },
  { season: 's1', name: 'Winter Lights', list: [['🏮', 'Longest-night lantern'], ['❄️', 'Snowflake'], ['⛄', 'Snow pal'], ['🎄', 'Little tree'], ['🧣', 'Cosy scarf'], ['🌟', 'Winter star']] },
  { season: 's2', name: 'Abyss', list: [['🦑', 'Giant squid'], ['🔦', 'Diver torch'], ['🫧', 'Bubble trail'], ['🐟', 'Lanternfish'], ['🗝️', 'Sunken key'], ['🏺', 'Old amphora']] },
  { season: 's3', name: 'Coral Bloom', list: [['🌺', 'Hibiscus'], ['🪷', 'Lotus'], ['🦩', 'Flamingo'], ['🌈', 'Sea rainbow'], ['🐝', 'Busy bee'], ['🍉', 'Watermelon']] },
];
SEASON_PAGES.forEach((p, i) => p.list.forEach(([icon, name], k) => STICKERS.push({ id: `${p.season}-${k}`, icon, name, page: 4 + i, rarity: 'rare', season: p.season })));
export const STICKER = Object.fromEntries(STICKERS.map((s) => [s.id, s]));
export const PAGES = ['The games', 'Shallows', 'Open sea', 'The deep', ...SEASON_PAGES.map((p) => `${p.name} (season)`)];
export const PAGE_REWARD = [200, 300, 500, 1000, ...SEASON_PAGES.map(() => 600)];
export const DUPE_SHELLS = { common: 5, rare: 15, epic: 40 };

/** Opens one pack of 3 stickers (common 75% / rare 20% / epic 5%). */
export function openPack(d, roll = Math.random, seasonId = null) {
  const got = [];
  d.stickers ||= {};
  const seasonal = STICKERS.filter((s) => s.season && s.season === seasonId);
  for (let i = 0; i < 3; i++) {
    const r = roll();
    const rarity = r < 0.05 ? 'epic' : r < 0.25 ? 'rare' : 'common';
    // a third of the slots in a season's packs are that season's limited stickers
    const pool = seasonal.length && roll() < 0.33 ? seasonal : STICKERS.filter((s) => s.rarity === rarity && !s.season);
    const s = pool[Math.floor(roll() * pool.length) % pool.length];
    const dupe = !!d.stickers[s.id];
    d.stickers[s.id] = (d.stickers[s.id] || 0) + 1;
    const spare = DUPE_SHELLS[s.rarity] || DUPE_SHELLS.common;
    if (dupe) d.shells += spare;
    got.push({ sticker: s.id, dupe, label: `${s.icon} ${s.name}${dupe ? ` (spare: +${spare} 🐚)` : ' – new!'}` });
  }
  return got;
}

/** Game stickers are given for playing; returns ids that are new. */
export function grantGameSticker(d, gameId) {
  const s = STICKERS.find((x) => x.game === gameId);
  if (!s) return null;
  d.stickers ||= {};
  if (d.stickers[s.id]) return null;
  d.stickers[s.id] = 1;
  return s;
}

/** Pages just completed (reward not yet paid). */
export function claimPages(d) {
  d.albumPaid ||= {};
  const done = [];
  PAGES.forEach((name, p) => {
    if (d.albumPaid[p]) return;
    if (STICKERS.filter((s) => s.page === p).every((s) => d.stickers?.[s.id])) {
      d.albumPaid[p] = 1;
      d.shells += PAGE_REWARD[p];
      done.push({ page: p, name, shells: PAGE_REWARD[p] });
    }
  });
  return done;
}

// ---------------------------------------------------------------- wardrobe
// Pip's outfits: bought with shells (a sink that scales), or won in seasons.
export const OUTFITS = [
  { id: 'bow', icon: '🎀', name: 'Bow', price: 250 },
  { id: 'cap', icon: '🧢', name: 'Cap', price: 400 },
  { id: 'sunhat', icon: '👒', name: 'Sun hat', price: 600 },
  { id: 'shades', icon: '🕶️', name: 'Sunglasses', price: 800 },
  { id: 'tophat', icon: '🎩', name: 'Top hat', price: 1200 },
  { id: 'grad', icon: '🎓', name: 'Scholar cap', price: 1800 },
  { id: 'crown', icon: '👑', name: 'Crown', price: 4000 },
  // season rewards (not for sale)
  { id: 'snorkel', icon: '🤿', name: 'Snorkel', season: 'First Tide' },
  { id: 'scarf', icon: '🧣', name: 'Winter scarf', season: 'Winter Lights' },
  { id: 'lantern', icon: '🏮', name: 'Deep-sea lantern', season: 'Abyss' },
  { id: 'flower', icon: '🌺', name: 'Coral flower', season: 'Coral Bloom' },
  { id: 'captain', icon: '⚓', name: 'Captain\'s anchor', season: 'Open Sea' },
];
export const OUTFIT = Object.fromEntries(OUTFITS.map((o) => [o.id, o]));

export function buyOutfit(d, id) {
  const o = OUTFIT[id];
  if (!o || !o.price || d.outfits?.[id] || d.shells < o.price) return false;
  d.shells -= o.price;
  d.outfits = { ...(d.outfits || {}), [id]: 1 };
  d.pipOutfit = id;
  return true;
}

// Pip's outfits for the "Open Sea" quarters (after the scripted seasons).
OUTFITS.push(
  { id: 'bubble', icon: '🫧', name: 'Bubble helmet', season: 'Open Sea' },
  { id: 'pearl', icon: '🦪', name: 'Pearl brooch', season: 'Open Sea' },
  { id: 'ribbon', icon: '🎗️', name: 'Sea ribbon', season: 'Open Sea' },
);
for (const o of OUTFITS.slice(-3)) OUTFIT[o.id] = o;

// ---------------------------------------------------------------- timed events
/** Winter Lights advent: one door a day, Dec 1–24. */
export function adventDoor(day) {
  const [y, m, dd] = day.split('-').map(Number);
  if (m !== 12 || dd > 24) return null;
  void y;
  if (dd === 21) return { n: dd, label: 'Longest Night: the 🏮 lantern sticker + a pack', sticker: 's1-0', packs: 1 };
  if (dd === 24) return { n: dd, label: '2 sticker packs + 200 🐚', packs: 2, shells: 200 };
  if (dd % 6 === 0) return { n: dd, label: 'A sticker pack', packs: 1 };
  return { n: dd, label: `${40 + dd * 5} 🐚`, shells: 40 + dd * 5 };
}
export function openAdvent(d, day, roll = Math.random) {
  const door = adventDoor(day);
  if (!door || d.advent?.[day]) return null;
  d.advent = { ...(d.advent || {}), [day]: 1 };
  const got = [];
  if (door.shells) { d.shells += door.shells; got.push(`+${door.shells} 🐚`); }
  if (door.sticker) { d.stickers = { ...(d.stickers || {}), [door.sticker]: (d.stickers?.[door.sticker] || 0) + 1 }; got.push(`${STICKER[door.sticker].icon} ${STICKER[door.sticker].name}`); }
  for (let i = 0; i < (door.packs || 0); i++) got.push(...openPack(d, roll, 's1').map((g) => g.label));
  return { door, got };
}

/** Shell shop: a sticker pack (with this season's limited stickers in it). */
export function buyPack(d, seasonId, roll = Math.random) {
  if (d.shells < PACK_PRICE) return null;
  d.shells -= PACK_PRICE;
  return openPack(d, roll, seasonId);
}
