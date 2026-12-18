// Pickleball – singles on a seaside court against a ladder of eight sea pros.
// Pure, deterministic, fixed-timestep simulation (no DOM).
//
// Real rules (USA Pickleball, singles):
//  – Court 20 × 44 ft, net 36" at the posts and 34" in the middle, a 7 ft
//    non-volley zone (the "kitchen") on each side of the net.
//  – Serve underhand from behind the baseline, diagonally, into the far
//    service court. A serve that lands in the kitchen or on the kitchen line,
//    in the wrong court, long, wide or into the net is a fault. One serve.
//  – Server's score even → serve from the right court; odd → from the left.
//  – TWO-BOUNCE RULE: the return of serve and the third shot must bounce
//    before they are hit. Only then may anyone volley.
//  – KITCHEN: no volleying while standing in the kitchen, and no stepping
//    into it from the momentum of a volley.
//  – Lines are in, except the kitchen line on a serve. A ball that bounces
//    twice, lands out or hits the net loses the rally for the player at fault.
//  – Scoring: the ladder plays RALLY scoring (the pro format – every rally
//    scores and the winner serves next) to 11, win by 2. Friendly games can
//    also use classic SIDE-OUT scoring, where only the serving side scores.
//  – 10-second serve clock once the score is called.
//
// You play the way mobile table tennis plays: the paddle goes where your finger
// (or mouse) is, and your player runs after it – as fast as a real one can,
// so a ball far away needs you to move early. The ball is struck when it
// reaches the paddle: a paddle held still blocks it back softly, and a flick
// through the ball (a quick upward swipe) is a real stroke whose speed sets
// the pace (gentle = dink or drop, fast = drive or smash) and whose angle aims.
// A still paddle never breaks a rule: a ball that must bounce first (the
// return and the third shot), or a volley while you stand in the kitchen,
// simply goes past it – only a flick at such a ball is a fault.
//
// The log is the paddle and the flicks:
//   ['p', t0, "…"]   where the paddle is asked to be, every MV ticks from t0, on a
//                    64 × 64 grid of 0.5 ft cells: the first cell as two base-64
//                    characters, then one character per sample for a step of up
//                    to ±3 cells each way, or '.' and two characters after a
//                    bigger jump; a flick inside the stream is '!' + its tick
//                    offset from the last sample + aim (0..62) + power (0..63)
//   ['w', tick, aim −100..100, power 0..100]   a flick outside a paddle stream
// The opponent is driven by the seeded RNG only, so the server can replay a
// run exactly.
//
// Determinism: the simulation only uses + − × ÷, sqrt, min/max/abs/floor –
// no trig – so every JS engine computes bit-identical results.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const TPS = 60;
const DT = 1 / TPS;
export const HALF_W = 10, HALF_L = 22, KITCHEN = 7;
export const NET_POST = 11, NET_C = 34 / 12, NET_S = 36 / 12;
export const G = 32, DRAG = 0.0034, BALL_R = 0.12;
const COR = 0.62, SKID = 0.84;
export const MATCHES = 8;
export const MAX_TICKS = TPS * 60 * 80;
export const REACH = 2.6;     // how far your arm carries the paddle from your body (ft)
const BOT_REACH = 3.3;
export const PLANE = 0.8;     // the paddle meets the ball this far in front of the body
export const HIT_R = 1.7;     // the ball is played if it passes this close to the paddle's centre (ft)
const ZMIN = 0.12, ZMAX = 8.2; // ball heights a paddle can reach
export const FLICK = 18;      // a flick this many ticks before the ball arrives still makes the stroke
export const PERFECT = 7;     // …and within this many it is perfectly timed
export const SOFT = 0.38;     // flick power below this is a soft shot (dink / drop)
export const SERVE_CLOCK = TPS * 10;
export const INTRO = 150, CALL = 60, DEAD = 80, MATCH_END = 210;
const P_SPEED = 17;           // ft/s, how fast you run after your paddle
export const MV = 6;          // the paddle position is sampled every MV ticks
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Paddle grid: 64 × 64 cells of 0.5 ft over your half (x −15.75…15.75, y −32…−0.5). */
export const padX = (i) => (i - 31.5) * 0.5;
export const padY = (j) => -0.5 - j * 0.5;
export const padXi = (x) => clamp(Math.round(x / 0.5 + 31.5), 0, 63);
export const padYi = (y) => clamp(Math.round((-0.5 - y) / 0.5), 0, 63);
/** Flicks are logged on a 63-step aim and 64-step power scale; these snap a value to it. */
const aimQ = (a) => clamp(Math.round((a * 31) / 100), -31, 31), aimV = (q) => Math.round((q * 100) / 31);
const powQ = (p) => clamp(Math.round((p * 63) / 100), 0, 63), powV = (q) => Math.round((q * 100) / 63);

export const netH = (x) => { const u = Math.min(1, Math.abs(x) / NET_POST); return NET_C + (NET_S - NET_C) * u * u; };

// The ladder. speed ft/s, react ticks, err × shot error, judge = line-call error (ft),
// aggr/dink/drop/lob shot tendencies, approach = how often they rush the kitchen,
// slip = chance of a rules slip (volleying a return, stepping in the kitchen).
export const BOTS = [
  { name: 'Shelly the Turtle', short: 'Shelly', skin: '#9ccc65', icon: '🐢', shirt: '#43a047', paddle: '#c6ff00', speed: 11, react: 22, err: 1.95, judge: 1.7, aggr: 0.12, dink: 0.35, drop: 0.2, lob: 0.12, approach: 0.3, slip: 0.04 },
  { name: 'Pinch the Crab', short: 'Pinch', skin: '#ff8a65', icon: '🦀', shirt: '#e53935', paddle: '#ef5350', speed: 12, react: 19, err: 1.72, judge: 1.25, aggr: 0.22, dink: 0.45, drop: 0.3, lob: 0.1, approach: 0.45, slip: 0.025 },
  { name: 'Flip the Dolphin', short: 'Flip', skin: '#90caf9', icon: '🐬', shirt: '#039be5', paddle: '#ff7043', speed: 12.9, react: 17, err: 1.52, judge: 0.95, aggr: 0.32, dink: 0.55, drop: 0.42, lob: 0.12, approach: 0.62, slip: 0.012 },
  { name: 'Inka the Octopus', short: 'Inka', skin: '#f48fb1', icon: '🐙', shirt: '#8e24aa', paddle: '#69f0ae', speed: 13.7, react: 15, err: 1.37, judge: 0.7, aggr: 0.38, dink: 0.64, drop: 0.52, lob: 0.15, approach: 0.72, slip: 0.006 },
  { name: 'Sealia the Seal', short: 'Sealia', skin: '#bcaaa4', icon: '🦭', shirt: '#6d4c41', paddle: '#4fc3f7', speed: 14.5, react: 14, err: 1.25, judge: 0.55, aggr: 0.45, dink: 0.7, drop: 0.6, lob: 0.12, approach: 0.8, slip: 0 },
  { name: 'Hammerhead Hank', short: 'Hank', skin: '#b0bec5', icon: '🦈', shirt: '#455a64', paddle: '#90a4ae', speed: 15.2, react: 13, err: 1.14, judge: 0.45, aggr: 0.55, dink: 0.72, drop: 0.68, lob: 0.12, approach: 0.86, slip: 0 },
  { name: 'Orca Ace', short: 'Orca', skin: '#eceff1', icon: '🐋', shirt: '#263238', paddle: '#b388ff', speed: 16, react: 12, err: 1.05, judge: 0.35, aggr: 0.6, dink: 0.78, drop: 0.76, lob: 0.15, approach: 0.9, slip: 0 },
  { name: 'The Kraken', short: 'Kraken', skin: '#ce93d8', icon: '🦑', shirt: '#c2185b', paddle: '#18ffff', speed: 16.8, react: 11, err: 0.96, judge: 0.25, aggr: 0.66, dink: 0.82, drop: 0.82, lob: 0.16, approach: 0.93, slip: 0 },
];

