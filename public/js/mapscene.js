// The Adventure map: each world is one tall illustrated stretch of reef with a
// sandy trail winding through its ten levels. Like the Shell Swap backdrop it
// is SVG built from code (nothing to download) and animated with CSS only.

import { SCENES, rng, coralShape } from './reefscene.js';

export const COL = 400;            // the scenery column is 400px wide, centred
const TOP = 150;                   // room for the world's sign
const ROW = 112;                   // vertical gap between levels
const BOTTOM = 120;                // the seafloor at the end of each world
export const SECTION_H = TOP + ROW * 10 + BOTTOM;

/** Where level n sits, in its own world's section (x across the 400px column). */
export function nodePos(n) {
  const i = (n - 1) % 10;
  return { x: Math.round(COL / 2 + Math.sin(n * 0.85) * 96), y: TOP + ROW * i + ROW / 2 };
}

// y of level n measured from the top of world w's section, so the trail lines
// up exactly where two worlds meet
function yIn(n, w) {
  return (Math.floor((n - 1) / 10) - w) * SECTION_H + nodePos(n).y;
}

/** A smooth curve through the points (Catmull-Rom turned into Béziers). */
function smooth(pts) {
  let d = `M${pts[1].x} ${pts[1].y}`;
  for (let i = 1; i < pts.length - 2; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/**
 * SVG for world w (0-based). `reached` is the highest unlocked level: the trail
 * up to it is drawn brighter than the part still ahead.
 */
export function mapSectionSVG(w, reached) {
  const sc = SCENES[w % SCENES.length];
  const r = rng(w * 97 + 11);
  const H = SECTION_H, W = COL;
  const first = w * 10 + 1, last = first + 9;
  const id = `ms${w}`;
  const parts = [];

  const defs = `<defs>
    <linearGradient id="${id}-ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${sc.rays + 0.08}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="${id}-sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sc.sand[0]}"/><stop offset="1" stop-color="${sc.sand[1]}"/></linearGradient>
    <radialGradient id="${id}-rock" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#9aa6bf"/><stop offset="1" stop-color="#4a5670"/></radialGradient>
  </defs>`;

  // light from the surface
  for (let i = 0; i < 5; i++) {
    const x = 10 + i * 85 + r() * 30, wd = 30 + r() * 40, lean = 50 + r() * 70;
    parts.push(`<polygon class="rs-ray" style="animation-delay:${(-r() * 8).toFixed(1)}s" points="${x},0 ${x + wd},0 ${x + wd + lean},${H * 0.55} ${x + lean - wd * 0.6},${H * 0.55}" fill="url(#${id}-ray)"/>`);
  }
  if (sc.moon) parts.push(`<circle cx="${W * 0.82}" cy="80" r="40" fill="#fffbe6" opacity="0.45"/><circle cx="${W * 0.82}" cy="80" r="80" fill="#fffbe6" opacity="0.1"/>`);
  if (sc.glow) for (let i = 0; i < 26; i++) parts.push(`<circle class="rs-glow" style="animation-delay:${(-r() * 4).toFixed(1)}s" cx="${(r() * W).toFixed(0)}" cy="${(r() * H).toFixed(0)}" r="${(1.5 + r() * 2.5).toFixed(1)}" fill="#9ff3ff"/>`);

  // distant rock silhouettes down both edges
  for (let y = 60; y < H - 100; y += 150 + r() * 80) {
    const left = r() < 0.5, x = left ? -20 + r() * 30 : W + 20 - r() * 30, s = 50 + r() * 50;
    parts.push(`<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${s.toFixed(0)}" ry="${(s * 0.7).toFixed(0)}" fill="#001a40" opacity="0.12"/>`);
  }

  // the seafloor that closes the world
  const fy = H - BOTTOM + 30;
  parts.push(`<path d="M-200 ${fy + 20} C 60 ${fy - 20}, 160 ${fy + 30}, 250 ${fy} S ${W + 60} ${fy - 20}, ${W + 200} ${fy + 10} L ${W + 200} ${H} L -200 ${H} Z" fill="url(#${id}-sand)"/>`);
  parts.push(`<path d="M-200 ${fy + 55} C 120 ${fy + 35}, 260 ${fy + 70}, ${W + 200} ${fy + 45} L ${W + 200} ${H} L -200 ${H} Z" fill="${sc.sand[1]}" opacity="0.6"/>`);

  // a wavy sandy lip where the previous world's seafloor ends
  if (w > 0) {
    const ps = SCENES[(w - 1) % SCENES.length].sand[1];
    parts.push(`<path d="M-200 0 L ${W + 200} 0 L ${W + 200} 10 C ${W + 40} 26, ${W - 60} 4, 300 16 S 160 28, 90 12 S -60 24, -200 10 Z" fill="${ps}"/>`);
    parts.push(`<path d="M-200 10 C -60 24, 20 2, 90 12 S 220 30, 300 16 S ${W + 40} 26, ${W + 200} 10" stroke="#000" stroke-opacity="0.12" stroke-width="4" fill="none"/>`);
  }

  // the trail: two levels either side so it meets the next world seamlessly
  const pts = [];
  for (let n = first - 2; n <= last + 2; n++) pts.push({ x: nodePos(n).x, y: Math.round(yIn(n, w)) });
  if (first === 1) { pts[0] = { x: COL / 2, y: -400 }; pts[1] = { x: COL / 2, y: -150 }; }
  const d = smooth(pts);
  // the part already travelled: clip the bright trail at the current level
  const doneY = reached >= last + 1 ? H + 400 : reached < first ? -1 : yIn(reached, w);
  parts.push(`<clipPath id="${id}-done"><rect x="-50" y="-500" width="${W + 100}" height="${doneY + 500}"/></clipPath>`);
  parts.push(`<path d="${d}" stroke="#00143a" stroke-opacity="0.28" stroke-width="34" fill="none" stroke-linecap="round" transform="translate(0 5)"/>`);
  parts.push(`<path d="${d}" stroke="${sc.sand[1]}" stroke-width="30" fill="none" stroke-linecap="round"/>`);
  parts.push(`<path d="${d}" stroke="${sc.sand[0]}" stroke-width="22" fill="none" stroke-linecap="round" opacity="0.75"/>`);
  parts.push(`<path d="${d}" stroke="#ffffff" stroke-opacity="0.55" stroke-width="7" stroke-dasharray="0 20" fill="none" stroke-linecap="round"/>`);
  if (doneY > 0) parts.push(`<g clip-path="url(#${id}-done)"><path d="${d}" stroke="#fff3c4" stroke-width="22" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#ffb300" stroke-width="7" stroke-dasharray="0 20" fill="none" stroke-linecap="round"/></g>`);

  // a decoration beside every level, on the side the trail leaves free
  const decor = (k, x, y) => {
    const c = sc.coral[k % sc.coral.length];
    switch (k % 6) {
      case 0: return `<ellipse cx="${x}" cy="${y + 4}" rx="34" ry="12" fill="url(#${id}-rock)"/>` + coralShape(r, x, y, c, (k + w) % 3, 0.75);
      case 1: { // kelp pair
        let s = '';
        for (let j = 0; j < 2; j++) {
          const kx = x + (j ? 14 : -10), h = 120 + r() * 70, col = ['#2fa35f', '#3cc47a'][j];
          s += `<path class="rs-kelp" style="transform-origin:${kx}px ${y}px;animation-delay:${(-r() * 5).toFixed(1)}s" d="M${kx} ${y} C ${kx - 22} ${y - h * 0.3}, ${kx + 22} ${y - h * 0.6}, ${kx - 4} ${y - h}" stroke="${col}" stroke-width="${9 + j * 2}" stroke-linecap="round" fill="none"/>`;
        }
        return s + `<ellipse cx="${x}" cy="${y + 3}" rx="26" ry="8" fill="url(#${id}-rock)"/>`;
      }
      case 2: // rock with a starfish
        return `<path d="M${x - 40} ${y + 10} Q ${x - 34} ${y - 30} ${x - 4} ${y - 34} Q ${x + 30} ${y - 36} ${x + 40} ${y + 10} Z" fill="url(#${id}-rock)"/>`
          + `<g transform="translate(${x + 4} ${y - 18}) rotate(${(r() * 60).toFixed(0)})"><path d="${star(0, 0, 13, 5.5)}" fill="#ff9a5c" stroke="#c4532a" stroke-width="2" stroke-linejoin="round"/><circle cx="-3" cy="-3" r="2.5" fill="#fff" opacity="0.6"/></g>`;
      case 3: // open clam with a pearl
        return `<path d="M${x - 26} ${y} A 26 18 0 0 1 ${x + 26} ${y} Z" fill="#ffb3c7" stroke="#d76a8a" stroke-width="2"/>`
          + `<path d="M${x - 26} ${y} Q ${x} ${y - 46} ${x + 26} ${y} Q ${x} ${y - 30} ${x - 26} ${y} Z" fill="#ffd1dd" stroke="#d76a8a" stroke-width="2" transform="rotate(-18 ${x - 26} ${y})"/>`
          + `<circle cx="${x}" cy="${y - 8}" r="8" fill="#fffaf0"/><circle cx="${x - 2.5}" cy="${y - 10.5}" r="2.5" fill="#fff"/>`;
      case 4: // anemone
        {
          let s = '';
          for (let j = 0; j < 9; j++) {
            const a = -Math.PI + (j / 8) * Math.PI, tx = x + Math.cos(a) * 26, ty = y - 6 + Math.sin(a) * 30;
            s += `<path d="M${x} ${y - 4} Q ${(x + tx) / 2 + 6} ${(y + ty) / 2} ${tx.toFixed(1)} ${ty.toFixed(1)}" stroke="${c}" stroke-width="7" stroke-linecap="round" fill="none"/><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="4.5" fill="#fff" opacity="0.55"/>`;
          }
          return s + `<ellipse cx="${x}" cy="${y}" rx="20" ry="9" fill="${c}"/>`;
        }
      default: // treasure chest half buried in sand
        return `<ellipse cx="${x}" cy="${y + 6}" rx="40" ry="11" fill="url(#${id}-sand)"/>`
          + `<rect x="${x - 22}" y="${y - 22}" width="44" height="26" rx="4" fill="#9a5a2c" stroke="#5c3215" stroke-width="2.5"/>`
          + `<path d="M${x - 22} ${y - 22} Q ${x} ${y - 44} ${x + 22} ${y - 22} Z" fill="#b8703a" stroke="#5c3215" stroke-width="2.5"/>`
          + `<rect x="${x - 4}" y="${y - 18}" width="8" height="10" rx="2" fill="#ffd45e" stroke="#a66f00" stroke-width="1.5"/>`
          + `<circle cx="${x + 14}" cy="${y - 26}" r="3" fill="#ffe680"/>`;
    }
  };
  for (let n = first; n <= last; n++) {
    const p = nodePos(n), onLeft = p.x > W / 2;
    const x = Math.round(onLeft ? 46 + r() * 34 : W - 46 - r() * 34);
    parts.push(decor(n + w * 3, x, Math.round(p.y + 34 + r() * 20)));
  }

  // rising bubbles
  for (let i = 0; i < 8; i++) {
    const x = (r() < 0.5 ? 20 + r() * 80 : W - 20 - r() * 80).toFixed(0), y = (200 + r() * (H - 300)).toFixed(0);
    parts.push(`<circle class="ms-bubble" style="animation-delay:${(-r() * 6).toFixed(1)}s" cx="${x}" cy="${y}" r="${(3 + r() * 5).toFixed(1)}" fill="none" stroke="#fff" stroke-opacity="0.7" stroke-width="1.5"/>`);
  }

  // fish crossing
  for (let i = 0; i < 3; i++) {
    const y = 180 + r() * (H - 360), s = 0.7 + r() * 0.6, c = ['#ffd45e', '#ff8a65', '#7fe0ff'][i];
    parts.push(`<g class="rs-fish" style="animation-duration:${(20 + r() * 16).toFixed(0)}s;animation-delay:${(-r() * 24).toFixed(1)}s"><g transform="translate(0 ${y.toFixed(0)}) scale(${s.toFixed(2)})"><ellipse cx="0" cy="0" rx="14" ry="8" fill="${c}"/><path d="M-12 0 l-12 -8 l0 16 z" fill="${c}"/><circle cx="7" cy="-2" r="2" fill="#1b1b2f"/></g></g>`);
  }

  // coral on the seafloor
  [[28, 0], [92, 1], [W - 30, 2], [W - 96, 0]].forEach(([x, k], i) => parts.push(coralShape(r, x, fy + 30 + (i % 2) * 8, sc.coral[i % sc.coral.length], (k + w) % 3, 0.6 + r() * 0.3)));
  for (let i = 0; i < 8; i++) parts.push(`<ellipse cx="${(r() * W).toFixed(0)}" cy="${(fy + 40 + r() * 60).toFixed(0)}" rx="${(3 + r() * 5).toFixed(1)}" ry="${(2 + r() * 3).toFixed(1)}" fill="#fff" opacity="0.35"/>`);
  return `<svg class="ms-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${defs}${parts.join('')}</svg>`;
}

function star(cx, cy, R, rr) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? rr : R;
    d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * rad).toFixed(1)} ${(cy + Math.sin(a) * rad).toFixed(1)}`;
  }
  return d + 'Z';
}
