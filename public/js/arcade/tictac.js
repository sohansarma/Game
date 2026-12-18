// Tic-Tac-Shell – noughts and crosses with shells (you) and starfish (bots).
// Pure & deterministic (no DOM).
//
// Ranked "Shell Ladder": 8 tables against bots that look further ahead as you
// climb. Tables alternate between two modes:
//   classic – the usual 3×3, three in a row wins
//   fading  – each side keeps only its 3 newest pieces: placing a 4th washes
//             your oldest away, so there are no draws, just sharp tactics
// A win climbs (and builds a streak); a draw climbs for fewer points; a loss
// costs one of your 2 pearls and you replay the table; lose with none left and
// the run ends. Clear all 8 for a bonus.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
export const ME = 1, BOT = 2;
const FADE_KEEP = 3;
const FADE_MAX_MOVES = 40; // a fading game this long is called a draw

export function winnerOf(b) {
  for (const l of LINES) if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return { who: b[l[0]], line: l };
  return null;
}

/** One game on a 3×3 board. `fading` keeps only each side's newest 3 pieces. */
export class TicTacGame {
  constructor(fading = false, first = ME) {
    this.fading = fading;
    this.b = Array(9).fill(0);
    this.q = { [ME]: [], [BOT]: [] }; // placement order, oldest first
    this.turn = first;
    this.moves = 0;
    this.count = { [ME]: 0, [BOT]: 0 };
    this.over = false;
    this.win = null; // { who, line } or null (draw)
  }
  legal() {
    return this.over ? [] : this.b.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  }
  /** The piece that would wash away if `who` places now (fading only). */
  fadingNext(who) {
    return this.fading && this.q[who].length >= FADE_KEEP ? this.q[who][0] : -1;
  }
  play(cell) {
    if (this.over || !Number.isInteger(cell) || cell < 0 || cell > 8 || this.b[cell]) return null;
    const who = this.turn;
    let removed = -1;
    if (this.fading && this.q[who].length >= FADE_KEEP) {
      removed = this.q[who].shift();
      this.b[removed] = 0;
    }
    this.b[cell] = who;
    this.q[who].push(cell);
    this.moves++;
    this.count[who]++;
    const w = winnerOf(this.b);
    if (w) { this.over = true; this.win = w; }
    else if (!this.fading && this.b.every(Boolean)) this.over = true;
    else if (this.fading && this.moves >= FADE_MAX_MOVES) this.over = true;
    this.turn = who === ME ? BOT : ME;
    return { who, cell, removed };
  }
  clone() {
    const g = new TicTacGame(this.fading, this.turn);
    g.b = this.b.slice(); g.q = { [ME]: this.q[ME].slice(), [BOT]: this.q[BOT].slice() };
    g.moves = this.moves; g.count = { ...this.count }; g.over = this.over; g.win = this.win;
    return g;
  }
}

// ---------------------------------------------------------------- the bot
// Negamax with alpha-beta. Classic is searched to the end; fading games are
// searched a few plies deep with a simple "open lines" evaluation.
function evaluate(g, who) {
  let s = 0;
  const other = who === ME ? BOT : ME;
  for (const l of LINES) {
    const v = l.map((i) => g.b[i]);
    const mine = v.filter((x) => x === who).length, theirs = v.filter((x) => x === other).length;
    if (!theirs) s += [0, 1, 4, 0][mine];
    if (!mine) s -= [0, 1, 4, 0][theirs];
  }
  if (g.b[4] === who) s += 1; else if (g.b[4] === other) s -= 1;
  return s;
}

