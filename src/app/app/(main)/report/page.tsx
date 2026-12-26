import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { addDays, jstMonth, todayJst } from "@/lib/date";
import { changeRate, monthlyFeeFor, computeMonthlyReport, shiftMonth, type BookingRow, type ReminderRow, type VisitRow } from "@/lib/salon-report";
import { yen } from "@/lib/text";
import { PageLoading } from "@/components/loading";

export const metadata: Metadata = { title: "成果レポート" };

export default function ReportPage({ searchParams }: PageProps<"/app/report">) {
  return (
    <>
      <h1 className="mb-3 text-xl font-bold">成果レポート</h1>
      <Suspense fallback={<PageLoading />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;

function Stat({ label, value, sub, accent, delta }: { label: string; value: string; sub?: string; accent?: boolean; delta?: number | null }) {
  return (
    <div className={`rounded-xl border p-3 ${accent ? "border-brand-200 bg-brand-50" : "border-neutral-200 bg-white"}`}>
      <div className="text-xs text-neutral-600">{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${accent ? "text-brand-700" : ""}`}>{value}</div>
      {delta != null && <div className={`text-xs ${delta >= 0 ? "text-green-700" : "text-red-600"}`}>前月比 {delta >= 0 ? "+" : ""}{delta}%</div>}
      {sub && <div className="text-xs text-neutral-500">{sub}</div>}
    </div>
  );
}

function Bar({ label, value, max, accent, muted }: { label: string; value: number; max: number; accent?: boolean; muted?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-24 shrink-0 text-neutral-600">{label}</span>
      <div className="h-4 flex-1 overflow-hidden rounded bg-neutral-100">
        <div className={`h-full ${accent ? "bg-brand-500" : muted ? "bg-brand-200" : "bg-neutral-400"}`} style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} />
      </div>
      <span className="w-20 shrink-0 text-right tabular-nums">{yen(value)}</span>
    </div>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/app/report">["searchParams"] }) {
  const sp = await searchParams;
  const current = jstMonth();
  const month = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) && sp.month <= current ? sp.month : current;
  const today = todayJst();
  const { supabase, salon } = await requireSalon();

  const [visitsRes, bookingsRes, remindersRes, usageRes, overviewRes, futureRes] = await Promise.all([
    supabase.from("visits").select("customer_id, visited_at, price, booking_id, next_repair_days").order("visited_at").limit(50000),
    supabase.from("bookings").select("id, source, status, created_at, customer_id, menus(price)").limit(50000),
    supabase.from("reminders").select("status, sent_at").not("sent_at", "is", null).limit(50000),
    supabase.from("line_usage").select("push_count").eq("month", month).maybeSingle(),
    supabase.from("customer_overview").select("id, line_user_id, line_blocked, last_visited_at, repair_days, archived_at").is("archived_at", null).limit(10000),
    supabase.from("bookings").select("customer_id").eq("status", "confirmed").gte("starts_at", new Date().toISOString()).limit(10000),
  ]);
  const allVisits = (visitsRes.data ?? []) as (VisitRow & { next_repair_days: number | null })[];
  const bookings: BookingRow[] = ((bookingsRes.data ?? []) as unknown as (BookingRow & { menus: { price: number | null } | null })[]).map(({ menus, ...b }) => ({
    ...b,
    menu_price: menus?.price ?? null,
  }));
  const reminders = (remindersRes.data ?? []) as ReminderRow[];
  const fee = monthlyFeeFor(salon.plan);
  const calc = (m: string) => computeMonthlyReport({ month: m, today, allVisits, bookings, reminders, fee });
  const r = calc(month);
  const p = calc(shiftMonth(month, -1));
  const history = Array.from({ length: 12 }, (_, i) => calc(shiftMonth(month, -i)));

  // 現在の状況（月に関係なく、今日時点）
  const customers = overviewRes.data ?? [];
  const visited = customers.filter((c) => c.last_visited_at);
  const linked = visited.filter((c) => c.line_user_id && !c.line_blocked).length;
  const lapsed = visited.filter((c) => c.last_visited_at! <= addDays(today, -salon.lapsed_days)).length;
  const booked = new Set((futureRes.data ?? []).map((b) => b.customer_id));
  const lastCycle = new Map<string, number | null>();
  for (const v of allVisits) lastCycle.set(v.customer_id, v.next_repair_days); // 古い順なので最後が最新
  const dueSoon = visited.filter((c) => {
    if (booked.has(c.id)) return false;
    const due = addDays(c.last_visited_at!, lastCycle.get(c.id) ?? c.repair_days ?? salon.default_repair_days);
    return due >= today && due <= addDays(today, 7);
  }).length;
  const pushCount = usageRes.data?.push_count ?? 0;
  const limit = salon.monthly_push_limit;
  const [y, m] = month.split("-");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link href={`/app/report?month=${shiftMonth(month, -1)}`} className="btn-secondary px-3 text-sm">← 前月</Link>
        <span className="font-bold">{y}年{Number(m)}月</span>
        {month < current ? <Link href={`/app/report?month=${shiftMonth(month, 1)}`} className="btn-secondary px-3 text-sm">翌月 →</Link> : <span className="w-[72px]" />}
      </div>

      <section>
        <h2 className="mb-2 text-sm font-bold text-neutral-600">リペア案内の成果</h2>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="LINE送信数（この月）" value={`${pushCount}通`} sub={`上限 ${limit}通・うち案内 ${r.remindersSent}通${r.remindersFailed ? `・失敗 ${r.remindersFailed}通` : ""}`} />
          <Stat label="案内からの予約" value={`${r.reminderBookingCustomers}人`} sub={`${r.reminderBookings}件・転換率 ${r.conversion ? pct(r.conversion.booked, r.conversion.sent) : "—"}`} />
          <Stat label="実際に来店した人" value={`${r.reminderVisitCustomers}人`} sub={`案内からの予約で来店 ${r.reminderVisits}件`} />
          <Stat accent label="案内経由の来店売上" value={yen(r.reminderSales)} delta={changeRate(r.reminderSales, p.reminderSales)} sub="来店記録の金額" />
        </div>
      </section>

      <section className="card text-sm">
        <h2 className="mb-3 font-bold">利用料金との比較</h2>
        <div className="space-y-2">
          <Bar label="予約時点の金額" value={r.reminderBookingSales} max={Math.max(r.reminderBookingSales, r.reminderSales, r.fee)} muted />
          <Bar label="来店売上" value={r.reminderSales} max={Math.max(r.reminderBookingSales, r.reminderSales, r.fee)} accent />
          <Bar label="利用料金" value={r.fee} max={Math.max(r.reminderBookingSales, r.reminderSales, r.fee)} />
        </div>
        <p className="mt-3">
          案内経由の来店売上は、利用料金の <b className="text-brand-700">{r.roiMultiple != null ? `${r.roiMultiple}倍` : "—"}</b>
          <span className="text-xs text-neutral-500">（{salon.plan === "yearly" ? "年額プランの1か月分" : "月額"} {yen(r.fee)}{salon.subscription_status === "beta" ? "・ベータ中は無料" : ""}）</span>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-neutral-500">
          「予約時点の金額」は、案内から入った予約のメニュー料金の合計（見込み）です。「来店売上」は、その予約で実際に来店した来店記録の金額で、倍率はこちらで計算します。
          「案内経由」は、案内を送ってから14日以内に入った予約（電話・ホットペッパーで入った予約を含む）です。
          <b>案内がなくても来店していた可能性があるため、リペアコールによる純粋な売上の増加分とは限りません。</b>
        </p>
      </section>

      <section className="card text-sm">
        <h2 className="mb-3 font-bold">案内経由の来店売上（過去6か月）</h2>
        <div className="space-y-1.5">
          {[...history.slice(0, 6)].reverse().map((h) => (
            <Bar key={h.month} label={`${Number(h.month.slice(5))}月`} value={h.reminderSales} max={Math.max(1, ...history.slice(0, 6).map((x) => x.reminderSales))} accent />
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-bold text-neutral-600">お店全体</h2>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="施術売上" value={yen(r.sales)} delta={changeRate(r.sales, p.sales)} />
          <Stat label="来店人数" value={`${r.customers}人`} delta={changeRate(r.customers, p.customers)} sub={`来店 ${r.visits}件`} />
          <Stat label="新規 / リピーター" value={`${r.newCustomers} / ${r.repeaters}人`} sub="その月が初来店なら新規" />
          <Stat label="新規の再来店率" value={r.newReturnRate ? pct(r.newReturnRate.returned, r.newReturnRate.base) : "—"} sub={r.newReturnRate ? `前月の新規 ${r.newReturnRate.base}人中 ${r.newReturnRate.returned}人が45日以内に再来店` : "まだ計測できません（45日たっていない）"} />
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-bold text-neutral-600">今日の時点</h2>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="LINE連携率" value={visited.length ? pct(linked, visited.length) : "—"} sub={`来店したお客さま ${visited.length}人中 ${linked}人`} />
          <Stat label="7日以内にリペア時期" value={`${dueSoon}人`} sub="予約がまだの人" />
          <Link href="/app/customers/lapsed" className="block"><Stat label="来なくなったお客さま" value={`${lapsed}人 →`} sub={`${salon.lapsed_days}日以上来店なし`} /></Link>
          <Stat label="LINE送信の残り" value={`${Math.max(0, limit - pushCount)}通`} sub={`${pushCount} / ${limit}通`} />
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-bold text-neutral-600">過去12か月</h2>
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[340px] text-sm">
            <thead className="text-left text-xs text-neutral-500">
              <tr><th className="px-3 py-2">月</th><th className="px-2 py-2 text-right">売上</th><th className="px-2 py-2 text-right">来店</th><th className="px-3 py-2 text-right">案内経由</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {history.map((h) => (
                <tr key={h.month}>
                  <td className="px-3 py-1.5"><Link href={`/app/report?month=${h.month}`} className="text-brand-600 underline">{Number(h.month.slice(5))}月</Link></td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{yen(h.sales)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{h.customers}人</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{yen(h.reminderSales)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
