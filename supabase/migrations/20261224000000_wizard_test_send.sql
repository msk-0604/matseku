-- =========================================================
-- P0-6：初期設定ウィザード（テスト配信の送り先）
-- 既存のデータは削除しません。
-- =========================================================

-- 確認コードを送ってきた LINE（＝オーナー本人の LINE）。テスト配信の送り先にだけ使う
-- ブラウザからは読めない（列の権限を付けない）
alter table public.salons
  add column if not exists owner_line_user_id text,
  add column if not exists test_sent_at       timestamptz;
grant select (test_sent_at) on public.salons to authenticated;
