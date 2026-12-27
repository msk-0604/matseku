import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireSalon } from "@/lib/auth";
import { DEFAULT_BOOKING_REMINDER_TEMPLATE } from "@/lib/booking-reminder";
import { DEFAULT_LAPSED_TEMPLATE } from "@/lib/lapsed-text";
import { ActionForm } from "@/components/action-form";
import { PageLoading } from "@/components/loading";
import { formatDateLong, jstDate } from "@/lib/date";
import { openBillingPortal, saveBookingReminder, saveLapsedMessage, saveWaitlist, cancelWaitlistEntry, saveSalonSettings, startUpgradeCheckout } from "./actions";
import { TemplateForm } from "./template-form";

export const metadata: Metadata = { title: "設定" };

export default function SettingsPage() {
  return (
    <>
      <h1 className="mb-4 text-xl font-bold">設定</h1>
      <Suspense fallback={<PageLoading />}>
        <Settings />
      </Suspense>
    </>
  );
}

const STATUS_LABEL: Record<string, string> = {
  trialing: "無料体験中",
  active: "ご契約中",
  past_due: "お支払い確認中",
  canceled: "解約済み",
  beta: "ベータ版（無料）",
  beta_expired: "ベータ版の無料期間終了（読み取り専用）",
  unpaid: "未払い",
  incomplete: "手続き未完了",
  incomplete_expired: "手続き期限切れ",
  paused: "一時停止中",
};

