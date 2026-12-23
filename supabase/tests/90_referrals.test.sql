-- 紹介：紹介元は件数と状態だけ見られる。特典の二重付与・二重使用はできない
insert into public.referrals (id, referrer_salon_id, referred_salon_id, status)
  values ('90000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000b', 'rewarded');
insert into public.referral_credits (salon_id, kind, months, referral_id)
  values ('10000000-0000-0000-0000-00000000000a', 'grant', 1, '90000000-0000-0000-0000-000000000001');
do $$
declare ok boolean := false;
begin
  begin
    insert into public.referral_credits (salon_id, kind, months, referral_id)
      values ('10000000-0000-0000-0000-00000000000a', 'grant', 1, '90000000-0000-0000-0000-000000000001');
  exception when unique_violation then ok := true;
  end;
  assert ok, '同じ紹介で二重に付与できない';
  insert into public.referral_credits (salon_id, kind, months, invoice_id, amount_yen) values ('10000000-0000-0000-0000-00000000000a', 'use', -1, 'in_1', 7480);
  ok := false;
  begin
    insert into public.referral_credits (salon_id, kind, months, invoice_id, amount_yen) values ('10000000-0000-0000-0000-00000000000a', 'use', -1, 'in_1', 7480);
  exception when unique_violation then ok := true;
  end;
  assert ok, '同じ請求で二重に使えない';
  assert public.referral_balance('10000000-0000-0000-0000-00000000000a') = 0, '残りは0';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare ok boolean := false;
begin
  assert (select count(*) from public.referrals) = 1, '紹介元は自分の紹介を見られる';
  begin
    perform referred_salon_id from public.referrals;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, '紹介先の店舗IDは見られない';
  ok := false;
  begin
    insert into public.referral_credits (salon_id, kind, months) values ('10000000-0000-0000-0000-00000000000a', 'grant', 5);
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'サロンは特典を自分で増やせない';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$
begin
  assert (select count(*) from public.referrals) = 0, '紹介された側からは紹介元の情報が見えない';
  assert (select count(*) from public.referral_credits) = 0, '他店の特典は見えない';
end $$;
reset role;
