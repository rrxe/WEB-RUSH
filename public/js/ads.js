// AdsGram wrapper. Block IDs are NEVER hardcoded: they come from the server (set in the admin panel).
//  interstitial(kind)  'open' | 'inter'                       fire and forget
//  rewarded(purpose)   'convert' | 'withdrawal' | 'reward' | 'referral'
//                      server prepare -> show (watch, or click-required) -> server confirm
// Click-required ads follow the ODDXS/Thekiller "pulse" idea: the user must open the ad link, stay away >= 2.5 s, then return.
import { t } from './i18n.js';

export function createAds({ api, onBusy, notice, verify }) {
  const ads = {
    cfg: { open: '', inter: '', reward: '', second: '', openEnabled: false, everyRounds: 0, withdrawRequired: 0, convertRequired: 0, minSeconds: 5, rewardCoins: 0, rewardDaily: 0, clickEvery: 0 },
    busy: false
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  ads.refresh = async () => { try { Object.assign(ads.cfg, await api('/api/ads/settings', { timeout: 5000 })); } catch {} return ads.cfg; };
  const sdkReady = async () => { for (let i = 0; i < 24 && !window.Adsgram?.init; i++) await sleep(150); return !!window.Adsgram?.init; };

  async function runWatch(blockId) {
    if (!blockId) return { done: false, error: 'no_block' };
    if (ads.busy) return { done: false, error: 'busy' };
    if (!await sdkReady()) return { done: false, error: 'no_sdk' };
    ads.busy = true; onBusy?.(true);
    try {
      const ctl = window.Adsgram.init({ blockId });
      const r = await Promise.race([ctl.show(), new Promise((_, rej) => setTimeout(() => rej({ error: true, description: 'timeout' }), 60000))]);
      return { done: !!r?.done };
    } catch (e) { return { done: false, error: String(e?.description || e?.message || 'ad_error') }; }
    finally { ads.busy = false; onBusy?.(false); }
  }

  // ---- away tracker: detects "the user left the app (clicked the ad) and came back"
  function tracker() {
    let total = 0, awayStart = null, left = false, clickAt = 0; const subs = new Set(), undo = [];
    const mark = () => { if (!clickAt) clickAt = Date.now(); };
    const wrap = (o, k) => { try { const f = o?.[k]; if (typeof f !== 'function') return; const w = function (...a) { mark(); return f.apply(this, a); }; o[k] = w; undo.push(() => { try { if (o[k] === w) o[k] = f; } catch {} }); } catch {} };
    const onMsg = e => { let d = e.data; if (typeof d === 'string') { if (!d.includes('web_app_open')) return; try { d = JSON.parse(d); } catch { return; } } if (d?.eventType === 'web_app_open_link' || d?.eventType === 'web_app_open_tg_link') mark(); };
    const leave = () => { left = true; if (awayStart === null) awayStart = Date.now(); };
    const back = () => { if (awayStart !== null) { total += Date.now() - awayStart; awayStart = null; } subs.forEach(f => f()); };
    const vis = () => (document.visibilityState === 'hidden' ? leave() : back());
    const blur = () => setTimeout(() => { if (document.hasFocus()) { leave(); back(); return; } leave(); }, 350);
    const focus = () => { if (document.visibilityState !== 'hidden') back(); };
    const tg = window.Telegram?.WebApp;
    document.addEventListener('visibilitychange', vis); addEventListener('pagehide', leave); addEventListener('pageshow', back); addEventListener('blur', blur); addEventListener('focus', focus); addEventListener('message', onMsg);
    wrap(tg, 'openLink'); wrap(tg, 'openTelegramLink'); wrap(window, 'open');
    try { tg?.onEvent?.('deactivated', leave); tg?.onEvent?.('activated', back); } catch {}
    return {
      away: () => awayStart !== null || document.visibilityState === 'hidden', left: () => left, clicked: () => clickAt > 0, sinceClick: () => (clickAt ? Date.now() - clickAt : 0), awayMs: () => total + (awayStart !== null ? Date.now() - awayStart : 0),
      waitBack(max) { return new Promise(res => { if (!this.away()) return res(true); let d = false; const fin = ok => { if (d) return; d = true; subs.delete(chk); clearTimeout(to); clearInterval(po); res(ok); }; const chk = () => { if (document.visibilityState !== 'hidden' && awayStart === null) fin(true); }; subs.add(chk); const po = setInterval(() => { if (document.visibilityState !== 'hidden' && document.hasFocus() && awayStart !== null) back(); }, 500); const to = setTimeout(() => fin(false), max); }); },
      stop() { subs.clear(); document.removeEventListener('visibilitychange', vis); removeEventListener('pagehide', leave); removeEventListener('pageshow', back); removeEventListener('blur', blur); removeEventListener('focus', focus); removeEventListener('message', onMsg); undo.forEach(f => f()); undo.length = 0; try { tg?.offEvent?.('deactivated', leave); tg?.offEvent?.('activated', back); } catch {} }
    };
  }

  async function runClick(blockId, minAway = 2500) {
    if (!blockId) return { done: false, error: 'no_block' };
    if (ads.busy) return { done: false, error: 'busy' };
    if (!await sdkReady()) return { done: false, error: 'no_sdk' };
    ads.busy = true; onBusy?.(true);
    const tr = tracker(), subs = []; let ctl;
    try {
      ctl = window.Adsgram.init({ blockId, debug: false });
      let started = () => {}; const st = new Promise(r => { started = r; }); let closed = false;
      const on = (ev, cb) => { ctl.addEventListener?.(ev, cb); subs.push([ev, cb]); };
      on('onStart', () => started(true)); on('onComplete', () => { closed = true; }); on('onSkip', () => { closed = true; }); on('onBannerNotFound', () => started(false)); on('onError', () => started(false)); on('onNonStopShow', () => started(false));
      const shown = Promise.resolve(ctl.show()).then(() => {}, () => {}).then(() => { closed = true; started(false); });
      if (!(await Promise.race([st, sleep(15000).then(() => false)]))) return { done: false, error: 'no_fill' };
      const end = Date.now() + 15000; let closedAt = 0, hit = false;
      while (Date.now() < end) { if (tr.away() || tr.left() || tr.clicked()) { hit = true; break; } if (closed) { if (!closedAt) closedAt = Date.now(); if (Date.now() - closedAt >= 1500) break; } await sleep(200); }
      if (!hit) hit = tr.away() || tr.left() || tr.clicked();
      if (!hit) { if (!closed) await Promise.race([shown, sleep(20000)]); return { done: false, error: 'no_click' }; }
      if (tr.clicked()) { const rem = minAway - tr.sinceClick(); if (rem > 0) await sleep(rem); }
      const back = await tr.waitBack(180000), away = Math.max(tr.awayMs(), tr.sinceClick());
      if (!back) return { done: false, error: 'timeout' };
      if (away < minAway) return { done: false, error: 'no_click' };
      if (!closed) await Promise.race([shown, sleep(120000)]);
      return { done: true, awayMs: away };
    } catch { return { done: false, error: 'ad_error' }; }
    finally { tr.stop(); for (const [ev, cb] of subs) { try { ctl?.removeEventListener?.(ev, cb); } catch {} } ads.busy = false; onBusy?.(false); }
  }

  // Secondary ad (admin block "adsgramSecondBlock"): once a rewarded ad finished, wait 3-5 s ("verifying") and auto-show one more ad.
  // Best effort: a missing/failed secondary ad never blocks the reward.
  ads.second = async () => {
    const id = ads.cfg.second; if (!id) return;
    ads.busy = true; onBusy?.(true); verify?.(true);
    try { await sleep(3000 + Math.random() * 2000); } finally { verify?.(false); ads.busy = false; onBusy?.(false); }
    await runWatch(id);
  };

  ads.interstitial = async kind => {
    await ads.refresh();
    if (kind === 'open' && !ads.cfg.openEnabled) return false;
    const id = kind === 'open' ? ads.cfg.open : ads.cfg.inter; if (!id) return false;
    return (await runWatch(id)).done;
  };

  const msgFor = e => e === 'busy' ? '' : e === 'no_sdk' ? t('ad_nosdk') : e === 'timeout' ? t('ad_timeout') : e === 'no_click' ? t('ad_noclick')
    : (e === 'no_block' || e === 'ad_error' || e === 'no_fill' || /no ad|not found|fill/i.test(e || '')) ? t('ad_nofill') : t('ad_incomplete');

  ads.rewarded = async purpose => {
    let prep;
    try { prep = await api('/api/ads/prepare', { method: 'POST', body: { purpose } }); } catch (e) { return { ok: false, error: e }; }
    if (prep.kind === 'click' && notice && !(await notice('required'))) return { ok: false, message: '' };
    const r = prep.kind === 'click' ? await runClick(prep.blockId) : await runWatch(prep.blockId);
    if (!r.done) { if (prep.kind === 'click' && r.error === 'no_click' && notice) { notice('fail'); return { ok: false, message: '' }; } return { ok: false, message: msgFor(r.error) }; }
    try { await ads.second(); } catch {}
    try { return { ok: true, ...(await api('/api/ads/confirm', { method: 'POST', body: { sessionId: prep.sessionId, awayMs: r.awayMs || 0 } })) }; } catch (e) { return { ok: false, error: e }; }
  };
  return ads;
}
