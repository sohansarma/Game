// All sound is synthesised live with WebAudio – no audio files to download.
// Signal chain:  voices ─┬─> dry ──────────────┐
//                        └─> reverb (convolver) ┴─> compressor ─> speakers
// Music runs on its own bus with a soft low-pass so it sits under the SFX.

let ctx = null;
let out = null; // compressor
let sfxBus = null;
let musicBus = null;
let reverb = null;
let musicTimer = null;
let settings = { sfx: true, music: true, haptics: true };

export function configureAudio(s) {
  settings = s;
  if (!s.music) stopMusic();
  else if (ctx) startMusic();
}

export function unlockAudio() {
  if (ctx) {
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return ctx.state === 'running';
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return true;
  // Play alongside the player's own music/podcast instead of pausing it
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* unsupported */ }
  ctx = new AC();
  out = ctx.createDynamicsCompressor();
  out.threshold.value = -14;
  out.ratio.value = 4;
  out.connect(ctx.destination);

  reverb = ctx.createConvolver();
  reverb.buffer = impulse(1.8, 2.6);
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  reverb.connect(wet);
  wet.connect(out);

  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.55;
  sfxBus.connect(out);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2600;
  musicBus = ctx.createGain();
  musicBus.gain.value = 0.16;
  musicBus.connect(lp);
  lp.connect(out);
  const musicVerb = ctx.createGain();
  musicVerb.gain.value = 0.6;
  musicBus.connect(musicVerb);
  musicVerb.connect(reverb);

  if (settings.music) startMusic();
  applyNight();
  for (const fn of readyFns.splice(0)) { try { fn(ctx, out); } catch { /* ignore */ } }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx.state === 'running';
}

// ---- shared with the cozy rain ambience (cozy.js)
const readyFns = [];
let night = false;
/** Calls fn(ctx, out) once audio is running (right away if it already is). */
export function onAudioReady(fn) {
  if (ctx) fn(ctx, out);
  else readyFns.push(fn);
}
/** Night mode: softer game sounds and music under the rain. */
export function setNightAudio(on) {
  const was = night;
  night = !!on;
  applyNight();
  if (was !== night) step = Math.ceil(step / 8) * 8; // the other style picks up at the next bar – the music never stops
}
function applyNight() {
  if (!ctx) return;
  const t = ctx.currentTime;
  sfxBus.gain.setTargetAtTime(night ? 0.45 : 0.55, t, 0.4); // game sounds keep playing, just a touch softer
  musicBus.gain.setTargetAtTime(night ? 0.11 : 0.16, t, 0.6);
}

