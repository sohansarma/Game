// Shell Solitaire renderer + input. Every card glides to where the rules put
// it (so draws, moves and undo all animate for free), turned cards flip,
// cards landing on the foundations sparkle, and a solved deal ends in a
// bouncing card waterfall. Tap a card to send it to its best spot, or drag.
import { SUITS, RANKS, suitOf, rankOf, isRed, WASTE, FOUND } from './solitaire.js';
import { Particles, ease, roundRect, fitCanvas, clamp } from './fx.js';
import { sfx, haptic } from '../audio.js';

const SUIT_COL = ['#1b2340', '#e53950', '#f06a1d', '#1f6b5c'];

export default class SolitaireView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.pos = new Map();     // card -> {x, y, flip}
    this.drag = null;
    this.destroyed = false;
    this.cascade = null;
    this.hintAt = null;
    this.idle = performance.now();
    this.resize();
    // deal: cards start stacked on the stock and fly out
    for (let c = 0; c < 52; c++) this.pos.set(c, { x: this.slot(-1).x, y: this.slot(-1).y, flip: 0, delay: 0 });
    let d = 0;
    this.sim.tab.forEach((p) => p.forEach((x) => { this.pos.get(x.c).delay = (this.reduced ? 0 : d++ * 28); }));
    this.dealT0 = performance.now();
    if (!this.reduced) sfx.shuffle();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => this.down(e);
    this.onMove = (e) => this.moveP(e);
    this.onUp = (e) => this.up(e);
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    this.onKey = (e) => {
      if (document.querySelector('.modal.open')) return;
      if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.undo(); }
      else if (e.key === ' ') { e.preventDefault(); this.draw(); }
      else if (e.key === 'h') this.hint();
    };
    window.addEventListener('keydown', this.onKey);
    this.controls.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'undo') this.undo();
      else if (a === 'hint') this.hint();
      else if (a === 'auto') this.autoFinish();
      else if (a === 'end') this.hooks.onQuit?.();
    };
    this.renderControls();
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.autoTimer);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    this.controls.onclick = null;
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    // big cards: the whole width, taller cards and wider fans (the tableau grows into the free felt)
    const gap = Math.max(3, Math.min(8, W * 0.009));
    const cw = Math.min((W - gap * 8) / 7, (H - 20) / 6.6);
    this.cw = cw; this.ch = cw * 1.5; this.gap = gap;
    this.x0 = (W - (cw * 7 + gap * 6)) / 2;
    this.top = Math.min(18, Math.max(6, H * 0.015));
    this.tabY = this.top + this.ch + gap * 2;
  }

  /** Top-row slot: -1 stock, 7 waste, 8–11 foundations. */
  slot(place) {
    const col = place === -1 ? 0 : place === WASTE ? 1 : place - FOUND + 3;
    return { x: this.x0 + col * (this.cw + this.gap), y: this.top };
  }
  colX(i) { return this.x0 + i * (this.cw + this.gap); }

  /** Where every card should be right now. */
  layout() {
    const s = this.sim, out = new Map();
    const st = this.slot(-1);
    s.stock.forEach((c, i) => out.set(c, { x: st.x - Math.min(i, 6) * 0.4, y: st.y - Math.min(i, 6) * 0.4, up: false, z: i }));
    const w = this.slot(WASTE);
    const n = s.waste.length;
    // draw one: only the top card (and a sliver of the one under it) is in play
    s.waste.forEach((c, i) => { const k = Math.max(0, i - (n - 2)); out.set(c, { x: w.x + k * this.cw * 0.16, y: w.y, up: true, z: 100 + i }); });
    s.found.forEach((f, fi) => { const p = this.slot(FOUND + fi); f.forEach((c, i) => out.set(c, { x: p.x, y: p.y, up: true, z: 200 + i })); });
    const room = this.H - this.tabY - this.ch - 6;
    s.tab.forEach((p, ti) => {
      const downs = p.filter((x) => !x.up).length, ups = p.length - downs;
      let dOff = this.ch * 0.14, uOff = this.ch * 0.33;
      const need = downs * dOff + Math.max(0, ups - 1) * uOff;
      if (need > room && need > 0) { const k = room / need; dOff *= k; uOff *= k; }
      let y = this.tabY;
      p.forEach((x, i) => { out.set(x.c, { x: this.colX(ti), y, up: x.up, z: 300 + i, pile: ti, idx: i }); y += x.up ? uOff : dOff; });
    });
    return out;
  }

  // ------------------------------------------------------------ input
  hit(px, py) {
    const s = this.sim;
    const inR = (x, y) => px >= x && px <= x + this.cw && py >= y && py <= y + this.ch;
    const L = this.layout();
    // tableau: topmost card under the finger
    for (let t = 0; t < 7; t++) {
      const p = s.tab[t];
      for (let i = p.length - 1; i >= 0; i--) {
        const q = L.get(p[i].c);
        const h = i === p.length - 1 ? this.ch : Math.min(this.ch, L.get(p[i + 1].c).y - q.y);
        if (px >= q.x && px <= q.x + this.cw && py >= q.y && py <= q.y + h) return p[i].up ? { from: t, n: p.length - i } : { from: t, n: 0, hidden: true };
      }
      if (!p.length && inR(this.colX(t), this.tabY)) return { empty: t };
    }
    const st = this.slot(-1);
    if (inR(st.x, st.y)) return { stock: true };
    if (s.waste.length) { const q = L.get(s.waste[s.waste.length - 1]); if (inR(q.x, q.y)) return { from: WASTE, n: 1 }; }
    for (let f = 0; f < 4; f++) { const q = this.slot(FOUND + f); if (s.found[f].length && inR(q.x, q.y)) return { from: FOUND + f, n: 1 }; }
    return null;
  }
  /** Drop target under a point (for drags). */
  target(px, py) {
    for (let f = 0; f < 4; f++) { const q = this.slot(FOUND + f); if (px >= q.x - 6 && px <= q.x + this.cw + 6 && py >= q.y - 6 && py <= q.y + this.ch + 6) return FOUND + f; }
    for (let t = 0; t < 7; t++) { const x = this.colX(t); if (px >= x - this.gap / 2 && px <= x + this.cw + this.gap / 2 && py >= this.tabY - 10) return t; }
    return -1;
  }
  point(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  down(e) {
    if (this.sim.over || this.cascade || this.autoing) return;
    const { x, y } = this.point(e);
    const h = this.hit(x, y);
    this.idle = performance.now();
    this.hintAt = null;
    if (!h) return;
    if (h.stock) { this.draw(); return; }
    if (!h.n) return;
    const cards = this.sim.pickup(h.from, h.n);
    if (!cards) { this.nope(); return; }
    const p0 = this.pos.get(cards[0]);
    this.drag = { ...h, cards, sx: x, sy: y, dx: x - p0.x, dy: y - p0.y, moved: false, x, y };
  }
  moveP(e) {
    if (!this.drag) return;
    const { x, y } = this.point(e);
    this.drag.x = x; this.drag.y = y;
    if (Math.hypot(x - this.drag.sx, y - this.drag.sy) > 8) this.drag.moved = true;
  }
  up(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moved) { // a tap: send it to its best spot
      if (d.from >= FOUND) { this.nope(d.cards); return; } // home cards come back down only by dragging
      const to = this.sim.bestTarget(d.from, d.n);
      if (to < 0) { this.nope(d.cards); return; }
      this.doMove(d.from, d.n, to);
      return;
    }
    const to = this.target(d.x - d.dx + this.cw / 2, d.y - d.dy + this.ch / 3);
    if (to >= 0 && this.sim.legal(d.from, d.n, to)) this.doMove(d.from, d.n, to);
    else sfx.bad();
  }

  nope(cards) {
    sfx.bad();
    haptic(10);
    this.wiggle = { cards: cards || [], t0: performance.now() };
  }

  draw() {
    if (this.sim.over) return;
    const wasEmpty = !this.sim.stock.length;
    if (!this.sim.draw().ok) return;
    if (wasEmpty) sfx.shuffle(); else sfx.card(0.3);
    this.after();
  }

  doMove(from, n, to) {
    const res = this.sim.move(from, n, to);
    if (!res.ok) return;
    if (to >= FOUND) {
      sfx.match(Math.min(6, 1 + Math.floor(this.sim.found[to - FOUND].length / 3)));
      const q = this.slot(to);
      if (!this.reduced) this.fx.stars(q.x + this.cw / 2, q.y + this.ch / 2, 8, this.cw * 0.6);
      const c = this.sim.found[to - FOUND].at(-1);
      if (rankOf(c) === 12) { this.fx.text(q.x + this.cw / 2, q.y + this.ch + 14, `${SUITS[suitOf(c)]} complete!`, '#ffe066', 16); sfx.fanfare(2); }
    } else sfx.card(0.5);
    if (res.flipped !== null) { const p = this.pos.get(res.flipped); if (p) p.flip = 0; }
    haptic(8);
    if (res.bonus) this.win(res.bonus);
    this.after();
  }

  undo() {
    if (this.cascade || this.autoing) return;
    if (!this.sim.undo().ok) return;
    sfx.swap();
    this.after();
  }

  hint() {
    if (this.sim.over) return;
    const h = this.sim.useHint();
    if (h) {
      this.hintAt = { ...h, t0: performance.now() }; sfx.tap(); this.after(true);
      if (h.free) this.fx.text(this.W / 2, this.H * 0.5, 'Tap the deck for a new card (free tip)', '#fff', 17);
    }
    else this.fx.text(this.W / 2, this.H / 2, 'No moves left – try Undo', '#fff', 20);
  }

  autoFinish() {
    if (!this.sim.canAutoFinish() || this.autoing) return;
    this.autoing = true;
    const step = () => {
      if (this.destroyed) return;
      const m = this.sim.autoStep();
      if (!m) { this.autoing = false; this.renderControls(); return; }
      if (m.draw) this.draw(); else this.doMove(m.from, m.n, m.to);
      if (!this.sim.over) this.autoTimer = setTimeout(step, this.reduced ? 30 : 90);
      else this.autoing = false;
    };
    step();
  }

  after(keepHint = false) {
    if (!keepHint) this.hintAt = null;
    this.idle = performance.now();
    const stuck = this.sim.isStuck();
    if (stuck && !this.stuck) { sfx.bad?.(); this.fx.text(this.W / 2, this.H * 0.55, 'No more moves', '#ffe066', 24); }
    this.stuck = stuck;
    this.hooks.onChange?.(this.sim);
    this.renderControls();
  }

  win(bonus) {
    sfx.win();
    haptic(40);
    if (!this.reduced) this.fx.confetti(this.W, this.H, 140);
    this.fx.text(this.W / 2, this.H * 0.45, `Solved! +${bonus}`, '#ffe066', 34);
    // the classic bouncing waterfall, from the foundations
    const cards = [];
    for (let r = 12; r >= 0; r--) for (let f = 0; f < 4; f++) cards.push({ c: f * 13 + r, f });
    this.cascade = { t0: performance.now(), cards: cards.map((k, i) => ({ ...k, start: i * 45, x: 0, y: 0, vx: 0, vy: 0, live: false })), trail: [] };
    setTimeout(() => { if (!this.destroyed) this.hooks.onOver?.(); }, this.reduced ? 1200 : 3400);
  }

  renderControls() {
    const s = this.sim;
    const auto = s.canAutoFinish();
    const html = `<div class="sol-ctl">
      <button class="btn sm ghost" data-a="undo" ${s.history.length && !s.over ? '' : 'disabled'}>↶ Undo</button>
      ${auto ? '<button class="btn sm green sol-auto" data-a="auto">✨ Finish it!</button>' : this.stuck && !s.over ? '<button class="btn sm green pulse" data-a="end">🏁 No moves – end deal</button>' : `<span class="sol-stat">🐚 ${s.foundCount}/52 · ${s.moves} move${s.moves === 1 ? '' : 's'}</span>`}
      <button class="btn sm ghost ${this.nudge ? 'pulse' : ''}" data-a="hint" ${s.over ? 'disabled' : ''}>💡 Hint −20</button></div>`;
    if (html !== this.lastCtl) { this.controls.innerHTML = html; this.lastCtl = html; }
  }

  // ------------------------------------------------------------ loop
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // nudge with a hint after a long pause
    // stuck for a while: the Hint button glows (a hint costs points, so it's your call)
    const nudge = !this.sim.over && !this.drag && now - this.idle > 20000;
    if (nudge !== !!this.nudge) { this.nudge = nudge; this.renderControls(); }
    const L = this.layout();
    const k = this.reduced ? 1 : 1 - Math.exp(-dt * 16);
    for (const [c, t] of L) {
      const p = this.pos.get(c);
      if (now - this.dealT0 < (p.delay || 0)) continue;
      p.x += (t.x - p.x) * k; p.y += (t.y - p.y) * k;
      p.flip = t.up ? Math.min(1, p.flip + dt * (this.reduced ? 99 : 5)) : Math.max(0, p.flip - dt * (this.reduced ? 99 : 5));
      p.z = t.z;
    }
    this.fx.update(dt);
    this.draw2(now, L, dt);
  }

  draw2(now, L, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.drawSlots(now);
    if (this.cascade) { this.drawCascade(now, dt); this.fx.draw(ctx); return; }
    const dragSet = new Set(this.drag?.moved ? this.drag.cards : []);
    const order = [...L.keys()].sort((a, b) => L.get(a).z - L.get(b).z);
    for (const c of order) {
      if (dragSet.has(c)) continue;
      const p = this.pos.get(c);
      let wx = 0;
      if (this.wiggle?.cards.includes(c)) { const t = (now - this.wiggle.t0) / 300; if (t < 1) wx = Math.sin(t * 20) * 5 * (1 - t); }
      this.drawCard(c, p.x + wx, p.y, p.flip);
    }
    if (this.drag?.moved) {
      const x = this.drag.x - this.drag.dx, y = this.drag.y - this.drag.dy;
      const off = this.drag.cards.length > 1 ? L.get(this.drag.cards[1]).y - L.get(this.drag.cards[0]).y : 0;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8;
      this.drag.cards.forEach((c, i) => { const p = this.pos.get(c); p.x = x; p.y = y + i * off; this.drawCard(c, x, y + i * off, 1, 1.04); });
      ctx.restore();
    }
    this.drawHint(now, L);
    this.fx.draw(ctx);
  }

  drawSlots(now) {
    const { ctx } = this;
    const slots = [[-1, ''], [WASTE, ''], [FOUND, ''], [FOUND + 1, ''], [FOUND + 2, ''], [FOUND + 3, '']];
    ctx.save();
    for (const [pl] of slots) {
      const q = this.slot(pl);
      roundRect(ctx, q.x, q.y, this.cw, this.ch, this.cw * 0.1);
      ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `${Math.round(this.cw * 0.42)}px system-ui`;
      if (pl >= FOUND) ctx.fillText(SUITS[pl - FOUND], q.x + this.cw / 2, q.y + this.ch / 2);
      if (pl === -1 && !this.sim.stock.length) ctx.fillText(this.sim.waste.length ? '↻' : '', q.x + this.cw / 2, q.y + this.ch / 2);
    }
    for (let t = 0; t < 7; t++) {
      if (this.sim.tab[t].length) continue;
      roundRect(ctx, this.colX(t), this.tabY, this.cw, this.ch, this.cw * 0.1);
      ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = `800 ${Math.round(this.cw * 0.32)}px ui-rounded, system-ui`;
      ctx.fillText('K', this.colX(t) + this.cw / 2, this.tabY + this.ch / 2);
    }
    ctx.restore();
  }

  drawCard(c, x, y, flip, scale = 1) {
    const { ctx, cw, ch } = this;
    // flip: 0 = back, 1 = face; squash horizontally through the middle
    const f = ease.inOutCubic(clamp(flip, 0, 1));
    const sx = Math.abs(Math.cos(f * Math.PI)) * scale || 0.02;
    const face = f > 0.5;
    ctx.save();
    ctx.translate(x + cw / 2, y + ch / 2);
    ctx.scale(sx, scale);
    ctx.translate(-cw / 2, -ch / 2);
    const r = cw * 0.1;
    ctx.shadowColor = 'rgba(0,0,0,0.28)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
    roundRect(ctx, 0, 0, cw, ch, r);
    if (face) {
      ctx.fillStyle = '#fffdf7'; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.stroke();
      const col = SUIT_COL[suitOf(c)];
      const rk = RANKS[rankOf(c)], st = SUITS[suitOf(c)];
      ctx.fillStyle = col;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.font = `900 ${Math.round(cw * 0.34)}px ui-rounded, system-ui, sans-serif`;
      ctx.fillText(rk, cw * 0.08, ch * 0.04);
      ctx.font = `${Math.round(cw * 0.3)}px system-ui`;
      ctx.textAlign = 'right';
      ctx.fillText(st, cw * 0.94, ch * 0.05);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (rankOf(c) >= 10) {
        // face cards: a sea-creature royal in a tinted panel
        roundRect(ctx, cw * 0.14, ch * 0.36, cw * 0.72, ch * 0.54, cw * 0.08);
        ctx.fillStyle = isRed(c) ? 'rgba(229,57,80,0.12)' : 'rgba(27,35,64,0.1)'; ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = `${Math.round(cw * 0.46)}px system-ui`;
        ctx.fillText(['🦀', '🧜‍♀️', '🐙'][rankOf(c) - 10], cw / 2, ch * 0.64);
      } else {
        ctx.font = `${Math.round(cw * (rankOf(c) === 0 ? 0.7 : 0.55))}px system-ui`;
        ctx.fillText(st, cw / 2, ch * 0.62);
      }
    } else {
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#29b6f6'); g.addColorStop(1, '#1a3a8f');
      ctx.fillStyle = g; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.save(); roundRect(ctx, 3, 3, cw - 6, ch - 6, r * 0.7); ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1.2;
      for (let k = -ch; k < cw + ch; k += cw * 0.18) { ctx.beginPath(); ctx.arc(k, ch / 2, cw * 0.35, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
      ctx.fillStyle = '#000';
      ctx.font = `${Math.round(cw * 0.42)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🐚', cw / 2, ch / 2);
    }
    ctx.restore();
  }

  drawHint(now, L) {
    const h = this.hintAt;
    if (!h) return;
    const t = (now - h.t0) / 3200;
    if (t > 1) { this.hintAt = null; return; }
    const { ctx } = this;
    const a = 0.5 + 0.5 * Math.sin(t * Math.PI * 6);
    ctx.save();
    ctx.lineWidth = 3; ctx.strokeStyle = `rgba(255,230,80,${a})`; ctx.shadowColor = '#ffe066'; ctx.shadowBlur = 14;
    const ring = (x, y, hgt = this.ch) => { roundRect(ctx, x - 2, y - 2, this.cw + 4, hgt + 4, this.cw * 0.12); ctx.stroke(); };
    if (h.stock) { const q = this.slot(-1); ring(q.x, q.y); }
    else {
      const cards = this.sim.pickup(h.from, h.n);
      if (cards) { const p = L.get(cards[0]); const last = L.get(cards[cards.length - 1]); ring(p.x, p.y, last.y - p.y + this.ch); }
      if (h.to >= FOUND) { const q = this.slot(h.to); ring(q.x, q.y); }
      else { const pile = this.sim.tab[h.to]; const q = pile.length ? L.get(pile[pile.length - 1].c) : { x: this.colX(h.to), y: this.tabY }; ring(q.x, q.y); }
    }
    ctx.restore();
  }

  drawCascade(now, dt) {
    const cs = this.cascade;
    const el = now - cs.t0;
    const { ctx } = this;
    // ghost trail
    for (const g of cs.trail) this.drawCard(g.c, g.x, g.y, 1);
    for (const k of cs.cards) {
      if (el < k.start) { const q = this.slot(FOUND + k.f); this.drawCard(k.c, q.x, q.y, 1); continue; }
      if (!k.live) {
        const q = this.slot(FOUND + k.f);
        k.live = true; k.x = q.x; k.y = q.y;
        k.vx = (k.c % 2 ? -1 : 1) * (80 + (k.c * 37) % 160); k.vy = -120 - (k.c * 53) % 200;
      }
      k.vy += 900 * dt; k.x += k.vx * dt; k.y += k.vy * dt;
      if (k.y + this.ch > this.H) { k.y = this.H - this.ch; k.vy *= -0.72; }
      if (k.x > -this.cw && k.x < this.W && !this.reduced) { cs.trail.push({ c: k.c, x: k.x, y: k.y }); if (cs.trail.length > 260) cs.trail.shift(); }
      this.drawCard(k.c, k.x, k.y, 1);
    }
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Home', value: `🐚 ${sim.foundCount}/52` },
    { label: 'Moves', value: String(sim.moves) },
  ];
}

export const HOW = `<div class="tip">🂡 Build each suit up from <b>A to K</b> on the four foundations at the top right.</div>
<div class="tip">🃏 In the seven piles, stack cards <b>down in alternating colours</b> (a red 6 on a black 7). Only a <b>K</b> can go in an empty pile.</div>
<div class="tip">👆 <b>Tap</b> a card to send it to its best spot, or <b>drag</b> it. Tap the deck to draw one card; when it runs out, tap again to turn the pile over.</div>
<div class="tip">↶ Undo any time (costs 5 points) and 💡 Hint if you're stuck. When every card is face up, tap <b>✨ Finish it!</b> Fewer moves = bigger bonus.</div>`;
