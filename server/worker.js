// Tidepop on Cloudflare: one Worker serves everything at tidepop.in.
//
//   tidepop.in/*      → the game's static files (public/), via Workers Static Assets
//   tidepop.in/api/*  → the API (server/api.js – the same code the Node server runs)
//
// Where things run and live:
//   • The Worker runs in Cloudflare's data centre closest to each player.
//     Replaying a submitted game to check its score (the heavy part) happens
//     here, so it scales out with traffic.
//   • All data – players, accounts, leaderboards, leagues, online matches,
//     usage counts – lives in ONE Durable Object (class TidepopStore) with
//     Cloudflare's built-in SQLite storage. Durable means every change is
//     stored before the reply goes out, and Cloudflare keeps 30 days of
//     point-in-time recovery. The object keeps the data in memory while it's
//     busy, exactly like the Node server, so reads are instant.
//   • Cloud saves (up to 200 KB each) get their own table and are only read
//     when a player syncs.

import { DurableObject } from 'cloudflare:workers';
import { createApi, verifyScore, apiHeaders } from './api.js';
import { trackChanges, fromRows } from './tracked.js';

const MAX_BODY = 64 * 1024;
const MAX_SCORE_BODY = 320 * 1024;
const MAX_SAVE_BODY = 200 * 1024 + 8192;
const STORE_NAME = 'tidepop-main';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  // the default policy: ad networks need to know which site an ad is shown on
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000',
};

const json = (status, body, origin = '*') => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: apiHeaders(origin) });

async function readJson(request, max) {
  const text = await request.text();
  if (text.length > max) throw Object.assign(new Error('body too large'), { status: 413 });
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error('invalid json'), { status: 400 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // one address for everyone: www.tidepop.in → tidepop.in
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith('/api/')) return api(request, env, url);
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};

async function api(request, env, url) {
  if (request.method === 'OPTIONS') return json(204, {}, env.ALLOWED_ORIGIN || '*');
  const headers = new Headers({
    'content-type': 'application/json',
    'x-tp-ip': request.headers.get('cf-connecting-ip') || 'x',
  });
  const adminKey = request.headers.get('x-admin-key');
  if (adminKey) headers.set('x-admin-key', adminKey);
  let body = null;
  if (request.method === 'POST') {
    try {
      const raw = await readJson(request, url.pathname === '/api/account/save' ? MAX_SAVE_BODY : url.pathname === '/api/scores' ? MAX_SCORE_BODY : MAX_BODY);
      if (url.pathname === '/api/scores') {
        // check the game here, before it reaches the database, so a slow
        // replay never holds up anyone else's request
        headers.set('x-tp-verified', JSON.stringify(verifyScore(raw)));
      }
      body = JSON.stringify(raw);
    } catch (e) {
      if (!e.status) console.error(e);
      return json(e.status || 500, { error: e.status ? e.message : 'server error' }, env.ALLOWED_ORIGIN || '*');
    }
  }
  // Only this Worker can reach the Durable Object, so the headers above can be
  // trusted there; a player's own x-tp-* headers never get through.
  const stub = env.DB.get(env.DB.idFromName(STORE_NAME), { locationHint: env.STORE_LOCATION || 'apac' });
  return stub.fetch(new Request(url.toString(), { method: request.method, headers, body }));
}

/** The database: one instance holds all of Tidepop's data. */
export class TidepopStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS kv (top TEXT NOT NULL, sub TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (top, sub))');
    sql.exec('CREATE TABLE IF NOT EXISTS saves (user TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql = sql;
    const raw = fromRows(sql.exec('SELECT top, sub, v FROM kv').toArray());
    raw.players ||= {};
    raw.boards ||= {};
    this.tracker = trackChanges(raw);
    const store = {
      db: this.tracker.db,
      dirty() {}, // every request is written out when it finishes (persist)
      flush: () => this.persist(),
      saves: {
        get: (u) => { const r = sql.exec('SELECT v FROM saves WHERE user = ?', u).toArray()[0]; return r ? JSON.parse(r.v) : null; },
        put: (u, v) => { sql.exec('INSERT OR REPLACE INTO saves (user, v, at) VALUES (?, ?, ?)', u, JSON.stringify(v), Date.now()); },
        delete: (u) => { sql.exec('DELETE FROM saves WHERE user = ?', u); },
        count: () => sql.exec('SELECT COUNT(*) AS n FROM saves').one().n,
      },
    };
    this.api = createApi(store, { env });
    this.persist(); // createApi may tidy up old data on start
  }

  /** Writes every record the last request(s) changed, in one transaction. */
  persist() {
    const { clear, rows } = this.tracker.takeChanges();
    if (!clear.length && !rows.length) return;
    this.ctx.storage.transactionSync(() => {
      for (const top of clear) this.sql.exec('DELETE FROM kv WHERE top = ?', top);
      for (const r of rows) {
        if (r.value === undefined) this.sql.exec('DELETE FROM kv WHERE top = ? AND sub = ?', r.top, r.sub);
        else this.sql.exec('INSERT OR REPLACE INTO kv (top, sub, v) VALUES (?, ?, ?)', r.top, r.sub, JSON.stringify(r.value));
      }
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const verified = request.headers.get('x-tp-verified');
    const out = await this.api.route({
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      ip: request.headers.get('x-tp-ip') || 'x',
      headers: { 'x-admin-key': request.headers.get('x-admin-key') || '' },
      readBody: (max) => readJson(request, max),
      verified: verified ? JSON.parse(verified) : undefined,
    });
    this.persist();
    return json(out.status, out.body, this.api.origin);
  }
}
