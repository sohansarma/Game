// Quiz engine shared by Reef Quiz (general knowledge) and Word Wise
// (vocabulary). A run is survival: 3 hearts, answer as many as you can.
// Quick answers score more (the last seconds are worth the most), streaks
// multiply, and 🔥 Bold doubles an answer's points but a miss costs two
// hearts. Every 10 right answers is a level up (+1 50:50, hold up to two);
// hearts come back every 10 up to 30, then every 20. The clock gets shorter as you go. Deterministic: the seed picks the order of
// questions and of the answers; the log records every answer by question id.
import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const LIVES = 3;
export const limitFor = (correct) => Math.max(6, 15 - Math.floor(correct / 8));
export const MAX_FIFTY = 2;
/** Points for a right answer before the streak: quick answers are worth far more. */
export const basePoints = (left, limit) => 100 + Math.round((15 * left * left) / Math.max(1, limit));
export const multFor = (streak) => Math.min(6, 1 + Math.floor(streak / 3)); // ×6 from a 15-streak: something to chase

export class QuizRun {
  constructor(seed, spec) {
    this.seed = seed >>> 0;
    this.spec = spec;
    this.rng = new Rng(this.seed ^ spec.salt);
    this.order = spec.order(this.rng);
    this.log = [['k', seedCheck(this.seed)]];
    this.pos = 0;
    this.lives = LIVES;
    this.streak = 0;
    this.bestStreak = 0;
    this.correct = 0;
    this.answered = 0;
    this.fifty = 1;
    this.skips = 1;
    this.points = 0;
    this.level = 1;
    this.over = false;
    this.overReason = '';
    this.q = null;
    this.limits = {}; // log index -> seconds the question allowed (for the timing check)
    this.after = {}; // log index -> ms the screen waits before the next question (reveal pause)
    this.views = 0; // 'v' marks for the current question (shown / resumed after a pause)
    this.bold = false;
    this.missed = [];
    this.next();
  }
  get score() { return this.points; }
  get limit() { return limitFor(this.correct); }
  get mult() { return multFor(this.streak); }

  next() {
    if (this.pos >= this.order.length) {
      const bonus = 500 + this.lives * 250;
      this.points += bonus;
      this.over = true;
      this.overReason = 'You answered every question!';
      this.q = null;
      return;
    }
    const id = this.order[this.pos++];
    const base = this.spec.question(id, this.rng);
    const opts = this.rng.shuffle([base.right, ...base.wrongs]);
    this.q = { ...base, id, opts, answer: opts.indexOf(base.right), removed: [], limit: this.limit };
    this.views = 0;
  }

  /** The view shows the question (or brings it back after a pause): the clock starts from here. */
  shown() {
    const q = this.q;
    if (this.over || !q || this.views >= 8) return { ok: false };
    this.views++;
    this.log.push(['v', q.id]);
    return { ok: true };
  }

  /** choice: 0–3, secs: whole seconds left on the clock (the view's timer). */
  answer(choice, secs, bold = this.bold) {
    const q = this.q;
    if (this.over || !q || !Number.isInteger(choice) || choice < 0 || choice > 3 || q.removed.includes(choice)) return { ok: false };
    const left = Math.max(0, Math.min(q.limit, Math.floor(Number(secs) || 0)));
    const b = bold ? 1 : 0;
    this.log.push(['a', q.id, choice, left, b]);
    const i = this.log.length - 1;
    this.limits[i] = q.limit;
    const right = choice === q.answer;
    this.after[i] = right ? 900 : 1500;
    return this.settle(q, right, left, choice, b);
  }
  timeout(bold = this.bold) {
    const q = this.q;
    if (this.over || !q) return { ok: false };
    const b = bold ? 1 : 0;
    this.log.push(['t', q.id, b]);
    const i = this.log.length - 1;
    this.limits[i] = q.limit;
    this.after[i] = 1500;
    return this.settle(q, false, 0, -1, b);
  }
  settle(q, right, left, choice, bold = 0) {
    this.answered++;
    const out = { ok: true, q, right, choice, gained: 0, bold: !!bold };
    if (right) {
      const mult = this.mult * (bold ? 2 : 1);
      out.gained = basePoints(left, q.limit) * mult;
      out.mult = mult;
      out.fast = left >= q.limit - 2;
      this.points += out.gained;
      this.correct++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      if (this.correct % 10 === 0) {
        this.level++;
        if (this.fifty < MAX_FIFTY) { this.fifty++; out.fifty = true; }
        if ((this.correct <= 30 || this.correct % 20 === 0) && this.lives < LIVES) { this.lives++; out.heart = true; }
        out.levelUp = this.level;
      }
    } else {
      this.streak = 0;
      this.lives -= bold ? 2 : 1;
      if (this.missed.length < 50) this.missed.push({ text: q.text, right: q.opts[q.answer] });
      if (this.lives <= 0) {
        this.lives = 0;
        this.over = true;
        this.overReason = `${this.correct} right · best streak ${this.bestStreak}`;
        this.q = null;
        return out;
      }
    }
    this.next();
    return out;
  }

