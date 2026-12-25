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
