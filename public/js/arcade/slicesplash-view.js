// Slice Splash renderer + input: a sunlit reef, fruit tossed out of the water,
// a glowing blade that follows your finger, fruit that burst into juicy halves,
// combo text, frenzy and freeze moods, and screen-shaking puffer-bombs.
import { TPS, W, H, FRUIT, MAX_STEP, LIVES } from './slicesplash.js';
import { Particles, Shake, ease, roundRect, fitCanvas, clamp, lerp } from './fx.js';
import { sfx, haptic } from '../audio.js';

const FONT = "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif";
const JUICE = ['#ff3b4e', '#ff9a1f', '#ff3b4e', '#ffd23f', '#ff3b6e', '#ffe14d', '#8fe04a', '#ffe94d', '#9b4dff', '#ffb42e'];

export default class SliceSplashView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.halves = [];     // sliced halves in flight
    this.splats = [];     // juice stains on the "glass"
    this.trail = [];      // blade points { x, y, t }
    this.texts = [];
    this.nextN = 0;
    this.t = 0;           // fractional tick
    this.destroyed = false;
    this.overSent = false;
    this.down = false;
    this.last = null;     // last pointer point in world units
    this.flash = 0; this.flashColour = '#ff0000';
    this.bubbles = Array.from({ length: 18 }, (_, i) => ({ x: Math.random(), y: Math.random(), r: 2 + Math.random() * 6, s: 0.02 + Math.random() * 0.05 }));
    this.heartPop = 0;
    this.banner = null;
    controls.innerHTML = '';
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.pointerDown(e);
    this.onMove = (e) => this.pointerMove(e);
    this.onUp = () => { this.down = false; this.last = null; };
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    canvas.style.touchAction = 'none';
    this.prev = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.banner = { text: 'Slice the fruit!', sub: 'Swipe fast · avoid 🐡', t0: performance.now(), dur: 1800 };
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }

  resize() {
    const { W: cw, H: ch, dpr } = fitCanvas(this.canvas);
    this.cw = cw; this.ch = ch; this.dpr = dpr;
    this.k = Math.min(cw / W, ch / H);
    this.ox = (cw - W * this.k) / 2;
    this.oy = ch - H * this.k;
  }

  toWorld(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.ox) / this.k, y: (e.clientY - r.top - this.oy) / this.k };
  }

  // ------------------------------------------------------------ input
  paused() { return !!document.querySelector('.modal.open'); }

  pointerDown(e) {
    if (this.sim.over || this.paused()) return;
    this.down = true;
    this.canvas.setPointerCapture?.(e.pointerId);
    const p = this.toWorld(e);
    this.last = p;
    this.fresh = true;
    this.trail = [{ ...p, t: performance.now() }];
  }

  pointerMove(e) {
    if (!this.down || this.sim.over || this.paused()) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) this.addPoint(this.toWorld(ev));
  }

  addPoint(p) {
    const sim = this.sim, last = this.last;
    if (!last) { this.last = p; return; }
    let dx = p.x - last.x, dy = p.y - last.y;
    const len = Math.hypot(dx, dy);
    if (len < 4) return;
    // bring the sim up to "now", then slice; a segment can't be longer than a finger can move
    sim.advance(Math.floor(this.t));
    const dt = Math.max(1, sim.tick - (sim.lastStroke < 0 ? sim.tick - 1 : sim.lastStroke));
    const cap = MAX_STEP * dt;
    if (len > cap) { dx *= cap / len; dy *= cap / len; }
    const to = { x: last.x + dx, y: last.y + dy };
    const res = sim.swipeSeg(sim.tick, last.x, last.y, to.x, to.y, this.fresh ? 1 : 0);
    if (res.ok) { this.fresh = false; this.last = to; this.trail.push({ ...to, t: performance.now() }); if (this.trail.length > 40) this.trail.shift(); }
    else { this.fresh = true; this.last = p; } // couldn't continue: start a new swipe from here
  }

  // ------------------------------------------------------------ events
  handleEvents() {
    const sim = this.sim;
    const evs = sim.events.filter((e) => e.n >= this.nextN);
    if (!evs.length) return;
    this.nextN = evs[evs.length - 1].n + 1;
    for (const e of evs) {
      const p = this.toScreen(e.x, e.y);
      if (e.t === 'slice') {
        const colour = e.kind === 'gold' ? '#ffd23f' : JUICE[e.variant] || '#ff3b4e';
        const ang = Math.atan2(e.ay, e.ax);
        for (const side of [-1, 1]) {
          this.halves.push({ x: e.x, y: e.y, vx: Math.cos(ang + Math.PI / 2) * side * 6 + (Math.random() - 0.5), vy: Math.sin(ang + Math.PI / 2) * side * 4 - 6, rot: e.rot, spin: side * (0.06 + Math.random() * 0.08), side, ang, variant: e.variant, kind: e.kind, r: e.r, life: 0 });
        }
        this.fx.burst(p.x, p.y, [colour, '#fff', colour], this.reduced ? 6 : 18, 220);
        if (!this.reduced) this.splats.push({ x: p.x, y: p.y, r: 10 + Math.random() * 12, c: colour, a: 0.4, rot: ang });
        const pitch = Math.min(12, e.k - 1);
        sfx.match(1 + pitch);
        haptic(8);
        this.texts.push({ x: p.x, y: p.y - 10, s: e.combo ? `×${e.k} COMBO +${e.gain}` : `+${e.gain}`, c: e.kind === 'gold' ? '#ffd23f' : e.combo ? '#7cffcf' : '#fff', t0: performance.now(), big: !!e.combo });
        if (e.k >= 3) { this.shake.kick(0.2 + Math.min(0.4, e.k * 0.05)); if (e.k === 3 || e.k === 5) sfx.fanfare(Math.min(6, e.k)); }
      } else if (e.t === 'bomb') {
        this.flash = 1; this.flashColour = '#ff2d2d';
        this.shake.kick(1);
        this.fx.burst(p.x, p.y, ['#ff6b00', '#ffd23f', '#222', '#ff2d2d'], 40, 420);
        this.fx.ring(p.x, p.y, '#ff8a00', 60);
        sfx.boom(); haptic([50, 40, 80]);
        this.banner = { text: '💥 Puffer-bomb! -1 ❤️', t0: performance.now(), dur: 1100 };
        this.heartPop = 1;
      } else if (e.t === 'miss') {
        sfx.bad(); haptic(20);
        const x = clamp(p.x, 30, this.cw - 30);
        this.texts.push({ x, y: this.ch - 40, s: 'MISS -1 ❤️', c: '#ff8f8f', t0: performance.now(), big: true });
        this.heartPop = 1;
        this.flash = 0.5; this.flashColour = '#ff4d4d';
      } else if (e.t === 'freeze') {
        sfx.special(); this.banner = { text: '❄️ FREEZE! Slow motion', t0: performance.now(), dur: 1300 };
        this.fx.burst(p.x, p.y, ['#aeeaff', '#fff'], 30, 260);
      } else if (e.t === 'frenzy') {
        sfx.fanfare(5); this.banner = { text: '⚡ FRENZY! Double points', t0: performance.now(), dur: 1500 };
        if (!this.reduced) this.fx.confetti(this.cw, this.ch, 80);
      } else if (e.t === 'life') {
        sfx.coin(); this.banner = { text: '❤️ Extra heart!', t0: performance.now(), dur: 1100 }; this.heartPop = 1;
      } else if (e.t === 'over') {
        sfx.lose();
      }
    }
    this.hooks.onChange?.(this.sim);
  }

  toScreen(x, y) { return { x: this.ox + x * this.k, y: this.oy + y * this.k }; }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    const dt = Math.min(0.05, (now - this.prev) / 1000);
    this.prev = now;
    const sim = this.sim;
    if (!sim.over && !this.paused()) {
      this.t += dt * TPS;
      sim.advance(Math.floor(this.t));
    }
    this.handleEvents();
    if (sim.over && !this.overSent) {
      this.overSent = true;
      setTimeout(() => !this.destroyed && this.hooks.onOver?.(sim), this.reduced ? 300 : 1100);
    }
    // physics of the halves
    for (const h of this.halves) { h.life += dt; const k = sim.frozen ? 0.32 : 1; h.vy += 0.5 * k * dt * TPS; h.x += h.vx * k * dt * TPS; h.y += h.vy * k * dt * TPS; h.rot += h.spin * k * dt * TPS; }
    this.halves = this.halves.filter((h) => h.y < H + 200 && h.life < 4);
    for (const s of this.splats) s.a -= dt * 0.08;
    this.splats = this.splats.filter((s) => s.a > 0);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.heartPop = Math.max(0, this.heartPop - dt * 2.5);
    this.fx.update(dt);
    this.draw(now, dt);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ drawing
  draw(now, dt) {
    const { ctx, cw, ch, dpr } = this, sim = this.sim;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    this.shake.apply(ctx, dt, 12);
    this.drawBackground(ctx, now);
    // juice stains
    for (const s of this.splats) {
      ctx.save(); ctx.globalAlpha = Math.min(0.5, s.a); ctx.translate(s.x, s.y); ctx.rotate(s.rot); ctx.fillStyle = s.c;
      ctx.beginPath(); ctx.ellipse(0, 0, s.r * 1.2, s.r * 0.7, 0, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(Math.cos(i * 1.1) * s.r * 1.6, Math.sin(i * 2.3) * s.r, s.r * 0.18, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
    // items
    for (const it of sim.items) {
      if (it.sliced) continue;
      this.drawItem(ctx, it, now);
    }
    // halves
    for (const h of this.halves) this.drawHalf(ctx, h);
    this.drawBlade(ctx, now);
    this.fx.draw(ctx);
    // mood overlays
    if (sim.frozen) { const g = ctx.createRadialGradient(cw / 2, ch / 2, ch * 0.25, cw / 2, ch / 2, ch * 0.75); g.addColorStop(0, 'rgba(120,200,255,0)'); g.addColorStop(1, 'rgba(120,200,255,0.45)'); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch); }
    if (sim.frenzy) { const p = 0.5 + 0.5 * Math.sin(now / 90); const g = ctx.createRadialGradient(cw / 2, ch / 2, ch * 0.3, cw / 2, ch / 2, ch * 0.8); g.addColorStop(0, 'rgba(255,200,0,0)'); g.addColorStop(1, `rgba(255,190,0,${0.3 + p * 0.2})`); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch); }
    if (this.flash > 0) { ctx.globalAlpha = this.flash * 0.5; ctx.fillStyle = this.flashColour; ctx.fillRect(0, 0, cw, ch); ctx.globalAlpha = 1; }
    this.drawTexts(ctx, now);
    this.drawHud(ctx, now);
    this.drawBanner(ctx, now);
    ctx.restore();
  }

  drawBackground(ctx, now) {
    const { cw, ch } = this;
    const g = ctx.createLinearGradient(0, 0, 0, ch);
    g.addColorStop(0, '#5fd0ff'); g.addColorStop(0.45, '#1b86c9'); g.addColorStop(1, '#0a2f6e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    // light rays
    ctx.save(); ctx.globalAlpha = 0.09; ctx.fillStyle = '#fff';
    for (let i = 0; i < 5; i++) { const x = ((i * 0.27 + now / 90000) % 1.3 - 0.15) * cw; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 40, 0); ctx.lineTo(x - 90, ch); ctx.lineTo(x - 150, ch); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    for (const b of this.bubbles) { b.y -= b.s * 0.016; if (b.y < -0.05) { b.y = 1.05; b.x = Math.random(); } ctx.beginPath(); ctx.arc(b.x * cw, b.y * ch, b.r, 0, Math.PI * 2); ctx.fill(); }
    // seabed
    ctx.fillStyle = '#0a2a55'; ctx.beginPath(); ctx.moveTo(0, ch);
    for (let x = 0; x <= cw; x += 20) ctx.lineTo(x, ch - 16 - Math.sin(x / 40) * 7 - Math.sin(x / 15 + 1) * 3);
    ctx.lineTo(cw, ch); ctx.fill();
  }

  drawItem(ctx, it, now) {
    const p = this.toScreen(it.x, it.y), r = it.r * this.k;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(it.rot);
    ctx.fillStyle = 'rgba(0,20,50,0.25)'; ctx.beginPath(); ctx.ellipse(r * 0.15, r * 0.25, r, r * 0.9, 0, 0, Math.PI * 2); ctx.fill();
    if (it.kind === 'gold') { ctx.shadowColor = '#ffd23f'; ctx.shadowBlur = 24 + 8 * Math.sin(now / 120); }
    if (it.kind === 'ice') { ctx.shadowColor = '#aeeaff'; ctx.shadowBlur = 20; }
    if (it.kind === 'bomb') { ctx.shadowColor = '#ff2d2d'; ctx.shadowBlur = 14 + 8 * Math.sin(now / 90); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `${r * 2}px ${FONT}`;
    ctx.fillText(it.kind === 'bomb' ? '🐡' : it.kind === 'ice' ? '❄️' : FRUIT[it.variant], 0, r * 0.06);
    if (it.kind === 'gold') { ctx.shadowBlur = 0; ctx.font = `${r * 0.9}px ${FONT}`; ctx.fillText('✨', r * 0.6, -r * 0.6); }
    ctx.restore();
  }

  drawHalf(ctx, h) {
    const p = this.toScreen(h.x, h.y), r = h.r * this.k;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(h.rot);
    ctx.beginPath();
    // clip to one side of the slice line
    ctx.rect(h.side < 0 ? -r * 1.2 : 0, -r * 1.2, r * 1.2, r * 2.4); ctx.clip();
    ctx.globalAlpha = Math.min(1, 1.4 - h.life * 0.4);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `${r * 2}px ${FONT}`;
    ctx.fillText(FRUIT[h.variant], 0, r * 0.06);
    ctx.restore();
  }

  drawBlade(ctx, now) {
    const pts = this.trail.filter((p) => now - p.t < 220);
    this.trail = pts;
    if (pts.length < 2) return;
    const a = pts.map((p) => this.toScreen(p.x, p.y));
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 1; i < a.length; i++) {
      const age = (now - pts[i].t) / 220, f = 1 - age;
      ctx.strokeStyle = `rgba(160,235,255,${0.35 * f})`; ctx.lineWidth = 16 * f + 4;
      ctx.beginPath(); ctx.moveTo(a[i - 1].x, a[i - 1].y); ctx.lineTo(a[i].x, a[i].y); ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${0.95 * f})`; ctx.lineWidth = 6 * f + 1.2;
      ctx.beginPath(); ctx.moveTo(a[i - 1].x, a[i - 1].y); ctx.lineTo(a[i].x, a[i].y); ctx.stroke();
    }
    ctx.restore();
  }

  drawTexts(ctx, now) {
    this.texts = this.texts.filter((t) => now - t.t0 < 900);
    for (const t of this.texts) {
      const f = (now - t.t0) / 900, s = f < 0.15 ? ease.outBack(f / 0.15) : 1;
      ctx.save(); ctx.globalAlpha = f > 0.7 ? (1 - f) / 0.3 : 1;
      const x = clamp(t.x, 70, this.cw - 70);
      ctx.translate(x, t.y - f * 40); ctx.scale(s, s);
      ctx.font = `900 ${t.big ? 24 : 18}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,30,70,0.7)'; ctx.strokeText(t.s, 0, 0);
      ctx.fillStyle = t.c; ctx.fillText(t.s, 0, 0);
      ctx.restore();
    }
  }

  drawHud(ctx, now) {
    const sim = this.sim;
    // hearts, top-right (the pause button owns the top-left)
    const max = Math.max(LIVES, sim.lives);
    for (let i = 0; i < max; i++) {
      const x = this.cw - 22 - (max - 1 - i) * 28, y = 24;
      ctx.save(); ctx.translate(x, y);
      const on = i < sim.lives;
      if (this.heartPop > 0 && i === sim.lives) ctx.scale(1 + this.heartPop * 0.5, 1 + this.heartPop * 0.5);
      ctx.font = `22px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = on ? 1 : 0.25;
      ctx.fillText(on ? '❤️' : '🖤', 0, 0); ctx.restore();
    }
    // big score, top centre
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = `900 ${clamp(this.cw * 0.12, 34, 54)}px ${FONT}`; ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,30,70,0.6)'; ctx.fillStyle = '#fff';
    ctx.strokeText(String(sim.points), this.cw / 2, 8); ctx.fillText(String(sim.points), this.cw / 2, 8);
    ctx.restore();
  }

  drawBanner(ctx, now) {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / b.dur;
    if (t > 1) { this.banner = null; return; }
    const a = t < 0.1 ? t / 0.1 : t > 0.8 ? (1 - t) / 0.2 : 1, s = t < 0.15 ? ease.outBack(t / 0.15) : 1;
    ctx.save(); ctx.globalAlpha = a; ctx.translate(this.cw / 2, this.ch * 0.3); ctx.scale(s, s);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${clamp(this.cw * 0.07, 20, 30)}px ${FONT}`; ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,30,70,0.7)'; ctx.fillStyle = '#fff';
    ctx.strokeText(b.text, 0, 0); ctx.fillText(b.text, 0, 0);
    if (b.sub) { ctx.font = `800 15px ${FONT}`; ctx.lineWidth = 4; ctx.strokeText(b.sub, 0, 28); ctx.fillStyle = '#ffe9a8'; ctx.fillText(b.sub, 0, 28); }
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: String(sim.points), big: true },
    { label: 'Lives', value: '❤️'.repeat(Math.max(0, sim.lives)) || '💔' },
    { label: 'Sliced', value: String(sim.sliced) },
    { label: 'Best combo', value: `×${sim.bestCombo}` },
  ];
}

export const HOW = `<div class="tip">🍉 <b>Swipe</b> across the fruit to slice it. Slice several in one swipe for a <b>combo</b> – 3 or more pays extra!</div>
<div class="tip">❤️ Let a fruit fall and you lose a heart. Slice a <b>🐡 puffer-bomb</b> and you lose one too. Run out and it's over. Every 1,500 points earns a heart back.</div>
<div class="tip">❄️ <b>Ice</b> slows time for 4 seconds. ✨ A <b>golden fruit</b> starts a 6-second <b>FRENZY</b> – a flood of fruit worth double.</div>
<div class="tip">🔥 The waves get faster and trickier the longer you last. Keep your swipes fast and flowing!</div>`;
