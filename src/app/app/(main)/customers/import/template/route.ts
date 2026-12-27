import { NextResponse } from "next/server";
import { requireSalon } from "@/lib/auth";
import { IMPORT_COLUMNS, TEMPLATE_EXAMPLE } from "@/lib/csv-import";
import { toCsv } from "@/lib/csv";

/** 取り込み用のテンプレート（見出し＋見本1行） */
export async function GET() {
  await requireSalon();
  const csv = toCsv([...IMPORT_COLUMNS], [TEMPLATE_EXAMPLE]);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="customers-template.csv"; filename*=UTF-8''${encodeURIComponent("顧客取り込みテンプレート.csv")}`,
    },
  });
}
