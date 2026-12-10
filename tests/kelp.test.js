// Kelp locks in Shell Swap: a held shell can't be moved; a match or a special
// through it cuts the kelp (the shell stays); it doesn't fall; and the
// "free all kelp" goal counts down. Replays stay exact for the leaderboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, replay, SPECIAL } from '../public/js/engine.js';
import { getLevel, levelRecipe, LEVEL_COUNT } from '../public/js/levels.js';

const base = { rows: 6, cols: 6, colors: 5, moves: 20, seed: 1, mode: 'level', objectives: [{ type: 'kelp' }], stars: [1, 2, 3] };

// Digits = colours; an upper-case K before a digit marks that cell kelp-held is awkward,
// so locks are passed separately as [r, c] pairs.
function board(rows, locks = []) {
  const g = new Game({ ...base, rows: rows.length, cols: rows[0].length });
  rows.forEach((line, r) => [...line].forEach((ch, c) => {
    g.hole[r][c] = false; g.crate[r][c] = 0; g.lock[r][c] = 0;
    g.gems[r][c] = ch === 'h' ? g.newGem(0, SPECIAL.LINE_H) : g.newGem(Number(ch));
  }));
  for (const [r, c] of locks) g.lock[r][c] = 1;
  g.lockTotal = g.countLocks();
  return g;
}

test('kelp: a held shell cannot be swapped (no move spent, not logged)', () => {
  const g = board(['012340', '123401', '234012', '340123', '401234', '012340'], [[2, 2]]);
  const moves = g.movesLeft;
  const r = g.swap([2, 2], [2, 3]);
  assert.equal(r.ok, false);
  assert.equal(r.steps[0].type, 'locked');
  assert.deepEqual(r.steps[0].at, [2, 2]);
  assert.equal(g.movesLeft, moves);
  assert.equal(g.log.length, 0);
  assert.ok(!g.isSwapProductive([2, 1], [2, 2]), 'hints never suggest moving it');
});

test('kelp: matching a held shell cuts the kelp and the shell stays', () => {
  // row 0: 0 0 _ 0 – swapping (1,2)<->(0,2) makes 0 0 0 0 with the kelp-held shell at (0,0)
  const g = board(['001234', '230412', '341023', '412340', '023401', '134012'], [[0, 0]]);
  const held = g.gems[0][0].id;
  const r = g.swap([1, 2], [0, 2]);
  assert.ok(r.ok);
  assert.equal(g.lock[0][0], 0, 'kelp cut');
  const clear = r.steps.find((s) => s.type === 'clear');
  assert.ok(clear.hits.some((h) => h.kind === 'kelp' && h.r === 0 && h.c === 0));
  assert.ok(!clear.cleared.some((x) => x.id === held), 'the held shell was not cleared');
  assert.ok(g.objectiveProgress()[0].done, 'the kelp goal is complete');
});

test('kelp: a held shell does not fall when the cells under it clear', () => {
  // column 2: kelp-held 4 at row 1 above a match of 1s in row 3
  const g = board(['023401', '134012', '201234', '011034', '340123', '402341'], [[1, 2]]);
  const id = g.gems[1][2].id;
  g.swap([3, 3], [2, 3]);
  let at = null;
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (g.gems[r][c]?.id === id) at = [r, c];
  assert.deepEqual(at, [1, 2], 'still where the kelp holds it');
});

test('kelp: a special through a held special does not fire it until it is free', () => {
  const g = board(['012340', '123401', 'h34012', '340123', '401234', '012340'], [[2, 0]]);
  const n0 = g.countLocks();
  const r = g.hammer(2, 0);
  assert.equal(g.countLocks(), n0 - 1, 'the hammer cut the kelp');
  // (cutting the only kelp wins the level, and the win finale then fires every special – so look at the hammer's own clear)
  const first = r.steps.find((st) => st.type === 'clear');
  assert.ok(first.hits.some((h) => h.kind === 'kelp'), 'the hammer hit the kelp');
  assert.ok(!first.effects.some((e) => e.kind === 'line'), 'the held line special did not fire');
  assert.ok(!first.cleared.some((x) => x.special === SPECIAL.LINE_H), 'and was not cleared');
});

test('kelp levels: generated levels have kelp and replays are exact', () => {
  const kelpLevels = [];
  for (let n = 1; n <= LEVEL_COUNT; n++) if (levelRecipe(n).goals.some((g) => g.type === 'kelp')) kelpLevels.push(n);
  assert.ok(kelpLevels.length >= 5 && kelpLevels[0] >= 14, `kelp levels: ${kelpLevels}`);
  for (const n of kelpLevels.slice(0, 4)) {
    const cfg = getLevel(n, 4242 + n);
    assert.ok(cfg.locks.length >= 5);
    const g = new Game(cfg);
    assert.ok(g.countLocks() > 0);
    for (let i = 0; i < 200 && g.state === 'playing'; i++) {
      const m = g.smartMove();
      if (!m) break;
      g.swap(m[0], m[1]);
    }
    const r = replay(getLevel(n, 4242 + n), g.log);
    assert.ok(r.ok, r.reason);
    assert.equal(r.game.score, g.score);
    assert.equal(r.game.countLocks(), g.countLocks());
  }
  // endless remixes carry the kelp too
  const remixed = getLevel(LEVEL_COUNT + 1 + (kelpLevels.at(-1) - 41), 7);
  assert.ok(Array.isArray(remixed.locks));
});
