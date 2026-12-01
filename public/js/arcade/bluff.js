// Bluff – the classic card game of lying with a straight face (also known as
// "Cheat" or "I Doubt It"). Rules engine + deterministic bots. Pure (no DOM).
//
// A 52-card deck is dealt to 4 players. The leader puts 1–4 cards FACE DOWN
// and claims a rank ("two Kings"). Going round the table, each player either
// adds 1–4 cards claiming that same rank, or passes. The player whose turn
// comes right after a play may call "BLUFF!" on it instead:
//   – the cards are turned over. Any card that isn't the claimed rank means it
//     was a lie: the liar picks up the whole pile and the caller leads next.
//   – if the claim was true, the caller picks up the pile and the player who
//     was doubted leads next.
// If everyone else passes after a play, the pile is burned and the last
// player to play leads a new round. Holding all four of a rank? They're
// discarded face up. First to empty their hand – without being caught on
// that last play – wins the table.
//
// Ranked mode "Bluff League": you sit at the bottom and face three bots.
// Finishing 1st or 2nd (fewest cards when someone goes out) moves you to a
// table of sharper bots; 3rd or 4th ends the run.

import { Rng } from '../rng.js';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const RANK_NAME = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
export const RANK_PLURAL = ['Aces', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings'];
export const SUITS = ['♠', '♥', '♦', '♣'];
export const rankOf = (c) => c % 13;
export const suitOf = (c) => Math.floor(c / 13);
const WORDS = ['', 'One', 'Two', 'Three', 'Four'];
export const claimText = (n, r) => `${WORDS[n]} ${n === 1 ? RANK_NAME[r] : RANK_PLURAL[r]}`;

export const PLAYERS = [
  { name: 'You', icon: '🧑' },
  { name: 'Ollie', icon: '🐙', hue: 285 },
  { name: 'Captain Crab', icon: '🦀', hue: 10 },
  { name: 'Shelly', icon: '🐢', hue: 140 },
];

const MAX_ACTIONS = 700; // a table that drags on this long is scored as it stands

export class BluffTable {
  /** n players (2–4). The deck is cut into n hands; with 3 players the first seat gets the odd card. */
  constructor(rng, first = 0, n = 4) {
    this.rng = rng;
    this.n = n;
    const deck = rng.shuffle([...Array(52).keys()]);
    const size = (p) => Math.floor(52 / n) + (p < 52 % n ? 1 : 0);
    let at = 0;
    this.hands = [...Array(n).keys()].map((p) => deck.slice(at, (at += size(p))));
    this.pile = []; // [{ p, cards, n }]
    this.rank = null; // claimed rank of this round (null = the next player leads)
    this.turn = first;
    this.last = null; // the play that may be called
    this.passes = 0;
    this.quads = []; // ranks discarded face up
    this.burned = 0;
    this.actions = 0;
    this.over = false;
    this.winner = null;
    this.reason = '';
    this.events = [{ t: 'deal', first, n, counts: this.hands.map((h) => h.length), hands: this.hands.map((h) => h.slice()) }];
    // per-seat stats (the league scores seat 0)
    this.caught = Array(n).fill(0); // correct calls made
    this.escaped = Array(n).fill(0); // lies that got away
    this.wrongCalls = Array(n).fill(0);
    for (let p = 0; p < n; p++) this.checkQuads(p);
  }

  get pileCards() { return this.pile.reduce((a, x) => a + x.cards.length, 0); }
  get roundClaims() { return this.pile.reduce((a, x) => a + x.n, 0); }
  get leading() { return this.rank === null; }
  get canCall() { return !!this.last && !this.over; }

  checkQuads(p) {
    const h = this.hands[p];
    for (let r = 0; r < 13; r++) {
      const cs = h.filter((c) => rankOf(c) === r);
      if (cs.length === 4) {
        this.hands[p] = this.hands[p].filter((c) => rankOf(c) !== r);
        this.quads.push(r);
        this.events.push({ t: 'quads', p, rank: r, cards: cs });
      }
    }
  }

  /** The next player acts without calling: the last play stands. */
  accept() {
    const L = this.last;
    if (!L) return;
    this.last = null;
    if (L.cards.some((c) => rankOf(c) !== this.rank)) this.escaped[L.p]++;
    if (!this.hands[L.p].length) this.finish(L.p, 'went out');
  }

  /** Play 1–4 of your cards face down. `rank` is the claim when leading. */
  play(p, cards, rank) {
    if (this.over || p !== this.turn || !Array.isArray(cards)) return false;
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
    this.passes = 0;
    this.events.push({ t: 'play', p, n: play.n, rank: this.rank, cards: play.cards, left: this.hands[p].length });
    this.next();
    return true;
  }

  pass(p) {
    if (this.over || p !== this.turn || this.leading) return false;
    const lastP = this.pile[this.pile.length - 1].p;
    this.accept();
    if (this.over) return true;
    this.passes++;
    this.events.push({ t: 'pass', p });
    if (this.passes >= this.n - 1) {
      this.burned += this.pileCards;
      this.events.push({ t: 'burn', n: this.pileCards, leader: lastP });
      this.newRound(lastP);
      return true;
    }
    this.next();
    return true;
  }

  call(p) {
    if (this.over || p !== this.turn || !this.canCall) return false;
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
    if (!lie && !this.hands[L.p].length) { this.finish(L.p, 'went out'); return true; }
    this.newRound(lie ? p : L.p);
    return true;
  }

  newRound(leader) {
    this.pile = [];
    this.rank = null;
    this.last = null;
    this.passes = 0;
    this.turn = leader;
    this.tick();
  }

  next() {
    this.turn = (this.turn + 1) % this.n;
    this.tick();
  }

  tick() {
    if (++this.actions >= MAX_ACTIONS && !this.over) {
      const fewest = Math.min(...this.hands.map((h) => h.length));
      this.finish(this.hands.findIndex((h) => h.length === fewest), 'time');
    }
  }

  finish(p, reason) {
    this.over = true;
    this.winner = p;
    this.reason = reason;
    this.last = null;
    this.events.push({ t: 'win', p, reason });
  }

  /** 1-based place: the winner first, then fewest cards (ties go to whoever sits closer after the winner). */
  placeOf(p) {
    if (!this.over) return null;
    return this.order().indexOf(p) + 1;
  }

  /** Seats from 1st to last. */
  order() {
    const n = this.n;
    return [...Array(n).keys()].sort((a, b) => {
      if (a === this.winner) return -1;
      if (b === this.winner) return 1;
      return this.hands[a].length - this.hands[b].length || (a - this.winner + n) % n - (b - this.winner + n) % n;
    });
  }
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

/** Should seat p call bluff on the last play? skill 0..1 */
export function aiWantsCall(t, p, skill, rng) {
  if (!t.canCall) return false;
  const L = t.last, R = t.rank, mine = countRank(t.hands[p], R);
  const certain = t.quads.includes(R) || mine + L.n > 4 || mine + t.roundClaims > 4 + (skill > 0.6 ? 0 : 2);
  if (certain && t.quads.includes(R)) return rng.next() < 0.6 + skill;
  if (mine + L.n > 4) return rng.next() < 0.45 + skill * 0.6;
  if (!t.hands[L.p].length) return rng.next() < 0.7 + skill * 0.3; // they'd win otherwise
  let prob = 0.06 + 0.07 * (L.n - 1) + 0.09 * mine;
  if (certain) prob += 0.25;
  if (t.hands[L.p].length <= 2) prob += 0.15;
  prob -= Math.min(0.12, t.pileCards * 0.008); // a big pile is a big risk
  prob *= 0.7 + skill * 0.5;
  return rng.next() < Math.max(0.02, prob);
}

/** What seat p plays (or passes) when it's their turn and they don't call. */
export function aiPlay(t, p, skill, rng) {
  const hand = t.hands[p];
  if (t.leading) {
    // lead with the rank you hold the most of (honest), sometimes slipping in a liar
    const counts = RANKS.map((_, r) => countRank(hand, r));
    const max = Math.max(...counts);
    const ranks = counts.map((n, r) => (n === max ? r : -1)).filter((r) => r >= 0);
    const r = ranks[rng.int(ranks.length)];
    const cards = hand.filter((c) => rankOf(c) === r);
    if (hand.length <= 4 && hand.length > cards.length && rng.next() < 0.35 + skill * 0.4) return { cards: hand.slice(), rank: r }; // all in!
    if (cards.length < 4 && hand.length > cards.length + 1 && rng.next() < 0.15 + skill * 0.2) cards.push(junk(hand, r, rng));
    return { cards, rank: r };
  }
  const R = t.rank;
  const have = hand.filter((c) => rankOf(c) === R);
  if (have.length) {
    const cards = have.slice(0, 4);
    if (cards.length < 4 && hand.length > cards.length && rng.next() < 0.1 + skill * 0.25) cards.push(junk(hand, R, rng));
    return { cards };
  }
  // nothing of that rank: bluff or pass
  const claimed = t.roundClaims;
  let pb = 0.3 + skill * 0.2 - (claimed >= 3 ? 0.25 : 0) + (hand.length <= 3 ? 0.25 : 0);
  if (t.quads.includes(R)) pb = 0.05;
  if (rng.next() < pb) {
    const cards = [junk(hand, R, rng)];
    if (hand.length > 3 && claimed <= 1 && rng.next() < 0.25) cards.push(junk(hand.filter((c) => c !== cards[0]), R, rng));
    return { cards: cards.filter((c) => c !== null) };
  }
  return { pass: true };
}

/** One full bot turn for seat p. */
export function aiStep(t, p, skill, rng) {
  if (aiWantsCall(t, p, skill, rng)) return t.call(p);
  const a = aiPlay(t, p, skill, rng);
  if (a.pass) return t.pass(p);
  return t.play(p, a.cards, a.rank);
}

// ------------------------------------------------------------------ league
const PLACE_POINTS = [0, 150, 60, 0, 0];

class BluffLeague {
  constructor(seed) {
    this.rng = new Rng(seed);
    this.log = [];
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
  get skill() { return Math.min(0.95, 0.3 + this.match * 0.12); }
  get opponent() { return `Table ${this.match} · bots ${Math.round(this.skill * 100)}% sharp`; }
  get table() { return this.t; }

  newMatch() {
    this.match++;
    this.t = new BluffTable(this.rng, (this.match - 1) % 4);
    this.t.events[0].table = this.match;
    this.t.events[0].skill = this.skill;
    this.runAI();
  }

  runAI() {
    const t = this.t;
    let guard = 0;
    while (!t.over && t.turn !== 0 && guard++ < 5000) aiStep(t, t.turn, this.skill, this.rng);
  }

  myTurn() { return !this.over && !this.t.over && this.t.turn === 0; }
  canCall() { return this.myTurn() && this.t.canCall; }
  canPass() { return this.myTurn() && !this.t.leading; }

  act(fn, entry) {
    if (!this.myTurn()) return { ok: false };
    const t = this.t;
    t.events = [];
    if (!fn()) return { ok: false };
    this.log.push(entry);
    this.runAI();
    const events = t.events.slice();
    if (t.over) {
      const end = this.endMatch();
      events.push({ t: 'end', end });
      if (!this.over) events.push(...this.t.events);
    }
    this.events = events;
    return { ok: true, events };
  }

  play(cards, rank = null) {
    if (!Array.isArray(cards)) return { ok: false };
    return this.act(() => this.t.play(0, cards, rank), rank === null || !this.t.leading ? ['p', cards.slice()] : ['p', cards.slice(), rank]);
  }
  pass() { return this.act(() => this.t.pass(0), ['x']); }
  call() { return this.act(() => this.t.call(0), ['b']); }

  endMatch() {
    const t = this.t;
    const place = t.placeOf(0);
    const caught = t.caught[0], escaped = t.escaped[0];
    const gained = PLACE_POINTS[place] * this.match + caught * 25 + escaped * 10 + (place === 1 ? Math.max(0, 40 - t.wrongCalls[0] * 10) : 0);
    this.points += gained;
    this.catches += caught;
    const end = { place, gained, match: this.match, caught, escaped, winner: t.winner, reason: ['', '1st place', '2nd place', '3rd place', '4th place'][place], counts: t.hands.map((h) => h.length) };
    this.last = end;
    if (place <= 2) {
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
 * players: [{ human: true, name } | { human: false }]
 */
export class BluffParty {
  constructor({ seed, players, skill = 0.6, first = 0 }) {
    this.rng = new Rng(seed);
    this.party = true;
    this.skillLevel = skill;
    let bot = 1, hum = 0;
    this.players = players.map((x) => {
      if (x.human) { const [icon, hue] = PARTY_ICONS[hum++ % 4]; return { name: x.name || `Player ${hum}`, icon, hue, human: true }; }
      const b = PLAYERS[bot++] || PLAYERS[1];
      return { name: b.name, icon: b.icon, hue: b.hue, human: false };
    });
    this.log = [];
    this.points = 0;
    this.match = 1;
    this.wins = 0;
    this.over = false;
    this.overReason = '';
    this.t = new BluffTable(this.rng, first, this.players.length);
    this.runAI();
    this.events = this.t.events.slice();
    if (this.t.over) this.finishParty(this.events);
  }

  get score() { return 0; }
  get skill() { return this.skillLevel; }
  get table() { return this.t; }
  get humans() { return this.players.filter((x) => x.human).length; }

  runAI() {
    const t = this.t;
    let guard = 0;
    while (!t.over && !this.players[t.turn].human && guard++ < 5000) aiStep(t, t.turn, this.skill, this.rng);
  }

  myTurn() { return !this.over && !this.t.over && this.players[this.t.turn].human; }
  canCall() { return this.myTurn() && this.t.canCall; }

  act(fn, entry) {
    if (!this.myTurn()) return { ok: false };
    const t = this.t;
    t.events = [];
    if (!fn(t.turn)) return { ok: false };
    this.log.push(entry);
    this.runAI();
    const events = t.events.slice();
    if (t.over) this.finishParty(events);
    this.events = events;
    return { ok: true, events };
  }

  finishParty(events) {
    const t = this.t;
    this.over = true;
    const order = t.order();
    this.result = { order, counts: t.hands.map((h) => h.length), caught: t.caught.slice(), escaped: t.escaped.slice(), wrong: t.wrongCalls.slice() };
    this.overReason = `${this.players[t.winner].name} ${this.players[t.winner].human && this.humans === 1 && t.winner === order[0] ? 'win' : 'wins'}!`;
    events.push({ t: 'end', end: { party: true, winner: t.winner, order } });
  }

  play(cards, rank = null) {
    if (!Array.isArray(cards)) return { ok: false };
    return this.act((p) => this.t.play(p, cards, rank), ['p', cards.slice(), rank]);
  }
  pass() { return this.act((p) => this.t.pass(p), ['x']); }
  call() { return this.act((p) => this.t.call(p), ['b']); }
  quit() { this.over = true; this.overReason = 'Game ended'; }
  resign() { this.quit(); }
}

function replay(seed, log) {
  const sim = new BluffLeague(seed);
  for (const a of log) {
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    let ok;
    if (a[0] === 'p') ok = Array.isArray(a[1]) && a[1].length <= 4 && sim.play(a[1], a.length > 2 ? a[2] : null).ok;
    else if (a[0] === 'x') ok = sim.pass().ok;
    else if (a[0] === 'b') ok = sim.call().ok;
    else if (a[0] === 'q') { sim.resign(); ok = true; }
    else return { ok: false, reason: 'unknown action', sim };
    if (!ok) return { ok: false, reason: 'illegal action', sim };
  }
  return { ok: true, sim };
}

export default {
  id: 'bluff',
  title: 'Bluff',
  icon: '🃏',
  tagline: 'Lie with a straight face – call out the liars',
  color: ['#1b5e20', '#0b1d12'],
  maxLog: 6000,
  shellsPer: 20,
  milestone: 1500,
  create: (seed) => new BluffLeague(seed),
  replay,
};
export { BluffLeague };
