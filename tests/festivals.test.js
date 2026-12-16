import test from 'node:test';
import assert from 'node:assert/strict';
import { festivalOn, resolveFestive, rememberChoice, FESTIVALS } from '../public/js/festivals.js';

const at = (y, m, d) => new Date(y, m - 1, d, 12);

test('fixed festivals: Christmas, then New Year across the year boundary', () => {
  assert.equal(festivalOn(at(2026, 12, 17)), null);
  assert.equal(festivalOn(at(2026, 12, 18)).id, 'xmas');
  assert.equal(festivalOn(at(2026, 12, 27)).id, 'xmas');
  assert.equal(festivalOn(at(2026, 12, 28)).id, 'newyear');
  assert.equal(festivalOn(at(2027, 1, 3)).id, 'newyear');
  assert.equal(festivalOn(at(2027, 1, 4)), null);
  // one key for the whole New Year window, even after midnight
  assert.equal(festivalOn(at(2026, 12, 31)).key, festivalOn(at(2027, 1, 2)).key);
  assert.notEqual(festivalOn(at(2026, 12, 20)).key, festivalOn(at(2027, 12, 20)).key);
});

test('moon-calendar festivals follow their listed days', () => {
  assert.equal(festivalOn(at(2027, 2, 6)).id, 'lunar');
  assert.equal(festivalOn(at(2027, 2, 1)).id, 'lunar');
  assert.equal(festivalOn(at(2027, 2, 14)), null);
  assert.equal(festivalOn(at(2027, 3, 23)).id, 'holi'); // either listed day for Holi 2027 is covered
  assert.equal(festivalOn(at(2027, 3, 16)), null);
  assert.equal(festivalOn(at(2027, 10, 29)).id, 'diwali');
  assert.equal(festivalOn(at(2028, 10, 15)).id, 'diwali');
  assert.equal(festivalOn(at(2027, 3, 9)).id, 'eid');
  assert.equal(festivalOn(at(2028, 1, 26)).id, 'lunar');
  assert.equal(festivalOn(at(2030, 6, 1)), null);
});

test('every festival turns up in the years that have dates listed', () => {
  const seen = new Set();
  for (let y = 2027; y <= 2028; y++) {
    for (let d = new Date(y, 0, 1); d.getFullYear() === y; d.setDate(d.getDate() + 1)) {
      const f = festivalOn(new Date(d), { preview: false });
      if (f) seen.add(f.id);
    }
  }
  for (const f of FESTIVALS) assert.ok(seen.has(f.id), f.id);
});

test('the festival is the default, but a pick wins for that festival only', () => {
  const mine = { cozy: 'on', cozySound: 'rain', festive: true };
  const day = at(2026, 12, 20);
  assert.equal(resolveFestive(mine, day).settings.cozySound, 'xmas');
  assert.equal(resolveFestive({ cozy: 'off', cozySound: 'rain' }, day).settings.cozy, 'on'); // even from "Sunny reef"

  // they pick Forest night during Christmas → it sticks
  const picked = { cozy: 'on', cozySound: 'forest' };
  rememberChoice(picked, day);
  assert.equal(resolveFestive(picked, day).settings.cozySound, 'forest');
  assert.equal(resolveFestive(picked, day).festival, null);
  // … and the next festival is a fresh default
  assert.equal(resolveFestive(picked, at(2027, 2, 6)).settings.cozySound, 'lunar');
  // … and so is next Christmas
  assert.equal(resolveFestive(picked, at(2027, 12, 20)).settings.cozySound, 'xmas');

  // choosing the festival's own vibe clears the pick
  const back = { ...picked, cozySound: 'xmas' };
  rememberChoice(back, day);
  assert.equal(back.festPick, '');
});

test('festive themes can be switched off, and nothing changes outside festivals', () => {
  const off = { cozy: 'on', cozySound: 'rain', festive: false };
  assert.equal(resolveFestive(off, at(2026, 12, 20)).settings.cozySound, 'rain');
  const mine = { cozy: 'night', cozySound: 'ocean' };
  const normal = at(2027, 5, 5);
  assert.equal(resolveFestive(mine, normal).settings, mine);
});
