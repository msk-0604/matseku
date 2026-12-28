import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { channelShort } from "@/lib/booking";
import { addDays, formatDate, jstDate, jstTime, jstToIso, mondayOf, todayJst } from "@/lib/date";
import { loadStaffAndMenus } from "@/lib/schedule";
import type { Closure } from "@/lib/types";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { PageLoading } from "@/components/loading";
import { cancelBooking } from "./actions";

export const metadata: Metadata = { title: "予約" };

type Row = {
  id: string;
  status: string;
  source: "reminder" | "direct";
  channel: string;
  note: string | null;
  starts_at: string;
  ends_at: string;
  staff_id: string;
  customers: { id: string; name: string; allergy_note: string | null };
  menus: { name: string } | null;
};

const SELECT = "id, status, source, channel, note, starts_at, ends_at, staff_id, customers!inner(id, name, allergy_note), menus(name)";

export default function BookingsPage({ searchParams }: PageProps<"/app/bookings">) {
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-xl font-bold">予約</h1>
        <Link href="/app/bookings/new" className="btn-primary">＋ 予約を登録</Link>
      </div>
      <Suspense fallback={<PageLoading />}>
        <Bookings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function Tabs({ view }: { view: "list" | "week" }) {
  const cls = (on: boolean) => `flex-1 rounded-md py-1.5 text-center text-sm ${on ? "bg-white font-semibold shadow-sm" : "text-neutral-500"}`;
  return (
    <div className="mb-4 flex gap-1 rounded-lg bg-neutral-100 p-1">
      <Link href="/app/bookings" className={cls(view === "list")}>一覧</Link>
      <Link href="/app/bookings?view=week" className={cls(view === "week")}>週の予定</Link>
    </div>
  );
}

function BookingRow({ r, today, staffName }: { r: Row; today: string; staffName?: string }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="w-20 shrink-0 text-sm">
        <div className="font-semibold">{jstTime(r.starts_at)}<span className="text-xs font-normal text-neutral-400">〜{jstTime(r.ends_at)}</span></div>
        <div className="whitespace-nowrap text-xs text-neutral-500">{formatDate(jstDate(r.starts_at), today)}</div>
      </div>
      <Link href={`/app/customers/${r.customers.id}`} className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate font-semibold">{r.customers.name}</span>
          {r.customers.allergy_note && <span className="chip bg-red-100 text-red-700">注意</span>}
          <span className="chip bg-neutral-100 text-neutral-600">{channelShort(r.channel)}</span>
          {r.source === "reminder" && <span className="chip bg-brand-100 text-brand-700">案内から</span>}
          {r.status === "completed" && <span className="chip bg-green-100 text-green-700">来店済</span>}
        </div>
        <div className="mt-0.5 truncate text-xs text-neutral-500">
          {[r.menus?.name, staffName, r.note].filter(Boolean).join("・")}
        </div>
      </Link>
      {r.status === "confirmed" && (
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Link href={`/app/bookings/${r.id}/edit`} className="text-xs text-brand-600 underline">変更</Link>
          <form action={cancelBooking.bind(null, r.id)}>
            <ConfirmSubmit className="text-xs text-neutral-400 underline" message={`${r.customers.name}さんの予約を取り消します。よろしいですか？（お客さまへの連絡はサロンから行ってください）`}>
              取消
            </ConfirmSubmit>
          </form>
        </div>
      )}
    </li>
  );
}

function List({ items, empty, today, staffName }: { items: Row[]; empty: string; today: string; staffName: Map<string, string> | null }) {
  if (items.length === 0) return <p className="card text-sm text-neutral-500">{empty}</p>;
  return (
    <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
      {items.map((r) => <BookingRow key={r.id} r={r} today={today} staffName={staffName?.get(r.staff_id)} />)}
    </ul>
  );
}

async function Bookings({ searchParams }: { searchParams: PageProps<"/app/bookings">["searchParams"] }) {
  const sp = await searchParams;
  const view = sp.view === "week" ? "week" : "list";
  const { supabase } = await requireSalon();
  const today = todayJst();
  const { staff } = await loadStaffAndMenus(supabase);
  // スタッフが2人以上のときだけ名前を出す
  const staffName = staff.length > 1 ? new Map(staff.map((s) => [s.id, s.name])) : null;

  if (view === "week") return <Week sp={sp} today={today} staffName={staffName} />;

  const { data } = await supabase
    .from("bookings")
    .select(SELECT)
    .in("status", ["confirmed", "completed"])
    .gte("starts_at", jstToIso(today, "00:00"))
    .lt("starts_at", jstToIso(addDays(today, 60), "00:00"))
    .order("starts_at")
    .limit(500)
    .overrideTypes<Row[], { merge: false }>();
  const rows = data ?? [];
  const weekEnd = addDays(today, 7);
  const todays = rows.filter((r) => jstDate(r.starts_at) === today);
  const week = rows.filter((r) => jstDate(r.starts_at) > today && jstDate(r.starts_at) < weekEnd);
  const later = rows.filter((r) => jstDate(r.starts_at) >= weekEnd);

  return (
    <div className="space-y-5">
      <Tabs view="list" />
      <section>
        <h2 className="mb-2 font-bold">今日 {formatDate(today, today)}</h2>
        <List items={todays} empty="今日の予約はありません" today={today} staffName={staffName} />
      </section>
      <section>
        <h2 className="mb-2 font-bold">この先1週間</h2>
        <List items={week} empty="予約はありません" today={today} staffName={staffName} />
      </section>
      {later.length > 0 && (
        <section>
          <h2 className="mb-2 font-bold">それ以降（60日先まで）</h2>
          <List items={later} empty="" today={today} staffName={staffName} />
        </section>
      )}
    </div>
  );
}

