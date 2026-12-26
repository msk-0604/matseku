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

-- ---------------------------------------------------------
-- 20261218000000_staff_menus_no_double_booking.sql
-- ---------------------------------------------------------
-- =========================================================
-- P0-1：二重予約の防止・スタッフ・メニュー・営業時間・臨時休業
-- 5つ目のSQLの実行後に、SQL Editor で1回だけ実行してください。
-- 既存のデータは削除しません。
-- 既存の予約どうしがすでに重なっている場合は、途中で止まって内容を表示します
-- （その場合は片方を取り消してから、もう一度実行してください）。
-- =========================================================

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------
-- staff（スタッフ）：全店舗に「オーナー」を1人用意する
-- ---------------------------------------------------------
create table if not exists public.staff (
  id         uuid primary key default gen_random_uuid(),
  salon_id   uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 50),
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, salon_id)
);
create index if not exists staff_salon_idx on public.staff (salon_id, sort_order);

insert into public.staff (salon_id, name)
select s.id, 'オーナー' from public.salons s
where not exists (select 1 from public.staff t where t.salon_id = s.id);

-- 店舗のいつもの担当（並び順が先頭の有効なスタッフ）
create or replace function public.default_staff_id(p_salon_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.staff
  where salon_id = p_salon_id and is_active
  order by sort_order, created_at
  limit 1
$$;
revoke all on function public.default_staff_id(uuid) from public, anon;
grant execute on function public.default_staff_id(uuid) to authenticated, service_role;

-- 新しい店舗ができたら「オーナー」を自動で作る
create or replace function public.salons_create_owner_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.staff (salon_id, name) values (new.id, 'オーナー');
  return new;
end;
$$;
drop trigger if exists salons_create_owner_staff on public.salons;
create trigger salons_create_owner_staff after insert on public.salons
  for each row execute function public.salons_create_owner_staff();

-- ---------------------------------------------------------
-- menus（施術メニュー）：施術時間とリペア周期の初期値
-- ---------------------------------------------------------
create table if not exists public.menus (
  id           uuid primary key default gen_random_uuid(),
  salon_id     uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 50),
  duration_min integer not null default 90 check (duration_min between 15 and 480),
  price        integer check (price between 0 and 1000000),
  repair_days  integer check (repair_days between 7 and 90),
  is_active    boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  unique (id, salon_id)
);
create index if not exists menus_salon_idx on public.menus (salon_id, sort_order);

-- ---------------------------------------------------------
-- 営業時間（曜日ごと。行がない曜日は定休日）と休憩
-- ---------------------------------------------------------
create table if not exists public.business_hours (
  salon_id    uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),  -- 0=日曜
  opens_at    time not null,
  closes_at   time not null,
  break_start time,
  break_end   time,
  primary key (salon_id, weekday),
  check (closes_at > opens_at),
  check ((break_start is null) = (break_end is null)),
  check (break_end is null or (break_end > break_start and break_start >= opens_at and break_end <= closes_at))
);

-- 臨時休業・休憩（staff_id が空なら店舗全体）
create table if not exists public.closures (
  id         uuid primary key default gen_random_uuid(),
  salon_id   uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  staff_id   uuid,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  reason     text check (char_length(reason) <= 100),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (staff_id, salon_id) references public.staff (id, salon_id) on delete cascade
);
create index if not exists closures_salon_starts_idx on public.closures (salon_id, starts_at);

-- 予約の受付締切（開始の何分前まで受け付けるか）
alter table public.salons
  add column if not exists booking_lead_minutes integer not null default 120 check (booking_lead_minutes between 0 and 10080);
grant select (booking_lead_minutes) on public.salons to authenticated;
grant update (booking_lead_minutes) on public.salons to authenticated;

-- ---------------------------------------------------------
-- slots / bookings にスタッフ、bookings にメニュー
-- ---------------------------------------------------------
alter table public.slots add column if not exists staff_id uuid;
update public.slots set staff_id = public.default_staff_id(salon_id) where staff_id is null;
alter table public.slots alter column staff_id set not null;
alter table public.slots drop constraint if exists slots_staff_fk;
alter table public.slots add constraint slots_staff_fk
  foreign key (staff_id, salon_id) references public.staff (id, salon_id) on delete cascade;

alter table public.bookings
  add column if not exists staff_id uuid,
  add column if not exists menu_id  uuid;
