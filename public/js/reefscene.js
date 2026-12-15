// The illustrated reef behind the Shell Swap board: sunlight rays, a sandy
// seafloor, coral, swaying kelp and a few fish. It's an SVG built from code
// (nothing to download), tinted per world, and animated with CSS so it costs
// nothing per frame. Reduce motion stops the animations (see style.css).

export const SCENES = [
  // Sunny Shallows, Coral Gardens, Kelp Forest, Shipwreck Bay, Moonlit Lagoon, Abyss Trench
  { coral: ['#ff7aa8', '#ffa24c', '#b67cff'], kelp: 3, sand: ['#ffe7a8', '#f2c46d'], rays: 0.34 },
  { coral: ['#ff5e9c', '#ff8fd0', '#ffb347', '#c86bff'], kelp: 2, sand: ['#ffe1c4', '#f0b28a'], rays: 0.3 },
  { coral: ['#ffb347', '#ff7aa8'], kelp: 7, sand: ['#e8e0a0', '#b8b060'], rays: 0.26 },
  { coral: ['#ff8a5c', '#ffcf5c'], kelp: 3, sand: ['#f0d2a0', '#c99a62'], rays: 0.22, ship: true },
  { coral: ['#9fb4ff', '#d49bff', '#7fe0ff'], kelp: 3, sand: ['#c9cfe8', '#8f97c4'], rays: 0.16, moon: true },
  { coral: ['#7f6bff', '#3fd0ff'], kelp: 2, sand: ['#4a5694', '#2a3166'], rays: 0.06, glow: true },
];

// small seeded random so a level always gets the same scene
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const W = 400, H = 800;

/** One coral: 0 branching, 1 fan, 2 brain. `r` is the scene's seeded random. */
export function coralShape(r, x, base, color, kind, size) {
  if (kind === 0) { // branching coral
    const b = [];
    const branch = (x0, y0, a, len, depth) => {
      const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len;
      b.push(`M${x0.toFixed(1)} ${y0.toFixed(1)} L${x1.toFixed(1)} ${y1.toFixed(1)}`);
      if (depth > 0) { branch(x1, y1, a - 0.45 - r() * 0.2, len * 0.72, depth - 1); branch(x1, y1, a + 0.45 + r() * 0.2, len * 0.72, depth - 1); }
    };
    branch(x, base, -Math.PI / 2, 34 * size, 3);
    return `<path d="${b.join(' ')}" stroke="${color}" stroke-width="${9 * size}" stroke-linecap="round" fill="none"/>`;
  }
  if (kind === 1) { // fan coral
    const rad = 46 * size, lines = [];
    for (let k = 0; k <= 8; k++) { const a = Math.PI + (k / 8) * Math.PI; lines.push(`M${x} ${base} L${(x + Math.cos(a) * rad).toFixed(1)} ${(base + Math.sin(a) * rad).toFixed(1)}`); }
    return `<g><path d="M${x - rad} ${base} A ${rad} ${rad} 0 0 1 ${x + rad} ${base} Z" fill="${color}" opacity="0.85"/><path d="${lines.join(' ')}" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2"/></g>`;
  }
  // brain / bubble coral
  const rad = 22 * size;
  return `<g><circle cx="${x}" cy="${base - rad * 0.7}" r="${rad}" fill="${color}"/><circle cx="${x - rad * 0.3}" cy="${base - rad}" r="${rad * 0.35}" fill="#ffffff" opacity="0.25"/><circle cx="${x + rad * 0.9}" cy="${base - rad * 0.3}" r="${rad * 0.55}" fill="${color}" opacity="0.9"/></g>`;
}

