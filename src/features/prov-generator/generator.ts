// ──────────────────────────────────────────────
// PROV-JSON-LD 生成器
//
// ドキュメント全体を走査して PROV-JSON-LD を生成する。
// Phase 3: 関係を埋め込み形式に、テーブルを構造化属性に展開
// ──────────────────────────────────────────────

import { CORE_LABELS, normalizeLabel, classifyLabel, getHeadingLabelRole, LABEL_TO_ENTITY_SUBTYPE, type CoreLabel } from "../context-label/labels";
import { deriveActivityName } from "../context-label/activity-name";
import { parseAttributeBinding, PARENT_ACTIVITY_MARKER } from "../inline-label/attribute-binding";
import type { BlockLink } from "../block-link/link-types";
import { isProvLink } from "../block-link/link-types";
import { createWarning, type ProvWarning } from "./errors";
import { buildDocumentProvenanceBundle, type DocumentProvenanceBundle } from "../document-provenance/prov-output";
import { t } from "../../i18n";
import { extractTableCellText } from "../../lib/table-row-identity";
import { blockToPlainText } from "./plain-text";
import { calcOutflowOf, calcProvenanceOf, calcValueId } from "../../blocks/calc/provenance";
import { computeTableDisplayNames } from "../table-meta/auto-name";
import { ownGet, ownSet } from "../../lib/own-table";
import { mediaBlockName, mediaBlockUrl } from "../../lib/media-block-name";
import { NodeList, RelationList, relationKey } from "./prov-lists";

/** Date が表せる範囲（±8.64e15 ms）。超える値で toISOString() は投げる */
const MAX_DATE_MS = 8.64e15;

/**
 * 表の行のすべてへ同じものを写す所（表の下の画像・表を読む計算）で、写す数の合計の上限。
 * 行の数との掛け算になるので、小さな文書でもメモリを使い切れる。超えた分は行へ分けずに扱う
 */
const MAX_ROW_COPIES = 200_000;

// ── PROV-JSON-LD の型定義（Phase 3: 埋め込み形式） ──

/** 埋め込み属性（[属性] ラベルの段落テキスト、またはメディア子ブロック） */
export type ProvAttribute = {
  "rdfs:label": string;
  "graphium:blockId"?: string;
  "graphium:mediaUrl"?: string;
  "graphium:mediaType"?: string;
  /** インライン attribute 由来の場合の entityId（グラフ側からの編集・削除で span を特定する） */
  "graphium:entityId"?: string;
  /** メディアブロックのキャプション（PROV-O の rdfs:comment。空なら出さない） */
  "rdfs:comment"?: string;
};

export type ProvJsonLdNode = {
  "@id": string;
  "@type": string;
  "rdfs:label": string;
  /** メディアのキャプション（Entity）／手順の自由記述（Activity）。値があるときだけ出す */
  "rdfs:comment"?: string;
  "prov:used"?: { "@id": string }[];
  /** 同一 Entity が複数 Activity に生成され得るため配列（PROV-DM 上 Generation に
   *  cardinality 上限はない）。単一値だと最後の生成元で上書きされ生成エッジが欠落する。 */
  "prov:wasGeneratedBy"?: { "@id": string }[];
  /** Phase D-2: execution Entity から plan Entity への derivation 関係。
   *  ブロック間リンク由来（derived_from/reproduction_of/フォールバック射影）も同じ配列に入る。 */
  "prov:wasDerivedFrom"?: { "@id": string; "graphium:linkType"?: string }[];
  /** 改めた版の元（PROV-O の wasRevisionOf は wasDerivedFrom の一種）。
   *  計算が書き戻したあとの表（calctable_）だけが持つ。同じ線は wasDerivedFrom にも
   *  graphium:linkType "revision_of" で入るので、ビュー層は wasDerivedFrom だけ読めばよい。 */
  "prov:wasRevisionOf"?: { "@id": string }[];
  /** 段階（stage）チェーン専用。同一 [パラメータ] 表内の直前の段階 Activity への
   *  明示的な wasInformedBy（generator の他の informed_by は構造から導出し明示 edge を張らない — 例外）。 */
  "prov:wasInformedBy"?: { "@id": string }[];
  "graphium:attributes"?: ProvAttribute[];
  "graphium:blockId"?: string;
  /** 自動生成の Activity の種別（graphium:Transcription / graphium:Calculation） */
  "prov:type"?: string;
  /** 文字起こし Activity の開始・終了時刻（ISO 8601） */
  "prov:startTime"?: string;
  "prov:endTime"?: string;
  /** 段階子 Activity → 親（入れ子 step の場合は inner → outer）の包含関係 */
  "graphium:partOf"?: { "@id": string }[];
  /** "stage": [パラメータ] 表の行 ≥2 から生成した子 Activity であることを示す */
  "graphium:activityKind"?: "stage";
  /** 段階の 1 始まり連番（表示専用） */
  "graphium:stageIndex"?: number;
  [key: `graphium:${string}`]: any;
};

/** 自動生成の Activity（prov:type が graphium: で始まる。文字起こしと計算）か。
 *  利用者が書いた手順ではないので、ステップパネル・来歴の要約には出さない。
 *  PROV の書き出しと全体グラフには残す。 */
export function isSystemActivity(n: { "prov:type"?: unknown }): boolean {
  const t = n["prov:type"];
  return typeof t === "string" && t.startsWith("graphium:");
}

/**
 * 他ノートの output を受けて informed_by するリンクの参照（graphium:crossNoteLinks）。
 * @graph には入れず top-level に並べる。書き出し側（prov-export）が実績の受け渡しを
 * 組み立てるときの手がかりで、生成器が受け側（Activity / ローカルノード）を解決して添える。
 */
export type CrossNoteLinkRef = {
  linkId: string;
  type: "informed_by";
  sourceBlockId: string;
  /** 受け側 Activity（blockToActivityId、無ければ activity_<sourceBlockId>） */
  activityId?: string;
  /** 受け側ローカルノード（表の行 or inline_*_<sourceEntityId> に厳密一致） */
  localEntityId?: string;
  targetNoteId: string;
  targetBlockId: string;
  targetEntityId: string;
  targetEntityStable?: boolean;
  targetEntityIndex?: number;
  targetEntityCount?: number;
  targetEntityLabel?: string;
  targetNoteTitle?: string;
  targetStepTitle?: string;
};

export type ProvJsonLd = {
  "@context": {
    prov: "http://www.w3.org/ns/prov#";
    graphium: "https://kumagallium.github.io/Graphium/ns#";
    rdfs: "http://www.w3.org/2000/01/rdf-schema#";
    xsd: "http://www.w3.org/2001/XMLSchema#";
  };
  "@graph": ProvJsonLdNode[];
  "graphium:warnings"?: ProvWarning[];
  /** 他ノート参照（informed_by + targetNoteId）。0 件なら出さない */
  "graphium:crossNoteLinks"?: CrossNoteLinkRef[];
  /** ドキュメント来歴（Content Provenance とは分離した prov:Bundle） */
  "graphium:documentProvenance"?: DocumentProvenanceBundle;
};

// 後方互換: 旧型名をエイリアスとして維持
export type ProvDocument = ProvJsonLd;
export type ProvNode = ProvJsonLdNode;

// ── 内部中間表現（生成中に使用） ──

type InternalNode = {
  "@id": string;
  "@type": string;
  label: string;
  blockId: string;
  params?: Record<string, string>;
  attributes?: { label: string; blockId: string; mediaUrl?: string; mediaType?: string; entityId?: string; caption?: string }[];
  /** Entity サブタイプ（material / tool） */
  entitySubtype?: import("../context-label/labels").EntitySubtype;
  /** メディアブロックの種類（image / video / audio / pdf / file） */
  mediaType?: string;
  /** メディア URL */
  mediaUrl?: string;
  /** メディアブロックのキャプション（props.caption） */
  caption?: string;
  /** 構造化テーブル行の永続 identity */
  tableRowIdentity?: string;
  /** 段階（stage）子 Activity であることを示す（[パラメータ] 表の行 ≥2 から生成） */
  activityKind?: "stage";
  /** 段階の 1 始まり連番（表示専用。identity ではない） */
  stageIndex?: number;
  /** 文字起こし Activity 用（prov:type / prov:startTime / prov:endTime） */
  provType?: string;
  startTime?: string;
  endTime?: string;
};

type InternalRelation = {
  "@type": string;
  from: string;
  to: string;
  linkId?: string;
  /**
   * 元の BlockLink.type（"reproduction_of" 由来の wasDerivedFrom、
   * および used/generated の Activity 解決フォールバックのみ付与）。
   * @type だけでは区別できない由来を残す。export-jsonld で graphium:linkType として出力する。
   */
  linkType?: string;
};

// ── 入力データの型 ──

export type GeneratorInput = {
  /** BlockNote のブロック配列 */
  blocks: any[];
  /** blockId → ラベル文字列 */
  labels: Map<string, string>;
  /** ブロック間リンク（全リンク渡し可 — PROV 層のみ使用） */
  links: BlockLink[];
  /** ドキュメント来歴（オプション） */
  documentProvenance?: import("../document-provenance/types").DocumentProvenance;
  /**
   * メディアブロック (image/video/audio/file/pdf) のインラインラベル
   * (Phase D-3-β, 2026-04-30)。テキストハイライトと同等の役割を持ち、
   * 設計メモ §8.6 に従い blockId → {label, entityId} のサイドストアで保存される。
   */
  mediaInlineLabels?: Map<string, { label: CoreLabel; entityId: string }>;
  /**
   * 手順の自由記述（段落・箇条書き・コードなど Entity にならない本文）を Activity の
   * rdfs:comment に出すか。既定 true。
   */
  includeFreeText?: boolean;
  /**
   * 表のキャプション（blockId → 名前。無ければ ""）。計算ブロックが表を名前で読むので、
   * 名前 → 表のブロックを引き当てるのに使う。省くと無名の表の自動名（表 N）だけで引く
   */
  getTableCaption?: (blockId: string) => string;
};

// ── テーブル構造化パーサー ──

type StructuredTableRow = {
  name: string;
  attrs: Record<string, string>;
  rowIdentity?: string;
  /** 行のどこかにインライン画像があればその fileId（ノードのサムネイルに使う） */
  imageFileId?: string;
};

type StructuredTable = {
  rows: StructuredTableRow[];
};

/**
 * 表の行（見出し + 1 行以上。無ければ null）。関所を通らない本文も来るので、
 * 行や cells が壊れていても空の行として読む
 */
function tableRows(block: any): { cells: any[] }[] | null {
  const rows = block.content?.rows;
  if (!Array.isArray(rows) || rows.length < 2) return null;
  return rows.map((r: any) => (Array.isArray(r?.cells) ? r : { cells: [] }));
}

/** [使用したもの]/[結果] ラベル付きテーブルのヘッダーをkey、セルをvalueとして構造化 */
export function parseStructuredTable(block: any): StructuredTable | null {
  if (block.type !== "table") return null;

  const rows = tableRows(block);
  if (!rows) return null;

  // ヘッダー行
  const headerRow = rows[0];
  const headers = headerRow.cells.map((cell: any) => extractCellText(cell));

  const dataRows: StructuredTableRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].cells;
    const name = extractCellText(cells[0]);
    if (!name) continue;

    const attrs: Record<string, string> = {};
    for (let j = 1; j < cells.length && j < headers.length; j++) {
      const value = extractCellText(cells[j]);
      if (value) {
        ownSet(attrs, headers[j], value);
      }
    }
    const rowIdentity = extractTableRowIdentity(cells[0]);
    // 行の中のインライン画像（セルに埋めた画像）。ノードにサムネイルを出すために拾う
    const imageFileId = findInlineImageFileId(cells);
    dataRows.push({
      name,
      attrs,
      ...(rowIdentity ? { rowIdentity } : {}),
      ...(imageFileId ? { imageFileId } : {}),
    });
  }

  return { rows: dataRows };
}

/**
 * [パラメータ] ラベルのテーブルを key=value のパラメータ集合として構造化する。
 * 案B（列名=key）: ヘッダー行をパラメータ名（key）、先頭データ行を値（value）として扱う。
 * 手順（Activity）や親 Entity の params に展開して使う。
 * データ行が複数ある場合は先頭行を採用する（1 ステップのパラメータは 1 行を想定）。
 */
export function parseParameterTable(block: any): Record<string, string> | null {
  if (block.type !== "table") return null;

  const rows = tableRows(block);
  if (!rows) return null;

  const headers = rows[0].cells.map((cell: any) => extractCellText(cell));
  const valueCells = rows[1].cells;

  const params: Record<string, string> = {};
  for (let j = 0; j < headers.length && j < valueCells.length; j++) {
    const key = headers[j];
    const value = extractCellText(valueCells[j]);
    if (key && value) {
      ownSet(params, key, value);
    }
  }

  return Object.keys(params).length > 0 ? params : null;
}

/**
 * [パラメータ] ラベルのテーブルを **行ごと** に構造化する（段階 stage 対応）。
 * parseParameterTable と異なり rows[1..] の全データ行を対象にする。
 * key または value が空のセルは除外し、params が空になる行（全セル空）はスキップする。
 * 有効行が 0 なら null。
 */
export function parseParameterTableRows(
  block: any,
): { params: Record<string, string>; rowIdentity?: string }[] | null {
  if (block.type !== "table") return null;

  const rows = tableRows(block);
  if (!rows) return null;

  const headers = rows[0].cells.map((cell: any) => extractCellText(cell));

  const result: { params: Record<string, string>; rowIdentity?: string }[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].cells;
    const params: Record<string, string> = {};
    for (let j = 0; j < headers.length && j < cells.length; j++) {
      const key = headers[j];
      const value = extractCellText(cells[j]);
      if (key && value) {
        ownSet(params, key, value);
      }
    }
    if (Object.keys(params).length === 0) continue; // 全セル空の行はスキップ
    const rowIdentity = extractTableRowIdentity(cells[0]);
    result.push({ params, ...(rowIdentity ? { rowIdentity } : {}) });
  }

  return result.length > 0 ? result : null;
}

// ── メイン生成関数 ──

