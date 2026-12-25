import { rng, K } from './sim.js';
const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A[0] + (B[0] - A[0]) * t | 0},${A[1] + (B[1] - A[1]) * t | 0},${A[2] + (B[2] - A[2]) * t | 0})`; };
// ---- biomes: every ~27 s of play the world changes into a random biome (city / desert / china / forest), each with its own time-of-day palettes
const P = (top, mid, bot, far, far2, tw, tint, ta, night, sun) => ({ top, mid, bot, far, far2, tw, tint, ta, night, sun });
const PALB = {
  city: [P('#2a6fd6', '#6fb4ff', '#ffe3b0', '#7d9fd0', '#5f86bd', '#456a9a', '#aebfe0', .16, 0, '#fff2c4'), P('#3b2c78', '#c4467a', '#ffb04a', '#8a5a9a', '#6a3f86', '#4a3470', '#e08a70', .2, .25, '#ffd27a'),
    P('#050a1c', '#0c1a3e', '#1f3d78', '#142a55', '#0e1f44', '#0f2147', '#0a1530', .28, 1, '#cfe3ff'), P('#1a0033', '#5b1a8f', '#ff4fa3', '#7a2d9a', '#561f78', '#3b1a66', '#c04fd0', .24, .8, '#ff9be6')],
  desert: [P('#3f8fe0', '#9fd2f2', '#ffe2a6', '#d6a566', '#b98a52', '#9a7448', '#e8c68a', .12, 0, '#fff6cf'), P('#5a2f6e', '#e0653f', '#ffc060', '#b86a4a', '#8f4c3c', '#6f3b36', '#f09a5a', .18, .2, '#ffe08a'),
    P('#07091f', '#1a1f4a', '#4a4a78', '#3a3358', '#2b2848', '#241f3c', '#4a3a58', .26, .95, '#e8ecff')],
  china: [P('#6f8fb8', '#f0b8c0', '#ffe6d0', '#8f9fb8', '#738aa6', '#5f7490', '#f0c0b8', .2, .1, '#fff0d8'), P('#3a1030', '#b8283a', '#ffb050', '#8a3a50', '#6a2840', '#4f2038', '#e06a50', .22, .3, '#ffd070'),
    P('#0a0818', '#2a1038', '#7a2040', '#3a1a48', '#2a1238', '#22102e', '#5a2040', .26, .9, '#ffe9c8')],
  forest: [P('#2c8f6a', '#8fd8a8', '#e8f7c0', '#4f9a6a', '#3a8058', '#2f6a4a', '#9fd0a0', .16, 0, '#fffbd0'), P('#2a4a5a', '#6fa8a0', '#d8e8c0', '#3f7a70', '#2f6460', '#265250', '#8fc0b0', .22, .2, '#f0f8d8'),
    P('#04101a', '#0b2a2a', '#1a5a50', '#12403a', '#0c322e', '#0a2824', '#0f3a34', .28, .9, '#d8fff0')]
};
export const BIOMES = ['city', 'desert', 'china', 'forest'];
const SEG = 1100; // palette units per stage (time*40 -> ~27 s per stage)
export function makeSeq(seed) {
  const r = rng((seed | 0) ^ 0x5bd1e995), cache = [];
  return n => { while (cache.length <= n) { const prev = cache[cache.length - 1]; let b; do { b = BIOMES[(r() * BIOMES.length) | 0]; } while (prev && b === prev.b && BIOMES.length > 1); cache.push({ b, v: (r() * PALB[b].length) | 0 }); } return cache[n]; };
}
const palOf = e => PALB[e.b][e.v % PALB[e.b].length];
export function palAt(dist, seq) {
  seq = seq || (palAt._d ||= makeSeq(1));
  const u = Math.max(0, dist) / SEG, n = Math.floor(u), f = u - n, e = f * f * (3 - 2 * f), A = seq(n), B = seq(n + 1), a = palOf(A), b = palOf(B), o = {};
  for (const k of ['top', 'mid', 'bot', 'far', 'far2', 'tw', 'tint', 'sun']) o[k] = mix(a[k], b[k], e);
  o.ta = lerp(a.ta, b.ta, e); o.night = lerp(a.night, b.night, e); o.bioA = A.b; o.bioB = B.b; o.e = e; o.stage = n; return o;
}
const BODY = ['#1b2640', '#222d4a', '#2a2540', '#19303f', '#27303a', '#2d2a45'];
const LIT = ['#ffd98a', '#ffe9b8', '#8fe3ff', '#ffc16b', '#fff5d6'];

function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(2, Math.ceil(w)); c.height = Math.max(2, Math.ceil(h)); return c; }

const BS = {
  city: { wall: BODY, hi: '#3a4a70', lo: '#0c1222', lip: '#5b6b92', win: ['#0f1830', '#111b33'], frame: null, lit: LIT, shape: 'rect', m: 0 },
  desert: { wall: ['#c99a5a', '#bb8650', '#d8b072', '#a97a48'], hi: '#ecd29a', lo: '#6a4a2c', lip: '#f0d8a0', win: ['#3a2616', '#2e1d10'], frame: '#8a5a32', lit: ['#ffd27a', '#ffe7a8', '#ffb55a'], shape: 'arch', m: 1.8 },
  china: { wall: ['#7a1f26', '#8d2a2a', '#6a1c2e', '#9a3a2a'], hi: '#c0503a', lo: '#2a0d14', lip: '#d4a63a', win: ['#2a0c10', '#220a10'], frame: '#d4a63a', lit: ['#ffb347', '#ffd27a', '#ff8a4a'], shape: 'lattice', m: 2.2 },
  forest: { wall: ['#2f5a46', '#3a6a4a', '#27503f', '#4a6a44'], hi: '#6fa870', lo: '#0f2a22', lip: '#8a6a3f', win: ['#10281e', '#0d2018'], frame: '#6b4a2a', lit: ['#fff0a8', '#d8ffb0', '#ffe08a'], shape: 'plank', m: 2.4 }
};
function bakeBuilding(b, ppm, bio = 'city') {
  const B = BS[bio] || BS.city, M = B.m * ppm, W = b.w * ppm, H = b.h * ppm, r = rng(b.seed), body = mkCanvas(W, H + M), lit = mkCanvas(W, H + M);
  const g = body.getContext('2d'), l = lit.getContext('2d'); g.translate(0, M); l.translate(0, M); const col = B.wall[(r() * B.wall.length) | 0];
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, B.hi); gr.addColorStop(.12, col); gr.addColorStop(1, B.lo);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(W - 1.2 * ppm, 0, 1.2 * ppm, H);
  g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, 0, 0.5 * ppm, H);
  g.fillStyle = B.lip; g.fillRect(0, 0, W, 0.7 * ppm); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, 0, W, 0.16 * ppm);
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0.7 * ppm, W, 0.3 * ppm);
  const cw = 2.5 * ppm, ch = 3.3 * ppm, mx = 1.5 * ppm, cols = Math.max(2, Math.floor((W - mx * 2) / cw)), ox = (W - cols * cw) / 2;
  const litP = 0.22 + r() * 0.35, style = (r() * 3) | 0;
  for (let y = 1.8 * ppm, row = 0; y + ch < H - 1 * ppm; y += ch, row++) {
    g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(0, y - 0.25 * ppm, W, 0.25 * ppm);
    if (bio === 'china' && row % 2 === 0) { g.fillStyle = B.frame; g.globalAlpha = .55; g.fillRect(0, y - 0.25 * ppm, W, 0.18 * ppm); g.globalAlpha = 1; }
    for (let c = 0; c < cols; c++) {
      const x = ox + c * cw + 0.3 * ppm, w = cw - 0.6 * ppm, h = ch - 1.2 * ppm, yy = y + 0.4 * ppm;
      const isLit = r() < litP; const wc = isLit ? 'rgba(10,16,30,.9)' : B.win[style % B.win.length];
      const path = ctx => { ctx.beginPath(); if (B.shape === 'arch') { ctx.moveTo(x, yy + h); ctx.lineTo(x, yy + w / 2); ctx.arc(x + w / 2, yy + w / 2, w / 2, Math.PI, 0); ctx.lineTo(x + w, yy + h); ctx.closePath(); } else ctx.rect(x, yy, w, h); };
      g.fillStyle = wc; path(g); g.fill();
      g.fillStyle = 'rgba(120,170,255,.10)'; g.fillRect(x, yy, w * .45, h * .5);
      if (B.frame) { g.strokeStyle = B.frame; g.lineWidth = Math.max(1, .18 * ppm); path(g); g.stroke(); if (B.shape === 'lattice') { g.lineWidth = 1; g.globalAlpha = .6; g.beginPath(); g.moveTo(x + w / 2, yy); g.lineTo(x + w / 2, yy + h); g.moveTo(x, yy + h / 2); g.lineTo(x + w, yy + h / 2); g.stroke(); g.globalAlpha = 1; } if (B.shape === 'plank') { g.lineWidth = 1; g.beginPath(); g.moveTo(x + w / 2, yy); g.lineTo(x + w / 2, yy + h); g.stroke(); } }
      if (isLit) { l.fillStyle = B.lit[(r() * B.lit.length) | 0]; const k = .78 + r() * .22; l.globalAlpha = k; l.beginPath(); if (B.shape === 'arch') { l.moveTo(x + 1, yy + h - 1); l.lineTo(x + 1, yy + w / 2); l.arc(x + w / 2, yy + w / 2, w / 2 - 1, Math.PI, 0); l.lineTo(x + w - 1, yy + h - 1); l.closePath(); } else l.rect(x + 1, yy + 1, w - 2, h - 2); l.fill(); l.globalAlpha = 1; }
    }
  }
  // ---- roof ornaments (decor only, sits behind the hero)
  const rr = rng(b.seed ^ 777);
  if (bio === 'desert') {
    g.fillStyle = B.lip; for (let x = 0.3 * ppm; x < W - 0.9 * ppm; x += 1.7 * ppm) g.fillRect(x, -0.55 * ppm, 0.95 * ppm, 0.6 * ppm);
    if (rr() < .6) { const cx = W * (.25 + rr() * .5), R0 = Math.min(1.5 * ppm, W * .18); g.fillStyle = '#f2dfae'; g.beginPath(); g.arc(cx, 0, R0, Math.PI, 0); g.fill(); g.fillStyle = '#c99a3a'; g.fillRect(cx - 1, -R0 - 0.7 * ppm, 2, 0.7 * ppm); g.beginPath(); g.arc(cx, -R0 - 0.7 * ppm, 2.5, 0, TAU); g.fill(); }
    // sand streaks on the wall
    g.fillStyle = 'rgba(255,230,170,.14)'; for (let i = 0; i < 5; i++) g.fillRect(rr() * W, 1 * ppm + rr() * (H - 2 * ppm), 2 + rr() * 8, 1);
  } else if (bio === 'china') {
    const ov = 0.8 * ppm; g.fillStyle = '#1f3a4a'; g.beginPath(); g.moveTo(-ov, 0.1 * ppm); g.quadraticCurveTo(W * .1, 0, W * .22, -1.4 * ppm); g.lineTo(W * .78, -1.4 * ppm); g.quadraticCurveTo(W * .9, 0, W + ov, 0.1 * ppm); g.lineTo(W + ov, 0.55 * ppm); g.lineTo(-ov, 0.55 * ppm); g.closePath(); g.fill();
    g.fillStyle = '#2d5a6e'; g.fillRect(W * .22, -1.4 * ppm, W * .56, 0.28 * ppm);
    g.fillStyle = '#d4a63a'; g.fillRect(-ov, 0.5 * ppm, W + ov * 2, 0.16 * ppm); g.beginPath(); g.arc(W / 2, -1.4 * ppm - 2, 2.6, 0, TAU); g.fill();
    for (let x = 1.5 * ppm; x < W - 1 * ppm; x += 4 * ppm) { g.strokeStyle = '#5a1018'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0.6 * ppm); g.lineTo(x, 1.2 * ppm); g.stroke(); g.fillStyle = '#ff3b3b'; g.beginPath(); g.ellipse(x, 1.8 * ppm, 0.7 * ppm, 0.9 * ppm, 0, 0, TAU); g.fill(); g.fillStyle = '#ffd05a'; g.fillRect(x - 0.7 * ppm, 0.95 * ppm, 1.4 * ppm, 2); g.fillRect(x - 0.7 * ppm, 2.65 * ppm, 1.4 * ppm, 2); l.fillStyle = '#ff6a4a'; l.globalAlpha = .8; l.beginPath(); l.ellipse(x, 1.8 * ppm, 0.7 * ppm, 0.9 * ppm, 0, 0, TAU); l.fill(); l.globalAlpha = 1; }
  } else if (bio === 'forest') {
    // vines hanging from the roof + bushes and little pines on the roof
    g.fillStyle = '#3f8a4a'; for (let x = 0; x < W; x += 1.2 * ppm) { const len = (0.6 + rr() * 3.2) * ppm; g.globalAlpha = .9; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + .9 * ppm, 0); g.lineTo(x + .45 * ppm, len); g.closePath(); g.fill(); } g.globalAlpha = 1;
    g.fillStyle = '#58b05a'; for (let x = 0; x < W; x += 1.5 * ppm) { g.beginPath(); g.arc(x + .6 * ppm, 0.1 * ppm, (0.5 + rr() * .5) * ppm, Math.PI, 0); g.fill(); }
    const nt = 1 + ((rr() * 3) | 0); for (let i = 0; i < nt; i++) { const tx = W * (.1 + rr() * .8), th = (1.4 + rr() * .9) * ppm, tw = th * .55; g.fillStyle = '#6b4a2a'; g.fillRect(tx - 1.5, -th * .2, 3, th * .25); g.fillStyle = i % 2 ? '#1f6a3a' : '#2a7f46'; for (let k = 0; k < 3; k++) { const yy = -th * .2 - k * th * .27, ww = tw * (1 - k * .25); g.beginPath(); g.moveTo(tx - ww, yy); g.lineTo(tx, yy - th * .5); g.lineTo(tx + ww, yy); g.closePath(); g.fill(); } }
  }
  return { body, lit, m: B.m };
}
function bakeTower(t, ppm) {
  const W = t.w * ppm, H = t.h * ppm, r = rng(t.seed), c = mkCanvas(W, H), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#506190'); gr.addColorStop(1, '#161e38'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0, 0, W * .12, H); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(W * .86, 0, W * .14, H);
  for (let y = 4 * ppm; y < H - 2 * ppm; y += 3.2 * ppm) {
    g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(0, y, W, 0.18 * ppm);
    for (let x = 1.2 * ppm; x < W - 1.8 * ppm; x += 2.2 * ppm) if (r() < .34) { g.fillStyle = r() < .85 ? 'rgba(255,214,140,.55)' : 'rgba(140,225,255,.55)'; g.fillRect(x, y + .5 * ppm, 1.3 * ppm, 1.6 * ppm); }
  }
  // crown
  g.fillStyle = t.neon; g.globalAlpha = .85; g.fillRect(0, 0, W, .35 * ppm); g.globalAlpha = 1;
  g.fillStyle = '#2b3558'; if (t.crown === 1) g.fillRect(W * .4, -0, W * .2, 1); return c;
}
function bakeSkyline(seed, h0, h1, wMin, wMax, color, windows) {
  const P = 900, r = rng(seed), c = mkCanvas(P, h1 + 20), g = c.getContext('2d'); g.fillStyle = color;
  for (let x = 0; x < P;) { const w = lerp(wMin, wMax, r()), h = lerp(h0, h1, r() * r()); g.fillRect(x, c.height - h, w + 1, h);
    if (r() < .25) g.fillRect(x + w * .45, c.height - h - lerp(6, 22, r()), 2, 30);
    if (windows) for (let k = 0; k < w / 6; k++) if (r() < .25) { g.fillStyle = 'rgba(255,220,150,.45)'; g.fillRect(x + 3 + (r() * (w - 6)), c.height - h + 6 + r() * (h - 12), 2, 2.5); g.fillStyle = color; }
    x += w + (r() < .3 ? lerp(2, 10, r()) : 0); }
  return c;
}
// seamless far layers per biome (black silhouettes, tinted at draw time). tiles are P wide and wrap.
function bakeFar(bio, layer) {
  const P = 900, r = rng(bio.length * 131 + layer * 17 + 5), hh = layer ? 190 : 130, c = mkCanvas(P, hh + 20), g = c.getContext('2d'), base = c.height; g.fillStyle = '#000';
  const hill = (amp, f1, f2, ph, off) => { g.beginPath(); g.moveTo(0, base); for (let x = 0; x <= P; x += 6) { const y = off + amp * (.6 * Math.sin(x / P * TAU * f1 + ph) + .4 * Math.sin(x / P * TAU * f2 + ph * 2.3)); g.lineTo(x, base - y); } g.lineTo(P, base); g.closePath(); g.fill(); };
  if (bio === 'desert') {
    if (!layer) hill(40, 2, 5, 1, 60); else {
      hill(26, 3, 7, 2, 44);
      for (let i = 0; i < 5; i++) { const x = r() * P, w = 40 + r() * 70, h = 50 + r() * 70; g.beginPath(); g.moveTo(x - w / 2, base); g.lineTo(x - w * .38, base - h); g.lineTo(x + w * .38, base - h); g.lineTo(x + w / 2, base); g.closePath(); g.fill(); g.fillRect(x - w * .44, base - h * .6, w * .88, 3); }
      for (let i = 0; i < 2; i++) { const x = 120 + i * 430 + r() * 80, w = 90 + r() * 30; g.beginPath(); g.moveTo(x, base - 120); g.lineTo(x - w, base); g.lineTo(x + w, base); g.closePath(); g.fill(); }
      for (let i = 0; i < 8; i++) { const x = r() * P, h = 28 + r() * 22; g.fillRect(x - 1.5, base - h - 20, 3, h); for (let k = 0; k < 5; k++) { const a = -2.8 + k * .55; g.beginPath(); g.moveTo(x, base - h - 20); g.quadraticCurveTo(x + Math.cos(a) * 14, base - h - 20 + Math.sin(a) * 14 - 6, x + Math.cos(a) * 22, base - h - 20 + Math.sin(a) * 22 + 4); g.lineWidth = 2; g.strokeStyle = '#000'; g.stroke(); } }
    }
  } else if (bio === 'china') {
    if (!layer) { for (let i = 0; i < 9; i++) { const x = i * 100 + r() * 40, w = 90 + r() * 60, h = 60 + r() * 60; g.beginPath(); g.moveTo(x - w / 2, base); g.quadraticCurveTo(x - w * .15, base - h * .3, x - w * .08, base - h); g.quadraticCurveTo(x + w * .12, base - h * 1.05, x + w * .2, base - h * .55); g.quadraticCurveTo(x + w * .35, base - h * .2, x + w / 2, base); g.closePath(); g.fill(); } }
    else {
      hill(14, 3, 6, 1, 20);
      for (let i = 0; i < 4; i++) { const x = 60 + i * 225 + r() * 60, w = 46 + r() * 16, tiers = 3 + ((r() * 3) | 0); let y = base - 14; g.fillRect(x - w * .35, y - 10, w * .7, 10); y -= 10;
        for (let k = 0; k < tiers; k++) { const ww = w * (1 - k * .16), th = 13; g.beginPath(); g.moveTo(x - ww / 2 - 9, y - 2); g.quadraticCurveTo(x - ww * .3, y - 2, x - ww * .22, y - th); g.lineTo(x + ww * .22, y - th); g.quadraticCurveTo(x + ww * .3, y - 2, x + ww / 2 + 9, y - 2); g.lineTo(x + ww / 2 + 9, y); g.lineTo(x - ww / 2 - 9, y); g.closePath(); g.fill(); y -= th; g.fillRect(x - ww * .2, y, ww * .4, 7); y -= 7; }
        g.fillRect(x - 1, y - 14, 2, 14); }
      for (let i = 0; i < 12; i++) { const x = r() * P, w = 22 + r() * 20, h = 14 + r() * 10; g.fillRect(x, base - h, w, h); g.beginPath(); g.moveTo(x - 4, base - h); g.lineTo(x + w / 2, base - h - 9); g.lineTo(x + w + 4, base - h); g.closePath(); g.fill(); }
    }
  } else if (bio === 'forest') {
    if (!layer) { hill(36, 2, 6, .5, 54); hill(22, 4, 9, 2, 30); }
    else { hill(18, 3, 8, 1.2, 26); for (let x = 0; x < P; x += 12 + r() * 14) { const h = 50 + r() * 110, w = h * .34; for (let k = 0; k < 4; k++) { const yy = base - 16 - k * h * .2, ww = w * (1 - k * .2); g.beginPath(); g.moveTo(x - ww, yy); g.lineTo(x, yy - h * .34); g.lineTo(x + ww, yy); g.closePath(); g.fill(); } g.fillRect(x - 2, base - 20, 4, 20); } }
  }
  return c;
}

export class Renderer {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.dpr = 1; this.W = 0; this.H = 0;
    this.cam = { x: 0, y: 60, z: 1, shake: 0, sx: 0, sy: 0 }; this.cache = new Map();
    this.sk = [bakeSkyline(11, 30, 130, 20, 46, '#000', false), bakeSkyline(23, 50, 190, 26, 60, '#000', true)];
    this.skB = { city: this.sk, desert: [bakeFar('desert', 0), bakeFar('desert', 1)], china: [bakeFar('china', 0), bakeFar('china', 1)], forest: [bakeFar('forest', 0), bakeFar('forest', 1)] }; this.skT = {};
    this.newWorld((Math.random() * 1e9) | 0);
    this.skTint = null; this.stars = Array.from({ length: 70 }, (_, i) => { const r = rng(i * 17 + 3); return { x: r(), y: r() * .7, s: .6 + r() * 1.4, p: r() * 6 }; });
    this.pool = Array.from({ length: 420 }, () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 2, c: '#fff', g: 0, kind: 0 }));
    this.pi = 0; this.rings = []; this.floaters = []; this.ghost = []; this.hero = new Hero();
    this.t = 0; this.flash = 0; this.hitStop = 0; this.low = false; this.anchorFlash = null; this.camMode = 0;
    this.resize();
  }
  // a new random run of biomes (called for every run / attract loop)
  newWorld(seed) { this.seq = makeSeq(seed); this.bounds = [{ x: -1e9, b: this.seq(0).b }]; this.lastStage = 0; this.cache.clear(); }
  biomeAt(x) { const B = this.bounds; for (let i = B.length - 1; i >= 0; i--) if (x >= B[i].x) return B[i].b; return B[0].b; }
  resize() {
    const r = this.cv.getBoundingClientRect(); this.dpr = Math.min(window.devicePixelRatio || 1, this.low ? 1.25 : 2);
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height);
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr);
  }
  emitP(n, x, y, o = {}) {
    for (let i = 0; i < n; i++) {
      const p = this.pool[this.pi = (this.pi + 1) % this.pool.length]; const a = (o.a ?? Math.random() * TAU) + (Math.random() - .5) * (o.spread ?? TAU), sp = (o.sp ?? 8) * (.4 + Math.random() * .8);
      p.on = true; p.x = x + (Math.random() - .5) * (o.jit ?? 0); p.y = y + (Math.random() - .5) * (o.jit ?? 0); p.vx = Math.cos(a) * sp + (o.vx ?? 0); p.vy = Math.sin(a) * sp + (o.vy ?? 0);
      p.life = p.max = (o.life ?? .6) * (.6 + Math.random() * .6); p.size = (o.size ?? 2) * (.6 + Math.random() * .8); p.c = o.c ?? '#fff'; p.g = o.g ?? 0; p.kind = o.kind ?? 0;
    }
  }
  // react to sim events (called by the controller)
  onEvent(e, s) {
    const c = this.cam;
    switch (e.type) {
      case 'attach': this.emitP(14, e.x, e.y, { sp: 9, life: .45, c: '#bff3ff', size: 2 }); this.rings.push({ x: e.x, y: e.y, t: 0, c: '#8fe9ff' }); c.shake = Math.max(c.shake, .25); if (e.combo > 1) this.floaters.push({ x: s.p.x, y: s.p.y + 3, t: 0, text: 'CHAIN x' + e.combo, c: '#ffd34d' }); break;
      case 'levelup': this.floaters.push({ x: e.x, y: e.y + 6, t: 0, text: 'SPEED UP  Lv' + e.level, c: '#ffd34d' }); this.flash = .14; c.shake = Math.max(c.shake, .3); this.rings.push({ x: e.x, y: e.y, t: 0, c: '#ffd34d' }); break;
      case 'power': this.emitP(30, e.x, e.y, { sp: 15, life: .7, c: ({ magnet: '#6bd0ff', shield: '#47ffa8', fever: '#ffb03d' })[e.type], size: 2.6 }); this.floaters.push({ x: e.x, y: e.y + 2, t: 0, text: ({ magnet: 'MAGNET', shield: 'SHIELD', fever: 'FEVER x2' })[e.type], c: '#fff' }); this.flash = .3; break;
      case 'shieldbreak': this.emitP(34, e.x, e.y, { sp: 16, life: .6, c: '#47ffa8', size: 2.8 }); this.cam.shake = .6; this.flash = .4; break;
      case 'token': this.emitP(8, e.x, e.y, { sp: 7, life: .4, c: '#ffe27a', size: 2 }); break;
      case 'ring': this.emitP(26, e.x, e.y, { sp: 14, life: .6, c: '#ff7ad9', size: 2.4 }); this.floaters.push({ x: e.x, y: e.y + 2, t: 0, text: 'BOOST +' + e.bonus, c: '#ff9be6' }); this.flash = .25; break;
      case 'land': this.emitP(e.hard ? 20 : 9, e.x, e.y + .2, { a: Math.PI / 2, spread: 2.6, sp: e.hard ? 12 : 6, life: .5, c: '#c9d3ee', size: 2.4, g: -8 }); c.shake = Math.max(c.shake, e.hard ? .6 : .12); break;
      case 'jump': this.emitP(10, e.x, e.y - 1.6, { a: Math.PI / 2, spread: 2.6, sp: 7, life: .35, c: '#c9d3ee', size: 2, g: -4 }); this.rings.push({ x: e.x, y: e.y - 1.7, t: 0, c: '#dfe9ff' }); this.hero.jumpT = .2; break;
      case 'milestone': this.floaters.push({ x: e.x + 6, y: e.y + 8, t: 0, text: e.m + ' M!', c: '#ffd34d' }); this.floaters.push({ x: e.x + 6, y: e.y + 5, t: 0, text: '+' + e.bonus, c: '#7dffb2' }); this.flash = .12; this.cam.shake = Math.max(this.cam.shake, .2); this.emitP(24, e.x + 4, e.y + 2, { sp: 14, life: .8, c: '#ffd34d', size: 2.4 }); break;
      case 'shoot': this.hero.shootT = .25; break;
      case 'bonus': this.floaters.push({ x: e.x, y: e.y + 4, t: 0, text: e.text, c: '#7dffb2' }); break;
      case 'crash': this.emitP(36, e.x, e.y, { sp: 16, life: .8, c: '#ff8a5c', size: 3, g: -14 }); this.emitP(18, e.x, e.y, { sp: 10, life: .6, c: '#fff', size: 2 }); c.shake = 1.6; this.flash = .6; this.hitStop = .09; break;
      case 'webmiss': this.hero.shootT = .15; break;
      case 'slide': this.emitP(10, e.x, e.y - 1.7, { a: Math.PI * .9, spread: 1, sp: 7, life: .4, c: '#ffd34d', size: 1.8, g: -4 }); break;
      case 'dive': this.emitP(16, e.x, e.y, { a: Math.PI / 2, spread: 1.2, sp: 9, life: .35, c: '#bff3ff', size: 1.6 }); c.shake = Math.max(c.shake, .15); break;
      case 'roll': this.emitP(18, e.x, e.y + .3, { a: Math.PI / 2, spread: 2.8, sp: 10, life: .5, c: '#dfe6ff', size: 2.4, g: -9 }); this.rings.push({ x: e.x, y: e.y + 1, t: 0, c: '#ffd34d' }); break;
      case 'climb': this.emitP(8, e.x, e.y, { a: Math.PI / 2, spread: 2, sp: 4, life: .4, c: '#c9d3ee', size: 2, g: -6 }); break;
      case 'flip': this.emitP(14, e.x, e.y, { sp: 8, life: .4, c: '#ff9be6', size: 2 }); this.rings.push({ x: e.x, y: e.y, t: 0, c: '#ff9be6' }); break;
      case 'trick': this.floaters.push({ x: e.x, y: e.y + 3.5, t: 0, text: e.text, c: '#7dffb2' }); this.emitP(10, e.x, e.y, { sp: 8, life: .5, c: '#7dffb2', size: 2 }); break;
    }
  }
  cacheFor(b, tower) {
    let e = this.cache.get(b.id);
    if (!e) { e = tower ? { body: bakeTower(b, 3.6) } : bakeBuilding(b, 6.2, this.biomeAt(b.x)); e.id = b.id; this.cache.set(b.id, e); if (this.cache.size > 60) { const k = this.cache.keys().next().value; this.cache.delete(k); } }
    return e;
  }
  // world->screen
  X(x) { return (x - this.cam.x) * this.S + this.cam.sx; }
  Y(y) { return (this.cam.y - y) * this.S + this.cam.sy; }
  updateCam(s, dt, mode) {
    const c = this.cam, p = s.p, sp = s.speed;
    const targetZ = clamp(1 - (Math.abs(p.vx) - 14) * .0085, .78, 1); c.z += (targetZ - c.z) * Math.min(1, dt * 2.2);
    const viewH = (s.attract ? 70 : 78) / c.z; this.S = this.H / viewH; const viewW = this.W / this.S;
    const lead = clamp(p.vx * .55, 5, 12);
    const tx = s.attract ? p.x - viewW * .5 : p.x - viewW * .3 + lead * .5, ty = s.attract ? p.y + viewH * .44 : Math.max(p.y + viewH * .4, viewH * .93);
    const k = mode === 'snap' ? 1 : Math.min(1, dt * 7);
    c.x += (tx - c.x) * k; const yk = Math.min(1, dt * (s.grounded ? 3.2 : 4.2)); c.y += (ty + 0 - c.y) * (mode === 'snap' ? 1 : yk);
    c.shake = Math.max(0, c.shake - dt * 3.2); const a = c.shake * 7;
    c.sx = (Math.random() - .5) * a; c.sy = (Math.random() - .5) * a;
  }
  stepFx(dt, s) {
    for (const p of this.pool) if (p.on) { p.life -= dt; if (p.life <= 0) { p.on = false; continue; } p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    for (const r of this.rings) r.t += dt; this.rings = this.rings.filter(r => r.t < .5);
    for (const f of this.floaters) f.t += dt; this.floaters = this.floaters.filter(f => f.t < 1.1);
    this.flash = Math.max(0, this.flash - dt * 2.4);
    // ghost trail
    if (s.speed > 24 && !s.over) { this.ghost.push({ x: s.p.x, y: s.p.y, t: 0, pose: this.hero.snapshot() }); }
    for (const gh of this.ghost) gh.t += dt; this.ghost = this.ghost.filter(gh => gh.t < .28);
    if (this.ghost.length > 8) this.ghost.shift();
    if (s.grounded && s.slideT > 0 && Math.random() < dt * 50) this.emitP(1, s.p.x - .5, s.p.y - 1.75, { a: Math.PI * .75, spread: .6, sp: 6, life: .3, c: '#ffd34d', size: 1.5, g: -5 });
    // run dust
    if (s.grounded && s.phase === 'run' && Math.random() < dt * 16) this.emitP(1, s.p.x - .6, s.p.y - 1.75, { a: Math.PI * .85, spread: .8, sp: 4, life: .35, c: '#b9c4e2', size: 1.8, g: -3 });
    if (s.speed > 22 && !s.grounded && Math.random() < dt * 40) this.emitP(1, s.p.x - 1, s.p.y, { a: Math.PI, spread: .5, sp: 3, life: .3, c: '#8fe9ff', size: 1.4 });
  }
  draw(s, dt, hud = {}) {
    const g = this.g, W = this.W, H = this.H; this.t += dt; const night = this.pal ? this.pal.night : 0;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const tr = clamp(s.p.vy * .0006 + (s.web.st === 'attached' ? (s.p.x - s.web.ax) * .0006 : 0), -.02, .02); this.roll = (this.roll || 0) + (tr - (this.roll || 0)) * Math.min(1, dt * 4);
    g.save(); g.translate(W / 2, H / 2); g.rotate(this.roll); g.scale(1.045, 1.045); g.translate(-W / 2, -H / 2);
    this._rt = 0; const pal = this.pal = palAt(s.attract ? s.dist : s.t * 40, this.seq); if (pal.stage < this.lastStage) this.newWorld((Math.random() * 1e9) | 0);
    while (this.lastStage < pal.stage) { this.lastStage++; this.bounds.push({ x: s.p.x + 135, b: this.seq(this.lastStage).b }); }
    this.drawSky(g, pal, s);
    // far skylines (parallax)
    this.farLayers(g, pal, 0, .08, pal.far2, .95, H * .64); this.farLayers(g, pal, 1, .16, pal.far, 1, H * .72);
    // towers
    const S = this.S, cam = this.cam;
    { let n = 0; for (const b of s.builds) { if (n >= 1) break; if (b.x > this.cam.x + 110 || b.x < this.cam.x || this.cache.has(b.id)) continue; this.cacheFor(b, false); n++; } } // spread the bake cost: one building per frame, well before it scrolls into view
    for (const t of s.towers) {
      const x0 = this.X(t.x); if (x0 > W + 10 || x0 + t.w * S < -10 || this.biomeAt(t.x) !== 'city') continue;
      const e = this.cacheFor(t, true), y0 = this.Y(t.h);
      g.drawImage(e.body, x0, y0, t.w * S, t.h * S);
      g.globalAlpha = pal.ta + .38; g.fillStyle = pal.tw; g.fillRect(x0, y0, t.w * S, t.h * S); g.globalAlpha = 1;
      if (night > .3) { g.globalAlpha = (night - .3) * .9; g.fillStyle = t.neon; g.fillRect(x0, y0, t.w * S, 2); g.globalAlpha = 1; }
    }
    // haze band behind buildings
    const hz = g.createLinearGradient(0, this.Y(34), 0, this.Y(0) + 40); hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(1, pal.bot); g.globalAlpha = .55; g.fillStyle = hz; g.fillRect(0, this.Y(34), W, H); g.globalAlpha = 1;
    // buildings
    for (const b of s.builds) {
      const x0 = this.X(b.x); if (x0 > W + 10 || x0 + b.w * S < -10) continue;
      const e = this.cacheFor(b, false), y0 = this.Y(b.h), bw = b.w * S, bh = b.h * S, mm = (e.m || 0) * S;
      g.drawImage(e.body, x0, y0 - mm, bw, bh + mm);
      g.globalAlpha = pal.ta * .8; g.fillStyle = pal.tint; g.fillRect(x0, y0, bw, bh); g.globalAlpha = 1;
      g.globalAlpha = .18 + pal.night * .82; g.drawImage(e.lit, x0, y0 - mm, bw, bh + mm); g.globalAlpha = 1;
      if (b.sign) this.drawSign(g, b, x0, y0, bw, bh, pal);
      for (const o of b.props) this.drawProp(g, o, b, pal);
    }
    this.drawStreet(g, pal); this.atmos(g, pal);
    // rings (boost), tokens
    for (const r of s.ringsL) if (!r.taken) { const x = this.X(r.x); if (x > -60 && x < W + 60) this.drawBoost(g, r); }
    for (const o of s.powL) if (!o.taken) { const x = this.X(o.x); if (x > -60 && x < W + 60) this.drawPower(g, o); }
    for (const t of s.tokensL) if (!t.taken) { const x = this.X(t.x); if (x > -20 && x < W + 20) this.drawToken(g, t); }
    for (const h of s.haz) { const x = this.X(h.x); if (x > -120 && x < W + 120) this.drawHaz(g, h, pal); }
    // aim assist
    if (s.preview && s.web.st === 'none' && !s.over) { const x = this.X(s.preview.x), y = this.Y(s.preview.y), pr = 7 + Math.sin(this.t * 7) * 1.5; g.strokeStyle = 'rgba(143,233,255,.55)'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, pr, 0, TAU); g.stroke(); g.fillStyle = 'rgba(143,233,255,.8)'; g.beginPath(); g.arc(x, y, 2, 0, TAU); g.fill(); }
    // ghost
    for (const gh of this.ghost) { g.globalAlpha = (1 - gh.t / .28) * .22; this.hero.drawPose(g, this, gh.x, gh.y, gh.pose, '#35e0ff'); } g.globalAlpha = 1;
    // web
    this.drawWeb(g, s);
    this.hero.update(dt, s, this); this.hero.draw(g, this, s);
    // particles
    for (const p of this.pool) if (p.on) { const a = p.life / p.max; g.globalAlpha = a; g.fillStyle = p.c; const x = this.X(p.x), y = this.Y(p.y), r = p.size * (.5 + a * .6); g.fillRect(x - r, y - r, r * 2, r * 2); } g.globalAlpha = 1;
    for (const r of this.rings) { const a = r.t / .5; g.strokeStyle = r.c; g.globalAlpha = 1 - a; g.lineWidth = 2; g.beginPath(); g.arc(this.X(r.x), this.Y(r.y), 6 + a * 40, 0, TAU); g.stroke(); } g.globalAlpha = 1;
    g.font = '800 15px system-ui,sans-serif'; g.textAlign = 'center';
    if (!s.attract) for (const f of this.floaters) { const a = f.t / 1.1; g.globalAlpha = 1 - a * a; g.fillStyle = f.c; g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 3; const x = this.X(f.x), y = this.Y(f.y) - a * 36; g.strokeText(f.text, x, y); g.fillText(f.text, x, y); } g.globalAlpha = 1;
    this.drawSpeedLines(g, s);
    g.restore();
    // vignette + flash
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .35, W / 2, H / 2, Math.max(W, H) * .75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(3,6,18,${.42 + Math.min(.25, Math.max(0, s.speed - 20) * .02)})`); g.fillStyle = vg; g.fillRect(0, 0, W, H);
    if (this.flash > 0) { g.fillStyle = `rgba(255,255,255,${this.flash * .5})`; g.fillRect(0, 0, W, H); }
  }
  drawSky(g, pal, s) {
    const W = this.W, H = this.H; const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, pal.top); gr.addColorStop(.5, pal.mid); gr.addColorStop(1, pal.bot); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    if (pal.night > .15) { g.fillStyle = '#fff'; for (const st of this.stars) { g.globalAlpha = (pal.night - .1) * (.4 + .6 * Math.abs(Math.sin(this.t * 1.2 + st.p))); g.fillRect(st.x * W, st.y * H, st.s, st.s); } g.globalAlpha = 1; }
    // sun / moon
    const sx = W * .72 - (this.cam.x * .01 % 40), sy = H * .2; const sg = g.createRadialGradient(sx, sy, 2, sx, sy, 90); sg.addColorStop(0, pal.sun); sg.addColorStop(.25, pal.sun); sg.addColorStop(1, 'rgba(255,255,255,0)');
    g.globalAlpha = .9; g.fillStyle = sg; g.beginPath(); g.arc(sx, sy, 90, 0, TAU); g.fill(); g.globalAlpha = 1; g.fillStyle = pal.sun; g.beginPath(); g.arc(sx, sy, 20, 0, TAU); g.fill();
    // soft clouds
    g.globalAlpha = .18 * (1 - pal.night * .6); g.fillStyle = '#fff'; for (let i = 0; i < 5; i++) { const x = ((i * 190 - this.cam.x * 1.4 * (.5 + i * .08)) % (W + 300) + W + 300) % (W + 300) - 150, y = H * (.12 + (i * .13) % .4); g.beginPath(); g.ellipse(x, y, 90, 12, 0, 0, TAU); g.ellipse(x + 40, y - 8, 60, 12, 0, 0, TAU); g.fill(); } g.globalAlpha = 1;
  }
  farLayers(g, pal, i, par, color, alpha, baseY) {
    if (pal.bioA === pal.bioB) return this.drawSkyline(g, pal.bioA, i, par, color, alpha, baseY);
    this.drawSkyline(g, pal.bioA, i, par, color, alpha * (1 - pal.e), baseY); this.drawSkyline(g, pal.bioB, i, par, color, alpha * pal.e, baseY);
  }
  drawSkyline(g, bio, i, par, color, alpha, baseY) {
    if (alpha < .01) return; const base = this.skB[bio][i], kk = bio + i, key = (this.pal.far + color);
    let tc = this.skT[kk];
    if (!tc || (tc.key !== key && this.t - tc.at > 1 && this._rt < 1)) { this._rt++; const c = tc?.c || mkCanvas(base.width, base.height), x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); x.drawImage(base, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height); x.globalCompositeOperation = 'source-over'; tc = this.skT[kk] = { c, key, at: this.t }; }
    const c = tc.c, W = this.W, sc = this.H / 760, cw = c.width * sc, off = ((this.cam.x * par * this.S * .22) % cw + cw) % cw, y = baseY - (this.cam.y - 60) * par * this.S * .05;
    g.globalAlpha = alpha; for (let x = -off; x < W; x += cw) g.drawImage(c, x, y - c.height * sc, cw, c.height * sc);
    g.fillStyle = color; g.fillRect(0, y - 1, W, this.H); g.globalAlpha = 1;
  }
  drawSign(g, b, x0, y0, bw, bh, pal) {
    const s = this.S, x = x0 + bw * .5, y = y0 + 4 * s; g.save(); g.translate(x, y); g.rotate(-Math.PI / 2); g.font = `800 ${Math.max(9, 2.2 * s)}px system-ui,sans-serif`; g.textAlign = 'left';
    g.fillStyle = b.sign.neon; g.globalAlpha = .35 + pal.night * .6; g.shadowColor = b.sign.neon; g.shadowBlur = pal.night * 10; g.fillText(b.sign.text, 0, 0); g.restore(); g.globalAlpha = 1; g.shadowBlur = 0;
  }
  // ---- danger language: everything that can kill you gets the same pulsing red dashed frame + a ⚠ marker
  danger(g, x, y, w, h, mark = true) {
    if (x > this.W + 60 || x + w < -60) return; const pulse = .5 + .5 * Math.sin(this.t * 6), pad = 3;
    g.save(); g.fillStyle = `rgba(255,40,70,${.12 + .1 * pulse})`; g.fillRect(x - pad, y - pad, w + pad * 2, h + pad * 2);
    g.strokeStyle = `rgba(255,80,100,${.8 + .2 * pulse})`; g.lineWidth = 2.5; g.shadowColor = '#ff2d4a'; g.shadowBlur = 10; g.setLineDash([9, 5]); g.lineDashOffset = -this.t * 40; g.strokeRect(x - pad, y - pad, w + pad * 2, h + pad * 2); g.restore();
    if (!mark) return; const cx = x + w / 2, cy = y - pad - 17 - pulse * 3, rr = 11; g.save(); g.shadowColor = '#ff2d4a'; g.shadowBlur = 8; g.fillStyle = '#ff2d4a'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(cx, cy - rr); g.lineTo(cx + rr * 1.1, cy + rr * .8); g.lineTo(cx - rr * 1.1, cy + rr * .8); g.closePath(); g.fill(); g.stroke(); g.shadowBlur = 0; g.fillStyle = '#fff'; g.font = '900 14px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('!', cx, cy + rr * .62); g.restore();
  }
  drawProp(g, o, b, pal) {
    this.drawProp0(g, o, b, pal);
    const S = this.S, x = this.X(o.x), yb = this.Y(b.h);
    if (o.type === 'ac') this.danger(g, x, yb - o.h * S, o.w * S, o.h * S);
    else if (o.type === 'gate') this.danger(g, x - 4, yb - (o.lift + o.bar) * S, o.w * S + 8, o.bar * S);
    else if (o.type === 'billboard') this.danger(g, x - 3, yb - (o.lift + o.h) * S - 3, o.w * S + 6, o.h * S + 6);
    else if (o.type === 'crane') { this.danger(g, x - o.arm * .35 * S, yb - (o.h + 1.3) * S, o.arm * 1.35 * S, 1.3 * S); }
  }
  drawProp0(g, o, b, pal) {
    const S = this.S, x = this.X(o.x), yb = this.Y(b.h); if (x > this.W + 80 || x < -160) return;
    if (o.type === 'ac') { g.fillStyle = '#7d8aa8'; g.fillRect(x, yb - o.h * S, o.w * S, o.h * S); g.fillStyle = '#9aa7c4'; g.fillRect(x, yb - o.h * S, o.w * S, 3); g.fillStyle = '#3a4560'; g.beginPath(); g.arc(x + o.w * S * .5, yb - o.h * S * .5, o.h * S * .32, 0, TAU); g.fill(); g.strokeStyle = '#59658a'; g.lineWidth = 1; for (let i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(x + o.w * S * .5 - o.h * S * .3, yb - o.h * S * .5 + i * 4); g.lineTo(x + o.w * S * .5 + o.h * S * .3, yb - o.h * S * .5 + i * 4); g.stroke(); } }
    else if (o.type === 'tank') { const w = o.w * S; g.fillStyle = '#2a3250'; g.fillRect(x + w * .15, yb - o.h * S, 2, o.h * S * .55); g.fillRect(x + w * .8, yb - o.h * S, 2, o.h * S * .55); g.fillStyle = '#6b5a4a'; g.fillRect(x, yb - o.h * S, w, o.h * S * .62); g.fillStyle = '#8a7561'; g.fillRect(x, yb - o.h * S, w, 3); g.beginPath(); g.moveTo(x - 2, yb - o.h * S); g.lineTo(x + w / 2, yb - o.h * S - w * .35); g.lineTo(x + w + 2, yb - o.h * S); g.fillStyle = '#4a3e33'; g.fill(); }
    else if (o.type === 'antenna') { g.strokeStyle = '#8b97b8'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, yb); g.lineTo(x, yb - o.h * S); g.stroke(); const on = Math.sin(this.t * 4 + o.x) > 0; g.fillStyle = on ? '#ff3d4a' : '#5a1b22'; g.beginPath(); g.arc(x, yb - o.h * S, 3, 0, TAU); g.fill(); if (on) { g.globalAlpha = .3; g.beginPath(); g.arc(x, yb - o.h * S, 9, 0, TAU); g.fill(); g.globalAlpha = 1; } }
    else if (o.type === 'billboard') {
      const w = o.w * S, h = o.h * S, y0 = yb - (o.lift + o.h) * S; g.fillStyle = '#242c46'; g.fillRect(x + w * .2, yb - o.lift * S, 3, o.lift * S); g.fillRect(x + w * .8, yb - o.lift * S, 3, o.lift * S);
      g.fillStyle = '#0d1226'; g.fillRect(x - 3, y0 - 3, w + 6, h + 6); const gr = g.createLinearGradient(x, y0, x, y0 + h); gr.addColorStop(0, o.neon); gr.addColorStop(1, '#10162c'); g.globalAlpha = .45 + pal.night * .5; g.fillStyle = gr; g.fillRect(x, y0, w, h); g.globalAlpha = 1;
      g.font = `900 ${Math.max(10, h * .26)}px system-ui,sans-serif`; g.textAlign = 'center'; g.fillStyle = '#fff'; g.shadowColor = o.neon; g.shadowBlur = 8; g.fillText(o.text, x + w / 2, y0 + h * .56); g.shadowBlur = 0;
      g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(x + w * .2, y0 + h * .7, w * .6, 2);
      // hazard chevrons so the danger reads
      g.fillStyle = '#ffcf3a'; for (let i = 0; i < 6; i++) g.fillRect(x - 3 + i * (w + 6) / 6, y0 + h + 3, (w + 6) / 12, 3);
    } else if (o.type === 'gate') {
      const w = o.w * S, ph = o.h * S, y0 = yb - (o.lift + o.bar) * S, bh = o.bar * S, neon = o.neon;
      g.fillStyle = '#1b2442'; g.fillRect(x - 4, yb - ph, 6, ph); g.fillRect(x + w - 2, yb - ph, 6, ph); g.fillStyle = neon; g.globalAlpha = .6 + pal.night * .4; g.fillRect(x - 1, yb - ph, 2, ph); g.fillRect(x + w + 1, yb - ph, 2, ph); g.globalAlpha = 1;
      g.fillStyle = '#10162c'; g.fillRect(x - 4, y0, w + 8, bh); g.fillStyle = '#ffcf3a'; const n = 8; for (let i = 0; i < n; i += 2) { g.beginPath(); g.moveTo(x - 4 + i * (w + 8) / n, y0); g.lineTo(x - 4 + (i + 1) * (w + 8) / n, y0); g.lineTo(x - 4 + (i + 0.4) * (w + 8) / n, y0 + bh); g.lineTo(x - 4 + (i - 0.6) * (w + 8) / n, y0 + bh); g.closePath(); g.fill(); }
      g.shadowColor = neon; g.shadowBlur = 12 * (.4 + pal.night); g.fillStyle = neon; g.fillRect(x - 4, y0 - 2, w + 8, 2); g.fillRect(x - 4, y0 + bh, w + 8, 2); g.shadowBlur = 0;
      g.font = `900 ${Math.max(9, S * .9)}px system-ui,sans-serif`; g.textAlign = 'center'; g.fillStyle = '#fff'; g.fillText('▼', x + w / 2, y0 - 7);
    } else if (o.type === 'crane') {
      const mw = Math.max(5, o.w * S * 1.3), mh = o.h * S, jx0 = x - o.arm * .35 * S, jx1 = x + o.arm * S, jy = yb - mh;
      g.strokeStyle = '#e8a721'; g.lineWidth = 2; g.strokeRect(x - mw / 2 + o.w * S / 2, jy, mw, mh); for (let i = 0; i < 8; i++) { const y1 = jy + i * mh / 8, y2 = y1 + mh / 8; g.beginPath(); g.moveTo(x - mw / 2 + o.w * S / 2, i % 2 ? y1 : y2); g.lineTo(x + mw / 2 + o.w * S / 2, i % 2 ? y2 : y1); g.stroke(); }
      g.fillStyle = '#e8a721'; g.fillRect(jx0, jy - 6, jx1 - jx0, 6); g.strokeStyle = '#ffd24a'; g.beginPath(); g.moveTo(jx0, jy - 6); g.lineTo(x + o.w * S / 2, jy - 26); g.lineTo(jx1, jy - 6); g.stroke();
      g.fillStyle = '#c33'; for (let i = 0; i < 6; i++) g.fillRect(jx0 + i * (jx1 - jx0) / 6, jy - 6, (jx1 - jx0) / 12, 6);
      g.strokeStyle = '#999'; g.lineWidth = 1; g.beginPath(); g.moveTo(jx1 - 14, jy); g.lineTo(jx1 - 14, jy + 22); g.stroke(); g.fillStyle = '#333'; g.fillRect(jx1 - 18, jy + 22, 8, 7);
      if (Math.sin(this.t * 4) > 0) { g.fillStyle = '#ff3d4a'; g.beginPath(); g.arc(x + o.w * S / 2, jy - 26, 3, 0, TAU); g.fill(); }
    }
  }
  drawStreet(g, pal) {
    const y = this.Y(2), H = this.H, W = this.W; if (y > H + 400) return;
    const y0 = this.Y(30), gr = g.createLinearGradient(0, y0, 0, Math.max(y0 + 10, y + 30)); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, pal.bot); g.globalAlpha = .88; g.fillStyle = gr; g.fillRect(0, y0, W, H); g.globalAlpha = 1;
    // traffic streaks (city only)
    if (pal.bioA === 'city' || pal.bioB === 'city') for (let i = 0; i < 14; i++) { const sp = 18 + (i % 5) * 10, xx = ((i * 97 - this.cam.x * this.S * (.3 + (i % 3) * .08) - this.t * sp * (i % 2 ? 1 : -1)) % (W + 100) + W + 100) % (W + 100) - 50, yy = Math.min(H - 4, y + 6 + (i % 4) * 5); g.fillStyle = i % 2 ? '#ff4a4a' : '#ffe9a8'; g.globalAlpha = .75; g.fillRect(xx, yy, 14, 2); g.globalAlpha = .25; g.fillRect(xx - 12, yy - 1, 40, 4); } g.globalAlpha = 1;
  }
  // biome weather: sand wind (desert), lanterns + petals (china), fireflies + leaves (forest). glows are pre-baked sprites (no gradients per frame)
  glowSprite(key, rgb) { this.gl ||= {}; if (!this.gl[key]) { const c = mkCanvas(48, 48), x = c.getContext('2d'), gr = x.createRadialGradient(24, 24, 1, 24, 24, 24); gr.addColorStop(0, `rgba(${rgb},.9)`); gr.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = gr; x.fillRect(0, 0, 48, 48); this.gl[key] = c; } return this.gl[key]; }
  atmos(g, pal) {
    const W = this.W, H = this.H, t = this.t, cx = this.cam.x * this.S, wrap = (v, m) => ((v % m) + m) % m;
    const lay = (bio, w) => { if (w < .03) return; g.save();
      if (bio === 'desert') { g.fillStyle = pal.night > .5 ? '#9a8aa8' : '#f3dca4'; for (let i = 0; i < 16; i++) { const x = wrap(i * 137 - t * (260 + (i % 5) * 90) - cx * .6, W + 80) - 40, y = (i * 61 % 100) / 100 * H * .85 + Math.sin(t * 1.3 + i) * 6; g.globalAlpha = w * (.12 + (i % 4) * .05); g.fillRect(x, y, 14 + (i % 4) * 8, 1.5); } }
      else if (bio === 'china') { const gl = this.glowSprite('lan', '255,150,60');
        for (let i = 0; i < 5; i++) { const x = wrap(i * 173 - cx * .12 + Math.sin(t * .5 + i) * 18, W + 60) - 30, y = H * .78 - ((t * 14 + i * 97) % (H * .75)), a = Math.max(0, Math.min(1, (H * .78 - y) / 60) * Math.min(1, y / 80 + .3)); if (a <= 0) continue; g.globalAlpha = w * a * .95; g.drawImage(gl, x - 22, y - 22, 44, 44); g.fillStyle = '#ff5a3a'; g.fillRect(x - 5, y - 7, 10, 13); g.fillStyle = '#ffd27a'; g.fillRect(x - 5, y - 7, 10, 2); }
        for (let i = 0; i < 12; i++) { const x = wrap(i * 79 - t * (30 + i % 4 * 10) - cx * .5, W + 40) - 20, y = wrap(t * (28 + i % 5 * 8) + i * 53, H + 20) - 10, k = Math.sin(t * 3 + i); g.globalAlpha = w * .75; g.fillStyle = i % 3 ? '#ffc2d4' : '#fff0f4'; g.fillRect(x, y, 5 - Math.abs(k) * 2, 3); } }
      else if (bio === 'forest') { const ff = Math.max(pal.night, .25), gl = this.glowSprite('ff', '230,255,140');
        for (let i = 0; i < 10; i++) { const x = wrap(i * 151 - cx * .3 + Math.sin(t * .8 + i * 2) * 26, W + 40) - 20, y = H * (.3 + (i * 37 % 55) / 100) + Math.cos(t * .9 + i) * 14; g.globalAlpha = w * ff * (.35 + .65 * Math.abs(Math.sin(t * 1.7 + i))); g.drawImage(gl, x - 9, y - 9, 18, 18); }
        for (let i = 0; i < 9; i++) { const x = wrap(i * 113 - t * (40 + i % 3 * 12) - cx * .55, W + 40) - 20, y = wrap(t * (36 + i % 4 * 9) + i * 71, H + 20) - 10, k = Math.sin(t * 3 + i); g.globalAlpha = w * .8; g.fillStyle = i % 3 ? '#8fd070' : '#e0a040'; g.fillRect(x, y, 6 - Math.abs(k) * 3, 3); } }
      g.restore(); };
    if (pal.bioA === pal.bioB) lay(pal.bioA, 1); else { lay(pal.bioA, 1 - pal.e); lay(pal.bioB, pal.e); }
  }
  drawToken(g, t) {
    const x = this.X(t.x), y = this.Y(t.y) + Math.sin(this.t * 3 + t.x) * 2, w = Math.abs(Math.cos(this.t * 3 + t.x * .5)) * .75 + .25, r = this.S * .95;
    g.save(); g.translate(x, y); g.scale(w, 1); g.fillStyle = 'rgba(255,200,60,.25)'; g.beginPath(); g.arc(0, 0, r * 1.5, 0, TAU); g.fill();
    g.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); const gr = g.createLinearGradient(0, -r, 0, r); gr.addColorStop(0, '#fff3a8'); gr.addColorStop(1, '#f0a400'); g.fillStyle = gr; g.fill(); g.strokeStyle = '#a96d00'; g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = '#a96d00'; g.lineWidth = 1; g.beginPath(); for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI; g.moveTo(Math.cos(a) * r * .7, Math.sin(a) * r * .7); g.lineTo(-Math.cos(a) * r * .7, -Math.sin(a) * r * .7); } g.stroke(); g.beginPath(); g.arc(0, 0, r * .38, 0, TAU); g.stroke(); g.restore();
  }
  drawPower(g, o) {
    const C = { magnet: ['#6bd0ff', '#2a6fff'], shield: ['#47ffa8', '#12a068'], fever: ['#ffd23d', '#ff6a1a'] }[o.type], x = this.X(o.x), y = this.Y(o.y) + Math.sin(this.t * 3 + o.x) * this.S * .35, r = this.S * 1.7;
    g.save(); g.translate(x, y); const gl = g.createRadialGradient(0, 0, r * .3, 0, 0, r * 2.2); gl.addColorStop(0, C[0] + 'aa'); gl.addColorStop(1, C[0] + '00'); g.fillStyle = gl; g.fillRect(-r * 2.2, -r * 2.2, r * 4.4, r * 4.4);
    const bg = g.createLinearGradient(0, -r, 0, r); bg.addColorStop(0, C[0]); bg.addColorStop(1, C[1]); g.fillStyle = bg; g.strokeStyle = '#fff'; g.lineWidth = 2.2; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = r * .22; g.lineCap = 'round'; g.lineJoin = 'round';
    if (o.type === 'magnet') { g.beginPath(); g.arc(0, -r * .05, r * .46, Math.PI, 0); g.lineTo(r * .46, r * .42); g.moveTo(-r * .46, -r * .05); g.lineTo(-r * .46, r * .42); g.stroke(); }
    else if (o.type === 'shield') { g.beginPath(); g.moveTo(0, -r * .58); g.lineTo(r * .48, -r * .34); g.lineTo(r * .4, r * .22); g.lineTo(0, r * .6); g.lineTo(-r * .4, r * .22); g.lineTo(-r * .48, -r * .34); g.closePath(); g.fill(); }
    else { g.beginPath(); g.moveTo(r * .1, -r * .62); g.lineTo(-r * .34, r * .08); g.lineTo(-r * .02, r * .08); g.lineTo(-r * .1, r * .62); g.lineTo(r * .36, -r * .12); g.lineTo(r * .04, -r * .12); g.closePath(); g.fill(); }
    g.restore();
  }
  drawBoost(g, o) { const x = this.X(o.x), y = this.Y(o.y), r = this.S * 3.2; g.save(); g.translate(x, y); for (let i = 0; i < 3; i++) { g.strokeStyle = `rgba(255,122,217,${.9 - i * .25})`; g.lineWidth = 3 - i * .7; g.beginPath(); g.ellipse(0, 0, r * (.55 + (i * .12) + Math.sin(this.t * 4) * .03), r, 0, 0, TAU); g.stroke(); } g.globalAlpha = .12; g.fillStyle = '#ff7ad9'; g.beginPath(); g.ellipse(0, 0, r * .6, r, 0, 0, TAU); g.fill(); g.restore(); }
  drawHaz(g, h, pal) {
    this.drawHaz0(g, h, pal); const S = this.S; this.danger(g, this.X(h.x - h.hw), this.Y(h.y + h.hh), h.hw * 2 * S, h.hh * 2 * S);
  }
  drawHaz0(g, h, pal) {
    const x = this.X(h.x), y = this.Y(h.y), S = this.S;
    if (h.type === 'heli') {
      g.save(); g.translate(x, y); if (h.dir < 0) g.scale(-1, 1); const w = h.hw * S;
      g.globalAlpha = .13 + pal.night * .1; const cone = g.createLinearGradient(0, 0, 0, 160); cone.addColorStop(0, '#fff7c2'); cone.addColorStop(1, 'rgba(255,247,194,0)'); g.fillStyle = cone; g.beginPath(); g.moveTo(w * .3, 6); g.lineTo(-w * .5, 150); g.lineTo(w * 1.1, 150); g.fill(); g.globalAlpha = 1;
      g.fillStyle = '#2b3652'; g.beginPath(); g.ellipse(0, 0, w * .6, w * .32, 0, 0, TAU); g.fill(); g.fillStyle = '#7ad7ff'; g.beginPath(); g.ellipse(w * .25, -w * .02, w * .28, w * .2, 0, 0, TAU); g.fill();
      g.fillStyle = '#2b3652'; g.fillRect(-w * 1.1, -w * .08, w * .6, w * .1); g.fillRect(-w * 1.1, -w * .26, 4, w * .26);
      g.strokeStyle = '#8895b8'; g.lineWidth = 2; g.beginPath(); g.moveTo(-w * .5, w * .38); g.lineTo(w * .5, w * .38); g.moveTo(-w * .3, w * .3); g.lineTo(-w * .3, w * .38); g.moveTo(w * .3, w * .3); g.lineTo(w * .3, w * .38); g.stroke();
      g.strokeStyle = 'rgba(200,215,240,.55)'; g.lineWidth = 3; const rr = (this.t * 40) % 1; g.beginPath(); g.moveTo(-w * 1.05 * (.4 + rr * .6), -w * .36); g.lineTo(w * 1.05 * (.4 + rr * .6), -w * .36); g.stroke();
      g.fillStyle = Math.sin(this.t * 8) > 0 ? '#ff3d4a' : '#551'; g.beginPath(); g.arc(-w * 1.1, -w * .26, 3, 0, TAU); g.fill(); g.restore();
    } else if (h.type === 'drone') {
      const w = h.hw * S; g.save(); g.translate(x, y); g.fillStyle = '#1a2038'; g.beginPath(); g.ellipse(0, 0, w * .55, w * .32, 0, 0, TAU); g.fill(); g.strokeStyle = '#46527a'; g.lineWidth = 3; g.beginPath(); g.moveTo(-w, -w * .3); g.lineTo(w, -w * .3); g.stroke();
      g.fillStyle = 'rgba(180,200,240,.5)'; for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * w, -w * .34, w * .46 * (.5 + .5 * Math.abs(Math.sin(this.t * 30 + sx))), 2.5, 0, 0, TAU); g.fill(); }
      g.fillStyle = '#ff2d55'; g.shadowColor = '#ff2d55'; g.shadowBlur = 10; g.beginPath(); g.arc(0, 0, w * .16, 0, TAU); g.fill(); g.shadowBlur = 0; g.restore();
    } else if (h.type === 'gondola') {
      const w = h.hw * S, hh = h.hh * S, ang = h.ang || 0; g.save(); g.translate(x, y); g.strokeStyle = '#6c7898'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-w, -hh); g.lineTo(-w * .6, -400); g.moveTo(w, -hh); g.lineTo(w * .6, -400); g.stroke(); g.rotate(ang);
      g.fillStyle = '#d9dff0'; g.fillRect(-w, -hh, w * 2, hh * 2); g.fillStyle = '#ff6a3d'; for (let i = 0; i < 8; i++) g.fillRect(-w + i * w / 4, hh * .3, w / 8, hh * .7); g.strokeStyle = '#6c7898'; g.lineWidth = 2; g.strokeRect(-w, -hh - 8, w * 2, 8); g.restore();
    }
  }
  drawWeb(g, s) {
    const w = s.web; if (w.st === 'none') return; const hx = this.hero.handX, hy = this.hero.handY; let ax = this.X(w.ax), ay = this.Y(w.ay);
    if (w.st === 'flying') { const k = Math.min(1, w.t / K.WEB_TRAVEL); ax = hx + (ax - hx) * k; ay = hy + (ay - hy) * k; }
    g.lineCap = 'round'; g.strokeStyle = 'rgba(160,235,255,.35)'; g.lineWidth = 5; g.beginPath(); g.moveTo(hx, hy); g.lineTo(ax, ay); g.stroke(); g.strokeStyle = '#f2fbff'; g.lineWidth = 1.7; g.beginPath(); g.moveTo(hx, hy); g.lineTo(ax, ay); g.stroke();
    if (w.st === 'attached') { g.fillStyle = '#fff'; g.beginPath(); g.arc(ax, ay, 3.5, 0, TAU); g.fill(); g.strokeStyle = 'rgba(200,240,255,.7)'; g.lineWidth = 1; for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax + Math.cos(a) * 12, ay + Math.sin(a) * 12); g.stroke(); } g.beginPath(); g.arc(ax, ay, 7, 0, TAU); g.stroke(); }
  }
  drawSpeedLines(g, s) {
    const sp = s.speed; if (sp < 22) return; const a = clamp((sp - 22) / 20, 0, 1) * .45, W = this.W, H = this.H; const ang = Math.atan2(-s.p.vy * .6, s.p.vx);
    g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.globalAlpha = a; g.beginPath(); const cx = Math.cos(ang), cy = Math.sin(ang);
    for (let i = 0; i < 16; i++) { const k = (i * .6180339 + this.t * (1.6 + (i % 3) * .5)) % 1, x = ((i * 53.7) % 1) * W * 1.1 - W * .05, y = ((i * 31.3 + k * 17) % 1) * H, len = 40 + (i % 4) * 30; const xx = x - k * W * .3 * cx; g.moveTo(xx, y); g.lineTo(xx - cx * len, y - cy * len); }
    g.stroke(); g.globalAlpha = 1;
  }
}

