// Shared "juice" for the canvas games: easing, particles (bubbles, confetti,
// sparkles), floating score popups, screen shake and a few drawing helpers.
// Pure drawing code – no game rules in here.

export const ease = {
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t, s = 1.70158) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2,
  outElastic: (t) => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  outBounce: (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

const CONFETTI = ['#ff5fa2', '#ffd45e', '#5fe3ff', '#7cff9b', '#b388ff', '#ff8a5c'];

/** A small particle system. Everything is in CSS pixels. */
export class Particles {
  constructor() { this.list = []; }
  get busy() { return this.list.length > 0; }
  /** Rising bubbles (soft, slow). */
  bubbles(x, y, n = 10, spread = 20) {
    for (let i = 0; i < n; i++) this.list.push({ k: 'bubble', x: x + (Math.random() - 0.5) * spread, y: y + (Math.random() - 0.5) * spread, vx: (Math.random() - 0.5) * 30, vy: -40 - Math.random() * 70, r: 2 + Math.random() * 5, life: 0, max: 0.8 + Math.random() * 0.7 });
  }
  /** A quick radial burst of coloured sparks. */
  burst(x, y, colors = CONFETTI, n = 18, speed = 220) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.8);
      this.list.push({ k: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: 2 + Math.random() * 3, c: colors[i % colors.length], life: 0, max: 0.45 + Math.random() * 0.4 });
    }
  }
  /** Twinkling star sparkles. */
  stars(x, y, n = 8, spread = 40) {
    for (let i = 0; i < n; i++) this.list.push({ k: 'star', x: x + (Math.random() - 0.5) * spread, y: y + (Math.random() - 0.5) * spread, vx: (Math.random() - 0.5) * 40, vy: -20 - Math.random() * 40, r: 4 + Math.random() * 5, life: 0, max: 0.6 + Math.random() * 0.5, rot: Math.random() * 6 });
  }
  /** Celebration confetti raining from the top of an area. */
  confetti(w, h, n = 90) {
    for (let i = 0; i < n; i++) this.list.push({ k: 'conf', x: Math.random() * w, y: -20 - Math.random() * h * 0.4, vx: (Math.random() - 0.5) * 60, vy: 80 + Math.random() * 120, r: 3 + Math.random() * 4, c: CONFETTI[i % CONFETTI.length], life: 0, max: 2.2 + Math.random(), rot: Math.random() * 6, spin: (Math.random() - 0.5) * 10 });
  }
  /** An expanding ring (a splash). */
  ring(x, y, color = '#ffffff', r = 30) {
    this.list.push({ k: 'ring', x, y, r, c: color, life: 0, max: 0.5 });
  }
  /** Floating text: "+50", "Perfect!" */
  text(x, y, str, color = '#fff', size = 22) {
    this.list.push({ k: 'text', x, y, s: str, c: color, size, life: 0, max: 1.1, vy: -55 });
  }
  update(dt) {
    for (const p of this.list) {
      p.life += dt;
      if (p.k === 'spark') { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy = p.vy * 0.92 + 300 * dt; }
      else if (p.k === 'bubble') { p.x += p.vx * dt + Math.sin(p.life * 8) * 0.4; p.y += p.vy * dt; }
      else if (p.k === 'star') { p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 3; }
      else if (p.k === 'conf') { p.x += p.vx * dt + Math.sin(p.life * 4 + p.rot) * 0.8; p.y += p.vy * dt; p.rot += p.spin * dt; }
      else if (p.k === 'text') { p.y += p.vy * dt; p.vy *= 0.96; }
    }
    this.list = this.list.filter((p) => p.life < p.max);
  }
  draw(ctx) {
    for (const p of this.list) {
      const t = p.life / p.max, a = 1 - t;
      ctx.save();
      if (p.k === 'spark') { ctx.globalAlpha = a; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 - t * 0.5), 0, Math.PI * 2); ctx.fill(); }
      else if (p.k === 'bubble') {
        ctx.globalAlpha = a * 0.9; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.25, 0, Math.PI * 2); ctx.fill();
      } else if (p.k === 'star') {
        ctx.globalAlpha = a; ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = '#fff6b0';
        starPath(ctx, 0, 0, p.r * (1 - t * 0.3), p.r * 0.42, 4); ctx.fill();
      } else if (p.k === 'conf') {
        ctx.globalAlpha = Math.min(1, a * 2); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r);
      } else if (p.k === 'ring') {
        ctx.globalAlpha = a * 0.8; ctx.strokeStyle = p.c; ctx.lineWidth = 3 * a + 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.4 + ease.outCubic(t) * 1.2), 0, Math.PI * 2); ctx.stroke();
      } else if (p.k === 'text') {
        const s = t < 0.15 ? ease.outBack(t / 0.15) : 1;
        ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
        const viewW = ctx.canvas.width / (ctx.getTransform().a || 1);
        let size = p.size;
        ctx.font = `900 ${size}px ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif`;
        while (size > 10 && ctx.measureText(p.s).width > viewW - 16) { size -= 1; ctx.font = `900 ${size}px ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif`; }
        const half = ctx.measureText(p.s).width / 2 + 8;
        const x = Math.max(half, Math.min(viewW - half, p.x));
        ctx.translate(x, p.y); ctx.scale(s, s);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,20,50,0.55)'; ctx.strokeText(p.s, 0, 0);
        ctx.fillStyle = p.c; ctx.fillText(p.s, 0, 0);
      }
      ctx.restore();
    }
  }
}

