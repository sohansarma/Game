// Pickleball renderer + input. A sunlit court on a pier out at sea, seen
// from behind your baseline in true perspective: projected lines, a sagging
// net with mesh and tape, jointed players with run cycles and real swings,
// a ball with shadow and trail, predicted-landing markers, referee calls,
// rule hints, a broadcast scoreboard and touch / keyboard controls.
// The simulation is deterministic; this only draws it and feeds it buttons.
import { TPS, HALF_W, HALF_L, KITCHEN, NET_POST, netH, L, R, U, D, DINK, DRIVE, LOB, predictPath, inCourt, MATCHES, SERVE_CLOCK, BALL_R } from './pickleball.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const STEP = 1000 / TPS;
const KEYS = { ArrowLeft: L, a: L, ArrowRight: R, d: R, ArrowUp: U, w: U, ArrowDown: D, s: D, j: DINK, z: DINK, k: DRIVE, x: DRIVE, ' ': DRIVE, l: LOB, c: LOB };
const ME = { shirt: '#ff7a29', shorts: '#1b2a4a', skin: '#f2c18d', paddle: '#ffd23f', cap: '#ffffff', hair: '#4e342e' };
const GOOD = '#7cff9b', BAD = '#ff6b6b', GOLD = '#ffd45e', CYAN = '#8ff3ff';
const FANS = ['🐠', '🐡', '🦀', '🐙', '🐳', '🦭', '🐢', '🦐', '🐬', '🦞', '🐟', '🪼'];

// Arm swings: start → end angle (0 = hanging down, + = out to the hitting side and up), for forehand.
const SWINGS = {
  drive: [1.95, -1.2, 12], smash: [2.95, -0.7, 12], dink: [0.95, -0.05, 14], drop: [1.1, 0.1, 14],
  lob: [0.25, 2.5, 14], block: [0.9, 0.05, 10], ret: [1.7, -0.9, 13],
  sHard: [0.2, 2.55, 12], sSoft: [0.35, 2.2, 14], sLob: [0.3, 2.75, 14],
};

const coachKey = 'tidepop.pb.coach';

