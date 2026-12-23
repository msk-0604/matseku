"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSalon } from "@/lib/auth";
import { FEEDBACK_CATEGORIES } from "@/lib/feedback";
import { sendEmail, simpleEmail } from "@/lib/email";
import { getBaseUrl } from "@/lib/url";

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
  await notifyOperator(salon.name, parsed.data);
  revalidatePath("/app/feedback");
  return { ok: true, message: "送信しました。ありがとうございます！対応状況はこの画面の下で確認できます。" };
}

const INTENT = { yes: "はい", maybe: "迷っている", no: "いいえ" } as const;

/** 運営者にすぐメールで知らせる（日次メールを待たない）。失敗しても送信自体は成功扱い */
async function notifyOperator(
  salonName: string,
  f: { category: string; body: string; satisfaction: number | null; continue_intent: string | null; referral_intent: string | null },
) {
  const to = process.env.ADMIN_REPORT_EMAIL;
  if (!to) return;
  try {
    const label = FEEDBACK_CATEGORIES.find(([k]) => k === f.category)?.[1] ?? f.category;
    const intent = (v: string | null) => (v ? INTENT[v as keyof typeof INTENT] : "未回答");
    const { html, text } = simpleEmail(
      [
        `店舗：${salonName}`,
        `種類：${label}`,
        `満足度：${f.satisfaction ?? "未回答"} ／ 月額でも続けたい：${intent(f.continue_intent)} ／ 紹介したい：${intent(f.referral_intent)}`,
        f.body,
      ],
      { label: "管理画面で見る", url: `${await getBaseUrl()}/admin/feedback` },
    );
    await sendEmail({ to, subject: `【リペアコール】フィードバック：${salonName}（${label}）`, html, text });
  } catch (e) {
    console.error("[feedback] 通知の送信に失敗", e);
  }
}
