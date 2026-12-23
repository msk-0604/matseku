-- 監査ログ：自分の店舗の記録だけ見られ、書き込めない。レート制限：上限を超えたら false
insert into public.audit_logs (salon_id, action) values ('10000000-0000-0000-0000-00000000000a', 'export'), ('10000000-0000-0000-0000-00000000000b', 'export');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare ok boolean := false;
begin
  assert (select count(*) from public.audit_logs) = 1, '自分の店舗の記録だけ見える';
  begin
    insert into public.audit_logs (salon_id, action) values ('10000000-0000-0000-0000-00000000000a', 'fake');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'サロンは監査ログを書き換えられない';
end $$;
reset role;

set role service_role;
do $$
begin
  assert public.hit_rate_limit('t:1', 2, 60) and public.hit_rate_limit('t:1', 2, 60), '上限までは true';
  assert not public.hit_rate_limit('t:1', 2, 60), '上限を超えたら false';
  assert public.hit_rate_limit('t:2', 2, 60), 'キーが違えば別に数える';
end $$;
reset role;
