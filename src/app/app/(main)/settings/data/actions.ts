"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireSalon } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export type DeletionState = { error?: string };

/** 退会（全データの削除）の依頼。7日後に削除する。その間は取り消せる */
export async function requestDeletion(_prev: DeletionState, fd: FormData): Promise<DeletionState> {
  const { salon, userId } = await requireSalon();
  if (String(fd.get("confirm") ?? "").trim() !== salon.name) return { error: "確認のため、サロン名を正確に入力してください" };
  if (salon.stripe_subscription_id && ["active", "trialing", "past_due"].includes(salon.subscription_status)) {
    return { error: "先に「プラン・お支払い」から解約してください（解約の手続き後に削除を依頼できます）" };
  }
  await createAdminClient().from("salons").update({ deletion_requested_at: new Date().toISOString() }).eq("id", salon.id);
  await audit({ salonId: salon.id, actorUserId: userId, action: "deletion_requested" });
  revalidatePath("/app/settings/data");
  redirect("/app/settings/data");
}

export async function cancelDeletion() {
  const { salon, userId } = await requireSalon();
  await createAdminClient().from("salons").update({ deletion_requested_at: null, deletion_notice_sent_at: null }).eq("id", salon.id);
  await audit({ salonId: salon.id, actorUserId: userId, action: "deletion_canceled" });
  revalidatePath("/app/settings/data");
}
