import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin-auth";

export const metadata: Metadata = { title: { default: "運営管理", template: "%s | 運営管理" }, robots: { index: false } };

async function Gate({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return <>{children}</>;
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-4 pb-16">
      <header className="flex flex-col gap-1 border-b border-neutral-200 py-3 sm:flex-row sm:items-center sm:gap-4">
        <span className="font-bold">リペアコール 運営管理</span>
        <nav className="-mx-4 flex gap-4 overflow-x-auto whitespace-nowrap px-4 pb-1 text-sm sm:mx-0 sm:px-0">
          <Link href="/admin" className="text-brand-600">ダッシュボード</Link>
          <Link href="/admin/revenue" className="text-brand-600">売上・KPI</Link>
          <Link href="/admin/invites" className="text-brand-600">ベータ招待</Link>
          <Link href="/admin/feedback" className="text-brand-600">フィードバック</Link>
          <Link href="/admin/referrals" className="text-brand-600">紹介</Link>
          <Link href="/admin/settings" className="text-brand-600">運営設定</Link>
        </nav>
      </header>
      <Suspense fallback={<p className="py-16 text-center text-sm text-neutral-400">読み込み中…</p>}>
        <Gate>{children}</Gate>
      </Suspense>
    </div>
  );
}
