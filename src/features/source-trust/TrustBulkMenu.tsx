// 一覧で複数選んだファイルに「AI の扱い」をまとめて付ける小窓。
//
// 一括操作バー（BulkActionBar）の「AI の扱い」から開く。中身はフォルダのメニューと同じ 2 行。
//   - 選んだ全部が同じ印なら、その行にチェックが付く。もう一度押すと全部が印なしに戻る
//   - 印が混ざっているときはチェックを出さない。押すと全部がその印にそろう
// 押したら閉じる（確認は出さない）。

import { Dropdown } from "@/ui/dropdown";
import type { Rect } from "@/ui/floating-position";
import { TrustMenuItems } from "./TrustMenuItems";
import type { SourceTrust } from "./trust";

export type TrustBulkMenuProps = {
  /** 選んだファイルに共通する印（commonTrust の結果。混ざっている・印なしは null） */
  trust: SourceTrust | null;
  position: { top: number; left: number };
  anchorRect?: Rect;
  /** 選んだ全部に付ける印（印なしに戻すときは null） */
  onChange: (next: SourceTrust | null) => void;
  onClose: () => void;
};

export function TrustBulkMenu({ trust, position, anchorRect, onChange, onClose }: TrustBulkMenuProps) {
  return (
    <Dropdown position={position} anchorRect={anchorRect} onClose={onClose} minWidth={200}>
      <div className="py-1" data-testid="trust-bulk-menu">
        <TrustMenuItems
          trust={trust}
          onChange={(next) => {
            onChange(next);
            onClose();
          }}
        />
      </div>
    </Dropdown>
  );
}
