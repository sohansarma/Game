// Teen Patti ("three cards") – the Indian poker everyone plays at Diwali.
// Pure, deterministic rules engine + bots (no DOM).
//
// Table: you and three sea-creature bots, three cards each, a boot (ante) in
// the pot. Everyone plays BLIND (cards unseen) or SEEN:
//  – a blind player's chaal (bet) is the current stake; a seen player pays double
//  – RAISE doubles the stake; PACK folds; SEE peeks at your cards (any time)
//  – SIDE SHOW (three or more left): a seen player asks the seen player before
//    them to compare privately; if they agree, the weaker hand packs
//  – with two players left either can ask for a SHOW: both reveal, the better
//    hand takes the pot (a tie goes against the one who asked). A seen player
//    can't ask a blind one for a show.
//  – POT LIMIT: when the pot reaches 32 boots every hand still in is shown
//  – win without ever peeking and the table adds a BLIND-WIN BONUS (25% of the
//    pot, at most 10 boots)
// Hand ranking (high → low): Trail (three of a kind) · Pure sequence (straight
// flush) · Sequence · Colour (flush) · Pair · High card.   A-K-Q is the top
// sequence, A-2-3 the second best.
//
// A run is 15 hands on a rising boot (10 → 20 → 40) from 2000 chips; your
// final chips are your score. Every hand is shuffled from its own seed (your
// choices never change later deals) and the bots draw from a separate stream.
// The run log is just your decisions, so the server replays the table exactly.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const HANDS = 15;
export const START = 2000;
export const bootFor = (hand) => (hand < 5 ? 10 : hand < 10 ? 20 : 40);
export const MAX_ACTS = 60;
export const POT_LIMIT = 32; // boots

export const SUITS = ['♠', '♥', '♦', '♣'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const rankOf = (c) => c % 13;
export const suitOf = (c) => Math.floor(c / 13);
const val = (c) => (c % 13 === 0 ? 14 : (c % 13) + 1);

export const TYPE = { HIGH: 1, PAIR: 2, COLOUR: 3, SEQ: 4, PURE: 5, TRAIL: 6 };
export const TYPE_NAME = ['', 'High card', 'Pair', 'Colour', 'Sequence', 'Pure sequence', 'Trail'];

// tight = how early they pack · aggr = raises & shows · bluff = noise in how they
// read their hand · blindy = how long they stay blind · side = likes side shows
export const PLAYERS = [
  { name: 'You', icon: '🧑', hue: 205 },
  { name: 'Ollie', icon: '🐙', hue: 285, tight: 0.34, aggr: 0.12, bluff: 0.06, blindy: 0.85, side: 0.55,
    talk: { raise: ['Careful now…', 'I like these odds'], win: ['Patience pays 🐙', 'Eight arms, one pot'], pack: ['Not my hand'], show: ['Let\'s see them'] } },
  { name: 'Captain Crab', icon: '🦀', hue: 10, tight: 0.16, aggr: 0.75, bluff: 0.3, blindy: 0.35, side: 0.2,
    talk: { raise: ['Pay up, landlubber!', 'Double it! 🦀', 'Scared yet?'], win: ['Snip snip! Mine!', 'Too easy'], pack: ['Bah! Next one'], show: ['Show me, then!'] } },
  { name: 'Shelly', icon: '🐢', hue: 140, tight: 0.28, aggr: 0.3, bluff: 0.42, blindy: 0.2, side: 0.35,
    talk: { raise: ['Slow and steady…', 'Hmm, raise 🐢'], win: ['Told you so', 'Slow wins again'], pack: ['I\'ll wait'], show: ['Shall we?'] } },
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

let TABLE = null;
/** Chance (0–1) that a hand beats one random hand: its exact rank among all 22,100 deals. */
export function strength(cards) {
  if (!TABLE) {
    const all = [];
    for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) all.push(evalHand([a, b, c]).score);
    TABLE = Float64Array.from(all).sort();
  }
  const sc = evalHand(cards).score;
  let lo = 0, hi = TABLE.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (TABLE[m] < sc) lo = m + 1; else hi = m; }
  let eq = lo;
  while (eq < TABLE.length && TABLE[eq] === sc) eq++;
  return (lo + (eq - lo) / 2) / TABLE.length;
}

