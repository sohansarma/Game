// Simple bots that play each arcade game through its public sim API.
// They exist to test determinism and server verification, not to play well.

import { name as chessSq } from '../public/js/arcade/chess.js';

import { aiChoose as ludoAI } from '../public/js/arcade/ludo.js';
import { autoStep as bluffStep } from '../public/js/arcade/bluff.js';
import { strength } from '../public/js/arcade/teenpatti.js';
import { botShot as poolBotShot, botPlace as poolBotPlace } from '../public/js/arcade/eightball.js';
import { useDict } from '../public/js/arcade/wordreef.js';
import { botShot } from '../public/js/arcade/carrom.js';
import { predictPath, KITCHEN, SERVE_CLOCK, L, R, U, D, DINK, DRIVE, LOB } from '../public/js/arcade/pickleball.js';
import WORDREEF_DICT from '../public/js/arcade/wordreef-dict.js';

useDict(WORDREEF_DICT);

function quizBot(sim, rng) {
  const q = sim.q;
  if (!q) { sim.quit(); return; }
  if (!sim.views) { sim.shown(); return; } // the screen shows the question (starts the clock)
  if (rng.next() < 0.03) sim.bold = !sim.bold;
  if (sim.fifty && rng.next() < 0.1) { sim.useFifty(); return; }
  if (sim.skips && rng.next() < 0.03) { sim.skip(); return; }
  if (rng.next() < 0.05) { sim.timeout(); return; }
  const live = [0, 1, 2, 3].filter((i) => !q.removed.includes(i));
  sim.answer(rng.next() < 0.8 ? q.answer : rng.pick(live), rng.int(q.limit + 1));
}

