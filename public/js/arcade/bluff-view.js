import { pixelRatio } from '../perf.js';
// Bluff renderer: a green-baize card table with real-looking playing cards,
// three sea-creature opponents, speech bubbles, a face-down pile and the big
// "BLUFF!" reveal. All game logic lives in bluff.js – this file only draws
// the events the sim produces, one after another, at a human pace.

import { RANKS, RANK_PLURAL, PLACE, rankOf, suitOf, claimText } from './bluff.js';

const MEDAL = ['', '🥇', '🥈', '🥉', '4️⃣'];
// online table talk (the server accepts exactly these reactions – server/bluff.js)
const REACTIONS = ['😂', '😎', '😤', '😭', '🎉', '👏', '🙈', '🤔', '😏', '🙏'];
const QUICK_LINES = ['Nice one! 👏', 'Liar! 😏', 'Trust me 😇', 'Your turn!', 'Hurry up ⏩', 'Oops 😅', 'Haha 😂', 'Good game 🤝'];

// screen slots: 0 bottom (whoever holds the phone), 1 left, 2 top, 3 right
const SLOTS = { 2: [0, 2], 3: [0, 1, 3], 4: [0, 1, 2, 3] };
import { woodTexture, softShadow } from './table.js';
import { fitText } from './fx.js';
import { sfx, haptic } from '../audio.js';
import { load } from '../storage.js';


const RED = '#c0182b', INK = '#15151d';
const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (n) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

const LINES = {
  caught: ['Busted! 😅', 'Oops…', 'Worth a try 🙃', 'Fine, fine…', 'Ugh! 😤'],
  gotcha: ['Gotcha! 😏', 'Nice try!', 'I knew it!', 'Liar! 🤨', 'Ha! 😄'],
  honest: ['Told you 😇', 'All true!', 'Read ’em and weep', 'Never doubt me', 'Honest as a clam 🐚'],
  wrong: ['Huh?! 😳', 'Oh no…', 'Hmm 😬', 'Ouch!'],
};

// ------------------------------------------------------------------ suit & card art
function suitPath(ctx, s, x, y, size) {
  const k = size / 2;
  ctx.beginPath();
  if (s === 2) { // diamond
    ctx.moveTo(x, y - k); ctx.lineTo(x + k * 0.72, y); ctx.lineTo(x, y + k); ctx.lineTo(x - k * 0.72, y); ctx.closePath();
  } else if (s === 1) { // heart
    ctx.moveTo(x, y + k * 0.9);
    ctx.bezierCurveTo(x - k * 1.15, y + k * 0.05, x - k * 1.05, y - k * 1.05, x, y - k * 0.42);
    ctx.bezierCurveTo(x + k * 1.05, y - k * 1.05, x + k * 1.15, y + k * 0.05, x, y + k * 0.9);
  } else if (s === 0) { // spade
    ctx.moveTo(x, y - k);
    ctx.bezierCurveTo(x + k * 1.25, y - k * 0.05, x + k * 0.95, y + k * 0.85, x + k * 0.08, y + k * 0.38);
    ctx.quadraticCurveTo(x + k * 0.2, y + k * 0.8, x + k * 0.45, y + k);
    ctx.lineTo(x - k * 0.45, y + k);
    ctx.quadraticCurveTo(x - k * 0.2, y + k * 0.8, x - k * 0.08, y + k * 0.38);
    ctx.bezierCurveTo(x - k * 0.95, y + k * 0.85, x - k * 1.25, y - k * 0.05, x, y - k);
  } else { // club
    const r = k * 0.42;
    ctx.arc(x, y - k * 0.48, r, 0, Math.PI * 2);
    ctx.moveTo(x - k * 0.48 + r, y + k * 0.08);
    ctx.arc(x - k * 0.48, y + k * 0.08, r, 0, Math.PI * 2);
    ctx.moveTo(x + k * 0.48 + r, y + k * 0.08);
    ctx.arc(x + k * 0.48, y + k * 0.08, r, 0, Math.PI * 2);
    ctx.moveTo(x - k * 0.1, y);
    ctx.quadraticCurveTo(x - k * 0.12, y + k * 0.75, x - k * 0.45, y + k);
    ctx.lineTo(x + k * 0.45, y + k);
    ctx.quadraticCurveTo(x + k * 0.12, y + k * 0.75, x + k * 0.1, y);
    ctx.closePath();
  }
}
function drawSuit(ctx, s, x, y, size, flip = false) {
  ctx.save();
  if (flip) { ctx.translate(x, y); ctx.rotate(Math.PI); ctx.translate(-x, -y); }
  ctx.fillStyle = s === 1 || s === 2 ? RED : INK;
  suitPath(ctx, s, x, y, size);
  ctx.fill();
  ctx.restore();
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const PIPS = {
  2: [[0.5, 0.2], [0.5, 0.8]],
  3: [[0.5, 0.2], [0.5, 0.5], [0.5, 0.8]],
  4: [[0.3, 0.2], [0.7, 0.2], [0.3, 0.8], [0.7, 0.8]],
  5: [[0.3, 0.2], [0.7, 0.2], [0.5, 0.5], [0.3, 0.8], [0.7, 0.8]],
  6: [[0.3, 0.2], [0.7, 0.2], [0.3, 0.5], [0.7, 0.5], [0.3, 0.8], [0.7, 0.8]],
  7: [[0.3, 0.2], [0.7, 0.2], [0.5, 0.35], [0.3, 0.5], [0.7, 0.5], [0.3, 0.8], [0.7, 0.8]],
  8: [[0.3, 0.2], [0.7, 0.2], [0.5, 0.35], [0.3, 0.5], [0.7, 0.5], [0.5, 0.65], [0.3, 0.8], [0.7, 0.8]],
  9: [[0.3, 0.2], [0.7, 0.2], [0.3, 0.4], [0.7, 0.4], [0.5, 0.5], [0.3, 0.6], [0.7, 0.6], [0.3, 0.8], [0.7, 0.8]],
  10: [[0.3, 0.2], [0.7, 0.2], [0.5, 0.3], [0.3, 0.4], [0.7, 0.4], [0.3, 0.6], [0.7, 0.6], [0.5, 0.7], [0.3, 0.8], [0.7, 0.8]],
};
const COURT = { 10: { hat: '#2b5fb8', robe: '#c0182b', glyph: '⚔' }, 11: { hat: '#c0182b', robe: '#2b8a4a', glyph: '❀' }, 12: { hat: '#e0a91b', robe: '#2b5fb8', glyph: '♛' } };

/** Paints one card face at w×h (device pixels) into its own canvas. */
function paintFace(c, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const r = rankOf(c), s = suitOf(c), col = isRed(c) ? RED : INK;
  const rad = w * 0.075;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#fffefa'); g.addColorStop(1, '#f1ece0');
  rr(ctx, 0.5, 0.5, w - 1, h - 1, rad);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = Math.max(1, w * 0.008); ctx.stroke();
  // corner indices
  const idx = (flip) => {
    ctx.save();
    if (flip) { ctx.translate(w, h); ctx.rotate(Math.PI); }
    ctx.fillStyle = col;
    ctx.font = `700 ${Math.round(w * (RANKS[r] === '10' ? 0.19 : 0.21))}px Georgia, 'Times New Roman', serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(RANKS[r], w * 0.13, h * 0.035);
    drawSuit(ctx, s, w * 0.13, h * 0.215, w * 0.12);
    ctx.restore();
  };
  idx(false); idx(true);
  // centre
  const ix = w * 0.24, iy = h * 0.12, iw = w * 0.52, ih = h * 0.76;
  if (r === 0) {
    drawSuit(ctx, s, w / 2, h / 2, w * (s === 0 ? 0.42 : 0.3));
    if (s === 0) { ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(w / 2, h / 2, w * 0.3, h * 0.25, 0, 0, Math.PI * 2); ctx.stroke(); }
  } else if (r <= 9) {
    for (const [px, py] of PIPS[r + 1]) drawSuit(ctx, s, ix + px * iw, iy + py * ih, w * 0.17, py > 0.55);
  } else {
    // court card: an original framed portrait, mirrored like a real deck
    const C = COURT[r];
    ctx.save();
    rr(ctx, ix - w * 0.04, iy, iw + w * 0.08, ih, w * 0.03);
    const pg = ctx.createLinearGradient(0, iy, 0, iy + ih);
    pg.addColorStop(0, '#fbf3dc'); pg.addColorStop(0.5, '#f3e2b4'); pg.addColorStop(1, '#fbf3dc');
    ctx.fillStyle = pg; ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, w * 0.012); ctx.stroke();
    ctx.clip();
    const half = (flip) => {
      ctx.save();
      if (flip) { ctx.translate(w, h); ctx.rotate(Math.PI); }
      const cx = w / 2, top = iy, mid = h / 2;
      // robe
      ctx.fillStyle = C.robe;
      ctx.beginPath(); ctx.moveTo(cx - iw * 0.48, mid); ctx.quadraticCurveTo(cx, top + ih * 0.22, cx + iw * 0.48, mid); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#e8b923'; ctx.lineWidth = w * 0.02;
      ctx.beginPath(); ctx.moveTo(cx - iw * 0.3, mid - ih * 0.04); ctx.quadraticCurveTo(cx, top + ih * 0.3, cx + iw * 0.3, mid - ih * 0.04); ctx.stroke();
      // face
      ctx.fillStyle = '#f6d7b0';
      ctx.beginPath(); ctx.ellipse(cx, top + ih * 0.2, iw * 0.15, ih * 0.085, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(80,40,20,0.6)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.arc(cx - iw * 0.055, top + ih * 0.19, w * 0.012, 0, 7); ctx.arc(cx + iw * 0.055, top + ih * 0.19, w * 0.012, 0, 7); ctx.fill();
      ctx.strokeStyle = '#8a3020'; ctx.beginPath(); ctx.arc(cx, top + ih * 0.225, iw * 0.05, 0.2, Math.PI - 0.2); ctx.stroke();
      // hat / crown
      ctx.fillStyle = C.hat;
      ctx.beginPath();
      if (r === 10) { ctx.moveTo(cx - iw * 0.2, top + ih * 0.13); ctx.quadraticCurveTo(cx, top - ih * 0.02, cx + iw * 0.24, top + ih * 0.12); ctx.closePath(); }
      else {
        const b = top + ih * 0.125, tp = top + ih * 0.03;
        ctx.moveTo(cx - iw * 0.17, b); ctx.lineTo(cx - iw * 0.17, tp + ih * 0.02); ctx.lineTo(cx - iw * 0.085, b - ih * 0.04); ctx.lineTo(cx, tp);
        ctx.lineTo(cx + iw * 0.085, b - ih * 0.04); ctx.lineTo(cx + iw * 0.17, tp + ih * 0.02); ctx.lineTo(cx + iw * 0.17, b); ctx.closePath();
      }
      ctx.fill(); ctx.strokeStyle = '#6b4a10'; ctx.lineWidth = 1; ctx.stroke();
      // emblem
      ctx.fillStyle = '#e8b923';
      ctx.font = `${Math.round(w * 0.11)}px Georgia, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(C.glyph, cx + iw * 0.3, top + ih * 0.36);
      drawSuit(ctx, s, cx - iw * 0.32, top + ih * 0.1, w * 0.1);
      ctx.restore();
    };
    half(false); half(true);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ix - w * 0.04, h / 2); ctx.lineTo(ix + iw + w * 0.04, h / 2); ctx.stroke();
    ctx.restore();
  }
  return cv;
}

