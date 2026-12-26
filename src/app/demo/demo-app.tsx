"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { addDays, daysBetween, formatDate } from "@/lib/date";
import { yen } from "@/lib/text";
import { demoData, type DemoBooking, type DemoCustomer } from "@/lib/demo-data";

type Tab = "customers" | "bookings" | "line" | "report";
const TABS: [Tab, string][] = [
  ["customers", "顧客カルテ"],
  ["bookings", "予約"],
  ["line", "LINE配信"],
  ["report", "月次レポート"],
];

function LineChip({ c }: { c: DemoCustomer }) {
  if (c.line === "none") return <span className="chip bg-neutral-100 text-neutral-600">LINE未連携</span>;
  if (c.line === "optout") return <span className="chip bg-amber-100 text-amber-800">配信停止</span>;
  return <span className="chip bg-green-100 text-green-700">LINE連携済み</span>;
}

export function DemoApp({ today }: { today: string }) {
  const initial = useMemo(() => demoData(today), [today]);
  const [tab, setTab] = useState<Tab>("customers");
  const [customers, setCustomers] = useState(initial.customers);
  const [bookings, setBookings] = useState<DemoBooking[]>(initial.bookings);
  const [openId, setOpenId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null); // LINE の見本を開いているお客さま
  const [booked, setBooked] = useState<string[]>([]);

  const due = customers.filter((c) => {
    const last = c.visits[0]?.date;
    return last && addDays(last, c.repairDays) <= today && !c.booking && c.line === "linked" && !booked.includes(c.id);
  });
  const nameOf = (id: string) => customers.find((c) => c.id === id)?.name ?? "";

  function bookFromLine(c: DemoCustomer, date: string, time: string) {
    setBookings((b) => [...b, { customerId: c.id, date, time, menu: c.visits[0].menu, channel: "LINE" as const, fromReminder: true }].sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time)));
    setCustomers((list) => list.map((x) => (x.id === c.id ? { ...x, booking: `${date} ${time}` } : x)));
    setBooked((b) => [...b, c.id]);
    setPreview(null);
  }

  const open = customers.find((c) => c.id === openId);

  return (
    <div className="mx-auto min-h-dvh max-w-lg pb-10">
      <div className="sticky top-0 z-10 bg-brand-600 px-4 py-2 text-center text-xs text-white">
        デモ画面（架空のデータ・LINE配信や決済はありません）
      </div>
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-4 py-3">
        <span className="font-bold">{initial.salonName}</span>
        <Link href="/#pricing" className="text-sm font-bold text-brand-600">無料で試す →</Link>
      </header>
      <nav className="grid grid-cols-4 border-b border-neutral-200 bg-white text-center text-xs">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setTab(k); setOpenId(null); }} className={`py-3 ${tab === k ? "border-b-2 border-brand-600 font-bold text-brand-700" : "text-neutral-500"}`}>
            {label}
          </button>
        ))}
      </nav>

      <main className="space-y-4 px-4 pt-4">
        {tab === "customers" && !open && (
          <>
            <p className="text-sm text-neutral-600">お客さまをタップすると、カルテ（施術記録・マツエク設計・アレルギー）を見られます。</p>
            <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
              {customers.map((c) => {
                const last = c.visits[0]?.date;
                const ago = last ? daysBetween(last, today) : null;
                return (
                  <li key={c.id}>
                    <button type="button" onClick={() => setOpenId(c.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold">{c.name} <span className="text-xs font-normal text-neutral-500">{c.kana}</span></div>
                        <div className="mt-0.5 flex flex-wrap gap-1 text-xs">
                          <LineChip c={c} />
                          {c.allergy && <span className="chip bg-red-100 text-red-700">注意事項あり</span>}
                          {c.booking && <span className="chip bg-blue-100 text-blue-700">予約あり</span>}
                          {ago != null && ago >= 45 && <span className="chip bg-neutral-200 text-neutral-700">{ago}日来店なし</span>}
                        </div>
                      </div>
                      <span className="text-xs text-neutral-500">{ago != null ? `${ago}日前` : ""}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {tab === "customers" && open && (
          <>
            <button type="button" onClick={() => setOpenId(null)} className="text-sm text-neutral-500">← 顧客一覧</button>
            <div>
              <h1 className="text-xl font-bold">{open.name}さん</h1>
              <div className="mt-1 flex gap-1 text-xs"><LineChip c={open} /></div>
            </div>
            {open.allergy && (
              <section className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm">
                <b className="text-red-800">アレルギー・注意事項</b>
                <p className="mt-1 text-red-900">{open.allergy}</p>
              </section>
            )}
            <section className="card text-sm">
              <h2 className="mb-1 font-bold">リペアの目安</h2>
              <p>
                前回 {formatDate(open.visits[0].date, today)} → 次回目安 <b>{formatDate(addDays(open.visits[0].date, open.repairDays), today)}</b>
                <span className="text-neutral-500">（{open.repairDays}日周期）</span>
              </p>
              <p className="mt-1 text-xs text-neutral-500">{open.booking ? `次回の予約：${open.booking}` : open.line === "linked" ? "次回目安の日の朝に、LINEで案内が自動で届きます" : "LINE連携がまだのため、自動の案内は届きません"}</p>
            </section>
            <section className="card text-sm">
              <h2 className="mb-2 font-bold">来店履歴</h2>
              <ul className="space-y-3">
                {open.visits.map((v) => (
                  <li key={v.date} className="rounded-lg bg-neutral-50 p-3">
                    <div className="flex justify-between"><b>{formatDate(v.date, today)}</b><span>{yen(v.price)}</span></div>
                    <div>{v.menu}</div>
                    <div className="mt-1 text-xs text-neutral-600">設計：{v.design}</div>
                    {v.note && <div className="mt-1 text-xs text-neutral-600">申し送り：{v.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        {tab === "bookings" && (
          <>
            <p className="text-sm text-neutral-600">LINE・電話・ホットペッパーの予約を、まとめて管理できます。同じ時間の二重予約はできません。</p>
            <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm">
              {bookings.map((b, i) => (
                <li key={i} className="flex items-center gap-3 px-3 py-3">
                  <div className="w-20 shrink-0 text-xs text-neutral-500">{formatDate(b.date, today)}<br /><b className="text-base text-neutral-900">{b.time}</b></div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold">{nameOf(b.customerId)}さん</div>
                    <div className="text-xs text-neutral-600">{b.menu}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1 text-xs">
                    <span className="chip bg-neutral-100 text-neutral-700">{b.channel}</span>
                    {b.fromReminder && <span className="chip bg-brand-50 text-brand-700">案内から</span>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === "line" && !preview && (
          <>
            <p className="text-sm text-neutral-600">毎朝10時に、リペア時期になったお客さまへ自動で案内が届きます。予約済み・配信停止・LINE未連携のお客さまには送りません。</p>
            <section className="card text-sm">
              <h2 className="mb-2 font-bold">今日の案内の対象（{due.length}人）</h2>
              {due.length === 0 ? (
                <p className="text-neutral-500">対象のお客さまはいません。予約タブに増えた予約を見てみてください。</p>
              ) : (
                <ul className="space-y-2">
                  {due.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-neutral-50 p-2">
                      <span><b>{c.name}</b>さん<span className="ml-1 text-xs text-neutral-500">前回から{daysBetween(c.visits[0].date, today)}日</span></span>
                      <button type="button" onClick={() => setPreview(c.id)} className="btn-secondary px-3 py-1 text-xs">届く案内を見る</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <p className="text-xs text-neutral-500">今月の送信：{initial.report.pushCount + booked.length} / {initial.report.pushLimit}通（LINEの無料プランに収まるように、店舗ごとに上限を管理します）</p>
          </>
        )}

        {tab === "line" && preview && (() => {
          const c = customers.find((x) => x.id === preview)!;
          const days = [1, 2, 3].map((d) => addDays(today, d));
          return (
            <>
              <button type="button" onClick={() => setPreview(null)} className="text-sm text-neutral-500">← 戻る</button>
              <p className="text-sm text-neutral-600">お客さまのLINEには、このように届きます（デモのため実際には送られません）。</p>
              <div className="rounded-2xl bg-[#8cabd9] p-4">
                <div className="max-w-[85%] overflow-hidden rounded-2xl bg-white shadow">
                  <div className="bg-brand-600 px-4 py-2 text-sm font-bold text-white">{initial.salonName}よりリペア時期のお知らせ</div>
                  <div className="space-y-2 px-4 py-3 text-sm">
                    <p>{c.name.split(" ")[1] ?? c.name}さま、前回のご来店から{daysBetween(c.visits[0].date, today)}日が経ちました。そろそろリペアの時期です。ご都合のよい日時をお選びください。</p>
                    <p className="text-xs text-neutral-500">前回のご来店：{formatDate(c.visits[0].date)}</p>
                  </div>
                  <div className="border-t border-neutral-100 px-4 py-2 text-center text-sm font-bold text-brand-600">空き枠を見て予約する</div>
                </div>
              </div>
              <section className="card text-sm">
                <h2 className="mb-2 font-bold">ボタンを押すと開く予約ページ</h2>
                <p className="mb-2 text-xs text-neutral-600">お客さまはアプリのインストールも会員登録も不要。空いている時間を選ぶだけです。</p>
                <div className="space-y-2">
                  {days.map((d) => (
                    <div key={d}>
                      <div className="text-xs font-bold text-neutral-600">{formatDate(d, today)}</div>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {["10:00", "13:30", "16:00"].map((t) => (
                          <button key={t} type="button" onClick={() => bookFromLine(c, d, t)} className="rounded-lg border border-brand-300 px-3 py-2 text-sm font-bold text-brand-700">{t}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-neutral-500">時間を押すと、デモの予約一覧に追加されます。</p>
              </section>
            </>
          );
        })()}

        {tab === "report" && <DemoReport r={initial.report} extraBookings={booked.length} />}

        <section className="rounded-xl border border-brand-200 bg-brand-50 p-4 text-center text-sm">
          <p className="font-bold">あなたのサロンで使ってみませんか？</p>
          <p className="mt-1 text-xs text-neutral-700">14日間無料・月額7,480円（税込）・初期費用0円</p>
          <Link href="/#pricing" className="btn-primary mt-3 w-full">無料で試す</Link>
        </section>
      </main>
    </div>
  );
}

function Bar({ label, value, max, accent }: { label: string; value: number; max: number; accent?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-14 shrink-0 text-neutral-500">{label}</span>
      <div className="h-4 flex-1 overflow-hidden rounded bg-neutral-100">
        <div className={`h-full ${accent ? "bg-brand-500" : "bg-neutral-400"}`} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
      </div>
      <span className="w-20 shrink-0 text-right tabular-nums">{yen(value)}</span>
    </div>
  );
}

function DemoReport({ r, extraBookings }: { r: ReturnType<typeof demoData>["report"]; extraBookings: number }) {
  const ratio = Math.round((r.reminderSales / r.fee) * 10) / 10;
  const maxSales = Math.max(...r.history.map((h) => h.reminderSales));
  return (
    <>
      <p className="text-sm text-neutral-600">案内からどれだけのお客さまが戻ってきたかを、毎月の数字で確認できます（デモの数字です）。</p>
      <section className="grid grid-cols-2 gap-2 text-sm">
        <div className="card"><div className="text-xs text-neutral-500">LINE送信数</div><div className="text-xl font-bold">{r.pushCount + extraBookings} / {r.pushLimit}通</div></div>
        <div className="card"><div className="text-xs text-neutral-500">案内からの予約</div><div className="text-xl font-bold">{r.reminderBookings + extraBookings}人</div></div>
        <div className="card"><div className="text-xs text-neutral-500">実際に来店した人</div><div className="text-xl font-bold">{r.reminderVisits}人</div></div>
        <div className="card"><div className="text-xs text-neutral-500">案内経由の来店売上</div><div className="text-xl font-bold text-brand-700">{yen(r.reminderSales)}</div></div>
      </section>
      <section className="card text-sm">
        <h2 className="mb-2 font-bold">利用料金との比較</h2>
        <div className="space-y-1.5">
          <Bar label="来店売上" value={r.reminderSales} max={r.reminderSales} accent />
          <Bar label="利用料金" value={r.fee} max={r.reminderSales} />
        </div>
        <p className="mt-2 text-sm">案内経由の来店売上は、月額料金の <b className="text-brand-700">{ratio}倍</b></p>
        <p className="mt-1 text-xs text-neutral-500">予約時点の金額（{yen(r.reminderBookingSales)}）ではなく、実際の来店記録の金額で数えます。案内がなくても来店していた可能性があるため、純粋な売上の増加分とは限りません。</p>
      </section>
      <section className="card text-sm">
        <h2 className="mb-2 font-bold">案内経由の来店売上（月ごと）</h2>
        <div className="space-y-1.5">
          {r.history.map((h) => <Bar key={h.month} label={h.month} value={h.reminderSales} max={maxSales} accent />)}
        </div>
      </section>
    </>
  );
}
