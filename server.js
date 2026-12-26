import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/$/, '');
const BOT_USERNAME = (process.env.BOT_USERNAME || '').replace(/^@/, '');
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
const ENV_DEFAULTS = {
  coinsPerGram: Math.max(1, Number(process.env.COINS_PER_GRAM || 10000)),
  minWithdrawCoins: Math.max(1, Number(process.env.MIN_WITHDRAW_COINS || 50000)),
  dailyBonusCoins: Math.max(0, Number(process.env.DAILY_BONUS_COINS || 25)),
  maxCoinsPerMinute: Math.max(1, Number(process.env.MAX_COINS_PER_MINUTE || 35)),
  maxRunMinutes: Math.max(1, Number(process.env.MAX_RUN_MINUTES || 20)),
  challengeReward: 50, maintenance: false, maintenanceText: '', announcement: '',
  // --- AdsGram (block IDs are set from the admin panel; empty = ads disabled)
  adsgramOpenBlock: process.env.ADSGRAM_OPEN_BLOCK || '', adsgramInterBlock: process.env.ADSGRAM_INTER_BLOCK || '', adsgramRewardBlock: process.env.ADSGRAM_REWARD_BLOCK || '', adsgramSecondBlock: process.env.ADSGRAM_SECOND_BLOCK || '',
  adsOpenEnabled: true, adsEveryRounds: 2, adsWithdrawRequired: 10, adsConvertRequired: 1, adsMinSeconds: 5, minWithdrawGram: 0.5, maxWithdrawGram: 0, withdrawCooldownHours: 6, minConvertCoins: 1000,
  referralReward: 500, referralInviteeBonus: 0, referralMinDistance: 150, referralAds: 5,
  adsgramTaskBlock: process.env.ADSGRAM_TASK_BLOCK || '', adTaskReward: 150, adTaskDaily: 10, adsRewardCoins: 100, adsRewardDaily: 20, adsClickEvery: 1, levelRewardBase: 100,
  forceChannel: process.env.FORCE_CHANNEL || '',
  paymentChannel: process.env.PAYMENT_CHANNEL || '@SLYMintX_payment',
  dailyRuns: 5, attemptAds: 10, attemptRuns: 3, attemptPacks: 3
};
const normChannels = v => { const parts = String(v ?? '').split(/[\s,;،]+/).filter(Boolean); if (parts.length > 3) return null; const out = []; for (const x of parts) { const c = normChannel(x); if (!c) return null; if (!out.includes(c)) out.push(c); } return out.join(','); };
const normChannel = v => { v = String(v ?? '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, ''); if (!v) return ''; return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v) ? '@' + v : null; };
// player levels are derived from the lifetime distance: level L needs 400*(L-1)^1.6 metres (max 50)
const LEVEL_MAX = 50, levelNeed = L => (L <= 1 ? 0 : Math.round(400 * Math.pow(L - 1, 1.6)));
const levelFor = td => { let L = 1; while (L < LEVEL_MAX && td >= levelNeed(L + 1)) L++; return L; };
const normBlock = v => { v = String(v ?? '').trim(); if (!v) return ''; if (/^\d{1,12}$/.test(v)) return 'int-' + v; return /^(int|task)-\d{1,12}$/.test(v) ? v : null; };
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const VERSION = '3.17.0';
const BOT_APP_NAME = (process.env.BOT_APP_NAME || '').replace(/^\//, ''); // optional Mini App short name for direct links
const ALLOW_DEV_AUTH = process.env.ALLOW_DEV_AUTH === 'true' && process.env.NODE_ENV !== 'production';

const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
  : null;

// ---- runtime settings (editable from the admin panel, env values are the fallback)
let settingsCache = { at: 0, v: { ...ENV_DEFAULTS } };
async function getSettings(force = false) {
  if (!force && Date.now() - settingsCache.at < 10000) return settingsCache.v;
  const v = { ...ENV_DEFAULTS };
  if (supabase) {
    try {
      const { data } = await supabase.from('wr_settings').select('key,value');
      for (const row of data || []) if (row.key in ENV_DEFAULTS) v[row.key] = row.value;
    } catch (e) { console.error('[settings]', e.message); }
  }
  settingsCache = { at: Date.now(), v };
  return v;
}
const SETTING_RULES = {
  coinsPerGram: ['n', 1, 1e9], minWithdrawCoins: ['n', 1, 1e12], dailyBonusCoins: ['n', 0, 1e6], maxCoinsPerMinute: ['n', 1, 1000],
  maxRunMinutes: ['n', 1, 120], challengeReward: ['n', 0, 1e6], maintenance: ['b'], maintenanceText: ['s', 300], announcement: ['s', 300],
  adsgramOpenBlock: ['blk'], adsgramInterBlock: ['blk'], adsgramRewardBlock: ['blk'], adsgramSecondBlock: ['blk'], adsgramTaskBlock: ['blk'], adTaskReward: ['n', 0, 1e9], adTaskDaily: ['n', 0, 500], adsOpenEnabled: ['b'],
  adsEveryRounds: ['n', 0, 50], adsWithdrawRequired: ['n', 0, 100], adsConvertRequired: ['n', 0, 1], adsMinSeconds: ['n', 1, 60],
  minWithdrawGram: ['f', 0, 1e6], maxWithdrawGram: ['f', 0, 1e9], withdrawCooldownHours: ['f', 0, 720], minConvertCoins: ['n', 1, 1e12],
  referralReward: ['n', 0, 1e9], referralInviteeBonus: ['n', 0, 1e9], referralMinDistance: ['n', 0, 100000], referralAds: ['n', 1, 100],
  adsRewardCoins: ['n', 0, 1e9], adsRewardDaily: ['n', 0, 500], adsClickEvery: ['n', 0, 20], levelRewardBase: ['n', 0, 1e7], forceChannel: ['chan'], paymentChannel: ['chan'], dailyRuns: ['n', 1, 1000], attemptAds: ['n', 1, 100], attemptRuns: ['n', 1, 100], attemptPacks: ['n', 0, 50]
};
const CHALLENGES = [
  { type: 'distance', target: 600, label: 'اقطع 600 متر في جولة واحدة' },
  { type: 'tokens', target: 40, label: 'اجمع 40 توكن' },
  { type: 'chain', target: 8, label: 'حقق سلسلة 8 تأرجحات متتالية' },
  { type: 'runs', target: 5, label: 'أكمل 5 جولات' },
  { type: 'distance', target: 1200, label: 'اقطع 1200 متر في جولة واحدة' },
  { type: 'tokens', target: 70, label: 'اجمع 70 توكن' },
  { type: 'chain', target: 12, label: 'حقق سلسلة 12 تأرجحاً' }
];
const dayStr = () => new Date().toISOString().slice(0, 10);
const todaysChallenge = (reward) => { const n = Math.floor(Date.now() / 864e5); return { ...CHALLENGES[n % CHALLENGES.length], reward, day: dayStr() }; };

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

function verifyTelegramInitData(initData) {
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const pairs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const a = Buffer.from(calculated, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Math.abs(Date.now() / 1000 - authDate) > 24 * 60 * 60) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user?.id) return null;
    return {
      id: Number(user.id), username: user.username || null,
      first_name: user.first_name || 'Runner', photo_url: user.photo_url || null
    };
  } catch { return null; }
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const initData = authHeader.startsWith('tma ') ? authHeader.slice(4) : '';
    let user = verifyTelegramInitData(initData);
    if (!user && ALLOW_DEV_AUTH && req.headers['x-dev-user-id']) {
      user = { id: Number(req.headers['x-dev-user-id']), username: 'dev_runner', first_name: 'Demo Runner', photo_url: null };
    }
    if (!user) return res.status(401).json({ error: 'telegram_auth_invalid', message: 'افتح اللعبة من داخل Telegram.' });
    if (!Number.isSafeInteger(user.id) || user.id <= 0) return res.status(401).json({ error: 'telegram_user_invalid' });
    req.telegramUser = user;
    next();
  } catch (error) { next(error); }
}

function requireDb(req, res, next) {
  if (!supabase) return res.status(503).json({ error: 'database_not_configured', message: 'أكمل إعداد SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY.' });
  next();
}

