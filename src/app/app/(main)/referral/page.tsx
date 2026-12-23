import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { requireSalon } from "@/lib/auth";
import { formatDate, formatDateLong, jstDate, todayJst } from "@/lib/date";
import { PRICE_MONTHLY, PRICE_YEARLY, creditForInvoice, referralsToFreeYear } from "@/lib/referral-credit";
import { yen } from "@/lib/text";
import { getBaseUrl } from "@/lib/url";
import { CopyField } from "@/components/copy-field";
import { PageLoading } from "@/components/loading";

export const metadata: Metadata = { title: "お知り合いのサロンを紹介" };

const KIND: Record<string, string> = { grant: "付与", use: "使用", revoke: "取り消し" };

export default function ReferralPage() {
  return (
    <>
      <h1 className="text-xl font-bold">お知り合いのサロンを紹介</h1>
      <p className="mb-4 text-sm text-neutral-600">
        紹介したサロンが有料プランを始めると、<b>1店舗につき1か月分が無料</b>になります。上限はなく、<b>12店舗で1年間無料</b>です。紹介されたサロンも最初の1か月分が割引になります。
      </p>
      <Suspense fallback={<PageLoading />}>
        <Referral />
      </Suspense>
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="text-xl font-bold">{value}</div>
      {sub && <div className="text-xs text-neutral-500">{sub}</div>}
    </div>
  );
}

async function Referral() {
  const { supabase, salon } = await requireSalon();
  const base = await getBaseUrl();
  const today = todayJst();
  if (!salon.referral_code) return <p className="card text-sm">紹介コードがまだありません。運営までお問い合わせください。</p>;

  const url = `${base}/?ref=${salon.referral_code}#pricing`;
  const shareText = `まつげサロン向けの「リペアコール」を使っています。新規のお客さまに、リペア時期になるとサロンのLINEから自動で案内が届きます。このリンクから申し込むと最初の1か月分が割引になります。\n${url}`;
  const [qrSvg, qrPng, { data: refs }, { data: ledger }] = await Promise.all([
    QRCode.toString(url, { type: "svg", margin: 1 }),
    QRCode.toDataURL(url, { margin: 2, width: 600 }),
    supabase.from("referrals").select("id, status, rewarded_at, created_at").order("created_at", { ascending: false }),
    supabase.from("referral_credits").select("id, kind, months, amount_yen, note, created_at").order("created_at", { ascending: false }),
  ]);
  const list = refs ?? [];
  const credits = ledger ?? [];
  const granted = credits.filter((c) => c.kind === "grant").reduce((s, c) => s + c.months, 0);
  const used = -credits.filter((c) => c.kind === "use").reduce((s, c) => s + c.months, 0);
  const balance = credits.reduce((s, c) => s + c.months, 0);
  const discount = credits.filter((c) => c.kind === "use").reduce((s, c) => s + (c.amount_yen ?? 0), 0);

  const plan = salon.plan ?? "monthly";
  const price = plan === "yearly" ? PRICE_YEARLY : PRICE_MONTHLY;
  const nextCredit = creditForInvoice({ plan, balanceMonths: balance, invoiceTotal: price });
  const paying = ["active", "trialing", "past_due"].includes(salon.subscription_status);

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <CopyField label="紹介URL（これを送るだけでOK）" value={url} />
        <a href={`https://line.me/R/share?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer" className="btn-primary w-full bg-[#06C755]">LINEで送る</a>
        <CopyField label="紹介コード（申し込み画面で入力してもらう場合）" value={salon.referral_code} />
        <div className="text-center">
          <div className="mx-auto w-40" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <a href={qrPng} download={`repaircall-referral-${salon.referral_code}.png`} className="mt-1 inline-block text-sm text-brand-600 underline">QRコードを画像で保存</a>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2">
        <Stat label="紹介した店舗" value={`${list.length}店`} sub={`無料体験中 ${list.filter((r) => r.status === "signed_up").length}店`} />
        <Stat label="有料プランになった店舗" value={`${list.filter((r) => r.status === "rewarded").length}店`} />
        <Stat label="もらった無料期間" value={`${granted}か月`} sub={`使用済み ${used}か月`} />
        <Stat label="残りの無料期間" value={`${Math.max(0, balance)}か月`} sub={`割引の合計 ${yen(discount)}`} />
      </section>

      <section className="card text-sm">
        <p>1年間無料まで、あと <b className="text-lg">{referralsToFreeYear(granted)}</b> 店舗</p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-neutral-100">
          <div className="h-full bg-brand-500" style={{ width: `${Math.min(100, (granted / 12) * 100)}%` }} />
        </div>
      </section>

      {paying && (
        <section className="card space-y-1 text-sm">
          <h2 className="font-bold">次回の請求（予定）</h2>
          <p>
            {salon.current_period_end ? `${formatDateLong(jstDate(salon.current_period_end))}` : "次回の請求日"}：
            <b className="ml-1 text-lg">{yen(price - nextCredit.amount)}</b>
            {nextCredit.months > 0 && <span className="ml-1 text-neutral-600">（紹介特典 {nextCredit.months}か月分 −{yen(nextCredit.amount)}）</span>}
          </p>
          <p className="text-xs text-neutral-500">{plan === "yearly" ? "年額プランは、更新時に最大12か月分（12か月分なら全額）を差し引きます。" : "月額プランは、毎月の請求から1か月分ずつ差し引きます。"}実際の金額は請求書でご確認ください。</p>
        </section>
      )}

      {credits.length > 0 && (
        <section>
          <h2 className="mb-2 font-bold">特典の履歴</h2>
          <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm">
            {credits.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-4 py-2">
                <span>
                  {KIND[c.kind]} {c.months > 0 ? `+${c.months}` : c.months}か月{c.amount_yen ? `（${yen(c.amount_yen)}）` : ""}
                  <span className="block text-xs text-neutral-500">{c.note}</span>
                </span>
                <span className="text-xs text-neutral-500">{formatDate(jstDate(c.created_at), today)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs leading-relaxed text-neutral-500">
        特典は紹介したサロンの初回の有料のお支払いが完了したときに付与されます（無料体験だけでは付与されません）。紹介したサロンが返金・チャージバックとなった場合は取り消されます。特典は現金に換えることはできません。紹介したサロンの情報はお知らせしていません。
        <Link href="/legal/referral" className="ml-1 underline">紹介制度の規約</Link>
      </p>
    </div>
  );
}
