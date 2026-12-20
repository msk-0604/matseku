import type { Instrumentation } from "next";

/** サーバーで起きたエラーを記録し、運営者に即時通知する（1時間に1回まで） */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { recordSystemError } = await import("@/lib/alert");
    const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest?: string }).digest) : "";
    // URL のクエリ（予約URLのトークンなど）は記録しない
    const path = request.path.split("?")[0].replace(/\/r\/[^/]+/, "/r/<token>");
    await recordSystemError(`${context.routerKind}:${path}`, `${err instanceof Error ? err.message : String(err)}${digest ? ` (digest ${digest})` : ""}`);
  } catch (e) {
    console.error("[onRequestError]", e);
  }
};