export default class PickleballView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.controls = controls; this.sim = sim; this.hooks = hooks; this.reduced = reducedMotion;
    this.fx = new Particles(); this.shake = new Shake();
    this.destroyed = false; this.overSent = false;
    this.stick = 0; this.keys = 0; this.taps = 0;
    this.acc = 0; this.nextN = 0; this.t = 0;
    this.trail = [];
    this.banners = [];
    this.marks = [];   // bounce marks (out = red X)
    this.puffs = [];   // bounce dust rings
    this.land = null;  // predicted landing of a ball coming your way
    this.netWobble = null;
    this.flash = 0; this.flashCol = '#fff';
    this.chip = null;
    this.cheer = 0;
    this.scoreBump = [0, 0];
    this.celebrate = null;
    this.fans = Array.from({ length: 30 }, (_, i) => ({ e: FANS[(i * 7 + 3) % FANS.length], row: i % 3, x: -14 + ((i * 9.7) % 28), ph: i * 1.37 }));
    this.glints = Array.from({ length: 46 }, (_, i) => ({ x: ((i * 37.7) % 120) - 60, y: ((i * 53.3) % 170) - 50, ph: i * 0.9, w: 0.8 + ((i * 13) % 7) / 4 }));
    this.buildControls();
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onKeyDown = (e) => this.key(e, true);
    this.onKeyUp = (e) => this.key(e, false);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.onBlur = () => { this.stick = 0; this.keys = 0; this.taps = 0; this.knob(0, 0); this.push(); };
    window.addEventListener('blur', this.onBlur);
    this.prev = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  // ------------------------------------------------------------ controls
  buildControls() {
    this.controls.innerHTML = `<div class="pb-controls">
      <div class="pb-stick" role="application" aria-label="Move: drag the stick"><div class="pb-ring"></div><div class="pb-knob"></div></div>
      <div class="pb-mid"><div class="pb-hint" aria-live="polite"></div></div>
      <div class="pb-shots">
        <button class="pb-b pb-lob" data-m="${LOB}" aria-label="Lob"><b>LOB</b><small>high &amp; deep</small></button>
        <button class="pb-b pb-dink" data-m="${DINK}" aria-label="Dink or drop shot"><b>DINK</b><small>soft</small></button>
        <button class="pb-b pb-drive" data-m="${DRIVE}" aria-label="Drive or smash"><b>DRIVE</b><small>hard</small></button>
      </div></div>`;
    this.stickEl = this.controls.querySelector('.pb-stick');
    this.knobEl = this.controls.querySelector('.pb-knob');
    this.hintEl = this.controls.querySelector('.pb-hint');
    this.shotEls = [...this.controls.querySelectorAll('.pb-b')];
    // the stick: 8 directions from the drag
    let sid = null;
    const move = (e) => {
      const r = this.stickEl.getBoundingClientRect();
      const R0 = r.width / 2;
      let dx = (e.clientX - (r.left + R0)) / R0, dy = (e.clientY - (r.top + R0)) / R0;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      this.knob(dx, dy);
      let bits = 0;
      if (m > 0.22) {
        if (dx < -0.38) bits |= L; else if (dx > 0.38) bits |= R;
        if (dy < -0.38) bits |= U; else if (dy > 0.38) bits |= D;
      }
      if (bits !== this.stick) { this.stick = bits; this.push(); }
    };
    this.stickEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sid = e.pointerId;
      try { this.stickEl.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
      this.stickEl.classList.add('on');
      move(e);
    });
    this.stickEl.addEventListener('pointermove', (e) => { if (e.pointerId === sid) move(e); });
    const end = (e) => { if (e.pointerId !== sid) return; sid = null; this.stickEl.classList.remove('on'); this.knob(0, 0); this.stick = 0; this.push(); };
    this.stickEl.addEventListener('pointerup', end);
    this.stickEl.addEventListener('pointercancel', end);
    this.stickEl.addEventListener('lostpointercapture', end);
    for (const b of this.shotEls) {
      const bits = Number(b.dataset.m);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('down');
        this.taps |= bits; this.push();
        sfx.tap();
      });
      const up = () => { if (!b.classList.contains('down')) return; b.classList.remove('down'); this.taps &= ~bits; this.push(); };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  knob(dx, dy) {
    if (this.knobEl) this.knobEl.style.transform = `translate(calc(-50% + ${dx * 34}px), calc(-50% + ${dy * 34}px))`;
  }

  key(e, down) {
    const bits = KEYS[e.key] ?? KEYS[e.key?.toLowerCase?.()];
    if (!bits || e.repeat || document.querySelector('.modal.open')) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(e.key)) e.preventDefault();
    if (down) this.keys |= bits; else this.keys &= ~bits;
    this.push();
  }

  /** Hand the current button state to the simulation. */
  push() {
    const sim = this.sim;
    if (sim.over || this.paused()) return;
    let mask = (this.stick | this.keys | this.taps) & 127;
    // a tap pressed and released inside one tick would never be seen: hold it until the next tick
    const fresh = mask & ~sim.mask;
    if (fresh) { this.freshBits = fresh; this.freshTick = sim.tick; }
    const lost = sim.mask & ~mask & (this.freshBits || 0);
    if (lost && sim.tick === this.freshTick) { mask |= lost; this.redo = true; }
    const before = sim.log.length;
    sim.input(sim.tick, mask);
    if (sim.log.length !== before) this.hooks.onChange?.(sim);
  }

  paused() { return !!document.querySelector('.modal.open') || document.hidden; }

  // ------------------------------------------------------------ layout & camera
  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const ins = playInsets(this.canvas);
    this.T = ins.top;
    const cr = this.controls.getBoundingClientRect(), cv = this.canvas.getBoundingClientRect();
    const ctrlTop = cr.height ? cr.top - cv.top : H;
    this.boardTop = this.T + 50;
    this.boardBottom = Math.max(this.boardTop + 200, Math.min(H - 8, ctrlTop + 26));
    // pause button position, so the scoreboard sits beside it
    const scr = this.canvas.closest('.screen');
    const pb = scr?.querySelector('#ar-pause')?.getBoundingClientRect();
    this.sbX = pb && pb.width ? Math.round(pb.right - cv.left + 8) : 10;
    this.sbY = pb && pb.width ? Math.round(pb.top - cv.top) : Math.max(8, this.T - 44);
    this.setupCamera();
    this.buildLayers();
  }

  /** Picks the camera pitch that shows the whole court as large as possible (steeper on tall screens). */
  setupCamera() {
    const W = this.W, top = this.boardTop, bottom = this.boardBottom;
    const pts = [[-12.5, -24.5, 0], [12.5, -24.5, 0], [-12.5, 25, 0], [12.5, 25, 0], [0, -23, 6.4], [0, 24.5, 7.6]];
    let best = null;
    for (let deg = 28; deg <= 68; deg += 1) {
      const th = (deg * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th), Dd = 72, ly = 1.2;
      const cy = ly - Dd * c, cz = Dd * s;
      let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
      for (const [x, y, z] of pts) {
        const d = (y - cy) * c - (z - cz) * s, u = x / d, v = -((y - cy) * s + (z - cz) * c) / d;
        minx = Math.min(minx, u); maxx = Math.max(maxx, u); miny = Math.min(miny, v); maxy = Math.max(maxy, v);
      }
      const F = Math.min((W - 14) / (maxx - minx), (bottom - top) / (maxy - miny));
      const score = F * (1 - 0.0045 * (deg - 28));
      if (!best || score > best.score) best = { score, F, c, s, cy, cz, minx, maxx, miny, maxy };
    }
    best.X0 = W / 2 - (best.F * (best.minx + best.maxx)) / 2;
    best.Y0 = (top + bottom) / 2 - (best.F * (best.miny + best.maxy)) / 2;
    this.cam = best;
  }

  /** World (ft) → screen (px); k = px per ft at that depth. */
  P(x, y, z = 0) {
    const c = this.cam, d = (y - c.cy) * c.c - (z - c.cz) * c.s, k = c.F / Math.max(1, d);
    return { x: c.X0 + x * k, y: c.Y0 - ((y - c.cy) * c.s + (z - c.cz) * c.c) * k, k };
  }

  poly(ctx, pts) {
    ctx.beginPath();
    pts.forEach(([x, y, z], i) => { const p = this.P(x, y, z || 0); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.closePath();
  }
  rect(ctx, x0, y0, x1, y1, z = 0) { this.poly(ctx, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]); }

  /** An affine transform that draws flat on the ground (or a wall) around a world point, in ft units. */
  plane(ctx, x, y, z, wall = false) {
    const o = this.P(x, y, z), ax = this.P(x + 1, y, z), ay = wall ? this.P(x, y, z + 1) : this.P(x, y + 1, z);
    const { dpr } = this;
    ctx.setTransform((ax.x - o.x) * dpr, (ax.y - o.y) * dpr, -(ay.x - o.x) * dpr, -(ay.y - o.y) * dpr, o.x * dpr, o.y * dpr);
  }

  layer() {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(this.W * this.dpr)); c.height = Math.max(1, Math.round(this.H * this.dpr));
    const x = c.getContext('2d'); x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    return [c, x];
  }

  buildLayers() {
    if (typeof document === 'undefined') return;
    const [g, ctx] = this.layer();
    // --- the pier deck
    const DX = 22, DY0 = -42, DY1 = 37;
    ctx.fillStyle = '#7a5532';
    this.poly(ctx, [[-DX, DY1, 0], [DX, DY1, 0], [DX, DY1, -1.6], [-DX, DY1, -1.6]]); ctx.fill(); // far edge face
    for (const sx of [-1, 1]) { this.poly(ctx, [[sx * DX, DY0, 0], [sx * DX, DY1, 0], [sx * DX, DY1, -1.6], [sx * DX, DY0, -1.6]]); ctx.fillStyle = '#6b4a2b'; ctx.fill(); }
    const dg = ctx.createLinearGradient(0, this.P(0, DY1).y, 0, this.P(0, -30).y);
    dg.addColorStop(0, '#b98a5c'); dg.addColorStop(1, '#d9ab78');
    ctx.fillStyle = dg; this.rect(ctx, -DX, DY0, DX, DY1); ctx.fill();
    ctx.lineWidth = 1;
    for (let y = DY0, row = 0; y < DY1; y += 1.35, row++) {
      ctx.strokeStyle = 'rgba(92,58,28,0.32)';
      const a = this.P(-DX, y), b = this.P(DX, y);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(92,58,28,0.22)';
      for (let x = -DX + ((row * 4.7) % 7); x < DX; x += 7) { const p = this.P(x, y), q = this.P(x, y + 1.35); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    }
    // foam where the sea meets the pier
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2;
    this.poly(ctx, [[-DX - 0.4, DY0, -1.6], [-DX - 0.4, DY1 + 0.4, -1.6], [DX + 0.4, DY1 + 0.4, -1.6], [DX + 0.4, DY0, -1.6]]); ctx.stroke();
    // --- surround and court
    const ag = ctx.createLinearGradient(0, this.P(0, 31).y, 0, this.P(0, -31).y);
    ag.addColorStop(0, '#2a7454'); ag.addColorStop(1, '#33916a');
    ctx.fillStyle = ag; this.rect(ctx, -15.5, -31, 15.5, 31); ctx.fill();
    const cg = ctx.createLinearGradient(0, this.P(0, HALF_L).y, 0, this.P(0, -HALF_L).y);
    cg.addColorStop(0, '#1f5a9c'); cg.addColorStop(1, '#2a6cb6');
    ctx.fillStyle = cg; this.rect(ctx, -HALF_W, -HALF_L, HALF_W, HALF_L); ctx.fill();
    const kg = ctx.createLinearGradient(0, this.P(0, KITCHEN).y, 0, this.P(0, -KITCHEN).y);
    kg.addColorStop(0, '#2f86cf'); kg.addColorStop(1, '#3794e0');
    ctx.fillStyle = kg; this.rect(ctx, -HALF_W, -KITCHEN, HALF_W, KITCHEN); ctx.fill(); // the kitchens: a lighter blue
    // a soft sheen and a fine sand-grain texture
    const mid = this.P(-3, 4), sh = ctx.createRadialGradient(mid.x, mid.y, 4, mid.x, mid.y, this.W * 0.6);
    sh.addColorStop(0, 'rgba(255,255,255,0.12)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save(); this.rect(ctx, -15.5, -31, 15.5, 31); ctx.clip(); ctx.fillStyle = sh; ctx.fillRect(0, 0, this.W, this.H);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 900; i++) { const p = this.P(-15.5 + rnd() * 31, -31 + rnd() * 62); ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; ctx.fillRect(p.x, p.y, 1.2, 1.2); }
    ctx.restore();
    // lines (2" wide, drawn as real quads so they thin out with distance)
    const LW = 2 / 12, h = LW / 2;
    ctx.fillStyle = '#f4f8ff';
    const lx = (y) => { this.rect(ctx, -HALF_W - h, y - h, HALF_W + h, y + h); ctx.fill(); };
    const ly = (x, y0, y1) => { this.rect(ctx, x - h, y0, x + h, y1); ctx.fill(); };
    lx(-HALF_L); lx(HALF_L); lx(-KITCHEN); lx(KITCHEN);
    ly(-HALF_W, -HALF_L, HALF_L); ly(HALF_W, -HALF_L, HALF_L);
    ly(0, -HALF_L, -KITCHEN); ly(0, KITCHEN, HALF_L);
    // painted lettering on the surround
    ctx.save();
    this.plane(ctx, 0, 26.6, 0);
    ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 3.1px ${FONT}`; ctx.fillText('TIDEPOP', 0, 0);
    ctx.restore();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // the net's shadow (sun high on the far left)
    ctx.fillStyle = 'rgba(0,20,40,0.16)';
    this.poly(ctx, [[-NET_POST, 0, 0], [NET_POST, 0, 0], [NET_POST + 1.4, -3.6, 0], [-NET_POST + 1.4, -3.4, 0]]); ctx.fill();
    this.bg = g;

    // --- walls in front of the stands: far windscreen and low side boards
    const [w, wx] = this.layer();
    for (const sx of [-1, 1]) {
      wx.fillStyle = 'rgba(12,40,64,0.9)';
      this.poly(wx, [[sx * 15.5, -31, 0], [sx * 15.5, 31, 0], [sx * 15.5, 31, 2.6], [sx * 15.5, -31, 2.6]]); wx.fill();
      wx.strokeStyle = 'rgba(160,220,255,0.55)'; wx.lineWidth = 2;
      const a = this.P(sx * 15.5, -31, 2.6), b = this.P(sx * 15.5, 31, 2.6); wx.beginPath(); wx.moveTo(a.x, a.y); wx.lineTo(b.x, b.y); wx.stroke();
    }
    const wg = wx.createLinearGradient(0, this.P(0, 31, 4.4).y, 0, this.P(0, 31, 0).y);
    wg.addColorStop(0, '#16426a'); wg.addColorStop(1, '#0b2440');
    wx.fillStyle = wg; this.poly(wx, [[-15.5, 31, 0], [15.5, 31, 0], [15.5, 31, 4.4], [-15.5, 31, 4.4]]); wx.fill();
    wx.strokeStyle = 'rgba(180,230,255,0.7)'; wx.lineWidth = 2;
    { const a = this.P(-15.5, 31, 4.4), b = this.P(15.5, 31, 4.4); wx.beginPath(); wx.moveTo(a.x, a.y); wx.lineTo(b.x, b.y); wx.stroke(); }
    wx.save(); this.plane(wx, 0, 31, 2.2, true);
    wx.textAlign = 'center'; wx.textBaseline = 'middle';
    wx.font = `900 1.9px ${FONT}`; wx.fillStyle = '#ffd45e'; wx.fillText('TIDEPOP PICKLEBALL OPEN', 0, 0.05);
    wx.restore();
    this.walls = w;

    // --- the net, on its own layer so players can be drawn in front of or behind it
    const [n, nx] = this.layer();
    this.drawNet(nx, null);
    this.netLayer = n;

    // sea gradient (screen space): deep out at the horizon, turquoise close in
    const sea = this.ctx.createLinearGradient(0, 0, 0, this.H);
    sea.addColorStop(0, '#0a3f66'); sea.addColorStop(0.55, '#0f6c8f'); sea.addColorStop(1, '#19a3b4');
    this.seaGrad = sea;
  }

  drawNet(ctx, wob) {
    const N = 28;
    const top = (x) => netH(x) + (wob ? wob.a * Math.exp(-((x - wob.x) ** 2) / 6) : 0);
    // posts
    for (const sx of [-1, 1]) {
      const a = this.P(sx * NET_POST, 0, 0), b = this.P(sx * NET_POST, 0, 3.05);
      ctx.strokeStyle = '#1d2430'; ctx.lineWidth = Math.max(3, a.k * 0.28); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(1, a.k * 0.08);
      ctx.beginPath(); ctx.moveTo(a.x - a.k * 0.06, a.y); ctx.lineTo(b.x - b.k * 0.06, b.y); ctx.stroke();
    }
    // mesh body
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const x = -NET_POST + (2 * NET_POST * i) / N, p = this.P(x, 0, top(x)); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }
    for (let i = N; i >= 0; i--) { const x = -NET_POST + (2 * NET_POST * i) / N, p = this.P(x, 0, 0.05); ctx.lineTo(p.x, p.y); }
    ctx.closePath();
    ctx.fillStyle = 'rgba(8,14,24,0.42)'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.38)'; ctx.lineWidth = 0.8;
    for (let x = -NET_POST; x <= NET_POST; x += 0.45) { const a = this.P(x, 0, 0), b = this.P(x, 0, 3.2); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    for (let z = 0.15; z < 3.1; z += 0.3) { const a = this.P(-NET_POST, 0, z), b = this.P(NET_POST, 0, z); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.restore();
    // centre strap and top tape
    { const a = this.P(0, 0, 0.05), b = this.P(0, 0, top(0)); ctx.strokeStyle = 'rgba(245,248,255,0.92)'; ctx.lineWidth = Math.max(1.5, a.k * 0.17); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const x = -NET_POST + (2 * NET_POST * i) / N, p = this.P(x, 0, top(x)); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }
    ctx.strokeStyle = '#f6f8fc'; ctx.lineWidth = Math.max(2.5, this.P(0, 0, 3).k * 0.22); ctx.lineJoin = 'round'; ctx.stroke();
  }

  // ------------------------------------------------------------ main loop
  loop(now) {
    if (this.destroyed) return;
    const dtMs = Math.min(100, now - this.prev);
    this.prev = now;
    const dt = dtMs / 1000;
    this.t += dt;
    const sim = this.sim;
    if (!this.paused() && !sim.over) {
      this.acc += dtMs;
      let n = 0;
      while (this.acc >= STEP && n < 4 && !sim.over) {
        this.acc -= STEP; n++;
        sim.advance(sim.tick + 1);
        const b = sim.ball;
        if (b.shown) { this.trail.push({ x: b.x, y: b.y, z: b.z, live: b.live }); if (this.trail.length > 12) this.trail.shift(); }
      }
      if (this.acc > STEP * 4) this.acc = 0;
      if (this.redo && sim.tick > this.freshTick) { this.redo = false; this.freshBits = 0; this.push(); }
    }
    const evs = sim.events.filter((e) => e.n >= this.nextN);
    if (evs.length) { this.nextN = evs[evs.length - 1].n + 1; for (const e of evs) this.handle(e); }
    if (sim.over && !this.overSent) { this.overSent = true; this.hooks.onChange?.(sim); setTimeout(() => !this.destroyed && this.hooks.onOver?.(sim), this.reduced ? 300 : 700); }
    const hk = `${sim.points}|${sim.level}|${sim.sc[0]}|${sim.sc[1]}`;
    if (hk !== this.hk) { this.hk = hk; this.hooks.onChange?.(sim); }
    this.fx.update(dt);
    this.updateHint();
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  updateHint() {
    const sim = this.sim;
    let text = '', serving = false;
    if (sim.phase === 'serve' && sim.server === 0) {
      serving = true;
      const left = Math.ceil(sim.clock / TPS);
      text = left <= 5 ? `Serve! ${left}s` : 'Your serve';
    } else if (sim.phase === 'serve' || (sim.phase === 'rally' && sim.shotNo === 1 && sim.lastHitter === 1)) text = 'Let the serve bounce';
    const key = text + serving;
    if (key === this.hintKey) return;
    this.hintKey = key;
    this.hintEl.textContent = text;
    this.hintEl.classList.toggle('show', !!text);
    this.hintEl.classList.toggle('urgent', serving && sim.clock < 5 * TPS);
    this.controls.querySelector('.pb-controls')?.classList.toggle('serving', serving);
    const lbl = serving ? [['LOB', 'lob serve'], ['SOFT', 'safe serve'], ['POWER', 'fast serve']] : [['LOB', 'high & deep'], ['DINK', 'soft'], ['DRIVE', 'hard']];
    this.shotEls.forEach((b, i) => { b.innerHTML = `<b>${lbl[i][0]}</b><small>${lbl[i][1]}</small>`; });
  }

  // ------------------------------------------------------------ events → sound & effects
  coach(key, text) {
    let c; try { c = JSON.parse(localStorage.getItem(coachKey)) || {}; } catch { c = {}; }
    if (text === null) { if (c[key] !== 99) { c[key] = 99; try { localStorage.setItem(coachKey, JSON.stringify(c)); } catch { /* private mode */ } } return; }
    const now = performance.now();
    if ((c[key] || 0) >= 2 || (this.coachMsg && now - this.coachMsg.t0 < 4200)) return;
    c[key] = (c[key] || 0) + 1;
    try { localStorage.setItem(coachKey, JSON.stringify(c)); } catch { /* private mode */ }
    this.coachMsg = { text, t0: now, dur: 3600 };
  }

  banner(text, opts = {}) {
    this.banners.push({ text, t0: performance.now() + (opts.delay || 0), dur: opts.dur || 1500, col: opts.col || '#fff', sub: opts.sub || '', big: !!opts.big, chip: opts.chip || '' });
    if (this.banners.length > 4) this.banners.shift();
  }

  pan(x) { return clamp(x / 14, -0.8, 0.8); }

  handle(e) {
    const sim = this.sim, now = performance.now(), me = sim.p[0];
    const bot = sim.bot;
    switch (e.t) {
      case 'intro': {
        this.banners = []; this.marks = []; this.land = null; this.trail = [];
        this.banner(this.sim.single ? 'FRIENDLY GAME' : `MATCH ${e.match} OF ${MATCHES}`, { sub: `vs ${e.bot.icon} ${e.bot.name}`, col: GOLD, dur: 2600, big: true, chip: e.server === 0 ? '🪙 You won the toss · you serve' : `🪙 ${e.bot.short} won the toss · serves first` });
        sfx.whistle(true); sfx.applause(false);
        if (!this.sim.single && e.match === 1) this.coach('rules', 'Serve diagonally · let the return AND the 3rd shot bounce · never volley in the kitchen');
        break;
      }
      case 'call': {
        this.marks = this.marks.filter((m) => now - m.t0 < 400);
        this.land = null; this.trail = [];
        const sv = e.server, a = e.sc[sv], b = e.sc[1 - sv];
        const even = e.sc[sv] % 2 === 0;
        const who = sv === 0 ? 'You serve' : `${bot.short} serves`;
        this.banner(`${a} – ${b}`, { sub: `${who} · ${even ? 'right' : 'left'} court`, col: '#fff', dur: 1150, chip: e.matchPoint ? 'MATCH POINT' : e.gamePoint ? 'GAME POINT' : '' });
        break;
      }
      case 'serve': {
        sfx.pock(e.type === 'sHard' ? 0.9 : 0.5, this.pan(sim.ball.x));
        haptic(e.side === 0 ? 12 : 0);
        this.hitFx(e.side, e.type, false);
        if (e.side === 1) { this.predict(); this.coach('return', 'Let the serve BOUNCE before you hit it – stay back near your baseline'); }
        else { this.land = null; this.coach('serve', null); }
        break;
      }
      case 'hit': {
        sfx.pock(e.type === 'smash' ? 1 : e.type === 'drive' ? 0.8 : e.type === 'lob' ? 0.55 : 0.3, this.pan(e.x));
        this.hitFx(e.side, e.type, e.perfect);
        if (e.side === 1) this.predict(); else this.land = null;
        if (e.side === 0) {
          haptic(e.type === 'smash' ? [20, 20, 30] : 10);
          if (e.timing === 'perfect') this.coach('timing', null);
          else if (e.timing === 'late') this.coach('timing', 'Tap a shot a moment BEFORE the ball arrives – a green ring means perfect timing');
          if (e.n === 3 && me.y < -14) this.coach('move', 'Now move up to the kitchen line – just never volley from inside it');
        }
        break;
      }
      case 'bounce': {
        const p = this.P(e.x, e.y, 0);
        sfx.courtBounce(this.pan(e.x), e.second ? 0.6 : 1);
        this.puffs.push({ x: e.x, y: e.y, t0: now, col: e.good ? 'rgba(255,255,255,0.8)' : 'rgba(255,90,90,0.9)' });
        if (!e.good) this.marks.push({ x: e.x, y: e.y, t0: now });
        else if (!e.second) {
          // a close line call
          const dl = Math.min(Math.abs(Math.abs(e.x) - HALF_W), Math.abs(Math.abs(e.y) - HALF_L), sim.shotNo === 1 ? 99 : Math.abs(Math.abs(e.y) - KITCHEN));
          if (dl < 0.3) this.fx.text(p.x, p.y - 18, 'IN!', CYAN, 18);
        }
        if (e.side === 0 && this.land) this.land.done = true;
        break;
      }
      case 'net': this.netWobble = { x: e.x, t0: now }; sfx.netCord(); break;
      case 'point': this.onPoint(e); break;
      case 'match': {
        if (e.won) {
          this.banner(e.champion ? 'CHAMPION!' : 'YOU WIN!', { sub: `${e.sc[0]}–${e.sc[1]} vs ${e.bot.icon} ${e.bot.short} · +${e.bonus}`, col: GOLD, dur: 3600, big: true, delay: 900 });
          setTimeout(() => { if (!this.destroyed) { sfx.win(); if (!this.reduced) this.fx.confetti(this.W, this.H, e.champion ? 160 : 90); } }, 900);
          this.celebrate = { side: 0, t0: now + 900 };
          this.cheer = 1;
        } else {
          this.banner('MATCH OVER', { sub: `${e.bot.icon} ${e.bot.short} wins ${e.sc[1]}–${e.sc[0]}`, col: BAD, dur: 3600, big: true, delay: 900 });
          setTimeout(() => !this.destroyed && sfx.lose(), 900);
          this.celebrate = { side: 1, t0: now + 900 };
        }
        break;
      }
      default: break;
    }
  }

  /** Where the incoming ball will land: a ring on the court (red if it's going out – let it go!). */
  predict() {
    const pr = predictPath(this.sim.ball, 300);
    this.land = pr.land && pr.land.y < 0 ? { x: pr.land.x, y: pr.land.y, out: !this.landsIn(pr.land), t0: performance.now(), done: false } : null;
  }

  landsIn(l) {
    const sim = this.sim;
    if (sim.shotNo === 1) {
      const box = sim.box;
      return l.x * box.sx >= -BALL_R && Math.abs(l.x) <= HALF_W + BALL_R && l.y * box.sy > KITCHEN + BALL_R && Math.abs(l.y) <= HALF_L + BALL_R;
    }
    return inCourt(l.x, l.y);
  }

  hitFx(side, type, perfect) {
    const b = this.sim.ball, p = this.P(b.x, b.y, b.z);
    const big = type === 'smash' || type === 'drive' || type === 'sHard';
    this.fx.burst(p.x, p.y, perfect ? ['#fff', GOLD, '#fff6b0'] : ['#fff', '#eaff7a', '#c6f0ff'], big ? 16 : 9, big ? 230 : 140);
    this.fx.ring(p.x, p.y, perfect ? GOLD : '#ffffff', big ? 22 : 14);
    if (perfect) { this.fx.stars(p.x, p.y, 6, 26); this.fx.text(p.x, p.y - 26, 'PERFECT!', GOLD, 20); }
    if (type === 'smash') { this.shake.kick(this.reduced ? 0 : 0.7); this.fx.text(p.x, p.y - 30, side === 0 ? 'SMASH!' : 'SMASH!', side === 0 ? GOLD : BAD, 26); this.flash = 0.18; this.flashCol = '#fff'; }
  }

  onPoint(e) {
    const sim = this.sim, bot = sim.bot, now = performance.now();
    const mine = e.winner === 0, col = mine ? GOOD : BAD;
    const errer = e.by === 0 ? 'You' : bot.short;
    const T = {
      out: ['OUT!', `${errer} hit it ${this.outWhere()}`],
      net: ['NET!', `${errer === 'You' ? 'Your' : `${bot.short}'s`} shot didn't clear`],
      short: ['FAULT', "Didn't clear the net"],
      kitchen: ['KITCHEN FAULT!', `${errer === 'You' ? 'You' : bot.short} volleyed inside the non-volley zone`],
      momentum: ['KITCHEN FAULT!', 'Your momentum carried you into the kitchen after a volley'],
      twoBounce: ['FAULT · TWO-BOUNCE RULE', 'The return and the 3rd shot must bounce first'],
      kitchenServe: ['FAULT · SERVE IN THE KITCHEN', 'A serve must land past the kitchen line'],
      wrongBox: ['FAULT · WRONG COURT', 'Serve diagonally, into the cross court'],
      clock: ['FAULT · SERVE CLOCK', 'Serve within 10 seconds of the score call'],
      double: e.tag === 'ace' ? ['ACE!', 'Unreturnable serve'] : mine ? ['WINNER!', 'It bounced twice'] : [`POINT ${bot.short.toUpperCase()}`, 'It bounced twice'],
    }[e.why] || ['POINT', ''];
    const fault = ['kitchen', 'momentum', 'twoBounce', 'kitchenServe', 'wrongBox', 'clock', 'short'].includes(e.why);
    const chip = e.scored ? `+1 ${mine ? 'YOU' : bot.short.toUpperCase()}${e.sideOut ? ' · and the serve' : ''}` : `SIDE OUT · ${mine ? 'your' : `${bot.short}'s`} serve`;
    this.banner(T[0], { sub: T[1], col: e.tag === 'ace' || (mine && e.why === 'double') ? GOLD : fault ? '#ffb347' : col, dur: 1500, big: e.tag === 'ace', chip });
    if (e.scored) this.scoreBump[e.winner] = now;
    if (fault || e.why === 'out' || e.why === 'net') sfx.whistle();
    if (mine) {
      if (e.tag || e.rally >= 9) { sfx.applause(e.tag === 'ace' || e.rally >= 12); this.cheer = 1; }
      else sfx.applause(false);
      if (e.gained) { const p = { x: this.sbX + 120, y: this.sbY + 60 }; this.fx.text(p.x, p.y, `+${e.gained}`, GOLD, 18); }
      haptic(12);
    } else haptic([20, 30, 20]);
    if (e.rally >= 12) this.fx.text(this.W / 2, this.boardTop + 70, `${e.rally}-shot rally!`, CYAN, 20);
    if (e.why === 'twoBounce' && e.by === 0) this.coach('twobounce', 'Two-bounce rule: let the return of serve and the third shot bounce before hitting');
    if (e.why === 'kitchen' && e.by === 0) this.coach('kitchen', 'Back up behind the kitchen line to volley – or let the ball bounce first');
    this.celebrate = e.done ? this.celebrate : { side: e.winner, t0: now, small: true };
    this.land = null;
  }

  outWhere() {
    const b = this.marks[this.marks.length - 1];
    if (!b) return 'out';
    return Math.abs(b.x) > HALF_W ? 'wide' : 'long';
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, H, dpr, sim } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.shake.apply(ctx, dt, 9);
    // the sea, with drifting sun glints
    ctx.fillStyle = this.seaGrad; ctx.fillRect(-20, -20, W + 40, H + 40);
    for (const g of this.glints) {
      if (Math.abs(g.x) < 23 && g.y > -43 && g.y < 38) continue;
      const p = this.P(g.x + Math.sin(this.t * 0.3 + g.ph) * 1.5, g.y, -1.6);
      if (p.y < -10 || p.y > H + 10 || p.x < -20 || p.x > W + 20) continue;
      const a = 0.25 + 0.25 * Math.sin(this.t * 1.7 + g.ph);
      ctx.fillStyle = `rgba(220,250,255,${a})`;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, g.w * p.k * 1.2, Math.max(0.8, p.k * 0.18), 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.drawImage(this.bg, 0, 0, W, H);
    this.drawStands(ctx);
    ctx.drawImage(this.walls, 0, 0, W, H);
    this.drawPalms(ctx);
    this.drawCourtOverlays(ctx, now);
    // shadows first, then far → near: opponent, net, you
    this.drawShadows(ctx);
    const b = sim.ball, ballFar = b.shown && b.y > 0;
    this.drawPlayer(ctx, 1, now);
    if (ballFar) this.drawBall(ctx);
    this.drawNetLive(ctx, now);
    if (b.shown && !ballFar) this.drawBall(ctx);
    this.drawPlayer(ctx, 0, now);
    this.drawChargeAndChips(ctx, now);
    this.fx.draw(ctx);
    if (this.flash > 0) { ctx.fillStyle = this.flashCol; ctx.globalAlpha = this.flash; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; this.flash = Math.max(0, this.flash - dt * 1.6); }
    // a soft vignette
    if (!this.vig || this.vigW !== W || this.vigH !== H) {
      const v = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.45, Math.max(W, H) * 0.8);
      v.addColorStop(0, 'rgba(0,10,30,0)'); v.addColorStop(1, 'rgba(0,10,30,0.42)');
      this.vig = v; this.vigW = W; this.vigH = H;
    }
    ctx.fillStyle = this.vig; ctx.fillRect(0, 0, W, H);
    this.drawScoreboard(ctx, now);
    this.drawBanners(ctx, now);
    this.drawCoach(ctx, now);
  }

  drawStands(ctx) {
    const cheer = this.cheer;
    this.cheer = Math.max(0, cheer - 0.012);
    for (let row = 0; row < 3; row++) {
      const y = 32.4 + row * 1.5, z = 1.4 + row * 1.25;
      ctx.fillStyle = row % 2 ? '#2b3f5c' : '#33506f';
      this.poly(ctx, [[-15.5, y, z], [15.5, y, z], [15.5, y + 1.5, z], [-15.5, y + 1.5, z]]); ctx.fill();
      ctx.fillStyle = '#1c2a3f';
      this.poly(ctx, [[-15.5, y, 0], [15.5, y, 0], [15.5, y, z], [-15.5, y, z]]); ctx.fill();
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of this.fans) {
      const y = 33 + f.row * 1.5, z = 1.4 + f.row * 1.25;
      const hop = Math.max(0, Math.sin(this.t * 9 + f.ph)) * cheer * 1.2 + Math.sin(this.t * 2 + f.ph) * 0.08;
      const p = this.P(f.x, y, z + 1 + hop);
      ctx.font = `${Math.max(8, p.k * 1.5)}px ${FONT}`;
      ctx.fillText(f.e, p.x, p.y);
    }
  }

  drawPalms(ctx) {
    for (const [x, y] of [[-19.5, 34.5], [19.5, 34.5], [-19.8, -12], [19.8, -12], [-19.5, -36], [19.5, -36]]) {
      const base = this.P(x, y, 0);
      if (base.y < -40 || base.y > this.H + 200) continue;
      const lean = (x > 0 ? 1 : -1) * 1.4, sway = Math.sin(this.t * 0.9 + x) * 0.35;
      const topW = [x + lean + sway, y, 14];
      ctx.strokeStyle = '#7b5a3a'; ctx.lineCap = 'round';
      const segs = 8;
      for (let i = 0; i < segs; i++) {
        const a = this.P(x + (lean + sway) * (i / segs) ** 1.6, y, (14 * i) / segs), b = this.P(x + (lean + sway) * ((i + 1) / segs) ** 1.6, y, (14 * (i + 1)) / segs);
        ctx.lineWidth = Math.max(2, a.k * (0.75 - i * 0.04)); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      const t = this.P(...topW);
      for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2 + sway * 0.3;
        const ex = Math.cos(ang) * 5.5, ey = Math.sin(ang) * 3.5;
        const tip = this.P(topW[0] + ex, topW[1] + ey, 11.5 + Math.sin(this.t * 1.3 + i) * 0.3), mid = this.P(topW[0] + ex * 0.5, topW[1] + ey * 0.5, 14.6);
        ctx.strokeStyle = i % 2 ? '#2e7d32' : '#43a047'; ctx.lineWidth = Math.max(2, t.k * 0.9);
        ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.quadraticCurveTo(mid.x, mid.y, tip.x, tip.y); ctx.stroke();
      }
      ctx.fillStyle = '#6d4c41'; ctx.beginPath(); ctx.arc(t.x, t.y, Math.max(2, t.k * 0.5), 0, Math.PI * 2); ctx.fill();
    }
  }

  /** Serve target glow, kitchen warning tint, landing ring and bounce marks. */
  drawCourtOverlays(ctx, now) {
    const sim = this.sim, me = sim.p[0];
    if ((sim.phase === 'serve' || sim.phase === 'call') && sim.box) {
      const bx = sim.box, a = 0.12 + 0.08 * Math.sin(this.t * 5);
      ctx.fillStyle = sim.server === 0 ? `rgba(255,236,120,${a})` : `rgba(140,240,255,${a * 0.8})`;
      const x0 = bx.sx > 0 ? 0 : -HALF_W, x1 = bx.sx > 0 ? HALF_W : 0, y0 = bx.sy * KITCHEN, y1 = bx.sy * HALF_L;
      this.rect(ctx, x0, Math.min(y0, y1), x1, Math.max(y0, y1)); ctx.fill();
      ctx.strokeStyle = sim.server === 0 ? 'rgba(255,236,120,0.7)' : 'rgba(140,240,255,0.55)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
    }
    // standing in the kitchen with a ball in the air coming at you
    const inK = Math.abs(me.y) <= KITCHEN;
    if (inK && sim.phase === 'rally') {
      const danger = sim.lastHitter === 1 && sim.bounces === 0;
      ctx.fillStyle = danger ? `rgba(255,70,70,${0.16 + 0.1 * Math.sin(this.t * 12)})` : 'rgba(255,200,80,0.1)';
      this.rect(ctx, -HALF_W, -KITCHEN, HALF_W, 0); ctx.fill();
    }
    // predicted landing
    const l = this.land;
    if (l && !l.done) {
      const p = this.P(l.x, l.y, 0), age = (now - l.t0) / 1000;
      const r = p.k * (0.9 + 0.25 * Math.sin(age * 9));
      ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, this.cam.s * 0.75 + 0.2);
      ctx.strokeStyle = l.out ? 'rgba(255,90,90,0.9)' : 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = l.out ? 'rgba(255,90,90,0.25)' : 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (l.out) { ctx.font = `900 11px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,120,120,0.95)'; ctx.fillText('OUT', p.x, p.y - r - 8); }
    }
    // bounce puffs and "out" marks
    this.puffs = this.puffs.filter((f) => now - f.t0 < 500);
    for (const f of this.puffs) {
      const t = (now - f.t0) / 500, p = this.P(f.x, f.y, 0);
      ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, this.cam.s * 0.7 + 0.2);
      ctx.globalAlpha = 1 - t; ctx.strokeStyle = f.col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, p.k * (0.3 + t * 1.4), 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    for (const m of this.marks) {
      const p = this.P(m.x, m.y, 0), s = p.k * 0.7;
      ctx.strokeStyle = 'rgba(255,80,80,0.95)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x - s, p.y - s * 0.6); ctx.lineTo(p.x + s, p.y + s * 0.6); ctx.moveTo(p.x + s, p.y - s * 0.6); ctx.lineTo(p.x - s, p.y + s * 0.6); ctx.stroke();
    }
  }

  drawShadows(ctx) {
    const sim = this.sim;
    for (const pl of sim.p) {
      const p = this.P(pl.x + 0.5, pl.y - 0.7, 0);
      ctx.fillStyle = 'rgba(0,20,40,0.3)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.k * 1.25, p.k * 1.25 * (this.cam.s * 0.7 + 0.15), -0.25, 0, Math.PI * 2); ctx.fill();
    }
    const b = sim.ball;
    if (b.shown && b.z > -0.5) {
      const p = this.P(b.x + b.z * 0.16, b.y - b.z * 0.4, 0), a = clamp(0.45 - b.z * 0.03, 0.12, 0.45);
      ctx.fillStyle = `rgba(0,20,40,${a})`;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, Math.max(2, p.k * 0.22), Math.max(1.2, p.k * 0.22 * (this.cam.s * 0.7 + 0.2)), 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawNetLive(ctx, now) {
    const w = this.netWobble;
    if (w && now - w.t0 < 700) {
      const t = (now - w.t0) / 700;
      this.drawNet(ctx, { x: w.x, a: Math.sin(t * Math.PI * 5) * 0.35 * (1 - t) });
    } else { this.netWobble = null; ctx.drawImage(this.netLayer, 0, 0, this.W, this.H); }
  }

  drawBall(ctx) {
    const b = this.sim.ball;
    // trail for quick shots
    const sp = Math.hypot(b.vx, b.vy);
    if (b.live && sp > 26 && this.trail.length > 2) {
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.P(this.trail[i - 1].x, this.trail[i - 1].y, this.trail[i - 1].z), c = this.P(this.trail[i].x, this.trail[i].y, this.trail[i].z);
        const f = i / this.trail.length;
        ctx.strokeStyle = `rgba(240,255,170,${0.45 * f * Math.min(1, (sp - 26) / 20)})`;
        ctx.lineWidth = Math.max(1, c.k * 0.24 * f);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke();
      }
    }
    const p = this.P(b.x, b.y, Math.max(0, b.z) + BALL_R);
    const r = Math.max(3.2, p.k * 0.25);
    const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, '#fbffc4'); g.addColorStop(0.55, '#e3f53b'); g.addColorStop(1, '#9db51a');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,70,0,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    if (r > 4) { // the holes, rolling with the ball
      const spin = (b.x + b.y) * 1.7;
      ctx.fillStyle = 'rgba(90,100,10,0.55)';
      for (let i = 0; i < 4; i++) { const a = spin + i * 1.57; const hx = p.x + Math.cos(a) * r * 0.5, hy = p.y + Math.sin(a) * r * 0.42; ctx.beginPath(); ctx.arc(hx, hy, r * 0.13, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  // ------------------------------------------------------------ players
  /** Body-local point (u = to the player's right, v = up, w = forward) → screen. */
  bp(pl, side, u, v, w = 0, lift = 0) {
    const f = side === 0 ? 1 : -1;
    return this.P(pl.x + u * f, pl.y + w * f, v + lift);
  }

  armAngle(pl, side) {
    const sim = this.sim, sw = pl.swing;
    const age = sw ? sim.tick - sw.t0 + this.acc / STEP : 99;
    // charging a shot: the paddle goes back
    if (side === 0 && pl.queued && sim.tick - pl.queued.t <= 75 && sim.phase === 'rally') {
      const b = sim.ball, fore = b.x >= pl.x;
      const back = pl.queued.type === 'lob' ? 0.3 : pl.queued.type === 'dink' ? 0.95 : 1.9;
      return { a: fore ? back : -back * 0.9, fore };
    }
    if (pl.wind) return { a: lerp(0.5, 0.15, 1 - pl.wind / 12), fore: true };
    if (sw && age < 26) {
      const s = SWINGS[sw.type] || SWINGS.drive;
      const len = s[2];
      let t = clamp(age / len, 0, 1);
      t = t < 0.25 ? ease.inOutCubic(t / 0.25) * 0.3 : 0.3 + ease.outCubic((t - 0.25) / 0.75) * 0.7;
      const fwd = sw.serve || sw.fore;
      const a0 = fwd ? s[0] : -s[0] * 0.9, a1 = fwd ? s[1] : -s[1] * 0.9;
      const back = age > len ? clamp((age - len) / 10, 0, 1) : 0;
      return { a: lerp(lerp(a0, a1, t), 0.55, back), fore: fwd };
    }
    return { a: 0.55, fore: true };
  }

  drawPlayer(ctx, side, now) {
    const sim = this.sim, pl = sim.p[side];
    const look = side === 0 ? ME : { shirt: sim.bot.shirt, shorts: '#f3f5f8', skin: sim.bot.skin, paddle: sim.bot.paddle };
    const speed = Math.hypot(pl.vx, pl.vy) * TPS;
    const mv = clamp(speed / 10, 0, 1);
    const ph = pl.run * 1.15;
    let lift = Math.abs(Math.sin(ph)) * 0.12 * mv;
    // celebrations
    const c = this.celebrate;
    let cheerArm = false;
    if (c && c.side === side && now > c.t0) {
      const ct = (now - c.t0) / 1000;
      if (c.small ? ct < 0.9 : ct < 3.5) { cheerArm = true; if (!c.small) lift += Math.abs(Math.sin(ct * 7)) * 0.9; }
    }
    const crouch = sim.phase === 'rally' && sim.lastHitter !== side ? 0.18 : 0;
    const k0 = this.P(pl.x, pl.y, 0).k;
    const S = k0 > 0 ? 1.12 : 1; // a touch larger than life, for readability
    const v = (z) => (z - crouch) * S;
    const u = (x) => x * S;
    const stride = Math.sin(ph) * 0.65 * mv, stepUp = (q) => Math.max(0, q) * 0.28 * mv;
    // legs
    const hipL = this.bp(pl, side, u(-0.34), v(2.75), 0, lift), hipR = this.bp(pl, side, u(0.34), v(2.75), 0, lift);
    const footL = this.bp(pl, side, u(-0.42), stepUp(Math.cos(ph)), stride, lift * 0.3), footR = this.bp(pl, side, u(0.42), stepUp(-Math.cos(ph)), -stride, lift * 0.3);
    const kneeL = this.bp(pl, side, u(-0.4), v(1.4), stride * 0.5 + 0.15, lift * 0.6), kneeR = this.bp(pl, side, u(0.4), v(1.4), -stride * 0.5 + 0.15, lift * 0.6);
    const k = hipL.k * S;
    const limb = (pts, w, col) => {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(10,20,40,0.55)'; ctx.lineWidth = w * k + 2;
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = w * k;
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    };
    // back leg first (the one further from the camera)
    const legs = [[hipL, kneeL, footL], [hipR, kneeR, footR]].sort((a, b) => a[2].y - b[2].y);
    for (const [h, kn, ft] of legs) {
      limb([h, kn, ft], 0.44, look.skin);
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = 'rgba(10,20,40,0.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(ft.x, ft.y - k * 0.08, k * 0.3, k * 0.17, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // shorts and torso
    const P2 = (x, z) => this.bp(pl, side, u(x), v(z), 0, lift);
    const shorts = [P2(-0.6, 2.98), P2(0.6, 2.98), P2(0.66, 2.1), P2(0.06, 2.22), P2(-0.06, 2.22), P2(-0.66, 2.1)];
    ctx.fillStyle = look.shorts; ctx.strokeStyle = 'rgba(10,20,40,0.6)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); shorts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); ctx.stroke();
    const torso = [P2(-0.58, 2.85), P2(0.58, 2.85), P2(0.8, 4.4), P2(0.55, 4.72), P2(-0.55, 4.72), P2(-0.8, 4.4)];
    ctx.fillStyle = look.shirt;
    ctx.beginPath(); torso.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); ctx.stroke();
    // shading on the shirt: lit from the left
    ctx.save(); ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); const s0 = P2(0.15, 2.8), s1 = P2(0.7, 2.8), s2 = P2(0.7, 4.8), s3 = P2(0.2, 4.8); ctx.moveTo(s0.x, s0.y); ctx.lineTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.lineTo(s3.x, s3.y); ctx.fill();
    if (side === 0) { // a white yoke and a number on your back
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; const y0 = P2(-0.7, 4.3), y1 = P2(0.7, 4.3), y2 = P2(0.7, 4.75), y3 = P2(-0.7, 4.75); ctx.beginPath(); ctx.moveTo(y0.x, y0.y); ctx.lineTo(y1.x, y1.y); ctx.lineTo(y2.x, y2.y); ctx.lineTo(y3.x, y3.y); ctx.fill();
      const n = P2(0, 3.55); ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = `900 ${Math.max(7, k * 0.8)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('1', n.x, n.y);
    } else {
      const n = P2(0, 3.9); ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(1.5, k * 0.16), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    // arms: the free arm, then the paddle arm
    const { a, fore } = this.armAngle(pl, side);
    const hand = fore ? 1 : -1; // which shoulder swings (backhands come across from the other side)
    const shP = (sx) => P2(sx * 0.7, 4.5);
    {
      const free = -hand, sh = shP(free), el = P2(free * 0.85, 3.7), hd = P2(free * 0.6 + (sim.phase === 'rally' ? 0.25 * hand : 0), 3.15);
      limb([sh, el, hd], 0.3, look.skin);
    }
    let ang = a;
    if (cheerArm) ang = 2.9 + Math.sin(this.t * 10) * 0.15;
    const dir = { x: Math.sin(ang) * hand, z: -Math.cos(ang) };
    const sh = shP(hand);
    const elb = P2(hand * 0.7 + dir.x * 0.95, 4.5 + dir.z * 0.95);
    const hd = P2(hand * 0.7 + dir.x * 1.85, 4.5 + dir.z * 1.85);
    limb([sh, elb, hd], 0.3, look.skin);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hd.x, hd.y, Math.max(1.5, k * 0.17), 0, Math.PI * 2); ctx.fill(); // wristband
    // the paddle
    {
      const tip = P2(hand * 0.7 + dir.x * 3.1, 4.5 + dir.z * 3.1);
      const ax = tip.x - hd.x, ay = tip.y - hd.y, len = Math.hypot(ax, ay) || 1, rot = Math.atan2(ay, ax);
      ctx.save(); ctx.translate(hd.x, hd.y); ctx.rotate(rot);
      ctx.fillStyle = '#263238'; ctx.fillRect(0, -k * 0.07, len * 0.32, k * 0.14);
      const pw = k * 0.66, plen = len * 0.72;
      ctx.fillStyle = look.paddle; ctx.strokeStyle = 'rgba(10,20,40,0.75)'; ctx.lineWidth = Math.max(1, k * 0.06);
      roundRect(ctx, len * 0.28, -pw / 2, plen, pw, pw * 0.42); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.3)'; roundRect(ctx, len * 0.34, -pw * 0.38, plen * 0.5, pw * 0.22, pw * 0.1); ctx.fill();
      ctx.restore();
    }
    // head
    const hc = P2(0, 5.3), hr = Math.max(3.5, k * 0.6);
    if (side === 0) {
      ctx.fillStyle = look.skin; ctx.beginPath(); ctx.arc(hc.x, hc.y + hr * 0.35, hr * 0.42, 0, Math.PI * 2); ctx.fill(); // neck
      ctx.fillStyle = look.hair; ctx.strokeStyle = 'rgba(10,20,40,0.6)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(hc.x, hc.y, hr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = look.cap; ctx.beginPath(); ctx.arc(hc.x, hc.y - hr * 0.1, hr * 1.02, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill(); // visor band
      ctx.fillStyle = look.shirt; ctx.fillRect(hc.x - hr * 0.95, hc.y - hr * 0.22, hr * 1.9, hr * 0.2);
    } else {
      ctx.font = `${Math.max(10, hr * 2.7)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sim.bot.icon, hc.x, hc.y + hr * 0.1);
    }
  }

  drawChargeAndChips(ctx, now) {
    const sim = this.sim, me = sim.p[0];
    const feet = this.P(me.x, me.y, 0);
    // the timing ring: white while it primes, green in the sweet spot
    if (me.queued && sim.phase === 'rally') {
      const age = sim.tick - me.queued.t;
      if (age <= 75) {
        const sweet = age >= 12 && age <= 40;
        ctx.save(); ctx.translate(feet.x, feet.y); ctx.scale(1, this.cam.s * 0.7 + 0.2);
        ctx.lineWidth = 3; ctx.strokeStyle = sweet ? GOOD : age > 40 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.8)';
        ctx.beginPath(); ctx.arc(0, 0, feet.k * 1.7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, age / 12)); ctx.stroke();
        if (sweet) { ctx.globalAlpha = 0.25; ctx.fillStyle = GOOD; ctx.beginPath(); ctx.arc(0, 0, feet.k * 1.7, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
    }
    // a rule hint over your head
    let chip = null;
    if (sim.phase === 'rally' && sim.lastHitter === 1 && sim.ball.live) {
      if (sim.bounces === 0 && sim.shotNo < 3) chip = ['⬇ LET IT BOUNCE', '#ffd45e', '#3b2a00'];
      else if (sim.bounces === 0 && Math.abs(me.y) <= KITCHEN) chip = ['⚠ NO VOLLEY IN THE KITCHEN', '#ff6b6b', '#fff'];
    } else if (sim.phase === 'serve' && sim.server === 0) chip = [sim.clock < 5 * TPS ? `⏱ SERVE · ${Math.ceil(sim.clock / TPS)}s` : '🎯 TAP A SHOT TO SERVE', '#8ff3ff', '#05303a'];
    if (chip) {
      const head = this.P(me.x, me.y, 7.6);
      ctx.font = `900 11px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(chip[0]).width + 18, x = clamp(head.x, w / 2 + 6, this.W - w / 2 - 6), y = Math.max(this.boardTop, head.y);
      ctx.fillStyle = chip[1]; roundRect(ctx, x - w / 2, y - 11, w, 22, 11); ctx.fill();
      ctx.fillStyle = chip[2]; ctx.fillText(chip[0], x, y + 0.5);
    }
  }

  // ------------------------------------------------------------ HUD on the canvas
  drawScoreboard(ctx, now) {
    const sim = this.sim, bot = sim.bot;
    const x = this.sbX, y = this.sbY, w = Math.min(210, this.W - x - 100), h = 44;
    if (w < 120) return;
    ctx.save();
    ctx.fillStyle = 'rgba(6,18,40,0.78)'; roundRect(ctx, x, y, w, h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1; ctx.stroke();
    const rows = [[0, 'YOU', ME.shirt], [1, bot.short.toUpperCase(), bot.shirt]];
    rows.forEach(([s, name, col], i) => {
      const ry = y + 4 + i * 19;
      ctx.fillStyle = col; roundRect(ctx, x + 6, ry + 3, 4, 13, 2); ctx.fill();
      ctx.font = `800 12px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      fitText(ctx, `${s === 1 ? bot.icon + ' ' : ''}${name}`, x + 15, ry + 10, w - 70, 12, `800 {s}px ${FONT}`);
      if (sim.server === s && sim.phase !== 'intro') { // serve indicator: a little ball
        ctx.fillStyle = '#e3f53b'; ctx.beginPath(); ctx.arc(x + w - 40, ry + 10, 4, 0, Math.PI * 2); ctx.fill();
      }
      const bump = now - this.scoreBump[s] < 450 ? 1 + 0.35 * Math.sin(((now - this.scoreBump[s]) / 450) * Math.PI) : 1;
      ctx.save(); ctx.translate(x + w - 16, ry + 10); ctx.scale(bump, bump);
      ctx.font = `900 16px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = bump > 1 ? GOLD : '#fff';
      ctx.fillText(String(sim.sc[s]), 0, 1);
      ctx.restore();
    });
    // run score + ladder rung
    const rx = x + w + 6, rw = Math.min(96, this.W - rx - 8);
    if (rw > 56) {
      ctx.fillStyle = 'rgba(6,18,40,0.78)'; roundRect(ctx, rx, y, rw, h, 12); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillStyle = GOLD; ctx.font = `900 14px ${FONT}`;
      ctx.fillText(sim.points.toLocaleString('en-US'), rx + rw / 2, y + 15);
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = `800 10px ${FONT}`;
      ctx.fillText(sim.single ? (sim.sideOutScoring ? 'SIDE-OUT' : 'RALLY') + ` · TO ${sim.target}` : `PRO ${Math.min(sim.level + 1, MATCHES)}/${MATCHES}`, rx + rw / 2, y + 32);
    }
    ctx.restore();
  }

  drawBanners(ctx, now) {
    this.banners = this.banners.filter((b) => now - b.t0 < b.dur);
    const live = this.banners.filter((x) => now >= x.t0), b = live[live.length - 1]; // the newest call wins
    if (!b) return;
    const t = (now - b.t0) / b.dur, a = t < 0.1 ? t / 0.1 : t > 0.82 ? (1 - t) / 0.18 : 1;
    const s = t < 0.14 ? ease.outBack(t / 0.14) : 1;
    const cy = this.boardTop + (this.boardBottom - this.boardTop) * 0.3;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.W / 2, cy); ctx.scale(s, s);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const size = b.big ? clamp(this.W * 0.12, 34, 64) : clamp(this.W * 0.085, 24, 44);
    ctx.font = `900 ${size}px ${FONT}`;
    let fs = size;
    while (fs > 14 && ctx.measureText(b.text).width > this.W - 30) { fs -= 1; ctx.font = `900 ${fs}px ${FONT}`; }
    ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(4,14,34,0.85)'; ctx.strokeText(b.text, 0, 0);
    ctx.fillStyle = b.col; ctx.fillText(b.text, 0, 0);
    let yy = fs * 0.72;
    if (b.sub) {
      ctx.font = `800 ${clamp(this.W * 0.04, 13, 18)}px ${FONT}`;
      const w = Math.min(this.W - 24, ctx.measureText(b.sub).width + 24);
      ctx.fillStyle = 'rgba(4,14,34,0.75)'; roundRect(ctx, -w / 2, yy - 12, w, 24, 12); ctx.fill();
      ctx.fillStyle = '#fff'; fitText(ctx, b.sub, 0, yy + 1, w - 16, clamp(this.W * 0.04, 13, 18), `800 {s}px ${FONT}`);
      yy += 30;
    }
    if (b.chip) {
      ctx.font = `900 13px ${FONT}`;
      const w = ctx.measureText(b.chip).width + 24;
      ctx.fillStyle = GOLD; roundRect(ctx, -w / 2, yy - 12, w, 24, 12); ctx.fill();
      ctx.fillStyle = '#3b2a00'; ctx.fillText(b.chip, 0, yy + 1);
    }
    ctx.restore();
  }

  drawCoach(ctx, now) {
    const c = this.coachMsg;
    if (!c) return;
    const t = (now - c.t0) / c.dur;
    if (t > 1) { this.coachMsg = null; return; }
    const a = t < 0.08 ? t / 0.08 : t > 0.85 ? (1 - t) / 0.15 : 1;
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = `800 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = Math.min(this.W - 20, ctx.measureText(c.text).width + 40), y = Math.max(this.sbY + 66, this.P(0, 32, 4.5).y);
    ctx.fillStyle = 'rgba(8,20,48,0.9)'; roundRect(ctx, this.W / 2 - w / 2, y - 17, w, 34, 17); ctx.fill();
    ctx.strokeStyle = '#9fe3ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; fitText(ctx, '💡 ' + c.text, this.W / 2, y + 1, w - 20, 13, `800 {s}px ${FONT}`);
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.points.toLocaleString('en-US'), big: true },
    { label: sim.single ? 'Game' : 'Ladder', value: sim.single ? `to ${sim.target}` : `🪜 ${Math.min(sim.level + 1, MATCHES)}/${MATCHES}` },
    { label: 'Opponent', value: `${sim.bot.icon} ${sim.bot.short}` },
    { label: 'Game', value: `${sim.sc[0]}–${sim.sc[1]}` },
  ];
}

export const HOW = `<div class="tip">🏓 <b>Singles pickleball</b> vs eight sea pros, each tougher than the last – lose a match and the run ends.</div>
<div class="tip">🧮 Ladder games use <b>rally scoring</b> to 11, win by 2: every rally scores and the winner serves. Friendly games can use classic <b>side-out scoring</b> instead (only the server scores).</div>
<div class="tip">🕹️ <b>Drag the stick</b> to run. Tap <b>DINK</b> (soft – a drop shot from deep), <b>DRIVE</b> (hard – a smash on a high ball) or <b>LOB</b> just <b>before</b> the ball reaches you: the paddle swings when it arrives. A green ring under you = perfect timing. Hold ◀ ▶ while you hit to aim.</div>
<div class="tip">🎯 <b>Serve</b> underhand, diagonally into the glowing box. It must clear the kitchen – landing on the kitchen line is a fault. You have 10 seconds after the score call. Serve from the right when your score is even, the left when it's odd.</div>
<div class="tip">⬇ <b>Two-bounce rule:</b> the return of serve and the third shot must bounce before anyone hits them. After that you may volley (hit it out of the air).</div>
<div class="tip">🚫 <b>The kitchen</b> (the 7-ft zone by the net): you can't volley while standing in it, and a volley's momentum mustn't carry you in. Step in only to play a ball that has bounced.</div>
<div class="tip">📏 Lines are in. A ball that lands out, hits the net or bounces twice loses the rally. A white ring shows where a ball will land – a red one means it's going out: let it go!</div>
<div class="tip">⌨️ Keyboard: arrows/WASD to move, J dink, K or Space drive, L lob.</div>`;
