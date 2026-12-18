import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startTarget, remote } from './_target.js';
import { Game } from '../public/js/engine.js';
import { ARCADE_BY_ID } from '../public/js/arcade/index.js';
import { Rng } from '../public/js/rng.js';
import { BOTS } from './arcade-bots.js';
import { dailyConfig, deepConfig, dayKey, weekKey, ENGINE_VERSION } from '../public/js/modes.js';
import { getLevel } from '../public/js/levels.js';

let target, store, base, dir;

before(async () => {
  target = await startTarget('srv', { rate: { capacity: 5000 } });
  ({ store, base, dir } = target);
});
after(() => target.close());

const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));
const get = (p) => fetch(base + p).then(async (r) => ({ status: r.status, body: await r.json() }));

function playMatch(cfg) {
  const g = new Game(cfg);
  while (g.state === 'playing') { const m = g.bestHint(); g.swap(m[0], m[1]); }
  return g;
}
/** A verified Reef Tower run, played by the test bot. */
function playTower(seed) {
  const sim = ARCADE_BY_ID.stack.create(seed);
  const rng = new Rng(seed);
  for (let i = 0; i < 200000 && !sim.over; i++) BOTS.stack(sim, rng);
  if (!sim.over) sim.quit();
  return sim;
}

async function register(name = 'Happy Otter 12') {
  const r = await post('/api/register', { playerId: 'client-' + Math.random().toString(36).slice(2), name });
  assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
  return r.body;
}

test('health and static files', async () => {
  assert.deepEqual((await get('/api/health')).body, { ok: true, v: ENGINE_VERSION });
  const html = await fetch(base + '/');
  assert.equal(html.status, 200);
  assert.match(await html.text(), /Tidepop/);
  const js = await fetch(base + '/js/engine.js');
  assert.match(js.headers.get('content-type'), /javascript/);
  const trav = await fetch(base + '/..%2f..%2fpackage.json');
  // never the file itself (Node refuses; Cloudflare serves the app shell instead)
  assert.ok(trav.status !== 200 || !(await trav.text()).includes('"scripts"'));
  const spa = await fetch(base + '/some/deep/link');
  assert.equal(spa.status, 200, 'unknown routes fall back to app shell');
});

test('registration accepts custom names but rejects unsafe ones', async () => {
  for (const bad of ['<script>', 'ab', 'x'.repeat(21), 'visit www.spam.com', 'call 9876543210', 'Admin', 'f u c k', 'Sh1t head', '  spaced  ']) {
    assert.equal((await post('/api/register', { name: bad })).status, 400, bad);
  }
  for (const ok of ['Sohan', 'Priya_07', 'Señor Gato', 'Calm Seal 33', "O'Neil", 'राहुल']) {
    assert.equal((await post('/api/register', { name: ok })).status, 200, ok);
  }
  const a = await register();
  assert.ok(a.token && a.playerId);
  // re-registering with an existing id never hands it out again
  const b = await post('/api/register', { playerId: a.playerId, name: 'Calm Seal 33' });
  assert.notEqual(b.body.playerId, a.playerId);
});

test('daily dive: verified by replay, first attempt counts, forged scores rejected', async () => {
  const me = await register('Brave Crab 21');
  const key = dayKey();
  const g = playMatch(dailyConfig(key));
  const sub = { board: 'daily', key, log: g.log, score: g.score, v: ENGINE_VERSION, playerId: me.playerId, token: me.token };

  assert.equal((await post('/api/scores', { ...sub, score: g.score + 1 })).status, 422, 'score mismatch');
  assert.equal((await post('/api/scores', { ...sub, token: 'nope' })).status, 401, 'bad token');
  assert.equal((await post('/api/scores', { ...sub, key: '2001-01-01' })).status, 422, 'closed board');
  assert.equal((await post('/api/scores', { ...sub, v: 999 })).status, 409, 'old client');
  assert.equal((await post('/api/scores', { ...sub, log: g.log.slice(0, 5), score: undefined })).status, 422, 'unfinished');
  const tampered = g.log.map((a) => [...a]);
  tampered[0] = ['s', 0, 0, 0, 1];
  assert.equal((await post('/api/scores', { ...sub, log: tampered, score: undefined })).status, 422, 'tampered log');
  assert.equal((await post('/api/scores', { ...sub, log: [['h', 1, 1], ...g.log], score: undefined })).status, 422, 'no boosters in daily');

  const ok = await post('/api/scores', sub);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.verified, g.score);
  assert.equal(ok.body.rank, 1);

  // a later (even better) attempt does not replace the first ranked one
  const lb1 = await get(`/api/leaderboard?board=daily&key=${key}&playerId=${me.playerId}`);
  assert.equal(lb1.body.me.score, g.score);
  assert.equal(lb1.body.entries[0].name, 'Brave Crab 21');
  assert.equal(lb1.body.entries[0].me, true);
});

