// サイドピークの中に描くブロックや道具が、どのノートの中にいるかを知るための context。
//
// 値はピークで開いている id そのまま（ナレッジは `wiki:` つき）。ピークの外（メインのノートのエディタ）では null。
// 渡すのは features/index-table/peek-content-scope.tsx。

import { createContext, useContext } from "react";

export const PeekNoteIdContext = createContext<string | null>(null);

export function usePeekNoteId(): string | null {
  return useContext(PeekNoteIdContext);
}
