import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin-auth";
import { formatDate, jstDate, todayJst } from "@/lib/date";
import { FEEDBACK_CATEGORIES, FEEDBACK_STATUS, INTENTS, label } from "@/lib/feedback";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateFeedback } from "./actions";

export const metadata: Metadata = { title: "フィードバック" };

export default function AdminFeedbackPage({ searchParams }: PageProps<"/admin/feedback">) {
  return (
    <Suspense fallback={<p className="py-16 text-center text-sm text-neutral-400">読み込み中…</p>}>
      <FeedbackList searchParams={searchParams} />
    </Suspense>
  );
}

async function FeedbackList({ searchParams }: { searchParams: PageProps<"/admin/feedback">["searchParams"] }) {
  await requireAdmin();
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "open";
  const category = typeof sp.category === "string" ? sp.category : "";
  const salon = typeof sp.salon === "string" ? sp.salon : "";
  const today = todayJst();

  let q = createAdminClient()
    .from("feedback")
    .select("id, salon_id, category, satisfaction, continue_intent, referral_intent, body, page, status, admin_note, created_at, salons(name)")
    .order("created_at", { ascending: false })
    .limit(300);
  if (status === "open") q = q.not("status", "in", "(done,wont_do)");
  else if (status) q = q.eq("status", status);
  if (category) q = q.eq("category", category);
  if (salon) q = q.eq("salon_id", salon);
  const { data } = await q;
  const items = data ?? [];

  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ status, category, salon, ...patch });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/admin/feedback?${p.toString()}`;
  };

  return (
    <div className="space-y-4 pt-4">
      <div className="flex flex-wrap gap-2 text-sm">
        {[["open", "対応中のもの"], ...FEEDBACK_STATUS, ["", "すべて"]].map(([k, v]) => (
          <Link key={k || "all"} href={link({ status: k })} className={`chip px-3 py-1 ${status === k ? "bg-brand-600 text-white" : "bg-neutral-100"}`}>{v}</Link>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {[["", "全カテゴリ"], ...FEEDBACK_CATEGORIES].map(([k, v]) => (
          <Link key={k || "all"} href={link({ category: k })} className={`chip px-2 py-0.5 ${category === k ? "bg-neutral-800 text-white" : "bg-neutral-100"}`}>{v}</Link>
        ))}
        {salon && <Link href={link({ salon: "" })} className="chip bg-amber-100 px-2 py-0.5">店舗の絞り込みを解除</Link>}
      </div>
      <p className="text-xs text-neutral-500">{items.length}件</p>
      <ul className="space-y-3">
        {items.map((f) => (
          <li key={f.id} className="card space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip bg-neutral-100">{label(FEEDBACK_CATEGORIES, f.category)}</span>
              <Link href={link({ salon: f.salon_id })} className="font-semibold underline-offset-2 hover:underline">
                {(f.salons as unknown as { name: string } | null)?.name ?? "（削除済み）"}
              </Link>
              <span className="text-xs text-neutral-500">{formatDate(jstDate(f.created_at), today)}</span>
              {f.satisfaction && <span className="text-xs">満足度 {f.satisfaction}/5</span>}
              {f.continue_intent && <span className="text-xs">継続：{label(INTENTS, f.continue_intent)}</span>}
              {f.referral_intent && <span className="text-xs">紹介：{label(INTENTS, f.referral_intent)}</span>}
            </div>
            <p className="whitespace-pre-wrap">{f.body}</p>
            <form action={updateFeedback.bind(null, f.id)} className="flex flex-wrap items-center gap-2">
              <select name="status" defaultValue={f.status} aria-label="対応状況" className="input w-auto py-1.5 text-sm">
                {FEEDBACK_STATUS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input name="admin_note" defaultValue={f.admin_note ?? ""} placeholder="メモ（サロンには見えません）" className="input min-w-0 flex-1 py-1.5 text-sm" />
              <button className="btn-secondary py-1.5 text-sm">保存</button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
