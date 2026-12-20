"use client";

import { useState } from "react";
import { setNotifyByToken } from "../actions";

/** リペア時期のお知らせの停止・再開（予約ページの下に小さく出す） */
export function NotifyToggle({ token, initialOptOut }: { token: string; initialOptOut: boolean }) {
  const [optOut, setOptOut] = useState(initialOptOut);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mt-10 border-t border-neutral-200 pt-4 text-center text-xs text-neutral-500">
      <p>{optOut ? "リペア時期のお知らせは停止中です。" : "リペア時期が近づくと、LINEでお知らせが届きます。"}</p>
      <button
        disabled={pending}
        className="mt-1 underline"
        onClick={async () => {
          if (!optOut && !window.confirm("リペア時期のお知らせを停止しますか？（ご予約はこれまでどおりできます）")) return;
          setPending(true);
          setError(null);
          const res = await setNotifyByToken(token, !optOut);
          setPending(false);
          if (res.ok) setOptOut(!optOut);
          else setError(res.error ?? "変更できませんでした");
        }}
      >
        {pending ? "変更中…" : optOut ? "お知らせを再開する" : "お知らせを停止する"}
      </button>
      {error && <p className="mt-1 text-red-600">{error}</p>}
    </div>
  );
}
