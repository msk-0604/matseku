/**
 * Supabase のURLを整える。Data API の画面からコピーすると末尾に /rest/v1/ が付くので取り除く
 * （付いたままだと /rest/v1/auth/v1/token のようになり、ログインできない）
 */
export function normalizeSupabaseUrl(v: string): string {
  return v.trim().replace(/\/+$/, "").replace(/\/(rest|auth|storage)\/v1$/, "").replace(/\/+$/, "");
}

export function supabaseUrl(): string {
  const v = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!v) throw new Error("NEXT_PUBLIC_SUPABASE_URL が設定されていません");
  return normalizeSupabaseUrl(v);
}

export function supabaseAnonKey(): string {
  const v = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!v) throw new Error("NEXT_PUBLIC_SUPABASE_ANON_KEY が設定されていません");
  return v;
}
