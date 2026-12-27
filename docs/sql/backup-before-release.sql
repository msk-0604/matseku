-- =========================================================
-- 本番更新の前のバックアップ（Supabase の SQL Editor で実行）
-- public のすべてのテーブルを、別の場所（backup_20261227）にそのままコピーします。
-- ・元のデータは一切変更しません（読み取ってコピーするだけ）
-- ・コピーはアプリや外部からは読めないようにします
-- ・何回実行しても大丈夫（2回目以降は作り直します）
-- =========================================================
create schema if not exists backup_20261227;
revoke all on schema backup_20261227 from public, anon, authenticated;

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('drop table if exists backup_20261227.%I', t.tablename);
    execute format('create table backup_20261227.%I as table public.%I', t.tablename, t.tablename);
    execute format('revoke all on backup_20261227.%I from public, anon, authenticated', t.tablename);
  end loop;
end $$;

-- 結果の確認：元のテーブルとコピーの件数が同じなら「OK」
select c.relname as テーブル,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::int as 元の件数,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from backup_20261227.%I', c.relname), false, true, '')))[1]::text::int as コピーの件数
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by 1;
