import "server-only";
import { decrypt } from "@/lib/crypto";
import { formatSlot, jstMonth } from "@/lib/date";
import { bookingUrl } from "@/lib/booking-link";
import { getMessageQuota, pushMessage } from "@/lib/line";
import { pushBudget, waitlistAllowed } from "@/lib/push-limit";
import { stripHonorific } from "@/lib/text";
import { getBaseUrl } from "@/lib/url";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export const TIME_PREF_LABEL = { any: "いつでも", morning: "午前（〜12時）", afternoon: "午後（12〜17時）", evening: "夕方以降（17時〜）" } as const;
export type TimePref = keyof typeof TIME_PREF_LABEL;

const SEND_FROM_HOUR = 10;
const SEND_UNTIL_HOUR = 20;
const inSendingHours = () => {
  const h = (new Date().getUTCHours() + 9) % 24;
  return h >= SEND_FROM_HOUR && h < SEND_UNTIL_HOUR;
};

/**
 * 予約のキャンセル・変更で空いた時間を記録し、10〜20時ならすぐ、夜間なら次の1時間ごとの処理で案内する。
 * 失敗しても呼び出し元（キャンセル処理）は止めない。DB の更新前なら何もしない。
 */
export async function notifyWaitlist(admin: Admin, salonId: string, freedFrom: string, freedTo: string): Promise<number> {
  try {
    const { data: s } = await admin.from("salons").select("waitlist_enabled").eq("id", salonId).maybeSingle();
    if (!s?.waitlist_enabled) return 0;
    const { data: opening, error } = await admin
      .from("waitlist_openings")
      .insert({ salon_id: salonId, starts_at: freedFrom, ends_at: freedTo })
      .select("id")
      .single();
    if (error || !opening) return 0;
    if (!inSendingHours()) return 0;
    return await processOpening(admin, { id: opening.id as string, salon_id: salonId, starts_at: freedFrom, ends_at: freedTo });
  } catch (e) {
    console.error("[notifyWaitlist]", e);
    return 0;
  }
}

/** まだ案内していない空き（24時間以内に記録したもの）を案内する。1時間ごとの処理から呼ぶ */
export async function processPendingOpenings(admin: Admin): Promise<{ openings: number; sent: number } | { skipped: string }> {
  if (!inSendingHours()) return { skipped: "送信時間外" };
  const { data, error } = await admin
    .from("waitlist_openings")
    .select("id, salon_id, starts_at, ends_at")
    .is("processed_at", null)
    .gt("created_at", new Date(Date.now() - 24 * 3600_000).toISOString())
    .order("created_at")
    .limit(100);
  if (error) return { skipped: error.message };
  let sent = 0;
  for (const o of data ?? []) sent += await processOpening(admin, o as Opening);
  return { openings: data?.length ?? 0, sent };
}

type Opening = { id: string; salon_id: string; starts_at: string; ends_at: string };

async function processOpening(admin: Admin, o: Opening): Promise<number> {
  // 先に「処理済み」にする（同時に2回呼ばれても、案内するのは片方だけ）
  const { data: claimed } = await admin
    .from("waitlist_openings")
    .update({ processed_at: new Date().toISOString() })
    .eq("id", o.id)
    .is("processed_at", null)
    .select("id")
    .maybeSingle();
  if (!claimed) return 0;
  const salonId = o.salon_id;
  const freedFrom = o.starts_at;
  const freedTo = o.ends_at;
  try {
    // 実際に予約できる空き枠があるときだけ（枠のない直接予約の取り消しなどは案内しない）
    const { data: slot } = await admin
      .from("slots")
      .select("starts_at, ends_at")
      .eq("salon_id", salonId)
      .eq("is_booked", false)
      .gte("starts_at", freedFrom)
      .lt("starts_at", freedTo)
      .gt("starts_at", new Date().toISOString())
      .order("starts_at")
      .limit(1)
      .maybeSingle();
    if (!slot) return 0;

    const { data: matches, error } = await admin.rpc("waitlist_matches", { p_salon_id: salonId, p_starts_at: slot.starts_at, p_limit: 3 });
    if (error || !matches?.length) return 0;

    const { data: salon } = await admin.from("salons").select("name, line_access_token, monthly_push_limit").eq("id", salonId).single();
    if (!salon?.line_access_token) return 0;
    const token = decrypt(salon.line_access_token as string);
    const month = jstMonth();
    const [{ data: usage }, quota] = await Promise.all([
      admin.from("line_usage").select("push_count").eq("salon_id", salonId).eq("month", month).maybeSingle(),
      getMessageQuota(token),
    ]);
    let ourCount = usage?.push_count ?? 0;
    let lineUsed = quota.used;
    const base = await getBaseUrl();
    let sent = 0;

    for (const m of matches as { entry_id: string; customer_id: string; customer_name: string; line_user_id: string }[]) {
      if (!waitlistAllowed(pushBudget({ limit: salon.monthly_push_limit as number, ourCount, lineUsed, lineQuota: quota.quota }))) break;
      const { data: rec } = await admin
        .from("waitlist_notifications")
        .upsert({ salon_id: salonId, entry_id: m.entry_id, starts_at: slot.starts_at }, { onConflict: "entry_id,starts_at", ignoreDuplicates: true })
        .select("id")
        .maybeSingle();
      if (!rec) continue;
      const text =
        `${stripHonorific(m.customer_name)}さま、キャンセル待ちのご希望に合う空きが出ました。\n` +
        `${formatSlot(slot.starts_at, slot.ends_at)}\n\n` +
        `先着順のため、ほかの方が先にご予約されると埋まってしまいます。ご希望の場合はお早めにどうぞ。\n` +
        `${bookingUrl(base, { salonId, customerId: m.customer_id, days: 3 })}\n\n${salon.name}`;
      const res = await pushMessage(token, m.line_user_id, [{ type: "text", text }], rec.id as string);
      if (res.ok) {
        await admin.from("waitlist_notifications").update({ status: "sent" }).eq("id", rec.id);
        const { data: entry } = await admin.from("waitlist_entries").select("notify_count").eq("id", m.entry_id).single();
        await admin.from("waitlist_entries").update({ notify_count: ((entry?.notify_count as number) ?? 0) + 1, last_notified_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", m.entry_id);
        const { data: n } = await admin.rpc("increment_line_usage", { p_salon_id: salonId, p_month: month });
        ourCount = (n as number | null) ?? ourCount + 1;
        if (lineUsed != null) lineUsed++;
        sent++;
        await admin.from("events").insert({ salon_id: salonId, type: "waitlist_notified", props: {} });
      } else {
        await admin.from("waitlist_notifications").update({ status: "failed", last_error: `HTTP ${res.status} ${res.body}`.slice(0, 500) }).eq("id", rec.id);
        if (res.status === 401 || res.status === 403) break;
      }
    }
    return sent;
  } catch (e) {
    console.error("[processOpening]", e);
    return 0;
  }
}
