// 現在ノートを根として、上流方向（派生元）に PROV エッジを辿るリネージツリーを構築
// レイヤー2 PROV: derivedFromNoteId / noteLinks(derived_from) / wikiMeta.derivedFromNotes /
// wikiMeta.derivedFromClaims / pdf:/url: 外部ソース
//
// メモリ memo: Layer1 (Document Provenance) は対象外。Layer2 のみ。

import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import type { MediaIndex } from "../asset-browser/media-index";
import { parseExternalSource, isExternalSourceId } from "./external-source";
import { noteLinkKind } from "../../lib/note-link-kind";
import { summarizeWikiGrowth, type WikiGrowthSummary } from "./growth-summary";
import { docLineageViewOf, type DocLinkViewOf } from "./doc-link-view";

export type LineageNodeKind = "note" | "wiki" | "pdf" | "url" | "document" | "conversation" | "chat" | "memo";

export type LineageNode = {
  id: string;
  /** UI 上の表示タイトル */
  title: string;
  /** ナビゲーション用の正規化 ID（wiki 経路は "wiki:<id>"、外部ソースは null） */
  navId: string | null;
  isCurrent: boolean;
  kind: LineageNodeKind;
  /** 根（current）からの距離 */
  depth: number;
  /** この親に至った関係種別 */
  relations: LineageRelation[];
  /** 上流の親ノード群 */
  parents: LineageNode[];
  /** 巡回検出により打ち切ったか */
  cycle?: boolean;
  /** 外部リンク先 URL: PDF は CDN URL、URL は元 URL */
  externalUrl?: string;
  /** wiki ノードの成長サマリ（Layer 1 の wiki_* 操作。生成のみの wiki は undefined） */
  growth?: WikiGrowthSummary;
};

export type LineageRelation =
  | "derivedFrom" // 子側 derivedFromNoteId
  | "noteLink" // 親側 noteLinks のうち派生の線（相手の derivedFromNoteId が親。本文の @ は含めない）
  | "wiki" // wikiMeta.derivedFromNotes (wiki ← 通常ノート)
  | "wikiConcept" // wikiMeta.derivedFromClaims (atom ← concept / topic ← claim)
  | "external"; // pdf:/url: 外部ソース

const MAX_DEPTH = 10;
// 互いに引くページがあると経路の数だけ点が増えるので、総数にも上限を置く
const MAX_NODES = 20_000;

type ParentRef = { parentId: string; relation: LineageRelation };

/**
 * 親 → 子 の逆引きインデックスを 1 度だけ構築する
 * (子 noteId → その親候補 [ {parentId, relation} ])
 *
 * parentId は通常ノート / wiki の素 ID、または "pdf:<id>" / "url:<url>" の prefix 付き ID
 */
function buildReverseParentIndex(
  docs: Map<string, GraphiumDocument>,
  fileIds: Set<string>,
  viewOf: DocLinkViewOf,
): Map<string, ParentRef[]> {
  // 関係の欄の読み取り用の姿を、文書ごとに 1 回だけ作る
  const views = new Map(Array.from(docs, ([id, doc]) => [id, viewOf(id, doc)] as const));
  const index = new Map<string, ParentRef[]>();
  const add = (childId: string, parentId: string, relation: LineageRelation) => {
    if (!fileIds.has(childId)) return;
    if (childId === parentId) return;
    // 内部ノード参照（外部ソースプレフィックス以外）は fileIds に存在することを確認
    const isExternal = isExternalSourceId(parentId);
    if (!isExternal && !fileIds.has(parentId)) return;
    const list = index.get(childId) ?? [];
    list.push({ parentId, relation });
    index.set(childId, list);
  };

  for (const [docId, doc] of docs) {
    const view = views.get(docId)!;
    if (view.derivedFromNoteId) {
      add(docId, view.derivedFromNoteId, "derivedFrom");
    }
    // noteLinks は派生の線（相手の派生元がこのノート）だけを親子にする。本文の @ で
    // つないだだけの線は向きが無いので系譜に入れない（lib/note-link-kind.ts）
    if (view.noteLinks) {
      for (const link of view.noteLinks) {
        if (noteLinkKind(docId, views.get(link.targetNoteId)?.derivedFromNoteId) === "derivation") {
          add(link.targetNoteId, docId, "noteLink");
        }
      }
    }
    if (doc.source === "ai" && view.wikiMeta?.derivedFromNotes) {
      for (const sourceId of view.wikiMeta.derivedFromNotes) {
        // pdf:/url:/document:/conversation:/chat: は外部ソースとして扱う（fileIds チェックをスキップ）
        if (isExternalSourceId(sourceId)) {
          add(docId, sourceId, "external");
        } else {
          add(docId, sourceId, "wiki");
        }
      }
    }
    // 通常ノートの top-level sourceUrl（url-to-prov 由来）→ 外部 URL 親
    if (doc.source !== "ai" && view.sourceUrl) {
      add(docId, `url:${view.sourceUrl}`, "external");
    }
    // 通常ノートの top-level sourcePdfFileId（pdf-to-prov 由来）→ PDF 親
    if (doc.source !== "ai" && view.sourcePdfFileId) {
      add(docId, `pdf:${view.sourcePdfFileId}`, "external");
    }
    if (
      doc.source === "ai" &&
      (doc.wikiMeta?.kind === "atom" || doc.wikiMeta?.kind === "topic") &&
      view.wikiMeta?.derivedFromClaims
    ) {
      for (const conceptId of view.wikiMeta.derivedFromClaims) {
        add(docId, conceptId, "wikiConcept");
      }
    }
  }
  return index;
}

