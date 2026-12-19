# 🐚 Tidepop Arcade

**Tidepop is a free, cozy arcade by the sea: 18 games for all ages, daily challenges, a cozy cove to decorate and friends to play against.** The games are 🐚 Shell Swap (match-3), ♟️ Chess, 🎲 Ludo, 🃏 Bluff, 🗼 Reef Tower, ⭕ Tic-Tac-Shell, 🪜 Eels & Ladders, 🧠 Reef Quiz, 📖 Word Wise, 🂡 Shell Solitaire, 🔤 Word Reef, 🎯 Carrom, 🎴 Teen Patti, 🌈 Reef Rush, 🍉 Slice Splash, 🎱 Reef Pool, 🥷 Shadow Tide and 🏓 Pickleball. Every arcade game has a daily challenge, a weekly tournament, an all-time board and challenge links you can send to friends. All scores are verified by replaying the game.

The original game: Swap cute sea creatures in an **endless match-3 adventure**, take on a **Daily Dive** where everyone gets the same board, chase a **weekly endless Deep Dive**, or relax with **Reef Blocks**, a block puzzle. Each mode has a **fair leaderboard**: the server replays every submitted game, so scores can't be faked.

- 💸 Free to play: no real-money purchases, no lives or timers. Boosters are bought with shells you earn by playing.
- 📺 Light, ad-supported (once switched on): an occasional ad between games, never during one, plus opt-in "watch an ad for shells". No ads for under-13s. Setup: [`docs/ads.md`](docs/ads.md).
- 👤 Optional accounts (the 👤 button on the home screen): username + password, no email, progress synced across devices.
- 📱 Installable PWA: add it to the home screen on iOS or Android and play offline.
- 🧒 Built for all ages: colourblind-friendly shapes, reduced-motion mode, free-text names checked by a shared safety filter (with a 🎲 random option), and no personal data needed.
- 🏆 End-to-end leaderboards: daily, weekly and all-time boards, each score checked by replaying the game on the server.

---

## Why this game? (research summary)

Two research agents worked on this. One did market research ([`docs/research/market-research.md`](docs/research/market-research.md)) and one brainstormed design options ([`docs/research/game-design.md`](docs/research/game-design.md)).

| Finding | Data (2025–26) | What we built |
|---|---|---|
| **Block puzzles have the most users and grow fastest** | Block Blast: #1 downloaded game in 2024 and 2025 (~368M downloads, +66% YoY), ~70M DAU / ~300M MAU (company figures). AppMagic named it the fastest-growing sub-genre. | **Reef Blocks** mode, plus a daily version |
| **Match-3 earns the most and keeps players for years** | Royal Match ~$1.37B, Candy Crush ~$1.0B (2025). Puzzle is ~44% of casual revenue. | **Adventure**: an endless match-3 saga |
| **Daily rituals build habits** | NYT Games: 11.2B puzzle plays in 2025, Wordle alone 4.2B | **Daily Dive** (one ranked attempt, a shareable result) and a 7-day reward calendar |
| **Puzzle suits every age** | Average player is ~41. No reading or reflexes needed. | Original sea-creature theme, no timers, no punishing lives |
| **Players dislike ads and pay-to-win** | Top block-puzzle apps rely heavily on ads | Nothing is for sale and nothing is pay-to-win. Ads (optional, see below) never interrupt a game. |

The design agent scored four concepts (match-3 saga, endless block puzzle, merge, hybrid). The **hybrid**, match-3 plus seeded daily and endless modes, won at 18.5/20. The block-puzzle mode was added because the market research showed it has the biggest audience.

---

## The arcade

You open the app into the **Arcade hub**. It's built to bring you back every day and keep you competing:

- ⏳ A **live countdown** to the daily reset (UTC midnight). It turns red in the last hour.
- 🔥 A **hot game of the day** that pays **2× shells**, a different game each day.
- 🎯 **Daily missions**: play 3 daily challenges, beat a personal best, play the hot game. Finishing all three opens a chest worth 150 shells plus boosters.
- 📉 **Rank alerts**: if another player passes you on a daily board, the hub tells you and shows your current rank on that game's card.
- 🏆 **Leaderboards** for every game (today and all-time), with streaks, achievements and shareable results.

