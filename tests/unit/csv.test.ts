import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";

describe("CSV", () => {
  it("BOMつき・カンマや改行を含む値は引用符で囲む", () => {
    expect(toCsv(["a", "b"], [["x,y", 'he said "hi"'], [null, 3]])).toBe('\uFEFFa,b\r\n"x,y","he said ""hi"""\r\n,3\r\n');
  });
  it("数式に見える値は無害化する", () => {
    expect(toCsv(["a"], [["=SUM(A1)"]])).toBe("\uFEFFa\r\n'=SUM(A1)\r\n");
  });
});
