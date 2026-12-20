/** 書き込み・自動案内ができる状態か（支払い有効、またはベータ期間中）。DB の salon_status_active と同じ判定 */
export function isActiveStatus(status: string, betaEndsAt?: string | null, now: Date = new Date()): boolean {
  if (status === "trialing" || status === "active" || status === "past_due") return true;
  return status === "beta" && !!betaEndsAt && new Date(betaEndsAt).getTime() > now.getTime();
}

/** ベータ終了までの残り日数（日本時間の日付で数える。終了日当日は0） */
export function betaDaysLeft(betaEndsAt: string, now: Date = new Date()): number {
  const jst = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const end = jst(new Date(new Date(betaEndsAt).getTime() - 1)); // 終了時刻の直前が「最終日」
  return Math.round((new Date(`${end}T00:00:00Z`).getTime() - new Date(`${jst(now)}T00:00:00Z`).getTime()) / 86_400_000);
}

/** ベータ終了の通知を出す日（残り日数） */
export const BETA_NOTICE_DAYS = [7, 3, 1, 0] as const;

/** 有料に移行しなかった場合のデータ保持日数（読み取り専用のまま保持） */
export const DATA_RETENTION_DAYS = 90;
