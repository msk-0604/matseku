import { digitsOnly, stripHonorific, toHiragana } from "./text";

/*
 * 顧客データの CSV 取り込み（純粋な処理。DB への登録は呼び出し側）
 * - LINE 連携はしない（line_user_id は入れない。来店時に QR で連携してもらう）
 * - アレルギー等（要配慮情報）は「本人同意」列が「はい」のときだけ取り込む
 */

export const IMPORT_COLUMNS = [
  "名前",
  "ふりがな",
  "電話番号",
  "誕生日",
  "最終来店日",
  "リペア周期（日）",
  "メモ",
  "アレルギー・注意事項",
  "パッチテスト日",
  "本人同意（アレルギー等の記録）",
] as const;

export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_CHARS = 2_000_000;

export const TEMPLATE_EXAMPLE = ["山田 花子", "やまだ はなこ", "090-1234-5678", "1995/4/1", "2026/12/1", "", "まつげが細め", "", "", ""];

export type ImportCustomer = {
  name: string;
  name_kana: string;
  phone: string | null;
  birthday: string | null;
  last_visited_on: string | null;
  repair_days: number | null;
  memo: string | null;
  allergy_note: string | null;
  patch_test_on: string | null;
  sensitive_consent: boolean;
};

export type ImportRow = {
  line: number; // CSV の行番号（見出しが1行目）
  status: "ok" | "error" | "duplicate";
  messages: string[];
  data: ImportCustomer | null;
  raw: { name: string; kana: string; phone: string };
};

/** RFC 4180 形式の CSV を読む（ダブルクォート・改行入りのセル・BOM・CRLF に対応） */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** 2026/1/5・2026-01-05・2026年1月5日・20260105 → 2026-01-05（不正なら null） */
export function parseDate(input: string): string | null | "invalid" {
  const v = input.normalize("NFKC").trim();
  if (!v) return null;
  const m = v.match(/^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?$/) ?? v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return "invalid";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1900) return "invalid";
  return dt.toISOString().slice(0, 10);
}

const YES = new Set(["はい", "あり", "有", "済", "同意", "○", "◯", "yes", "y", "true", "1"]);

/** 見出しの列名から、列の位置を探す（順番が違っても、余計な列があっても読める） */
function columnIndex(header: string[]) {
  const norm = (s: string) => s.normalize("NFKC").replace(/\s|（.*?）|\(.*?\)/g, "");
  const h = header.map(norm);
  const find = (...names: string[]) => h.findIndex((c) => names.some((n) => c === norm(n)));
  return {
    name: find("名前", "氏名", "お名前"),
    kana: find("ふりがな", "フリガナ", "よみがな", "カナ"),
    phone: find("電話番号", "電話", "TEL"),
    birthday: find("誕生日", "生年月日"),
    lastVisit: find("最終来店日", "前回来店日"),
    repairDays: find("リペア周期", "リペア日数"),
    memo: find("メモ", "備考"),
    allergy: find("アレルギー・注意事項", "アレルギー", "注意事項"),
    patch: find("パッチテスト日", "パッチテスト"),
    consent: find("本人同意", "同意"),
  };
}

export type ExistingCustomer = { name: string; name_kana: string; phone: string | null };

/** 名前とふりがなの比較用（空白・敬称を除く） */
const nameKey = (name: string, kana: string) => `${stripHonorific(name).replace(/[\s　]/g, "")}|${kana.replace(/\s/g, "")}`;

