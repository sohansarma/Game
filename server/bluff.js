// Online Bluff tables. Unlike Chess and Ludo (where every phone replays the
// moves from a shared seed), Bluff has hidden hands, so the server is the
// dealer: it keeps the seed secret, runs the same rules engine the game uses
// (public/js/arcade/bluff.js), checks every move, and tells each player only
// what they could see at a real table – their own hand, card counts, claims,
// and the cards turned over when someone calls BLUFF. Cards you pick up are
// shown to you alone.
//
// A table is stored as its action log; every request rebuilds the game from
// it (a few hundred steps at most). Bots move when a poll arrives and enough
// time has passed, so the table plays at a human pace without timers. A
// player who stays silent on their turn too long is handed to a bot so the
// table never freezes.

import { randomBytes, randomInt } from 'node:crypto';
import { BluffParty, PLACE } from '../public/js/arcade/bluff.js';
import { cleanName, chatProblem } from '../public/js/storage.js';

const CODE = /^[A-HJ-NP-Z2-9]{5}$/;
const KEY = /^[0-9a-f]{32}$/;
const TTL = 24 * 3600000; // tables idle this long are cleared
const MAX_TABLES = 2000;
const NAME_MAX = 20;
// table talk: quick emoji reactions and short messages, kept for a little while
export const BLUFF_REACTIONS = ['😂', '😎', '😤', '😭', '🎉', '👏', '🙈', '🤔', '😏', '🙏'];
const CHAT_KEEP = 30; // messages a table remembers
const CHAT_BURST = 6; // at most this many from one seat…
const CHAT_WINDOW = 10000; // …in this many ms

