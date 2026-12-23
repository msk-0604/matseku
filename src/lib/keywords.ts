/** お客さまがトークで送った文の意図（短い文だけを対象にする） */
export type Intent = "opt_out" | "opt_in" | "book" | null;

export function detectIntent(raw: string): Intent {
  const t = raw.normalize("NFKC").replace(/\s+/g, "").trim();
  if (!t || t.length > 15) return null;
  if (/(配信|お知らせ|案内|通知)(を)?(停止|ストップ|やめ|止め|不要|いらない)|^停止$|^ストップ$/.test(t)) return "opt_out";
  if (/(配信|お知らせ|案内|通知)(を)?(再開|受け取る|ほしい|希望)|^再開$/.test(t)) return "opt_in";
  if (/予約|よやく|ヨヤク/.test(t)) return "book";
  return null;
}