function negamax(g, depth, alpha, beta, ply) {
  if (g.over) return g.win ? -(1000 - ply) : 0; // the side to move just lost (or a draw)
  if (depth === 0) return evaluate(g, g.turn);
  let best = -Infinity;
  for (const m of orderMoves(g)) {
    const c = g.clone();
    c.play(m);
    const v = -negamax(c, depth - 1, -beta, -alpha, ply + 1);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
const ORDER = [4, 0, 2, 6, 8, 1, 3, 5, 7];
const orderMoves = (g) => ORDER.filter((i) => !g.b[i]);

/** Every legal move scored from the mover's point of view, looking `depth` plies ahead. */
export function scoreMoves(g, depth = g.fading ? 6 : 9) {
  return orderMoves(g).map((m) => {
    const c = g.clone();
    c.play(m);
    return { m, v: -negamax(c, depth - 1, -Infinity, Infinity, 1) };
  });
}

/**
 * The bot's move. It sees `depth` plies ahead – a shallow bot blocks a threat but walks into a fork,
 * a deep one doesn't – and with probability `slip` plays its second choice instead.
 */
export function botMove(g, skill, rng, depth) {
  const scored = scoreMoves(g, depth);
  const top = Math.max(...scored.map((s) => s.v));
  const best = scored.filter((s) => s.v === top);
  if (rng.next() < skill) return best[rng.int(best.length)].m;
  // a slip: never a random throwaway at the start – just a weaker move
  const rest = scored.filter((s) => s.v < top).sort((a, b) => b.v - a.v);
  return (rest.length ? rest[Math.min(rest.length - 1, rng.int(2))] : best[rng.int(best.length)]).m;
}

// ---------------------------------------------------------------- ranked ladder
// Eight tables, classic and fading in turn. Each bot looks further ahead than the last: the early
// ones fall for forks (set one up!), the last ones never lose a classic game. A win climbs and
// builds a streak; a draw also climbs but scores less and breaks the streak; a loss costs a pearl
// and you replay the table (the other side opens). Lose with no pearls left and the run ends.
export const LADDER = 8;
const BOTS = [
  { name: 'Sleepy Starfish', depth: [1, 2], slip: 0.3 },
  { name: 'Curious Crab', depth: [2, 2], slip: 0.2 },
  { name: 'Clever Cuttlefish', depth: [2, 3], slip: 0.12 },
  { name: 'Sly Octopus', depth: [3, 4], slip: 0.08 },
  { name: 'Moody Moray', depth: [4, 5], slip: 0.05 },
  { name: 'Wise Turtle', depth: [5, 6], slip: 0.03 },
  { name: 'Grandmaster Ray', depth: [9, 7], slip: 0 },
  { name: 'The Leviathan', depth: [9, 8], slip: 0 },
];
const PEARLS = 2;

const mix = (a, b, c) => { let h = (a ^ Math.imul(b + 1, 0x9e3779b1) ^ Math.imul(c + 7, 0x85ebca6b)) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; return h >>> 0; };

class TicTacLadder {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.log = [['k', seedCheck(this.seed)]];
    this.points = 0;
    this.table = 0;
    this.pearls = PEARLS;
    this.wins = 0;
    this.streak = 0;
    this.tries = 0;
    this.over = false;
    this.overReason = '';
    this.mySide = ME;
    this.events = [];
    this.last = null;
    this.newTable();
  }
  get score() { return this.points; }
  get bot() { return BOTS[Math.min(BOTS.length - 1, this.table - 1)]; }
  get skill() { return 1 - this.bot.slip; }
  get depth() { return this.bot.depth[this.g.fading ? 1 : 0]; }
  get botName() { return this.bot.name; }
  get opponent() { return `Table ${this.table} · ${this.botName}`; }
  get mode() { return this.g.fading ? 'fading' : 'classic'; }

  newTable() {
    this.table++;
    this.tries = 0;
    this.start(this.table % 2 === 0, ME);
  }
  /** A game at this table: fresh bot dice for every try, so your moves can't steer later tables. */
  start(fading, first) {
    this.rng = new Rng(mix(this.seed, this.table, this.tries));
    this.g = new TicTacGame(fading, first);
    this.runBot();
  }
  runBot() {
    while (!this.g.over && this.g.turn === BOT) this.events.push(this.g.play(botMove(this.g, this.skill, this.rng, this.depth)));
  }
  myTurn() { return !this.over && !this.g.over && this.g.turn === ME; }

  place(cell) {
    if (!this.myTurn() || !Number.isInteger(cell) || cell < 0 || cell > 8 || this.g.b[cell]) return { ok: false };
    this.events = [];
    this.log.push(['p', cell]);
    this.events.push(this.g.play(cell));
    this.runBot();
    const out = { ok: true, events: this.events.slice() };
    if (this.g.over) {
      out.end = this.endTable();
      out.next = this.events.slice(out.events.length); // bot's opening move at the next game
    }
    return out;
  }

  endTable() {
    const g = this.g;
    const myMoves = g.count[ME];
    let end;
    if (g.win && g.win.who === ME) {
      this.streak++;
      const quick = g.fading ? Math.max(0, 12 - myMoves) * 8 : Math.max(0, 5 - myMoves) * 15;
      const gained = 60 * this.table + quick + 25 * (this.streak - 1);
      this.points += gained;
      this.wins++;
      end = { winner: ME, gained, streak: this.streak, reason: this.streak > 1 ? `${this.streak} wins in a row!` : g.fading ? 'Won the fading table' : 'Three in a row', line: g.win.line, table: this.table };
    } else if (g.win) {
      this.streak = 0;
      this.pearls--;
      end = { winner: BOT, gained: 0, pearls: this.pearls, reason: `${this.botName} got three in a row`, line: g.win.line, table: this.table };
    } else {
      this.streak = 0;
      const gained = 15 * this.table;
      this.points += gained;
      end = { winner: null, gained, reason: 'A draw – you hold on', table: this.table };
    }
    this.last = end;
    if (end.winner === BOT && this.pearls < 0) { this.over = true; this.overReason = `${this.botName} won at table ${this.table}`; }
    else if (end.winner === BOT) this.replayTable();
    else if (this.table >= LADDER) {
      const bonus = 300 + 100 * this.pearls;
      this.points += bonus; end.gained += bonus; end.cleared = true;
      this.over = true; this.overReason = `You beat all ${LADDER} tables! 🏆`;
    } else this.newTable();
    return end;
  }
  /** After a loss you replay the same table (same mode, the other side opens). */
  replayTable() {
    const fading = this.g.fading;
    const first = this.g.turn === ME ? BOT : ME;
    this.tries++;
    this.start(fading, first);
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Left the ladder at table ${this.table}`;
  }
  resign() { this.quit(); }
}

/** A real person takes a moment per move: no instant scripted runs on the board. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, moves = 0;
  for (let i = 1; i < log.length; i++) {
    if (!Number.isInteger(ts[i]) || ts[i] < prev) return 'bad timing';
    if (log[i][0] === 'p') { if (ts[i] - prev < 250) return 'too fast'; moves++; }
    prev = ts[i];
  }
  if (moves > 3 && ts[ts.length - 1] < moves * 600) return 'too fast';
  return null;
}

function replay(seed, log) {
  const sim = new TicTacLadder(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    if (a[0] === 'p') { if (!sim.place(a[1]).ok) return { ok: false, reason: 'illegal move', sim }; }
    else if (a[0] === 'q') sim.quit();
    else return { ok: false, reason: 'unknown action', sim };
  }
  return { ok: true, sim };
}

/** Pass & play on one phone (not ranked). Player 1 = shells, player 2 = starfish. */
export class TicTacParty {
  constructor({ fading = false } = {}) {
    this.party = true;
    this.fading = fading;
    this.tally = { [ME]: 0, [BOT]: 0, draws: 0 };
    this.round = 0;
    this.target = 3; // first to 3 wins the match
    this.over = false;
    this.score = 0;
    this.log = [];
    this.newRound();
  }
  newRound() {
    if (this.matchOver) { this.tally = { [ME]: 0, [BOT]: 0, draws: 0 }; this.matchOver = null; this.round = 0; }
    this.round++;
    this.g = new TicTacGame(this.fading, this.round % 2 ? ME : BOT);
  }
  place(cell) {
    if (this.g.over || !Number.isInteger(cell) || this.g.b[cell]) return { ok: false };
    const ev = this.g.play(cell);
    const out = { ok: true, events: [ev] };
    if (this.g.over) {
      if (this.g.win) this.tally[this.g.win.who]++; else this.tally.draws++;
      out.end = { winner: this.g.win?.who || null, line: this.g.win?.line, reason: this.g.win ? `${this.g.win.who === ME ? 'Shells' : 'Starfish'} win!` : 'A draw' };
      const champ = this.tally[ME] >= this.target ? ME : this.tally[BOT] >= this.target ? BOT : null;
      if (champ) { out.end.match = champ; out.end.reason = `${champ === ME ? '🐚 Shells' : '⭐ Starfish'} win the match ${this.tally[champ]}–${this.tally[champ === ME ? BOT : ME]}!`; this.matchOver = champ; }
    }
    return out;
  }
  quit() { this.over = true; }
}

export default {
  id: 'tictac',
  title: 'Tic-Tac-Shell',
  icon: '⭕',
  tagline: 'Three in a row · 8 bots · classic & fading',
  color: ['#4dd0e1', '#1a237e'],
  maxLog: 400,
  shellsPer: 25,
  milestone: 650,
  firstTry: true,
  create: (seed) => new TicTacLadder(seed),
  replay,
  checkTiming,
};
export { TicTacLadder };
