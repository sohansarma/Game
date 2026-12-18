// Shared definitions of the ranked modes. Imported by both the browser and
// the server so a board key ("2026-11-17") always produces the same game.

import { hashString, Rng } from './rng.js';
import { arcadeBoards } from './arcade/index.js';

export const BOARDS = {
  daily: { title: 'Daily Dive', game: 'match', period: 'day' },
  deep: { title: 'Deep Dive', game: 'match', period: 'week' },
  stars: { title: 'Adventure Stars', game: 'stars', period: 'all' },
  ...arcadeBoards(),
};

export function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

// ISO week, e.g. "2026-W47"
export function weekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function periodKey(board, date = new Date()) {
  const p = BOARDS[board].period;
  return p === 'day' ? dayKey(date) : p === 'week' ? weekKey(date) : 'all';
}

/** Keys a submission may target right now (current + previous, for midnight grace). */
export function acceptableKeys(board, now = new Date()) {
  const p = BOARDS[board].period;
  if (p === 'all') return ['all'];
  const prev = new Date(now.getTime() - (p === 'day' ? 2 : 2) * 3600 * 1000); // 2h grace
  return [...new Set([periodKey(board, now), periodKey(board, prev)])];
}

function sprinkle(rng, size, chance, value) {
  const out = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (rng.next() < chance) out.push([r, c, value]);
  return out;
}

export function dailyConfig(key) {
  const seed = hashString('tidepop-daily-' + key);
  const rng = new Rng(seed ^ 0x9e3779b9);
  const size = 9;
  return {
    mode: 'daily',
    board: 'daily',
    key,
    rows: size,
    cols: size,
    colors: 5,
    moves: 25,
    seed,
    holes: rng.next() < 0.5 ? [[0, 0], [0, 8], [8, 0], [8, 8]] : [],
    jelly: sprinkle(rng, size, 0.25, 1),
    crates: [],
    objectives: [],
    stars: [0, 0, 0],
  };
}

export function deepConfig(key) {
  const seed = hashString('tidepop-deep-' + key);
  return {
    mode: 'endless',
    board: 'deep',
    key,
    rows: 9,
    cols: 9,
    colors: 6,
    moves: 20,
    seed,
    holes: [],
    jelly: [],
    crates: [],
    objectives: [],
    stars: [0, 0, 0],
    bonusMoves: true,
  };
}

// Bump when engine rules change in a way that alters replays. The server
// rejects submissions from a different version (client is told to update).
export const ENGINE_VERSION = 28; // 2: Starfish special · 3: fair block trays · 4: arcade feel pass (tower zones, crab beat, sort hints) · 5: crates trap (diagonal refill) · 6: tougher endless blocks, combo cap · 7: daily scramble in face turns · 8: trapped pockets stay empty, wish star seeks goals · 10: Reef Pool lives & jaws, Slice Splash frenzy & compact log · 11: Shadow Tide strings, parry, throw · 13: Carrom 8-board ladder, queen rules, forward-only, short roll-out; Word Reef letter balance · 12: Teen Patti side show, pot limit, per-hand deals; gentler first Shadow Tide fighters; Reef Rush stacking, +4 rule, live catches · 14: Ludo per-seat dice, 8-table quick league (3 tokens, quick start, early finish) · 15: Chess 8-rung ladder, 2 lives, node-only search · 16: Solitaire winnable deals, paid hints, undo penalty fix · 17: Bluff 8-table league, bots respect the 4-card limit, personalities · 18: Eels pick-a-die, per-racer dice, readable boards · 19: Quiz clock marks, Bold, quick-maths flashes, tougher survival · 20: Quiz pause marks, Bold charges; Word Wise fair distractors, banded levels · 21: Word Wise same-kind distractors, retuned tiers · 22: Pool natural roll, ball in hand movable until the shot · 23: Pool real cloth friction (balls roll on) · 24: Tic-tac 8-bot ladder by search depth, draws climb, timing check · 25: Reef Tower speed-scaled perfect window, gentler ramp, abyss zone, zone pay, timing check, daily first try · 26: server-issued seeds for endless boards · 27: Pickleball swipe-to-swing, automatic footwork · 28: Pickleball paddle follows the finger, flick to hit, packed paddle log