/** SVG markup for the scene. `water` is the world's [top, bottom] colour pair. */
export function reefSceneSVG({ world = 0, water = ['#7fd4f5', '#2a8fd6'], seed = 1 } = {}) {
  const sc = SCENES[world % SCENES.length];
  const r = rng(seed * 31 + world * 7 + 3);
  const parts = [];
  // gradient ids unique to this scene, so two scenes on one page never share colours
  const id = `rs${world}x${seed}x${Math.floor(r() * 1e6)}`;
  const defs = `<defs>
    <linearGradient id="${id}-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${water[0]}"/><stop offset="0.65" stop-color="${water[1]}"/><stop offset="1" stop-color="${water[1]}"/></linearGradient>
    <radialGradient id="${id}-surface" cx="0.5" cy="0" r="0.8"><stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="${sc.rays}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>
    <linearGradient id="${id}-sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sc.sand[0]}"/><stop offset="1" stop-color="${sc.sand[1]}"/></linearGradient>
    <linearGradient id="${id}-far" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${water[1]}" stop-opacity="0.0"/><stop offset="1" stop-color="#000a24" stop-opacity="0.35"/></linearGradient>
  </defs>`;
  parts.push(`<rect width="${W}" height="${H}" fill="url(#${id}-water)"/>`);
  parts.push(`<rect width="${W}" height="${H * 0.45}" fill="url(#${id}-surface)"/>`);
  if (sc.moon) parts.push(`<circle cx="${W * 0.78}" cy="70" r="46" fill="#fffbe6" opacity="0.5"/><circle cx="${W * 0.78}" cy="70" r="90" fill="#fffbe6" opacity="0.12"/>`);

  // sunlight rays from the surface, gently swaying
  for (let i = 0; i < 6; i++) {
    const x = 20 + i * 70 + r() * 30, w = 26 + r() * 40, lean = 60 + r() * 80;
    parts.push(`<polygon class="rs-ray" style="animation-delay:${(-r() * 8).toFixed(1)}s" points="${x},-10 ${x + w},-10 ${x + w + lean},${H * 0.75} ${x + lean - w * 0.6},${H * 0.75}" fill="url(#${id}-ray)"/>`);
  }

  // distant reef hills
  parts.push(`<path d="M0 ${H * 0.72} C 60 ${H * 0.62}, 120 ${H * 0.66}, 170 ${H * 0.69} S 300 ${H * 0.6}, ${W} ${H * 0.68} L ${W} ${H} L 0 ${H} Z" fill="${water[1]}" opacity="0.55"/>`);
  parts.push(`<rect y="${H * 0.55}" width="${W}" height="${H * 0.45}" fill="url(#${id}-far)"/>`);

  // sunken ship silhouette
  if (sc.ship) parts.push(`<g opacity="0.45" fill="#3a2414"><path d="M220 ${H * 0.8} l150 -12 l-14 46 l-120 8 z"/><rect x="290" y="${H * 0.69}" width="7" height="${H * 0.1}" transform="rotate(12 290 ${H * 0.75})"/><path d="M300 ${H * 0.7} l34 22 l-34 6 z" fill="#5a3a22"/></g>`);

  // kelp: tall wavy fronds that sway from their base
  for (let i = 0; i < sc.kelp; i++) {
    const left = i % 2 === 0;
    const x = left ? 8 + r() * 70 : W - 8 - r() * 70, h = 180 + r() * 220, base = H * 0.9;
    const c = ['#2fa35f', '#3cc47a', '#238a52'][i % 3];
    const d = `M${x} ${base} C ${x - 30} ${base - h * 0.3}, ${x + 30} ${base - h * 0.55}, ${x - 6} ${base - h * 0.8} S ${x + 12} ${base - h}, ${x + 4} ${base - h}`;
    parts.push(`<path class="rs-kelp" style="transform-origin:${x}px ${base}px;animation-delay:${(-r() * 5).toFixed(1)}s" d="${d}" stroke="${c}" stroke-width="${10 + r() * 6}" stroke-linecap="round" fill="none"/>`);
  }

  // the seafloor: two sandy dunes with a few pebbles and shells
  parts.push(`<path d="M0 ${H * 0.86} C 90 ${H * 0.8}, 170 ${H * 0.88}, 250 ${H * 0.84} S ${W - 40} ${H * 0.8}, ${W} ${H * 0.85} L ${W} ${H} L 0 ${H} Z" fill="url(#${id}-sand)"/>`);
  parts.push(`<path d="M0 ${H * 0.93} C 120 ${H * 0.89}, 260 ${H * 0.95}, ${W} ${H * 0.91} L ${W} ${H} L 0 ${H} Z" fill="${sc.sand[1]}" opacity="0.6"/>`);
  for (let i = 0; i < 10; i++) {
    const x = r() * W, y = H * (0.88 + r() * 0.1);
    parts.push(r() < 0.6
      ? `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${(3 + r() * 5).toFixed(1)}" ry="${(2 + r() * 3).toFixed(1)}" fill="#ffffff" opacity="0.35"/>`
      : `<path d="M${x.toFixed(0)} ${y.toFixed(0)} a8 8 0 0 1 16 0 z" fill="#fff3e0" opacity="0.8"/>`);
  }

  // coral clusters on both sides (the middle is behind the board)
  const coral = (x, base, color, kind, size) => coralShape(r, x, base, color, kind, size);
  const spots = [[30, 0.9], [95, 0.92], [W - 35, 0.9], [W - 100, 0.93], [160, 0.95], [W - 165, 0.96]];
  spots.forEach(([x, y], i) => parts.push(coral(x, H * y, sc.coral[i % sc.coral.length], (i + world) % 3, 0.6 + r() * 0.35)));

  // little fish crossing the water
  for (let i = 0; i < 3; i++) {
    const y = H * (0.18 + r() * 0.4), s = 0.7 + r() * 0.6, c = ['#ffd45e', '#ff8a65', '#7fe0ff'][i];
    parts.push(`<g class="rs-fish" style="animation-duration:${(18 + r() * 14).toFixed(0)}s;animation-delay:${(-r() * 20).toFixed(1)}s"><g transform="translate(0 ${y.toFixed(0)}) scale(${s.toFixed(2)})"><ellipse cx="0" cy="0" rx="14" ry="8" fill="${c}"/><path d="M-12 0 l-12 -8 l0 16 z" fill="${c}"/><circle cx="7" cy="-2" r="2" fill="#1b1b2f"/></g></g>`);
  }

  // the deep: soft glowing specks
  if (sc.glow) for (let i = 0; i < 16; i++) parts.push(`<circle class="rs-glow" style="animation-delay:${(-r() * 4).toFixed(1)}s" cx="${(r() * W).toFixed(0)}" cy="${(r() * H * 0.8).toFixed(0)}" r="${(1.5 + r() * 2.5).toFixed(1)}" fill="#9ff3ff"/>`);

  return `<svg class="reef-scene-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${defs}${parts.join('')}</svg>`;
}
