import Link from "next/link";
import type { Salon } from "@/lib/types";
import { decrypt } from "@/lib/crypto";
import { jstMonth } from "@/lib/date";
import { getBotInfo, getMessageQuota, getWebhookEndpoint, testWebhook } from "@/lib/line";
import { diagnoseLine, type Check, type DiagnosisInput } from "@/lib/line-diagnosis";
import { pushBudget } from "@/lib/push-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl, webhookUrl } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { repairWebhook } from "@/app/app/(main)/settings/actions";

const ICON: Record<Check["status"], { mark: string; cls: string; text: string }> = {
  ok: { mark: "✓", cls: "bg-green-600", text: "OK" },
  ng: { mark: "!", cls: "bg-red-600", text: "要対応" },
  warn: { mark: "!", cls: "bg-amber-500", text: "注意" },
  todo: { mark: "・", cls: "bg-neutral-400", text: "未設定" },
};

/** LINEに問い合わせて、接続の状態を集める（サロン自身のデータだけ） */
async function collect(salon: Salon): Promise<DiagnosisInput> {
  const admin = createAdminClient();
  const base = await getBaseUrl();
  const expectedWebhook = webhookUrl(base, salon.id);
  const { data: cred } = await admin.from("salons").select("line_access_token, line_channel_secret").eq("id", salon.id).single();
  const empty: DiagnosisInput = {
    hasCredentials: false,
    bot: undefined,
    expectedWebhook,
    webhook: null,
    webhookTest: null,
    responseVerifiedAt: salon.line_webhook_verified_at,
    testSentAt: salon.test_sent_at,
    quota: null,
  };
  if (!cred?.line_access_token || !cred.line_channel_secret) return empty;
  let token: string;
  try {
    token = decrypt(cred.line_access_token);
  } catch {
    return { ...empty, hasCredentials: true, bot: null };
  }
  const bot = await getBotInfo(token).catch(() => null);
  if (!bot) return { ...empty, hasCredentials: true, bot: null };

  const local = base.startsWith("http://");
  const [webhook, lineQuota, { data: usage }] = await Promise.all([
    getWebhookEndpoint(token),
    getMessageQuota(token),
    admin.from("line_usage").select("push_count").eq("salon_id", salon.id).eq("month", jstMonth()).maybeSingle(),
  ]);
  const webhookTest = !local && webhook?.endpoint === expectedWebhook ? await testWebhook(token, expectedWebhook).catch(() => null) : null;
  const budget = pushBudget({ limit: salon.monthly_push_limit, ourCount: usage?.push_count ?? 0, lineUsed: lineQuota.used, lineQuota: lineQuota.quota });
  return {
    ...empty,
    hasCredentials: true,
    bot: { displayName: bot.displayName, basicId: bot.basicId },
    webhook,
    webhookTest,
    quota: { used: budget.used, cap: budget.cap },
  };
}

/** LINE接続の状態チェック（項目ごとに OK／要対応 と、直し方） */
export async function LineStatus({ salon, recheckHref }: { salon: Salon; recheckHref: string }) {
  const checks = diagnoseLine(await collect(salon));
  const problems = checks.filter((c) => c.status === "ng").length;
  const canRepair = checks.some((c) => c.canRepair);
  return (
    <section className={`card space-y-3 ${problems ? "border-red-300" : ""}`}>
      <div className="flex items-center justify-between">
        <h2 className="font-bold">接続の状態</h2>
        <Link href={recheckHref} className="text-sm text-brand-600 underline" prefetch={false}>もう一度チェック</Link>
      </div>
      {problems > 0 && <p className="rounded-lg bg-red-50 p-2 text-sm font-bold text-red-800">要対応が {problems}件 あります。下の直し方をご覧ください。</p>}
      <ul className="divide-y divide-neutral-100">
        {checks.map((c) => (
          <li key={c.key} className="flex gap-3 py-2.5">
            <span className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${ICON[c.status].cls}`} aria-label={ICON[c.status].text}>
              {ICON[c.status].mark}
            </span>
            <div className="min-w-0 text-sm">
              <div className="font-bold">{c.label}<span className="ml-2 text-xs font-normal text-neutral-500">{ICON[c.status].text}</span></div>
              <div className="text-neutral-700">{c.detail}</div>
              {c.fix && <div className="mt-1 rounded bg-neutral-50 p-2 text-xs leading-relaxed text-neutral-700">直し方：{c.fix}</div>}
            </div>
          </li>
        ))}
      </ul>
      {canRepair && (
        <ActionForm action={repairWebhook} submitLabel="Webhookを登録し直す" pendingLabel="登録中…" className="space-y-2" />
      )}
    </section>
  );
}