const PLAYER_COLS = 'telegram_id,adtask_today,adtask_day,reward_ads_today,reward_ads_day,level_claimed,gram_balance,wd_ads,convert_ticket,coins,total_distance,best_distance,best_score,total_runs,wallet_address,last_daily_claim,banned,ban_reason';
async function ensurePlayer(user) {
  const { data: existing, error: selectError } = await supabase.from('wr_players').select(PLAYER_COLS).eq('telegram_id', user.id).maybeSingle();
  if (selectError) throw selectError;
  const now = new Date().toISOString();
  if (existing) {
    await supabase.from('wr_players').update({ username: user.username, first_name: user.first_name, photo_url: user.photo_url, last_seen: now, updated_at: now }).eq('telegram_id', user.id);
    return { ...existing, username: user.username, first_name: user.first_name, photo_url: user.photo_url };
  }
  const { data, error } = await supabase.from('wr_players').insert({
    telegram_id: user.id, username: user.username, first_name: user.first_name, photo_url: user.photo_url, last_seen: now
  }).select(PLAYER_COLS).single();
  if (error) throw error;
  return { ...data, _new: true, username: user.username, first_name: user.first_name, photo_url: user.photo_url };
}
// loads the player on every game request and blocks banned accounts
async function requirePlayer(req, res, next) {
  try {
    req.player = await ensurePlayer(req.telegramUser);
    if (req.player.banned) return res.status(403).json({ error: 'player_banned', message: 'تم إيقاف حسابك. تواصل مع الإدارة.' });
    req.settings = await getSettings();
    next();
  } catch (e) { next(e); }
}
const publicPlayer = p => ({ coins: Number(p.coins), gram_balance: Number(p.gram_balance || 0), wd_ads: Number(p.wd_ads || 0), convert_ticket: Number(p.convert_ticket || 0), best_distance: Number(p.best_distance), best_score: Number(p.best_score || 0), total_distance: Number(p.total_distance), total_runs: p.total_runs, wallet_address: p.wallet_address, first_name: p.first_name });
// ---- forced channel subscription (the bot must be an admin of the channel to read its members)
const subCache = new Map();
async function isSubscribed(userId, channel) {
  const k = userId + channel, c = subCache.get(k); if (c && c.until > Date.now()) return c.ok;
  let ok = false;
  try { const m = await telegramCall('getChatMember', { chat_id: channel, user_id: userId }); ok = ['creator', 'administrator', 'member', 'restricted'].includes(m?.status) && !(m.status === 'restricted' && m.is_member === false); }
  catch (e) { console.error('[sub]', e.message); ok = true; /* if the check itself fails (bot not admin / channel typo) never lock players out */ }
  subCache.set(k, { ok, until: Date.now() + (ok ? 120000 : 4000) }); if (subCache.size > 20000) subCache.clear(); return ok;
}
async function missingSub(userId, list) {
  for (const ch of String(list || '').split(',').filter(Boolean)) if (!(await isSubscribed(userId, ch))) return ch;
  return '';
}
const SUB_OPEN = new Set(['/api/me', '/api/sub', '/api/sub/check', '/api/leaderboard']);
async function subGate(req, res, next) {
  try {
    const ch = req.settings?.forceChannel; if (!ch || SUB_OPEN.has(req.path) || ADMIN_IDS.has(String(req.telegramUser.id))) return next();
    const miss = await missingSub(req.telegramUser.id, ch); if (!miss) return next();
    res.status(403).json({ error: 'need_subscribe', message: 'اشترك بالقناة أولاً.', channel: miss });
  } catch (e) { next(e); }
}
const gameAuth = [requireDb, requireAuth, requirePlayer, subGate];
const noStore = (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); };

app.get('/health', (_req, res) => res.json({ ok: true, service: 'web-rush', version: VERSION, databaseConfigured: Boolean(supabase), botConfigured: Boolean(BOT_TOKEN), adminConfigured: Boolean(ADMIN_SECRET) }));
app.get('/health/ready', async (_req, res) => {
  if (!supabase) return res.status(503).json({ ok: false, database: 'not_configured' });
  const { error } = await supabase.from('wr_players').select('telegram_id').limit(1);
  if (error) return res.status(503).json({ ok: false, database: 'unavailable', detail: error.message });
  return res.json({ ok: true, database: 'ready' });
});
app.get('/tonconnect-manifest.json', (_req, res) => {
  const origin = WEBAPP_URL || `${_req.protocol}://${_req.get('host')}`;
  res.json({ url: origin, name: 'WEB RUSH', iconUrl: `${origin}/icon.svg` });
});
const adsPublic = s => ({ open: s.adsgramOpenBlock || '', inter: s.adsgramInterBlock || '', reward: s.adsgramRewardBlock || '', second: s.adsgramSecondBlock || '', openEnabled: !!s.adsOpenEnabled && !!s.adsgramOpenBlock,
  everyRounds: s.adsgramInterBlock ? Number(s.adsEveryRounds) : 0, withdrawRequired: s.adsgramRewardBlock ? Number(s.adsWithdrawRequired) : 0,
  convertRequired: s.adsgramRewardBlock ? Number(s.adsConvertRequired) : 0, minSeconds: Number(s.adsMinSeconds),
  task: s.adsgramTaskBlock || '', taskReward: Number(s.adTaskReward), rewardCoins: s.adsgramRewardBlock ? Number(s.adsRewardCoins) : 0, attemptAds: Number(s.attemptAds), rewardDaily: Number(s.adsRewardDaily), clickEvery: Number(s.adsClickEvery) });
app.get('/api/ads/settings', noStore, async (_req, res) => res.json(adsPublic(await getSettings())));
app.get('/api/config', noStore, async (_req, res) => {
  const s = await getSettings();
  res.json({ version: VERSION, dailyBonus: Number(s.dailyBonusCoins), levelMax: LEVEL_MAX, levelRewardBase: Number(s.levelRewardBase), levelNeeds: Array.from({ length: LEVEL_MAX }, (_, i) => levelNeed(i + 1)), forceChannel: s.forceChannel || '', ads: adsPublic(s), referral: { reward: Number(s.referralReward), inviteeBonus: Number(s.referralInviteeBonus), minDistance: Number(s.referralMinDistance), ads: Number(s.referralAds) }, minWithdrawGram: Number(s.minWithdrawGram), maxWithdrawGram: Number(s.maxWithdrawGram || 0), withdrawCooldownHours: Number(s.withdrawCooldownHours || 0), minConvertCoins: Number(s.minConvertCoins), coinsPerGram: s.coinsPerGram, minWithdrawCoins: s.minWithdrawCoins, dailyBonusCoins: s.dailyBonusCoins, gramSymbol: 'Gram', botUsername: BOT_USERNAME || null, maintenance: !!s.maintenance, maintenanceText: s.maintenanceText || '', announcement: s.announcement || '', version: VERSION });
});

async function challengeState(telegramId, s) {
  const c = todaysChallenge(s.challengeReward);
  const { data } = await supabase.from('wr_challenges').select('progress,claimed').eq('telegram_id', telegramId).eq('day', c.day).maybeSingle();
  return { type: c.type, label: c.label, target: c.target, reward: c.reward, progress: data?.progress || 0, claimed: !!data?.claimed };
}
const today = () => new Date(Date.now() - 9 * 3600e3).toISOString().slice(0, 10); // run counters reset daily at 12:00 Iraq time (09:00 UTC)
const attState = (p, s) => { const fresh = String(p.att_day || '') === today(); const used = fresh ? Number(p.att_used || 0) : 0, bonus = fresh ? Number(p.att_bonus || 0) : 0, packs = fresh ? Number(p.att_packs || 0) : 0, ads = fresh ? Number(p.att_ads || 0) : 0;
  return { base: Number(s.dailyRuns), used, bonus, left: Math.max(0, Number(s.dailyRuns) + bonus - used), packsLeft: s.adsgramRewardBlock ? Math.max(0, Number(s.attemptPacks) - packs) : 0, ads, need: Number(s.attemptAds), packRuns: Number(s.attemptRuns) }; };
const dailyReady = p => !p.last_daily_claim || new Date(p.last_daily_claim).getTime() < Date.now() - 24 * 3600 * 1000;

