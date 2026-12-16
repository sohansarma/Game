// Festive vibes. Each festival is a vibe (sound, sky, colours, logo) that the
// calendar switches on by itself as the default while it's on. It never
// overrides a choice: pick any other vibe during a festival and your pick
// stays until the next festival; or turn "Festive themes" off for good.
//
//   • Fixed-date festivals repeat every year (Christmas, New Year).
//   • Moon-calendar festivals (Lunar New Year, Holi, Eid, Diwali) move, so
//     their main day is listed per year, with a few days either side. Add the
//     next years here as they're published (the windows are wide on purpose:
//     moon sightings can shift a day).
//
// Preview any of them with  ?festival=diwali  (this visit only).

export const FESTIVALS = [
  { id: 'xmas', vibe: 'xmas', name: 'Christmas', every: { from: [12, 18], to: [12, 27] } },
  { id: 'newyear', vibe: 'newyear', name: 'New Year', every: { from: [12, 28], to: [1, 3] } },
  { id: 'lunar', vibe: 'lunar', name: 'Lunar New Year', on: { 2027: '2027-02-06', 2028: '2028-01-26' }, before: 5, after: 7 },
  { id: 'holi', vibe: 'holi', name: 'Holi', on: { 2027: '2027-03-22', 2028: '2028-03-11' }, before: 3, after: 2 },
  { id: 'eid', vibe: 'eid', name: 'Eid', on: { 2027: '2027-03-10', 2028: '2028-02-27' }, before: 2, after: 3 },
  { id: 'diwali', vibe: 'diwali', name: 'Diwali', on: { 2027: '2027-10-29', 2028: '2028-10-17' }, before: 4, after: 2 },
];
export const FESTIVAL = Object.fromEntries(FESTIVALS.map((f) => [f.id, f]));

const DAY = 86400000;
const utc = (y, m, d) => Date.UTC(y, m - 1, d);

/** The festival on `date` (local time), or null. `key` is unique per festival and year. */
export function festivalOn(date = new Date(), { preview = true } = {}) {
  if (preview) {
    const id = previewId();
    if (id && FESTIVAL[id]) return { ...FESTIVAL[id], key: `preview-${id}`, preview: true };
  }
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  for (const f of FESTIVALS) {
    if (f.every) {
      const md = m * 100 + d, a = f.every.from[0] * 100 + f.every.from[1], b = f.every.to[0] * 100 + f.every.to[1];
      const inside = a <= b ? md >= a && md <= b : md >= a || md <= b;
      if (inside) return { ...f, key: `${f.id}-${a > b && md <= b ? y - 1 : y}` }; // a window that spans New Year keeps one key
    } else if (f.on) {
      for (const yr of [y - 1, y, y + 1]) {
        if (!f.on[yr]) continue;
        const [fy, fm, fd] = f.on[yr].split('-').map(Number);
        const diff = Math.round((utc(y, m, d) - utc(fy, fm, fd)) / DAY);
        if (diff >= -f.before && diff <= f.after) return { ...f, key: `${f.id}-${fy}` };
      }
    }
  }
  return null;
}

/** ?festival=diwali in the address bar previews that festival for this visit. */
export function previewId() {
  try { return new URLSearchParams(globalThis.location?.search || '').get('festival') || ''; } catch { return ''; }
}

/**
 * The settings the app should actually run with today. While a festival is on
 * (and festive themes are enabled, and the player hasn't picked something else
 * for this festival) its vibe is switched on; otherwise the player's own vibe
 * is used untouched.
 */
export function resolveFestive(settings, date = new Date()) {
  if (settings.festive === false) return { settings, festival: null };
  const f = festivalOn(date);
  if (!f) return { settings, festival: null };
  if (!f.preview && settings.festPick === f.key) return { settings, festival: null };
  return { settings: { ...settings, cozy: 'on', cozySound: f.vibe }, festival: f };
}

/**
 * Call after the player changes their vibe: remembers that they chose, so the
 * calendar won't override it for the rest of this festival. Choosing the
 * festival's own vibe clears that.
 */
export function rememberChoice(settings, date = new Date()) {
  const f = festivalOn(date, { preview: false });
  if (!f) return;
  settings.festPick = settings.cozy !== 'off' && settings.cozySound === f.vibe ? '' : f.key;
}
