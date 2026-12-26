import "server-only";
import { decrypt } from "@/lib/crypto";
import { daysBetween } from "@/lib/date";
import { bookingUrl } from "@/lib/booking-link";
import { getMessageQuota, pushMessage } from "@/lib/line";
import { lowPriorityAllowed, pushBudget } from "@/lib/push-limit";
import { reminderFlex } from "@/lib/reminder";
import { renderLapsedText } from "@/lib/lapsed-text";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

type Due = { salon_id: string; customer_id: string; customer_name: string; line_user_id: string; cycle_visit_id: string; visited_at: string; step_days: number };

/**
 * 休眠のお客さまへの案内（毎朝のリペア案内のあとに呼ぶ）。リペア案内の分を残すため、優先度は低い。
 * DB の更新前（関数がない）なら何もしない。
 */
export async function sendLapsedMessages(admin: Admin, base: string, today: string, month: string) {
  const { data, error } = await admin.rpc("due_lapsed_messages", { p_today: today });
  if (error) return { skipped: error.message };
  const rows = (data ?? []) as Due[];
  const bySalon = new Map<string, Due[]>();
  for (const r of rows) bySalon.set(r.salon_id, [...(bySalon.get(r.salon_id) ?? []), r]);
  const summary: Record<string, { sent: number; failed: number; skippedByLimit: number }> = {};

  for (const [salonId, list] of bySalon) {
    const result = { sent: 0, failed: 0, skippedByLimit: 0 };
    summary[salonId] = result;
    const { data: salon } = await admin.from("salons").select("name, line_access_token, monthly_push_limit, lapsed_message_template").eq("id", salonId).single();
    if (!salon?.line_access_token) continue;
    let token: string;
    try {
      token = decrypt(salon.line_access_token as string);
    } catch {
      continue;
    }
    const [{ data: usage }, quota] = await Promise.all([
      admin.from("line_usage").select("push_count").eq("salon_id", salonId).eq("month", month).maybeSingle(),
      getMessageQuota(token),
    ]);
    let ourCount = usage?.push_count ?? 0;
    let lineUsed = quota.used;

    for (const d of list) {
      if (!lowPriorityAllowed(pushBudget({ limit: salon.monthly_push_limit as number, ourCount, lineUsed, lineQuota: quota.quota }))) {
        result.skippedByLimit = list.length - result.sent - result.failed;
        break;
      }
      const { data: rec } = await admin
        .from("lapsed_messages")
        .upsert({ salon_id: salonId, customer_id: d.customer_id, cycle_visit_id: d.cycle_visit_id, step_days: d.step_days, status: "pending" }, { onConflict: "customer_id,cycle_visit_id,step_days", ignoreDuplicates: true })
        .select("id")
        .maybeSingle();
      if (!rec) continue;
      const days = daysBetween(d.visited_at, today);
      const message = reminderFlex({
        salonName: salon.name as string,
        visitedAt: d.visited_at,
        bookUrl: bookingUrl(base, { salonId, customerId: d.customer_id }),
        text: renderLapsedText(salon.lapsed_message_template as string | null, { name: d.customer_name, salonName: salon.name as string, days }),
        altText: `${salon.name}からのお知らせ`,
      });
      const res = await pushMessage(token, d.line_user_id, [message], rec.id as string);
      const now = new Date().toISOString();
      if (res.ok) {
        await admin.from("lapsed_messages").update({ status: "sent", sent_at: now, updated_at: now }).eq("id", rec.id);
        const { data: n } = await admin.rpc("increment_line_usage", { p_salon_id: salonId, p_month: month });
        ourCount = (n as number | null) ?? ourCount + 1;
        if (lineUsed != null) lineUsed++;
        result.sent++;
        await admin.from("events").insert({ salon_id: salonId, type: "lapsed_message_sent", props: { step: d.step_days } });
      } else {
        await admin.from("lapsed_messages").update({ status: "failed", updated_at: now, last_error: `HTTP ${res.status} ${res.body}`.slice(0, 500) }).eq("id", rec.id);
        result.failed++;
        if (res.status === 401 || res.status === 403 || (res.status === 429 && /monthly limit/i.test(res.body))) break;
      }
    }
  }
  return { total: rows.length, summary };
}
