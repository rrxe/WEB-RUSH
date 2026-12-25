// WEB RUSH — game core (DOM-free, deterministic given a seed).
// y is UP, units are meters. The renderer flips y.
export const K = {
  G: 31, RUN0: 11.5, RUN_MAX: 32, HALF_H: 1.8, R: 0.85,
  WEB_TRAVEL: 0.07, MIN_HOLD: 0.13, PUMP: 8.5, REEL: 2.6, VMAX: 44,
  DEATH_Y: 7, LAND_HARD: 24, TRICK_SPEED: 130 / 3.6
};
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
let GID = 1;
const SIGNS = ['NEXUS', 'GRAM', 'SKY BANK', 'PIXEL', 'WEB-COLA', 'ORBIT', 'AURA', 'TITAN', 'NOVA', 'LUMEN', 'DAILY BUGLE', 'VERTEX'];
const NEON = ['#ff3d71', '#29d3ff', '#ffc233', '#8b5cff', '#31e981'];

export class Sim {
  constructor({ seed = (Math.random() * 1e9) | 0, attract = false, jumps = 2 } = {}) {
    this.maxJumps = Math.max(1, jumps | 0);
    this.attract = attract; this.seed = seed; this.reset();
  }
  reset() {
    this.r = rng(this.seed);
    this.events = [];
    this.t = 0; this.dist = 0; this.score = 0; this.bonus = 0; this.tokens = 0; this.rings = 0;
    this.combo = 0; this.maxCombo = 0; this.swings = 0; this.topSpeed = 0; this.mult = 1;
    this.level = 1; this.phase = 'run'; this.crashT = 0; this.crashWhy = ''; this.over = false;
    this.builds = []; this.towers = []; this.haz = []; this.tokensL = []; this.ringsL = []; this.powL = []; this.pw = { magnet: 0, shield: 0, fever: 0 };
    this.genX = -30; this.lastH = 46; this.towerX = -80; this.lastTowerH = 120; this.id = 0;
    this.startX = 12;
    this.p = { x: this.startX, y: 46 + K.HALF_H, vx: K.RUN0, vy: 0 };
    this.grounded = true; this.roof = null; this.coyote = 0;
    this.web = { st: 'none', ax: 0, ay: 0, t: 0, L: 20, L0: 20 };
    this.holding = false; this.holdT = 0; this.pendingRelease = false; this.cool = 0;
    this.groundT = 0; this.airT = 0; this.lastReleaseT = -9; this.invuln = 1.2;
    this.preview = null; this.previewT = 0; this.flip = 0; this.lastLand = -9; this.speedTier = 0;
    this.firstSwing = false; this.slideT = 0; this.airJumps = 0; this.diveT = -9; this.climbT = 0; this.flipT = 0; this.rollT = 0; this.tricks = 0;
    // opening platform: long and flat so the player has time to read the screen
    this.builds.push({ id: GID++, x: -40, w: 120, h: 46, props: [], sign: null, seed: 1 });
    this.genX = 80 + 9;
    this.gen(160);
  }
  get diff() { return 1 - Math.exp(-Math.max(Math.max(0, this.dist) / 1700, this.t / 45)); }
  get runTarget() { return K.RUN0 + (K.RUN_MAX - K.RUN0) * (1 - Math.exp(-this.t / 70)); }
  get speed() { return Math.hypot(this.p.vx, this.p.vy); }
  emit(type, data = {}) { this.events.push({ type, ...data }); }