// -------------------------------------------------------------------- hero ("Web Runner" original suit)
const SUITS = {
  nova: { deco: 'none', suit: '#22305f', suit2: '#101a3a', mid: '#34478a', acc: '#35e0ff', acc2: '#8a5cff', visor: '#eaffff', glove: '#35e0ff' },
  ember: { deco: 'horns', suit: '#4a1f24', suit2: '#25101a', mid: '#6d2f38', acc: '#ff8a3d', acc2: '#ffd23d', visor: '#fff3d8', glove: '#ff8a3d' },
  jade: { deco: 'crest', suit: '#17503f', suit2: '#0b2a20', mid: '#25725a', acc: '#47ffa8', acc2: '#d6ff4a', visor: '#e6fff3', glove: '#47ffa8' },
  frost: { deco: 'crest', suit: '#2b5d86', suit2: '#122f4a', mid: '#4a8fc2', acc: '#9be7ff', acc2: '#ffffff', visor: '#ffffff', glove: '#9be7ff' },
  royal: { deco: 'crown', suit: '#45246b', suit2: '#1f0f33', mid: '#6a38a0', acc: '#d66bff', acc2: '#6bd0ff', visor: '#fff0ff', glove: '#d66bff' },
  shadow: { deco: 'ears', suit: '#1c1c26', suit2: '#0a0a10', mid: '#33334a', acc: '#ff3d71', acc2: '#ff9db8', visor: '#ff9db8', glove: '#ff3d71' },
  gold: { deco: 'halo', suit: '#383838', suit2: '#161616', mid: '#555555', acc: '#ffcf4a', acc2: '#ffffff', visor: '#fffbe0', glove: '#ffcf4a' },
  rose: { deco: 'horns', suit: '#7a2150', suit2: '#3d0f2a', mid: '#b03a7c', acc: '#ff9be6', acc2: '#ffd1f2', visor: '#fff0fa', glove: '#ff9be6' }
};
export function drawSuitPreview(cv, key) {
  const g = cv.getContext('2d'), h = new Hero(); h.setSuit(key); g.clearRect(0, 0, cv.width, cv.height);
  const S = cv.height / 4.1, cx = cv.width * .5, cy = cv.height * .93, R = { S, X: v => v * S + cx, Y: v => cy - v * S, low: true };
  const p = P0(); p.torso = .22; p.ta = [.45, -.5]; p.kb = [.5, 1.1]; p.ua = [-.5, .9]; p.eb = [1.2, 1.3];
  const d = 1.6; g.globalAlpha = .75; for (const [ax, ay] of [[d, 0], [-d, 0], [0, d], [0, -d]]) h.drawPose(g, R, ax / S, 1.2 + ay / S, p, '#d8ecff', null); g.globalAlpha = 1;
  h.drawPose(g, R, 0, 1.2, p, null, null);
}
export const SUIT_LIST = Object.keys(SUITS);
// Angles are measured from "straight down", positive = swung forward (+x). Torso: from "straight up", positive = leaning forward.
// ta/kb: thigh angle + knee bend (shin folds backwards). ua/eb: upper-arm angle + elbow bend (forearm folds forward).
const P0 = () => ({ torso: .2, head: 0, ua: [.4, -.4], eb: [1.2, 1.2], ta: [.3, -.3], kb: [.5, .8], rot: 0, sq: 0, oy: 0, lean: 0 });
const KEYS = ['torso', 'head', 'rot', 'sq', 'oy', 'lean'], ARR = ['ua', 'eb', 'ta', 'kb'];
const wrapA = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
class Hero {
  constructor() { this.pose = P0(); this.ph = 0; this.suit = 'nova'; this.handX = 0; this.handY = 0; this.shootT = 0; this.landT = 0; this.wasG = true; this.t = 0; this.scarf = []; for (let i = 0; i < 7; i++) this.scarf.push({ x: 0, y: 0 }); this.sx = 0; }
  setSuit(k) { if (SUITS[k]) this.suit = k; }
  snapshot() { return JSON.parse(JSON.stringify(this.pose)); }
  target(s) {
    const t = P0(), v = s.p, sp = s.speed, ph = this.ph;
    if (s.phase === 'crash' || s.over) {
      const c = s.crashT; t.rot = -c * 9; t.torso = 1.0 + Math.sin(c * 12) * .5; t.ua = [2.4 + Math.sin(c * 15), -2 + Math.cos(c * 13)]; t.eb = [.8, .6]; t.ta = [1.2 + Math.sin(c * 14), -.9]; t.kb = [1, .8]; return t;
    }
    if (s.grounded) {
      if (s.rollT > 0) { const k = 1 - s.rollT / .45; t.rot = -k * Math.PI * 2; t.torso = 1.0; t.ua = [2.0, 1.8]; t.eb = [2.0, 2.0]; t.ta = [1.9, 1.7]; t.kb = [2.1, 2.1]; t.oy = -.3; return t; }
      if (s.slideT > 0) { t.torso = -1.2; t.head = .25; t.ua = [-.7, -1.0]; t.eb = [.4, .4]; t.ta = [1.42, 1.25]; t.kb = [.12, .3]; t.sq = .95; t.oy = .05; return t; }
      if (s.climbT > 0) { const k = s.climbT / .34; t.torso = .25; t.ua = [2.7, 2.9]; t.eb = [.15, .2]; t.ta = [1.3, .1]; t.kb = [1.7, .6]; t.oy = -2.4 * k; t.sq = 0; return t; }
      const a = Math.sin(ph), b = Math.sin(ph + Math.PI);
      const amp = clamp(.75 + (sp - 11) * .03, .75, 1.1);
      t.torso = .3 + clamp((sp - 11) * .012, 0, .12);
      t.ta = [a * amp + .1, b * amp + .1]; t.kb = [.35 + Math.max(0, Math.cos(ph)) * 1.2, .35 + Math.max(0, Math.cos(ph + Math.PI)) * 1.2];
      t.ua = [-b * .95 + .15, -a * .95 + .15]; t.eb = [1.35, 1.35]; t.sq = Math.abs(Math.cos(ph)) * .06; t.oy = -t.sq * .6;
      return t;
    }
    const w = s.web;
    if (w.st === 'attached' || w.st === 'flying') {
      const dx = w.ax - v.x, dy = w.ay - v.y, d = Math.hypot(dx, dy) || 1, nx = dx / d, ny = dy / d, ra = Math.atan2(nx, -ny);
      const body = Math.atan2(nx, ny);
      t.torso = clamp(body * .85 + .12, -.5, 1.5); t.head = -.1;
      t.ua = [ra, ra - .35]; t.eb = [0, .5];
      const stretch = clamp((sp - 14) / 20, 0, 1);
      t.ta = [-.35 - stretch * .5, -.9 - stretch * .35]; t.kb = [.9 - stretch * .5, .45];
      if (w.st === 'attached') { t.torso += Math.sin(this.t * 3) * .02; }
      return t;
    }
    if (s.flipT > 0) { const k = Math.min(1, 1 - s.flipT / .75), kd = s.flipKind;
      if (kd === 'screw') { t.rot = -.25; t.torso = .55; t.ua = [2.6, -2.6]; t.eb = [.3, .3]; t.ta = [.5, -.5]; t.kb = [.6, .6]; return t; }
      if (kd === 'super') { t.rot = -1.35; t.torso = .1; t.head = -.2; t.ua = [3.0, 2.8]; t.eb = [.1, .1]; t.ta = [-.5, -.8]; t.kb = [.2, .3]; t.oy = .2; return t; }
      t.rot = (kd === 'back' ? 1 : -1) * k * Math.PI * 2; t.torso = .9; t.ua = [1.9, 1.6]; t.eb = [1.9, 1.9]; t.ta = [1.8, 1.6]; t.kb = [2.0, 2.0]; return t; }
    if (s.t - s.diveT < .6 && v.vy < -10) { t.rot = -.45; t.torso = 1.35; t.head = -.2; t.ua = [2.5, 2.35]; t.eb = [.05, .1]; t.ta = [-.55, -.8]; t.kb = [.15, .25]; return t; }
    const fall = v.vy < -3;
    t.rot = clamp(Math.atan2(v.vy, v.vx) * .25, -.5, .5);
    if (fall) { t.torso = .1; t.ua = [2.5, -2.4]; t.eb = [.4, .5]; t.ta = [.7, -.4]; t.kb = [.4, 1.0]; }
    else { t.torso = .3; t.ua = [2.2, -1.2]; t.eb = [.5, 1.1]; t.ta = [1.1, -.3]; t.kb = [1.5, 1.2]; }
    return t;
  }
  update(dt, s, R) {
    this.t += dt; this.shootT = Math.max(0, this.shootT - dt);
    const sp = s.speed; if (s.grounded) this.ph += dt * (6.5 + sp * .5);
    const tg = this.target(s), p = this.pose;
    this.jumpT = Math.max(0, (this.jumpT || 0) - dt);
    this.xs = s.flipT > 0 && s.flipKind === 'screw' ? Math.cos((1 - s.flipT / .75) * Math.PI * 4) : 1;
    if (s.grounded && s.slideT <= 0 && s.rollT <= 0 && s.climbT <= 0) tg.torso += clamp((s.p.vx - 12) * .011, 0, .22);
    if (this.jumpT > 0 && !s.grounded && s.flipT <= 0) { const k = this.jumpT / .2; tg.sq -= .22 * k; tg.torso += .1 * k; }
    if (!s.grounded && s.phase !== 'crash' && s.web.st === 'none' && s.flipT <= 0 && s.p.vy < -6) { tg.ta = [tg.ta[0] + .35, tg.ta[1] - .2]; tg.ua = [tg.ua[0] + .5, tg.ua[1] + .5]; } // falling: arms up, legs reach for the roof
    if (s.grounded && !this.wasG) this.landT = .22; this.wasG = s.grounded; this.landT = Math.max(0, this.landT - dt);
    if (this.landT > 0 && s.rollT <= 0 && s.slideT <= 0 && s.climbT <= 0 && s.grounded) { const k = this.landT / .22; tg.sq += .28 * k; tg.torso += .35 * k; tg.ta = [tg.ta[0] + .5 * k, tg.ta[1] + .3 * k]; tg.kb = [tg.kb[0] + .9 * k, tg.kb[1] + .9 * k]; tg.oy -= .25 * k; }
    const fast = s.grounded || s.flipT > 0 || s.rollT > 0 || s.phase === 'crash' || s.t - s.diveT < .6;
    const k = 1 - Math.exp(-dt * (fast ? 26 : 13));
    for (const key of KEYS) { if (key === 'rot') { if (s.flipT > 0 || s.rollT > 0 || s.phase === 'crash') p.rot = tg.rot; else p.rot += wrapA(tg.rot - p.rot) * k; } else p[key] += (tg[key] - p[key]) * k; }
    for (const key of ARR) for (let i = 0; i < 2; i++) p[key][i] += (tg[key][i] - p[key][i]) * k;
    if (this.shootT > 0 && s.web.st === 'none' && s.grounded === false) { p.ua[0] += (2.4 - p.ua[0]) * .6; p.eb[0] = 0; }
    // scarf follows the head with a little lag
    const hx = s.p.x - .1, hy = s.p.y + .85 + p.oy; let px = hx, py = hy;
    for (let i = 0; i < this.scarf.length; i++) { const sc = this.scarf[i]; if (!sc.init) { sc.x = px; sc.y = py; sc.init = 1; } const tx = px - (.28 + Math.max(0, s.p.vx) * .006), ty = py - s.p.vy * .004 - .05 + Math.sin(this.t * 10 + i * .9) * .07 * (i + 1) / 4; sc.x += (tx - sc.x) * Math.min(1, dt * 20); sc.y += (ty - sc.y) * Math.min(1, dt * 20); px = sc.x; py = sc.y; }
  }
  joints(p, v) {
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    const tr = q => [v.x + q[0] * c - q[1] * s, v.y + p.oy + q[0] * s + q[1] * c];
    const hip = [0, -.4 - p.sq], tl = 1.1, sh = [hip[0] + Math.sin(p.torso) * tl, hip[1] + Math.cos(p.torso) * tl];
    const leg = (a, k) => { const e = [hip[0] + Math.sin(a) * .88, hip[1] - Math.cos(a) * .88], b = a - k; return [hip, e, [e[0] + Math.sin(b) * .86, e[1] - Math.cos(b) * .86]]; };
    const arm = (a, k) => { const e = [sh[0] + Math.sin(a) * .66, sh[1] - Math.cos(a) * .66], b = a + k; return [sh, e, [e[0] + Math.sin(b) * .62, e[1] - Math.cos(b) * .62]]; };
    const hd = [sh[0] + Math.sin(p.torso * .7 + p.head) * .42, sh[1] + Math.cos(p.torso * .7 + p.head) * .42];
    const J = { hip: tr(hip), sh: tr(sh), head: tr(hd), lF: leg(p.ta[0], p.kb[0]).map(tr), lB: leg(p.ta[1], p.kb[1]).map(tr), aF: arm(p.ua[0], p.eb[0]).map(tr), aB: arm(p.ua[1], p.eb[1]).map(tr) };
    J.dir = (p.torso * .7 + p.head); return J;
  }
  draw(g, R, s) {
    // ground shadow
    const b = s.roofAt(s.p.x);
    if (b && s.phase !== 'crash') { const h = s.p.y - K.HALF_H - b.h; if (h > -.5 && h < 16) { const k = 1 - clamp(h / 16, 0, 1), x = R.X(s.p.x), y = R.Y(b.h); g.fillStyle = `rgba(0,0,0,${.16 + .22 * k})`; g.beginPath(); g.ellipse(x, y + 1.5, R.S * (1.5 + k * .9), R.S * (.22 + .1 * k), 0, 0, TAU); g.fill(); } }
    { const hx = R.X(s.p.x), hy = R.Y(s.p.y), rad = R.S * 5.5, gl = g.createRadialGradient(hx, hy, 0, hx, hy, rad); gl.addColorStop(0, 'rgba(120,230,255,.30)'); gl.addColorStop(1, 'rgba(120,230,255,0)'); g.fillStyle = gl; g.fillRect(hx - rad, hy - rad, rad * 2, rad * 2); } // soft halo so the hero never melts into the skyline
    if (s.pw.fever > 0) { const hx = R.X(s.p.x), hy = R.Y(s.p.y), rad = R.S * 6, gl = g.createRadialGradient(hx, hy, 0, hx, hy, rad); gl.addColorStop(0, 'rgba(255,170,40,.38)'); gl.addColorStop(1, 'rgba(255,170,40,0)'); g.fillStyle = gl; g.fillRect(hx - rad, hy - rad, rad * 2, rad * 2); }
    if (!R.low && s.phase !== 'crash') { const o = '#d8ecff', d = Math.max(1.3, R.S * .07); g.globalAlpha = .75; for (const [ax, ay] of [[d, 0], [-d, 0], [0, d], [0, -d]]) this.drawPose(g, R, s.p.x + ax / R.S, s.p.y + ay / R.S, this.pose, o, null); g.globalAlpha = 1; }
    this.drawPose(g, R, s.p.x, s.p.y, this.pose, null, s);
    if (s.pw.shield > 0) { const hx = R.X(s.p.x), hy = R.Y(s.p.y + .3), rr = R.S * 3, a = s.pw.shield < 3 ? (Math.sin(this.t * 18) > 0 ? .9 : .3) : .9; g.save(); g.globalAlpha = a; g.strokeStyle = '#47ffa8'; g.lineWidth = 2.5; g.fillStyle = 'rgba(71,255,168,.12)'; g.beginPath(); g.arc(hx, hy, rr, 0, TAU); g.fill(); g.stroke(); g.restore(); }
  }
  drawPose(g, R, x, y, p, tint, s) {
    const suit = SUITS[this.suit], J = this.joints(p, { x, y }), sc = 1.6, ox = R.X(x), oy = R.Y(y);
    const xs = this.xs ?? 1, m = q => [ox + (R.X(q[0]) - ox) * sc * xs, oy + (R.Y(q[1]) - oy) * sc], M = {};
    for (const k in J) if (k !== 'dir') M[k] = Array.isArray(J[k][0]) ? J[k].map(m) : m(J[k]);
    const U = R.S * sc, col = c => tint || c;
    const limb = (a, b, r1, r2, fill) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L; g.fillStyle = col(fill); g.beginPath(); g.moveTo(a[0] + nx * r1, a[1] + ny * r1); g.lineTo(b[0] + nx * r2, b[1] + ny * r2); g.arc(b[0], b[1], r2, Math.atan2(ny, nx), Math.atan2(ny, nx) + Math.PI, false); g.lineTo(a[0] - nx * r1, a[1] - ny * r1); g.arc(a[0], a[1], r1, Math.atan2(ny, nx) + Math.PI, Math.atan2(ny, nx) + 2 * Math.PI, false); g.closePath(); g.fill(); };
    const dot = (q, r, fill) => { g.fillStyle = col(fill); g.beginPath(); g.arc(q[0], q[1], r, 0, TAU); g.fill(); };
    const drawLeg = (L, dark) => {
      const f = dark ? suit.suit2 : suit.suit;
      limb(L[0], L[1], U * .27, U * .21, f); limb(L[1], L[2], U * .21, U * .15, f);
      if (!tint) { limb(L[1], [L[1][0] + (L[2][0] - L[1][0]) * .55, L[1][1] + (L[2][1] - L[1][1]) * .55], U * .215, U * .17, dark ? suit.suit2 : suit.mid); dot(L[1], U * .22, dark ? suit.suit2 : suit.mid); }
      // boot
      const dx = L[2][0] - L[1][0], dy = L[2][1] - L[1][1], l = Math.hypot(dx, dy) || 1; const fx = Math.sign(Math.cos(p.rot) || 1) * 1;
      g.fillStyle = col(dark ? suit.suit2 : suit.acc); g.beginPath(); g.ellipse(L[2][0] + U * .16, L[2][1] + U * .05, U * .3, U * .14, 0, 0, TAU); g.fill();
      if (!tint && !dark) { g.fillStyle = suit.acc2; g.fillRect(L[2][0] - U * .1, L[2][1] - U * .09, U * .34, U * .035); }
    };
    const drawArm = (A, dark) => {
      const f = dark ? suit.suit2 : suit.suit;
      limb(A[0], A[1], U * .2, U * .16, f); limb(A[1], A[2], U * .16, U * .13, f);
      if (!tint) limb(A[1], A[2], U * .18, U * .15, dark ? suit.suit2 : suit.mid);
      dot(A[2], U * .19, dark ? suit.suit2 : suit.glove);
    };
    // scarf (behind body)
    if (!tint && s) { g.strokeStyle = suit.acc2; g.lineCap = 'round'; g.lineJoin = 'round'; let q = m(M.head ? [this.scarf[0].x, this.scarf[0].y] : [x, y]); g.lineWidth = U * .2; g.beginPath(); g.moveTo(M.head[0] - U * .15, M.head[1] + U * .26); for (let i = 0; i < this.scarf.length; i++) { q = m([this.scarf[i].x, this.scarf[i].y + .0]); g.lineTo(q[0], q[1] + U * .26); } g.stroke(); g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = U * .05; g.stroke(); }
    drawArm(M.aB, true); drawLeg(M.lB, true);
    // torso
    const th = M.sh, hp = M.hip;
    limb(hp, th, U * .34, U * .46, col(suit.suit));
    if (!tint) {
      const dx = th[0] - hp[0], dy = th[1] - hp[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, nx = -uy, ny = ux, fw = Math.sign(Math.cos(p.rot)) || 1;
      // chest plate + accent stripe + belt + emblem
      limb([hp[0] + ux * l * .45, hp[1] + uy * l * .45], [hp[0] + ux * l * .9, hp[1] + uy * l * .9], U * .39, U * .43, suit.mid);
      g.strokeStyle = suit.acc; g.lineWidth = U * .07; g.lineCap = 'round'; g.beginPath(); g.moveTo(hp[0] + ux * l * .12 + nx * U * .2, hp[1] + uy * l * .12 + ny * U * .2); g.lineTo(hp[0] + ux * l * .95 + nx * U * .3, hp[1] + uy * l * .95 + ny * U * .3); g.stroke();
      limb([hp[0] + ux * l * .08, hp[1] + uy * l * .08], [hp[0] + ux * l * .22, hp[1] + uy * l * .22], U * .36, U * .36, suit.suit2);
      const ex = hp[0] + ux * l * .62 + nx * U * .02, ey = hp[1] + uy * l * .62 + ny * U * .02; g.fillStyle = suit.acc; g.shadowColor = suit.acc; g.shadowBlur = 8; g.beginPath(); g.moveTo(ex, ey - U * .17); g.lineTo(ex + U * .13, ey); g.lineTo(ex, ey + U * .17); g.lineTo(ex - U * .13, ey); g.closePath(); g.fill(); g.shadowBlur = 0;
      // shoulder pad
      dot([th[0] - ux * U * .1, th[1] - uy * U * .1], U * .26, suit.mid);
    }
    drawLeg(M.lF, false);
    // head with hood + visor
    const hd = M.head, hr = U * .5; g.fillStyle = col(suit.suit); g.beginPath(); g.arc(hd[0], hd[1], hr, 0, TAU); g.fill();
    if (!tint) {
      g.save(); g.translate(hd[0], hd[1]); g.rotate(-p.rot - J.dir * .6);
      g.fillStyle = suit.suit2; g.beginPath(); g.arc(-hr * .15, -hr * .05, hr * .98, Math.PI * .55, Math.PI * 1.65); g.fill();
      g.fillStyle = suit.mid; g.beginPath(); g.ellipse(-hr * .1, -hr * .62, hr * .8, hr * .3, 0, Math.PI, TAU); g.fill();
      g.shadowColor = suit.acc; g.shadowBlur = 9; g.fillStyle = suit.visor; g.beginPath(); g.moveTo(hr * .02, -hr * .3); g.lineTo(hr * .95, -hr * .12); g.lineTo(hr * .82, hr * .2); g.lineTo(hr * .1, hr * .05); g.closePath(); g.fill(); g.shadowBlur = 0;
      g.strokeStyle = suit.acc; g.lineWidth = U * .045; g.beginPath(); g.arc(0, 0, hr * .98, -Math.PI * .95, -Math.PI * .05); g.stroke();
      g.fillStyle = suit.acc; g.fillRect(-hr * .9, hr * .1, hr * .35, hr * .12);
      g.fillStyle = suit.acc; g.strokeStyle = suit.acc; g.lineWidth = U * .06; g.lineJoin = 'round'; const tri = (a, b, c) => { g.beginPath(); g.moveTo(a[0] * hr, a[1] * hr); g.lineTo(b[0] * hr, b[1] * hr); g.lineTo(c[0] * hr, c[1] * hr); g.closePath(); g.fill(); };
      switch (suit.deco) {
        case 'ears': tri([-.75, -.55], [-.55, -1.45], [-.1, -.9]); tri([.05, -.95], [.45, -1.45], [.7, -.5]); break;
        case 'horns': tri([-.6, -.7], [-1.15, -1.5], [-.15, -.95]); tri([.1, -.95], [.65, -1.55], [.75, -.55]); break;
        case 'crest': tri([-.9, -.3], [-1.7, -.5], [-.7, -.75]); tri([-.7, -.75], [-1.5, -1.05], [-.25, -.95]); tri([-.25, -.95], [-.9, -1.55], [.15, -1.02]); break;
        case 'crown': g.fillStyle = '#ffd23d'; g.beginPath(); g.moveTo(-.65 * hr, -.85 * hr); g.lineTo(-.65 * hr, -1.45 * hr); g.lineTo(-.3 * hr, -1.1 * hr); g.lineTo(0, -1.55 * hr); g.lineTo(.3 * hr, -1.1 * hr); g.lineTo(.65 * hr, -1.45 * hr); g.lineTo(.65 * hr, -.85 * hr); g.closePath(); g.fill(); break;
        case 'halo': g.lineWidth = U * .09; g.shadowColor = suit.acc; g.shadowBlur = 10; g.beginPath(); g.ellipse(0, -1.45 * hr, .75 * hr, .24 * hr, 0, 0, TAU); g.stroke(); g.shadowBlur = 0; break;
      }
      g.restore();
    }
    drawArm(M.aF, false);
    if (!tint) { this.handX = M.aF[2][0]; this.handY = M.aF[2][1]; }
  }
}
