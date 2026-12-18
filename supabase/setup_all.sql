-- =========================================================
-- リペアコール：データベースの初期設定（全部入り）
-- Supabase の SQL Editor に、このファイルの中身をすべて貼り付けて Run してください。
-- 新しいプロジェクトで1回だけ実行します（2回目はエラーになります）。
-- すでに一部を実行済みの場合は、supabase/migrations/ の未実行のファイルだけを順に実行してください。
-- このファイルは scripts/bundle-sql.mjs で自動生成しています。直接編集しないでください。
-- =========================================================

-- ---------------------------------------------------------
-- 20261110000000_init.sql
-- ---------------------------------------------------------
-- =========================================================
-- リペアコール 初期スキーマ
-- Supabase の SQL Editor に貼り付けて実行してください（1回だけ）。
-- =========================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------
-- salons（サロン）
-- ---------------------------------------------------------
create table public.salons (
  id                  uuid primary key default gen_random_uuid(),
  owner_user_id       uuid not null unique references auth.users (id) on delete cascade,
  name                text not null,
  line_channel_id     text,
  line_channel_secret text,          -- アプリ側で暗号化した値を保存する
  line_access_token   text,          -- アプリ側で暗号化した値を保存する
  default_repair_days integer not null default 21 check (default_repair_days between 7 and 90),
  liff_id             text,
  stripe_customer_id  text unique,
  subscription_status text not null default 'trialing'
    check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused')),
  trial_ends_at       timestamptz,
  referral_code       text unique,
  created_at          timestamptz not null default now()
);

-- ログイン中ユーザーのサロンID（RLSで使う）
create or replace function public.current_salon_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.salons where owner_user_id = (select auth.uid()) limit 1
$$;

-- ---------------------------------------------------------
-- admins（運営者）
-- ---------------------------------------------------------
create table public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
$$;

-- ---------------------------------------------------------
-- customers（お客さま）
-- ---------------------------------------------------------
create table public.customers (
  id                uuid primary key default gen_random_uuid(),
  salon_id          uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  name              text not null check (char_length(name) between 1 and 100),
  name_kana         text not null check (char_length(name_kana) between 1 and 100),
  phone             text,
  birthday          date,
  memo              text,
  allergy_note      text,
  patch_test_on     date,
  sensitive_consent boolean not null default false,
  line_user_id      text,
  line_blocked      boolean not null default false,
  repair_days       integer check (repair_days between 7 and 90),
  notify_opt_out    boolean not null default false,
  created_at        timestamptz not null default now(),
  unique (id, salon_id),
  unique (salon_id, line_user_id),
  -- 本人同意がない場合、要配慮情報（アレルギー・病歴）は保存できない
  constraint allergy_requires_consent check (allergy_note is null or sensitive_consent)
);
create index customers_salon_kana_idx on public.customers (salon_id, name_kana);

-- ---------------------------------------------------------
-- slots（空き枠）
-- ---------------------------------------------------------
create table public.slots (
  id         uuid primary key default gen_random_uuid(),
  salon_id   uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  is_booked  boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, salon_id),
  check (ends_at > starts_at)
);
create index slots_salon_starts_idx on public.slots (salon_id, starts_at);

-- ---------------------------------------------------------
-- visits（来店記録）
-- ---------------------------------------------------------
create table public.visits (
  id          uuid primary key default gen_random_uuid(),
  salon_id    uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  customer_id uuid not null,
  visited_at  date not null,
  menu        text,
  price       integer check (price >= 0),
  lash_design jsonb not null default '{}'::jsonb,
  note        text,
  booking_id  uuid,
  created_at  timestamptz not null default now(),
  unique (id, salon_id),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade
);
create index visits_customer_visited_idx on public.visits (customer_id, visited_at desc);
create index visits_salon_visited_idx on public.visits (salon_id, visited_at desc);

