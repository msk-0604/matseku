import { Suspense } from "react";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { ActionForm } from "@/components/action-form";
import { savePlatformSettings } from "./actions";

export const metadata: Metadata = { title: "運営設定" };

export default function AdminSettingsPage() {
  return (
    <Suspense fallback={<p className="py-16 text-center text-sm text-neutral-400">読み込み中…</p>}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  await requireAdmin();
  const { data: s } = await createAdminClient().from("platform_settings").select("*").eq("id", 1).single();
  return (
    <section className="card mt-4 max-w-md">
      <h2 className="mb-3 font-bold">運営設定</h2>
      <ActionForm action={savePlatformSettings} submitLabel="保存する">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="referral_enabled" defaultChecked={s?.referral_enabled} className="size-5 accent-brand-600" />
          紹介制度を有効にする（オフにすると新しい紹介を受け付けない）
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="referee_discount_enabled" defaultChecked={s?.referee_discount_enabled} className="size-5 accent-brand-600" />
          紹介された店舗に最初の1か月分の割引を付ける
        </label>
        <div>
          <label htmlFor="trial_days" className="label">正式版の無料体験（日）</label>
          <input id="trial_days" name="trial_days" type="number" min={0} max={90} defaultValue={s?.trial_days ?? 14} className="input w-28" />
        </div>
        <div>
          <label htmlFor="target_salons" className="label">目標の有料店舗数（ダッシュボードの達成率に使う）</label>
          <input id="target_salons" name="target_salons" type="number" min={0} defaultValue={s?.target_salons ?? 100} className="input w-28" />
        </div>
        <p className="text-xs text-neutral-500">紹介元への特典（有料成約1店舗につき1か月無料）は常に有効です。変更は新しい申し込みから反映されます。</p>
      </ActionForm>
    </section>
  );
}
