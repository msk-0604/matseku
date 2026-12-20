-- =========================================================
-- P0-3：カード不要のベータ制度・フィードバック
-- 既存のデータは削除しません。
-- =========================================================

-- ---------------------------------------------------------
-- salons：ベータ（カード不要・自動課金なし）
--   subscription_status = 'beta'         … ベータ期間中（beta_ends_at まで書き込み・自動案内OK）
--   subscription_status = 'beta_expired' … ベータ終了・有料未移行（読み取り専用・自動案内停止）
-- ---------------------------------------------------------
alter table public.salons drop constraint if exists salons_subscription_status_check;
alter table public.salons add constraint salons_subscription_status_check
  check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused', 'beta', 'beta_expired'));

alter table public.salons
  add column if not exists beta_started_at  timestamptz,
  add column if not exists beta_ends_at     timestamptz,
  add column if not exists data_retain_until timestamptz;  -- 有料に移行しなかった場合のデータ保持期限（読み取り専用のまま保持）
grant select (beta_started_at, beta_ends_at, data_retain_until, beta_invite_code) on public.salons to authenticated;

-- 書き込み・自動案内ができる状態か（支払い有効、またはベータ期間中）
create or replace function public.salon_status_active(p_status text, p_beta_ends_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_status in ('trialing', 'active', 'past_due')
      or (p_status = 'beta' and p_beta_ends_at is not null and p_beta_ends_at > now())
$$;
grant execute on function public.salon_status_active(text, timestamptz) to authenticated, service_role;

create or replace function public.salon_writable()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.salons
    where owner_user_id = (select auth.uid())
      and public.salon_status_active(subscription_status, beta_ends_at)
  )
$$;

-- リペア案内の対象者：ベータ期間中の店舗も対象（終了後は送らない）
create or replace function public.due_reminders(p_today date)
returns table (
  salon_id       uuid,
  customer_id    uuid,
  customer_name  text,
  line_user_id   text,
  cycle_visit_id uuid,
  visited_at     date
)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest as (
    select distinct on (v.customer_id) v.customer_id, v.id as visit_id, v.visited_at
    from public.visits v
    order by v.customer_id, v.visited_at desc, v.created_at desc
  )
  select c.salon_id, c.id, c.name, c.line_user_id, l.visit_id, l.visited_at
  from latest l
  join public.customers c on c.id = l.customer_id
  join public.salons s on s.id = c.salon_id
  where public.salon_status_active(s.subscription_status, s.beta_ends_at)
    and s.line_access_token is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    and l.visited_at + coalesce(c.repair_days, s.default_repair_days) <= p_today
    and not exists (
      select 1 from public.bookings b
      where b.customer_id = c.id
        and b.status = 'confirmed'
        and b.starts_at >= (p_today::timestamp at time zone 'Asia/Tokyo')
    )
    and not exists (
      select 1 from public.reminders r
      where r.customer_id = c.id and r.cycle_visit_id = l.visit_id
    )
  order by c.salon_id, l.visited_at
$$;

-- ---------------------------------------------------------
-- beta_invites：無効化・種類
--   mode = 'beta'  … カード不要のベータ（この招待で申し込むと Stripe を使わない）
--   mode = 'trial' … 正式版の無料体験の日数を延長（Stripe Checkout・カード登録あり）
-- ---------------------------------------------------------
alter table public.beta_invites
  add column if not exists mode        text not null default 'beta' check (mode in ('beta', 'trial')),
  add column if not exists disabled_at timestamptz;

-- 招待コードを1回使う（無効化・期限切れ・上限ならfalse）
create or replace function public.use_beta_invite(p_code text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with u as (
    update public.beta_invites
       set used_count = used_count + 1
     where code = p_code
       and used_count < max_uses
       and disabled_at is null
       and (expires_at is null or expires_at > now())
    returning 1
  )
  select exists (select 1 from u)
$$;

-- ---------------------------------------------------------
-- feedback（サロンからのフィードバック）
-- ---------------------------------------------------------
create table if not exists public.feedback (
  id               uuid primary key default gen_random_uuid(),
  salon_id         uuid not null default public.current_salon_id() references public.salons (id) on delete cascade,
  category         text not null check (category in (
                     'usability', 'design', 'setup', 'visit_input', 'booking', 'line',
                     'reminder_effect', 'bug', 'missing_feature', 'unneeded_feature', 'improvement', 'other')),
  satisfaction     smallint check (satisfaction between 1 and 5),       -- 総合満足度
  continue_intent  text check (continue_intent in ('yes', 'maybe', 'no')),  -- 月額7,480円での継続意思
  referral_intent  text check (referral_intent in ('yes', 'maybe', 'no')),  -- 他店舗への紹介意思
  body             text not null check (char_length(body) between 1 and 4000),
  page             text check (char_length(page) <= 200),               -- 送った画面
  status           text not null default 'new' check (status in ('new', 'acknowledged', 'planned', 'in_progress', 'done', 'wont_do')),
  admin_note       text check (char_length(admin_note) <= 2000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists feedback_status_idx on public.feedback (status, created_at desc);
create index if not exists feedback_salon_idx on public.feedback (salon_id, created_at desc);

alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
-- サロンは自分のフィードバックを送れて、見られる（対応状況も見える）。書き換え・削除はできない
grant select on public.feedback to authenticated;
grant insert (category, satisfaction, continue_intent, referral_intent, body, page) on public.feedback to authenticated;
drop policy if exists feedback_select_own on public.feedback;
drop policy if exists feedback_insert_own on public.feedback;
create policy feedback_select_own on public.feedback
  for select to authenticated using (salon_id = (select public.current_salon_id()));
-- 読み取り専用（ベータ終了後など）でもフィードバックは送れる
create policy feedback_insert_own on public.feedback
  for insert to authenticated with check (salon_id = (select public.current_salon_id()));

-- 申し込みに失敗したとき、確保した使用回数を戻す
create or replace function public.release_beta_invite(p_code text)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.beta_invites set used_count = greatest(used_count - 1, 0) where code = p_code
$$;
revoke all on function public.release_beta_invite(text) from public, anon, authenticated;
grant execute on function public.release_beta_invite(text) to service_role;

-- メールアドレスからユーザーIDを探す（申し込みの重複確認用。service role のみ）
create or replace function public.find_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke all on function public.find_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.find_user_id_by_email(text) to service_role;
