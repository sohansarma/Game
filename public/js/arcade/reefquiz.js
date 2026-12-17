// Reef Quiz: general-knowledge survival quiz (see quiz.js for the rules).
import { QuizRun, quizReplay, quizTiming } from './quiz.js';
import { GK, CATS } from './quiz-bank.js';

export const SPEC = {
  kind: 'gk',
  salt: 0x9e1f,
  order: (rng) => rng.shuffle(GK.map((_, i) => i)),
  question(id) {
    const [cat, text, right, ...wrongs] = GK[id];
    return { cat: CATS[cat], text, right, wrongs };
  },
};

export default {
  id: 'quiz',
  title: 'Reef Quiz',
  icon: '🧠',
  tagline: 'Quick-fire general knowledge – build a streak!',
  color: ['#ffb74d', '#6a1b9a'],
  maxLog: 700,
  shellsPer: 120,
  milestone: 6000,
  create: (seed) => new QuizRun(seed, SPEC),
  replay: quizReplay(SPEC),
  checkTiming: quizTiming,
};
