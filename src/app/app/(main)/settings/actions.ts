"use server";

import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { getBotInfo, setWebhookEndpoint, testWebhook } from "@/lib/line";
import { randomInt } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { explainWebhookTest } from "@/lib/line-diagnosis";
import { getBaseUrl, webhookUrl } from "@/lib/url";
import { priceIdFor, stripe } from "@/lib/stripe";

export type SettingsState = { ok?: boolean; error?: string; message?: string };

const salonSchema = z.object({
  name: z.string().trim().min(1, "サロン名を入力してください").max(100),
  default_repair_days: z.coerce.number().int().min(7, "7〜90日で入力してください").max(90, "7〜90日で入力してください"),
  monthly_push_limit: z.coerce.number().int().min(0, "月間上限は0以上で入力してください").max(1_000_000),
  lapsed_days: z.coerce.number().int().min(14, "休眠の判定は14〜365日で入力してください").max(365, "休眠の判定は14〜365日で入力してください"),
});

export async function saveSalonSettings(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon } = await requireSalon();
  const parsed = salonSchema.safeParse({
    name: fd.get("name"),
    default_repair_days: String(fd.get("default_repair_days") ?? "").normalize("NFKC"),
    monthly_push_limit: String(fd.get("monthly_push_limit") ?? "").normalize("NFKC"),
    lapsed_days: String(fd.get("lapsed_days") ?? "").normalize("NFKC"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };

  const { error } = await supabase.from("salons").update(parsed.data).eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  revalidatePath("/app", "layout");
  return { ok: true, message: "保存しました" };
}

export async function saveLineSettings(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { salon } = await requireSalon();
  const admin = createAdminClient();

  const secretInput = String(fd.get("line_channel_secret") ?? "").trim();
  const tokenInput = String(fd.get("line_access_token") ?? "").replace(/\s+/g, "");
  if (secretInput && !/^[0-9a-f]{32}$/i.test(secretInput)) {
    return { error: "チャネルシークレットの形式が正しくありません（32文字の英数字）。前後に空白が入っていないか確認してください" };
  }

  const { data: current } = await admin
    .from("salons")
    .select("line_channel_secret, line_access_token, line_test_code")
    .eq("id", salon.id)
    .single();

  const secret = secretInput || (current?.line_channel_secret ? decrypt(current.line_channel_secret) : "");
  const token = tokenInput || (current?.line_access_token ? decrypt(current.line_access_token) : "");
  if (!secret) return { error: "チャネルシークレットを入力してください" };
  if (!token) return { error: "チャネルアクセストークンを入力してください" };

  const bot = await getBotInfo(token);
  if (!bot) return { error: "チャネルアクセストークンが正しくありません。「発行」を押して表示された長い文字列を、すべてコピーして貼り付けてください" };

  const { error } = await admin
    .from("salons")
    .update({
      line_channel_secret: encrypt(secret),
      line_access_token: encrypt(token),
      line_basic_id: bot.basicId,
      line_bot_name: bot.displayName,
      line_connected_at: new Date().toISOString(),
      line_test_code: current?.line_test_code ?? newTestCode(),
    })
    .eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };

  await admin.from("events").insert({ salon_id: salon.id, type: "line_connected", props: {} });
  await audit({ salonId: salon.id, actorUserId: (await requireSalon()).userId, action: "line_settings_updated" });
  revalidatePath("/app", "layout");

  // Webhook の送り先を登録してテストする（署名の検証が通れば、シークレットも正しい）
  const base = await getBaseUrl();
  if (base.startsWith("http://")) {
    return { ok: true, message: `「${bot.displayName}」と接続しました。※ローカル環境のため Webhook の登録は行っていません` };
  }
  const endpoint = webhookUrl(base, salon.id);
  const set = await setWebhookEndpoint(token, endpoint);
  const test = set ? await testWebhook(token, endpoint) : { success: false, reason: "Webhook URL を登録できませんでした" };
  if (!test.success) {
    return {
      ok: true,
      message: `「${bot.displayName}」と接続しました。ただし確認に失敗しました（${test.statusCode === 401 ? "チャネルシークレットが違います" : (test.reason ?? `HTTP ${test.statusCode}`)}）。チャネルシークレットを貼り直してください`,
    };
  }
  return { ok: true, message: `「${bot.displayName}」と接続しました。次は「LINEの応答設定」に進んでください` };
}

