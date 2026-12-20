import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Salon } from "@/lib/types";

export const DEFAULT_SALON_NAME = "マイサロン";

/** トークンとシークレットが保存され、公式アカウントの情報を取得できている */
export function lineConnected(salon: Pick<Salon, "line_connected_at" | "line_basic_id">): boolean {
  return Boolean(salon.line_connected_at && salon.line_basic_id);
}

export type SetupStatus = {
  info: boolean; // 1. 店舗情報
  line: boolean; // 2. LINE接続（トークン・シークレット）
  lineResponse: boolean; // 2. LINE応答設定（確認コードで確認）
  menusHours: boolean; // 3. メニュー・営業時間
  repairDays: boolean; // 4. リペア周期
  slots: boolean; // 4. 予約枠
  testSent: boolean; // 5. テスト配信
  steps: [boolean, boolean, boolean, boolean, boolean];
  done: number;
  total: number;
  complete: boolean;
};

/** 初期設定ウィザード（5ステップ）の進み具合 */
export async function getSetupStatus(supabase: SupabaseClient, salon: Salon): Promise<SetupStatus> {
  const [{ count: slotCount }, { count: repairEvents }, { count: menuCount }, { count: hourCount }] = await Promise.all([
    supabase.from("slots").select("id", { count: "exact", head: true }),
    supabase.from("events").select("id", { count: "exact", head: true }).eq("type", "setup_repair_days"),
    supabase.from("menus").select("id", { count: "exact", head: true }).eq("is_active", true),
    supabase.from("business_hours").select("weekday", { count: "exact", head: true }),
  ]);
  const s = {
    info: salon.name.trim() !== "" && salon.name !== DEFAULT_SALON_NAME,
    line: lineConnected(salon),
    lineResponse: Boolean(salon.line_webhook_verified_at),
    menusHours: (menuCount ?? 0) > 0 && (hourCount ?? 0) > 0,
    repairDays: (repairEvents ?? 0) > 0,
    slots: (slotCount ?? 0) > 0,
    testSent: Boolean(salon.test_sent_at),
  };
  const steps: SetupStatus["steps"] = [s.info, s.line && s.lineResponse, s.menusHours, s.repairDays && s.slots, s.testSent];
  const done = steps.filter(Boolean).length;
  return { ...s, steps, done, total: 5, complete: done === 5 };
}