// Exponentially decaying stereo noise = a small, soft "room".
function impulse(seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

// ---------------------------------------------------------------- voices
function env(g, t, a, peak, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function route(node, { pan = 0, verb = 0.3, bus } = {}) {
  let n = node;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    n.connect(p);
    n = p;
  }
  n.connect(bus || sfxBus);
  if (verb > 0) {
    const s = ctx.createGain();
    s.gain.value = verb;
    n.connect(s);
    s.connect(reverb);
  }
}

/** Simple oscillator note with optional pitch glide. */
function tone(freq, dur, { type = 'sine', vol = 0.3, when = 0, to, attack = 0.005, pan, verb = 0.25, bus } = {}) {
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur * 0.9);
  env(g, t, attack, vol, dur);
  o.connect(g);
  route(g, { pan, verb, bus });
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** FM bell: bright, glassy, decays naturally. */
function bell(freq, dur = 0.9, { vol = 0.25, when = 0, ratio = 3.5, index = 2.2, pan, verb = 0.45, bus } = {}) {
  const t = ctx.currentTime + when;
  const car = ctx.createOscillator();
  const mod = ctx.createOscillator();
  const modGain = ctx.createGain();
  const g = ctx.createGain();
  car.frequency.value = freq;
  mod.frequency.value = freq * ratio;
  modGain.gain.setValueAtTime(freq * index, t);
  modGain.gain.exponentialRampToValueAtTime(freq * 0.05, t + dur);
  mod.connect(modGain);
  modGain.connect(car.frequency);
  env(g, t, 0.003, vol, dur);
  car.connect(g);
  route(g, { pan, verb, bus });
  car.start(t); mod.start(t);
  car.stop(t + dur + 0.05); mod.stop(t + dur + 0.05);
}

/** Marimba-ish pluck: sine + quick 4th harmonic. */
function marimba(freq, dur = 0.5, { vol = 0.3, when = 0, pan, verb = 0.3, bus } = {}) {
  tone(freq, dur, { type: 'sine', vol, when, pan, verb, bus, attack: 0.002 });
  tone(freq * 4, dur * 0.18, { type: 'sine', vol: vol * 0.35, when, pan, verb: 0, bus, attack: 0.001 });
}

/** Filtered noise burst, optionally sweeping the filter. */
function noise(dur, { vol = 0.25, when = 0, type = 'bandpass', from = 800, to = 800, q = 1, pan, verb = 0.2 } = {}) {
  const t = ctx.currentTime + when;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
  const g = ctx.createGain();
  env(g, t, 0.004, vol, dur);
  src.connect(f);
  f.connect(g);
  route(g, { pan, verb });
  src.start(t);
  src.stop(t + dur + 0.05);
}

/** Bubble pop: a sine that chirps upward very fast. */
function bubble(base, { vol = 0.35, when = 0, pan } = {}) {
  tone(base, 0.09, { vol, when, to: base * 2.6, pan, verb: 0.35, attack: 0.002 });
  noise(0.03, { vol: vol * 0.25, when, type: 'highpass', from: 3000, to: 5000, pan, verb: 0 });
}

/** Synth brass: two detuned saws through a filter that opens and closes – a bright "stab". */
function brass(freq, dur = 0.4, { vol = 0.12, when = 0, pan, verb = 0.3, bright = 3200 } = {}) {
  const t = ctx.currentTime + when;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.Q.value = 2;
  f.frequency.setValueAtTime(300, t);
  f.frequency.exponentialRampToValueAtTime(bright, t + 0.04);
  f.frequency.exponentialRampToValueAtTime(600, t + dur);
  const g = ctx.createGain();
  env(g, t, 0.012, vol, dur);
  for (const det of [-9, 9]) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    o.detune.value = det;
    o.connect(f);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  f.connect(g);
  route(g, { pan, verb });
}

/** A chord of brass stabs. */
function stab(root, intervals, dur, opts = {}) {
  for (const i of intervals) brass(root * Math.pow(2, i / 12), dur, opts);
}

/** Drum kit, synthesised. */
function kick(when = 0, vol = 0.5, low = 42) {
  tone(160, 0.32, { vol, when, to: low, verb: 0.05, attack: 0.001 });
  noise(0.02, { vol: vol * 0.3, when, type: 'highpass', from: 2500, to: 2500, verb: 0 });
}
function snare(when = 0, vol = 0.22) {
  noise(0.16, { vol, when, type: 'highpass', from: 1400, to: 1000, verb: 0.25 });
  tone(210, 0.08, { type: 'triangle', vol: vol * 0.7, when, to: 160, verb: 0.1, attack: 0.001 });
}
function cymbal(when = 0, vol = 0.1, dur = 1.3) {
  noise(dur, { vol, when, type: 'highpass', from: 7000, to: 5000, q: 0.7, verb: 0.5 });
}

/** A rising whoosh that swells into the moment (dur seconds long). */
function riser(dur = 0.35, { vol = 0.12, when = 0 } = {}) {
  const t = ctx.currentTime + when;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.5;
  f.frequency.setValueAtTime(400, t);
  f.frequency.exponentialRampToValueAtTime(7000, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.95);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
  src.connect(f); f.connect(g);
  route(g, { verb: 0.3 });
  src.start(t); src.stop(t + dur + 0.08);
}

/** A shower of tiny high bells scattered across the stereo field. */
function sparkle(n = 8, { when = 0, vol = 0.07, root = 1568, spread = 0.35 } = {}) {
  for (let i = 0; i < n; i++) {
    bell(pent(root, Math.floor(Math.random() * 8)), 0.35, { vol, when: when + Math.random() * spread, ratio: 2.01, index: 1.4, pan: Math.random() * 2 - 1, verb: 0.5 });
  }
}

const SCALE = [0, 2, 4, 7, 9]; // major pentatonic
const pent = (root, step) => root * Math.pow(2, (SCALE[((step % 5) + 5) % 5] + 12 * Math.floor(step / 5)) / 12);
const ok = () => ctx && settings.sfx;

// ---------------------------------------------------------------- effects
export const sfx = {
  /** a soft woodblock for rhythm games */
  beat(accent = false) {
    if (!ok()) return;
    tone(accent ? 880 : 660, 0.05, { type: 'sine', vol: accent ? 0.07 : 0.045, to: accent ? 700 : 520, verb: 0.08, attack: 0.002 });
  },
  tap() {
    if (!ok()) return;
    tone(1250, 0.04, { type: 'triangle', vol: 0.12, to: 900, verb: 0.05 });
  },
  swap() {
    if (!ok()) return;
    noise(0.12, { vol: 0.14, from: 600, to: 3200, q: 2.5, verb: 0.1 });
    tone(520, 0.07, { vol: 0.09, to: 820, verb: 0.05 });
  },
  bad() {
    if (!ok()) return;
    tone(330, 0.09, { type: 'square', vol: 0.06, verb: 0.05 });
    tone(247, 0.14, { type: 'square', vol: 0.06, when: 0.09, verb: 0.05 });
  },
  // Each cascade step climbs the scale, so chains "sing" upward.
  match(cascade = 1) {
    if (!ok()) return;
    const step = Math.min(cascade - 1, 12);
    const f = pent(523.25, step);
    // a crisp pop on every match…
    marimba(f, 0.45, { vol: 0.27, pan: (Math.random() - 0.5) * 0.6 });
    marimba(f * 1.5, 0.3, { vol: 0.12, when: 0.03, pan: (Math.random() - 0.5) * 0.6 });
    bubble(280 + step * 45, { vol: 0.22, when: 0.01, pan: (Math.random() - 0.5) * 0.8 });
    bubble(360 + step * 55, { vol: 0.16, when: 0.05, pan: (Math.random() - 0.5) * 0.8 });
    tone(f * 2, 0.05, { type: 'triangle', vol: 0.06, verb: 0, attack: 0.001 }); // click of the hit
    // …and the chain builds: a beat, then brass, then cymbals as it keeps going
    if (cascade >= 2) { kick(0, 0.28 + Math.min(0.15, step * 0.03)); sparkle(2 + step, { vol: 0.05, root: f * 2 }); }
    if (cascade >= 3) stab(f / 2, [0, 4, 7], 0.28, { vol: 0.06 + Math.min(0.05, step * 0.01), bright: 2600 + step * 300 });
    if (cascade >= 4) { snare(0.05, 0.16); cymbal(0.02, 0.05 + Math.min(0.06, step * 0.01), 0.7); }
  },
  special() {
    if (!ok()) return;
    riser(0.18, { vol: 0.15 });
    kick(0.14, 0.32);
    [0, 2, 4, 5].forEach((s, i) => bell(pent(784, s), 0.8, { vol: 0.2, when: 0.12 + i * 0.05, pan: -0.5 + i * 0.33 }));
    stab(523.25, [0, 4, 7, 12], 0.35, { vol: 0.08, when: 0.16, bright: 4200 });
    sparkle(6, { when: 0.16, vol: 0.06 });
    noise(0.35, { vol: 0.06, type: 'highpass', from: 4000, to: 9000, verb: 0.5, when: 0.15 });
  },
  zap() { // Wave: a rushing water sweep that whips across the stereo field
    if (!ok()) return;
    kick(0, 0.42, 50);
    noise(0.5, { vol: 0.36, from: 300, to: 5000, q: 1.2, pan: -0.8, verb: 0.35 });
    noise(0.5, { vol: 0.3, from: 400, to: 6000, q: 1.2, when: 0.05, pan: 0.8, verb: 0.35 });
    tone(1600, 0.35, { type: 'sawtooth', vol: 0.07, to: 180, verb: 0.25 });
    tone(2400, 0.25, { type: 'square', vol: 0.025, to: 400, verb: 0.2, when: 0.02 });
    sparkle(4, { when: 0.1, vol: 0.05 });
  },
  boom() { // Bubble Bomb: a big hit – sub drop, blast, crackle and a fizz of bubbles
    if (!ok()) return;
    tone(170, 0.6, { vol: 0.6, to: 32, verb: 0.3, attack: 0.001 });
    tone(55, 0.9, { vol: 0.25, to: 30, verb: 0.2, attack: 0.01 });
    noise(0.7, { vol: 0.38, type: 'lowpass', from: 2600, to: 90, verb: 0.45 });
    noise(0.25, { vol: 0.12, type: 'highpass', from: 3000, to: 1500, verb: 0.2, when: 0.02 });
    cymbal(0.03, 0.08, 1.0);
    for (let i = 0; i < 9; i++) bubble(300 + Math.random() * 700, { vol: 0.12, when: 0.08 + i * 0.04, pan: Math.random() * 2 - 1 });
  },
  rainbow() { // Pearl: a magic glissando that lands on a big shimmering chord
    if (!ok()) return;
    riser(0.3, { vol: 0.1 });
    for (let i = 0; i < 14; i++) bell(pent(523.25, i), 0.8, { vol: 0.11, when: i * 0.028, pan: -0.9 + i * 0.13 });
    const land = 14 * 0.028;
    kick(land, 0.35);
    stab(523.25, [0, 4, 7, 12, 16], 0.7, { vol: 0.06, when: land, bright: 5000 });
    cymbal(land, 0.09, 1.4);
    sparkle(12, { when: land, vol: 0.06, spread: 0.6 });
  },
  chessMove() { // wooden piece set down
    if (!ok()) return;
    tone(240, 0.07, { type: 'triangle', vol: 0.32, to: 170, verb: 0.08, attack: 0.001 });
    noise(0.035, { vol: 0.14, type: 'bandpass', from: 1800, to: 1200, q: 2, verb: 0 });
  },
  chessCapture() { // two pieces knock
    if (!ok()) return;
    tone(320, 0.06, { type: 'triangle', vol: 0.3, verb: 0.05, attack: 0.001 });
    tone(200, 0.1, { type: 'triangle', vol: 0.34, to: 140, when: 0.05, verb: 0.1, attack: 0.001 });
    noise(0.06, { vol: 0.18, type: 'bandpass', from: 2400, to: 900, q: 1.5, when: 0.04, verb: 0 });
  },
  chessCheck() {
    if (!ok()) return;
    bell(880, 0.5, { vol: 0.14, ratio: 2.4, index: 1.6 });
    bell(1175, 0.6, { vol: 0.1, ratio: 2.4, index: 1.6, when: 0.09 });
  },
  dice() { // a few clacks as the die tumbles, then it settles
    if (!ok()) return;
    for (let i = 0; i < 5; i++) {
      const w = i * 0.07 + Math.random() * 0.02;
      tone(300 + Math.random() * 500, 0.05, { type: 'triangle', vol: 0.18 - i * 0.02, when: w, verb: 0.05, attack: 0.001 });
      noise(0.03, { vol: 0.12, type: 'highpass', from: 2000, to: 3000, when: w, verb: 0 });
    }
    tone(180, 0.12, { vol: 0.25, when: 0.42, to: 120, verb: 0.1, attack: 0.001 });
  },
  card(pan = 0) { // a playing card sliding across felt
    if (!ok()) return;
    noise(0.11, { vol: 0.16, type: 'bandpass', from: 2600, to: 1200, q: 0.8, pan, verb: 0.04 });
    noise(0.02, { vol: 0.1, type: 'highpass', from: 4000, to: 4000, when: 0.09, pan, verb: 0 });
  },
  flip() { // a card snapped face up
    if (!ok()) return;
    noise(0.035, { vol: 0.22, type: 'highpass', from: 2200, to: 3500, verb: 0.05 });
    tone(420, 0.04, { type: 'triangle', vol: 0.05, to: 300, verb: 0 });
  },
  shuffle() { // a riffle shuffle / dealing
    if (!ok()) return;
    for (let i = 0; i < 14; i++) noise(0.025, { vol: 0.08 + Math.random() * 0.05, type: 'highpass', from: 2500 + Math.random() * 1500, to: 3000, when: i * 0.035 + Math.random() * 0.01, verb: 0.02 });
  },
  bluff() { // "BLUFF!" – a sharp table slap
    if (!ok()) return;
    tone(140, 0.18, { vol: 0.35, to: 70, verb: 0.15, attack: 0.001 });
    noise(0.08, { vol: 0.25, type: 'lowpass', from: 1800, to: 400, verb: 0.15 });
  },
  place() { // Reef Blocks: soft wooden "thock"
    if (!ok()) return;
    tone(190, 0.12, { vol: 0.32, to: 120, verb: 0.08, attack: 0.001 });
    noise(0.025, { vol: 0.12, type: 'highpass', from: 2500, to: 2500, verb: 0 });
  },
  lines(n = 1, combo = 1) { // Reef Blocks line clear
    if (!ok()) return;
    const root = pent(392, Math.min(combo - 1, 8));
    for (let i = 0; i < Math.min(n + 1, 5); i++) marimba(pent(root, i * 2), 0.5, { vol: 0.2, when: i * 0.07, pan: -0.5 + i * 0.25 });
    noise(0.3, { vol: 0.1, from: 600, to: 3000, q: 1, verb: 0.3 });
  },
  /** A quick rising flourish under a spoken cheer – bigger chains climb higher and shine more. */
  fanfare(tier = 3) {
    if (!ok()) return;
    const lift = Math.max(0, Math.min(3, Math.round(tier) - 3)); // 0..3
    const root = 392 * Math.pow(2, (lift * 2) / 12); // each step up is a whole tone higher
    // "ta-ta-TAAA": pickup stabs, then the big chord on a drum hit
    const pick = lift >= 2 ? [0, 0.09, 0.18] : [0, 0.1];
    pick.forEach((w, i) => { stab(root, [0, 4, 7], 0.12, { vol: 0.07, when: w, bright: 3000 }); if (lift >= 1) snare(w, 0.1 + i * 0.03); });
    const hit = pick[pick.length - 1] + 0.12;
    kick(hit, 0.45);
    stab(root * (lift >= 2 ? 1.5 : 1.335), [0, 4, 7, 12], 0.55 + lift * 0.2, { vol: 0.08 + lift * 0.015, when: hit, bright: 4000 + lift * 800 });
    bell(root * 4, 1, { vol: 0.1 + lift * 0.03, ratio: 2.76, index: 2, when: hit });
    cymbal(hit, 0.06 + lift * 0.03, 0.9 + lift * 0.3);
    sparkle(6 + lift * 4, { when: hit, vol: 0.05 + lift * 0.01, spread: 0.5 });
    if (lift >= 3) { riser(0.25, { vol: 0.09 }); kick(hit + 0.28, 0.35); stab(root * 2, [0, 4, 7], 0.5, { vol: 0.07, when: hit + 0.28, bright: 6000 }); }
  },
  coin() {
    if (!ok()) return;
    bell(1318.5, 0.35, { vol: 0.15, ratio: 2, index: 1.2 });
    bell(1975.5, 0.55, { vol: 0.15, ratio: 2, index: 1.2, when: 0.07 });
    sparkle(3, { when: 0.1, vol: 0.04, root: 2093, spread: 0.2 });
  },
  star(i) { // each star lands harder than the last
    if (!ok()) return;
    kick(0, 0.3 + i * 0.08);
    bell(pent(784, i * 2), 1.2, { vol: 0.24, ratio: 2.76, index: 2.5 });
    stab(pent(392, i * 2), [0, 4, 7], 0.35 + i * 0.15, { vol: 0.06 + i * 0.01, bright: 3500 + i * 700 });
    bubble(500 + i * 120, { vol: 0.15, when: 0.02 });
    sparkle(4 + i * 3, { when: 0.03, vol: 0.05 });
    if (i === 2) cymbal(0, 0.1, 1.6);
  },
  win() { // victory: a drum roll up into a brass fanfare and a cymbal crash
    if (!ok()) return;
    for (let i = 0; i < 8; i++) snare(i * 0.045, 0.05 + i * 0.012);
    const mel = [0, 2, 4, 5, 7];
    mel.forEach((s, i) => { marimba(pent(523.25, s), 0.5, { vol: 0.24, when: 0.36 + i * 0.1 }); brass(pent(523.25, s), 0.14, { vol: 0.06, when: 0.36 + i * 0.1 }); });
    const hit = 0.36 + 5 * 0.1;
    kick(hit, 0.55);
    stab(261.6, [0, 4, 7, 12, 16], 1.3, { vol: 0.08, when: hit, bright: 5000 });
    [261.6, 329.6, 392].forEach((f) => tone(f, 1.6, { type: 'triangle', vol: 0.08, when: hit, attack: 0.05, verb: 0.5 }));
    bell(1046.5, 1.6, { vol: 0.2, when: hit });
    cymbal(hit, 0.14, 2);
    sparkle(16, { when: hit, vol: 0.06, spread: 0.9 });
  },
  lose() {
    if (!ok()) return;
    [392, 370, 349, 311].forEach((f, i) => tone(f, i === 3 ? 0.7 : 0.28, { type: 'triangle', vol: 0.16, when: i * 0.26, to: i === 3 ? f * 0.85 : undefined, verb: 0.3 }));
  },
  // ---- Pickleball
  pock(power = 0.5, pan = 0) { // a paddle meets a hollow plastic ball: the signature "pock"
    if (!ok()) return;
    const f = 820 + power * 520;
    tone(f, 0.055, { type: 'triangle', vol: 0.16 + power * 0.16, to: f * 0.5, pan, verb: 0.14, attack: 0.001 });
    tone(f * 2.4, 0.022, { type: 'sine', vol: 0.06 + power * 0.06, pan, verb: 0.04, attack: 0.001 });
    noise(0.03, { vol: 0.08 + power * 0.1, type: 'bandpass', from: 2600, to: 1300, q: 2.4, pan, verb: 0.08 });
  },
  courtBounce(pan = 0, vol = 1) { // the ball skips off the court
    if (!ok()) return;
    tone(380, 0.06, { type: 'sine', vol: 0.11 * vol, to: 230, pan, verb: 0.06, attack: 0.001 });
    noise(0.022, { vol: 0.05 * vol, type: 'bandpass', from: 1700, to: 900, q: 2, pan, verb: 0.04 });
  },
  netCord() { // into the tape and mesh
    if (!ok()) return;
    noise(0.2, { vol: 0.15, type: 'lowpass', from: 1100, to: 260, q: 1, verb: 0.1 });
    tone(150, 0.14, { type: 'triangle', vol: 0.1, to: 90, verb: 0.05 });
  },
  whistle(long = false) { // the referee's pea whistle: two close tones beat into a trill
    if (!ok()) return;
    const d = long ? 0.55 : 0.26;
    tone(2650, d, { type: 'sine', vol: 0.06, verb: 0.15, attack: 0.01 });
    tone(2735, d, { type: 'sine', vol: 0.05, verb: 0.15, attack: 0.01 });
  },
  applause(big = false) { // the stands clap
    if (!ok()) return;
    const n = big ? 26 : 12;
    for (let i = 0; i < n; i++) noise(0.035, { vol: (big ? 0.07 : 0.05) * (0.6 + Math.random() * 0.4), when: i * 0.045 + Math.random() * 0.05, type: 'bandpass', from: 1200 + Math.random() * 1400, to: 900, q: 1.2, pan: Math.random() * 1.6 - 0.8, verb: 0.35 });
    if (big) sparkle(6, { vol: 0.035, when: 0.1 });
  },
};

export function haptic(ms = 15) {
  if (settings.haptics && navigator.vibrate) {
    try { navigator.vibrate(ms); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------- music
// A gentle, endlessly varying marimba groove (I–vi–IV–V in C) with a soft
// bass and pad, scheduled ahead on the audio clock so timing never drifts.
const CHORDS = [
  { root: 261.63, notes: [0, 4, 7] }, // C
  { root: 220.0, notes: [0, 3, 7] }, // Am
  { root: 174.61, notes: [0, 4, 7] }, // F
  { root: 196.0, notes: [0, 4, 7] }, // G
];
const BPM = 92;
let nextTime = 0;
let step = 0;

function scheduleStep(t) {
  const eighth = 60 / BPM / 2;
  const bar = Math.floor(step / 8) % CHORDS.length;
  const pos = step % 8;
  const ch = CHORDS[bar];
  const semis = (s) => Math.pow(2, s / 12);
  const when = t - ctx.currentTime;
  if (pos === 0) {
    tone(ch.root / 2, eighth * 7, { type: 'triangle', vol: 0.55, when, attack: 0.02, verb: 0.1, bus: musicBus });
    for (const n of ch.notes) tone(ch.root * semis(n), eighth * 8, { type: 'sine', vol: 0.12, when, attack: 0.25, verb: 0.6, bus: musicBus });
  }
  if (pos === 4) tone(ch.root / 2 * 1.5, eighth * 3, { type: 'triangle', vol: 0.35, when, attack: 0.02, verb: 0.1, bus: musicBus });
  // melody: arpeggio with gentle variation every other lap
  const lap = Math.floor(step / 32);
  const pattern = lap % 2 ? [0, 2, 1, 2, 0, 1, 2, 1] : [0, 1, 2, 1, 2, 1, 0, 2];
  if (!(lap % 3 === 2 && pos % 2 === 1)) {
    const n = ch.notes[pattern[pos]] + (pos >= 4 ? 12 : 0);
    marimba(ch.root * 2 * semis(n) / 2, 0.6, { vol: 0.5, when, pan: pos % 2 ? 0.3 : -0.3, verb: 0.5, bus: musicBus });
  }
  step++;
}

// Night lullaby (cozy mode): slow lo-fi seventh chords, a warm electric-piano
// pad, a soft bass and a sparse, sleepy melody. Same clock as the day tune.
const NIGHT_BPM = 62;
const NIGHT_CHORDS = [
  { root: 174.61, notes: [0, 4, 7, 11] }, // Fmaj7
  { root: 164.81, notes: [0, 3, 7, 10] }, // Em7
  { root: 146.83, notes: [0, 3, 7, 10] }, // Dm7
  { root: 130.81, notes: [0, 4, 7, 11] }, // Cmaj7
];
const NIGHT_MELODY = [[2, 2], [5, 3], [3, 1], [6, 2], [1, 3], [4, 2], [6, 0], [2, 1]]; // [eighth in bar, chord tone]
function scheduleNightStep(t) {
  const eighth = 60 / NIGHT_BPM / 2;
  const bar = Math.floor(step / 8) % NIGHT_CHORDS.length;
  const pos = step % 8;
  const ch = NIGHT_CHORDS[bar];
  const semis = (x) => Math.pow(2, x / 12);
  const when = t - ctx.currentTime;
  if (pos === 0) {
    tone(ch.root / 2, eighth * 7.5, { type: 'sine', vol: 0.5, when, attack: 0.08, verb: 0.2, bus: musicBus });
    ch.notes.forEach((n, i) => tone(ch.root * semis(n), eighth * 8.5, { type: i % 2 ? 'sine' : 'triangle', vol: 0.07, when: when + i * 0.03, attack: 0.6, verb: 0.9, bus: musicBus, pan: i % 2 ? 0.25 : -0.25 }));
  }
  const lap = Math.floor(step / 32);
  for (const [p, k] of NIGHT_MELODY.slice((lap % 2) * 4, (lap % 2) * 4 + 4)) {
    if (p !== pos) continue;
    const f = ch.root * 2 * semis(ch.notes[k % ch.notes.length]);
    tone(f, eighth * 3, { type: 'sine', vol: 0.16, when, attack: 0.03, verb: 0.85, bus: musicBus, pan: (k - 1.5) * 0.2 });
    tone(f * 2, eighth * 1.2, { type: 'sine', vol: 0.025, when, attack: 0.01, verb: 0.9, bus: musicBus }); // soft "tine"
  }
  step++;
}

function startMusic() {
  if (!ctx || musicTimer) return;
  nextTime = ctx.currentTime + 0.1;
  musicTimer = setInterval(() => {
    const eighth = 60 / (night ? NIGHT_BPM : BPM) / 2;
    while (nextTime < ctx.currentTime + 0.25) {
      if (night) scheduleNightStep(nextTime);
      else scheduleStep(nextTime);
      nextTime += eighth;
    }
  }, 60);
}

/** A sleepy otter's purr: low, rumbly, amplitude-wobbling noise. */
export function purr(seconds = 1.4) {
  if (!ctx || !settings.sfx) return;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = last * 4; }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
  const am = ctx.createGain(); am.gain.value = 0.5;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 24;
  const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.45;
  lfo.connect(lfoAmt); lfoAmt.connect(am.gain);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.9, t + 0.15);
  g.gain.setTargetAtTime(0.0001, t + seconds - 0.4, 0.15);
  src.connect(lp); lp.connect(am); am.connect(g); g.connect(sfxBus);
  src.start(t); lfo.start(t); src.stop(t + seconds); lfo.stop(t + seconds);
}

export function stopMusic() {
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = null;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend();
    else {
      ctx.resume();
      nextTime = ctx.currentTime + 0.1; // don't burst-play missed notes
    }
  });
}

/** Silence every game sound (sfx, music, cozy ambience) while an ad plays. */
export function pauseAudio(paused) {
  if (!ctx) return;
  try { if (paused) ctx.suspend(); else ctx.resume(); } catch { /* ignore */ }
}
