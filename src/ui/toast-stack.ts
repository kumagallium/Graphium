// 右下の知らせを、ほかの知らせ（.gph-toast）に重ねないための位置の計算。

export type ToastBox = { left: number; top: number; right: number; bottom: number };

export const STACK_GAP = 8;

/** base の位置にある箱を、others のどれにも重ならなくなるまで上げる量（px） */
export function stackLift(base: ToastBox, others: ToastBox[], gap = STACK_GAP): number {
  // 見えていない箱と、横に並ぶだけの箱は関係ない
  const inColumn = others.filter(
    (o) => o.right > o.left && o.bottom > o.top && o.left < base.right && o.right > base.left,
  );
  let lift = 0;
  for (;;) {
    const hit = inColumn.find(
      (o) => o.top < base.bottom - lift + gap && o.bottom > base.top - lift - gap,
    );
    if (!hit) return lift;
    // 当たった箱の上端まで上げる（lift は必ず増えるので、いつか当たらなくなる）
    lift = base.bottom - hit.top + gap;
  }
}
