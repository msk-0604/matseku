import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { addDays, daysBetween, formatDate, jstDate, todayJst } from "@/lib/date";
import { formatPhone, yen } from "@/lib/text";
import type { CustomerOverview } from "@/lib/types";
import { PageLoading } from "@/components/loading";

export const metadata: Metadata = { title: "来なくなったお客さま" };

export default function LapsedPage() {
  return (
    <>
      <Link href="/app/customers" className="text-sm text-neutral-500">← 顧客一覧</Link>
      <h1 className="mt-2 text-xl font-bold">来なくなったお客さま</h1>
      <p className="mb-4 text-sm text-neutral-600">最後のご来店から一定の日数がたっている方（長い順）。日数は「設定 → サロン情報」で変えられます。</p>
      <Suspense fallback={<PageLoading />}>
        <Lapsed />
      </Suspense>
    </>
  );
}

async function Lapsed() {
  const { supabase, salon } = await requireSalon();
  const today = todayJst();
  const { data } = await supabase
    .from("customer_overview")
    .select("id, name, name_kana, phone, line_user_id, line_blocked, notify_opt_out_at, last_visited_at, visit_count, total_spent, next_booking_at")
    .is("archived_at", null)
    .lte("last_visited_at", addDays(today, -salon.lapsed_days))
    .order("last_visited_at", { ascending: true })
    .limit(500)
    .overrideTypes<CustomerOverview[], { merge: false }>();
  const list = data ?? [];
  // 最後にリペア案内を送った日
  const { data: sent } = list.length
    ? await supabase.from("reminders").select("customer_id, sent_at").eq("status", "sent").in("customer_id", list.map((c) => c.id)).order("sent_at", { ascending: false })
    : { data: [] as { customer_id: string; sent_at: string }[] };
  const lastSent = new Map<string, string>();
  for (const r of sent ?? []) if (!lastSent.has(r.customer_id)) lastSent.set(r.customer_id, r.sent_at as string);

  if (list.length === 0) return <p className="card text-sm text-neutral-600">該当するお客さまはいません 🎉</p>;

  return (
    <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
      {list.map((c) => (
        <li key={c.id}>
          <Link href={`/app/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-neutral-50">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold">{c.name}</span>
                {c.line_user_id && !c.line_blocked ? (
                  <span className="chip bg-green-100 text-green-700">LINE</span>
                ) : c.line_blocked ? (
                  <span className="chip bg-neutral-200 text-neutral-600">ブロック</span>
                ) : null}
              </div>
              <div className="text-xs text-neutral-500">
                来店{c.visit_count}回・{yen(c.total_spent)}{c.phone ? `・${formatPhone(c.phone)}` : ""}
              </div>
              <div className="text-xs text-neutral-500">
                {c.next_booking_at ? `予約あり ${formatDate(jstDate(c.next_booking_at), today)}` : "予約なし"}
                ・最終案内 {lastSent.get(c.id) ? formatDate(jstDate(lastSent.get(c.id)!), today) : "なし"}
                {c.notify_opt_out_at ? "・配信停止中" : ""}
              </div>
            </div>
            <div className="shrink-0 text-right text-xs">
              <div>{formatDate(c.last_visited_at, today)}</div>
              <div className="font-semibold text-red-600">{daysBetween(c.last_visited_at!, today)}日</div>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
