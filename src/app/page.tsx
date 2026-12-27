import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PricingForm } from "./pricing-form";

export const metadata: Metadata = {
  title: { absolute: "リペアコール｜新規のお客様を、あなたのサロンのリピーターへ" },
  description: "マツエクサロン向け。来店から約3週間後、サロンのLINEからリペアのご案内を自動送信。お客さまはLINEからそのまま予約できます。月額7,480円（税込）・初期費用0円。",
};

const VALUES = [
  ["リペアの案内を自動で", "来店から約3週間後（お客さまごとに設定可）、サロンのLINE公式アカウントから案内が自動で届きます。毎回の連絡の手間がなくなります。"],
  ["LINEからそのまま予約", "案内のボタンから空いている時間を選ぶだけ。お客さまはアプリのインストールも会員登録も不要です。変更・キャンセルもLINEから。"],
  ["空き枠を埋める", "リペア時期のお客さまに、空いている枠をご案内。電話やホットペッパーの予約も登録できるので、二重予約になりません。"],
  ["カルテもスマホで", "アレルギー・マツエク設計（長さ・カール・太さ・本数）・施術写真を記録。前回の内容を呼び出すので、入力は1分ほどです。"],
  ["来なくなる前に気づく", "最後の来店から日数がたったお客さまを一覧で確認できます。"],
  ["効果が数字でわかる", "案内から戻ったお客さまの人数・売上、再来店率を毎月のレポートで確認できます。"],
] as const;

const STEPS = [
  ["ご来店時", "お会計のときに、お客さまにQRコードを読み取ってもらいます（お客さまの同意のうえでLINE連携）"],
  ["約3週間後", "サロンのLINEから「そろそろリペアの時期です」と自動でご案内"],
  ["ご予約", "お客さまはLINEの中で空き時間を選んで予約。サロンにはメールでお知らせ"],
] as const;

const FAQ = [
  ["ホットペッパービューティーと一緒に使えますか？", "はい。新規のお客さまはこれまでどおりホットペッパーなどで集客し、ご来店時にお客さまの同意を得てサロンのLINEと連携します。媒体の利用規約に反するような誘導（媒体内での別予約への誘導など）は行いません。ホットペッパーで入った予約は、リペアコールに手動で登録できます（数タップ）。"],
  ["LINE公式アカウントの料金はかかりますか？", "無料プラン（月200通）の範囲で使えるよう、月の送信数に上限（初期値190通）を設けています。上限は店舗ごとに変えられます。"],
  ["パソコンがなくても使えますか？", "日々の操作はスマホだけでできます。最初のLINE接続だけ、パソコンがあると作業しやすいです（画像つきの手順があります）。"],
  ["解約するとデータはどうなりますか？", "解約後90日間は読み取り専用で保持し、CSVで書き出せます。その後削除します（7日前にお知らせします）。"],
] as const;

export default function Home() {
  return (
    <main className="mx-auto max-w-md px-6 pb-16">
      <section className="py-12">
        <p className="text-sm font-semibold text-brand-600">マツエクサロン向け 再来店サポート</p>
        <h1 className="mt-2 text-3xl leading-snug font-bold">
          新規のお客様を、
          <br />
          あなたのサロンの
          <br />
          リピーターへ。
        </h1>
        <p className="mt-4 leading-relaxed text-neutral-700">
          来店から約3週間後、サロンのLINEからリペアのご案内を自動送信。お客さまはLINEからそのまま予約できます。
        </p>
        <div className="mt-6 flex gap-3">
          <a href="#pricing" className="btn-primary flex-1">無料で試す</a>
          <Link href="/app/login" className="btn-secondary flex-1">ログイン</Link>
        </div>
        <p className="mt-3 text-xs text-neutral-500">14日間無料・月額7,480円（税込）・初期費用0円・いつでも解約できます</p>
        <Link href="/demo" className="mt-3 inline-block text-sm font-bold text-brand-600 underline">登録なしで画面を体験する（デモ）→</Link>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">しくみ</h2>
        <ol className="space-y-2">
          {STEPS.map(([when, what], i) => (
            <li key={when} className="card flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">{i + 1}</span>
              <span>
                <b className="block">{when}</b>
                <span className="text-sm leading-relaxed text-neutral-700">{what}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-10 space-y-3">
        <h2 className="text-xl font-bold">サロンにとっての価値</h2>
        {VALUES.map(([title, body]) => (
          <div key={title} className="card">
            <h3 className="font-bold">{title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-neutral-700">{body}</p>
          </div>
        ))}
      </section>

      <section className="mt-10 rounded-xl border border-brand-200 bg-brand-50 p-5">
        <h2 className="font-bold">費用対効果の目安（試算例）</h2>
        <p className="mt-2 text-sm leading-relaxed text-neutral-800">
          平均客単価6,000円のサロンで、ご案内をきっかけに<b>月3人</b>のお客さまが戻ってきた場合、追加の売上は<b>月18,000円</b>。月額7,480円の約2.4倍です。
        </p>
        <p className="mt-2 text-xs leading-relaxed text-neutral-600">
          ※ 計算の一例です。売上の増加をお約束するものではありません。実際の利益は、施術の原価や人件費などによって異なります。
        </p>
      </section>

      <section className="mt-10 space-y-2">
        <h2 className="text-xl font-bold">紹介制度</h2>
        <p className="text-sm leading-relaxed text-neutral-700">
          お知り合いのサロンをご紹介いただき、そのサロンが有料プランを始めると、<b>1店舗につき1か月分が無料</b>になります。上限はなく、<b>12店舗で1年間無料</b>。紹介されたサロンも最初の1か月分が割引になります。
          <Link href="/legal/referral" className="ml-1 text-brand-600 underline">紹介制度の規約</Link>
        </p>
      </section>

      <section id="pricing" className="scroll-mt-4 pt-12">
        <h2 className="mb-1 text-xl font-bold">料金</h2>
        <p className="mb-1 text-sm text-neutral-700">すべての機能が使える1プランです。</p>
        <p className="mb-4 text-xs text-neutral-500">月額7,480円（税込）＝6,800円（税抜）／年額74,800円（税込・2か月分お得）／初期費用0円／14日間の無料体験（期間中の解約で料金はかかりません）</p>
        <Suspense>
          <PricingForm />
        </Suspense>
      </section>

      <section className="mt-12 space-y-3">
        <h2 className="text-xl font-bold">よくあるご質問</h2>
        {FAQ.map(([q, a]) => (
          <details key={q} className="card">
            <summary className="cursor-pointer font-semibold">{q}</summary>
            <p className="mt-2 text-sm leading-relaxed text-neutral-700">{a}</p>
          </details>
        ))}
      </section>

      <footer className="mt-16 space-y-3 border-t border-neutral-200 pt-6 text-center text-xs text-neutral-500">
        <p>運営：Stark Lab</p>
        <nav className="flex flex-wrap justify-center gap-x-4 gap-y-2">
          <Link href="/legal/tokushoho">特定商取引法に基づく表記</Link>
          <Link href="/legal/terms">利用規約</Link>
          <Link href="/legal/referral">紹介制度の規約</Link>
          <Link href="/legal/privacy">プライバシーポリシー</Link>
        </nav>
      </footer>
    </main>
  );
}
