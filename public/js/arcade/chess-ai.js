// Talks to chess-worker.js; falls back to the main thread if workers are unavailable.
import { Chess, casualMoveScored } from './chess.js';
import { findPuzzleAsync } from './chess-puzzles.js';

let worker = null, pzWorker = null, failed = false, seq = 0;
const pending = new Map();
const progressFns = new Map();

// Puzzle generation takes tens of seconds, so it gets its own worker – the bot and hints never queue behind it.
function getWorker(puzzle = false) {
  if (failed || typeof Worker === 'undefined') return null;
  if (puzzle ? pzWorker : worker) return puzzle ? pzWorker : worker;
  try {
    const w0 = new Worker(new URL('./chess-worker.js', import.meta.url), { type: 'module' });
    if (puzzle) pzWorker = w0; else worker = w0;
    w0.onmessage = (e) => {
      if (e.data.progress !== undefined) { progressFns.get(e.data.id)?.(e.data.progress); return; }
      const p = pending.get(e.data.id);
      if (p) { pending.delete(e.data.id); progressFns.delete(e.data.id); p(e.data); }
    };
    w0.onerror = () => { if (puzzle) { pzWorker = null; } else { failed = true; worker = null; } for (const p of pending.values()) p({ error: 'worker' }); pending.clear(); };
    return w0;
  } catch {
    failed = true;
    return null;
  }
}

function ask(msg, timeoutMs, onProgress) {
  const w = getWorker(msg.kind === 'puzzle');
  if (!w) return Promise.resolve({ error: 'noworker' });
  return new Promise((res) => {
    const id = ++seq;
    pending.set(id, res);
    if (onProgress) progressFns.set(id, onProgress);
    w.postMessage({ ...msg, id });
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); res({ error: 'timeout' }); } }, timeoutMs);
  });
}

/** The bot's move + its evaluation, computed without freezing the board. */
export async function botMove(ucis, level) {
  const r = await ask({ kind: 'move', ucis, level }, 20000);
  if (!r.error && r.uci) return r;
  const g = new Chess();
  for (const u of ucis) g.play(u);
  const m = casualMoveScored(g, level, { next: Math.random });
  return { uci: m?.uci || null, score: m?.score ?? 0 };
}

/** The ranked ladder bot's reply, worked out in the worker (null: compute it on the main thread). */
export async function ladderMove(ucis, level, s) {
  const r = await ask({ kind: 'ladder', ucis, level, s }, 20000);
  return r.error || !r.uci ? null : { uci: r.uci, s: r.s, s0: r.s0 };
}

/** A hint (the move a strong bot would play), computed off the main thread. */
export async function hintMove(ucis, level) {
  const r = await ask({ kind: 'move', ucis, level }, 15000);
  return r.error ? null : r.uci;
}

/** Post-game review: per move, the engine's best move and what the played move scored. */
export async function reviewGame(ucis, onProgress) {
  const r = await ask({ kind: 'review', ucis }, 120000, onProgress);
  return r.error ? null : r.review;
}

/** Today's (or any seed's) puzzle, cached in this browser. */
const inflight = new Map();
export function puzzleFor(seed, multi = false) {
  const key = `${multi ? 'm' : ''}${seed}`;
  if (!inflight.has(key)) inflight.set(key, puzzleForOnce(seed, multi).finally(() => inflight.delete(key)));
  return inflight.get(key); // a warm-up already running is joined, not repeated
}
async function puzzleForOnce(seed, multi) {
  const key = `tidepop.puzzle.v3.${multi ? 'm' : ''}${seed}`;
  try { const c = localStorage.getItem(key); if (c) return JSON.parse(c); } catch { /* storage blocked */ }
  let p = null;
  const r = await ask({ kind: 'puzzle', seed, multi }, 90000);
  if (!r.error) p = r.puzzle;
  else p = await findPuzzleAsync(seed, multi);
  try { if (p) localStorage.setItem(key, JSON.stringify(p)); } catch { /* full */ }
  return p;
}
