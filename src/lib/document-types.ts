// Graphium ドキュメントのドメイン型定義
// ストレージプロバイダーに依存しない、アプリケーション固有の型

import type { DocumentProvenance } from "../features/document-provenance/types";
import type { BlockLink } from "./block-link-types";
import type { GenerationLanguage } from "./language";
import type { SkillPurpose } from "../features/skill/skill-purpose";
import type { ImageAnnotation } from "../features/image-annotations/types";

/** 本文の用紙サイズ。今は A4 だけ（Letter 判・余白の調整・改ページは作らない） */
export type PaperSize = "a4";

// AI Wiki ドキュメントの種類
// summary  : 1 ノートに対する内部向け要約
// claim    : 複数ノート横断で抽出された事実ベースの主張（実施文脈をある程度残す）
//            ※ 旧名称 "concept" は事実層を哲学的概念のように誤読させていたため、
//              提案 v4 で「Claim（主張）」に改名した。旧 kind: "concept" は
//              document-migration の migrateConceptKindToClaim で自動移行される。
// atom     : 実験的レイヤ。Claim をさらに抽象化し、文脈を削いだ単一アイデア（Zettel atom）
// synthesis: 実験的レイヤ。Atom 同士の結合から立ち上がる新しい洞察
// topic    : 知見(claim)を概念ごとに束ねたページ。出典は 話題 → 知見 → ノート の 2 ホップ。
//            砂時計（ノート→知見→洞察）には参加しない — atomize の入力は従来どおり知見のみで、
//            話題は渡さない。メンバー知見の集合から作られる純関数（前の本文は入力に渡さない）。
// answer   : AI チャットで得た良い回答をナレッジ層に書き戻したページ（カーパシー LLM Wiki の
//            「良い回答は wiki のページとして書き戻す」に対応）。topic と同じく資料を直接読んで
//            本文を作る種別で、正本は topicMarkdown・出典は derivedFromNotes に入る資料 id
//            （引用チャットの元ノート・素材）。タイトルは問い（ユーザーの質問）そのもの。
//            2026-09-18 時点ではページを作るところまでで、保守（改訂・点検の対象化）は別 PR。
//
// experimental.atomLayer / experimental.synthesis 設定で生成可否を制御する。
// 既存ユーザーの synthesis ファイルは削除しないため、atom 同様に kind 文字列としては常に有効。
//
// 2026-05-23: Phase ε で導入した "meta-atom" を撤退。LLM が「軸を発明する」task は
// 構造的に苦手（領域 lifting / 概念発明が分布外）で、Anthropic Opus 4.7 でも品質が
// 領域内に閉じる結果が続いた。代替として「テーマを人間が与えて Synthesizer がそれを
// lens に書く」方向に舵を切る — その設計は別 PR で行う。撤退の窓が開いている
// （v0.9.0 以降にユーザーが meta-atom データを残していない）うちに kind ごと外す。
export type WikiKind = "summary" | "claim" | "atom" | "synthesis" | "topic" | "answer";

// トピックの種類（topic のみ）。カーパシー LLM Wiki の entity / concept の区別をタグで持つ。
// concept: 概念・現象・原理 / material: 物質・材料・試料 / method: 手法・装置・ソフトウェア /
// agent: 人・組織・プロジェクト / place: 場所・施設。固定の 5 つ（自由なタグにはしない —
// 絞り込みの選択肢が増え続けないため）。
export type TopicType = "concept" | "material" | "method" | "agent" | "place";

/** 本文が引いたノートの一節と、書いたときのノートでの前後の文（WikiMeta.passageContexts） */
export type PassageContext = {
  /** 資料（ノート）の id */
  sourceId: string;
  /** 本文が控えた一節（[[source:<id>|<一節>]] と同じ文字） */
  passage: string;
  /** 一節の直前の文（ノートの先頭なら無し） */
  before?: string;
  /** 一節の直後の文（ノートの末尾なら無し） */
  after?: string;
};
export const TOPIC_TYPES: readonly TopicType[] = ["concept", "material", "method", "agent", "place"];
/** 文字列が TopicType か（LLM の出力・保存データの検証用） */
export function isTopicType(v: unknown): v is TopicType {
  return typeof v === "string" && (TOPIC_TYPES as readonly string[]).includes(v);
}

// Claim の抽象度レベル（claim のみで意味を持つ）
// principle: ノートが推論ステップで依拠した一般原理（教科書知識でも、本人の研究で実際に使われたもの）
// finding: 本人の経験から立ち上がった転用可能な命題
// bridge: 複数の finding を貫く抽象（後段の cross-update で生成）
export type ClaimLevel = "principle" | "finding" | "bridge";

// Claim の確度ステータス（principle で主に意味を持つ）
// candidate: 1 ノートのみで依拠されている。検索・retrieval 母集団には含むが UI では薄表示
// verified: 2 ノート以上で依拠された。「自分の研究で繰り返し効いている原理」
export type ClaimStatus = "candidate" | "verified";

// ──────────────────────────────────────────────
// 意味的な型（提案 v4 Phase 1）
//
// Claim / Atom / Synthesis に直交する別次元の「型」を導入する。
// 既存のコンテキストラベル（PROV-DM 存在論的役割）とは独立で、
// 思考の強制を避けるためユーザーには選択を強制せず、AI が自動推定する。
// すべて optional で、未指定でも従来通り動作する。
// ──────────────────────────────────────────────

// Claim の研究プロセス役割（文脈内で抽出された要素の「種類」）
// 複数値可（同じ Claim が finding でもあり question でもありうる）
export type ClaimRole =
  | "finding"          // 発見・観察: この文脈で観察された事実
  | "decision"         // 決定・選択: この文脈での選択とその理由
  | "anomaly"          // 予期せぬ事象: 予想外の観測・結果
  | "question"         // 残された問い: 文脈内で未解決の問い
  | "setup"            // 設定・条件: 実験・分析の前提条件
  | "interpretation"   // 解釈: 文脈内での暫定的意味付け
  | "issue";           // 課題・問題: 文脈内で気づいた問題

// Atom の推論的役割（文脈を剥がした主張の論理的性格）
export type AtomType =
  | "causal"           // 因果: X が Y を引き起こす／抑制する
  | "correlational"    // 相関: X と Y は共変動する（因果は主張しない）
  | "mechanistic"      // 機構: X は機構 M を通じて Y に至る
  | "conditional"      // 条件依存: 条件 C 下でのみ X は Y を引き起こす
  | "definitional"     // 定義・構造: X は Y という構造を持つ／に分類される
  | "methodological"   // 方法: X は Y を達成する手段である
  | "observational"    // 経験的観測: 実験で X が観測された（理論解釈なし）
  | "boundary";        // 限界・境界: X は Y の範囲では成立しない

// Atom の関係の「形」（構造写像の軸）。固定語彙＝LLM に発明させず分類させる。
// decompose→shape→abstract の中核。atomType（論理的性格）とは別軸。
export type AtomShape =
  | "monotonic-increase"      // X が増えるほど Y が増える
  | "monotonic-decrease"      // X が増えるほど Y が減る
  | "optimal-middle"          // Y は X の中間で最大（両極端は損）＝sweet spot
  | "threshold"               // X がある点を越えると Y が質的に切り替わる
  | "trade-off"               // X を得ると Y を失う（両立しない）
  | "enabling-condition"      // X が成り立って初めて Y が可能になる
  | "composition-structure"   // X の構成・構造が Y を決める
  // 循環（フィードバック）— 結果が原因に戻る構造。ペアワイズな依存とは別の位相で、
  // 越境類推の宝庫。増幅と打ち消しは正反対の動態なので分けて分類する（システム思考の R/B ループ）。
  | "reinforcing-loop"        // 結果が原因を増幅する自己強化の循環（好循環／悪循環）
  | "balancing-loop"          // 結果が変化を打ち消し均衡へ向かう自己調整の循環
  | "other";                  // 上記に当てはまらない

// Atom shape の上位軸（family）。
//
// 指摘: 既存の 10 個の `shape`（＝form）は、実は異なる 4 つの軸を 1 つの enum に
// 混在させていた（機能依存＝monotonic/threshold/… ／ 構造＝composition-structure ／
// 前提条件＝enabling-condition ／ 動態フィードバック＝R/B ループ）。そのため
// 「pick exactly ONE」が clean partition にならないケースがあった。
//
// 非破壊的な整理として、form（`shape`）はそのまま温存し、上位軸 family を additive
// optional で足す。各 form はちょうど 1 つの family に属する（SHAPE_FORM_TO_FAMILY）。
// これで分類は上位軸で partition され、既存 atom（shape あり / shapeFamily なし）も
// form から決定論的に family を復元できる（データ移行・LLM 再実行は不要）。
export type ShapeFamily =
  | "functional-dependence" // つまみ X が結果 Y をどう曲げるか（一方向・ペアワイズ依存）
  | "structural"            // 構成・構造が結果を決める（写像でなく composition）
  | "conditional"           // 前提・成立条件（X が成り立って初めて Y が可能）
  | "dynamic-feedback"      // 結果が原因に戻る循環（R/B ループ）
  | "other";                // 上記のいずれにも当てはまらない

// form（既存 10 値）→ family の決定論マップ。各 form はちょうど 1 family に属する。
// 「pick exactly ONE」が clean partition でなかった問題を、上位軸で partition し直す。
export const SHAPE_FORM_TO_FAMILY: Record<AtomShape, ShapeFamily> = {
  "monotonic-increase": "functional-dependence",
  "monotonic-decrease": "functional-dependence",
  "optimal-middle": "functional-dependence",
  "threshold": "functional-dependence",
  // trade-off は 2 変数の結合（X を得ると Y を失う）で、循環ではなく一方向の依存関係の
  // 一種として functional-dependence に置く。将来「対立/結合」family を独立させたく
  // なったら enum に 1 値 + このマップ 1 行を足すだけで済む（それも非破壊）。
  "trade-off": "functional-dependence",
  "composition-structure": "structural",
  "enabling-condition": "conditional",
  "reinforcing-loop": "dynamic-feedback",
  "balancing-loop": "dynamic-feedback",
  "other": "other",
};

/** ShapeFamily の実行時 allow-list（parser のバリデーションに使う）。 */
export const SHAPE_FAMILY_VALUES: ShapeFamily[] = [
  "functional-dependence",
  "structural",
  "conditional",
  "dynamic-feedback",
  "other",
];

/**
 * Atom の shapeFamily を返す。
 * 明示保存された shapeFamily があればそれを、無ければ form(`shape`) から決定論的に
 * 導出する。既存 atom（family 未保存）でもこの関数を通せば family を復元できるので、
 * データのバックフィルは不要。
 */
export function resolveShapeFamily(
  shape: AtomShape | undefined,
  shapeFamily?: ShapeFamily,
): ShapeFamily | undefined {
  if (shapeFamily) return shapeFamily;
  if (shape) return SHAPE_FORM_TO_FAMILY[shape];
  return undefined;
}

// Atom の越境転移（同じ shape+role 構造が成り立つ別分野）。
// atomizer が候補を出し、敵対的ジャッジが構造一致を検証して妥当なものだけ残す。
export type AtomTransfer = {
  /** 転移先の分野 */
  field: string;
  /** その分野で同じ形が成り立つ具体例（1 文） */
  example: string;
};

