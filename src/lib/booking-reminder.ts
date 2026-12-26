import { formatDate, jstDate, jstTime } from "./date";
import { stripHonorific } from "./text";

export const DEFAULT_BOOKING_REMINDER_TEMPLATE =
  "{名前}さま、明日のご予約のお知らせです。\n{日時}\n{メニュー}\n\nお気をつけてお越しください。";

/** 前日リマインドの本文（送る直前の予約情報で作る） */
export function bookingReminderText(
  template: string | null,
  v: { name: string; salonName: string; startsAt: string; endsAt: string; menu: string | null; changeUrl: string },
): string {
  const when = `${formatDate(jstDate(v.startsAt))} ${jstTime(v.startsAt)}〜${jstTime(v.endsAt)}`;
  const body = (template?.trim() || DEFAULT_BOOKING_REMINDER_TEMPLATE)
    .replaceAll("{名前}", stripHonorific(v.name))
    .replaceAll("{サロン名}", v.salonName)
    .replaceAll("{日時}", when)
    .replaceAll("{メニュー}", v.menu ?? "");
  const tail = `\n\n${v.salonName}\nご予約の確認・変更・キャンセル（本日20時まで）：\n${v.changeUrl}`;
  return (body.replace(/\n{3,}/g, "\n\n").trim() + tail).slice(0, 2000);
}
