// Shared screen for Reef Quiz and Word Wise: a glassy question card, four
// candy-bright answer bubbles that pop in, a draining timer, streak flames,
// confetti for right answers and a wobble for wrong ones. The canvas behind
// it only draws drifting bubbles and particles; the quiz itself is DOM so
// long questions wrap nicely and the answers are real buttons.
import { Particles, Shake, fitCanvas } from './fx.js';
import { sfx, haptic } from '../audio.js';

const LETTERS = ['A', 'B', 'C', 'D'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export default class QuizView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.words = sim.spec.kind === 'words';
    this.fx = new Particles();
    this.shake = new Shake();
    this.ambient = Array.from({ length: 22 }, (_, i) => ({ x: Math.random(), y: Math.random(), r: 3 + Math.random() * 10, s: 0.02 + Math.random() * 0.05, p: i }));
    this.destroyed = false;
    this.locked = false;
    this.left = sim.q?.limit || 15;
    this.el = document.createElement('div');
    this.el.className = 'quiz-layer';
    canvas.parentElement.appendChild(this.el);
    this.el.onclick = (e) => {
      const b = e.target.closest('[data-i]');
      if (b) this.pick(Number(b.dataset.i), b);
      else if (e.target.closest('[data-next]')) this.advance();
      else if (e.target.closest('[data-say]')) this.say();
    };
    this.controls.onclick = (e) => {
      const b = e.target.closest('[data-a]');
      if (b?.dataset.a === 'fifty') this.fifty();
      else if (b?.dataset.a === 'skip') this.skip();
      else if (b?.dataset.a === 'bold') this.toggleBold();
    };
    this.onKey = (e) => {
      if (document.querySelector('.modal.open')) return;
      const k = e.key.toLowerCase();
      const i = ['1', '2', '3', '4'].indexOf(k) >= 0 ? Number(k) - 1 : ['a', 'b', 'c', 'd'].indexOf(k);
      if (this.pending && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.advance(); }
      else if (k === 'x') this.toggleBold();
      else if (i >= 0) { const b = this.el.querySelector(`[data-i="${i}"]`); if (b) this.pick(i, b); }
    };
    window.addEventListener('keydown', this.onKey);
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.obs = new ResizeObserver(() => !this.destroyed && this.resize()); this.obs.observe(canvas); }
    this.showQuestion(sim.q);
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.obs?.disconnect();
    window.removeEventListener('keydown', this.onKey);
    this.controls.onclick = null;
    this.el.remove();
    try { speechSynthesis?.cancel(); } catch { /* no speech */ }
  }

  resize() {
    const { W, H, dpr } = fitCanvas(this.canvas);
    this.W = W; this.H = H; this.dpr = dpr;
  }

  // ------------------------------------------------------------- question
  showQuestion(q) {
    if (!q) return;
    this.q = q;
    this.locked = false;
    this.pending = null;
    this.left = q.limit;
    this.total = q.limit;
    this.lastTick = Math.ceil(q.limit);
    const sim = this.sim;
    // tell the engine the clock starts now (the timing check measures from here, not from the last answer)
    if (sim.shown().ok) this.hooks.onChange?.(sim);
    const flame = sim.streak >= 3 ? `<span class="quiz-streak">🔥 ${sim.streak} streak · ×${sim.mult}</span>` : sim.streak ? `<span class="quiz-streak calm">✨ ${sim.streak} in a row</span>` : '';
    const hearts = Array.from({ length: 3 }, (_, i) => `<span class="${i < sim.lives ? '' : 'gone'}">💖</span>`).join('');
    const word = this.words && q.word ? `<button class="quiz-word" data-say aria-label="Hear the word ${esc(q.word)}">${esc(q.word)} <span aria-hidden="true">🔊</span></button>` : '';
    const long = q.opts.some((o) => o.length > 22);
    this.el.innerHTML = `
      <div class="quiz-top"><span class="quiz-cat">${esc(q.cat)}</span>${flame}<span class="quiz-hearts" aria-label="${sim.lives} hearts left">${hearts}</span></div>
      <div class="quiz-timer-row"><div class="quiz-timer"><i style="--t:1"></i></div><b class="quiz-sec">${Math.ceil(q.limit)}</b></div>
      <div class="quiz-card ${this.reduced ? '' : 'pop'}"><div class="quiz-n">Question ${sim.answered + 1}${sim.level > 1 ? ` · Level ${sim.level}` : ''}</div>${word}<div class="quiz-q">${esc(q.text)}</div></div>
      <div class="quiz-opts ${long ? 'list' : 'grid'}">${q.opts.map((o, i) => `<button class="quiz-opt c${i} ${this.reduced ? '' : 'pop'}" style="--d:${i * 70}ms" data-i="${i}"><b>${LETTERS[i]}</b><span>${esc(o)}</span></button>`).join('')}</div>
      <div class="quiz-learn" hidden></div>`;
    this.bar = this.el.querySelector('.quiz-timer i');
    this.secEl = this.el.querySelector('.quiz-sec');
    this.renderControls();
    if (!this.reduced) sfx.flip();
  }

  renderControls() {
    const s = this.sim;
    this.controls.innerHTML = `<div class="quiz-life">
      <button class="btn sm blue" data-a="fifty" ${s.fifty > 0 && !this.locked && !this.q?.removed?.length ? '' : 'disabled'}>✂️ 50:50 <small>×${s.fifty}</small></button>
      <button class="btn sm ${s.bold ? 'orange on' : 'ghost'} quiz-bold" data-a="bold" aria-pressed="${s.bold}" ${this.locked || s.boldLeft <= 0 ? 'disabled' : ''}>🔥 Bold ×2 <small>×${s.boldLeft}</small></button>
      <button class="btn sm blue" data-a="skip" ${s.skips > 0 && !this.locked ? '' : 'disabled'}>⏭️ Skip <small>×${s.skips}</small></button></div>`;
  }

  /** 🔥 Bold: double points, but a miss costs two hearts. Stays on until you switch it off. */
  toggleBold() {
    if (this.locked || this.sim.over || (!this.sim.bold && this.sim.boldLeft <= 0)) return;
    this.sim.bold = !this.sim.bold;
    sfx.tap();
    haptic(10);
    if (this.sim.bold) this.fx.text(this.W / 2, this.H * 0.3, this.sim.lives <= 2 ? '🔥 Bold! A miss ends the run' : '🔥 Bold! ×2 – a miss costs 2 💖', '#ffb347', 22);
    this.el.classList.toggle('bold', this.sim.bold);
    this.renderControls();
  }

  say() {
    try {
      const u = new SpeechSynthesisUtterance(this.q.learn?.word || this.q.word);
      u.lang = 'en-IN'; u.rate = 0.85;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch { /* no speech on this device */ }
  }

  pick(i, btn) {
    if (this.locked || this.sim.over || btn.disabled) return;
    const res = this.sim.answer(i, Math.ceil(this.left));
    if (res.ok) this.reveal(res, btn);
  }

  timeUp() {
    if (this.locked) return;
    const res = this.sim.timeout();
    if (res.ok) { this.fx.text(this.W / 2, this.H * 0.3, '⏰ Time!', '#ffd1d1', 30); this.reveal(res, null); }
  }

  reveal(res, btn) {
    this.locked = true;
    const btns = [...this.el.querySelectorAll('.quiz-opt')];
    btns.forEach((b) => { b.disabled = true; });
    btns[res.q.answer]?.classList.add('right');
    const pt = this.pointOf(btn || btns[res.q.answer]);
    if (res.right) {
      sfx.match(Math.min(6, 2 + (res.mult || 1)));
      haptic(15);
      if (!this.reduced) { this.fx.burst(pt.x, pt.y, undefined, 26, 260); this.fx.stars(pt.x, pt.y, 8, 50); }
      this.fx.text(pt.x, pt.y - 30, `+${res.gained}${res.mult > 1 ? ` ×${res.mult}` : ''}`, res.bold ? '#ffb347' : '#ffe066', res.bold ? 30 : 26);
      if (res.fast) setTimeout(() => !this.destroyed && this.fx.text(pt.x, pt.y - 62, '⚡ Lightning!', '#80d8ff', 20), 120);
      if (res.levelUp) setTimeout(() => { if (!this.destroyed) { sfx.fanfare(4); if (!this.reduced) this.fx.confetti(this.W, this.H, 110); this.fx.text(this.W / 2, this.H * 0.35, `⭐ Level ${res.levelUp}!${res.heart ? ' +1 💖' : ''}${res.fifty ? ' +1 ✂️' : ''}${res.boldUp ? ' +1 🔥' : ''}`, '#fff', 26); } }, 350);
      else if (this.sim.streak && this.sim.streak % 3 === 0) setTimeout(() => !this.destroyed && this.fx.text(this.W / 2, this.H * 0.25, `🔥 ${this.sim.streak} streak!`, '#ffb347', 28), 250);
    } else {
      btn?.classList.add('wrong');
      const chip = this.el.querySelector('.quiz-streak');
      if (chip) { chip.classList.add('calm'); chip.textContent = '💔 streak lost'; }
      sfx.bad();
      haptic(50);
      this.shake.kick(0.7);
      this.el.querySelector('.quiz-card')?.classList.add('shake');
      const h = [...this.el.querySelectorAll('.quiz-hearts span:not(.gone)')];
      for (const x of h.slice(res.bold ? -2 : -1)) x.classList.add('gone', 'pop-out');
    }
    this.hooks.onChange?.(this.sim);
    this.el.classList.toggle('bold', this.sim.bold);
    this.renderControls();
    const learn = res.q.learn;
    if (learn) {
      // Word Wise: always show the word card – that's where the learning happens
      const box = this.el.querySelector('.quiz-learn');
      box.hidden = false;
      box.innerHTML = `<div class="quiz-learn-in ${res.right ? 'ok' : 'bad'}"><b>${res.right ? '✅ Nice!' : '💡 Learn it:'}</b> <button class="quiz-say" data-say aria-label="Hear it">🔊</button>
        <div class="lw">${esc(learn.word)}</div><div class="lm">${esc(learn.meaning)}</div><div class="le">“${esc(learn.example).replace(new RegExp(`\\b(${learn.word}\\w*)`, 'i'), '<mark>$1</mark>')}”</div>
        <button class="btn sm green" data-next>${this.sim.over ? 'See my score' : 'Next ▶'}${res.right && !this.sim.over ? '<i class="auto"></i>' : ''}</button></div>`;
      this.pending = true;
      this.qForSay = learn.word;
      requestAnimationFrame(() => { this.el.scrollTop = this.el.scrollHeight; });
      this.saveWord(learn.word, res.right);
      // a word you knew moves on by itself (tap the card to stay); a miss waits for Next
      if (res.right && !this.sim.over) {
        this.timer = setTimeout(() => this.advance(), 1800);
        box.querySelector('.quiz-learn-in').onclick = (e) => { if (!e.target.closest('[data-next],[data-say]')) { clearTimeout(this.timer); box.querySelector('.auto')?.remove(); } };
      }
      return;
    }
    this.pending = true;
    this.timer = setTimeout(() => this.advance(), res.right ? 900 : 1500);
  }

  /** Word Wise keeps a little local word book (words met / still to master). */
  saveWord(word, right) {
    try {
      const k = 'tidepop-wordbook';
      const book = JSON.parse(localStorage.getItem(k) || '{}');
      if (!book[word]) this.sim.newWords = (this.sim.newWords || 0) + 1;
      const w = book[word] || { seen: 0, right: 0 };
      w.seen++; if (right) w.right++;
      book[word] = w;
      localStorage.setItem(k, JSON.stringify(book));
    } catch { /* private mode */ }
  }

  advance() {
    if (!this.pending || this.destroyed) return;
    clearTimeout(this.timer);
    this.pending = null;
    if (this.sim.over) { this.hooks.onOver?.(); return; }
    this.showQuestion(this.sim.q);
  }

  fifty() {
    if (this.locked) return;
    const res = this.sim.useFifty();
    if (!res.ok) return;
    sfx.zap();
    for (const i of res.removed) {
      const b = this.el.querySelector(`[data-i="${i}"]`);
      if (!b) continue;
      const pt = this.pointOf(b);
      this.fx.bubbles(pt.x, pt.y, 10, 60);
      b.disabled = true; b.classList.add('gone');
    }
    this.el.querySelector('.quiz-opts')?.classList.add('halved'); // the two left re-centre instead of leaving a hole
    this.renderControls();
  }

  skip() {
    if (this.locked) return;
    const res = this.sim.skip();
    if (!res.ok) return;
    sfx.swap();
    this.hooks.onChange?.(this.sim);
    if (this.sim.over) { this.hooks.onOver?.(); return; }
    this.showQuestion(this.sim.q);
  }

  pointOf(el) {
    if (!el) return { x: this.W / 2, y: this.H / 2 };
    const a = el.getBoundingClientRect(), c = this.canvas.getBoundingClientRect();
    return { x: a.left - c.left + a.width / 2, y: a.top - c.top + a.height / 2 };
  }

  // ------------------------------------------------------------- loop
  loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // The pause menu covers the question and stops its clock (logged, at most twice a question).
    // Switching apps or tabs does NOT stop it – no looking answers up while the clock is frozen.
    const menu = !!document.querySelector('.modal.open');
    const live = !this.locked && this.q && !this.sim.over;
    if (menu && live && !this.sim.held && this.sim.hold().ok) this.hooks.onChange?.(this.sim);
    if (!menu && this.sim.held && this.sim.shown().ok) this.hooks.onChange?.(this.sim);
    const paused = this.sim.held;
    const tdt = Math.min(30, (now - (this.lastT ?? now)) / 1000); // real time, also across a hidden tab
    this.lastT = now;
    if (!this.locked && !paused && this.q) {
      this.left = Math.max(0, this.left - tdt);
      const f = this.left / this.total;
      if (this.bar) { this.bar.style.setProperty('--t', f.toFixed(4)); this.bar.classList.toggle('low', this.left < 4); }
      const sec = Math.ceil(this.left);
      if (sec !== this.lastTick) {
        this.lastTick = sec;
        if (this.secEl) { this.secEl.textContent = sec; this.secEl.classList.toggle('low', sec <= 3); }
        if (sec <= 3 && sec > 0) { sfx.tap(); haptic(8); }
      }
      if (this.left <= 0) this.timeUp();
    }
    this.fx.update(dt);
    this.draw(now, dt);
  }

  draw(now, dt) {
    const { ctx, W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    this.shake.apply(ctx, dt);
    if (!this.reduced) {
      for (const b of this.ambient) {
        b.y -= b.s * dt;
        if (b.y < -0.05) { b.y = 1.05; b.x = Math.random(); }
        const x = b.x * W + Math.sin(now / 1200 + b.p) * 12, y = b.y * H;
        ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, b.r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath(); ctx.arc(x - b.r * 0.35, y - b.r * 0.35, b.r * 0.22, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    this.fx.draw(ctx);
    // the shake also nudges the DOM layer a touch
    this.el.style.translate = this.shake.v > 0.02 && !this.reduced ? `${(Math.random() - 0.5) * 10 * this.shake.v}px 0` : '';
  }
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Right', value: `✅ ${sim.correct}` },
    { label: 'Streak', value: sim.streak >= 3 ? `🔥 ${sim.streak}` : String(sim.streak), warn: false },
  ];
}
