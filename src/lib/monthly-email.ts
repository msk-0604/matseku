import "server-only";
import { isActiveStatus } from "@/lib/billing";
import { jstMonth, todayJst } from "@/lib/date";
import { sendEmail, simpleEmail } from "@/lib/email";
import { computeMonthlyReport, shiftMonth, type BookingRow, type ReminderRow, type VisitRow } from "@/lib/salon-report";
import type { createAdminClient } from "@/lib/supabase/admin";
import { yen } from "@/lib/text";

type Admin = ReturnType<typeof createAdminClient>;

/** 毎月1日に、前月の成果レポートを各サロンにメールで送る（月1回だけ。日次処理から呼ぶ） */
export async function sendMonthlyReports(admin: Admin, baseUrl: string): Promise<number> {
  const today = todayJst();
  if (today.slice(8, 10) !== "01") return 0;
  const month = shiftMonth(jstMonth(), -1);
  const [y, m] = month.split("-");
  let sent = 0;

  const { data: salons } = await admin.from("salons").select("id, name, owner_user_id, subscription_status, beta_ends_at").limit(5000);
  for (const s of salons ?? []) {
    if (!isActiveStatus(s.subscription_status, s.beta_ends_at)) continue;
    const { count: already } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("salon_id", s.id)
      .eq("type", "monthly_report_sent")
      .eq("props->>month", month);
    if (already) continue;

    const [{ data: visits }, { data: bookings }, { data: reminders }] = await Promise.all([
      admin.from("visits").select("customer_id, visited_at, price, booking_id").eq("salon_id", s.id).limit(50000),
      admin.from("bookings").select("id, source, status, created_at").eq("salon_id", s.id).limit(50000),
      admin.from("reminders").select("status, sent_at").eq("salon_id", s.id).not("sent_at", "is", null).limit(50000),
    ]);
    const r = computeMonthlyReport({
      month,
      today,
      allVisits: (visits ?? []) as VisitRow[],
      bookings: (bookings ?? []) as BookingRow[],
      reminders: (reminders ?? []) as ReminderRow[],
    });
    await admin.from("events").insert({ salon_id: s.id, type: "monthly_report_sent", props: { month } });
    const { data: owner } = await admin.auth.admin.getUserById(s.owner_user_id);
    if (!owner.user?.email) continue;

    const { html, text } = simpleEmail(
      [
        `${s.name} さま`,
        `${y}年${Number(m)}月の成果レポートです。`,
        [
          `・案内経由の施術売上：${yen(r.reminderSales)}（来店 ${r.reminderVisits}件）`,
          `・リペア案内の送信：${r.remindersSent}通 → 予約 ${r.reminderBookings}件`,
          `・お店全体の施術売上：${yen(r.sales)}（来店 ${r.customers}人／新規 ${r.newCustomers}人）`,
        ].join("\n"),
        "※「案内経由」は案内から14日以内に入った予約の来店です。案内がなくても来店していた可能性があります。",
      ],
      { label: "レポートを開く", url: `${baseUrl}/app/report?month=${month}` },
    );
    await sendEmail({ to: owner.user.email, subject: `【リペアコール】${Number(m)}月の成果レポート`, html, text });
    sent++;
  }
  return sent;
}
