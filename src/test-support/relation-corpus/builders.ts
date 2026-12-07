// 関係の固定値テスト用の見本の束: 組み立ての小道具
//
// 見本はすべて作り話（パン作り・カレーなど）。実在の人名・組織名・実データ由来の文は入れない。
// 時刻・ID は固定する（固定値が日付・乱数で動かないように）。

import type { BlockLink } from "../../lib/block-link-types";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";

export const T_CREATED = "2026-03-01T09:00:00.000Z";
export const T_MODIFIED = "2026-03-02T10:30:00.000Z";

/** 索引に載せるとき、ストレージのファイルとして渡す更新時刻（固定） */
export const T_FILE = "2026-03-02T10:31:00.000Z";

/** 見本の 1 件。dir は保存先（notes / wiki）、flags は索引にだけ付くフラグ */
export type CorpusDoc = {
  id: string;
  dir: "notes" | "wiki";
  doc: GraphiumDocument;
  /** 索引のフラグ（ゴミ箱・アーカイブ） */
  trashed?: boolean;
  archived?: boolean;
  /** true なら索引に載せない（索引に無いノート） */
  notInIndex?: boolean;
};

export const txt = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });

/** 青い @ラベル（本文の @メンション） */
export const mention = (label: string) => txt(`@${label}`, { textColor: "blue" });

export const para = (id: string, ...content: unknown[]) => ({
  id,
  type: "paragraph",
  props: {},
  content,
  children: [] as unknown[],
});

export const heading = (id: string, level: number, title: string) => ({
  id,
  type: "heading",
  props: { level },
  content: [txt(title)],
  children: [] as unknown[],
});

export const step = (id: string, title: string, children: unknown[] = []) => ({
  id,
  type: "step",
  props: {},
  content: [txt(title)],
  children,
});

/** 物の印（インラインの書式） */
export const material = (text: string, entityId: string) => txt(text, { inlineMaterial: entityId });
export const tool = (text: string, entityId: string) => txt(text, { inlineTool: entityId });
export const attribute = (text: string, entityId: string) => txt(text, { inlineAttribute: entityId });
export const output = (text: string, entityId: string) => txt(text, { inlineOutput: entityId });

/** セルは行内要素の配列。文字列を渡すと素の文字 1 つにする */
export const tableBlock = (id: string, rows: (string | unknown[])[][]) => ({
  id,
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    rows: rows.map((cells) => ({
      cells: cells.map((c) => (typeof c === "string" ? [txt(c)] : c)),
    })),
  },
  children: [] as unknown[],
});

/** 行の identity を持つセル（表の 1 列目） */
export const rowCell = (text: string, rowId: string) => [txt(text, { tableRowIdentity: rowId })];

export const mediaBlock = (id: string, type: string, props: Record<string, unknown>) => ({
  id,
  type,
  props,
  children: [] as unknown[],
});

/** ブロック間リンク。layer は種類から決める */
export function blockLink(
  id: string,
  type: BlockLink["type"],
  sourceBlockId: string,
  targetBlockId: string,
  extra: Partial<BlockLink> = {},
): BlockLink {
  return {
    id,
    sourceBlockId,
    targetBlockId,
    type,
    layer: type === "reference" ? "knowledge" : "prov",
    createdBy: "human",
    ...extra,
  };
}

/** @ で引いたリンク（知識層・記録だけ） */
export const refLink = (id: string, sourceBlockId: string, targetNoteId: string, extra: Partial<BlockLink> = {}) =>
  blockLink(id, "reference", sourceBlockId, "", { targetNoteId, ...extra });

export function pageOf(over: Partial<GraphiumPage> & { blocks: unknown[] }): GraphiumPage {
  return {
    id: "page-1",
    title: "本文",
    labels: {},
    provLinks: [],
    knowledgeLinks: [],
    ...over,
  } as GraphiumPage;
}

/** 文書 1 件。version は 6（最新）が既定 */
export function docOf(
  title: string,
  blocks: unknown[],
  over: Partial<GraphiumDocument> = {},
  pageOver: Partial<GraphiumPage> = {},
): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [pageOf({ title, blocks, ...pageOver })],
    createdAt: T_CREATED,
    modifiedAt: T_MODIFIED,
    ...over,
  } as GraphiumDocument;
}

/** 見本 1 件を作る（保存先は notes が既定） */
export function entry(
  id: string,
  doc: GraphiumDocument,
  opts: Partial<Omit<CorpusDoc, "id" | "doc">> = {},
): CorpusDoc {
  return { id, dir: "notes", doc, ...opts };
}
