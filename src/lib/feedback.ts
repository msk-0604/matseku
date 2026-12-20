export const FEEDBACK_CATEGORIES = [
  ["usability", "操作性"],
  ["design", "デザイン"],
  ["setup", "初期設定の難しさ"],
  ["visit_input", "来店記録の入力"],
  ["booking", "予約管理"],
  ["line", "LINE連携"],
  ["reminder_effect", "自動リペア案内の効果"],
  ["bug", "不具合の報告"],
  ["missing_feature", "足りない機能"],
  ["unneeded_feature", "いらない機能"],
  ["improvement", "改善の要望"],
  ["other", "その他"],
] as const;

export const FEEDBACK_STATUS = [
  ["new", "未確認"],
  ["acknowledged", "確認済み"],
  ["planned", "対応予定"],
  ["in_progress", "対応中"],
  ["done", "対応完了"],
  ["wont_do", "対応見送り"],
] as const;

export const INTENTS = [
  ["yes", "はい"],
  ["maybe", "迷っている"],
  ["no", "いいえ"],
] as const;

export const label = (list: readonly (readonly [string, string])[], v: string | null | undefined) => list.find(([k]) => k === v)?.[1] ?? "";
