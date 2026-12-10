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
  const like = ['Samantha', 'Karen', 'Moira', 'Tessa', 'Google US English', 'Google UK English Female', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Zira'];
  for (const n of like) { const v = all.find((x) => x.name.includes(n)); if (v) return v; }
  return all.find((v) => v.localService) || all[0];
}
if (synth()) {
  voice = pickVoice();
  try { synth().addEventListener?.('voiceschanged', () => { voice = pickVoice(); }); } catch { /* old browsers */ }
}

export function configureVoice(s) { settings = s; }

export function voiceOn() { return !!synth() && settings.sfx !== false && settings.voice !== false; }

/**
 * Say a short line. `big` lines (wins, achievements) may interrupt; small ones are skipped
 * if something was said in the last ~0.8 s.
 */
export function say(text, { big = false, pitch = 1.25, rate = 1.08 } = {}) {
  if (!voiceOn()) return;
  const s = synth();
  const now = Date.now();
  if (!big && (now - lastAt < 800 || s.speaking)) return;
  lastAt = now;
  try {
    if (big) s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    if (voice ||= pickVoice()) u.voice = voice;
    u.lang = voice?.lang || 'en-US';
    u.pitch = pitch;
    u.rate = rate;
    u.volume = 1;
    s.speak(u);
  } catch { /* speech not available right now */ }
}

// Praise for chains and big clears, from good to amazing
export const PRAISE = [
  null, null, null,
  ['Awesome!', '#7CFFB2'],
  ['Fin-tastic!', '#7FD4FF'],
  ['Splash-tacular!', '#FFD45E'],
  ['Totally Tidal!', '#FF9EE0'],
];
export const praiseFor = (cascade) => PRAISE[Math.min(cascade, PRAISE.length - 1)];
