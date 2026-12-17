// Slice Splash – swipe to slice the fruit flying out of the water, dodge the
// puffer-bombs. Pure, deterministic, fixed-timestep simulation (no DOM).
//
//  – 60 ticks a second in a 1000 × 1600 world. Fruit are lobbed up from below
//    the screen in waves; they arc and fall back.
//  – Slice with a swipe: every fruit the line touches pops. Several in ONE
//    swipe is a combo (3+ pays extra per fruit).
//  – Let a fruit fall off the bottom and you lose a heart (3 hearts, +1 every
//    1500 points). Slice a 🐡 puffer-bomb: -1 heart, combo lost, -25 points.
//  – ❄️ Ice freezes time (slow motion) for 4 s. ⚡ Golden fruit starts a
//    FRENZY: 6 seconds of fruit-only waves worth double.
//  – The waves get faster, denser and trickier the longer you last.
//
// The log is just your swipe segments: [tick, x1, y1, x2, y2, newSwipe]. The
// server replays them through the same engine. Segments longer than a human
// finger can travel in the elapsed time are rejected, so a script can't
// "teleport" across the screen to slice everything at once.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const TPS = 60;
export const W = 1000, H = 1600;
export const GRAVITY = 0.5;
export const MAX_STEP = 150;       // units a swipe can travel per tick
export const MAX_TICKS = TPS * 60 * 12; // a 12-minute cap on any run
export const LIVES = 3;
export const FRUIT = ['🍉', '🍊', '🍎', '🍍', '🍓', '🍌', '🥝', '🍋', '🍇', '🥭'];
export const RADIUS = { fruit: 78, big: 96, bomb: 74, ice: 70, gold: 82 };
const FREEZE = 4 * TPS, FRENZY = 6 * TPS;

