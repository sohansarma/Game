// Online Reef Pool and Word Reef race: two phones, each writing only its own
// moves, must end up with the same table / the same view of each other's dive.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PoolVersus, poolRebuild, botShot, botPlace } from '../public/js/arcade/eightball.js';
import { WordReef, useDict } from '../public/js/arcade/wordreef.js';
import DICT from '../public/js/arcade/wordreef-dict.js';
import { Rng } from '../public/js/rng.js';
import { startTarget } from './_target.js';

/** One phone's turn, chosen by a bot: place the cue ball if needed, then shoot. */
function takeTurn(sim, rng) {
  const r = sim.rack;
  if (r.inHand) {
    let p = botPlace(r, 0, rng);
    for (let i = 0; !sim.place(p.x, p.y) && i < 80; i++) p = { x: 60 + rng.int(880), y: (r.breakShot ? 1560 : 60) + rng.int(r.breakShot ? 380 : 1880) };
  }
  const s = botShot(r, 0, 0.7, rng);
  assert.ok(sim.shoot(s.dx, s.dy, s.power, s.sx, s.sy), 'legal shot');
}

test('online pool: both phones see the same table after every shot, and a rebuild matches', () => {
  const seed = 123456789;
  const host = new PoolVersus({ seed, me: 'host', raceTo: 2, names: { them: 'Guest' } });
  const guest = new PoolVersus({ seed, me: 'guest', raceTo: 2, names: { them: 'Host' } });
  const rng = new Rng(7);
  assert.equal(host.rack.turn, 0, 'the host breaks rack 1');
  assert.equal(guest.rack.turn, 1);
  for (let guard = 0; guard < 600 && !host.over; guard++) {
    const [me, them] = host.myTurn ? [host, guest] : [guest, host];
    takeTurn(me, rng);
    them.applyTheirs(me.mine);
    const a = host.rack.table.balls.map((b) => [b.x, b.y, b.on]), b = guest.rack.table.balls.map((x) => [x.x, x.y, x.on]);
    assert.deepEqual(a, b, 'same balls on both phones');
    assert.deepEqual(host.wins, guest.wins.slice().reverse(), 'same rack score');
    assert.equal(host.rack.turn, 1 - guest.rack.turn, 'exactly one of them is to shoot');
  }
  assert.ok(host.over && guest.over, 'the match finished');
  assert.equal(Math.max(...host.wins), 2);
  assert.equal(host.result.winner, 1 - guest.result.winner);
  // a phone that reopens the match rebuilds the same result from the two lists
  const match = { seed, opts: { raceTo: 2 }, hostMoves: host.mine, guestMoves: guest.mine };
  const again = poolRebuild(match, 'guest');
  assert.ok(again.over);
  assert.deepEqual(again.wins, guest.wins);
});

test('online pool: moving the ball in hand again replaces an unsent placement only', () => {
  const sim = new PoolVersus({ seed: 5, me: 'host' });
  assert.ok(sim.place(500, 1700));
  assert.ok(sim.place(520, 1700));
  assert.deepEqual(sim.mine, [['h', 520, 1700]]);
  sim.pushedLen = 1;
  assert.ok(sim.place(540, 1700));
  assert.equal(sim.mine.length, 2, 'what the server has is never rewritten');
  assert.equal(sim.place(500, 100), false, 'behind the line on the break');
  assert.equal(sim.applyTheirs([['s', 0, -10000, 900, 0, 0]]), 0, "the friend can't shoot on my turn");
});

test('online word race: the friend\'s dive replays from their moves', () => {
  useDict(DICT);
  const a = new WordReef(42), mirror = new WordReef(42);
  for (let i = 0; i < 20 && !a.over; i++) {
    const w = a.findWord(3, 5);
    if (!w) { a.shuffle(); continue; }
    assert.ok(a.play(w.path).ok);
  }
  for (const m of a.log.slice(1)) assert.ok(m[0] === 'w' ? mirror.play(m[1]).ok : mirror.shuffle().ok);
  assert.equal(mirror.score, a.score);
  assert.equal(mirror.over, a.over);
});

let target;
before(async () => { target = await startTarget('race', { rate: { capacity: 5000 } }); });
after(() => target.close());

test('server: pool and word race matches accept only well-formed, append-only moves', async () => {
  const post = (p, body) => fetch(target.base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const reg = async (name) => { const r = await post('/api/register', { playerId: 'client-' + Math.random().toString(36).slice(2), name }); return { playerId: r.body.playerId, token: r.body.token }; };
  const host = await reg('Calm Turtle 11'), guest = await reg('Quick Eel 12');
  const call = (who, body) => post('/api/match', { ...body, playerId: who.playerId, token: who.token });
  const c = await call(host, { action: 'create', code: 'PXXL2', game: 'eightball', seed: 9, opts: { raceTo: 7 } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const j = await call(guest, { action: 'join', code: 'PXXL2' });
  assert.equal(j.status, 200);
  assert.equal(j.body.opts.raceTo, 3, 'odd race lengths fall back to 3');
  const shot = [['h', 500, 1700], ['s', 0, -10000, 900, 0, 0]];
  assert.equal((await call(host, { action: 'move', code: 'PXXL2', moves: shot })).status, 200);
  assert.equal((await call(host, { action: 'move', code: 'PXXL2', moves: [...shot, ['s', 1, 2, 3, 4, 5]] })).status, 200, 'extending is fine');
  assert.equal((await call(host, { action: 'move', code: 'PXXL2', moves: [['h', 400, 1700]] })).status, 409, 'no rewriting');
  assert.equal((await call(guest, { action: 'move', code: 'PXXL2', moves: [['s', 'x']] })).status, 400, 'bad shot');
  assert.equal((await call(host, { action: 'create', code: 'WXRD3', game: 'wordreef', seed: 9 })).status, 200);
  assert.equal((await call(guest, { action: 'join', code: 'WXRD3' })).status, 200);
  assert.equal((await call(guest, { action: 'move', code: 'WXRD3', moves: [['w', [0, 1, 2]], ['s']] })).status, 200);
  assert.equal((await call(guest, { action: 'move', code: 'WXRD3', moves: [['w', [0, 1, 99]]] })).status, 400, 'off the board');
  const g = (await fetch(`${target.base}/api/match?code=WXRD3&playerId=${host.playerId}`).then((r) => r.json()));
  assert.deepEqual(g.guestMoves, [['w', [0, 1, 2]], ['s']]);
});