export function generateProvDocument(input: GeneratorInput): ProvJsonLd {
  const { blocks, labels } = input;
  // PROV 層のリンクのみ使用（知識層は PROV グラフに含めない）
  const links = input.links.filter((l) => !l.layer || isProvLink(l.type));
  const warnings: ProvWarning[] = [];
  const nodes = new NodeList<InternalNode>();
  const relations = new RelationList<InternalRelation>();

  if (import.meta.env?.DEV) {
    console.group("[PROV] 生成開始");
    console.log("ブロック数:", blocks.length, "ラベル数:", labels.size, "リンク数:", links.length);
  }

  const tree = indexBlocks(blocks);
  const flatBlocks = tree.flat;

  // ── Step 0: step コンテナの containment 解決 ──
  // 「手順」は 2 通りの書き方がある:
  //   (旧) 見出し + procedure ラベル → 見出しのスコープ範囲が Activity の境界
  //   (新) step コンテナブロック     → 子孫（親子関係）が Activity の境界
  // どちらも「内側にある Entity はその Activity のもの」という同じ不変量を表す。
  // ここでは後者を先に解決し、blockId → その Activity を引ける表を作る。
  //
  // step はラベルを持たない（labels は context-label 由来）ので、ラベル経由の
  // Activity 判定（coreToProvRole）には乗らない。Activity ノードは別途 emit する。
  // step の中に計画/結果（phase）の概念は持ち込まない。予定と実際の区別が
  // 効くのは「プロトコル 1 本 × 実施 N 回」を比較するときで、それはノート単位の
  // 分離（partOfPlanNoteId）が既に担う。step 内の帯として持たせる案は検討の上で
  // 撤回した（消費者のいないメタデータと引き換えに、書くたびの判断を増やすため）。
  const stepOwner = new Map<string, string>();
  const stepBlocks: any[] = [];
  // 入れ子 step の直近の外側 step（activity_<inner> → activity_<outer>）。
  // stepOwner とは別に持つ理由: stepOwner は「内側が勝つ」束縛用（Entity がどの
  // Activity のものか）で、こちらは「step 自身の入れ子構造」を表す包含関係。
  const stepParent = new Map<string, string>();
  const collectSteps = (list: any[], inherited: string | null) => {
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      // 入れ子の step は内側が勝つ（＝最も近い祖先 step に束縛される）
      const owner = b.type === "step" ? `activity_${b.id}` : inherited;
      if (b.type === "step") {
        stepBlocks.push(b);
        // inherited は「この step に入る直前の束縛先」＝最も近い祖先 step の
        // Activity id（step でないブロックは owner をそのまま引き継ぐため）。
        if (inherited) stepParent.set(`activity_${b.id}`, inherited);
      }
      if (owner && b.id) stepOwner.set(b.id, owner);
      if (Array.isArray(b.children)) collectSteps(b.children, owner);
    }
  };
  collectSteps(blocks, null);

  // ── Step 1: ラベルパーサー ──

  type LabeledBlock = {
    block: any;
    rawLabel: string;
    label: string;
    coreLabel: CoreLabel | null;
    provRole: string | null;
  };

  const labeledBlocks: LabeledBlock[] = [];

  for (const block of flatBlocks) {
    const rawLabel = labels.get(block.id);
    if (!rawLabel) continue;

    const normalized = normalizeLabel(rawLabel);
    const layer = classifyLabel(normalized);

    if (layer === "free") {
      warnings.push(createWarning("unknown-label", block.id, `"${rawLabel}" はフリーラベル — PROVに変換しません`));
      continue;
    }

    const coreLabel = (layer === "core" ? normalized : null) as CoreLabel | null;
    const provRole = coreLabel ? coreToProvRole(coreLabel, block) : null;

    labeledBlocks.push({ block, rawLabel, label: normalized, coreLabel, provRole });
  }

  // ── Step 2: @リンク解析 ──

  // 孤立リンク（削除済みブロックへの参照）を除外し、有効なリンクのみ処理する
  const validLinks: BlockLink[] = [];
  // ノート横断の informed_by（graphium:crossNoteLinks 用。統合後に受け側を解決する）
  const crossNoteRaw: BlockLink[] = [];
  const informedByMap = new Map<string, BlockLink[]>();
  for (const link of links) {
    const sourceExists = tree.byId.has(link.sourceBlockId);
    const targetExists = tree.byId.has(link.targetBlockId);

    if (!sourceExists) {
      warnings.push(createWarning("broken-link", link.sourceBlockId,
        `リンク ${link.type} の元 ${link.sourceBlockId} が存在しません — スキップ`));
      continue;
    }

    // ノート横断（targetNoteId）は参照元 Activity をこのローカル投影へ合成しない。
    // 現在側に作った material span の used は通常の inline 投影で残る。
    if (link.targetNoteId) {
      if (link.type === "informed_by" && link.targetEntityId) crossNoteRaw.push(link);
      continue;
    }

    // ページ横断（targetPageId が現ページ外を指す）も同じ「ノートの PROV は自己完結」
    // 原則でこのページには射影しない。auto-link（system 生成の derived_from）が該当。
    // これはデータの壊れではないので broken-link 警告は出さない。
    if (link.targetPageId && !targetExists) continue;

    if (!targetExists) {
      warnings.push(createWarning("broken-link", link.sourceBlockId,
        `リンク ${link.type} の先 ${link.targetBlockId} が存在しません — スキップ`));
      continue;
    }

    validLinks.push(link);
    if (link.type === "informed_by") {
      const existing = informedByMap.get(link.sourceBlockId) ?? [];
      existing.push(link);
      informedByMap.set(link.sourceBlockId, existing);
    }
  }

  // ── Step 3: Activity ノード生成 ──

  // step の中にある procedure 見出しからは Activity を作らない。
  // step が既に Activity 境界なので、二重に作ると同じ内容が 2 つの Activity に
  // 束縛されてしまう（containment を優先する）。
  const activities = labeledBlocks.filter(
    (lb) => lb.provRole === "prov:Activity" && !stepOwner.has(lb.block.id),
  );

  for (const act of activities) {
    const blockId = act.block.id;
    // 見出しの連番プレフィックス（"1. " "1.1 " "a. " 等）は activity 名から除く（非破壊）
    const actLabel = deriveActivityName(getBlockText(act.block));
    nodes.push({
      "@id": `activity_${blockId}`,
      "@type": "prov:Activity",
      label: actLabel,
      blockId,
    });
  }

  // step コンテナ → Activity。ラベルを持たないので上のループとは別に emit する。
  // タイトルは block の content（inline content）にあるので、見出しと同じ経路で読める。
  for (const step of stepBlocks) {
    nodes.push({
      "@id": `activity_${step.id}`,
      "@type": "prov:Activity",
      label: deriveActivityName(getBlockText(step)),
      blockId: step.id,
    });
  }

  // 入れ子 step: 内側 → 直近の外側 step へ graphium:partOf。activityKind は付けない
  // （入れ子 step は従来どおり独立した Activity・独立カードのまま）。
  for (const [innerActId, outerActId] of stepParent) {
    relations.push({ "@type": "graphium:partOf", from: innerActId, to: outerActId });
  }

  // ── スコープ解決 ──
  // Phase D-2 (2026-04-30): Activity スコープに加え、Plan/Result phase のスコープも追跡。
  //   - phase 見出し (#plan / #result) は Activity スコープを **作らない**（Activity は procedure のみ）
  //   - phase 見出しは「現在の Activity 内における phase コンテキスト」を切り替えるだけ
  //   - 同レベル以上の見出しが現れたら phase もクリア（procedure と同じ pop ルール）
  type Phase = "plan" | "result" | undefined;
  const blockToActivityId = new Map<string, string>();
  const blockToPhase = new Map<string, Phase>();
  const scopeStack: { level: number; activityId: string }[] = [];
  const phaseStack: { level: number; phase: Phase }[] = [];
  for (const block of flatBlocks) {
    // step の内側にある見出しは、外側の見出しスコープを操作しない。
    // step が Activity 境界なので、中の見出しは単なる小見出しとして扱う
    // （ここで pop/push させると step を跨いでスコープが壊れる）。
    if (block.type === "heading" && !stepOwner.has(block.id)) {
      const level = block.props?.level ?? 2;
      const label = labels.get(block.id);
      const normalized = label ? normalizeLabel(label) : null;

      while (scopeStack.length > 0 && scopeStack[scopeStack.length - 1].level >= level) {
        scopeStack.pop();
      }
      while (phaseStack.length > 0 && phaseStack[phaseStack.length - 1].level >= level) {
        phaseStack.pop();
      }

      if (normalized === "procedure") {
        const role = getHeadingLabelRole(level, normalized);
        if (role === "activity") {
          scopeStack.push({ level, activityId: `activity_${block.id}` });
        }
      } else if (normalized === "plan" || normalized === "result") {
        phaseStack.push({ level, phase: normalized });
      }
    }
    // step の子孫は containment で束縛する（見出しスコープより優先）。
    // step 外のブロックは従来どおり見出しスコープに従う。
    const currentActivityId =
      stepOwner.get(block.id) ??
      (scopeStack.length > 0 ? scopeStack[scopeStack.length - 1].activityId : null);
    if (currentActivityId) {
      blockToActivityId.set(block.id, currentActivityId);
    }
    const currentPhase = phaseStack.length > 0
      ? phaseStack[phaseStack.length - 1].phase
      : undefined;
    if (currentPhase) {
      blockToPhase.set(block.id, currentPhase);
    }
  }

  function getActivityIdsForScope(blockId: string): string[] {
    const scopeActId = blockToActivityId.get(blockId);
    if (!scopeActId) return [];
    return [scopeActId];
  }

  function getPhaseForBlock(blockId: string): Phase {
    return blockToPhase.get(blockId);
  }

  /** メディアブロックの場合にラベル・mediaType・mediaUrl を返すヘルパー */
  const MEDIA_BLOCK_TYPES_SET = new Set(["image", "video", "audio", "file", "pdf"]);
  function getEntityLabelAndMedia(block: any): { label: string; mediaType?: string; mediaUrl?: string; caption?: string } {
    // url・name は文字列のときだけ読む（文字列でない値・復号できない % で投げない。lib/media-block-name）
    const url = MEDIA_BLOCK_TYPES_SET.has(block.type) ? mediaBlockUrl(block) : "";
    if (url) {
      const name = mediaBlockName(block);
      const caption = getMediaCaption(block);
      return { label: name, mediaType: block.type, mediaUrl: url, ...(caption ? { caption } : {}) };
    }
    return { label: getBlockText(block) };
  }

  // ── material / tool → Entity + used 関係 ──
  // Phase 3: テーブルの場合は行ごとに個別 Entity に展開
  const INPUT_LABELS: CoreLabel[] = ["material", "tool"];
  for (const lb of labeledBlocks) {
    if (lb.coreLabel && INPUT_LABELS.includes(lb.coreLabel)) {
      const subtype = lb.coreLabel ? LABEL_TO_ENTITY_SUBTYPE[lb.coreLabel] : undefined;
      if (lb.block.type === "table") {
        // テーブル: 行ごとに個別 Entity を生成
        const parsed = parseStructuredTable(lb.block);
        if (parsed && parsed.rows.length > 0) {
          // 同名行による @id 衝突を防ぐ。初出は従来形式、重複時のみ連番を付与
          // （同名 2 行が同一 @id になると nodeMap で後勝ち上書きされ params/エッジが消える）。
          const seenName = new Map<string, number>();
          for (const row of parsed.rows) {
            const seq = (seenName.get(row.name) ?? 0) + 1;
            seenName.set(row.name, seq);
            const entityId = seq === 1
              ? `entity_${lb.block.id}_${row.name}`
              : `entity_${lb.block.id}_${row.name}_${seq}`;
            nodes.push({
              "@id": entityId,
              "@type": "prov:Entity",
              label: row.name,
              blockId: lb.block.id,
              params: Object.keys(row.attrs).length > 0 ? row.attrs : undefined,
              entitySubtype: subtype,
              tableRowIdentity: row.rowIdentity,
              // セルに埋めた画像はノードのサムネイルにも出す（画像ブロック由来の
              // Entity と同じ見え方に揃える）。url は provider が解決できる形にする
              ...(row.imageFileId
                ? { mediaType: "image", mediaUrl: `media-server://${row.imageFileId}` }
                : {}),
            });
            for (const actId of getActivityIdsForScope(lb.block.id)) {
              relations.push({ "@type": "prov:used", from: actId, to: entityId });
            }
          }
        } else if (!parsed) {
          // テーブルとして読めない（ヘッダしか無い等）ときだけ、
          // テーブル全体を 1 Entity として拾うフォールバック
          const entityId = `entity_${lb.block.id}`;
          nodes.push({
            "@id": entityId,
            "@type": "prov:Entity",
            label: getBlockText(lb.block),
            blockId: lb.block.id,
            entitySubtype: subtype,
          });
          for (const actId of getActivityIdsForScope(lb.block.id)) {
            relations.push({ "@type": "prov:used", from: actId, to: entityId });
          }
        }
        // parsed かつ行ゼロ = 名前がまだ空の行しかない表。名前の無いものは
        // まだ「モノ」ではないのでノードにしない（表を作った直後の状態）。
        // ここを拾うと、id を名前にしたノードがグラフに現れる（実バグ）
      } else {
        // 段落・メディア: ヘルパーでラベルとメディア属性を取得
        const entityId = `entity_${lb.block.id}`;
        const { label: entityLabel, mediaType, mediaUrl, caption } = getEntityLabelAndMedia(lb.block);
        nodes.push({
          "@id": entityId,
          "@type": "prov:Entity",
          label: entityLabel,
          blockId: lb.block.id,
          entitySubtype: subtype,
          mediaType,
          mediaUrl,
          ...(caption ? { caption } : {}),
        });
        for (const actId of getActivityIdsForScope(lb.block.id)) {
          relations.push({ "@type": "prov:used", from: actId, to: entityId });
        }
      }
    }
  }

  // ── output → Entity + wasGeneratedBy 関係 ──
  // Phase 3: テーブルの場合は行ごとに個別 Entity に展開
  // NOTE: PROV ノード ID 接頭辞は歴史的経緯で `result_` のまま維持（後方互換）。
  for (const lb of labeledBlocks) {
    if (lb.coreLabel === "output") {
      if (lb.block.type === "table") {
        const parsed = parseStructuredTable(lb.block);
        if (parsed && parsed.rows.length > 0) {
          // 同名行による @id 衝突を防ぐ（初出は従来形式、重複時のみ連番）。
          const seenName = new Map<string, number>();
          for (const row of parsed.rows) {
            const seq = (seenName.get(row.name) ?? 0) + 1;
            seenName.set(row.name, seq);
            const entityId = seq === 1
              ? `result_${lb.block.id}_${row.name}`
              : `result_${lb.block.id}_${row.name}_${seq}`;
            nodes.push({
              "@id": entityId,
              "@type": "prov:Entity",
              label: row.name,
              blockId: lb.block.id,
              params: Object.keys(row.attrs).length > 0 ? row.attrs : undefined,
              tableRowIdentity: row.rowIdentity,
              // セルに埋めた画像はノードのサムネイルにも出す（画像ブロック由来の
              // Entity と同じ見え方に揃える）。url は provider が解決できる形にする
              ...(row.imageFileId
                ? { mediaType: "image", mediaUrl: `media-server://${row.imageFileId}` }
                : {}),
            });
            for (const actId of getActivityIdsForScope(lb.block.id)) {
              relations.push({ "@type": "prov:wasGeneratedBy", from: entityId, to: actId });
            }
          }
        } else if (!parsed) {
          // 入力側と同じ: 表として読めないときだけ全体を 1 Entity にする。
          // 名前がまだ空の行しかない表（作った直後）はノードにしない
          const entityId = `result_${lb.block.id}`;
          const { label: entityLabel, mediaType, mediaUrl, caption } = getEntityLabelAndMedia(lb.block);
          nodes.push({
            "@id": entityId,
            "@type": "prov:Entity",
            label: entityLabel,
            blockId: lb.block.id,
            mediaType,
            mediaUrl,
            ...(caption ? { caption } : {}),
          });
          for (const actId of getActivityIdsForScope(lb.block.id)) {
            relations.push({ "@type": "prov:wasGeneratedBy", from: entityId, to: actId });
          }
        }
      } else {
        // 段落・メディア
        const entityId = `result_${lb.block.id}`;
        const { label: entityLabel, mediaType, mediaUrl, caption } = getEntityLabelAndMedia(lb.block);
        nodes.push({
          "@id": entityId,
          "@type": "prov:Entity",
          label: entityLabel,
          blockId: lb.block.id,
          mediaType,
          mediaUrl,
          ...(caption ? { caption } : {}),
        });
        for (const actId of getActivityIdsForScope(lb.block.id)) {
          relations.push({ "@type": "prov:wasGeneratedBy", from: entityId, to: actId });
        }
      }
    }
  }

  // ── attribute → 親ノードの graphium:attributes に埋め込み ──
  // 独立ノードは作らず、親の Entity/Activity のプロパティとして格納
  // ※ output ノード生成後に実行する（result_ ノードを参照するため）
  for (const lb of labeledBlocks) {
    if (lb.coreLabel === "attribute") {
      // テーブルの [パラメータ] は key=value の構造化パラメータとして展開し、
      // 親 Entity または手順（Activity）の params にマージする（案B: 列名=key）。
      //
      // 段階（stage）の投影規則（feat/step-stage-rows）:
      //   - 親が Entity（findParentLabeledNodeId が entity_ / result_ を返す）→
      //     従来どおり parseParameterTable の結果（1 行目）をマージ。段階化しない。
      //   - 親が Activity（parentNodeId が null になる procedure 見出し／step
      //     コンテナのどちらも、labels 経由で material/tool/output に解決できない
      //     ため null になる。findParentLabeledNodeId 参照）:
      //     - 有効行 1 → 従来どおり親 Activity の params にマージ（子は作らない）
      //     - 有効行 ≥2 → 親には何もマージせず、行ごとに子 Activity（段階）を生成する
      if (lb.block.type === "table") {
        const parentNodeId = findParentLabeledNodeId(lb.block.id, tree, labels);

        if (parentNodeId) {
          // 親が Entity。段階化しない（従来どおり）。
          const params = parseParameterTable(lb.block);
          if (params) {
            const node = nodes.get(parentNodeId);
            if (node) node.params = { ...(node.params ?? {}), ...params };
          }
          continue;
        }

        // 親が Activity（procedure 見出し／step コンテナのスコープに帰属）
        const rows = parseParameterTableRows(lb.block);
        if (!rows) continue;

        for (const actId of getActivityIdsForScope(lb.block.id)) {
          const parentActNode = nodes.get(actId);
          if (!parentActNode) continue;

          if (rows.length === 1) {
            // 有効行 1 → 従来どおり親 Activity にマージ（子は作らない）。
            // parseParameterTableRows は空セル行を読み飛ばして走査するため、
            // 「1 行目が全セル空・2 行目に値がある」ような表では rows[0] が
            // 物理的な rows[1] と一致しないことがある。旧 parseParameterTable
            // （物理的な rows[1] だけを見る）と結果を完全に一致させ、既存ノートの
            // PROV 出力を変えないよう、ここでは旧関数の結果をそのままマージする。
            const legacyParams = parseParameterTable(lb.block);
            if (legacyParams) {
              parentActNode.params = { ...(parentActNode.params ?? {}), ...legacyParams };
            }
            continue;
          }

          // 有効行 ≥2 → 行ごとに子 Activity（段階）を生成。
          // 段階間は明示的に prov:wasInformedBy を張る（下記「informed_by」節の
          // 例外 — 段階には出力 Entity が無く unification で表現できないため）。
          let prevChildId: string | null = null;
          rows.forEach((row, idx) => {
            const n = idx + 1;
            const childId = row.rowIdentity
              ? `activity_${lb.block.id}_${row.rowIdentity}`
              : `activity_${lb.block.id}_${n}`;
            nodes.push({
              "@id": childId,
              "@type": "prov:Activity",
              label: t("prov.stageLabel", { parent: parentActNode.label, n: String(n) }),
              blockId: lb.block.id,
              params: row.params,
              tableRowIdentity: row.rowIdentity,
              activityKind: "stage",
              stageIndex: n,
            });
            relations.push({ "@type": "graphium:partOf", from: childId, to: actId });
            if (prevChildId) {
              relations.push({ "@type": "prov:wasInformedBy", from: childId, to: prevChildId });
            }
            prevChildId = childId;
          });
        }
        continue;
      }

      // メディアブロックの場合はファイル名・URL・タイプを取得
      const { label: attrLabel, mediaUrl, mediaType, caption: attrCaption } = getEntityLabelAndMedia(lb.block);
      const attrEntry = {
        label: attrLabel,
        blockId: lb.block.id,
        mediaUrl,
        mediaType,
        ...(attrCaption ? { caption: attrCaption } : {}),
      };

      // 親ブロックの PROV ノードを探す
      const parentNodeId = findParentLabeledNodeId(lb.block.id, tree, labels);
      if (parentNodeId) {
        const parentNode = nodes.get(parentNodeId);
        if (parentNode) {
          if (!parentNode.attributes) parentNode.attributes = [];
          parentNode.attributes.push(attrEntry);
        }
      } else {
        // 親がない場合はスコープの Activity に埋め込む
        for (const actId of getActivityIdsForScope(lb.block.id)) {
          const actNode = nodes.get(actId);
          if (actNode) {
            if (!actNode.attributes) actNode.attributes = [];
            actNode.attributes.push(attrEntry);
          }
        }
      }
    }
  }

  // ── ラベルなしメディアブロック → 祖先 Entity の属性として埋め込み ──
  // ブロックツリーの親子関係を辿り、[材料]/[ツール]/[結果] の祖先があれば
  // その Entity の属性として埋め込む。

  const MEDIA_BLOCK_TYPES = ["image", "video", "audio", "file", "pdf"];
  const ENTITY_LABEL_SET: CoreLabel[] = ["material", "tool", "output"];

  // ラベルなしメディアブロックの祖先を探して属性として埋め込む
  const embeddedMediaIds = new Set<string>();

  // Phase D-3-β: メディアインラインラベル付きブロックは後続の集約パスで
  // 直接 Entity 化されるため、祖先 attribute 化からは除外する。
  const mediaInlineLabeledIds = new Set<string>();
  if (input.mediaInlineLabels) {
    for (const id of input.mediaInlineLabels.keys()) mediaInlineLabeledIds.add(id);
  }

  let mediaCopies = 0;
  for (const block of flatBlocks) {
    // ラベル付き or 非メディア → スキップ
    if (labels.has(block.id)) continue;
    if (mediaInlineLabeledIds.has(block.id)) continue;
    if (!MEDIA_BLOCK_TYPES.includes(block.type)) continue;
    const url = mediaBlockUrl(block);
    if (!url) continue;

    // ブロックツリーを遡って [材料]/[ツール]/[結果] の祖先を探す
    const parentNodeId = findParentLabeledNodeId(block.id, tree, labels);
    if (!parentNodeId) continue;

    const mediaName = mediaBlockName(block);
    const mediaCaption = getMediaCaption(block);

    // 親ノードを探す（テーブル展開時は複数行 Entity がある → 全行に付与）
    const parentNodes = nodes.family(parentNodeId);
    mediaCopies += parentNodes.length;
    if (mediaCopies > MAX_ROW_COPIES) break;

    for (const parentNode of parentNodes) {
      if (!parentNode.attributes) parentNode.attributes = [];
      parentNode.attributes.push({
        label: mediaName,
        blockId: block.id,
        mediaUrl: url,
        mediaType: block.type,
        ...(mediaCaption ? { caption: mediaCaption } : {}),
      });
    }

    // 実際にどこかへ畳まれた（親ノードがある）ときだけ「出た」扱いにする
    if (parentNodes.length > 0) embeddedMediaIds.add(block.id);
  }

  // ── メディアブロック → Entity（ラベル付きセクション内、かつ子ブロックでないもの） ──
  // フラットブロックを走査し、直前のラベルコンテキスト（[材料]/[ツール]/[結果]）を追跡。
  // メディアブロックがラベル付きセクション内にあれば PROV Entity として生成する。
  // 同一 URL のメディアは 1 Entity にまとめ、複数の prov:used/wasGeneratedBy を付与。
  // ※ 子ブロックとして既に親の属性に埋め込まれたメディアは除外。

  type EntityLabelContext = { coreLabel: CoreLabel };

  let currentEntityLabel: EntityLabelContext | null = null;
  // 文脈が設定された時点の所属カラム id（カラム外は null）。
  // flat 走査ではカラムを「抜けた」ことを示すブロックが並ばない
  // （最終カラムの末尾の直後にトップレベルのブロックが来る）ため、
  // 所属カラムの変化で脱出を検出してリセットする。
  let currentEntityLabelOwner: string | null = null;
  // blockId → 最寄りの祖先 column の id（カラム外は null）
  const columnOwnerOf = new Map<string, string | null>();
  {
    const walkOwners = (bs: any[], owner: string | null) => {
      for (const b of bs ?? []) {
        columnOwnerOf.set(b.id, owner);
        if (b.children?.length) {
          walkOwners(b.children, b.type === "column" ? b.id : owner);
        }
      }
    };
    walkOwners(blocks, null);
  }
  // URL → デデュプ情報（同一メディアを 1 Entity にまとめる）
  const mediaEntityMap = new Map<string, {
    entityId: string;
    activityIds: Set<string>;
    coreLabel: CoreLabel;
  }>();

  for (const block of flatBlocks) {
    // カラム境界の脱出検出: 文脈を設定したカラムと所属が変わったらリセット
    // （カラム 3 の [材料] がカラム直後のトップレベル画像に漏れないように）
    if (
      currentEntityLabel &&
      (columnOwnerOf.get(block.id) ?? null) !== currentEntityLabelOwner
    ) {
      currentEntityLabel = null;
    }

    // ラベルコンテキストの更新
    const rawLabel = labels.get(block.id);
    if (rawLabel) {
      const normalized = normalizeLabel(rawLabel);
      // テーブルの entity 系ラベル（構造テーブル）は自己完結（各行が Entity）であり、
      // 後続のメディアブロックへ文脈を流さない。流すと、テーブルの直後に置いた
      // 無関係な画像まで material/output として取り込まれてしまう（誤検出）。
      if (ENTITY_LABEL_SET.includes(normalized as CoreLabel) && block.type !== "table") {
        currentEntityLabel = { coreLabel: normalized as CoreLabel };
        currentEntityLabelOwner = columnOwnerOf.get(block.id) ?? null;
      } else {
        // procedure / attribute / 構造テーブル などはメディアのコンテキストをリセット
        currentEntityLabel = null;
      }
    }

    // 見出し / step コンテナでコンテキストをリセット（新しいセクションの開始）
    // step も工程の境界なので、直前の [材料] 文脈が step の中の画像に漏れないようにする。
    // カラム（columnList / column）も同様に境界として扱う — flat 走査では
    // カラム 1 の末尾の直後にカラム 2 の先頭が並ぶため、リセットしないと
    // カラム 1 の [材料] 文脈がカラム 2 の未ラベル画像に漏れる。
    if (
      (block.type === "heading" ||
        block.type === "step" ||
        block.type === "columnList" ||
        block.type === "column") &&
      !rawLabel
    ) {
      currentEntityLabel = null;
    }

    // メディアブロックの検出（子ブロックとして既に処理済みのものは除外）
    if (
      MEDIA_BLOCK_TYPES.includes(block.type) &&
      mediaBlockUrl(block) &&
      currentEntityLabel &&
      !embeddedMediaIds.has(block.id) &&
      !mediaInlineLabeledIds.has(block.id) // Phase D-3-β: インラインラベル付きは別経路
    ) {
      const url = mediaBlockUrl(block);
      const actIds = getActivityIdsForScope(block.id);
      const { coreLabel } = currentEntityLabel;

      if (mediaEntityMap.has(url)) {
        // 同一メディア → Activity 関係のみ追加
        const existing = mediaEntityMap.get(url)!;
        for (const actId of actIds) {
          existing.activityIds.add(actId);
        }
      } else {
        // 新規メディア Entity を生成
        const prefix = coreLabel === "output" ? "result_media" : "entity_media";
        const entityId = `${prefix}_${block.id}`;
        const mediaName = mediaBlockName(block);

        const subtype = LABEL_TO_ENTITY_SUBTYPE[coreLabel];
        const sectionCaption = getMediaCaption(block);
        nodes.push({
          "@id": entityId,
          "@type": "prov:Entity",
          label: mediaName,
          blockId: block.id,
          entitySubtype: subtype,
          mediaType: block.type,
          mediaUrl: url,
          ...(sectionCaption ? { caption: sectionCaption } : {}),
        });

        mediaEntityMap.set(url, {
          entityId,
          activityIds: new Set(actIds),
          coreLabel,
        });
      }
    }
  }

  // メディア Entity の PROV 関係を生成
  for (const [, info] of mediaEntityMap) {
    for (const actId of info.activityIds) {
      if (info.coreLabel === "output") {
        relations.push({ "@type": "prov:wasGeneratedBy", from: info.entityId, to: actId });
      } else {
        relations.push({ "@type": "prov:used", from: actId, to: info.entityId });
      }
    }
  }

  // ── インラインハイライト → Entity / Attribute（Phase D-1, 2026-04-30） ──
  //
  // BlockNote のインライン style (`inlineMaterial / inlineTool / inlineAttribute /
  // inlineOutput`) を読み取り、PROV Entity / Attribute を生成する。
  //
  // - 同 entityId を持つ複数の text inline は 1 つの Entity に集約（テキスト連結）
  // - material / tool → prov:used
  // - output → prov:wasGeneratedBy
  // - attribute (Parameter) → 同ブロック内で最寄りの Entity ハイライトに従属、なければ親 Activity
  //
  // 実装メモ:
  //   - block-level [material]/[tool]/[output]/[attribute] は legacy として共存可能だが、
  //     Phase C-2 のマイグレーションでインライン style に変換されているはず
  //   - ID は `inline_<label>_<entityId>` で安定させ、衝突を防ぐ
  type InlineHighlightSegment = {
    blockId: string;
    label: CoreLabel;
    entityId: string;
    text: string;
    /** ブロック内の char offset 開始（最寄り Entity 検索用） */
    charStart: number;
    /** ブロック内の char offset 終了 */
    charEnd: number;
    /**
     * Phase F: attribute のみ。明示指定された親 entity / "activity" / null。
     * null は最寄り Entity 推論（旧挙動）。
     */
    parentOverride?: string | null;
  };

  const inlineSegments: InlineHighlightSegment[] = [];
  const STYLE_TO_LABEL: Record<string, CoreLabel> = {
    inlineMaterial: "material",
    inlineTool: "tool",
    inlineAttribute: "attribute",
    inlineOutput: "output",
  };

  for (const block of flatBlocks) {
    const content = block?.content;
    if (!Array.isArray(content)) continue;
    let charOffset = 0;
    const collectFromText = (textInline: any) => {
      const text: string = typeof textInline?.text === "string" ? textInline.text : "";
      const styles = textInline?.styles ?? {};
      const len = text.length;
      for (const styleKey of Object.keys(STYLE_TO_LABEL)) {
        const raw = ownGet<any>(styles, styleKey);
        if (typeof raw === "string" && raw) {
          const labelKind = STYLE_TO_LABEL[styleKey];
          let entityId: string = raw;
          let parentOverride: string | null = null;
          if (labelKind === "attribute") {
            const b = parseAttributeBinding(raw);
            entityId = b.entityId;
            parentOverride = b.parentEntityId;
            if (!entityId) continue;
          }
          inlineSegments.push({
            blockId: block.id,
            label: labelKind,
            entityId,
            text,
            charStart: charOffset,
            charEnd: charOffset + len,
            parentOverride,
          });
        }
      }
      charOffset += len;
    };
    for (const c of content) {
      if (c?.type === "text") {
        collectFromText(c);
      } else if (c?.type === "link" && Array.isArray(c.content)) {
        for (const lc of c.content) {
          if (lc?.type === "text") collectFromText(lc);
        }
      } else if (typeof c === "string") {
        charOffset += c.length;
      }
    }
  }

  // entityId × ブロック の単位で Entity / Attribute をまとめる
  type AggregatedEntity = {
    label: CoreLabel;
    entityId: string;
    blockId: string;
    text: string;
    /** このブロック内での文字範囲（最寄り Entity 検索用） */
    charStart: number;
    charEnd: number;
    /** メディアブロック由来の場合のメディア URL */
    mediaUrl?: string;
    /** メディアブロック由来の場合のメディア種別 (image/video/audio/file/pdf) */
    mediaType?: string;
    /** メディアブロック由来の場合のキャプション */
    caption?: string;
    /** Phase F: attribute のみ。明示指定 parent。null/undefined は最寄り推論。 */
    parentOverride?: string | null;
  };
  const aggregatedByKey = new Map<string, AggregatedEntity>();
  for (const seg of inlineSegments) {
    const key = `${seg.blockId}::${seg.label}::${seg.entityId}`;
    const existing = aggregatedByKey.get(key);
    if (existing) {
      existing.text += seg.text;
      existing.charStart = Math.min(existing.charStart, seg.charStart);
      existing.charEnd = Math.max(existing.charEnd, seg.charEnd);
      // 後勝ちで parentOverride を上書き（同 entity に複数 segment がある場合）
      if (seg.parentOverride !== undefined && seg.parentOverride !== null) {
        existing.parentOverride = seg.parentOverride;
      }
    } else {
      aggregatedByKey.set(key, {
        label: seg.label,
        entityId: seg.entityId,
        blockId: seg.blockId,
        text: seg.text,
        charStart: seg.charStart,
        charEnd: seg.charEnd,
        parentOverride: seg.parentOverride ?? null,
      });
    }
  }

  // ── Phase D-3-β (2026-04-30): メディアブロックのインラインラベル ──
  //
  // image / video / audio / file / pdf ブロックは BlockNote の inline style を
  // 持てないため、サイドストア (mediaInlineLabels) で blockId → {label, entityId}
  // を保存している。テキストハイライトと同じ集約マップ (aggregatedByKey) に
  // 合流させ、後続の Entity / Attribute 生成ロジックを共有する。
  const mediaInlineLabels = input.mediaInlineLabels;
  if (mediaInlineLabels && mediaInlineLabels.size > 0) {
    const blockById = new Map<string, any>();
    for (const b of flatBlocks) blockById.set(b.id, b);
    for (const [blockId, entry] of mediaInlineLabels) {
      const block = blockById.get(blockId);
      if (!block) continue;
      if (!MEDIA_BLOCK_TYPES.includes(block.type)) continue;
      const url: string | undefined = mediaBlockUrl(block) || undefined;
      const mediaName: string = mediaBlockName(block);
      const key = `${blockId}::${entry.label}::${entry.entityId}`;
      const inlineCaption = getMediaCaption(block);
      aggregatedByKey.set(key, {
        label: entry.label,
        entityId: entry.entityId,
        blockId,
        text: mediaName,
        charStart: 0,
        charEnd: 0,
        mediaUrl: url,
        mediaType: block.type,
        ...(inlineCaption ? { caption: inlineCaption } : {}),
      });
    }
  }

  const aggregatedList = Array.from(aggregatedByKey.values());

  // ── Phase D-2 (2026-04-30): Plan / Result phase スコーピング ──
  //   - `#plan` 見出し配下のインライン Entity → 型は `prov:Entity` のまま
  //     （個別の予定物質に `prov:Plan` を付けるのは誤用。phase は `graphium:phase`
  //     メタ属性で表現。下記 §1 のコメント参照）。
  //     ノード ID は `inline_<label>_<entityId>_plan` で execution Entity と分離
  //   - `#result` 見出し or 未指定 → 既存の Activity 実行 Entity (`prov:Entity`)
  //   - 同 entityId が plan / execution 両方に出現 → execution → plan に
  //     `prov:wasDerivedFrom` エッジを張る（実体は計画から派生）
  function nodeIdFor(agg: AggregatedEntity): string {
    const phase = getPhaseForBlock(agg.blockId);
    const suffix = phase === "plan" ? "_plan" : "";
    return `inline_${agg.label}_${agg.entityId}${suffix}`;
  }

  // 1) Input / Tool / Output → Entity ノード + edge
  //    Plan phase の Entity も型は `prov:Entity` のまま（PROV-DM の Plan は
  //    "agent が activity 実行に使う計画書全体" を指す概念で、個別の予定物質に
  //    `prov:Plan` を付けるのは誤用）。phase はメタ属性 `graphium:phase` で表現。
  for (const agg of aggregatedList) {
    if (agg.label === "attribute") continue; // Parameter は後段で処理
    const phase = getPhaseForBlock(agg.blockId);
    const nodeId = nodeIdFor(agg);
    if (!nodes.has(nodeId)) {
      const node: InternalNode = {
        "@id": nodeId,
        "@type": "prov:Entity",
        label: agg.text || agg.entityId,
        blockId: agg.blockId,
        entitySubtype: ownGet(LABEL_TO_ENTITY_SUBTYPE, agg.label),
      };
      if (agg.mediaUrl) node.mediaUrl = agg.mediaUrl;
      if (agg.mediaType) node.mediaType = agg.mediaType;
      if (agg.caption) node.caption = agg.caption;
      // graphium:phase をメタとして残す（クエリやフィルタ用）
      (node as any)["graphium:phase"] = phase ?? "execution";
      nodes.push(node);
    }
    // 同 entityId の複数ブロック分は edge を重ねる
    for (const actId of getActivityIdsForScope(agg.blockId)) {
      if (agg.label === "output") {
        relations.push({ "@type": "prov:wasGeneratedBy", from: nodeId, to: actId });
      } else {
        relations.push({ "@type": "prov:used", from: actId, to: nodeId });
      }
    }
  }

  // 1b) wasDerivedFrom: execution Entity が plan Entity と同 entityId / 同 label の場合、
  //    execution → plan の wasDerivedFrom エッジを張る（実体は計画から派生）。
  //    PROV-DM 上 specializationOf は「同じ実体のより固定された見方」を表す関係で、
  //    Plan（意図）と Execution（実体）は別個の事象なので、derivation の方が整合的。
  //    Step Activity は両 Entity の used 関係から PROV-DM 完全形を復元可能。
  const planEntityKeys = new Set<string>();
  for (const agg of aggregatedList) {
    if (agg.label === "attribute") continue;
    if (getPhaseForBlock(agg.blockId) === "plan") {
      planEntityKeys.add(`${agg.label}::${agg.entityId}`);
    }
  }
  if (planEntityKeys.size > 0) {
    const derived = new Set<string>();
    for (const agg of aggregatedList) {
      if (agg.label === "attribute") continue;
      if (getPhaseForBlock(agg.blockId) === "plan") continue;
      const key = `${agg.label}::${agg.entityId}`;
      if (planEntityKeys.has(key)) {
        const fromId = `inline_${agg.label}_${agg.entityId}`;
        const toId = `inline_${agg.label}_${agg.entityId}_plan`;
        // 重複防止（wasDerivedFrom を張るのは、ここが最初）
        if (!derived.has(fromId)) {
          derived.add(fromId);
          relations.push({ "@type": "prov:wasDerivedFrom", from: fromId, to: toId });
        }
      }
    }
  }

  // 2) Parameter (attribute) → 隣接 Entity の attribute、無ければ Activity の attribute
  //    Phase F: parentOverride（明示指定）があればそれを最優先。
  //    隣接判定（fallback）: 同ブロック内の Entity ハイライトのうち、Parameter の char 範囲との
  //    最短距離（重なり=0、隣接=1、離れる=距離）を優先
  /** ブロック → その中の Entity ハイライト（出てきた順） */
  const entitiesByBlock = new Map<string, AggregatedEntity[]>();
  /** entityId → 文書で最初の Entity ハイライト */
  const firstEntityById = new Map<string, AggregatedEntity>();
  for (const agg of aggregatedList) {
    if (agg.label === "attribute") continue;
    addToList(entitiesByBlock, agg.blockId, agg);
    if (!firstEntityById.has(agg.entityId)) firstEntityById.set(agg.entityId, agg);
  }
  for (const agg of aggregatedList) {
    if (agg.label !== "attribute") continue;

    const sameBlockEntities = entitiesByBlock.get(agg.blockId) ?? [];

    let chosenNodeId: string | null = null;
    let bindToActivity = false;

    // Phase F: 明示指定 parent
    if (agg.parentOverride === PARENT_ACTIVITY_MARKER) {
      bindToActivity = true;
    } else if (agg.parentOverride) {
      // 同ブロック内 → 他ブロック の順で該当 Entity を探す（cross-block 紐付け対応）
      const explicit =
        sameBlockEntities.find((o) => o.entityId === agg.parentOverride) ??
        firstEntityById.get(agg.parentOverride);
      if (explicit) {
        chosenNodeId = nodeIdFor(explicit);
      }
      // 見つからない場合は fallback として最寄り推論に落ちる
    }

    // fallback: 最寄り推論
    if (!chosenNodeId && !bindToActivity && sameBlockEntities.length > 0) {
      let bestDist = Number.POSITIVE_INFINITY;
      let nearest = sameBlockEntities[0];
      for (const other of sameBlockEntities) {
        // 範囲距離: 重なりは 0、それ以外は最短ギャップ
        const overlap = !(agg.charEnd <= other.charStart || other.charEnd <= agg.charStart);
        const dist = overlap
          ? 0
          : Math.min(
              Math.abs(agg.charStart - other.charEnd),
              Math.abs(other.charStart - agg.charEnd),
            );
        if (dist < bestDist) {
          bestDist = dist;
          nearest = other;
        }
      }
      chosenNodeId = nodeIdFor(nearest);
    }

    // fallback (階層): 同ブロックに Entity が無ければ、親ブロックを遡って
    // 最も近い Entity (block-level label / inline style どちらでも) を探す。
    //   - Bread flour (inline material)
    //     - Amount: 300g (inline attribute)  ← parent block の Bread flour に紐づく
    if (!chosenNodeId && !bindToActivity && sameBlockEntities.length === 0) {
      // ブロックレベルラベル経由 (block-level material/tool/output 用)
      const parentLabeledId = findParentLabeledNodeId(agg.blockId, tree, labels);
      if (parentLabeledId && nodes.has(parentLabeledId)) {
        chosenNodeId = parentLabeledId;
      } else {
        // インライン Entity 経由: 親ブロックを遡り、aggregatedList に
        // 非 attribute の entry を持つ最も近い祖先ブロックを採用する。
        for (const parentId of ancestorIds(tree, agg.blockId)) {
          const parentEntities = entitiesByBlock.get(parentId);
          if (parentEntities) {
            // 親ブロックに複数 entity がある場合は先頭（=最初に出現したもの）。
            // 通常 1 つを想定（Bread flour のような single-entity ブロック）。
            chosenNodeId = nodeIdFor(parentEntities[0]);
            break;
          }
        }
      }
    }

    // メディアブロックを [パラメータ] 化した場合も、Entity 経路（mediaUrl/mediaType を
    // ノードへ付与）と同様にメディア情報を attribute へ引き継ぐ。これがないと graph view が
    // サムネイルを描けず、ファイル名テキストにフォールバックしてしまう。
    const attrEntry: { label: string; blockId: string; mediaUrl?: string; mediaType?: string; entityId?: string; caption?: string } = {
      label: agg.text || agg.entityId,
      blockId: agg.blockId,
      // インライン attribute はグラフ側から編集・削除できるよう entityId を残す
      entityId: agg.entityId,
    };
    if (agg.mediaUrl) attrEntry.mediaUrl = agg.mediaUrl;
    if (agg.mediaType) attrEntry.mediaType = agg.mediaType;
    if (agg.caption) attrEntry.caption = agg.caption;

    if (chosenNodeId) {
      const target = nodes.get(chosenNodeId);
      if (target) {
        if (!target.attributes) target.attributes = [];
        target.attributes.push(attrEntry);
      }
    } else {
      // bindToActivity または 同ブロック内に Entity が無い → 親 Activity に attach
      for (const actId of getActivityIdsForScope(agg.blockId)) {
        const actNode = nodes.get(actId);
        if (actNode) {
          if (!actNode.attributes) actNode.attributes = [];
          actNode.attributes.push(attrEntry);
        }
      }
    }
  }

  // ── informed_by → 前手順の結果を経由してリンク + Entity unification ──
  //
  // PROV-DM の wasInformedBy(B, A) は ∃E. wasGeneratedBy(E, A) ∧ used(B, E) を意味する。
  // すなわち「B が A の出力 Entity E を使った」というチェーン。
  //
  // 例外（feat/step-stage-rows）: 同一 [パラメータ] 表内の段階（stage）Activity 間だけは、
  // この構造的導出に頼らず prov:wasInformedBy を明示的に張る（段階には出力 Entity が
  // 無く、下の unification では表現できないため）。上の「attribute → 親ノードへの
  // マージ」節を参照。
  //
  // 二つの正規化を行う:
  //
  //   (1) **Entity の unification（同一実体の 2 ノード化を回避）**:
  //       B の material/tool（span・表の行・段落）の label が A の output の label と一致したら、
  //       B 側の入力ノードを A 側の出力ノードに **merge** する。
  //       これにより「Step A が生成した X」と「Step B が使う X」が同じ PROV Entity になり、
  //       グラフから重複ノードが消える。derivedFrom を持つ material/tool span が
  //       LLM の意図する「前手順の生成物」であるとき、この unification が自然に成立する。
  //
  //   (2) **synthetic placeholder の抑制**:
  //       A に explicit な inline_output Entity が既にある場合、`result_synthetic_*` の
  //       「〜の結果」 placeholder は作らない。代わりに inline_output を proxy として
  //       used edge を張る。explicit output も B 側 material も無いときだけ
  //       fallback として synthetic を作る（grafh connectivity 維持のため）。
  // 出力は inline_output_（span）に加えて result_（output ラベル付き段落 /
  // テーブル行）も対象にする — テーブルの出力行を次工程が同名入力で受けた
  // ときも unification が効くように。synthetic placeholder は除く。
  const outputsByActivity = new Map<string, InternalNode[]>();
  // 入力は span（inline_material_ / inline_tool_）に加えて、ラベル付きの表の行・段落
  // （entity_*）も対象にする。手順グラフから足した入力は表の行として書かれるので、
  // span だけを見ていると「同名を書けば繋がる」が表では成り立たなかった。
  const inputsByActivity = new Map<string, InternalNode[]>();
  /** 手順 → その中のブロックを指す最初の result_ ノード（出力の無い手順の受け皿。旧形式と合成） */
  const firstResultByActivity = new Map<string, string>();
  // リンクのたびに全部のノードを読み直さないように、手順ごとに分けておく。
  // このあとで増えるのは合成の Entity だけ（出力・入力には数えない）
  for (const n of nodes) {
    const actId = blockToActivityId.get(n.blockId);
    if (!actId) continue;
    const id = n["@id"];
    if (id.startsWith("result_") && !firstResultByActivity.has(actId)) firstResultByActivity.set(actId, id);
    if (id.startsWith("inline_output_") || (id.startsWith("result_") && !id.startsWith("result_synthetic_"))) {
      addToList(outputsByActivity, actId, n);
    } else if (id.startsWith("inline_material_") || id.startsWith("inline_tool_") || id.startsWith("entity_")) {
      addToList(inputsByActivity, actId, n);
    }
  }
  const labelForMatch = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const matchNames = new Map<InternalNode, string>();
  /** 突き合わせに使う名前（この節の間、label は変わらない） */
  const matchNameOf = (n: InternalNode) => {
    let name = matchNames.get(n);
    if (name === undefined) matchNames.set(n, (name = labelForMatch(n.label)));
    return name;
  };
  const outputsByName = new Map<string, Map<string, InternalNode>>();
  /** 手順の出力を名前で引く表（同名なら先に出たもの） */
  const namedOutputsOf = (actId: string) => {
    let byName = outputsByName.get(actId);
    if (!byName) {
      outputsByName.set(actId, (byName = new Map()));
      for (const o of outputsByActivity.get(actId) ?? []) {
        if (!byName.has(matchNameOf(o))) byName.set(matchNameOf(o), o);
      }
    }
    return byName;
  };
  const sameNameKey = (n: InternalNode) => `${n.blockId.length} ${n.blockId}${matchNameOf(n)}`;
  const inputCounts = new Map<string, Map<string, number>>();
  /** 手順の入力を「ブロックと名前」ごとに数えた表 */
  const inputCountsOf = (actId: string) => {
    let counts = inputCounts.get(actId);
    if (!counts) {
      inputCounts.set(actId, (counts = new Map()));
      for (const n of inputsByActivity.get(actId) ?? []) counts.set(sameNameKey(n), (counts.get(sameNameKey(n)) ?? 0) + 1);
    }
    return counts;
  };
  // 表の行・段落の入力（entity_*）は「情報を失う統合はしない」を守る（下の同名統合と同じ考え方）:
  //   - 同じブロックに同名が 2 つ以上ある（同じ表に 2 行書いたのは意図）→ まとめない
  //   - 出力と属性の値が食い違う（作った 5g に対して使った 2g）→ まとめない
  //   - 別ノートの出力を指している行（crossNoteLinks の受け側）→ まとめない
  const crossNoteSourceIds = new Set(crossNoteRaw.map((l) => l.sourceEntityId).filter(Boolean) as string[]);
  const unifyParamsConflict = (a?: Record<string, string>, b?: Record<string, string>) => {
    if (!a || !b) return false;
    return Object.entries(b).some(([k, v]) => ownGet(a, k) != null && ownGet(a, k) !== "" && v !== "" && ownGet(a, k) !== v);
  };
  // まとめて消えた入力ノードの「元のブロック → まとめ先」。ブロックを端点にするリンク
  // （derived_from 等）が、消えた行を数え落として別の行や合成ノードへ解決されないように使う
  const unifiedIntoByBlock = new Map<string, Set<string>>();

  for (const link of validLinks) {
    if (link.type !== "informed_by") continue;

    const prevActId = `activity_${link.targetBlockId}`;
    const currentActId = `activity_${link.sourceBlockId}`;

    // (a) explicit output Entity of prev activity（v5+ では inline_output_*）
    const prevOutputs = outputsByActivity.get(prevActId) ?? [];
    const namedOutputs = namedOutputsOf(prevActId);

    // (b) current activity の material/tool で、prev output と label が一致するものを merge
    const currMatTools = namedOutputs.size > 0 ? inputsByActivity.get(currentActId) ?? [] : [];
    const unifiedFromIds = new Set<string>();
    for (const curr of currMatTools) {
      const match = namedOutputs.get(matchNameOf(curr));
      if (!match) continue;
      if (curr["@id"].startsWith("entity_")) {
        const sameNameInBlock = inputCountsOf(currentActId).get(sameNameKey(curr)) ?? 0;
        if (sameNameInBlock > 1) continue;
        if (unifyParamsConflict(match.params, curr.params)) continue;
        if (curr.tableRowIdentity && crossNoteSourceIds.has(curr.tableRowIdentity)) continue;
      }
      // reroute all relations referencing curr to match
      relations.reroute(curr["@id"], match["@id"]);
      // 入力の側にだけあるもの（表の列の値・従属の属性・画像）は出力の側へ引き継ぐ。
      // ノードが 1 つになっても、書いてあったものは消さない
      if (curr.params) {
        const merged: Record<string, string> = { ...(match.params ?? {}) };
        for (const [k, v] of Object.entries(curr.params)) {
          if (v !== "" && (ownGet(merged, k) == null || ownGet(merged, k) === "")) ownSet(merged, k, v);
        }
        if (Object.keys(merged).length > 0) match.params = merged;
      }
      if (curr.attributes?.length) match.attributes = [...(match.attributes ?? []), ...curr.attributes];
      if (!match.mediaUrl && curr.mediaUrl) {
        match.mediaUrl = curr.mediaUrl;
        match.mediaType = curr.mediaType;
        if (!match.caption && curr.caption) match.caption = curr.caption;
      }
      if (!unifiedIntoByBlock.has(curr.blockId)) unifiedIntoByBlock.set(curr.blockId, new Set());
      unifiedIntoByBlock.get(curr.blockId)!.add(match["@id"]);
      unifiedFromIds.add(curr["@id"]);
    }
    if (unifiedFromIds.size > 0) {
      // unified node を一覧から除去
      nodes.remove(unifiedFromIds);
      const counts = inputCountsOf(currentActId);
      const remaining: InternalNode[] = [];
      for (const n of currMatTools) {
        if (unifiedFromIds.has(n["@id"])) counts.set(sameNameKey(n), (counts.get(sameNameKey(n)) ?? 1) - 1);
        else remaining.push(n);
      }
      inputsByActivity.set(currentActId, remaining);
      // 同名の入力が 2 つ同じ出力へまとまると、同じ used が 2 本になる。1 本にする
      relations.dedupeAround(currentActId);
      // wasInformedBy は (b) の merged Entity を介してすでに表現済み。追加 edge は不要。
      // （例外: 同一表内の段階間 wasInformedBy はここでは扱わない。上の
      //  attribute → 親ノードへのマージ節で生成時に直接張られる）
      continue;
    }

    // (c) merge 不成立。informed_by → used を張るための proxy を決める
    let proxyId: string | null = null;
    if (prevOutputs.length === 1) {
      // 出力が 1 つだけなら「それを使った」と推定するのは合理的
      proxyId = prevOutputs[0]["@id"];
    } else if (prevOutputs.length === 0) {
      // 旧形式の result_* ノード（後方互換）も拾う
      proxyId = firstResultByActivity.get(prevActId) ?? null;
    }
    // 出力が複数ある（どれを使ったか特定できない）／何も無い場合は
    // 「〜の結果」placeholder に落とす。勝手に 1 つを選ぶと、知らないことを
    // 知っているかのように描いてしまう。特定したいときは次工程の入力に
    // 同名を書けば (a)(b) の unification が正確に繋ぐ。
    if (!proxyId) proxyId = ensureSyntheticOutputEntity(prevActId, link.targetBlockId);

    relations.push({ "@type": "prov:used", from: currentActId, to: proxyId, linkId: link.id });
  }

  // ── derived_from / reproduction_of / used / generated → PROV 射影 ──
  //
  // ブロック間リンクの端点は「見出し／step（Activity）」「材料・ツール・結果の
  // ラベル付きブロック（Entity 1 個）」「ラベルの無い普通のブロック」のいずれもあり得る。
  // 端点の種類によらず必ず Entity/Activity ノードへ解決できるようにする（フォールバックあり
  // = 「射影できないリンク」を作らない）。
  //
  // - resolveEntityForBlock: ブロック → Entity。Activity ならその出力（output-proxy、
  //   informed_by の (a)(c) と同じ規則）、非 Activity ならそのブロック直属の Entity が
  //   ちょうど1個ならそれ、0個/複数なら block_<blockId> を合成する。
  // - resolveActivityForBlock: ブロック → Activity。見出し/step 自身、もしくは
  //   スコープ帰属（blockToActivityId）。無ければ null。
  const entityNodesByBlock = new Map<string, InternalNode[]>();
  for (const n of nodes) {
    if (
      n["@id"].startsWith("inline_") ||
      n["@id"].startsWith("entity_") ||
      (n["@id"].startsWith("result_") && !n["@id"].startsWith("result_synthetic_"))
    ) {
      addToList(entityNodesByBlock, n.blockId, n);
    }
  }
  const ownEntityNodes = new Map<string, InternalNode[]>();
  const ownEntityNodesForBlock = (blockId: string) => {
    let own = ownEntityNodes.get(blockId);
    if (!own) {
      const found = new Set(entityNodesByBlock.get(blockId) ?? []);
      // unification で出力へまとまった入力も、このブロックの Entity として数える
      for (const id of unifiedIntoByBlock.get(blockId) ?? []) {
        const merged = nodes.get(id);
        if (merged) found.add(merged);
      }
      ownEntityNodes.set(blockId, (own = [...found]));
    }
    return own;
  };

  // informed_by の (c) と同じ合成規則。同 ID の synthetic が既にあれば再利用する
  // （informed_by が先に同じ Activity の合成を作っていた場合、二重に作らない）。
  function ensureSyntheticOutputEntity(actId: string, blockId: string): string {
    const syntheticId = `result_synthetic_${blockId}`;
    if (!nodes.has(syntheticId)) {
      const actLabel = nodes.get(actId)?.label ?? t("prov.prevStepFallback");
      nodes.push({
        "@id": syntheticId,
        "@type": "prov:Entity",
        label: t("prov.resultOf", { label: actLabel }),
        blockId,
      });
      relations.push({ "@type": "prov:wasGeneratedBy", from: syntheticId, to: actId });
      const owner = blockToActivityId.get(blockId);
      if (owner && !firstResultByActivity.has(owner)) firstResultByActivity.set(owner, syntheticId);
    }
    return syntheticId;
  }

  const blockById = new Map<string, any>();
  for (const b of flatBlocks) blockById.set(b.id, b);

  function ensureBlockEntity(blockId: string): string {
    const blockEntityId = `block_${blockId}`;
    if (!nodes.has(blockEntityId)) {
      const block = blockById.get(blockId);
      const text = block ? getBlockText(block).trim() : "";
      nodes.push({
        "@id": blockEntityId,
        "@type": "prov:Entity",
        label: text ? text.slice(0, 30) : t("prov.untitledBlock"),
        blockId,
      });
    }
    return blockEntityId;
  }

  function resolveEntityForBlock(blockId: string): string {
    const actId = `activity_${blockId}`;
    if (nodes.has(actId)) {
      const outputs = outputsByActivity.get(actId) ?? [];
      if (outputs.length === 1) return outputs[0]["@id"];
      if (outputs.length === 0) {
        const legacyResult = firstResultByActivity.get(actId);
        if (legacyResult) return legacyResult;
      }
      // 0個（legacy も無し）または複数 → synthetic に落とす（勝手に1つを選ばない）
      return ensureSyntheticOutputEntity(actId, blockId);
    }

    const ownEntities = ownEntityNodesForBlock(blockId);
    if (ownEntities.length === 1) return ownEntities[0]["@id"];

    // 0個または複数 → ブロック自体を表す Entity を合成
    return ensureBlockEntity(blockId);
  }

  function resolveActivityForBlock(blockId: string): string | null {
    const actId = `activity_${blockId}`;
    if (nodes.has(actId)) return actId;
    return blockToActivityId.get(blockId) ?? null;
  }

  // ── 会議の文字起こしブロック（meetingTranscript）→ 録音までの来歴 ──
  //
  // 録音素材 media_<fileId>（Entity）→ 文字起こし transcription_<blockId>（Activity、used）
  // → ブロック block_<blockId>（Entity、wasGeneratedBy）。展開段落 → ブロック、要約項目 → 段落
  // の derived_from は通常のブロック間リンクとして上で射影される（ここでは触らない）。
  // モデル名・言語は props に無く、transcript.json は読まない（生成器は同期・純粋のまま）。
  // fileId が空（ready 状態）のブロックは何も出さない。
  for (const block of flatBlocks) {
    if (block.type !== "meetingTranscript") continue;
    const fileId: string = block.props?.fileId ?? "";
    if (!fileId) continue;
    const mediaId = `media_${fileId}`;
    const actId = `transcription_${block.id}`;
    if (!nodes.has(mediaId)) {
      nodes.push({
        "@id": mediaId,
        "@type": "prov:Entity",
        label: t("prov.meetingRecording"),
        blockId: block.id,
        mediaType: "audio",
        params: { channels: "left=others,right=self" },
      });
    }
    // 保存された値をそのまま日時にする。文字列でない開始時刻・日時の範囲を超える長さで投げない
    // （ここで投げると、そのノートの来歴の生成がまるごと止まる）
    const startMs = typeof block.props?.startedAt === "string" ? Date.parse(block.props.startedAt) : NaN;
    const rawDuration = block.props?.durationMs;
    const durationMs =
      typeof rawDuration === "number" || typeof rawDuration === "string" ? Number(rawDuration) || 0 : 0;
    const activity: InternalNode = {
      "@id": actId,
      "@type": "prov:Activity",
      label: t("prov.transcription"),
      blockId: block.id,
      provType: "graphium:Transcription",
      params: { engine: "whisper.cpp" },
    };
    if (!Number.isNaN(startMs)) {
      activity.startTime = new Date(startMs).toISOString();
      const endMs = startMs + durationMs;
      if (durationMs > 0 && Math.abs(endMs) <= MAX_DATE_MS) activity.endTime = new Date(endMs).toISOString();
    }
    nodes.push(activity);
    relations.push({ "@type": "prov:used", from: actId, to: mediaId });
    const blockEntityId = ensureBlockEntity(block.id);
    const blockNode = nodes.get(blockEntityId);
    if (blockNode) blockNode.label = t("prov.meetingTranscript");
    relations.push({ "@type": "prov:wasGeneratedBy", from: blockEntityId, to: actId });
  }

  // ── 計算ブロック（calc）→ 計算の来歴 ──
  //
  // 計算ブロック 1 つ = Activity calc_<blockId>（prov:type graphium:Calculation、式を属性に）。
  // 使ったもの（used）: 読んだ表（表の名前 → ブロック）と、上の計算ブロックから借りた値。
  // 作ったもの: ブロックの外へ出た値だけを Entity calcvalue_<blockId>_<変数名> にする
  //   （下の計算が借りた値・表へ書き戻した値・チャートが読んだ値・そのブロックの結果）。
  // チャートは、読んだ値から派生（wasDerivedFrom）する。
  // 書き戻した表は、書き戻したあとの版を別の Entity calctable_<表の blockId> にする。
  // 元の表（読んだ表）の改めた版（wasRevisionOf）で、書き戻した値から派生する。読んだ表と
  // 書いた表を同じ Entity にすると、表 → 計算 → 表 が輪になるため。その表を描いたチャートは、
  // 書き戻したあとの版から派生する（表 → 計算 → 表 → チャート が 1 本でたどれる）。
  // 関数の定義・ブロックの中だけの途中の値は Entity にしない（式の 1 行ずつまで出すと、
  // 手順の来歴が読めなくなる）。利用者が書いた手順ではないので、ステップには数えない（isSystemActivity）。
  // 式は評価しない（生成器は同期・純粋のまま）。値は保存済みの結果（props.results）を添える。
  {
    const calcs = calcProvenanceOf(blocks);
    if (calcs.length > 0) {
      const tableIdByName = new Map<string, string>();
      const tableNames = computeTableDisplayNames(blocks, input.getTableCaption ?? (() => ""));
      for (const [id, name] of tableNames) {
        if (!tableIdByName.has(name)) tableIdByName.set(name, id);
      }
      // 表の Entity。表そのものを表す合成の Entity（block_）は本文の文字を持たず、名前が
      // ブロック id の頭になってしまうので、表の名前（キャプション / 表 N）を付ける
      const tableEntity = (tableBlockId: string) => {
        const id = resolveEntityForBlock(tableBlockId);
        const name = tableNames.get(tableBlockId);
        const node = id === `block_${tableBlockId}` && name ? nodes.get(id) : undefined;
        if (node && name) node.label = name;
        return id;
      };
      // 計算が読む・書き戻す表の Entity。手順のラベル（出力・材料など）が付いた表は行ごとの
      // Entity に分かれるので、行の Entity すべてにつなぐ（合成の block_ に落とすと手順の来歴と
      // 別の島になる）。行に分かれていない表は、上の 1 つの Entity
      let rowCopies = 0;
      const tableEntities = (tableBlockId: string): string[] => {
        if (!nodes.has(`activity_${tableBlockId}`)) {
          const rows = ownEntityNodesForBlock(tableBlockId);
          if (rows.length > 1 && (rowCopies += rows.length) <= MAX_ROW_COPIES) return rows.map((n) => n["@id"]);
        }
        return [tableEntity(tableBlockId)];
      };
      // 外へ出た値・書き戻し・チャートが読んだ値（索引と同じ判定を共有する）
      const { exported, writebacks, chartReads, chartTableReads } = calcOutflowOf(blocks, calcs);
      const valueId = calcValueId;
      for (const c of calcs) {
        const actId = `calc_${c.blockId}`;
        nodes.push({
          "@id": actId,
          "@type": "prov:Activity",
          label: c.name.trim() || t("prov.calculation"),
          blockId: c.blockId,
          provType: "graphium:Calculation",
          params: { expression: c.source },
        });
        for (const table of c.tablesRead) {
          const tableBlockId = tableIdByName.get(table);
          if (!tableBlockId) continue;
          for (const to of tableEntities(tableBlockId)) addRelationUnique({ "@type": "prov:used", from: actId, to });
        }
        for (const b of c.borrowed) {
          addRelationUnique({ "@type": "prov:used", from: actId, to: valueId(b.blockId, b.name) });
        }
        for (const name of exported.get(c.blockId) ?? []) {
          const v = c.values.get(name);
          const params: Record<string, string> = { variable: name };
          if (v?.value !== undefined) params.value = v.value;
          if (v?.count !== undefined) params.valueCount = String(v.count);
          nodes.push({
            "@id": valueId(c.blockId, name),
            "@type": "prov:Entity",
            label: v?.label || name,
            blockId: c.blockId,
            params,
          });
          relations.push({ "@type": "prov:wasGeneratedBy", from: valueId(c.blockId, name), to: actId });
        }
      }
      for (const w of writebacks) {
        const revised = calcTableId(w.tableBlockId);
        if (!nodes.has(revised)) {
          nodes.push({
            "@id": revised,
            "@type": "prov:Entity",
            label: t("prov.calcTable", { name: tableNames.get(w.tableBlockId) || t("prov.table") }),
            blockId: w.tableBlockId,
          });
          for (const to of tableEntities(w.tableBlockId)) {
            addRelationUnique({ "@type": "prov:wasDerivedFrom", from: revised, to, linkType: "revision_of" });
          }
        }
        addRelationUnique({ "@type": "prov:wasDerivedFrom", from: revised, to: valueId(w.calcId, w.name) });
      }
      for (const r of chartTableReads) {
        const chartEntityId = ensureBlockEntity(r.chartId);
        const chartNode = nodes.get(chartEntityId);
        if (chartNode) chartNode.label = r.title || t("prov.chart");
        addRelationUnique({ "@type": "prov:wasDerivedFrom", from: chartEntityId, to: calcTableId(r.tableBlockId) });
      }
      for (const r of chartReads) {
        const chartEntityId = ensureBlockEntity(r.chartId);
        const chartNode = nodes.get(chartEntityId);
        if (chartNode) chartNode.label = r.title || t("prov.chart");
        addRelationUnique({ "@type": "prov:wasDerivedFrom", from: chartEntityId, to: valueId(r.calcId, r.name) });
      }
    }
  }

  function addRelationUnique(rel: InternalRelation) {
    relations.pushUnique(rel);
  }

  for (const link of validLinks) {
    if (link.type === "informed_by") continue; // 上のループで処理済み

    switch (link.type) {
      case "derived_from": {
        const fromId = resolveEntityForBlock(link.sourceBlockId);
        const toId = resolveEntityForBlock(link.targetBlockId);
        addRelationUnique({ "@type": "prov:wasDerivedFrom", from: fromId, to: toId, linkId: link.id });
        break;
      }
      case "reproduction_of": {
        const fromId = resolveEntityForBlock(link.sourceBlockId);
        const toId = resolveEntityForBlock(link.targetBlockId);
        addRelationUnique({
          "@type": "prov:wasDerivedFrom",
          from: fromId,
          to: toId,
          linkId: link.id,
          linkType: "reproduction_of",
        });
        break;
      }
      case "used": {
        const entityId = resolveEntityForBlock(link.targetBlockId);
        const actId = resolveActivityForBlock(link.sourceBlockId);
        if (actId) {
          addRelationUnique({ "@type": "prov:used", from: actId, to: entityId, linkId: link.id });
        } else {
          // Activity に解決できない（見出し/step でもスコープ内でもない）source は
          // used の意味を保てないので wasDerivedFrom に落とし、警告を出す。
          const sourceEntityId = resolveEntityForBlock(link.sourceBlockId);
          addRelationUnique({
            "@type": "prov:wasDerivedFrom",
            from: sourceEntityId,
            to: entityId,
            linkId: link.id,
            linkType: "used",
          });
          warnings.push(createWarning(
            "activity-unresolved",
            link.sourceBlockId,
            `リンク used の元 ${link.sourceBlockId} を Activity として解決できず、wasDerivedFrom にフォールバックしました`,
          ));
        }
        break;
      }
      case "generated": {
        const entityId = resolveEntityForBlock(link.targetBlockId);
        const actId = resolveActivityForBlock(link.sourceBlockId);
        if (actId) {
          addRelationUnique({ "@type": "prov:wasGeneratedBy", from: entityId, to: actId, linkId: link.id });
        } else {
          const sourceEntityId = resolveEntityForBlock(link.sourceBlockId);
          addRelationUnique({
            "@type": "prov:wasDerivedFrom",
            from: entityId,
            to: sourceEntityId,
            linkId: link.id,
            linkType: "generated",
          });
          warnings.push(createWarning(
            "activity-unresolved",
            link.sourceBlockId,
            `リンク generated の元 ${link.sourceBlockId} を Activity として解決できず、wasDerivedFrom にフォールバックしました`,
          ));
        }
        break;
      }
      default:
        break;
    }
  }

  // ── 同名の材料・道具は 1 つの Entity に統合する ──
  // 「同じ乳鉢を別の手順でも使う」と書いたとき、手順ごとに別ノードへ
  // 割れないように、種類（material / tool）とラベルのテキスト一致で束ねる。
  // canonical は表の行由来（entity_*）を優先 — グラフからの編集が表に落ちる。
  //
  // ただし「情報を失う統合」はしない:
  //   - output は手順をまたいでは統合しない（同名でも別の生成物でありうる。
  //     手順間の受け渡しは informed_by ゲート付きの unification（上）が担当）
  //   - 同じブロック由来の同名同士は別のまま（同じ表に 2 行書いたのは意図。M6）
  //   - plan / result の位相が違えば別のまま（wasDerivedFrom の関係で繋がる）
  //   - params の値が食い違えば別のまま（別バッチの「量: 1g / 2g」を潰さない）
  let finalRelations: InternalRelation[];
  {
    const phaseOf = (n: InternalNode) => ((n as any)["graphium:phase"] as string) ?? "execution";
    const paramsConflict = (a?: Record<string, string>, b?: Record<string, string>) => {
      if (!a || !b) return false;
      for (const [k, v] of Object.entries(b)) {
        const av = ownGet(a, k)!;
        if (av != null && av !== "" && v !== "" && av !== v) return true;
      }
      return false;
    };
    const isOutputNode = (n: InternalNode) =>
      n["@id"].startsWith("inline_output_") ||
      (n["@id"].startsWith("result_") && !n["@id"].startsWith("result_synthetic_"));
    /** 同じモノとみなす束ね方。null なら統合対象外 */
    const groupKeyOf = (n: InternalNode): string | null => {
      if (n["@type"] !== "prov:Entity") return null;
      if (n.entitySubtype === "material" || n.entitySubtype === "tool") {
        // 材料・道具は手順をまたいで同じモノ（同じ乳鉢を使い回す）
        return `${n.entitySubtype} ${phaseOf(n)} ${labelForMatch(n.label)}`;
      }
      if (!isOutputNode(n)) return null;
      // 出力は手順をまたいでは統合しない（同名でも別の生成物でありうる）。
      // 同じ手順の中だけ、本文の印と表の行は同じものを指すとみなす —
      // これが無いと「表に追加」で本文の印を残したときに 2 ノードへ割れる
      const actId = blockToActivityId.get(n.blockId);
      return actId ? `output ${actId} ${phaseOf(n)} ${labelForMatch(n.label)}` : null;
    };
    const groups = new Map<string, InternalNode[]>();
    for (const n of nodes) {
      const key = groupKeyOf(n);
      if (!key) continue;
      const g = groups.get(key);
      if (g) g.push(n);
      else groups.set(key, [n]);
    }
    const dropIds = new Set<string>();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      // 表の行を残す（本文の印は消えても、表の行は編集の起点になる）
      const canonical = group.find((n) => !n["@id"].startsWith("inline_")) ?? group[0];
      for (const dup of group) {
        if (dup === canonical) continue;
        if (dup.blockId === canonical.blockId) continue;
        if (paramsConflict(canonical.params, dup.params)) continue;
        relations.reroute(dup["@id"], canonical["@id"]);
        // 属性は取りこぼさない（表の列 = params / ハイライト由来 = attributes）
        if (dup.params) {
          const merged = { ...(canonical.params ?? {}) };
          for (const [k, v] of Object.entries(dup.params)) {
            if (ownGet(merged, k) == null || ownGet(merged, k) === "") ownSet(merged, k, v);
          }
          canonical.params = merged;
        }
        if (dup.attributes?.length) {
          canonical.attributes = [...(canonical.attributes ?? []), ...dup.attributes];
        }
        if (!canonical.mediaUrl && dup.mediaUrl) {
          canonical.mediaUrl = dup.mediaUrl;
          canonical.mediaType = dup.mediaType;
          // キャプションは画像と対応するので、dup の mediaUrl を採用するときだけ引き継ぐ
          if (!canonical.caption && dup.caption) canonical.caption = dup.caption;
        } else if (dup.mediaUrl === canonical.mediaUrl) {
          // 同じ画像なら canonical に無いキャプションを dup から取りこぼさない
          if (!canonical.caption && dup.caption) canonical.caption = dup.caption;
        }
        dropIds.add(dup["@id"]);
      }
    }
    finalRelations = relations.toArray();
    if (dropIds.size > 0) {
      nodes.remove(dropIds);
      // 統合で同一ペアに重なったリレーションは 1 本にする（最初の出現を残す）
      const seen = new Set<string>();
      finalRelations = finalRelations.filter((r) => {
        const k = relationKey(r);
        return !seen.has(k) && !!seen.add(k);
      });
    }
  }

  // ── self-loop relation の除去 ──
  // Entity 統合（同名 material/tool の canonical 化）や informed_by の unification
  // reroute は、dup → canonical へ relations の from/to を書き換える。dup と canonical
  // の間に元々 wasDerivedFrom（derived_from / reproduction_of リンク由来）等が
  // あると、from/to が両方 canonical になり自己参照 relation が残ってしまう。
  // PROV では used / wasGeneratedBy / wasDerivedFrom いずれも自己参照は無意味なので、
  // 個別の reroute 箇所ではなく最終組み立て段階でまとめて除去する。
  finalRelations = finalRelations.filter((r) => r.from !== r.to);
  const finalNodes = nodes.toArray();

  if (import.meta.env?.DEV) {
    console.log("生成ノード:", finalNodes.map((n) => `${n["@type"]} "${n.label}" (${n["@id"]})`));
    console.log("生成リレーション:", finalRelations.map((r) => `${r["@type"]} ${r.from} → ${r.to}`));
    console.log("警告:", warnings);
    console.groupEnd();
  }

  // ── 中間表現 → PROV-JSON-LD 埋め込み形式に変換 ──
  const result = buildProvJsonLd(finalNodes, finalRelations, warnings, input.documentProvenance);

  // ── 手順の自由記述 → Activity の rdfs:comment（統合後のノードに対して付ける） ──
  if (input.includeFreeText !== false) {
    const comments = collectActivityFreeText({
      flatBlocks,
      labels,
      nodes: finalNodes,
      blockToActivityId,
      inlineSegmentBlockIds: new Set(inlineSegments.map((seg) => seg.blockId)),
      embeddedMediaIds,
      mediaInlineLabeledIds,
    });
    for (const node of result["@graph"]) {
      const comment = comments.get(node["@id"]);
      if (comment) node["rdfs:comment"] = comment;
    }
  }

  // ── 他ノート参照（informed_by + targetNoteId）→ top-level graphium:crossNoteLinks ──
  const crossNoteLinks = resolveCrossNoteLinks(crossNoteRaw, finalNodes, blockToActivityId);
  if (crossNoteLinks.length > 0) result["graphium:crossNoteLinks"] = crossNoteLinks;

  return result;
}

