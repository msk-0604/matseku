# マツエクサロン向け 再来店自動化SaaS（仮称：リペアコール）

このファイルはプロジェクトの仕様書です。作業の前に必ず読み、ここに書かれた方針に従ってください。
迷ったら「サロンの手間を増やさない」「LINEの送信数を増やさない」を優先してください。

## 1. 何を作るか

マツエク（まつげエクステ）の個人サロン向けWebアプリ。月額7,480円（税込）のサブスク。

価値は1つだけ：**ホットペッパーなどで来た新規客を、サロン自身のLINEでリピーターにする。**
リペア時期（前回来店から約3週間）になったら、サロンのLINE公式アカウントから自動で案内を送り、LINE内の予約ページで予約まで完結させる。

### 利用者
- **サロン**（1〜3人規模のオーナー）：スマホのブラウザで使う。ホーム画面に追加できる形（PWA）。
- **お客さま**：LINEの中だけで完結（LIFFは使わない。トークへの送信と、LINE内ブラウザで開く専用URL）。アプリのインストールやアカウント作成はさせない。
- **運営者（開発者本人）**：専用の管理画面だけを使う。

## 2. 技術スタック

- Next.js（App Router, TypeScript）＋ Tailwind CSS
- Supabase：Postgres、Auth、Storage（施術写真）、Row Level Security
- Vercel：ホスティング、Vercel Cron（毎日の自動処理）
- Stripe：Checkout、Billing（サブスク）、Customer Portal、Webhook
- LINE：Messaging API（各サロンのチャネル）のみ。LINEログインチャネル・LIFFは使わない
- メール送信：Resend など（運営者への日次レポート、サロンへの案内）

App Storeでは配布しない（課金ルールのため）。Webアプリとして提供する。

## 3. 画面一覧（最初の版）

### サロン用（/app）
1. ログイン・新規登録（Stripe Checkout完了後にアカウント作成）
2. 初期設定ウィザード：サロン名 → LINEチャネル接続（手順を画面と画像で案内）→ リペア日数の初期値 → 空き枠の登録
3. 顧客一覧（ふりがな順、検索：名前・ふりがな・電話）
4. 顧客詳細（カルテ）：基本情報、アレルギー・注意事項（目立つ位置）、パッチテスト日、来店履歴、LINE連携状態
5. 来店記録の入力：日付、メニュー、金額、マツエク設計（下記）、写真、メモ
6. 来店記録の保存後に「LINE連携QR」を表示（お客さま専用、ワンタイム）
7. 空き枠の管理：週ごとに時間枠を登録・削除（最初は簡単な作りでよい）
8. 予約一覧（今日・今週）
9. 来なくなったお客さまの一覧（45日以上来店なし）
10. 月次レポート：「案内から戻った人数・金額」「今月のLINE送信数 / 200」
11. 設定：リペア日数、案内文のテンプレート、プラン・請求（Stripe Customer Portalへのリンク）

### お客さま用（LIFFなし）
1. LINE連携：サロンが表示するQRを読み取ると、公式アカウントのトークに「連携コード XXXXXX」が入力された状態で開く。送信すると Webhook が受け取り、line_user_id と顧客を紐づけて応答メッセージで知らせる（応答メッセージは送信数に数えない）
2. 予約ページ（`/r/<token>`）：案内に入れた顧客専用の署名つきURL。トークで「予約」と送っても応答で届く。空き枠を選んで予約。完了はページ上に表示する（LINEの送信数を使わない）。カレンダー登録ボタンを出す

サロンの準備は、Messaging API のチャネルアクセストークンとチャネルシークレットを貼ることと、LINE Official Account Manager の応答設定（Webhookオン・応答メッセージオフ）だけ。応答設定は初期設定ウィザードで画像つきで案内し、確認コードの送信で設定できたことを確かめる。

### サロン側からの予約登録
電話やホットペッパーで受けた予約を、カルテや予約一覧から登録できる（空き枠がなくても日時を直接入力）。予約は日時（starts_at / ends_at）と受付経路（channel：line / phone / hotpepper / other）を持ち、空き枠は任意。登録した予約は「今日以降の予約あり」として扱い、リペア案内の対象から外す。重なる空き枠は自動で予約済みにする。案内の送信後14日以内に入った予約は、受付経路にかかわらず「案内からの予約」として数える。

### 運営者用（/admin、管理者のみ）
- MRR、有料店舗数、体験中の店舗数、体験→有料の転換率、月次の解約率
- 初期設定の完了率、直近7日に使った店舗の割合
- 店舗ごとの案内から戻った予約の件数、LINE送信数 / 200
- 解約リスクの店舗（7日ログインなし、初期設定が終わっていない、決済失敗）
- 申込経路（紹介コード・UTM）ごとの体験数と有料数
- **お客さまの個人情報（名前・カルテの中身）は表示しない。件数と利用状況だけ。**

