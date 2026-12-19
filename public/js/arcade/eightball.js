// Reef Pool – 8-ball against a ladder of sea-creature bots. Pure, deterministic
// physics + rules + bots (no DOM). Same trick as Carrom: only + − × ÷ and sqrt
// (which IEEE-754 rounds identically everywhere), a fixed time step and a
// fixed update order, so the server can replay every shot from the log.
//
// Table: 1000 wide × 2000 tall (portrait), six pockets, 15 balls + cue ball.
// Rules (simplified WPA 8-ball):
//  – Break, then the first ball you legally pocket on an open table gives
//    you solids (1–7) or stripes (9–15). Pocket your group, then the 8.
//  – Keep shooting while you pocket one of your balls without a foul.
//  – Fouls (opponent gets ball-in-hand): cue ball pocketed, no ball hit,
//    wrong ball hit first, or nothing reaches a cushion after the contact.
//  – Pocket the 8 early, or scratch on it, and you lose the rack.
// English: aim the cue off-centre – top spin (follow), back spin (draw) and
// side spin that bends the bounce off cushions.
//
// Ranked play is a ladder: win a rack to meet a sharper bot, lose a rack and
// the run ends. Faster, cleaner wins score more.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const TW = 1000, TH = 2000;
export const R = 25;                       // ball radius
export const CUSH = 14;                    // cushion thickness (visual) – centres stay R from the cloth edge
export const MAXV = 48;                    // cue ball speed at full power (units per tick)
export const POCKETS = [
  { x: 14, y: 14, r: 56 }, { x: TW - 14, y: 14, r: 56 },
  { x: -2, y: TH / 2, r: 50 }, { x: TW + 2, y: TH / 2, r: 50 },
  { x: 14, y: TH - 14, r: 56 }, { x: TW - 14, y: TH - 14, r: 56 },
];
export const HEAD_Y = TH * 0.75;           // head string: cue ball in hand on the break goes behind it
export const FOOT = { x: TW / 2, y: TH * 0.27 };

// Cloth friction: a ball rolls on and on like on a real table (a medium shot runs 2–3 lengths).
const SUB = 3, ROLL = 0.9993, DEC = 0.02, STOP = 0.05;
const WALL_E = 0.8, BALL_E = 0.96, MAX_TICKS = 3000, MAX_SHOTS = 70;
// Natural roll. A struck cue ball first slides, then friction turns that into rolling the further
// it travels (a hard shot slides for longer). `roll` is its spin along the way it's going:
// 0 = sliding (stun), 1 = rolling naturally, >1 extra top spin, <0 back spin. When it hits a ball,
// that spin grips the cloth and pulls it on along its old line: final = 5/7·after + 2/7·roll·before,
// eased in over a few ticks, so the cue ball follows through and curves off cut shots like a real one.
const GRIP = 2 / 7, EASE = 0.22, SPIN_MAX = 1.6;
const slideLen = (sp) => 150 + 1.2 * sp * sp;

export const isSolid = (id) => id >= 1 && id <= 7;
export const isStripe = (id) => id >= 9 && id <= 15;
export const groupOf = (id) => (isSolid(id) ? 'solid' : isStripe(id) ? 'stripe' : id === 8 ? 'eight' : 'cue');

const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
const norm = (x, y) => { const l = Math.sqrt(x * x + y * y) || 1; return [x / l, y / l]; };
/** Cue speed for a power 0..1000: gentle taps are usable, full power is a cannon. */
export const speedFor = (power) => { const p = power / 1000; return MAXV * p * (0.35 + 0.65 * p); };
/** The power that gives a cue speed (inverse of speedFor). */
export const powerFor = (speed) => { const x = Math.min(1, Math.max(0, speed / MAXV)); return Math.round(1000 * ((-0.35 + Math.sqrt(0.1225 + 2.6 * x)) / 1.3)); };

export class Table {
  constructor(rng) {
    this.balls = [];
    for (let i = 0; i < 16; i++) this.balls.push({ id: i, x: 0, y: 0, vx: 0, vy: 0, on: true });
    this.rack(rng);
    this.events = [];
  }