// ── 手順の自由記述 ──

/**
 * 各 Activity（activity_<blockId>）に属するブロックのうち、PROV の他の場所に出ないものの
 * 平文を改行連結して返す（Activity の @id → コメント）。空のものは入れない。
 *
 * 除外するもの:
 *   (a) Activity 自身の見出し / step ブロック
 *   (b) ラベルが登録されたブロック（free ラベルだけは "[ラベル] " を前置して含める）
 *   (c) Entity 化されたブロック（nodes[].blockId）。インラインラベルを含む段落は含める
 *   (d) attributes / 埋め込みメディアとして親に畳まれたブロック
 *   (e) 入れ子 step 配下（blockToActivityId が内側の Activity を指すので自然に外れる）
 * 段階（stage）子と system Activity（文字起こし）には付けない。
 */
function collectActivityFreeText(args: {
  flatBlocks: any[];
  labels: Map<string, string>;
  nodes: readonly InternalNode[];
  blockToActivityId: Map<string, string>;
  inlineSegmentBlockIds: Set<string>;
  embeddedMediaIds: Set<string>;
  mediaInlineLabeledIds: Set<string>;
}): Map<string, string> {
  const { flatBlocks, labels, nodes, blockToActivityId, inlineSegmentBlockIds, embeddedMediaIds, mediaInlineLabeledIds } = args;

  // コメントを付けてよい Activity（通常の手順のみ）
  const targetActivities = new Set<string>();
  for (const n of nodes) {
    if (n["@type"] !== "prov:Activity") continue;
    if (n.activityKind === "stage" || n.provType) continue;
    if (!n["@id"].startsWith("activity_")) continue;
    targetActivities.add(n["@id"]);
  }

  // Entity 化されたブロック（placeholder の block_ / result_synthetic_ は label が 30 字切り
  // 詰めや定型文で本文の代わりにならないので、除外の根拠にしない）
  const entityBlockIds = new Set<string>();
  for (const n of nodes) {
    if (n["@id"].startsWith("block_") || n["@id"].startsWith("result_synthetic_")) continue;
    if (n["@type"] === "prov:Activity") continue;
    entityBlockIds.add(n.blockId);
  }
  // attributes に畳まれたブロック
  const attributeBlockIds = new Set<string>();
  for (const n of nodes) {
    for (const a of n.attributes ?? []) attributeBlockIds.add(a.blockId);
  }
  // 実際に PROV ノード（Activity 含む）として出たブロック。ラベルがあってもここに
  // 無ければ何も出ていないので、本文として残す
  const emittedBlockIds = new Set<string>();
  for (const n of nodes) {
    if (n["@id"].startsWith("block_") || n["@id"].startsWith("result_synthetic_")) continue;
    emittedBlockIds.add(n.blockId);
  }

  const lines = new Map<string, string[]>();
  for (const block of flatBlocks) {
    const owner = blockToActivityId.get(block.id);
    if (!owner || !targetActivities.has(owner)) continue;
    // (a) Activity 自身（入れ子 step 自身も自分の Activity に束縛される）
    if (owner === `activity_${block.id}`) continue;

    let prefix = "";
    const rawLabel = labels.get(block.id);
    if (rawLabel) {
      // (b) free ラベルだけは本文として残す。それ以外のラベルは PROV 側に出る
      if (classifyLabel(normalizeLabel(rawLabel)) !== "free") {
        if (emittedBlockIds.has(block.id) || attributeBlockIds.has(block.id)) continue;
        // ラベルはあるが PROV 側に何も出ていない（有効行 0 の表など）→ 本文として残す
      }
      prefix = `[${rawLabel}] `;
    } else if (inlineSegmentBlockIds.has(block.id)) {
      // インラインラベルを含む段落は、Entity 化されていても文章として残す
    } else if (
      entityBlockIds.has(block.id) ||
      attributeBlockIds.has(block.id) ||
      embeddedMediaIds.has(block.id) ||
      mediaInlineLabeledIds.has(block.id)
    ) {
      // (c)(d)
      continue;
    }

    const text = blockToPlainText(block);
    if (text.trim() === "") continue;
    const arr = lines.get(owner) ?? [];
    arr.push(prefix + text);
    lines.set(owner, arr);
  }

  const out = new Map<string, string>();
  for (const [actId, arr] of lines) out.set(actId, arr.join("\n"));
  return out;
}

