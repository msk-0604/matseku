import "server-only";
import { addDays, jstMonth, jstToIso, todayJst } from "@/lib/date";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * 運営者向けの集計。お客さまの個人情報（名前・カルテ）は一切読まない。
 * 対象はサロン単位の件数と利用状況だけ。
 */

const MONTHLY = 7480;
const YEARLY = 74800;
const PAID = ["active", "past_due"];
const LIVE = ["trialing", "active", "past_due", "beta"];

export type SalonMetric = {
  id: string;
  name: string;
  status: string;
  plan: string | null;
  createdAt: string;
  trialEndsAt: string | null;
  setupDone: boolean;
  setupSteps: { line: boolean; webhook: boolean; slots: boolean };
  lastActiveDay: string | null;
  reminderBookingsThisMonth: number;
  pushThisMonth: number;
  pushLimit: number;
  paymentFailedRecently: boolean;
  source: string;
  risks: string[];
};

export type Metrics = {
  today: string;
  mrr: number;
  paidCount: number;
  trialCount: number;
  betaCount: number;
  conversion: { converted: number; ended: number };
  churn: { canceled: number; base: number };
  setupRate: { done: number; total: number };
  active7: { active: number; total: number };
  sources: { source: string; trials: number; paid: number }[];
  salons: SalonMetric[];
};

function sourceOf(s: { acquisition: Record<string, string | null> | null; beta_invite_code: string | null }): string {
  const a = s.acquisition ?? {};
  if (a.ref) return `紹介：${a.ref}`;
  if (s.beta_invite_code) return `招待：${s.beta_invite_code}`;
  if (a.utm_source) return `UTM：${a.utm_source}${a.utm_campaign ? ` / ${a.utm_campaign}` : ""}`;
  return "直接";
}

