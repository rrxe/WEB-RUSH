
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
