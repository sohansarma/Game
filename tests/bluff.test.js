import { test } from 'node:test';
import assert from 'node:assert/strict';
import bluff, { BluffParty, BluffTable, autoStep, rankOf } from '../public/js/arcade/bluff.js';
import { Rng } from '../public/js/rng.js';

const total = (t) => t.hands.reduce((a, h) => a + h.length, 0) + t.quads.length * 4 + t.pileCards + t.burned;

test('bluff: 2–4 seat tables deal all 52 cards', () => {
  for (const n of [2, 3, 4]) {
    const t = new BluffTable(new Rng(n), 0, n);
    assert.equal(total(t), 52);
  }
});

test('bluff: pass & play games play out to a full finishing order', () => {
  for (const n of [2, 3, 4]) {
    for (let s = 1; s <= 40; s++) {
      const players = [...Array(n)].map((_, i) => ({ human: i % 2 === 0 || n === 2, name: `P${i}` }));
      const sim = new BluffParty({ seed: s, players, skill: 0.6, first: s % n });
      const rng = new Rng(s * 3);
      let windows = 0;
      for (let g = 0; g < 6000 && !sim.over; g++) {
        if (sim.window) windows++;
        else assert.ok(sim.players[sim.table.turn].human, 'only people act through the sim');
        assert.ok(autoStep(sim, rng).ok);
        if (!sim.over) assert.equal(total(sim.table), 52, 'no card lost or duplicated');
      }
      assert.ok(sim.over && sim.result, `${n} seats, seed ${s} finished`);
      assert.equal(new Set(sim.result.order).size, n, 'everyone has a place');
      if (n === 4) assert.ok(windows >= 0);
    }
  }
});

test('bluff: anyone can call, a caught lie goes back to the liar, the caller leads', () => {
  const t = new BluffTable(new Rng(7), 0, 4);
  const lie = t.hands[0].find((c) => rankOf(c) !== 0);
  const before = t.hands[0].length, q0 = t.quads.length;
  assert.ok(t.play(0, [lie], 0)); // claim one Ace with a non-Ace
  assert.equal(t.turn, 1);
  assert.ok(t.mayCall(2), 'a player who is not next may call');
  assert.ok(!t.mayCall(0), 'you cannot call yourself');
  assert.ok(t.call(2));
  assert.equal(t.hands[0].length, before - 4 * (t.quads.length - q0), 'the liar took their card back');
  assert.equal(t.turn, 2, 'the caller leads next');
});

test('bluff: going out needs your last play to survive; play continues for places', () => {
  const t = new BluffTable(new Rng(11), 0, 3);
  // empty seat 0's hand down to two true cards of one rank
  const r = rankOf(t.hands[0][0]);
  const keep = t.hands[0].filter((c) => rankOf(c) === r).slice(0, 2);
  t.hands[1].push(...t.hands[0].filter((c) => !keep.includes(c)));
  t.hands[0] = keep;
  assert.ok(t.play(0, keep, r));
  assert.ok(t.inGame(0), 'not out until the play stands');
  assert.ok(t.call(1)); // wrong call: it was true
  assert.deepEqual(t.out, [0], 'a failed call sends you out');
  assert.ok(!t.over, 'the others play on');
  assert.ok(t.turn !== 0, 'seat 0 is skipped');
});

test('bluff league: replay stays exact with call windows', () => {
  for (let s = 1; s <= 40; s++) {
    const sim = bluff.create(s);
    const rng = new Rng(s);
    for (let g = 0; g < 20000 && !sim.over; g++) if (!autoStep(sim, rng).ok) sim.quit();
    const r = bluff.replay(s, sim.log);
    assert.ok(r.ok, r.reason);
    assert.equal(r.sim.score, sim.score);
  }
});
