// Reef Pool table, mobile 8-ball style: a lit table in a dark room, 3D balls
// that roll (numbers and stripes turn as they travel), a real tapered cue
// that lines up behind the cue ball, pulls back and strikes, a ghost-ball
// guide, and touch controls on the table itself:
//   – drag anywhere on the cloth to aim, the ribbed wheel on the right to fine-tune,
//   – pull the power cue on the left down and let go to shoot,
//   – the cue-ball button opens a big spin picker.
// Bots visibly line up, pull back and strike before their shot plays.
// The engine has already computed every shot (frames + events); this replays them.
import { TW, TH, R, POCKETS, HEAD_Y, FOOT, MAX_RACKS, LIVES, groupOf, isStripe } from './eightball.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';
import { myCue, cueAids, cueShop } from './pool-cues.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const BALL_COL = ['#f6f3ea', '#f7c900', '#1f5fe0', '#e8262b', '#6b2fc9', '#ff7a12', '#139a4d', '#8c1c2c', '#111116'];
const colOf = (id) => BALL_COL[id > 8 ? id - 8 : id];
const BOT_AIM_MS = 650, BOT_PULL_MS = 420, STRIKE_MS = 110;
const IVORY = '#f7f3e8';
const FOLLOW_MS = 380;
const BOT_CUE = { tip: '#4a5568', fer: '#f7fafc', s0: '#e2d3b5', s1: '#9c7f55', joint: '#a0aec0', b0: '#2d3748', b1: '#0b0f17', inlay: '#cbd5e0', wrap: '#1a202c' }; // the cue follows through and fades after the strike
/** Each rung of the ladder is played in a different hall: cloth (light → dark), rail wood, trim. */
const VENUES = [
  { cloth: ['#2cae7a', '#178a5c', '#0d6343'], cush: '#0e6a45', wood: ['#45230e', '#7e4623', '#5c3215'], trim: '#d9b26a' },
  { cloth: ['#3d9be9', '#1f74c4', '#114b88'], cush: '#155a9e', wood: ['#2b1a12', '#5a3a26', '#3e2718'], trim: '#e3c07a' },
  { cloth: ['#33b5ae', '#188a85', '#0b5d59'], cush: '#0d6a65', wood: ['#3a2a1a', '#6d5236', '#4d3a25'], trim: '#c9d6df' },
  { cloth: ['#d2523f', '#a8352a', '#74201a'], cush: '#8a2a20', wood: ['#1b1b1f', '#3a3a42', '#26262c'], trim: '#e0e0e8' },
  { cloth: ['#8a6ce0', '#6847c2', '#432a8c'], cush: '#4f3398', wood: ['#2a1630', '#563064', '#3b2045'], trim: '#f0c75e' },
  { cloth: ['#3d4b6e', '#283452', '#161e33'], cush: '#202b47', wood: ['#0d0d12', '#2b2b36', '#1a1a22'], trim: '#5ee0ff' },
  { cloth: ['#d9a43c', '#b07f22', '#7a5512'], cush: '#8f6518', wood: ['#2a0f0f', '#5e2121', '#401616'], trim: '#ffe28a' },
  { cloth: ['#1f9e6a', '#0f6e48', '#06402a'], cush: '#0a5a3a', wood: ['#05080a', '#1d2a2a', '#0f1717'], trim: '#7cffc4' },
];

