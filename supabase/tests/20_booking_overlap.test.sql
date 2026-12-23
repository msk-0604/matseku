-- 二重予約の防止・空き枠の自動計算・お客さまの予約
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare
  t0 timestamptz := date_trunc('hour', now()) + interval '2 days';
  b1 uuid; b2 uuid; s1 uuid; s2 uuid; staff2 uuid; ok boolean; v boolean;
begin
  -- 枠を作る（13:00〜14:30）
  insert into public.slots (starts_at, ends_at) values (t0, t0 + interval '90 minutes') returning id into s1;
  select is_booked into v from public.slots where id = s1;
  assert not v, '予約がなければ枠は空き';

  -- 電話予約（枠と重なる）→ 枠は自動で予約済み
  b1 := public.salon_create_booking('20000000-0000-0000-0000-0000000000a1', t0 + interval '30 minutes', t0 + interval '2 hours', 'phone', null);
  select is_booked into v from public.slots where id = s1;
  assert v, '重なる予約が入ったら枠は予約済み';

  -- 同じスタッフで重なる予約は登録できない
  ok := false;
  begin
    perform public.salon_create_booking('20000000-0000-0000-0000-0000000000a2', t0 + interval '1 hour', t0 + interval '3 hours', 'hotpepper', null);
  exception when exclusion_violation then ok := true;
  end;
  assert ok, '同じスタッフの重なる予約は禁止';

  -- 前後にぴったり続く予約はOK
  perform public.salon_create_booking('20000000-0000-0000-0000-0000000000a2', t0 + interval '2 hours', t0 + interval '3 hours', 'phone', null);

  -- 別のスタッフなら同じ時間でもOK
  insert into public.staff (name, sort_order) values ('スタッフ2', 1) returning id into staff2;
  b2 := public.salon_create_booking('20000000-0000-0000-0000-0000000000a2', t0 + interval '1 hour', t0 + interval '2 hours', 'phone', null, staff2);
  assert b2 is not null, '別スタッフなら重なってもよい';

  -- 後から追加した枠も、既存の予約と重なれば自動で予約済み
  insert into public.slots (starts_at, ends_at) values (t0 + interval '90 minutes', t0 + interval '150 minutes') returning id into s2;
  select is_booked into v from public.slots where id = s2;
  assert v, '既存予約と重なる新しい枠は予約済みになる';

  -- 変更で重なりを作ることもできない
  ok := false;
  begin
    perform public.salon_update_booking(b2, t0 + interval '1 hour', t0 + interval '2 hours',
      public.default_staff_id(public.current_salon_id()), null, 'phone', null);
  exception when exclusion_violation then ok := true;
  end;
  assert ok, '変更で二重予約を作れてはいけない';

  -- 取り消すと枠は空きに戻る（同じ時間の別予約がなければ）
  perform public.cancel_booking(b1);
  select is_booked into v from public.slots where id = s1;
  assert not v, '取り消すと枠は空きに戻る';

  -- 取り消した時間には、また予約できる
  perform public.salon_create_booking('20000000-0000-0000-0000-0000000000a1', t0, t0 + interval '90 minutes', 'phone', null);
end $$;
reset role;

-- お客さま（専用URL）からの予約：service role で呼ぶ
set role service_role;
do $$
declare
  t0 timestamptz := date_trunc('hour', now()) + interval '5 days';
  s uuid; s_past uuid; s_closed uuid; b uuid;
  salon uuid := '10000000-0000-0000-0000-00000000000a';
begin
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t0, t0 + interval '90 minutes') returning id into s;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, now() - interval '1 hour', now()) returning id into s_past;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t0 + interval '1 day', t0 + interval '1 day 90 minutes') returning id into s_closed;
  insert into public.closures (salon_id, starts_at, ends_at, reason) values (salon, t0 + interval '1 day', t0 + interval '2 days', '臨時休業');

  b := public.book_slot(salon, '20000000-0000-0000-0000-0000000000a1', s, 'direct', null);
  assert b is not null, '空いている枠は予約できる';
  assert public.book_slot(salon, '20000000-0000-0000-0000-0000000000a2', s, 'direct', null) is null, '埋まった枠は予約できない';
  assert public.book_slot(salon, '20000000-0000-0000-0000-0000000000a2', s_past, 'direct', null) is null, '過去の枠は予約できない';
  assert public.book_slot(salon, '20000000-0000-0000-0000-0000000000a2', s_closed, 'direct', null) is null, '臨時休業中の枠は予約できない';
  assert public.book_slot('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-0000000000b1', s, 'direct', null) is null, '他店の枠は予約できない';

  -- 受付締切：開始の3日前までにすると、5日後の枠はOK、締切を6日にするとNG
  update public.salons set booking_lead_minutes = 6 * 24 * 60 where id = salon;
  insert into public.slots (salon_id, starts_at, ends_at) values (salon, t0 + interval '3 hours', t0 + interval '4 hours') returning id into s;
  assert public.book_slot(salon, '20000000-0000-0000-0000-0000000000a2', s, 'direct', null) is null, '受付締切を過ぎた枠は予約できない';
end $$;
reset role;
