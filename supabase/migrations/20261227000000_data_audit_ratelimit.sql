-- =========================================================
-- P1-6：データの保持・削除依頼、監査ログ、レート制限
-- 既存のデータは削除しません（削除は運営者が有効にした場合のみ、別の処理で行う）。
-- =========================================================

-- 退会（削除）の依頼：依頼から7日後に削除する。その間は取り消せる
alter table public.salons
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_notice_sent_at timestamptz;
grant select (deletion_requested_at) on public.salons to authenticated;

-- ---------------------------------------------------------
-- 監査ログ（誰が・いつ・何をしたか）。サロンは自分の店舗の記録だけ見られる。書き込みはサーバーのみ
-- ---------------------------------------------------------
create table if not exists public.audit_logs (
  id            bigint generated always as identity primary key,
  salon_id      uuid references public.salons (id) on delete cascade,
  actor_user_id uuid,
  actor_kind    text not null default 'salon' check (actor_kind in ('salon', 'admin', 'system', 'customer')),
  action        text not null,
  target_type   text,
  target_id     text,
  detail        jsonb not null default '{}'::jsonb,
  ip            text,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_salon_idx on public.audit_logs (salon_id, created_at desc);
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
drop policy if exists audit_logs_select_own on public.audit_logs;
create policy audit_logs_select_own on public.audit_logs
  for select to authenticated using (salon_id = (select public.current_salon_id()));

-- ---------------------------------------------------------
-- レート制限（キーごと・時間枠ごとの回数）
-- ---------------------------------------------------------
create table if not exists public.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- 1回分を数えて、上限以内なら true（service role から呼ぶ）
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count  integer;
begin
  insert into public.rate_limits (key, window_start, count) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  -- 古い記録はときどき掃除する
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_count <= p_limit;
end;
$$;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
