import { pixelRatio } from '../perf.js';
// Chess table: wooden board, Staunton pieces, drag & drop or tap-tap,
// sliding moves, promotion picker, player bars with clocks and captured
// material, move list, takeback / hint / flip / draw / resign.
//
// Works with three controllers:
//   ChessLadder  (ranked)  – move() also returns the bot reply in `ai`
//   ChessCasual  (vs bot)  – move() then botMove(); clock, takeback, hint, draw
//   ChessVersus  (friends) – move(); pass & play (mySide null) or online
import { name, LEVELS } from './chess.js';
import { pieceSprite } from './chess-pieces.js';
import { sfx, haptic } from '../audio.js';
import { woodTexture, softShadow } from './table.js';
import { fitText } from './fx.js';
import { ladderMove } from './chess-ai.js';

const LIGHT = '#f0d9b5', DARK = '#b58863';
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };

export default class ChessView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.sel = null;
    this.targets = [];
    this.drag = null;
    this.anim = null;
    this.promo = null;
    this.hint = null;
    this.thinking = false;
    this.shown = sim.game.board.slice();
    this.lastMove = null;
    const h = sim.game.history[sim.game.history.length - 1];
    if (h) this.lastMove = [sqIndex(h.uci.slice(0, 2)), sqIndex(h.uci.slice(2, 4))];
    this.flip = sim.mySide === 'b';
    this.destroyed = false;
    this.endSent = false;
    this.resize(); // re-measure whenever the layout changes (controls rendering, rotation), not just on window resize
    if (typeof ResizeObserver !== 'undefined') { this.sizeObs = new ResizeObserver(() => { if (!this.destroyed) this.resize(); }); this.sizeObs.observe(this.canvas); }
    this.bind();
    this.renderControls();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    // casual game where the bot moves first
    if (sim.onSay !== undefined) sim.onSay = (text) => { this.speech = { text, t0: performance.now() }; };
    if (sim.say) setTimeout(() => sim.say('hi'), 400);
    if (sim.botToMove?.()) this.scheduleBot(500);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.botTimer);
    cancelAnimationFrame(this.raf);
    this.unbind();
  }

  get game() {
    // between ladder games the finished game stays on show for a moment
    return this.hold?.game || this.sim.game;
  }
  get bottomSide() {
    return this.flip ? 'b' : 'w';
  }

  // ---------------- layout
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = pixelRatio(3);
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.W = rect.width;
    this.H = rect.height;
    this.barH = 56;
    const avail = Math.min(rect.width - 8, rect.height - this.barH * 2 - 16);
    this.frame = Math.max(11, Math.round(avail * 0.035));
    const size = Math.floor((avail - this.frame * 2) / 8) * 8;
    this.cell = size / 8;
    this.size = size;
    this.ox = Math.floor((rect.width - size) / 2);
    this.oy = Math.floor(this.barH + 8 + this.frame + (rect.height - this.barH * 2 - 16 - (size + this.frame * 2)) / 2);
  }

  xy(i) {
    let r = Math.floor(i / 8), c = i % 8;
    if (this.flip) { r = 7 - r; c = 7 - c; }
    return [this.ox + c * this.cell, this.oy + r * this.cell];
  }

  squareAt(x, y) {
    let c = Math.floor((x - this.ox) / this.cell), r = Math.floor((y - this.oy) / this.cell);
    if (c < 0 || c > 7 || r < 0 || r > 7) return -1;
    if (this.flip) { r = 7 - r; c = 7 - c; }
    return r * 8 + c;
  }

  canAct() {
    return !this.anim && !this.promo && !this.thinking && !this.sim.over && this.sim.canMove();
  }

  // ---------------- input
  bind() {
    const cv = this.canvas;
    const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const down = (e) => {
      const [x, y] = local(e);
      if (this.promo) return this.pickPromotion(x, y);
      const i = this.squareAt(x, y);
      if (i >= 0 && this.thinking && !this.holding && (this.sim.botSide || this.sim.ladderState) && !this.sim.over) {
        const p = (this.shown || this.game.board)[i];
        const mineSide = this.sim.botSide ? (this.sim.botSide === 'w' ? 'b' : 'w') : this.sim.mySide;
        if (this.premove?.from !== undefined && this.premove.to === undefined && i !== this.premove.from && !(p && colorOf(p) === mineSide)) { this.premove.to = i; sfx.tap(); return; }
        if (p && colorOf(p) === mineSide) { this.premove = { from: i }; sfx.tap(); return; }
        this.premove = null; // tap elsewhere cancels it
        return;
      }
      if (i < 0 || !this.canAct()) return;
      try { cv.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ }
      const p = this.game.board[i];
      const mine = p && colorOf(p) === this.game.turn;
      if (this.sel !== null && this.targets.includes(i)) { this.tryMove(this.sel, i); return; }
      if (mine) {
        this.select(i);
        this.drag = { from: i, x, y, sx: x, sy: y, moved: false };
      } else this.clearSel();
    };
    const move = (e) => {
      if (!this.drag) return;
      const [x, y] = local(e);
      this.drag.x = x;
      this.drag.y = y;
      if (Math.hypot(x - this.drag.sx, y - this.drag.sy) > 6) this.drag.moved = true;
    };
    const up = (e) => {
      if (!this.drag) return;
      const d = this.drag;
      this.drag = null;
      if (!d.moved) return; // a tap – selection already done
      const [x, y] = local(e);
      const to = this.squareAt(x, y);
      if (to >= 0 && to !== d.from && this.targets.includes(to)) this.tryMove(d.from, to, true);
    };
    const key = (e) => {
      if (document.querySelector('.modal.open')) return;
      if (e.key === 'f') this.toggleFlip();
    };
    const resize = () => this.resize();
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', () => (this.drag = null));
    window.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    this.unbind = () => {
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
    };
  }

  select(i) {
    this.sel = i;
    this.targets = [...new Set(this.game.moves().filter((m) => m.from === i).map((m) => m.to))];
    sfx.tap();
  }
  clearSel() {
    this.sel = null;
    this.targets = [];
  }

  /** Public: play a move given squares (used by input and tests). */
  tryMove(from, to, dropped = false) {
    const p = this.game.board[from];
    const rank = Math.floor(to / 8);
    if (p && p.toLowerCase() === 'p' && (rank === 0 || rank === 7)) {
      this.promo = { from, to, color: colorOf(p) };
      this.clearSel();
      return;
    }
    this.submit(name(from) + name(to), dropped);
  }

  pickPromotion(x, y) {
    const { from, to, color } = this.promo;
    const [cx, cy0] = this.xy(to);
    const down = cy0 < this.oy + this.size / 2;
    for (let k = 0; k < 4; k++) {
      const cy = down ? cy0 + k * this.cell : cy0 - k * this.cell;
      if (x >= cx && x <= cx + this.cell && y >= cy && y <= cy + this.cell) {
        this.promo = null;
        this.submit(name(from) + name(to) + 'qnrb'[k]);
        return;
      }
    }
    this.promo = null; // tapped elsewhere: cancel
    void color;
  }

  submit(uci, dropped = false) {
    this.clearSel();
    this.hint = null;
    const before = this.game.board.slice();
    const preview = this.game.clone();
    const hm = preview.play(uci);
    if (!hm) { sfx.bad(); return; }
    if (this.sim.ladderState && !preview.result()) { this.submitLadder(uci, before, preview, hm, dropped); return; }
    const res = this.sim.move(uci);
    if (!res.ok) { sfx.bad(); return; }
    haptic(10);
    this.animate(before, hm, preview.board, dropped, () => {
      this.afterHalfMove(res, preview);
      if (res.ai) {
        this.thinking = true;
        setTimeout(() => {
          this.thinking = false;
          this.animate(preview.board, res.ai, res.end ? this.boardBeforeReset(preview, res.ai) : this.game.board.slice(), false, () => this.afterHalfMove(res, null, true));
        }, this.reduced ? 120 : 320);
      } else if (this.sim.botToMove?.()) {
        this.scheduleBot(this.reduced ? 120 : 350);
      }
    });
  }

  /** Ranked ladder: show your move at once while the bot thinks in a worker (no frozen board). */
  async submitLadder(uci, before, preview, hm, dropped) {
    this.thinking = true;
    haptic(10);
    const st = this.sim.ladderState();
    const job = ladderMove([...st.ucis, uci], st.level, st.s);
    const t0 = performance.now();
    this.animate(before, hm, preview.board, dropped, () => { this.shown = preview.board.slice(); this.renderControls(); });
    this.renderControls();
    const pre = await job;
    while (this.anim && !this.destroyed) await new Promise((r) => setTimeout(r, 30));
    const wait = (this.reduced ? 120 : 320) - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (this.destroyed) return;
    const res = this.sim.move(uci, pre);
    if (!res.ok) { this.thinking = false; this.shown = this.game.board.slice(); sfx.bad(); this.renderControls(); return; }
    this.afterHalfMove(res, preview);
    this.thinking = false;
    this.animate(preview.board, res.ai, res.end ? this.boardBeforeReset(preview, res.ai) : this.game.board.slice(), false, () => {
      this.afterHalfMove(res, null, true);
      this.firePremove();
    });
  }

  // when the ladder starts a new game, show the final position of the old one first
  boardBeforeReset(preview, ai) {
    const g = preview.clone();
    g.play(ai.uci || name(ai.from) + name(ai.to) + (ai.promo || ''));
    this.pendingFinal = g;
    return g.board.slice();
  }

  scheduleBot(delay) {
    this.thinking = true;
    this.renderControls();
    clearTimeout(this.botTimer);
    this.botTimer = setTimeout(async () => {
      if (this.destroyed) return;
      const before = this.game.board.slice();
      const t0 = performance.now();
      const res = this.sim.botMoveAsync ? await this.sim.botMoveAsync() : this.sim.botMove();
      if (this.destroyed) return;
      // a natural minimum "thinking" pause even when the answer is instant
      const wait = Math.max(0, (this.reduced ? 0 : 250) - (performance.now() - t0));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      this.thinking = false;
      if (!res) { this.renderControls(); return; }
      this.animate(before, res.ai, this.game.board.slice(), false, () => {
        this.afterHalfMove(res, null, true);
        this.firePremove();
      });
    }, delay);
  }

  /** Play the queued premove if it's still legal; otherwise drop it quietly. */
  firePremove() {
    const pm = this.premove;
    this.premove = null;
    if (!pm || pm.to === undefined || this.sim.over || !this.canAct()) return;
    const legal = this.game.moves().some((m) => m.from === pm.from && m.to === pm.to);
    if (legal) setTimeout(() => { if (!this.destroyed && this.canAct()) this.tryMove(pm.from, pm.to); }, 60);
  }

  /** Online: the opponent's move arrived. */
  remoteMoved(mv) {
    const before = this.shown.slice();
    this.animate(before, mv, this.game.board.slice(), false, () => this.afterHalfMove({ ok: true, end: this.sim.over ? this.sim.result : null }, null, true));
  }

  animate(fromBoard, mv, toBoard, instant, done) {
    const piece = fromBoard[mv.from];
    const captured = fromBoard[mv.to] || mv.captured;
    if (captured) sfx.chessCapture(); else sfx.chessMove();
    this.lastMove = [mv.from, mv.to];
    if (instant || this.reduced) {
      this.shown = toBoard;
      done();
      return;
    }
    this.anim = { piece, from: mv.from, to: mv.to, board: toBoard, t0: performance.now(), dur: 260, done };
  }

  afterHalfMove(res, preview, final) {
    const roundOver = res.end && (final || !res.ai);
    // a ladder round ended but the run continues: hold the final position, then reset
    if (roundOver && !this.sim.over) {
      const won = res.end.winner && res.end.winner === this.sim.mySide;
      won ? sfx.win() : res.end.winner ? sfx.lose() : sfx.coin();
      const fin = this.pendingFinal || preview;
      this.hold = fin ? { game: fin, end: res.end, won, t0: performance.now() } : null;
      this.pendingFinal = null;
      this.hooks.onRound?.(res.end, this.sim);
      this.thinking = true;
      this.renderControls();
      setTimeout(() => {
        if (this.destroyed) return;
        this.hold = null;
        this.thinking = false;
        this.shown = this.game.board.slice();
        const h = this.game.history[this.game.history.length - 1];
        this.lastMove = h ? [sqIndex(h.uci.slice(0, 2)), sqIndex(h.uci.slice(2, 4))] : null;
        this.renderControls();
        this.hooks.onChange?.(this.sim);
      }, this.reduced ? 900 : 2600);
      return;
    }
    if (!preview || final) this.shown = this.game.board.slice();
    if (roundOver) {
      const mine = this.sim.mySide;
      if (res.end.winner && mine && res.end.winner !== mine) sfx.lose(); else sfx.win();
    } else if (this.game.inCheck()) { sfx.chessCheck(); haptic(30); }
    if (this.sim.autoFlip && this.sim.local && !this.sim.over) this.flip = this.game.turn === 'b';
    this.renderControls();
    this.hooks.onChange?.(this.sim);
    if (this.sim.over && !this.endSent) { this.endSent = true; setTimeout(() => this.hooks.onOver?.(this.sim), 900); }
  }

  toggleFlip() {
    this.flip = !this.flip;
    sfx.tap();
  }

  // ---------------- controls
  renderControls() {
    const s = this.sim, g = this.game;
    const hist = g.history;
    let moves = '';
    for (let i = 0; i < hist.length; i += 2) moves += `<span class="mv"><b>${i / 2 + 1}.</b> ${hist[i].san}${hist[i + 1] ? ' ' + hist[i + 1].san : ''}</span>`;
    const btn = (a, label, enabled = true) => `<button class="btn sm ghost" data-a="${a}" ${enabled ? '' : 'disabled'}>${label}</button>`;
    const live = !s.over;
    this.controls.innerHTML = `<div class="col" style="gap:6px;width:100%">
      <div class="chess-moves" id="cv-moves">${moves || '<span class="muted">Tap or drag a piece to move</span>'}</div>
      <div class="row chess-btns">
        ${s.takeback ? btn('undo', '↶ Undo', live && s.canTakeback()) : ''}
        ${s.hint ? btn('hint', '💡 Hint', live && s.canMove() && !this.thinking) : ''}
        ${btn('flip', '🔄 Flip')}
        ${s.offerDraw || s.local ? btn('draw', '½ Draw', live) : ''}
        ${s.resign ? btn('resign', '🏳️ Resign', live) : ''}
      </div></div>`;
    const mv = this.controls.querySelector('#cv-moves');
    if (mv) mv.scrollLeft = mv.scrollWidth;
    for (const b of this.controls.querySelectorAll('[data-a]')) {
      b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'flip') this.toggleFlip();
        else if (a === 'undo') { if (s.takeback()) { this.shown = this.game.board.slice(); this.lastMove = null; this.hint = null; sfx.swap(); this.renderControls(); this.hooks.onChange?.(s); } }
        else if (a === 'hint') {
          // the hint thinks in the worker, so the board never freezes
          b.disabled = true;
          const done = (h) => { b.disabled = false; if (h) { this.hint = h.length === 2 ? [sqIndex(h)] : [sqIndex(h.slice(0, 2)), sqIndex(h.slice(2, 4))]; sfx.special(); } };
          if (s.hintAsync) s.hintAsync().then(done); else done(s.hint());
        }
        else if (a === 'draw') this.hooks.onDraw?.();
        else if (a === 'resign') this.hooks.onQuit?.();
      };
    }
  }

  // ---------------- drawing
  loop(now) {
    if (this.destroyed) return;
    const flag = this.sim.tick?.();
    if (flag) { sfx.lose(); this.renderControls(); if (!this.endSent) { this.endSent = true; setTimeout(() => this.hooks.onOver?.(this.sim), 600); } }
    if (this.anim && now - this.anim.t0 >= this.anim.dur) {
      const a = this.anim;
      this.anim = null;
      this.shown = a.board;
      a.done();
    }
    this.draw(now);
    this.raf = requestAnimationFrame(this.loop);
  }

  /** Square texture: maple for light squares, walnut for dark, cut from one plank each. */
  squareTile(light, i) {
    const tex = woodTexture(light ? 'maple' : 'walnut', 256, 256);
    const sx = ((i * 37) % 7) * 28, sy = ((i * 53) % 5) * 40;
    return [tex, sx, sy];
  }

  draw(now) {
    const ctx = this.ctx, C = this.cell, g = this.game;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const board = this.anim ? this.anim.board : this.shown;
    const F = this.frame;
    const bx = this.ox - F, by = this.oy - F, bs = this.size + F * 2;
    // the board sits on the table: shadow, thick walnut frame with bevel
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = '#2a160a';
    ctx.fillRect(bx, by, bs, bs);
    ctx.restore();
    ctx.drawImage(woodTexture('frame', 256, 256), bx, by, bs, bs);
    const bev = ctx.createLinearGradient(bx, by, bx + bs, by + bs);
    bev.addColorStop(0, 'rgba(255,235,200,0.28)');
    bev.addColorStop(0.5, 'rgba(255,255,255,0)');
    bev.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = bev;
    ctx.fillRect(bx, by, bs, bs);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(this.ox - 1, this.oy - 1, this.size + 2, this.size + 2);
    // inlaid squares
    const checkSq = !this.anim && g.inCheck() && !this.sim.over ? g.kingSq(g.turn) : -1;
    for (let i = 0; i < 64; i++) {
      const [x, y] = this.xy(i);
      const light = (Math.floor(i / 8) + (i % 8)) % 2 === 0;
      const [tex, sx, sy] = this.squareTile(light, i);
      ctx.drawImage(tex, sx, sy, 56, 56, x, y, C, C);
      if (this.lastMove && this.lastMove.includes(i)) { ctx.fillStyle = 'rgba(214,190,60,0.45)'; ctx.fillRect(x, y, C, C); }
      if (i === this.sel) { ctx.fillStyle = 'rgba(40,120,60,0.45)'; ctx.fillRect(x, y, C, C); }
      if (i === checkSq) {
        const gr = ctx.createRadialGradient(x + C / 2, y + C / 2, C * 0.1, x + C / 2, y + C / 2, C * 0.7);
        gr.addColorStop(0, 'rgba(230,0,0,0.9)');
        gr.addColorStop(1, 'rgba(230,0,0,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(x, y, C, C);
      }
    }
    // lacquer sheen over the whole playing surface
    const sh = ctx.createLinearGradient(this.ox, this.oy, this.ox + this.size * 0.7, this.oy + this.size);
    sh.addColorStop(0, 'rgba(255,255,255,0.16)');
    sh.addColorStop(0.4, 'rgba(255,255,255,0.03)');
    sh.addColorStop(0.41, 'rgba(255,255,255,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.1)');
    ctx.fillStyle = sh;
    ctx.fillRect(this.ox, this.oy, this.size, this.size);
    // gold coordinates engraved in the frame
    ctx.fillStyle = '#e2c27a';
    ctx.font = `700 ${Math.max(9, F * 0.55)}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < 8; k++) {
      const file = 'abcdefgh'[this.flip ? 7 - k : k];
      const rank = String(this.flip ? k + 1 : 8 - k);
      ctx.fillText(file, this.ox + (k + 0.5) * C, this.oy + this.size + F / 2);
      ctx.fillText(file, this.ox + (k + 0.5) * C, this.oy - F / 2);
      ctx.fillText(rank, this.ox - F / 2, this.oy + (k + 0.5) * C);
      ctx.fillText(rank, this.ox + this.size + F / 2, this.oy + (k + 0.5) * C);
    }
    // pieces with contact shadows
    const S = Math.round(C * this.dpr);
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      if (this.anim && i === this.anim.to) continue;
      if (this.drag && this.drag.moved && i === this.drag.from) continue;
      const [x, y] = this.xy(i);
      softShadow(ctx, x + C * 0.54, y + C * 0.86, C * 0.36, C * 0.12, 0.45);
      ctx.drawImage(pieceSprite(p.toLowerCase(), p === p.toUpperCase(), S), x, y, C, C);
    }
    // legal-move markers
    for (const t of this.targets) {
      const [x, y] = this.xy(t);
      // dark green with a pale rim: readable on light and dark squares alike
      ctx.fillStyle = 'rgba(16,70,28,0.6)';
      ctx.strokeStyle = 'rgba(255,250,230,0.55)';
      ctx.lineWidth = 1.5;
      if (board[t]) {
        ctx.beginPath();
        ctx.arc(x + C / 2, y + C / 2, C * 0.48, 0, Math.PI * 2);
        ctx.arc(x + C / 2, y + C / 2, C * 0.38, 0, Math.PI * 2, true);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(x + C / 2, y + C / 2, C * 0.17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (this.hint?.length === 2) this.arrow(this.hint[0], this.hint[1], 'rgba(255,170,0,0.8)');
    else if (this.hint) {
      // piece-only hint: a pulsing ring round the piece to move
      const [hx, hy] = this.xy(this.hint[0]);
      ctx.strokeStyle = `rgba(255,170,0,${0.55 + 0.35 * Math.sin(performance.now() / 180)})`;
      ctx.lineWidth = C * 0.09;
      ctx.beginPath(); ctx.arc(hx + C / 2, hy + C / 2, C * 0.44, 0, Math.PI * 2); ctx.stroke();
    }
    // a queued premove: outlined squares (and an arrow once it has a target)
    if (this.premove) {
      const mark = (i) => { const [x, y] = this.xy(i); ctx.strokeStyle = 'rgba(80,170,255,0.95)'; ctx.lineWidth = 3; ctx.strokeRect(x + 2, y + 2, C - 4, C - 4); };
      mark(this.premove.from);
      if (this.premove.to !== undefined) { mark(this.premove.to); this.arrow(this.premove.from, this.premove.to, 'rgba(80,170,255,0.75)'); }
    }
    // a moving piece is lifted: bigger, with its shadow left on the board
    if (this.anim) {
      const a = this.anim;
      const t = Math.min(1, (now - a.t0) / a.dur);
      const k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const lift = Math.sin(t * Math.PI);
      const [x0, y0] = this.xy(a.from), [x1, y1] = this.xy(a.to);
      const x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k;
      const p = a.board[a.to] || a.piece;
      softShadow(ctx, x + C * 0.54 + lift * C * 0.12, y + C * 0.86 + lift * C * 0.1, C * 0.36 * (1 + lift * 0.2), C * 0.12 * (1 + lift * 0.4), 0.45 - lift * 0.2);
      const big = C * (1 + lift * 0.14);
      ctx.drawImage(pieceSprite(p.toLowerCase(), p === p.toUpperCase(), Math.round(big * this.dpr)), x - (big - C) / 2, y - (big - C) / 2 - lift * C * 0.28, big, big);
    }
    // dragged piece follows the finger, held up in the air
    if (this.drag && this.drag.moved) {
      const p = board[this.drag.from];
      if (p) {
        const big = C * 1.3;
        const sq = this.squareAt(this.drag.x, this.drag.y);
        if (sq >= 0) { const [hx, hy] = this.xy(sq); ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.strokeRect(hx + 1.5, hy + 1.5, C - 3, C - 3); }
        softShadow(ctx, this.drag.x + C * 0.2, this.drag.y + C * 0.35, C * 0.45, C * 0.16, 0.35);
        ctx.drawImage(pieceSprite(p.toLowerCase(), p === p.toUpperCase(), Math.round(big * this.dpr)), this.drag.x - big / 2, this.drag.y - big * 0.8, big, big);
      }
    }
    // promotion picker
    if (this.promo) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(this.ox, this.oy, this.size, this.size);
      const [cx, cy0] = this.xy(this.promo.to);
      const down = cy0 < this.oy + this.size / 2;
      'qnrb'.split('').forEach((t, k) => {
        const cy = down ? cy0 + k * C : cy0 - k * C;
        ctx.fillStyle = '#f6efe0';
        ctx.beginPath(); ctx.arc(cx + C / 2, cy + C / 2, C * 0.48, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#e2c27a'; ctx.lineWidth = 2; ctx.stroke();
        ctx.drawImage(pieceSprite(t, this.promo.color === 'w', S), cx, cy, C, C);
      });
    }
    this.drawBars(now);
    if (this.hold) this.drawHoldBanner(now);
    if (this.thinking && !this.hold) {
      ctx.fillStyle = 'rgba(255,240,215,0.85)';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`thinking${'.'.repeat(1 + (Math.floor(now / 300) % 3))}`, this.W / 2, by - 6);
    }
  }

  arrow(from, to, color) {
    const ctx = this.ctx, C = this.cell;
    const [x0, y0] = this.xy(from), [x1, y1] = this.xy(to);
    const ax = x0 + C / 2, ay = y0 + C / 2, bx = x1 + C / 2, by = y1 + C / 2;
    const ang = Math.atan2(by - ay, bx - ax);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = C * 0.16;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx - Math.cos(ang) * C * 0.3, by - Math.sin(ang) * C * 0.3); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - Math.cos(ang - 0.5) * C * 0.45, by - Math.sin(ang - 0.5) * C * 0.45);
    ctx.lineTo(bx - Math.cos(ang + 0.5) * C * 0.45, by - Math.sin(ang + 0.5) * C * 0.45);
    ctx.closePath();
    ctx.fill();
  }

  /** The result of the ladder game that just ended, over the final position. */
  drawHoldBanner(now) {
    const ctx = this.ctx, h = this.hold, e = h.end;
    const k = Math.min(1, (now - h.t0) / 250);
    const left = `${e.lives} life${e.lives === 1 ? '' : 's'} left`;
    const title = h.won ? `🏆 ${e.reason || 'You win'}!` : e.lost ? `💔 ${e.winner ? e.reason : 'Third draw'} · ${left}` : `🤝 ${e.reason || 'Draw'}`;
    const sub = h.won ? `+${e.gained} · next: ${this.sim.opponent}` : e.lost ? `Rematch – ${this.sim.opponent} again` : `+${e.gained} · draw ${this.sim.draws}/2 on this rung – win to climb`;
    const w = Math.min(this.size * 0.9, 300), bh = 64;
    const x = this.ox + (this.size - w) / 2, y = this.oy + this.size / 2 - bh / 2;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.translate(this.ox + this.size / 2, y + bh / 2);
    ctx.scale(0.85 + 0.15 * k, 0.85 + 0.15 * k);
    ctx.translate(-(this.ox + this.size / 2), -(y + bh / 2));
    ctx.fillStyle = 'rgba(20,12,6,0.9)';
    roundRect(ctx, x, y, w, bh, 16); ctx.fill();
    ctx.strokeStyle = h.won ? '#e2c27a' : 'rgba(255,255,255,0.3)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    fitText(ctx, title, this.ox + this.size / 2, y + 24, w - 20, 19, '800 {s}px ui-rounded, system-ui, sans-serif');
    ctx.fillStyle = '#ffe3a3';
    fitText(ctx, sub, this.ox + this.size / 2, y + 46, w - 20, 13, '700 {s}px system-ui, sans-serif');
    ctx.restore();
  }

  /** Player bars: name, captured pieces, material edge, clock. */
  drawBars(now) {
    const g = this.game;
    const counts = { w: {}, b: {} };
    for (const p of g.board) if (p) { const sd = colorOf(p); counts[sd][p.toLowerCase()] = (counts[sd][p.toLowerCase()] || 0) + 1; }
    const capturedBy = (side) => {
      const other = side === 'w' ? 'b' : 'w';
      const out = [];
      for (const t of 'qrbnp') for (let k = 0; k < Math.max(0, START_COUNT[t] - (counts[other][t] || 0)); k++) out.push(t);
      return out;
    };
    const material = (side) => Object.entries(counts[side]).reduce((sum, [t, n]) => sum + (VAL[t] || 0) * n, 0);
    const diff = material('w') - material('b');
    for (const [side, top] of [[this.bottomSide === 'w' ? 'b' : 'w', true], [this.bottomSide, false]]) {
      const y = top ? this.oy - this.frame - this.barH - 8 : this.oy + this.size + this.frame + 8;
      this.drawBar(side, y, capturedBy(side), side === 'w' ? diff : -diff, now);
      if (this.speech && this.sim.botSide === side) this.drawSpeech(y, top, now);
    }
  }

  /** The bot's chat bubble next to its name tag. */
  drawSpeech(y, top, now) {
    const t = (now - this.speech.t0) / 3800;
    if (t > 1) { this.speech = null; return; }
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = t < 0.08 ? t / 0.08 : t > 0.85 ? (1 - t) / 0.15 : 1;
    ctx.font = '700 13px ui-rounded, system-ui, sans-serif';
    const text = this.speech.text;
    const w = Math.min(this.W - 30, ctx.measureText(text).width + 22), h = 30;
    const x = Math.min(this.W - w - 8, 186), by = y + (this.barH - h) / 2;
    ctx.fillStyle = 'rgba(255,250,238,0.96)';
    ctx.beginPath();
    ctx.moveTo(x + 12, by); ctx.arcTo(x + w, by, x + w, by + h, 12); ctx.arcTo(x + w, by + h, x, by + h, 12); ctx.arcTo(x, by + h, x, by, 12); ctx.arcTo(x, by, x + w, by, 12); ctx.closePath();
    ctx.fill();
    ctx.beginPath(); ctx.moveTo(x, by + h / 2 - 6); ctx.lineTo(x - 8, by + h / 2); ctx.lineTo(x, by + h / 2 + 6); ctx.fill();
    ctx.fillStyle = '#3a2410';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    fitText(ctx, text, x + 11, by + h / 2, w - 18, 13, '700 {s}px ui-rounded, system-ui, sans-serif');
    ctx.restore();
    void top;
  }

  /** A seat at the table: felt name tag, captured pieces lying on the wood, chess clock. */
  drawBar(side, y, captured, edge, now) {
    const ctx = this.ctx;
    const x = 6, w = this.W - 12, h = this.barH;
    const toMove = this.game.turn === side && !this.sim.over && !this.hold;
    const opp = this.hold ? LEVELS[Math.min(this.hold.end.level, LEVELS.length) - 1].name : this.sim.opponent;
    const names = this.sim.names || { [this.sim.mySide || 'w']: 'You', [this.sim.mySide === 'b' ? 'w' : 'b']: opp ? `${opp}` : 'Bot' };
    const clock = this.sim.clock;
    const clockW = clock ? 96 : 0;
    const tagW = Math.min(170, w - clockW - 10);
    // name tag
    softShadow(ctx, x + tagW / 2, y + h - 2, tagW * 0.55, 9, 0.45);
    ctx.fillStyle = toMove ? 'rgba(30,20,12,0.92)' : 'rgba(18,12,7,0.78)';
    roundRect(ctx, x, y, tagW, h, 12);
    ctx.fill();
    ctx.lineWidth = toMove ? 2.5 : 1.2;
    ctx.strokeStyle = toMove ? '#e2c27a' : 'rgba(255,255,255,0.15)';
    ctx.stroke();
    const kingSize = h * 0.78;
    ctx.drawImage(pieceSprite('k', side === 'w', Math.round(kingSize * this.dpr)), x + 4, y + (h - kingSize) / 2, kingSize, kingSize);
    const nm = names[side] || (side === 'w' ? 'White' : 'Black');
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    fitText(ctx, nm, x + kingSize + 8, y + h * 0.36, tagW - kingSize - 16, 14, '800 {s}px ui-rounded, system-ui, sans-serif', { min: 10 });
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = toMove ? '#e2c27a' : 'rgba(255,255,255,0.6)';
    const colourName = side === 'w' ? 'White' : 'Black';
    const mated = (this.hold || this.sim.over) && this.game.turn === side && this.game.inCheck() && !this.game.moves().length;
    ctx.fillText(mated ? 'checkmated' : toMove ? (this.game.inCheck() ? 'in check!' : 'to move') : nm === colourName ? 'waiting' : colourName, x + kingSize + 8, y + h * 0.7);
    // captured pieces lying on the table, overlapping like real pieces set aside
    const pc = Math.min(30, h * 0.6);
    let cx = x + tagW + 8;
    const maxX = x + w - clockW - 36 - pc; // leave room for the +N label
    const step = captured.length > 1 ? Math.min(pc * 0.62, (maxX - cx) / (captured.length - 1)) : 0;
    if (captured.length && side === 'w') {
      // black pieces vanish on dark wood: lay them on a pale felt strip
      ctx.fillStyle = 'rgba(255,240,215,0.22)';
      roundRect(ctx, cx - 4, y + h * 0.5 - pc / 2 - 2, (captured.length - 1) * step + pc + 8, pc + 4, 8);
      ctx.fill();
    }
    for (const t of captured) {
      softShadow(ctx, cx + pc * 0.55, y + h * 0.5 + pc * 0.38, pc * 0.32, pc * 0.1, 0.4);
      ctx.drawImage(pieceSprite(t, side !== 'w', Math.round(pc * this.dpr)), cx, y + h * 0.5 - pc / 2, pc, pc);
      cx += step;
    }
    if (edge > 0) {
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillStyle = '#ffe3a3';
      ctx.textAlign = 'left';
      ctx.fillText(`+${edge}`, Math.min(cx + pc * 0.75, maxX + pc + 4), y + h / 2);
    }
    // the chess clock: a wooden box, LCD face, and a button that is pressed down when it's not your turn
    if (clock) {
      const ms = clock.get(side);
      const running = clock.running === side;
      const low = ms < 20000;
      const bxx = x + w - clockW, byy = y + 4, bw = clockW, bh = h - 4;
      softShadow(ctx, bxx + bw / 2, byy + bh, bw * 0.55, 8, 0.5);
      ctx.drawImage(woodTexture('frame', 128, 128), bxx, byy, bw, bh);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bxx, byy, bw, bh);
      // button on top
      const btnH = running ? 7 : 3;
      ctx.fillStyle = running ? '#d4a64a' : '#8a6a2a';
      roundRect(ctx, bxx + bw * 0.3, byy - btnH, bw * 0.4, btnH + 2, 3);
      ctx.fill();
      // LCD
      ctx.fillStyle = running ? (low ? '#ffb3a8' : '#cfe8c4') : '#8fa088';
      roundRect(ctx, bxx + 7, byy + 9, bw - 14, bh - 17, 5);
      ctx.fill();
      ctx.fillStyle = running && low ? '#8a0000' : '#1d2a1a';
      ctx.font = '700 19px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmtClock(ms), bxx + bw / 2, byy + bh / 2 + 1);
    }
    void now;
  }
}

const colorOf = (p) => (p === p.toUpperCase() ? 'w' : 'b');
const sqIndex = (s) => (8 - Number(s[1])) * 8 + 'abcdefgh'.indexOf(s[0]);

function fmtClock(ms) {
  const t = Math.ceil(ms / 1000);
  if (ms < 10000) return `0:${(ms / 1000).toFixed(1).padStart(4, '0')}`;
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Rung', value: `🪜 ${sim.aiLevel}/${LEVELS.length}` },
    { label: 'Lives', value: `${'❤️'.repeat(Math.max(0, sim.lives))}${'🖤'.repeat(Math.max(0, 2 - sim.lives))}` },
  ];
}

export const HOW = `<div class="tip">♟️ <b>Drag</b> a piece, or <b>tap</b> it and tap a highlighted square. Dots show legal moves, rings show captures. When a pawn reaches the last rank you choose its promotion.</div>
<div class="tip">🪜 <b>Ladder (ranked):</b> pick your colour and climb 8 sea bots: ${LEVELS.map((l) => l.name).join(' → ')}. You have <b>2 lives</b> – a loss costs one and you face the same bot again. Two draws per bot are fine (+10 × rung), a third counts as a loss. Beat the Leviathan to clear the ladder (+1000).</div>
<div class="tip">🤖 <b>Vs computer:</b> six levels from Beginner to Master, optional chess clocks, takebacks and hints. 👥 <b>Friends:</b> pass & play (with clocks) or online with a code.</div>
<div class="tip">📜 Full rules: castling, en passant, promotion, check, checkmate, stalemate, threefold repetition, 50-move rule and insufficient material.</div>`;
