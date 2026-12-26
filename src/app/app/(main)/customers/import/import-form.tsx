"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ImportRow } from "@/lib/csv-import";
import { commitImport, previewImport, type ImportResult } from "./actions";

/** UTF-8 で読めなければ Shift_JIS（Excel の「CSV」形式）として読む */
async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("shift_jis").decode(buf);
  }
}

const BADGE: Record<ImportRow["status"], string> = {
  ok: "bg-green-100 text-green-800",
  duplicate: "bg-amber-100 text-amber-800",
  error: "bg-red-100 text-red-800",
};
const LABEL: Record<ImportRow["status"], string> = { ok: "登録", duplicate: "重複・登録しない", error: "エラー" };

export function ImportForm() {
  const [pending, start] = useTransition();
  const [text, setText] = useState<string | null>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState<"all" | "problem">("problem");

  const counts = rows ? { ok: rows.filter((r) => r.status === "ok").length, duplicate: rows.filter((r) => r.status === "duplicate").length, error: rows.filter((r) => r.status === "error").length } : null;
  const shown = rows ? (filter === "all" ? rows : rows.filter((r) => r.status !== "ok")) : [];

  if (result?.ok) {
    return (
      <section className="card space-y-3 text-sm">
        <p className="font-bold text-green-800">✓ {result.created}人を登録しました</p>
        {!!result.skipped && <p className="text-neutral-600">エラー・重複の {result.skipped}行 は登録していません。</p>}
        {!!result.failed?.length && (
          <ul className="rounded bg-red-50 p-2 text-xs text-red-800">
            {result.failed.map((f, i) => <li key={i}>{f.line}行目：{f.message}</li>)}
          </ul>
        )}
        <Link href="/app/customers" className="btn-primary w-full">顧客一覧へ</Link>
      </section>
    );
  }

  return (
    <section className="card space-y-3 text-sm">
      <h2 className="font-bold">2. ファイルを選んで確認する</h2>
      <input
        type="file"
        accept=".csv,text/csv"
        className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:font-bold file:text-brand-700"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          setRows(null);
          setError(null);
          if (!file) return;
          if (file.size > 2_000_000) return setError("ファイルが大きすぎます（2MBまで）");
          const t = await readText(file);
          start(async () => {
            const r = await previewImport(t);
            if (r.fatal) return setError(r.fatal);
            setText(t);
            setRows(r.rows ?? []);
          });
        }}
      />
      {pending && !rows && <p className="text-neutral-500">確認しています…</p>}
      {error && <p className="rounded bg-red-50 p-2 text-red-800">{error}</p>}

      {rows && counts && (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-green-50 p-2"><div className="text-lg font-bold text-green-800">{counts.ok}</div><div className="text-xs">登録する</div></div>
            <div className="rounded-lg bg-amber-50 p-2"><div className="text-lg font-bold text-amber-800">{counts.duplicate}</div><div className="text-xs">重複</div></div>
            <div className="rounded-lg bg-red-50 p-2"><div className="text-lg font-bold text-red-800">{counts.error}</div><div className="text-xs">エラー</div></div>
          </div>
          <div className="flex gap-2 text-xs">
            <button type="button" onClick={() => setFilter("problem")} className={filter === "problem" ? "font-bold underline" : "text-neutral-500"}>重複・エラーだけ</button>
            <button type="button" onClick={() => setFilter("all")} className={filter === "all" ? "font-bold underline" : "text-neutral-500"}>すべて</button>
          </div>
          <ul className="max-h-96 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200">
            {shown.length === 0 && <li className="p-3 text-neutral-500">重複・エラーはありません</li>}
            {shown.slice(0, 300).map((r) => (
              <li key={r.line} className="p-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-neutral-400">{r.line}行目</span>
                  <span className={`chip ${BADGE[r.status]}`}>{LABEL[r.status]}</span>
                  <span className="truncate font-bold">{r.data?.name ?? (r.raw.name || "（名前なし）")}</span>
                  <span className="truncate text-xs text-neutral-500">{r.data?.name_kana ?? r.raw.kana}</span>
                </div>
                {r.messages.length > 0 && <div className="mt-0.5 text-xs text-neutral-700">{r.messages.join("／")}</div>}
              </li>
            ))}
          </ul>
          {shown.length > 300 && <p className="text-xs text-neutral-500">ほか {shown.length - 300}行</p>}
          {result?.error && <p className="rounded bg-red-50 p-2 text-red-800">{result.error}</p>}
          <button
            type="button"
            disabled={pending || counts.ok === 0}
            className="btn-primary w-full"
            onClick={() => start(async () => setResult(await commitImport(text!)))}
          >
            {pending ? "登録しています…" : counts.ok ? `${counts.ok}人を登録する` : "登録できる行がありません"}
          </button>
          <p className="text-xs text-neutral-500">エラーの行は、CSVを直してからもう一度選ぶと取り込めます。</p>
        </>
      )}
    </section>
  );
}
