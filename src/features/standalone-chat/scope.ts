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
 * 送信で使う範囲。利用者が明示で「このノート」を選んだ送信は、添えたものがある限り広げない
 * （開いた直後は本文の有無がまだ分からず、あとから読んで内部参照に変えると、選んだ範囲の外が渡る）。
 */
export function resolveSendScope(input: {
  /** この送信で指定された範囲（チップ・⌘K） */
  explicit: GroundingScope | undefined;
  /** 会話が覚えている範囲 */
  saved: GroundingScope | undefined;
  hasMaterial: boolean;
  attachmentCount: number;
}): GroundingScope {
  const { explicit, saved, hasMaterial, attachmentCount } = input;
  if (explicit === "notes" && attachmentCount > 0) return "notes";
  return toStandaloneChatScope(explicit ?? saved, hasMaterial);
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
 * この範囲の送信で使ってよい道具。sendStandaloneChatMessage は横断検索・じっくり調べる・
 * 書き換えの道具をここからだけ作る（1 つでも漏れると、添えたもの以外が AI に渡るため）。
 */
export function createStandaloneSendPlan(input: {
  scope: GroundingScope;
  attachedNoteIds: readonly string[];
  /** 探すフォルダに入るノート。選んでいなければ undefined */
  folderIds?: ReadonlySet<string>;
}) {
  const { scope, attachedNoteIds, folderIds } = input;
  return {
    search(run: () => Promise<string | null | undefined>) {
      return crossSearchContext(scope, run);
    },
    agentic<T>(enabled: boolean, create: () => T): T | null {
      return enabled && includesCrossSearch(scope) ? create() : null;
    },
    /** 「このノート」では添えたノートそのもの（フォルダの選択は使わない）。空の集合は「どれも読めない」で、制限なしではない */
    editTools<T>(create: (options: { onlyIds?: ReadonlySet<string>; onlyListed?: boolean }) => T): T | null {
      if (scope === "help") return null;
      if (scope !== "notes") return create({ onlyIds: folderIds });
      return create({ onlyIds: new Set(attachedNoteIds), onlyListed: true });
    },
    /** 「このノート」で添えたものの本文が 1 つも読めないときは、質問だけを送らない */
    lacksMaterial(readCount: number): boolean {
      return scope === "notes" && readCount === 0;
    },
  };
}

/**
 * ⌘K の「AI に聞く」で添えるノートの id。箱の選択肢（このノート）と実際に添えるものを同じ判定にする。
 * ノートの画面が出ていなければ、直前に開いたノートが残っていても添えない。
 * スキルは別の保存場所にあって本文を添えられないので、対象にしない。「参照しない」のノートは
 * 本文を渡せないので、添えない。本文が空のノートは添える（答えをそのノートへ入れられる）が、
 * 「このノート」は選べない（呼び出し側が本文の有無で決める）。
 */
export function askAttachableNoteId(open: {
  editorVisible: boolean;
  activeFileId: string | null | undefined;
  hasActiveDoc: boolean;
  isExcluded: (noteId: string) => boolean;
}): string | undefined {
  const { editorVisible, activeFileId, hasActiveDoc, isExcluded } = open;
  if (!editorVisible || !activeFileId || !hasActiveDoc || activeFileId.startsWith("skill:")) return undefined;
  const noteId = activeFileId.replace(/^wiki:/, "");
  return isExcluded(noteId) ? undefined : noteId;
}
