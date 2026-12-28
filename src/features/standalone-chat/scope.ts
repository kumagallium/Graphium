// ノートに紐づかないチャット（standalone chat）の「渡す範囲」。
//
//   - 外部参照（external）: 手元のノート・ナレッジに加えて Web 検索を強制する
//   - 内部参照（internal）: 手元のノート・ナレッジを横断して探す（既定）
//   - このノート（notes）: 会話に添えたノート・素材だけを渡し、横断検索しない。
//     添えたものがあるときだけ成り立つ（⌘K で開いていたノートを添えた会話が主な場面）
//   - 使い方（help）: 利用者の記録は読まず、同梱のマニュアルだけを根拠に
//     「Graphium でできるか・どうやるか」に答える

import { includesCrossSearch, type GroundingScope } from "../../lib/grounding-scope";

/** 添えたものが無い会話で選べる渡す範囲（チップの並び順） */
export const STANDALONE_CHAT_SCOPES: readonly GroundingScope[] = ["external", "internal", "help"];

const SCOPES_WITH_ATTACHMENTS: readonly GroundingScope[] = ["external", "internal", "notes", "help"];

/** 既定は内部参照 */
export const DEFAULT_STANDALONE_CHAT_SCOPE: GroundingScope = "internal";

/** いまの会話で選べる渡す範囲 */
export function standaloneChatScopes(hasAttachments: boolean): readonly GroundingScope[] {
  return hasAttachments ? SCOPES_WITH_ATTACHMENTS : STANDALONE_CHAT_SCOPES;
}

/**
 * スコープを、この会話で成立する値に読み替える。表示と送信の両方がこれを通る。
 * notes は添えたものがあるときだけ残し、無ければ internal。undefined（未指定）は internal。
 */
export function toStandaloneChatScope(scope: GroundingScope | undefined, hasAttachments: boolean): GroundingScope {
  if (scope === "external" || scope === "help") return scope;
  if (scope === "notes" && hasAttachments) return scope;
  return DEFAULT_STANDALONE_CHAT_SCOPE;
}

/**
 * 横断検索の文脈を取る。横断しないスコープでは検索そのものを呼ばない
 * （絞ったつもりの人の記録が、範囲の外から AI に渡らないように）。失敗しても文脈なしで続ける。
 */
export async function crossSearchContext(
  scope: GroundingScope,
  search: () => Promise<string | null | undefined>,
): Promise<string | undefined> {
  if (!includesCrossSearch(scope)) return undefined;
  try {
    return (await search()) ?? undefined;
  } catch {
    // embedding が無い場合など
    return undefined;
  }
}

/**
 * ⌘K の「AI に聞く」で添えるノートの id。箱の選択肢（このノート）と実際に添えるものを同じ判定にする。
 * ノートの画面が出ていなければ、直前に開いたノートが残っていても添えない。
 * スキルは別の保存場所にあって本文を添えられないので、対象にしない。
 */
export function askAttachableNoteId(open: {
  editorVisible: boolean;
  activeFileId: string | null | undefined;
  hasActiveDoc: boolean;
}): string | undefined {
  const { editorVisible, activeFileId, hasActiveDoc } = open;
  if (!editorVisible || !activeFileId || !hasActiveDoc || activeFileId.startsWith("skill:")) return undefined;
  return activeFileId.replace(/^wiki:/, "");
}