  /** Triangle at the foot spot: 8 in the middle, a solid and a stripe in the back corners. */
  rack(rng) {
    const ids = [];
    for (let i = 1; i <= 15; i++) if (i !== 8) ids.push(i);
    rng.shuffle(ids);
    const rows = [[0], [0, 0], [0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0, 0]];
    const place = [];
    const dx = R * 2 + 0.4, dy = R * Math.sqrt(3) + 0.4;
    for (let r = 0; r < 5; r++) for (let c = 0; c <= r; c++) place.push({ r, c, x: FOOT.x + (c - r / 2) * dx, y: FOOT.y - r * dy });
    // 8 goes in the centre of row 3 (index 4)
    let k = 0;
    const centre = place.findIndex((p) => p.r === 2 && p.c === 1);
    const corners = place.filter((p) => p.r === 4 && (p.c === 0 || p.c === 4));
    const solid = ids.find(isSolid), stripe = ids.find(isStripe);
    const rest = ids.filter((i) => i !== solid && i !== stripe);
    rng.shuffle(rest);
    const assign = new Map();
    assign.set(centre, 8);
    const cornerIdx = corners.map((c) => place.indexOf(c));
    assign.set(cornerIdx[0], rng.next() < 0.5 ? solid : stripe);
    assign.set(cornerIdx[1], assign.get(cornerIdx[0]) === solid ? stripe : solid);
    for (let i = 0; i < place.length; i++) {
      if (assign.has(i)) continue;
      assign.set(i, rest[k++]);
    }
    place.forEach((p, i) => { const b = this.balls[assign.get(i)]; b.x = p.x; b.y = p.y; b.vx = b.vy = 0; b.on = true; });
    const cue = this.balls[0];
    cue.x = TW / 2; cue.y = HEAD_Y + 180; cue.vx = cue.vy = 0; cue.on = true;
    this.balls[0].side = 0; this.balls[0].fx = 0; this.balls[0].fy = 0;
  }

  get moving() { return this.balls.some((b) => b.on && (b.vx !== 0 || b.vy !== 0)); }