// ── 他ノート参照の解決 ──

const CROSS_INLINE_PREFIXES = ["inline_material_", "inline_tool_", "inline_output_"];

/** inline span ノードの @id から entityId 部分を取り出す（既知 prefix のみ。_plan 付きは別 id になり外れる） */
function inlineEntityIdOf(nodeId: string): string | null {
  for (const prefix of CROSS_INLINE_PREFIXES) {
    if (nodeId.startsWith(prefix)) return nodeId.slice(prefix.length);
  }
  return null;
}

function resolveCrossNoteLinks(
  raw: BlockLink[],
  nodes: readonly InternalNode[],
  blockToActivityId: Map<string, string>,
): CrossNoteLinkRef[] {
  const out: CrossNoteLinkRef[] = [];
  if (raw.length === 0) return out;
  // リンクのたびにノードを読み直さないための表（どれも、先に出たノードが勝つ）
  const ids = new Set<string>();
  const byRowIdentity = new Map<string, string>();
  const byInlineEntityId = new Map<string, string>();
  for (const n of nodes) {
    ids.add(n["@id"]);
    if (n.tableRowIdentity && !byRowIdentity.has(n.tableRowIdentity)) byRowIdentity.set(n.tableRowIdentity, n["@id"]);
    const entityId = inlineEntityIdOf(n["@id"]);
    if (entityId !== null && !byInlineEntityId.has(entityId)) byInlineEntityId.set(entityId, n["@id"]);
  }
  for (const link of raw) {
    if (!link.targetNoteId || !link.targetEntityId) continue;

    // 受け側 Activity: スコープ帰属 → activity_<sourceBlockId>
    const scoped = blockToActivityId.get(link.sourceBlockId);
    const own = `activity_${link.sourceBlockId}`;
    const activityId = scoped ?? (ids.has(own) ? own : undefined);

    // 受け側ローカルノード: 表の行 identity → inline span の厳密一致（emitCrossNoteLinks と同じ）
    let localEntityId: string | undefined;
    if (link.sourceEntityId) {
      localEntityId = byRowIdentity.get(link.sourceEntityId) ?? byInlineEntityId.get(link.sourceEntityId);
    }

    const ref: CrossNoteLinkRef = {
      linkId: link.id,
      type: "informed_by",
      sourceBlockId: link.sourceBlockId,
      targetNoteId: link.targetNoteId,
      targetBlockId: link.targetBlockId,
      targetEntityId: link.targetEntityId,
    };
    if (activityId) ref.activityId = activityId;
    if (localEntityId) ref.localEntityId = localEntityId;
    if (link.targetEntityStable !== undefined) ref.targetEntityStable = link.targetEntityStable;
    if (link.targetEntityIndex !== undefined) ref.targetEntityIndex = link.targetEntityIndex;
    if (link.targetEntityCount !== undefined) ref.targetEntityCount = link.targetEntityCount;
    if (link.targetEntityLabel) ref.targetEntityLabel = link.targetEntityLabel;
    if (link.targetNoteTitle) ref.targetNoteTitle = link.targetNoteTitle;
    if (link.targetStepTitle) ref.targetStepTitle = link.targetStepTitle;
    out.push(ref);
  }
  return out;
}

