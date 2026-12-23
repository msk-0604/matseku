import { describe, expect, it } from "vitest";
import { generateSlots } from "@/lib/slot-generator";
import { jstTime } from "@/lib/date";

const hours = [{ weekday: 1, opens_at: "10:00:00", closes_at: "18:00:00", break_start: "13:00:00", break_end: "14:00:00" }];
const times = (r: { starts_at: string }[]) => r.map((s) => jstTime(s.starts_at));

describe("営業時間から空き枠を作る", () => {
  it("休憩をはさんで、施術時間ごとに作る（2026-12-21 は月曜）", () => {
    const r = generateSlots({ fromDate: "2026-12-21", days: 1, durationMin: 90, hours, blocked: [], nowIso: "2026-01-01T00:00:00Z" });
    // 10:00, 11:30, (13:00は休憩) 14:00, 15:30 → 17:00+90=18:30 は閉店後なので作らない
    expect(times(r)).toEqual(["10:00", "11:30", "14:00", "15:30"]);
  });

  it("定休日には作らない", () => {
    const r = generateSlots({ fromDate: "2026-12-22", days: 1, durationMin: 60, hours, blocked: [], nowIso: "2026-01-01T00:00:00Z" });
    expect(r).toEqual([]);
  });

  it("休業や既存の枠と重なるもの、過去のものは作らない", () => {
    const r = generateSlots({
      fromDate: "2026-12-21",
      days: 1,
      durationMin: 60,
      hours,
      blocked: [{ starts_at: "2026-12-21T05:00:00.000Z", ends_at: "2026-12-21T06:00:00.000Z" }], // 14:00〜15:00
      nowIso: "2026-12-21T01:30:00.000Z", // 10:30 時点
    });
    expect(times(r)).toEqual(["11:00", "12:00", "15:00", "16:00", "17:00"]);
  });
});
