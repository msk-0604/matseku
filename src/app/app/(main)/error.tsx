"use client";

/** 新しい版を公開した直後に、古い画面のままボタンを押すと出るエラー */
function isStaleVersion(error: Error) {
  return /Server Action .* was not found|failed-to-find-server-action|Failed to find Server Action|ChunkLoadError|Loading chunk/i.test(error.message ?? "");
}

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleVersion(error);
  return (
    <div className="card mt-6 space-y-3 text-center">
      <p className="font-bold">{stale ? "アプリが新しくなりました" : "エラーが発生しました"}</p>
      <p className="text-sm break-words text-neutral-600">
        {stale ? "お手数ですが、画面を読み込み直してから、もう一度操作してください。" : error.message || "時間をおいてもう一度お試しください"}
      </p>
      <button
        onClick={() => {
          // reset() は古い画面のまま描き直すだけなので、ページごと読み込み直す
          if (stale) window.location.reload();
          else reset();
        }}
        className="btn-secondary"
      >
        {stale ? "読み込み直す" : "もう一度読み込む"}
      </button>
    </div>
  );
}
