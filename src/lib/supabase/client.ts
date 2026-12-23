"use client";
import { createBrowserClient } from "@supabase/ssr";
import { normalizeSupabaseUrl } from "@/lib/env";

/** ブラウザ用（写真のアップロードに使う）。RLS が効く */
export function createClient() {
  return createBrowserClient(
    normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL!),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
