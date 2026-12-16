// Leaderboard API. Every score is re-computed on the server by replaying the
// player's action log through the shared game engine, so a modified client
// cannot simply post a high number.

import { createHash, randomBytes, randomUUID, randomInt } from 'node:crypto';
import { replay } from '../public/js/engine.js';
import { getLevel, MAX_LEVEL } from '../public/js/levels.js';
import { BOARDS, acceptableKeys, dayKey, weekKey, dailyConfig, deepConfig, ENGINE_VERSION } from '../public/js/modes.js';
import { cleanName, nameProblem } from '../public/js/storage.js';
import { createAccounts, MAX_SAVE_BYTES } from './accounts.js';
import { createBluffOnline } from './bluff.js';
import { verifyArcade, gameForBoard } from '../public/js/arcade/index.js';
import { useDict } from '../public/js/arcade/wordreef.js';
import WORDREEF_DICT from '../public/js/arcade/wordreef-dict.js';

useDict(WORDREEF_DICT);
import * as L from '../public/js/league.js';
import { cleanSponsor, liveSponsors, conflict, quote, quoteMany, SLOTS, SLOT_IDS, DAY, MAX_DAYS, httpsUrl } from '../public/js/sponsor.js';

const MAX_BODY = 64 * 1024;
// a vote needs a real play: 10+ seconds, some input and a score (an empty throwaway run doesn't earn one)
const LIMITS = { daily: 60, deep: 600, stars: 400 };
const TOP_N = 50;
const KEEP_PER_BOARD = 1000;

/** Same rules as the game uses (public/js/storage.js), stored in cleaned form. */
export function validName(name) {
  return typeof name === 'string' && cleanName(name) === name && !nameProblem(name);
}

const sha = (s) => createHash('sha256').update(s).digest('hex');

export const apiHeaders = (origin) => ({
  'content-type': 'application/json',
  'cache-control': 'no-store',
  'access-control-allow-origin': origin,
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'x-content-type-options': 'nosniff',
});

function sendNode(res, code, body, origin) {
  res.writeHead(code, apiHeaders(origin));
  res.end(JSON.stringify(body));
}

function readNodeBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('invalid json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const failS = (status, error) => Object.assign(new Error(error), { status });

/**
 * Replays a submitted game and returns what it really scored: { score } or,
 * for the level-stars board, { stars }. Throws { status, message } if the
 * game doesn't check out. Needs no stored data, so it can run anywhere.
 */
export function verifyScore(body, now = new Date()) {
  const { board } = body;
  if (!BOARDS[board]) throw failS(400, 'unknown board');
  if (body.v !== ENGINE_VERSION) throw failS(409, 'please update the game');
  const log = body.log;
  if (!Array.isArray(log) || log.length > LIMITS[board]) throw failS(400, 'bad log');

  if (board === 'stars') {
    const level = Number(body.level);
    if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw failS(400, 'bad level');
    const seed = Number(body.seed);
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw failS(400, 'bad seed');
    const r = replay(getLevel(level, seed), log, { maxBoosters: 8 });
    if (!r.ok) throw failS(422, 'replay failed: ' + r.reason);
    if (r.game.state !== 'won') throw failS(422, 'level not completed');
    return { stars: r.game.stars() };
  }

  const key = String(body.key || '');
  if (!acceptableKeys(board, now).includes(key)) throw failS(422, 'this board is closed');

  let score;
  if (BOARDS[board].arcade) {
    const v = verifyArcade(board, key, Number(body.seed), log);
    if (!v.ok) throw failS(422, 'replay failed: ' + v.reason);
    score = v.score;
  } else if (board === 'daily' || board === 'deep') {
    const cfg = board === 'daily' ? dailyConfig(key) : deepConfig(key);
    const r = replay(cfg, log, { maxBoosters: 0 });
    if (!r.ok) throw failS(422, 'replay failed: ' + r.reason);
    if (r.game.state === 'playing') throw failS(422, 'game not finished');
    score = r.game.score;
  } else throw failS(400, 'unknown board');
  if (typeof body.score === 'number' && body.score !== score) throw failS(422, 'score mismatch');
  return { score };
}

// Per-IP token bucket kept only in memory (IPs are never written to disk).
function rateLimiter({ capacity = 40, refillPerSec = 0.5 } = {}) {
  const buckets = new Map();
  return (ip) => {
    const t = Date.now();
    let b = buckets.get(ip);
    if (!b) { b = { tokens: capacity, t }; buckets.set(ip, b); }
    b.tokens = Math.min(capacity, b.tokens + ((t - b.t) / 1000) * refillPerSec);
    b.t = t;
    if (buckets.size > 10000) buckets.clear();
    if (b.tokens < 1) return false;
    b.tokens--;
    return true;
  };
}

const processEnv = () => (typeof process !== 'undefined' && process.env) || {};

/**
 * The whole API, independent of where it runs. `route()` takes a plain
 * request description and returns { status, body }; server.js (Node) and
 * worker.js (Cloudflare) adapt their own request objects to it.
 *   env – settings (ADMIN_KEY, ALLOWED_ORIGIN, TIDEPOP_* timings); defaults to process.env
 */
export function createApi(store, { now = () => new Date(), env = processEnv(), origin = env.ALLOWED_ORIGIN || '*', rate = {} } = {}) {
  const { db } = store;
  // community games were removed: drop their stored games and leaderboards
  if (db.creations || Object.keys(db.boards || {}).some((b) => b.startsWith('ugc:'))) {
    delete db.creations;
    for (const b of Object.keys(db.boards || {})) if (b.startsWith('ugc:')) delete db.boards[b];
    store.dirty();
  }
  const limit = rateLimiter({
    ...(env.TIDEPOP_RATE_CAPACITY ? { capacity: Number(env.TIDEPOP_RATE_CAPACITY) } : {}),
    ...(env.TIDEPOP_RATE_REFILL ? { refillPerSec: Number(env.TIDEPOP_RATE_REFILL) } : {}),
    ...rate,
  });
  const fail = (status, error) => Object.assign(new Error(error), { status });
  const accounts = createAccounts({ store, now, fail, players: db.players });
  const bluff = createBluffOnline({ db, store, fail, now: () => now().getTime(), env });

  function auth(body) {
    const p = typeof body.playerId === 'string' && db.players[body.playerId];
    // a player has its original token plus one per signed-in device (accounts.js)
    if (!p || typeof body.token !== 'string' || (p.tokenHash !== sha(body.token) && !p.tokenHashes?.includes(sha(body.token)))) throw fail(401, 'unknown player');
    return p;
  }

  function boardId(board, key) {
    return `${board}:${key}`;
  }

  function prune() {
    // keep daily boards 30 days, weekly boards 12 weeks
    const t = now().getTime();
    const cutoffDay = dayKey(new Date(t - 30 * 86400000));
    const cutoffWeek = weekKey(new Date(t - 84 * 86400000));
    for (const id of Object.keys(db.boards)) {
      const [board, key] = id.split(':');
      const period = BOARDS[board]?.period;
      if ((period === 'day' && key < cutoffDay) || (period === 'week' && key < cutoffWeek)) delete db.boards[id];
    }
  }

  function ranking(id) {
    const entries = Object.entries(db.boards[id] || {});
    entries.sort((a, b) => b[1].score - a[1].score || a[1].at - b[1].at);
    return entries;
  }

  function record(id, playerId, score, { keepFirst = false } = {}) {
    const board = (db.boards[id] ||= {});
    const prev = board[playerId];
    let improved = false;
    if (!prev || (!keepFirst && score > prev.score)) {
      board[playerId] = { score, at: now().getTime() };
      improved = true;
    }
    // cap board size
    const keys = Object.keys(board);
    if (keys.length > KEEP_PER_BOARD * 1.2) {
      for (const [pid] of ranking(id).slice(KEEP_PER_BOARD)) delete board[pid];
    }
    store.dirty();
    const rank = ranking(id).findIndex(([pid]) => pid === playerId) + 1;
    return { score: board[playerId]?.score ?? score, best: board[playerId]?.score, rank, improved };
  }

  // ---- weekly leagues: groups of up to 30 in the same division
  function leagueWeek(week) {
    db.leagues ||= {};
    for (const k of Object.keys(db.leagues)) if (k < weekKey(new Date(now().getTime() - 28 * 86400000))) delete db.leagues[k];
    return (db.leagues[week] ||= { groups: [], of: {} });
  }
  /** Settles last week for a player (once): division moves and the reward to collect. */
  function settle(p, playerId, week) {
    if (p.leagueWeek === week) return;
    const prevWeek = p.leagueWeek;
    p.leagueWeek = week;
    const lw = prevWeek && db.leagues?.[prevWeek];
    const gi = lw?.of?.[playerId];
    if (gi === undefined) return;
    const group = L.standings(lw.groups[gi].members);
    const rank = group.findIndex((m) => m.pid === playerId) + 1;
    const div = p.division || 0;
    const move = L.movement(rank, group.length, div);
    p.division = Math.max(0, Math.min(L.DIVISIONS.length - 1, div + move));
    p.leagueResult = { week: prevWeek, rank, size: group.length, division: div, move, shells: L.weekReward(rank, group.length), claimed: false };
  }
  function addLeaguePoints(playerId, improved) {
    const p = db.players[playerId];
    if (!p) return;
    const week = weekKey(now());
    settle(p, playerId, week);
    const lw = leagueWeek(week);
    let gi = lw.of[playerId];
    if (gi === undefined) {
      const div = p.division || 0;
      gi = lw.groups.findIndex((g) => g.division === div && g.members.length < L.GROUP_SIZE);
      if (gi < 0) { lw.groups.push({ division: div, members: [] }); gi = lw.groups.length - 1; }
      lw.groups[gi].members.push({ pid: playerId, pts: 0, at: now().getTime() });
      lw.of[playerId] = gi;
    }
    const me = lw.groups[gi].members.find((m) => m.pid === playerId);
    p.leagueDay ||= {};
    const pts = L.pointsFor(p.leagueDay, dayKey(now()), improved);
    if (pts) { me.pts += pts; me.at = now().getTime(); }
    store.dirty();
  }
  function leagueView(playerId) {
    const p = db.players[playerId];
    const week = weekKey(now());
    if (p) settle(p, playerId, week);
    const lw = db.leagues?.[week];
    const gi = lw?.of?.[playerId];
    const group = gi === undefined ? [] : L.standings(lw.groups[gi].members).map((m) => ({ name: db.players[m.pid]?.name || 'Player', pts: m.pts, me: m.pid === playerId }));
    return { week, division: p?.division || 0, group, joined: gi !== undefined, last: p?.leagueResult || null };
  }

  // anonymous usage counts the app may send (see /privacy.html)
  const METRIC_EVENTS = new Set(['open', 'ret', 'onboard', 'game', 'share', 'ref', 'tide', 'chest', 'signup', 'ad', 'install', 'play', 'visit']);
  // timed events also add seconds (n, at most 4 hours a report) into metrics[day][event + 'Secs']
  const TIMED_EVENTS = new Set(['play', 'visit']);

  // ---- online matches (chess / ludo): each player only writes their own moves
  const MATCH_CODE = /^[A-HJ-NP-Z2-9]{5}$/;
  const MATCH_GAMES = { chess: 400, ludo: 6000 };
  // Ludo can seat up to 4 people: host, guest (opposite – the host's partner in Team Up), guest2, guest3.
  const ROLES = ['host', 'guest', 'guest2', 'guest3'];
  const seatOfRole = (m, role) => { const hs = m.opts.hostColour || 0; return [hs, (hs + 2) % 4, (hs + 1) % 4, (hs + 3) % 4][ROLES.indexOf(role)]; };
  const sideOf = (m, pid) => (m.host.pid === pid ? m.host : m.guest?.pid === pid ? m.guest : (m.extra || []).find((x) => x.pid === pid) || null);
  const roleOf = (m, pid) => (m.host.pid === pid ? 'host' : m.guest?.pid === pid ? 'guest' : (() => { const i = (m.extra || []).findIndex((x) => x.pid === pid); return i >= 0 ? ROLES[i + 2] : null; })());
  function matchView(m, playerId) {
    const sides = [['host', m.host], ['guest', m.guest], ...(m.extra || []).map((x, i) => [ROLES[i + 2], x])].filter(([, x]) => x);
    return {
      ...(m.game === 'ludo' ? { botFrom: m.botFrom || {}, seats: sides.map(([role, x]) => ({ role, seat: seatOfRole(m, role), name: db.players[x.pid]?.name || 'Player', moves: x.moves, dice: x.dice || [], react: x.react || null })), mySeat: roleOf(m, playerId) ? seatOfRole(m, roleOf(m, playerId)) : null, players: m.opts.players || 2 } : {}),
      code: m.code, game: m.game, seed: m.seed, opts: m.opts,
      hostName: db.players[m.host.pid]?.name || 'Host', guestName: m.guest ? db.players[m.guest.pid]?.name || 'Guest' : null,
      hostMoves: m.host.moves, guestMoves: m.guest?.moves || [], joined: !!m.guest,
      ...(m.game === 'ludo' ? { hostDice: m.host.dice || [], guestDice: m.guest?.dice || [] } : {}),
      resigned: m.resigned || null, me: roleOf(m, playerId),
      hostReact: m.host.react || null, guestReact: m.guest?.react || null,
    };
  }
  function handleMatch(body) {
    const p = auth(body);
    void p;
    db.matches ||= {};
    const now = Date.now();
    for (const [k, m] of Object.entries(db.matches)) if (now - m.at > 7 * 86400000) delete db.matches[k];
    const code = body.code;
    if (!MATCH_CODE.test(code || '')) throw fail(400, 'bad code');
    const m = db.matches[code];
    switch (body.action) {
      case 'create': {
        if (m) throw fail(409, 'code already used');
        if (!MATCH_GAMES[body.game]) throw fail(400, 'unknown game');
        const seed = Number(body.seed);
        if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw fail(400, 'bad seed');
        const hc = Number(body.opts?.hostColour);
        const r = body.opts?.rules || {};
        const rules = { master: !!r.master, joda: !!r.joda, quick: !!r.quick, teams: !!r.teams && (!!body.opts?.bots || Number(body.opts?.players) === 4) };
        const players = Math.max(2, Math.min(4, Number(body.opts?.players) || 2));
        const opts = body.game === 'chess' ? { hostSide: body.opts?.hostSide === 'b' ? 'b' : 'w' } : { bots: !!body.opts?.bots, hostColour: Number.isInteger(hc) && hc >= 0 && hc < 4 ? hc : 0, rules, players };
        if (Object.keys(db.matches).length > 5000) throw fail(503, 'too many open matches');
        db.matches[code] = { code, game: body.game, seed, opts, host: { pid: body.playerId, moves: [] }, guest: null, at: now };
        store.dirty();
        return { ok: true };
      }
      case 'join': {
        if (!m) throw fail(404, 'No match with that code');
        if (m.host.pid === body.playerId) throw fail(400, "That's your own match – share the code with a friend");
        if (sideOf(m, body.playerId)) return matchView(m, body.playerId); // already in
        if (!m.guest) { m.guest = { pid: body.playerId, moves: [] }; m.at = now; store.dirty(); return matchView(m, body.playerId); }
        // Ludo for 3–4: more friends can join the same code
        const cap = m.game === 'ludo' ? Math.max(2, Math.min(4, m.opts.players || 2)) : 2;
        m.extra ||= [];
        if (2 + m.extra.length >= cap) throw fail(409, cap === 2 ? 'That match already has two players' : 'That table is full');
        m.extra.push({ pid: body.playerId, moves: [] });
        m.at = now;
        store.dirty();
        return matchView(m, body.playerId);
      }
      case 'move': {
        if (!m) throw fail(404, 'No match with that code');
        const side = sideOf(m, body.playerId);
        if (!side) throw fail(403, 'not in this match');
        const mv = body.moves;
        const okMove = m.game === 'chess' ? (x) => typeof x === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x) : (x) => x === 'r' || (Number.isInteger(x) && x >= 0 && x < 4);
        if (!Array.isArray(mv) || mv.length > MATCH_GAMES[m.game] || !mv.every(okMove)) throw fail(400, 'bad moves');
        if (m.game === 'ludo' && m.botFrom?.[seatOfRole(m, roleOf(m, body.playerId))] !== undefined) throw fail(409, 'A bot is playing your seat now');
        // moves are append-only: the new list must extend the stored one
        if (mv.length < side.moves.length || side.moves.some((x, i) => x !== mv[i])) throw fail(409, 'moves out of sync');
        // Ludo dice are rolled here, when the roll is posted – nobody can work
        // out future rolls from the shared seed, and a posted roll can't be taken back.
        if (m.game === 'ludo') {
          side.dice ||= [];
          const rolls = mv.filter((x) => x === 'r').length;
          while (side.dice.length < rolls) side.dice.push(randomInt(1, 7));
        }
        side.moves = mv;
        m.at = now;
        store.dirty();
        return { ok: true, ...(m.game === 'ludo' ? { dice: side.dice } : {}) };
      }
      case 'react': {
        // a quick emoji to the other player (rate-limited by the API limiter)
        if (!m) throw fail(404, 'No match with that code');
        const side = sideOf(m, body.playerId);
        if (!side) throw fail(403, 'not in this match');
        if (!['😊', '😂', '😎', '😤', '🎉', '👏', '😭', '🙈', '🦈', '👍', '🙏'].includes(body.emoji)) throw fail(400, 'bad reaction');
        side.react = { e: body.emoji, at: now };
        store.dirty();
        return { ok: true };
      }
      case 'botify': {
        // a friend left a Ludo table: after 45 s of nobody moving, a bot plays that seat from its next move
        if (!m || m.game !== 'ludo') throw fail(404, 'No such table');
        const role = roleOf(m, body.playerId);
        if (!role) throw fail(403, 'not in this match');
        const seat = Number(body.seat);
        if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw fail(400, 'bad seat');
        if (seat === seatOfRole(m, role)) throw fail(400, "You can't hand over your own seat");
        m.botFrom ||= {};
        if (m.botFrom[seat] !== undefined) return { ok: true };
        if (now - m.at < Number(env.TIDEPOP_BOTIFY_MS || 45000)) throw fail(409, 'Give them a little longer');
        const owner = ROLES.map((r) => [r, seatOfRole(m, r)]).find(([, s]) => s === seat);
        const side = owner && (owner[0] === 'host' ? m.host : owner[0] === 'guest' ? m.guest : (m.extra || [])[ROLES.indexOf(owner[0]) - 2]);
        m.botFrom[seat] = side ? side.moves.length : 0;
        m.at = now;
        store.dirty();
        return { ok: true };
      }
      case 'resign': {
        if (!m) throw fail(404, 'No match with that code');
        const role = roleOf(m, body.playerId);
        if (!role) throw fail(403, 'not in this match');
        m.resigned ||= role;
        store.dirty();
        return { ok: true };
      }
      default:
        throw fail(400, 'unknown action');
    }
  }

  async function handleScore(body, verified) {
    const p = auth(body);
    // the replay is the expensive part: the Cloudflare worker runs it before
    // the request reaches the database (see verifyScore), Node runs it here
    const v = verified || verifyScore(body, now());
    const { board } = body;
    const log = body.log;

    if (board === 'stars') {
      const level = Number(body.level);
      const stars = v.stars;
      p.levels ||= {};
      p.levels[level] = Math.max(p.levels[level] || 0, stars);
      const total = Object.values(p.levels).reduce((a, b) => a + b, 0);
      const id = boardId('stars', 'all');
      const prev = db.boards[id]?.[body.playerId];
      if (!prev || total > prev.score) {
        (db.boards[id] ||= {})[body.playerId] = { score: total, at: now().getTime() };
      }
      store.dirty();
      const rank = ranking(id).findIndex(([pid]) => pid === body.playerId) + 1;
      return { ok: true, stars, score: total, rank };
    }

    const key = String(body.key || '');
    const score = v.score;
    // Daily Dive: only the first finished attempt of the day is ranked.
    const res = record(boardId(board, key), body.playerId, score, { keepFirst: board === 'daily' || !!BOARDS[board].firstOnly });
    addLeaguePoints(body.playerId, res.improved);
    // daily ghosts: the current #1 run of Daily Dive, for everyone to race
    if (board === 'daily' && res.rank === 1) {
      db.ghosts ||= {};
      for (const k of Object.keys(db.ghosts)) if (k.split(':')[1] < dayKey(new Date(now().getTime() - 3 * 86400000))) delete db.ghosts[k];
      db.ghosts[boardId(board, key)] = { pid: body.playerId, score, log, seed: Number(body.seed) || 0 };
    }
    // endless arcade runs also count towards this week's tournament
    if (BOARDS[board].arcade && !BOARDS[board].daily && !BOARDS[board].firstOnly && !gameForBoard(board)?.special) {
      const wk = record(boardId(board + 'Week', weekKey(now())), body.playerId, score);
      res.weekRank = wk.rank;
    }
    return { ok: true, ...res, verified: score };
  }

  /** Totals for the team's stats page (counts only – nothing per player). */
  function totals() {
    const t = now().getTime();
    const today = dayKey(now());
    let scoresToday = 0;
    for (const [id, b] of Object.entries(db.boards)) if (id.endsWith(':' + today)) scoresToday += Object.keys(b).length;
    return {
      players: Object.keys(db.players).length,
      accounts: Object.keys(db.accounts || {}).length,
      activeSessions7d: Object.values(db.sessions || {}).filter((x) => t - x.last < 7 * 86400000).length,
      onlineMatches: Object.values(db.matches || {}).filter((m) => t - m.at < 3600000).length,
      bluffTables: Object.values(db.bluff || {}).filter((m) => t - m.at < 3600000).length,
      scoresToday,
      leaderboards: Object.keys(db.boards).length,
      savedGames: store.saves?.count?.() ?? 0,
    };
  }
  const isAdmin = (q, headers) => {
    const k = headers?.['x-admin-key'] || q.get('key') || '';
    return !!env.ADMIN_KEY && typeof k === 'string' && k.length === env.ADMIN_KEY.length && sha(k) === sha(env.ADMIN_KEY);
  };

  /**
   * One API request. req = { method, path, query: URLSearchParams, ip,
   * headers (lower-case names), readBody(max) → parsed JSON, verified? }.
   * Returns { status, body }.
   */
  async function route(req) {
    const url = { pathname: req.path, searchParams: req.query };
    const ip = req.ip || 'x';
    const readBody = (_r, max = MAX_BODY) => req.readBody(max);
    const send = (_res, status, body) => ({ status, body });
    const res = null;
    if (req.method === 'OPTIONS') return send(res, 204, {}, origin);
    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return send(res, 200, { ok: true, v: ENGINE_VERSION }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/ghost') {
        const gh = db.ghosts?.[boardId(url.searchParams.get('board'), url.searchParams.get('key'))];
        if (!gh) throw fail(404, 'no ghost yet');
        return send(res, 200, { name: db.players[gh.pid]?.name || 'Top player', score: gh.score, log: gh.log, seed: gh.seed, me: gh.pid === url.searchParams.get('playerId') }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/league') {
        return send(res, 200, leagueView(url.searchParams.get('playerId')), origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/sponsors') {
        // the logos that are paid up right now, by slot (public; nothing private in it)
        const live = db.settings?.sponsorsOn === true ? liveSponsors(db.sponsors, now().getTime()) : {}; // off until the team switches it on
        const out = {};
        for (const [slot, x] of Object.entries(live)) out[slot] = { name: x.name, logo: x.logo, link: x.link, end: x.end };
        return send(res, 200, { sponsors: out, at: now().getTime() }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/sponsor/slots') {
        // for the advertiser form: when is each place free again?
        const t = now().getTime();
        const busyUntil = {};
        for (const x of Object.values(db.sponsors || {})) if (x.end > t) busyUntil[x.slot] = Math.max(busyUntil[x.slot] || 0, x.end);
        return send(res, 200, { busyUntil, at: t }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/sponsors') {
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        const t = now().getTime();
        const list = Object.entries(db.sponsors || {}).map(([id, s]) => ({ id, ...s, status: t < s.start ? 'booked' : t < s.end ? 'live' : 'ended' }));
        return send(res, 200, { on: db.settings?.sponsorsOn === true, sponsors: list, slots: SLOTS }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/inquiries') {
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        return send(res, 200, { inquiries: Object.entries(db.inquiries || {}).map(([id, q]) => ({ id, ...q })).sort((x, y) => y.at - x.at) }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/metrics') {
        // daily tallies for the team (needs ADMIN_KEY); nothing per player is ever stored
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        return send(res, 200, { metrics: db.metrics || {}, totals: totals(), at: now().getTime() }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/export') {
        // full backup for the team: everything except the cloud saves' contents
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        const { saves: _saves, ...rest } = db; // eslint-disable-line no-unused-vars
        return send(res, 200, { exportedAt: now().toISOString(), db: rest, saves: store.saves?.count?.() ?? 0 }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/leaderboard') {
        const board = url.searchParams.get('board');
        if (!BOARDS[board]) throw fail(400, 'unknown board');
        const key = url.searchParams.get('key') || 'all';
        if (!/^[0-9A-Za-z-]{1,12}$/.test(key)) throw fail(400, 'bad key');
        const me = url.searchParams.get('playerId');
        const ranked = ranking(boardId(board, key));
        const entries = ranked.slice(0, TOP_N).map(([pid, e], i) => ({
          rank: i + 1, name: db.players[pid]?.name || 'Mystery Fish', score: e.score, me: pid === me,
        }));
        const myIdx = me ? ranked.findIndex(([pid]) => pid === me) : -1;
        return send(res, 200, {
          board, key, total: ranked.length, entries,
          me: myIdx >= 0 ? { rank: myIdx + 1, score: ranked[myIdx][1].score } : null,
        }, origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/match') {
        const code = url.searchParams.get('code');
        const m = typeof code === 'string' && db.matches?.[code];
        if (!m) throw fail(404, 'No match with that code');
        return send(res, 200, matchView(m, url.searchParams.get('playerId')), origin);
      }
      if (req.method === 'GET' && url.pathname === '/api/bluff') {
        // each seat polls with its private seat key: only its own hand comes back
        return send(res, 200, bluff.get(url.searchParams.get('code'), url.searchParams.get('key'), url.searchParams.get('since')), origin);
      }
      if (req.method !== 'POST') throw fail(404, 'not found');
      if (!limit(ip)) throw fail(429, 'slow down a little');
      if (url.pathname === '/api/league/claim') {
        const body = await readBody(req, 2048);
        const p = auth(body);
        const r = p.leagueResult;
        if (!r || r.claimed) return send(res, 200, { ok: true, shells: 0 }, origin);
        r.claimed = true;
        store.dirty();
        return send(res, 200, { ok: true, shells: r.shells, result: r }, origin);
      }
      if (url.pathname === '/api/event') {
        // anonymous usage counts: an event name and a coarse bucket, tallied per day
        const body = await readBody(req, 512);
        const e = String(body.e || ''), b = String(body.b || '-');
        if (!METRIC_EVENTS.has(e) || !/^[a-z0-9_-]{1,16}$/.test(b)) throw fail(400, 'bad event');
        const day = dayKey(now());
        db.metrics ||= {};
        for (const k of Object.keys(db.metrics)) if (k < dayKey(new Date(now().getTime() - 120 * 86400000))) delete db.metrics[k];
        const d = (db.metrics[day] ||= {});
        const ev = (d[e] ||= {});
        const timed = TIMED_EVENTS.has(e) && Number.isInteger(body.n) && body.n >= 0 && body.n <= 4 * 3600;
        if (TIMED_EVENTS.has(e) && !timed) throw fail(400, 'bad event');
        if (!(timed && body.c === 0)) ev[b] = (ev[b] || 0) + 1;
        if (timed && body.n) { const t = (d[e + 'Secs'] ||= {}); t[b] = (t[b] || 0) + body.n; }
        store.dirty();
        return send(res, 200, { ok: true }, origin);
      }
      const body = await readBody(req, url.pathname === '/api/account/save' ? MAX_SAVE_BYTES + 8192 : MAX_BODY);
      if (url.pathname.startsWith('/api/account/')) return send(res, 200, await accounts.handle(url.pathname.slice(13), body), origin);

      if (url.pathname === '/api/sponsor/inquiry') {
        // a company asks to advertise: stored for the team to follow up (no email is sent from here)
        if (body.hp) return send(res, 200, { ok: true }, origin); // hidden field: only bots fill it
        const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
        const company = str(body.company, 80), contact = str(body.contact, 80), email = str(body.email, 120);
        const phone = str(body.phone, 30), message = str(body.message, 1000);
        const slots = Array.isArray(body.slots) ? [...new Set(body.slots)].filter((x) => SLOT_IDS.includes(x)) : [];
        const days = Math.floor(Number(body.days));
        const website = body.website ? httpsUrl(body.website) : '';
        if (company.length < 2) throw fail(400, 'Please tell us the company name');
        if (contact.length < 2) throw fail(400, 'Please tell us your name');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw fail(400, 'Please enter a valid email');
        if (phone && !/^[0-9+()\-\s]{6,30}$/.test(phone)) throw fail(400, 'Please enter a valid phone number');
        if (!slots.length) throw fail(400, 'Pick at least one place for your logo');
        if (!(days >= 1 && days <= MAX_DAYS)) throw fail(400, `Choose 1 to ${MAX_DAYS} days`);
        if (body.website && !website) throw fail(400, 'Website must start with https://');
        const startWish = typeof body.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.start) ? body.start : '';
        db.inquiries ||= {};
        const entries = Object.entries(db.inquiries);
        if (entries.length >= 500) { entries.sort((x, y) => x[1].at - y[1].at); for (const [k] of entries.slice(0, entries.length - 499)) delete db.inquiries[k]; }
        const id = randomBytes(6).toString('hex');
        const q = quoteMany(slots, days);
        db.inquiries[id] = { at: now().getTime(), status: 'new', company, contact, email, phone, website, message, slots, days, startWish, quote: q.total };
        store.dirty();
        return send(res, 200, { ok: true, quote: q.total }, origin);
      }
      if (url.pathname === '/api/admin/sponsor/toggle') {
        // master switch for showing logos in the game (off by default)
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        if (typeof body.on !== 'boolean') throw fail(400, 'send {"on": true} or {"on": false}');
        (db.settings ||= {}).sponsorsOn = body.on;
        store.dirty();
        return send(res, 200, { ok: true, on: body.on }, origin);
      }
      if (url.pathname === '/api/admin/sponsor' || url.pathname === '/api/admin/sponsor/remove') {
        if (!isAdmin(url.searchParams, req.headers)) throw fail(403, 'team only');
        db.sponsors ||= {};
        if (url.pathname.endsWith('/remove')) {
          delete db.sponsors[body.id];
          store.dirty();
          return send(res, 200, { ok: true }, origin);
        }
        const r = cleanSponsor(body, now().getTime());
        if (r.error) throw fail(400, r.error);
        const c = conflict(db.sponsors, r.sponsor.slot, r.sponsor.start, r.sponsor.end);
        if (c) throw fail(409, `that place is already booked by ${c.name} until ${new Date(c.end).toISOString().slice(0, 10)}`);
        const id = randomBytes(6).toString('hex');
        db.sponsors[id] = r.sponsor;
        // forget bookings that ended more than 90 days ago
        for (const [k, v] of Object.entries(db.sponsors)) if (v.end < now().getTime() - 90 * DAY) delete db.sponsors[k];
        store.dirty();
        return send(res, 200, { ok: true, id, ...r.sponsor }, origin);
      }

      switch (url.pathname) {
        case '/api/register': {
          if (!validName(body.name)) throw fail(400, nameProblem(body.name) || 'invalid name');
          let playerId = typeof body.playerId === 'string' && /^[\w-]{8,64}$/.test(body.playerId) ? body.playerId : randomUUID();
          if (db.players[playerId]) playerId = randomUUID(); // never hand out someone else's id
          const token = randomBytes(24).toString('hex');
          db.players[playerId] = { name: body.name, tokenHash: sha(token), created: now().getTime(), levels: {} };
          store.dirty();
          prune();
          return send(res, 200, { playerId, token }, origin);
        }
        case '/api/rename': {
          const p = auth(body);
          if (!validName(body.name)) throw fail(400, nameProblem(body.name) || 'invalid name');
          p.name = body.name;
          store.dirty();
          return send(res, 200, { ok: true }, origin);
        }
        case '/api/forget': {
          auth(body);
          delete db.players[body.playerId];
          for (const b of Object.values(db.boards)) delete b[body.playerId];
          store.dirty();
          return send(res, 200, { ok: true }, origin);
        }
        case '/api/match':
          return send(res, 200, handleMatch(body), origin);
        case '/api/bluff': {
          const p = auth(body);
          return send(res, 200, bluff.handle({ ...body, name: p.name }), origin);
        }
        case '/api/scores':
          return send(res, 200, await handleScore(body, req.verified), origin);
        default:
          throw fail(404, 'not found');
      }
    } catch (e) {
      if (!e.status) console.error(e);
      return send(res, e.status || 500, { error: e.status ? e.message : 'server error' }, origin);
    }
  }

  /** Node adapter: http.IncomingMessage / ServerResponse. */
  async function handle(req, res, url) {
    const out = await route({
      method: req.method, path: url.pathname, query: url.searchParams, ip: req.socket.remoteAddress || 'x',
      headers: req.headers, readBody: (max) => readNodeBody(req, max),
    });
    sendNode(res, out.status, out.body, origin);
  }

  return { handle, route, origin };
}
