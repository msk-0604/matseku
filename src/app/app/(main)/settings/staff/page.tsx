import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { loadStaffAndMenus } from "@/lib/schedule";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { saveStaff } from "../schedule-actions";

export const metadata: Metadata = { title: "スタッフ" };

export default function StaffPage() {
  return (
    <>
      <Link href="/app/settings" className="text-sm text-neutral-500">← 設定</Link>
      <h1 className="mt-2 text-xl font-bold">スタッフ</h1>
      <p className="mb-4 text-sm text-neutral-600">予約はスタッフごとに管理します。同じスタッフの予約は時間が重なると登録できません（二重予約の防止）。1人で営業している場合は、このままで大丈夫です。</p>
      <Suspense fallback={<PageLoading />}>
        <StaffList />
      </Suspense>
    </>
  );
}

async function StaffList() {
  const { supabase } = await requireSalon();
  const { staff } = await loadStaffAndMenus(supabase, { includeInactive: true });
  return (
    <div className="space-y-3">
      {staff.map((s) => (
        <section key={s.id} className={`card ${s.is_active ? "" : "opacity-60"}`}>
          <ActionForm action={saveStaff} submitLabel="保存">
            <input type="hidden" name="id" value={s.id} />
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input name="name" defaultValue={s.name} required maxLength={50} aria-label="名前" className="input" />
              <select name="is_active" defaultValue={s.is_active ? "on" : "off"} aria-label="状態" className="input w-28">
                <option value="on">在籍</option>
                <option value="off">休止</option>
              </select>
            </div>
          </ActionForm>
        </section>
      ))}
      <section className="card">
        <h2 className="mb-2 font-bold">＋ スタッフを追加</h2>
        <ActionForm action={saveStaff} submitLabel="追加する">
          <input name="name" required maxLength={50} placeholder="例：佐藤" aria-label="名前" className="input" />
        </ActionForm>
      </section>
    </div>
  );
}
