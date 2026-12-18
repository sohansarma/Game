// Carrom: flick the striker to pocket your coins before the bot pockets its
// own. Ranked play is a ladder of boards against sharper and sharper sea
// bots; there's also pass & play for two on one phone.
//
// The physics is deterministic on purpose: only + − × ÷ and sqrt (which
// IEEE-754 rounds the same everywhere), a fixed time step, and a fixed
// order of updates. The server replays every shot from the log.
import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const SIZE = 1000;
export const COIN_R = 20, STRIKER_R = 27, POCKET_R = 36, POCKET_AT = 46;
export const BASE = [858, 142];          // striker line y for side 0 (bottom) and side 1 (top)
export const XMIN = 190, XMAX = 810;
export const MAXV = 34;                  // striker speed at full power (units per tick)
const SUB = 4, FRICTION = 0.982, STOP = 0.06, WALL_E = 0.78, BALL_E = 0.92, MAX_TICKS = 900;
export const POCKETS = [[POCKET_AT, POCKET_AT], [SIZE - POCKET_AT, POCKET_AT], [POCKET_AT, SIZE - POCKET_AT], [SIZE - POCKET_AT, SIZE - POCKET_AT]];
const S3 = Math.sqrt(3);
export const COLOR = ['w', 'b'];         // side 0 plays white, side 1 black

/** The centre "flower": queen in the middle, 6 coins round it, 12 outside. */
export function rack() {
  const d = COIN_R * 2 + 0.5, c = SIZE / 2;
  const inner = [[d, 0], [d / 2, d * S3 / 2], [-d / 2, d * S3 / 2], [-d, 0], [-d / 2, -d * S3 / 2], [d / 2, -d * S3 / 2]];
  const outer = [];
  for (const [x, y] of inner) outer.push([x * 2, y * 2]);
  const r2 = d * S3;
  const mids = [[r2 * S3 / 2, r2 / 2], [0, r2], [-r2 * S3 / 2, r2 / 2], [-r2 * S3 / 2, -r2 / 2], [0, -r2], [r2 * S3 / 2, -r2 / 2]];
  const coins = [{ kind: 'q', x: c, y: c }];
  inner.forEach(([x, y], i) => coins.push({ kind: i % 2 ? 'b' : 'w', x: c + x, y: c + y }));
  for (let i = 0; i < 6; i++) {
    coins.push({ kind: i % 2 ? 'w' : 'b', x: c + outer[i][0], y: c + outer[i][1] });
    coins.push({ kind: i % 2 ? 'b' : 'w', x: c + mids[i][0], y: c + mids[i][1] });
  }
  return coins.map((k, id) => ({ id, ...k, vx: 0, vy: 0, r: COIN_R, m: 1, on: true }));
}

/** One board between two sides. */
export class Board {
  constructor() {
    this.coins = rack();
    this.striker = { id: 99, kind: 's', x: SIZE / 2, y: BASE[0], vx: 0, vy: 0, r: STRIKER_R, m: 1.6, on: true };
    this.turn = 0;
    this.pocketed = { w: 0, b: 0 };
    this.queen = { by: -1, pending: -1 };   // who covered it / who must cover it now
    this.shots = [0, 0];
    this.over = false;
    this.winner = -1;
  }
  coin(id) { return this.coins[id]; }
  left(kind) { return this.coins.filter((c) => c.on && c.kind === kind).length; }

  /** Can the striker sit at x on this side's line? */
  canPlace(side, x) {
    if (!Number.isFinite(x) || x < XMIN || x > XMAX) return false;
    const y = BASE[side];
    return this.coins.every((c) => !c.on || (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y) >= (COIN_R + STRIKER_R) * (COIN_R + STRIKER_R));
  }
  /** Nearest legal spot to x (or null). */
  nearestPlace(side, x) {
    for (let d = 0; d <= XMAX - XMIN; d += 2) for (const s of [x - d, x + d]) if (this.canPlace(side, Math.round(s))) return Math.round(s);
    return null;
  }

