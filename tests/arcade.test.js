import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ARCADE, verifyArcade, arcadeSeed } from '../public/js/arcade/index.js';
import { BOARDS, dayKey, ENGINE_VERSION } from '../public/js/modes.js';
import { createServer } from '../server/server.js';
import { Rng } from '../public/js/rng.js';
import { BOTS } from './arcade-bots.js';

/** Timestamps a plausible human would produce for a log (3–7 s between actions). */
function humanTs(log, seed = 1, sim = null) {
  const rng = new Rng(seed * 31 + 7);
  let t = 0, qStart = 0;
  return log.map((a, i) => {
    if (!i) return 0;
    // a real-time game with sparse entries (Pickleball's packed paddle stream): sent on the game clock
    if (sim?.constructor?.name === 'Pickleball' && Array.isArray(a) && Number.isInteger(a[1])) return (t = Math.max(t + 50, Math.round((a[1] * 1000) / 60) + 200 + rng.int(300)));
    if (!sim?.limits || !Array.isArray(a)) return (t += 3000 + rng.int(4000)); // not a quiz
    const limit = sim?.limits[i] || 15;
    if (a[0] === 'v') { t = Math.max(t, qStart) + 50 + rng.int(100); return (qStart = t); } // question shown
    if (a[0] === 'a') { // quiz: answer exactly as late as the clock it claims, then the reveal pause
      t = Math.max(t + 200, qStart + Math.max(1000, (limit - (a[3] || 0)) * 1000 + 300 + rng.int(500)));
      qStart = t + (sim.after?.[i] || 0);
      return t;
    }
    if (a[0] === 't') { t = Math.max(t, qStart + (limit + 1) * 1000 + rng.int(900)); qStart = t + (sim.after?.[i] || 0); return t; }
    if (a[0] === 'f') return (t += 300);
    if (a[0] === 's' && sim?.limits) { t += 3000; return (qStart = t); }
    return (t += 3000 + rng.int(4000));
  });
}

function play(game, seed, botSeed = 1) {
  const sim = game.create(seed);
  const rng = new Rng(botSeed);
  const bot = BOTS[game.id];
  for (let i = 0; i < 200000 && !sim.over; i++) bot(sim, rng);
  if (!sim.over) sim.quit();
  return sim;
}

test('every arcade game has a bot, boards and metadata', () => {
  for (const g of ARCADE) {
    assert.ok(BOTS[g.id], `bot for ${g.id}`);
    assert.ok(BOARDS[g.id] && BOARDS[g.id + 'Daily'], `boards for ${g.id}`);
    for (const k of ['title', 'icon', 'tagline', 'color', 'maxLog', 'shellsPer', 'milestone']) assert.ok(g[k], `${g.id}.${k}`);
  }
});

