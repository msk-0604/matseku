/** 正式版の料金（税込） */
export const PRICE_MONTHLY = 7480;
export const PRICE_YEARLY = 74800;
/** 年額契約での「1か月分」＝ 74,800 ÷ 12（1円未満切り捨て） */
export const YEARLY_MONTH_VALUE = Math.floor(PRICE_YEARLY / 12); // 6,233円
/** 紹介で1年間無料になる件数 */
export const FREE_YEAR_REFERRALS = 12;

/**
 * 請求1回に使う紹介特典（月数）と値引き額。
 * - 月額：1回の請求に1か月分（7,480円）まで
 * - 年額：1回の更新に最大12か月分。12か月分なら全額（74,800円）、それ未満は 6,233円 × 月数
 * - 値引き額は請求額を超えない
 */
export function creditForInvoice(input: { plan: "monthly" | "yearly"; balanceMonths: number; invoiceTotal: number }) {
  if (input.balanceMonths <= 0 || input.invoiceTotal <= 0) return { months: 0, amount: 0 };
  if (input.plan === "monthly") {
    return { months: 1, amount: Math.min(PRICE_MONTHLY, input.invoiceTotal) };
  }
  const months = Math.min(12, input.balanceMonths);
  const amount = months === 12 ? PRICE_YEARLY : months * YEARLY_MONTH_VALUE;
  return { months, amount: Math.min(amount, input.invoiceTotal) };
}

/** 1年間無料（12件）まで、あと何件か */
export function referralsToFreeYear(totalGranted: number): number {
  return Math.max(0, FREE_YEAR_REFERRALS - totalGranted);
}
