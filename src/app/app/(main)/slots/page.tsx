import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { addDays, formatDate, jstDate, jstTime, jstToIso, mondayOf, todayJst } from "@/lib/date";
import type { Slot } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { loadStaffAndMenus } from "@/lib/schedule";
import { addSlots, deleteSlot, generateSlotsFromHours } from "./actions";

export const metadata: Metadata = { title: "空き枠" };

export default function SlotsPage({ searchParams }: PageProps<"/app/slots">) {
  return (
    <>
      <h1 className="mb-3 text-xl font-bold">空き枠</h1>
      <Suspense fallback={<PageLoading />}>
        <Slots searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const TIMES = Array.from({ length: (22 - 8) * 2 + 1 }, (_, i) => {
  const m = 8 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});

async function Slots({ searchParams }: { searchParams: PageProps<"/app/slots">["searchParams"] }) {
  const sp = await searchParams;
  const { supabase } = await requireSalon();
  const today = todayJst();
  const week = typeof sp.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? mondayOf(sp.week) : mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  const [{ staff, menus }, { count: hoursCount }] = await Promise.all([
    loadStaffAndMenus(supabase),
    supabase.from("business_hours").select("weekday", { count: "exact", head: true }),
  ]);
  const staffName = staff.length > 1 ? new Map(staff.map((s) => [s.id, s.name])) : null;
  const staffSelect = staff.length > 1 && (
    <div>
      <label className="label" htmlFor="staff_id">スタッフ</label>
      <select id="staff_id" name="staff_id" defaultValue={staff[0]?.id} className="input">
        {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </div>
  );

  const { data } = await supabase
    .from("slots")
    .select("id, starts_at, ends_at, is_booked, staff_id")
    .gte("starts_at", jstToIso(week, "00:00"))
    .lt("starts_at", jstToIso(addDays(week, 7), "00:00"))
    .order("starts_at")
    .overrideTypes<Slot[], { merge: false }>();
  const slots = data ?? [];

  return (
    <div className="space-y-4">
      <details className="card" open={slots.length === 0 && (hoursCount ?? 0) > 0}>
        <summary className="cursor-pointer font-bold">⚡ 営業時間からまとめて作る</summary>
        <div className="mt-3">
          {(hoursCount ?? 0) === 0 ? (
            <p className="text-sm text-neutral-600">
              先に <Link href="/app/settings/hours" className="text-brand-600 underline">営業時間</Link> を登録すると、休憩・休業日を避けて空き枠をまとめて作れます。
            </p>
          ) : (
            <ActionForm action={generateSlotsFromHours} submitLabel="空き枠を作る">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="g-weeks" className="label">期間（明日から）</label>
                  <select id="g-weeks" name="weeks" defaultValue="4" className="input">
                    <option value="1">1週間</option>
                    <option value="2">2週間</option>
                    <option value="4">4週間</option>
                    <option value="8">8週間</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="g-duration" className="label">1枠の長さ</label>
                  <select id="g-duration" name="duration" defaultValue={String(menus[0]?.duration_min ?? 90)} className="input">
                    {[60, 75, 90, 105, 120, 150].map((d) => <option key={d} value={d}>{d}分</option>)}
                  </select>
                </div>
              </div>
              {staffSelect}
              <p className="text-xs text-neutral-500">すでにある枠・休憩・臨時休業と重なる時間には作りません。</p>
            </ActionForm>
          )}
        </div>
      </details>

      <details className="card" open={slots.length === 0 && (hoursCount ?? 0) === 0}>
        <summary className="cursor-pointer font-bold">＋ 枠を1つずつ追加</summary>
        <div className="mt-3">
          <ActionForm action={addSlots} submitLabel="追加する">
            <div>
              <label htmlFor="date" className="label">日付</label>
              <input id="date" name="date" type="date" required min={today} defaultValue={days.find((d) => d >= today) ?? today} className="input" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="start" className="label">開始</label>
                <select id="start" name="start" defaultValue="10:00" className="input">
                  {TIMES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="end" className="label">終了</label>
                <select id="end" name="end" defaultValue="11:30" className="input">
                  {TIMES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="repeat" className="label">くり返し</label>
              <select id="repeat" name="repeat" defaultValue="1" className="input">
                <option value="1">この日だけ</option>
                <option value="4">毎週同じ曜日・時間（4週間分）</option>
                <option value="8">毎週同じ曜日・時間（8週間分）</option>
              </select>
            </div>
            {staffSelect}
          </ActionForm>
        </div>
      </details>

      <div className="flex items-center justify-between">
        <Link href={`/app/slots?week=${addDays(week, -7)}`} className="btn-secondary px-3 text-sm">← 前の週</Link>
        <span className="text-sm font-bold">{formatDate(week, today)}〜{formatDate(addDays(week, 6), today)}</span>
        <Link href={`/app/slots?week=${addDays(week, 7)}`} className="btn-secondary px-3 text-sm">次の週 →</Link>
      </div>

      <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
        {days.map((d) => {
          const list = slots.filter((s) => jstDate(s.starts_at) === d);
          return (
            <li key={d} className={`flex gap-3 px-4 py-3 ${d < today ? "opacity-50" : ""}`}>
              <div className={`w-16 shrink-0 text-sm font-semibold ${d === today ? "text-brand-600" : ""}`}>
                <DayLabel text={formatDate(d, today)} />
              </div>
              <div className="flex flex-1 flex-wrap gap-2">
                {list.length === 0 && <span className="text-sm text-neutral-400">—</span>}
                {list.map((s) =>
                  s.is_booked ? (
                    <span key={s.id} className="chip bg-brand-100 px-2.5 py-1 text-sm text-brand-700">
                      {jstTime(s.starts_at)}〜{jstTime(s.ends_at)} 予約済{staffName ? `・${staffName.get(s.staff_id) ?? ""}` : ""}
                    </span>
                  ) : (
                    <form key={s.id} action={deleteSlot.bind(null, s.id)} className="inline-flex">
                      <span className="chip gap-1 border border-neutral-300 py-0.5 pr-0.5 pl-2.5 text-sm">
                        {jstTime(s.starts_at)}〜{jstTime(s.ends_at)}{staffName ? `・${staffName.get(s.staff_id) ?? ""}` : ""}
                        <button className="flex size-7 items-center justify-center rounded-full text-neutral-400 active:bg-neutral-100" aria-label="この枠を削除">×</button>
                      </span>
                    </form>
                  ),
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-neutral-500">空き枠は、お客さまのLINE予約ページ（4週間先まで）に表示されます。×で削除できます（予約済みの枠は削除できません）。</p>
    </div>
  );
}

/** 「2027/1/2(土)」のように年が付くときは、年を上の行に小さく出す（幅からはみ出さないように） */
function DayLabel({ text }: { text: string }) {
  const m = text.match(/^(\d{4})\/(.+)$/);
  if (!m) return <>{text}</>;
  return (
    <>
      <span className="block text-xs font-normal text-neutral-500">{m[1]}年</span>
      <span className="whitespace-nowrap">{m[2]}</span>
    </>
  );
}
