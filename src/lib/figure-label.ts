// 図の説明（キャプション）の先頭に手で書いた図の番号を見分ける。
//
// 論文の図は「**図 1.** 焼き上がりの断面」のように、番号だけを太くする。Graphium は番号を
// 自動では付けない（手で書いた番号・本文の「図 1」とずれるため）ので、書いてある番号の
// 見た目だけをそろえる。文字は変えない。画面・印刷・Word が同じ見分け方を使う。

const FIGURE_LABEL = /^\s*(?:図|그림|fig(?:ure|\.)?)\s*S?\d+(?:[-–.]\d+)*\s?(?:\([a-z]\)|[a-z](?![a-z]))?(?:[.．:：。、]|(?=\s|$))/i;

/** 説明を「番号」と「残り」に分ける。番号が無ければ label は空（2 つをつなぐと元の文字になる） */
export function splitFigureLabel(caption: string): { label: string; rest: string } {
  const label = FIGURE_LABEL.exec(caption)?.[0] ?? "";
  return { label, rest: caption.slice(label.length) };
}
