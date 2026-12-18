import { addDays, jstToIso } from "./date";

type Hours = { weekday: number; opens_at: string; closes_at: string; break_start: string | null; break_end: string | null };
type Range = { starts_at: string; ends_at: string };

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const overlaps = (a: Range, b: Range) => a.starts_at < b.ends_at && a.ends_at > b.starts_at;

/**
 * 営業時間から空き枠の候補を作る（日本時間）。
 * 休憩・休業・既存の枠と重なるもの、現在より前のものは作らない。
 */
export function generateSlots(input: {
  fromDate: string; // YYYY-MM-DD（この日を含む）
  days: number;
  durationMin: number;
  hours: Hours[];
  blocked: Range[]; // 休業・既存の枠など（ISO）
  nowIso: string;
}): Range[] {
  const byDay = new Map(input.hours.map((h) => [h.weekday, h]));
  const out: Range[] = [];
  for (let i = 0; i < input.days; i++) {
    const date = addDays(input.fromDate, i);
    const h = byDay.get(new Date(`${date}T00:00:00Z`).getUTCDay());
    if (!h) continue;
    const open = toMin(h.opens_at);
    const close = toMin(h.closes_at);
    const bs = h.break_start ? toMin(h.break_start) : null;
    const be = h.break_end ? toMin(h.break_end) : null;
    let t = open;
    while (t + input.durationMin <= close) {
      // 休憩にかかる場合は休憩明けから
      if (bs != null && be != null && t < be && t + input.durationMin > bs) {
        t = be;
        continue;
      }
      const slot = { starts_at: jstToIso(date, toHHMM(t)), ends_at: jstToIso(date, toHHMM(t + input.durationMin)) };
      if (slot.starts_at > input.nowIso && !input.blocked.some((b) => overlaps(slot, b)) && !out.some((o) => overlaps(slot, o))) {
        out.push(slot);
      }
      t += input.durationMin;
    }
  }
  return out;
}
