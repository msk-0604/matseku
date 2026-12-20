import { Suspense } from "react";
import type { Metadata } from "next";
import { requireSalon } from "@/lib/auth";
import { formatDate, jstDate, todayJst } from "@/lib/date";
import { FEEDBACK_CATEGORIES, FEEDBACK_STATUS, INTENTS, label } from "@/lib/feedback";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { sendFeedback } from "./actions";

export const metadata: Metadata = { title: "ご意見・不具合の報告" };

export default function FeedbackPage() {
  return (
    <>
      <h1 className="text-xl font-bold">ご意見・不具合の報告</h1>
      <p className="mb-4 text-sm text-neutral-600">いただいたご意見は運営者がすべて読み、改善に使います。小さなことでもお気軽にどうぞ。</p>
      <section className="card mb-6">
        <ActionForm action={sendFeedback} submitLabel="送信する" pendingLabel="送信中…">
          <div>
            <label htmlFor="category" className="label">種類</label>
            <select id="category" name="category" required defaultValue="" className="input">
              <option value="" disabled>選んでください</option>
              {FEEDBACK_CATEGORIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="body" className="label">内容</label>
            <textarea id="body" name="body" required rows={5} maxLength={4000} className="input" placeholder="例：来店記録の写真を追加するボタンが小さくて押しにくい" />
          </div>
          <fieldset>
            <legend className="label">総合的な満足度（任意）</legend>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="flex-1 cursor-pointer rounded-lg border border-neutral-300 py-2 text-center text-sm has-checked:border-brand-600 has-checked:bg-brand-600 has-checked:text-white">
                  <input type="radio" name="satisfaction" value={n} className="sr-only" />
                  {n}
                </label>
              ))}
            </div>
            <p className="mt-1 flex justify-between text-xs text-neutral-400"><span>不満</span><span>満足</span></p>
          </fieldset>
          <fieldset>
            <legend className="label">月額7,480円（税込）でも使い続けたいですか？（任意）</legend>
            <IntentChips name="continue_intent" />
          </fieldset>
          <fieldset>
            <legend className="label">ほかのサロンに紹介したいですか？（任意）</legend>
            <IntentChips name="referral_intent" />
          </fieldset>
        </ActionForm>
      </section>
      <Suspense fallback={<PageLoading />}>
        <History />
      </Suspense>
    </>
  );
}

function IntentChips({ name }: { name: string }) {
  return (
    <div className="flex gap-2">
      {INTENTS.map(([k, v]) => (
        <label key={k} className="flex-1 cursor-pointer rounded-lg border border-neutral-300 py-2 text-center text-sm has-checked:border-brand-600 has-checked:bg-brand-600 has-checked:text-white">
          <input type="radio" name={name} value={k} className="sr-only" />
          {v}
        </label>
      ))}
    </div>
  );
}

async function History() {
  const { supabase } = await requireSalon();
  const today = todayJst();
  const { data } = await supabase.from("feedback").select("id, category, body, status, created_at").order("created_at", { ascending: false }).limit(50);
  if (!data?.length) return null;
  return (
    <section>
      <h2 className="mb-2 font-bold">これまでに送ったもの</h2>
      <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
        {data.map((f) => (
          <li key={f.id} className="px-4 py-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="chip bg-neutral-100 text-neutral-700">{label(FEEDBACK_CATEGORIES, f.category)}</span>
              <span className="text-xs text-neutral-500">{formatDate(jstDate(f.created_at), today)}・{label(FEEDBACK_STATUS, f.status)}</span>
            </div>
            <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-neutral-800">{f.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
