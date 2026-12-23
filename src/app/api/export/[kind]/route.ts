import { NextResponse, type NextRequest } from "next/server";
import { requireSalon } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { summarizeLash } from "@/lib/lash";
import { channelShort } from "@/lib/booking";
import type { LashDesign } from "@/lib/types";

/**
 * データの書き出し（CSV）。ログイン中のサロンのデータだけ（RLS）。読み取り専用でも書き出せる。
 * /api/export/customers ・ /api/export/visits ・ /api/export/bookings
 */
export async function GET(_req: NextRequest, { params }: RouteContext<"/api/export/[kind]">) {
  const { kind } = await params;
  const { supabase, salon, userId } = await requireSalon();
  let csv: string;

  if (kind === "customers") {
    const { data } = await supabase
      .from("customer_overview")
      .select("name, name_kana, phone, birthday, memo, allergy_note, patch_test_on, sensitive_consent, line_user_id, notify_opt_out, repair_days, last_visited_at, visit_count, total_spent, archived_at, created_at")
      .order("name_kana")
      .limit(50000);
    csv = toCsv(
      ["お名前", "ふりがな", "電話番号", "誕生日", "メモ", "アレルギー・注意事項", "パッチテスト日", "要配慮情報の同意", "LINE連携", "案内しない", "リペア周期（日）", "最終来店日", "来店回数", "累計金額", "無効", "登録日"],
      (data ?? []).map((c) => [c.name, c.name_kana, c.phone, c.birthday, c.memo, c.allergy_note, c.patch_test_on, c.sensitive_consent ? "あり" : "", c.line_user_id ? "済" : "", c.notify_opt_out ? "はい" : "", c.repair_days, c.last_visited_at, c.visit_count, c.total_spent, c.archived_at ? "無効" : "", c.created_at?.slice(0, 10)]),
    );
  } else if (kind === "visits") {
    const { data } = await supabase
      .from("visits")
      .select("visited_at, menu, price, products, note, lash_design, next_repair_days, customers(name, name_kana), staff(name)")
      .order("visited_at")
      .limit(100000);
    csv = toCsv(
      ["来店日", "お名前", "ふりがな", "メニュー", "金額", "担当", "マツエク設計", "申し送り", "使用商材", "次回までの日数", "メモ"],
      (data ?? []).map((v) => {
        const c = v.customers as unknown as { name: string; name_kana: string } | null;
        const d = (v.lash_design ?? {}) as LashDesign;
        return [v.visited_at, c?.name, c?.name_kana, v.menu, v.price, (v.staff as unknown as { name: string } | null)?.name, summarizeLash(d), d.next_note, v.products, v.next_repair_days, v.note];
      }),
    );
  } else if (kind === "bookings") {
    const { data } = await supabase
      .from("bookings")
      .select("starts_at, ends_at, status, source, channel, note, customers(name), menus(name), staff(name)")
      .order("starts_at")
      .limit(100000);
    csv = toCsv(
      ["開始", "終了", "状態", "受付", "案内から", "お名前", "メニュー", "担当", "メモ"],
      (data ?? []).map((b) => [b.starts_at, b.ends_at, b.status, channelShort(b.channel), b.source === "reminder" ? "はい" : "", (b.customers as unknown as { name: string } | null)?.name, (b.menus as unknown as { name: string } | null)?.name, (b.staff as unknown as { name: string } | null)?.name, b.note]),
    );
  } else {
    return new NextResponse("not found", { status: 404 });
  }

  await audit({ salonId: salon.id, actorUserId: userId, action: "data_exported", detail: { kind } });
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="repaircall-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
