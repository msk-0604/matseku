import { NextResponse, type NextRequest } from "next/server";
import { loadMetrics, pct } from "@/lib/admin-metrics";
import { addDays, jstToIso, todayJst } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { yen } from "@/lib/text";
import { getBaseUrl } from "@/lib/url";
import { runBetaLifecycle } from "@/lib/lifecycle";
import { sendMonthlyReports } from "@/lib/monthly-email";
import { runRetention } from "@/lib/retention";

/*
 * 運営者への日次レポート（Vercel Cron が毎日 9:00 JST に呼ぶ）
 * ついでに、保存されなかった写真ファイル（1日以上前）を削除する。
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://<URL>/api/cron/daily-report"
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("unauthorized", { status: 401 });
  }

  const admin = createAdminClient();
  const today = todayJst();
  const yesterday = addDays(today, -1);
  const from = jstToIso(yesterday, "00:00");
  const to = jstToIso(today, "00:00");

  const countEvents = async (type: string, extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    let q = base(type);
    if (extra) q = extra(q);
    const { count } = await q;
    return count ?? 0;
  };
  function base(type: string) {
    return admin.from("events").select("id", { count: "exact", head: true }).eq("type", type).gte("created_at", from).lt("created_at", to);
  }

  const [signups, converted, canceled, remindersSent, remindersFailed, bookingsReminder, bookingsDirect, metrics, referralRewarded, paymentFailed, systemErrors, betaConverted] = await Promise.all([
    countEvents("signup"),
    countEvents("subscription_status_changed", (q) => q.eq("props->>from", "trialing").eq("props->>to", "active")),
    countEvents("subscription_status_changed", (q) => q.eq("props->>to", "canceled")),
    countEvents("reminder_sent"),
    countEvents("reminder_failed"),
    countEvents("booking_created", (q) => q.eq("props->>source", "reminder")),
    countEvents("booking_created", (q) => q.eq("props->>source", "direct")),
    loadMetrics(),
    countEvents("referral_rewarded"),
    countEvents("payment_failed"),
    countEvents("system_error"),
    countEvents("beta_converted"),
  ]);

  // MRR の前日比（毎日のスナップショットを events に残す）
  const { data: prevSnap } = await admin.from("events").select("props").eq("type", "mrr_snapshot").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const prevMrr = (prevSnap?.props as { mrr?: number } | null)?.mrr ?? null;
  await admin.from("events").insert({ salon_id: null, type: "mrr_snapshot", props: { mrr: metrics.mrr, date: today } });

  // データの保持・削除（自動削除は DATA_DELETION_ENABLED=true のときだけ）
  const retention = await runRetention(admin, await getBaseUrl());

  // 対応が必要なこと
  const [{ count: openFeedback }, { data: endingBeta }] = await Promise.all([
    admin.from("feedback").select("id", { count: "exact", head: true }).eq("status", "new"),
    admin.from("salons").select("name, beta_ends_at").eq("subscription_status", "beta").lt("beta_ends_at", new Date(Date.now() + 3 * 86_400_000).toISOString()),
  ]);
  const pastDue = metrics.salons.filter((s) => s.status === "past_due");
  const todo = [
    systemErrors ? `・システムエラー ${systemErrors}件（events の system_error を確認）` : null,
    pastDue.length ? `・支払い遅れ ${pastDue.length}店：${pastDue.map((s) => s.name).join("、")}` : null,
    openFeedback ? `・未確認のフィードバック ${openFeedback}件（/admin/feedback）` : null,
    endingBeta?.length ? `・3日以内にベータ終了 ${endingBeta.length}店：${endingBeta.map((s) => s.name).join("、")}` : null,
    retention.pending.length ? `・データ削除の期限を過ぎた店舗 ${retention.pending.length}店（自動削除は無効。DATA_DELETION_ENABLED=true で有効化）：${retention.pending.join("、")}` : null,
    retention.deleted ? `・データを削除した店舗 ${retention.deleted}店` : null,
  ].filter((l): l is string => l !== null);

  // ベータ版の期限の通知・終了処理
  const lifecycle = await runBetaLifecycle(admin, await getBaseUrl());
  const monthlySent = await sendMonthlyReports(admin, await getBaseUrl());
  const { count: newFeedback } = await admin.from("feedback").select("id", { count: "exact", head: true }).gte("created_at", from).lt("created_at", to);

  // 写真の掃除
  const { data: orphans } = await admin.rpc("orphan_visit_photos", { p_limit: 500 });
  const orphanPaths = ((orphans ?? []) as { name: string }[]).map((o) => o.name);
  if (orphanPaths.length) await admin.storage.from("visit-photos").remove(orphanPaths);

  const risky = metrics.salons.filter((s) => s.risks.length);
  const lines = [
    `【${yesterday} の動き】`,
    `新規申し込み：${signups}店　有料開始：${converted + betaConverted}店（体験から ${converted}／ベータから ${betaConverted}）　解約：${canceled}店`,
    `紹介の成約：${referralRewarded}件　決済失敗：${paymentFailed}件　システムエラー：${systemErrors}件`,
    `リペア案内：送信 ${remindersSent}通 / 失敗 ${remindersFailed}通`,
    `予約：案内から ${bookingsReminder}件 / その他 ${bookingsDirect}件`,
    `新しいフィードバック：${newFeedback ?? 0}件　ベータ終了の通知：${lifecycle.notified}店　ベータ終了：${lifecycle.expired}店${monthlySent ? `　月次レポート送信：${monthlySent}店` : ""}`,
    "",
    "【現在】",
    `MRR ${yen(metrics.mrr)}${prevMrr != null ? `（前日比 ${metrics.mrr - prevMrr >= 0 ? "+" : ""}${yen(metrics.mrr - prevMrr)}）` : ""}　有料 ${metrics.paidCount}店　体験中 ${metrics.trialCount}店　ベータ中 ${metrics.betaCount}店`,
    `体験→有料 ${pct(metrics.conversion.converted, metrics.conversion.ended)}　今月の解約率 ${pct(metrics.churn.canceled, metrics.churn.base)}`,
    `初期設定の完了率 ${pct(metrics.setupRate.done, metrics.setupRate.total)}　直近7日に使った店舗 ${pct(metrics.active7.active, metrics.active7.total)}`,
    "",
    `【対応が必要なこと】`,
    ...(todo.length ? todo : ["・なし"]),
    "",
    `【解約リスク ${risky.length}店（推定）】`,
    ...risky.slice(0, 20).map((s) => `・${s.name}：${s.risks.join("、")}`),
    risky.length > 20 ? `ほか ${risky.length - 20}店` : null,
    orphanPaths.length ? `\n（保存されなかった写真 ${orphanPaths.length}件を削除しました）` : null,
  ].filter((l): l is string => l !== null);

  const adminEmail = process.env.ADMIN_REPORT_EMAIL;
  let emailed = false;
  if (adminEmail) {
    const { html, text } = simpleEmail([lines.join("\n")], { label: "管理画面を開く", url: `${await getBaseUrl()}/admin` });
    emailed = await sendEmail({ to: adminEmail, subject: `【リペアコール】日次レポート ${yesterday}`, html, text });
  }

  return NextResponse.json({ date: yesterday, emailed, orphansRemoved: orphanPaths.length, report: lines });
}
