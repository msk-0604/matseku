-- =========================================================
-- キャンセル待ち・空き枠の案内
-- 既存のデータは変更しません（列とテーブルの追加だけ）。初期値は「使わない」。
-- =========================================================

alter table public.salons
  add column if not exists waitlist_enabled boolean not null default false;
grant select (waitlist_enabled) on public.salons to authenticated;
grant update (waitlist_enabled) on public.salons to authenticated;

-- お客さまのキャンセル待ち（1人につき有効なものは1件）
create table if not exists public.waitlist_entries (
  id               uuid primary key default gen_random_uuid(),
  salon_id         uuid not null references public.salons (id) on delete cascade,
  customer_id      uuid not null,
  date_from        date not null,
  date_to          date not null,
  time_pref        text not null default 'any' check (time_pref in ('any', 'morning', 'afternoon', 'evening')),
  status           text not null default 'active' check (status in ('active', 'booked', 'canceled', 'expired')),
  notify_count     integer not null default 0,
  last_notified_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (date_to >= date_from and date_to <= date_from + 60),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade
);
create unique index if not exists waitlist_one_active_per_customer on public.waitlist_entries (customer_id) where status = 'active';
create index if not exists waitlist_salon_active_idx on public.waitlist_entries (salon_id, date_from, date_to) where status = 'active';

alter table public.waitlist_entries enable row level security;
-- サロンは自分の店のキャンセル待ちを見られる・取り消せる（登録はお客さまの予約ページから service role で行う）
drop policy if exists "waitlist_select_own" on public.waitlist_entries;
create policy "waitlist_select_own" on public.waitlist_entries
  for select to authenticated using (salon_id = (select public.current_salon_id()));
drop policy if exists "waitlist_update_own" on public.waitlist_entries;
create policy "waitlist_update_own" on public.waitlist_entries
  for update to authenticated
  using (salon_id = (select public.current_salon_id()))
  with check (salon_id = (select public.current_salon_id()));
revoke insert, delete on public.waitlist_entries from anon, authenticated;
revoke update on public.waitlist_entries from anon, authenticated;
grant update (status, updated_at) on public.waitlist_entries to authenticated;

-- 空きの案内の記録。同じキャンセル待ちに、同じ空き（開始日時）は1回だけ
create table if not exists public.waitlist_notifications (
  id         uuid primary key default gen_random_uuid(),
  salon_id   uuid not null references public.salons (id) on delete cascade,
  entry_id   uuid not null references public.waitlist_entries (id) on delete cascade,
  starts_at  timestamptz not null,
  status     text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  last_error text,
  created_at timestamptz not null default now(),
  unique (entry_id, starts_at)
);
alter table public.waitlist_notifications enable row level security;
drop policy if exists "waitlist_notifications_select_own" on public.waitlist_notifications;
create policy "waitlist_notifications_select_own" on public.waitlist_notifications
  for select to authenticated using (salon_id = (select public.current_salon_id()));
revoke insert, update, delete on public.waitlist_notifications from anon, authenticated;

-- 空いた時間に合うキャンセル待ち（登録の早い順に最大 p_limit 人）
create or replace function public.waitlist_matches(p_salon_id uuid, p_starts_at timestamptz, p_limit integer default 3)
returns table (entry_id uuid, customer_id uuid, customer_name text, line_user_id text)
language sql
stable
security invoker
set search_path = ''
as $$
  select w.id, c.id, c.name, c.line_user_id
  from public.waitlist_entries w
  join public.customers c on c.id = w.customer_id
  join public.salons s on s.id = w.salon_id
  where w.salon_id = p_salon_id
    and w.status = 'active'
    and s.waitlist_enabled
    and public.salon_status_active(s.subscription_status, s.beta_ends_at)
    and (p_starts_at at time zone 'Asia/Tokyo')::date between w.date_from and w.date_to
    and (
      w.time_pref = 'any'
      or (w.time_pref = 'morning' and extract(hour from p_starts_at at time zone 'Asia/Tokyo') < 12)
      or (w.time_pref = 'afternoon' and extract(hour from p_starts_at at time zone 'Asia/Tokyo') between 12 and 16)
      or (w.time_pref = 'evening' and extract(hour from p_starts_at at time zone 'Asia/Tokyo') >= 17)
    )
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    and not exists (
      select 1 from public.bookings b
      where b.customer_id = c.id and b.status = 'confirmed' and b.starts_at > now()
    )
    and not exists (
      select 1 from public.waitlist_notifications n where n.entry_id = w.id and n.starts_at = p_starts_at
    )
  order by w.created_at
  limit greatest(1, least(p_limit, 10))
$$;
revoke all on function public.waitlist_matches(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.waitlist_matches(uuid, timestamptz, integer) to service_role;

-- 空いた時間の記録（キャンセル・変更で空いたとき）。夜間に空いた分は翌日10時以降に案内する
create table if not exists public.waitlist_openings (
  id           uuid primary key default gen_random_uuid(),
  salon_id     uuid not null references public.salons (id) on delete cascade,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists waitlist_openings_pending_idx on public.waitlist_openings (created_at) where processed_at is null;
alter table public.waitlist_openings enable row level security;
drop policy if exists "waitlist_openings_select_own" on public.waitlist_openings;
create policy "waitlist_openings_select_own" on public.waitlist_openings
  for select to authenticated using (salon_id = (select public.current_salon_id()));
revoke insert, update, delete on public.waitlist_openings from anon, authenticated;
