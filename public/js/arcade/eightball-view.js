// Reef Pool table: a top-down felt table with glossy balls, a ghost-ball aim
// line, a cue that pulls back, spin control, ball-in-hand and animated bot
// shots. The engine has already computed every shot (frames + events); this
// replays them with sound.
import { TW, TH, R, POCKETS, HEAD_Y, FOOT, MAX_RACKS, groupOf, isStripe } from './eightball.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const BALL_COL = ['#f6f3ea', '#ffd23f', '#2f6bff', '#ff4b4b', '#8e44ff', '#ff8a1f', '#22b866', '#9b2335', '#15151c'];
const colOf = (id) => BALL_COL[id > 8 ? id - 8 : id];

export default class EightballView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.destroyed = false;
    this.overSent = false;
    this.nextN = sim.evN;           // events that already happened (a bot break) are shown as the starting position
    this.queue = [];
    this.wait = 0;
    this.playing = null;            // { frames, i, events, side }
    this.drops = [];                // balls falling into pockets
    this.banner = null;
    this.aim = [0, -1];             // unit aim vector
    this.power = 0.7;
    this.spin = [0, 0];             // x: side, y: top(+)/back(-), −1..1
    this.pointer = null;
    this.mode = null;
    this.pull = 0;                  // cue pull-back animation 0..1
    this.hint = '';
    this.disp = { balls: sim.rack.table.balls.map((b) => (b.on ? [b.x, b.y] : null)), cue: true };
    sim.record = true;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.pointerDown(e);
    this.onMove = (e) => this.pointerMove(e);
    this.onUp = (e) => this.pointerUp(e);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.style.touchAction = 'none';
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.banner = { text: `Rack 1 vs ${sim.bot.icon} ${sim.bot.name}`, sub: 'Win a rack to meet a sharper bot', t0: performance.now(), dur: 2000 };
    this.pullEvents();
    this.renderControls();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.sim.record = false;
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    clearInterval(this.nudgeT);
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    // full-screen: the trackers sit under the floating HUD, the table between them and the buttons
    const ins = playInsets(this.canvas, 46);
    this.T = ins.top;
    const top = 56 + ins.top, bottom = 8 + ins.bottom, side = 6;
    this.k = Math.min((W - side * 2) / (TW + 56), (H - top - bottom) / (TH + 56));
    this.ox = W / 2 - (TW * this.k) / 2;
    this.oy = top + (H - top - bottom - TH * this.k) / 2;
  }
  tx(x) { return this.ox + x * this.k; }
  ty(y) { return this.oy + y * this.k; }
  toWorld(e) { const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - this.ox) / this.k, y: (e.clientY - r.top - this.oy) / this.k }; }

  // ------------------------------------------------------------ state helpers
  get rack() { return this.sim.rack; }
  get idle() { return !this.playing && !this.queue.length && this.wait <= 0; }
  get myAim() { return this.idle && this.sim.myTurn && !this.sim.over && this.rack.winner < 0 && !this.rack.inHand; }
  get myPlace() { return this.idle && this.sim.myTurn && !this.sim.over && this.rack.winner < 0 && this.rack.inHand; }
  cueBall() { return this.disp.balls[0] ? { x: this.disp.balls[0][0], y: this.disp.balls[0][1] } : null; }

  pullEvents() {
    const evs = this.sim.events.filter((e) => e.n >= this.nextN);
    if (!evs.length) return;
    this.nextN = evs[evs.length - 1].n + 1;
    this.queue.push(...evs);
  }

  // ------------------------------------------------------------ input
  pointerDown(e) {
    if (this.sim.over || document.querySelector('.modal.open')) return;
    this.pointer = this.toWorld(e);
    if (this.myPlace) { this.mode = 'place'; this.canvas.setPointerCapture?.(e.pointerId); return; }
    if (this.myAim) { this.mode = 'aim'; this.canvas.setPointerCapture?.(e.pointerId); this.aimAt(this.pointer); }
  }
  pointerMove(e) {
    if (!this.mode) return;
    this.pointer = this.toWorld(e);
    if (this.mode === 'aim' && this.myAim) this.aimAt(this.pointer);
  }
  pointerUp(e) {
    if (!this.mode) return;
    const m = this.mode;
    this.mode = null;
    if (m === 'place' && this.myPlace) {
      const p = this.toWorld(e);
      if (this.sim.place(p.x, p.y)) { this.disp.balls[0] = [Math.round(p.x), Math.round(p.y)]; sfx.card(); this.pullEvents(); this.pointer = null; this._ck = ''; this.renderControls(); }
      else { sfx.bad(); this.hint = this.rack.breakShot ? 'Below the line, please' : "Can't place it there"; this.hintAt = p; this.hintT = performance.now(); setTimeout(() => { this.hint = ''; }, 1500); }
    }
  }
  aimAt(p) {
    const c = this.cueBall();
    if (!c) return;
    const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy);
    if (l < 30) return;
    this.aim = [dx / l, dy / l];
  }
  nudge(dir) {
    const a = 0.0022 * dir, [x, y] = this.aim;
    const nx = x * Math.cos(a) - y * Math.sin(a), ny = x * Math.sin(a) + y * Math.cos(a);
    const l = Math.hypot(nx, ny);
    this.aim = [nx / l, ny / l];
  }

  fire() {
    if (!this.myAim) return;
    const [ux, uy] = this.aim;
    const res = this.sim.shoot(Math.round(ux * 10000), Math.round(uy * 10000), Math.max(1, Math.round(this.power * 1000)), Math.round(this.spin[0] * 100), Math.round(this.spin[1] * 100));
    if (!res) { sfx.bad(); return; }
    haptic(15);
    this.pull = 1;
    this.hooks.onChange?.(this.sim);
    this.pullEvents();
    this._ck = '';
    this.renderControls();
  }

  renderControls() {
    if (this.destroyed) return;
    const can = this.myAim;
    const key = [can, this.myPlace, this.idle, this.sim.over, this.sim.pendingNext, this.rack.winner].join('|');
    if (key === this._ck) return;
    this._ck = key;
    if (this.sim.pendingNext && this.idle) {
      const retry = this.rack.winner === 1;
      this.controls.innerHTML = `<div class="pl-controls"><button class="btn green pl-next" data-a="next">${retry ? `Try again vs ${this.sim.bot.icon} ${this.sim.bot.name.split(' ')[0]} ▶` : `Next: ${this.sim.bot.icon} ${this.sim.bot.name.split(' ')[0]} ▶`}</button></div>`;
    } else if (can) {
      this.controls.innerHTML = `<div class="pl-controls">
        <div class="pl-row">
          <button class="btn ghost pl-fine" data-a="left" aria-label="Aim a little left">⟲</button>
          <div class="pl-spinwrap"><div class="pl-spin" aria-label="Cue ball spin: tap to set"><i class="pl-dot"></i></div><small>spin</small></div>
          <button class="btn ghost pl-fine" data-a="right" aria-label="Aim a little right">⟳</button>
          <label class="pl-power"><small>power</small><input type="range" min="4" max="100" value="${Math.round(this.power * 100)}" aria-label="Shot power"></label>
          <button class="btn green pl-shoot" data-a="shoot">SHOOT</button>
        </div></div>`;
      this.wireControls();
    } else if (this.myPlace) {
      this.controls.innerHTML = `<div class="pl-controls"><div class="pl-note">${this.rack.breakShot ? '🎱 Tap below the line to place the cue ball' : '✋ Ball in hand · tap anywhere to place it'}</div></div>`;
    } else {
      this.controls.innerHTML = `<div class="pl-controls"><div class="pl-note">${this.sim.over ? '' : this.playing ? (this.playing.side === 1 ? `${this.sim.bot.icon} ${this.sim.bot.name.split(' ')[0]} is shooting…` : '🎱 …') : this.rack.turn === 1 || this.queue.some((e) => e.side === 1) ? `${this.sim.bot.icon} ${this.sim.bot.name.split(' ')[0]} is lining up…` : '…'}</div></div>`;
    }
    for (const b of this.controls.querySelectorAll('[data-a="next"]')) b.onclick = () => { if (this.sim.nextRack()) { this.pullEvents(); this._ck = ''; this.renderControls(); } };
  }

  wireControls() {
    const c = this.controls;
    const hold = (btn, dir) => {
      const start = (e) => { e.preventDefault(); this.nudge(dir); clearInterval(this.nudgeT); this.nudgeT = setInterval(() => this.nudge(dir), 40); };
      const stop = () => clearInterval(this.nudgeT);
      btn.addEventListener('pointerdown', start); btn.addEventListener('pointerup', stop); btn.addEventListener('pointerleave', stop); btn.addEventListener('pointercancel', stop);
    };
    hold(c.querySelector('[data-a="left"]'), -1); hold(c.querySelector('[data-a="right"]'), 1);
    c.querySelector('[data-a="shoot"]').onclick = () => this.fire();
    const range = c.querySelector('input[type=range]');
    range.oninput = () => { this.power = Number(range.value) / 100; };
    const spin = c.querySelector('.pl-spin'), dot = c.querySelector('.pl-dot');
    const place = () => { dot.style.left = `${50 + this.spin[0] * 36}%`; dot.style.top = `${50 - this.spin[1] * 36}%`; };
    place();
    const set = (e) => {
      const r = spin.getBoundingClientRect();
      let x = ((e.clientX - r.left) / r.width - 0.5) * 2, y = -((e.clientY - r.top) / r.height - 0.5) * 2;
      const l = Math.hypot(x, y); if (l > 0.75) { x *= 0.75 / l; y *= 0.75 / l; }
      this.spin = [Math.abs(x) < 0.12 ? 0 : x, Math.abs(y) < 0.12 ? 0 : y];
      place(); sfx.tap();
    };
    spin.onpointerdown = (e) => { set(e); spin.setPointerCapture?.(e.pointerId); spin.onpointermove = set; };
    spin.onpointerup = () => { spin.onpointermove = null; };
  }

  // ------------------------------------------------------------ events & shot playback
  startEvent(e) {
    const d = this.disp;
    if (e.t === 'rack') {
      d.balls = e.balls.map((b) => (b[2] ? [b[0], b[1]] : null));
      this.banner = { text: e.retry ? `Rematch · ${'❤️'.repeat(e.lives)}` : `Rack ${e.n} of ${MAX_RACKS}`, sub: `${e.bot.icon} ${e.bot.name}${e.breaker === 1 ? ' breaks' : ' · you break'}`, t0: performance.now(), dur: 1800 };
      sfx.shuffle();
      this.wait = 500;
      this.aim = [0, -1];
    } else if (e.t === 'place') {
      d.balls[0] = [e.x, e.y]; sfx.card(); this.wait = e.side === 1 ? 500 : 80;
    } else if (e.t === 'shot') {
      if (e.frames && e.frames.length) {
        this.playing = { frames: e.frames, i: 0, events: e.res.events.slice(), res: e.res, side: e.side, e };
        this.pull = e.side === 0 ? this.pull : 0;
        if (e.side === 1) { const c = this.cueBall(); if (c) this.aim = [e.aim.dx / 10000, e.aim.dy / 10000]; }
      } else this.wait = 50;
    } else if (e.t === 'rackEnd') {
      this.banner = e.won
        ? { text: `🏆 Rack won! +${e.gained}`, sub: e.reason, t0: performance.now(), dur: 2300, good: true }
        : { text: e.lives > 0 ? `💔 Rack lost · ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left` : '💔 Rack lost', sub: `${e.reason}${e.gained ? ` · +${e.gained}` : ''}`, t0: performance.now(), dur: 2300 };
      if (e.won) { sfx.win(); haptic([20, 40, 20]); if (!this.reduced) this.fx.confetti(this.W, this.H, 90); sfx.fanfare(Math.min(6, 3 + e.level)); } else sfx.lose();
      this.wait = 1500;
    }
  }

  finishShot() {
    const p = this.playing;
    if (!p) return;
    const res = p.res, e = p.e;
    const last = p.frames[p.frames.length - 1];
    this.disp.balls = last.map((b) => (b ? [b[0], b[1]] : null));
    // verdict banner
    const you = p.side === 0;
    let text = '', sub = '', good = false;
    const who = you ? 'You' : this.sim.bot.name;
    if (res.foul || e.res.foul) {
      text = `❌ Foul – ${res.why}`; sub = you ? `${this.sim.bot.name} gets ball in hand` : 'You get ball in hand!'; good = !you; sfx.bad();
    } else if (res.pocketed.length) {
      text = res.assigned ? `${you ? 'You are' : `${who} is`} ${res.assigned === 'solid' ? 'solids' : 'stripes'}!` : res.pocketed.length > 1 ? `🎱 ${res.pocketed.length} balls down!` : '🎱 Nice pot!';
      sub = res.continues ? (you ? 'Shoot again' : '') : ''; good = you;
    }
    if (text) this.banner = { text, sub, t0: performance.now(), dur: 1500, good };
    this.playing = null;
    this._ck = '';
    this.wait = res.foul ? 350 : 150;
    this.hooks.onChange?.(this.sim);
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // playback: 2 ticks per frame keeps shots snappy
    if (this.playing) {
      const p = this.playing;
      const step = this.reduced ? 6 : 2;
      for (let s = 0; s < step && p.i < p.frames.length; s++) {
        const f = p.frames[p.i];
        this.disp.balls = f.map((b) => (b ? [b[0], b[1]] : null));
        while (p.events.length && p.events[0].tick <= p.i) this.audio(p.events.shift());
        p.i++;
      }
      if (p.i >= p.frames.length) this.finishShot();
    } else {
      if (this.wait > 0) this.wait -= dt * 1000;
      if (this.wait <= 0 && this.queue.length) this.startEvent(this.queue.shift());
      if (this.wait <= 0 && !this.queue.length) {
        if (this.sim.over && !this.overSent && this.idle) { this.overSent = true; setTimeout(() => !this.destroyed && this.hooks.onOver?.(this.sim), this.reduced ? 400 : 1200); }
      }
    }
    // cue pull-back relaxes
    this.pull = Math.max(0, this.pull - dt * 5);
    for (const d of this.drops) d.t += dt;
    this.drops = this.drops.filter((d) => d.t < 0.5);
    this.fx.update(dt);
    const mine = this.myAim || this.myPlace;
    if (mine && !this.wasMine && !this.sim.over) {
      if (!this.banner || now - this.banner.t0 > this.banner.dur * 0.6) this.banner = { text: '🎯 Your turn', sub: this.rack.inHand ? 'Ball in hand' : '', t0: now, dur: 1100, good: true };
      haptic(10);
    }
    this.wasMine = mine;
    if (this._ck !== undefined) this.renderControls();
    const shootBtn = this.controls.querySelector('.pl-shoot');
    if (shootBtn && shootBtn.classList.contains('warn') !== !!this.badAim) shootBtn.classList.toggle('warn', !!this.badAim);
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  audio(e) {
    if (e.t === 'hit') { const v = clamp(e.v / 30, 0.15, 1); if (v > 0.25) sfx.chessCapture(); else sfx.chessMove(); if (e.v > 18) { this.shake.kick(0.25); } if (e.v > 10) haptic(6); }
    else if (e.t === 'rail') { if (e.v > 4) sfx.tap(); }
    else if (e.t === 'pocket') {
      const p = POCKETS[e.pocket];
      this.drops.push({ id: e.id, x: p.x, y: p.y, t: 0 });
      sfx.coin(); haptic(15);
      this.fx.burst(this.tx(p.x), this.ty(p.y), [colOf(e.id), '#fff'], 14, 160);
      if (e.id === 0) sfx.bad();
    }
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    this.shake.apply(ctx, dt, 6);
    this.drawTable(ctx);
    this.drawAim(ctx, now);
    this.drawBalls(ctx, now);
    this.drawCue(ctx, now);
    this.drawHudTop(ctx);
    if (this.myAim && this.badAim) {
      const y = this.ty(TH) - 26;
      ctx.font = `900 14px ${FONT}`; const msg = `⚠ ${this.badAim} – foul!`; const w = ctx.measureText(msg).width + 22;
      ctx.fillStyle = 'rgba(170,20,35,0.92)'; roundRect(ctx, this.W / 2 - w / 2, y - 14, w, 28, 14); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(msg, this.W / 2, y);
    }
    this.fx.draw(ctx);
    this.drawBanner(ctx, now);
    ctx.restore();
  }

  drawTable(ctx) {
    const { k } = this, pad = 28 * k;
    const x0 = this.tx(0) - pad, y0 = this.ty(0) - pad, w = TW * k + pad * 2, h = TH * k + pad * 2;
    // wooden frame
    const g = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
    g.addColorStop(0, '#7a4b24'); g.addColorStop(0.5, '#5a3317'); g.addColorStop(1, '#7a4b24');
    ctx.fillStyle = g; roundRect(ctx, x0, y0, w, h, 16 * k * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, x0 + 2, y0 + 2, w - 4, 4, 2); ctx.fill();
    // cloth
    const cx = this.tx(0), cy = this.ty(0), cw = TW * k, ch = TH * k;
    const cg = ctx.createRadialGradient(cx + cw / 2, cy + ch / 2, 20, cx + cw / 2, cy + ch / 2, ch * 0.62);
    cg.addColorStop(0, '#1f9d6e'); cg.addColorStop(1, '#0e6d4a');
    ctx.fillStyle = cg; roundRect(ctx, cx, cy, cw, ch, 6); ctx.fill();
    // cushion shadow
    ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = 6 * k * 2; ctx.stroke();
    // diamonds on the rail
    ctx.fillStyle = '#f3dfae';
    for (let i = 1; i < 8; i++) {
      if (i === 4) continue;
      const y = cy + (ch * i) / 8;
      ctx.beginPath(); ctx.arc(x0 + pad * 0.5, y, 2.2, 0, Math.PI * 2); ctx.arc(x0 + w - pad * 0.5, y, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 1; i < 4; i++) { const x = cx + (cw * i) / 4; ctx.beginPath(); ctx.arc(x, y0 + pad * 0.5, 2.2, 0, Math.PI * 2); ctx.arc(x, y0 + h - pad * 0.5, 2.2, 0, Math.PI * 2); ctx.fill(); }
    // head string + foot spot
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.moveTo(cx, this.ty(HEAD_Y)); ctx.lineTo(cx + cw, this.ty(HEAD_Y)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.beginPath(); ctx.arc(this.tx(FOOT.x), this.ty(FOOT.y), 2.4, 0, Math.PI * 2); ctx.fill();
    // pockets
    for (const p of POCKETS) {
      const px = this.tx(p.x), py = this.ty(p.y), r = p.r * k * 0.85;
      const pg = ctx.createRadialGradient(px, py, 1, px, py, r);
      pg.addColorStop(0, '#000'); pg.addColorStop(0.75, '#08090c'); pg.addColorStop(1, '#2a1a0c');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    }
    // placement zone while breaking
    if (this.myPlace && this.rack.breakShot) { ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(cx, this.ty(HEAD_Y), cw, ch - (this.ty(HEAD_Y) - cy)); }
  }

  /** First thing the cue ball would touch along (ux,uy): ball (with the ghost-ball position) or rail. */
  trace(cx, cy, ux, uy) {
    let bestT = Infinity, ball = null;
    this.disp.balls.forEach((b, id) => {
      if (!b || id === 0) return;
      const mx = b[0] - cx, my = b[1] - cy, tp = mx * ux + my * uy;
      if (tp <= 0) return;
      const d2 = mx * mx + my * my - tp * tp;
      if (d2 >= 4 * R * R) return;
      const t = tp - Math.sqrt(4 * R * R - d2);
      if (t < bestT) { bestT = t; ball = id; }
    });
    let rail = Infinity;
    if (ux > 0) rail = Math.min(rail, (TW - R - cx) / ux); else if (ux < 0) rail = Math.min(rail, (R - cx) / ux);
    if (uy > 0) rail = Math.min(rail, (TH - R - cy) / uy); else if (uy < 0) rail = Math.min(rail, (R - cy) / uy);
    return { t: Math.min(bestT, rail), ball: bestT <= rail ? ball : null };
  }

  drawAim(ctx, now) {
    if (this.myPlace && this.pointer) {
      const ok = this.rack.table.free(this.pointer.x, this.pointer.y, this.rack.breakShot);
      ctx.globalAlpha = 0.7; this.ball(ctx, 0, this.pointer.x, this.pointer.y, ok ? 1 : 0.35);
      if (!ok) { ctx.strokeStyle = '#ff5c5c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(this.tx(this.pointer.x), this.ty(this.pointer.y), R * this.k + 3, 0, Math.PI * 2); ctx.stroke(); }
      ctx.globalAlpha = 1;
      return;
    }
    if (!this.myAim) return;
    const c = this.cueBall();
    if (!c) return;
    const [ux, uy] = this.aim;
    const hit = this.trace(c.x, c.y, ux, uy);
    const ex = c.x + ux * hit.t, ey = c.y + uy * hit.t;
    const bad = hit.ball ? !this.rack.legalFirst(0, hit.ball) : false;
    this.badAim = bad ? (hit.ball === 8 ? 'That hits the 8 first' : `That's ${groupOf(hit.ball) === 'solid' ? 'a solid' : 'a stripe'} – not your ball`) : '';
    // guide line
    ctx.save(); ctx.lineCap = 'round';
    ctx.strokeStyle = bad ? 'rgba(255,90,90,0.95)' : 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.6; ctx.setLineDash([7, 5]); ctx.lineDashOffset = -now / 60;
    ctx.beginPath(); ctx.moveTo(this.tx(c.x + ux * R), this.ty(c.y + uy * R)); ctx.lineTo(this.tx(ex), this.ty(ey)); ctx.stroke(); ctx.setLineDash([]);
    // ghost ball
    ctx.strokeStyle = bad ? '#ff5a5a' : 'rgba(255,255,255,0.9)'; ctx.lineWidth = bad ? 2.4 : 1.6;
    ctx.beginPath(); ctx.arc(this.tx(ex), this.ty(ey), R * this.k, 0, Math.PI * 2); ctx.stroke();
    if (bad) { ctx.fillStyle = 'rgba(255,90,90,0.25)'; ctx.fill(); }
    if (hit.ball) {
      const b = this.disp.balls[hit.ball];
      let nx = b[0] - ex, ny = b[1] - ey; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      // where the object ball goes
      ctx.strokeStyle = colOf(hit.ball); ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(this.tx(b[0]), this.ty(b[1])); const guide = this.sim.level >= 6 ? 120 : this.sim.level >= 4 ? 220 : 380; // the top bots give you less help
      ctx.lineTo(this.tx(b[0] + nx * guide), this.ty(b[1] + ny * guide)); ctx.stroke();
      // where the cue ball deflects (stun)
      const dot = ux * nx + uy * ny; let tx = ux - dot * nx, ty = uy - dot * ny; const tl = Math.hypot(tx, ty);
      if (tl > 0.05 && this.sim.level < 7) { tx /= tl; ty /= tl; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(this.tx(ex), this.ty(ey)); ctx.lineTo(this.tx(ex + tx * 220 * (1 - dot)), this.ty(ey + ty * 220 * (1 - dot))); ctx.stroke(); }
      // legality hint: aiming at a ball you may not hit first

    }
    ctx.restore();
  }

  ball(ctx, id, x, y, alpha = 1, rot = 0) {
    const px = this.tx(x), py = this.ty(y), r = R * this.k;
    ctx.save(); ctx.globalAlpha *= alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(px + r * 0.25, py + r * 0.35, r, r * 0.92, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.clip();
    if (id === 0) ctx.fillStyle = '#f7f4ec';
    else if (isStripe(id)) ctx.fillStyle = '#f7f4ec';
    else ctx.fillStyle = colOf(id);
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
    if (isStripe(id)) { ctx.fillStyle = colOf(id); ctx.fillRect(px - r, py - r * 0.52, r * 2, r * 1.04); }
    if (id > 0) {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py, r * 0.46, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#16161c'; ctx.font = `900 ${r * 0.66}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(id), px, py + r * 0.05);
    }
    // shading + specular
    const sg = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.1, px, py, r);
    sg.addColorStop(0, 'rgba(255,255,255,0.55)'); sg.addColorStop(0.35, 'rgba(255,255,255,0)'); sg.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = sg; ctx.fillRect(px - r, py - r, r * 2, r * 2);
    ctx.restore();
  }

  drawBalls(ctx, now) {
    const d = this.disp;
    for (let id = 15; id >= 0; id--) { const b = d.balls[id]; if (b && !(id === 0 && this.myPlace && !this.pointer && false)) this.ball(ctx, id, b[0], b[1]); }
    // balls dropping into pockets
    for (const dr of this.drops) {
      const t = dr.t / 0.5, r = R * this.k * (1 - t * 0.8);
      ctx.save(); ctx.globalAlpha = 1 - t; ctx.translate(this.tx(dr.x), this.ty(dr.y)); ctx.scale(1 - t * 0.7, 1 - t * 0.7); ctx.translate(-this.tx(dr.x), -this.ty(dr.y));
      this.ball(ctx, dr.id, dr.x, dr.y); ctx.restore(); void r;
    }
    // my spin dot on the cue ball
    if (this.myAim && (this.spin[0] || this.spin[1])) {
      const c = this.cueBall();
      if (c) { ctx.fillStyle = '#ff4b4b'; ctx.beginPath(); ctx.arc(this.tx(c.x) + this.spin[0] * R * this.k * 0.6, this.ty(c.y) - this.spin[1] * R * this.k * 0.6, 2.2, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  drawCue(ctx, now) {
    if (!this.myAim) { return; }
    const c = this.cueBall();
    if (!c) return;
    const [ux, uy] = this.aim;
    const back = (R + 18 + this.power * 150 * (1 - this.pull * 0.85) - (this.pull > 0 ? this.pull * 60 : 0));
    const len = 1000;
    const bx = c.x - ux * back, by = c.y - uy * back;
    ctx.save(); ctx.lineCap = 'butt';
    const grad = ctx.createLinearGradient(this.tx(bx), this.ty(by), this.tx(bx - ux * len), this.ty(by - uy * len));
    grad.addColorStop(0, '#f1d9a8'); grad.addColorStop(0.08, '#c08a4a'); grad.addColorStop(1, '#4a2b12');
    ctx.strokeStyle = grad; ctx.lineWidth = 6 * this.k * 1.6;
    ctx.beginPath(); ctx.moveTo(this.tx(bx), this.ty(by)); ctx.lineTo(this.tx(bx - ux * len), this.ty(by - uy * len)); ctx.stroke();
    ctx.strokeStyle = '#6fd0ff'; ctx.lineWidth = 6 * this.k * 1.6; ctx.beginPath(); ctx.moveTo(this.tx(bx), this.ty(by)); ctx.lineTo(this.tx(bx - ux * 14), this.ty(by - uy * 14)); ctx.stroke();
    ctx.restore();
  }

  drawHudTop(ctx) {
    const s = this.sim, r = this.rack;
    ctx.save(); ctx.textBaseline = 'middle';
    ctx.translate(0, this.T || 0);
    const fs = clamp(this.W * 0.034, 11, 14);
    const gname = (g) => (g === 'solid' ? 'Solids' : g === 'stripe' ? 'Stripes' : 'Table open');
    const side = (who, label, group, right) => {
      const x = right ? this.W - 10 : 10, al = right ? 'right' : 'left';
      const active = r.turn === who && r.winner < 0 && !this.playing;
      const onEight = group && r.remaining(who) === 0;
      ctx.textAlign = al;
      ctx.font = `900 ${fs}px ${FONT}`;
      ctx.fillStyle = active ? '#ffe27a' : 'rgba(255,255,255,0.85)';
      if (active) { ctx.shadowColor = '#ffe27a'; ctx.shadowBlur = 8 + Math.sin(performance.now() / 160) * 4; }
      ctx.fillText(active ? (right ? `▶ ${label}` : `${label} ◀`) : label, x, 12);
      ctx.shadowBlur = 0;
      ctx.font = `800 10px ${FONT}`; ctx.fillStyle = group ? (onEight ? '#ffe27a' : 'rgba(255,255,255,0.7)') : 'rgba(255,255,255,0.5)';
      ctx.fillText(onEight ? `${gname(group)} done · now the 8!` : gname(group), x, 26);
      const ids = group ? r.table.balls.filter((b) => groupOf(b.id) === group).map((b) => b.id) : [];
      const gap = Math.min(17, (this.W * 0.42 - 20) / 7);
      ids.forEach((id, i) => {
        ctx.globalAlpha = this.disp.balls[id] ? 1 : 0.18;
        this.miniBall(ctx, right ? x - 7 - (ids.length - 1 - i) * gap : x + 7 + i * gap, 41, 7, id);
      });
      ctx.globalAlpha = 1;
    };
    side(0, '🧑 You', r.groups[0], false);
    side(1, `${s.bot.icon} ${s.bot.name.split(' ')[0]}`, r.groups[1], true);
    // hint
    if (this.hint && this.hintAt) {
      const hx = clamp(this.tx(this.hintAt.x), 70, this.W - 70), hy = this.ty(this.hintAt.y) - R * this.k - 18 - (this.T || 0);
      ctx.font = `900 13px ${FONT}`; const w = ctx.measureText(this.hint).width + 18;
      ctx.fillStyle = 'rgba(160,20,30,0.92)'; roundRect(ctx, hx - w / 2, hy - 12, w, 24, 12); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(this.hint, hx, hy);
    }
    ctx.restore();
  }

  miniBall(ctx, x, y, r, id) {
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = isStripe(id) ? '#fbf8ef' : colOf(id); ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (isStripe(id)) { ctx.fillStyle = colOf(id); ctx.fillRect(x - r, y - r * 0.42, r * 2, r * 0.84); }
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  }


  drawBanner(ctx, now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / b.dur;
    if (t > 1) { this.banner = null; return; }
    const a = t < 0.1 ? t / 0.1 : t > 0.82 ? (1 - t) / 0.18 : 1, s = t < 0.14 ? ease.outBack(t / 0.14) : 1;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.W / 2, this.myAim || this.myPlace ? this.ty(0) + 46 : this.H * 0.5); ctx.scale(s, s);
    const w = Math.min(this.W - 20, 330), h = b.sub ? 64 : 46;
    ctx.fillStyle = b.good ? 'rgba(14,90,60,0.94)' : 'rgba(18,22,38,0.92)'; roundRect(ctx, -w / 2, -h / 2, w, h, 16); ctx.fill();
    ctx.strokeStyle = b.good ? '#7cff9b' : '#ffd45e'; ctx.lineWidth = 3; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    fitText(ctx, b.text, 0, b.sub ? -11 : 0, w - 24, clamp(this.W * 0.052, 16, 22), `900 {s}px ${FONT}`);
    if (b.sub) { ctx.fillStyle = '#ffe9a8'; fitText(ctx, b.sub, 0, 15, w - 24, 12, `700 {s}px ${FONT}`); }
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: String(sim.points), big: true },
    { label: 'Ladder', value: `🪜 ${Math.min(MAX_RACKS, sim.level + 1)}/${MAX_RACKS}` },
    { label: 'Opponent', value: `${sim.bot.icon} ${sim.bot.name.split(' ')[0]}` },
    { label: 'Lives', value: '❤️'.repeat(Math.max(0, sim.lives)) || '–' },
  ];
}

export const HOW = `<div class="tip">🎱 <b>8-ball:</b> pocket all your balls (solids 1–7 or stripes 9–15 – whichever you pot first), then sink the <b>8</b> to win the rack.</div>
<div class="tip">🎯 <b>Drag</b> on the table to aim (the dotted line shows the ball you'll hit and where it goes). Use ⟲ ⟳ for fine aim, set the <b>power</b>, then <b>SHOOT</b>.</div>
<div class="tip">🌀 Tap the <b>spin</b> ball: hit above centre for <b>follow</b>, below for <b>draw</b> (backspin), left/right to bend the bounce off cushions.</div>
<div class="tip">❌ <b>Fouls</b> give your opponent <b>ball in hand</b>: scratching, hitting the wrong ball first, missing everything, or no ball touching a cushion after contact. A red aim line warns you first. Pot your ball legally to keep your turn. Sink the 8 early and you lose the rack!</div>
<div class="tip">🪜 Win a rack to face a sharper sea bot – eight of them, up to the Leviathan. You have <b>❤️❤️❤️ three lives</b>: a lost rack costs one and you get a rematch. Faster, cleaner wins score more.</div>`;
