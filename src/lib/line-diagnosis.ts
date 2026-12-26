/*
 * LINE接続の状態チェック（純粋な判定。LINE への問い合わせは呼び出し側）
 * 画面には、項目ごとに「OK／要対応／確認中」と、原因と直し方を日本語で出す。
 */

export type CheckStatus = "ok" | "ng" | "warn" | "todo";

export type Check = {
  key: "token" | "webhook_url" | "webhook_active" | "secret" | "response" | "test_send" | "quota";
  label: string;
  status: CheckStatus;
  detail: string;
  /** 直し方（要対応・注意のときだけ） */
  fix?: string;
  /** 「Webhookを登録し直す」ボタンを出すか */
  canRepair?: boolean;
};

export type DiagnosisInput = {
  hasCredentials: boolean;
  /** getBotInfo の結果。null＝トークンが無効、undefined＝確認していない */
  bot: { displayName: string; basicId: string } | null | undefined;
  expectedWebhook: string;
  /** getWebhookEndpoint の結果。null＝取得できなかった */
  webhook: { endpoint: string; active: boolean } | null;
  /** testWebhook の結果。null＝テストしていない */
  webhookTest: { success: boolean; statusCode?: number; reason?: string } | null;
  responseVerifiedAt: string | null;
  testSentAt: string | null;
  quota: { used: number; cap: number } | null;
};

/** LINE の Webhook テストの失敗理由を、日本語の原因と直し方にする */
export function explainWebhookTest(t: { statusCode?: number; reason?: string }): { detail: string; fix: string } {
  const reason = (t.reason ?? "").toLowerCase();
  if (t.statusCode === 401 || t.statusCode === 403) {
    return {
      detail: "LINE からの確認に失敗しました（チャネルシークレットが一致しません）",
      fix: "LINE Official Account Manager の「設定 → Messaging API」にある Channel secret をコピーし直して、もう一度貼り付けてください。",
    };
  }
  if (t.statusCode === 404) {
    return { detail: "Webhook の送り先が見つかりませんでした", fix: "下の「Webhookを登録し直す」を押してください。" };
  }
  if (reason.includes("timeout") || reason.includes("timed out")) {
    return { detail: "リペアコールの応答が遅く、確認が時間切れになりました", fix: "少し時間をおいて、もう一度チェックしてください。" };
  }
  if (t.statusCode && t.statusCode >= 500) {
    return { detail: `リペアコール側でエラーが起きました（${t.statusCode}）`, fix: "時間をおいてもう一度チェックしてください。続く場合は「ご意見を送る」からお知らせください。" };
  }
  return {
    detail: `LINE からの確認に失敗しました${t.reason ? `（${t.reason}）` : ""}`,
    fix: "下の「Webhookを登録し直す」を押してから、もう一度チェックしてください。",
  };
}

export function diagnoseLine(input: DiagnosisInput): Check[] {
  const checks: Check[] = [];

  // 1. トークン
  if (!input.hasCredentials) {
    checks.push({
      key: "token",
      label: "チャネルアクセストークン",
      status: "todo",
      detail: "まだ登録されていません",
      fix: "下の手順で、チャネルシークレットとチャネルアクセストークンを貼り付けてください。",
    });
    return checks;
  }
  if (input.bot === null) {
    checks.push({
      key: "token",
      label: "チャネルアクセストークン",
      status: "ng",
      detail: "トークンが無効です（削除された・再発行された可能性があります）",
      fix: "LINE Developers の「Messaging API設定」で、チャネルアクセストークン（長期）を「再発行」して貼り付け直してください。",
    });
    return checks; // 以降は確認できない
  }
  checks.push({
    key: "token",
    label: "チャネルアクセストークン",
    status: "ok",
    detail: input.bot ? `有効です（${input.bot.displayName} ${input.bot.basicId}）` : "有効です",
  });

  // 2. Webhook の送り先
  if (!input.webhook) {
    checks.push({
      key: "webhook_url",
      label: "Webhook の送り先",
      status: "warn",
      detail: "LINE から設定を取得できませんでした",
      fix: "時間をおいてもう一度チェックしてください。",
    });
  } else if (input.webhook.endpoint !== input.expectedWebhook) {
    checks.push({
      key: "webhook_url",
      label: "Webhook の送り先",
      status: "ng",
      detail: input.webhook.endpoint ? "別のURLが登録されています（ほかのサービスで使っていた設定が残っている可能性があります）" : "登録されていません",
      fix: "下の「Webhookを登録し直す」を押すと、リペアコールの送り先に直します。",
      canRepair: true,
    });
  } else {
    checks.push({ key: "webhook_url", label: "Webhook の送り先", status: "ok", detail: "リペアコールの送り先が登録されています" });
  }

  // 3. Webhook の利用（オン/オフ）
  if (input.webhook) {
    checks.push(
      input.webhook.active
        ? { key: "webhook_active", label: "Webhook の利用", status: "ok", detail: "オンになっています" }
        : {
            key: "webhook_active",
            label: "Webhook の利用",
            status: "ng",
            detail: "オフになっています。お客さまのLINE連携や「予約」の返信が動きません",
            fix: "LINE Official Account Manager の「設定 → 応答設定」で Webhook をオンにしてください（LINE Developers の「Messaging API設定 → Webhookの利用」でも同じです）。",
          },
    );
  }

  // 4. シークレット（Webhook テスト）
  if (input.webhookTest) {
    if (input.webhookTest.success) {
      checks.push({ key: "secret", label: "チャネルシークレット", status: "ok", detail: "LINE からの確認に成功しました" });
    } else {
      const e = explainWebhookTest(input.webhookTest);
      checks.push({ key: "secret", label: "チャネルシークレット", status: "ng", detail: e.detail, fix: e.fix, canRepair: input.webhookTest.statusCode !== 401 && input.webhookTest.statusCode !== 403 });
    }
  }

  // 5. 応答設定（確認コード）
  checks.push(
    input.responseVerifiedAt
      ? { key: "response", label: "応答設定（確認コード）", status: "ok", detail: "確認できました" }
      : {
          key: "response",
          label: "応答設定（確認コード）",
          status: "todo",
          detail: "まだ確認できていません",
          fix: "下の「LINEの応答設定」の手順のあと、ご自身のLINEから確認コードを送ってください。",
        },
  );

  // 6. テスト配信
  checks.push(
    input.testSentAt
      ? { key: "test_send", label: "テスト配信", status: "ok", detail: "ご自身のLINEに届けました" }
      : { key: "test_send", label: "テスト配信", status: "todo", detail: "まだ送っていません", fix: "初期設定の「テスト配信・利用開始」から、ご自身のLINEに見本を送ってください。" },
  );

  // 7. 今月の送信数
  if (input.quota) {
    const { used, cap } = input.quota;
    const left = Math.max(0, cap - used);
    checks.push(
      left === 0
        ? {
            key: "quota",
            label: "今月の送信数",
            status: "ng",
            detail: `${used} / ${cap}通。上限に達したため、今月の自動配信は止まっています`,
            fix: "来月1日に自動で再開します。今月も送りたい場合は、LINE公式アカウントの料金プランを変えてから「設定 → サロン情報」で上限を上げてください。",
          }
        : used >= Math.floor(cap * 0.8)
          ? { key: "quota", label: "今月の送信数", status: "warn", detail: `${used} / ${cap}通（残り ${left}通）。上限が近づいています` }
          : { key: "quota", label: "今月の送信数", status: "ok", detail: `${used} / ${cap}通（残り ${left}通）` },
    );
  }

  return checks;
}
