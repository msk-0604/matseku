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
