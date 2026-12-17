// Shadow Tide – a one-on-one silhouette brawler against a ladder of sea
// fighters. Pure, deterministic, fixed-timestep simulation (no DOM).
//
//  – 60 ticks a second. Best of three rounds per opponent, 45 s a round.
//  – Moves: walk, jump, BLOCK (hold), jab 👊, kick 🦶, HEAVY (jab+kick at once,
//    knocks down), air strike (attack while jumping), and the TIDE WAVE ⚡
//    (needs a full-ish meter, long reach, knocks down).
//  – Blocking soaks almost all damage but drains your GUARD; an empty guard
//    is a guard break (you are stunned and open). Hits fill the meter.
//  – Chained hits are scaled down, so combos help but don't win on their own.
//  – STRINGS: land a jab and press again during its recovery to cancel into
//    the next hit (👊 👊 🦶 – up to three). Only on hit, so confirm, don't mash.
//  – PARRY: tap block just before a hit lands – no damage, the attacker reels.
//  – THROW: forward + 👊 up close – can't be blocked, so turtling loses.
//  – Style pays: combos, parries, throws and using many moves score extra;
//    leaning on one move doesn't.
//  – Lose a match and the run is over. Clear all eight sea fighters to be champion.
//
// The log is the player's button state over time: [tick, mask] whenever it
// changes (mask bits below). The server replays it through the same engine,
// including the opponents, which are driven by the seeded RNG only.

import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const TPS = 60;
export const ARENA = 1000;
export const MAX_TICKS = TPS * 60 * 16;
export const MATCHES = 8;
export const ROUND_TICKS = TPS * 45;
export const INTRO = 100, OUTRO = 170;
export const L = 1, R = 2, U = 4, B = 8, P = 16, K = 32, S = 64;
export const GRAV = 1.15, JUMP = 20.5;
const BODY = 62; // fighters can't stand closer than this on the ground

export const MOVES = {
  jab:   { su: 4,  ac: 3,  rc: 9,  dmg: 5,  reach: 125, stun: 11, push: 7,  gain: 7,  kd: false },
  kick:  { su: 9,  ac: 4,  rc: 16, dmg: 10, reach: 172, stun: 22, push: 20, gain: 10, kd: false },
  heavy: { su: 15, ac: 4,  rc: 24, dmg: 15, reach: 150, stun: 32, push: 26, gain: 14, kd: true, lunge: 6 },
  wave:  { su: 10, ac: 8,  rc: 24, dmg: 20, reach: 320, stun: 36, push: 34, gain: 0,  kd: true, cost: 50, chip: 0.3 },
  air:   { su: 0,  ac: 16, rc: 0,  dmg: 8,  reach: 118, stun: 20, push: 14, gain: 8,  kd: false, air: true },
  throw: { su: 3,  ac: 2,  rc: 22, dmg: 12, reach: 92,  stun: 0,  push: 24, gain: 12, kd: true, grab: true },
};
export const PARRY = 4;       // ticks: a block pressed this close before a hit parries it
const PARRY_STUN = 30;        // how long a parried attacker reels
const COMBO_GAP = 26;         // hits within this many ticks of the last one count as one combo
const CHAIN_MAX = 3;          // hits in a string
for (const m of Object.values(MOVES)) m.len = m.su + m.ac + m.rc;

export const BOTS = [
  { name: 'Pip the Pufferfish', icon: '🐡', color: '#ffb74d', react: 18, block: 0.25, aggr: 0.5, spec: 0.1,  jump: 0.04, think: 14, range: 150, parry: 0, hp: 100 },
  { name: 'Clawdia Crab',       icon: '🦀', color: '#ef5350', react: 14, block: 0.34, aggr: 0.56, spec: 0.2,  jump: 0.05, think: 11, range: 160, parry: 0, hp: 105 },
  { name: 'Sly Moray',          icon: '🐍', color: '#66bb6a', react: 14, block: 0.38, aggr: 0.58, spec: 0.25,  jump: 0.07, think: 10, range: 160, parry: 0.08, hp: 108 },
  { name: 'Stingray Sue',       icon: '🪁', color: '#7e57c2', react: 13, block: 0.41, aggr: 0.6, spec: 0.3,  jump: 0.08, think: 10, range: 170, parry: 0.12, hp: 110 },
  { name: 'Hammer Shark',       icon: '🦈', color: '#42a5f5', react: 13, block: 0.43, aggr: 0.62, spec: 0.35, jump: 0.08, think: 10, range: 170, parry: 0.18, hp: 113 },
  { name: 'Octo-Sensei',        icon: '🐙', color: '#ec407a', react: 13, block: 0.45, aggr: 0.62, spec: 0.4, jump: 0.10, think: 10,  range: 175, parry: 0.24, hp: 116 },
  { name: 'Orca Warlord',       icon: '🐋', color: '#26c6da', react: 12,  block: 0.48, aggr: 0.64, spec: 0.45,  jump: 0.10, think: 9,  range: 175, parry: 0.3, hp: 118 },
  { name: 'The Kraken',         icon: '🦑', color: '#d500f9', react: 11,  block: 0.5, aggr: 0.66, spec: 0.5,  jump: 0.12, think: 9,  range: 180, parry: 0.38, hp: 122 },
];