// Synthesis の推論モード
// 設計判断 (PR-B4): induction は Synthesis ではなく Claim → Atom 段の中核操作
// として位置付けた。Atomizer は「N 個の Claim にまたがる共通抽象を factor out」
// する discovery 層で、構造的に induction と同じ。Synthesizer はくびれを通った
// Atom を編む層なので、「複数の類似事例から一般則を立てる」のではなく、
// heterogeneous な要素から新しい繋がりを立ち上げるモードに専念する。
// 詳細は docs/inference-types.md を参照。
export type SynthesisMode =
  | "deductive"        // 演繹: 独立 Atom 群 → 組み合わせ戦略
  | "abductive"        // アブダクション: 観測 Atom + 既知則 Atom → 説明仮説
  | "analogical"       // 類推: 異領域 Atom 間の構造写像 → 転用仮説
  | "dialectic";       // 弁証法的止揚: 対立する Atom ペア → 上位枠組み

// Synthesis（特に abductive 型）の検証状態
export type HypothesisStatus =
  | "speculative"      // 推測の段階（デフォルト）
  | "tested"           // 検証中・部分的に裏付けあり
  | "confirmed"        // 検証済み（複数の独立した支持）
  | "refuted";         // 反証された

/**
 * 命題の認識論的ステータス（提案 v4 Phase η）。
 *
 * Claim / Atom が「どの程度確からしい根拠を持っているか」を構造化する。
 * 砂時計の各層を上がるにつれて、Atomizer は「入力 Claim の中で最も低い status を継承」する
 * ルールで status を伝搬する（lowest-status inheritance）。これにより、casual な
 * speculation が established な知識層に「癌細胞のように」混入することを構造的に防ぐ。
 *
 * - `speculation`  「〜のかも」「もしかして」など、根拠なしの musing
 * - `interpretation` 観察の解釈、tentative な mechanism 提案
 * - `observation`  観察された事実（PROV 構造あり）
 * - `established` 複数 source 確認 / 外部文献裏付け
 *
 * 順序（低 → 高）: speculation < interpretation < observation < established
 * 「不明な場合は低い側に倒す」が保守的なデフォルト。
 */
export type EpistemicStatus =
  | "speculation"
  | "interpretation"
  | "observation"
  | "established";

/** EpistemicStatus の順序付け（最低継承の比較に使う） */
export const EPISTEMIC_STATUS_ORDER: EpistemicStatus[] = [
  "speculation",
  "interpretation",
  "observation",
  "established",
];

// ──────────────────────────────────────────────
// Toulmin extension（Phase γ）
//
// Toulmin (1958) の 6 要素のうち、現状で欠落している
//   Rebuttal（反例条件 / Claim が破綻する regime）
//   Backing（Warrant の裏付け、教科書知識 / 外部論文 / 内部 Claim）
//   Modal qualifier（ユーザー主観的な確からしさの程度）
// を Claim / Atom スキーマに明示フィールドとして追加する。
//
// 既存ユーザーへの影響: 全て optional。Phase γ 以前に生成された Claim / Atom は
// undefined のまま読み取り可能で、UI / Synthesizer 側は空配列 / undefined を
// 「情報なし」として扱う。
// ──────────────────────────────────────────────

/**
 * Warrant の裏付け（Toulmin の Backing）。
 *
 * externalReferences との違い:
 *   externalReferences = Claim 自体の根拠（measurement / paper that observed it）
 *   backing            = Claim を支える Warrant（inferential rule）の根拠
 *
 * 例: Claim「塩基性条件で酸化膜還元の律速段階が切り替わる」に対して、
 *   backing = { source: "textbook", citation: "Marcus 理論の電子移動律速の原理" }
 *   externalReferences = { url: "...", citation: "速度を測定した論文" }
 */
export type BackingEntry = {
  /** "textbook" | "external-paper" | "internal-claim" */
  source: string;
  /** 一文での説明 */
  citation: string;
  /** 外部参照の URL（任意） */
  url?: string;
  /** 内部 Claim を Warrant 根拠として参照する場合の ID */
  internalClaimId?: string;
};

/**
 * 確からしさの程度（Toulmin の Modal qualifier）。
 *
 * `confidence`（system 側の自己評価, 0-1）と異なり、
 * ノートの言語表現から推定したユーザー主観的な確からしさ。
 */
export type ModalQualifier =
  | "necessarily" // 「必ず」「必然的に」「常に」
  | "probably" // 「おそらく」「だいたい」「ほぼ」
  | "possibly" // 「かもしれない」「可能性がある」
  | "rarely"; // 「まれに」「ごく一部で」

export const MODAL_QUALIFIER_VALUES: ModalQualifier[] = [
  "necessarily",
  "probably",
  "possibly",
  "rarely",
];

/** BackingEntry.source として認める値（fixed vocabulary）。 */
export const BACKING_SOURCE_VALUES = [
  "textbook",
  "external-paper",
  "internal-claim",
] as const;
export type BackingSource = (typeof BACKING_SOURCE_VALUES)[number];

/**
 * Phase δ: Atom 間の dimensional 関係（GT 流の axial coding 補完）。
 *
 * 設計意図: Atom が単独で島になることを防ぎ、Synthesizer の analogical モードが
 * 「同じ relation で結ばれた cross-domain ペア」を効率的に発見できるようにする。
 *
 * relation の意味:
 * - extends: 既存 Atom を一般化 / 細分化する
 * - is-special-case-of: 既存 Atom の特殊ケースである
 * - shares-mechanism: 同じ機構を別現象で実現している
 * - shares-precondition: 同じ前提条件が要る別現象
 * - contradicts: 同じ axis 上で逆向きの主張
 * - applies-to-different-domain: 構造同型を別領域で観察した analogical pair
 */
export const ATOM_RELATION_TYPE_VALUES = [
  "extends",
  "is-special-case-of",
  "shares-mechanism",
  "shares-precondition",
  "contradicts",
  "applies-to-different-domain",
] as const;
export type AtomRelationType = (typeof ATOM_RELATION_TYPE_VALUES)[number];

/**
 * Atom 間の関係エントリ。
 *
 * `atomId` は内部 ID（WikiMeta 上の Atom）を指す。存在しない / アーカイブ済みの ID は
 * UI 側で「不明」フォールバック扱いになる（DerivedFromSection と同じ流儀）。
 * `citation` は 1 文以内で関係を説明する自然言語（quality-over-quantity ルール）。
 */
export type AtomRelation = {
  atomId: string;
  relationType: AtomRelationType;
  citation: string;
};

export function epistemicRank(status: EpistemicStatus | undefined): number {
  if (!status) return 1; // unknown は interpretation 相当に倒す
  const idx = EPISTEMIC_STATUS_ORDER.indexOf(status);
  return idx < 0 ? 1 : idx;
}

/**
 * 複数の status から最低を返す（Atomizer / Synthesizer の lowest-status inheritance）。
 * 入力が空なら "interpretation" を返す（中立的な保守デフォルト）。
 */
export function lowestEpistemicStatus(
  statuses: (EpistemicStatus | undefined)[],
): EpistemicStatus {
  let lowest: EpistemicStatus = "established";
  let lowestRank = epistemicRank(lowest);
  let seen = false;
  for (const s of statuses) {
    if (!s) continue;
    seen = true;
    const r = epistemicRank(s);
    if (r < lowestRank) {
      lowestRank = r;
      lowest = s;
    }
  }
  return seen ? lowest : "interpretation";
}

// 主張が依存する手順条件（再現性の骨格）
// PROV 構造を「最後まで剥がさない再現性骨格」として保持する。
// AI が生成時に推定し、後で引用される際に「どんな手順条件下で成立するか」を即座に分かる形にする。
export type KeyParameter = {
  name: string;                           // 例: "機械合金化時間"
  value: string;                          // 例: "3h"（Phase A は文字列、正規化は Phase B 以降）
  necessity: "critical" | "important" | "incidental"; // この主張への影響度
};

export type ProcedureContext = {
  /** 由来 Note の ID リスト（WikiMeta.derivedFromNotes と重複する場合あり） */
  derivedFromNotes: string[];
  /** 主要ステップを列挙した手順指紋（自然言語、例: "機械合金化 → SPS焼結"） */
  protocolFingerprint?: string;
  /** 主張が依存する重要パラメータ */
  keyParameters?: KeyParameter[];
  /** 主張が依存する装置・手法 */
  keyTools?: string[];
  /** 主張が成立するパラメータ範囲（自然言語） */
  validityRange?: string;
};

// Skill（プロンプトテンプレート）のメタデータ
export type SkillMeta = {
  /** スキルの説明（一行） */
  description: string;
  /** Ingest 時に自動適用するか */
  availableForIngest: boolean;
  /** 作成日時 */
  createdAt: string;
  /**
   * システム同梱スキルの識別子（例: "default-voice-ja"）。
   * 設定されている場合、このスキルは削除不可・常に存在し、デフォルト内容にリセット可能。
   */
  systemSkillId?: string;
  /**
   * 適用対象の言語（生成言語）。指定すると、生成側の言語と一致するときだけプロンプトに注入される。
   * 未指定の場合は全言語に適用（既存スキルとの後方互換）。
   * Knowledge Schema（システムスキル）では、同梱本文のどの言語版かを表す（ja / en のみ）。
   */
  language?: GenerationLanguage;
  /**
   * 最後に同期したシステムスキルデフォルトの版（SYSTEM_SKILLS の version）。
   * 同梱定義の版がこれより新しいとき、未編集なら自動更新・編集済みならバッジ表示する。
   * 未設定（旧文書）は起動時に現行版へサイレント移行する。
   */
  systemSkillVersion?: number;
  /**
   * systemSkillVersion 時点のデフォルトプロンプトの正規化ハッシュ（未編集判定用）。
   * 現在のプロンプトのハッシュと一致すれば「ユーザー未編集」とみなせる。
   */
  defaultPromptHash?: string;
  /**
   * どの AI 処理に効かせるか（チャット・ナレッジ・手順の抽出・録音の要約・手書きの読み取り）。
   * あればこれが正で、空配列は「どこにも効かせない」。
   * 無いスキル（この欄ができる前のもの）は availableForIngest に従い、チャットとナレッジに効く。
   * 値は features/skill/skill-purpose.ts の SkillPurpose。
   */
  purposes?: SkillPurpose[];
};

