import type { Metadata } from "next";
import Link from "next/link";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "CSVから取り込む" };

export default function ImportPage() {
  return (
    <>
      <Link href="/app/customers" className="text-sm text-neutral-500">← 顧客一覧</Link>
      <h1 className="mt-2 mb-1 text-xl font-bold">お客さまをCSVから取り込む</h1>
      <p className="mb-4 text-sm text-neutral-600">今まで使っていた顧客台帳（Excel・ほかの予約システム）から、まとめて登録できます。</p>

      <section className="card mb-4 space-y-2 text-sm">
        <h2 className="font-bold">1. テンプレートに入れる</h2>
        <a href="/app/customers/import/template" download className="btn-secondary w-full">テンプレート（CSV）をダウンロード</a>
        <ul className="space-y-1 text-xs leading-relaxed text-neutral-600">
          <li>・必須は「名前」と「ふりがな（ひらがな）」だけです。ほかは空欄でも大丈夫です。</li>
          <li>・日付は 2026/1/5 のように入れてください。</li>
          <li>・「最終来店日」を入れると、リペアの目安と「来なくなったお客さま」に使われます（金額は入りません）。</li>
          <li>・アレルギー・パッチテスト日は、ご本人の同意がある場合だけ「本人同意」に「はい」と入れて取り込めます。</li>
          <li>・Excel で保存した CSV（Shift_JIS）もそのまま読めます。</li>
        </ul>
        <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">
          取り込んだだけでは<b>LINE連携はされません</b>。次回ご来店のときに、来店記録のあとのQRを読み取ってもらうと、リペア案内が届くようになります。
        </p>
      </section>

      <ImportForm />
    </>
  );
}
