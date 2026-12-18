// Bluff – the classic card game of lying with a straight face (also known as
// "Cheat", "Bullshit" or "I Doubt It"). Rules engine + deterministic bots.
// Pure (no DOM).
//
// Table rules (the same-rank "I Doubt It" / Indian Bluff family – see
// pagat.com/beating/doubt.html and partygamesworld.com/bluff-card-game-rules):
//  – The whole deck is dealt out (2–4 players).
//  – The leader puts 1–4 cards FACE DOWN and claims a rank ("two Kings").
//    Going round the table, each player adds 1–4 cards claiming that same
//    rank, or passes. Once you pass you sit out the rest of that round.
//  – ANY other player – even one who has passed – may shout "BLUFF!" at any
//    moment after a play, until the next cards go down on top of it. Only
//    that last play is turned over: if any card isn't the claimed rank the
//    liar picks up the whole pile; if the claim was true the caller does.
//    The player who was proved right leads the next round.
//  – If everyone else passes, the pile is set aside unseen and the last
//    player to put cards down leads a new round with any rank.
//  – Play your last cards and survive any call on them and you're out. Play
//    goes on for 2nd, 3rd… until one player is left holding cards.
//  – House rule (off unless chosen): holding all four of a rank, you show
//    them and discard them.
//
// The engine runs one step at a time (`step()` = one bot decision), so a
// person can shout BLUFF between any two steps, just like at a real table.
// The log records each call with the step it came at, so replays are exact.
//
// Ranked mode "Bluff League": you sit at the bottom and face three bots.
// Finishing 1st or 2nd moves you to a table of sharper bots; 3rd or 4th ends
// the run. The table stops as soon as your place is decided.

