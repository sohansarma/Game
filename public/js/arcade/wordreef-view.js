// Word Reef renderer + input: glossy letter bubbles, a glowing swipe trail,
// a live word that turns green when it's real, bubbles that pop letter by
// letter, and new ones that wobble up from the deep. Calm by design: no
// timer, soft sounds, gentle drifting background bubbles.
import { COLS, ROWS, VALUE, adjacent, lenMult, useDict } from './wordreef.js';
import DICT from './wordreef-dict.js';
import COMMON from './wordreef-common.js';

useDict(DICT);
import { Particles, Shake, ease, roundRect, fitCanvas, clamp, fitText, playInsets } from './fx.js';
const EVERYDAY = new Set(COMMON.split(' '));
import { sfx, haptic } from '../audio.js';

const TIERS = [
  [1, ['#e0f7fa', '#26c6da', '#00838f']],
  [3, ['#ede7f6', '#9575cd', '#4527a0']],
  [5, ['#fce4ec', '#f06292', '#ad1457']],
  [99, ['#fff3e0', '#ffa726', '#e65100']],
];
const tierOf = (ch) => TIERS.find(([v]) => VALUE[ch] <= v)[1];

export default class WordReefView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.disp = new Map(); // tile id -> {x, y, s, born}
    this.ghosts = [];      // popping bubbles
    this.path = [];
    this.flash = null;     // {text, ok, t0}
    this.hints = 3;
    this.hintPath = null;
    this.destroyed = false;
    this.ambient = Array.from({ length: 18 }, (_, i) => ({ x: Math.random(), y: Math.random(), r: 2 + Math.random() * 7, s: 0.015 + Math.random() * 0.04, p: i }));
    this.resize();
    // opening: every bubble rises into place
    sim.grid.forEach((t, i) => { const c = this.center(i); this.disp.set(t.id, { x: c.x, y: this.H + 40 + (ROWS - Math.floor(i / COLS)) * 20 + (i % COLS) * 9, s: 1, born: performance.now() }); });
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.down(e);
    this.onMove = (e) => this.moveP(e);
    this.onUp = () => this.up();
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.controls.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'shuffle') this.shuffle();
      else if (a === 'hint') this.hint();
    };
    this.renderControls();
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.endTimer);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    this.controls.onclick = null;
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    // full screen: the live word sits under the HUD, the reef fills the middle, buttons float below
    const ins = playInsets(this.canvas, 96);
    this.T = ins.top;
    const avail = H - ins.top - ins.bottom;
    this.top = Math.min(84, Math.max(64, avail * 0.14));
    const size = Math.min(W - 10, avail - this.top - 6);
    this.cell = size / COLS;
    this.gx = (W - size) / 2;
    this.gy = ins.top + this.top + Math.max(0, (avail - this.top - size * ROWS / COLS) / 2 - 4);
  }
  center(i) { return { x: this.gx + ((i % COLS) + 0.5) * this.cell, y: this.gy + (Math.floor(i / COLS) + 0.5) * this.cell }; }
  cellAt(px, py, strict) {
    const c = Math.floor((px - this.gx) / this.cell), r = Math.floor((py - this.gy) / this.cell);
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
    const i = r * COLS + c;
    if (strict) { const m = this.center(i); if (Math.hypot(px - m.x, py - m.y) > this.cell * 0.42) return -1; }
    return i;
  }
  point(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  // ------------------------------------------------------------ input
  down(e) {
    if (this.sim.over || this.busy) return;
    const { x, y } = this.point(e);
    const i = this.cellAt(x, y, false);
    if (i < 0) return;
    this.dragging = true;
    this.path = [i];
    this.hintPath = null;
    this.blip();
  }
  moveP(e) {
    if (!this.dragging) return;
    const { x, y } = this.point(e);
    const i = this.cellAt(x, y, true);
    if (i < 0) return;
    const p = this.path;
    if (i === p[p.length - 2]) { p.pop(); sfx.tap(); return; }   // slide back to undo a letter
    if (p.includes(i) || !adjacent(p[p.length - 1], i) || p.length >= 12) return;
    p.push(i);
    this.blip();
  }
  up() {
    if (!this.dragging) return;
    this.dragging = false;
    const path = this.path;
    this.path = [];
    if (path.length < 2 || this.word(path).length < 3) return; // a Qu bubble counts as two letters
    const res = this.sim.play(path);
    if (!res.ok) {
      this.flash = { text: res.reason === 'unknown' ? `“${(res.word || '').toUpperCase()}” isn't in our reef` : res.reason === 'repeat' ? `“${(res.word || '').toUpperCase()}” – already found this dive` : 'Too short', ok: false, t0: performance.now() };
      this.badPath = { cells: path.slice(), t0: performance.now() };
      sfx.bad(); haptic(30);
      return;
    }
    this.celebrate(path, res);
  }
  blip() {
    const word = this.word(this.path);
    sfx.star(Math.min(7, this.path.length - 1));
    if (word.length >= 3 && this.sim.check(this.path).ok) haptic(6);
  }
  word(path) { return path.map((i) => this.sim.grid[i]?.ch || '').join(''); }

  celebrate(path, res) {
    const now = performance.now();
    // pop the used bubbles one after another
    path.forEach((i, k) => {
      const t = res.popped[k];
      const d = this.disp.get(t.id) || { ...this.center(i), s: 1 };
      this.ghosts.push({ t, x: this.center(i).x, y: this.center(i).y, t0: now + k * 70 });
      this.disp.delete(t.id);
      setTimeout(() => {
        if (this.destroyed) return;
        const c = this.center(i);
        if (!this.reduced) this.fx.burst(c.x, c.y, tierOf(t.ch).slice(1).concat(['#ffffff']), 10, 180);
        sfx.match(Math.min(6, 1 + k));
      }, k * 70);
    });
    // new bubbles start below the reef and float up
    const fresh = new Set(res.moves);
    this.sim.grid.forEach((t, i) => {
      if (!fresh.has(t.id)) return;
      const c = this.center(i);
      this.disp.set(t.id, { x: c.x, y: this.gy + this.cell * ROWS + this.cell * (0.6 + Math.floor(i / COLS) * 0.5), s: 1, born: now + path.length * 70 });
    });
    const big = res.word.length >= 5;
    const mid = this.center(path[Math.floor(path.length / 2)]);
    setTimeout(() => {
      if (this.destroyed) return;
      this.fx.text(mid.x, mid.y - 10, `+${res.gained.toLocaleString('en-US')}`, res.golds ? '#ffd54f' : '#ffffff', big ? 34 : 26);
      if (big) { sfx.special(); if (!this.reduced) this.fx.stars(mid.x, mid.y, 12, this.cell * 1.5); }
      if (res.word.length >= 7) { sfx.fanfare(3); if (!this.reduced) this.fx.confetti(this.W, this.H, 90); }
    }, path.length * 70);
    const praise = (res.word.length >= 8 ? 'Legendary!' : res.word.length >= 7 ? 'Incredible!' : res.word.length >= 6 ? 'Brilliant!' : res.word.length >= 5 ? 'Great word!' : res.word.length === 4 ? 'Nice!' : '') + (res.word.length >= 5 ? ' +🟡 pearl' : '') + (res.golds ? ` · pearl ×${1 + res.golds}!` : '');
    this.flash = { text: `${res.word.toUpperCase()}${praise ? ` · ${praise}` : ''}`, ok: true, t0: now };
    haptic(big ? 25 : 12);
    this.hooks.onChange?.(this.sim);
    this.renderControls();
    if (this.sim.over) {
      this.busy = true;
      this.endTimer = setTimeout(() => { if (!this.destroyed) this.hooks.onOver?.(); }, 1600);
    }
  }

  shuffle() {
    if (this.sim.over || !this.sim.shuffle().ok) return;
    sfx.shuffle();
    this.hintPath = null;
    // spin everyone out and back in
    for (const d of this.disp.values()) d.y += (Math.random() - 0.5) * 30;
    this.swirl = performance.now();
    this.renderControls();
    this.hooks.onChange?.(this.sim);
  }

  hint() {
    if (this.sim.over || this.hints <= 0) return;
    // the longest everyday word (up to 6 letters) on the board – never an obscure one
    const all = this.sim.findWords(3, 6);
    const pick = (list) => list.sort((a, b) => b.word.length - a.word.length)[0];
    const w = pick(all.filter((x) => EVERYDAY.has(x.word) && x.word.length >= 4)) || pick(all.filter((x) => EVERYDAY.has(x.word))) || pick(all);
    if (!w) { this.flash = { text: 'Stuck? Try a shuffle 🔀', ok: false, t0: performance.now() }; return; }
    this.hints--;
    this.hintPath = { cells: w.path.slice(), t0: performance.now() };
    this.flash = { text: `💡 A ${w.word.length}-letter word – follow the glow`, ok: true, t0: performance.now() };
    sfx.tap();
    this.renderControls();
  }

  renderControls() {
    const s = this.sim;
    const chips = s.found.slice(-3).reverse().map((f) => `<span class="wr-chip">${f.word.toUpperCase()} <small>+${f.gained}</small></span>`).join('');
    this.controls.innerHTML = `<div class="wr-ctl">
      <div class="wr-row"><button class="btn sm ghost" data-a="shuffle" ${s.shuffles && !s.over ? '' : 'disabled'}>🔀 Shuffle ×${s.shuffles}</button>
      <span class="wr-left">🫧 <b>${s.turns}</b> left</span>
      <button class="btn sm ghost" data-a="hint" ${this.hints && !s.over ? '' : 'disabled'}>💡 Hint ×${this.hints}</button></div>
      <div class="wr-chips">${chips || '<span class="small muted">Swipe across touching bubbles to spell a word</span>'}</div></div>`;
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const k = this.reduced ? 1 : 1 - Math.exp(-dt * 9);
    this.sim.grid.forEach((t, i) => {
      const d = this.disp.get(t.id);
      if (!d || now < (d.born || 0)) return;
      const c = this.center(i);
      d.x += (c.x - d.x) * k; d.y += (c.y - d.y) * k;
    });
    this.fx.update(dt);
    this.draw(now, dt);
  }

  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!this.reduced) {
      for (const b of this.ambient) {
        b.y -= b.s * dt;
        if (b.y < -0.05) { b.y = 1.05; b.x = Math.random(); }
        ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(b.x * W + Math.sin(now / 1300 + b.p) * 10, b.y * H, b.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
    this.drawWord(now);
    ctx.save();
    this.shake.apply(ctx, dt);
    // reef panel
    const size = this.cell * COLS;
    roundRect(ctx, this.gx - 6, this.gy - 6, size + 12, this.cell * ROWS + 12, 22);
    ctx.fillStyle = 'rgba(0,20,60,0.28)'; ctx.fill();
    ctx.save();
    roundRect(ctx, this.gx - 6, this.gy - 6, size + 12, this.cell * ROWS + 12, 22);
    ctx.clip();
    const sel = new Set(this.path);
    const bad = this.badPath && now - this.badPath.t0 < 400 ? new Set(this.badPath.cells) : null;
    const hint = this.hintPath && now - this.hintPath.t0 < 6000 ? this.hintPath.cells : null;
    this.sim.grid.forEach((t, i) => {
      const d = this.disp.get(t.id);
      if (!d) return;
      let x = d.x, y = d.y, s = 1;
      if (now < (d.born || 0)) return;
      if (sel.has(i)) s = 1.12;
      if (bad?.has(i)) x += Math.sin((now - this.badPath.t0) / 25) * 4;
      if (!this.reduced && !sel.has(i)) { y += Math.sin(now / 900 + i * 1.7) * 1.5; s *= 1 + Math.sin(now / 1100 + i) * 0.015; }
      if (this.swirl && now - this.swirl < 500) { const u = (now - this.swirl) / 500; s *= 0.6 + 0.4 * ease.outBack(u); }
      this.drawBubble(t, x, y, this.cell * 0.44 * s, sel.has(i), hint?.includes(i) ? hint.indexOf(i) + 1 : 0, now);
    });
    this.drawTrail(now);
    // popping ghosts
    this.ghosts = this.ghosts.filter((g) => {
      const u = (now - g.t0) / 260;
      if (u < 0) { this.drawBubble(g.t, g.x, g.y, this.cell * 0.44 * 1.12, true, 0, now); return true; }
      if (u >= 1) return false;
      ctx.save(); ctx.globalAlpha = 1 - u;
      this.drawBubble(g.t, g.x, g.y, this.cell * 0.44 * (1.12 + u * 0.6), true, 0, now);
      ctx.restore();
      return true;
    });
    ctx.restore();
    ctx.restore();
    this.fx.draw(ctx);
  }

  drawBubble(t, x, y, R, on, hint, now) {
    const { ctx } = this;
    const [hi, mid, dark] = t.gold ? ['#fffde7', '#ffd54f', '#ff8f00'] : tierOf(t.ch);
    ctx.save();
    if (on) { ctx.shadowColor = t.gold ? '#ffd54f' : '#ffffff'; ctx.shadowBlur = 18; }
    const g = ctx.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.1, x, y, R);
    g.addColorStop(0, hi); g.addColorStop(0.55, mid); g.addColorStop(1, dark);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = on ? 3 : 1.5; ctx.strokeStyle = on ? '#ffffff' : 'rgba(255,255,255,0.6)'; ctx.stroke();
    if (hint) {
      ctx.lineWidth = 3; ctx.strokeStyle = `rgba(255,236,120,${0.5 + 0.5 * Math.sin(now / 150 - hint * 0.6)})`;
      ctx.beginPath(); ctx.arc(x, y, R + 4, 0, Math.PI * 2); ctx.stroke();
      // the order to swipe in
      ctx.fillStyle = '#ffe066'; ctx.beginPath(); ctx.arc(x - R * 0.68, y - R * 0.68, R * 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a2a00'; ctx.font = `900 ${Math.round(R * 0.36)}px ui-rounded, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(hint), x - R * 0.68, y - R * 0.66);
    } else if (t.gold) {
      ctx.fillStyle = '#ff8f00'; ctx.beginPath(); ctx.arc(x - R * 0.66, y - R * 0.66, R * 0.32, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `900 ${Math.round(R * 0.3)}px ui-rounded, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('×2', x - R * 0.66, y - R * 0.64);
    }
    // glossy highlight
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(x - R * 0.32, y - R * 0.45, R * 0.36, R * 0.16, -0.5, 0, Math.PI * 2); ctx.fill();
    if (t.gold && !this.reduced) {
      const a = now / 400;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * R * 0.7, y + Math.sin(a) * R * 0.7, R * 0.07, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = R * 0.08;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(R * (t.ch.length > 1 ? 0.78 : 1.0))}px ui-rounded, system-ui, sans-serif`;
    const label = t.ch === 'QU' ? 'Qu' : t.ch;
    ctx.strokeText(label, x, y + R * 0.05); ctx.fillText(label, x, y + R * 0.05);
    ctx.font = `800 ${Math.round(R * 0.32)}px ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(String(VALUE[t.ch]), x + R * 0.55, y + R * 0.55);
    ctx.restore();
  }

  drawTrail(now) {
    const p = this.path;
    if (p.length < 2) return;
    const { ctx } = this;
    const ok = this.word(p).length >= 3 && this.sim.check(p).ok;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = ok ? 'rgba(105,240,174,0.6)' : 'rgba(255,255,255,0.5)';
    ctx.shadowColor = ok ? '#69f0ae' : '#ffffff'; ctx.shadowBlur = 16;
    ctx.lineWidth = this.cell * 0.16;
    ctx.beginPath();
    p.forEach((i, k) => { const c = this.center(i); if (k) ctx.lineTo(c.x, c.y); else ctx.moveTo(c.x, c.y); });
    ctx.stroke();
    ctx.restore();
  }

  drawWord(now) {
    const { ctx, W } = this;
    const y = (this.T || 0) + this.top / 2;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (this.path.length) {
      const w = this.word(this.path).replace('QU', 'QU');
      const ok = this.word(this.path).length >= 3 && this.sim.check(this.path).ok;
      const len = w.length;
      const fs = Math.min(40, (W - 40) / Math.max(4, len) * 1.5);
      roundRect(ctx, W / 2 - Math.min(W - 20, len * fs * 0.75 + 40) / 2, y - fs * 0.75, Math.min(W - 20, len * fs * 0.75 + 40), fs * 1.5, fs * 0.75);
      ctx.fillStyle = ok ? 'rgba(0,200,83,0.9)' : 'rgba(255,255,255,0.18)'; ctx.fill();
      ctx.fillStyle = '#fff';
      fitText(ctx, w, W / 2, y + 2, Math.min(W - 20, len * fs * 0.75 + 40) - 24, fs, '900 {s}px ui-rounded, system-ui, sans-serif');
      if (ok) {
        const pts = this.path.reduce((s, i) => s + VALUE[this.sim.grid[i].ch], 0) * 10 * lenMult(len) * (1 + this.path.filter((i) => this.sim.grid[i].gold).length);
        ctx.font = '800 13px ui-rounded, system-ui, sans-serif';
        ctx.fillStyle = '#e8fff1';
        ctx.fillText(`+${pts.toLocaleString('en-US')}`, W / 2, y + fs * 0.75 + 10);
      }
    } else if (this.flash && now - this.flash.t0 < 1600) {
      const u = (now - this.flash.t0) / 1600;
      ctx.globalAlpha = 1 - Math.max(0, (u - 0.7) / 0.3);
      const sc = this.reduced ? 1 : ease.outBack(clamp(u * 4, 0, 1));
      ctx.translate(W / 2, y); ctx.scale(sc, sc);
      ctx.fillStyle = this.flash.ok ? '#ffe066' : '#ffd1d1';
      ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 8;
      fitText(ctx, this.flash.text, 0, 0, W - 24, this.flash.ok ? 26 : 18, '900 {s}px ui-rounded, system-ui, sans-serif');
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      fitText(ctx, this.sim.found.length ? 'Longer words score way more ✨' : '👆 Swipe through touching bubbles', W / 2, y, W - 24, 15, '700 {s}px ui-rounded, system-ui, sans-serif');
    }
    ctx.restore();
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Words left', value: `🫧 ${sim.turns}`, warn: sim.turns <= 3 },
    { label: 'Best', value: sim.best ? sim.best.word.toUpperCase() : '–' },
  ];
}

export const HOW = `<div class="tip">👆 Swipe across <b>touching</b> bubbles – sideways, up, down or diagonal – to spell a word of 3 or more letters. Slide back to undo a letter.</div>
<div class="tip">✨ Long words score far more: each letter's points add up, then get multiplied by the word's length (3 letters ×1, 5 letters ×3, 7 letters ×5…).</div>
<div class="tip">🟡 A word of 5+ letters leaves a <b>golden pearl bubble</b> – use it in a later word for <b>×2</b> (two pearls ×3, three ×4…). Daily scores count your first dive of the day.</div>
<div class="tip">🫧 No timer, no rush: you have <b>20 words</b> per dive. Stuck? 🔀 Shuffle (×2) or 💡 Hint.</div>`;