| # | Game | Genre | How you score |
|---|---|---|---|
| ♟️ | **Chess Ladder** | Chess (full rules) | Beat ever-stronger sea bots (Hermit Crab → Kraken). Win = 100 × level + bonuses. A loss ends the run. Play friends on one device or online with a code |
| 🎲 | **Ludo League** | Ludo | Finish 1st or 2nd vs 3 bots to advance to smarter bots. 2–4 player pass & play, or online with a code |
| 🃏 | **Bluff League** | Bluff / Cheat card game (offline) | Real table rules: play cards face down and claim a rank – lie if you like. Anyone – even a player who passed – can shout BLUFF at any moment until the next cards go down on that play; only the last play is turned over, and the liar, or a wrong caller, picks up the pile. Passing sits you out for the rest of the round; when everyone else passes the pile is set aside. Four-of-a-kind discard is an optional house rule in pass & play. Empty your hand and survive the call to go out; play continues for 2nd, 3rd and last. Finish 1st or 2nd vs 3 bots to reach a table of sharper bots. 150 × table for 1st, 60 × table for 2nd, +25 per liar caught, +10 per lie that got away. 2–4 player pass & play on one phone, with a privacy screen between turns. **Online with friends** (2–4 phones, bots can fill seats): the server deals and keeps every hand secret |
| 🧊 | **Cube Twist** | 3D twisty cube (2×2, 3×3) | Swipe stickers to turn layers. Each cube adds a twist allowance and leftovers carry over. Runs climb from 2×2 to full 3×3 scrambles with shrinking allowances |
| 1 | 🐚 **Tidepop** | Match-3 saga (endless levels) + Daily Dive + Deep Dive | Stars and dive scores |
| 2 | 🧱 **Reef Blocks** | Block puzzle | Lines, multi-line clears and combos |
| 3 | ⛏️ **Deep Miner** | Turn-based mining | Gold earned + 10 per metre. Energy, ores, TNT, lava, shops every 25 m |
| 4 | 🐡 **Puffer Dash** | Tap-to-flap | 10 per coral passed + pearls. Medals at 10, 25 and 50 |
| 5 | 🐍 **Sea Serpent** | Snake | Shrimp (more as you grow), 6-second golden pearls, falling rocks |
| 6 | 🐳 **Shell Merge** | 2048-style merge | Merged values, up a ladder of sea creatures to the 👑 |
| 7 | 🗼 **Reef Tower** | Timing stacker | 10 per floor + perfect-drop streak bonus |
| 8 | 🧪 **Sort Splash** | Colour-sort puzzles | Puzzle rewards against an oxygen supply. Puzzles are checked by a solver before you get them |
| 9 | 💥 **Coral Breaker** | Brick breaker | Bricks, power-ups (wide paddle, extra life, bonus pearl), wall-clear bonus |
| 10 | 🦀 **Crab Catch** | 60-second whack-a-crab | Catches × combo, golden crabs, avoid jellyfish, ⏰ adds time |

**How the games are built:** each arcade game is a pure, deterministic simulation in `public/js/arcade/<game>.js`; the drawing and input code is in `<game>-view.js`. Turn-based games log moves. Real-time games run at a fixed 60 ticks per second and log only `[tick, input]`. The server, or the shared leaderboard in the hosted copy, replays the log with the same file to get the true score. A forged log can't stall the server: input that's out of sync with the replay, or a run over one hour long, is rejected.

## 🌊 Tide of the Day

