/**
 * 今月あと何通送れるか。
 * - limit：店舗が設定した月間上限（初期値190通）
 * - ourCount：リペアコールが今月送った数
 * - lineUsed / lineQuota：LINE から取得した当月の利用数・上限（取得できなければ null）
 * リペアコール以外の配信（サロンが手動で送った一斉配信など）も含めて判定するため、
 * 利用数は「リペアコールの数」と「LINE 側の数」の多い方を使う。
 */
export function pushBudget(input: { limit: number; ourCount: number; lineUsed: number | null; lineQuota: number | null }) {
  const used = Math.max(input.ourCount, input.lineUsed ?? 0);
  const cap = input.lineQuota != null ? Math.min(input.limit, input.lineQuota) : input.limit;
  const remaining = Math.max(0, cap - used);
  return { used, cap, remaining, nearLimit: cap > 0 && used >= Math.floor(cap * 0.8) };
}

/**
 * 優先度の低い配信（前日リマインド・休眠のお客さまへの案内など）を送ってよいか。
 * リペア案内のために、上限の15%（最低10通）は残しておく。
 */
export function reserveForRepair(cap: number): number {
  return Math.max(10, Math.floor(cap * 0.15));
}
export function lowPriorityAllowed(budget: { remaining: number; cap: number }): boolean {
  return budget.remaining > reserveForRepair(budget.cap);
}

/** キャンセル待ちの案内（お客さま自身が希望したもの）は、残りが5通を超えていれば送る */
export function waitlistAllowed(budget: { remaining: number }): boolean {
  return budget.remaining > 5;
}
