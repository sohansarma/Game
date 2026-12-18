// Word Wise: learn a new word with every question. Three kinds of question
// (what does it mean / which word fits / fill the gap) and after each answer
// a card shows the meaning and an example. Same survival rules as Reef Quiz.
import { QuizRun, quizReplay, quizTiming } from './quiz.js';
import { WORDS } from './words-bank.js';

const gapRe = (word) => new RegExp(`\\b${word}\\b`, 'i');
// a/an right before the gap would give the answer away – make it neutral
const gapText = (example, word) => example.replace(new RegExp(`\\b(a|an)\\s+${word}\\b`, 'i'), (m, art) => `${art[0] === 'A' ? 'A' : 'a'}(n) _____`).replace(gapRe(word), '_____');
// words close enough in meaning that one must never be the "wrong" answer for the other
const SYN = [
  ['laconic', 'taciturn', 'concise', 'brevity', 'terse', 'succinct', 'reticent'],
  ['garrulous', 'loquacious', 'talkative', 'verbose'],
  ['serene', 'tranquil', 'calm', 'placid'],
  ['elated', 'delighted', 'jubilant', 'ecstatic', 'euphoric'],
  ['lethargic', 'languid', 'sluggish', 'listless', 'indolent'],
  ['furtive', 'clandestine', 'covert', 'surreptitious', 'stealthy'],
  ['timid', 'nervous', 'shy', 'wary', 'cautious', 'diffident'],
  ['mitigate', 'ameliorate', 'alleviate', 'mend'],
  ['meticulous', 'fastidious', 'careful', 'diligent', 'scrupulous'],
  ['inquisitive', 'curious'],
  ['benevolent', 'generous', 'kind', 'magnanimous', 'altruistic'],
  ['ephemeral', 'fleeting', 'transient', 'brief'],
  ['candid', 'frank', 'honest'],
  ['obstinate', 'stubborn', 'tenacious'],
  ['ancient', 'antique', 'archaic'],
];
const groupOf = new Map();
SYN.forEach((g, n) => g.forEach((w) => groupOf.set(w, n)));
const clash = (a, b) => {
  const ga = groupOf.get(a[0].toLowerCase()), gb = groupOf.get(b[0].toLowerCase());
  if (ga !== undefined && ga === gb) return true;
  const inText = (w, t) => new RegExp(`\\b${w}\\b`, 'i').test(t);
  return inText(b[0], a[1]) || inText(a[0], b[1]); // one word appears in the other's meaning
};
/** Part of speech, read from how the meaning is written: "to …" is a verb, "a/an/the …" a noun. */
export const POS = WORDS.map(([w, m]) => (/^to /i.test(m) ? 'v' : /^(a|an|the) /i.test(m) || /(ity|dom|ness|ment|tion|sion|ence|ance|ship|hood)$/.test(w) ? 'n' : 'adj'));
/** Levels in overlapping bands: mostly easy early, mostly hard late, never the same opening. */
const banded = (rng) => WORDS.map((w, i) => ({ i, k: (w[3] - 1) * 40 + rng.next() * 70 })).sort((a, b) => a.k - b.k).map((x) => x.i);

export const SPEC = {
  kind: 'words',
  salt: 0x30d5,
  // easy words first, harder ones as you go
  order: banded,
  question(id, rng) {
    const [word, meaning, example, level] = WORDS[id];
    // wrong answers are the same kind of word (verb / noun / describing word) and, if possible, the
    // same level – so grammar or a fancy look never gives the answer away
    const ok = WORDS.map((_, i) => i).filter((i) => i !== id && !clash(WORDS[id], WORDS[i]));
    const same = ok.filter((i) => POS[i] === POS[id]);
    const pool = [same.filter((i) => WORDS[i][3] === level), same.filter((i) => Math.abs(WORDS[i][3] - level) <= 1), same, ok.filter((i) => Math.abs(WORDS[i][3] - level) <= 1)].find((p) => p.length >= 3);
    const others = rng.shuffle(pool).slice(0, 3).map((i) => WORDS[i]);
    const canGap = gapRe(word).test(example);
    const type = rng.int(canGap ? 3 : 2);
    const learn = { word, meaning, example };
    if (type === 0) return { cat: '📖 What does it mean?', word, text: `What does “${word}” mean?`, right: meaning, wrongs: others.map((w) => w[1]), learn };
    if (type === 1) return { cat: '🔎 Find the word', text: `Which word means “${meaning}”?`, right: word, wrongs: others.map((w) => w[0]), learn };
    return { cat: '✏️ Fill the gap', text: gapText(example, word), right: word, wrongs: others.map((w) => w[0]), learn };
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
  milestone: 25000,
  create: (seed) => new QuizRun(seed, SPEC),
  replay: quizReplay(SPEC),
  checkTiming: quizTiming,
};
