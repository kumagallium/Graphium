// 今の読み手の出力を、関係（Relation）だけから作り直す関数（テスト用の補助）
// （PROV の書き出しの 2 つ — ノート 1 件の付属情報の線と一括書き出しの線 — は本番の
//  prov-export/relation-lines.ts に移した。ここに残っているのは、まだ自前で読んでいる読み手の分）
//
// 「読み手の癖」と書いた所が、今の読み手が独自に持っている決まり（抽出の側では畳まない・
// 絞らないので、読み手の側で再現する）。次の段で読み手を関係の上に乗せ替えるとき、
// この癖の一覧がそのまま移す先の仕様になる。

import type { Relation } from "../../lib/prov-types";

const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

// ── 1. 一覧の索引の outgoingLinks ──

// outgoingLinksFromRelations は本番へ移した（navigation/index-links-from-relations.ts）。
// 既存のテストの import を変えないよう、ここからも出す
export { outgoingLinksFromRelations } from "../navigation/index-links-from-relations";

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
      case "block.mcpApp.htmlFileId":
      case "block.python.output.image":
        if (r.to.kind === "asset") ids.add(r.to.id);
        break;
    }
  }
  return ids;
}

// mediaMapFromRelations（extractMediaFromBlocks の再現）は本番へ移した（asset-browser/asset-usage-from-relations.ts）。
// 既存のテストの import を変えないよう、ここからも出す
export { mediaMapFromRelations } from "../asset-browser/asset-usage-from-relations";

// ── 3. 来歴（lineage.ts）の上流 ──

// upstreamFromRelations は本番へ移した（prov-graph/lineage-from-relations.ts）。
// 既存のテストの import を変えないよう、ここからも出す
export { upstreamFromRelations } from "../prov-graph/lineage-from-relations";
