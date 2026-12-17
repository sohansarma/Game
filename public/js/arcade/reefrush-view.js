// Reef Rush table: a deep-sea tabletop, your hand fanned along the bottom,
// three opponents above, the draw and discard piles in the middle with a
// colour ring and a spinning direction arrow. The engine has already played
// the bots; this replays its events with timing, flying cards and bubbles.
import { PLAYERS, CARDS, COLOUR_HEX, COLOURS, VALUES, ROUNDS, label, isWild } from './reefrush.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const DELAY = { deal: 1000, play: 760, draw: 640, penalty: 1000, skip: 650, reverse: 650, rush: 760, caught: 1000, colour: 350, win: 2300 };

/** Your hand as shown: by colour, then number, wilds at the end. */
const sortHand = (h) => h.slice().sort((a, b) => {
  const A = CARDS[a], B = CARDS[b];
  return (A.c < 0 ? 9 : A.c) - (B.c < 0 ? 9 : B.c) || A.v - B.v || a - b;
});

export default class ReefRushView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.flying = [];
    this.bubbles = [null, null, null, null];
    this.queue = [];
    this.nextN = 0;
    this.wait = 0;
    this.destroyed = false;
    this.overSent = false;
    this.banner = null;
    this.rush = false;       // RUSH! armed for your next play
    this.picking = null;     // a wild waiting for its colour
    this.spin = 0;
    this.disp = { hand: sim.hands[0].slice(), counts: [7, 7, 7, 7], top: sim.top(), colour: sim.colour, dir: 1, cur: -1, drawLeft: sim.pile.length, exposed: -1, flash: 0 };
    sim.dispScore = sim.points;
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
    clearTimeout(this.rushTimer);
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
  }

  resize() {
    const { W, H: FH, dpr } = fitCanvas(this.canvas);
    // full-screen: the sea table runs under the HUD and the buttons; seats stay between them
    const ins = playInsets(this.canvas, 82); // the action dock is a fixed 76 px (style.css)
    const H = FH - ins.top - ins.bottom;
    this.W = W; this.H = H; this.FH = FH; this.T = ins.top; this.dpr = dpr;
    this.cw = clamp(Math.min(W * 0.17, H * 0.11), 50, 70);
    this.ch = this.cw * 1.45;
    this.centre = { x: W / 2, y: H * 0.46 };
    this.drawPile = { x: W / 2 - this.cw * 0.95, y: H * 0.46 };
    this.discardPile = { x: W / 2 + this.cw * 0.55, y: H * 0.46 };
    this.seats = [{ x: W / 2, y: H - this.ch * 0.5 - 30 }, { x: W * 0.15, y: H * 0.22 }, { x: W * 0.5, y: H * 0.1 }, { x: W * 0.85, y: H * 0.22 }];
  }

  // ------------------------------------------------------------ events
  pull() {
    const evs = this.sim.events.filter((e) => e.seq >= this.nextN);
    if (!evs.length) return;
    this.nextN = evs[evs.length - 1].seq + 1;
    this.queue.push(...evs);
  }

  fly(from, to, card, delay = 0, dur = 420, face = true) {
    if (this.reduced) return;
    this.flying.push({ from: { ...from }, to: { ...to }, card, t0: performance.now() + delay, dur, face });
  }

  handSlot(id) {
    const i = this.disp.hand.indexOf(id);
    const lay = this.handLayout(this.disp.hand.length);
    return i >= 0 ? { x: lay.x0 + i * lay.step, y: this.seats[0].y } : this.seats[0];
  }

  bubble(p, text, ms = 1000, hot = false) { this.bubbles[p] = { text, t0: performance.now(), ms, hot }; }

  playEvent(e) {
    const d = this.disp, P = this.seats;
    const sync = () => { d.counts = e.counts.slice(); d.drawLeft = e.drawLeft; d.dir = e.dir; d.cur = e.cur; d.exposed = e.exposed === this.justCaught ? -1 : e.exposed; d.pending = e.pending || 0; };
    if (e.t === 'deal') {
      d.left = null; d.each = null; this.justCaught = -1;
      sync(); d.hand = sortHand(e.hand); d.top = e.top; d.colour = e.colour; d.flash = 1;
      this.banner = { text: `Round ${this.sim.round + (this.sim.phase === 'result' ? 0 : 1)} of ${ROUNDS}`, sub: 'Be first to empty your hand', t0: performance.now(), dur: 1500 };
      sfx.shuffle();
      for (let p = 0; p < 4; p++) for (let k = 0; k < 4; k++) this.fly(this.drawPile, P[p], null, k * 55 + p * 70, 380, false);
    } else if (e.t === 'play') {
      this.lastPlayer = e.p;
      const from = e.p === 0 ? this.handSlot(e.card) : P[e.p];
      d.hand = sortHand(e.hand); d.counts = e.counts.slice(); d.drawLeft = e.drawLeft;
      if (e.p === 0) this.rush = false;
      this.fly(from, this.discardPile, e.card, 0, 380);
      setTimeout(() => { if (this.destroyed) return; d.top = e.top; d.colour = e.colour; d.flash = 1; sfx.card(e.p === 0 ? 0 : (e.p - 2) * 0.4); this.fx.ring(this.discardPile.x, this.discardPile.y, COLOUR_HEX[e.colour] || '#fff', 26); }, this.reduced ? 0 : 340);
      d.cur = e.cur; d.dir = e.dir; d.exposed = e.exposed === this.justCaught ? -1 : e.exposed;
      if (e.p === this.justCaught) this.justCaught = -1;
      if (CARDS[e.card].v === VALUES.WILD4) { sfx.special(); this.shake.kick(0.6); }
    } else if (e.t === 'colour') {
      d.colour = e.colour; d.flash = 1;
      this.bubble(this.lastPlayer || 0, `${COLOURS[e.colour]}!`, 900, true);
    } else if (e.t === 'skip') {
      this.bubble(e.p, '⊘ Skipped!', 900, true); sfx.bad(); sync();
    } else if (e.t === 'reverse') {
      d.dir = e.dir; sfx.swap(); this.banner = { text: '⇄ Reverse!', t0: performance.now(), dur: 700 }; this.shake.kick(0.3);
    } else if (e.t === 'penalty') {
      d.hand = sortHand(e.hand); d.counts = e.counts.slice(); d.drawLeft = e.drawLeft;
      d.pending = 0;
      for (let k = 0; k < e.cnt; k++) this.fly(this.drawPile, P[e.p], e.got ? e.got[k] : null, k * 110, 380, !!e.got);
      this.bubble(e.p, `+${e.cnt} cards 😱`, 1000, true);
      if (e.cnt >= 6) { this.shake.kick(0.8); this.banner = { text: `😱 +${e.cnt}!`, sub: `${e.p === 0 ? 'You take' : `${PLAYERS[e.p].name} takes`} the whole stack`, t0: performance.now(), dur: 1100 }; }
      sfx.bad(); if (e.p === 0) haptic([30, 30]);
    } else if (e.t === 'stack') {
      d.pending = e.cnt; d.cur = e.cur;
      this.bubble(e.p, e.cnt > 4 ? `🔥 +${e.cnt} stack!` : `+${e.cnt} incoming!`, 1000, true);
      if (e.cnt > 4) { sfx.special(); this.shake.kick(0.5); } else sfx.bad();
      if (e.p === 0) haptic([20, 20]);
    } else if (e.t === 'draw') {
      d.hand = sortHand(e.hand); d.counts = e.counts.slice(); d.drawLeft = e.drawLeft; d.cur = e.cur;
      if (e.cnt) this.fly(this.drawPile, P[e.p], e.got ? e.got[0] : null, 0, 360, !!e.got);
      if (e.p !== 0) this.bubble(e.p, 'Draws 1', 700);
      sfx.flip();
    } else if (e.t === 'rush') {
      this.bubble(e.p, '📣 RUSH!', 1100, true);
      sfx.special(); this.fx.stars(P[e.p].x, P[e.p].y, 10, 50);
      if (e.p === 0) { sfx.coin(); haptic(25); }
    } else if (e.t === 'caught') {
      d.hand = sortHand(e.hand); d.counts = e.counts.slice(); d.drawLeft = e.drawLeft; d.exposed = e.exposed === this.justCaught ? -1 : e.exposed;
      const n = e.got ? e.got.length : e.cnt || 2;
      for (let k = 0; k < n; k++) this.fly(this.drawPile, P[e.p], e.got ? e.got[k] : null, k * 110, 380, !!e.got);
      this.bubble(e.p, e.p === 0 ? '🚨 Caught! +2' : '🚨 Gotcha! +2', 1100, true);
      if (e.by !== 0 && e.p === 0) this.bubble(e.by, 'Forgot RUSH! 😏', 1100);
      sfx.bluff(); this.shake.kick(0.7);
      if (e.p !== 0) { sfx.win(); haptic(30); }
    } else if (e.t === 'win') {
      d.counts = e.counts.slice(); sync();
      d.left = e.left; d.each = e.each;
      const you = e.winner === 0;
      this.sim.dispScore = this.sim.points;
      this.banner = {
        text: you ? `🎉 You win the round!` : `${PLAYERS[e.winner].icon} ${PLAYERS[e.winner].name} wins the round`,
        sub: (you ? `+${e.gained} points from their hands` : [e.place ? `+${e.place} runner-up` : '', e.loss ? `−${e.loss} for the cards left in your hand` : ''].filter(Boolean).join(' · ') || 'No points this round') + (e.sweep ? ` · 🧹 clean sweep +${e.sweep}` : ''),
        t0: performance.now(), dur: 2200, good: you,
      };
      if (you) { sfx.win(); haptic([20, 40, 20]); if (!this.reduced) this.fx.confetti(this.W, this.H, 110); sfx.fanfare(Math.min(6, 3 + Math.floor(e.gained / 40))); }
      else sfx.lose();
    }
    this.hooks.onChange?.(this.sim);
    this._ck = '';
    this.renderControls();
  }

  // ------------------------------------------------------------ input
  get myTurn() { const s = this.sim; return !this.rushWin && !this.queue.length && this.wait <= 0 && !s.over && s.phase !== 'result' && s.cur === 0; }
  get readyForNext() { const s = this.sim; return !this.queue.length && this.wait <= 0 && s.phase === 'result' && !s.over; }

  handLayout(n) {
    const w = this.W, cw = this.cw;
    const step = clamp((w - 28 - cw) / Math.max(1, n - 1), 14, cw * 0.78);
    const total = step * (n - 1);
    return { step, x0: w / 2 - total / 2 };
  }

  tap(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top - this.T;
    if (!this.myTurn) { if (this.queue.length && !this.rushWin) { this.fast = true; this.wait = Math.min(this.wait, 60); } return; }
    const s = this.sim;
    // draw pile
    if (Math.abs(x - this.drawPile.x) < this.cw * 0.6 && Math.abs(y - this.drawPile.y) < this.ch * 0.6) { this.doDraw(); return; }
    const hand = this.disp.hand, lay = this.handLayout(hand.length), py = this.seats[0].y;
    for (let i = hand.length - 1; i >= 0; i--) {
      const cx = lay.x0 + i * lay.step;
      const lift = s.playable(hand[i], 0) && (s.phase !== 'drawn' || hand[i] === s.drawn) ? -14 : 0;
      if (Math.abs(x - cx) <= this.cw / 2 && Math.abs(y - (py + lift)) <= this.ch / 2) { this.doPlay(hand[i]); return; } // the top-most card under your finger
    }
  }

  doPlay(id) {
    const s = this.sim;
    if (!this.myTurn) return;
    if (!s.playable(id, 0) || (s.phase === 'drawn' && id !== s.drawn)) { sfx.bad(); this.bubble(0, "Can't play that", 700); return; }
    if (isWild(id)) { this.picking = id; this._ck = ''; this.renderControls(); sfx.tap(); return; }
    this.commit(id, 0);
  }
  commit(id, colour) {
    const s = this.sim;
    this.picking = null;
    // second-to-last card and RUSH not armed: a short window to shout it
    if (this.disp.hand.length === 2 && !this.rush) {
      this.rushWin = { id, colour, t0: performance.now() };
      clearTimeout(this.rushTimer);
      this.rushTimer = setTimeout(() => this.finishRush(false), 1300);
      sfx.tap(); haptic(15);
      this._ck = ''; this.renderControls();
      return;
    }
    if (!s.play(id, colour, this.rush)) { sfx.bad(); return; }
    this.rush = false;
    this.pull();
  }
  finishRush(shout) {
    const w = this.rushWin;
    if (!w || this.destroyed) return;
    this.rushWin = null;
    clearTimeout(this.rushTimer);
    if (!this.sim.play(w.id, w.colour, shout)) { sfx.bad(); this._ck = ''; this.renderControls(); return; }
    this.rush = false;
    this.pull();
  }
  doDraw() {
    if (!this.myTurn || this.sim.phase !== 'turn') return;
    if (!this.sim.draw()) return;
    sfx.tap();
    this.pull();
  }
  doKeep() { if (this.myTurn && this.sim.keep()) this.pull(); }
  doCatch() {
    const p = this.disp.exposed;
    if (!this.sim.catchRush()) { this.disp.exposed = -1; this._ck = ''; this.renderControls(); return; }
    // show the catch right now, ahead of any bot moves still animating
    this.justCaught = p;
    this.disp.exposed = -1;
    const evs = this.sim.events.filter((e) => e.seq >= this.nextN);
    this.nextN = evs.length ? evs[evs.length - 1].seq + 1 : this.nextN;
    const caught = evs.filter((e) => e.t === 'caught'), rest = evs.filter((e) => e.t !== 'caught');
    this.queue.unshift(...caught); this.queue.push(...rest);
    this.wait = 0;
    this._ck = ''; this.renderControls();
  }
  nextRound() { if (this.readyForNext) { this.sim.nextRound(); this.pull(); } }

  renderControls() {
    if (this.destroyed) return;
    const s = this.sim, d = this.disp;
    const can = (id) => s.playable(id, 0);
    const key = [this.myTurn, !!this.rushWin, d.pending, this.readyForNext, s.phase, this.rush, !!this.picking, d.hand.length, d.exposed, this.queue.length ? 1 : 0].join('|');
    if (key === this._ck) return;
    this._ck = key;
    let html = '';
    if (this.rushWin) {
      html = `<div class="rr-row"><button class="btn green rr-main rr-rush pulse" data-a="shout">📣 RUSH!</button></div><div class="rr-note">One card left – shout it, quick!</div>`;
    } else if (this.picking) {
      html = `<div class="rr-pick"><div class="rr-note">🌈 Pick a colour</div><div class="rr-row">${COLOURS.map((n, c) => `<button class="rr-col" data-col="${c}" style="background:${COLOUR_HEX[c]}" aria-label="${n}"></button>`).join('')}</div>
        <div class="rr-row"><button class="btn ghost rr-s" data-a="cancel">Back</button></div></div>`;
    } else if (this.readyForNext) {
      html = `<div class="rr-row"><button class="btn green rr-main" data-a="next">Next round ▶</button></div><div class="rr-note">${s.result.winner === 0 ? `+${s.result.gained} points` : (s.result.gained >= 0 ? `+${s.result.gained}` : `${s.result.gained}`) + ' this round'} · ${s.points} total</div>`;
    } else if (this.myTurn) {
      const ps = d.hand.some((id) => can(id) && (s.phase !== 'drawn' || id === s.drawn));
      const rushNeeded = d.hand.length === 2;
      html = `<div class="rr-row">
        ${s.phase === 'drawn' ? '<button class="btn ghost rr-b" data-a="keep">Keep it</button>' : s.pending ? `<button class="btn ${ps ? 'ghost' : 'green'} rr-b" data-a="draw">😱 Take +${s.pending}</button>` : `<button class="btn ${ps ? 'ghost' : 'green'} rr-b" data-a="draw">🂠 Draw${ps ? '' : ' (no play)'}</button>`}
        ${rushNeeded ? `<button class="btn ${this.rush ? 'green' : 'blue'} rr-b rr-rush ${this.rush ? 'on' : 'pulse'}" data-a="rush">📣 RUSH!${this.rush ? ' ✓' : ''}</button>` : ''}
        ${d.exposed >= 0 ? `<button class="btn rr-b rr-catch pulse" data-a="catch">🚨 Catch ${PLAYERS[d.exposed].name}!</button>` : ''}
      </div><div class="rr-note">${s.pending ? (ps ? `+${s.pending} coming at you – stack yours to pass it on!` : `+${s.pending} stack – nothing to stack, take them`) : s.phase === 'drawn' ? 'You drew a playable card – tap it, or keep it' : rushNeeded ? 'Two cards left – shout RUSH! as you play' : ps ? 'Tap a lit card to play it' : 'Nothing fits – draw a card'}</div>`;
    } else {
      html = `<div class="rr-note">${d.exposed >= 0 ? '' : this.queue.length || this.wait > 0 ? (this.fast ? '⏩' : 'Tap the table to hurry them along ⏩') : s.phase === 'turn' && s.cur !== 0 ? `${PLAYERS[s.cur].icon} ${PLAYERS[s.cur].name} is thinking…` : ''}</div>
      ${d.exposed >= 0 ? `<div class="rr-row"><button class="btn rr-b rr-catch pulse" data-a="catch">🚨 Catch ${PLAYERS[d.exposed].name}!</button></div>` : ''}`;
    }
    this.controls.innerHTML = `<div class="rr-controls">${html}</div>`;
    for (const b of this.controls.querySelectorAll('[data-a],[data-col]')) {
      b.onclick = () => {
        if (b.dataset.col !== undefined) return this.commit(this.picking, Number(b.dataset.col));
        const a = b.dataset.a;
        if (a === 'draw') this.doDraw();
        else if (a === 'keep') this.doKeep();
        else if (a === 'rush') { this.rush = !this.rush; sfx.tap(); this._ck = ''; this.renderControls(); }
        else if (a === 'catch') this.doCatch();
        else if (a === 'shout') this.finishRush(true);
        else if (a === 'next') this.nextRound();
        else if (a === 'cancel') { this.picking = null; this._ck = ''; this.renderControls(); }
      };
    }
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.spin += dt * this.disp.dir * 1.2;
    this.disp.flash = Math.max(0, this.disp.flash - dt * 2);
    if (this.wait > 0) this.wait -= dt * 1000;
    if (this.wait <= 0 && this.queue.length) {
      const e = this.queue.shift();
      this.playEvent(e);
      this.wait = this.reduced ? Math.min(220, DELAY[e.t] || 400) : DELAY[e.t] || 500;
      if (this.fast && e.t !== 'win') this.wait = Math.min(this.wait, 140);
      if (!this.queue.length) this.fast = false; // back to normal speed once it's your move
      if (e.t === 'win' && this.sim.over && !this.overSent) {
        this.overSent = true;
        setTimeout(() => !this.destroyed && this.hooks.onOver?.(this.sim), this.reduced ? 600 : 2400);
      }
    } else if (!this.queue.length && this.wait <= 0 && this.sim.over && !this.overSent) {
      this.overSent = true;
      this.hooks.onOver?.(this.sim);
    }
    if (this.wait <= 0 && !this.queue.length && this._idleKey !== `${this.sim.cur}|${this.sim.phase}|${this.sim.round}|${this.disp.hand.length}`) {
      this._idleKey = `${this.sim.cur}|${this.sim.phase}|${this.sim.round}|${this.disp.hand.length}`;
      this._ck = '';
      if (this.sim.cur === 0 && this.sim.phase !== 'result') { sfx.tap(); haptic(10); }
    }
    this.renderControls();
    this.fx.update(dt);
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ drawing
  card(ctx, id, x, y, w, { rot = 0, dim = false, glow = false, face = true } = {}) {
    const h = w * 1.45;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; roundRect(ctx, -w / 2 + 2, -h / 2 + 4, w, h, w * 0.14); ctx.fill();
    if (glow) { ctx.shadowColor = '#fff7b0'; ctx.shadowBlur = 16; }
    ctx.fillStyle = '#fffdf6'; roundRect(ctx, -w / 2, -h / 2, w, h, w * 0.14); ctx.fill();
    ctx.shadowBlur = 0;
    if (!face || id === null || id === undefined) {
      ctx.fillStyle = '#16264f'; roundRect(ctx, -w / 2 + w * 0.06, -h / 2 + w * 0.06, w - w * 0.12, h - w * 0.12, w * 0.1); ctx.fill();
      const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); g.addColorStop(0, '#ff5c6c'); g.addColorStop(0.33, '#ffc933'); g.addColorStop(0.66, '#37c978'); g.addColorStop(1, '#3d93ff');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.32, h * 0.3, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `900 ${w * 0.28}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('RR', 0, 1);
    } else {
      const c = CARDS[id];
      const hex = c.c >= 0 ? COLOUR_HEX[c.c] : '#20222e';
      ctx.fillStyle = hex; roundRect(ctx, -w / 2 + w * 0.06, -h / 2 + w * 0.06, w - w * 0.12, h - w * 0.12, w * 0.1); ctx.fill();
      if (c.c < 0) { // wild: four coloured quarters
        ctx.save(); roundRect(ctx, -w / 2 + w * 0.06, -h / 2 + w * 0.06, w - w * 0.12, h - w * 0.12, w * 0.1); ctx.clip();
        COLOUR_HEX.forEach((hx, k) => { ctx.fillStyle = hx; ctx.fillRect(k % 2 ? 0 : -w / 2, k < 2 ? -h / 2 : 0, w / 2, h / 2); });
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.93)'; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.3, h * 0.31, -0.45, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c.c >= 0 ? hex : '#20222e'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${w * (label(id).length > 1 ? 0.36 : 0.48)}px ${FONT}`; ctx.fillText(label(id), 0, 2);
      ctx.fillStyle = '#fff'; ctx.font = `900 ${w * 0.2}px ${FONT}`;
      ctx.fillText(label(id), -w * 0.3, -h * 0.36); ctx.fillText(label(id), w * 0.3, h * 0.36);
    }
    if (dim) { ctx.fillStyle = 'rgba(10,15,40,0.5)'; roundRect(ctx, -w / 2, -h / 2, w, h, w * 0.14); ctx.fill(); }
    ctx.restore();
  }

  draw(now, dt) {
    const { ctx, W, H, dpr } = this, d = this.disp, s = this.sim;
    const { T, FH } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, dpr * T);
    ctx.clearRect(0, -T, W, FH);
    ctx.save();
    this.shake.apply(ctx, dt, 9);
    // table
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, Math.max(W, FH) * 0.75);
    g.addColorStop(0, '#1f5fa8'); g.addColorStop(0.55, '#14407c'); g.addColorStop(1, '#0a1f42');
    ctx.fillStyle = g; ctx.fillRect(-20, -T - 20, W + 40, FH + 40);
    ctx.globalAlpha = 0.07; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
    for (let y = 14 - T; y < FH - T; y += 26) { ctx.beginPath(); for (let x = 0; x <= W; x += 10) ctx.lineTo(x, y + Math.sin(x / 22 + now / 900 + y) * 3); ctx.stroke(); }
    ctx.globalAlpha = 1;
    // colour ring around the discard pile + spinning direction arrows
    const col = COLOUR_HEX[d.colour] || '#fff';
    const c = this.centre, R = this.cw * 1.55;
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.shadowColor = col; ctx.shadowBlur = 22 + d.flash * 24;
    ctx.strokeStyle = col; ctx.lineWidth = 6 + d.flash * 5; ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0; ctx.globalAlpha = 0.55; ctx.fillStyle = '#fff';
    for (let k = 0; k < 4; k++) {
      const a = this.spin + k * Math.PI / 2;
      ctx.save(); ctx.rotate(a); ctx.translate(R, 0); ctx.rotate(d.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(8, 5); ctx.lineTo(-8, 5); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    ctx.restore();
    // piles
    const pile = Math.min(5, Math.ceil(d.drawLeft / 12));
    for (let k = pile; k >= 0; k--) this.card(ctx, null, this.drawPile.x - k * 0.6, this.drawPile.y - k * 1.4, this.cw * 0.86, { face: false });
    ctx.fillStyle = '#fff'; ctx.font = `800 12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(`${d.drawLeft} left`, this.drawPile.x, this.drawPile.y + this.cw * 0.86 * 0.72 + 14);
    if (this.myTurn && s.phase === 'turn') { const pulse = 0.5 + 0.5 * Math.sin(now / 200); ctx.strokeStyle = `rgba(255,255,255,${0.35 + pulse * 0.4})`; ctx.lineWidth = 2; roundRect(ctx, this.drawPile.x - this.cw * 0.46, this.drawPile.y - this.cw * 0.66, this.cw * 0.92, this.cw * 1.32, 10); ctx.stroke(); }
    if (d.top !== undefined) this.card(ctx, d.top, this.discardPile.x, this.discardPile.y, this.cw, { rot: 0.05 });
    // opponents
    for (let p = 1; p < 4; p++) this.drawOpponent(ctx, p, now);
    this.drawHand(ctx, now);
    // flying cards
    this.flying = this.flying.filter((f) => now < f.t0 + f.dur + 30);
    for (const f of this.flying) {
      const t = (now - f.t0) / f.dur;
      if (t < 0) continue;
      const e = ease.outCubic(clamp(t, 0, 1));
      this.card(ctx, f.card, lerp(f.from.x, f.to.x, e), lerp(f.from.y, f.to.y, e) - Math.sin(e * Math.PI) * 22, lerp(this.cw, this.cw * 0.9, e), { face: f.face, rot: (1 - e) * 0.25 });
    }
    for (let p = 0; p < 4; p++) this.drawBubble(ctx, p, now);
    this.fx.draw(ctx);
    this.drawBanner(ctx, now);
    ctx.restore();
  }

  drawOpponent(ctx, p, now) {
    const d = this.disp, P = PLAYERS[p], pos = this.seats[p];
    const n = d.counts[p], active = d.cur === p && !this.queue.length;
    const pulse = active ? 0.5 + 0.5 * Math.sin(now / 160) : 0;
    const r = clamp(this.W * 0.055, 19, 26);
    // fan of backs – turned face up at the end of a round
    const left = d.left?.[p];
    const show = Math.min(left ? left.length : n, 8), w = this.cw * (left ? 0.56 : 0.5);
    for (let k = 0; k < show; k++) {
      const a = (k - (show - 1) / 2) * 0.11;
      this.card(ctx, left ? left[k] : null, pos.x + (k - (show - 1) / 2) * w * (left ? 0.42 : 0.36), pos.y + r + w * 0.5 + Math.abs(k - (show - 1) / 2) * 1.5, w, { face: !!left, rot: a });
    }
    if (left && d.each) {
      const t = left.length ? `${d.each[p]} pts` : 'OUT! 🏆';
      ctx.font = `900 ${clamp(this.W * 0.034, 12, 14)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = left.length ? '#ffd45e' : '#7cff9b'; ctx.strokeStyle = 'rgba(0,10,30,0.85)'; ctx.lineWidth = 3;
      const ty = pos.y + r + w * 1.45 + 10;
      ctx.strokeText(t, pos.x, ty); ctx.fillText(t, pos.x, ty);
    }
    if (active) { ctx.strokeStyle = `rgba(255,214,94,${0.5 + pulse * 0.5})`; ctx.lineWidth = 3 + pulse * 2; ctx.beginPath(); ctx.arc(pos.x, pos.y, r + 5 + pulse * 3, 0, Math.PI * 2); ctx.stroke(); }
    const g = ctx.createRadialGradient(pos.x - r * 0.3, pos.y - r * 0.3, 2, pos.x, pos.y, r);
    g.addColorStop(0, `hsl(${P.hue} 70% 62%)`); g.addColorStop(1, `hsl(${P.hue} 60% 32%)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = d.exposed === p ? '#ff5c6c' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = d.exposed === p ? 4 : 2; ctx.stroke();
    ctx.font = `${r * 1.1}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(P.icon, pos.x, pos.y + 1);
    // count badge
    ctx.fillStyle = n === 1 ? '#ff5c6c' : '#ffd45e'; ctx.beginPath(); ctx.arc(pos.x + r * 0.85, pos.y - r * 0.8, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a1030'; ctx.font = `900 12px ${FONT}`; ctx.fillText(String(n), pos.x + r * 0.85, pos.y - r * 0.8 + 1);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,10,30,0.8)'; ctx.lineWidth = 3; ctx.font = `800 ${clamp(this.W * 0.032, 11, 13)}px ${FONT}`;
    const ny = pos.y - r - 8;
    ctx.strokeText(P.name, pos.x, ny); ctx.fillText(P.name, pos.x, ny);
  }

  drawHand(ctx, now) {
    const s = this.sim, d = this.disp, hand = d.hand, lay = this.handLayout(hand.length), py = this.seats[0].y;
    const mine = this.myTurn;
    for (let i = 0; i < hand.length; i++) {
      const id = hand[i];
      const ok = mine && s.playable(id, 0) && (s.phase !== 'drawn' || id === s.drawn);
      const pulse = ok ? 0.5 + 0.5 * Math.sin(now / 240 + i) : 0;
      this.card(ctx, id, lay.x0 + i * lay.step, py + (ok ? -14 - pulse * 3 : 0), this.cw, { dim: mine && !ok, glow: ok && id === s.drawn });
    }
    ctx.font = `800 ${clamp(this.W * 0.036, 12, 15)}px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,10,30,0.8)'; ctx.lineWidth = 3;
    const txt = `🧑 You · ${hand.length} card${hand.length === 1 ? '' : 's'}`;
    ctx.strokeText(txt, this.W / 2, this.H - 10); ctx.fillText(txt, this.W / 2, this.H - 10);
    if (mine) { const pulse = 0.5 + 0.5 * Math.sin(now / 160); ctx.fillStyle = `rgba(255,214,94,${0.7 + pulse * 0.3})`; ctx.font = `900 ${clamp(this.W * 0.04, 13, 17)}px ${FONT}`; ctx.strokeText('YOUR TURN', this.W / 2, py - this.ch * 0.74); ctx.fillText('YOUR TURN', this.W / 2, py - this.ch * 0.74); }
  }

  drawBubble(ctx, p, now) {
    const b = this.bubbles[p];
    if (!b) return;
    const t = (now - b.t0) / b.ms;
    if (t > 1) { this.bubbles[p] = null; return; }
    const pos = this.seats[p];
    const a = t < 0.1 ? t / 0.1 : t > 0.8 ? (1 - t) / 0.2 : 1, sc = t < 0.12 ? ease.outBack(t / 0.12) : 1;
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = `900 ${clamp(this.W * 0.04, 13, 17)}px ${FONT}`;
    const w = ctx.measureText(b.text).width + 20, h = 28;
    const bx = clamp(pos.x, w / 2 + 6, this.W - w / 2 - 6), by = p === 0 ? pos.y - this.ch * 1.05 : pos.y + 62;
    ctx.translate(bx, by); ctx.scale(sc, sc);
    ctx.fillStyle = b.hot ? '#ffd45e' : '#fff'; roundRect(ctx, -w / 2, -h / 2, w, h, 14); ctx.fill();
    ctx.fillStyle = b.hot ? '#5a2000' : '#14213d'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(b.text, 0, 1);
    ctx.restore();
  }

  drawBanner(ctx, now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / b.dur;
    if (t > 1) { this.banner = null; return; }
    const a = t < 0.1 ? t / 0.1 : t > 0.85 ? (1 - t) / 0.15 : 1, sc = t < 0.15 ? ease.outBack(t / 0.15) : 1;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.W / 2, this.H * 0.56); ctx.scale(sc, sc);
    const w = Math.min(this.W - 20, 340), h = b.sub ? 70 : 50;
    ctx.fillStyle = b.good ? 'rgba(18,90,60,0.94)' : 'rgba(12,24,60,0.92)'; roundRect(ctx, -w / 2, -h / 2, w, h, 18); ctx.fill();
    ctx.strokeStyle = b.good ? '#7cff9b' : '#ffd45e'; ctx.lineWidth = 3; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    fitText(ctx, b.text, 0, b.sub ? -12 : 0, w - 24, clamp(this.W * 0.058, 17, 25), `900 {s}px ${FONT}`);
    if (b.sub) { ctx.fillStyle = '#cfe3ff'; fitText(ctx, b.sub, 0, 16, w - 24, 13, `700 {s}px ${FONT}`); }
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: String(sim.points), big: true },
    { label: 'Round', value: `${Math.min(ROUNDS, sim.round + (sim.phase === 'result' ? 0 : 1))}/${ROUNDS}` },
    { label: 'Won', value: `🏆 ${sim.roundWins}` },
    { label: 'Rushes', value: `📣 ${sim.rushes}` },
  ];
}

export const HOW = `<div class="tip">🌈 Play a card that matches the top card's <b>colour or number</b>. Can't? <b>Draw</b> one – if it fits you may play it. First to empty their hand wins the round.</div>
<div class="tip">⚡ <b>⊘ Skip</b> jumps the next player · <b>⇄ Reverse</b> flips direction · <b>+2</b> makes the next player draw two · <b>W</b> Wild picks any colour · <b>+4</b> Wild draws four – only when you hold nothing in the current colour.</div>
<div class="tip">🔥 <b>Stacking:</b> hit by a +2? Play your own +2 to pass the whole stack on (+4 on +4 too). Nothing to stack? You take them all.</div>
<div class="tip">📣 Playing your second-to-last card? Shout <b>RUSH!</b> – you get a second to tap it. Forget and a bot may catch you for +2. Spot a bot that forgot and hit <b>🚨 Catch</b>.</div>
<div class="tip">🏆 Going out scores the cards in everyone else's hands (numbers = face value, actions = 20, Wilds = 50). When a bot goes out, the cards left in <b>your</b> hand come off your score (never more than half), and the lightest hand left earns +20 runner-up. Win all ${ROUNDS} rounds for a 🧹 +150 sweep.</div>`;
