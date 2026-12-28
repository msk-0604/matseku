import { Suspense } from "react";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin-auth";
import { loadMetrics, loadReferralStats, pct } from "@/lib/admin-metrics";
import { STRIPE_FEE_RATE, excludingTax, loadKpis, loadRevenue } from "@/lib/admin-revenue";
import { PRICE_MONTHLY } from "@/lib/referral-credit";
import { changeRate } from "@/lib/salon-report";
import { yen } from "@/lib/text";

export const metadata: Metadata = { title: "売上・KPI" };

export default function RevenuePage() {
  return (
    <Suspense fallback={<p className="py-16 text-center text-sm text-neutral-400">集計中…</p>}>
      <RevenueView />
    </Suspense>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-neutral-500">{sub}</div>}
    </div>
  );
}

const delta = (n: number | null) => (n == null ? "—" : `${n >= 0 ? "+" : ""}${n}%`);

async function RevenueView() {
  await requireAdmin();
  const [rev, kpis, metrics, referral] = await Promise.all([loadRevenue(), loadKpis(), loadMetrics(), loadReferralStats()]);
  const [cur, prev] = rev.months;
  const yoy = rev.months[12];
  const targetMrr = rev.targetSalons * PRICE_MONTHLY;
  const allKpis = [
    ...kpis,
    { name: "月間解約率", target: "2%以下", value: pct(metrics.churn.canceled, metrics.churn.base), definition: "今月解約した店舗 ÷（有料店舗＋今月解約した店舗）" },
    { name: "紹介経由の新規契約割合", target: "30%以上", value: pct(referral.paidShare.referral, referral.paidShare.total), definition: "有料店舗のうち、紹介経由で登録した店舗の割合" },
  ];

  return (
    <div className="space-y-8 pt-4">
      <section>
        <h2 className="mb-2 font-bold">目標</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="有料店舗" value={`${rev.paidSalons} / ${rev.targetSalons}店`} sub={`達成率 ${pct(rev.paidSalons, rev.targetSalons)}`} />
          <Kpi label="MRR（通常料金）" value={yen(rev.mrrNormal)} sub={`目標 ${yen(targetMrr)}・達成率 ${pct(rev.mrrNormal, targetMrr)}`} />
          <Kpi label="実質MRR" value={yen(rev.mrrEffective)} sub="紹介特典などの割引を反映（年額は12で割る）" />
          <Kpi label="ARR" value={yen(rev.arr)} sub="通常料金MRR × 12" />
        </div>
        <p className="mt-2 text-xs text-neutral-500">無料体験中 {metrics.trialCount}店・ベータ中 {metrics.betaCount}店は有料店舗に含みません。</p>
      </section>

      <section>
        <h2 className="mb-2 font-bold">今月の売上</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="入金額（税込）" value={yen(cur.paid)} sub={`税抜 ${yen(excludingTax(cur.paid))}・前月比 ${delta(changeRate(cur.paid, prev.paid))}・前年同月比 ${delta(changeRate(cur.paid, yoy?.paid ?? 0))}`} />
          <Kpi label="請求額（税込）" value={yen(cur.billed)} sub="今月作られた請求（値引き後）" />
          <Kpi label="Stripe手数料（推定）" value={yen(cur.feeEstimate)} sub={`入金額 × ${Math.round(STRIPE_FEE_RATE * 1000) / 10}%。実額はStripeで確認`} />
          <Kpi label="差し引き（推定）" value={yen(cur.net)} sub="入金 − 返金 − 手数料" />
          <Kpi label="返金額" value={yen(cur.refunded)} />
          <Kpi label="紹介割引額" value={yen(cur.referralDiscount)} sub={`クーポン割引 ${yen(cur.couponDiscount)}`} />
          <Kpi label="年額割引（年あたり）" value={yen(rev.yearlyDiscount)} sub="年額契約の月額換算との差" />
          <Kpi label="未回収" value={yen(rev.uncollected)} sub="支払い待ち・失敗の請求" />
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-bold">月別</h2>
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
              <tr>{["月", "請求", "入金", "返金", "紹介割引", "手数料(推定)", "差し引き"].map((h) => <th key={h} className="px-3 py-2 text-right first:text-left">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rev.months.map((m) => (
                <tr key={m.month}>
                  <td className="px-3 py-1.5">{m.month}</td>
                  {[m.billed, m.paid, m.refunded, m.referralDiscount, m.feeEstimate, m.net].map((v, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{yen(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-bold">事業KPI（暫定の目標）</h2>
        <p className="mb-2 text-xs text-neutral-500">目標は検証用の暫定値で、業界平均や実績ではありません。測れないものは「未計測」と表示しています。</p>
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
              <tr><th className="px-3 py-2">KPI</th><th className="px-3 py-2">目標</th><th className="px-3 py-2">現在</th><th className="px-3 py-2">集計方法</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {allKpis.map((k) => (
                <tr key={k.name}>
                  <td className="px-3 py-2 font-semibold">{k.name}</td>
                  <td className="px-3 py-2">{k.target}</td>
                  <td className={`px-3 py-2 tabular-nums ${k.value == null ? "text-neutral-400" : ""}`}>{k.value ?? "未計測"}</td>
                  <td className="px-3 py-2 text-xs text-neutral-600">{k.definition}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
