// ──────────────────────────────────────────────
// 関係（ノート・素材・ナレッジ・メモ・表の行などの間の線）の型
//
// ノートには関係が約 60 か所の欄に分かれて保存されている。読み手（一覧の索引・
// 素材の索引・来歴・グラフ・PROV の書き出しなど）がそれぞれ自前で読むと、欄の拾い漏れや
// 接頭辞の見分けのずれが起きる。そこで「1 つの関数がノートから Relation を取り出し、
// 読み手はその結果から読む」形にそろえる。取り出す関数は
// features/relations/extract-note-relations.ts。
//
// ここは型と定数の配列だけ（実行時のコードを持たない）。
// ──────────────────────────────────────────────

/** 関係の端。すべて ID で指す */
export type RelationRef =
  /** ノート・ナレッジのページ（接頭辞の無い ID） */
  | { kind: "note"; id: string }
  | { kind: "block"; noteId: string; id: string }
  /** 物の印の entityId */
  | { kind: "entity"; noteId: string; id: string }
  /** 表の行（今は行の値＝名前がキー） */
  | { kind: "row"; noteId: string; tableBlockId: string; key: string }
  /** 素材の fileId */
  | { kind: "asset"; id: string; assetKind?: string }
  | { kind: "memo"; id: string }
  | { kind: "chat"; id: string }
  | { kind: "shared"; id: string }
  | { kind: "template"; id: string; templateKind: "official" | "user" | "shared" }
  | { kind: "external"; url: string }
  /**
   * ブロックに書かれた URL をそのまま持つ。素材の内部 URL（media-server:// など）・Web の URL・
   * mailto:・ページ内リンク（#…）を見分けない。素材かどうかは保存先と素材の索引しだいなので、
   * 読み手が照合する。Web の出典だと分かっている `external` とは別
   */
  | { kind: "url"; url: string }
  | { kind: "import"; contentHash: string }
  | { kind: "folder"; name: string }
  /** 見分けられない形は捨てずにそのまま持つ */
  | { kind: "unknown"; raw: string };

/** 関係の種類 */
export const RELATION_TYPE_VALUES = [
  "derivedFrom",
  "fromTemplate",
  "forkedFrom",
  "importedFrom",
  "primarySource",
  "cites",
  "partOfPlan",
  "inFolder",
  "sharedAs",
  "noteLink",
  "provLink",
  "knowledgeLink",
  "legacyLink",
  "rowNote",
  "tableSource",
  "quotesMemo",
  "source",
  "abstractedFrom",
  "fromChat",
  "citedKnowledge",
  "memberOf",
  "conflictsWith",
  "relatedTo",
  "reconciledWith",
  "editUsed",
  "editInput",
  "embedsMedia",
  "linksTo",
  "transcribes",
  "recordingNote",
  "chartSource",
  "snapshot",
  "citesShared",
] as const;
export type RelationType = (typeof RELATION_TYPE_VALUES)[number];

/** 関係を読んだ欄（保存データの置き場所） */
export const RELATION_SITE_VALUES = [
  "doc.derivedFromNoteId",
  "doc.templateFrom",
  "doc.forkedFrom",
  "doc.importSource",
  "doc.sourceUrl",
  "doc.sourcePdfFileId",
  "doc.sourceDocumentFileId",
  "doc.sourceTextFileId",
  "doc.citedAssetFileIds",
  "doc.partOfPlanNoteId",
  "doc.noteContexts",
  "doc.sharedRef",
  "doc.noteLinks",
  "page.provLinks",
  "page.knowledgeLinks",
  "page.links",
  "page.tableMeta.noteLinks",
  "page.indexTables",
  "page.tableMeta.source",
  "page.tableMeta.source.derivation",
  "page.memoQuotes",
  "wikiMeta.derivedFromNotes",
  "wikiMeta.derivedFromClaims",
  "wikiMeta.derivedFromChats",
  "wikiMeta.citedKnowledgeIds",
  "wikiMeta.topicIds",
  "wikiMeta.conflictsWith",
  "wikiMeta.relatedAtoms",
  "wikiMeta.reconciledWith",
  "documentProvenance.activities.used",
  "documentProvenance.revisions.paperInputs",
  "documentProvenance.revisions.voiceInputs",
  // ブロックの中身（page.blocks を children まで歩いて読む）
  "block.props.url",
  "block.inlineLink",
  "block.inlineImage",
  "block.dataTable.source",
  "block.dataTable.source.derivation",
  "block.meetingTranscript.fileId",
  "block.meetingTranscript.notes",
  "block.chart.assetSources",
  "block.chart.series",
  "block.mcpApp.snapshotFileId",
  "block.mcpApp.htmlFileId",
  "block.python.output.image",
  "block.sharedCitation",
] as const;
export type RelationSite = (typeof RELATION_SITE_VALUES)[number];

export type Relation = {
  type: RelationType;
  from: RelationRef;
  to: RelationRef;
  /** どの欄から読んだか。読み手の再現と検証に使う */
  site: RelationSite;
  /** page.* の欄から読んだとき、何ページ目か（0 始まり） */
  pageIndex?: number;
  /**
   * その欄の中での並び順（0 始まり）。同じ（site, pageIndex）で出した順に 0, 1, 2… と
   * 振る（保存された順を保つ。読めずに飛ばした要素の分は詰める）
   */
  ordinal: number;
  by?: "human" | "ai" | "system";
  /** 組織や保存先の境界をまたぐ関係（共有・写し・取り込み・別ノートの出力の受け取り） */
  crossesBoundary?: true;
  /** 欄にあった付帯情報をそのまま（題の控え・ハッシュ・日時・ブロック ID・元の link.type など） */
  attrs?: Record<string, unknown>;
};
