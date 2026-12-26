-- 予約の前日リマインド（対象の条件・店舗の設定・変更の反映・権限）
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  tomorrow date := (now() at time zone 'Asia/Tokyo')::date + 1;
  at1830 timestamptz := (((now() at time zone 'Asia/Tokyo')::date)::timestamp + time '18:30') at time zone 'Asia/Tokyo';
  at1200 timestamptz := (((now() at time zone 'Asia/Tokyo')::date)::timestamp + time '12:00') at time zone 'Asia/Tokyo';
  at2030 timestamptz := (((now() at time zone 'Asia/Tokyo')::date)::timestamp + time '20:30') at time zone 'Asia/Tokyo';
  names text;
  t timestamptz;
begin
  insert into public.customers (id, salon_id, name, name_kana, line_user_id, line_blocked, notify_opt_out) values
    ('98000000-0000-0000-0000-000000000001', salon, '対象', 'c', 'U1', false, false),
    ('98000000-0000-0000-0000-000000000002', salon, '取消', 'c', 'U2', false, false),
    ('98000000-0000-0000-0000-000000000003', salon, '停止', 'c', 'U3', false, true),
    ('98000000-0000-0000-0000-000000000004', salon, '未連携', 'c', null, false, false),
    ('98000000-0000-0000-0000-000000000005', salon, '送信済み', 'c', 'U5', false, false),
    ('98000000-0000-0000-0000-000000000006', salon, '日時変更', 'c', 'U6', false, false),
    ('98000000-0000-0000-0000-000000000007', salon, 'あさって', 'c', 'U7', false, false),
    ('98000000-0000-0000-0000-000000000008', salon, 'ブロック', 'c', 'U8', true, false);
  update public.customers set notify_consent_at = now() where id::text like '98000000%';

  -- 予約（同じスタッフで重ならないよう、1時間ずつずらす）
  insert into public.bookings (salon_id, customer_id, starts_at, ends_at, status)
  select salon, c.id,
         ((case when c.name = 'あさって' then tomorrow + 1 else tomorrow end)::timestamp + make_interval(hours => (9 + n)::int)) at time zone 'Asia/Tokyo',
         ((case when c.name = 'あさって' then tomorrow + 1 else tomorrow end)::timestamp + make_interval(hours => (9 + n)::int, mins => 50)) at time zone 'Asia/Tokyo',
         case when c.name = '取消' then 'canceled' else 'confirmed' end
  from (select id, name, row_number() over (order by id) as n from public.customers where id::text like '98000000%') c;

  -- 「送信済み」は今の日時で送信済み。「日時変更」は前の日時で送ってから、予約の日時が変わった
  insert into public.booking_reminders (salon_id, booking_id, customer_id, starts_at, status)
    select salon, b.id, b.customer_id, b.starts_at, 'sent' from public.bookings b where b.customer_id = '98000000-0000-0000-0000-000000000005';
  select starts_at into t from public.bookings where customer_id = '98000000-0000-0000-0000-000000000006';
  insert into public.booking_reminders (salon_id, booking_id, customer_id, starts_at, status)
    select salon, b.id, b.customer_id, b.starts_at - interval '1 day', 'sent' from public.bookings b where b.customer_id = '98000000-0000-0000-0000-000000000006';

  -- 初期値はオフ：だれにも送らない
  assert not exists (select 1 from public.due_booking_reminders(at1830) where salon_id = salon), '初期値（オフ）では送らない';

  update public.salons set booking_reminder_enabled = true, booking_reminder_hour = 18 where id = salon;
  select string_agg(customer_name, ',' order by customer_name) into names from public.due_booking_reminders(at1830) where salon_id = salon;
  assert names = '対象,日時変更', format('対象は「対象」と「日時変更」だけ（実際：%s）', names);

  -- 設定した時刻より前、20時以降は送らない
  assert not exists (select 1 from public.due_booking_reminders(at1200) where salon_id = salon), '設定時刻より前は送らない';
  assert not exists (select 1 from public.due_booking_reminders(at2030) where salon_id = salon), '20時以降は送らない';

  -- 同じ予約・同じ日時には2回送れない
  begin
    insert into public.booking_reminders (salon_id, booking_id, customer_id, starts_at)
      select salon, b.id, b.customer_id, b.starts_at from public.bookings b where b.customer_id = '98000000-0000-0000-0000-000000000005';
    raise exception '二重の記録が入ってしまった';
  exception when unique_violation then null;
  end;

  -- 予約があるお客さまは、前日リマインドの対象だが、リペア案内の対象には入らない
  insert into public.visits (salon_id, customer_id, visited_at)
    values (salon, '98000000-0000-0000-0000-000000000001', (now() at time zone 'Asia/Tokyo')::date - 40);
  assert not exists (select 1 from public.due_reminders((now() at time zone 'Asia/Tokyo')::date) where customer_id = '98000000-0000-0000-0000-000000000001'),
    '予約があるお客さまにリペア案内を送ってはいけない';

  -- 送信中のまま30分以上止まった記録は送り直しの対象。30分未満・送信済みは対象外
  insert into public.booking_reminders (salon_id, booking_id, customer_id, starts_at, status, created_at)
    select salon, b.id, b.customer_id, b.starts_at, 'pending', at1830 - interval '10 minutes' from public.bookings b where b.customer_id = '98000000-0000-0000-0000-000000000001';
  assert not exists (select 1 from public.due_booking_reminders(at1830) where customer_name = '対象'), '送信中（30分未満）は送らない';
  update public.booking_reminders set created_at = at1830 - interval '40 minutes' where customer_id = '98000000-0000-0000-0000-000000000001';
  assert exists (select 1 from public.due_booking_reminders(at1830) where customer_name = '対象'), '止まった送信中は送り直す';
  update public.booking_reminders set status = 'sent' where customer_id = '98000000-0000-0000-0000-000000000001';
  assert not exists (select 1 from public.due_booking_reminders(at1830) where customer_name = '対象'), '送信済みは送らない';

  -- 契約が止まった店舗には送らない
  update public.salons set subscription_status = 'canceled' where id = salon;
  assert not exists (select 1 from public.due_booking_reminders(at1830) where salon_id = salon), '契約停止中の店舗には送らない';
end $$;

-- サロンのユーザーは、記録を読めるが書けない。関数も呼べない
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$
begin
  assert not exists (select 1 from public.booking_reminders where salon_id = '10000000-0000-0000-0000-00000000000a'), '他店の記録は見えない';
  begin
    insert into public.booking_reminders (salon_id, booking_id, customer_id, starts_at)
      values ('10000000-0000-0000-0000-00000000000b', gen_random_uuid(), '20000000-0000-0000-0000-0000000000b1', now());
    raise exception 'サロンのユーザーが記録を書き込めてしまった';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.due_booking_reminders(now());
    raise exception 'サロンのユーザーが対象者の関数を呼べてしまった';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