  /**
   * Strike the cue ball: (dx,dy) direction, power 0..1000, spin (sx = side, sy = top(+)/back(-)), each −100..100.
   * Runs the physics to rest. Returns { first, pocketed, cushion, scratch, ticks } and fills this.events.
   * If `frames` is an array, the position of every ball is pushed each tick (for animation).
   */
  shoot(dx, dy, power, sx, sy, frames = null) {
    const cue = this.balls[0];
    const [ux, uy] = norm(dx, dy);
    const speed = speedFor(power);
    cue.vx = ux * speed; cue.vy = uy * speed;
    cue.side = sx / 100;
    cue.roll0 = (sy / 100) * SPIN_MAX; cue.slid = 0; cue.slideL = slideLen(speed); cue.fx = 0; cue.fy = 0;
    this.events = [];
    const res = { first: 0, pocketed: [], cushion: false, scratch: false, ticks: 0, hits: 0 };
    const balls = this.balls;
    for (let t = 0; t < MAX_TICKS; t++) {
      // the cue ball's spin taking hold after a contact
      if (cue.on && (cue.fx !== 0 || cue.fy !== 0)) {
        cue.vx += cue.fx * EASE; cue.vy += cue.fy * EASE; cue.fx -= cue.fx * EASE; cue.fy -= cue.fy * EASE;
        if (cue.fx * cue.fx + cue.fy * cue.fy < 0.0004) { cue.vx += cue.fx; cue.vy += cue.fy; cue.fx = 0; cue.fy = 0; }
      }
      for (let s = 0; s < SUB; s++) {
        for (const b of balls) if (b.on && (b.vx !== 0 || b.vy !== 0)) { b.x += b.vx / SUB; b.y += b.vy / SUB; }
        if (cue.on) cue.slid += Math.sqrt(cue.vx * cue.vx + cue.vy * cue.vy) / SUB;
        // ball–ball
        for (let i = 0; i < 16; i++) {
          const a = balls[i];
          if (!a.on) continue;
          for (let j = i + 1; j < 16; j++) {
            const b = balls[j];
            if (!b.on) continue;
            if (a.vx === 0 && a.vy === 0 && b.vx === 0 && b.vy === 0) continue;
            const d2 = dist2(a.x, a.y, b.x, b.y);
            if (d2 >= 4 * R * R || d2 === 0) continue;
            const d = Math.sqrt(d2);
            const nx = (b.x - a.x) / d, ny = (b.y - a.y) / d;
            const rv = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
            const over = (2 * R - d) / 2;
            a.x -= nx * over; a.y -= ny * over; b.x += nx * over; b.y += ny * over;
            if (rv <= 0) continue;
            // the cue ball's first touch: remember who
            const cueHit = a.id === 0 ? b : b.id === 0 ? a : null;
            if (cueHit && !res.first) res.first = cueHit.id;
            const c = balls[0], pvx = c.vx + c.fx, pvy = c.vy + c.fy; // its velocity before, spin still to come included
            const j2 = (rv * (1 + BALL_E)) / 2;
            a.vx -= j2 * nx; a.vy -= j2 * ny; b.vx += j2 * nx; b.vy += j2 * ny;
            res.hits++;
            this.events.push({ t: 'hit', tick: t, a: a.id, b: b.id, v: rv, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            if (cueHit) {
              // spin left on the cue ball by now: it drifts from what you put on it towards natural roll
              const roll = 1 + (c.roll0 - 1) * (c.slideL / (c.slideL + c.slid));
              c.fx = GRIP * (roll * pvx - c.vx); c.fy = GRIP * (roll * pvy - c.vy);
              c.roll0 = 1; c.slid = 0; // once that has taken hold it is rolling along its new line
            }
          }
        }
        // cushions
        for (const b of balls) {
          if (!b.on || (b.vx === 0 && b.vy === 0)) continue;
          let hit = 0;
          if (b.x < R) { b.x = R + (R - b.x); if (b.vx < 0) { b.vx = -b.vx * WALL_E; hit = 1; if (b.id === 0 && b.side) { b.vy += b.side * Math.abs(b.vx) * 0.5; } } }
          else if (b.x > TW - R) { b.x = (TW - R) - (b.x - (TW - R)); if (b.vx > 0) { b.vx = -b.vx * WALL_E; hit = 1; if (b.id === 0 && b.side) { b.vy -= b.side * Math.abs(b.vx) * 0.5; } } }
          if (b.y < R) { b.y = R + (R - b.y); if (b.vy < 0) { b.vy = -b.vy * WALL_E; hit = 2; if (b.id === 0 && b.side) { b.vx -= b.side * Math.abs(b.vy) * 0.5; } } }
          else if (b.y > TH - R) { b.y = (TH - R) - (b.y - (TH - R)); if (b.vy > 0) { b.vy = -b.vy * WALL_E; hit = 2; if (b.id === 0 && b.side) { b.vx += b.side * Math.abs(b.vy) * 0.5; } } }
          if (hit) {
            if (res.first) res.cushion = true;
            if (b.id === 0) { b.side *= 0.55; b.roll0 = 0; b.slid = 0; b.slideL = slideLen(Math.sqrt(b.vx * b.vx + b.vy * b.vy)); b.fx *= 0.3; b.fy *= 0.3; }
            this.events.push({ t: 'rail', tick: t, id: b.id, v: Math.sqrt(b.vx * b.vx + b.vy * b.vy), x: b.x, y: b.y });
          }
        }
        // pockets
        for (let pi = 0; pi < 6; pi++) {
          const p = POCKETS[pi];
          for (const b of balls) {
            if (!b.on) continue;
            const d2p = dist2(b.x, b.y, p.x, p.y);
            if (d2p >= p.r * p.r) continue;
            if (pi === 2 || pi === 3) {
              const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy) || 1;
              const inward = (pi === 2 ? -b.vx : b.vx) / sp;
              if (d2p > 32 * 32 && inward < 0.3) continue;
            }
            {
              b.on = false; b.vx = b.vy = 0;
              this.events.push({ t: 'pocket', tick: t, id: b.id, pocket: pi, x: p.x, y: p.y });
              if (b.id === 0) res.scratch = true; else res.pocketed.push(b.id);
            }
          }
        }
      }
      // friction: a little rolling drag plus a steady slow-down
      let any = false;
      for (const b of balls) {
        if (!b.on) continue;
        if (b.id === 0 && (b.fx !== 0 || b.fy !== 0)) any = true; // spin still to take hold
        if (b.vx === 0 && b.vy === 0) continue;
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
        const ns = sp * ROLL - DEC;
        if (ns <= STOP) { b.vx = 0; b.vy = 0; } else { b.vx *= ns / sp; b.vy *= ns / sp; any = true; }
      }
      if (frames) frames.push(balls.map((b) => (b.on ? [b.x, b.y] : null)));
      res.ticks = t + 1;
      if (!any) break;
    }
    for (const b of balls) { b.vx = 0; b.vy = 0; }
    cue.fx = 0; cue.fy = 0;
    return res;
  }

  /** Is the straight path from (ax,ay) to (bx,by) free of balls (other than `skip`) for a ball of radius R? */
  clear(ax, ay, bx, by, skip = []) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    for (const b of this.balls) {
      if (!b.on || skip.includes(b.id)) continue;
      let t = l2 ? ((b.x - ax) * dx + (b.y - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      if (dist2(b.x, b.y, ax + dx * t, ay + dy * t) < (2 * R - 1) * (2 * R - 1)) return false;
    }
    return true;
  }

  /** Can the cue ball sit at (x,y)? */
  free(x, y, headOnly = false) {
    if (x < R + 2 || x > TW - R - 2 || y < R + 2 || y > TH - R - 2) return false;
    if (headOnly && y < HEAD_Y) return false;
    for (const b of this.balls) if (b.on && b.id !== 0 && dist2(b.x, b.y, x, y) < 4 * R * R) return false;
    return true;
  }
}

// ------------------------------------------------------------------ one rack
export const BOTS = [
  { name: 'Pip the Pufferfish', icon: '🐡', skill: 0.1, hue: 45 },
  { name: 'Ollie the Octopus', icon: '🐙', skill: 0.28, hue: 285 },
  { name: 'Shelly', icon: '🐢', skill: 0.44, hue: 140 },
  { name: 'Captain Crab', icon: '🦀', skill: 0.58, hue: 10 },
  { name: 'Marina the Mermaid', icon: '🧜', skill: 0.7, hue: 190 },
  { name: 'Kraken', icon: '🦑', skill: 0.8, hue: 330 },
  { name: 'Poseidon', icon: '🔱', skill: 0.9, hue: 55 },
  { name: 'Leviathan', icon: '🐉', skill: 0.97, hue: 160, boss: true },
];

export class Rack {
  constructor(rng, bot, breaker = 0) {
    this.rng = rng;
    this.bot = bot;
    this.table = new Table(rng);
    this.turn = breaker;
    this.groups = [null, null];     // 'solid' | 'stripe' per side
    this.inHand = true;             // the breaker places the cue ball behind the head string
    this.breakShot = true;
    this.shots = [0, 0];
    this.fouls = [0, 0];
    this.winner = -1;
    this.last = null;               // result of the last shot, for messages
    this.potted = [[], []];         // balls each side has pocketed
    this.total = 0;
  }

  group(side) { return this.groups[side]; }
  remaining(side) {
    const g = this.groups[side];
    if (!g) return 7;
    return this.table.balls.filter((b) => b.on && groupOf(b.id) === g).length;
  }
  /** The side may shoot the 8 only when its group is cleared. */
  onEight(side) { return !!this.groups[side] && this.remaining(side) === 0; }

  legalFirst(side, id, onEight = this.onEight(side)) {
    if (!id) return false;
    if (onEight) return id === 8;
    if (!this.groups[side]) return id !== 8;
    return groupOf(id) === this.groups[side];
  }

  place(x, y) {
    // ball in hand: place it, and you may move it again until you shoot
    if (!(this.inHand || this.moveable) || this.winner >= 0) return false;
    const c = this.table.balls[0];
    if (this.moveable) c.on = false; // don't block its own new spot
    const ok = this.table.free(x, y, this.breakShot);
    c.on = true;
    if (!ok) return false;
    c.x = x; c.y = y; c.vx = c.vy = 0;
    this.inHand = false;
    this.moveable = true;
    return true;
  }

  /** Take a shot for the side whose turn it is. Returns the shot result + verdict. */
  shot(dx, dy, power, sx, sy, frames = null) {
    if (this.winner >= 0 || this.inHand) return null;
    this.moveable = false;
    const side = this.turn;
    const t = this.table;
    const pre8 = this.onEight(side);  // judged on the table as it was before the shot
    const res = t.shoot(dx, dy, power, sx, sy, frames);
    this.shots[side]++;
    this.total++;
    const pocketed = res.pocketed;
    const out = { side, ...res, foul: false, why: '', continues: false, events: t.events };
    // the 8-ball on the break is re-spotted
    if (this.breakShot && pocketed.includes(8)) {
      const b = t.balls[8]; b.on = true; b.x = FOOT.x; b.y = FOOT.y; b.vx = b.vy = 0;
      while (t.balls.some((o) => o !== b && o.on && dist2(o.x, o.y, b.x, b.y) < 4 * R * R) && b.y > R + 2) b.y -= 2 * R + 1;
      pocketed.splice(pocketed.indexOf(8), 1);
      out.respot = true;
    }
    // fouls
    const first = res.first;
    if (res.scratch) { out.foul = true; out.why = 'Scratch!'; }
    else if (!first) { out.foul = true; out.why = 'Missed everything'; }
    else if (!this.legalFirst(side, first, pre8)) { out.foul = true; out.why = this.groups[side] || first === 8 ? (first === 8 ? 'Hit the 8 first' : 'Wrong ball first') : 'Wrong ball first'; }
    else if (!pocketed.length && !res.cushion && !(this.breakShot)) { out.foul = true; out.why = 'No ball touched a cushion'; }
    // 8-ball outcomes
    const eightIn = pocketed.includes(8);
    if (eightIn) {
      const clearedBefore = pre8;
      if (clearedBefore && !out.foul) { this.finish(side, 'sank the 8', side); out.win = true; }
      else this.finish(1 - side, clearedBefore ? 'fouled on the 8' : 'sank the 8 too early', side);
      this.last = out;
      this.breakShot = false;
      return out;
    }
    // assign groups on an open table with the first legal pocketed ball
    if (!this.groups[0] && !this.groups[1] && !out.foul && !this.breakShot) {
      const pk = pocketed.find((id) => id !== 8);
      if (pk) { this.groups[side] = groupOf(pk); this.groups[1 - side] = this.groups[side] === 'solid' ? 'stripe' : 'solid'; out.assigned = this.groups[side]; }
    } else if (!this.groups[0] && !this.groups[1] && !out.foul && this.breakShot) {
      // a break that pockets something keeps the table open: no groups yet
    }
    const mine = pocketed.filter((id) => (this.groups[side] ? groupOf(id) === this.groups[side] : id !== 8));
    for (const id of pocketed) this.potted[side].push(id);
    this.breakShot = false;
    out.continues = !out.foul && mine.length > 0;
    if (out.foul) { this.fouls[side]++; this.inHand = true; this.turn = 1 - side; if (res.scratch) { const c = t.balls[0]; c.on = true; c.x = TW / 2; c.y = HEAD_Y + 100; } }
    else if (!out.continues) this.turn = 1 - side;
    if (this.total >= MAX_SHOTS && this.winner < 0) {
      const a = this.remaining(0), b = this.remaining(1), tie = this.tieTo ?? 1;
      this.finish(!this.groups[0] ? tie : a < b ? 0 : b < a ? 1 : tie, 'time');
    }
    this.last = out;
    return out;
  }

  finish(w, why, by = -1) { this.winner = w; this.why = why; this.by = by; }
  /** The rack's ending in words, naming who did it. */
  describe(botName) {
    if (this.why === 'time') return this.winner === 0 ? 'Shot clock: you had fewer balls left' : `Shot clock: ${botName} had fewer balls left`;
    return `${this.by === 0 ? 'You' : botName} ${this.why}${this.why === 'sank the 8' ? '!' : ''}`;
  }
  get reason() { return this.describe(this.bot.name.split(' ')[0]); }
}

// ------------------------------------------------------------------ bots
/** Picks a shot for `side`. Returns { dx, dy, power, sx, sy }. Deterministic given the rng. */
export function botShot(rack, side, skill, rng) {
  const t = rack.table, cue = t.balls[0];
  if (rack.breakShot) {
    // a proper break: full power into the head ball
    const head = t.balls.filter((b) => b.on && b.id !== 0).reduce((m, b) => (b.y > m.y ? b : m));
    const [dx, dy] = norm(head.x - cue.x + (rng.next() - 0.5) * 8 * (1 - skill), head.y - cue.y);
    return { dx: Math.round(dx * 10000), dy: Math.round(dy * 10000), power: Math.round(880 + skill * 120), sx: 0, sy: 0 };
  }
  const targets = t.balls.filter((b) => b.on && b.id !== 0 && rack.legalFirst(side, b.id));
  let best = null;
  const options = [];
  for (const b of targets) {
    for (const p of POCKETS) {
      const [px, py] = norm(p.x - b.x, p.y - b.y);
      const gx = b.x - px * 2 * R, gy = b.y - py * 2 * R;       // ghost ball
      if (gx < R || gx > TW - R || gy < R || gy > TH - R) continue;
      const [cx, cy] = norm(gx - cue.x, gy - cue.y);
      const cut = cx * px + cy * py;                              // 1 = straight on
      if (cut < 0.3) continue;
      if (!t.clear(cue.x, cue.y, gx, gy, [0, b.id])) continue;
      if (!t.clear(b.x, b.y, p.x, p.y, [0, b.id])) continue;
      const d1 = Math.sqrt(dist2(cue.x, cue.y, gx, gy)), d2 = Math.sqrt(dist2(b.x, b.y, p.x, p.y));
      const score = cut * 3 - (d1 + d2) / 1500 + (b.id === 8 ? 0.5 : 0) + rng.next() * 0.15;
      const o = { score, gx, gy, b, p, d1, d2, cut };
      options.push(o);
      if (!best || score > best.score) best = o;
    }
  }
  // weaker bots don't always see the best shot
  if (options.length > 1 && rng.next() < (1 - skill) * 0.45) best = options[rng.int(options.length)];
  const noise = Math.pow(1 - skill, 1.5) * 0.075;
  if (best) {
    let [dx, dy] = norm(best.gx - cue.x, best.gy - cue.y);
    const off = (rng.next() + rng.next() - 1) * noise * (1 + best.d1 / 900);
    dx += -dy * off; dy += dx * off;
    const need = Math.sqrt(0.06 * (best.d1 + best.d2)) * (1.12 + (1 - skill) * 0.5) + 2;
    const power = Math.max(120, Math.min(1000, powerFor(need) + Math.round((rng.next() - 0.5) * (1 - skill) * 160)));
    return { dx: Math.round(dx * 10000), dy: Math.round(dy * 10000), power, sx: 0, sy: skill > 0.8 && best.cut > 0.9 ? 18 : 0 };
  }
  // no pot on: a safety – roll into the nearest legal ball we can see, firmly enough to reach a cushion
  let near = null;
  for (const b of targets) {
    const d = dist2(cue.x, cue.y, b.x, b.y);
    const open = t.clear(cue.x, cue.y, b.x, b.y, [0, b.id]);
    if (!near || (open && !near.open) || (open === near.open && d < near.d)) near = { d, b, open };
  }
  const tgt = near ? near.b : t.balls.find((b) => b.on && b.id !== 0) || { x: TW / 2, y: TH / 2 };
  const [dx, dy] = norm(tgt.x - cue.x, tgt.y - cue.y);
  const need = Math.sqrt(0.06 * (Math.sqrt(near ? near.d : 250000) + 500)) * 1.25 + 2;
  return { dx: Math.round(dx * 10000), dy: Math.round(dy * 10000), power: Math.min(1000, powerFor(need) + Math.round(rng.next() * 60)), sx: 0, sy: 0 };
}

/** Where a bot puts the cue ball: behind the head string on the break, else the spot with the best shot. */
export function botPlace(rack, side, rng) {
  const t = rack.table;
  if (rack.breakShot) return { x: Math.round(TW / 2 + (rng.next() - 0.5) * 200), y: Math.round(HEAD_Y + 140) };
  let best = null;
  const targets = t.balls.filter((b) => b.on && b.id !== 0 && rack.legalFirst(side, b.id));
  for (let i = 0; i < 40; i++) {
    const x = Math.round(R + 20 + rng.next() * (TW - 2 * R - 40)), y = Math.round(R + 20 + rng.next() * (TH - 2 * R - 40));
    if (!t.free(x, y)) continue;
    let s = rng.next() * 0.2;
    for (const b of targets) {
      for (const p of POCKETS) {
        const [px, py] = norm(p.x - b.x, p.y - b.y);
        const gx = b.x - px * 2 * R, gy = b.y - py * 2 * R;
        const [cx, cy] = norm(gx - x, gy - y);
        if (cx * px + cy * py > 0.8 && t.clear(x, y, gx, gy, [0, b.id]) && t.clear(b.x, b.y, p.x, p.y, [0, b.id])) s += 1;
      }
    }
    if (!best || s > best.s) best = { s, x, y };
  }
  return best ? { x: best.x, y: best.y } : { x: TW / 2, y: HEAD_Y + 100 };
}

// ------------------------------------------------------------------ the ladder run
export const MAX_RACKS = 8;
export const LIVES = 3;

class ReefPool {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x8ba11);
    this.log = [['k', seedCheck(this.seed)]];
    this.level = 0;          // racks won
    this.lives = LIVES;      // a lost rack costs a life; you re-rack against the same bot
    this.racks = 0;          // racks played
    this.points = 0;
    this.over = false;
    this.overReason = '';
    this.history = [];
    this.results = [];       // finished racks
    this.rack = null;
    this.events = [];        // shot results for the view: { side, res, frames? }
    this.evN = 0;
    this.record = false;     // the view turns this on to get animation frames
    this.newRack();
  }
  get score() { return this.points; }
  get bot() { return BOTS[Math.min(this.level, BOTS.length - 1)]; }
  get myTurn() { return !this.over && this.rack && this.rack.winner < 0 && this.rack.turn === 0; }

