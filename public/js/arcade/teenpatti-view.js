// Teen Patti table: maroon-and-gold felt, three sea-creature opponents, chips
// that fly into the pot, a peek-flip for your cards, and a showdown where the
// hands turn over one by one. The engine (teenpatti.js) has already played the
// bots; this file replays its events with timing so every move is readable.
import { PLAYERS, SUITS, RANKS, TYPE, evalHand, strength, HANDS, rankOf, suitOf } from './teenpatti.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const DELAY = { deal: 950, see: 320, chaal: 460, raise: 620, pack: 460, showask: 700, show: 2600, win: 2000, sideask: 900, side: 1500, sidenay: 600, limit: 1200 };
const say = (i, k) => { const l = PLAYERS[i].talk?.[k]; return l ? l[Math.floor(Math.random() * l.length)] : null; };

export default class TeenPattiView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.coins = [];       // chips in flight
    this.bubbles = [null, null, null, null]; // speech/action bubbles per seat
    this.queue = [];       // events still to show
    this.nextN = 0;        // absolute number of the next event to take from the sim
    this.wait = 0;         // ms until the next event may play
    this.destroyed = false;
    this.overSent = false;
    this.banner = null;
    this.advice = '';
    this.resetDisp();
    sim.dispChips = this.disp.chips;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.tap(e);
    canvas.addEventListener('pointerdown', this.onDown);
    this.pull();
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.renderControls();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
  }

  resetDisp() {
    this.disp = {
      chips: this.sim.chips.slice(),
      pot: 0, potShown: 0,
      folded: [false, false, false, false],
      seen: [false, false, false, false],
      reveal: [false, false, false, false], // cards turned face up (showdown)
      flip: [0, 0, 0], // my cards' flip progress 0..1
      dealt: 0,        // 0..1 cards flying out
      turn: -1,
      winner: -1,
      names: ['', '', '', ''],
      hand: null,      // the hand being played
      stake: 0,
      showHands: null,
      put: [0, 0, 0, 0],   // chips each seat has in this hand
      last: ['', '', '', ''], // each seat's last move, sticky
      peekAt: null,     // an opponent's hand you saw in a side show
    };
  }

  resize() {
    const { W, H: FH, dpr } = fitCanvas(this.canvas);
    // full-screen: the table runs under the HUD and the betting buttons; seats stay between them
    const ins = playInsets(this.canvas, 124); // the action dock is a fixed 118 px (style.css)
    const H = FH - ins.top - ins.bottom;
    this.W = W; this.H = H; this.FH = FH; this.T = ins.top; this.dpr = dpr;
    this.cw = clamp(Math.min(W * 0.2, H * 0.13), 56, 86);       // my card width
    this.ch = this.cw * 1.4;
    this.mw = clamp(Math.min(W * 0.1, H * 0.062), 28, 42);     // opponent card width
    this.ar = clamp(Math.min(W * 0.07, H * 0.045), 22, 32);    // avatar radius
    this.pot = { x: W / 2, y: H * 0.47 };
    this.seats = [
      { x: W / 2, y: H - this.ch * 0.78 - 40 }, // room under the cards for the hand name + meter
      { x: W * 0.18, y: H * 0.33 },
      { x: W * 0.5, y: Math.max(this.ar + 14, H * 0.09) },
      { x: W * 0.82, y: H * 0.33 },
    ];
  }

  // ------------------------------------------------------------ events
  /** Takes newly produced engine events (bots have already played them). */
  pull() {
    const evs = this.sim.events.filter((e) => e.n >= this.nextN);
    if (!evs.length) return;
    this.nextN = evs[evs.length - 1].n + 1;
    for (const e of evs) this.queue.push(e);
  }

  playEvent(e) {
    const d = this.disp, s = this.sim;
    const seat = (i) => this.seats[i];
    d.pot = e.pot;
    if (e.put) d.put = e.put.slice();
    if (e.t === 'deal') {
      this.resetDisp();
      this.disp.hand = s.handNo + (s.h.phase === 'result' ? 0 : 1);
      this.disp.pot = e.pot;
      this.disp.chips = e.chips.slice();
      sim_ref(this).dispChips = this.disp.chips;
      this.disp.put = e.put ? e.put.slice() : this.disp.put;
      this.fast = false;
      this.disp.dealt = this.reduced ? 1 : 0;
      this.dealStart = performance.now();
      this.disp.stake = e.boot;
      this.disp.turn = -1;
      this.banner = { text: `Hand ${this.disp.hand} of ${HANDS}`, sub: `Boot ${fmt(e.boot)} each`, t0: performance.now(), dur: 1400 };
      for (let i = 0; i < 4; i++) this.flyCoin(seat(i), this.pot, e.boot, i * 60);
      sfx.shuffle();
      if (e.dealer !== undefined) this.bubble(e.dealer, 'Dealer 🎴', 1400);
    } else if (e.t === 'see') {
      d.seen[e.p] = true;
      d.last[e.p] = 'Seen 👁';
      if (e.p === 0) { this.flipMine(); sfx.flip(); haptic(15); }
      else { this.bubble(e.p, '👀 peeks', 900); sfx.card(); }
    } else if (e.t === 'chaal' || e.t === 'raise') {
      d.chips = e.chips.slice();
      sim_ref(this).dispChips = d.chips;
      d.stake = e.stake;
      d.turn = e.p;
      if (e.amt > 0) this.flyCoin(seat(e.p), this.pot, e.amt);
      const blind = !d.seen[e.p];
      const word = e.t === 'raise' ? 'Raised' : e.amt ? 'Chaal' : 'All-in';
      d.last[e.p] = `${word} ${fmt(e.amt)}`;
      const line = e.t === 'raise' && e.p ? say(e.p, 'raise') : null;
      this.bubble(e.p, line && Math.random() < 0.6 ? `${line} (+${fmt(e.amt)})` : `${e.t === 'raise' ? 'RAISE' : word} ${fmt(e.amt)}${blind ? ' 🙈' : ''}`, 1100, e.t === 'raise');
      if (e.t === 'raise') { sfx.special(); this.shake.kick(0.4); } else sfx.coin();
    } else if (e.t === 'pack') {
      d.folded[e.p] = true;
      d.last[e.p] = 'Packed';
      const line = e.p && Math.random() < 0.35 ? say(e.p, 'pack') : null;
      this.bubble(e.p, line ? `🏳️ ${line}` : 'Pack 🏳️', 1000);
      sfx.swap();
      if (e.p === 0) haptic(10);
    } else if (e.t === 'showask') {
      d.chips = e.chips.slice();
      sim_ref(this).dispChips = d.chips;
      d.last[e.p] = 'Asked SHOW';
      const line = e.p ? say(e.p, 'show') : null;
      this.bubble(e.p, line ? `${line} 🎴` : `SHOW! ${fmt(e.amt)}`, 1200, true);
      if (e.amt > 0) this.flyCoin(seat(e.p), this.pot, e.amt);
      sfx.bluff();
      this.shake.kick(0.8);
    } else if (e.t === 'show') {
      d.showHands = e.hands;
      this.why = e.why;
      const gap = this.fast ? 120 : Math.min(800, 1900 / e.hands.length);
      this.wait = this.reduced || this.fast ? 300 : 500 + gap * e.hands.length + 500;
      this.banner = { text: '🎴 SHOW!', sub: e.asker >= 0 ? `${e.asker === 0 ? 'You' : PLAYERS[e.asker].name} asked to see` : 'Pot limit – every hand is shown', t0: performance.now(), dur: 900 };
      e.hands.forEach((h, k) => setTimeout(() => {
        if (this.destroyed) return;
        d.reveal[h.p] = true;
        if (h.p === 0) d.flip = [1, 1, 1];
        sfx.flip();
        if (k === e.hands.length - 1) { sfx.card(); this.shake.kick(0.3); }
        const p = this.seats[h.p];
        this.fx.ring(p.x, p.y, '#ffd45e', 34);
      }, this.reduced ? 0 : 450 + k * gap));
    } else if (e.t === 'limit') {
      this.banner = { text: '💰 POT LIMIT', sub: 'Every hand still in is shown', t0: performance.now(), dur: 1200 };
      sfx.special();
    } else if (e.t === 'sideask') {
      d.chips = e.chips.slice();
      sim_ref(this).dispChips = d.chips;
      d.last[e.p] = `Side show → ${e.to === 0 ? 'you' : PLAYERS[e.to].name}`;
      if (e.amt > 0) this.flyCoin(seat(e.p), this.pot, e.amt);
      this.bubble(e.p, e.to === 0 ? 'Side show with you?' : `Side show, ${PLAYERS[e.to].name}?`, 1400, true);
      sfx.bluff();
      if (e.to === 0) haptic([15, 30, 15]);
    } else if (e.t === 'sidenay') {
      this.bubble(e.p, 'No thanks ✋', 1000);
      d.last[e.p] = 'Refused side show';
    } else if (e.t === 'side') {
      d.folded[e.loser] = true;
      d.last[e.loser] = 'Lost side show';
      const me = e.from === 0 || e.to === 0;
      if (me) { // you see the other hand for a moment
        const o = e.hands.find((h) => h.p !== 0);
        d.peekAt = { p: o.p, cards: o.cards, name: o.name, t0: performance.now(), ms: this.fast ? 600 : 2000 };
      }
      const w = e.hands.find((h) => h.p !== e.loser), l = e.hands.find((h) => h.p === e.loser);
      const who = (p) => (p === 0 ? 'You' : PLAYERS[p].name);
      this.banner = {
        text: e.loser === 0 ? '🏳️ You lose the side show' : me ? `✅ ${PLAYERS[e.loser].name} packs!` : `${who(e.loser)} packs`,
        sub: me ? (w.type !== l.type ? `${w.name} beats ${l.name}` : `Higher ${w.name.toLowerCase()}`) : `Side show between ${who(e.from)} and ${who(e.to)}`,
        t0: performance.now(), dur: 1400, good: me && e.loser !== 0,
      };
      me && e.loser !== 0 ? sfx.coin() : sfx.swap();
    } else if (e.t === 'win') {
      d.chips = e.chips.slice();
      sim_ref(this).dispChips = d.chips;
      d.winner = e.winner;
      d.last = ['', '', '', ''];
      if (e.how === 'show') d.reveal[e.winner] = true;
      const w = seat(e.winner);
      for (let k = 0; k < 7; k++) this.flyCoin(this.pot, w, e.prize / 7, k * 70, true);
      const you = e.winner === 0;
      const who = you ? 'You' : PLAYERS[e.winner].name;
      const how = e.how === 'pack' ? 'everyone else packed – cards stay hidden' : this.why || `${e.name}${e.type === TYPE.TRAIL ? '! 🔱' : ''}`;
      this.why = '';
      if (!you && Math.random() < 0.7) { const l = say(e.winner, 'win'); if (l) this.bubble(e.winner, l, 1800); }
      this.banner = {
        text: you ? `🎉 You win ${fmt(e.prize)}!` : `${PLAYERS[e.winner].icon} ${who} wins ${fmt(e.prize)}`,
        sub: `${how}${e.bonus ? ` · 🙈 blind bonus +${fmt(e.bonus)}` : ''}`,
        t0: performance.now(), dur: 2000, good: you,
      };
      if (you) { sfx.win(); haptic([20, 40, 20]); if (!this.reduced) this.fx.confetti(this.W, this.H, e.type >= TYPE.SEQ ? 140 : 70); }
      else sfx.lose();
      if (e.type === TYPE.TRAIL) { sfx.fanfare(6); this.shake.kick(1); }
      else if (e.type >= TYPE.SEQ && you) sfx.fanfare(4);
      this.fx.burst(w.x, w.y, undefined, 30, 260);
    }
    this.hooks.onChange?.(this.sim);
    this.renderControls();
  }

  bubble(p, text, ms = 1000, hot = false) {
    this.bubbles[p] = { text, t0: performance.now(), ms, hot };
  }

  flyCoin(a, b, val, delay = 0, win = false) {
    if (this.reduced) return;
    this.coins.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, t0: performance.now() + delay, dur: 520, val, win });
  }

  flipMine() { this.flipT0 = performance.now(); this.disp.flip = this.reduced ? [1, 1, 1] : [0, 0, 0]; if (this.reduced) return; }

  // ------------------------------------------------------------ input & controls
  get myTurn() {
    const h = this.sim.h;
    return !this.queue.length && this.wait <= 0 && !this.sim.over && h.phase === 'bet' && h.turn === 0 && !h.folded[0];
  }
  get mySide() {
    const h = this.sim.h;
    return !this.queue.length && this.wait <= 0 && !this.sim.over && h.phase === 'side' && h.side?.to === 0;
  }
  get readyForNext() {
    return !this.queue.length && this.wait <= 0 && this.sim.h.phase === 'result' && !this.sim.over;
  }

  tap(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top - this.T;
    const p = this.seats[0];
    // tapping your cards peeks at them (same as the See button)
    if (y > p.y - this.ch * 0.8 && y < p.y + this.ch * 0.7 && Math.abs(x - p.x) < this.cw * 2) this.doSee();
  }

  doSee() {
    const h = this.sim.h;
    if (h.phase !== 'bet' || h.seen[0] || h.folded[0] || this.sim.over) return;
    if (!this.sim.see()) return;
    this.pull();
    this.advice = '';
  }

  act(kind) {
    if (!this.myTurn) return;
    const ok = kind === 'pack' ? this.sim.pack() : kind === 'chaal' ? this.sim.chaal() : kind === 'raise' ? this.sim.raise() : kind === 'show' ? this.sim.show() : kind === 'side' ? this.sim.sideShow() : false;
    if (!ok) { sfx.bad(); return; }
    this.advice = '';
    sfx.tap();
    this.pull();
  }

  answer(yes) {
    if (!this.mySide) return;
    if (!this.sim.answerSide(yes)) { sfx.bad(); return; }
    this.advice = '';
    sfx.tap();
    this.pull();
  }

  nextHand() {
    if (!this.readyForNext) return;
    this.sim.nextHand();
    this.pull();
  }

  renderControls() {
    if (this.destroyed) return;
    const s = this.sim, h = s.h;
    const key = [this.myTurn, this.mySide, this.fast, this.readyForNext, h.seen[0], s.chips[0], h.stake, this.queue.length ? 1 : 0, h.phase, this.advice].join('|');
    if (key === this._ck) return;
    this._ck = key;
    const money = (n) => fmt(n);
    let html;
    if (this.readyForNext) {
      const last = h.result;
      const net = last.net;
      html = `<div class="tp-row"><button class="btn green tp-main" data-a="next">Next hand ▶</button></div>
        <div class="tp-note">${net >= 0 ? `📈 +${money(net)}` : `📉 ${money(net)}`} this hand · ${money(s.chips[0])} chips</div>`;
    } else if (this.mySide) {
      const from = PLAYERS[h.side.from];
      html = `<div class="tp-row">
        <button class="btn ghost tp-b" data-a="no">✋ Refuse</button>
        <button class="btn green tp-b" data-a="yes">🤝 Accept</button>
      </div>
      <div class="tp-row small-row"><button class="btn ghost tp-s" data-a="hint">💡 Hint</button></div>
      <div class="tp-note">${this.advice || `${from.icon} ${from.name} wants a side show: compare privately, the weaker hand packs.`}</div>`;
    } else if (this.myTurn) {
      const heads = s.canShow(0);
      const side = s.canSide(0);
      const costC = s.costOf(0), costR = s.costOf(0, true);
      const blind = !h.seen[0];
      html = `<div class="tp-row">
        <button class="btn ghost tp-b" data-a="pack">🏳️ Pack</button>
        <button class="btn green tp-b" data-a="chaal">Chaal <small>${money(Math.min(costC, s.chips[0]))}</small></button>
        <button class="btn blue tp-b" data-a="raise" ${s.canRaise(0) ? '' : 'disabled'}>Raise <small>${money(costR)}</small></button>
        ${heads ? `<button class="btn tp-b" data-a="show">🎴 Show <small>${money(Math.min(costC, s.chips[0]))}</small></button>` : ''}
        ${side ? `<button class="btn tp-b" data-a="side">🤝 Side <small>${money(costC)}</small></button>` : ''}
      </div>
      <div class="tp-row small-row">
        ${blind ? '<button class="btn ghost tp-s" data-a="see">👀 See my cards</button>' : ''}
        <button class="btn ghost tp-s" data-a="hint">💡 Hint</button>
      </div>
      <div class="tp-note">${this.advice || (blind ? '🙈 Playing blind: half the cost, and a blind win pays a bonus' : `Seen players pay double · stake ${money(h.stake)} · pot limit ${money(s.potLimit)}`)}</div>`;
    } else {
      html = `<div class="tp-note">${this.queue.length || this.wait > 0 ? '…' : h.phase === 'bet' && h.turn !== 0 ? `${PLAYERS[h.turn].icon} ${PLAYERS[h.turn].name} is thinking…` : ''}</div>
      <div class="tp-row small-row">${!h.seen[0] && h.phase === 'bet' && !h.folded[0] ? '<button class="btn ghost tp-s" data-a="see">👀 See my cards</button>' : ''}${h.folded[0] && !this.fast && h.phase !== 'result' ? '<button class="btn ghost tp-s" data-a="skip">⏩ Skip to result</button>' : ''}</div>`;
    }
    this.controls.innerHTML = `<div class="tp-controls">${html}</div>`;
    for (const b of this.controls.querySelectorAll('[data-a]')) {
      b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'see') this.doSee();
        else if (a === 'hint') { const t = s.advice(); this.advice = t ? `💡 ${t.text}` : ''; this._ck = ''; this.renderControls(); }
        else if (a === 'next') this.nextHand();
        else if (a === 'yes' || a === 'no') this.answer(a === 'yes');
        else if (a === 'skip') { this.fast = true; this.wait = 0; this._ck = ''; this.renderControls(); }
        else this.act(a);
      };
    }
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // play queued events with timing
    if (this.wait > 0) this.wait -= dt * 1000;
    if (this.wait <= 0 && this.queue.length) {
      const e = this.queue.shift();
      this.playEvent(e);
      const d0 = this.reduced ? Math.min(250, DELAY[e.t] || 500) : DELAY[e.t] || 500;
      this.wait = Math.max(this.wait, this.fast && e.t !== 'win' ? 90 : d0);
      if (e.t === 'win' && this.sim.over && !this.overSent) {
        this.overSent = true;
        setTimeout(() => !this.destroyed && this.hooks.onOver?.(this.sim), this.reduced ? 600 : 2200);
      }
    } else if (!this.queue.length && this.wait <= 0) {
      if (this.sim.over && !this.overSent) { // ended without a final result to show (quit)
        this.overSent = true;
        this.hooks.onOver?.(this.sim);
      }
    }
    // turn highlight follows the sim once everything has been shown
    if (!this.queue.length && this.sim.h.phase === 'bet') this.disp.turn = this.sim.h.turn;
    if (!this.queue.length && this._turnSeen !== `${this.sim.h.turn}|${this.sim.handNo}` && this.sim.h.phase === 'bet' && this.sim.h.turn === 0) {
      this._turnSeen = `${this.sim.h.turn}|${this.sim.handNo}`;
      sfx.tap(); haptic(12);
    }
    this.renderControls();
    // dealing animation, flip & pot counter
    const d = this.disp;
    if (this.dealStart && d.dealt < 1) d.dealt = clamp((now - this.dealStart) / 900, 0, 1);
    if (this.flipT0 && d.flip[2] < 1) { const t = clamp((now - this.flipT0) / 520, 0, 1); d.flip = [clamp(t * 1.6, 0, 1), clamp(t * 1.6 - 0.3, 0, 1), clamp(t * 1.6 - 0.6, 0, 1)]; }
    d.potShown = lerp(d.potShown, d.pot, 1 - Math.exp(-dt * 10));
    this.fx.update(dt);
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, dpr * this.T);
    ctx.clearRect(0, -this.T, W, this.FH);
    ctx.save();
    this.shake.apply(ctx, dt, 10);
    this.drawTable(ctx, now);
    for (let i = 1; i < 4; i++) this.drawOpponent(ctx, i, now);
    this.drawPot(ctx, now);
    this.drawMine(ctx, now);
    this.drawCoins(ctx, now);
    for (let i = 0; i < 4; i++) this.drawBubble(ctx, i, now);
    this.fx.draw(ctx);
    this.drawBanner(ctx, now);
    ctx.restore();
  }

  drawTable(ctx, now) {
    const { W, H, T, FH } = this;
    // the room: dark wood around the table
    const room = ctx.createLinearGradient(0, -T, 0, FH - T);
    room.addColorStop(0, '#2b1220'); room.addColorStop(0.5, '#1c0a14'); room.addColorStop(1, '#12060c');
    ctx.fillStyle = room; ctx.fillRect(-20, -T - 20, W + 40, FH + 40);
    // the table: a wooden rail around a maroon felt oval that fills the screen
    const cx = W / 2, cy = H * 0.5, rx = W * 0.5 - 4, ry = H * 0.5 + 6;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    const rail = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
    rail.addColorStop(0, '#8a5a2b'); rail.addColorStop(0.5, '#5e3a17'); rail.addColorStop(1, '#3d230c');
    ctx.fillStyle = rail; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const g = ctx.createRadialGradient(cx, cy * 0.9, 20, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, '#a3243f'); g.addColorStop(0.55, '#74142b'); g.addColorStop(1, '#480b1a');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, rx - 12, ry - 12, 0, 0, Math.PI * 2); ctx.fill();
    // felt weave, clipped to the felt
    ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx - 12, ry - 12, 0, 0, Math.PI * 2); ctx.clip();
    ctx.globalAlpha = 0.05; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    for (let x = -H; x < W; x += 9) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke(); }
    ctx.restore();
    // gold trim + the betting line
    ctx.strokeStyle = 'rgba(255,214,94,0.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx - 12, ry - 12, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,94,0.16)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 8]);
    ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.62, ry * 0.5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }

  drawPot(ctx, now) {
    const { pot } = this, d = this.disp;
    const n = clamp(Math.round(d.potShown / Math.max(10, this.sim.boot) / 2), 1, 14);
    for (let k = 0; k < n; k++) this.chip(ctx, pot.x + ((k * 7) % 5 - 2) * 4, pot.y - 6 - k * 3.2, 14, k % 3);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe9a8'; ctx.strokeStyle = 'rgba(40,0,10,0.7)'; ctx.lineWidth = 4;
    ctx.font = `900 ${clamp(this.W * 0.065, 20, 30)}px ${FONT}`;
    ctx.strokeText(`POT ${fmt(d.potShown)}`, pot.x, pot.y + 34); ctx.fillText(`POT ${fmt(d.potShown)}`, pot.x, pot.y + 34);
    ctx.font = `700 ${clamp(this.W * 0.034, 11, 14)}px ${FONT}`; ctx.fillStyle = 'rgba(255,233,168,0.85)'; ctx.lineWidth = 3;
    const st = `stake ${fmt(d.stake)}`;
    ctx.strokeText(st, pot.x, pot.y + 54); ctx.fillText(st, pot.x, pot.y + 54);
  }

  chip(ctx, x, y, r, c = 0) {
    const cols = [['#ffd45e', '#c98a00'], ['#ff6b81', '#b3223a'], ['#5fe3ff', '#0f7ea0']][c];
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(x, y + 3, r, r * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cols[1]; ctx.beginPath(); ctx.ellipse(x, y + 2, r, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cols[0]; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(x, y, r * 0.72, r * 0.38, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }

  drawCoins(ctx, now) {
    this.coins = this.coins.filter((c) => now < c.t0 + c.dur + 40);
    for (const c of this.coins) {
      const t = (now - c.t0) / c.dur;
      if (t < 0) continue;
      const e = ease.outCubic(clamp(t, 0, 1));
      const x = lerp(c.a.x, c.b.x, e), y = lerp(c.a.y, c.b.y, e) - Math.sin(e * Math.PI) * 28;
      this.chip(ctx, x, y, 12, c.win ? 0 : 1);
    }
  }

  cardBack(ctx, x, y, w, rot = 0, alpha = 1) {
    const h = w * 1.4;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; roundRect(ctx, -w / 2 + 2, -h / 2 + 3, w, h, w * 0.12); ctx.fill();
    ctx.fillStyle = '#fdf6e3'; roundRect(ctx, -w / 2, -h / 2, w, h, w * 0.12); ctx.fill();
    ctx.fillStyle = '#7a1328'; roundRect(ctx, -w / 2 + w * 0.07, -h / 2 + w * 0.07, w - w * 0.14, h - w * 0.14, w * 0.08); ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,94,0.65)'; ctx.lineWidth = 1;
    const step = w * 0.22;
    ctx.save(); roundRect(ctx, -w / 2 + w * 0.07, -h / 2 + w * 0.07, w - w * 0.14, h - w * 0.14, w * 0.08); ctx.clip();
    for (let k = -h; k < h + w; k += step) { ctx.beginPath(); ctx.moveTo(-w, k - w); ctx.lineTo(w, k + w); ctx.moveTo(-w, k + w); ctx.lineTo(w, k - w); ctx.stroke(); }
    ctx.restore();
    ctx.fillStyle = '#ffd45e'; ctx.font = `${w * 0.42}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('🐚', 0, 0);
    ctx.restore();
  }

  cardFace(ctx, x, y, w, c, rot = 0, glow = false) {
    const h = w * 1.4;
    const red = suitOf(c) === 1 || suitOf(c) === 2;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    if (glow) { ctx.shadowColor = '#ffd45e'; ctx.shadowBlur = 18; }
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; roundRect(ctx, -w / 2 + 2, -h / 2 + 3, w, h, w * 0.12); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fffdf6'; roundRect(ctx, -w / 2, -h / 2, w, h, w * 0.12); ctx.fill();
    ctx.strokeStyle = glow ? '#ffd45e' : 'rgba(0,0,0,0.18)'; ctx.lineWidth = glow ? 2.5 : 1; ctx.stroke();
    ctx.fillStyle = red ? '#c8102e' : '#1c1c24';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${w * 0.36}px ${FONT}`;
    ctx.fillText(RANKS[rankOf(c)], -w * 0.27, -h * 0.34);
    ctx.font = `${w * 0.3}px ${FONT}`; ctx.fillText(SUITS[suitOf(c)], -w * 0.27, -h * 0.17);
    ctx.font = `${w * 0.62}px ${FONT}`; ctx.fillText(SUITS[suitOf(c)], 0, h * 0.1);
    ctx.restore();
  }

  drawOpponent(ctx, i, now) {
    const P = PLAYERS[i], p = this.seats[i], d = this.disp;
    const folded = d.folded[i], active = d.turn === i;
    const pulse = active ? 0.5 + 0.5 * Math.sin(now / 160) : 0;
    ctx.save();
    ctx.globalAlpha = folded ? 0.4 : 1;
    // cards
    const mw = this.mw;
    const pk = d.peekAt && d.peekAt.p === i && now - d.peekAt.t0 < d.peekAt.ms ? d.peekAt : null;
    const show = (d.reveal[i] && d.showHands?.find((h) => h.p === i)) || pk;
    const dealt = d.dealt;
    for (let k = 0; k < 3; k++) {
      const delay = (i * 3 + k) / 12;
      const t = clamp((dealt - delay * 0.55) / 0.45, 0, 1);
      if (t <= 0) continue;
      const e = ease.outCubic(t);
      const cx = lerp(this.pot.x, p.x + (k - 1) * mw * 0.62, e), cy = lerp(this.pot.y, p.y + this.ar + mw * 0.45, e);
      if (show) this.cardFace(ctx, cx, cy, mw * 1.05, show.cards[k], (k - 1) * 0.12, d.winner === i);
      else this.cardBack(ctx, cx, cy, mw, (k - 1) * 0.12);
    }
    // avatar
    const r = this.ar;
    if (active) { ctx.strokeStyle = `rgba(255,214,94,${0.5 + pulse * 0.5})`; ctx.lineWidth = 3 + pulse * 2; ctx.beginPath(); ctx.arc(p.x, p.y - 10, r + 5 + pulse * 3, 0, Math.PI * 2); ctx.stroke(); }
    const g = ctx.createRadialGradient(p.x - r * 0.3, p.y - 10 - r * 0.3, 2, p.x, p.y - 10, r);
    g.addColorStop(0, `hsl(${P.hue} 70% 62%)`); g.addColorStop(1, `hsl(${P.hue} 60% 32%)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y - 10, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = d.winner === i ? '#ffd45e' : 'rgba(255,255,255,0.7)'; ctx.lineWidth = d.winner === i ? 4 : 2; ctx.stroke();
    ctx.font = `${r * 1.1}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText(P.icon, p.x, p.y - 9);
    // name + chips
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(30,0,10,0.8)'; ctx.lineWidth = 3;
    ctx.font = `800 ${clamp(this.W * 0.033, 11, 14)}px ${FONT}`;
    const ty = p.y + this.ar + this.mw * 1.4 * 0.45 + this.mw * 0.7 + 10;
    ctx.strokeText(P.name, p.x, ty); ctx.fillText(P.name, p.x, ty);
    ctx.fillStyle = '#ffe9a8'; ctx.font = `700 ${clamp(this.W * 0.031, 10, 13)}px ${FONT}`;
    const tag = folded ? 'PACKED' : d.seen[i] ? '👁 seen' : '🙈 blind';
    ctx.strokeText(`${fmt(d.chips[i])} · ${tag}`, p.x, ty + 15); ctx.fillText(`${fmt(d.chips[i])} · ${tag}`, p.x, ty + 15);
    if (show) { ctx.fillStyle = d.winner === i ? '#7cff9b' : '#ffd1d1'; ctx.font = `900 ${clamp(this.W * 0.036, 12, 15)}px ${FONT}`; ctx.strokeText(show.name, p.x, ty + 31); ctx.fillText(show.name, p.x, ty + 31); }
    else if (d.put[i] > 0 || d.last[i]) this.betTag(ctx, p.x, ty + 33, i);
    ctx.restore();
  }

  /** "in 120 · Raised 40": what a seat has put in this hand, and its last move. */
  betTag(ctx, x, y, i) {
    const d = this.disp;
    const t = [d.put[i] ? `in ${fmt(d.put[i])}` : '', d.last[i]].filter(Boolean).join(' · ');
    if (!t) return;
    ctx.font = `800 ${clamp(this.W * 0.029, 10, 12)}px ${FONT}`;
    const w = Math.min(ctx.measureText(t).width + 14, this.W * 0.42);
    const bx = clamp(x, w / 2 + 4, this.W - w / 2 - 4);
    ctx.fillStyle = 'rgba(20,0,8,0.6)'; roundRect(ctx, bx - w / 2, y - 9, w, 18, 9); ctx.fill();
    ctx.fillStyle = /Raised|SHOW|Side/.test(d.last[i]) ? '#ffd45e' : '#f4e3ea';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, t, bx, y + 1, w - 10, clamp(this.W * 0.029, 10, 12), `800 {s}px ${FONT}`);
  }

  drawMine(ctx, now) {
    const d = this.disp, p = this.seats[0], s = this.sim;
    const cards = s.h.cards[0], folded = d.folded[0];
    const cw = this.cw, ch = this.ch;
    ctx.save();
    ctx.globalAlpha = folded ? 0.4 : 1;
    const peeked = d.seen[0];
    for (let k = 0; k < 3; k++) {
      const delay = (k + 9) / 12;
      const t = clamp((d.dealt - delay * 0.55) / 0.45, 0, 1);
      if (t <= 0) continue;
      const e = ease.outCubic(t);
      const x = lerp(this.pot.x, p.x + (k - 1) * cw * 0.78, e), y = lerp(this.pot.y, p.y - ch * 0.1 - (peeked && d.flip[k] > 0.5 ? 6 : 0), e);
      const rot = (k - 1) * 0.09;
      const f = peeked || d.reveal[0] ? d.flip[k] : 0;
      // flip: shrink horizontally to 0 then show the other face
      const sx = Math.abs(Math.cos(f * Math.PI));
      ctx.save(); ctx.translate(x, y); ctx.scale(Math.max(0.02, sx), 1); ctx.translate(-x, -y);
      if (f > 0.5) this.cardFace(ctx, x, y, cw, cards[k], rot, d.winner === 0);
      else this.cardBack(ctx, x, y, cw, rot);
      ctx.restore();
    }
    // hand name + strength meter once you've peeked
    const by = p.y + ch * 0.78;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (peeked && d.flip[2] >= 1 && !folded) {
      const h = evalHand(cards), st = strength(cards);
      ctx.font = `900 ${clamp(this.W * 0.04, 13, 17)}px ${FONT}`; ctx.fillStyle = '#ffe9a8'; ctx.strokeStyle = 'rgba(30,0,10,0.8)'; ctx.lineWidth = 4;
      ctx.strokeText(h.name, p.x, by); ctx.fillText(h.name, p.x, by);
      const bw = Math.min(150, this.W * 0.4);
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; roundRect(ctx, p.x - bw / 2, by + 11, bw, 7, 3.5); ctx.fill();
      const gr = ctx.createLinearGradient(p.x - bw / 2, 0, p.x + bw / 2, 0); gr.addColorStop(0, '#ff6b81'); gr.addColorStop(0.5, '#ffd45e'); gr.addColorStop(1, '#7cff9b');
      ctx.fillStyle = gr; roundRect(ctx, p.x - bw / 2, by + 11, Math.max(7, bw * st), 7, 3.5); ctx.fill();
    } else if (!peeked && !folded && s.h.phase === 'bet' && d.dealt >= 1) {
      ctx.font = `800 ${clamp(this.W * 0.036, 12, 15)}px ${FONT}`; ctx.fillStyle = '#ffe9a8'; ctx.strokeStyle = 'rgba(30,0,10,0.8)'; ctx.lineWidth = 3;
      const t = '🙈 BLIND · tap cards to peek';
      ctx.strokeText(t, p.x, by); ctx.fillText(t, p.x, by);
    }
    if (folded) { ctx.font = `900 ${clamp(this.W * 0.06, 20, 28)}px ${FONT}`; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(30,0,10,0.8)'; ctx.lineWidth = 5; ctx.strokeText('PACKED', p.x, p.y); ctx.fillText('PACKED', p.x, p.y); }
    // my chip count, what I've put in and my last move
    ctx.globalAlpha = 1;
    {
      const t = [`🧑 You · ${fmt(d.chips[0])} chips`, d.put[0] ? `in ${fmt(d.put[0])}` : ''].filter(Boolean).join(' · ');
      ctx.font = `800 ${clamp(this.W * 0.032, 11, 13)}px ${FONT}`; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(30,0,10,0.85)'; ctx.lineWidth = 3;
      ctx.strokeText(t, p.x, this.H - 9); ctx.fillText(t, p.x, this.H - 9);
    }
    if (d.turn === 0 && s.h.phase === 'bet' && !this.queue.length) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 160);
      ctx.fillStyle = `rgba(255,214,94,${0.7 + pulse * 0.3})`; ctx.font = `900 ${clamp(this.W * 0.04, 13, 17)}px ${FONT}`;
      ctx.strokeText('YOUR TURN', p.x, p.y - ch * 0.78); ctx.fillText('YOUR TURN', p.x, p.y - ch * 0.78);
    }
    ctx.restore();
  }

  drawBubble(ctx, i, now) {
    const b = this.bubbles[i];
    if (!b) return;
    const t = (now - b.t0) / b.ms;
    if (t > 1) { this.bubbles[i] = null; return; }
    const p = this.seats[i];
    const a = t < 0.1 ? t / 0.1 : t > 0.8 ? (1 - t) / 0.2 : 1;
    const s = t < 0.12 ? ease.outBack(t / 0.12) : 1;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `900 ${clamp(this.W * 0.04, 13, 17)}px ${FONT}`;
    const w = ctx.measureText(b.text).width + 20, h = 28;
    const bx = clamp(p.x, w / 2 + 6, this.W - w / 2 - 6);
    const by = i === 0 ? p.y - this.ch * 0.95 : p.y - 46;
    ctx.translate(bx, by); ctx.scale(s, s);
    ctx.fillStyle = b.hot ? '#ffd45e' : '#fff'; roundRect(ctx, -w / 2, -h / 2, w, h, 14); ctx.fill();
    ctx.fillStyle = b.hot ? '#6b2400' : '#2a1020'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(b.text, 0, 1);
    ctx.restore();
  }

  drawBanner(ctx, now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / b.dur;
    if (t > 1) { this.banner = null; return; }
    const a = t < 0.1 ? t / 0.1 : t > 0.85 ? (1 - t) / 0.15 : 1;
    const s = t < 0.15 ? ease.outBack(t / 0.15) : 1;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(this.W / 2, this.pot.y + 20); ctx.scale(s, s);
    const w = Math.min(this.W - 20, 360), h = b.sub ? 74 : 54;
    ctx.fillStyle = b.good ? 'rgba(20,90,50,0.92)' : 'rgba(30,8,20,0.9)';
    roundRect(ctx, -w / 2, -h / 2, w, h, 18); ctx.fill();
    ctx.strokeStyle = b.good ? '#7cff9b' : '#ffd45e'; ctx.lineWidth = 3; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.font = `900 ${clamp(this.W * 0.06, 18, 26)}px ${FONT}`;
    fitText(ctx, b.text, 0, b.sub ? -14 : 0, w - 24, clamp(this.W * 0.06, 18, 26), `900 {s}px ${FONT}`);
    if (b.sub) { ctx.fillStyle = '#ffe9a8'; fitText(ctx, b.sub, 0, 16, w - 24, 14, `700 {s}px ${FONT}`); }
    ctx.restore();
  }
}

