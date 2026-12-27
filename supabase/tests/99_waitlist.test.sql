-- キャンセル待ち：条件に合う人・繰り返し防止・権限
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  d date := (now() at time zone 'Asia/Tokyo')::date + 5;
  t_am timestamptz := (d::timestamp + time '10:00') at time zone 'Asia/Tokyo';
  t_pm timestamptz := (d::timestamp + time '14:00') at time zone 'Asia/Tokyo';
  names text;
  e uuid;
begin
  insert into public.customers (id, salon_id, name, name_kana, line_user_id, notify_opt_out) values
    ('97700000-0000-0000-0000-000000000001', salon, 'いつでも', 'c', 'U1', false),
    ('97700000-0000-0000-0000-000000000002', salon, '午前', 'c', 'U2', false),
    ('97700000-0000-0000-0000-000000000003', salon, '午後', 'c', 'U3', false),
    ('97700000-0000-0000-0000-000000000004', salon, '期間外', 'c', 'U4', false),
    ('97700000-0000-0000-0000-000000000005', salon, '停止', 'c', 'U5', true),
    ('97700000-0000-0000-0000-000000000006', salon, '予約あり', 'c', 'U6', false);
  update public.customers set notify_consent_at = now() where id::text like '97700000%';
  insert into public.waitlist_entries (salon_id, customer_id, date_from, date_to, time_pref)
    select salon, id, case when name = '期間外' then d + 1 else d - 2 end, d + 3,
           case name when '午前' then 'morning' when '午後' then 'afternoon' else 'any' end
    from public.customers where id::text like '97700000%';
  insert into public.bookings (salon_id, customer_id, starts_at, ends_at)
    values (salon, '97700000-0000-0000-0000-000000000006', now() + interval '20 days', now() + interval '20 days 1 hour');

  assert not exists (select 1 from public.waitlist_matches(salon, t_am)), '初期値（オフ）では案内しない';
  update public.salons set waitlist_enabled = true where id = salon;

  select string_agg(customer_name, ',' order by customer_name) into names from public.waitlist_matches(salon, t_am, 10);
  assert names = 'いつでも,午前', format('10時の空き（実際：%s）', names);
  select string_agg(customer_name, ',' order by customer_name) into names from public.waitlist_matches(salon, t_pm, 10);
  assert names = 'いつでも,午後', format('14時の空き（実際：%s）', names);

  -- 同じ空きは同じ人に1回だけ
  select id into e from public.waitlist_entries where customer_id = '97700000-0000-0000-0000-000000000001';
  insert into public.waitlist_notifications (salon_id, entry_id, starts_at) values (salon, e, t_am);
  assert not exists (select 1 from public.waitlist_matches(salon, t_am, 10) where customer_name = 'いつでも'), '同じ空きは2回案内しない';
  begin
    insert into public.waitlist_notifications (salon_id, entry_id, starts_at) values (salon, e, t_am);
    raise exception '二重の記録が入ってしまった';
  exception when unique_violation then null;
  end;

  -- 有効なキャンセル待ちは1人1件
  begin
    insert into public.waitlist_entries (salon_id, customer_id, date_from, date_to) values (salon, '97700000-0000-0000-0000-000000000001', d, d);
    raise exception '2件目が入ってしまった';
  exception when unique_violation then null;
  end;
end $$;

-- サロンのユーザー：他店は見えない。登録はできず、取り消し（status）だけできる
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$
declare n int;
begin
  assert not exists (select 1 from public.waitlist_entries where salon_id = '10000000-0000-0000-0000-00000000000a'), '他店のキャンセル待ちは見えない';
  begin
    insert into public.waitlist_openings (salon_id, starts_at, ends_at) values ('10000000-0000-0000-0000-00000000000b', now(), now());
    raise exception 'サロンのユーザーが空きの記録を書き込めてしまった';
  exception when insufficient_privilege then null;
  end;
  update public.waitlist_entries set status = 'canceled' where salon_id = '10000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  assert n = 0, '他店のキャンセル待ちを変更できてしまった';
  begin
    insert into public.waitlist_entries (salon_id, customer_id, date_from, date_to)
      values ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-0000000000b1', current_date, current_date);
    raise exception 'サロンのユーザーが登録できてしまった';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.waitlist_matches('10000000-0000-0000-0000-00000000000b', now());
    raise exception 'サロンのユーザーが関数を呼べてしまった';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
