// Sponsor slots: company logos shown small in 8 places around the game, each
// with its own price. Shared by the server (validation, pricing, "who is live
// right now"), the game (drawing the slots) and the advertiser form
// (sponsor.html, live price quote).
//
// A sponsorship is { slot, name, logo, link, start, end, paid } – times are
// milliseconds since 1970. It is "live" only while start <= now < end, so it
// disappears on its own the moment the period is over.

export const DAY = 86400000;
export const MAX_DAYS = 365;

/** The 8 places, with the price (₹ per day) of a one-day booking. */
export const SLOTS = [
  { id: 'hub_top', label: 'Home – top', where: 'Right under the Tidepop title on the home screen. Seen by every player on every visit.', perDay: 900 },
  { id: 'hub_mid', label: 'Home – middle', where: 'Between the game cards and the daily missions on the home screen.', perDay: 700 },
  { id: 'hub_bottom', label: 'Home – bottom', where: 'Footer of the home screen.', perDay: 300 },
  { id: 'level_complete', label: 'Level / dive complete', where: 'On the "Level complete" and "Dive complete" celebration pop-ups.', perDay: 800 },
  { id: 'daily_treasure', label: 'Daily treasure', where: 'On the daily reward pop-up that players open every day.', perDay: 600 },
  { id: 'leaderboard', label: 'Leaderboards', where: 'Bottom of the leaderboard screens.', perDay: 400 },
  { id: 'league', label: 'Weekly league', where: 'Bottom of the weekly league screen.', perDay: 350 },
  { id: 'cove', label: 'Cozy Cove', where: 'Bottom of the "Your Cozy Cove" decorating screen.', perDay: 250 },
];
export const SLOT_IDS = SLOTS.map((s) => s.id);
export const SLOT = Object.fromEntries(SLOTS.map((s) => [s.id, s]));

/** Longer bookings pay less per day (a share of the one-day price). */
export const DISCOUNTS = [
  { fromDays: 1, share: 1 },
  { fromDays: 7, share: 0.8 },
  { fromDays: 30, share: 0.6 },
  { fromDays: 90, share: 0.45 },
];

/** Price of one slot for `days` days: { slot, days, perDay, total } or null. */
export function quote(slot, days) {
  const s = SLOT[slot];
  const d = Math.floor(days);
  if (!s || !(d >= 1) || d > MAX_DAYS) return null;
  const share = [...DISCOUNTS].reverse().find((x) => d >= x.fromDays).share;
  const perDay = Math.round(s.perDay * share);
  return { slot, days: d, perDay, total: d * perDay };
}

/** Price of several slots together. */
export function quoteMany(slots, days) {
  const lines = (slots || []).map((s) => quote(s, days));
  if (!lines.length || lines.some((l) => !l)) return null;
  return { lines, total: lines.reduce((a, l) => a + l.total, 0) };
}

const httpsUrl = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
};
export { httpsUrl };

/** Checks what the team entered. Returns { sponsor } or { error }. */
export function cleanSponsor(b, nowMs = Date.now()) {
  if (!SLOT[b?.slot]) return { error: `slot must be one of: ${SLOT_IDS.join(', ')}` };
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '';
  if (!name) return { error: 'name needed' };
  const logo = httpsUrl(b.logo);
  if (!logo || logo.length > 500) return { error: 'logo must be an https image link' };
  const link = b.link ? httpsUrl(b.link) : '';
  if (b.link && (!link || link.length > 500)) return { error: 'link must be https' };
  const start = b.start === undefined ? nowMs : Number(new Date(b.start));
  let end = b.end !== undefined ? Number(new Date(b.end)) : NaN;
  if (Number.isNaN(end) && b.days !== undefined) {
    const q = quote(b.slot, Number(b.days));
    if (!q) return { error: `days must be 1–${MAX_DAYS}` };
    end = start + q.days * DAY;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'give days, or start and end' };
  if (end <= start) return { error: 'end must be after start' };
  if (end - start > MAX_DAYS * DAY) return { error: `at most ${MAX_DAYS} days` };
  const q = quote(b.slot, Math.ceil((end - start) / DAY));
  const paid = b.paid === undefined ? q.total : Number(b.paid);
  if (!Number.isFinite(paid) || paid < 0) return { error: 'bad amount' };
  return { sponsor: { slot: b.slot, name, logo, link, start, end, paid } };
}

/** { slotId: sponsor } for everything live at `nowMs`. */
export function liveSponsors(list, nowMs = Date.now()) {
  const out = {};
  for (const s of Object.values(list || {})) {
    if (s.start <= nowMs && nowMs < s.end && (!out[s.slot] || s.end > out[s.slot].end)) out[s.slot] = s;
  }
  return out;
}

/** Another booking of the same slot that overlaps [start, end), or null. */
export function conflict(list, slot, start, end) {
  return Object.values(list || {}).find((s) => s.slot === slot && s.start < end && start < s.end) || null;
}