// AI Wiki ドキュメントのメタデータ
export type WikiMeta = {
  kind: WikiKind;
  /** 生成元ノート ID リスト */
  derivedFromNotes: string[];
  /** 生成元チャットセッション ID リスト */
  derivedFromChats: string[];
  /** ISO 8601 生成日時 */
  generatedAt: string;
  /** 生成に使用した LLM */
  generatedBy: {
    model: string;
    version: string;
  };
  /** 最後に Ingest を実行した日時 */
  lastIngestedAt?: string;
  /** Ingest 時に使用した Skill 名 */
  skillsUsed?: string[];
  /** 人間が編集したセクションの blockId リスト（Ingest 時の上書き保護用） */
  editedSections?: string[];
  /** セクション単位の embedding メタデータ */
  sectionEmbeddings?: {
    sectionId: string;
    modelVersion: string;
  }[];
  /** Wiki の生成言語 */
  language?: string;
  /** Claim の抽象度レベル（claim のみ） */
  level?: ClaimLevel;
  /** Claim の確度ステータス（principle で主に意味を持つ） */
  status?: ClaimStatus;
  /** principle が依拠していると判定された、ソースノート内の該当文（生成時の自己検証用） */
  evidenceSpan?: string;
  /**
   * 元になった Claim の ID リスト（atom / topic）。
   * - atom: 抽象化した元 Claim の ID リスト。
   * - topic: メンバー知見（このページが束ねている Claim）の ID リスト。話題ページの本文は
   *   このリストが指す Claim 群だけから作られる純関数（前の本文は入力に渡さない）。
   *   claim 側の `topicIds` と対で管理する — 追加・削除は wiki-service の
   *   話題リンク関数を通す（双方向リンクの入口 1 本）。
   */
  derivedFromClaims?: string[];
  /**
   * この Claim が所属する話題（topic）ページの ID リスト（claim のみ、1〜3 件）。
   * 話題側の `derivedFromClaims` と対で管理する双方向リンク。
   */
  topicIds?: string[];
  /**
   * トピック・回答（answer）など、AI が保守する本文の正本（Markdown）。
   * トピックは `## 定義` / `## 要点` / `## 食い違い・未解決` の見出しと、文末の
   * `[[source:<id>]]` 引用からなる。回答は問い（タイトル）に対する Markdown の答えで、
   * 引用した資料を同じ `[[source:<id>]]` 形式で埋め込む。
   * 資料（ノート本文・PDF・Word・URL・チャット）を直接読んで改訂する取り込みでは、
   * 次回改訂時に「前の本文」として LLM に渡す入力になり、出典照合もここから要点を取る。
   * 存在すれば新形式（引用先は `derivedFromNotes` の資料 id）、無ければ旧形式トピック
   * （引用先は `derivedFromClaims` のメンバー知見、本文は claim 群からの純関数）。
   */
  topicMarkdown?: string;
  /**
   * 本文が引いたノートの一節ごとの「前後の文」（書いたときのノートの文字から取る）。
   * ページを開いたとき、一節は残っていても前後の文が書き換わったノートを知らせるのに使う
   * （source-drift.ts）。ノートの一節だけを対象にする（PDF・Word・URL は中身が差し替わらない）。
   * 無いページ（この欄より前に書いたページ）は、前後の文を照らさない。
   */
  passageContexts?: PassageContext[];
  /**
   * トピックの種類（topic のみ）。カーパシー LLM Wiki の entity page / concept page の区別を、
   * 別種別を増やさずタグで持つ（一覧・全体グラフの絞り込み用。本文の作り方は変えない）。
   * 取り込みの振り分け役が新規作成時に付け、既存の未分類トピックは改訂時か設定の
   * 「トピックに種類を付ける」で付く。人がページ上で直せる。無ければ「未分類」。
   */
  topicType?: TopicType;
  /**
   * Cmd-K Composer の verb 取り込み（R2 / PR3）で、このノートが引用・精査した
   * 知見/洞察（claim/atom）ノートの ID リスト。
   *
   * `derivedFromClaims`（atom の再生成・グラフで atom 専用に解釈される）や
   * `derivedFromNotes`（regenerate が「通常ノート」前提で読む）とは**意味論が別**なので
   * 流用せず専用フィールドに持つ。読むのは PROV-JSON-LD エクスポートのみ（来歴の wasDerivedFrom
   * エッジを出すため）。既存リーダーには一切影響しない optional 追加。
   */
  citedKnowledgeIds?: string[];
  /** 生成時の自己評価された確度（0.0〜1.0）。主に Synthesis で誤差伝搬の指標として表示する */
  confidence?: number;

  // ── 意味的な型（提案 v4 Phase 1。すべて optional、後方互換維持） ──

  /** Claim の研究プロセス役割。複数可（同じ Claim が finding でもあり question でもありうる） */
  claimRole?: ClaimRole[];
  /** Atom の推論的役割 */
  atomType?: AtomType;
  /** Atom の関係の形（構造写像の軸、decompose→shape→abstract）。atom のみ意味を持つ */
  shape?: AtomShape;
  /**
   * Atom shape の上位軸（family）。atom のみ意味を持つ。additive optional。
   * 省略時は `resolveShapeFamily(shape)` = `SHAPE_FORM_TO_FAMILY[shape]` で決定論的に
   * 導出できる（form が真実源）。既存 atom（shape あり / shapeFamily なし）も読み取り可能。
   */
  shapeFamily?: ShapeFamily;
  /** Atom の越境転移（敵対的ジャッジ検証済み。atom のみ。妥当な転移が無ければ undefined） */
  transfer?: AtomTransfer;
  /** Synthesis の推論モード */
  synthesisMode?: SynthesisMode;
  /** Synthesis の検証状態（特に abductive 型で意味を持つ） */
  hypothesisStatus?: HypothesisStatus;
  /**
   * Synthesis の「テーマ」(2026-05-23, theme-driven Synthesizer)。
   *
   * 人間がテーマ（「家庭料理」「組織」「学習」など）を与えると、Synthesizer は
   * そのテーマを lens に Atom 群を読み直してエッセイ風の発想を書き出す。これにより
   * 「軸を発明する」task を人間が担い、LLM は得意な「翻訳と執筆」だけを担当する分業に
   * なる（旧 meta-atom 層が解決できなかった lifting 問題への代替アプローチ）。
   *
   * 後方互換: theme なしで生成された旧 synthesis は `undefined`。UI は「テーマなし」
   * バケットに入れる。新規生成では原則 theme が付く（UI で必須入力）。
   *
   * 粒度は自由文（「家庭料理」級の気軽な分野ワードを想定）。タグ管理は localStorage
   * の履歴サジェストで吸収し、専用エンティティは設けない（フェーズ 1）。
   */
  theme?: string;
  /**
   * 命題の認識論的ステータス（Phase η）。Claim / Atom で主に意味を持つ。
   *
   * Ingester が Claim 生成時に推定し、Atomizer は「入力 Claim の中で最も低い
   * status を継承」する伝搬ルールに従う。Synthesizer は入力 Atom に speculation が
   * 含まれていれば、Synthesis の `hypothesisStatus` を speculative に強制する。
   *
   * undefined は Phase η 以前に生成された既存エントリでも動くようにするための
   * 後方互換チャネル。実行時には "interpretation" として扱う（保守デフォルト）。
   */
  epistemicStatus?: EpistemicStatus;
  /**
   * 主張が依存する手順条件（再現性の骨格、Phase 2.3）。
   *
   * **Claim でのみ意味を持つ** (PR-B4.5)。Atom は砂時計のくびれであり
   * context-stripped かつ domain-lifted を contract とするため
   * procedureContext は持たない。Synthesis も同様に持たない。
   * Atom / Synthesis から再現性骨格を辿りたい場合は、
   * `derivedFromNotes` / `derivedFromClaims` を経由して source Claim の
   * procedureContext を on-demand で参照する。
   */
  procedureContext?: ProcedureContext;
  /**
   * 反例条件（Toulmin の Rebuttal, Phase γ）。
   * Claim が破綻する条件、または「ただし」付きで限定される regime の自然言語列。
   * Claim と Atom の両方で意味を持つ。
   *
   * Atom への propagate ルール: 入力 Claim 群が **共通の** rebuttal を持つときだけ
   * 伝播する（2+ Claim に共通）。単一 Claim 由来の rebuttal は Claim 層に留める。
   *
   * 空配列 / undefined は「ノートに rebuttal の記述がない」を意味する。
   * LLM が無理に rebuttal を捻り出すことを禁じるため、デフォルトは空。
   */
  rebuttalConditions?: string[];
  /**
   * Warrant の裏付け（Toulmin の Backing, Phase γ）。
   * Claim を支える inferential rule の根拠（教科書 / 外部論文 / 内部 Claim）。
   * **Claim のみで意味を持つ**（Atom は context-stripped なので backing も剥がす）。
   */
  backing?: BackingEntry[];
  /**
   * 確からしさの程度（Toulmin の Modal qualifier, Phase γ）。
   * ノート言語表現から推定したユーザー主観的確からしさ。
   * **Claim のみで意味を持つ**。`confidence` (system 自己評価) とは別軸。
   */
  modalQualifier?: ModalQualifier;
  /**
   * Atom 間 dimensional 関係（Phase δ, axial coding 補完）。
   * Claim でも持ち得る（Claim → 既存 Atom への参照）が、現状は Atom スコープで
   * 抽出される。Synthesizer の analogical / dialectic 発火判定に使われる。
   * 0-3 件を quality-over-quantity で。空 / undefined は「関係なし」と等価。
   */
  relatedAtoms?: AtomRelation[];
  /**
   * 矛盾する既存洞察（Atom）の ID リスト（retire-summaries: 埋め込み重複判定の LLM 化）。
   *
   * discovery が既存 Atom との重複候補を出したとき、embedding は「候補探し」にすぎず、
   * 同じ/矛盾/別物の最終判定は LLM（judgeAtomDuplicates）が行う。矛盾（contradiction）
   * と判定された場合は既存 Atom を書き換えず、新しい Atom を別に作った上で双方の
   * `conflictsWith` に互いの ID を書く（片方向にしない）。点検（wiki-linter の
   * detectLocalIssues）はこのフィールドを見て "contradiction" issue を機械的に列挙する。
   *
   * **atom のみ意味を持つ**。空配列 / undefined は矛盾なし。
   */
  conflictsWith?: string[];
  /**
   * おまかせの併記（reconcile）で、相手の見方を本文に書き終えたページの ID（2026-11-05）。
   * 点検の矛盾（conflictsWith・LLM 判定）は同じ組を毎回出すので、双方向に入っている組は
   * 手当て済みとして扱う（手当てもせず、未対応にも出さない）。再生成で本文を作り直すと消える。
   * 空配列 / undefined は未併記。
   */
  reconciledWith?: string[];
  /**
   * 世界モデル照合の結果（world-model-grounding, Phase 2）。
   *
   * 別レーン契約: epistemicStatus / hypothesisStatus は読むだけで書き換えない。
   * 照合元（蒸留KB / モデル / 検索）が信号を返さなければ undefined のまま温存する。
   * 昇格を促す場合は `suggests` フィールドで提案表示するだけ。
   *
   * PR 2A スコープ: validity（蒸留KB ヒット時のみ）。novelty / quadrant / staleAfter は
   * Phase 5 で外部 retriever（ζ 統合）と一緒に解放する。
   */
  grounding?: GroundingProfile;
  /**
   * 出典照合（Source check, v1）の結果。
   *
   * 別レーン契約: 世界照合（grounding）と同じく、epistemicStatus / hypothesisStatus /
   * status / title /本文などは読むだけで書き換えない。書き込み口は attachSourceCheck 1 本
   * （既存 wikiMeta を spread してから sourceCheck だけ差し替える）。
   *
   * 「知見が正しいか」ではなく「引かれた出典に知見が書いてあるか」を判定する
   * （llm-wiki-harness の claim-audit と同じ問い）。claim のみで主に意味を持つが、
   * derivedFromNotes を持つ他の kind でも構造上は成立する。
   */
  sourceCheck?: SourceCheckProfile;
  /**
   * 文の形（判断・規則フレーム）。"instance"＝この件の出来事、"general"＝一般則。
   * 未指定は未判定。以下の frame 群はすべて optional で、旧データは何も変わらない。
   */
  statementForm?: StatementForm;
  /**
   * 判断フレーム（きっかけ→行動→理由）。
   * 自由文の欄（action / rationale / span）は原文の引用そのもの。
   * Ingester のパーサが原文と照合し、無ければ捨てる。
   * 人が付ける欄（outcomeClaimIds / outcomeAssessment / confirmed）は再生成で消さない。
   */
  decisionFrame?: DecisionFrame;
  /**
   * 規則フレーム（条件→帰結）。mechanism / span は原文の引用そのもの
   * （Ingester のパーサが原文と照合し、無ければ捨てる）。confirmed は再生成で消さない。
   */
  ruleFrame?: RuleFrame;
  /**
   * 観測フレーム（観測対象と結果）。span は原文の引用そのもの
   * （Ingester のパーサが原文と照合し、無ければ捨てる）。confirmed は再生成で消さない。
   */
  observationFrame?: ObservationFrame;
  /**
   * Asterism（外部の型・証拠）との紐付け。人が付ける欄なので再生成で消さない。
   */
  asterism?: AsterismLink;
};

