# ベータ開始までのチェックリスト（運営者の作業）

2026-12-23 時点。上から順に進めてください。✅ は完了済み。

## 済んだこと
- ✅ Supabase：プロジェクト「matseku」（組織 Stark Lab・無料・東京）を作成し、`supabase/setup_all.sql` を実行
- ✅ Supabase：運営者アカウント（icloud）を作成し、admins に登録
- ✅ Supabase：Authentication → URL Configuration（Site URL・Redirect URLs）
- ✅ Vercel：環境変数 5つ（Supabase の URL・anon・service_role、APP_ENCRYPTION_KEY、CRON_SECRET）
- ✅ main にマージして本番（matseku.vercel.app）に反映
- ✅ テスト用 LINE 公式アカウント「テストサロン」で、接続・応答設定・テスト配信・QR連携・予約まで確認

## 1. ✅ メール（Resend）— 2026-12-24 完了（starklab.jp から送信、icloud への到着を確認）
申し込んだサロンへの「パスワード設定」「パスワード再設定」のメールに必要です。**これがないと、ベータのサロンがログインできません。**

1. https://resend.com で無料アカウントを作る（月3,000通まで無料）
2. Domains → Add Domain で、自分のドメイン（例：`starklab.jp`）を追加
3. 表示された DNS レコード（TXT・MX など）を、ドメインを管理しているサービス（Cloudflare など）に追加 → Resend で「Verified」になるまで待つ
4. API Keys → Create API Key（Sending access）
5. Vercel の環境変数に追加（Production と Preview）
   - `RESEND_API_KEY`（Secret）：4 のキー
   - `EMAIL_FROM`：`リペアコール <noreply@starklab.jp>`
   - `ADMIN_REPORT_EMAIL`：日次レポートを受け取るメールアドレス
6. Vercel で本番を Redeploy

## 2. Stripe（テストモード）— 約30分
有料プランの申し込みに必要です（ベータ版はカード不要なので、ベータ開始には必須ではありません）。

1. https://dashboard.stripe.com でアカウントを作る（テストモードのまま）
2. 開発者 → API キー の「シークレットキー（sk_test_…）」を、Claude が出す入力フォームに貼る（チャットには貼らない）
   - Claude が商品・価格・クーポン・Customer Portal・Webhook を自動で作り、Webhook の署名シークレットを表示します
3. Vercel の環境変数に追加（Secret、Production と Preview）
   - `STRIPE_SECRET_KEY`：sk_test_…
   - `STRIPE_WEBHOOK_SECRET`：whsec_…
4. 本番を Redeploy し、テスト用カード `4242 4242 4242 4242` で申し込みを試す

## 3. 法務ページ — ほぼ完了（2026-12-24）
- ✅ 事業者名・運営責任者・所在地・電話番号・管轄裁判所（大津地方裁判所）・制定日・委託先の所在国・ログの保存期間
- [ ] **問い合わせ用のメールアドレス**（特商法の表記）を決めて Claude に伝える
- [ ] 専門家の確認（できれば）

<details><summary>以前のメモ</summary>

`/legal/tokushoho`・`/legal/terms`・`/legal/privacy`・`/legal/referral` の【要記入】を埋めます。次の情報を Claude に伝えてもらえれば書き換えます。

- 販売事業者名（個人なら氏名、法人なら法人名）と運営責任者名
- 所在地・電話番号（個人事業の場合は「請求があった場合には遅滞なく開示します」とすることもできます）
- 問い合わせ用のメールアドレス
- 管轄裁判所（例：〇〇地方裁判所）、制定日

公開前に、できれば専門家（行政書士・弁護士）に確認してもらってください。
</details>

## 4. ベータの準備 — 約10分
**Supabase → SQL Editor で `docs/sql/beta-prep.sql` を実行**すると、テスト用の招待コードを止めて、ベータ用のコード `STARKBETA1`（カード不要・30日・5店舗・2027年3月末まで）を作ります。
テスト用サロン「Lash Salon」を消す SQL も同じファイルにあります（任意）。

招待URL：`https://matseku.vercel.app/beta?invite=STARKBETA1`
DMの文面：`docs/beta-outreach.md`

<details><summary>手作業でやる場合</summary>

1. テスト用データを消すか決める（テストサロン「Lash Salon」は管理画面で「ベータ中 1店」に数えられます）
   - 消す場合は Claude に「テストデータを消すSQLを出して」と伝えてください
2. `/admin/invites` で、ベータ用の招待コードを作る（無料30日・5店舗、メモ「ベータ1期」）
3. Supabase を Pro に移す（月10ドル程度）：本物のお客さまのデータが入る前に、自動バックアップを有効にするため
   - 組織「Stark Lab」の Billing でアップグレード、または プロジェクトを Pro の組織（msk-0604の組織）へ移す（Project Settings → General → Transfer project）
</details>

- [ ] Supabase を Pro に移す（月10ドル程度・本物のお客さまのデータが入る前に、自動バックアップのため）

## 5. ベータの店舗を集める
- インスタの DM（1日20件まで、50件ごとに返事の数を見て文面を直す）
- 返事が来たら：トップページを見てもらう → 招待URLを送る → 初期設定を一緒にやる

## 6. 任意
- Vercel の2段階認証（2027年1月20日までに設定が必要と表示されています）
- 明日の朝10時すぎに、自動のリペア案内が届くか確認（テストさんの予約をキャンセルしておく）
