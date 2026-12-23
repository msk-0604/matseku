export type FreeSlot = { id: string; staff_id: string; starts_at: string; ends_at: string };

/**
 * 施術時間（分）が入る開始時刻の一覧。
 * 同じスタッフの空き枠が切れ目なく続いていれば、つなげて長い施術も入れられる。
 * 同じ時刻に複数のスタッフが空いていれば、最初の1つだけ返す（お客さまにはスタッフを選ばせない）。
 */
export function availableStarts(slots: FreeSlot[], durationMin: number | null): FreeSlot[] {
  const byStaff = new Map<string, FreeSlot[]>();
  for (const s of slots) byStaff.set(s.staff_id, [...(byStaff.get(s.staff_id) ?? []), s]);
  for (const list of byStaff.values()) list.sort((a, b) => a.starts_at.localeCompare(b.starts_at));

  const ok: FreeSlot[] = [];
  for (const list of byStaff.values()) {
    for (let i = 0; i < list.length; i++) {
      const start = new Date(list[i].starts_at).getTime();
      const need = durationMin == null ? new Date(list[i].ends_at).getTime() : start + durationMin * 60_000;
      let covered = new Date(list[i].ends_at).getTime();
      for (let j = i + 1; covered < need && j < list.length; j++) {
        if (new Date(list[j].starts_at).getTime() !== covered) break; // 切れ目があればつなげない
        covered = new Date(list[j].ends_at).getTime();
      }
      if (covered >= need) ok.push(list[i]);
    }
  }
  const seen = new Set<string>();
  return ok
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .filter((s) => (seen.has(s.starts_at) ? false : (seen.add(s.starts_at), true)));
}
