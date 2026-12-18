// Online Bluff on the client: a stand-in for the rules engine that the table
// view (bluff-view.js) can drive exactly like a local game. The real game
// runs on the server; this keeps the latest view of it (your own hand, card
// counts, the claim…), polls for new events, and sends your moves.
//
// To the view, only your own seat is a "person" – everyone else, friends and
// bots alike, plays on their own phone (or the server), so the view simply
// shows "<name> is thinking…" while it waits for their moves to arrive.

import * as api from '../api.js';

const POLL_MS = 900;

export class OnlineBluff {
  constructor({ code, key, state, onEvents, onState, onError, onChat }) {
    this.code = code;
    this.key = key;
    this.online = true;
    this.party = true;
    this.onEvents = onEvents || (() => {});
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.onChat = onChat || (() => {});
    // older table talk isn't replayed – only what was said in the last few seconds (e.g. while this table opened)
    this.chatSeen = Math.max(0, ...(state?.chat || []).filter((c) => !(state.now - c.at < 10000)).map((c) => c.n));
    this.since = 0;
    this.inflight = false;
    this.stopped = false;
    this.steps = 0;
    this.pending = false;
    this.match = 1;
    this.wins = 0;
    this.score = 0;
    this.log = [];
    this.apply(state, true);
  }

  // ---------------------------------------------------------------- state from the server
  apply(s, first = false) {
    if (s?.chat) this.hear(s.chat, s.me);
    if (!s || !s.started) return [];
    if (this.round !== undefined && s.round !== this.round) { this.since = 0; } // a new deal: start the story again
    this.round = s.round;
    this.state = s;
    this.me = s.me;
    this.players = s.players.map((p, i) => ({ ...p, human: i === s.me }));
    this.over = !!s.over;
    if (s.result) this.result = s.result;
    this.overReason = this.over && s.result ? `${s.players[s.result.order[0]].name} wins!` : '';
    const events = s.events || [];
    this.since = s.total ?? this.since + events.length;
    this.table = this.makeTable(s, first ? events : []);
    return events;
  }

  /** The bits of the rules engine's table the view reads. */
  makeTable(s, initial) {
    const t = s.table, me = s.me;
    const passed = new Set(t.passed);
    return {
      n: t.n,
      turn: t.turn,
      rank: t.rank,
      get leading() { return t.rank === null; },
      hands: t.counts.map((k, p) => (p === me ? t.hand.slice() : Array(k).fill(-1))),
      last: t.last ? { p: t.last.p, n: t.last.n, cards: [`#${t.last.id}`] } : null,
      passed,
      quads: t.quads,
      out: t.out,
      events: initial,
      get canCall() { return !!t.last && !s.over; },
      mayCall: (p) => p === me && !!s.mayCall,
      inGame: (p) => !t.out.includes(p),
      hasCards: (p) => t.counts[p] > 0,
    };
  }

  // ---------------------------------------------------------------- what the view asks
  needsStep() { return false; }
  myTurn() { return !this.over && !this.inflight && !!this.state?.myTurn; }
  callers() { return !this.over && !this.inflight && this.state?.mayCall ? [this.me] : []; }
  canCall(p) { return this.callers().includes(p); }
  get humans() { return 1; }

  // ---------------------------------------------------------------- your moves
  send(action, extra = {}) {
    if (this.inflight || this.over) return { ok: false };
    this.inflight = true;
    api.bluff.act(this.code, this.key, action, { ...extra, since: this.since })
      .then((s) => {
        this.inflight = false;
        const events = this.apply(s);
        this.onEvents(events);
      })
      .catch((e) => {
        this.inflight = false;
        this.onError(e.message || 'That move did not go through');
        this.poll(true);
      });
    return { ok: true, events: [] };
  }
  play(cards, rank = null) { return this.myTurn() ? this.send('play', { cards, rank }) : { ok: false }; }
  pass() { return this.myTurn() ? this.send('pass') : { ok: false }; }
  call() { return this.callers().length ? this.send('call') : { ok: false }; }
  quit() { this.stop(); api.bluff.act(this.code, this.key, 'leave').catch(() => {}); }
  resign() { this.quit(); }

  // ---------------------------------------------------------------- table talk
  /** New reactions / messages from the others (your own are shown as you send them). */
  hear(chat, me) {
    const fresh = chat.filter((c) => c.n > this.chatSeen);
    if (!fresh.length) return;
    this.chatSeen = Math.max(this.chatSeen, ...fresh.map((c) => c.n));
    const theirs = fresh.filter((c) => c.seat !== me);
    if (!theirs.length) return;
    if (this.polling) this.onChat(theirs);
    else (this.heard ||= []).push(...theirs); // the table isn't on screen yet: hand them over in start()
  }
  /** Send a reaction ({ emoji }) or a message ({ text }); resolves once the table has it. */
  say(what) { return api.bluff.act(this.code, this.key, 'say', what); }

  // ---------------------------------------------------------------- polling
  start() {
    this.polling = true;
    if (this.heard?.length) { const h = this.heard; this.heard = null; setTimeout(() => this.onChat(h), 600); }
    const loop = async () => {
      if (this.stopped) return;
      await this.poll();
      if (!this.stopped) this.timer = setTimeout(loop, POLL_MS);
    };
    this.timer = setTimeout(loop, POLL_MS);
  }
  stop() { this.stopped = true; clearTimeout(this.timer); }

  async poll(force = false) {
    if (this.inflight && !force) return;
    try {
      const s = await api.bluff.get(this.code, this.key, this.since);
      if (this.inflight && !force) return; // our own move's answer will bring these events
      const before = JSON.stringify([this.state?.seats, this.state?.myTurn, this.state?.mayCall, this.state?.table?.turn]);
      const events = this.apply(s);
      if (events.length) this.onEvents(events);
      else if (before !== JSON.stringify([s.seats, s.myTurn, s.mayCall, s.table?.turn])) this.onState();
      this.fails = 0;
    } catch (e) {
      this.fails = (this.fails || 0) + 1;
      if (e.status === 404 || e.status === 403) { this.stop(); this.onError('This table has closed'); }
      else if (this.fails === 3) this.onError('Connection lost – trying again…');
    }
  }
}
