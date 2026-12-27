"use server";

import { readBookingToken } from "@/lib/booking-link";
import { stripHonorific } from "@/lib/text";
import { after as runAfter } from "next/server";
import { notifyWaitlist, type TimePref } from "@/lib/waitlist";
import { sign } from "@/lib/crypto";
import { isActiveStatus } from "@/lib/billing";
import { addDays, formatSlot, todayJst } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { hashKey, rateLimit } from "@/lib/rate-limit";

/*
 * お客さま専用URL（/r/<token>）からの予約・変更・キャンセル。
 * ログインの代わりに URL の署名で本人を確認する。service role を使うので必ず salon_id / customer_id で絞り込む。
 * 二重予約・締切・休業の判定はデータベースの関数が行う（ここでの表示用の判定は目安）。
 */

const BOOKING_WINDOW_DAYS = 28;
const REMINDER_ATTRIBUTION_DAYS = 14;

export type SlotView = { id: string; staff_id: string; starts_at: string; ends_at: string };
export type MenuView = { id: string; name: string; duration_min: number; price: number | null };
export type BookedView = {
  bookingId: string;
  starts_at: string;
  ends_at: string;
  icsUrl: string;
  menuName: string | null;
  changeable: boolean; // 前日20時（日本時間）まで
};

export type BookingPageData =
  | { ok: false; reason: "invalid" | "expired" | "inactive" | "unlinked" }
  | {
      ok: true;
      salonName: string;
      customerName: string;
      upcoming: BookedView | null;
      slots: SlotView[];
      menus: MenuView[];
      notifyOptOut: boolean;
    };

const icsUrl = (bookingId: string) => `/api/ics/${bookingId}?s=${sign(`ics:${bookingId}`)}`;

/** 予約日の前日 20:00（日本時間）。DB の customer_change_deadline と同じ */
function changeDeadline(startsAt: string): number {
  const jstDate = new Date(new Date(startsAt).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const prev = new Date(`${jstDate}T00:00:00Z`).getTime() - 86_400_000;
  return prev + 20 * 3600_000 - 9 * 3600_000;
}

async function resolve(token: string) {
  // 同じURLからの連続操作を制限（予約・変更・キャンセル・配信停止）
  if (!(await rateLimit(`r:${hashKey(token)}`, 60, 600))) return { error: "invalid" as const };
  const read = readBookingToken(token);
  if (!read) return { error: "invalid" as const };
  if (read.expired) return { error: "expired" as const };
  const { salonId, customerId, reminderId } = read.link;

  const admin = createAdminClient();
  const [{ data: salon }, { data: customer }] = await Promise.all([
    admin.from("salons").select("id, name, subscription_status, beta_ends_at, booking_lead_minutes").eq("id", salonId).maybeSingle(),
    admin.from("customers").select("id, name, line_user_id, notify_opt_out").eq("id", customerId).eq("salon_id", salonId).is("archived_at", null).maybeSingle(),
  ]);
  if (!salon || !customer) return { error: "invalid" as const };
  if (!isActiveStatus(salon.subscription_status, salon.beta_ends_at)) return { error: "inactive" as const };
  // LINE連携を外されたお客さまの古いURLは使えない
  if (!customer.line_user_id) return { error: "unlinked" as const };
  return { admin, salon, customer, reminderId };
}

type Admin = ReturnType<typeof createAdminClient>;

async function findUpcoming(admin: Admin, salonId: string, customerId: string): Promise<BookedView | null> {
  const { data } = await admin
    .from("bookings")
    .select("id, starts_at, ends_at, menus(name)")
    .eq("salon_id", salonId)
    .eq("customer_id", customerId)
    .eq("status", "confirmed")
    .gt("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return {
    bookingId: data.id,
    starts_at: data.starts_at,
    ends_at: data.ends_at,
    icsUrl: icsUrl(data.id),
    menuName: (data.menus as unknown as { name: string } | null)?.name ?? null,
    changeable: Date.now() < changeDeadline(data.starts_at),
  };
}

/** 予約できる空き枠（締切後・休業中は除く）。メニューの時間に合わせた絞り込みは画面側で行う */
async function freeSlots(admin: Admin, salonId: string, leadMinutes: number): Promise<SlotView[]> {
  const from = new Date(Date.now() + leadMinutes * 60_000).toISOString();
  const until = new Date(Date.now() + BOOKING_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ data: slots }, { data: closures }] = await Promise.all([
    admin.from("slots").select("id, starts_at, ends_at, staff_id").eq("salon_id", salonId).eq("is_booked", false).gt("starts_at", from).lt("starts_at", until).order("starts_at").limit(1000),
    admin.from("closures").select("starts_at, ends_at, staff_id").eq("salon_id", salonId).lt("starts_at", until).gt("ends_at", from),
  ]);
  return ((slots ?? []) as SlotView[]).filter(
    (s) => !(closures ?? []).some((c) => (!c.staff_id || c.staff_id === s.staff_id) && c.starts_at < s.ends_at && c.ends_at > s.starts_at),
  );
}