function mkFighter(x, face, hp) {
  return { x, y: 0, vx: 0, vy: 0, face, hp, max: hp, guard: 100, meter: 0, st: 'idle', f: 0, mv: null, name: '', done: false, stun: 0, buf: null, prev: 0, atkId: 0, combo: 0, inv: false, taken: 0, gb: false, lastHit: -99, bAt: -99, chain: 0, conf: false };
}

class ShadowTide {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x5ad0e);
    this.log = [['k', seedCheck(this.seed)]];
    this.tick = 0;
    this.level = 0;            // matches won
    this.points = 0;
    this.over = false;
    this.overReason = '';
    this.events = [];
    this.evN = 0;
    this.mask = 0;
    this.wins = [0, 0];
    this.round = 1;
    this.rounds = [];          // results for the HUD
    this.stats = { hits: 0, blocks: 0, kos: 0, combo: 0, parries: 0, throws: 0 };
    this.startMatch();
  }
  get score() { return this.points; }
  get bot() { return BOTS[Math.min(this.level, BOTS.length - 1)]; }

  push(e) { e.n = this.evN++; this.events.push(e); if (this.events.length > 300) this.events.splice(0, 150); }

  startMatch() {
    this.wins = [0, 0];
    this.round = 1;
    this.resetRound();
  }

  resetRound() {
    this.f = [mkFighter(320, 1, 100), mkFighter(680, -1, this.bot.hp)];
    this.phase = 'intro';
    this.pt = INTRO;
    this.clock = ROUND_TICKS;
    this.ai = { think: 10, hold: 0, mask: 0, seen: -1, last: '', rep: 0 };
    this.style = { pts: 0, used: {} }; // this round's style points and the moves you landed
    this.push({ t: 'round', round: this.round, wins: this.wins.slice(), bot: this.bot, level: this.level });
  }

  // ------------------------------------------------------------ input
  /** The view / replay: button state `mask` from `tick` on. Returns false if impossible. */
  input(tick, mask) {
    if (!Number.isInteger(tick) || !Number.isInteger(mask) || mask < 0 || mask > 127 || tick < this.tick) return false;
    this.advance(tick);
    if (this.over) return true;
    if (mask !== this.mask) {
      this.mask = mask;
      this.log.push([tick, mask]);
    }
    return true;
  }

  advance(to) {
    to = Math.min(to, MAX_TICKS);
    while (this.tick < to && !this.over) this.step();
    if (this.tick >= MAX_TICKS && !this.over) this.endRun('Time!');
  }

  // ------------------------------------------------------------ one tick
  step() {
    this.tick++;
    const [a, b] = this.f;
    if (this.phase === 'intro') {
      this.physics(a, b); this.physics(b, a);
      if (--this.pt <= 0) { this.phase = 'fight'; this.push({ t: 'fight' }); }
      return;
    }
    if (this.phase === 'outro') {
      this.physics(a, b); this.physics(b, a);
      if (--this.pt <= 0) this.afterRound();
      return;
    }
    // fight
    this.clock--;
    const em = this.aiMask();
    this.act(a, b, this.mask, 0);
    this.act(b, a, em, 1);
    this.strike(a, b, 0);
    this.strike(b, a, 1);
    this.physics(a, b); this.physics(b, a);
    this.pushApart(a, b);
    if (a.hp <= 0 || b.hp <= 0) this.endRound(a.hp >= b.hp ? 0 : 1, 'ko');
    else if (this.clock <= 0) this.endRound(a.hp / a.max > b.hp / b.max ? 0 : 1, 'time');
  }

  /** What a fighter decides to do this tick from the buttons. */
  act(f, o, mask, side) {
    const rising = mask & ~f.prev;
    f.prev = mask;
    if (side === 0 && (rising & B)) f.bAt = this.tick; // the bot's parries are decided by its AI
    if (rising & (P | K | S)) {
      const nb = rising & (P | K | S);
      // two buttons landing within a tick of each other make a HEAVY; a held button doesn't
      f.buf = f.buf && this.tick - f.buf.t <= 1 ? { bits: f.buf.bits | nb, t: this.tick } : { bits: nb, t: this.tick };
    }
    if (f.buf && this.tick - f.buf.t > 8) f.buf = null;
    if (f.st !== 'block') f.guard = Math.min(100, f.guard + 0.3);
    if (f.y === 0 && f.st !== 'hit' && f.st !== 'down' && f.st !== 'atk' && f.st !== 'air' && f.st !== 'ko') f.face = o.x >= f.x ? 1 : -1;

    switch (f.st) {
      case 'hit':
        if (--f.stun <= 0) { f.st = f.y > 0 ? 'air' : 'idle'; f.gb = false; }
        return;
      case 'down':
        if (--f.stun <= 0) { f.st = 'idle'; f.inv = false; }
        else if (f.stun < 22) f.inv = true;
        return;
      case 'ko':
        return;
      case 'atk':
        // a string: a landed jab or kick cancels into the next hit during its recovery
        if (f.conf && f.buf && (f.buf.bits & (P | K)) && f.chain < CHAIN_MAX - 1 && f.y === 0 && f.f >= f.mv.su + f.mv.ac && (f.name === 'jab' || f.name === 'kick')) {
          const bits = f.buf.bits, mv = (bits & P) && (bits & K) ? MOVES.heavy : bits & K ? MOVES.kick : MOVES.jab;
          const name = mv === MOVES.heavy ? 'heavy' : mv === MOVES.kick ? 'kick' : 'jab';
          f.buf = null; f.mv = mv; f.name = name; f.f = Math.max(0, mv.su - 3); f.done = false; f.conf = false; f.atkId++; f.chain++;
          this.push({ t: 'swing', side, mv: name, x: f.x, y: f.y, chain: f.chain + 1 });
          return;
        }
        f.f++;
        if (f.mv.lunge && f.f > f.mv.su && f.f <= f.mv.su + f.mv.ac) f.vx = f.face * f.mv.lunge;
        else if (!f.mv.air) f.vx = 0;
        if (f.f >= f.mv.len) { f.st = f.y > 0 ? 'air' : 'idle'; f.mv = null; }
        return;
      default: break;
    }
    // free to act
    if (f.buf) {
      const bits = f.buf.bits;
      let mv = null, name = '';
      const toward = o.x >= f.x ? R : L;
      if (f.y > 0) { if (bits & (P | K)) { mv = MOVES.air; name = 'air'; } }
      else if ((bits & S) && f.meter >= MOVES.wave.cost) { mv = MOVES.wave; name = 'wave'; f.meter -= MOVES.wave.cost; }
      else if ((bits & P) && !(bits & K) && (mask & toward) && Math.abs(o.x - f.x) <= MOVES.throw.reach && o.y === 0 && o.st !== 'down' && o.st !== 'ko') { mv = MOVES.throw; name = 'throw'; }
      else if ((bits & P) && (bits & K)) { mv = MOVES.heavy; name = 'heavy'; }
      else if (bits & K) { mv = MOVES.kick; name = 'kick'; }
      else if (bits & P) { mv = MOVES.jab; name = 'jab'; }
      if (mv) {
        f.buf = null; f.st = 'atk'; f.mv = mv; f.name = name; f.f = 0; f.done = false; f.conf = false; f.chain = 0; f.atkId++;
        if (f.y === 0) f.vx = 0;
        this.push({ t: 'swing', side, mv: name, x: f.x, y: f.y });
        return;
      }
      if (f.y === 0 || !(bits & (P | K))) f.buf = f.y === 0 ? null : f.buf;
    }
    if (f.y > 0) { f.st = 'air'; return; }
    if (mask & B) { f.st = 'block'; f.vx = 0; return; }
    if (mask & U) {
      f.vy = JUMP; f.y = 0.01; f.vx = ((mask & R ? 1 : 0) - (mask & L ? 1 : 0)) * 5.5; f.st = 'air';
      this.push({ t: 'jump', side, x: f.x });
      return;
    }
    const d = (mask & R ? 1 : 0) - (mask & L ? 1 : 0);
    f.vx = d * 5;
    f.st = d ? 'walk' : 'idle';
  }

  /** Active frames of an attack: does it connect? */
  strike(a, d, side) {
    if (a.st !== 'atk' || a.done) return;
    const m = a.mv;
    if (a.f < m.su || a.f >= m.su + m.ac) return;
    if (d.st === 'ko' || (d.st === 'down' && d.stun > 0) || d.inv) return;
    const dx = (d.x - a.x) * a.face;
    if (dx < -24 || dx > m.reach + 34) return;
    if (Math.abs(a.y - d.y) > (m.air ? 130 : 105)) return;
    a.done = true;
    this.land(a, d, m, side);
  }

  land(a, d, m, side) {
    const front = (a.x - d.x) * d.face >= -12;
    const blocking = d.st === 'block' && front && d.y === 0 && !m.grab;
    const dir = a.x < d.x ? 1 : -1;
    if (blocking && this.tick - d.bAt <= PARRY && !m.air) {
      // PARRY: perfectly timed – no damage, no guard lost, the attacker reels
      a.st = 'hit'; a.stun = PARRY_STUN; a.mv = null; a.f = 0; a.vx = -dir * 5; a.chain = 0;
      d.meter = Math.min(100, d.meter + 14);
      d.bAt = -99;
      if (side === 1) { this.stats.parries++; this.style.pts += 25; }
      this.push({ t: 'parry', side: 1 - side, x: d.x + -dir * 30, y: d.y + 90 });
      return;
    }
    if (blocking) {
      d.hp = Math.max(1, d.hp - m.dmg * (m.chip ?? 0.08));
      d.guard -= m.dmg * 2.3;
      d.vx = dir * (m.push * 0.5);
      a.vx = a.y === 0 ? -dir * 4 : a.vx;
      a.meter = Math.min(100, a.meter + m.gain * 0.5);
      d.meter = Math.min(100, d.meter + 3);
      this.stats.blocks++;
      if (d.guard <= 0) {
        d.st = 'hit'; d.stun = 52; d.guard = 55; d.gb = true; d.mv = null; d.f = 0;
        this.push({ t: 'guardbreak', side: 1 - side, x: d.x, y: d.y });
      } else this.push({ t: 'block', side: 1 - side, x: d.x + -dir * 30, y: d.y + 90, dmg: m.dmg, mv: a.name });
      return;
    }
    // a combo is every hit that lands soon after the last one – stun or not – so mashing gets scaled too
    const prevHit = d.st === 'hit' || d.st === 'down' || this.tick - d.lastHit <= COMBO_GAP;
    d.combo = prevHit ? d.combo + 1 : 1;
    d.lastHit = this.tick;
    a.conf = true;
    const dmg = m.dmg * Math.max(0.5, 1 - 0.12 * (d.combo - 1));
    d.hp -= dmg; d.taken += dmg;
    d.meter = Math.min(100, d.meter + dmg * 0.45);
    a.meter = Math.min(100, a.meter + m.gain);
    d.mv = null; d.f = 0;
    if (m.kd || d.y > 0 || d.hp <= 0) {
      d.st = 'down'; d.stun = 62; d.inv = false;
      d.vx = dir * (m.push * 0.9); if (d.y === 0) { d.vy = 9; d.y = 0.01; } else d.vy = Math.min(d.vy, 4);
    } else {
      d.st = 'hit'; d.stun = m.stun; d.vx = dir * m.push * 0.55;
    }
    if (side === 0) {
      this.stats.hits++; if (d.combo > this.stats.combo) this.stats.combo = d.combo;
      // style: strings and variety pay, one move over and over doesn't
      if (a.chain > 0) this.style.pts += 8 * a.chain;
      if (m.grab) { this.stats.throws++; this.style.pts += 10; }
      if (!this.style.used[a.name]) { this.style.used[a.name] = 1; this.style.pts += 12; }
    }
    this.push({ t: 'hit', side: 1 - side, x: d.x, y: d.y + 90, dmg: Math.round(dmg * 10) / 10, mv: a.name, combo: d.combo, kd: d.st === 'down', chain: a.chain + 1 });
  }

  physics(f, o) {
    f.x += f.vx;
    if (f.st === 'hit' || f.st === 'down' || f.st === 'ko') f.vx *= 0.82;
    if (f.y > 0 || f.vy > 0) {
      f.vy -= GRAV;
      f.y += f.vy;
      if (f.y <= 0) {
        f.y = 0; f.vy = 0;
        if (f.st === 'air' || (f.st === 'atk' && f.mv && f.mv.air)) { f.st = 'idle'; f.mv = null; f.vx = 0; this.push({ t: 'land', x: f.x }); }
        else if (f.st === 'down') this.push({ t: 'land', x: f.x, heavy: true });
        else if (f.st === 'hit') { f.vx = 0; }
      }
    }
    if (f.x < 50) { f.x = 50; f.vx = 0; }
    if (f.x > ARENA - 50) { f.x = ARENA - 50; f.vx = 0; }
  }

  pushApart(a, b) {
    if (a.y > 70 || b.y > 70) return;
    if (a.st === 'ko' || b.st === 'ko') return;
    const d = b.x - a.x, ad = Math.abs(d);
    if (ad >= BODY) return;
    const dir = d === 0 ? (a.face || 1) : Math.sign(d), over = (BODY - ad) / 2;
    a.x -= dir * over; b.x += dir * over;
    // against a wall one side gets squeezed through
    if (a.x < 50) { b.x += 50 - a.x; a.x = 50; }
    if (b.x > ARENA - 50) { a.x -= b.x - (ARENA - 50); b.x = ARENA - 50; }
  }

  // ------------------------------------------------------------ rounds
  endRound(w, how) {
    const [a, b] = this.f;
    this.phase = 'outro'; this.pt = OUTRO;
    this.wins[w]++;
    const loser = this.f[1 - w], winner = this.f[w];
    loser.st = 'ko'; loser.mv = null; loser.vx = loser.vx || (w === 0 ? 4 : -4);
    winner.st = 'idle'; winner.mv = null; winner.vx = 0;
    let gained = 0;
    if (w === 0) {
      const style = Math.min(160, this.style.pts);
      gained = 60 + Math.round(a.hp * 1.5) + Math.floor(this.clock / TPS) + style;
      if (a.taken === 0) gained += 40;
      this.points += gained;
      this.stats.kos++;
    }
    this.rounds.push({ w, how, gained, hp: Math.round(a.hp), level: this.level });
    this.push({ t: 'ko', winner: w, how, gained, style: w === 0 ? Math.min(160, this.style.pts) : 0, perfect: w === 0 && a.taken === 0, wins: this.wins.slice(), x: loser.x });
  }

  afterRound() {
    if (this.wins[0] >= 2) {
      const bonus = 150 + 40 * this.level;
      this.points += bonus;
      this.level++;
      this.push({ t: 'match', won: true, bonus, level: this.level });
      if (this.level >= MATCHES) { this.points += 1000; this.endRun('Sea champion! 🏆'); return; }
      this.startMatch();
    } else if (this.wins[1] >= 2) {
      this.push({ t: 'match', won: false, level: this.level });
      this.endRun(`Beat ${this.level} fighter${this.level === 1 ? '' : 's'} · lost to ${this.bot.name}`);
    } else {
      this.round++;
      this.resetRound();
    }
  }

  endRun(reason) {
    if (this.over) return;
    this.over = true;
    this.overReason = reason;
    this.log.push(['q', this.tick]);
    this.push({ t: 'over' });
  }

  quit() {
    if (this.over) return;
    this.endRun(`Beat ${this.level} fighter${this.level === 1 ? '' : 's'}`);
  }
  resign() { this.quit(); }

  // ------------------------------------------------------------ the opponent
  aiMask() {
    const ai = this.ai, e = this.f[1], p = this.f[0], b = this.bot;
    if (e.st === 'hit' || e.st === 'down' || e.st === 'ko' || e.st === 'atk') { ai.mask = 0; ai.hold = 0; return 0; }
    const dx = p.x - e.x, dist = Math.abs(dx);
    const toward = dx > 0 ? R : L, away = dx > 0 ? L : R;
    const rng = this.rng;
    // see an attack coming and defend – checked even mid-walk. Sharper bots read it sooner,
    // and everyone learns a move you keep repeating.
    if (p.st === 'atk' && p.atkId !== ai.seen && p.f >= Math.max(1, Math.round(b.react * 0.25)) && dist < p.mv.reach + 70) {
      ai.seen = p.atkId;
      if (p.chain === 0) { ai.rep = p.name === ai.last ? ai.rep + 1 : 0; ai.last = p.name; }
      const read = Math.min(0.4, Math.max(0, ai.rep - 1) * 0.1);
      const r = rng.next();
      if (p.name === 'throw') {
        // a throw is beaten by backing off (or hitting first), not by blocking
        if (r < b.block * 0.6) { ai.mask = away; ai.hold = 10; return ai.mask; }
      } else if (r < b.block + read) {
        ai.mask = B; ai.hold = Math.max(4, p.mv.su + p.mv.ac - p.f + 2); // drop the guard once it's past, to punish
        e.bAt = rng.next() < b.parry + read * 0.5 ? this.tick : -99; // a parry, or a plain block
        return ai.mask;
      } else if (r < b.block + read + 0.12) { ai.mask = away; ai.hold = 12; return ai.mask; }
    }
    if (ai.hold > 0) { if (--ai.hold === 0) ai.mask = 0; return ai.mask; }
    // a player who keeps blocking gets thrown
    if (p.st === 'block' && dist < MOVES.throw.reach - 6 && rng.next() < 0.04 + this.level * 0.012) { ai.mask = P | toward; ai.hold = 2; return ai.mask; }
    if (ai.think > 0) { ai.think--; return ai.mask; }
    ai.think = Math.max(2, b.think + rng.int(5) - 2);
    ai.mask = 0;
    // punish a stunned or fallen player
    if ((p.st === 'hit' || (p.st === 'down' && p.stun < 30)) && dist < 190 && rng.next() < 0.85) {
      ai.mask = dist > 125 ? K : (rng.next() < 0.3 ? P | K : P); ai.hold = 2; return ai.mask;
    }
    // recovering after a whiffed attack?
    if (p.st === 'atk' && p.f > p.mv.su + p.mv.ac && dist < 240 && rng.next() < b.aggr + 0.2) {
      if (dist > 190) { ai.mask = toward; ai.hold = 4; return ai.mask; } // close in on a long whiff
      ai.mask = dist > 125 ? K : P; ai.hold = 2; return ai.mask;
    }
    if (dist > b.range + 40) {
      if (rng.next() < b.jump) { ai.mask = U | toward; ai.hold = 2; return ai.mask; }
      ai.mask = toward; ai.hold = 6 + rng.int(10); return ai.mask;
    }
    const r = rng.next();
    if (e.meter >= MOVES.wave.cost && dist < 300 && r < b.spec * 0.5) { ai.mask = S; ai.hold = 2; return ai.mask; }
    if (r < b.aggr) {
      if (dist <= b.range) {
        const q = rng.next();
        ai.mask = dist < 120 ? (q < 0.55 ? P : q < 0.8 ? K : P | K) : (q < 0.7 ? K : P | K);
        ai.hold = 2; return ai.mask;
      }
      ai.mask = toward; ai.hold = 5; return ai.mask;
    }
    if (r < b.aggr + 0.12) { ai.mask = away; ai.hold = 8 + rng.int(8); return ai.mask; }
    if (r < b.aggr + 0.2 && p.st !== 'atk') { ai.mask = B; ai.hold = 10 + rng.int(14); return ai.mask; }
    if (r < b.aggr + 0.2 + b.jump) { ai.mask = U | (rng.next() < 0.6 ? toward : 0); ai.hold = 2; return ai.mask; }
    return 0;
  }
}

function replay(seed, log) {
  const sim = new ShadowTide(seed);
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
    if (a.length !== 2 || !sim.input(a[0], a[1])) return { ok: false, reason: 'bad input', sim };
  }
  return { ok: true, sim };
}

/** Real-time check: the fight runs at 60 ticks a second, so an input at tick T can't have happened before ~T/60 s of play. */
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

export default {
  id: 'shadowtide',
  title: 'Shadow Tide',
  icon: '🥷',
  tagline: 'Silhouette duels · 8 sea fighters',
  color: ['#37155a', '#0b1030'],
  maxLog: 12000,
  shellsPer: 60,
  milestone: 1200,
  checkTiming,
  create: (seed) => new ShadowTide(seed),
  replay,
};
export { ShadowTide };