async function Settings() {
  const { salon } = await requireSalon();
  const connected = Boolean(salon.line_connected_at);
  return (
    <div className="space-y-4">
      <Link href="/app/setup" className="text-sm text-brand-600">初期設定の進み具合を見る →</Link>
      <Link href="/app/settings/line" className="card flex items-center justify-between gap-3 active:bg-neutral-50">
        <div>
          <div className="font-bold">LINE公式アカウントの接続</div>
          <div className="text-sm text-neutral-600">
            {connected ? `接続済み：${salon.line_bot_name ?? ""}${salon.line_webhook_verified_at ? "" : "（応答設定の確認がまだです）"}` : "まだ接続されていません"}
          </div>
        </div>
        <span className={`chip shrink-0 ${connected && salon.line_webhook_verified_at ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"}`}>
          {connected && salon.line_webhook_verified_at ? "OK" : "要設定"}
        </span>
      </Link>

      <nav className="card divide-y divide-neutral-100 p-0">
        {[
          ["/app/settings/menus", "施術メニュー", "施術時間・料金・リペア周期"],
          ["/app/settings/hours", "営業時間・休業日", "営業時間、休憩、臨時休業、受付締切"],
          ["/app/settings/staff", "スタッフ", "スタッフごとに予約を管理"],
          ["/app/referral", "お知り合いのサロンを紹介", "1店舗の紹介で1か月無料（12店舗で1年間無料）"],
          ["/app/feedback", "ご意見・不具合の報告", "改善のためのご意見をお送りください"],
          ["/app/settings/data", "データとアカウント", "CSVの書き出し・データの保持・退会・操作の記録"],
        ].map(([href, title, sub]) => (
          <Link key={href} href={href} className="flex items-center justify-between px-4 py-3 active:bg-neutral-50">
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-xs text-neutral-500">{sub}</span>
            </span>
            <span className="text-neutral-400">›</span>
          </Link>
        ))}
      </nav>

      <section className="card">
        <h2 className="mb-3 font-bold">サロン情報</h2>
        <ActionForm action={saveSalonSettings} submitLabel="保存する">
          <div>
            <label htmlFor="name" className="label">サロン名（LINEの案内に表示されます）</label>
            <input id="name" name="name" required defaultValue={salon.name} className="input" />
          </div>
          <div>
            <label htmlFor="default_repair_days" className="label">リペア日数の初期値</label>
            <div className="flex items-center gap-2">
              <input id="default_repair_days" name="default_repair_days" inputMode="numeric" required defaultValue={salon.default_repair_days} className="input w-24" />
              <span className="text-sm text-neutral-600">日（前回の来店からこの日数でリペア案内）</span>
            </div>
          </div>
          <div>
            <label htmlFor="monthly_push_limit" className="label">LINEの月間送信上限</label>
            <div className="flex items-center gap-2">
              <input id="monthly_push_limit" name="monthly_push_limit" inputMode="numeric" required defaultValue={salon.monthly_push_limit} className="input w-28" />
              <span className="text-sm text-neutral-600">通（この数に達したら、その月の自動案内を止めます）</span>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              LINE公式アカウントの無料プランは月200通です（初期値190通）。有料プランにした場合は、その通数より少し少ない数にしてください。手動で送ったメッセージも数に含めて判定します。
            </p>
          </div>
          <div>
            <label htmlFor="lapsed_days" className="label">「来なくなったお客さま」とみなす日数</label>
            <div className="flex items-center gap-2">
              <input id="lapsed_days" name="lapsed_days" inputMode="numeric" required defaultValue={salon.lapsed_days} className="input w-24" />
              <span className="text-sm text-neutral-600">日以上ご来店がない</span>
            </div>
          </div>
        </ActionForm>
      </section>

      <Suspense>
        <BookingReminderSettings />
      </Suspense>
      <Suspense>
        <WaitlistSettings />
      </Suspense>
      <Suspense>
        <LapsedMessageSettings />
      </Suspense>

      <section className="card">
        <h2 className="mb-1 font-bold">リペア案内の文面</h2>
        <p className="mb-3 text-sm text-neutral-600">毎朝10時ごろ、リペア時期のお客さまにLINEで届きます。</p>
        <TemplateForm initial={salon.reminder_template} salonName={salon.name} />
      </section>

      <section id="billing" className="card scroll-mt-20 space-y-3">
        <h2 className="font-bold">プラン・お支払い</h2>
        <p className="text-sm">
          {STATUS_LABEL[salon.subscription_status] ?? salon.subscription_status}
          {salon.plan && `（${salon.plan === "yearly" ? "年額" : "月額"}プラン）`}
          {salon.subscription_status === "trialing" && salon.trial_ends_at && (
            <span className="block text-neutral-600">無料体験は {formatDateLong(jstDate(salon.trial_ends_at))} まで</span>
          )}
        </p>
        {(salon.subscription_status === "beta" || salon.subscription_status === "beta_expired") && (
          <p className="text-sm text-neutral-700">
            {salon.subscription_status === "beta" && salon.beta_ends_at
              ? `無料期間は ${formatDateLong(jstDate(new Date(new Date(salon.beta_ends_at).getTime() - 1).toISOString()))} までです。`
              : salon.data_retain_until
                ? `データは ${formatDateLong(jstDate(salon.data_retain_until))} まで保持しています。`
                : ""}
            自動で課金されることはありません。続けてお使いいただく場合は、下からお申し込みください。
          </p>
        )}
        {salon.stripe_subscription_id && ["active", "trialing", "past_due"].includes(salon.subscription_status) ? (
          <form action={openBillingPortal}>
            <button className="btn-secondary w-full">カード変更・領収書・解約</button>
          </form>
        ) : salon.stripe_subscription_id || salon.subscription_status.startsWith("beta") || salon.subscription_status === "canceled" ? (
          <div className="space-y-2">
            <form action={startUpgradeCheckout.bind(null, "monthly")}>
              <button className="btn-primary w-full">月額プランで続ける（7,480円・税込）</button>
            </form>
            <form action={startUpgradeCheckout.bind(null, "yearly")}>
              <button className="btn-secondary w-full">年額プランで続ける（74,800円・税込／2か月分お得）</button>
            </form>
            <p className="text-xs text-neutral-500">
              お支払い画面（Stripe）でカードを登録すると有料プランが始まります。{salon.subscription_status === "beta" ? "無料期間が2日以上残っている場合、課金は無料期間の終了後から始まります。" : ""}
            </p>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">お支払い情報が登録されていません（テスト用アカウント）</p>
        )}
      </section>


      <nav className="flex flex-wrap gap-x-4 gap-y-2 pt-2 text-xs text-neutral-500">
        <Link href="/legal/tokushoho">特定商取引法に基づく表記</Link>
        <Link href="/legal/terms">利用規約</Link>
        <Link href="/legal/referral">紹介制度の規約</Link>
        <Link href="/legal/privacy">プライバシーポリシー</Link>
      </nav>
    </div>
  );
}

