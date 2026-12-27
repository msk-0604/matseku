/*
 * リペア周期と、自動案内が送られるか（カルテの表示用。判定は毎朝の自動処理 due_reminders と同じ）
 */

export type CycleSource = "visit" | "customer" | "menu" | "salon";

export const CYCLE_SOURCE_LABEL: Record<CycleSource, string> = {
  visit: "前回の来店記録で指定",
  customer: "このお客さまの設定",
  menu: "メニューの設定",
  salon: "お店の標準",
};

/** 使う周期と、どこで決まったか（来店記録 → お客さま → メニュー → お店の順） */
export function resolveRepairCycle(input: {
  visitDays: number | null | undefined;
  customerDays: number | null | undefined;
  menuDays: number | null | undefined;
  salonDays: number;
}): { days: number; source: CycleSource } {
  if (input.visitDays != null) return { days: input.visitDays, source: "visit" };
  if (input.customerDays != null) return { days: input.customerDays, source: "customer" };
  if (input.menuDays != null) return { days: input.menuDays, source: "menu" };
  return { days: input.salonDays, source: "salon" };
}

/** 自動のリペア案内が届くか。届かないときは理由（サロンが対応できる順） */
export function reminderBlockers(c: {
  hasVisit: boolean;
  lineUserId: string | null;
  lineBlocked: boolean;
  notifyOptOut: boolean;
  notifyConsentAt: string | null;
  archived: boolean;
  hasUpcomingBooking: boolean;
  alreadySentForLastVisit: boolean;
}): string[] {
  const r: string[] = [];
  if (c.archived) r.push("このお客さまは無効になっています");
  if (!c.hasVisit) r.push("来店記録がありません");
  if (!c.lineUserId) r.push("LINE連携がまだです（来店記録のあとのQRを読み取ってもらってください）");
  else if (c.lineBlocked) r.push("お客さまがLINEをブロックしています");
  else if (!c.notifyConsentAt) r.push("お知らせの受け取りに同意していません");
  if (c.notifyOptOut) r.push("ご本人が配信を停止しています");
  if (c.hasUpcomingBooking) r.push("次回の予約が入っています");
  if (c.alreadySentForLastVisit) r.push("前回の来店に対する案内は送信済みです");
  return r;
}
