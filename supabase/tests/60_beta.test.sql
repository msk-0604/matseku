-- ベータ（カード不要）：期間中は書き込み・自動案内OK、終了後は読み取り専用・自動案内停止
update public.salons set subscription_status = 'beta', beta_ends_at = now() + interval '30 days'
 where id = '10000000-0000-0000-0000-00000000000a';
update public.customers set notify_consent_at = now() where id = '20000000-0000-0000-0000-0000000000a1';
insert into public.visits (salon_id, customer_id, visited_at)
  values ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-0000000000a1', current_date - 30);

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
begin
  assert public.salon_writable(), 'ベータ期間中は書き込める';
  insert into public.customers (name, name_kana) values ('ベータ中', 'べーた');
end $$;
reset role;

do $$
begin
  assert exists (select 1 from public.due_reminders((now() at time zone 'Asia/Tokyo')::date)
                 where customer_id = '20000000-0000-0000-0000-0000000000a1'), 'ベータ期間中は自動案内の対象';
end $$;

-- 期限が過ぎたら（ステータスが beta のままでも）読み取り専用・案内停止
update public.salons set beta_ends_at = now() - interval '1 minute' where id = '10000000-0000-0000-0000-00000000000a';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$
declare ok boolean := false;
begin
  assert not public.salon_writable(), 'ベータ終了後は書き込めない';
  begin
    insert into public.customers (name, name_kana) values ('終了後', 'しゅうりょうご');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'ベータ終了後は追加できない';
  -- フィードバックは送れる
  insert into public.feedback (category, body, continue_intent) values ('improvement', '終了後も意見は送れる', 'yes');
end $$;
reset role;

do $$
begin
  assert not exists (select 1 from public.due_reminders((now() at time zone 'Asia/Tokyo')::date)
                     where salon_id = '10000000-0000-0000-0000-00000000000a'), 'ベータ終了後は自動案内しない';
end $$;

-- 招待コード：上限・無効化・期限切れ
insert into public.beta_invites (code, max_uses, trial_days) values ('BETAOK01', 2, 30), ('BETADIS1', 5, 30), ('BETAEXP1', 5, 30);
update public.beta_invites set disabled_at = now() where code = 'BETADIS1';
update public.beta_invites set expires_at = now() - interval '1 day' where code = 'BETAEXP1';
set role service_role;
do $$
begin
  assert public.use_beta_invite('BETAOK01') and public.use_beta_invite('BETAOK01'), '上限までは使える';
  assert not public.use_beta_invite('BETAOK01'), '上限を超えて使えない';
  assert not public.use_beta_invite('BETADIS1'), '無効化したコードは使えない';
  assert not public.use_beta_invite('BETAEXP1'), '期限切れのコードは使えない';
end $$;
reset role;

-- フィードバック：他店のものは見えず、状態はサロンから変えられない
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$
declare ok boolean := false;
begin
  assert not exists (select 1 from public.feedback), '他店のフィードバックは見えない';
  insert into public.feedback (category, body) values ('bug', 'B店の不具合報告');
  begin
    update public.feedback set status = 'done';
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'サロンは対応状況を変えられない';
end $$;
reset role;
