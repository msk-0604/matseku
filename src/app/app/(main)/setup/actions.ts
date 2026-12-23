"use server";

import { revalidatePath } from "next/cache";
import { requireSalon } from "@/lib/auth";
import { decrypt } from "@/lib/crypto";
import { addDays, jstMonth, todayJst } from "@/lib/date";
import { getMessageQuota, pushMessage } from "@/lib/line";
import { pushBudget } from "@/lib/push-limit";
import { reminderFlex, renderTemplate } from "@/lib/reminder";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { generateSlotsFromHours } from "../slots/actions";

export type WizardState = { ok?: boolean; error?: string; message?: string };

/** おすすめのメニューをまとめて登録（あとで自由に変更できる） */
export async function addRecommendedMenus(): Promise<WizardState> {
  const { supabase } = await requireSalon();
  const { count } = await supabase.from("menus").select("id", { count: "exact", head: true });
  if (count) return { ok: true, message: "メニューは登録済みです" };
  const { error } = await supabase.from("menus").insert([
    { name: "付け放題", duration_min: 90, price: 6600, repair_days: 21, sort_order: 0 },
    { name: "ボリュームラッシュ", duration_min: 120, price: 8800, repair_days: 28, sort_order: 1 },
    { name: "ラッシュリフト", duration_min: 60, price: 5500, repair_days: 35, sort_order: 2 },
  ]);
  if (error) return { error: `登録できませんでした（${error.message}）` };
  revalidatePath("/app/setup");
  return { ok: true, message: "3つのメニューを登録しました。料金や時間は「設定 → 施術メニュー」で変えられます" };
}

/** よくある営業時間（火曜定休・10:00〜19:00・休憩13:00〜14:00）をまとめて登録 */
export async function applyHoursTemplate(): Promise<WizardState> {
  const { supabase, salon } = await requireSalon();
  const rows = [0, 1, 3, 4, 5, 6].map((weekday) => ({
    salon_id: salon.id,
    weekday,
    opens_at: "10:00",
    closes_at: "19:00",
    break_start: "13:00",
    break_end: "14:00",
  }));
  const { error } = await supabase.from("business_hours").upsert(rows, { onConflict: "salon_id,weekday" });
  if (error) return { error: `登録できませんでした（${error.message}）` };
  await supabase.from("business_hours").delete().eq("weekday", 2);
  revalidatePath("/app/setup");
  return { ok: true, message: "営業時間を登録しました。曜日や時間は「設定 → 営業時間・休業日」で変えられます" };
}

/** 営業時間から4週間分の空き枠を作る */
export async function quickGenerateSlots(): Promise<WizardState> {
  const { supabase } = await requireSalon();
  const { data: menu } = await supabase.from("menus").select("duration_min").eq("is_active", true).order("sort_order").limit(1).maybeSingle();
  const fd = new FormData();
  fd.set("weeks", "4");
  fd.set("duration", String(menu?.duration_min ?? 90));
  const res = await generateSlotsFromHours({}, fd);
  revalidatePath("/app/setup");
  return res;
}

/**
 * テスト配信：リペア案内の見本を、オーナー本人のLINE（確認コードを送ったLINE）に1通送る。
 * 月の送信数を1通使う。上限に達している場合は送らない。
 */
export async function sendTestReminder(): Promise<WizardState> {
  const { salon } = await requireSalon();
  const admin = createAdminClient();
  const { data: row } = await admin.from("salons").select("line_access_token, owner_line_user_id, reminder_template, monthly_push_limit").eq("id", salon.id).single();
  if (!row?.line_access_token) return { error: "先にLINE公式アカウントを接続してください" };
  if (!row.owner_line_user_id) return { error: "先に、ご自身のLINEから確認コードを送ってください（手順2）" };

  const token = decrypt(row.line_access_token);
  const month = jstMonth();
  const [{ data: usage }, quota] = await Promise.all([
    admin.from("line_usage").select("push_count").eq("salon_id", salon.id).eq("month", month).maybeSingle(),
    getMessageQuota(token),
  ]);
  const budget = pushBudget({ limit: row.monthly_push_limit, ourCount: usage?.push_count ?? 0, lineUsed: quota.used, lineQuota: quota.quota });
  if (budget.remaining <= 0) return { error: "今月の送信上限に達しているため、テスト配信できません" };

  const visitedAt = addDays(todayJst(), -21);
  const message = reminderFlex({
    salonName: salon.name,
    visitedAt,
    // 見本なので、予約ページはオーナー自身ではなく説明用（押しても予約は入らない）
    bookUrl: `${await getBaseUrl()}/app/setup?test=1`,
    text: `【テスト配信】${renderTemplate(row.reminder_template, { name: "山田 花子", salonName: salon.name, visitedAt, days: 21 })}`,
  });
  const res = await pushMessage(token, row.owner_line_user_id, [message], crypto.randomUUID());
  if (!res.ok) {
    const reason =
      res.status === 401 ? "チャネルアクセストークンが無効です。LINE接続をやり直してください"
      : res.status === 400 ? "ご自身のLINEが公式アカウントを友だち追加しているか確認してください"
      : res.status === 429 ? "LINEの送信上限に達しています"
      : `LINEに送れませんでした（HTTP ${res.status}）`;
    return { error: reason };
  }
  await admin.rpc("increment_line_usage", { p_salon_id: salon.id, p_month: month });
  await admin.from("salons").update({ test_sent_at: new Date().toISOString() }).eq("id", salon.id);
  await admin.from("events").insert({ salon_id: salon.id, type: "test_reminder_sent", props: {} });
  revalidatePath("/app/setup");
  return { ok: true, message: "ご自身のLINEにテスト配信を送りました。届いた見た目を確認してください" };
}

