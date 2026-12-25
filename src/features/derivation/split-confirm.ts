// ノートを分ける前に出す確認の文。主の画面と横の画面で同じ文を使う。

import { t } from "../../i18n";

/** 失うものを 1 行ずつ並べた文。失うものが無ければ null（聞かずに分ける） */
export function splitConfirmMessage(plan: {
  lostOrders: { from: string; to: string }[];
  droppedLinks: number;
  calcAtRisk: number;
}): string | null {
  const lines = plan.lostOrders.map(({ from, to }) =>
    t("step.splitConfirmOrder", { from: from || t("nav.untitled"), to: to || t("nav.untitled") }),
  );
  if (plan.droppedLinks > 0) lines.push(t("step.splitConfirmLinks", { count: String(plan.droppedLinks) }));
  if (plan.calcAtRisk > 0) lines.push(t("step.splitConfirmCalcs", { count: String(plan.calcAtRisk) }));
  return lines.length > 0 ? [t("step.splitConfirm"), ...lines].join("\n") : null;
}