/** 週の予定：予約・空き枠・休業を1日ずつ時間順に並べる */
async function Week({ sp, today, staffName }: { sp: Record<string, string | string[] | undefined>; today: string; staffName: Map<string, string> | null }) {
  const { supabase } = await requireSalon();
  const start = typeof sp.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.start) ? mondayOf(sp.start) : mondayOf(today);
  const from = jstToIso(start, "00:00");
  const to = jstToIso(addDays(start, 7), "00:00");

  const [{ data: bookings }, { data: slots }, { data: closures }] = await Promise.all([
    supabase.from("bookings").select(SELECT).in("status", ["confirmed", "completed"]).gte("starts_at", from).lt("starts_at", to).order("starts_at").overrideTypes<Row[], { merge: false }>(),
    supabase.from("slots").select("id, starts_at, ends_at, staff_id").eq("is_booked", false).gte("starts_at", from).lt("starts_at", to).order("starts_at"),
    supabase.from("closures").select("id, staff_id, starts_at, ends_at, reason").lt("starts_at", to).gt("ends_at", from),
  ]);

  type Item = { at: string; key: string; node: React.ReactNode };
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  return (
    <div className="space-y-4">
      <Tabs view="week" />
      <div className="flex items-center justify-between">
        <Link href={`/app/bookings?view=week&start=${addDays(start, -7)}`} className="btn-secondary px-3 text-sm">← 前の週</Link>
        <span className="text-sm font-bold">{formatDate(start, today)}〜{formatDate(addDays(start, 6), today)}</span>
        <Link href={`/app/bookings?view=week&start=${addDays(start, 7)}`} className="btn-secondary px-3 text-sm">次の週 →</Link>
      </div>
      {days.map((d) => {
        const dayFrom = jstToIso(d, "00:00");
        const dayTo = jstToIso(addDays(d, 1), "00:00");
        const items: Item[] = [];
        for (const c of (closures ?? []) as Closure[]) {
          if (c.starts_at < dayTo && c.ends_at > dayFrom) {
            const allDay = c.starts_at <= dayFrom && c.ends_at >= dayTo;
            items.push({
              at: c.starts_at < dayFrom ? dayFrom : c.starts_at,
              key: `c${c.id}`,
              node: (
                <div className="rounded-lg bg-neutral-200 px-3 py-2 text-sm text-neutral-700">
                  {allDay ? "終日" : `${jstTime(c.starts_at)}〜${jstTime(c.ends_at)}`} 休業{c.reason ? `（${c.reason}）` : ""}
                  {c.staff_id && staffName ? `・${staffName.get(c.staff_id) ?? ""}` : ""}
                </div>
              ),
            });
          }
        }
        for (const s of slots ?? []) {
          if (jstDate(s.starts_at) !== d) continue;
          items.push({
            at: s.starts_at,
            key: `s${s.id}`,
            node: (
              <Link href={`/app/bookings/new?date=${d}`} className="block rounded-lg border border-dashed border-neutral-300 px-3 py-2 text-sm text-neutral-500">
                {jstTime(s.starts_at)}〜{jstTime(s.ends_at)} 空き{staffName ? `・${staffName.get(s.staff_id) ?? ""}` : ""}
              </Link>
            ),
          });
        }
        for (const b of bookings ?? []) {
          if (jstDate(b.starts_at) !== d) continue;
          items.push({
            at: b.starts_at,
            key: `b${b.id}`,
            node: (
              <Link href={b.status === "confirmed" ? `/app/bookings/${b.id}/edit` : `/app/customers/${b.customers.id}`} className="block rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
                <span className="font-semibold">{jstTime(b.starts_at)}〜{jstTime(b.ends_at)}</span> {b.customers.name}
                <span className="ml-1 text-xs text-neutral-500">{[b.menus?.name, staffName?.get(b.staff_id), channelShort(b.channel)].filter(Boolean).join("・")}</span>
              </Link>
            ),
          });
        }
        items.sort((a, b) => a.at.localeCompare(b.at));
        return (
          <section key={d} className={d < today ? "opacity-50" : ""}>
            <h2 className={`mb-1 text-sm font-bold ${d === today ? "text-brand-600" : ""}`}>{formatDate(d, today)}</h2>
            {items.length === 0 ? <p className="text-xs text-neutral-400">予定なし</p> : <div className="space-y-1.5">{items.map((i) => <div key={i.key}>{i.node}</div>)}</div>}
          </section>
        );
      })}
    </div>
  );
}