export function createBluffOnline({ db, store, fail, now = () => Date.now(), env = (typeof process !== 'undefined' && process.env) || {} }) {
  const ms = (k, d) => Number(env[k] ?? d);
  const BOT_MS = () => ms('TIDEPOP_BLUFF_BOT_MS', 1300); // a bot "thinks" this long before its move
  const REACT_MS = () => ms('TIDEPOP_BLUFF_REACT_MS', 450); // bots' chance to shout after a play
  const AWAY_MS = () => ms('TIDEPOP_BLUFF_AWAY_MS', 90000); // silent this long on your turn → a bot plays your seat

  db.bluff ||= {};
  const tables = db.bluff;

  function prune() {
    const t = now();
    for (const [k, m] of Object.entries(tables)) if (t - m.at > TTL) delete tables[k];
  }

  const seatByKey = (m, key) => (typeof key === 'string' && KEY.test(key) ? m.seats.findIndex((s) => s.key === key) : -1);

  /** Rebuild the game from the log; returns the sim and every event so far (deterministic). */
  function rebuild(m) {
    // seats as they were when the cards were dealt; later hand-overs to bots replay from the log
    const players = m.seats.map((s) => ({ human: !s.startBot, name: s.name }));
    const sim = new BluffParty({ seed: m.seed, players, skill: m.skill, first: m.first, rules: { fours: !!m.fours } });
    // people keep their own names; seats that started as bots keep the sea-creature names
    const events = sim.events.slice();
    const stepTo = (at) => { let g = 0; while (sim.steps < at && sim.needsStep() && g++ < 100000) events.push(...sim.step().events); };
    for (const a of m.log) {
      stepTo(a.at);
      let r = null;
      if (a.k === 'p') r = sim.play(a.cards, a.rank ?? null);
      else if (a.k === 'x') r = sim.pass();
      else if (a.k === 'b') r = sim.call(a.seat);
      else if (a.k === 'bot') { sim.players[a.seat].human = false; continue; }
      if (r?.ok) events.push(...r.events);
    }
    stepTo(m.steps);
    return { sim, events };
  }

  /** What seat v may see of one event. */
  function mask(e, v, i) {
    const hide = (cards, base) => cards.map((_, j) => -(base * 4 + j + 1)); // stand-in ids: face-down cards
    switch (e.t) {
      case 'deal': return { ...e, hands: e.hands.map((h, p) => (p === v ? h.slice() : [])) };
      case 'play': return e.p === v ? e : { ...e, cards: hide(e.cards, i) };
      case 'call': return e.loser === v ? e : { ...e, taken: hide(e.taken, i) }; // only the one picking up sees the pile
      default: return e;
    }
  }

  /** Advance bots / hand silent players to a bot, at most one step per request (a human-sized pace). */
  function tick(m) {
    if (!m.started || m.over) return null;
    let g = rebuild(m);
    const { sim } = g;
    const t = now();
    if (sim.over) return finish(m, g);
    if (sim.myTurn() && t - m.lastAt > AWAY_MS()) {
      const seat = sim.table.turn;
      m.log.push({ k: 'bot', seat, at: sim.steps });
      m.seats[seat].bot = true;
      m.seats[seat].away = true;
      m.lastAt = t;
      store.dirty();
      g = rebuild(m);
    }
    if (g.sim.needsStep() && t - m.lastAt >= (g.sim.pending ? REACT_MS() : BOT_MS())) {
      g.events.push(...g.sim.step().events);
      m.steps = g.sim.steps;
      m.lastAt = t;
      store.dirty();
    }
    if (g.sim.over) return finish(m, g);
    return g;
  }

  function finish(m, g) {
    if (!m.over) { m.over = true; m.at = now(); store.dirty(); }
    return g;
  }

  function view(m, v, since = 0, g = null) {
    const base = {
      code: m.code, round: m.round, size: m.size, bots: m.bots, fours: !!m.fours, started: !!m.started, me: v, host: v === 0,
      seats: m.seats.map((s, i) => ({ name: s.name, bot: !!s.bot, away: !!s.away, left: !!s.left, you: i === v })),
      chat: (m.chat || []).slice(-CHAT_KEEP),
      now: now(), // the server's clock, so a phone can tell fresh table talk from old
    };
    if (!m.started) return base;
    g ||= rebuild(m);
    const { sim, events } = g;
    const t = sim.table;
    const from = Math.max(0, Math.min(events.length, Number(since) || 0));
    return {
      ...base,
      total: events.length,
      events: events.slice(from).map((e, j) => mask(e, v, from + j)),
      players: sim.players.map((p, i) => ({ name: p.name, icon: p.icon, hue: p.hue, bot: !p.human, you: i === v })),
      table: {
        n: t.n, turn: t.turn, rank: t.rank, counts: t.hands.map((h) => h.length), hand: t.hands[v].slice(),
        last: t.last ? { p: t.last.p, n: t.last.n, id: events.length } : null,
        passed: [...t.passed], quads: t.quads.slice(), out: t.out.slice(), pile: t.pileCards,
      },
      myTurn: sim.myTurn() && t.turn === v,
      mayCall: !sim.over && sim.isHuman(v) && t.mayCall(v),
      over: !!sim.over,
      result: sim.over ? { order: sim.result.order, counts: sim.result.counts, caught: sim.result.caught, escaped: sim.result.escaped, places: sim.result.order.map((p, k) => [p, PLACE[k + 1]]) } : null,
    };
  }

  function newGame(m) {
    m.seed = randomInt(0, 0x100000000);
    m.first = randomInt(0, m.seats.length);
    m.log = [];
    m.steps = 0;
    m.lastAt = now();
    m.over = false;
    m.round = (m.round || 0) + 1;
    for (const s of m.seats) s.startBot = !!s.bot;
  }

  function handle(body) {
    prune();
    const code = body.code;
    if (!CODE.test(code || '')) throw fail(400, 'bad code');
    const m = tables[code];
    const name = String(body.name || 'Player').slice(0, NAME_MAX);
    switch (body.action) {
      case 'create': {
        if (m) throw fail(409, 'code already used');
        if (Object.keys(tables).length >= MAX_TABLES) throw fail(503, 'too many open tables');
        const size = Math.max(2, Math.min(4, Number(body.size) || 4));
        const skill = [0.3, 0.6, 0.9].includes(Number(body.skill)) ? Number(body.skill) : 0.6;
        const key = randomBytes(16).toString('hex');
        tables[code] = { code, size, bots: !!body.bots, fours: !!body.fours, skill, seats: [{ pid: body.playerId, name, key }], started: false, at: now(), log: [], steps: 0 };
        store.dirty();
        return { ok: true, key, ...view(tables[code], 0) };
      }
      case 'join': {
        if (!m) throw fail(404, 'No table with that code');
        const mine = m.seats.findIndex((s) => s.pid === body.playerId);
        if (mine >= 0) return { ok: true, key: m.seats[mine].key, ...view(m, mine) }; // already sitting here (e.g. another device)
        if (m.started) throw fail(409, 'That game has already started');
        if (m.seats.length >= m.size) throw fail(409, 'That table is full');
        const key = randomBytes(16).toString('hex');
        m.seats.push({ pid: body.playerId, name, key });
        m.at = now();
        store.dirty();
        return { ok: true, key, ...view(m, m.seats.length - 1) };
      }
      default: break;
    }
    if (!m) throw fail(404, 'No table with that code');
    const v = seatByKey(m, body.key);
    if (v < 0 || m.seats[v].pid !== body.playerId) throw fail(403, 'not at this table');
    m.at = now();
    switch (body.action) {
      case 'start': {
        if (v !== 0) throw fail(403, 'Only the host deals');
        if (m.started && !m.over) throw fail(409, 'Already playing');
        const people = m.seats.filter((s) => !s.bot && !s.left);
        if (people.length < 2) throw fail(409, 'Wait for at least one friend to join');
        if (!m.started) {
          // empty seats: bots if the host asked for them; otherwise the table is just the people here
          if (m.bots) { let b = 1; while (m.seats.length < m.size) m.seats.push({ pid: null, name: `Bot ${b++}`, bot: true, key: randomBytes(16).toString('hex') }); }
          m.size = m.seats.length;
          m.started = true;
        } else {
          // deal again: anyone who left stays a bot
          for (const s of m.seats) if (s.left) s.bot = true;
          for (const s of m.seats) if (s.away && !s.left) { s.bot = false; s.away = false; } // back for the new deal
        }
        newGame(m);
        store.dirty();
        return { ok: true, ...view(m, v) };
      }
      case 'leave': {
        if (!m.started) {
          if (v === 0) delete tables[code]; // the host closes the lobby
          else m.seats.splice(v, 1);
          store.dirty();
          return { ok: true };
        }
        const g = rebuild(m);
        if (!g.sim.over && !m.seats[v].bot) m.log.push({ k: 'bot', seat: v, at: g.sim.steps });
        m.seats[v].bot = true;
        m.seats[v].left = true;
        m.lastAt = now();
        store.dirty();
        return { ok: true };
      }
      case 'say': {
        // a reaction ({ emoji }) or a short message ({ text }) to everyone at the table
        if (m.seats[v].left) throw fail(409, 'You left this table');
        let item;
        if (body.emoji !== undefined) {
          if (!BLUFF_REACTIONS.includes(body.emoji)) throw fail(400, 'bad reaction');
          item = { e: body.emoji };
        } else {
          const problem = typeof body.text === 'string' ? chatProblem(body.text) : 'Type a message first';
          if (problem) throw fail(400, problem);
          item = { text: cleanName(body.text) };
        }
        const t = now();
        const seat = m.seats[v];
        seat.said = (seat.said || []).filter((x) => t - x < CHAT_WINDOW);
        if (seat.said.length >= CHAT_BURST) throw fail(429, 'Slow down a little');
        seat.said.push(t);
        m.chatN = (m.chatN || 0) + 1;
        m.chat = [...(m.chat || []), { n: m.chatN, seat: v, ...item, at: t }].slice(-CHAT_KEEP);
        store.dirty();
        return { ok: true, n: m.chatN };
      }
      case 'play': case 'pass': case 'call': {
        if (!m.started) throw fail(409, 'The cards are not dealt yet');
        const g = tick(m) || rebuild(m);
        const { sim } = g;
        if (sim.over) throw fail(409, 'This game is over');
        if (m.seats[v].bot) throw fail(409, 'A bot is playing your seat now');
        const at = sim.steps;
        let r, entry;
        if (body.action === 'call') {
          // the first BLUFF to reach the table wins – like the first hand on the pile
          if (!sim.canCall(v)) throw fail(409, sim.table.last ? 'Too late – that play is covered' : 'Nothing to call');
          r = sim.call(v); entry = { k: 'b', seat: v, at };
        } else {
          if (!sim.myTurn() || sim.table.turn !== v) throw fail(409, 'Not your turn');
          if (body.action === 'pass') { r = sim.pass(); entry = { k: 'x', at }; }
          else {
            const cards = body.cards;
            if (!Array.isArray(cards) || cards.length < 1 || cards.length > 4 || !cards.every((c) => Number.isInteger(c))) throw fail(400, 'bad cards');
            const rank = sim.table.leading ? Number(body.rank) : null;
            r = sim.play(cards, rank); entry = { k: 'p', cards: cards.slice(), rank, at };
          }
        }
        if (!r?.ok) throw fail(409, 'That move is not allowed');
        g.events.push(...r.events);
        m.log.push(entry);
        m.steps = sim.steps;
        m.lastAt = now();
        if (sim.over) finish(m, g);
        store.dirty();
        return { ok: true, ...view(m, v, body.since, g) };
      }
      default:
        throw fail(400, 'unknown action');
    }
  }

  /** GET: the table as this seat sees it (and the bots get their turn). */
  function get(code, key, since) {
    const m = CODE.test(code || '') && tables[code];
    if (!m) throw fail(404, 'No table with that code');
    const v = seatByKey(m, key);
    if (v < 0) throw fail(403, 'not at this table');
    const g = tick(m);
    return view(m, v, since, g);
  }

  return { handle, get, _tables: tables };
}
