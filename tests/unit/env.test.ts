import { describe, expect, it } from "vitest";
import { normalizeSupabaseUrl } from "@/lib/env";

describe("Supabase のURL", () => {
  it("Data API の画面からコピーした /rest/v1/ 付きのURLでも動く", () => {
    const base = "https://abc.supabase.co";
    expect(normalizeSupabaseUrl(base)).toBe(base);
    expect(normalizeSupabaseUrl(`${base}/`)).toBe(base);
    expect(normalizeSupabaseUrl(`${base}/rest/v1/`)).toBe(base);
    expect(normalizeSupabaseUrl(`${base}/rest/v1`)).toBe(base);
    expect(normalizeSupabaseUrl(` ${base}/auth/v1 `)).toBe(base);
  });
});
