import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SALON_NAME, getSetupStatus } from "@/lib/setup";
import type { Salon } from "@/lib/types";

/** テーブルごとの件数を返すだけの Supabase の代わり */
function fakeSupabase(counts: Record<string, number>): SupabaseClient {
  const query = (table: string) => {
    const q = {
      eq: () => q,
      then: (resolve: (v: { count: number }) => void) => resolve({ count: counts[table] ?? 0 }),
    };
    return q;
  };
  return { from: (table: string) => ({ select: () => query(table) }) } as unknown as SupabaseClient;
}

const base = {
  name: DEFAULT_SALON_NAME,
  line_connected_at: null,
  line_basic_id: null,
  line_webhook_verified_at: null,
  test_sent_at: null,
} as unknown as Salon;

describe("初期設定ウィザードの進み具合", () => {
  it("何もしていない", async () => {
    const s = await getSetupStatus(fakeSupabase({}), base);
    expect(s.done).toBe(0);
    expect(s.complete).toBe(false);
  });
  it("LINEはトークンと応答設定の確認がそろって完了", async () => {
    const connected = { ...base, name: "A店", line_connected_at: "2026-12-01T00:00:00Z", line_basic_id: "@abc" } as Salon;
    let s = await getSetupStatus(fakeSupabase({}), connected);
    expect(s.steps).toEqual([true, false, false, false, false]);
    s = await getSetupStatus(fakeSupabase({}), { ...connected, line_webhook_verified_at: "2026-12-01T00:00:00Z" } as Salon);
    expect(s.steps[1]).toBe(true);
  });
  it("すべて完了", async () => {
    const salon = {
      ...base, name: "A店", line_connected_at: "x", line_basic_id: "@abc", line_webhook_verified_at: "x", test_sent_at: "x",
    } as Salon;
    const s = await getSetupStatus(fakeSupabase({ slots: 3, events: 1, menus: 2, business_hours: 6 }), salon);
    expect(s.steps).toEqual([true, true, true, true, true]);
    expect(s.complete).toBe(true);
  });
  it("メニューだけ・営業時間だけでは未完了", async () => {
    const s = await getSetupStatus(fakeSupabase({ menus: 2 }), base);
    expect(s.menusHours).toBe(false);
  });
});
