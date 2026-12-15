// Tic-Tac-Shell – noughts and crosses with shells (you) and starfish (bots).
// Pure & deterministic (no DOM).
//
// Ranked "Shell Ladder": each table is one game against a bot that gets
// sharper as you climb. Tables alternate between two modes:
//   classic – the usual 3×3, three in a row wins
//   fading  – each side keeps only its 3 newest pieces: placing a 4th washes
//             your oldest away, so there are no draws, just sharp tactics
// A win climbs a table; a draw costs one of your 2 pearls (a third draw ends
// the run); a loss ends the run.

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

/** Every legal move scored from the mover's point of view. */
export function scoreMoves(g) {
  const depth = g.fading ? 6 : 9;
  return orderMoves(g).map((m) => {
    const c = g.clone();
    c.play(m);
    return { m, v: -negamax(c, depth - 1, -Infinity, Infinity, 1) };
  });
}

/** The bot's move: the best one with probability `skill`, otherwise a decent-looking slip. */
export function botMove(g, skill, rng) {
  const scored = scoreMoves(g);
  const top = Math.max(...scored.map((s) => s.v));
  const best = scored.filter((s) => s.v === top);
  if (rng.next() < skill) return best[rng.int(best.length)].m;
  // a slip: never a random throwaway at the start – just a weaker move
  const rest = scored.filter((s) => s.v < top).sort((a, b) => b.v - a.v);
  return (rest.length ? rest[Math.min(rest.length - 1, rng.int(2))] : best[rng.int(best.length)]).m;
}

// ---------------------------------------------------------------- ranked ladder
const BOT_NAMES = ['Sleepy Starfish', 'Curious Crab', 'Clever Cuttlefish', 'Sly Octopus', 'Wise Turtle', 'Grandmaster Ray'];

class TicTacLadder {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x7ac7ac);
    this.log = [['k', seedCheck(this.seed)]];
    this.points = 0;
    this.table = 0;
    this.pearls = 2;
    this.wins = 0;
    this.over = false;
    this.overReason = '';
    this.mySide = ME;
    this.events = [];
    this.last = null;
    this.newTable();
  }
  get score() { return this.points; }
  get skill() { return Math.min(0.96, 0.5 + this.table * 0.08); }
  get botName() { return BOT_NAMES[Math.min(BOT_NAMES.length - 1, Math.floor((this.table - 1) / 2))]; }
  get opponent() { return `Table ${this.table} · ${this.botName}`; }
  get mode() { return this.g.fading ? 'fading' : 'classic'; }

  newTable() {
    this.table++;
    const fading = this.table % 2 === 0;
    // you open the first table; after that the bot and you take turns opening
    const first = this.table === 1 || this.table % 2 === 1 ? ME : BOT;
    this.g = new TicTacGame(fading, first);
    this.runBot();
  }
  runBot() {
    while (!this.g.over && this.g.turn === BOT) this.events.push(this.g.play(botMove(this.g, this.skill, this.rng)));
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
      out.next = this.events.slice(out.events.length); // bot's opening move at the next table
    }
    return out;
  }

  endTable() {
    const g = this.g;
    const myMoves = g.count[ME];
    let end;
    if (g.win && g.win.who === ME) {
      const gained = 50 * this.table + Math.max(0, 6 - myMoves) * 10 + (g.fading ? 25 : 0);
      this.points += gained;
      this.wins++;
      end = { winner: ME, gained, reason: g.fading ? 'Won the fading table' : 'Three in a row', line: g.win.line, table: this.table };
    } else if (g.win) {
      end = { winner: BOT, gained: 0, reason: `${this.botName} got three in a row`, line: g.win.line, table: this.table };
    } else {
      const gained = 10 * this.table;
      this.points += gained;
      this.pearls--;
      end = { winner: null, gained, reason: 'A draw', pearls: this.pearls, table: this.table };
    }
    this.last = end;
    if (end.winner === BOT) { this.over = true; this.overReason = `${this.botName} won at table ${this.table}`; }
    else if (end.winner === null && this.pearls < 0) { this.over = true; this.overReason = `Out of pearls at table ${this.table}`; }
    else if (end.winner === ME) this.newTable();
    else this.replayTable();
    return end;
  }
  /** After a draw you replay the same table (same mode, the other side opens). */
  replayTable() {
    const fading = this.g.fading;
    const first = this.g.turn === ME ? BOT : ME;
    this.g = new TicTacGame(fading, first);
    this.runBot();
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Left the ladder at table ${this.table}`;
  }
  resign() { this.quit(); }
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
    this.over = false;
    this.score = 0;
    this.log = [];
    this.newRound();
  }
  newRound() {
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
    }
    return out;
  }
  quit() { this.over = true; }
}

export default {
  id: 'tictac',
  title: 'Tic-Tac-Shell',
  icon: '⭕',
  tagline: 'Three in a row – classic or fading shells',
  color: ['#4dd0e1', '#1a237e'],
  maxLog: 2000,
  shellsPer: 25,
  milestone: 1500,
  create: (seed) => new TicTacLadder(seed),
  replay,
};
export { TicTacLadder };