-- ---------------------------------------------------------
-- visit_photos（施術写真）
-- storage_path は「{salon_id}/{visit_id}/{ファイル名}」
-- ---------------------------------------------------------
create table public.visit_photos (
  id           uuid primary key default gen_random_uuid(),
  salon_id     uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  visit_id     uuid not null,
  storage_path text not null unique,
  created_at   timestamptz not null default now(),
  foreign key (visit_id, salon_id) references public.visits (id, salon_id) on delete cascade
);
create index visit_photos_visit_idx on public.visit_photos (visit_id);

-- ---------------------------------------------------------
-- reminders（リペア案内）
-- ---------------------------------------------------------
create table public.reminders (
  id             uuid primary key default gen_random_uuid(),
  salon_id       uuid not null references public.salons (id) on delete cascade,
  customer_id    uuid not null,
  cycle_visit_id uuid references public.visits (id) on delete set null,
  sent_at        timestamptz,
  status         text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  created_at     timestamptz not null default now(),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade,
  -- 同じ来店に対する案内は1回だけ
  unique (customer_id, cycle_visit_id)
);
create index reminders_salon_sent_idx on public.reminders (salon_id, sent_at);

-- ---------------------------------------------------------
-- bookings（予約）
-- ---------------------------------------------------------
create table public.bookings (
  id          uuid primary key default gen_random_uuid(),
  salon_id    uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  customer_id uuid not null,
  slot_id     uuid not null,
  status      text not null default 'confirmed' check (status in ('confirmed', 'canceled', 'completed', 'no_show')),
  source      text not null default 'direct' check (source in ('reminder', 'direct')),
  reminder_id uuid references public.reminders (id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade,
  foreign key (slot_id, salon_id) references public.slots (id, salon_id) on delete restrict
);
create index bookings_salon_created_idx on public.bookings (salon_id, created_at);
create index bookings_customer_idx on public.bookings (customer_id);
-- 1つの枠に有効な予約は1件だけ
create unique index bookings_one_active_per_slot on public.bookings (slot_id) where status <> 'canceled';

alter table public.visits
  add constraint visits_booking_fk foreign key (booking_id) references public.bookings (id) on delete set null;

-- ---------------------------------------------------------
-- link_tokens（LINE連携QR、ワンタイム）
-- ---------------------------------------------------------
create table public.link_tokens (
  id          uuid primary key default gen_random_uuid(),
  salon_id    uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  customer_id uuid not null,
  token       text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now(),
  foreign key (customer_id, salon_id) references public.customers (id, salon_id) on delete cascade
);

-- ---------------------------------------------------------
-- line_usage（月ごとのLINE送信数）month は 'YYYY-MM'
-- ---------------------------------------------------------
create table public.line_usage (
  salon_id   uuid not null references public.salons (id) on delete cascade,
  month      text not null check (month ~ '^\d{4}-\d{2}$'),
  push_count integer not null default 0,
  primary key (salon_id, month)
);

-- ---------------------------------------------------------
-- events（利用ログ）
-- ---------------------------------------------------------
create table public.events (
  id         bigint generated always as identity primary key,
  salon_id   uuid references public.salons (id) on delete cascade,
  type       text not null,
  props      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index events_salon_type_created_idx on public.events (salon_id, type, created_at desc);
create index events_type_created_idx on public.events (type, created_at desc);

-- ---------------------------------------------------------
-- customer_overview（一覧用：最終来店日・来店回数つき）
-- security_invoker なので RLS がそのまま効く
-- ---------------------------------------------------------
create view public.customer_overview
with (security_invoker = true) as
select
  c.*,
  v.last_visited_at,
  coalesce(v.visit_count, 0) as visit_count
from public.customers c
left join lateral (
  select max(visited_at) as last_visited_at, count(*)::int as visit_count
  from public.visits
  where customer_id = c.id
) v on true;

-- =========================================================
-- 権限（GRANT）
-- 未ログイン（anon）には何も許可しない。
-- =========================================================
revoke all on all tables in schema public from anon;
revoke all on function public.current_salon_id() from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.current_salon_id() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- salons：暗号化トークンや請求情報はブラウザから読めない／書けない
revoke all on public.salons from authenticated;
grant select (id, owner_user_id, name, line_channel_id, default_repair_days, liff_id,
              subscription_status, trial_ends_at, referral_code, created_at)
  on public.salons to authenticated;
grant update (name, default_repair_days) on public.salons to authenticated;

-- customers：LINE連携の項目はサーバー（service role）だけが書く
revoke all on public.customers from authenticated;
grant select, delete on public.customers to authenticated;
grant insert (name, name_kana, phone, birthday, memo, allergy_note, patch_test_on,
              sensitive_consent, repair_days, notify_opt_out)
  on public.customers to authenticated;
grant update (name, name_kana, phone, birthday, memo, allergy_note, patch_test_on,
              sensitive_consent, repair_days, notify_opt_out)
  on public.customers to authenticated;

revoke all on public.admins from authenticated;
revoke all on public.reminders, public.line_usage from authenticated;
grant select on public.reminders, public.line_usage to authenticated;
revoke all on public.events from authenticated;
grant select, insert on public.events to authenticated;
grant select on public.customer_overview to authenticated;

-- =========================================================
-- Row Level Security：サロンは自分の salon_id の行だけ
-- =========================================================
alter table public.salons       enable row level security;
alter table public.admins       enable row level security;
alter table public.customers    enable row level security;
alter table public.slots        enable row level security;
alter table public.visits       enable row level security;
alter table public.visit_photos enable row level security;
alter table public.reminders    enable row level security;
alter table public.bookings     enable row level security;
alter table public.link_tokens  enable row level security;
alter table public.line_usage   enable row level security;
alter table public.events       enable row level security;

-- salons
create policy "salons_select_own" on public.salons
  for select to authenticated using (owner_user_id = (select auth.uid()));
create policy "salons_update_own" on public.salons
  for update to authenticated
  using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));

