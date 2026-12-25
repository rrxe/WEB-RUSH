// Procedural audio — no asset files. Soft, low-fatigue mix: sine/triangle voices, a master low-pass, quiet music.
export class Sound {
  constructor() { this.ctx = null; this.sfxOn = true; this.musicOn = true; this.hapticsOn = true; this.intensity = 0; this.running = false; this.step = 0; this.next = 0; this.windG = null; this.last = {}; }
  load() { try { const o = JSON.parse(localStorage.getItem('wr_settings') || '{}'); if (o.sfx === false) this.sfxOn = false; if (o.music === false) this.musicOn = false; if (o.haptics === false) this.hapticsOn = false; } catch {} }
  save() { try { localStorage.setItem('wr_settings', JSON.stringify({ sfx: this.sfxOn, music: this.musicOn, haptics: this.hapticsOn })); } catch {} }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC(); this.master = c.createGain(); this.master.gain.value = .62;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500; lp.Q.value = .4;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3; this.master.connect(lp); lp.connect(comp); comp.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = .8; this.sfx.connect(this.master); this.mus = c.createGain(); this.mus.gain.value = this.musicOn ? .3 : 0; this.mus.connect(this.master);
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0); let b0 = 0; for (let i = 0; i < len; i++) { b0 = .98 * b0 + .02 * (Math.random() * 2 - 1); d[i] = b0 * 6; } this.noise = buf; // soft (pinkish) noise
    const ws = c.createBufferSource(); ws.buffer = buf; ws.loop = true; this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 400; this.windF.Q.value = .5; this.windG = c.createGain(); this.windG.gain.value = 0;
    ws.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.sfx); ws.start();
  }
  setWind(speed, on) { if (!this.windG) return; const k = on && this.sfxOn ? Math.max(0, Math.min(1, (speed - 14) / 24)) : 0; const t = this.ctx.currentTime; this.windG.gain.setTargetAtTime(k * .13, t, .2); this.windF.frequency.setTargetAtTime(260 + k * 900, t, .2); }
  setMusicOn(v) { this.musicOn = v; if (this.mus) this.mus.gain.setTargetAtTime(v ? .3 : 0, this.ctx.currentTime, .1); this.save(); }
  setSfxOn(v) { this.sfxOn = v; this.save(); if (!v && this.windG) this.windG.gain.value = 0; }
  setHaptics(v) { this.hapticsOn = v; this.save(); }
  tone(type, f0, f1, dur, vol = .3, delay = 0, dest) {
    if (!this.ctx || !this.sfxOn) return; const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .012); g.gain.exponentialRampToValueAtTime(.0008, t + dur); o.connect(g); g.connect(dest || this.sfx); o.start(t); o.stop(t + dur + .05);
  }
  noiseHit(dur, f0, f1, vol = .3, type = 'bandpass', delay = 0) {
    if (!this.ctx || !this.sfxOn) return; const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.Q.value = .8;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .012); g.gain.exponentialRampToValueAtTime(.001, t + dur); s.connect(f); f.connect(g); g.connect(this.sfx); s.start(t, Math.random()); s.stop(t + dur + .05);
  }
  // each sound has a minimum gap so rapid repeats never stack into noise
  gate(name, gap) { const n = performance.now(); if (n - (this.last[name] || 0) < gap) return false; this.last[name] = n; return true; }
  play(name, a = 0) {
    this.init(); if (!this.ctx) return;
    switch (name) {
      case 'shoot': if (!this.gate(name, 90)) return; this.noiseHit(.14, 1800, 3600, .07); this.tone('sine', 520, 880, .12, .06); break;
      case 'miss': if (!this.gate(name, 150)) return; this.noiseHit(.09, 1200, 700, .04); break;
      case 'attach': if (!this.gate(name, 80)) return; this.tone('sine', 170, 70, .16, .2); this.tone('sine', 520 + a * 48, 520 + a * 48, .16, .045, .02); break;
      case 'release': if (!this.gate(name, 120)) return; this.noiseHit(.14, 700, 1800, .04); break;
      case 'jump': this.tone('sine', 300, 520, .13, .09); break;
      case 'land': if (!this.gate(name, 100)) return; this.tone('sine', 110, 55, .16, a ? .3 : .15); this.noiseHit(.08, 600, 250, a ? .12 : .05, 'lowpass'); break;
      case 'token': { if (!this.gate(name, 45)) return; const n = Math.min(8, a); const f = 660 * Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16][n] / 12); this.tone('sine', f, f, .16, .09); this.tone('sine', f * 2, f * 2, .12, .025, .04); break; }
      case 'ring': [523, 659, 784].forEach((f, i) => this.tone('sine', f, f, .24, .08, i * .05)); break;
      case 'crash': this.noiseHit(.5, 1400, 120, .22, 'lowpass'); this.tone('sine', 150, 40, .45, .3); this.tone('triangle', 90, 35, .35, .12, .03); break;
      case 'click': if (!this.gate(name, 60)) return; this.tone('sine', 640, 520, .06, .07); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => this.tone('sine', f, f, .3, .075, i * .09)); break;
      case 'slide': if (!this.gate(name, 250)) return; this.noiseHit(.28, 1500, 600, .06); break;
      case 'dive': if (!this.gate(name, 250)) return; this.noiseHit(.2, 1600, 300, .06, 'lowpass'); this.tone('sine', 420, 170, .2, .07); break;
      case 'trick': if (!this.gate(name, 200)) return; [660, 880].forEach((f, i) => this.tone('sine', f, f * 1.1, .14, .06, i * .06)); break;
      case 'roll': if (!this.gate(name, 200)) return; this.noiseHit(.16, 1000, 450, .05); this.tone('sine', 300, 460, .12, .06); break;
      case 'chain': if (!this.gate(name, 120)) return; this.tone('sine', 400 + a * 35, 560 + a * 50, .12, .035); break;
      case 'speed': if (!this.gate(name, 1500)) return; this.tone('sine', 400, 800, .3, .05); this.tone('sine', 600, 1200, .3, .04, .08); break;
    }
  }
  vibe(kind) { if (!this.hapticsOn) return; const h = window.Telegram?.WebApp?.HapticFeedback; try { if (!h) return; if (kind === 'light') h.impactOccurred('light'); else if (kind === 'heavy') h.impactOccurred('heavy'); else if (kind === 'ok') h.notificationOccurred('success'); else if (kind === 'err') h.notificationOccurred('error'); else h.selectionChanged(); } catch {} }
  // ---- gentle generative music: soft pad + round bass + sparse pluck, slow tempo
  startMusic() { this.init(); if (!this.ctx || this.running) return; this.running = true; this.step = 0; this.next = this.ctx.currentTime + .1; this.timer = setInterval(() => this.sched(), 40); }
  stopMusic() { this.running = false; clearInterval(this.timer); }
  sched() {
    const c = this.ctx; if (!c || !this.musicOn) { if (c) this.next = Math.max(this.next, c.currentTime); return; }
    const bpm = 96 + this.intensity * 8, sp = 60 / bpm / 4;
    while (this.next < c.currentTime + .2) { this.note(this.step, this.next); this.next += sp; this.step++; }
  }
  mnote(type, f, t, dur, vol, cut = 1400) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter(); o.type = type; o.frequency.value = f; fl.type = 'lowpass'; fl.frequency.value = cut;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .03); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(fl); fl.connect(g); g.connect(this.mus); o.start(t); o.stop(t + dur + .05);
  }
  note(i, t) {
    const c = this.ctx, bar = (i >> 4) % 4, s = i % 16, roots = [57, 53, 48, 55], r = roots[bar], mf = m => 440 * Math.pow(2, (m - 69) / 12), I = this.intensity;
    if (s % 8 === 0) { const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + .14); g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g); g.connect(this.mus); o.start(t); o.stop(t + .25); }
    if (I >= 1 && s % 4 === 2) { const b = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); b.buffer = this.noise; f.type = 'highpass'; f.frequency.value = 5000; g.gain.setValueAtTime(.03, t); g.gain.exponentialRampToValueAtTime(.001, t + .06); b.connect(f); f.connect(g); g.connect(this.mus); b.start(t, Math.random()); b.stop(t + .08); }
    if (s === 0 || s === 6 || s === 10) this.mnote('sine', mf(r - 12), t, .5, .22, 500);
    if (s === 0) for (const iv of [0, 3, 7, 10]) this.mnote('triangle', mf(r + 12 + iv), t, 2.4, .035, 900);
    if (s % 4 === 2) { const arp = [0, 7, 12, 15, 12, 7, 3, 7][(s >> 2) + (bar & 1) * 0 & 7] ?? 0; this.mnote('sine', mf(r + 24 + arp), t, .35, .05, 2200); }
    if (I >= 2 && s % 8 === 4) this.mnote('triangle', mf(r + 31), t, .3, .03, 2000);
  }
}
