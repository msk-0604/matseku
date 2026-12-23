import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { loadStaffAndMenus } from "@/lib/schedule";
import type { Menu } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { saveMenu } from "../schedule-actions";

export const metadata: Metadata = { title: "施術メニュー" };

export default function MenusPage() {
  return (
    <>
      <Link href="/app/settings" className="text-sm text-neutral-500">← 設定</Link>
      <h1 className="mt-2 text-xl font-bold">施術メニュー</h1>
      <p className="mb-4 text-sm text-neutral-600">予約の登録で選ぶと、施術時間が自動で入ります。リペア周期を入れておくと、そのメニューで来店したお客さまの案内日の目安になります。</p>
      <Suspense fallback={<PageLoading />}>
        <MenuList />
      </Suspense>
    </>
  );
}

function MenuFields({ m }: { m?: Menu }) {
  return (
    <>
      {m && <input type="hidden" name="id" value={m.id} />}
      <div>
        <label className="label" htmlFor={`name-${m?.id ?? "new"}`}>メニュー名</label>
        <input id={`name-${m?.id ?? "new"}`} name="name" defaultValue={m?.name} required maxLength={50} placeholder="例：付け放題" className="input" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="label" htmlFor={`dur-${m?.id ?? "new"}`}>施術時間</label>
          <select id={`dur-${m?.id ?? "new"}`} name="duration_min" defaultValue={m?.duration_min ?? 90} className="input">
            {[30, 45, 60, 75, 90, 105, 120, 150, 180].map((d) => <option key={d} value={d}>{d}分</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`price-${m?.id ?? "new"}`}>料金（円）</label>
          <input id={`price-${m?.id ?? "new"}`} name="price" inputMode="numeric" defaultValue={m?.price ?? ""} className="input" />
        </div>
        <div>
          <label className="label" htmlFor={`rep-${m?.id ?? "new"}`}>リペア周期</label>
          <select id={`rep-${m?.id ?? "new"}`} name="repair_days" defaultValue={m?.repair_days ?? ""} className="input">
            <option value="">店の初期値</option>
            {[14, 21, 28, 35, 42].map((d) => <option key={d} value={d}>{d}日</option>)}
          </select>
        </div>
      </div>
      {m && (
        <select name="is_active" defaultValue={m.is_active ? "on" : "off"} aria-label="状態" className="input">
          <option value="on">使う</option>
          <option value="off">使わない（一覧から隠す）</option>
        </select>
      )}
    </>
  );
}

async function MenuList() {
  const { supabase } = await requireSalon();
  const { menus } = await loadStaffAndMenus(supabase, { includeInactive: true });
  return (
    <div className="space-y-3">
      {menus.length === 0 && <p className="card text-sm text-neutral-600">まだメニューがありません。よく使うメニューを2〜3個登録しておくと、予約の登録が速くなります。</p>}
      {menus.map((m) => (
        <section key={m.id} className={`card ${m.is_active ? "" : "opacity-60"}`}>
          <ActionForm action={saveMenu} submitLabel="保存">
            <MenuFields m={m} />
          </ActionForm>
        </section>
      ))}
      <section className="card">
        <h2 className="mb-2 font-bold">＋ メニューを追加</h2>
        <ActionForm action={saveMenu} submitLabel="追加する">
          <MenuFields />
        </ActionForm>
      </section>
    </div>
  );
}
