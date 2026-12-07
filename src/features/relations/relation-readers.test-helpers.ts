// 今の読み手の出力を、関係（Relation）だけから作り直す関数（テスト用の補助）
// （PROV の書き出しの 2 つ — ノート 1 件の付属情報の線と一括書き出しの線 — は本番の
//  prov-export/relation-lines.ts に移した。ここに残っているのは、まだ自前で読んでいる読み手の分）
//
// 「読み手の癖」と書いた所が、今の読み手が独自に持っている決まり（抽出の側では畳まない・
// 絞らないので、読み手の側で再現する）。次の段で読み手を関係の上に乗せ替えるとき、
// この癖の一覧がそのまま移す先の仕様になる。

import type { GraphiumDocument } from "../../lib/document-types";
import type { Relation } from "../../lib/prov-types";
import type { NoteIndexEntry } from "../navigation/index-file";
import type { LineageEdge } from "../prov-graph/lineage";
import type { ProvGraphReader } from "../prov-graph/reader";

const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

/** 読み手が先頭ページだけを読むための絞り込み（pageIndex を持たない欄は通す） */
const onFirstPage = (r: Relation) => r.pageIndex === undefined || r.pageIndex === 0;

/** 関係の「元の文字列」。接頭辞つきは rawId、そうでなければノートの ID */
const rawTarget = (r: Relation): string => (r.attrs?.rawId as string | undefined) ?? (r.to.kind === "note" ? r.to.id : "");

// ── 1. 一覧の索引の outgoingLinks ──

/**
 * buildIndexEntry の outgoingLinks。
 * 読み手の癖: 先頭ページだけ読む／provLinks は targetNoteId のあるものだけ／tableMeta を持つページは
 * tableMeta だけ、無ければ古い indexTables／出す順は provLinks → knowledgeLinks → 表の行 → 派生元 → noteLinks
 * ／重複・自分宛・相手の存在は見ない。
 */
export function outgoingLinksFromRelations(rels: Relation[], page0HasTableMeta: boolean): NoteIndexEntry["outgoingLinks"] {
  const out: NoteIndexEntry["outgoingLinks"] = [];
  const on = (site: string) => rels.filter((r) => r.site === site && onFirstPage(r));
  for (const r of on("page.provLinks")) {
    const targetNoteId = r.attrs?.targetNoteId;
    if (typeof targetNoteId !== "string" || !targetNoteId) continue;
    out.push({ targetNoteId, targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "prov" });
  }
  for (const r of on("page.knowledgeLinks")) {
    out.push({ targetNoteId: rawTarget(r), targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "knowledge" });
  }
  for (const r of on(page0HasTableMeta ? "page.tableMeta.noteLinks" : "page.indexTables")) {
    out.push({ targetNoteId: idOf(r), layer: "knowledge" });
  }
  for (const r of on("doc.derivedFromNoteId")) out.push({ targetNoteId: idOf(r), layer: "prov" });
  for (const r of on("doc.noteLinks")) {
    out.push({
      targetNoteId: idOf(r),
      targetBlockId: r.from.kind === "block" ? r.from.id : undefined,
      layer: "prov",
      via: "noteLink",
    });
  }
  return out;
}

// ── 2. 素材の索引（ブロックの中身に由来しない分）──

/**
 * collectSourceAssetFileIdsFromDoc のうち、ブロックの中身に由来しない分。
 * 読み手の癖: derivedFromNotes のうち数えるのは pdf・document・url と、会話の素材 id の形をしたもの
 * （data・image・chat・memo・shared は数えない）／URL は "url:<URL>" の形で持つ。
 */
export function sourceAssetIdsFromRelations(rels: Relation[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rels) {
    const to = r.to;
    switch (r.site) {
      case "doc.sourcePdfFileId":
      case "doc.sourceDocumentFileId":
      case "doc.sourceTextFileId":
      case "documentProvenance.revisions.paperInputs":
      case "documentProvenance.revisions.voiceInputs":
      case "page.tableMeta.source":
      case "page.tableMeta.source.derivation":
        if (to.kind === "asset") ids.add(to.id);
        break;
      case "doc.sourceUrl":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        break;
      case "doc.citedAssetFileIds":
        if (to.kind === "asset") ids.add(to.id);
        else if (to.kind === "external") ids.add(String(r.attrs?.rawId));
        break;
      case "wikiMeta.derivedFromNotes":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        else if (to.kind === "asset" && (to.assetKind === "pdf" || to.assetKind === "document")) ids.add(to.id);
        else if (to.kind === "asset" && to.assetKind === "conversation" && to.id.startsWith("conv-claude-code-")) ids.add(to.id);
        break;
    }
  }
  return ids;
}

/**
 * ブロックの中身に由来する素材の fileId（collectSourceAssetFileIdsFromDoc がブロックから足す分。全ページ）。
 * 読み手の癖: チャートは assetSources だけ（block.chart.series は数えない）／inlineImage・dataTable の source と
 * derivation・meetingTranscript の fileId・mcpApp の snapshot まで。url・リンク・recordingNote・citesShared は数えない。
 */
