// Teen Patti ("three cards") – the Indian poker everyone plays at Diwali.
// Pure, deterministic rules engine + bots (no DOM).
//
// Table: you and three sea-creature bots, three cards each, a boot (ante) in
// the pot. Everyone plays BLIND (cards unseen) or SEEN:
//  – a blind player's chaal (bet) is the current stake; a seen player pays double
//  – RAISE doubles the stake; PACK folds; SEE peeks at your cards (any time)
//  – with two players left either can ask for a SHOW: both reveal, the better
//    hand takes the pot (a tie goes against the one who asked)
//  – win without ever peeking and the table adds a 25% BLIND-WIN BONUS
// Hand ranking (high → low): Trail (three of a kind) · Pure sequence (straight
// flush) · Sequence · Colour (flush) · Pair · High card.   A-K-Q is the top
// sequence, A-2-3 the second best.
//
// A run is 15 hands on a rising boot (10 → 20 → 40) from 1000 chips; your
// final chips are your score. The run log is just your decisions: bots are
// deterministic, so the server replays the whole table exactly.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const HANDS = 15;
export const START = 2000;
export const bootFor = (hand) => (hand < 5 ? 10 : hand < 10 ? 20 : 40);
export const MAX_ACTS = 60;

export const SUITS = ['♠', '♥', '♦', '♣'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const rankOf = (c) => c % 13;
export const suitOf = (c) => Math.floor(c / 13);
const val = (c) => (c % 13 === 0 ? 14 : (c % 13) + 1);

export const TYPE = { HIGH: 1, PAIR: 2, COLOUR: 3, SEQ: 4, PURE: 5, TRAIL: 6 };
export const TYPE_NAME = ['', 'High card', 'Pair', 'Colour', 'Sequence', 'Pure sequence', 'Trail'];

export const PLAYERS = [
  { name: 'You', icon: '🧑', hue: 205 },
  { name: 'Ollie', icon: '🐙', hue: 285, aggr: 0.25, bluff: 0.12, blindy: 0.55 }, // careful, loves to play blind
  { name: 'Captain Crab', icon: '🦀', hue: 10, aggr: 0.6, bluff: 0.25, blindy: 0.3 }, // aggressive
  { name: 'Shelly', icon: '🐢', hue: 140, aggr: 0.15, bluff: 0.3, blindy: 0.15 }, // slow, then sneaky
];

/** Score a 3-card hand: bigger is better. Returns { type, score, name }. */
export function evalHand(cards) {
  const v = cards.map(val).sort((a, b) => b - a);
  const flush = suitOf(cards[0]) === suitOf(cards[1]) && suitOf(cards[1]) === suitOf(cards[2]);
  let seqHigh = 0;
  if (v[0] - v[1] === 1 && v[1] - v[2] === 1) seqHigh = v[0];
  else if (v[0] === 14 && v[1] === 3 && v[2] === 2) seqHigh = 13.5; // A-2-3 is the 2nd best sequence
  let type, key;
  if (v[0] === v[1] && v[1] === v[2]) { type = TYPE.TRAIL; key = v[0]; }
  else if (seqHigh) { type = flush ? TYPE.PURE : TYPE.SEQ; key = seqHigh * 1000; }
  else if (flush) { type = TYPE.COLOUR; key = v[0] * 225 + v[1] * 15 + v[2]; }
  else if (v[0] === v[1] || v[1] === v[2]) {
    const p = v[1], k = v[0] === v[1] ? v[2] : v[0];
    type = TYPE.PAIR; key = p * 15 + k;
  } else { type = TYPE.HIGH; key = v[0] * 225 + v[1] * 15 + v[2]; }
  return { type, score: type * 1e6 + key, name: TYPE_NAME[type] };
}

/** Rough chance (0–1) that a hand beats a random one – drives the bots and the strength meter. */
export function strength(cards) {
  const h = evalHand(cards);
  const v = cards.map(val).sort((a, b) => b - a);
  switch (h.type) {
    case TYPE.TRAIL: return 0.995;
    case TYPE.PURE: return 0.985;
    case TYPE.SEQ: return 0.94;
    case TYPE.COLOUR: return 0.85 + 0.08 * ((v[0] - 5) / 9);
    case TYPE.PAIR: return 0.5 + 0.34 * ((v[1] - 2) / 12);
    default: return 0.04 + 0.44 * ((v[0] - 5) / 9) * (0.6 + 0.4 * ((v[1] - 2) / 12));
  }
}

class TeenPatti {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x7ee9);
    this.log = [['k', seedCheck(this.seed)]];
    this.chips = [START, START, START, START];
    this.handNo = 0;       // hands completed
    this.over = false;
    this.overReason = '';
    this.peak = START;
    this.wins = 0;
    this.blindWins = 0;
    this.best = null;      // best hand you won with
    this.history = [];     // [{ won, net, type }]
    this.events = [];      // for the view – reset every hand
    this.evN = 0;
    this.deal();
  }
  get score() { return Math.max(0, this.chips[0]); }
  get boot() { return bootFor(Math.min(this.handNo, HANDS - 1)); }
  get maxStake() { return this.boot * 6; }

  /** Every event carries an absolute number and a snapshot, so the view can replay the table with animation. */
  push(e) {
    e.n = this.evN++;
    e.chips = this.chips.slice();
    e.pot = this.h ? this.h.pot : 0;
    this.events.push(e);
  }

  deal() {
    const boot = this.boot;
    for (let i = 1; i < 4; i++) this.chips[i] = START; // the bots rebuy every hand
    if (this.chips[0] < boot) { this.finish('Out of chips'); return; }
    const deck = this.rng.shuffle([...Array(52).keys()]);
    this.events = [];
    const dealer = this.handNo % 4;
    this.h = {
      cards: [0, 1, 2, 3].map((i) => deck.slice(i * 3, i * 3 + 3)),
      seen: [false, false, false, false],
      folded: [false, false, false, false],
      put: [boot, boot, boot, boot],
      turns: [0, 0, 0, 0],
      pot: boot * 4,
      stake: boot,
      turn: (dealer + 1) % 4,
      acts: 0,
      dealer,
      phase: 'bet', // 'bet' | 'result'
      result: null,
    };
    for (let i = 0; i < 4; i++) this.chips[i] -= boot;
    this.push({ t: 'deal', boot, dealer });
    this.runBots();
  }

  active() { return [0, 1, 2, 3].filter((i) => !this.h.folded[i]); }
  costOf(i, raise = false) {
    const stake = raise ? this.h.stake * 2 : this.h.stake;
    return stake * (this.h.seen[i] ? 2 : 1);
  }
  canRaise(i) { return this.h.stake * 2 <= this.maxStake && this.chips[i] >= this.costOf(i, true); }
  canShow() { return this.active().length === 2; }

  next() {
    const h = this.h;
    let t = h.turn;
    for (let k = 0; k < 4; k++) { t = (t + 1) % 4; if (!h.folded[t]) break; }
    h.turn = t;
  }

  pay(i, amt) {
    const a = Math.min(amt, this.chips[i]);
    this.chips[i] -= a;
    this.h.put[i] += a;
    this.h.pot += a;
    return a;
  }

  /** Player i acts. Returns true if the action was legal. */
  act(i, kind) {
    const h = this.h;
    if (this.over || h.phase !== 'bet' || h.folded[i]) return false;
    if (kind === 'see') {
      if (h.seen[i]) return false;
      h.seen[i] = true;
      this.push({ t: 'see', p: i });
      return true;
    }
    if (h.turn !== i) return false;
    h.acts++;
    h.turns[i]++;
    if (kind === 'pack') {
      h.folded[i] = true;
      this.push({ t: 'pack', p: i });
      if (this.active().length === 1) return this.end(this.active()[0], 'pack'), true;
    } else if (kind === 'chaal' || kind === 'raise') {
      const raise = kind === 'raise';
      if (raise && !this.canRaise(i)) return false;
      if (raise) h.stake *= 2;
      const amt = this.costOf(i, false); // stake already doubled for a raise
      const paid = this.pay(i, amt);
      this.push({ t: raise ? 'raise' : 'chaal', p: i, amt: paid, stake: h.stake });
    } else if (kind === 'show') {
      if (!this.canShow()) return false;
      const paid = this.pay(i, this.costOf(i));
      this.push({ t: 'showask', p: i, amt: paid });
      return this.showdown(i), true;
    } else return false;
    if (h.phase === 'bet') {
      this.next();
      this.settleTurn();
    }
    return true;
  }

  /** Skips all-in players and forces a showdown when nobody can keep betting. */
  settleTurn() {
    const h = this.h;
    if (h.phase !== 'bet') return;
    if (h.acts >= MAX_ACTS) { this.showdown(h.turn); return; }
    const act = this.active();
    if (act.length === 2 && act.some((i) => this.chips[i] <= 0)) { this.showdown(h.turn); return; }
    if (act.length > 2 && act.every((i) => this.chips[i] <= 0)) { this.showdown(h.turn); return; }
    if (this.chips[h.turn] <= 0) { this.push({ t: 'chaal', p: h.turn, amt: 0, stake: h.stake }); h.acts++; this.next(); this.settleTurn(); }
  }

  showdown(asker) {
    const h = this.h;
    const act = this.active();
    const ev = act.map((i) => ({ i, ...evalHand(h.cards[i]) }));
    // best score wins; on a tie the asker loses (and otherwise the earlier seat)
    ev.sort((a, b) => b.score - a.score || (a.i === asker ? 1 : b.i === asker ? -1 : a.i - b.i));
    this.push({ t: 'show', hands: ev.map((e) => ({ p: e.i, cards: h.cards[e.i].slice(), type: e.type, name: e.name })) });
    this.end(ev[0].i, 'show');
  }

  end(winner, how) {
    const h = this.h;
    const blind = !h.seen[winner];
    const bonus = blind ? Math.floor(h.pot * 0.25) : 0;
    const prize = h.pot + bonus;
    this.chips[winner] += prize;
    const mine = winner === 0;
    const w = evalHand(h.cards[winner]);
    h.phase = 'result';
    h.result = { winner, how, pot: h.pot, bonus, prize, net: mine ? prize - h.put[0] : -h.put[0], type: w.type, name: w.name, cards: h.cards[winner].slice() };
    this.push({ t: 'win', ...h.result });
    this.handNo++;
    if (mine) { this.wins++; if (blind) this.blindWins++; if (!this.best || w.score > this.best.score) this.best = { name: w.name, score: w.score, type: w.type }; }
    this.history.push({ won: mine, net: h.result.net, type: w.type });
    this.peak = Math.max(this.peak, this.chips[0]);
    if (this.handNo >= HANDS) this.finish(`${this.wins} of ${HANDS} hands won`);
    else if (this.chips[0] < bootFor(this.handNo)) this.finish('Out of chips');
  }

  finish(reason) {
    this.over = true;
    this.overReason = reason;
  }

  // ------------------------------------------------------------ bots
  /** Runs bot turns until it's your move (or the hand ends). */
  runBots() {
    let guard = 0;
    while (!this.over && this.h.phase === 'bet' && this.h.turn !== 0 && guard++ < 200) this.botMove(this.h.turn);
  }

  botMove(i) {
    const h = this.h, P = PLAYERS[i];
    const level = Math.min(2, Math.floor(this.handNo / 5)); // sharper bots later
    const turns = h.turns[i];
    // blind players peek sooner the more the stake grows
    if (!h.seen[i]) {
      const ratio = h.stake / this.boot;
      const pSee = Math.min(0.95, (1 - P.blindy) * 0.35 + turns * 0.2 + Math.log2(ratio) * 0.12);
      if (this.rng.next() < pSee) this.act(i, 'see');
    }
    const act = this.active();
    const heads = act.length === 2;
    const ratio = h.stake / this.boot;
    let kind = 'chaal';
    if (h.seen[i]) {
      const s = strength(h.cards[i]);
      const noise = (this.rng.next() - 0.4) * P.bluff * 2;
      const eff = Math.max(0, Math.min(1, s + noise));
      const packAt = 0.18 + 0.07 * level + 0.09 * Math.log2(ratio) + 0.05 * (act.length - 2);
      if (eff < packAt && !(heads && s > 0.35)) kind = 'pack';
      else if (heads && (eff > 0.6 - 0.1 * level || h.pot > this.boot * 40) && this.rng.next() < 0.5 + P.aggr) kind = 'show';
      else if (eff > 0.78 && this.canRaise(i) && this.rng.next() < 0.25 + P.aggr) kind = 'raise';
    } else {
      if (ratio >= 8 && this.rng.next() < 0.2) kind = 'pack';
      else if (this.canRaise(i) && this.rng.next() < P.aggr * 0.3) kind = 'raise';
      else if (heads && this.rng.next() < 0.12) kind = 'show';
    }
    if (kind === 'show' && !this.canShow()) kind = 'chaal';
    if (kind === 'raise' && !this.canRaise(i)) kind = 'chaal';
    if (kind === 'chaal' && this.chips[i] < this.costOf(i) && this.chips[i] > 0 && heads) kind = 'show';
    if (!this.act(i, kind)) { if (!this.act(i, 'chaal')) this.act(i, 'pack'); }
  }

  // ------------------------------------------------------------ player API (also used by replay)
  see() { return this.apply(['s']); }
  pack() { return this.apply(['p']); }
  chaal() { return this.apply(['c']); }
  raise() { return this.apply(['r']); }
  show() { return this.apply(['w']); }
  nextHand() { return this.apply(['n']); }

  /** Applies one logged action. Returns true, false (illegal) or null (unknown). */
  apply(a) {
    if (this.over || !Array.isArray(a)) return a && this.over ? false : null;
    const h = this.h;
    let ok;
    switch (a[0]) {
      case 's': ok = this.act(0, 'see'); break;
      case 'p': ok = this.act(0, 'pack'); break;
      case 'c': ok = this.act(0, 'chaal'); break;
      case 'r': ok = this.act(0, 'raise'); break;
      case 'w': ok = this.act(0, 'show'); break;
      case 'n': if (h.phase !== 'result') return false; this.deal(); this.log.push(a); return true;
      default: return null;
    }
    if (!ok) return false;
    this.log.push(a);
    if (a[0] !== 's') this.runBots();
    return true;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.finish('Left the table');
  }
  resign() { this.quit(); }

  /** What a decent player would do – used for the hint button. */
  advice() {
    const h = this.h;
    if (h.phase !== 'bet' || h.turn !== 0) return null;
    if (!h.seen[0]) return { text: 'Playing blind is cheap – and a blind win pays a 25% bonus!', kind: 'blind' };
    const s = strength(h.cards[0]);
    if (s > 0.85) return { text: 'Monster hand – raise and make them pay!', kind: 'raise' };
    if (s > 0.55) return { text: 'Decent hand – keep chaal-ing, or ask for a show when it is two of you.', kind: 'chaal' };
    return { text: 'Weak hand – pack if the stake keeps climbing.', kind: 'pack' };
  }
}

function replay(seed, log) {
  const sim = new TeenPatti(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    if (a[0] === 'q') { sim.quit(); continue; }
    const r = sim.apply(a);
    if (r === null) return { ok: false, reason: 'unknown action', sim };
    if (!r) return { ok: false, reason: 'illegal action', sim };
  }
  return { ok: true, sim };
}

export default {
  id: 'teenpatti',
  title: 'Teen Patti',
  icon: '🎴',
  tagline: 'Blind or seen? Bluff the table & take the pot',
  color: ['#8e1a2b', '#2a0a12'],
  maxLog: 700,
  shellsPer: 60,
  milestone: 4000,
  create: (seed) => new TeenPatti(seed),
  replay,
};
export { TeenPatti };
