import { describe, expect, it } from "vitest";
import { betaDaysLeft, isActiveStatus } from "@/lib/billing";

describe("契約状態", () => {
  const now = new Date("2026-12-20T03:00:00Z");
  it("支払い有効・ベータ期間中は有効", () => {
    expect(isActiveStatus("active", null, now)).toBe(true);
    expect(isActiveStatus("beta", "2027-01-19T03:00:00Z", now)).toBe(true);
  });
  it("ベータ終了・解約は無効", () => {
    expect(isActiveStatus("beta", "2026-12-20T02:59:00Z", now)).toBe(false);
    expect(isActiveStatus("beta_expired", null, now)).toBe(false);
    expect(isActiveStatus("canceled", null, now)).toBe(false);
  });
  it("残り日数（日本時間）", () => {
    // 2026-12-20 12:00 JST 時点で、2026-12-27 12:00 JST に終わる → 最終日は12/27 → 残り7日
    expect(betaDaysLeft("2026-12-27T03:00:00Z", now)).toBe(7);
    // 12/21 0:00 JST ちょうどに終わる → 最終日は12/20 → 当日（0）
    expect(betaDaysLeft("2026-12-20T15:00:00Z", now)).toBe(0);
  });
});
