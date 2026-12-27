import { describe, expect, it } from "vitest";
import { reminderBlockers, resolveRepairCycle } from "@/lib/repair-cycle";

describe("リペア周期の決まり方", () => {
  it("来店記録 → お客さま → メニュー → お店 の順", () => {
    expect(resolveRepairCycle({ visitDays: 28, customerDays: 25, menuDays: 30, salonDays: 21 })).toEqual({ days: 28, source: "visit" });
    expect(resolveRepairCycle({ visitDays: null, customerDays: 25, menuDays: 30, salonDays: 21 })).toEqual({ days: 25, source: "customer" });
    expect(resolveRepairCycle({ visitDays: null, customerDays: null, menuDays: 30, salonDays: 21 })).toEqual({ days: 30, source: "menu" });
    expect(resolveRepairCycle({ visitDays: undefined, customerDays: null, menuDays: null, salonDays: 21 })).toEqual({ days: 21, source: "salon" });
  });
});

describe("自動案内が届かない理由", () => {
  const ok = {
    hasVisit: true,
    lineUserId: "U1",
    lineBlocked: false,
    notifyOptOut: false,
    notifyConsentAt: "2026-12-01T00:00:00Z",
    archived: false,
    hasUpcomingBooking: false,
    alreadySentForLastVisit: false,
  };
  it("条件がそろえば理由なし", () => expect(reminderBlockers(ok)).toEqual([]));
  it("予約済み・配信停止・未連携はそれぞれ理由になる", () => {
    expect(reminderBlockers({ ...ok, hasUpcomingBooking: true })[0]).toContain("予約");
    expect(reminderBlockers({ ...ok, notifyOptOut: true })[0]).toContain("配信を停止");
    expect(reminderBlockers({ ...ok, lineUserId: null })[0]).toContain("LINE連携");
    expect(reminderBlockers({ ...ok, lineBlocked: true })[0]).toContain("ブロック");
    expect(reminderBlockers({ ...ok, notifyConsentAt: null })[0]).toContain("同意");
  });
});