// depth = target distance past the net (ft), lat = how wide an aimed shot goes,
// sp = top horizontal speed (ft/s), margin = how far over the net it is meant to pass
const SHOTS = {
  dink:  { depth: 4.4, lat: 5.5, Tmin: 0.8, Tmax: 2.3, sp: 27, margin: 0.5, err: 0.85 },
  drop:  { depth: 4.9, lat: 4.5, Tmin: 1.0, Tmax: 2.5, sp: 33, margin: 0.55, err: 1.05 },
  drive: { depth: 17.2, lat: 7.0, Tmin: 0.3, Tmax: 1.6, sp: 62, margin: 0.55, err: 1.45 },
  lob:   { depth: 19.2, lat: 6.0, Tmin: 1.6, Tmax: 1.95, sp: 40, margin: 3.0, err: 1.55 },
  smash: { depth: 14.5, lat: 7.5, Tmin: 0.25, Tmax: 1.2, sp: 82, margin: 0.25, err: 1.2 },
  block: { depth: 10, lat: 3, Tmin: 0.9, Tmax: 2.1, sp: 26, margin: 2.2, err: 2.5 },
  ret:   { depth: 17, lat: 5.5, Tmin: 0.5, Tmax: 2.0, sp: 44, margin: 1.0, err: 1.15 },
  sHard: { depth: 18.3, lat: 3.6, Tmin: 0.4, Tmax: 1.7, sp: 52, margin: 0.6, err: 1.3, serve: true },
  sSoft: { depth: 15, lat: 3.2, Tmin: 0.6, Tmax: 2.0, sp: 35, margin: 1.2, err: 0.75, serve: true },
  sLob:  { depth: 19, lat: 3.2, Tmin: 1.45, Tmax: 1.75, sp: 40, margin: 3.0, err: 1.05, serve: true },
};
export const SHOT_NAMES = { dink: 'Dink', drop: 'Drop shot', drive: 'Drive', lob: 'Lob', smash: 'Smash', block: 'Block', ret: 'Return', sHard: 'Power serve', sSoft: 'Soft serve', sLob: 'Lob serve' };

// ------------------------------------------------------------------ ball physics (shared with the view)
export function stepBall(b) {
  const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const k = 1 - DRAG * sp * DT;
  b.vx *= k; b.vy *= k; b.vz = b.vz * k - G * DT;
  b.x += b.vx * DT; b.y += b.vy * DT; b.z += b.vz * DT;
}
function bounceBall(b) {
  b.z = -b.z * COR;
  b.vz = -b.vz * COR;
  b.vx *= SKID; b.vy *= SKID;
}

/** Inside the court (lines are in). */
export const inCourt = (x, y) => Math.abs(x) <= HALF_W + BALL_R && Math.abs(y) <= HALF_L + BALL_R;

/** The service court a serve must land in: sx = sign of its x, sy = sign of its y. */
export function serveBox(server, score) {
  const even = score[server] % 2 === 0;
  const fromX = (server === 0 ? 1 : -1) * (even ? 1 : -1); // right court for the server when even
  return { fromX, sx: -fromX, sy: server === 0 ? 1 : -1 };
}
function inServeBox(x, y, box) {
  return x * box.sx >= -BALL_R && Math.abs(x) <= HALF_W + BALL_R && y * box.sy > KITCHEN + BALL_R && Math.abs(y) <= HALF_L + BALL_R;
}

/**
 * Where a ball in flight goes: the path (one point per tick) up to its
 * second bounce, the first landing spot, and whether it hits the net.
 */
export function predictPath(b0, max = 300) {
  const b = { x: b0.x, y: b0.y, z: b0.z, vx: b0.vx, vy: b0.vy, vz: b0.vz };
  const pts = [];
  let bn = 0, land = null, net = false;
  for (let i = 0; i < max; i++) {
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b);
    if ((py < 0) !== (b.y < 0) && bn === 0) {
      const u = py / (py - b.y), xc = px + (b.x - px) * u, zc = pz + (b.z - pz) * u;
      if (Math.abs(xc) <= NET_POST && zc < netH(xc) + BALL_R) { net = true; break; }
    }
    if (b.z < 0) {
      const u = pz / (pz - b.z);
      if (bn === 0) land = { x: px + (b.x - px) * u, y: py + (b.y - py) * u, t: i + u };
      bounceBall(b);
      bn++;
      if (bn >= 2) { pts.push({ x: b.x, y: b.y, z: b.z, bn }); break; }
    }
    pts.push({ x: b.x, y: b.y, z: b.z, bn });
  }
  return { pts, land, net };
}

/**
 * The ball's next meeting with a player's paddle, if it is coming to them:
 * ticks until it reaches the contact plane where they are heading, how far to
 * their right (ft) and how high it is then, and whether it'll be a volley.
 */
export function contactAhead(sim, side = 0, max = 160) {
  const pl = sim.p[side], b = sim.ball, f = side === 0 ? 1 : -1;
  if (sim.phase !== 'rally' || !b.live || sim.lastHitter === side) return null;
  const pd = side === 0 ? paddleAt(pl) : null;
  const y = pd ? pd.y - PLANE : pl.y, x = pd ? pd.x : pl.x;
  const pr = predictPath(b, max);
  for (let i = 0; i < pr.pts.length; i++) {
    const q = pr.pts[i], bn = q.bn + sim.bounces;
    if (bn >= 2) return null;
    if (q.y * f > 0) continue;
    if ((q.y - (y + f * PLANE)) * f > 0) continue;
    return { i: i + 1, dx: (q.x - x) * f, z: q.z, vol: bn === 0 };
  }
  return null;
}

/**
 * The best place to meet the ball coming at you (what a coach would point at):
 * the first comfortable height it reaches that you can run to in time, after the
 * bounce when the two-bounce rule needs one, never as a volley from the kitchen.
 * { x, y, z, i (ticks away), vol, late (you can't quite make it) } or null.
 */