## 4. マツエク設計（カルテの専門項目）

来店記録ごとに保存する（jsonbでよい）：
- ゾーン別の長さ（目頭／中央／目尻、左右）mm
- カール（J, B, C, CC, D, L, M など）、太さ（mm）、本数、カラー
- 使用グルー、施術メニュー（シングル／ボリューム／ラッシュリフト等）
- 次回への申し送り

顧客ごとに保存する：
- アレルギー・注意事項、パッチテスト実施日
- 要配慮情報（病歴・アレルギー）を記録する場合の「本人同意あり」チェック（同意がない場合は入力欄を無効化）

## 5. データモデル（目安）

- salons：id, owner_user_id, name, line_channel_id, line_channel_secret（暗号化）, line_access_token（暗号化）, default_repair_days（初期値21）, line_basic_id, line_webhook_verified_at, stripe_customer_id, subscription_status, trial_ends_at, referral_code, created_at
- customers：id, salon_id, name, name_kana, phone, birthday, memo, allergy_note, patch_test_on, sensitive_consent, line_user_id, line_blocked, repair_days（null ならサロンの初期値）, notify_opt_out, created_at
- visits：id, salon_id, customer_id, visited_at, menu, price, lash_design（jsonb）, note, booking_id（予約経由なら）
- visit_photos：id, visit_id, storage_path
- staff：id, salon_id, name, sort_order, is_active（全店舗に「オーナー」を自動作成）
- menus：id, salon_id, name, duration_min, price, repair_days, is_active, sort_order
- business_hours：salon_id, weekday, opens_at, closes_at, break_start, break_end ／ closures：id, salon_id, staff_id（空なら店舗全体）, starts_at, ends_at, reason
- slots：id, salon_id, staff_id, starts_at, ends_at, is_booked（予約から自動計算）
- bookings：id, salon_id, customer_id, staff_id, menu_id, slot_id（任意）, starts_at, ends_at, status, source（'reminder' | 'direct'）, channel（'line' | 'phone' | 'hotpepper' | 'other'）, note, reminder_id, created_at
- reminders：id, salon_id, customer_id, cycle_visit_id（どの来店に対する案内か）, sent_at, status
- link_tokens：id, salon_id, customer_id, token, expires_at, used_at
- line_usage：salon_id, month, push_count
- events：id, salon_id, type, props（jsonb）, created_at（login, visit_created, booking_created, reminder_sent など）
- admins：user_id

Row Level Securityで、サロンは自分の salon_id の行しか読めないこと。

**二重予約の防止**：同じスタッフの有効な予約（confirmed / completed）は、時間が重なると登録できない（DBの排他制約 `bookings_no_overlap`）。アプリ側の確認に頼らない。

**テスト**：`npm test`（単体）、`npm run test:db`（RLS・二重予約・配信対象など。`TEST_DATABASE_URL` が必要）。マイグレーションを変えたら `npm run db:bundle` で `supabase/setup_all.sql` も更新する。

## 6. リペア案内（毎朝の自動処理）

Vercel Cronで毎日 10:00（日本時間）に実行。各サロンについて、次の条件を**すべて**満たす顧客を抽出する：
1. 最新の来店日 + リペア周期 ≦ 今日（日本時間）。周期の優先順位：来店記録の次回周期 → 顧客の repair_days → メニューの repair_days → サロンの初期値
2. 今日以降の予約がない
3. その最新来店（cycle_visit_id）に対する案内をまだ送っていない
4. line_user_id がある、ブロックされていない、配信に同意している（notify_consent_at）、配信停止（notify_opt_out）でない、アーカイブされていない

見つかった顧客に Messaging API の Push で1通送る（Flex Message：サロン名、前回来店日、「空き枠を見て予約する」ボタン → そのお客さま専用の署名つき予約URL `/r/<token>`、有効期限30日）。

制約：
- 送信は 10:00〜20:00 の間だけ
- 月の送信上限は**店舗ごと**（salons.monthly_push_limit、初期値190）。リペアコールの push_count と、LINE側の当月利用数（Messaging API の quota/consumption）の多いほうで判定し、上限に達したら止めてサロンに知らせる
- お客さまがトークで「配信停止」と送ると止まり、「配信再開」で戻る（応答メッセージで返すので送信数に数えない）
- 予約の前日リマインドは店舗ごとにオン/オフ（**初期値オフ**）。前日の10〜19時から店舗が選んだ時刻に送る（1時間ごとの自動処理：GitHub Actions `hourly-cron`）。送る直前に予約を読み直し、変更・キャンセルを反映。同じ予約・同じ日時には1回だけ（booking_reminders）
- 来なくなったお客さまへの自動配信は店舗ごとにオン/オフ（**初期値オフ**）。最終来店からの日数（最大3段階、30〜365日、初期値45・60・90）で毎朝のリペア案内のあとに送る。同じ来店・同じ段階には1回、まとめて過ぎても1通、最後の段階＋14日を過ぎた人・直近14日に案内を送った人には送らない（lapsed_messages / due_lapsed_messages）
- キャンセル待ちは店舗ごとにオン/オフ（**初期値オフ**）。お客さまが予約ページで期間（60日以内）と時間帯を登録（1人1件）。キャンセル・変更で空き枠ができたら、条件に合う人に登録順で最大3人へ案内（同じ空きは同じ人に1回。waitlist_entries / waitlist_notifications / waitlist_matches）。予約すると自動で閉じる
- 配信の優先順位：リペア案内が最優先。前日リマインドなど優先度の低い配信は、月の残りが上限の15%（最低10通）以下になったら止める（`lowPriorityAllowed`）
- unfollow の Webhook を受けたら line_blocked = true
- 失敗はリトライ1回（X-Line-Retry-Key で二重送信を防ぐ）、失敗内容は events と reminders.last_error に記録。送信中のまま残った案内は翌日に再試行

