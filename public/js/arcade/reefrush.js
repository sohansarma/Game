// Reef Rush – an original shedding card game in the "match the colour or the
// number" family: be first to empty your hand. Rules engine + bots (no DOM).
//
//  – 4 colours (Coral, Kelp, Wave, Sun): one 0 and two each of 1–9, Skip,
//    Reverse and Draw Two per colour, plus 4 Wild and 4 Wild Draw Four.
//  – On your turn play a card that matches the top card's colour or number
//    (or any Wild). Can't, or won't? Draw one card – play it if it fits.
//  – Skip jumps the next player · Reverse flips the direction · Draw Two /
//    Wild Draw Four make the next player draw and lose their turn.
//  – STACKING: hit by a Draw Two? Play your own Draw Two to pass the whole
//    stack on (+4 stacks on +4 the same way).
//  – Wild Draw Four only when you hold no card of the current colour.
//  – Down to ONE card? Shout RUSH! when you play it – or get caught: 2 cards.
//    Spot a bot that forgot and hit CATCH to make it draw 2.
//  – Going out scores the cards left in everyone else's hands
//    (number = face value, action = 20, Wild = 50). When a bot goes out, the
//    cards left in YOUR hand come off your score
//    (at most half of what you have banked). Finishing with the lightest hand
//    of the rest earns 20, the second lightest 8. Win all 5 rounds: +150.
//
// A run is 5 rounds against three bots that get sharper each round; your
// score is the points you collect. The log is your decisions only – the
// bots and the deck are deterministic from the seed.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const ROUNDS = 5;
export const COLOURS = ['Coral', 'Kelp', 'Wave', 'Sun'];
export const COLOUR_HEX = ['#ff5c6c', '#37c978', '#3d93ff', '#ffc933'];
export const VALUES = { SKIP: 10, REVERSE: 11, DRAW2: 12, WILD: 13, WILD4: 14 };
export const PLAYERS = [
  { name: 'You', icon: '🧑', hue: 205 },
  { name: 'Ollie', icon: '🐙', hue: 285, forget: 0.16 },
  { name: 'Captain Crab', icon: '🦀', hue: 10, forget: 0.1 },
  { name: 'Shelly', icon: '🐢', hue: 140, forget: 0.22 },
];

// card id -> { c: colour 0-3 (-1 wild), v: value }
export const CARDS = [];
for (let c = 0; c < 4; c++) {
  CARDS.push({ c, v: 0 });
  for (let v = 1; v <= 12; v++) { CARDS.push({ c, v }); CARDS.push({ c, v }); }
}
for (let i = 0; i < 4; i++) CARDS.push({ c: -1, v: VALUES.WILD });
for (let i = 0; i < 4; i++) CARDS.push({ c: -1, v: VALUES.WILD4 });

export const isWild = (id) => CARDS[id].c < 0;
export const pointsOf = (id) => { const v = CARDS[id].v; return v <= 9 ? v : v >= VALUES.WILD ? 50 : 20; };
export const label = (id) => { const v = CARDS[id].v; return v <= 9 ? String(v) : ['⊘', '⇄', '+2', 'W', '+4'][v - 10]; };

