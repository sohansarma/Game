// Pickleball renderer + input. A sunlit court on a pier out at sea, seen
// from behind your baseline in true perspective: projected lines, a sagging
// net with mesh and tape, two players (see-through, so they never hide the ball)
// with real strokes, a ball with shadow and trail, a marker for where to meet the
// ball, referee calls, rule hints and a broadcast scoreboard.
// Controls as in mobile table tennis: the paddle goes where your finger (or
// mouse) points and your player runs after it; flick up through the ball to hit.
// The simulation is deterministic; this only draws it and feeds it the paddle.
import { TPS, HALF_W, HALF_L, KITCHEN, NET_POST, netH, predictPath, contactAhead, meetPoint, paddleAt, inCourt, MATCHES, BALL_R, SOFT, MV, padXi, padYi, HIT_R, PLANE } from './pickleball.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const STEP = 1000 / TPS;
// keyboard: arrows / WASD glide the paddle, J soft flick, K or Space hard flick
const MOVE_KEYS = { ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0], ArrowUp: [0, 1], w: [0, 1], ArrowDown: [0, -1], s: [0, -1] };
const FLICK_KEYS = { j: 0.22, z: 0.22, k: 0.72, x: 0.72, ' ': 0.72, l: 0.95 };
const FLICK_V = 1.35; // an upward stroke this fast (screen heights / s) is a flick
const PAD_Z = 2.6;    // the paddle's resting height (ft): the finger points at the paddle face there
const ME = { shirt: '#ff7a29', shorts: '#1b2a4a', skin: '#f2c18d', paddle: '#ffd23f', cap: '#ffffff', hair: '#4e342e' };
const GOOD = '#7cff9b', BAD = '#ff6b6b', GOLD = '#ffd45e', CYAN = '#8ff3ff';
const FANS = ['🐠', '🐡', '🦀', '🐙', '🐳', '🦭', '🐢', '🦐', '🐬', '🦞', '🐟', '🪼'];

