// 表を包む枠の幅に応じて、隠す列の数を決めるフック（判定の中身は lib/responsive-columns）
//
// 使い方:
//   const cols = useResponsiveColumns(plan);
//   <table ref={cols.tableRef} style={{ minWidth: tableMinWidth(plan, cols.allHidden) }}>
//     <th className={cn("…", cols.hidden.has("author") && "hidden")} />
//
// 枠 = 表の親要素（overflow-auto の器）。ビューポートではなく枠を測るので、サイドバーを
// 畳んだときなどにも効く（サイドピークは枠の上に重なるだけで幅を変えないので、影響しない）。測るのは offsetWidth（スクロールバーを含む）から
// padding を引いた値で、縦スクロールの出入りで値が変わらない。だから隠す/戻すの往復
// （隠す → 行が低くなる → スクロールバーが消える → 幅が増えて戻す → …）が起きない。

import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import {
  resolveHiddenCount,
  resolveLastResortCount,
  tableMinWidth,
  type ColumnPlan,
} from "../lib/responsive-columns";

export function useResponsiveColumns<K extends string>(plan: ColumnPlan<K>) {
  const [table, setTable] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(0);
  const [lastCount, setLastCount] = useState(0);
  // plan は毎回の描画で作り直されるので、中身の同一性で effect を回す
  const planKey = `${plan.baseWidth}|${plan.hideable.map((c) => `${c.key}:${c.width}`).join(",")}|${(plan.lastResort ?? []).map((c) => c.key).join(",")}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stablePlan = useMemo(() => plan, [planKey]);

  const tableRef = useCallback((el: HTMLElement | null) => setTable(el), []);

  // 描画の前に測る（先に全列を描くと、開いた瞬間に列がちらつく）
  useLayoutEffect(() => {
    const frame = table?.parentElement;
    if (!frame) {
      setCount(0);
      setLastCount(0);
      return;
    }
    const measure = () => {
      const cs = getComputedStyle(frame);
      const inner =
        frame.offsetWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      setCount(resolveHiddenCount(inner, stablePlan));
      setLastCount(resolveLastResortCount(inner, stablePlan));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [table, stablePlan]);

  const hidden = useMemo<ReadonlySet<K>>(
    () =>
      new Set([
        ...stablePlan.hideable.slice(0, count),
        ...(stablePlan.lastResort ?? []).slice(0, lastCount),
      ].map((c) => c.key)),
    [stablePlan, count, lastCount],
  );
  // 隠せる列を全部隠した段（それでも足りない枠では、タイトルの最小幅を詰めて収める）。
  // tableMinWidth(plan, cols.allHidden) と組で使う
  const allHidden = count >= stablePlan.hideable.length;
  // 表の min-width（最後の手段で隠した列の分も引く）
  const minWidth =
    tableMinWidth(stablePlan, allHidden) -
    (stablePlan.lastResort ?? []).slice(0, lastCount).reduce((sum, c) => sum + c.width, 0);
  return { tableRef, hidden, allHidden, minWidth };
}
