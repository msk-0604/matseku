-- 支払いが無効になったら読み取り専用
update public.salons set subscription_status = 'canceled' where id = '10000000-0000-0000-0000-00000000000a';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare n int; ok boolean;
begin
  select count(*) into n from public.customers;
  assert n = 2, '読み取りはできる';
  update public.customers set memo = 'x';
  get diagnostics n = row_count;
  assert n = 0, '更新はできない';
  ok := false;
  begin
    insert into public.customers (name, name_kana) values ('x', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, '追加はできない';
end $$;
reset role;