/** 予約の前日リマインド（LINE）の設定 */
export async function saveBookingReminder(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon, userId } = await requireSalon();
  const enabled = fd.get("booking_reminder_enabled") === "on";
  const hour = Number(fd.get("booking_reminder_hour"));
  const template = String(fd.get("booking_reminder_template") ?? "").trim();
  if (!Number.isInteger(hour) || hour < 10 || hour > 19) return { error: "送る時刻は10時〜19時から選んでください" };
  if (template.length > 300) return { error: "文面は300文字以内にしてください" };
  const { error } = await supabase
    .from("salons")
    .update({ booking_reminder_enabled: enabled, booking_reminder_hour: hour, booking_reminder_template: template || null })
    .eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  await audit({ salonId: salon.id, actorUserId: userId, action: "booking_reminder_settings_updated", detail: { enabled, hour } });
  revalidatePath("/app/settings");
  return { ok: true, message: enabled ? `保存しました。予約の前日${hour}時ごろにLINEでお知らせします` : "保存しました（前日リマインドは送りません）" };
}

/** キャンセル待ちの受付 */
export async function saveWaitlist(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon, userId } = await requireSalon();
  const enabled = fd.get("waitlist_enabled") === "on";
  const { error } = await supabase.from("salons").update({ waitlist_enabled: enabled }).eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  await audit({ salonId: salon.id, actorUserId: userId, action: "waitlist_settings_updated", detail: { enabled } });
  revalidatePath("/app/settings");
  return { ok: true, message: enabled ? "保存しました。予約ページにキャンセル待ちが表示されます" : "保存しました（キャンセル待ちは受け付けません）" };
}

/** キャンセル待ちを店舗側で取り消す */
export async function cancelWaitlistEntry(entryId: string) {
  const { supabase, salon } = await requireSalon();
  await supabase.from("waitlist_entries").update({ status: "canceled", updated_at: new Date().toISOString() }).eq("id", entryId).eq("salon_id", salon.id);
  revalidatePath("/app/settings");
}

/** 来なくなったお客さまへの自動配信の設定 */
export async function saveLapsedMessage(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon, userId } = await requireSalon();
  const enabled = fd.get("lapsed_message_enabled") === "on";
  const steps = [...new Set(
    String(fd.get("lapsed_message_steps") ?? "")
      .normalize("NFKC")
      .split(/[,、\s]+/)
      .filter(Boolean)
      .map(Number),
  )].sort((a, b) => a - b);
  if (steps.length < 1 || steps.length > 3 || steps.some((d) => !Number.isInteger(d) || d < 30 || d > 365)) {
    return { error: "日数は30〜365の数字を、3つまで「,」で区切って入れてください（例：45,60,90）" };
  }
  const template = String(fd.get("lapsed_message_template") ?? "").trim();
  if (template.length > 300) return { error: "文面は300文字以内にしてください" };
  const { error } = await supabase
    .from("salons")
    .update({ lapsed_message_enabled: enabled, lapsed_message_steps: steps, lapsed_message_template: template || null })
    .eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  await audit({ salonId: salon.id, actorUserId: userId, action: "lapsed_message_settings_updated", detail: { enabled, steps } });
  revalidatePath("/app/settings");
  return { ok: true, message: enabled ? `保存しました。最終来店から ${steps.join("日・")}日 で、朝10時ごろに案内します` : "保存しました（自動配信はしません）" };
}

/** Webhook の送り先をリペアコールに登録し直して、LINE からの確認を試す */
export async function repairWebhook(): Promise<SettingsState> {
  const { salon, userId } = await requireSalon();
  const admin = createAdminClient();
  const { data: cred } = await admin.from("salons").select("line_access_token").eq("id", salon.id).single();
  if (!cred?.line_access_token) return { error: "先にLINE公式アカウントを接続してください" };
  let token: string;
  try {
    token = decrypt(cred.line_access_token);
  } catch {
    return { error: "保存されたトークンを読み取れませんでした。トークンを貼り付け直してください" };
  }
  const base = await getBaseUrl();
  if (base.startsWith("http://")) return { error: "ローカル環境では Webhook を登録できません" };
  const endpoint = webhookUrl(base, salon.id);
  if (!(await setWebhookEndpoint(token, endpoint))) return { error: "Webhook を登録できませんでした。トークンが有効か確認してください" };
  const test = await testWebhook(token, endpoint);
  await audit({ salonId: salon.id, actorUserId: userId, action: "line_webhook_repaired" });
  revalidatePath("/app/settings/line");
  if (!test.success) {
    const e = explainWebhookTest(test);
    return { error: `登録しましたが、確認に失敗しました。${e.detail}。${e.fix}` };
  }
  return { ok: true, message: "Webhook を登録し直しました。LINE からの確認にも成功しました" };
}

