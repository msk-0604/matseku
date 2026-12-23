import { describe, expect, it } from "vitest";
import { digitsOnly, formatPhone, kanaRow, toHiragana } from "@/lib/text";
import { linkMessage, parseLinkCode } from "@/lib/link-token";
import { renderTemplate } from "@/lib/reminder";
import { addDays, daysBetween, jstToIso, mondayOf } from "@/lib/date";

describe("かな・電話番号", () => {
  it("カタカナ・半角カナをひらがなに", () => {
    expect(toHiragana("ヤマダ　ハナコ")).toBe("やまだ はなこ");
    expect(toHiragana("ﾔﾏﾀﾞ")).toBe("やまだ");
  });
  it("行見出し", () => {
    expect(kanaRow("あおき")).toBe("あ行");
    expect(kanaRow("ガトウ")).toBe("か行");
    expect(kanaRow("ABC")).toBe("その他");
  });
  it("電話番号", () => {
    expect(digitsOnly("０９０-１２３４-５６７８")).toBe("09012345678");
    expect(formatPhone("09012345678")).toBe("090-1234-5678");
  });
});

describe("LINE連携コード", () => {
  it("送られてきた文からコードを取り出す", () => {
    expect(parseLinkCode(linkMessage("ABC234"))).toBe("ABC234");
    expect(parseLinkCode("連携コード：abc234")).toBe("ABC234");
    expect(parseLinkCode("ABC234")).toBe("ABC234");
    expect(parseLinkCode("明日よろしくお願いします")).toBeNull();
    expect(parseLinkCode("ABC23O")).toBeNull(); // 紛らわしい文字（O）は使わない
  });
});

describe("案内文の差し込み", () => {
  it("名前・日数などを差し込む", () => {
    const t = renderTemplate("{名前}さま {経過日数}日 {サロン名} {前回来店日}", { name: "花子", salonName: "A", visitedAt: "2026-11-01", days: 21 });
    expect(t).toBe("花子さま 21日 A 2026年11月1日");
  });
  it("空なら初期の文面", () => {
    expect(renderTemplate("", { name: "花子", salonName: "A", visitedAt: "2026-11-01", days: 21 })).toContain("花子さま");
  });
});

describe("日付（日本時間）", () => {
  it("計算", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-01", "2026-12-22")).toBe(21);
    expect(mondayOf("2026-12-20")).toBe("2026-12-14"); // 日曜 → その週の月曜
    expect(jstToIso("2026-12-18", "10:00")).toBe("2026-12-18T01:00:00.000Z");
  });
});

describe("名前の敬称", async () => {
  const { stripHonorific } = await import("@/lib/text");
  const { renderTemplate } = await import("@/lib/reminder");
  it("末尾の さん・様・さま を取り除く", () => {
    expect(stripHonorific("テストさん")).toBe("テスト");
    expect(stripHonorific("山田 花子 様")).toBe("山田 花子");
    expect(stripHonorific("山田花子さま")).toBe("山田花子");
    expect(stripHonorific("山田 花子")).toBe("山田 花子");
    expect(stripHonorific("さん")).toBe("さん"); // 空になるなら元のまま
  });
  it("案内文が「さんさま」にならない", () => {
    expect(renderTemplate("{名前}さま", { name: "テストさん", salonName: "", visitedAt: "2026-01-01", days: 1 })).toBe("テストさま");
  });
});