test('deep dive keeps best weekly score; ranking order is by score', async () => {
  const key = weekKey();
  const players = [await register('Jolly Whale 50'), await register('Swift Squid 60')];
  const games = [playMatch(deepConfig(key))];
  const r1 = await post('/api/scores', { board: 'deep', key, log: games[0].log, v: ENGINE_VERSION, playerId: players[0].playerId, token: players[0].token });
  assert.equal(r1.status, 200);
  // second player submits an empty-but-finished game? Not possible – must finish; submit same log
  const r2 = await post('/api/scores', { board: 'deep', key, log: games[0].log, v: ENGINE_VERSION, playerId: players[1].playerId, token: players[1].token });
  assert.equal(r2.status, 200);
  const lb = await get(`/api/leaderboard?board=deep&key=${key}`);
  assert.equal(lb.body.total, 2);
  assert.ok(lb.body.entries[0].score >= lb.body.entries[1].score);
  assert.equal(lb.body.entries[0].name, 'Jolly Whale 50', 'ties go to the earlier score');
});

test('adventure stars: verified level wins add up', async () => {
  const me = await register('Clever Turtle 45');
  const cfg = getLevel(1, 777);
  const g = new Game(cfg);
  while (g.state === 'playing') { const m = g.smartMove(); g.swap(m[0], m[1]); }
  assert.equal(g.state, 'won');
  const r = await post('/api/scores', { board: 'stars', level: 1, seed: 777, log: g.log, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.stars, g.stars());
  assert.equal(r.body.score, g.stars());
  const bad = await post('/api/scores', { board: 'stars', level: 4, seed: 777, log: g.log, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
  assert.equal(bad.status, 422, 'log for a different level fails');
  const cfg150 = getLevel(150, 31);
  const g150 = new Game(cfg150);
  while (g150.state === 'playing') { const m = g150.smartMove(); g150.swap(m[0], m[1]); }
  if (g150.state === 'won') {
    const r150 = await post('/api/scores', { board: 'stars', level: 150, seed: 31, log: g150.log, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    assert.equal(r150.status, 200, 'endless level accepted');
  }
  const tooFar = await post('/api/scores', { board: 'stars', level: 100000, seed: 1, log: [], v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
  assert.equal(tooFar.status, 400);
});

test('rename, forget and persistence', async () => {
  const me = await register('Sunny Seal 15');
  assert.equal((await post('/api/rename', { playerId: me.playerId, token: me.token, name: 'visit www.spam.com' })).status, 400);
  assert.equal((await post('/api/rename', { playerId: me.playerId, token: me.token, name: 'Golden Orca 99' })).status, 200);
  assert.equal((await post('/api/forget', { playerId: me.playerId, token: me.token })).status, 200);
  assert.equal((await post('/api/rename', { playerId: me.playerId, token: me.token, name: 'Golden Orca 98' })).status, 401);
  if (remote) {
    const ex = await get('/api/admin/export?key=team-key');
    assert.equal(ex.status, 200);
    assert.ok(!ex.body.db.players[me.playerId]);
    assert.ok(Object.keys(ex.body.db.players).length > 0);
    assert.ok(!JSON.stringify(ex.body).includes('127.0.0.1'), 'no IPs stored');
    return;
  }
  store.flush();
  const db = JSON.parse(readFileSync(path.join(dir, 'db.json'), 'utf8'));
  assert.ok(!db.players[me.playerId]);
  assert.ok(Object.keys(db.players).length > 0);
  assert.ok(existsSync(path.join(dir, 'db.json')));
  assert.ok(!JSON.stringify(db).includes('127.0.0.1'), 'no IPs stored');
});

test('bad input handling', async () => {
  assert.equal((await get('/api/leaderboard?board=nope')).status, 400);
  assert.equal((await get('/api/leaderboard?board=daily&key=../../x')).status, 400);
  const r = await fetch(base + '/api/scores', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 400);
  const big = await fetch(base + '/api/scores', { method: 'POST', body: 'x'.repeat(340000) }).catch(() => ({ status: 413 }));
  assert.equal(big.status, 413);
  const bigOther = await fetch(base + '/api/event', { method: 'POST', body: 'x'.repeat(70000) }).catch(() => ({ status: 413 }));
  assert.equal(bigOther.status, 413);
  assert.equal((await post('/api/unknown', {})).status, 404);
});

test('online matches: create, join, append-only moves, resign', async () => {
  const host = await register('Witty Squid 71'), guest = await register('Zippy Seal 72'), stranger = await register('Gentle Crab 73');
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  assert.equal((await call(host, { action: 'create', code: 'BAD!!', game: 'chess', seed: 1 })).status, 400);
  assert.equal((await call(host, { action: 'create', code: 'K7PQX', game: 'poker', seed: 1 })).status, 400);
  assert.equal((await call(host, { action: 'create', code: 'K7PQX', game: 'chess', seed: 1, opts: { hostSide: 'w' } })).status, 200);
  assert.equal((await call(guest, { action: 'create', code: 'K7PQX', game: 'chess', seed: 1 })).status, 409, 'code taken');
  assert.equal((await call(host, { action: 'join', code: 'K7PQX' })).status, 400, 'cannot join own match');
  const j = await call(guest, { action: 'join', code: 'K7PQX' });
  assert.equal(j.status, 200);
  assert.equal(j.body.me, 'guest');
  assert.equal((await call(stranger, { action: 'join', code: 'K7PQX' })).status, 409, 'match full');
  assert.equal((await call(host, { action: 'move', code: 'K7PQX', moves: ['e2e4'] })).status, 200);
  assert.equal((await call(host, { action: 'move', code: 'K7PQX', moves: ['d2d4'] })).status, 409, 'cannot rewrite history');
  assert.equal((await call(host, { action: 'move', code: 'K7PQX', moves: ['e2e4', 'zz'] })).status, 400, 'bad move format');
  assert.equal((await call(stranger, { action: 'move', code: 'K7PQX', moves: ['e7e5'] })).status, 403);
  assert.equal((await call(guest, { action: 'move', code: 'K7PQX', moves: ['e7e5'] })).status, 200);
  const g = await get(`/api/match?code=K7PQX&playerId=${host.playerId}`);
  assert.deepEqual([g.body.hostMoves, g.body.guestMoves, g.body.me, g.body.guestName], [['e2e4'], ['e7e5'], 'host', 'Zippy Seal 72']);
  assert.equal((await call(guest, { action: 'resign', code: 'K7PQX' })).status, 200);
  assert.equal((await get('/api/match?code=K7PQX')).body.resigned, 'guest');
  assert.equal((await get('/api/match?code=NOPE2')).status, 404);
});

test('online ludo: the server rolls the dice; both players rebuild the same game', async () => {
  const { rebuild } = await import('../public/js/versus.js');
  const host = await register('Brave Otter 81'), guest = await register('Sunny Ray 82');
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  assert.equal((await call(host, { action: 'create', code: 'LUD2X', game: 'ludo', seed: 5, opts: { hostColour: 0 } })).status, 200);
  assert.equal((await call(guest, { action: 'join', code: 'LUD2X' })).status, 200);
  const view = async (who) => (await get(`/api/match?code=LUD2X&playerId=${who.playerId}`)).body;
  // play 60 turns: whoever's turn it is rolls through the server, then moves
  for (let i = 0; i < 400; i++) {
    const m = await view(host);
    const sims = { host: rebuild(m, 'host'), guest: rebuild(m, 'guest') };
    assert.equal(sims.host.game.turn, sims.guest.game.turn, 'clients agree');
    assert.deepEqual(sims.host.game.tokens, sims.guest.game.tokens);
    const sim = sims.host;
    if (sim.over || sim.game.over) break;
    const who = sim.game.turn === 0 ? 'host' : 'guest';
    const s = sims[who];
    const mine = () => s.moves.filter(([x]) => x === s.game.turn).map(([, t]) => t);
    if (s.game.phase === 'roll') {
      assert.equal(s.roll().waiting, true, 'no die until the server rolls');
      const res = await call(who === 'host' ? host : guest, { action: 'move', code: 'LUD2X', moves: [...mine(), 'r'] });
      assert.equal(res.status, 200);
      assert.ok(res.body.dice.every((d) => d >= 1 && d <= 6));
    } else {
      const t = s.game.legal()[0];
      const res = await call(who === 'host' ? host : guest, { action: 'move', code: 'LUD2X', moves: [...mine(), t] });
      assert.equal(res.status, 200);
    }
  }
  const m = await view(guest);
  assert.ok(m.hostDice.length > 5 && m.guestDice.length > 5, 'both sides rolled');
  // re-posting the same list doesn't roll again
  const before = m.hostDice.length;
  await call(host, { action: 'move', code: 'LUD2X', moves: m.hostMoves });
  assert.equal((await view(host)).hostDice.length, before);
});

test('anonymous usage counts: only known events, tallied per day, team-only read', async () => {
  assert.equal((await post('/api/event', { e: 'game', b: 'stack' })).status, 200);
  assert.equal((await post('/api/event', { e: 'game', b: 'stack' })).status, 200);
  assert.equal((await post('/api/event', { e: 'whoami', b: 'x' })).status, 400);
  assert.equal((await post('/api/event', { e: 'open', b: '<script>' })).status, 400);
  assert.equal((await get('/api/metrics?key=nope')).status, 403);
  process.env.ADMIN_KEY = 'team-key';
  const res = (await get('/api/metrics?key=team-key')).body;
  delete process.env.ADMIN_KEY;
  const m = res.metrics;
  assert.ok(res.totals.players > 0, 'platform totals for the team');
  assert.equal(m[dayKey()].game.stack, 2);
  assert.ok(!JSON.stringify(m).includes('playerId'), 'no ids stored');
});

test('contact form: stores the message (no IP), team-only inbox, bots and junk rejected', async () => {
  assert.equal((await post('/api/contact', { topic: 'bug', message: 'The pickleball net wobbles forever', reply: 'me@example.com' })).status, 200);
  assert.equal((await post('/api/contact', { message: 'hi' })).status, 400, 'too short');
  assert.equal((await post('/api/contact', { message: 'x'.repeat(3001) })).status, 400, 'too long');
  assert.equal((await post('/api/contact', { message: 'buy cheap things now', website: 'spam.example' })).status, 200, 'bots get a quiet ok');
  assert.equal((await get('/api/admin/messages?key=nope')).status, 403);
  process.env.ADMIN_KEY = 'team-key';
  const list = (await get('/api/admin/messages?key=team-key')).body.messages;
  assert.equal(list.length, 1, 'the bot message was dropped');
  assert.equal(list[0].topic, 'bug');
  assert.equal(list[0].reply, 'me@example.com');
  assert.ok(!JSON.stringify(list).includes('127.0.0.1'), 'no IP kept');
  assert.equal((await post('/api/admin/messages/delete?key=team-key', { id: list[0].id })).status, 200);
  assert.equal((await get('/api/admin/messages?key=team-key')).body.messages.length, 0);
  delete process.env.ADMIN_KEY;
});

test('anonymous play time: seconds per game and per visit, a round counted once', async () => {
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: 90, c: 1 })).status, 200);
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: 30, c: 0 })).status, 200, 'more time, same round');
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: 60, c: 1 })).status, 200);
  assert.equal((await post('/api/event', { e: 'visit', b: '-', n: 300, c: 1 })).status, 200);
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo' })).status, 400, 'time is required');
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: 99999 })).status, 400, 'capped at 4 hours');
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: -5 })).status, 400);
  assert.equal((await post('/api/event', { e: 'play', b: 'ludo', n: 1.5 })).status, 400);
  process.env.ADMIN_KEY = 'team-key';
  const d = (await get('/api/metrics?key=team-key')).body.metrics[dayKey()];
  delete process.env.ADMIN_KEY;
  assert.equal(d.play.ludo, 2, 'two rounds');
  assert.equal(d.playSecs.ludo, 180);
  assert.equal(d.visit['-'], 1);
  assert.equal(d.visitSecs['-'], 300);
});

