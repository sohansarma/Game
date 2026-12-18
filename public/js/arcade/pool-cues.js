// Reef Pool cues. Each cue has its own look and a trade-off between three
// stats (no cue is simply better – the dearer ones are prettier, not stronger):
//   Aim   – how long the guide lines are (1: short … 5: long)
//   Force – the hardest you can hit (1: 84% … 5: 100% of full power)
//   Spin  – how far off-centre you can strike the cue ball (1: 55% … 5: 95%)
// Stats only change the on-screen aids and limits of what you can send; the
// shot itself (direction, power, spin) is what gets logged and replayed.
import { load, update } from '../storage.js';
import { modal, closeModal, esc, fmt, toast } from '../ui.js';
import { sfx, haptic } from '../audio.js';

/** Colours along the cue: tip, ferrule, shaft (2), joint, butt (2), inlay, wrap. */
export const CUES = [
  { id: 'driftwood', name: 'Driftwood', price: 0, aim: 3, force: 3, spin: 3, blurb: 'Honest maple. Good at everything.',
    c: { tip: '#3d8bd9', fer: '#fbf6e6', s0: '#f3d7a0', s1: '#b98a4a', joint: '#ececf2', b0: '#3d1f0f', b1: '#120904', inlay: '#e9c46a', wrap: '#111' } },
  { id: 'coral', name: 'Coral Sniper', price: 250, aim: 5, force: 2, spin: 2, blurb: 'Long sight lines for cut shots. Soft break.',
    c: { tip: '#2b6cb0', fer: '#fff4f0', s0: '#ffd8c8', s1: '#d98b72', joint: '#ffd1dc', b0: '#ff6f91', b1: '#8f1d3a', inlay: '#fff', wrap: '#5a1022' } },
  { id: 'hammer', name: 'Hammerhead', price: 250, aim: 2, force: 5, spin: 2, blurb: 'Breaks racks apart. Short guide.',
    c: { tip: '#2a4365', fer: '#e2e8f0', s0: '#cbd5e0', s1: '#718096', joint: '#2d3748', b0: '#4a5568', b1: '#1a202c', inlay: '#63b3ed', wrap: '#0b0f17' } },
  { id: 'nautilus', name: 'Nautilus', price: 350, aim: 2, force: 2, spin: 5, blurb: 'Huge spin for draw and side.',
    c: { tip: '#553c9a', fer: '#faf5ff', s0: '#f6e7c8', s1: '#c9a46b', joint: '#d6bcfa', b0: '#b07a3c', b1: '#5c3a12', inlay: '#fffaf0', wrap: '#3b2507' } },
  { id: 'kraken', name: 'Kraken Ink', price: 800, aim: 4, force: 3, spin: 2, blurb: 'Deep-sea black with glowing rings.',
    c: { tip: '#00b5d8', fer: '#e6fffa', s0: '#e9d8b4', s1: '#a7865a', joint: '#00d1b2', b0: '#1a1a2e', b1: '#050510', inlay: '#00e5ff', wrap: '#00363d' } },
  { id: 'pearl', name: 'Pearl Royale', price: 1500, aim: 3, force: 3, spin: 3, blurb: 'Mother-of-pearl and gold. Pure style.',
    c: { tip: '#2c5282', fer: '#fffdf5', s0: '#fdf6e3', s1: '#d4c19c', joint: '#ffd700', b0: '#f0ece4', b1: '#b8aa90', inlay: '#d4af37', wrap: '#7a5c12' } },
];
export const CUE_BY_ID = Object.fromEntries(CUES.map((c) => [c.id, c]));

/** The equipped cue (falls back to Driftwood). */
export function myCue() {
  const s = load();
  const id = s.cues?.on;
  return CUE_BY_ID[id] && (id === 'driftwood' || s.cues?.owned?.[id]) ? CUE_BY_ID[id] : CUES[0];
}
/** What a cue's stats mean in play. */
export const cueAids = (cue) => ({
  guide: [0.6, 0.8, 1, 1.25, 1.5][cue.aim - 1],
  power: [0.84, 0.88, 0.92, 0.96, 1][cue.force - 1],
  spin: [0.55, 0.65, 0.75, 0.85, 0.95][cue.spin - 1],
});

const bar = (label, v) => `<div class="cue-stat"><span>${label}</span><i>${Array.from({ length: 5 }, (_, i) => `<b class="${i < v ? 'on' : ''}"></b>`).join('')}</i></div>`;
/** A CSS picture of the cue, tip on the left. */
export const cueArt = (c) => `<div class="cue-art" style="--tip:${c.tip};--fer:${c.fer};--s0:${c.s0};--s1:${c.s1};--joint:${c.joint};--b0:${c.b0};--b1:${c.b1};--inlay:${c.inlay};--wrap:${c.wrap}"></div>`;

/** The cue rack: buy with shells, tap to use. Resolves when closed. */
export async function cueShop() {
  for (;;) {
    const s = load();
    const on = myCue().id;
    const owned = (id) => id === 'driftwood' || !!s.cues?.owned?.[id];
    const r = await modal(`<h2>🎱 Cue rack</h2>
      <p class="small muted">Every cue trades <b>aim</b>, <b>force</b> and <b>spin</b> – pick the one that suits your game. You have <b>${fmt(s.shells)} 🐚</b></p>
      <div class="cue-list">${CUES.map((c) => `
        <button class="cue-card ${c.id === on ? 'on' : ''}" data-cue="${c.id}">
          ${cueArt(c.c)}
          <div class="cue-meta"><b>${esc(c.name)}</b><small>${esc(c.blurb)}</small></div>
          <div class="cue-stats">${bar('Aim', c.aim)}${bar('Force', c.force)}${bar('Spin', c.spin)}</div>
          <span class="cue-price">${c.id === on ? '✓ In use' : owned(c.id) ? 'Use' : `${fmt(c.price)} 🐚`}</span>
        </button>`).join('')}</div>`, {
      buttons: [{ label: 'Done', value: 'done', cls: 'green' }],
      onOpen: (sheet) => { for (const b of sheet.querySelectorAll('[data-cue]')) b.onclick = () => closeModal(`cue:${b.dataset.cue}`); },
    });
    if (!r || !String(r).startsWith('cue:')) return;
    const c = CUE_BY_ID[r.slice(4)];
    if (!c) return;
    if (!owned(c.id)) {
      if (load().shells < c.price) { sfx.bad(); toast(`You need ${fmt(c.price - load().shells)} more 🐚`); continue; }
      const yes = await modal(`<h2>Buy ${esc(c.name)}?</h2>${cueArt(c.c)}<p class="small">${esc(c.blurb)}</p><p>For <b>${fmt(c.price)} 🐚</b> (you have ${fmt(load().shells)})</p>`, {
        buttons: [{ label: `Buy for ${fmt(c.price)} 🐚`, value: true, cls: 'green' }, { label: 'Not now', value: false, cls: 'ghost' }], row: true,
      });
      if (!yes) continue;
      update((d) => { d.shells -= c.price; d.cues = { ...(d.cues || {}), owned: { ...(d.cues?.owned || {}), [c.id]: 1 }, on: c.id }; });
      sfx.coin(); haptic(20); toast(`🎱 ${c.name} is yours!`);
    } else {
      update((d) => { d.cues = { ...(d.cues || {}), on: c.id }; });
      sfx.tap();
    }
  }
}