// ── 判断・規則フレーム ──

/** 文の形: この件の出来事（instance）か一般則（general）か */
export type StatementForm = "instance" | "general";
export const STATEMENT_FORM_VALUES: StatementForm[] = ["instance", "general"];

/** フレームの確からしさ: 原文から抽出 / 推論で補った / 人が確認済み */
export type FrameReviewState = "extracted" | "inferred" | "confirmed";

/** フレーム値の比較子 */
export type FrameComparator =
  | "eq"
  | "lt"
  | "gt"
  | "le"
  | "ge"
  | "increases"
  | "decreases"
  | "present"
  | "absent";
export const FRAME_COMPARATOR_VALUES: FrameComparator[] = [
  "eq",
  "lt",
  "gt",
  "le",
  "ge",
  "increases",
  "decreases",
  "present",
  "absent",
];

/** フレームの 1 項目（対象・比較・値・単位と、原文の根拠 span） */
export type FrameValue = {
  item: string;
  itemIri?: string;
  comparator?: FrameComparator;
  value?: string | number;
  unit?: string;
  /** 原文の引用そのもの（パーサが原文と照合する） */
  span: string;
};

/** 判断フレーム: きっかけの知見 → 行動 → 理由 */
export type DecisionFrame = {
  triggerClaimIds: string[];
  /** 原文の引用 */
  action: string;
  /** 原文の引用。書かれていなければ null */
  rationale: string | null;
  /**
   * rationale の出どころ。human = 1 問の入力や人の編集でそのまま入った文（mergeFrame が保持する）。
   * undefined は extracted 扱い。
   */
  rationaleBy?: "human" | "extracted";
  rationaleRuleIds?: string[];
  /** 人が付ける欄 */
  outcomeClaimIds?: string[];
  /** 人が付ける欄 */
  outcomeAssessment?: "confirmed" | "refuted" | "inconclusive" | null;
  reviewState: FrameReviewState;
  /** 推論で補った欄 */
  inferredFields?: ("trigger" | "rationaleRuleIds")[];
};

/** 規則フレーム: 条件 → 帰結 */
export type RuleFrame = {
  conditions: FrameValue[];
  consequences: FrameValue[];
  /** 原文の引用 */
  mechanism?: string;
  reviewState: FrameReviewState;
};

/** 観測フレーム: 観測対象と結果 */
export type ObservationFrame = {
  featureOfInterest?: string;
  /**
   * この観測が成り立った条件（知見そのものが「この条件で」と言っているものだけ）。
   * span は原文の引用。手順全体の設定は procedureContext に置く。無い・空のときはキー自体を持たない。
   */
  conditions?: FrameValue[];
  results: FrameValue[];
  reviewState: FrameReviewState;
};

/**
 * Asterism との紐付け。
 * typeSlugBy: typeSlug の出どころ。"auto" は設定と frame から自動で付けた値（補完・再生成で再計算される）、
 * "human" は人が選んだ値（自動では上書きしない）。
 */
export type AsterismLink = {
  typeSlug?: string;
  typeSlugBy?: "auto" | "human";
  evidenceIris?: string[];
};

// ── 出典照合（Source check, v1） ──
// 世界照合（grounding, ja「世界照合」/ en "Check world"）と対になる別レーン。
// 命題が真かではなく、引かれた出典（derivedFromNotes の各要素）が命題を支持するかを判定する。

export type SourceCheckVerdict =
  | "supported"
  | "contradicted"
  | "not-in-source"
  | "unclear"
  | "source-missing";

/**
 * verdict が "source-missing" のときの内訳（原文を取り出せなかった理由）。
 * "ai-answer" / "not-recorded" は v1.1（トピック対応）で追加。原文を取り出せなかった
 * のではなく、そもそも解決を試みる価値が無い（LLM を呼ばない）ケース。
 */
export type SourceMissingReason =
  | "deleted"
  | "no-reference"
  | "unreadable"
  | "unsupported-kind"
  | "empty"
  | "ai-answer"
  | "not-recorded";

/** "claim" は v1.1 で追加（トピックが引く知見を出典として扱う）。
 *  "conversation" は AI との会話の素材（"chat" はアプリの中の AI チャットで、原文を辿れない） */
export type SourceCheckSourceKind =
  | "note"
  | "pdf"
  | "document"
  | "url"
  | "memo"
  | "chat"
  | "conversation"
  | "claim"
  | "unknown";

/** quote が出典原文のどこにあったか（照合を実行したその場で、判定に使った原文から機械的に解く）。
 *  一意に決まらないとき（同じ文言が別ページ・別段落にもある）は付けない。 */
export type SourceQuoteLocation = {
  /** PDF: quote の先頭があるページ（1 始まり） */
  page?: number;
  /** PDF: quote がページをまたぐときの末尾ページ（page と異なるときだけ） */
  pageEnd?: number;
  /** Word: quote の先頭がある段落（1 始まり。空行で区切られた塊を 1 段落と数える） */
  paragraph?: number;
};

export type SourceCheckDowngrade = {
  from: "supported" | "contradicted";
  reason: "no-quote" | "quote-not-found";
};

export type SourceCheckEntry = {
  /** derivedFromNotes の要素そのまま（prefix 込み）。knownMissingReason で出典が無いとき（1-c の
   *  "not-recorded"）は対応する出典が無いため、代わりに対象ドキュメントの wikiId を入れる。 */
  sourceId: string;
  sourceKind: SourceCheckSourceKind;
  verdict: SourceCheckVerdict;
  /** 1〜2 文。UI 言語 */
  rationale: string;
  /** 原文で照合済みの抜粋のみ（不変条件 3: 実在確認できない quote は捨てる） */
  quote?: string;
  /** ノート出典で quote を含むブロックが一意に分かるとき */
  blockId?: string;
  /** PDF のページ・Word の段落。quote があり位置が一意に分かるときだけ */
  quoteLocation?: SourceQuoteLocation;
  /** その文を書いたとき AI が写したが、資料の文字に見つからなかった一節（本文の `|?|` の印）。
   *  読む人に見せるためだけに持つ。判定には使わない */
  passageNotFound?: string;
  /**
   * AI は from と答えたが、抜粋を原文で確かめられなかったときの記録。判定は "unclear" になる。
   * "supported" と一緒に付いていれば、控えた一節で裏づけを確かめて戻したもの。
   * no-quote: 抜粋が返らなかった / quote-not-found: 返った抜粋が原文に無い
   */
  downgraded?: SourceCheckDowngrade;
  /** verdict が "source-missing" のときの理由 */
  missingReason?: SourceMissingReason;
  sourceTextOrigin?: "stored" | "refetched" | "extracted";
  /**
   * 照合で読んだ出典の原文（判定に使った `text` そのまま）の指紋。"sha256:<hex>"。
   * 原文を読めたときだけ付く（source-missing には付かない）。あとで出典が変わったかを
   * 確かめる材料で、判定には使わない
   */
  sourceTextHash?: string;
  /**
   * 照合した文（v1.1, トピックのみ）。知見は知見全体が照合対象のため付けない。
   * トピック本文中の該当ブロックのプレーンテキスト（引用の "@タイトル" 部分は除く）。
   */
  statement?: string;
  /** statement があるときの、対応するブロック ID（該当箇所へ飛ぶため） */
  statementBlockId?: string;
};

export type SourceCheckProfile = {
  /** entries の集約（優先順位: contradicted > supported > not-in-source > unclear > source-missing） */
  verdict: SourceCheckVerdict;
  entries: SourceCheckEntry[];
  /** ISO 8601 */
  checkedAt: string;
  /** 判定に使ったモデル名（LLM を呼ばなかった場合は "local"） */
  checkedBy: string;
  /** 照合時点の知見 title+本文のハッシュ。変わったら UI で「本文が変わった」と出す */
  claimHash: string;
  /** ユーザーが「確認した」印。再照合で消える */
  dismissed?: boolean;
};

// ── World-model grounding (Phase 2) ──
// kickoff §1.1 / DESIGN_NOTE_world-model-grounding.ja.md を参照。
// 既存 epistemicStatus / hypothesisStatus とは別レーン。verdict 文字列に
// `established` が含まれるが epistemicStatus の `established` とは別軸・別意味。

export type GroundingValidityVerdict = "contested" | "weak" | "supported" | "established";

export type GroundingSource =
  // PR 2A: 蒸留KB のみ。PR 2B で kind: "model" / "search" を追加する。
  | { kind: "distilled"; ref: string; note?: string; url?: string };

