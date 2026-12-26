import { describe, expect, it } from "vitest";
import { changeRate, computeMonthlyReport } from "@/lib/salon-report";

const v = (c: string, d: string, price: number | null = 6000, booking_id: string | null = null) => ({ customer_id: c, visited_at: d, price, booking_id });

describe("月次レポートの計算", () => {
  const allVisits = [
    v("A", "2026-10-05"), v("A", "2026-11-03"), // A：10月が初来店、11月に再来店（29日後）
    v("B", "2026-10-20"),                       // B：10月が初来店、再来店なし
    v("C", "2026-11-10", 8000, "bk1"),          // C：11月が初来店（案内からの予約…ではないが予約経由）
    v("D", "2026-09-01"), v("D", "2026-11-20", 7000, "bk2"), // D：リピーター、案内からの予約で来店
  ];
  const bookings = [
    { id: "bk1", source: "direct", status: "completed", created_at: "2026-11-01T00:00:00Z" },
    { id: "bk2", source: "reminder", status: "completed", created_at: "2026-11-15T00:00:00Z" },
    { id: "bk3", source: "reminder", status: "canceled", created_at: "2026-11-16T00:00:00Z" },
  ];
  const reminders = [
    { status: "sent", sent_at: "2026-11-14T01:00:00Z" },
    { status: "sent", sent_at: "2026-11-15T01:00:00Z" },
    { status: "failed", sent_at: "2026-11-15T01:00:00Z" },
  ];
  const r = computeMonthlyReport({ month: "2026-11", today: "2026-12-20", allVisits, bookings, reminders });

  it("来店・売上・新規/リピーター", () => {
    expect(r.visits).toBe(3);
    expect(r.customers).toBe(3);
    expect(r.sales).toBe(6000 + 8000 + 7000);
    expect(r.newCustomers).toBe(1); // C
    expect(r.repeaters).toBe(2); // A, D
  });
  it("前月の新規の45日以内の再来店率", () => {
    expect(r.newReturnRate).toEqual({ returned: 1, base: 2 }); // A は戻った、B は戻っていない
  });
  it("案内経由：取り消しは数えず、来店記録の金額だけを売上にする", () => {
    expect(r.reminderBookings).toBe(1);
    expect(r.reminderVisits).toBe(1);
    expect(r.reminderSales).toBe(7000);
    expect(r.remindersSent).toBe(2);
    expect(r.conversion).toEqual({ booked: 1, sent: 2 });
    expect(r.roiMultiple).toBe(0.9);
  });
  it("45日たっていない新規は再来店率の分母に入れない", () => {
    // 11/25時点：A（10/5初来店）は45日たっているので分母に入る。B（10/20初来店）はまだなので入らない
    const early = computeMonthlyReport({ month: "2026-11", today: "2026-11-25", allVisits, bookings, reminders });
    expect(early.newReturnRate).toEqual({ returned: 1, base: 1 });
    const tooEarly = computeMonthlyReport({ month: "2026-11", today: "2026-11-10", allVisits, bookings, reminders });
    expect(tooEarly.newReturnRate).toBeNull();
  });
  it("前月比", () => {
    expect(changeRate(120, 100)).toBe(20);
    expect(changeRate(5, 0)).toBeNull();
  });
});

describe("欠けたデータ", () => {
  it("日時がない予約・案内があっても計算できる", () => {
    const r = computeMonthlyReport({
      month: "2026-11",
      today: "2026-12-01",
      allVisits: [],
      bookings: [{ id: "x", source: "reminder", status: "confirmed", created_at: undefined as unknown as string }],
      reminders: [{ status: "sent", sent_at: null }],
    });
    expect(r.reminderBookings).toBe(0);
  });
});

describe("月次レポート：予約時点の金額と来店売上を分ける", async () => {
  const { YEARLY_FEE_PER_MONTH, monthlyFeeFor } = await import("@/lib/salon-report");
  const allVisits = [v("D", "2026-11-20", 7000, "bk2"), v("E", "2026-11-25", 6000, "bk4")];
  const bookings = [
    { id: "bk2", source: "reminder", status: "completed", created_at: "2026-11-15T00:00:00Z", customer_id: "D", menu_price: 8800 },
    { id: "bk3", source: "reminder", status: "canceled", created_at: "2026-11-16T00:00:00Z", customer_id: "F", menu_price: 6600 },
    { id: "bk4", source: "reminder", status: "completed", created_at: "2026-11-18T00:00:00Z", customer_id: "E", menu_price: 6600 },
    { id: "bk5", source: "reminder", status: "confirmed", created_at: "2026-11-28T00:00:00Z", customer_id: "D", menu_price: 6600 },
  ];
  const r = computeMonthlyReport({ month: "2026-11", today: "2026-12-20", allVisits, bookings, reminders: [], fee: 7480 });
  it("予約時点の金額は取り消しを除いたメニュー料金の合計、来店売上は来店記録の金額", () => {
    expect(r.reminderBookingSales).toBe(8800 + 6600 + 6600);
    expect(r.reminderSales).toBe(7000 + 6000);
  });
  it("人数は重複なしで数える", () => {
    expect(r.reminderBookings).toBe(3);
    expect(r.reminderBookingCustomers).toBe(2); // D, E
    expect(r.reminderVisitCustomers).toBe(2);
  });
  it("倍率は来店売上 ÷ 利用料金。年額プランは12で割る", () => {
    expect(r.roiMultiple).toBe(Math.round((13000 / 7480) * 10) / 10);
    expect(monthlyFeeFor("yearly")).toBe(YEARLY_FEE_PER_MONTH);
    expect(YEARLY_FEE_PER_MONTH).toBe(6233);
    expect(monthlyFeeFor("monthly")).toBe(7480);
  });
});
