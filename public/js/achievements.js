// Achievements: goals that reward shells (free in-game currency).

import { load, update, totalStars } from './storage.js';
import { WORLDS } from './levels.js';
import { ARCADE } from './arcade/index.js';

const worldDone = (s, w) => {
  for (let n = w * 10 + 1; n <= w * 10 + 10; n++) if (!(s.levels[n]?.stars > 0)) return 0;
  return 1;
};

export const ACHIEVEMENTS = [
  { id: 'first_win', icon: '🎉', name: 'First Splash', desc: 'Win your first level', goal: 1, reward: 20, get: (s) => s.stats.levelsWon },
  ...WORLDS.map((w, i) => ({ id: 'world_' + (i + 1), icon: '🗺️', name: w.name, desc: `Complete all 10 levels of ${w.name}`, goal: 1, reward: 50, get: (s) => worldDone(s, i) })),
  { id: 'stars_30', icon: '⭐', name: 'Star Collector', desc: 'Earn 30 stars', goal: 30, reward: 30, get: (s) => totalStars(s) },
  { id: 'stars_90', icon: '🌟', name: 'Star Gazer', desc: 'Earn 90 stars', goal: 90, reward: 60, get: (s) => totalStars(s) },
  { id: 'stars_180', icon: '💫', name: 'Constellation', desc: 'Earn 180 stars', goal: 180, reward: 200, get: (s) => totalStars(s) },
  { id: 'level_100', icon: '🏝️', name: 'Centurion', desc: 'Win level 100', goal: 1, reward: 150, get: (s) => (s.levels[100]?.stars ? 1 : 0) },
  { id: 'level_250', icon: '🌋', name: 'Deep Explorer', desc: 'Win level 250', goal: 1, reward: 300, get: (s) => (s.levels[250]?.stars ? 1 : 0) },
  { id: 'special_10', icon: '🌊', name: 'Wave Maker', desc: 'Create 10 special pieces', goal: 10, reward: 15, get: (s) => s.stats.specials },
  { id: 'special_200', icon: '🌀', name: 'Storm Bringer', desc: 'Create 200 special pieces', goal: 200, reward: 60, get: (s) => s.stats.specials },
  { id: 'pearl', icon: '🦪', name: 'Pearl Diver', desc: 'Create a Pearl (match 5 in a line)', goal: 1, reward: 20, get: (s) => s.stats.rainbows },
  { id: 'cascade_5', icon: '🔗', name: 'Chain Reaction', desc: 'Get a 5-step cascade', goal: 5, reward: 25, get: (s) => s.stats.bestCascade },
  { id: 'cascade_8', icon: '⛓️', name: 'Chain Master', desc: 'Get an 8-step cascade', goal: 8, reward: 60, get: (s) => s.stats.bestCascade },
  { id: 'combo_1', icon: '🎆', name: 'Double Trouble', desc: 'Swap two special pieces together', goal: 1, reward: 20, get: (s) => s.stats.specialCombos || 0 },
  { id: 'combo_25', icon: '💥', name: 'Combo Captain', desc: 'Swap two special pieces together 25 times', goal: 25, reward: 80, get: (s) => s.stats.specialCombos || 0 },
  { id: 'pearl_10', icon: '🫧', name: 'Pearl Collector', desc: 'Create 10 Pearls', goal: 10, reward: 50, get: (s) => s.stats.rainbows },
  { id: 'shells_1000', icon: '🐚', name: 'Shell Sweeper', desc: 'Clear 1,000 creatures in Shell Swap', goal: 1000, reward: 30, get: (s) => s.stats.shellsCleared || 0 },
  { id: 'shells_10000', icon: '🌊', name: 'Tidal Force', desc: 'Clear 10,000 creatures in Shell Swap', goal: 10000, reward: 120, get: (s) => s.stats.shellsCleared || 0 },
  { id: 'kelp_50', icon: '🪢', name: 'Kelp Cutter', desc: 'Free 50 shells from kelp', goal: 50, reward: 40, get: (s) => s.stats.kelpCut || 0 },
  { id: 'ink_50', icon: '🦑', name: 'Ink Buster', desc: 'Clear 50 squid ink clouds', goal: 50, reward: 40, get: (s) => s.stats.inkCleared || 0 },
  { id: 'pre_10', icon: '🎒', name: 'Well Prepared', desc: 'Start 10 levels with a pre-game booster', goal: 10, reward: 30, get: (s) => s.stats.preBoostersUsed || 0 },
  { id: 'three_10', icon: '🌠', name: 'Triple Star', desc: 'Get 3 stars on 10 levels', goal: 10, reward: 50, get: (s) => Object.values(s.levels || {}).filter((l) => l?.stars >= 3).length },
  { id: 'three_30', icon: '🏅', name: 'Star Struck', desc: 'Get 3 stars on 30 levels', goal: 30, reward: 150, get: (s) => Object.values(s.levels || {}).filter((l) => l?.stars >= 3).length },
  { id: 'finale_10', icon: '🎇', name: 'Grand Finale', desc: 'Win a level with 10 or more moves to spare', goal: 1, reward: 40, get: (s) => s.stats.bigFinishes || 0 },
  { id: 'streak_5', icon: '🔥', name: 'Hot Streak', desc: 'Win 5 levels in a row', goal: 5, reward: 50, get: (s) => Math.max(s.stats.bestWinStreak || 0, s.winStreak || 0) },
  { id: 'daily_1', icon: '📅', name: 'Daily Diver', desc: 'Finish a Daily Dive', goal: 1, reward: 15, get: (s) => Object.values(s.dailyDive).filter((d) => d && d.best !== undefined).length },
  { id: 'daily_7', icon: '🗓️', name: 'Regular', desc: 'Finish Daily Dives on 7 different days', goal: 7, reward: 60, get: (s) => Object.values(s.dailyDive).filter((d) => d && d.best !== undefined).length },
  { id: 'streak_7', icon: '🔥', name: 'On Fire', desc: 'Reach a 7-day login streak', goal: 7, reward: 50, get: (s) => s.daily.streak },
  { id: 'deep_50k', icon: '🐋', name: 'Deep Sea', desc: 'Score 50,000 in Deep Dive', goal: 50000, reward: 40, get: (s) => Math.max(0, ...Object.values(s.deep)) },
  { id: 'blocks_500', icon: '🧱', name: 'Reef Builder', desc: 'Score 500 in Reef Blocks', goal: 500, reward: 20, get: (s) => s.blocks.best },
  { id: 'blocks_2000', icon: '🏰', name: 'Reef Architect', desc: 'Score 2,000 in Reef Blocks', goal: 2000, reward: 60, get: (s) => s.blocks.best },
  { id: 'blocks_combo', icon: '⚡', name: 'Combo Crafter', desc: 'Reach a x5 combo in Reef Blocks', goal: 5, reward: 30, get: (s) => s.stats.bestCombo },
  { id: 'perfect', icon: '✨', name: 'Spotless', desc: 'Clear the whole Reef Blocks board', goal: 1, reward: 40, get: (s) => s.stats.perfectClears },
  { id: 'maker', icon: '🛠️', name: 'Game Maker', desc: 'Publish your own game in the Creator Studio', goal: 1, reward: 100, get: (s) => s.published || 0 },
  { id: 'community_5', icon: '🌟', name: 'Community Fan', desc: 'Play 5 community games', goal: 5, reward: 40, get: (s) => Object.keys(s.ugcPlayed || {}).length },
  { id: 'arcade_all', icon: '🕹️', name: 'Arcade Explorer', desc: `Play all ${ARCADE.length + 2} games`, goal: ARCADE.length + 2, reward: 100, get: (s) => Object.keys(s.played || {}).length },
  ...ARCADE.map((g) => ({ id: `${g.id}_pro`, icon: g.icon, name: `${g.title} Pro`, desc: `Score ${g.milestone.toLocaleString('en-US')} in ${g.title}`, goal: g.milestone, reward: 50, get: (s) => s.arcade?.[g.id]?.best || 0 })),
];

/** Check and award; returns newly unlocked achievements. */
export function checkAchievements() {
  const s = load();
  const unlocked = [];
  for (const a of ACHIEVEMENTS) {
    if (s.achievements[a.id]) continue;
    if (a.get(s) >= a.goal) unlocked.push(a);
  }
  if (unlocked.length) {
    update((d) => {
      for (const a of unlocked) {
        d.achievements[a.id] = Date.now();
        d.shells += a.reward;
      }
    });
  }
  return unlocked;
}
