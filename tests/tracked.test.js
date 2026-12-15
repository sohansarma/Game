// The Cloudflare store writes only the records a request changed. Check that
// those row writes always rebuild exactly the database the API holds in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackChanges, fromRows, SCALAR } from '../server/tracked.js';
import { createApi } from '../server/api.js';
import { ENGINE_VERSION, dayKey } from '../public/js/modes.js';

/** An in-memory stand-in for the SQLite kv table. */
function fakeTable() {
  const rows = new Map();
  return {
    apply({ clear, rows: changes }) {
      for (const top of clear) for (const k of [...rows.keys()]) if (k.startsWith(top + '\0')) rows.delete(k);
      for (const r of changes) {
        const k = r.top + '\0' + r.sub;
        if (r.value === undefined) rows.delete(k);
        else rows.set(k, JSON.stringify(r.value));
      }
    },
    load() { return fromRows([...rows].map(([k, v]) => { const [top, sub] = k.split('\0'); return { top, sub, v }; })); },
  };
}
// empty collections have no rows; the store recreates them on start (db.x ||= {})
const plain = (x) => Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(x))).filter(([, v]) => !(v && typeof v === 'object' && !Object.keys(v).length)));

test('tracker: changes at any depth become the right row writes', () => {
  const raw = { players: { a: { name: 'A', levels: {} } }, boards: {} };
  const t = trackChanges(raw);
  const table = fakeTable();
  table.apply({ clear: ['players', 'boards'], rows: [{ top: 'players', sub: 'a', value: raw.players.a }] });
  const { db } = t;
  db.players.a.levels[3] = 2; // deep change
  (db.boards['x:1'] ||= {}).a = { score: 5 }; // new record
  db.leagues ||= {}; // new collection
  db.leagues.w1 = { groups: [{ members: [] }], of: {} };
  db.leagues.w1.groups[0].members.push({ pid: 'a', pts: 1 }); // array push
  const p = db.players.a;
  db.players.b = { ...p, name: 'B' }; // spread of a tracked object
  delete db.players.a;
  db.flag = 7; // top-level scalar
  const ch = t.takeChanges();
  table.apply(ch);
  assert.deepEqual(plain(table.load()), plain(raw));
  assert.ok(ch.rows.some((r) => r.top === 'flag' && r.sub === SCALAR));
  // nothing changed → nothing written
  assert.deepEqual(t.takeChanges(), { clear: [], rows: [] });
  // stored objects are plain, not proxies
  assert.equal(Object.getPrototypeOf(raw.players.b), Object.prototype);
});

test('tracker: the real API, request by request, always round-trips through rows', async () => {
  const raw = { players: {}, boards: {} };
  const t = trackChanges(raw);
  const table = fakeTable();
  const saves = new Map();
  const store = {
    db: t.db, dirty() {}, flush() {},
    saves: { get: (u) => saves.get(u) ?? null, put: (u, v) => saves.set(u, v), delete: (u) => saves.delete(u), count: () => saves.size },
  };
  const api = createApi(store, { env: { ADMIN_KEY: 'k' }, rate: { capacity: 1e6 } });
  const call = async (method, path, body = {}, q = '') => {
    const out = await api.route({ method, path, query: new URLSearchParams(q), ip: '1.2.3.4', headers: {}, readBody: async () => body });
    table.apply(t.takeChanges());
    assert.deepEqual(plain(table.load()), plain(raw), `${method} ${path} stored exactly what's in memory`);
    return out;
  };
  const r1 = (await call('POST', '/api/register', { name: 'Coral Crab 7' })).body;
  const r2 = (await call('POST', '/api/register', { name: 'Kelp Seal 8' })).body;
  await call('POST', '/api/rename', { ...r1, name: 'Coral Crab 9' });
  const su = await call('POST', '/api/account/signup', { username: 'crabby', password: 'tide-pools-77', ...r1 });
  assert.equal(su.status, 200);
  await call('POST', '/api/account/save', { session: su.body.session, op: 'put', baseRev: 0, save: { v: 1, shells: 9 } });
  assert.equal((await call('POST', '/api/account/save', { session: su.body.session, op: 'get' })).body.save.shells, 9);
  await call('POST', '/api/match', { ...r1, action: 'create', code: 'ABCDE', game: 'ludo', seed: 3, opts: { players: 2 } });
  await call('POST', '/api/match', { ...r2, action: 'join', code: 'ABCDE' });
  await call('POST', '/api/match', { ...r1, action: 'move', code: 'ABCDE', moves: ['r'] });
  await call('POST', '/api/event', { e: 'game', b: 'ludo' });
  await call('POST', '/api/event', { e: 'ad', b: 'reward' });
  await call('POST', '/api/scores', { ...r1, board: 'tideDaily', key: dayKey(), v: ENGINE_VERSION, log: [] });
  const m = await call('GET', '/api/metrics', {}, 'key=k');
  assert.equal(m.body.metrics[dayKey()].ad.reward, 1);
  assert.equal(m.body.totals.accounts, 1);
  assert.equal(m.body.totals.savedGames, 1);
  await call('POST', '/api/account/delete', { session: su.body.session, password: 'tide-pools-77' });
  assert.equal(saves.size, 0, "a deleted account's save goes too");
  await call('POST', '/api/forget', { ...r2 });
  assert.ok(!raw.players[r2.playerId]);
});
