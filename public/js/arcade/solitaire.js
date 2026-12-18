// Shell Solitaire: classic Klondike patience, draw one, unlimited passes.
// Deterministic: the seed shuffles the deck, every draw / move / undo goes in
// the log and the server replays it to check the score.
//
// Card ids: suit * 13 + rank, rank 0 = A … 12 = K; suits ♠ ♥ ♦ ♣ (1, 2 red).
// Places: 0–6 tableau piles, 7 waste, 8–11 foundations.
import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const SUITS = ['♠', '♥', '♦', '♣'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const suitOf = (c) => Math.floor(c / 13);
export const rankOf = (c) => c % 13;
export const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
export const WASTE = 7;
export const FOUND = 8;

const PTS = { wasteToTab: 5, toFound: 10, flip: 5, fromFound: -15, recycle: -50, undo: -5, hint: -20 };

/** The shuffled deck for a seed (cards are popped from the end). */
const deckFor = (s) => new Rng(s ^ 0x5011).shuffle(Array.from({ length: 52 }, (_, i) => i));

/** Every deal is winnable: try reshuffles of the seed until a plain greedy player solves one.
 *  Deterministic, so the server picks the same deal. */
export function winnableDeck(seed) {
  for (let k = 0; k < 40; k++) {
    const deck = deckFor((seed + Math.imul(k, 0x9e3779b1)) >>> 0);
    const t = new Klondike(0, deck.slice(), true);
    if (t.greedySolve()) return deck;
  }
  return deckFor(seed);
}

export class Klondike {
  constructor(seed, deckIn = null, raw = false) {
    this.seed = seed >>> 0;
    const deck = deckIn || (raw ? deckFor(this.seed) : winnableDeck(this.seed));
    this.tab = Array.from({ length: 7 }, () => []);   // [{c, up}]
    for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) this.tab[j].push({ c: deck.pop(), up: i === j });
    this.stock = deck;            // top = end
    this.waste = [];
    this.found = [[], [], [], []];
    this.points = 0;
    this.moves = 0;
    this.passes = 0;
    this.undos = 0;
    this.hints = 0;
    this.penalty = 0; // undos and hints: kept outside the snapshots so an undo can't take it back
    this.won = false;
    this.over = false;
    this.overReason = '';
    this.history = [];
    this.raw = raw;
    this.log = [['k', seedCheck(this.seed)]];
  }

  /** Plays the deal out with the hint policy (no undo); true if every card got home. */
  greedySolve() {
    let guard = 0, lastFound = -1, since = 0;
    while (!this.over && guard++ < 600) {
      if (this.autoReady()) { while (!this.over) { const m = this.autoStep(); if (!m) return false; this.applyAuto(m); } break; }
      const h = this.hint();
      if (h) this.move(h.from, h.n, h.to);
      else if (!this.draw().ok) return false;
      // a whole pass through the stock with nothing new going home: stuck
      if (this.foundCount !== lastFound) { lastFound = this.foundCount; since = 0; } else if (++since > 120) return false;
    }
    return this.won;
  }
  get score() { return Math.max(0, this.points - this.penalty); }
  get foundCount() { return this.found.reduce((n, f) => n + f.length, 0); }

  snapshot() {
    return JSON.stringify([this.tab, this.stock, this.waste, this.found, this.points, this.moves, this.passes]);
  }
  restore(s) {
    [this.tab, this.stock, this.waste, this.found, this.points, this.moves, this.passes] = JSON.parse(s);
  }

  /** Draw a card, or turn the waste back over when the stock is empty. */
  draw() {
    if (this.over) return { ok: false };
    if (!this.stock.length && !this.waste.length) return { ok: false };
    if (!this.raw) this.history.push(this.snapshot());
    this.log.push(['d']);
    if (this.stock.length) this.waste.push(this.stock.pop());
    else { this.stock = this.waste.reverse(); this.waste = []; this.passes++; if (this.passes > 1) this.points += PTS.recycle; }
    this.moves++;
    return { ok: true };
  }

  /** The cards a move would pick up (null if not movable). */
  pickup(from, n) {
    if (from >= 0 && from < 7) {
      const p = this.tab[from];
      if (n < 1 || n > p.length) return null;
      const run = p.slice(p.length - n);
      if (!run[0].up) return null;
      for (let i = 1; i < run.length; i++) {
        const a = run[i - 1].c, b = run[i].c;
        if (rankOf(a) !== rankOf(b) + 1 || isRed(a) === isRed(b)) return null;
      }
      return run.map((x) => x.c);
    }
    if (n !== 1) return null;
    if (from === WASTE) return this.waste.length ? [this.waste[this.waste.length - 1]] : null;
    if (from >= FOUND && from < FOUND + 4) { const f = this.found[from - FOUND]; return f.length ? [f[f.length - 1]] : null; }
    return null;
  }
  canDrop(cards, to) {
    const c = cards[0];
    if (to >= FOUND && to < FOUND + 4) {
      if (cards.length !== 1) return false;
      const f = this.found[to - FOUND];
      return f.length ? suitOf(f[f.length - 1]) === suitOf(c) && rankOf(f[f.length - 1]) + 1 === rankOf(c) : rankOf(c) === 0;
    }
    if (to >= 0 && to < 7) {
      const p = this.tab[to];
      if (!p.length) return rankOf(c) === 12;
      const top = p[p.length - 1];
      return top.up && rankOf(top.c) === rankOf(c) + 1 && isRed(top.c) !== isRed(c);
    }
    return false;
  }
  legal(from, n, to) {
    if (this.over || from === to) return false;
    const cards = this.pickup(from, n);
    return !!cards && this.canDrop(cards, to);
  }

  move(from, n, to) {
    if (!Number.isInteger(from) || !Number.isInteger(n) || !Number.isInteger(to) || !this.legal(from, n, to)) return { ok: false };
    if (!this.raw) this.history.push(this.snapshot());
    this.log.push(['m', from, n, to]);
    let cards;
    if (from < 7) cards = this.tab[from].splice(this.tab[from].length - n, n).map((x) => x.c);
    else if (from === WASTE) cards = [this.waste.pop()];
    else cards = [this.found[from - FOUND].pop()];
    if (to >= FOUND) this.found[to - FOUND].push(cards[0]);
    else for (const c of cards) this.tab[to].push({ c, up: true });
    // scoring
    if (to >= FOUND && from < FOUND) this.points += PTS.toFound;
    if (from === WASTE && to < 7) this.points += PTS.wasteToTab;
    if (from >= FOUND && to < 7) this.points += PTS.fromFound;
    let flipped = null;
    if (from < 7) {
      const p = this.tab[from];
      if (p.length && !p[p.length - 1].up) { p[p.length - 1].up = true; flipped = p[p.length - 1].c; this.points += PTS.flip; }
    }
    this.moves++;
    const out = { ok: true, cards, flipped };
    if (this.foundCount === 52) {
      this.won = true;
      this.over = true;
      out.bonus = 1000 + Math.max(0, 700 - this.moves * 3) + Math.max(0, 300 - this.undos * 30 - this.hints * 30);
      this.points += out.bonus;
      this.overReason = `Solved in ${this.moves} moves!`;
    }
    return out;
  }

  undo() {
    if (this.over || !this.history.length) return { ok: false };
    this.log.push(['u']);
    this.restore(this.history.pop());
    this.undos++;
    this.penalty -= PTS.undo;
    return { ok: true };
  }

  /** A hint costs points (it's in the log, so the server counts it too). */
  useHint() {
    if (this.over) return null;
    // only a real move costs points; "tap the deck" or "nothing left" is free advice
    const h = this.hint();
    if (!h) return this.stock.length || this.waste.length ? { stock: true, free: true } : null;
    this.log.push(['h']);
    this.hints++;
    this.penalty -= PTS.hint;
    return h;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `${this.foundCount} of 52 cards home`;
  }
  resign() { this.quit(); }

  // ---------------------------------------------------------- helpers for the view and bots
  /** Where a tap on (from, n) should send the cards, or -1. Foundations first. */
  bestTarget(from, n) {
    const cards = this.pickup(from, n);
    if (!cards) return -1;
    if (n === 1 && from < FOUND) for (let f = 0; f < 4; f++) if (this.canDrop(cards, FOUND + f)) return FOUND + f;
    const order = [0, 1, 2, 3, 4, 5, 6].filter((t) => t !== from);
    // prefer a pile that isn't empty (keep spaces for kings that need them)
    for (const t of order) if (this.tab[t].length && this.canDrop(cards, t)) return t;
    if (!(from < 7 && this.tab[from].length === n)) for (const t of order) if (!this.tab[t].length && this.canDrop(cards, t)) return t;
    if (from >= FOUND) return -1;
    return -1;
  }
  /** A move worth making (for hints and the bot), or null. */
  hint() {
    for (let t = 0; t < 7; t++) { const p = this.tab[t]; if (p.length && this.pickup(t, 1)) for (let f = 0; f < 4; f++) if (this.canDrop([p[p.length - 1].c], FOUND + f)) return { from: t, n: 1, to: FOUND + f }; }
    if (this.waste.length) for (let f = 0; f < 4; f++) if (this.canDrop([this.waste[this.waste.length - 1]], FOUND + f)) return { from: WASTE, n: 1, to: FOUND + f };
    // a move that turns over a hidden card or empties a pile for a king
    for (let t = 0; t < 7; t++) {
      const p = this.tab[t];
      const firstUp = p.findIndex((x) => x.up);
      if (firstUp < 0) continue;
      const n = p.length - firstUp;
      if (firstUp === 0 && rankOf(p[0].c) === 12) continue; // king already at the bottom
      for (let to = 0; to < 7; to++) if (to !== t && this.legal(t, n, to) && (firstUp > 0 || this.tab[to].length)) return { from: t, n, to };
    }
    if (this.waste.length) for (let to = 0; to < 7; to++) if (this.legal(WASTE, 1, to)) return { from: WASTE, n: 1, to };
    return null;
  }
  /** Every tableau card face up: nothing hidden is left to decide. */
  autoReady() {
    return !this.over && this.tab.every((p) => p.every((x) => x.up));
  }
  /** True when "Finish it" will surely get every card home (checked on a copy). */
  canAutoFinish() {
    if (!this.autoReady()) return false;
    const key = this.snapshot();
    if (this.autoKey === key) return this.autoOk;
    const t = new Klondike(0, [], true);
    [t.tab, t.stock, t.waste, t.found] = JSON.parse(JSON.stringify([this.tab, this.stock, this.waste, this.found]));
    let guard = 0;
    while (!t.over && guard++ < 400) { const m = t.autoStep(); if (!m) break; t.applyAuto(m); }
    this.autoKey = key;
    this.autoOk = t.foundCount === 52;
    return this.autoOk;
  }
  /** Next step of auto-finish: a card home, else a waste card onto the table, else a draw. */
  autoStep() {
    for (let t = 0; t < 7; t++) { const p = this.tab[t]; if (!p.length) continue; for (let f = 0; f < 4; f++) if (this.legal(t, 1, FOUND + f)) return { from: t, n: 1, to: FOUND + f }; }
    if (this.waste.length) {
      for (let f = 0; f < 4; f++) if (this.legal(WASTE, 1, FOUND + f)) return { from: WASTE, n: 1, to: FOUND + f };
      for (let t = 0; t < 7; t++) if (this.legal(WASTE, 1, t)) return { from: WASTE, n: 1, to: t };
    }
    if (this.stock.length || this.waste.length) {
      // don't draw forever: give up after two full passes with nothing placed
      if ((this.autoDraws = (this.autoDraws || 0) + 1) > 2 * (this.stock.length + this.waste.length + 2)) return null;
      return { draw: true };
    }
    return null;
  }
  applyAuto(m) {
    if (m.draw) return this.draw();
    this.autoDraws = 0;
    return this.move(m.from, m.n, m.to);
  }
  /** No useful move and the deck can't help either: the deal is lost (Undo may still save it). */
  isStuck() {
    if (this.over || this.hint()) return false;
    const pile = [...this.waste, ...this.stock];
    for (const c of pile) {
      for (let f = 0; f < 4; f++) if (this.canDrop([c], FOUND + f)) return false;
      for (let t = 0; t < 7; t++) if (this.canDrop([c], t)) return false;
    }
    // a tableau card that could go home (hint covers it) or a run move that frees nothing doesn't count
    return true;
  }
}

