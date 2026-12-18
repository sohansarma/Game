// Word Reef: swipe a path through touching letter bubbles (any direction,
// diagonals too) to spell a word of 3+ letters. The bubbles pop, the ones
// below float up to fill the gaps and new bubbles rise from the deep.
// No timer – you get 20 words per dive; long words score far more, and a
// word of 5+ letters leaves a golden pearl bubble that doubles a later word.
// Deterministic: the seed decides every letter that will ever appear.
import { Rng } from '../rng.js';
import { seedCheck } from './fx.js';

export const COLS = 6, ROWS = 6, TURNS = 20, SHUFFLES = 2;
// The 350 KB word list is loaded only where it's needed: by the game's view
// (lazily, when you open Word Reef) and by the server for verification.
let DICT = '';
let WORDSET = null;
// Kid-safe: slurs, profanity and sexual/violent words never count, even though they are in the raw list.
const BLOCKED = new Set(('nigger niggers nigga niggas fag fags faggot faggots fagot dyke dykes cunt cunts shit shits shitty shite fuck fucks fucked fucker fucking whore whores slut sluts bitch bitches bastard bastards ' +
  'rape rapes raped rapist rapists penis penises vagina vaginas anus anal porn porno sex sexy sexes tits tit titty boob boobs cock cocks dick dicks dildo piss pissed pisser pisses crap damn damned hell ' +
  'jihad jihads kike kikes spic spics chink chinks gook gooks wop wops coon coons paki retard retards tard whack nazi nazis cum cums jizz twat twats wank wanker arse arses ass asses asshole butt butts turd turds ' +
  'suicide molest molests semen').split(' '));
// ...and their other forms: a few stems are blocked wherever they appear, others only at the start
const BLOCKED_IN = /fuck|shit|nigg|cunt|asshol|arsehol|molest|orgasm|clitor|fellat|dildo|jizz|motherf|wetback|spastic|goddam/;
const BLOCKED_START = /^(vagin|whor|slut|bitch|piss|porn|penis|fag|dyke|nazi|suicid|retard|wank|twat|turd|boner|rap(e|es|ed|ing|ist|ists)$|horn(y|ier|iest)$)/;
const blocked = (w) => BLOCKED.has(w) || BLOCKED_IN.test(w) || BLOCKED_START.test(w);
const cleanWords = () => DICT.split(' ').filter((w) => !blocked(w));
export function useDict(str) { if (str !== DICT) { DICT = str; WORDSET = null; PREFIX = null; } }
export function isWord(w) {
  if (!WORDSET) WORDSET = new Set(cleanWords());
  return WORDSET.has(w);
}

// letter bag weights (Q comes as "QU")
const BAG = 'EEEEEEEEEEEEAAAAAAAAAIIIIIIIIOOOOOOOONNNNNNRRRRRRTTTTTTLLLLSSSSSUUUUDDDDGGGBBCCCMMMPPPFFHHHVVWWYYKJXQZ';
const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
const VOWEL_BAG = 'EEEEAAAIIOOU';
const RARE = new Set(['Q', 'X', 'Z', 'J']);
const EASY = 'RSTNLDCMPH';
export const VALUE = { A: 1, E: 1, I: 1, O: 1, U: 1, L: 1, N: 1, R: 1, S: 1, T: 1, D: 2, G: 2, B: 3, C: 3, M: 3, P: 3, H: 3, F: 4, V: 4, W: 4, Y: 4, K: 5, J: 7, X: 7, QU: 7, Z: 8 };
export const lenMult = (n) => [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8][Math.min(10, n)];
export const adjacent = (a, b) => a !== b && Math.abs((a % COLS) - (b % COLS)) <= 1 && Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)) <= 1;

