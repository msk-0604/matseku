"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { FEEDBACK_STATUS } from "@/lib/feedback";
import { createAdminClient } from "@/lib/supabase/admin";

export async function updateFeedback(id: string, fd: FormData) {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) return;
  const status = String(fd.get("status") ?? "");
  if (!FEEDBACK_STATUS.some(([k]) => k === status)) return;
  const note = String(fd.get("admin_note") ?? "").trim().slice(0, 2000) || null;
  await createAdminClient().from("feedback").update({ status, admin_note: note, updated_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/admin/feedback");
}
