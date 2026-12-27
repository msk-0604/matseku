import { NextResponse, type NextRequest } from "next/server";
import { decrypt } from "@/lib/crypto";
import { daysBetween, jstHour, jstMonth, todayJst } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import { bookingUrl } from "@/lib/booking-link";
import { getMessageQuota, pushMessage } from "@/lib/line";
import { pushBudget } from "@/lib/push-limit";
import { alertOperator } from "@/lib/alert";
import { reminderFlex, renderTemplate } from "@/lib/reminder";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { sendLapsedMessages } from "@/lib/lapsed-send";

/*
 * 毎朝のリペア案内（Vercel Cron が毎日 10:00 JST に呼ぶ）
 *
 * 手動で試すとき：
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://<URL>/api/cron/reminders?dry=1"
 *   dry=1 … 送らずに対象者の件数だけ返す
 */

const SEND_FROM_HOUR = 10;
const SEND_UNTIL_HOUR = 20; // 20:00 になったら送らない
// 送信中のまま止まった案内は、30分たったら同じ再送キーで送り直す（LINE は同じキーの再送を重複させない）。
// 再送キーが有効な24時間を過ぎたものは、二重に届く恐れがあるため送らずに「失敗」にする。
const STALE_AFTER = "30 minutes";
const RETRY_KEY_VALID = "23 hours";

type Due = {
  salon_id: string;
  customer_id: string;
  customer_name: string;
  line_user_id: string;
  cycle_visit_id: string;
  visited_at: string;
  reminder_id?: string; // 止まった案内の再処理のとき
};

type SalonRow = {
  id: string;
  name: string;
  owner_user_id: string;
  line_access_token: string;
  reminder_template: string | null;
  monthly_push_limit: number;
};

