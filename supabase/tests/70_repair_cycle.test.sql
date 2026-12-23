-- リペア周期の優先順位：来店記録の次回周期 → 顧客の設定 → メニュー → 店の初期値（21日）
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  m35 uuid;
  due text;
begin
  insert into public.menus (salon_id, name, repair_days) values (salon, 'リフト', 35) returning id into m35;
  insert into public.customers (id, salon_id, name, name_kana, line_user_id, notify_consent_at, repair_days) values
    ('70000000-0000-0000-0000-000000000001', salon, '来店記録14日', 'c', 'U71', now(), 30),
    ('70000000-0000-0000-0000-000000000002', salon, '顧客設定28日', 'c', 'U72', now(), 28),
    ('70000000-0000-0000-0000-000000000003', salon, 'メニュー35日', 'c', 'U73', now(), null),
    ('70000000-0000-0000-0000-000000000004', salon, '店の初期値21日', 'c', 'U74', now(), null);
  -- 全員 22日前に来店
  insert into public.visits (salon_id, customer_id, visited_at, next_repair_days, menu_id) values
    (salon, '70000000-0000-0000-0000-000000000001', today - 22, 14, m35),
    (salon, '70000000-0000-0000-0000-000000000002', today - 22, null, m35),
    (salon, '70000000-0000-0000-0000-000000000003', today - 22, null, m35),
    (salon, '70000000-0000-0000-0000-000000000004', today - 22, null, null);
  select string_agg(customer_name, ',' order by customer_name) into due
    from public.due_reminders(today) where customer_id::text like '70000000%';
  -- 14日（来店記録）と21日（店の初期値）は22日で対象、28日（顧客）・35日（メニュー）はまだ
  assert due = '店の初期値21日,来店記録14日', format('対象（実際：%s）', due);
end $$;
