// Spoken callouts ("Awesome!", "Fin-tastic!") using the device's own speech voice.
// Short, upbeat, throttled so it never babbles, and off when sound effects or the
// Voice setting are off. Words are Tidepop's own – sea-themed praise.

let settings = { sfx: true, voice: true };
let voice = null;
let lastAt = 0;

const synth = () => (typeof window !== 'undefined' && window.speechSynthesis) || null;

/** Pick a clear, friendly English voice once the list is available. */
function pickVoice() {
  const s = synth();
  if (!s) return null;
  const all = s.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang));
  if (!all.length) return null;
  // the natural / premium voices sound far more alive than the default robot ones
  const rich = /(Natural|Neural|Premium|Enhanced|Online)/i;
  const like = ['Ava', 'Zoe', 'Samantha', 'Aria', 'Jenny', 'Google US English', 'Karen', 'Moira', 'Tessa', 'Google UK English Female', 'Microsoft Zira'];
  for (const n of like) { const v = all.find((x) => x.name.includes(n) && rich.test(x.name)); if (v) return v; }
  const anyRich = all.find((x) => rich.test(x.name) && /en-(US|GB|AU)/i.test(x.lang));
  if (anyRich) return anyRich;
  for (const n of like) { const v = all.find((x) => x.name.includes(n)); if (v) return v; }
  return all.find((v) => v.localService) || all[0];
}
if (synth()) {
  voice = pickVoice();
  try { synth().addEventListener?.('voiceschanged', () => { voice = pickVoice(); }); } catch { /* old browsers */ }
}

export function configureVoice(s) { settings = s; }

export function voiceOn() { return !!synth() && settings.sfx !== false && settings.voice !== false; }

let speakingSince = 0;
let unlocked = false;

/**
 * iPhone/iPad only let a page speak once speech has been started from a tap.
 * Our callouts come later (after animations), so on the first tap we start a
 * silent utterance to unlock speech for the rest of the session.
 */
export function unlockVoice() {
  const s = synth();
  if (!s || unlocked) return;
  unlocked = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    s.speak(u);
  } catch { /* speech not available */ }
}

/**
 * Say a short line.
 * - `big` lines (wins, achievements) and `interrupt` lines (a bigger praise in the same
 *   chain) cut off whatever is being said, so "Fin-tastic!" replaces "Awesome!" instead
 *   of being dropped.
 * - other lines are skipped if something was said in the last ~0.8 s.
 */
export function say(text, { big = false, interrupt = false, pitch = 1.25, rate = 1.08 } = {}) {
  if (!voiceOn()) return;
  const s = synth();
  const now = Date.now();
  // some browsers leave `speaking` stuck on after an interrupted line – don't let that mute us forever
  const busy = s.speaking && now - speakingSince < 3000;
  if (!big && !interrupt && (now - lastAt < 800 || busy)) return;
  lastAt = now;
  try {
    const cut = (big || interrupt) && (s.speaking || s.pending);
    if (cut) s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    if (voice ||= pickVoice()) u.voice = voice;
    u.lang = voice?.lang || 'en-US';
    u.pitch = pitch;
    u.rate = rate;
    u.volume = 1;
    speakingSince = now;
    // Safari drops a line spoken in the same instant as cancel(); give it a beat
    if (cut) setTimeout(() => { try { s.speak(u); } catch { /* ignore */ } }, 60);
    else s.speak(u);
  } catch { /* speech not available right now */ }
}

// Praise for chains and big clears, from good to amazing. Each step up has a few
// words so you don't hear the same one every time.
export const PRAISE = [
  null, null, null,
  { words: ['Awesome!', 'Nice!', 'Great move!'], color: '#7CFFB2' },
  { words: ['Fin-tastic!', 'Amazing!', 'Incredible!'], color: '#7FD4FF' },
  { words: ['Splash-tacular!', 'Spectacular!', 'Unbelievable!'], color: '#FFD45E' },
  { words: ['Totally Tidal!', 'Legendary!', 'Unstoppable!'], color: '#FF9EE0' },
];
const lastWord = {};
/** The praise for a chain level: { tier, text, color } – never the same word twice in a row. */
export function praiseFor(level) {
  const tier = Math.min(level, PRAISE.length - 1);
  const p = PRAISE[tier];
  if (!p) return null;
  // the first word of each step is the classic – it comes up most
  const opts = p.words.filter((w) => w !== lastWord[tier]);
  const text = Math.random() < 0.5 && opts.includes(p.words[0]) ? p.words[0] : opts[Math.floor(Math.random() * opts.length)];
  lastWord[tier] = text;
  return { tier, text, color: p.color };
}

// Bigger praise is said a little slower and higher, like a cheering announcer.
const DELIVERY = { 3: { pitch: 1.2, rate: 1.05 }, 4: { pitch: 1.3, rate: 1.0 }, 5: { pitch: 1.4, rate: 0.95 }, 6: { pitch: 1.5, rate: 0.9 } };
let lastSmallPraise = 0;
/**
 * Speak one callout for a whole move (called once the move has settled).
 * The everyday "Awesome!" tier rests for a few seconds so it doesn't nag;
 * bigger chains are always called.
 */
export function cheer(text, tier = 3) {
  if (!voiceOn()) return false;
  const now = Date.now();
  if (tier <= 3 && now - lastSmallPraise < 9000) return false;
  if (tier <= 3) lastSmallPraise = now;
  say(text, { big: true, ...(DELIVERY[tier] || DELIVERY[3]) });
  return true;
}
