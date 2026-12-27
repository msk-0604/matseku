-- =========================================================
-- 来なくなったお客さま（休眠）への自動配信
-- 既存のデータは変更しません（列とテーブルの追加だけ）。初期値は「送らない」。
-- =========================================================

alter table public.salons
  add column if not exists lapsed_message_enabled boolean not null default false,
  -- 最終来店から何日たったら送るか（最大3段階。例：45日・60日・90日）
  add column if not exists lapsed_message_steps integer[] not null default '{45,60,90}'
    check (cardinality(lapsed_message_steps) between 1 and 3 and 30 <= all (lapsed_message_steps) and 365 >= all (lapsed_message_steps)),
  add column if not exists lapsed_message_template text check (char_length(lapsed_message_template) <= 300);

grant select (lapsed_message_enabled, lapsed_message_steps, lapsed_message_template) on public.salons to authenticated;
grant update (lapsed_message_enabled, lapsed_message_steps, lapsed_message_template) on public.salons to authenticated;

-- 送った記録。同じ来店・同じ段階には1回だけ
create table if not exists public.lapsed_messages (
  id             uuid primary key default gen_random_uuid(),
  salon_id       uuid not null references public.salons (id) on delete cascade,
  customer_id    uuid not null,
  cycle_visit_id uuid not null references public.visits (id) on delete cascade,
  step_days      integer not null,
  status         text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  sent_at        timestamptz,
  last_error     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade,
  unique (customer_id, cycle_visit_id, step_days)
);
create index if not exists lapsed_messages_salon_sent_idx on public.lapsed_messages (salon_id, sent_at);

alter table public.lapsed_messages enable row level security;
drop policy if exists "lapsed_messages_select_own" on public.lapsed_messages;
create policy "lapsed_messages_select_own" on public.lapsed_messages
  for select to authenticated using (salon_id = (select public.current_salon_id()));
revoke insert, update, delete on public.lapsed_messages from anon, authenticated;

-- 今日送るべき休眠のお客さま。
-- ・最新の来店から、いちばん大きく過ぎた段階の日数だけを見る（まとめて過ぎていても送るのは1通）
-- ・その段階を過ぎてから14日以内だけ（何年も前のお客さまに突然送らない）
-- ・同じ来店に対して、その段階以上をまだ送っていない
-- ・直近14日以内に、リペア案内や休眠の案内を送っていない（続けて届かないように）
-- ・今日以降の予約がない、配信できる状態（連携・同意・停止なし・ブロックなし・有効）
create or replace function public.due_lapsed_messages(p_today date)
returns table (
  salon_id       uuid,
  customer_id    uuid,
  customer_name  text,
  line_user_id   text,
  cycle_visit_id uuid,
  visited_at     date,
  step_days      integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest as (
    select distinct on (v.customer_id) v.customer_id, v.id as visit_id, v.visited_at
    from public.visits v
    order by v.customer_id, v.visited_at desc, v.created_at desc
  ),
  stepped as (
    select l.*, c.salon_id, c.name, c.line_user_id,
           (select max(st) from unnest(s.lapsed_message_steps) st where l.visited_at + st <= p_today) as step
    from latest l
    join public.customers c on c.id = l.customer_id
    join public.salons s on s.id = c.salon_id
    where s.lapsed_message_enabled
      and public.salon_status_active(s.subscription_status, s.beta_ends_at)
      and s.line_access_token is not null
      and c.line_user_id is not null
      and not c.line_blocked
      and not c.notify_opt_out
      and c.notify_consent_at is not null
      and c.archived_at is null
  )
  select st.salon_id, st.customer_id, st.name, st.line_user_id, st.visit_id, st.visited_at, st.step
  from stepped st
  where st.step is not null
    and st.visited_at + st.step + 14 >= p_today
    and not exists (
      select 1 from public.bookings b
      where b.customer_id = st.customer_id and b.status = 'confirmed'
        and b.starts_at >= (p_today::timestamp at time zone 'Asia/Tokyo')
    )
    and not exists (
      select 1 from public.lapsed_messages m
      where m.customer_id = st.customer_id and m.cycle_visit_id = st.visit_id and m.step_days >= st.step
    )
    and not exists (
      select 1 from public.lapsed_messages m
      where m.customer_id = st.customer_id and coalesce(m.sent_at, m.created_at) > (p_today::timestamp at time zone 'Asia/Tokyo') - interval '14 days'
    )
    and not exists (
      select 1 from public.reminders r
      where r.customer_id = st.customer_id and coalesce(r.sent_at, r.created_at) > (p_today::timestamp at time zone 'Asia/Tokyo') - interval '14 days'
    )
  order by st.salon_id, st.visited_at
$$;
revoke all on function public.due_lapsed_messages(date) from public, anon, authenticated;
grant execute on function public.due_lapsed_messages(date) to service_role;
