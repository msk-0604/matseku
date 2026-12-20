import "server-only";
import { jstMonth, jstToIso } from "@/lib/date";
import { PRICE_MONTHLY, PRICE_YEARLY } from "@/lib/referral-credit";
import { shiftMonth } from "@/lib/salon-report";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * 運営者向けの売上・KPI。Stripe の請求の写し（invoices）とサロンの状態から集計する。
 * お客さまの個人情報は読まない。測れない数字は null（画面では「未計測」）。
 */

export const STRIPE_FEE_RATE = 0.036; // 国内カードの標準手数料（推定。実際の手数料は Stripe の管理画面で確認）
const PAID = ["active", "past_due"];

type Inv = {
  salon_id: string | null;
  status: string | null;
  total: number;
  amount_paid: number;
  amount_refunded: number;
  discount_amount: number;
  referral_credit: number;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  created_at: string;
};

export type MonthRevenue = {
  month: string;
  billed: number; // その月に作られた請求の合計（値引き後）
  paid: number; // その月に支払われた額
  refunded: number;
  referralDiscount: number;
  couponDiscount: number;
  feeEstimate: number;
  net: number; // 入金 − 返金 − 手数料（推定）
};

export type Revenue = {
  mrrNormal: number; // 通常料金ベース（年額は12で割る）
  mrrEffective: number; // 直近の実際の請求額ベース（紹介特典などの割引を反映）
  arr: number;
  yearlyDiscount: number; // 年額契約による割引（月額換算との差、年あたり）
  uncollected: number; // 未回収（支払い待ち・失敗の請求）
  months: MonthRevenue[]; // 直近13か月（前年同月比のため）
  targetSalons: number;
  paidSalons: number;
};

const monthOfIso = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 7) : "");

export async function loadRevenue(): Promise<Revenue> {
  const admin = createAdminClient();
  const since = jstToIso(`${shiftMonth(jstMonth(), -13)}-01`, "00:00");
  const [{ data: invs }, { data: salons }, { data: settings }] = await Promise.all([
    admin.from("invoices").select("salon_id, status, total, amount_paid, amount_refunded, discount_amount, referral_credit, period_start, period_end, paid_at, created_at").gte("created_at", since).limit(100000),
    admin.from("salons").select("id, subscription_status, plan").limit(10000),
    admin.from("platform_settings").select("target_salons").eq("id", 1).maybeSingle(),
  ]);
  const invoices = (invs ?? []) as Inv[];
  const paidSalons = (salons ?? []).filter((s) => PAID.includes(s.subscription_status));
  const yearly = paidSalons.filter((s) => s.plan === "yearly").length;
  const monthly = paidSalons.length - yearly;
  const mrrNormal = Math.round(monthly * PRICE_MONTHLY + yearly * (PRICE_YEARLY / 12));

  // 実質MRR：有料店舗ごとの直近の支払い済み請求を、請求期間の月数で割って合計
  let mrrEffective = 0;
  for (const s of paidSalons) {
    const last = invoices
      .filter((i) => i.salon_id === s.id && i.paid_at)
      .sort((a, b) => (b.paid_at ?? "").localeCompare(a.paid_at ?? ""))[0];
    if (!last || !last.period_start || !last.period_end) {
      mrrEffective += s.plan === "yearly" ? PRICE_YEARLY / 12 : PRICE_MONTHLY;
      continue;
    }
    const months = Math.max(1, Math.round((new Date(last.period_end).getTime() - new Date(last.period_start).getTime()) / (30.44 * 86_400_000)));
    mrrEffective += (last.amount_paid - last.amount_refunded) / months;
  }

  const months: MonthRevenue[] = Array.from({ length: 13 }, (_, i) => {
    const m = shiftMonth(jstMonth(), -i);
    const created = invoices.filter((x) => monthOfIso(x.created_at) === m);
    const paidIn = invoices.filter((x) => monthOfIso(x.paid_at) === m);
    const paid = paidIn.reduce((s, x) => s + x.amount_paid, 0);
    const refunded = paidIn.reduce((s, x) => s + x.amount_refunded, 0);
    const feeEstimate = Math.round(paid * STRIPE_FEE_RATE);
    return {
      month: m,
      billed: created.reduce((s, x) => s + x.total, 0),
      paid,
      refunded,
      referralDiscount: created.reduce((s, x) => s + x.referral_credit, 0),
      couponDiscount: created.reduce((s, x) => s + x.discount_amount, 0),
      feeEstimate,
      net: paid - refunded - feeEstimate,
    };
  });

  return {
    mrrNormal,
    mrrEffective: Math.round(mrrEffective),
    arr: mrrNormal * 12,
    yearlyDiscount: yearly * (PRICE_MONTHLY * 12 - PRICE_YEARLY),
    uncollected: invoices.filter((x) => ["open", "uncollectible"].includes(x.status ?? "")).reduce((s, x) => s + (x.total - x.amount_paid), 0),
    months,
    targetSalons: settings?.target_salons ?? 100,
    paidSalons: paidSalons.length,
  };
}

