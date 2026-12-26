"use client";

import { useState } from "react";
import { joinWaitlist, leaveWaitlist, type WaitlistView } from "../actions";

const PREFS = [
  ["any", "いつでも"],
  ["morning", "午前（〜12時）"],
  ["afternoon", "午後（12〜17時）"],
  ["evening", "夕方以降（17時〜）"],
] as const;
const prefLabel = (v: string) => PREFS.find(([k]) => k === v)?.[1] ?? v;
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** ご希望の日時が空いていないときのキャンセル待ち（店舗が使っている場合だけ表示） */
export function WaitlistBox({ token, initial, today, maxDate }: { token: string; initial: Extract<WaitlistView, { enabled: true }>; today: string; maxDate: string }) {
  const [entry, setEntry] = useState(initial.entry);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(maxDate);
  const [pref, setPref] = useState("any");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (entry) {
    return (
      <section className="mt-6 rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm">
        <p className="font-bold">キャンセル待ちに登録中です</p>
        <p className="mt-1">{md(entry.dateFrom)}〜{md(entry.dateTo)}・{prefLabel(entry.timePref)}</p>
        <p className="mt-1 text-xs text-neutral-600">ご希望に合う空きが出たら、LINEでお知らせします（先着順です）。</p>
        <button
          type="button"
          disabled={busy}
          className="mt-2 text-xs text-neutral-500 underline"
          onClick={async () => {
            setBusy(true);
            const r = await leaveWaitlist(token);
            setBusy(false);
            if (r.ok) setEntry(null);
          }}
        >
          キャンセル待ちをやめる
        </button>
      </section>
    );
  }

  return (
    <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-4 text-sm">
      {!open ? (
        <button type="button" className="w-full text-left" onClick={() => setOpen(true)}>
          <span className="font-bold">ご希望の日時が空いていない場合</span>
          <span className="mt-0.5 block text-xs text-brand-600 underline">キャンセル待ちに登録する</span>
        </button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            const r = await joinWaitlist(token, from, to, pref);
            setBusy(false);
            if (!r.ok) return setError(r.error ?? "登録できませんでした");
            setEntry({ dateFrom: from, dateTo: to, timePref: pref as "any" });
          }}
        >
          <p className="font-bold">キャンセル待ちに登録</p>
          <div className="flex items-center gap-2">
            <input type="date" value={from} min={today} max={maxDate} onChange={(e) => setFrom(e.target.value)} className="input flex-1" aria-label="希望の期間（はじめ）" />
            <span>〜</span>
            <input type="date" value={to} min={from} max={maxDate} onChange={(e) => setTo(e.target.value)} className="input flex-1" aria-label="希望の期間（おわり）" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {PREFS.map(([k, label]) => (
              <label key={k} className={`rounded-lg border px-2 py-2 text-center text-xs ${pref === k ? "border-brand-500 bg-brand-50 font-bold" : "border-neutral-200"}`}>
                <input type="radio" name="pref" value={k} checked={pref === k} onChange={() => setPref(k)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          {error && <p className="rounded bg-red-50 p-2 text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary w-full">{busy ? "登録中…" : "この条件で登録する"}</button>
          <p className="text-xs text-neutral-500">空きが出たらLINEでお知らせします。先着順のため、お知らせしても埋まっている場合があります。</p>
        </form>
      )}
    </section>
  );
}