  /**
   * Shoot: x on your line, aim (dx, dy), power 1–100. Runs the physics to
   * rest and applies the rules. With record = true it also returns a frame
   * every tick (for the view).
   */
  shoot(x, dx, dy, power, record = false) {
    const side = this.turn;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (this.over || !this.canPlace(side, x) || !(len > 0) || !(power >= 1 && power <= 100)) return { ok: false };
    if ((side === 0 ? -dy : dy) <= 0) return { ok: false }; // the striker goes forward, never back over your own line
    const brk = this.shots[0] + this.shots[1] === 0;
    const st = this.striker;
    st.on = true; st.x = x; st.y = BASE[side];
    const v = (MAXV * power) / 100;
    st.vx = (dx / len) * v; st.vy = (dy / len) * v;
    st.m = brk ? 2.4 : 1.6; // a heavier break scatters the flower
    this.shots[side]++;
    const sim = this.run(record);
    st.m = 1.6;
    return { ok: true, side, ...this.rules(side, sim), frames: sim.frames, hits: sim.hits };
  }

  run(record) {
    const bodies = [this.striker, ...this.coins.filter((c) => c.on)];
    const frames = record ? [] : null;
    const hits = [];
    const sunk = [];
    let t = 0;
    for (; t < MAX_TICKS; t++) {
      for (let s = 0; s < SUB; s++) {
        for (const b of bodies) {
          if (!b.on) continue;
          b.x += b.vx / SUB; b.y += b.vy / SUB;
          if (b.x < b.r) { b.x = b.r; b.vx = -b.vx * WALL_E; if (b.vx > 1) hits.push([t, 'wall', b.vx]); }
          else if (b.x > SIZE - b.r) { b.x = SIZE - b.r; b.vx = -b.vx * WALL_E; if (-b.vx > 1) hits.push([t, 'wall', -b.vx]); }
          if (b.y < b.r) { b.y = b.r; b.vy = -b.vy * WALL_E; if (b.vy > 1) hits.push([t, 'wall', b.vy]); }
          else if (b.y > SIZE - b.r) { b.y = SIZE - b.r; b.vy = -b.vy * WALL_E; if (-b.vy > 1) hits.push([t, 'wall', -b.vy]); }
          for (const [px, py] of POCKETS) {
            const ex = b.x - px, ey = b.y - py;
            if (ex * ex + ey * ey < POCKET_R * POCKET_R) { b.on = false; b.vx = 0; b.vy = 0; sunk.push({ id: b.id, kind: b.kind, t, px, py }); break; }
          }
        }
        for (let i = 0; i < bodies.length; i++) {
          const a = bodies[i];
          if (!a.on) continue;
          for (let j = i + 1; j < bodies.length; j++) {
            const b = bodies[j];
            if (!b.on) continue;
            const ex = b.x - a.x, ey = b.y - a.y, rr = a.r + b.r;
            const d2 = ex * ex + ey * ey;
            if (d2 >= rr * rr || d2 === 0) continue;
            const d = Math.sqrt(d2), nx = ex / d, ny = ey / d;
            const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            // push apart
            const over = rr - d, ia = 1 / a.m, ib = 1 / b.m, k = over / (ia + ib);
            a.x -= nx * k * ia; a.y -= ny * k * ia; b.x += nx * k * ib; b.y += ny * k * ib;
            if (vn < 0) {
              const imp = (-(1 + BALL_E) * vn) / (ia + ib);
              a.vx -= imp * nx * ia; a.vy -= imp * ny * ia;
              b.vx += imp * nx * ib; b.vy += imp * ny * ib;
              if (-vn > 0.8) hits.push([t, 'coin', -vn]);
            }
          }
        }
      }
      let moving = false;
      for (const b of bodies) {
        if (!b.on) continue;
        b.vx *= FRICTION; b.vy *= FRICTION;
        const sp = b.vx * b.vx + b.vy * b.vy;
        if (sp < 0.25) { b.vx *= 0.9; b.vy *= 0.9; } // a short roll-out instead of a long crawl
        if (sp < STOP * STOP) { b.vx = 0; b.vy = 0; } else moving = true;
      }
      if (record) frames.push(bodies.map((b) => (b.on ? [b.id, Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10] : [b.id, -1, -1])));
      if (!moving) break;
    }
    for (const b of bodies) { b.vx = 0; b.vy = 0; }
    return { frames, hits, sunk, ticks: t };
  }

  /** Free spot near the centre for a returned coin. */
  freeSpot() {
    const c = SIZE / 2;
    const step = COIN_R * 2 + 1;
    for (let ring = 0; ring < 12; ring++) {
      for (let k = -ring; k <= ring; k++) for (const [x, y] of [[c + k * step, c - ring * step], [c + k * step, c + ring * step], [c - ring * step, c + k * step], [c + ring * step, c + k * step]]) {
        if (this.coins.every((o) => !o.on || (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) >= step * step)) return [x, y];
      }
    }
    return [c, c];
  }
  returnCoin(coin) {
    const [x, y] = this.freeSpot();
    coin.on = true; coin.x = x; coin.y = y;
  }