function sim_ref(view) { return view.sim; }

export function hud(sim) {
  const c = sim.dispChips ? sim.dispChips[0] : sim.chips[0];
  return [
    { label: 'Score', value: fmt(c), big: true },
    { label: 'Hand', value: `${Math.min(HANDS, sim.handNo + (sim.h?.phase === 'bet' ? 1 : 0))}/${HANDS}` },
    { label: 'Wins', value: `🏆 ${sim.wins}` },
    { label: 'Boot', value: fmt(sim.boot) },
  ];
}

export const HOW = `<div class="tip">🎴 Everyone gets <b>3 cards</b>. Bet each round to stay in – the best hand wins the pot. Fold with <b>Pack</b> when it gets too rich.</div>
<div class="tip">🙈 <b>Blind or seen?</b> Play without looking and every bet costs half – a blind win pays a <b>bonus</b>. Tap your cards (or 👀) to peek; then you pay double.</div>
<div class="tip">⬆️ <b>Raise</b> doubles the stake. <b>Show</b> (two left) turns both hands over – a tie goes against whoever asked, and a seen player can't call a blind one.</div>
<div class="tip">🤝 <b>Side show</b> (three or more left, both seen): ask the player before you to compare privately – the weaker hand packs. They can refuse.</div>
<div class="tip">💰 When the pot reaches <b>32 boots</b> every hand still in is shown.</div>
<div class="tip">🏅 Best to worst: <b>Trail</b> (three of a kind) · <b>Pure sequence</b> (run, same suit) · <b>Sequence</b> (run) · <b>Colour</b> (flush) · <b>Pair</b> · <b>High card</b>. A‑K‑Q is the top run, A‑2‑3 the second best.</div>
<div class="tip">🏁 ${HANDS} hands from 2,000 chips while the boot climbs (10 → 20 → 40). Your final chips are your score. 💡 Hint shows your odds.</div>`;
