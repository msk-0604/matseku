import { describe, expect, it } from "vitest";
import { diagnoseLine, explainWebhookTest, type DiagnosisInput } from "@/lib/line-diagnosis";

const URL_ = "https://example.com/api/line/webhook/s1";
const base: DiagnosisInput = {
  hasCredentials: true,
  bot: { displayName: "テストサロン", basicId: "@abc" },
  expectedWebhook: URL_,
  webhook: { endpoint: URL_, active: true },
  webhookTest: { success: true },
  responseVerifiedAt: "2026-12-01T00:00:00Z",
  testSentAt: "2026-12-01T00:00:00Z",
  quota: { used: 10, cap: 190 },
};
const byKey = (input: DiagnosisInput) => Object.fromEntries(diagnoseLine(input).map((c) => [c.key, c]));

describe("LINE接続の状態チェック", () => {
  it("すべて正常ならすべてOK", () => {
    expect(diagnoseLine(base).every((c) => c.status === "ok")).toBe(true);
  });
  it("未接続なら、トークンの項目だけ（未設定）", () => {
    const r = diagnoseLine({ ...base, hasCredentials: false });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: "token", status: "todo" });
  });
  it("トークンが無効なら要対応で、ほかは確認しない", () => {
    const r = diagnoseLine({ ...base, bot: null });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: "token", status: "ng" });
    expect(r[0].fix).toContain("再発行");
  });
  it("別のWebhook URLなら要対応で、登録し直せる", () => {
    const r = byKey({ ...base, webhook: { endpoint: "https://other.example/hook", active: true } });
    expect(r.webhook_url).toMatchObject({ status: "ng", canRepair: true });
  });
  it("Webhookの利用がオフなら要対応", () => {
    expect(byKey({ ...base, webhook: { endpoint: URL_, active: false } }).webhook_active.status).toBe("ng");
  });
  it("シークレット違い（401）は登録し直しでは直らない", () => {
    const r = byKey({ ...base, webhookTest: { success: false, statusCode: 401 } });
    expect(r.secret).toMatchObject({ status: "ng", canRepair: false });
    expect(r.secret.fix).toContain("Channel secret");
  });
  it("応答設定・テスト配信が未完了なら未設定", () => {
    const r = byKey({ ...base, responseVerifiedAt: null, testSentAt: null });
    expect(r.response.status).toBe("todo");
    expect(r.test_send.status).toBe("todo");
  });
  it("送信数：8割で注意、上限で要対応", () => {
    expect(byKey({ ...base, quota: { used: 152, cap: 190 } }).quota.status).toBe("warn");
    expect(byKey({ ...base, quota: { used: 190, cap: 190 } }).quota.status).toBe("ng");
  });
  it("失敗理由を日本語にする", () => {
    expect(explainWebhookTest({ statusCode: 404 }).detail).toContain("見つかりません");
    expect(explainWebhookTest({ reason: "Request timeout" }).detail).toContain("時間切れ");
    expect(explainWebhookTest({ statusCode: 500 }).detail).toContain("500");
  });
});