  newRack() {
    const breaker = this.racks++ % 2; // alternate the break: you, bot, you…
    this.rack = new Rack(this.rng, this.bot, breaker);
    this.push({ t: 'rack', n: this.level + 1, bot: this.bot, breaker, lives: this.lives, retry: this.racks > this.level + 1, balls: this.rack.table.balls.map((b) => [b.x, b.y, b.on]) });
    this.runBots();
  }

  push(e) { e.n = this.evN++; this.events.push(e); if (this.events.length > 200) this.events.splice(0, 100); }

  /** Bots act until it is your turn or the rack is decided. */
  runBots() {
    let guard = 0;
    const r = this.rack;
    while (!this.over && r.winner < 0 && r.turn === 1 && guard++ < 80) {
      const skill = this.bot.skill;
      if (r.inHand) {
        let p = botPlace(r, 1, this.rng);
        for (let i = 0; !r.place(p.x, p.y) && i < 60; i++) p = { x: Math.round(R + 30 + this.rng.next() * (TW - 2 * R - 60)), y: Math.round((r.breakShot ? HEAD_Y + 40 : R + 30) + this.rng.next() * (r.breakShot ? TH - HEAD_Y - 100 : TH - 2 * R - 60)) };
        this.push({ t: 'place', side: 1, x: p.x, y: p.y });
      }
      const s = botShot(r, 1, skill, this.rng);
      const frames = this.record ? [] : null;
      const res = r.shot(s.dx, s.dy, s.power, s.sx, s.sy, frames);
      this.push({ t: 'shot', side: 1, aim: s, res, frames });
      this.checkRack();
    }
  }

