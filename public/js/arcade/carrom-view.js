// Carrom renderer + input, laid out like a proper carrom table app:
//   • a player card above and below the board (avatar, name, the coins
//     they've pocketed, score, a glowing ring on whoever's turn it is)
//   • a big lacquered board with crisp markings and deep pockets
//   • a striker slider under the board to place the striker
//   • pull back anywhere on the board to aim: a power-coloured arrow, the
//     ghost striker where it first touches a coin, and that coin's path
//   • coins that drop into the pockets and fly over to the scorer's card
// The sim works out each shot in full; the view replays the frames.
import { SIZE, COIN_R, STRIKER_R, POCKETS, POCKET_R, BASE, XMIN, XMAX, COLOR, rack, LADDER } from './carrom.js';
import { Particles, Shake, roundRect, fitCanvas, clamp, ease, fitText, playInsets } from './fx.js';
import { sfx, haptic } from '../audio.js';

const TICKS_PER_SEC = 160;
const FONT = 'ui-rounded, system-ui, sans-serif';
const BOT_ICON = { 'Sleepy Seal': '🦭', 'Sandy Crab': '🦀', 'Captain Cod': '🐟', 'Marlin Max': '🐠', 'Admiral Orca': '🐋' };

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
    this.anim = null;
    this.placeX = sim.board.striker.x;
    this.drag = null;
    this.sinking = [];   // coins dropping into a pocket
    this.flyers = [];    // coins flying from a pocket to a player card
    this.pulse = [0, 0]; // card bump when a coin lands
    this.sprites = new Map();
    this.syncShown();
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
  get busy() { return !!(this.cur || this.queue.length); }

  syncShown() {
    const b = this.board;
    this.shown = { w: b.pocketed.w, b: b.pocketed.b, queen: b.queen.by };
  }

  // ------------------------------------------------------------ layout
  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const cardH = clamp(Math.round(H * 0.07), 48, 60);
    const sliderH = 44, gap = clamp(Math.round(H * 0.012), 5, 10);
    // full screen: the top card shares the pause button's row, the board runs edge to edge
    const ins = playInsets(this.canvas, 26);
    const r = this.canvas.getBoundingClientRect();
    const pb = this.canvas.closest('.screen')?.querySelector('#ar-pause')?.getBoundingClientRect();
    const top = pb && pb.height ? Math.max(0, pb.top - r.top) : 6;
    const pauseR = pb && pb.width ? pb.right - r.left + 6 : 0;
    const bottom = H - ins.bottom;
    let outer = Math.min(W - 4, bottom - top - cardH * 2 - sliderH - gap * 3);
    outer = Math.max(outer, Math.min(W, H) * 0.55);
    const total = cardH * 2 + sliderH + outer + gap * 3;
    const spare = Math.max(0, bottom - top - total);
    const x0 = (W - outer) / 2;
    let y = top;
    this.cards = [];
    const cx0 = Math.max(x0, pauseR || x0);
    this.cards[1] = { x: cx0, y, w: x0 + outer - cx0, h: cardH };
    y += cardH + gap + spare / 2;
    this.frame = outer * 0.035;
    this.s = (outer - this.frame * 2) / SIZE;
    this.ox = x0 + this.frame;
    this.oy = y + this.frame;
    this.outer = outer;
    this.bx = x0; this.by = y;
    y += outer + gap;
    this.slider = { x: x0 + outer * 0.06, y, w: outer * 0.88, h: sliderH };
    y += sliderH + gap + spare / 2;
    this.cards[0] = { x: x0, y, w: outer, h: cardH };
    this.sprites.clear();
    this.bake();
  }
  px(x) { return this.ox + x * this.s; }
  py(y) { return this.oy + y * this.s; }
  ux(px) { return (px - this.ox) / this.s; }
  uy(py) { return (py - this.oy) / this.s; }
  get thumbR() { return Math.min(this.slider.h * 0.46, STRIKER_R * this.s * 1.15); }
  sliderX(x) { const s = this.slider, r = this.thumbR + 6; return s.x + r + ((x - XMIN) / (XMAX - XMIN)) * (s.w - r * 2); }
  sliderU(px) { const s = this.slider, r = this.thumbR + 6; return XMIN + ((px - s.x - r) / (s.w - r * 2)) * (XMAX - XMIN); }

  /** The table, the board and its markings: drawn once into an offscreen canvas. */
  bake() {
    const c = document.createElement('canvas');
    c.width = Math.ceil(this.W * this.dpr); c.height = Math.ceil(this.H * this.dpr);
    const g = c.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const o = this.outer, x0 = this.bx, y0 = this.by, cx = x0 + o / 2, cy = y0 + o / 2;
    // warm lamp light on the table under the board
    const lamp = g.createRadialGradient(cx, cy, o * 0.2, cx, cy, Math.max(this.W, this.H) * 0.75);
    lamp.addColorStop(0, 'rgba(255,214,150,0.22)'); lamp.addColorStop(0.55, 'rgba(255,190,120,0.05)'); lamp.addColorStop(1, 'rgba(0,0,0,0.35)');
    g.fillStyle = lamp; g.fillRect(0, 0, this.W, this.H);
    // frame: dark lacquered wood with a bevel
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 26; g.shadowOffsetY = 12;
    roundRect(g, x0, y0, o, o, this.frame * 0.7);
    const fr = g.createLinearGradient(x0, y0, x0 + o, y0 + o);
    fr.addColorStop(0, '#7a4520'); fr.addColorStop(0.45, '#4a240e'); fr.addColorStop(1, '#2a1306');
    g.fillStyle = fr; g.fill();
    g.restore();
    g.save(); roundRect(g, x0, y0, o, o, this.frame * 0.7); g.clip();
    g.strokeStyle = 'rgba(255,210,160,0.07)'; g.lineWidth = 1;
    for (let k = 0; k < 46; k++) { const yy = y0 + k * o / 46; g.beginPath(); g.moveTo(x0, yy); g.bezierCurveTo(x0 + o / 3, yy + 5, x0 + o * 2 / 3, yy - 5, x0 + o, yy + 2); g.stroke(); }
    g.restore();
    // bevel highlights
    g.lineWidth = 2;
    roundRect(g, x0 + 1, y0 + 1, o - 2, o - 2, this.frame * 0.7); g.strokeStyle = 'rgba(255,220,170,0.25)'; g.stroke();
    const S = SIZE * this.s, ix = this.ox, iy = this.oy;
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(ix - 3, iy - 3, S + 6, S + 6);
    // playing surface: pale maple
    const pl = g.createRadialGradient(ix + S / 2, iy + S * 0.45, S * 0.05, ix + S / 2, iy + S / 2, S * 0.78);
    pl.addColorStop(0, '#fbe9c4'); pl.addColorStop(0.7, '#f0cf93'); pl.addColorStop(1, '#dcae6a');
    g.fillStyle = pl; g.fillRect(ix, iy, S, S);
    g.save(); g.beginPath(); g.rect(ix, iy, S, S); g.clip();
    for (let k = 0; k < 90; k++) {
      const yy = iy + k * S / 90;
      g.strokeStyle = `rgba(160,100,40,${0.05 + (k % 5 === 0 ? 0.05 : 0)})`; g.lineWidth = 0.6 + (k % 3) * 0.35;
      g.beginPath(); g.moveTo(ix, yy); g.bezierCurveTo(ix + S * 0.3, yy + Math.sin(k) * 4, ix + S * 0.7, yy - Math.cos(k * 1.3) * 4, ix + S, yy + Math.sin(k * 0.7) * 3); g.stroke();
    }
    // inner shadow along the rails
    const edge = (x1, y1, x2, y2) => { const sg = g.createLinearGradient(x1, y1, x2, y2); sg.addColorStop(0, 'rgba(60,25,5,0.35)'); sg.addColorStop(1, 'rgba(60,25,5,0)'); return sg; };
    const e = S * 0.03;
    g.fillStyle = edge(ix, iy, ix, iy + e); g.fillRect(ix, iy, S, e);
    g.fillStyle = edge(ix, iy, ix + e, iy); g.fillRect(ix, iy, e, S);
    g.fillStyle = edge(ix + S, iy, ix + S - e, iy); g.fillRect(ix + S - e, iy, e, S);
    g.fillStyle = edge(ix, iy + S, ix, iy + S - e); g.fillRect(ix, iy + S - e, S, e);
    g.restore();
    // markings
    const ink = '#2b1608';
    const L = Math.max(1.2, this.s * 2.2);
    const line = (x1, y1, x2, y2, w = L) => { g.lineWidth = w; g.beginPath(); g.moveTo(this.px(x1), this.py(y1)); g.lineTo(this.px(x2), this.py(y2)); g.stroke(); };
    const circ = (x, y, r, fill, w = L) => { g.lineWidth = w; g.beginPath(); g.arc(this.px(x), this.py(y), r * this.s, 0, Math.PI * 2); if (fill) { g.fillStyle = fill; g.fill(); } g.stroke(); };
    g.strokeStyle = ink;
    const gap = 30, end = 14;
    for (const [p, q] of [[BASE[0], 1], [BASE[1], -1]]) {
      line(XMIN - end, p - q * gap / 2, XMAX + end, p - q * gap / 2); line(XMIN - end, p + q * gap / 2, XMAX + end, p + q * gap / 2);
      circ(XMIN - end, p, gap / 2, '#c62828'); circ(XMAX + end, p, gap / 2, '#c62828');
    }
    for (const p of [BASE[1], BASE[0]]) {
      line(p - gap / 2, XMIN - end, p - gap / 2, XMAX + end); line(p + gap / 2, XMIN - end, p + gap / 2, XMAX + end);
      circ(p, XMIN - end, gap / 2, '#c62828'); circ(p, XMAX + end, gap / 2, '#c62828');
    }
    // diagonal arrows from the centre area towards each pocket
    for (const [qx, qy] of POCKETS) {
      const dx = qx < 500 ? 1 : -1, dy = qy < 500 ? 1 : -1;
      const ax = qx + dx * 105, ay = qy + dy * 105, bx = qx + dx * 300, by = qy + dy * 300;
      line(bx, by, ax, ay);
      // arrow head pointing at the pocket
      // arrow head: tip at (ax, ay), opening back along the line
      const u = Math.SQRT1_2, hl = 26, hw = 11;
      const ux = dx * u, uy = dy * u;              // unit vector away from the pocket
      g.fillStyle = ink; g.beginPath();
      g.moveTo(this.px(ax), this.py(ay));
      g.lineTo(this.px(ax + ux * hl - uy * hw), this.py(ay + uy * hl + ux * hw));
      g.lineTo(this.px(ax + ux * hl + uy * hw), this.py(ay + uy * hl - ux * hw));
      g.closePath(); g.fill();
      circ(bx + dx * 12, by + dy * 12, 14);
    }
    // centre: ring, star petals and the red dot
    circ(500, 500, 150, null, L * 1.2);
    circ(500, 500, 142, null, L * 0.7);
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4 + Math.PI / 8;
      g.save();
      g.translate(this.px(500), this.py(500)); g.rotate(ang);
      g.beginPath();
      g.moveTo(COIN_R * 1.6 * this.s, 0);
      g.quadraticCurveTo(80 * this.s, -22 * this.s, 128 * this.s, 0);
      g.quadraticCurveTo(80 * this.s, 22 * this.s, COIN_R * 1.6 * this.s, 0);
      g.fillStyle = k % 2 ? 'rgba(198,40,40,0.75)' : 'rgba(43,22,8,0.75)'; g.fill();
      g.restore();
    }
    circ(500, 500, COIN_R + 8, '#c62828');
    circ(500, 500, COIN_R + 2, null, L * 0.6);
    // pockets: deep holes with a brass rim
    for (const [qx, qy] of POCKETS) {
      const X = this.px(qx), Y = this.py(qy), R = POCKET_R * 1.18 * this.s;
      g.beginPath(); g.arc(X, Y, R + 3, 0, Math.PI * 2); g.fillStyle = '#b8873b'; g.fill();
      const pg = g.createRadialGradient(X - R * 0.2, Y - R * 0.25, R * 0.1, X, Y, R);
      pg.addColorStop(0, '#000'); pg.addColorStop(0.7, '#0b0603'); pg.addColorStop(1, '#3a2412');
      g.fillStyle = pg; g.beginPath(); g.arc(X, Y, R, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(255,230,170,0.5)'; g.lineWidth = 1.2;
      g.beginPath(); g.arc(X, Y, R + 2, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
    }
    this.baked = c;
  }

  /** Crisp pre-rendered piece, with its soft shadow baked in. */
  sprite(kind, R) {
    const key = `${kind}:${R.toFixed(2)}`;
    let c = this.sprites.get(key);
    if (c) return c;
    const pad = Math.ceil(R * 0.6), size = Math.ceil(R * 2 + pad * 2);
    c = document.createElement('canvas');
    c.width = c.height = Math.ceil(size * this.dpr);
    const g = c.getContext('2d');
    g.scale(this.dpr, this.dpr);
    const X = size / 2, Y = size / 2;
    // shadow
    g.save(); g.shadowColor = 'rgba(30,12,0,0.55)'; g.shadowBlur = R * 0.45; g.shadowOffsetX = R * 0.12; g.shadowOffsetY = R * 0.28;
    g.beginPath(); g.arc(X, Y, R * 0.98, 0, Math.PI * 2); g.fillStyle = '#000'; g.fill(); g.restore();
    const pal = {
      w: { hi: '#fffdf6', mid: '#f3e6c8', lo: '#c9ad7c', groove: 'rgba(130,95,45,0.55)', shine: 'rgba(255,255,255,0.95)' },
      b: { hi: '#6e4a36', mid: '#3a2217', lo: '#140a05', groove: 'rgba(255,225,190,0.28)', shine: 'rgba(255,240,220,0.4)' },
      q: { hi: '#ff8f8f', mid: '#e53935', lo: '#7f0f12', groove: 'rgba(255,215,150,0.6)', shine: 'rgba(255,255,255,0.75)' },
      s: { hi: '#ffffff', mid: '#dcecff', lo: '#7fa9de', groove: 'rgba(25,80,170,0.7)', shine: 'rgba(255,255,255,0.95)' },
    }[kind];
    // body
    const bg = g.createRadialGradient(X - R * 0.35, Y - R * 0.4, R * 0.1, X, Y, R);
    bg.addColorStop(0, pal.hi); bg.addColorStop(0.55, pal.mid); bg.addColorStop(1, pal.lo);
    g.fillStyle = bg; g.beginPath(); g.arc(X, Y, R, 0, Math.PI * 2); g.fill();
    // rim bevel
    g.lineWidth = Math.max(1, R * 0.08);
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(X, Y, R - g.lineWidth / 2, 0, Math.PI * 2); g.stroke();
    // carved grooves (dark + light pair so they look cut in)
    const grooves = kind === 's' ? [0.82] : [0.74, 0.46];
    for (const k of grooves) {
      g.lineWidth = Math.max(0.8, R * 0.07);
      g.strokeStyle = pal.groove; g.beginPath(); g.arc(X, Y, R * k, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = Math.max(0.5, R * 0.035);
      g.beginPath(); g.arc(X + R * 0.03, Y + R * 0.04, R * k + R * 0.04, 0, Math.PI * 2); g.stroke();
    }
    if (kind === 's') {
      // striker: a blue star badge
      const sr = R * 0.62;
      g.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? sr * 0.45 : sr; g.lineTo(X + Math.cos(a) * r, Y + Math.sin(a) * r); }
      g.closePath();
      const sg = g.createLinearGradient(X, Y - sr, X, Y + sr);
      sg.addColorStop(0, '#4fa3ff'); sg.addColorStop(1, '#1546a8');
      g.fillStyle = sg; g.fill();
      g.lineWidth = Math.max(0.8, R * 0.05); g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke();
    } else {
      g.fillStyle = pal.groove; g.beginPath(); g.arc(X, Y, R * 0.14, 0, Math.PI * 2); g.fill();
    }
    // specular shine
    const sh = g.createRadialGradient(X - R * 0.38, Y - R * 0.45, 0, X - R * 0.38, Y - R * 0.45, R * 0.6);
    sh.addColorStop(0, pal.shine); sh.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sh; g.beginPath(); g.arc(X, Y, R, 0, Math.PI * 2); g.fill();
    c.half = size / 2;
    this.sprites.set(key, c);
    return c;
  }
  piece(kind, X, Y, R, alpha = 1) {
    const sp = this.sprite(kind, R);
    const ctx = this.ctx;
    if (alpha < 1) { ctx.save(); ctx.globalAlpha *= alpha; }
    ctx.drawImage(sp, X - sp.half, Y - sp.half, sp.half * 2, sp.half * 2);
    if (alpha < 1) ctx.restore();
  }
  drawCoin(kind, x, y) { this.piece(kind, this.px(x), this.py(y), COIN_R * this.s); }

  // ------------------------------------------------------------ input
  canPlay() { return !this.busy && !this.sim.over && !this.board.over && (this.sim.party || this.side === 0); }
  pt(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  fixPlace() {
    const n = this.board.nearestPlace(this.side, Math.round(this.placeX));
    if (n !== null) this.placeX = n;
  }
  inSlider(p) { const s = this.slider; return p.y > s.y - 12 && p.y < s.y + s.h + 12 && p.x > s.x - 20 && p.x < s.x + s.w + 20; }
  down(e) {
    if (!this.canPlay()) return;
    const p = this.pt(e);
    if (this.inSlider(p)) { this.drag = { mode: 'slide' }; this.moveP(e); return; }
    const x = this.ux(p.x), y = this.uy(p.y);
    const by = BASE[this.side];
    // on the striker: a sideways drag places it, a pull away from the line aims from it
    if (Math.abs(y - by) < 50 && Math.abs(x - this.placeX) < 70) this.drag = { mode: 'pick', start: { x: this.px(this.placeX), y: this.py(by) }, at: p };
    else this.drag = { mode: 'aim', start: p };
    this.moveP(e);
  }
  setPlace(x) {
    const want = clamp(Math.round(x), XMIN, XMAX);
    if (this.board.canPlace(this.side, want)) {
      if (Math.abs(want - (this.lastTick ?? want)) > 40) { sfx.tap(); this.lastTick = want; }
      this.placeX = want;
    } else {
      // jump over a coin sitting on the line
      const n = this.board.nearestPlace(this.side, want);
      if (n !== null && Math.abs(n - want) < 60) this.placeX = n;
    }
  }
  moveP(e) {
    if (!this.drag) return;
    const p = this.pt(e);
    if (this.drag.mode === 'slide') { this.setPlace(this.sliderU(p.x)); return; }
    if (this.drag.mode === 'pick') {
      const dx = p.x - this.drag.at.x, dy = p.y - this.drag.at.y;
      if (Math.hypot(dx, dy) < 8) return;
      this.drag.mode = Math.abs(dx) > Math.abs(dy) * 1.4 ? 'place' : 'aim';
    }
    if (this.drag.mode === 'place') { this.setPlace(this.ux(p.x)); return; }
    // slingshot: pull back from wherever you touched; the shot goes the other way
    const vx = this.drag.start.x - p.x, vy = this.drag.start.y - p.y;
    const len = Math.hypot(vx, vy);
    this.drag.finger = p;
    if (len < 10) { this.drag.aim = null; return; }
    if ((this.side === 0 ? vy : -vy) >= -2) { this.drag.aim = null; this.drag.back = true; return; } // the striker only goes forward
    this.drag.back = false;
    this.drag.aim = { dx: vx / len, dy: vy / len, power: clamp((len - 10) / (this.outer * 0.32), 0, 1), len };
    const step = Math.round(this.drag.aim.power * 10);
    if (step !== this.drag.step) { this.drag.step = step; if (step > 0) haptic(4); }
  }
  up() {
    const d = this.drag;
    this.drag = null;
    this.lastTick = null;
    if (!d || d.mode !== 'aim' || !d.aim || d.aim.power < 0.06) return;
    const power = Math.max(1, Math.round(d.aim.power * 100));
    this.prevPlace = Math.round(this.placeX);
    const res = this.sim.shoot(Math.round(this.placeX), Math.round(d.aim.dx * 10000), Math.round(d.aim.dy * 10000), power);
    if (!res.ok) { sfx.bad(); return; }
    haptic(15);
    this.hooks.onChange?.(this.sim);
    this.playEvents(res.events, true);
    if (res.end) this.queueEnd(res.end, res.next || []);
    this.renderControls();
  }

  // ------------------------------------------------------------ playback
  playEvents(list) {
    list.forEach((ev) => {
      if (!this.sim.party && ev.side === 1) {
        // show the bot sliding its striker and lining up the shot first
        this.queue.push({ dur: this.reduced ? 150 : 900, start: () => { this.turnSide = 1; this.botAim = { from: this.placeX, x: ev.shot.x, dx: ev.shot.dx, dy: ev.shot.dy, power: ev.shot.power / 100 }; }, tick: (t) => { this.placeX = this.botAim.from + (ev.shot.x - this.botAim.from) * ease.inOutCubic(Math.min(1, t * 1.7)); }, done: () => { this.botAim = null; } });
      }
      this.queue.push({ ev, dur: Math.max(200, (ev.frames.length / TICKS_PER_SEC) * 1000), start: () => this.startShot(ev), tick: (t) => this.tickShot(ev, t), done: () => this.endShot(ev) });
    });
  }
  startShot(ev) {
    this.anim = { ev, frame: -1, sunk: new Set(), hit: 0 };
    this.turnSide = ev.side;
    sfx.chessCapture?.();
  }
  owner(kind, shooter) { return kind === 'w' ? 0 : kind === 'b' ? 1 : shooter; }
  tickShot(ev, t) {
    const f = Math.min(ev.frames.length - 1, Math.floor(t * ev.frames.length));
    const a = this.anim;
    for (let k = a.frame + 1; k <= f; k++) {
      for (; a.hit < ev.hits.length && ev.hits[a.hit][0] <= k; a.hit++) {
        const [, kind, v] = ev.hits[a.hit];
        if (kind === 'coin') { sfx.place(); if (v > 8) haptic(8); } else if (v > 4) sfx.tap();
      }
      for (const s of ev.sunk) {
        if (s.t !== k || a.sunk.has(s.id)) continue;
        a.sunk.add(s.id);
        const X = this.px(s.px), Y = this.py(s.py);
        this.sinking.push({ kind: s.kind, X, Y, t0: performance.now() });
        if (s.kind === 's') { sfx.bad(); this.fx.text(X + (s.px < 500 ? 50 : -50), Y + (s.py < 500 ? 40 : -40), 'Foul!', '#ff8a80', 22); this.shake.kick(0.5); continue; }
        sfx.coin();
        haptic(12);
        if (!this.reduced) this.fx.burst(X, Y, s.kind === 'q' ? ['#ff5252', '#ffd54f', '#fff'] : s.kind === 'w' ? ['#fff8e1', '#ffe082', '#fff'] : ['#3e2723', '#8d6e63', '#ffd54f'], 18, 220);
        if (s.kind === 'q') { sfx.fanfare(2); this.fx.text(X + (s.px < 500 ? 60 : -60), Y + (s.py < 500 ? 40 : -40), '👑 Queen!', '#ffd54f', 20); }
        const to = this.owner(s.kind, ev.side);
        this.flyers.push({ kind: s.kind, X, Y, to, t0: performance.now() + 220 });
      }
    }
    a.frame = f;
  }
  endShot(ev) {
    this.lastFrame = ev.frames[ev.frames.length - 1];
    this.anim = null;
    const mid = this.py(500);
    const msgs = [];
    if (ev.notes.includes('queen-covered')) msgs.push(['👑 Queen covered!', '#ffd54f']);
    if (ev.notes.includes('queen-pending')) msgs.push(['👑 Now cover the queen!', '#ffd54f']);
    if (ev.notes.includes('queen-back')) msgs.push(['👑 Queen goes back', '#ffd1d1']);
    if (ev.notes.includes('queen-first')) msgs.push(['👑 Pocket the queen before your last coin!', '#ffd1d1']);
    if (ev.notes.includes('their-last')) msgs.push(['Foul – that was their last coin!', '#ffd1d1']);
    if (ev.foul) msgs.push([ev.returned.length ? 'Foul – a coin returns' : 'Foul!', '#ffd1d1']);
    else if (ev.again) msgs.push([(this.sim.party || ev.side === 0) ? 'Shoot again! 🎯' : `${this.name(ev.side)} goes again`, '#fff']);
    msgs.forEach(([m, c], i) => this.fx.text(this.W / 2, mid - 40 + i * 30, m, c, 22));
    // shooting again from the same side? keep the striker where you had it
    this.placeX = ev.again && !ev.foul && this.prevPlace !== undefined && ev.side === this.board.turn && (this.sim.party || ev.side === 0) && this.board.canPlace(ev.side, this.prevPlace) ? this.prevPlace : this.board.striker.x;
    if (!this.busy) this.fixPlace();
    this.hooks.onChange?.(this.sim);
    this.renderControls();
  }
  name(side) {
    if (this.sim.party) return side === 0 ? 'White' : 'Black';
    return side === 0 ? 'You' : this.sim.botName;
  }

  queueEnd(end, next) {
    this.queue.push({ dur: 1900, start: () => {
      const won = this.sim.party ? true : end.winner === 0;
      this.endCard = { text: this.sim.party ? end.reason : won ? '🏆 Board cleared!' : `${this.sim.botName} wins`, sub: this.sim.party ? `White ${this.sim.tally[0]} – ${this.sim.tally[1]} Black` : won ? `+${end.gained} · next: stronger bot` : `+${end.gained}`, won, t0: performance.now() };
      if (won) { sfx.win(); if (!this.reduced) this.fx.confetti(this.W, this.H, 130); } else { sfx.lose(); this.shake.kick(0.8); }
    }, tick() {}, done: () => {
      this.endCard = null;
      this.sinking = []; this.flyers = [];
      if (this.sim.party) { this.sim.newBoard(); this.placeX = this.board.striker.x; this.fixPlace(); this.syncShown(); this.banner(); this.renderControls(); return; }
      this.hooks.onRound?.(end);
      if (this.sim.over) { this.finish(); return; }
      this.placeX = 500;
      this.lastFrame = null;
      this.syncShown();
      this.banner();
      this.playEvents(next);
      this.renderControls();
      this.hooks.onChange?.(this.sim);
    } });
  }
  finish() { if (!this.overSent) { this.overSent = true; this.hooks.onOver?.(); } }

  banner() {
    this.bannerCard = { text: this.sim.party ? `Board ${this.sim.boardNo}` : `Board ${this.sim.boardNo} of ${LADDER}`, sub: this.sim.party ? `${this.board.turn ? 'Black' : 'White'} breaks` : `vs ${this.sim.botName} · you play white`, t0: performance.now() };
  }

  renderControls() {
    const b = this.board;
    let msg;
    if (this.sim.over) msg = 'Game over';
    else if (this.busy) msg = this.sim.party || this.turnSide === 0 ? '&nbsp;' : `${this.sim.botName} is aiming…`;
    else if (b.queen.pending === this.side && (this.sim.party || this.side === 0)) msg = '👑 Cover the queen: pocket one of your coins now!';
    else if (this.sim.party) msg = `<b>${this.side === 0 ? '⚪ White' : '⚫ Black'}</b> to shoot · slide, then pull back`;
    else msg = '👆 Slide to place · <b>pull back</b> to shoot';
    const html = `<div class="small center cr-ctl">${msg}</div>`;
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
    if (!this.busy) {
      if (!this.flyers.length) this.syncShown();
      const ts = this.board.turn;
      if (ts !== this.turnSide) {
        if (this.turnSide !== undefined && !this.board.over && !this.sim.over) {
          const mine = this.sim.party || ts === 0;
          if (mine) this.fx.text(this.W / 2, this.cards[this.sim.party && ts === 1 ? 1 : 0].y + (this.sim.party && ts === 1 ? this.cards[1].h + 20 : -18), this.sim.party ? `${ts ? '⚫ Black' : '⚪ White'}'s turn` : 'Your turn!', '#fff', 24);
        }
        this.turnSide = ts;
      }
    }
    if (this.sim.over && !this.busy && !this.sim.party) this.finish();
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
    this.drawSinking(now);
    const a = this.anim;
    if (a && a.frame >= 0) {
      for (const [id, x, y] of a.ev.frames[a.frame]) {
        if (x < 0) continue;
        if (id === 99) this.drawStriker(x, y, now); else this.drawCoin(this.board.coins[id].kind, x, y);
      }
    } else if (this.busy) {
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
    this.drawSlider(now);
    this.drawCard(1, now);
    this.drawCard(0, now);
    this.drawFlyers(now);
    this.fx.draw(ctx);
    this.drawCards(now);
  }

  drawStriker(x, y, now, active) {
    const { ctx } = this;
    const X = this.px(x), Y = this.py(y), R = STRIKER_R * this.s;
    if (active && !this.drag && !this.reduced) {
      const k = (now % 1400) / 1400;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - k)})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(X, Y, R + 4 + k * R * 0.9, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    this.piece('s', X, Y, R);
  }

  drawSinking(now) {
    this.sinking = this.sinking.filter((s) => now - s.t0 < 260);
    for (const s of this.sinking) {
      const k = (now - s.t0) / 260;
      const R = (s.kind === 's' ? STRIKER_R : COIN_R) * this.s;
      this.piece(s.kind, s.X, s.Y, Math.max(2, R * (1 - 0.55 * k)), 1 - k);
    }
  }

  /** Where a pocketed coin lands on a player's card. */
  slot(side) {
    const c = this.cards[side];
    return { x: c.x + c.h * 0.95 + 4, y: c.y + c.h * 0.7 };
  }
  drawFlyers(now) {
    const keep = [];
    for (const f of this.flyers) {
      const k = (now - f.t0) / 620;
      if (k < 0) { keep.push(f); continue; }
      if (k >= 1) {
        if (f.kind === 'w' || f.kind === 'b') this.shown[f.kind] = Math.min(9, this.shown[f.kind] + 1);
        this.pulse[f.to] = now;
        sfx.tap();
        continue;
      }
      keep.push(f);
      const to = this.slot(f.to);
      const e = ease.inOutCubic(k);
      const x = f.X + (to.x - f.X) * e;
      const y = f.Y + (to.y - f.Y) * e - Math.sin(Math.PI * e) * 70;
      this.piece(f.kind, x, y, COIN_R * this.s * (1 + 0.35 * Math.sin(Math.PI * e)));
    }
    this.flyers = keep;
  }

  drawCard(side, now) {
    const { ctx } = this;
    const c = this.cards[side];
    if (!c) return;
    const party = this.sim.party;
    const active = !this.board.over && !this.sim.over && (this.busy ? this.turnSide === side : this.board.turn === side);
    const bump = this.pulse[side] ? clamp(1 - (now - this.pulse[side]) / 300, 0, 1) : 0;
    ctx.save();
    // panel
    roundRect(ctx, c.x, c.y, c.w, c.h, c.h * 0.32);
    const g = ctx.createLinearGradient(0, c.y, 0, c.y + c.h);
    g.addColorStop(0, active ? 'rgba(70,40,14,0.96)' : 'rgba(34,20,9,0.86)'); g.addColorStop(1, active ? 'rgba(40,22,8,0.96)' : 'rgba(20,11,5,0.86)');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = active ? 2.5 : 1.2;
    ctx.strokeStyle = active ? `rgba(255,205,90,${0.75 + 0.25 * Math.sin(now / 260)})` : 'rgba(255,220,160,0.18)';
    ctx.stroke();
    // avatar with a turn ring
    const ar = c.h * 0.36, ax = c.x + c.h * 0.5, ay = c.y + c.h / 2;
    ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2);
    const ag = ctx.createRadialGradient(ax - ar * 0.3, ay - ar * 0.4, 1, ax, ay, ar);
    if (side === 0) { ag.addColorStop(0, '#fff8e8'); ag.addColorStop(1, '#d8bf8f'); } else { ag.addColorStop(0, '#6b4a3a'); ag.addColorStop(1, '#1c0f08'); }
    ctx.fillStyle = ag; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.stroke();
    if (active && !this.reduced) {
      const k = (now % 1600) / 1600;
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(ax, ay, ar + 4, -Math.PI / 2 + k * Math.PI * 2, -Math.PI / 2 + k * Math.PI * 2 + Math.PI * 1.3); ctx.stroke();
    }
    ctx.font = `${Math.round(ar * 1.15)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const icon = party ? (side === 0 ? '🐚' : '🐙') : side === 0 ? '🐚' : (BOT_ICON[this.sim.botName] || '🐟');
    ctx.fillText(icon, ax, ay + 1);
    // name
    const tx = c.x + c.h * 0.95 - 4 + 4;
    const right = c.x + c.w - 10;
    const scoreTxt = party ? `🏆 ${this.sim.tally[side]}` : side === 0 ? `⭐ ${this.sim.score.toLocaleString('en-US')}` : `Board ${this.sim.boardNo}/${LADDER}`;
    ctx.font = `800 ${Math.round(c.h * 0.26)}px ${FONT}`;
    const scoreW = Math.min(c.w * 0.32, ctx.measureText(scoreTxt).width + 20);
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
    const nm = party ? (side === 0 ? 'White' : 'Black') : side === 0 ? 'You' : this.sim.botName;
    const crown = this.shown.queen === side ? ' 👑' : '';
    fitText(ctx, nm + crown, tx, c.y + c.h * 0.31, right - scoreW - tx - 8, Math.round(c.h * 0.28), `800 {s}px ${FONT}`, { min: 11 });
    // pocketed coins: nine little slots
    const kind = COLOR[side];
    const got = this.shown[kind];
    const room = right - scoreW - tx - 8;
    const r = Math.min(c.h * 0.13, room / 20.5);
    for (let i = 0; i < 9; i++) {
      const x = tx + r + i * r * 2.3, y = c.y + c.h * 0.72;
      if (i < got) this.piece(kind, x, y, r * (i === got - 1 ? 1 + bump * 0.6 : 1));
      else { ctx.beginPath(); ctx.arc(x, y, r * 0.85, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1; ctx.stroke(); }
    }
    // score chip
    const sx = right - scoreW, sy = c.y + c.h * 0.24, sh = c.h * 0.52;
    roundRect(ctx, sx, sy, scoreW, sh, sh / 2);
    ctx.fillStyle = side === 0 && !party ? 'rgba(255,200,60,0.18)' : 'rgba(255,255,255,0.08)'; ctx.fill();
    ctx.fillStyle = side === 0 && !party ? '#ffe082' : 'rgba(255,240,220,0.85)'; ctx.textAlign = 'center';
    fitText(ctx, scoreTxt, sx + scoreW / 2, sy + sh / 2 + 1, scoreW - 12, Math.round(c.h * 0.26), `800 {s}px ${FONT}`, { min: 10 });
    ctx.restore();
  }

  drawSlider(now) {
    const { ctx } = this;
    const s = this.slider;
    const can = this.canPlay();
    ctx.save();
    ctx.globalAlpha = can ? 1 : 0.55;
    const ty = s.y + s.h / 2, th = s.h * 0.42;
    roundRect(ctx, s.x, ty - th / 2, s.w, th, th / 2);
    const g = ctx.createLinearGradient(0, ty - th / 2, 0, ty + th / 2);
    g.addColorStop(0, 'rgba(10,5,2,0.75)'); g.addColorStop(1, 'rgba(50,28,12,0.75)');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,215,150,0.3)'; ctx.stroke();
    // tick marks
    ctx.strokeStyle = 'rgba(255,230,190,0.22)'; ctx.lineWidth = 1;
    for (let i = 1; i < 12; i++) { const x = s.x + (s.w * i) / 12; ctx.beginPath(); ctx.moveTo(x, ty - th * 0.22); ctx.lineTo(x, ty + th * 0.22); ctx.stroke(); }
    // chevrons
    ctx.fillStyle = 'rgba(255,230,190,0.55)';
    ctx.font = `800 ${Math.round(th * 0.7)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('‹', s.x + th * 0.55, ty); ctx.fillText('›', s.x + s.w - th * 0.55, ty);
    // the thumb is the striker itself
    const tx = this.sliderX(this.placeX);
    const R = this.thumbR;
    if (can && this.drag?.mode !== 'aim') {
      const k = this.drag ? 1 : 0.5 + 0.5 * Math.sin(now / 300);
      ctx.beginPath(); ctx.arc(tx, ty, R + 4 + k * 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,213,79,0.25)'; ctx.fill();
    }
    this.piece('s', tx, ty, R);
    ctx.restore();
  }

  /** Arrow showing where the striker goes, the ghost striker at first contact and the hit coin's path. */
  drawGuide(now) {
    const ctx = this.ctx;
    let aim = this.drag?.aim;
    const bot = !!this.botAim;
    if (bot) {
      const l = Math.hypot(this.botAim.dx, this.botAim.dy) || 1;
      aim = { dx: this.botAim.dx / l, dy: this.botAim.dy / l, power: this.botAim.power };
    }
    if (!aim || aim.power < 0.02) return;
    const sx = this.placeX, sy = BASE[bot ? 1 : this.side];
    let best = null;
    // the bot aims at the coins as they look now, not where its shot will leave them
    const coins = bot && this.lastFrame
      ? this.lastFrame.filter(([id, x]) => x >= 0 && id !== 99).map(([id, x, y]) => ({ x, y, on: true, kind: this.board.coins[id]?.kind }))
      : this.board.coins;
    for (const c of coins) {
      if (!c.on) continue;
      const fx = c.x - sx, fy = c.y - sy;
      const t = fx * aim.dx + fy * aim.dy;
      if (t <= 0) continue;
      const d2 = fx * fx + fy * fy - t * t, rr = (COIN_R + STRIKER_R) ** 2;
      if (d2 > rr) continue;
      const hit = t - Math.sqrt(rr - d2);
      if (!best || hit < best.hit) best = { hit, c };
    }
    let len;
    if (best) len = best.hit;
    else {
      const tx = aim.dx > 0 ? (SIZE - STRIKER_R - sx) / aim.dx : aim.dx < 0 ? (STRIKER_R - sx) / aim.dx : Infinity;
      const ty = aim.dy > 0 ? (SIZE - STRIKER_R - sy) / aim.dy : aim.dy < 0 ? (STRIKER_R - sy) / aim.dy : Infinity;
      len = Math.min(tx, ty);
    }
    const ex = sx + aim.dx * len, ey = sy + aim.dy * len;
    // no coin in the way: show one cushion bounce (and what it would hit)
    let bounce = null;
    if (!best && len < 4000) {
      const hitX = Math.abs(ex - STRIKER_R) < 1 || Math.abs(ex - (SIZE - STRIKER_R)) < 1;
      const bdx = hitX ? -aim.dx : aim.dx, bdy = hitX ? aim.dy : -aim.dy;
      let bl = 260 + 200 * aim.power, bc = null;
      for (const c of coins) {
        if (!c.on) continue;
        const fx = c.x - ex, fy = c.y - ey, t = fx * bdx + fy * bdy;
        if (t <= 0) continue;
        const d2 = fx * fx + fy * fy - t * t, rr = (COIN_R + STRIKER_R) ** 2;
        if (d2 > rr) continue;
        const h = t - Math.sqrt(rr - d2);
        if (h < bl) { bl = h; bc = c; }
      }
      bounce = { dx: bdx, dy: bdy, len: bl, c: bc };
    }
    // does the hit coin head for a pocket?
    let potted = false;
    if (best) {
      const nx = best.c.x - ex, ny = best.c.y - ey, nl = Math.hypot(nx, ny) || 1;
      for (const [qx, qy] of POCKETS) {
        const fx = qx - best.c.x, fy = qy - best.c.y, t = fx * nx / nl + fy * ny / nl;
        if (t > 0 && Math.abs(fx * ny / nl - fy * nx / nl) < POCKET_R * 0.7) potted = true;
      }
    }
    const hue = 120 - aim.power * 120;
    const col = `hsl(${hue}, 95%, 55%)`;
    ctx.save();
    ctx.globalAlpha = bot ? 0.6 : 1;
    // the pull-back band from striker to finger
    if (this.drag?.finger) {
      const f = this.drag.finger, st = this.drag.start;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.moveTo(st.x, st.y); ctx.lineTo(f.x, f.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(st.x, st.y, 6, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fill();
      ctx.beginPath(); ctx.arc(f.x, f.y, 14, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    // path to first contact
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.lineDashOffset = -now / 40;
    ctx.beginPath(); ctx.moveTo(this.px(sx + aim.dx * STRIKER_R), this.py(sy + aim.dy * STRIKER_R)); ctx.lineTo(this.px(ex), this.py(ey)); ctx.stroke();
    ctx.setLineDash([]);
    // ghost striker
    ctx.beginPath(); ctx.arc(this.px(ex), this.py(ey), STRIKER_R * this.s, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.stroke();
    // where the hit coin goes
    if (best) {
      const nx = best.c.x - ex, ny = best.c.y - ey, nl = Math.hypot(nx, ny) || 1;
      const L = 90 + 230 * aim.power;
      this.arrow(best.c.x + (nx / nl) * COIN_R, best.c.y + (ny / nl) * COIN_R, nx / nl, ny / nl, L, potted ? '#69f0ae' : '#ffd54f', potted ? 5 : 4);
    }
    if (bounce) {
      const bx2 = ex + bounce.dx * bounce.len, by2 = ey + bounce.dy * bounce.len;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2; ctx.setLineDash([4, 7]); ctx.lineDashOffset = -now / 40;
      ctx.beginPath(); ctx.moveTo(this.px(ex), this.py(ey)); ctx.lineTo(this.px(bx2), this.py(by2)); ctx.stroke(); ctx.setLineDash([]);
      if (bounce.c) { ctx.beginPath(); ctx.arc(this.px(bx2), this.py(by2), STRIKER_R * this.s, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    // the big power arrow in front of the striker
    const AL = Math.min(len - 4, 60 + 220 * aim.power);
    if (AL > 20) this.arrow(sx + aim.dx * (STRIKER_R + 4), sy + aim.dy * (STRIKER_R + 4), aim.dx, aim.dy, AL - STRIKER_R, col, 7);
    // power ring
    if (this.drag?.aim) {
      const X = this.px(sx), Y = this.py(sy), R = STRIKER_R * this.s + 9;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(X, Y, R, -Math.PI / 2, -Math.PI / 2 + aim.power * Math.PI * 2); ctx.stroke();
      // power % chip on the far side from the aim
      const lx = clamp(X - aim.dx * (R + 22), this.bx + this.outer * 0.16, this.bx + this.outer * 0.84);
      const ly = clamp(Y - aim.dy * (R + 22), this.by + this.outer * 0.12, this.by + this.outer + 40);
      roundRect(ctx, lx - 24, ly - 12, 48, 24, 12);
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `800 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(aim.power * 100)}%`, lx, ly + 1);
    }
    ctx.restore();
  }
  /** A tapered arrow in board units. */
  arrow(x, y, dx, dy, L, col, w) {
    const ctx = this.ctx;
    const X1 = this.px(x), Y1 = this.py(y), X2 = this.px(x + dx * L), Y2 = this.py(y + dy * L);
    const nx = -dy, ny = dx, head = w * 2.4;
    const bx = X2 - dx * head * 1.3, by = Y2 - dy * head * 1.3;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(X1 + nx * w * 0.25, Y1 + ny * w * 0.25);
    ctx.lineTo(bx + nx * w * 0.5, by + ny * w * 0.5);
    ctx.lineTo(bx + nx * head, by + ny * head);
    ctx.lineTo(X2, Y2);
    ctx.lineTo(bx - nx * head, by - ny * head);
    ctx.lineTo(bx - nx * w * 0.5, by - ny * w * 0.5);
    ctx.lineTo(X1 - nx * w * 0.25, Y1 - ny * w * 0.25);
    ctx.closePath(); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
  }

  drawCards(now) {
    const { ctx, W } = this;
    for (const key of ['bannerCard', 'endCard']) {
      const b = this[key];
      if (!b) continue;
      const life = key === 'endCard' ? 1900 : 1600;
      const t = (now - b.t0) / life;
      if (t >= 1) { this[key] = null; continue; }
      const inT = clamp(t / 0.18, 0, 1), outT = key === 'endCard' ? 0 : clamp((t - 0.78) / 0.22, 0, 1);
      const y = this.by + this.outer / 2;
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
      fitText(ctx, b.text, x, y - 12, w - 28, 22, `900 {s}px ${FONT}`);
      fitText(ctx, b.sub, x, y + 16, w - 28, 13, `700 {s}px ${FONT}`);
      ctx.restore();
    }
  }
}

export function hud(sim) {
  const b = sim.board;
  if (sim.party) return [{ label: 'Board', value: String(sim.round), big: true }, { label: 'Wins', value: `⚪ ${sim.tally[0]} – ${sim.tally[1]} ⚫` }];
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Board', value: `🎯 ${sim.boardNo}/${LADDER}` },
    { label: 'Coins', value: `⚪ ${b.pocketed.w}/9` },
  ];
}

export const HOW = `<div class="tip">🎯 You play the <b>white</b> coins from the bottom. Slide the striker along your line, then <b>pull back</b> from it (or anywhere on the board) and let go – the further you pull, the harder the shot. The striker always goes forward.</div>
<div class="tip">➡️ The arrow shows your shot, the ghost circle is where the striker first touches a coin, and the coin's arrow turns <b>green</b> when it's heading for a pocket. No coin in the way? The dotted line shows the bounce.</div>
<div class="tip">⚪ Pocket one of your coins and you shoot again. Pocket the striker and it's a <b>foul</b>: a coin of yours goes back to the centre.</div>
<div class="tip">👑 The red queen needs <b>covering</b>: pocket one of your coins on the same shot or the next one, or she goes back. She must be pocketed before your last coin – and sinking their last coin is a foul.</div>
<div class="tip">🏆 Clear all 9 of your coins first to win the board. ${LADDER} boards, each bot sharper than the last – clear them all for a +500 bonus. Fewer shots = more points.</div>`;
