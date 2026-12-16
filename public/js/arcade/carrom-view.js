// Carrom renderer + input: a polished wooden board (drawn once, cached),
// glossy coins with grooves, a slingshot aim with a guide line that shows
// what you'll hit first, power glow, coin clacks and pocket splashes.
// Shots are simulated by the sim in full; the view replays the frames.
import { SIZE, COIN_R, STRIKER_R, POCKETS, POCKET_R, BASE, XMIN, XMAX, COLOR, rack } from './carrom.js';
import { Particles, Shake, roundRect, fitCanvas, clamp, ease, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const TICKS_PER_SEC = 160;

export default class CarromView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    sim.record = true;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.queue = [];
    this.cur = null;
    this.rack = rack();
    this.lastFrame = null;
    this.anim = null;     // {pos: Map id->[x,y], striker: [x,y]}
    this.placeX = sim.board.striker.x;
    this.drag = null;
    this.destroyed = false;
    this.overSent = false;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.down(e);
    this.onMove = (e) => this.moveP(e);
    this.onUp = () => this.up();
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.banner();
    if (!sim.party && sim.events?.length) this.playEvents(sim.events.slice());
    this.fixPlace();
    this.renderControls();
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }

  get board() { return this.sim.board; }
  get side() { return this.board.turn; }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const outer = Math.min(W - 8, H - 8);
    this.frame = outer * 0.055;
    this.s = (outer - this.frame * 2) / SIZE;     // px per unit
    this.ox = (W - outer) / 2 + this.frame;
    this.oy = (H - outer) / 2 + this.frame;
    this.outer = outer;
    this.bake();
  }
  px(x) { return this.ox + x * this.s; }
  py(y) { return this.oy + y * this.s; }
  ux(px) { return (px - this.ox) / this.s; }
  uy(py) { return (py - this.oy) / this.s; }

  /** Draw the board itself once into an offscreen canvas. */
  bake() {
    const c = document.createElement('canvas');
    c.width = Math.ceil(this.W * this.dpr); c.height = Math.ceil(this.H * this.dpr);
    const g = c.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const o = this.outer, x0 = this.ox - this.frame, y0 = this.oy - this.frame;
    // frame
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 22; g.shadowOffsetY = 10;
    roundRect(g, x0, y0, o, o, this.frame * 0.9);
    const fr = g.createLinearGradient(x0, y0, x0 + o, y0 + o);
    fr.addColorStop(0, '#5d3a1f'); fr.addColorStop(0.5, '#3e2412'); fr.addColorStop(1, '#2a170b');
    g.fillStyle = fr; g.fill();
    g.restore();
    // frame grain
    g.save(); roundRect(g, x0, y0, o, o, this.frame * 0.9); g.clip();
    g.strokeStyle = 'rgba(255,220,170,0.06)'; g.lineWidth = 1;
    for (let k = 0; k < 40; k++) { g.beginPath(); g.moveTo(x0, y0 + k * o / 40); g.bezierCurveTo(x0 + o / 3, y0 + k * o / 40 + 6, x0 + o * 2 / 3, y0 + k * o / 40 - 6, x0 + o, y0 + k * o / 40 + 3); g.stroke(); }
    g.restore();
    // playing surface
    const S = SIZE * this.s;
    const pl = g.createRadialGradient(this.ox + S / 2, this.oy + S / 2, S * 0.1, this.ox + S / 2, this.oy + S / 2, S * 0.75);
    pl.addColorStop(0, '#f8e3b5'); pl.addColorStop(1, '#e2b877');
    g.fillStyle = pl; g.fillRect(this.ox, this.oy, S, S);
    g.save(); g.beginPath(); g.rect(this.ox, this.oy, S, S); g.clip();
    g.strokeStyle = 'rgba(150,95,40,0.09)';
    for (let k = 0; k < 70; k++) { const yy = this.oy + k * S / 70; g.lineWidth = 0.6 + (k % 3) * 0.4; g.beginPath(); g.moveTo(this.ox, yy); g.bezierCurveTo(this.ox + S * 0.3, yy + Math.sin(k) * 5, this.ox + S * 0.7, yy - Math.cos(k * 1.3) * 5, this.ox + S, yy + Math.sin(k * 0.7) * 3); g.stroke(); }
    g.restore();
    g.strokeStyle = 'rgba(60,30,10,0.55)'; g.lineWidth = 2; g.strokeRect(this.ox, this.oy, S, S);
    // markings: base lines with red end circles on all four sides
    const line = (x1, y1, x2, y2, w = 1.4) => { g.lineWidth = w; g.beginPath(); g.moveTo(this.px(x1), this.py(y1)); g.lineTo(this.px(x2), this.py(y2)); g.stroke(); };
    const circ = (x, y, r, fill) => { g.beginPath(); g.arc(this.px(x), this.py(y), r * this.s, 0, Math.PI * 2); if (fill) { g.fillStyle = fill; g.fill(); } g.stroke(); };
    g.strokeStyle = '#3b2410';
    const a = 140, b = 860, gap = 28;
    for (const [p, q] of [[BASE[0], 1], [BASE[1], -1]]) {
      line(XMIN - 10, p - q * gap / 2, XMAX + 10, p - q * gap / 2); line(XMIN - 10, p + q * gap / 2, XMAX + 10, p + q * gap / 2);
      circ(XMIN - 10, p, gap / 2, '#c62828'); circ(XMAX + 10, p, gap / 2, '#c62828');
    }
    for (const p of [a, b]) {
      line(p - gap / 2, XMIN - 10, p - gap / 2, XMAX + 10); line(p + gap / 2, XMIN - 10, p + gap / 2, XMAX + 10);
      circ(p, XMIN - 10, gap / 2, '#c62828'); circ(p, XMAX + 10, gap / 2, '#c62828');
    }
    // diagonal arrows
    g.strokeStyle = 'rgba(59,36,16,0.7)';
    for (const [px, py] of POCKETS) {
      const dx = px < 500 ? 1 : -1, dy = py < 500 ? 1 : -1;
      line(px + dx * 80, py + dy * 80, px + dx * 270, py + dy * 270, 1.2);
      circ(px + dx * 265, py + dy * 265, 14);
    }
    // centre rose
    g.strokeStyle = '#3b2410';
    circ(500, 500, 130); circ(500, 500, 26, 'rgba(198,40,40,0.85)');
    g.fillStyle = 'rgba(198,40,40,0.18)';
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      g.beginPath(); g.ellipse(this.px(500 + Math.cos(ang) * 70), this.py(500 + Math.sin(ang) * 70), 42 * this.s, 14 * this.s, ang, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    // pockets
    for (const [px, py] of POCKETS) {
      const pg = g.createRadialGradient(this.px(px), this.py(py), 2, this.px(px), this.py(py), POCKET_R * 1.25 * this.s);
      pg.addColorStop(0, '#000'); pg.addColorStop(0.75, '#1a0f08'); pg.addColorStop(1, '#5a3a1e');
      g.fillStyle = pg; g.beginPath(); g.arc(this.px(px), this.py(py), POCKET_R * 1.25 * this.s, 0, Math.PI * 2); g.fill();
    }
    this.baked = c;
  }

  // ------------------------------------------------------------ input
  canPlay() { return !this.cur && !this.queue.length && !this.sim.over && !this.board.over && (this.sim.party || this.side === 0); }
  pt(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  fixPlace() {
    const n = this.board.nearestPlace(this.side, Math.round(this.placeX));
    if (n !== null) this.placeX = n;
  }
  down(e) {
    if (!this.canPlay()) return;
    const p = this.pt(e);
    const x = this.ux(p.x), y = this.uy(p.y);
    const by = BASE[this.side];
    if (Math.abs(y - by) < 55 && Math.abs(x - this.placeX) < 90) this.drag = { mode: 'place' };
    else if (Math.abs(y - by) < 55 && x > XMIN - 40 && x < XMAX + 40) { this.drag = { mode: 'place' }; this.setPlace(x); }
    else this.drag = { mode: 'aim', x: p.x, y: p.y };
    this.moveP(e);
  }
  setPlace(x) {
    const want = clamp(Math.round(x), XMIN, XMAX);
    if (this.board.canPlace(this.side, want)) { if (Math.abs(want - this.placeX) > 12) sfx.tap(); this.placeX = want; }
  }
  moveP(e) {
    if (!this.drag) return;
    const p = this.pt(e);
    if (this.drag.mode === 'place') { this.setPlace(this.ux(p.x)); return; }
    const sx = this.px(this.placeX), sy = this.py(BASE[this.side]);
    const vx = sx - p.x, vy = sy - p.y;
    const len = Math.hypot(vx, vy);
    this.drag.aim = { dx: vx / (len || 1), dy: vy / (len || 1), power: clamp(len / (this.outer * 0.32), 0, 1), len };
  }
  up() {
    const d = this.drag;
    this.drag = null;
    if (!d || d.mode !== 'aim' || !d.aim || d.aim.power < 0.06) return;
    const power = Math.max(1, Math.round(d.aim.power * 100));
    const res = this.sim.shoot(Math.round(this.placeX), Math.round(d.aim.dx * 10000), Math.round(d.aim.dy * 10000), power);
    if (!res.ok) { sfx.bad(); return; }
    haptic(15);
    this.hooks.onChange?.(this.sim);
    this.playEvents(res.events, true);
    if (res.end) this.queueEnd(res.end, res.next || []);
    this.renderControls();
  }

  // ------------------------------------------------------------ playback
  playEvents(list, firstIsMine) {
    list.forEach((ev) => {
      if (!this.sim.party && ev.side === 1) {
        // show the bot sliding its striker and lining up the shot first
        this.queue.push({ dur: this.reduced ? 150 : 800, start: () => { this.dispSide = 1; this.botAim = { from: SIZE / 2, x: ev.shot.x, dx: ev.shot.dx, dy: ev.shot.dy }; }, tick: (t) => { this.placeX = this.botAim.from + (ev.shot.x - this.botAim.from) * ease.inOutCubic(Math.min(1, t * 1.6)); }, done: () => { this.botAim = null; } });
      }
      this.queue.push({ ev, dur: Math.max(200, (ev.frames.length / TICKS_PER_SEC) * 1000), start: () => this.startShot(ev), tick: (t) => this.tickShot(ev, t), done: () => this.endShot(ev) });
    });
  }
  startShot(ev) {
    this.anim = { ev, frame: -1, sunk: new Set(), hit: 0 };
    sfx.chessMove?.();
  }
  tickShot(ev, t) {
    const f = Math.min(ev.frames.length - 1, Math.floor(t * ev.frames.length));
    const a = this.anim;
    for (let k = a.frame + 1; k <= f; k++) {
      // sounds for this tick
      for (; a.hit < ev.hits.length && ev.hits[a.hit][0] <= k; a.hit++) {
        const [, kind, v] = ev.hits[a.hit];
        if (kind === 'coin') { sfx.place(); if (v > 8) haptic(8); } else if (v > 4) sfx.tap();
      }
      for (const s of ev.sunk) {
        if (s.t !== k || a.sunk.has(s.id)) continue;
        a.sunk.add(s.id);
        const x = this.px(s.px), y = this.py(s.py);
        if (s.kind === 's') { sfx.bad(); this.fx.text(x, y - 20, 'Foul!', '#ff8a80', 22); this.shake.kick(0.5); }
        else {
          sfx.coin();
          if (!this.reduced) this.fx.burst(x, y, s.kind === 'q' ? ['#ff5252', '#ffd54f', '#fff'] : s.kind === 'w' ? ['#fff8e1', '#ffe082', '#fff'] : ['#3e2723', '#8d6e63', '#ffd54f'], 16, 200);
          const mine = (this.sim.party || ev.side === 0) && s.kind === COLOR[ev.side];
          this.fx.text(x + (s.px < 500 ? 40 : -40), y + (s.py < 500 ? 30 : -30), s.kind === 'q' ? '👑 Queen!' : mine ? '+1 ⚪' : s.kind === 'w' ? '⚪' : '⚫', '#fff', 18);
          if (s.kind === 'q') sfx.fanfare(2);
        }
      }
    }
    a.frame = f;
  }
  endShot(ev) {
    this.lastFrame = ev.frames[ev.frames.length - 1];
    this.anim = null;
    this.dispSide = null;
    const W = this.W, mid = this.py(500);
    const msgs = [];
    if (ev.notes.includes('queen-covered')) msgs.push(['👑 Queen covered!', '#ffd54f']);
    if (ev.notes.includes('queen-pending')) msgs.push(['👑 Now cover the queen!', '#ffd54f']);
    if (ev.notes.includes('queen-back')) msgs.push(['👑 Queen goes back', '#ffd1d1']);
    if (ev.foul) msgs.push([ev.returned.length ? 'Foul – a coin returns' : 'Foul!', '#ffd1d1']);
    else if (ev.again) msgs.push([(this.sim.party || ev.side === 0) ? 'Shoot again! 🎯' : `${this.name(ev.side)} goes again`, '#fff']);
    msgs.forEach(([m, c], i) => this.fx.text(W / 2, mid - 40 + i * 30, m, c, 22));
    this.placeX = this.board.striker.x;
    if (!this.cur && !this.queue.length) this.fixPlace();
    this.hooks.onChange?.(this.sim);
    this.renderControls();
  }
  name(side) {
    if (this.sim.party) return side === 0 ? 'White' : 'Black';
    return side === 0 ? 'You' : this.sim.botName;
  }

  queueEnd(end, next) {
    this.queue.push({ dur: 1700, start: () => {
      const won = this.sim.party ? true : end.winner === 0;
      this.endCard = { text: this.sim.party ? end.reason : won ? '🏆 Board cleared!' : `${this.sim.botName} wins`, sub: this.sim.party ? `White ${this.sim.tally[0]} – ${this.sim.tally[1]} Black` : won ? `+${end.gained} · next: stronger bot` : `+${end.gained}`, won, t0: performance.now() };
      if (won) { sfx.win(); if (!this.reduced) this.fx.confetti(this.W, this.H, 130); } else { sfx.lose(); this.shake.kick(0.8); }
    }, tick() {}, done: () => {
      this.endCard = null;
      if (this.sim.party) { this.sim.newBoard(); this.placeX = this.board.striker.x; this.fixPlace(); this.banner(); this.renderControls(); return; }
      this.hooks.onRound?.(end);
      if (this.sim.over) { this.finish(); return; }
      this.placeX = 500;
      this.lastFrame = null;
      this.banner();
      this.playEvents(next);
      this.renderControls();
      this.hooks.onChange?.(this.sim);
    } });
  }
  finish() { if (!this.overSent) { this.overSent = true; this.hooks.onOver?.(); } }

  banner() {
    this.bannerCard = { text: this.sim.party ? `Board ${this.sim.round}` : `Board ${this.sim.boardNo}`, sub: this.sim.party ? `${this.board.turn ? 'Black' : 'White'} breaks` : `vs ${this.sim.botName} · you play ⚪`, t0: performance.now() };
  }

  renderControls() {
    const b = this.board;
    let msg;
    if (this.sim.over) msg = 'Game over';
    else if (this.cur || this.queue.length) msg = this.sim.party || this.side === 0 ? '…' : `${this.sim.botName} is aiming…`;
    else if (this.sim.party) msg = `<b>${this.side === 0 ? '⚪ White' : '⚫ Black'}</b>'s turn · ${this.side === 0 ? 'bottom' : 'top'} line`;
    else msg = b.queen.pending === 0 ? '👑 Cover the queen: pocket a white coin now!' : '🎯 Slide the striker, then <b>pull back</b> and let go';
    const html = `<div class="small center cr-ctl">${msg}<br><span class="muted">${this.sim.party ? '' : `⭐ <b>${this.sim.score.toLocaleString('en-US')}</b> · board ${this.sim.boardNo} · `}⚪ ${b.pocketed.w}/9 · ⚫ ${b.pocketed.b}/9${b.queen.by >= 0 ? ` · 👑 ${this.name(b.queen.by)}` : ''}</span></div>`;
    if (html !== this.lastCtl) { this.controls.innerHTML = html; this.lastCtl = html; }
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.cur && this.queue.length) { this.cur = this.queue.shift(); this.cur.t0 = now; this.cur.start?.(); this.renderControls(); }
    if (this.cur) {
      const t = clamp((now - this.cur.t0) / this.cur.dur, 0, 1);
      this.cur.tick?.(t);
      if (t >= 1) { const c = this.cur; this.cur = null; c.done?.(); if (!this.queue.length) { this.fixPlace(); this.renderControls(); } }
    }
    if (this.sim.over && !this.cur && !this.queue.length && !this.sim.party) this.finish();
    this.fx.update(dt);
    this.draw(now, dt);
  }

  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    this.shake.apply(ctx, dt);
    if (this.baked) ctx.drawImage(this.baked, 0, 0, W, H);
    // pieces
    const a = this.anim;
    if (a && a.frame >= 0) {
      for (const [id, x, y] of a.ev.frames[a.frame]) {
        if (x < 0) continue;
        if (id === 99) this.drawStriker(x, y, now); else this.drawCoin(this.board.coins[id].kind, x, y);
      }
    } else if (this.cur || this.queue.length) {
      // between queued shots: where the last shot left things
      if (this.lastFrame) { for (const [id, x, y] of this.lastFrame) if (x >= 0 && id !== 99) this.drawCoin(this.board.coins[id].kind, x, y); }
      else for (const c of this.rack) this.drawCoin(c.kind, c.x, c.y);
      if (this.botAim) { this.drawGuide(now); this.drawStriker(this.placeX, BASE[1], now, false); }
    } else {
      this.lastFrame = null;
      for (const c of this.board.coins) if (c.on) this.drawCoin(c.kind, c.x, c.y);
      if (!this.board.over && !this.sim.over) {
        this.drawGuide(now);
        this.drawStriker(this.placeX, BASE[this.side], now, this.canPlay());
      }
    }
    ctx.restore();
    this.fx.draw(ctx);
    this.drawCards(now);
  }

  drawCoin(kind, x, y) {
    const { ctx } = this;
    const X = this.px(x), Y = this.py(y), R = COIN_R * this.s;
    const [hi, lo, ring] = kind === 'w' ? ['#fffdf3', '#e8d6b0', 'rgba(150,110,60,0.45)'] : kind === 'b' ? ['#6d4c41', '#24130b', 'rgba(255,220,170,0.25)'] : ['#ff8a80', '#b71c1c', 'rgba(255,230,200,0.5)'];
    ctx.save();
    ctx.fillStyle = 'rgba(40,20,5,0.35)';
    ctx.beginPath(); ctx.arc(X + R * 0.15, Y + R * 0.25, R, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(X - R * 0.35, Y - R * 0.4, R * 0.1, X, Y, R);
    g.addColorStop(0, hi); g.addColorStop(1, lo);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = ring; ctx.lineWidth = Math.max(1, R * 0.1);
    for (const k of [0.72, 0.42]) { ctx.beginPath(); ctx.arc(X, Y, R * k, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
  }

  drawStriker(x, y, now, active) {
    const { ctx } = this;
    const X = this.px(x), Y = this.py(y), R = STRIKER_R * this.s;
    ctx.save();
    if (active && !this.reduced) {
      ctx.strokeStyle = `rgba(255,255,255,${0.45 + 0.35 * Math.sin(now / 220)})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(X, Y, R + 6 + Math.sin(now / 220) * 2, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(40,20,5,0.35)';
    ctx.beginPath(); ctx.arc(X + R * 0.15, Y + R * 0.25, R, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(X - R * 0.35, Y - R * 0.4, R * 0.1, X, Y, R);
    g.addColorStop(0, '#e3f2fd'); g.addColorStop(0.6, '#64b5f6'); g.addColorStop(1, '#1565c0');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(1, R * 0.09);
    ctx.beginPath(); ctx.arc(X, Y, R * 0.68, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath(); ctx.ellipse(X - R * 0.3, Y - R * 0.42, R * 0.35, R * 0.15, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** Aim line to the first coin the striker would touch, then that coin's path. */
  drawGuide(now) {
    const ctx = this.ctx;
    let aim = this.drag?.aim;
    if (this.botAim) {
      const l = Math.hypot(this.botAim.dx, this.botAim.dy) || 1;
      aim = { dx: this.botAim.dx / l, dy: this.botAim.dy / l, power: 0.6 };
    }
    if (!aim || aim.power < 0.02) return;
    const sx = this.placeX, sy = BASE[this.botAim ? 1 : this.side];
    // ray cast
    let best = null;
    for (const c of this.board.coins) {
      if (!c.on) continue;
      const fx = c.x - sx, fy = c.y - sy;
      const t = fx * aim.dx + fy * aim.dy;
      if (t <= 0) continue;
      const d2 = fx * fx + fy * fy - t * t, rr = (COIN_R + STRIKER_R) ** 2;
      if (d2 > rr) continue;
      const hit = t - Math.sqrt(rr - d2);
      if (!best || hit < best.hit) best = { hit, c };
    }
    const len = best ? best.hit : 1400;
    let ex = sx + aim.dx * len, ey = sy + aim.dy * len;
    if (!best) { // clip to the board
      const tx = aim.dx > 0 ? (SIZE - STRIKER_R - sx) / aim.dx : aim.dx < 0 ? (STRIKER_R - sx) / aim.dx : Infinity;
      const ty = aim.dy > 0 ? (SIZE - STRIKER_R - sy) / aim.dy : aim.dy < 0 ? (STRIKER_R - sy) / aim.dy : Infinity;
      const t = Math.min(tx, ty); ex = sx + aim.dx * t; ey = sy + aim.dy * t;
    }
    ctx.save();
    const col = `hsl(${120 - aim.power * 120}, 90%, 60%)`;
    ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.setLineDash([8, 7]); ctx.lineDashOffset = -now / 40;
    ctx.beginPath(); ctx.moveTo(this.px(sx), this.py(sy)); ctx.lineTo(this.px(ex), this.py(ey)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(this.px(ex), this.py(ey), STRIKER_R * this.s, 0, Math.PI * 2); ctx.stroke();
    if (best) {
      const nx = best.c.x - ex, ny = best.c.y - ey, nl = Math.hypot(nx, ny) || 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(this.px(best.c.x), this.py(best.c.y)); ctx.lineTo(this.px(best.c.x + (nx / nl) * 160), this.py(best.c.y + (ny / nl) * 160)); ctx.stroke();
    }
    // power ring
    if (this.drag?.aim) {
      ctx.strokeStyle = col; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(this.px(sx), this.py(sy), STRIKER_R * this.s + 10, -Math.PI / 2, -Math.PI / 2 + aim.power * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '800 13px ui-rounded, system-ui'; ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(aim.power * 100)}%`, this.px(sx), this.py(sy) + (this.side === 0 ? -1 : 1) * (STRIKER_R * this.s + 24));
    }
    ctx.restore();
  }

  drawCards(now) {
    const { ctx, W } = this;
    for (const key of ['bannerCard', 'endCard']) {
      const b = this[key];
      if (!b) continue;
      const life = key === 'endCard' ? 1700 : 1600;
      const t = (now - b.t0) / life;
      if (t >= 1) { this[key] = null; continue; }
      const inT = clamp(t / 0.18, 0, 1), outT = key === 'endCard' ? 0 : clamp((t - 0.78) / 0.22, 0, 1);
      const y = this.H / 2;
      const x = W / 2 + (1 - ease.outBack(inT)) * -W * 0.6 + ease.inOutCubic(outT) * W * 0.8;
      const w = Math.min(W - 40, 300), h = 78;
      ctx.save();
      ctx.globalAlpha = 1 - outT;
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 20);
      const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      if (key === 'endCard' && !b.won) { g.addColorStop(0, '#5c6bc0'); g.addColorStop(1, '#283593'); }
      else { g.addColorStop(0, '#ffb74d'); g.addColorStop(1, '#d84315'); }
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fitText(ctx, b.text, x, y - 12, w - 28, 22, '900 {s}px ui-rounded, system-ui, sans-serif');
      fitText(ctx, b.sub, x, y + 16, w - 28, 13, '700 {s}px ui-rounded, system-ui, sans-serif');
      ctx.restore();
    }
  }
}

export function hud(sim) {
  const b = sim.board;
  if (sim.party) return [{ label: 'Board', value: String(sim.round), big: true }, { label: 'Wins', value: `⚪ ${sim.tally[0]} – ${sim.tally[1]} ⚫` }];
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Board', value: `🎯 ${sim.boardNo}` },
    { label: 'Coins', value: `⚪ ${b.pocketed.w}/9` },
  ];
}

export const HOW = `<div class="tip">🎯 You play the <b>white</b> coins from the bottom line. Slide the blue striker along the line, then <b>pull back</b> anywhere and let go – the further you pull, the harder the shot. The dotted guide shows what you'll hit.</div>
<div class="tip">⚪ Pocket one of your coins and you shoot again. Pocket the striker and it's a <b>foul</b>: a coin of yours goes back to the centre.</div>
<div class="tip">👑 The red queen needs <b>covering</b>: pocket one of your coins on the same shot or the next one, or she goes back. Covering her is worth a big bonus.</div>
<div class="tip">🏆 Clear all 9 of your coins first to win the board and face a sharper bot. Fewer shots = more points.</div>`;
