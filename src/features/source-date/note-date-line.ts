// 紙や文書ファイルの題の下に出す、ノートの日付の 1 行
//
// 紙の上の日付は「実験した日」と読まれるので、書き出した瞬間の時刻ではなくノートの日付を出す。
// 資料の日付があればそれ、無ければ作成日。画面の題の下（SourceDateLine）と同じ言葉を添える。
// 印刷・改ページの目安・Word が同じ文字を使う。

import { t } from "../../i18n";
import { formatDate } from "../../lib/format-datetime";

/** どちらの日付も無ければ "" */
export function noteDateLine(dates: { sourceDate?: string; createdAt?: string }): string {
  if (dates.sourceDate) return `${t("sourceDate.short")} ${dates.sourceDate}`;
  const created = dates.createdAt ? formatDate(dates.createdAt) : "";
  return created ? `${t("sourceDate.created")} ${created}` : "";
}
