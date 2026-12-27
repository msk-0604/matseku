"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireSalon } from "@/lib/auth";
import { IMPORT_MAX_CHARS, validateImport, type ExistingCustomer, type ImportRow } from "@/lib/csv-import";
import { todayJst } from "@/lib/date";
import { isActiveStatus } from "@/lib/billing";

export type PreviewState = { rows?: ImportRow[]; fatal?: string; text?: string };
export type ImportResult = { ok?: boolean; error?: string; created?: number; skipped?: number; failed?: { line: number; message: string }[] };

async function loadExisting(supabase: Awaited<ReturnType<typeof requireSalon>>["supabase"]): Promise<ExistingCustomer[]> {
  const out: ExistingCustomer[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from("customers").select("name, name_kana, phone").range(from, from + 999);
    out.push(...((data ?? []) as ExistingCustomer[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** 取り込み前の確認（何も登録しない） */
export async function previewImport(text: string): Promise<PreviewState> {
  const { supabase } = await requireSalon();
  if (typeof text !== "string" || text.length > IMPORT_MAX_CHARS) return { fatal: "ファイルが大きすぎます（2MBまで）" };
  const r = validateImport(text, await loadExisting(supabase), todayJst());
  return { ...r, text };
}

/** 取り込み（確認と同じチェックをやり直し、問題のない行だけ登録する。重複は登録しない） */
export async function commitImport(text: string): Promise<ImportResult> {
  const { supabase, salon, userId } = await requireSalon();
  if (!isActiveStatus(salon.subscription_status, salon.beta_ends_at)) return { error: "読み取り専用のため取り込めません（プラン・お支払いをご確認ください）" };
  if (typeof text !== "string" || text.length > IMPORT_MAX_CHARS) return { error: "ファイルが大きすぎます（2MBまで）" };
  const { rows, fatal } = validateImport(text, await loadExisting(supabase), todayJst());
  if (fatal) return { error: fatal };

  const targets = rows.filter((r) => r.status === "ok" && r.data);
  const failed: { line: number; message: string }[] = [];
  let created = 0;

  // 50人ずつ登録。LINE の連携情報は入れない（来店時に QR で連携してもらう）
  for (let i = 0; i < targets.length; i += 50) {
    const chunk = targets.slice(i, i + 50);
    const { data, error } = await supabase
      .from("customers")
      .insert(
        chunk.map(({ data: d }) => ({
          name: d!.name,
          name_kana: d!.name_kana,
          phone: d!.phone,
          birthday: d!.birthday,
          memo: d!.memo,
          allergy_note: d!.sensitive_consent ? d!.allergy_note : null,
          patch_test_on: d!.sensitive_consent ? d!.patch_test_on : null,
          sensitive_consent: d!.sensitive_consent,
          repair_days: d!.repair_days,
        })),
      )
      .select("id");
    if (error || !data) {
      for (const r of chunk) failed.push({ line: r.line, message: `登録できませんでした（${error?.message ?? "不明なエラー"}）` });
      continue;
    }
    created += data.length;
    // 最終来店日があれば、来店記録を1件つくる（金額なし。リペアの目安・来なくなった一覧に使う）
    const visits = chunk
      .map((r, j) => ({ r, id: data[j]?.id as string | undefined }))
      .filter(({ r, id }) => id && r.data!.last_visited_on)
      .map(({ r, id }) => ({ customer_id: id!, visited_at: r.data!.last_visited_on!, note: "CSVから取り込んだ最終来店日" }));
    if (visits.length) {
      const { error: vErr } = await supabase.from("visits").insert(visits);
      if (vErr) failed.push({ line: chunk[0].line, message: `最終来店日を登録できませんでした（${vErr.message}）` });
    }
  }

  await audit({ salonId: salon.id, actorUserId: userId, action: "customers_imported", detail: { created, skipped: rows.length - targets.length } });
  await supabase.from("events").insert({ salon_id: salon.id, type: "customers_imported", props: { created } });
  revalidatePath("/app/customers");
  return { ok: true, created, skipped: rows.length - targets.length, failed };
}
