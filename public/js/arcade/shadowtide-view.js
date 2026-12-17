// Shadow Tide renderer + input: a moonlit sea-temple arena, rim-lit silhouette
// fighters drawn from jointed limbs, a zooming camera, hit sparks, combo
// text, big KO banners and touch / keyboard controls. The simulation is
// already deterministic; this just feeds it your buttons in real time.
import { TPS, ARENA, MOVES, ROUND_TICKS, L, R, U, B, P, K, S } from './shadowtide.js';
import { Particles, Shake, ease, roundRect, fitCanvas, playInsets, clamp, lerp, fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const STEP = 1000 / TPS;
const PLAYER_COL = '#4fc3f7';
const KEYS = { ArrowLeft: L, a: L, ArrowRight: R, d: R, ArrowUp: U, w: U, ' ': U, ArrowDown: B, s: B, j: P, z: P, k: K, x: K, l: P | K, c: P | K, i: S, v: S };

// pose = angles in radians (0 = hanging down, + = forwards), limbs are [upper, lower relative]
const POSES = {
  idle:  { lean: 0.05, crouch: 8, fa: [0.55, 2.1], ba: [0.2, 2.3], fl: [0.38, -0.4], bl: [-0.42, -0.2] },
  block: { lean: 0.12, crouch: 16, fa: [0.95, 2.15], ba: [0.85, 2.3], fl: [0.42, -0.5], bl: [-0.35, -0.3] },
  air:   { lean: 0.1, crouch: 0, fa: [0.6, 1.8], ba: [0.1, 2.0], fl: [0.9, -1.4], bl: [0.4, -1.5] },
  airk:  { lean: -0.1, crouch: 0, fa: [-0.5, 1.2], ba: [-0.8, 1.3], fl: [1.05, -0.05], bl: [0.2, -1.4] },
  hit:   { lean: -0.38, crouch: 4, fa: [-0.55, 0.6], ba: [-0.9, 0.5], fl: [0.5, -0.2], bl: [-0.7, -0.1] },
  jab:   { lean: 0.22, crouch: 10, fa: [1.55, 0.02], ba: [0.3, 2.3], fl: [0.55, -0.45], bl: [-0.55, -0.2] },
  kick:  { lean: -0.28, crouch: 4, fa: [0.2, 2.4], ba: [-0.4, 2.2], fl: [1.55, -0.02], bl: [-0.35, -0.1] },
  heavy: { lean: 0.42, crouch: 18, fa: [1.65, 0.05], ba: [1.5, 0.1], fl: [0.9, -0.7], bl: [-0.7, -0.15] },
  wave:  { lean: 0.3, crouch: 12, fa: [1.6, 0.05], ba: [1.5, 0.05], fl: [0.7, -0.6], bl: [-0.6, -0.2] },
  throw: { lean: 0.35, crouch: 14, fa: [1.25, 1.1], ba: [1.1, 1.3], fl: [0.6, -0.5], bl: [-0.6, -0.25] },
};
const KEYS_POSE = ['lean', 'crouch', 'fa', 'ba', 'fl', 'bl'];

const seg = { head: 15, torso: 58, ua: 34, la: 32, ul: 44, ll: 44, hip: 88 };

function lerpPose(cur, tgt, k) {
  for (const key of KEYS_POSE) {
    if (typeof tgt[key] === 'number') cur[key] = lerp(cur[key] ?? tgt[key], tgt[key], k);
    else { cur[key] = cur[key] || [tgt[key][0], tgt[key][1]]; cur[key][0] = lerp(cur[key][0], tgt[key][0], k); cur[key][1] = lerp(cur[key][1], tgt[key][1], k); }
  }
}
function mix(a, b, e) {
  const o = {};
  for (const key of KEYS_POSE) o[key] = typeof a[key] === 'number' ? lerp(a[key], b[key], e) : [lerp(a[key][0], b[key][0], e), lerp(a[key][1], b[key][1], e)];
  return o;
}

export default class ShadowTideView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.controls = controls; this.sim = sim; this.hooks = hooks; this.reduced = reducedMotion;
    this.fx = new Particles(); this.shake = new Shake();
    this.destroyed = false; this.overSent = false;
    this.touch = 0; this.keys = 0;
    this.acc = 0; this.nextN = 0;
    this.pose = [{}, {}];
    this.fall = [0, 0];
    this.trail = [[], []];
    this.texts = []; this.waves = []; this.flash = 0; this.hitStop = 0;
    this.hpShown = [100, 100];
    this.banners = [];
    this.cam = { x: ARENA / 2, w: 640 };
    this.t = 0; this.guardFlash = [0, 0];
    this.kelp = Array.from({ length: 16 }, (_, i) => ({ x: i / 15, h: 0.18 + ((i * 37) % 11) / 40, p: i * 1.7 }));
    this.bubbles = Array.from({ length: 22 }, () => ({ x: Math.random(), y: Math.random(), r: 1.5 + Math.random() * 4, s: 0.015 + Math.random() * 0.04 }));
    this.buildControls();
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onKeyDown = (e) => this.key(e, true);
    this.onKeyUp = (e) => this.key(e, false);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.onBlur = () => { this.touch = 0; this.keys = 0; this.push(); };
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

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    this.T = playInsets(this.canvas).top; // the health bars sit just under the floating HUD
  }

  // ------------------------------------------------------------ controls
  buildControls() {
    const btn = (cls, bits, label, aria) => `<button class="sh-b ${cls}" data-m="${bits}" aria-label="${aria}"><span>${label}</span></button>`;
    this.controls.innerHTML = `<div class="sh-controls">
      <div class="sh-pad sh-left">
        ${btn('sh-up', U, '⬆', 'Jump')}
        <div class="sh-row">${btn('sh-l', L, '◀', 'Move left')}${btn('sh-blk', B, '🛡', 'Block')}${btn('sh-r', R, '▶', 'Move right')}</div>
      </div>
      <div class="sh-pad sh-right">
        <div class="sh-row">${btn('sh-heavy', P | K, '💥', 'Heavy strike')}${btn('sh-spec', S, '⚡', 'Tide wave special')}</div>
        <div class="sh-row">${btn('sh-p', P, '👊', 'Punch')}${btn('sh-k', K, '🦶', 'Kick')}</div>
      </div></div>`;
    this.btns = [...this.controls.querySelectorAll('.sh-b')];
    this.specBtn = this.controls.querySelector('.sh-spec');
    const held = new Map();
    for (const b of this.btns) {
      const bits = Number(b.dataset.m);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { b.setPointerCapture?.(e.pointerId); } catch { /* not capturable (synthetic or ended pointer) */ }
        held.set(e.pointerId, bits);
        b.classList.add('down');
        this.touch |= bits; this.push();
      });
      const up = (e) => {
        if (!held.has(e.pointerId)) return;
        held.delete(e.pointerId);
        b.classList.remove('down');
        this.touch &= ~bits;
        for (const v of held.values()) this.touch |= v; // another finger may still hold an overlapping bit
        this.push();
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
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
    let mask = (this.touch | this.keys) & 127;
    // a tap pressed and let go inside one tick (e.g. during hit-stop) would never be seen by the fight:
    // keep the freshly pressed bits down until the next tick, then let go
    const fresh = mask & ~sim.mask;
    if (fresh) { this.freshBits = fresh; this.freshTick = sim.tick; }
    const lost = sim.mask & ~mask & (this.freshBits || 0);
    if (lost && sim.tick === this.freshTick) { mask |= lost; this.redo = true; }
    const before = sim.log.length;
    sim.input(sim.tick, mask);
    if (sim.log.length !== before) this.hooks.onChange?.(sim);
  }

  paused() { return !!document.querySelector('.modal.open') || document.hidden; }

  // ------------------------------------------------------------ camera helpers
  cx(x) { return (x - (this.cam.x - this.cam.w / 2)) * this.k; }
  cy(y) { return this.gy - y * this.k; }

  // ------------------------------------------------------------ events → sound / sparks
  /** In-fight coaching: each tip shows a couple of times, and never again once you've pulled the move off. */
  coach(key, text) {
    const KEY = 'tidepop.st.coach';
    let c; try { c = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { c = {}; }
    if (text === null) { if (c[key] !== 99) { c[key] = 99; try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ } } return; }
    const now = performance.now();
    if ((c[key] || 0) >= 2 || (this.coachMsg && now - this.coachMsg.t0 < 4000) || now - (this.coachAt?.[key] || -1e9) < 20000) return;
    c[key] = (c[key] || 0) + 1;
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ }
    (this.coachAt ||= {})[key] = now;
    this.coachMsg = { text, t0: now, dur: 2600 };
  }

  handle(e) {
    const f = this.sim.f;
    // coaching for the moves people miss
    if (e.t === 'hit' && e.side === 1) {
      if (e.chain >= 2) this.coach('chain', null);
      else if (e.mv === 'jab' || e.mv === 'kick') this.coach('chain', 'It landed – tap 👊 or 🦶 again NOW for a string!');
      if (e.mv === 'throw') this.coach('throw', null);
    }
    if (e.t === 'parry' && e.side === 0) this.coach('parry', null);
    if (e.t === 'block' && e.side === 0 && (e.mv === 'heavy' || e.mv === 'kick')) this.coach('parry', 'Tap 🛡 just as a hit lands to PARRY – they reel open!');
    if (e.t === 'block' && e.side === 1 && Math.abs(f[0].x - f[1].x) < 150) this.coach('throw', 'They\'re blocking – hold ▶ toward them + 👊 to THROW through it');
    const sx = this.cx(e.x ?? 0), sy = e.y !== undefined ? this.cy(e.y) : this.gy;
    switch (e.t) {
      case 'round': this.banners.push({ text: `ROUND ${e.round}`, sub: `${e.bot.icon} ${e.bot.name}`, t0: performance.now(), dur: 1500, col: '#ffe27a' }); sfx.shuffle(); break;
      case 'fight': this.banners.push({ text: 'FIGHT!', t0: performance.now(), dur: 900, col: '#ff6b6b', big: true }); sfx.fanfare(2); break;
      case 'swing': e.mv === 'wave' ? sfx.zap() : e.mv === 'heavy' || e.mv === 'throw' ? sfx.swap() : sfx.tap(); if (e.mv === 'wave') this.waves.push({ side: e.side, t0: performance.now(), x: f[e.side].x, face: f[e.side].face }); break;
      case 'jump': sfx.chessMove(); break;
      case 'land': if (e.heavy) { this.shake.kick(0.5); sfx.chessCapture(); this.fx.burst(this.cx(e.x), this.gy, ['#8d83b8', '#4a4570'], 10, 140); } break;
      case 'hit': {
        const big = e.kd || e.dmg >= 9;
        this.fx.burst(sx, sy, e.side === 1 ? ['#fff', '#ffe27a', '#ff8a3d'] : ['#fff', '#ff6b6b', '#ff3b3b'], big ? 26 : 14, big ? 360 : 240);
        this.shake.kick(this.reduced ? 0 : big ? 0.9 : 0.35);
        this.flash = Math.max(this.flash, big ? 0.35 : 0.12);
        this.hitStop = big ? 70 : 35;
        this.texts.push({ x: sx + (Math.random() - 0.5) * 20, y: sy - 20, text: `${Math.round(e.dmg)}`, t0: performance.now(), dur: 700, col: e.side === 1 ? '#ffe27a' : '#ff7b7b', size: big ? 26 : 20 });
        if (e.mv === 'throw') this.banners.push({ text: e.side === 1 ? 'THROW!' : 'THROWN!', t0: performance.now(), dur: 800, col: e.side === 1 ? '#7cff9b' : '#ff6b6b' });
        else if (e.chain >= 2 && e.side === 1) this.texts.push({ x: sx, y: sy - 60, text: e.chain >= 3 ? 'STRING ×3!' : 'STRING ×2', t0: performance.now(), dur: 800, col: '#9fe3ff', size: e.chain >= 3 ? 26 : 21 });
        if (e.combo >= 2 && e.side === 1) this.texts.push({ x: this.W * 0.2, y: this.H * 0.3 + e.combo * 4, text: `${e.combo} HIT COMBO!`, t0: performance.now(), dur: 900, col: '#ffd45e', size: 22 + Math.min(e.combo, 6) * 2, fixed: true });
        big ? sfx.boom() : sfx.chessCapture();
        haptic(e.side === 0 ? (big ? [30, 20, 30] : 18) : 8);
        break;
      }
      case 'parry':
        this.guardFlash[e.side] = 1; this.flash = Math.max(this.flash, 0.3); this.hitStop = 90;
        this.fx.burst(sx, sy, ['#fff', '#9fe3ff', '#7cffcf'], 30, 380); this.fx.ring?.(sx, sy, '#9fe3ff', 60);
        this.banners.push({ text: e.side === 0 ? 'PARRY!' : 'PARRIED!', sub: e.side === 0 ? 'Punish them!' : '', t0: performance.now(), dur: 850, col: e.side === 0 ? '#9fe3ff' : '#ff6b6b' });
        sfx.special(); haptic(e.side === 0 ? [15, 30, 15] : 20);
        break;
      case 'block': this.guardFlash[e.side] = 1; this.fx.burst(sx, sy, ['#9fe3ff', '#fff'], 8, 160); sfx.tap(); haptic(6); break;
      case 'guardbreak': this.shake.kick(0.8); this.fx.burst(sx, sy, ['#fff', '#9fe3ff', '#ffe27a'], 28, 380); this.banners.push({ text: e.side === 0 ? 'GUARD BROKEN!' : 'GUARD BREAK!', t0: performance.now(), dur: 900, col: e.side === 0 ? '#ff6b6b' : '#7cff9b' }); sfx.bad(); haptic([30, 20, 30]); break;
      case 'ko': {
        this.flash = 0.6; this.shake.kick(this.reduced ? 0 : 1.2);
        this.banners.push({ text: e.how === 'time' ? 'TIME!' : 'K.O.!', sub: e.winner === 0 ? `+${e.gained}${e.perfect ? ' · PERFECT!' : e.style >= 40 ? ` · style +${e.style}` : ''}` : 'You lost the round', t0: performance.now(), dur: 2300, col: e.winner === 0 ? '#7cff9b' : '#ff6b6b', big: true });
        if (e.winner === 0) { sfx.win(); if (!this.reduced) this.fx.confetti(this.W, this.H, 60); } else sfx.lose();
        break;
      }
      case 'match': if (e.won) { this.banners.push({ text: 'VICTORY!', sub: `+${e.bonus} bonus`, t0: performance.now(), dur: 2000, col: '#ffd45e', big: true }); sfx.fanfare(Math.min(6, 3 + e.level)); } break;
      default: break;
    }
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    const dtMs = Math.min(100, now - this.prev);
    this.prev = now;
    const dt = dtMs / 1000;
    this.t += dt;
    const sim = this.sim;
    if (!this.paused() && !sim.over) {
      if (this.hitStop > 0) this.hitStop -= dtMs;
      else {
        this.acc += dtMs;
        let n = 0;
        while (this.acc >= STEP && n < 4 && !sim.over) { this.acc -= STEP; n++; sim.advance(sim.tick + 1); }
        if (this.acc > STEP * 4) this.acc = 0;
      }
      if (this.redo && sim.tick > this.freshTick) { this.redo = false; this.freshBits = 0; this.push(); }
    }
    const evs = sim.events.filter((e) => e.n >= this.nextN);
    if (evs.length) { this.nextN = evs[evs.length - 1].n + 1; for (const e of evs) this.handle(e); }
    if (sim.over && !this.overSent) { this.overSent = true; this.hooks.onChange?.(sim); setTimeout(() => !this.destroyed && this.hooks.onOver?.(sim), this.reduced ? 300 : 900); }
    const hk = `${sim.points}|${sim.level}|${sim.wins}|${sim.stats.combo}`;
    if (hk !== this.hk) { this.hk = hk; this.hooks.onChange?.(sim); }
    this.fx.update(dt);
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, W, H, dpr, sim } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const [a, b] = sim.f;
    // camera follows both fighters
    const mid = (a.x + b.x) / 2, want = clamp(Math.abs(a.x - b.x) + 460, 520, 960); // portrait + full screen: get in close
    this.cam.w = lerp(this.cam.w, want, 0.08);
    this.cam.x = lerp(this.cam.x, clamp(mid, this.cam.w / 2 - 130, ARENA - this.cam.w / 2 + 130), 0.15);
    this.k = W / this.cam.w;
    this.gy = H * 0.8;
    ctx.save();
    this.shake.apply(ctx, dt, 7);
    this.scene(ctx, now);
    // shadows, then back-to-front fighters (the one standing is drawn on top)
    for (const f of [a, b]) this.shadow(ctx, f);
    for (const wv of this.waves) this.drawWave(ctx, wv, now);
    this.waves = this.waves.filter((w) => now - w.t0 < 520);
    const order = a.st === 'atk' || b.st !== 'atk' ? [1, 0] : [0, 1];
    for (const i of order) this.fighter(ctx, sim.f[i], i, now, dt);
    this.fx.draw(ctx);
    ctx.restore();
    if (this.flash > 0.01) { ctx.fillStyle = `rgba(255,255,255,${this.flash})`; ctx.fillRect(0, 0, W, H); this.flash *= Math.exp(-dt * 9); }
    this.drawTexts(ctx, now);
    this.drawHud(ctx, now, dt);
    this.drawCoach(ctx, now);
    this.drawBanners(ctx, now);
    // the special button lights up when the meter is ready
    const ready = a.meter >= MOVES.wave.cost && sim.phase === 'fight';
    if (this.specBtn && this.specBtn.classList.contains('ready') !== ready) this.specBtn.classList.toggle('ready', ready);
  }

  scene(ctx, now) {
    const { W, H, k } = this;
    const g = ctx.createLinearGradient(0, 0, 0, this.gy);
    g.addColorStop(0, '#0b0d2e'); g.addColorStop(0.55, '#2b1b57'); g.addColorStop(1, '#5b2a6e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const par = (f) => -(this.cam.x - ARENA / 2) * k * f;
    // moon
    const mx = W * 0.72 + par(0.05), my = H * 0.2;
    const mg = ctx.createRadialGradient(mx, my, 6, mx, my, H * 0.22);
    mg.addColorStop(0, 'rgba(255,244,214,0.95)'); mg.addColorStop(0.18, 'rgba(255,230,170,0.55)'); mg.addColorStop(1, 'rgba(255,230,170,0)');
    ctx.fillStyle = mg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff6df'; ctx.beginPath(); ctx.arc(mx, my, H * 0.045, 0, Math.PI * 2); ctx.fill();
    // far temple silhouette
    ctx.fillStyle = 'rgba(12,8,36,0.85)';
    const tx = W * 0.5 + par(0.12);
    ctx.beginPath(); ctx.moveTo(tx - 150, this.gy); ctx.lineTo(tx - 150, this.gy - 70); ctx.lineTo(tx - 110, this.gy - 70); ctx.lineTo(tx - 90, this.gy - 120);
    ctx.lineTo(tx - 40, this.gy - 120); ctx.lineTo(tx - 20, this.gy - 170); ctx.lineTo(tx + 20, this.gy - 170); ctx.lineTo(tx + 40, this.gy - 120);
    ctx.lineTo(tx + 90, this.gy - 120); ctx.lineTo(tx + 110, this.gy - 70); ctx.lineTo(tx + 150, this.gy - 70); ctx.lineTo(tx + 150, this.gy); ctx.closePath(); ctx.fill();
    // lantern glow
    for (const lx of [tx - 118, tx + 118]) { const lg = ctx.createRadialGradient(lx, this.gy - 52, 1, lx, this.gy - 52, 26); lg.addColorStop(0, 'rgba(255,190,90,0.9)'); lg.addColorStop(1, 'rgba(255,190,90,0)'); ctx.fillStyle = lg; ctx.fillRect(lx - 30, this.gy - 90, 60, 80); }
    // swaying kelp
    ctx.lineCap = 'round';
    for (const kl of this.kelp) {
      const x = ((kl.x * 1.6 - 0.3) * W) + par(0.3), h = kl.h * H;
      ctx.strokeStyle = 'rgba(10,40,60,0.8)'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(x, this.gy);
      ctx.bezierCurveTo(x + Math.sin(this.t * 0.9 + kl.p) * 16, this.gy - h * 0.4, x - Math.sin(this.t * 0.7 + kl.p) * 18, this.gy - h * 0.7, x + Math.sin(this.t + kl.p) * 12, this.gy - h); ctx.stroke();
    }
    // god-rays
    ctx.save(); ctx.globalAlpha = 0.06; ctx.fillStyle = '#cfe8ff';
    for (let i = 0; i < 4; i++) { const x = W * (0.15 + i * 0.26) + Math.sin(this.t * 0.3 + i) * 12; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 50, 0); ctx.lineTo(x + 20 - i * 40, this.gy); ctx.lineTo(x - 70 - i * 40, this.gy); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    // floor
    const fg = ctx.createLinearGradient(0, this.gy, 0, H);
    fg.addColorStop(0, '#2c2150'); fg.addColorStop(1, '#0d0a22');
    ctx.fillStyle = fg; ctx.fillRect(0, this.gy, W, H - this.gy);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(0, this.gy, W, 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1;
    const off = -(this.cam.x - this.cam.w / 2) * k;
    for (let i = -2; i < 14; i++) { const x = off + i * 90 * k; ctx.beginPath(); ctx.moveTo(x, this.gy); ctx.lineTo(x + (x - W / 2) * 0.5, H); ctx.stroke(); }
    // arena walls glow
    for (const wx of [50, ARENA - 50]) { const sx = this.cx(wx); if (sx > -20 && sx < W + 20) { const wg = ctx.createLinearGradient(sx - 24, 0, sx + 24, 0); wg.addColorStop(0, 'rgba(120,200,255,0)'); wg.addColorStop(0.5, 'rgba(120,200,255,0.18)'); wg.addColorStop(1, 'rgba(120,200,255,0)'); ctx.fillStyle = wg; ctx.fillRect(sx - 24, 0, 48, this.gy); } }
    // drifting bubbles
    ctx.fillStyle = 'rgba(200,230,255,0.3)';
    for (const bb of this.bubbles) { bb.y -= bb.s * 0.016; if (bb.y < -0.05) { bb.y = 1.05; bb.x = Math.random(); } ctx.beginPath(); ctx.arc(bb.x * W, bb.y * this.gy, bb.r, 0, Math.PI * 2); ctx.fill(); }
  }

  shadow(ctx, f) {
    const sx = this.cx(f.x), s = clamp(1 - f.y / 260, 0.35, 1);
    ctx.fillStyle = `rgba(0,0,0,${0.35 * s})`; ctx.beginPath(); ctx.ellipse(sx, this.gy + 4, 46 * this.k * s, 9 * this.k * s, 0, 0, Math.PI * 2); ctx.fill();
  }

  /** The Tide Wave: a crescent of water racing out from the caster. */
  drawWave(ctx, wv, now) {
    const t = clamp((now - wv.t0) / 520, 0, 1);
    const reach = MOVES.wave.reach * ease.outCubic(t);
    ctx.save(); ctx.globalAlpha = 1 - t * 0.8; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const x = this.cx(wv.x + wv.face * (reach - i * 34 + 40)), y = this.cy(95), h = (70 - i * 14) * this.k;
      ctx.strokeStyle = i === 0 ? '#e6fbff' : '#5ad0ff'; ctx.lineWidth = (10 - i * 3) * this.k;
      ctx.beginPath(); ctx.arc(x - wv.face * h * 0.55, y, h, wv.face > 0 ? -1.05 : Math.PI - 1.05, wv.face > 0 ? 1.05 : Math.PI + 1.05); ctx.stroke();
    }
    ctx.restore();
  }

  targetPose(f, i) {
    let name = 'idle', e = 0;
    switch (f.st) {
      case 'block': name = 'block'; break;
      case 'air': name = 'air'; break;
      case 'hit': name = 'hit'; break;
      case 'walk': name = 'idle'; break;
      case 'atk': {
        const m = f.mv;
        if (m.air) { name = 'airk'; break; }
        name = this.sim.f[i].name; // jab | kick | heavy | wave
        const p = f.f;
        e = p < m.su ? ease.outCubic(p / Math.max(1, m.su)) : p < m.su + m.ac ? 1 : 1 - (p - m.su - m.ac) / Math.max(1, m.rc);
        return mix(POSES.idle, POSES[name] || POSES.jab, clamp(e, 0, 1));
      }
      default: break;
    }
    return POSES[name];
  }

  fighter(ctx, f, i, now, dt) {
    const bot = this.sim.bot;
    const col = i === 0 ? PLAYER_COL : bot.color;
    const pose = this.pose[i];
    let tgt = this.targetPose(f, i);
    const walking = f.st === 'walk';
    if (walking) {
      const ph = f.x * 0.075;
      tgt = { ...tgt, fl: [0.38 + Math.sin(ph) * 0.55, -0.4 - Math.max(0, Math.sin(ph)) * 0.5], bl: [-0.42 - Math.sin(ph) * 0.55, -0.2 - Math.max(0, -Math.sin(ph)) * 0.5] };
    }
    lerpPose(pose, tgt, f.st === 'atk' ? 0.7 : 0.32);
    const down = f.st === 'down' || f.st === 'ko';
    this.fall[i] = lerp(this.fall[i], down ? 1 : 0, down ? 0.22 : 0.18);
    this.guardFlash[i] *= 0.9;
    const sc = (i === 1 ? 1 + this.sim.level * 0.025 : 1) * this.k;
    const face = f.face;
    const bob = f.st === 'idle' || f.st === 'block' ? Math.sin(this.t * 5 + i) * 1.6 : 0;
    const hip = seg.hip - pose.crouch + bob;
    ctx.save();
    ctx.translate(this.cx(f.x), this.cy(f.y));
    ctx.scale(face * sc, sc);
    if (this.fall[i] > 0.01) {
      // topple backwards around the hip, then lie on the floor
      ctx.translate(0, -hip);
      ctx.rotate(-this.fall[i] * 1.5);
      ctx.translate(0, hip - this.fall[i] * (hip - 16));
    }
    const lean = pose.lean;
    const hx = 0, hy = -hip;
    const sh = [hx + Math.sin(lean) * seg.torso, hy - Math.cos(lean) * seg.torso];
    const head = [sh[0] + Math.sin(lean) * 12, sh[1] - Math.cos(lean) * 12];
    const limb = (x, y, a, w, u, l) => {
      const ex = x + Math.sin(a[0]) * u, ey = y + Math.cos(a[0]) * u;
      const t2 = a[0] + a[1];
      return [[x, y], [ex, ey], [ex + Math.sin(t2) * l, ey + Math.cos(t2) * l]];
    };
    const parts = [
      limb(hx - 3, hy, pose.bl, 0, seg.ul, seg.ll), limb(hx + 3, hy, pose.fl, 0, seg.ul, seg.ll),
      limb(sh[0] - 3, sh[1] + 6, pose.ba, 0, seg.ua, seg.la), limb(sh[0] + 3, sh[1] + 6, pose.fa, 0, seg.ua, seg.la),
    ];
    const widths = [17, 18, 13, 14];
    const pass = (colour, extra) => {
      ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      parts.forEach((p, n) => { ctx.lineWidth = widths[n] + extra; ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); ctx.lineTo(p[1][0], p[1][1]); ctx.lineTo(p[2][0], p[2][1]); ctx.stroke(); });
      ctx.lineWidth = 24 + extra; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(sh[0], sh[1]); ctx.stroke();
      ctx.beginPath(); ctx.arc(head[0], head[1], seg.head + extra / 2, 0, Math.PI * 2); ctx.fill();
    };
    // rim light first, then the dark silhouette on top
    ctx.shadowColor = col; ctx.shadowBlur = this.guardFlash[i] > 0.2 ? 26 : 10;
    pass(col, 5);
    ctx.shadowBlur = 0;
    pass(f.st === 'hit' && f.stun % 4 < 2 ? '#fff' : '#0a0a18', 0);
    // headband tails
    ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.lineCap = 'round';
    const wob = Math.sin(this.t * 9 + i) * 5 - (f.vx * 0.6);
    ctx.beginPath(); ctx.moveTo(head[0] - 6, head[1] - 4); ctx.quadraticCurveTo(head[0] - 28, head[1] - 4 + wob, head[0] - 46, head[1] + 6 + wob * 1.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(head[0] - 6, head[1] - 1); ctx.quadraticCurveTo(head[0] - 24, head[1] + 8 - wob, head[0] - 40, head[1] + 18 - wob); ctx.stroke();
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(head[0] - 14, head[1] - 4); ctx.lineTo(head[0] + 14, head[1] - 4); ctx.stroke();
    // eyes
    ctx.fillStyle = f.st === 'hit' ? '#ff6b6b' : '#ffffff';
    ctx.fillRect(head[0] + 3, head[1] - 2, 8, 3);
    // block shield shimmer
    if (f.st === 'block' || this.guardFlash[i] > 0.1) {
      ctx.globalAlpha = 0.25 + this.guardFlash[i] * 0.6; ctx.strokeStyle = '#9fe3ff'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(hx + 28, hy - 40, 78, -1.0, 1.0); ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ HUD
  drawHud(ctx, now, dt) {
    const { W, sim } = this;
    const [a, b] = sim.f;
    const bw = (W - 30 - 64) / 2, y = Math.max(52, (this.T || 0) + 22), h = 15;
    const bar = (x, dir, f, i, col, name, icon) => {
      this.hpShown[i] = this.hpShown[i] > f.hp ? Math.max(f.hp, this.hpShown[i] - dt * 40) : f.hp;
      ctx.save();
      const bx = dir > 0 ? x : x + bw;
      // frame
      ctx.fillStyle = 'rgba(10,8,30,0.75)'; roundRect(ctx, x - 2, y - 2, bw + 4, h + 4, 8); ctx.fill();
      const full = f.max;
      ctx.save(); roundRect(ctx, x, y, bw, h, 6); ctx.clip();
      ctx.fillStyle = '#fff'; const lag = clamp(this.hpShown[i] / full, 0, 1) * bw; dir > 0 ? ctx.fillRect(x, y, lag, h) : ctx.fillRect(x + bw - lag, y, lag, h);
      const frac = clamp(f.hp / full, 0, 1);
      const gr = ctx.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, frac > 0.3 ? '#9bff9b' : '#ff9b9b'); gr.addColorStop(1, frac > 0.3 ? '#2ecc71' : '#e53935');
      ctx.fillStyle = gr; dir > 0 ? ctx.fillRect(x, y, bw * frac, h) : ctx.fillRect(x + bw - bw * frac, y, bw * frac, h);
      ctx.restore();
      // meter + guard
      const my = y + h + 5;
      ctx.fillStyle = 'rgba(10,8,30,0.6)'; roundRect(ctx, x, my, bw, 10, 5); ctx.fill();
      const ready = f.meter >= MOVES.wave.cost;
      ctx.fillStyle = ready ? `hsl(${45 + Math.sin(now / 90) * 8},100%,60%)` : '#4aa8ff';
      roundRect(ctx, dir > 0 ? x : x + bw - bw * f.meter / 100, my, Math.max(0, bw * f.meter / 100), 10, 5); ctx.fill();
      // the half-way mark: Tide Wave is ready past it
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillRect(x + bw * (dir > 0 ? MOVES.wave.cost / 100 : 1 - MOVES.wave.cost / 100) - 1, my, 2, 10);
      const gy = my + 13;
      ctx.fillStyle = 'rgba(10,8,30,0.6)'; roundRect(ctx, x, gy, bw, 7, 3.5); ctx.fill();
      const low = f.guard < 30;
      ctx.fillStyle = low ? `rgba(255,107,107,${0.7 + 0.3 * Math.sin(now / 80)})` : 'rgba(159,227,255,0.9)';
      roundRect(ctx, dir > 0 ? x : x + bw - bw * f.guard / 100, gy, Math.max(0, bw * f.guard / 100), 7, 3.5); ctx.fill();
      ctx.font = `900 9px ${FONT}`; ctx.textBaseline = 'middle'; ctx.textAlign = dir > 0 ? 'left' : 'right';
      ctx.fillStyle = ready ? '#3a2400' : '#fff';
      ctx.fillText(ready ? '⚡ WAVE READY' : 'METER', dir > 0 ? x + 4 : x + bw - 4, my + 5.5);
      if (low && i === 0) { ctx.fillStyle = '#ff6b6b'; ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now / 80); ctx.font = `900 11px ${FONT}`; ctx.fillText('GUARD LOW – stop blocking!', x, gy + 16); ctx.globalAlpha = 1; }
      ctx.fillStyle = '#fff'; ctx.font = `900 12px ${FONT}`; ctx.textBaseline = 'alphabetic';
      ctx.textAlign = dir > 0 ? 'left' : 'right'; ctx.fillText(`${icon} ${name}`, bx, y - 6);
      ctx.restore();
    };
    bar(10, 1, a, 0, PLAYER_COL, 'You', '🥷');
    bar(W - 10 - bw, -1, b, 1, sim.bot.color, sim.bot.name.split(' ')[0], sim.bot.icon);
    // clock + round pips
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = `900 22px ${FONT}`; ctx.textBaseline = 'middle';
    const secs = Math.max(0, Math.ceil(sim.clock / TPS));
    ctx.fillStyle = secs <= 10 && sim.phase === 'fight' ? '#ff8a8a' : '#fff';
    ctx.fillText(String(secs), W / 2, y + 8);
    for (let i = 0; i < 2; i++) for (const [side, sx] of [[0, -1], [1, 1]]) {
      const won = sim.wins[side] > i;
      ctx.fillStyle = won ? (side === 0 ? PLAYER_COL : sim.bot.color) : 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.arc(W / 2 + sx * (14 + i * 13) + (sx > 0 ? 0 : 0), y + 30, 4.5, 0, Math.PI * 2); ctx.fill();
    }
    // opponent level
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = `800 10px ${FONT}`; ctx.fillText(`FIGHTER ${sim.level + 1}/8`, W / 2, y + 46);
    ctx.textBaseline = 'alphabetic';
  }

  drawTexts(ctx, now) {
    this.texts = this.texts.filter((t) => now - t.t0 < t.dur);
    for (const t of this.texts) {
      const p = (now - t.t0) / t.dur;
      ctx.save(); ctx.globalAlpha = 1 - p * p; ctx.textAlign = t.fixed ? 'left' : 'center';
      const y = t.y - (t.fixed ? 0 : p * 50);
      ctx.font = `900 ${t.size * (p < 0.15 ? 0.7 + p * 2 : 1)}px ${FONT}`;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(t.text, t.x, y);
      ctx.fillStyle = t.col; ctx.fillText(t.text, t.x, y);
      ctx.restore();
    }
  }

  drawCoach(ctx, now) {
    const c = this.coachMsg;
    if (!c) return;
    const t = (now - c.t0) / c.dur;
    if (t > 1) { this.coachMsg = null; return; }
    const a = t < 0.08 ? t / 0.08 : t > 0.85 ? (1 - t) / 0.15 : 1;
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = `800 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = Math.min(this.W - 20, ctx.measureText(c.text).width + 28), y = this.H * 0.55;
    ctx.fillStyle = 'rgba(8,20,48,0.88)'; roundRect(ctx, this.W / 2 - w / 2, y - 16, w, 32, 16); ctx.fill();
    ctx.strokeStyle = '#9fe3ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; fitText(ctx, '💡 ' + c.text, this.W / 2, y + 1, w - 20, 13, `800 {s}px ${FONT}`);
    ctx.restore();
  }

  drawBanners(ctx, now) {
    this.banners = this.banners.filter((b) => now - b.t0 < b.dur);
    const b = this.banners[0];
    if (!b) return;
    const t = (now - b.t0) / b.dur, a = t < 0.1 ? t / 0.1 : t > 0.82 ? (1 - t) / 0.18 : 1;
    const s = t < 0.16 ? ease.outBack(t / 0.16) : 1;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.W / 2, this.H * 0.38); ctx.scale(s, s);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const size = b.big ? clamp(this.W * 0.19, 44, 80) : clamp(this.W * 0.11, 30, 46);
    ctx.font = `900 ${size}px ${FONT}`; ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(8,4,30,0.85)'; ctx.lineJoin = 'round';
    ctx.strokeText(b.text, 0, 0); ctx.fillStyle = b.col; ctx.fillText(b.text, 0, 0);
    if (b.sub) { ctx.font = `800 ${clamp(this.W * 0.045, 15, 20)}px ${FONT}`; ctx.lineWidth = 5; ctx.strokeText(b.sub, 0, size * 0.62); ctx.fillStyle = '#fff'; ctx.fillText(b.sub, 0, size * 0.62); }
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: String(sim.points), big: true },
    { label: 'Ladder', value: `🪜 ${Math.min(sim.level + 1, 8)}/8` },
    { label: 'Opponent', value: `${sim.bot.icon} ${sim.bot.name.split(' ')[0]}` },
    { label: 'Rounds', value: `${sim.wins[0]}–${sim.wins[1]}` },
  ];
}

export const HOW = `<div class="tip">🥷 <b>Best of 3 rounds</b> against eight sea fighters, each tougher than the last. Lose a match and the run ends.</div>
<div class="tip">◀ ▶ move · ⬆ jump · 🛡 <b>hold to block</b> (blocking drains your guard – an empty guard is a guard break!) · 👊 quick jab · 🦶 longer kick · 💥 heavy strike (knocks down).</div>
<div class="tip">⚡ Landing and taking hits fills your meter. At half full, <b>Tide Wave</b> hits from far away and knocks down. It glows when ready.</div>
<div class="tip">🔗 <b>Strings:</b> when a 👊 or 🦶 lands, tap again right away to chain it – 👊 👊 🦶 is a 3-hit string. It only works on a hit, so don't just mash: the fighters learn a move you keep repeating.</div>
<div class="tip">✨ <b>Parry:</b> tap 🛡 just as a hit arrives – no damage, and they reel open. <b>Throw:</b> hold ▶ toward them and 👊 up close – it goes straight through a block.</div>
<div class="tip">🏅 Rounds pay for health left and time, plus <b>style</b>: strings, parries, throws and using lots of different moves. Keyboard: arrows/WASD, J jab, K kick, L heavy, I wave, S block.</div>`;
