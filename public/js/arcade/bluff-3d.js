// A real 3D Bluff table (WebGL via three.js), used by the "3D" and "3D glasses" table views.
//
// The table view (bluff-view.js) still owns the game: its layout, the cards on the
// pile, who holds how many, and the animations. This module only *shows* that
// table in 3D – a wooden table with thickness, a raised rail, cards that are thin
// slabs casting soft shadows, opponents holding their fans upright, and players
// standing at their seats – seen from your chair. Your hand, the buttons and speech
// bubbles stay crisp on the 2D layer above, so tapping is unchanged.
//
// In "glasses" mode the scene is rendered twice, from your left and right eye, and
// combined for red-cyan glasses (Dubois method) – every object gets its own depth.
//
// Table space (the 2D layout, W×H px) maps to the world with 1 unit = the table's width.

import * as THREE from '../vendor/three.module.min.js';
import { AnaglyphEffect } from '../vendor/AnaglyphEffect.js';

const CARD_T = 0.0035; // card thickness (world units)
const ELEV = 52 * Math.PI / 180; // how steeply you look down at the table
const FOV = 38;

export function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}

export class Table3D {
  constructor(view) {
    this.view = view;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'bluff-3d';
    this.canvas.setAttribute('aria-hidden', 'true');
    view.canvas.parentElement.insertBefore(this.canvas, view.canvas); // behind the 2D layer
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 20);
    this.effect = new AnaglyphEffect(this.renderer);
    this.textures = new WeakMap(); // canvas → texture
    this.faceMats = new Map();
    this.sprites = new Map(); // avatar sprites by seat
    this.pool = { pile: [], fan: [], fly: [] };
    this.root = new THREE.Group();
    this.scene.add(this.root);
    // light: a warm lamp above the table, a soft fill, and a little cool light from the room
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x2a1a10, 0.75));
    const lamp = new THREE.DirectionalLight(0xffe2b8, 1.65);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.bias = -0.0006;
    lamp.shadow.radius = 4;
    this.lamp = lamp;
    this.scene.add(lamp, lamp.target);
    this.edgeMat = new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.55 });
    this.layout();
  }

  dispose() {
    this.canvas.remove();
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------- mapping
  get s() { return 1 / this.view.W; } // world units per table px
  world(x, y, h = 0) { const v = this.view; return new THREE.Vector3((x - v.W / 2) * this.s, h, (y - v.H / 2) * this.s); }

  /** A table point (px) → where it shows on screen, and how big things there look (k). */
  project(x, y, h = 0) {
    const v = this.view;
    const a = this.world(x, y, h).project(this.camera);
    const b = this.world(x + 20, y, h).project(this.camera);
    const sx = (a.x + 1) / 2 * v.W, sy = (1 - a.y) / 2 * v.H;
    const k = Math.abs((b.x - a.x) / 2 * v.W) / 20;
    return { x: sx, y: sy, k };
  }

  /** A point on screen (px), floating in front of the camera at `depth` (fraction of the view distance). */
  screenPoint(x, y, depth = 0.45) {
    const v = this.view;
    const ndc = new THREE.Vector3((x / v.W) * 2 - 1, -(y / v.H) * 2 + 1, 0.5).unproject(this.camera);
    const dir = ndc.sub(this.camera.position).normalize();
    return this.camera.position.clone().add(dir.multiplyScalar(this.dist * depth));
  }

  tex(canvas) {
    let t = this.textures.get(canvas);
    if (!t) {
      t = new THREE.CanvasTexture(canvas);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.textures.set(canvas, t);
    }
    return t;
  }

  // ---------------------------------------------------------------- the table itself
  layout() {
    const v = this.view;
    const W = v.W, H = v.H, s = this.s;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(W, H, false);
    this.effect.setSize(W, H);
    this.canvas.style.width = '100%'; this.canvas.style.height = '100%';
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    this.root.clear();
    this.sprites.clear();
    this.pool = { pile: [], fan: [], fly: [] };

    // table body: a rounded slab of walnut with real thickness
    const m = 4, rail = Math.max(8, Math.min(18, Math.min(W, H) * 0.035));
    const rad = Math.min(W, H) * 0.12;
    const tw = (W - 2 * m) * s, td = (H - 2 * m) * s, r = rad * s;
    const outline = roundRect(tw, td, r);
    const wood = this.tex(v.woodImg);
    wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
    const woodMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.62, metalness: 0.05 });
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: 0.07, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 16 }), woodMat);
    body.rotation.x = Math.PI / 2;
    body.position.y = -0.0095; // the bevel rounds over the top edge: keep it just under the felt
    body.castShadow = true; body.receiveShadow = true;
    this.root.add(body);
    // the felt: the same artwork as the flat table, laid on top
    const felt = document.createElement('canvas');
    felt.width = Math.round(W * 2); felt.height = Math.round(H * 2);
    const fc = felt.getContext('2d');
    fc.setTransform(2, 0, 0, 2, 0, 0);
    v.drawTable(fc, W, H, { noName: true });
    const feltTex = new THREE.CanvasTexture(felt);
    feltTex.colorSpace = THREE.SRGBColorSpace;
    feltTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const top = new THREE.Mesh(new THREE.PlaneGeometry(W * s, H * s), new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.95, transparent: true, alphaTest: 0.5 }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.001;
    top.receiveShadow = true;
    this.root.add(top);
    // a raised padded rail around the felt
    const fw = (W - 2 * (m + rail)) * s, fd = (H - 2 * (m + rail)) * s;
    const ring = roundRect(tw, td, r);
    ring.holes.push(roundRect(fw, fd, Math.min(W, H) * 0.1 * s));
    const railMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, { depth: 0.022, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 4, curveSegments: 16 }), woodMat);
    railMesh.rotation.x = -Math.PI / 2;
    railMesh.position.y = 0.001;
    railMesh.castShadow = true; railMesh.receiveShadow = true;
    this.root.add(railMesh);

    // camera: from your chair, looking down at the pile; pulled back until the whole table fits
    this.target = this.world(v.pileC.x, v.pileC.y - v.ch * 0.15);
    const fits = (dist) => {
      this.place(dist);
      const pts = [[m, m], [W - m, m], [m, H * 0.55], [W - m, H * 0.55]].map(([x, y]) => this.world(x, y, 0.03).project(this.camera));
      const topSeat = v.seats[2];
      pts.push(this.world(topSeat.x, topSeat.y, v.R * s * 2.4).project(this.camera));
      return pts.every((p) => Math.abs(p.x) <= 0.97 && p.y <= 0.9);
    };
    let lo = 0.3, hi = 6;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    this.place(hi);
    this.dist = hi;
    this.camera.focus = this.camera.position.distanceTo(this.target); // the pile sits at screen depth for glasses
    this.effect.stereo.eyeSep = this.dist * 0.075; // a gentle but clear stereo depth
    // lamp above and slightly in front of the table
    this.lamp.position.set(-0.25, 1.6, 0.55);
    this.lamp.target.position.set(0, 0, 0);
    const sc = this.lamp.shadow.camera;
    sc.left = -0.8; sc.right = 0.8; sc.top = 0.9; sc.bottom = -0.9; sc.near = 0.5; sc.far = 3.5;
    sc.updateProjectionMatrix();
  }

  place(dist) {
    const t = this.target;
    this.camera.position.set(t.x, t.y + Math.sin(ELEV) * dist, t.z + Math.cos(ELEV) * dist);
    this.camera.lookAt(t);
    this.camera.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- cards
  faceMat(c) {
    const v = this.view;
    const canvas = c >= 0 ? v.face(c) : v.backImg;
    let mat = this.faceMats.get(canvas);
    if (!mat) { mat = new THREE.MeshStandardMaterial({ map: this.tex(canvas), roughness: 0.45 }); this.faceMats.set(canvas, mat); }
    return mat;
  }

  /** A card mesh from a pool (top face shows `top`, bottom shows the back). */
  card(pool, i, c, faceUp, scale = 1) {
    let mesh = this.pool[pool][i];
    const v = this.view;
    if (!mesh) {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [this.edgeMat, this.edgeMat, this.edgeMat, this.edgeMat, this.edgeMat, this.edgeMat]);
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.root.add(mesh);
      this.pool[pool][i] = mesh;
    }
    mesh.scale.set(v.cw * this.s * scale, CARD_T, v.ch * this.s * scale);
    const back = this.faceMat(-1);
    mesh.material[2] = faceUp && c >= 0 ? this.faceMat(c) : back; // +y: the side facing up
    mesh.material[3] = back;
    mesh.visible = true;
    return mesh;
  }

  hideFrom(pool, n) { for (let i = n; i < this.pool[pool].length; i++) this.pool[pool][i].visible = false; }

  // ---------------------------------------------------------------- players
  /** Each opponent: a standing token with their face, name and card count – faces you wherever they sit. */
  avatar(p, now) {
    const v = this.view, d = v.d, pl = v.pl(p);
    const active = v.thinking === p || (!v.busy && v.sim.table.turn === p && !v.sim.over);
    const n = d.counts[p];
    const sig = [pl.name, pl.icon, pl.hue, n, d.passed.has(p), d.places[p] || 0, active, v.crown?.p === p, v.thinking === p ? Math.floor(now / 300) % 3 : -1].join('|');
    let spr = this.sprites.get(p);
    if (!spr) {
      spr = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      spr.renderOrder = 10; // players are never hidden behind the rail
      spr.canvas = document.createElement('canvas');
      spr.canvas.width = 256; spr.canvas.height = 256;
      spr.material.map = new THREE.CanvasTexture(spr.canvas);
      spr.material.map.colorSpace = THREE.SRGBColorSpace;
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      spr.shadow = shadow;
      this.root.add(spr, shadow);
      this.sprites.set(p, spr);
    }
    if (spr.sig !== sig) {
      spr.sig = sig;
      drawToken(spr.canvas, { ...pl, n, passed: d.passed.has(p) && !d.places[p], place: d.places[p] || 0, active, crown: v.crown?.p === p, dots: v.thinking === p ? 1 + Math.floor(now / 300) % 3 : 0 });
      spr.material.map.needsUpdate = true;
    }
    const st = v.seat(p), R = v.R * this.s;
    const size = R * 5.6;
    spr.scale.set(size, size, 1);
    spr.position.copy(this.world(st.x, st.y, size * 0.42));
    spr.shadow.scale.set(R * 1.1, R * 0.7, 1);
    spr.shadow.position.copy(this.world(st.x, st.y, 0.002));
    spr.visible = spr.shadow.visible = true;
  }

  /** Screen position of a player's token (for speech bubbles). */
  seatOnScreen(p) {
    const v = this.view, st = v.seat(p), R = v.R * this.s;
    const a = this.world(st.x, st.y, R * 5.6 * 0.5).project(this.camera);
    return { x: (a.x + 1) / 2 * v.W, y: (1 - a.y) / 2 * v.H, k: this.project(st.x, st.y).k };
  }

  // ---------------------------------------------------------------- every frame
  render(now, glasses) {
    const v = this.view, d = v.d, s = this.s;
    // the pile: a real little stack
    d.pile.forEach((k, i) => {
      const mesh = this.card('pile', i, k.c, false);
      mesh.position.copy(this.world(k.x, k.y, 0.002 + CARD_T / 2 + i * CARD_T * 1.05));
      mesh.rotation.set(0, -k.rot, 0);
    });
    this.hideFrom('pile', d.pile.length);
    // opponents: their cards held up in a fan (you see the backs), and the player behind them
    let f = 0;
    const centre = this.world(v.pileC.x, v.pileC.y);
    for (let p = 0; p < v.n; p++) {
      if (p === v.me) { const sp = this.sprites.get(p); if (sp) sp.visible = sp.shadow.visible = false; continue; }
      const n = Math.min(d.counts[p], 9);
      const fp = v.fanPos(p);
      const base = this.world(fp.x, fp.y, 0);
      // held up toward the middle of the table, turned a little toward you so you see the fan of backs
      const cam = this.camera.position;
      const yawC = Math.atan2(centre.x - base.x, centre.z - base.z), yawY = Math.atan2(cam.x - base.x, cam.z - base.z);
      const yaw = yawC + angleDiff(yawY, yawC) * 0.7;
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) - 0.5 : 0;
        const mesh = this.card('fan', f++, -1, false, 0.62);
        const fanAngle = t * (0.5 + n * 0.08);
        const half = v.ch * s * 0.62 * 0.5;
        // stand the card up (leaning back a little), then spread the fan around the bottom of the hand
        mesh.position.copy(base);
        mesh.rotation.set(0, 0, 0);
        mesh.rotateY(yaw);
        mesh.rotateX(-1.35); // nearly upright, backs toward you
        mesh.rotateY(-fanAngle); // fan out around the card's bottom edge
        mesh.translateZ(half); // pivot at the bottom of the card: the card rises from the table
        mesh.position.y += half * 0.15;
        mesh.translateY(i * 0.0015);
      }
      this.avatar(p, now);
    }
    this.hideFrom('fan', f);
    // cards in flight
    let q = 0;
    for (const fl of v.flying) {
      const t = Math.max(0, Math.min(1, (now - fl.t0) / fl.dur));
      const k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const a = this.pointOf(fl.raw.from), b = this.pointOf(fl.raw.to);
      const mesh = this.card('fly', q++, fl.c, fl.faceUp, fl.small ? 0.62 : 1);
      mesh.position.lerpVectors(a.pos, b.pos, k);
      mesh.position.y += Math.sin(k * Math.PI) * 0.09;
      mesh.quaternion.slerpQuaternions(a.rot, b.rot, k);
    }
    this.hideFrom('fly', q);
    // draw
    if (glasses) this.effect.render(this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Where a flying card starts/ends: on the table (lying flat) or in your hand (facing you). */
  pointOf(pt) {
    if (pt.screen) {
      const pos = this.screenPoint(pt.x, pt.y);
      const rot = this.camera.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
      return { pos, rot };
    }
    const pos = this.world(pt.x, pt.y, 0.004);
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -(pt.rot || 0), 0));
    return { pos, rot };
  }
}

function angleDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

function roundRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** A player token: a glossy coin with their face, a count badge and a name plate. */
function drawToken(cv, { name, icon, hue, n, passed, place, active, crown, dots }) {
  const c = cv.getContext('2d');
  const S = cv.width;
  c.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S * 0.4, R = S * 0.24;
  if (active) {
    const g = c.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.5);
    g.addColorStop(0, 'rgba(255,214,94,0.75)'); g.addColorStop(1, 'rgba(255,214,94,0)');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R * 1.5, 0, Math.PI * 2); c.fill();
  }
  const g = c.createRadialGradient(cx - R * 0.3, cy - R * 0.4, R * 0.2, cx, cy, R);
  g.addColorStop(0, `hsl(${hue},70%,72%)`); g.addColorStop(1, `hsl(${hue},60%,36%)`);
  c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fillStyle = g; c.fill();
  c.lineWidth = S * 0.02; c.strokeStyle = active ? '#ffd65e' : 'rgba(255,240,210,0.85)'; c.stroke();
  c.font = `${Math.round(R * 1.15)}px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`;
  c.fillStyle = '#000'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(icon, cx, cy + R * 0.06);
  // count badge, or a medal once they're out
  const bx = cx + R * 0.8, by = cy - R * 0.8;
  if (place && !n) { c.font = `${Math.round(R * 0.75)}px system-ui, 'Apple Color Emoji', sans-serif`; c.fillStyle = '#000'; c.fillText(['', '🥇', '🥈', '🥉', '4️⃣'][place], bx, by); }
  else {
    c.beginPath(); c.arc(bx, by, R * 0.34, 0, Math.PI * 2);
    c.fillStyle = n <= 2 ? '#e53935' : '#fff8e7'; c.fill();
    c.fillStyle = n <= 2 ? '#fff' : '#222';
    c.font = `800 ${Math.round(R * 0.4)}px system-ui, sans-serif`;
    c.fillText(String(n), bx, by + 1);
  }
  if (crown) { c.font = `${Math.round(R * 0.9)}px system-ui, 'Apple Color Emoji', sans-serif`; c.fillStyle = '#000'; c.fillText('👑', cx, cy - R * 1.25); }
  if (dots) { c.fillStyle = '#fff'; c.font = `800 ${Math.round(R * 0.5)}px system-ui, sans-serif`; c.fillText('.'.repeat(dots), cx, cy - R * 1.2); }
  // name plate
  let label = name + (passed ? ' · passed' : '');
  c.font = `700 ${Math.round(S * 0.085)}px system-ui, sans-serif`;
  while (label.length > 4 && c.measureText(label).width > S * 0.94) label = label.slice(0, -2) + '…';
  const tw = c.measureText(label).width + S * 0.08, ph = S * 0.13, py = cy + R + S * 0.1;
  c.beginPath();
  if (c.roundRect) c.roundRect(cx - tw / 2, py - ph / 2, tw, ph, ph / 2); else c.rect(cx - tw / 2, py - ph / 2, tw, ph);
  c.fillStyle = 'rgba(10,20,12,0.8)'; c.fill();
  c.fillStyle = '#fff3d6';
  c.fillText(label, cx, py + 1);
}