class WordReef {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x3eef);
    this.log = [['k', seedCheck(this.seed)]];
    this.nextId = 0;
    this.grid = [];
    for (let i = 0; i < COLS * ROWS; i++) this.grid.push(this.tile());
    this.points = 0;
    this.turns = TURNS;
    this.shuffles = SHUFFLES;
    this.found = [];
    this.best = null;
    this.over = false;
    this.overReason = '';
  }
  get score() { return this.points; }
  vowelCount() { return this.grid.filter((t) => t && VOWELS.has(t.ch)).length; }
  tile() {
    let ch = BAG[this.rng.int(BAG.length)];
    const on = this.grid.filter(Boolean);
    const count = (c) => on.filter((t) => t.ch === (c === 'Q' ? 'QU' : c)).length;
    // awkward letters don't pile up: one each of Q/X/Z/J and two of K/V on the reef at a time
    if ((RARE.has(ch) && count(ch) >= 1) || ((ch === 'K' || ch === 'V') && count(ch) >= 2)) ch = EASY[this.rng.int(EASY.length)];
    // keep the reef friendly: at least a third vowels, weighted like real text (more E/A, few U)
    const n = on.length;
    if (n >= 6 && this.vowelCount() * 3 < n && !VOWELS.has(ch)) ch = VOWEL_BAG[this.rng.int(VOWEL_BAG.length)];
    // and no wall of one vowel
    if (VOWELS.has(ch) && count(ch) >= 4) ch = VOWEL_BAG.split('').filter((v) => v !== ch && count(v) < 4)[this.rng.int(4)] || 'S';
    return { id: this.nextId++, ch: ch === 'Q' ? 'QU' : ch, gold: false };
  }
  /** Pearl spots and shuffles come from a stream mixed with your moves, so they can't be planned far ahead. */
  side(path) {
    let h = (this.seed ^ Math.imul(this.log.length + 1, 0x9e3779b1)) >>> 0;
    for (const i of path) h = Math.imul(h ^ (i + 1), 0x85ebca6b) >>> 0;
    return new Rng((h ^ (h >>> 13)) >>> 0);
  }
  wordOf(path) { return path.map((i) => this.grid[i].ch).join('').toLowerCase(); }

  /** Checks a path; returns { ok, word, reason }. */
  check(path) {
    if (!Array.isArray(path) || path.length < 2 || path.length > 12) return { ok: false, reason: 'short' };
    const seen = new Set();
    for (let k = 0; k < path.length; k++) {
      const i = path[k];
      if (!Number.isInteger(i) || i < 0 || i >= COLS * ROWS || seen.has(i)) return { ok: false, reason: 'path' };
      if (k && !adjacent(path[k - 1], i)) return { ok: false, reason: 'path' };
      seen.add(i);
    }
    const word = this.wordOf(path);
    if (word.length < 3) return { ok: false, word, reason: 'short' };
    if (!isWord(word)) return { ok: false, word, reason: 'unknown' };
    if (this.found.some((f) => f.word === word)) return { ok: false, word, reason: 'repeat' };
    return { ok: true, word };
  }
  scoreOf(path, word) {
    const base = path.reduce((s, i) => s + VALUE[this.grid[i].ch], 0);
    const golds = path.filter((i) => this.grid[i].gold).length;
    return base * 10 * lenMult(word.length) * (1 + golds); // each pearl adds one more times the word
  }

  /** Play a word along `path` (cell indices). */
  play(path) {
    if (this.over) return { ok: false };
    const c = this.check(path);
    if (!c.ok) return { ok: false, reason: c.reason, word: c.word };
    this.log.push(['w', path.slice()]);
    const gained = this.scoreOf(path, c.word);
    const golds = path.filter((i) => this.grid[i].gold).length;
    this.points += gained;
    this.turns--;
    this.found.push({ word: c.word, gained });
    if (!this.best || gained > this.best.gained) this.best = { word: c.word, gained };
    const popped = path.map((i) => this.grid[i]);
    for (const i of path) this.grid[i] = null;
    const moves = this.refill(c.word.length >= 5, path);
    const out = { ok: true, word: c.word, gained, golds, popped, moves };
    if (this.turns <= 0) { this.over = true; this.overReason = `Best word: ${this.best.word.toUpperCase()} (+${this.best.gained})`; }
    return out;
  }

  /** Bubbles float up into the gaps; new ones rise from the bottom. */
  refill(golden, path = []) {
    const fresh = [];
    for (let col = 0; col < COLS; col++) {
      const keep = [];
      for (let r = 0; r < ROWS; r++) { const t = this.grid[r * COLS + col]; if (t) keep.push(t); }
      while (keep.length < ROWS) { const t = this.tile(); keep.push(t); fresh.push(t); }
      for (let r = 0; r < ROWS; r++) this.grid[r * COLS + col] = keep[r];
    }
    if (golden && fresh.length) {
      // the pearl lands on an ordinary letter you can actually use
      const good = fresh.filter((t) => VALUE[t.ch] <= 4);
      const pool = good.length ? good : fresh;
      pool[this.side(path).int(pool.length)].gold = true;
    }
    return fresh.map((t) => t.id);
  }

  /** Stir the reef: same bubbles, new places (gold stays gold). */
  shuffle() {
    if (this.over || this.shuffles <= 0) return { ok: false };
    this.log.push(['s']);
    this.shuffles--;
    this.side([this.shuffles]).shuffle(this.grid);
    return { ok: true };
  }

  quit() {
    if (this.over) return;
    this.log.push(['q']);
    this.over = true;
    this.overReason = this.best ? `Best word: ${this.best.word.toUpperCase()} (+${this.best.gained})` : 'Surfaced early';
  }
  resign() { this.quit(); }

  /** The longest word still sitting on the board – shown after the run so you learn what you missed. */
  missedWord() { return this.findWord(4, 8) || this.findWord(3, 3); }

  /** A playable word path (used for hints and the test bot). Depth-limited search. */
  findWord(minLen = 3, maxLen = 6) {
    let best = null;
    const prefixes = prefixSet();
    const done = new Set(this.found.map((f) => f.word));
    const dfs = (path, str) => {
      if (str.length >= minLen && isWord(str) && !done.has(str) && (!best || str.length > best.word.length)) best = { path: path.slice(), word: str };
      if (str.length >= maxLen || !prefixes.has(str)) return;
      const last = path[path.length - 1];
      for (let i = 0; i < COLS * ROWS; i++) {
        if (path.includes(i) || !adjacent(last, i)) continue;
        path.push(i); dfs(path, str + this.grid[i].ch.toLowerCase()); path.pop();
      }
    };
    for (let i = 0; i < COLS * ROWS; i++) dfs([i], this.grid[i].ch.toLowerCase());
    return best;
  }

  /** Every word on the board right now (one path each), not yet found this dive. */
  findWords(minLen = 3, maxLen = 7) {
    const out = new Map();
    const prefixes = prefixSet();
    const done = new Set(this.found.map((f) => f.word));
    const dfs = (path, str) => {
      if (str.length >= minLen && !out.has(str) && !done.has(str) && isWord(str)) out.set(str, path.slice());
      if (str.length >= maxLen || !prefixes.has(str)) return;
      const last = path[path.length - 1];
      for (let i = 0; i < COLS * ROWS; i++) {
        if (path.includes(i) || !adjacent(last, i)) continue;
        path.push(i); dfs(path, str + this.grid[i].ch.toLowerCase()); path.pop();
      }
    };
    for (let i = 0; i < COLS * ROWS; i++) dfs([i], this.grid[i].ch.toLowerCase());
    return [...out].map(([word, path]) => ({ word, path }));
  }
}

