import { NextResponse, type NextRequest } from "next/server";
import { decrypt } from "@/lib/crypto";
import { jstMonth } from "@/lib/date";
import { bookingUrl } from "@/lib/booking-link";
import { bookingReminderText } from "@/lib/booking-reminder";
import { getMessageQuota, pushMessage } from "@/lib/line";
import { lowPriorityAllowed, pushBudget } from "@/lib/push-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { processPendingOpenings } from "@/lib/waitlist";

/*
 * 予約の前日リマインド（LINE）。1時間ごとに呼ぶ（GitHub Actions）。店舗ごとの送信時刻を過ぎた分を送る。
 * - 送る直前に予約を読み直すので、変更・キャンセルが反映される
 * - 同じ予約の同じ日時には1回だけ（booking_reminders のユニーク制約と LINE の再送キー）
 * - リペア案内を優先：月の残りが少ないときは送らない
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://<URL>/api/cron/booking-reminders?dry=1"
 */

type Due = {
  salon_id: string;
  booking_id: string;
  customer_id: string;
  customer_name: string;
  line_user_id: string;
  starts_at: string;
  ends_at: string;
  menu_name: string | null;
};

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("unauthorized", { status: 401 });
  }
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("due_booking_reminders", { p_now: new Date().toISOString() });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = (data ?? []) as Due[];
  const bySalon = new Map<string, Due[]>();
  for (const r of rows) bySalon.set(r.salon_id, [...(bySalon.get(r.salon_id) ?? []), r]);
  if (dry) return NextResponse.json({ dry: true, total: rows.length, salons: [...bySalon].map(([id, l]) => ({ id, count: l.length })) });

  const base = await getBaseUrl();
  const month = jstMonth();
  const summary: Record<string, { sent: number; failed: number; skippedByLimit: number }> = {};

  for (const [salonId, list] of bySalon) {
    const result = { sent: 0, failed: 0, skippedByLimit: 0 };
    summary[salonId] = result;
    const { data: salon } = await admin
      .from("salons")
      .select("id, name, line_access_token, monthly_push_limit, booking_reminder_template")
      .eq("id", salonId)
      .single();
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
      const budget = pushBudget({ limit: salon.monthly_push_limit as number, ourCount, lineUsed, lineQuota: quota.quota });
      if (!lowPriorityAllowed(budget)) {
        result.skippedByLimit = list.length - result.sent - result.failed;
        await admin.from("events").insert({ salon_id: salonId, type: "booking_reminder_skipped_limit", props: { month, remaining: budget.remaining, count: result.skippedByLimit } });
        break;
      }
      // 先に「送信中」を記録（同じ予約の同じ日時には1回だけ）
      const { data: rec } = await admin
        .from("booking_reminders")
        .upsert({ salon_id: salonId, booking_id: d.booking_id, customer_id: d.customer_id, starts_at: d.starts_at, status: "pending" }, { onConflict: "booking_id,starts_at", ignoreDuplicates: true })
        .select("id")
        .maybeSingle();
      // すでに記録がある＝途中で止まった「送信中」の送り直し（同じ再送キーを使う）
      const { data: stale } = rec
        ? { data: null }
        : await admin.from("booking_reminders").select("id").eq("booking_id", d.booking_id).eq("starts_at", d.starts_at).eq("status", "pending").maybeSingle();
      const recId = (rec?.id ?? stale?.id) as string | undefined;
      if (!recId) continue;

      // 送る直前にもう一度、予約が有効で日時が変わっていないか確かめる
      const { data: latest } = await admin.from("bookings").select("status, starts_at").eq("id", d.booking_id).maybeSingle();
      if (!latest || latest.status !== "confirmed" || new Date(latest.starts_at as string).getTime() !== new Date(d.starts_at).getTime()) {
        await admin.from("booking_reminders").update({ status: "skipped", last_error: "送る前に予約が変更・キャンセルされました", updated_at: new Date().toISOString() }).eq("id", recId);
        continue;
      }

      const text = bookingReminderText(salon.booking_reminder_template as string | null, {
        name: d.customer_name,
        salonName: salon.name as string,
        startsAt: d.starts_at,
        endsAt: d.ends_at,
        menu: d.menu_name,
        changeUrl: bookingUrl(base, { salonId, customerId: d.customer_id, days: 3 }),
      });
      let res = await pushMessage(token, d.line_user_id, [{ type: "text", text }], recId);
      if (!res.ok && (res.status === 0 || res.status >= 500 || res.status === 429)) {
        await new Promise((r) => setTimeout(r, 1500));
        res = await pushMessage(token, d.line_user_id, [{ type: "text", text }], recId);
      }
      const now = new Date().toISOString();
      if (res.ok) {
        await admin.from("booking_reminders").update({ status: "sent", sent_at: now, updated_at: now }).eq("id", recId);
        const { data: n } = await admin.rpc("increment_line_usage", { p_salon_id: salonId, p_month: month });
        ourCount = (n as number | null) ?? ourCount + 1;
        if (lineUsed != null) lineUsed++;
        result.sent++;
        await admin.from("events").insert({ salon_id: salonId, type: "booking_reminder_sent", props: {} });
      } else {
        await admin.from("booking_reminders").update({ status: "failed", updated_at: now, last_error: `HTTP ${res.status} ${res.body}`.slice(0, 500) }).eq("id", recId);
        result.failed++;
        await admin.from("events").insert({ salon_id: salonId, type: "booking_reminder_failed", props: { status: res.status } });
        if (res.status === 401 || res.status === 403 || (res.status === 429 && /monthly limit/i.test(res.body))) break;
      }
    }
  }
  // 夜間などに空いた時間の、キャンセル待ちへの案内
  const waitlist = await processPendingOpenings(admin);
  return NextResponse.json({ total: rows.length, summary, waitlist });
}