  /** Your cue-ball-in-hand placement. */
  place(x, y) {
    const r = this.rack;
    if (!this.myTurn || !(r.inHand || r.moveable)) return false;
    x = Math.round(x); y = Math.round(y);
    if (!r.place(x, y)) return false;
    this.log.push(['h', x, y]);
    this.push({ t: 'place', side: 0, x, y });
    return true;
  }

  /** Your shot. dx,dy: aim vector (ints, any scale); power 0..1000; spin −100..100. */
  shoot(dx, dy, power, sx = 0, sy = 0) {
    const r = this.rack;
    if (!this.myTurn || r.inHand) return null;
    for (const v of [dx, dy, power, sx, sy]) if (!Number.isInteger(v)) return null;
    if (power < 1 || power > 1000 || Math.abs(sx) > 100 || Math.abs(sy) > 100 || (dx === 0 && dy === 0) || Math.abs(dx) > 10000 || Math.abs(dy) > 10000) return null;
    const frames = this.record ? [] : null;
    const res = r.shot(dx, dy, power, sx, sy, frames);
    this.log.push(['s', dx, dy, power, sx, sy]);
    this.push({ t: 'shot', side: 0, aim: { dx, dy, power, sx, sy }, res, frames });
    this.checkRack();
    this.runBots();
    return res;
  }