app.post('/api/me', noStore, ...gameAuth, async (req, res, next) => {
  try {
    const ref = String(req.body?.ref || '').replace(/^ref_/, '');
    if (req.player._new && /^\d{5,15}$/.test(ref) && Number(ref) !== req.telegramUser.id) {
      try { await supabase.rpc('wr_register_referral', { p_referee: req.telegramUser.id, p_referrer: Number(ref) }); } catch (e) { console.error('[referral]', e.message); }
    }
    let refPending = false, refDone = 0; try { const { data: rr } = await supabase.from('wr_referrals').select('ad_at,qualified_at,ads_done').eq('referee_id', req.telegramUser.id).maybeSingle(); refPending = !!rr && !rr.qualified_at && !!req.settings.adsgramRewardBlock; refDone = Number(rr?.ads_done || 0); } catch {}
    const subMiss = req.settings.forceChannel ? await missingSub(req.telegramUser.id, req.settings.forceChannel) : '', subOk = !subMiss;
    res.json({ wdNextAt: await wdNextAt(req.telegramUser.id, req.settings), attempts: attState(req.player, req.settings), taskLeft: taskLeft(req.player, req.settings), levelClaimed: Number(req.player.level_claimed || 0), rewardLeft: rewardLeft(req.player, req.settings), refPending, refProg: { done: refDone, need: Number(req.settings.referralAds) }, sub: { required: !!req.settings.forceChannel, channel: subMiss, ok: subOk }, player: publicPlayer(req.player), challenge: await challengeState(req.player.telegram_id, req.settings), dailyReady: dailyReady(req.player) });
  } catch (e) { next(e); }
});
app.post('/api/run/start', ...gameAuth, async (req, res, next) => {
  try {
    if (req.settings.maintenance) return res.status(503).json({ error: 'maintenance', message: req.settings.maintenanceText || 'اللعبة تحت الصيانة.' });
    const { error: ae } = await supabase.rpc('wr_use_attempt', { p_telegram_id: req.telegramUser.id, p_base: Number(req.settings.dailyRuns) });
    if (ae) { if (String(ae.message).includes('no_attempts')) { const { data: pl } = await supabase.from('wr_players').select('att_day,att_used,att_bonus,att_packs,att_ads').eq('telegram_id', req.telegramUser.id).maybeSingle(); return res.status(403).json({ error: 'no_attempts', message: 'انتهت محاولاتك اليوم.', attempts: attState(pl || {}, req.settings) }); } throw ae; }
    const { data, error } = await supabase.from('wr_runs').insert({ telegram_id: req.telegramUser.id }).select('id,started_at').single();
    if (error) throw error;
    { const { data: pl } = await supabase.from('wr_players').select('att_day,att_used,att_bonus,att_packs,att_ads').eq('telegram_id', req.telegramUser.id).maybeSingle(); res.json({ runId: data.id, startedAt: data.started_at, attempts: attState(pl || {}, req.settings) }); }
  } catch (e) { next(e); }
});
const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
app.post('/api/run/finish', ...gameAuth, async (req, res, next) => {
  try {
    const b = req.body || {}, s = req.settings, runId = String(b.runId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(runId)) return res.status(400).json({ error: 'invalid_run' });
    const ch = todaysChallenge(s.challengeReward);
    const { data, error } = await supabase.rpc('wr_finish_run_v2', {
      p_telegram_id: req.telegramUser.id, p_run_id: runId, p_coins: int(b.coins, 100000), p_distance: int(b.distance, 1e6), p_score: int(b.score, 2e9),
      p_chain: int(b.chain, 1000), p_swings: int(b.swings, 100000), p_top_speed: int(b.topSpeed, 1000),
      p_max_cpm: s.maxCoinsPerMinute, p_max_run_min: s.maxRunMinutes, p_day: ch.day, p_ch_type: ch.type
    });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    const { data: cs } = await supabase.from('wr_challenges').select('claimed').eq('telegram_id', req.telegramUser.id).eq('day', ch.day).maybeSingle();
    res.json({ awardedCoins: r.awarded_coins, totalCoins: r.total_coins, bestDistance: r.best_distance, bestScore: r.best_score, totalDistance: r.total_distance,
      challenge: { type: ch.type, label: ch.label, target: ch.target, reward: ch.reward, progress: r.ch_progress, claimed: !!cs?.claimed } });
  } catch (e) { next(e); }
});
app.post('/api/challenge/claim', ...gameAuth, async (req, res, next) => {
  try {
    const c = todaysChallenge(req.settings.challengeReward);
    const { data, error } = await supabase.rpc('wr_claim_challenge', { p_telegram_id: req.telegramUser.id, p_day: c.day, p_target: c.target, p_reward: c.reward });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    res.json({ awarded: r.awarded, totalCoins: r.total_coins });
  } catch (e) { next(e); }
});
app.post('/api/daily/claim', ...gameAuth, async (req, res, next) => {
  try {
    const { data, error } = await supabase.rpc('wr_claim_daily', { p_telegram_id: req.telegramUser.id, p_bonus: req.settings.dailyBonusCoins });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    res.json({ awarded: r.awarded, totalCoins: r.total_coins, nextClaimAt: r.next_claim_at });
  } catch (e) { next(e); }
});
// ---------------------------------------------------------------- tasks (admin-defined) + native AdsGram task
const taskLeft = (p, s) => (s.adsgramTaskBlock ? Math.max(0, Number(s.adTaskDaily) - (String(p.adtask_day || '') === new Date().toISOString().slice(0, 10) ? Number(p.adtask_today || 0) : 0)) : 0);
const adHits = new Map(); // optional server-side proof from the AdsGram reward webhook (ADSGRAM_TASK_VERIFY=1)
app.get('/api/adsgram/reward', (req, res) => { const sec = process.env.ADSGRAM_REWARD_SECRET; if (sec && String(req.query.secret || '') !== sec) return res.status(403).json({ ok: false }); const u = String(req.query.userid || req.query.userId || ''); if (/^\d{5,15}$/.test(u)) adHits.set(u, (adHits.get(u) || 0) + 1); res.json({ ok: true }); });
app.get('/api/tasks', noStore, ...gameAuth, async (req, res, next) => {
  try {
    const { data: tasks, error } = await supabase.from('wr_tasks').select('id,title,url,reward,kind,channel').eq('active', true).order('sort').order('id'); if (error) throw error;
    const { data: cl } = await supabase.from('wr_task_claims').select('task_id,claimed_at,started_at').eq('telegram_id', req.telegramUser.id);
    const m = new Map((cl || []).map(c => [c.task_id, c]));
    res.json({ tasks: (tasks || []).map(t => ({ ...t, done: !!m.get(t.id)?.claimed_at, started: !!m.get(t.id) })), adtask: { block: req.settings.adsgramTaskBlock || '', reward: Number(req.settings.adTaskReward), left: taskLeft(req.player, req.settings) } });
  } catch (e) { next(e); }
});
app.post('/api/tasks/start', ...gameAuth, async (req, res, next) => { try { const { error } = await supabase.rpc('wr_task_start', { p_telegram_id: req.telegramUser.id, p_task: int(req.body?.id, 1e12) }); if (error) throw error; res.json({ ok: true, wait: 6 }); } catch (e) { next(e); } });
app.post('/api/tasks/claim', ...gameAuth, async (req, res, next) => {
  try {
    const id = int(req.body?.id, 1e12); let verified = false;
    const { data: t } = await supabase.from('wr_tasks').select('kind,channel').eq('id', id).maybeSingle();
    if (t?.kind === 'channel') { subCache.delete(req.telegramUser.id + t.channel); verified = await isSubscribed(req.telegramUser.id, t.channel); }
    const { data, error } = await supabase.rpc('wr_task_claim', { p_telegram_id: req.telegramUser.id, p_task: id, p_min_seconds: 6, p_verified: verified }); if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data; res.json({ awarded: Number(r.awarded), coins: Number(r.total_coins) });
  } catch (e) { next(e); }
});
app.post('/api/adtask/claim', ...gameAuth, async (req, res, next) => {
  try {
    const s = req.settings; if (!s.adsgramTaskBlock) return res.status(400).json({ error: 'ads_disabled', message: 'المهمة غير مفعّلة.' });
    if (process.env.ADSGRAM_TASK_VERIFY === '1') { const k = String(req.telegramUser.id), n = adHits.get(k) || 0; if (n <= 0) return res.status(400).json({ error: 'task_not_verified', message: 'لم يتم التحقق من الإعلان.' }); adHits.set(k, n - 1); }
    const { data, error } = await supabase.rpc('wr_adtask_claim', { p_telegram_id: req.telegramUser.id, p_reward: Number(s.adTaskReward), p_cap: Number(s.adTaskDaily) }); if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data; res.json({ awarded: Number(r.awarded), coins: Number(r.total_coins), left: Number(r.left_today) });
  } catch (e) { next(e); }
});
// TON address check: raw "0:<64 hex>" or user-friendly base64url (48 chars) with a valid CRC16 checksum, workchain 0/-1, mainnet only
function crc16(buf) { let c = 0; for (const b of buf) { c ^= b << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; } return c; }
function validTonAddress(a) {
  if (/^-?[01]:[a-fA-F0-9]{64}$/.test(a)) return true;
  if (!/^[A-Za-z0-9_-]{48}$/.test(a)) return false;
  const b = Buffer.from(a.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); if (b.length !== 36) return false;
  if (crc16(b.subarray(0, 34)) !== ((b[34] << 8) | b[35])) return false;
  const tag = b[0] & ~0x80; return (tag === 0x11 || tag === 0x51) && (b[1] === 0 || b[1] === 0xff); // bounceable / non-bounceable mainnet (the 0x80 bit marks testnet)
}
app.post('/api/wallet/link', ...gameAuth, async (req, res, next) => {
  try {
    const address = String(req.body?.address || '').trim();
    if (!validTonAddress(address)) return res.status(400).json({ error: 'invalid_ton_address', message: 'عنوان TON غير صالح.' });
    const { error } = await supabase.from('wr_players').update({ wallet_address: address, updated_at: new Date().toISOString() }).eq('telegram_id', req.telegramUser.id);
    if (error) throw error;
    res.json({ ok: true, walletAddress: address });
  } catch (e) { next(e); }
});
// ---- rewarded ads: prepare -> (client shows AdsGram) -> confirm. The server measures the watch time itself.
// minimum wait between two withdrawal requests (rejected requests don't count)
async function wdNextAt(tid, s) {
  const h = Number(s.withdrawCooldownHours || 0); if (!(h > 0) || !supabase) return null;
  const { data } = await supabase.from('wr_withdrawals').select('created_at').eq('telegram_id', tid).neq('status', 'rejected').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return null; const at = new Date(data.created_at).getTime() + h * 3600e3; return at > Date.now() ? new Date(at).toISOString() : null;
}
const waitMsg = at => { const m = Math.max(1, Math.ceil((new Date(at) - Date.now()) / 60000)); return `لازم تنتظر ${Math.floor(m / 60)} ساعة و${m % 60} دقيقة قبل طلب سحب جديد.`; };
const AD_PURPOSES = new Set(['withdrawal', 'convert', 'reward', 'referral', 'attempt']);
const rewardLeft = (p, s) => Math.max(0, Number(s.adsRewardDaily) - (String(p.reward_ads_day || '') === new Date().toISOString().slice(0, 10) ? Number(p.reward_ads_today || 0) : 0));
app.post('/api/ads/prepare', ...gameAuth, async (req, res, next) => {
  try {
    const purpose = String(req.body?.purpose || ''), s = req.settings;
    if (!AD_PURPOSES.has(purpose)) return res.status(400).json({ error: 'invalid_purpose' });
    if (!s.adsgramRewardBlock) return res.status(400).json({ error: 'ads_disabled', message: 'الإعلانات غير مفعّلة.' });
    if (purpose === 'withdrawal') { const at = await wdNextAt(req.telegramUser.id, s); if (at) return res.status(429).json({ error: 'withdraw_cooldown', message: waitMsg(at), retryAt: at }); }
    if (purpose === 'reward' && rewardLeft(req.player, s) <= 0) return res.status(400).json({ error: 'daily_limit', message: 'وصلت للحد اليومي.' });
    if (purpose === 'attempt' && attState(req.player, s).packsLeft <= 0) return res.status(400).json({ error: 'attempt_limit', message: 'وصلت للحد اليومي للمحاولات الإضافية.' });
    // withdrawal + convert ads must be clicked; all other ads only need to be watched
    const kind = (purpose === 'withdrawal' || purpose === 'convert') && s.adsClickEvery > 0 ? 'click' : 'watch'; // withdraw/convert ads must be clicked; every other ad is watch-only
    const { data, error } = await supabase.rpc('wr_ad_prepare', { p_telegram_id: req.telegramUser.id, p_purpose: purpose, p_kind: kind });
    if (error) throw error;
    res.json({ sessionId: data, blockId: s.adsgramRewardBlock, kind, minSeconds: Number(s.adsMinSeconds) });
  } catch (e) { next(e); }
});
app.post('/api/ads/confirm', ...gameAuth, async (req, res, next) => {
  try {
    const id = String(req.body?.sessionId || ''), s = req.settings;
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) return res.status(400).json({ error: 'invalid_session' });
    const { data, error } = await supabase.rpc('wr_ad_confirm', { p_telegram_id: req.telegramUser.id, p_id: id, p_min_seconds: s.adsMinSeconds, p_wd_required: Math.max(1, s.adsWithdrawRequired), p_away_ms: int(req.body?.awayMs, 600000), p_daily_cap: Number(s.adsRewardDaily), p_reward: Number(s.adsRewardCoins) });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    let coins; if (r.reward_coins > 0) { const { data: pl } = await supabase.from('wr_players').select('coins').eq('telegram_id', req.telegramUser.id).maybeSingle(); coins = Number(pl?.coins || 0); }
    let refProg; if (r.purpose === 'referral') refProg = await referralAd(req.telegramUser.id, s);
    let attempts;
    if (r.purpose === 'attempt') { const { error: ee } = await supabase.rpc('wr_attempt_ad', { p_telegram_id: req.telegramUser.id, p_need: Number(s.attemptAds), p_runs: Number(s.attemptRuns), p_max: Number(s.attemptPacks) }); if (ee) throw ee; const { data: pl } = await supabase.from('wr_players').select('att_day,att_used,att_bonus,att_packs,att_ads').eq('telegram_id', req.telegramUser.id).maybeSingle(); attempts = attState(pl || {}, s); }
    res.json({ attempts, refProg, ok: true, purpose: r.purpose, wdAds: r.wd_ads, convertTicket: r.convert_ticket, rewardCoins: Number(r.reward_coins), rewardLeft: r.reward_left, coins });
  } catch (e) { next(e); }
});
async function referralAd(referee, s) {
  const { data: q, error } = await supabase.rpc('wr_referral_ad', { p_referee: referee, p_need: Number(s.referralAds), p_reward: Number(s.referralReward), p_invitee_bonus: Number(s.referralInviteeBonus) });
  if (error) { console.error('[referral]', error.message); return null; }
  const row = Array.isArray(q) ? q[0] : q; if (!row) return null;
  if (row.qualified && Number(row.reward) > 0) telegramCall('sendMessage', { chat_id: row.referrer_id, text: `🎉 Your friend completed the referral! +${Number(row.reward).toLocaleString()} coins.` }).catch(() => {});
  return { done: Number(row.ads_done), need: Number(s.referralAds), qualified: !!row.qualified };
}
async function referralProgress(referee, run, s) {
  const { data: q, error } = await supabase.rpc('wr_referral_progress', { p_referee: referee, p_run: run, p_need_ad: !!s.adsgramRewardBlock, p_reward: Number(s.referralReward), p_invitee_bonus: Number(s.referralInviteeBonus) });
  if (error) { console.error('[referral]', error.message); return; }
  const row = Array.isArray(q) ? q[0] : q;
  if (row?.referrer_id && Number(row.reward) > 0) telegramCall('sendMessage', { chat_id: row.referrer_id, text: `🎉 Your friend completed the referral! +${Number(row.reward).toLocaleString()} coins.` }).catch(() => {});
}
// claim the coin reward for every level reached since the last claim (reward = base * level, base set in the admin panel)
app.post('/api/level/claim', ...gameAuth, async (req, res, next) => {
  try {
    const p = req.player, lvl = levelFor(Number(p.total_distance || 0)), from = Number(p.level_claimed || 0);
    if (lvl <= from) return res.status(400).json({ error: 'nothing_to_claim' });
    let total = 0; for (let L = from + 1; L <= lvl; L++) total += L * Number(req.settings.levelRewardBase);
    const { data, error } = await supabase.rpc('wr_claim_levels', { p_telegram_id: req.telegramUser.id, p_upto: lvl, p_total: total });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data; res.json({ ok: true, awarded: total, coins: Number(r.coins), levelClaimed: r.level_claimed });
  } catch (e) { next(e); }
});
// coins -> Gram balance (needs 1 watched ad when ads are configured)
app.post('/api/convert', ...gameAuth, async (req, res, next) => {
  try {
    const coins = Math.floor(Number(req.body?.coins || 0)), s = req.settings;
    if (!Number.isSafeInteger(coins) || coins <= 0) return res.status(400).json({ error: 'invalid_amount' });
    const needTicket = !!s.adsgramRewardBlock && s.adsConvertRequired > 0;
    const { data, error } = await supabase.rpc('wr_convert', { p_telegram_id: req.telegramUser.id, p_coins: coins, p_coins_per_gram: s.coinsPerGram, p_min_coins: s.minConvertCoins, p_need_ticket: needTicket });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    res.json({ ok: true, gram: Number(r.gram), coins: Number(r.coins_left), gramBalance: Number(r.gram_total) });
  } catch (e) { next(e); }
});
// Gram balance -> TON wallet (needs N watched ads when ads are configured)
app.post('/api/withdraw', ...gameAuth, async (req, res, next) => {
  try {
    const gram = Math.round(Number(req.body?.gram || 0) * 1e9) / 1e9, s = req.settings;
    if (!Number.isFinite(gram) || gram <= 0) return res.status(400).json({ error: 'invalid_amount' });
    { const at = await wdNextAt(req.telegramUser.id, s); if (at) return res.status(429).json({ error: 'withdraw_cooldown', message: waitMsg(at), retryAt: at }); }
    const maxG = Number(s.maxWithdrawGram || 0);
    if (maxG > 0 && gram > maxG) return res.status(400).json({ error: 'above_maximum', message: `الحد الأقصى للسحب في الطلب الواحد ${maxG} Gram` });
    const need = s.adsgramRewardBlock ? Number(s.adsWithdrawRequired) : 0;
    const { data, error } = await supabase.rpc('wr_request_withdrawal_v2', { p_telegram_id: req.telegramUser.id, p_gram: gram, p_min_gram: Number(s.minWithdrawGram), p_ads_required: need });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    await notifyAdmins(`💸 طلب سحب جديد\nUser: ${req.telegramUser.id}\nAmount: ${r.gram_amount} Gram\nID: ${r.withdrawal_id}`, r.withdrawal_id);
    res.json({ ok: true, withdrawalId: r.withdrawal_id, gramAmount: r.gram_amount, remainingGram: Number(r.remaining_gram) });
  } catch (e) { next(e); }
});
// heartbeat: keeps last_seen fresh so the admin can see who is online right now (requirePlayer refreshes last_seen)
app.get('/api/ping', noStore, requireDb, requireAuth, requirePlayer, (_req, res) => res.json({ ok: true }));
app.get('/api/sub', noStore, ...gameAuth, async (req, res) => { const ch = req.settings.forceChannel, m = ch ? await missingSub(req.telegramUser.id, ch) : ''; res.json({ required: !!ch, channel: m, ok: !m }); });
app.post('/api/sub/check', ...gameAuth, async (req, res) => { const ch = req.settings.forceChannel; if (ch) for (const c of ch.split(',')) subCache.delete(req.telegramUser.id + c); const m = ch ? await missingSub(req.telegramUser.id, ch) : ''; res.json({ required: !!ch, channel: m, ok: !m }); });
app.get('/api/referrals', noStore, ...gameAuth, async (req, res, next) => {
  try {
    const me = req.telegramUser.id, s = req.settings;
    const { data: rows, error } = await supabase.from('wr_referrals').select('referee_id,created_at,qualified_at,reward,ad_at,run_at').eq('referrer_id', me).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    const ids = (rows || []).map(r => r.referee_id);
    const { data: ppl } = ids.length ? await supabase.from('wr_players').select('telegram_id,first_name').in('telegram_id', ids) : { data: [] };
    const nm = new Map((ppl || []).map(p => [Number(p.telegram_id), p.first_name]));
    const link = BOT_USERNAME ? (BOT_APP_NAME ? `https://t.me/${BOT_USERNAME}/${BOT_APP_NAME}?startapp=ref_${me}` : `https://t.me/${BOT_USERNAME}?start=ref_${me}`) : '';
    const { count } = await supabase.from('wr_referrals').select('*', { count: 'exact', head: true }).eq('referrer_id', me);
    res.json({ link, reward: Number(s.referralReward), inviteeBonus: Number(s.referralInviteeBonus), minDistance: Number(s.referralMinDistance), ads: Number(s.referralAds),
      total: count || 0, qualified: (rows || []).filter(r => r.qualified_at).length, earned: (rows || []).reduce((a, r) => a + Number(r.reward || 0), 0),
      list: (rows || []).slice(0, 20).map(r => ({ name: nm.get(Number(r.referee_id)) || 'Runner', done: !!r.qualified_at, ad: !!r.ad_at, run: !!r.run_at, adsDone: Number(r.ads_done || 0), reward: Number(r.reward || 0), at: r.created_at })) });
  } catch (e) { next(e); }
});
app.get('/api/leaderboard', ...gameAuth, async (req, res, next) => {
  try {
    const by = req.query.by === 'score' ? 'best_score' : 'best_distance';
    const { data, error } = await supabase.from('wr_players').select('telegram_id,first_name,username,best_distance,best_score').eq('banned', false).gt(by, 0).order(by, { ascending: false }).limit(30);
    if (error) throw error;
    res.json({ players: (data || []).map(p => ({ first_name: p.first_name, username: p.username, best_distance: Number(p.best_distance), best_score: Number(p.best_score), me: Number(p.telegram_id) === req.telegramUser.id })) });
  } catch (e) { next(e); }
});
app.get('/api/history', ...gameAuth, async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('wr_withdrawals').select('id,coins,gram_amount,status,created_at').eq('telegram_id', req.telegramUser.id).order('created_at', { ascending: false }).limit(10);
    if (error) throw error;
    res.json({ withdrawals: data || [] });
  } catch (e) { next(e); }
});

