-- =========================================================
-- P0-4：来店記録の拡張（担当・メニュー・使用商材・次回リペア周期）
-- 既存のデータは削除しません。
-- =========================================================

alter table public.visits
  add column if not exists staff_id         uuid,
  add column if not exists menu_id          uuid,
  add column if not exists products         text check (char_length(products) <= 500),
  add column if not exists next_repair_days integer check (next_repair_days between 7 and 90);

alter table public.visits drop constraint if exists visits_staff_fk;
alter table public.visits add constraint visits_staff_fk
  foreign key (staff_id, salon_id) references public.staff (id, salon_id) on delete set null (staff_id);
alter table public.visits drop constraint if exists visits_menu_fk;
alter table public.visits add constraint visits_menu_fk
  foreign key (menu_id, salon_id) references public.menus (id, salon_id) on delete set null (menu_id);

-- リペア案内の対象者：周期は「来店記録の次回周期 → 顧客の設定 → メニューの周期 → 店の初期値」の順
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
    select distinct on (v.customer_id) v.customer_id, v.id as visit_id, v.visited_at, v.next_repair_days, v.menu_id
    from public.visits v
    order by v.customer_id, v.visited_at desc, v.created_at desc
  )
  select c.salon_id, c.id, c.name, c.line_user_id, l.visit_id, l.visited_at
  from latest l
  join public.customers c on c.id = l.customer_id
  join public.salons s on s.id = c.salon_id
  left join public.menus m on m.id = l.menu_id
  where public.salon_status_active(s.subscription_status, s.beta_ends_at)
    and s.line_access_token is not null
    and c.line_user_id is not null
    and not c.line_blocked
    and not c.notify_opt_out
    and c.notify_consent_at is not null
    and c.archived_at is null
    and l.visited_at + coalesce(l.next_repair_days, c.repair_days, m.repair_days, s.default_repair_days) <= p_today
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
