import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BetaForm } from "./beta-form";

export const metadata: Metadata = { title: "ベータ版のお申し込み" };

export default function BetaPage() {
  return (
    <main className="mx-auto max-w-md px-6 py-10">
      <p className="text-sm font-semibold text-brand-600">リペアコール ベータ版</p>
      <h1 className="mt-1 text-2xl font-bold">ベータ版のお申し込み</h1>
      <ul className="mt-4 space-y-1 text-sm leading-relaxed text-neutral-700">
        <li>・招待を受けたサロンさま限定です</li>
        <li>・<b>無料期間中は完全無料</b>、クレジットカードの登録は不要です</li>
        <li>・すべての機能をお使いいただけます</li>
        <li>・<b>無料期間が終わっても自動で課金されることはありません</b>。続ける場合だけ、ご自身でお申し込みください</li>
      </ul>
      <Suspense>
        <BetaForm />
      </Suspense>
      <p className="mt-8 text-center text-xs text-neutral-500">
        <Link href="/legal/terms" className="underline">利用規約</Link>・<Link href="/legal/privacy" className="underline">プライバシーポリシー</Link>
      </p>
    </main>
  );
}
