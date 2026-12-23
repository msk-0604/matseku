import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { formatDateLong, jstDate } from "@/lib/date";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { cancelDeletion, requestDeletion } from "./actions";

export const metadata: Metadata = { title: "データとアカウント" };

const ACTION: Record<string, string> = {
  login: "ログイン",
  data_exported: "データの書き出し",
  customer_deleted: "お客さまの削除",
  visit_deleted: "来店記録の削除",
  line_settings_updated: "LINE接続の変更",
  deletion_requested: "退会（データ削除）の依頼",
  deletion_canceled: "退会の取り消し",
  beta_extended: "ベータ期間の延長（運営）",
};

export default function DataPage() {
  return (
    <>
      <Link href="/app/settings" className="text-sm text-neutral-500">← 設定</Link>
      <h1 className="mt-2 mb-4 text-xl font-bold">データとアカウント</h1>
      <Suspense fallback={<PageLoading />}>
        <Data />
      </Suspense>
    </>
  );
}

async function Data() {
  const { supabase, salon } = await requireSalon();
  const { data: logs } = await supabase.from("audit_logs").select("action, actor_kind, created_at").order("created_at", { ascending: false }).limit(30);
  const deleteOn = salon.deletion_requested_at ? new Date(new Date(salon.deletion_requested_at).getTime() + 7 * 86_400_000).toISOString() : null;

  return (
    <div className="space-y-4">
      <section className="card space-y-2">
        <h2 className="font-bold">データの書き出し（CSV）</h2>
        <p className="text-sm text-neutral-600">Excel などで開けます。解約後・読み取り専用のときも書き出せます。</p>
        {/* ファイルのダウンロードなので通常のリンクにする（画面の移動ではない） */}
        <div className="grid gap-2">
          <a href="/api/export/customers" download className="btn-secondary">お客さま一覧</a>
          <a href="/api/export/visits" download className="btn-secondary">来店記録</a>
          <a href="/api/export/bookings" download className="btn-secondary">予約</a>
        </div>
        <p className="text-xs text-neutral-500">※ 施術写真は書き出しに含まれません。必要な写真は来店記録の画面から保存してください。</p>
      </section>

      <section className="card space-y-2 text-sm leading-relaxed">
        <h2 className="font-bold">データの保持について</h2>
        <ul className="list-disc space-y-1 pl-5 text-neutral-700">
          <li>解約後・ベータ版の終了後も、データは<b>90日間</b>、読み取り専用で保持します。その間に再開すれば、そのまま使えます。</li>
          <li>保持期間が終わる<b>7日前</b>にメールでお知らせし、その後データを削除します。</li>
          <li>下の「退会してデータを削除する」を依頼した場合は、<b>7日後</b>に削除します（7日以内なら取り消せます）。</li>
          <li>削除したデータは元に戻せません。必要なデータは先に書き出してください。</li>
        </ul>
        {salon.data_retain_until && <p className="rounded-lg bg-amber-50 p-2 text-amber-900">このサロンのデータの保持期限：{formatDateLong(jstDate(salon.data_retain_until))}</p>}
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold text-red-700">退会してデータを削除する</h2>
        {deleteOn ? (
          <>
            <p className="text-sm">退会を受け付けました。<b>{formatDateLong(jstDate(deleteOn))}</b> にすべてのデータを削除します。</p>
            <form action={cancelDeletion}>
              <button className="btn-secondary w-full">退会を取り消す</button>
            </form>
          </>
        ) : (
          <ActionForm action={requestDeletion} submitLabel="退会を依頼する（7日後に削除）">
            <p className="text-sm text-neutral-700">お客さま・来店記録・写真・予約・設定がすべて削除されます。有料プランの場合は、先に「プラン・お支払い」から解約してください。</p>
            <label htmlFor="confirm" className="label">確認のため、サロン名「{salon.name}」を入力してください</label>
            <input id="confirm" name="confirm" required className="input" autoComplete="off" />
          </ActionForm>
        )}
      </section>

      {logs && logs.length > 0 && (
        <section>
          <h2 className="mb-2 font-bold">操作の記録（直近30件）</h2>
          <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm">
            {logs.map((l, i) => (
              <li key={i} className="flex justify-between px-4 py-2">
                <span>{ACTION[l.action] ?? l.action}</span>
                <span className="text-xs text-neutral-500">{new Date(l.created_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
