// Sponsor slot: one company logo, shown small on the home screen for the
// period the company paid for. Shared by the server (validation, pricing,
// "who is live right now") and the game (drawing the slot).
//
// A sponsorship is { id, name, logo, link, start, end, paid } – times are
// milliseconds since 1970. It is "live" only while start <= now < end, so it
// disappears on its own the moment the period is over; nothing has to be
// switched off by hand.

export const DAY = 86400000;

/** Rate card, in rupees per day. Longer bookings get a lower daily rate. */
export const RATES = [
  { fromDays: 1, perDay: 500 },
  { fromDays: 7, perDay: 400 },
  { fromDays: 30, perDay: 300 },
  { fromDays: 90, perDay: 220 },
];
export const MAX_DAYS = 365;

/** What a booking of `days` days costs: { days, perDay, total }. */
export function quote(days) {
  const d = Math.floor(days);
  if (!(d >= 1) || d > MAX_DAYS) return null;
  const perDay = [...RATES].reverse().find((r) => d >= r.fromDays).perDay;
  return { days: d, perDay, total: d * perDay };
}

const httpsUrl = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
};

/** Checks what the team entered. Returns { sponsor } or { error }. */
export function cleanSponsor(b, nowMs = Date.now()) {
  const name = typeof b?.name === 'string' ? b.name.trim().slice(0, 40) : '';
  if (!name) return { error: 'name needed' };
  const logo = httpsUrl(b.logo);
  if (!logo || logo.length > 500) return { error: 'logo must be an https image link' };
  const link = b.link ? httpsUrl(b.link) : '';
  if (b.link && (!link || link.length > 500)) return { error: 'link must be https' };
  const start = b.start === undefined ? nowMs : Number(new Date(b.start));
  let end = b.end !== undefined ? Number(new Date(b.end)) : NaN;
  if (Number.isNaN(end) && b.days !== undefined) {
    const q = quote(Number(b.days));
    if (!q) return { error: `days must be 1–${MAX_DAYS}` };
    end = start + q.days * DAY;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'give days, or start and end' };
  if (end <= start) return { error: 'end must be after start' };
  if (end - start > MAX_DAYS * DAY) return { error: `at most ${MAX_DAYS} days` };
  const q = quote(Math.ceil((end - start) / DAY));
  const paid = b.paid === undefined ? q.total : Number(b.paid);
  if (!Number.isFinite(paid) || paid < 0) return { error: 'bad amount' };
  return { sponsor: { name, logo, link, start, end, paid } };
}

/** The sponsor that is live at `nowMs` (the one ending last if two overlap), or null. */
export function liveSponsor(list, nowMs = Date.now()) {
  let best = null;
  for (const s of Object.values(list || {})) if (s.start <= nowMs && nowMs < s.end && (!best || s.end > best.end)) best = s;
  return best;
}