A Wordle-style daily ritual at the top of the Arcade: one shared flood puzzle a day (same for everyone, numbered from Tide #1 on 2026-11-18). The tide starts in the top-left corner; pick a colour to flood every touching tile of it and fill the 10×10 board within the move limit. A greedy two-move-lookahead solver sets **par** (limit = par + 3). Colours also carry symbols for colour-blind players. Only the **first try** is ranked (the daily board keeps first attempts, verified by replay). Results share as an emoji grid (*Tide #12 🌊 13/16 · on par ⛳*), with stats: played, win %, tide streak, best streak and a histogram vs par. It counts toward daily missions and pays shells. Code: `public/js/arcade/tide.js`, `tide-view.js`.

### 🏓 Pickleball

A real-rules pickleball ladder on a seaside pier court: beat 8 sea pros in a row (🐢 Shelly up to 🦑 Kraken), each match to 11, win by 2, rally scoring. Friendly games (Arcade → 🏓 → *Friendly game*) let you pick the pro, side-out or rally scoring and 11/15/21. The sim enforces the rules: an underhand diagonal serve that must land past the kitchen line in the correct box, server on the right when their score is even, the two-bounce rule, no volleys in the kitchen (momentum counts), lines are in, a 10-second serve clock, and nets, outs and double bounces. You play the way mobile table tennis plays: the paddle goes where your finger (or mouse) points and your player runs after it at a real player's speed, so far balls need an early move. A ball that reaches a still paddle is blocked back softly; a quick upward flick through the ball is a stroke whose speed sets the pace (gentle = dink or drop, fast = drive or smash) and whose angle aims, and a flick right as the ball arrives is a perfect, accurate shot. A still paddle never breaks a rule (balls that must bounce, or volleys from the kitchen, just go by); flicking at one is a fault. A glowing ring and ghost ball show where to meet each incoming ball, a red ring marks balls going out, and rule reminders and coach tips teach as you play. The pros tire in long rallies, so a full ladder takes about 40 minutes. Keyboard: arrows/WASD move the paddle, J soft flick, K/Space hard flick. The log packs the paddle stream (one character per sample) so a full ladder stays around 30 KB. Code: `public/js/arcade/pickleball.js`, `pickleball-view.js`.

## 🏝️ Tide Pool (your cozy home)

Every player has their own cove (Arcade → **Your Tide Pool**): a scene drawn in code whose sky follows the real time of day, with rain, glowing lanterns and a flickering campfire in cozy mode. Shells earned in **any** game buy decor for 10 spots (sky, rocks, plants, pool, Pip's bed, light, seat, rug); 34 items, 7 of which can't be bought and are **found by playing** specific games (e.g. a chess set for playing Chess, a shell bed for trying 5 different games). Placed items add **comfort**; each comfort star adds +5 🐚 to every daily treasure. Pip the otter naps in whatever bed you choose. Owned items are merged as a union across devices, so nothing is lost in cloud sync. Code: `public/js/pool.js`.

## 🌙 Vibes (cozy night modes)

The 🌙 button on the Arcade opens a vibe picker; each vibe re-themes the whole platform: soundscape, a realistic animated scene behind the game, colour palette, frosted-glass cards that let the scene show through, lamp light, the night lullaby, Pip's activity and the Tide Pool's weather.

| Vibe | Sound (synthesised live) | Scene |
|---|---|---|
| 🌧️ Rainy night | rain hiss, roof patter, droplets, distant thunder | storm clouds lit from inside by multi-stroke lightning, depth-layered motion-blurred rain, splashes and mist, refracting beads sliding down the window |
| 🔥 Fireside | crackling logs and pops | pulsing hearth glow, embers rising on hot air and cooling along a blackbody colour ramp, spark bursts |
| ⛈️ Storm & fire | both | rain outside, firelight and embers inside |
| 🌊 Moonlit ocean | slow waves | moon with maria and halo, drifting clouds, perspective swells with sharp crests, glitter path tied to the wave slope |
| ❄️ Snowy cabin | wind around the cabin + small fire | snow at ~1 m/s in depth layers with out-of-focus bokeh flakes, shared wind gusts, drifts, frosty screen edges |
| 🌲 Forest night | crickets, leaves, a distant owl | three parallax spruce lines with fog, yellow-green fireflies flashing like *Photinus pyralis* (males every 5–7 s with a J-shaped lift, females answering from the grass) |

Rendering is plain Canvas 2D (`public/js/scenes.js`): all glows, bokeh, clouds and trees are pre-rendered sprites, light uses additive blending, no runtime blur (Safari-safe), background resolution capped at 1.5×, paused when hidden. Also: 'only at night' auto mode, volume, a sleep timer that dims the screen and ends with a good-night card, and no flashes with *Reduced motion*.

## ☁️ Accounts & cloud save

Accounts are optional; guests keep playing with progress on their device.

- **On a Tidepop server:** username + password (no email). Passwords are hashed with scrypt and a per-user salt; sessions are random tokens stored only as SHA-256 hashes and expire after 180 days. Wrong passwords lock the account for a growing delay, on top of the per-IP rate limit. A one-time **recovery code** shown at sign-up resets a forgotten password and signs out other devices. Players can change their password, log out and delete their account from Settings.
- **Cross-device sync:** each account keeps one cloud save with a revision number. Devices download, **merge** and upload: levels, stars, best scores, stats and achievements keep the best of both; the wallet and other values come from the newer save; the first sync on a newly signed-in device never loses shells. Two devices saving at once get a conflict and merge again, so nothing is silently overwritten. Sync runs on start, a few seconds after any change and when the app goes to the background.
- **Leaderboards:** an account owns one leaderboard player; every signed-in device gets its own player token, so scores from all devices land on the same name.
- **Inside claude.ai:** players are already signed in with their Claude account; the save lives in a private per-person area of the artifact's database.

API: `POST /api/account/{signup|login|logout|me|save|password|recover|delete}` (see `server/accounts.js`).

> **Hosting accounts:** the live game runs on Cloudflare at **tidepop.in**, with the database in a Durable Object (permanent SQLite storage). See [`docs/cloudflare.md`](docs/cloudflare.md). Self-hosting the Node server also works: give it persistent storage and point `DATA_DIR` at it.

## Play with and against friends

- **⚔️ Challenge links.** Any arcade run can be sent as a link (`#ch-…`). Your friend plays the *exact same* run (same seed), sees whose score they're chasing, and gets a win, tie or loss result with a rematch button.
- **🌐 Reef Pool and Word Reef online.** Create a match, send the 5-letter code (or the WhatsApp invite) and play on two phones.
  - *Reef Pool*: one table, first to 1, 2, 3 or 5 racks. You take turns, and every shot plays out on both screens: each phone sends only its own shots and both replay them through the same deterministic physics.
  - *Word Reef race*: you both get the same reef of letters, 20 words each, and see your friend's score live. Their dive is replayed on your phone from their moves, so it can't be faked. You don't have to play at the same moment: the result waits for you both.
- **👥 Chess and Ludo against friends.**
  - *Pass and play* works on one device.
  - *Online* matches use a 5-letter code. Each player writes only their own moves, and both devices replay them through the same rules engine, so the games can't drift apart.
  - The server only accepts moves that extend the stored list, so earlier moves can't be rewritten.
- **🗓️ Weekly tournaments.** Every endless run also counts for that game's weekly board. When a new week starts, last week's top 10 collect shell prizes.
- **🎖️ Ranks.** Each game has Bronze → Silver → Gold → Platinum → Diamond → Legend tiers based on your best score, with a rank-up celebration.
- **Never-ending play.** Every arcade game either continues indefinitely or has a ladder or league that keeps getting harder (Chess, Ludo, Sort Splash puzzles, Coral Breaker walls, Tidepop levels).

## 🛠️ Creator Studio & 🌟 Community games

Players can make games for each other without writing code:

1. **Pick a template**: Catcher 🧺, Flapper 🪽, Tapper 👆 or Arena 🌀.
2. **Design it**: title, description, hero, up to 3 goodies with point values, up to 3 hazards, colours, and rule sliders (speed, spawn rate, gravity, gaps, lives, time limit, how quickly it gets harder). A live preview plays the game as you edit, and drafts save automatically.
3. **Test play, then publish.** Everyone in the community can play it.
4. **Improve it over time.** Each update gets a version number and a "what's new" note. Every version has its own fair leaderboard, and older versions' rules are kept so their scores stay verifiable.
5. **Players play, rate (1–5★) and compete.** The Community tab sorts games by Trending, Top rated, New and Mine. Creators earn 5 🐚 for every new player who tries their game.

**Safety.** A game is *data*, not code: emoji come from a curated palette, every number is clamped, titles go through a word filter, and only a trusted engine runs the game. Players can report a game, and it's hidden after 3 reports. A creator can only change or unpublish their own games.

## Features (Tidepop)

**Game modes**
- **Adventure**: unlimited levels. Levels 1–60 are hand-shaped and individually bot-tuned across 6 worlds (Sunny Shallows → Abyss Trench). From level 61 the reef never ends: new worlds ("Coral Gardens II", "…III") open every 10 levels, each a remix of a bot-tuned late-game layout (mirrored, re-coloured goals, a slightly tighter move limit on later laps). Every 10th level is a boss. Goals: reach a score, collect creatures, clean algae 🌿, break barnacle crates 📦, or a mix.
- **Daily Dive**: one board per day (UTC) for everyone in the world, 25 moves. Your first finished dive is ranked. If you leave mid-dive, you pick up where you left off.
- **Deep Dive**: a new endless board each week. You start with 20 moves and earn more by making specials and cascades. Your best score of the week counts.
- **Reef Blocks**: 8×8 block puzzle. Clear rows and columns, build combos, and get a bonus for a perfect clear. One undo per run, and an unfinished run is saved. Comes in Endless and Daily versions.

**Match-3 mechanics**
- Specials: **Wave** (4 in a line, clears a row or column), **Bubble Bomb** (L or T shape, clears 3×3), **Pearl** (5 in a line, clears one colour).
- Swapping two specials makes a combo: cross, giant cross, 5×5 blast, transform all, or clear the whole board.
- Cascades multiply your score. When a goal is met, leftover moves turn into Waves for the **Tidal Finale**.
- If no move is possible the board reshuffles. Holes and blockers make each layout different.
- After 7 seconds of no input a hint appears. It looks at your goals and suggests the move that helps most.

**Progression and keeping players coming back**
- 1–3 stars per level, chosen by score thresholds that a bot tuned (see [balancing](#difficulty-balancing)).
- 🐚 Shells are earned from levels, dives, achievements and daily treasure, and spent in the Shell Shop on 🔨 Hammer, 🔀 Shuffle and ➕ +5 Moves.
- A 7-day daily treasure calendar builds a login streak 🔥. Missing a day just restarts the streak; you never lose anything.
- 37 achievements, including publishing a game, playing community games, level 100 and 250, playing every arcade game, and a score milestone in each arcade game, a booster gift for each first clear of every 5th level, and a new-best celebration.
- If you run out of moves, you can buy +5 moves with a booster or with shells. Retries are free and unlimited.

**Accessibility and quality**
- Each creature has its own colour **and** silhouette (crab, star, urchin, hexagon shell, jellyfish, snail).
- Settings for reduced motion (also follows the OS setting), sound effects, music and vibration.
- Play by touch-swipe, tap-tap, mouse or keyboard (arrows plus Enter; 1/2/3 to pick a block).
- Works in portrait and landscape, from 320 px wide, and respects the iPhone notch and safe areas.
- All sound is synthesised live with WebAudio: bubble pops, rushing-water Waves, deep Bubble Bomb booms, sparkling Pearl glissandos, combo chimes that climb the scale with each cascade, bell-like stars, a win fanfare and a gentle marimba soundtrack with a soft room reverb. All art is drawn in code. There are no image or audio assets: the whole game is about 240 KB of code, plus icons.
- Works offline (service worker) and syncs when you're back online. Progress can be exported and imported as a save code. Reset needs a two-step confirmation.

**Privacy**
- No accounts, emails, ads, analytics or trackers.
- Players choose their own name (3–20 characters); the same rules run on the device and the server: no links, emails or phone numbers, reserved and offensive words blocked.
- The server stores only the nickname, a random ID, a token hash and scores. IP addresses are never written to disk.
- Daily boards are deleted after 30 days and weekly boards after 12 weeks. "Delete my online scores" removes everything about you.

---

## Run it

Requires Node 18+ and **no npm dependencies**.

```bash
npm start            # game + leaderboard at http://localhost:8080
npm test             # 51 tests: every game's engine + replay, chess move generation, levels, matches, Creator Studio, server API, anti-cheat
npm run balance      # re-tune levels 1–60 with the bot (~30 s)
```

On your phone, open the URL and choose **Add to Home Screen** to install it.

### Team stats page

Set an `ADMIN_KEY` (on Cloudflare: a Worker secret; locally `ADMIN_KEY=some-long-secret npm start`), then open **`/stats.html`** and enter that key. It shows platform totals (players, accounts, sign-ins this week, today's scores, online games, cloud saves), ads watched, a one-click backup, and which games are played most, games finished per day (all games or one game), app opens (first-day vs returning players), new players and shares, for the last 7, 30 or 90 days, with a table view for every chart. It reads the server's anonymous daily counts only: nothing identifies a player, and nothing per player is ever stored. The key is never saved unless you tick **Remember on this device**.

## Play it now (hosted, free)

**Live game with a shared leaderboard:** https://claude.ai/artifact/EH7sjmjLGQTBD4fSKyeJFM

This is a claude.ai Artifact, so hosting costs nothing. Its leaderboard lives in the artifact's built-in shared database:
- every player owns one record (`players/<their id>`), and every signed-in viewer can read all records;
- players can't change anyone else's record; only the owner can moderate;
- each run is replayed before it's written, and the move logs of ranked dives are stored for auditing.

The page is private until you share it from its Share menu. Players need Contributor access or above to post scores; view-only players can still play, and their scores stay on their own device. `public/js/api.js` picks this backend automatically when it runs inside claude.ai, and uses the Node server everywhere else.

## Site pages (About, Contact, Privacy, Terms, game guides)

Besides the game, tidepop.in has plain HTML pages that work without JavaScript: `about.html`, `contact.html`, `privacy.html`, `terms.html`, a guide for every game in `games/` and `sitemap.xml`. They're generated by `node scripts/build-pages.mjs` (each guide uses the game's own "How to play" text); run it again after adding or changing a game – `tests/pages.test.js` fails if the pages are stale. The Contact form posts to `/api/contact`; messages appear on the stats page (`/stats.html`, needs `ADMIN_KEY`) and are kept 180 days, without IP addresses.

## Deploy

**Production: Cloudflare at tidepop.in** (Workers Paid, $5/month). The game, API and database all run on Cloudflare, and every push to `main` deploys through `.github/workflows/deploy.yml`. Setup and architecture: [`docs/cloudflare.md`](docs/cloudflare.md).

Other ways to run it:

| Option | What you get | How |
|---|---|---|
| **GitHub Pages** (static) | The full game, offline-capable. Leaderboards fall back to local bests. | Either Source works: **Deploy from a branch → `main` / root** (the root `index.html` forwards to `public/`, site at `https://<user>.github.io/<repo>/`), or **GitHub Actions** (the workflow in `.github/workflows/pages.yml` publishes `public/` on every push to `main`). |
| **Render** free web service | Game and online leaderboard on one URL | "New → Blueprint" using `render.yaml`. *The free plan has no persistent disk, so boards reset on redeploy.* |
| **Fly.io / any VPS / home server** | Game and leaderboard with permanent storage | `docker build -t tidepop . && docker run -p 8080:8080 -v tidepop-data:/data tidepop` |
| **Split** | Static game on Pages, API anywhere | Set `window.TIDEPOP_API = 'https://your-api.example'` in `public/config.js`. CORS is open by default; restrict it with `ALLOWED_ORIGIN`. |

Server environment variables: `PORT` (default 8080), `DATA_DIR` (default `./data`), `ALLOWED_ORIGIN` (default `*`).

---

## How it works

```
public/                      ← the whole client (static, no build step)
  js/engine.js               match-3 simulation: pure, deterministic, seeded RNG
  js/blocks.js               block-puzzle simulation (deterministic)
  js/levels.js               level recipes (1–60) + endless remix generator (61+)
  js/level-tuning.js         GENERATED by scripts/balance.js (moves, goals, stars)
  js/modes.js                Daily / Deep / Blocks board definitions, date keys
  js/matchview.js            canvas renderer + input that animates engine "steps"
  js/blocksview.js           canvas renderer + drag-and-drop for Reef Blocks
  js/creatures.js            procedural creature sprites
  js/main.js                 screens & flows (home, map, modes, results, settings…)
  js/storage.js, api.js, audio.js, achievements.js, ui.js
  sw.js, manifest.webmanifest, icons/
server/
  server.js                  static files + API (node:http only)
  api.js                     leaderboard API with replay verification
  store.js                   atomic JSON-file storage
scripts/balance.js           difficulty balancer bot
tests/                       node:test suites
```

### Fair leaderboards (anti-cheat)
The engine is **pure and deterministic**: given a seed and a list of actions it always produces the same game, and the browser and server import the same file. A client never submits just a number. It sends the **action log** (`['s', r1, c1, r2, c2]` swaps, `['p', slot, r, c]` placements, and so on), and the server:

1. rebuilds the board from the board key (`daily:2026-11-17` → seed);
2. **replays every action** and rejects illegal moves, unfinished games and logs from a different level;
3. compares the replayed score with the claimed one and rejects any mismatch;
4. enforces the board's rules: no boosters in ranked dives, one ranked Daily Dive per player, a 2-hour grace period around midnight, an engine-version check, size limits and per-IP rate limiting.

Players are identified by a random ID plus a secret token (stored hashed), so nobody can post under someone else's name.

### Difficulty balancing
`npm run balance` makes a "casual human" bot play every level 30 times. The bot picks the most goal-useful move 75% of the time and a random move the other 25%. Its look-ahead uses a scrambled random seed, so it can't see which pieces will fall next. Move limits are chosen so the bot's win rate follows a sawtooth curve from ~97% at level 1 to ~51% at level 60, with each world ending in a harder boss level. Star thresholds come from the bot's score distribution.

---

## Roadmap ideas
- More blockers (frost, nets, kelp) to widen the endless remix pool.
- Friends leaderboards via share codes, and seasonal events.
- Zen mode (no move limit) for the youngest players.

## License
MIT. Theme, art, names and levels are all original.
