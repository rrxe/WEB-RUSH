
-- =====================================================================
-- v2.3 additions: reward ads (daily cap), click ads for withdrawal, referral needs an ad, player levels
-- =====================================================================
alter table public.wr_players add column if not exists reward_ads_today integer not null default 0;
alter table public.wr_players add column if not exists reward_ads_day date;
alter table public.wr_players add column if not exists level_claimed integer not null default 0;
alter table public.wr_ad_sessions add column if not exists kind text not null default 'watch';
alter table public.wr_ad_sessions drop constraint if exists wr_ad_sessions_purpose_check;
alter table public.wr_ad_sessions add constraint wr_ad_sessions_purpose_check check (purpose in ('withdrawal','convert','reward','referral'));
alter table public.wr_referrals add column if not exists run_at timestamptz;
alter table public.wr_referrals add column if not exists ad_at timestamptz;

drop function if exists public.wr_ad_prepare(bigint, text);
create or replace function public.wr_ad_prepare(p_telegram_id bigint, p_purpose text, p_kind text default 'watch')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_purpose not in ('withdrawal','convert','reward','referral') then raise exception 'invalid_purpose'; end if;
  perform 1 from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  delete from public.wr_ad_sessions where created_at < now() - interval '2 days';
  select id into v_id from public.wr_ad_sessions
    where telegram_id = p_telegram_id and purpose = p_purpose and kind = p_kind and confirmed_at is null and created_at > now() - interval '3 minutes'
    order by created_at desc limit 1;
  if v_id is null then
    insert into public.wr_ad_sessions(telegram_id, purpose, kind) values (p_telegram_id, p_purpose, p_kind) returning id into v_id;
  end if;
  return v_id;
end; $$;

drop function if exists public.wr_ad_confirm(bigint, uuid, integer, integer);
create or replace function public.wr_ad_confirm(p_telegram_id bigint, p_id uuid, p_min_seconds integer, p_wd_required integer, p_away_ms integer, p_daily_cap integer, p_reward bigint)
returns table(wd_ads integer, convert_ticket integer, ads_total integer, reward_coins bigint, reward_left integer, purpose text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_s public.wr_ad_sessions%rowtype; v_p public.wr_players%rowtype; v_el numeric; v_n integer; v_gain bigint := 0;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  select * into v_s from public.wr_ad_sessions where id = p_id and telegram_id = p_telegram_id for update;
  if not found then raise exception 'ad_session_not_found'; end if;
  if v_s.confirmed_at is not null then raise exception 'ad_already_confirmed'; end if;
  v_el := extract(epoch from (now() - v_s.created_at));
  if v_el > 900 then raise exception 'ad_expired'; end if;
  if v_el < p_min_seconds then raise exception 'ad_too_fast'; end if;
  if v_s.kind = 'click' and coalesce(p_away_ms, 0) < 2500 then raise exception 'ad_no_click'; end if;
  if v_p.last_ad_at is not null and now() - v_p.last_ad_at < interval '4 seconds' then raise exception 'ad_too_fast'; end if;
  v_n := case when v_p.reward_ads_day = current_date then v_p.reward_ads_today else 0 end;
  if v_s.purpose = 'reward' then
    if v_n >= p_daily_cap then raise exception 'daily_limit'; end if;
    v_n := v_n + 1; v_gain := greatest(p_reward, 0);
  end if;
  update public.wr_ad_sessions set confirmed_at = now() where id = p_id;
  update public.wr_players set
      wd_ads = case when v_s.purpose = 'withdrawal' then least(wd_ads + 1, greatest(p_wd_required, 1)) else wd_ads end,
      convert_ticket = case when v_s.purpose = 'convert' then 1 else convert_ticket end,
      coins = coins + v_gain,
      reward_ads_today = case when v_s.purpose = 'reward' then v_n else (case when reward_ads_day = current_date then reward_ads_today else 0 end) end,
      reward_ads_day = current_date,
      ads_total = ads_total + 1, last_ad_at = now()
    where telegram_id = p_telegram_id;
  if v_s.purpose = 'referral' then update public.wr_referrals set ad_at = coalesce(ad_at, now()) where referee_id = p_telegram_id; end if;
  return query select pl.wd_ads, pl.convert_ticket, pl.ads_total, v_gain, greatest(p_daily_cap - case when pl.reward_ads_day = current_date then pl.reward_ads_today else 0 end, 0), v_s.purpose
    from public.wr_players pl where pl.telegram_id = p_telegram_id;
end; $$;

drop function if exists public.wr_referral_qualify(bigint, bigint, bigint);
create or replace function public.wr_referral_progress(p_referee bigint, p_run boolean, p_need_ad boolean, p_reward bigint, p_invitee_bonus bigint)
returns table(referrer_id bigint, reward bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_r public.wr_referrals%rowtype;
begin
  if p_run then update public.wr_referrals set run_at = coalesce(run_at, now()) where referee_id = p_referee; end if;
  select * into v_r from public.wr_referrals where referee_id = p_referee for update;
  if not found or v_r.qualified_at is not null or v_r.run_at is null then return; end if;
  if p_need_ad and v_r.ad_at is null then return; end if;
  update public.wr_referrals set qualified_at = now(), reward = greatest(p_reward, 0) where referee_id = p_referee;
  if p_reward > 0 then update public.wr_players set coins = coins + p_reward, updated_at = now() where telegram_id = v_r.referrer_id and not banned; end if;
  if p_invitee_bonus > 0 then update public.wr_players set coins = coins + p_invitee_bonus, updated_at = now() where telegram_id = p_referee; end if;
  return query select v_r.referrer_id, greatest(p_reward, 0);
end; $$;

create or replace function public.wr_claim_levels(p_telegram_id bigint, p_upto integer, p_total bigint)
returns table(coins bigint, level_claimed integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_p public.wr_players%rowtype;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  if p_upto <= v_p.level_claimed then raise exception 'nothing_to_claim'; end if;
  update public.wr_players set coins = coins + greatest(p_total, 0), level_claimed = p_upto, updated_at = now() where telegram_id = p_telegram_id;
  return query select pl.coins, pl.level_claimed from public.wr_players pl where pl.telegram_id = p_telegram_id;
end; $$;

revoke all on function public.wr_ad_prepare(bigint,text,text) from public, anon, authenticated;
revoke all on function public.wr_ad_confirm(bigint,uuid,integer,integer,integer,integer,bigint) from public, anon, authenticated;
revoke all on function public.wr_referral_progress(bigint,boolean,boolean,bigint,bigint) from public, anon, authenticated;
revoke all on function public.wr_claim_levels(bigint,integer,bigint) from public, anon, authenticated;
grant execute on function public.wr_ad_prepare(bigint,text,text) to service_role;
grant execute on function public.wr_ad_confirm(bigint,uuid,integer,integer,integer,integer,bigint) to service_role;
grant execute on function public.wr_referral_progress(bigint,boolean,boolean,bigint,bigint) to service_role;
grant execute on function public.wr_claim_levels(bigint,integer,bigint) to service_role;
