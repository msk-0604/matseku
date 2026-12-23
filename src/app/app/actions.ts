"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBaseUrl } from "@/lib/url";
import { audit, clientIp } from "@/lib/audit";
import { TOO_MANY, hashKey, rateLimit } from "@/lib/rate-limit";
import { sendPasswordResetEmail } from "@/lib/onboarding";

export type LoginState = { error?: string; email?: string };

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "メールアドレスとパスワードを入力してください", email };
  const ip = await clientIp();
  if (!(await rateLimit(`login:ip:${ip}`, 20, 600)) || !(await rateLimit(`login:email:${hashKey(email.toLowerCase())}`, 8, 600))) {
    return { error: TOO_MANY, email };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return { error: "メールアドレスまたはパスワードが違います", email };
  }
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub ?? null;
  const { data: salon } = uid ? await supabase.from("salons").select("id").eq("owner_user_id", uid).maybeSingle() : { data: null };
  await audit({ salonId: salon?.id ?? null, actorUserId: uid, action: "login" });
  redirect("/app/customers");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/app/login");
}

export type PasswordState = { error?: string };

export async function setPassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) return { error: "パスワードは8文字以上にしてください" };
  if (password !== confirm) return { error: "確認用のパスワードが一致しません" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: `設定できませんでした（${error.message}）` };
  redirect("/app/setup");
}

export type ForgotState = { error?: string; sent?: boolean };

export async function requestPasswordReset(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = String(formData.get("email") ?? "").trim();
  if (!email) return { error: "メールアドレスを入力してください" };
  if (!(await rateLimit(`forgot:ip:${await clientIp()}`, 5, 3600))) return { error: TOO_MANY };
  if (!(await rateLimit(`forgot:email:${hashKey(email.toLowerCase())}`, 3, 3600))) return { sent: true };
  const base = await getBaseUrl();
  // 登録の有無は画面に出さない（失敗しても同じ表示）
  try {
    await sendPasswordResetEmail(email, base);
  } catch {
    // 送信の失敗はメール送信側で記録される
  }
  return { sent: true };
}
