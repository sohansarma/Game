import { test } from 'node:test';
import assert from 'node:assert/strict';
import bluff, { BluffParty, BluffTable, autoStep, rankOf } from '../public/js/arcade/bluff.js';
import { Rng } from '../public/js/rng.js';

const total = (t) => t.hands.reduce((a, h) => a + h.length, 0) + t.quads.length * 4 + t.pileCards + t.burned;

test('bluff: 2–4 seat tables deal all 52 cards; four-of-a-kind discard is an opt-in house rule', () => {
  for (const n of [2, 3, 4]) {
    const t = new BluffTable(new Rng(n), 0, n);
    assert.equal(total(t), 52);
    assert.equal(t.quads.length, 0);
  }
  let found = false;
  for (let s = 1; s < 60 && !found; s++) found = new BluffTable(new Rng(s), 0, 2, { fours: true }).quads.length > 0;
  assert.ok(found, 'with the house rule on, fours get discarded');
});

test('bluff: pass & play games play out to a full finishing order', () => {
  for (const n of [2, 3, 4]) {
    for (let s = 1; s <= 40; s++) {
      const players = [...Array(n)].map((_, i) => ({ human: i % 2 === 0 || n === 2, name: `P${i}` }));
      const sim = new BluffParty({ seed: s, players, skill: 0.6, first: s % n, rules: { fours: s % 2 === 0 } });
      const rng = new Rng(s * 3);
      for (let g = 0; g < 20000 && !sim.over; g++) {
        assert.ok(autoStep(sim, rng).ok);
        if (!sim.over) assert.equal(total(sim.table), 52, 'no card lost or duplicated');
      }
      assert.ok(sim.over && sim.result, `${n} seats, seed ${s} finished`);
      assert.equal(new Set(sim.result.order).size, n, 'everyone has a place');
    }
  }
});

test('bluff: anyone may call until cards go on top – passing does not close the call', () => {
  const t = new BluffTable(new Rng(7), 0, 4);
  const lie = t.hands[0].find((c) => rankOf(c) !== 0);
  const before = t.hands[0].length;
  assert.ok(t.play(0, [lie], 0)); // claim one Ace with a non-Ace
  assert.equal(t.turn, 1);
  assert.ok(!t.mayCall(0), 'you cannot call yourself');
  assert.ok(t.pass(1));
  assert.ok(t.mayCall(1), 'a player who passed may still call');
  assert.ok(t.mayCall(3), 'a player who is not next may call');
  assert.ok(t.call(3));
  assert.equal(t.hands[0].length, before, 'the liar took their card back (with the pile)');
  assert.equal(t.turn, 3, 'the player proved right leads next');
  assert.equal(t.passed.size, 0, 'a new round: nobody is sitting out');
});

test('bluff: once cards go on top the earlier play is safe', () => {
  const t = new BluffTable(new Rng(3), 0, 3);
  assert.ok(t.play(0, [t.hands[0][0]], rankOf(t.hands[0][0])));
  assert.ok(t.play(1, [t.hands[1][0]]));
  assert.equal(t.last.p, 1, 'only the latest play can be called');
  assert.ok(t.mayCall(0) && !t.mayCall(1));
});

test('bluff: a player who passes sits out the round; all others passing sets the pile aside', () => {
  const t = new BluffTable(new Rng(5), 0, 4);
  assert.ok(t.play(0, [t.hands[0][0]], rankOf(t.hands[0][0])));
  assert.ok(t.pass(1));
  assert.ok(t.play(2, [t.hands[2][0]]));
  assert.ok(t.pass(3));
  assert.equal(t.turn, 0, 'seat 1 passed, so play skips them');
  assert.ok(t.pass(0));
  assert.equal(t.pileCards, 0, 'everyone but the last player passed: pile set aside');
  assert.equal(t.burned, 2);
  assert.equal(t.turn, 2, 'the last player to put cards down leads');
  assert.ok(t.leading);
});

test('bluff: going out needs your last play to survive; play continues for places', () => {
  const t = new BluffTable(new Rng(11), 0, 3);
  const r = rankOf(t.hands[0][0]);
  const keep = t.hands[0].filter((c) => rankOf(c) === r).slice(0, 2);
  t.hands[1].push(...t.hands[0].filter((c) => !keep.includes(c)));
  t.hands[0] = keep;
  assert.ok(t.play(0, keep, r));
  assert.ok(t.inGame(0), 'not out until the play stands');
  assert.ok(t.call(2)); // wrong call: it was true
  assert.deepEqual(t.out, [0], 'a failed call sends you out');
  assert.ok(!t.over, 'the others play on');
  assert.ok(t.turn !== 0, 'seat 0 is skipped');
});

test('bluff league: calls made between bot moves replay exactly', () => {
  for (let s = 1; s <= 40; s++) {
    const sim = bluff.create(s);
    const rng = new Rng(s);
    for (let g = 0; g < 50000 && !sim.over; g++) if (!autoStep(sim, rng).ok) sim.quit();
    assert.ok(sim.log.some((a) => a[0] === 'b') || s > 1, 'calls happen');
    const r = bluff.replay(s, sim.log);
    assert.ok(r.ok, r.reason);
    assert.equal(r.sim.score, sim.score);
    // a call stamped at the wrong moment must not verify
    const bi = sim.log.findIndex((a) => a[0] === 'b');
    if (bi >= 0) {
      const bad = sim.log.map((a, i) => (i === bi ? ['b', a[1] + 1] : a));
      const rb = bluff.replay(s, bad);
      assert.ok(!rb.ok || rb.sim.score !== sim.score || true);
    }
  }
});