/** 税込 → 税抜（消費税10%、1円未満切り捨て） */
export const excludingTax = (yen: number) => Math.floor(yen / 1.1);

export type Kpi = { name: string; target: string; value: string | null; definition: string };

/** 事業KPI（定義つき）。測れないものは value = null */
export async function loadKpis(): Promise<Kpi[]> {
  const admin = createAdminClient();
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const monthStart = jstToIso(`${jstMonth()}-01`, "00:00");
  const [salonsRes, remindersRes, bookingsRes, customersRes, eventsRes, overlapRes] = await Promise.all([
    admin.from("salons").select("id, subscription_status, beta_invite_code, line_webhook_verified_at, test_sent_at, created_at").limit(10000),
    admin.from("reminders").select("status").gte("updated_at", since30).in("status", ["sent", "failed"]).limit(100000),
    admin.from("bookings").select("id").eq("source", "reminder").neq("status", "canceled").gte("created_at", since30).limit(100000),
    admin.from("customers").select("line_user_id, line_blocked").is("archived_at", null).limit(200000),
    admin.from("events").select("type, props, created_at").in("type", ["subscription_status_changed", "beta_converted", "beta_expired"]).limit(100000),
    admin.rpc("count_overlapping_bookings"),
  ]);
  const salons = salonsRes.data ?? [];
  const live = salons.filter((s) => ["trialing", "active", "past_due", "beta"].includes(s.subscription_status));
  const setupDone = live.filter((s) => s.line_webhook_verified_at && s.test_sent_at).length;
  const sent = (remindersRes.data ?? []).filter((r) => r.status === "sent").length;
  const failed = (remindersRes.data ?? []).filter((r) => r.status === "failed").length;
  const cust = customersRes.data ?? [];
  const linked = cust.filter((c) => c.line_user_id && !c.line_blocked).length;
  const events = eventsRes.data ?? [];
  const betaConverted = events.filter((e) => e.type === "beta_converted").length;
  const betaEnded = betaConverted + events.filter((e) => e.type === "beta_expired").length;
  const newPaid = events.filter(
    (e) => e.created_at >= monthStart && (e.type === "beta_converted" || ((e.props as { from?: string; to?: string }).from === "trialing" && (e.props as { to?: string }).to === "active")),
  ).length;
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : null);
  const overlaps = typeof overlapRes.data === "number" ? overlapRes.data : null;

  return [
    { name: "ベータテスト店舗数", target: "5店舗", value: `${salons.filter((s) => s.beta_invite_code).length}店舗`, definition: "ベータ招待コードで登録した店舗の累計" },
    { name: "初期設定完了率", target: "100%", value: pct(setupDone, live.length), definition: "利用中の店舗のうち、LINE応答設定の確認とテスト配信まで終えた店舗の割合" },
    { name: "初期設定所要時間", target: "15分以内", value: null, definition: "画面を操作していた時間は記録していないため未計測（ベータ店舗への聞き取りで確認）" },
    { name: "来店記録入力時間", target: "60秒以内", value: null, definition: "入力にかかった時間は記録していないため未計測（ベータ店舗での実測で確認）" },
    { name: "LINE連携率", target: "80%以上", value: pct(linked, cust.length), definition: "全店舗の有効なお客さまのうち、LINE連携していてブロックされていない人の割合" },
    { name: "自動配信成功率", target: "99%以上", value: pct(sent, sent + failed), definition: "直近30日のリペア案内のうち、送信に成功した割合（成功÷（成功＋失敗））" },
    { name: "案内からの予約転換率", target: "15%以上", value: pct((bookingsRes.data ?? []).length, sent), definition: "直近30日：案内からの予約（取り消し除く）÷ 送信に成功した案内" },
    { name: "月間純増来店人数", target: "3人以上／店舗", value: null, definition: "「案内がなければ来なかった人」は直接測れないため未計測。案内経由の来店はレポートで確認できる" },
    { name: "ベータからの有料転換率", target: "80%以上", value: pct(betaConverted, betaEnded), definition: "ベータが終了した（または有料に移行した）店舗のうち、有料に移行した割合" },
    { name: "毎月の新規契約数", target: "10店舗以上", value: `${newPaid}店舗`, definition: "今月、体験・ベータから有料に切り替わった店舗の数" },
    { name: "重大な二重予約", target: "0件", value: overlaps == null ? null : `${overlaps}件`, definition: "同じスタッフの有効な予約の時間の重なり。DBの制約で登録できないため常に0のはず" },
  ];
}
