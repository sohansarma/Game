// Builds Tidepop's plain web pages into public/: About, Contact, Terms, a guide
// page for every game (games/<id>.html, using each game's own "How to play"
// text) and sitemap.xml. These are real HTML pages that work without
// JavaScript, so people and search engines can read what Tidepop is.
//
//   node scripts/build-pages.mjs     (run again after adding or changing a game)
//
// tests/pages.test.js checks the output is up to date.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SITE = 'https://tidepop.in';
const UPDATED = '2026-12-18'; // the date the About/Terms text last changed
const AD_CLIENT = /client:\s*'(ca-pub-\d+)'/.exec(readFileSync(path.join(ROOT, 'config.js'), 'utf8'))?.[1] || '';

// The game views expect a browser; give them just enough of one to load.
const mem = {};
const quiet = () => {};
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
globalThis.document ??= { addEventListener: quiet, createElement: () => ({ getContext: () => null, style: {} }), querySelector: () => null, hidden: false };
if (!globalThis.navigator?.userAgent) Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', onLine: true }, configurable: true });
globalThis.addEventListener ??= quiet;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: quiet });

const { ARCADE } = await import('../public/js/arcade/index.js');

// Games whose rules screen lives elsewhere in the app.
const EXTRA_HOW = {
  quiz: `<div class="tip">🧠 A survival quiz: answer general-knowledge questions with <b>3 hearts</b>. Pick one of four answers before the clock runs out – a wrong answer or a timeout costs a heart.</div>
<div class="tip">⚡ Quick answers score more, and a streak of right answers multiplies your points. Every fifth question is a <b>quick-maths flash</b>, made fresh for every run.</div>
<div class="tip">🔥 <b>Bold</b> doubles the points for one answer, but a miss costs two hearts. <b>50:50</b> removes two wrong answers; you earn more as you level up (every 10 right answers).</div>
<div class="tip">❤️ Hearts come back as you go, but the clock gets shorter. At the end you see the questions you missed, with the right answers.</div>`,
  words: `<div class="tip">📖 Learn a new word with every question. There are three kinds: <b>what does it mean</b>, <b>which word fits</b> the meaning, and <b>fill the gap</b> in an example sentence.</div>
<div class="tip">📚 After each answer a card shows the word's meaning and an example, so even a miss teaches you something.</div>
<div class="tip">❤️ Same survival rules as Reef Quiz: 3 hearts, quicker answers score more, streaks multiply, and 🔥 Bold doubles one answer's points (a miss costs two hearts).</div>`,
};

/** Short, factual intros for the guide pages. */
// games you can play against a friend online, with a short code
const ONLINE = {
  eightball: '<b>Play a friend online:</b> one table on two phones, first to 1, 2, 3 or 5 racks. Share a 5-letter code and take turns – every shot plays out on both screens.',
  wordreef: '<b>Word race with a friend:</b> you both get the same letters on your own phones, 20 words each. Watch their score climb live – the higher score wins.',
};
const INTRO = {
  chess: 'Classic chess against a ladder of computer opponents, daily puzzles, and games with friends on the same device or online.',
  ludo: 'The family race game: roll, move your four tokens home, and send opponents back to the start. Play against bots or friends.',
  bluff: 'A card game of nerve: play cards face down, claim what they are, and call out anyone you think is lying.',
  stack: 'A one-tap timing game: drop each floor on the tower below. Perfect drops keep the floor wide; misses trim it.',
  tictac: 'Noughts and crosses with shells: get three in a row against eight bots, in the classic mode or the fading mode where old marks disappear.',
  eels: 'A snakes-and-ladders race to square 100: climb the kelp ladders and slide down the eels.',
  quiz: 'Quick-fire general-knowledge trivia. How long can you keep your streak going?',
  words: 'A vocabulary quiz that teaches as you play: every question is a new word with its meaning and an example.',
  solitaire: 'Classic Klondike patience: build the four foundations from ace to king, one calm deal at a time.',
  wordreef: 'A relaxed word puzzle: swipe through touching letter bubbles to spell words. Long words score far more, and there is no timer.',
  carrom: 'The table game of flicks and cuts: aim the striker, pocket your coins, and cover the queen.',
  teenpatti: 'A three-card game of nerve, played with virtual chips: play blind or seen, raise, and bluff your way to the pot. There is no real money: chips have no cash value.',
  reefrush: 'A colour-and-number card game: match the top card, play action cards, and shout RUSH when you are down to your last card.',
  slicesplash: 'Swipe to slice flying fruit and build combos, and stay away from the puffer fish.',
  eightball: 'Eight-ball pool with spin, against a ladder of bots that get sharper as you climb.',
  shadowtide: 'One-on-one silhouette duels against a ladder of sea fighters: jab, kick, block and time your special move.',
  pickleball: 'Pickleball with the real rules (two-bounce rule, kitchen, side-out or rally scoring) against eight sea pros.',
};