  rules(side, sim) {
    const mine = COLOR[side], theirs = COLOR[1 - side];
    const sunk = sim.sunk.filter((s) => s.kind !== 's');
    const foul = sim.sunk.some((s) => s.kind === 's');
    const own = sunk.filter((s) => s.kind === mine).length;
    const opp = sunk.filter((s) => s.kind === theirs).length;
    const queenNow = sunk.some((s) => s.kind === 'q');
    const notes = [];
    const returned = [];
    let again = false;
    if (foul) {
      notes.push('foul');
      // everything you sank this shot comes back, plus one coin you'd banked
      for (const s of sunk) if (s.kind === mine || s.kind === 'q') { this.returnCoin(this.coin(s.id)); returned.push(s.id); }
      this.pocketed[theirs] += opp;
      if (!this.left(theirs)) for (const k of sunk) if (k.kind === theirs && !this.left(theirs)) { this.pocketed[theirs]--; this.returnCoin(this.coin(k.id)); returned.push(k.id); }
      if (this.pocketed[mine] > 0) {
        const c = this.coins.find((k) => !k.on && k.kind === mine && !returned.includes(k.id));
        if (c) { this.pocketed[mine]--; this.returnCoin(c); returned.push(c.id); }
      }
      if (this.queen.pending === side && !queenNow) { const q = this.coins[0]; this.returnCoin(q); returned.push(0); }
      this.queen.pending = -1;
    } else {
      this.pocketed[mine] += own;
      this.pocketed[theirs] += opp;
      if (queenNow) {
        if (own) { this.queen.by = side; notes.push('queen-covered'); } else { this.queen.pending = side; notes.push('queen-pending'); again = true; }
      } else if (this.queen.pending === side) {
        if (own) { this.queen.by = side; notes.push('queen-covered'); }
        else { this.returnCoin(this.coins[0]); returned.push(0); notes.push('queen-back'); }
        this.queen.pending = -1;
      }
      if (own) again = true;
      // your last coin can't go down while the queen is still out: it comes back and the turn passes
      if (!this.left(mine) && this.coins[0].on) {
        const c = sunk.filter((k) => k.kind === mine).map((k) => this.coin(k.id))[0];
        if (c) { this.pocketed[mine]--; this.returnCoin(c); returned.push(c.id); notes.push('queen-first'); again = false; }
      }
      // sinking the other side's last coin is a foul: it comes back, plus one of yours
      if (!this.left(theirs) && opp) {
        const c = sunk.filter((k) => k.kind === theirs).map((k) => this.coin(k.id))[0];
        this.pocketed[theirs]--; this.returnCoin(c); returned.push(c.id);
        const mineBack = this.coins.find((k) => !k.on && k.kind === mine && !returned.includes(k.id));
        if (mineBack && this.pocketed[mine] > 0) { this.pocketed[mine]--; this.returnCoin(mineBack); returned.push(mineBack.id); }
        notes.push('their-last'); again = false;
      }
    }
    // a finished side wins the board
    if (!this.left(mine)) { this.over = true; this.winner = side; }
    else if (!this.left(theirs)) { this.over = true; this.winner = 1 - side; }
    else if (this.shots[0] + this.shots[1] >= 200) { this.over = true; this.winner = this.pocketed.w >= this.pocketed.b ? 0 : 1; }
    if (!this.over && !again) this.turn = 1 - side;
    this.striker.x = SIZE / 2; this.striker.y = BASE[this.turn]; this.striker.on = true;
    return { sunk: sim.sunk, own, opp, foul, queenNow, notes, returned, again: !this.over && again, over: this.over, winner: this.winner };
  }
}

// ---------------------------------------------------------------- the bot
/** Clear path for a disc of radius r from a to b (ignoring `skip` ids)? */
function clear(board, ax, ay, bx, by, r, skip) {
  const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1;
  for (const c of board.coins) {
    if (!c.on || skip.includes(c.id)) continue;
    let t = ((c.x - ax) * vx + (c.y - ay) * vy) / L2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + vx * t - c.x, py = ay + vy * t - c.y;
    const rr = r + c.r - 2;
    if (px * px + py * py < rr * rr) return false;
  }
  return true;
}

