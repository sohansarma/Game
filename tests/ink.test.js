// Squid ink (the spreading blocker) and pre-game boosters in Shell Swap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, replay, SPECIAL } from '../public/js/engine.js';
import { getLevel, levelRecipe, isInkLevel, LEVEL_COUNT } from '../public/js/levels.js';

const base = { rows: 6, cols: 6, colors: 5, moves: 20, seed: 3, mode: 'level', objectives: [{ type: 'ink' }], stars: [1, 2, 3] };

// Digits = colours, X = squid ink.
function board(rows) {
  const g = new Game({ ...base, rows: rows.length, cols: rows[0].length });
  rows.forEach((line, r) => [...line].forEach((ch, c) => {
    g.hole[r][c] = false; g.lock[r][c] = 0;
    if (ch === 'X') { g.gems[r][c] = null; g.crate[r][c] = 1; g.ink[r][c] = 1; }
    else { g.crate[r][c] = 0; g.ink[r][c] = 0; g.gems[r][c] = g.newGem(Number(ch)); }
  }));
  g.inkTotal = g.countInk();
  return g;
}

const inkHits = (steps) => steps.filter((s) => s.type === 'clear').flatMap((s) => s.hits).filter((h) => h.kind === 'ink');

test('ink: a move that clears no ink lets it spread onto a neighbouring shell', () => {
  const g = board(['001234', '230412', '341023', '412340', '023401', '13401X']);
  const r = g.swap([1, 2], [0, 2]);
  assert.ok(r.ok);
  if (inkHits(r.steps).length === 0) {
    const spread = r.steps.find((s) => s.type === 'ink');
    assert.ok(spread, 'ink spread');
    assert.equal(g.countInk(), 2);
    assert.equal(g.gems[spread.r][spread.c], null);
    assert.equal(g.crate[spread.r][spread.c], 1);
    assert.ok(Math.abs(spread.r - spread.from[0]) + Math.abs(spread.c - spread.from[1]) === 1);
    assert.equal(g.countCrates(), 0, 'ink is not counted as a crate');
  }
});

test('ink: a match next to it clears it and stops it spreading that move', () => {
  const g = board(['001234', 'X30412', '341023', '412340', '023401', '134012']);
  const r = g.swap([1, 2], [0, 2]);
  assert.ok(r.ok);
  assert.ok(inkHits(r.steps).length >= 1);
  assert.ok(!r.steps.some((s) => s.type === 'ink'));
  assert.equal(g.countInk(), 0);
  assert.equal(g.state, 'won');
});

test('ink: the hammer clears ink; ink prefers plain shells over specials', () => {
  const g = board(['012340', '123401', '234012', '340123', '401234', '01234X']);
  // make every neighbour of the ink but one a special
  g.gems[4][5].special = SPECIAL.BOMB;
  const steps = [];
  g.inkHit = false;
  g.spreadInk(steps);
  assert.equal(steps.length, 1);
  assert.deepEqual([steps[0].r, steps[0].c], [5, 4], 'skipped the bomb');
  const h = g.hammer(5, 5);
  assert.ok(h.ok);
  assert.equal(g.ink[5][5], 0);
});

test('pre-game boosters: placed before the first move, once each, and replay exactly', () => {
  const cfg = getLevel(12, 99);
  const g = new Game(cfg);
  const a = g.preBooster('line');
  assert.ok(a.ok);
  assert.equal(a.steps[0].gems.length, 2);
  for (const x of a.steps[0].gems) assert.ok([SPECIAL.LINE_H, SPECIAL.LINE_V].includes(g.gems[x.r][x.c].special));
  assert.ok(!g.preBooster('line').ok, 'only once');
  const b = g.preBooster('pearl');
  assert.ok(b.ok);
  const p = b.steps[0].gems[0];
  assert.equal(g.gems[p.r][p.c].special, SPECIAL.RAINBOW);
  assert.ok(!g.preBooster('nope').ok);
  for (let i = 0; i < 4 && g.state === 'playing'; i++) { const m = g.smartMove(); g.swap(m[0], m[1]); }
  assert.ok(!g.preBooster('bomb').ok, 'not after the first move');
  const r = replay(cfg, g.log, { maxBoosters: 8 });
  assert.ok(r.ok, r.reason);
  assert.equal(r.game.score, g.score);
  // a pre-game booster smuggled in mid-game is rejected
  const bad = [...g.log, ['p', 'bomb']];
  assert.equal(replay(cfg, bad, { maxBoosters: 8 }).ok, false);
});

test('ink levels: generated, never on holes, and replay exactly', () => {
  const inkLevels = [];
  for (let n = 1; n <= LEVEL_COUNT; n++) if (isInkLevel(n)) inkLevels.push(n);
  assert.ok(inkLevels.length >= 5);
  for (const n of [...inkLevels, 66, 75]) {
    const cfg = getLevel(n, 7);
    if (n <= LEVEL_COUNT) assert.ok(levelRecipe(n).goals.some((o) => o.type === 'ink'));
    if (!cfg.objectives.some((o) => o.type === 'ink')) continue;
    assert.ok(cfg.ink.length >= 4, `level ${n} has ink`);
    const holes = new Set(cfg.holes.map(([r, c]) => r * 64 + c));
    for (const [r, c] of cfg.ink) assert.ok(!holes.has(r * 64 + c));
    const g = new Game(cfg);
    g.preBooster('bomb');
    for (let i = 0; i < 40 && g.state === 'playing'; i++) { const m = g.smartMove(); if (!m) break; g.swap(m[0], m[1]); }
    const r = replay(cfg, g.log, { maxBoosters: 8 });
    assert.ok(r.ok, r.reason);
    assert.equal(r.game.score, g.score);
    assert.equal(r.game.countInk(), g.countInk());
  }
});
