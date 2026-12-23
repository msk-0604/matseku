import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Menu, Staff } from "@/lib/types";

/** 店舗のスタッフとメニュー（有効なものを並び順で） */
export async function loadStaffAndMenus(supabase: SupabaseClient, opts: { includeInactive?: boolean } = {}) {
  let staffQ = supabase.from("staff").select("id, name, sort_order, is_active").order("sort_order").order("created_at");
  let menuQ = supabase.from("menus").select("id, name, duration_min, price, repair_days, is_active, sort_order").order("sort_order").order("created_at");
  if (!opts.includeInactive) {
    staffQ = staffQ.eq("is_active", true);
    menuQ = menuQ.eq("is_active", true);
  }
  const [{ data: staff }, { data: menus }] = await Promise.all([staffQ, menuQ]);
  return { staff: (staff ?? []) as Staff[], menus: (menus ?? []) as Menu[] };
}

/** Postgres の排他制約違反（二重予約） */
export function isOverlapError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23P01";
}
