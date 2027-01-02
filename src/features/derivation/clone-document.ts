// ──────────────────────────────────────────────
// Whole-note derivation
//
// Phase 4 of the PROV roadmap (docs/internal/external-source-note.md).
// Builds a brand-new GraphiumDocument from an existing one with:
//   - all blocks deeply re-cloned with fresh IDs
//   - labels, step attributes, provLinks, knowledgeLinks remapped to the new IDs
//   - derivedFromNoteId pointing back to the source
//
// This is the "no special notes" stance from external-source-note.md:
// derivation is a property all notes share. Phase 3 covered block-range
// copy/paste; Phase 4 covers whole-note copy via a single header action.
// ──────────────────────────────────────────────

import { isProvLink, type BlockLink } from "../block-link/link-types";
import type {
  GraphiumDocument,
  GraphiumPage,
  InlineHighlight,
  NoteLink,
  TableMeta,
} from "../../lib/document-types";
import { newId } from "../../lib/id";
import { bodyWidthToDocFields, resolveBodyWidth } from "../paper-mode/body-width";
import { migrateTableMeta } from "../table-meta/migration";
import { remapCalcTargetsInBlocks } from "../../blocks/calc/remap-targets";
import { ownSet } from "../../lib/own-table";
import { clearReceivedRowColors } from "./received-row-color";

/**
 * Deep-clone a BlockNote block tree, assigning a new ID to every block.
 * Returns the cloned tree plus an old→new ID map covering every node.
 */