function paintBack(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const rad = w * 0.075;
  rr(ctx, 0.5, 0.5, w - 1, h - 1, rad);
  ctx.fillStyle = '#fbf8f0'; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1; ctx.stroke();
  const m = w * 0.06;
  ctx.save();
  rr(ctx, m, m, w - 2 * m, h - 2 * m, rad * 0.6);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#163d77'); g.addColorStop(1, '#0c2550');
  ctx.fillStyle = g; ctx.fill();
  ctx.clip();
  // fine lattice like an engraved back
  ctx.strokeStyle = 'rgba(255,214,120,0.32)';
  ctx.lineWidth = Math.max(0.6, w * 0.008);
  const step = w * 0.09;
  for (let x = -h; x < w + h; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + h, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,214,120,0.7)'; ctx.lineWidth = Math.max(1, w * 0.014);
  rr(ctx, m * 1.8, m * 1.8, w - 3.6 * m, h - 3.6 * m, rad * 0.4); ctx.stroke();
  // medallion
  ctx.fillStyle = '#0c2550';
  ctx.beginPath(); ctx.ellipse(w / 2, h / 2, w * 0.24, w * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,120,0.85)'; ctx.stroke();
  ctx.font = `${Math.round(w * 0.26)}px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('🐚', w / 2, h / 2 + w * 0.01);
  ctx.restore();
  return cv;
}

function feltTexture(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#106b3c';
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  let s = 12345;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 22;
    img.data[i] += n * 0.6; img.data[i + 1] += n; img.data[i + 2] += n * 0.7;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// ------------------------------------------------------------------ view
export default class BluffView {
  constructor({ canvas, controls, sim, hooks, reducedMotion }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.controls = controls;
    this.sim = sim;
    this.hooks = hooks;
    this.reduced = reducedMotion;
    this.speed = reducedMotion ? 0.55 : 1;
    this.selected = new Set();
    this.claim = null;
    this.busy = false;
    this.queue = [];
    this.flying = [];
    this.bubbles = [];
    this.stamps = [];
    this.reveal = null;
    this.thinking = null;
    this.crown = null;
    this.faces = new Map();
    this.destroyed = false;
    this.lastPlay = null;
    this.n = sim.table.n || 4;
    this.d = { counts: Array(this.n).fill(0), hand: [], pile: [], rank: null, claims: 0, quads: [], table: 1, turn: 0, places: {}, passed: new Set() };
    // whose hand is at the bottom. Pass & play: whoever's turn it is, behind a "pass the phone" cover
    const humans = sim.players.map((x, i) => (x.human ? i : -1)).filter((i) => i >= 0);
    this.multi = humans.length > 1;
    const t0 = sim.table.turn;
    this.me = sim.players[t0]?.human ? t0 : humans.find((i) => i >= t0) ?? humans[0];
    this.cover = this.multi;
    this.hidden = false; // pass & play: the last person's cards are turned down once they've acted
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.sizeObs = new ResizeObserver(() => { if (!this.destroyed) this.resize(); }); this.sizeObs.observe(this.canvas); }
    this.bind();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    // BLUFF lives on the table, under the pile – away from your cards and the Play / Pass buttons
    this.callEl = document.createElement('div');
    this.callEl.className = 'bluff-callchip';
    this.callEl.hidden = true;
    canvas.parentElement?.appendChild(this.callEl);
    this.callKey = '';
    this.callArmed = 0;
    if (sim.online) this.mountTalk();
    // online, rejoining a game in progress: catch up on what happened quickly
    if (sim.online && (sim.table.events?.length || 0) > 12) { this.speed = 0.03; this.catchingUp = true; }
    this.enqueue(this.sim.table.events.slice());
  }

  /** Online: something changed without new events (a seat handed to a bot, whose turn…). */
  refresh() {
    if (this.destroyed || this.busy) return;
    if (this.sim.online) this.thinking = !this.sim.over && this.sim.table.turn !== this.me ? this.sim.table.turn : null;
    this.renderControls();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.sizeObs?.disconnect();
    this.unbind?.();
    clearTimeout(this.timer);
    clearTimeout(this.stepTimer);
    clearTimeout(this.freshTimer);
    this.callEl?.remove();
    this.talkEl?.remove();
    this.sim.stop?.(); // online: stop polling
  }

  pl(p) { return this.sim.players[p]; }
  slot(p) { return SLOTS[this.n][(p - this.me + this.n) % this.n]; }
  seat(p) { return this.seats[this.slot(p)]; }
  isMe(p) { return p === this.me; }
  /** It's the bottom player's turn, their cards are showing and the table is still. */
  canAct() { return !this.busy && !this.cover && this.sim.myTurn() && this.sim.table.turn === this.me; }
  name(p) { return this.isMe(p) && !this.multi ? 'You' : this.pl(p).name; }

  // ---------------------------------------------------------------- layout
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = pixelRatio(3);
    this.dpr = dpr;
    this.W = rect.width; this.H = rect.height;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const W = this.W, H = this.H;
    this.TH = H;
    this.handY = H - Math.min(W / 6.6, H / 5.6) * 1.4 * 0.55 - 6; // your hand, in screen space
    this.cw = clamp(Math.min(W / 6.6, H / 5.6), 40, 104);
    this.ch = this.cw * 1.4;
    this.sw = this.cw * 0.5; this.sh = this.ch * 0.5; // small (opponent) cards
    this.R = clamp(Math.min(W, H) * 0.06, 20, 32);
    // vertical layout: the pile (with its rank tag above and the BLUFF chip below) sits in the
    // middle of the space between the top player's cards and your hand, so a tall phone
    // doesn't leave a band of empty felt above your cards
    this.handY = H - this.ch * 0.55 - 6;
    const TH = this.TH;
    const handY = TH - this.ch * 0.55 - 6;
    const topBottom = this.R + 12 + this.R * 2.1 + this.sh * 0.75;
    const handTop = handY - this.ch * 0.5 - this.ch * 0.2 - 22 - this.ch * 0.23; // label + room for a second row
    const above = this.ch * 0.95 + 17, below = this.ch * 0.74 + 52;
    // a leaning table keeps its near half big: sit the pile a little closer to you in 3D
    const mid = topBottom + (handTop - topBottom - above - below) * 0.5 + above;
    this.pileC = { x: W / 2, y: clamp(mid, TH * 0.38, Math.max(TH * 0.38, TH * 0.56)) };
    const side = Math.max(this.R + 10, W * 0.11);
    const sideY = this.pileC.y - this.ch * 0.45;
    this.seats = [
      { x: W / 2, y: handY, a: -Math.PI / 2 },
      { x: side, y: sideY, a: 0 },
      { x: W / 2, y: this.R + 12, a: Math.PI / 2 },
      { x: W - side, y: sideY, a: Math.PI },
    ];
    this.faces.clear();
    this.backImg = paintBack(Math.round(this.cw * dpr), Math.round(this.ch * dpr));
    this.feltImg = feltTexture(256, 256);
    this.feltPat = null;
    this.woodImg = woodTexture('walnut', 512, 512);
    // the pile keeps its look, re-laid on the new table
    if (this.d?.pile) this.d.pile = this.d.pile.map((k, i) => ({ ...k, ...this.pileSpot(k.c, i) }));
    if (this.callEl && !this.callEl.hidden) this.renderCallChip();
  }

  /** Table space → screen space: where a point on the (possibly tilted) table appears, and how big. */
  project(x, y) {
    return { x, y, k: 1 };
  }
  /** A seat as seen on screen (your own seat is your hand, which is never tilted). */
  screenSeat(p) {
    if (this.isMe(p)) return { x: this.W / 2, y: this.handY, k: 1 };
    return { ...this.seat(p), k: 1 };
  }

  face(c) {
    if (!this.faces.has(c)) this.faces.set(c, paintFace(c, Math.round(this.cw * this.dpr), Math.round(this.ch * this.dpr)));
    return this.faces.get(c);
  }

  /** Where a seat's cards come from / go to. */
  fanPos(p) {
    const s = this.seat(p);
    if (this.isMe(p)) return { x: s.x, y: s.y };
    return { x: s.x + Math.cos(s.a) * this.R * 2.1, y: s.y + Math.sin(s.a) * this.R * 2.1 };
  }

  /**
   * Your hand as it sits on screen. A small hand is one gentle fan. When one fan
   * would squeeze the corner labels out of sight (after picking up a big pile),
   * the hand splits into two rows – three for a huge hand, with slightly smaller
   * cards – always between two ranks, low ranks behind, high ranks in front, with
   * a little gap between ranks so each set reads at a glance.
   * Returns cards in draw order (back row first) plus `.top` (highest card edge).
   */
  handLayout() {
    const hand = this.d.hand, n = hand.length, W = this.W;
    const out = [];
    out.top = this.handY - this.ch / 2;
    if (!n) return out;
    const pad = 10;
    const readable = this.cw * 0.34; // enough to show the rank + suit in the corner
    const span = (sc) => Math.min(W - this.cw * sc - 2 * pad, this.cw * 9); // a hand never reaches past the felt
    const stepFor = (count, sc) => (count > 1 ? span(sc) / (count - 1) : Infinity);
    let rows = 1, sc = 1;
    if (stepFor(n, 1) < readable) {
      rows = 2;
      if (stepFor(Math.ceil(n / 2), 1) < readable) { rows = 3; sc = 0.86; }
    }
    // split into rows between ranks, as close to even as possible
    const lines = [];
    if (rows === 1) lines.push(hand);
    else {
      const cuts = [];
      for (let i = 1; i < n; i++) if (rankOf(hand[i]) !== rankOf(hand[i - 1])) cuts.push(i);
      let from = 0;
      for (let r = 1; r < rows; r++) {
        const ideal = Math.round((n * r) / rows);
        let best = null;
        for (const c of cuts) if (c > from && (best === null || Math.abs(c - ideal) < Math.abs(best - ideal))) best = c;
        if (best === null) best = Math.min(n - 1, Math.max(from + 1, ideal));
        lines.push(hand.slice(from, best));
        from = best;
      }
      lines.push(hand.slice(from));
    }
    const cw = this.cw * sc, ch = this.ch * sc;
    const rowGap = ch * 0.46; // how much of the back row peeks out
    const base = this.handY + (rows > 1 ? ch * 0.04 : 0);
    lines.forEach((line, r) => {
      const m = line.length;
      const avail = span(sc);
      const breaks = line.reduce((a, c, i) => a + (i && rankOf(c) !== rankOf(line[i - 1]) ? 1 : 0), 0);
      let gap = cw * 0.16;
      let step = m > 1 ? Math.min(cw * 0.58, (avail - gap * breaks) / (m - 1)) : 0;
      if (m > 1 && step < cw * 0.4) { gap = 0; step = Math.min(cw * 0.58, avail / (m - 1)); }
      const total = step * Math.max(0, m - 1) + gap * breaks;
      let x = W / 2 - total / 2;
      const y0 = base - (lines.length - 1 - r) * rowGap;
      line.forEach((c, i) => {
        if (i && rankOf(c) !== rankOf(line[i - 1])) x += gap;
        const t = total ? (x - W / 2) / Math.max(total, W * 0.5) : 0;
        const sel = this.selected.has(c);
        out.push({ c, s: sc, screen: true, x, y: y0 + t * t * ch * (rows > 1 ? 0.2 : 0.7) - (sel ? ch * (rows > 1 ? 0.24 : 0.2) : 0), rot: t * (rows > 1 ? 0.18 : 0.44) });
        x += step;
      });
    });
    out.top = base - (lines.length - 1) * rowGap - ch / 2;
    return out;
  }

  pileSpot(c, i) {
    const a = hash(c * 31 + i * 7) - 0.5, b = hash(c * 17 + i * 13 + 5) - 0.5, r = hash(c * 5 + i * 3 + 9) - 0.5;
    return { x: this.pileC.x + a * this.cw * 0.55, y: this.pileC.y + b * this.cw * 0.4, rot: r * 0.9 };
  }

  // ---------------------------------------------------------------- input
  bind() {
    const cv = this.canvas;
    const down = (e) => {
      if (this.cover && !this.busy && this.sim.myTurn()) { this.uncover(); return; }
      if (!this.canAct()) {
        // waiting on the bots: a tap on the table hurries them along (calls stay possible)
        if (!this.cover && !this.sim.over && !this.sim.online && !this.sim.myTurn() && !this.hurry) { this.hurry = true; this.speed = this.reduced ? 0.4 : 0.5; this.say(this.me, '⏩ Hurry up!', { ms: 800 }); }
        return;
      }
      const rect = cv.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const cards = this.handLayout();
      // of the overlapping cards under the finger, the one whose middle is nearest (people tap the middle)
      let best = null, bestD = Infinity;
      for (let i = cards.length - 1; i >= 0; i--) {
        const k = cards[i];
        const dx = x - k.x, dy = y - k.y;
        const lx = dx * Math.cos(-k.rot) - dy * Math.sin(-k.rot), ly = dx * Math.sin(-k.rot) + dy * Math.cos(-k.rot);
        if (Math.abs(lx) <= (this.cw * k.s) / 2 && Math.abs(ly) <= (this.ch * k.s) / 2 && Math.abs(lx) < bestD) { bestD = Math.abs(lx); best = k; }
      }
      if (best) this.toggle(best.c);
    };
    const key = (e) => {
      if (document.querySelector('.modal.open')) return;
      if (e.key === 'Enter') this.controls.querySelector('[data-play]:not([disabled])')?.click();
      else if (e.key === 'b' || e.key === 'B') this.callEl.querySelector('[data-call]')?.click();
      else if (e.key === 'p' || e.key === 'P') this.controls.querySelector('[data-pass]')?.click();
    };
    cv.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    this.unbind = () => { cv.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key); };
  }

  toggle(c) {
    if (this.selected.has(c)) this.selected.delete(c);
    else if (this.selected.size >= 4) { sfx.bad(); this.flash('You can play at most 4 cards'); return; }
    else this.selected.add(c);
    sfx.tap();
    haptic(8);
    if (this.sim.table.leading && !this.claimTouched) this.claim = this.bestClaim();
    this.renderControls();
  }

  bestClaim() {
    const sel = [...this.selected];
    if (!sel.length) return null;
    const n = Array(13).fill(0);
    for (const c of sel) n[rankOf(c)]++;
    return n.indexOf(Math.max(...n));
  }

  flash(text) {
    const el = this.controls.querySelector('[data-hint]');
    if (el) { el.textContent = text; el.classList.add('warn'); }
  }

  renderControls() {
    const s = this.sim, t = s.table;
    if (this.destroyed) return;
    this.renderCallChip();
    if (this.cover && !this.busy && s.myTurn()) {
      const who = this.pl(t.turn);
      this.controls.innerHTML = `<div class="bluff-ctl"><span class="bluff-status">🙈 Everyone else, look away!</span><button class="btn sm green" data-reveal>👀 I'm ${who.icon} ${esc(who.name)} – show my cards</button></div>`;
      this.controls.querySelector('[data-reveal]').onclick = () => this.uncover();
      return;
    }
    if (!this.canAct()) {
      const who = this.thinking !== null ? this.pl(this.thinking) : null;
      let status = who ? `${who.icon} ${esc(who.name)} is thinking…` : s.over ? '' : '🃏 Watch the table…';
      if (!who && !s.over && !this.busy && this.d.places[this.me] && !this.multi) status = `${MEDAL[this.d.places[this.me]]} You're out – ${PLACE[this.d.places[this.me]]} place!`;
      const passedNote = !this.multi && t.passed.has(this.me) && !t.leading ? '<span class="small bluff-hint">You passed – you sit out this round, but you can still call BLUFF</span>' : '';
      this.controls.innerHTML = `<div class="bluff-ctl"><span class="bluff-status">${status}</span>${passedNote}</div>`;
      return;
    }
    const sel = [...this.selected];
    const n = sel.length;
    let html = '<div class="bluff-ctl">';
    if (t.leading) {
      const claim = this.claim;
      html += `<div class="bluff-ranks" role="group" aria-label="Rank to claim">${RANKS.map((r, i) => `<button class="rk ${i === claim ? 'on' : ''}" data-rank="${i}" aria-pressed="${i === claim}">${r}</button>`).join('')}</div>`;
      const lie = claim !== null && sel.some((c) => rankOf(c) !== claim);
      html += `<button class="btn sm green" data-play ${n && claim !== null ? '' : 'disabled'}>${n && claim !== null ? `🃏 Play ${claimText(n, claim)}${lie ? ' 🤫' : ''}` : n ? 'Pick a rank to claim' : 'Tap 1–4 cards, then a rank'}</button>`;
    } else {
      const lie = sel.some((c) => rankOf(c) !== t.rank);
      html += `<button class="btn sm green" data-play ${n ? '' : 'disabled'}>${n ? `🃏 Play ${claimText(n, t.rank)}${lie ? ' 🤫' : ''}` : `Tap cards to play as ${RANK_PLURAL[t.rank]}`}</button>`;
      html += '<button class="btn sm ghost" data-pass>✋ Pass</button>';
    }
    const have = t.rank !== null ? t.hands[this.me].filter((c) => rankOf(c) === t.rank).length : 0;
    if (!t.leading) html += `<span class="small bluff-hint" data-hint>${have ? `You hold ${have} real ${have === 1 ? 'one' : 'ones'}` : `No ${RANK_PLURAL[t.rank]} in your hand…`}</span>`;
    html += '</div>';
    this.controls.innerHTML = html;
    for (const b of this.controls.querySelectorAll('[data-rank]')) b.onclick = () => { this.claim = Number(b.dataset.rank); this.claimTouched = true; sfx.tap(); this.renderControls(); };
    this.controls.querySelector('[data-play]')?.addEventListener('click', () => this.doPlay());
    this.controls.querySelector('[data-pass]')?.addEventListener('click', () => this.doAct(() => this.sim.pass()));
  }

  /**
   * The BLUFF chip under the pile: shown whenever the latest play can be called.
   * Calm by default; it glows once when new cards land, and ignores taps for a
   * moment after it appears so a tap meant for something else can't trigger it.
   */
  renderCallChip() {
    const el = this.callEl;
    if (!el) return;
    const s = this.sim, t = s.table, L = t.last;
    const callers = this.busy || !L ? [] : s.callers();
    // pass & play: no doubting while the hand is covered for the next person
    if (!callers.length || (this.cover && this.multi)) { el.hidden = true; el.innerHTML = ''; this.callKey = ''; return; }
    const key = `${L.p}:${L.cards.join(',')}:${callers.join(',')}`;
    if (key !== this.callKey || el.hidden) {
      const fresh = !this.callKey.startsWith(`${L.p}:${L.cards.join(',')}:`);
      this.callKey = key;
      this.callArmed = performance.now() + 550;
      const claim = `${this.pl(L.p).icon} ${claimText(L.n, t.rank).toLowerCase()}`;
      el.innerHTML = !this.multi
        ? `<button class="bc-btn" data-call="${callers[0]}" aria-label="Call bluff on ${esc(this.name(L.p))}: ${claimText(L.n, t.rank)}"><span class="bc-main">🚨 Call bluff</span><span class="bc-sub">${claim}?</span></button>`
        : `<span class="bc-q">Doubt ${claim}?</span>${callers.map((p) => `<button class="bc-btn bc-who" data-call="${p}">🚨 ${this.pl(p).icon} ${esc(this.pl(p).name)}</button>`).join('')}`;
      for (const b of el.querySelectorAll('[data-call]')) b.onclick = () => this.doCall(Number(b.dataset.call));
      el.hidden = false;
      if (fresh && !this.reduced) {
        el.classList.remove('fresh');
        void el.offsetWidth;
        el.classList.add('fresh');
        clearTimeout(this.freshTimer);
        this.freshTimer = setTimeout(() => el.classList.remove('fresh'), 1300);
      }
    }
    el.style.left = `${this.W / 2}px`;
    // under the pile (where it shows on screen), but always clear of the "You · N cards" tag above your hand
    const h = el.offsetHeight || 46;
    const pc = this.project(this.pileC.x, this.pileC.y), below = this.project(this.pileC.x, this.pileC.y + this.ch * 0.74).y;
    el.style.top = `${Math.max(pc.y + this.ch * 0.3 * pc.k, Math.min(below, this.labelY() - 14 - h))}px`;
  }

  /** Someone shouts BLUFF – allowed whenever the latest play can still be called. */
  doCall(seat) {
    if (this.busy || this.destroyed) return;
    if (performance.now() < this.callArmed) return; // just appeared: don't let a stray tap call it
    const r = this.sim.call(seat);
    if (!r.ok) { sfx.bad(); return; }
    clearTimeout(this.stepTimer);
    this.thinking = null;
    if (this.multi) this.hidden = true;
    this.enqueue(r.events);
  }

  doPlay() {
    const cards = this.handLayout().filter((k) => this.selected.has(k.c)).map((k) => k.c);
    if (!cards.length) return;
    this.doAct(() => this.sim.play(cards, this.sim.table.leading ? this.claim : null));
  }

  doAct(fn) {
    if (!this.canAct()) return;
    const r = fn();
    if (!r.ok) { sfx.bad(); return; }
    this.claimTouched = false;
    this.claim = null;
    if (this.multi) this.hidden = true;
    this.enqueue(r.events);
  }

  /**
   * The bots move one step at a time, with a human-sized pause before each,
   * so there's always a moment to shout BLUFF before the next cards go down.
   */
  scheduleStep() {
    clearTimeout(this.stepTimer);
    const s = this.sim;
    if (!s.needsStep()) return;
    const react = s.pending;
    const who = react ? null : s.table.turn;
    // a bit longer when a person could call the play that's on the table
    const canDoubt = s.callers().length > 0;
    // when a person could doubt the play, the bots wait until the Call button has been live for a fair moment
    const ms = react ? (canDoubt ? Math.max(320, this.callArmed - performance.now() + 900) : 320) : (canDoubt ? 1100 : 650) + hash(s.steps * 7 + 3) * (canDoubt ? 700 : 450);
    this.thinking = who;
    this.renderControls();
    const go = () => {
      if (this.destroyed || this.busy || !this.sim.needsStep()) return;
      if (document.querySelector('.modal.open')) { this.stepTimer = setTimeout(go, 400); return; } // paused
      const r = this.sim.step();
      this.thinking = null;
      if (r.ok) this.enqueue(r.events);
    };
    this.stepTimer = setTimeout(go, ms * this.speed);
  }

  // ---------------------------------------------------------------- event playback
  enqueue(events) {
    this.queue.push(...events);
    if (!this.busy) this.drain();
  }

  wait(ms) { return new Promise((res) => { this.timer = setTimeout(res, ms * this.speed); }); }

  async drain() {
    this.busy = true;
    this.renderControls();
    this.renderCallChip();
    while (this.queue.length && !this.destroyed) {
      const e = this.queue.shift();
      try { await this.show(e); } catch { /* keep the table going */ }
    }
    if (this.destroyed) return;
    this.busy = false;
    this.thinking = null;
    this.syncHand();
    this.hooks.onChange?.(this.sim);
    if (this.sim.over) { this.hooks.onOver?.(this.sim); return; }
    this.d.turn = this.sim.table.turn;
    if (this.catchingUp) { this.catchingUp = false; this.speed = this.reduced ? 0.55 : 1; }
    if (this.hurry && this.sim.myTurn()) { this.hurry = false; this.speed = this.reduced ? 0.55 : 1; }
    if (this.sim.needsStep()) { this.scheduleStep(); return; }
    // online: everyone else plays on their own phone – show whose move we're waiting for
    if (this.sim.online) this.thinking = !this.sim.over && this.sim.table.turn !== this.me ? this.sim.table.turn : null;
    // pass & play: a person's turn – turn the table to them and hide the cards until they're ready
    if (this.sim.myTurn() && (this.sim.table.turn !== this.me || (this.multi && this.hidden))) {
      this.me = this.sim.table.turn;
      this.cover = true;
      this.selected.clear();
      this.bubbles = [];
      this.syncHand();
    }
    this.renderControls();
    if (this.sim.myTurn()) { sfx.tap(); haptic(12); }
  }

  uncover() {
    if (!this.cover) return;
    this.cover = false;
    this.hidden = false;
    sfx.flip();
    haptic(15);
    this.renderControls();
  }

  syncHand() {
    const h = this.sim.table.hands[this.me].slice().sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
    this.d.hand = h;
    for (const c of [...this.selected]) if (!h.includes(c)) this.selected.delete(c);
    this.d.counts = this.sim.table.hands.map((x) => x.length);
  }

  say(p, text, { color = '#fff', ink = '#1a1a1a', ms = 1600, big = false } = {}) {
    this.bubbles = this.bubbles.filter((b) => b.p !== p);
    this.bubbles.push({ p, text, color, ink, big, t0: performance.now(), ms: ms * this.speed });
  }

  // ---------------------------------------------------------------- online table talk
  /** 😊 and 💬 in the table's top corner: a row of reactions, and short messages (quick lines or typed). */
  mountTalk() {
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'bluff-talk';
    el.innerHTML = `<div class="bt-btns"><button class="bt-btn" data-open="react" aria-label="Send a reaction" aria-expanded="false">😊</button><button class="bt-btn" data-open="chat" aria-label="Send a message" aria-expanded="false">💬</button></div>
      <div class="bt-pop bt-react" hidden>${REACTIONS.map((e) => `<button class="bt-e" data-e="${e}" aria-label="React ${e}">${e}</button>`).join('')}</div>
      <div class="bt-pop bt-chat" hidden>
        <div class="bt-quick">${QUICK_LINES.map((l) => `<button class="bt-q" data-line="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        <form class="bt-form"><input class="bt-in" maxlength="40" placeholder="Say something…" aria-label="Message" autocomplete="off" enterkeyhint="send"><button class="btn sm green bt-send" type="submit">Send</button></form>
      </div>`;
    wrap.appendChild(el);
    this.talkEl = el;
    const pops = { react: el.querySelector('.bt-react'), chat: el.querySelector('.bt-chat') };
    const close = () => { for (const [k, p] of Object.entries(pops)) { p.hidden = true; el.querySelector(`[data-open="${k}"]`).setAttribute('aria-expanded', 'false'); } };
    for (const b of el.querySelectorAll('[data-open]')) {
      b.onclick = (e) => {
        e.stopPropagation();
        const k = b.dataset.open, open = pops[k].hidden;
        close();
        if (!open) return;
        pops[k].hidden = false;
        b.setAttribute('aria-expanded', 'true');
        sfx.tap();
      };
    }
    const send = (what, shown, big) => {
      close();
      this.talk(this.me, shown, { big });
      this.sim.say(what).catch((err) => this.flashTalk(err.message || 'That message did not go through'));
    };
    for (const b of el.querySelectorAll('[data-e]')) b.onclick = () => send({ emoji: b.dataset.e }, b.dataset.e, true);
    for (const b of el.querySelectorAll('[data-line]')) b.onclick = () => send({ text: b.dataset.line }, b.dataset.line, false);
    const input = el.querySelector('.bt-in');
    el.querySelector('.bt-form').onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.replace(/\s+/g, ' ').trim();
      if (!text) return;
      input.value = '';
      send({ text }, text, false);
    };
    // keys typed into the message box are not game shortcuts (Enter = Play, P = Pass…)
    input.addEventListener('keydown', (e) => e.stopPropagation());
    // a tap anywhere else closes the open row
    const away = (e) => { if (!el.contains(e.target)) close(); };
    document.addEventListener('pointerdown', away);
    const unbind = this.unbind;
    this.unbind = () => { unbind?.(); document.removeEventListener('pointerdown', away); };
  }

  /** Reactions / messages from the other players (online). */
  hear(items) {
    if (this.destroyed) return;
    for (const c of items) {
      if (!(c.seat >= 0 && c.seat < this.n)) continue;
      if (c.e) this.talk(c.seat, c.e, { big: true });
      else if (c.text) this.talk(c.seat, c.text);
    }
    sfx.tap();
  }

  /** A table-talk bubble: lasts a fixed time (not sped up while the table catches up). */
  talk(p, text, { big = false } = {}) {
    this.bubbles = this.bubbles.filter((b) => b.p !== p);
    this.bubbles.push({ p, text, color: big ? 'rgba(255,255,255,0.96)' : '#dff3ff', ink: '#10283a', big, t0: performance.now(), ms: big ? 2200 : 3800 });
  }

  flashTalk(msg) {
    const el = this.talkEl;
    if (!el) return;
    let n = el.querySelector('.bt-err');
    if (!n) { n = document.createElement('div'); n.className = 'bt-err'; el.appendChild(n); }
    n.textContent = msg;
    clearTimeout(this.talkErrTimer);
    this.talkErrTimer = setTimeout(() => n.remove(), 2600);
  }

  fly(cards, from, to, { dur = 380, faceUp = false, stagger = 0, small = false } = {}) {
    const now = performance.now();
    // table points are projected onto the screen (3D); hand points are already on screen
    const sp = (pt) => (pt.screen ? { ...pt, k: 1 } : { ...this.project(pt.x, pt.y), rot: pt.rot });
    const items = cards.map((c, i) => {
      const a = typeof from === 'function' ? from(c, i) : from, b = typeof to === 'function' ? to(c, i) : to;
      return { c, from: sp(a), to: sp(b), raw: { from: a, to: b }, t0: now + i * stagger * this.speed, dur: dur * this.speed, faceUp, small };
    });
    this.flying.push(...items);
    return this.wait(dur + stagger * cards.length + 20).then(() => { this.flying = this.flying.filter((f) => !items.includes(f)); });
  }

  async show(e) {
    const d = this.d;
    const name = (p) => this.name(p);
    const me = this.me;
    switch (e.t) {
      case 'deal': {
        d.table = e.table || this.sim.match;
        d.pile = []; d.rank = null; d.claims = 0; d.quads = [];
        d.counts = Array(this.n).fill(0); d.hand = [];
        this.lastPlay = null; this.crown = null; this.reveal = null; d.places = {}; d.passed = new Set();
        this.selected.clear();
        this.stamps.push({ text: `Table ${d.table}`, sub: e.skill ? `Bots ${Math.round(e.skill * 100)}% sharp` : '', t0: performance.now(), ms: 1400 * this.speed, color: '#ffd66e' });
        sfx.shuffle();
        await this.wait(500);
        const counts = e.counts;
        const total = Math.max(...counts);
        // deal round-robin from the centre
        const order = [];
        for (let i = 0; i < total; i++) for (let p = 0; p < this.n; p++) if (i < counts[p]) order.push(p);
        const stag = this.reduced ? 8 : 22;
        const all = order.map((p, i) => ({ p, i }));
        let k = 0;
        await this.fly(all.map((x) => x.i), this.pileC, (i) => { const p = all[i].p; return p === me ? { x: this.W / 2 + (k++ % 13 - 6) * this.cw * 0.3, y: this.handY, screen: true } : this.fanPos(p); }, { dur: 260, stagger: stag, small: true });
        d.counts = counts.slice();
        d.hand = e.hands[me].slice().sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
        d.turn = e.first;
        await this.wait(250);
        if (e.first !== me) this.say(e.first, this.pl(e.first).human ? 'I go first!' : 'I’ll start 😎', { ms: 1100 });
        break;
      }
      case 'quads': {
        d.quads.push(e.rank);
        d.counts[e.p] = Math.max(0, d.counts[e.p] - 4);
        if (e.p === me) d.hand = d.hand.filter((c) => !e.cards.includes(c));
        sfx.coin();
        this.say(e.p, `Four ${RANK_PLURAL[e.rank]}! Out they go`, { color: '#ffe9a8', ms: 1500 });
        this.reveal = { cards: e.cards, t0: performance.now(), label: `${e.p === me && !this.multi ? 'Your' : this.pl(e.p).name + '’s'} four ${RANK_PLURAL[e.rank]} are discarded`, tone: 'gold' };
        await this.wait(1500);
        this.reveal = null;
        break;
      }
      case 'lead':
        break;
      case 'play': {
        const base = d.pile.length;
        let from = this.fanPos(e.p);
        if (e.p === me) {
          const pos = new Map(this.handLayout().map((k) => [k.c, k]));
          from = (c) => pos.get(c) || { x: this.W / 2, y: this.handY, screen: true };
          d.hand = d.hand.filter((c) => !e.cards.includes(c));
          this.selected.clear();
        }
        if (d.rank === null) { d.rank = e.rank; d.claims = 0; }
        d.counts[e.p] = e.left;
        this.say(e.p, claimText(e.n, e.rank), { ms: 2200 });
        sfx.card((e.p === 1 ? -0.6 : e.p === 3 ? 0.6 : 0));
        const fromFn = typeof from === 'function' ? from : () => from;
        await this.fly(e.cards, fromFn, (c, i) => this.pileSpot(c, base + i), { dur: 360, stagger: 70 });
        d.pile.push(...e.cards.map((c, i) => ({ c, ...this.pileSpot(c, base + i), p: e.p })));
        d.claims += e.n;
        this.lastPlay = { p: e.p, n: e.n, rank: e.rank };
        if (e.left === 0) this.say(e.p, this.pl(e.p).human ? 'Last cards!' : 'Last cards! 🫣', { color: '#ffe082', ms: 2200 });
        break;
      }
      case 'pass':
        d.passed.add(e.p);
        this.say(e.p, 'Pass', { color: '#e3e7ea', ms: 1200 });
        await this.wait(260);
        break;
      case 'burn': {
        this.say(e.leader, 'Everyone passed – my lead', { ms: 1400 });
        const cards = d.pile.slice();
        d.pile = [];
        sfx.swap();
        await this.fly(cards.map((x) => x.c), (c, i) => cards[i], { x: this.W + this.cw, y: this.pileC.y - this.ch, rot: 1 }, { dur: 480, stagger: 8 });
        d.rank = null; d.claims = 0; this.lastPlay = null; d.passed.clear();
        break;
      }
      case 'call': {
        sfx.bluff(); haptic(40);
        this.say(e.p, 'BLUFF!', { color: '#ff5252', ink: '#fff', big: true, ms: 1800 });
        this.shake = performance.now();
        await this.wait(650);
        // flip the doubted cards
        this.reveal = { cards: e.cards, rank: e.rank, t0: performance.now(), label: `${name(e.target)} claimed ${claimText(e.n, e.rank).toLowerCase()}`, lie: e.lie };
        for (let i = 0; i < e.cards.length; i++) setTimeout(() => sfx.flip(), (120 + i * 140) * this.speed);
        await this.wait(650 + e.cards.length * 140);
        this.stamps.push({ text: e.lie ? 'LIAR!' : 'TRUTH!', t0: performance.now(), ms: 1300 * this.speed, color: e.lie ? '#ff5252' : '#69f0ae', rot: -0.18 });
        e.lie ? (e.target === me ? sfx.lose() : sfx.coin()) : (e.p === me ? sfx.bad() : sfx.coin());
        const loserLine = e.lie ? LINES.caught : LINES.wrong;
        const winnerLine = e.lie ? LINES.gotcha : LINES.honest;
        const winP = e.lie ? e.p : e.target;
        const pick = (arr) => arr[Math.floor(hash(e.taken.length * 7 + e.p * 3 + e.target) * arr.length)];
        if (winP !== me || this.multi) this.say(winP, pick(winnerLine), { ms: 1700 });
        if (e.loser !== me) this.say(e.loser, pick(loserLine), { ms: 1700 });
        await this.wait(1250);
        this.reveal = null;
        // the whole pile slides to whoever was wrong
        const cards = d.pile.slice();
        d.pile = [];
        sfx.swap();
        const to = e.loser === me ? { x: this.W / 2, y: this.handY, screen: true } : this.fanPos(e.loser);
        await this.fly(cards.map((x) => x.c), (c, i) => cards[i], to, { dur: 450, stagger: 12 });
        d.counts[e.loser] += e.taken.length;
        if (e.loser === me) d.hand = [...d.hand, ...e.taken].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
        d.rank = null; d.claims = 0; this.lastPlay = null; d.passed.clear();
        if (e.loser === me) this.say(me, `+${e.taken.length} cards 😩`, { color: '#ffcdd2', ms: 1400 });
        await this.wait(250);
        break;
      }
      case 'out': {
        d.places[e.p] = e.place;
        d.counts[e.p] = 0;
        if (e.place === 1) this.crown = { p: e.p, t0: performance.now() };
        if (e.last) this.say(e.p, 'Stuck with the cards 😩', { color: '#ffcdd2', ms: 2000 });
        else this.say(e.p, `${this.pl(e.p).human ? 'I’m out!' : 'Out!'} ${MEDAL[e.place]} ${PLACE[e.place]}`, { color: '#ffe082', ms: 2200 });
        if (this.pl(e.p).human && !e.last) sfx.win(); else sfx.coin();
        haptic(30);
        await this.wait(e.last ? 900 : 1500);
        break;
      }
      case 'end': {
        const en = e.end;
        if (en.party) {
          const w = this.pl(en.winner);
          this.stamps.push({ text: `${w.icon} ${w.name} wins!`, sub: en.order.map((p, i) => `${i + 1}. ${this.pl(p).name}`).join('  ·  '), t0: performance.now(), ms: 2600 * this.speed, color: '#ffd66e' });
          await this.wait(2700);
          break;
        }
        this.stamps.push({ text: en.reason, sub: `+${en.gained.toLocaleString('en-US')} points${en.caught ? ` · ${en.caught} liar${en.caught > 1 ? 's' : ''} caught` : ''}${en.escaped ? ` · ${en.escaped} lie${en.escaped > 1 ? 's' : ''} got away` : ''}`, t0: performance.now(), ms: 2300 * this.speed, color: en.place <= 2 ? '#ffd66e' : '#ff8a80' });
        this.hooks.onRound?.(en, this.sim);
        this.hooks.onChange?.(this.sim);
        await this.wait(2400);
        break;
      }
      default:
        break;
    }
    this.hooks.onChange?.(this.sim);
  }

  // ---------------------------------------------------------------- drawing
  loop() {
    if (this.destroyed) return;
    this.draw(performance.now());
    this.raf = requestAnimationFrame(this.loop);
  }

  drawCard(ctx, c, x, y, rot, { faceUp = false, scale = 1, flipX = 1, glow = false, dim = false } = {}) {
    const w = this.cw * scale, h = this.ch * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    // shadow
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6 * scale;
    ctx.shadowOffsetY = 2 * scale;
    ctx.scale(flipX, 1);
    if (glow) { ctx.shadowColor = 'rgba(255,214,94,0.95)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 0; }
    ctx.drawImage(faceUp ? this.face(c) : this.backImg, -w / 2, -h / 2, w, h);
    ctx.shadowColor = 'transparent';
    if (glow) { ctx.strokeStyle = '#ffd65e'; ctx.lineWidth = 2.5; rr(ctx, -w / 2 + 1, -h / 2 + 1, w - 2, h - 2, w * 0.075); ctx.stroke(); }
    if (dim) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; rr(ctx, -w / 2, -h / 2, w, h, w * 0.075); ctx.fill(); }
    ctx.restore();
  }

  draw(now) {
    const ctx = this.ctx, W = this.W, H = this.H;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    let sx = 0;
    if (this.shake && now - this.shake < 300 && !this.reduced) sx = Math.sin((now - this.shake) / 18) * 4 * (1 - (now - this.shake) / 300);
    ctx.save();
    ctx.translate(sx, 0);
    this.drawTable(ctx, W, H);
    for (let p = 0; p < this.n; p++) if (p !== this.me) { this.drawFan(ctx, p); this.drawAvatar(ctx, p, now, this.seat(p)); }
    this.drawPile(ctx, now);
    this.drawFront(ctx, now);
    ctx.restore();
  }

  /** Everything above the table: cards in flight, your hand, labels, reveals, speech bubbles. */
  drawFront(ctx, now) {
    const d = this.d;
    for (const f of this.flying) {
      const t = clamp((now - f.t0) / f.dur, 0, 1);
      const base = f.small ? 0.55 : 1;
      if (t <= 0) { this.drawCard(ctx, f.c, f.from.x, f.from.y, f.from.rot || 0, { scale: base }); continue; }
      const k = ease(t);
      const x = f.from.x + (f.to.x - f.from.x) * k, y = f.from.y + (f.to.y - f.from.y) * k - Math.sin(k * Math.PI) * this.ch * 0.25;
      const rot = (f.from.rot || 0) + ((f.to.rot || 0) - (f.from.rot || 0)) * k;
      this.drawCard(ctx, f.c, x, y, rot, { faceUp: f.faceUp, scale: base });
    }
    this.drawHand(ctx, now);
    if (d.quads.length) {
      ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,240,210,0.75)';
      ctx.fillText(`Discarded: ${d.quads.map((r) => RANKS[r]).join(' · ')}`, this.W - 24, this.labelY());
    }
    this.drawReveal(ctx, now);
    this.drawBubbles(ctx, now);
    this.drawStamps(ctx, now);
    if (this.cover && !this.busy && this.sim.myTurn()) this.drawCover(ctx, now);
  }

  /** Pass & play: hide the cards until the next person has the phone. */
  drawCover(ctx, now) {
    const W = this.W, H = this.H, who = this.pl(this.sim.table.turn);
    ctx.fillStyle = 'rgba(4,10,6,0.72)';
    ctx.fillRect(0, 0, W, H);
    const pulse = this.reduced ? 0 : Math.sin(now / 380) * 4;
    const cx = W / 2, cy = Math.max(110, H * 0.27); // high enough to leave room for the BLUFF chip under the pile
    ctx.font = `${Math.round(clamp(W * 0.16, 44, 72))}px system-ui, 'Apple Color Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('📱', cx, cy - 70 + pulse);
    ctx.fillStyle = '#ffe3a3';
    ctx.font = `800 ${Math.round(clamp(W * 0.06, 18, 28))}px Georgia, serif`;
    ctx.fillText(`Pass the phone to`, cx, cy);
    ctx.font = `900 ${Math.round(clamp(W * 0.085, 24, 40))}px Georgia, serif`;
    ctx.fillStyle = '#fff';
    ctx.fillText(`${who.icon} ${who.name}`, cx, cy + 42);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,240,210,0.8)';
    ctx.fillText('Tap anywhere when only you can see the screen', cx, cy + 82);
  }

  drawTable(ctx, W, H, { noName = false } = {}) {
    // wooden rail + felt, lit by a warm lamp
    const m = 4, rail = clamp(Math.min(W, H) * 0.035, 8, 18);
    ctx.save();
    rr(ctx, m, m, W - 2 * m, H - 2 * m, Math.min(W, H) * 0.12);
    ctx.save(); ctx.clip();
    ctx.drawImage(this.woodImg, 0, 0, Math.max(W, 512), Math.max(H, 512));
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2; ctx.stroke();
    const fx = m + rail, fy = m + rail, fw = W - 2 * (m + rail), fh = H - 2 * (m + rail);
    rr(ctx, fx, fy, fw, fh, Math.min(W, H) * 0.1);
    ctx.save();
    ctx.clip();
    this.feltPat ||= ctx.createPattern(this.feltImg, 'repeat');
    ctx.fillStyle = this.feltPat;
    ctx.fillRect(fx, fy, fw, fh);
    const g = ctx.createRadialGradient(W / 2, H * 0.4, Math.min(W, H) * 0.05, W / 2, H * 0.45, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(255,240,190,0.16)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = g;
    ctx.fillRect(fx, fy, fw, fh);
    // inner gold pinstripe + table name
    ctx.strokeStyle = 'rgba(255,214,120,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(W / 2, this.pileC.y, Math.min(fw * 0.32, this.cw * 2.3), Math.min(fh * 0.2, this.ch * 1.05), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,224,150,0.18)';
    ctx.font = `700 ${Math.round(clamp(W * 0.035, 11, 16))}px Georgia, serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (!noName && (!this.callEl || this.callEl.hidden)) ctx.fillText(`🃏 BLUFF · TABLE ${this.d.table}`, W / 2, this.pileC.y + Math.min(fh * 0.2, this.ch * 1.05) + 14);
    ctx.restore();
    // rail highlight
    ctx.strokeStyle = 'rgba(255,220,170,0.18)'; ctx.lineWidth = 1;
    rr(ctx, fx - 1, fy - 1, fw + 2, fh + 2, Math.min(W, H) * 0.1); ctx.stroke();
    ctx.restore();
  }

  /** An opponent's cards, lying on the table toward the centre. */
  drawFan(ctx, p) {
    const s = this.seat(p), d = this.d;
    const n = d.counts[p];
    const f = this.fanPos(p);
    // fan of card backs toward the centre
    const show = Math.min(n, 9);
    const dirA = s.a;
    for (let i = 0; i < show; i++) {
      const t = show > 1 ? i / (show - 1) - 0.5 : 0;
      const arc = (show - 1) * 0.07;
      const ang = dirA + Math.PI / 2 + t * arc * 2;
      const spread = t * this.sw * 0.22 * show;
      const x = f.x + Math.cos(dirA + Math.PI / 2) * spread - Math.cos(dirA) * Math.abs(t) * this.sw * 0.25;
      const y = f.y + Math.sin(dirA + Math.PI / 2) * spread - Math.sin(dirA) * Math.abs(t) * this.sw * 0.25;
      this.drawCard(ctx, -1, x, y, ang, { scale: 0.5 });
    }
  }

  /** An opponent sitting at seat position s (on the table, or upright in front of the 3D table). */
  drawAvatar(ctx, p, now, s) {
    const R = this.R, d = this.d, top = this.slot(p) === 2;
    const n = d.counts[p];
    const active = (this.thinking === p) || (!this.busy && this.sim.table.turn === p && !this.sim.over);
    softShadow(ctx, s.x, s.y + R * 0.9, R * 1.1, R * 0.35, 0.4);
    if (active) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 200);
      ctx.beginPath(); ctx.arc(s.x, s.y, R + 5 + pulse * 3, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,214,94,${0.25 + pulse * 0.25})`; ctx.fill();
    }
    const g = ctx.createRadialGradient(s.x - R * 0.3, s.y - R * 0.4, R * 0.2, s.x, s.y, R);
    g.addColorStop(0, `hsl(${this.pl(p).hue},70%,72%)`); g.addColorStop(1, `hsl(${this.pl(p).hue},60%,38%)`);
    ctx.beginPath(); ctx.arc(s.x, s.y, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = active ? '#ffd65e' : 'rgba(255,240,210,0.7)'; ctx.stroke();
    ctx.font = `${Math.round(R * 1.15)}px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.pl(p).icon, s.x, s.y + R * 0.06);
    // name plate + count
    ctx.font = `700 ${Math.round(clamp(R * 0.48, 10, 14))}px system-ui, sans-serif`;
    // long names (real players online) are shortened so the tag stays on the table
    const maxW = top ? this.W / 2 - R - 30 : Math.max(70, this.W * 0.26);
    const passedTag = d.passed.has(p) && !d.places[p] ? ' · passed' : '';
    const room = maxW - ctx.measureText(passedTag).width;
    let nm = this.pl(p).name;
    if (ctx.measureText(nm).width > room) {
      while (nm.length > 3 && ctx.measureText(nm + '…').width > room) nm = nm.slice(0, -1);
      nm = nm.trimEnd() + '…';
    }
    const label = nm + passedTag;
    const tw = ctx.measureText(label).width + 12;
    const ny = s.y + R + 12;
    const nx = clamp(top ? s.x + R + 16 + tw / 2 : s.x, tw / 2 + 6, this.W - tw / 2 - 6);
    const plateY = top ? s.y : ny;
    rr(ctx, nx - tw / 2, plateY - 9, tw, 18, 9);
    ctx.fillStyle = 'rgba(10,20,12,0.75)'; ctx.fill();
    ctx.fillStyle = '#fff3d6';
    ctx.fillText(label, nx, plateY + 0.5);
    // card count badge (a medal once they're out)
    const bx = s.x + R * 0.78, by = s.y - R * 0.78;
    if (d.places[p] && !n) {
      ctx.font = `${Math.round(R * 0.8)}px system-ui, 'Apple Color Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
      ctx.fillText(MEDAL[d.places[p]], bx, by + 1);
      if (this.crown?.p === p) this.drawCrown(ctx, s.x, s.y - R - 6, now);
      return;
    }
    ctx.beginPath(); ctx.arc(bx, by, 11, 0, Math.PI * 2);
    ctx.fillStyle = n <= 2 ? '#e53935' : '#fff8e7'; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = n <= 2 ? '#fff' : '#222';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(String(n), bx, by + 0.5);
    if (this.thinking === p) {
      const dots = '.'.repeat(1 + Math.floor(now / 300) % 3);
      ctx.fillStyle = '#fff'; ctx.font = '700 14px system-ui, sans-serif';
      ctx.fillText(dots, s.x, s.y - R - 8);
    }
    if (this.crown?.p === p) this.drawCrown(ctx, s.x, s.y - R - 6, now);
  }

  drawCrown(ctx, x, y, now) {
    const k = clamp((now - this.crown.t0) / 400, 0, 1);
    ctx.save();
    ctx.globalAlpha = k;
    ctx.font = `${Math.round(this.R * 1.1)}px system-ui, 'Apple Color Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText('👑', x, y - (1 - k) * 20);
    ctx.restore();
  }

  drawPile(ctx, now) {
    const d = this.d;
    if (d.pile.length) {
      softShadow(ctx, this.pileC.x, this.pileC.y + this.ch * 0.1, this.cw * 1.1, this.ch * 0.5, 0.25);
      for (const k of d.pile) this.drawCard(ctx, k.c, k.x, k.y, k.rot);
    }
    this.drawPlaque(ctx, false);
  }

  /** The round's rank tag over the pile, or the "Your lead" hint. onScreen: placed over the 3D table. */
  drawPlaque(ctx, onScreen) {
    const d = this.d, W = this.W;
    const at = (x, y) => (onScreen ? this.project(x, y) : { x, y });
    if (d.rank !== null && !this.reveal && d.pile.length) {
      const text = `${RANK_PLURAL[d.rank]}`;
      const sub = `${d.pile.length} card${d.pile.length === 1 ? '' : 's'} · ${d.claims} claimed`;
      ctx.font = `700 ${Math.round(clamp(W * 0.042, 13, 18))}px Georgia, serif`;
      const tw = Math.max(ctx.measureText(text).width, 90) + 34;
      // above the pile, unless that would touch the top player's cards (wide, short screens): then beside it
      const topFan = this.seats[2].y + this.R * 2.1 + this.sh * 0.75;
      let x = W / 2, y = this.pileC.y - this.ch * 0.95;
      if (y - 17 < topFan) { x = this.pileC.x - this.cw * 1.15 - tw / 2; y = this.pileC.y; }
      if (onScreen) { const q = at(this.pileC.x, this.pileC.y - this.ch * 0.75); x = q.x; y = q.y - 18; }
      rr(ctx, x - tw / 2, y - 16, tw, 34, 17);
      ctx.fillStyle = 'rgba(8,18,10,0.78)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,214,120,0.6)'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = '#ffe3a3'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y - 3);
      ctx.font = '600 10px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,240,210,0.75)';
      ctx.fillText(sub, x, y + 10);
    } else if (!this.busy && this.sim.myTurn() && !d.pile.length) {
      const q = at(this.pileC.x, this.pileC.y);
      ctx.font = `700 ${Math.round(clamp(W * 0.042, 13, 18))}px Georgia, serif`;
      ctx.fillStyle = 'rgba(255,232,170,0.85)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Your lead', q.x, q.y - 10);
      ctx.font = `600 ${Math.round(clamp(W * 0.032, 11, 14))}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,232,170,0.65)';
      ctx.fillText('pick cards & a rank', q.x, q.y + 12);
    }
  }

  /** Where "You · N cards" sits: just above the top row of your hand (clear of lifted cards). */
  labelY(cards = this.handLayout()) { return cards.top - this.ch * 0.2 - 12; }

  drawHand(ctx, now) {
    const cards = this.handLayout();
    const mine = this.canAct();
    const t = this.sim.table;
    for (const k of cards) {
      const match = t.rank !== null && rankOf(k.c) === t.rank && mine;
      this.drawCard(ctx, k.c, k.x, k.y, k.rot, { faceUp: !this.cover && !this.hidden, glow: this.selected.has(k.c), scale: k.s });
      if (match && !this.selected.has(k.c)) {
        ctx.save(); ctx.translate(k.x, k.y); ctx.rotate(k.rot);
        ctx.fillStyle = '#ffd65e'; ctx.beginPath(); ctx.arc(-this.cw * k.s * 0.3, -this.ch * k.s / 2 - 4, 3, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
    // your seat tag
    const s = this.seats[0];
    const active = mine || (this.cover && this.sim.myTurn() && !this.busy);
    ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const who = this.multi ? `${this.pl(this.me).icon} ${this.pl(this.me).name}` : 'You';
    const place = this.d.places[this.me];
    const label = place && !this.d.hand.length ? `${MEDAL[place]} ${who} · out, ${PLACE[place]}` : `${active ? '▶ ' : ''}${who} · ${this.d.hand.length} card${this.d.hand.length === 1 ? '' : 's'}${this.d.passed.has(this.me) ? ' · passed' : ''}`;
    const tw = ctx.measureText(label).width + 16;
    const y = this.labelY(cards);
    rr(ctx, s.x - tw / 2, y - 10, tw, 20, 10);
    ctx.fillStyle = active ? 'rgba(255,214,94,0.92)' : 'rgba(10,20,12,0.75)'; ctx.fill();
    ctx.fillStyle = active ? '#3a2a00' : '#fff3d6';
    ctx.fillText(label, s.x, y + 0.5);
    if (this.crown?.p === this.me) this.drawCrown(ctx, s.x, y - 10, now);
  }

  drawReveal(ctx, now) {
    const r = this.reveal;
    if (!r) return;
    const W = this.W;
    const n = r.cards.length;
    const scale = 0.95;
    const gap = this.cw * scale * 1.08;
    const x0 = W / 2 - gap * (n - 1) / 2;
    const y = this.project(this.pileC.x, this.pileC.y).y + this.ch * 0.05;
    // dark spotlight behind
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, W, this.H);
    r.cards.forEach((c, i) => {
      const t = clamp((now - r.t0 - i * 140 * this.speed) / (260 * this.speed), 0, 1);
      const flipX = Math.abs(Math.cos(t * Math.PI));
      const up = t >= 0.5;
      const bad = r.rank !== undefined && rankOf(c) !== r.rank;
      this.drawCard(ctx, c, x0 + i * gap, y, 0, { faceUp: up, scale, flipX: Math.max(0.02, flipX) });
      if (up && r.rank !== undefined) {
        ctx.save();
        ctx.font = `${Math.round(this.cw * 0.4)}px system-ui, 'Apple Color Emoji', sans-serif`; ctx.fillStyle = '#000'; // solid fill: iPhone Safari paints emoji through the current fill
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(bad ? '❌' : '✅', x0 + i * gap + this.cw * 0.32, y + this.ch * 0.38);
        ctx.restore();
      }
    });
    ctx.font = `700 ${Math.round(clamp(W * 0.04, 13, 17))}px Georgia, serif`;
    ctx.fillStyle = '#fff3d6'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(r.label, W / 2, y - this.ch * 0.5 * scale - 16);
  }

  drawBubbles(ctx, now) {
    this.bubbles = this.bubbles.filter((b) => now - b.t0 < b.ms);
    for (const b of this.bubbles) {
      const age = now - b.t0;
      const a = Math.min(1, age / 120, (b.ms - age) / 250);
      const pop = Math.min(1, age / 160);
      const s = this.screenSeat(b.p), sl = this.slot(b.p);
      const R = this.R;
      let x, y, tail;
      if (sl === 0) { x = this.W / 2; y = this.labelY() - 36; tail = 'down'; }
      else if (sl === 2) { x = s.x - R - 8; y = s.y + R * 0.2; tail = 'right'; }
      else if (sl === 1) { x = s.x + R * 0.2; y = s.y - R - 26; tail = 'down'; }
      else { x = s.x - R * 0.2; y = s.y - R - 26; tail = 'down'; }
      ctx.save();
      ctx.globalAlpha = a;
      let fs = b.big ? 22 : 13;
      ctx.font = `800 ${fs}px system-ui, sans-serif`;
      let tw = ctx.measureText(b.text).width + (b.big ? 26 : 18);
      while (tw > this.W - 12 && fs > 9) { fs--; ctx.font = `800 ${fs}px system-ui, sans-serif`; tw = ctx.measureText(b.text).width + (b.big ? 26 : 18); } // long messages: smaller text
      const th = b.big ? 38 : 26;
      let bx = tail === 'left' ? x : tail === 'right' ? x - tw : x - tw / 2;
      bx = clamp(bx, 6, this.W - tw - 6);
      const by = y - th / 2;
      ctx.translate(bx + tw / 2, y);
      ctx.scale(0.6 + 0.4 * pop, 0.6 + 0.4 * pop);
      if (b.big) ctx.rotate(-0.06);
      ctx.translate(-(bx + tw / 2), -y);
      ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
      rr(ctx, bx, by, tw, th, th / 2);
      ctx.fillStyle = b.color; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      if (tail === 'left') { ctx.moveTo(bx + 4, y - 5); ctx.lineTo(bx - 8, y + 2); ctx.lineTo(bx + 6, y + 6); }
      else if (tail === 'right') { ctx.moveTo(bx + tw - 4, y - 5); ctx.lineTo(bx + tw + 8, y + 2); ctx.lineTo(bx + tw - 6, y + 6); }
      else { const tx = clamp(x, bx + 14, bx + tw - 14); ctx.moveTo(tx - 7, by + th - 1); ctx.lineTo(tx, by + th + 9); ctx.lineTo(tx + 7, by + th - 1); }
      ctx.fill();
      ctx.fillStyle = b.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.text, bx + tw / 2, y + 1);
      ctx.restore();
    }
  }

  drawStamps(ctx, now) {
    this.stamps = this.stamps.filter((s) => now - s.t0 < s.ms);
    for (const s of this.stamps) {
      const age = now - s.t0;
      const k = Math.min(1, age / 180);
      const a = Math.min(1, (s.ms - age) / 300);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(this.W / 2, this.project(this.pileC.x, this.pileC.y).y + (s.sub ? 0 : this.ch * 0.8));
      ctx.rotate(s.rot || 0);
      const sc = this.reduced ? 1 : 1.8 - 0.8 * k;
      ctx.scale(sc, sc);
      const fs = Math.round(clamp(this.W * 0.09, 26, 44));
      const h = fs + (s.sub ? 30 : 16);
      ctx.font = `900 ${fs}px Georgia, 'Times New Roman', serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = Math.max(ctx.measureText(s.text).width + 30, s.sub ? Math.min(this.W - 30, 260) : 0);
      rr(ctx, -w / 2, -fs / 2 - 8, w, h, 10);
      ctx.fillStyle = 'rgba(10,14,10,0.82)'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = s.color; ctx.stroke();
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, 0, 0);
      if (s.sub) { ctx.fillStyle = '#fff3d6'; fitText(ctx, s.sub, 0, fs / 2 + 8, w - 20, 12, '600 {s}px system-ui, sans-serif'); }
      ctx.restore();
    }
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function hud(sim) {
  return [
    { label: 'Score', value: sim.score.toLocaleString('en-US'), big: true },
    { label: 'Table', value: `🃏 ${sim.match}/8` },
    { label: 'Wins', value: `🏆 ${sim.wins}` },
  ];
}

export const HOW = `<div class="tip">🃏 <b>Tap 1–4 cards</b> and play them <b>face down</b>, claiming they're all the round's rank. When you lead, you pick the rank – and your cards don't have to match. That's the bluff! 🤫</div>
<div class="tip">🔁 Round the table, each player adds cards claiming the same rank, or <b>passes</b>. Once you pass you sit out the rest of that round. When everyone else has passed, the pile is set aside unseen and the last player to put cards down leads a new round.</div>
<div class="tip">🚨 <b>BLUFF!</b> Tap <b>Call bluff</b> under the pile. Anyone can call it – on their turn or not, even after passing – any time after a play, until the next cards go down on top of it. Only that last play is turned over: a liar picks up the whole pile, but if it was true, the caller does. Whoever was proved right leads next.</div>
<div class="tip">🏆 Empty your hand and survive any call on that last play, and you're out: 🥇, then 🥈, 🥉… The last player still holding cards loses. <b>League:</b> finish 1st or 2nd to reach a table of sharper bots; 3rd or 4th ends the run. Clear all <b>8 tables</b> for +500. Bonus points for every liar you catch and every lie you get away with – but a wrong call costs 20. Watch the bots: 🐙 Ollie lies boldly, 🦀 Captain Crab is suspicious of everyone, 🐢 Shelly plays it steady. Tap the table while the bots play to hurry them.</div>
<div class="tip">👥 <b>Pass & play:</b> 2–4 people (plus bots if you like) share one phone. A <b>“pass the phone”</b> screen hides the cards between turns, and everyone's BLUFF button stays on screen. Optional house rule: holding all four of a rank, you discard them.</div>
<div class="tip">🌐 <b>Online:</b> create a table, share the 5-letter code, and friends join on their own phones (bots can fill empty seats). The server deals and keeps every hand secret – you only ever see your own cards. The first BLUFF to reach the table counts. Leave, or go quiet on your turn for a while, and a bot takes your seat so the game goes on.</div>`;
