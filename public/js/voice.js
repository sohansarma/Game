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

// Praise for chains and big clears, from good to amazing
export const PRAISE = [
  null, null, null,
  ['Awesome!', '#7CFFB2'],
  ['Fin-tastic!', '#7FD4FF'],
  ['Splash-tacular!', '#FFD45E'],
  ['Totally Tidal!', '#FF9EE0'],
];
export const praiseFor = (cascade) => PRAISE[Math.min(cascade, PRAISE.length - 1)];
