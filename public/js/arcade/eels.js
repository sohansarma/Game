// Eels & Ladders: a race to square 100 on a sea board. Kelp ladders carry you
// up, sneaky eels slide you down. You race three sea bots over a cup of five
// boards (each board laid out from the seed). Every turn is a choice: your
// roll is two dice: you pick which one to move by, and a bubble 🫧 rerolls both.
// Pure, deterministic simulation: every tap goes into `log` and replays.
import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const RACES = 5;
export const SIZE = 100;
const BOT_NAMES = [
  ['Pip the Puffer', 'Coral Crab', 'Mo the Moray'],
  ['Sunny Seahorse', 'Inky Squid', 'Barnacle Bob'],
  ['Turbo Turtle', 'Lumi Jelly', 'Captain Clam'],
  ['Swift Sailfish', 'Duchess Dolphin', 'Old Grouper'],
  ['Ray Royale', 'Nautilus Nell', 'Kraken Kid'],
];
export const COLOURS = ['#ff5fa2', '#ffb020', '#3ddc84', '#4aa8ff'];
export const ICONS = ['🐚', '🦀', '🐢', '🐬'];

/** Grid cell of square n (rows snake left-right, then right-left). */
export function cellOf(n) {
  const r = Math.floor((n - 1) / 10), k = (n - 1) % 10;
  return { r, c: r % 2 === 0 ? k : 9 - k };
}
const crosses = (a, b, c, d) => {
  // do segments ab and cd (in grid cells) properly cross?
  const o = (p, q, r) => Math.sign((q.c - p.c) * (r.r - p.r) - (q.r - p.r) * (r.c - p.c));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};

/** A fresh, readable board: 8 ladders and 8 eels, each 1–3 rows tall and at most
 *  3 columns sideways, none crossing another, never sharing a square. */
export function makeBoard(rng) {
  const used = new Set([1, SIZE]);
  const segs = [];
  const ok = (a, b) => {
    const A = cellOf(a), B = cellOf(b), dr = Math.abs(A.r - B.r);
    if (used.has(a) || used.has(b) || dr < 1 || dr > 3 || Math.abs(A.c - B.c) > 3) return false;
    return !segs.some(([c, d]) => crosses(A, B, cellOf(c), cellOf(d)));
  };
  const place = (lo, hi, up, out) => {
    for (let k = 0; k < 300; k++) {
      const a = lo + rng.int(hi - lo + 1);
      const b = up ? a + 8 + rng.int(28) : a - 8 - rng.int(28);
      if (b < 2 || b > 99 || !ok(a, b)) continue;
      used.add(a); used.add(b); segs.push([a, b]); out[a] = b;
      return;
    }
  };
  const ladders = {}, eels = {};
  for (let i = 0; i < 8; i++) place(2, 80, true, ladders);
  for (let i = 0; i < 8; i++) place(16, 99, false, eels);
  return { ladders, eels };
}

/** Where a die takes you: exact 100 to finish, otherwise you bounce back. */
export function stepTo(pos, die) {
  const t = pos + die;
  return t > SIZE ? { land: SIZE - (t - SIZE), bounce: true } : { land: t, bounce: false };
}

