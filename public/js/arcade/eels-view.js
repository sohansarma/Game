// Eels & Ladders renderer: a bright sea board, swaying kelp ladders, wriggly
// eels, glossy racers that hop square by square, a tumbling 3D die and lots
// of splash. Turn flow: tap Roll (or the board); bots move on their own.
import { SIZE, COLOURS, ICONS } from './eels.js';
import { Particles, Shake, ease, roundRect, fitCanvas, clamp, glossyDisc, fitText } from './fx.js';
import { drawDie as drawDie3D, throwPose } from './table.js';
import { sfx, haptic } from '../audio.js';

const EEL_COLOURS = [['#7c4dff', '#b388ff'], ['#00bfa5', '#64ffda'], ['#ff6d00', '#ffab40'], ['#d500f9', '#ea80fc'], ['#2979ff', '#82b1ff'], ['#c51162', '#ff80ab'], ['#558b2f', '#aed581'], ['#6d4c41', '#bcaaa4']];

export default class EelsView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.fx = new Particles();
    this.shake = new Shake();
    this.queue = [];
    this.cur = null;     // running animation step
    this.die = { value: 1, t0: 0, thrown: false };
    this.destroyed = false;
    this.overSent = false;
    this.picking = null; // { dice: [a, b], t0 } – your two dice, waiting for a pick
    this.reset(sim.events || []);
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.onDown = (e) => {
      if (this.picking) {
        const rect = canvas.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
        const i = (this.pickSpots || []).findIndex((q) => Math.hypot(q.x - x, q.y - y) < q.r * 1.3);
        if (i >= 0) this.act(`pick${i}`);
        return;
      }
      this.rollTap();
    };
    canvas.addEventListener('pointerdown', this.onDown);
    this.onKey = (e) => {
      if (document.querySelector('.modal.open')) return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!this.picking) this.rollTap(); }
      else if ((e.key === '1' || e.key === '2') && this.picking) this.act(`pick${Number(e.key) - 1}`);
      else if (e.key === 'b' && this.picking) this.act('bubble');
    };
    window.addEventListener('keydown', this.onKey);
    this.controls.onclick = (e) => { const b = e.target.closest('[data-a]'); if (b) this.act(b.dataset.a); };
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    this.banner();
    this.renderControls();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.obs?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('keydown', this.onKey);
    this.controls.onclick = null;
  }

  get race() { return this.sim.race; }

  /** New board: draw racers where they stand, minus moves still to animate. */
  reset(pending = []) {
    const r = this.race;
    this.shown = r.pos.slice();
    for (let i = pending.length - 1; i >= 0; i--) this.shown[pending[i].p] = pending[i].from;
    this.eelStyle = Object.keys(r.board.eels).map((_, i) => EEL_COLOURS[(i + this.sim.raceNo * 3) % EEL_COLOURS.length]);
    this.playEvents(pending);
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
    const top = 46, bottom = Math.max(64, Math.min(84, H * 0.11));
    // use the full width, then let the squares grow taller to fill the screen
    const avail = H - top - bottom - 10;
    const cw = Math.floor(Math.min(W - 8, avail) / 10);
    const ch = Math.floor(clamp(avail / 10, cw, cw * 1.5));
    this.c = cw;                       // sizes of pieces, eels and ladders
    this.cw = cw; this.ch = ch;
    this.bs = cw * 10; this.bh = ch * 10;
    this.bx = (W - this.bs) / 2; this.by = top + 4;
    this.tray = { y: this.by + this.bh + 8, h: bottom - 4 };
    // a resize clears the canvas: paint straight away so the board never flashes blank
    if (this.last) this.draw(performance.now(), 0);
  }

  sq(n) {
    if (n <= 0) {
      return { x: this.bx + this.c * 0.9, y: this.tray.y + this.tray.h / 2 };
    }
    const r = Math.floor((n - 1) / 10), k = (n - 1) % 10;
    const col = r % 2 === 0 ? k : 9 - k;
    return { x: this.bx + (col + 0.5) * this.cw, y: this.by + (9 - r + 0.5) * this.ch };
  }

  // ------------------------------------------------------------ turn input
  rollTap() {
    if (this.busy() || this.picking) return;
    if (!this.sim.myTurn()) return;
    const res = this.sim.roll();
    if (!res.ok) return;
    this.hooks.onChange?.(this.sim);
    this.showPick(res.pick);
  }

  /** Two dice tumble into the tray; then you pick one. Equal dice need no choice. */
  showPick(dice) {
    this.picking = { dice, t0: performance.now() };
    sfx.dice();
    this.renderControls();
    if (dice[0] === dice[1]) setTimeout(() => { if (!this.destroyed && this.picking?.dice === dice) this.act('pick0'); }, this.reduced ? 150 : 700);
  }

  act(a) {
    if (a === 'roll') return this.rollTap();
    if (!this.picking || this.busy()) return;
    if (performance.now() - this.picking.t0 < (this.reduced ? 80 : 450)) return; // let the dice land first
    if (a === 'bubble') {
      const res = this.sim.bubble();
      if (!res.ok) return;
      sfx.special();
      const q = this.pickSpots?.[0];
      this.fx.bubbles(q?.x || this.W - 60, q?.y || this.tray.y + 30, 16, 40);
      this.hooks.onChange?.(this.sim);
      this.showPick(res.pick);
      return;
    }
    const res = this.sim.pick(a === 'pick1' ? 1 : 0);
    if (!res.ok) return;
    this.die = { ...this.die, value: this.picking.dice[a === 'pick1' ? 1 : 0], thrown: false, owner: this.race.turn };
    this.picking = null;
    haptic(10);
    this.hooks.onChange?.(this.sim);
    this.handle(res);
  }

  handle(res) {
    const evs = res.events;
    this.playEvents(evs);
    if (res.end) this.queueEnd(res.end, res.next || []);
    this.renderControls();
  }

  busy() { return !!this.cur || this.queue.length > 0; }

  playEvents(list) {
    list.forEach((ev) => {
      const fast = ev.p !== 0 && !this.sim.party;
      // your own dice were already shown when you picked; bots throw theirs (quickly)
      if (fast) this.queue.push({ dur: 340, start: () => this.throwDie(ev.die, false, null, ev), tick: () => {}, wait: true });
      this.queueMove(ev, fast);
    });
  }

  throwDie(value, now, after, ev) {
    const t0 = performance.now();
    this.die = { ...this.die, value, t0, thrown: true, owner: ev ? ev.p : this.race.turn };
    sfx.dice();
    if (now) this.queue.push({ dur: 560, start() {}, tick() {}, done: after });
  }

  queueMove(ev, fast) {
    const hop = this.reduced ? 40 : fast ? 70 : 130;
    // the path square by square (bouncing back off 100)
    const path = [];
    let n = ev.from;
    const forward = Math.min(SIZE, ev.from + ev.die) - ev.from;
    for (let k = 0; k < forward; k++) path.push(++n);
    for (let k = 0; k < ev.die - forward; k++) path.push(--n);
    this.queue.push({
      dur: hop * path.length,
      start: () => { this.moving = { p: ev.p, x: 0, y: 0, lift: 0 }; },
      tick: (t) => {
        const f = t * path.length;
        const i = Math.min(path.length - 1, Math.floor(f));
        const a = this.sq(i === 0 ? ev.from : path[i - 1]), b = this.sq(path[i]);
        const u = f - Math.floor(f);
        const local = i === Math.floor(f) ? u : 1;
        this.moving.x = a.x + (b.x - a.x) * ease.inOutCubic(local);
        this.moving.y = a.y + (b.y - a.y) * ease.inOutCubic(local);
        this.moving.lift = Math.sin(local * Math.PI) * this.c * 0.45;
        if (i !== this.moving.hopIdx) { this.moving.hopIdx = i; if (!fast) sfx.tap(); }
      },
      done: () => {
        this.shown[ev.p] = ev.land;
        this.moving = null;
        const at = this.sq(ev.land);
        if (!this.reduced) this.fx.bubbles(at.x, at.y + this.c * 0.3, 4, this.c * 0.4);
        if (ev.bounce && ev.p === 0) this.fx.text(at.x, at.y - this.c, 'Bounce!', '#fff', 18);
      },
    });
    if (ev.via === 'ladder') {
      this.queue.push({
        dur: fast ? 520 : 760,
        start: () => { this.moving = { p: ev.p, x: 0, y: 0, lift: 0 }; sfx.special(); if (ev.p === 0 || this.sim.party) haptic(15); },
        tick: (t) => {
          const a = this.sq(ev.land), b = this.sq(ev.to), e = ease.inOutCubic(t);
          this.moving.x = a.x + (b.x - a.x) * e; this.moving.y = a.y + (b.y - a.y) * e;
          this.moving.lift = Math.sin(t * Math.PI) * this.c * 0.3;
        },
        done: () => {
          this.shown[ev.p] = ev.to; this.moving = null;
          const b = this.sq(ev.to);
          this.fx.stars(b.x, b.y, 10, this.c);
          this.fx.text(b.x, b.y - this.c * 0.8, `+${ev.to - ev.land} 🪜`, '#ffe066', 20);
        },
      });
    } else if (ev.via === 'eel') {
      const idx = Object.keys(this.race.board.eels).indexOf(String(ev.land));
      this.queue.push({
        dur: fast ? 640 : 980,
        start: () => { this.moving = { p: ev.p, x: 0, y: 0, lift: 0 }; this.gulp = { head: ev.land, t0: performance.now() }; sfx.bad(); if (ev.p === 0 || this.sim.party) { this.shake.kick(0.6); haptic(40); } },
        tick: (t) => {
          const pt = this.eelPoint(ev.land, ev.to, ease.inOutCubic(t), idx, performance.now());
          this.moving.x = pt.x; this.moving.y = pt.y; this.moving.lift = 0;
        },
        done: () => {
          this.shown[ev.p] = ev.to; this.moving = null; this.gulp = null;
          const b = this.sq(ev.to);
          this.fx.bubbles(b.x, b.y, 10, this.c * 0.6);
          this.fx.text(b.x, b.y - this.c * 0.8, `−${ev.land - ev.to} 🐍`, '#ffb3c7', 20);
        },
      });
    }
    this.queue.push({
      dur: ev.again || ev.finish ? 380 : fast ? 60 : 160,
      start: () => {
        const at = this.sq(ev.to);
        if (ev.finish) {
          const mine = ev.p === 0 && !this.sim.party;
          if (mine || this.sim.party) { sfx.fanfare(3); if (!this.reduced) this.fx.confetti(this.W, this.H, 90); } else sfx.coin();
          this.fx.text(at.x, at.y + this.c, `${['', '🥇', '🥈', '🥉', ''][ev.finish]} ${this.race.names[ev.p]} home!`, '#ffe066', 18);
        } else if (ev.again) this.fx.text(this.W / 2, this.by + this.bh / 2, 'Six! Roll again 🎲', '#fff', 26);
        this.hooks.onChange?.(this.sim);
      },
      tick() {},
    });
  }

  queueEnd(end, next) {
    this.queue.push({
      dur: 1500,
      start: () => {
        const won = this.sim.party || end.place === 1;
        if (!this.sim.party && end.place === 1) { sfx.win(); if (!this.reduced) this.fx.confetti(this.W, this.H, 130); }
        else if (!this.sim.party && end.place >= 3) sfx.lose();
        this.endCard = { text: this.sim.party ? end.reason : end.place === 1 ? '🏆 You won the board!' : `You came ${['', '1st', '2nd', '3rd', '4th'][end.place]}`, sub: this.sim.party ? '' : `+${end.gained}${end.climbed ? ` · 🪜×${end.climbed}` : ''}${end.bonus ? ` · 🫧 bonus +${end.bonus}` : ''}`, t0: performance.now(), won };
      },
      tick() {},
      done: () => {
        this.endCard = null;
        if (this.sim.party) {
          this.sim.newRace();
          this.reset([]);
          this.banner();
          this.renderControls();
          this.hooks.onChange?.(this.sim);
          return;
        }
        this.hooks.onRound?.(end);
        if (this.sim.over) { this.finish(); return; }
        this.sim.startNext(); // only now does the next board appear
        this.reset(next);
        this.banner();
        this.renderControls();
        this.hooks.onChange?.(this.sim);
      },
    });
  }

  finish() { if (!this.overSent) { this.overSent = true; this.hooks.onOver?.(); } }

  banner() {
    this.bannerCard = { text: this.sim.party ? `Race ${this.sim.raceNo}` : `Board ${this.sim.raceNo} of 5`, sub: this.sim.party ? `${this.race.names[this.race.turn]} starts` : `vs ${this.race.names.slice(1).join(', ')}`, t0: performance.now() };
  }

  renderControls() {
    const r = this.race;
    const who = r.turn;
    let html;
    if (this.picking) {
      const opt = (d, i) => {
        const o = r.outcome(who, d);
        const tag = o.to === SIZE ? '🏁 home!' : o.via === 'ladder' ? `🪜 → ${o.to}` : o.via === 'eel' ? `🐍 → ${o.to}` : `→ ${o.to}`;
        return `<button class="btn sm ${o.via === 'eel' ? 'ghost' : 'green'} eel-pick" data-a="pick${i}">🎲 ${d} <small>${tag}</small></button>`;
      };
      const [a, b] = this.picking.dice;
      const canBubble = r.bubbles[who] > 0 && !r.pending?.rerolled;
      html = `<div class="eel-ctl"><div class="row" style="gap:6px;justify-content:center;flex-wrap:nowrap">${opt(a, 0)}${a !== b ? opt(b, 1) : ''}${canBubble ? `<button class="btn sm blue" data-a="bubble" title="Reroll both dice">🫧 ${r.bubbles[who]}</button>` : ''}</div></div>`;
    } else if (!this.busy() && this.sim.myTurn() && !r.over) {
      const name = this.sim.party ? `${ICONS[who]} ${r.names[who]}` : 'Your turn';
      html = `<div class="eel-ctl"><button class="btn green eel-roll" data-a="roll" style="--c:${COLOURS[who]}">🎲 Roll · ${name}</button></div>`;
    } else {
      html = `<div class="eel-ctl"><span class="eel-status">${r.over ? 'Race over!' : (who === 0 && !this.sim.party ? '🐚 Your shell is hopping…' : `${ICONS[who]} ${r.names[who]} is moving…`)}</span></div>`;
    }
    if (html !== this.lastCtl) { this.controls.innerHTML = html; this.lastCtl = html; }
  }

  // ------------------------------------------------------------ main loop
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.cur && this.queue.length) { this.cur = this.queue.shift(); this.cur.t0 = now; this.cur.start?.(); }
    if (this.cur) {
      const t = clamp((now - this.cur.t0) / (this.reduced ? Math.min(this.cur.dur, 200) : this.cur.dur), 0, 1);
      this.cur.tick?.(t);
      if (t >= 1) { const c = this.cur; this.cur = null; c.done?.(); if (!this.busy()) this.renderControls(); }
    }
    if (this.sim.over && !this.busy() && !this.sim.party) this.finish();
    this.fx.update(dt);
    this.draw(now, dt);
  }

  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.drawRacers(now);
    ctx.save();
    this.shake.apply(ctx, dt);
    this.drawBoard(now);
    this.drawLadders(now);
    this.drawLadderFeet(now);
    this.drawEels(now);
    this.drawTray(now);
    this.drawTokens(now);
    ctx.restore();
    this.drawDie(now);
    this.fx.draw(ctx);
    this.drawCards(now);
  }

  drawRacers(now) {
    const { ctx, W } = this;
    const r = this.race;
    const n = r.seats.length;
    const w = (W - 12 - (n - 1) * 6) / n;
    for (let i = 0; i < n; i++) {
      const x = 6 + i * (w + 6), y = 4, h = 38;
      const active = r.turn === i && !r.over;
      ctx.save();
      roundRect(ctx, x, y, w, h, 12);
      ctx.fillStyle = active ? 'rgba(255,255,255,0.25)' : 'rgba(0,20,60,0.35)';
      ctx.fill();
      if (active) { ctx.lineWidth = 2.5; ctx.strokeStyle = COLOURS[i]; ctx.stroke(); }
      glossyDisc(ctx, x + 17, y + h / 2, 11, '#ffffff', COLOURS[i]);
      ctx.font = '12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(ICONS[i], x + 17, y + h / 2 + 1);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      const nm = r.names[i];
      const room = w - 36;
      // long names: use the last word ("Coral Crab" -> "Crab") before shrinking
      ctx.font = '800 9px ui-rounded, system-ui, sans-serif';
      const label = ctx.measureText(nm).width <= room || !nm.includes(' ') ? nm : /^Player \d$/.test(nm) ? `P${nm.slice(-1)}` : nm.split(' ').pop();
      fitText(ctx, label, x + 32, y + 13, room, 11, '800 {s}px ui-rounded, system-ui, sans-serif', { min: 8 });
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      const fin = r.finished.indexOf(i);
      fitText(ctx, fin >= 0 ? `${['🥇', '🥈', '🥉', '4th'][fin]} home` : `${this.shown[i] ? `sq ${this.shown[i]}` : 'start'}${r.bubbles[i] ? ` · 🫧${r.bubbles[i]}` : ''}`, x + 32, y + 27, room, 10, '700 {s}px ui-rounded, system-ui, sans-serif', { min: 8 });
      ctx.restore();
    }
  }

  drawBoard(now) {
    const { ctx, c, cw, ch, bx, by, bs, bh } = this;
    ctx.save();
    ctx.shadowColor = 'rgba(0,10,40,0.5)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
    roundRect(ctx, bx - 4, by - 4, bs + 8, bh + 8, 14);
    ctx.fillStyle = '#fff6dd'; ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, bx, by, bs, bh, 10);
    ctx.clip();
    const tones = [['#4fd8eb', '#2fb7da'], ['#7fe3c4', '#55c9a9'], ['#ffd27f', '#ffbb5c'], ['#ff9fbf', '#ff7fa5'], ['#b39dff', '#9a80ff']];
    for (let n = 1; n <= SIZE; n++) {
      const { x, y } = this.sq(n);
      const band = tones[Math.floor((n - 1) / 20)];
      ctx.fillStyle = band[n % 2];
      ctx.fillRect(x - cw / 2, y - ch / 2, cw + 0.5, ch + 0.5);
    }
    // a soft light sweeping over the water
    if (!this.reduced) {
      const sx = bx + ((now / 4000) % 1.6 - 0.3) * bs;
      const g = ctx.createLinearGradient(sx - bs * 0.2, by, sx + bs * 0.2, by + bh);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(bx, by, bs, bh);
    }
    ctx.fillStyle = 'rgba(0,40,70,0.45)';
    ctx.font = `800 ${Math.max(8, Math.round(c * 0.26))}px ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (let n = 1; n <= SIZE; n++) {
      const { x, y } = this.sq(n);
      ctx.fillText(String(n), x - cw / 2 + 3, y - ch / 2 + 2);
    }
    // the goal
    const g = this.sq(SIZE);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(c * 0.62)}px system-ui`;
    ctx.fillText('👑', g.x, g.y + 2 + Math.sin(now / 400) * 2);
    ctx.restore();
  }

  drawLadders(now) {
    const { ctx, c } = this;
    for (const [a, b] of Object.entries(this.race.board.ladders)) {
      const p = this.sq(+a), q = this.sq(b);
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      const nx = -dy / len, ny = dx / len, w = c * 0.2;
      const sway = this.reduced ? 0 : Math.sin(now / 900 + +a) * c * 0.05;
      ctx.save();
      ctx.lineCap = 'round';
      // shadow
      ctx.strokeStyle = 'rgba(0,30,40,0.25)'; ctx.lineWidth = c * 0.12;
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(p.x + nx * w * s + 3, p.y + ny * w * s + 4); ctx.lineTo(q.x + nx * w * s + 3, q.y + ny * w * s + 4); ctx.stroke(); }
      // rungs
      ctx.strokeStyle = '#c98a3a'; ctx.lineWidth = c * 0.08;
      const rungs = Math.max(2, Math.round(len / (c * 0.42)));
      for (let k = 1; k < rungs; k++) {
        const t = k / rungs, mx = p.x + dx * t + nx * sway * Math.sin(t * Math.PI), my = p.y + dy * t + ny * sway * Math.sin(t * Math.PI);
        ctx.beginPath(); ctx.moveTo(mx - nx * w, my - ny * w); ctx.lineTo(mx + nx * w, my + ny * w); ctx.stroke();
      }
      // kelp rails
      for (const s of [-1, 1]) {
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
          const t = k / 16, off = sway * Math.sin(t * Math.PI);
          const x = p.x + dx * t + nx * (w * s + off), y = p.y + dy * t + ny * (w * s + off);
          if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = '#2e7d32'; ctx.lineWidth = c * 0.11; ctx.stroke();
        ctx.strokeStyle = '#8bd65a'; ctx.lineWidth = c * 0.05; ctx.stroke();
      }
      // a little leaf at the top
      ctx.fillStyle = '#7ccf4b';
      ctx.beginPath(); ctx.ellipse(q.x + nx * w, q.y + ny * w - c * 0.05, c * 0.14, c * 0.06, Math.atan2(dy, dx) + 0.8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  /** A point along eel i from its head (t=0) to its tail (t=1). */
  eelPoint(head, tail, t, i, now) {
    const p = this.sq(head), q = this.sq(tail);
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const amp = Math.min(this.c * 0.55, len * 0.18) * (i % 2 ? 1 : -1);
    const wig = this.reduced ? 0 : Math.sin(now / 500 + i) * this.c * 0.12;
    const off = Math.sin(t * Math.PI * 2) * amp + Math.sin(t * Math.PI * 4 + now / 300) * wig * t;
    return { x: p.x + dx * t + nx * off, y: p.y + dy * t + ny * off };
  }

  drawEels(now) {
    const { ctx, c } = this;
    const eels = Object.entries(this.race.board.eels);
    eels.forEach(([h, t], i) => {
      const head = +h;
      const [dark, light] = this.eelStyle[i] || EEL_COLOURS[0];
      const N = 26;
      const pts = Array.from({ length: N + 1 }, (_, k) => this.eelPoint(head, t, k / N, i, now));
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // body: thick to thin
      for (const [col, scale, dyo] of [['rgba(0,20,40,0.25)', 1, 3], [dark, 1, 0], [light, 0.45, -1]]) {
        for (let k = 0; k < N; k++) {
          ctx.strokeStyle = col;
          ctx.lineWidth = Math.max(1, c * 0.34 * (1 - (k / N) * 0.75) * scale);
          ctx.beginPath(); ctx.moveTo(pts[k].x, pts[k].y + dyo); ctx.lineTo(pts[k + 1].x, pts[k + 1].y + dyo); ctx.stroke();
        }
      }
      // spots
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      for (let k = 4; k < N - 2; k += 4) { ctx.beginPath(); ctx.arc(pts[k].x, pts[k].y, c * 0.04, 0, Math.PI * 2); ctx.fill(); }
      // head
      const p = pts[0], d = pts[2];
      const ang = Math.atan2(p.y - d.y, p.x - d.x);
      const gulping = this.gulp?.head === head;
      const open = gulping ? 0.6 : 0.15 + 0.1 * Math.sin(now / 350 + i);
      ctx.translate(p.x, p.y); ctx.rotate(ang);
      ctx.fillStyle = dark;
      ctx.beginPath(); ctx.ellipse(0, 0, c * 0.3, c * 0.22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a0010';
      ctx.beginPath(); ctx.moveTo(c * 0.05, 0); ctx.arc(c * 0.05, 0, c * 0.25, -open, open); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff';
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(-c * 0.02, s * c * 0.11, c * 0.075, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#111';
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(0, s * c * 0.11, c * 0.035, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    });
  }

  drawTray() {
    const { ctx, W } = this;
    const { y, h } = this.tray;
    ctx.save();
    roundRect(ctx, this.bx, y, this.bs, h, 16);
    ctx.fillStyle = 'rgba(0,30,70,0.35)'; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = '700 11px ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('START', this.bx + 10, y + 6);
    ctx.restore();
  }

  drawTokens(now) {
    const { ctx, c } = this;
    const r = this.race;
    const order = r.seats.map((_, i) => i).sort((a, b) => (a === r.turn) - (b === r.turn));
    const R = Math.max(8, c * 0.3);
    for (const i of order) {
      let x, y, lift = 0;
      if (this.moving?.p === i) ({ x, y, lift } = this.moving);
      else {
        const at = this.shown[i];
        ({ x, y } = this.sq(at));
        const same = r.seats.map((_, j) => j).filter((j) => this.shown[j] === at && this.moving?.p !== j);
        if (same.length > 1 || at <= 0) {
          const k = same.indexOf(i);
          if (at <= 0) { x += k * R * 2.3 + c * 0.6; }
          else { const off = c * 0.2; x += [-off, off, -off, off][k]; y += [-off, -off, off, off][k]; }
        }
      }
      const active = r.turn === i && !r.over && !this.moving;
      ctx.save();
      ctx.fillStyle = 'rgba(0,20,40,0.3)';
      ctx.beginPath(); ctx.ellipse(x, y + R * 0.8, R * 0.85, R * 0.3, 0, 0, Math.PI * 2); ctx.fill();
      const bob = active && !this.reduced ? Math.abs(Math.sin(now / 260)) * R * 0.3 : 0;
      const yy = y - lift - bob;
      if (active) {
        ctx.strokeStyle = COLOURS[i]; ctx.lineWidth = 2;
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(now / 200);
        ctx.beginPath(); ctx.arc(x, y + R * 0.6, R * 1.15, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      glossyDisc(ctx, x, yy, R, '#ffffff', COLOURS[i]);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, yy, R, 0, Math.PI * 2); ctx.stroke();
      ctx.font = `${Math.round(R * 1.05)}px system-ui`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(ICONS[i], x, yy + 1);
      ctx.restore();
    }
  }

  drawDie(now) {
    const { ctx } = this;
    const size = Math.min(48, this.tray.h * 0.62);
    if (this.picking) { this.drawPick(now, size); return; }
    const cx = this.bx + this.bs - size * 0.9, cy = this.tray.y + this.tray.h / 2;
    this.die.x = cx; this.die.y = cy;
    const t = this.die.thrown ? (now - this.die.t0) / 560 : 1;
    const colour = COLOURS[this.die.owner ?? 0];
    if (t < 1 && !this.reduced) {
      const pose = throwPose(t, cx - this.bs * 0.45, cy - 40, cx, cy);
      drawDie3D(ctx, pose.x, pose.y - pose.z * size * 0.8, size * (1 + pose.z * 0.25), this.die.value, pose.spin, 0.3, undefined, undefined);
    } else {
      const canTap = this.sim.myTurn() && !this.busy() && !this.picking;
      ctx.save();
      if (canTap) { ctx.shadowColor = colour; ctx.shadowBlur = 16 + 8 * Math.sin(now / 250); }
      drawDie3D(ctx, cx, cy - (canTap && !this.reduced ? Math.abs(Math.sin(now / 300)) * 3 : 0), size, this.die.value, 0, 0);
      ctx.restore();
    }
  }

  /** A soft glowing ring on every ladder foot, so you can tell which end you climb from. */
  drawLadderFeet(now) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = `rgba(255,230,120,${0.45 + 0.25 * Math.sin(now / 400)})`;
    ctx.lineWidth = 2;
    for (const a of Object.keys(this.race.board.ladders)) {
      const q = this.sq(Number(a));
      ctx.beginPath(); ctx.ellipse(q.x, q.y + this.ch * 0.18, this.c * 0.36, this.ch * 0.16, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  /** Your two dice in the tray, and a ring on the square each would take you to. */
  drawPick(now, size) {
    const { ctx } = this, r = this.race, who = r.turn;
    const cy = this.tray.y + this.tray.h / 2;
    const xs = [this.bx + this.bs - size * 2.3, this.bx + this.bs - size * 0.9];
    const t = (now - this.picking.t0) / 450;
    this.pickSpots = [];
    this.picking.dice.forEach((d, i) => {
      if (i === 1 && d === this.picking.dice[0]) { this.pickSpots.push(this.pickSpots[0]); }
      const cx = xs[i];
      if (t < 1 && !this.reduced) {
        const pose = throwPose(t, cx - this.bs * 0.4, cy - 40, cx, cy);
        drawDie3D(ctx, pose.x, pose.y - pose.z * size * 0.8, size * (1 + pose.z * 0.25), d, pose.spin + i, 0.3);
      } else {
        ctx.save();
        ctx.shadowColor = COLOURS[who]; ctx.shadowBlur = 14 + 6 * Math.sin(now / 220 + i);
        drawDie3D(ctx, cx, cy, size, d, 0, 0);
        ctx.restore();
        ctx.fillStyle = '#fff'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(i ? '2' : '1', cx, cy + size * 0.72);
      }
      if (this.pickSpots.length <= i) this.pickSpots.push({ x: cx, y: cy, r: size * 0.6 });
      if (t >= 1) {
        // where it lands, before any ladder or eel
        const o = r.outcome(who, d), q = this.sq(o.land);
        ctx.save();
        ctx.strokeStyle = o.via === 'eel' ? '#ff5252' : o.via === 'ladder' ? '#ffe066' : '#ffffff';
        ctx.lineWidth = 3; ctx.setLineDash([5, 4]); ctx.lineDashOffset = -now / 40;
        ctx.beginPath(); ctx.arc(q.x, q.y, this.c * 0.46, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.arc(q.x + this.c * 0.34, q.y - this.ch * 0.34, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(d), q.x + this.c * 0.34, q.y - this.ch * 0.34);
        ctx.restore();
      }
    });
  }

  drawCards(now) {
    const { ctx, W } = this;
    for (const key of ['bannerCard', 'endCard']) {
      const b = this[key];
      if (!b) continue;
      const life = key === 'endCard' ? 1500 : 1600;
      const t = (now - b.t0) / life;
      if (t >= 1) { if (key === 'bannerCard') this.bannerCard = null; continue; }
      const inT = clamp(t / 0.18, 0, 1), outT = key === 'endCard' ? 0 : clamp((t - 0.78) / 0.22, 0, 1);
      const y = this.by + this.bh / 2;
      const x = W / 2 + (1 - ease.outBack(inT)) * -W * 0.6 + ease.inOutCubic(outT) * W * 0.8;
      const w = Math.min(W - 40, 300), h = 78;
      ctx.save();
      ctx.globalAlpha = 1 - outT;
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 20);
      const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      if (key === 'endCard' && !b.won) { g.addColorStop(0, '#5c6bc0'); g.addColorStop(1, '#283593'); }
      else { g.addColorStop(0, '#ffca28'); g.addColorStop(1, '#ff7043'); }
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fitText(ctx, b.text, x, y - (b.sub ? 12 : 0), w - 28, 22, '900 {s}px ui-rounded, system-ui, sans-serif');
      if (b.sub) fitText(ctx, b.sub, x, y + 16, w - 28, 13, '700 {s}px ui-rounded, system-ui, sans-serif');
      ctx.restore();
    }
  }
}

export function hud(sim) {
  if (sim.party) return [{ label: 'Race', value: String(sim.raceNo), big: true }, { label: 'Wins', value: sim.wins.map((w, i) => `${ICONS[i]}${w}`).join(' ') }];
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Board', value: `${sim.raceNo}/5` },
    { label: 'Bubbles', value: sim.race.bubbles[0] ? '🫧'.repeat(sim.race.bubbles[0]) : '–', warn: !sim.race.bubbles[0] },
  ];
}

export const HOW = `<div class="tip">🎲 Tap <b>Roll</b> and you throw <b>two dice</b>. <b>Pick one</b> to move your shell by – the board shows where each would land (yellow ring: a ladder, red: an eel). Race the three sea bots to the 👑 on square 100.</div>
<div class="tip">🪜 Land at the foot of a <b>kelp ladder</b> (glowing ring) to climb it (+10 points). Land in an <b>eel's mouth</b> and you slide down to its tail.</div>
<div class="tip">🫧 Don't like either die? Spend a <b>bubble</b> to reroll both. Win a board to earn one back; bubbles you keep score 50 each at the end of the cup.</div>
<div class="tip">🏁 You need the exact number to reach 100 – too much and you bounce back. Picking a 6 rolls again. Once you're home the board ends. Five boards make a cup, and the bots get sharper each board.</div>`;