class TeenPatti {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x7ee9); // the bots' decisions
    this.log = [['k', seedCheck(this.seed)]];
    this.chips = [START, START, START, START];
    this.handNo = 0;       // hands completed
    this.over = false;
    this.overReason = '';
    this.peak = START;
    this.wins = 0;
    this.blindWins = 0;
    this.sideWins = 0;
    this.bigPot = 0;       // biggest pot you won
    this.best = null;      // best hand you won with
    this.history = [];     // [{ won, net, type }]
    this.events = [];      // for the view – reset every hand
    this.evN = 0;
    this.deal();
  }
  get score() { return Math.max(0, this.chips[0]); }
  get boot() { return bootFor(Math.min(this.handNo, HANDS - 1)); }
  get maxStake() { return this.boot * 8; }
  get potLimit() { return this.boot * POT_LIMIT; }

  /** Every event carries an absolute number and a snapshot, so the view can replay the table with animation. */
  push(e) {
    e.n = this.evN++;
    e.chips = this.chips.slice();
    e.pot = this.h ? this.h.pot : 0;
    e.put = this.h ? this.h.put.slice() : [0, 0, 0, 0];
    this.events.push(e);
  }

  deal() {
    const boot = this.boot;
    for (let i = 1; i < 4; i++) if (this.chips[i] < boot * 12) this.chips[i] = START; // a broke bot rebuys
    if (this.chips[0] < boot) { this.finish('Out of chips'); return; }
    // each hand has its own shuffle, so nothing you do changes later deals
    const deck = new Rng((this.seed ^ Math.imul(this.handNo + 1, 0x9e3779b1)) >>> 0).shuffle([...Array(52).keys()]);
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
      phase: 'bet', // 'bet' | 'side' (waiting for your side-show answer) | 'result'
      side: null,
      result: null,
    };
    for (let i = 0; i < 4; i++) this.chips[i] -= boot;
    this.push({ t: 'deal', boot, dealer });
    this.settleTurn();
    this.runBots();
  }

  active() { return [0, 1, 2, 3].filter((i) => !this.h.folded[i]); }
  costOf(i, raise = false) {
    const stake = raise ? this.h.stake * 2 : this.h.stake;
    return stake * (this.h.seen[i] ? 2 : 1);
  }
  canRaise(i) { return this.h.stake * 2 <= this.maxStake && this.chips[i] >= this.costOf(i, true); }
  /** Two left, and a seen player may not call a blind one to a show. */
  canShow(i = 0) {
    const act = this.active();
    if (act.length !== 2) return false;
    const other = act[0] === i ? act[1] : act[0];
    return !this.h.seen[i] || this.h.seen[other];
  }
  /** The active player sitting before i (the one who just bet). */
  prevOf(i) {
    let t = i;
    for (let k = 0; k < 4; k++) { t = (t + 3) % 4; if (!this.h.folded[t] && t !== i) return t; }
    return -1;
  }
  canSide(i = 0) {
    const h = this.h;
    if (h.phase !== 'bet' || h.turn !== i || this.active().length < 3 || !h.seen[i]) return false;
    const p = this.prevOf(i);
    return p >= 0 && h.seen[p] && this.chips[i] >= this.costOf(i);
  }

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
    if (kind === 'pack') {
      h.acts++; h.turns[i]++;
      h.folded[i] = true;
      this.push({ t: 'pack', p: i });
      if (this.active().length === 1) return this.end(this.active()[0], 'pack'), true;
    } else if (kind === 'chaal' || kind === 'raise') {
      const raise = kind === 'raise';
      if (raise && !this.canRaise(i)) return false;
      h.acts++; h.turns[i]++;
      if (raise) h.stake *= 2;
      const amt = this.costOf(i, false); // stake already doubled for a raise
      const paid = this.pay(i, amt);
      this.push({ t: raise ? 'raise' : 'chaal', p: i, amt: paid, stake: h.stake, blind: !h.seen[i] });
    } else if (kind === 'show') {
      if (!this.canShow(i)) return false;
      h.acts++; h.turns[i]++;
      const paid = this.pay(i, this.costOf(i));
      this.push({ t: 'showask', p: i, amt: paid });
      return this.showdown(i), true;
    } else if (kind === 'side') {
      if (!this.canSide(i)) return false;
      h.acts++; h.turns[i]++;
      const to = this.prevOf(i);
      const paid = this.pay(i, this.costOf(i));
      h.side = { from: i, to };
      this.push({ t: 'sideask', p: i, to, amt: paid });
      if (to === 0) { h.phase = 'side'; return true; } // your answer comes from the log
      return this.resolveSide(this.botAccepts(to, i)), true;
    } else return false;
    if (h.phase === 'bet') {
      this.next();
      this.settleTurn();
    }
    return true;
  }

  /** The asked player agrees (compare, the weaker hand packs) or refuses (play on). */
  resolveSide(accept) {
    const h = this.h, { from, to } = h.side;
    h.side = null;
    h.phase = 'bet';
    if (!accept) this.push({ t: 'sidenay', p: to, from });
    else {
      const a = evalHand(h.cards[from]), b = evalHand(h.cards[to]);
      const loser = a.score > b.score ? to : from; // a tie goes against the asker
      h.folded[loser] = true;
      if (loser !== 0 && (from === 0 || to === 0)) this.sideWins++;
      this.push({
        t: 'side', from, to, loser,
        hands: [from, to].map((p) => { const e = evalHand(h.cards[p]); return { p, cards: h.cards[p].slice(), type: e.type, name: e.name }; }),
      });
    }
    h.turn = from;
    this.next();
    this.settleTurn();
  }

  /** Skips all-in players and forces a showdown when nobody can keep betting. */
  settleTurn() {
    const h = this.h;
    if (h.phase !== 'bet') return;
    if (h.pot >= this.potLimit) { this.push({ t: 'limit' }); this.showdown(-1); return; }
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
    const order = ev.slice().sort((a, b) => b.score - a.score || (a.i === asker ? 1 : b.i === asker ? -1 : a.i - b.i));
    const win = order[0], beat = order[1];
    // hands are listed in reveal order: the asker last, so the suspense lasts
    const reveal = ev.slice().sort((a, b) => (a.i === asker) - (b.i === asker) || ((a.i - h.dealer + 3) % 4) - ((b.i - h.dealer + 3) % 4));
    this.push({
      t: 'show', asker, winner: win.i, why: beat ? why(win, beat) : '',
      hands: reveal.map((e) => ({ p: e.i, cards: h.cards[e.i].slice(), type: e.type, name: e.name })),
    });
    this.end(win.i, 'show');
  }

  end(winner, how) {
    const h = this.h;
    const blind = !h.seen[winner];
    const bonus = blind ? Math.min(Math.floor(h.pot * 0.25), this.boot * 10) : 0;
    const prize = h.pot + bonus;
    this.chips[winner] += prize;
    const mine = winner === 0;
    const w = evalHand(h.cards[winner]);
    h.phase = 'result';
    // a hand won because everyone packed stays face down
    h.result = { winner, how, pot: h.pot, bonus, prize, net: mine ? prize - h.put[0] : -h.put[0], type: how === 'show' ? w.type : 0, name: how === 'show' ? w.name : '', cards: how === 'show' ? h.cards[winner].slice() : null };
    this.push({ t: 'win', ...h.result });
    this.handNo++;
    if (mine) {
      this.wins++;
      if (blind) this.blindWins++;
      this.bigPot = Math.max(this.bigPot, h.pot);
      if (!this.best || w.score > this.best.score) this.best = { name: w.name, score: w.score, type: w.type };
    }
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
  /** Runs bot turns until it's your move (or the hand ends, or a bot waits on your side-show answer). */
  runBots() {
    let guard = 0;
    while (!this.over && this.h.phase === 'bet' && this.h.turn !== 0 && guard++ < 200) this.botMove(this.h.turn);
  }

  /** How a bot rates its seen hand against everyone still in: rank ^ opponents, plus its own noise. */
  botEq(i) {
    const h = this.h, P = PLAYERS[i];
    const opp = this.active().length - 1;
    const s = strength(h.cards[i]);
    // a raise from a seen opponent means they likely hold something
    const fear = h.stake > this.boot * 2 ? 0.04 * Math.log2(h.stake / this.boot) : 0;
    return Math.max(0, Math.min(1, Math.pow(s, Math.max(1, opp)) - fear + (this.rng.next() - 0.5) * P.bluff));
  }

  botAccepts(i) {
    const eq = this.botEq(i);
    return eq > 0.45 || this.rng.next() < 0.25;
  }

  botMove(i) {
    const h = this.h, P = PLAYERS[i];
    const level = Math.min(2, Math.floor(this.handNo / 5)); // sharper bots later
    const turns = h.turns[i];
    const ratio = h.stake / this.boot;
    // blind players peek sooner the more the stake grows
    if (!h.seen[i]) {
      const pSee = Math.min(0.95, (1 - P.blindy) * 0.45 + turns * 0.16 + Math.log2(ratio) * 0.1 + h.turns.reduce((a, b) => a + b, 0) * 0.01);
      if (this.rng.next() < pSee) this.act(i, 'see');
    }
    const heads = this.active().length === 2;
    let kind = 'chaal';
    if (h.seen[i]) {
      const eq = this.botEq(i);
      const packAt = P.tight + 0.06 * Math.log2(ratio) + 0.03 * level + (h.pot > this.potLimit * 0.6 ? 0.05 : 0);
      if (eq < packAt) kind = this.rng.next() < P.bluff * 0.2 && this.canRaise(i) ? 'raise' : 'pack'; // the odd bluff
      else if (heads && this.canShow(i) && (eq > 0.62 - 0.05 * level || h.pot > this.potLimit * 0.5) && this.rng.next() < 0.35 + P.aggr * 0.5) kind = 'show';
      else if (eq > 0.8 - P.aggr * 0.15 && this.canRaise(i) && this.rng.next() < 0.2 + P.aggr * 0.6) kind = 'raise';
      else if (this.canSide(i) && eq > packAt && eq < packAt + 0.25 && this.rng.next() < P.side * 0.6) kind = 'side';
    } else {
      if (ratio >= 8 && this.rng.next() < 0.2) kind = 'pack';
      else if (this.canRaise(i) && this.rng.next() < P.aggr * 0.25) kind = 'raise';
      else if (heads && this.canShow(i) && this.rng.next() < 0.12) kind = 'show';
    }
    if (kind === 'show' && !this.canShow(i)) kind = 'chaal';
    if (kind === 'raise' && !this.canRaise(i)) kind = 'chaal';
    if (kind === 'chaal' && this.chips[i] < this.costOf(i) && this.chips[i] > 0 && heads && this.canShow(i)) kind = 'show';
    if (!this.act(i, kind)) { if (!this.act(i, 'chaal')) this.act(i, 'pack'); }
  }

  // ------------------------------------------------------------ player API (also used by replay)
  see() { return this.apply(['s']); }
  pack() { return this.apply(['p']); }
  chaal() { return this.apply(['c']); }
  raise() { return this.apply(['r']); }
  show() { return this.apply(['w']); }
  sideShow() { return this.apply(['x']); }
  answerSide(yes) { return this.apply(['y', yes ? 1 : 0]); }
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
      case 'x': ok = this.act(0, 'side'); break;
      case 'y':
        if (h.phase !== 'side' || !h.side || h.side.to !== 0 || (a[1] !== 0 && a[1] !== 1) || a.length !== 2) return false;
        this.resolveSide(a[1] === 1); ok = true; break;
      case 'n': if (h.phase !== 'result') return false; this.deal(); this.log.push(a); return true;
      default: return null;
    }
    if (!ok) return false;
    this.log.push(a);
    if (a[0] !== 's') this.runBots();
    return true;
  }

  /** One line for the end screen. */
  summary() {
    const f = (n) => Math.round(n).toLocaleString('en-US');
    const bits = [`🏆 ${this.wins} won`];
    if (this.best) bits.push(`best hand ${this.best.name}`);
    if (this.bigPot) bits.push(`biggest pot ${f(this.bigPot)}`);
    if (this.blindWins) bits.push(`🙈 ${this.blindWins} blind win${this.blindWins > 1 ? 's' : ''}`);
    if (this.sideWins) bits.push(`${this.sideWins} side show${this.sideWins > 1 ? 's' : ''} won`);
    return bits.join(' · ');
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.finish('Left the table');
  }
  resign() { this.quit(); }

  /** Your chance to hold the best hand right now, and what a decent player would do. */
  advice() {
    const h = this.h;
    if (h.phase === 'side' && h.side?.to === 0) {
      const eq = Math.pow(strength(h.cards[0]), 1);
      return eq > 0.5 ? { text: `Your hand beats ${Math.round(eq * 100)}% of hands – accept and knock them out.`, kind: 'yes' } : { text: 'Weak hand – refuse and keep them guessing.', kind: 'no' };
    }
    if (h.phase !== 'bet' || h.turn !== 0) return null;
    const opp = this.active().length - 1;
    const cost = this.costOf(0);
    const odds = Math.round((cost / (h.pot + cost)) * 100);
    if (!h.seen[0]) {
      return h.stake >= this.boot * 4
        ? { text: `The stake is ${h.stake / this.boot}× the boot – time to peek before it costs you more.`, kind: 'see' }
        : { text: 'Blind bets cost half – stay blind a round or two, a blind win pays a bonus.', kind: 'blind' };
    }
    const s = strength(h.cards[0]);
    const eq = Math.pow(s, opp);
    const pct = Math.round(eq * 100);
    const head = `≈${pct}% to beat ${opp === 1 ? 'the last player' : `all ${opp}`} · a chaal is ${odds}% of the pot.`;
    if (eq > 0.7) return { text: `${head} Strong – raise!`, kind: 'raise' };
    if (opp === 1 && eq > 0.5 && this.canShow(0)) return { text: `${head} Ahead – ask for a show.`, kind: 'show' };
    const ratio = h.stake / this.boot;
    if (eq > 0.3 + 0.06 * Math.log2(ratio) + 0.4 * odds / 100) return { text: `${head} Worth a chaal.`, kind: 'chaal' };
    if (this.canSide(0)) return { text: `${head} Try a side show, or pack.`, kind: 'side' };
    return { text: `${head} Pack unless you're bluffing.`, kind: 'pack' };
  }
}

/** "Pair beats High card", or the deciding card when both are the same kind. */
function why(w, l) {
  if (w.type !== l.type) return `${w.name} beats ${l.name}`;
  return w.score === l.score ? `Tie – the asker loses` : `Higher ${w.name.toLowerCase()} wins`;
}

/** Each hand takes a few seconds of animation, so a run can't be faster than that. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, hands = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 6 * 3600e3) return 'bad timing';
    prev = t;
    if (log[i][0] === 'n') hands++;
  }
  if (hands > 0 && prev < hands * 1500) return 'too fast';
  return null;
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
  tagline: 'Play blind or seen · bluff for the pot',
  color: ['#8e1a2b', '#2a0a12'],
  maxLog: 900,
  checkTiming,
  shellsPer: 60,
  milestone: 4000,
  create: (seed) => new TeenPatti(seed),
  replay,
};
export { TeenPatti };
