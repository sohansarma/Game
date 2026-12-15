# Running Tidepop on Cloudflare

Everything runs on Cloudflare under **tidepop.in**, on the Workers Paid plan
($5/month). Every push to `main` deploys automatically
(`.github/workflows/deploy.yml`).

## Where everything lives

| Part | What it is | Where it runs | Code |
|---|---|---|---|
| **Frontend** | The game: HTML, JS, CSS, icons | Cloudflare's edge network (Workers Static Assets), served from the data centre nearest each player | `public/` |
| **Backend** | The API at `tidepop.in/api/*`: accounts, leaderboards, leagues, online Chess/Ludo/Bluff, usage counts | A Cloudflare Worker, also at the edge. Checking a submitted score by replaying the game happens here, so it scales with traffic | `server/worker.js` → `server/api.js` (the same API code `npm start` runs) |
| **Database** | Players, accounts (salted password hashes), sessions, leaderboards, leagues, online matches, daily usage counts, cloud saves | One Cloudflare **Durable Object** (`TidepopStore`) with built-in **SQLite** storage, placed in Asia-Pacific (near India). Every change is stored before the reply goes out | `server/worker.js` (`TidepopStore`), `server/tracked.js` |
| **Admin view** | Platform totals, games played, opens, new players, accounts, ads, backups | `tidepop.in/stats.html` (needs the admin key) | `public/stats.html` |

```
 player's phone ──► tidepop.in (Cloudflare edge)
                      ├─ /            → game files (public/)
                      └─ /api/*       → Worker ── checks scores ──► Durable Object "TidepopStore"
                                                                   (SQLite: kv + saves tables)
```

**Database layout.** The API keeps its data in memory as one object (as on
Node), and each record is a row in SQLite: table `kv(top, sub, v)` holds e.g.
`('players', '<id>')` or `('boards', 'tideDaily:2026-12-15')`, and table
`saves(user, v, at)` holds cloud saves (up to 200 KB each, read only when a
player syncs). After each request only the changed rows are written, in one
transaction.

## One-time setup

1. **Cloudflare account and domain:** at dash.cloudflare.com, add `tidepop.in`
   (Free plan for the domain) and switch the domain's nameservers to the two
   Cloudflare shows. Wait until it says **Active**.
2. **Workers Paid:** Workers & Pages → Plans → Workers Paid ($5/month).
3. **API token:** My Profile → API Tokens → Create Token → template
   **Edit Cloudflare Workers** → All accounts / All zones (or just
   `tidepop.in`) → Create. Copy it.
4. **Account ID:** shown on the Workers & Pages overview (right-hand side).
5. **GitHub secrets:** repository → Settings → Secrets and variables → Actions
   → New repository secret: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
6. **Deploy:** Actions → "Deploy to Cloudflare" → Run workflow (after that,
   every merge to `main` deploys by itself). The first deploy creates the
   Worker and the database, live at `https://tidepop.<your-subdomain>.workers.dev`
   (the exact address is in the deploy log and on the Worker's page).
7. **Attach the domain** (once `tidepop.in` shows **Active** in Cloudflare):
   Workers & Pages → `tidepop` → Settings → Domains & Routes → Add →
   Custom domain → `tidepop.in`, then again for `www.tidepop.in`. Cloudflare
   creates the DNS records and certificates; the Worker sends www to the bare domain.
8. **Admin key:** Workers & Pages → `tidepop` → Settings → Variables and
   Secrets → Add → type **Secret**, name `ADMIN_KEY`, a long random value. Pick **Secret**, not Text: Text values show in the dashboard, and Cloudflare then suggests copying them into `wrangler.jsonc` – never do that, the repo would publish the key
   (a password manager can make one). Deploys keep it.
9. **Visitor analytics (free):** Analytics & Logs → Web Analytics → Add a site
   → `tidepop.in` → automatic setup. That gives page views, unique visitors,
   countries, devices and referrers, without cookies.

## Day to day

- **Stats:** open `https://tidepop.in/stats.html` and enter the admin key.
- **Server health:** Workers & Pages → `tidepop` → Metrics (requests,
  errors, CPU time) and Logs (`console.error` from the API shows up there).
- **Ad earnings:** Google AdSense → Reports.
- **Backups:** Cloudflare keeps 30 days of point-in-time recovery for the
  database. For your own copy, use **⬇ Backup** on the stats page (everything
  except the contents of cloud saves).

## Settings (Worker variables)

| Name | Default | What |
|---|---|---|
| `ADMIN_KEY` (secret) | – | Unlocks `/stats.html` and `/api/admin/export` |
| `ALLOWED_ORIGIN` | `*` | Which sites may call the API from a browser |
| `STORE_LOCATION` | `apac` | Where the database is first created (only matters before the first deploy) |
| `TIDEPOP_RATE_CAPACITY` / `TIDEPOP_RATE_REFILL` | 40 / 0.5 per s | Per-IP limit on posting to the API |

## Local development

- `npm start`: the Node server (game + API, data in `./data/db.json`). Unchanged.
- The Cloudflare build: `npx wrangler dev` (needs `npm i -D wrangler`). The
  API test suites can run against it:
  ```bash
  npx wrangler dev --var ADMIN_KEY:team-key --var TIDEPOP_BLUFF_BOT_MS:0 --var TIDEPOP_BLUFF_REACT_MS:0 --var TIDEPOP_RATE_CAPACITY:100000 --var TIDEPOP_RATE_REFILL:1000
  ```
  ```bash
  TIDEPOP_TEST_BASE=http://localhost:8787 node --test tests/server.test.js tests/accounts.test.js tests/bluff-online.test.js
  ```
  (Use a fresh local state each time: the tests reuse fixed usernames and match codes.)

## Limits to know about

- One Durable Object handles all database requests, one at a time. Each is
  sub-millisecond to a few ms (score replays don't run there), so it copes
  with hundreds of requests a second. Far beyond that, split it (for example
  one object per online match).
- A single row can be up to 2 MB. The largest rows are a week's league table
  and a day's leaderboard (capped at 1,200 entries), both far below that.
- The Workers Paid plan includes 10 million requests a month; each game file
  and each API call is one request. Past that it's $0.30 per extra million.

## The old hosts

- **GitHub Pages** (`sohansarma.github.io/Game`) still publishes the game; it
  now uses the server at `tidepop.in` (see `public/config.js`). Progress saved
  only in a browser stays with that address, so players moving to tidepop.in
  should create an account first (or use the save code in Settings).
- **Render** (`render.yaml`) is no longer needed once tidepop.in is live.
