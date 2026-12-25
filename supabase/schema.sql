-- WEB RUSH GRAM schema. Run once in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.wr_players (
  telegram_id bigint primary key,
  username text,
  first_name text not null default 'Runner',
  photo_url text,
  coins bigint not null default 0 check (coins >= 0),
  total_distance bigint not null default 0,
  best_distance bigint not null default 0,
  wallet_address text,
  last_daily_claim timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.wr_runs (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null references public.wr_players(telegram_id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_seconds integer,
  distance_m integer not null default 0,
  client_coins integer not null default 0,
  awarded_coins integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists wr_runs_player_created_idx on public.wr_runs(telegram_id, created_at desc);

create table if not exists public.wr_withdrawals (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null references public.wr_players(telegram_id),
  coins bigint not null check (coins > 0),
  gram_amount numeric(24,9) not null check (gram_amount > 0),
  wallet_address text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','paid')),
  admin_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists wr_withdrawals_status_created_idx on public.wr_withdrawals(status, created_at desc);

alter table public.wr_players enable row level security;
alter table public.wr_runs enable row level security;
alter table public.wr_withdrawals enable row level security;
-- All data access is server-side using the service-role key. No anon policies are created.

create or replace function public.wr_finish_run(
  p_telegram_id bigint,
  p_run_id uuid,
  p_client_coins integer,
  p_distance_m integer,
  p_max_coins_per_minute integer default 35,
  p_max_run_minutes integer default 20
) returns table(awarded_coins integer, total_coins bigint, best_distance bigint)
language plpgsql security definer set search_path = public as $$
declare
  v_run public.wr_runs%rowtype;
  v_seconds integer;
  v_cap integer;
  v_award integer;
  v_total bigint;
  v_best bigint;
begin
  select * into v_run from public.wr_runs
   where id = p_run_id and telegram_id = p_telegram_id
   for update;
  if not found then raise exception 'run_not_found'; end if;
  if v_run.finished_at is not null then raise exception 'run_already_finished'; end if;
  v_seconds := greatest(0, floor(extract(epoch from (now() - v_run.started_at)))::integer);
  if v_seconds < 5 then raise exception 'run_too_short'; end if;
  if v_seconds > p_max_run_minutes * 60 then raise exception 'run_too_long'; end if;
  v_cap := greatest(1, floor((v_seconds::numeric / 60) * p_max_coins_per_minute + 5)::integer);
  v_award := least(greatest(coalesce(p_client_coins,0),0), v_cap);
  update public.wr_runs set finished_at=now(), duration_seconds=v_seconds,
    distance_m=greatest(coalesce(p_distance_m,0),0), client_coins=greatest(coalesce(p_client_coins,0),0),
    awarded_coins=v_award where id=p_run_id;
  update public.wr_players set coins=coins+v_award,
    total_distance=total_distance+greatest(coalesce(p_distance_m,0),0),
    best_distance=greatest(best_distance,greatest(coalesce(p_distance_m,0),0)), updated_at=now()
    where telegram_id=p_telegram_id returning coins,best_distance into v_total,v_best;
  return query select v_award,v_total,v_best;
end; $$;

create or replace function public.wr_claim_daily(p_telegram_id bigint, p_bonus integer default 25)
returns table(awarded integer, total_coins bigint, next_claim_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare v_last timestamptz; v_total bigint; v_next timestamptz;
begin
  select last_daily_claim into v_last from public.wr_players where telegram_id=p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_last is not null and v_last > now() - interval '24 hours' then raise exception 'daily_already_claimed'; end if;
  update public.wr_players set coins=coins+greatest(p_bonus,0), last_daily_claim=now(), updated_at=now()
    where telegram_id=p_telegram_id returning coins into v_total;
  v_next := now() + interval '24 hours';
  return query select greatest(p_bonus,0),v_total,v_next;
end; $$;

create or replace function public.wr_request_withdrawal(
  p_telegram_id bigint,
  p_coins bigint,
  p_coins_per_gram integer,
  p_min_coins bigint
) returns table(withdrawal_id uuid, gram_amount numeric, remaining_coins bigint)
language plpgsql security definer set search_path = public as $$
declare v_player public.wr_players%rowtype; v_id uuid; v_amount numeric; v_remaining bigint;
begin
  select * into v_player from public.wr_players where telegram_id=p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_player.wallet_address is null or length(v_player.wallet_address)<20 then raise exception 'wallet_not_linked'; end if;
  if p_coins < p_min_coins then raise exception 'below_minimum'; end if;
  if p_coins > v_player.coins then raise exception 'insufficient_coins'; end if;
  if p_coins_per_gram < 1 then raise exception 'invalid_conversion_rate'; end if;
  v_amount := round(p_coins::numeric / p_coins_per_gram, 9);
  insert into public.wr_withdrawals(telegram_id,coins,gram_amount,wallet_address)
    values(p_telegram_id,p_coins,v_amount,v_player.wallet_address) returning id into v_id;
  update public.wr_players set coins=coins-p_coins,updated_at=now() where telegram_id=p_telegram_id returning coins into v_remaining;
  return query select v_id,v_amount,v_remaining;
end; $$;

create or replace function public.wr_decide_withdrawal(p_withdrawal_id uuid,p_status text,p_note text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_row public.wr_withdrawals%rowtype;
begin
  if p_status not in ('approved','rejected','paid') then raise exception 'invalid_status'; end if;
  select * into v_row from public.wr_withdrawals where id=p_withdrawal_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;
  if v_row.status <> 'pending' and not (v_row.status='approved' and p_status='paid') then raise exception 'withdrawal_already_decided'; end if;
  if p_status='rejected' and v_row.status='pending' then
    update public.wr_players set coins=coins+v_row.coins,updated_at=now() where telegram_id=v_row.telegram_id;
  end if;
  update public.wr_withdrawals set status=p_status,admin_note=p_note,decided_at=now() where id=p_withdrawal_id;
  return true;
end; $$;

revoke all on function public.wr_finish_run(bigint,uuid,integer,integer,integer,integer) from public, anon, authenticated;
revoke all on function public.wr_claim_daily(bigint,integer) from public, anon, authenticated;
revoke all on function public.wr_request_withdrawal(bigint,bigint,integer,bigint) from public, anon, authenticated;
revoke all on function public.wr_decide_withdrawal(uuid,text,text) from public, anon, authenticated;
grant execute on function public.wr_finish_run(bigint,uuid,integer,integer,integer,integer) to service_role;
grant execute on function public.wr_claim_daily(bigint,integer) to service_role;
grant execute on function public.wr_request_withdrawal(bigint,bigint,integer,bigint) to service_role;
grant execute on function public.wr_decide_withdrawal(uuid,text,text) to service_role;
grant all on public.wr_players,public.wr_runs,public.wr_withdrawals to service_role;

-- =====================================================================
-- v2.0 additions (safe to run more than once)
-- =====================================================================
alter table public.wr_players add column if not exists best_score bigint not null default 0;
alter table public.wr_players add column if not exists total_runs integer not null default 0;
alter table public.wr_players add column if not exists banned boolean not null default false;
alter table public.wr_players add column if not exists ban_reason text;
alter table public.wr_players add column if not exists bot_blocked boolean not null default false;
alter table public.wr_players add column if not exists last_seen timestamptz;
alter table public.wr_runs add column if not exists score integer not null default 0;
alter table public.wr_runs add column if not exists max_chain integer not null default 0;
alter table public.wr_runs add column if not exists swings integer not null default 0;
alter table public.wr_runs add column if not exists top_speed integer not null default 0;
alter table public.wr_runs add column if not exists flagged boolean not null default false;
create index if not exists wr_players_best_score_idx on public.wr_players(best_score desc);
create index if not exists wr_players_best_distance_idx on public.wr_players(best_distance desc);

create table if not exists public.wr_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.wr_audit (
  id bigserial primary key,
  actor text not null,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.wr_challenges (
  telegram_id bigint not null references public.wr_players(telegram_id) on delete cascade,
  day date not null,
  progress integer not null default 0,
  claimed boolean not null default false,
  primary key (telegram_id, day)
);
alter table public.wr_settings enable row level security;
alter table public.wr_audit enable row level security;
alter table public.wr_challenges enable row level security;

drop function if exists public.wr_finish_run_v2(bigint,uuid,integer,integer,integer,integer,integer,integer,integer,integer,date,text);
create or replace function public.wr_finish_run_v2(
  p_telegram_id bigint, p_run_id uuid, p_coins integer, p_distance integer, p_score integer,
  p_chain integer, p_swings integer, p_top_speed integer,
  p_max_cpm integer, p_max_run_min integer, p_day date, p_ch_type text
) returns table(awarded_coins integer, total_coins bigint, best_distance bigint, best_score bigint, total_distance bigint, ch_progress integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_run public.wr_runs%rowtype; v_p public.wr_players%rowtype;
  v_sec integer; v_cap integer; v_award integer; v_dist integer; v_score integer; v_flag boolean := false;
  v_prog integer := 0; v_inc integer;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  select * into v_run from public.wr_runs where id = p_run_id and telegram_id = p_telegram_id for update;
  if not found then raise exception 'run_not_found'; end if;
  if v_run.finished_at is not null then raise exception 'run_already_finished'; end if;
  v_sec := greatest(0, floor(extract(epoch from (now() - v_run.started_at)))::integer);
  if v_sec < 4 then raise exception 'run_too_short'; end if;
  if v_sec > p_max_run_min * 60 then raise exception 'run_too_long'; end if;
  -- plausibility: nobody travels faster than ~44 m/s on average (plus start slack)
  v_dist := greatest(coalesce(p_distance,0),0);
  if v_dist > v_sec * 44 + 60 then v_dist := v_sec * 44 + 60; v_flag := true; end if;
  v_score := least(greatest(coalesce(p_score,0),0), v_dist * 60 + 2000);
  if coalesce(p_score,0) > v_dist * 60 + 2000 then v_flag := true; end if;
  v_cap := greatest(1, floor((v_sec::numeric / 60) * p_max_cpm + 5)::integer);
  v_award := least(greatest(coalesce(p_coins,0),0), v_cap);
  if coalesce(p_coins,0) > v_cap * 3 then v_flag := true; end if;
  update public.wr_runs set finished_at = now(), duration_seconds = v_sec, distance_m = v_dist,
    client_coins = greatest(coalesce(p_coins,0),0), awarded_coins = v_award, score = v_score,
    max_chain = greatest(coalesce(p_chain,0),0), swings = greatest(coalesce(p_swings,0),0),
    top_speed = greatest(coalesce(p_top_speed,0),0), flagged = v_flag where id = p_run_id;
  update public.wr_players set coins = coins + v_award, total_distance = total_distance + v_dist,
    best_distance = greatest(public.wr_players.best_distance, v_dist), best_score = greatest(public.wr_players.best_score, v_score),
    total_runs = total_runs + 1, last_seen = now(), updated_at = now()
    where telegram_id = p_telegram_id
    returning coins, public.wr_players.best_distance, public.wr_players.best_score, public.wr_players.total_distance
    into total_coins, best_distance, best_score, total_distance;
  -- daily challenge progress
  insert into public.wr_challenges(telegram_id, day) values (p_telegram_id, p_day) on conflict do nothing;
  if p_ch_type = 'distance' then v_inc := v_dist;
  elsif p_ch_type = 'tokens' then v_inc := v_award;
  elsif p_ch_type = 'chain' then v_inc := least(greatest(coalesce(p_chain,0),0), 60);
  else v_inc := 1; end if;
  if p_ch_type in ('tokens','runs') then
    update public.wr_challenges set progress = progress + v_inc where telegram_id = p_telegram_id and day = p_day and not claimed returning progress into v_prog;
  else
    update public.wr_challenges set progress = greatest(progress, v_inc) where telegram_id = p_telegram_id and day = p_day and not claimed returning progress into v_prog;
  end if;
  if v_prog is null then select progress into v_prog from public.wr_challenges where telegram_id = p_telegram_id and day = p_day; end if;
  awarded_coins := v_award; ch_progress := coalesce(v_prog,0);
  return next;
end; $$;

create or replace function public.wr_claim_challenge(p_telegram_id bigint, p_day date, p_target integer, p_reward integer)
returns table(awarded integer, total_coins bigint)
language plpgsql security definer set search_path = public as $$
declare v_row public.wr_challenges%rowtype; v_total bigint;
begin
  select * into v_row from public.wr_challenges where telegram_id = p_telegram_id and day = p_day for update;
  if not found or v_row.progress < p_target then raise exception 'challenge_not_complete'; end if;
  if v_row.claimed then raise exception 'challenge_already_claimed'; end if;
  update public.wr_challenges set claimed = true where telegram_id = p_telegram_id and day = p_day;
  update public.wr_players set coins = coins + greatest(p_reward,0), updated_at = now() where telegram_id = p_telegram_id returning coins into v_total;
  return query select greatest(p_reward,0), v_total;
end; $$;

create or replace function public.wr_admin_adjust(p_telegram_id bigint, p_delta bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_total bigint;
begin
  update public.wr_players set coins = greatest(0, coins + p_delta), updated_at = now() where telegram_id = p_telegram_id returning coins into v_total;
  if not found then raise exception 'player_not_found'; end if;
  return v_total;
end; $$;

revoke all on function public.wr_finish_run_v2(bigint,uuid,integer,integer,integer,integer,integer,integer,integer,integer,date,text) from public, anon, authenticated;
revoke all on function public.wr_claim_challenge(bigint,date,integer,integer) from public, anon, authenticated;
revoke all on function public.wr_admin_adjust(bigint,bigint) from public, anon, authenticated;
grant execute on function public.wr_finish_run_v2(bigint,uuid,integer,integer,integer,integer,integer,integer,integer,integer,date,text) to service_role;
grant execute on function public.wr_claim_challenge(bigint,date,integer,integer) to service_role;
grant execute on function public.wr_admin_adjust(bigint,bigint) to service_role;
grant all on public.wr_settings, public.wr_audit, public.wr_challenges to service_role;
grant usage, select on sequence public.wr_audit_id_seq to service_role;

create or replace function public.wr_admin_stats() returns jsonb
language sql security definer set search_path = public as $$
select jsonb_build_object(
  'players', (select count(*) from public.wr_players),
  'banned', (select count(*) from public.wr_players where banned),
  'new_today', (select count(*) from public.wr_players where created_at >= date_trunc('day', now())),
  'active_today', (select count(*) from public.wr_players where last_seen >= date_trunc('day', now())),
  'runs_today', (select count(*) from public.wr_runs where finished_at >= date_trunc('day', now())),
  'flagged_runs', (select count(*) from public.wr_runs where flagged),
  'coins_total', (select coalesce(sum(coins),0) from public.wr_players),
  'pending', (select count(*) from public.wr_withdrawals where status = 'pending'),
  'pending_gram', (select coalesce(sum(gram_amount),0) from public.wr_withdrawals where status in ('pending','approved')),
  'paid_gram', (select coalesce(sum(gram_amount),0) from public.wr_withdrawals where status = 'paid'),
  'series', (select coalesce(jsonb_agg(x order by x->>'d'), '[]'::jsonb) from (
      select jsonb_build_object('d', to_char(d, 'MM-DD'),
        'runs', (select count(*) from public.wr_runs r where r.finished_at::date = d::date),
        'players', (select count(distinct telegram_id) from public.wr_runs r where r.finished_at::date = d::date)) as x
      from generate_series(current_date - 6, current_date, interval '1 day') d) s)
);
$$;
revoke all on function public.wr_admin_stats() from public, anon, authenticated;
grant execute on function public.wr_admin_stats() to service_role;

-- =====================================================================
-- v2.1 additions: Gram balance, convert (1 ad) + withdraw (N ads), ad sessions
-- =====================================================================
alter table public.wr_players add column if not exists gram_balance numeric(24,9) not null default 0;
alter table public.wr_players add column if not exists wd_ads integer not null default 0;
alter table public.wr_players add column if not exists convert_ticket integer not null default 0;
alter table public.wr_players add column if not exists ads_total integer not null default 0;
alter table public.wr_players add column if not exists last_ad_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'wr_players_gram_balance_check') then
    alter table public.wr_players add constraint wr_players_gram_balance_check check (gram_balance >= 0);
  end if;
end $$;
alter table public.wr_withdrawals drop constraint if exists wr_withdrawals_coins_check;
alter table public.wr_withdrawals add constraint wr_withdrawals_coins_check check (coins >= 0);

create table if not exists public.wr_ad_sessions (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null references public.wr_players(telegram_id) on delete cascade,
  purpose text not null check (purpose in ('withdrawal','convert')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index if not exists wr_ad_sessions_player_idx on public.wr_ad_sessions(telegram_id, created_at desc);
alter table public.wr_ad_sessions enable row level security;
grant all on public.wr_ad_sessions to service_role;

create or replace function public.wr_ad_prepare(p_telegram_id bigint, p_purpose text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_purpose not in ('withdrawal','convert') then raise exception 'invalid_purpose'; end if;
  perform 1 from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  delete from public.wr_ad_sessions where created_at < now() - interval '2 days';
  select id into v_id from public.wr_ad_sessions
    where telegram_id = p_telegram_id and purpose = p_purpose and confirmed_at is null and created_at > now() - interval '3 minutes'
    order by created_at desc limit 1;
  if v_id is null then
    insert into public.wr_ad_sessions(telegram_id, purpose) values (p_telegram_id, p_purpose) returning id into v_id;
  end if;
  return v_id;
end; $$;

create or replace function public.wr_ad_confirm(p_telegram_id bigint, p_id uuid, p_min_seconds integer, p_wd_required integer)
returns table(wd_ads integer, convert_ticket integer, ads_total integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_s public.wr_ad_sessions%rowtype; v_p public.wr_players%rowtype; v_el numeric;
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
  if v_p.last_ad_at is not null and now() - v_p.last_ad_at < interval '4 seconds' then raise exception 'ad_too_fast'; end if;
  update public.wr_ad_sessions set confirmed_at = now() where id = p_id;
  if v_s.purpose = 'withdrawal' then
    update public.wr_players set wd_ads = least(wd_ads + 1, greatest(p_wd_required, 1)), ads_total = ads_total + 1, last_ad_at = now() where telegram_id = p_telegram_id;
  else
    update public.wr_players set convert_ticket = 1, ads_total = ads_total + 1, last_ad_at = now() where telegram_id = p_telegram_id;
  end if;
  return query select pl.wd_ads, pl.convert_ticket, pl.ads_total from public.wr_players pl where pl.telegram_id = p_telegram_id;
end; $$;

create or replace function public.wr_convert(p_telegram_id bigint, p_coins bigint, p_coins_per_gram integer, p_min_coins bigint, p_need_ticket boolean)
returns table(gram numeric, coins_left bigint, gram_total numeric)
language plpgsql security definer set search_path = public as $$
declare v_p public.wr_players%rowtype; v_g numeric;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  if p_coins_per_gram < 1 then raise exception 'invalid_conversion_rate'; end if;
  if p_need_ticket and v_p.convert_ticket < 1 then raise exception 'need_convert_ad'; end if;
  if p_coins < p_min_coins or p_coins <= 0 then raise exception 'below_minimum'; end if;
  if p_coins > v_p.coins then raise exception 'insufficient_coins'; end if;
  v_g := round(p_coins::numeric / p_coins_per_gram, 9);
  update public.wr_players set coins = coins - p_coins, gram_balance = gram_balance + v_g,
    convert_ticket = case when p_need_ticket then 0 else convert_ticket end, updated_at = now()
    where telegram_id = p_telegram_id;
  return query select v_g, (v_p.coins - p_coins), (v_p.gram_balance + v_g);
end; $$;

create or replace function public.wr_request_withdrawal_v2(p_telegram_id bigint, p_gram numeric, p_min_gram numeric, p_ads_required integer)
returns table(withdrawal_id uuid, gram_amount numeric, remaining_gram numeric)
language plpgsql security definer set search_path = public as $$
declare v_p public.wr_players%rowtype; v_id uuid;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  if v_p.wallet_address is null or length(v_p.wallet_address) < 20 then raise exception 'wallet_not_linked'; end if;
  if p_gram is null or p_gram <= 0 or p_gram < p_min_gram then raise exception 'below_minimum'; end if;
  if p_gram > v_p.gram_balance then raise exception 'insufficient_gram'; end if;
  if p_ads_required > 0 and v_p.wd_ads < p_ads_required then raise exception 'need_ads'; end if;
  insert into public.wr_withdrawals(telegram_id, coins, gram_amount, wallet_address)
    values (p_telegram_id, 0, round(p_gram, 9), v_p.wallet_address) returning id into v_id;
  update public.wr_players set gram_balance = gram_balance - round(p_gram, 9), wd_ads = 0, updated_at = now() where telegram_id = p_telegram_id;
  return query select v_id, round(p_gram, 9), (v_p.gram_balance - round(p_gram, 9));
end; $$;

create or replace function public.wr_decide_withdrawal(p_withdrawal_id uuid, p_status text, p_note text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_row public.wr_withdrawals%rowtype;
begin
  if p_status not in ('approved','rejected','paid') then raise exception 'invalid_status'; end if;
  select * into v_row from public.wr_withdrawals where id = p_withdrawal_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;
  if v_row.status <> 'pending' and not (v_row.status = 'approved' and p_status = 'paid') then raise exception 'withdrawal_already_decided'; end if;
  if p_status = 'rejected' and v_row.status = 'pending' then
    if v_row.coins > 0 then update public.wr_players set coins = coins + v_row.coins, updated_at = now() where telegram_id = v_row.telegram_id;
    else update public.wr_players set gram_balance = gram_balance + v_row.gram_amount, updated_at = now() where telegram_id = v_row.telegram_id; end if;
  end if;
  update public.wr_withdrawals set status = p_status, admin_note = p_note, decided_at = now() where id = p_withdrawal_id;
  return true;
end; $$;

create or replace function public.wr_admin_stats() returns jsonb
language sql security definer set search_path = public as $$
select jsonb_build_object(
  'players', (select count(*) from public.wr_players),
  'banned', (select count(*) from public.wr_players where banned),
  'new_today', (select count(*) from public.wr_players where created_at >= date_trunc('day', now())),
  'active_today', (select count(*) from public.wr_players where last_seen >= date_trunc('day', now())),
  'runs_today', (select count(*) from public.wr_runs where finished_at >= date_trunc('day', now())),
  'flagged_runs', (select count(*) from public.wr_runs where flagged),
  'coins_total', (select coalesce(sum(coins),0) from public.wr_players),
  'gram_total', (select coalesce(sum(gram_balance),0) from public.wr_players),
  'ads_total', (select coalesce(sum(ads_total),0) from public.wr_players),
  'ads_today', (select count(*) from public.wr_ad_sessions where confirmed_at >= date_trunc('day', now())),
  'pending', (select count(*) from public.wr_withdrawals where status = 'pending'),
  'pending_gram', (select coalesce(sum(gram_amount),0) from public.wr_withdrawals where status in ('pending','approved')),
  'paid_gram', (select coalesce(sum(gram_amount),0) from public.wr_withdrawals where status = 'paid'),
  'series', (select coalesce(jsonb_agg(x order by x->>'d'), '[]'::jsonb) from (
      select jsonb_build_object('d', to_char(d, 'MM-DD'),
        'runs', (select count(*) from public.wr_runs r where r.finished_at::date = d::date),
        'players', (select count(distinct telegram_id) from public.wr_runs r where r.finished_at::date = d::date)) as x
      from generate_series(current_date - 6, current_date, interval '1 day') d) s)
);
$$;

revoke all on function public.wr_ad_prepare(bigint,text) from public, anon, authenticated;
revoke all on function public.wr_ad_confirm(bigint,uuid,integer,integer) from public, anon, authenticated;
revoke all on function public.wr_convert(bigint,bigint,integer,bigint,boolean) from public, anon, authenticated;
revoke all on function public.wr_request_withdrawal_v2(bigint,numeric,numeric,integer) from public, anon, authenticated;
revoke all on function public.wr_decide_withdrawal(uuid,text,text) from public, anon, authenticated;
revoke all on function public.wr_admin_stats() from public, anon, authenticated;
grant execute on function public.wr_ad_prepare(bigint,text) to service_role;
grant execute on function public.wr_ad_confirm(bigint,uuid,integer,integer) to service_role;
grant execute on function public.wr_convert(bigint,bigint,integer,bigint,boolean) to service_role;
grant execute on function public.wr_request_withdrawal_v2(bigint,numeric,numeric,integer) to service_role;
grant execute on function public.wr_decide_withdrawal(uuid,text,text) to service_role;
grant execute on function public.wr_admin_stats() to service_role;

-- =====================================================================
-- v2.2 additions: referrals (reward amount is configured from the admin panel)
-- =====================================================================
create table if not exists public.wr_referrals (
  referee_id bigint primary key references public.wr_players(telegram_id) on delete cascade,
  referrer_id bigint not null references public.wr_players(telegram_id) on delete cascade,
  created_at timestamptz not null default now(),
  qualified_at timestamptz,
  reward bigint not null default 0
);
create index if not exists wr_referrals_referrer_idx on public.wr_referrals(referrer_id, created_at desc);
alter table public.wr_referrals enable row level security;
grant all on public.wr_referrals to service_role;

create or replace function public.wr_register_referral(p_referee bigint, p_referrer bigint)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_referee is null or p_referrer is null or p_referee = p_referrer then return false; end if;
  perform 1 from public.wr_players where telegram_id = p_referrer and not banned;
  if not found then return false; end if;
  insert into public.wr_referrals(referee_id, referrer_id) values (p_referee, p_referrer) on conflict (referee_id) do nothing;
  return found;
end; $$;

create or replace function public.wr_referral_qualify(p_referee bigint, p_reward bigint, p_invitee_bonus bigint)
returns table(referrer_id bigint, reward bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_ref bigint;
begin
  update public.wr_referrals set qualified_at = now(), reward = greatest(p_reward, 0)
    where referee_id = p_referee and qualified_at is null returning wr_referrals.referrer_id into v_ref;
  if v_ref is null then return; end if;
  if p_reward > 0 then update public.wr_players set coins = coins + p_reward, updated_at = now() where telegram_id = v_ref and not banned; end if;
  if p_invitee_bonus > 0 then update public.wr_players set coins = coins + p_invitee_bonus, updated_at = now() where telegram_id = p_referee; end if;
  return query select v_ref, greatest(p_reward, 0);
end; $$;

revoke all on function public.wr_register_referral(bigint,bigint) from public, anon, authenticated;
revoke all on function public.wr_referral_qualify(bigint,bigint,bigint) from public, anon, authenticated;
grant execute on function public.wr_register_referral(bigint,bigint) to service_role;
grant execute on function public.wr_referral_qualify(bigint,bigint,bigint) to service_role;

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
-- WEB RUSH v2.4: admin tasks + native AdsGram task (safe to re-run)
create table if not exists public.wr_tasks (
  id bigserial primary key, title text not null, url text, reward bigint not null default 0 check (reward >= 0),
  kind text not null default 'link' check (kind in ('link','channel')), channel text,
  active boolean not null default true, sort int not null default 0, created_at timestamptz not null default now());
create table if not exists public.wr_task_claims (
  telegram_id bigint not null, task_id bigint not null references public.wr_tasks(id) on delete cascade,
  started_at timestamptz not null default now(), claimed_at timestamptz, primary key (telegram_id, task_id));
alter table public.wr_players add column if not exists adtask_today integer not null default 0;
alter table public.wr_players add column if not exists adtask_day date;
alter table public.wr_tasks enable row level security;
alter table public.wr_task_claims enable row level security;

create or replace function public.wr_task_start(p_telegram_id bigint, p_task bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.wr_tasks where id=p_task and active) then raise exception 'task_not_found'; end if;
  insert into public.wr_task_claims(telegram_id, task_id) values (p_telegram_id, p_task)
    on conflict (telegram_id, task_id) do update set started_at = now() where public.wr_task_claims.claimed_at is null;
end; $$;

create or replace function public.wr_task_claim(p_telegram_id bigint, p_task bigint, p_min_seconds integer, p_verified boolean)
returns table(awarded bigint, total_coins bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_t public.wr_tasks; v_c public.wr_task_claims; v_total bigint;
begin
  select * into v_t from public.wr_tasks where id=p_task and active; if not found then raise exception 'task_not_found'; end if;
  select * into v_c from public.wr_task_claims where telegram_id=p_telegram_id and task_id=p_task for update;
  if found and v_c.claimed_at is not null then raise exception 'task_done'; end if;
  if v_t.kind = 'link' then
    if not found then raise exception 'task_not_started'; end if;
    if v_c.started_at > now() - make_interval(secs => greatest(p_min_seconds,0)) then raise exception 'task_too_fast'; end if;
  elsif not p_verified then raise exception 'task_not_verified'; end if;
  insert into public.wr_task_claims(telegram_id, task_id, claimed_at) values (p_telegram_id, p_task, now())
    on conflict (telegram_id, task_id) do update set claimed_at = now();
  update public.wr_players set coins = coins + v_t.reward, updated_at = now() where telegram_id = p_telegram_id returning coins into v_total;
  if not found then raise exception 'player_not_found'; end if;
  return query select v_t.reward, v_total;
end; $$;

create or replace function public.wr_adtask_claim(p_telegram_id bigint, p_reward bigint, p_cap integer)
returns table(awarded bigint, total_coins bigint, left_today integer)
language plpgsql security definer set search_path = public as $$
declare v_n integer; v_day date; v_total bigint;
begin
  select adtask_today, adtask_day into v_n, v_day from public.wr_players where telegram_id=p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_day is distinct from current_date then v_n := 0; end if;
  if v_n >= p_cap then raise exception 'daily_limit'; end if;
  update public.wr_players set coins = coins + greatest(p_reward,0), adtask_today = v_n + 1, adtask_day = current_date, updated_at = now()
    where telegram_id=p_telegram_id returning coins into v_total;
  return query select greatest(p_reward,0), v_total, p_cap - v_n - 1;
end; $$;

revoke all on function public.wr_task_start(bigint,bigint) from public, anon, authenticated;
revoke all on function public.wr_task_claim(bigint,bigint,integer,boolean) from public, anon, authenticated;
revoke all on function public.wr_adtask_claim(bigint,bigint,integer) from public, anon, authenticated;
grant execute on function public.wr_task_start(bigint,bigint) to service_role;
grant execute on function public.wr_task_claim(bigint,bigint,integer,boolean) to service_role;
grant execute on function public.wr_adtask_claim(bigint,bigint,integer) to service_role;
grant all on public.wr_tasks, public.wr_task_claims to service_role;
grant usage, select on sequence public.wr_tasks_id_seq to service_role;
-- v7: daily run attempts (base runs + extra packs unlocked by watching ads)
alter table public.wr_players add column if not exists att_day date, add column if not exists att_used integer not null default 0,
  add column if not exists att_bonus integer not null default 0, add column if not exists att_packs integer not null default 0, add column if not exists att_ads integer not null default 0;

alter table public.wr_ad_sessions drop constraint if exists wr_ad_sessions_purpose_check;
alter table public.wr_ad_sessions add constraint wr_ad_sessions_purpose_check check (purpose in ('withdrawal','convert','reward','referral','attempt'));

create or replace function public.wr_ad_prepare(p_telegram_id bigint, p_purpose text, p_kind text default 'watch')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_purpose not in ('withdrawal','convert','reward','referral','attempt') then raise exception 'invalid_purpose'; end if;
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

-- spend one run (resets the counters on a new day). raises no_attempts when the day's runs are used up
create or replace function public.wr_use_attempt(p_telegram_id bigint, p_base integer)
returns table(used integer, bonus integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_p public.wr_players%rowtype;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.banned then raise exception 'player_banned'; end if;
  if v_p.att_day is distinct from current_date then
    update public.wr_players set att_day = current_date, att_used = 0, att_bonus = 0, att_packs = 0, att_ads = 0 where telegram_id = p_telegram_id;
    v_p.att_used := 0; v_p.att_bonus := 0;
  end if;
  if v_p.att_used >= p_base + v_p.att_bonus then raise exception 'no_attempts'; end if;
  update public.wr_players set att_used = att_used + 1 where telegram_id = p_telegram_id;
  return query select pl.att_used, pl.att_bonus from public.wr_players pl where pl.telegram_id = p_telegram_id;
end; $$;

-- one confirmed attempt-ad: after p_need ads the player gets p_runs extra runs (max p_max packs per day)
create or replace function public.wr_attempt_ad(p_telegram_id bigint, p_need integer, p_runs integer, p_max integer)
returns table(ads integer, packs integer, bonus integer, granted boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_p public.wr_players%rowtype; v_g boolean := false;
begin
  select * into v_p from public.wr_players where telegram_id = p_telegram_id for update;
  if not found then raise exception 'player_not_found'; end if;
  if v_p.att_day is distinct from current_date then
    update public.wr_players set att_day = current_date, att_used = 0, att_bonus = 0, att_packs = 0, att_ads = 0 where telegram_id = p_telegram_id;
    v_p.att_bonus := 0; v_p.att_packs := 0; v_p.att_ads := 0;
  end if;
  if v_p.att_packs >= p_max then raise exception 'attempt_limit'; end if;
  v_p.att_ads := v_p.att_ads + 1;
  if v_p.att_ads >= greatest(p_need, 1) then v_p.att_ads := 0; v_p.att_packs := v_p.att_packs + 1; v_p.att_bonus := v_p.att_bonus + greatest(p_runs, 0); v_g := true; end if;
  update public.wr_players set att_ads = v_p.att_ads, att_packs = v_p.att_packs, att_bonus = v_p.att_bonus where telegram_id = p_telegram_id;
  return query select v_p.att_ads, v_p.att_packs, v_p.att_bonus, v_g;
end; $$;

revoke all on function public.wr_use_attempt(bigint,integer) from public, anon, authenticated;
revoke all on function public.wr_attempt_ad(bigint,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.wr_use_attempt(bigint,integer) to service_role;
grant execute on function public.wr_attempt_ad(bigint,integer,integer,integer) to service_role;
-- v8: referral qualifies after the invited friend watches N ads (N set in the admin panel); no run-distance condition
alter table public.wr_referrals add column if not exists ads_done integer not null default 0;

create or replace function public.wr_referral_ad(p_referee bigint, p_need integer, p_reward bigint, p_invitee_bonus bigint)
returns table(referrer_id bigint, reward bigint, ads_done integer, qualified boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_r public.wr_referrals%rowtype; v_n integer;
begin
  select * into v_r from public.wr_referrals where referee_id = p_referee for update;
  if not found then return; end if;
  if v_r.qualified_at is not null then return query select v_r.referrer_id, 0::bigint, v_r.ads_done, true; return; end if;
  v_n := v_r.ads_done + 1;
  update public.wr_referrals set ads_done = v_n, ad_at = coalesce(ad_at, now()) where referee_id = p_referee;
  if v_n < greatest(p_need, 1) then return query select v_r.referrer_id, 0::bigint, v_n, false; return; end if;
  update public.wr_referrals set qualified_at = now(), reward = greatest(p_reward, 0) where referee_id = p_referee;
  if p_reward > 0 then update public.wr_players set coins = coins + p_reward, updated_at = now() where telegram_id = v_r.referrer_id and not banned; end if;
  if p_invitee_bonus > 0 then update public.wr_players set coins = coins + p_invitee_bonus, updated_at = now() where telegram_id = p_referee; end if;
  return query select v_r.referrer_id, greatest(p_reward, 0), v_n, true;
end; $$;
revoke all on function public.wr_referral_ad(bigint,integer,bigint,bigint) from public, anon, authenticated;
grant execute on function public.wr_referral_ad(bigint,integer,bigint,bigint) to service_role;