-- admins：ポリシーなし（service role からのみ参照）

-- 共通：salon_id が自分のサロンの行だけ（全操作）
do $$
declare t text;
begin
  foreach t in array array['customers', 'slots', 'visits', 'visit_photos', 'bookings', 'link_tokens']
  loop
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (salon_id = (select public.current_salon_id()))
         with check (salon_id = (select public.current_salon_id()))',
      t || '_own_salon', t);
  end loop;
end $$;

-- 読み取りだけ（書き込みは Cron / Webhook が service role で行う）
create policy "reminders_select_own" on public.reminders
  for select to authenticated using (salon_id = (select public.current_salon_id()));
create policy "line_usage_select_own" on public.line_usage
  for select to authenticated using (salon_id = (select public.current_salon_id()));

-- events：自分のサロンの分だけ読める・書ける
create policy "events_select_own" on public.events
  for select to authenticated using (salon_id = (select public.current_salon_id()));
create policy "events_insert_own" on public.events
  for insert to authenticated with check (salon_id = (select public.current_salon_id()));

-- =========================================================
-- Storage：施術写真（非公開バケット）
-- パスの先頭フォルダが自分の salon_id のファイルだけ操作できる
-- =========================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-photos', 'visit-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "visit_photos_storage_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text);
create policy "visit_photos_storage_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text);
create policy "visit_photos_storage_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text);
create policy "visit_photos_storage_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text);

-- ---------------------------------------------------------
-- 20261117000000_week2_line.sql
-- ---------------------------------------------------------
-- =========================================================
-- 2週目：LINE接続・予約
-- 1つ目のSQL（20261110000000_init.sql）の実行後に、SQL Editor で1回だけ実行してください。
-- =========================================================

-- LINE公式アカウントの情報（接続テスト時に LINE から取得して保存）
alter table public.salons
  add column if not exists line_basic_id     text,   -- 例：@123abcde（友だち追加リンク用）
  add column if not exists line_bot_name     text,
  add column if not exists line_connected_at timestamptz;

grant select (line_basic_id, line_bot_name, line_connected_at) on public.salons to authenticated;