import { Rng } from '../rng.js';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const RANK_NAME = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
export const RANK_PLURAL = ['Aces', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings'];
export const SUITS = ['♠', '♥', '♦', '♣'];
export const rankOf = (c) => c % 13;
export const suitOf = (c) => Math.floor(c / 13);
const WORDS = ['', 'One', 'Two', 'Three', 'Four'];
export const claimText = (n, r) => `${WORDS[n]} ${n === 1 ? RANK_NAME[r] : RANK_PLURAL[r]}`;
export const PLACE = ['', '1st', '2nd', '3rd', '4th'];
export const DEFAULT_RULES = { fours: false };

export const PLAYERS = [
  { name: 'You', icon: '🧑', hue: 205 },
  // personalities: liar = how often they bluff, caller = how quick they are to shout
  { name: 'Ollie', icon: '🐙', hue: 285, liar: 1.35, caller: 0.8, style: 'bold liar' },
  { name: 'Captain Crab', icon: '🦀', hue: 10, liar: 0.75, caller: 1.45, style: 'suspicious' },
  { name: 'Shelly', icon: '🐢', hue: 140, liar: 1, caller: 1, style: 'steady' },
];

const MAX_ACTIONS = 900; // a table that drags on this long is scored as it stands

export class BluffTable {
  /** n players (2–4). The deck is cut into n hands; with 3 players the first seat gets the odd card. */
  constructor(rng, first = 0, n = 4, rules = DEFAULT_RULES) {
    this.rng = rng;
    this.n = n;
    this.rules = { ...DEFAULT_RULES, ...(rules || {}) };
    const deck = rng.shuffle([...Array(52).keys()]);
    const size = (p) => Math.floor(52 / n) + (p < 52 % n ? 1 : 0);
    let at = 0;
    this.hands = [...Array(n).keys()].map((p) => deck.slice(at, (at += size(p))));
    this.pile = []; // [{ p, cards, n }]
    this.rank = null; // claimed rank of this round (null = the next player leads)
    this.turn = first;
    this.last = null; // the latest play – callable until cards go on top of it
    this.passed = new Set(); // sitting out the rest of this round
    this.quads = []; // ranks discarded face up (house rule)
    this.out = []; // finishing order
    this.burned = 0;
    this.actions = 0;
    this.over = false;
    this.reason = '';
    this.events = [{ t: 'deal', first, n, counts: this.hands.map((h) => h.length), hands: this.hands.map((h) => h.slice()) }];
    // per-seat stats (the league scores seat 0)
    this.caught = Array(n).fill(0); // correct calls made
    this.escaped = Array(n).fill(0); // lies that got away
    this.wrongCalls = Array(n).fill(0);
    for (let p = 0; p < n; p++) this.checkQuads(p);
    if (!this.hasCards(this.turn) && !this.over) this.turn = this.nextWithCards(this.turn);
  }

  get pileCards() { return this.pile.reduce((a, x) => a + x.cards.length, 0); }
  get roundClaims() { return this.pile.reduce((a, x) => a + x.n, 0); }
  get leading() { return this.rank === null; }
  get canCall() { return !!this.last && !this.over; }
  get winner() { return this.out.length ? this.out[0] : null; }
  /** Still holding cards (a player whose last play is pending has none, but isn't out yet). */
  hasCards(p) { return this.hands[p].length > 0; }
  inGame(p) { return !this.out.includes(p); }
  /** May seat p shout BLUFF on the latest play right now? (Passing doesn't stop you.) */
  mayCall(p) { return this.canCall && p !== this.last.p && this.hasCards(p); }

  checkQuads(p) {
    if (!this.rules.fours) return;
    const h = this.hands[p];
    for (let r = 0; r < 13; r++) {
      const cs = h.filter((c) => rankOf(c) === r);
      if (cs.length === 4) {
        this.hands[p] = this.hands[p].filter((c) => rankOf(c) !== r);
        this.quads.push(r);
        this.events.push({ t: 'quads', p, rank: r, cards: cs });
      }
    }
    // a hand that was nothing but fours of a kind
    if (!this.hands[p].length && this.inGame(p) && this.last?.p !== p) this.goOut(p);
  }

  /** Cards went on top (or the pile was set aside): the latest play can no longer be called. */
  accept() {
    const L = this.last;
    if (!L) return;
    this.last = null;
    if (L.cards.some((c) => rankOf(c) !== this.rank)) this.escaped[L.p]++;
    if (!this.hasCards(L.p)) this.goOut(L.p);
  }

  goOut(p) {
    if (!this.inGame(p) || this.over) return;
    this.out.push(p);
    this.events.push({ t: 'out', p, place: this.out.length });
    const left = [...Array(this.n).keys()].filter((q) => this.inGame(q));
    if (left.length <= 1) {
      for (const q of left) { this.out.push(q); this.events.push({ t: 'out', p: q, place: this.out.length, last: true }); }
      this.finish('done');
    }
  }

  /** Play 1–4 of your cards face down. `rank` is the claim when leading. */
  play(p, cards, rank) {
    if (this.over || p !== this.turn || !Array.isArray(cards) || this.passed.has(p)) return false;
    if (cards.length < 1 || cards.length > 4 || new Set(cards).size !== cards.length) return false;
    if (!cards.every((c) => Number.isInteger(c) && this.hands[p].includes(c))) return false;
    if (this.leading && !(Number.isInteger(rank) && rank >= 0 && rank < 13)) return false;
    this.accept();
    if (this.over) return true;
    if (this.leading) {
      this.rank = rank;
      this.events.push({ t: 'lead', p, rank });
    }
    this.hands[p] = this.hands[p].filter((c) => !cards.includes(c));
    const play = { p, cards: cards.slice(), n: cards.length };
    this.pile.push(play);
    this.last = play;
    this.events.push({ t: 'play', p, n: play.n, rank: this.rank, cards: play.cards, left: this.hands[p].length });
    this.next();
    return true;
  }

  /** Pass: sit out the rest of this round. The latest play stays open to a call. */
  pass(p) {
    if (this.over || p !== this.turn || this.leading) return false;
    this.passed.add(p);
    this.events.push({ t: 'pass', p });
    const lastP = this.pile[this.pile.length - 1].p;
    // everyone else still holding cards has passed: the pile is set aside unseen
    const waiting = [...Array(this.n).keys()].some((q) => q !== lastP && this.hasCards(q) && !this.passed.has(q));
    if (!waiting) {
      const n = this.pileCards;
      this.accept();
      if (this.over) return true;
      this.burned += n;
      const leader = this.hasCards(lastP) ? lastP : this.nextWithCards(lastP);
      this.events.push({ t: 'burn', n, leader });
      this.newRound(leader);
      return true;
    }
    this.next();
    return true;
  }

  /** Any player still holding cards may call the latest play – in turn or not, passed or not. */
  call(p) {
    if (this.over || !this.mayCall(p)) return false;
    const L = this.last;
    const lie = L.cards.some((c) => rankOf(c) !== this.rank);
    const loser = lie ? L.p : p;
    const taken = this.pile.flatMap((x) => x.cards);
    if (lie) this.caught[p]++;
    else this.wrongCalls[p]++;
    this.events.push({ t: 'call', p, target: L.p, cards: L.cards.slice(), rank: this.rank, n: L.n, lie, loser, taken });
    this.hands[loser].push(...taken);
    this.last = null;
    this.checkQuads(loser);
    if (!lie && !this.hasCards(L.p)) { this.goOut(L.p); if (this.over) return true; }
    // the player who was proved right leads (if they're out, the next player does)
    const lead = lie ? p : L.p;
    this.newRound(this.hasCards(lead) ? lead : this.nextWithCards(lead));
    return true;
  }

  nextWithCards(from, skipPassed = false) {
    for (let k = 1; k <= this.n; k++) {
      const q = (from + k) % this.n;
      if (this.hasCards(q) && !(skipPassed && this.passed.has(q))) return q;
    }
    return from;
  }

  newRound(leader) {
    this.pile = [];
    this.rank = null;
    this.last = null;
    this.passed.clear();
    this.turn = leader;
    this.tick();
  }

  next() {
    this.turn = this.nextWithCards(this.turn, true);
    this.tick();
  }

  tick() {
    if (++this.actions >= MAX_ACTIONS && !this.over) this.finish('time');
  }

  /** End the table now; anyone still in is placed by cards left. */
  finish(reason) {
    if (this.over) return;
    const order = this.order();
    this.over = true;
    this.reason = reason;
    this.last = null;
    for (const q of order) if (!this.out.includes(q)) this.out.push(q);
  }

  /** Seats from 1st to last: finishing order, then fewest cards. */
  order() {
    const n = this.n, from = this.out.length ? this.out[0] : 0;
    const rest = [...Array(n).keys()].filter((q) => !this.out.includes(q))
      .sort((a, b) => this.hands[a].length - this.hands[b].length || (a - from + n) % n - (b - from + n) % n);
    return [...this.out, ...rest];
  }

  placeOf(p) { return this.order().indexOf(p) + 1; }
}

// ------------------------------------------------------------------ bots
const countRank = (hand, r) => hand.filter((c) => rankOf(c) === r).length;

/** A card the bot is happy to lie with: from its thinnest rank (keeps sets intact). */
function junk(hand, avoid, rng) {
  const pool = hand.filter((c) => rankOf(c) !== avoid);
  if (!pool.length) return null;
  const min = Math.min(...pool.map((c) => countRank(hand, rankOf(c))));
  const thin = pool.filter((c) => countRank(hand, rankOf(c)) === min);
  return thin[rng.int(thin.length)];
}

/**
 * Should seat p call bluff on the latest play? skill 0..1.
 * `next`: p is the player whose turn it is now (they're the most likely to speak up);
 * the others only shout when they're fairly sure.
 */
export function aiWantsCall(t, p, skill, rng, next = true, style = null) {
  if (!t.mayCall(p)) return false;
  const L = t.last, R = t.rank, mine = countRank(t.hands[p], R);
  if (t.quads.includes(R)) return rng.next() < 0.6 + skill;
  if (mine + L.n > 4) return rng.next() < 0.45 + skill * 0.6;
  // more of this rank claimed than can exist: a sharp bot is sure, and says so
  if (mine + t.roundClaims > 4 && t.hasCards(L.p)) return rng.next() < (next ? 0.5 + skill : 0.2 + skill * 0.6);
  const certain = mine + t.roundClaims > 4 + (skill > 0.6 ? 0 : 2);
  if (!t.hasCards(L.p)) return rng.next() < (next ? 0.7 + skill * 0.3 : 0.35 + skill * 0.3); // they'd go out otherwise
  let prob = 0.06 + 0.07 * (L.n - 1) + 0.09 * mine;
  if (certain) prob += 0.25;
  if (t.hands[L.p].length <= 2) prob += 0.15;
  prob -= Math.min(0.12, t.pileCards * 0.008); // a big pile is a big risk
  prob *= 0.7 + skill * 0.5;
  if (!next) prob *= certain ? 0.6 : 0.3;
  prob *= style?.caller || 1;
  return rng.next() < Math.max(next ? 0.02 : 0.005, prob);
}

/** What seat p plays (or passes) when it's their turn. */
export function aiPlay(t, p, skill, rng, style = null) {
  const hand = t.hands[p];
  const liar = style?.liar || 1;
  if (t.leading) {
    // lead with the rank you hold the most of (honest), sometimes slipping in a liar
    const counts = RANKS.map((_, r) => countRank(hand, r));
    const max = Math.max(...counts);
    const ranks = counts.map((n, r) => (n === max ? r : -1)).filter((r) => r >= 0);
    const r = ranks[rng.int(ranks.length)];
    const cards = hand.filter((c) => rankOf(c) === r).slice(0, 4);
    if (hand.length <= 4 && hand.length > cards.length && rng.next() < 0.35 + skill * 0.4) return { cards: hand.slice(), rank: r }; // all in!
    if (cards.length < 4 && hand.length > cards.length + 1 && rng.next() < (0.15 + skill * 0.1) * liar) cards.push(junk(hand, r, rng));
    return { cards, rank: r };
  }
  const R = t.rank;
  const have = hand.filter((c) => rankOf(c) === R);
  // never claim more of a rank than could exist (4 in the deck, counting what's been claimed)
  const room = 4 - t.roundClaims;
  if (have.length) {
    const cards = have.slice(0, Math.min(4, Math.max(1, room)));
    if (cards.length < room && hand.length > cards.length && rng.next() < (0.1 + skill * 0.1) * liar - (t.roundClaims >= 2 ? skill * 0.15 : 0)) cards.push(junk(hand, R, rng));
    return { cards };
  }
  // nothing of that rank: bluff or pass (passing sits you out for the round)
  const claimed = t.roundClaims;
  let pb = 0.35 + skill * 0.2 - (claimed >= 2 ? 0.15 + skill * 0.3 : 0) + (hand.length <= 3 ? 0.25 : 0);
  pb *= liar;
  if (t.quads.includes(R) || room < 1) pb = 0;
  if (rng.next() < pb) {
    const cards = [junk(hand, R, rng)];
    if (hand.length > 3 && claimed <= 1 && room >= 2 && rng.next() < 0.25) cards.push(junk(hand.filter((c) => c !== cards[0]), R, rng));
    return { cards: cards.filter((c) => c !== null) };
  }
  return { pass: true };
}

// ------------------------------------------------------------------ table runner (shared)
/**
 * Runs one table with people and bots, one step at a time.
 *  – `step()` makes one bot move: right after any play the bots decide (in seat
 *    order) whether to shout BLUFF; otherwise the bot whose turn it is plays or passes.
 *  – People may `call(seat)` at any time a call is allowed, and `play` / `pass`
 *    on their own turn (once no step is due).
 */
class BluffRunner {
  setupTable(first, n, rules) {
    this.t = new BluffTable(this.rng, first, n, rules);
    this.pending = false;
  }

  get table() { return this.t; }
  get humans() { return this.players.filter((x) => x.human).length; }
  isHuman(p) { return !!this.players[p]?.human; }
  /** Table is decided for this mode (the league stops once your place is known). */
  decided() { return false; }
  live() { return !this.over && !this.t.over; }
  /** A bot move (or the bots' reaction to a play) is due. */
  needsStep() { return this.live() && (this.pending || !this.isHuman(this.t.turn)); }
  /** A person's turn to play or pass. */
  myTurn() { return this.live() && !this.pending && this.isHuman(this.t.turn); }
  /** People who may shout BLUFF right now. */
  callers() { return this.live() ? this.players.map((_, p) => p).filter((p) => this.isHuman(p) && this.t.mayCall(p)) : []; }
  canCall(p = this.t.turn) { return this.callers().includes(p); }

  begin() { this.t.events = []; }
  end() {
    const t = this.t;
    if (!t.over && this.decided()) t.finish('decided');
    const events = t.events.slice();
    if (t.over) this.tableOver(events);
    this.events = events;
    return { ok: true, events };
  }

  step() {
    if (!this.needsStep()) return { ok: false };
    const t = this.t;
    this.begin();
    this.steps++;
    if (this.pending) {
      this.pending = false;
      const L = t.last;
      if (L) {
        for (let k = 1; k < t.n; k++) {
          const p = (L.p + k) % t.n;
          if (this.isHuman(p) || !t.mayCall(p)) continue;
          if (aiWantsCall(t, p, this.skill, this.rng, p === t.turn, this.players?.[p])) { t.call(p); break; }
        }
      }
    } else {
      const p = t.turn;
      const a = aiPlay(t, p, this.skill, this.rng, this.players?.[p]);
      if (a.pass) t.pass(p);
      else if (t.play(p, a.cards, a.rank) && t.last?.p === p) this.pending = true;
    }
    return this.end();
  }

  play(cards, rank = null) {
    if (!Array.isArray(cards) || !this.myTurn()) return { ok: false };
    const t = this.t, p = t.turn, lead = t.leading;
    this.begin();
    if (!t.play(p, cards, lead ? rank : null)) return { ok: false };
    if (t.last?.p === p) this.pending = true;
    this.log.push(lead ? ['p', cards.slice(), rank] : ['p', cards.slice()]);
    return this.end();
  }

  pass() {
    if (!this.myTurn()) return { ok: false };
    this.begin();
    if (!this.t.pass(this.t.turn)) return { ok: false };
    this.log.push(['x']);
    return this.end();
  }

  /** Shout BLUFF on the latest play – any person who may, at any moment. */
  call(seat) {
    const s = seat ?? this.callers()[0];
    if (!this.canCall(s)) return { ok: false };
    this.begin();
    this.pending = false;
    this.t.call(s);
    this.log.push(this.callEntry(s));
    return this.end();
  }
  callEntry(s) { return ['b', s, this.steps]; }

  /** Replays one logged action, running the bot steps that came before it (null = unknown action). */
  apply(a) {
    let guard = 0;
    if (a[0] === 'b') {
      const at = a[a.length - 1];
      if (!Number.isInteger(at) || at < this.steps) return false;
      while (this.steps < at && this.needsStep() && guard++ < 100000) this.step();
      if (this.steps !== at) return false;
      return this.call(a.length > 2 ? a[1] : undefined).ok;
    }
    if (a[0] === 'p' || a[0] === 'x') {
      while (this.needsStep() && guard++ < 100000) this.step();
      if (a[0] === 'x') return this.pass().ok;
      return Array.isArray(a[1]) && a[1].length <= 4 && this.play(a[1], a.length > 2 ? a[2] : null).ok;
    }
    if (a[0] === 'q') { this.resign(); return true; }
    return null;
  }

  /** Run the bots to the end of the game (replays). */
  finishBots() {
    let guard = 0;
    while (this.needsStep() && guard++ < 100000) this.step();
  }
}

/** Plays the people's side like a bot would (tests and demos). Decides once per play whether to call. */
export function autoStep(sim, rng, skill = 0.6) {
  const t = sim.table;
  if (t.last && sim._looked !== t.last) {
    sim._looked = t.last;
    const s = sim.callers().find((p) => aiWantsCall(t, p, skill, rng, p === t.turn));
    if (s !== undefined) return sim.call(s);
  }
  if (sim.needsStep()) return sim.step();
  if (!sim.myTurn()) return { ok: false };
  const a = aiPlay(t, t.turn, skill, rng);
  return a.pass ? sim.pass() : sim.play(a.cards, a.rank);
}

// ------------------------------------------------------------------ league
// Eight tables: 1st or 2nd moves you up, 3rd/4th ends the run. Clearing table 8 pays +500.
const PLACE_POINTS = [0, 150, 60, 20, 0];
export const LADDER = 8;
const SKILL = [0.42, 0.52, 0.62, 0.7, 0.78, 0.85, 0.91, 0.96];

class BluffLeague extends BluffRunner {
  constructor(seed) {
    super();
    this.rng = new Rng(seed);
    this.log = [];
    this.steps = 0;
    this.points = 0;
    this.match = 0;
    this.wins = 0;
    this.catches = 0;
    this.over = false;
    this.overReason = '';
    this.last = null;
    this.events = [];
    this.mySide = 0;
    this.players = PLAYERS.map((x, i) => ({ ...x, human: i === 0 }));
    this.newMatch();
  }

  get score() { return this.points; }
  get skill() { return SKILL[Math.min(LADDER, Math.max(1, this.match)) - 1]; }
  get opponent() { return `Table ${this.match}/${LADDER} · bots ${Math.round(this.skill * 100)}% sharp`; }

  /** Your place is known: you're out, or two bots are out ahead of you. */
  decided() {
    const t = this.t;
    return t.out.includes(0) || t.out.filter((p) => p !== 0).length >= 2;
  }

  callEntry() { return ['b', this.steps]; }

  newMatch() {
    this.match++;
    this.setupTable((this.match - 1) % 4, 4, DEFAULT_RULES);
    const deal = this.t.events[0];
    deal.table = this.match;
    deal.skill = this.skill;
  }

  tableOver(events) {
    const end = this.endMatch();
    events.push({ t: 'end', end });
    if (!this.over) events.push(...this.t.events);
  }

  endMatch() {
    const t = this.t;
    const place = t.placeOf(0);
    const caught = t.caught[0], escaped = t.escaped[0];
    // catches and clean lies count (capped), a wrong call costs; the table result matters most
    const cleared = place <= 2 && this.match >= LADDER;
    const gained = Math.max(0, PLACE_POINTS[place] * (place <= 2 ? this.match : 1) + Math.min(6, caught) * 25 + Math.min(6, escaped) * 10 - t.wrongCalls[0] * 20 + (place === 1 ? 40 : 0) + (cleared ? 500 : 0));
    this.points += gained;
    this.catches += caught;
    const end = { place, gained, cleared, match: this.match, caught, escaped, winner: t.winner, order: t.order(), reason: `${PLACE[place]} place`, counts: t.hands.map((h) => h.length) };
    this.last = end;
    if (cleared) {
      if (place === 1) this.wins++;
      this.over = true;
      this.overReason = `🏆 League cleared – all ${LADDER} tables`;
    } else if (place <= 2) {
      if (place === 1) this.wins++;
      this.newMatch();
    } else {
      this.over = true;
      this.overReason = `Finished ${end.reason} at table ${this.match}`;
    }
    return end;
  }

  resign() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Left the league after ${this.match - 1} table${this.match === 2 ? '' : 's'}`;
  }
  quit() { this.resign(); }
}

// ------------------------------------------------------------------ pass & play
export const PARTY_ICONS = [['🧑', 205], ['👩', 330], ['🧔', 30], ['👧', 265]];

/**
 * One phone, 2–4 seats: people and/or bots, a single table (not ranked).
 * Plays on until one person is left holding cards (or only bots are left).
 * players: [{ human: true, name } | { human: false }]
 */
export class BluffParty extends BluffRunner {
  constructor({ seed, players, skill = 0.6, first = 0, rules = DEFAULT_RULES }) {
    super();
    this.rng = new Rng(seed);
    this.party = true;
    this.skillLevel = skill;
    let bot = 1, hum = 0;
    this.players = players.map((x) => {
      if (x.human) { const [icon, hue] = PARTY_ICONS[hum++ % 4]; return { name: x.name || `Player ${hum}`, icon, hue, human: true }; }
      const b = PLAYERS[bot++] || PLAYERS[1];
      return { name: b.name, icon: b.icon, hue: b.hue, liar: b.liar, caller: b.caller, human: false };
    });
    this.log = [];
    this.steps = 0;
    this.match = 1;
    this.wins = 0;
    this.over = false;
    this.overReason = '';
    this.setupTable(first, this.players.length, rules);
    this.events = this.t.events.slice();
    if (this.t.over) this.tableOver(this.events);
  }

  get score() { return 0; }
  get skill() { return this.skillLevel; }

  /** Only bots still hold cards: their order doesn't matter to anyone. */
  decided() {
    const t = this.t;
    return this.players.every((x, p) => !x.human || !t.inGame(p));
  }

  tableOver(events) {
    const t = this.t;
    this.over = true;
    const order = t.order();
    this.result = { order, counts: t.hands.map((h) => h.length), caught: t.caught.slice(), escaped: t.escaped.slice(), wrong: t.wrongCalls.slice() };
    this.overReason = `${this.players[order[0]].name} wins!`;
    events.push({ t: 'end', end: { party: true, winner: order[0], order } });
  }

  quit() { this.over = true; this.overReason = 'Game ended'; }
  resign() { this.quit(); }
}

function replay(seed, log) {
  const sim = new BluffLeague(seed);
  for (const a of log) {
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    const ok = sim.apply(a);
    if (ok === null) return { ok: false, reason: 'unknown action', sim };
    if (!ok) return { ok: false, reason: 'illegal action', sim };
  }
  sim.finishBots();
  return { ok: true, sim };
}

/** Server check: people need a moment for every play, pass and call. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, first = null, acts = 0;
  for (let i = 0; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 12 * 3600e3) return 'bad timing';
    if (log[i][0] !== 'q') {
      if (first === null) first = t;
      else if (t - prev < 150) return 'too fast';
      acts++;
    }
    prev = t;
  }
  if (acts > 10 && prev - first < (acts - 1) * 600) return 'too fast';
  return null;
}

export default {
  id: 'bluff',
  title: 'Bluff',
  icon: '🃏',
  tagline: 'Lie boldly · catch the liars',
  color: ['#1b5e20', '#0b1d12'],
  maxLog: 3000,
  firstTry: true,
  checkTiming,
  shellsPer: 20,
  milestone: 1500,
  create: (seed) => new BluffLeague(seed),
  replay,
};
export { BluffLeague };
