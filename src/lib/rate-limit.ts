import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * 回数制限。上限以内なら true。
 * DB が使えないときは止めずに通す（サービス全体を止めないため）。
 * key にメールアドレスやトークンを入れる場合はハッシュにする。
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("hit_rate_limit", { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

export const hashKey = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 24);

export const TOO_MANY = "操作が続いたため、しばらく時間をおいてからもう一度お試しください";
