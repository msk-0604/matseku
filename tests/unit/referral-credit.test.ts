import { describe, expect, it } from "vitest";
import { creditForInvoice, referralsToFreeYear } from "@/lib/referral-credit";

describe("紹介特典の値引き", () => {
  it("月額：1回の請求で1か月分（7,480円）", () => {
    expect(creditForInvoice({ plan: "monthly", balanceMonths: 3, invoiceTotal: 7480 })).toEqual({ months: 1, amount: 7480 });
  });
  it("特典がなければ値引きなし", () => {
    expect(creditForInvoice({ plan: "monthly", balanceMonths: 0, invoiceTotal: 7480 })).toEqual({ months: 0, amount: 0 });
  });
  it("年額：12か月分で全額無料", () => {
    expect(creditForInvoice({ plan: "yearly", balanceMonths: 12, invoiceTotal: 74800 })).toEqual({ months: 12, amount: 74800 });
    expect(creditForInvoice({ plan: "yearly", balanceMonths: 24, invoiceTotal: 74800 })).toEqual({ months: 12, amount: 74800 }); // 残り12か月は次の更新へ
  });
  it("年額：12か月未満は 6,233円 × 月数", () => {
    expect(creditForInvoice({ plan: "yearly", balanceMonths: 5, invoiceTotal: 74800 })).toEqual({ months: 5, amount: 31165 });
  });
  it("請求額を超えて値引きしない", () => {
    expect(creditForInvoice({ plan: "monthly", balanceMonths: 1, invoiceTotal: 3000 })).toEqual({ months: 1, amount: 3000 });
  });
  it("1年間無料まであと何件", () => {
    expect(referralsToFreeYear(0)).toBe(12);
    expect(referralsToFreeYear(5)).toBe(7);
    expect(referralsToFreeYear(15)).toBe(0);
  });
});