export function meetPoint(sim, max = 240) {
  const me = sim.p[0], b = sim.ball;
  if (sim.phase !== 'rally' || !b.live || sim.lastHitter === 0) return null;
  const pr = predictPath(b, max);
  if (pr.net || !pr.land) return null;
  if (sim.bounces === 0 && !inCourt(pr.land.x, pr.land.y)) return null; // going out: let it go
  const allowVolley = sim.shotNo + 1 >= 4, spd = P_SPEED * DT;
  let best = null;
  for (let i = 1; i < pr.pts.length; i++) {
    const q = pr.pts[i], bn = q.bn + sim.bounces;
    if (bn >= 2) break;
    if (q.y > -0.6 || q.z < 0.4 || q.z > 6.4) continue;
    const vol = bn === 0, by = q.y - PLANE;
    if (vol && (!allowVolley || by >= -KITCHEN - 0.25)) continue;
    const dx = Math.max(0, Math.abs(q.x - me.x) - REACH * 0.7), dy = by - me.y;
    const need = Math.sqrt(dx * dx + dy * dy) / spd + 4;
    let sc = need <= i ? 0 : -1000 - (need - i) * 6;
    sc -= Math.abs(q.z - 2.4) * 3;
    if (vol) sc += me.y > -12 ? 14 : -4;
    sc -= i * 0.03;
    // prefer the spot nearest your paddle, so the advice holds steady as the ball comes in
    const pd = paddleAt(me), px = q.x - pd.x, py = q.y - pd.y;
    sc -= Math.sqrt(px * px + py * py) * 0.6;
    if (!best || sc > best.sc) best = { sc, x: q.x, y: q.y, z: q.z, i, vol };
  }
  return best && { x: best.x, y: best.y, z: best.z, i: best.i, vol: best.vol, late: best.sc <= -1000 };
}

/** Where your paddle actually is: your arm carries it toward where you asked, as far as it reaches. */
export function paddleAt(pl) {
  const dx = clamp(pl.ax - pl.x, -REACH, REACH), dy = clamp(pl.ay - (pl.y + PLANE), -0.4, 1.2);
  return { x: pl.x + dx, y: pl.y + PLANE + dy };
}

// Flies a shot with drag until it lands (no bounce, no net) – used by the shot solver.
function flyLand(x, y, z, vx, vy, vz) {
  const b = { x, y, z, vx, vy, vz };
  let zc = 99, xc = 0;
  for (let t = 1; t < 500; t++) {
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b);
    if (zc === 99 && (py < 0) !== (b.y < 0)) { const u = py / (py - b.y); zc = pz + (b.z - pz) * u; xc = px + (b.x - px) * u; }
    if (b.z <= 0) {
      const u = pz / (pz - b.z);
      return { x: px + (b.x - px) * u, y: py + (b.y - py) * u, t: t - 1 + u, zc, xc };
    }
  }
  return { x: b.x, y: b.y, t: 500, zc, xc };
}

// Net clearance of the drag-free arc that lands on (tx, ty) after T seconds.
function clearNoDrag(x0, y0, z0, tx, ty, T) {
  const u = (0 - y0) / (ty - y0);
  if (!(u > 0 && u < 1)) return 99;
  const tc = u * T, vz = (-z0 + 0.5 * G * T * T) / T;
  return z0 + vz * tc - 0.5 * G * tc * tc - netH(x0 + (tx - x0) * u);
}

/** Initial velocity that lands a ball from (x0,y0,z0) on (tx,ty) after about T seconds, drag included. */
function solve(x0, y0, z0, tx, ty, T) {
  let vx = (tx - x0) / T, vy = (ty - y0) / T, vz = (-z0 + 0.5 * G * T * T) / T;
  for (let i = 0; i < 4; i++) {
    const r = flyLand(x0, y0, z0, vx, vy, vz);
    const tl = Math.max(0.15, r.t * DT);
    vx += (tx - r.x) / tl;
    vy += (ty - r.y) / tl;
    vz += (T - tl) * G * 0.5;
  }
  return { vx, vy, vz, r: flyLand(x0, y0, z0, vx, vy, vz) };
}

