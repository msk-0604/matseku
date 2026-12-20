import "server-only";
import { sendEmail, simpleEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * 運営者への即時通知（日次メールを待たない）。同じ key の通知は1時間に1回まで。
 * お客さまの個人情報は本文に入れないこと（店舗名・件数・エラー内容のみ）。
 */
export async function alertOperator(key: string, subject: string, lines: string[]) {
  try {
    const admin = createAdminClient();
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from("events").select("id", { count: "exact", head: true }).eq("type", "operator_alert").eq("props->>key", key).gte("created_at", since);
    if (count) return;
    await admin.from("events").insert({ salon_id: null, type: "operator_alert", props: { key, subject } });
    const to = process.env.ADMIN_REPORT_EMAIL;
    if (!to) return;
    const { html, text } = simpleEmail(lines);
    await sendEmail({ to, subject: `【リペアコール・要対応】${subject}`, html, text });
  } catch (e) {
    console.error("[alertOperator]", e);
  }
}

/** システムエラーを記録して、運営者に即時通知する */
export async function recordSystemError(where: string, error: unknown, salonId: string | null = null) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  try {
    await createAdminClient().from("events").insert({ salon_id: salonId, type: "system_error", props: { where, message } });
  } catch (e) {
    console.error("[recordSystemError]", e);
  }
  await alertOperator(`error:${where}`, `システムエラー（${where}）`, [`場所：${where}`, `内容：${message}`, "Vercel の Logs で詳細を確認してください。"]);
}