let PREFIX = null;
function prefixSet() {
  if (!PREFIX) {
    PREFIX = new Set();
    for (const w of cleanWords()) for (let k = 1; k < w.length; k++) PREFIX.add(w.slice(0, k));
  }
  return PREFIX;
}

function replay(seed, log) {
  const sim = new WordReef(seed);
  if (!Array.isArray(log) || !Array.isArray(log[0]) || log[0][0] !== 'k' || log[0][1] !== seedCheck(seed)) return { ok: false, reason: 'wrong deal', sim };
  for (let i = 1; i < log.length; i++) {
    const a = log[i];
    if (!Array.isArray(a) || sim.over) return { ok: false, reason: 'bad action', sim };
    const res = a[0] === 'w' ? sim.play(a[1]) : a[0] === 's' ? sim.shuffle() : a[0] === 'q' ? (sim.quit(), { ok: true }) : null;
    if (!res) return { ok: false, reason: 'unknown action', sim };
    if (!res.ok) return { ok: false, reason: 'illegal move', sim };
  }
  return { ok: true, sim };
}

/**
 * Anti-bot: the client sends the time (ms since the run began) of every logged action.
 * A solver can still fake delays, but it has to spend a human amount of real time per
 * word and look human doing it. Returns an error string, or null if the run looks human.
 */
function checkTiming(log, ts) {
  if (!Array.isArray(ts) || ts.length !== log.length) return 'missing timing – please update the game';
  let prev = 0;
  const gaps = [];
  for (let i = 0; i < ts.length; i++) {
    if (!Number.isInteger(ts[i]) || ts[i] < prev || ts[i] > 6 * 3600e3) return 'bad timing';
    if (i > 1 && log[i][0] === 'w') gaps.push(ts[i] - prev);
    if (i > 0 && ts[i] - prev < (i === 1 ? 800 : 450)) return 'too fast';
    prev = ts[i];
  }
  const words = log.filter((a) => a[0] === 'w').length;
  if (words >= 5) {
    const total = ts[ts.length - 1] - ts[0];
    if (total < words * 1400) return 'too fast';
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    if (gaps.length >= 8 && sd < 0.12 * mean) return 'too regular';
  }
  return null;
}

export default {
  id: 'wordreef',
  checkTiming,
  firstTry: true,
  title: 'Word Reef',
  icon: '🔤',
  tagline: 'Swipe letters into words · no timer',
  color: ['#7e57c2', '#0d47a1'],
  maxLog: 40,
  shellsPer: 150,
  milestone: 6000,
  create: (seed) => new WordReef(seed),
  replay,
};
export { WordReef };