export function validateImport(
  text: string,
  existing: ExistingCustomer[],
  today: string,
): { rows: ImportRow[]; fatal?: string } {
  if (text.length > IMPORT_MAX_CHARS) return { rows: [], fatal: "ファイルが大きすぎます（2MBまで）" };
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], fatal: "データがありません。1行目に見出し、2行目からお客さまを入れてください" };
  const col = columnIndex(table[0]);
  if (col.name < 0 || col.kana < 0) return { rows: [], fatal: "1行目に「名前」と「ふりがな」の列が見つかりません。テンプレートを使ってください" };
  if (table.length - 1 > IMPORT_MAX_ROWS) return { rows: [], fatal: `一度に取り込めるのは${IMPORT_MAX_ROWS}人までです。ファイルを分けてください` };

  const phones = new Set(existing.map((c) => c.phone).filter(Boolean) as string[]);
  const names = new Set(existing.map((c) => nameKey(c.name, c.name_kana)));
  const seenPhones = new Set<string>();
  const seenNames = new Set<string>();

  const rows = table.slice(1).map((cells, i): ImportRow => {
    const get = (idx: number) => (idx >= 0 ? (cells[idx] ?? "").trim() : "");
    const messages: string[] = [];
    const rawName = get(col.name);
    const name = stripHonorific(rawName.normalize("NFKC").replace(/\s+/g, " "));
    const rawKana = toHiragana(get(col.kana));
    const kana = rawName !== name ? stripHonorific(rawKana) : rawKana;
    const phoneDigits = digitsOnly(get(col.phone));

    if (!name) messages.push("名前がありません");
    else if (name.length > 100) messages.push("名前は100文字以内にしてください");
    if (!kana) messages.push("ふりがながありません");
    else if (!/^[ぁ-ゖー\s]+$/.test(kana)) messages.push("ふりがなは ひらがな で入れてください");
    if (phoneDigits && !/^\d{10,11}$/.test(phoneDigits)) messages.push("電話番号は10〜11桁にしてください");

    const date = (idx: number, label: string, notFuture = false) => {
      const d = parseDate(get(idx));
      if (d === "invalid") {
        messages.push(`${label}の形式が正しくありません（例：2026/1/5）`);
        return null;
      }
      if (d && notFuture && d > today) {
        messages.push(`${label}が未来の日付です`);
        return null;
      }
      return d;
    };
    const birthday = date(col.birthday, "誕生日", true);
    const lastVisit = date(col.lastVisit, "最終来店日", true);
    const patch = date(col.patch, "パッチテスト日", true);

    const rd = get(col.repairDays).normalize("NFKC");
    let repairDays: number | null = null;
    if (rd) {
      if (/^\d+$/.test(rd) && +rd >= 7 && +rd <= 90) repairDays = +rd;
      else messages.push("リペア周期は7〜90の数字にしてください");
    }

    const memo = get(col.memo);
    if (memo.length > 2000) messages.push("メモは2000文字以内にしてください");
    const allergy = get(col.allergy);
    if (allergy.length > 1000) messages.push("アレルギー・注意事項は1000文字以内にしてください");
    const consent = YES.has(get(col.consent).normalize("NFKC").toLowerCase());
    if ((allergy || patch) && !consent) messages.push("アレルギー・パッチテストを記録するには「本人同意」に「はい」が必要です");

    const raw = { name: rawName, kana: get(col.kana), phone: get(col.phone) };
    if (messages.length) return { line: i + 2, status: "error", messages, data: null, raw };

    const data: ImportCustomer = {
      name,
      name_kana: kana,
      phone: phoneDigits || null,
      birthday,
      last_visited_on: lastVisit,
      repair_days: repairDays,
      memo: memo || null,
      allergy_note: allergy || null,
      patch_test_on: patch,
      sensitive_consent: consent,
    };

    // 重複：登録済みのお客さま、またはファイルの中で同じ人
    const key = nameKey(name, kana);
    const dup: string[] = [];
    if (data.phone && phones.has(data.phone)) dup.push("同じ電話番号のお客さまが登録済みです");
    else if (names.has(key)) dup.push("同じ名前・ふりがなのお客さまが登録済みです");
    else if ((data.phone && seenPhones.has(data.phone)) || seenNames.has(key)) dup.push("ファイルの中に同じお客さまがいます");
    if (data.phone) seenPhones.add(data.phone);
    seenNames.add(key);
    if (dup.length) return { line: i + 2, status: "duplicate", messages: dup, data, raw };
    return { line: i + 2, status: "ok", messages: [], data, raw };
  });
  return { rows };
}
