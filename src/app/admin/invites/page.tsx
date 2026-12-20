import { Suspense } from "react";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin-auth";
import { betaDaysLeft } from "@/lib/billing";
import { formatDate, jstDate, todayJst } from "@/lib/date";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBaseUrl } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { CopyField } from "@/components/copy-field";
import { createInvite, extendBeta, setInviteDisabled } from "./actions";

export const metadata: Metadata = { title: "ベータ招待" };

const STATUS: Record<string, string> = { beta: "ベータ中", beta_expired: "ベータ終了", trialing: "体験中", active: "有料", past_due: "支払い遅れ", canceled: "解約" };

export default function InvitesPage() {
  return (
    <div className="space-y-8 pt-4">
      <section className="card max-w-md">
        <h2 className="mb-2 font-bold">招待コードを作る</h2>
        <ActionForm action={createInvite} submitLabel="作成する">
          <div>
            <label htmlFor="mode" className="label">種類</label>
            <select id="mode" name="mode" defaultValue="beta" className="input">
              <option value="beta">ベータ版（カード登録なし・自動課金なし）</option>
              <option value="trial">正式版の無料体験を延長（カード登録あり）</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="trial_days" className="label">無料期間（日）</label>
              <input id="trial_days" name="trial_days" type="number" defaultValue={30} min={1} max={730} className="input" />
            </div>
            <div>
              <label htmlFor="max_uses" className="label">使える店舗数</label>
              <input id="max_uses" name="max_uses" type="number" defaultValue={5} min={1} max={1000} className="input" />
            </div>
          </div>
          <div>
            <label htmlFor="expires_on" className="label">招待コードの有効期限（空欄なら無期限）</label>
            <input id="expires_on" name="expires_on" type="date" className="input" />
          </div>
          <div>
            <label htmlFor="code" className="label">コード（空欄なら自動）</label>
            <input id="code" name="code" className="input font-mono uppercase" placeholder="BETA..." />
          </div>
          <div>
            <label htmlFor="note" className="label">メモ（誰に渡したか など）</label>
            <input id="note" name="note" className="input" />
          </div>
        </ActionForm>
      </section>
      <Suspense fallback={<p className="text-sm text-neutral-400">読み込み中…</p>}>
        <InviteList />
      </Suspense>
    </div>
  );
}

async function InviteList() {
  await requireAdmin();
  const admin = createAdminClient();
  const base = await getBaseUrl();
  const today = todayJst();
  const [{ data: invites }, { data: salons }] = await Promise.all([
    admin.from("beta_invites").select("code, mode, trial_days, max_uses, used_count, note, expires_at, disabled_at, created_at").order("created_at", { ascending: false }).limit(200),
    admin.from("salons").select("id, name, subscription_status, beta_invite_code, beta_started_at, beta_ends_at, stripe_subscription_id, created_at").not("beta_invite_code", "is", null).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (!invites?.length) return <p className="text-sm text-neutral-500">まだ招待コードはありません</p>;

  return (
    <ul className="space-y-4">
      {invites.map((i) => {
        const used = (salons ?? []).filter((s) => s.beta_invite_code === i.code);
        const expired = i.expires_at && new Date(i.expires_at) < new Date();
        const url = i.mode === "beta" ? `${base}/beta?invite=${i.code}` : `${base}/?invite=${i.code}#pricing`;
        return (
          <li key={i.code} className={`card space-y-3 ${i.disabled_at || expired ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-baseline gap-2 text-sm">
              <b className="font-mono">{i.code}</b>
              <span className="chip bg-neutral-100 text-neutral-700">{i.mode === "beta" ? "ベータ（カード不要）" : "体験延長"}</span>
              <span>無料 {i.trial_days}日</span>
              <span className={i.used_count >= i.max_uses ? "text-red-600" : ""}>利用 {i.used_count} / {i.max_uses}店</span>
              {i.expires_at && <span>期限 {formatDate(jstDate(new Date(new Date(i.expires_at).getTime() - 1).toISOString()), today)}</span>}
              {i.disabled_at && <span className="chip bg-red-100 text-red-700">無効</span>}
              {expired && <span className="chip bg-neutral-200 text-neutral-600">期限切れ</span>}
              {i.note && <span className="text-neutral-500">{i.note}</span>}
              <form action={setInviteDisabled.bind(null, i.code, !i.disabled_at)} className="ml-auto">
                <button className="text-xs text-neutral-500 underline">{i.disabled_at ? "有効に戻す" : "無効にする"}</button>
              </form>
            </div>
            <CopyField value={url} />
            {used.length > 0 && (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-neutral-500">
                  <tr><th className="py-1">店舗</th><th>状態</th><th>開始</th><th>終了</th><th>有料移行</th><th /></tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {used.map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 font-semibold">{s.name}</td>
                      <td>{STATUS[s.subscription_status] ?? s.subscription_status}{s.subscription_status === "beta" && s.beta_ends_at ? `（あと${betaDaysLeft(s.beta_ends_at)}日）` : ""}</td>
                      <td>{s.beta_started_at ? formatDate(jstDate(s.beta_started_at), today) : "—"}</td>
                      <td>{s.beta_ends_at ? formatDate(jstDate(new Date(new Date(s.beta_ends_at).getTime() - 1).toISOString()), today) : "—"}</td>
                      <td>{s.stripe_subscription_id ? "済" : "未"}</td>
                      <td className="text-right">
                        {["beta", "beta_expired"].includes(s.subscription_status) && (
                          <span className="flex justify-end gap-2 text-xs">
                            {[7, 30].map((d) => (
                              <form key={d} action={extendBeta.bind(null, s.id, d)}>
                                <button className="text-brand-600 underline">+{d}日</button>
                              </form>
                            ))}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        );
      })}
    </ul>
  );
}
