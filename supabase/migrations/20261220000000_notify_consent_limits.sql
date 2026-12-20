-- =========================================================
-- P0-2：配信の同意・配信停止・顧客の無効化・店舗ごとの月間上限・送信の再処理
-- 既存のデータは削除しません。
-- =========================================================

-- ---------------------------------------------------------
-- customers：配信の同意・停止の日時、無効化
-- ---------------------------------------------------------
alter table public.customers
  add column if not exists notify_consent_at  timestamptz,  -- リペア案内の受け取りに同意した日時（連携コードの送信）
  add column if not exists notify_opt_out_at  timestamptz,  -- 配信停止の日時
  add column if not exists archived_at        timestamptz;  -- 無効化した日時（一覧・配信の対象外。データは残す）

-- これまでに連携済みのお客さまは、連携時の返信で「リペアの時期にお知らせします」と案内済みのため同意済みとして扱う
update public.customers
   set notify_consent_at = coalesce(notify_consent_at, now())
 where line_user_id is not null and not notify_opt_out and notify_consent_at is null;

-- 同意・停止はお客さま本人の操作（Webhook・予約ページ）でのみ変わる。サロンは「案内しない」設定（notify_opt_out）と無効化のみ
grant select (notify_consent_at, notify_opt_out_at, archived_at) on public.customers to authenticated;
grant update (archived_at) on public.customers to authenticated;

-- ---------------------------------------------------------
-- salons：店舗ごとの月間配信上限・休眠の判定日数
-- ---------------------------------------------------------
alter table public.salons
  add column if not exists monthly_push_limit integer not null default 190 check (monthly_push_limit between 0 and 1000000),
  add column if not exists lapsed_days        integer not null default 45  check (lapsed_days between 14 and 365);
grant select (monthly_push_limit, lapsed_days) on public.salons to authenticated;
grant update (monthly_push_limit, lapsed_days) on public.salons to authenticated;

-- ---------------------------------------------------------
-- reminders：再処理のための情報
-- ---------------------------------------------------------
alter table public.reminders
  add column if not exists attempts   integer not null default 0,
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now();

-- ---------------------------------------------------------
-- リペア案内の対象者：同意あり・停止なし・無効化なし・予約なし・未送信
-- ---------------------------------------------------------
create or replace function public.due_reminders(p_today date)
returns table (
  salon_id       uuid,
  customer_id    uuid,
  customer_name  text,
  line_user_id   text,
  cycle_visit_id uuid,
  visited_at     date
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
  )
  select c.salon_id, c.id, c.name, c.line_user_id, l.visit_id, l.visited_at
  from latest l
  join public.customers c on c.id = l.customer_id
  join public.salons s on s.id = c.salon_id
  where s.subscription_status in ('trialing', 'active', 'past_due')
    and s.line_access_token is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    and l.visited_at + coalesce(c.repair_days, s.default_repair_days) <= p_today
    and not exists (
      select 1 from public.bookings b
      where b.customer_id = c.id
        and b.status = 'confirmed'
        and b.starts_at >= (p_today::timestamp at time zone 'Asia/Tokyo')
    )
    and not exists (
      select 1 from public.reminders r
      where r.customer_id = c.id and r.cycle_visit_id = l.visit_id
    )
  order by c.salon_id, l.visited_at
$$;

-- 途中で止まった送信（送信中のまま一定時間たったもの）。同じ再送キーで再送してよい
create or replace function public.stale_reminders(p_older_than interval, p_newer_than interval)
returns table (
  reminder_id    uuid,
  salon_id       uuid,
  customer_id    uuid,
  customer_name  text,
  line_user_id   text,
  cycle_visit_id uuid,
  visited_at     date
)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.id, r.salon_id, r.customer_id, c.name, c.line_user_id, r.cycle_visit_id, v.visited_at
  from public.reminders r
  join public.customers c on c.id = r.customer_id
  join public.visits v on v.id = r.cycle_visit_id
  where r.status = 'pending'
    and r.updated_at < now() - p_older_than
    and r.created_at > now() - p_newer_than
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.archived_at is null
$$;
revoke all on function public.stale_reminders(interval, interval) from public, anon, authenticated;
grant execute on function public.stale_reminders(interval, interval) to service_role;

create index if not exists reminders_pending_idx on public.reminders (status, updated_at) where status = 'pending';
create index if not exists customers_salon_line_idx on public.customers (salon_id, line_user_id) where line_user_id is not null;

-- 顧客一覧（無効化した人は含めない画面が多いので、列を追加して作り直す）
drop view if exists public.customer_overview;
create view public.customer_overview
with (security_invoker = true) as
select
  c.*,
  v.last_visited_at,
  coalesce(v.visit_count, 0) as visit_count,
  coalesce(v.total_spent, 0) as total_spent,
  nb.next_booking_at
from public.customers c
left join lateral (
  select max(visited_at) as last_visited_at, count(*)::int as visit_count, sum(coalesce(price, 0))::int as total_spent
  from public.visits
  where customer_id = c.id
) v on true
left join lateral (
  select min(b.starts_at) as next_booking_at
  from public.bookings b
  where b.customer_id = c.id and b.status = 'confirmed' and b.starts_at >= now()
) nb on true;
grant select on public.customer_overview to authenticated;
revoke all on public.customer_overview from anon;
