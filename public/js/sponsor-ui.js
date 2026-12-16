// Draws the sponsor slots. Any element written as sponsorSlot('hub_top') is
// filled in automatically (also inside pop-ups) once the page has it, and is
// emptied the moment its paid period ends. Nothing shows for a slot that has
// no sponsor, so players never see an empty box.

import { sponsors as fetchSponsors } from './api.js';
import { load } from './storage.js';

let cache = { at: 0, map: null, pending: null };

/** HTML for a slot; drop it anywhere in a screen or pop-up. */
export const sponsorSlot = (id) => `<div class="sponsor-slot" data-slot="${id}"></div>`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function map() {
  if (cache.map && Date.now() - cache.at < 600000) return cache.map;
  cache.pending ||= fetchSponsors().then((m) => { cache = { at: Date.now(), map: m, pending: null }; return m; });
  return cache.pending;
}

async function fill(el) {
  if (load().ageBand === 'u13') return; // no sponsors for under-13s, same as ads
  const m = await map();
  const s = m[el.dataset.slot];
  if (!s || s.end <= Date.now() || !el.isConnected || el.firstChild) return;
  const img = `<img src="${esc(s.logo)}" alt="${esc(s.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
  el.dataset.end = s.end;
  el.innerHTML = `<span class="sponsor-label">Sponsored by</span>${s.link ? `<a href="${esc(s.link)}" target="_blank" rel="sponsored noopener noreferrer" aria-label="${esc(s.name)} (sponsor)">${img}</a>` : img}`;
  el.querySelector('img').onerror = () => { el.innerHTML = ''; }; // broken logo link: show nothing
}

const scan = (root) => {
  if (root.nodeType !== 1) return;
  if (root.matches?.('[data-slot]')) fill(root);
  for (const el of root.querySelectorAll?.('[data-slot]') || []) fill(el);
};

export function initSponsors() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) scan(n); }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
  // hide a logo the second its time is up, even if the screen stays open
  setInterval(() => {
    for (const el of document.querySelectorAll('[data-slot][data-end]')) {
      if (Number(el.dataset.end) <= Date.now()) { el.innerHTML = ''; delete el.dataset.end; cache.at = 0; }
    }
  }, 15000);
}