export function starPath(ctx, cx, cy, R, r, points = 5, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i * Math.PI) / points, rad = i % 2 ? r : R;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

/** Screen shake: call kick(strength) then apply(ctx) each frame before drawing. */
export class Shake {
  constructor() { this.v = 0; }
  kick(s = 1) { this.v = Math.max(this.v, s); }
  apply(ctx, dt, px = 8) {
    if (this.v <= 0.01) { this.v = 0; return; }
    ctx.translate((Math.random() - 0.5) * px * this.v, (Math.random() - 0.5) * px * this.v);
    this.v *= Math.exp(-dt * 9);
  }
}

/** Sizes a canvas to its CSS box at a capped device pixel ratio. Returns {W, H, dpr}. */
export function fitCanvas(canvas, maxDpr = 3) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  return { W: rect.width, H: rect.height, dpr };
}

/**
 * Full-screen ("immersive") games draw under a floating HUD and floating buttons.
 * Returns how much of the canvas they cover: lay the game out between `top` and
 * `H - bottom`. `reserve` is the height the game keeps for its own buttons.
 */
export function playInsets(canvas, reserve = 0) {
  const scr = canvas.closest('.screen');
  if (!scr || !scr.classList.contains('immersive')) return { top: 0, bottom: 0 };
  const c = canvas.getBoundingClientRect();
  const hud = scr.querySelector('.hud');
  const top = hud ? Math.max(0, Math.round(hud.getBoundingClientRect().bottom - c.top + 4)) : 0;
  const pad = parseFloat(getComputedStyle(scr).paddingBottom) || 0;
  return { top, bottom: Math.round(reserve + pad) };
}

/**
 * Draws text that never spills out of its box: shrinks the font (down to
 * `min` px) to fit `maxW`, then ends it with "…" if it still doesn't fit.
 * `font` is a template with {s} for the size, e.g. '800 {s}px ui-rounded'.
 */
export function fitText(ctx, text, x, y, maxW, size, font, { min = 9, stroke = false } = {}) {
  let s = size;
  ctx.font = font.replace('{s}', s);
  while (s > min && ctx.measureText(text).width > maxW) { s -= 0.5; ctx.font = font.replace('{s}', s); }
  let t = text;
  if (ctx.measureText(t).width > maxW) {
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    t = t.trimEnd() + '…';
  }
  if (stroke) ctx.strokeText(t, x, y);
  ctx.fillText(t, x, y);
  return s;
}

/** A glossy rounded "candy" button drawn on canvas. */
export function glossyDisc(ctx, x, y, r, c1, c2) {
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath(); ctx.ellipse(x - r * 0.25, y - r * 0.45, r * 0.45, r * 0.22, -0.4, 0, Math.PI * 2); ctx.fill();
}

/** Small first-action check so a log can't be replayed against another seed. */
export const seedCheck = (seed) => (seed >>> 0) % 65521;
