import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, simpleEmail } from "@/lib/email";

/**
 * パスワード設定用のリンクを作って案内メールを送る。
 * ユーザーがいなければ作成する（invite）。いれば再設定リンク（recovery）。
 */
/** 申し込みの種類ごとの、メールの最初のご案内 */
export type SetupKind = { kind: "beta"; trialDays: number } | { kind: "paid" };

function introLine(k: SetupKind): string {
  return k.kind === "beta"
    ? `リペアコール ベータ版にお申し込みいただき、ありがとうございます。${k.trialDays}日間の無料期間が始まりました（クレジットカードの登録は不要です。無料期間が終わっても自動で課金されることはありません）。`
    : "リペアコールにお申し込みいただき、ありがとうございます。無料体験が始まりました。";
}

export async function sendSetupEmail(email: string, baseUrl: string, salonName: string, kind: SetupKind = { kind: "paid" }): Promise<{ userId: string }> {
  const admin = createAdminClient();
  const next = "/app/set-password";

  let res = await admin.auth.admin.generateLink({ type: "invite", email });
  let type: "invite" | "recovery" = "invite";
  if (res.error) {
    // すでに登録済みのメールアドレス
    res = await admin.auth.admin.generateLink({ type: "recovery", email });
    type = "recovery";
  }
  if (res.error || !res.data.user) throw new Error(`ユーザーを作成できませんでした: ${res.error?.message}`);

  const url = `${baseUrl}/auth/confirm?${new URLSearchParams({
    token_hash: res.data.properties.hashed_token,
    type,
    next,
  })}`;

  const { html, text } = simpleEmail(
    [
      `${salonName} さま`,
      introLine(kind),
      "下のボタンからパスワードを設定して、初期設定（LINE公式アカウントの接続など）に進んでください。",
      "※このリンクの有効期限は24時間です。期限が切れた場合はログイン画面の「パスワードを忘れた場合」から再設定できます。",
    ],
    { label: "パスワードを設定する", url },
  );
  await sendEmail({ to: email, subject: "【リペアコール】パスワードの設定をお願いします", html, text });
  return { userId: res.data.user.id };
}

/**
 * パスワード再設定のメール。Supabase 標準のメール（プロジェクトのメンバーにしか届かず、1時間に数通まで）
 * は使わず、アプリのメール送信（Resend）で送る。登録がないメールアドレスには何もしない。
 */
export async function sendPasswordResetEmail(email: string, baseUrl: string): Promise<void> {
  const admin = createAdminClient();
  const res = await admin.auth.admin.generateLink({ type: "recovery", email });
  if (res.error || !res.data.properties?.hashed_token) return;
  const url = `${baseUrl}/auth/confirm?${new URLSearchParams({
    token_hash: res.data.properties.hashed_token,
    type: "recovery",
    next: "/app/set-password",
  })}`;
  const { html, text } = simpleEmail(
    [
      "リペアコールのパスワード再設定のご依頼を受け付けました。",
      "下のボタンから、新しいパスワードを設定してください。",
      "※このリンクの有効期限は24時間です。お心当たりがない場合は、このメールを破棄してください。",
    ],
    { label: "パスワードを再設定する", url },
  );
  await sendEmail({ to: email, subject: "【リペアコール】パスワードの再設定", html, text });
}
