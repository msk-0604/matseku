"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { availableStarts } from "@/lib/availability";
import { bookByToken, cancelByToken, rescheduleByToken, type BookedView, type MenuView, type SlotView } from "../actions";

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
const jst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);
const dayKey = (iso: string) => jst(iso).toISOString().slice(0, 10);
const dayLabel = (iso: string) => {
  const d = jst(iso);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${WEEK[d.getUTCDay()]})`;
};
const time = (iso: string) => jst(iso).toISOString().slice(11, 16);
const gcalDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const addMin = (iso: string, m: number) => new Date(new Date(iso).getTime() + m * 60_000).toISOString();

/** LINE の中のブラウザから、端末のブラウザで開く（カレンダーに取り込めるように） */
const external = (url: string) => `${url}${url.includes("?") ? "&" : "?"}openExternalBrowser=1`;

function CalendarButtons({ booking, salonName }: { booking: BookedView; salonName: string }) {
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: `${salonName} ご予約`,
    dates: `${gcalDate(booking.starts_at)}/${gcalDate(booking.ends_at)}`,
  })}`;
  return (
    <div className="grid grid-cols-2 gap-2">
      <a className="btn-secondary text-sm" href={external(booking.icsUrl)}>iPhoneのカレンダー</a>
      <a className="btn-secondary text-sm" href={external(google)} target="_blank" rel="noreferrer">Googleカレンダー</a>
    </div>
  );
}

function BookedCard({
  title,
  booking,
  salonName,
  onChange,
  onCancel,
  busy,
}: {
  title: string;
  booking: BookedView;
  salonName: string;
  onChange?: () => void;
  onCancel?: () => void;
  busy?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-green-300 bg-green-50 p-5 text-center">
        <p className="text-sm font-bold text-green-800">{title}</p>
        <p className="mt-2 text-2xl font-bold">{dayLabel(booking.starts_at)}</p>
        <p className="text-xl">{time(booking.starts_at)}〜{time(booking.ends_at)}</p>
        {booking.menuName && <p className="mt-1 text-sm text-neutral-700">{booking.menuName}</p>}
      </div>
      <p className="text-center text-sm text-neutral-600">カレンダーに登録しておくと、前日に通知が届きます</p>
      <CalendarButtons booking={booking} salonName={salonName} />
      {booking.changeable && (onChange || onCancel) ? (
        <div className="grid grid-cols-2 gap-2 pt-2">
          {onChange && <button disabled={busy} className="btn-secondary text-sm" onClick={onChange}>日時を変更する</button>}
          {onCancel && <button disabled={busy} className="btn-secondary text-sm text-red-700" onClick={onCancel}>キャンセルする</button>}
          <p className="col-span-2 text-center text-xs text-neutral-500">変更・キャンセルは前日の20時までです</p>
        </div>
      ) : (
        <p className="text-center text-xs text-neutral-500">前日20時を過ぎたため、日時の変更・キャンセルはサロンへ直接ご連絡ください</p>
      )}
    </div>
  );
}

