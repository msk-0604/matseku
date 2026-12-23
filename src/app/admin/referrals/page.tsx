import { Suspense } from "react";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin-auth";
import { loadReferralStats, pct } from "@/lib/admin-metrics";
import { yen } from "@/lib/text";

export const metadata: Metadata = { title: "紹介制度" };

export default function AdminReferralsPage() {
  return (
    <Suspense fallback={<p className="py-16 text-center text-sm text-neutral-400">集計中…</p>}>
      <Referrals />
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

async function Referrals() {
  await requireAdmin();
  const r = await loadReferralStats();
  return (
    <div className="space-y-6 pt-4">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="紹介経由の登録" value={`${r.signups}店`} />
        <Kpi label="紹介経由の有料成約" value={`${r.paid}店`} sub={`有料店舗のうち ${pct(r.paidShare.referral, r.paidShare.total)}`} />
        <Kpi label="付与した特典" value={`${r.grantedMonths}か月`} />
        <Kpi label="未使用の特典" value={`${r.unusedMonths}か月`} sub={`将来の割引予定 約${yen(r.futureDiscountYen)}`} />
      </section>
      <p className="text-xs text-neutral-500">紹介による顧客獲得コスト＝付与した特典の金額です（有料成約1店舗あたり1か月分：月額 7,480円／年額 6,233円）。</p>
      <section>
        <h2 className="mb-2 font-bold">紹介元の店舗</h2>
        <table className="w-full max-w-xl rounded-xl border border-neutral-200 bg-white text-sm">
          <thead className="text-left text-xs text-neutral-500"><tr><th className="px-3 py-2">店舗</th><th className="px-3 py-2 text-right">紹介</th><th className="px-3 py-2 text-right">有料成約</th><th className="px-3 py-2 text-right">残り特典</th></tr></thead>
          <tbody className="divide-y divide-neutral-100">
            {r.topReferrers.map((t, i) => (
              <tr key={i}><td className="px-3 py-2">{t.name}</td><td className="px-3 py-2 text-right">{t.signups}</td><td className="px-3 py-2 text-right">{t.paid}</td><td className="px-3 py-2 text-right">{t.balance}か月</td></tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2 className="mb-2 font-bold">要確認（対象外・取り消し：{r.rejected + r.reversed}件）</h2>
        {r.suspicious.length === 0 ? <p className="text-sm text-neutral-500">ありません</p> : (
          <ul className="list-disc pl-5 text-sm">{r.suspicious.map((s, i) => <li key={i}>{s.name}：{s.reason}</li>)}</ul>
        )}
      </section>
    </div>
  );
}