**成果の数え方**：案内の送信後14日以内に入った予約を「案内からの予約」とし、その予約の来店記録の金額を月次レポートに合算する。

## 7. Stripe

- 価格：月額 7,480円（税込）、初期費用0円、14日間の無料体験（カード登録あり。日数は運営設定で変更可）。年額 74,800円も用意。
- **ベータ版**：運営者が発行する招待コード（`/beta?invite=…`）で、カード登録なし・30日無料・5店舗まで。期限後に自動課金はしない。有料プランに申し込まなければ読み取り専用 → 90日保持（CSV書き出し可）→ 削除（7日前に通知。実際の削除は `DATA_DELETION_ENABLED=true` のときだけ）
- LPの「無料で試す」→ Checkout → Webhook（checkout.session.completed）でサロンのアカウントを作成し、初期設定の案内メールを送る
- customer.subscription.updated / deleted、invoice.payment_failed / paid / created、charge.refunded、charge.dispute.created を受ける。イベントは stripe_events で重複処理を防ぎ、届く順番が前後しても状態が戻らないようにする。請求は invoices に保存
- 支払い状態が無効になったら、サロン画面を読み取り専用にし、自動案内を止める
- カード変更・領収書・解約は Customer Portal に任せる
- **紹介制度**：紹介されたサロンの初回の有料決済（0円を超えるもの）が完了したら、紹介したサロンに「1か月無料」を1つ付与（referral_credits の台帳。上限なし、12店舗で12か月）。月額は次回以降の請求を1回ずつ0円に、年額は1か月あたり6,233円（12か月分なら全額）を次回の請求から差し引く（invoice.created で値引き行を追加）。返金・チャージバックで取り消し。紹介されたサロンは初月割引（運営設定でオン/オフ）。規約は `/legal/referral`

## 8. セキュリティと法務

- LINEのトークン類はアプリ側で暗号化して保存（鍵は環境変数）
- 環境変数・秘密情報は絶対にコミットしない（.env.local、.gitignore）
- 運営者の管理画面は admins テーブルにあるユーザーだけが開ける
- 特定商取引法の表記、利用規約（ベータ・データ保持を含む）、紹介制度の規約、プライバシーポリシーのページを用意する（【要記入】の箇所と専門家の確認が残っている）
- 重要な操作（削除・書き出し・設定変更）は audit_logs に記録。ログイン・新規登録・ベータ登録・お客さまの予約操作にはレート制限（rate_limits）
- 運用手順（バックアップ・障害対応）は `docs/operations.md`、リリース計画と運営者の作業一覧は `docs/release-plan.md`
- **全テーブルでRLSが有効であること、他店のデータが見えないことは `supabase/tests/97_isolation_sweep.test.sql` が機械的に確認する**。テーブルを追加したら、このテストが通ることを必ず確認する

## 9. 進め方（約4週間）

- **1週目**：プロジェクト作成、Supabaseのスキーマとセキュリティ設定、サロンのログイン、顧客一覧・カルテ・来店記録（マツエク設計つき）
- **2週目**：LINEチャネル接続、LINE連携（QR）、空き枠と予約ページ、Webhook（follow/unfollow）
- **3週目**：毎朝のリペア案内、月次レポート、Stripe（Checkout・Webhook・Portal・紹介クーポン）
- **4週目**：運営者の管理画面、日次レポートのメール、初期設定ウィザードの仕上げ、本番環境（Vercel）への公開、ベータ用の招待

各段階の終わりに、動くものを開発者本人が確認できる状態にすること。

## 10. 作業ルール

- 日本語のUI。スマホ（幅375px）で使いやすいことを最優先
- 大きな変更の前に、方針と変更するファイルを短く説明してから進める
- 外部サービスの設定（Supabase、Stripe、LINE）が必要な場面では、開発者が画面上で何をすればいいかを手順で示す
- テスト用のデータ（サロン1件、顧客10人、来店記録）を作るスクリプトを用意する