/** What people in the US, UK and elsewhere type into search for each game:
 *  `q` goes in the page title, `aka` lists the other names the game goes by
 *  (UK and US names differ for several), `genre` feeds the structured data. */
const SEO = {
  chess: { q: 'Chess Online Free – vs Computer or Friends', aka: 'Chess vs computer, chess puzzles, two-player chess', genre: 'Board game' },
  ludo: { q: 'Ludo Online Free – With Friends on WhatsApp or vs Computer', aka: 'Ludo game, ludo with friends online, Pachisi-style race game for 2–4 players', genre: 'Board game' },
  bluff: { q: 'Bluff Card Game Online Free – Play with Friends', aka: 'Bluff (India), Cheat (UK), I Doubt It', genre: 'Card game' },
  stack: { q: 'Stack Tower Game Online Free', aka: 'Stacker, tower stacking game, block stack', genre: 'Arcade' },
  tictac: { q: 'Tic-Tac-Toe Online Free (Zero Kata / Noughts and Crosses)', aka: 'Zero kata (India), noughts and crosses (UK), tic-tac-toe, XO', genre: 'Board game' },
  eels: { q: 'Snakes and Ladders Online Free (Saanp Seedhi)', aka: 'Saanp seedhi (Hindi), snakes and ladders, a race to 100', genre: 'Board game' },
  quiz: { q: 'GK Quiz Online Free – General Knowledge Trivia', aka: 'GK quiz, general knowledge quiz, trivia game, pub quiz', genre: 'Trivia' },
  words: { q: 'English Vocabulary Quiz Online Free – Learn New Words', aka: 'English word meaning quiz, vocabulary builder, word practice for exams', genre: 'Word game' },
  solitaire: { q: 'Solitaire Online Free – Classic Klondike', aka: 'Klondike solitaire, patience (UK), card solitaire', genre: 'Card game' },
  wordreef: { q: 'Word Puzzle Game Online Free – Swipe Letters', aka: 'Word search, letter swipe, word connect', genre: 'Word game' },
  carrom: { q: 'Carrom Board Game Online Free', aka: 'Carrom board, karrom, carom, finger billiards', genre: 'Board game' },
  teenpatti: { q: 'Teen Patti Online Free (3 Patti) – No Real Money', aka: '3 Patti, flush (India), three card brag (UK)', genre: 'Card game' },
  reefrush: { q: 'Colour Match Card Game Online Free', aka: 'Crazy eights style shedding card game', genre: 'Card game' },
  slicesplash: { q: 'Fruit Slicing Game Online Free', aka: 'Fruit slice, swipe-to-slice arcade game', genre: 'Arcade' },
  eightball: { q: '8 Ball Pool Online Free – vs Computer', aka: 'Eight-ball, pool, billiards', genre: 'Sports' },
  shadowtide: { q: 'Fighting Game Online Free – Silhouette Duels', aka: 'One-on-one fighting game, shadow fight style duels', genre: 'Fighting' },
  pickleball: { q: 'Pickleball Game Online Free – Real Rules', aka: 'Pickleball, paddle sport game', genre: 'Sports' },
};

/** A <script type="application/ld+json"> block (escaped so it can't close the tag). */
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

// Cloudflare serves about.html at /about (and redirects the .html address), so
// canonical links and the sitemap use the clean form.
const clean = (file) => file.replace(/index\.html$/, '').replace(/\.html$/, '');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NAV = [['/games/', 'Games'], ['/about.html', 'About'], ['/contact.html', 'Contact'], ['/privacy.html', 'Privacy']];