  /** 50:50 – two wrong answers float away. */
  useFifty() {
    const q = this.q;
    if (this.over || !q || this.fifty <= 0 || q.removed.length) return { ok: false };
    this.log.push(['f', q.id]);
    this.fifty--;
    const wrong = [0, 1, 2, 3].filter((i) => i !== q.answer);
    // own little rng: using a lifeline must not change the options of later questions (fair duels)
    q.removed = new Rng(this.seed ^ (q.id * 7919) ^ 0x50).shuffle(wrong).slice(0, 2);
    return { ok: true, removed: q.removed };
  }
  /** Skip – a free pass to the next question. */
  skip() {
    const q = this.q;
    if (this.over || !q || this.skips <= 0) return { ok: false };
    this.log.push(['s', q.id]);
    this.skips--;
    this.next();
    return { ok: true, q };
  }
  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `${this.correct} right · best streak ${this.bestStreak}`;
  }
  resign() { this.quit(); }
  /** For the end card: a few questions you missed, with the right answer. */
  review() { return this.missed.slice(-3); }
}

export function quizReplay(spec) {
  return (seed, log) => {
    const sim = new QuizRun(seed, spec);
    if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
    for (let i = 1; i < log.length; i++) {
      const a = log[i];
      if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
      if (a[0] === 'q') { sim.quit(); continue; }
      if (a[1] !== sim.q?.id) return { ok: false, reason: 'question mismatch', sim };
      const res = a[0] === 'a' ? sim.answer(a[2], a[3], a[4] === 1) : a[0] === 't' ? sim.timeout(a[2] === 1) : a[0] === 'v' ? sim.shown() : a[0] === 'f' ? sim.useFifty() : a[0] === 's' ? sim.skip() : null;
      if (!res) return { ok: false, reason: 'unknown action', sim };
      if (!res.ok) return { ok: false, reason: 'illegal move', sim };
    }
    return { ok: true, sim };
  };
}

/**
 * Anti-cheat: the seconds-left in each answer is claimed by the client, so check it against
 * real elapsed time. You can't have 14 s left if you took 6 s; a timeout needs the full clock.
 */
export function quizTiming(log, ts, sim) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  // qStart: when the clock of the current question started. A 'v' mark is the screen showing the
  // question (or bringing it back after a pause); without one, the clock starts when the previous
  // question's reveal pause ended.
  let qStart = 0, prev = 0, resumed = false, seen = false;
  const times = [];
  for (let i = 1; i < log.length; i++) {
    if (!Number.isInteger(ts[i]) || ts[i] < prev || ts[i] > 6 * 3600e3) return 'bad timing';
    prev = ts[i];
    const [k, , , left] = log[i];
    if (k === 'v') { resumed = seen; seen = true; qStart = ts[i]; continue; }
    if (k === 'a') {
      const took = ts[i] - qStart;
      const limit = sim.limits[i] || 15;
      if (took < 900 && !resumed) return 'too fast';
      if (left > limit - Math.floor(took / 1000) + 1) return 'claimed time is impossible';
      if (!resumed) times.push(took);
    } else if (k === 't') {
      if (!resumed && ts[i] - qStart < ((sim.limits[i] || 15) - 1.5) * 1000) return 'timeout too fast';
    } else if (k !== 's') continue;
    qStart = ts[i] + (sim.after[i] || 0);
    resumed = seen = false;
  }
  if (times.length >= 10) {
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    const sd = Math.sqrt(times.reduce((a, b) => a + (b - mean) ** 2, 0) / times.length);
    if (sd < 0.1 * mean) return 'too regular';
  }
  return null;
}
