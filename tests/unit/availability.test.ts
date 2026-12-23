import { describe, expect, it } from "vitest";
import { availableStarts, type FreeSlot } from "@/lib/availability";

const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 5, h, m)).toISOString();
const slot = (id: string, staff: string, h1: number, h2: number): FreeSlot => ({ id, staff_id: staff, starts_at: at(h1), ends_at: at(h2) });

describe("メニューの時間が入る開始時刻", () => {
  const slots = [slot("a", "A", 1, 2), slot("b", "A", 2, 3), slot("c", "A", 4, 5), slot("d", "B", 1, 2)];
  it("メニューなしなら枠のまま（同じ時刻は1つにまとめる）", () => {
    expect(availableStarts(slots, null).map((s) => s.id)).toEqual(["a", "b", "c"]);
  });
  it("120分なら、続いている枠の先頭だけ", () => {
    expect(availableStarts(slots, 120).map((s) => s.id)).toEqual(["a"]);
  });
  it("切れ目がある枠はつなげない", () => {
    expect(availableStarts([slot("x", "A", 1, 2), slot("y", "A", 3, 4)], 120)).toEqual([]);
  });
  it("別のスタッフの枠はつなげない", () => {
    expect(availableStarts([slot("x", "A", 1, 2), slot("y", "B", 2, 3)], 120)).toEqual([]);
  });
});
