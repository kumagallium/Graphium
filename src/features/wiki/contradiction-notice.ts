// 自動の点検（取り込み直後・起動時）が見つけた「食い違い」の知らせ方。
//
// 食い違いは処理の失敗ではない（条件や測り方が違うだけで、両方正しいこともある）。
// 失敗と同じ赤い項目で出すと、直せない・閉じるしかない知らせになるので、
// 件数だけの案内 1 行にして、手当てのできる手入れ画面へつなぐ。

import type { LintIssue, LintReport } from "../../server/services/wiki-linter";
import type { IngestToastItem } from "./IngestToast";
import { leftoverReport } from "./auto-tidy";

/** 何度点検しても 1 行に保つための、トースト項目の固定 id */
export const CONTRADICTION_NOTICE_ID = "lint-contradictions";

/**
 * 両方のページに相手の見方を書き終えている（おまかせで整えた）食い違いを、点検結果から除く。
 * 割れていること自体が知識として残っているので、点検のたびに知らせ直さない。
 * 判定は planAutoTidy の isReconciled と同じ（2 ページの組で、双方向に書いてあること）。
 */
export async function dropReconciledContradictions(
  report: LintReport,
  loadReconciledWith: (wikiId: string) => Promise<readonly string[]>,
): Promise<LintReport> {
  const cache = new Map<string, Promise<readonly string[]>>();
  const reconciledWith = (id: string) => {
    let p = cache.get(id);
    if (!p) {
      // 読めないページは「書き終えていない」とみなす（知らせる側に倒す）
      p = loadReconciledWith(id).catch(() => []);
      cache.set(id, p);
    }
    return p;
  };
  const isReconciled = async (issue: LintIssue): Promise<boolean> => {
    if (issue.type !== "contradiction") return false;
    const ids = [...new Set(issue.affectedWikiIds)];
    if (ids.length !== 2) return false;
    const [a, b] = ids;
    return (await reconciledWith(a)).includes(b) && (await reconciledWith(b)).includes(a);
  };
  const reconciled = await Promise.all(report.issues.map(isReconciled));
  if (!reconciled.some(Boolean)) return report;
  return leftoverReport(report, report.issues.map((_, idx) => idx).filter((idx) => !reconciled[idx]));
}

/** 食い違いの案内 1 行。0 件なら null */
export function contradictionNoticeItem(
  report: LintReport,
  labels: { title: (count: number) => string; notice: string; action: string },
  onOpen: () => void,
): IngestToastItem | null {
  const count = report.issues.filter((i) => i.type === "contradiction").length;
  if (count === 0) return null;
  return {
    id: CONTRADICTION_NOTICE_ID,
    // 失敗ではないので error にしない（赤くならず、ほかに失敗が無ければ自動で閉じる）
    status: "success",
    noteTitle: labels.title(count),
    notice: labels.notice,
    action: { label: labels.action, onClick: onOpen },
    // 案内の行なので、見出しの「N 件生成」には数えない
    excludeFromCount: true,
  };
}
