"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import type { BookingFormState } from "@/app/app/(main)/bookings/actions";
import { CHANNELS, DURATIONS } from "@/lib/booking";
import type { Menu, Staff } from "@/lib/types";

type CustomerOption = { id: string; name: string; name_kana: string; phone: string | null };

export type BookingInitial = {
  date: string;
  start: string;
  duration: number;
  channel: string;
  staffId: string;
  menuId: string;
  note: string;
};

const toHira = (s: string) => s.normalize("NFKC").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function Chips<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`rounded-full border px-3 py-1.5 text-sm ${value === o.value ? "border-brand-600 bg-brand-600 text-white" : "border-neutral-300"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function BookingForm({
  action,
  customers,
  fixedCustomer,
  staff,
  menus,
  initial,
  minDate,
  submitLabel = "予約を登録する",
}: {
  action: (prev: BookingFormState, fd: FormData) => Promise<BookingFormState>;
  customers: CustomerOption[];
  fixedCustomer?: { id: string; name: string };
  staff: Staff[];
  menus: Menu[];
  initial: BookingInitial;
  minDate: string;
  submitLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(fixedCustomer ?? null);
  const [isNew, setIsNew] = useState(false);
  const [duration, setDuration] = useState<number>(initial.duration);
  const [channel, setChannel] = useState<string>(initial.channel);
  const [staffId, setStaffId] = useState<string>(initial.staffId);
  const [menuId, setMenuId] = useState<string>(initial.menuId);

  const matches = useMemo(() => {
    const q = toHira(query.trim()).toLowerCase();
    if (!q) return [];
    const digits = q.replace(/\D/g, "");
    return customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.name_kana.includes(q) || (digits.length >= 3 && c.phone?.includes(digits)))
      .slice(0, 8);
  }, [customers, query]);

  const durationOptions = [...new Set([...DURATIONS, duration])].sort((a, b) => a - b);

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
    >
      <input type="hidden" name="return" value={fixedCustomer ? "customer" : "bookings"} />
      <input type="hidden" name="duration" value={duration} />
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="staff_id" value={staffId} />
      <input type="hidden" name="menu_id" value={menuId} />

      <section className="card space-y-3">
        <h2 className="font-bold">お客さま</h2>
        {picked ? (
          <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2">
            <span className="font-semibold">{picked.name} さん</span>
            <input type="hidden" name="customer_id" value={picked.id} />
            {!fixedCustomer && (
              <button type="button" className="text-sm text-neutral-500 underline" onClick={() => setPicked(null)}>変更</button>
            )}
          </div>
        ) : isNew ? (
          <div className="space-y-3">
            <div>
              <label htmlFor="new_name" className="label">お名前</label>
              <input id="new_name" name="new_name" required className="input" placeholder="山田 花子" />
            </div>
            <div>
              <label htmlFor="new_kana" className="label">ふりがな</label>
              <input id="new_kana" name="new_kana" required className="input" placeholder="やまだ はなこ" />
            </div>
            <button type="button" className="text-sm text-neutral-500 underline" onClick={() => setIsNew(false)}>登録済みのお客さまから選ぶ</button>
          </div>
        ) : (
          <div className="space-y-2">
            <input value={query} onChange={(e) => setQuery(e.target.value)} className="input" placeholder="名前・ふりがな・電話で検索" aria-label="お客さまを検索" />
            {matches.length > 0 && (
              <ul className="divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200">
                {matches.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="w-full px-3 py-2 text-left active:bg-neutral-50" onClick={() => setPicked(c)}>
                      <span className="font-semibold">{c.name}</span>
                      <span className="ml-2 text-xs text-neutral-500">{c.name_kana}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {query && matches.length === 0 && <p className="text-sm text-neutral-500">見つかりません</p>}
            <button type="button" className="btn-secondary w-full text-sm" onClick={() => setIsNew(true)}>＋ 新しいお客さま（はじめての方）</button>
          </div>
        )}
      </section>

      <section className="card space-y-4">
        <h2 className="font-bold">日時・内容</h2>
        {menus.length > 0 && (
          <div>
            <label htmlFor="menu" className="label">メニュー</label>
            <select
              id="menu"
              value={menuId}
              onChange={(e) => {
                setMenuId(e.target.value);
                const m = menus.find((x) => x.id === e.target.value);
                if (m) setDuration(m.duration_min);
              }}
              className="input"
            >
              <option value="">（選ばない）</option>
              {menus.map((m) => <option key={m.id} value={m.id}>{m.name}（{m.duration_min}分）</option>)}
            </select>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="date" className="label">日付</label>
            <input id="date" name="date" type="date" required min={minDate} defaultValue={initial.date} className="input" />
          </div>
          <div>
            <label htmlFor="start" className="label">開始</label>
            <input id="start" name="start" type="time" required step={300} defaultValue={initial.start} className="input" />
          </div>
        </div>
        <fieldset>
          <legend className="label">所要時間</legend>
          <Chips options={durationOptions.map((d) => ({ value: d, label: `${d}分` }))} value={duration} onChange={setDuration} />
        </fieldset>
        {staff.length > 1 && (
          <fieldset>
            <legend className="label">担当スタッフ</legend>
            <Chips options={staff.map((s) => ({ value: s.id, label: s.name }))} value={staffId} onChange={setStaffId} />
          </fieldset>
        )}
        <fieldset>
          <legend className="label">受付</legend>
          <Chips options={CHANNELS.map((c) => ({ value: c.value as string, label: c.label }))} value={channel} onChange={setChannel} />
        </fieldset>
        <div>
          <label htmlFor="note" className="label">メモ</label>
          <input id="note" name="note" maxLength={500} defaultValue={initial.note} className="input" placeholder="例：オフあり" />
        </div>
      </section>

      <p className="text-xs leading-relaxed text-neutral-500">
        同じスタッフの予約と時間が重なる場合は登録できません（二重予約の防止）。重なる空き枠は自動で「予約済み」になり、今日以降の予約があるお客さまにはリペア案内を送りません。
      </p>

      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button type="submit" disabled={pending} className="btn-primary w-full">
        {pending ? "保存中…" : submitLabel}
      </button>
    </form>
  );
}
