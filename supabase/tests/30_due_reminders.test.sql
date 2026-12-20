-- リペア案内の対象者（仕様6章の条件）
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  v uuid; names text;
begin
  insert into public.customers (id, salon_id, name, name_kana, line_user_id, line_blocked, notify_opt_out, repair_days) values
    ('30000000-0000-0000-0000-000000000001', salon, '対象', 'c', 'U1', false, false, null),
    ('30000000-0000-0000-0000-000000000002', salon, '予約あり', 'c', 'U2', false, false, null),
    ('30000000-0000-0000-0000-000000000003', salon, '送信済み', 'c', 'U3', false, false, null),
    ('30000000-0000-0000-0000-000000000004', salon, 'まだ早い', 'c', 'U4', false, false, null),
    ('30000000-0000-0000-0000-000000000005', salon, 'ブロック', 'c', 'U5', true, false, null),
    ('30000000-0000-0000-0000-000000000006', salon, '停止希望', 'c', 'U6', false, true, null),
    ('30000000-0000-0000-0000-000000000007', salon, '周期30日', 'c', 'U7', false, false, 30),
    ('30000000-0000-0000-0000-000000000008', salon, '未連携', 'c', null, false, false, null),
    ('30000000-0000-0000-0000-000000000009', salon, '同意なし', 'c', 'U9', false, false, null),
    ('30000000-0000-0000-0000-000000000010', salon, '無効化', 'c', 'U10', false, false, null);
  -- 同意は「同意なし」以外の全員にある。「無効化」は無効にする
  update public.customers set notify_consent_at = now() where id::text like '30000000%' and name <> '同意なし';
  update public.customers set archived_at = now() where name = '無効化';
  insert into public.visits (salon_id, customer_id, visited_at)
    select salon, id, today - case name when 'まだ早い' then 10 when '周期30日' then 25 else 22 end
    from public.customers where id::text like '30000000%';
  insert into public.bookings (salon_id, customer_id, starts_at, ends_at)
    values (salon, '30000000-0000-0000-0000-000000000002', now() + interval '3 days', now() + interval '3 days 1 hour');
  select id into v from public.visits where customer_id = '30000000-0000-0000-0000-000000000003';
  insert into public.reminders (salon_id, customer_id, cycle_visit_id, status, sent_at)
    values (salon, '30000000-0000-0000-0000-000000000003', v, 'sent', now());

  select string_agg(customer_name, ',' order by customer_name) into names
    from public.due_reminders(today) where customer_id::text like '30000000%';
  assert names = '対象', format('対象者は「対象」だけ（実際：%s）', names);

  -- 支払いが無効な店舗には送らない
  update public.salons set subscription_status = 'canceled' where id = salon;
  assert not exists (select 1 from public.due_reminders(today) where salon_id = salon), '契約停止中の店舗には送らない';
end $$;