// ── 中間表現 → PROV-JSON-LD 変換 ──

/**
 * ノードの構造が使う graphium:* の名前。表の列名がこれと同じ（例: 相を書く "phase" 列）だと
 * 構造の値を上書きし、読む側にもパラメータとして見えなくなるので、attributes へ回す
 */
const STRUCTURAL_PARAM_NAMES = new Set([
  "blockId",
  "attributes",
  "warnings",
  "entityType",
  "mediaType",
  "mediaUrl",
  "phase",
  "tableRowId",
  "partOf",
  "activityKind",
  "stageIndex",
  "documentProvenance",
]);

function buildProvJsonLd(
  nodes: readonly InternalNode[],
  relations: readonly InternalRelation[],
  warnings: ProvWarning[],
  documentProvenance?: import("../document-provenance/types").DocumentProvenance,
): ProvJsonLd {
  // ノード ID → ProvJsonLdNode マップを構築
  const nodeMap = new Map<string, ProvJsonLdNode>();

  for (const n of nodes) {
    const jsonLdNode: ProvJsonLdNode = {
      "@id": n["@id"],
      "@type": n["@type"],
      "rdfs:label": n.label,
      "graphium:blockId": n.blockId,
    };
    // Phase D-2: graphium:phase ("plan" | "execution") を追跡用に転写
    const internalPhase = (n as any)["graphium:phase"];
    if (typeof internalPhase === "string") {
      jsonLdNode["graphium:phase"] = internalPhase;
    }
    // Entity サブタイプ（material / tool）
    if (n.entitySubtype) {
      jsonLdNode["graphium:entityType"] = n.entitySubtype;
    }
    if (n.tableRowIdentity) {
      jsonLdNode["graphium:tableRowId"] = n.tableRowIdentity;
    }
    // 段階（stage）子 Activity のメタ情報
    if (n.activityKind) {
      jsonLdNode["graphium:activityKind"] = n.activityKind;
    }
    if (n.stageIndex !== undefined) {
      jsonLdNode["graphium:stageIndex"] = n.stageIndex;
    }
    // メディア Entity のプロパティ
    if (n.mediaType) {
      jsonLdNode["graphium:mediaType"] = n.mediaType;
    }
    if (n.mediaUrl) {
      jsonLdNode["graphium:mediaUrl"] = n.mediaUrl;
    }
    if (n.caption) jsonLdNode["rdfs:comment"] = n.caption;
    if (n.provType) jsonLdNode["prov:type"] = n.provType;
    if (n.startTime) jsonLdNode["prov:startTime"] = n.startTime;
    if (n.endTime) jsonLdNode["prov:endTime"] = n.endTime;
    // 構造化属性（テーブルから展開された params）
    const collided: ProvAttribute[] = [];
    if (n.params) {
      for (const [k, v] of Object.entries(n.params)) {
        if (STRUCTURAL_PARAM_NAMES.has(k)) {
          collided.push({ "rdfs:label": `${k}: ${v}`, "graphium:blockId": n.blockId });
          continue;
        }
        ownSet(jsonLdNode, `graphium:${k}` as `graphium:${string}`, v);
      }
    }
    // 埋め込み属性（[属性] ラベルの段落テキスト、メディア子ブロック）
    if (n.attributes && n.attributes.length > 0) {
      jsonLdNode["graphium:attributes"] = n.attributes.map((a) => {
        const attr: ProvAttribute = {
          "rdfs:label": a.label,
          "graphium:blockId": a.blockId,
        };
        if (a.mediaUrl) {
          attr["graphium:mediaUrl"] = a.mediaUrl;
        }
        if (a.mediaType) {
          attr["graphium:mediaType"] = a.mediaType;
        }
        if (a.entityId) {
          attr["graphium:entityId"] = a.entityId;
        }
        if (a.caption) {
          attr["rdfs:comment"] = a.caption;
        }
        return attr;
      });
    }
    if (collided.length > 0) {
      jsonLdNode["graphium:attributes"] = [...collided, ...(jsonLdNode["graphium:attributes"] ?? [])];
    }
    nodeMap.set(n["@id"], jsonLdNode);
  }

  // 関係をノードに埋め込む
  const embedded = new Set<string>();
  /** 種類・from・to が同じ関係が初めてか */
  const isFirst = (rel: InternalRelation) => {
    const key = `${rel["@type"]} ${rel.from.length} ${rel.from}${rel.to}`;
    return !embedded.has(key) && !!embedded.add(key);
  };
  for (const rel of relations) {
    const sourceNode = nodeMap.get(rel.from);
    if (!sourceNode) continue;

    switch (rel["@type"]) {
      case "prov:used": {
        if (!sourceNode["prov:used"]) {
          sourceNode["prov:used"] = [];
        }
        sourceNode["prov:used"]!.push({ "@id": rel.to });
        break;
      }
      case "prov:wasGeneratedBy": {
        // wasGeneratedBy: Entity → Activity（from=Entity, to=Activity）
        // 配列に push（同一 Entity が複数 Activity に生成され得る。単一値で上書きすると
        // 生成エッジが欠落し、wasInformedBy の構造導出にも波及する。ただし段階
        // Activity 間の wasInformedBy は例外で明示的に張るため、この構造導出の
        // 対象外— 下記 case "prov:wasInformedBy" 参照）。重複は抑制。
        if (!sourceNode["prov:wasGeneratedBy"]) {
          sourceNode["prov:wasGeneratedBy"] = [];
        }
        if (isFirst(rel)) {
          sourceNode["prov:wasGeneratedBy"]!.push({ "@id": rel.to });
        }
        break;
      }
      case "prov:wasInformedBy": {
        // 段階（stage）チェーン専用の明示的な wasInformedBy（from=後の段階, to=先の段階）。
        if (!sourceNode["prov:wasInformedBy"]) {
          sourceNode["prov:wasInformedBy"] = [];
        }
        if (isFirst(rel)) {
          sourceNode["prov:wasInformedBy"]!.push({ "@id": rel.to });
        }
        break;
      }
      case "graphium:partOf": {
        // 段階子 Activity → 親 Activity、または入れ子 step の内側 → 外側。
        if (!sourceNode["graphium:partOf"]) {
          sourceNode["graphium:partOf"] = [];
        }
        if (isFirst(rel)) {
          sourceNode["graphium:partOf"]!.push({ "@id": rel.to });
        }
        break;
      }
      case "prov:wasDerivedFrom": {
        // Phase D-2: execution Entity (from) は plan Entity (to) から派生
        // PROV-DM の wasDerivedFrom 短縮形。Activity (Step) は両 Entity の
        // used 関係から復元可能なので、ここでは Entity 間の関係のみ記録する。
        // ブロック間リンク由来（reproduction_of / used・generated のフォールバック）は
        // 元の link.type を linkType として残す（@type だけでは由来が区別できないため）。
        if (!sourceNode["prov:wasDerivedFrom"]) {
          sourceNode["prov:wasDerivedFrom"] = [];
        }
        sourceNode["prov:wasDerivedFrom"]!.push(
          rel.linkType ? { "@id": rel.to, "graphium:linkType": rel.linkType } : { "@id": rel.to },
        );
        if (rel.linkType === "revision_of") {
          (sourceNode["prov:wasRevisionOf"] ??= []).push({ "@id": rel.to });
        }
        break;
      }
      // graphium:hasAttribute は廃止 — 属性は graphium:attributes に直接埋め込み
    }
  }

  // DocumentProvenance Bundle（オプション）
  const docProvBundle = documentProvenance
    ? buildDocumentProvenanceBundle(documentProvenance)
    : undefined;

  return {
    "@context": {
      prov: "http://www.w3.org/ns/prov#",
      graphium: "https://kumagallium.github.io/Graphium/ns#",
      rdfs: "http://www.w3.org/2000/01/rdf-schema#",
      xsd: "http://www.w3.org/2001/XMLSchema#",
    },
    "@graph": [...nodeMap.values()],
    "graphium:warnings": warnings.length > 0 ? warnings : undefined,
    "graphium:documentProvenance": docProvBundle,
  };
}