// ======================================================================= ADMIN
const adminFails = new Map(); // ip -> { n, until }
const eqSecret = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
function adminAuth(req, res, next) {
  if (!ADMIN_SECRET) return res.status(503).json({ error: 'admin_disabled', message: 'ADMIN_SECRET غير مضبوط على الخادم.' });
  const ip = req.ip || 'x', now = Date.now(), f = adminFails.get(ip) || { n: 0, until: 0 };
  if (f.until > now) return res.status(429).json({ error: 'locked', message: 'محاولات كثيرة. انتظر قليلاً.' });
  if (!eqSecret(req.headers['x-admin-secret'] || '', ADMIN_SECRET)) {
    f.n++; if (f.n >= 10) { f.until = now + 10 * 60 * 1000; f.n = 0; }
    adminFails.set(ip, f);
    return res.status(401).json({ error: 'bad_secret', message: 'كلمة السر غير صحيحة.' });
  }
  adminFails.delete(ip); next();
}
const audit = (action, detail) => supabase?.from('wr_audit').insert({ actor: 'admin', action, detail }).then(() => {}, () => {});
const A = [noStore, requireDb, adminAuth];
app.get('/admin', noStore, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin', 'index.html')));

app.get('/api/admin/overview', ...A, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.rpc('wr_admin_stats'); if (error) throw error;
    const onlineSince = new Date(Date.now() - ONLINE_MS).toISOString();
    const { count: online } = await supabase.from('wr_players').select('telegram_id', { count: 'exact', head: true }).gte('last_seen', onlineSince);
    const s = await getSettings(); res.json({ stats: { ...data, online_now: online || 0 }, settings: s, bot: { configured: !!BOT_TOKEN, polling: process.env.BOT_MODE === 'polling' }, version: VERSION, challenge: todaysChallenge(s.challengeReward) });
  } catch (e) { next(e); }
});
app.get('/api/admin/players', ...A, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().replace(/[%,()*\\]/g, ''), sort = ['coins', 'best_distance', 'best_score', 'created_at', 'last_seen'].includes(req.query.sort) ? req.query.sort : 'created_at';
    let query = supabase.from('wr_players').select('telegram_id,username,first_name,coins,best_distance,best_score,total_runs,total_distance,wallet_address,banned,ban_reason,last_seen,created_at');
    if (req.query.online === '1') query = query.gte('last_seen', new Date(Date.now() - ONLINE_MS).toISOString());
    if (q) query = /^\d+$/.test(q) ? query.eq('telegram_id', q) : query.or(`username.ilike.%${q}%,first_name.ilike.%${q}%`);
    const { data, error } = await query.order(sort, { ascending: false, nullsFirst: false }).limit(40); if (error) throw error;
    res.json({ players: data, onlineMs: ONLINE_MS });
  } catch (e) { next(e); }
});
const ONLINE_MS = 3 * 60 * 1000; // "online now" = seen in the last 3 minutes
const PL_COLS = 'telegram_id,username,first_name,coins,gram_balance,best_distance,best_score,total_runs,wallet_address,banned,ban_reason,last_seen,created_at';
const namesFor = async ids => { ids = [...new Set(ids.filter(Boolean))]; if (!ids.length) return {}; const { data } = await supabase.from('wr_players').select('telegram_id,username,first_name').in('telegram_id', ids); return Object.fromEntries((data || []).map(r => [String(r.telegram_id), r])); };
app.get('/api/admin/players/:id', ...A, async (req, res, next) => {
  try {
    const id = Number(req.params.id); if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'invalid' });
    const { data: player, error } = await supabase.from('wr_players').select(PL_COLS).eq('telegram_id', id).maybeSingle(); if (error) throw error;
    if (!player) return res.status(404).json({ error: 'not_found', message: 'اللاعب غير موجود.' });
    const [{ data: up }, { data: down }, { data: wds }] = await Promise.all([
      supabase.from('wr_referrals').select('referrer_id,created_at,qualified_at').eq('referee_id', id).maybeSingle(),
      supabase.from('wr_referrals').select('referee_id,created_at,qualified_at,reward,ads_done').eq('referrer_id', id).order('created_at', { ascending: false }).limit(200),
      supabase.from('wr_withdrawals').select('id,gram_amount,status,created_at').eq('telegram_id', id).order('created_at', { ascending: false }).limit(10)]);
    const nm = await namesFor([up?.referrer_id, ...(down || []).map(r => r.referee_id)]);
    res.json({ player, referrer: up ? { ...up, ...(nm[String(up.referrer_id)] || {}) } : null, invitees: (down || []).map(r => ({ ...r, ...(nm[String(r.referee_id)] || {}) })), need: Number((await getSettings()).referralAds), withdrawals: wds || [] });
  } catch (e) { next(e); }
});
app.post('/api/admin/players/:id/adjust', ...A, async (req, res, next) => {
  try {
    const id = Number(req.params.id), delta = Math.trunc(Number(req.body?.delta));
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > 1e9) return res.status(400).json({ error: 'invalid', message: 'قيمة غير صحيحة.' });
    const { data, error } = await supabase.rpc('wr_admin_adjust', { p_telegram_id: id, p_delta: delta }); if (error) throw error;
    await audit('adjust_coins', { id, delta, reason: String(req.body?.reason || '').slice(0, 200), total: data }); res.json({ ok: true, coins: data });
  } catch (e) { next(e); }
});
app.post('/api/admin/players/:id/ban', ...A, async (req, res, next) => {
  try {
    const id = Number(req.params.id), banned = !!req.body?.banned, reason = String(req.body?.reason || '').slice(0, 200);
    if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'invalid' });
    const { error } = await supabase.from('wr_players').update({ banned, ban_reason: banned ? reason : null, updated_at: new Date().toISOString() }).eq('telegram_id', id); if (error) throw error;
    await audit(banned ? 'ban' : 'unban', { id, reason }); res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/admin/withdrawals', ...A, async (req, res, next) => {
  try {
    let q = supabase.from('wr_withdrawals').select('id,telegram_id,coins,gram_amount,wallet_address,status,admin_note,created_at,decided_at');
    if (req.query.status === 'open') q = q.in('status', ['pending', 'approved']); else if (['pending', 'approved', 'paid', 'rejected'].includes(req.query.status)) q = q.eq('status', req.query.status);
    const { data, error } = await q.order('created_at', { ascending: false }).limit(60); if (error) throw error; const nm = await namesFor(data.map(w => w.telegram_id)); res.json({ withdrawals: data.map(w => ({ ...w, ...(nm[String(w.telegram_id)] || {}) })) });
  } catch (e) { next(e); }
});
app.post('/api/admin/withdrawals/:id', ...A, async (req, res, next) => {
  try {
    const id = String(req.params.id), status = String(req.body?.status || ''), note = String(req.body?.note || '').slice(0, 300);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !['approved', 'rejected', 'paid'].includes(status)) return res.status(400).json({ error: 'invalid' });
    const { data: w } = await supabase.from('wr_withdrawals').select('telegram_id,gram_amount,status').eq('id', id).maybeSingle();
    if (status === 'paid' && w?.status === 'pending') { const { error: e1 } = await supabase.rpc('wr_decide_withdrawal', { p_withdrawal_id: id, p_status: 'approved', p_note: 'admin panel' }); if (e1) throw e1; }
    const { error } = await supabase.rpc('wr_decide_withdrawal', { p_withdrawal_id: id, p_status: status, p_note: note || 'admin panel' }); if (error) throw error;
    await audit('withdrawal_' + status, { id, note });
    if (status === 'paid') postPaymentProof(id, note);
    if (w?.telegram_id) telegramCall('sendMessage', { chat_id: w.telegram_id, text: status === 'approved' ? `تمت الموافقة على طلب سحب ${w.gram_amount} Gram.` : status === 'paid' ? `تم إرسال ${w.gram_amount} Gram إلى محفظتك.${note ? '\n' + note : ''}` : 'تم رفض طلب السحب وإعادة الرصيد إلى حسابك.' }).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/admin/tasks', ...A, async (_req, res, next) => { try { const { data, error } = await supabase.from('wr_tasks').select('*').order('sort').order('id'); if (error) throw error; res.json({ tasks: data }); } catch (e) { next(e); } });
app.post('/api/admin/tasks', ...A, async (req, res, next) => {
  try {
    const b = req.body || {}, kind = b.kind === 'channel' ? 'channel' : 'link', title = String(b.title || '').trim().slice(0, 80), reward = Math.floor(Number(b.reward));
    if (!title || !(reward >= 0) || reward > 1e9) return res.status(400).json({ error: 'invalid', message: 'العنوان أو المكافأة غير صحيحة.' });
    let url = String(b.url || '').trim().slice(0, 300), channel = null;
    if (kind === 'channel') { channel = normChannel(b.channel || url.replace(/^https?:\/\/t\.me\//, '@')); if (!channel) return res.status(400).json({ error: 'invalid', message: 'اسم القناة غير صحيح (@channel).' }); url = 'https://t.me/' + channel.slice(1); }
    else if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: 'invalid', message: 'الرابط لازم يبدأ بـ https://' });
    const row = { title, url, reward, kind, channel, active: b.active !== false, sort: Math.floor(Number(b.sort) || 0) };
    const q = b.id ? supabase.from('wr_tasks').update(row).eq('id', int(b.id, 1e12)) : supabase.from('wr_tasks').insert(row);
    const { error } = await q; if (error) throw error; await audit('task_save', row); res.json({ ok: true });
  } catch (e) { next(e); }
});
app.delete('/api/admin/tasks/:id', ...A, async (req, res, next) => { try { const { error } = await supabase.from('wr_tasks').delete().eq('id', int(req.params.id, 1e12)); if (error) throw error; await audit('task_delete', { id: req.params.id }); res.json({ ok: true }); } catch (e) { next(e); } });
app.get('/api/admin/settings', ...A, async (_req, res) => res.json({ settings: await getSettings(true) }));
app.post('/api/admin/settings', ...A, async (req, res, next) => {
  try {
    const out = {};
    for (const [k, rule] of Object.entries(SETTING_RULES)) {
      if (!(k in (req.body || {}))) continue; let v = req.body[k];
      if (rule[0] === 'chan') { v = normChannels(v); if (v === null) return res.status(400).json({ error: 'invalid', message: 'القنوات غير صحيحة: الحد الأقصى 3 قنوات مفصولة بفاصلة (مثال: @one, @two)' }); }
      else if (rule[0] === 'blk') { if (k === 'adsgramTaskBlock' && /^\d{1,12}$/.test(String(v).trim())) v = 'task-' + String(v).trim(); v = normBlock(v); if (v === null) return res.status(400).json({ error: 'invalid', message: `Block ID غير صحيح: ${k} (مثال: 12345 أو int-12345)` }); }
      else if (rule[0] === 'f') { v = Number(v); if (!Number.isFinite(v) || v < rule[1] || v > rule[2]) return res.status(400).json({ error: 'invalid', message: `قيمة غير صحيحة: ${k}` }); v = Math.round(v * 1e9) / 1e9; }
      else if (rule[0] === 'n') { v = Number(v); if (!Number.isFinite(v) || v < rule[1] || v > rule[2]) return res.status(400).json({ error: 'invalid', message: `قيمة غير صحيحة: ${k}` }); v = Math.floor(v); }
      else if (rule[0] === 'b') v = !!v; else v = String(v).slice(0, rule[1]);
      out[k] = v;
    }
    const rows = Object.entries(out).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
    if (rows.length) { const { error } = await supabase.from('wr_settings').upsert(rows); if (error) throw error; }
    await audit('settings', out); res.json({ ok: true, settings: await getSettings(true) });
  } catch (e) { next(e); }
});
app.get('/api/admin/runs', ...A, async (req, res, next) => {
  try {
    let q = supabase.from('wr_runs').select('id,telegram_id,duration_seconds,distance_m,score,client_coins,awarded_coins,max_chain,top_speed,flagged,finished_at').not('finished_at', 'is', null);
    if (req.query.flagged === '1') q = q.eq('flagged', true);
    const { data, error } = await q.order('finished_at', { ascending: false }).limit(60); if (error) throw error; res.json({ runs: data });
  } catch (e) { next(e); }
});
app.get('/api/admin/audit', ...A, async (_req, res, next) => {
  try { const { data, error } = await supabase.from('wr_audit').select('*').order('id', { ascending: false }).limit(80); if (error) throw error; res.json({ items: data }); } catch (e) { next(e); }
});

// ---- broadcast (background job, ~16 msgs/sec, honours Telegram flood limits)
let bc = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function audienceIds(kind) {
  const ids = []; let from = 0;
  while (true) {
    let q = supabase.from('wr_players').select('telegram_id').eq('bot_blocked', false).eq('banned', false);
    if (kind === 'active7') q = q.gte('last_seen', new Date(Date.now() - 7 * 864e5).toISOString());
    if (kind === 'withdrawers') q = q.gt('total_runs', 0);
    const { data, error } = await q.order('telegram_id').range(from, from + 999); if (error) throw error;
    ids.push(...data.map(r => r.telegram_id)); if (data.length < 1000) break; from += 1000;
  }
  return ids;
}
async function runBroadcast(job, ids) {
  const reply_markup = job.button && WEBAPP_URL ? { inline_keyboard: [[{ text: job.buttonText, web_app: { url: WEBAPP_URL } }]] } : undefined;
  for (const id of ids) {
    if (job.cancel) { job.status = 'cancelled'; break; }
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await telegramCall('sendMessage', { chat_id: id, text: job.text, reply_markup, disable_web_page_preview: true }); job.sent++; break; }
      catch (e) {
        if (e.code === 429) { await sleep(((e.retryAfter || 3) + 1) * 1000); continue; }
        if (e.code === 403 || /blocked|deactivated|chat not found/i.test(e.message)) { job.blocked++; supabase.from('wr_players').update({ bot_blocked: true }).eq('telegram_id', id).then(() => {}, () => {}); }
        else job.failed++;
        break;
      }
    }
    await sleep(62);
  }
  if (job.status === 'running') job.status = 'done'; job.finishedAt = Date.now();
}
app.get('/api/admin/broadcast', ...A, (_req, res) => res.json({ job: bc && { ...bc, cancel: undefined } }));
app.post('/api/admin/broadcast', ...A, async (req, res, next) => {
  try {
    if (!BOT_TOKEN) return res.status(400).json({ error: 'no_bot', message: 'TELEGRAM_BOT_TOKEN غير مضبوط.' });
    if (bc?.status === 'running') return res.status(409).json({ error: 'busy', message: 'يوجد بث قيد التنفيذ.' });
    const text = String(req.body?.text || '').trim().slice(0, 3500); if (!text) return res.status(400).json({ error: 'empty', message: 'اكتب نص الرسالة.' });
    const job = { id: crypto.randomUUID(), text, button: !!req.body?.button, buttonText: String(req.body?.buttonText || '🕸️ العب الآن').slice(0, 40), status: 'running', total: 0, sent: 0, failed: 0, blocked: 0, startedAt: Date.now(), audience: String(req.body?.audience || 'all'), test: !!req.body?.test };
    let ids;
    if (job.test) ids = [...new Set([...ADMIN_IDS, process.env.ADMIN_CHAT_ID].filter(Boolean).map(Number))]; else ids = await audienceIds(job.audience);
    job.total = ids.length; if (!ids.length) return res.status(400).json({ error: 'no_audience', message: job.test ? 'ضع ADMIN_IDS لإرسال تجربة.' : 'لا يوجد مستلمون.' });
    bc = job; await audit('broadcast', { total: job.total, audience: job.audience, test: job.test, text: text.slice(0, 120) });
    runBroadcast(job, ids).catch(e => { job.status = 'error'; job.error = e.message; });
    res.json({ ok: true, job: { ...job, cancel: undefined } });
  } catch (e) { next(e); }
});
app.post('/api/admin/broadcast/cancel', ...A, (_req, res) => { if (bc?.status === 'running') bc.cancel = true; res.json({ ok: true }); });

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '5m', setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get('/{*splat}', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, _req, res, _next) => {
  console.error('[api-error]', err?.message || err);
  const raw = String(err?.message || 'server_error');
  const safe = raw.includes('task_done') ? 'أنجزت هذه المهمة من قبل.' : raw.includes('task_too_fast') ? 'افتح الرابط وانتظر قليلاً ثم اضغط استلام.' : raw.includes('task_not_started') ? 'افتح المهمة أولاً.' : raw.includes('task_not_verified') ? 'لم يتم التحقق من إكمال المهمة.' : raw.includes('task_not_found') ? 'المهمة غير موجودة.' : raw.includes('daily_already_claimed') ? 'مكافأة اليوم تم استلامها بالفعل.'
    : raw.includes('below_minimum') ? 'المبلغ أقل من الحد الأدنى.'
    : raw.includes('insufficient_coins') ? 'رصيد الكوينز غير كافٍ.'
    : raw.includes('insufficient_gram') ? 'رصيد Gram غير كافٍ.'
    : raw.includes('need_ads') ? 'يجب مشاهدة الإعلانات المطلوبة أولاً.'
    : raw.includes('need_convert_ad') ? 'شاهد إعلاناً أولاً للتحويل.'
    : raw.includes('ad_too_fast') ? 'لم يكتمل الإعلان. شاهده للنهاية.'
    : raw.includes('ad_expired') || raw.includes('ad_session') || raw.includes('ad_already') ? 'انتهت جلسة الإعلان. أعد المحاولة.'
    : raw.includes('ad_no_click') ? 'لم يتم النقر على الإعلان.'
    : raw.includes('attempt_limit') ? 'وصلت للحد اليومي للمحاولات الإضافية.' : raw.includes('no_attempts') ? 'انتهت محاولاتك اليوم.'
    : raw.includes('daily_limit') ? 'وصلت للحد اليومي للإعلانات.'
    : raw.includes('nothing_to_claim') ? 'لا توجد مكافآت للاستلام.'
    : raw.includes('ads_disabled') ? 'الإعلانات غير مفعّلة.'
    : raw.includes('wallet_not_linked') ? 'اربط محفظة Gram أولاً.'
    : raw.includes('run_too_short') ? 'الجولة قصيرة جداً.'
    : raw.includes('run_already_finished') ? 'تم حفظ هذه الجولة مسبقاً.'
    : raw.includes('player_banned') ? 'تم إيقاف حسابك.'
    : raw.includes('challenge_already_claimed') ? 'استلمت جائزة التحدي بالفعل.'
    : raw.includes('challenge_not_complete') ? 'لم تكمل التحدي بعد.'
    : raw.includes('run_too_long') ? 'الجولة طويلة جداً.'
    : raw.includes('run_not_found') ? 'الجولة غير موجودة.'
    : raw.includes('invalid') ? 'البيانات المرسلة غير صحيحة.'
    : 'حدث خطأ بالخادم. جرّب مرة ثانية.';
  res.status(400).json({ error: raw, message: safe });
});

