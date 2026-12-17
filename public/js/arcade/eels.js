// Eels & Ladders: a race to square 100 on a sea board. Kelp ladders carry you
// up, sneaky eels slide you down. You race three sea bots over a cup of five
// boards (each board laid out from the seed). The one real choice: when your
// roll would land on an eel's mouth you may spend a bubble 🫧 to roll again.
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

/** A fresh board: 8 ladders and 8 eels that never share a square. */
export function makeBoard(rng) {
  const used = new Set([1, SIZE]);
  const row = (n) => Math.floor((n - 1) / 10);
  const take = (lo, hi) => {
    if (hi < lo) return 0;
    for (let k = 0; k < 200; k++) {
      const n = lo + rng.int(hi - lo + 1);
      if (!used.has(n)) { used.add(n); return n; }
    }
    return 0;
  };
  const ladders = {}, eels = {};
  for (let i = 0; i < 8; i++) {
    const a = take(2, 80);
    const b = take(Math.min(99, Math.max(a + 9, (row(a) + 1) * 10 + 1)), Math.min(99, a + 14 + rng.int(28)));
    if (a && b && row(b) > row(a)) ladders[a] = b; else { used.delete(a); used.delete(b); }
  }
  for (let i = 0; i < 8; i++) {
    const head = take(14, 99);
    const tail = take(Math.max(2, head - 14 - rng.int(30)), Math.max(2, Math.min(head - 9, row(head) * 10)));
    if (head && tail && row(tail) < row(head)) eels[head] = tail; else { used.delete(head); used.delete(tail); }
  }
  return { ladders, eels };
}

/** Where a die takes you: exact 100 to finish, otherwise you bounce back. */
export function stepTo(pos, die) {
  const t = pos + die;
  return t > SIZE ? { land: SIZE - (t - SIZE), bounce: true } : { land: t, bounce: false };
}

/** One race on one board for up to 4 racers. Seats: 'me' | 'bot' | 'human'. */
export class Race {
  constructor(board, seats, names, rng, bubbles) {
    this.board = board;
    this.seats = seats;
    this.names = names;
    this.rng = rng;
    this.pos = seats.map(() => 0);
    this.bubbles = bubbles.slice();
    this.turn = 0;
    this.sixes = 0;
    this.finished = [];
    this.pending = null; // { die } waiting for keep / reroll
    this.moves = 0;
    this.over = false;
  }
  roll() { return this.rng.int(6) + 1; }
  /** True if this die would drop the racer into an eel's mouth. */
  eelAhead(p, die) { return !!this.board.eels[stepTo(this.pos[p], die).land]; }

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
    // a six rolls again (three in a row and the turn passes)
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
}

// ---------------------------------------------------------------- ranked cup
const PLACE_POINTS = [0, 300, 140, 60, 15];

