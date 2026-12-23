import "server-only";
import { audit } from "@/lib/audit";
import { DATA_RETENTION_DAYS } from "@/lib/billing";
import { formatDateLong, jstDate } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;
const ENDED = ["canceled", "unpaid", "incomplete_expired"];
const DAY = 86_400_000;

/**
 * データの保持と削除（毎朝の日次処理から呼ぶ）
 * 1. 解約などで契約が終わった店舗に、保持期限（90日後）を設定する
 * 2. 保持期限の7日前にメールで知らせる
 * 3. 期限を過ぎた店舗・退会依頼から7日たった店舗を削除する
 *    ※ 実際の削除は環境変数 DATA_DELETION_ENABLED=true のときだけ。そうでなければ一覧を返すだけ
 */
export async function runRetention(admin: Admin, baseUrl: string) {
  const now = Date.now();
  const result = { noticed: 0, deleted: 0, pending: [] as string[] };

  // 1. 保持期限の設定
  await admin
    .from("salons")
    .update({ data_retain_until: new Date(now + DATA_RETENTION_DAYS * DAY).toISOString() })
    .in("subscription_status", ENDED)
    .is("data_retain_until", null);

  const { data: salons } = await admin
    .from("salons")
    .select("id, name, owner_user_id, data_retain_until, deletion_requested_at, deletion_notice_sent_at, subscription_status")
    .or("data_retain_until.not.is.null,deletion_requested_at.not.is.null")
    .limit(5000);

  for (const s of salons ?? []) {
    const retainUntil = s.data_retain_until ? new Date(s.data_retain_until).getTime() : null;
    const requested = s.deletion_requested_at ? new Date(s.deletion_requested_at).getTime() + 7 * DAY : null;
    const deleteAt = Math.min(retainUntil ?? Infinity, requested ?? Infinity);
    if (!Number.isFinite(deleteAt)) continue;

    // 2. 7日前のお知らせ（退会依頼は依頼時に案内済みなので、保持期限の場合だけ）
    if (retainUntil && deleteAt - now <= 7 * DAY && deleteAt > now && !s.deletion_notice_sent_at && !requested) {
      const { data } = await admin.auth.admin.getUserById(s.owner_user_id);
      if (data.user?.email) {
        const { html, text } = simpleEmail(
          [
            `${s.name} さま`,
            `リペアコールに保存されているデータは ${formatDateLong(jstDate(new Date(deleteAt).toISOString()))} に削除されます。`,
            "必要なデータは「設定 → データとアカウント」から書き出してください。続けてお使いいただく場合は、設定画面の「プラン・お支払い」からお申し込みください。",
          ],
          { label: "データを書き出す", url: `${baseUrl}/app/settings/data` },
        );
        await sendEmail({ to: data.user.email, subject: "【リペアコール】保存データの削除予定のお知らせ", html, text });
      }
      await admin.from("salons").update({ deletion_notice_sent_at: new Date().toISOString() }).eq("id", s.id);
      result.noticed++;
      continue;
    }

    // 3. 削除
    if (deleteAt > now) continue;
    if (process.env.DATA_DELETION_ENABLED !== "true") {
      result.pending.push(s.name);
      continue;
    }
    await deleteSalon(admin, s.id, s.owner_user_id);
    result.deleted++;
  }
  return result;
}

/** 店舗のデータをすべて削除する（写真ファイル → 店舗（関連データは連鎖削除）→ ログインユーザー） */
async function deleteSalon(admin: Admin, salonId: string, ownerUserId: string) {
  const { data: photos } = await admin.from("visit_photos").select("storage_path").eq("salon_id", salonId).limit(100000);
  const paths = (photos ?? []).map((p) => p.storage_path as string);
  for (let i = 0; i < paths.length; i += 500) await admin.storage.from("visit-photos").remove(paths.slice(i, i + 500));
  await audit({ salonId: null, actorKind: "system", action: "salon_deleted", targetType: "salon", targetId: salonId, detail: { photos: paths.length } });
  await admin.from("salons").delete().eq("id", salonId);
  await admin.auth.admin.deleteUser(ownerUserId);
}