export type GroundingProfile = {
  validity?: {
    /** 照合スコア（0..1）。retriever / モデルが返した raw score を保持する。 */
    score?: number;
    /** 照合結果の verdict。蒸留KB ヒットなし時は undefined のまま。 */
    verdict?: GroundingValidityVerdict;
    /** verdict 根拠の自然言語説明（教科書名・反証パターン等）。 */
    rationale?: string;
    /** 照合に使った情報源。PR 2A では `distilled` 種別のみ。 */
    sources?: GroundingSource[];
    /**
     * 蒸留 KB 照合で実際にヒットした keyword 一覧（PR 2A）。UI で「何がトリガーしたか」
     * を見せるための監査用フィールド。LLM fallback 経路は埋めなくてよい（undefined）。
     */
    matchedKeywords?: string[];
    /** 照合元の identity。PR 2A は "distilled-kb@v1" 固定。 */
    checkedBy?: string;
    /** 照合した時刻（ISO8601）。L3 鮮度判定や stale 表示に使う。 */
    checkedAt?: string;
    /**
     * 検索結果に基づかず、モデルの知識だけで付けた verdict のとき true。
     * sources の ref はモデルが挙げた文献名で、確かめていない。画面では必ずそう示す。
     */
    fromModelKnowledge?: boolean;
    /**
     * 照合がヒット / 沈殿した KB エントリの ID（world-grounding edge）。
     * これが「洞察 → 世界事実」のエッジを成す: 同じ entryId を持つ洞察どうしは
     * 同じ世界知識に接続している。ここが「世界事実そのものを貯める」のではなく
     * 「自分の探究が世界と触れた境界」を記録する要——[[project_prov_graph_context]]。
     * verdict が null（判定不能・マッチなし）のときは undefined。
     */
    entryId?: string;
    /**
     * ユーザーが手動で照合結果を消した印（Phase 2）。`true` のとき:
     * - 一覧 verdict 列・バナーには何も出さない（未照合と同じ見た目）
     * - 自動照合の対象から外す（「消した＝自動で付け直してほしくない」を尊重）
     * 手動「世界照合」で再照合すると新しい validity に置き換わり dismissed は消える。
     * 「未照合（grounding 自体が無い）」と「あえて消した」を区別するためのフラグ。
     */
    dismissed?: boolean;
  };
  /**
   * 既存 status への作用は「提案」のみ。
   * hypothesisStatus / epistemicStatus を grounding が書き換えてはいけない（別レーン）。
   */
  suggests?: {
    field: "hypothesisStatus" | "epistemicStatus";
    to: string;
    reason: string;
  };
};

/**
 * 一覧 UI と Snapshot ビルダーが共通で使う wiki メタの軽量サマリ。
 * doc 全体ではなく頻繁にアクセスする最小限のフィールドだけを保持する。
 */
export type WikiMetaSummary = {
  title: string;
  kind: WikiKind;
  /** 書記役 LLM のモデル ID (例: claude-opus-4-7) */
  model?: string;
  /** Claim のときのみ意味を持つ抽象度レベル */
  level?: ClaimLevel;
  /** Claim / Atom の認識論的ステータス（Phase η） */
  epistemicStatus?: EpistemicStatus;
  /** principle のときのみ意味を持つ確度ステータス */
  status?: ClaimStatus;
  /** Claim の研究プロセス役割（複数可） */
  claimRole?: ClaimRole[];
  /** Atom の推論的役割 */
  atomType?: AtomType;
  /**
   * Atom の関係の形（構造写像の軸、decompose→shape→abstract）。atom のみ意味を持つ。
   * 点検（wiki-linter）の redundant 判定に「同じ構造か」の手がかりとして渡す。
   */
  shape?: AtomShape;
  /**
   * 元になった Claim の ID リスト（atom / topic）。topic では「メンバー知見」の意味。
   * 一覧 UI の孤立話題判定（メンバー 0 件）・件数バッジに使う。
   */
  derivedFromClaims?: string[];
  /** この Claim が所属する話題ページの ID リスト（claim のみ） */
  topicIds?: string[];
  /** トピックの種類（topic のみ。無ければ未分類） */
  topicType?: TopicType;
  /** 一覧に出す 1 文（topic のみ。定義の節の最初の文。features/wiki/topic-lead.ts）。実行時ミラーだけで、保存しない */
  lead?: string;
  /**
   * topic / answer の資料 id 一覧（derivedFromNotes の mirror）。
   * buildWikiSnapshots はドキュメントキャッシュ（getCachedDoc）を優先するが、
   * 作成直後などキャッシュがまだ無いページでも孤立（orphan）判定を誤らないよう
   * フォールバックとして参照する。
   */
  derivedFromNotes?: string[];
  /** Synthesis の推論モード */
  synthesisMode?: SynthesisMode;
  /**
   * Synthesis のテーマ（人間が指定した lens）。
   * 2026-05-23 theme-driven Synthesizer 導入。一覧 UI でテーマ別グルーピングするため
   * Summary にも mirror する。旧 synthesis は undefined のまま。
   */
  theme?: string;
  /** Synthesis の検証状態 */
  hypothesisStatus?: HypothesisStatus;
  /**
   * Toulmin Rebuttal（Phase γ）。一覧 UI のフィルタ / バッジ用に件数を即時参照したい
   * 場面が多いので、配列そのままを mirror する（小さい想定）。Claim / Atom で意味を持つ。
   */
  rebuttalConditions?: string[];
  /**
   * Toulmin Backing（Phase γ）。Claim でのみ意味を持つ。
   * 一覧 UI では「教科書裏付けあり Claim」のフィルタ等に使う。
   */
  backing?: BackingEntry[];
  /**
   * Toulmin Modal qualifier（Phase γ）。Claim でのみ意味を持つ。
   */
  modalQualifier?: ModalQualifier;
  /**
   * 世界モデル照合 validity（Phase 2 / PR 2A）。
   * 一覧 UI の verdict 列・フィルタ・bulk 操作で使う最小限のフィールドだけ mirror する。
   * `INDEX_SCHEMA_VERSION` は bump しない（`NoteIndexEntry` には mirror しない方針）。
   */
  groundingValidity?: {
    verdict?: GroundingValidityVerdict;
    checkedAt?: string;
    /** 接続先 KB エントリ ID（world-grounding edge）。同一 entryId の洞察を引くのに使う。 */
    entryId?: string;
    /** 検索結果でなく AI の知識だけで付いた verdict。一覧でも確かめた判定と見分けるために写す。 */
    fromModelKnowledge?: boolean;
    /** ユーザーが手動でクリアした印。自動照合の対象外にするため mirror する。 */
    dismissed?: boolean;
  };
  /**
   * 出典照合（Source check, v1）の最小 mirror。
   * groundingValidity と同じ方式 — 一覧 UI の verdict 表示 / claimHash 不一致（本文変更）判定に
   * 必要な最小限だけを持つ。`INDEX_SCHEMA_VERSION` は bump しない（`NoteIndexEntry` には mirror しない）。
   */
  sourceCheckVerdict?: {
    verdict: SourceCheckVerdict;
    dismissed?: boolean;
    /** 照合時点の title+本文ハッシュ。現在の本文から計算した値と食い違えば「本文が変わった」判定に使う */
    claimHash: string;
  };
  /**
   * いずれかの frame（decision / rule / observation）を持つか。
   * 実行時ミラーのみ。NoteIndexEntry には写さない。補完の対象判定に使う。
   */
  hasFrames?: boolean;
};

// Graphium ファイルのメタデータ
export type GraphiumFile = {
  id: string;
  name: string;
  modifiedTime: string;
  createdTime: string;
};

// ノート間リンク。派生（相手の derivedFromNoteId がこのノート）と、本文の @ などで
// つないだだけの向きの無いつながりが同じ形で入る。見分け方は lib/note-link-kind.ts
export type NoteLink = {
  /** リンク先ノートのファイル ID（プロバイダー固有） */
  targetNoteId: string;
  /** リンク元のブロック ID */
  sourceBlockId: string;
  /**
   * リンクの種類。歴史的な名前で、派生でもつながりでも "derived_from" が入る
   * （向きはこの値でなく、相手の derivedFromNoteId で決まる）
   */
  type: "derived_from";
};

// AI チャットメッセージ
export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  /**
   * @ メンションで添付されたノート、または素材の右パネルから「AI に聞く」で
   * 添付した素材（PDF/URL）の参照（user メッセージのみ）。
   * 送信時に AI へ展開した添付の中身を、編集&再実行・回答の再生成で
   * 再展開できるようにするために持つ。content 末尾の「📎 タイトル」は
   * 表示用テキストで、実際の再展開はこの参照から行う。
   * kind==="asset" のとき id は素材の fileId、assetType は MediaType（"pdf" / "url" 等）。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない（フィールド追加のみ）。
   */
  attachments?: { id: string; title: string; isWiki?: boolean; kind?: "asset"; assetType?: string; htmlSource?: boolean }[];
  /**
   * チャットの入力欄に貼った画像（user メッセージのみ）。実体は縮小した data URL として
   * media-text チャネル（素材ギャラリーには並ばない置き場）に保存し、ここには参照
   * `media-text:chatimg_<id>` だけを持つ。履歴・編集&再実行・再生成で同じ画像を
   * もう一度 AI に見せるのに使う。optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  images?: ChatImageRef[];
  /**
   * Python ブロックの「AI に頼む」から送った印（user メッセージのみ）。content には利用者が書いた望みだけを入れ、
   * 一緒に AI へ送った中身（動く条件・表の名前と列名・そのときのコード）は context に持つ。吹き出しの札から
   * 読み返すのと、履歴・編集&再実行・再生成で同じ中身をもう一度渡すのに使う。
   * blockId は、返ってきたコードを下書きで届けるブロック。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない（フィールド追加のみ）。
   */
  pythonAsk?: { blockId: string; context: string };
  /**
   * 回答が引用した断片（assistant メッセージのみ）。本文の番号 [1] から、AI に渡した文と、その場所へ戻るのに使う。
   * ほかのノートの文が入るので、会話を含めて共有するとき・他人のノートを写すときは落とす。
   * 無い回答（この項目より前の会話など）は、番号と参考一覧だけを出す。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない（フィールド追加のみ）。
   */
  citations?: AnswerCitations;
  /**
   * AI が自分で呼んだ道具の記録（assistant メッセージのみ・agentic search を使った回答だけ）。
   * 回答の下に「調べた手順」として畳んで出し、答えがどう組み立てられたかを後から辿れるようにする。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない（フィールド追加のみ）。
   */
  toolSteps?: AgentToolStep[];
  /**
   * この答えを出したときに探したフォルダ（assistant メッセージのみ・ノートに紐づかないチャットのみ）。
   * null はすべてのノート、文字列はそのフォルダ（"親" または "親/子"）。チャットの横の全体グラフで
   * 「答えに使ったページが、そのときの範囲の中にあったか」を判定するのに使う。
   * 無い（この項目より前の答え）ときは判定しない。optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  searchFolder?: string | null;
  /**
   * この答えを出すときに AI が読んだページ（assistant メッセージのみ・ノートに紐づかないチャットのみ）。
   * 送信時に渡した文脈と、じっくり調べるときに道具が返した結果に出てきたページの参照
   * （`wiki:<id>` / `note:<id>` / `asset:<fileId>` / `shared:<id>`。ai-usage の ref と同じ形）。
   * チャットの横の全体グラフで「読んだが使わなかったページ」を、触れていないページと別の色で残すのに使う。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  readRefs?: string[];
  /**
   * じっくり調べる（agentic search）ときに、AI が来歴の道具（trace_lineage）で実際にたどった線
   * （assistant メッセージのみ・ノートに紐づかないチャットのみ）。from は手前、to はたどった先の
   * ノート・出典の ID（全体グラフのノード ID と同じ）。たどった順・同じ線は 1 本。
   * チャットの横の全体グラフで「たどった線」を描くのに使う。optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  walkedEdges?: { from: string; to: string }[];
  /**
   * AI が出した修正案（assistant メッセージのみ）。チャットからはその場で書き換えず、回答の下に
   * ブロックごとの差分のカードとして出し、利用者が「反映」を押したときだけ保存する。
   * 反映した・やめたの状態はここには持たない（appData の edit-proposal-status。edit-proposal/controller.ts）。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  editProposals?: ChatEditProposal[];
  /**
   * MCP Apps のパネル（assistant メッセージのみ）。外の MCP サーバーの道具が ui:// の HTML を持つとき、
   * 回答の下に隔離した枠で描く。HTML 自体は持たず、開くたびにサーバーから取り直す。
   * optional な plain JSON なので旧ビルドの読み込みを壊さない。
   */
  appPanels?: ChatAppPanel[];
};

