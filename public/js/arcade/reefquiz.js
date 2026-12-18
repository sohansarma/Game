// Reef Quiz: general-knowledge survival quiz (see quiz.js for the rules).
// Every fifth question is a ⚡ quick-maths flash made up from the run's seed,
// so no two runs are the same and they get harder the deeper you go.
import { QuizRun, quizReplay, quizTiming } from './quiz.js';
import { GK, CATS } from './quiz-bank.js';

export const FLASH = 100000; // ids from here up are generated maths questions
const EVERY = 5;

/** A quick-maths question; k is how many flashes came before (difficulty). */
export function flash(k, rng) {
  const r = (a, b) => a + rng.int(b - a + 1);
  const tier = Math.min(4, Math.floor(k / 3));
  let text, right;
  const kind = rng.int(tier + 2);
  if (kind === 0) { const a = r(6 + tier * 6, 20 + tier * 25), b = r(5 + tier * 5, 19 + tier * 20); text = `${a} + ${b} = ?`; right = a + b; }
  else if (kind === 1) { const a = r(20 + tier * 15, 60 + tier * 40), b = r(5, a - 3); text = `${a} − ${b} = ?`; right = a - b; }
  else if (kind === 2) { const a = r(3, 9 + tier * 2), b = r(3, 9 + tier); text = `${a} × ${b} = ?`; right = a * b; }
  else if (kind === 3) { const p = [10, 20, 25, 50, 75][rng.int(5)], n = r(2, 16) * 20; text = `${p}% of ${n} = ?`; right = (p * n) / 100; }
  else if (kind === 4) { const b = r(3, 12), q = r(3, 12); text = `${b * q} ÷ ${b} = ?`; right = q; }
  else { const a = r(11, 19); text = `${a}² = ?`; right = a * a; }
  const wrongs = new Set();
  const near = [1, 2, 10, -1, -2, -10, 3, 5, -5, 11, -11];
  while (wrongs.size < 3) {
    const w = right + near[rng.int(near.length)] * (rng.next() < 0.3 ? 2 : 1);
    if (w !== right && w >= 0) wrongs.add(w);
  }
  return { cat: '⚡ Quick maths', text, right: String(right), wrongs: [...wrongs].map(String), flash: true };
}

export const SPEC = {
  kind: 'gk',
  salt: 0x9e1f,
  order(rng) {
    const bank = rng.shuffle(GK.map((_, i) => i));
    const out = [];
    let k = 0;
    bank.forEach((id, i) => { out.push(id); if ((i + 1) % (EVERY - 1) === 0) out.push(FLASH + k++); });
    return out;
  },
  question(id, rng) {
    if (id >= FLASH) return flash(id - FLASH, rng);
    const [cat, text, right, ...wrongs] = GK[id];
    return { cat: CATS[cat], text, right, wrongs };
  },
};

export default {
  id: 'quiz',
  title: 'Reef Quiz',
  icon: '🧠',
  tagline: 'Quick-fire trivia · build a streak',
  color: ['#ffb74d', '#6a1b9a'],
  maxLog: 2000,
  shellsPer: 120,
  milestone: 15000,
  firstTry: true,
  create: (seed) => new QuizRun(seed, SPEC),
  replay: quizReplay(SPEC),
  checkTiming: quizTiming,
};
