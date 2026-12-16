// Keeps phones cool. Imported first by main.js, so it runs before anything draws.
//
// 1. Frame cap. Phones with 90/120 Hz screens fire requestAnimationFrame 90–120
//    times a second, and every game here redraws its whole canvas each frame.
//    Nothing needs more than 60, so we wrap requestAnimationFrame and skip the
//    extra vsyncs. It drops to 30 fps when the battery is low and not charging.
// 2. Resolution. Game boards draw at the screen's real pixel density (up to
//    3x) so text and pieces stay sharp; a lower ratio gets stretched by the
//    browser and looks soft. Background scenes ask for less (pixelRatio(2)).

const nativeRaf = window.requestAnimationFrame?.bind(window);
const nativeCancel = window.cancelAnimationFrame?.bind(window);

let frameMs = 1000 / 60;
let queue = new Map();
let nextId = 1;
let scheduled = false;
let last = 0;

function tick(now) {
  const gap = now - last;
  if (gap > 250) last = now - frameMs; // first frame, or back from the background
  if (now - last < frameMs - 1.5) { nativeRaf(tick); return; } // too soon: skip this vsync
  // keep the phase so 90 Hz screens alternate evenly instead of drifting to 45 fps
  last = now - ((now - last) % frameMs);
  scheduled = false;
  const q = queue;
  queue = new Map();
  for (const cb of q.values()) {
    try { cb(now); } catch (e) { setTimeout(() => { throw e; }); }
  }
}

if (nativeRaf && nativeCancel) {
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.set(id, cb);
    if (!scheduled) { scheduled = true; nativeRaf(tick); }
    return id;
  };
  window.cancelAnimationFrame = (id) => { queue.delete(id); };
}

const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** devicePixelRatio, capped at `max` (never above 3). Game boards pass 3 to stay crisp. */
export function pixelRatio(max = 2) {
  const dpr = window.devicePixelRatio || 1;
  return Math.min(dpr, max, 3);
}

/** True on touch devices: used to turn off costly extras like soft shadows. */
export const isPhone = coarse;

// low battery and unplugged: 30 fps
navigator.getBattery?.().then((b) => {
  const apply = () => { frameMs = 1000 / (!b.charging && b.level <= 0.2 ? 30 : 60); };
  apply();
  b.addEventListener('levelchange', apply);
  b.addEventListener('chargingchange', apply);
}).catch(() => {});
