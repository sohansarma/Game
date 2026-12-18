// Online Bluff: the server deals, keeps hands secret and referees every move.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startTarget, remote } from './_target.js';
import { aiPlay, aiWantsCall, rankOf } from '../public/js/arcade/bluff.js';
import { Rng } from '../public/js/rng.js';

let target, base;
before(async () => {
  process.env.TIDEPOP_BLUFF_BOT_MS = '0';
  process.env.TIDEPOP_BLUFF_REACT_MS = '0';
  target = await startTarget('bluff', { rate: { capacity: 100000, refillPerSec: 1000 } });
  base = target.base;
});
after(() => {
  target.close();
  delete process.env.TIDEPOP_BLUFF_BOT_MS;
  delete process.env.TIDEPOP_BLUFF_REACT_MS;
  delete process.env.TIDEPOP_BLUFF_AWAY_MS;
});

const post = (body) => fetch(base + '/api/bluff', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const look = (code, key, since = 0) => fetch(`${base}/api/bluff?${new URLSearchParams({ code, key, since })}`).then(async (r) => ({ status: r.status, body: await r.json() }));
let n = 0;
async function player(name) {
  const r = await fetch(base + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ playerId: `bluff-${Date.now()}-${n++}`, name }) }).then((x) => x.json());
  return { ...r, name };
}
const code = () => 'BLF' + 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n++ % 32] + 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[(n * 7) % 32];

async function table({ people = 2, size = people, bots = false, fours = false } = {}) {
  const c = code();
  const ps = [];
  for (let i = 0; i < people; i++) ps.push(await player(['Ana Sea', 'Raj Reef', 'Mia Moon', 'Leo Wave'][i]));
  const h = await post({ action: 'create', code: c, size, bots, fours, playerId: ps[0].playerId, token: ps[0].token });
  assert.equal(h.status, 200, JSON.stringify(h.body));
  ps[0].key = h.body.key;
  for (const p of ps.slice(1)) {
    const j = await post({ action: 'join', code: c, playerId: p.playerId, token: p.token });
    assert.equal(j.status, 200, JSON.stringify(j.body));
    p.key = j.body.key;
  }
  return { c, ps };
}
const act = (c, p, action, extra = {}) => post({ action, code: c, key: p.key, playerId: p.playerId, token: p.token, ...extra });

test('bluff online: lobby, deal, and every seat sees only its own hand', async () => {
  const { c, ps } = await table({ people: 3 });
  assert.equal((await act(c, ps[1], 'start')).status, 403, 'only the host deals');
  const s = await act(c, ps[0], 'start');
  assert.equal(s.status, 200);
  const views = await Promise.all(ps.map((p) => look(c, p.key)));
  const all = new Set();
  views.forEach(({ body: v }, i) => {
    assert.equal(v.me, i);
    assert.equal(v.table.hand.length, v.table.counts[i]);
    const deal = v.events.find((e) => e.t === 'deal');
    deal.hands.forEach((h, p) => assert.equal(h.length > 0, p === i, 'the deal shows only your own cards'));
    for (const c2 of v.table.hand) all.add(c2);
    assert.ok(!('seed' in v) && !JSON.stringify(v).includes('"seed"'), 'the shuffle is never sent');
  });
  assert.equal(all.size, 52, 'three private hands make the whole deck');
  assert.equal((await look(c, 'f'.repeat(32))).status, 403, 'a wrong seat key sees nothing');
  assert.equal((await post({ action: 'join', code: c, playerId: (await player('Late Lobster')).playerId, token: 'x' })).status, 401);
});