/** 予約の前日リマインド（新しい列はここだけで読む。DBの更新前でも、ほかの設定画面は動くように） */
async function BookingReminderSettings() {
  const { supabase, salon } = await requireSalon();
  const { data, error } = await supabase
    .from("salons")
    .select("booking_reminder_enabled, booking_reminder_hour, booking_reminder_template")
    .eq("id", salon.id)
    .maybeSingle<{ booking_reminder_enabled: boolean; booking_reminder_hour: number; booking_reminder_template: string | null }>();
  return (
    <section className="card">
      <h2 className="mb-1 font-bold">予約の前日リマインド（LINE）</h2>
      {error || !data ? (
        <p className="text-sm text-neutral-500">準備中です（もうしばらくお待ちください）。</p>
      ) : (
        <ActionForm action={saveBookingReminder} submitLabel="保存する">
          <p className="text-sm text-neutral-600">
            予約の前日に、お客さまのLINEへ日時とメニューをお知らせします。変更・キャンセルは送る直前の予約内容が反映されます。
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="booking_reminder_enabled" defaultChecked={data.booking_reminder_enabled} className="size-5" />
            前日リマインドを送る
          </label>
          <div>
            <label htmlFor="booking_reminder_hour" className="label">送る時刻（予約の前日）</label>
            <select id="booking_reminder_hour" name="booking_reminder_hour" defaultValue={data.booking_reminder_hour} className="input w-32">
              {Array.from({ length: 10 }, (_, i) => i + 10).map((h) => <option key={h} value={h}>{h}時ごろ</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="booking_reminder_template" className="label">文面（空欄なら標準の文面）</label>
            <textarea id="booking_reminder_template" name="booking_reminder_template" rows={4} maxLength={300} defaultValue={data.booking_reminder_template ?? ""} placeholder={DEFAULT_BOOKING_REMINDER_TEMPLATE} className="input text-sm" />
            <p className="mt-1 text-xs text-neutral-500">使える差し込み：{"{名前}"}（さまは自動で付けません）・{"{日時}"}・{"{メニュー}"}・{"{サロン名}"}。最後に、予約の確認・変更のリンクが自動で付きます。</p>
          </div>
          <p className="rounded bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
            1件の予約につき、LINEの送信数を1通使います。リペア案内を優先するため、月の残りが少なくなる（上限の15%・最低10通）とリマインドは止まります。配信停止・ブロック中・LINE未連携のお客さまには送りません。
          </p>
        </ActionForm>
      )}
    </section>
  );
}

/** 来なくなったお客さまへの自動配信（新しい列はここだけで読む） */
async function LapsedMessageSettings() {
  const { supabase, salon } = await requireSalon();
  const { data, error } = await supabase
    .from("salons")
    .select("lapsed_message_enabled, lapsed_message_steps, lapsed_message_template")
    .eq("id", salon.id)
    .maybeSingle<{ lapsed_message_enabled: boolean; lapsed_message_steps: number[]; lapsed_message_template: string | null }>();
  return (
    <section className="card">
      <h2 className="mb-1 font-bold">来なくなったお客さまへの自動配信</h2>
      {error || !data ? (
        <p className="text-sm text-neutral-500">準備中です（もうしばらくお待ちください）。</p>
      ) : (
        <ActionForm action={saveLapsedMessage} submitLabel="保存する">
          <p className="text-sm text-neutral-600">リペア案内のあとも予約がないお客さまに、最終来店からの日数に合わせて、朝10時ごろにLINEでお声がけします。</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="lapsed_message_enabled" defaultChecked={data.lapsed_message_enabled} className="size-5" />
            自動で配信する
          </label>
          <div>
            <label htmlFor="lapsed_message_steps" className="label">最終来店から何日で送るか（3つまで）</label>
            <input id="lapsed_message_steps" name="lapsed_message_steps" defaultValue={data.lapsed_message_steps.join(",")} placeholder="45,60,90" className="input w-48" />
          </div>
          <div>
            <label htmlFor="lapsed_message_template" className="label">文面（空欄なら標準の文面）</label>
            <textarea id="lapsed_message_template" name="lapsed_message_template" rows={4} maxLength={300} defaultValue={data.lapsed_message_template ?? ""} placeholder={DEFAULT_LAPSED_TEMPLATE} className="input text-sm" />
            <p className="mt-1 text-xs text-neutral-500">使える差し込み：{"{名前}"}・{"{経過日数}"}・{"{サロン名}"}。予約ボタンが自動で付きます。</p>
          </div>
          <ul className="space-y-1 rounded bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
            <li>・同じ来店に対して、それぞれの日数で1回だけ送ります。何段階もまとめて過ぎていても、送るのは1通です。</li>
            <li>・直近14日以内にリペア案内などを送ったお客さま、予約があるお客さま、配信停止・ブロック中・LINE未連携のお客さまには送りません。</li>
            <li>・最後の日数を14日以上過ぎたお客さまには送りません（ずっと前のお客さまに急に届かないように）。</li>
            <li>・1人につきLINEの送信数を1通使います。リペア案内を優先するため、月の残りが少なくなると止まります。</li>
          </ul>
        </ActionForm>
      )}
    </section>
  );
}

const PREF_LABEL: Record<string, string> = { any: "いつでも", morning: "午前", afternoon: "午後", evening: "夕方以降" };

/** キャンセル待ち（新しい列・テーブルはここだけで読む） */
async function WaitlistSettings() {
  const { supabase, salon } = await requireSalon();
  const { data, error } = await supabase.from("salons").select("waitlist_enabled").eq("id", salon.id).maybeSingle<{ waitlist_enabled: boolean }>();
  const { data: entries } = error
    ? { data: null }
    : await supabase
        .from("waitlist_entries")
        .select("id, date_from, date_to, time_pref, notify_count, customers(name)")
        .eq("salon_id", salon.id)
        .eq("status", "active")
        .order("created_at")
        .limit(50);
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  return (
    <section className="card">
      <h2 className="mb-1 font-bold">キャンセル待ち・空き枠の案内</h2>
      {error || !data ? (
        <p className="text-sm text-neutral-500">準備中です（もうしばらくお待ちください）。</p>
      ) : (
        <>
          <ActionForm action={saveWaitlist} submitLabel="保存する">
            <p className="text-sm text-neutral-600">お客さまが予約ページからキャンセル待ちを登録できます。キャンセルや日時の変更で空き枠ができたら、条件に合うお客さま（登録順に3人まで）へLINEでお知らせし、予約ページから先着順で予約できます。</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="waitlist_enabled" defaultChecked={data.waitlist_enabled} className="size-5" />
              キャンセル待ちを受け付ける
            </label>
            <p className="rounded bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">お知らせ1人につきLINEの送信数を1通使います。同じ空きを同じお客さまに2回送ることはありません。夜（20時〜翌10時）に空いた分は、朝10時以降にお知らせします。同じ時間に2件の予約が入ることはありません。</p>
          </ActionForm>
          {entries && entries.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-sm font-bold">登録中（{entries.length}人）</p>
              <ul className="divide-y divide-neutral-100 text-sm">
                {entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {(e.customers as unknown as { name: string } | null)?.name ?? "—"}
                      <span className="ml-2 text-xs text-neutral-500">{md(e.date_from as string)}〜{md(e.date_to as string)}・{PREF_LABEL[e.time_pref as string]}{(e.notify_count as number) > 0 ? `・案内${e.notify_count}回` : ""}</span>
                    </span>
                    <form action={cancelWaitlistEntry.bind(null, e.id as string)}>
                      <button className="shrink-0 whitespace-nowrap text-xs text-neutral-500 underline">取り消す</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