class EelsCup {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0xee15);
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
    this.newRace();
  }
  get score() { return this.points; }
  get names() { return ['You', ...BOT_NAMES[(this.raceNo - 1) % BOT_NAMES.length]]; }
  get opponent() { return `Board ${this.raceNo}`; }

  newRace() {
    this.raceNo++;
    const board = makeBoard(this.rng);
    this.race = new Race(board, ['me', 'bot', 'bot', 'bot'], this.names, this.rng, [this.bubbles, 1, 1, 2]);
    // after the first board the last-placed racer starts
    this.race.turn = 0;
    this.runBots();
  }
  /** Bots take their turns until it's yours (or the race ends). */
  runBots() {
    const r = this.race;
    let guard = 0;
    while (!r.over && r.turn !== 0 && guard++ < 2000) {
      const p = r.turn;
      let die = r.roll();
      let rerolled = false;
      if (r.bubbles[p] > 0 && r.eelAhead(p, die)) { r.bubbles[p]--; die = r.roll(); rerolled = true; }
      this.note(r.move(p, die, rerolled));
    }
  }
  note(ev) {
    this.events.push(ev);
    if (ev.p === 0 && ev.via === 'ladder') this.ladders++;
  }
  myTurn() { return !this.over && !this.race.over && this.race.turn === 0 && !this.race.pending; }
  canDecide() { return !this.over && !!this.race.pending; }

  /** Roll for you. If it would hit an eel and you have a bubble, you choose. */
  roll() {
    if (!this.myTurn()) return { ok: false };
    this.events = [];
    this.log.push(['r']);
    const r = this.race;
    const die = r.roll();
    if (r.bubbles[0] > 0 && r.eelAhead(0, die)) {
      r.pending = { die };
      return { ok: true, events: [], decide: die };
    }
    return this.finishTurn(die, false);
  }
  /** Take the eel anyway. */
  keep() {
    if (!this.canDecide()) return { ok: false };
    this.events = [];
    this.log.push(['m']);
    const die = this.race.pending.die;
    this.race.pending = null;
    return this.finishTurn(die, false);
  }
  /** Spend a bubble to roll again (the new roll stands). */
  reroll() {
    if (!this.canDecide()) return { ok: false };
    this.events = [];
    this.log.push(['b']);
    const r = this.race;
    r.pending = null;
    r.bubbles[0]--;
    return this.finishTurn(r.roll(), true);
  }
  finishTurn(die, rerolled) {
    const r = this.race;
    this.note(r.move(0, die, rerolled));
    // once you're home the others race on for the places, quickly
    if (r.finished.includes(0)) { while (!r.over) { const p = r.turn; this.note(r.move(p, r.roll())); } }
    else this.runBots();
    const out = { ok: true, events: this.events.slice() };
    if (r.over) {
      out.end = this.endRace();
      out.next = this.events.slice(out.events.length);
    }
    return out;
  }

  endRace() {
    const r = this.race;
    // racers who never got home are placed by how far they got
    const order = [...r.finished, ...[0, 1, 2, 3].filter((p) => !r.finished.includes(p)).sort((a, b) => r.pos[b] - r.pos[a] || a - b)];
    const place = order.indexOf(0) + 1;
    const gained = PLACE_POINTS[place] + (place === 1 ? 40 * this.raceNo : 0);
    this.points += gained;
    if (place === 1) this.wins++;
    this.bubbles = Math.min(5, r.bubbles[0] + (place === 1 ? 1 : 0));
    const reason = place === 1 ? `Won board ${this.raceNo}` : `${['', '1st', '2nd', '3rd', '4th'][place]} on board ${this.raceNo}`;
    const end = { place, gained, reason, order, race: this.raceNo };
    if (this.raceNo >= RACES) {
      const bonus = this.bubbles * 25;
      this.points += bonus;
      end.bonus = bonus;
      this.over = true;
      this.overReason = `Cup finished · ${this.wins} board win${this.wins === 1 ? '' : 's'}`;
    } else this.newRace();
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

function replay(seed, log) {
  const sim = new EelsCup(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    const res = a[0] === 'r' ? sim.roll() : a[0] === 'm' ? sim.keep() : a[0] === 'b' ? sim.reroll() : a[0] === 'q' ? (sim.quit(), { ok: true }) : null;
    if (!res) return { ok: false, reason: 'unknown action', sim };
    if (!res.ok) return { ok: false, reason: 'illegal move', sim };
  }
  return { ok: true, sim };
}

/** Pass & play on one phone, 2–4 players, not ranked. */
export class EelsParty {
  constructor({ players = 2 } = {}) {
    this.party = true;
    this.players = Math.max(2, Math.min(4, players));
    this.rng = new Rng((Math.random() * 2 ** 32) >>> 0);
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
    this.race = new Race(makeBoard(this.rng), Array(this.players).fill('human'), this.names, this.rng, Array(this.players).fill(2));
    this.race.turn = (this.raceNo - 1) % this.players;
  }
  myTurn() { return !this.race.over && !this.race.pending; }
  canDecide() { return !!this.race.pending; }
  roll() {
    if (!this.myTurn()) return { ok: false };
    const r = this.race, p = r.turn, die = r.roll();
    if (r.bubbles[p] > 0 && r.eelAhead(p, die)) { r.pending = { die }; return { ok: true, events: [], decide: die }; }
    return this.finishTurn(r.move(p, die));
  }
  keep() { if (!this.canDecide()) return { ok: false }; const r = this.race, die = r.pending.die; r.pending = null; return this.finishTurn(r.move(r.turn, die)); }
  reroll() { if (!this.canDecide()) return { ok: false }; const r = this.race; r.pending = null; r.bubbles[r.turn]--; return this.finishTurn(r.move(r.turn, r.roll(), true)); }
  finishTurn(ev) {
    const r = this.race;
    const out = { ok: true, events: [ev] };
    if (r.over) {
      const winner = r.finished[0];
      this.wins[winner]++;
      out.end = { winner, reason: `${this.names[winner]} wins!`, order: [...r.finished, ...r.seats.map((_, i) => i).filter((i) => !r.finished.includes(i))] };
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
  shellsPer: 30,
  milestone: 1200,
  create: (seed) => new EelsCup(seed),
  replay,
};
export { EelsCup };
