-- お客さまの予約：メニューの時間ぶん予約・締切（前日20時）までの変更とキャンセル
set role service_role;
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  cust  uuid := '20000000-0000-0000-0000-0000000000a1';
  other uuid := '20000000-0000-0000-0000-0000000000a2';
  d     date := (now() at time zone 'Asia/Tokyo')::date + 5;
  t10   timestamptz := (d::text || ' 10:00')::timestamp at time zone 'Asia/Tokyo';
  s10 uuid; s11 uuid; s14 uuid; s_tomorrow uuid; m120 uuid; b uuid; b2 uuid; nb uuid; ends timestamptz; v boolean;
begin
  insert into public.menus (salon_id, name, duration_min) values (salon, 'ボリューム', 120) returning id into m120;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t10, t10 + interval '60 minutes') returning id into s10;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t10 + interval '60 minutes', t10 + interval '120 minutes') returning id into s11;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t10 + interval '4 hours', t10 + interval '5 hours') returning id into s14;

  -- 120分のメニューで10時の枠 → 12時まで。11時の枠も自動で埋まる
  b := public.book_slot(salon, cust, s10, 'direct', null, m120);
  select ends_at into ends from public.bookings where id = b;
  assert ends = t10 + interval '120 minutes', 'メニューの時間ぶん予約される';
  select is_booked into v from public.slots where id = s11;
  assert v, '続く枠も埋まる';
  assert public.book_slot(salon, other, s11, 'direct', null, null) is null, '埋まった続きの枠は予約できない';

  -- 締切前なら日時を変更できる（新しい枠を取ってから元を取り消す）
  nb := public.customer_reschedule_booking(salon, cust, b, s14, null);
  assert nb is not null, '締切前は変更できる';
  assert (select status from public.bookings where id = b) = 'canceled', '元の予約は取り消される';
  select is_booked into v from public.slots where id = s11;
  assert not v, '元の時間の枠は空きに戻る';

  -- 変更先が埋まっていれば、元の予約はそのまま
  b2 := public.book_slot(salon, other, s10, 'direct', null, null);
  assert public.customer_reschedule_booking(salon, cust, nb, s10, null) is null, '埋まっている枠へは変更できない';
  assert (select status from public.bookings where id = nb) = 'confirmed', '変更に失敗したら元の予約は残る';

  -- 他人の予約はキャンセルできない
  assert not public.customer_cancel_booking(salon, other, nb), '他人の予約はキャンセルできない';
  assert public.customer_cancel_booking(salon, cust, nb), '本人は締切前ならキャンセルできる';

  -- 明日の予約は前日20時を過ぎていればキャンセルできない（締切の計算）
  assert public.customer_change_deadline(((current_date + 1)::text || ' 10:00')::timestamp at time zone 'Asia/Tokyo')
       = ((current_date)::text || ' 20:00')::timestamp at time zone 'Asia/Tokyo', '締切は前日20時';
end $$;
reset role;