-- 予約一覧・空き枠の検索用
create index if not exists bookings_salon_status_idx on public.bookings (salon_id, status);
create index if not exists slots_salon_open_idx on public.slots (salon_id, starts_at) where not is_booked;

-- 予約の取り消し：予約を canceled にし、枠を空きに戻す（同じトランザクションで）
create or replace function public.cancel_booking(p_booking_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare v_slot uuid;
begin
  update public.bookings
     set status = 'canceled'
   where id = p_booking_id and status = 'confirmed'
  returning slot_id into v_slot;

  if v_slot is null then
    raise exception 'booking not found or not cancelable';
  end if;

  update public.slots set is_booked = false where id = v_slot;
end;
$$;

revoke all on function public.cancel_booking(uuid) from public, anon;
grant execute on function public.cancel_booking(uuid) to authenticated;

-- お客さま（LIFF）からの予約：枠を確保して予約を作る（service role から呼ぶ）
-- 枠がすでに埋まっている／過去の場合は null を返す
create or replace function public.book_slot(
  p_salon_id uuid,
  p_customer_id uuid,
  p_slot_id uuid,
  p_source text,
  p_reminder_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare v_booking uuid;
begin
  update public.slots
     set is_booked = true
   where id = p_slot_id
     and salon_id = p_salon_id
     and not is_booked
     and starts_at > now();
  if not found then
    return null;
  end if;

  insert into public.bookings (salon_id, customer_id, slot_id, status, source, reminder_id)
  values (p_salon_id, p_customer_id, p_slot_id, 'confirmed', p_source, p_reminder_id)
  returning id into v_booking;

  return v_booking;
end;
$$;

revoke all on function public.book_slot(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.book_slot(uuid, uuid, uuid, text, uuid) to service_role;

-- ---------------------------------------------------------
-- 20261124000000_week3_reminders_billing.sql
-- ---------------------------------------------------------
-- =========================================================
-- 3週目：リペア案内・月次レポート・Stripe
-- 2つ目のSQLの実行後に、SQL Editor で1回だけ実行してください。
-- =========================================================

-- ---------------------------------------------------------
-- salons に請求・紹介・案内文の列を追加
-- ---------------------------------------------------------
alter table public.salons
  add column if not exists stripe_subscription_id text unique,
  add column if not exists plan                   text check (plan in ('monthly', 'yearly')),
  add column if not exists referred_by_salon_id   uuid references public.salons (id) on delete set null,
  add column if not exists referral_rewarded_at   timestamptz,
  add column if not exists acquisition            jsonb not null default '{}'::jsonb,  -- 申込経路（紹介コード・UTM）
  add column if not exists reminder_template      text check (char_length(reminder_template) <= 300);

grant select (plan, reminder_template, stripe_subscription_id) on public.salons to authenticated;
grant update (reminder_template) on public.salons to authenticated;

-- 処理済みの Stripe Webhook（同じイベントを二重に処理しない）
create table if not exists public.stripe_events (
  id          text primary key,
  type        text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from anon, authenticated;

-- ---------------------------------------------------------
-- 読み取り専用モード：支払いが無効なサロンは書き込めない
-- trialing / active / past_due（支払いの再試行中）は書き込み可
-- ---------------------------------------------------------
create or replace function public.salon_writable()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.salons
    where owner_user_id = (select auth.uid())
      and subscription_status in ('trialing', 'active', 'past_due')
  )
$$;
revoke all on function public.salon_writable() from public, anon;
grant execute on function public.salon_writable() to authenticated;

-- 1週目の「全操作」ポリシーを、読み取り（いつでも可）と書き込み（支払い有効時のみ）に分ける
do $$
declare t text;
begin
  foreach t in array array['customers', 'slots', 'visits', 'visit_photos', 'bookings', 'link_tokens']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_own_salon', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (salon_id = (select public.current_salon_id()))',
      t || '_select_own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))',
      t || '_insert_writable', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))
         with check (salon_id = (select public.current_salon_id()))',
      t || '_update_writable', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))',
      t || '_delete_writable', t);
  end loop;