export const BOTS = {
  // Plays like a mid-skill pool bot: places the cue ball, takes the best shot it can find.
  eightball(sim, rng) {
    if (sim.pendingNext) { sim.nextRack(); return; }
    const r = sim.rack;
    if (!sim.myTurn) { sim.quit(); return; }
    if (r.inHand) { const p = poolBotPlace(r, 0, rng); sim.place(p.x, p.y); return; }
    const s = poolBotShot(r, 0, 0.55, rng);
    if (!sim.shoot(s.dx, s.dy, s.power, s.sx, s.sy)) sim.quit();
  },
  // Slices the lowest fruit it can see with a short horizontal swipe (skipping bombs); misses some on purpose.
  slicesplash(sim, rng) {
    sim.advance(sim.tick + 4);
    if (sim.over) return;
    if (sim.tick > 60 * 90) { sim.quit(); return; }
    const targets = sim.items.filter((it) => !it.sliced && it.y < 1500 && it.y > 200 && (it.kind !== 'bomb'));
    targets.sort((a, b) => b.y - a.y);
    const it = targets[0];
    if (!it || rng.next() < 0.3) return;
    sim.swipeSeg(sim.tick, it.x - 70, it.y, it.x + 70, it.y, 1);
  },
  // Walks in, throws jabs and kicks, blocks now and then; gives up after two minutes of fighting.
  shadowtide(sim, rng) {
    sim.advance(sim.tick + 6);
    if (sim.over) return;
    if (sim.tick > 60 * 120) { sim.quit(); return; }
    if (sim.phase !== 'fight') return;
    const p = sim.f[0], e = sim.f[1], d = Math.abs(e.x - p.x);
    const r = rng.next();
    const m = d > 160 ? (e.x > p.x ? 2 : 1) : r < 0.3 ? 32 : r < 0.55 ? 16 : r < 0.65 ? 8 : r < 0.7 ? 4 : r < 0.75 ? 80 : 0;
    sim.input(sim.tick, m);
  },
  // Reads the ball's path, runs to a legal contact point (letting serve and return bounce,
  // never volleying in the kitchen) and swings at it; retires after three minutes of play.
  pickleball(sim, rng) {
    sim.advance(sim.tick + 4);
    if (sim.over) return;
    if (sim.tick > 60 * 180) { sim.quit(); return; }
    const me = sim.p[0], b = sim.ball;
    let m = 0, tx = me.x, ty = me.y;
    if (sim.phase === 'serve' && sim.server === 0 && sim.clock < SERVE_CLOCK - 40 && rng.next() < 0.2) m |= rng.next() < 0.6 ? DINK : DRIVE;
    if (sim.phase === 'rally' && sim.lastHitter === 1 && b.live) {
      const pr = predictPath(b, 240);
      for (let i = 0; i < pr.pts.length; i++) {
        const q = pr.pts[i], bn = q.bn + sim.bounces;
        if (bn >= 2) break;
        if (q.y > -0.5 || q.z < 0.3 || q.z > 6) continue;
        if (bn === 0 && (sim.shotNo < 3 || q.y - 0.8 > -KITCHEN - 0.4)) continue;
        tx = q.x - 1.2; ty = q.y - 0.8;
        if (i < 30 && rng.next() < 0.4) m |= me.y > -11 && rng.next() < 0.7 ? DINK : rng.next() < 0.85 ? DRIVE : LOB;
        break;
      }
    } else if (sim.phase === 'rally') { tx = 0; ty = sim.shotNo >= 2 ? -8.2 : me.y; }
    if (sim.phase === 'rally' || sim.phase === 'serve') {
      if (tx > me.x + 0.4) m |= R; else if (tx < me.x - 0.4) m |= L;
      if (ty > me.y + 0.4) m |= U; else if (ty < me.y - 0.4) m |= D;
    }
    sim.input(sim.tick, m);
  },
  // Plays the first legal card (colour of its biggest suit for wilds), shouts RUSH most of the time, catches when it can.
  reefrush(sim, rng) {
    if (sim.phase === 'result') { sim.nextRound(); return; }
    if (sim.exposed >= 0) { sim.catchRush(); return; }
    if (sim.phase === 'drawn') { sim.play(sim.drawn, rng.int(4), rng.next() < 0.9); return; }
    const hand = sim.hands[0];
    const id = hand.find((c) => sim.playable(c));
    if (id === undefined) { sim.draw(); return; }
    sim.play(id, rng.int(4), rng.next() < 0.9);
  },
  // Peeks, packs weak hands as the stake climbs, raises monsters, shows when two are left.
  teenpatti(sim, rng) {
    const h = sim.h;
    if (h.phase === 'result') { sim.nextHand(); return; }
    if (h.phase === 'side') { sim.answerSide(strength(h.cards[0]) > 0.6); return; }
    if (!h.seen[0] && rng.next() < 0.6) sim.see();
    const s = h.seen[0] ? strength(h.cards[0]) : 0.5;
    const ratio = h.stake / sim.boot;
    if (h.seen[0] && s < 0.2 + 0.08 * Math.log2(ratio)) sim.pack();
    else if (sim.canShow() && s > 0.5) sim.show();
    else if (sim.canSide() && s < 0.5 && rng.next() < 0.5) sim.sideShow();
    else if (h.seen[0] && s > 0.85 && sim.canRaise(0)) sim.raise();
    else if (!sim.chaal()) sim.pack();
  },
  // Aims like a middling bot from the bottom line.
  carrom(sim, rng) {
    if (sim.log.length > 120) { sim.quit(); return; }
    const s = botShot(sim.board, 0.7, rng);
    const c = (v) => Math.max(-10000, Math.min(10000, v));
    if (!sim.shoot(s.x, c(s.dx), c(s.dy), s.power).ok) sim.quit();
  },
  // Plays the longest word it can see (up to 6 letters), shuffles when stuck.
  wordreef(sim, rng) {
    const w = sim.findWord(3, rng.next() < 0.5 ? 4 : 6);
    if (w) sim.play(w.path);
    else if (!sim.shuffle().ok) sim.quit();
  },
  // Greedy: hints first, then draw; gives up after a few passes.
  solitaire(sim) {
    if (sim.moves > 1200 || sim.passes > 3) { sim.quit(); return; }
    if (sim.canAutoFinish()) { const m = sim.autoStep(); if (m) { sim.applyAuto(m); return; } }
    const h = sim.hint();
    if (h) sim.move(h.from, h.n, h.to);
    else if (!sim.draw().ok) sim.quit();
  },
  // Knows the answer about 80% of the time, sometimes uses a lifeline.
  quiz: quizBot,
  words: quizBot,
  // Rolls; rerolls both dice when both land on eels, otherwise picks the further die.
  eels(sim) {
    if (sim.canPick()) {
      const r = sim.race, d = r.pending.dice;
      if (r.bubbles[0] > 0 && !r.pending.rerolled && d.every((x) => r.outcome(0, x).via === 'eel')) sim.bubble();
      else sim.pick(r.outcome(0, d[0]).to >= r.outcome(0, d[1]).to ? 0 : 1);
    } else if (sim.myTurn()) sim.roll();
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
