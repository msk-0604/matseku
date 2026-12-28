import type { Metadata } from "next";

export const metadata: Metadata = { title: "特定商取引法に基づく表記" };

const ROWS: [string, string][] = [
  ["販売事業者", "山本真樹（屋号：Stark Lab）"],
  ["運営責任者", "山本真樹"],
  ["所在地", "滋賀県大津市坂本6丁目15-28"],
  ["電話番号", "080-9064-0604（受付時間：平日10:00〜18:00）"],
  ["メールアドレス", "yamamasaki0604@icloud.com"],
  ["販売価格", "月額プラン 7,480円（税込）／年額プラン 74,800円（税込）。初期費用はかかりません。"],
  ["商品代金以外の必要料金", "インターネット接続料金・通信料金はお客さまのご負担となります。LINE公式アカウントの有料プランをご利用の場合、その料金はLINEヤフー株式会社に別途お支払いいただきます。"],
  ["お支払い方法", "クレジットカード（Stripe社の決済サービスを利用）"],
  ["お支払い時期", "14日間の無料体験終了日に初回のお支払いが発生し、以後は月額プランは毎月、年額プランは毎年、同じ日に自動で更新・請求されます。"],
  ["ベータ版", "当方が招待した店舗は、クレジットカードの登録なしで原則30日間無料でご利用いただけます。期間終了後に自動で課金されることはありません。"],
  ["サービスの提供時期", "お申し込み手続きの完了後、すぐにご利用いただけます。"],
  ["解約・返金", "いつでも管理画面（設定 → プラン・お支払い）から解約できます。解約は現在の請求期間の終了時に適用され、期間途中の解約による日割りの返金はいたしません。無料体験期間中に解約した場合、料金は発生しません。"],
  ["動作環境", "最新版の Safari（iOS）、Google Chrome（Android／PC）。お客さま用ページは LINE アプリ内で動作します。"],
];

export default function TokushohoPage() {
  return (
    <>
      <h1>特定商取引法に基づく表記</h1>
      <table className="w-full border-collapse text-sm">
        <tbody>
          {ROWS.map(([k, v]) => (
            <tr key={k} className="flex flex-col border-b border-neutral-200 py-3 align-top sm:table-row sm:py-0">
              <th className="pb-1 text-left font-semibold sm:w-44 sm:py-3 sm:pr-3">{k}</th>
              <td className="sm:py-3">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
