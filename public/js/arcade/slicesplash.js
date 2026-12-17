// Slice Splash – swipe to slice the fruit flying out of the water, dodge the
// puffer-bombs. Pure, deterministic, fixed-timestep simulation (no DOM).
//
//  – 60 ticks a second in a 1000 × 1600 world. Fruit are lobbed up from below
//    the screen in waves; they arc and fall back.
//  – Slice with a swipe: every fruit the line touches pops. Several in ONE
//    swipe is a combo (3+ pays extra per fruit).
//  – Let a fruit fall off the bottom and you lose a heart (3 hearts, +1 every
//    1500 points). Slice a 🐡 puffer-bomb: -1 heart, combo lost, -25 points.
//  – ❄️ Ice freezes time (slow motion) for 4 s. ✨ Golden fruit starts a
//    FRENZY: 6 seconds of fruit worth double, flung in from the bottom AND
//    the sides – and none of them cost a heart if they get away. It ends with
//    a 🥥 coconut you can hack at again and again while time stands still.
//  – Now and then a slice is a CRITICAL (+25).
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
export const RADIUS = { fruit: 78, big: 96, bomb: 74, ice: 70, gold: 82, coco: 118 };
const FREEZE = 4 * TPS, FRENZY = 6 * TPS;
export const CRACK = 150;          // ticks the coconut hangs in the air once you start hacking at it
const CRIT_P = 0.06, CRIT = 25;
export const READY = 100;          // ticks before the first wave
export const COMBO_WINDOW = 40;    // a combo is the fruit you slice within 0.67 s of its first slice…
export const COMBO_GAP = 18;       // …with no more than 0.3 s between slices
export const COMBO_CAP = 10;       // the per-fruit combo bonus stops growing here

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
    this.nextWave = READY; // a beat to get ready before the first fruit
    this.freezeUntil = 0;
    this.frenzyUntil = 0;
    this.swipe = { n: 0, last: -99, x: 0, y: 0, t0: -99, hit: -99 }; // the current swipe and its combo
    this.nextLife = 750; // the first heart back comes early, then one every 1,500
    this.drops = 0; this.puffers = 0;
    this.over = false;
    this.overReason = '';
    this.events = [];
    this.evN = 0;
    this.lastStroke = -1;
    this.frenzies = 0;
    this.crits = 0;
    this.coco = null;      // the frenzy's finale coconut while it's in play
  }
  get score() { return this.points; }
  get d() { const t = this.tick / (TPS * 110); return Math.min(1, t * t * 0.4 + t * 0.6); } // difficulty 0..1 over ~110 s, gentle at first
  get d2() { return Math.max(0, Math.min(1, (this.tick - TPS * 100) / (TPS * 200))); } // then it keeps climbing to 5 min
  get frozen() { return this.tick < this.freezeUntil; }
  get frenzy() { return this.tick < this.frenzyUntil; }

  push(e) { e.n = this.evN++; e.tick = this.tick; this.events.push(e); if (this.events.length > 400) this.events.splice(0, 200); }

  // ------------------------------------------------------------ world
  spawn(kind, variant, free = false) {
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
      rot: rng.next() * 6.28, spin: (rng.next() - 0.5) * 0.12, sliced: false, seen: false, free,
    });
  }

  /** Frenzy: a volley of fruit flung across the screen from one side. */
  sideVolley(side) {
    const rng = this.rng, n = 2 + rng.int(3);
    for (let i = 0; i < n; i++) {
      const y = H * (0.5 + rng.next() * 0.3);
      this.items.push({
        id: this.nextId++, kind: 'fruit', variant: rng.int(FRUIT.length), x: side < 0 ? -90 - i * 60 : W + 90 + i * 60, y,
        vx: -side * (9 + rng.next() * 5), vy: -(11 + rng.next() * 7), r: RADIUS.fruit,
        rot: rng.next() * 6.28, spin: (rng.next() - 0.5) * 0.14, sliced: false, seen: true, free: true,
      });
    }
  }

  /** The end of a frenzy: one big coconut lobbed to the middle. */
  spawnCoco() {
    const apex = H * 0.3, rise = H + 90 - apex, vy = -Math.sqrt(2 * GRAVITY * rise);
    const it = { id: this.nextId++, kind: 'coco', variant: 0, x: W / 2 + (this.rng.next() - 0.5) * 200, y: H + 90, vx: 0, vy, r: RADIUS.coco, rot: 0, spin: 0.02, sliced: false, seen: false, free: true, hits: 0, until: 0, lastHit: -9 };
    it.vx = (W / 2 - it.x) / (-vy / GRAVITY);
    this.items.push(it);
    this.coco = it;
  }

  wave() {
    const rng = this.rng, d = this.d, frenzy = this.frenzy;
    const d2 = this.d2;
    if (frenzy) {
      // a frenzy alternates bottom bursts with volleys from the sides
      const k = this.frenzyWave = (this.frenzyWave || 0) + 1;
      if (k % 3 === 2) this.sideVolley(-1);
      else if (k % 3 === 0) this.sideVolley(1);
      else for (let i = 3 + rng.int(3); i > 0; i--) this.spawn('fruit', rng.int(FRUIT.length), true);
      this.nextWave = this.tick + 16 + rng.int(10);
      return;
    }
    const n = 1 + rng.int(1 + Math.round(1 + d * 4 + d2 * 2));
    for (let i = 0; i < n; i++) {
      let kind = 'fruit';
      const r = rng.next();
      if (!frenzy) {
        const bombP = 0.07 + d * 0.14 + d2 * 0.12;
        if (r < bombP && this.tick > 420) kind = 'bomb';
        else if (r > 0.985 - 0.01 * d + 0.008 * d2 && this.tick > 900) kind = 'gold';
        else if (r > 0.955 && this.tick > 600) kind = 'ice';
      }
      this.spawn(kind, rng.int(FRUIT.length));
    }
    const gap = frenzy ? 22 + rng.int(12) : Math.round(88 - 48 * d - 12 * d2 + rng.int(26 - 10 * d - 4 * d2));
    this.nextWave = this.tick + Math.max(22, gap);
  }

  /** Advance the world to `tick`. */
  advance(to) {
    to = Math.min(to, MAX_TICKS);
    while (this.tick < to && !this.over) {
      this.tick++;
      const k = (this.frozen ? 0.32 : 1) * (1 + 0.4 * this.d2);
      if (this.frozen && this.tick % 3) this.nextWave++; // ice slows the waves too
      for (const it of this.items) {
        if (it.until) { it.rot += 0.01; continue; } // a coconut being hacked hangs in the air
        it.vy += GRAVITY * k;
        it.x += it.vx * k;
        it.y += it.vy * k;
        it.rot += it.spin * k;
        if (!it.seen && it.y < H - 10) it.seen = true;
      }
      const c = this.coco;
      if (c && c.until && this.tick >= c.until) this.crack(c);
      // the frenzy is over: here comes the coconut
      if (this.frenzyUntil && this.tick === this.frenzyUntil) { this.spawnCoco(); this.nextWave = this.tick + 150; }
      // fruit that fall back off the bottom are misses
      for (const it of this.items) {
        if (it.seen && it.y > H + 110 && it.vy > 0 && !it.sliced) {
          it.sliced = true; // retire it
          if (it === this.coco) this.coco = null;
          if ((it.kind === 'fruit' || it.kind === 'gold') && !it.free) this.miss(it);
        }
      }
      this.items = this.items.filter((it) => !(it.seen && it.y > H + 120 && it.vy > 0) && it.y < H + 400 && it.x > -500 && it.x < W + 500);
      if (this.tick >= this.nextWave && !this.over) this.wave();
      if (this.tick >= MAX_TICKS) { this.over = true; this.overReason = 'Time!'; this.log.push(['q', this.tick]); }
    }
  }

  miss(it) {
    this.missed++;
    this.drops++;
    this.lives--;
    this.swipe.n = 0;
    this.push({ t: 'miss', x: it.x, id: it.id });
    this.checkOver();
  }

  checkOver() {
    if (this.lives <= 0 && !this.over) {
      this.over = true;
      const why = [this.drops && `${this.drops} dropped`, this.puffers && `${this.puffers} puffer${this.puffers > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
      this.overReason = `Out of hearts (${why}) · ${this.sliced} sliced · best combo ×${this.bestCombo}`;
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
    const dt = Math.max(1, Math.min(6, tick - (this.lastStroke < 0 ? tick - 1 : this.lastStroke)));
    if (len > MAX_STEP * dt + 1) return { ok: false };
    // lifting a finger and landing it somewhere else takes a moment
    if (fresh && this.lastStroke >= 0 && tick - this.lastStroke < 3) return { ok: false };
    // a new swipe has to start where the finger lands, anywhere – but a continuing one must continue from where it left off
    if (!fresh && Math.hypot(x1 - this.swipe.x, y1 - this.swipe.y) > MAX_STEP * dt + 40) return { ok: false };
    this.advance(tick);
    if (this.over) return { ok: true, hits: [] };
    this.lastStroke = tick;
    if (fresh || tick - this.swipe.last > 8) this.endCombo();
    this.swipe.last = tick;
    this.swipe.x = x2; this.swipe.y = y2;
    const hits = [];
    for (const it of this.items) {
      if (it.sliced || it.y > H + 40) continue;
      if (segDist(x1, y1, x2, y2, it.x, it.y) <= it.r) {
        if (it.kind === 'coco') this.hack(it);
        else hits.push(it);
      }
    }
    hits.sort((a, b) => (a.x - x1) * (x2 - x1) + (a.y - y1) * (y2 - y1) - ((b.x - x1) * (x2 - x1) + (b.y - y1) * (y2 - y1)));
    const dx = x2 - x1, dy = y2 - y1;
    const out = [];
    for (const it of hits) {
      it.sliced = true;
      if (it.kind === 'bomb') {
        this.lives--;
        this.puffers++;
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
      if (this.swipe.n && (this.tick - this.swipe.t0 > COMBO_WINDOW || this.tick - this.swipe.hit > COMBO_GAP)) this.endCombo();
      if (!this.swipe.n) this.swipe.t0 = this.tick;
      this.swipe.hit = this.tick;
      this.swipe.n++;
      const k = this.swipe.n;
      this.bestCombo = Math.max(this.bestCombo, k);
      let gain = it.kind === 'gold' ? 50 : it.r > 90 ? 15 : 10;
      const combo = k >= 3 ? (Math.min(k, COMBO_CAP) - 2) * 5 : 0;
      gain += combo;
      const crit = it.kind === 'fruit' && this.rng.next() < CRIT_P;
      if (crit) { gain += CRIT; this.crits++; }
      if (this.frenzy) gain *= 2;
      if (it.kind === 'gold' && !this.frenzy) { this.frenzyUntil = this.tick + FRENZY; this.frenzyWave = 0; this.frenzies++; this.nextWave = this.tick + 20; this.push({ t: 'frenzy', x: it.x, y: it.y, id: it.id }); }
      this.points += gain;
      this.sliced++;
      this.push({ t: 'slice', id: it.id, kind: it.kind, variant: it.variant, x: it.x, y: it.y, rot: it.rot, r: it.r, k, gain, combo, crit, ax: dx, ay: dy });
      out.push({ item: it, k, gain });
      this.gainLife();
    }
    return { ok: true, hits: out };
  }

  /** One hack at the coconut: it stops in mid-air and time stands still until it splits. */
  hack(it) {
    if (this.tick - it.lastHit < 6) return; // one hit per slash, not per finger sample
    it.lastHit = this.tick;
    if (!it.until) { it.until = this.tick + CRACK; this.freezeUntil = Math.max(this.freezeUntil, it.until); this.nextWave = Math.max(this.nextWave, it.until + 40); }
    it.hits++;
    const gain = 5 + Math.min(it.hits, 15);
    this.points += gain;
    this.push({ t: 'hack', id: it.id, x: it.x, y: it.y, n: it.hits, gain });
    this.gainLife();
  }

  crack(it) {
    it.sliced = true;
    this.coco = null;
    const gain = it.hits * 5;
    this.points += gain;
    this.push({ t: 'crack', id: it.id, x: it.x, y: it.y, n: it.hits, gain });
    this.gainLife();
  }

  gainLife() { while (this.points >= this.nextLife) { this.nextLife = this.nextLife < 1500 ? 1500 : this.nextLife + 1500; if (this.lives < 5) { this.lives++; this.push({ t: 'life' }); } } }

  /** Closes the current combo; a big one gets a shout-out. */
  endCombo() {
    if (this.swipe.n >= 3) this.push({ t: 'combo', n: this.swipe.n, x: this.swipe.x, y: this.swipe.y });
    this.swipe.n = 0;
  }

  // ------------------------------------------------------------ replay format
  /** Records and applies one segment. Used by the view and by replay. */
  swipeSeg(tick, x1, y1, x2, y2, fresh = 0) {
    const r = this.stroke(tick, Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), fresh ? 1 : 0);
    if (!r.ok) return r;
    // if this very swipe ended the game, the end marker has to stay the last entry
    const end = this.log[this.log.length - 1]?.[0] === 'q' ? this.log.pop() : null;
    // a stroke that carries on from the last point is stored as [tick, x, y]
    const carry = !fresh && this.prevEnd && this.prevEnd[0] === Math.round(x1) && this.prevEnd[1] === Math.round(y1);
    this.log.push(carry ? [tick, Math.round(x2), Math.round(y2)] : [tick, Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), fresh ? 1 : 0]);
    this.prevEnd = [Math.round(x2), Math.round(y2)];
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

/** Real time: the world runs at 60 ticks a second, so a stroke at tick T can't come before ~T/60 s of play. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 6 * 3600e3) return 'bad timing';
    prev = t;
    const tick = log[i][0] === 'q' ? log[i][1] : log[i][0];
    if (Number.isInteger(tick) && t < (tick * 1000) / TPS - 2500) return 'too fast';
  }
  return null;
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
    if ((a.length !== 6 && a.length !== 3) || !a.every((v) => Number.isInteger(v))) return { ok: false, reason: 'bad stroke', sim };
    if (a.length === 3 && !sim.prevEnd) return { ok: false, reason: 'bad stroke', sim };
    const r = a.length === 3 ? sim.swipeSeg(a[0], sim.prevEnd[0], sim.prevEnd[1], a[1], a[2], 0) : sim.swipeSeg(a[0], a[1], a[2], a[3], a[4], a[5]);
    if (!r.ok) return { ok: false, reason: 'impossible swipe', sim };
  }
  // the run must have ended (out of hearts, quit or time)
  return { ok: true, sim };
}

export default {
  id: 'slicesplash',
  title: 'Slice Splash',
  icon: '🍉',
  tagline: 'Swipe to slice fruit · dodge puffers',
  color: ['#00897b', '#1a237e'],
  maxLog: 8000,
  checkTiming,
  shellsPer: 80,
  milestone: 1500,
  create: (seed) => new SliceSplash(seed),
  replay,
};
export { SliceSplash, segDist };