end $$;

drop policy if exists "salons_update_own" on public.salons;
create policy "salons_update_own" on public.salons
  for update to authenticated
  using (owner_user_id = (select auth.uid()) and (select public.salon_writable()))
  with check (owner_user_id = (select auth.uid()));

drop policy if exists "visit_photos_storage_insert" on storage.objects;
drop policy if exists "visit_photos_storage_update" on storage.objects;
drop policy if exists "visit_photos_storage_delete" on storage.objects;
create policy "visit_photos_storage_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text and (select public.salon_writable()));
create policy "visit_photos_storage_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text and (select public.salon_writable()));
create policy "visit_photos_storage_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'visit-photos' and (storage.foldername(name))[1] = (select public.current_salon_id())::text and (select public.salon_writable()));

-- ---------------------------------------------------------
-- リペア案内の対象者（毎朝の Cron が service role で呼ぶ）
-- 1. 最新の来店日 + リペア日数 <= 今日（日本時間）
-- 2. 今日以降の予約がない
-- 3. その最新来店に対する案内をまだ送っていない
-- 4. LINE連携済み・ブロックされていない・案内オフでない
-- ＋ サロンの支払いが有効で、LINE接続とLIFFの設定が済んでいる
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
    and s.liff_id is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and l.visited_at + coalesce(c.repair_days, s.default_repair_days) <= p_today
    and not exists (
      select 1
      from public.bookings b
      join public.slots sl on sl.id = b.slot_id
      where b.customer_id = c.id
        and b.status = 'confirmed'
        and sl.starts_at >= (p_today::timestamp at time zone 'Asia/Tokyo')
    )
    and not exists (
      select 1 from public.reminders r
      where r.customer_id = c.id and r.cycle_visit_id = l.visit_id
    )
  order by c.salon_id, l.visited_at
$$;
revoke all on function public.due_reminders(date) from public, anon, authenticated;
grant execute on function public.due_reminders(date) to service_role;

-- LINE送信数を1増やして、増やした後の値を返す
create or replace function public.increment_line_usage(p_salon_id uuid, p_month text)
returns integer
language sql
security invoker
set search_path = ''
as $$
  insert into public.line_usage (salon_id, month, push_count)
  values (p_salon_id, p_month, 1)
  on conflict (salon_id, month) do update set push_count = public.line_usage.push_count + 1
  returning push_count
$$;
revoke all on function public.increment_line_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.increment_line_usage(uuid, text) to service_role;

-- ---------------------------------------------------------
-- 20261201000000_week4_admin.sql
-- ---------------------------------------------------------
-- =========================================================
-- 4週目：運営者の管理画面・ベータ招待・利用状況・写真の掃除
-- 3つ目のSQLの実行後に、SQL Editor で1回だけ実行してください。
-- =========================================================

-- サロンが画面を使った日（1日1行）。「直近7日に使った店舗」「7日ログインなし」の判定に使う
create table if not exists public.salon_activity (
  salon_id uuid not null references public.salons (id) on delete cascade,
  day      date not null,
  primary key (salon_id, day)
);
alter table public.salon_activity enable row level security;
revoke all on public.salon_activity from anon, authenticated;
grant select, insert on public.salon_activity to authenticated;
create policy "salon_activity_select_own" on public.salon_activity
  for select to authenticated using (salon_id = (select public.current_salon_id()));
create policy "salon_activity_insert_own" on public.salon_activity
  for insert to authenticated with check (salon_id = (select public.current_salon_id()));

