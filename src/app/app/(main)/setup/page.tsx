import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { DEFAULT_SALON_NAME, getSetupStatus } from "@/lib/setup";
import { ActionForm } from "@/components/action-form";
import { LineConnectGuide, LineResponseGuide } from "@/components/line-guide";
import { PageLoading } from "@/components/loading";
import { confirmRepairDays, saveSalonName } from "../settings/actions";
import { addRecommendedMenus, applyHoursTemplate, quickGenerateSlots, sendTestReminder } from "./actions";

export const metadata: Metadata = { title: "初期設定" };

export default function SetupPage() {
  return (
    <>
      <h1 className="text-xl font-bold">初期設定</h1>
      <p className="mb-4 text-sm text-neutral-600">5つのステップ（15分ほど）で、リペア案内が自動で届くようになります。途中でやめても、続きからできます。</p>
      <Suspense fallback={<PageLoading />}>
        <Wizard />
      </Suspense>
    </>
  );
}

function Step({ n, title, done, open, children }: { n: number; title: string; done: boolean; open: boolean; children: React.ReactNode }) {
  return (
    <details className={`card group ${done ? "border-green-300" : ""}`} open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 font-bold">
        <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm text-white ${done ? "bg-green-600" : "bg-brand-600"}`}>
          {done ? "✓" : n}
        </span>
        <span className="flex-1">{title}</span>
        <span className="text-xs font-normal text-neutral-400 group-open:hidden">{done ? "完了・開く" : "開く"}</span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

async function Wizard() {
  const { supabase, salon } = await requireSalon();
  const st = await getSetupStatus(supabase, salon);

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1 flex justify-between text-sm">
          <span>進み具合</span>
          <b>{st.done} / {st.total}</b>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-neutral-200">
          <div className="h-full bg-brand-600" style={{ width: `${(st.done / st.total) * 100}%` }} />
        </div>
      </div>

      {st.complete && (
        <div className="rounded-xl border border-green-300 bg-green-50 p-4 text-center">
          <p className="font-bold text-green-800">🎉 初期設定が完了しました</p>
          <p className="mt-1 text-sm text-green-900">来店を記録してお客さまにLINE連携QRを読み取ってもらうと、リペア時期に自動で案内が届きます。</p>
          <Link href="/app/customers" className="btn-primary mt-3 w-full">顧客一覧へ</Link>
        </div>
      )}

      <Step n={1} title="店舗情報" done={st.steps[0]} open={!st.steps[0]}>
        <ActionForm action={saveSalonName} submitLabel="保存する">
          <div>
            <label htmlFor="name" className="label">サロン名（LINEの案内やお客さま用ページに表示されます）</label>
            <input id="name" name="name" required defaultValue={salon.name === DEFAULT_SALON_NAME ? "" : salon.name} placeholder="例：Lash Salon ○○" className="input" />
          </div>
        </ActionForm>
      </Step>

      <Step n={2} title="LINE公式アカウントの接続" done={st.steps[1]} open={st.steps[0] && !st.steps[1]}>
        <p className="mb-3 text-sm text-neutral-700">パソコンでの作業がおすすめです。コピーして貼るのは2つだけです。</p>
        <h3 className="mb-2 font-bold">{st.line ? "✓ " : ""}2-1. トークンとシークレットを貼り付ける</h3>
        <LineConnectGuide salon={salon} />
        <h3 className="mt-6 mb-2 font-bold">{st.lineResponse ? "✓ " : ""}2-2. LINEの応答設定（いちばん大事）</h3>
        <LineResponseGuide salon={salon} />
        {st.line && (
          <Link href="/app/settings/line" className="btn-secondary mt-4 w-full text-sm">うまくいかないときは：接続の状態をチェックする</Link>
        )}
      </Step>

      <Step n={3} title="施術メニュー・営業時間" done={st.steps[2]} open={st.steps[1] && !st.steps[2]}>
        <div className="space-y-4 text-sm">
          <div className="space-y-2">
            <p>予約で選べるメニューです。まずはおすすめの3つを登録して、あとで料金や時間を直すのがかんたんです。</p>
            <ActionForm action={addRecommendedMenus} submitLabel="おすすめのメニューを登録（付け放題・ボリューム・リフト）" />
            <Link href="/app/settings/menus" className="block text-center text-brand-600 underline">メニューを自分で登録・編集する</Link>
          </div>
          <div className="space-y-2 border-t border-neutral-200 pt-4">
            <p>営業時間です。よくある形（火曜定休・10〜19時・休憩13〜14時）でまとめて登録できます。</p>
            <ActionForm action={applyHoursTemplate} submitLabel="よくある営業時間で登録" />
            <Link href="/app/settings/hours" className="block text-center text-brand-600 underline">営業時間を自分で設定する</Link>
          </div>
        </div>
      </Step>

      <Step n={4} title="予約枠・リペア周期" done={st.steps[3]} open={st.steps[2] && !st.steps[3]}>
        <div className="space-y-4 text-sm">
          <div>
            <p className="mb-2 font-semibold">{st.repairDays ? "✓ " : ""}リペア案内を送るまでの日数</p>
            <ActionForm action={confirmRepairDays} submitLabel="この日数で決定">
              <div className="flex items-center gap-2">
                <input name="default_repair_days" inputMode="numeric" defaultValue={salon.default_repair_days} aria-label="リペア日数" className="input w-24" />
                <span className="text-neutral-700">日たったら案内を送る</span>
              </div>
              <p className="text-xs text-neutral-500">一般的なリペア周期は3〜4週間です。メニューやお客さまごとに変えることもできます。</p>
            </ActionForm>
          </div>
          <div className="border-t border-neutral-200 pt-4">
            <p className="mb-2 font-semibold">{st.slots ? "✓ " : ""}LINEから予約できる空き枠</p>
            <ActionForm action={quickGenerateSlots} submitLabel="営業時間から4週間分の空き枠を作る" />
            <Link href="/app/slots" className="mt-2 block text-center text-brand-600 underline">空き枠を自分で登録・確認する</Link>
          </div>
        </div>
      </Step>

      <Step n={5} title="テスト配信・利用開始" done={st.steps[4]} open={st.steps[3] && !st.steps[4]}>
        <div className="space-y-3 text-sm">
          <p>お客さまに届くリペア案内の見本を、<b>ご自身のLINE</b>（手順2で確認コードを送ったLINE）に送ります。見た目を確認したら準備完了です。</p>
          <p className="text-xs text-neutral-500">※ 月の送信数を1通使います。見本の「予約する」ボタンを押しても予約は入りません。</p>
          <ActionForm action={sendTestReminder} submitLabel="テスト配信を送る" pendingLabel="送信中…" />
        </div>
      </Step>
    </div>
  );
}
