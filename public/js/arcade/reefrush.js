// Reef Rush – an original shedding card game in the "match the colour or the
// number" family: be first to empty your hand. Rules engine + bots (no DOM).
//
//  – 4 colours (Coral, Kelp, Wave, Sun): one 0 and two each of 1–9, Skip,
//    Reverse and Draw Two per colour, plus 4 Wild and 4 Wild Draw Four.
//  – On your turn play a card that matches the top card's colour or number
//    (or any Wild). Can't, or won't? Draw one card – play it if it fits.
//  – Skip jumps the next player · Reverse flips the direction · Draw Two /
//    Wild Draw Four make the next player draw and lose their turn.
//  – Down to ONE card? Shout RUSH! when you play it – or get caught: 2 cards.
//    Spot a bot that forgot and hit CATCH to make it draw 2.
//  – Going out scores the cards left in everyone else's hands
//    (number = face value, action = 20, Wild = 50).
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
    this.history = [];
    this.events = [];
    this.evN = 0;
    this.deal();
  }
  get score() { return this.points; }
  get level() { return Math.min(2, Math.floor(this.round / 2)); }

  push(e) {
    e.n = this.evN++;
    e.counts = this.hands.map((h) => h.length);
    e.top = this.top();
    e.colour = this.colour;
    e.dir = this.dir;
    e.cur = this.cur;
    e.drawLeft = this.pile.length;
    e.hand = this.hands[0].slice();
    e.exposed = this.exposed;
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
    this.result = null;
    this.push({ t: 'deal', first });
    this.runBots();
  }

  // ------------------------------------------------------------ rules
  playable(id) {
    const c = CARDS[id], t = CARDS[this.top()];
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
    if (idx < 0 || !this.playable(id)) return false;
    if (this.phase === 'drawn' && id !== this.drawn) return false;
    const card = CARDS[id];
    this.hands[p].splice(idx, 1);
    this.discard.push(id);
    this.colour = card.c < 0 ? (colour >= 0 && colour < 4 ? colour : 0) : card.c;
    this.drawn = null;
    this.phase = 'turn';
    if (p === 0 || p === this.exposed) this.exposed = -1; // you can catch a forgetful bot until it (or you) moves on
    this.push({ t: 'play', p, card: id, rush: this.hands[p].length === 1 && rush });
    // going out ends the round straight away
    if (this.hands[p].length === 0) { this.endRound(p); return true; }
    if (this.hands[p].length === 1) {
      if (rush) this.push({ t: 'rush', p }), p === 0 && this.rushes++;
      else if (p === 0) {
        // forgot to shout: a bot may catch you
        if (this.rng.next() < 0.8) { const got = this.drawCards(0, 2); this.push({ t: 'caught', p: 0, by: 1 + this.rng.int(3), got }); }
      } else if (this.rng.next() < PLAYERS[p].forget) this.exposed = p; // can be caught by you
      else this.push({ t: 'rush', p });
    }
    let nxt = this.nextOf(p);
    if (card.v === VALUES.REVERSE) { this.dir = -this.dir; nxt = this.nextOf(p); this.push({ t: 'reverse', dir: this.dir }); }
    else if (card.v === VALUES.SKIP) { this.push({ t: 'skip', p: nxt }); nxt = this.nextOf(nxt); }
    else if (card.v === VALUES.DRAW2 || card.v === VALUES.WILD4) {
      const n = card.v === VALUES.DRAW2 ? 2 : 4;
      const got = this.drawCards(nxt, n);
      this.push({ t: 'penalty', p: nxt, n: got.length, got: nxt === 0 ? got : null });
      nxt = this.nextOf(nxt);
    }
    this.cur = nxt;
    if (card.c < 0) this.push({ t: 'colour', colour: this.colour });
    return true;
  }

  /** Draw one card because you can't (or won't) play. A playable draw may be played or kept. */
  drawTurn(p) {
    if (this.over || this.phase !== 'turn' || this.cur !== p) return false;
    const got = this.drawCards(p, 1);
    if (p === 0 || p === this.exposed) this.exposed = -1;
    if (!got.length) { this.cur = this.nextOf(p); this.push({ t: 'draw', p, n: 0 }); return true; }
    const id = got[0];
    if (p !== 0 || !this.playable(id)) {
      this.push({ t: 'draw', p, n: 1, got: p === 0 ? got : null, played: false });
      this.cur = this.nextOf(p);
    } else {
      this.phase = 'drawn';
      this.drawn = id;
      this.push({ t: 'draw', p, n: 1, got, played: false, canPlay: true });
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
    this.push({ t: 'caught', p, by: 0, got: null, n: got.length });
    return true;
  }

  endRound(winner) {
    const pts = [0, 1, 2, 3].reduce((s, p) => s + (p === winner ? 0 : this.hands[p].reduce((a, id) => a + pointsOf(id), 0)), 0);
    const mine = winner === 0;
    const gained = mine ? pts : 0;
    this.points += gained;
    if (mine) this.roundWins++;
    this.round++;
    this.phase = 'result';
    this.result = { winner, pts, gained, left: this.hands.map((h) => h.slice()) };
    this.history.push({ winner, gained });
    this.push({ t: 'win', winner, pts, gained });
    if (this.round >= ROUNDS) { this.over = true; this.overReason = `${this.roundWins} of ${ROUNDS} rounds won`; }
  }

  // ------------------------------------------------------------ bots
  runBots() {
    let guard = 0;
    while (!this.over && this.phase !== 'result' && this.cur !== 0 && guard++ < 400) this.botTurn(this.cur);
  }

  botTurn(p) {
    const hand = this.hands[p];
    const lvl = this.level;
    const next = this.nextOf(p);
    const nextSmall = this.hands[next].length <= 2;
    const ok = hand.filter((id) => this.playable(id));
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
      }
      if (hand.length === 2 && c.c >= 0) s += 1; // leave a flexible last card
      if (s > bestS) { bestS = s; best = id; }
    }
    // pick the colour we hold most of
    let colour = 0, bc = -1;
    for (let k = 0; k < 4; k++) { const n = colourCount[k] + (CARDS[best].c === k ? 0 : 0); if (n > bc) { bc = n; colour = k; } }
    this.playCard(p, best, colour, true);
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

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = 'Left the table';
  }
  resign() { this.quit(); }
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
  tagline: 'Match colours, play Wilds, shout RUSH! – first out wins',
  color: ['#0d47a1', '#4a148c'],
  maxLog: 900,
  shellsPer: 15,
  milestone: 350,
  create: (seed) => new ReefRush(seed),
  replay,
};
export { ReefRush };
