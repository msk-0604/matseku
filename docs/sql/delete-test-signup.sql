-- 打ち間違えたメールアドレスで作ったテスト用の店舗を消す（2026-12-27）
-- 条件：メールアドレス・サロン名・招待コードの3つがすべて一致する1件だけを消します
with target as (
  select s.owner_user_id
  from public.salons s
  join auth.users u on u.id = s.owner_user_id
  where u.email = 'yamamasaki06@icloud.com'
    and s.name = '動作確認サロン'
    and s.beta_invite_code = 'TEST01'
)
delete from auth.users where id in (select owner_user_id from target);

-- 招待コード TEST01 をもう一度使えるようにする
update public.beta_invites set used_count = 0 where code = 'TEST01';

-- 確認：0・0・0 なら成功（Lash Salon は残っています）
select
  (select count(*) from auth.users where email = 'yamamasaki06@icloud.com') as 間違いのアドレス_0なら成功,
  (select count(*) from public.salons where name = '動作確認サロン') as 動作確認サロン_0なら成功,
  (select used_count from public.beta_invites where code = 'TEST01') as TEST01の利用数_0なら成功,
  (select count(*) from public.salons where name = 'Lash Salon') as LashSalon_1のまま;
