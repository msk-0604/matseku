import { addDays } from "./date";

/*
 * サロンの月次の数字（純粋な計算。データの取得は呼び出し側）
 * 用語と計算方法は画面にも表示する。測れない数字は null（画面では「—」）。
 */

export type VisitRow = { customer_id: string; visited_at: string; price: number | null; booking_id: string | null };
export type BookingRow = { id: string; source: string; status: string; created_at: string; customer_id?: string; menu_price?: number | null };
export type ReminderRow = { status: string; sent_at: string | null };

export type MonthlyReport = {
  month: string;
  visits: number; // 来店件数
  customers: number; // 来店人数（重複なし）
  sales: number; // 施術売上（来店記録の金額の合計）
  newCustomers: number; // その月が初来店の人数
  repeaters: number; // それ以外の来店人数
  newReturnRate: { returned: number; base: number } | null; // 前月の新規のうち、初来店から45日以内に再来店した割合
  remindersSent: number;
  remindersFailed: number;
  reminderBookings: number; // 案内からの予約（その月に入った予約。取り消し除く）
  reminderBookingCustomers: number; // 上の予約の人数（重複なし）
  reminderBookingSales: number; // 上の予約のメニュー料金の合計（予約時点の見込み。来店売上とは別）
  reminderVisitCustomers: number; // 案内からの予約で実際に来店した人数（重複なし）
  reminderVisits: number; // 案内からの予約で来店した件数（その月の来店）
  reminderSales: number; // 上の来店の施術売上
  conversion: { booked: number; sent: number } | null; // 案内→予約の転換率（その月）
  fee: number; // その月の利用料金（年額プランは12で割った額）
  roiMultiple: number | null; // 案内経由の施術売上 ÷ 利用料金
};

/** 1か月あたりの利用料金（年額プランは 74,800円 ÷ 12） */
export const YEARLY_FEE_PER_MONTH = Math.round(74800 / 12);
export function monthlyFeeFor(plan: string | null | undefined): number {
  return plan === "yearly" ? YEARLY_FEE_PER_MONTH : MONTHLY_FEE;
}

export const MONTHLY_FEE = 7480;
const RETURN_WINDOW_DAYS = 45;

const monthOf = (ymd: string) => ymd.slice(0, 7);
/** ISO日時 → 日本時間の YYYY-MM（日時がなければ空文字） */
const jstMonthOfIso = (iso: string | null | undefined) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(t) ? "" : new Date(t + 9 * 3600_000).toISOString().slice(0, 7);
};

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/**
 * @param allVisits サロンの全来店記録（初来店の判定に使う）
 * @param bookings  サロンの予約（案内からの予約の判定に使う）
 */
export function computeMonthlyReport(input: {
  month: string;
  today: string;
  allVisits: VisitRow[];
  bookings: BookingRow[];
  reminders: ReminderRow[];
  fee?: number;
}): MonthlyReport {
  const fee = input.fee ?? MONTHLY_FEE;
  const { month, today, allVisits } = input;

  // お客さまごとの来店日（古い順）
  const byCustomer = new Map<string, string[]>();
  for (const v of allVisits) byCustomer.set(v.customer_id, [...(byCustomer.get(v.customer_id) ?? []), v.visited_at]);
  for (const list of byCustomer.values()) list.sort();
  const firstVisit = new Map([...byCustomer.entries()].map(([c, l]) => [c, l[0]]));

  const inMonth = allVisits.filter((v) => monthOf(v.visited_at) === month);
  const customers = new Set(inMonth.map((v) => v.customer_id));
  const newCustomers = [...customers].filter((c) => monthOf(firstVisit.get(c)!) === month).length;

  // 前月の新規が、初来店から45日以内に再来店したか（45日たっていない人は分母に入れない）
  const prev = shiftMonth(month, -1);
  const prevNew = [...firstVisit.entries()].filter(([, d]) => monthOf(d) === prev);
  const matured = prevNew.filter(([, d]) => addDays(d, RETURN_WINDOW_DAYS) <= today);
  const returned = matured.filter(([c, d]) => (byCustomer.get(c) ?? []).some((x) => x > d && x <= addDays(d, RETURN_WINDOW_DAYS))).length;

  const reminderBookingIds = new Set(input.bookings.filter((b) => b.source === "reminder").map((b) => b.id));
  const reminderVisits = inMonth.filter((v) => v.booking_id && reminderBookingIds.has(v.booking_id));
  const reminderSales = reminderVisits.reduce((s, v) => s + (v.price ?? 0), 0);
  const reminderBookingList = input.bookings.filter((b) => b.source === "reminder" && b.status !== "canceled" && jstMonthOfIso(b.created_at) === month);
  const reminderBookings = reminderBookingList.length;

  const sentInMonth = input.reminders.filter((r) => r.sent_at && jstMonthOfIso(r.sent_at) === month);
  const remindersSent = sentInMonth.filter((r) => r.status === "sent").length;
  const remindersFailed = input.reminders.filter((r) => r.status === "failed" && r.sent_at && jstMonthOfIso(r.sent_at) === month).length;

  return {
    month,
    visits: inMonth.length,
    customers: customers.size,
    sales: inMonth.reduce((s, v) => s + (v.price ?? 0), 0),
    newCustomers,
    repeaters: customers.size - newCustomers,
    newReturnRate: matured.length ? { returned, base: matured.length } : null,
    remindersSent,
    remindersFailed,
    reminderBookings,
    reminderBookingCustomers: new Set(reminderBookingList.map((b) => b.customer_id ?? b.id)).size,
    reminderBookingSales: reminderBookingList.reduce((s, b) => s + (b.menu_price ?? 0), 0),
    reminderVisitCustomers: new Set(reminderVisits.map((v) => v.customer_id)).size,
    reminderVisits: reminderVisits.length,
    reminderSales,
    conversion: remindersSent ? { booked: reminderBookings, sent: remindersSent } : null,
    fee,
    roiMultiple: reminderSales > 0 ? Math.round((reminderSales / fee) * 10) / 10 : null,
  };
}

/** 前月比（%）。前月が0なら null */
export function changeRate(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}
