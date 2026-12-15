// "Add Tidepop to your home screen" – a small banner on the hub for players
// who are still in the browser.
//  • Chrome / Edge / Samsung (Android + desktop): the browser hands us an install
//    prompt (beforeinstallprompt); the banner's button opens it.
//  • iPhone / iPad: Safari has no prompt, so the button shows the Share → Add to
//    Home Screen steps instead.
//  • Anywhere else, or when already running as the installed app: nothing.
// The prompt can fire before this module loads, so config.js keeps it in
// window.__tpInstallPrompt for us.
import { load, update } from './storage.js';
import { track, inArtifact } from './api.js';

const SNOOZE_DAYS = 7;
let prompt = typeof window !== 'undefined' ? window.__tpInstallPrompt || null : null;
const listeners = new Set();
const changed = () => listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });

export function isStandalone() {
  try {
    return navigator.standalone === true
      || matchMedia('(display-mode: standalone)').matches
      || matchMedia('(display-mode: fullscreen)').matches
      || matchMedia('(display-mode: minimal-ui)').matches
      || document.referrer.startsWith('android-app://');
  } catch { return false; }
}

export function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function initInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own banner instead of Chrome's mini-bar
    prompt = e;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    update((d) => { d.appInstalled = true; });
    track('install', 'done');
    changed();
  });
  // an "open" from the installed app – lets the stats page show how many play as an app
  if (isStandalone() && !load().appInstalled) update((d) => { d.appInstalled = true; });
}

/** 'prompt' (one-tap install), 'ios' (show steps) or null (don't offer). */
export function installMode() {
  if (inArtifact() || isStandalone()) return null;
  if (prompt) return 'prompt';
  if (isIOS()) return 'ios';
  return null;
}

/** Should the hub show the banner right now? */
export function showInstallBanner() {
  const mode = installMode();
  if (!mode) return false;
  const s = load();
  if (!s.onboarded) return false;
  // on iPhone we can't tell if it's already on the home screen, so be gentler there
  if (mode === 'ios' && s.appInstalled) return false;
  return !(s.installSnoozeUntil > Date.now());
}

function snooze(days = SNOOZE_DAYS) {
  update((d) => { d.installSnoozeUntil = Date.now() + days * 86400000; });
  changed();
}

/** "Not now" on the banner: hide it for a week. */
export function snoozeInstall() {
  track('install', 'later');
  snooze();
}

/** iPhone: Safari can't tell us if Tidepop is already on the Home Screen, so once
 *  the player has seen the steps we assume they used them and stay quiet longer. */
export function sawIosSteps() {
  snooze(30);
}

/** Opens the browser's install dialog. Resolves 'accepted', 'dismissed' or 'unavailable'. */
export async function promptInstall() {
  if (!prompt) return 'unavailable';
  const p = prompt;
  prompt = null; // a prompt can only be used once
  try {
    await p.prompt();
    const { outcome } = await p.userChoice;
    track('install', outcome === 'accepted' ? 'accept' : 'dismiss');
    if (outcome !== 'accepted') snooze();
    changed();
    return outcome;
  } catch {
    changed();
    return 'unavailable';
  }
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
