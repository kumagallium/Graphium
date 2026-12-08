// 共有ライブラリの「ステップ」タブの上部に常時出す説明バー。
//
// なぜ必要か:
//   このタブには「共有する」操作が無い（手順・ラベルは共有ノートの本文から自動で
//   集めた投影であり、共有の単位ではない）。導線を探しても見つからない、という
//   実機レビューの指摘に対して、専用の共有操作を作らずに「ノートを共有すれば出る」
//   という仕組みそのものを画面で伝える。
//
// 以前はラベルタブ（SharedLabelsTab）と共用していた。ラベルはステップのタブの
// 見方に畳んだ（2026-12-08）ので、この部品だけを残す。

import { Info } from "lucide-react";
import { useT } from "../../i18n";

export function SharedProjectionHint({
  text,
  onOpenNoteList,
}: {
  text: string;
  /** 未指定ならボタンを出さない（配線されていない環境で押せないボタンを出さないため） */
  onOpenNoteList?: () => void;
}) {
  const uiT = useT();
  return (
    <div className="px-6 py-2 border-b border-border bg-muted/30 flex items-center gap-2 text-xs text-muted-foreground shrink-0">
      <Info size={12} className="shrink-0" />
      <span className="flex-1 min-w-0">{text}</span>
      {onOpenNoteList && (
        <button
          onClick={onOpenNoteList}
          className="shrink-0 px-2 py-0.5 rounded border border-border text-foreground hover:bg-muted transition-colors"
        >
          {uiT("library.openNoteList")}
        </button>
      )}
    </div>
  );
}
