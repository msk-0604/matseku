"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { jstTime, jstToIso, todayJst } from "@/lib/date";
import { stripHonorific, toHiragana } from "@/lib/text";
import { isOverlapError } from "@/lib/schedule";
import { after } from "next/server";
import { notifyWaitlist } from "@/lib/waitlist";
import { createAdminClient } from "@/lib/supabase/admin";

export async function cancelBooking(bookingId: string) {
  const { supabase, salon } = await requireSalon();
  const { data: before } = await supabase.from("bookings").select("starts_at, ends_at").eq("id", bookingId).maybeSingle();
  const { error } = await supabase.rpc("cancel_booking", { p_booking_id: bookingId });
  if (error) throw new Error(`取り消せませんでした（${error.message}）`);
  await supabase.from("events").insert({ salon_id: salon.id, type: "booking_canceled", props: {} });
  // 空いた時間をキャンセル待ちのお客さまに案内する（画面の応答のあとで）
  if (before) after(() => notifyWaitlist(createAdminClient(), salon.id, before.starts_at as string, before.ends_at as string));
  revalidatePath("/app/bookings");
  revalidatePath("/app/slots");
}

export type BookingFormState = { error?: string };

const uuid = z.uuid();
const optionalUuid = z
  .string()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || uuid.safeParse(v).success, "不正なリクエストです");

const bookingSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日付を選んでください"),
  start: z.string().regex(/^\d{2}:\d{2}$/, "開始時刻を選んでください"),
  duration: z.coerce.number().int().min(15, "所要時間を選んでください").max(480),
  channel: z.enum(["phone", "hotpepper", "line", "other"]),
  staff_id: optionalUuid,
  menu_id: optionalUuid,
  note: z
    .string()
    .trim()
    .max(500, "メモは500文字以内にしてください")
    .transform((v) => (v === "" ? null : v)),
});

/** 重なっている予約の説明（「青木さん（14:00〜15:30）」） */
async function describeOverlap(
  supabase: Awaited<ReturnType<typeof requireSalon>>["supabase"],
  staffId: string | null,
  startsAt: string,
  endsAt: string,
  exceptId: string | null,
): Promise<string> {
  let q = supabase
    .from("bookings")
    .select("id, starts_at, ends_at, staff_id, customers(name)")
    .in("status", ["confirmed", "completed"])
    .lt("starts_at", endsAt)
    .gt("ends_at", startsAt)
    .limit(3);
  if (staffId) q = q.eq("staff_id", staffId);
  if (exceptId) q = q.neq("id", exceptId);
  const { data } = await q;
  const list = (data ?? []).map(
    (o) => `${(o.customers as unknown as { name: string } | null)?.name ?? ""}さん（${jstTime(o.starts_at as string)}〜${jstTime(o.ends_at as string)}）`,
  );
  return list.length ? `${list.join("、")}の予約と時間が重なるため登録できません。時間かスタッフを変えてください。` : "ほかの予約と時間が重なるため登録できません。";
}

/**
 * サロンが予約を登録・変更する（電話・ホットペッパーなど。空き枠がなくてもOK）。
 * 同じスタッフの予約と重なる場合は、データベースが拒否する（二重予約の防止）。
 */
