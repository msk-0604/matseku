"use server";

import { audit } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export type PlatformState = { ok?: boolean; error?: string; message?: string };

export async function savePlatformSettings(_prev: PlatformState, fd: FormData): Promise<PlatformState> {
  await requireAdmin();
  const trial = Number(fd.get("trial_days"));
  const target = Number(fd.get("target_salons"));
  if (!Number.isInteger(trial) || trial < 0 || trial > 90) return { error: "無料体験は0〜90日で入力してください" };
  if (!Number.isInteger(target) || target < 0) return { error: "目標店舗数を入力してください" };
  const { error } = await createAdminClient()
    .from("platform_settings")
    .update({
      referral_enabled: fd.get("referral_enabled") === "on",
      referee_discount_enabled: fd.get("referee_discount_enabled") === "on",
      trial_days: trial,
      target_salons: target,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (error) return { error: error.message };
  await audit({ salonId: null, actorKind: "admin", action: "platform_settings_updated" });
  revalidatePath("/admin");
  return { ok: true, message: "保存しました" };
}