update public.bookings set staff_id = public.default_staff_id(salon_id) where staff_id is null;
alter table public.bookings alter column staff_id set not null;
alter table public.bookings drop constraint if exists bookings_staff_fk;
alter table public.bookings add constraint bookings_staff_fk
  foreign key (staff_id, salon_id) references public.staff (id, salon_id) on delete restrict;
alter table public.bookings drop constraint if exists bookings_menu_fk;
alter table public.bookings add constraint bookings_menu_fk
  foreign key (menu_id, salon_id) references public.menus (id, salon_id) on delete set null (menu_id);

-- スタッフを指定しなければ、いつもの担当にする
create or replace function public.fill_default_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.staff_id is null then
    new.staff_id := public.default_staff_id(new.salon_id);
  end if;
  return new;
end;
$$;
drop trigger if exists slots_fill_staff on public.slots;
create trigger slots_fill_staff before insert on public.slots
  for each row execute function public.fill_default_staff();
drop trigger if exists bookings_fill_staff on public.bookings;
create trigger bookings_fill_staff before insert on public.bookings
  for each row execute function public.fill_default_staff();

-- ---------------------------------------------------------
-- 二重予約の防止：同じスタッフの有効な予約は、時間が重なってはいけない
-- ---------------------------------------------------------
do $$
declare
  v_list text;
begin
  select string_agg(format('%s〜%s と %s〜%s',
           to_char(a.starts_at at time zone 'Asia/Tokyo', 'MM/DD HH24:MI'),
           to_char(a.ends_at   at time zone 'Asia/Tokyo', 'HH24:MI'),
           to_char(b.starts_at at time zone 'Asia/Tokyo', 'MM/DD HH24:MI'),
           to_char(b.ends_at   at time zone 'Asia/Tokyo', 'HH24:MI')), '、')
    into v_list
    from public.bookings a
    join public.bookings b
      on a.id < b.id
     and a.staff_id = b.staff_id
     and a.status in ('confirmed', 'completed')
     and b.status in ('confirmed', 'completed')
     and a.starts_at < b.ends_at
     and b.starts_at < a.ends_at;
  if v_list is not null then
    raise exception '重なっている予約があります：%。どちらかを取り消してから、もう一度実行してください', v_list;
  end if;
end $$;

alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (staff_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
  where (status in ('confirmed', 'completed'));

-- ---------------------------------------------------------
-- 空き枠の「予約済み」は、予約から自動で計算する
-- ---------------------------------------------------------
create or replace function public.sync_slots(p_staff_id uuid, p_from timestamptz, p_to timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.slots s
     set is_booked = exists (
       select 1 from public.bookings b
       where b.staff_id = s.staff_id
         and b.status in ('confirmed', 'completed')
         and b.starts_at < s.ends_at
         and b.ends_at > s.starts_at
     )
   where s.staff_id = p_staff_id
     and s.starts_at < p_to
     and s.ends_at > p_from
$$;
revoke all on function public.sync_slots(uuid, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.bookings_sync_slots()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.sync_slots(old.staff_id, old.starts_at, old.ends_at);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.sync_slots(new.staff_id, new.starts_at, new.ends_at);
  end if;
  return null;
end;
$$;
drop trigger if exists bookings_sync_slots on public.bookings;
create trigger bookings_sync_slots after insert or update or delete on public.bookings
  for each row execute function public.bookings_sync_slots();

create or replace function public.slots_set_booked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.is_booked := exists (
    select 1 from public.bookings b
    where b.staff_id = new.staff_id
      and b.status in ('confirmed', 'completed')
      and b.starts_at < new.ends_at
      and b.ends_at > new.starts_at
  );
  return new;
end;
$$;
drop trigger if exists slots_set_booked on public.slots;
create trigger slots_set_booked before insert or update of starts_at, ends_at, staff_id, is_booked on public.slots
  for each row execute function public.slots_set_booked();

-- 既存の空き枠も計算し直す
update public.slots set is_booked = is_booked;

-- ---------------------------------------------------------
-- 臨時休業・休憩と重なるか
-- ---------------------------------------------------------
create or replace function public.in_closure(p_salon_id uuid, p_staff_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.closures c
    where c.salon_id = p_salon_id
      and (c.staff_id is null or c.staff_id = p_staff_id)
      and c.starts_at < p_ends_at
      and c.ends_at > p_starts_at
  )
$$;
grant execute on function public.in_closure(uuid, uuid, timestamptz, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------
-- 予約の作成・変更・取り消し（二重予約は制約が防ぐ）
-- ---------------------------------------------------------
drop function if exists public.occupy_slots(uuid, timestamptz, timestamptz);
drop function if exists public.salon_create_booking(uuid, timestamptz, timestamptz, text, text);

-- サロンが予約を登録する（電話・ホットペッパーなど）。重なるとエラー（23P01）
create or replace function public.salon_create_booking(
  p_customer_id uuid,
  p_starts_at   timestamptz,
  p_ends_at     timestamptz,
  p_channel     text,
  p_note        text,
  p_staff_id    uuid default null,
  p_menu_id     uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_salon    uuid := public.current_salon_id();
  v_reminder uuid := public.recent_reminder_for(p_customer_id);
  v_booking  uuid;
begin
  if v_salon is null then
    raise exception 'no salon';
  end if;
  insert into public.bookings (salon_id, customer_id, staff_id, menu_id, starts_at, ends_at, status, source, reminder_id, channel, note)
  values (v_salon, p_customer_id, coalesce(p_staff_id, public.default_staff_id(v_salon)), p_menu_id, p_starts_at, p_ends_at, 'confirmed',
          case when v_reminder is null then 'direct' else 'reminder' end, v_reminder, p_channel, p_note)
  returning id into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.salon_create_booking(uuid, timestamptz, timestamptz, text, text, uuid, uuid) from public, anon;
grant execute on function public.salon_create_booking(uuid, timestamptz, timestamptz, text, text, uuid, uuid) to authenticated;

-- サロンが予約を変更する。重なるとエラー（23P01）
create or replace function public.salon_update_booking(
  p_booking_id uuid,
  p_starts_at  timestamptz,
  p_ends_at    timestamptz,
  p_staff_id   uuid,
  p_menu_id    uuid,
  p_channel    text,
  p_note       text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.bookings
     set starts_at = p_starts_at,
         ends_at   = p_ends_at,
         staff_id  = p_staff_id,
         menu_id   = p_menu_id,
         channel   = p_channel,
         note      = p_note,
         slot_id   = null
   where id = p_booking_id and status = 'confirmed';
  if not found then
    raise exception 'booking not found or not editable';
  end if;
end;
$$;
revoke all on function public.salon_update_booking(uuid, timestamptz, timestamptz, uuid, uuid, text, text) from public, anon;
grant execute on function public.salon_update_booking(uuid, timestamptz, timestamptz, uuid, uuid, text, text) to authenticated;

-- 取り消し（空き枠はトリガーが自動で空きに戻す）
create or replace function public.cancel_booking(p_booking_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.bookings set status = 'canceled'
   where id = p_booking_id and status = 'confirmed';
  if not found then
    raise exception 'booking not found or not cancelable';
  end if;
end;
$$;

-- お客さま（専用URL）からの予約。埋まっている・締切後・休業中なら null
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
  v_slot    public.slots%rowtype;
  v_lead    integer;
  v_booking uuid;
begin
  select booking_lead_minutes into v_lead from public.salons where id = p_salon_id;

  select * into v_slot from public.slots
   where id = p_slot_id and salon_id = p_salon_id
   for update;
  if not found or v_slot.is_booked or v_slot.starts_at <= now() + make_interval(mins => coalesce(v_lead, 0)) then
    return null;
  end if;
  if public.in_closure(p_salon_id, v_slot.staff_id, v_slot.starts_at, v_slot.ends_at) then
    return null;
  end if;

  begin
    insert into public.bookings (salon_id, customer_id, slot_id, staff_id, starts_at, ends_at, status, source, reminder_id, channel)
    values (p_salon_id, p_customer_id, p_slot_id, v_slot.staff_id, v_slot.starts_at, v_slot.ends_at, 'confirmed', p_source, p_reminder_id, 'line')
    returning id into v_booking;
  exception when exclusion_violation or unique_violation then
    return null;
  end;
  return v_booking;
end;
$$;
revoke all on function public.book_slot(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.book_slot(uuid, uuid, uuid, text, uuid) to service_role;

-- ---------------------------------------------------------
-- RLS（読み取りはいつでも、書き込みは支払い有効時のみ）
-- ---------------------------------------------------------
alter table public.staff          enable row level security;
alter table public.menus          enable row level security;
alter table public.business_hours enable row level security;
alter table public.closures       enable row level security;
revoke all on public.staff, public.menus, public.business_hours, public.closures from anon;

do $$
declare t text;
begin
  foreach t in array array['staff', 'menus', 'business_hours', 'closures']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_writable', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_writable', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_writable', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (salon_id = (select public.current_salon_id()))', t || '_select_own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))', t || '_insert_writable', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))
         with check (salon_id = (select public.current_salon_id()))', t || '_update_writable', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (salon_id = (select public.current_salon_id()) and (select public.salon_writable()))', t || '_delete_writable', t);
  end loop;
end $$;

-- ---------------------------------------------------------
-- 20261220000000_notify_consent_limits.sql
-- ---------------------------------------------------------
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

-- ---------------------------------------------------------
-- 20261221000000_beta_feedback.sql
-- ---------------------------------------------------------
-- =========================================================
-- P0-3：カード不要のベータ制度・フィードバック
-- 既存のデータは削除しません。
-- =========================================================

-- ---------------------------------------------------------
-- salons：ベータ（カード不要・自動課金なし）
--   subscription_status = 'beta'         … ベータ期間中（beta_ends_at まで書き込み・自動案内OK）
--   subscription_status = 'beta_expired' … ベータ終了・有料未移行（読み取り専用・自動案内停止）
-- ---------------------------------------------------------
alter table public.salons drop constraint if exists salons_subscription_status_check;
alter table public.salons add constraint salons_subscription_status_check
  check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused', 'beta', 'beta_expired'));

alter table public.salons
  add column if not exists beta_started_at  timestamptz,
  add column if not exists beta_ends_at     timestamptz,
  add column if not exists data_retain_until timestamptz;  -- 有料に移行しなかった場合のデータ保持期限（読み取り専用のまま保持）
grant select (beta_started_at, beta_ends_at, data_retain_until, beta_invite_code) on public.salons to authenticated;

-- 書き込み・自動案内ができる状態か（支払い有効、またはベータ期間中）
create or replace function public.salon_status_active(p_status text, p_beta_ends_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_status in ('trialing', 'active', 'past_due')
      or (p_status = 'beta' and p_beta_ends_at is not null and p_beta_ends_at > now())
$$;
grant execute on function public.salon_status_active(text, timestamptz) to authenticated, service_role;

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
      and public.salon_status_active(subscription_status, beta_ends_at)
  )
$$;

-- リペア案内の対象者：ベータ期間中の店舗も対象（終了後は送らない）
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
  where public.salon_status_active(s.subscription_status, s.beta_ends_at)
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

-- ---------------------------------------------------------
-- beta_invites：無効化・種類
--   mode = 'beta'  … カード不要のベータ（この招待で申し込むと Stripe を使わない）
--   mode = 'trial' … 正式版の無料体験の日数を延長（Stripe Checkout・カード登録あり）
-- ---------------------------------------------------------
alter table public.beta_invites
  add column if not exists mode        text not null default 'beta' check (mode in ('beta', 'trial')),
  add column if not exists disabled_at timestamptz;

-- 招待コードを1回使う（無効化・期限切れ・上限ならfalse）
create or replace function public.use_beta_invite(p_code text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with u as (
    update public.beta_invites
       set used_count = used_count + 1
     where code = p_code
       and used_count < max_uses
       and disabled_at is null
       and (expires_at is null or expires_at > now())
    returning 1
  )
  select exists (select 1 from u)
$$;

-- ---------------------------------------------------------
-- feedback（サロンからのフィードバック）
-- ---------------------------------------------------------
create table if not exists public.feedback (
  id               uuid primary key default gen_random_uuid(),
  salon_id         uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  category         text not null check (category in (
                     'usability', 'design', 'setup', 'visit_input', 'booking', 'line',
                     'reminder_effect', 'bug', 'missing_feature', 'unneeded_feature', 'improvement', 'other')),
  satisfaction     smallint check (satisfaction between 1 and 5),       -- 総合満足度
  continue_intent  text check (continue_intent in ('yes', 'maybe', 'no')),  -- 月額7,480円での継続意思
  referral_intent  text check (referral_intent in ('yes', 'maybe', 'no')),  -- 他店舗への紹介意思
  body             text not null check (char_length(body) between 1 and 4000),
  page             text check (char_length(page) <= 200),               -- 送った画面
  status           text not null default 'new' check (status in ('new', 'acknowledged', 'planned', 'in_progress', 'done', 'wont_do')),
  admin_note       text check (char_length(admin_note) <= 2000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists feedback_status_idx on public.feedback (status, created_at desc);
create index if not exists feedback_salon_idx on public.feedback (salon_id, created_at desc);

alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
-- サロンは自分のフィードバックを送れて、見られる（対応状況も見える）。書き換え・削除はできない
grant select on public.feedback to authenticated;
grant insert (category, satisfaction, continue_intent, referral_intent, body, page) on public.feedback to authenticated;
drop policy if exists feedback_select_own on public.feedback;
drop policy if exists feedback_insert_own on public.feedback;
create policy feedback_select_own on public.feedback
  for select to authenticated using (salon_id = (select public.current_salon_id()));
-- 読み取り専用（ベータ終了後など）でもフィードバックは送れる
create policy feedback_insert_own on public.feedback
  for insert to authenticated with check (salon_id = (select public.current_salon_id()));

-- 申し込みに失敗したとき、確保した使用回数を戻す
create or replace function public.release_beta_invite(p_code text)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.beta_invites set used_count = greatest(used_count - 1, 0) where code = p_code
$$;
revoke all on function public.release_beta_invite(text) from public, anon, authenticated;
grant execute on function public.release_beta_invite(text) to service_role;

-- メールアドレスからユーザーIDを探す（申し込みの重複確認用。service role のみ）
create or replace function public.find_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke all on function public.find_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.find_user_id_by_email(text) to service_role;

-- ---------------------------------------------------------
-- 20261222000000_visit_details.sql
-- ---------------------------------------------------------
-- =========================================================
-- P0-4：来店記録の拡張（担当・メニュー・使用商材・次回リペア周期）
-- 既存のデータは削除しません。
-- =========================================================

alter table public.visits
  add column if not exists staff_id         uuid,
  add column if not exists menu_id          uuid,
  add column if not exists products         text check (char_length(products) <= 500),
  add column if not exists next_repair_days integer check (next_repair_days between 7 and 90);

alter table public.visits drop constraint if exists visits_staff_fk;
alter table public.visits add constraint visits_staff_fk
  foreign key (staff_id, salon_id) references public.staff (id, salon_id) on delete set null (staff_id);
alter table public.visits drop constraint if exists visits_menu_fk;
alter table public.visits add constraint visits_menu_fk
  foreign key (menu_id, salon_id) references public.menus (id, salon_id) on delete set null (menu_id);

-- リペア案内の対象者：周期は「来店記録の次回周期 → 顧客の設定 → メニューの周期 → 店の初期値」の順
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
    select distinct on (v.customer_id) v.customer_id, v.id as visit_id, v.visited_at, v.next_repair_days, v.menu_id
    from public.visits v
    order by v.customer_id, v.visited_at desc, v.created_at desc
  )
  select c.salon_id, c.id, c.name, c.line_user_id, l.visit_id, l.visited_at
  from latest l
  join public.customers c on c.id = l.customer_id
  join public.salons s on s.id = c.salon_id
  left join public.menus m on m.id = l.menu_id
  where public.salon_status_active(s.subscription_status, s.beta_ends_at)
    and s.line_access_token is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    and l.visited_at + coalesce(l.next_repair_days, c.repair_days, m.repair_days, s.default_repair_days) <= p_today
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

-- ---------------------------------------------------------
-- 20261223000000_customer_booking_changes.sql
-- ---------------------------------------------------------
-- =========================================================
-- P0-5：お客さまの予約（メニュー選択・変更・キャンセル）
-- 既存のデータは削除しません。
-- =========================================================

-- お客さまが変更・キャンセルできる締切：予約日の前日 20:00（日本時間）
create or replace function public.customer_change_deadline(p_starts_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (((p_starts_at at time zone 'Asia/Tokyo')::date - 1)::timestamp + time '20:00') at time zone 'Asia/Tokyo'
$$;
grant execute on function public.customer_change_deadline(timestamptz) to authenticated, service_role;

-- 予約できる開始枠か（締切・休業・埋まり）を確かめて、メニューの時間ぶん予約を入れる。null＝取れなかった
create or replace function public.book_slot(
  p_salon_id    uuid,
  p_customer_id uuid,
  p_slot_id     uuid,
  p_source      text,
  p_reminder_id uuid,
  p_menu_id     uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_slot     public.slots%rowtype;
  v_lead     integer;
  v_duration integer;
  v_end      timestamptz;
  v_booking  uuid;
begin
  select booking_lead_minutes into v_lead from public.salons where id = p_salon_id;

  select * into v_slot from public.slots
   where id = p_slot_id and salon_id = p_salon_id
   for update;
  if not found or v_slot.is_booked or v_slot.starts_at <= now() + make_interval(mins => coalesce(v_lead, 0)) then
    return null;
  end if;

  v_end := v_slot.ends_at;
  if p_menu_id is not null then
    select duration_min into v_duration from public.menus where id = p_menu_id and salon_id = p_salon_id and is_active;
    if v_duration is null then
      return null;
    end if;
    v_end := v_slot.starts_at + make_interval(mins => v_duration);
  end if;

  if public.in_closure(p_salon_id, v_slot.staff_id, v_slot.starts_at, v_end) then
    return null;
  end if;

  begin
    insert into public.bookings (salon_id, customer_id, slot_id, staff_id, menu_id, starts_at, ends_at, status, source, reminder_id, channel)
    values (p_salon_id, p_customer_id, p_slot_id, v_slot.staff_id, p_menu_id, v_slot.starts_at, v_end, 'confirmed', p_source, p_reminder_id, 'line')
    returning id into v_booking;
  exception when exclusion_violation or unique_violation then
    return null;
  end;
  return v_booking;
end;
$$;
drop function if exists public.book_slot(uuid, uuid, uuid, text, uuid);
revoke all on function public.book_slot(uuid, uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.book_slot(uuid, uuid, uuid, text, uuid, uuid) to service_role;

-- お客さまによるキャンセル（締切前・本人の予約のみ）。成功で true
create or replace function public.customer_cancel_booking(p_salon_id uuid, p_customer_id uuid, p_booking_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.bookings set status = 'canceled'
   where id = p_booking_id
     and salon_id = p_salon_id
     and customer_id = p_customer_id
     and status = 'confirmed'
     and now() < public.customer_change_deadline(starts_at);
  return found;
end;
$$;
revoke all on function public.customer_cancel_booking(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_cancel_booking(uuid, uuid, uuid) to service_role;

-- お客さまによる日時の変更：新しい枠が取れたときだけ元の予約を取り消す（1つのトランザクション）。新しい予約IDか null
create or replace function public.customer_reschedule_booking(
  p_salon_id    uuid,
  p_customer_id uuid,
  p_booking_id  uuid,
  p_slot_id     uuid,
  p_menu_id     uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.bookings%rowtype;
  v_new uuid;
begin
  select * into v_old from public.bookings
   where id = p_booking_id and salon_id = p_salon_id and customer_id = p_customer_id and status = 'confirmed'
   for update;
  if not found or now() >= public.customer_change_deadline(v_old.starts_at) then
    return null;
  end if;

  begin
    update public.bookings set status = 'canceled' where id = p_booking_id;
    v_new := public.book_slot(p_salon_id, p_customer_id, p_slot_id, v_old.source, v_old.reminder_id, p_menu_id);
    if v_new is null then
      raise exception 'slot not available';
    end if;
  exception when others then
    return null;  -- この中の変更（元の予約の取り消し）はすべて元に戻る
  end;
  return v_new;
end;
$$;
revoke all on function public.customer_reschedule_booking(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_reschedule_booking(uuid, uuid, uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------
-- 20261224000000_wizard_test_send.sql
-- ---------------------------------------------------------
-- =========================================================
-- P0-6：初期設定ウィザード（テスト配信の送り先）
-- 既存のデータは削除しません。
-- =========================================================

-- 確認コードを送ってきた LINE（＝オーナー本人の LINE）。テスト配信の送り先にだけ使う
-- ブラウザからは読めない（列の権限を付けない）
alter table public.salons
  add column if not exists owner_line_user_id text,
  add column if not exists test_sent_at       timestamptz;
grant select (test_sent_at) on public.salons to authenticated;

-- ---------------------------------------------------------
-- 20261225000000_referrals_invoices.sql
-- ---------------------------------------------------------
-- =========================================================
-- P1-1/P1-2：紹介制度（台帳）・請求データ・運営設定
-- 既存のデータは削除しません。
-- =========================================================

-- ---------------------------------------------------------
-- 運営設定（1行だけ）：紹介制度のオン/オフ、紹介先の初月割引、正式版の無料体験日数
-- ---------------------------------------------------------
create table if not exists public.platform_settings (
  id                        smallint primary key default 1 check (id = 1),
  referral_enabled          boolean not null default true,
  referee_discount_enabled  boolean not null default true,
  trial_days                integer not null default 14 check (trial_days between 0 and 90),
  target_salons             integer not null default 100 check (target_salons >= 0),
  updated_at                timestamptz not null default now()
);
insert into public.platform_settings (id) values (1) on conflict do nothing;
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;

-- ---------------------------------------------------------
-- salons：次回の請求日（サロンの紹介画面で表示）
-- ---------------------------------------------------------
alter table public.salons add column if not exists current_period_end timestamptz;
grant select (current_period_end) on public.salons to authenticated;

-- ---------------------------------------------------------
-- referrals（紹介）：紹介元・紹介先・状態
--   signed_up … 紹介先が申し込んだ（無料体験中など）
--   rewarded  … 紹介先の初回の有料決済が完了し、紹介元に1か月分を付与した
--   reversed  … 返金・チャージバックで取り消した
--   rejected  … 不正・対象外（自己紹介・同じメール・過去に契約あり など）
-- 紹介元のサロンには、紹介先の名前・決済情報は見せない（件数と状態のみ）
-- ---------------------------------------------------------
create table if not exists public.referrals (
  id                 uuid primary key default gen_random_uuid(),
  referrer_salon_id  uuid not null references public.salons (id) on delete cascade,
  referred_salon_id  uuid not null unique references public.salons (id) on delete cascade,
  status             text not null default 'signed_up' check (status in ('signed_up', 'rewarded', 'reversed', 'rejected')),
  reason             text,
  reward_invoice_id  text,  -- 付与のきっかけになった紹介先の請求（取り消しの判定に使う）
  rewarded_at        timestamptz,
  created_at         timestamptz not null default now(),
  check (referrer_salon_id <> referred_salon_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_salon_id);

-- ---------------------------------------------------------
-- referral_credits（紹介特典の台帳：月数）
--   grant  … +1（紹介1件の有料成約）
--   use    … -n（請求で使った。invoice_id と値引き額）
--   revoke … -1（返金・チャージバックによる取り消し。使用済みなら次の付与と相殺）
-- 残り＝合計。有効期限なし、現金化不可
-- ---------------------------------------------------------
create table if not exists public.referral_credits (
  id           uuid primary key default gen_random_uuid(),
  salon_id     uuid not null references public.salons (id) on delete cascade,
  kind         text not null check (kind in ('grant', 'use', 'revoke')),
  months       integer not null check (months <> 0),
  referral_id  uuid references public.referrals (id) on delete set null,
  invoice_id   text,
  amount_yen   integer,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists referral_credits_salon_idx on public.referral_credits (salon_id, created_at);
-- 二重付与・二重使用・二重取り消しを防ぐ
create unique index if not exists referral_credits_one_grant on public.referral_credits (referral_id) where kind = 'grant';
create unique index if not exists referral_credits_one_revoke on public.referral_credits (referral_id) where kind = 'revoke';
create unique index if not exists referral_credits_one_use_per_invoice on public.referral_credits (invoice_id) where kind = 'use';

-- ---------------------------------------------------------
-- invoices（Stripe の請求の写し：運営者の売上管理用）
-- ---------------------------------------------------------
create table if not exists public.invoices (
  id               text primary key,          -- Stripe の請求ID
  salon_id         uuid references public.salons (id) on delete set null,
  status           text,
  billing_reason   text,
  subtotal         integer not null default 0, -- 税込の小計（値引き前）
  total            integer not null default 0, -- 値引き後の請求額
  amount_paid      integer not null default 0,
  amount_refunded  integer not null default 0,
  discount_amount  integer not null default 0, -- クーポン等の値引き
  referral_credit  integer not null default 0, -- 紹介特典の値引き
  period_start     timestamptz,
  period_end       timestamptz,
  paid_at          timestamptz,
  disputed         boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists invoices_paid_idx on public.invoices (paid_at);
create index if not exists invoices_salon_idx on public.invoices (salon_id, created_at desc);

-- ---------------------------------------------------------
-- RLS：サロンは自分の紹介・特典・請求だけ見られる（書き込みはサーバーのみ）
-- ---------------------------------------------------------
alter table public.referrals        enable row level security;
alter table public.referral_credits enable row level security;
alter table public.invoices         enable row level security;
revoke all on public.referrals, public.referral_credits, public.invoices from anon, authenticated;
grant select (id, referrer_salon_id, status, rewarded_at, created_at) on public.referrals to authenticated;
grant select on public.referral_credits to authenticated;
grant select (id, salon_id, status, total, amount_paid, referral_credit, period_start, period_end, paid_at, created_at) on public.invoices to authenticated;

drop policy if exists referrals_select_referrer on public.referrals;
create policy referrals_select_referrer on public.referrals
  for select to authenticated using (referrer_salon_id = (select public.current_salon_id()));
drop policy if exists referral_credits_select_own on public.referral_credits;
create policy referral_credits_select_own on public.referral_credits
  for select to authenticated using (salon_id = (select public.current_salon_id()));
drop policy if exists invoices_select_own on public.invoices;
create policy invoices_select_own on public.invoices
  for select to authenticated using (salon_id = (select public.current_salon_id()));

-- 紹介特典の残り月数
create or replace function public.referral_balance(p_salon_id uuid)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(months), 0)::int from public.referral_credits where salon_id = p_salon_id
$$;
grant execute on function public.referral_balance(uuid) to authenticated, service_role;

-- ---------------------------------------------------------
-- 20261226000000_kpi_helpers.sql
-- ---------------------------------------------------------
-- =========================================================
-- P1-4：KPI の集計用（読み取りのみ）
-- =========================================================

-- 同じスタッフの有効な予約で、時間が重なっている組の数（DBの制約があるため常に0のはず）
create or replace function public.count_overlapping_bookings()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::int
  from public.bookings a
  join public.bookings b
    on a.id < b.id
   and a.staff_id = b.staff_id
   and a.status in ('confirmed', 'completed')
   and b.status in ('confirmed', 'completed')
   and a.starts_at < b.ends_at
   and b.starts_at < a.ends_at
$$;
revoke all on function public.count_overlapping_bookings() from public, anon, authenticated;
grant execute on function public.count_overlapping_bookings() to service_role;

-- ---------------------------------------------------------
-- 20261227000000_data_audit_ratelimit.sql
-- ---------------------------------------------------------
-- =========================================================
-- P1-6：データの保持・削除依頼、監査ログ、レート制限
-- 既存のデータは削除しません（削除は運営者が有効にした場合のみ、別の処理で行う）。
-- =========================================================

-- 退会（削除）の依頼：依頼から7日後に削除する。その間は取り消せる
alter table public.salons
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_notice_sent_at timestamptz;
grant select (deletion_requested_at) on public.salons to authenticated;

-- ---------------------------------------------------------
-- 監査ログ（誰が・いつ・何をしたか）。サロンは自分の店舗の記録だけ見られる。書き込みはサーバーのみ
-- ---------------------------------------------------------
create table if not exists public.audit_logs (
  id            bigint generated always as identity primary key,
  salon_id      uuid references public.salons (id) on delete cascade,
  actor_user_id uuid,
  actor_kind    text not null default 'salon' check (actor_kind in ('salon', 'admin', 'system', 'customer')),
  action        text not null,
  target_type   text,
  target_id     text,
  detail        jsonb not null default '{}'::jsonb,
  ip            text,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_salon_idx on public.audit_logs (salon_id, created_at desc);
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
drop policy if exists audit_logs_select_own on public.audit_logs;
create policy audit_logs_select_own on public.audit_logs
  for select to authenticated using (salon_id = (select public.current_salon_id()));

-- ---------------------------------------------------------
-- レート制限（キーごと・時間枠ごとの回数）
-- ---------------------------------------------------------
create table if not exists public.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- 1回分を数えて、上限以内なら true（service role から呼ぶ）
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count  integer;
begin
  insert into public.rate_limits (key, window_start, count) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  -- 古い記録はときどき掃除する
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_count <= p_limit;
end;
$$;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------
-- 20261228000000_booking_reminders.sql
-- ---------------------------------------------------------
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

-- ---------------------------------------------------------
-- 20261229000000_lapsed_messages.sql
-- ---------------------------------------------------------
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

-- ---------------------------------------------------------
-- 20261230000000_waitlist.sql
-- ---------------------------------------------------------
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