function Picker({
  slots,
  menus,
  submitLabel,
  onSubmit,
  onBack,
}: {
  slots: SlotView[];
  menus: MenuView[];
  submitLabel: string;
  onSubmit: (slot: SlotView, menuId: string | null) => Promise<void>;
  onBack?: () => void;
}) {
  const [menuId, setMenuId] = useState<string | null>(menus.length === 1 ? menus[0].id : null);
  const [selected, setSelected] = useState<SlotView | null>(null);
  const [sending, setSending] = useState(false);
  const menu = menus.find((m) => m.id === menuId) ?? null;
  const needMenu = menus.length > 0 && !menu;

  const starts = useMemo(() => (needMenu ? [] : availableStarts(slots, menu?.duration_min ?? null)), [slots, menu, needMenu]);
  const groups = new Map<string, SlotView[]>();
  for (const s of starts) groups.set(dayKey(s.starts_at), [...(groups.get(dayKey(s.starts_at)) ?? []), s]);
  const endOf = (s: SlotView) => (menu ? addMin(s.starts_at, menu.duration_min) : s.ends_at);

  return (
    <div className="space-y-4 pb-32">
      {onBack && <button className="text-sm text-neutral-500" onClick={onBack}>← 戻る</button>}
      {menus.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-bold text-neutral-600">メニュー</h2>
          <div className="space-y-2">
            {menus.map((m) => (
              <button
                key={m.id}
                onClick={() => { setMenuId(m.id); setSelected(null); }}
                className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left ${menuId === m.id ? "border-brand-600 bg-brand-50" : "border-neutral-300 bg-white"}`}
              >
                <span className="font-semibold">{m.name}</span>
                <span className="text-sm text-neutral-600">{m.duration_min}分{m.price != null ? `・¥${m.price.toLocaleString("ja-JP")}` : ""}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {needMenu ? (
        <p className="text-sm text-neutral-600">メニューを選ぶと、空いている時間が表示されます。</p>
      ) : groups.size === 0 ? (
        <p className="rounded-lg bg-neutral-100 p-4 text-sm text-neutral-700">
          現在、ご予約いただける空き時間がありません。お手数ですがサロンへ直接ご連絡ください。
        </p>
      ) : (
        [...groups.values()].map((list) => (
          <section key={list[0].id}>
            <h2 className="mb-2 text-sm font-bold text-neutral-600">{dayLabel(list[0].starts_at)}</h2>
            <div className="grid grid-cols-3 gap-2">
              {list.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelected(s)}
                  className={`rounded-lg border py-3 text-base font-semibold ${selected?.id === s.id ? "border-brand-600 bg-brand-600 text-white" : "border-neutral-300 bg-white"}`}
                >
                  {time(s.starts_at)}
                </button>
              ))}
            </div>
          </section>
        ))
      )}

      {selected && (
        <div className="fixed inset-x-0 bottom-0 border-t border-neutral-200 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
          <div className="mx-auto max-w-md space-y-2">
            <p className="text-center">
              <b>{dayLabel(selected.starts_at)} {time(selected.starts_at)}〜{time(endOf(selected))}</b>
              {menu && <span className="block text-sm text-neutral-600">{menu.name}</span>}
            </p>
            <button
              disabled={sending}
              className="btn-primary w-full"
              onClick={async () => {
                setSending(true);
                await onSubmit(selected, menuId);
                setSending(false);
                setSelected(null);
              }}
            >
              {sending ? "処理中…" : submitLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function BookView({
  token,
  salonName,
  customerName,
  slots,
  menus,
  upcoming,
}: {
  token: string;
  salonName: string;
  customerName: string;
  slots: SlotView[];
  menus: MenuView[];
  upcoming: BookedView | null;
}) {
  const router = useRouter();
  const [booking, setBooking] = useState<BookedView | null>(upcoming);
  const [title, setTitle] = useState(upcoming ? "ご予約済みです" : "");
  const [mode, setMode] = useState<"view" | "pick">(upcoming ? "view" : "pick");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const alertBox = error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;

  if (booking && mode === "view") {
    return (
      <>
        {alertBox}
        <BookedCard
          title={title}
          booking={booking}
          salonName={salonName}
          busy={busy}
          onChange={() => { setError(null); setMode("pick"); }}
          onCancel={async () => {
            if (!window.confirm("このご予約をキャンセルしますか？")) return;
            setBusy(true);
            const res = await cancelByToken(token, booking.bookingId);
            setBusy(false);
            if (!res.ok) return setError(res.error ?? "キャンセルできませんでした");
            setBooking(null);
            setNotice("ご予約をキャンセルしました。またのご予約をお待ちしています。");
            setMode("pick");
            router.refresh();
          }}
        />
      </>
    );
  }

  return (
    <>
      {notice && <p className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {alertBox}
      <p className="mb-4 text-sm">{customerName} さま、{booking ? "変更後のご希望の日時" : "ご希望の日時"}を選んでください。</p>
      <Picker
        slots={slots}
        menus={menus}
        submitLabel={booking ? "この日時に変更する" : "この日時で予約する"}
        onBack={booking ? () => setMode("view") : undefined}
        onSubmit={async (slot, menuId) => {
          setError(null);
          const res = booking ? await rescheduleByToken(token, booking.bookingId, slot.id, menuId) : await bookByToken(token, slot.id, menuId);
          if (res.ok) {
            setTitle(booking ? "ご予約を変更しました" : "ご予約が完了しました");
            setBooking(res.booking);
            setMode("view");
            setNotice(null);
            return;
          }
          setError(res.error);
          if (res.taken) router.refresh();
        }}
      />
    </>
  );
}