function newTestCode(): string {
  const a = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return `RC${Array.from({ length: 6 }, () => a[randomInt(a.length)]).join("")}`;
}

export async function saveReminderTemplate(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon } = await requireSalon();
  const template = String(fd.get("reminder_template") ?? "").trim();
  if (template.length > 300) return { error: "300文字以内にしてください" };
  const { error } = await supabase
    .from("salons")
    .update({ reminder_template: template || null })
    .eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  revalidatePath("/app/settings");
  return { ok: true, message: template ? "保存しました" : "初期の文面に戻しました" };
}

/** Stripe の Customer Portal（カード変更・領収書・解約）を開く */
export async function openBillingPortal() {
  const { salon } = await requireSalon();
  const admin = createAdminClient();
  const { data } = await admin.from("salons").select("stripe_customer_id").eq("id", salon.id).single();
  if (!data?.stripe_customer_id) redirect("/app/settings?billing=none");
  const base = await getBaseUrl();
  const session = await stripe().billingPortal.sessions.create({
    customer: data.stripe_customer_id,
    return_url: `${base}/app/settings`,
    locale: "ja",
  });
  redirect(session.url);
}

/** 初期設定：サロン名だけ保存 */
export async function saveSalonName(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon } = await requireSalon();
  const name = String(fd.get("name") ?? "").trim();
  if (!name || name.length > 100) return { error: "サロン名を入力してください（100文字以内）" };
  const { error } = await supabase.from("salons").update({ name }).eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  revalidatePath("/app", "layout");
  return { ok: true, message: "保存しました" };
}

/** 初期設定：リペア日数を確定 */
export async function confirmRepairDays(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const { supabase, salon } = await requireSalon();
  const days = Number(String(fd.get("default_repair_days") ?? "").normalize("NFKC"));
  if (!Number.isInteger(days) || days < 7 || days > 90) return { error: "7〜90日で入力してください" };
  const { error } = await supabase.from("salons").update({ default_repair_days: days }).eq("id", salon.id);
  if (error) return { error: `保存できませんでした（${error.message}）` };
  await supabase.from("events").insert({ salon_id: salon.id, type: "setup_repair_days", props: { days } });
  revalidatePath("/app", "layout");
  return { ok: true, message: `${days}日で設定しました` };
}

/**
 * ベータ版・体験終了後のサロンが、自分の意思で有料プランに申し込む（Stripe Checkout）。
 * ベータ期間が2日以上残っていれば、その終了日まで無料のまま、終了日から課金を始める。
 */
export async function startUpgradeCheckout(plan: "monthly" | "yearly") {
  const { salon, userId } = await requireSalon();
  if (salon.stripe_subscription_id && ["active", "trialing", "past_due"].includes(salon.subscription_status)) {
    redirect("/app/settings#billing");
  }
  const admin = createAdminClient();
  const { data: user } = await admin.auth.admin.getUserById(userId);
  const base = await getBaseUrl();

  const betaEnd = salon.beta_ends_at ? new Date(salon.beta_ends_at).getTime() : 0;
  const trialEnd = betaEnd > Date.now() + 2 * 86_400_000 ? Math.floor(betaEnd / 1000) : undefined;

  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    locale: "ja",
    line_items: [{ price: await priceIdFor(plan), quantity: 1 }],
    payment_method_collection: "always",
    customer_email: user.user?.email,
    client_reference_id: salon.id,
    subscription_data: { metadata: { plan, salon_id: salon.id }, ...(trialEnd ? { trial_end: trialEnd } : {}) },
    metadata: { plan, salon_id: salon.id, upgrade_from: salon.subscription_status },
    success_url: `${base}/app/settings?upgraded=1#billing`,
    cancel_url: `${base}/app/settings#billing`,
  });
  if (!session.url) throw new Error("お申し込みページを開けませんでした");
  redirect(session.url);
}