async function telegramCall(method, body) {
  if (!BOT_TOKEN) return null;
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const json = await response.json();
  if (!json.ok) throw Object.assign(new Error(json.description || `telegram_${method}_failed`), { code: json.error_code, retryAfter: json.parameters?.retry_after });
  return json.result;
}
// public "payment proof" post in the payments channel (the bot must be an admin there with "Post messages")
const htmlEsc = v => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
async function postPaymentProof(withdrawalId, note = '') {
  try {
    const ch = String((await getSettings()).paymentChannel || '').split(',')[0].trim(); if (!ch || !supabase) return false;
    const { data: w } = await supabase.from('wr_withdrawals').select('telegram_id,gram_amount,wallet_address').eq('id', withdrawalId).maybeSingle(); if (!w) return false;
    const { data: u } = await supabase.from('wr_players').select('username').eq('telegram_id', w.telegram_id).maybeSingle();
    const who = u?.username ? '@' + u.username : 'ID ' + w.telegram_id;
    const text = `✅ <b>WITHDRAWAL PAID</b>\n\n👤 User: ${htmlEsc(who)}\n\n💰 <b>Amount</b>\n${Number(w.gram_amount)} Gram\n\n📤 <b>Payment Method</b>\nGRAM Wallet (TON)\n\n💳 <b>Wallet Address</b>\n<code>${htmlEsc(w.wallet_address)}</code>${note && /^https?:\/\/|^[0-9a-f]{20,}$/i.test(note) ? `\n\n🔗 <b>Tx</b>\n${htmlEsc(note)}` : ''}\n\n🚀 Payment has been sent successfully.${BOT_USERNAME ? `\n\n🤖 @${htmlEsc(BOT_USERNAME)}` : ''}`;
    await telegramCall('sendMessage', { chat_id: ch, text, parse_mode: 'HTML', disable_web_page_preview: true });
    return true;
  } catch (e) { console.warn('[payment-proof]', e.message, '- the bot must be an ADMIN of the payment channel with "Post messages"'); return false; }
}
async function notifyAdmins(text, withdrawalId = null) {
  const targets = [...ADMIN_IDS];
  if (process.env.ADMIN_CHAT_ID && !targets.includes(process.env.ADMIN_CHAT_ID)) targets.push(process.env.ADMIN_CHAT_ID);
  const reply_markup = withdrawalId ? { inline_keyboard: [[
    { text: '💸 تم الدفع', callback_data: `wr:paid:${withdrawalId}` },
    { text: 'رفض + إعادة الرصيد', callback_data: `wr:reject:${withdrawalId}` }
  ]] } : undefined;
  await Promise.allSettled(targets.map(chat_id => telegramCall('sendMessage', { chat_id, text, reply_markup })));
}
async function handleBotUpdate(update) {
  const message = update.message;
  if (message?.text) {
    const chatId = message.chat.id;
    const text = message.text.trim();
    if (text.startsWith('/start')) {
      const m = text.match(/^\/start\s+ref_(\d{5,15})/), refQ = m ? `${WEBAPP_URL.includes('?') ? '&' : '?'}ref=${m[1]}` : '';
      const reply_markup = WEBAPP_URL ? { inline_keyboard: [[{ text: '🕸️ Play WEB RUSH', web_app: { url: WEBAPP_URL + refQ } }]] } : undefined;
      await telegramCall('sendMessage', { chat_id: chatId,
        text: `🕸️ أهلاً بك في WEB RUSH!\nاركض بين الأبراج، أطلق الشبكة، اجمع الكوينز ونافس أصدقاءك.\n\n🎮 اضغط Play للبدء.`, reply_markup });
    } else if (text === '/help') {
      await telegramCall('sendMessage', { chat_id: chatId, text: 'الأوامر:\n/start — فتح اللعبة\n/balance — رصيدك داخل اللعبة\n/rules — طريقة اللعب والسحب' });
    } else if (text === '/rules') {
      await telegramCall('sendMessage', { chat_id: chatId, text: `اجمع الكوينز من اللعب. معدل التحويل الحالي: ${Number(settingsCache.v.coinsPerGram).toLocaleString()} كوين لكل Gram. الحد الأدنى: ${Number(settingsCache.v.minWithdrawCoins).toLocaleString()} كوين. السحب طلب مراجعة، ويُرسل بعد توفر رصيد ممول لدى إدارة اللعبة. لا توجد أرباح مضمونة.` });
    } else if (text === '/balance') {
      if (!supabase) return telegramCall('sendMessage', { chat_id: chatId, text: 'قاعدة البيانات غير متصلة حالياً.' });
      const { data: player } = await supabase.from('wr_players').select('coins').eq('telegram_id', message.from.id).maybeSingle();
      await telegramCall('sendMessage', { chat_id: chatId, text: `رصيدك الحالي: ${Number(player?.coins || 0).toLocaleString()} coins.` });
    } else if (text === '/admin' && ADMIN_IDS.has(String(message.from.id))) {
      if (!supabase) return telegramCall('sendMessage', { chat_id: chatId, text: 'Supabase غير متصل.' });
      const { count } = await supabase.from('wr_players').select('*', { count: 'exact', head: true });
      const { count: pending } = await supabase.from('wr_withdrawals').select('*', { count: 'exact', head: true }).eq('status','pending');
      await telegramCall('sendMessage', { chat_id: chatId, text: `WEB RUSH ADMIN\nPlayers: ${count ?? 0}\nPending withdrawals: ${pending ?? 0}` });
    }
  }
  const callback = update.callback_query;
  if (callback) {
    const [action, verb, id] = String(callback.data || '').split(':');
    if (action === 'wr' && ['approve','reject','paid'].includes(verb) && ADMIN_IDS.has(String(callback.from.id)) && supabase) {
      const status = verb === 'approve' ? 'approved' : verb === 'paid' ? 'paid' : 'rejected';
      const { data: withdrawal } = await supabase.from('wr_withdrawals').select('telegram_id,gram_amount,coins,status').eq('id', id).maybeSingle();
      if (status === 'paid' && withdrawal?.status === 'pending') await supabase.rpc('wr_decide_withdrawal', { p_withdrawal_id: id, p_status: 'approved', p_note: `Telegram admin ${callback.from.id}` });
      const { error } = await supabase.rpc('wr_decide_withdrawal', { p_withdrawal_id: id, p_status: status, p_note: `Telegram admin ${callback.from.id}` });
      if (error) await telegramCall('answerCallbackQuery', { callback_query_id: callback.id, text: error.message, show_alert: true });
      else {
        await telegramCall('answerCallbackQuery', { callback_query_id: callback.id, text: `تم تحديث الطلب: ${status}` });
        if (status === 'paid') postPaymentProof(id);
        const nextMarkup = status === 'approved' ? { inline_keyboard: [[{ text: '💸 تم إرسال Gram — إغلاق الطلب', callback_data: `wr:paid:${id}` }]] } : { inline_keyboard: [] };
        await telegramCall('editMessageReplyMarkup', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, reply_markup: nextMarkup });
        if (withdrawal?.telegram_id) {
          const note = status === 'approved' ? `تمت الموافقة على طلب سحب ${withdrawal.gram_amount} Gram. سيتم تحديث الحالة بعد الإرسال.` : status === 'paid' ? `تم تأكيد إرسال ${withdrawal.gram_amount} Gram إلى محفظتك.` : 'تم رفض طلب السحب وإعادة الرصيد إلى حسابك.';
          await telegramCall('sendMessage', { chat_id: withdrawal.telegram_id, text: note }).catch(() => {});
        }
      }
    } else {
      await telegramCall('answerCallbackQuery', { callback_query_id: callback.id, text: 'غير مصرح أو إجراء غير صالح.', show_alert: true });
    }
  }
}

