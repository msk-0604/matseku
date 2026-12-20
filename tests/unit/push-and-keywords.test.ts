import { describe, expect, it } from "vitest";
import { pushBudget } from "@/lib/push-limit";
import { detectIntent } from "@/lib/keywords";

describe("月間の送信上限", () => {
  it("初期値190通、リペアコールの送信数で判定", () => {
    expect(pushBudget({ limit: 190, ourCount: 100, lineUsed: null, lineQuota: null })).toMatchObject({ remaining: 90, nearLimit: false });
    expect(pushBudget({ limit: 190, ourCount: 190, lineUsed: null, lineQuota: null }).remaining).toBe(0);
  });
  it("LINE側の利用数（ほかの配信を含む）が多ければそちらで判定", () => {
    expect(pushBudget({ limit: 190, ourCount: 50, lineUsed: 180, lineQuota: 200 })).toMatchObject({ used: 180, remaining: 10, nearLimit: true });
  });
  it("LINEの上限が店舗の設定より小さければLINEの上限まで", () => {
    expect(pushBudget({ limit: 4900, ourCount: 0, lineUsed: 0, lineQuota: 200 }).cap).toBe(200);
  });
  it("8割で事前通知", () => {
    expect(pushBudget({ limit: 190, ourCount: 152, lineUsed: null, lineQuota: null }).nearLimit).toBe(true);
    expect(pushBudget({ limit: 190, ourCount: 151, lineUsed: null, lineQuota: null }).nearLimit).toBe(false);
  });
});

describe("トークの文の意図", () => {
  it("配信停止・再開・予約", () => {
    expect(detectIntent("配信停止")).toBe("opt_out");
    expect(detectIntent("お知らせを停止")).toBe("opt_out");
    expect(detectIntent("ストップ")).toBe("opt_out");
    expect(detectIntent("配信再開")).toBe("opt_in");
    expect(detectIntent("予約したいです")).toBe("book");
    expect(detectIntent("明日の予約時間を変更したいのですがよろしいでしょうか")).toBeNull(); // 長文はサロンがチャットで対応
    expect(detectIntent("ありがとうございました")).toBeNull();
  });
});