// ── ヘルパー関数 ──

/** コアラベル → PROVロール */
function coreToProvRole(label: CoreLabel, block: any): string | null {
  switch (label) {
    case "procedure": {
      if (block.type === "heading") {
        const role = getHeadingLabelRole(block.props?.level ?? 2, label);
        return role === "activity" ? "prov:Activity" : null;
      }
      return "prov:Activity";
    }
    case "material": return "prov:Entity";
    case "tool": return "prov:Entity";
    case "attribute": return null; // 親ノードのプロパティとして埋め込む
    case "output": return "prov:Entity";
    default: return null;
  }
}

/** メディアブロックのキャプション（props.caption）。空・空白だけなら undefined */
function getMediaCaption(block: any): string | undefined {
  const raw = block?.props?.caption;
  if (typeof raw !== "string") return undefined;
  return raw.trim() || undefined;
}

/** ブロックのテキスト内容を取得 */
function getBlockText(block: any): string {
  if (block.content) {
    if (Array.isArray(block.content)) {
      return block.content
        .map((c: any) => (c?.type === "text" && typeof c.text === "string" ? c.text : ""))
        .join("");
    }
  }
  return typeof block.id === "string" ? block.id.slice(0, 8) : "";
}

/** テーブルセルからテキストを抽出 */
function extractCellText(cell: any): string {
  return extractTableCellText(cell);
}

