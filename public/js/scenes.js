// Realistic night scenes behind the game, one per vibe. Plain Canvas 2D, no
// libraries. Everything expensive (glows, blurred flakes, clouds, trees) is
// pre-rendered once into sprites; each frame only does drawImage calls.
//
// Techniques: depth layers (parallax, size, speed, blur and opacity all follow
// depth), additive blending ('lighter') for anything that emits light,
// physically-motivated motion (rain ~9 m/s, snow ~1 m/s, embers rise on hot
// air and cool from white → yellow → orange → red), smooth value-noise for
// wind gusts and flame flicker, and real firefly flash patterns.

// ---------------------------------------------------------------- helpers
const TAU = Math.PI * 2;
function sprite(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  draw(c.getContext('2d'), c.width, c.height);
  return c;
}
/** Smooth 1-D value noise in [-1, 1] (for gusts and flicker). */
function makeNoise(seed = 1) {
  const r = []; let s = seed;
  for (let i = 0; i < 256; i++) { s = (s * 16807) % 2147483647; r.push((s / 2147483647) * 2 - 1); }
  return (x) => {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    return r[i & 255] * (1 - u) + r[(i + 1) & 255] * u;
  };
}
const fbm = (n, x) => n(x) * 0.6 + n(x * 2.1 + 17) * 0.28 + n(x * 4.3 + 41) * 0.12;
const rand = (a, b) => a + Math.random() * (b - a);

/** Soft round glow sprite (radial falloff ~ inverse-square-ish). */
function glowSprite(size, rgb, core = 0.15) {
  return sprite(size, size, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, `rgba(${rgb},1)`);
    g.addColorStop(core, `rgba(${rgb},0.55)`);
    g.addColorStop(0.45, `rgba(${rgb},0.12)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g; c.fillRect(0, 0, w, w);
  });
}

/** A cloud bank made of many soft puffs (pre-rendered once). */
function cloudSprite(w, h, tint, alpha) {
  return sprite(w, h, (c) => {
    for (let i = 0; i < 70; i++) {
      const x = rand(0.05, 0.95) * w, y = h * (0.35 + Math.sin((x / w) * Math.PI) * 0.25 + rand(-0.12, 0.12));
      const r = rand(0.05, 0.16) * w;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${tint},${alpha})`); g.addColorStop(1, `rgba(${tint},0)`);
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    }
  });
}

/** A tile of fine rain: thin vertical streaks, faint tail → brighter head (motion blur). */
function rainSheet(w, h, n, len, lw, alpha) {
  return sprite(w, h, (c) => {
    c.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x = Math.random() * w, y = Math.random() * h, l = len * rand(0.6, 1.4), a = alpha * rand(0.4, 1);
      const g = c.createLinearGradient(0, y, 0, y + l);
      g.addColorStop(0, 'rgba(190,205,230,0)');
      g.addColorStop(0.75, `rgba(200,214,238,${a * 0.7})`);
      g.addColorStop(1, `rgba(225,235,250,${a})`);
      c.strokeStyle = g; c.lineWidth = lw * rand(0.7, 1.2);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + l); c.stroke();
      // wrap so the tile repeats seamlessly
      if (y + l > h) { c.beginPath(); c.moveTo(x, y - h); c.lineTo(x, y + l - h); c.stroke(); }
    }
  });
}

/** One close raindrop: a long, soft, slightly out-of-focus streak with a bright head. */
function dropStreak(len, lw) {
  return sprite(lw * 6, len + lw * 6, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(200,215,240,0)');
    g.addColorStop(0.6, 'rgba(205,218,242,0.35)');
    g.addColorStop(0.97, 'rgba(240,246,255,0.9)');
    g.addColorStop(1, 'rgba(240,246,255,0)');
    c.strokeStyle = g; c.lineWidth = lw; c.lineCap = 'round';
    c.shadowColor = 'rgba(210,225,250,0.6)'; c.shadowBlur = lw * 1.5; // out of focus
    c.beginPath(); c.moveTo(w / 2, lw * 3); c.lineTo(w / 2, h - lw * 3); c.stroke();
  });
}