export async function loadBookingPage(token: string): Promise<BookingPageData> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, reason: r.error! };
  const [upcoming, slots, { data: menus }] = await Promise.all([
    findUpcoming(r.admin, r.salon.id, r.customer.id),
    freeSlots(r.admin, r.salon.id, r.salon.booking_lead_minutes ?? 0),
    r.admin.from("menus").select("id, name, duration_min, price").eq("salon_id", r.salon.id).eq("is_active", true).order("sort_order").order("created_at"),
  ]);
  return {
    ok: true,
    salonName: r.salon.name,
    customerName: stripHonorific(r.customer.name),
    upcoming,
    slots,
    menus: (menus ?? []) as MenuView[],
    notifyOptOut: Boolean(r.customer.notify_opt_out),
  };
}

export type BookResult = { ok: true; booking: BookedView } | { ok: false; error: string; taken?: boolean };

async function validMenu(admin: Admin, salonId: string, menuId: string | null) {
  if (!menuId) return true;
  if (!/^[0-9a-f-]{36}$/.test(menuId)) return false;
  const { data } = await admin.from("menus").select("id").eq("id", menuId).eq("salon_id", salonId).eq("is_active", true).maybeSingle();
  return Boolean(data);
}

export async function bookByToken(token: string, slotId: string, menuId: string | null = null): Promise<BookResult> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました。トークで「予約」と送ってください" };
  if (!/^[0-9a-f-]{36}$/.test(slotId) || !(await validMenu(r.admin, r.salon.id, menuId))) return { ok: false, error: "枠が見つかりません" };

  if (await findUpcoming(r.admin, r.salon.id, r.customer.id)) {
    return { ok: false, error: "すでにご予約があります。変更する場合は「日時を変更する」からどうぞ" };
  }

  // 14日以内に送った案内があれば「案内からの予約」として数える
  const since = new Date(Date.now() - REMINDER_ATTRIBUTION_DAYS * 86_400_000).toISOString();
  const { data: reminder } = await r.admin
    .from("reminders")
    .select("id")
    .eq("salon_id", r.salon.id)
    .eq("customer_id", r.customer.id)
    .eq("status", "sent")
    .gte("sent_at", since)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const reminderId = reminder?.id ?? null;

  const { data: bookingId, error } = await r.admin.rpc("book_slot", {
    p_salon_id: r.salon.id,
    p_customer_id: r.customer.id,
    p_slot_id: slotId,
    p_source: reminderId ? "reminder" : "direct",
    p_reminder_id: reminderId,
    p_menu_id: menuId,
  });
  if (error) return { ok: false, error: "予約できませんでした。時間をおいてもう一度お試しください" };
  if (!bookingId) return { ok: false, error: "申し訳ありません。この時間は先に埋まってしまいました。別の時間をお選びください", taken: true };

  await r.admin.from("events").insert({
    salon_id: r.salon.id,
    type: "booking_created",
    props: { source: reminderId ? "reminder" : "direct", channel: "line", from_reminder_link: Boolean(r.reminderId) },
  });
  await closeWaitlist(r.admin, r.customer.id, "booked");
  const booked = await findUpcoming(r.admin, r.salon.id, r.customer.id);
  if (booked) await notifySalon(r.admin, r.salon.id, `${stripHonorific(r.customer.name)}さんがLINEから予約しました`, [`日時：${formatSlot(booked.starts_at, booked.ends_at)}`]);
  return booked ? { ok: true, booking: booked } : { ok: false, error: "予約を確認できませんでした" };
}

