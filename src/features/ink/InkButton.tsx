// ノート右上の「手書き」ボタン。押すと、ノートの中に手書きの欄が開く。
// 見た目は隣の「紙の写真から入れる」・マイクのボタンとそろえる

import { PenLine } from "lucide-react";
import { useT } from "../../i18n";

export function InkButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t("ink.buttonHint")}
      data-tooltip={t("ink.buttonHint")}
      // 押してもエディタの選択を動かさない（カーソルの場所に入れるため）
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
      data-test="inkButton"
    >
      <PenLine size={16} />
    </button>
  );
}