/** AI に渡した資料の断片 1 件。text は渡したときの文（ノートを後から書き換えても変わらない） */
export type CitedPassage = {
  title: string;
  /** `note:<id>` / `asset:<fileId>` / `shared:<id>` / ナレッジのページ id */
  ref?: string;
  /** 断片の始まりのブロック */
  blockId?: string;
  text: string;
};

/** 回答の引用の控え。marks は本文の `[Source: "題"]` の順に、passages の添字（無ければ -1） */
export type AnswerCitations = { passages: CitedPassage[]; marks: number[] };

/** チャットの MCP Apps のパネル 1 件（ChatMessage.appPanels）。result は MCP の CallToolResult */
export type ChatAppPanel = {
  server: string;
  tool: string;
  resourceUri: string;
  input: Record<string, unknown>;
  result?: unknown;
  /** 結果が大きすぎてサーバーが載せなかった（パネルは出さず、その旨を 1 行で伝える） */
  resultOmitted?: boolean;
};

/** チャットの修正案 1 件（1 つのノート・スキルへの変更のまとまり。ChatMessage.editProposals） */
export type ChatEditProposal = {
  id: string;
  target: { kind: "note" | "skill"; id: string; title: string };
  /** AI が書いた変更の理由（1〜2 文） */
  reason?: string;
  changes: ChatEditChange[];
};

/** 修正案の中の 1 件の変更 */
export type ChatEditChange = {
  id: string;
  /**
   * replace = 書き換え / insert = 後ろに足す / delete = 消す /
   * chart = チャートの見た目の変更（before / after はチャートの props.config の JSON 文字列） /
   * block = 文字以外のブロックを blockId の後ろに足す（after は { type, props } の JSON 文字列。チャートと計算ブロック） /
   * calc = 計算ブロックの式の書き直し（before は案を出したときの式、after は { source, name? } の JSON 文字列）
   */
  op: "replace" | "insert" | "delete" | "chart" | "block" | "calc";
  /** 対象のブロック ID（insert は直前のブロック） */
  blockId: string;
  /** 案を出したときの対象のブロックの本文（反映の前に今の本文と比べる） */
  before: string;
  /** replace・insert の新しい本文（Markdown） */
  after?: string;
};

/** AI が呼んだ道具 1 回分の記録（ChatMessage.toolSteps） */
export type AgentToolStep = {
  /** 道具の名前（search_my_knowledge / find_notes_using など） */
  tool: string;
  /** 入力の一言（検索語・材料名・対象のノートなど。80 字まで） */
  input: string;
  /** 結果に出たノート・ページの件数（番号を振った数） */
  hits: number;
  /** 見つからなかった・失敗した */
  empty?: boolean;
};

/** チャットに貼った画像 1 枚の参照（ChatMessage.images） */
export type ChatImageRef = {
  /** `media-text:chatimg_<id>`。実体（data URL）は provider.loadMediaText で読む */
  ref: string;
  /** 縮小後の形式（"image/jpeg" 等） */
  mimeType: string;
  /** 元のファイル名（貼り付けの場合は無い） */
  name?: string;
};

// スコープに紐づく AI チャット
export type ScopeChat = {
  id: string;
  scopeBlockId: string;
  scopeType: "heading" | "block" | "page";
  messages: ChatMessage[];
  generatedBy?: {
    agent: string;
    sessionId: string;
    model?: string;
    tokenUsage?: { input_tokens: number; output_tokens: number; total_tokens: number };
  };
  /**
   * フォーク元（別チャットの途中から分岐した場合のみ）。
   * messageIndex はフォーク時に引き継いだ最後のメッセージの index（そのメッセージを含む）。
   * 旧ビルドは本フィールドを知らないが plain JSON なので読み込みで壊れない
   * （旧ビルドでチャットを再アクティブ化→保存すると脱落する点は許容）。
   */
  forkedFrom?: { chatId: string; messageIndex: number };
  createdAt: string;
  modifiedAt: string;
};

// Graphium ファイルの内容（エディタの完全な状態）
// version 履歴:
//   1: 初期形式（links フィールドを prov / knowledge で混在管理）
//   2: links を provLinks / knowledgeLinks に分離
//   3: labels の値を日本語ブラケット表記（[材料] 等）から内部キー（material 等）に移行
//   4: 旧内部キー "result"（Output Entity）を "output" にリネーム。
//      Phase ラベル "plan" / "result" を新設（衝突回避）。
//   5: block-level inline-type ラベル（material/tool/attribute/output）を、本文の文字の書式
//      （inlineMaterial 等。値は entityId）に移行。LabelStore は heading 用（procedure/plan/result/free*）に純化。
//      page.highlights（Highlight 配列）は保存先に採らず、今は書かない（下の型のコメント）。
//   6: procedure の見出しとその範囲を step ブロックに変換（plan / result のラベルは外す）。
//   7: 形は 6 と同じ。v0.195.0 より後に足した保存の形（lib/document-required-level.ts）を含むノートにだけ付ける
//      （関所のある古い版で読むだけにするための印。lib/document-version.ts）。移行はかけない。
//   8: 形は 7 と同じ。v0.219.0 で足した形（python.output）を含むノートにだけ付ける。v0.214.0〜v0.218.x は 7 を知っているが
//      output は知らないので、7 のままでは編集できて保存で落ちる。
//   9: 形は 8 と同じ。外の AI が MCP で置いたパネルの印（mcpApp.openGate）を含むノートにだけ付ける。
//  10: 形は 9 と同じ。変数を受け渡す計算ブロック（calc.scope）を含むノートにだけ付ける。知らない版が保存すると
//      受け渡しが切れ、下の計算の結果がエラーに書き換わる。
//  11: 形は 10 と同じ。図の出どころ（mcpApp.inputSources）か描いたサーバーの版（mcpApp.serverReport）を含むノートにだけ付ける。
//      知らない版が保存すると両方の記録が消え、表が変わった印が出なくなる。
//  12: 形は 11 と同じ。書きかけの手書きの欄（ink ブロック）を含むノートにだけ付ける。知らない版は欄ごと落とす。
//      書き終えると標準の画像ブロックに替わるので、欄が無くなれば下の番号に戻る。
export type GraphiumDocument = {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
  title: string;
  pages: GraphiumPage[];
  /** ノート間リンク（派生させたノート、または本文の @ などでつないだノートへの線） */
  noteLinks?: NoteLink[];
  /** このノートの派生元ノート ID */
  derivedFromNoteId?: string;
  /** このノートの派生元ブロック ID */
  derivedFromBlockId?: string;
  /** AI エージェントによる生成メタデータ */
  generatedBy?: {
    agent: string;
    sessionId: string;
    model?: string;
    tokenUsage?: { input_tokens: number; output_tokens: number; total_tokens: number };
    /** 生成に使ったスキルの題（スキルを渡して作ったときだけ） */
    skills?: string[];
    /**
     * 保存指示を出したユーザー。Claude Code Skill 等、外部エージェント経由で
     * 書き込まれたノートで値が入る。プライバシー配慮のため email は opt-in。
     */
    user?: { username: string; email?: string };
  };
  /** スコープ別 AI チャット履歴 */
  chats?: ScopeChat[];
  /** ドキュメント来歴（編集操作の PROV-DM 記録） */
  documentProvenance?: DocumentProvenance;
  /** ドキュメントソース: "human"（既存ノート）or "ai"（Wiki ドキュメント）or "skill"（プロンプトテ��プレート） */
  source?: "human" | "ai" | "skill";
  /** AI Wiki ドキュメント���メタデータ（source === "ai" の場合のみ） */
  wikiMeta?: WikiMeta;
  /**
   * team-shared-storage への共有状態（Phase 2a）。
   * 設定されていればこのノートは shared 側にコピーが書き出されている。
   * Phase 2a ではコピーが残る運用（personal 側は消さない）。Phase 2b で
   * 移動 semantics（personal → shared 参照）に進化する。
   */
  sharedRef?: {
    /** SharedEntry.id（uuidv7） */
    id: string;
    /**
     * SharedEntry.type。ノートは "note"、Knowledge（Wiki）ページは "knowledge"、
     * 元のノートへの「変更の提案」として共有したノートは "proposal"（§25）。
     * 旧データは "note" のみ（knowledge 共有導入前に Wiki へ sharedRef が付くことはない）。
     *
     * 1 つの手元ノートが指せる封筒は 1 通だけ。提案として共有している間は
     * 通常の共有（"note"）に切り替えない（切り替えると、どちらの封筒を
     * 更新したのか分からなくなる）。
     */
    type: "note" | "knowledge" | "proposal";
    /** ISO-8601 最終共有日時 */
    sharedAt: string;
    /** 共有時の SharedEntry.hash（変更検知用） */
    hash: string;
    /** 共有時の本文 bytes の SHA-256（entry.extra.bodyHash と同じ値。本文が変わっていないかの確認用。古いノートには無い） */
    bodyHash?: string;
    /**
     * 共有した時点の、手元のノートの中身の指紋（features/sharing/shared-content.ts）。
     * 「共有したあとに変更がある」を見分けるために使う。古い版で共有したノートには無い
     */
    contentHash?: string;
  };
  /**
   * team-shared エントリを fork して作られたローカルノートの起源情報（Phase 2c）。
   * fork 元の SharedEntry は元の author 所有のままで、本ノートとは別人格として PROV で繋がる。
   */
  forkedFrom?: {
    /** fork 元 SharedEntry.id */
    sharedId: string;
    /** fork 時点の SharedEntry.hash */
    hash: string;
    /** fork 元 author の表示名 */
    authorName: string;
    /** fork 元 author の email */
    authorEmail: string;
    /** ISO-8601 fork 実行日時 */
    forkedAt: string;
  };
  /**
   * 共有テンプレートから新規作成されたノートの起源情報。
   * forkedFrom と同型（sharedId / hash）だが意味が違う: fork は「記録のコピー」で
   * 派生元の実験記録に紐づくのに対し、templateFrom は「雛形から作った新しい記録」で
   * 中身の事実は引き継いでいない。PROV 上も別扱いにしたいのでフィールドを分ける。
   */
  templateFrom?: {
    /** 元 SharedEntry.id（type: "template"）。共有テンプレート由来のときだけ入る */
    sharedId?: string;
    /** 使用時点の SharedEntry.hash（sharedId と対） */
    hash?: string;
    /** 個人テンプレート由来のとき、その id（user-template-store の UserTemplateRecord.id） */
    userTemplateId?: string;
    /** 組み込みテンプレート由来のとき、その id（TemplateDef.id。"plan" / "experiment"） */
    officialTemplateId?: string;
    /** 元テンプレートの表示名（extra.title） */
    title: string;
    /** ISO-8601 テンプレート適用日時 */
    usedAt: string;
  };
  /** Skill メタデータ（source === "skill" の場合のみ） */
  skillMeta?: SkillMeta;
  /**
   * 本文レイアウト: true でエディタの読みやすい幅制限（中央カラム）を解除し
   * 画面幅いっぱいに表示する（Notion の Full width 相当）。未設定/false は固定幅。
   */
  fullWidth?: boolean;
  /**
   * 本文レイアウト: "a4" で本文の幅を 170mm（A4 の紙で左右 20mm）に固定し、机の上の用紙として見せる
   * （features/paper-mode）。改ページはしない。fullWidth とは排他（どちらか一方だけ）。
   * 未設定は通常の表示。値を知らない古い版は項目ごと落とすだけで、通常の表示に戻る。
   */
  paperSize?: PaperSize;
  /** 外部 URL から生成した場合の元 URL */
  sourceUrl?: string;
  /** 外部 URL 取得日時（ISO 8601） */
  sourceFetchedAt?: string;
  /** 外部 URL のページタイトル（fetch 時点） */
  sourceTitle?: string;
  /**
   * 外部 URL の原語原文（Reader 抽出のプレーンテキスト、LLM 加工前）を永続保存した
   * メディア ID（B-persist）。取り込み/翻訳時に StorageProvider.saveMediaText で保存し、
   * cited-document-context がノート内参照 grounding 時に loadMediaText で読む。
   * 未設定の旧 URL ノートは B-runtime（loadUrlText の都度 Reader 取得）にフォールバックする。
   * additive optional のため旧データは従来通り動く。
   */
  sourceTextFileId?: string;
  /** PDF から生成した場合の元 PDF（メディアインデックス上の fileId） */
  sourcePdfFileId?: string;
  /** PDF から生成した場合の表示用ファイル名 */
  sourcePdfName?: string;
  /**
   * ドキュメント素材（.docx 等）から生成した場合の元素材（メディアインデックス上の fileId）。
   * 「素材ライブラリ」経由の取り込みで親 .docx と派生ノートを PROV-DM 的に紐付ける。
   * PDF と用途は同じだが、メディアタイプが異なるためフィールドを分けている。
   */
  sourceDocumentFileId?: string;
  /** ドキュメント素材から生成した場合の表示用ファイル名 */
  sourceDocumentName?: string;
  /**
   * このノートが本文中で @ 引用したドキュメント素材（PDF / docx 等）の fileId 配列。
   * メディアインデックス（MediaIndexEntry.fileId）を指す。Cmd-K / チャットの AI が
   * 引用素材の中身（全文＋ハイライトメモ）を読むための参照。
   * 引用先がノートでなく「素材そのもの」である点が noteLinks / sourcePdfFileId と異なる。
   * additive optional のため旧データは従来通り動く。
   */
  citedAssetFileIds?: string[];
  /**
   * ユーザーが手で付ける「文脈ラベル」（例: "研究室" / "MCP研究" / "哲学"）。
   * ノート単位の自由な分類軸で、PROV ブロックラベル（procedure/material/…）や
   * wikiMeta.theme（Synthesis 専用 lens）とは別物・非流用。1 ノートに複数の文脈を
   * 持てる（跨ぎノートを表現するため配列）。付与 UX は「1 個ずつ足せる」を基本にする。
   * 一覧の絞り込み・整理に使い、将来は「この文脈だけに絞った AI コンテキスト利用」の
   * seed になる。additive optional のため旧データは従来通り動く。
   */
  noteContexts?: string[];
  /**
   * ノートの種類（v0.154〜）。"plan" は計画ノート（表の行が工程ノートになり、工程グラフ・
   * 計画の PROV 書き出しの起点になる）、"note" はそれ以外。アプリが作るノートは必ず持つ。
   * 無い（それより前に保存された・アプリの外で作られた）ノートは、旧予約フォルダ「計画」に
   * 入っているかで読み替える（note-context/reserved-folders.ts の resolveNoteKind）。
   * 読み込み時に読み替えた値で埋まり、次に保存されたときに書き込まれる。
   * 置き場（noteContexts）とは別軸。フォルダを動かしても種類は変わらない。
   */
  kind?: "plan" | "note";
  /**
   * 計画ノートへの所属関係（external-source-extraction-prompt.md §6, Phase 5a）。
   * 1 つの論文が複数 procedure を含む場合に、論文単位の計画ノート（navigation note）と
   * 実施ノート（PROV を持つ）を分けて出力する。実施ノートにこのフィールドを付け、
   * 計画ノートに逆参照できるようにする。derivedFromNoteId とは別軸（所属 vs 派生）。
   * 注意: ここでの「計画ノート」は、予約フォルダ「計画」（noteContexts、
   * `src/features/note-context/reserved-folders.ts`）が定義する「計画ノート」とは
   * 別概念。前者は論文抽出パイプラインが出力する構造、後者はユーザーが手で作る
   * 工程の親フォルダ。現時点では独立（将来統合の可能性はある）。
   */
  partOfPlanNoteId?: string;
  /**
   * 投入口（`features/intake`）で取り込んだ元ファイルの情報。
   * 同じファイルを入れ直したときにノートを増やさない判定（note-dedupe）に使う。
   * 手で作ったノート・投入口以外の経路で作ったノートには無い。
   */
  importSource?: {
    /** 取り込み時の相対パス（vault ドロップ時。単体ファイルはファイル名のみ） */
    path: string;
    /** 取り込んだファイルの中身の SHA-256（"sha256:<hex>" 形式。computeBlobHash と同じ） */
    contentHash: string;
    /** 取り込み日時（ISO 8601） */
    importedAt: string;
  };
  /**
   * 資料の日付（v0.155〜）。そのノートが記録している資料がいつのものか
   * （論文の出版日・ブログの公開日・議事録の日付など）。分かっている桁までを
   * "YYYY" / "YYYY-MM" / "YYYY-MM-DD" で持つ（日を知らないのに -01 で埋めない）。
   * createdAt（Graphium で作った日時）とは別物で、こちらを書き換えても作成日時は変わらない。
   * 付けるのはノートの題の下のチップか、MCP の create_note / set_source_date。
   * 読み書きの検査は lib/source-date.ts。additive optional のため旧データは従来通り動く。
   */
  sourceDate?: string;
  /**
   * 資料の日付の種類（v0.155〜）。"published"（出版・公開）/ "presented"（発表）/
   * "recorded"（記録した日。議事録・実験の日など）/ "other"。無ければ「種類は分からない」。
   * sourceDate が無いときは持たない。時点で切った評価で日付の意味を区別するための余地。
   */
  sourceDateKind?: "published" | "presented" | "recorded" | "other";
  createdAt: string;
  modifiedAt: string;
};