export async function saveBooking(bookingId: string | null, _prev: BookingFormState, fd: FormData): Promise<BookingFormState> {
  const { supabase, salon } = await requireSalon();
  if (bookingId && !uuid.safeParse(bookingId).success) return { error: "不正なリクエストです" };

  const parsed = bookingSchema.safeParse({
    date: fd.get("date"),
    start: fd.get("start"),
    duration: fd.get("duration"),
    channel: fd.get("channel"),
    staff_id: String(fd.get("staff_id") ?? ""),
    menu_id: String(fd.get("menu_id") ?? ""),
    note: String(fd.get("note") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };
  const { date, start, duration, channel, staff_id, menu_id, note } = parsed.data;
  if (date < todayJst()) return { error: "過去の日付には予約を登録できません" };

  const startsAt = jstToIso(date, start);
  const endsAt = new Date(new Date(startsAt).getTime() + duration * 60_000).toISOString();

  // ---- 変更
  if (bookingId) {
    const staffId = staff_id ?? (await supabase.rpc("default_staff_id", { p_salon_id: salon.id })).data;
    const { error } = await supabase.rpc("salon_update_booking", {
      p_booking_id: bookingId,
      p_starts_at: startsAt,
      p_ends_at: endsAt,
      p_staff_id: staffId,
      p_menu_id: menu_id,
      p_channel: channel,
      p_note: note,
    });
    if (isOverlapError(error)) return { error: await describeOverlap(supabase, staffId as string, startsAt, endsAt, bookingId) };
    if (error) return { error: `変更できませんでした（${error.message}）` };
    await supabase.from("events").insert({ salon_id: salon.id, type: "booking_updated", props: { by: "salon" } });
    const { data: b } = await supabase.from("bookings").select("customer_id").eq("id", bookingId).single();
    revalidatePath("/app/bookings");
    revalidatePath("/app/slots");
    redirect(b ? `/app/customers/${b.customer_id}` : "/app/bookings");
  }

  // ---- 新規：重なりを先に確認（新しいお客さまを二重に作らないため）
  {
    let q = supabase.from("bookings").select("id", { count: "exact", head: true }).in("status", ["confirmed", "completed"]).lt("starts_at", endsAt).gt("ends_at", startsAt);
    const staffId = staff_id ?? (await supabase.rpc("default_staff_id", { p_salon_id: salon.id })).data;
    q = q.eq("staff_id", staffId);
    const { count } = await q;
    if (count) return { error: await describeOverlap(supabase, staffId as string, startsAt, endsAt, null) };
  }

  // お客さま：既存を選ぶか、名前とふりがなでその場で登録
  let customerId = String(fd.get("customer_id") ?? "");
  if (customerId && !uuid.safeParse(customerId).success) return { error: "不正なリクエストです" };
  if (!customerId) {
    const rawName = String(fd.get("new_name") ?? "").trim();
    const name = stripHonorific(rawName);
    const rawKana = toHiragana(String(fd.get("new_kana") ?? ""));
    const kana = rawName !== name ? stripHonorific(rawKana) : rawKana;
    if (!name) return { error: "お客さまを選ぶか、新しいお客さまの名前を入力してください" };
    if (!/^[\u3041-\u3096\u30fc\s]+$/.test(kana)) return { error: "ふりがなは ひらがな で入力してください" };
    const { data, error } = await supabase.from("customers").insert({ name: name.slice(0, 100), name_kana: kana.slice(0, 100) }).select("id").single();
    if (error) return { error: `お客さまを登録できませんでした（${error.message}）` };
    customerId = data.id as string;
    await supabase.from("events").insert({ salon_id: salon.id, type: "customer_created", props: { from: "booking" } });
  }

  const { data: newId, error } = await supabase.rpc("salon_create_booking", {
    p_customer_id: customerId,
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_channel: channel,
    p_note: note,
    p_staff_id: staff_id,
    p_menu_id: menu_id,
  });
  if (isOverlapError(error)) return { error: await describeOverlap(supabase, staff_id, startsAt, endsAt, null) };
  if (error || !newId) return { error: `登録できませんでした（${error?.message ?? "不明なエラー"}）` };

  await supabase.from("events").insert({ salon_id: salon.id, type: "booking_created", props: { channel, by: "salon" } });
  revalidatePath("/app/bookings");
  revalidatePath("/app/slots");
  revalidatePath(`/app/customers/${customerId}`);

  const back = String(fd.get("return") ?? "");
  redirect(back === "customer" ? `/app/customers/${customerId}` : `/app/bookings?created=${date}`);
}
