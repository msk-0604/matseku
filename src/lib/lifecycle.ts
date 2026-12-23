import "server-only";
import { BETA_NOTICE_DAYS, DATA_RETENTION_DAYS, betaDaysLeft } from "@/lib/billing";
import { formatDateLong, jstDate } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * ベータ版の期限まわりの処理（毎朝の日次処理から呼ぶ）
 * - 終了7日前・3日前・前日・当日にメールで知らせる（それぞれ1回だけ）
 * - 終了したら読み取り専用（beta_expired）にし、データの保持期限を設定して知らせる
 *   ※ 自動で課金することはない。データもすぐには消さない
 */
export async function runBetaLifecycle(admin: Admin, baseUrl: string) {
  const result = { notified: 0, expired: 0 };
  const { data: salons } = await admin
    .from("salons")
    .select("id, name, owner_user_id, beta_ends_at")
    .eq("subscription_status", "beta")
    .not("beta_ends_at", "is", null)
    .limit(1000);

  for (const s of salons ?? []) {
    const email = await ownerEmail(admin, s.owner_user_id);
    const endsAt = s.beta_ends_at as string;
    const endDate = formatDateLong(jstDate(new Date(new Date(endsAt).getTime() - 1).toISOString()));

    if (new Date(endsAt).getTime() <= Date.now()) {
      const retainUntil = new Date(Date.now() + DATA_RETENTION_DAYS * 86_400_000).toISOString();
      const { data: changed } = await admin
        .from("salons")
        .update({ subscription_status: "beta_expired", data_retain_until: retainUntil })
        .eq("id", s.id)
        .eq("subscription_status", "beta")
        .select("id");
      if (!changed?.length) continue;
      result.expired++;
      await admin.from("events").insert({ salon_id: s.id, type: "beta_expired", props: { retain_until: retainUntil } });
      if (email) {
        const { html, text } = simpleEmail(
          [
            `${s.name} さま`,
            "リペアコール ベータ版の無料期間が終了しました。ご協力ありがとうございました。",
            "現在、画面は読み取り専用になり、LINEの自動案内は止まっています。自動で課金されることはありません。",
            `お客さまのデータは ${formatDateLong(jstDate(retainUntil))} まで保持しています。続けてお使いいただく場合は、設定画面の「プラン・お支払い」からお申し込みください（月額7,480円・税込）。`,
          ],
          { label: "プランを確認する", url: `${baseUrl}/app/settings#billing` },
        );
        await sendEmail({ to: email, subject: "【リペアコール】ベータ版の無料期間が終了しました", html, text });
      }
      continue;
    }

    const left = betaDaysLeft(endsAt);
    if (!(BETA_NOTICE_DAYS as readonly number[]).includes(left)) continue;
    const { count: already } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("salon_id", s.id)
      .eq("type", "beta_notice")
      .eq("props->>days", String(left));
    if (already) continue;
    await admin.from("events").insert({ salon_id: s.id, type: "beta_notice", props: { days: left } });
    result.notified++;
    if (!email) continue;
    const when = left === 0 ? "本日" : left === 1 ? "明日" : `${left}日後`;
    const { html, text } = simpleEmail(
      [
        `${s.name} さま`,
        `リペアコール ベータ版の無料期間は${when}（${endDate}）で終了します。`,
        "終了後は画面が読み取り専用になり、LINEの自動案内が止まります。自動で課金されることはありません。",
        "続けてお使いいただく場合は、設定画面の「プラン・お支払い」からお申し込みください（月額7,480円・税込）。無料期間が残っているうちにお申し込みいただいても、課金は無料期間の終了後から始まります。",
      ],
      { label: "プランを確認する", url: `${baseUrl}/app/settings#billing` },
    );
    await sendEmail({ to: email, subject: `【リペアコール】ベータ版の無料期間は${when}で終了します`, html, text });
  }
  return result;
}

async function ownerEmail(admin: Admin, userId: string): Promise<string | null> {
  const { data } = await admin.auth.admin.getUserById(userId);
  return data.user?.email ?? null;
}