/** Storm cloud base: many soft puffs, dark heavy undersides, ragged edges. */
function stormCloud(w, h, rgbTop, rgbBottom, alpha, seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return sprite(w, h, (c) => {
    for (let i = 0; i < 220; i++) {
      const x = rnd() * w, yk = 0.15 + rnd() * 0.6 + Math.sin((x / w) * TAU * 1.5 + seed) * 0.08;
      const y = h * yk, r = Math.min((0.03 + rnd() * 0.1) * w * (1.2 - yk * 0.6), y * 0.95, (h - y) * 0.95); // stay inside: no hard edges
      const col = yk < 0.45 ? rgbTop : rgbBottom;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${col},${alpha})`); g.addColorStop(0.6, `rgba(${col},${alpha * 0.45})`); g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    }
  });
}

/** A lightning channel: midpoint displacement gives the jagged, self-similar path. */
function channel(x0, y0, x1, y1, rough, depth, rnd) {
  let pts = [[x0, y0], [x1, y1]];
  let off = Math.hypot(x1 - x0, y1 - y0) * rough;
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const k = (rnd() - 0.5) * 2 * off;
      next.push([(ax + bx) / 2 + (-(by - ay) / len) * k, (ay + by) / 2 + ((bx - ax) / len) * k], pts[i]);
    }
    pts = next;
    off *= 0.52;
  }
  return pts;
}

/** Pine-forest silhouette strip. */
function treeLine(w, h, color, density, minH, maxH, seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return sprite(w, h, (c) => {
    c.fillStyle = color;
    c.fillRect(0, h * 0.92, w, h * 0.08);
    for (let x = -20; x < w + 20; x += density * (0.6 + rnd() * 0.8)) {
      const th = h * (minH + rnd() * (maxH - minH)), tw = th * (0.32 + rnd() * 0.12), base = h * 0.95;
      c.beginPath();
      // stacked tiers like a real spruce
      const tiers = 5 + Math.floor(rnd() * 3);
      c.moveTo(x, base - th);
      for (let k = 1; k <= tiers; k++) {
        const y = base - th + (th * k) / tiers, half = (tw / 2) * (k / tiers) * (1.1 + rnd() * 0.2);
        c.lineTo(x + half, y);
        if (k < tiers) c.lineTo(x + half * 0.45, y - th * 0.02);
      }
      for (let k = tiers; k >= 1; k--) {
        const y = base - th + (th * k) / tiers, half = (tw / 2) * (k / tiers) * (1.1 + rnd() * 0.2);
        if (k < tiers) c.lineTo(x - half * 0.45, y - th * 0.02);
        c.lineTo(x - half, y);
      }
      c.closePath(); c.fill();
    }
  });
}

// ---------------------------------------------------------------- renderer
export class Scene {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.vibe = 'rain';
    this.noise = makeNoise(7);
    this.flash = 0;
    this.t = 0;
  }

  setVibe(v) {
    if (v === this.vibe && this.ready) return;
    this.vibe = v;
    this.build();
  }

  resize(W, H) {
    // backgrounds are soft: render at <= 1.5x for speed on phones
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.W = W; this.H = H; this.dpr = dpr;
    this.c.width = Math.round(W * dpr); this.c.height = Math.round(H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.build();
  }

  /** Lightning: 2–4 return strokes a few tens of ms apart, each lighting the clouds from
   *  inside, then a slower decay. Strong strikes show the bolt; weak ones stay in the clouds. */
  lightning(strength) {
    const pulses = 2 + Math.floor(Math.random() * 3);
    let at = this.t;
    this.pulses = Array.from({ length: pulses }, (_, i) => {
      if (i) at += rand(0.04, 0.13);
      return { at, s: strength * (i ? rand(0.45, 0.95) : 1) };
    });
    if (!this.W) return;
    const x = rand(0.15, 0.85) * this.W;
    this.flashX = x; this.flashY = this.H * rand(0.08, 0.2);
    if (strength > 0.6 && this.horizon) this.bolt = this.makeBolt(x);
  }

  build() {
    const { W, H } = this;
    if (!W) return;
    this.ready = true;
    const v = this.vibe;
    const m = Math.min(W, H);
    this.stars = Array.from({ length: Math.round((W * H) / 3500) }, () => ({ x: Math.random() * W, y: Math.random() * H * 0.6, r: Math.random() ** 3 * 1.4 + 0.3, p: Math.random() * TAU, s: rand(0.3, 1.6) }));
    this.starGlow = glowSprite(16, '255,250,235', 0.2);
    // ---- rain: three depth layers of motion-blurred streak sprites
    if (v === 'rain' || v === 'rainfire') {
      this.horizon = H * 0.74;
      this.flashX = W / 2; this.flashY = H * 0.12;
      // far rain is too fine to see drop by drop: it reads as moving curtains, so it is
      // pre-drawn into tiles that scroll (cheap) – two depths at different speeds
      const sw = W + H * 0.6;
      this.sheets = [
        { img: rainSheet(sw, H * 1.5, Math.round((W * H) / 700), 16, 0.7, 0.3), v: 700, a: 0.85 },
        { img: rainSheet(sw, H * 1.5, Math.round((W * H) / 2600), 34, 1.1, 0.34), v: 1150, a: 0.8 },
      ];
      // close drops are drawn one by one: long, soft and quick
      this.streaks = [dropStreak(60, 0.9), dropStreak(95, 1.4)];
      const n = Math.round((W * H) / 14000);
      this.drops = Array.from({ length: n }, () => this.newDrop(true));
      this.splashes = [];
      this.splashDots = [];
      // heavy storm clouds; the lit copy shows them glowing from inside when lightning fires
      this.clouds = [stormCloud(W * 1.8, H * 0.42, '62,70,98', '30,35,54', 0.5, 3), stormCloud(W * 1.8, H * 0.36, '48,54,80', '22,26,42', 0.6, 9)];
      this.litClouds = stormCloud(W * 1.8, H * 0.42, '205,212,245', '120,130,175', 0.6, 3);
      this.litBuf = sprite(W, H * 0.5, () => {});
      this.flashGlow = glowSprite(256, '200,210,255', 0.05);
      // far hills and a tree line on the horizon: black against the sky, revealed by each flash
      this.hills = sprite(W * 1.2, H * 0.1, (c, w, h) => {
        c.fillStyle = '#0c1226'; c.beginPath(); c.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) c.lineTo(x, h * 0.35 + Math.sin(x / 140) * h * 0.18 + Math.sin(x / 47 + 2) * h * 0.08);
        c.lineTo(w, h); c.closePath(); c.fill();
      });
      this.treeRow = treeLine(W * 1.2, H * 0.09, '#070b18', 9, 0.3, 0.75, 17);
      // wet ground: a dark band that catches a sheen of sky light
      this.ground = sprite(W, H - this.horizon, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#070b18'); g.addColorStop(0.3, '#0b1124'); g.addColorStop(1, '#121a30');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
      });
      this.mist = sprite(W, H * 0.3, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(150,170,210,0)'); g.addColorStop(0.5, 'rgba(150,170,210,0.12)'); g.addColorStop(1, 'rgba(150,170,210,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); });
    }
    // ---- fire: embers with a temperature colour ramp, a pulsing hearth glow
    if (v === 'fire' || v === 'rainfire' || v === 'snow') {
      this.emberGlow = glowSprite(24, '255,170,70', 0.12);
      // blackbody ramp: ~2500 K white-yellow → 1800 K orange → 1200 K red → 1000 K deep red
      this.ramp = [[255, 243, 192], [255, 200, 110], [255, 154, 46], [235, 95, 25], [210, 58, 10], [90, 10, 0]];
      this.hearth = glowSprite(Math.round(m * 1.4), '255,120,40', 0.05);
      this.embers = [];
    }
    // ---- snow: bokeh – near flakes are big and out of focus, far ones sharp
    if (v === 'snow') {
      this.flakeSprites = [0, 1, 2, 3].map((k) => {
        const size = [6, 10, 22, 46][k], blur = [0.0, 0.25, 0.55, 0.8][k];
        return sprite(size, size, (c, w) => {
          const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
          g.addColorStop(0, `rgba(255,255,255,${1 - blur * 0.55})`);
          g.addColorStop(Math.max(0.05, 0.6 - blur * 0.5), `rgba(245,248,255,${0.85 - blur * 0.5})`);
          g.addColorStop(1, 'rgba(240,245,255,0)');
          c.fillStyle = g; c.fillRect(0, 0, w, w);
        });
      });
      const n = Math.round((W * H) / 2200);
      this.flakes = Array.from({ length: n }, () => this.newFlake(true));
      // out-of-focus flakes right in front of the lens: flat core, slightly brighter rim
      this.bokehSprite = sprite(64, 64, (c, w) => {
        const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
        g.addColorStop(0, 'rgba(245,248,255,0.55)'); g.addColorStop(0.78, 'rgba(245,248,255,0.6)'); g.addColorStop(0.9, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g; c.fillRect(0, 0, w, w);
      });
      this.bokeh = Array.from({ length: 14 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: rand(22, 60), v: rand(140, 230), ph: Math.random() * TAU, a: rand(0.12, 0.22) }));
      this.snowClouds = cloudSprite(W * 1.6, H * 0.5, '150,160,190', 0.35);
      this.drift = sprite(W, H * 0.16, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(230,238,255,0)'); g.addColorStop(0.55, 'rgba(225,233,252,0.55)'); g.addColorStop(1, 'rgba(235,240,255,0.8)');
        c.fillStyle = g; c.beginPath(); c.moveTo(0, h);
        for (let x = 0; x <= w; x += 10) c.lineTo(x, h * 0.45 + Math.sin(x / 70) * h * 0.12 + Math.sin(x / 23) * h * 0.04);
        c.lineTo(w, h); c.closePath(); c.fill();
      });
    }
    // ---- ocean: moon, drifting clouds, layered swells, glitter path
    if (v === 'ocean') {
      const mr = m * 0.075;
      this.moon = sprite(mr * 2.4, mr * 2.4, (c, w) => {
        const cx = w / 2, r = mr;
        const g = c.createRadialGradient(cx - r * 0.3, cx - r * 0.3, r * 0.1, cx, cx, r);
        g.addColorStop(0, '#fbf8ea'); g.addColorStop(0.75, '#e9e4cf'); g.addColorStop(1, '#cfc8ad');
        c.fillStyle = g; c.beginPath(); c.arc(cx, cx, r, 0, TAU); c.fill();
        // maria (the dark "seas" you see on the real moon)
        c.fillStyle = 'rgba(150,145,125,0.22)';
        for (const [dx, dy, rr] of [[-0.25, -0.2, 0.28], [0.15, -0.3, 0.18], [0.2, 0.15, 0.24], [-0.1, 0.3, 0.14], [-0.35, 0.15, 0.12]]) { c.beginPath(); c.arc(cx + dx * r, cx + dy * r, rr * r, 0, TAU); c.fill(); }
      });
      this.moonHalo = glowSprite(Math.round(mr * 9), '190,210,255', 0.08);
      this.oceanClouds = cloudSprite(W * 1.8, H * 0.3, '70,90,125', 0.45);
      this.glitter = Array.from({ length: 160 }, () => ({ u: Math.random(), v: Math.random(), p: Math.random() * TAU, s: rand(1.5, 4) }));
      this.haze = sprite(W, 60, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(120,150,190,0)'); g.addColorStop(0.6, 'rgba(120,150,190,0.2)'); g.addColorStop(1, 'rgba(120,150,190,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); });
    }
    // ---- reef (Sunny reef, the daytime look): sunlit water seen from below
    if (v === 'reef') this.buildReef();
    // ---- forest: three parallax tree lines with fog between, fireflies
    if (v === 'forest') {
      this.trees = [
        treeLine(W * 1.3, H * 0.5, '#0f2a22', 26, 0.35, 0.6, 3),
        treeLine(W * 1.3, H * 0.6, '#0a1d17', 34, 0.45, 0.8, 11),
        treeLine(W * 1.3, H * 0.75, '#040c09', 46, 0.6, 1.0, 29),
      ];
      this.fog = sprite(W * 1.5, H * 0.25, (c, w, h) => {
        for (let i = 0; i < 60; i++) { const x = rand(0, w), y = rand(h * 0.3, h * 0.8), r = rand(40, 120); const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(170,200,185,0.12)'); g.addColorStop(1, 'rgba(170,200,185,0)'); c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
      });
      // real fireflies are yellow-green (~560 nm)
      this.flyGlow = glowSprite(40, '205,255,110', 0.1);
      this.flies = Array.from({ length: 32 }, (_, i) => {
        const female = i % 7 === 0; // ~15% sit low in the grass and answer
        return { x: Math.random() * W, y: (female ? rand(0.86, 0.97) : rand(0.45, 0.88)) * H, z: Math.random(), ph: Math.random() * TAU, next: rand(0, 6), f: 0, dur: rand(0.4, 0.9), female, reply: -1 };
      });
      this.moonSmall = glowSprite(Math.round(m * 0.5), '220,235,210', 0.06);
    }
  }

  newDrop(anywhere) {
    const z = Math.random(); // 0 = the back of the close layer … 1 = right in front of you
    return { x: rand(-0.1, 1.1) * this.W, y: anywhere ? rand(-0.2, 1) * this.H : rand(-0.4, -0.1) * this.H, z, layer: z < 0.65 ? 0 : 1, v: 1500 + z * 1100, len: rand(0.55, 1.15), land: this.horizon + (0.2 + z * 0.8) * (this.H - this.horizon) };
  }

  newFlake(anywhere) {
    const z = Math.random() ** 1.4;
    const layer = z < 0.45 ? 0 : z < 0.75 ? 1 : z < 0.93 ? 2 : 3;
    return { x: Math.random() * this.W, y: anywhere ? Math.random() * this.H : -50, z, layer, v: 25 + z * 75, ph: Math.random() * TAU, sw: rand(10, 30) };
  }

  /** Draw one frame. opts: { reducedMotion } */
  frame(dt, now, opts = {}) {
    const { ctx, W, H } = this;
    if (!W || !this.ready) return;
    const still = opts.reducedMotion;
    if (!still) this.t += dt;
    const t = this.t;
    ctx.clearRect(0, 0, W, H);
    const v = this.vibe;
    const wind = fbm(this.noise, t * 0.15); // -1..1, slow gusts
    if (v === 'reef') { this.reef(dt, t, still); return; }
    if (v === 'rain' || v === 'rainfire') this.rain(dt, t, wind, still);
    else this.sky(t, v === 'snow' ? 0.3 : 1);
    if (v === 'ocean') this.ocean(t, still);
    if (v === 'forest') this.forest(dt, t, still);
    if (v === 'snow') this.snow(dt, t, wind, still);
    if (v === 'fire' || v === 'rainfire' || v === 'snow') this.fire(dt, t, still, v === 'snow' ? 0.45 : 1);
    for (const p of this.pulses || []) if (!p.done && this.t >= p.at) { this.flash = Math.max(this.flash, p.s); p.done = true; }
    this.flash = Math.max(0, this.flash * Math.exp(-dt * 5)); // ~400 ms decay after each stroke
  }

  sky(t, alpha) {
    const { ctx } = this;
    ctx.globalCompositeOperation = 'lighter';
    for (const s of this.stars) {
      const tw = (0.55 + 0.45 * Math.sin(t * s.s + s.p)) * alpha; // scintillation
      ctx.globalAlpha = tw * 0.9;
      const r = s.r * 3.2;
      ctx.drawImage(this.starGlow, s.x - r, s.y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  rain(dt, t, wind, still) {
    const { ctx, W, H } = this;
    const fl = Math.min(1, this.flash);
    // sky flash: the whole sky lights up, brightest around the strike
    if (fl > 0.01) {
      const g = ctx.createLinearGradient(0, 0, 0, this.horizon);
      g.addColorStop(0, `rgba(170,180,235,${fl * 0.4})`); g.addColorStop(1, `rgba(120,135,200,${fl * 0.22})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, this.horizon);
    }
    // storm clouds drifting; when lightning fires, they glow from inside around the strike
    const cw = this.clouds[0].width;
    const cx = -((t * 5) % (cw - W)), cx2 = -((t * 9 + cw * 0.3) % (cw - W));
    ctx.drawImage(this.clouds[0], cx, -H * 0.04);
    if (fl > 0.01) {
      const b = this.litBuf, bc = b.getContext('2d');
      bc.globalCompositeOperation = 'source-over';
      bc.clearRect(0, 0, b.width, b.height);
      bc.drawImage(this.litClouds, cx, -H * 0.04);
      bc.globalCompositeOperation = 'destination-in'; // keep only the part near the strike
      const r = W * (0.7 + fl * 0.6);
      bc.drawImage(this.flashGlow, this.flashX - r, this.flashY - r, r * 2, r * 2);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fl;
      ctx.drawImage(b, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(this.clouds[1], cx2, H * 0.06);
    if (this.bolt) this.drawBolt(dt);
    // the far horizon: hills and trees, black against a flash
    const hy = this.horizon;
    ctx.drawImage(this.hills, -((t * 1.5) % (this.hills.width - W)), hy - this.hills.height + 2);
    ctx.drawImage(this.treeRow, -((t * 2.5) % (this.treeRow.width - W)), hy - this.treeRow.height + 3);
    ctx.drawImage(this.ground, 0, hy);
    if (fl > 0.01) { // the wet ground mirrors the flash
      const g = ctx.createLinearGradient(0, hy, 0, H);
      g.addColorStop(0, `rgba(160,175,235,${fl * 0.28})`); g.addColorStop(1, `rgba(160,175,235,${fl * 0.06})`);
      ctx.fillStyle = g; ctx.fillRect(0, hy, W, H - hy);
    }
    ctx.drawImage(this.mist, 0, hy - H * 0.15);

    // wind slants the rain; gusts make it come in waves, heavier then lighter
    const slant = 0.08 + wind * 0.14;
    const swell = 0.7 + 0.3 * (0.5 + 0.5 * fbm(this.noise, t * 0.35 + 50));
    const lit = 1 + fl * 1.6; // rain sparkles in the flash
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.transform(1, 0, slant, 1, 0, 0); ctx.translate(-W / 2, -H / 2);
    for (const sh of this.sheets) {
      const ih = sh.img.height, oy = still ? 0 : (t * sh.v) % ih;
      ctx.globalAlpha = Math.min(1, sh.a * swell * lit);
      const x0 = -H * 0.3;
      ctx.drawImage(sh.img, x0, oy - ih);
      ctx.drawImage(sh.img, x0, oy);
    }
    ctx.restore();
    // close drops
    const ang = Math.atan(slant), ca = Math.cos(ang), sa = Math.sin(ang);
    for (const d of this.drops) {
      if (still) continue;
      d.y += d.v * dt;
      d.x += d.v * slant * dt;
      if (d.y > d.land) {
        if (this.splashes.length < 50) {
          // a ring spreading on the puddle, and a few droplets bouncing up
          this.splashes.push({ x: d.x, y: d.land, t: 0, s: 3 + d.z * 7 });
          const k = 1 + Math.round(d.z * 2);
          for (let i = 0; i < k && this.splashDots.length < 120; i++) this.splashDots.push({ x: d.x, y: d.land, vx: rand(-60, 60) * (0.5 + d.z), vy: rand(-170, -70) * (0.5 + d.z), t: 0, gy: d.land });
        }
        Object.assign(d, this.newDrop(false));
      }
    }
    for (let L = 0; L < 2; L++) {
      const sp = this.streaks[L];
      ctx.save();
      ctx.rotate(-ang);
      for (const d of this.drops) {
        if (d.layer !== L) continue;
        ctx.globalAlpha = Math.min(1, (0.18 + d.z * 0.3) * lit);
        const rx = d.x * ca - d.y * sa, ry = d.x * sa + d.y * ca;
        const sc = 0.8 + d.z * 0.4, h = sp.height * sc * d.len;
        ctx.drawImage(sp, rx - (sp.width * sc) / 2, ry - h, sp.width * sc, h);
      }
      ctx.restore();
    }
    // splashes
    ctx.lineWidth = 1;
    for (const s of this.splashes) {
      s.t += dt;
      const k = s.t / 0.45;
      ctx.globalAlpha = Math.max(0, 1 - k) * 0.35 * lit;
      ctx.strokeStyle = 'rgb(190,205,235)';
      ctx.beginPath(); ctx.ellipse(s.x, s.y, s.s * (0.3 + k * 1.4), s.s * 0.22 * (0.3 + k * 1.4), 0, 0, TAU); ctx.stroke();
    }
    this.splashes = this.splashes.filter((s) => s.t < 0.45);
    ctx.fillStyle = 'rgb(215,228,250)';
    for (const p of this.splashDots) {
      p.t += dt; p.vy += 900 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.globalAlpha = p.y > p.gy ? 0 : Math.max(0, 1 - p.t / 0.35) * 0.7;
      ctx.fillRect(p.x - 0.6, p.y - 0.6, 1.2, 1.2);
    }
    this.splashDots = this.splashDots.filter((p) => p.t < 0.35 && p.y <= p.gy + 1);
    ctx.globalAlpha = 1;
  }

  /** A real-looking bolt: a jagged main channel to the ground with forking branches. It
   *  flashes once per return stroke (the main channel re-lights; branches mostly don't). */
  makeBolt(x) {
    let s = Math.floor(Math.random() * 1e9) + 1;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const { W } = this;
    const y0 = this.H * rand(0.08, 0.16), y1 = this.horizon + 2;
    const main = channel(x, y0, x + (rnd() - 0.5) * W * 0.35, y1, 0.22, 7, rnd);
    const paths = [{ pts: main, w: 2.2, a: 1, main: true }];
    const fork = (from, depth, w, a) => {
      const n = depth === 0 ? 4 + Math.floor(rnd() * 4) : Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) {
        const k = Math.floor((0.05 + rnd() * 0.7) * (from.length - 1));
        const [ax, ay] = from[k];
        const dir = (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.7);
        const len = (y1 - ay) * (0.15 + rnd() * 0.4) * (depth ? 0.6 : 1);
        const pts = channel(ax, ay, ax + Math.sin(dir) * len, ay + Math.cos(dir) * len, 0.28, 5, rnd);
        paths.push({ pts, w, a });
        if (depth < 1) fork(pts, depth + 1, w * 0.6, a * 0.6);
      }
    };
    fork(main, 0, 1.1, 0.7);
    return { paths, glow: 1, age: 0, life: 0.75, x, end: main[main.length - 1] };
  }

  drawBolt(dt) {
    const { ctx } = this;
    const b = this.bolt;
    b.age += dt;
    if (b.age > b.life) { this.bolt = null; return; }
    // brightness follows the sky flash (each return stroke), with a dim channel between strokes
    const k = Math.min(1, this.flash * 1.2), first = Math.max(0, 1 - b.age / 0.18);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const p of b.paths) {
      const a = p.a * (p.main ? Math.max(0.12, k) : Math.max(first, k * 0.35));
      if (a < 0.02) continue;
      ctx.beginPath();
      ctx.moveTo(p.pts[0][0], p.pts[0][1]);
      for (let i = 1; i < p.pts.length; i++) ctx.lineTo(p.pts[i][0], p.pts[i][1]);
      // wide violet-blue halo → bright blue-white → white-hot core
      ctx.strokeStyle = `rgba(130,140,255,${a * 0.12})`; ctx.lineWidth = p.w * 9; ctx.stroke();
      ctx.strokeStyle = `rgba(185,200,255,${a * 0.35})`; ctx.lineWidth = p.w * 3.2; ctx.stroke();
      ctx.strokeStyle = `rgba(250,252,255,${Math.min(1, a * 1.2)})`; ctx.lineWidth = p.w; ctx.stroke();
    }
    // where it hits the ground
    const [ex, ey] = b.end, r = 60 * Math.max(0.2, k);
    ctx.globalAlpha = Math.max(0.15, k) * 0.8;
    ctx.drawImage(this.flashGlow, ex - r, ey - r * 0.6, r * 2, r * 1.2);
    ctx.restore();
  }

  fire(dt, t, still, scale) {
    const { ctx, W, H } = this;
    // hearth glow just below the screen, flickering with layered noise
    // flicker: noise octaves (~0.7, 2.3, 7 Hz) clamped to 0.75–1, plus the odd pop
    let f = 0.75 + 0.25 * (0.5 + 0.5 * (this.noise(t * 0.7 + 100) * 0.6 + this.noise(t * 2.3 + 200) * 0.3 + this.noise(t * 7 + 300) * 0.1));
    if (!still && Math.random() < dt * 0.25 * scale) {
      f = 1.15;
      for (let k = 0; k < 10; k++) this.embers.push({ x: W * rand(0.4, 0.6), y: H + 4, vx: rand(-80, 80), vy: rand(-320, -180), life: 0, max: rand(0.5, 1.2), r: rand(0.6, 1.2), ph: Math.random() * 100, spark: true });
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.33 * f * scale;
    const hs = this.hearth.width;
    ctx.drawImage(this.hearth, W / 2 - hs / 2, H - hs * 0.32, hs, hs * 0.75);
    // embers: spawn at the bottom, rise on hot air, cool as they climb
    if (!still && this.embers.length < 70 * scale && Math.random() < dt * 40 * scale) {
      this.embers.push({ x: W * rand(0.25, 0.75), y: H + 6, vx: rand(-15, 15), vy: rand(-140, -60), life: 0, max: rand(1.8, 4.2), r: rand(0.8, 2.2), ph: Math.random() * 100 });
    }
    for (const e of this.embers) {
      if (!still) {
        e.life += dt;
        e.vx += fbm(this.noise, e.ph + t * 1.7) * 90 * dt; // turbulence
        e.vy -= (e.spark ? 0 : 25) * dt * (1 - e.life / e.max); // hot air keeps lifting while it's hot
        e.vx *= 0.985; e.vy *= 0.985; // drag
        e.x += e.vx * dt; e.y += e.vy * dt;
      }
      const k = e.life / e.max; // 0 hot … 1 cold
      // temperature ramp: white-yellow → orange → deep red → gone
      const col = this.ramp[Math.min(this.ramp.length - 1, Math.floor(k * this.ramp.length))];
      const twinkle = 0.7 + 0.3 * Math.sin(t * 25 + e.ph);
      ctx.globalAlpha = Math.max(0, 1 - k) * twinkle * scale;
      const r = e.r * (1 - k * 0.5) * 5;
      ctx.drawImage(this.emberGlow, e.x - r, e.y - r, r * 2, r * 2);
      ctx.fillStyle = `rgb(${col})`;
      ctx.fillRect(e.x - e.r / 2, e.y - e.r / 2, e.r, e.r);
    }
    this.embers = this.embers.filter((e) => e.life < e.max && e.y > -10);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  snow(dt, t, wind, still) {
    const { ctx, W, H } = this;
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.snowClouds, -((t * 4) % (W * 0.6)), -H * 0.08);
    ctx.globalAlpha = 1;
    // far → near so the big blurry flakes pass in front
    this.flakes.sort((a, b) => a.z - b.z);
    for (const f of this.flakes) {
      if (!still) {
        f.y += f.v * dt;
        f.x += (Math.sin(t * 0.9 + f.ph) * f.sw + wind * 60 * (0.4 + f.z)) * dt; // sway + gusts
        if (f.y > H + 30) Object.assign(f, this.newFlake(false));
        if (f.x > W + 30) f.x = -30; else if (f.x < -30) f.x = W + 30;
      }
      const sp = this.flakeSprites[f.layer];
      const s = sp.width * (0.7 + f.z * 0.6);
      ctx.globalAlpha = f.layer === 3 ? 0.45 : 0.5 + f.z * 0.5;
      ctx.drawImage(sp, f.x - s / 2, f.y - s / 2, s, s);
    }
    for (const b of this.bokeh) {
      if (!still) {
        b.y += b.v * dt;
        b.x += (wind * 160 + Math.sin(t * 0.8 + b.ph) * 30) * dt;
        if (b.y > H + 60) { b.y = -60; b.x = Math.random() * W; }
        if (b.x > W + 60) b.x = -60; else if (b.x < -60) b.x = W + 60;
      }
      ctx.globalAlpha = b.a;
      ctx.drawImage(this.bokehSprite, b.x - b.s / 2, b.y - b.s / 2, b.s, b.s);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(this.drift, 0, H * 0.86);
  }

  ocean(t, still) {
    const { ctx, W, H } = this;
    const mx = W * 0.7, my = H * 0.17;
    ctx.globalCompositeOperation = 'lighter';
    const hs = this.moonHalo.width;
    ctx.drawImage(this.moonHalo, mx - hs / 2, my - hs / 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.moon, mx - this.moon.width / 2, my - this.moon.height / 2);
    // thin clouds drifting across the moon
    ctx.globalAlpha = 0.85;
    ctx.drawImage(this.oceanClouds, ((t * 7) % (W * 1.8)) - W * 0.9, H * 0.06);
    ctx.globalAlpha = 1;
    const horizon = H * 0.56;
    // horizon haze
    ctx.drawImage(this.haze, 0, horizon - 36);
    // swells: farther = flatter, darker, slower (perspective)
    for (let k = 0; k < 6; k++) {
      const depth = k / 5; // 0 far … 1 near
      const base = horizon + Math.pow(depth, 1.6) * (H - horizon) * 0.95;
      const amp = 2 + depth * 14, len = 60 + depth * 220, sp = 0.25 + depth * 0.6;
      ctx.fillStyle = `rgb(${8 + depth * 10},${30 + depth * 24},${52 + depth * 34})`;
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W + 10; x += 10) {
        const ph = x / len + (still ? 0 : t * sp) + k * 1.7;
        // sharper crests, flatter troughs – like a Gerstner/trochoid wave
        ctx.lineTo(x, base - amp * (Math.sin(ph) + 0.35 * Math.sin(ph * 2 + 1.2)));
      }
      ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
    }
    // the moon's glitter path: sparkles that flash on and off as swells tilt
    ctx.globalCompositeOperation = 'lighter';
    for (const g of this.glitter) {
      const d = g.v; // 0 horizon … 1 near
      const y = horizon + Math.pow(d, 1.5) * (H - horizon);
      const spread = 8 + d * W * 0.22;
      const x = mx + (g.u - 0.5) * 2 * spread * (0.6 + 0.4 * Math.sin(t * 0.7 + g.p));
      // a glint only flashes where the local swell slope tilts toward you
      const slope = Math.cos(x / (60 + d * 220) + t * (0.25 + d * 0.6) + g.p);
      const gauss = Math.exp(-(((x - mx) / spread) ** 2) * 1.5);
      const on = Math.max(0, slope) ** 5 * gauss * (0.6 + 0.4 * Math.sin(t * g.s + g.p));
      if (on < 0.05) continue;
      ctx.globalAlpha = on * (0.9 - d * 0.3);
      const w = 2 + d * 8;
      ctx.fillStyle = 'rgb(245,245,225)';
      ctx.fillRect(x - w / 2, y, w, 1 + d * 1.5);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  forest(dt, t, still) {
    const { ctx, W, H } = this;
    // a small moon low in the trees
    ctx.globalCompositeOperation = 'lighter';
    const ms = this.moonSmall.width;
    ctx.drawImage(this.moonSmall, W * 0.25 - ms / 2, H * 0.2 - ms / 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#e9efdc';
    ctx.beginPath(); ctx.arc(W * 0.25, H * 0.2, Math.min(W, H) * 0.035, 0, TAU); ctx.fill();
    // parallax layers with fog drifting between them
    const layers = [[this.trees[0], H * 0.38, 3], [this.trees[1], H * 0.42, 6], [this.trees[2], H * 0.3, 11]];
    layers.forEach(([img, y, speed], i) => {
      const x = -((t * speed) % (img.width - W));
      ctx.drawImage(img, x, y);
      if (i < 2) { ctx.globalAlpha = 0.9; ctx.drawImage(this.fog, -((t * (speed + 4)) % (this.fog.width - W)), y + img.height * 0.55); ctx.globalAlpha = 1; }
    });
    // fireflies (Photinus pyralis): males flash every ~5–7 s and lift in a "J" while lit;
    // females answer from the grass 1–2 s later. Dark in between – no constant glow.
    ctx.globalCompositeOperation = 'lighter';
    for (const f of this.flies) {
      if (!still) {
        if (!f.female) {
          f.x += Math.sin(t * 0.3 + f.ph) * 10 * dt;
          f.y += (Math.cos(t * 0.23 + f.ph * 1.3) * 7 - (f.f > 0 ? 28 : 0)) * dt; // the J-lift
          if (f.y < H * 0.4) f.y = H * 0.4;
          f.next -= dt;
          if (f.next <= 0) {
            f.f = f.dur; f.next = rand(5, 7);
            // a nearby female may answer
            for (const q of this.flies) if (q.female && q.reply < 0 && Math.abs(q.x - f.x) < W * 0.3 && Math.random() < 0.5) q.reply = rand(1, 2);
          }
        } else if (f.reply >= 0) {
          f.reply -= dt;
          if (f.reply < 0) f.f = 0.5;
        }
        f.f = Math.max(0, f.f - dt);
      }
      const dur = f.female ? 0.5 : f.dur;
      const k = 1 - f.f / dur; // 0 → 1 through the flash
      // ~100 ms rise, hold, ~300 ms decay
      let b = f.f <= 0 ? 0 : k < 0.15 ? k / 0.15 : k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
      if (still) b = f.female ? 0 : 0.5;
      if (b < 0.02) continue;
      const sz = (f.female ? 14 : 18) + f.z * 26;
      ctx.globalAlpha = b * (0.55 + f.z * 0.45);
      ctx.drawImage(this.flyGlow, f.x - sz / 2, f.y - sz / 2, sz, sz);
      ctx.globalAlpha = b;
      ctx.fillStyle = '#f4ffb0'; // hot core
      ctx.fillRect(f.x - 1, f.y - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------ reef (daytime)
  buildReef() {
    const { W, H } = this;
    const m = Math.min(W, H);
    // caustics: a seamless tile of thin bright lines (the light network that waves focus
    // onto everything underwater). Two copies drift past each other, so the lines
    // shimmer and re-form like the real thing.
    const T = 256;
    this.caustic = sprite(T, T, (c) => {
      const img = c.createImageData(T, T), d = img.data, k = TAU / T;
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        const a = Math.sin(x * k * 2 + Math.sin(y * k * 3) * 1.6) + Math.sin(y * k * 2 + Math.sin(x * k * 3 + 1.3) * 1.6) + 0.6 * Math.sin((x + y) * k * 3 + Math.sin((x - y) * k * 2) * 1.2);
        const v = Math.pow(Math.max(0, 1 - Math.abs(a) * 0.9), 7);
        const i = (y * T + x) * 4;
        d[i] = 225; d[i + 1] = 250; d[i + 2] = 255; d[i + 3] = Math.round(v * 255);
      }
      c.putImageData(img, 0, 0);
    });
    // the sun seen through the surface, and the bright band of the surface itself
    this.sunGlow = glowSprite(Math.round(m * 1.3), '255,250,215', 0.04);
    this.sunCore = glowSprite(Math.round(m * 0.32), '255,255,240', 0.25);
    this.surface = sprite(W, H * 0.2, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(210,248,255,0.55)'); g.addColorStop(0.35, 'rgba(160,230,255,0.18)'); g.addColorStop(1, 'rgba(160,230,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    });
    // god rays: long soft wedges fanning down from the sun
    const rl = H * 1.15;
    this.rayImg = sprite(120, rl, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(255,255,235,0.55)'); g.addColorStop(0.45, 'rgba(230,250,255,0.18)'); g.addColorStop(1, 'rgba(230,250,255,0)');
      c.fillStyle = g;
      c.beginPath(); c.moveTo(w * 0.42, 0); c.lineTo(w * 0.58, 0); c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
      // soften the sides
      const s2 = c.createLinearGradient(0, 0, w, 0);
      s2.addColorStop(0, 'rgba(0,0,0,1)'); s2.addColorStop(0.3, 'rgba(0,0,0,0)'); s2.addColorStop(0.7, 'rgba(0,0,0,0)'); s2.addColorStop(1, 'rgba(0,0,0,1)');
      c.globalCompositeOperation = 'destination-out'; c.fillStyle = s2; c.fillRect(0, 0, w, h);
    });
    // caustic light is drawn into small buffers first, then faded at the edges
    this.surfBuf = sprite(W, H * 0.2, () => {});
    this.floorBuf = sprite(W, H - H * 0.86 + 2, () => {});
    this.rays = Array.from({ length: 9 }, (_, i) => ({ a: -0.55 + i * 0.14 + rand(-0.04, 0.04), w: rand(0.5, 1.4), ph: rand(0, 50), s: rand(0.3, 0.7) }));
    // the reef: two silhouette layers fading into the blue haze (aerial perspective)
    const reefStrip = (h, color, seed, branchy) => sprite(W * 1.4, h, (c, w, hh) => {
      let r = seed; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
      c.fillStyle = color; c.strokeStyle = color; c.lineCap = 'round';
      c.beginPath(); c.moveTo(0, hh);
      for (let x = 0; x <= w; x += 6) c.lineTo(x, hh * (0.55 + 0.12 * Math.sin(x / 90 + seed) + 0.06 * Math.sin(x / 23 + seed * 2)));
      c.lineTo(w, hh); c.closePath(); c.fill();
      // boulders, brain coral domes, sea fans and branching coral on top
      for (let i = 0; i < w / 40; i++) {
        const x = rnd() * w, base = hh * (0.55 + 0.12 * Math.sin(x / 90 + seed) + 0.06 * Math.sin(x / 23 + seed * 2)) + 4;
        const kind = rnd();
        if (kind < 0.35) { c.beginPath(); c.ellipse(x, base, 14 + rnd() * 30, 10 + rnd() * 22, 0, Math.PI, 0); c.fill(); }
        else if (kind < 0.6 && branchy) {
          const branch = (x0, y0, a, len, d) => { const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len; c.lineWidth = Math.max(1.5, d * 2.2); c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); if (d > 0) { branch(x1, y1, a - 0.4 - rnd() * 0.3, len * 0.72, d - 1); branch(x1, y1, a + 0.4 + rnd() * 0.3, len * 0.72, d - 1); } };
          branch(x, base, -Math.PI / 2 + rand(-0.2, 0.2), 14 + rnd() * 18, 3);
        } else if (kind < 0.8) { // sea fan
          c.save(); c.globalAlpha = 0.85; c.beginPath(); c.moveTo(x, base);
          const fr = 16 + rnd() * 26; c.ellipse(x, base - fr * 0.9, fr * 0.8, fr, 0, 0, TAU); c.fill(); c.restore();
        } else { // tube sponges
          for (let k = 0; k < 3; k++) { c.lineWidth = 6 + rnd() * 5; const hgt = 14 + rnd() * 34; c.beginPath(); c.moveTo(x + k * 9, base); c.lineTo(x + k * 9 + rand(-3, 3), base - hgt); c.stroke(); }
        }
      }
    });
    this.reefFar = reefStrip(H * 0.2, 'rgba(30,95,160,0.55)', 5, false);
    this.reefNear = reefStrip(H * 0.24, 'rgba(10,45,95,0.78)', 23, true);
    // the sandy floor in front, lit by caustics
    this.floorY = H * 0.86;
    this.floor = sprite(W, H - this.floorY + 2, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(120,190,215,0.0)'); g.addColorStop(0.25, 'rgba(150,200,205,0.55)'); g.addColorStop(1, 'rgba(110,160,180,0.8)');
      c.fillStyle = g; c.beginPath(); c.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) c.lineTo(x, h * 0.2 + Math.sin(x / 80) * h * 0.08 + Math.sin(x / 31) * h * 0.03);
      c.lineTo(w, h); c.closePath(); c.fill();
    });
    // kelp fronds rooted at the edges, swaying in the surge
    this.kelp = Array.from({ length: 7 }, (_, i) => {
      const left = i % 2 === 0;
      return { x: left ? rand(-0.02, 0.22) * W : rand(0.78, 1.02) * W, h: rand(0.35, 0.62) * H, w: rand(7, 13), ph: rand(0, TAU), z: rand(0.3, 1) };
    });
    // drifting particles (plankton and silt): near ones big and out of focus
    this.motes = Array.from({ length: Math.round((W * H) / 9000) }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random() ** 1.6, ph: Math.random() * TAU }));
    this.moteImg = glowSprite(32, '235,250,255', 0.25);
    // a school of fish: they follow a slowly wandering leader point, each with its own offset
    this.school = Array.from({ length: Math.min(46, Math.round(W / 9)) }, () => ({ ox: rand(-1, 1), oy: rand(-1, 1), ph: rand(0, TAU), s: rand(0.8, 1.2), x: W / 2, y: H / 2, a: 0, glint: 0 }));
    // bubble streams from the reef
    this.vents = [rand(0.12, 0.3) * W, rand(0.55, 0.9) * W];
    this.bubbles = [];
    this.bubbleImg = sprite(32, 32, (c, w) => {
      const cx = w / 2, r = w / 2 - 1;
      const g = c.createRadialGradient(cx, cx, r * 0.55, cx, cx, r);
      g.addColorStop(0, 'rgba(255,255,255,0.05)'); g.addColorStop(0.85, 'rgba(230,250,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.beginPath(); c.arc(cx, cx, r, 0, TAU); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.ellipse(cx - r * 0.35, cx - r * 0.4, r * 0.22, r * 0.14, -0.6, 0, TAU); c.fill();
    });
    // a manta ray that glides across now and then
    this.manta = { t: rand(4, 12), x: 0, y: 0, dir: 1 };
  }

  reef(dt, t, still) {
    const { ctx, W, H } = this;
    const n = this.noise;
    const sx = W * 0.62, sy = -H * 0.04; // where the sun sits above the surface
    // ---- the surface from below: bright band, rippling caustic light, the sun
    ctx.drawImage(this.surface, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const T = this.caustic.width;
    this.causticInto(this.surfBuf, t, 1.6, 0.5, [11, -4, -14, 6], 'down');
    ctx.globalAlpha = 0.5;
    ctx.drawImage(this.surfBuf, 0, 0);
    const pulse = 0.85 + 0.15 * fbm(n, t * 0.6 + 40);
    ctx.globalAlpha = 0.75 * pulse;
    const g = this.sunGlow.width;
    ctx.drawImage(this.sunGlow, sx - g / 2, sy - g / 2);
    ctx.globalAlpha = 0.9;
    const c2 = this.sunCore.width * (1 + 0.06 * n(t * 1.7));
    ctx.drawImage(this.sunCore, sx - c2 / 2, sy - c2 / 2, c2, c2);
    // ---- god rays: each flickers as waves above focus and scatter the light
    for (const r of this.rays) {
      const f = Math.max(0, 0.35 + 0.65 * fbm(n, t * r.s + r.ph));
      ctx.globalAlpha = f * 0.55;
      ctx.save();
      ctx.translate(sx + Math.sin(t * 0.15 + r.ph) * 12, sy);
      ctx.rotate(r.a + Math.sin(t * 0.08 + r.ph) * 0.03);
      ctx.drawImage(this.rayImg, -60 * r.w, 0, 120 * r.w, this.rayImg.height);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // ---- the far reef, then the manta passing between the reef layers
    const drift = still ? 0 : t;
    ctx.drawImage(this.reefFar, -((drift * 2) % (this.reefFar.width - W)), H - this.reefFar.height - H * 0.07);
    this.drawManta(dt, t, still);
    // ---- the school of fish
    this.drawSchool(dt, t, still);
    // ---- near reef, sand and the caustic light dancing on the floor
    ctx.drawImage(this.reefNear, -((drift * 4) % (this.reefNear.width - W)), H - this.reefNear.height - H * 0.02);
    ctx.drawImage(this.floor, 0, this.floorY);
    ctx.globalCompositeOperation = 'lighter';
    this.causticInto(this.floorBuf, t, 1.3, 0.45, [-7, 5, 9, 3], 'up');
    ctx.globalAlpha = 0.42;
    ctx.drawImage(this.floorBuf, 0, this.floorY);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // ---- kelp swaying in the surge (the surge is one slow wave for all fronds)
    const surge = still ? 0 : Math.sin(t * 0.45) * 0.6 + fbm(n, t * 0.2 + 9) * 0.4;
    ctx.lineCap = 'round';
    for (const k of this.kelp) {
      const base = H + 10;
      // the stipe: a gently S-curved stem whose tip lags behind the surge
      const pts = [];
      for (let j = 0; j <= 12; j++) {
        const u = j / 12;
        const sway = (surge * 0.13 * u * u + Math.sin(t * 0.9 + k.ph - u * 2) * 0.035 * u) * k.h;
        pts.push([k.x + sway + Math.sin(u * 5 + k.ph) * k.w * 0.8, base - k.h * u]);
      }
      // farther kelp is bluer and fainter (light scatters in the water between)
      const z = k.z, r = Math.round(40 + 90 * z), g = Math.round(95 + 55 * z), bl = Math.round(120 - 70 * z);
      const col = `rgba(${r},${g},${bl},${0.5 + z * 0.4})`;
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineWidth = 2.5 + z * 2;
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
      for (let j = 1; j < pts.length; j++) ctx.lineTo(pts[j][0], pts[j][1]);
      ctx.stroke();
      // long ruffled blades on alternating sides, each pointing up and drooping with the flow
      const L = k.w * 3.4 * (0.7 + z * 0.5);
      for (let j = 1; j < 12; j++) {
        const [x, y] = pts[j], side = j % 2 ? 1 : -1;
        const flutter = Math.sin(t * 1.6 + k.ph + j) * 0.18 + surge * 0.25;
        const ang = -Math.PI / 2 + side * (0.75 - j * 0.02) + flutter;
        const ex = x + Math.cos(ang) * L, ey = y + Math.sin(ang) * L;
        const nx = -Math.sin(ang) * L * 0.22, ny = Math.cos(ang) * L * 0.22;
        ctx.beginPath(); ctx.moveTo(x, y);
        ctx.quadraticCurveTo((x + ex) / 2 + nx, (y + ey) / 2 + ny, ex, ey);
        ctx.quadraticCurveTo((x + ex) / 2 - nx * 0.4, (y + ey) / 2 - ny * 0.4, x, y);
        ctx.fill();
      }
      // the gas bladders that hold the blades up
      ctx.globalAlpha = 0.7;
      for (let j = 2; j < 12; j += 2) { ctx.beginPath(); ctx.arc(pts[j][0], pts[j][1], 1.8 + z * 1.5, 0, TAU); ctx.fill(); }
      ctx.globalAlpha = 1;
    }

    // ---- bubbles: rise, wobble and grow as the pressure drops
    if (!still && Math.random() < dt * 3) {
      const vx = this.vents[Math.floor(Math.random() * this.vents.length)];
      this.bubbles.push({ x: vx + rand(-6, 6), y: H * 0.9, r: rand(2, 5), ph: rand(0, TAU) });
    }
    for (const b of this.bubbles) {
      if (!still) { b.y -= (40 + b.r * 14) * dt; b.r += dt * 0.35; b.x += Math.sin(t * 5 + b.ph) * 18 * dt; }
      const s = b.r * 2;
      ctx.globalAlpha = Math.min(1, (b.y / H) * 3);
      ctx.drawImage(this.bubbleImg, b.x - s / 2, b.y - s / 2, s, s);
    }
    this.bubbles = this.bubbles.filter((b) => b.y > -10);
    ctx.globalAlpha = 1;

    // ---- drifting motes, lit by the sun from above
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.motes) {
      if (!still) {
        p.x += (Math.sin(t * 0.3 + p.ph) * 4 + surge * 6) * (0.3 + p.z) * dt;
        p.y += (Math.cos(t * 0.25 + p.ph) * 3 + 2) * (0.3 + p.z) * dt;
        if (p.y > H + 20) p.y = -20; if (p.x > W + 20) p.x = -20; if (p.x < -20) p.x = W + 20;
      }
      const size = 2 + p.z * p.z * 22;
      const light = 1 - p.y / H * 0.6;
      ctx.globalAlpha = (p.z > 0.8 ? 0.22 : 0.55) * light * (0.7 + 0.3 * Math.sin(t * 1.3 + p.ph));
      ctx.drawImage(this.moteImg, p.x - size / 2, p.y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Two caustic layers drifting past each other into buf, faded toward one edge. */
  causticInto(buf, t, sx, sy, [vx1, vy1, vx2, vy2], fade) {
    const c = buf.getContext('2d'), w = buf.width, h = buf.height, T = this.caustic.width;
    const tw = T * sx, th = T * sy;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    for (const [vx, vy] of [[vx1, vy1], [vx2, vy2]]) {
      const ox = (((t * vx) % tw) + tw) % tw, oy = (((t * vy) % th) + th) % th;
      for (let x = -ox; x < w; x += tw) for (let y = -oy; y < h; y += th) c.drawImage(this.caustic, x, y, tw, th);
    }
    // fade the band out so it melts into the water
    c.globalCompositeOperation = 'destination-in';
    const g = c.createLinearGradient(0, 0, 0, h);
    if (fade === 'down') { g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.45, 'rgba(0,0,0,0.6)'); g.addColorStop(1, 'rgba(0,0,0,0)'); }
    else { g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.35, 'rgba(0,0,0,0.7)'); g.addColorStop(1, 'rgba(0,0,0,1)'); }
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
  }

  drawSchool(dt, t, still) {
    const { ctx, W, H } = this;
    const n = this.noise;
    // the leader wanders on a slow, irregular loop through the open water
    const lx = W * (0.5 + 0.42 * n(t * 0.05 + 3)), ly = H * (0.48 + 0.16 * n(t * 0.04 + 70));
    const spread = Math.min(W, H) * 0.16;
    for (const f of this.school) {
      const tx = lx + f.ox * spread * (1 + 0.3 * Math.sin(t * 0.3 + f.ph)), ty = ly + f.oy * spread * 0.45;
      const px = f.x, py = f.y;
      if (!still) { const k = 1 - Math.exp(-dt * 1.4 * f.s); f.x += (tx - f.x) * k; f.y += (ty - f.y) * k; }
      else { f.x = tx; f.y = ty; }
      const vx = f.x - px, vy = f.y - py;
      if (Math.abs(vx) + Math.abs(vy) > 0.02) {
        const a = Math.atan2(vy, vx);
        let da = a - f.a; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
        f.glint = Math.min(1, f.glint * 0.92 + Math.abs(da) * 2); // a turn flashes the flank at the sun
        f.a += da * Math.min(1, dt * 6);
      }
      const len = 9 * f.s, tail = Math.sin(t * 12 + f.ph) * 0.35;
      ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.a);
      ctx.fillStyle = 'rgba(14,55,105,0.75)';
      ctx.beginPath(); ctx.ellipse(0, 0, len, len * 0.32, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-len * 0.8, 0); ctx.lineTo(-len * 1.5, -len * 0.4 + tail * len * 0.3); ctx.lineTo(-len * 1.5, len * 0.4 + tail * len * 0.3); ctx.closePath(); ctx.fill();
      if (f.glint > 0.05) { ctx.fillStyle = `rgba(230,248,255,${Math.min(0.9, f.glint)})`; ctx.beginPath(); ctx.ellipse(0, -len * 0.05, len * 0.8, len * 0.2, 0, 0, TAU); ctx.fill(); }
      ctx.restore();
    }
  }

  drawManta(dt, t, still) {
    const { ctx, W, H } = this;
    const m = this.manta;
    if (still) return;
    if (m.t > 0) { m.t -= dt; if (m.t <= 0) { m.dir = Math.random() < 0.5 ? 1 : -1; m.x = m.dir > 0 ? -160 : W + 160; m.y = H * rand(0.25, 0.6); m.s = rand(0.7, 1.1); } return; }
    m.x += m.dir * 34 * dt; m.y += Math.sin(t * 0.4) * 6 * dt;
    if (m.x < -200 || m.x > W + 200) { m.t = rand(18, 35); return; }
    const s = Math.min(W, H) * 0.16 * m.s, flap = Math.sin(t * 1.3) * 0.28;
    ctx.save(); ctx.translate(m.x, m.y); ctx.scale(m.dir, 1);
    ctx.fillStyle = 'rgba(20,70,125,0.45)';
    ctx.beginPath();
    ctx.moveTo(s * 0.55, 0);
    ctx.quadraticCurveTo(s * 0.2, -s * 0.15, -s * 0.05, -s * (0.85 + flap)); // left wing tip
    ctx.quadraticCurveTo(-s * 0.15, -s * 0.2, -s * 0.45, 0);
    ctx.quadraticCurveTo(-s * 0.15, s * 0.2, -s * 0.05, s * (0.85 + flap));
    ctx.quadraticCurveTo(s * 0.2, s * 0.15, s * 0.55, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,70,125,0.45)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-s * 0.45, 0); ctx.lineTo(-s * 1.1, Math.sin(t * 2) * 4); ctx.stroke();
    ctx.restore();
  }
}
