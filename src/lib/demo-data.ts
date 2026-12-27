/*
 * デモ体験用の架空データ。DB・LINE・決済には一切つながない（画面の中だけで使う）。
 * 名前はすべて架空。日付は「今日」からの相対で作る。
 */
import { addDays } from "./date";

export type DemoVisit = { date: string; menu: string; price: number; design: string; note: string };
export type DemoCustomer = {
  id: string;
  name: string;
  kana: string;
  line: "linked" | "none" | "optout";
  allergy: string | null;
  repairDays: number;
  visits: DemoVisit[];
  booking: string | null; // 次回予約の日時（ISOではなく表示用）
};
export type DemoBooking = { customerId: string; date: string; time: string; menu: string; channel: "LINE" | "電話" | "ホットペッパー"; fromReminder: boolean };

const MENUS = [
  { name: "付け放題", price: 6600 },
  { name: "ボリュームラッシュ 400本", price: 8800 },
  { name: "ラッシュリフト", price: 5500 },
];

const PEOPLE: [string, string, DemoCustomer["line"], string | null, number][] = [
  ["青木 美咲", "あおき みさき", "linked", null, 21],
  ["石川 由衣", "いしかわ ゆい", "linked", "グルーで目元が赤くなったことあり（低刺激グルー使用）", 21],
  ["上田 奈々", "うえだ なな", "linked", null, 28],
  ["岡本 さくら", "おかもと さくら", "none", null, 21],
  ["木村 彩", "きむら あや", "linked", null, 21],
  ["小林 真由", "こばやし まゆ", "optout", null, 24],
  ["佐々木 優花", "ささき ゆうか", "linked", null, 21],
  ["高橋 莉子", "たかはし りこ", "linked", "コンタクト使用", 21],
  ["中村 明日香", "なかむら あすか", "none", null, 30],
  ["松本 千尋", "まつもと ちひろ", "linked", null, 21],
];

// 最終来店が何日前か（リペア時期・来なくなった人が混ざるように）
const LAST_VISIT_AGO = [22, 8, 30, 50, 21, 15, 3, 64, 12, 19];

export function demoData(today: string) {
  const customers: DemoCustomer[] = PEOPLE.map(([name, kana, line, allergy, repairDays], i) => {
    const last = addDays(today, -LAST_VISIT_AGO[i]);
    const visits: DemoVisit[] = [0, 1, 2].slice(0, 1 + (i % 3)).map((k) => {
      const m = MENUS[(i + k) % MENUS.length];
      return {
        date: addDays(last, -k * repairDays),
        menu: m.name,
        price: m.price,
        design: m.name === "ラッシュリフト" ? "Lカール・ロッドM" : `目頭9mm／中央11mm／目尻12mm・Cカール・0.15mm・${120 + i * 5}本・ブラウン`,
        note: k === 0 ? ["次回は目尻を1mm長めに", "持ちがよい", "左目が少し下向き", "次回ボリューム希望"][i % 4] : "",
      };
    });
    return { id: `c${i + 1}`, name, kana, line, allergy, repairDays, visits, booking: null };
  });

  const bookings: DemoBooking[] = [
    { customerId: "c1", date: today, time: "11:00", menu: "付け放題", channel: "LINE", fromReminder: true },
    { customerId: "c5", date: today, time: "14:30", menu: "ボリュームラッシュ 400本", channel: "LINE", fromReminder: true },
    { customerId: "c4", date: addDays(today, 1), time: "10:00", menu: "付け放題", channel: "ホットペッパー", fromReminder: false },
    { customerId: "c10", date: addDays(today, 3), time: "16:00", menu: "ラッシュリフト", channel: "電話", fromReminder: true },
  ];
  for (const b of bookings) {
    const c = customers.find((x) => x.id === b.customerId);
    if (c) c.booking = `${b.date} ${b.time}`;
  }

  const report = {
    pushCount: 46,
    pushLimit: 190,
    remindersSent: 38,
    reminderBookings: 14,
    reminderVisits: 12,
    reminderBookingSales: 98_600, // 案内からの予約の予定金額
    reminderSales: 84_700, // 実際の来店売上（来店記録の金額）
    fee: 7480,
    history: [
      { month: "7月", sales: 412_000, reminderSales: 0 },
      { month: "8月", sales: 438_000, reminderSales: 31_900 },
      { month: "9月", sales: 451_000, reminderSales: 52_800 },
      { month: "10月", sales: 466_000, reminderSales: 61_600 },
      { month: "11月", sales: 472_000, reminderSales: 77_000 },
      { month: "12月", sales: 489_000, reminderSales: 84_700 },
    ],
  };
  return { salonName: "Lash Salon デモ", customers, bookings, report, menus: MENUS };
}
