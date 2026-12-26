import { Sim } from './sim.js';
import { Renderer, SUIT_LIST, drawSuitPreview } from './render.js';
import { Sound } from './audio.js';
import { bot } from './bot.js';
import { createAds } from './ads.js';
import { i18n, t, LANGS } from './i18n.js';

const $ = id => document.getElementById(id), tg = window.Telegram?.WebApp, initData = tg?.initData || '';
const REF = (() => { try { const sp = tg?.initDataUnsafe?.start_param || '', q = new URLSearchParams(location.search).get('ref') || ''; return sp.startsWith('ref_') ? sp : q ? 'ref_' + q : ''; } catch { return ''; } })();
const fmt = v => Math.max(0, Math.floor(Number(v) || 0)).toLocaleString('en-US');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---------------------------------------------------------------- API
const api = async (url, opt = {}) => {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), opt.timeout || 9000);
  try {
    const r = await fetch(url, { ...opt, signal: ctl.signal, headers: { 'content-type': 'application/json', ...(initData ? { Authorization: `tma ${initData}` } : { 'x-dev-user-id': '777000001' }), ...(opt.headers || {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (j.error === 'need_subscribe') showGate(j.channel); throw Object.assign(new Error(j.message || j.error || 'HTTP ' + r.status), { status: r.status, code: j.error }); }
    return j;
  } finally { clearTimeout(to); }
};
// localized message for a server error code (falls back to a generic message, never to the Arabic server text)
const errMsg = e => { if (!e) return t('err_generic'); if (e.name === 'AbortError') return t('err_generic'); if (e.code === 'maintenance' || e.status === 503) return e.message; if (e.code === 'telegram_auth_invalid') return t('err_auth'); const k = 'err_' + (e.code || ''); return i18n.has(k) ? t(k) : t('err_generic'); };
let adBusy = false;
function adNotice(kind) {
  return new Promise(res => {
    const el = $('adn'), fail = kind === 'fail'; $('adnT').textContent = t(fail ? 'adn_fail_t' : 'adn_req_t'); $('adnT').classList.toggle('bad', fail); $('adnB').textContent = t(fail ? 'adn_fail_b' : 'adn_req_b');
    $('adnGo').firstElementChild.textContent = t(fail ? 'adn_retry' : 'adn_start'); el.classList.remove('hidden');
    const done = v => { el.classList.add('hidden'); $('adnGo').onclick = $('adnX').onclick = null; res(v); };
    $('adnGo').onclick = () => done(true); $('adnX').onclick = () => done(false);
  });
}
const ads = createAds({ notice: adNotice, verify: v => { const e = $('adv'); if (e) e.classList.toggle('hidden', !v); }, api, onBusy: b => { adBusy = b; if (b) { snd.ctx?.suspend?.(); } else { snd.ctx?.resume?.(); last = performance.now(); } } });
let toastT; const toast = m => { if (!m) return; const e = $('toast'); e.textContent = m; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2800); };

// ---------------------------------------------------------------- state
const S = { me: null, cfg: { coinsPerGram: 10000, minWithdrawCoins: 50000, dailyBonusCoins: 25, levelNeeds: [0], levelRewardBase: 100 }, ch: null, wallet: null, suit: ls.get('wr_suit', 'nova'), online: false, tonUI: null, lbBy: 'distance', levelClaimed: 0, rewardLeft: 0, refPending: false, gate: '' };
let mode = 'boot', game = null, attract = null, runP = null, sheetOpen = false, acc = 0, last = performance.now(), frames = 0, slow = 0, firstFrame = true, tutLeft = ls.get('wr_tut', 5), roundsDone = 0, interAt = 0, leaving = false, adCool = false;
const localBest = ls.get('wr_best', { d: 0, s: 0 });
const SUIT_INFO = { nova: [0, '#35e0ff'], ember: [1500, '#ff8a3d'], jade: [4000, '#47ffa8'], frost: [6000, '#9be7ff'], royal: [8000, '#d66bff'], shadow: [12000, '#ff3d71'], gold: [15000, '#ffcf4a'], rose: [20000, '#ff9be6'] };
const bestD = () => Math.max(localBest.d, Number(S.me?.best_distance || 0)), bestS = () => Math.max(localBest.s, Number(S.me?.best_score || 0));

// ---------------------------------------------------------------- levels (derived from lifetime distance; thresholds come from the server)
function levelInfo(td) {
  const N = S.cfg.levelNeeds?.length ? S.cfg.levelNeeds : [0]; let L = 1; while (L < N.length && td >= N[L]) L++;
  const cur = N[L - 1], nxt = L < N.length ? N[L] : null; return { L, cur, nxt, p: nxt ? Math.max(0, Math.min(1, (td - cur) / (nxt - cur))) : 1 };
}
const claimable = () => { const L = levelInfo(Number(S.me?.total_distance || 0)).L; let sum = 0; for (let i = (S.levelClaimed || 0) + 1; i <= L; i++) sum += i * Number(S.cfg.levelRewardBase || 0); return sum; };
const chText = c => c ? (i18n.has('ch_' + c.type) ? t('ch_' + c.type, { n: fmt(c.target) }) : c.label) : t('ch_na');

// ---------------------------------------------------------------- setup
try { tg?.ready(); tg?.expand(); tg?.disableVerticalSwipes?.(); tg?.setHeaderColor?.('#050a1c'); tg?.setBackgroundColor?.('#050a1c'); if (tg?.isVersionAtLeast?.('8.0')) tg?.requestFullscreen?.(); } catch {}
function insets() { const a = tg?.safeAreaInset || {}, b = tg?.contentSafeAreaInset || {}; const st = (a.top || 0) + (b.top || 0), sb = (a.bottom || 0); document.documentElement.style.setProperty('--st', Math.max(8, st + 8) + 'px'); document.documentElement.style.setProperty('--sb', sb + 'px'); }
insets(); tg?.onEvent?.('safeAreaChanged', insets); tg?.onEvent?.('contentSafeAreaChanged', insets); tg?.onEvent?.('fullscreenChanged', insets);
i18n.set(ls.get('wr_lang', null) || (['ar', 'en', 'ru', 'tr'].includes((tg?.initDataUnsafe?.user?.language_code || '').slice(0, 2)) ? tg.initDataUnsafe.user.language_code.slice(0, 2) : 'en'));

const cv = $('cv'), R = new Renderer(cv), snd = new Sound(); snd.load(); R.hero.setSuit(S.suit);
if (ls.get('wr_low', false)) { R.low = true; R.resize(); }
const onResize = () => { if (document.body.classList.contains('kb')) return; R.resize(); insets(); };
// on-screen keyboard: hide the bottom bar, don't resize the game canvas, keep the focused field in view
let kbT;
addEventListener('focusin', e => { if (!e.target.matches?.('input,textarea,select')) return; clearTimeout(kbT); document.body.classList.add('kb'); setTimeout(() => e.target.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 320); });
addEventListener('focusout', () => { clearTimeout(kbT); kbT = setTimeout(() => { if (document.activeElement?.matches?.('input,textarea,select')) return; document.body.classList.remove('kb'); setTimeout(onResize, 120); setTimeout(onResize, 500); }, 150); }); addEventListener('resize', onResize); addEventListener('orientationchange', () => setTimeout(onResize, 200));
new ResizeObserver(onResize).observe(cv);

const newAttract = () => { attract = new Sim({ seed: (Math.random() * 1e9) | 0, attract: true }); attract.invuln = 0; firstFrame = true; };
newAttract();

// ---------------------------------------------------------------- game flow
function show(id, y) { $(id).classList.toggle('hidden', !y); }
function goHome(keep) {
  mode = 'home'; game = null; show('hud', false); show('home', true); show('nav', true); show('over', false); show('pause', false); snd.stopMusic(); snd.setWind(0, false); if (!keep) newAttract(); refreshHome();
  try { tg?.disableClosingConfirmation?.(); } catch {}
}
// every Play press first shows the native AdsGram task (like the ODDXS bot); the player taps it, then continues
let pgBusy = false;
async function startRun() {
  if (S.cfg.maintenance || S.gate || S.openLock || pgBusy) return;
  if (S.online && S.att && S.att.left <= 0) return beginRun();
  if (S.online && !S.adtask?.block) await Promise.race([loadTasks(), new Promise(r => setTimeout(r, 2500))]); // not loaded yet / settings changed
  const A = S.adtask;
  if (S.online && A?.block && await showTaskGate(A)) return;
  beginRun();
}
function showTaskGate(A) {
  return new Promise(async res => {
    pgBusy = true; const box = $('pgBox'), go = $('pgGo'); box.innerHTML = ''; go.disabled = true;
    show('pg', true);
    const ok = await Promise.race([customElements.whenDefined('adsgram-task').then(() => true), new Promise(r => setTimeout(() => r(false), 8000))]);
    if (!ok) { show('pg', false); pgBusy = false; return res(false); }
    let done = false, timer;
    const close = () => { clearTimeout(timer); show('pg', false); box.innerHTML = ''; pgBusy = false; };
    const proceed = () => { if (done) return; done = true; close(); res(true); beginRun(); };
    const el = document.createElement('adsgram-task'); el.setAttribute('data-block-id', A.block); el.setAttribute('data-debug', 'false'); el.className = 'adtask';
    el.innerHTML = `${A.reward > 0 && A.left > 0 ? `<span slot="reward" class="at-rw">+${fmt(A.reward)}</span>` : ''}<div slot="button" class="at-btn">${t('task_go')}</div><div slot="claim" class="at-btn claim">${t('task_claim')}</div><div slot="done" class="at-btn done">${t('task_done')}</div>`;
    el.addEventListener('pointerdown', () => { go.disabled = false; });
    el.addEventListener('reward', async () => {
      try { const r = await api('/api/adtask/claim', { method: 'POST', body: {} }); S.me.coins = r.coins; S.adtask.left = r.left; toast(t('task_claimed', { n: fmt(r.awarded) })); snd.play('win'); snd.vibe('ok'); } catch (e) { toast(errMsg(e)); }
      setTimeout(proceed, 700);
    });
    el.addEventListener('onBannerNotFound', () => { if (!done) { done = true; close(); res(false); beginRun(); } });
    go.onclick = () => { snd.play('click'); proceed(); };
    $('pgX').onclick = () => { if (done) return; done = true; close(); snd.play('click'); res(true); };
    box.appendChild(el); show('pg', true); renderHomeSoon();
    timer = setTimeout(() => { go.disabled = false; }, 6000); // never trap the player if the task cannot be clicked
  });
}
function renderHomeSoon() {}
function beginRun() {
  if (S.cfg.maintenance || S.gate || S.openLock) return;
  if (S.online && S.att && S.att.left <= 0) { toast(t('att_none')); snd.vibe('err'); if (mode !== 'home') goHome(); return; }
  if (S.online && S.att) S.att.left--;
  snd.init(); snd.startMusic(); snd.play('click');
  R.newWorld((Math.random() * 1e9) | 0); game = new Sim({ seed: (Math.random() * 1e9) | 0, jumps: SUIT_LIST.indexOf(S.suit) + 1 || 1 }); R.ghost.length = 0; R.rings.length = 0; R.floaters.length = 0; R.hero.spin = 0; firstFrame = true; acc = 0;
  show('home', false); show('nav', false); show('over', false); show('pause', false); show('hud', true); mode = 'play';
  $('hHint').classList.toggle('hidden', tutLeft <= 0); if (tutLeft > 0) { tutLeft--; ls.set('wr_tut', tutLeft); setTimeout(() => $('hHint').classList.add('hidden'), 7000); }
  runP = S.online ? api('/api/run/start', { method: 'POST', body: {} }).then(r => { if (r?.attempts) S.att = r.attempts; return r; }).catch(e => { if (e?.code === 'no_attempts' || String(e?.message || e).includes('no_attempts')) { if (e.data?.attempts) S.att = e.data.attempts; else if (S.att) S.att.left = 0; } return null; }) : Promise.resolve(null);
  try { tg?.enableClosingConfirmation?.(); } catch {}
}
function setPause(p) {
  if (p && mode === 'play') { mode = 'pause'; show('pause', true); snd.setWind(0, false); if (snd.ctx) snd.ctx.suspend?.(); }
  else if (!p && mode === 'pause') { mode = 'play'; show('pause', false); snd.ctx?.resume?.(); last = performance.now(); }
}
async function endRun() {
  mode = 'over'; roundsDone++; snd.stopMusic(); snd.setWind(0, false); show('hud', false);
  const g = game, res = { score: g.score, dist: Math.floor(g.dist), tok: g.tokens, chain: g.maxCombo, spd: Math.round(g.topSpeed * 3.6), swings: g.swings };
  const pbD = res.dist > bestD(), pbS = res.score > bestS(); localBest.d = Math.max(localBest.d, res.dist); localBest.s = Math.max(localBest.s, res.score); ls.set('wr_best', localBest);
  const lvBefore = levelInfo(Number(S.me?.total_distance || 0)).L;
  $('rScore').textContent = '0'; $('rDist').textContent = fmt(res.dist); $('rTok').textContent = fmt(res.tok); $('rChain').textContent = res.chain; $('rSpd').textContent = res.spd;
  $('rBest').textContent = fmt(Math.max(bestD(), res.dist)); $('newBest').classList.toggle('hidden', !(pbD || pbS) || res.dist < 30); $('lvUp').classList.add('hidden'); $('rSave').textContent = S.online ? t('r_saving') : t('r_offline');
  show('over', true); countUp($('rScore'), res.score); snd.play(pbD ? 'win' : 'click'); snd.vibe(pbD ? 'ok' : 'light');
  $('rChal').classList.add('hidden');
  if (S.online && runP) {
    try {
      const run = await runP; if (!run?.runId) throw new Error('no run');
      const out = await api('/api/run/finish', { method: 'POST', body: { runId: run.runId, coins: res.tok, distance: res.dist, score: res.score, chain: res.chain, swings: res.swings, topSpeed: res.spd } });
      S.me = { ...S.me, coins: out.totalCoins, best_distance: out.bestDistance, best_score: out.bestScore, total_distance: out.totalDistance ?? (Number(S.me?.total_distance || 0) + res.dist) };
      if (out.challenge) S.ch = out.challenge;
      $('rSave').textContent = out.awardedCoins > 0 ? `+${fmt(out.awardedCoins)} ${t('coins_unit')}` : t('r_saved'); if (out.awardedCoins < res.tok) $('rSave').textContent += ' ' + t('r_cap');
      if (levelInfo(Number(S.me.total_distance)).L > lvBefore) { $('lvUp').classList.remove('hidden'); snd.play('win'); }
      refreshHome();
    } catch (e) { $('rSave').textContent = errMsg(e) || t('r_failed'); }
  }
}
function countUp(el, to) { const t0 = performance.now(), d = 900; (function f(n) { const k = Math.min(1, (n - t0) / d); el.textContent = fmt(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(f); })(t0); }

// ---------------------------------------------------------------- input
// Gestures (no on-screen buttons):  swipe up = jump / flip / web trick   swipe down = slide / dive / cancel web
// press and hold = shoot the web (on the ground it waits ~100ms so a swipe is never mistaken for a hold)
const T = $('touch'), SWIPE_PX = 24, HOLD_MS = 100;
let ptr = null, g0 = null;
const pressNow = () => { if (g0 && !g0.pressed && mode === 'play') { g0.pressed = true; clearTimeout(g0.timer); game.press(); } };
T.addEventListener('pointerdown', e => {
  if (mode !== 'play' || ptr !== null) return; ptr = e.pointerId; try { T.setPointerCapture(e.pointerId); } catch {} snd.init(); e.preventDefault();
  g0 = { x: e.clientX, y: e.clientY, t: performance.now(), pressed: false, swiped: false, timer: 0 };
  if (game.web.st !== 'none') pressNow(); else g0.timer = setTimeout(pressNow, HOLD_MS);
});
T.addEventListener('pointermove', e => {
  if (e.pointerId !== ptr || !g0 || g0.swiped || mode !== 'play') return;
  const dx = e.clientX - g0.x, dy = e.clientY - g0.y;
  if (Math.hypot(dx, dy) < SWIPE_PX || Math.abs(dy) < Math.abs(dx) * .8) return;
  g0.swiped = true; clearTimeout(g0.timer); const dir = dy < 0 ? 'up' : 'down';
  game.swipe(dir); snd.vibe('light');
  if (g0.pressed) game.release(); // a swipe ends any web hold started by this finger
});
const up = e => {
  if (e.pointerId !== ptr) return; ptr = null; const g = g0; g0 = null; if (!g) return; clearTimeout(g.timer);
  if (mode !== 'play') return;
  if (g.swiped) return;
  if (!g.pressed) { game.press(); game.release(); } else game.release(); // quick tap = short web
};
T.addEventListener('pointerup', up); T.addEventListener('pointercancel', up); T.addEventListener('lostpointercapture', up);
addEventListener('keydown', e => { if (mode === 'play' && !e.repeat && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) { game.swipe(e.code === 'ArrowUp' ? 'up' : 'down'); e.preventDefault(); } if (e.code === 'Space' && !e.repeat) { if (mode === 'play') game.press(); else if (mode === 'home' && !sheetOpen) startRun(); e.preventDefault(); } if (e.code === 'Escape') setPause(mode === 'play'); });
addEventListener('keyup', e => { if (e.code === 'Space' && mode === 'play') game.release(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (mode === 'play') setPause(true); snd.ctx?.suspend?.(); } else if (mode !== 'pause') snd.ctx?.resume?.(); });
$('btnPause').onclick = () => { snd.play('click'); setPause(true); };
$('btnResume').onclick = () => { snd.play('click'); setPause(false); };
$('btnQuit').onclick = () => { show('pause', false); snd.ctx?.resume?.(); mode = 'play'; game.crash('quit'); game.phase = 'over'; game.over = true; endRun(); };
// an interstitial after every N finished rounds (N from the admin panel; 0 = off). Shown when leaving the result screen.
async function maybeInter() {
  const n = Number(ads.cfg.everyRounds) | 0; if (!n || !S.online || roundsDone === 0 || roundsDone % n !== 0 || interAt === roundsDone) return;
  interAt = roundsDone; await ads.interstitial('inter');
}
const leave = fn => async () => { if (leaving) return; leaving = true; try { snd.play('click'); await maybeInter(); } catch {} leaving = false; fn(); };
$('btnPlay').onclick = startRun; $('btnAgain').onclick = leave(startRun); $('btnHome').onclick = leave(goHome);
// ---------------------------------------------------------------- events
function handle(s, list) {
  for (const e of list) {
    R.onEvent(e, s);
    if (s !== game) continue; // the home-screen city is silent: only a real run makes sound
    switch (e.type) {
      case 'shoot': snd.play('shoot'); break;
      case 'webmiss': snd.play('miss'); break;
      case 'attach': snd.play('attach', Math.min(8, e.combo)); snd.vibe('light'); if (e.combo > 1) snd.play('chain', e.combo); break;
      case 'release': snd.play('release'); break;
      case 'jump': snd.play('jump'); break;
      case 'levelup': snd.play('speed'); snd.vibe('ok'); break;
      case 'milestone': snd.play('win'); snd.vibe('ok'); break;
      case 'slide': snd.play('slide'); break;
      case 'dive': snd.play('dive'); break;
      case 'roll': snd.play('roll'); snd.vibe('light'); break;
      case 'trick': case 'flip': snd.play('trick'); snd.vibe('light'); break;
      case 'climb': snd.play('jump'); break;
      case 'land': snd.play('land', e.hard ? 1 : 0); if (e.hard) snd.vibe('heavy'); break;
      case 'token': snd.play('token', Math.min(7, s.tokens % 8)); break;
      case 'power': snd.play('ring'); snd.vibe('ok'); break;
      case 'shieldbreak': snd.play('crash'); snd.vibe('heavy'); break;
      case 'ring': snd.play('ring'); snd.vibe('ok'); break;
      case 'crash': snd.play('crash'); snd.vibe('err'); break;
      case 'over': if (s === game && mode === 'play') endRun(); break;
    }
  }
  list.length = 0;
}
function hud(s) {
  const h = (id, v) => { const e = $(id); if (e._v !== v) { e._v = v; e.textContent = v; } };
  h('hLv', s.level); h('hScore', fmt(s.score)); h('hDist', fmt(s.dist)); h('hTok', fmt(s.tokens)); h('hSpd', Math.round(s.speed * 3.6));
  const pk = ['magnet', 'shield', 'fever'].filter(k => s.pw[k] > 0).map(k => k + Math.ceil(s.pw[k])).join(); const pe = $('hPow');
  if (pe._k !== pk) { pe._k = pk; pe.innerHTML = ['magnet', 'shield', 'fever'].filter(k => s.pw[k] > 0).map(k => `<span class="pw ${k}">${({ magnet: '🧲', shield: '🛡', fever: '⚡' })[k]}<b>${Math.ceil(s.pw[k])}</b></span>`).join(''); }
  const m = $('hMult'), show = s.combo >= 2; m.classList.toggle('hidden', !show);
  if (show) { m.firstElementChild.textContent = 'x' + s.mult + '  ·  ' + s.combo; $('hMultBar').style.width = (s.grounded ? Math.max(0, 1 - s.groundT / .9) * 100 : 100) + '%'; }
}
// ---------------------------------------------------------------- loop
const STEP = 1 / 120;
function frame(now) {
  requestAnimationFrame(frame); let dt = (now - last) / 1000; last = now; if (dt > .05) dt = .05; if (dt <= 0) return;
  if (window.__wr?.freeze) return;
  frames++; if (frames > 40 && frames < 160) { slow += dt; if (frames === 159 && slow / 119 > .027 && !R.low) { R.low = true; R.resize(); } }
  const s = (mode === 'play' || mode === 'pause' || mode === 'over') && game ? game : attract;
  if (sheetOpen && s === attract && (frames & 1)) return;
  if (mode !== 'pause') {
    if (R.hitStop > 0) { R.hitStop -= dt; dt *= .15; }
    acc += dt; let n = 0, k = 0;
    while (acc >= STEP && n++ < 10) { if (s === attract && (k++ & 1) === 0) bot(s, .86); s.step(STEP); acc -= STEP; }
    if (n >= 10) acc = 0;
    handle(s, s.events);
    if (s === attract && s.over) { if (!s._rt) s._rt = now; if (now - s._rt > 900) newAttract(); }
  }
  R.updateCam(s, mode === 'pause' ? 0 : dt, firstFrame ? 'snap' : 'smooth'); firstFrame = false;
  if (mode !== 'pause') R.stepFx(dt, s);
  R.draw(s, mode === 'pause' ? 0 : dt);
  if (s === game && mode === 'play') {
    hud(s); snd.setWind(s.speed, true); snd.intensity = s.speed < 18 ? 0 : s.speed < 28 ? 1 : 2;
  }
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- UI: sheets
const sheets = { rank: 'sh-rank', wallet: 'sh-wallet', daily: 'sh-daily', refs: 'sh-refs', suits: 'sh-suits', settings: 'sh-settings' };
function openSheet(k) {
  if (!sheets[k] || S.gate) return; snd.init(); snd.play('click'); for (const v of Object.values(sheets)) show(v, false); show(sheets[k], true); sheetOpen = true; show('nav', false);
  if (k === 'rank') loadLB(); if (k === 'wallet') { loadHist(); renderWallet(); } if (k === 'daily') loadTasks(); if (k === 'refs') loadRefs(); if (k === 'suits') renderSuits(); if (k === 'settings') renderSettings();
}
function closeSheets() { for (const v of Object.values(sheets)) show(v, false); sheetOpen = false; if (mode === 'home') { show('nav', true); refreshHome(); } snd.play('click'); }
document.querySelectorAll('[data-sheet]').forEach(b => b.onclick = () => openSheet(b.dataset.sheet));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheets);
$('btnSettings').onclick = () => openSheet('settings');
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b)); S.lbBy = b.dataset.by; loadLB(); });
const cooldown = () => { adCool = true; renderAll(); setTimeout(() => { adCool = false; renderAll(); }, 4500); };