function page({ file, title, description, body, depth = 0, current = '', head = '' }) {
  const url = SITE + '/' + clean(file);
  const up = depth ? '../' : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${AD_CLIENT ? `<meta name="google-adsense-account" content="${AD_CLIENT}">\n` : ''}<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Tidepop">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/icons/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/icons/og.png">
${head ? head + '\n' : ''}<link rel="icon" href="${up}icons/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${up}icons/apple-touch-icon.png">
<meta name="theme-color" content="#071a33">
<link rel="stylesheet" href="${up}css/pages.css">
</head>
<body>
<header class="top"><nav aria-label="Site">
<a class="brand" href="/">🐚 Tide<span>pop</span></a>
${NAV.map(([href, label]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
</nav></header>
<main>
${body.trim()}
</main>
<footer><div>
<span>© ${UPDATED.slice(0, 4)} Tidepop</span>
<a href="/">Play</a><a href="/games/">Games</a><a href="/about.html">About</a><a href="/contact.html">Contact</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a>
</div></footer>
</body>
</html>
`;
}

const out = new Map(); // file → html
const add = (file, html) => out.set(file, html);

// ---------------------------------------------------------------- games
const games = [];
for (const g of ARCADE) {
  let how = EXTRA_HOW[g.id] || '';
  if (!how) {
    try { how = (await import(`../public/js/arcade/${g.id}-view.js`)).HOW || ''; } catch { /* no view module */ }
  }
  if (!how) throw new Error(`No "How to play" text for ${g.id}: add it to EXTRA_HOW in scripts/build-pages.mjs`);
  if (!INTRO[g.id]) throw new Error(`No intro for ${g.id}: add it to INTRO in scripts/build-pages.mjs`);
  if (!SEO[g.id]) throw new Error(`No search title for ${g.id}: add it to SEO in scripts/build-pages.mjs`);
  games.push({ ...g, how });
}

for (const g of games) {
  const seo = SEO[g.id];
  const url = `${SITE}/games/${g.id}`;
  const description = `${INTRO[g.id]} Free to play in your browser on Tidepop: no download, no sign-up.`;
  add(`games/${g.id}.html`, page({
    file: `games/${g.id}.html`, depth: 1, current: '/games/',
    title: `Play ${seo.q} | Tidepop`,
    description,
    head: ld({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'VideoGame', name: g.title, url, description, genre: seo.genre, alternateName: seo.aka,
          image: `${SITE}/icons/og.png`, inLanguage: 'en', isAccessibleForFree: true,
          gamePlatform: ['Web browser', 'Android', 'iOS'], applicationCategory: 'GameApplication', operatingSystem: 'Any',
          playMode: ['SinglePlayer', 'MultiPlayer'],
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          publisher: { '@type': 'Organization', name: 'Tidepop', url: SITE + '/' },
        },
        {
          '@type': 'BreadcrumbList', itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Games', item: `${SITE}/games/` },
            { '@type': 'ListItem', position: 2, name: g.title, item: url },
          ],
        },
      ],
    }),
    body: `
<p class="muted"><a href="/games/">All games</a> › ${esc(g.title)}</p>
<h1>${g.icon} ${esc(g.title)}</h1>
<p class="lead">${esc(INTRO[g.id])}</p>
<p class="muted">Also known as: ${esc(seo.aka)}.</p>
<a class="play" href="/#play-${g.id}">▶ Play ${esc(g.title)} free</a>
<h2>How to play</h2>
${g.how.trim()}
<h2>Ways to play</h2>
<ul>
<li><b>Daily challenge:</b> everyone gets the same start each day, so you can compare scores fairly.</li>
<li><b>Weekly tournament and all-time board:</b> your best runs climb the leaderboards. Every score is checked by replaying the game on our server, so the boards stay fair.</li>
${ONLINE[g.id] ? `<li>${ONLINE[g.id]}</li>\n` : ''}<li><b>Challenge a friend:</b> send a link and your friend plays the exact same game you did.</li>
</ul>
<p class="muted">Tidepop runs in any modern browser on phones, tablets and computers. No download or account is needed.</p>
`,
  }));
}

add('games/index.html', page({
  file: 'games/index.html', depth: 1, current: '/games/',
  title: 'Free Online Games – No Download, Play in Your Browser | Tidepop',
  description: `Every game on Tidepop, with how-to-play guides: ${games.map((g) => g.title).join(', ')} and Shell Swap.`,
  body: `
<h1>All games</h1>
<p class="lead">${games.length + 1} free games to play in your browser. Pick one to read how it works, then jump straight in.</p>
<ul class="grid">
<li><a href="/"><span class="ic">🐚</span><b>Shell Swap</b><small>Match-3 adventure · endless levels</small></a></li>
${games.map((g) => `<li><a href="${g.id}.html"><span class="ic">${g.icon}</span><b>${esc(g.title)}</b><small>${esc(g.tagline)}</small></a></li>`).join('\n')}
</ul>
`,
}));

// ---------------------------------------------------------------- about
add('about.html', page({
  file: 'about.html', current: '/about.html',
  title: 'About Tidepop – a cozy arcade by the sea',
  description: 'What Tidepop is, how it works and what we care about: free games, fair leaderboards, no ads during play and as little data as possible.',
  body: `
<h1>About Tidepop</h1>
<p class="lead">Tidepop is a free, cozy arcade by the sea: ${games.length + 1} games you can play in any browser, with daily challenges, fair leaderboards and friends to play against.</p>

<h2>What you can play</h2>
<p>Classics such as <a href="/games/chess.html">Chess</a>, <a href="/games/ludo.html">Ludo</a>, <a href="/games/carrom.html">Carrom</a>, <a href="/games/eightball.html">pool</a> and <a href="/games/solitaire.html">Solitaire</a>; quick arcade games such as <a href="/games/stack.html">Reef Tower</a> and <a href="/games/slicesplash.html">Slice Splash</a>; sports such as <a href="/games/pickleball.html">Pickleball</a>; word and quiz games such as <a href="/games/wordreef.html">Word Reef</a> and <a href="/games/words.html">Word Wise</a>; and card games to play with friends. Every game has its own guide on the <a href="/games/">games page</a>.</p>

<h2>How Tidepop works</h2>
<ul>
<li><b>Free, and nothing to install.</b> Open <a href="/">tidepop.in</a> and play. You can add it to your home screen, and it keeps working offline.</li>
<li><b>Fair leaderboards.</b> Every game is a fixed set of rules that our server can replay. When you post a score, the server replays your moves and only accepts the score it gets itself, so forged scores don't count.</li>
<li><b>Play with friends.</b> Challenge links let a friend play the exact same game you did. Some games can also be played together on one device or online with a short code.</li>
<li><b>Your progress is yours.</b> It's saved on your device. An optional account (no email needed) lets you carry it to another device, and you can export or delete it at any time.</li>
</ul>

<h2>What we care about</h2>
<ul>
<li><b>No ads during play.</b> Tidepop is paid for by a few ads shown <i>between</i> games on the website, never in the middle of one. You can also choose to watch an ad for in-game shells.</li>
<li><b>Kids first.</b> We ask for an age band once. Players under 13 never see ads, can't make an account and get a random friendly name instead of typing their own.</li>
<li><b>Little data.</b> Tidepop itself uses no tracking cookies. Usage counts are anonymous and can be turned off. Read the details in our <a href="/privacy.html">privacy policy</a>.</li>
<li><b>Original games.</b> The games, art and sounds are made for Tidepop, drawn in code with a sea theme.</li>
</ul>

<h2>Get in touch</h2>
<p>Found a bug, have an idea for a game or a question about your data? <a href="/contact.html">Send us a message</a>. We read every one.</p>
`,
}));

// ---------------------------------------------------------------- contact
add('contact.html', page({
  file: 'contact.html', current: '/contact.html',
  title: 'Contact Tidepop',
  description: 'Send the Tidepop team a message: feedback, bug reports, privacy requests or questions about ads.',
  body: `
<h1>Contact us</h1>
<p class="lead">Questions, ideas, bug reports or privacy requests: write to us here. Messages go straight to the Tidepop team.</p>
<form id="contact" novalidate>
  <label>What's it about?
    <select name="topic">
      <option value="feedback">Feedback or an idea</option>
      <option value="bug">Something isn't working</option>
      <option value="privacy">Privacy or my data</option>
      <option value="ads">Ads</option>
      <option value="other">Something else</option>
    </select>
  </label>
  <label>Your message
    <textarea name="message" required maxlength="3000" placeholder="Tell us what's on your mind. For a bug, say which game and what device you were using."></textarea>
  </label>
  <label>How can we reply? <small>Optional: an email address if you'd like an answer. We only use it to reply to you.</small>
    <input name="reply" type="text" maxlength="200" autocomplete="email" inputmode="email">
  </label>
  <label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
  <button type="submit">Send message</button>
  <p class="status" id="status" role="status" aria-live="polite"></p>
</form>
<h2>Other ways</h2>
<ul>
<li><b>Delete your data yourself:</b> in the game, open Settings to delete your online scores or your account at once.</li>
<li><b>Report a player name:</b> tell us the name and the game it appeared in using the form above.</li>
</ul>
<p class="muted">Please don't include passwords. Players under 13 should ask a parent or guardian to write for them. We keep messages for up to 180 days.</p>
<script src="/config.js"></script>
<script>
(function () {
  var f = document.getElementById('contact'), st = document.getElementById('status');
  var api = String(window.TIDEPOP_API || '').replace(/\\/$/, '');
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = f.message.value.trim();
    if (msg.length < 5) { st.className = 'status err'; st.textContent = 'Please write a message first.'; f.message.focus(); return; }
    var btn = f.querySelector('button'); btn.disabled = true; st.className = 'status'; st.textContent = 'Sending…';
    fetch(api + '/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic: f.topic.value, message: msg, reply: f.reply.value.trim(), website: f.website.value }) })
      .then(function (r) { return r.json().then(function (b) { if (!r.ok) throw new Error(b.error || 'Something went wrong.'); }); })
      .then(function () { f.reset(); st.className = 'status ok'; st.textContent = 'Thanks! Your message is on its way.'; })
      .catch(function (err) { st.className = 'status err'; st.textContent = (err && err.message) || "Couldn't send. Please check your connection and try again."; })
      .then(function () { btn.disabled = false; });
  });
})();
</script>
`,
}));

// ---------------------------------------------------------------- terms
add('terms.html', page({
  file: 'terms.html',
  title: 'Terms of use – Tidepop',
  description: 'The rules for using Tidepop: free to play, be kind, no cheating, virtual items have no cash value.',
  body: `
<h1>Terms of use</h1>
<p class="muted">Last updated ${UPDATED}</p>
<p>These terms apply when you play Tidepop at tidepop.in or in the Tidepop app. By playing you agree to them. If you're under 18, please read them with a parent or guardian.</p>

<h2>Playing Tidepop</h2>
<ul>
<li>Tidepop is free to play. Some features need an internet connection, such as leaderboards, online games and cloud saves.</li>
<li>Shells, stickers, decorations and chips are virtual items for fun. They can't be bought, sold or exchanged, and they have no cash value. No game on Tidepop involves real money.</li>
<li>We may change, add or remove games and features, and reset leaderboards, to keep Tidepop running well.</li>
</ul>

<h2>Be kind and play fair</h2>
<ul>
<li>Player names must not be hateful, sexual, violent, impersonate someone or include personal details. We may change or remove names that break this.</li>
<li>Don't cheat, use bots or modified clients, or attack or overload the service. Scores are checked by replaying the game, and forged ones are rejected. We may remove scores or block players who cheat.</li>
<li>Don't harass other players in online games.</li>
</ul>

<h2>Ads</h2>
<p>The website shows a few ads between games (never during play) to keep Tidepop free; players under 13 see none. Please don't click ads unless you're interested in them, and never ask others to click them.</p>

<h2>Your data</h2>
<p>How we handle data is explained in the <a href="/privacy.html">privacy policy</a>. You can export your progress, and delete your online scores or your account, in Settings at any time.</p>

<h2>No warranty</h2>
<p>Tidepop is provided "as is". We do our best to keep it running and your progress safe, but we can't promise it will always be available or free of errors. Use Settings → Your progress to keep your own backup. To the extent the law allows, we aren't liable for lost progress or indirect losses from using Tidepop.</p>

<h2>Changes and contact</h2>
<p>We may update these terms; the date above shows the latest version. Questions? <a href="/contact.html">Contact us</a>.</p>
`,
}));

// ---------------------------------------------------------------- privacy
add('privacy.html', page({
  file: 'privacy.html', current: '/privacy.html',
  title: 'Privacy policy – Tidepop',
  description: 'What data Tidepop keeps (very little), how ads work, children\'s privacy and how to delete your data.',
  body: `
<h1>Privacy policy</h1>
<p class="muted">Last updated ${UPDATED}</p>
<p class="lead">Plain language on purpose. The short version: we collect as little as we can, never sell data, and you can delete what we keep.</p>

<h2>What stays on your device</h2>
<ul>
<li>Your progress, settings, shells, stickers and your cove are saved in your browser's local storage. Without an account nothing else is needed.</li>
<li>Tidepop itself doesn't use cookies, advertising IDs or trackers. The only exception is ads, below.</li>
</ul>

<h2>Ads and cookies</h2>
<ul>
<li>Tidepop is free, and ads help keep it that way. On the website, players aged 13 and older may see a short ad on the way back to the home screen between games (never during a game, and not often). You can also choose to watch a short ad for free shells.</li>
<li>Ads are served by Google AdSense. Third-party vendors, including Google, use cookies to serve ads based on a user's prior visits to this website or other websites. Google's use of advertising cookies enables it and its partners to serve ads to you based on your visits to Tidepop and/or other sites on the internet.</li>
<li>You can opt out of personalised advertising in <a href="https://adssettings.google.com" rel="noopener">Google's Ads Settings</a>, or opt out of some third-party vendors' cookies at <a href="https://www.aboutads.info/choices/" rel="noopener">www.aboutads.info</a>. See also <a href="https://policies.google.com/technologies/partner-sites" rel="noopener">how Google uses data from sites that use its services</a>.</li>
<li>In the EEA, the UK and Switzerland you're asked for consent before personalised ads, through Google's consent message, and you can change your choice at any time.</li>
<li>Players who told us they're under 13 don't see ads at all, so no ad cookies are set for them. There are no ads inside claude.ai.</li>
</ul>

<h2>Leaderboards (optional, on by default, switch off in Settings)</h2>
<ul>
<li>When you post a score we receive the name you chose, a random player ID, and the moves of that game, so the server can replay it and check the score is real.</li>
<li>Daily boards are deleted after 30 days and weekly boards after 12 weeks. You can delete all your online scores in Settings.</li>
</ul>

<h2>Accounts (optional)</h2>
<ul>
<li>No email is needed. We store your username, a salted hash of your password (never the password itself) and your game save, so you can play on any device. You can delete the account in Settings, which deletes the save with it.</li>
<li>Inside claude.ai, your save is kept privately in your Claude account's area of the game's database instead.</li>
</ul>

<h2>Anonymous usage counts (optional)</h2>
<ul>
<li>To know whether the game is fun, the app can send simple counts like "a game of Reef Tower ended", "someone came back on day 7" or "about 4 minutes were spent in Ludo". They carry no player ID, no name, no IP address and no cookie: just the event, a coarse bucket and the date, added to a daily tally.</li>
<li>Switch it off any time in Settings → "Send anonymous usage counts".</li>
<li>Our host also counts visits with Cloudflare Web Analytics, which uses no cookies and doesn't identify you.</li>
</ul>

<h2>Contact form</h2>
<ul>
<li>When you write to us we keep your message, the topic and, if you give one, the address you'd like a reply at. We don't store your IP address with it. Messages are deleted after 180 days, or sooner if you ask.</li>
</ul>

<h2>Children</h2>
<ul>
<li>We ask your age band once. Players under 13 get a random friendly name (no custom names), can't create an account, and don't see any ads.</li>
</ul>

<h2>Who runs Tidepop and your rights</h2>
<ul>
<li><b>Who we are:</b> Tidepop is an independent game made and run by the Tidepop team at tidepop.in.</li>
<li><b>Contact:</b> for privacy questions or requests, use our <a href="/contact.html">contact form</a> and choose "Privacy or my data".</li>
<li><b>Why we process data (legal bases):</b> running the game and your optional account (contract); leaderboards, anti-cheat checks and anonymous counts (legitimate interests – you can switch leaderboards and counts off in Settings); personalised ads (consent, where the law requires it).</li>
<li><b>Where data is hosted:</b> on Cloudflare's network. Cloudflare handles IP addresses to deliver the site and protect it from abuse; Tidepop doesn't store them. Inside claude.ai, data stays in the artifact database provided by Anthropic.</li>
<li><b>Your rights:</b> you can see, export (Settings → Your progress), correct and delete your data at any time. If you're in the EEA or UK you can also complain to your local data-protection authority.</li>
<li><b>We never sell your data.</b></li>
</ul>

<h2>Changes</h2>
<p>If we change this policy, we'll update the date at the top. The rules for using Tidepop are in our <a href="/terms.html">terms of use</a>.</p>
`,
}));

// ---------------------------------------------------------------- sitemap
const urls = ['', 'games/', ...games.map((g) => `games/${g.id}.html`), 'about.html', 'contact.html', 'privacy.html', 'terms.html'];
add('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}/${clean(u)}</loc><lastmod>${UPDATED}</lastmod></url>`).join('\n')}
</urlset>
`);

export const PAGES = out;

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  mkdirSync(path.join(ROOT, 'games'), { recursive: true });
  for (const [file, html] of out) writeFileSync(path.join(ROOT, file), html);
  console.log(`wrote ${out.size} files`);
}
