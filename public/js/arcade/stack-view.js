import { pixelRatio } from '../perf.js';
// Reef Tower renderer + input.
import { WORLD_W, zoneAt } from './stack.js';
import { sfx, haptic } from '../audio.js';
import { load } from '../storage.js';

const STEP = 1000 / 60;
const SLAB_H = 9; // world units

export default class StackView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.acc = 0;
    this.last = performance.now();
    this.camY = 0;
    this.falling = [];
    this.flash = 0;
    this.ripples = [];
    this.bounce = 0;
    this.shake = 0;
    this.popup = null;
    this.floats = [];
    this.red = 0;
    this.topple = null;
    this.bestFloors = load().arcade?.stack?.bestFloors || 0;
    this.destroyed = false;
    this.overSent = false;
    controls.innerHTML = '<div class="small muted center">Tap (or press Space) to drop the slab</div>';
    this.resize(); // re-measure whenever the layout changes (controls rendering, rotation), not just on window resize
    if (typeof ResizeObserver !== 'undefined') { this.sizeObs = new ResizeObserver(() => { if (!this.destroyed) this.resize(); }); this.sizeObs.observe(this.canvas); }
    this.bind();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.unbind();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = pixelRatio(3);
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.k = rect.width / (WORLD_W + 34); // room for the slab's full swing (it turns 15 units past each edge)
    this.W = rect.width;
    this.H = rect.height;
  }

  bind() {
    const drop = (e) => {
      if (e?.type === 'keydown') {
        if (document.querySelector('.modal.open') || e.key !== ' ') return;
        e.preventDefault();
      }
      if (this.sim.over) return;
      const before = this.sim.score;
      const res = this.sim.drop();
      if (res.started) { sfx.tap(); return; }
      if (res.zone) this.popup = { text: `${res.zone.icon} ${res.zone.name}: ${res.zone.tip}`, t0: performance.now(), color: '#9ef0ff', zone: true };
      const gain = this.sim.score - before;
      if (res.miss) {
        sfx.boom(); haptic([40, 40, 80]);
        if (!this.reduced) this.shake = 1;
        this.red = 1;
        this.topple = performance.now();
        this.falling.push({ ...this.sim.cut, vy: 0.6, rot: 0, spin: this.sim.cur.dir * 0.02, hue: this.hue(this.sim.tower.length), slow: true });
      } else if (res.perfect) {
        sfx.match(Math.min(10, this.sim.streak + 1));
        if (this.sim.streak % 3 === 0) sfx.special();
        haptic(this.sim.streak % 3 === 0 ? [15, 30, 15] : 15);
        this.flash = 1;
        const top = this.sim.tower[this.sim.tower.length - 1];
        this.ripples.push({ x: top.x + top.w / 2, w: top.w, i: this.sim.tower.length - 1, t0: performance.now() });
        if (!this.reduced) this.bounce = 1;
      } else if (res.near) {
        sfx.swap();
        haptic(10);
        if (!this.popup || !this.popup.zone || performance.now() - this.popup.t0 > 1200) this.popup = { text: 'So close! Snapped on', t0: performance.now(), color: '#cfe8ff' };
      } else {
        sfx.place();
        haptic(8);
        if (this.sim.cut) this.falling.push({ ...this.sim.cut, vy: 0, rot: 0, spin: (this.sim.cut.x < this.sim.tower[this.sim.tower.length - 1].x ? -1 : 1) * 0.03, hue: this.hue(this.sim.tower.length - 1) });
      }
      if (!res.miss && gain > 0) {
        // score float, plus how early/late the tap was on anything short of perfect
        const top = this.sim.tower[this.sim.tower.length - 1];
        const ms = Math.round(Math.abs(this.sim.lastOff) * STEP);
        const timing = res.perfect || ms < 5 ? '' : ` · ${ms} ms ${this.sim.lastOff > 0 ? 'late' : 'early'}`;
        this.floats.push({ text: `+${gain}${timing}`, x: top.x + top.w / 2, i: this.sim.tower.length - 1, t0: performance.now(), gold: res.perfect });
      }
      this.hooks.onChange?.(this.sim);
    };
    const down = (e) => { e.preventDefault(); drop(e); };
    const resize = () => this.resize();
    this.canvas.addEventListener('pointerdown', down);
    window.addEventListener('keydown', drop);
    window.addEventListener('resize', resize);
    this.unbind = () => {
      this.canvas.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', drop);
      window.removeEventListener('resize', resize);
    };
  }

  hue(i) {
    return (190 + i * 9) % 360; // a smooth rainbow as the tower climbs
  }
  color(i, l = 62) {
    return `hsl(${this.hue(i)}, 72%, ${l}%)`;
  }

  loop(now) {
    if (this.destroyed) return;
    this.acc += Math.min(250, now - this.last);
    this.last = now;
    while (this.acc >= STEP) { this.acc -= STEP; this.sim.step(); }
    if (this.sim.over && !this.overSent) {
      this.overSent = true;
      // let the toppled slab tumble before the results card
      setTimeout(() => this.hooks.onOver?.(this.sim), this.topple && !this.reduced ? 1300 : 450);
    }
    this.draw(now);
    this.raf = requestAnimationFrame(this.loop);
  }

  // world y (floor index * SLAB_H, up is positive) -> screen
  sy(wy) {
    return this.H * 0.9 - (wy - this.camY) * this.k;
  }
  sx(wx) {
    return (wx + 17) * this.k;
  }

  draw(now) {
    const ctx = this.ctx, s = this.sim, k = this.k;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.shake > 0) {
      ctx.translate((Math.random() - 0.5) * 12 * this.shake, (Math.random() - 0.5) * 12 * this.shake);
      this.shake = Math.max(0, this.shake - 0.04);
    }
    // background shifts from sea -> surface -> sky -> space with height
    const h = s.tower.length;
    const t = Math.min(1, h / 60);
    const top = `hsl(${200 + t * 60}, ${70 - t * 40}%, ${55 - t * 45}%)`;
    const bottom = `hsl(${205 + t * 40}, 70%, ${35 - t * 25}%)`;
    const g = ctx.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    if (h > 40) { // stars
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.8, (h - 40) / 30)})`;
      for (let i = 0; i < 30; i++) ctx.fillRect((i * 97) % this.W, (i * 53) % (this.H * 0.7), 2, 2);
    }
    const target = Math.max(0, (h - 8) * SLAB_H);
    this.camY += (target - this.camY) * (this.reduced ? 1 : 0.08);
    // a little camera bounce on perfect drops
    const bob = this.bounce > 0 ? Math.sin(this.bounce * Math.PI) * 2.2 : 0;
    this.bounce = Math.max(0, this.bounce - 0.06);
    this.camY -= bob * 0.15;
    // your best height, as a dashed line to beat
    if (this.bestFloors > 0) {
      const by = this.sy((this.bestFloors + 1) * SLAB_H);
      if (by > -10 && by < this.H) {
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = s.floors >= this.bestFloors ? 'rgba(124,255,178,0.8)' : 'rgba(255,212,94,0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, by); ctx.lineTo(this.W, by); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '800 12px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(s.floors >= this.bestFloors ? '🏆 New best!' : `Best: ${this.bestFloors}`, 8, by - 3);
      }
    }
    // tower
    const first = Math.max(0, Math.floor(this.camY / SLAB_H) - 2);
    for (let i = first; i < h; i++) {
      const b = s.tower[i];
      this.slab(b.x, i * SLAB_H, b.w, i === 0 ? 38 : this.hue(i), i === h - 1 && this.flash > 0, false, i === 0);
    }
    // perfect ripples spread out from the slab
    this.ripples = this.ripples.filter((r) => now - r.t0 < 600);
    for (const r of this.ripples) {
      const t = (now - r.t0) / 600;
      ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - t)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(this.sx(r.x), this.sy(r.i * SLAB_H + SLAB_H / 2), (r.w / 2 + t * 30) * k, (SLAB_H / 2 + t * 8) * k, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // moving slab
    if (!s.over) this.slab(s.cur.x, h * SLAB_H, s.cur.w, this.hue(h), false, true);
    // falling cut pieces: a capped fall, so you can see them tumble away
    for (const f of this.falling) {
      const g = f.slow ? 0.12 : 0.22;
      f.vy = Math.max(f.slow ? -3.2 : -5, f.vy - g);
      f.y = (f.y * SLAB_H + f.vy) / SLAB_H;
      f.rot += f.spin || 0.03;
      ctx.save();
      ctx.translate(this.sx(f.x + f.w / 2), this.sy(f.y * SLAB_H + SLAB_H / 2));
      ctx.rotate(f.rot);
      ctx.fillStyle = `hsl(${f.hue}, 72%, 58%)`;
      ctx.fillRect((-f.w / 2) * k, (-SLAB_H / 2) * k, f.w * k, SLAB_H * k);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect((-f.w / 2) * k, (-SLAB_H / 2) * k, f.w * k, SLAB_H * k * 0.25);
      ctx.restore();
    }
    this.falling = this.falling.filter((f) => this.sy(f.y * SLAB_H) < this.H + 100);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.05);
    // score floats
    this.floats = this.floats.filter((f) => now - f.t0 < 900);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.floats) {
      const t = (now - f.t0) / 900;
      ctx.globalAlpha = 1 - t * t;
      ctx.font = `800 ${Math.round(this.W * (f.gold ? 0.045 : 0.036))}px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = f.gold ? '#ffd23f' : '#fff';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 3;
      const fx = Math.min(this.W - 70, Math.max(70, this.sx(f.x))), fy = this.sy(f.i * SLAB_H + SLAB_H * 2.4) - t * 26;
      ctx.strokeText(f.text, fx, fy);
      ctx.fillText(f.text, fx, fy);
    }
    ctx.globalAlpha = 1;
    // the topple moment: red flash and a banner before the results card
    if (this.red > 0) {
      ctx.fillStyle = `rgba(255,40,60,${0.35 * this.red})`;
      ctx.fillRect(0, 0, this.W, this.H);
      this.red = Math.max(0, this.red - 0.025);
    }
    if (this.topple) {
      const tt = Math.min(1, (now - this.topple) / 250);
      ctx.save();
      ctx.translate(this.W / 2, this.H * 0.42);
      ctx.scale(0.6 + 0.4 * tt, 0.6 + 0.4 * tt);
      ctx.globalAlpha = tt;
      ctx.font = `900 ${Math.round(this.W * 0.09)}px ui-rounded, system-ui, sans-serif`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(60,0,20,0.6)';
      ctx.fillStyle = '#ff8a9a';
      ctx.strokeText('Toppled!', 0, 0);
      ctx.fillText('Toppled!', 0, 0);
      ctx.font = `800 ${Math.round(this.W * 0.045)}px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = '#fff';
      ctx.fillText(`${s.floors} floor${s.floors === 1 ? '' : 's'} · ${s.score.toLocaleString('en-US')} pts`, 0, this.W * 0.075);
      ctx.restore();
    }
    // floor counter
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(this.W * 0.14)}px ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(String(s.floors), this.W / 2, this.H * 0.14);
    if (s.streak >= 2 && !s.over) {
      ctx.font = `800 ${Math.round(this.W * 0.05)}px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = '#ffd23f';
      ctx.fillText(`Perfect ×${s.streak}!`, this.W / 2, this.H * 0.24);
    }
    if (s.started && !s.over) {
      const z = zoneAt(s.floors);
      ctx.font = `800 ${Math.round(this.W * 0.038)}px ui-rounded, system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,20,40,0.45)';
      ctx.strokeText(`${z.icon} ${z.name}`, this.W / 2, this.H * 0.06);
      ctx.fillStyle = '#fff';
      ctx.fillText(`${z.icon} ${z.name}`, this.W / 2, this.H * 0.06);
    }
    if (this.popup) {
      const pt = (now - this.popup.t0) / 1500;
      if (pt > 1) this.popup = null;
      else {
        ctx.globalAlpha = pt > 0.7 ? (1 - pt) / 0.3 : 1;
        ctx.font = `800 ${Math.round(this.W * 0.045)}px ui-rounded, system-ui, sans-serif`;
        ctx.fillStyle = this.popup.color;
        ctx.fillText(this.popup.text, this.W / 2, this.H * 0.31);
        ctx.globalAlpha = 1;
      }
    }
    if (!s.started) {
      ctx.font = `800 ${Math.round(this.W * 0.06)}px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = '#fff';
      ctx.fillText('Tap to start stacking!', this.W / 2, this.H * 0.4);
    }
  }

  // a 2.5D block: front face, lit top face and a shaded right side
  slab(x, wy, w, hue, glow, moving, base) {
    const ctx = this.ctx, k = this.k;
    const X = this.sx(x), Y = this.sy(wy + SLAB_H), W = w * k, H = SLAB_H * k;
    const d = H * 0.42; // depth offset
    const sat = base ? 45 : 72;
    if (glow) { ctx.shadowColor = '#fff'; ctx.shadowBlur = 18; }
    ctx.fillStyle = `hsl(${hue}, ${sat}%, ${base ? 52 : 58}%)`;
    ctx.fillRect(X, Y, W, H);
    ctx.shadowBlur = 0;
    ctx.fillStyle = `hsl(${hue}, ${sat}%, ${base ? 66 : 74}%)`;
    ctx.beginPath();
    ctx.moveTo(X, Y); ctx.lineTo(X + d, Y - d); ctx.lineTo(X + W + d, Y - d); ctx.lineTo(X + W, Y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = `hsl(${hue}, ${sat}%, ${base ? 36 : 42}%)`;
    ctx.beginPath();
    ctx.moveTo(X + W, Y); ctx.lineTo(X + W + d, Y - d); ctx.lineTo(X + W + d, Y + H - d); ctx.lineTo(X + W, Y + H);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(X, Y + H * 0.8, W, H * 0.2);
    if (moving) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.strokeRect(X + 1, Y + 1, W - 2, H - 2);
    }
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Streak', value: `🔥 ${sim.streak}` },
    { label: 'Perfects', value: `✨ ${sim.perfects}` },
  ];
}

export const HOW = `<div class="tip">🗼 A slab slides back and forth. <b>Tap</b> to drop it onto the tower.</div>
<div class="tip">✂️ Anything hanging over the edge is sliced off, so the tower gets narrower. Miss completely and it's over!</div>
<div class="tip">✨ A <b>perfect</b> drop keeps the full width, grows it back a little and builds a streak bonus – every 3rd perfect in a row grows it a lot.</div>
<div class="tip">🎯 Nearly perfect? It <b>snaps</b> on, losing just a sliver – but only true perfects build the streak. Misses show how many ms early or late you were.</div>
<div class="tip">🚀 Climb through zones: 🌊 <b>currents</b> (15) surge, 🌬️ <b>wind</b> (30) pushes one way, ✨ <b>stars</b> (45), then the 🌌 <b>abyss</b> (60) where the perfect zone shrinks. Higher zones pay more per floor.</div>
<div class="tip">📅 The daily tower counts your <b>first try</b> only.</div>`;
