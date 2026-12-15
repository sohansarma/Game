// Anonymous play-time: how long people spend in each game and per visit.
// Only "game X, N seconds" is sent – no player id, name or device – and it is
// added to the same daily tallies as the other stats (see /api/event).
// Time only counts while the page is on screen.
import { track } from './api.js';
import { currentScreen } from './ui.js';

const MIN_SECS = 5;        // ignore taps in and straight back out
const MAX_SECS = 4 * 3600; // a forgotten open tab isn't play time

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const hidden = () => typeof document !== 'undefined' && document.hidden;

let play = null;  // { id, screen, ms, since, sent, counted }
let visit = null; // { ms, since }

function run(t) { if (t.since != null) { t.ms += clock() - t.since; t.since = null; } }
function resume(t) { if (t && t.since == null && !hidden()) t.since = clock(); }
const secs = (t) => Math.min(MAX_SECS, Math.round(t.ms / 1000));

/** A round of game `id` starts now (each new round – "play again" too – counts once). */
export function startPlay(id) {
  stopPlay();
  play = { id, screen: currentScreen(), ms: 0, since: null, sent: 0, counted: false };
  resume(play);
}

// Send the round's unsent seconds. The round is counted with its first report
// (which may come when the app goes to the background and is never reopened).
function sendPlay() {
  run(play);
  const total = secs(play), rest = total - play.sent;
  if (total < MIN_SECS || (rest <= 0 && play.counted)) return;
  track('play', play.id, Math.max(0, rest), play.counted ? 0 : 1);
  play.sent = total;
  play.counted = true;
}

/** The current round is over (left the game screen, or a new round began). */
export function stopPlay() {
  if (!play) return;
  sendPlay();
  play = null;
}

function flushVisit() {
  if (!visit) return;
  run(visit);
  const s = secs(visit);
  if (s >= MIN_SECS) track('visit', '-', s, 1);
  visit = { ms: 0, since: null };
}

export function initPlaytime() {
  if (typeof window === 'undefined' || visit) return;
  visit = { ms: 0, since: null };
  resume(visit);
  // leaving a game screen for any other screen ends the round
  window.addEventListener('tp-screen', (e) => { if (play && e.detail !== play.screen) stopPlay(); });
  document.addEventListener('visibilitychange', () => {
    if (hidden()) {
      // the app may never come back (phones kill background tabs), so send what we have now
      if (play) sendPlay();
      flushVisit(); // each time Tidepop is on screen counts as one visit
    } else {
      resume(play);
      resume(visit);
    }
  });
  window.addEventListener('pagehide', () => { stopPlay(); flushVisit(); });
}
