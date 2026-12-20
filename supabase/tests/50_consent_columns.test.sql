-- 配信の同意・停止はお客さま本人の操作でのみ変わる（サロンはブラウザから書き換えられない）
update public.customers set notify_consent_at = now() where id = '20000000-0000-0000-0000-0000000000a1';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare ok boolean;
begin
  ok := false;
  begin
    update public.customers set notify_consent_at = now() where id = '20000000-0000-0000-0000-0000000000a2';
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'サロンが同意日時を書き換えられてはいけない';

  -- 無効化・「案内しない」はサロンが変えられる
  update public.customers set archived_at = now(), notify_opt_out = true where id = '20000000-0000-0000-0000-0000000000a1';
  assert (select archived_at is not null from public.customers where id = '20000000-0000-0000-0000-0000000000a1'), '無効化できる';

  -- 一覧ビューに累計金額・次回予約が出る
  perform total_spent, next_booking_at from public.customer_overview;
end $$;
reset role;