let botOffset = 0;
let botLoopStarted = false;
async function startBotPolling() {
  if (botLoopStarted || !BOT_TOKEN || process.env.BOT_MODE !== 'polling') return;
  botLoopStarted = true;
  try {
    try { await telegramCall('deleteWebhook', { drop_pending_updates: false }); } catch (e) { console.error('[bot-webhook-cleanup]', e.message); }
    if (WEBAPP_URL) await telegramCall('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Play', web_app: { url: WEBAPP_URL } } });
  } catch (e) { console.error('[bot-menu]', e.message); }
  while (true) {
    try {
      const updates = await telegramCall('getUpdates', { offset: botOffset, timeout: 25, allowed_updates: ['message','callback_query'] });
      for (const update of updates || []) {
        botOffset = update.update_id + 1;
        try { await handleBotUpdate(update); } catch (e) { console.error('[bot-update]', e.message); }
      }
    } catch (e) {
      console.error('[bot-polling]', e.message);
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
  }
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[web-rush] listening on 0.0.0.0:${PORT}`);
  getSettings(true);
  console.log(`[web-rush] admin panel: ${ADMIN_SECRET ? '/admin' : 'disabled (set ADMIN_SECRET)'}`);
  console.log(`[web-rush] database: ${supabase ? 'configured' : 'missing'}`);
  startBotPolling();
});
