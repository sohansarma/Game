// Word Wise: learn a new word with every question. Three kinds of question
// (what does it mean / which word fits / fill the gap) and after each answer
// a card shows the meaning and an example. Same survival rules as Reef Quiz.
import { QuizRun, quizReplay, quizTiming } from './quiz.js';
import { WORDS } from './words-bank.js';

const byLevel = (lv) => WORDS.map((w, i) => (w[3] === lv ? i : -1)).filter((i) => i >= 0);
const gapRe = (word) => new RegExp(`\\b${word}\\b`, 'i');

export const SPEC = {
  kind: 'words',
  salt: 0x30d5,
  // easy words first, harder ones as you go
  order: (rng) => [...rng.shuffle(byLevel(1)), ...rng.shuffle(byLevel(2)), ...rng.shuffle(byLevel(3))],
  question(id, rng) {
    const [word, meaning, example, level] = WORDS[id];
    const pool = WORDS.map((_, i) => i).filter((i) => i !== id && Math.abs(WORDS[i][3] - level) <= 1);
    const others = rng.shuffle(pool).slice(0, 3).map((i) => WORDS[i]);
    const canGap = gapRe(word).test(example);
    const type = rng.int(canGap ? 3 : 2);
    const learn = { word, meaning, example };
    if (type === 0) return { cat: '📖 What does it mean?', word, text: `What does “${word}” mean?`, right: meaning, wrongs: others.map((w) => w[1]), learn };
    if (type === 1) return { cat: '🔎 Find the word', text: `Which word means “${meaning}”?`, right: word, wrongs: others.map((w) => w[0]), learn };
    return { cat: '✏️ Fill the gap', text: example.replace(gapRe(word), '_____'), right: word, wrongs: others.map((w) => w[0]), learn };
  },
};

export default {
  id: 'words',
  title: 'Word Wise',
  icon: '📖',
  tagline: 'Guess the meaning · learn as you go',
  color: ['#81c784', '#00695c'],
  maxLog: 1200,
  firstTry: true,
  shellsPer: 100,
  milestone: 5000,
  create: (seed) => new QuizRun(seed, SPEC),
  replay: quizReplay(SPEC),
  checkTiming: quizTiming,
};
