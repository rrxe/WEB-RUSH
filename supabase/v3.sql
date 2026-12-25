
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