test('bluff online: turns are enforced, plays are face down to others, first BLUFF wins', async () => {
  const { c, ps } = await table({ people: 3 });
  await act(c, ps[0], 'start');
  let v = (await look(c, ps[0].key)).body;
  const turn = v.table.turn;
  const other = ps[(turn + 1) % 3];
  const tp = ps[turn];
  const mine = (await look(c, tp.key)).body.table.hand;
  assert.equal((await act(c, other, 'play', { cards: [mine[0]], rank: 0 })).status, 409, 'not your turn');
  assert.equal((await act(c, tp, 'play', { cards: [mine[0]], rank: rankOf(mine[0]) === 0 ? 1 : 0 })).status, 200, 'a lie is a legal play');
  // the others see a face-down play
  const ov = (await look(c, other.key)).body;
  const play = ov.events.filter((e) => e.t === 'play').at(-1);
  assert.ok(play.cards.every((x) => x < 0), 'other players see stand-ins, not the cards');
  assert.ok(ov.mayCall, 'anyone may call – not only the next player');
  // two people shout at once: the first one counts
  const callers = ps.filter((_, i) => i !== turn);
  const [a, b] = await Promise.all(callers.map((p) => act(c, p, 'call')));
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  v = (await look(c, tp.key)).body;
  const call = v.events.find((e) => e.t === 'call');
  assert.ok(call && call.lie, 'the lie was caught');
  assert.equal(call.loser, turn);
  assert.ok(call.taken.every((x) => x >= 0), 'the liar sees the cards they pick up');
  const seen = (await look(c, ps.find((_, i) => i !== turn).key)).body.events.find((e) => e.t === 'call');
  assert.ok(seen.cards.every((x) => x >= 0), 'the called cards are turned over for everyone');
  assert.ok(seen.taken.every((x) => x < 0), 'but only the liar sees the rest of the pile');
});

test('bluff online: bots fill seats and a whole game plays out to a finishing order', async () => {
  const { c, ps } = await table({ people: 2, size: 4, bots: true });
  await act(c, ps[0], 'start');
  const rng = new Rng(9);
  const since = [0, 0];
  let over = null;
  for (let g = 0; g < 4000 && !over; g++) {
    for (const [i, p] of ps.entries()) {
      const r = await look(c, p.key, since[i]);
      assert.equal(r.status, 200);
      const v = r.body;
      since[i] = v.total;
      if (v.over) { over = v; break; }
      // drive this person like a bot, through the same public view
      const t = { hands: v.table.counts.map((k, q) => (q === i ? v.table.hand : Array(k).fill(-1))), rank: v.table.rank, leading: v.table.rank === null, last: v.table.last, quads: v.table.quads, pileCards: v.table.pile, roundClaims: v.table.last ? v.table.last.n : 0, hasCards: (q) => v.table.counts[q] > 0, mayCall: () => v.mayCall };
      if (v.mayCall && aiWantsCall(t, i, 0.5, rng, v.myTurn) && rng.next() < 0.5) await act(c, p, 'call');
      else if (v.myTurn) {
        const a = aiPlay(t, i, 0.5, rng);
        await (a.pass ? act(c, p, 'pass') : act(c, p, 'play', { cards: a.cards, rank: a.rank }));
      }
    }
  }
  assert.ok(over, 'the game finished');
  assert.equal(over.players.length, 4);
  assert.equal(over.players.filter((x) => x.bot).length, 2);
  assert.equal(new Set(over.result.order).size, 4);
  // deal again with the same table
  assert.equal((await act(c, ps[0], 'start')).status, 200);
  const again = (await look(c, ps[1].key)).body;
  assert.equal(again.round, 2);
  assert.ok(!again.over);
});

test('bluff online: a player who goes silent on their turn is handed to a bot; leaving does the same', { skip: remote && 'sets a server timing' }, async () => {
  {
    const { c, ps } = await table({ people: 2 });
    await act(c, ps[0], 'start');
    const turn = (await look(c, ps[0].key)).body.table.turn; // whose turn, before anyone counts as away
    process.env.TIDEPOP_BLUFF_AWAY_MS = '0';
    try {
      await new Promise((r) => setTimeout(r, 10));
      const v = (await look(c, ps[1 - turn].key)).body;
      assert.ok(v.seats[turn].away && v.players[turn].bot, 'the silent seat is now a bot');
      assert.equal((await act(c, ps[turn], 'play', { cards: [] })).status, 409, 'a bot is playing that seat now');
    } finally { delete process.env.TIDEPOP_BLUFF_AWAY_MS; }
  }
  const { c, ps } = await table({ people: 3 });
  await act(c, ps[0], 'start');
  assert.equal((await act(c, ps[2], 'leave')).status, 200);
  const v = (await look(c, ps[0].key)).body;
  assert.ok(v.seats[2].left && v.players[2].bot);
});

