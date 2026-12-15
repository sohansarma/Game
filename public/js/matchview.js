import { pixelRatio } from './perf.js';
// Canvas renderer + input for the match-3 board. It animates the step lists
// produced by the engine, so visuals can never drift from the simulation.

import { SPECIAL } from './engine.js';
import { sprite, PALETTE } from './creatures.js';
import { sfx, haptic } from './audio.js';
import { say, cheer, praiseFor } from './voice.js';

const ease = {
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inBack: (t) => { const c = 1.70158; return (c + 1) * t * t * t - c * t * t; },
  outBack: (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
};

export class MatchView {
  constructor(canvas, game, { onUpdate, onSettled, onInvalid, onCellTap, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = game;
    this.hooks = { onUpdate, onSettled, onInvalid, onCellTap };
    this.speed = reducedMotion ? 0.6 : 1; // duration multiplier
    this.reduced = !!reducedMotion;
    this.sprites = new Map();
    this.particles = [];
    this.effects = [];
    this.popups = [];
    this.busy = false;
    this.selected = null;
    this.cursor = null; // keyboard cursor
    this.hint = null;
    this.hintTimer = null;
    this.mode = 'swap'; // or 'hammer'
    this.viewJelly = game.jelly.map((r) => r.slice());
    this.viewCrate = game.crate.map((r) => r.slice());
    this.viewLock = game.lock.map((r) => r.slice());
    this.viewInk = (game.ink || []).map((r) => r.slice());
    this.viewScore = game.score;
    this.shake = 0;
    this.grab = null; // the shell under your finger: { id, dx, dy } (dx/dy in cells, follows the finger)
    this.top = new Set(); // shells drawn above the rest (the one you're swapping)
    this.confetti = [];
    this.warnedMoves = false;
    this.destroyed = false;
    for (const g of game.snapshot()) this.addSprite(g, g.r);
    this.resize(); // re-measure whenever the layout changes (controls rendering, rotation), not just on window resize
    if (typeof ResizeObserver !== 'undefined') { this.sizeObs = new ResizeObserver(() => { if (!this.destroyed) this.resize(); }); this.sizeObs.observe(this.canvas); }
    this.bindInput();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.resetHintTimer();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.hintTimer);
    this.unbind();
  }

  // ---------- layout ----------
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = pixelRatio(2.5);
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const W = rect.width, H = rect.height;
    // leave room for the tray's rim around the board
    const pad = 10;
    this.cell = Math.floor(Math.min((W - pad * 2) / this.game.cols, (H - pad * 2) / this.game.rows));
    this.ox = Math.floor((W - this.cell * this.game.cols) / 2);
    this.oy = Math.floor((H - this.cell * this.game.rows) / 2);
    this.spriteSize = Math.round(this.cell * 0.94 * dpr);
    this.tray = null; // redrawn at the new size
  }

  cellAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left - this.ox, y = clientY - rect.top - this.oy;
    const c = Math.floor(x / this.cell), r = Math.floor(y / this.cell);
    if (r < 0 || c < 0 || r >= this.game.rows || c >= this.game.cols) return null;
    return [r, c];
  }

  // ---------- sprites ----------
  addSprite(g, fromR) {
    this.sprites.set(g.id, {
      id: g.id, color: g.color, special: g.special,
      x: g.c, y: fromR, scale: 1, alpha: 1, flash: 0, anim: null,
      land: 0, phase: (g.id * 0.618) % 1, // when it last landed (for the squash), and its own breathing rhythm
    });
  }

  tween(sp, to, dur, easing = ease.outCubic) {
    return new Promise((resolve) => {
      const from = { x: sp.x, y: sp.y, scale: sp.scale, alpha: sp.alpha };
      sp.anim = { from, to, t0: performance.now(), dur: this.ff ? 1 : dur * this.speed, easing, resolve };
    });
  }

  wait(ms) {
    return new Promise((r) => setTimeout(r, this.ff ? 0 : ms * this.speed));
  }

  /** Remember the best line to say when this move settles (higher prio wins). */
  callout(text, prio) {
    if (this.ff) return;
    if (!this.moveLine || prio >= this.moveLine.prio) this.moveLine = { text, prio };
  }

  /** Jump every running/coming animation to its end (the engine already knows the result). */
  fastForward() {
    this.ff = true;
    for (const sp of this.sprites.values()) if (sp.anim) sp.anim.dur = 1;
  }

  // ---------- step playback ----------
  async play(steps) {
    this.busy = true;
    this.praised = 0;
    this.moveLine = null;
    this.pearlCalled = false;
    this.clearHint();
    const base = this.speed;
    let endAt = 0;
    for (const step of steps) {
      if (this.destroyed) return;
      if (this.game.state !== 'playing') {
        // a win or loss celebration never lasts more than ~3 s unless you're enjoying it
        endAt ||= performance.now();
        if (!this.ff && performance.now() - endAt > 3000) this.fastForward();
      }
      if (step.type === 'finale' || (this.game.state !== 'playing' && step.type === 'end')) this.speed = base / 3;
      await this.playStep(step);
      this.hooks.onUpdate?.(this.viewScore, step);
    }
    // safety resync with final truth
    this.resync(this.game.snapshot());
    this.viewJelly = this.game.jelly.map((r) => r.slice());
    this.viewCrate = this.game.crate.map((r) => r.slice());
    this.viewLock = this.game.lock.map((r) => r.slice());
    this.viewInk = (this.game.ink || []).map((r) => r.slice());
    this.viewScore = this.game.score;
    this.busy = false;
    this.ff = false;
    this.speed = base;
    this.hooks.onUpdate?.(this.viewScore, null);
    // one spoken callout per move: the most exciting thing that happened, with a little fanfare
    const line = this.moveLine;
    this.moveLine = null;
    if (line && this.game.state === 'playing') {
      const tier = line.prio >= 7 ? 3.5 : Math.min(6, line.prio);
      if (line.prio >= 7) say(line.text, { big: true });
      else if (cheer(line.text, tier)) sfx.fanfare?.(tier);
    }
    // five moves left: a friendly heads-up, once
    const g = this.game;
    if (g.state === 'playing' && g.movesLeft === 5 && g.cfg.mode !== 'endless' && !this.warnedMoves && (g.cfg.moves || 0) > 8) {
      this.warnedMoves = true;
      this.toast('5 moves left!', '#FFB86B', 0.9);
      say('Five moves left!');
    }
    this.hooks.onSettled?.();
    this.resetHintTimer();
    if (this.queued) { const [a, b] = this.queued; this.queued = null; this.trySwap(a, b); }
  }

  async playStep(step) {
    switch (step.type) {
      case 'swap': {
        const ga = this.spriteAt(step.a), gb = this.spriteAt(step.b);
        if (!ga || !gb) return;
        // the shell you dragged stays on top and lifted while it slides, starting from under your finger
        this.top = new Set([ga.id]);
        if (this.lastDrag?.id === ga.id) { ga.x += this.lastDrag.dx; ga.y += this.lastDrag.dy; }
        this.lastDrag = null;
        ga.lift = 1;
        sfx.swap();
        await Promise.all([
          this.tween(ga, { x: step.b[1], y: step.b[0] }, 170),
          this.tween(gb, { x: step.a[1], y: step.a[0] }, 170),
        ]);
        if (!step.ok) {
          sfx.bad();
          haptic(30);
          await Promise.all([
            this.tween(ga, { x: step.a[1], y: step.a[0] }, 170, ease.outBack),
            this.tween(gb, { x: step.b[1], y: step.b[0] }, 170, ease.outBack),
          ]);
          // a little "no" wobble
          if (!this.reduced) {
            const ax = step.a[1], horiz = step.a[0] === step.b[0];
            for (const d of [0.09, -0.07, 0.04, 0]) await this.tween(ga, horiz ? { x: ax + d } : { y: step.a[0] + d }, 45);
          }
          this.hooks.onInvalid?.();
        }
        ga.lift = 0;
        this.top = new Set();
        return;
      }
      case 'locked': {
        const sp = this.spriteAt(step.at);
        sfx.bad();
        haptic(20);
        if (sp && !this.reduced) {
          const [r, c] = step.at, horiz = step.a[0] === step.b[0];
          const dir = (step.at === step.a ? 1 : -1) * (horiz ? Math.sign(step.b[1] - step.a[1]) : Math.sign(step.b[0] - step.a[0]));
          for (const d of [0.14, -0.06, 0.04, 0]) await this.tween(sp, horiz ? { x: c + d * dir } : { y: r + d * dir }, 55);
        }
        this.lastDrag = null;
        this.hooks.onInvalid?.();
        return;
      }
      case 'transform': {
        if (step.gems.length >= 2 && !this.ff) { this.toast('Mega combo!', '#FF9EE0', 1.15); this.callout('Mega combo!', 5); }
        for (const g of step.gems) {
          const sp = this.sprites.get(g.id);
          if (sp) { sp.special = g.special; sp.color = g.color; sp.flash = 1; }
        }
        sfx.special();
        await this.wait(260);
        return;
      }
      case 'ink': {
        // the squid ink creeps onto a neighbouring shell
        const sp = this.sprites.get(step.id);
        this.effects.push({ kind: 'inkspread', r: step.r, c: step.c, fr: step.from[0], fc: step.from[1], t0: performance.now(), dur: 520 });
        if (!this.warnedInk && !this.ff) { this.warnedInk = true; this.toast('The ink is spreading!', '#C9A7FF', 0.95); this.callout('The ink is spreading!', 9); }
        sfx.bad();
        if (sp) await this.tween(sp, { scale: 0.4, alpha: 0 }, 260);
        this.sprites.delete(step.id);
        this.viewCrate[step.r][step.c] = 1;
        this.viewInk[step.r][step.c] = 1;
        this.burst(step.c + 0.5, step.r + 0.5, '#3a2a5c', 10);
        await this.wait(120);
        return;
      }
      case 'prebooster': {
        const names = { line: 'Wave Pair!', bomb: 'Bubble Start!', pearl: 'Pearl Start!' };
        if (!this.ff) { this.toast(names[step.kind] || 'Booster!', '#FFD45E', 1.1); this.callout(names[step.kind] || 'Booster!', 7); }
        sfx.special();
        for (const g of step.gems) {
          const sp = this.sprites.get(g.id);
          if (sp) { sp.special = g.special; sp.color = g.color; sp.flash = 1; }
          this.effects.push({ kind: 'make', r: g.r, c: g.c, t0: performance.now(), dur: 620, color: '#FFD45E' });
          this.burst(g.c + 0.5, g.r + 0.5, '#fff7c0', 14);
          await this.wait(160);
        }
        await this.wait(260);
        return;
      }
      case 'clear': return this.playClear(step);
      case 'fall': return this.playFall(step);
      case 'shuffle': {
        this.toast('Shuffle!');
        const anims = [];
        for (const g of step.board) {
          const sp = this.sprites.get(g.id);
          if (sp) anims.push(this.tween(sp, { x: g.c, y: g.r }, 380));
        }
        await Promise.all(anims);
        return;
      }
      case 'tide':
        this.toast('🌊 High tide!', '#7FD4FF', 1.2);
        sfx.zap();
        this.tideWave = performance.now();
        await this.wait(this.reduced ? 80 : 320);
        return;
      case 'bonus':
        this.toast(`+${step.moves} move${step.moves > 1 ? 's' : ''}!`, '#7CFFB2');
        sfx.coin();
        return;
      case 'finale': {
        this.toast('Tidal Finale!', '#FFD45E', 1.4);
        say('Tidal finale!', { big: true });
        this.celebrate();
        sfx.win();
        for (const g of step.gems) {
          const sp = this.sprites.get(g.id);
          if (sp) { sp.special = g.special; sp.flash = 1; }
          await this.wait(Math.max(25, 140 - step.gems.length * 6));
          sfx.tap();
        }
        this.viewScore += step.points;
        await this.wait(300);
        return;
      }
      default:
    }
  }

  async playClear(step) {
    const { cleared, upgraded, effects, hits, points, cascade } = step;
    // effects
    let boom = false, zap = false, pearl = false;
    for (const e of effects) {
      this.effects.push({ ...e, t0: performance.now(), dur: e.kind === 'star' ? 620 : 420 });
      if (e.kind === 'bomb') boom = true;
      else if (e.kind === 'rainbow' || e.kind === 'nova') pearl = true;
      else zap = true;
    }
    if (boom) { sfx.boom(); haptic(40); if (!this.reduced) this.shake = 1; }
    else if (!this.reduced && (cleared.length >= 10 || cascade >= 3)) this.shake = Math.max(this.shake, 0.45); // big clears land with weight
    if (pearl) { sfx.rainbow(); haptic(30); }
    if (zap) sfx.zap();
    if (cleared.length) sfx.match(cascade);
    if (upgraded.length) sfx.special();

    const anims = [];
    const goalColors = new Set((this.game.cfg.objectives || []).filter((o) => o.type === 'collect').map((o) => o.color));
    for (const g of cleared) {
      if (goalColors.has(g.color) && !this.reduced && (this.flyers ||= []).length < 24) this.flyers.push({ x: g.c + 0.5, y: g.r + 0.5, color: g.color, t0: performance.now() + Math.random() * 120 });
      const sp = this.sprites.get(g.id);
      if (!sp) continue;
      // swell up, then pop with a flash, a little ring and star sparkles
      sp.flash = 0.8;
      anims.push(this.tween(sp, { scale: 1.28 }, 90, ease.outQuad)
        .then(() => this.tween(sp, { scale: 0.1, alpha: 0 }, 140, ease.inBack))
        .then(() => this.sprites.delete(g.id)));
      const col = g.color >= 0 ? PALETTE[g.color].base : '#ffffff';
      this.burst(g.c + 0.5, g.r + 0.5, col, 6);
      this.sparkle(g.c + 0.5, g.r + 0.5, 3);
      if (!this.reduced) this.effects.push({ kind: 'pop', r: g.r, c: g.c, t0: performance.now() + 60, dur: 320, color: g.color >= 0 ? PALETTE[g.color].light : '#ffffff' });
    }
    for (const g of upgraded) {
      const sp = this.sprites.get(g.id);
      if (sp) { sp.special = g.special; sp.color = g.color; sp.flash = 1; }
      // a new special piece: an expanding ring and a sparkle where it's born
      this.effects.push({ kind: 'make', r: g.r, c: g.c, t0: performance.now(), dur: 520, color: g.color >= 0 ? PALETTE[g.color].base : '#ffffff' });
      this.burst(g.c + 0.5, g.r + 0.5, '#fff7c0', 10);
      if (g.special === SPECIAL.RAINBOW && !this.pearlCalled) { this.pearlCalled = true; this.toast('Pearl power!', '#FFFFFF', 1); this.callout('Pearl power!', 4); }
    }
    for (const h of hits) {
      if (h.kind === 'jelly') this.viewJelly[h.r][h.c] = h.left;
      else if (h.kind === 'kelp') {
        this.viewLock[h.r][h.c] = h.left;
        this.burst(h.c + 0.5, h.r + 0.5, '#4caf50', 10);
        this.burst(h.c + 0.5, h.r + 0.5, '#a5d6a7', 6);
        this.effects.push({ kind: 'snip', r: h.r, c: h.c, t0: performance.now(), dur: 420 });
        sfx.tap();
      } else if (h.kind === 'ink') {
        this.viewCrate[h.r][h.c] = 0;
        this.viewInk[h.r][h.c] = 0;
        this.burst(h.c + 0.5, h.r + 0.5, '#5b3f8c', 10);
        this.burst(h.c + 0.5, h.r + 0.5, '#d6c3ff', 6);
      } else {
        this.viewCrate[h.r][h.c] = h.left;
        this.burst(h.c + 0.5, h.r + 0.5, '#c58b4c', 8);
      }
    }
    if (points && cleared.length) {
      let sx = 0, sy = 0;
      for (const g of cleared) { sx += g.c; sy += g.r; }
      const label = cascade > 1 ? `+${points}  x${cascade}` : `+${points}`;
      this.popups.push({ x: sx / cleared.length + 0.5, y: sy / cleared.length + 0.5, text: label, t0: performance.now(), color: cascade > 2 ? '#FFD45E' : '#fff' });
    }
    // praise for chains and very big clears – shown and spoken
    const level = Math.max(cascade, cleared.length >= 15 ? 5 : cleared.length >= 10 ? 4 : 0);
    const tier = Math.min(level, 6);
    const praise = tier >= 3 && !this.ff && tier > (this.praised || 0) ? praiseFor(tier) : null;
    if (praise) {
      this.praised = tier; // once per level of praise within one move
      this.toast(praise.text, praise.color, 0.8 + Math.min(0.3, (level - 3) * 0.1));
      // the voice waits for the chain to finish, then calls the best word once
      this.callout(praise.text, praise.tier);
    }
    this.viewScore += points;
    if (anims.length) await Promise.all(anims);
    else await this.wait(120);
  }

  async playFall(step) {
    const anims = [];
    let maxDist = 1;
    for (const m of step.moves) maxDist = Math.max(maxDist, m.toR - m.fromR);
    for (const s of step.spawns) maxDist = Math.max(maxDist, s.r - s.fromR);
    const dur = Math.min(420, 120 + maxDist * 45);
    for (const m of step.moves) {
      const sp = this.sprites.get(m.id);
      if (sp) anims.push(this.tween(sp, { y: m.toR, x: m.c }, dur * (0.6 + 0.4 * ((m.toR - m.fromR) / maxDist)), ease.inQuad).then(() => { sp.land = performance.now(); }));
    }
    for (const s of step.spawns) {
      this.addSprite(s, s.fromR);
      const sp = this.sprites.get(s.id);
      anims.push(this.tween(sp, { y: s.r }, dur, ease.inQuad).then(() => { sp.land = performance.now(); }));
    }
    await Promise.all(anims);
  }

  resync(board) {
    const seen = new Set();
    for (const g of board) {
      seen.add(g.id);
      let sp = this.sprites.get(g.id);
      if (!sp) { this.addSprite(g, g.r); sp = this.sprites.get(g.id); }
      sp.x = g.c; sp.y = g.r; sp.color = g.color; sp.special = g.special; sp.scale = 1; sp.alpha = 1; sp.anim = null;
    }
    for (const id of [...this.sprites.keys()]) if (!seen.has(id)) this.sprites.delete(id);
  }

  spriteAt([r, c]) {
    const g = this.game.gems[r]?.[c];
    // During playback the game is already ahead; find sprite by position instead.
    for (const sp of this.sprites.values()) if (Math.round(sp.x) === c && Math.round(sp.y) === r && sp.alpha > 0.5) return sp;
    return g ? this.sprites.get(g.id) : null;
  }

  burst(x, y, color, n) {
    if (this.reduced) n = Math.ceil(n / 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 3;
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 1, color, size: 0.06 + Math.random() * 0.08 });
    }
  }

  /** Little four-pointed star glints that twinkle out from a spot. */
  sparkle(x, y, n) {
    if (this.reduced) n = 1;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 0.8 + Math.random() * 1.6;
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.2, life: 1, color: i % 2 ? '#fff7c0' : '#ffffff', size: 0.1 + Math.random() * 0.08, star: true, rot: Math.random() * 3 });
    }
  }

  /** Confetti raining over the board (level won). */
  celebrate() {
    if (this.reduced) return;
    const cols = ['#FFD45E', '#7FD4FF', '#FF9EE0', '#7CFFB2', '#FFFFFF', '#FF8A65'];
    for (let i = 0; i < 90; i++) {
      this.confetti.push({ x: Math.random() * this.game.cols, y: -Math.random() * 3, vx: (Math.random() - 0.5) * 1.2, vy: 2 + Math.random() * 3, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10, w: 0.12 + Math.random() * 0.1, h: 0.06 + Math.random() * 0.05, color: cols[i % cols.length], life: 1 });
    }
  }

  toast(text, color = '#fff', scale = 1) {
    const now = performance.now();
    const live = this.popups.filter((p) => p.big && now - p.t0 < (p.dur || 1100) * 0.7).length;
    this.popups.push({ x: this.game.cols / 2, y: this.game.rows / 2 + live * 0.9, text, t0: now, color, big: scale, dur: 1100 });
  }

  // ---------- hints ----------
  resetHintTimer() {
    clearTimeout(this.hintTimer);
    if (this.destroyed) return;
    this.hintTimer = setTimeout(() => this.showHint(), 7000);
  }
  showHint(force) {
    if (this.busy || this.game.state !== 'playing') return;
    if (!force && this.mode !== 'swap') return;
    this.hint = this.game.smartMove();
    this.hintT0 = performance.now();
  }
  clearHint() {
    this.hint = null;
    clearTimeout(this.hintTimer);
  }

  // ---------- input ----------
  bindInput() {
    const cv = this.canvas;
    let down = null;
    const onDown = (e) => {
      if (this.busy && this.game.state !== 'playing') { this.fastForward(); return; } // tap skips the celebration
      if (this.busy && this.mode !== 'swap') return; // swipes are allowed mid-cascade (fast-forward)
      let cell = this.cellAt(e.clientX, e.clientY);
      if (!cell) return;
      if (this.busy) {
        // mid-cascade: grab the gem drawn under your finger, wherever it lands
        const rect = this.canvas.getBoundingClientRect();
        const fx = (e.clientX - rect.left - this.ox) / this.cell, fy = (e.clientY - rect.top - this.oy) / this.cell;
        let hit = null;
        for (const [id, sp] of this.sprites) if (Math.abs(sp.x + 0.5 - fx) < 0.5 && Math.abs(sp.y + 0.5 - fy) < 0.5) { hit = id; break; }
        if (hit === null) return;
        cell = null;
        for (let r = 0; r < this.game.rows && !cell; r++) for (let c = 0; c < this.game.cols; c++) if (this.game.gems[r][c]?.id === hit) { cell = [r, c]; break; }
        if (!cell) return; // that gem is about to be cleared
      }
      try { cv.setPointerCapture?.(e.pointerId); } catch { /* synthetic or lost pointer */ }
      down = { cell, x: e.clientX, y: e.clientY, moved: false };
      const gem = this.game.gems[cell[0]]?.[cell[1]];
      if (!this.busy && this.mode === 'swap' && gem) this.grab = { id: gem.id, dx: 0, dy: 0 };
      this.clearHint();
      this.resetHintTimer();
    };
    const onMove = (e) => {
      if (!down || down.moved || this.mode !== 'swap') return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      const th = this.cell * 0.35;
      // the shell follows your finger along the direction you're pulling, up to a third of a cell
      if (this.grab) {
        const lim = 0.32, horiz = Math.abs(dx) >= Math.abs(dy);
        this.grab.dx = horiz ? Math.max(-lim, Math.min(lim, dx / this.cell)) : 0;
        this.grab.dy = horiz ? 0 : Math.max(-lim, Math.min(lim, dy / this.cell));
      }
      if (Math.abs(dx) < th && Math.abs(dy) < th) return;
      down.moved = true;
      const [r, c] = down.cell;
      const to = Math.abs(dx) > Math.abs(dy) ? [r, c + Math.sign(dx)] : [r + Math.sign(dy), c];
      this.selected = null;
      if (this.grab) this.lastDrag = { ...this.grab };
      this.grab = null;
      haptic(8);
      this.trySwap(down.cell, to);
    };
    const onUp = () => {
      this.grab = null;
      if (!down) return;
      const d = down;
      down = null;
      if (d.moved || (this.busy && this.mode !== 'swap')) return;
      this.tapCell(d.cell);
    };
    const onKey = (e) => {
      if (document.querySelector('.modal.open')) return;
      const k = e.key;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(k)) return;
      e.preventDefault();
      this.cursor ||= [Math.floor(this.game.rows / 2), Math.floor(this.game.cols / 2)];
      if (k === 'Enter' || k === ' ') return this.tapCell(this.cursor);
      const [r, c] = this.cursor;
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
      const n = [Math.max(0, Math.min(this.game.rows - 1, r + d[0])), Math.max(0, Math.min(this.game.cols - 1, c + d[1]))];
      if (this.selected && e.shiftKey === false && this.selected[0] === r && this.selected[1] === c) {
        // selected + arrow = swap in that direction
        this.selected = null;
        this.trySwap([r, c], n);
      } else this.cursor = n;
    };
    const onResize = () => this.resize();
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', () => { down = null; this.grab = null; });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    this.unbind = () => {
      cv.removeEventListener('pointerdown', onDown);
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }

  tapCell(cell) {
    if (this.mode !== 'swap') {
      this.hooks.onCellTap?.(cell);
      return;
    }
    if (!this.game.isOpen(cell[0], cell[1])) return;
    if (!this.selected) {
      this.selected = cell;
      sfx.tap();
      return;
    }
    const [r, c] = this.selected;
    if (r === cell[0] && c === cell[1]) { this.selected = null; return; }
    if (Math.abs(r - cell[0]) + Math.abs(c - cell[1]) === 1) {
      this.selected = null;
      this.trySwap([r, c], cell);
    } else {
      this.selected = cell;
      sfx.tap();
    }
  }

  trySwap(a, b) {
    if (this.busy) {
      // don't make fast players wait: finish the current animation now, then swap
      this.queued = [a, b];
      this.fastForward();
      return;
    }
    if (!this.game.canAct()) return;
    if (!this.game.isOpen(b[0], b[1]) || !this.game.gem(a[0], a[1]) || !this.game.gem(b[0], b[1])) return;
    const res = this.game.swap(a, b);
    if (res.steps.length) this.play(res.steps);
  }

  // ---------- drawing ----------
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    try {
      this.update(now);
      this.draw(now);
    } catch (err) {
      // finish any animation that was mid-flight so the game never gets stuck
      for (const sp of this.sprites.values()) if (sp.anim) sp.anim.dur = 1;
      this.effects = [];
      if (!this.loggedDrawError) { this.loggedDrawError = true; console.warn('draw recovered', err); }
    }
  }

  update(now) {
    for (const sp of this.sprites.values()) {
      if (sp.flash > 0) sp.flash = Math.max(0, sp.flash - 0.04);
      const a = sp.anim;
      if (!a) continue;
      const t = Math.min(1, (now - a.t0) / a.dur);
      const k = a.easing(t);
      for (const p of ['x', 'y', 'scale', 'alpha']) if (a.to[p] !== undefined) sp[p] = a.from[p] + (a.to[p] - a.from[p]) * k;
      if (t >= 1) { sp.anim = null; a.resolve(); }
    }
    const dt = 1 / 60;
    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.star ? 2 : 9) * dt; p.life -= dt * (p.star ? 1.4 : 1.6);
      if (p.star) p.rot += dt * 4;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const q of this.confetti) { q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vr * dt; q.vx *= 0.99; if (q.y > this.game.rows + 1) q.life = 0; }
    this.confetti = this.confetti.filter((q) => q.life > 0);
    this.effects = this.effects.filter((e) => now - e.t0 < e.dur);
    this.popups = this.popups.filter((p) => now - p.t0 < (p.dur || 900));
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.06);
  }

  draw(now) {
    const ctx = this.ctx, dpr = this.dpr, C = this.cell;
    const g = this.game;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const sx = this.shake ? (Math.random() - 0.5) * 8 * this.shake : 0;
    const sy = this.shake ? (Math.random() - 0.5) * 8 * this.shake : 0;
    ctx.translate(this.ox + sx, this.oy + sy);

    // the board: a sea-glass tray (drawn once per size, then reused)
    if (!this.tray) this.tray = drawTray(g, C, dpr);
    ctx.drawImage(this.tray.canvas, -this.tray.pad, -this.tray.pad, this.tray.w, this.tray.h);
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        if (g.hole[r][c]) continue;
        const x = c * C, y = r * C;
        const j = this.viewJelly[r][c];
        if (j > 0) {
          ctx.fillStyle = j > 1 ? 'rgba(60,230,120,0.85)' : 'rgba(90,240,150,0.6)';
          roundRect(ctx, x + 2, y + 2, C - 4, C - 4, C * 0.16);
          ctx.fill();
          ctx.strokeStyle = j > 1 ? '#eaffb0' : 'rgba(220,255,200,0.95)';
          ctx.lineWidth = j > 1 ? 4 : 2.5;
          ctx.stroke();
          // little algae fronds
          ctx.strokeStyle = 'rgba(20,110,50,0.6)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x + C * 0.2, y + C * 0.85); ctx.quadraticCurveTo(x + C * 0.12, y + C * 0.7, x + C * 0.22, y + C * 0.6);
          ctx.moveTo(x + C * 0.8, y + C * 0.85); ctx.quadraticCurveTo(x + C * 0.9, y + C * 0.72, x + C * 0.78, y + C * 0.62);
          ctx.stroke();
        }
      }

    // selection / cursor / hint
    const hl = (cell, color, w = 3) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      roundRect(ctx, cell[1] * C + 2, cell[0] * C + 2, C - 4, C - 4, C * 0.18);
      ctx.stroke();
    };
    if (this.selected) {
      // a soft glowing pulse around the creature you picked
      const pulse = this.reduced ? 0.5 : 0.5 + 0.5 * Math.sin(now / 140);
      ctx.save();
      ctx.shadowColor = 'rgba(255,240,160,0.95)';
      ctx.shadowBlur = 8 + pulse * 10;
      hl(this.selected, `rgba(255,250,215,${0.75 + pulse * 0.25})`, 3 + pulse * 1.5);
      ctx.restore();
    }
    if (this.cursor) hl(this.cursor, '#FFD45E', 2);

    // gems
    let hintIds = null;
    if (this.hint) {
      const [a, b] = this.hint;
      hintIds = new Set([g.gem(a[0], a[1])?.id, g.gem(b[0], b[1])?.id]);
    }
    const S = this.spriteSize;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, g.cols * C, g.rows * C);
    ctx.clip();
    const drawSprite = (sp, onTop) => {
      if (sp.alpha <= 0.01) return;
      let scale = sp.scale;
      let yoff = 0;
      let gx = 0, gy = 0;
      const grabbed = this.grab && this.grab.id === sp.id;
      if (grabbed) { gx = this.grab.dx * C; gy = this.grab.dy * C; }
      if (onTop) scale *= 1.12; // picked up
      if (hintIds && hintIds.has(sp.id)) {
        const t = (now - this.hintT0) / 1000;
        scale *= 1 + 0.08 * Math.sin(t * 8);
        yoff = -Math.abs(Math.sin(t * 4)) * C * 0.06;
      }
      if (sp.special === SPECIAL.RAINBOW && !this.reduced) scale *= 1 + 0.04 * Math.sin(now / 200);
      // idle creatures breathe gently, each in its own rhythm
      if (!this.reduced && !sp.anim && !onTop) scale *= 1 + 0.018 * Math.sin(now / 520 + sp.phase * 6.283);
      // landing: a quick squash and bounce back
      let sqx = 1, sqy = 1;
      if (!this.reduced && sp.land && now - sp.land < 260) {
        const k = (now - sp.land) / 260, amt = Math.sin(k * Math.PI) * (1 - k) * 0.22;
        sqx = 1 + amt; sqy = 1 - amt;
        yoff += C * 0.94 * scale * (1 - sqy) / 2; // squash towards the floor of the cell
      } else if (sp.land) sp.land = 0;
      const img = sprite(sp.color, sp.special, S);
      const size = C * 0.94 * scale;
      const cx = sp.x * C + C / 2 + gx, cy = sp.y * C + C / 2 + yoff + gy;
      if (onTop) { // a soft shadow under the lifted shell
        ctx.globalAlpha = 0.28 * sp.alpha;
        ctx.fillStyle = '#001022';
        ctx.beginPath(); ctx.ellipse(cx + C * 0.04, cy + size * 0.42, size * 0.38, size * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = sp.alpha;
      const w = size * sqx, h = size * sqy;
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      if (sp.flash > 0) {
        ctx.globalAlpha = sp.flash * 0.7;
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, size * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const lifted = (sp) => this.top.has(sp.id) || (this.grab && this.grab.id === sp.id);
    for (const sp of this.sprites.values()) if (!lifted(sp)) drawSprite(sp, false);
    for (const sp of this.sprites.values()) if (lifted(sp)) drawSprite(sp, true);
    ctx.globalAlpha = 1;
    ctx.restore();

    // kelp wrapped around held shells
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) if (this.viewLock[r]?.[c] > 0) drawKelp(ctx, c * C, r * C, C, now, this.reduced);

    // crates (drawn over empty cells)
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        const hp = this.viewCrate[r][c];
        if (this.viewInk[r]?.[c]) drawInk(ctx, c * C, r * C, C, now, this.reduced, r * 7 + c * 13);
        else if (hp > 0) drawCrate(ctx, c * C, r * C, C, hp);
      }

    // effects
    for (const e of this.effects) {
      if (now < e.t0) continue;
      const t = Math.max(0, Math.min(1, (now - e.t0) / e.dur));
      ctx.globalAlpha = 1 - t;
      if (e.kind === 'line') {
        const w = (e.width || 1) * C * (0.5 + 0.5 * (1 - t));
        ctx.fillStyle = 'rgba(180,240,255,0.85)';
        if (e.dir === 'h') ctx.fillRect(0, e.r * C + C / 2 - w / 2, g.cols * C, w);
        else ctx.fillRect(e.c * C + C / 2 - w / 2, 0, w, g.rows * C);
      } else if (e.kind === 'bomb' || e.kind === 'nova') {
        const rad = (e.kind === 'nova' ? Math.max(g.rows, g.cols) : (e.radius + 0.5)) * C * (0.4 + t);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 6 * (1 - t) + 1;
        ctx.beginPath();
        ctx.arc(e.c * C + C / 2, e.r * C + C / 2, rad, 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.kind === 'star') {
        const k = Math.min(1, t * 1.6);
        const x0 = e.c * C + C / 2, y0 = e.r * C + C / 2, x1 = e.tc * C + C / 2, y1 = e.tr * C + C / 2;
        const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - C * 1.2; // a little arc
        const qx = (1 - k) * (1 - k) * x0 + 2 * (1 - k) * k * mx + k * k * x1;
        const qy = (1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * my + k * k * y1;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(255,200,120,0.55)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, qx, qy); ctx.stroke();
        ctx.font = `${C * 0.8}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000';
        ctx.save(); ctx.translate(qx, qy); ctx.rotate(k * Math.PI * 2); ctx.fillText('⭐', 0, 0); ctx.restore();
      } else if (e.kind === 'inkspread') {
        const k = Math.min(1, t * 1.8);
        const x0 = e.fc * C + C / 2, y0 = e.fr * C + C / 2, x1 = e.c * C + C / 2, y1 = e.r * C + C / 2;
        ctx.globalAlpha = 0.85 * (1 - t * 0.6);
        ctx.fillStyle = '#2d1f4a';
        ctx.beginPath();
        ctx.arc(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, C * (0.18 + 0.3 * k), 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === 'snip') {
        // the kelp springs apart
        const x0 = e.c * C + C / 2, y0 = e.r * C + C / 2, spread = C * (0.2 + t * 0.6);
        ctx.strokeStyle = '#3f9a45';
        ctx.lineWidth = C * 0.09 * (1 - t) + 1;
        ctx.lineCap = 'round';
        for (const s2 of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(x0 + s2 * spread * 0.3, y0 - C * 0.35);
          ctx.quadraticCurveTo(x0 + s2 * spread, y0, x0 + s2 * spread * 0.4, y0 + C * 0.38);
          ctx.stroke();
        }
      } else if (e.kind === 'pop') {
        // a bright ring that blooms where a creature popped
        const rad = C * (0.25 + t * 0.45);
        ctx.strokeStyle = e.color;
        ctx.lineWidth = C * 0.09 * (1 - t) + 0.5;
        ctx.beginPath(); ctx.arc(e.c * C + C / 2, e.r * C + C / 2, rad, 0, Math.PI * 2); ctx.stroke();
      } else if (e.kind === 'make') {
        const rad = C * (0.3 + t * 0.9);
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 5 * (1 - t) + 1;
        ctx.beginPath(); ctx.arc(e.c * C + C / 2, e.r * C + C / 2, rad, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * (1 - t);
        ctx.beginPath(); ctx.arc(e.c * C + C / 2, e.r * C + C / 2, rad * 0.75, 0, Math.PI * 2); ctx.stroke();
      } else if (e.kind === 'rainbow') {
        ctx.strokeStyle = `hsl(${(now / 3) % 360},90%,75%)`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (const [r, c] of e.targets) {
          ctx.moveTo(e.c * C + C / 2, e.r * C + C / 2);
          ctx.lineTo(c * C + C / 2, r * C + C / 2);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // collected creatures swim up to the goal counter above the board
    if (this.flyers?.length) {
      for (const f of this.flyers) {
        const t = Math.max(0, Math.min(1, (now - f.t0) / 520));
        const e = t * t * (3 - 2 * t);
        const x = (f.x + (g.cols / 2 - f.x) * e) * C, y = (f.y + (-0.8 - f.y) * e) * C - Math.sin(e * Math.PI) * C;
        ctx.globalAlpha = 1 - t * 0.6;
        const sz = C * (0.7 - e * 0.3);
        ctx.drawImage(sprite(f.color, 0, Math.round(sz * this.dpr)), x - sz / 2, y - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
      this.flyers = this.flyers.filter((f) => now - f.t0 < 520);
    }

    // high tide wave over the bottom row
    if (this.tideWave && now - this.tideWave < 700) {
      const t = (now - this.tideWave) / 700;
      ctx.fillStyle = `rgba(127, 212, 255, ${0.45 * (1 - t)})`;
      ctx.fillRect(-C * 0.1 + (t - 0.5) * C * g.cols * 0.4, (g.rows - 1) * C, C * (g.cols + 0.2), C);
    }
    // particles
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      if (p.star) starPath(ctx, p.x * C, p.y * C, p.size * C * (0.6 + 0.4 * Math.sin(p.life * 9)), p.rot);
      else ctx.arc(p.x * C, p.y * C, p.size * C, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // confetti
    for (const q of this.confetti) {
      ctx.save();
      ctx.translate(q.x * C, q.y * C);
      ctx.rotate(q.rot);
      ctx.fillStyle = q.color;
      ctx.fillRect(-q.w * C / 2, -q.h * C / 2, q.w * C, q.h * C);
      ctx.restore();
    }
    // popups
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.popups) {
      const dur = p.dur || 900;
      const t = (now - p.t0) / dur;
      const big = p.big || 0;
      const size = big ? C * 0.9 * big * (t < 0.15 ? ease.outBack(t / 0.15) : 1) : C * 0.44 * (t < 0.12 ? 0.6 + 0.4 * ease.outBack(t / 0.12) : 1);
      ctx.font = `800 ${Math.max(10, size)}px ui-rounded, "Nunito", system-ui, sans-serif`;
      ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
      const y = (p.y - (big ? 0 : t * 0.8)) * C;
      ctx.lineWidth = big ? 6 : 4;
      ctx.strokeStyle = 'rgba(10,30,70,0.8)';
      ctx.strokeText(p.text, p.x * C, y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x * C, y);
    }
    ctx.globalAlpha = 1;
  }
}

/** Kelp wrapped around a held shell: two crossing fronds, a knot and a few leaves. */
/** Squid ink: a dark, slowly swirling cloud with a couple of glints. */
function drawInk(ctx, x, y, C, now, still, seed) {
  const cx = x + C / 2, cy = y + C / 2;
  const t = still ? 0 : now / 900 + seed;
  ctx.save();
  const grad = ctx.createRadialGradient(cx - C * 0.1, cy - C * 0.12, C * 0.05, cx, cy, C * 0.55);
  grad.addColorStop(0, '#4a3477');
  grad.addColorStop(1, '#1c1233');
  ctx.fillStyle = grad;
  ctx.beginPath();
  // a puffy blob: 7 overlapping lobes that breathe a little
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + t * 0.2;
    const rr = C * (0.2 + 0.03 * Math.sin(t * 1.7 + i * 1.3));
    const lx = cx + Math.cos(a) * C * 0.22, ly = cy + Math.sin(a) * C * 0.22;
    ctx.moveTo(lx + rr, ly);
    ctx.arc(lx, ly, rr, 0, Math.PI * 2);
  }
  ctx.moveTo(cx + C * 0.26, cy);
  ctx.arc(cx, cy, C * 0.26, 0, Math.PI * 2);
  ctx.fill();
  // swirl
  ctx.strokeStyle = 'rgba(190,160,255,0.45)';
  ctx.lineWidth = Math.max(1.5, C * 0.035);
  ctx.beginPath();
  for (let k = 0; k <= 20; k++) {
    const a = t + k * 0.45, rad = C * 0.02 + k * C * 0.011;
    const px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
    if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  // glints
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.arc(cx - C * 0.17, cy - C * 0.17, C * 0.045, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + C * 0.15, cy + C * 0.12, C * 0.025, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawKelp(ctx, x, y, C, now, still) {
  const sway = still ? 0 : Math.sin(now / 700 + x * 0.05) * C * 0.02;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(20,70,25,0.55)';
  ctx.lineWidth = C * 0.13;
  const fronds = () => {
    ctx.beginPath();
    ctx.moveTo(x + C * 0.12, y + C * 0.18);
    ctx.bezierCurveTo(x + C * 0.45 + sway, y + C * 0.35, x + C * 0.55 - sway, y + C * 0.6, x + C * 0.88, y + C * 0.84);
    ctx.moveTo(x + C * 0.88, y + C * 0.16);
    ctx.bezierCurveTo(x + C * 0.55 + sway, y + C * 0.4, x + C * 0.45 - sway, y + C * 0.62, x + C * 0.12, y + C * 0.86);
    ctx.stroke();
  };
  fronds(); // dark under-stroke
  ctx.strokeStyle = '#5fb848';
  ctx.lineWidth = C * 0.075;
  fronds();
  ctx.strokeStyle = 'rgba(200,255,170,0.55)';
  ctx.lineWidth = C * 0.022;
  fronds(); // highlight
  // knot in the middle
  ctx.fillStyle = '#3f8f35';
  ctx.beginPath(); ctx.ellipse(x + C / 2, y + C / 2, C * 0.11, C * 0.08, 0.6, 0, Math.PI * 2); ctx.fill();
  // a few leaves
  ctx.fillStyle = '#76c95a';
  for (const [lx, ly, a] of [[0.2, 0.22, -0.8], [0.8, 0.2, 0.8], [0.22, 0.8, 0.9], [0.78, 0.82, -0.9]]) {
    ctx.save(); ctx.translate(x + C * lx + sway, y + C * ly); ctx.rotate(a);
    ctx.beginPath(); ctx.ellipse(0, 0, C * 0.08, C * 0.035, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawCrate(ctx, x, y, C, hp) {
  const p = C * 0.06;
  ctx.fillStyle = hp > 1 ? '#8a5a2b' : '#b77b3f';
  roundRect(ctx, x + p, y + p, C - 2 * p, C - 2 * p, C * 0.12);
  ctx.fill();
  ctx.strokeStyle = '#5a3816';
  ctx.lineWidth = Math.max(2, C * 0.05);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + p * 2, y + p * 2); ctx.lineTo(x + C - p * 2, y + C - p * 2);
  ctx.moveTo(x + C - p * 2, y + p * 2); ctx.lineTo(x + p * 2, y + C - p * 2);
  ctx.stroke();
  // barnacles
  ctx.fillStyle = '#e8e2cf';
  for (const [bx, by] of [[0.25, 0.3], [0.7, 0.72], [0.72, 0.28]]) {
    ctx.beginPath();
    ctx.arc(x + C * bx, y + C * by, C * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
  if (hp > 1) {
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${C * 0.3}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(hp), x + C / 2, y + C / 2);
  }
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A four-pointed sparkle. */
function starPath(ctx, x, y, r, rot) {
  for (let i = 0; i < 8; i++) {
    const a = rot + (i * Math.PI) / 4, rr = i % 2 ? r * 0.38 : r;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * The board's tray: a shadow, a light sea-glass rim and a deep inner frame that
 * follow the board's shape (holes included), then softly checkered cells with a
 * glassy sheen. Drawn once per size into an offscreen canvas.
 */
function drawTray(g, C, dpr) {
  const pad = Math.max(8, Math.round(C * 0.16));
  const w = g.cols * C + pad * 2, h = g.rows * C + pad * 2;
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(pad, pad);
  const cells = [];
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (!g.hole[r][c]) cells.push([r, c]);
  const open = (r, c) => r < 0 || c < 0 || r >= g.rows || c >= g.cols || g.hole[r][c];
  // the union of all cells, grown outwards, with only the outside corners rounded
  const shape = (grow, rad) => {
    ctx.beginPath();
    for (const [r, c] of cells) {
      const up = open(r - 1, c), dn = open(r + 1, c), lf = open(r, c - 1), rt = open(r, c + 1);
      // grow only on sides that face the outside, so neighbouring cells join seamlessly
      const x0 = c * C - (lf ? grow : 0), x1 = (c + 1) * C + (rt ? grow : 0);
      const y0 = r * C - (up ? grow : 0), y1 = (r + 1) * C + (dn ? grow : 0);
      const tl = up && lf ? rad : 0, tr = up && rt ? rad : 0, br = dn && rt ? rad : 0, bl = dn && lf ? rad : 0;
      ctx.moveTo(x0 + tl, y0);
      ctx.lineTo(x1 - tr, y0); if (tr) ctx.arcTo(x1, y0, x1, y0 + tr, tr);
      ctx.lineTo(x1, y1 - br); if (br) ctx.arcTo(x1, y1, x1 - br, y1, br);
      ctx.lineTo(x0 + bl, y1); if (bl) ctx.arcTo(x0, y1, x0, y1 - bl, bl);
      ctx.lineTo(x0, y0 + tl); if (tl) ctx.arcTo(x0, y0, x0 + tl, y0, tl);
      ctx.closePath();
    }
  };
  // soft shadow under the whole tray
  ctx.save();
  ctx.shadowColor = 'rgba(0,12,40,0.45)'; ctx.shadowBlur = pad * 0.9; ctx.shadowOffsetY = pad * 0.35;
  shape(pad * 0.8, C * 0.22); ctx.fillStyle = '#9fdcff'; ctx.fill();
  ctx.restore();
  // light sea-glass rim
  const rim = ctx.createLinearGradient(0, -pad, 0, g.rows * C + pad);
  rim.addColorStop(0, '#d8f4ff'); rim.addColorStop(0.5, '#8fd3f5'); rim.addColorStop(1, '#5fb0e0');
  shape(pad * 0.8, C * 0.22); ctx.fillStyle = rim; ctx.fill();
  // deep inner frame
  shape(pad * 0.4, C * 0.18); ctx.fillStyle = '#123e7a'; ctx.fill();
  // cells: gently checkered, lighter at the top of each like water catching light
  for (const [r, c] of cells) {
    const x = c * C, y = r * C;
    const cg = ctx.createLinearGradient(0, y, 0, y + C);
    const light = (r + c) % 2 === 0;
    cg.addColorStop(0, light ? 'rgba(120,200,255,0.55)' : 'rgba(90,170,240,0.45)');
    cg.addColorStop(1, light ? 'rgba(40,120,210,0.55)' : 'rgba(30,95,185,0.5)');
    ctx.fillStyle = cg;
    roundRect(ctx, x + 1.5, y + 1.5, C - 3, C - 3, C * 0.18);
    ctx.fill();
  }
  // a glassy sheen across the top part of the board
  ctx.save();
  shape(0, C * 0.16); ctx.clip();
  const sheen = ctx.createLinearGradient(0, 0, g.cols * C * 0.6, g.rows * C);
  sheen.addColorStop(0, 'rgba(255,255,255,0.16)'); sheen.addColorStop(0.35, 'rgba(255,255,255,0.04)'); sheen.addColorStop(0.36, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen; ctx.fillRect(0, 0, g.cols * C, g.rows * C);
  ctx.restore();
  return { canvas: cv, pad, w, h };
}