-- ベータ用の招待コード（運営者が管理画面で作る）
create table if not exists public.beta_invites (
  code        text primary key check (code ~ '^[A-Z0-9]{6,20}$'),
  trial_days  integer not null default 30 check (trial_days between 1 and 730),
  max_uses    integer not null default 1 check (max_uses between 1 and 1000),
  used_count  integer not null default 0,
  note        text,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.beta_invites enable row level security;
revoke all on public.beta_invites from anon, authenticated;

alter table public.salons add column if not exists beta_invite_code text references public.beta_invites (code) on delete set null;

-- 招待コードの使用回数を1増やす（上限を超えない）
create or replace function public.use_beta_invite(p_code text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with u as (
    update public.beta_invites
       set used_count = used_count + 1
     where code = p_code and used_count < max_uses
    returning 1
  )
  select exists (select 1 from u)
$$;
revoke all on function public.use_beta_invite(text) from public, anon, authenticated;
grant execute on function public.use_beta_invite(text) to service_role;

-- 来店記録として保存されなかった写真ファイル（1日以上前）を探す
create or replace function public.orphan_visit_photos(p_limit integer default 500)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'visit-photos'
    and o.created_at < now() - interval '1 day'
    and not exists (select 1 from public.visit_photos p where p.storage_path = o.name)
  limit p_limit
$$;
revoke all on function public.orphan_visit_photos(integer) from public, anon, authenticated;
grant execute on function public.orphan_visit_photos(integer) to service_role;

create index if not exists events_created_idx on public.events (created_at desc);

-- ---------------------------------------------------------
-- 20261208000000_line_without_liff_and_salon_bookings.sql
-- ---------------------------------------------------------
-- =========================================================
-- LIFFなしのLINE連携 ＋ サロン側からの予約登録
-- 4つ目のSQLの実行後に、SQL Editor で1回だけ実行してください。
-- =========================================================

-- ---------------------------------------------------------
-- salons：LINEの応答設定の確認用
-- ---------------------------------------------------------
alter table public.salons
  add column if not exists line_test_code           text,         -- 初期設定で送ってもらう確認コード
  add column if not exists line_webhook_verified_at timestamptz;  -- 確認コードを Webhook で受け取れた日時

grant select (line_test_code, line_webhook_verified_at) on public.salons to authenticated;

-- すでにLINE接続済みのサロンにも確認コードを用意する
update public.salons
   set line_test_code = 'RC' || upper(substr(md5(gen_random_uuid()::text), 1, 6))
 where line_test_code is null and line_access_token is not null;

-- ---------------------------------------------------------
-- bookings：日時を予約自体に持たせ、空き枠は任意にする
-- ---------------------------------------------------------
alter table public.bookings
  add column if not exists starts_at timestamptz,
  add column if not exists ends_at   timestamptz,
  add column if not exists channel   text not null default 'line',
  add column if not exists note      text;

update public.bookings b
   set starts_at = s.starts_at, ends_at = s.ends_at
  from public.slots s
 where s.id = b.slot_id and b.starts_at is null;

alter table public.bookings
  alter column starts_at set not null,
  alter column ends_at set not null,
  alter column slot_id drop not null;

alter table public.bookings drop constraint if exists bookings_channel_check;
alter table public.bookings add constraint bookings_channel_check check (channel in ('line', 'phone', 'hotpepper', 'other'));
alter table public.bookings drop constraint if exists bookings_time_check;
alter table public.bookings add constraint bookings_time_check check (ends_at > starts_at);
alter table public.bookings drop constraint if exists bookings_note_check;
alter table public.bookings add constraint bookings_note_check check (char_length(note) <= 500);

create index if not exists bookings_salon_starts_idx on public.bookings (salon_id, starts_at);
create index if not exists bookings_customer_starts_idx on public.bookings (customer_id, starts_at);

-- ---------------------------------------------------------
-- 案内からの予約かどうか（送信後14日以内の案内があればその id）
-- ---------------------------------------------------------
create or replace function public.recent_reminder_for(p_customer_id uuid)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select r.id from public.reminders r
  where r.customer_id = p_customer_id
    and r.status = 'sent'
    and r.sent_at >= now() - interval '14 days'
  order by r.sent_at desc
  limit 1
$$;
grant execute on function public.recent_reminder_for(uuid) to authenticated, service_role;

-- 予約の時間と重なる空き枠を「予約済み」にする
create or replace function public.occupy_slots(p_salon_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns uuid  -- 最初に埋めた枠（なければ null）
language sql
security invoker
set search_path = ''
as $$
  with u as (
    update public.slots
       set is_booked = true
     where salon_id = p_salon_id
       and not is_booked
       and starts_at < p_ends_at
       and ends_at > p_starts_at
    returning id, starts_at
  )
  select id from u order by starts_at limit 1
$$;
grant execute on function public.occupy_slots(uuid, timestamptz, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------
-- サロンが予約を登録する（電話・ホットペッパーなど）
-- RLS が効くので、自分のサロン・支払い有効時だけ成功する
-- ---------------------------------------------------------
create or replace function public.salon_create_booking(
  p_customer_id uuid,
  p_starts_at   timestamptz,
  p_ends_at     timestamptz,
  p_channel     text,
  p_note        text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_salon    uuid := public.current_salon_id();
  v_reminder uuid := public.recent_reminder_for(p_customer_id);
  v_slot     uuid;
  v_booking  uuid;
begin
  if v_salon is null then
    raise exception 'no salon';
  end if;
  v_slot := public.occupy_slots(v_salon, p_starts_at, p_ends_at);

  insert into public.bookings (salon_id, customer_id, slot_id, starts_at, ends_at, status, source, reminder_id, channel, note)
  values (v_salon, p_customer_id, v_slot, p_starts_at, p_ends_at, 'confirmed',
          case when v_reminder is null then 'direct' else 'reminder' end, v_reminder, p_channel, p_note)
  returning id into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.salon_create_booking(uuid, timestamptz, timestamptz, text, text) from public, anon;
grant execute on function public.salon_create_booking(uuid, timestamptz, timestamptz, text, text) to authenticated;

-- ---------------------------------------------------------
-- お客さま（専用URL）からの予約：日時を予約にも保存する
-- ---------------------------------------------------------
create or replace function public.book_slot(
  p_salon_id uuid,
  p_customer_id uuid,
  p_slot_id uuid,
  p_source text,
  p_reminder_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_booking uuid;
  v_start timestamptz;
  v_end timestamptz;
begin
  update public.slots
     set is_booked = true
   where id = p_slot_id
     and salon_id = p_salon_id
     and not is_booked
     and starts_at > now()
  returning starts_at, ends_at into v_start, v_end;
  if not found then
    return null;
  end if;

  insert into public.bookings (salon_id, customer_id, slot_id, starts_at, ends_at, status, source, reminder_id, channel)
  values (p_salon_id, p_customer_id, p_slot_id, v_start, v_end, 'confirmed', p_source, p_reminder_id, 'line')
  returning id into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.book_slot(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.book_slot(uuid, uuid, uuid, text, uuid) to service_role;

-- ---------------------------------------------------------
-- 予約の取り消し：重なっていた空き枠を、ほかの予約がなければ空きに戻す
-- ---------------------------------------------------------
create or replace function public.cancel_booking(p_booking_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_salon uuid;
  v_start timestamptz;
  v_end   timestamptz;
begin
  update public.bookings
     set status = 'canceled'
   where id = p_booking_id and status = 'confirmed'
  returning salon_id, starts_at, ends_at into v_salon, v_start, v_end;

  if not found then
    raise exception 'booking not found or not cancelable';
  end if;

  update public.slots s
     set is_booked = false
   where s.salon_id = v_salon
     and s.is_booked
     and s.starts_at < v_end
     and s.ends_at > v_start
     and not exists (
       select 1 from public.bookings b
       where b.salon_id = v_salon
         and b.status in ('confirmed', 'completed')
         and b.starts_at < s.ends_at
         and b.ends_at > s.starts_at
     );
end;
$$;

-- ---------------------------------------------------------
-- リペア案内の対象者：予約の日時で「今日以降の予約あり」を判定、LIFF は不要に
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