// Strokes after contact: [dx across (× hand), dz up, dw forward, tilt at contact, tilt at finish, ticks].
// Tilt 0 = paddle upright, + = top leaning out to the hitting side, ~3 = hanging down.
const STROKES = {
  drive: [-2.0, 1.3, 2.2, 1.0, -0.75, 12], smash: [-0.9, -2.4, 1.8, 0.1, -1.1, 12],
  dink: [-0.45, 0.45, 1.2, 0.45, 0.05, 14], drop: [-0.5, 0.8, 1.3, 0.55, -0.05, 14],
  lob: [-0.3, 2.3, 1.1, 0.9, -0.3, 14], block: [-0.1, 0.15, 0.7, 0.3, 0.15, 10],
  ret: [-1.6, 1.1, 1.9, 0.95, -0.6, 13], whiff: [-2.2, 1.0, 1.9, 1.0, -0.7, 12],
  sHard: [-1.2, 2.6, 2.3, 2.6, -0.4, 13], sSoft: [-0.7, 2.0, 1.8, 2.5, -0.1, 14], sLob: [-0.5, 2.9, 1.6, 2.6, 0.1, 14],
};
const SWING_LEN = 14;
const PAD = 1.65;    // paddles are drawn a little larger than life, to read on a phone
const BODY = 1.35;   // and so are the players
/** Lighten (+) or darken (−) a #rrggbb colour. */
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(amt > 0 ? v + (255 - v) * amt : v * (1 + amt)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

const coachKey = 'tidepop.pb.coach';

export default class PickleballView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.controls = controls; this.sim = sim; this.hooks = hooks; this.reduced = reducedMotion;
    this.fx = new Particles(); this.shake = new Shake();
    this.destroyed = false; this.overSent = false;
    this.keys = new Set(); this.gesture = null; this.mouse = null; this.swipes = [];
    this.target = null; this.sentAt = -1; this.logLen = 0; this.meet = null; this.meetTick = -1;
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
    this.pads = [{ hand: 1, hist: [], cur: null, c: null, swT0: -1 }, { hand: 1, hist: [], cur: null, c: null, swT0: -1 }];
    this.padScreen = [null, null];
    this.paths = [null, null];
    this.dtF = 0.016;
    this.fans = Array.from({ length: 30 }, (_, i) => ({ e: FANS[(i * 7 + 3) % FANS.length], row: i % 3, x: -14 + ((i * 9.7) % 28), ph: i * 1.37 }));
    this.glints = Array.from({ length: 46 }, (_, i) => ({ x: ((i * 37.7) % 120) - 60, y: ((i * 53.3) % 170) - 50, ph: i * 0.9, w: 0.8 + ((i * 13) % 7) / 4 }));
    this.buildControls();
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onKeyDown = (e) => this.key(e, true);
    this.onKeyUp = (e) => this.key(e, false);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.onBlur = () => { this.keys.clear(); this.gesture = null; };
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
    for (const [el, ev, fn] of this.ptr || []) el.removeEventListener(ev, fn);
  }

  // ------------------------------------------------------------ controls
  buildControls() {
    this.controls.innerHTML = `<div class="pb-controls">
      <div class="pb-pad" role="application" aria-label="Move your paddle: drag on the court or here">
        <div class="pb-hint" aria-live="polite"></div>
        <div class="pb-howto"><span><b>drag</b> move the paddle</span><span><b>still</b> block</span><span><b>flick ↑</b> hit · <b>fast</b> = hard</span></div>
      </div></div>`;
    this.hintEl = this.controls.querySelector('.pb-hint');
    this.padEl = this.controls.querySelector('.pb-pad');
    this.ptr = [];
    const on = (el, ev, fn) => { el.addEventListener(ev, fn); this.ptr.push([el, ev, fn]); };
    for (const el of [this.canvas, this.padEl]) {
      on(el, 'pointerdown', (e) => this.gDown(e, el));
      on(el, 'pointermove', (e) => this.gMove(e));
      on(el, 'pointerup', (e) => this.gUp(e));
      on(el, 'pointercancel', (e) => { if (this.gesture?.id === e.pointerId) this.gesture = null; });
      on(el, 'contextmenu', (e) => e.preventDefault());
    }
  }

  // ------------------------------------------------------------ the paddle goes where you point
  // The finger (or mouse) places the paddle on the court directly, like mobile table tennis: a
  // finger holds it a little above the fingertip so you can see it. Your player runs after it.
  // A quick upward flick through the ball is a stroke; a still paddle blocks.

  /** Screen point → court point (ft) on the plane at paddle height. */
  screenToCourt(sx, sy) {
    const c = this.cam, Z = PAD_Z - c.cz, u = (c.Y0 - sy) / c.F;
    const den = u * c.c - c.s;
    let y = c.cy - 40;
    if (den < -1e-4) y = c.cy + (Z * (c.c + u * c.s)) / den;
    y = Math.min(y, -0.5);
    const d = Math.max(1, (y - c.cy) * c.c - Z * c.s), k = c.F / d;
    return { x: (sx - c.X0) / k, y };
  }

  aimAt(e) {
    const cv = this.canvas.getBoundingClientRect();
    const touch = e.pointerType !== 'mouse';
    const lift = touch ? clamp(this.H * 0.085, 44, 84) : 0;
    const p = this.screenToCourt(e.clientX - cv.left, e.clientY - cv.top - lift);
    this.target = { x: clamp(p.x, -15.5, 15.5), y: clamp(p.y, -32, -0.5) };
    this.touchLift = lift;
    this.lastInput = performance.now();
  }

  gDown(e, el) {
    if (e.button > 0) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') { // a click is a medium flick, aimed by the mouse's sideways motion
      const g = this.mouse;
      const vx = g ? g.vx : 0;
      this.flick(clamp(vx / 1500, -0.8, 0.8), 0.62);
      return;
    }
    if (this.gesture) return;
    try { el.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
    const t = e.timeStamp || performance.now();
    this.gesture = { id: e.pointerId, pts: [{ x: e.clientX, y: e.clientY, t }], armed: true, firedAt: 0 };
    this.aimAt(e);
  }

  gMove(e) {
    const t = e.timeStamp || performance.now();
    if (e.pointerType === 'mouse') {
      if (e.target !== this.canvas && e.target !== this.padEl && !this.padEl.contains(e.target)) return;
      const m = this.mouse || (this.mouse = { pts: [], vx: 0, armed: true, firedAt: 0 });
      this.aimAt(e);
      this.track(m, e.clientX, e.clientY, t);
      return;
    }
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    this.aimAt(e);
    this.track(g, e.clientX, e.clientY, t);
  }

  gUp(e) {
    const g = this.gesture;
    if (!g || g.id !== e.pointerId) return;
    this.gesture = null;
  }

  /** Watches the pointer's recent motion for a flick: a quick upward stroke of the paddle. */
  track(g, x, y, t) {
    g.pts.push({ x, y, t });
    while (g.pts.length > 2 && t - g.pts[1].t >= 70) g.pts.shift(); // the last ~70 ms: a flick is quick
    const a = g.pts[0], dt = Math.max(8, t - a.t), up = a.y - y, dx = x - a.x;
    g.vx = lerp(g.vx || 0, (dx / dt) * 1000, 0.5);
    const H = Math.max(320, this.H), v = (up / dt) * 1000 / H; // screen heights per second, upward
    if (!g.armed) { if (v < 0.45 || t - g.firedAt > 320) g.armed = true; else return; }
    if (up < Math.max(26, H * 0.045) || v < FLICK_V) return;
    g.armed = false; g.firedAt = t;
    const power = v < 2.2 ? 0.1 + ((v - FLICK_V) / (2.2 - FLICK_V)) * (SOFT - 0.12) : SOFT + clamp((v - 2.2) / 1.8, 0, 1) * (1 - SOFT);
    this.flick(clamp(dx / Math.max(20, up) / 0.85, -1, 1), clamp(power, 0, 1));
    const cv = this.canvas.getBoundingClientRect();
    this.swipes.push({ pts: g.pts.map((p) => ({ x: p.x - cv.left, y: p.y - cv.top })), t0: performance.now(), col: power < SOFT ? '#7cffc4' : power > 0.85 ? '#ff8a4c' : '#ffd45e' });
    if (this.swipes.length > 3) this.swipes.shift();
  }

  /** Flick the paddle now. */
  flick(aim, power) {
    const sim = this.sim;
    if (sim.over || this.paused()) return;
    if (!sim.swing(sim.tick, Math.round(aim * 100), Math.round(power * 100))) return;
    const me = sim.p[0];
    if (!me.flick && !me.wind) return; // ignored (between points, or mid-stroke)
    sfx.tap();
    this.flickT = performance.now();
    const label = power < SOFT ? (power < 0.2 ? 'TOUCH' : 'SOFT') : power > 0.86 ? 'ALL OUT!' : 'HARD';
    this.swingLabel = { text: label, t0: performance.now(), col: power < SOFT ? GOOD : power > 0.86 ? '#ff8a4c' : GOLD };
  }

  key(e, down) {
    if (document.querySelector('.modal.open')) return;
    const k = e.key?.length === 1 ? e.key.toLowerCase() : e.key;
    if (k in MOVE_KEYS) { e.preventDefault(); if (down) this.keys.add(k); else this.keys.delete(k); return; }
    const sw = FLICK_KEYS[k];
    if (!sw || !down || e.repeat) return;
    e.preventDefault();
    let aim = 0;
    for (const a of this.keys) aim += MOVE_KEYS[a][0] * 0.6;
    this.flick(clamp(aim, -1, 1), sw);
  }

  /** Arrow keys glide the paddle around the court. */
  keyMove(dt) {
    if (!this.keys.size) return;
    const me = this.sim.p[0];
    if (!this.target) { const pd = paddleAt(me); this.target = { x: pd.x, y: pd.y }; }
    let vx = 0, vy = 0;
    for (const k of this.keys) { vx += MOVE_KEYS[k][0]; vy += MOVE_KEYS[k][1]; }
    this.target.x = clamp(this.target.x + vx * 19 * dt, -15.5, 15.5);
    this.target.y = clamp(this.target.y + vy * 19 * dt, -32, -0.5);
    this.lastInput = performance.now();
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
      this.keyMove(dt);
      while (this.acc >= STEP && n < 4 && !sim.over) {
        this.acc -= STEP; n++;
        // the paddle goes to the sim every MV ticks while a point is on
        const t = sim.tick;
        if (this.target && t % MV === 0 && t !== this.sentAt && (sim.phase === 'serve' || sim.phase === 'rally')) {
          this.sentAt = t;
          sim.paddleTo(t, padXi(this.target.x), padYi(this.target.y));
        }
        sim.advance(t + 1);
        const b = sim.ball;
        if (b.shown) { this.trail.push({ x: b.x, y: b.y, z: b.z, live: b.live }); if (this.trail.length > 12) this.trail.shift(); }
      }
      if (this.acc > STEP * 4) this.acc = 0;
    }
    const evs = sim.events.filter((e) => e.n >= this.nextN);
    if (evs.length) { this.nextN = evs[evs.length - 1].n + 1; for (const e of evs) this.handle(e); }
    if (sim.over && !this.overSent) { this.overSent = true; this.hooks.onChange?.(sim); setTimeout(() => !this.destroyed && this.hooks.onOver?.(sim), this.reduced ? 300 : 700); }
    const hk = `${sim.points}|${sim.level}|${sim.sc[0]}|${sim.sc[1]}`;
    if (hk !== this.hk || sim.log.length !== this.logLen) { this.hk = hk; this.logLen = sim.log.length; this.hooks.onChange?.(sim); }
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
      text = left <= 5 ? `Flick up to serve! ${left}s` : 'Your serve – flick up';
    } else if (sim.phase === 'serve' || (sim.phase === 'rally' && sim.shotNo === 1 && sim.lastHitter === 1)) text = 'Let the serve bounce';
    const key = text + serving;
    if (key === this.hintKey) return;
    this.hintKey = key;
    this.hintEl.textContent = text;
    this.hintEl.classList.toggle('show', !!text);
    this.hintEl.classList.toggle('urgent', serving && sim.clock < 5 * TPS);
    this.controls.querySelector('.pb-controls')?.classList.toggle('serving', serving);
  }

  // ------------------------------------------------------------ events → sound & effects
  coach(key, text, delay = 0) {
    let c; try { c = JSON.parse(localStorage.getItem(coachKey)) || {}; } catch { c = {}; }
    if (text === null) { if (c[key] !== 99) { c[key] = 99; try { localStorage.setItem(coachKey, JSON.stringify(c)); } catch { /* private mode */ } } return; }
    const now = performance.now();
    if ((c[key] || 0) >= 2 || (this.coachMsg && now + delay - this.coachMsg.t0 < 4200)) return;
    c[key] = (c[key] || 0) + 1;
    try { localStorage.setItem(coachKey, JSON.stringify(c)); } catch { /* private mode */ }
    this.coachMsg = { text, t0: now + delay, dur: 3600 };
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
        if (e.match === 1) this.coach('move', 'Drag to move your paddle · meet the ball at the glowing spot', 2700);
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
        this.noteContact(e.side, sim.p[e.side].x + 0.9 * (e.side === 0 ? 1 : -1), 1.5);
        sfx.pock(e.type === 'sHard' ? 0.9 : 0.5, this.pan(sim.ball.x));
        haptic(e.side === 0 ? 12 : 0);
        this.hitFx(e.side, e.type, false);
        if (e.side === 1) { this.predict(); this.coach('return', 'Let the serve BOUNCE – put your paddle on the glowing spot behind it'); }
        else { this.land = null; this.coach('serve', null); }
        break;
      }
      case 'hit': {
        this.noteContact(e.side, e.x, e.z);
        sfx.pock(e.type === 'smash' ? 1 : e.type === 'drive' ? 0.8 : e.type === 'lob' ? 0.55 : 0.3, this.pan(e.x));
        this.hitFx(e.side, e.type, e.perfect);
        if (e.side === 1) this.predict(); else this.land = null;
        if (e.side === 0) {
          haptic(e.type === 'smash' ? [20, 20, 30] : 10);
          const ps = this.padScreen[0], tx = ps ? ps.x : this.W / 2, ty = ps ? ps.y - ps.s * 2.2 : this.boardBottom - 120;
          if (e.timing === 'perfect') this.coach('timing', null);
          else if (e.timing === 'block') { this.fx.text(tx, ty, 'BLOCK', '#c6f0ff', 14); this.coach('flick', 'Nice block! Flick up through the ball as it arrives to hit it harder'); }
          else { this.fx.text(tx, ty, 'EARLY', '#ffb347', 15); this.coach('timing', 'A little early – flick just as the ball reaches your paddle for a perfect shot'); }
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
      case 'pass': { // a still paddle let a ball go by that may not be volleyed
        const ps = this.padScreen[0];
        if (ps) this.fx.text(ps.x, ps.y - ps.s * 2.2, e.why === 'twoBounce' ? 'LET IT BOUNCE' : 'NO VOLLEY IN THE KITCHEN', '#ffd45e', 14);
        if (e.why === 'twoBounce') this.coach('twobounce', 'Two-bounce rule: the return and the 3rd shot must bounce – meet them behind the bounce');
        else this.coach('kitchen', 'You are in the kitchen: back up behind the line to volley, or let it bounce');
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
    this.drawMeet(ctx, now);
    // shadows first, then far → near: opponent, net, you
    this.paths = [null, null]; this.dtF = dt;
    this.drawSpots(ctx, now);
    this.drawShadows(ctx);
    const b = sim.ball, ballFar = b.shown && b.y > 0;
    this.drawBody(ctx, 1);
    this.drawPaddle(ctx, 1, now);
    if (ballFar) this.drawBall(ctx);
    this.drawNetLive(ctx, now);
    this.drawBody(ctx, 0);
    this.drawPaddle(ctx, 0, now);
    if (b.shown && !ballFar) this.drawBall(ctx);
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
      ctx.strokeStyle = l.out ? 'rgba(255,90,90,0.9)' : 'rgba(255,255,255,0.4)'; ctx.lineWidth = l.out ? 2.5 : 1.5;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = l.out ? 'rgba(255,90,90,0.25)' : 'rgba(255,255,255,0.08)';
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
  // Each player is a see-through figure (so the ball always shows through) with an arm out to
  // the paddle. Your paddle sits where you point, as far as your arm reaches from your body.

  /** Where the ball will cross this player's contact plane, if it is coming to them. */
  reachFor(side) {
    if (this.paths[side] === undefined || this.paths[side] === null) this.paths[side] = contactAhead(this.sim, side, 150) || false;
    const c = this.paths[side];
    return c && Math.abs(c.dx) <= 4.2 && c.z <= 8.4 ? c : null;
  }

  /** Your paddle on the court right now (ft): the live pointer, held to your arm's reach. */
  myPaddle() {
    const sim = this.sim, me = sim.p[0];
    const live = this.target && (sim.phase === 'serve' || sim.phase === 'rally');
    return paddleAt(live ? { x: me.x, y: me.y, ax: this.target.x, ay: this.target.y } : me);
  }

  /** The paddle's pose this frame: face centre offset from the player (dx to their right, dw forward), height, tilt and hand. */
  pose(side, now) {
    const sim = this.sim, pl = sim.p[side], f = side === 0 ? 1 : -1;
    const frac = this.acc / STEP;
    const sw = pl.swing, age = sw ? sim.tick - sw.t0 + frac : 999;
    const st = this.pads[side];
    let hand = st.hand, dx = 1.5, z = 2.9, dw = 0, tilt = 0.32, open = 1, ghost = false;
    const serving = sim.phase === 'serve' && sim.server === side;
    const reach = this.reachFor(side);
    // --- where the paddle rests
    if (side === 0) {
      const pd = this.myPaddle();
      dx = pd.x - pl.x; dw = pd.y - pl.y - PLANE; z = PAD_Z;
      hand = dx > 0.2 ? 1 : dx < -0.2 ? -1 : st.hand;
      if (serving) {
        const w = pl.wind ? 1 - pl.wind / 12 : 0;
        z = 1.5 - w * 0.4; dw -= 0.6 + w * 0.8; tilt = 2.2 + w * 0.6; hand = 1;
      } else if (reach && Math.abs(reach.dx) <= HIT_R + 1) {
        const near = ease.inOutCubic(clamp(1 - (reach.i - 4) / 30, 0, 1));
        z = lerp(PAD_Z, clamp(reach.z, 0.4, 7.5), near);
      }
      // a flick swishes the paddle forward and up
      const fa = (now - (this.flickT || -1e9)) / 220;
      if (fa >= 0 && fa < 1 && !serving) { const u = Math.sin(Math.PI * fa); dw += 0.9 * u; z += 0.45 * u; tilt += 0.55 * u; ghost = true; }
    } else if (serving) {
      const w = pl.wind ? 1 - pl.wind / 12 : 0;
      hand = 1; dx = 2.0 - w * 0.8; z = 1.5 - w * 0.4; dw = -0.6 - w * 0.8; tilt = 2.2 + w * 0.6;
    } else if (reach) {
      hand = reach.dx >= 0 ? 1 : -1;
      const near = clamp(1 - (reach.i - 6) / 40, 0, 1), e = ease.inOutCubic(near);
      dx = lerp(1.5 * hand, clamp(reach.dx, -4, 4), e);
      z = lerp(2.9, clamp(reach.z, 0.4, 8), e);
      if (reach.i < 26) { const u = clamp((26 - reach.i) / 10, 0, 1); tilt = lerp(0.32, 1.25, u); dw = -0.9 * u; } // the pro takes the paddle back
    } else if (sim.phase === 'rally' && sim.lastHitter === side) { dx = 1.3; z = 3.1; }
    // --- a stroke plays out from the contact point, then eases back to rest
    if (sw && sw.t0 !== st.swT0) { // a swing with no hit event (a fault): start it at the ball
      const b = sim.ball;
      st.c = !b.shown ? { dx: 1.6, z: 2.6 } : { dx: (b.x - pl.x) * f, z: clamp(b.z, 0.3, 8.2) }; st.swT0 = sw.t0;
    }
    if (sw && st.c) {
      const s = STROKES[sw.type] || STROKES.drive, len = s[5];
      if (age < len + 12) {
        const sh = sw.serve ? 1 : sw.fore ? 1 : -1;
        const t = ease.outCubic(clamp(age / len, 0, 1));
        const k = 1 - ease.inOutCubic(clamp((age - len) / 12, 0, 1));
        dx = lerp(dx, st.c.dx + s[0] * sh * t, k);
        z = lerp(z, st.c.z + s[1] * t, k);
        dw = lerp(dw, s[2] * t, k);
        tilt = lerp(tilt, lerp(s[3], s[4], t), k);
        if (k > 0.5) hand = sh;
        open = 1 - 0.45 * Math.sin(Math.PI * clamp(age / len, 0, 1)) * k;
        ghost = age < len && (sw.type === 'drive' || sw.type === 'smash' || sw.type === 'ret' || sw.type === 'sHard');
        return { dx, z, dw, tilt, hand, open, ghost, flashA: clamp(1 - age / 5, 0, 1), stroke: true };
      }
    }
    // celebrations: the paddle goes up and twirls
    const c = this.celebrate;
    if (c && c.side === side && now > c.t0) {
      const ct = (now - c.t0) / 1000;
      if (c.small ? ct < 0.9 : ct < 3.5) {
        const up = ease.outBack(clamp(ct * 3, 0, 1));
        dx = lerp(dx, 0.6, up); z += up * (c.small ? 1.6 : 2.6) + (c.small ? 0 : Math.abs(Math.sin(ct * 7)) * 0.8);
        tilt = c.small ? lerp(tilt, -0.25, up) : Math.sin(ct * 9) * 0.5;
      }
    }
    // idle bob, and a light wobble as the player runs
    const sp = Math.hypot(pl.vx, pl.vy) * TPS;
    z += Math.sin(this.t * 2.2 + side * 2) * 0.06 + Math.sin(pl.run * 1.15) * 0.1 * clamp(sp / 10, 0, 1);
    return { dx, z, dw, tilt, hand, open, ghost, flashA: 0 };
  }

  /** Called on every hit: remember where the paddle met the ball so the follow-through starts there. */
  noteContact(side, x, z) {
    const pl = this.sim.p[side], f = side === 0 ? 1 : -1, st = this.pads[side];
    st.c = { dx: (x - pl.x) * f, z: clamp(z, 0.3, 8.2) };
    st.swT0 = pl.swing ? pl.swing.t0 : -1;
  }

  /** Your spot on the court: red when a volley from there would be a kitchen fault. */
  drawSpots(ctx, now) {
    const sim = this.sim, pl = sim.p[0];
    const p = this.P(pl.x, pl.y, 0), sy = this.cam.s * 0.7 + 0.2;
    const danger = sim.phase === 'rally' && sim.lastHitter === 1 && sim.ball.live && sim.bounces === 0 && Math.abs(pl.y) <= KITCHEN && sim.shotNo >= 3;
    const r = p.k * 1.05;
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, sy);
    const g = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.5);
    g.addColorStop(0, danger ? 'rgba(255,80,80,0.45)' : 'rgba(0,20,40,0.3)'); g.addColorStop(1, 'rgba(0,20,40,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2); ctx.fill();
    if (danger) {
      ctx.lineWidth = Math.max(1.5, p.k * 0.16) / sy * 0.7;
      ctx.strokeStyle = Math.sin(now / 90) > 0 ? BAD : '#fff';
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  /** A simple figure: legs, shirt, head (the pro's is their sea-creature icon), seen from your side of the court. */
  drawBody(ctx, side) {
    const sim = this.sim, pl = sim.p[side], look = side === 0 ? ME : sim.bot;
    const sp = Math.hypot(pl.vx, pl.vy) * TPS, run = clamp(sp / 8, 0, 1), ph = pl.run * 1.15;
    const bob = Math.abs(Math.sin(ph)) * 0.18 * run;
    const at = (dx, z) => this.P(pl.x + dx * BODY, pl.y, z * BODY); // drawn larger than life, like the paddles
    const hip = at(0, 2.6 + bob), k = hip.k * BODY;
    ctx.save();
    ctx.globalAlpha = side === 0 ? 0.5 : 0.95;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // legs
    ctx.strokeStyle = look.shorts || '#1b2a4a'; ctx.lineWidth = Math.max(2, k * 0.34);
    for (const s of [-1, 1]) {
      const sw = Math.sin(ph) * s * 0.45 * run;
      const h = at(s * 0.3, 2.5 + bob), ft = at(s * 0.38 + sw * 0.4, 0.08 + Math.max(0, -Math.sin(ph) * s) * 0.4 * run);
      ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(ft.x, ft.y); ctx.stroke();
    }
    // torso
    const sh = at(0, 4.5 + bob), w = k * 0.68;
    ctx.fillStyle = look.shirt;
    ctx.beginPath();
    ctx.moveTo(hip.x - w * 0.85, hip.y); ctx.lineTo(hip.x + w * 0.85, hip.y);
    ctx.lineTo(sh.x + w, sh.y + k * 0.1); ctx.quadraticCurveTo(sh.x, sh.y - k * 0.35, sh.x - w, sh.y + k * 0.1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    // head
    const hd = at(0, 5.25 + bob), hr = Math.max(5, hd.k * BODY * 0.5);
    ctx.save();
    if (side === 0) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = ME.hair; ctx.beginPath(); ctx.arc(hd.x, hd.y, hr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ME.cap; ctx.beginPath(); ctx.arc(hd.x, hd.y - hr * 0.15, hr * 0.98, Math.PI, 0); ctx.fill();
    } else {
      ctx.font = `${Math.round(hr * 2.3)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(sim.bot.icon, hd.x, hd.y);
    }
    ctx.restore();
  }

  drawPaddle(ctx, side, now) {
    const sim = this.sim, pl = sim.p[side], f = side === 0 ? 1 : -1;
    const ps = this.pose(side, now), st = this.pads[side];
    if (!st.cur || ps.flashA > 0) st.cur = { ...ps };
    else {
      const a = 1 - Math.exp(-this.dtF * (side === 0 ? 30 : 16));
      for (const k of ['dx', 'z', 'dw', 'tilt', 'open']) st.cur[k] = lerp(st.cur[k], ps[k], a);
      st.cur.hand = ps.hand;
    }
    st.hand = ps.hand;
    const cur = st.cur;
    const wx = pl.x + cur.dx * f, wy = pl.y + f * (PLANE + cur.dw), wz = Math.max(0.25, cur.z);
    const c = this.P(wx, wy, wz);
    const s = c.k * PAD;
    const handScreen = cur.hand * f;
    const rot = handScreen * cur.tilt;
    // the paddle's shadow on the court
    {
      const sp = this.P(wx + wz * 0.16, wy - wz * 0.4, 0), a = clamp(0.32 - wz * 0.025, 0.08, 0.32);
      ctx.fillStyle = `rgba(0,20,40,${a})`;
      ctx.beginPath(); ctx.ellipse(sp.x, sp.y, sp.k * 0.8, sp.k * 0.8 * (this.cam.s * 0.7 + 0.2), -0.3, 0, Math.PI * 2); ctx.fill();
    }
    // the arm, from the shoulder to the grip
    {
      const sx = handScreen < 0 ? -1 : 1;
      const sh = this.P(pl.x + sx * f * 0.6 * BODY, pl.y, 4.3 * BODY);
      const cs = Math.cos(rot), sn = Math.sin(rot), gx = 0, gy = 2.05;
      const grip = { x: c.x + (gx * cs - gy * sn) * s * cur.open * sx, y: c.y + (gx * sn + gy * cs) * s };
      ctx.save(); ctx.globalAlpha = side === 0 ? 0.6 : 0.9; ctx.lineCap = 'round';
      ctx.strokeStyle = side === 0 ? ME.skin : sim.bot.skin; ctx.lineWidth = Math.max(2, sh.k * 0.26);
      const mid = { x: (sh.x + grip.x) / 2 + (grip.x - sh.x) * 0.05, y: Math.max(sh.y, grip.y) + sh.k * 0.4 };
      ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.quadraticCurveTo(mid.x, mid.y, grip.x, grip.y); ctx.stroke();
      ctx.restore();
    }
    // motion ghosts on fast strokes
    st.hist.push({ x: c.x, y: c.y, rot, s });
    if (st.hist.length > 4) st.hist.shift();
    if (ps.ghost && !this.reduced) {
      for (let i = 0; i < st.hist.length - 1; i++) {
        const h = st.hist[i];
        ctx.globalAlpha = 0.12 + i * 0.08;
        this.paddleShape(ctx, h.x, h.y, h.rot, h.s, cur.open, handScreen, side, true);
      }
      ctx.globalAlpha = 1;
    }
    // the free hand holds the ball before a serve
    if (sim.phase === 'serve' && sim.server === side) this.freeHand(ctx, side);
    this.paddleShape(ctx, c.x, c.y, rot, s, cur.open, handScreen, side, false, ps.flashA);
    this.padScreen[side] = { x: c.x, y: c.y, s };
  }

  freeHand(ctx, side) {
    const b = this.sim.ball, f = side === 0 ? 1 : -1;
    const p = this.P(b.x - 0.1 * f, b.y, Math.max(0.2, b.z - 0.32)), s = p.k * PAD;
    const skin = side === 0 ? ME.skin : this.sim.bot.skin;
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(s, s);
    ctx.lineJoin = 'round'; ctx.lineWidth = 0.07; ctx.strokeStyle = 'rgba(40,20,10,0.55)';
    // forearm fading away below
    const g = ctx.createLinearGradient(0, 0.2, 0, 1.6);
    g.addColorStop(0, skin); g.addColorStop(1, 'rgba(242,193,141,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-0.22, 0.2); ctx.lineTo(0.22, 0.2); ctx.lineTo(0.3, 1.6); ctx.lineTo(-0.3, 1.6); ctx.closePath(); ctx.fill();
    // cupped palm and fingers
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.ellipse(0, 0.12, 0.42, 0.26, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.ellipse(i * 0.24, -0.08, 0.1, 0.16, i * 0.25, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }

  /** A pickleball paddle with grip and the hand around it, centred on the face. */
  paddleShape(ctx, x, y, rot, s, open, handScreen, side, ghost, flashA = 0) {
    const look = side === 0 ? ME : { paddle: this.sim.bot.paddle, skin: this.sim.bot.skin, shirt: this.sim.bot.shirt };
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s * open * (handScreen < 0 ? -1 : 1), s);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // handle and throat
    ctx.fillStyle = '#20262e';
    ctx.beginPath(); ctx.moveTo(-0.27, 0.9); ctx.lineTo(0.27, 0.9); ctx.lineTo(0.17, 1.25); ctx.lineTo(0.17, 2.45); ctx.quadraticCurveTo(0, 2.56, -0.17, 2.45); ctx.lineTo(-0.17, 1.25); ctx.closePath(); ctx.fill();
    if (!ghost) {
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 0.05;
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(-0.17, 1.35 + i * 0.22); ctx.lineTo(0.17, 1.22 + i * 0.22); ctx.stroke(); }
    }
    // the face
    const g = ctx.createLinearGradient(-0.8, -1.1, 0.8, 1);
    g.addColorStop(0, shade(look.paddle, 0.35)); g.addColorStop(0.55, look.paddle); g.addColorStop(1, shade(look.paddle, -0.25));
    ctx.fillStyle = ghost ? look.paddle : g;
    roundRect(ctx, -0.78, -1.1, 1.56, 2.05, 0.62); ctx.fill();
    ctx.lineWidth = 0.13; ctx.strokeStyle = '#1b222b'; ctx.stroke();
    if (!ghost) {
      ctx.save(); roundRect(ctx, -0.78, -1.1, 1.56, 2.05, 0.62); ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath(); ctx.moveTo(-0.9, -0.2); ctx.lineTo(-0.2, -1.2); ctx.lineTo(0.12, -1.2); ctx.lineTo(-0.9, 0.25); ctx.closePath(); ctx.fill();
      // a wave logo
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 0.09;
      ctx.beginPath(); ctx.arc(0.05, 0.05, 0.3, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-0.18, 0.1); ctx.quadraticCurveTo(-0.06, -0.08, 0.05, 0.08); ctx.quadraticCurveTo(0.16, 0.22, 0.28, 0.04); ctx.stroke();
      if (flashA > 0) { ctx.fillStyle = `rgba(255,255,255,${0.75 * flashA})`; ctx.fillRect(-1, -1.3, 2, 2.4); }
      ctx.restore();
    }
    if (!ghost) {
      // the hand: a fist round the grip, thumb over the top, forearm fading out
      const skin = look.skin;
      const fg = ctx.createLinearGradient(0, 2.1, 0, 3.7);
      fg.addColorStop(0, skin); fg.addColorStop(1, hexA(skin, 0));
      ctx.fillStyle = fg; ctx.beginPath(); ctx.moveTo(-0.28, 2.05); ctx.lineTo(0.34, 2.05); ctx.lineTo(0.46, 3.7); ctx.lineTo(-0.3, 3.7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = look.shirt; roundRect(ctx, -0.33, 2.2, 0.72, 0.26, 0.08); ctx.fill(); // wristband
      ctx.strokeStyle = 'rgba(60,30,15,0.6)'; ctx.lineWidth = 0.06; ctx.fillStyle = skin;
      roundRect(ctx, -0.3, 1.42, 0.68, 0.8, 0.26); ctx.fill(); ctx.stroke(); // palm
      for (let i = 0; i < 4; i++) { roundRect(ctx, -0.36, 1.44 + i * 0.185, 0.36, 0.19, 0.09); ctx.fill(); ctx.stroke(); } // fingers
      ctx.beginPath(); ctx.ellipse(0.06, 1.5, 0.11, 0.24, -0.35, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); // thumb
    }
    ctx.restore();
  }

  /** Where to meet the incoming ball: a glowing ring on the court under it and the ball's ghost at that height. */
  drawMeet(ctx, now) {
    const sim = this.sim;
    if (sim.tick !== this.meetTick) {
      this.meetTick = sim.tick;
      const m = sim.phase === 'rally' && sim.lastHitter === 1 && sim.ball.live ? meetPoint(sim) : null;
      // hold the spot steady: only move it when the read changes noticeably
      if (!m) this.meet = null;
      else if (!this.meet || Math.hypot(m.x - this.meet.x, m.y - this.meet.y) > 0.9 || this.meet.ball !== sim.p[1].swing?.t0) this.meet = { ...m, ball: sim.p[1].swing?.t0, t0: now };
      else Object.assign(this.meet, { late: m.late, z: lerp(this.meet.z, m.z, 0.3) });
    }
    const m = this.meet;
    if (!m) return;
    const pd = this.myPaddle(), on = Math.abs(pd.x - m.x) <= HIT_R * 0.8 && Math.abs(pd.y - (m.y - 0)) <= 2.2;
    const col = m.late ? '#ffb347' : on ? GOOD : '#ffffff';
    const g = this.P(m.x, m.y, 0), b = this.P(m.x, m.y, m.z), age = (now - m.t0) / 1000;
    const r = g.k * (HIT_R * 0.55) * (1 + 0.08 * Math.sin(age * 8));
    ctx.save();
    ctx.translate(g.x, g.y); ctx.scale(1, this.cam.s * 0.75 + 0.2);
    ctx.fillStyle = hexA(col.length === 7 ? col : '#ffffff', on ? 0.3 : 0.16);
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    // a dotted stem up to where the ball will be, and its ghost there
    ctx.save();
    ctx.strokeStyle = col; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 0.8; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(4, b.k * 0.3), 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  drawChargeAndChips(ctx, now) {
    const sim = this.sim, me = sim.p[0];
    const ps = this.padScreen[0];
    // where you are pointing, while your player is still running there
    if (this.target && (sim.phase === 'serve' || sim.phase === 'rally')) {
      const pd = this.myPaddle(), d = Math.hypot(pd.x - this.target.x, pd.y - this.target.y);
      if (d > 0.8) {
        const p = this.P(this.target.x, this.target.y, PAD_Z), r = Math.max(5, p.k * 0.55);
        ctx.save(); ctx.globalAlpha = clamp((d - 0.8) / 1.5, 0, 0.75);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.moveTo(p.x - r * 1.5, p.y); ctx.lineTo(p.x - r * 0.5, p.y); ctx.moveTo(p.x + r * 0.5, p.y); ctx.lineTo(p.x + r * 1.5, p.y);
        ctx.stroke(); ctx.restore();
      }
    }
    const sl = this.swingLabel;
    if (sl && now - sl.t0 < 700 && ps) {
      const t = (now - sl.t0) / 700;
      ctx.save(); ctx.globalAlpha = 1 - t; ctx.font = `900 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(4,14,34,0.8)';
      const y = ps.y - ps.s * 1.9 - t * 10;
      ctx.strokeText(sl.text, ps.x, y); ctx.fillStyle = sl.col; ctx.fillText(sl.text, ps.x, y);
      ctx.restore();
    }
    // your flicks, as fading streaks
    this.swipes = this.swipes.filter((w) => now - w.t0 < 420);
    for (const w of this.swipes) {
      const t = (now - w.t0) / 420;
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let i = 1; i < w.pts.length; i++) {
        const f = i / w.pts.length;
        ctx.globalAlpha = (1 - t) * f * 0.7; ctx.strokeStyle = w.col; ctx.lineWidth = 2 + f * 8 * (1 - t);
        ctx.beginPath(); ctx.moveTo(w.pts[i - 1].x, w.pts[i - 1].y); ctx.lineTo(w.pts[i].x, w.pts[i].y); ctx.stroke();
      }
      ctx.restore();
    }
    // a rule hint over your head
    let chip = null;
    if (sim.phase === 'rally' && sim.lastHitter === 1 && sim.ball.live) {
      if (sim.bounces === 0 && sim.shotNo < 3) chip = ['⬇ LET IT BOUNCE', '#ffd45e', '#3b2a00'];
      else if (sim.bounces === 0 && Math.abs(me.y) <= KITCHEN) chip = ['⚠ NO VOLLEY IN THE KITCHEN', '#ff6b6b', '#fff'];
    } else if (sim.phase === 'serve' && sim.server === 0) chip = [sim.clock < 5 * TPS ? `⏱ SERVE · ${Math.ceil(sim.clock / TPS)}s` : '🎯 FLICK UP TO SERVE', '#8ff3ff', '#05303a'];
    if (chip) {
      const head = this.P(me.x, me.y, 7.4);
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
    if (t < 0) return; // not yet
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
<div class="tip">👆 <b>Your paddle goes where you point.</b> Drag your finger anywhere on the court (or move your mouse) and your player runs after the paddle – a ball far away needs you to move early. On a phone the paddle floats just above your fingertip so you can see it.</div>
<div class="tip">🟢 <b>Meet the ball at the glowing spot.</b> When a ball comes your way, a ring and a ghost ball show the best place to play it. Hold your paddle there and the ball <b>blocks</b> back softly by itself.</div>
<div class="tip">⚡ <b>Flick up through the ball</b> just as it arrives for a real shot: a gentle flick dinks or drops, a fast one drives (a smash on a high ball). Flick up-left or up-right to aim. Flick right as the ball reaches your paddle for a <b>perfect</b>, accurate shot.</div>
<div class="tip">🎯 <b>Serve</b> with a flick, underhand, diagonally into the glowing box. It must clear the kitchen. You have 10 seconds after the score call. Serve from the right when your score is even, the left when it's odd.</div>
<div class="tip">⬇ <b>Two-bounce rule:</b> the return of serve and the third shot must bounce before anyone hits them – a still paddle lets them by, but flicking at one is a fault. After that you may volley (hit it out of the air).</div>
<div class="tip">🚫 <b>The kitchen</b> (the 7-ft zone by the net): you can't volley while standing in it. Step in only to play a ball that has bounced.</div>
<div class="tip">🧮 Ladder games use <b>rally scoring</b> to 11, win by 2: every rally scores and the winner serves. Friendly games can use classic <b>side-out scoring</b> instead (only the server scores).</div>
<div class="tip">📏 Lines are in. A ball that lands out, hits the net or bounces twice loses the rally. A red ring means a ball is going out: let it go!</div>
<div class="tip">⌨️ Keyboard: arrows (or WASD) move the paddle, J soft flick, K / Space hard flick – hold ◀ or ▶ while flicking to aim. A mouse click is a flick too.</div>`;
