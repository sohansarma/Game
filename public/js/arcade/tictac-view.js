// Tic-Tac-Shell renderer + input: a glowing tide-pool board, shells that pop
// in with a splash, starfish that think before they move, a golden wave
// through the winning line and confetti for every table you take.
import { ME, BOT } from './tictac.js';
import { Particles, Shake, ease, roundRect, starPath, fitCanvas, clamp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const BOT_DELAY = 520;   // ms the bot "thinks" before its move appears
const END_HOLD = 1500;   // ms to enjoy the end of a table

export default class TicTacView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.queue = [];      // timed steps still to show
    this.cells = Array(9).fill(null); // what is drawn: { who, t0, gone }
    this.winLine = null;  // { line, t0, who }
    this.banner = null;   // { text, sub, t0 }
    this.press = null;
    this.thinking = false;
    this.destroyed = false;
    this.overSent = false;
    this.controls = controls;
    this.syncFromGame(sim.party ? [] : sim.events || []);
    this.setControls();
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.tap(e);
    canvas.addEventListener('pointerdown', this.onDown);
    this.onKey = (e) => {
      if (document.querySelector('.modal.open')) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) { e.preventDefault(); this.tryPlace([6, 7, 8, 3, 4, 5, 0, 1, 2][n - 1]); }
    };
    window.addEventListener('keydown', this.onKey);
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.showBanner();
    // the bot may have opened this table already
    if (!sim.party && sim.events?.length) this.playEvents(sim.events.slice(), 300);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('keydown', this.onKey);
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const top = Math.min(86, H * 0.16);
    const size = Math.min(W - 24, H - top - 20);
    this.board = { x: (W - size) / 2, y: top + (H - top - size) / 2, s: size };
  }

  get game() { return this.sim.g; }

  /** Mirror the game's board without animation (new table / resync). */
  syncFromGame(pending = []) {
    const g = this.game;
    // seq = placement order, so fading mode can tell which piece of each side is oldest
    this.cells = g.b.map((v, i) => (v ? { who: v, t0: 0, seq: g.fading ? g.q[v].indexOf(i) : 0 } : null));
    this.seq = 10;
    // moves still to be shown (the bot's opener) start empty so they animate in
    for (const e of pending) if (e) this.cells[e.cell] = null;
    // whose move the screen shows (the engine may already be ahead while the bot "thinks")
    this.shownTurn = pending.find(Boolean)?.who ?? g.turn;
  }
  /** The piece of `who` that washes away next on screen (fading, 3 on the board), or -1. */
  oldestShown(who) {
    if (!this.game.fading) return -1;
    const mine = this.cells.map((c, i) => (c && !c.gone && c.who === who ? { i, seq: c.seq } : null)).filter(Boolean);
    if (mine.length < 3) return -1;
    return mine.sort((a, b) => a.seq - b.seq)[0].i;
  }

  setControls() {
    const g = this.game;
    const mode = g.fading
      ? '🫧 <b>Fading shells</b> – each side keeps its 3 newest pieces. The dim ones wash away next!'
      : this.sim.party ? '🐚 <b>Classic</b> – three in a row wins' : '🐚 <b>Classic</b> – three in a row wins · a draw still climbs';
    const who = this.sim.party
      ? `<b>${this.sim.tally[ME]}</b> 🐚 vs ⭐ <b>${this.sim.tally[BOT]}</b> · first to ${this.sim.target}`
      : `Pearls ${'🫧'.repeat(Math.max(0, this.sim.pearls))}${'⚪'.repeat(Math.max(0, 2 - Math.max(0, this.sim.pearls)))} · a loss costs one${this.sim.streak > 1 ? ` · 🔥 ${this.sim.streak} streak` : ''}`;
    this.controls.innerHTML = `<div class="small center ttt-mode">${mode}${who ? `<br>${who}` : ''}</div>`;
  }

  showBanner() {
    const g = this.game;
    const text = this.sim.party ? `Round ${this.sim.round}` : `Table ${this.sim.table} of 8`;
    const sub = this.sim.party ? (g.turn === ME ? '🐚 Shells start' : '⭐ Starfish start') : `${g.fading ? '🫧 Fading shells' : '🐚 Classic'} · vs ${this.sim.botName}${this.sim.tries ? ' · rematch' : ''}`;
    this.banner = { text, sub, t0: performance.now() };
  }

  cellAt(px, py) {
    const { x, y, s } = this.board;
    const c = Math.floor(((px - x) / s) * 3), r = Math.floor(((py - y) / s) * 3);
    return c >= 0 && c < 3 && r >= 0 && r < 3 ? r * 3 + c : -1;
  }
  cellCenter(i) {
    const { x, y, s } = this.board;
    return { cx: x + ((i % 3) + 0.5) * (s / 3), cy: y + (Math.floor(i / 3) + 0.5) * (s / 3) };
  }

  tap(e) {
    const r = this.canvas.getBoundingClientRect();
    const i = this.cellAt(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) this.tryPlace(i);
  }

  tryPlace(i) {
    if (this.queue.length || this.winLine || this.sim.over) return;
    if (!this.sim.party && !this.sim.myTurn()) return;
    if (this.game.b[i]) { sfx.bad(); this.press = { i, t0: performance.now(), bad: true }; haptic(8); return; }
    const res = this.sim.place(i);
    if (!res.ok) return;
    this.press = { i, t0: performance.now() };
    const [mine, ...rest] = res.events;
    this.show(mine);
    this.playEvents(rest, BOT_DELAY);
    if (res.end) this.queueEnd(res.end, res.next || []);
    this.hooks.onChange?.(this.sim);
  }

  /** Bot moves (and anything else) shown one after another. */
  playEvents(list, delay) {
    for (const ev of list) {
      if (!ev) continue;
      this.queue.push({ wait: delay, think: ev.who === BOT && !this.sim.party, run: () => this.show(ev) });
    }
  }

  show(ev) {
    const now = performance.now();
    if (ev.removed >= 0 && this.cells[ev.removed]) {
      const { cx, cy } = this.cellCenter(ev.removed);
      this.cells[ev.removed] = { ...this.cells[ev.removed], gone: now };
      this.fx.bubbles(cx, cy, 12, this.board.s / 6);
      sfx.swap();
    }
    this.cells[ev.cell] = { who: ev.who, t0: now, seq: this.seq++ };
    this.shownTurn = ev.who === ME ? BOT : ME;
    const { cx, cy } = this.cellCenter(ev.cell);
    this.fx.ring(cx, cy, ev.who === ME ? '#ffd1e6' : '#ffe2b8', this.board.s / 8);
    if (!this.reduced) this.fx.bubbles(cx, cy + this.board.s / 12, 6, this.board.s / 8);
    if (ev.who === ME) { sfx.place(); haptic(10); } else sfx.tap();
    this.hooks.onChange?.(this.sim);
  }

  queueEnd(end, next) {
    this.queue.push({ wait: 260, run: () => {
      const now = performance.now();
      if (this.sim.party) this.setControls(); // the tally under the board updates straight away
      if (end.line) this.winLine = { line: end.line, t0: now, who: end.winner };
      else this.winLine = { line: null, t0: now, who: null };
      const { W, H } = this;
      if (end.winner === ME && !this.sim.party) {
        sfx.win(); haptic(30);
        if (!this.reduced) this.fx.confetti(W, H, 110);
        this.fx.text(W / 2, this.board.y + this.board.s / 2, `+${end.gained}`, '#ffe066', 44);
      } else if (end.winner === BOT && !this.sim.party) {
        sfx.lose(); haptic(60);
        this.shake.kick(1);
        if (end.pearls >= 0) this.fx.text(W / 2, this.board.y + this.board.s / 2, `−1 🫧 · ${end.pearls} left`, '#ffd1d1', 30);
      } else if (end.winner) {
        if (this.sim.party) this.setControls();
        sfx.fanfare(end.match ? 6 : 3);
        if (!this.reduced) this.fx.confetti(W, H, 80);
        this.fx.text(W / 2, this.board.y + this.board.s / 2, end.reason, '#ffe066', 34);
      } else {
        sfx.bad();
        this.fx.text(W / 2, this.board.y + this.board.s / 2, this.sim.party ? 'Draw!' : `Draw · +${end.gained}`, '#cfe8ff', 30);
      }
    } });
    this.queue.push({ wait: end.match ? END_HOLD + 1200 : END_HOLD, run: () => {
      this.winLine = null;
      if (this.sim.party) {
        this.sim.newRound();
        this.syncFromGame();
        this.showBanner();
        this.setControls();
        return;
      }
      this.hooks.onRound?.(end);
      if (this.sim.over) { this.finish(); return; }
      this.syncFromGame(next);
      this.showBanner();
      this.setControls();
      this.hooks.onChange?.(this.sim);
      this.playEvents(next, BOT_DELAY + 300);
    } });
  }

  finish() {
    if (this.overSent) return;
    this.overSent = true;
    this.hooks.onOver?.();
  }

  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // timed queue
    if (this.queue.length) {
      const q = this.queue[0];
      q.start ??= now;
      this.thinking = !!q.think;
      if (now - q.start >= (this.reduced ? Math.min(q.wait, 250) : q.wait)) { this.queue.shift(); this.thinking = false; q.run(); }
    } else this.thinking = false;
    if (this.sim.over && !this.queue.length && !this.overSent && !this.sim.party) this.finish();
    this.fx.update(dt);
    this.draw(now, dt);
  }

  // ------------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    this.shake.apply(ctx, dt);
    this.drawPlayers(now);
    this.drawBoard(now);
    for (let i = 0; i < 9; i++) this.drawCell(i, now);
    this.drawWin(now);
    ctx.restore();
    this.fx.draw(ctx);
    this.drawBanner(now);
  }

  drawPlayers(now) {
    const { ctx, W } = this;
    const g = this.game;
    const h = Math.min(64, this.board.y - 12);
    const y = 8, w = (W - 36) / 2;
    const sides = [
      { who: ME, x: 12, name: this.sim.party ? 'Player 1' : 'You', icon: 'shell' },
      { who: BOT, x: 24 + w, name: this.sim.party ? 'Player 2' : this.sim.botName, icon: 'star' },
    ];
    for (const sd of sides) {
      const active = !g.over && this.shownTurn === sd.who && !this.winLine;
      ctx.save();
      roundRect(ctx, sd.x, y, w, h, 16);
      ctx.fillStyle = active ? 'rgba(255,255,255,0.22)' : 'rgba(0,20,60,0.35)';
      ctx.fill();
      if (active) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = `rgba(255,236,150,${0.6 + 0.4 * Math.sin(now / 220)})`;
        ctx.stroke();
      }
      const r = h * 0.32;
      if (sd.icon === 'shell') drawShell(ctx, sd.x + h * 0.5, y + h / 2, r, 1, now);
      else drawStarfish(ctx, sd.x + h * 0.5, y + h / 2, r, 1, now);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const tx = sd.x + h * 0.95, room = w - h * 0.95 - 10;
      fitText(ctx, sd.name, tx, y + h * 0.38, room, Math.round(h * 0.24), `800 {s}px ui-rounded, system-ui, sans-serif`);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      const sub = sd.who === BOT && this.thinking ? `thinking${'.'.repeat(1 + (Math.floor(now / 250) % 3))}` : active ? (sd.who === ME && !this.sim.party ? 'your turn!' : 'to move') : '';
      fitText(ctx, sub, tx, y + h * 0.68, room, Math.round(h * 0.19), `600 {s}px ui-rounded, system-ui, sans-serif`);
      ctx.restore();
    }
  }

  drawBoard(now) {
    const { ctx } = this;
    const { x, y, s } = this.board;
    // the pool: deep teal water with a lighter rim and a soft shimmer
    ctx.save();
    ctx.shadowColor = 'rgba(0,10,40,0.45)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 10;
    roundRect(ctx, x, y, s, s, s * 0.08);
    const g = ctx.createLinearGradient(x, y, x, y + s);
    g.addColorStop(0, '#3fd2e6'); g.addColorStop(1, '#0e6aa8');
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, x, y, s, s, s * 0.08);
    ctx.clip();
    // caustic shimmer: soft bright bands drifting across
    if (!this.reduced) {
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 4; k++) {
        const ph = now / 2600 + k * 1.7;
        const cx = x + s * (0.5 + 0.45 * Math.sin(ph)), cy = y + s * (0.5 + 0.45 * Math.cos(ph * 0.8 + k));
        const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.45);
        rg.addColorStop(0, 'rgba(180,255,255,0.12)'); rg.addColorStop(1, 'rgba(180,255,255,0)');
        ctx.fillStyle = rg; ctx.fillRect(x, y, s, s);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // sandy dots on the floor of the pool
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let i = 0; i < 40; i++) { const px = x + ((i * 97) % 100) / 100 * s, py = y + ((i * 61) % 100) / 100 * s; ctx.beginPath(); ctx.arc(px, py, 2 + (i % 3), 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    // rim
    ctx.save();
    roundRect(ctx, x, y, s, s, s * 0.08);
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.stroke();
    ctx.restore();
    // the grid: four wavy rope lines
    ctx.save();
    ctx.lineCap = 'round';
    for (let k = 1; k <= 2; k++) {
      for (const vertical of [true, false]) {
        const p = (vertical ? x : y) + (s * k) / 3;
        ctx.beginPath();
        for (let t = 0; t <= 1.0001; t += 0.05) {
          const along = (vertical ? y : x) + s * 0.07 + t * s * 0.86;
          const wob = this.reduced ? 0 : Math.sin(t * 9 + now / 600 + k) * 2.2;
          const px = vertical ? p + wob : along, py = vertical ? along : p + wob;
          if (t === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.lineWidth = s * 0.028; ctx.strokeStyle = 'rgba(0,40,80,0.35)'; ctx.stroke();
        ctx.lineWidth = s * 0.018; ctx.strokeStyle = 'rgba(240,255,255,0.9)'; ctx.stroke();
      }
    }
    ctx.restore();
    // pressed cell feedback
    if (this.press && now - this.press.t0 < 350) {
      const t = (now - this.press.t0) / 350;
      const { cx, cy } = this.cellCenter(this.press.i);
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = this.press.bad ? 'rgba(255,90,90,0.5)' : 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.arc(cx, cy, (s / 7) * (0.6 + t * 0.6), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  drawCell(i, now) {
    const c = this.cells[i];
    if (!c) return;
    const { ctx } = this;
    const { cx, cy } = this.cellCenter(i);
    const R = this.board.s / 3 * 0.32;
    let scale = 1, alpha = 1;
    if (c.t0) { const t = clamp((now - c.t0) / 520, 0, 1); scale = this.reduced ? 1 : ease.outElastic(t); }
    if (c.gone) {
      const t = clamp((now - c.gone) / 380, 0, 1);
      scale *= 1 - t; alpha = 1 - t;
      if (t >= 1) { this.cells[i] = null; return; }
    }
    // fading mode: the piece that washes away next is dim and wobbles
    const g = this.game;
    // (the mover's piece pulses; the other side's next one is shown dimmer and still)
    if (!c.gone && g.fading && !this.winLine && this.oldestShown(c.who) === i) {
      if (c.who === this.shownTurn) { alpha *= 0.45 + 0.15 * Math.sin(now / 160); scale *= 1 + 0.04 * Math.sin(now / 90); }
      else alpha *= 0.62;
    }
    // the winning line bounces
    let lift = 0;
    if (this.winLine?.line?.includes(i)) {
      const t = (now - this.winLine.t0) / 1000;
      lift = this.reduced ? 0 : Math.abs(Math.sin(t * 9 + this.winLine.line.indexOf(i))) * R * 0.25 * Math.max(0, 1 - t / 1.5);
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    // soft shadow on the pool floor
    ctx.fillStyle = 'rgba(0,30,60,0.3)';
    ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.85, R * 0.8 * scale, R * 0.22 * scale, 0, 0, Math.PI * 2); ctx.fill();
    if (c.who === ME) drawShell(ctx, cx, cy - lift, R, scale, now);
    else drawStarfish(ctx, cx, cy - lift, R, scale, now);
    ctx.restore();
  }

  drawWin(now) {
    const w = this.winLine;
    if (!w?.line) return;
    const { ctx } = this;
    const a = this.cellCenter(w.line[0]), b = this.cellCenter(w.line[2]);
    const t = clamp((now - w.t0) / 450, 0, 1);
    const ex = a.cx + (b.cx - a.cx) * ease.outCubic(t), ey = a.cy + (b.cy - a.cy) * ease.outCubic(t);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.shadowColor = w.who === ME ? '#ffe066' : '#ff8a5c'; ctx.shadowBlur = 18;
    ctx.strokeStyle = w.who === ME ? 'rgba(255,236,120,0.95)' : 'rgba(255,150,100,0.95)';
    ctx.lineWidth = this.board.s * 0.045;
    ctx.beginPath(); ctx.moveTo(a.cx, a.cy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.restore();
  }

  drawBanner(now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / 1700;
    if (t >= 1) { this.banner = null; return; }
    const { ctx, W } = this;
    const inT = clamp(t / 0.2, 0, 1), outT = clamp((t - 0.75) / 0.25, 0, 1);
    const y = this.board.y + this.board.s / 2;
    const x = W / 2 + (1 - ease.outBack(inT)) * -W * 0.6 + ease.inOutCubic(outT) * W * 0.8;
    ctx.save();
    ctx.globalAlpha = 1 - outT;
    const w = Math.min(W - 40, 300), h = 74;
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 20);
    const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    g.addColorStop(0, '#ff7eb6'); g.addColorStop(1, '#7c4dff');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, b.text, x, y - 12, w - 28, 26, '900 {s}px ui-rounded, system-ui, sans-serif');
    fitText(ctx, b.sub, x, y + 16, w - 28, 14, '700 {s}px ui-rounded, system-ui, sans-serif');
    ctx.restore();
  }
}

// ---------------------------------------------------------------- pieces
/** A glossy pink spiral shell. */
export function drawShell(ctx, x, y, R, scale = 1, now = 0) {
  if (scale <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(-0.25);
  // body
  const g = ctx.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R * 1.1);
  g.addColorStop(0, '#ffe3f0'); g.addColorStop(0.45, '#ff8fc0'); g.addColorStop(1, '#d6337a');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#7a1240'; ctx.lineWidth = R * 0.1;
  ctx.beginPath();
  ctx.moveTo(-R * 0.95, R * 0.35);
  ctx.bezierCurveTo(-R * 1.1, -R * 0.8, R * 0.6, -R * 1.15, R * 0.95, -R * 0.2);
  ctx.bezierCurveTo(R * 1.15, R * 0.5, R * 0.2, R * 0.95, -R * 0.95, R * 0.35);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  // spiral
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = R * 0.08; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let a = 0; a < Math.PI * 4.2; a += 0.15) {
    const rr = R * 0.08 + a * R * 0.055;
    const px = R * 0.15 + Math.cos(a) * rr, py = -R * 0.05 + Math.sin(a) * rr;
    if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  // ridges
  ctx.strokeStyle = 'rgba(122,18,64,0.35)'; ctx.lineWidth = R * 0.05;
  for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(-R * 0.55, R * 0.25, R * (0.35 + k * 0.18), -1.2, 0.2); ctx.stroke(); }
  // glint
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.ellipse(-R * 0.35, -R * 0.45, R * 0.2, R * 0.09, -0.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** A chubby orange starfish with a smile. */
export function drawStarfish(ctx, x, y, R, scale = 1, now = 0) {
  if (scale <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(Math.sin(now / 900) * 0.06);
  const g = ctx.createRadialGradient(-R * 0.2, -R * 0.3, R * 0.1, 0, 0, R * 1.1);
  g.addColorStop(0, '#fff0c4'); g.addColorStop(0.45, '#ffb347'); g.addColorStop(1, '#f2652a');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#8a2e05'; ctx.lineWidth = R * 0.1; ctx.lineJoin = 'round';
  starPath(ctx, 0, 0, R * 1.05, R * 0.5, 5);
  ctx.fill(); ctx.stroke();
  // little bumps
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5;
    for (const d of [0.45, 0.7]) { ctx.beginPath(); ctx.arc(Math.cos(a) * R * d, Math.sin(a) * R * d, R * 0.06, 0, Math.PI * 2); ctx.fill(); }
  }
  // face
  ctx.fillStyle = '#3b1500';
  ctx.beginPath(); ctx.arc(-R * 0.16, -R * 0.05, R * 0.07, 0, Math.PI * 2); ctx.arc(R * 0.16, -R * 0.05, R * 0.07, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3b1500'; ctx.lineWidth = R * 0.05;
  ctx.beginPath(); ctx.arc(0, R * 0.06, R * 0.12, 0.2, Math.PI - 0.2); ctx.stroke();
  ctx.restore();
}

export function hud(sim) {
  if (sim.party) return [{ label: 'Round', value: String(sim.round), big: true }, { label: '🐚 vs ⭐', value: `${sim.tally[ME]} – ${sim.tally[BOT]}` }];
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Table', value: `🪑 ${sim.table}/8` },
    { label: 'Pearls', value: `${'🫧'.repeat(Math.max(0, sim.pearls))}${'⚪'.repeat(Math.max(0, 2 - Math.max(0, sim.pearls)))}`, warn: sim.pearls <= 0 },
  ];
}

export const HOW = `<div class="tip">🐚 Tap a spot to place your shell. Get <b>three in a row</b> – across, down or diagonal – before the starfish do.</div>
<div class="tip">🫧 Every other table is <b>Fading shells</b>: each side keeps only its <b>3 newest</b> pieces. Place a 4th and your oldest (the dim one) washes away – the bot's next one to go is shown dimmer too.</div>
<div class="tip">🪜 <b>8 tables, 8 bots</b>, each one thinking further ahead. The early ones fall for a <b>fork</b> (two threats at once) – the last ones never lose a classic game.</div>
<div class="tip">🏆 A <b>win</b> climbs and builds a 🔥 streak. A <b>draw</b> still climbs, for fewer points. A <b>loss</b> costs a pearl 🫧 (you have 2) and you replay the table – lose with none left and the run ends.</div>
<div class="tip">⚡ Quick wins score extra, and clearing all 8 tables earns a big bonus. Only your first try at the daily counts. Keyboard: number keys 1–9 match the number pad.</div>`;
