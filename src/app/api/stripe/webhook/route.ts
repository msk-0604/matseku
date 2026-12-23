import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { recordSystemError } from "@/lib/alert";
import { sendEmail, simpleEmail } from "@/lib/email";
import { sendSetupEmail } from "@/lib/onboarding";
import { creditForInvoice } from "@/lib/referral-credit";
import { DEFAULT_SALON_NAME } from "@/lib/setup";
import { PRICE_LOOKUP, stripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";

/*
 * Stripe の Webhook
 * - checkout.session.completed      … サロンのアカウント作成（または既存サロンの有料化）、紹介の記録
 * - customer.subscription.*         … 契約状態の反映（イベントの順番が前後しても、毎回 Stripe から最新を取り直す）
 * - invoice.created                 … 紹介特典の値引きを請求の下書きに追加（確定前に1回だけ）
 * - invoice.paid                    … 請求の記録、紹介先の初回の有料決済なら紹介元に1か月分を付与
 * - invoice.payment_failed          … 支払い失敗の記録
 * - charge.refunded / charge.dispute.created … 返金・チャージバックで紹介特典を取り消す
 * 同じイベントは1回だけ処理する（stripe_events）。失敗したら記録を消して Stripe の再送で再処理する。
 */

type Admin = ReturnType<typeof createAdminClient>;

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse("STRIPE_WEBHOOK_SECRET is not set", { status: 500 });

  const body = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, request.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return new NextResponse("invalid signature", { status: 400 });
  }

  const admin = createAdminClient();
  const { error: dupErr } = await admin.from("stripe_events").insert({ id: event.id, type: event.type });
  if (dupErr) {
    if (dupErr.code === "23505") return NextResponse.json({ duplicate: true });
    return new NextResponse(dupErr.message, { status: 500 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
        await onCheckoutCompleted(admin, event.data.object);
        break;
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await syncSubscription(admin, event.data.object.id, event.data.previous_attributes as Partial<Stripe.Subscription> | undefined);
        break;
      case "invoice.created":
        await onInvoiceCreated(admin, event.data.object);
        break;
      case "invoice.paid":
        await onInvoicePaid(admin, event.data.object);
        break;
      case "invoice.payment_failed":
        await onPaymentFailed(admin, event.data.object);
        break;
      case "charge.refunded":
        await onRefundOrDispute(admin, event.data.object.payment_intent, "refund", event.data.object.amount_refunded >= event.data.object.amount);
        break;
      case "charge.dispute.created":
        await onRefundOrDispute(admin, event.data.object.payment_intent, "dispute", true);
        break;
    }
  } catch (e) {
    await admin.from("stripe_events").delete().eq("id", event.id);
    console.error("[stripe webhook]", event.type, e);
    await recordSystemError(`stripe_webhook:${event.type}`, e);
    return new NextResponse("handler error", { status: 500 });
  }

  return NextResponse.json({ received: true });
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

function planOf(sub: Stripe.Subscription): "monthly" | "yearly" {
  return sub.items.data[0]?.price?.lookup_key === PRICE_LOOKUP.yearly ? "yearly" : "monthly";
}

function subscriptionValues(sub: Stripe.Subscription) {
  const periodEnd = sub.items.data[0]?.current_period_end;
  return {
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    trial_ends_at: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    plan: planOf(sub),
  };
}

async function salonByCustomer(admin: Admin, customer: string | Stripe.Customer | Stripe.DeletedCustomer | null) {
  const cid = idOf(customer);
  if (!cid) return null;
  const { data } = await admin.from("salons").select("id, name, owner_user_id, stripe_subscription_id, plan").eq("stripe_customer_id", cid).maybeSingle();
  return data;
}

async function ownerEmail(admin: Admin, userId: string) {
  const { data } = await admin.auth.admin.getUserById(userId);
  return data.user?.email?.toLowerCase() ?? null;
}

// ---------------------------------------------------------------------------
// 申し込み
// ---------------------------------------------------------------------------
async function onCheckoutCompleted(admin: Admin, session: Stripe.Checkout.Session) {
  if (session.mode !== "subscription") return;
  const email = session.customer_details?.email?.toLowerCase();
  const stripeCustomerId = idOf(session.customer);
  const subscriptionId = idOf(session.subscription);
  if (!email || !stripeCustomerId || !subscriptionId) throw new Error("checkout session に必要な情報がありません");
  const meta = session.metadata ?? {};
  const sub = await stripe().subscriptions.retrieve(subscriptionId);

  // ベータ・体験終了後の既存サロンが有料に申し込んだ場合：アカウントは作らず、そのサロンに紐づける
  if (meta.salon_id) {
    const { data: target } = await admin.from("salons").select("id").eq("id", meta.salon_id).maybeSingle();
    if (!target) throw new Error("申し込み元のサロンが見つかりません");
    await admin.from("salons").update({ stripe_customer_id: stripeCustomerId, data_retain_until: null, ...subscriptionValues(sub) }).eq("id", target.id);
    await admin.from("events").insert({ salon_id: target.id, type: "beta_converted", props: { plan: planOf(sub), from: meta.upgrade_from ?? null } });
    return;
  }

  const salonName = session.custom_fields?.find((f) => f.key === "salon_name")?.text?.value?.trim().slice(0, 100) || DEFAULT_SALON_NAME;
  const base = await getBaseUrl();
  const { userId } = await sendSetupEmail(email, base, salonName);
  const values = { name: salonName, stripe_customer_id: stripeCustomerId, ...subscriptionValues(sub) };

  const { data: existing } = await admin.from("salons").select("id").eq("owner_user_id", userId).maybeSingle();
  let salonId: string;
  if (existing) {
    // 解約後の再申し込みなど：既存のサロンを再び有効にする
    await admin.from("salons").update(values).eq("id", existing.id);
    salonId = existing.id;
  } else {
    const { data: created, error } = await admin
      .from("salons")
      .insert({
        ...values,
        owner_user_id: userId,
        referral_code: randomBytes(4).toString("hex").toUpperCase(),
        referred_by_salon_id: meta.referrer_salon_id || null,
        beta_invite_code: meta.invite || null,
        acquisition: { ref: meta.ref || null, utm_source: meta.utm_source || null, utm_medium: meta.utm_medium || null, utm_campaign: meta.utm_campaign || null },
      })
      .select("id")
      .single();
    if (error) throw error;
    salonId = created.id;
  }
  if (meta.invite && !existing) await admin.rpc("use_beta_invite", { p_code: meta.invite });

  // 紹介の記録（特典は紹介先の初回の有料決済が完了したときに付与）
  if (meta.referrer_salon_id) await recordReferral(admin, meta.referrer_salon_id, salonId, email, Boolean(existing));

  await admin.from("events").insert({
    salon_id: salonId,
    type: "signup",
    props: { plan: values.plan, ref: meta.ref || null, invite: meta.invite || null, utm_source: meta.utm_source || null, utm_campaign: meta.utm_campaign || null },
  });
}

/** 紹介を記録する。自己紹介・同じメール・過去に契約のある店舗などは対象外（rejected） */
async function recordReferral(admin: Admin, referrerId: string, referredId: string, referredEmail: string, existingSalon: boolean) {
  const { data: referrer } = await admin.from("salons").select("id, owner_user_id").eq("id", referrerId).maybeSingle();
  if (!referrer) return;
  const { data: settings } = await admin.from("platform_settings").select("referral_enabled").eq("id", 1).maybeSingle();
  let reason: string | null = null;
  if (settings && !settings.referral_enabled) reason = "紹介制度が停止中";
  else if (referrer.id === referredId) reason = "自分の店舗の紹介";
  else if ((await ownerEmail(admin, referrer.owner_user_id)) === referredEmail) reason = "紹介元と同じメールアドレス";
  else if (existingSalon) reason = "過去に登録のある店舗";
  await admin
    .from("referrals")
    .upsert(
      { referrer_salon_id: referrer.id, referred_salon_id: referredId, status: reason ? "rejected" : "signed_up", reason },
      { onConflict: "referred_salon_id", ignoreDuplicates: true },
    );
}

// ---------------------------------------------------------------------------
// 契約状態（順番が前後しても、Stripe から最新を取り直して反映する）
// ---------------------------------------------------------------------------
async function syncSubscription(admin: Admin, subscriptionId: string, prev?: Partial<Stripe.Subscription>) {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const salon = await salonByCustomer(admin, sub.customer);
  if (!salon) return; // checkout.session.completed がまだなら、そちらで保存する
  // 古いサブスクリプションのイベントで、新しい契約を上書きしない
  if (salon.stripe_subscription_id && salon.stripe_subscription_id !== sub.id) return;
  // 再開したら保持期限・退会の通知を解除する（終了時の保持期限は日次処理で設定）
  const active = ["active", "trialing", "past_due"].includes(sub.status);
  await admin
    .from("salons")
    .update({ ...subscriptionValues(sub), ...(active ? { data_retain_until: null, deletion_notice_sent_at: null } : {}) })
    .eq("id", salon.id);
  if (prev?.status && prev.status !== sub.status) {
    await admin.from("events").insert({ salon_id: salon.id, type: "subscription_status_changed", props: { from: prev.status, to: sub.status } });
  }
}

// ---------------------------------------------------------------------------
// 請求
// ---------------------------------------------------------------------------
function invoiceRow(inv: Stripe.Invoice, salonId: string | null) {
  const discount = (inv.total_discount_amounts ?? []).reduce((s, d) => s + d.amount, 0);
  const line = inv.lines?.data?.[0];
  return {
    id: inv.id!,
    salon_id: salonId,
    status: inv.status,
    billing_reason: inv.billing_reason,
    subtotal: inv.subtotal,
    total: inv.total,
    amount_paid: inv.amount_paid,
    discount_amount: discount,
    period_start: line?.period?.start ? new Date(line.period.start * 1000).toISOString() : null,
    period_end: line?.period?.end ? new Date(line.period.end * 1000).toISOString() : null,
    paid_at: inv.status_transitions?.paid_at ? new Date(inv.status_transitions.paid_at * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  };
}

/** 請求の下書きに紹介特典の値引きを入れる（確定前・1請求に1回だけ） */
async function onInvoiceCreated(admin: Admin, inv: Stripe.Invoice) {
  const salon = await salonByCustomer(admin, inv.customer);
  await admin.from("invoices").upsert(invoiceRow(inv, salon?.id ?? null), { onConflict: "id" });
  if (!salon || inv.status !== "draft" || !inv.id || inv.total <= 0) return;
  if (!["subscription_cycle", "subscription_create", "subscription_update"].includes(inv.billing_reason ?? "")) return;

  const { data: balance } = await admin.rpc("referral_balance", { p_salon_id: salon.id });
  const plan = (salon.plan as "monthly" | "yearly" | null) ?? "monthly";
  const credit = creditForInvoice({ plan, balanceMonths: (balance as number | null) ?? 0, invoiceTotal: inv.total });
  if (!credit.months) return;

  // 先に台帳に記録（同じ請求で二重に使わない）→ Stripe に値引きを追加。失敗したら台帳を戻す
  const { error: ledgerErr } = await admin.from("referral_credits").insert({
    salon_id: salon.id,
    kind: "use",
    months: -credit.months,
    invoice_id: inv.id,
    amount_yen: credit.amount,
    note: `${plan === "yearly" ? "年額" : "月額"}の請求に${credit.months}か月分を使用`,
  });
  if (ledgerErr) {
    if (ledgerErr.code === "23505") return; // すでに処理済み
    throw ledgerErr;
  }
  try {
    await stripe().invoiceItems.create({
      customer: idOf(inv.customer)!,
      invoice: inv.id,
      amount: -credit.amount,
      currency: "jpy",
      description: `紹介特典（${credit.months}か月分）`,
    });
  } catch (e) {
    await admin.from("referral_credits").delete().eq("invoice_id", inv.id).eq("kind", "use");
    throw e;
  }
  await admin.from("invoices").update({ referral_credit: credit.amount }).eq("id", inv.id);
  await admin.from("events").insert({ salon_id: salon.id, type: "referral_credit_used", props: { months: credit.months, amount: credit.amount } });
}

/** 請求の支払い完了：記録し、紹介先の初回の有料決済なら紹介元に1か月分を付与 */
async function onInvoicePaid(admin: Admin, inv: Stripe.Invoice) {
  const salon = await salonByCustomer(admin, inv.customer);
  await admin.from("invoices").upsert(invoiceRow(inv, salon?.id ?? null), { onConflict: "id" });
  if (!salon || inv.amount_paid <= 0) return;

  const { data: ref } = await admin.from("referrals").select("id, referrer_salon_id, status").eq("referred_salon_id", salon.id).maybeSingle();
  if (!ref || ref.status !== "signed_up") return;

  const { error } = await admin.from("referral_credits").insert({
    salon_id: ref.referrer_salon_id,
    kind: "grant",
    months: 1,
    referral_id: ref.id,
    note: "紹介した店舗が有料契約を開始",
  });
  if (error && error.code !== "23505") throw error;
  await admin.from("referrals").update({ status: "rewarded", rewarded_at: new Date().toISOString(), reward_invoice_id: inv.id }).eq("id", ref.id);
  await admin.from("events").insert({ salon_id: ref.referrer_salon_id, type: "referral_rewarded", props: {} });

  // 紹介元に知らせる（紹介先の名前は伝えない）
  const { data: referrer } = await admin.from("salons").select("name, owner_user_id").eq("id", ref.referrer_salon_id).single();
  const to = referrer ? await ownerEmail(admin, referrer.owner_user_id) : null;
  if (referrer && to) {
    const { html, text } = simpleEmail(
      [`${referrer.name} さま`, "ご紹介いただいたサロンさまが有料プランを始めました。紹介特典として1か月分の無料期間を付与しました。", "特典は次回以降の請求から自動で差し引かれます。"],
      { label: "紹介の状況を見る", url: `${await getBaseUrl()}/app/referral` },
    );
    await sendEmail({ to, subject: "【リペアコール】紹介特典（1か月分）を付与しました", html, text });
  }
}

async function onPaymentFailed(admin: Admin, inv: Stripe.Invoice) {
  const salon = await salonByCustomer(admin, inv.customer);
  await admin.from("invoices").upsert(invoiceRow(inv, salon?.id ?? null), { onConflict: "id" });
  if (salon) await admin.from("events").insert({ salon_id: salon.id, type: "payment_failed", props: { attempt: inv.attempt_count } });
}

/** 返金・チャージバック：請求に記録し、その請求で付与した紹介特典を取り消す */
async function onRefundOrDispute(admin: Admin, paymentIntent: string | { id: string } | null, kind: "refund" | "dispute", full: boolean) {
  const pi = idOf(paymentIntent);
  if (!pi) return;
  const payments = await stripe().invoicePayments.list({ payment: { type: "payment_intent", payment_intent: pi }, limit: 1 });
  const invoiceId = idOf(payments.data[0]?.invoice as string | { id: string } | null | undefined);
  if (!invoiceId) return;

  const inv = await stripe().invoices.retrieve(invoiceId);
  const refunded = kind === "refund" ? inv.amount_paid : 0;
  await admin.from("invoices").update({ ...(kind === "refund" ? { amount_refunded: refunded } : { disputed: true }), updated_at: new Date().toISOString() }).eq("id", invoiceId);
  if (!full) return;

  const { data: ref } = await admin.from("referrals").select("id, referrer_salon_id, status").eq("reward_invoice_id", invoiceId).maybeSingle();
  if (!ref || ref.status !== "rewarded") return;
  const { error } = await admin.from("referral_credits").insert({
    salon_id: ref.referrer_salon_id,
    kind: "revoke",
    months: -1,
    referral_id: ref.id,
    note: kind === "refund" ? "紹介先の返金により取り消し" : "紹介先のチャージバックにより取り消し",
  });
  if (error && error.code !== "23505") throw error;
  await admin.from("referrals").update({ status: "reversed", reason: kind === "refund" ? "返金" : "チャージバック" }).eq("id", ref.id);
  await admin.from("events").insert({ salon_id: ref.referrer_salon_id, type: "referral_reversed", props: { kind } });
}
