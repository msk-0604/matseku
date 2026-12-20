"use server";

import { audit } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { jstToIso } from "@/lib/date";
import { createAdminClient } from "@/lib/supabase/admin";

export type InviteState = { ok?: boolean; error?: string; message?: string };

export async function createInvite(_prev: InviteState, fd: FormData): Promise<InviteState> {
  await requireAdmin();
  const mode = fd.get("mode") === "trial" ? "trial" : "beta";
  const trialDays = Number(fd.get("trial_days"));
  const maxUses = Number(fd.get("max_uses"));
  const note = String(fd.get("note") ?? "").trim().slice(0, 200) || null;
  const custom = String(fd.get("code") ?? "").trim().toUpperCase();
  const expires = String(fd.get("expires_on") ?? "");

  if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 730) return { error: "無料日数は1〜730日で入力してください" };
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) return { error: "使える店舗数は1〜1000で入力してください" };
  if (custom && !/^[A-Z0-9]{6,20}$/.test(custom)) return { error: "コードは英大文字と数字で6〜20文字にしてください" };
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) return { error: "有効期限の日付が正しくありません" };

  const code = custom || `${mode === "beta" ? "BETA" : "TRIAL"}${randomBytes(4).toString("hex").toUpperCase()}`;
  const { error } = await createAdminClient()
    .from("beta_invites")
    .insert({
      code,
      mode,
      trial_days: trialDays,
      max_uses: maxUses,
      note,
      // 有効期限：その日の終わり（日本時間）まで
      expires_at: expires ? new Date(new Date(jstToIso(expires, "00:00")).getTime() + 86_400_000).toISOString() : null,
    });
  if (error) return { error: error.code === "23505" ? "そのコードはすでにあります" : error.message };
  revalidatePath("/admin/invites");
  return { ok: true, message: `招待コード ${code} を作成しました` };
}

export async function setInviteDisabled(code: string, disabled: boolean) {
  await requireAdmin();
  await createAdminClient().from("beta_invites").update({ disabled_at: disabled ? new Date().toISOString() : null }).eq("code", code);
  revalidatePath("/admin/invites");
}

/** ベータ店舗の無料期間を延長する（終了済みなら、ベータ中に戻して延長） */
export async function extendBeta(salonId: string, days: number) {
  await requireAdmin();
  if (!z.uuid().safeParse(salonId).success || ![7, 14, 30].includes(days)) return;
  const admin = createAdminClient();
  const { data: s } = await admin.from("salons").select("id, subscription_status, beta_ends_at").eq("id", salonId).maybeSingle();
  if (!s || !["beta", "beta_expired"].includes(s.subscription_status)) return;
  const base = Math.max(Date.now(), s.beta_ends_at ? new Date(s.beta_ends_at).getTime() : 0);
  const endsAt = new Date(base + days * 86_400_000).toISOString();
  await admin.from("salons").update({ subscription_status: "beta", beta_ends_at: endsAt, data_retain_until: null }).eq("id", salonId);
  await admin.from("events").insert({ salon_id: salonId, type: "beta_extended", props: { days, ends_at: endsAt } });
  await audit({ salonId, actorKind: "admin", action: "beta_extended", detail: { days } });
  revalidatePath("/admin/invites");
}