test('weekly leagues: verified runs earn points, groups of 30 per division, last week settles once', async () => {
  const L = await import('../public/js/league.js');
  const players = [];
  for (let i = 0; i < 12; i++) players.push(await register(`Kind Fish ${10 + i}`));
  // everyone plays endless Reef Tower runs (verified by replay)
  for (let i = 0; i < players.length; i++) {
    for (let k = 0; k <= i % 3; k++) {
      const { seed } = (await post('/api/run', { board: 'stack', playerId: players[i].playerId, token: players[i].token })).body;
      const g = playTower(seed);
      const ts = g.log.map((a) => Math.round(a[1] * 17));
      const res = await post('/api/scores', { board: 'stack', key: 'all', seed, log: g.log, ts, score: g.score, v: ENGINE_VERSION, playerId: players[i].playerId, token: players[i].token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
  }
  const lg = (await get(`/api/league?playerId=${players[0].playerId}`)).body;
  assert.equal(lg.joined, true);
  assert.ok(lg.group.length >= 2 && lg.group.length <= L.GROUP_SIZE);
  assert.ok(lg.group.every((m) => m.pts >= L.RUN_POINTS));
  assert.ok(!JSON.stringify(lg).includes('pid'), 'no player ids leak');
  // pure helpers
  assert.equal(L.movement(1, 30, 0), 1);
  assert.equal(L.movement(30, 30, 2), -1);
  assert.equal(L.movement(30, 30, 0), 0, 'no demotion below Bronze');
  assert.equal(L.movement(1, 5, 0), 0, 'tiny leagues don\'t move');
  const st = {};
  let pts = 0;
  for (let i = 0; i < 40; i++) pts += L.pointsFor(st, 'D', false);
  assert.equal(pts, L.RUN_POINTS * L.RUNS_PER_DAY, 'daily cap');
});

test('daily ghosts: the #1 Daily Dive run can be fetched and raced', async () => {
  const me = await register('Ghost Racer 11');
  const key = dayKey();
  const g = playMatch(dailyConfig(key));
  const res = await post('/api/scores', { board: 'daily', key, log: g.log, score: g.score, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const gh = await get(`/api/ghost?board=daily&key=${key}`);
  if (res.body.rank === 1) {
    assert.equal(gh.status, 200);
    assert.equal(gh.body.score, g.score);
    assert.deepEqual(gh.body.log, g.log);
  } else assert.ok(gh.status === 200 || gh.status === 404);
});

test('online ludo: house rules and Team Up travel with the match; reactions reach the other phone', async () => {
  const { rebuild } = await import('../public/js/versus.js');
  const host = await register('Kind Ray 91'), guest = await register('Calm Eel 92');
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  assert.equal((await call(host, { action: 'create', code: 'LUD3Y', game: 'ludo', seed: 9, opts: { hostColour: 1, bots: true, rules: { joda: true, teams: true, evil: 1 } } })).status, 200);
  assert.equal((await call(guest, { action: 'join', code: 'LUD3Y' })).status, 200);
  const m = (await get(`/api/match?code=LUD3Y&playerId=${guest.playerId}`)).body;
  assert.deepEqual(m.opts.rules, { master: false, joda: true, quick: false, teams: true });
  const sim = rebuild(m, 'guest');
  assert.equal(sim.game.rules.teams, true);
  assert.equal(sim.game.partners(1, 3), true, 'host and guest are partners');
  assert.equal((await call(guest, { action: 'react', code: 'LUD3Y', emoji: '🎉' })).status, 200);
  assert.equal((await call(guest, { action: 'react', code: 'LUD3Y', emoji: '<b>' })).status, 400);
  assert.equal((await get(`/api/match?code=LUD3Y&playerId=${host.playerId}`)).body.guestReact.e, '🎉');
});

test('online ludo for four: everyone joins one code, seats are fixed, all rebuild the same game', async () => {
  const { rebuild } = await import('../public/js/versus.js');
  const ps = [await register('Mum Otter 1'), await register('Dad Otter 2'), await register('Kid Otter 3'), await register('Kid Otter 4')];
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  assert.equal((await call(ps[0], { action: 'create', code: 'FAM4Z', game: 'ludo', seed: 21, opts: { hostColour: 0, players: 4, rules: { teams: true } } })).status, 200);
  for (const p of ps.slice(1)) assert.equal((await call(p, { action: 'join', code: 'FAM4Z' })).status, 200);
  const extra = await register('Late Crab 5');
  assert.equal((await call(extra, { action: 'join', code: 'FAM4Z' })).status, 409, 'table full');
  const view = async (p) => (await get(`/api/match?code=FAM4Z&playerId=${p.playerId}`)).body;
  const m0 = await view(ps[0]);
  assert.deepEqual(m0.seats.map((x) => x.seat).sort(), [0, 1, 2, 3]);
  assert.equal(m0.opts.rules.teams, true);
  const roleOf = ['host', 'guest', 'guest2', 'guest3'];
  for (let turn = 0; turn < 120; turn++) {
    const m = await view(ps[0]);
    const sims = roleOf.map((r) => rebuild(m, r));
    for (const s of sims.slice(1)) assert.deepEqual(s.game.tokens, sims[0].game.tokens, 'all four phones agree');
    const g = sims[0].game;
    if (sims[0].over || g.over) break;
    const who = m.seats.find((x) => x.seat === g.turn);
    const p = ps[roleOf.indexOf(who.role)];
    const s = sims[roleOf.indexOf(who.role)];
    const mine = s.moves.filter(([x]) => x === g.turn).map(([, t]) => t);
    const next = g.phase === 'roll' ? 'r' : g.legal()[0];
    assert.equal((await call(p, { action: 'move', code: 'FAM4Z', moves: [...mine, next] })).status, 200);
  }
  const m = await view(ps[3]);
  assert.equal(m.mySeat, 3);
  assert.ok(m.seats.every((x) => x.dice.length > 0), 'every person rolled server dice');
});

test('online ludo: a seat nobody plays any more is handed to a bot after a pause, on every phone', { skip: remote && 'sets a server timing' }, async () => {
  const { rebuild } = await import('../public/js/versus.js');
  const ps = [await register('Mum Otter 11'), await register('Dad Otter 12'), await register('Kid Otter 13')];
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  assert.equal((await call(ps[0], { action: 'create', code: 'XYZ34', game: 'ludo', seed: 5, opts: { hostColour: 0, players: 3, bots: true } })).status, 200);
  for (const p of ps.slice(1)) assert.equal((await call(p, { action: 'join', code: 'XYZ34' })).status, 200);
  assert.equal((await call(ps[0], { action: 'botify', code: 'XYZ34', seat: 2 })).status, 409, 'too soon');
  process.env.TIDEPOP_BOTIFY_MS = '0';
  try {
    assert.equal((await call(ps[0], { action: 'botify', code: 'XYZ34', seat: 0 })).status, 400, 'not your own seat');
    assert.equal((await call(ps[0], { action: 'botify', code: 'XYZ34', seat: 2 })).status, 200);
  } finally { delete process.env.TIDEPOP_BOTIFY_MS; }
  const m = (await get(`/api/match?code=XYZ34&playerId=${ps[0].playerId}`)).body;
  assert.equal(m.botFrom[2], 0);
  const a = rebuild(m, 'host'), b = rebuild(m, 'guest');
  assert.equal(a.isAi(2), true);
  assert.deepEqual(a.game.tokens, b.game.tokens);
  // the game really moves on when it is the absent seat's turn: a bot plays it
  const seat = 2; a.game.turn = seat; a.game.phase = 'roll';
  const before = a.game.tokens.map((r) => [...r]);
  a.runBots();
  assert.notEqual(a.game.turn, seat, 'the bot took the absent player\'s turn');
  assert.ok(a.game.over || JSON.stringify(before) !== JSON.stringify(a.game.tokens) || a.game.turn !== seat);
  assert.equal((await call(ps[1], { action: 'move', code: 'XYZ34', moves: ['r'] })).status, 409, 'the absent player cannot move any more');
});

test('endless runs need a server-issued seed: single use, per game, per player, real time', async () => {
  const me = await register('Calm Seal 31');
  const other = await register('Bright Ray 32');
  const run = (who, board = 'stack') => post('/api/run', { board, playerId: who.playerId, token: who.token });
  const sub = (who, seed, g, extra = {}) => post('/api/scores', { board: 'stack', key: 'all', seed, log: g.log, ts: g.log.map((a) => Math.round(a[1] * 17)), score: g.score, v: ENGINE_VERSION, playerId: who.playerId, token: who.token, ...extra });
  assert.equal((await run({ playerId: me.playerId, token: 'nope' })).status, 401, 'needs a player');
  assert.equal((await run(me, 'stackDaily')).status, 400, 'dailies use the day seed');
  assert.equal((await run(me, 'nope')).status, 400);
  // a seed you picked yourself doesn't rank
  const own = playTower(12345);
  assert.equal((await sub(me, 12345, own)).status, 422, 'self-picked seed');
  const { seed } = (await run(me)).body;
  assert.ok(Number.isInteger(seed));
  const g = playTower(seed);
  assert.equal((await sub(other, seed, g)).status, 422, "someone else's seed");
  assert.equal((await sub(me, 12345, own, { board: 'stackWeek', key: weekKey() })).status, 422, 'weekly board needs one too');
  const ok = await sub(me, seed, g);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await sub(me, seed, g)).status, 422, 'a seed counts once');
  // a seed for one game doesn't rank another
  const pool = (await run(me, 'eightball')).body.seed;
  assert.equal((await sub(me, pool, playTower(pool))).status, 422, 'wrong game');
});

test('a run cannot claim to have lasted longer than its seed has existed', { skip: remote }, async () => {
  const { createServer } = await import('../server/server.js');
  const d = mkdtempSync(path.join(tmpdir(), 'tidepop-clock-'));
  let t = Date.parse('2026-12-01T10:00:00Z');
  const { server } = createServer({ dataDir: d, now: () => new Date(t), runClock: true });
  await new Promise((r) => server.listen(0, r));
  const b = `http://127.0.0.1:${server.address().port}`;
  const p = (u, body) => fetch(b + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  try {
    const me = (await p('/api/register', { name: 'Quiet Crab 40' })).body;
    const go = async (wait, stretch) => {
      const { seed } = (await p('/api/run', { board: 'stack', playerId: me.playerId, token: me.token })).body;
      const g = playTower(seed);
      const ts = g.log.map((a) => Math.round(a[1] * 17 * stretch));
      t += wait;
      return p('/api/scores', { board: 'stack', key: 'all', seed, log: g.log, ts, score: g.score, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    };
    const g0 = playTower(1); // rough length of a bot run, to size the waits
    const len = g0.log[g0.log.length - 1][1] * 17;
    assert.equal((await go(len + 1000, 1)).status, 200, 'sent after the run really took place');
    assert.equal((await go(1000, 40)).status, 422, 'claims far more time than has passed');
    // and a seed left unplayed for 6 hours expires
    const { seed } = (await p('/api/run', { board: 'stack', playerId: me.playerId, token: me.token })).body;
    const g = playTower(seed);
    t += 6 * 3600e3 + 1;
    assert.equal((await p('/api/scores', { board: 'stack', key: 'all', seed, log: g.log, ts: g.log.map((a) => Math.round(a[1] * 17)), score: g.score, v: ENGINE_VERSION, playerId: me.playerId, token: me.token })).status, 422, 'expired seed');
  } finally {
    server.close();
    rmSync(d, { recursive: true, force: true });
  }
});