/** The flattest arc (within the shot's limits) that clears the net by `margin`. */
function aim(x0, y0, z0, tx, ty, sh, spMul = 1) {
  const dist = Math.sqrt((tx - x0) * (tx - x0) + (ty - y0) * (ty - y0));
  const tmin = Math.max(sh.Tmin, dist / (sh.sp * spMul));
  let T = sh.Tmax;
  for (let t = tmin; t <= sh.Tmax + 1e-9; t += 0.03) if (clearNoDrag(x0, y0, z0, tx, ty, t) >= sh.margin) { T = t; break; }
  let s = solve(x0, y0, z0, tx, ty, T);
  for (let k = 0; k < 3 && s.r.zc - netH(s.r.xc) < sh.margin * 0.6 && T < sh.Tmax; k++) {
    T = Math.min(sh.Tmax, T + 0.06);
    s = solve(x0, y0, z0, tx, ty, T);
  }
  return s;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function mkPlayer(x, y) {
  return { x, y, vx: 0, vy: 0, tx: x, ty: y, ax: x, ay: y + PLANE, prevRel: 99, flick: null, swing: null, volleyAt: -999, wind: 0, windShot: null, run: 0 };
}

class Pickleball {
  /** opts.single = { bot: 0-7, target: 11|15|21, sideOut: bool } plays one friendly game instead of the ladder. */
  constructor(seed, opts = {}) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x9b1c4e);
    this.single = opts.single || null;
    this.log = [['k', seedCheck(this.seed)]];
    this.tick = 0;
    this.level = this.single ? clamp(this.single.bot | 0, 0, 7) : 0;
    this.matchNo = 0;
    this.points = 0;
    this.over = false;
    this.overReason = '';
    this.events = [];
    this.evN = 0;
    this.stats = { won: 0, lost: 0, aces: 0, winners: 0, perfects: 0, longest: 0, faults: 0, matches: 0 };
    this.results = [];
    this.ball = { x: 0, y: 0, z: -5, vx: 0, vy: 0, vz: 0, live: false, shown: false };
    this.p = [mkPlayer(3, -23), mkPlayer(-3, 23)];
    this.startMatch();
  }

  get score() { return this.points; }
  get bot() { return BOTS[clamp(this.level, 0, BOTS.length - 1)]; }
  get target() { return this.single ? this.single.target || 11 : 11; }
  /** Classic side-out scoring (only the server scores) or rally scoring (every rally scores). */
  get sideOutScoring() { return !!this.single?.sideOut; }

  push(e) { e.n = this.evN++; this.events.push(e); if (this.events.length > 300) this.events.splice(0, 150); }

  // ------------------------------------------------------------ flow
  startMatch() {
    this.matchNo++;
    this.sc = [0, 0];
    this.server = this.rng.next() < 0.5 ? 0 : 1; // the coin toss
    this.phase = 'intro';
    this.pt = INTRO;
    this.rally = 0;
    this.push({ t: 'intro', bot: this.bot, level: this.level, server: this.server, match: this.matchNo });
    this.placeForServe(true);
  }

  /** Walk (or snap) both players to their serve / receive spots. */
  placeForServe(snap) {
    const box = serveBox(this.server, this.sc);
    const sv = this.p[this.server], rc = this.p[1 - this.server];
    const sy = this.server === 0 ? -1 : 1;
    sv.tx = box.fromX * 2.6; sv.ty = sy * 23;
    rc.tx = box.sx * 5; rc.ty = -sy * 22.6;
    for (const pl of this.p) {
      pl.flick = null; pl.swing = null; pl.wind = 0; pl.volleyAt = -999; pl.prevRel = 99;
      if (snap) { pl.x = pl.tx; pl.y = pl.ty; pl.vx = pl.vy = 0; }
    }
    // your paddle waits in your ready position until you move it
    const me = this.p[0];
    me.ax = me.tx + (this.server === 0 ? 0.9 * Math.sign(-me.tx || 1) : 0); me.ay = me.ty + PLANE;
    this.box = box;
    this.ball.live = false;
    this.ball.shown = false;
  }

  callScore() {
    this.phase = 'call';
    this.pt = CALL;
    this.placeForServe(false);
    const s = this.server, gp = this.sc[s] + 1 >= this.target && this.sc[s] + 1 - this.sc[1 - s] >= 2;
    this.push({ t: 'call', server: s, sc: this.sc.slice(), gamePoint: gp, matchPoint: gp && (s === 1 || this.single || this.level >= MATCHES - 1) });
  }

  beginServe() {
    this.phase = 'serve';
    this.clock = SERVE_CLOCK;
    const sv = this.p[this.server], rc = this.p[1 - this.server];
    sv.x = sv.tx; sv.y = sv.ty; rc.x = rc.tx; rc.y = rc.ty;
    sv.vx = sv.vy = rc.vx = rc.vy = 0;
    this.botServeIn = this.server === 1 ? 36 + this.rng.int(40) : 0;
    this.ball.shown = true;
    this.holdBall();
  }

  holdBall() {
    const sv = this.p[this.server], f = this.server === 0 ? 1 : -1;
    // you hold the ball out in front of your paddle (it follows the paddle, like a toss); the pro tosses beside them
    const x = this.server === 0 ? paddleAt(sv).x : sv.x + 0.9 * f;
    Object.assign(this.ball, { x, y: sv.y + 1.2 * f, z: 2.2, vx: 0, vy: 0, vz: 0, live: false });
  }

  // ------------------------------------------------------------ input
  /** Ask for the paddle at grid cell (xi, yi) from `tick` on (see padX / padY). */
  paddleTo(tick, xi, yi) {
    const ok = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    if (!ok(tick, this.tick, MAX_TICKS) || !ok(xi, 0, 63) || !ok(yi, 0, 63)) return false;
    this.advance(tick);
    if (this.over) return true;
    const me = this.p[0];
    me.ax = padX(xi); me.ay = padY(yi);
    // packed: a chunk starts with the cell (2 chars); each next sample is a 1-char step of up to
    // ±3 cells each way, or '.' and the full cell after a bigger jump
    const ck = this.padChunk, last = this.log[this.log.length - 1];
    if (ck && ck.entry === last && last[2].length < 900 && tick === last[1] + MV * ck.n) {
      const dx = xi - ck.xi, dy = yi - ck.yi;
      last[2] += Math.abs(dx) <= 3 && Math.abs(dy) <= 3 ? B64[(dx + 3) * 7 + dy + 3] : '.' + B64[xi] + B64[yi];
      ck.n++; ck.xi = xi; ck.yi = yi;
    } else {
      const entry = ['p', tick, B64[xi] + B64[yi]];
      this.log.push(entry);
      this.padChunk = { entry, n: 1, xi, yi };
    }
    return true;
  }

  /** A flick of the paddle at `tick`: aim −100 (left) … 100 (right), power 0 (feather) … 100 (all-out). */
  swing(tick, aim, power) {
    const ok = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    if (!ok(tick, this.tick, MAX_TICKS) || !ok(aim, -100, 100) || !ok(power, 0, 100)) return false;
    this.advance(tick);
    if (this.over) return true;
    const me = this.p[0];
    // a serve wind-up or a stroke just played can't be interrupted
    if (me.wind || (me.swing && this.tick - me.swing.t0 < 8)) return true;
    const serving = this.phase === 'serve' && this.server === 0;
    if (!serving && this.phase !== 'rally') return true; // between points: nothing to hit
    const qa = aimQ(aim), qp = powQ(power);
    aim = aimV(qa); power = powV(qp);
    // inside the paddle stream when it is running: '!' + tick offset + aim + power
    const ck = this.padChunk, last = this.log[this.log.length - 1], at = ck ? last[1] + MV * (ck.n - 1) : 0;
    if (ck && ck.entry === last && tick >= at && tick < at + MV && last[2].length < 900) last[2] += '!' + B64[tick - at] + B64[qa + 31] + B64[qp];
    else this.log.push(['w', tick, aim, power]);
    const sw = { t: this.tick, aim: aim / 100, power: power / 100 };
    if (serving) { me.wind = 6; me.windShot = sw; } else me.flick = sw;
    return true;
  }

  advance(to) {
    to = Math.min(to, MAX_TICKS);
    while (this.tick < to && !this.over) this.step();
    if (this.tick >= MAX_TICKS && !this.over) this.endRun('Time is up!');
  }

  quit() {
    if (this.over) return;
    this.endRun(this.single ? 'Game abandoned' : `Beat ${this.level} pro${this.level === 1 ? '' : 's'} · retired`);
  }
  resign() { this.quit(); }

  endRun(reason) {
    if (this.over) return;
    this.over = true;
    this.log.push(['q', this.tick]); // marks where the run ended, so a replay runs right up to it
    this.overReason = reason;
    this.push({ t: 'over', reason });
  }

  // ------------------------------------------------------------ one tick
  step() {
    this.tick++;
    switch (this.phase) {
      case 'intro':
        this.walk();
        if (--this.pt <= 0) this.callScore();
        return;
      case 'call':
        this.walk();
        if (--this.pt <= 0) this.beginServe();
        return;
      case 'serve': this.serveTick(); return;
      case 'rally': this.rallyTick(); return;
      case 'dead':
        this.deadBall();
        this.walk(0.4);
        if (--this.pt <= 0) this.afterPoint();
        return;
      case 'matchEnd':
        this.deadBall();
        if (this.pt < MATCH_END - 50) { this.p[0].tx = 0.9; this.p[0].ty = -1.6; this.p[1].tx = -0.9; this.p[1].ty = 1.6; this.walk(0.6); }
        if (--this.pt <= 0) this.afterMatch();
        return;
      default: return;
    }
  }

  /** Players stroll toward their targets (between points). */
  walk(k = 1) {
    for (const pl of this.p) this.moveToward(pl, pl.tx, pl.ty, 13 * k);
    const me = this.p[0]; // your paddle comes along in the ready position
    me.ax = me.x + 1; me.ay = me.y + PLANE;
  }

  moveToward(pl, tx, ty, speed) {
    const dx = tx - pl.x, dy = ty - pl.y, d = Math.sqrt(dx * dx + dy * dy);
    const sp = speed * DT;
    let wx = 0, wy = 0;
    if (d > 0.05) { const s = Math.min(sp, d * 0.35 + sp * 0.2) / d; wx = dx * s; wy = dy * s; }
    pl.vx += (wx - pl.vx) * 0.3; pl.vy += (wy - pl.vy) * 0.3;
    pl.x += pl.vx; pl.y += pl.vy;
    pl.run += Math.sqrt(pl.vx * pl.vx + pl.vy * pl.vy);
  }

  // ------------------------------------------------------------ your footwork: you run after your paddle
  /** Your body chases the paddle: it only needs to get within arm's reach of where you asked for it. */
  meMove(lateralOnly = false) {
    const me = this.p[0];
    // where the body has to be for the paddle to get there: within reach to the side, PLANE behind it
    const dx = me.ax - me.x, need = Math.abs(dx) > REACH * 0.55 ? dx - Math.sign(dx) * REACH * 0.55 : 0;
    const tx = me.x + need, ty = lateralOnly ? me.y : me.ay - PLANE;
    const busy = me.wind || (me.swing && this.tick - me.swing.t0 < 5);
    this.moveToward(me, tx, ty, busy ? P_SPEED * 0.4 : P_SPEED);
    me.x = clamp(me.x, -15, 15); me.y = clamp(me.y, -31, -0.7);
    // a volley's momentum: your feet stop at the kitchen line (the rule says they must)
    if (this.tick - me.volleyAt < 30 && me.y > -KITCHEN - 0.06) { me.y = -KITCHEN - 0.06; me.vy = Math.min(0, me.vy); }
  }

  serveTick() {
    const me = this.p[0], bot = this.p[1];
    if (this.server === 0) {
      // you serve from behind the baseline, in your half: your paddle slides you along it
      this.meMove(true);
      const fx = this.box.fromX;
      me.x = fx > 0 ? clamp(me.x, 0.4, HALF_W - 0.4) : clamp(me.x, -HALF_W + 0.4, -0.4);
      if (me.wind > 0) {
        if (--me.wind === 0) { const w = me.windShot; this.serve(0, w.power < SOFT ? 'sSoft' : 'sHard', w); }
        else this.holdBall();
        return;
      }
      this.holdBall();
      if (--this.clock <= 0) { this.stats.faults++; this.endPoint(1, 'clock'); }
    } else {
      this.meMove(); // you may move freely to receive
      if (--this.botServeIn === 12) { bot.wind = 12; }
      if (bot.wind > 0) {
        if (--bot.wind === 0) {
          const sk = this.bot, r = this.rng.next();
          this.serve(1, r < sk.aggr * 0.6 ? 'sHard' : r < sk.aggr * 0.6 + 0.07 ? 'sLob' : 'sSoft');
        } else this.holdBall();
      } else this.holdBall();
    }
  }

  serve(side, type, w = null) {
    const pl = this.p[side], f = side === 0 ? 1 : -1, sh = SHOTS[type], box = this.box;
    const cx = box.sx * 5;
    let tx, ty, spMul = 1, e = sh.err;
    if (side === 0) {
      // your flick: its angle aims across the box (too far and it's wide or in the wrong court), its pace sets the depth
      const u = type === 'sSoft' ? w.power / SOFT : (w.power - SOFT) / (1 - SOFT);
      tx = cx + w.aim * 6;
      ty = box.sy * (type === 'sSoft' ? 13 + 4.5 * u : 16 + 4.8 * u);
      if (type === 'sHard') { spMul = 0.85 + 0.3 * u; if (u > 0.8) e *= 1 + (u - 0.8) * 3; }
    } else {
      const r = this.rng.next(), aimX = r < 0.33 ? -1 : r < 0.66 ? 1 : 0;
      // in world x: aiming "out" means toward the sideline of the target box, "in" toward the centre line
      tx = cx - aimX * sh.lat;
      ty = box.sy * sh.depth;
      e *= this.bot.err * 0.8;
    }
    const b = this.ball;
    this.launch(side, type, b.x, b.y, 1.5, tx, ty, e, spMul);
    this.phase = 'rally';
    this.shotNo = 1;
    this.rally = 1;
    this.bounces = 0;
    this.touched = [false, false];
    this.touched[side] = true;
    pl.swing = { type, t0: this.tick, fore: true, serve: true };
    this.push({ t: 'serve', side, type });
    if (side === 0) this.botPlan(); else this.p[0].prevRel = 99;
  }

  /** Puts the ball in flight toward (tx, ty) with error `e`. */
  launch(side, type, x0, y0, z0, tx, ty, e, spMul) {
    const sh = SHOTS[type], r = this.rng;
    const tri = () => r.next() + r.next() - 1; // peaked: most shots near the target, a few way off
    // a shot that sails too high also floats deep – the classic attackable pop-up
    const em = tri() * e * 0.28, ex = tri() * e, ey = tri() * e * 1.5 + Math.max(0, em) * 2.4;
    const s = aim(x0, y0, z0, tx + ex, ty + (ty > 0 ? ey : -ey), { ...sh, margin: sh.margin + em }, spMul);
    Object.assign(this.ball, { x: x0, y: y0, z: z0, vx: s.vx, vy: s.vy, vz: s.vz, live: true, shown: true });
    this.lastHitter = side;
  }

  rallyTick() {
    const me = this.p[0], b = this.ball;
    this.meMove();
    this.botMove();
    // ball flight
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b);
    if ((py < 0) !== (b.y < 0) && this.bounces === 0) {
      const u = py / (py - b.y), xc = px + (b.x - px) * u, zc = pz + (b.z - pz) * u;
      if (Math.abs(xc) <= NET_POST && zc < netH(xc) + BALL_R) {
        // into the net: it drops back on the hitter's side
        b.y = py > 0 ? 0.25 : -0.25; b.x = xc; b.z = zc;
        b.vy = -b.vy * 0.12; b.vx *= 0.3; b.vz = Math.min(0, b.vz) * 0.3;
        this.push({ t: 'net', x: xc, z: zc });
        this.stats.faults += this.lastHitter === 0;
        this.endPoint(1 - this.lastHitter, 'net', this.lastHitter);
        return;
      }
    }
    if (b.z < 0) {
      const u = pz / (pz - b.z), lx = px + (b.x - px) * u, ly = py + (b.y - py) * u;
      bounceBall(b);
      this.onBounce(lx, ly);
      if (this.phase !== 'rally') return;
    }
    // contacts
    this.tryMyContact();
    if (this.phase !== 'rally') return;
    this.tryContact(1);
    if (this.phase !== 'rally') return;
    // a flick that met nothing just passes (no penalty – flick again)
    if (me.flick && this.tick - me.flick.t > FLICK) me.flick = null;
    // a ball far off the court that nobody can play
    if (Math.abs(b.y) > 60 || Math.abs(b.x) > 45) this.endPoint(1 - this.lastHitter, 'out', this.lastHitter);
  }

  onBounce(x, y) {
    const hitter = this.lastHitter, recv = 1 - hitter;
    const recvSide = recv === 0 ? -1 : 1;
    this.bounces++;
    if (this.bounces === 1) {
      const onRecv = y * recvSide > 0;
      let good = onRecv && inCourt(x, y), why = 'out';
      if (this.shotNo === 1) {
        good = onRecv && inServeBox(x, y, this.box);
        if (onRecv && inCourt(x, y) && !good) why = y * this.box.sy <= KITCHEN + BALL_R ? 'kitchenServe' : 'wrongBox';
      }
      if (!onRecv) why = 'short';
      this.push({ t: 'bounce', x, y, good, side: recv });
      if (!good) { this.stats.faults += hitter === 0; this.endPoint(recv, why, hitter); return; }
      if (recv === 1) this.botPlan(false); // re-read after the bounce ("it's in!" – scramble)
    } else {
      this.push({ t: 'bounce', x, y, good: true, side: recv, second: true });
      this.endPoint(hitter, 'double', recv);
    }
  }

  /** The ball reaches your paddle: a flick through it is a stroke, a still paddle blocks it. */
  tryMyContact() {
    const pl = this.p[0], b = this.ball;
    if (this.lastHitter === 0 || !b.live) { pl.prevRel = 99; return; }
    const pad = paddleAt(pl);
    const rel = b.y - pad.y, prev = pl.prevRel;
    pl.prevRel = rel;
    if (b.y > 0 || !(prev > 0 && rel <= 0)) return;
    const dx = Math.abs(b.x - pad.x);
    if (dx > HIT_R || b.z < ZMIN || b.z > ZMAX) return;
    const volley = this.bounces === 0, n = this.shotNo + 1, inKitchen = Math.abs(pl.y) <= KITCHEN;
    const q = pl.flick && this.tick - pl.flick.t <= FLICK ? pl.flick : null;
    const illegal = volley && (n <= 3 || inKitchen);
    // a still paddle never commits a fault: the ball goes by (let it bounce, or step back out of the kitchen)
    if (illegal && !q) { this.push({ t: 'pass', why: n <= 3 ? 'twoBounce' : 'kitchen' }); return; }
    let type, quality, perfect = false, timing = '', shot = null;
    if (q) {
      shot = this.swingShot(q, pl, b);
      type = shot.type;
      if (this.tick - q.t <= PERFECT) { quality = 0.75; perfect = true; timing = 'perfect'; } else quality = 1.1;
    } else {
      // a still paddle: a soft block – a dink at the net, a push back deep from further back
      type = Math.abs(pl.y) < 12 ? 'dink' : 'block';
      quality = type === 'dink' ? 1.7 : 1.6;
      timing = 'block';
    }
    pl.flick = null;
    if (illegal) { this.swingAnim(0, type, b); this.stats.faults++; this.endPoint(1, n <= 3 ? 'twoBounce' : 'kitchen', 0); return; }
    if (volley) pl.volleyAt = this.tick;
    this.strike(0, type, quality, perfect, timing, dx, shot);
  }

  /** The pro's paddle meets the ball as it crosses in front of them. */
  tryContact(side) {
    const pl = this.p[side], b = this.ball, f = -1;
    if (this.lastHitter === side || !b.live) { pl.prevRel = 99; return; }
    const rel = (b.y - (pl.y + f * PLANE)) * f;
    const prev = pl.prevRel;
    pl.prevRel = rel;
    if (b.y * f > 0) return; // still on the far side (no reaching over the net)
    if (!(prev > 0 && rel <= 0)) return;
    const dx = Math.abs(b.x - pl.x);
    if (dx > BOT_REACH || b.z < ZMIN || b.z > ZMAX) return;
    const volley = this.bounces === 0;
    const n = this.shotNo + 1;
    const inKitchen = Math.abs(pl.y) <= KITCHEN;
    const plan = this.bp;
    if (!plan || plan.leave) return;
    const legal = !volley || (n >= 4 && !inKitchen);
    if (!legal && !plan.slip) return;
    const type = this.botShotType(n);
    // a rules fault the moment the ball is struck
    if (volley && n <= 3) { this.swingAnim(side, type, b); this.endPoint(1 - side, 'twoBounce', side); return; }
    if (volley && inKitchen) { this.swingAnim(side, type, b); this.endPoint(1 - side, 'kitchen', side); return; }
    if (volley) pl.volleyAt = this.tick;
    this.strike(side, type, 1, false, '', dx, null);
  }

  /** Turns your flick into a shot: power picks soft or hard and how deep, its angle aims. */
  swingShot(q, pl, b) {
    const p = q.power;
    let type, depth, spMul = 1, eMul = 1;
    if (p < SOFT) {
      const u = p / SOFT;
      if (Math.abs(pl.y) > 12) { type = 'drop'; depth = 3.4 + 4.2 * u; } else { type = 'dink'; depth = 2.3 + 4.4 * u; }
      spMul = 0.85 + 0.3 * u;
    } else {
      const u = (p - SOFT) / (1 - SOFT);
      type = b.z >= 4.3 && u > 0.3 ? 'smash' : 'drive';
      depth = (type === 'smash' ? 10.5 : 11.5) + 9.8 * u;
      spMul = 0.78 + 0.42 * u;
      if (u > 0.8) eMul = 1 + (u - 0.8) * 3; // all-out: fast, but it can sail
    }
    return { type, depth, spMul, eMul, aimX: q.aim * 9.2 };
  }

  swingAnim(side, type, b) {
    const pl = this.p[side], f = side === 0 ? 1 : -1;
    pl.swing = { type, t0: this.tick, fore: (b.x - pl.x) * f >= 0 };
  }

  strike(side, type, quality, perfect, timing, dx, shot = null) {
    const pl = this.p[side], opp = this.p[1 - side], b = this.ball, f = side === 0 ? 1 : -1;
    const sh = SHOTS[type];
    const inSp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    let e = sh.err * quality;
    e *= 1 + Math.max(0, inSp - 24) / 20;               // fast balls are harder to control
    if ((type === 'drive' || type === 'ret' || type === 'smash') && b.z < 1.2) e *= 1.6; // driving a low ball
    if ((type === 'drive' || type === 'smash') && Math.abs(pl.y) < 12 && b.z < 2.3) e *= 1 + (2.3 - b.z) * 0.7; // speeding up a ball below the net
    if (type === 'drive' && b.z > 2.8) e *= 0.8;        // a high ball is there to be hit
    const run = Math.sqrt(pl.vx * pl.vx + pl.vy * pl.vy) * TPS;
    let aimX;
    if (side === 0) {
      if (dx > 1) e *= 1 + (dx - 1) * 0.6;              // off the paddle's edge
      e *= 1.15 * (1 + run / 30);                       // hitting on the run
      aimX = shot ? shot.aimX : clamp(-pl.x * 0.2, -2, 2);
      if (shot) e *= shot.eMul;
    } else {
      if (dx > BOT_REACH * 0.8) e *= 1.4;               // at full stretch
      e *= 1 + run / 16;                                // make them move and they miss
      e *= this.bot.err;
      e *= 1 + Math.max(0, this.rally - 6) * 0.15;      // a long rally wears the pros down: it ends in an error or a winner
      const r = this.rng.next();
      const away = opp.x > 0 ? -1 : 1;
      const atNet = Math.abs(opp.y) < 11 && (type === 'drive' || type === 'smash');
      // at a net player: mix body shots in with the passing shots
      aimX = atNet && r < 0.45 ? clamp(opp.x + (this.rng.next() * 2 - 1) * 1.8, -8, 8)
        : r < 0.75 ? away * sh.lat * (type === 'drive' || type === 'smash' ? 0.65 + this.rng.next() * 0.45 : 0.5 + this.rng.next() * 0.45) : (this.rng.next() * 2 - 1) * sh.lat;
      if (type === 'dink' || type === 'drop') aimX *= 0.8;
    }
    const depth = side === 0 ? (shot ? shot.depth : sh.depth) : sh.depth + (this.rng.next() - 0.5) * 2;
    const spMul = (shot ? shot.spMul : 1) * (perfect ? 1.08 : 1);
    this.launch(side, type, b.x, b.y, b.z, aimX, f * depth, e, spMul);
    this.shotNo++;
    this.rally++;
    this.bounces = 0;
    this.touched[side] = true;
    pl.swing = { type, t0: this.tick, fore: (b.x - pl.x) * f >= 0 };
    if (perfect) { this.stats.perfects++; this.points += 1; }
    this.push({ t: 'hit', side, type, x: b.x, y: b.y, z: b.z, perfect, timing, n: this.shotNo, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy) });
    if (side === 0) this.botPlan();
    else { this.botRecover(type); opp.prevRel = 99; }
  }

  // ------------------------------------------------------------ the opponent
  botShotType(n) {
    const b = this.ball, bot = this.p[1], me = this.p[0], sk = this.bot, r = () => this.rng.next();
    if (n === 2) return 'ret';
    const meNear = Math.abs(me.y) < 11, botNear = bot.y < 11;
    if (b.z >= 4.0 && bot.y < 16 && r() < 0.5 + sk.aggr * 0.5) return 'smash';
    if (b.z >= 2.6 && bot.y < 11 && n > 3 && r() < sk.aggr + 0.3) return 'drive'; // speed up a high dink
    let t;
    if (n === 3) t = r() < sk.drop ? 'drop' : 'drive';
    else if (botNear && meNear) {
      const x = r();
      t = x < sk.lob * 0.5 ? 'lob' : b.z > 2.7 && x < sk.lob * 0.5 + sk.aggr * 0.5 ? 'drive' : r() < sk.dink + 0.12 ? 'dink' : 'drive';
    } else if (meNear) {
      const x = r();
      t = x < sk.lob ? 'lob' : x < sk.lob + sk.drop ? 'drop' : 'drive';
    } else t = r() < sk.drop * 0.55 ? 'drop' : 'drive';
    if (t === 'drive' && b.z < 0.9 && r() < sk.dink) t = 'drop';
    if (t === 'dink' && bot.y > 12) t = 'drop';
    return t;
  }

  /** Reads your shot and picks where to meet it. */
  botPlan(fresh = true) {
    const bot = this.p[1], sk = this.bot, b = this.ball;
    const pr = predictPath(b, 280);
    this.bpReact = fresh ? sk.react : this.bp?.leave ? Math.max(2, sk.react >> 1) : 0;
    if (this.bounces === 0) {
      if (pr.net || !pr.land) { this.bp = { leave: true }; bot.tx = clamp(bot.x, -6, 6); bot.ty = bot.y; return; }
      const jx = pr.land.x + (this.rng.next() * 2 - 1) * sk.judge * 0.6, jy = pr.land.y + (this.rng.next() * 2 - 1) * sk.judge;
      const inn = this.shotNo === 1 ? inServeBox(jx, jy, this.box) : jy > 0 && inCourt(jx, jy);
      if (!inn) { this.bp = { leave: true }; bot.tx = clamp(bot.x, -6, 6); bot.ty = Math.max(bot.y, 8); return; }
    }
    const allowVolley = this.shotNo >= 3;
    const slip = sk.slip > 0 && (this.shotNo < 3 || bot.y < 10) && this.rng.next() < sk.slip;
    const spd = sk.speed * DT;
    let best = null;
    for (let i = 1; i < pr.pts.length; i++) {
      const q = pr.pts[i], bn = q.bn + this.bounces;
      if (bn >= 2) break;
      if (q.y < 0.6 || q.z < 0.35 || q.z > 6.6) continue;
      const vol = bn === 0;
      const cy = q.y + PLANE;
      if (vol && !allowVolley && !slip) continue;
      if (vol && cy <= KITCHEN + 0.3 && !slip) continue;
      const cx = q.x + clamp(bot.x - q.x, -1.5, 1.5);
      const dist = Math.sqrt((cx - bot.x) * (cx - bot.x) + (cy - bot.y) * (cy - bot.y));
      const need = dist / spd + this.bpReact;
      let sc = need <= i ? 0 : -1000 - (need - i) * 6;
      sc -= Math.abs(q.z - 2.4) * 3;
      if (vol) sc += 6 + sk.aggr * 14 + (q.z > 3.8 ? 10 : 0);
      sc -= i * 0.03;
      if (!best || sc > best.sc) best = { sc, cx, cy, i, vol };
    }
    if (!best) { this.bp = { leave: false, chase: true, slip }; return; }
    this.bp = { leave: false, cx: best.cx, cy: clamp(best.cy, 0.8, 32), vol: best.vol, slip };
    bot.tx = this.bp.cx; bot.ty = this.bp.cy;
  }

  botRecover(type) {
    const bot = this.p[1], sk = this.bot, n = this.shotNo, r = this.rng.next();
    let ty;
    if (n === 1) ty = 21.5;
    else if (n === 2) ty = r < sk.approach ? 7.9 + this.rng.next() * 1.2 : 15;
    else if (bot.y < 12) ty = 8 + this.rng.next() * 0.8;
    else if (type === 'drop' || type === 'dink') ty = r < sk.approach ? 8.2 : 14;
    else ty = r < sk.approach * 0.5 ? 9 : 15;
    this.bp = null;
    bot.tx = clamp(this.ball.vx * 0.012 + this.ball.x * 0.3, -6, 6);
    bot.ty = ty;
  }

  botMove() {
    const bot = this.p[1], sk = this.bot;
    if (this.bpReact > 0) { this.bpReact--; this.moveToward(bot, bot.x, bot.y, sk.speed); return; }
    let tx = bot.tx, ty = bot.ty;
    if (this.bp && !this.bp.leave && this.bp.chase) { tx = this.ball.x; ty = Math.max(this.ball.y + PLANE, 1); }
    // a careful bot won't wander into the kitchen when it expects to volley
    if (this.bp && this.bp.vol && !this.bp.slip) ty = Math.max(ty, KITCHEN + 0.35);
    this.moveToward(bot, tx, ty, sk.speed);
    bot.x = clamp(bot.x, -15, 15); bot.y = clamp(bot.y, 0.7, 30);
    if (this.bp?.vol && !this.bp.slip && bot.y <= KITCHEN + 0.05) bot.y = KITCHEN + 0.06;
  }

  // ------------------------------------------------------------ points & games
  /** `why`: out, net, double, kitchen, twoBounce, momentum, kitchenServe, wrongBox, short, clock. `by` = who erred. */
  endPoint(winner, why, by = 1 - winner) {
    if (this.phase !== 'rally' && this.phase !== 'serve') return;
    const server = this.server, sideOut = winner !== server, classic = this.sideOutScoring;
    const rally = this.rally || 0;
    const scored = !classic || !sideOut; // side-out scoring: only the server scores
    let gained = 0, tag = '';
    if (winner === 0) {
      if (why === 'double' && this.shotNo === 1) { tag = 'ace'; this.stats.aces++; gained += 15; }
      else if (why === 'double') { tag = 'winner'; this.stats.winners++; gained += 5; }
      if (rally >= 12) gained += 10;
      gained += scored ? 10 : 3;
      this.stats.won++;
    } else this.stats.lost++;
    this.stats.longest = Math.max(this.stats.longest, rally);
    if (scored) this.sc[winner]++;
    if (sideOut) this.server = winner;
    this.points += gained;
    const done = this.sc[winner] >= this.target && this.sc[winner] - this.sc[1 - winner] >= 2;
    this.ball.live = false;
    this.push({ t: 'point', winner, why, by, sideOut, scored, tag, gained, rally, sc: this.sc.slice(), server: this.server, done });
    this.phase = done ? 'matchEnd' : 'dead';
    this.pt = done ? MATCH_END : DEAD;
    for (const pl of this.p) pl.flick = null;
    // walk back toward the middle while the ball dies – or meet at the net to shake hands
    this.p[0].tx = clamp(this.p[0].x, -8, 8); this.p[0].ty = Math.min(this.p[0].y, -10);
    this.p[1].tx = clamp(this.p[1].x, -8, 8); this.p[1].ty = Math.max(this.p[1].y, 10);
    if (done) this.finishMatch(winner);
  }

  deadBall() {
    const b = this.ball;
    if (!b.shown || b.z < -1) return;
    const pz = b.z;
    stepBall(b);
    if (b.z < 0 && pz >= 0) { bounceBall(b); if (Math.abs(b.vz) < 2) { b.vz = 0; b.z = 0; b.vx *= 0.9; b.vy *= 0.9; } }
    if (b.z === 0) { b.vx *= 0.95; b.vy *= 0.95; }
  }

  afterPoint() { this.callScore(); }

  finishMatch(winner) {
    const won = winner === 0, lvl = this.level, sc = this.sc.slice();
    let bonus = 0;
    if (won) {
      bonus = 200 + 100 * lvl + 10 * (sc[0] - sc[1]) + (sc[1] === 0 ? 200 : 0);
      this.points += bonus;
      this.stats.matches++;
    }
    this.results.push({ bot: this.bot.short, icon: this.bot.icon, sc, won });
    this.push({ t: 'match', won, sc, bonus, level: lvl, bot: this.bot, champion: won && !this.single && lvl + 1 >= MATCHES });
  }

  afterMatch() {
    const last = this.results[this.results.length - 1];
    if (this.single) { this.endRun(last.won ? `You beat ${this.bot.name} ${last.sc[0]}–${last.sc[1]}!` : `${this.bot.name} wins ${last.sc[1]}–${last.sc[0]}`); return; }
    if (!last.won) { this.endRun(`Beat ${this.level} pro${this.level === 1 ? '' : 's'} · lost to ${this.bot.icon} ${this.bot.short} ${last.sc[0]}–${last.sc[1]}`); return; }
    this.level++;
    if (this.level >= MATCHES) { this.points += 1500; this.endRun('Champion of the Reef! 🏆'); return; }
    this.startMatch();
  }

  summary() {
    const s = this.stats;
    return `${this.results.filter((r) => r.won).length} match${this.results.filter((r) => r.won).length === 1 ? '' : 'es'} won · ${s.won} rallies won · ${s.aces} ace${s.aces === 1 ? '' : 's'} · ${s.winners} winner${s.winners === 1 ? '' : 's'} · longest rally ${s.longest}`;
  }
}

