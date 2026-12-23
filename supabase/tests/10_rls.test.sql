-- 店舗間のデータ分離（RLS）と、ブラウザから読めない列
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare n int; ok boolean;
begin
  select count(*) into n from public.customers;
  assert n = 2, format('A店は自分の顧客2人だけ見える（実際 %s）', n);
  select count(*) into n from public.salons;
  assert n = 1, 'A店は自分のサロンだけ見える';
  select count(*) into n from public.staff;
  assert n = 1, 'A店はスタッフ（オーナー）1人だけ見える';

  -- 他店の顧客は更新できない（0件）
  update public.customers set memo = 'x' where id = '20000000-0000-0000-0000-0000000000b1';
  get diagnostics n = row_count;
  assert n = 0, '他店の顧客を更新できてはいけない';

  -- 他店に顧客を作れない
  ok := false;
  begin
    insert into public.customers (salon_id, name, name_kana) values ('10000000-0000-0000-0000-00000000000b', 'x', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, '他店に顧客を作れてはいけない';

  -- LINEトークンは読めない
  ok := false;
  begin
    perform line_access_token from public.salons;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'LINEトークンを読めてはいけない';

  -- 同意なしのアレルギーは保存できない
  ok := false;
  begin
    insert into public.customers (name, name_kana, allergy_note) values ('x', 'x', 'グルー');
  exception when check_violation then ok := true;
  end;
  assert ok, '同意なしでアレルギーを保存できてはいけない';
end $$;
reset role;