/** Ghost-ball aiming: pick the clearest, straightest cut, then miss a little. */
export function botShot(board, skill, rng) {
  const side = board.turn, y = BASE[side];
  const mine = COLOR[side];
  const queenOut = board.coins[0].on, last = board.left(mine) === 1;
  // the queen once you've a coin banked; with one coin left and the queen out, only the queen
  let targets = board.coins.filter((c) => c.on && ((c.kind === mine && !(last && queenOut)) || (c.kind === 'q' && board.pocketed[mine] > 0)));
  if (!targets.length) targets = board.coins.filter((c) => c.on && (c.kind === mine || c.kind === 'q'));
  const fwd = side === 0 ? -1 : 1;
  let best = null;
  for (let x = XMIN; x <= XMAX; x += 31) {
    if (!board.canPlace(side, x)) continue;
    for (const c of targets) {
      for (const [px, py] of POCKETS) {
        let ux = px - c.x, uy = py - c.y;
        const d2 = Math.sqrt(ux * ux + uy * uy); ux /= d2; uy /= d2;
        const gx = c.x - ux * (COIN_R + STRIKER_R), gy = c.y - uy * (COIN_R + STRIKER_R);
        let sx = gx - x, sy = gy - y;
        const d1 = Math.sqrt(sx * sx + sy * sy); sx /= d1; sy /= d1;
        const cut = sx * ux + sy * uy;           // 1 = dead straight
        if (cut < 0.35 || sy * fwd < 0.05) continue;
        if (!clear(board, x, y, gx, gy, STRIKER_R, [c.id]) || !clear(board, c.x, c.y, px, py, COIN_R, [c.id])) continue;
        const score = cut * 2 - (d1 + d2) / 1400 + (c.kind === 'q' ? 0.15 : 0);
        if (!best || score > best.score) best = { score, x, dx: sx, dy: sy, d1, d2, cut };
      }
    }
  }
  if (!best) {
    // nothing clean: blast at the nearest coin of ours
    const x = board.nearestPlace(side, XMIN + rng.int(XMAX - XMIN)) ?? SIZE / 2;
    const c = targets[0] || board.coins.find((k) => k.on);
    const dx = c.x - x;
    let dy = c.y - y;
    if (dy * fwd < 40) dy = 40 * fwd; // never backwards
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    return { x, dx: Math.round((dx / l) * 10000), dy: Math.round((dy / l) * 10000), power: 55 + rng.int(30) };
  }
  const err = 0.012 + (1 - skill) * 0.3;
  const n = (rng.next() + rng.next() - 1) * err;
  const dx = best.dx - best.dy * n, dy = best.dy + best.dx * n;
  const need = ((best.d2 + 60) * (1 - FRICTION)) / (1.2 * best.cut) + best.d1 * (1 - FRICTION) * 1.15;
  const power = Math.max(12, Math.min(100, Math.round(((need * 1.25) / MAXV) * 100 * (0.9 + rng.next() * 0.25))));
  return { x: best.x, dx: Math.round(dx * 10000), dy: Math.round(dy * 10000), power };
}

// ---------------------------------------------------------------- ranked ladder
export const LADDER = 8;
const BOT_NAMES = ['Sleepy Seal', 'Sandy Crab', 'Captain Cod', 'Puffer Pete', 'Marlin Max', 'Barracuda Bo', 'Hammerhead Hal', 'Admiral Orca'];
const SKILL = [0.45, 0.58, 0.68, 0.76, 0.83, 0.89, 0.94, 0.97];

