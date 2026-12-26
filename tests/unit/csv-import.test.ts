import { describe, expect, it } from "vitest";
import { IMPORT_COLUMNS, parseCsv, parseDate, validateImport } from "@/lib/csv-import";

const H = IMPORT_COLUMNS.join(",");
const run = (lines: string[], existing = [] as { name: string; name_kana: string; phone: string | null }[]) =>
  validateImport([H, ...lines].join("\r\n"), existing, "2026-12-26");

describe("CSVの読み取り", () => {
  it("BOM・クォート・セル内の改行・CRLFに対応", () => {
    expect(parseCsv('\uFEFFa,"b,c","d\n""e"""\r\n1,2,3\r\n')).toEqual([["a", "b,c", 'd\n"e"'], ["1", "2", "3"]]);
  });
  it("空行は無視", () => expect(parseCsv("a,b\n\n,\n1,2")).toEqual([["a", "b"], ["1", "2"]]));
});

describe("日付", () => {
  it("いろいろな書き方を読む", () => {
    expect(parseDate("2026/1/5")).toBe("2026-01-05");
    expect(parseDate("2026年1月5日")).toBe("2026-01-05");
    expect(parseDate("２０２６－０１－０５")).toBe("2026-01-05");
    expect(parseDate("20260105")).toBe("2026-01-05");
    expect(parseDate("")).toBeNull();
  });
  it("ありえない日付はエラー", () => {
    expect(parseDate("2026/2/30")).toBe("invalid");
    expect(parseDate("1/5")).toBe("invalid");
  });
});

describe("取り込み前のチェック", () => {
  it("正しい行は登録対象。カタカナはひらがなに、電話は数字だけに、敬称は取る", () => {
    const { rows } = run(["山田 花子さん,ヤマダ ハナコ,090-1234-5678,1995/4/1,2026/12/1,28,メモ,,,"]);
    expect(rows[0].status).toBe("ok");
    expect(rows[0].data).toMatchObject({ name: "山田 花子", name_kana: "やまだ はなこ", phone: "09012345678", birthday: "1995-04-01", last_visited_on: "2026-12-01", repair_days: 28 });
  });
  it("必須の抜け・形式の誤りはエラーで、理由を出す", () => {
    const { rows } = run([",やまだ,,,,,,,,", "山田,yamada,123,,,,,,,", "山田,やまだ,,2030/1/1,,5,,,,"]);
    expect(rows.map((r) => r.status)).toEqual(["error", "error", "error"]);
    expect(rows[0].messages).toContain("名前がありません");
    expect(rows[1].messages.join()).toContain("ひらがな");
    expect(rows[1].messages.join()).toContain("電話番号");
    expect(rows[2].messages.join()).toContain("未来");
    expect(rows[2].messages.join()).toContain("リペア周期");
  });
  it("アレルギーは本人同意がないと取り込まない", () => {
    expect(run(["山田,やまだ,,,,,,グルーでかぶれ,,"]).rows[0].status).toBe("error");
    const ok = run(["山田,やまだ,,,,,,グルーでかぶれ,2026/12/1,はい"]).rows[0];
    expect(ok.status).toBe("ok");
    expect(ok.data).toMatchObject({ allergy_note: "グルーでかぶれ", patch_test_on: "2026-12-01", sensitive_consent: true });
  });
  it("登録済み（電話・名前）とファイル内の重複を見つける", () => {
    const { rows } = run(
      ["佐藤,さとう,09011112222,,,,,,,", "鈴木 一美,すずき かずみ,,,,,,,,", "田中,たなか,08033334444,,,,,,,", "田中,たなか,08033334444,,,,,,,"],
      [{ name: "別人", name_kana: "べつじん", phone: "09011112222" }, { name: "鈴木一美", name_kana: "すずきかずみ", phone: null }],
    );
    expect(rows.map((r) => r.status)).toEqual(["duplicate", "duplicate", "ok", "duplicate"]);
  });
  it("見出しの順番が違っても、余計な列があっても読める", () => {
    const { rows } = validateImport("電話,備考,フリガナ,氏名,会員番号\n09012345678,常連,ヤマダ,山田,A1", [], "2026-12-26");
    expect(rows[0]).toMatchObject({ status: "ok", data: { name: "山田", name_kana: "やまだ", memo: "常連" } });
  });
  it("名前・ふりがなの列がなければ取り込まない", () => {
    expect(validateImport("a,b\n1,2", [], "2026-12-26").fatal).toBeTruthy();
  });
});
