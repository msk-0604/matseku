import { stripHonorific } from "./text";

export const DEFAULT_LAPSED_TEMPLATE =
  "{名前}さま、お元気ですか？前回のご来店から{経過日数}日が経ちました。\nまつげの状態が気になったら、お気軽にご予約ください。";

export function renderLapsedText(template: string | null, v: { name: string; salonName: string; days: number }): string {
  return (template?.trim() || DEFAULT_LAPSED_TEMPLATE)
    .replaceAll("{名前}", stripHonorific(v.name))
    .replaceAll("{サロン名}", v.salonName)
    .replaceAll("{経過日数}", String(v.days))
    .slice(0, 1000);
}