function refreshHome() {
  const td = Number(S.me?.total_distance || 0), li = levelInfo(td);
  $('hBest').textContent = fmt(bestD()); $('hBestS').textContent = fmt(bestS()); $('hCoins').textContent = fmt(S.me?.coins || 0);
  $('hLvl').textContent = li.L; $('hLvBar').style.width = li.p * 100 + '%'; $('hLvTxt').textContent = li.nxt ? t('tk_next', { m: fmt(li.nxt - td) }) : t('tk_lvmax');
  const A = ads.cfg, earnOn = S.online && A.rewardCoins > 0 && A.rewardDaily > 0;
  $('earnCard').classList.toggle('hidden', !earnOn || S.refPending); $('refBanner').classList.toggle('hidden', !S.refPending || !S.online); if (S.refPending) { const P = S.refProg || { done: 0, need: 5 }; $('refBanner').querySelector('small').textContent = t('rfc_desc', { n: P.need }); $('refBanner').querySelector('.erw').textContent = `${P.done}/${P.need}`; }
  $('btnPlay').disabled = !!S.openLock; $('btnPlay').querySelector('span').textContent = S.openLock ? t('ad_wait') : t('home_play');
  const AT = S.att, atOn = S.online && !!AT && ads.cfg.attemptAds > 0 && (AT.packsLeft > 0 || AT.left <= 0);
  $('attCard').classList.toggle('hidden', !atOn); if (AT) { $('runsLeft').textContent = S.online ? `${AT.left} ${t('att_runs')}` : 'PLAY'; $('attCard').classList.toggle('off', AT.packsLeft <= 0); $('attCard').classList.toggle('urgent', AT.left <= 0);
    $('attSub').textContent = AT.packsLeft > 0 ? t('att_sub', { n: AT.need, r: AT.packRuns, k: AT.ads }) : t('att_limit'); $('attRw').textContent = AT.packsLeft > 0 ? `${AT.ads}/${AT.need}` : '✓'; }
  $('earnSub').textContent = S.rewardLeft > 0 ? t('tk_earn_desc', { n: fmt(A.rewardCoins), a: S.rewardLeft }) : t('tk_limit'); $('earnRw').textContent = S.rewardLeft > 0 ? '+' + fmt(A.rewardCoins) : '✓'; $('earnCard').classList.toggle('off', S.rewardLeft <= 0);
}
async function loadLB() {
  const l = $('lbList'); l.innerHTML = `<div class="empty">${t('loading')}</div>`;
  try {
    const d = await api('/api/leaderboard?by=' + S.lbBy); if (!d.players.length) { l.innerHTML = `<div class="empty">${t('lb_empty')}</div>`; return; }
    l.innerHTML = d.players.map((p, i) => `<div class="leader ${p.me ? 'me' : ''}"><div style="display:flex;align-items:center"><span class="rk">${i + 1}</span><span>${esc(p.first_name || p.username || 'Runner')}</span></div><b>${fmt(S.lbBy === 'score' ? p.best_score : p.best_distance)}${S.lbBy === 'score' ? '' : ' ' + t('unit_m')}</b></div>`).join('');
  } catch { l.innerHTML = `<div class="empty">${t('lb_fail')}</div>`; }
}