class SliceSplash {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x511ce);
    this.log = [['k', seedCheck(this.seed)]];
    this.tick = 0;
    this.items = [];
    this.nextId = 0;
    this.lives = LIVES;
    this.points = 0;
    this.sliced = 0;
    this.missed = 0;
    this.bestCombo = 0;
    this.nextWave = 40;
    this.freezeUntil = 0;
    this.frenzyUntil = 0;
    this.swipe = { n: 0, last: -99, x: 0, y: 0 }; // the current swipe's combo
    this.nextLife = 1500;
    this.over = false;
    this.overReason = '';
    this.events = [];
    this.evN = 0;
    this.lastStroke = -1;
  }
  get score() { return this.points; }
  get d() { return Math.min(1, this.tick / (TPS * 100)); } // difficulty 0..1 over ~100 s
  get frozen() { return this.tick < this.freezeUntil; }
  get frenzy() { return this.tick < this.frenzyUntil; }

  push(e) { e.n = this.evN++; e.tick = this.tick; this.events.push(e); if (this.events.length > 400) this.events.splice(0, 200); }

  // ------------------------------------------------------------ world
  spawn(kind, variant) {
    const rng = this.rng;
    const x0 = 120 + rng.next() * (W - 240);
    const apex = H * (0.16 + rng.next() * 0.34);
    const rise = H + 90 - apex;
    const vy = -Math.sqrt(2 * GRAVITY * rise);
    const T = -vy / GRAVITY;
    const xt = 170 + rng.next() * (W - 340);
    const vx = (xt - x0) / T;
    const big = kind === 'fruit' && variant === 0;
    this.items.push({
      id: this.nextId++, kind, variant, x: x0, y: H + 90, vx, vy, r: RADIUS[big ? 'big' : kind],
      rot: rng.next() * 6.28, spin: (rng.next() - 0.5) * 0.12, sliced: false, seen: false,
    });
  }

  wave() {
    const rng = this.rng, d = this.d, frenzy = this.frenzy;
    const n = frenzy ? 4 + rng.int(3) : 1 + rng.int(1 + Math.round(1 + d * 4));
    for (let i = 0; i < n; i++) {
      let kind = 'fruit';
      const r = rng.next();
      if (!frenzy) {
        const bombP = 0.07 + d * 0.14;
        if (r < bombP && this.tick > 420) kind = 'bomb';
        else if (r > 0.985 - 0.01 * d && this.tick > 900) kind = 'gold';
        else if (r > 0.955 && this.tick > 600) kind = 'ice';
      }
      this.spawn(kind, rng.int(FRUIT.length));
    }
    const gap = frenzy ? 22 + rng.int(12) : Math.round(88 - 48 * d + rng.int(26 - 10 * d));
    this.nextWave = this.tick + Math.max(26, gap);
  }

  /** Advance the world to `tick`. */
  advance(to) {
    to = Math.min(to, MAX_TICKS);
    while (this.tick < to && !this.over) {
      this.tick++;
      const k = this.frozen ? 0.32 : 1;
      for (const it of this.items) {
        it.vy += GRAVITY * k;
        it.x += it.vx * k;
        it.y += it.vy * k;
        it.rot += it.spin * k;
        if (!it.seen && it.y < H - 10) it.seen = true;
      }
      // fruit that fall back off the bottom are misses
      for (const it of this.items) {
        if (it.seen && it.y > H + 110 && it.vy > 0 && !it.sliced) {
          it.sliced = true; // retire it
          if (it.kind === 'fruit' || it.kind === 'gold') this.miss(it);
        }
      }
      this.items = this.items.filter((it) => !(it.seen && it.y > H + 120 && it.vy > 0) && it.y < H + 400);
      if (this.tick >= this.nextWave && !this.over) this.wave();
      if (this.tick >= MAX_TICKS) { this.over = true; this.overReason = 'Time!'; this.log.push(['q', this.tick]); }
    }
  }

  miss(it) {
    this.missed++;
    this.lives--;
    this.swipe.n = 0;
    this.push({ t: 'miss', x: it.x, id: it.id });
    this.checkOver();
  }

  checkOver() {
    if (this.lives <= 0 && !this.over) {
      this.over = true;
      this.overReason = `${this.sliced} sliced · best combo ×${this.bestCombo}`;
      this.log.push(['q', this.tick]); // the end tick, so the server's replay runs on far enough to see it
      this.push({ t: 'over' });
    }
  }

  // ------------------------------------------------------------ slicing
  /** A swipe segment at `tick`. Returns { ok, hits } or { ok:false } if it's impossible for a finger. */
  stroke(tick, x1, y1, x2, y2, fresh = 0) {
    if (this.over) return { ok: false };
    for (const v of [tick, x1, y1, x2, y2]) if (!Number.isFinite(v)) return { ok: false };
    if (tick < this.tick || tick < this.lastStroke) return { ok: false };
    if (x1 < -50 || x2 < -50 || y1 < -50 || y2 < -50 || x1 > W + 50 || x2 > W + 50 || y1 > H + 50 || y2 > H + 50) return { ok: false };
    const len = Math.hypot(x2 - x1, y2 - y1);
    // a finger can only move so fast: the segment may not be longer than the time since the last one allows
    const dt = Math.max(1, tick - (this.lastStroke < 0 ? tick - 1 : this.lastStroke));
    if (len > MAX_STEP * dt + 1) return { ok: false };
    // a new swipe has to start where the finger lands, anywhere – but a continuing one must continue from where it left off
    if (!fresh && Math.hypot(x1 - this.swipe.x, y1 - this.swipe.y) > MAX_STEP * dt + 40) return { ok: false };
    this.advance(tick);
    if (this.over) return { ok: true, hits: [] };
    this.lastStroke = tick;
    if (fresh || tick - this.swipe.last > 8) this.swipe.n = 0;
    this.swipe.last = tick;
    this.swipe.x = x2; this.swipe.y = y2;
    const hits = [];
    for (const it of this.items) {
      if (it.sliced || it.y > H + 40) continue;
      if (segDist(x1, y1, x2, y2, it.x, it.y) <= it.r) hits.push(it);
    }
    hits.sort((a, b) => (a.x - x1) * (x2 - x1) + (a.y - y1) * (y2 - y1) - ((b.x - x1) * (x2 - x1) + (b.y - y1) * (y2 - y1)));
    const dx = x2 - x1, dy = y2 - y1;
    const out = [];
    for (const it of hits) {
      it.sliced = true;
      if (it.kind === 'bomb') {
        this.lives--;
        this.swipe.n = 0;
        this.points = Math.max(0, this.points - 25);
        this.push({ t: 'bomb', x: it.x, y: it.y, id: it.id });
        out.push({ item: it, bomb: true });
        this.checkOver();
        if (this.over) break;
        continue;
      }
      if (it.kind === 'ice') {
        this.freezeUntil = this.tick + FREEZE;
        this.push({ t: 'freeze', x: it.x, y: it.y, id: it.id });
        out.push({ item: it, power: 'ice' });
        continue;
      }
      this.swipe.n++;
      const k = this.swipe.n;
      this.bestCombo = Math.max(this.bestCombo, k);
      let gain = it.kind === 'gold' ? 50 : it.r > 90 ? 15 : 10;
      const combo = k >= 3 ? (k - 2) * 5 : 0;
      gain += combo;
      if (this.frenzy) gain *= 2;
      if (it.kind === 'gold') { this.frenzyUntil = this.tick + FRENZY; this.nextWave = this.tick + 20; this.push({ t: 'frenzy', x: it.x, y: it.y, id: it.id }); }
      this.points += gain;
      this.sliced++;
      this.push({ t: 'slice', id: it.id, kind: it.kind, variant: it.variant, x: it.x, y: it.y, rot: it.rot, r: it.r, k, gain, combo, ax: dx, ay: dy });
      out.push({ item: it, k, gain });
      while (this.points >= this.nextLife) { this.nextLife += 1500; if (this.lives < 5) { this.lives++; this.push({ t: 'life' }); } }
    }
    return { ok: true, hits: out };
  }

  // ------------------------------------------------------------ replay format
  /** Records and applies one segment. Used by the view and by replay. */
  swipeSeg(tick, x1, y1, x2, y2, fresh = 0) {
    const r = this.stroke(tick, Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), fresh ? 1 : 0);
    if (!r.ok) return r;
    // if this very swipe ended the game, the end marker has to stay the last entry
    const end = this.log[this.log.length - 1]?.[0] === 'q' ? this.log.pop() : null;
    this.log.push([tick, Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), fresh ? 1 : 0]);
    if (end) this.log.push(end);
    return r;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q', this.tick]);
    this.over = true;
    this.overReason = `${this.sliced} sliced · best combo ×${this.bestCombo}`;
  }
  resign() { this.quit(); }
}

function segDist(x1, y1, x2, y2, px, py) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function replay(seed, log) {
  const sim = new SliceSplash(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (a[0] === 'q') {
      if (!Number.isInteger(a[1]) || a[1] < sim.tick) return { ok: false, reason: 'bad quit', sim };
      sim.advance(a[1]);
      if (!sim.over) sim.quit();
      continue;
    }
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    if (a.length !== 6 || !a.every((v) => Number.isInteger(v))) return { ok: false, reason: 'bad stroke', sim };
    const r = sim.swipeSeg(a[0], a[1], a[2], a[3], a[4], a[5]);
    if (!r.ok) return { ok: false, reason: 'impossible swipe', sim };
  }
  // the run must have ended (out of hearts, quit or time)
  return { ok: true, sim };
}

export default {
  id: 'slicesplash',
  title: 'Slice Splash',
  icon: '🍉',
  tagline: 'Swipe to slice fruit – dodge the puffer-bombs!',
  color: ['#00897b', '#1a237e'],
  maxLog: 4000,
  shellsPer: 80,
  milestone: 1500,
  create: (seed) => new SliceSplash(seed),
  replay,
};
export { SliceSplash, segDist };
