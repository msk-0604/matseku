"use server";

import { redirect } from "next/navigation";
import { COUPON_REFERRED, TRIAL_DAYS, priceIdFor, stripe, type Plan } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { clientIp } from "@/lib/audit";
import { TOO_MANY, rateLimit } from "@/lib/rate-limit";

export type CheckoutState = { error?: string };

const clean = (v: FormDataEntryValue | null, max = 100) =>
  String(v ?? "").trim().replace(/[^\w\-.@ぁ-んァ-ヶ一-龠]/g, "").slice(0, max);

/** 「無料で試す」→ Stripe Checkout へ */
export async function startCheckout(_prev: CheckoutState, fd: FormData): Promise<CheckoutState> {
  if (!(await rateLimit(`checkout:ip:${await clientIp()}`, 10, 3600))) return { error: TOO_MANY };
  const plan: Plan = fd.get("plan") === "yearly" ? "yearly" : "monthly";
  const ref = clean(fd.get("ref"), 20).toUpperCase();
  const utm = {
    utm_source: clean(fd.get("utm_source")),
    utm_medium: clean(fd.get("utm_medium")),
    utm_campaign: clean(fd.get("utm_campaign")),
  };

  const { data: settings } = await createAdminClient().from("platform_settings").select("referral_enabled, referee_discount_enabled, trial_days").eq("id", 1).maybeSingle();

  // ベータ招待：無料期間を延長
  const invite = clean(fd.get("invite"), 20).toUpperCase();
  let trialDays = settings?.trial_days ?? TRIAL_DAYS;
  if (invite) {
    const { data } = await createAdminClient()
      .from("beta_invites")
      .select("code, mode, trial_days, max_uses, used_count, expires_at, disabled_at")
      .eq("code", invite)
      .maybeSingle();
    // ベータ（カード不要）の招待は /beta から申し込む
    if (data?.mode === "beta") return { error: "このコードはベータ版の招待です。招待メールのリンク（/beta）からお申し込みください" };
    if (!data || data.disabled_at || data.used_count >= data.max_uses || (data.expires_at && new Date(data.expires_at) < new Date())) {
      return { error: "招待コードが無効か、使用回数の上限に達しています" };
    }
    trialDays = data.trial_days;
  }

  let referrerSalonId = "";
  if (ref && settings && !settings.referral_enabled) return { error: "現在、紹介コードの受付を停止しています。紹介コードを空欄にしてお申し込みください" };
  if (ref) {
    const { data } = await createAdminClient()
      .from("salons")
      .select("id")
      .eq("referral_code", ref)
      .in("subscription_status", ["trialing", "active", "past_due", "beta"])
      .maybeSingle();
    if (!data) return { error: "紹介コードが見つかりません。もう一度ご確認ください（空欄でもお申し込みできます）" };
    referrerSalonId = data.id;
  }

  const base = await getBaseUrl();
  let url: string | null;
  try {
    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      locale: "ja",
      line_items: [{ price: await priceIdFor(plan), quantity: 1 }],
      payment_method_collection: "always",
      subscription_data: { ...(trialDays > 0 ? { trial_period_days: trialDays } : {}), metadata: { plan } },
      custom_fields: [
        { key: "salon_name", label: { type: "custom", custom: "サロン名" }, type: "text", text: { maximum_length: 100 } },
      ],
      // 紹介先の初月割引（運営設定でオン/オフ）。紹介元の特典は、紹介先の初回の有料決済後に付与する
      discounts: referrerSalonId && (settings?.referee_discount_enabled ?? true) ? [{ coupon: COUPON_REFERRED }] : undefined,
      metadata: { plan, ref, invite, referrer_salon_id: referrerSalonId, ...utm },
      success_url: `${base}/signup/success`,
      cancel_url: `${base}/#pricing`,
    });
    url = session.url;
  } catch (e) {
    console.error(e);
    return { error: "お申し込みページを開けませんでした。時間をおいてもう一度お試しください" };
  }
  if (!url) return { error: "お申し込みページを開けませんでした" };
  redirect(url);
}
