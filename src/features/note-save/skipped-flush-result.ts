// 書き出しが「書かない」と決まったときに、保存の列（lib/peek-save-queue.ts）へ載せる文書
//
// 列の結果は「保存済み」として読まれる。同じノートを開く側（サイドピーク）は、それと
// 手元のキャッシュの新しいほう（modifiedAt）を採って開き、次の保存でそのまま書く。
// だから、載せる文書は保存先にある形でなければならない:
// - このエディタが最後に書いた文書が、いまも「最後に保存先にあった形」と同じなら、それを載せる
//   （sharedRef を足し、つながりの線を片付けた、書いたそのままの形）
// - そうでなければ（まだ一度も書いていない・幅の一括変更など、外からの書き換えで形が進んだ）、
//   取り置いた文書に sharedRef を足して載せる。取り置いた文書は sharedRef を持たない
//   （エディタは文書を state から組み、sharedRef は書く直前に足す）

import type { GraphiumDocument } from "../../lib/document-types";
import { buildSavedForm } from "./saved-form";

export function skippedFlushResult(args: {
  /** 書き出しが取り置いた文書（captureDocument の結果） */
  captured: GraphiumDocument;
  /** いまの共有の印（無ければ undefined） */
  sharedRef: GraphiumDocument["sharedRef"];
  /** このエディタが最後に保存先へ書けた文書（無ければ null） */
  lastWritten: GraphiumDocument | null;
  /** 最後に保存先にあった形（buildSavedForm。無ければ null） */
  lastSavedForm: string | null;
}): GraphiumDocument {
  const { captured, sharedRef, lastWritten, lastSavedForm } = args;
  if (lastWritten && lastSavedForm !== null && buildSavedForm(lastWritten) === lastSavedForm) return lastWritten;
  return sharedRef ? { ...captured, sharedRef } : captured;
}
