-- テスト用の共通データ：サロンA・B、それぞれのユーザーと顧客
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com');
insert into public.salons (id, owner_user_id, name, line_access_token, booking_lead_minutes) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'A店', 'enc', 0),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'B店', 'enc', 0);
insert into public.customers (id, salon_id, name, name_kana, line_user_id) values
  ('20000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-00000000000a', '客A1', 'きゃく', 'Ua1'),
  ('20000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-00000000000a', '客A2', 'きゃく', 'Ua2'),
  ('20000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-00000000000b', '客B1', 'きゃく', 'Ub1');

-- テスト用の小さな道具
create or replace function pg_temp.as_user(p_uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, false);
  execute 'set role authenticated';
end $$;