test('bluff online: a full table and a started game turn people away', async () => {
  const { c } = await table({ people: 2 });
  const p = await player('Extra Eel');
  assert.equal((await post({ action: 'join', code: c, playerId: p.playerId, token: p.token })).status, 409, 'table full');
  const t2 = await table({ people: 2, size: 3 });
  await act(t2.c, t2.ps[0], 'start');
  assert.equal((await post({ action: 'join', code: t2.c, playerId: p.playerId, token: p.token })).status, 409, 'already started');
  assert.equal((await post({ action: 'join', code: 'ZZZZZ', playerId: p.playerId, token: p.token })).status, 404);
});

test('bluff online: two players send reactions and messages both ways', async () => {
  const { c, ps } = await table({ people: 2 });
  await act(c, ps[0], 'start');
  const a = await act(c, ps[0], 'say', { emoji: '😂' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal((await act(c, ps[1], 'say', { text: '  Nice   one!  ' })).status, 200);
  assert.equal((await act(c, ps[1], 'say', { emoji: '🎉' })).status, 200);
  assert.equal((await act(c, ps[0], 'say', { text: 'Trust me 😇' })).status, 200);
  for (const p of ps) {
    const chat = (await look(c, p.key)).body.chat.map(({ seat, e, text }) => ({ seat, ...(e ? { e } : { text }) }));
    assert.deepEqual(chat, [{ seat: 0, e: '😂' }, { seat: 1, text: 'Nice one!' }, { seat: 1, e: '🎉' }, { seat: 0, text: 'Trust me 😇' }], 'both seats see the same table talk');
  }
  const ns = (await look(c, ps[1].key)).body.chat.map((x) => x.n);
  assert.deepEqual(ns, [...ns].sort((x, y) => x - y), 'numbered in order, so a phone shows each one once');
  // what the table won't carry
  assert.equal((await act(c, ps[0], 'say', { emoji: '💩' })).status, 400, 'only the listed reactions');
  assert.equal((await act(c, ps[0], 'say', { text: '' })).status, 400, 'empty');
  assert.equal((await act(c, ps[0], 'say', { text: 'x'.repeat(41) })).status, 400, 'too long');
  assert.equal((await act(c, ps[0], 'say', { text: 'see www.example.com' })).status, 400, 'no links');
  assert.equal((await act(c, ps[0], 'say', { text: 'call 98765 43210' })).status, 400, 'no phone numbers');
  assert.equal((await act(c, ps[0], 'say', { text: 'you sh1t' })).status, 400, 'nothing rude');
  assert.equal((await act(c, ps[0], 'say', { text: 'this hit hard' })).status, 200, 'innocent words across a space are fine');
  assert.equal((await post({ action: 'say', code: c, key: 'f'.repeat(32), playerId: ps[0].playerId, token: ps[0].token, emoji: '😂' })).status, 403, 'only seats at the table talk');
  // a burst is slowed down
  const burst = [];
  for (let i = 0; i < 8; i++) burst.push((await act(c, ps[1], 'say', { emoji: '👏' })).status);
  assert.ok(burst.includes(429), `a flood is slowed down (${burst})`);
  // talk works in the lobby too, before the deal
  const t2 = await table({ people: 2 });
  assert.equal((await act(t2.c, t2.ps[1], 'say', { text: 'Ready!' })).status, 200);
  assert.equal((await look(t2.c, t2.ps[0].key)).body.chat.at(-1).text, 'Ready!');
});
