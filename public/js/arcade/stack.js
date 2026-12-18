// Reef Tower – tap to drop a sliding slab onto the tower. Overhang is cut
// off; a perfect drop keeps the full width and builds a streak (every 3rd
// perfect in a row grows the slab back a little). Miss completely and the
// run ends. Pure & deterministic: fixed 60 ticks/s, input = drop tick.
// Score = floor points (worth more in higher zones) + streak bonus for
// perfect drops. The perfect window widens with speed so a perfect is
// always at least ~1.5 frames wide; past floor 60 the abyss slowly
// tightens it again so every run ends.

export const WORLD_W = 100;
const START_W = 60;
const PERFECT = 1.4;
const NEAR = 3; // "almost perfect": snaps into place (losing a sliver), but no streak
// windows scale with the slab's current speed (units per tick)
export const perfectWin = (v, floors) => Math.max(PERFECT, 0.75 * v) * (floors > 60 ? Math.max(0.55, 1 - (floors - 60) * 0.006) : 1);
export const nearWin = (v, floors) => Math.max(NEAR, 1.8 * v) * (floors > 60 ? Math.max(0.6, 1 - (floors - 60) * 0.005) : 1);
// The climb has zones that change how the slab moves.
export const ZONES = [
  { from: 0, name: 'Reef', icon: '🪸', tip: 'Calm water' },
  { from: 15, name: 'Currents', icon: '🌊', tip: 'The slab surges and slows' },
  { from: 30, name: 'Windy surface', icon: '🌬️', tip: 'Fast with the wind, slow against it' },
  { from: 45, name: 'Starlight', icon: '✨', tip: 'Smooth, fast and quiet' },
  { from: 60, name: 'Abyss', icon: '🌌', tip: 'Faster, and the perfect zone keeps shrinking' },
];
export const zoneIndex = (floors) => ZONES.indexOf(zoneAt(floors));
export const zoneAt = (floors) => [...ZONES].reverse().find((z) => floors >= z.from);

class StackSim {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.tick = 0;
    this.started = false;
    this.over = false;
    this.overReason = '';
    this.tower = [{ x: (WORLD_W - START_W) / 2, w: START_W }];
    this.floors = 0;
    this.perfects = 0;
    this.streak = 0;
    this.bonus = 0;
    this.log = [];
    this.events = [];
    this.cut = null;
    this.v = 0;
    this.marks = []; // per drop: 'p' perfect, 'n' near, 'c' cut
    this.lastOff = 0; // signed timing error of the last drop, in ticks (+ late)
    this.spawn();
  }

  get score() {
    return (this.floorPts || 0) + this.bonus;
  }

  get speed() {
    // gentle ramp (extra gentle for the first 10 floors), a seed-dependent
    // wobble so dailies differ, and a little more pace in the abyss
    const f = this.floors;
    const base = f < 10 ? 0.85 + f * 0.02 : 1.05 + (f - 10) * 0.025;
    const cap = f > 60 ? Math.min(2.6, 2.1 + (f - 60) * 0.01) : 2.1;
    return Math.min(cap, base + ((this.seed >> (f % 24)) & 1) * 0.1);
  }

  spawn() {
    const top = this.tower[this.tower.length - 1];
    const fromLeft = (this.floors + (this.seed & 1)) % 2 === 0;
    // each floor starts a seed-dependent distance in, so every seed plays differently
    const inset = (Math.imul(this.seed ^ 0x9e3779b9, this.floors * 2 + 7) >>> 0) % 13;
    this.cur = { w: top.w, x: fromLeft ? -15 + inset : WORLD_W - top.w + 15 - inset, dir: fromLeft ? 1 : -1 };
  }

  start() {
    if (this.started || this.over) return;
    this.log.push(['s', this.tick]);
    this.started = true;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q', this.tick]);
    this.over = true;
    this.overReason = 'Cashed out';
  }

  step() {
    this.events = [];
    if (this.over || !this.started) return;
    this.tick++;
    const c = this.cur;
    let v = this.speed;
    const zone = zoneAt(this.floors).name;
    if (zone === 'Currents') v *= 1 + 0.45 * Math.sin(this.tick / 18 + (this.seed % 628) / 100);
    else if (zone === 'Windy surface') v *= c.dir === ((((this.seed >> 3) + (this.floors >> 1)) & 1) ? 1 : -1) ? 1.35 : 0.7;
    this.v = v;
    c.x += c.dir * v;
    const lo = -15, hi = WORLD_W - c.w + 15;
    if (c.x < lo) { c.x = lo + (lo - c.x); c.dir = 1; }
    if (c.x > hi) { c.x = hi - (c.x - hi); c.dir = -1; }
  }

  drop() {
    if (this.over) return { ok: false };
    if (!this.started) { this.start(); return { ok: true, started: true }; }
    this.log.push(['d', this.tick]);
    const top = this.tower[this.tower.length - 1];
    const c = this.cur;
    this.events = [];
    let x = c.x, w = c.w, perfect = false, near = false;
    const off = Math.abs(c.x - top.x);
    const v = this.v || this.speed;
    this.lastOff = v > 0 ? ((c.x - top.x) * c.dir) / v : 0;
    const pw = perfectWin(v, this.floors), nw = nearWin(v, this.floors);
    if (off > pw && off <= nw && c.w <= top.w + 0.01) {
      // so close: snap it on, lose a sliver, and the perfect streak ends
      near = true;
      w = Math.max(1, c.w - 1);
      x = top.x + (c.w - w) / 2;
      this.streak = 0;
      this.cut = null;
      this.marks.push('n');
    } else if (off <= pw) {
      perfect = true;
      x = top.x;
      this.streak++;
      this.perfects++;
      this.bonus += Math.min(50, 5 * this.streak);
      // every perfect heals a little, every 3rd in a row a lot
      w = Math.min(START_W, w + (this.streak % 3 === 0 ? 4 : 1));
      x = top.x - (w - c.w) / 2;
      if (x < 0) x = 0;
      if (x + w > WORLD_W) x = WORLD_W - w;
      this.cut = null;
      this.marks.push('p');
    } else {
      this.streak = 0;
      const left = Math.max(c.x, top.x);
      const right = Math.min(c.x + c.w, top.x + top.w);
      if (right - left <= 0.5) {
        this.over = true;
        this.overReason = `Toppled! Your tower is ${this.floors} floor${this.floors === 1 ? '' : 's'} tall`;
        this.cut = { x: c.x, w: c.w, y: this.tower.length };
        this.events.push('miss');
        return { ok: true, miss: true };
      }
      this.cut = c.x < top.x ? { x: c.x, w: top.x - c.x, y: this.tower.length } : { x: right, w: c.x + c.w - right, y: this.tower.length };
      x = left;
      w = right - left;
      this.marks.push('c');
    }
    this.tower.push({ x, w });
    this.floorPts = (this.floorPts || 0) + 10 + 5 * zoneIndex(this.floors);
    this.floors++;
    const before = zoneAt(this.floors - 1);
    this.events.push(perfect ? 'perfect' : near ? 'near' : 'place');
    this.spawn();
    const zone = zoneAt(this.floors);
    return { ok: true, perfect, near, zone: zone !== before ? zone : null };
  }
}

