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

1. **Use your own domain.** AdSense needs an `ads.txt` file at the root of the
   domain, which you can't do on `sohansarma.github.io/Game` or a shared
   `*.onrender.com` host. Point a domain you own (for example `tidepop.app`) at
   GitHub Pages or Render.
2. Sign up at <https://adsense.google.com>, add the site, and apply for
   **H5 Games Ads** (AdSense → Ads → "H5 games ads"; Google approves games
   separately).
3. Put your publisher ID in `public/config.js`:
   ```js
   window.TIDEPOP_ADS = { client: 'ca-pub-1234567890123456', test: true };
   ```
   With `test: true` Google serves test ads, so you can check the placements.
4. Add `ads.txt` at your domain root (AdSense shows the exact line):
   ```
   google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0
   ```
5. In AdSense → **Privacy & messaging**, publish a GDPR consent message
   (required for players in the EEA, UK and Switzerland). Google's own CMP then
   loads with the ad script; nothing else to code.
6. Once Google approves the site, set `test: false` and deploy.

## Android app

The Play Store build wraps the website, so web ads show there too. Google Play
also requires the store listing to say **"Contains ads"** and the Data safety
form to declare the advertising ID. If you later move to a native wrapper,
AdMob is the usual choice there.
