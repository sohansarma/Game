// Bubble Wrap: the stress buster. An endless sheet of glossy bubbles – tap
// or swipe to pop them (swiping pops a whole row, very satisfying), each
// with a squish, a soft pop and a tiny buzz. Pop a sheet and a fresh one
// slides in. No score, no timer, nothing to lose. A breathing guide
// (4 seconds in, 4 out) can glow behind the sheet.
import { Particles, fitCanvas, clamp, ease } from './fx.js';
import { sfx, haptic } from '../audio.js';

const PALETTES = [
  ['#e1f5fe', '#81d4fa', '#0288d1'],
  ['#fce4ec', '#f48fb1', '#c2185b'],
  ['#e8f5e9', '#a5d6a7', '#388e3c'],
  ['#fff8e1', '#ffe082', '#ffa000'],
  ['#ede7f6', '#b39ddb', '#5e35b1'],
];
const CALM = ['Nice.', 'Breathe.', 'So satisfying.', 'Let it go.', 'Pop!', 'Ahh.', 'Smooth.', 'You\'ve got this.'];

export default class BubbleWrap {
  constructor({ canvas, controls, hooks, reducedMotion, pops = 0 }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.pops = pops;
    this.sheetNo = 0;
    this.breathe = false;
    this.destroyed = false;
    this.resize();
    this.newSheet(true);
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => { if (!this.destroyed) { this.resize(); this.layout(); } }); this.obs.observe(canvas); }
    this.onDown = (e) => { this.down = true; this.popAt(e); };
    this.onMove = (e) => { if (this.down) this.popAt(e); };
    this.onUp = () => { this.down = false; };
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.controls.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'breathe') { this.breathe = !this.breathe; this.breathT0 = performance.now(); this.renderControls(); }
      else if (a === 'new') { sfx.shuffle(); this.newSheet(); }
    };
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
    this.controls.onclick = null;
    this.hooks.onSave?.(this.pops);
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
  }

  newSheet(first) {
    this.sheetNo++;
    this.palette = PALETTES[(this.sheetNo - 1) % PALETTES.length];
    this.bubbles = [];
    this.cols = this.W < 420 ? 6 : 8;
    this.layoutCount();
    for (let i = 0; i < this.cols * this.rows; i++) this.bubbles.push({ popped: false, t: 0, rainbow: Math.random() < 0.03 });
    this.slide = first ? 1 : 0; // slides in from the right
    this.layout();
  }
  layoutCount() {
    const R = (this.W - 12) / (this.cols * 2 + 1);
    this.rows = Math.max(4, Math.floor(((this.H - 12) / R - 2) / 1.76) + 1);
  }
  layout() {
    this.R = Math.min((this.W - 12) / (this.cols * 2 + 1), (this.H - 12) / ((this.rows - 1) * 1.76 + 2));
    const w = this.R * 2 * this.cols + this.R, h = this.R * 2 * 0.88 * (this.rows - 1) + this.R * 2;
    this.x0 = (this.W - w) / 2 + this.R; this.y0 = (this.H - h) / 2 + this.R;
  }
  centre(i) {
    const r = Math.floor(i / this.cols), c = i % this.cols;
    return { x: this.x0 + c * this.R * 2 + (r % 2 ? this.R : 0), y: this.y0 + r * this.R * 2 * 0.88 };
  }

  popAt(e) {
    if (this.slide < 1) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    this.bubbles.forEach((b, i) => {
      if (b.popped) return;
      const c = this.centre(i);
      if ((x - c.x) ** 2 + (y - c.y) ** 2 > (this.R * 0.92) ** 2) return;
      b.popped = true; b.t = performance.now();
      this.pops++;
      sfx.match(1 + Math.floor(Math.random() * 3));
      haptic(8);
      if (b.rainbow) {
        sfx.rainbow();
        if (!this.reduced) this.fx.burst(c.x, c.y, undefined, 24, 220);
        this.fx.text(c.x, c.y - this.R, '🌈', '#fff', 26);
      } else if (!this.reduced) this.fx.bubbles(c.x, c.y, 4, this.R * 0.6);
      if (this.pops % 50 === 0) this.fx.text(this.W / 2, this.H * 0.18, `${this.pops} pops · ${CALM[(this.pops / 50) % CALM.length]}`, '#fff', 22);
    });
    if (this.bubbles.every((b) => b.popped)) {
      setTimeout(() => {
        if (this.destroyed) return;
        sfx.fanfare(2);
        if (!this.reduced) this.fx.confetti(this.W, this.H, 60);
        this.newSheet();
      }, 450);
    }
    this.renderControls();
  }

  renderControls() {
    const left = this.bubbles.filter((b) => !b.popped).length;
    const html = `<div class="bw-ctl">
      <button class="btn sm ${this.breathe ? 'green' : 'ghost'}" data-a="breathe">🌬️ ${this.breathe ? 'Stop' : 'Breathe'}</button>
      <span class="bw-count">🫧 <b>${this.pops.toLocaleString('en-US')}</b></span>
      <button class="btn sm ghost" data-a="new" ${left ? '' : 'disabled'}>🔄 New</button></div>`;
    if (html !== this.lastCtl) { this.controls.innerHTML = html; this.lastCtl = html; }
  }

  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.slide < 1) this.slide = Math.min(1, this.slide + dt * (this.reduced ? 99 : 2.2));
    this.fx.update(dt);
    this.draw(now);
  }

  draw(now) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (this.breathe) this.drawBreath(now);
    ctx.save();
    ctx.translate((1 - ease.outCubic(this.slide)) * W, 0);
    const [hi, mid, dark] = this.palette;
    this.bubbles.forEach((b, i) => {
      const { x, y } = this.centre(i);
      const R = this.R * 0.9;
      if (b.popped) {
        // a flat, crinkled dimple
        const u = clamp((now - b.t) / 180, 0, 1);
        const s = 1 - 0.25 * ease.outBack(u);
        ctx.fillStyle = 'rgba(255,255,255,0.13)';
        ctx.beginPath(); ctx.arc(x, y, R * s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let k = 0; k <= 6; k++) { const a = k * 1.047 + i; const rr = R * s * (k % 2 ? 0.5 : 0.75); const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr; if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
        ctx.stroke();
        return;
      }
      const wob = this.reduced ? 0 : Math.sin(now / 700 + i * 0.9) * 0.02;
      const g = ctx.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R);
      if (b.rainbow) { const hue = (now / 10 + i * 30) % 360; g.addColorStop(0, '#fff'); g.addColorStop(0.5, `hsl(${hue},90%,70%)`); g.addColorStop(1, `hsl(${(hue + 80) % 360},80%,45%)`); }
      else { g.addColorStop(0, hi); g.addColorStop(0.6, mid); g.addColorStop(1, dark); }
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, R * (1 + wob), 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath(); ctx.ellipse(x - R * 0.3, y - R * 0.42, R * 0.32, R * 0.14, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath(); ctx.arc(x + R * 0.38, y + R * 0.32, R * 0.07, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    if (this.breathe) {
      ctx.font = '800 20px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.fillStyle = '#fff';
      ctx.strokeText(this.breathLabel, W / 2, H / 2); ctx.fillText(this.breathLabel, W / 2, H / 2);
    }
    this.fx.draw(ctx);
  }

  /** 4 s in, 4 s out: a soft glow that swells and shrinks behind the sheet. */
  drawBreath(now) {
    const { ctx, W, H } = this;
    const t = ((now - this.breathT0) / 1000) % 8;
    const inhale = t < 4;
    const k = inhale ? ease.inOutCubic(t / 4) : 1 - ease.inOutCubic((t - 4) / 4);
    const r = Math.min(W, H) * (0.18 + 0.27 * k);
    const g = ctx.createRadialGradient(W / 2, H / 2, r * 0.2, W / 2, H / 2, r);
    g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2); ctx.fill();
    this.breathLabel = inhale ? 'Breathe in…' : 'Breathe out…';
  }
}