/** 行のセル群から最初のインライン画像の fileId を探す（無ければ undefined） */
function findInlineImageFileId(cells: any[]): string | undefined {
  for (const cell of cells ?? []) {
    const content = Array.isArray(cell) ? cell : cell?.type === "tableCell" ? cell.content : null;
    for (const inline of Array.isArray(content) ? content : []) {
      if (
        inline?.type === "inlineImage" &&
        typeof inline.props?.fileId === "string" &&
        inline.props.fileId
      ) {
        return inline.props.fileId;
      }
    }
  }
  return undefined;
}

/** テーブル先頭セルの text inline に保存された行 identity を読む */
function extractTableRowIdentity(cell: any): string | undefined {
  const content = cell && !Array.isArray(cell) && cell.type === "tableCell"
    ? cell.content
    : Array.isArray(cell)
      ? cell
      : [];
  for (const inline of content ?? []) {
    const identity = inline?.styles?.tableRowIdentity;
    if (typeof identity === "string" && identity) return identity;
  }
  return undefined;
}

/** 一覧の表に 1 件足す */
function addToList<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

/** 木を 1 回だけたどって作る表 */
type BlockIndex = {
  /** 入れ子をほどいた並び（文書の順） */
  flat: any[];
  /** id → ブロック（同じ id が 2 つあれば、文書の順で先のほう） */
  byId: Map<string, any>;
  /** id → 親の id（同上。トップレベルのブロックは載らない） */
  parentOf: Map<string, string>;
};