class ReefRush {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x7e55);
    this.log = [['k', seedCheck(this.seed)]];
    this.round = 0;        // rounds completed
    this.points = 0;       // your running score
    this.roundWins = 0;
    this.over = false;
    this.overReason = '';
    this.rushes = 0;
    this.catches = 0;
    this.lost = 0;         // points lost to bots going out
    this.history = [];
    this.events = [];
    this.evN = 0;
    this.deal();
  }
  get score() { return this.points; }
  get level() { return Math.min(2, Math.floor(this.round / 2)); }

  push(e) {
    e.seq = this.evN++;
    e.counts = this.hands.map((h) => h.length);
    e.top = this.top();
    e.colour = this.colour;
    e.dir = this.dir;
    e.cur = this.cur;
    e.drawLeft = this.pile.length;
    e.hand = this.hands[0].slice();
    e.exposed = this.exposed;
    e.pending = this.pending;
    this.events.push(e);
  }
  top() { return this.discard[this.discard.length - 1]; }

  deal() {
    this.events = [];
    const deck = this.rng.shuffle([...Array(CARDS.length).keys()]);
    this.hands = [[], [], [], []];
    for (let k = 0; k < 7; k++) for (let p = 0; p < 4; p++) this.hands[p].push(deck.pop());
    this.pile = deck;
    // the first card is always a plain number card
    let first = this.pile.pop();
    while (CARDS[first].v > 9) { this.pile.unshift(first); first = this.pile.pop(); }
    this.discard = [first];
    this.colour = CARDS[first].c;
    this.dir = 1;
    this.cur = this.round % 4;
    this.phase = 'turn';   // 'turn' | 'drawn' | 'result'
    this.drawn = null;     // card id just drawn by you (may be played)
    this.exposed = -1;     // a bot at one card that never called RUSH
    this.pending = 0;      // a Draw Two / Draw Four stack waiting on the current player
    this.stuck = 0;        // turns passed with nothing left to draw
    this.voids = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; // colours each player couldn't follow
    this.result = null;
    this.push({ t: 'deal', first });
    this.runBots();
  }

  // ------------------------------------------------------------ rules
  playable(id, p = this.cur) {
    const c = CARDS[id], t = CARDS[this.top()];
    if (this.pending) return c.v === t.v && (c.v === VALUES.DRAW2 || c.v === VALUES.WILD4); // only stack on a stack
    if (c.v === VALUES.WILD4) return !this.hands[p].some((o) => CARDS[o].c === this.colour); // no card of the colour
    return c.c < 0 || c.c === this.colour || c.v === t.v;
  }
  hasPlayable(p) { return this.hands[p].some((id) => this.playable(id)); }
  nextOf(p, steps = 1) { return (((p + this.dir * steps) % 4) + 4) % 4; }

  drawCards(p, n) {
    const got = [];
    for (let i = 0; i < n; i++) {
      if (!this.pile.length) {
        const keep = this.discard.pop();
        this.pile = this.rng.shuffle(this.discard);
        this.discard = [keep];
        if (!this.pile.length) break;
      }
      const c = this.pile.pop();
      this.hands[p].push(c);
      got.push(c);
    }
    return got;
  }

  /** Player p plays `id` (wild colour = `colour`), calling RUSH if `rush`. Returns true if legal. */
  playCard(p, id, colour = 0, rush = false) {
    if (this.over || this.phase === 'result' || this.cur !== p) return false;
    const idx = this.hands[p].indexOf(id);
    if (idx < 0 || !this.playable(id, p)) return false;
    if (card0(id) < 0 && !(colour >= 0 && colour < 4)) return false;
    if (this.phase === 'drawn' && id !== this.drawn) return false;
    const card = CARDS[id];
    this.hands[p].splice(idx, 1);
    this.discard.push(id);
    this.colour = card.c < 0 ? colour : card.c;
    this.stuck = 0;
    this.drawn = null;
    this.phase = 'turn';
    if (p === 0 || p === this.exposed) this.exposed = -1; // you can catch a forgetful bot until it (or you) moves on
    this.push({ t: 'play', p, card: id, rush: this.hands[p].length === 1 && rush });
    // stacking: a draw card adds to the pile-up and passes it on
    const stackable = card.v === VALUES.DRAW2 || card.v === VALUES.WILD4;
    if (stackable) this.pending += card.v === VALUES.DRAW2 ? 2 : 4;
    // going out ends the round straight away
    if (this.hands[p].length === 0) { this.endRound(p); return true; }
    if (this.hands[p].length === 1) {
      if (rush) this.push({ t: 'rush', p }), p === 0 && this.rushes++;
      else if (p === 0) {
        // forgot to shout: a bot may catch you
        if (this.rng.next() < 0.55 + 0.1 * this.level) { const got = this.drawCards(0, 2); this.push({ t: 'caught', p: 0, by: 1 + this.rng.int(3), got, cnt: got.length }); }
      } else if (this.rng.next() < PLAYERS[p].forget) this.exposed = p; // can be caught by you
      else this.push({ t: 'rush', p });
    }
    let nxt = this.nextOf(p);
    if (card.v === VALUES.REVERSE) { this.dir = -this.dir; nxt = this.nextOf(p); this.push({ t: 'reverse', dir: this.dir }); }
    else if (card.v === VALUES.SKIP) { this.push({ t: 'skip', p: nxt }); nxt = this.nextOf(nxt); }
    else if (stackable) this.push({ t: 'stack', p: nxt, cnt: this.pending });
    this.cur = nxt;
    if (card.c < 0) this.push({ t: 'colour', colour: this.colour });
    return true;
  }

  /** Draw one card because you can't (or won't) play. A playable draw may be played or kept. */
  drawTurn(p) {
    if (this.over || this.phase !== 'turn' || this.cur !== p) return false;
    if (p === 0 || p === this.exposed) this.exposed = -1;
    if (this.pending) { // take the whole stack and lose the turn
      const got = this.drawCards(p, this.pending);
      this.pending = 0;
      this.push({ t: 'penalty', p, cnt: got.length, got: p === 0 ? got : null });
      this.cur = this.nextOf(p);
      return true;
    }
    if (!this.hasPlayable(p)) this.voids[p][this.colour] = 1;
    const got = this.drawCards(p, 1);
    if (!got.length) {
      this.cur = this.nextOf(p);
      this.push({ t: 'draw', p, cnt: 0 });
      // nothing left to draw and nobody can play: lowest hand wins the round
      if (++this.stuck >= 4) { const sizes = this.hands.map((h) => h.reduce((a, id) => a + pointsOf(id), 0)); this.endRound(sizes.indexOf(Math.min(...sizes))); }
      return true;
    }
    const id = got[0];
    if (!this.playable(id, p)) {
      this.push({ t: 'draw', p, cnt: 1, got: p === 0 ? got : null, played: false });
      this.cur = this.nextOf(p);
    } else {
      this.phase = 'drawn';
      this.drawn = id;
      this.push({ t: 'draw', p, cnt: 1, got: p === 0 ? got : null, played: false, canPlay: true });
    }
    return true;
  }
  passDrawn(p) {
    if (this.phase !== 'drawn' || this.cur !== p) return false;
    this.phase = 'turn';
    this.drawn = null;
    this.cur = this.nextOf(p);
    return true;
  }

  catchBot() {
    if (this.over || this.phase === 'result' || this.exposed < 0) return false;
    const p = this.exposed;
    this.exposed = -1;
    const got = this.drawCards(p, 2);
    this.catches++;
    this.push({ t: 'caught', p, by: 0, got: null, cnt: got.length });
    return true;
  }

  endRound(winner) {
    const pts = [0, 1, 2, 3].reduce((s, p) => s + (p === winner ? 0 : this.hands[p].reduce((a, id) => a + pointsOf(id), 0)), 0);
    const mine = winner === 0;
    // a bot going out costs you what's left in your hand – but never more than half of what you've banked
    const loss = mine ? 0 : Math.min(Math.floor(this.points / 2), this.hands[0].reduce((a, id) => a + pointsOf(id), 0));
    // runner-up points: the lightest hand among the others earns 20, the next 8
    const each = this.hands.map((h) => h.reduce((x, id) => x + pointsOf(id), 0));
    const rank = mine ? 0 : [1, 2, 3, 0].filter((q) => q !== winner && q !== 0 && (each[q] < each[0] || (each[q] === each[0] && q < 0))).length;
    const place = mine ? 0 : [20, 8, 0][rank];
    const gained = mine ? pts : place - loss;
    this.points += gained;
    this.lost += loss;
    if (mine) this.roundWins++;
    this.round++;
    this.phase = 'result';
    this.pending = 0;
    const sweep = this.round >= ROUNDS && this.roundWins === ROUNDS ? 150 : 0;
    this.points += sweep;
    this.result = { winner, pts, gained, loss, place, sweep, left: this.hands.map((h) => h.slice()) };
    this.history.push({ winner, gained });
    this.push({ t: 'win', winner, pts, gained, loss, place, sweep, left: this.result.left, each });
    if (this.round >= ROUNDS) { this.over = true; this.overReason = sweep ? 'Clean sweep – all 5 rounds!' : `${this.roundWins} of ${ROUNDS} rounds won`; }
  }

  // ------------------------------------------------------------ bots
  runBots() {
    let guard = 0;
    while (!this.over && this.phase !== 'result' && this.cur !== 0 && guard++ < 400) this.botTurn(this.cur);
  }

  botTurn(p) {
    if (this.phase === 'drawn') { // a bot plays the card it just drew when it fits
      const id = this.drawn;
      this.playCard(p, id, this.botColour(p, id), this.rng.next() >= PLAYERS[p].forget) || this.passDrawn(p);
      return;
    }
    const hand = this.hands[p];
    const lvl = this.level;
    const next = this.nextOf(p);
    const nextSmall = this.hands[next].length <= 2 || (lvl >= 1 && next === 0 && this.hands[0].length <= 3);
    const ok = hand.filter((id) => this.playable(id, p));
    if (this.pending) { // stack back if we can – later bots always do
      if (ok.length && this.rng.next() < 0.6 + 0.2 * lvl) this.playCard(p, ok[0], this.botColour(p, ok[0]), this.rng.next() >= PLAYERS[p].forget);
      else this.drawTurn(p);
      return;
    }
    if (!ok.length) { this.drawTurn(p); return; }
    // score each playable card
    const colourCount = [0, 0, 0, 0];
    for (const id of hand) if (CARDS[id].c >= 0) colourCount[CARDS[id].c]++;
    let best = ok[0], bestS = -1e9;
    for (const id of ok) {
      const c = CARDS[id];
      let s = this.rng.next() * 0.5;
      if (c.c < 0) s += hand.length <= 3 ? 4 : -3 + lvl; // keep wilds for later unless nearly out
      else {
        s += pointsOf(id) * 0.05 + colourCount[c.c] * 0.3;
        if (c.v >= VALUES.SKIP && c.v <= VALUES.DRAW2) s += (nextSmall ? 3 : 0.8) + lvl * 0.6; // attack when the next player is close
        if (c.c === this.colour && c.v !== CARDS[this.top()].v) s += 0.2;
        if (lvl >= 1 && this.voids[next][c.c]) s += 1.2; // they couldn't follow this colour before
      }
      if (hand.length === 2 && c.c >= 0) s += 1; // leave a flexible last card
      if (s > bestS) { bestS = s; best = id; }
    }
    this.playCard(p, best, this.botColour(p, best), this.rng.next() >= PLAYERS[p].forget);
  }

  /** The colour a bot names for a wild: what it holds most of, or (sharper bots) what the next player lacks. */
  botColour(p, played) {
    const count = [0, 0, 0, 0];
    for (const id of this.hands[p]) if (id !== played && CARDS[id].c >= 0) count[CARDS[id].c] += 1;
    if (this.level >= 2) { const nx = this.nextOf(p); for (let k = 0; k < 4; k++) if (this.voids[nx][k]) count[k] += 0.8; }
    let colour = 0;
    for (let k = 1; k < 4; k++) if (count[k] > count[colour]) colour = k;
    return colour;
  }

  // ------------------------------------------------------------ actions (also the replay format)
  /** ['p', id, colour, rush] · ['d'] · ['k'] keep/pass after a draw · ['c'] catch · ['n'] next round */
  apply(a) {
    if (!Array.isArray(a)) return null;
    if (this.over) return false;
    let ok;
    switch (a[0]) {
      case 'p': ok = this.playCard(0, a[1], a[2] | 0, !!a[3]); break;
      case 'd': ok = this.drawTurn(0); break;
      case 'k': ok = this.passDrawn(0); break;
      case 'c': ok = this.catchBot(); break;
      case 'n': if (this.phase !== 'result') return false; this.log.push(a); this.deal(); return true;
      default: return null;
    }
    if (!ok) return false;
    this.log.push(a);
    if (a[0] !== 'c') this.runBots();
    return true;
  }
  play(id, colour = 0, rush = false) { return this.apply(['p', id, colour, rush ? 1 : 0]); }
  draw() { return this.apply(['d']); }
  keep() { return this.apply(['k']); }
  catchRush() { return this.apply(['c']); }
  nextRound() { return this.apply(['n']); }

  /** One line for the end screen. */
  summary() {
    const bits = [`🏆 ${this.roundWins} of ${ROUNDS} rounds`];
    if (this.rushes) bits.push(`📣 ${this.rushes} rush${this.rushes > 1 ? 'es' : ''}`);
    if (this.catches) bits.push(`🚨 ${this.catches} caught`);
    if (this.lost) bits.push(`−${this.lost} to bots`);
    return bits.join(' · ');
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = 'Left the table';
  }
  resign() { this.quit(); }
}

const card0 = (id) => (CARDS[id] ? CARDS[id].c : 0);

/** Bots take visible time to play, so a run can't be faster than its rounds. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, rounds = 0, acts = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 6 * 3600e3) return 'bad timing';
    prev = t;
    if (log[i][0] === 'n') rounds++;
    else if (log[i][0] === 'p' || log[i][0] === 'd') acts++;
  }
  if (prev < rounds * 2000 + acts * 250) return 'too fast';
  return null;
}

function replay(seed, log) {
  const sim = new ReefRush(seed);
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
  id: 'reefrush',
  title: 'Reef Rush',
  icon: '🌈',
  tagline: 'Match colours · shout RUSH to win',
  color: ['#0d47a1', '#4a148c'],
  maxLog: 900,
  checkTiming,
  shellsPer: 15,
  milestone: 250,
  create: (seed) => new ReefRush(seed),
  replay,
};
export { ReefRush };