export type GraphiumPage = {
  id: string;
  title: string;
  blocks: any[];
  /**
   * ブロックラベル（heading 用 = procedure / plan / result / free.* のみ）。
   * v5 以降、material / tool / attribute / output は本文の文字の書式（inlineMaterial 等）に移行した。
   */
  labels: Record<string, string>;
  /** PROV 層リンク（DAG 制約） */
  provLinks: BlockLink[];
  /** 知識層リンク（循環 OK） */
  knowledgeLinks: BlockLink[];
  /** @deprecated v1 互換: 旧 links フィールド。読み込み時に provLinks/knowledgeLinks に変換する */
  links?: any[];
  /**
   * テーブル注釈（2026-08 で導入）: テーブルブロック ID → 注釈。
   *
   * テーブルの名前（キャプション）と、列に付いたはたらき（日時の自動記入・
   * 行からのノート参照）を持つ。テーブル本体は標準 table ブロックのままで、
   * セルは文字列なので Markdown 書き出しでそのまま残る。mediaInlineLabels と
   * 同じ「独立アノテーション層」方式（blockId → 値）。
   *
   * 旧 indexTables / logTables はこのフィールドに統合され、読み込み時に変換される
   * （features/table-meta/migration.ts）。保存は新形式のみ。
   * optional なので、未設定の既存ノートはマイグレーション不要で読み込める。
   */
  tableMeta?: Record<string, TableMeta>;
  /**
   * @deprecated tableMeta に統合（列の note-link ふるまい + noteLinks）。
   * 読み込み時に変換されるため、新規保存では書き出さない。旧ビルドとの読み分けの
   * ために型としては残している。
   */
  indexTables?: Record<string, Record<string, string>>;
  /**
   * @deprecated tableMeta に統合（列の datetime-auto ふるまい + caption）。
   * 読み込み時に変換されるため、新規保存では書き出さない。旧ビルドとの読み分けの
   * ために型としては残している。
   */
  logTables?: Record<string, Record<string, unknown>>;
  /**
   * インラインハイライト（古い形式。エディタは書かない）。
   * 印（material / tool / attribute / output）は本文の文字の書式（inlineMaterial 等。値は entityId）に持つ。
   * この欄は古いファイルのために型に残し、ノートの複製が、あれば写すだけ。
   */
  highlights?: InlineHighlight[];
  /**
   * メディアブロックのインラインラベル（Phase D-3-β, 2026-04-30 で導入）。
   *
   * 画像・動画・音声・PDF・ファイルブロックは BlockNote の inline style を持てないため、
   * 同等の UX（フローティングメニュー）でラベル付けする経路として、blockId → ラベル
   * の対応を**サイドストア**として保存する。
   *
   * 設計メモ（docs/internal/provenance-layer-design.md §8.6）では block.props 直接保存
   * を理想形としているが、BlockNote 標準ブロック (image/video/audio/file) のスキーマ
   * 拡張は影響範囲が大きいため、本実装ではサイドストア方式を採用している。UX は
   * テキストハイライトと完全に一致する。
   */
  mediaInlineLabels?: Record<string, MediaInlineLabel>;
  /**
   * ブロックの配置揃え（左 / 中央 / 右）。2026-06 で導入。
   *
   * BlockNote の `textAlignment` プロパティを持たないブロック（table / audio /
   * file）の配置をサイドストアとして保存する。段落・見出し・画像・動画・Callout
   * は標準の `textAlignment` プロパティで保存されるため、ここには含めない。
   * mediaInlineLabels と同じ「独立アノテーション層」方式（blockId → 値）。
   * optional なので、未設定の既存ノートはマイグレーション不要で読み込める。
   */
  blockAlignments?: Record<string, "left" | "center" | "right">;
  /**
   * 画像ブロックから端末内 OCR で読み取ったテキスト（2026-07 で導入）。
   *
   * 標準の image ブロックは content="none" かつスキーマ拡張の影響範囲が大きいため、
   * mediaInlineLabels と同じ「独立アノテーション層」方式（blockId → 値）で保存する。
   * これにより、貼り方（/image・ペースト・ドラッグ&ドロップ・素材ギャラリー）を問わず
   * どの画像でも後から文字を読めて、専用ブロックに貼り直す必要がない。
   * optional なので、未設定の既存ノートはマイグレーション不要で読み込める。
   */
  mediaOcr?: Record<string, MediaOcrEntry>;
  /**
   * 「メモの引用」ブロックと元のメモの紐づけ（blockId → 値）。
   *
   * 本文は BlockNote 標準の quote ブロックのまま（新しいブロック型は作らない）。どの quote が
   * どのメモの写しかは、mediaOcr と同じ「独立アノテーション層」方式でここに置く。
   * 旧版で開いて保存すると、この項目は黙って消える（本文の引用は残り、紐づけだけ失う）。
   * optional なので、未設定の既存ノートはマイグレーション不要で読み込める。
   */
  memoQuotes?: Record<string, MemoQuoteRef>;
  /**
   * 画像ブロックの上に描いた注釈（文字・矢印・四角・円。blockId → 値）。
   *
   * mediaOcr / memoQuotes と同じ「独立アノテーション層」方式（blockId → 値）。座標は画像の
   * 表示枠に対する 0〜1 の比率。旧版で開いて保存すると、この項目は黙って消える（画像は残る）。
   * optional なので、未設定の既存ノートはマイグレーション不要で読み込める。
   */
  imageAnnotations?: Record<string, ImageAnnotation[]>;
  derivedFromPageId?: string;
  derivedFromBlockId?: string;
};

