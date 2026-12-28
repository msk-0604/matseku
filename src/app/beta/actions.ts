"use server";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sendSetupEmail } from "@/lib/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { clientIp } from "@/lib/audit";
import { TOO_MANY, rateLimit } from "@/lib/rate-limit";

export type BetaState = { ok?: boolean; error?: string; email?: string };

const schema = z.object({
  invite: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,20}$/, "招待コードが正しくありません"),
  salon_name: z.string().trim().min(1, "サロン名を入力してください").max(100),
  email: z.email("メールアドレスを正しく入力してください").max(254),
  agree: z.literal("on", { message: "ベータ版の利用条件への同意が必要です" }),
});

/**
 * ベータ版の申し込み（カード登録なし・Stripe を使わない・自動課金なし）。
 * 招待コードの使用回数を先に確保してから、アカウントとサロンを作る。
 */
export async function betaSignup(_prev: BetaState, fd: FormData): Promise<BetaState> {
  const parsed = schema.safeParse({
    invite: String(fd.get("invite") ?? ""),
    salon_name: String(fd.get("salon_name") ?? ""),
    email: String(fd.get("email") ?? "").trim().toLowerCase(),
    agree: fd.get("agree") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };
  const { invite, salon_name, email } = parsed.data;
  if (!(await rateLimit(`beta:ip:${await clientIp()}`, 5, 3600))) return { error: TOO_MANY };
  const admin = createAdminClient();

  const { data: inv } = await admin
    .from("beta_invites")
    .select("code, mode, trial_days, max_uses, used_count, expires_at, disabled_at")
    .eq("code", invite)
    .maybeSingle();
  if (!inv || inv.mode !== "beta" || inv.disabled_at || (inv.expires_at && new Date(inv.expires_at) < new Date()) || inv.used_count >= inv.max_uses) {
    return { error: "この招待コードは使えません（期限切れ・上限・無効のいずれか）。運営までお問い合わせください" };
  }

  // 同じメールアドレスで既にサロンがあれば申し込めない（重複登録の防止）
  const { data: existingUser } = await admin.rpc("find_user_id_by_email", { p_email: email });
  if (existingUser) {
    const { count } = await admin.from("salons").select("id", { count: "exact", head: true }).eq("owner_user_id", existingUser);
    if (count) return { error: "このメールアドレスは既に登録されています。ログイン画面からお入りください" };
  }

  // 使用回数を先に確保（同時に申し込まれても上限を超えない）
  const { data: claimed } = await admin.rpc("use_beta_invite", { p_code: invite });
  if (!claimed) return { error: "この招待コードは上限に達しました。運営までお問い合わせください" };

  try {
    const base = await getBaseUrl();
    const { userId } = await sendSetupEmail(email, base, salon_name, { kind: "beta", trialDays: inv.trial_days });
    const now = new Date();
    const endsAt = new Date(now.getTime() + inv.trial_days * 86_400_000);
    const { data: salon, error } = await admin
      .from("salons")
      .insert({
        owner_user_id: userId,
        name: salon_name,
        subscription_status: "beta",
        beta_started_at: now.toISOString(),
        beta_ends_at: endsAt.toISOString(),
        beta_invite_code: invite,
        referral_code: randomBytes(4).toString("hex").toUpperCase(),
        acquisition: { invite },
      })
      .select("id")
      .single();
    if (error) throw error;
    await admin.from("events").insert({ salon_id: salon.id, type: "signup", props: { plan: "beta", invite } });
  } catch (e) {
    // アカウントを作れなかったら、確保した使用回数を戻す
    await admin.rpc("release_beta_invite", { p_code: invite });
    console.error("[beta signup]", e);
    return { error: "お申し込みを完了できませんでした。時間をおいてもう一度お試しください" };
  }
  return { ok: true, email };
}
