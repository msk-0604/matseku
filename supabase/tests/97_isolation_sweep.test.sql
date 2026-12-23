-- 店舗間のデータ分離（すべてのテーブルを機械的に確認）
-- 新しいテーブルを追加したときに RLS の付け忘れ・ポリシーの漏れを見つけるためのテスト
-- B店のデータを各テーブルに1件ずつ入れ、A店のユーザー・未ログインから見えないことを確かめる
do $$
declare
  b constant uuid := '10000000-0000-0000-0000-00000000000b';
  b_staff uuid;
  v uuid;
begin
  select id into b_staff from public.staff where salon_id = b limit 1;
  insert into public.menus (salon_id, name) values (b, 'B店メニュー');
  insert into public.business_hours (salon_id, weekday, opens_at, closes_at) values (b, 1, '10:00', '19:00');
  insert into public.closures (salon_id, starts_at, ends_at) values (b, now() + interval '30 days', now() + interval '31 days');
  insert into public.slots (salon_id, staff_id, starts_at, ends_at) values (b, b_staff, now() + interval '3 days', now() + interval '3 days 1 hour');
  insert into public.bookings (salon_id, customer_id, staff_id, starts_at, ends_at, status)
    values (b, '20000000-0000-0000-0000-0000000000b1', b_staff, now() + interval '5 days', now() + interval '5 days 1 hour', 'confirmed');
  insert into public.visits (salon_id, customer_id, visited_at, price) values (b, '20000000-0000-0000-0000-0000000000b1', current_date - 1, 6000) returning id into v;
  insert into public.visit_photos (salon_id, visit_id, storage_path) values (b, v, 'b/photo.jpg');
  insert into public.reminders (salon_id, customer_id, cycle_visit_id) values (b, '20000000-0000-0000-0000-0000000000b1', v);
  insert into public.link_tokens (salon_id, customer_id, token, expires_at) values (b, '20000000-0000-0000-0000-0000000000b1', 'TOKB01', now() + interval '1 day');
  insert into public.line_usage (salon_id, month, push_count) values (b, to_char(now(), 'YYYY-MM'), 5);
  insert into public.events (salon_id, type) values (b, 'login');
  insert into public.audit_logs (salon_id, action) values (b, 'customer.delete');
  insert into public.feedback (salon_id, category, body) values (b, 'other', 'B店の意見');
  insert into public.invoices (id, salon_id) values ('in_b', b);
  insert into public.referral_credits (salon_id, kind, months) values (b, 'grant', 1);
  insert into public.salon_activity (salon_id, day) values (b, current_date);
end $$;

-- A店のユーザー：salon_id を持つすべてのテーブルで、他店の行が0件
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare t text; n int; leaked text[] := '{}';
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'salon_id'
  loop
    begin
      execute format('select count(*) from public.%I where salon_id is distinct from ''10000000-0000-0000-0000-00000000000a''', t) into n;
      if n > 0 then leaked := leaked || format('%s(%s件)', t, n); end if;
    exception when insufficient_privilege then null; -- 読めないのは問題なし
    end;
  end loop;
  assert cardinality(leaked) = 0, format('他店のデータが見えている：%s', leaked);

  -- salon_id 列を持たないテーブル
  select count(*) into n from public.salons where id <> '10000000-0000-0000-0000-00000000000a';
  assert n = 0, '他店のサロン情報が見えている';
  begin
    select count(*) into n from public.referrals where referrer_salon_id <> '10000000-0000-0000-0000-00000000000a';
    assert n = 0, '他店の紹介が見えている';
  exception when insufficient_privilege then null;
  end;
  foreach t in array array['admins', 'beta_invites', 'platform_settings', 'rate_limits', 'stripe_events'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      assert n = 0, format('運営用のテーブル %s がサロンから見えている', t);
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;
reset role;

-- 未ログイン（anon）：どのテーブルも1件も読めない
set role anon;
do $$
declare t text; n int; leaked text[] := '{}';
begin
  for t in select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      if n > 0 then leaked := leaked || t; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  assert cardinality(leaked) = 0, format('未ログインで読めるテーブル：%s', leaked);
end $$;
reset role;

-- すべてのテーブルで RLS が有効
do $$
declare missing text[];
begin
  select array_agg(c.relname) into missing from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  assert missing is null, format('RLS が無効なテーブル：%s', missing);
end $$;
