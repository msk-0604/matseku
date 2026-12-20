-- =========================================================
-- P1-1/P1-2：紹介制度（台帳）・請求データ・運営設定
-- 既存のデータは削除しません。
-- =========================================================

-- ---------------------------------------------------------
-- 運営設定（1行だけ）：紹介制度のオン/オフ、紹介先の初月割引、正式版の無料体験日数
-- ---------------------------------------------------------
create table if not exists public.platform_settings (
  id                        smallint primary key default 1 check (id = 1),
  referral_enabled          boolean not null default true,
  referee_discount_enabled  boolean not null default true,
  trial_days                integer not null default 14 check (trial_days between 0 and 90),
  target_salons             integer not null default 100 check (target_salons >= 0),
  updated_at                timestamptz not null default now()
);
insert into public.platform_settings (id) values (1) on conflict do nothing;
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;

-- ---------------------------------------------------------
-- salons：次回の請求日（サロンの紹介画面で表示）
-- ---------------------------------------------------------
alter table public.salons add column if not exists current_period_end timestamptz;
grant select (current_period_end) on public.salons to authenticated;

-- ---------------------------------------------------------
-- referrals（紹介）：紹介元・紹介先・状態
--   signed_up … 紹介先が申し込んだ（無料体験中など）
--   rewarded  … 紹介先の初回の有料決済が完了し、紹介元に1か月分を付与した
--   reversed  … 返金・チャージバックで取り消した
--   rejected  … 不正・対象外（自己紹介・同じメール・過去に契約あり など）
-- 紹介元のサロンには、紹介先の名前・決済情報は見せない（件数と状態のみ）
-- ---------------------------------------------------------
create table if not exists public.referrals (
  id                 uuid primary key default gen_random_uuid(),
  referrer_salon_id  uuid not null references public.salons (id) on delete cascade,
  referred_salon_id  uuid not null unique references public.salons (id) on delete cascade,
  status             text not null default 'signed_up' check (status in ('signed_up', 'rewarded', 'reversed', 'rejected')),
  reason             text,
  reward_invoice_id  text,  -- 付与のきっかけになった紹介先の請求（取り消しの判定に使う）
  rewarded_at        timestamptz,
  created_at         timestamptz not null default now(),
  check (referrer_salon_id <> referred_salon_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_salon_id);

-- ---------------------------------------------------------
-- referral_credits（紹介特典の台帳：月数）
--   grant  … +1（紹介1件の有料成約）
--   use    … -n（請求で使った。invoice_id と値引き額）
--   revoke … -1（返金・チャージバックによる取り消し。使用済みなら次の付与と相殺）
-- 残り＝合計。有効期限なし、現金化不可
-- ---------------------------------------------------------
create table if not exists public.referral_credits (
  id           uuid primary key default gen_random_uuid(),
  salon_id     uuid not null references public.salons (id) on delete cascade,
  kind         text not null check (kind in ('grant', 'use', 'revoke')),
  months       integer not null check (months <> 0),
  referral_id  uuid references public.referrals (id) on delete set null,
  invoice_id   text,
  amount_yen   integer,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists referral_credits_salon_idx on public.referral_credits (salon_id, created_at);
-- 二重付与・二重使用・二重取り消しを防ぐ
create unique index if not exists referral_credits_one_grant on public.referral_credits (referral_id) where kind = 'grant';
create unique index if not exists referral_credits_one_revoke on public.referral_credits (referral_id) where kind = 'revoke';
create unique index if not exists referral_credits_one_use_per_invoice on public.referral_credits (invoice_id) where kind = 'use';

-- ---------------------------------------------------------
-- invoices（Stripe の請求の写し：運営者の売上管理用）
-- ---------------------------------------------------------
create table if not exists public.invoices (
  id               text primary key,          -- Stripe の請求ID
  salon_id         uuid references public.salons (id) on delete set null,
  status           text,
  billing_reason   text,
  subtotal         integer not null default 0, -- 税込の小計（値引き前）
  total            integer not null default 0, -- 値引き後の請求額
  amount_paid      integer not null default 0,
  amount_refunded  integer not null default 0,
  discount_amount  integer not null default 0, -- クーポン等の値引き
  referral_credit  integer not null default 0, -- 紹介特典の値引き
  period_start     timestamptz,
  period_end       timestamptz,
  paid_at          timestamptz,
  disputed         boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists invoices_paid_idx on public.invoices (paid_at);
create index if not exists invoices_salon_idx on public.invoices (salon_id, created_at desc);

-- ---------------------------------------------------------
-- RLS：サロンは自分の紹介・特典・請求だけ見られる（書き込みはサーバーのみ）
-- ---------------------------------------------------------
alter table public.referrals        enable row level security;
alter table public.referral_credits enable row level security;
alter table public.invoices         enable row level security;
revoke all on public.referrals, public.referral_credits, public.invoices from anon, authenticated;
grant select (id, referrer_salon_id, status, rewarded_at, created_at) on public.referrals to authenticated;
grant select on public.referral_credits to authenticated;
grant select (id, salon_id, status, total, amount_paid, referral_credit, period_start, period_end, paid_at, created_at) on public.invoices to authenticated;

drop policy if exists referrals_select_referrer on public.referrals;
create policy referrals_select_referrer on public.referrals
  for select to authenticated using (referrer_salon_id = (select public.current_salon_id()));
drop policy if exists referral_credits_select_own on public.referral_credits;
create policy referral_credits_select_own on public.referral_credits
  for select to authenticated using (salon_id = (select public.current_salon_id()));
drop policy if exists invoices_select_own on public.invoices;
create policy invoices_select_own on public.invoices
  for select to authenticated using (salon_id = (select public.current_salon_id()));

-- 紹介特典の残り月数
create or replace function public.referral_balance(p_salon_id uuid)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(months), 0)::int from public.referral_credits where salon_id = p_salon_id
$$;
grant execute on function public.referral_balance(uuid) to authenticated, service_role;
