import "server-only";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

/** 接続元のIP（Vercel の転送ヘッダーから） */
export async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
  } catch {
    return "unknown";
  }
}

/** 監査ログを残す（失敗しても本来の処理は止めない）。お客さまの個人情報は detail に入れないこと */
export async function audit(entry: {
  salonId: string | null;
  actorUserId?: string | null;
  actorKind?: "salon" | "admin" | "system" | "customer";
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
}) {
  try {
    await createAdminClient().from("audit_logs").insert({
      salon_id: entry.salonId,
      actor_user_id: entry.actorUserId ?? null,
      actor_kind: entry.actorKind ?? "salon",
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_id: entry.targetId ?? null,
      detail: entry.detail ?? {},
      ip: entry.actorKind === "system" ? null : await clientIp(),
    });
  } catch (e) {
    console.error("[audit]", e);
  }
}