function replay(seed, log) {
  const sim = new Pickleball(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a)) return { ok: false, reason: 'bad action', sim };
    if (a[0] === 'q') {
      if (!Number.isInteger(a[1]) || a[1] < sim.tick || a[1] > MAX_TICKS) return { ok: false, reason: 'bad quit', sim };
      sim.advance(a[1]);
      if (!sim.over) sim.quit();
      continue;
    }
    if (sim.over) return { ok: false, reason: 'input after game over', sim };
    if (a[0] === 'w') { if (a.length !== 4 || !sim.swing(a[1], a[2], a[3])) return { ok: false, reason: 'bad input', sim }; continue; }
    if (a[0] !== 'p' || a.length !== 3 || !Number.isInteger(a[1]) || typeof a[2] !== 'string' || a[2].length < 2 || a[2].length > 1000) return { ok: false, reason: 'bad input', sim };
    const str = a[2];
    let xi = B64.indexOf(str[0]), yi = B64.indexOf(str[1]), j = 2, k = 0;
    for (;;) {
      if (xi < 0 || yi < 0 || xi > 63 || yi > 63 || !sim.paddleTo(a[1] + MV * k, xi, yi)) return { ok: false, reason: 'bad input', sim };
      if (sim.over) return { ok: false, reason: 'input after game over', sim };
      while (str[j] === '!') { // flicks after this sample
        const o = B64.indexOf(str[j + 1] ?? ''), qa = B64.indexOf(str[j + 2] ?? ''), qp = B64.indexOf(str[j + 3] ?? '');
        if (o < 0 || o >= MV || qa < 0 || qa > 62 || qp < 0 || !sim.swing(a[1] + MV * k + o, aimV(qa - 31), powV(qp))) return { ok: false, reason: 'bad input', sim };
        if (sim.over) return { ok: false, reason: 'input after game over', sim };
        j += 4;
      }
      if (j >= str.length) break;
      k++;
      if (str[j] === '.') { xi = B64.indexOf(str[j + 1] ?? ''); yi = B64.indexOf(str[j + 2] ?? ''); j += 3; }
      else { const c = B64.indexOf(str[j]); if (c < 0 || c > 48) return { ok: false, reason: 'bad input', sim }; xi += Math.floor(c / 7) - 3; yi += (c % 7) - 3; j++; }
    }
  }
  return { ok: true, sim };
}

/** Real-time check: an input at tick T can't have happened before ~T/60 s of play. */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0;
  for (let i = 1; i < log.length; i++) {
    const t = ts[i];
    if (!Number.isInteger(t) || t < prev || t > 6 * 3600e3) return 'bad timing';
    prev = t;
    const tick = log[i][1];
    if (Number.isInteger(tick) && t < (tick * 1000) / TPS - 2500) return 'too fast';
  }
  return null;
}

export default {
  id: 'pickleball',
  title: 'Pickleball',
  icon: '🏓',
  tagline: 'Paddle follows your finger · 8 sea pros',
  color: ['#2e86de', '#0a3d62'],
  maxLog: 24000,
  shellsPer: 60,
  milestone: 1500,
  checkTiming,
  create: (seed, opts) => new Pickleball(seed, opts),
  replay,
};
export { Pickleball };
