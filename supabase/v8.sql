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
