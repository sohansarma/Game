// Simple bots that play each arcade game through its public sim API.
// They exist to test determinism and server verification, not to play well.

import { name as chessSq } from '../public/js/arcade/chess.js';

import { aiChoose as ludoAI } from '../public/js/arcade/ludo.js';
import { autoStep as bluffStep } from '../public/js/arcade/bluff.js';

export const BOTS = {
  // Rolls; rerolls away from eels while it has bubbles.
  eels(sim) {
    if (sim.canDecide()) sim.reroll();
    else if (sim.myTurn()) sim.roll();
    else sim.quit();
  },
  // Random legal cells; it soon loses to the ladder.
  tictac(sim, rng) {
    const free = sim.g.legal();
    if (!free.length || sim.log.length > 400) { sim.quit(); return; }
    sim.place(rng.pick(free));
  },
  // Plays the human seat with the same logic the table's bots use.
  bluff(sim, rng) {
    if (!bluffStep(sim, rng, 0.6).ok) sim.quit();
  },
  ludo(sim, rng) {
    if (!sim.log.length) sim.setColour(rng.int(4));
    if (sim.canRoll()) sim.roll();
    else if (sim.canMove()) sim.move(ludoAI(sim.game, 0.7, rng));
    else sim.resign();
  },
  // Random legal moves (it will lose to the ladder, which is the point).
  chess(sim, rng) {
    const ms = sim.game.moves();
    const m = rng.pick(ms);
    if (!m || sim.game.ply > 200) { sim.resign(); return; }
    sim.move(chessSq(m.from) + chessSq(m.to) + (m.promo || ''));
  },
  // Drops when roughly lined up; gets sloppier over time so runs end.
  stack(sim, rng) {
    if (!sim.started) { sim.drop(); return; }
    const top = sim.tower[sim.tower.length - 1];
    const err = Math.abs(sim.cur.x - top.x);
    if (err < 1 + sim.floors * 0.15 + rng.next() * 3 || sim.tick > 50000) sim.drop();
    else sim.step();
    if (sim.tick > 60000) sim.quit();
  },
};