export async function loadMetrics(): Promise<Metrics> {
  const admin = createAdminClient();
  const today = todayJst();
  const month = jstMonth();
  const monthStartIso = jstToIso(`${month}-01`, "00:00");
  const since30 = addDays(today, -30);
  const since7 = addDays(today, -6);

  const [salonsRes, slotsRes, activityRes, bookingsRes, usageRes, failedRes, statusRes, visitsRes, linkedRes, feedbackRes] = await Promise.all([
    admin
      .from("salons")
      .select("id, name, subscription_status, plan, created_at, trial_ends_at, line_connected_at, line_webhook_verified_at, monthly_push_limit, acquisition, beta_invite_code")
      .order("created_at", { ascending: false })
      .limit(5000),
    admin.from("slots").select("salon_id").limit(100000),
    admin.from("salon_activity").select("salon_id, day").gte("day", since30).limit(100000),
    admin.from("bookings").select("salon_id").eq("source", "reminder").neq("status", "canceled").gte("created_at", monthStartIso).limit(100000),
    admin.from("line_usage").select("salon_id, push_count").eq("month", month),
    admin.from("events").select("salon_id").eq("type", "payment_failed").gte("created_at", jstToIso(addDays(today, -14), "00:00")),
    admin.from("events").select("salon_id, props, created_at").eq("type", "subscription_status_changed").limit(100000),
    // 直近14日の来店記録の登録数（店舗ごと）
    admin.from("visits").select("salon_id").gte("created_at", jstToIso(addDays(today, -14), "00:00")).limit(100000),
    // LINE連携しているお客さまの数（件数だけ。個人情報は読まない）
    admin.from("customers").select("salon_id").not("line_user_id", "is", null).is("archived_at", null).limit(100000),
    // 直近30日のフィードバック（継続意思・満足度だけ）
    admin.from("feedback").select("salon_id, continue_intent, satisfaction").gte("created_at", jstToIso(since30, "00:00")).limit(10000),
  ]);
  const visits14 = new Map<string, number>();
  for (const r of visitsRes.data ?? []) visits14.set(r.salon_id, (visits14.get(r.salon_id) ?? 0) + 1);
  const linked = new Map<string, number>();
  for (const r of linkedRes.data ?? []) linked.set(r.salon_id, (linked.get(r.salon_id) ?? 0) + 1);
  const unhappy = new Set(
    (feedbackRes.data ?? []).filter((f) => f.continue_intent === "no" || (f.satisfaction != null && f.satisfaction <= 2)).map((f) => f.salon_id as string),
  );

  const salonsRaw = salonsRes.data ?? [];
  const hasSlots = new Set((slotsRes.data ?? []).map((r) => r.salon_id as string));
  const lastActive = new Map<string, string>();
  for (const r of activityRes.data ?? []) {
    const cur = lastActive.get(r.salon_id);
    if (!cur || r.day > cur) lastActive.set(r.salon_id, r.day);
  }
  const reminderBookings = new Map<string, number>();
  for (const r of bookingsRes.data ?? []) reminderBookings.set(r.salon_id, (reminderBookings.get(r.salon_id) ?? 0) + 1);
  const usage = new Map((usageRes.data ?? []).map((r) => [r.salon_id as string, r.push_count as number]));
  const failed = new Set((failedRes.data ?? []).map((r) => r.salon_id as string));

  const statusEvents = (statusRes.data ?? []) as { salon_id: string; props: { from?: string; to?: string }; created_at: string }[];
  const everConverted = new Set(statusEvents.filter((e) => e.props.from === "trialing" && e.props.to === "active").map((e) => e.salon_id));
  const canceledThisMonth = new Set(
    statusEvents.filter((e) => e.props.to === "canceled" && e.created_at >= monthStartIso).map((e) => e.salon_id),
  );

  const salons: SalonMetric[] = salonsRaw.map((s) => {
    const steps = { line: Boolean(s.line_connected_at), webhook: Boolean(s.line_webhook_verified_at), slots: hasSlots.has(s.id) };
    const setupDone = steps.line && steps.webhook && steps.slots;
    const last = lastActive.get(s.id) ?? null;
    const risks: string[] = [];
    if (LIVE.includes(s.subscription_status)) {
      const age = Math.floor((Date.now() - new Date(s.created_at).getTime()) / 86_400_000);
      if (!last || last < addDays(today, -7)) risks.push("7日ログインなし");
      if (!setupDone) risks.push("初期設定が未完了");
      if (s.subscription_status === "past_due" || failed.has(s.id)) risks.push("決済失敗");
      if (age >= 14 && !(visits14.get(s.id) ?? 0)) risks.push("14日間 来店記録なし");
      if (age >= 14 && steps.line && (linked.get(s.id) ?? 0) < 3) risks.push("LINE連携のお客さまが少ない");
      if (unhappy.has(s.id)) risks.push("フィードバックで不満・継続しない意向");
    }
    return {
      id: s.id,
      name: s.name,
      status: s.subscription_status,
      plan: s.plan,
      createdAt: s.created_at,
      trialEndsAt: s.trial_ends_at,
      setupDone,
      setupSteps: steps,
      lastActiveDay: last,
      reminderBookingsThisMonth: reminderBookings.get(s.id) ?? 0,
      pushThisMonth: usage.get(s.id) ?? 0,
      pushLimit: s.monthly_push_limit ?? 190,
      paymentFailedRecently: failed.has(s.id),
      source: sourceOf(s),
      risks,
    };
  });

  const paid = salons.filter((s) => PAID.includes(s.status));
  const live = salons.filter((s) => LIVE.includes(s.status));
  const mrr = Math.round(paid.reduce((sum, s) => sum + (s.plan === "yearly" ? YEARLY / 12 : MONTHLY), 0));

  // 体験が終わった店（trial_ends_at が過去）のうち、有料に切り替わった店
  const nowIso = new Date().toISOString();
  const ended = salons.filter((s) => s.trialEndsAt && s.trialEndsAt < nowIso);
  const converted = ended.filter((s) => everConverted.has(s.id) || PAID.includes(s.status)).length;

  const sourceMap = new Map<string, { trials: number; paid: number }>();
  for (const s of salons) {
    const g = sourceMap.get(s.source) ?? { trials: 0, paid: 0 };
    g.trials++;
    if (PAID.includes(s.status) || everConverted.has(s.id)) g.paid++;
    sourceMap.set(s.source, g);
  }

  return {
    today,
    mrr,
    paidCount: paid.length,
    trialCount: salons.filter((s) => s.status === "trialing").length,
    betaCount: salons.filter((s) => s.status === "beta").length,
    conversion: { converted, ended: ended.length },
    churn: { canceled: canceledThisMonth.size, base: paid.length + canceledThisMonth.size },
    setupRate: { done: live.filter((s) => s.setupDone).length, total: live.length },
    active7: { active: live.filter((s) => s.lastActiveDay && s.lastActiveDay >= since7).length, total: live.length },
    sources: [...sourceMap.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.trials - a.trials),
    salons,
  };
}

