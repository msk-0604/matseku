-- ベータ開始の準備（Supabase → SQL Editor に貼って実行）
-- ①②は必ず、③はテスト用のサロンを消したいときだけ実行してください。

-- ① テスト用の招待コードを止める（ベータ用の新しいコード以外を無効にする）
update public.beta_invites
   set disabled_at = now()
 where disabled_at is null and code <> 'STARKBETA1';

-- ② ベータ用の招待コード：カード不要・30日無料・5店舗まで・2027年3月末まで有効
insert into public.beta_invites (code, mode, trial_days, max_uses, note, expires_at)
values ('STARKBETA1', 'beta', 30, 5, 'ベータ1期（インスタDM）', '2027-04-01 00:00:00+09')
on conflict (code) do nothing;

-- 確認：STARKBETA1 だけが有効になっていればOK
select code, mode, trial_days, max_uses, used_count, expires_at, disabled_at from public.beta_invites order by created_at;

-- ③（任意）テスト用のサロン「Lash Salon」を、お客さま・来店記録・予約・写真ごと消す
--    運営者のアカウントと管理画面（/admin）はそのまま使えます。
--    消すと元に戻せません。まず下の select で、消す店舗が1件だけか確認してください。
-- select id, name, created_at from public.salons where name = 'Lash Salon';
--
-- begin;
--   delete from storage.objects
--    where bucket_id = 'visit-photos'
--      and (storage.foldername(name))[1] in (select id::text from public.salons where name = 'Lash Salon');
--   delete from public.salons where name = 'Lash Salon';
-- commit;
