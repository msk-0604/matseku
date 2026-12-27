-- =========================================================
-- 予約の前日リマインド（LINE）
-- 既存のデータは変更しません（列とテーブルの追加だけ）。初期値は「送らない」。
-- =========================================================

alter table public.salons
  add column if not exists booking_reminder_enabled boolean not null default false,
  -- 前日の何時に送るか（日本時間。お客さまが変更・キャンセルできる締切の前日20時より前）
  add column if not exists booking_reminder_hour integer not null default 18 check (booking_reminder_hour between 10 and 19),
  add column if not exists booking_reminder_template text check (char_length(booking_reminder_template) <= 300);

-- サロン自身が読み書きできる列（ほかの列の権限は変えない）
grant select (booking_reminder_enabled, booking_reminder_hour, booking_reminder_template) on public.salons to authenticated;
grant update (booking_reminder_enabled, booking_reminder_hour, booking_reminder_template) on public.salons to authenticated;

-- 送ったリマインドの記録。同じ予約の同じ日時には1回だけ（日時を変えたら、新しい日時でもう一度送れる）
create table if not exists public.booking_reminders (
  id          uuid primary key default gen_random_uuid(),
  salon_id    uuid not null references public.salons (id) on delete cascade,
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  customer_id uuid not null,
  starts_at   timestamptz not null,
  status      text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  sent_at     timestamptz,
  last_error  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade,
  unique (booking_id, starts_at)
);
create index if not exists booking_reminders_salon_sent_idx on public.booking_reminders (salon_id, sent_at);

alter table public.booking_reminders enable row level security;
-- 読み取りだけ（書き込みは自動処理が service role で行う）
drop policy if exists "booking_reminders_select_own" on public.booking_reminders;
create policy "booking_reminders_select_own" on public.booking_reminders
  for select to authenticated using (salon_id = (select public.current_salon_id()));
revoke insert, update, delete on public.booking_reminders from anon, authenticated;

-- 今送るべき前日リマインド：明日（日本時間）の有効な予約で、店舗の送信時刻を過ぎていて、まだ送っていないもの
create or replace function public.due_booking_reminders(p_now timestamptz)
returns table (
  salon_id      uuid,
  booking_id    uuid,
  customer_id   uuid,
  customer_name text,
  line_user_id  text,
  starts_at     timestamptz,
  ends_at       timestamptz,
  menu_name     text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.salon_id, b.id, c.id, c.name, c.line_user_id, b.starts_at, b.ends_at, m.name
  from public.bookings b
  join public.customers c on c.id = b.customer_id
  join public.salons s on s.id = b.salon_id
  left join public.menus m on m.id = b.menu_id
  where b.status = 'confirmed'
    and (b.starts_at at time zone 'Asia/Tokyo')::date = (p_now at time zone 'Asia/Tokyo')::date + 1
    and s.booking_reminder_enabled
    and extract(hour from (p_now at time zone 'Asia/Tokyo')) >= s.booking_reminder_hour
    and extract(hour from (p_now at time zone 'Asia/Tokyo')) < 20
    and public.salon_status_active(s.subscription_status, s.beta_ends_at)
    and s.line_access_token is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    -- 送った記録があれば送らない。ただし「送信中」のまま30分以上たったもの（処理の途中で止まった）は、
    -- 同じ再送キーで送り直す（LINE 側で二重送信にならない。再送キーの有効期限24時間より前に限る）
    and not exists (
      select 1 from public.booking_reminders r
      where r.booking_id = b.id and r.starts_at = b.starts_at
        and not (r.status = 'pending' and r.created_at < p_now - interval '30 minutes' and r.created_at > p_now - interval '23 hours')
    )
  order by b.salon_id, b.starts_at
$$;
revoke all on function public.due_booking_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.due_booking_reminders(timestamptz) to service_role;