export const pct = (n: number, d: number) => (d === 0 ? "—" : `${Math.round((n / d) * 100)}%`);

export type ReferralStats = {
  signups: number;
  paid: number;
  rejected: number;
  reversed: number;
  paidShare: { referral: number; total: number };
  grantedMonths: number;
  unusedMonths: number;
  futureDiscountYen: number;
  topReferrers: { name: string; signups: number; paid: number; balance: number }[];
  suspicious: { name: string; reason: string }[];
};

/** 紹介制度の集計（店舗名・件数のみ。お客さまの個人情報は扱わない） */
export async function loadReferralStats(): Promise<ReferralStats> {
  const admin = createAdminClient();
  const [{ data: refs }, { data: credits }, { data: salons }] = await Promise.all([
    admin.from("referrals").select("referrer_salon_id, referred_salon_id, status, reason").limit(100000),
    admin.from("referral_credits").select("salon_id, kind, months").limit(100000),
    admin.from("salons").select("id, name, subscription_status, plan").limit(10000),
  ]);
  const name = new Map((salons ?? []).map((s) => [s.id as string, s.name as string]));
  const planOf = new Map((salons ?? []).map((s) => [s.id as string, (s.plan as string | null) ?? "monthly"]));
  const r = refs ?? [];
  const balance = new Map<string, number>();
  let granted = 0;
  for (const c of credits ?? []) {
    balance.set(c.salon_id, (balance.get(c.salon_id) ?? 0) + c.months);
    if (c.kind === "grant") granted += c.months;
  }
  const unused = [...balance.values()].reduce((s, v) => s + Math.max(0, v), 0);
  const future = [...balance.entries()].reduce((s, [id, v]) => s + Math.max(0, v) * (planOf.get(id) === "yearly" ? 6233 : 7480), 0);

  const per = new Map<string, { signups: number; paid: number }>();
  for (const x of r) {
    const p = per.get(x.referrer_salon_id) ?? { signups: 0, paid: 0 };
    p.signups++;
    if (x.status === "rewarded") p.paid++;
    per.set(x.referrer_salon_id, p);
  }
  const paidSalons = (salons ?? []).filter((s) => ["active", "past_due"].includes(s.subscription_status as string)).map((s) => s.id as string);
  const referredIds = new Set(r.filter((x) => x.status !== "rejected").map((x) => x.referred_salon_id));

  return {
    signups: r.filter((x) => x.status !== "rejected").length,
    paid: r.filter((x) => x.status === "rewarded").length,
    rejected: r.filter((x) => x.status === "rejected").length,
    reversed: r.filter((x) => x.status === "reversed").length,
    paidShare: { referral: paidSalons.filter((id) => referredIds.has(id)).length, total: paidSalons.length },
    grantedMonths: granted,
    unusedMonths: unused,
    futureDiscountYen: future,
    topReferrers: [...per.entries()]
      .map(([id, v]) => ({ name: name.get(id) ?? "（削除済み）", ...v, balance: balance.get(id) ?? 0 }))
      .sort((a, b) => b.paid - a.paid || b.signups - a.signups)
      .slice(0, 20),
    suspicious: r.filter((x) => x.status === "rejected" || x.status === "reversed").map((x) => ({ name: name.get(x.referrer_salon_id) ?? "", reason: x.reason ?? x.status })),
  };
}