/**
 * quote ブロックと元のメモの紐づけ（GraphiumPage.memoQuotes の値）。
 * 紐づけを外すときは blockId のエントリごと消す（本文は残る）。
 */
export type MemoQuoteRef = {
  /** 元のメモ（CaptureEntry.id） */
  captureId: string;
  /** 引用した日時（ISO）。「本文に反映」で更新する */
  quotedAt: string;
  /** 引用した時点のメモ本文。元のメモが変わったかの判定に使う（現在のメモ本文と比べる） */
  quotedText: string;
};

/**
 * メディアブロック用インラインラベル（Phase D-3-β）。
 *
 * - blockId: image / video / audio / file / pdf ブロックの ID
 * - label: コアラベル（material / tool / attribute / output）
 * - entityId: PROV Entity 同一性キー（テキストハイライトと共通の名前空間）
 */
export type MediaInlineLabel = {
  label: "material" | "tool" | "attribute" | "output";
  entityId: string;
};

/**
 * 画像ブロックの OCR 結果（端末内で抽出。Tesseract.js、またはデスクトップ版の PP-OCRv6 small）。
 *
 * - text: 抽出したテキスト本体。ノート横断検索の対象になる（index-file.ts が回収）
 * - confidence: 信頼度（0-100）
 * - lang: 認識に使った言語（"jpn+eng" 等）。PP-OCRv6 small では使わないが、依頼した言語として残す
 * - engine: 読んだエンジン（"tesseract" / "pp-ocrv6-small"）。任意。無ければ（過去のデータ）Tesseract
 * - extractedAt: 抽出日時（ISO 文字列）。画像を差し替えたときの古さ判断に使う
 * - altText / altEngine: 検索用の別の読み（macOS の Vision = "apple-vision"）。任意。
 *   手書きの文など text（PP-OCR）が苦手な箇所を、探すときだけ補う。表示・コピー・書き出し・
 *   AI への本文には使わない（表示する文字は text だけ）。無い既存データはそのまま読める
 */
export type MediaOcrEntry = {
  text: string;
  confidence: number;
  lang: string;
  extractedAt: string;
  engine?: string;
  altText?: string;
  altEngine?: string;
};

/**
 * インライン referent ハイライト（Phase C, v5）。
 *
 * material / tool / attribute / output を「ブロック内のテキスト範囲」として記録する。
 * 同一 entityId を持つ複数ハイライトは同じ PROV Entity を指す（参照重複の集約）。
 *
 * - blockId: ハイライトが属するブロックの ID（ブロック跨ぎ禁止）
 * - text: 参照テキストのスナップショット（ブロック編集で from/to がずれた場合の復旧手がかり）
 * - from / to: ブロック content 内の文字オフセット（先頭からの 0-indexed）
 * - label: コアラベル（material / tool / attribute / output のいずれか）
 * - entityId: PROV Entity 同一性キー（同じ referent を指す複数ハイライトは同じ id を共有）
 */
export type InlineHighlight = {
  id: string;
  blockId: string;
  from: number;
  to: number;
  label: "material" | "tool" | "attribute" | "output";
  entityId: string;
  text: string;
};

/**
 * 列に付くふるまい（2026-08 で導入）。値の型（バリデーション）ではなく
 * 「その列で何が起きるか」を表す。
 *
 * - datetime-auto: 行が増えたら空セルに現在日時が入る（旧・記録テーブルの実体）
 * - note-link: 行の値からノートを作成・参照できる（旧・インデックステーブルの実体）
 * - planned-input: 計画ノートの工程表で「この行の入力元になる予定の工程」を行名で書く列
 *   （複数は「、」区切り）。予定の線（計画）の実体。実績の線は工程ノート側の cross-note 参照
 * - protected: 列の保護（2026-10 追加）。既存の行のセルの中身・見出しの書き換え・列の削除を
 *   編集で止める。編集の印であって値の検証ではなく、外せば編集できる（強制ではない）
 * - select: 決まった選択肢から選んで入れる列（2026-12 追加）。一覧は TableMeta.choices。
 *   入力の手助けで、値は縛らない（一覧に無い値も書ける。セルはただの文字のまま）
 *
 * テーブルの種類を減らすために統合したのに列の種類が乱立すると同じ問題が列レベルで
 * 再演されるため、最小セットから始める。number / text のような「値の型」は必要が
 * 立証されてから足す（追加は additive なので後から安全にできる）。
 */
export type ColumnType = "datetime-auto" | "note-link" | "planned-input" | "protected" | "select";

/**
 * テーブル注釈（2026-08 で導入）。
 *
 * 「テーブルの種類」（記録テーブル / インデックステーブル）ではなく
 * 「列の種類」で表現するための注釈層。2 つの種類の実体はどちらも 1 列目の
 * ふるまいだったため、列へ注釈する形に一般化した。
 *
 * - caption: テーブルの名前。チャートの参照名・表示に使う。空なら非表示
 * - columns: 列名 → その列に付いたはたらきの集合。指定の無い列は素のテキスト。
 *   キーは列名（ヘッダ行のセル文字列）で、チャートの列参照（xColumn / yColumn）と
 *   同じ判断に揃えている。ただし現時点でふるまいを適用する位置は先頭列に固定
 *   しているため、列名を変えても既存テーブルのふるまいは止まらない。値が配列なのは
 *   1 列に複数のはたらきが同居しうるため（日時が自動で入る列の行から詳細ノートを作る等）
 * - noteLinks: note-link 列の行の値 → ノートファイル ID（旧 indexTables の実体）
 * - source: 外部データから取り込んで作られた表の出所（2026-08 追加、任意）
 * - edgeLabels: 計画ノートの工程グラフで、工程の組に利用者が付けた線の名前（2026-10 追加、任意）。
 *   受け取る側の行がある表に持つ。キーは 受け取る側の行名 → 渡す側の行名 → 名前。
 *   行名は正規化（trim・先頭 "@" を除く・小文字）したもの。「入力元」列と同じく行名で引くので、
 *   行名を変えると外れる。予定の線にも実績の線にも、同じ組なら同じ名前が乗る。PROV には出さない
 */
export type TableMeta = {
  caption?: string;
  columns?: Record<string, ColumnType[]>;
  noteLinks?: Record<string, string>;
  source?: TableSource;
  edgeLabels?: Record<string, Record<string, string>>;
  /** select 列の選択肢（列名 → 並び順どおりの一覧。2026-12 追加、任意） */
  choices?: Record<string, string[]>;
};

/**
 * 取り込み元の記録（2026-08 で導入）。
 *
 * 装置が吐く .txt / .dat / .csv から作った表に付く。表の中身は素の Markdown 表の
 * ままにして、「どのファイルの何行目を、どう区切って読んだか」だけをこの注釈層に持つ。
 *
 * ここを残すのは、来歴が主題のプロダクトで変換パラメータを捨てると
 * 「この数字はどの生データから来たのか」が二度と辿れなくなるため。同じ設定で
 * 読み直せること自体が再現性であり、前置きの測定条件（meta）は表の中身と同じくらい
 * 実験ノートの本体でもある。
 *
 * - fileName: 取り込んだファイル名（素材として登録していなくても残る）
 * - fileId: 素材として登録した場合の media index の fileId
 * - importedAt: 取り込み時刻（ISO 8601）
 * - options: 行範囲・区切り文字などの取り込み設定。再取り込みにそのまま使える
 * - meta: 前置きから拾った測定条件（`# Device Model: X` などの key: value）
 */
export type TableSource = {
  kind: "delimited-file";
  fileName: string;
  fileId?: string;
  importedAt: string;
  options: {
    headerRow: number;
    endRow: number;
    delimiter: "comma" | "tab" | "space" | "custom";
    customDelimiter?: string;
    collapseConsecutive: boolean;
    /** "record" なら headerRow / endRow はセル内改行をまたいで数える。無ければ物理行 */
    lineUnit?: "record";
    /** 終了行がデータの末尾だった（リンクしたファイルの取り込み直しは、いまの末尾まで伸ばす） */
    toEnd?: boolean;
  };
  meta?: { key: string; value: string }[];
  /**
   * 絞り込み（列と行を選んで取り出した小さな表）の来歴。任意なので既存のノートには影響しない。
   * あるとき fileName / fileId は取り出した結果（写し）を指し、元のファイルは derivation 側が持つ
   */
  derivation?: TableDerivation;
  /**
   * リンクした素材（データの置き場のファイル）から絞り込みなしで取り込んだときの、取り込んだ時点の
   * 元ファイルの大きさ・更新日時。次に見たとき変わっていれば「元データが変わっています」と出す。
   * 絞り込んだ表は derivation.fromSize / fromMtimeMs に持つ。任意なので既存のノートには影響しない
   */
  linkedStat?: { size: number; mtimeMs: number };
};

export type ExtractOperator = "eq" | "ne" | "contains" | "gt" | "ge" | "lt" | "le" | "notEmpty";

/** 絞り込みの 1 つの条件。value が空（notEmpty 以外）の条件は「書きかけ」として無視される */
export type ExtractCondition = { column: string; op: ExtractOperator; value?: string };

/**
 * 絞り込みの来歴。表の上の「条件の 1 行」と、条件を復元して取り込み画面を開き直すのに使う。
 * 保存される形（TableSource）の一部なのでこちらに定義を置く
 * （data-extract/types.ts からは re-export する）
 */
export type TableDerivation = {
  kind: "filter";
  fromFileId?: string;
  fromFileName: string;
  /** 元のファイルをどう読んだか（行範囲・区切り）。開き直すとき、元の画面を同じ読み方で開くのに使う。古い記録には無い */
  fromOptions?: TableSource["options"];
  /** 元がリンクした素材のとき、取り込んだ時点の元ファイルの大きさ（バイト）。元データの変化を知らせるのに使う */
  fromSize?: number;
  /** 元がリンクした素材のとき、取り込んだ時点の元ファイルの更新日時（ミリ秒） */
  fromMtimeMs?: number;
  columns: string[];
  /** 元の列の数。columns と同じなら「全列」なので、条件の 1 行に列の句を出さない。古い記録には無い */
  sourceColumns?: number;
  conditions: ExtractCondition[];
  sourceRows: number;
  resultRows: number;
  createdAt: string;
};
