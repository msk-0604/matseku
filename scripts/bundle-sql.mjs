// supabase/migrations/*.sql をファイル名の順につなげて supabase/setup_all.sql を作る
//   npm run db:bundle
// マイグレーションを追加・変更したら実行して、setup_all.sql もコミットすること。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "supabase/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const header = `-- =========================================================
-- リペアコール：データベースの初期設定（全部入り）
-- Supabase の SQL Editor に、このファイルの中身をすべて貼り付けて Run してください。
-- 新しいプロジェクトで1回だけ実行します（2回目はエラーになります）。
-- すでに一部を実行済みの場合は、supabase/migrations/ の未実行のファイルだけを順に実行してください。
-- このファイルは scripts/bundle-sql.mjs で自動生成しています。直接編集しないでください。
-- =========================================================
`;
const body = files
  .map((f) => `\n-- ---------------------------------------------------------\n-- ${f}\n-- ---------------------------------------------------------\n${readFileSync(`${dir}/${f}`, "utf8").trim()}\n`)
  .join("");
writeFileSync("supabase/setup_all.sql", header + body);
console.log(`supabase/setup_all.sql を作成しました（${files.length}ファイル）`);
