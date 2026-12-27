-- 来なくなったお客さまへの自動配信（段階・繰り返し防止・対象の条件）
do $$
declare
  salon uuid := '10000000-0000-0000-0000-00000000000a';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  names text;
  v uuid;
begin
  insert into public.customers (id, salon_id, name, name_kana, line_user_id, notify_opt_out) values
    ('99000000-0000-0000-0000-000000000001', salon, '50日', 'c', 'U1', false),
    ('99000000-0000-0000-0000-000000000002', salon, '95日', 'c', 'U2', false),
    ('99000000-0000-0000-0000-000000000003', salon, '30日', 'c', 'U3', false),
    ('99000000-0000-0000-0000-000000000004', salon, '400日', 'c', 'U4', false),
    ('99000000-0000-0000-0000-000000000005', salon, '予約あり', 'c', 'U5', false),
    ('99000000-0000-0000-0000-000000000006', salon, '停止', 'c', 'U6', true),
    ('99000000-0000-0000-0000-000000000007', salon, '送信済み', 'c', 'U7', false),
    ('99000000-0000-0000-0000-000000000008', salon, '最近案内', 'c', 'U8', false);
  update public.customers set notify_consent_at = now() where id::text like '99000000%';
  insert into public.visits (salon_id, customer_id, visited_at)
    select salon, id, today - case name when '50日' then 50 when '95日' then 95 when '30日' then 30 when '400日' then 400 else 50 end
    from public.customers where id::text like '99000000%';
  insert into public.bookings (salon_id, customer_id, starts_at, ends_at)
    values (salon, '99000000-0000-0000-0000-000000000005', now() + interval '3 days', now() + interval '3 days 1 hour');
  select id into v from public.visits where customer_id = '99000000-0000-0000-0000-000000000007';
  insert into public.lapsed_messages (salon_id, customer_id, cycle_visit_id, step_days, status, sent_at)
    values (salon, '99000000-0000-0000-0000-000000000007', v, 45, 'sent', now() - interval '20 days');
  select id into v from public.visits where customer_id = '99000000-0000-0000-0000-000000000008';
  insert into public.reminders (salon_id, customer_id, cycle_visit_id, status, sent_at)
    values (salon, '99000000-0000-0000-0000-000000000008', v, 'sent', now() - interval '3 days');

  assert not exists (select 1 from public.due_lapsed_messages(today) where salon_id = salon), '初期値（オフ）では送らない';

  update public.salons set lapsed_message_enabled = true, lapsed_message_steps = '{45,60,90}' where id = salon;
  select string_agg(customer_name || ':' || step_days, ',' order by customer_name) into names
    from public.due_lapsed_messages(today) where salon_id = salon;
  -- 50日→45日の段階、95日→90日の段階だけ（まとめて過ぎても1通）。30日・400日・予約あり・停止・送信済み・最近案内は対象外
  assert names = '50日:45,95日:90', format('対象（実際：%s）', names);

  -- 送信済みのお客さまも、次の段階（60日）になれば送る
  update public.visits set visited_at = today - 62 where customer_id = '99000000-0000-0000-0000-000000000007';
  assert exists (select 1 from public.due_lapsed_messages(today) where customer_id = '99000000-0000-0000-0000-000000000007' and step_days = 60), '次の段階では送る';

  -- 同じ来店・同じ段階は2回記録できない
  select id into v from public.visits where customer_id = '99000000-0000-0000-0000-000000000001';
  insert into public.lapsed_messages (salon_id, customer_id, cycle_visit_id, step_days) values (salon, '99000000-0000-0000-0000-000000000001', v, 45);
  begin
    insert into public.lapsed_messages (salon_id, customer_id, cycle_visit_id, step_days) values (salon, '99000000-0000-0000-0000-000000000001', v, 45);
    raise exception '二重の記録が入ってしまった';
  exception when unique_violation then null;
  end;
  assert not exists (select 1 from public.due_lapsed_messages(today) where customer_id = '99000000-0000-0000-0000-000000000001'), '記録したら対象から外れる';

  -- 段階の日数は30〜365・3つまで
  begin
    update public.salons set lapsed_message_steps = '{10}' where id = salon;
    raise exception '30日未満を保存できてしまった';
  exception when check_violation then null;
  end;
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$
begin
  assert not exists (select 1 from public.lapsed_messages where salon_id = '10000000-0000-0000-0000-00000000000a'), '他店の記録は見えない';
  begin
    perform public.due_lapsed_messages(current_date);
    raise exception 'サロンのユーザーが関数を呼べてしまった';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
