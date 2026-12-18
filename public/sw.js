// Offline support: cache the app shell, serve it cache-first, and never
// cache API calls (leaderboards must be live).
const VERSION = 'tidepop-v103';
const SHELL = [
  './', 'index.html', 'config.js', 'manifest.webmanifest', 'css/style.css',
  'js/main.js', 'js/perf.js', 'js/engine.js', 'js/rng.js', 'js/levels.js', 'js/level-tuning.js', 'js/modes.js',
  'js/storage.js', 'js/audio.js', 'js/voice.js', 'js/api.js', 'js/ui.js', 'js/creatures.js', 'js/matchview.js',
  'js/achievements.js', 'js/arcade/index.js', 'js/arcade/stack.js', 'js/arcade/stack-view.js', 'js/arcade/chess.js', 'js/arcade/chess-view.js', 'js/arcade/chess-ai.js', 'js/arcade/chess-worker.js', 'js/arcade/chess-puzzles.js', 'js/arcade/chess-pieces.js', 'js/arcade/table.js', 'js/arcade/ludo.js', 'js/arcade/ludo-view.js', 'js/arcade/bluff.js', 'js/arcade/bluff-view.js', 'js/arcade/bluff-online.js', 'js/arcade/fx.js', 'js/arcade/tictac.js', 'js/arcade/tictac-view.js', 'js/arcade/eels.js', 'js/arcade/eels-view.js', 'js/arcade/quiz.js', 'js/arcade/quiz-view.js', 'js/arcade/quiz-bank.js', 'js/arcade/words-bank.js', 'js/arcade/reefquiz.js', 'js/arcade/reefquiz-view.js', 'js/arcade/wordwise.js', 'js/arcade/wordwise-view.js', 'js/arcade/solitaire.js', 'js/arcade/solitaire-view.js', 'js/arcade/wordreef.js', 'js/arcade/wordreef-view.js', 'js/arcade/wordreef-dict.js', 'js/arcade/wordreef-common.js', 'js/arcade/carrom.js', 'js/arcade/carrom-view.js', 'js/arcade/teenpatti.js', 'js/arcade/teenpatti-view.js', 'js/arcade/reefrush.js', 'js/arcade/reefrush-view.js', 'js/arcade/slicesplash.js', 'js/arcade/slicesplash-view.js', 'js/arcade/eightball.js', 'js/arcade/eightball-view.js', 'js/arcade/pool-cues.js', 'js/arcade/shadowtide.js', 'js/arcade/shadowtide-view.js', 'js/arcade/pickleball.js', 'js/arcade/pickleball-view.js', 'js/arcade/bubblewrap.js', 'js/cozy.js', 'js/festivals.js', 'js/scenes.js', 'js/cloud.js', 'js/ads.js', 'js/install.js', 'js/playtime.js', 'js/reefscene.js', 'js/sunny.js', 'js/mapscene.js', 'js/pool.js', 'js/liveops.js', 'js/league.js', 'privacy.html', 'js/versus.js', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never
  // installs a mix of fresh and stale files
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.includes('/api/') || url.origin !== location.origin) return;
  // stale-while-revalidate for the app shell
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => cached || (e.request.mode === 'navigate' ? cache.match('index.html') : undefined));
      return cached || network;
    }),
  );
});
