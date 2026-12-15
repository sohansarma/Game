// Where the leaderboard API lives.
//  ''                      → same server that serves the game (default, `npm start`)
//  'https://my-api.example' → separate API host (e.g. game on GitHub Pages, API on Render/Fly)
// If the API can't be reached the game still works fully offline with
// local best scores, and queued submissions are sent when it comes back.
// The copy on GitHub Pages has no server of its own: it uses the one at tidepop.in.
window.TIDEPOP_API = window.TIDEPOP_API ?? (location.hostname.endsWith('github.io') ? 'https://tidepop.in' : '');

// Ads (Google AdSense – H5 Games Ads). Off until `client` is your publisher
// ID from https://adsense.google.com (Account → Settings → Account information).
// Keep `test: true` until Google approves the site, then set it to false.
// See docs/ads.md for the full setup.
window.TIDEPOP_ADS = window.TIDEPOP_ADS ?? {
  client: 'ca-pub-7040787543196311',
  test: true,
};

// Keep Chrome's "install this app" offer for the home-screen banner (js/install.js);
// it can arrive before the game's scripts have loaded.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__tpInstallPrompt = e; });
