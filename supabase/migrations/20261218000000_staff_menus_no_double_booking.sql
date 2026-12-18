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
