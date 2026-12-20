"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { FEEDBACK_CATEGORIES } from "@/lib/feedback";

export type FeedbackState = { ok?: boolean; error?: string; message?: string };

const schema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES.map(([k]) => k) as [string, ...string[]], { message: "種類を選んでください" }),
  body: z.string().trim().min(1, "内容を入力してください").max(4000, "4000文字以内にしてください"),
  satisfaction: z.union([z.coerce.number().int().min(1).max(5), z.literal("").transform(() => null)]),
  continue_intent: z.enum(["yes", "maybe", "no", ""]).transform((v) => (v === "" ? null : v)),
  referral_intent: z.enum(["yes", "maybe", "no", ""]).transform((v) => (v === "" ? null : v)),
});

export async function sendFeedback(_prev: FeedbackState, fd: FormData): Promise<FeedbackState> {
  const { supabase, salon } = await requireSalon();
  const parsed = schema.safeParse({
    category: fd.get("category"),
    body: String(fd.get("body") ?? ""),
    satisfaction: String(fd.get("satisfaction") ?? ""),
    continue_intent: String(fd.get("continue_intent") ?? ""),
    referral_intent: String(fd.get("referral_intent") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };

  // 連続送信の防止（1分に3件まで）
  const { count } = await supabase
    .from("feedback")
    .select("id", { count: "exact", head: true })
    .gte("created_at", new Date(Date.now() - 60_000).toISOString());
  if ((count ?? 0) >= 3) return { error: "少し時間をおいてから送ってください" };

  const { error } = await supabase.from("feedback").insert({ ...parsed.data, page: String(fd.get("page") ?? "").slice(0, 200) || null });
  if (error) return { error: `送れませんでした（${error.message}）` };
  await supabase.from("events").insert({ salon_id: salon.id, type: "feedback_sent", props: { category: parsed.data.category } });
  revalidatePath("/app/feedback");
  return { ok: true, message: "送信しました。ありがとうございます！対応状況はこの画面の下で確認できます。" };
}
