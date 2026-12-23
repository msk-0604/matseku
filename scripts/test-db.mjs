// データベースのテスト（RLS・予約の排他・配信対象の抽出など）
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db
// 使い捨てのデータベースを作り、Supabase の再現 → マイグレーション → テストの順に流す。
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";

const admin = process.env.TEST_DATABASE_URL;
if (!admin) {
  console.error("TEST_DATABASE_URL を設定してください（例：postgres://postgres@localhost:5432/postgres）");
  process.exit(1);
}
const dbName = `repaircall_test_${randomBytes(4).toString("hex")}`;
const url = new URL(admin);
const testUrl = new URL(admin);
testUrl.pathname = `/${dbName}`;

const psql = (conn, args) =>
  execFileSync("psql", [conn, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });

const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort().map((f) => `supabase/migrations/${f}`);
const tests = readdirSync("supabase/tests").filter((f) => f.endsWith(".test.sql")).sort();

psql(url.toString(), ["-c", `create database ${dbName}`]);
let failed = 0;
try {
  psql(testUrl.toString(), ["-f", "supabase/tests/00_supabase_shim.sql", ...migrations.flatMap((m) => ["-f", m])]);
  console.log(`マイグレーション ${migrations.length}件 OK`);
  for (const t of tests) {
    // テストごとに独立させる（トランザクションで実行して最後に戻す）
    try {
      psql(testUrl.toString(), ["-1", "-f", "supabase/tests/01_fixtures.sql", "-f", `supabase/tests/${t}`, "-c", "rollback; begin;"]);
      console.log(`✓ ${t}`);
    } catch (e) {
      failed++;
      console.error(`✗ ${t}\n${String(e.stderr || e.message).trim()}\n`);
    }
  }
} finally {
  psql(url.toString(), ["-c", `drop database if exists ${dbName}`]);
}
if (failed) {
  console.error(`${failed}件のテストが失敗しました`);
  process.exit(1);
}
console.log(`すべてのテスト（${tests.length}件）が通りました`);