const mix = (a, b, c) => {
  let h = (a ^ Math.imul(b + 1, 0x9e3779b1) ^ Math.imul(c + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
};

/**
 * One race on one board for up to 4 racers. Every turn the racer rolls TWO dice
 * and moves by the one they pick; a bubble 🫧 rerolls both. Each racer has their
 * own dice stream (and a separate one for rerolls), so no choice changes anyone's
 * future rolls.
 */
export class Race {
  constructor(board, seats, names, seed, raceNo, bubbles) {
    this.board = board;
    this.seats = seats;
    this.names = names;
    this.dice = seats.map((_, p) => new Rng(mix(seed, raceNo, p)));
    this.rerolls = seats.map((_, p) => new Rng(mix(seed, raceNo, 10 + p)));
    this.pos = seats.map(() => 0);
    this.bubbles = bubbles.slice();
    this.turn = 0;
    this.sixes = 0;
    this.finished = [];
    this.pending = null; // { dice: [a, b] } waiting for a pick
    this.moves = 0;
    this.over = false;
  }
  pair(p, reroll = false) { const g = reroll ? this.rerolls[p] : this.dice[p]; return [g.int(6) + 1, g.int(6) + 1]; }
  /** Where die would finally put racer p (after any ladder or eel). */
  outcome(p, die) {
    const { land } = stepTo(this.pos[p], die);
    return { land, to: this.board.ladders[land] || this.board.eels[land] || land, via: this.board.ladders[land] ? 'ladder' : this.board.eels[land] ? 'eel' : null };
  }

  /** Move racer p by die; returns an event for the view. */
  move(p, die, rerolled = false) {
    const from = this.pos[p];
    const { land, bounce } = stepTo(from, die);
    let to = land, via = null;
    if (this.board.ladders[land]) { to = this.board.ladders[land]; via = 'ladder'; }
    else if (this.board.eels[land]) { to = this.board.eels[land]; via = 'eel'; }
    this.pos[p] = to;
    this.moves++;
    const ev = { p, die, from, land, to, via, bounce, rerolled };
    if (to === SIZE) { this.finished.push(p); ev.finish = this.finished.length; }
    // picking a six rolls again (three in a row and the turn passes)
    if (die === 6 && to !== SIZE && this.sixes < 2) { this.sixes++; ev.again = true; }
    else this.nextTurn();
    const left = this.seats.filter((_, i) => !this.finished.includes(i)).length;
    if (left <= 1 || this.moves > 900) this.over = true;
    return ev;
  }
  nextTurn() {
    this.sixes = 0;
    for (let k = 1; k <= this.seats.length; k++) {
      const n = (this.turn + k) % this.seats.length;
      if (!this.finished.includes(n)) { this.turn = n; return; }
    }
  }
  /** A bot's pick: the better die with probability `skill`, otherwise either. */
  botTurn(p, skill, rng) {
    let dice = this.pair(p), rerolled = false;
    const score = (d) => { const o = this.outcome(p, d); return o.to === SIZE ? 1000 : o.to - (o.via === 'eel' ? 6 : 0); };
    if (this.bubbles[p] > 0 && dice.every((d) => this.outcome(p, d).via === 'eel')) { this.bubbles[p]--; dice = this.pair(p, true); rerolled = true; }
    const best = score(dice[0]) >= score(dice[1]) ? 0 : 1;
    const i = rng.next() < skill ? best : rng.int(2);
    return this.move(p, dice[i], rerolled);
  }
}

// ---------------------------------------------------------------- ranked cup
// place points + a win bonus that grows each board, +10 per ladder climbed, +50 per bubble kept
const PLACE_POINTS = [0, 300, 140, 60, 15];
const BOT_SKILL = [0.35, 0.5, 0.65, 0.8, 0.92];

class EelsCup {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.botRng = new Rng(mix(this.seed, 77, 77));
    this.log = [['k', seedCheck(this.seed)]];
    this.points = 0;
    this.raceNo = 0;
    this.bubbles = 3;
    this.wins = 0;
    this.ladders = 0;
    this.over = false;
    this.overReason = '';
    this.events = [];
    this.mySide = 0;
    this.needNext = false;
    this.newRace();
  }
  get score() { return this.points; }
  get names() { return ['You', ...BOT_NAMES[(this.raceNo - 1) % BOT_NAMES.length]]; }
  get opponent() { return `Board ${this.raceNo}`; }
  get skill() { return BOT_SKILL[Math.min(RACES, this.raceNo) - 1]; }

  newRace() {
    this.raceNo++;
    this.needNext = false;
    const board = makeBoard(new Rng(mix(this.seed, this.raceNo, 99)));
    this.race = new Race(board, ['me', 'bot', 'bot', 'bot'], this.names, this.seed, this.raceNo, [this.bubbles, 1, 1, 1]);
    this.race.turn = 0; // you always start a board
  }
  /** The view calls this once the end-of-board card has shown (the next roll does it anyway). */
  startNext() { if (this.needNext && !this.over) this.newRace(); }

  runBots() {
    const r = this.race;
    let guard = 0;
    while (!r.over && r.turn !== 0 && guard++ < 2000) this.note(r.botTurn(r.turn, this.skill, this.botRng));
  }
  note(ev) {
    this.events.push(ev);
    if (ev.p === 0 && ev.via === 'ladder') this.ladders++;
  }
  myTurn() { return !this.over && (this.needNext || (!this.race.over && this.race.turn === 0 && !this.race.pending)); }
  canPick() { return !this.over && !this.needNext && !!this.race.pending; }

  /** Roll your two dice; then pick one (or spend a bubble to reroll both). */
  roll() {
    if (!this.myTurn()) return { ok: false };
    this.startNext();
    this.log.push(['r']);
    const r = this.race;
    r.pending = { dice: r.pair(0), rerolled: false };
    return { ok: true, events: [], pick: r.pending.dice.slice() };
  }
  bubble() {
    if (!this.canPick() || this.race.bubbles[0] <= 0 || this.race.pending.rerolled) return { ok: false };
    this.log.push(['b']);
    const r = this.race;
    r.bubbles[0]--;
    r.pending = { dice: r.pair(0, true), rerolled: true };
    return { ok: true, events: [], pick: r.pending.dice.slice() };
  }
  pick(i) {
    if (!this.canPick() || (i !== 0 && i !== 1)) return { ok: false };
    this.events = [];
    this.log.push(['c', i]);
    const r = this.race, { dice, rerolled } = r.pending;
    r.pending = null;
    this.note(r.move(0, dice[i], rerolled));
    // home: the board ends now – the others are placed by how far they got
    if (r.finished.includes(0)) r.over = true;
    else this.runBots();
    const out = { ok: true, events: this.events.slice() };
    if (r.over) out.end = this.endRace();
    return out;
  }

  endRace() {
    const r = this.race;
    const order = [...r.finished, ...[0, 1, 2, 3].filter((p) => !r.finished.includes(p)).sort((a, b) => r.pos[b] - r.pos[a] || a - b)];
    const place = order.indexOf(0) + 1;
    const climbed = r.ladderCount = this.ladders - (this.laddersAtStart || 0);
    this.laddersAtStart = this.ladders;
    const gained = PLACE_POINTS[place] + (place === 1 ? 40 * this.raceNo : 0) + climbed * 10;
    this.points += gained;
    if (place === 1) this.wins++;
    this.bubbles = Math.min(5, r.bubbles[0] + (place === 1 ? 1 : 0));
    const reason = place === 1 ? `Won board ${this.raceNo}` : `${['', '1st', '2nd', '3rd', '4th'][place]} on board ${this.raceNo}`;
    const end = { place, gained, climbed, reason, order, race: this.raceNo };
    if (this.raceNo >= RACES) {
      const bonus = this.bubbles * 50;
      this.points += bonus;
      end.bonus = bonus;
      this.over = true;
      this.overReason = `Cup finished · ${this.wins} board win${this.wins === 1 ? '' : 's'}`;
    } else this.needNext = true;
    return end;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Left the cup on board ${this.raceNo}`;
  }
  resign() { this.quit(); }
}

/** Server check: a person needs time to roll and to pick. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, first = null, acts = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 12 * 3600e3) return 'bad timing';
    if (log[i][0] !== 'q') {
      if (first === null) first = t;
      else if (t - prev < 100) return 'too fast';
      acts++;
    }
    prev = t;
  }
  if (acts > 10 && prev - first < (acts - 1) * 350) return 'too fast';
  return null;
}

function replay(seed, log) {
  const sim = new EelsCup(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    const res = a[0] === 'r' ? sim.roll() : a[0] === 'c' ? sim.pick(a[1]) : a[0] === 'b' ? sim.bubble() : a[0] === 'q' ? (sim.quit(), { ok: true }) : null;
    if (!res) return { ok: false, reason: 'unknown action', sim };
    if (!res.ok) return { ok: false, reason: 'illegal move', sim };
  }
  return { ok: true, sim };
}

/** Pass & play on one phone, 2–4 players, not ranked. The first one home wins. */
export class EelsParty {
  constructor({ players = 2 } = {}) {
    this.party = true;
    this.players = Math.max(2, Math.min(4, players));
    this.seed = (Math.random() * 2 ** 32) >>> 0;
    this.raceNo = 0;
    this.wins = Array(this.players).fill(0);
    this.over = false;
    this.score = 0;
    this.log = [];
    this.events = [];
    this.newRace();
  }
  get names() { return Array.from({ length: this.players }, (_, i) => `Player ${i + 1}`); }
  newRace() {
    this.raceNo++;
    this.race = new Race(makeBoard(new Rng(mix(this.seed, this.raceNo, 99))), Array(this.players).fill('human'), this.names, this.seed, this.raceNo, Array(this.players).fill(2));
    this.race.turn = (this.raceNo - 1) % this.players;
  }
  startNext() {}
  myTurn() { return !this.race.over && !this.race.pending; }
  canPick() { return !!this.race.pending; }
  roll() {
    if (!this.myTurn()) return { ok: false };
    const r = this.race;
    r.pending = { dice: r.pair(r.turn), rerolled: false };
    return { ok: true, events: [], pick: r.pending.dice.slice() };
  }
  bubble() {
    const r = this.race;
    if (!this.canPick() || r.bubbles[r.turn] <= 0 || r.pending.rerolled) return { ok: false };
    r.bubbles[r.turn]--;
    r.pending = { dice: r.pair(r.turn, true), rerolled: true };
    return { ok: true, events: [], pick: r.pending.dice.slice() };
  }
  pick(i) {
    if (!this.canPick()) return { ok: false };
    const r = this.race, { dice, rerolled } = r.pending;
    r.pending = null;
    const ev = r.move(r.turn, dice[i], rerolled);
    if (r.finished.length) r.over = true; // first home wins the race
    const out = { ok: true, events: [ev] };
    if (r.over) {
      const winner = r.finished[0];
      this.wins[winner]++;
      out.end = { winner, reason: `${this.names[winner]} wins!`, order: [...r.finished, ...r.seats.map((_, i) => i).filter((i) => !r.finished.includes(i)).sort((a, b) => r.pos[b] - r.pos[a])] };
    }
    return out;
  }
  quit() { this.over = true; }
}

export default {
  id: 'eels',
  title: 'Eels & Ladders',
  icon: '🪜',
  tagline: 'Race to 100 · climb kelp, dodge eels',
  color: ['#26c6da', '#283593'],
  maxLog: 1500,
  firstTry: true,
  checkTiming,
  shellsPer: 30,
  milestone: 1200,
  create: (seed) => new EelsCup(seed),
  replay,
};
export { EelsCup };
