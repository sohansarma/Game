import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BluffParty, BluffTable, aiWantsCall, aiPlay } from '../public/js/arcade/bluff.js';
import { Rng } from '../public/js/rng.js';

test('bluff: 2–4 seat tables deal all 52 cards', () => {
  for (const n of [2, 3, 4]) {
    const t = new BluffTable(new Rng(n), 0, n);
    assert.equal(t.hands.reduce((a, h) => a + h.length, 0) + t.quads.length * 4, 52);
  }
});

test('bluff: pass & play games with people and bots always finish', () => {
  for (const n of [2, 3, 4]) {
    for (let s = 1; s <= 30; s++) {
      const players = [...Array(n)].map((_, i) => ({ human: i % 2 === 0, name: `P${i}` }));
      const sim = new BluffParty({ seed: s, players, skill: 0.6, first: s % n });
      const rng = new Rng(s * 3);
      for (let g = 0; g < 5000 && !sim.over; g++) {
        const t = sim.table, p = t.turn;
        assert.ok(sim.players[p].human, 'only people act through the sim');
        if (aiWantsCall(t, p, 0.6, rng)) assert.ok(sim.call().ok);
        else { const a = aiPlay(t, p, 0.6, rng); assert.ok((a.pass ? sim.pass() : sim.play(a.cards, a.rank)).ok); }
      }
      assert.ok(sim.over && sim.result, `${n} seats, seed ${s} finished`);
      assert.equal(sim.result.order.length, n);
    }
  }
});

test('bluff: a caught lie sends the pile to the liar', () => {
  const t = new BluffTable(new Rng(7), 0, 2);
  const lie = t.hands[0].find((c) => c % 13 !== 0);
  const before = t.hands[0].length, q0 = t.quads.length;
  assert.ok(t.play(0, [lie], 0)); // claim one Ace with a non-Ace
  assert.ok(t.call(1));
  assert.equal(t.hands[0].length, before - 4 * (t.quads.length - q0), 'the liar took their card back');
  assert.equal(t.turn, 1, 'the caller leads next');
});
