// Sunny reef, the daytime look: a living underwater scene behind the menus
// (sun through the surface, light rays, caustics, a school of fish, kelp,
// bubbles, a manta now and then). It runs only while no cozy vibe is on and
// only behind menu screens, never during a game, and pauses in the background.

import { Scene } from './scenes.js';
import { cozyActive, onCozyChange } from './cozy.js';
import { isPhone } from './perf.js';

const MENUS = new Set(['hub', 'home', 'achievements', 'album', 'leaderboard', 'league', 'pass', 'settings', 'wardrobe']);

let screen = 'hub', reduced = false, scene = null, el = null, raf = 0, last = 0;

function wanted() {
  return !cozyActive() && MENUS.has(screen);
}

function size() {
  if (scene) scene.resize(window.innerWidth, window.innerHeight);
}

function frame(now) {
  raf = requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  if (isPhone && now - last < 30) return; // a soft backdrop: 30 fps is plenty on phones
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  scene.frame(dt, now, { reducedMotion: reduced });
}

function start() {
  const bg = document.getElementById('bg');
  if (!bg) return;
  if (!el) {
    el = document.createElement('canvas');
    el.id = 'sunny-reef';
    el.setAttribute('aria-hidden', 'true');
    bg.appendChild(el);
    scene = new Scene(el);
    scene.vibe = 'reef';
    window.addEventListener('resize', size);
    size();
  }
  // fade in on the next frame so the transition runs
  requestAnimationFrame(() => el?.classList.add('on'));
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
}

function stop() {
  cancelAnimationFrame(raf);
  raf = 0;
  el?.classList.remove('on');
}

function sync() {
  if (wanted()) start();
  else stop();
}

export function initSunny(settings) {
  reduced = !!settings?.reducedMotion;
  screen = document.querySelector('.screen.active')?.id.replace('screen-', '') || screen;
  onCozyChange(sync);
  window.addEventListener('tp-screen', (e) => { screen = e.detail; sync(); });
  sync();
}

export function configureSunny(settings) {
  reduced = !!settings?.reducedMotion;
}
