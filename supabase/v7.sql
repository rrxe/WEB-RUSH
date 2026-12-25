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