  // ---------------------------------------------------------------- world generation
  gen(untilX) {
    const r = this.r;
    while (this.genX < untilX) {
      const d = this.diff;
      const gap = Math.min(lerp(9, 28, d) * lerp(0.8, 1.12, r()), 29) + (this.builds.length < 3 ? -2 : 0);
      const w = lerp(22, 38, r()) * lerp(1.1, 0.78, d);
      let h = clamp(this.lastH + Math.min((r() - 0.55) * lerp(12, 32, d), 3.2) - (this.lastH > 62 ? 3 : 0) + (this.lastH < 40 ? 3 : 0), 32, 76); h = Math.min(h, this.lastH + 3.4);
      const x = this.genX + gap;
      const b = { id: GID++, x, w, h, props: [], sign: null, seed: (r() * 1e9) | 0 };
      // roof props
      const n = w < 26 ? 0 : (r() < 0.5 + 0.35 * d ? 1 : (r() < 0.5 ? 2 : 0));
      for (let i = 0; i < n; i++) {
        const t = r();
        const px = x + 13 + r() * Math.max(1, w - 26);
        if (b.props.some(q => Math.abs(q.x - px) < 16)) continue;
        if (t < 0.28 && d > 0.02) b.props.push({ type: 'ac', x: px, w: 3.2, h: 1.7 });
        else if (t < 0.46 && d > 0.025) b.props.push({ type: 'gate', x: px, w: 2.6, h: 5.4, lift: 1.9, bar: 1.2, neon: NEON[(r() * NEON.length) | 0] });
        else if (t < 0.62) b.props.push({ type: 'tank', x: px, w: 3.4, h: 5.5, solid: false });
        else if (t < 0.8 && d > 0.12) b.props.push({ type: 'billboard', x: px - 3, w: 5.5, h: 3.4, lift: 6.4, neon: NEON[(r() * NEON.length) | 0], text: SIGNS[(r() * SIGNS.length) | 0] });
        else if (d > 0.18) b.props.push({ type: 'antenna', x: px, w: 0.5, h: 9, solid: false });
        else b.props.push({ type: 'antenna', x: px, w: 0.5, h: 9, solid: false });
      }
      if (r() < 0.5) b.sign = { text: SIGNS[(r() * SIGNS.length) | 0], neon: NEON[(r() * NEON.length) | 0] };
      // coin line along the roof (arcs over the AC units, none under gates / billboards)
      if (r() < 0.32 && w > 18) { const two = false;
        const solids = b.props.filter(o => o.solid !== false);
        for (let cx2 = x + 4; cx2 < x + w - 3; cx2 += 3.2) {
          let y = h + 2.2, skip = false;
          for (const o of solids) { if (cx2 > o.x - 3 && cx2 < o.x + o.w + 3) { if (o.type === 'ac') y = h + 4.3; else skip = true; } }
          if (!skip) { this.tokensL.push({ x: cx2, y, t: 0, taken: false }); if (two) this.tokensL.push({ x: cx2, y: y + 2.2, t: 0, taken: false }); }
        }
      }
      // aerial coin clusters: need a jump (+7) or a double jump / web leap (+12)
      if (w > 20 && r() < 0.4 && !b.props.some(q => q.type === 'billboard' || q.type === 'gate')) {
        const hi = r() < 0.3, cx0 = x + w * lerp(.35, .65, r()), by = h + (hi ? 11.5 : 7.3);
        for (let k = -1; k <= 1; k++) this.tokensL.push({ x: cx0 + k * 2.6, y: by + (k === 0 ? 1 : 0), t: 0, taken: false });
        if (hi) { this.tokensL.push({ x: cx0 - 1.3, y: by + 2.6, t: 0, taken: false }); this.tokensL.push({ x: cx0 + 1.3, y: by + 2.6, t: 0, taken: false }); }
      }
      this.builds.push(b);
      // hazards in the gap
      if (this.builds.length > 3) this.spawnGapStuff(this.genX, x, h, this.lastH, d);
      this.genX = x + w; this.lastH = h;
    }
    // background towers (anchor-able, never solid)
    while (this.towerX < untilX + 60) {
      const d = this.diff;
      const gap = r() < 0.14 + d * 0.22 ? lerp(10, 26, r()) : lerp(0, 6, r());
      const w = lerp(16, 34, r());
      const h = lerp(95, 175, r());
      this.towers.push({ id: GID++, x: this.towerX + gap, w, h, seed: (r() * 1e9) | 0, neon: NEON[(r() * NEON.length) | 0], crown: (r() * 4) | 0 });
      this.towerX += gap + w - lerp(0, 4, r());
    }
  }
  spawnGapStuff(x0, x1, hNext, hPrev, d) {
    const r = this.r; const gap = x1 - x0; const cx = (x0 + x1) / 2; const top = Math.max(hNext, hPrev);
    // token arc that follows a natural release trajectory
    if (r() < 0.4) {
      const n = 4 + ((r() * 2) | 0); const apex = top + lerp(5, 11, r()); const sx = x0 - 3, ex = x1 + 3;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1); const x = lerp(sx, ex, u); const y = lerp(hPrev + 3, hNext + 3, u) + Math.sin(u * Math.PI) * (apex - Math.max(hPrev, hNext));
        this.tokensL.push({ x, y, t: 0, taken: false });
      }
    }
    if (d > 0.02 && r() < 0.16) this.powL.push({ x: cx + lerp(-2, 2, r()), y: top + lerp(6, 11, r()), type: ['magnet', 'shield', 'fever'][(r() * 3) | 0], taken: false });
    if (d > 0.04 && r() < 0.18 + d * 0.2) this.ringsL.push({ x: cx, y: top + lerp(7, 14, r()), taken: false });
    const hz = d * 1.05 + 0.04;
    if (d > 0.1 && this.builds.length - (this.lastHazB || -9) > 2 && r() < hz * 0.6 && gap > 12) { this.lastHazB = this.builds.length;
      const k = r();
      if (k < 0.4) this.haz.push({ type: 'heli', x: cx, y: top + lerp(10, 22, r()), hw: 3.3, hh: 1.2, cx, amp: Math.max(3, gap * 0.35), sp: lerp(0.6, 1.1, r()), ph: r() * 6.28 });
      else if (k < 0.8) this.haz.push({ type: 'drone', x: cx, y: top + lerp(8, 20, r()), hw: 1.35, hh: 1.2, cy: top + lerp(8, 20, r()), amp: lerp(3, 7, r()), sp: lerp(0.9, 1.7, r()), ph: r() * 6.28 });
      else this.haz.push({ type: 'gondola', x: x0 + 2 + r() * (gap - 4) , y: top + lerp(6, 16, r()), hw: 2.8, hh: 0.8, anchorY: top + 40, sway: lerp(1.5, 3, r()), ph: r() * 6.28, cx: 0 });
      const H = this.haz[this.haz.length - 1], ex = H.type === 'heli' ? H.amp : 0, ey = H.type === 'drone' ? H.amp : 0;
      this.tokensL = this.tokensL.filter(t => !(Math.abs(t.x - H.x) < H.hw + ex + 2.5 && Math.abs(t.y - (H.cy || H.y)) < H.hh + ey + 2.5));
    }
  }
  prune(x) {
    while (this.builds.length > 3 && this.builds[0].x + this.builds[0].w < x - 70) this.builds.shift();
    while (this.towers.length && this.towers[0].x + this.towers[0].w < x - 110) this.towers.shift();
    this.haz = this.haz.filter(h => h.x > x - 60);
    this.tokensL = this.tokensL.filter(t => t.x > x - 40); this.powL = this.powL.filter(o => o.x > x - 40);
    this.ringsL = this.ringsL.filter(t => t.x > x - 40);
  }

  // ---------------------------------------------------------------- queries
  roofAt(x) { for (const b of this.builds) if (x >= b.x && x <= b.x + b.w) return b; return null; }
  towerAt(x, y) { for (const t of this.towers) if (x >= t.x + 1 && x <= t.x + t.w - 1 && y >= 16 && y <= t.h - 3) return t; return null; }
  findAnchor(p = this.p) {
    // sample the forward/up cone; keep points that lie on a tower facade; score for a good swing arc
    const sp = Math.hypot(p.vx, p.vy);
    const idealA = lerp(62, 48, clamp((sp - 14) / 22, 0, 1)) * Math.PI / 180;
    const idealD = lerp(19, 26, clamp((sp - 14) / 22, 0, 1));
    let best = null, bs = -1e9;
    for (let a = 34; a <= 86; a += 4) {
      const ar = a * Math.PI / 180;
      for (let d = 12; d <= 31; d += 2.5) {
        const ax = p.x + Math.cos(ar) * d, ay = p.y + Math.sin(ar) * d;
        const tw = this.towerAt(ax, ay); if (!tw) continue;
        let s = -Math.abs(ar - idealA) * 5.5 - Math.abs(d - idealD) * 0.22;
        // bottom of the arc must clear the next roof
        const nr = this.nextRoofH(p.x + 2, ax + d * 0.85);
        const bottom = ay - d; s -= Math.max(0, nr + 5 - bottom) * 0.55;
        if (ay > p.y + 34) s -= 1.2;
        if (s > bs) { bs = s; best = { x: ax, y: ay, d, s }; }
      }
    }
    return best;
  }
  nextRoofH(x0, x1) { let m = 0; for (const b of this.builds) if (b.x + b.w > x0 && b.x < x1) m = Math.max(m, b.h); return m; }

  // ---------------------------------------------------------------- input
  press() {
    if (this.over || this.phase === 'crash') return;
    this.slideT = 0;
    this.holding = true; this.holdT = 0; this.pendingRelease = false;
    if (this.web.st !== 'none' || this.cool > 0) return;
    this.shoot();
  }
  release() {
    this.holding = false;
    if (this.web.st === 'none') return;
    if (this.web.st === 'flying' || (this.web.st === 'attached' && this.holdT < K.MIN_HOLD)) { this.pendingRelease = true; return; }
    this.detach();
  }
  shoot() {
    const a = this.findAnchor();
    const p = this.p;
    if (!a) {
      this.cool = 0.16; this.emit('webmiss', { x: p.x, y: p.y });
      if (this.grounded || this.coyote > 0) { this.jump(); }
      return;
    }
    this.web = { st: 'flying', ax: a.x, ay: a.y, t: 0, L: a.d, L0: a.d };
    this.emit('shoot', { ax: a.x, ay: a.y });
    if (this.grounded) { this.p.vy = Math.max(this.p.vy, 15.5); this.leaveGround(); this.airJumps = 0; this.emit('jump', { x: p.x, y: p.y }); }
  }
  jump() {
    if (this.speed >= K.TRICK_SPEED && this.flipT <= 0) this.stunt();
    this.p.vy = 19.5; this.p.vx = Math.min(K.VMAX - 8, this.p.vx + 0.9); this.leaveGround(); this.airJumps = 0; this.emit('jump', { x: this.p.x, y: this.p.y });
  }
  // swipe gestures ('up' | 'down'); the hold gesture is press()/release()
  swipe(dir) {
    if (this.over || this.phase === 'crash') return;
    const p = this.p;
    if (dir === 'up') {
      if (this.grounded || this.coyote > 0) { this.slideT = 0; this.jump(); return; }
      if (this.web.st !== 'none' && !(this.web.st === 'attached' && this.holdT >= K.MIN_HOLD)) { this.web.st = 'none'; this.pendingRelease = false; this.holding = false; } // a swipe cancels a web that was just fired
      if (this.web.st === 'attached' && this.holdT >= K.MIN_HOLD) {
        this.web.st = 'none'; this.pendingRelease = false; this.holding = false;
        this.phase = 'air'; this.lastReleaseT = this.t; this.airT = 0; p.vx *= 1.04; p.vy = Math.max(p.vy, 0) + 15; this.flip = 1; this.flipT = .8; this.flipKind = 'back';
        const b = 40 * this.mult; this.bonus += b; this.tricks++; this.emit('trick', { text: 'LEAP +' + b, x: p.x, y: p.y }); this.emit('release', { speed: this.speed }); this.emit('flip', { x: p.x, y: p.y });
        return;
      }
      { const rb = this.roofAt(p.x); if (rb && p.vy < 0 && this.web.st === 'none' && p.y - K.HALF_H - rb.h < 2.4) { this.jumpBuf = .16; return; } } // pressed just before touchdown: bunny-hop on landing
      if (this.airJumps < this.maxJumps - 1 && this.airT > 0.08) { this.airJumps++; p.vy = Math.max(p.vy, 0) * .3 + 16.5; this.flip = 1; this.flipT = .8; this.flipKind = 'front'; const b = 30 * this.mult; this.bonus += b; this.tricks++; this.emit('trick', { text: (this.airJumps > 1 ? 'DOUBLE +' : 'FLIP +') + b, x: p.x, y: p.y }); this.emit('flip', { x: p.x, y: p.y }); }
    } else if (dir === 'down') {
      if (this.grounded) { if (this.slideT <= 0) { this.slideT = 0.8; this.emit('slide', { x: p.x, y: p.y }); } return; }
      if (this.web.st !== 'none') { this.web.st = 'none'; this.pendingRelease = false; this.holding = false; this.lastReleaseT = this.t; this.phase = 'air'; }
      if (this.t - this.diveT > .5) { p.vy = Math.min(p.vy, -24); this.diveT = this.t; this.emit('dive', { x: p.x, y: p.y }); }
    }
  }
  // fast-speed stunt (only at >= 130 km/h): back flip
  stunt() {
    const pick = ['back', 'BACKFLIP'], p = this.p;
    this.flipT = .8; this.flipKind = pick[0]; const b = 40 * this.mult; this.bonus += b; this.tricks++;
    this.emit('trick', { text: pick[1] + ' +' + b, x: p.x, y: p.y + 2 }); this.emit('flip', { x: p.x, y: p.y });
  }
  leaveGround() { this.grounded = false; this.coyote = 0; this.roof = null; this.phase = 'air'; this.airT = 0; }
  attach() {
    const w = this.web, p = this.p;
    const d = Math.hypot(p.x - w.ax, p.y - w.ay);
    w.L = clamp(d, 9, 34);
    const below = this.nextRoofH(p.x - 4, p.x + 12); // roof level under us
    w.Lt = (p.y - below < 14) ? Math.max(9, w.L * 0.8) : w.L; // low start: zip upward
    w.L0 = w.Lt; w.st = 'attached'; this.phase = 'swing';
    // chain logic
    if (this.t - this.lastReleaseT < 2.4 && this.groundT < 0.9) this.combo++; else this.combo = 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo); this.swings++; this.firstSwing = true;
    this.mult = Math.min(8, 1 + Math.floor((this.combo - 1) / 2));
    const b = 20 * this.combo; this.bonus += b;
    this.emit('attach', { x: w.ax, y: w.ay, combo: this.combo, mult: this.mult, bonus: b });
    // initial constraint projection (inelastic snap, softened)
    this.holdT = 0;
  }
  detach() {
    const p = this.p; const sp = this.speed;
    this.web.st = 'none'; this.pendingRelease = false; this.phase = 'air'; this.lastReleaseT = this.t;
    if (sp > 13) { p.vx *= 1.06; p.vy *= 1.04; if (p.vy > 0) p.vy += 1.4; }
    this.flip = sp > 21 && p.vy > 3 ? 1 : 0;
    if (sp >= K.TRICK_SPEED && this.flipT <= 0) this.stunt();
    if (sp > 28) { const b = 40 * this.mult; this.bonus += b; this.emit('bonus', { text: 'SPEED +' + b, x: p.x, y: p.y }); }
    this.emit('release', { speed: sp });
  }

  // ---------------------------------------------------------------- stepping
  step(dt) {
    if (this.over) return;
    this.t += dt; this.cool = Math.max(0, this.cool - dt); this.invuln = Math.max(0, this.invuln - dt); for (const k in this.pw) this.pw[k] = Math.max(0, this.pw[k] - dt);
    { const ms = Math.floor(Math.max(0, this.dist) / 250); if (this.lastMs === undefined) this.lastMs = 0; if (ms > this.lastMs) { this.lastMs = ms; if (!this.attract) { const mb = 50 * ms; this.bonus += mb; this.emit('milestone', { m: ms * 250, bonus: mb, x: this.p.x, y: this.p.y }); } } }
    { const tg = this.runTarget, lvl = 1 + Math.floor((tg - K.RUN0) / 1.6); if (lvl > this.level) { this.level = lvl; if (lvl > 1 && !this.attract) this.emit('levelup', { level: lvl, x: this.p.x, y: this.p.y }); } }
    const p = this.p;
    if (this.phase === 'crash') { this.stepCrash(dt); return; }
    this.gen(p.x + 150); this.prune(p.x);
    this.stepHaz(dt);
    // preview anchor for aim assist UI
    this.previewT -= dt;
    if (this.previewT <= 0) { this.previewT = 0.09; this.preview = this.web.st === 'none' && !this.grounded ? this.findAnchor() : null; }

    if (this.web.st === 'flying') { this.web.t += dt; if (this.web.t >= K.WEB_TRAVEL) this.attach(); }
    if (this.web.st === 'attached') { this.holdT += dt; if (this.pendingRelease && this.holdT >= K.MIN_HOLD) this.detach(); }

    this.flipT = Math.max(0, this.flipT - dt); this.climbT = Math.max(0, this.climbT - dt); this.rollT = Math.max(0, this.rollT - dt);
    if (this.grounded) this.stepRun(dt); else this.stepAir(dt);

    this.dist = Math.max(this.dist, p.x - this.startX);
    this.topSpeed = Math.max(this.topSpeed, this.speed);
    const tier = Math.floor(this.speed / 9); if (tier > this.speedTier) { this.speedTier = tier; } 
    this.collide();
    // score
    this.score = Math.floor(this.dist) * (this.pw.fever > 0 ? 2 : 1) + Math.floor(this.bonus) + this.tokens * 10 * this.mult;
    if (this.grounded) { this.groundT += dt; if (this.groundT > 0.9 && this.combo) { this.combo = 0; this.mult = 1; this.emit('chainlost'); } } else this.groundT = 0;
  }
  stepRun(dt) {
    const p = this.p; const target = this.runTarget;
    this.slideT = Math.max(0, this.slideT - dt);
    { const d = target - p.vx; p.vx += d > 0 ? Math.min(d, (this.climbT > 0 ? 2.5 : 6) * dt) : d * Math.min(1, 0.55 * dt); } p.vy = 0;
    p.x += p.vx * dt;
    const b = this.roofAt(p.x);
    if (!b || b.h + K.HALF_H < p.y - 0.01) { // ran off the edge / roof dropped
      if (b === null) { this.coyote = 0.1; this.grounded = false; this.phase = 'air'; this.roof = null; this.airT = 0; this.emit('edge'); }
      else { this.roof = b; p.y = b.h + K.HALF_H; }
    } else { this.roof = b; p.y = b.h + K.HALF_H; }
  }
  stepAir(dt) {
    const p = this.p; this.airT += dt; this.coyote = Math.max(0, this.coyote - dt);
    this.jumpBuf = Math.max(0, (this.jumpBuf || 0) - dt);
    p.vy -= K.G * dt * (Math.abs(p.vy) < 4 && this.web.st !== 'attached' ? .82 : 1);
    const px = p.x, py = p.y;
    p.x += p.vx * dt; p.y += p.vy * dt;
    const w = this.web;
    if (w.st === 'attached') {
      if (w.L > w.Lt + 0.05) w.L = Math.max(w.Lt, w.L - 18 * dt);
      // reel in on the way up (angular momentum is conserved => free speed)
      let dx = p.x - w.ax, dy = p.y - w.ay, d = Math.hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
      if (this.holding && p.vy > 0 && w.L > w.L0 * 0.68 && d >= w.L - 0.4) {
        const nl = Math.max(w.L0 * 0.68, w.L - K.REEL * dt); const ux = -ny, uy = nx;
        const vt = p.vx * ux + p.vy * uy, vr = p.vx * nx + p.vy * ny; const vt2 = vt * (w.L / nl);
        p.vx = ux * vt2 + nx * vr; p.vy = uy * vt2 + ny * vr; w.L = nl;
      }
      if (d > w.L) {
        p.x = w.ax + nx * w.L; p.y = w.ay + ny * w.L;
        const vr = p.vx * nx + p.vy * ny; if (vr > 0) { p.vx -= vr * nx; p.vy -= vr * ny; }
        // forward pump along the tangent
        const ux = -ny, uy = nx; const vt = p.vx * ux + p.vy * uy;
        if (vt > 1 && vt < K.VMAX - 6 && ny < 0.25) { p.vx += ux * K.PUMP * dt; p.vy += uy * K.PUMP * dt; }
      }
    }
    const sp = this.speed; if (sp > K.VMAX) { p.vx *= K.VMAX / sp; p.vy *= K.VMAX / sp; }
    if (w.st !== 'attached' && p.vx < this.runTarget) p.vx = Math.min(this.runTarget, p.vx + 7 * dt); // jumping never bleeds forward speed
    p.vx *= 1 - 0.0008; // tiny air drag
    // roof landing / wall handling
    for (const b of this.builds) {
      if (p.x + K.R < b.x || p.x - K.R > b.x + b.w) continue;
      const feet = p.y - K.HALF_H, pfeet = py - K.HALF_H;
      if (feet <= b.h && p.vy <= 0 && pfeet >= b.h - 0.9 && p.x >= b.x - 0.2 && p.x <= b.x + b.w + 0.2) { this.land(b); return; }
      if (feet < b.h - 0.9 && p.y > 2 && p.y - K.HALF_H * 0.4 < b.h) { // inside the building body
        if (feet > b.h - lerp(7.5, 4.2, this.diff) && p.vy > -16) { this.land(b, true); return; } // parkour vault
        this.crash('wall'); return;
      }
    }
    if (p.y < K.DEATH_Y) this.crash('fell');
  }
  land(b, mantle = false) {
    const p = this.p; const vy = -p.vy; p.y = b.h + K.HALF_H; this.roof = b; this.grounded = true; this.phase = 'run'; this.lastLand = this.t;
    if (this.web.st !== 'none') { this.web.st = 'none'; this.pendingRelease = false; this.lastReleaseT = this.t; }
    p.vy = 0; let hard = vy > K.LAND_HARD && !mantle; this.airJumps = 0; this.flipT = 0;
    if (mantle) { this.climbT = 0.34; p.vx *= 0.8; this.emit('climb', { x: p.x, y: b.h }); }
    else if (this.t - this.diveT < 1.4 && vy > 12) { // dive + landing = roll: keeps all the speed
      hard = false; this.slideT = 0.45; this.rollT = 0.45; const bb = 50 * this.mult; this.bonus += bb; this.tricks++; this.emit('trick', { text: 'ROLL +' + bb, x: p.x, y: b.h + 3 }); this.emit('roll', { x: p.x, y: b.h });
    } else if (hard && !(this.jumpBuf > 0)) p.vx *= 0.975;
    this.diveT = -9;
    this.emit('land', { x: p.x, y: b.h, hard, vy });
    if (this.jumpBuf > 0 && !mantle) { this.jumpBuf = 0; this.jump(); const hb = 15 * this.mult; this.bonus += hb; this.emit('trick', { text: 'HOP +' + hb, x: p.x, y: b.h + 3 }); }
  }
  stepCrash(dt) {
    const p = this.p; this.crashT += dt; p.vy -= K.G * dt * 0.7; p.x += p.vx * dt * 0.5; p.y += p.vy * dt; p.vx *= 0.985;
    for (const b of this.builds) if (p.x > b.x && p.x < b.x + b.w && p.y < b.h + 1 && p.vy < 0) { p.y = b.h + 1; p.vy *= -0.25; p.vx *= 0.6; }
    if (p.y < 0) { p.y = 0; p.vy = 0; }
    if (this.crashT > 1.15) { this.phase = 'over'; this.over = true; this.emit('over'); }
  }
  stepHaz(dt) {
    for (const h of this.haz) {
      h.ph += dt * h.sp;
      if (h.type === 'heli') { h.x = h.cx + Math.sin(h.ph) * h.amp; h.dir = Math.cos(h.ph) >= 0 ? 1 : -1; }
      else if (h.type === 'drone') { h.y = h.cy + Math.sin(h.ph * 1.3) * h.amp; }
      else if (h.type === 'gondola') { const ang = Math.sin(h.ph * 0.8) * 0.13; h.ang = ang; h.cx = h.x; }
    }
  }
  circleRect(cx, cy, r, x0, y0, x1, y1) { const nx = clamp(cx, x0, x1), ny = clamp(cy, y0, y1); const dx = cx - nx, dy = cy - ny; return dx * dx + dy * dy < r * r; }
  collide() {
    const p = this.p; const sl = this.grounded && this.slideT > 0; const R = K.R * (sl ? 0.66 : 0.86); const cy = sl ? p.y - 1.05 : p.y;
    if (this.pw.magnet > 0) for (const t of this.tokensL) { if (t.taken) continue; const dx = p.x - t.x, dy = p.y - t.y, d = Math.hypot(dx, dy); if (d < 8 && d > .01) { const m = Math.min(d, .5 + (8 - d) * .12); t.x += dx / d * m; t.y += dy / d * m; } }
    for (const t of this.tokensL) { if (t.taken || Math.abs(t.x - p.x) > 3.5) continue; if (Math.hypot(t.x - p.x, t.y - p.y) < 2.1) { t.taken = true; this.tokens++; if (this.pw.fever > 0) this.bonus += 10 * this.mult; this.emit('token', { x: t.x, y: t.y }); } }
    for (const o of this.powL) { if (o.taken || Math.abs(o.x - p.x) > 5) continue; if (Math.hypot(o.x - p.x, o.y - p.y) < 3) { o.taken = true; this.pw[o.type] = o.type === 'shield' ? 12 : 8; const b = 60 * this.mult; this.bonus += b; this.emit('power', { type: o.type, x: o.x, y: o.y, bonus: b }); } }
    for (const g of this.ringsL) { if (g.taken || Math.abs(g.x - p.x) > 5) continue; if (Math.hypot(g.x - p.x, g.y - p.y) < 3.4) { g.taken = true; this.rings++; const b = 100 * this.mult; this.bonus += b; p.vx = Math.min(K.VMAX, p.vx * 1.1 + 1.5); this.emit('ring', { x: g.x, y: g.y, bonus: b }); } }
    if (this.invuln > 0) return;
    for (const h of this.haz) {
      if (Math.abs(h.x - p.x) > 12) continue;
      if (this.circleRect(p.x, cy, R, h.x - h.hw, h.y - h.hh, h.x + h.hw, h.y + h.hh)) { this.crash(h.type); return; }
    }
    for (const b of this.builds) {
      if (b.x > p.x + 40 || b.x + b.w < p.x - 40) continue;
      for (const o of b.props) {
        if (o.solid === false && o.type !== 'crane') continue;
        let x0 = o.x, x1 = o.x + o.w, y0 = b.h, y1 = b.h + o.h;
        if (o.type === 'billboard') { y0 = b.h + o.lift; y1 = y0 + o.h; }
        if (o.type === 'gate') { y0 = b.h + o.lift; y1 = y0 + o.bar; }
        if (!o.done && p.x > x1 + 0.4 && p.x < x1 + 4) { if (o.type === 'gate' && sl) { o.done = true; const bb = 30 * this.mult; this.bonus += bb; this.emit('trick', { text: 'SLIDE +' + bb, x: p.x, y: p.y + 2 }); } else if (o.type === 'ac' && !this.grounded) { o.done = true; const bb = 25 * this.mult; this.bonus += bb; this.emit('trick', { text: 'VAULT +' + bb, x: p.x, y: p.y + 2 }); } }
        if (o.type === 'crane') { if (this.circleRect(p.x, cy, R, o.x - o.arm * 0.35, b.h + o.h, o.x + o.arm, b.h + o.h + 1.3)) { this.crash('crane'); return; } continue; }
        if (this.circleRect(p.x, cy, R, x0, y0, x1, y1)) { this.crash(o.type); return; }
      }
    }
  }
  crash(why) {
    if (this.phase === 'crash') return;
    if (this.pw.shield > 0 && why !== 'fell' && why !== 'wall') { this.pw.shield = 0; this.invuln = 1.3; this.p.vy = Math.max(this.p.vy, 9); this.emit('shieldbreak', { x: this.p.x, y: this.p.y }); return; }
    this.phase = 'crash'; this.crashWhy = why; this.crashT = 0; this.web.st = 'none'; this.grounded = false; this.combo = 0;
    const p = this.p; p.vx = Math.max(5, p.vx * 0.55); p.vy = Math.max(p.vy, 6);
    this.emit('crash', { why, x: p.x, y: p.y });
  }
}
