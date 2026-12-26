import { describe, expect, it } from "vitest";
import { bookingReminderText } from "@/lib/booking-reminder";
import { lowPriorityAllowed, reserveForRepair } from "@/lib/push-limit";

describe("前日リマインドの文面", () => {
  const v = { name: "テストさん", salonName: "Lash Salon", startsAt: "2026-12-27T04:30:00Z", endsAt: "2026-12-27T06:00:00Z", menu: "付け放題", changeUrl: "https://x/r/t" };
  it("標準の文面：日時（日本時間）・メニュー・変更のリンク。敬称は二重にしない", () => {
    const t = bookingReminderText(null, v);
    expect(t).toContain("テストさま");
    expect(t).not.toContain("さんさま");
    expect(t).toContain("13:30〜15:00");
    expect(t).toContain("付け放題");
    expect(t.endsWith("https://x/r/t")).toBe(true);
  });
  it("店舗の文面に差し込む", () => {
    expect(bookingReminderText("{サロン名}です。{日時}", v)).toMatch(/^Lash Salonです。.*13:30/);
  });
});

describe("優先度の低い配信は、リペア案内の分を残す", () => {
  it("上限の15%（最低10通）を残す", () => {
    expect(reserveForRepair(190)).toBe(28);
    expect(reserveForRepair(50)).toBe(10);
    expect(lowPriorityAllowed({ remaining: 29, cap: 190 })).toBe(true);
    expect(lowPriorityAllowed({ remaining: 28, cap: 190 })).toBe(false);
  });
});

describe("来なくなったお客さまへの文面", async () => {
  const { renderLapsedText } = await import("@/lib/lapsed-text");
  it("差し込みと敬称", () => {
    const t = renderLapsedText(null, { name: "山田さん", salonName: "S", days: 62 });
    expect(t).toContain("山田さま");
    expect(t).toContain("62日");
    expect(renderLapsedText("{サロン名}の{名前}さま", { name: "山田", salonName: "S", days: 1 })).toBe("Sの山田さま");
  });
});