  checkRack() {
    const r = this.rack;
    if (r.winner < 0 || this.over) return;
    const won = r.winner === 0;
    let gained = 0;
    if (won) {
      const left = r.groups[1] ? Math.min(5, r.remaining(1)) : 0;
      gained = 100 + 20 * this.level + 12 * left + Math.max(0, 30 - r.shots[0]) * 3 - 12 * r.fouls[0];
      gained = Math.max(40, gained);
      this.points += gained;
      this.level++;
    } else {
      // a little credit for the balls you did sink
      gained = 5 * r.potted[0].filter((id) => id !== 8 && (!r.groups[0] || groupOf(id) === r.groups[0])).length;
      this.points += gained;
      this.lives--;
    }
    this.results.push({ won, gained, shots: r.shots[0], reason: r.reason, bot: this.bot.name });
    this.push({ t: 'rackEnd', won, gained, reason: r.reason, level: this.level, lives: this.lives });
    if (!won && this.lives <= 0) { this.over = true; this.overReason = `Beat ${this.level} bot${this.level === 1 ? '' : 's'} · ${r.reason}`; }
    else if (!won) this.pendingNext = true;
    else if (this.level >= MAX_RACKS) { this.over = true; this.overReason = 'You cleared the whole ladder! 🏆'; this.points += 500; }
    else this.pendingNext = true;
  }