export async function rescheduleByToken(token: string, bookingId: string, slotId: string, menuId: string | null): Promise<BookResult> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました。サロンへ直接ご連絡ください" };
  if (![bookingId, slotId].every((v) => /^[0-9a-f-]{36}$/.test(v)) || !(await validMenu(r.admin, r.salon.id, menuId))) return { ok: false, error: "予約が見つかりません" };
  const before = await findUpcoming(r.admin, r.salon.id, r.customer.id);
  if (!before || before.bookingId !== bookingId) return { ok: false, error: "予約が見つかりません" };
  if (!before.changeable) return { ok: false, error: "前日20時を過ぎたため、ここでは変更できません。サロンへ直接ご連絡ください" };

  const { data: newId, error } = await r.admin.rpc("customer_reschedule_booking", {
    p_salon_id: r.salon.id,
    p_customer_id: r.customer.id,
    p_booking_id: bookingId,
    p_slot_id: slotId,
    p_menu_id: menuId,
  });
  if (error) return { ok: false, error: "変更できませんでした。時間をおいてもう一度お試しください" };
  if (!newId) return { ok: false, error: "申し訳ありません。この時間は先に埋まってしまいました。元のご予約はそのままです", taken: true };

  await r.admin.from("events").insert({ salon_id: r.salon.id, type: "booking_rescheduled", props: { by: "customer" } });
  const admin = r.admin;
  runAfter(() => notifyWaitlist(admin, r.salon.id, before.starts_at, before.ends_at));
  const after = await findUpcoming(r.admin, r.salon.id, r.customer.id);
  if (after) {
    await notifySalon(r.admin, r.salon.id, `${stripHonorific(r.customer.name)}さんが予約を変更しました`, [
      `変更前：${formatSlot(before.starts_at, before.ends_at)}`,
      `変更後：${formatSlot(after.starts_at, after.ends_at)}`,
    ]);
  }
  return after ? { ok: true, booking: after } : { ok: false, error: "予約を確認できませんでした" };
}

export async function cancelByToken(token: string, bookingId: string): Promise<{ ok: boolean; error?: string }> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました。サロンへ直接ご連絡ください" };
  const before = await findUpcoming(r.admin, r.salon.id, r.customer.id);
  if (!before || before.bookingId !== bookingId) return { ok: false, error: "予約が見つかりません" };
  const { data: ok } = await r.admin.rpc("customer_cancel_booking", { p_salon_id: r.salon.id, p_customer_id: r.customer.id, p_booking_id: bookingId });
  if (!ok) return { ok: false, error: "前日20時を過ぎたため、ここではキャンセルできません。サロンへ直接ご連絡ください" };
  await r.admin.from("events").insert({ salon_id: r.salon.id, type: "booking_canceled", props: { by: "customer" } });
  const admin = r.admin;
  runAfter(() => notifyWaitlist(admin, r.salon.id, before.starts_at, before.ends_at));
  await notifySalon(r.admin, r.salon.id, `${stripHonorific(r.customer.name)}さんが予約をキャンセルしました`, [`日時：${formatSlot(before.starts_at, before.ends_at)}`]);
  return { ok: true };
}

/** お客さまの予約・変更・キャンセルをサロンにメールで知らせる（LINEの送信数は使わない） */
async function notifySalon(admin: Admin, salonId: string, title: string, lines: string[]) {
  try {
    const { data: salon } = await admin.from("salons").select("name, owner_user_id").eq("id", salonId).single();
    if (!salon) return;
    const { data } = await admin.auth.admin.getUserById(salon.owner_user_id);
    if (!data.user?.email) return;
    const { html, text } = simpleEmail([`${salon.name} さま`, title, ...lines], { label: "予約を確認する", url: `${await getBaseUrl()}/app/bookings` });
    await sendEmail({ to: data.user.email, subject: `【リペアコール】${title}`, html, text });
  } catch (e) {
    console.error("[notifySalon]", e);
  }
}

