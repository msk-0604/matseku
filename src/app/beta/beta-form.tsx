"use client";

import { startTransition, useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { betaSignup, type BetaState } from "./actions";

export function BetaForm() {
  const sp = useSearchParams();
  const [state, action, pending] = useActionState<BetaState, FormData>(betaSignup, {});

  if (state.ok) {
    return (
      <div className="mt-6 rounded-xl border border-green-300 bg-green-50 p-5 text-sm leading-relaxed text-green-900">
        <p className="font-bold">お申し込みありがとうございます</p>
        <p className="mt-2">{state.email} に「パスワードの設定」のご案内を送りました。メールのボタンからパスワードを設定して、初期設定に進んでください。</p>
        <p className="mt-2 text-xs">届かない場合は迷惑メールフォルダもご確認ください。</p>
      </div>
    );
  }

  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <div>
        <label htmlFor="invite" className="label">招待コード</label>
        <input id="invite" name="invite" required defaultValue={sp.get("invite") ?? ""} autoCapitalize="characters" className="input font-mono uppercase" />
      </div>
      <div>
        <label htmlFor="salon_name" className="label">サロン名</label>
        <input id="salon_name" name="salon_name" required maxLength={100} className="input" placeholder="例：Lash Salon ○○" />
      </div>
      <div>
        <label htmlFor="email" className="label">メールアドレス（ログインに使います）</label>
        <input id="email" name="email" type="email" required autoComplete="email" className="input" />
      </div>
      <label className="flex items-start gap-3 rounded-lg bg-neutral-100 p-3 text-sm">
        <input type="checkbox" name="agree" required className="mt-0.5 size-5 accent-brand-600" />
        <span>
          <a href="/legal/terms" target="_blank" className="underline">利用規約</a>（ベータ版の条件を含む）と
          <a href="/legal/privacy" target="_blank" className="underline">プライバシーポリシー</a>に同意します。無料期間中に改善のためのご意見をお願いすることがあります。
        </span>
      </label>
      {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending} className="btn-primary w-full">{pending ? "申し込み中…" : "無料で申し込む（カード登録なし）"}</button>
    </form>
  );
}
