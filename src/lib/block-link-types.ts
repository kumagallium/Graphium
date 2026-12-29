// ──────────────────────────────────────────────
// ブロック間リンクのタイプ定義（データ型のみ）
// thought-provenance-spec.md § 0-B に準拠
// 表示メタ（色・i18n ラベル）は src/features/block-link/link-types.ts に残す。
// lib は features に依存できない（.dependency-cruiser.cjs の lib-not-to-features）ため、
// データ型をここに移設し、features 側はここから re-export する。
// ──────────────────────────────────────────────

// リンクの二層構造
export type LinkLayer = "prov" | "knowledge";

// PROV 層: DAG 制約あり
export type ProvLinkType =
  | "derived_from"      // wasDerivedFrom: データ→考察
  | "used"              // used: 手順→試料
  | "generated"         // wasGeneratedBy: 手順→データ
  | "reproduction_of"   // wasDerivedFrom: 実験A→実験B
  | "informed_by";      // wasInformedBy: 手順2→手順1（前手順: @）

// 知識層: 循環 OK、タイプは1種類のみ（「リンクはリンク」原則）
export type KnowledgeLinkType = "reference";

export type LinkType = ProvLinkType | KnowledgeLinkType;

// PROV リンクかどうかの判定
export const PROV_LINK_TYPES: Set<string> = new Set([
  "derived_from", "used", "generated", "reproduction_of", "informed_by",
]);

export function isProvLink(type: string): boolean {
  return PROV_LINK_TYPES.has(type);
}

export type CreatedBy = "human" | "ai" | "system";

export type BlockLink = {
  id: string;
  /** リンク元ブロックID */
  sourceBlockId: string;
  /** リンク先ブロックID */
  targetBlockId: string;
  /** リンクタイプ */
  type: LinkType;
  /** PROV 層 or 知識層 */
  layer: LinkLayer;
  /** 誰が作成したか */
  createdBy: CreatedBy;
  /**
   * チャットの回答をノートに反映したとき・外の AI の改訂案を取り込んだときに張った参照の印。"knowledge" はナレッジのページ、
   * "record" はノート・素材。"record" は「引用 N 件について AI に聞く」の件数に数えない。
   * 印のある参照は、@ の文字が本文から無くなれば保存しない
   */
  fromAnswer?: "knowledge" | "record";
  /** リンク先がページの場合のページID（ページ間リンク用） */
  targetPageId?: string;
  /** リンク先ノートの Google Drive ファイル ID（ノート間参照用） */
  targetNoteId?: string;
  /** 参照元ノートにある具体的な output の identity */
  targetEntityId?: string;
  /** 選択時点での、参照元 step 内 output 順（0 始まり） */
  targetEntityIndex?: number;
  /** 選択時点での、参照元 step 内 output 件数 */
  targetEntityCount?: number;
  /** false の場合、identity は表の行位置由来で安定しない */
  targetEntityStable?: boolean;
  /**
   * 機械的に張った参照の目印。"title-mention" = トピックの本文に別のトピックの題が
   * 出てくることから、文字列の一致だけで張ったリンク記録（AI は使わない）。
   * 索引の outgoingLinks の via（"noteLink" など）とは別物。
   */
  via?: "title-mention";
  /** 参照元を投影した時点の更新日時。不安定な表行 identity の再利用防止に使う */
  targetSourceModifiedAt?: string;
  /** 現在ノート側に作った material span の entityId */
  sourceEntityId?: string;
  /**
   * 表のセルに入れた @リンクのとき、そのセルがある行の tableRowIdentity。
   * 表は 1 ブロックに全セルのリンクが並ぶので、同じ表に同じラベル（試料ごとの
   * data.txt 等）が並んでも、クリックを行ごとの正しい行き先へ届けるための手がかり。
   * これより前に作ったリンクには無い（その場合は従来どおりブロック単位で解決する）
   */
  sourceRowIdentity?: string;
  /** 投影未読・リンク切れでも表示するためのスナップショット */
  targetEntityLabel?: string;
  targetNoteTitle?: string;
  targetStepTitle?: string;
  /**
   * 出典つきナレッジページの本文の引用（`[[source:<id>|<一節>]]`）から作ったリンクのとき、
   * その文が言い換えた資料の一節（原文のまま・保存前に資料の文字と照合済み）。
   * PDF の資料なら、押すとこの一節の位置へ開く
   */
  targetQuote?: string;
  /**
   * 読み込み時の修復（repair-raw-citations.ts）で @リンクに直した引用のとき、直す前に本文に
   * あった文字と直した後の文字。出典照合の指紋（claimHashBody）は、before に戻して計算する（直しただけの
   * ページが「照合後に本文が変わった」と出ないように）
   */
  repaired?: { before: string; after: string };
};