function indexBlocks(blocks: any[]): BlockIndex {
  const index: BlockIndex = { flat: [], byId: new Map(), parentOf: new Map() };
  const walk = (list: any[], parentId: string | null) => {
    for (const block of list) {
      index.flat.push(block);
      if (!index.byId.has(block.id)) index.byId.set(block.id, block);
      if (parentId && !index.parentOf.has(block.id)) index.parentOf.set(block.id, parentId);
      if (Array.isArray(block.children)) walk(block.children, block.id);
    }
  };
  walk(blocks, null);
  return index;
}

/** 祖先の id を近い順に返す。同じ id のブロックが 2 つあって輪になるときは、そこで止まる */
function* ancestorIds(index: BlockIndex, blockId: string): Generator<string> {
  const seen = new Set<string>();
  for (let id = index.parentOf.get(blockId); id && !seen.has(id); id = index.parentOf.get(id)) {
    seen.add(id);
    yield id;
  }
}

/**
 * [属性] ブロックの親ラベル付きブロックの PROV ノード ID を探す。
 */
function findParentLabeledNodeId(blockId: string, index: BlockIndex, labels: Map<string, string>): string | null {
  for (const parentId of ancestorIds(index, blockId)) {
    // step コンテナは工程の境界なので、そこで探索を打ち切る（procedure と同じ扱い）。
    // 素通りさせると step 直下の [属性] が step の外側にある material Entity に
    // 紐づいてしまう。
    if (index.byId.get(parentId)?.type === "step") return null;

    const parentLabel = labels.get(parentId);
    if (!parentLabel) continue;

    switch (normalizeLabel(parentLabel)) {
      case "material":
      case "tool":
        return `entity_${parentId}`;
      case "output":
        return `result_${parentId}`;
      default:
        return null;
    }
  }
  return null;
}

// ── ProvJsonLd からフラットな関係リストを抽出（ビュー層・テスト用） ──

export type FlatRelation = {
  "@type": string;
  from: string;
  to: string;
  /** wasDerivedFrom のみ: 元のブロック間リンク種別（derived_from / reproduction_of /
   *  used・generated の Activity 未解決フォールバック）。無指定は derived_from 由来 */
  linkType?: string;
};

/** ProvJsonLd の埋め込み関係をフラットなリストに展開する */
/** 計算の来歴のノードか（calc_<blockId> の Activity と、それが作った calcvalue_ の Entity） */
export function isCalculationNode(id: string): boolean {
  return id.startsWith("calc_") || id.startsWith("calcvalue_") || id.startsWith("calctable_");
}

/** 計算が書き戻したあとの表の Entity id */
export function calcTableId(tableBlockId: string): string {
  return `calctable_${tableBlockId}`;
}

/**
 * 計算の来歴を除いた PROV。印刷の来歴グラフのように、計算を足す前と同じ図を出したい所で使う
 * （計算だけのノートに、来歴グラフのページが急に増えないように）。
 * 計算のためだけに作った表・チャートの合成 Entity（block_）も、ほかに線が残らなければ外す。
 */
export function withoutCalculations(doc: ProvJsonLd): ProvJsonLd {
  if (!doc["@graph"].some((n) => isCalculationNode(n["@id"]))) return doc;
  const REL_KEYS = ["prov:used", "prov:wasGeneratedBy", "prov:wasDerivedFrom", "prov:wasInformedBy"] as const;
  const touchedByCalc = new Set<string>();
  for (const n of doc["@graph"]) {
    for (const key of REL_KEYS) {
      for (const ref of (n[key] as { "@id": string }[] | undefined) ?? []) {
        if (isCalculationNode(n["@id"]) && !isCalculationNode(ref["@id"])) touchedByCalc.add(ref["@id"]);
        if (isCalculationNode(ref["@id"]) && !isCalculationNode(n["@id"])) touchedByCalc.add(n["@id"]);
      }
    }
  }
  const kept = doc["@graph"]
    .filter((n) => !isCalculationNode(n["@id"]))
    .map((n) => {
      const copy: ProvJsonLdNode = { ...n };
      for (const key of REL_KEYS) {
        const refs = n[key] as { "@id": string }[] | undefined;
        if (!refs) continue;
        const rest = refs.filter((r) => !isCalculationNode(r["@id"]));
        if (rest.length > 0) (copy as any)[key] = rest;
        else delete (copy as any)[key];
      }
      return copy;
    });
  const referenced = new Set<string>();
  for (const n of kept) {
    for (const key of REL_KEYS) {
      for (const ref of (n[key] as { "@id": string }[] | undefined) ?? []) referenced.add(ref["@id"]);
    }
  }
  const graph = kept.filter((n) => {
    if (!n["@id"].startsWith("block_") || !touchedByCalc.has(n["@id"])) return true;
    const hasOwn = REL_KEYS.some((key) => ((n[key] as unknown[] | undefined) ?? []).length > 0);
    return hasOwn || referenced.has(n["@id"]);
  });
  return { ...doc, "@graph": graph };
}

export function extractRelations(doc: ProvJsonLd): FlatRelation[] {
  const relations: FlatRelation[] = [];

  for (const node of doc["@graph"]) {
    if (node["prov:used"]) {
      for (const ref of node["prov:used"]) {
        relations.push({ "@type": "prov:used", from: node["@id"], to: ref["@id"] });
      }
    }
    if (node["prov:wasGeneratedBy"]) {
      for (const ref of node["prov:wasGeneratedBy"]) {
        relations.push({
          "@type": "prov:wasGeneratedBy",
          from: node["@id"],
          to: ref["@id"],
        });
      }
    }
    if (node["prov:wasDerivedFrom"]) {
      for (const ref of node["prov:wasDerivedFrom"]) {
        relations.push({
          "@type": "prov:wasDerivedFrom",
          from: node["@id"],
          to: ref["@id"],
          linkType: ref["graphium:linkType"],
        });
      }
    }
    if (node["prov:wasInformedBy"]) {
      for (const ref of node["prov:wasInformedBy"]) {
        relations.push({ "@type": "prov:wasInformedBy", from: node["@id"], to: ref["@id"] });
      }
    }
    if (node["graphium:partOf"]) {
      for (const ref of node["graphium:partOf"]) {
        relations.push({ "@type": "graphium:partOf", from: node["@id"], to: ref["@id"] });
      }
    }
    // graphium:attributes はプロパティ埋め込み — extractRelations には含めない
    // ビュー層が graphium:attributes を直接読んでダイヤモンドノードを生成する
  }

  return relations;
}