export function cloneBlocksWithIdMap(
  blocks: readonly any[],
): { blocks: any[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const cloneList = (list: readonly any[]): any[] =>
    list.map((block) => {
      const cloned: any = { ...block };
      if (typeof block?.id === "string") {
        const fresh = newId();
        idMap.set(block.id, fresh);
        cloned.id = fresh;
      }
      // BlockNote blocks may carry props / content / children. content can be
      // an array of inline nodes (no IDs) or a tableContent object — we clone
      // by reference here to keep the implementation simple. Block IDs are
      // the only identifiers labels / links target.
      if (Array.isArray(block?.children) && block.children.length > 0) {
        cloned.children = cloneList(block.children);
      }
      return cloned;
    });
  return { blocks: cloneList(blocks), idMap };
}

/** Remap labels (blockId → label) using the new IDs. */
export function remapLabels(
  labels: Record<string, string> | undefined,
  idMap: ReadonlyMap<string, string>,
): Record<string, string> {
  if (!labels) return {};
  const out: Record<string, string> = {};
  for (const [oldId, label] of Object.entries(labels)) {
    const next = idMap.get(oldId);
    if (next) ownSet(out, next, label);
  }
  return out;
}

/**
 * Remap an arbitrary record keyed by blockId (used for connected attributes
 * snapshots — e.g. procedure StepAttributes).
 */
export function remapByBlockId<T>(
  src: Record<string, T> | undefined,
  idMap: ReadonlyMap<string, string>,
): Record<string, T> {
  if (!src) return {};
  const out: Record<string, T> = {};
  for (const [oldId, value] of Object.entries(src)) {
    const next = idMap.get(oldId);
    if (next) ownSet(out, next, value);
  }
  return out;
}

/**
 * Remap block-to-block links to the new IDs. Drops links whose endpoints
 * are not both inside the cloned range and assigns a fresh link id so the
 * derived note doesn't share IDs with the source.
 */
export function remapLinks(
  links: readonly BlockLink[] | undefined,
  idMap: ReadonlyMap<string, string>,
  pageIdMap?: ReadonlyMap<string, string>,
): BlockLink[] {
  if (!links) return [];
  const out: BlockLink[] = [];
  for (const link of links) {
    const newSource = idMap.get(link.sourceBlockId);
    const newTarget = idMap.get(link.targetBlockId);
    if (!newSource || !newTarget) continue;
    out.push({
      ...link,
      id: newId(),
      sourceBlockId: newSource,
      targetBlockId: newTarget,
      ...(link.targetPageId && pageIdMap?.has(link.targetPageId)
        ? { targetPageId: pageIdMap.get(link.targetPageId) }
        : {}),
    });
  }

  return out;
}

/**
 * 知識層のリンク（@リンク・引用）を写しに移す。
 *
 * provLinks と違い、行き先が写しの外にあるのがふつう。@リンクは targetBlockId が "" で
 * targetNoteId だけを持つので、両端の対応を求めると全部消える。出どころのブロックが
 * 写しにあれば残し、ほかのノートを指す行き先は元のまま運ぶ。
 * 元のノート自身を指すリンクは、ブロックを指すものは写しの中のブロックに付け替え、
 * ノート全体を指すものは元を指したままにする（本文の `@題` が元の題のため）。
 */
export function remapKnowledgeLinks(
  links: readonly BlockLink[] | undefined,
  idMap: ReadonlyMap<string, string>,
  pageIdMap: ReadonlyMap<string, string>,
  sourceNoteId: string,
): BlockLink[] {
  if (!links) return [];
  const out: BlockLink[] = [];
  for (const link of links) {
    const newSource = idMap.get(link.sourceBlockId);
    if (!newSource) continue;
    const otherNote = !!link.targetNoteId && link.targetNoteId !== sourceNoteId;
    const newTarget = otherNote ? undefined : idMap.get(link.targetBlockId);
    // 行き先のノートが無く、ブロックも写しに無いリンクは、どこも指せないので落とす
    if (!newTarget && !link.targetNoteId) continue;
    const next: BlockLink = {
      ...link,
      id: newId(),
      sourceBlockId: newSource,
      targetBlockId: newTarget ?? link.targetBlockId,
    };
    if (newTarget) {
      delete next.targetNoteId;
      const page = link.targetPageId ? pageIdMap.get(link.targetPageId) : undefined;
      if (page) next.targetPageId = page;
    }
    out.push(next);
  }
  return out;
}

function remapHighlights(
  highlights: readonly InlineHighlight[] | undefined,
  idMap: ReadonlyMap<string, string>,
): InlineHighlight[] | undefined {
  if (!highlights) return undefined;
  const remapped = highlights.flatMap((highlight) => {
    const blockId = idMap.get(highlight.blockId);
    if (!blockId) return [];
    return [{ ...highlight, id: newId(), blockId }];
  });
  return remapped.length > 0 ? remapped : undefined;
}

/**
 * Remap a tableMeta record: { tableBlockId → TableMeta }.
 * Keys are block IDs (need remapping); the annotations themselves — caption,
 * column behaviors, and note IDs from other notes — are left intact.
 */
function remapTableMeta(
  src: Record<string, TableMeta> | undefined,
  idMap: ReadonlyMap<string, string>,
): Record<string, TableMeta> | undefined {
  if (!src) return undefined;
  const out: Record<string, TableMeta> = {};
  for (const [oldId, meta] of Object.entries(src)) {
    const next = idMap.get(oldId);
    if (next) ownSet(out, next, { ...meta });
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export type BuildDerivedDocumentInput = {
  sourceDoc: GraphiumDocument;
  sourceNoteId: string;
  derivedTitle: string;
  /** Override timestamp (defaults to now). Mainly for tests. */
  now?: string;
};

/**
 * ノートそのものの内容で、写しにも引き継ぐ欄。来歴・共有の控え・取り込みの重複判定
 * （importSource）などの「元のノートだけの記録」は入れない。
 */
const CARRIED_NOTE_FIELDS = [
  // 置き場と種類
  "noteContexts",
  "kind",
  // 資料の日付と、本文の出どころ（AI の参照可否もここで判定する）
  "sourceDate",
  "sourceDateKind",
  "sourceUrl",
  "sourceFetchedAt",
  "sourceTitle",
  "sourceTextFileId",
  "sourcePdfFileId",
  "sourcePdfName",
  "sourceDocumentFileId",
  "sourceDocumentName",
  // 本文の @ で引いた素材
  "citedAssetFileIds",
] as const satisfies readonly (keyof GraphiumDocument)[];

function carriedNoteFields(doc: GraphiumDocument): Partial<GraphiumDocument> {
  return Object.fromEntries(
    CARRIED_NOTE_FIELDS.flatMap((key) =>
      doc[key] === undefined ? [] : [[key, structuredClone(doc[key])]],
    ),
  );
}

/**
 * Build a fresh GraphiumDocument that mirrors `sourceDoc` with new IDs and
 * a `derivedFromNoteId` pointer back. The source document is left untouched.
 *
 * The whole-note derivation deliberately does not set `derivedFromBlockId`:
 * the relationship is note-to-note. Per-block derivation is still available
 * through the existing handleDeriveNote path.
 */
export function buildDerivedDocument(input: BuildDerivedDocumentInput): GraphiumDocument {
  const { sourceDoc, sourceNoteId, derivedTitle } = input;
  const now = input.now ?? new Date().toISOString();

  const sourcePages: Partial<GraphiumPage>[] =
    sourceDoc.pages && sourceDoc.pages.length > 0 ? sourceDoc.pages : [{}];
  const pageIds = sourcePages.map((_, index) => (index === 0 ? "main" : newId()));
  const pageIdMap = new Map<string, string>();
  sourcePages.forEach((sourcePage, index) => {
    if (sourcePage.id) pageIdMap.set(sourcePage.id, pageIds[index]);
  });
  const clonedPages = sourcePages.map((sourcePage) => {
    const { blocks, idMap } = cloneBlocksWithIdMap(sourcePage.blocks ?? []);
    return { sourcePage, blocks, idMap };
  });
  // A document-level map keeps links valid even when they connect blocks on
  // different pages.
  const idMap = new Map<string, string>();
  for (const clonedPage of clonedPages) {
    for (const [oldId, newId] of clonedPage.idMap) idMap.set(oldId, newId);
  }
  // 計算の書き戻し先とチャートの参照先も、写した側のブロックを指すようにする
  for (const clonedPage of clonedPages) remapCalcTargetsInBlocks(clonedPage.blocks, idMap);

  const pages: GraphiumPage[] = clonedPages.map(({ sourcePage, blocks }, index) => {
    // Older notes still carry the legacy side stores; convert before remapping so a
    // note derived from one keeps its table annotations.
    const sourceTableMeta = migrateTableMeta(sourcePage);
    // 端が写しに無い線は持っていかないので、その線が付けた受け取りの色も外す
    const dropped = [
      ...((sourcePage.provLinks ?? []) as BlockLink[]),
      ...((sourcePage.links ?? []) as BlockLink[]),
    ].filter((l) => !idMap.has(l.sourceBlockId) || !idMap.has(l.targetBlockId));
    return {
      id: pageIds[index],
      title: index === 0 ? derivedTitle : sourcePage.title ?? "",
      blocks: clearReceivedRowColors(blocks, dropped),
      labels: remapLabels(sourcePage.labels, idMap),
      provLinks: remapLinks(sourcePage.provLinks as BlockLink[] | undefined, idMap, pageIdMap),
      knowledgeLinks: remapKnowledgeLinks(sourcePage.knowledgeLinks, idMap, pageIdMap, sourceNoteId),
      tableMeta: remapTableMeta(sourceTableMeta, idMap),
      highlights: remapHighlights(sourcePage.highlights, idMap),
      mediaInlineLabels: remapByBlockId(sourcePage.mediaInlineLabels, idMap),
      blockAlignments: remapByBlockId(sourcePage.blockAlignments, idMap),
      mediaOcr: remapByBlockId(sourcePage.mediaOcr, idMap),
      // 画像の注釈。派生ノートの画像にも同じ注釈を新しい blockId で引き継ぐ
      ...(sourcePage.imageAnnotations && Object.keys(sourcePage.imageAnnotations).length > 0
        ? { imageAnnotations: remapByBlockId(sourcePage.imageAnnotations, idMap) }
        : {}),
      // メモの引用の紐づけ。派生ノートの本文にも引用の写しが残るので、紐づけも新しい blockId で引き継ぐ
      // （元のメモはこの端末の captures.json にあり、同じメモを指し続けられる）
      ...(sourcePage.memoQuotes && Object.keys(sourcePage.memoQuotes).length > 0
        ? { memoQuotes: remapByBlockId(sourcePage.memoQuotes, idMap) }
        : {}),
      ...(sourcePage.derivedFromPageId
        ? {
            derivedFromPageId:
              pageIdMap.get(sourcePage.derivedFromPageId) ?? sourcePage.derivedFromPageId,
          }
        : {}),
      ...(sourcePage.derivedFromBlockId
        ? {
            derivedFromBlockId:
              idMap.get(sourcePage.derivedFromBlockId) ?? sourcePage.derivedFromBlockId,
          }
        : {}),
      ...(sourcePage.links
        ? {
            // v1 の links は両方の層が混ざっているので、種類で分けて同じ規則にかける
            links: (sourcePage.links as BlockLink[]).flatMap((link) =>
              isProvLink(link.type)
                ? remapLinks([link], idMap, pageIdMap)
                : remapKnowledgeLinks([link], idMap, pageIdMap, sourceNoteId),
            ),
          }
        : {}),
    };
  });

  return {
    // 写した中身は元の形のまま（labels の移行もしていない）なので、番号も元から引き継ぐ。
    // 固定の 3 を書くと、v6 の形のノートが次の読み込みで v4→v5 の移行にかかり、
    // 手順の表の attribute 等のラベルが消える。無いときは migrateToLatest と同じく 1 とみなす
    version: (sourceDoc.version ?? 1) as GraphiumDocument["version"],
    title: derivedTitle,
    pages,
    derivedFromNoteId: sourceNoteId,
    createdAt: now,
    modifiedAt: now,
    // 本文の幅（A4・幅いっぱい）は元のノートから引き継ぐ。resolveBodyWidth を通すので、
    // 両方立った古いデータも正規化される（標準なら両方 undefined）
    ...bodyWidthToDocFields(resolveBodyWidth(sourceDoc)),
    ...carriedNoteFields(sourceDoc),
  };
}

/**
 * Append a `derived_from` NoteLink to the source document so the parent note
 * records its outgoing derivation. Returns a new array (does not mutate).
 *
 * sourceBlockId is left empty for whole-note derivation; the link points at
 * the note as a whole rather than a specific block.
 */
export function appendDerivedNoteLink(
  existing: NoteLink[] | undefined,
  derivedNoteId: string,
): NoteLink[] {
  return [
    ...(existing ?? []),
    {
      targetNoteId: derivedNoteId,
      sourceBlockId: "",
      type: "derived_from",
    },
  ];
}
