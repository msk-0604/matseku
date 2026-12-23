"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { addDays, jstToIso, todayJst } from "@/lib/date";
import { generateSlots } from "@/lib/slot-generator";

export type SlotFormState = { ok?: boolean; error?: string; message?: string };

const schema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日付を選んでください"),
    start: z.string().regex(/^\d{2}:\d{2}$/, "開始時刻を選んでください"),
    end: z.string().regex(/^\d{2}:\d{2}$/, "終了時刻を選んでください"),
    repeat: z.coerce.number().int().min(1).max(12),
    staff_id: z.string().transform((v) => (v === "" ? null : v)).refine((v) => v === null || z.uuid().safeParse(v).success),
  })
  .refine((v) => v.end > v.start, { message: "終了時刻は開始時刻より後にしてください" });

/** 空き枠を追加（毎週くり返しも可）。既存の枠と重なる日はスキップする */
export async function addSlots(_prev: SlotFormState, fd: FormData): Promise<SlotFormState> {
  const { supabase } = await requireSalon();
  const parsed = schema.safeParse({
    date: fd.get("date"),
    start: fd.get("start"),
    end: fd.get("end"),
    repeat: fd.get("repeat") ?? "1",
    staff_id: String(fd.get("staff_id") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const { date, start, end, repeat, staff_id } = parsed.data;

  const candidates = Array.from({ length: repeat }, (_, i) => {
    const d = addDays(date, i * 7);
    return { starts_at: jstToIso(d, start), ends_at: jstToIso(d, end) };
  }).filter((c) => new Date(c.starts_at).getTime() > Date.now());
  if (!candidates.length) return { error: "過去の日時には枠を作れません" };

  let existingQ = supabase
    .from("slots")
    .select("starts_at, ends_at")
    .lt("starts_at", candidates.at(-1)!.ends_at)
    .gt("ends_at", candidates[0].starts_at);
  if (staff_id) existingQ = existingQ.eq("staff_id", staff_id);
  const { data: existing, error: exErr } = await existingQ;
  if (exErr) return { error: exErr.message };

  const overlaps = (c: { starts_at: string; ends_at: string }) =>
    (existing ?? []).some((e) => new Date(e.starts_at) < new Date(c.ends_at) && new Date(e.ends_at) > new Date(c.starts_at));
  const rows = candidates.filter((c) => !overlaps(c));
  const skipped = candidates.length - rows.length;

  if (rows.length) {
    const { error } = await supabase.from("slots").insert(rows.map((r) => ({ ...r, staff_id })));
    if (error) return { error: `保存できませんでした（${error.message}）` };
  }
  revalidatePath("/app/slots");
  return {
    ok: true,
    message: `${rows.length}枠を追加しました${skipped ? `（${skipped}枠は既存の枠と重なるためスキップ）` : ""}`,
  };
}

export async function deleteSlot(slotId: string) {
  const { supabase } = await requireSalon();
  // 予約が入っている枠は消さない
  await supabase.from("slots").delete().eq("id", slotId).eq("is_booked", false);
  revalidatePath("/app/slots");
}

/** 営業時間から空き枠をまとめて作る（休憩・休業・既存の枠と重なる時間は作らない） */
export async function generateSlotsFromHours(_prev: SlotFormState, fd: FormData): Promise<SlotFormState> {
  const { supabase } = await requireSalon();
  const weeks = Number(fd.get("weeks"));
  const duration = Number(fd.get("duration"));
  const staffRaw = String(fd.get("staff_id") ?? "");
  const staffId = staffRaw && z.uuid().safeParse(staffRaw).success ? staffRaw : null;
  if (![1, 2, 4, 8].includes(weeks)) return { error: "期間を選んでください" };
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) return { error: "枠の長さを選んでください" };

  const { data: hours } = await supabase.from("business_hours").select("weekday, opens_at, closes_at, break_start, break_end");
  if (!hours?.length) return { error: "先に「設定 → 営業時間・休業日」で営業時間を登録してください" };

  const from = addDays(todayJst(), 1);
  const days = weeks * 7;
  const fromIso = jstToIso(from, "00:00");
  const toIso = jstToIso(addDays(from, days), "00:00");

  let slotQ = supabase.from("slots").select("starts_at, ends_at").gte("ends_at", fromIso).lt("starts_at", toIso);
  if (staffId) slotQ = slotQ.eq("staff_id", staffId);
  const closureQ = supabase.from("closures").select("starts_at, ends_at, staff_id").lt("starts_at", toIso).gt("ends_at", fromIso);
  const [{ data: existing }, { data: closures }] = await Promise.all([slotQ, closureQ]);
  const blocked = [
    ...(existing ?? []),
    ...((closures ?? []) as { starts_at: string; ends_at: string; staff_id: string | null }[]).filter((c) => !c.staff_id || !staffId || c.staff_id === staffId),
  ];

  const rows = generateSlots({ fromDate: from, days, durationMin: duration, hours, blocked, nowIso: new Date().toISOString() });
  if (!rows.length) return { ok: true, message: "新しく作れる枠はありませんでした（すでに枠があるか、休業日です）" };
  const { error } = await supabase.from("slots").insert(rows.map((r) => ({ ...r, staff_id: staffId })));
  if (error) return { error: `保存できませんでした（${error.message}）` };
  revalidatePath("/app/slots");
  return { ok: true, message: `${rows.length}枠を作りました（明日から${weeks}週間）` };
}