export function buildLineageTree(
  currentNoteId: string | null,
  files: GraphiumFile[],
  docs: Map<string, GraphiumDocument>,
  mediaIndex: MediaIndex | null = null,
): LineageNode | null {
  return buildLineageTreeWith(currentNoteId, files, docs, mediaIndex, docLineageViewOf);
}

/** 関係の欄の読み取り用の姿の作り方を差し替えられる版（突き合わせテスト用。本番は buildLineageTree） */
export function buildLineageTreeWith(
  currentNoteId: string | null,
  files: GraphiumFile[],
  docs: Map<string, GraphiumDocument>,
  mediaIndex: MediaIndex | null,
  viewOf: DocLinkViewOf,
): LineageNode | null {
  if (!currentNoteId) return null;
  const currentDoc = docs.get(currentNoteId);
  if (!currentDoc) return null;

  const fileIds = new Set(files.map((f) => f.id));
  const fileNameMap = new Map<string, string>();
  for (const f of files) {
    fileNameMap.set(f.id, f.name.replace(/\.(graphium|provnote)\.json$/, ""));
  }
  const parentIndex = buildReverseParentIndex(docs, fileIds, viewOf);

  const mediaByFileId = new Map<string, { name: string; url: string; type: string }>();
  const mediaByUrl = new Map<string, { name: string; url: string }>();
  if (mediaIndex) {
    for (const m of mediaIndex.media) {
      mediaByFileId.set(m.fileId, { name: m.name, url: m.url, type: m.type });
      if (m.type === "url") mediaByUrl.set(m.url, { name: m.name, url: m.url });
    }
  }

  const titleOfInternal = (id: string) =>
    docs.get(id)?.title ?? fileNameMap.get(id) ?? "(unknown)";
  const isWikiOf = (id: string) => docs.get(id)?.source === "ai";

  const buildNode = (id: string, depth: number, relations: LineageRelation[]): LineageNode => {
    const ext = parseExternalSource(id);
    if (ext?.kind === "pdf") {
      const m = mediaByFileId.get(ext.key);
      return {
        id,
        title: m?.name ?? `PDF ${ext.key.slice(0, 8)}`,
        navId: null,
        isCurrent: false,
        kind: "pdf",
        depth,
        relations,
        parents: [],
        externalUrl: m?.url,
      };
    }
    if (ext?.kind === "document") {
      // Word(.docx) など document 素材を Knowledge 化したソース。素材として開けるよう
      // mediaIndex から名前と URL を解決する（無ければ短縮 ID で表示）。
      const m = mediaByFileId.get(ext.key);
      return {
        id,
        title: m?.name ?? `Document ${ext.key.slice(0, 8)}`,
        navId: null,
        isCurrent: false,
        kind: "document",
        depth,
        relations,
        parents: [],
        externalUrl: m?.url,
      };
    }
    if (ext?.kind === "conversation") {
      // AI との会話の素材。document と同じく mediaIndex から名前と URL を解決する。
      const m = mediaByFileId.get(ext.key);
      return {
        id,
        title: m?.name ?? "AI conversation",
        navId: null,
        isCurrent: false,
        kind: "conversation",
        depth,
        relations,
        parents: [],
        externalUrl: m?.url,
      };
    }
    if (ext?.kind === "url") {
      const url = ext.key;
      const m = mediaByUrl.get(url);
      return {
        id,
        title: m?.name ?? url,
        navId: null,
        isCurrent: false,
        kind: "url",
        depth,
        relations,
        parents: [],
        externalUrl: url,
      };
    }
    if (ext?.kind === "chat") {
      // AI チャットを Knowledge 化したソース。開けるアセットは無いので表示のみ。
      return {
        id,
        title: "AI Chat",
        navId: null,
        isCurrent: false,
        kind: "chat",
        depth,
        relations,
        parents: [],
      };
    }
    if (ext?.kind === "memo") {
      // メモを Knowledge 化したソース。chat: と同じく表示のみの末端ノード。
      return {
        id,
        title: "Memo",
        navId: null,
        isCurrent: false,
        kind: "memo",
        depth,
        relations,
        parents: [],
      };
    }
    const wiki = isWikiOf(id);
    return {
      id,
      title: titleOfInternal(id),
      navId: wiki ? `wiki:${id}` : id,
      isCurrent: id === currentNoteId,
      kind: wiki ? "wiki" : "note",
      depth,
      relations,
      parents: [],
      growth: wiki ? summarizeWikiGrowth(docs.get(id)) : undefined,
    };
  };

  let nodeCount = 0;
  const visit = (id: string, depth: number, ancestors: Set<string>, relations: LineageRelation[]): LineageNode => {
    const baseNode = buildNode(id, depth, relations);
    nodeCount++;
    // 外部ソース（pdf / url / document / chat / memo）は末端ノード。これ以上は遡れない。
    if (baseNode.kind !== "note" && baseNode.kind !== "wiki") return baseNode;
    if (depth >= MAX_DEPTH || nodeCount > MAX_NODES) return baseNode;
    if (ancestors.has(id)) return { ...baseNode, cycle: true };

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(id);

    const rels = parentIndex.get(id) ?? [];
    const grouped = new Map<string, LineageRelation[]>();
    for (const { parentId, relation } of rels) {
      const arr = grouped.get(parentId) ?? [];
      if (!arr.includes(relation)) arr.push(relation);
      grouped.set(parentId, arr);
    }

    const parents: LineageNode[] = [];
    for (const [parentId, parentRelations] of grouped) {
      parents.push(visit(parentId, depth + 1, nextAncestors, parentRelations));
    }
    parents.sort((a, b) => a.title.localeCompare(b.title));
    baseNode.parents = parents;
    return baseNode;
  };

  return visit(currentNoteId, 0, new Set(), []);
}