class CarromLadder {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0xca22);
    this.log = [['k', seedCheck(this.seed)]];
    this.points = 0;
    this.boardNo = 0;
    this.wins = 0;
    this.over = false;
    this.overReason = '';
    this.mySide = 0;
    this.record = false;
    this.events = [];
    this.newBoard();
  }
  get score() { return this.points; }
  get skill() { return SKILL[Math.min(SKILL.length - 1, this.boardNo - 1)]; }
  get botName() { return BOT_NAMES[Math.min(BOT_NAMES.length - 1, this.boardNo - 1)]; }
  get opponent() { return `Board ${this.boardNo} · ${this.botName}`; }
  newBoard() {
    this.boardNo++;
    this.board = new Board();
    // you break on odd boards, the bot on even ones
    this.board.turn = this.boardNo % 2 ? 0 : 1;
    this.board.striker.y = BASE[this.board.turn];
    this.runBot();
  }
  runBot() {
    let guard = 0;
    while (!this.board.over && this.board.turn === 1 && guard++ < 60) {
      const s = botShot(this.board, this.skill, this.rng);
      const res = this.board.shoot(s.x, s.dx, s.dy, s.power, this.record);
      this.events.push({ ...res, shot: s });
    }
  }
  myTurn() { return !this.over && !this.board.over && this.board.turn === 0; }

  shoot(x, dx, dy, power) {
    if (!this.myTurn() || ![x, dx, dy, power].every(Number.isInteger) || Math.abs(dx) > 10000 || Math.abs(dy) > 10000) return { ok: false };
    const res = this.board.shoot(x, dx, dy, power, this.record);
    if (!res.ok) return { ok: false };
    this.log.push(['s', x, dx, dy, power]);
    this.events = [{ ...res, shot: { x, dx, dy, power } }];
    this.runBot();
    const out = { ok: true, events: this.events.slice() };
    if (this.board.over) {
      out.end = this.endBoard();
      out.next = this.events.slice(out.events.length);
    }
    return out;
  }

  endBoard() {
    const b = this.board;
    const won = b.winner === 0;
    let gained = 0;
    if (won) {
      // a steady payout per board; the skill is in clearing it fast, with the queen and their coins left
      gained = 150 + 50 * this.boardNo + b.left('b') * 25 + (b.queen.by === 0 ? 75 : 0) + Math.max(0, 40 - b.shots[0]) * 5;
      if (this.boardNo >= LADDER) gained += 500;
      this.wins++;
    } else gained = b.pocketed.w * 10;
    this.points += gained;
    const end = { winner: won ? 0 : 1, gained, reason: won ? `Board ${this.boardNo} cleared` : `${this.botName} cleared the board`, board: this.boardNo };
    if (won && this.boardNo >= LADDER) { this.over = true; this.overReason = '🏆 Ladder cleared – all 8 boards!'; }
    else if (won) this.newBoard();
    else { this.over = true; this.overReason = `${this.botName} won board ${this.boardNo}`; }
    return end;
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = `Left on board ${this.boardNo}`;
  }
  resign() { this.quit(); }
}

/** Every shot plays out on screen for over a second, so a run can't come in faster. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 6 * 3600e3) return 'bad timing';
    if (i > 1 && log[i][0] === 's' && t - prev < 800) return 'too fast';
    prev = t;
  }
  return null;
}

function replay(seed, log) {
  const sim = new CarromLadder(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    if (a[0] === 'q') { sim.quit(); continue; }
    if (a[0] !== 's') return { ok: false, reason: 'unknown action', sim };
    if (!sim.shoot(a[1], a[2], a[3], a[4]).ok) return { ok: false, reason: 'illegal move', sim };
  }
  return { ok: true, sim };
}

/** Two players on one phone; player 2 shoots from the top. */
export class CarromParty {
  constructor() {
    this.party = true;
    this.record = true;
    this.round = 0;
    this.tally = [0, 0];
    this.over = false;
    this.score = 0;
    this.log = [];
    this.events = [];
    this.newBoard();
  }
  get boardNo() { return this.round; }
  newBoard() {
    this.round++;
    this.board = new Board();
    this.board.turn = (this.round + 1) % 2;
    this.board.striker.y = BASE[this.board.turn];
  }
  myTurn() { return !this.board.over; }
  shoot(x, dx, dy, power) {
    const res = this.board.shoot(x, dx, dy, power, true);
    if (!res.ok) return { ok: false };
    const out = { ok: true, events: [{ ...res, shot: { x, dx, dy, power } }] };
    if (this.board.over) {
      this.tally[this.board.winner]++;
      out.end = { winner: this.board.winner, reason: `${['White', 'Black'][this.board.winner]} clears the board!` };
    }
    return out;
  }
  quit() { this.over = true; }
}

export default {
  id: 'carrom',
  title: 'Carrom',
  icon: '🎯',
  tagline: 'Flick, cut & pocket · queen and all',
  color: ['#ffcc80', '#6d4c41'],
  maxLog: 900,
  checkTiming,
  shellsPer: 40,
  milestone: 1500,
  create: (seed) => new CarromLadder(seed),
  replay,
};
export { CarromLadder };