/** Server check: a real deal takes real time (auto-finish moves may be quick, the rest can't all be). */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0;
  for (let i = 0; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 12 * 3600e3) return 'bad timing';
    prev = t;
  }
  const acts = log.length - 1;
  if (acts > 20 && prev - (ts[1] ?? 0) < acts * 250) return 'too fast';
  return null;
}

function replay(seed, log) {
  const sim = new Klondike(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    const res = a[0] === 'd' ? sim.draw() : a[0] === 'm' ? sim.move(a[1], a[2], a[3]) : a[0] === 'u' ? sim.undo() : a[0] === 'h' ? { ok: !!sim.useHint() } : a[0] === 'q' ? (sim.quit(), { ok: true }) : null;
    if (!res) return { ok: false, reason: 'unknown action', sim };
    if (!res.ok) return { ok: false, reason: 'illegal move', sim };
  }
  return { ok: true, sim };
}

export default {
  id: 'solitaire',
  title: 'Shell Solitaire',
  icon: '🂡',
  tagline: 'Classic patience · one calm deal',
  color: ['#26a69a', '#004d40'],
  maxLog: 4000,
  shellsPer: 40,
  milestone: 580,
  firstTry: true,
  checkTiming,
  create: (seed) => new Klondike(seed),
  replay,
};
