import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { formatDate, jstDate, jstTime, todayJst } from "@/lib/date";
import { loadStaffAndMenus } from "@/lib/schedule";
import type { BusinessHour, Closure } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { PageLoading } from "@/components/loading";
import { addClosure, deleteClosure, saveHours } from "../schedule-actions";

export const metadata: Metadata = { title: "営業時間・休業日" };

const DAYS = ["日", "月", "火", "水", "木", "金", "土"];
const LEADS = [
  [0, "直前まで"], [60, "1時間前まで"], [120, "2時間前まで"], [180, "3時間前まで"],
  [720, "12時間前まで"], [1440, "前日の同じ時刻まで"], [2880, "2日前まで"],
] as const;

export default function HoursPage() {
  return (
    <>
      <Link href="/app/settings" className="text-sm text-neutral-500">← 設定</Link>
      <h1 className="mt-2 mb-4 text-xl font-bold">営業時間・休業日</h1>
      <Suspense fallback={<PageLoading />}>
        <Hours />
      </Suspense>
    </>
  );
}

async function Hours() {
  const { supabase, salon } = await requireSalon();
  const today = todayJst();
  const [{ data: hoursData }, { data: closuresData }, { staff }] = await Promise.all([
    supabase.from("business_hours").select("weekday, opens_at, closes_at, break_start, break_end"),
    supabase.from("closures").select("id, staff_id, starts_at, ends_at, reason").gte("ends_at", new Date().toISOString()).order("starts_at").limit(100),
    loadStaffAndMenus(supabase),
  ]);
  const hours = new Map(((hoursData ?? []) as BusinessHour[]).map((h) => [h.weekday, h]));
  const closures = (closuresData ?? []) as Closure[];
  const staffName = new Map(staff.map((s) => [s.id, s.name]));
  const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

  return (
    <div className="space-y-4">
      <section className="card">
        <h2 className="mb-1 font-bold">営業時間</h2>
        <p className="mb-3 text-xs text-neutral-500">「空き枠」画面で、営業時間から空き枠をまとめて作れます。</p>
        <ActionForm action={saveHours} submitLabel="保存する">
          <div className="space-y-2">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const h = hours.get(d);
              return (
                <div key={d} className="rounded-lg border border-neutral-200 p-2">
                  <label className="flex items-center gap-2 font-semibold">
                    <input type="checkbox" name={`open_${d}`} defaultChecked={Boolean(h)} className="size-5 accent-brand-600" />
                    {DAYS[d]}曜日
                  </label>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                    <label className="flex items-center gap-1"><span className="shrink-0 text-xs text-neutral-500">営業</span>
                      <input type="time" step={900} name={`opens_${d}`} defaultValue={hhmm(h?.opens_at) || "10:00"} className="input min-w-0 px-2 py-1.5" />
                    </label>
                    <label className="flex items-center gap-1"><span className="shrink-0 text-xs text-neutral-500">〜</span>
                      <input type="time" step={900} name={`closes_${d}`} defaultValue={hhmm(h?.closes_at) || "19:00"} className="input min-w-0 px-2 py-1.5" />
                    </label>
                    <label className="flex items-center gap-1"><span className="shrink-0 text-xs text-neutral-500">休憩</span>
                      <input type="time" step={900} name={`break_start_${d}`} defaultValue={hhmm(h?.break_start)} className="input min-w-0 px-2 py-1.5" />
                    </label>
                    <label className="flex items-center gap-1"><span className="shrink-0 text-xs text-neutral-500">〜</span>
                      <input type="time" step={900} name={`break_end_${d}`} defaultValue={hhmm(h?.break_end)} className="input min-w-0 px-2 py-1.5" />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
          <div>
            <label htmlFor="booking_lead_minutes" className="label">LINEからの予約の受付締切</label>
            <select id="booking_lead_minutes" name="booking_lead_minutes" defaultValue={salon.booking_lead_minutes} className="input">
              {LEADS.map(([v, l]) => <option key={v} value={v}>開始の{l}</option>)}
            </select>
          </div>
        </ActionForm>
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold">臨時休業・休憩</h2>
        <p className="text-xs text-neutral-500">ここで登録した時間は、LINEからの予約を受け付けません（サロンからの予約登録はできます）。</p>
        {closures.length > 0 && (
          <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
            {closures.map((c) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div>
                    {formatDate(jstDate(c.starts_at), today)} {jstTime(c.starts_at)}〜{jstDate(c.ends_at) !== jstDate(c.starts_at) ? `${formatDate(jstDate(c.ends_at), today)} ` : ""}{jstTime(c.ends_at)}
                  </div>
                  <div className="text-xs text-neutral-500">{c.staff_id ? staffName.get(c.staff_id) ?? "スタッフ" : "店舗全体"}{c.reason ? `・${c.reason}` : ""}</div>
                </div>
                <form action={deleteClosure.bind(null, c.id)}>
                  <ConfirmSubmit className="text-xs text-neutral-400 underline" message="この休業を削除しますか？">削除</ConfirmSubmit>
                </form>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={addClosure} submitLabel="追加する">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="c-date">開始日</label>
              <input id="c-date" type="date" name="date" required min={today} defaultValue={today} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="c-end-date">終了日</label>
              <input id="c-end-date" type="date" name="end_date" min={today} className="input" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="all_day" defaultChecked className="size-5 accent-brand-600" /> 終日（時間を指定する場合はチェックを外す）
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input type="time" step={900} name="start" defaultValue="12:00" aria-label="開始時刻" className="input" />
            <input type="time" step={900} name="end" defaultValue="13:00" aria-label="終了時刻" className="input" />
          </div>
          {staff.length > 1 && (
            <select name="staff_id" defaultValue="" aria-label="対象" className="input">
              <option value="">店舗全体</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}のみ</option>)}
            </select>
          )}
          <input name="reason" maxLength={100} placeholder="理由（任意）例：研修" className="input" />
        </ActionForm>
      </section>
    </div>
  );
}