for (const g of ARCADE) {
  test(`${g.title}: runs end, replay is exact, tampering is rejected`, () => {
    const scores = [];
    for (let seed = 1; seed <= 25; seed++) {
      const sim = play(g, seed, seed * 7);
      assert.ok(sim.over, 'run finished');
      assert.ok(sim.log.length <= g.maxLog, `log within limit (${sim.log.length})`);
      const v = verifyArcade(g.id, 'all', seed, sim.log, humanTs(sim.log, seed, sim));
      assert.ok(v.ok, v.reason);
      assert.equal(v.score, sim.score);
      scores.push(sim.score);
      // wrong seed or garbage actions must not verify to the same score
      const other = verifyArcade(g.id, 'all', seed + 1, sim.log, humanTs(sim.log, seed, sim));
      assert.ok(!other.ok || other.score !== sim.score || sim.score === 0);
    }
    assert.ok(Math.max(...scores) > 0, 'bot scores points');
    assert.equal(verifyArcade(g.id, 'all', 1, [['zz']]).ok, false);
    assert.equal(verifyArcade(g.id, 'all', 1, 'nope').ok, false);
    assert.equal(verifyArcade(g.id, 'all', -5, []).ok, false);
    // a forged log with a far-future tick before the game started must fail fast, not hang
    const t0 = Date.now();
    for (const a of ['f', 'd', 't', 'm', 's']) {
      verifyArcade(g.id, 'all', 1, [[a, 999999999, 'r']]);
      verifyArcade(g.id, 'all', 1, [['s', 0], [a, 999999999, 'r']]);
    }
    assert.ok(Date.now() - t0 < 3000, 'replay of a forged log returns quickly');
    // daily seed ignores the client seed
    assert.equal(arcadeSeed(g.id, true, '2026-11-17', 1), arcadeSeed(g.id, true, '2026-11-17', 999));
  });
}

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'tidepop-arcade-'));
  // runClock off: the test timestamps describe minutes-long human runs sent at once
  ({ server: srv } = createServer({ dataDir: dir, rate: { capacity: 500 }, runClock: false }));
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('server verifies arcade submissions (endless + daily)', async () => {
  const reg = await post('/api/register', { name: 'Swift Orca 21' });
  const me = reg.body;
  const key = dayKey();
  for (const g of ARCADE) {
    const { seed } = (await post('/api/run', { board: g.id, playerId: me.playerId, token: me.token })).body;
    const sim = play(g, seed, 3);
    const forged = await post('/api/scores', { board: g.id, key: 'all', seed, log: sim.log, ts: humanTs(sim.log, 1, sim), score: sim.score + 10, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    assert.equal(forged.status, 422, `${g.id} forged score rejected`);
    const ok = await post('/api/scores', { board: g.id, key: 'all', seed, log: sim.log, ts: humanTs(sim.log, 1, sim), score: sim.score, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    assert.equal(ok.status, 200, `${g.id}: ${ok.body.error}`);
    assert.equal(ok.body.verified, sim.score);
    const daily = play(g, arcadeSeed(g.id, true, key, 0), 5);
    const d = await post('/api/scores', { board: g.id + 'Daily', key, seed: 0, log: daily.log, ts: humanTs(daily.log, 1, daily), v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    assert.equal(d.status, 200, `${g.id} daily: ${d.body.error}`);
    const closed = await post('/api/scores', { board: g.id + 'Daily', key: '2001-01-01', seed: 0, log: daily.log, v: ENGINE_VERSION, playerId: me.playerId, token: me.token });
    assert.equal(closed.status, 422);
  }
});

test('Word Reef rejects solver-speed and metronome runs, and runs without timing', () => {
  const g = ARCADE.find((x) => x.id === 'wordreef');
  const sim = play(g, 99, 3);
  const n = sim.log.length;
  assert.ok(sim.found.length >= 5);
  assert.ok(verifyArcade('wordreef', 'all', 99, sim.log, humanTs(sim.log)).ok, 'human pace passes');
  assert.equal(verifyArcade('wordreef', 'all', 99, sim.log).ok, false, 'no timing');
  assert.equal(verifyArcade('wordreef', 'all', 99, sim.log, sim.log.map((_, i) => i * 50)).ok, false, 'instant solver');
  assert.equal(verifyArcade('wordreef', 'all', 99, sim.log, sim.log.map((_, i) => i * 2500)).ok, false, 'metronome');
  assert.equal(verifyArcade('wordreef', 'all', 99, sim.log, humanTs(sim.log).slice(0, n - 1)).ok, false, 'length mismatch');
});

test('Quiz rejects impossible claimed times and instant answers', () => {
  const g = ARCADE.find((x) => x.id === 'quiz');
  const sim = play(g, 7, 2);
  assert.ok(verifyArcade('quiz', 'all', 7, sim.log, humanTs(sim.log, 3, sim)).ok);
  assert.equal(verifyArcade('quiz', 'all', 7, sim.log, sim.log.map((_, i) => i * 300)).ok, false, 'instant');
  const cheat = sim.log.map((a) => (a[0] === 'a' ? ['a', a[1], a[2], 15] : a));
  const r = verifyArcade('quiz', 'all', 7, cheat, sim.log.map((_, i) => i * 2000));
  assert.equal(r.ok, false);
});

test('shadowtide: a run replayed faster than real time is rejected', () => {
  const g = ARCADE.find((x) => x.id === 'shadowtide');
  const sim = play(g, 777, 2);
  const fast = sim.log.map(() => 0);
  const bad = verifyArcade('shadowtide', 'all', 777, sim.log, fast);
  assert.equal(bad.ok, false);
  const real = sim.log.map((a, i) => (i ? Math.round(((a[0] === 'q' ? a[1] : a[0]) * 1000) / 60) + 50 : 0));
  assert.equal(verifyArcade('shadowtide', 'all', 777, sim.log, real).ok, true);
});