type Admin = ReturnType<typeof createAdminClient>;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("unauthorized", { status: 401 });
  }
  const dry = request.nextUrl.searchParams.get("dry") === "1";

  const hour = jstHour();
  if (!dry && (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR)) {
    return NextResponse.json({ skipped: `送信時間外です（日本時間 ${hour}時）` });
  }

  const admin = createAdminClient();
  const today = todayJst();
  const month = jstMonth();

  const [{ data: due, error }, { data: stale }] = await Promise.all([
    admin.rpc("due_reminders", { p_today: today }),
    admin.rpc("stale_reminders", { p_older_than: STALE_AFTER, p_newer_than: RETRY_KEY_VALID }),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows: Due[] = [
    ...((stale ?? []) as (Omit<Due, "reminder_id"> & { reminder_id: string })[]),
    ...((due ?? []) as Due[]),
  ];

  // 再送キーの期限を過ぎた送信中の案内は、送らずに失敗にする
  await admin
    .from("reminders")
    .update({ status: "failed", last_error: "送信状態が確認できないまま24時間たったため、二重送信を避けて送信しませんでした", updated_at: new Date().toISOString() })
    .eq("status", "pending")
    .lt("created_at", new Date(Date.now() - 23 * 3600_000).toISOString());

  const bySalon = new Map<string, Due[]>();
  for (const r of rows) bySalon.set(r.salon_id, [...(bySalon.get(r.salon_id) ?? []), r]);

  if (dry) {
    return NextResponse.json({
      dry: true,
      today,
      total: rows.length,
      salons: [...bySalon.entries()].map(([salonId, list]) => ({ salonId, count: list.length })),
    });
  }

  const base = await getBaseUrl();
  const summary: Record<string, { sent: number; failed: number; stoppedByLimit: boolean }> = {};

  for (const [salonId, list] of bySalon) {
    const result = { sent: 0, failed: 0, stoppedByLimit: false };
    summary[salonId] = result;

    const { data: salon } = await admin
      .from("salons")
      .select("id, name, owner_user_id, line_access_token, reminder_template, monthly_push_limit")
      .eq("id", salonId)
      .single<SalonRow>();
    if (!salon) continue;

    let token: string;
    try {
      token = decrypt(salon.line_access_token);
    } catch {
      await logEvent(admin, salonId, "reminder_failed", { reason: "token_decrypt_failed" });
      continue;
    }

    // 今月の送信数：リペアコールの数と、LINE 側の数（ほかの配信も含む）の多い方
    const [{ data: usage }, lineQuota] = await Promise.all([
      admin.from("line_usage").select("push_count").eq("salon_id", salonId).eq("month", month).maybeSingle(),
      getMessageQuota(token),
    ]);
    let ourCount = usage?.push_count ?? 0;
    let lineUsed = lineQuota.used;
    let budget = pushBudget({ limit: salon.monthly_push_limit, ourCount, lineUsed, lineQuota: lineQuota.quota });
    if (budget.nearLimit) await notifyQuota(admin, salon, month, budget.used, budget.cap, "near");

    for (const d of list) {
      if (budget.remaining <= 0) {
        result.stoppedByLimit = true;
        await notifyQuota(admin, salon, month, budget.used, budget.cap, "reached");
        break;
      }

      // 先に「送信中」を記録する。同じ来店への二重送信はユニーク制約で防ぐ
      let reminderId = d.reminder_id ?? null;
      if (!reminderId) {
        const { data: reminder } = await admin
          .from("reminders")
          .upsert(
            { salon_id: salonId, customer_id: d.customer_id, cycle_visit_id: d.cycle_visit_id, status: "pending" },
            { onConflict: "customer_id,cycle_visit_id", ignoreDuplicates: true },
          )
          .select("id")
          .maybeSingle();
        if (!reminder) continue;
        reminderId = reminder.id as string;
      }

      const message = reminderFlex({
        salonName: salon.name,
        visitedAt: d.visited_at,
        bookUrl: bookingUrl(base, { salonId, customerId: d.customer_id, reminderId }),
        text: renderTemplate(salon.reminder_template, {
          name: d.customer_name,
          salonName: salon.name,
          visitedAt: d.visited_at,
          days: daysBetween(d.visited_at, today),
        }),
      });

      // 失敗したら1回だけ再送（同じ再送キーなので二重には届かない）
      let attempts = 1;
      let res = await pushMessage(token, d.line_user_id, [message], reminderId);
      if (!res.ok && (res.status === 0 || res.status >= 500 || res.status === 429)) {
        await new Promise((r) => setTimeout(r, 1500));
        attempts++;
        res = await pushMessage(token, d.line_user_id, [message], reminderId);
      }

      const now = new Date().toISOString();
      if (res.ok) {
        await admin.from("reminders").update({ status: "sent", sent_at: now, updated_at: now, last_error: null }).eq("id", reminderId);
        const { data: newCount } = await admin.rpc("increment_line_usage", { p_salon_id: salonId, p_month: month });
        ourCount = (newCount as number | null) ?? ourCount + 1;
        if (lineUsed != null) lineUsed++;
        budget = pushBudget({ limit: salon.monthly_push_limit, ourCount, lineUsed, lineQuota: lineQuota.quota });
        result.sent++;
        await logEvent(admin, salonId, "reminder_sent", {});
      } else {
        // 失敗は記録して終わり（翌日以降もこの来店には送らない＝二重送信を避ける）
        await admin
          .from("reminders")
          .update({ status: "failed", updated_at: now, last_error: `HTTP ${res.status} ${res.body}`.slice(0, 500) })
          .eq("id", reminderId);
        result.failed++;
        await logEvent(admin, salonId, "reminder_failed", { status: res.status, body: res.body, attempts });
        // トークンが無効・上限超過なら、このサロンへの送信はやめる
        if (res.status === 401 || res.status === 403) {
          await alertOperator(`line_token:${salonId}`, `LINEのトークンが無効（${salon.name}）`, [
            `店舗：${salon.name}`,
            "リペア案内を送れませんでした（LINE が 401/403 を返しました）。サロンに LINE 接続のやり直しを依頼してください。",
          ]);
          break;
        }
        if (res.status === 429 && /monthly limit/i.test(res.body)) {
          result.stoppedByLimit = true;
          await notifyQuota(admin, salon, month, budget.used, budget.cap, "reached");
          break;
        }
      }
    }
  }

  // 失敗が多い場合はすぐに知らせる
  const totals = Object.values(summary).reduce((a, r) => ({ sent: a.sent + r.sent, failed: a.failed + r.failed }), { sent: 0, failed: 0 });
  if (totals.failed >= 5 && totals.failed / Math.max(1, totals.sent + totals.failed) > 0.2) {
    await alertOperator("reminders_failure_rate", "リペア案内の送信失敗が多い", [`本日の送信：成功 ${totals.sent}通 / 失敗 ${totals.failed}通`, "events テーブルの reminder_failed で原因を確認してください。"]);
  }
  // リペア案内のあとに、休眠のお客さまへの案内（優先度が低いので、残りが少なければ送らない）
  const lapsed = await sendLapsedMessages(admin, base, today, month);
  return NextResponse.json({ today, total: rows.length, summary, lapsed });
}

async function logEvent(admin: Admin, salonId: string, type: string, props: object) {
  await admin.from("events").insert({ salon_id: salonId, type, props });
}

/** 上限が近い／上限に達したことを、サロンにメールで知らせる（それぞれ月1回だけ） */
async function notifyQuota(admin: Admin, salon: SalonRow, month: string, used: number, cap: number, kind: "near" | "reached") {
  const type = kind === "near" ? "line_quota_near" : "line_quota_reached";
  const { count: already } = await admin
    .from("events")
    .select("id", { count: "exact", head: true })
    .eq("salon_id", salon.id)
    .eq("type", type)
    .eq("props->>month", month);
  if (already) return;

  await logEvent(admin, salon.id, type, { month, used, cap });
  const { data } = await admin.auth.admin.getUserById(salon.owner_user_id);
  const email = data.user?.email;
  if (!email) return;
  const paragraphs =
    kind === "near"
      ? [
          `${salon.name} さま`,
          `今月のLINE送信数が ${used}通 になりました（上限 ${cap}通）。上限に達すると、その月の自動案内は止まります。`,
          "送信数には、LINE公式アカウントから手動で送ったメッセージも含まれます。上限は「設定 → サロン情報」で変更できます。",
        ]
      : [
          `${salon.name} さま`,
          `今月のLINE送信数が上限（${cap}通）に達したため、今月の自動案内を止めています（現在 ${used}通）。`,
          "来月1日から自動で再開します。今月も送りたい場合は、LINE公式アカウントの料金プランを変更し、「設定 → サロン情報」で上限を変更してください。",
        ];
  const { html, text } = simpleEmail(paragraphs);
  await sendEmail({
    to: email,
    subject: kind === "near" ? "【リペアコール】今月のLINE送信数が上限に近づいています" : "【リペアコール】今月のLINE送信数が上限に達しました",
    html,
    text,
  });
}
