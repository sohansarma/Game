// Ads: Google H5 Games Ads (AdSense "Ad Placement API") – interstitials at
// natural breaks and opt-in rewarded ads. Everything here is a no-op until a
// publisher ID is set in config.js (window.TIDEPOP_ADS.client), so the game
// keeps working, ad-free, everywhere else.
//
// Rules we keep (players hate ads that interrupt play):
//  • never during a game – only on the way back to the home screen
//  • not in the first few games of a visit, and at most one every few minutes
//  • rewarded ads are always the player's choice, a few per day
//  • no ads for players who said they're under 13, inside claude.ai, or offline
//  • game sound is paused while an ad plays

import { load, update } from './storage.js';
import { pauseAudio } from './audio.js';
import { inArtifact, track } from './api.js';
import { isIOS, isStandalone } from './install.js';

const DEFAULTS = {
  client: '',            // 'ca-pub-XXXXXXXXXXXXXXXX' – your AdSense publisher ID
  test: true,            // Google's test ads (no revenue) – set false once approved
  firstAfterGames: 2,    // games played in a visit before the first interstitial
  minGapSec: 180,        // at least this long between interstitials
  rewardShells: 50,      // shells for watching a rewarded ad
  rewardsPerDay: 5,
};
const conf = () => ({ ...DEFAULTS, ...(typeof window !== 'undefined' ? window.TIDEPOP_ADS || {} : {}) });

let started = false;
let gamesThisVisit = 0;
let lastAdAt = 0;
let showing = false;

/** Ads are on for this player on this device? */
export function adsEnabled() {
  const c = conf();
  if (!/^ca-pub-\d{10,20}$/.test(c.client || '')) return false;
  if (inArtifact() || typeof document === 'undefined') return false;
  if (load().ageBand !== '13+') return false; // under 13 or not asked yet: no ads
  // Installed iPhone/iPad app: the page runs under the status bar, which hides the
  // close button of Google's full-screen ads – players got stuck. Safari is fine.
  if (isIOS() && isStandalone()) return false;
  return true;
}

/** Loads Google's ad script once (call on start; safe to call again). */
export function initAds() {
  if (started || !adsEnabled()) return;
  started = true;
  const c = conf();
  window.adsbygoogle = window.adsbygoogle || [];
  window.adBreak = window.adConfig = function (o) { window.adsbygoogle.push(o); };
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(c.client)}`;
  s.crossOrigin = 'anonymous';
  s.dataset.adClient = c.client;
  if (c.test) s.dataset.adbreakTest = 'on';
  s.dataset.adFrequencyHint = `${c.minGapSec}s`;
  document.head.appendChild(s);
  window.adConfig({ preloadAdBreaks: 'on', sound: load().settings.sfx || load().settings.music ? 'on' : 'off' });
}

const hooks = (done) => ({
  beforeAd: () => { showing = true; pauseAudio(true); },
  afterAd: () => { showing = false; pauseAudio(false); },
  adBreakDone: (info) => { showing = false; pauseAudio(false); done(info); },
});

/** Count a finished game (makes the next home-screen break eligible). */
export function noteGameForAds() {
  gamesThisVisit++;
}

/** A natural break (back on the home screen after a game). Maybe shows an
 *  interstitial; resolves when it's gone (or right away). */
export function adBreakPoint(name = 'home') {
  return new Promise((resolve) => {
    const c = conf();
    if (!started || showing || gamesThisVisit < c.firstAfterGames || Date.now() - lastAdAt < c.minGapSec * 1000 || !navigator.onLine) return resolve(false);
    lastAdAt = Date.now(); // count the attempt even if Google has no ad to show
    try {
      window.adBreak({ type: 'next', name, ...hooks((info) => {
        const viewed = info?.breakStatus === 'viewed';
        if (viewed) track('ad', 'inter'); // anonymous daily count for the team's stats page
        resolve(viewed);
      }) });
    } catch { resolve(false); }
  });
}

/** Rewarded ads left today. */
export function rewardsLeft() {
  const day = new Date().toISOString().slice(0, 10);
  const r = load().adRewards;
  return Math.max(0, conf().rewardsPerDay - (r?.day === day ? r.n : 0));
}
export const rewardShells = () => conf().rewardShells;

/** Offer a rewarded ad. Resolves 'viewed' (grant the reward), 'skipped',
 *  'none' (no ad available right now) or 'off'. */
export function showRewarded(name = 'shells') {
  return new Promise((resolve) => {
    if (!started || showing || !rewardsLeft()) return resolve('off');
    let offered = false, result = 'none', settled = false;
    const finish = (r) => { if (!settled) { settled = true; resolve(r); } };
    // ad blocked / script never loaded: Google never calls back
    setTimeout(() => { if (!offered) finish('none'); }, 5000);
    try {
      window.adBreak({
        type: 'reward',
        name,
        beforeReward: (showAdFn) => { offered = true; showAdFn(); },
        adViewed: () => { result = 'viewed'; },
        adDismissed: () => { result = 'skipped'; },
        ...hooks(() => {
          if (result === 'viewed') {
            const day = new Date().toISOString().slice(0, 10);
            update((d) => { d.adRewards = { day, n: (d.adRewards?.day === day ? d.adRewards.n : 0) + 1 }; });
          }
          track('ad', offered ? (result === 'viewed' ? 'reward' : 'reward-skip') : 'reward-none');
          finish(offered ? result : 'none');
        }),
      });
    } catch { finish('none'); }
  });
}