/** リペア時期のお知らせを停止・再開する（お客さま本人の操作） */
export async function setNotifyByToken(token: string, optOut: boolean): Promise<{ ok: boolean; error?: string }> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました。トークで「配信停止」と送ってください" };
  const now = new Date().toISOString();
  const { error } = await r.admin
    .from("customers")
    .update(optOut ? { notify_opt_out: true, notify_opt_out_at: now } : { notify_opt_out: false, notify_opt_out_at: null, notify_consent_at: now })
    .eq("id", r.customer.id)
    .eq("salon_id", r.salon.id);
  if (error) return { ok: false, error: "変更できませんでした。時間をおいてもう一度お試しください" };
  await r.admin.from("events").insert({ salon_id: r.salon.id, type: optOut ? "notify_opt_out" : "notify_opt_in", props: { via: "booking_page" } });
  return { ok: true };
}

/** キャンセル待ちを閉じる（DB の更新前なら何もしない） */
async function closeWaitlist(admin: Admin, customerId: string, status: "booked" | "canceled") {
  await admin.from("waitlist_entries").update({ status, updated_at: new Date().toISOString() }).eq("customer_id", customerId).eq("status", "active");
}

export type WaitlistView = { enabled: false } | { enabled: true; entry: { dateFrom: string; dateTo: string; timePref: TimePref } | null };

/** キャンセル待ちの状態（店舗が使っていなければ enabled: false） */
export async function loadWaitlist(token: string): Promise<WaitlistView> {
  const r = await resolve(token);
  if ("error" in r) return { enabled: false };
  const { data: s, error } = await r.admin.from("salons").select("waitlist_enabled").eq("id", r.salon.id).maybeSingle();
  if (error || !s?.waitlist_enabled) return { enabled: false };
  const { data: e } = await r.admin
    .from("waitlist_entries")
    .select("date_from, date_to, time_pref")
    .eq("customer_id", r.customer.id)
    .eq("status", "active")
    .gte("date_to", todayJst())
    .maybeSingle();
  return { enabled: true, entry: e ? { dateFrom: e.date_from as string, dateTo: e.date_to as string, timePref: e.time_pref as TimePref } : null };
}

const PREFS: TimePref[] = ["any", "morning", "afternoon", "evening"];

/** キャンセル待ちに登録する（1人1件。登録し直すと前のものは取り消し） */
export async function joinWaitlist(token: string, dateFrom: string, dateTo: string, timePref: string): Promise<{ ok: boolean; error?: string }> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました。トークで「予約」と送ってください" };
  const { data: s } = await r.admin.from("salons").select("waitlist_enabled").eq("id", r.salon.id).maybeSingle();
  if (!s?.waitlist_enabled) return { ok: false, error: "現在、キャンセル待ちは受け付けていません" };
  const today = todayJst();
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  if (!ymd.test(dateFrom) || !ymd.test(dateTo) || dateFrom < today || dateTo < dateFrom || dateTo > addDays(dateFrom, 60)) {
    return { ok: false, error: "希望の期間を確認してください（今日以降・60日以内）" };
  }
  if (!PREFS.includes(timePref as TimePref)) return { ok: false, error: "希望の時間帯を選んでください" };
  if (await findUpcoming(r.admin, r.salon.id, r.customer.id)) return { ok: false, error: "すでにご予約があります" };
  await closeWaitlist(r.admin, r.customer.id, "canceled");
  const { error } = await r.admin.from("waitlist_entries").insert({ salon_id: r.salon.id, customer_id: r.customer.id, date_from: dateFrom, date_to: dateTo, time_pref: timePref });
  if (error) return { ok: false, error: "登録できませんでした。時間をおいてもう一度お試しください" };
  await r.admin.from("events").insert({ salon_id: r.salon.id, type: "waitlist_joined", props: { time_pref: timePref } });
  return { ok: true };
}

export async function leaveWaitlist(token: string): Promise<{ ok: boolean; error?: string }> {
  const r = await resolve(token);
  if ("error" in r) return { ok: false, error: "このページは使えなくなりました" };
  await closeWaitlist(r.admin, r.customer.id, "canceled");
  return { ok: true };
}
