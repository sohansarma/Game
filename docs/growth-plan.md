# Tidepop growth plan: US + UK (Dec 2026)

**Goal:** most of our traffic and ad revenue coming from the US and UK within 90 days.
**Why those two:** the same ad slot pays far more there. Web game ad RPMs in the US/UK are roughly
5–10× India's, so 10,000 US players can earn what 50,000–100,000 Indian players do.
India stays: it's where Ludo, Carrom and Teen Patti already work. We add the West on top.

## Where we stand

- **Product: strong.** 18 games, verified leaderboards, challenge links, installable PWA, no ads during play.
- **Problem 1: the domain.** `.in` is a country domain. Google treats it as aimed at India and
  ranks it lower for searches from the US and UK, and Search Console can't change that for country domains.
- **Problem 2: nobody knows we exist.** There's no distribution yet: no portals, no communities, no search ranking.
- **Problem 3: no revenue yet.** AdSense is in review and ads run in test mode.

## Decisions (made)

1. **Lead with the games Americans and Brits already search for:** Solitaire, Pickleball (the
   fastest-growing US sport), 8 Ball Pool, Chess, word games, trivia, Bluff ("Cheat" in the UK) and
   tic-tac-toe ("noughts and crosses" in the UK). Ludo, Carrom and Teen Patti stay for India.
2. **Move to a generic domain** (such as `tidepop.games`, `tidepop.app` or `tidepopgames.com`; `tidepop.com`
   is taken). `tidepop.in` redirects to it with a 301, so we keep our India traffic and ranking.
   Do this **before** we push SEO hard, because moving later wastes the ranking we've built.
3. **Portals first, SEO second, social third.** Web game portals (CrazyGames, GameDistribution, Poki)
   bring US/UK players from day one and pay a revenue share. SEO takes 3–6 months to pay off.
4. **Monetize with ads only for now:** interstitials between games plus opt-in rewarded ads, once
   AdSense approves. A paid "ad-free" pass comes later, once we have about 1,000 daily players.

## The 90-day plan

### Weeks 1–2: foundations
| Task | Who |
|---|---|
| ✅ Guide pages target US/UK search terms ("Play Solitaire Online Free", "Cheat / I Doubt It", "Noughts and Crosses"…) | Claude (done) |
| ✅ Structured data (VideoGame + breadcrumbs) on every game page, site data on the home page, sitemap dates | Claude (done) |
| ✅ Home page title and share text rewritten for search and social | Claude (done) |
| Buy the new domain (about $10–30 a year) and add it to Cloudflare | **You** |
| Switch the site to the new domain and redirect `tidepop.in` with a 301 | Claude, once the domain is on Cloudflare |
| Google Search Console + Bing Webmaster Tools: verify the site, submit the sitemap | **You** (needs your Google login) |
| Turn on Cloudflare Web Analytics so we can see visitors by country | **You** (one toggle) |
| Publish the GDPR/UK consent message in AdSense → Privacy & messaging (required for UK ads) | **You** |

### Weeks 2–6: distribution
| Task | Who |
|---|---|
| Single-game builds (Pickleball, Reef Pool, Solitaire, Reef Tower) for portals, using each portal's ad SDK | Claude |
| Developer accounts on CrazyGames and GameDistribution, then submit the builds | **You** create accounts, Claude prepares everything |
| Show HN post ("I built 18 browser games where the server replays every score to stop cheating") | Claude drafts, **you** post |
| Reddit: r/WebGames, r/pickleball (the pickleball game), r/solitaire | Claude drafts, **you** post from your account |
| 15–30 s gameplay clips for TikTok / YouTube Shorts / Instagram Reels (pickleball rallies, pool trick shots) | Claude records, **you** post |

### Weeks 4–12: compounding
| Task | Who |
|---|---|
| Rules articles that rank: "pickleball rules for beginners", "how to play cheat", "solitaire rules", "8 ball pool rules" | Claude |
| Weekly US/UK-friendly events (Thanksgiving, Super Bowl, Premier League weekends, bank holidays) | Claude |
| Share cards that make players post results (Wordle-style emoji grids for dailies) | Claude |
| Ad-free pass ($2.99) and supporter tier, once daily players > 1,000 | Claude builds, **you** set up Stripe |

## Numbers we watch (weekly)

- Visitors by country, US + UK share (Cloudflare Web Analytics)
- Day-1 and day-7 return rate (`/stats.html`)
- Search clicks and impressions by country (Search Console)
- Ad RPM by country, revenue per 1,000 sessions (AdSense)

**Targets at day 90:** 1,000+ daily players, 40%+ of them from the US and UK, and AdSense live and earning.
