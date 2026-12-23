import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
      <p className="text-sm text-neutral-500">404</p>
      <h1 className="mt-1 text-xl font-bold">ページが見つかりません</h1>
      <p className="mt-2 text-sm text-neutral-600">URLが間違っているか、ページが移動した可能性があります。</p>
      <div className="mt-6 flex gap-3">
        <Link href="/" className="btn-secondary">トップへ</Link>
        <Link href="/app/customers" className="btn-primary">サロンの画面へ</Link>
      </div>
    </main>
  );
}