// ------------------------------------------------------------ 3D helpers (looks only)
function rot3(v, k, a) { // Rodrigues: rotate v around unit axis k by a
  const c = Math.cos(a), s = Math.sin(a), d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return [
    v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d * (1 - c),
    v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d * (1 - c),
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d * (1 - c),
  ];
}
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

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
    this.botAnim = null;            // a bot lining up its cue before its shot plays
    this.strike = null;             // my cue's forward stroke
    this.drops = [];                // balls falling into pockets
    this.banner = null;
    this.aim = [0, -1];             // unit aim vector
    this.power = 0;                 // 0..1 while pulling the power cue
    this.spin = [0, 0];             // x: side, y: top(+)/back(-), −1..1
    this.spinOpen = false;
    this.pointer = null;
    this.mode = null;
    this.hint = '';
    this.wheelRoll = 0;
    this.venue = VENUES[Math.min(sim.level, VENUES.length - 1)];
    this.setCue(myCue());
    this.disp = { balls: sim.rack.table.balls.map((b) => (b.on ? [b.x, b.y] : null)) };
    this.initOrient();
    sim.record = true;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.pointerDown(e);
    this.onMove = (e) => this.pointerMove(e);
    this.onUp = (e) => this.pointerUp(e);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.onWheel = (e) => { if (this.myAim) { e.preventDefault(); this.nudge(Math.sign(e.deltaY) * (e.shiftKey ? 5 : 1)); } };
    this.onKey = (e) => {
      if (document.querySelector('.modal.open') || !this.myAim) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); this.nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 8 : 1)); }
    };
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
    canvas.style.touchAction = 'none';
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.banner = sim.versus
      ? { text: `🌐 vs ${sim.bot.name}`, sub: `First to ${sim.raceTo} rack${sim.raceTo === 1 ? '' : 's'} wins`, t0: performance.now(), dur: 2000 }
      : { text: `Rack 1 vs ${sim.bot.icon} ${sim.bot.name}`, sub: 'Win a rack to meet a sharper bot', t0: performance.now(), dur: 2000 };
    this.pullEvents();
    this.renderControls();
  }

  setCue(cue) { this.cue = cue; this.aids = cueAids(cue); }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.sim.record = false;
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
  }

  // ------------------------------------------------------------ layout
  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const ins = playInsets(this.canvas, 26);
    const r = this.canvas.getBoundingClientRect();
    const pb = this.canvas.closest('.screen')?.querySelector('#ar-pause')?.getBoundingClientRect();
    this.hy = pb && pb.height ? pb.top - r.top : 8;      // the player panels share the pause button's row
    this.hh = 62;
    const top = this.hy + this.hh + 8, bottom = H - ins.bottom - 4;
    this.rail = clamp(W * 0.045, 13, 22);
    const availW = W - 8 - this.rail * 2, availH = bottom - top - this.rail * 2;
    this.k = Math.min(availW / TW, availH / TH);
    this.ox = W / 2 - (TW * this.k) / 2;
    this.oy = top + this.rail + (availH - TH * this.k) / 2;
    const th = TH * this.k;
    // side controls overlay the table's edges
    // kept clear of the middle pockets (at half height) and the corners
    this.powerBox = { x: 4, y: this.oy + th * 0.57, w: 34, h: th * 0.36 };
    this.wheelBox = { x: W - 38, y: this.oy + th * 0.08, w: 34, h: th * 0.34 };
    this.spinBtn = { x: W - 22, y: this.oy + th * 0.62, r: 18 };
    this.prerender();
  }
  tx(x) { return this.ox + x * this.k; }
  ty(y) { return this.oy + y * this.k; }
  local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  toWorld(p) { return { x: (p.x - this.ox) / this.k, y: (p.y - this.oy) / this.k }; }

  /** The room and the table never change: draw them once per size. */
  prerender() {
    const { W, H, dpr, k, rail } = this;
    const c = this.bg || (this.bg = document.createElement('canvas'));
    c.width = Math.max(1, Math.round(W * dpr)); c.height = Math.max(1, Math.round(H * dpr));
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the room: dark, with a pool of light over the table
    ctx.fillStyle = '#0a0e16'; ctx.fillRect(0, 0, W, H);
    const x0 = this.tx(0), y0 = this.ty(0), cw = TW * k, ch = TH * k;
    const cx = W / 2, cy = y0 + ch / 2;
    const spot = ctx.createRadialGradient(cx, cy, 40, cx, cy, Math.max(W, H) * 0.7);
    spot.addColorStop(0, 'rgba(80,100,135,0.55)'); spot.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = spot; ctx.fillRect(0, 0, W, H);
    const outer = () => roundRect(ctx, x0 - rail, y0 - rail, cw + rail * 2, ch + rail * 2, rail * 1.1);
    // shadow under the table
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 12;
    ctx.fillStyle = this.venue.wood[0]; outer(); ctx.fill(); ctx.restore();
    // wooden rail
    const wood = ctx.createLinearGradient(x0 - rail, 0, x0 + cw + rail, 0);
    const V = this.venue, [w0, w1, w2] = V.wood;
    wood.addColorStop(0, w0); wood.addColorStop(0.06, w1); wood.addColorStop(0.5, w2); wood.addColorStop(0.94, w1); wood.addColorStop(1, w0);
    ctx.fillStyle = wood; outer(); ctx.fill();
    ctx.save(); outer(); ctx.clip();
    ctx.globalAlpha = 0.13; ctx.strokeStyle = '#1d0c03'; ctx.lineWidth = 1;
    for (let i = 0; i < 46; i++) { const yy = y0 - rail + (i / 46) * (ch + rail * 2); ctx.beginPath(); ctx.moveTo(x0 - rail, yy); ctx.bezierCurveTo(x0 + cw * 0.3, yy + 6, x0 + cw * 0.6, yy - 6, x0 + cw + rail, yy + 3); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,220,170,0.28)'; ctx.lineWidth = 1.2; roundRect(ctx, x0 - rail + 1, y0 - rail + 1, cw + rail * 2 - 2, ch + rail * 2 - 2, rail); ctx.stroke();
    // inner bevel where the rail meets the cushion
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 3; ctx.strokeRect(x0 - 1.5, y0 - 1.5, cw + 3, ch + 3);
    // cloth, lit from above
    const cloth = ctx.createRadialGradient(cx, cy, 10, cx, cy, ch * 0.62);
    cloth.addColorStop(0, V.cloth[0]); cloth.addColorStop(0.6, V.cloth[1]); cloth.addColorStop(1, V.cloth[2]);
    ctx.fillStyle = cloth; ctx.fillRect(x0, y0, cw, ch);
    // the hall's crest, printed faintly in the middle of the cloth
    ctx.save(); ctx.globalAlpha = 0.09; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(cw * 0.1)}px ${FONT}`; ctx.fillText('REEF POOL', cx, cy);
    ctx.font = `${Math.round(cw * 0.16)}px ${FONT}`; ctx.fillText('🐚', cx, cy - cw * 0.16);
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, cw, ch); ctx.clip(); ctx.globalAlpha = 0.06;
    for (let i = 0; i < 1400; i++) { ctx.fillStyle = i % 2 ? '#000' : '#fff'; ctx.fillRect(x0 + (((i * 97) % 1009) / 1009) * cw, y0 + (((i * 389) % 2003) / 2003) * ch, 1, 1); }
    ctx.restore();
    // cushions: rubber strips along each edge, cut back at the pockets
    const cu = Math.max(4, 15 * k);
    const strip = (ax, ay, bx, by, nx, ny) => {
      const l = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / l, dy = (by - ay) / l;
      const p1 = [ax + nx * cu + dx * cu, ay + ny * cu + dy * cu], p2 = [bx + nx * cu - dx * cu, by + ny * cu - dy * cu];
      ctx.fillStyle = V.cush;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p1[0], p1[1]); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(170,255,210,0.28)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
    };
    const gap = 48 * k, sideGap = 42 * k;
    strip(x0 + gap, y0, x0 + cw - gap, y0, 0, 1);
    strip(x0 + cw - gap, y0 + ch, x0 + gap, y0 + ch, 0, -1);
    strip(x0, y0 + gap, x0, y0 + ch / 2 - sideGap, 1, 0);
    strip(x0, y0 + ch / 2 + sideGap, x0, y0 + ch - gap, 1, 0);
    strip(x0 + cw, y0 + gap, x0 + cw, y0 + ch / 2 - sideGap, -1, 0);
    strip(x0 + cw, y0 + ch / 2 + sideGap, x0 + cw, y0 + ch - gap, -1, 0);
    // sights on the rail
    const dia = (x, y) => {
      ctx.save(); ctx.translate(x, y);
      const g = ctx.createRadialGradient(-0.8, -0.8, 0.2, 0, 0, 3); g.addColorStop(0, '#fff'); g.addColorStop(0.5, V.trim); g.addColorStop(1, 'rgba(0,0,0,0.6)');
      ctx.fillStyle = g; ctx.rotate(Math.PI / 4); ctx.fillRect(-2.4, -2.4, 4.8, 4.8); ctx.restore();
    };
    for (let i = 1; i < 8; i++) { if (i === 4) continue; const y = y0 + (ch * i) / 8; dia(x0 - rail / 2, y); dia(x0 + cw + rail / 2, y); }
    for (let i = 1; i < 4; i++) { const x = x0 + (cw * i) / 4; dia(x, y0 - rail / 2); dia(x, y0 + ch + rail / 2); }
    // head string + foot spot
    ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 1; ctx.setLineDash([5, 6]);
    ctx.beginPath(); ctx.moveTo(x0, this.ty(HEAD_Y)); ctx.lineTo(x0 + cw, this.ty(HEAD_Y)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(this.tx(FOOT.x), this.ty(FOOT.y), 2, 0, Math.PI * 2); ctx.fill();
    // pockets: leather mouth + deep hole
    for (const p of POCKETS) {
      const px = this.tx(p.x), py = this.ty(p.y), pr = p.r * k * 0.9;
      // metal pocket plate over the rail (a rounded cap at the corners, a half-moon at the sides)
      ctx.save();
      // only on the rail: the outer edge minus the cloth
      ctx.beginPath(); roundRect(ctx, x0 - rail, y0 - rail, cw + rail * 2, ch + rail * 2, rail * 1.1); ctx.rect(x0 + cw, y0, -cw, ch); ctx.clip('evenodd');
      const mr = pr + rail * 0.55 + 2;
      const mg = ctx.createLinearGradient(px - mr, py - mr, px + mr, py + mr);
      mg.addColorStop(0, '#fdfdfd'); mg.addColorStop(0.3, V.trim); mg.addColorStop(0.65, '#5b5547'); mg.addColorStop(1, '#1c1a16');
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(px, py, mr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#1a1009'; ctx.beginPath(); ctx.arc(px, py, pr + 4, 0, Math.PI * 2); ctx.fill();
      const pg = ctx.createRadialGradient(px, py - pr * 0.3, 1, px, py, pr);
      pg.addColorStop(0, '#000'); pg.addColorStop(0.8, '#050506'); pg.addColorStop(1, '#2a2a2e');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(210,180,130,0.4)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(px, py, pr + 3, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // ------------------------------------------------------------ ball orientation (looks only)
  initOrient() {
    this.orient = Array.from({ length: 16 }, (_, id) => {
      const t = id * 1.7;
      return { a: [Math.cos(t), Math.sin(t), 0], n: norm3([Math.sin(t * 2.3) * 0.3, Math.cos(t * 1.3) * 0.3, 1]) };
    });
    this.prevPos = this.disp.balls.map((b) => (b ? [b[0], b[1]] : null));
  }
  rollAll() {
    const d = this.disp.balls;
    for (let id = 0; id < 16; id++) {
      const b = d[id], p = this.prevPos[id];
      if (b && p) {
        const dx = b[0] - p[0], dy = b[1] - p[1], dist = Math.hypot(dx, dy);
        if (dist > 0.01 && dist < 400) {
          const axis = [-dy / dist, dx / dist, 0], ang = dist / R, o = this.orient[id];
          o.a = norm3(rot3(o.a, axis, ang)); o.n = norm3(rot3(o.n, axis, ang));
        }
      }
      this.prevPos[id] = b ? [b[0], b[1]] : null;
    }
  }

  // ------------------------------------------------------------ state helpers
  get rack() { return this.sim.rack; }
  get idle() { return !this.playing && !this.botAnim && !this.strike && !this.queue.length && this.wait <= 0; }
  get myAim() { return this.idle && this.sim.myTurn && !this.sim.over && this.rack.winner < 0 && !this.rack.inHand && !this.sim.pendingNext; }
  get myPlace() { return this.idle && this.sim.myTurn && !this.sim.over && this.rack.winner < 0 && this.rack.inHand && !this.sim.pendingNext; }
  cueBall() { return this.disp.balls[0] ? { x: this.disp.balls[0][0], y: this.disp.balls[0][1] } : null; }

  pullEvents() {
    const evs = this.sim.events.filter((e) => e.n >= this.nextN);
    if (!evs.length) return;
    this.nextN = evs[evs.length - 1].n + 1;
    this.queue.push(...evs);
  }

  // ------------------------------------------------------------ input
  inBox(p, b, pad = 6) { return p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad; }

  pointerDown(e) {
    if (this.sim.over || document.querySelector('.modal.open')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.mode && this.pid !== undefined && this.pid !== e.pointerId) return; // one finger at a time
    const p = this.local(e);
    this.pid = e.pointerId;
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    if (this.spinOpen) { this.mode = 'spin'; this.setSpin(p, true); return; }
    if (this.myAim) {
      if (this.inBox(p, this.powerBox, 2)) { this.mode = 'power'; this.setPower(p); return; }
      if (Math.hypot(p.x - this.spinBtn.x, p.y - this.spinBtn.y) < this.spinBtn.r + 4) { this.spinOpen = true; sfx.tap(); this.mode = null; return; }
      if (this.inBox(p, this.wheelBox, 2)) { this.mode = 'fine'; this.fineY = p.y; return; }
      const c = this.cueBall();
      const near = c ? Math.hypot(p.x - this.tx(c.x), p.y - this.ty(c.y)) : 999;
      // ball in hand: you can still pick the cue ball up again until you shoot
      if (this.rack.moveable && near < R * this.k + 14) { this.mode = 'place'; this.pointer = this.toWorld(p); return; }
      // aiming: a tap points the cue at that spot; a drag turns it smoothly with your finger
      this.mode = 'aim'; this.aimStart = p; this.aimMoved = false; this.aimLast = p; return;
    }
    if (this.myPlace) { this.mode = 'place'; this.pointer = this.toWorld(p); }
  }
  pointerMove(e) {
    if (!this.mode || e.pointerId !== this.pid) return;
    const p = this.local(e);
    if (this.mode === 'aim' && this.myAim) {
      if (!this.aimMoved && Math.hypot(p.x - this.aimStart.x, p.y - this.aimStart.y) < 6) return;
      this.aimMoved = true;
      const c = this.cueBall();
      const last = this.aimLast;
      this.aimLast = p;
      if (!c) return;
      // turn by the finger's sideways movement around the cue ball: the same rate everywhere
      // (≈0.12° per pixel), so dragging close to the ball is no twitchier than far away
      const bx = this.tx(c.x), by = this.ty(c.y);
      let rx = last.x - bx, ry = last.y - by;
      const rl = Math.hypot(rx, ry);
      if (rl < 25) return; // right over the cue ball the direction means nothing
      rx /= rl; ry /= rl;
      const side = rx * (p.y - last.y) - ry * (p.x - last.x);
      this.turn(clamp(side * 0.0021, -0.12, 0.12));
    }
    else if (this.mode === 'fine' && this.myAim) { this.turn((p.y - this.fineY) * 0.0003); this.wheelRoll += p.y - this.fineY; if (Math.floor(this.wheelRoll / 9) !== Math.floor((this.wheelRoll - (p.y - this.fineY)) / 9)) haptic(3); this.fineY = p.y; }
    else if (this.mode === 'power' && this.myAim) this.setPower(p);
    else if (this.mode === 'place') this.pointer = this.toWorld(p);
    else if (this.mode === 'spin') this.setSpin(p, false);
  }
  /** The power bar follows your finger: top = nothing (cancel), bottom = this cue's hardest hit. */
  setPower(p) {
    const pb = this.powerBox;
    const raw = clamp((p.y - pb.y) / pb.h, 0, 1);
    const pw = raw < 0.08 ? 0 : (raw - 0.08) / 0.92;
    if (Math.floor(pw * 10) !== Math.floor(this.power * 10)) haptic(4);
    this.power = pw;
  }
  pointerUp(e) {
    if (!this.mode || (e.pointerId !== undefined && e.pointerId !== this.pid)) return;
    const m = this.mode;
    this.mode = null;
    this.pid = undefined;
    if (m === 'aim' && !this.aimMoved && this.myAim) {
      // a tap points at that spot – but not right next to the cue ball, where it would be a guess
      const p = this.local(e), c = this.cueBall();
      if (c && Math.hypot(p.x - this.tx(c.x), p.y - this.ty(c.y)) > 45) { this.aimAt(this.toWorld(p)); sfx.tap(); }
      return;
    }
    if (m === 'power') {
      if (this.power >= 0.02 && this.myAim) this.fire(this.power);
      else this.power = 0;
    } else if (m === 'place' && (this.myPlace || (this.myAim && this.rack.moveable))) {
      const p = this.toWorld(this.local(e));
      if (this.sim.place(p.x, p.y)) { this.disp.balls[0] = [Math.round(p.x), Math.round(p.y)]; this.prevPos[0] = [p.x, p.y]; sfx.card(); this.pullEvents(); this.pointer = null; this._ck = ''; this.renderControls(); }
      else { sfx.bad(); this.pointer = null; this.hint = this.rack.breakShot ? 'Behind the line, please' : "Can't place it there"; this.hintAt = p; setTimeout(() => { this.hint = ''; }, 1500); }
    } else if (m === 'spin') { if (this.spinOut) this.spinOpen = false; else setTimeout(() => { if (!this.mode) this.spinOpen = false; }, 250); }
  }
  /** Mouse wheel / arrow keys: fine aim on a computer. */
  nudge(steps) { if (this.myAim) { this.turn(steps * 0.0006); this.wheelRoll += steps * 3; } }
  spinCentre() { return { x: this.W / 2, y: this.oy + TH * this.k * 0.45, r: Math.min(this.W * 0.3, 110) }; }
  setSpin(p, down) {
    const c = this.spinCentre();
    const dx = (p.x - c.x) / c.r, dy = (p.y - c.y) / c.r;
    if (Math.hypot(dx, dy) > 1.25) { if (down) this.spinOut = true; return; } // a tap outside closes the picker
    this.spinOut = false;
    const lim = this.aids.spin;
    let x = dx, y = -dy; const l = Math.hypot(x, y); if (l > lim) { x *= lim / l; y *= lim / l; }
    this.spin = Math.hypot(x, y) < 0.06 ? [0, 0] : [x, y];
    if (down) sfx.tap();
  }
  /** Angle of a screen point around the cue ball. */
  fingerAngle(p) {
    const c = this.cueBall();
    return c ? Math.atan2(p.y - this.ty(c.y), p.x - this.tx(c.x)) : 0;
  }
  aimAt(p) {
    const c = this.cueBall();
    if (!c) return;
    const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy);
    if (l < R * 1.2) return;
    this.aim = [dx / l, dy / l];
  }
  turn(a) {
    const [x, y] = this.aim;
    const nx = x * Math.cos(a) - y * Math.sin(a), ny = x * Math.sin(a) + y * Math.cos(a);
    const l = Math.hypot(nx, ny);
    this.aim = [nx / l, ny / l];
  }

  fire(power) {
    if (!this.myAim) return;
    const [ux, uy] = this.aim;
    const res = this.sim.shoot(Math.round(ux * 10000), Math.round(uy * 10000), Math.max(1, Math.round(power * this.aids.power * 1000)), Math.round(this.spin[0] * 100), Math.round(this.spin[1] * 100));
    if (!res) { sfx.bad(); this.power = 0; return; }
    haptic(15);
    this.strike = { t0: performance.now(), from: power, aim: this.aim.slice() };
    this.follow = { t0: performance.now() + STRIKE_MS, aim: this.aim.slice(), at: this.cueBall(), power };
    this.power = 0;
    this.hooks.onChange?.(this.sim);
    this.pullEvents();
    this._ck = '';
    this.renderControls();
  }

  renderControls() {
    if (this.destroyed) return;
    const key = [this.rack.moveable, this.myAim, this.myPlace, this.idle, this.sim.over, this.sim.pendingNext, this.rack.winner, !!this.playing, !!this.botAnim, this.rack.turn].join('|');
    if (key === this._ck) return;
    this._ck = key;
    const bot = this.sim.versus ? this.sim.bot.name : `${this.sim.bot.icon} ${this.sim.bot.name.split(' ')[0]}`;
    if (this.sim.pendingNext && this.idle) {
      const retry = this.rack.winner === 1;
      this.controls.innerHTML = `<div class="pl-controls"><button class="btn green pl-next" data-a="next">${retry ? `Try again vs ${bot} ▶` : `Next: ${bot} ▶`}</button></div>`;
    } else if (this.myAim) {
      this.controls.innerHTML = `<div class="pl-controls"><div class="pl-note">${this.rack.moveable ? 'Drag the cue ball to move it · ' : ''}Drag to aim · pull the cue down to shoot</div><button class="btn sm ghost pl-cue" data-a="cue" aria-label="Change cue: ${this.cue.name}">🎱 Cue</button></div>`;
    } else if (this.myPlace) {
      this.controls.innerHTML = `<div class="pl-controls"><div class="pl-note">${this.rack.breakShot ? '🎱 Drag the cue ball behind the line and let go' : '✋ Ball in hand · drag it anywhere and let go'}</div></div>`;
    } else {
      this.controls.innerHTML = `<div class="pl-controls"><div class="pl-note">${this.sim.over ? '' : this.botAnim || (this.playing && this.playing.side === 1) ? `${bot} is shooting…` : this.rack.turn === 1 && this.rack.winner < 0 ? (this.sim.versus ? `Waiting for ${bot}…` : `${bot} is lining up…`) : ''}</div></div>`;
    }
    for (const b of this.controls.querySelectorAll('[data-a="cue"]')) b.onclick = async () => { await cueShop(); if (!this.destroyed) { this.setCue(myCue()); const l = Math.hypot(this.spin[0], this.spin[1]); if (l > this.aids.spin) this.spin = this.spin.map((v) => (v * this.aids.spin) / l); this._ck = ''; this.renderControls(); } };
    for (const b of this.controls.querySelectorAll('[data-a="next"]')) b.onclick = () => { if (this.sim.nextRack()) { this.pullEvents(); this._ck = ''; this.renderControls(); } };
  }

  // ------------------------------------------------------------ events & shot playback
  startEvent(e, now) {
    const d = this.disp;
    if (e.t === 'rack') {
      d.balls = e.balls.map((b) => (b[2] ? [b[0], b[1]] : null));
      this.initOrient();
      const v = VENUES[Math.min(e.n - 1, VENUES.length - 1)];
      if (v !== this.venue) { this.venue = v; this.prerender(); }
      this.banner = this.sim.versus
        ? { text: `Rack ${e.n}`, sub: e.breaker === 1 ? `${this.sim.bot.name} breaks` : 'You break', t0: now, dur: 1800 }
        : { text: e.retry ? `Rematch · ${'❤️'.repeat(e.lives)}` : `Rack ${e.n} of ${MAX_RACKS}`, sub: `${e.bot.icon} ${e.bot.name}${e.breaker === 1 ? ' breaks' : ' · you break'}`, t0: now, dur: 1800 };
      sfx.shuffle();
      this.wait = 500;
      this.aim = [0, -1];
      this.spin = [0, 0];
    } else if (e.t === 'place') {
      d.balls[0] = [e.x, e.y]; this.prevPos[0] = [e.x, e.y]; sfx.card(); this.wait = e.side === 1 ? 500 : 80;
    } else if (e.t === 'shot') {
      if (!e.frames || !e.frames.length) { this.wait = 50; return; }
      if (e.side === 1) {
        // the bot lines up its cue, pulls back and strikes – then the shot plays
        const fast = this.reduced ? 0.35 : 1;
        const ta = Math.atan2(e.aim.dy, e.aim.dx) + 0.35 * (e.n % 2 ? 1 : -1);
        this.botAnim = { e, t0: now, from: [Math.cos(ta), Math.sin(ta)], to: [e.aim.dx / 10000, e.aim.dy / 10000], pow: clamp((e.aim.power || 700) / 1000, 0.2, 1), aimMs: BOT_AIM_MS * fast, pullMs: BOT_PULL_MS * fast };
        this._ck = '';
      } else this.play(e);
    } else if (e.t === 'rackEnd') {
      this.banner = e.versus
        ? (e.won ? { text: `🏆 Rack won! ${e.wins[0]}–${e.wins[1]}`, sub: e.reason, t0: now, dur: 2300, good: true } : { text: `💔 ${this.sim.bot.name} takes it · ${e.wins[0]}–${e.wins[1]}`, sub: e.reason, t0: now, dur: 2300 })
        : e.won
        ? { text: `🏆 Rack won! +${e.gained}`, sub: e.reason, t0: now, dur: 2300, good: true }
        : { text: e.lives > 0 ? `💔 Rack lost · ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left` : '💔 Rack lost', sub: `${e.reason}${e.gained ? ` · +${e.gained}` : ''}`, t0: now, dur: 2300 };
      if (e.won) { sfx.win(); haptic([20, 40, 20]); if (!this.reduced) this.fx.confetti(this.W, this.H, 90); sfx.fanfare(Math.min(6, 3 + e.level)); } else sfx.lose();
      if (e.versus) this.hooks.onChange?.(this.sim);
      this.wait = 1500;
    }
  }
  play(e) { this.playing = { frames: e.frames, i: 0, events: e.res.events.slice(), res: e.res, side: e.side, e }; sfx.chessCapture(); }

  finishShot() {
    const p = this.playing;
    if (!p) return;
    const res = p.res;
    const last = p.frames[p.frames.length - 1];
    this.disp.balls = last.map((b) => (b ? [b[0], b[1]] : null));
    this.rollAll();
    const you = p.side === 0;
    let text = '', sub = '', good = false;
    if (res.foul) {
      text = `❌ Foul – ${res.why}`; sub = you ? `${this.sim.bot.name} gets ball in hand` : 'You get ball in hand!'; good = !you; sfx.bad();
    } else if (res.pocketed.length) {
      text = res.assigned ? `${you ? 'You are' : `${this.sim.bot.name} is`} ${res.assigned === 'solid' ? 'solids' : 'stripes'}!` : res.pocketed.length > 1 ? `🎱 ${res.pocketed.length} balls down!` : '🎱 Nice pot!';
      sub = res.continues && you ? 'Shoot again' : ''; good = you;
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
    if (this.strike && now - this.strike.t0 > STRIKE_MS) this.strike = null;
    if (this.botAnim) {
      const b = this.botAnim;
      if (now - b.t0 >= b.aimMs + b.pullMs + STRIKE_MS) { this.botAnim = null; this.aim = b.to; this.play(b.e); this._ck = ''; }
    } else if (this.playing) {
      const p = this.playing;
      const step = this.reduced ? 6 : p.i > 420 ? 3 : 2; // 2 ticks per frame; a long roll-out plays a touch quicker
      for (let s = 0; s < step && p.i < p.frames.length; s++) {
        const f = p.frames[p.i];
        this.disp.balls = f.map((bb) => (bb ? [bb[0], bb[1]] : null));
        this.rollAll();
        while (p.events.length && p.events[0].tick <= p.i) this.audio(p.events.shift());
        p.i++;
      }
      if (p.i >= p.frames.length) this.finishShot();
    } else if (!this.strike) {
      if (this.wait > 0) this.wait -= dt * 1000;
      if (this.wait <= 0 && this.queue.length) this.startEvent(this.queue.shift(), now);
      if (this.wait <= 0 && !this.queue.length && !this.playing && !this.botAnim && this.sim.over && !this.overSent) {
        this.overSent = true; setTimeout(() => !this.destroyed && this.hooks.onOver?.(this.sim), this.reduced ? 400 : 1200);
      }
    }
    for (const d of this.drops) d.t += dt;
    this.drops = this.drops.filter((d) => d.t < 0.45);
    this.fx.update(dt);
    const mine = this.myAim || this.myPlace;
    if (mine && !this.wasMine && !this.sim.over) {
      if (!this.banner || now - this.banner.t0 > this.banner.dur * 0.6) this.banner = { text: '🎯 Your turn', sub: this.rack.inHand ? 'Ball in hand' : '', t0: now, dur: 750, good: true };
      haptic(10);
    }
    if (!this.myAim) this.spinOpen = false;
    this.wasMine = mine;
    this.renderControls();
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  audio(e) {
    if (e.t === 'hit') { const v = clamp(e.v / 30, 0.15, 1); if (v > 0.25) sfx.chessCapture(); else sfx.chessMove(); if (e.v > 18) this.shake.kick(0.25); if (e.v > 10) haptic(6); }
    else if (e.t === 'rail') { if (e.v > 4) sfx.tap(); }
    else if (e.t === 'pocket') {
      const p = POCKETS[e.pocket];
      const from = this.disp.balls[e.id] || [p.x, p.y];
      this.drops.push({ id: e.id, x: from[0], y: from[1], px: p.x, py: p.y, t: 0 });
      sfx.coin(); haptic(15);
      this.fx.burst(this.tx(p.x), this.ty(p.y), [colOf(e.id), '#fff'], 12, 140);
      if (e.id === 0) sfx.bad();
    }
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bg, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    this.shake.apply(ctx, dt, 6);
    if (this.myPlace && this.rack.breakShot) { ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fillRect(this.tx(0), this.ty(HEAD_Y), TW * this.k, (TH - HEAD_Y) * this.k); }
    this.drawAim(ctx, now);
    this.drawBalls(ctx);
    this.drawCue(ctx, now);
    ctx.restore();
    this.drawPanels(ctx, now);
    this.drawSideControls(ctx, now);
    if (this.myAim && this.badAim) {
      const y = this.ty(TH) - 24;
      ctx.font = `900 13px ${FONT}`; const msg = `⚠ ${this.badAim} – foul!`; const w = ctx.measureText(msg).width + 22;
      ctx.fillStyle = 'rgba(170,20,35,0.92)'; roundRect(ctx, W / 2 - w / 2, y - 13, w, 26, 13); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(msg, W / 2, y);
    }
    if (this.hint && this.hintAt) {
      const hx = clamp(this.tx(this.hintAt.x), 70, W - 70), hy = this.ty(this.hintAt.y) - R * this.k - 18;
      ctx.font = `900 13px ${FONT}`; const w = ctx.measureText(this.hint).width + 18;
      ctx.fillStyle = 'rgba(170,20,35,0.92)'; roundRect(ctx, hx - w / 2, hy - 12, w, 24, 12); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(this.hint, hx, hy);
    }
    this.fx.draw(ctx);
    if (this.spinOpen) this.drawSpinPicker(ctx);
    this.drawBanner(ctx, now);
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
    if (this.myPlace) {
      if (this.pointer) {
        const ok = this.rack.table.free(this.pointer.x, this.pointer.y, this.rack.breakShot);
        ctx.globalAlpha = 0.85; this.ball(ctx, 0, this.pointer.x, this.pointer.y); ctx.globalAlpha = 1;
        if (!ok) { ctx.strokeStyle = '#ff5c5c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(this.tx(this.pointer.x), this.ty(this.pointer.y), R * this.k + 3, 0, Math.PI * 2); ctx.stroke(); }
      } else {
        const c = this.cueBall();
        if (c) { const p = 0.5 + 0.5 * Math.sin(now / 200); ctx.strokeStyle = `rgba(255,255,255,${0.4 + p * 0.5})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(this.tx(c.x), this.ty(c.y), R * this.k + 4 + p * 3, 0, Math.PI * 2); ctx.stroke(); }
      }
      return;
    }
    if (!this.myAim) { this.badAim = ''; return; }
    const c = this.cueBall();
    if (!c) return;
    const [ux, uy] = this.aim;
    const hit = this.trace(c.x, c.y, ux, uy);
    const ex = c.x + ux * hit.t, ey = c.y + uy * hit.t;
    const bad = hit.ball ? !this.rack.legalFirst(0, hit.ball) : false;
    this.badAim = bad ? (hit.ball === 8 ? 'That hits the 8 first' : `That's ${groupOf(hit.ball) === 'solid' ? 'a solid' : 'a stripe'} – not your ball`) : '';
    ctx.save(); ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 3;
    ctx.strokeStyle = bad ? 'rgba(255,90,90,0.95)' : 'rgba(255,255,255,0.92)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(this.tx(c.x + ux * R), this.ty(c.y + uy * R)); ctx.lineTo(this.tx(ex), this.ty(ey)); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = bad ? '#ff5a5a' : 'rgba(255,255,255,0.95)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(this.tx(ex), this.ty(ey), R * this.k, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = bad ? 'rgba(255,90,90,0.25)' : 'rgba(255,255,255,0.12)'; ctx.fill();
    if (bad) { ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2; const s = R * this.k * 0.55; ctx.beginPath(); ctx.moveTo(this.tx(ex) - s, this.ty(ey) - s); ctx.lineTo(this.tx(ex) + s, this.ty(ey) + s); ctx.moveTo(this.tx(ex) + s, this.ty(ey) - s); ctx.lineTo(this.tx(ex) - s, this.ty(ey) + s); ctx.stroke(); }
    if (hit.ball && !bad) {
      const b = this.disp.balls[hit.ball];
      let nx = b[0] - ex, ny = b[1] - ey; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const dot = ux * nx + uy * ny;
      const guide = (this.sim.level >= 6 ? 120 : this.sim.level >= 4 ? 220 : 380) * this.aids.guide * (0.35 + 0.65 * dot); // the top bots give you less help; the cue's Aim stretches it
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(this.tx(b[0] + nx * R), this.ty(b[1] + ny * R)); ctx.lineTo(this.tx(b[0] + nx * (R + guide)), this.ty(b[1] + ny * (R + guide))); ctx.stroke();
      let tx = ux - dot * nx, ty = uy - dot * ny; const tl = Math.hypot(tx, ty);
      if (tl > 0.05 && this.sim.level < 7) { tx /= tl; ty /= tl; ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(this.tx(ex + tx * R), this.ty(ey + ty * R)); ctx.lineTo(this.tx(ex + tx * 160 * this.aids.guide * (1 - dot)), this.ty(ey + ty * 160 * this.aids.guide * (1 - dot))); ctx.stroke(); }
    }
    ctx.restore();
  }

  /** A shaded 3D ball whose number and stripe turn with the roll. */
  ball(ctx, id, x, y, scale = 1) {
    const px = this.tx(x), py = this.ty(y), r = R * this.k * scale;
    const o = this.orient[id];
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(px + r * 0.28, py + r * 0.4, r * 0.98, r * 0.82, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.clip();
    const col = colOf(id);
    if (isStripe(id)) {
      // the coloured band is what's left after two ivory caps around the band's axis
      ctx.fillStyle = col; ctx.fillRect(px - r, py - r, r * 2, r * 2);
      ctx.fillStyle = IVORY;
      const capA = 1.0, ca = Math.cos(capA), sa = Math.sin(capA);
      for (const sgn of [1, -1]) {
        const a = [o.a[0] * sgn, o.a[1] * sgn, o.a[2] * sgn];
        const ang = Math.atan2(a[1], a[0]);
        if (a[2] >= 0) { ctx.beginPath(); ctx.ellipse(px + a[0] * r * ca, py + a[1] * r * ca, Math.max(0.5, r * sa * a[2]), r * sa, ang, 0, Math.PI * 2); ctx.fill(); }
        else if (a[2] > -sa) {
          // a cap turning away: only the sliver beyond its rim still shows
          const shift = r * (ca + (1 + a[2]) * 0.5);
          ctx.beginPath(); ctx.ellipse(px + Math.cos(ang) * shift * 1.05, py + Math.sin(ang) * shift * 1.05, r * (sa + a[2]) * 0.9 + 0.5, r * sa, ang, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else { ctx.fillStyle = id === 0 ? IVORY : col; ctx.fillRect(px - r, py - r, r * 2, r * 2); }
    // the number disc sits on the sphere, foreshortened as it turns
    if (id > 0 && o.n[2] > 0) {
      const ang = Math.atan2(o.n[1], o.n[0]);
      ctx.save(); ctx.translate(px + o.n[0] * r * 0.92, py + o.n[1] * r * 0.92); ctx.rotate(ang); ctx.scale(Math.max(0.12, o.n[2]), 1);
      ctx.fillStyle = '#fbf8ef'; ctx.beginPath(); ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2); ctx.fill();
      if (r > 5 && o.n[2] > 0.35) { ctx.rotate(-ang); ctx.fillStyle = '#121218'; ctx.font = `900 ${Math.max(6, r * 0.62)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(id), 0, r * 0.04); }
      ctx.restore();
    }
    // shading, rim and a sharp highlight
    const sg = ctx.createRadialGradient(px - r * 0.3, py - r * 0.35, r * 0.05, px, py, r * 1.05);
    sg.addColorStop(0, 'rgba(255,255,255,0.35)'); sg.addColorStop(0.3, 'rgba(255,255,255,0)'); sg.addColorStop(0.75, 'rgba(0,0,0,0.12)'); sg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = sg; ctx.fillRect(px - r, py - r, r * 2, r * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.ellipse(px - r * 0.38, py - r * 0.42, r * 0.2, r * 0.13, -0.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  drawBalls(ctx) {
    const balls = this.disp.balls;
    for (let id = 15; id >= 0; id--) {
      const b = balls[id];
      if (b && !(id === 0 && this.myPlace && this.pointer)) this.ball(ctx, id, b[0], b[1]);
    }
    for (const dr of this.drops) { // balls dropping into pockets
      const t = clamp(dr.t / 0.4, 0, 1), e = ease.outCubic(t);
      ctx.save(); ctx.globalAlpha = 1 - t * 0.8;
      this.ball(ctx, dr.id, lerp(dr.x, dr.px, e), lerp(dr.y, dr.py, e), 1 - t * 0.55);
      ctx.restore();
    }
    if (this.myAim && (this.spin[0] || this.spin[1])) {
      const c = this.cueBall();
      if (c) { ctx.fillStyle = '#e8262b'; ctx.beginPath(); ctx.arc(this.tx(c.x) + this.spin[0] * R * this.k * 0.6, this.ty(c.y) - this.spin[1] * R * this.k * 0.6, Math.max(1.6, R * this.k * 0.22), 0, Math.PI * 2); ctx.fill(); }
    }
  }

  /** The cue: chalked tip, ferrule, maple shaft, joint, dark butt with inlays. `gap` = tip distance from the cue ball (world units). */
  cueStick(ctx, c, aim, gap, alpha = 1, look = this.cue.c) {
    const [ux, uy] = aim;
    const L = look;
    const k = this.k, len = Math.min(TH * 0.95, 1750) * k;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(this.tx(c.x - ux * (R + gap)), this.ty(c.y - uy * (R + gap)));
    ctx.rotate(Math.atan2(-uy, -ux)); // +x runs from the tip to the butt
    const w0 = Math.max(2.4, 9 * k), w1 = Math.max(5.5, 26 * k);
    const half = (t) => lerp(w0, w1, t) / 2;
    const seg = (a, b, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(a * len, -half(a)); ctx.lineTo(b * len, -half(b)); ctx.lineTo(b * len, half(b)); ctx.lineTo(a * len, half(a)); ctx.closePath(); ctx.fill(); };
    const shade = (b, c0, c1) => { const g = ctx.createLinearGradient(0, -half(b), 0, half(b)); g.addColorStop(0, c1); g.addColorStop(0.35, c0); g.addColorStop(1, c1); return g; };
    ctx.save(); ctx.translate(5, 8); ctx.globalAlpha = 0.28 * alpha; seg(0, 1, '#000'); ctx.restore(); // shadow on the cloth
    seg(0, 0.008, L.tip);
    seg(0.008, 0.03, shade(0.03, L.fer, '#bdb59e'));
    seg(0.03, 0.62, shade(0.62, L.s0, L.s1));
    seg(0.62, 0.64, shade(0.64, L.joint, '#55555e'));
    seg(0.64, 1, shade(1, L.b0, L.b1));
    seg(0.8, 0.9, shade(0.9, L.wrap, '#000'));
    ctx.fillStyle = L.inlay;
    for (let i = 0; i < 2; i++) { const a = 0.68 + i * 0.05; ctx.beginPath(); ctx.moveTo(a * len, 0); ctx.lineTo((a + 0.02) * len, -half(a) * 0.7); ctx.lineTo((a + 0.04) * len, 0); ctx.lineTo((a + 0.02) * len, half(a) * 0.7); ctx.closePath(); ctx.fill(); }
    seg(0.93, 0.95, L.inlay);
    seg(0.985, 1, '#111');
    ctx.restore();
  }

  drawCue(ctx, now) {
    const c = this.cueBall();
    if (!c) return;
    if (this.botAnim) {
      const b = this.botAnim, t = now - b.t0;
      let aim = b.to, gap = 14;
      if (t < b.aimMs) {
        const e = ease.outCubic(t / b.aimMs), a0 = Math.atan2(b.from[1], b.from[0]);
        let a1 = Math.atan2(b.to[1], b.to[0]);
        while (a1 - a0 > Math.PI) a1 -= Math.PI * 2;
        while (a1 - a0 < -Math.PI) a1 += Math.PI * 2;
        const a = lerp(a0, a1, e); aim = [Math.cos(a), Math.sin(a)];
      } else if (t < b.aimMs + b.pullMs) gap = 14 + ease.outCubic((t - b.aimMs) / b.pullMs) * 170 * b.pow;
      else gap = lerp(14 + 170 * b.pow, -6, clamp((t - b.aimMs - b.pullMs) / STRIKE_MS, 0, 1));
      this.cueStick(ctx, c, aim, gap, 1, BOT_CUE);
    } else if (this.strike) {
      const t = clamp((now - this.strike.t0) / STRIKE_MS, 0, 1);
      this.cueStick(ctx, c, this.strike.aim, lerp(14 + 380 * this.strike.from, -6, ease.outCubic(t)));
    } else if (this.myAim) this.cueStick(ctx, c, this.aim, 14 + 380 * this.power);
    else if (this.follow) {
      // follow-through: the cue carries on a little past where the ball was, then fades away
      const f = this.follow, t = (now - f.t0) / FOLLOW_MS;
      if (t >= 1 || !f.at) this.follow = null;
      else if (t > 0) this.cueStick(ctx, f.at, f.aim, lerp(-6, -10 - 40 * f.power, ease.outCubic(Math.min(1, t * 2))), 1 - ease.outCubic(t));
    }
  }

  // ------------------------------------------------------------ controls drawn on the table's edges
  drawSideControls(ctx, now) {
    if (!this.myAim) return;
    const pb = this.powerBox, cx = pb.x + pb.w / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(8,12,22,0.66)'; roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 1; ctx.stroke();
    const fillH = pb.h * (0.08 + 0.92 * this.power) * (this.power > 0 ? 1 : 0);
    if (fillH > 0) {
      const g = ctx.createLinearGradient(0, pb.y, 0, pb.y + pb.h); g.addColorStop(0, '#7cff9b'); g.addColorStop(0.6, '#ffd45e'); g.addColorStop(1, '#ff5a5a');
      ctx.save(); roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 12); ctx.clip(); ctx.globalAlpha = 0.6; ctx.fillStyle = g; ctx.fillRect(pb.x, pb.y, pb.w, fillH); ctx.restore();
    }
    // a little cue (your cue's colours) whose tip sits under your finger, kept inside the bar
    const L = this.cue.c, ch = pb.h * 0.9, cy = pb.y + 6 + fillH * 0.92;
    ctx.save(); roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 12); ctx.clip();
    ctx.fillStyle = L.s0; roundRect(ctx, cx - 3, cy, 6, ch, 3); ctx.fill();
    ctx.fillStyle = L.tip; roundRect(ctx, cx - 3, cy - 2, 6, 5, 2); ctx.fill();
    ctx.fillStyle = L.b0; roundRect(ctx, cx - 4, cy + ch * 0.6, 8, ch * 0.4, 3); ctx.fill();
    ctx.restore();
    // the top strip cancels
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(pb.x + 4, pb.y + pb.h * 0.08); ctx.lineTo(pb.x + pb.w - 4, pb.y + pb.h * 0.08); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    if (!this.power && (this.rack.shots?.[0] || 0) < 2 && this.sim.level === 0) {
      const p = 0.5 + 0.5 * Math.sin(now / 220);
      ctx.fillStyle = `rgba(255,255,255,${0.55 + 0.4 * p})`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 10px ${FONT}`; ctx.fillText('PULL', cx, pb.y - 10);
      ctx.font = `900 16px ${FONT}`; ctx.fillText('▼', cx, pb.y + pb.h + 12 + p * 4);
    }
    if (this.power > 0) {
      ctx.font = `900 15px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.fillStyle = '#fff';
      const t = `${Math.round(this.power * this.aids.power * 100)}%`; ctx.strokeText(t, pb.x + pb.w + 8, pb.y + fillH); ctx.fillText(t, pb.x + pb.w + 8, pb.y + fillH);
    }
    // fine-aim wheel
    const wb = this.wheelBox;
    ctx.save(); roundRect(ctx, wb.x, wb.y, wb.w, wb.h, 12);
    const wg = ctx.createLinearGradient(wb.x, 0, wb.x + wb.w, 0); wg.addColorStop(0, '#22262f'); wg.addColorStop(0.5, '#6a7080'); wg.addColorStop(1, '#22262f');
    ctx.fillStyle = wg; ctx.fill(); ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 2;
    const off = ((this.wheelRoll % 9) + 9) % 9;
    for (let y = wb.y - 9 + off; y < wb.y + wb.h + 9; y += 9) { ctx.beginPath(); ctx.moveTo(wb.x + 4, y); ctx.lineTo(wb.x + wb.w - 4, y); ctx.stroke(); }
    const sh = ctx.createLinearGradient(0, wb.y, 0, wb.y + wb.h); sh.addColorStop(0, 'rgba(0,0,0,0.65)'); sh.addColorStop(0.2, 'rgba(0,0,0,0)'); sh.addColorStop(0.8, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = sh; ctx.fillRect(wb.x, wb.y, wb.w, wb.h);
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = `800 9px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('FINE', wb.x + wb.w / 2, wb.y + wb.h + 10);
    // spin button: a cue ball showing where you'll hit it
    const sb = this.spinBtn;
    ctx.fillStyle = 'rgba(8,12,22,0.6)'; ctx.beginPath(); ctx.arc(sb.x, sb.y, sb.r + 4, 0, Math.PI * 2); ctx.fill();
    const bg = ctx.createRadialGradient(sb.x - 5, sb.y - 6, 2, sb.x, sb.y, sb.r); bg.addColorStop(0, '#fff'); bg.addColorStop(1, '#cfcac0');
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(sb.x, sb.y, sb.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8262b'; ctx.beginPath(); ctx.arc(sb.x + this.spin[0] * sb.r * 0.7, sb.y - this.spin[1] * sb.r * 0.7, 3.6, 0, Math.PI * 2); ctx.fill();
  }

  drawSpinPicker(ctx) {
    const c = this.spinCentre();
    ctx.save();
    ctx.fillStyle = 'rgba(3,8,18,0.74)'; ctx.fillRect(0, 0, this.W, this.H);
    ctx.fillStyle = '#fff'; ctx.font = `900 18px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Where do you hit the cue ball?', c.x, c.y - c.r - 34);
    const g = ctx.createRadialGradient(c.x - c.r * 0.3, c.y - c.r * 0.35, 4, c.x, c.y, c.r); g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#ece7dc'); g.addColorStop(1, '#b9b3a6');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(c.x - c.r, c.y); ctx.lineTo(c.x + c.r, c.y); ctx.moveTo(c.x, c.y - c.r); ctx.lineTo(c.x, c.y + c.r); ctx.stroke();
    ctx.beginPath(); ctx.arc(c.x, c.y, c.r * this.aids.spin, 0, Math.PI * 2); ctx.setLineDash([4, 5]); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#e8262b'; ctx.beginPath(); ctx.arc(c.x + this.spin[0] * c.r, c.y - this.spin[1] * c.r, 10, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = `800 13px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('high = follow · low = draw (back spin)', c.x, c.y + c.r + 26);
    ctx.fillText('left / right = side spin · tap outside to close', c.x, c.y + c.r + 46);
    ctx.restore();
  }

  // ------------------------------------------------------------ the two player panels
  miniBall(ctx, x, y, r, id, alpha = 1) {
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = isStripe(id) ? '#fbf8ef' : colOf(id); ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (isStripe(id)) { ctx.fillStyle = colOf(id); ctx.fillRect(x - r, y - r * 0.45, r * 2, r * 0.9); }
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 0.5, x, y, r); g.addColorStop(0, 'rgba(255,255,255,0.6)'); g.addColorStop(0.4, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }

  drawPanels(ctx, now) {
    const s = this.sim, r = this.rack, W = this.W, y = this.hy, h = this.hh;
    const midW = 66, left = 52, right = W - 8;
    const pw = (right - left - midW) / 2;
    const panel = (who, x, flip) => {
      const active = r.turn === who && r.winner < 0;
      const group = r.groups[who];
      const pulse = active ? 0.5 + 0.5 * Math.sin(now / 180) : 0;
      ctx.save();
      ctx.fillStyle = 'rgba(8,12,22,0.75)'; roundRect(ctx, x, y, pw, h, 14); ctx.fill();
      ctx.strokeStyle = active ? `rgba(255,214,94,${0.6 + pulse * 0.4})` : 'rgba(255,255,255,0.14)'; ctx.lineWidth = active ? 2 : 1; ctx.stroke();
      const ax = flip ? x + pw - 20 : x + 20, ay = y + 19, ar = 14;
      const ag = ctx.createRadialGradient(ax - 4, ay - 5, 1, ax, ay, ar); ag.addColorStop(0, who === 0 ? '#5aa9ff' : '#ff9f43'); ag.addColorStop(1, '#1c2333');
      ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = active ? '#ffd45e' : 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.font = `${ar * 1.15}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(who === 0 ? '🧑' : s.bot.icon, ax, ay + 1);
      const tx = flip ? ax - ar - 6 : ax + ar + 6;
      ctx.textAlign = flip ? 'right' : 'left';
      ctx.fillStyle = active ? '#ffe27a' : '#fff';
      fitText(ctx, who === 0 ? 'You' : s.versus ? s.bot.name : s.bot.name.split(' ')[0], tx, ay - 6, pw - ar * 2 - 16, 13, `900 {s}px ${FONT}`);
      const onEight = group && r.remaining(who) === 0;
      ctx.font = `800 10px ${FONT}`; ctx.fillStyle = onEight ? '#ffe27a' : group ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.45)';
      ctx.fillText(onEight ? 'now the 8!' : group === 'solid' ? 'Solids' : group === 'stripe' ? 'Stripes' : 'open table', tx, ay + 8);
      // ball tray: dim = already potted
      const ids = group === 'solid' ? [1, 2, 3, 4, 5, 6, 7] : group === 'stripe' ? [9, 10, 11, 12, 13, 14, 15] : [];
      const br = Math.min(6.5, (pw - 16) / 15), gap = br * 2 + 1.6, ty = y + h - 13;
      for (let i = 0; i < 7; i++) {
        const bx = flip ? x + pw - 10 - br - i * gap : x + 10 + br + i * gap;
        if (ids.length) this.miniBall(ctx, bx, ty, br, ids[i], r.table.balls[ids[i]].on ? 1 : 0.2);
        else { ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.beginPath(); ctx.arc(bx, ty, br, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.restore();
    };
    panel(0, left, false);
    panel(1, left + pw + midW, true);
    const cx = left + pw + midW / 2;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (s.versus) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.font = `900 10px ${FONT}`; ctx.fillText(`RACE TO ${s.raceTo}`, cx, y + 11);
      ctx.font = `10px ${FONT}`; ctx.fillText(`🌐 rack ${s.racks}`, cx, y + 28);
      ctx.fillStyle = '#ffe27a'; ctx.font = `900 18px ${FONT}`; ctx.fillText(`${s.wins[0]}–${s.wins[1]}`, cx, y + 47);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.font = `900 10px ${FONT}`; ctx.fillText(`RACK ${Math.min(MAX_RACKS, s.level + 1)}/${MAX_RACKS}`, cx, y + 11);
      ctx.font = `10px ${FONT}`; ctx.fillText('❤️'.repeat(Math.max(0, s.lives)) + '🖤'.repeat(Math.max(0, LIVES - s.lives)), cx, y + 28);
      ctx.fillStyle = '#ffe27a'; ctx.font = `900 16px ${FONT}`; ctx.fillText(String(s.points), cx, y + 47);
    }
    ctx.restore();
  }

  drawBanner(ctx, now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / b.dur;
    if (t > 1) { this.banner = null; return; }
    const a = t < 0.1 ? t / 0.1 : t > 0.82 ? (1 - t) / 0.18 : 1, s = t < 0.14 ? ease.outBack(t / 0.14) : 1;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.W / 2, this.oy + TH * this.k * (this.myAim || this.myPlace ? 0.12 : 0.5)); ctx.scale(s, s);
    const w = Math.min(this.W - 30, 320), h = b.sub ? 62 : 44;
    ctx.fillStyle = b.good ? 'rgba(14,90,60,0.94)' : 'rgba(14,18,32,0.94)'; roundRect(ctx, -w / 2, -h / 2, w, h, 16); ctx.fill();
    ctx.strokeStyle = b.good ? '#7cff9b' : '#ffd45e'; ctx.lineWidth = 2; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    fitText(ctx, b.text, 0, b.sub ? -11 : 0, w - 24, clamp(this.W * 0.05, 16, 21), `900 {s}px ${FONT}`);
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
<div class="tip">🎯 <b>Drag</b> anywhere on the table and the cue turns with your finger (slower near the cue ball, for precision); <b>tap</b> a spot to point straight at it. Roll the <b>FINE</b> wheel on the right for tiny adjustments.</div>
<div class="tip">🎱 <b>Cues:</b> tap the cue button under the table to open the rack. Each cue trades <b>Aim</b> (guide length), <b>Force</b> (hardest hit) and <b>Spin</b> (how far off-centre you can strike). Every hall on the ladder has its own table.</div>
<div class="tip">💪 <b>Pull the cue</b> on the left edge down – the further down, the harder – and <b>let go</b> to shoot. Slide back up into the top strip to cancel. On a computer, the mouse wheel or ← → keys fine-tune the aim.</div>
<div class="tip">🎳 Balls slide first and then <b>roll</b>: a plain hit lets the cue ball follow on a little, a hard hit stuns it, and spin takes over from there.</div>
<div class="tip">🌀 Tap the <b>cue ball</b> in the top corner for spin: hit high for <b>follow</b>, low for <b>draw</b> (back spin), left/right to bend the bounce off cushions.</div>
<div class="tip">✋ With <b>ball in hand</b> you can pick the cue ball up and move it again as often as you like until you shoot.</div>
<div class="tip">❌ <b>Fouls</b> give your opponent <b>ball in hand</b>: scratching, hitting the wrong ball first (the aim turns red), missing everything, or no ball touching a cushion after contact. Sink the 8 early and you lose the rack!</div>
<div class="tip">🪜 Win a rack to face a sharper sea bot – eight of them, up to the Leviathan. You have <b>❤️❤️❤️ three lives</b>: a lost rack costs one and you get a rematch. Faster, cleaner wins score more.</div>`;
