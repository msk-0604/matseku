"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { jstToIso } from "@/lib/date";

export type ScheduleState = { ok?: boolean; error?: string; message?: string };

const uuid = z.uuid();
const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").normalize("NFKC").trim();
  return s === "" ? null : Number(s);
};

// ---------------------------------------------------------------------------
// スタッフ
// ---------------------------------------------------------------------------
export async function saveStaff(_prev: ScheduleState, fd: FormData): Promise<ScheduleState> {
  const { supabase } = await requireSalon();
  const id = String(fd.get("id") ?? "");
  const name = String(fd.get("name") ?? "").trim();
  const isActive = fd.get("is_active") !== "off";
  if (!name || name.length > 50) return { error: "名前を入力してください（50文字以内）" };

  if (id) {
    if (!uuid.safeParse(id).success) return { error: "不正なリクエストです" };
    if (!isActive) {
      const { count } = await supabase.from("staff").select("id", { count: "exact", head: true }).eq("is_active", true).neq("id", id);
      if (!count) return { error: "スタッフは最低1人必要です" };
    }
    const { error } = await supabase.from("staff").update({ name, is_active: isActive }).eq("id", id);
    if (error) return { error: `保存できませんでした（${error.message}）` };
  } else {
    const { count } = await supabase.from("staff").select("id", { count: "exact", head: true });
    const { error } = await supabase.from("staff").insert({ name, sort_order: count ?? 0 });
    if (error) return { error: `保存できませんでした（${error.message}）` };
  }
  revalidatePath("/app/settings/staff");
  return { ok: true, message: "保存しました" };
}

// ---------------------------------------------------------------------------
// メニュー
// ---------------------------------------------------------------------------
const menuSchema = z.object({
  name: z.string().trim().min(1, "メニュー名を入力してください").max(50),
  duration_min: z.number({ message: "施術時間を入力してください" }).int().min(15, "施術時間は15〜480分").max(480, "施術時間は15〜480分"),
  price: z.number().int().min(0).max(1_000_000).nullable(),
  repair_days: z.number().int().min(7, "リペア周期は7〜90日").max(90, "リペア周期は7〜90日").nullable(),
  is_active: z.boolean(),
});

export async function saveMenu(_prev: ScheduleState, fd: FormData): Promise<ScheduleState> {
  const { supabase } = await requireSalon();
  const id = String(fd.get("id") ?? "");
  const parsed = menuSchema.safeParse({
    name: String(fd.get("name") ?? ""),
    duration_min: num(fd.get("duration_min")),
    price: num(fd.get("price")),
    repair_days: num(fd.get("repair_days")),
    is_active: fd.get("is_active") !== "off",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };

  if (id) {
    if (!uuid.safeParse(id).success) return { error: "不正なリクエストです" };
    const { error } = await supabase.from("menus").update(parsed.data).eq("id", id);
    if (error) return { error: `保存できませんでした（${error.message}）` };
  } else {
    const { count } = await supabase.from("menus").select("id", { count: "exact", head: true });
    const { error } = await supabase.from("menus").insert({ ...parsed.data, sort_order: count ?? 0 });
    if (error) return { error: `保存できませんでした（${error.message}）` };
  }
  revalidatePath("/app/settings/menus");
  return { ok: true, message: "保存しました" };
}

// ---------------------------------------------------------------------------
// 営業時間・受付締切
// ---------------------------------------------------------------------------
const time = /^\d{2}:\d{2}$/;

export async function saveHours(_prev: ScheduleState, fd: FormData): Promise<ScheduleState> {
  const { supabase, salon } = await requireSalon();
  const rows: { weekday: number; opens_at: string; closes_at: string; break_start: string | null; break_end: string | null }[] = [];
  const closedDays: number[] = [];

  for (let d = 0; d < 7; d++) {
    if (fd.get(`open_${d}`) !== "on") {
      closedDays.push(d);
      continue;
    }
    const opens = String(fd.get(`opens_${d}`) ?? "");
    const closes = String(fd.get(`closes_${d}`) ?? "");
    const bs = String(fd.get(`break_start_${d}`) ?? "");
    const be = String(fd.get(`break_end_${d}`) ?? "");
    if (!time.test(opens) || !time.test(closes) || closes <= opens) return { error: "営業時間は「開始 < 終了」で入力してください" };
    if ((bs && !be) || (!bs && be)) return { error: "休憩は開始と終了の両方を入力してください" };
    if (bs && (!time.test(bs) || !time.test(be) || be <= bs || bs < opens || be > closes)) {
      return { error: "休憩は営業時間の中で「開始 < 終了」で入力してください" };
    }
    rows.push({ weekday: d, opens_at: opens, closes_at: closes, break_start: bs || null, break_end: be || null });
  }

  const lead = num(fd.get("booking_lead_minutes"));
  if (lead == null || !Number.isInteger(lead) || lead < 0 || lead > 10080) return { error: "受付締切を選んでください" };

  if (rows.length) {
    const { error } = await supabase.from("business_hours").upsert(rows.map((r) => ({ ...r, salon_id: salon.id })), { onConflict: "salon_id,weekday" });
    if (error) return { error: `保存できませんでした（${error.message}）` };
  }
  if (closedDays.length) await supabase.from("business_hours").delete().in("weekday", closedDays);
  const { error } = await supabase.from("salons").update({ booking_lead_minutes: lead }).eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };

  revalidatePath("/app/settings/hours");
  return { ok: true, message: "保存しました" };
}

// ---------------------------------------------------------------------------
// 臨時休業・休憩
// ---------------------------------------------------------------------------
export async function addClosure(_prev: ScheduleState, fd: FormData): Promise<ScheduleState> {
  const { supabase } = await requireSalon();
  const date = String(fd.get("date") ?? "");
  const endDate = String(fd.get("end_date") ?? "") || date;
  const allDay = fd.get("all_day") === "on";
  const start = allDay ? "00:00" : String(fd.get("start") ?? "");
  const end = allDay ? "00:00" : String(fd.get("end") ?? "");
  const staffId = String(fd.get("staff_id") ?? "");
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 100) || null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return { error: "日付を選んでください" };
  if (!allDay && (!time.test(start) || !time.test(end))) return { error: "時間を入力してください" };

  const startsAt = jstToIso(date, start);
  // 終日なら最終日の翌日0時まで
  const endsAt = allDay
    ? new Date(new Date(jstToIso(endDate, "00:00")).getTime() + 86_400_000).toISOString()
    : jstToIso(endDate, end);
  if (endsAt <= startsAt) return { error: "終了は開始より後にしてください" };

  const { error } = await supabase.from("closures").insert({
    starts_at: startsAt,
    ends_at: endsAt,
    staff_id: staffId && uuid.safeParse(staffId).success ? staffId : null,
    reason,
  });
  if (error) return { error: `保存できませんでした（${error.message}）` };
  revalidatePath("/app/settings/hours");
  revalidatePath("/app/slots");
  return { ok: true, message: "追加しました。この時間はLINEからの予約を受け付けません" };
}

export async function deleteClosure(id: string) {
  const { supabase } = await requireSalon();
  if (!uuid.safeParse(id).success) return;
  await supabase.from("closures").delete().eq("id", id);
  revalidatePath("/app/settings/hours");
  revalidatePath("/app/slots");
}