export function blockAssetIdsFromRelations(rels: Relation[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rels) {
    switch (r.site) {
      case "block.chart.assetSources":
      case "block.inlineImage":
      case "block.dataTable.source":
      case "block.dataTable.source.derivation":
      case "block.meetingTranscript.fileId":
      case "block.mcpApp.snapshotFileId":
        if (r.to.kind === "asset") ids.add(r.to.id);
        break;
    }
  }
  return ids;
}

type BlockNode = { id: string; urls: string[]; links: string[]; children: Map<number, BlockNode> };

/**
 * extractMediaFromBlocks(先頭ページのブロック) を、関係だけから作り直す（Map の並び順・blockId まで）。
 * 読み手の癖: 先頭ページだけ／ブロックを順に見て、素材ブロックの url は上書きで set／そのブロック直下の
 * リンク（direct）は未登録のときだけ set／そのあと子の結果を全部上書きで set（子の中も同じ規則）。
 * blockPath から木を組み直して同じ手順を踏む。
 */
export function mediaMapFromRelations(rels: Relation[]): Map<string, string> {
  const root = new Map<number, BlockNode>();
  for (const r of rels) {
    if (r.pageIndex !== 0) continue;
    const isUrl = r.site === "block.props.url";
    const isLink = r.site === "block.inlineLink" && r.attrs?.direct === true;
    if (!isUrl && !isLink) continue;
    const path = r.attrs?.blockPath as number[];
    let level = root;
    let node: BlockNode | undefined;
    for (const i of path) {
      node = level.get(i);
      if (!node) level.set(i, (node = { id: "", urls: [], links: [], children: new Map() }));
      level = node.children;
    }
    node!.id = r.from.kind === "block" ? r.from.id : "";
    if (r.to.kind !== "url") continue;
    const url = r.to.url;
    (isUrl ? node!.urls : node!.links).push(url);
  }
  const build = (level: Map<number, BlockNode>): Map<string, string> => {
    const map = new Map<string, string>();
    for (const i of [...level.keys()].sort((x, y) => x - y)) {
      const node = level.get(i)!;
      for (const url of node.urls) map.set(url, node.id);
      for (const url of node.links) if (!map.has(url)) map.set(url, node.id);
      for (const [url, id] of build(node.children)) map.set(url, id);
    }
    return map;
  };
  return build(root);
}

// ── 3. 来歴（lineage.ts）の上流 ──

/**
 * upstreamOf（本体が読めるとき）。
 * 読み手の癖: provLinks は全ページ・targetNoteId があり自分宛でないものだけ・（相手, 元ブロック, 相手ブロック）で畳む／
 * 派生元は自分宛なら出さない／元資料は AI 生成のページ（source === "ai"）では出さない・pdf → document → url の順で
 * 「接頭辞:ID」の形にし、題は reader から引く（テキストの元（sourceTextFileId）は出さない）。
 */
export function upstreamFromRelations(noteId: string, doc: GraphiumDocument, rels: Relation[], r: ProvGraphReader): LineageEdge[] {
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  for (const rel of rels.filter((x) => x.site === "page.provLinks")) {
    const target = rel.attrs?.targetNoteId as string | undefined;
    if (!target || target === noteId) continue;
    const sourceBlockId = rel.from.kind === "block" ? rel.from.id : "";
    const targetBlockId = rel.attrs?.targetBlockId as string;
    const key = `${target}:${sourceBlockId}:${targetBlockId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      noteId: target,
      title: (rel.attrs?.targetNoteTitle as string) ?? "",
      type: rel.attrs?.linkType as LineageEdge["type"],
      layer: "prov",
      sourceBlockId,
      targetBlockId,
      stepTitle: rel.attrs?.targetStepTitle as string | undefined,
      entityLabel: rel.attrs?.targetEntityLabel as string | undefined,
      createdBy: rel.attrs?.createdBy as string | undefined,
    });
  }
  for (const rel of rels.filter((x) => x.site === "doc.derivedFromNoteId")) {
    const id = idOf(rel);
    if (id === noteId) continue;
    const blockId = (rel.attrs?.blockId as string) ?? "";
    edges.push({ noteId: id, title: "", type: "derived_from", layer: "prov", sourceBlockId: blockId, targetBlockId: blockId });
  }
  if (doc.source !== "ai") {
    for (const site of ["doc.sourcePdfFileId", "doc.sourceDocumentFileId", "doc.sourceUrl"]) {
      for (const rel of rels.filter((x) => x.site === site)) {
        const to = rel.to;
        const id = to.kind === "external" ? `url:${to.url}` : to.kind === "asset" ? `${to.assetKind}:${to.id}` : "";
        edges.push({ noteId: id, title: r.sourceTitle(id), type: "used", layer: "prov", sourceBlockId: "", targetBlockId: "" });
      }
    }
  }
  return edges;
}