// ---- tasks: daily check-in, native AdsGram task, admin tasks
S.tasks = []; S.adtask = { block: '', reward: 0, left: 0 };
async function loadTasks() { renderTasks(); if (!S.online) return; try { const d = await api('/api/tasks'); S.tasks = d.tasks; S.adtask = d.adtask; } catch {} renderTasks(); }
const TICO = { link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>', channel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>' };
function renderTasks() {
  const d = $('btnDaily'); d.disabled = !S.online || !S.dailyReady; d.firstElementChild.textContent = S.dailyReady ? t('claim') : t('done_today'); $('tkDailyD').textContent = t('tk_checkin_d', { n: fmt(S.cfg.dailyBonus || 25) });
  const L = $('taskList');
  if (!S.tasks.length) L.innerHTML = `<div class="empty">${t('tk_none')}</div>`;
  else L.innerHTML = S.tasks.map(x => `<div class="task"><div class="tico c">${TICO[x.kind] || TICO.link}</div><div class="tbody"><h3>${esc(x.title)}</h3><div class="fine gold">+${fmt(x.reward)} ${t('coins_unit')}</div></div><button class="cta sm tbtn" data-tid="${x.id}" ${x.done ? 'disabled' : ''}><span>${x.done ? t('task_done') : (x.started ? t('task_claim') : t('task_go'))}</span></button></div>`).join('');
  L.querySelectorAll('[data-tid]').forEach(b => b.onclick = () => taskAct(Number(b.dataset.tid), b));
  mountAdTask(); refreshHome();
}
async function taskAct(id, btn) {
  const x = S.tasks.find(q => q.id === id); if (!x || x.done || !S.online) return; snd.play('click'); btn.disabled = true;
  try {
    if (!x.started) {
      await api('/api/tasks/start', { method: 'POST', body: { id } }); x.started = true;
      try { if (/^https?:\/\/t\.me\//.test(x.url) && tg?.openTelegramLink) tg.openTelegramLink(x.url); else if (tg?.openLink) tg.openLink(x.url); else window.open(x.url, '_blank'); } catch {}
      toast(t('task_open_first'));
    } else {
      const r = await api('/api/tasks/claim', { method: 'POST', body: { id } }); x.done = true; S.me.coins = r.coins; toast(t('task_claimed', { n: fmt(r.awarded) })); snd.play('win'); snd.vibe('ok');
    }
  } catch (e) { toast(errMsg(e)); }
  renderTasks();
}
async function mountAdTask() {
  const A = S.adtask, wrap = $('adTaskWrap'), box = $('adTaskBox'), on = !!A.block && A.reward > 0 && S.online;
  wrap.classList.toggle('hidden', !on); if (!on) return;
  $('adTaskInfo').textContent = A.left > 0 ? t('tk_adtask_left', { a: A.left }) : t('tk_limit');
  if (A.left <= 0) { box.innerHTML = ''; box._b = null; return; }
  if (box._b === A.block && box.firstChild) return; box._b = A.block; box.innerHTML = '';
  const ok = await Promise.race([customElements.whenDefined('adsgram-task').then(() => true), new Promise(r => setTimeout(() => r(false), 5000))]);
  if (!ok) { wrap.classList.add('hidden'); box._b = null; return; }
  const el = document.createElement('adsgram-task'); el.setAttribute('data-block-id', A.block); el.setAttribute('data-debug', 'false'); el.className = 'adtask';
  el.innerHTML = `<span slot="reward" class="at-rw">+${fmt(A.reward)}</span><div slot="button" class="at-btn">${t('task_go')}</div><div slot="claim" class="at-btn claim">${t('task_claim')}</div><div slot="done" class="at-btn done">${t('task_done')}</div>`;
  el.addEventListener('reward', async () => {
    try { const r = await api('/api/adtask/claim', { method: 'POST', body: {} }); S.me.coins = r.coins; S.adtask.left = r.left; toast(t('task_claimed', { n: fmt(r.awarded) })); snd.play('win'); snd.vibe('ok'); } catch (e) { toast(errMsg(e)); }
    box._b = null; renderTasks();
  });
  el.addEventListener('onBannerNotFound', () => { wrap.classList.add('hidden'); box._b = null; });
  box.appendChild(el);
}
$('btnDaily').onclick = async () => { $('btnDaily').disabled = true; try { const r = await api('/api/daily/claim', { method: 'POST', body: {} }); S.me.coins = r.totalCoins; S.dailyReady = false; toast(t('claimed_n', { n: fmt(r.awarded) })); snd.play('win'); } catch (e) { toast(errMsg(e)); } renderTasks(); };
async function doEarn() {
  if (adBusy || adCool || S.rewardLeft <= 0 || !S.online) return; snd.init(); snd.play('click');
  const r = await ads.rewarded('reward');
  if (!r.ok) { const m = r.error ? errMsg(r.error) : r.message; if (m) toast(m); return renderAll(); }
  if (r.coins != null) S.me.coins = r.coins; S.rewardLeft = r.rewardLeft; toast(t('earn_got', { n: fmt(r.rewardCoins) })); snd.play('win'); snd.vibe('ok'); cooldown();
}
$('earnCard').onclick = doEarn;
async function doAttempt() {
  if (adBusy || adCool || !S.online || !S.att || S.att.packsLeft <= 0) return; snd.init(); snd.play('click');
  const r = await ads.rewarded('attempt');
  if (!r.ok) { const m = r.error ? errMsg(r.error) : r.message; if (m) toast(m); return renderAll(); }
  if (r.attempts) { const had = S.att.left; S.att = r.attempts; toast(S.att.left > had ? t('att_got', { r: S.att.packRuns }) : t('att_prog', { k: S.att.ads, n: S.att.need })); snd.play(S.att.left > had ? 'win' : 'click'); snd.vibe('ok'); }
  cooldown();
}
$('attCard').onclick = doAttempt;
async function doRefAd() {
  if (adBusy || adCool || !S.refPending) return; snd.init(); snd.play('click');
  const r = await ads.rewarded('referral');
  if (!r.ok) { const m = r.error ? errMsg(r.error) : r.message; if (m) toast(m); return renderAll(); }
  const rp = r.refProg; if (rp) S.refProg = { done: rp.done, need: rp.need };
  if (!rp || rp.qualified) { S.refPending = false; toast(t('earn_ref_ok')); snd.play('win'); } else { toast(t('rfc_prog', { k: rp.done, n: rp.need })); snd.play('click'); }
  cooldown(); renderAll();
}
$('refBanner').onclick = doRefAd;

// ---- suits + settings + language
function renderSuits() {
  const b = bestD(); $('suitList').innerHTML = SUIT_LIST.map(k => { const [need, col] = SUIT_INFO[k], ok = b >= need; return `<button class="suit ${S.suit === k ? 'on' : ''} ${ok ? '' : 'lock'}" data-s="${k}"><canvas class="sw-cv" width="120" height="130" data-k="${k}" style="border-color:${col}"></canvas><b>${t('su_' + k)}</b><em class="jm">${t('su_jumps', { n: SUIT_LIST.indexOf(k) + 1 })}</em><small>${ok ? (S.suit === k ? t('su_on') : t('su_pick')) : '🔒 ' + fmt(need) + ' ' + t('unit_m')}</small></button>`; }).join('');
  document.querySelectorAll('.sw-cv').forEach(c => drawSuitPreview(c, c.dataset.k));
  document.querySelectorAll('.suit').forEach(el => el.onclick = () => { const k = el.dataset.s; if (b < SUIT_INFO[k][0]) return toast(t('su_need', { n: fmt(SUIT_INFO[k][0]) })); S.suit = k; ls.set('wr_suit', k); R.hero.setSuit(k); snd.play('click'); renderSuits(); });
}
function langButtons(el, onPick) {
  el.innerHTML = LANGS.map(l => `<button class="lang ${i18n.code === l.code ? 'on' : ''}" data-l="${l.code}"><span>${l.flag}</span><b>${l.name}</b></button>`).join('');
  el.querySelectorAll('.lang').forEach(b => b.onclick = () => { ls.set('wr_lang', b.dataset.l); i18n.set(b.dataset.l); snd.play('click'); onPick?.(); langButtons(el, onPick); renderAll(); });
}
function renderSettings() { $('sSfx').checked = snd.sfxOn; $('sMusic').checked = snd.musicOn; $('sHaptic').checked = snd.hapticsOn; $('sLow').checked = R.low; $('sVer').textContent = 'WEB RUSH v' + (S.cfg.version || '2.3'); langButtons($('langList')); }
$('sSfx').onchange = e => snd.setSfxOn(e.target.checked); $('sMusic').onchange = e => { snd.setMusicOn(e.target.checked); }; $('sHaptic').onchange = e => snd.setHaptics(e.target.checked);
$('sLow').onchange = e => { R.low = e.target.checked; ls.set('wr_low', R.low); R.resize(); };

// ---------------------------------------------------------------- referrals
async function loadRefs() {
  const R0 = S.cfg.referral || {}; $('rfReward').textContent = '+' + fmt(R0.reward || 0); const bn = $('rfBonus'); bn.classList.toggle('hidden', !R0.inviteeBonus); bn.textContent = R0.inviteeBonus ? t('rf_bonus', { n: fmt(R0.inviteeBonus) }) : '';
  const RN = R0.ads || 5; $('rfS2').textContent = t('rf_s2', { n: RN }); $('rfWarn').textContent = t('rf_warn', { n: RN });
  try {
    const d = await api('/api/referrals'); S.ref = d; $('rfReward').textContent = '+' + fmt(d.reward); $('rfLink').value = d.link || t('rf_nolink');
    $('rfTotal').textContent = fmt(d.total); $('rfDone').textContent = fmt(d.qualified); $('rfEarn').textContent = fmt(d.earned);
    $('rfList').className = d.list.length ? '' : 'empty';
    $('rfList').innerHTML = d.list.length ? d.list.map(x => `<div class="hi"><span>${esc(x.name)}</span><b class="${x.done ? 'st-paid' : 'st-pending'}">${x.done ? '+' + fmt(x.reward) + ' ' + t('coins_unit') : t('rf_ads_prog', { k: x.adsDone || 0, n: d.ads || RN })}</b></div>`).join('') : t('rf_none');
  } catch { $('rfLink').value = t('rf_open_tg'); }
}
async function copyText(v) { try { await navigator.clipboard.writeText(v); return true; } catch { try { const e = $('rfLink'); e.select(); document.execCommand('copy'); return true; } catch { return false; } } }
$('rfCopy').onclick = async () => { const l = S.ref?.link; if (!l) return toast(t('rf_nolink')); snd.play('click'); toast(await copyText(l) ? t('rf_copied') : t('rf_copy_fail')); };
$('rfShare').onclick = () => {
  const l = S.ref?.link; if (!l) return toast(t('rf_nolink')); snd.play('click'); const text = t('rf_share_text');
  try { if (tg?.openTelegramLink) return tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(l)}&text=${encodeURIComponent(text)}`); } catch {}
  if (navigator.share) navigator.share({ url: l, text }).catch(() => {}); else copyText(l).then(ok => toast(ok ? t('rf_copied') : l));
};

// ---------------------------------------------------------------- wallet
const short = a => a ? `${a.slice(0, 7)}…${a.slice(-6)}` : '';
const gfmt = v => Number(v || 0).toFixed(4);
const wdLeft = () => S.me?.wdNextAt ? Math.max(0, new Date(S.me.wdNextAt).getTime() - Date.now()) : 0;
const fmtWait = ms => { const m = Math.ceil(ms / 60000); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
setInterval(() => { if (S.online && !document.hidden && S.me) api('/api/ping').catch(() => {}); }, 60000);
setInterval(() => { if (wdLeft() > 0 && sheetOpen) renderWallet(); }, 30000);
function renderWallet() {
  const me = S.me || {}, cfg = S.cfg, A = ads.cfg, coins = Number(me.coins || 0), gb = Number(me.gram_balance || 0);
  $('wCoins').textContent = fmt(coins); $('wGramB').textContent = gfmt(gb);
  $('cRate').textContent = `${fmt(cfg.coinsPerGram)} ${t('coins_unit')} = 1 GRAM`; $('cMin').textContent = fmt(cfg.minConvertCoins || 1) + ' ' + t('coins_unit');
  $('cPrev').textContent = '≈ ' + gfmt((Math.floor(Number($('cAmount').value) || 0)) / (cfg.coinsPerGram || 1)) + ' Gram';
  const needC = A.convertRequired > 0, hasT = Number(me.convert_ticket || 0) > 0;
  $('cTag').textContent = needC ? t('tag_1ad') : t('tag_noad');
  $('btnConvert').firstElementChild.textContent = needC && !hasT ? t('btn_convert_ad') : t('btn_convert'); $('btnConvert').disabled = !S.online || adBusy || adCool;
  $('wStatus').textContent = t('w_conn') + (S.wallet ? ' · ' + short(S.wallet) : ''); $('wStatus').classList.add('ok'); $('wAddr').textContent = S.wallet || ''; $('wAddrView').classList.toggle('hidden', !S.wallet || S.editAddr); $('wAddrForm').classList.toggle('hidden', !!S.wallet && !S.editAddr);
  $('wMin').textContent = Number(cfg.minWithdrawGram || 0) + ' Gram'; { const mx = Number(cfg.maxWithdrawGram || 0); $('wMaxRow').classList.toggle('hidden', !(mx > 0)); $('wMaxV').textContent = mx + ' Gram'; }
  const req = Number(A.withdrawRequired || 0), got = Math.min(Number(me.wd_ads || 0), req), nextClick = A.clickEvery > 0;
  $('wdAdsRow').classList.toggle('hidden', !req); $('wdAdsTxt').textContent = `${got} / ${req}`; $('wdAdsBar').style.width = (req ? got / req * 100 : 0) + '%';
  $('wdNext').textContent = req && got < req ? (nextClick ? t('wd_next_click') : t('wd_next_watch', { s: A.minSeconds || 5 })) : '';
  $('wdTag').textContent = req ? t('tag_nads', { n: req }) : t('tag_noad');
  const b = $('btnWithdraw'), wl = wdLeft(); b.disabled = !S.wallet || !S.online || adBusy || adCool || wl > 0;
  b.firstElementChild.textContent = wl > 0 ? t('btn_wd_wait', { t: fmtWait(wl) }) : !S.wallet ? t('btn_wd_link') : (req && got < req) ? t(nextClick ? 'btn_wd_click' : 'btn_wd_ad', { a: got, n: req }) : t('btn_wd');
}
$('cAmount').oninput = renderWallet;
$('cMax').onclick = () => { $('cAmount').value = Math.floor(Number(S.me?.coins || 0)); renderWallet(); };
$('wMax').onclick = () => { const mx = Number(S.cfg?.maxWithdrawGram || 0); let v = Number(S.me?.gram_balance || 0); if (mx > 0) v = Math.min(v, mx); $('wAmount').value = Math.floor(v * 1e4) / 1e4; };
$('btnConvert').onclick = async () => {
  const amt = Math.floor(Number($('cAmount').value)), coins = Number(S.me?.coins || 0), A = ads.cfg, minC = S.cfg.minConvertCoins || 1;
  if (!Number.isSafeInteger(amt) || amt <= 0) return toast(t('t_enter_coins')); if (amt < minC) return toast(t('t_min_coins', { n: fmt(minC) })); if (amt > coins) return toast(t('t_no_coins'));
  $('btnConvert').disabled = true;
  try {
    if (A.convertRequired > 0 && !Number(S.me.convert_ticket)) {
      const r = await ads.rewarded('convert'); if (!r.ok) { const m = r.error ? errMsg(r.error) : r.message; if (m) toast(m); return renderWallet(); }
      S.me.convert_ticket = 1;
    }
    const r = await api('/api/convert', { method: 'POST', body: { coins: amt } });
    S.me.coins = r.coins; S.me.gram_balance = r.gramBalance; S.me.convert_ticket = 0; $('cAmount').value = ''; snd.play('win'); toast(t('t_converted', { n: gfmt(r.gram) }));
  } catch (e) { toast(errMsg(e)); }
  cooldown();
};
$('btnWithdraw').onclick = async () => {
  if (!S.wallet) return toast(t('btn_wd_link'));
  const A = ads.cfg, req = Number(A.withdrawRequired || 0), me = S.me;
  if (wdLeft() > 0) return toast(t('t_wd_wait', { t: fmtWait(wdLeft()) }));
  $('btnWithdraw').disabled = true;
  try {
    if (req && Number(me.wd_ads || 0) < req) {   // each tap = one ad (every Nth must be clicked) until the counter is full
      const r = await ads.rewarded('withdrawal'); if (!r.ok) { const m = r.error ? errMsg(r.error) : r.message; if (m) toast(m); return renderWallet(); }
      me.wd_ads = r.wdAds; toast(r.wdAds >= req ? t('t_ads_done') : t('t_ads_prog', { a: r.wdAds, n: req })); cooldown(); return;
    }
    const amt = Math.round(Number($('wAmount').value) * 1e9) / 1e9, gb = Number(me.gram_balance || 0), minG = Number(S.cfg.minWithdrawGram || 0);
    if (!(amt > 0)) { toast(t('t_enter_gram')); return renderWallet(); } if (amt < minG) { toast(t('t_min_gram', { n: minG })); return renderWallet(); } if (amt > gb) { toast(t('t_no_gram')); return renderWallet(); } { const mx = Number(S.cfg.maxWithdrawGram || 0); if (mx > 0 && amt > mx) { toast(t('t_max_gram', { n: mx })); return renderWallet(); } }
    const r = await api('/api/withdraw', { method: 'POST', body: { gram: amt } });
    me.gram_balance = r.remainingGram; me.wd_ads = 0; { const h = Number(S.cfg.withdrawCooldownHours || 0); me.wdNextAt = h > 0 ? new Date(Date.now() + h * 3600e3).toISOString() : null; } $('wAmount').value = ''; snd.play('win'); toast(t('t_wd_sent', { n: gfmt(r.gramAmount) })); loadHist();
  } catch (e) { toast(errMsg(e)); }
  renderWallet();
};
// manual TON address entry (no TON Connect): paste, validate on the server (checksum), save
function initTon() {
  $('wAddrPaste').onclick = async () => { try { const v = (await navigator.clipboard.readText() || '').trim(); if (v) { $('wAddrIn').value = v; return; } } catch {} $('wAddrIn').focus(); toast(t('w_addr_ph')); };
  $('wAddrChange').onclick = () => { S.editAddr = true; $('wAddrIn').value = S.wallet || ''; renderWallet(); $('wAddrIn').focus(); };
  $('wAddrSave').onclick = async () => {
    const v = $('wAddrIn').value.trim().replace(/\s+/g, ''); if (!v) return toast(t('w_addr_ph')); snd.play('click');
    $('wAddrSave').disabled = true;
    try { const r = await api('/api/wallet/link', { method: 'POST', body: { address: v } }); S.wallet = r.walletAddress; S.editAddr = false; toast(t('t_linked')); snd.play('win'); } catch (e) { toast(errMsg(e)); }
    $('wAddrSave').disabled = false; renderWallet();
  };
}
async function loadHist() { try { const d = await api('/api/history'), l = $('wHist'); if (!d.withdrawals.length) { l.textContent = t('w_hist_empty'); l.className = 'empty'; return; } l.className = ''; l.innerHTML = d.withdrawals.map(w => `<div class="hi"><span>${Number(w.gram_amount).toFixed(4)} Gram</span><b class="st-${w.status}">${i18n.has('st_' + w.status) ? t('st_' + w.status) : w.status}</b></div>`).join(''); } catch {} }
function renderAll() { refreshHome(); renderTasks(); renderWallet(); if (!$('sh-suits').classList.contains('hidden')) renderSuits(); if (!$('sh-refs').classList.contains('hidden')) loadRefs(); if (!$('sh-rank').classList.contains('hidden')) loadLB(); if (!$('sh-settings').classList.contains('hidden')) renderSettings(); }

// the entry ad can arrive late: keep Play locked until it has finished (or failed / timed out)
async function openAd(delay = 300) {
  if (!(S.online && ads.cfg.openEnabled && !S.gate)) return;
  S.openLock = true; refreshHome(); const safety = setTimeout(() => { S.openLock = false; refreshHome(); }, 25000);
  await new Promise(r => setTimeout(r, delay));
  try { if (mode === 'home' && !S.gate) await ads.interstitial('open'); } catch {}
  clearTimeout(safety); S.openLock = false; refreshHome();
}
// ---------------------------------------------------------------- forced channel subscription
function showGate(ch) { if (!ch) return; S.gate = ch; $('gateCh').textContent = ch; show('gate', true); }
$('gJoin').onclick = () => { snd.play('click'); const u = 'https://t.me/' + String(S.gate).replace('@', ''); try { if (tg?.openTelegramLink) tg.openTelegramLink(u); else window.open(u, '_blank'); } catch {} };
async function checkGate() {
  try { const r = await api('/api/sub/check', { method: 'POST', body: {} }); if (r.ok) { S.gate = ''; show('gate', false); if (mode === 'home') openAd(600); return true; } if (r.channel) { S.gate = r.channel; $('gateCh').textContent = r.channel; } toast(t('gate_no')); } catch (e) { toast(errMsg(e)); }
  return false;
}
$('gCheck').onclick = () => { snd.play('click'); checkGate(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.gate) api('/api/sub/check', { method: 'POST', body: {} }).then(r => { if (r.ok) { S.gate = ''; show('gate', false); } }).catch(() => {}); });

// ---------------------------------------------------------------- boot
const TIPS = ['tip1', 'tip2', 'tip3', 'tip4', 'tip5'];
async function loadProfile() {
  try {
    const [cfg, me] = await Promise.all([api('/api/config'), api('/api/me', { method: 'POST', body: { ref: REF } })]);
    S.cfg = { ...S.cfg, ...cfg }; if (cfg.ads) Object.assign(ads.cfg, cfg.ads); S.me = me.player; S.ch = me.challenge || null; S.wallet = me.player.wallet_address || null; S.dailyReady = !!me.dailyReady; S.levelClaimed = me.levelClaimed || 0; S.rewardLeft = me.rewardLeft ?? 0; S.att = me.attempts || null; S.refPending = !!me.refPending; S.refProg = me.refProg || null; S.online = true;
    if (me.sub?.required && !me.sub.ok) S.gate = me.sub.channel;
    if (S.cfg.maintenance) { show('maint', true); if (S.cfg.maintenanceText) $('maintTxt').textContent = S.cfg.maintenanceText; }
    if (S.cfg.announcement) setTimeout(() => toast(S.cfg.announcement), 1800);
  } catch (e) {
    S.online = false; try { const c = await api('/api/config', { timeout: 4000 }); S.cfg = { ...S.cfg, ...c }; } catch {}
    if (e.status === 403 && e.code !== 'need_subscribe') { show('maint', true); $('maintTxt').textContent = e.message; }
  }
}
(async function boot() {
  const t0 = performance.now(), bar = $('ldBar'), pct = $('ldPct'), txt = $('ldTxt'); let shown = 0, target = 0;
  const setP = (p, k) => { target = p; if (k) txt.textContent = t(k); };
  (function tick() { shown += (target - shown) * .14; if (target - shown < .002) shown = target; bar.style.width = shown * 100 + '%'; pct.textContent = Math.round(shown * 100) + '%'; if (shown < 1 || target < 1) requestAnimationFrame(tick); })();
  $('ldTip').textContent = t(TIPS[(Math.random() * TIPS.length) | 0]); txt.textContent = t('ld_city');
  setP(.1); const prof = loadProfile(); const adsP = ads.refresh();
  mode = 'boot'; R.updateCam(attract, 0, 'snap'); for (let i = 0; i < 3; i++) { attract.step(STEP * 30); R.updateCam(attract, .016, 'snap'); R.draw(attract, .016); } last = performance.now(); firstFrame = false; setP(.4, 'ld_city');
  await Promise.race([document.fonts?.ready, new Promise(r => setTimeout(r, 1500))]); setP(.6, 'ld_acct');
  await Promise.race([prof, new Promise(r => setTimeout(r, 6000))]); setP(.82, 'ld_ads');
  await Promise.race([adsP, new Promise(r => setTimeout(r, 2500))]); if (ads.cfg.openEnabled || ads.cfg.inter || ads.cfg.reward) await Promise.race([new Promise(r => { if (window.Adsgram) return r(); let n = 0; const iv = setInterval(() => { if (window.Adsgram || ++n > 12) { clearInterval(iv); r(); } }, 100); }), new Promise(r => setTimeout(r, 1500))]);
  setP(.96, 'ld_ready'); const wait = 2300 - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait)); setP(1);
  await new Promise(r => setTimeout(r, 380)); $('loading').classList.add('off'); setTimeout(() => $('loading').remove(), 800);
  if (S.online) loadTasks();
  S.openLock = !!(S.online && ads.cfg.openEnabled && !S.gate); last = performance.now(); renderAll(); goHome(true); initTon();
  if (S.gate) showGate(S.gate);
  if (!S.online && !initData) setTimeout(() => toast(t('dev_mode')), 1200);
  // ad on first entry (only when an open block is set in the admin panel); never over the subscription gate
  else if (S.online && ads.cfg.openEnabled && !S.gate) openAd(300);
  else S.openLock = false;
})();
window.__wr = { bot, get game() { return game; }, get attract() { return attract; }, R, S, startRun, get mode() { return mode; }, ads, i18n, set freeze(v) { this._f = v; }, get freeze() { return this._f; } };
