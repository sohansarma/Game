# Ads setup (Google AdSense – H5 Games Ads)

Tidepop shows two kinds of ads, using Google's
[Ad Placement API](https://developers.google.com/ad-placement) for HTML5 games:

| Ad | When | Code |
|---|---|---|
| **Interstitial** | On the way back to the home screen after a game. Not in the first 2 games of a visit, at most one every 3 minutes (`firstAfterGames`, `minGapSec`). | `adBreakPoint()` in `public/js/ads.js`, called from `showHub()` |
| **Rewarded** (opt-in) | "🎬 Watch a short ad · +50 🐚" card on the home screen, 5 a day (`rewardShells`, `rewardsPerDay`). | `showRewarded()` |

No ads: players who said they're under 13, inside claude.ai, offline, or while
`client` is empty. Game sound pauses while an ad plays.

## Turn it on

1. **Use your own domain:** the game runs at `tidepop.in` (see
   `docs/cloudflare.md`). AdSense needs an `ads.txt` file at the domain root,
   which is `public/ads.txt` here.
2. Sign up at <https://adsense.google.com>, add the site, and apply for
   **H5 Games Ads** (AdSense → Ads → "H5 games ads"; Google approves games
   separately).
3. Put your publisher ID in `public/config.js`:
   ```js
   window.TIDEPOP_ADS = { client: 'ca-pub-1234567890123456', test: true };
   ```
   With `test: true` Google serves test ads, so you can check the placements.
4. Create `public/ads.txt` (served at `tidepop.in/ads.txt`; AdSense shows the exact line):
   ```
   google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0
   ```
5. In AdSense → **Privacy & messaging**, publish a GDPR consent message
   (required for players in the EEA, UK and Switzerland). Google's own CMP then
   loads with the ad script; nothing else to code.
6. Once Google approves the site, set `test: false` and deploy.

## AdSense review checklist

What Google's site review looks for, and where Tidepop covers it:

- **About and Contact pages:** `about.html` and `contact.html` (the form's messages show on `/stats.html`).
- **Privacy policy with the ad-cookie disclosure** (third-party vendors including Google use cookies; links to Google's Ads Settings and aboutads.info): `privacy.html`. **Terms:** `terms.html`.
- **Original, crawlable content:** a guide page per game in `games/`, a `sitemap.xml` (listed in `robots.txt`) and links to all of them at the foot of the home screen.
- **ads.txt** and the `google-adsense-account` meta tag on every page; the ad code is Google's, unaltered.
- **No ads during play, none for under-13s, no encouraging clicks.** Rewarded ads use the Ad Placement API's `reward` type, which is only allowed for sites approved for H5 Games Ads.
- After approval: publish the GDPR consent message (step 5 above), then set `test: false`.

## Android app

The Play Store build wraps the website, so web ads show there too. Google Play
also requires the store listing to say **"Contains ads"** and the Data safety
form to declare the advertising ID. If you later move to a native wrapper,
AdMob is the usual choice there.
