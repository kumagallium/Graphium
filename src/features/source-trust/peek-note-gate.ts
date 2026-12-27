// 横に開いたノート（サイドピーク）の選択を、AI に聞く前の確認。
//
// チャットはメインのノートに付くので、送るときに見るのはメインのノートの印だけになる。
// 横のノート自身の「参照しない」は、引用としてチャットに渡す前にここで確かめる。

import { t } from "../../i18n";
import { noteAiBlockReason } from "./ai-gate";

/**
 * 横に開いたノートの選択を AI に渡してよいか確かめる。渡せないときは理由を出して true を返す。
 * peekNoteId はピークで開いている id（lib/peek-note-id.ts）。null はメインのノートで、送るときに確かめるので通す
 */
export async function peekNoteBlockedFromAi(peekNoteId: string | null): Promise<boolean> {
  if (peekNoteId === null) return false;
  const reason = await noteAiBlockReason(peekNoteId);
  if (reason === null) return false;
  const blockedKey = peekNoteId.startsWith("wiki:") ? "trust.pageBlocked" : "trust.chatBlocked";
  window.alert(t(reason === "load-failed" ? "trust.loadFailed" : blockedKey));
  return true;
}