/**
 * Server check: the taps must have happened in real time, at a human pace,
 * with human imperfection. The game runs at 60 ticks/s, so the clock between
 * drops can't be much shorter than the ticks between them.
 */
function checkTiming(log, ts, sim) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0, first = -1, fast = 0;
  for (let i = 0; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 12 * 3600e3) return 'bad timing';
    if (log[i][0] === 'd') {
      if (first < 0) first = i;
      else {
        const dt = t - ts[i - 1], dticks = log[i][1] - log[i - 1][1];
        if (dt < 120) fast++;
        // a frame hitch can bunch a few taps, but not keep the game ahead of the clock
        if (t - ts[first] < (log[i][1] - log[first][1]) * (1000 / 60) * 0.8 - 1500) return 'game ran too fast';
        if (dticks < 4) return 'too fast';
      }
    }
    prev = t;
  }
  const drops = log.filter((a) => a[0] === 'd').length;
  if (fast > Math.max(3, drops * 0.05)) return 'too fast';
  // nobody lands 47 of 50 perfects in a row at speed
  const m = sim?.marks || [];
  let win = 0;
  for (let i = 0; i < m.length; i++) {
    win += m[i] === 'p';
    if (i >= 50) win -= m[i - 50] === 'p';
    if (i >= 49 && win >= 47) return 'too perfect';
  }
  if (drops > 400) return 'run too long';
  // a perfectly steady rhythm is a script
  const gaps = [];
  for (let i = 1; i < log.length; i++) if (log[i][0] === 'd' && log[i - 1][0] === 'd') gaps.push(ts[i] - ts[i - 1]);
  if (gaps.length >= 30) {
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    if (sd < mean * 0.05) return 'too regular';
  }
  return null;
}

function replay(seed, log) {
  const sim = new StackSim(seed);
  let last = -1;
  for (const a of log) {
    if (!Array.isArray(a) || !Number.isInteger(a[1]) || a[1] < last) return { ok: false, reason: 'bad action', sim };
    last = a[1];
    if (a[1] > 216000) return { ok: false, reason: 'run too long', sim }; // 1 hour of play
    while (sim.tick < a[1] && !sim.over && sim.started) sim.step();
    if (sim.over || sim.tick !== a[1]) return { ok: false, reason: 'input out of sync', sim };
    if (a[0] === 's') sim.start();
    else if (a[0] === 'd') sim.drop();
    else if (a[0] === 'q') sim.quit();
    else return { ok: false, reason: 'unknown action', sim };
  }
  // a run only ends by missing a drop or cashing out
  if (!sim.over) return { ok: false, reason: 'game not finished', sim };
  return { ok: true, sim };
}

export default {
  id: 'stack',
  title: 'Reef Tower',
  icon: '🗼',
  tagline: 'Tap to stack · nail perfect drops',
  color: ['#ffab91', '#4a148c'],
  maxLog: 500,
  shellsPer: 20,
  milestone: 900,
  firstTry: true,
  checkTiming,
  create: (seed) => new StackSim(seed),
  replay,
};
export { StackSim };