  /** After a won rack the view calls this to rack up the next opponent. */
  nextRack() {
    if (!this.pendingNext || this.over) return false;
    this.pendingNext = false;
    this.log.push(['n']);
    this.newRack();
    return true;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Beat ${this.level} bot${this.level === 1 ? '' : 's'}`;
  }
  resign() { this.quit(); }
}

function replay(seed, log) {
  const sim = new ReefPool(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    if (a[0] === 'q') { sim.quit(); continue; }
    if (a[0] === 'h') { if (!sim.place(a[1], a[2])) return { ok: false, reason: 'illegal placement', sim }; continue; }
    if (a[0] === 's') { if (!sim.shoot(a[1], a[2], a[3], a[4], a[5])) return { ok: false, reason: 'illegal shot', sim }; continue; }
    if (a[0] === 'n') { if (!sim.nextRack()) return { ok: false, reason: 'illegal next', sim }; continue; }
    return { ok: false, reason: 'unknown action', sim };
  }
  return { ok: true, sim };
}

// ------------------------------------------------------------------ online: you vs a friend
/**
 * Two people on one table, each on their own phone. A match is a race to N racks.
 * Each player only writes their own actions (['h', x, y] = place the cue ball,
 * ['s', dx, dy, power, sx, sy] = a shot); both phones replay the two lists in
 * turn order through the same deterministic physics, so the tables never drift.
 * Locally side 0 is always "you" and side 1 your friend; the host breaks rack 1
 * and the break alternates.
 */
export class PoolVersus {
  constructor({ seed, me = 'host', raceTo = 3, names = {} }) {
    this.versus = true;
    this.seed = seed >>> 0;
    this.me = me === 'guest' ? 'guest' : 'host';
    this.raceTo = [1, 2, 3, 5].includes(raceTo) ? raceTo : 3;
    this.bot = { name: names.them || 'Friend', icon: '👤', skill: 0 };
    this.level = 0;          // full aiming guides for both
    this.lives = LIVES;
    this.points = 0;
    this.wins = [0, 0];
    this.racks = 0;
    this.mine = [];          // my actions, in order (what gets sent)
    this.pushedLen = 0;      // how many of them the server already has
    this.theirsApplied = 0;
    this.events = [];
    this.evN = 0;
    this.record = false;
    this.over = false;
    this.result = null;      // { winner: 0 | 1, reason }
    this.newRack();
  }
  get score() { return this.wins[0]; }
  get myTurn() { return !this.over && this.rack && this.rack.winner < 0 && this.rack.turn === 0; }
  get theirTurn() { return !this.over && this.rack && this.rack.winner < 0 && this.rack.turn === 1; }
  setFriendName(n) { if (n) this.bot.name = n; }
  push(e) { e.n = this.evN++; this.events.push(e); if (this.events.length > 200) this.events.splice(0, 100); }

  newRack() {
    const k = this.racks++;
    const hostBreaks = k % 2 === 0;
    const breaker = hostBreaks === (this.me === 'host') ? 0 : 1;
    this.rack = new Rack(new Rng((this.seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0), this.bot, breaker);
    this.rack.tieTo = this.me === 'guest' ? 0 : 1; // a shot-clock tie goes to the guest, whoever is looking
    this.push({ t: 'rack', n: k + 1, bot: this.bot, breaker, lives: 0, retry: false, balls: this.rack.table.balls.map((b) => [b.x, b.y, b.on]) });
  }

  /** One action for `side` (0 = me, 1 = friend). Returns a truthy result if it was legal. */
  act(side, a) {
    const r = this.rack;
    if (this.over || !r || r.winner >= 0 || r.turn !== side || !Array.isArray(a)) return null;
    if (a[0] === 'h') {
      const [, x, y] = a;
      if (!Number.isInteger(x) || !Number.isInteger(y) || !(r.inHand || r.moveable)) return null;
      if (!r.place(x, y)) return null;
      this.push({ t: 'place', side, x, y });
      return true;
    }
    if (a[0] === 's') {
      const [, dx, dy, power, sx, sy] = a;
      for (const v of [dx, dy, power, sx, sy]) if (!Number.isInteger(v)) return null;
      if (r.inHand || power < 1 || power > 1000 || Math.abs(sx) > 100 || Math.abs(sy) > 100 || (dx === 0 && dy === 0) || Math.abs(dx) > 10000 || Math.abs(dy) > 10000) return null;
      const frames = this.record ? [] : null;
      const res = r.shot(dx, dy, power, sx, sy, frames);
      if (!res) return null;
      this.push({ t: 'shot', side, aim: { dx, dy, power, sx, sy }, res, frames });
      this.checkRack();
      return res;
    }
    return null;
  }

  /** Your cue-ball placement (the view calls this). */
  place(x, y) {
    x = Math.round(x); y = Math.round(y);
    if (!this.myTurn || !this.act(0, ['h', x, y])) return false;
    // moving the ball again before the shot replaces the last placement, if it hasn't been sent yet
    const last = this.mine[this.mine.length - 1];
    if (last && last[0] === 'h' && this.mine.length > this.pushedLen) this.mine[this.mine.length - 1] = ['h', x, y];
    else this.mine.push(['h', x, y]);
    return true;
  }

  /** Your shot (the view calls this). */
  shoot(dx, dy, power, sx = 0, sy = 0) {
    if (!this.myTurn) return null;
    const res = this.act(0, ['s', dx, dy, power, sx, sy]);
    if (res) this.mine.push(['s', dx, dy, power, sx, sy]);
    return res;
  }

  /** Play every friend's action we haven't played yet. Returns how many were played. */
  applyTheirs(list) {
    let n = 0;
    while (this.theirsApplied < list.length && this.theirTurn) {
      if (!this.act(1, list[this.theirsApplied])) break; // something out of sync: wait for a fresh copy
      this.theirsApplied++;
      n++;
    }
    return n;
  }

  checkRack() {
    const r = this.rack;
    if (r.winner < 0 || this.over) return;
    const w = r.winner;
    this.wins[w]++;
    const reason = r.describe(this.bot.name);
    this.push({ t: 'rackEnd', won: w === 0, gained: 0, reason, level: 0, lives: 0, wins: this.wins.slice(), versus: true });
    if (this.wins[w] >= this.raceTo) { this.over = true; this.result = { winner: w, reason }; }
    else this.newRack();
  }

  /** side 0 = I resign, 1 = my friend did. */
  resign(side = 0) {
    if (this.over) return;
    this.over = true;
    this.result = { winner: 1 - side, reason: side === 0 ? 'You resigned' : `${this.bot.name} resigned` };
  }
  nextRack() { return false; }
}

/** Rebuild an online pool match from both players' action lists. */
export function poolRebuild(match, me, names = {}) {
  const sim = new PoolVersus({ seed: match.seed, me, raceTo: match.opts?.raceTo, names });
  const mine = (me === 'host' ? match.hostMoves : match.guestMoves) || [];
  const theirs = (me === 'host' ? match.guestMoves : match.hostMoves) || [];
  let i = 0;
  for (let guard = 0; guard < 4000 && !sim.over; guard++) {
    if (sim.rack.turn === 0) {
      if (i >= mine.length || !sim.act(0, mine[i])) break;
      i++;
    } else if (!sim.applyTheirs(theirs)) break;
  }
  sim.mine = mine.slice();
  sim.pushedLen = mine.length;
  if (match.resigned && !sim.over) sim.resign(match.resigned === me ? 0 : 1);
  return sim;
}

export default {
  id: 'eightball',
  title: 'Reef Pool',
  icon: '🎱',
  tagline: '8-ball with spin · climb a bot ladder',
  color: ['#0b6b4a', '#07261c'],
  maxLog: 700,
  shellsPer: 25,
  milestone: 600,
  create: (seed) => new ReefPool(seed),
  replay,
};
export { ReefPool };
