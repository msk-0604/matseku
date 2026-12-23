-- =========================================================
-- P1-4：KPI の集計用（読み取りのみ）
-- =========================================================

-- 同じスタッフの有効な予約で、時間が重なっている組の数（DBの制約があるため常に0のはず）
create or replace function public.count_overlapping_bookings()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::int
  from public.bookings a
  join public.bookings b
    on a.id < b.id
   and a.staff_id = b.staff_id
   and a.status in ('confirmed', 'completed')
   and b.status in ('confirmed', 'completed')
   and a.starts_at < b.ends_at
   and b.starts_at < a.ends_at
$$;
revoke all on function public.count_overlapping_bookings() from public, anon, authenticated;
grant execute on function public.count_overlapping_bookings() to service_role;
