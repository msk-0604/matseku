import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { LineConnectGuide, LineResponseGuide } from "@/components/line-guide";
import { PageLoading } from "@/components/loading";
import { LineStatus } from "@/components/line-status";

export const metadata: Metadata = { title: "LINE接続" };

export default function LineSettingsPage({ searchParams }: PageProps<"/app/settings/line">) {
  return (
    <>
      <Link href="/app/settings" className="text-sm text-neutral-500">← 設定</Link>
      <h1 className="mt-2 mb-4 text-xl font-bold">LINE公式アカウントの接続</h1>
      <Suspense fallback={<PageLoading />}>
        <LineSettings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function LineSettings({ searchParams }: { searchParams: PageProps<"/app/settings/line">["searchParams"] }) {
  const { salon } = await requireSalon();
  const n = Number((await searchParams).n ?? 0) || 0;
  return (
    <div className="space-y-4">
      <LineStatus salon={salon} recheckHref={`/app/settings/line?n=${n + 1}`} />
      <section className="card">
        <h2 className="mb-3 font-bold">1. トークンとシークレットを貼り付ける</h2>
        <LineConnectGuide salon={salon} />
      </section>
      <section className="card">
        <h2 className="mb-3 font-bold">2. LINEの応答設定（Webhookオン・応答メッセージオフ）</h2>
        <LineResponseGuide salon={salon} />
      </section>
    </div>
  );
}
