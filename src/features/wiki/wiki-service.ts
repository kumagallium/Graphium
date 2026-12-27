// Wiki サービス（フロントエンド側）
// Ingest フロー・Wiki ドキュメント構築・Embedding 保存のオーケストレーション

import type { WikiIndexForQuery } from "./retriever";
import { inlineTokens } from "../../lib/inline-tokens";
import { boundedStarts, linearRegExp, type StartFinder } from "../../lib/linear-scan";
import { isTopicType, lowestEpistemicStatus, type ClaimLevel, type ClaimRole, type EpistemicStatus, type FrameValue, type GraphiumDocument, type StatementForm, type TopicType, type WikiKind, type WikiMeta, type WikiMetaSummary } from "../../lib/document-types";
import type { ClaimSnapshot } from "../../server/services/wiki-types";
import { embeddingStore } from "../../lib/embedding-store";
import { extractWikiSections, flattenColumns } from "./section-extract";
import { DISAGREEMENT_HEADING_RE, isReferencesHeading } from "./section-headings";
import { collectReferenceTargets } from "./repair-raw-citations";
import type { IngesterOutput } from "../../server/services/wiki-ingester";
import { mergeFrame } from "./merge-frame";
import { truncateConversationForAnswerRewrite, answerRewritePreservesCitations } from "../../server/services/wiki-topic-writer";
import { summarizeNoteProv } from "../prov-extractor";
import { buildConversationIngestInput, buildDocxIngestInput, buildPdfIngestInput, buildUrlIngestInput, outputLanguageHint } from "./source-ingest-input";
import { getEmbeddingModel, getDefaultLLMModel, getEmbeddingLLMModel, getSelectedModel, getStandardLLMModel, getStandardModelName, getPreciseLLMModel, getPreciseModelName, getLLMModels, loadSettings, type AsterismSettings } from "../settings/store";
import { applyAsterismDefaults } from "./asterism-link";
import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { TOPIC_TYPER_BATCH_SIZE } from "../../server/services/wiki-topic-writer";
import type { ClaimLinkClaimRef, ClaimLinkTopicRef, ClaimTopicLinkAnswer } from "../../server/services/wiki-claim-topic-linker";
import { aiErrorFromResponse, notifyEmbeddingFailure } from "../../lib/ai-error";
import { fetchPdfUrl, isPdfUrlError } from "../../lib/pdf-url";
import { urlFetchErrorMessage } from "./url-fetch-error";
import { isAbortError } from "../../lib/abort-error";
import { embedTexts } from "../embedding/client";
import { CodedError } from "../../lib/ai-error-codes";
import { t } from "../../i18n";
import { toGenerationLanguage, type GenerationLanguage } from "../../lib/language";
import { attachSourceCheck } from "../source-check/attach";
import { inlineContentToText, tableContentToText } from "../markdown-export/inline-text";
import { mathBlockToMarkdown, stashMath, type MathStash } from "../math/markdown-math";
import { fencedCode } from "../../lib/code-fence";
import { unescapeScriptTagText } from "../../lib/script-styles";
import { parseClosedHeadingLine } from "../../lib/markdown-heading-line";
import { isBlankText } from "../../lib/blank-text";
import type { ReconcileInput, ReconcileOutput } from "./reconcile-types";

import type { GraphiumIndex } from "../navigation";
import { extractDocxText } from "../../lib/docx-text";
import { buildTopicMentionLinks, findTopicMentions } from "./topic-mention-links";
import type { OrganizePayload, OrganizeStep } from "./topic-organize";
import {
  SOURCE_CITATION_RE,
  UNVERIFIED_PASSAGE_NOTE,
  formatSourceCitation,
  parseSourceCitations,
  passageAppearsIn,
  closeWrappedCitations,
  unwrapPassage,
  splitPassage,
} from "../../lib/source-citations";

/**
 * サーバー API の URL ベース（Tauri: http://127.0.0.1:3001/api/wiki, Web: /api/wiki, iPad: /api/wiki）。
 * 呼ぶたびに組み立てる。読み込み時に固定すると、iPad で中核を登録する前の宛先（sidecar）が残る
 */
const apiWiki = () => `${apiBase()}/wiki`;

/**
 * GraphiumIndex から NoteIndex を構築する（インライン引用リンク解決用）
 */
export function buildNoteIndex(index: GraphiumIndex | null | undefined): NoteIndex {
  if (!index?.notes) return [];
  return index.notes.map((n) => ({
    id: n.noteId,
    title: n.title,
    isWiki: n.source === "ai",
    ...(n.wikiKind ? { kind: n.wikiKind } : {}),
  }));
}

/**
 * トピックのページに、本文に出てくる別のトピックの題へのリンク記録（via: "title-mention"）を作る。
 * 組み立てるページがトピックで noteIndex が渡されているときだけ。自分自身は題が同じ候補を除く。
 */
function buildTitleMentionLinks(
  kind: string,
  stripped: string,
  blocks: any[],
  title: string,
  noteIndex?: NoteIndex,
): any[] {
  if (kind !== "topic" || !noteIndex) return [];
  const candidates = noteIndex.filter((n) => n.kind === "topic").map((n) => ({ id: n.id, title: n.title }));
  const ids = findTopicMentions(stripped, "", candidates, { selfTitle: title });
  return buildTopicMentionLinks(blocks, ids, candidates);
}

/**
 * Web モード用: X-LLM-API-Key ヘッダーを含む共通ヘッダー。
 *
 * resolveModelConfig (server) はヘッダーを最優先するため、別モデルを使いたい工程では
 * モード別に適切な認証情報を送る必要がある。モード名は wikiBodyModel と揃えてあり、
 * mode 引数だけを渡す呼び出し（呼び出し元が model 名を渡さない工程）はこの 2 関数が
 * 常にペアで同じモデルを解決する。
 * - "light":     デフォルトモデル（点検・トピックの統合・トピックの振り分け・重複判定）
 * - "standard":  標準の処理（ingest / rewrite / cross-update / トピックの改訂）。未設定なら default
 * - "precise":   精密な処理（atomize / transfer 判定 / relift）。未設定なら standard → default
 * - "embedding": Embedding 用モデル（未設定なら default）
 *
 * 呼び出し元が model 名を明示する工程（mergeTopicBodies など）は、この 2 関数を
 * mode 引数だけで直接呼んではいけない — mode の既定モデルと明示した名前がずれ、
 * ヘッダーと body.model が別モデルを指してしまう。その場合は下の wikiModelRequest
 * （name を受けてヘッダーと body を一緒に作る）を使うこと。
 */
/**
 * body.model を解決する。Tauri モードではヘッダー経由のモデル指定が無いため、
 * これを送らないとサーバー側 resolveModelConfig が `models[0]` にフォールバックする
 * （Web モードはヘッダー優先のため body.model は無視されるが、付けても害は無い）。
 *
 * body.model はモデルの表示名（設定で選ぶ名前）で、サーバーは表示名で登録モデルを引く。
 * API の応答が返す `model` はモデル ID（generatedBy.model に記録するラベル）なので、
 * 次の呼び出しの body.model に回してはいけない — 表示名とモデル ID が違うモデルでは
 * サーバーが引けず「モデル未登録」（NO_MODEL_REGISTERED）で断る。
 *
 * モデルは難しさ別の 3 段（設定 → AI → モデルの割り当て）から選ぶ:
 * - "light":     デフォルトモデル（点検・トピックの統合・トピックの振り分け・洞察の重複判定）
 * - "standard":  標準の処理（ナレッジ化 / 関連ページの更新 / トピックの改訂・見取り図・
 *                本文統合・種類付与）。未設定時はデフォルト
 * - "precise":   精密な処理（洞察の発見・移し替え判定）。未設定時は標準 → デフォルト
 * - "embedding": Embedding 用途は body.embedding_model を別途使うので空
 */
type WikiModelMode = "light" | "standard" | "precise";

function wikiBodyModel(mode: WikiModelMode | "embedding" = "standard"): { model?: string } {
  if (mode === "embedding") return {};
  const name =
    mode === "light" ? getSelectedModel()
    : mode === "precise" ? getPreciseModelName()
    : getStandardModelName();
  return name ? { model: name } : {};
}

function wikiHeaders(mode: WikiModelMode | "embedding" = "standard"): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (!isTauri()) {
    const model =
      mode === "light" ? getDefaultLLMModel()
      : mode === "precise" ? getPreciseLLMModel()
      : mode === "embedding" ? getEmbeddingLLMModel()
      : getStandardLLMModel();
    if (model) {
      h["X-LLM-API-Key"] = toAsciiJson({
        provider: model.provider,
        modelId: model.modelId,
        apiKey: model.apiKey,
        apiBase: model.apiBase,
        name: model.name,
        rate: model.rate,
      });
    }
  }
  return h;
}

/**
 * ヘッダー（Web 版の X-LLM-API-Key）と body.model を、同じモデルから一緒に作る。
 *
 * 呼び出し元が name（body に載せるモデルの表示名）を渡したとき: body にその名前を
 * そのまま載せ、Web 版のヘッダーはその名前で登録済みモデルを引いた結果にする —
 * 見つからなければヘッダーを載せない（サーバーが body.model の名前で「モデル未登録」
 * を返す。1 で決めた規則と同じで、別モデルへ黙って回さない）。
 * name が無いとき（呼び出し元が model を渡さない・空文字）は、今までどおり
 * mode ごとの既定（wikiHeaders/wikiBodyModel と同じ解決順）を使う。
 * これで、名前を渡す関数でヘッダーと body が別モデルを指す食い違いが起きない。
 */
function wikiModelRequest(
  mode: WikiModelMode = "standard",
  name?: string,
): { headers: Record<string, string>; body: { model?: string } } {
  if (!name) return { headers: wikiHeaders(mode), body: wikiBodyModel(mode) };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!isTauri()) {
    const found = getLLMModels().find((m) => m.name === name);
    if (found) {
      headers["X-LLM-API-Key"] = toAsciiJson({
        provider: found.provider,
        modelId: found.modelId,
        apiKey: found.apiKey,
        apiBase: found.apiBase,
        name: found.name,
        rate: found.rate,
      });
    }
    // 見つからないときはヘッダーを載せない — サーバーが body.model の名前で断る
  }
  return { headers, body: { model: name } };
}

type ExistingWikiInfo = {
  id: string;
  title: string;
  kind: WikiKind;
};

type IngestResult = {
  wikis: IngesterOutput[];
  tokenUsage: { input_tokens: number; output_tokens: number; total_tokens: number };
  model: string | null;
  /** 原文に逐語で見つからず破棄した frame 項目の数（/ingest 応答のまま。無ければ 0 扱い） */
  droppedFrames?: number;
  /** 入力の上限に収まらず、統合の候補として AI に見せなかった既存の知見の数（無ければ 0 扱い） */
  omittedExistingClaims?: number;
};

/**
 * ノートから Wiki を生成する（サーバー API 呼び出し）
 */
export async function ingestNote(
  noteId: string,
  doc: GraphiumDocument,
  existingWikis: ExistingWikiInfo[],
  language: string,
  /** 使用するモデル名（省略時はサーバーデフォルト） */
  model?: string,
  /** Ingest 時に適用する Skill（プロンプトテンプレート） */
  skills?: { title: string; prompt: string }[],
  /** 保存済み Knowledge Schema。Voice/Skill とは独立して送る。 */
  knowledgeSchema?: string,
  /** 中断シグナル。fetch を切るとサーバー側の LLM 呼び出しも止まる */
  signal?: AbortSignal,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。features.claims が OFF のとき
   *  呼び出し側が false を渡す。false のときは /api/wiki/ingest を呼ばず、
   *  知見 0 件の結果を返す（トピック段は呼び出し側で資料本文から別途走らせる）。
   *  true でも本文が空のノートは呼ばない（下の分岐を参照）。 */
  extractClaims: boolean = true,
): Promise<IngestResult> {
  const noteContent = extractPlainTextFromDoc(doc);

  // 本文が空か空白だけのノートも /api/wiki/ingest を呼ばず、知見 0 件で返す。
  // 空のまま送るとサーバーが 400（"noteContent is required"）で断り、その英語の文言が
  // そのままトーストに出ていた（空白だけだとサーバーを通り、中身の無い本文で LLM を呼んでいた）。
  // 知見 0 件・本文なしは呼び出し側（processIngestQueue）が「内容不足」にするので、
  // 知見の ON/OFF で結果が揃う。
  if (!extractClaims || isBlankText(noteContent)) {
    return { wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null };
  }

  // 提案 v4 Phase 2.2: ノートの PROV 構造をプロンプトに流すための要約。
  // ラベル不十分なノートでも部分情報を返すので、常に呼んで構わない。
  // Wiki ノート（source: "ai"）は再帰呼び出しなので PROV 構造を持たないが、
  // summarizeNoteProv は activities=[] / results=[] を返すだけで安全に動く。
  const provSummary = summarizeNoteProv(doc, { noteId });

  // ヘッダーと body.model を同じモデルから作る（#1082 と同じ形。呼び出し元が model を
  // 渡すのに、ヘッダーだけ既定モデルのままだと Web 版で別モデルへ黙って回ってしまう）
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      noteId,
      noteContent,
      noteTitle: doc.title,
      existingWikiTitles: existingWikis,
      language,
      provSummary,
      ...modelBody,
      ...(skills && skills.length > 0 ? { skills } : {}),
      ...(knowledgeSchema ? { knowledgeSchema } : {}),
    }),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  return res.json();
}

/** 判断・規則の構造補完（POST /api/wiki/frames）の request。契約は handoff §5.4 */
export type FrameBackfillRequest = {
  sources: { id: string; title: string; content: string }[];
  claims: {
    id: string;
    title: string;
    body: string;
    claimRole?: ClaimRole[];
    level?: ClaimLevel;
    epistemicStatus?: EpistemicStatus;
    siblingTitles: { title: string; id: string }[];
  }[];
  language?: string;
};

export type FrameBackfillResponse = {
  frames: {
    id: string;
    statementForm?: StatementForm;
    decisionFrame?: { triggerTitles: string[]; action: string; rationale: string | null; rationaleRuleTitles?: string[] };
    ruleFrame?: { conditions: FrameValue[]; consequences: FrameValue[]; mechanism?: string };
    observationFrame?: { featureOfInterest?: string; conditions?: FrameValue[]; results: FrameValue[] };
  }[];
  /** 原文に逐語で見つからず破棄した frame 項目の数 */
  droppedFrames: number;
  /** サーバーが文字数上限で切り詰めた出典 id */
  truncatedSources: string[];
  tokenUsage?: unknown;
  model?: string;
};

/** 既存の知見に判断・規則の構造（frame）を補完させる（サーバー API 呼び出し） */
export async function backfillFrames(
  request: FrameBackfillRequest,
  /** 使用するモデル名（省略時はサーバーデフォルト） */
  model?: string,
  signal?: AbortSignal,
): Promise<FrameBackfillResponse> {
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  const res = await fetch(`${apiWiki()}/frames`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...request, ...modelBody }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw await aiErrorFromResponse(res, `Frame backfill failed (${res.status})`);
  }
  return res.json();
}

/**
 * Ingester 出力から frame 群（statementForm / decisionFrame / ruleFrame / observationFrame）を
 * WikiMeta 用に転記する。claim 以外は空。title → id の解決はここでは行わない
 * （triggerClaimIds / rationaleRuleIds は空で置き、保存ループの 2 パス目で埋める）。
 */
export function frameFieldsFromIngest(
  ingesterOutput: IngesterOutput,
): Pick<WikiMeta, "statementForm" | "decisionFrame" | "ruleFrame" | "observationFrame"> {
  if (ingesterOutput.kind !== "claim") return {};
  const d = ingesterOutput.decisionFrame;
  const r = ingesterOutput.ruleFrame;
  const o = ingesterOutput.observationFrame;
  return {
    statementForm: ingesterOutput.statementForm,
    decisionFrame: d
      ? {
          triggerClaimIds: [],
          action: d.action,
          rationale: d.rationale,
          rationaleRuleIds: [],
          reviewState: "extracted",
        }
      : undefined,
    ruleFrame: r
      ? { conditions: r.conditions, consequences: r.consequences, mechanism: r.mechanism, reviewState: "extracted" }
      : undefined,
    observationFrame: o
      ? {
          featureOfInterest: o.featureOfInterest,
          ...(o.conditions?.length ? { conditions: o.conditions } : {}),
          results: o.results,
          reviewState: "extracted",
        }
      : undefined,
  };
}

/** 知見の本文の引用の解決先にする資料。主の資料は References と同じ題で出す */
function citationSources(sourceNoteId: string, sourceNoteTitle: string | undefined, extra: CitableSource[]): CitableSource[] {
  const title = sourceNoteTitle ?? sourceNoteId;
  return [
    { id: sourceNoteId, title, aliases: extra.filter((s) => s.id === sourceNoteId).flatMap((s) => [s.title, ...(s.aliases ?? [])]) },
    ...extra.filter((s) => s.id !== sourceNoteId),
  ];
}

/**
 * Ingester 出力から GraphiumDocument を構築する
 */
export function buildWikiDocument(
  ingesterOutput: IngesterOutput,
  sourceNoteId: string,
  model: string | null,
  sourceNoteTitle?: string,
  existingWikiTitles?: { id: string; title: string }[],
  language?: string,
  /** ノート/Wiki のタイトル→ID マッピング（インライン引用リンク解決用） */
  noteIndex?: NoteIndex,
  /** 再生成（regenerate）時、この Wiki 自身のファイル ID。relatedClaims が自 ID に
   *  解決されても knowledgeLink 化しない（自己参照の生成抑止） */
  selfId?: string,
  /** Asterism 連携の設定。省略時は保存済みの設定を使う */
  asterismSettings: AsterismSettings = loadSettings().asterism,
  /** sourceNoteTitle のほかに、AI が本文で引きうる資料の題（AI に渡した題・再生成で渡した全資料） */
  citableSources: CitableSource[] = [],
): GraphiumDocument | null {
  // 要約(summary)の新規生成は停止済み（PR3）。話題(topic)が役割を引き継ぐ。
  // サーバー側の parseIngesterOutput で summary は既に除去される想定だが、
  // 直接呼び出す経路（テスト・将来の呼び出し元）に備えてここでも二重に防ぐ。
  // 呼び出し側は null を自然に無視する（保存をスキップする）。
  if (ingesterOutput.kind === "summary") return null;

  const now = new Date().toISOString();
  // 再生成で題が変わると、索引にはまだ前の題でこのページ自身が載っている。AI が前の題を
  // [[...]] で引くと、題の一致で見る selfTitle ガード（新しい題）をすり抜けて自分宛ての
  // リンクになる。自分の ID は引用の解決先から外す（前の題は文字のまま残る）
  const citationIndex = selfId ? noteIndex?.filter((n) => n.id !== selfId) : noteIndex;
  const converted = convertSectionsToBlocks(
    ingesterOutput.sections,
    withCitableSources(
      citationIndex,
      citationSources(sourceNoteId, sourceNoteTitle, citableSources),
    ),
    ingesterOutput.title,
  );

  // 関連セクションを追加（派生元ノート + 関連 Concept）
  // selfTitle には生成中の Wiki 自身のタイトル（ingesterOutput.title）を渡す。
  // parseInlineCitations と同じ selfTitle ガードを relatedClaims にも適用する。
  const relations = buildRelationBlocks(
    sourceNoteId,
    sourceNoteTitle,
    ingesterOutput.relatedClaims,
    existingWikiTitles,
    ingesterOutput.externalReferences,
    ingesterOutput.title,
    selfId,
  );
  converted.blocks.push(...relations.blocks);

  const wikiMeta: WikiMeta = {
    kind: ingesterOutput.kind,
    derivedFromNotes: [sourceNoteId],
    derivedFromChats: [],
    generatedAt: now,
    generatedBy: {
      model: model ?? "unknown",
      version: "1.0.0",
    },
    lastIngestedAt: now,
    language: language ?? undefined,
    // Concept のみ level/evidenceSpan を持つ。新規生成時の status は常に "candidate"
    // （Cross-Update で別ノートも依拠した時点で "verified" に昇格させる想定）
    level: ingesterOutput.kind === "claim" ? ingesterOutput.level : undefined,
    status: ingesterOutput.kind === "claim" ? "candidate" : undefined,
    evidenceSpan: ingesterOutput.evidenceSpan,
    // Phase 1.1: LLM が推定した research-process role を保存（claim のみ意味を持つ）
    claimRole: ingesterOutput.kind === "claim" ? ingesterOutput.claimRole : undefined,
    // Phase η: epistemicStatus を保存（claim のみ。index-file が一覧 UI にミラーする）
    epistemicStatus: ingesterOutput.kind === "claim" ? ingesterOutput.epistemicStatus : undefined,
    // Phase 2.3: LLM が推定した手順条件（PROV-AI ブリッジ）
    procedureContext: ingesterOutput.kind === "claim" ? ingesterOutput.procedureContext : undefined,
    // Phase γ: Toulmin Rebuttal / Backing / Modal qualifier（claim のみ意味を持つ）
    rebuttalConditions:
      ingesterOutput.kind === "claim" ? ingesterOutput.rebuttalConditions : undefined,
    backing: ingesterOutput.kind === "claim" ? ingesterOutput.backing : undefined,
    modalQualifier: ingesterOutput.kind === "claim" ? ingesterOutput.modalQualifier : undefined,
    // 判断・規則フレーム（claim のみ。title → id は保存ループの 2 パス目で解決する）
    ...frameFieldsFromIngest(ingesterOutput),
  };
  // Asterism の型を設定から自動で付ける（設定が空なら何も書かない）
  const wikiMetaWithAsterism = applyAsterismDefaults(wikiMeta, asterismSettings, loadSettings().features?.asterism === true);

  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: ingesterOutput.title,
    pages: [{
      id: "main",
      title: ingesterOutput.title,
      blocks: converted.blocks,
      labels: {},
      provLinks: [],
      knowledgeLinks: [...converted.knowledgeLinks, ...relations.knowledgeLinks],
    }],
    source: "ai",
    wikiMeta: wikiMetaWithAsterism,
    // ドキュメント origin として AI による生成を明示する。
    // documentProvenance の各リビジョン attribution とは別概念
    // （origin は一度きり、attribution は保存毎）。
    generatedBy: {
      agent: "ai",
      sessionId: `wiki-ingest-${now}`,
      model: model ?? undefined,
    },
    createdAt: now,
    modifiedAt: now,
  });
}

/**
 * 既存 Wiki ドキュメントに新しいセクションを追記（merge）する
 */
/**
 * Claim の corroboration 昇格（candidate → verified）。
 *
 * DATA_MODEL.md §3.2 の約束（candidate = 1 ソース依拠 / verified = 独立した
 * 2 ソース以上が依拠）の実装。呼び出しは保存チョークポイント
 * （use-file-manager の handleSaveWikiFile / handleCreateWikiFile）に一本化する。
 * 成長関数ごとに散らばらせると、orphan 自動リンクが混入させる wiki ID や
 * 自己参照 ID（過去の regenerate バグ由来）を「独立ノート」と誤認して
 * 誤昇格する穴が生まれるため。
 * claim 以外・candidate 以外・独立ソース 1 件以下なら何もしない（冪等・降格なし）。
 */
export type PromoteClaimOptions = {
  /** この wiki 自身のファイル ID。自己参照混入（過去バグ由来）を数えない */
  selfId?: string;
  /** id を独立ソースとして数えるかの判定。他の wiki ページの ID を
   *  corroboration に数えないためのフィルタ。未指定なら全 id を数える */
  isIndependentSource?: (id: string) => boolean;
};

export function promoteClaimStatusIfCorroborated<T extends GraphiumDocument["wikiMeta"]>(
  meta: T,
  options?: PromoteClaimOptions,
): T {
  if (!meta || meta.kind !== "claim" || meta.status !== "candidate") return meta;
  const { selfId, isIndependentSource } = options ?? {};
  const distinctSources = new Set(
    (meta.derivedFromNotes ?? [])
      .filter(Boolean)
      .filter((id) => id !== selfId)
      .filter((id) => (isIndependentSource ? isIndependentSource(id) : true)),
  );
  if (distinctSources.size < 2) return meta;
  return { ...meta, status: "verified" as const };
}

export function mergeIntoWikiDocument(
  existingDoc: GraphiumDocument,
  ingesterOutput: IngesterOutput,
  sourceNoteId: string,
  model: string | null,
  noteIndex?: NoteIndex,
  /** 書き足す資料。本文の引用の解決先になり、References に無ければ行を足す */
  source?: CitableSource,
): GraphiumDocument {
  const now = new Date().toISOString();
  const converted = convertSectionsToBlocks(
    ingesterOutput.sections,
    withCitableSources([...referenceNoteIndex(existingDoc.pages[0]), ...(noteIndex ?? [])], source ? [source] : []),
    existingDoc.title,
  );
  const page = existingDoc.pages[0];
  const existingBlocks = page?.blocks ?? [];

  // 既存 References セクション（"References" / "関連" 等の H2 以降）の位置を探し、
  // 新セクションは References の **前** に挿入する。
  // 末尾追加だと References が本文の途中に埋もれ、リーダー視点で導線が崩れるため。
  const refIdx = existingBlocks.findIndex(
    (b: any) =>
      b?.type === "heading" &&
      isReferencesHeading(extractInlineText(b.content)),
  );
  const mergedBlocks =
    refIdx >= 0
      ? [
          ...existingBlocks.slice(0, refIdx),
          ...converted.blocks,
          ...existingBlocks.slice(refIdx),
        ]
      : [...existingBlocks, ...converted.blocks];

  // derivedFromNotes に追加（重複除去）
  const derivedFromNotes = [
    ...new Set([...(existingDoc.wikiMeta?.derivedFromNotes ?? []), sourceNoteId]),
  ];

  // 本文（pages[0].blocks）を書き換えるため、古い出典照合の判定は引き継がない
  // （仕様: 本文を作り直す merge/regenerate 系は sourceCheck を引き継がない）。
  return attachSourceCheck({
    ...existingDoc,
    // 書き足すのは先頭ページ（本文）だけ。2 ページ目以降は、あればそのまま残す
    // （今の版が作るナレッジは 1 ページ。あるのは、新しい版のアプリやほかの道具が足したページ）
    pages: [appendSourceReference({
      ...(page ?? { id: "main", title: existingDoc.title, labels: {}, provLinks: [], knowledgeLinks: [] }),
      blocks: mergedBlocks,
      knowledgeLinks: [...(page?.knowledgeLinks ?? []), ...converted.knowledgeLinks],
    }, source), ...existingDoc.pages.slice(1)],
    wikiMeta: mergeFrame(existingDoc.wikiMeta, {
      ...existingDoc.wikiMeta!,
      derivedFromNotes,
      lastIngestedAt: now,
      generatedBy: {
        model: model ?? existingDoc.wikiMeta?.generatedBy?.model ?? "unknown",
        version: "1.0.0",
      },
      ...frameFieldsFromIngest(ingesterOutput),
    }),
    generatedBy: {
      agent: "ai",
      sessionId: existingDoc.generatedBy?.sessionId ?? `wiki-ingest-${now}`,
      model: model ?? existingDoc.generatedBy?.model ?? undefined,
    },
    modifiedAt: now,
  }, undefined);
}

/**
 * 書き直したセクション列で本文（先頭ページ）を差し替えた、ページの並びを返す
 * （rewriteAndMerge・併記の節型・MCP の submit_rewrite で共有）。
 * 先頭ページは、本文を sections で置き換え、References 以降は既存のものを保持する。
 * 2 ページ目以降は、あればそのまま残す。今の版が作るナレッジは 1 ページだけで、あるのは
 * この版より新しい版のアプリや、ほかの道具が足したページ（本文の書き直しで黙って消さない）。
 * 文書の `pages` にそのまま渡す（先頭ページだけを取り出して 1 枚に包み直さない）。
 */
export function buildRewrittenPages(
  existingDoc: GraphiumDocument,
  sections: { heading: string; content: string }[],
  noteIndex?: NoteIndex,
  /** 書き足す資料。本文の引用の解決先になり、References に無ければ行を足す */
  source?: CitableSource,
): GraphiumDocument["pages"] {
  const page = existingDoc.pages[0];
  // 再構成されたセクションをブロックに変換（[[...]] → @リンク）
  const converted = convertSectionsToBlocks(
    sections,
    withCitableSources([...referenceNoteIndex(page), ...(noteIndex ?? [])], source ? [source] : []),
    existingDoc.title,
  );

  // References セクションは既存のものを保持。
  // カラム透過した flat 列で探す（References がカラム内に移されていても
  // 拾える。rewrite 経路は元々フラットな再構成なのでレイアウトは失われる）
  const flatPageBlocks = flattenColumns(page.blocks);
  const refIndex = flatPageBlocks.findIndex(
    (b: any) => b.type === "heading" && extractInlineText(b.content).toLowerCase().includes("reference"),
  );
  const refBlocks = refIndex >= 0 ? flatPageBlocks.slice(refIndex) : [];

  const finalBlocks = [...converted.blocks, ...refBlocks];

  // 既存の knowledgeLinks から References セクション以外のものを除去し、新しいものを追加
  const existingRefLinks = (page.knowledgeLinks ?? []).filter((link) => {
    if (refIndex < 0) return true;
    const refBlockIds = new Set(refBlocks.map((b: any) => b.id));
    return refBlockIds.has(link.sourceBlockId);
  });

  return [
    appendSourceReference({
      ...page,
      blocks: finalBlocks,
      knowledgeLinks: [...existingRefLinks, ...converted.knowledgeLinks],
    }, source),
    ...existingDoc.pages.slice(1),
  ];
}

/**
 * 既存 Wiki に新情報を統合して再構成する（LLM rewrite 版）
 * editedSections はユーザーの手動編集を保護する
 * rewrite API が失敗した場合は従来の mergeIntoWikiDocument にフォールバック
 */
/**
 * 既存ページへの書き足し（rewriteAndMerge と MCP の清書の課題）で本文を書く言語。保存済みの言語を優先し、
 * 無ければ（空文字も）呼び出し元の言語、生成に未対応の言語は生成言語の境界で en に寄せる。
 * 書き直しに渡す Skill もこの言語で選ぶ（出力言語と Skill の言語をずらさない）。
 */
export function mergeRewriteLanguage(existingDoc: GraphiumDocument, language?: string): GenerationLanguage {
  // 空文字の保存言語は「未設定」と同じに扱う（MCP の清書の課題も同じ規則）
  return toGenerationLanguage(existingDoc.wikiMeta?.language || language || "en");
}

export async function rewriteAndMerge(
  existingDoc: GraphiumDocument,
  ingesterOutput: IngesterOutput,
  sourceNoteId: string,
  /** 統合後のページの generatedBy.model に記録するモデル名（取り込みが返したモデル ID）。
   *  記録専用で rewrite の body.model には使わない — 書き直しは取り込みと同じ設定の既定モデルで走る */
  model: string | null,
  /** 言語オーバーライド（既存 Wiki の wikiMeta.language が未設定の場合に使う） */
  language?: string,
  noteIndex?: NoteIndex,
  /** 書き直しに渡す Skill。関数を渡すと、書き直す言語（mergeRewriteLanguage）で選ばせる */
  skills?: { title: string; prompt: string }[] | ((language: GenerationLanguage) => { title: string; prompt: string }[]),
  knowledgeSchema?: string,
  /** 書き足す資料。本文の引用の解決先になり、References に無ければ行を足す */
  source?: CitableSource,
): Promise<GraphiumDocument> {
  const page = existingDoc.pages[0];
  if (!page) return mergeIntoWikiDocument(existingDoc, ingesterOutput, sourceNoteId, model, noteIndex, source);

  // 既存ページのセクションをテキストとして抽出
  const existingSections = extractSectionsFromBlocks(page.blocks);
  const editedSectionHeadings = existingDoc.wikiMeta?.editedSections ?? [];

  // 新しいセクション
  const newSections = ingesterOutput.sections.map((s) => ({
    heading: s.heading,
    content: s.content,
  }));

  // セクションが少なすぎる場合は rewrite 不要（従来のマージ）
  if (existingSections.length === 0) {
    return mergeIntoWikiDocument(existingDoc, ingesterOutput, sourceNoteId, model, noteIndex, source);
  }

  // 書き足し先の保存言語で書き直すので、Skill も同じ言語で選ぶ（出力言語と Skill の言語をずらさない）
  const rewriteLanguage = mergeRewriteLanguage(existingDoc, language);
  const rewriteSkills = typeof skills === "function" ? skills(rewriteLanguage) : skills;

  try {
    const res = await fetch(`${apiWiki()}/rewrite`, {
      method: "POST",
      headers: wikiHeaders(),
      body: JSON.stringify({
        existingSections,
        newSections,
        editedSectionHeadings,
        language: rewriteLanguage,
        ...wikiBodyModel(),
        ...(rewriteSkills && rewriteSkills.length > 0 ? { skills: rewriteSkills } : {}),
        ...(knowledgeSchema ? { knowledgeSchema } : {}),
      }),
    });

    if (!res.ok) {
      console.warn("Rewrite API failed, falling back to append merge");
      return mergeIntoWikiDocument(existingDoc, ingesterOutput, sourceNoteId, model, noteIndex, source);
    }

    const data = await res.json() as {
      sections: { heading: string; content: string }[];
    };

    if (!data.sections || data.sections.length === 0) {
      return mergeIntoWikiDocument(existingDoc, ingesterOutput, sourceNoteId, model, noteIndex, source);
    }

    // 再構成されたセクションをページに戻す（[[...]] → @リンク、References は既存のものを保持。
    // 2 ページ目以降はそのまま）
    const rewrittenPages = buildRewrittenPages(existingDoc, data.sections, noteIndex, source);

    const now = new Date().toISOString();
    const derivedFromNotes = [
      ...new Set([...(existingDoc.wikiMeta?.derivedFromNotes ?? []), sourceNoteId]),
    ];

    // 本文（pages[0].blocks）を書き換えるため、古い出典照合の判定は引き継がない
    // （仕様: 本文を作り直す merge/regenerate 系は sourceCheck を引き継がない）。
    return attachSourceCheck({
      ...existingDoc,
      pages: rewrittenPages,
      wikiMeta: mergeFrame(existingDoc.wikiMeta, {
        ...existingDoc.wikiMeta!,
        derivedFromNotes,
        lastIngestedAt: now,
        generatedBy: {
          model: model ?? existingDoc.wikiMeta?.generatedBy?.model ?? "unknown",
          version: "1.0.0",
        },
        ...frameFieldsFromIngest(ingesterOutput),
      }),
      generatedBy: {
        agent: "ai",
        sessionId: existingDoc.generatedBy?.sessionId ?? `wiki-ingest-${now}`,
        model: model ?? existingDoc.generatedBy?.model ?? undefined,
      },
      modifiedAt: now,
    }, undefined);
  } catch (err) {
    console.warn("Rewrite failed:", err);
    return mergeIntoWikiDocument(existingDoc, ingesterOutput, sourceNoteId, model, noteIndex, source);
  }
}

/**
 * インラインコンテンツからテキストを抽出する
 * @リンク（青テキスト）は [[タイトル]] 形式に復元する（Rewriter に渡す際に引用を保持するため）。
 * Rewriter の出力はそのまま parseInlineCitations でページに戻るので、読み戻せる表記で渡す:
 * リンクは [文字](URL)、上付き・下付きは <sup> / <sub>、数式は $…$
 */
function extractInlineTextWithCitations(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((c: any) => {
      if (!c || typeof c !== "object") return "";
      // @リンク（青テキスト）を [[タイトル]] に復元
      if (c.type === "text" && c.styles?.textColor === "blue" && typeof c.text === "string" && c.text.startsWith("@")) {
        let title = c.text.slice(1); // '@' を除去
        // Wiki の 🤖 プレフィックスを除去
        if (title.startsWith("🤖 ")) title = title.slice(3);
        return `[[${title}]]`;
      }
      if (c.type === "link") return linkToMarkdown(c);
      return inlineContentToText([c], { scripts: true });
    }).join("");
  }
  return extractInlineText(content);
}

/** parseInlineCitations がそのまま読み戻せる URL（丸括弧は 1 段の対だけ。Wikipedia の Foo_(bar) など） */
const READABLE_HREF = /^(?:[^()]|\([^()]*\))+$/;

/**
 * リンクを parseInlineCitations が読み戻せる `[文字](URL)` にする（書き直しでリンクを失わない）。
 * 読み戻せない形（URL が無い・空白を含む・文字に角括弧を含む）は文字だけを返す。
 * 対になっていない丸括弧だけは %28 / %29 にする（`(…)` の終わりと取り違えないように。指す先は同じ）。
 */
function linkToMarkdown(link: any): string {
  const text = inlineContentToText(link.content, { scripts: true });
  const href = typeof link.href === "string" ? link.href.trim() : "";
  if (!text || !href || /\s/.test(href) || /[[\]]/.test(text)) return text;
  const readable = READABLE_HREF.test(href) ? href : href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `[${text}](${readable})`;
}

/**
 * BlockNote ブロック配列から H2 セクション単位でテキストを抽出する
 * @リンクは [[タイトル]] 形式に復元する
 */
export function extractSectionsFromBlocks(
  blocks: any[],
): { heading: string; content: string }[] {
  const sections: { heading: string; content: string }[] = [];
  let currentHeading = "";
  let currentContent: string[] = [];

  // カラム透過: 手編集でカラム化された wiki の本文を見失うと、
  // rewriteAndMerge がページ全体を再構成するときにカラム内の本文が
  // 保存されず消える（サイレントデータ損失）
  for (const block of flattenColumns(blocks)) {
    if (block.type === "heading" && block.props?.level === 2) {
      // 前のセクションを保存
      if (currentHeading) {
        sections.push({ heading: currentHeading, content: currentContent.join("\n") });
      }
      currentHeading = extractInlineText(block.content);
      currentContent = [];
      // References セクション以降はスキップ
      if (currentHeading.toLowerCase().includes("reference")) {
        currentHeading = "";
        break;
      }
    } else if (currentHeading) {
      // 数式ブロックは $$ … $$ の 1 行にする（書き直しの出力から数式ブロックに戻る）
      const text = extractInlineTextWithCitations(block.content) || mathBlockText(block);
      if (text) currentContent.push(text);
    }
  }

  // 最後のセクション
  if (currentHeading) {
    sections.push({ heading: currentHeading, content: currentContent.join("\n") });
  }

  return sections;
}


/**
 * ノート/Wiki のタイトル → ID を解決するための情報
 */
export type NoteIndex = {
  id: string;
  title: string;
  isWiki?: boolean;
  kind?: string;
  /** 本文の @リンクに出す文字。省略時は title（AI のページは 🤖 付き）。References の行とそろえるために使う */
  label?: string;
}[];

/** 知見の本文から引用できる資料。id は derivedFromNotes と同じ形 */
export type CitableSource = {
  id: string;
  /** References の行に出す題 */
  title: string;
  /** AI に渡した題など、AI が [[...]] に書きうる別名 */
  aliases?: (string | undefined)[];
};

/** ファイル名の拡張子を外す（AI には拡張子なしの題を渡しているため） */
const SOURCE_EXT_RE = /\.(pdf|docx?|md|txt)$/i;

/**
 * そのページの資料を、引用の解決先として noteIndex の先頭に足す。
 * 素材・会話・メモは noteIndex に載らないので、足さないと本文の引用がただの文字になる。
 * 会話の仮の id（"chat:"）や空の id は、開く先が無いので足さない。
 */
function withCitableSources(noteIndex: NoteIndex | undefined, sources: CitableSource[]): NoteIndex {
  const entries: NoteIndex = [];
  for (const s of sources) {
    if (!s.id || s.id.startsWith("chat:")) continue;
    const titles = [s.title, s.title.replace(SOURCE_EXT_RE, ""), ...(s.aliases ?? [])].filter((t): t is string => !!t);
    // macOS のファイル名は濁点が分かれた形（NFD）で入ることがある。AI は合わさった形（NFC）で書く
    for (const title of new Set([...titles, ...titles.map((t) => normalizeNfc(t))])) {
      entries.push({ id: s.id, title, label: s.title });
    }
  }
  return [...entries, ...(noteIndex ?? [])];
}

/** ページの References に載っている資料を、引用の解決先にする（書き足し・清書で同じ資料を引けるように） */
function referenceNoteIndex(page: GraphiumDocument["pages"][number] | undefined): NoteIndex {
  const targets = collectReferenceTargets(page?.blocks ?? [], page?.knowledgeLinks ?? []);
  return [...targets].map(([title, t]) => ({ id: t.targetNoteId, title, label: t.label.slice(1) }));
}

/**
 * References の「Source: @題」の行と、そのリンク記録。書き足しで資料が増えたときに足す
 */
function buildSourceReferenceLine(source: CitableSource): { block: any; link: any } {
  const blockId = crypto.randomUUID();
  return {
    block: {
      id: blockId,
      type: "bulletListItem",
      props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
      content: [
        { type: "text", text: "Source: ", styles: { bold: true } },
        { type: "text", text: `@${source.title}`, styles: { textColor: "blue" } },
      ],
      children: [],
    },
    link: {
      id: crypto.randomUUID(),
      sourceBlockId: blockId,
      targetBlockId: "",
      targetNoteId: source.id,
      type: "reference",
      layer: "knowledge",
      createdBy: "ai",
    },
  };
}

/**
 * 書き足した資料が References に無ければ、最後の Source の行の次に足す（本文の引用を番号で示せるように）。
 * References の節が無いページは何もしない。
 */
function appendSourceReference(
  page: GraphiumDocument["pages"][number],
  source: CitableSource | undefined,
): GraphiumDocument["pages"][number] {
  if (!source || !source.id || source.id.startsWith("chat:")) return page;
  const blocks: any[] = page.blocks;
  const start = blocks.findIndex((b) => b?.type === "heading" && isReferencesHeading(extractInlineText(b.content)));
  if (start < 0) return page;
  const refIds = new Set(blocks.slice(start + 1).map((b) => b?.id));
  if ((page.knowledgeLinks ?? []).some((l) => l.targetNoteId === source.id && refIds.has(l.sourceBlockId))) return page;
  let at = start + 1;
  while (at < blocks.length && extractInlineText(blocks[at]?.content).startsWith("Source: ")) at++;
  const { block, link } = buildSourceReferenceLine(source);
  return {
    ...page,
    blocks: [...blocks.slice(0, at), block, ...blocks.slice(at)],
    knowledgeLinks: [...(page.knowledgeLinks ?? []), link],
  };
}

function urlHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * URL の資料を References に出す題。素材の名前がサイト名や URL のまま（題を取れずに登録された）なら、
 * 取り込みで読んだページの題を使う
 */
export function urlReferenceTitle(name: string | undefined, url: string, pageTitle: string | undefined): string {
  const bare = !name || name === url || name === urlHost(url);
  return bare ? pageTitle || name || url : name;
}

type ConvertResult = {
  blocks: any[];
  knowledgeLinks: any[];
};

/** SINGLE_CHAT_RE が一致し得る開始位置。閉じの `]` は前から 1 回だけ探す（開きのたびに末尾まで読み直さない） */
function singleChatStarts(text: string): StartFinder {
  let close = -1;
  return (from) => {
    // 一致は `[` の 1 字前から始まる（文の先頭だけは `[` そのもの）
    for (let k = text.indexOf("[Chat:", from === 0 ? 0 : from + 1); k >= 0; k = text.indexOf("[Chat:", k + 1)) {
      if (close < k + 6) {
        close = text.indexOf("]", k + 6);
        if (close < 0) return -1;
      }
      if (text[close + 1] === "]") return Math.max(k - 1, 0);
    }
    return -1;
  };
}

const SINGLE_CHAT_RE = linearRegExp(/(^|[^\[])\[(Chat:[^\]]*?)\]\]/g, singleChatStarts);

/**
 * LLM が稀に出す不正フォーマットを正規化する
 * 例: `[Chat: ...]]`（単一の `[`）→ `[[Chat: ...]]`
 */
function normalizeInlineMarkup(text: string): string {
  // 行頭または非 `[` 文字の後に出現する `[Chat: ...]]` を `[[Chat: ...]]` に補正
  return text.replace(SINGLE_CHAT_RE, "$1[[$2]]");
}

/**
 * 1 つの `[[...]]` 引用に対応するインライン要素を出力に push する
 */
function pushCitation(
  inlineContent: any[],
  knowledgeLinks: any[],
  blockId: string,
  citedTitle: string,
  noteIndex: NoteIndex,
  /** 生成中／再生成中の Wiki 自身のタイトル。これと一致する引用は自己参照なのでリンク化しない。 */
  selfTitle?: string,
  /** noteIndex に載らない資料（pdf/url 等の素材）のタイトル→id。References の行と同じ
   *  資料一覧（sources）から作る。noteIndex で解決できなかったときだけのフォールバック */
  extraTitleToId?: Map<string, string>,
  /** resolveSourceCitationsWithPassages が控えた一節（引用の題の ⟦P:n⟧ が指す） */
  passages?: PassageMark[],
): void {
  // 一節の目印を外し、照合済みの一節はリンク記録に載せる。資料に見つからなかった一節は
  // リンクに載せず、引用の後ろに注記を出す（読む人に見せる）
  let passageMark: PassageMark | undefined;
  const mark = PASSAGE_MARK_RE.exec(citedTitle);
  if (mark) {
    passageMark = passages?.[Number(mark[1])];
    citedTitle = citedTitle.slice(0, mark.index);
  }
  const quoteField = passageMark?.quote ? { targetQuote: passageMark.quote } : {};
  const pushPassageNote = () => {
    if (passageMark?.note) inlineContent.push({ type: "text", text: passageMark.note, styles: { textColor: "gray" } });
  };
  // 自己引用ガード: LLM がまれに「この知見こそが観測の根拠だ」と自分のタイトルを
  // [[...]] で引用してくることがある。再生成時は自分自身も noteIndex に乗るため、
  // そのまま resolve すると「自分が自分の根拠」という循環リンクになる。
  // リンク化せずプレーンテキストに落とす（knowledgeLink も作らない）。
  if (selfTitle && citedTitle.trim() === selfTitle.trim()) {
    inlineContent.push({ type: "text", text: citedTitle, styles: {} });
    return;
  }

  // 外部 URL → BlockNote link
  if (/^https?:\/\//.test(citedTitle)) {
    inlineContent.push({
      type: "link",
      href: citedTitle,
      content: [{ type: "text", text: citedTitle, styles: {} }],
    });
    return;
  }

  // Chat 由来の引用は現状リンク先を解決できない（ScopeChat は note 内に格納されており
  // noteIndex に乗らない）。視覚的にチャット引用と分かるようイタリック+グレーで描画する。
  // クリックでチャットを開く対応は ideas.md `G-CHATCITE-OPEN` を参照。
  if (/^Chat:\s/i.test(citedTitle)) {
    inlineContent.push({
      type: "text",
      text: citedTitle,
      styles: { italic: true, textColor: "gray" } as any,
    });
    return;
  }

  // ノート/Wiki ルックアップ
  const note = noteIndex.find((n) => n.title === citedTitle);
  if (note) {
    const label = note.label ?? (note.isWiki ? `🤖 ${citedTitle}` : citedTitle);
    inlineContent.push({
      type: "text",
      text: `@${label}`,
      styles: { textColor: "blue" },
    });
    knowledgeLinks.push({
      id: crypto.randomUUID(),
      sourceBlockId: blockId,
      targetBlockId: "",
      targetNoteId: note.id,
      type: "reference",
      layer: "knowledge",
      createdBy: "ai",
      ...quoteField,
    });
    pushPassageNote();
    return;
  }

  // noteIndex に載らない素材（pdf/url 等）。References の行と同じ id で解決できれば
  // 同じ見た目（@タイトル・青リンク）にする。解決できなければ今までどおり文字のまま。
  const extraId = extraTitleToId?.get(citedTitle);
  if (extraId) {
    inlineContent.push({
      type: "text",
      text: `@${citedTitle}`,
      styles: { textColor: "blue" },
    });
    knowledgeLinks.push({
      id: crypto.randomUUID(),
      sourceBlockId: blockId,
      targetBlockId: "",
      targetNoteId: extraId,
      type: "reference",
      layer: "knowledge",
      createdBy: "ai",
      ...quoteField,
    });
    pushPassageNote();
    return;
  }

  // マッチしない → プレーンテキスト
  inlineContent.push({ type: "text", text: citedTitle, styles: {} });
}

/**
 * テキスト中の `[[タイトル]]` 引用と Markdown インライン装飾
 * （`**bold**` / `*italic*` / `` `code` `` / `[text](url)` / `<sup>` / `<sub>`）と
 * 数式（`$…$` / `\(…\)`）を検出し、BlockNote のインラインコンテンツ配列と knowledgeLinks に変換する。
 * 上付き・下付きと数式は、AI に渡す本文（extractInlineText）が使うのと同じ表記を読み戻す
 * （AI が本文の表記をそのまま書き返しても、ページに生のタグや $ が出ないように）。
 */
export function parseInlineCitations(
  text: string,
  noteIndex: NoteIndex,
  /** 生成中／再生成中の Wiki 自身のタイトル（自己引用ガード用） */
  selfTitle?: string,
  /** noteIndex に載らない資料（pdf/url 等）のタイトル→id。pushCitation 参照 */
  extraTitleToId?: Map<string, string>,
  /** convertSectionsToBlocks が節ごとに退避した数式。省略時はこの行の数式をここで退避する */
  math?: MathStash[],
  /** resolveSourceCitationsWithPassages が控えた一節 */
  passages?: PassageMark[],
): { inlineContent: any[]; knowledgeLinks: any[]; blockId: string } {
  const blockId = crypto.randomUUID();
  const inlineContent: any[] = [];
  const knowledgeLinks: any[] = [];

  let normalized = normalizeInlineMarkup(text);
  let stash = math;
  if (!stash) ({ text: normalized, math: stash } = stashLineMath(normalized));

  // 切り方の決まりは inline-tokens.ts
  let lastIndex = 0;
  for (const match of inlineTokens(normalized)) {
    if (match.index > lastIndex) {
      pushFormattedText(inlineContent, normalized.slice(lastIndex, match.index), {}, stash);
    }

    if (match[1] !== undefined) {
      // 引用のタイトルは数式にできないので、目印を元の表記に戻してから照合する
      pushCitation(inlineContent, knowledgeLinks, blockId, restoreMathText(match[1], stash), noteIndex, selfTitle, extraTitleToId, passages);
    } else if (match[2] !== undefined && match[3] !== undefined) {
      // リンクの中身は書式付きの文字だけ（inlineMath は入れられない）ので、数式は元の表記に戻す
      const content: any[] = [];
      pushFormattedText(content, restoreMathText(match[2], stash), {}, null);
      inlineContent.push({ type: "link", href: restoreMathText(match[3], stash), content });
    } else if (match[4] !== undefined) {
      pushFormattedText(inlineContent, match[4], { bold: true }, stash);
    } else if (match[5] !== undefined) {
      pushFormattedText(inlineContent, match[5], { italic: true }, stash);
    } else if (match[6] !== undefined) {
      inlineContent.push({ type: "text", text: match[6], styles: { code: true } as any });
    } else if (match[7] !== undefined) {
      pushFormattedText(inlineContent, match[0], {}, stash);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < normalized.length) {
    pushFormattedText(inlineContent, normalized.slice(lastIndex), {}, stash);
  }

  if (inlineContent.length === 0) {
    inlineContent.push({ type: "text", text: restoreMathText(normalized, stash), styles: {} });
  }

  return { inlineContent, knowledgeLinks, blockId };
}

// ── 上付き・下付きと数式の読み戻し（parseInlineCitations / convertSectionsToBlocks 用） ──

/** 上付き・下付きのタグ 1 対。1 行の中で閉じ、入れ子の sup / sub を含まないもの
 *  （Markdown 取り込みの markScriptTags と同じ条件。ただし表の区切り | は行の中に無いので許す） */
const SCRIPT_TAG_RE = /<(sup|sub)(?:\s[^<>]*)?>((?:(?!<\/?(?:sup|sub)\b)[^\n])+?)<\/\1\s*>/gi;

/** stashMath が置く数式の目印 */
const MATH_SENTINEL_RE = /\{\{GWMATH_(\d+)\}\}/g;

/**
 * 1 行ぶんの数式を目印に退避する（判定は markdown-math.ts の stashMath と同じ）。
 * 行の中ではブロック数式（$$ … $$）もインライン数式として扱うので、stashMath が
 * ブロック数式の前後に足す空行を外す。
 */
function stashLineMath(line: string): { text: string; math: MathStash[] } {
  const { text, math } = stashMath(line);
  return { text: text.replace(/\n\n(\{\{GWMATH_\d+\}\})\n\n/g, "$1"), math };
}

/** 数式の目印を元の表記（$…$ / $$ … $$）に戻す。数式にできない場所（引用のタイトル・リンク）用 */
function restoreMathText(text: string, math: MathStash[]): string {
  return text.replace(MATH_SENTINEL_RE, (sentinel, index: string) => {
    const entry = math[Number(index)];
    if (!entry) return sentinel;
    return entry.display ? mathBlockToMarkdown(entry.latex) : `$${entry.latex}$`;
  });
}

/**
 * 文字列を text インラインにして積む。<sup> / <sub> のタグは上付き・下付きの書式に、
 * 数式の目印は inlineMath に戻す（math が null なら目印は含まれない前提で文字のまま）。
 */
function pushFormattedText(
  out: any[],
  text: string,
  styles: Record<string, unknown>,
  math: MathStash[] | null,
): void {
  let last = 0;
  for (const tag of text.matchAll(SCRIPT_TAG_RE)) {
    const at = tag.index ?? 0;
    pushTextWithMath(out, text.slice(last, at), styles, math);
    const style = tag[1].toLowerCase() === "sup" ? "superscript" : "subscript";
    pushTextWithMath(out, unescapeScriptTagText(tag[2]), { ...styles, [style]: true }, math);
    last = at + tag[0].length;
  }
  pushTextWithMath(out, text.slice(last), styles, math);
}

function pushTextWithMath(
  out: any[],
  text: string,
  styles: Record<string, unknown>,
  math: MathStash[] | null,
): void {
  if (!text) return;
  let last = 0;
  if (math) {
    for (const sentinel of text.matchAll(MATH_SENTINEL_RE)) {
      const entry = math[Number(sentinel[1])];
      if (!entry) continue; // 対応する数式が無い目印は文字のまま残す
      const at = sentinel.index ?? 0;
      if (at > last) out.push({ type: "text", text: text.slice(last, at), styles: { ...styles } });
      out.push({ type: "inlineMath", props: { latex: entry.latex } });
      last = at + sentinel[0].length;
    }
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last), styles: { ...styles } });
}

/**
 * 見出しなど、引用や強調を解釈しない場所の inline content。上付き・下付きと数式だけを戻す
 * （`[[…]]` や `**…**` は従来どおり文字のまま）。
 */
function formatHeadingInlines(text: string, math?: MathStash[]): any[] {
  let source = text;
  let stash = math;
  if (!stash) ({ text: source, math: stash } = stashLineMath(text));
  const out: any[] = [];
  pushFormattedText(out, source, {}, stash);
  return out;
}

/** 行がブロック数式の目印だけなら、その LaTeX を返す（数式ブロックにする行か） */
function soleDisplayMath(line: string, math: MathStash[]): string | null {
  const m = /^\{\{GWMATH_(\d+)\}\}$/.exec(line.trim());
  if (!m) return null;
  const entry = math[Number(m[1])];
  return entry?.display ? entry.latex : null;
}

/**
 * Ingester のセクション出力を BlockNote ブロック配列に変換する
 * [[タイトル]] をクリッカブルな @リンクに変換し、knowledgeLinks を生成する
 */
/** 1 行が markdown の ATX 見出し（`## xxx` / `### xxx`）かを判定し、レベルとテキストを返す。
 * LLM が section.content 内に見出し記法を埋め込んでくる事故への防御。 */
function parseMarkdownHeading(line: string): { level: number; text: string } | null {
  // 字下げのある行は、ここでは見出しにしない
  const m = line.startsWith("#") ? parseClosedHeadingLine(line) : null;
  if (!m) return null;
  return { level: Math.min(m.level, 3), text: m.text.trim() };
}

/** 1 行が markdown の箇条書き（`- ` / `* `）かを判定し、中身のテキストを返す。 */
function parseMarkdownBullet(line: string): string | null {
  const m = /^[-*]\s+(.+)$/.exec(line);
  return m ? m[1].trim() : null;
}

/** 1 行が markdown の番号付きリスト（`1. ` など）かを判定し、中身のテキストを返す。 */
function parseMarkdownNumbered(line: string): string | null {
  const m = /^\d+\.\s+(.+)$/.exec(line);
  return m ? m[1].trim() : null;
}

function convertSectionsToBlocks(
  sections: { heading: string; content: string }[],
  noteIndex: NoteIndex = [],
  /** 生成中／再生成中の Wiki 自身のタイトル（自己引用ガード用） */
  selfTitle?: string,
  /** noteIndex に載らない資料（pdf/url 等）のタイトル→id。pushCitation 参照 */
  extraTitleToId?: Map<string, string>,
  /** resolveSourceCitationsWithPassages が控えた一節 */
  passages?: PassageMark[],
): ConvertResult {
  const blocks: any[] = [];
  const knowledgeLinks: any[] = [];

  for (const section of sections) {
    const trimmedHeading = (section.heading ?? "").trim();

    // References 系の見出しは buildRelationBlocks 側で生成されるため、
    // セクションごと丸ごとスキップして二重生成を防ぐ。
    if (isReferencesHeading(trimmedHeading)) continue;

    // H2 見出しブロック（heading が空文字の場合はスキップ。短い Concept で
    // セクション分けが不要な場合に LLM が `heading: ""` を返すことがあるため）
    if (trimmedHeading) {
      blocks.push({
        id: crypto.randomUUID(),
        type: "heading",
        props: {
          textColor: "default",
          backgroundColor: "default",
          textAlignment: "left",
          level: 2,
        },
        content: formatHeadingInlines(trimmedHeading),
        children: [],
      });
    }

    // 数式は節ごとに先に目印へ退避する（複数行にまたがる $$ … $$ を 1 つの数式ブロックに
    // するため。式の中の * や _ を強調の記法として拾わないためでもある）
    const { text: sectionContent, math } = stashMath(section.content);

    // コンテンツを行ごとに分割し、`## ...` 形式の markdown 見出しは
    // 生テキスト段落ではなく proper な heading ブロックに変換する。
    const paragraphs = sectionContent.split("\n").filter(Boolean);
    for (const para of paragraphs) {
      // 行がブロック数式だけなら数式ブロックにする（Markdown 取り込みと同じ扱い）
      const displayLatex = soleDisplayMath(para, math);
      if (displayLatex !== null) {
        blocks.push({
          id: crypto.randomUUID(),
          type: "math",
          props: { latex: displayLatex },
          children: [],
        });
        continue;
      }
      const md = parseMarkdownHeading(para);
      if (md) {
        // References 系の埋め込み見出しもここでドロップする。
        if (isReferencesHeading(md.text)) continue;
        blocks.push({
          id: crypto.randomUUID(),
          type: "heading",
          props: {
            textColor: "default",
            backgroundColor: "default",
            textAlignment: "left",
            level: md.level,
          },
          content: formatHeadingInlines(md.text, math),
          children: [],
        });
        continue;
      }
      // 箇条書き / 番号付きリストは bulletListItem / numberedListItem ブロックに変換する
      // （素のテキストとして表示されるのを防ぐ）。inline は通常の段落と同じく
      // parseInlineCitations を通す。
      const bullet = parseMarkdownBullet(para);
      const numbered = bullet === null ? parseMarkdownNumbered(para) : null;
      if (bullet !== null || numbered !== null) {
        const itemText = bullet !== null ? bullet : (numbered as string);
        const parsedItem = parseInlineCitations(itemText, noteIndex, selfTitle, extraTitleToId, math, passages);
        blocks.push({
          id: parsedItem.blockId,
          type: bullet !== null ? "bulletListItem" : "numberedListItem",
          props: {
            textColor: "default",
            backgroundColor: "default",
            textAlignment: "left",
          },
          content: parsedItem.inlineContent,
          children: [],
        });
        for (const link of parsedItem.knowledgeLinks) knowledgeLinks.push(link);
        continue;
      }

      const parsed = parseInlineCitations(para, noteIndex, selfTitle, extraTitleToId, math, passages);
      blocks.push({
        id: parsed.blockId,
        type: "paragraph",
        props: {
          textColor: "default",
          backgroundColor: "default",
          textAlignment: "left",
        },
        content: parsed.inlineContent,
        children: [],
      });
      for (const link of parsed.knowledgeLinks) knowledgeLinks.push(link);
    }
  }

  return { blocks, knowledgeLinks };
}

/**
 * 関連セクションのブロックを構築する
 * 派生元ノートへのリンクと関連 Concept を含む
 */
type RelationBlocksResult = {
  blocks: any[];
  knowledgeLinks: any[];
};

function buildRelationBlocks(
  sourceNoteId: string,
  sourceNoteTitle?: string,
  relatedClaims?: { title: string; citation: string }[],
  existingWikiTitles?: { id: string; title: string }[],
  externalReferences?: { url: string; title: string; citation: string }[],
  /** 生成中／再生成中の Wiki 自身のタイトル。parseInlineCitations の selfTitle ガードと
   *  同じ理由で、relatedClaims が自分自身と同じタイトルに解決された場合はリンク化しない */
  selfTitle?: string,
  /** 生成中／再生成中の Wiki 自身のファイル ID（判明していれば）。自 ID への解決も除外する */
  selfId?: string,
): RelationBlocksResult {
  const blocks: any[] = [];
  const knowledgeLinks: any[] = [];

  // 「関連」見出し
  blocks.push({
    id: crypto.randomUUID(),
    type: "heading",
    props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
    content: [{ type: "text", text: "References", styles: {} }],
    children: [],
  });

  // 派生元ノートへの @リンク（青テキスト + knowledgeLinks）
  const sourceLine = buildSourceReferenceLine({ id: sourceNoteId, title: sourceNoteTitle ?? sourceNoteId });
  blocks.push(sourceLine.block);
  knowledgeLinks.push(sourceLine.link);

  // 関連 Concept への @リンク（引用付き）
  if (relatedClaims && relatedClaims.length > 0 && existingWikiTitles) {
    for (const concept of relatedClaims) {
      let wiki = existingWikiTitles.find((w) => w.title === concept.title);
      // 自己参照の生成抑止: 解決結果が自ノート（自 ID / 自タイトル）と一致する場合は
      // knowledgeLink を作らない。pushCitation の selfTitle ガードと同じ理由
      // （LLM が自分自身を根拠として引用してくることがある）。
      if (wiki && ((selfId && wiki.id === selfId) || (selfTitle && wiki.title.trim() === selfTitle.trim()))) {
        wiki = undefined;
      }
      const blockId = crypto.randomUUID();
      const label = wiki ? `🤖 ${concept.title}` : concept.title;
      const citationText = concept.citation ? ` — ${concept.citation}` : "";
      blocks.push({
        id: blockId,
        type: "bulletListItem",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [
          { type: "text", text: "Related: ", styles: { bold: true } },
          { type: "text", text: `@${label}`, styles: { textColor: "blue" } },
          ...(citationText ? [{ type: "text", text: citationText, styles: { italic: true } as any }] : []),
        ],
        children: [],
      });
      if (wiki) {
        knowledgeLinks.push({
          id: crypto.randomUUID(),
          sourceBlockId: blockId,
          targetBlockId: "",
          targetNoteId: wiki.id,
          type: "reference",
          layer: "knowledge",
          createdBy: "ai",
        });
      }
    }
  }

  // 外部参照リンク（引用付き）
  if (externalReferences && externalReferences.length > 0) {
    for (const ref of externalReferences) {
      const citationText = ref.citation ? ` — ${ref.citation}` : "";
      blocks.push({
        id: crypto.randomUUID(),
        type: "bulletListItem",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [
          { type: "text", text: "Evidence: ", styles: { bold: true } },
          {
            type: "link",
            href: ref.url,
            content: [{ type: "text", text: ref.title, styles: {} }],
          },
          ...(citationText ? [{ type: "text", text: citationText, styles: { italic: true } as any }] : []),
        ],
        children: [],
      });
    }
  }

  return { blocks, knowledgeLinks };
}

/**
 * Wiki ドキュメントの editedSections を更新する
 * 保存前に呼び出し、元のブロック構成と比較して変更があったセクションを記録する
 * 簡易実装: 保存時点の全 H2 ブロック ID を editedSections として記録
 */
export function markEditedSections(doc: GraphiumDocument): GraphiumDocument {
  if (doc.source !== "ai" || !doc.wikiMeta) return doc;

  const page = doc.pages[0];
  if (!page) return doc;

  const h2BlockIds = flattenColumns(page.blocks)
    .filter((b: any) => b.type === "heading" && b.props?.level === 2)
    .map((b: any) => b.id);

  return {
    ...doc,
    wikiMeta: {
      ...doc.wikiMeta,
      editedSections: h2BlockIds,
    },
  };
}

/**
 * Wiki ドキュメントの H2 セクションを抽出して embedding を生成・保存する。
 * options.strict を true にすると、失敗時に何も書かず（既存データも消さず）通知も出さずに例外を投げる。
 * 起動時の後追い用（サイドカー起動前の失敗を text-only で固定しないため）。既定は従来どおり。
 * 戻り値は埋め込み対象のセクション数（0 = 何も書いていない）。
 */
export async function embedWikiSections(
  wikiDocId: string,
  doc: GraphiumDocument,
  options: { strict?: boolean } = {},
): Promise<number> {
  const strict = options.strict === true;
  const sections = extractWikiSections(wikiDocId, doc);
  if (sections.length === 0) return 0;

  // 既存データを削除（strict は成功が確定してから消す）
  if (!strict) await embeddingStore.deleteByDocument(wikiDocId);

  // 埋め込みを作る（このパソコンのモデルか API かは embedTexts が設定から決める）
  let embeddingSuccess = false;
  const r = await embedTexts(sections.map((s) => s.text), "passage");
  if (r.ok) {
    if (strict) await embeddingStore.deleteByDocument(wikiDocId);
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      await embeddingStore.setEmbedding(section.documentId, section.sectionId, r.vectors[i], r.modelVersion, section.text);
    }
    embeddingSuccess = true;
  } else if (strict) {
    throw r.error;
  } else {
    // 失敗（ネットワーク断・プロバイダー非対応・端末内モデル未取得など）はトーストで可視化し、
    // 下の text-only 保存に進む
    notifyEmbeddingFailure(r.error);
  }

  // Embedding が使えなくてもテキストだけ保存（フォールバック Retriever 用）
  if (!embeddingSuccess) {
    for (const section of sections) {
      await embeddingStore.setEmbedding(
        section.documentId,
        section.sectionId,
        [], // 空ベクトル（テキストマッチ用）
        "text-only",
        section.text,
      );
    }
  }
  return sections.length;
}


/**
 * GraphiumDocument から AI に渡す本文テキストを抽出する（ブロック 1 つ＝1 行。表は表の行ごとに改行）。
 * 取り込み・トピック段・出典照合の原文が同じこの関数を通る（照合の引用が原文に見つかるように）。
 * 中身は extractPlainTextBlocks を改行で繋いだもの — 書き方の規則はそちらを参照。
 * 上付き・下付きは <sup> / <sub>、数式は $…$ / $$…$$ で残す（extractInlineText 参照）。
 * 出典照合の claimHash には使わない（source-check/claim-hash.ts の claimHashBody を使う）。
 */
export function extractPlainTextFromDoc(doc: GraphiumDocument): string {
  return extractPlainTextBlocks(doc)
    .map((b) => b.text)
    .join("\n");
}

/** AI に渡す本文のうち、ブロック 1 つ分（id はそのブロックの id） */
export type PlainTextBlock = { id: string; text: string };

/**
 * AI に渡す本文をブロック単位で、文書順に返す。出典照合の原文（resolve-source-text）は
 * これを改行で繋いで原文にし、引用がどのブロックにあるかをブロック単位で探す。
 *
 * - ブロックの木を全部たどる。step の中身（step 自身の content はタイトル）、入れ子の箇条書き、
 *   トグル見出しの子も読む。以前はトップレベルしか見ず、本文を持つブロックの子を落としていた
 * - 子は親より 2 字下げる。どこまでが step の中身か、どれが入れ子かを AI から見えるようにする。
 *   入れ子の無いノートの本文は、字下げが入らないので以前と同じ文字列になる
 * - columnList / column はレイアウトの入れ物なので、字下げせずに中身だけを読む
 * - 表は表の 1 行を 1 行にし、セルを " | " で区切る（tableContentToText）
 */
export function extractPlainTextBlocks(doc: GraphiumDocument): PlainTextBlock[] {
  const out: PlainTextBlock[] = [];
  collectPlainTextBlocks(doc.pages[0]?.blocks ?? [], 0, out);
  return out;
}

function collectPlainTextBlocks(blocks: any[], depth: number, out: PlainTextBlock[]): void {
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const children: any[] = Array.isArray(block.children) ? block.children : [];
    if (block.type === "columnList" || block.type === "column") {
      collectPlainTextBlocks(children, depth, out);
      continue;
    }
    const text = blockOwnText(block);
    if (text) out.push({ id: block.id, text: indentLines(text, depth) });
    if (children.length > 0) collectPlainTextBlocks(children, depth + 1, out);
  }
}

/** ブロック自身の本文（子は含めない）。表は表の行ごとの複数行になる */
function blockOwnText(block: any): string {
  // 表は本文としては表の 1 行を 1 行にする（extractInlineText は 1 行にまとめるので、先にここで読む）
  if (block.content?.type === "tableContent") return tableContentToText(block.content, { scripts: true });
  const text = extractInlineText(block.content) || mathBlockText(block);
  if (text) return text;
  return block.props?.text ? String(block.props.text) : "";
}

const INDENT_DEPTH_MAX = 64;

/** 入れ子の深さぶん、各行の頭を 2 字ずつ下げる（複数行の表・コード・改行入りの段落も行ごとに） */
function indentLines(text: string, depth: number): string {
  if (depth === 0) return text;
  // 深い入れ子に長いコードがあると字下げだけでメモリが尽きるので、段数は頭打ちにする
  const pad = "  ".repeat(Math.min(depth, INDENT_DEPTH_MAX));
  return text
    .split("\n")
    .map((line) => pad + line)
    .join("\n");
}

/**
 * 数式ブロック（type: "math"）の式を $$ … $$ にする。数式ブロックでなければ空文字。
 * 式は content ではなく props.latex にあるので、content だけを見る抽出では消えてしまう。
 */
export function mathBlockText(block: any): string {
  // 図ブロック（type: "diagram"）と HTML の画面（type: "htmlPreview"）も、文が props.source にあり content が無いので
  // 同じ扱い（コードとして含める）。source に ``` の行があってもフェンスが閉じないよう、外側を長くする
  if (block?.type === "diagram" || block?.type === "htmlPreview") {
    const source = typeof block.props?.source === "string" ? block.props.source : "";
    return fencedCode(block.type === "diagram" ? "mermaid" : "html", source);
  }
  // Python ブロックも、コードが props.code にあり content が無いので同じ扱い
  if (block?.type === "python") {
    const code = typeof block.props?.code === "string" ? block.props.code : "";
    return [fencedCode("python", code), pythonCaptionOf(block.props).trim()].filter((s) => s !== "").join("\n\n");
  }
  if (block?.type !== "math") return "";
  return mathBlockToMarkdown(String(block.props?.latex ?? ""));
}

// ── 追加 Ingest ソース ──

/**
 * URL からテキストを取得して Wiki を生成する
 */
export async function ingestFromUrl(
  url: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。false のときは HTML 取得・本文抽出
   *  だけ行い、/api/wiki/ingest は呼ばない（トピック段は呼び出し側が sourceText で走らせる）。
   *  true でも送る本文が空のページは呼ばない（下の分岐を参照）。 */
  extractClaims: boolean = true,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<IngestResult & { sourceText: string; sourceTitle: string }> {
  // サーバーサイドで HTML 取得・パース
  const fetchRes = await fetch(`${apiWiki()}/fetch-url`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({ url }),
    signal,
  });

  if (!fetchRes.ok) {
    const err = await aiErrorFromResponse(fetchRes, `URL fetch failed (${fetchRes.status})`);
    // 取得できなかった理由は、英語の生の文（"Fetch failed: 403 Forbidden" 等）でなく短い説明にする
    if (!isPdfUrlError(err)) {
      // 元の文は切り分け用にログへ残す
      console.warn("[ingest] URL を取得できませんでした:", url, err.message);
      throw new Error(urlFetchErrorMessage(err.message));
    }
    // PDF を指す URL は、PDF の素材と同じ道で読む
    let pdf: { blob: Blob; fileName: string };
    try {
      pdf = await fetchPdfUrl(url, signal);
    } catch (pdfErr) {
      if (isAbortError(pdfErr) || signal?.aborted) throw pdfErr;
      throw new Error(urlFetchErrorMessage(pdfErr instanceof Error ? pdfErr.message : String(pdfErr)));
    }
    const { blob, fileName } = pdf;
    return ingestFromPdf(blob, fileName, `url:${url}`, existingWikis, language, knowledgeSchema, extractClaims, signal, skills);
  }

  const urlData = await fetchRes.json() as {
    title: string;
    description: string;
    text: string;
    url: string;
  };

  // 説明文と本文の組み立て・空判定は MCP と共用（source-ingest-input.ts）。
  const { noteTitle: urlNoteTitle, noteContent, blank } = buildUrlIngestInput(urlData, url);

  // 送る本文（説明文＋本文）が空か空白・不可視文字だけのときも /api/wiki/ingest を呼ばず、知見 0 件で返す。
  // 本文も説明文も取れないページでも /fetch-url は 200 で返し、空のまま送るとサーバーが
  // 400（"noteContent is required"）で断って、その英語の文言がそのままトーストに出ていた
  // （空白だけならサーバーは通すが、中身の無い本文で LLM を呼ぶだけになる）。知見 0 件・本文なしは
  // 呼び出し側（note-app.tsx）が「内容不足」にするので、知見の ON/OFF で結果が揃う（ingestNote と同じ扱い）。
  if (!extractClaims || blank) {
    return {
      wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null,
      sourceText: noteContent, sourceTitle: urlNoteTitle,
    };
  }

  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({
      noteId: `url:${url}`,
      noteContent,
      noteTitle: urlNoteTitle,
      existingWikiTitles: existingWikis,
      language,
      knowledgeSchema,
      ...wikiBodyModel(),
      ...(skills && skills.length > 0 ? { skills } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  const data = (await res.json()) as IngestResult;
  // トピックの段（新形式）が資料の全文を再取得せずに使えるよう、取り込みで
  // 既に持っているテキストをそのまま返す。
  return { ...data, sourceText: noteContent, sourceTitle: urlNoteTitle };
}

/**
 * PDF Blob からテキスト抽出 → Wiki を生成する
 *
 * PDF パースはクライアント側で react-pdf の pdfjs を流用する。
 * サーバーには抽出済みテキストを通常の /ingest と同じ形で投げる。
 */
export async function ingestFromPdf(
  blob: Blob,
  fileName: string,
  sourceNoteId: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。false のときは PDF テキスト抽出
   *  だけ行い、/api/wiki/ingest は呼ばない。 */
  extractClaims: boolean = true,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
  /** スキャン PDF を OCR で読んでいる間の進み具合（done / total ページ） */
  onOcrProgress?: (done: number, total: number) => void,
  /** 綴じた PDF で、AI がもう読んだページ */
  pageReadings?: ReadonlyMap<number, string>,
): Promise<IngestResult & { pageCount: number; sourceText: string; sourceTitle: string; ocrPages?: number }> {
  const { extractPdfText } = await import("./pdf-text-extractor");
  // 文字の層が無いスキャン PDF（古い論文に多い）は、ページを端末内 OCR で読む
  const extracted = await extractPdfText(blob, signal, { ocr: { onProgress: onOcrProgress }, pageReadings });
  const ocr = extracted.ocrPages ? { ocrPages: extracted.ocrPages } : {};

  // 本文の下限・タイトルの決め方・出力言語ヒント・全文の丸めは MCP と共用（source-ingest-input.ts）。
  const input = buildPdfIngestInput(extracted, fileName, language);
  // OCR も試したあとなので、それを書き添える（文字の層の無い PDF の取り込みで出る）
  if (!input.ok) throw new Error(t("ingest.pdfNoTextAfterOcr"));
  const { noteTitle, noteContent } = input;

  if (!extractClaims) {
    return {
      wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null,
      pageCount: extracted.pageCount, sourceText: extracted.text, sourceTitle: noteTitle, ...ocr,
    };
  }

  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({
      noteId: sourceNoteId,
      noteContent,
      noteTitle,
      existingWikiTitles: existingWikis,
      language,
      knowledgeSchema,
      ...wikiBodyModel(),
      ...(skills && skills.length > 0 ? { skills } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  const data = (await res.json()) as IngestResult;
  return { ...data, pageCount: extracted.pageCount, sourceText: extracted.text, sourceTitle: noteTitle, ...ocr };
}

/**
 * Word (.docx) 素材から Wiki を ingest する。
 * extractDocxText（上付き・下付きは <sup> / <sub> で残す）で本文を取り出し、
 * PDF と同じ /ingest API に流す。Excel/PowerPoint は未対応（呼ばないこと）。
 */
/** AI との会話の本文から知見を抽出する（本文は取り込みのときに保存したテキスト） */
export async function ingestFromConversation(
  body: string,
  title: string,
  sourceNoteId: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。false のときは /api/wiki/ingest を呼ばない */
  extractClaims: boolean = true,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<IngestResult & { sourceText: string; sourceTitle: string }> {
  const input = buildConversationIngestInput(body, title, language);
  if (!input.ok) throw new Error(t("ingest.conversationNoText"));
  const { noteTitle, noteContent, sourceText } = input;
  if (!extractClaims) {
    return {
      wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null,
      sourceText, sourceTitle: noteTitle,
    };
  }
  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({
      noteId: sourceNoteId,
      noteContent,
      noteTitle,
      existingWikiTitles: existingWikis,
      language,
      knowledgeSchema,
      ...wikiBodyModel(),
      ...(skills && skills.length > 0 ? { skills } : {}),
    }),
    signal,
  });
  if (!res.ok) throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  const data = (await res.json()) as IngestResult;
  return { ...data, sourceText, sourceTitle: noteTitle };
}

export async function ingestFromDocx(
  blob: Blob,
  fileName: string,
  sourceNoteId: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。false のときは Word 本文抽出
   *  だけ行い、/api/wiki/ingest は呼ばない。 */
  extractClaims: boolean = true,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<IngestResult & { sourceText: string; sourceTitle: string }> {
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  const arrayBuffer = await blob.arrayBuffer();
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  const extracted = await extractDocxText(await import("mammoth"), { arrayBuffer });
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  // 本文の下限・タイトル・出力言語ヒントは MCP と共用（source-ingest-input.ts）。
  const input = buildDocxIngestInput(extracted.value ?? "", fileName, language);
  if (!input.ok) throw new Error(t("ingest.docxNoText"));
  const { noteTitle, noteContent, sourceText: text } = input;

  if (!extractClaims) {
    return {
      wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null,
      sourceText: text, sourceTitle: noteTitle,
    };
  }

  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({
      noteId: sourceNoteId,
      noteContent,
      noteTitle,
      existingWikiTitles: existingWikis,
      language,
      knowledgeSchema,
      ...wikiBodyModel(),
      ...(skills && skills.length > 0 ? { skills } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  const data = (await res.json()) as IngestResult;
  return { ...data, sourceText: text, sourceTitle: noteTitle };
}

// ── マルチソース Ingest（regenerate 用） ──

/** 1 つの再生成対象につき複数のソース（note / pdf / url）から抽出したテキスト塊。
 * caller が事前に各ソースを解決して text 化しておく前提。 */
export type MultiSourcePart = {
  /** 元のソース ID（`<uuid>` / `pdf:<id>` / `url:<url>` / `memo:<captureId>` 形式そのまま） */
  sourceNoteId: string;
  /** ヘッダ表示・LLM への手がかりとなる人間可読タイトル */
  title: string;
  /** プレーンテキスト本文 */
  text: string;
  kind: "note" | "pdf" | "url" | "memo";
};

/**
 * 複数のソース（note + pdf + url）を 1 度の ingest 呼び出しに束ねて渡し、
 * Wiki を再生成する。merge ingest で育ったマルチソース Concept の regenerate に使う。
 *
 * 各ソースは `## Source N: <title>` ブロックで区切って LLM に渡し、すべてを
 * 横断した synthesis を 1 つの Concept として返してもらう想定。
 */
export async function ingestFromMultiSource(
  parts: MultiSourcePart[],
  /** 再生成対象の Wiki タイトル（LLM がフォーカスすべき既存の主題） */
  wikiTitle: string,
  /** 再生成対象の Wiki ID（noteId として渡す。derivedFromNotes 解決には使わない） */
  wikiId: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  model?: string,
  skills?: { title: string; prompt: string }[],
): Promise<IngestResult> {
  if (parts.length === 0) {
    throw new Error(t("ingest.noSources"));
  }

  const languageHint = outputLanguageHint(language);

  const sourceBlocks = parts
    .map((p, i) => {
      const kindLabel = p.kind === "pdf" ? "PDF" : p.kind === "url" ? "URL" : p.kind === "memo" ? "Memo" : "Note";
      return `## Source ${i + 1} [${kindLabel}]: ${p.title}\n\n${p.text}`;
    })
    .join("\n\n---\n\n");

  // 単一ソース ingest と同じ /ingest エンドポイントに投げるが、Wiki タイトルを
  // noteTitle として渡すことで「この Concept を作り直す」というフォーカスを
  // LLM に与える。System prompt 側の Summary/Concept 構造はそのまま流用する。
  const noteContent = `${languageHint}\n\n${sourceBlocks}`;

  // ヘッダーと body.model を同じモデルから作る（#1082 と同じ形。呼び出し元（再生成の
  // 画面で選んだモデル）が model を渡すのに、ヘッダーだけ既定モデルのままだと Web 版で
  // 別モデルへ黙って回ってしまう）
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      noteId: wikiId,
      noteContent,
      noteTitle: wikiTitle,
      existingWikiTitles: existingWikis,
      language,
      ...modelBody,
      ...(skills && skills.length > 0 ? { skills } : {}),
      knowledgeSchema,
    }),
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  return res.json() as Promise<IngestResult>;
}

/**
 * AI チャットの会話履歴から Wiki を生成する
 */
export async function ingestFromChat(
  chatMessages: { role: string; content: string }[],
  chatTitle: string,
  existingWikis: ExistingWikiInfo[],
  language: string,
  knowledgeSchema: string,
  /** 知見（Claims）抽出を行うかどうか（既定 true）。false のときはメッセージの
   *  テキスト化だけ行い、/api/wiki/ingest は呼ばない。 */
  extractClaims: boolean = true,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<IngestResult & { sourceText: string }> {
  // チャットメッセージをテキスト化
  const chatContent = chatMessages
    .map((m) => `${m.role === "user" ? "User" : "AI"}: ${m.content}`)
    .join("\n\n");

  if (!extractClaims) {
    return {
      wikis: [], tokenUsage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, model: null,
      sourceText: chatContent,
    };
  }

  const res = await fetch(`${apiWiki()}/ingest`, {
    method: "POST",
    headers: wikiHeaders(),
    body: JSON.stringify({
      noteId: `chat:${Date.now()}`,
      noteContent: chatContent,
      noteTitle: `Chat: ${chatTitle}`,
      existingWikiTitles: existingWikis,
      language,
      knowledgeSchema,
      ...wikiBodyModel(),
      ...(skills && skills.length > 0 ? { skills } : {}),
    }),
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（クライアントで i18n 表示するため）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  const data = (await res.json()) as IngestResult;
  return { ...data, sourceText: chatContent };
}

// ── Lint（整合性チェック） ──

import type { LintReport, WikiSnapshot } from "../../server/services/wiki-linter";
import { wikiLog } from "./wiki-log";
import { pythonCaptionOf } from "../../blocks/python/caption";
import { ownSet, ownTable } from "../../lib/own-table";
import { normalizeNfc, normalizeNfkc } from "../../lib/normalize-text";
// 機械的な自動アーカイブ判定は LLM 不要な純関数なので、サーバー往復せずクライアントで直接使う
// （detectLocalIssues は LLM lint と同じ /lint エンドポイント経由のまま。こちらは副作用
//  ＝アーカイブが client の fm フック / IndexedDB(wikiLog) にしかないため呼び出し元も client）。
export { detectAutoArchivable, type AutoArchiveCandidate } from "../../server/services/wiki-linter";
// 資料の一部欠落（missing-source）も同じ理由（LLM 不要な純関数）でクライアント直呼び。
// /lint エンドポイントは noteIndex を持たないため、この判定だけは client 側で行い、
// クイック点検の結果に mergeMissingSourceIssues で合流させる。
export { detectMissingSourceIssues } from "../../server/services/wiki-linter";

/**
 * Wiki の整合性チェックを実行する
 */
export type LintProgress = { done: number; total: number };

/** 点検の進み具合を問い合わせる間隔 */
export const LINT_PROGRESS_POLL_MS = 2_000;

/**
 * 走っている /lint の進み具合（窓を何枚送り終えたか）を定期的に問い合わせて onProgress に渡す。
 * 返り値は止める関数。問い合わせの失敗（まだ始まっていない・終わって忘れられた）は無視する
 */
function pollLintProgress(progressId: string, onProgress: (p: LintProgress) => void, signal?: AbortSignal): () => void {
  let inFlight = false;
  let stopped = false;
  const tick = async () => {
    if (inFlight || stopped) return;
    inFlight = true;
    try {
      const res = await fetch(`${apiWiki()}/lint/progress/${progressId}`, { ...(signal ? { signal } : {}) });
      if (!res.ok || stopped) return;
      const data = await res.json() as Partial<LintProgress>;
      if (typeof data.done === "number" && typeof data.total === "number") onProgress({ done: data.done, total: data.total });
    } catch {
      // 進み具合は飾りなので、取れなくても点検そのものは続く
    } finally {
      inFlight = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, LINT_PROGRESS_POLL_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/**
 * Wiki の整合性チェックを実行する。
 * onProgress を渡すと、フル点検のあいだ「窓を何枚送り終えたか」（done / total）を数秒ごとに受け取れる
 * （サーバーは 1 回の要求の中で窓を順に送るので、別の問い合わせで進み具合を見る）
 */
export async function lintWikis(
  wikis: WikiSnapshot[],
  language: string,
  localOnly: boolean = false,
  signal?: AbortSignal,
  onProgress?: (p: LintProgress) => void,
): Promise<LintReport> {
  // フル点検（localOnly=false）のときだけ、直近 1 週間のログを添えて「次に調べること」の
  // 優先づけに使わせる（棚卸し D2）。クイック点検は機械判定のみで LLM を呼ばないため不要。
  const recentLog = localOnly ? undefined : await wikiLog.formatRecentForLLM(7);
  const progressId = onProgress && !localOnly ? crypto.randomUUID() : undefined;
  const stopPolling = progressId && onProgress ? pollLintProgress(progressId, onProgress, signal) : undefined;
  try {
    const res = await fetch(`${apiWiki()}/lint`, {
      method: "POST",
      // フル点検（LLM 解析）はチャットモデルで判断する（localOnly のときは未使用なので害は無い）
      headers: wikiHeaders("light"),
      body: JSON.stringify({
        wikis,
        language,
        localOnly,
        ...(recentLog ? { recentLog } : {}),
        ...(progressId ? { progressId } : {}),
        ...wikiBodyModel("light"),
      }),
      ...(signal ? { signal } : {}),
    });

    if (!res.ok) {
      throw await aiErrorFromResponse(res, `Lint failed (${res.status})`);
    }

    return await res.json();
  } finally {
    stopPolling?.();
  }
}

/**
 * detectMissingSourceIssues（client 側の機械判定）を LintReport に合流させる。
 * /lint（サーバー）は noteIndex を持たないためこの判定を行えない — 呼び出し側が
 * client で検出した結果をここで issues/summary に足し込む。missingIssues が空なら
 * report をそのまま返す（冪等）。
 */
export function mergeMissingSourceIssues(report: LintReport, missingIssues: import("../../server/services/wiki-linter").LintIssue[]): LintReport {
  if (missingIssues.length === 0) return report;
  return {
    ...report,
    issues: [...report.issues, ...missingIssues],
    summary: {
      ...report.summary,
      total: report.summary.total + missingIssues.length,
      missingSource: report.summary.missingSource + missingIssues.length,
    },
  };
}

/**
 * Wiki ドキュメント一覧から Lint 用のスナップショットを構築する
 */
export function buildWikiSnapshots(
  wikiFiles: { id: string; modifiedTime: string }[],
  wikiMetas: Map<string, WikiMetaSummary>,
  getCachedDoc: (id: string) => GraphiumDocument | null | undefined,
): WikiSnapshot[] {
  const snapshots: WikiSnapshot[] = [];

  for (const file of wikiFiles) {
    const meta = wikiMetas.get(file.id);
    if (!meta) continue;
    // answer（AI チャットの回答をナレッジ層に書き戻したページ）もトピックと同じ規則で
    // 保守（改訂・点検）の対象にする（決定事項）。

    const doc = getCachedDoc(`wiki:${file.id}`);
    const wikiMeta = doc?.wikiMeta;

    snapshots.push({
      id: file.id,
      title: meta.title,
      kind: meta.kind,
      // ドキュメントキャッシュ優先。作成直後・MCP 経由等でまだキャッシュに載っていない
      // ページは WikiMetaSummary 側の mirror にフォールバックする（孤立の誤判定防止）。
      derivedFromNotes: wikiMeta?.derivedFromNotes ?? meta.derivedFromNotes ?? [],
      relatedClaims: extractRelatedClaims(doc),
      bodyPreview: doc ? extractBodyPreview(doc, 240) : "",
      level: meta.kind === "claim" ? meta.level : undefined,
      // topic / answer のメンバー知見・資料数（orphan＝0 件判定用）。それ以外では意味を持たないので省略。
      derivedFromClaims: (meta.kind === "topic" || meta.kind === "answer") ? (wikiMeta?.derivedFromClaims ?? []) : undefined,
      // 矛盾する既存洞察（atom のみ意味を持つ）。detectLocalIssues の contradiction 判定に使う。
      conflictsWith: meta.kind === "atom" ? wikiMeta?.conflictsWith : undefined,
      // Atom の構造（shape）。redundant 判定（LLM lint）に「同じ構造か」のヒントとして渡す。
      shape: meta.kind === "atom" ? meta.shape : undefined,
      lastIngestedAt: wikiMeta?.lastIngestedAt,
      modifiedAt: file.modifiedTime,
    });
  }

  return snapshots;
}

/**
 * Wiki ドキュメントから関連 Concept タイトルを抽出する
 */
function extractRelatedClaims(doc: GraphiumDocument | null | undefined): string[] {
  if (!doc) return [];
  const page = doc.pages[0];
  if (!page) return [];

  const concepts: string[] = [];
  for (const link of page.knowledgeLinks ?? []) {
    if (link.targetNoteId && link.type === "reference") {
      concepts.push(link.targetNoteId);
    }
  }
  return concepts;
}

// ── 構造化インデックス ──

export type WikiIndexEntry = {
  id: string;
  title: string;
  kind: WikiKind;
  /** 本文先頭のプレビュー（1ノート1知見前提で sections は廃止） */
  bodyPreview: string;
  /** Concept のとき principle / finding / bridge */
  level?: "principle" | "finding" | "bridge";
  derivedFromNotes: string[];
  relatedClaims: string[];
  modifiedAt: string;
};

/**
 * LLM が参照可能な構造化 Wiki インデックスを構築する
 * Retriever のコンテキストに注入して、LLM が Wiki 全体像を把握できるようにする
 */
export function buildWikiIndex(
  wikiFiles: { id: string; modifiedTime: string }[],
  wikiMetas: Map<string, WikiMetaSummary>,
  getCachedDoc: (id: string) => GraphiumDocument | null | undefined,
): WikiIndexEntry[] {
  const entries: WikiIndexEntry[] = [];

  for (const file of wikiFiles) {
    const meta = wikiMetas.get(file.id);
    if (!meta) continue;

    const doc = getCachedDoc(`wiki:${file.id}`);

    entries.push({
      id: file.id,
      title: meta.title,
      kind: meta.kind,
      bodyPreview: doc ? extractBodyPreview(doc, 200) : "",
      level: meta.kind === "claim" ? meta.level : undefined,
      derivedFromNotes: doc?.wikiMeta?.derivedFromNotes ?? [],
      relatedClaims: extractRelatedClaims(doc),
      modifiedAt: file.modifiedTime,
    });
  }

  return entries;
}

/**
 * Wiki インデックスを LLM 向けテキストにフォーマットする
 */
export function formatWikiIndexForLLM(entries: WikiIndexEntry[]): string {
  if (entries.length === 0) return "";

  // 旧形式の要約（ノート 1 本の要約・生成停止済み）は索引から外し、タイトルだけの一覧にする
  // （892 ページ実測で bodyPreview 込みだと 12.8 万トークンに膨らみ回答が空になった。
  //  プレビュー相当は断片検索（retriever.ts）が別途担うため、索引は 1 ページ 1 行で十分）。
  // 外部資料（pdf: / url: / document:）の要約ページは載せる — 「あの論文に何が書いてあったか」
  // 型の質問で、トピック（概念単位）より先に引くべきページになる。
  const { concepts, syntheses, atoms, topics, sourceSummaries, indexedCount } = groupWikiIndexEntries(entries);

  let text = `## Wiki Index (${indexedCount} pages)\n\n`;

  // 話題（topic）は知見を概念ごとに束ねたページ。Concepts より先に出すことで、
  // LLM が「まずどの話題群があるか」を把握してから個々の Claim を見られるようにする。
  if (topics.length > 0) {
    text += `### Topics (${topics.length})\n`;
    for (const t of topics) {
      text += `- **${t.title}**\n`;
    }
    text += "\n";
  }

  // 資料の要約ページは資料単位（1 資料 1 ページ）。タイトルは資料名そのもの。
  if (sourceSummaries.length > 0) {
    text += `### Source summaries (${sourceSummaries.length}) — one page per ingested document, titled by the document\n`;
    for (const s of sourceSummaries) {
      text += `- **${s.title}**\n`;
    }
    text += "\n";
  }

  if (concepts.length > 0) {
    text += `### Concepts (${concepts.length})\n`;
    for (const c of concepts) {
      const tag = c.level ? ` [${c.level}]` : "";
      text += `- **${c.title}**${tag}\n`;
    }
    text += "\n";
  }

  if (syntheses.length > 0) {
    text += `### Syntheses (${syntheses.length})\n`;
    for (const s of syntheses) {
      text += `- **${s.title}**\n`;
    }
    text += "\n";
  }

  // Atom はノート由来の具体的な観察・データ断片。
  // Concept/Synthesis と並べて LLM が選べるようにする（質問によっては
  // atom が一次ソースとして最も適切な引用元になる）。
  if (atoms.length > 0) {
    text += `### Atoms (${atoms.length})\n`;
    for (const a of atoms) {
      text += `- **${a.title}**\n`;
    }
  }

  return text;
}

/** 一覧に載せるページを種別ごとに分ける（旧形式の要約は載せない。formatWikiIndexForLLM の注記を参照） */
function groupWikiIndexEntries(entries: WikiIndexEntry[]) {
  const concepts = entries.filter((e) => e.kind === "claim");
  const syntheses = entries.filter((e) => e.kind === "synthesis");
  const atoms = entries.filter((e) => e.kind === "atom");
  const topics = entries.filter((e) => e.kind === "topic");
  const sourceSummaries = entries.filter((e) => e.kind === "summary" && e.derivedFromNotes.some(isSummarySourceId));
  const indexedCount = topics.length + concepts.length + syntheses.length + atoms.length + sourceSummaries.length;
  return { concepts, syntheses, atoms, topics, sourceSummaries, indexedCount };
}

/**
 * 題の一覧を「全部そのまま」渡す上限（字数）。これ以下なら formatWikiIndexForLLM の文面を 1 字も変えない。
 * 一覧は 1 ページ 1 行で、ページ数に比例して増える。4,466 ページの実測（2026-12-15）で
 * 174,286 字・約 10.6 万トークンになった。アプリでは、あいさつ 1 回の入力が約 12.4 万トークンで、
 * 入力の上限が約 13 万のモデルでは、あと少しで送れなくなるところだった（絞ったあとは約 4.7 万）。
 * 日本語の題は 1 字 ≒ 0.6 トークンなので、32,000 字 ≒ 約 2 万トークン。
 */
export const WIKI_INDEX_FULL_CHARS = 32_000;
/**
 * 全部は渡せないときに、見取り図（トピックと資料の要約の題）を全部載せる上限（字数）。
 * これも超えたら、見取り図も質問に近いものだけにする。
 */
export const WIKI_INDEX_OVERVIEW_CHARS = 24_000;
/** 全部は渡せないときに載せる「質問に近い題」の件数（知見・洞察などをまとめて数える） */
export const WIKI_INDEX_NEAR_TITLES = 150;

function wikiIndexLine(e: WikiIndexEntry): string {
  const tag = e.kind === "claim" && e.level ? ` [${e.level}]` : "";
  return `- **${e.title}**${tag}\n`;
}

/**
 * 質問に近い順に n 件選ぶ。順位の付いたページ（検索の候補）を先に、足りない分は更新の新しい順で埋める
 * （検索が何も返さない・埋め込みが使えないときでも、空にしない）
 */
function pickNearest(pool: WikiIndexEntry[], rank: ReadonlyMap<string, number>, n: number): WikiIndexEntry[] {
  const ranked = pool.filter((e) => rank.has(e.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  if (ranked.length >= n) return ranked.slice(0, n);
  const rest = pool
    .filter((e) => !rank.has(e.id))
    .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0));
  return [...ranked, ...rest.slice(0, n - ranked.length)];
}

const WIKI_INDEX_GROUPS: { kind: WikiKind; heading: string }[] = [
  { kind: "topic", heading: "Topics" },
  { kind: "summary", heading: "Source summaries" },
  { kind: "claim", heading: "Concepts" },
  { kind: "synthesis", heading: "Syntheses" },
  { kind: "atom", heading: "Atoms" },
];

/** 選んだページを種別ごとに並べる（種別の中は選んだ順＝質問に近い順） */
function renderPicked(picked: WikiIndexEntry[], totals: ReadonlyMap<WikiKind, number>): string {
  let text = "";
  for (const { kind, heading } of WIKI_INDEX_GROUPS) {
    const rows = picked.filter((e) => e.kind === kind);
    if (rows.length === 0) continue;
    text += `### ${heading} (${rows.length} of ${totals.get(kind) ?? rows.length} shown)\n`;
    for (const e of rows) text += wikiIndexLine(e);
    text += "\n";
  }
  return text;
}

/**
 * チャットに渡す題の一覧を、質問に合わせて組み立てる。
 *
 * - 全部で WIKI_INDEX_FULL_CHARS 以下: 今までどおり全部（overview に入れ、nearby は空）
 * - 超えたら: トピックと資料の要約の題は全部（見取り図）、知見・洞察などの題は質問に近い
 *   WIKI_INDEX_NEAR_TITLES 件だけ。見取り図も WIKI_INDEX_OVERVIEW_CHARS を超えたら、同じく近いものだけ
 *
 * 絞るのは「題だけの一覧」で、検索で拾った本文（<knowledge> / <notes>）は変えない。
 * 省いた件数は文面に書く（黙って削らない）。overview は質問をまたいで変わらないように作る
 * （Anthropic のキャッシュが効く前半。anthropic-prompt-cache.ts）。
 *
 * rankedIds は質問に近い順のページ id（retriever の検索の候補）。
 */
export function formatWikiIndexForQuery(entries: WikiIndexEntry[], rankedIds: readonly string[]): WikiIndexForQuery {
  const full = formatWikiIndexForLLM(entries);
  if (full.length <= WIKI_INDEX_FULL_CHARS) return { overview: full, nearby: "" };

  const { concepts, syntheses, atoms, topics, sourceSummaries, indexedCount } = groupWikiIndexEntries(entries);
  const rank = new Map<string, number>();
  rankedIds.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  const totals = new Map<WikiKind, number>([
    ["topic", topics.length], ["summary", sourceSummaries.length],
    ["claim", concepts.length], ["synthesis", syntheses.length], ["atom", atoms.length],
  ]);

  const overviewPool = [...topics, ...sourceSummaries];
  const overviewChars = overviewPool.reduce((sum, e) => sum + wikiIndexLine(e).length, 0);
  const overviewFits = overviewChars <= WIKI_INDEX_OVERVIEW_CHARS;
  const detailPool = [...concepts, ...syntheses, ...atoms];

  let overview = `## Wiki Index (${indexedCount} pages)\n\n`;
  if (overviewFits) {
    overview += "There are too many pages to list every title. Topics and source summaries are all listed here. "
      + "For the other kinds, only the titles closest to the question are listed in the next block.\n";
  } else {
    overview += "There are too many pages to list every title. Only the titles closest to the question are listed in the next block.\n";
  }
  overview += "A title that is not listed may still exist: never conclude that the user has nothing on a subject because its title is missing here.\n\n";
  if (overviewFits) {
    // 題の並びは formatWikiIndexForLLM と同じ（トピック → 資料の要約）
    if (topics.length > 0) {
      overview += `### Topics (${topics.length})\n`;
      for (const t of topics) overview += wikiIndexLine(t);
      overview += "\n";
    }
    if (sourceSummaries.length > 0) {
      overview += `### Source summaries (${sourceSummaries.length}) — one page per ingested document, titled by the document\n`;
      for (const s of sourceSummaries) overview += wikiIndexLine(s);
      overview += "\n";
    }
  }

  const picked = [
    ...(overviewFits ? [] : pickNearest(overviewPool, rank, WIKI_INDEX_NEAR_TITLES)),
    ...pickNearest(detailPool, rank, WIKI_INDEX_NEAR_TITLES),
  ];
  let nearby = "";
  if (picked.length > 0) {
    const listed = (overviewFits ? overviewPool.length : 0) + picked.length;
    // 順位の付いた題が 1 つも無いとき（あいさつ・検索が何も返さない）は「近い」と書かない
    const anyRanked = picked.some((e) => rank.has(e.id));
    nearby = (anyRanked
      ? "## Wiki Index — titles closest to this question\n\n"
        + `${indexedCount - listed} other pages are not listed. Closest first; when too few are close, the most recently updated pages fill the rest.\n\n`
      : "## Wiki Index — recently updated titles\n\n"
        + `Nothing in the knowledge matched this message, so these are the most recently updated pages. ${indexedCount - listed} other pages are not listed.\n\n`)
      + renderPicked(picked, totals);
  }
  return { overview: overview.trimEnd(), nearby: nearby.trimEnd() };
}

// ── Discovery 共通: embedding ベースの post-filter（重複検出の safety net） ──

/** partitionCandidatesByEmbedding の戻り値 */
export type CandidatePartition<T> = {
  /** 重複と判定されなかった候補（新規作成に回す） */
  kept: T[];
  /** 既存同 kind ドキュメントとの重複と判定された候補。
   *  matchedDocId は最も類似度が高かった既存ドキュメントの ID —
   *  Atom なら reinforceAtomWithClaims でその Atom の支持 Claim として取り込める。 */
  duplicates: { candidate: T; matchedDocId: string; score: number }[];
};

/**
 * Atom / Synthesis の discovery 候補を、既存同 kind ドキュメントとの embedding 類似度で
 * 「新規（kept）」と「重複『候補』（duplicates + 一致先 ID）」に分割する。
 * LLM プロンプトベースの "Existing titles" 重複防止に対する安全網。
 *
 * **これは候補探しであって、同じかどうかの判定ではない。** embedding は否定・方向の
 * 違い（「下がる」vs「上がる」）に鈍く、閾値超えを機械的に「重複」扱いすると矛盾する
 * 洞察が支持として統合され、矛盾が合意に見える事故が起きる。ここで拾った duplicates は
 * 必ず judgeAtomDuplicates / resolveAtomDuplicates（LLM 判定: same / contradiction /
 * different）を通してから振り分けること — reinforceAtomWithClaims に直接渡さない。
 *
 * 設計の意図:
 *   - embedding モデル必須にはしない。モデルが無い / API が失敗したら **全て kept**（fail-open）。
 *     「モデルが無い」の判定はサーバーの応答（!res.ok）で行う — かつては
 *     `getEmbeddingLLMModel()`（ブラウザの localStorage）が undefined かどうかで
 *     クライアント側から早期に判定していたが、デスクトップ版はモデルをサーバー
 *     （sidecar）に保存し localStorage は常に空のため、この関数がデスクトップ版で
 *     一度も動いていなかった（embedWikiSections / denseWikiSearch と同じ形に揃えた）。
 *   - 既存が空 / 候補が空のときは即返す（embedding API を叩かない）。
 *   - 類似度はセクション単位で計算され、同 kind の任意のセクションと閾値超えしたら候補。
 */
export async function partitionCandidatesByEmbedding<T extends { title: string; body: string }>(
  candidates: T[],
  existingSameKindDocIds: Set<string>,
  threshold = 0.9,
): Promise<CandidatePartition<T>> {
  if (candidates.length === 0 || existingSameKindDocIds.size === 0) {
    return { kept: candidates, duplicates: [] };
  }

  try {
    // 各候補の title + body を埋め込む（このパソコンのモデルか API かは embedTexts が決める）
    const r = await embedTexts(candidates.map((c) => `${c.title}\n\n${c.body}`), "passage");
    if (!r.ok) {
      // fail-open は維持しつつ、重複判定が素通しになっていることを可視化する
      notifyEmbeddingFailure(r.error);
      return { kept: candidates, duplicates: [] };
    }

    // 既存同 kind ドキュメントの中で類似度 > threshold のものがあれば duplicate
    const TOP_K = 3;
    const kept: T[] = [];
    const duplicates: CandidatePartition<T>["duplicates"] = [];
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const vector = r.vectors[i];
      if (!vector || vector.length === 0) {
        kept.push(candidate); // ベクトル取れず → 素通し
        continue;
      }
      // modelVersion は今回の埋め込みで実際に使ったモデル版（埋め込み側が返す）。
      // 取れなければ既存索引と一致しない安全側の空文字列
      const results = await embeddingStore.searchByVector(vector, TOP_K, r.modelVersion);
      const best = results
        .filter((r) => existingSameKindDocIds.has(r.documentId) && r.score > threshold)
        .sort((a, b) => b.score - a.score)[0];
      if (best) {
        duplicates.push({ candidate, matchedDocId: best.documentId, score: best.score });
      } else {
        kept.push(candidate);
      }
    }
    return { kept, duplicates };
  } catch (err) {
    console.warn("partitionCandidatesByEmbedding failed, falling through:", err);
    notifyEmbeddingFailure(err);
    return { kept: candidates, duplicates: [] }; // fail-open
  }
}

/**
 * @deprecated 呼び出し側が重複の一致先を使わない場合の互換ラッパ。
 * 新規コードは partitionCandidatesByEmbedding を使う。
 */
export async function dedupCandidatesByEmbedding<T extends { title: string; body: string }>(
  candidates: T[],
  existingSameKindDocIds: Set<string>,
  threshold = 0.9,
): Promise<T[]> {
  const { kept } = await partitionCandidatesByEmbedding(candidates, existingSameKindDocIds, threshold);
  return kept;
}

/** 洞察（Atom）重複判定 1 件の判定結果（サーバー /judge-atom-duplicates と対応） */
export type AtomDuplicateVerdict = "same" | "contradiction" | "different";
export type AtomDuplicateJudgeVerdict = {
  index: number;
  existingId: string;
  verdict: AtomDuplicateVerdict;
  reason: string;
};

/**
 * embedding で見つかった Atom 重複「候補」を LLM に判定させる（同じ / 矛盾 / 別物）。
 * embedding は候補探しに過ぎない — 否定・方向の違いに鈍く、矛盾を統合してしまう
 * 事故があったため、最終判定はここで行う（越境転移(transfer)判定と同じ流儀）。
 *
 * fail-closed: API 失敗・壊れた出力・判定が返らなかった対は呼び出し側で "different" 扱いに
 * 倒す（このヘルパー自体は空配列を返すだけ — 「統合しない」判断は呼び出し側の責務）。
 */
export async function judgeAtomDuplicates(
  pairs: { candidate: { title: string; body: string }; existing: { id: string; title: string; body: string } }[],
  language: string,
  options?: { model?: string; signal?: AbortSignal },
): Promise<AtomDuplicateJudgeVerdict[]> {
  if (pairs.length === 0) return [];
  try {
    // ヘッダーと body.model を同じモデルから作る（#1082 と同じ形。呼び出し元が
    // options.model を渡すのに、ヘッダーだけ設定の洞察モデルのままだと Web 版で
    // 別モデルへ黙って回ってしまう）
    // 重複の判定は軽い処理の段（2026-11-14 に高度から移した。10B 級でも正答率 1.00）
    const { headers, body: modelBody } = wikiModelRequest("light", options?.model);
    const res = await fetch(`${apiWiki()}/judge-atom-duplicates`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        pairs,
        language,
        ...modelBody,
      }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) {
      console.warn("judgeAtomDuplicates failed (fail-closed: different 扱い):", res.status);
      return [];
    }
    const data = (await res.json()) as { verdicts?: AtomDuplicateJudgeVerdict[] };
    return data.verdicts ?? [];
  } catch (err) {
    console.warn("judgeAtomDuplicates failed (fail-closed: different 扱い):", err);
    return [];
  }
}

/** resolveAtomDuplicates の戻り値 */
export type AtomDuplicateResolution<T> = {
  /** "different" 判定（新規作成に回す候補） */
  different: T[];
  /** "same" 判定（既存 Atom への支持追加に回す） */
  same: { candidate: T; matchedDocId: string; score: number }[];
  /**
   * "contradiction" 判定（新しい Atom を別に作った上で、双方の conflictsWith に
   * 互いの ID を書く必要がある候補）。newAtomId は呼び出し側が新規作成後に埋める。
   */
  contradiction: { candidate: T; matchedDocId: string; score: number }[];
};

/**
 * partitionCandidatesByEmbedding の duplicates（embedding が見つけた「候補」）を、
 * LLM 判定（judgeAtomDuplicates）で same / contradiction / different に振り分ける
 * 共通ヘルパー。3 箇所の discovery 呼び出しがこれを通す。
 *
 * loadExisting は既存 Atom の title/body を取得するコールバック（呼び出し側の
 * loadDoc を渡す）。取得できない候補は安全側の "different" に倒す。
 */
export async function resolveAtomDuplicates<T extends { title: string; body: string }>(
  duplicates: { candidate: T; matchedDocId: string; score: number }[],
  loadExisting: (docId: string) => Promise<{ title: string; body: string } | null>,
  language: string,
  options?: { model?: string; signal?: AbortSignal },
): Promise<AtomDuplicateResolution<T>> {
  if (duplicates.length === 0) return { different: [], same: [], contradiction: [] };

  // 既存 Atom の title/body を取得できた対だけをジャッジに送る。取得できない対は
  // 判定不能として fail-closed で "different" に回す（統合しない側に倒す）。
  const withExisting: { dup: (typeof duplicates)[number]; existing: { title: string; body: string } }[] = [];
  const unresolvable: T[] = [];
  for (const dup of duplicates) {
    const existing = await loadExisting(dup.matchedDocId);
    if (existing) {
      withExisting.push({ dup, existing });
    } else {
      unresolvable.push(dup.candidate);
    }
  }

  if (withExisting.length === 0) {
    return { different: unresolvable, same: [], contradiction: [] };
  }

  const pairs = buildAtomDuplicateJudgePairs(withExisting);
  const verdicts = await judgeAtomDuplicates(pairs, language, options);
  return splitAtomDuplicateVerdicts(withExisting, verdicts, unresolvable);
}

/** 重複判定ジャッジに送る対を組む（resolveAtomDuplicates と MCP の洞察ツールで共用） */
export function buildAtomDuplicateJudgePairs<T extends { title: string; body: string }>(
  withExisting: { dup: { candidate: T; matchedDocId: string }; existing: { title: string; body: string } }[],
): { candidate: { title: string; body: string }; existing: { id: string; title: string; body: string } }[] {
  return withExisting.map(({ dup, existing }) => ({
    candidate: { title: dup.candidate.title, body: dup.candidate.body },
    existing: { id: dup.matchedDocId, title: existing.title, body: existing.body },
  }));
}

/**
 * ジャッジの答えを same / contradiction / different に振り分ける純関数（resolveAtomDuplicates と共用）。
 * 判定が取れない対は fail-closed で "different"（黙って統合しない側に倒す）。
 * unresolvable は既存側を読めず判定に送れなかった候補（different に回す）
 */
export function splitAtomDuplicateVerdicts<T extends { title: string; body: string }>(
  withExisting: { dup: { candidate: T; matchedDocId: string; score: number } }[],
  verdicts: AtomDuplicateJudgeVerdict[],
  unresolvable: T[] = [],
): AtomDuplicateResolution<T> {
  const different: T[] = [...unresolvable];
  const same: AtomDuplicateResolution<T>["same"] = [];
  const contradiction: AtomDuplicateResolution<T>["contradiction"] = [];
  withExisting.forEach(({ dup }, i) => {
    const v = verdicts.find((r) => r.index === i + 1) ?? verdicts[i];
    if (!v || v.verdict === "different") {
      different.push(dup.candidate);
    } else if (v.verdict === "same") {
      same.push(dup);
    } else {
      contradiction.push(dup);
    }
  });
  return { different, same, contradiction };
}

// ── Atom（実験的レイヤ）──

export type AtomCandidate = {
  title: string;
  body: string;
  derivedFromClaims: string[];
  /** 上流 Concept のタイトル（id と同じ並びで対応）。@リンク描画用。 */
  derivedFromConceptTitles: string[];
  confidence: number;
  /** 推論的役割（提案 v4 Phase 1.2）。LLM 推定。undefined でも従来通り。 */
  atomType?: import("../../lib/document-types").AtomType;
  /** 関係の形（form＝構造写像の軸のリーフ、decompose→shape→abstract） */
  shape?: import("../../lib/document-types").AtomShape;
  /** 関係の形の上位軸（family）。form を真実源に決定論導出（route 側で補正済み）。 */
  shapeFamily?: import("../../lib/document-types").ShapeFamily;
  /** 越境転移（ジャッジ検証済みのみ。妥当な転移が無ければ undefined） */
  transfer?: import("../../lib/document-types").AtomTransfer;
  /**
   * フォール検証で derivedFromClaims から外された Claim 数（transport-only、非永続）。
   * >0 = 束ねた Claim の一部が同じ shape でないと判定され除外された。
   */
  foldDroppedClaims?: number;
  /** Phase η: 入力 Claim の最低 status を継承した epistemicStatus */
  epistemicStatus?: import("../../lib/document-types").EpistemicStatus;
  /** Phase γ: 2+ Claim 共通の Toulmin Rebuttal が Atom 層に伝播したもの */
  rebuttalConditions?: string[];
  /** Phase δ: Atom 間 dimensional 関係（axial coding）。0-3 件、parser 側で fixed vocabulary を検証済み。 */
  relatedAtoms?: import("../../lib/document-types").AtomRelation[];
  // PR-B4.5: procedureContext は Atom には持たない（砂時計のくびれ）
  // Toulmin の backing / modalQualifier も Atom には持たない（Claim 層のみ）
};

/**
 * 既存の洞察への補強の申し出（atomizer が「この知見は既存の洞察の規則の事例だ」と名指ししたもの）。
 * まだ審査していない — judgeAtomReinforcements を通してから reinforceAtomWithClaims に渡すこと。
 */
export type AtomReinforcementProposal = { atomId: string; claimIds: string[] };

export type AtomizeResult = {
  atoms: AtomCandidate[];
  /** 既存の洞察への補強の申し出。existingAtoms を渡した呼び出しでだけ返る */
  reinforcements?: AtomReinforcementProposal[];
  model?: string;
};

/**
 * 複数の Concept を入力し、Concept をまたいで現れる共通抽象（Atom）の候補を 0〜N 件返す。
 * 既存 Atom のタイトル一覧を渡すと重複提案を抑える。
 * experimental.atomLayer 有効時にクライアントから呼ぶ。
 */
export async function atomizeConcepts(
  concepts: ClaimSnapshot[],
  language: string,
  options?: {
    existingAtomTitles?: string[];
    /**
     * 既存の洞察（id と題）。渡すと、束の中の知見が既存の洞察と同じ規則を言っているとき、
     * 新しい洞察にせず「補強の申し出」（AtomizeResult.reinforcements）として返る。
     * 発見（discovery）の呼び出しはこちらを使う。再生成のように補強を受け取らない呼び出しは渡さない
     */
    existingAtoms?: { id: string; title: string }[];
    model?: string;
    signal?: AbortSignal;
  },
): Promise<AtomizeResult> {
  // 単一ソース Atom は #459 で許可済み（route は concepts >= 1 を受ける）。
  // ここで < 2 を弾くと regenerate の単一ソース re-lift が無言で失敗するため、空のときだけ弾く。
  if (concepts.length < 1) return { atoms: [] };
  // ヘッダーと body.model を同じモデルから作る（#1082 と同じ形。呼び出し元が
  // options.model を渡すのに、ヘッダーだけ設定の洞察モデルのままだと Web 版で
  // 別モデルへ黙って回ってしまう）
  const { headers, body: modelBody } = wikiModelRequest("precise", options?.model);
  const res = await fetch(`${apiWiki()}/atomize`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      concepts,
      ...(options?.existingAtomTitles ? { existingAtomTitles: options.existingAtomTitles } : {}),
      ...(options?.existingAtoms ? { existingAtoms: options.existingAtoms } : {}),
      language,
      ...modelBody,
    }),
    // 中断シグナル。fetch を切るとサーバー側の c.req.raw.signal も発火し、
    // LLM 呼び出しごと止まる（wiki.ts の /atomize が abortSignal を配線済み）。
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Atomize API failed (${res.status}): ${detail.slice(0, 200) || "no body"}`);
  }
  // サーバーは内部例外時 200 + { atoms: [], error: "...", code? } を返すため、ここでも検出する
  const data = await res.json() as AtomizeResult & { error?: string; code?: string };
  if (data.error) {
    const err = new Error(`Atomize failed on server: ${data.error}`);
    // code があれば Error に載せる（localizeAiError が i18n 文言に変換する）
    if (typeof data.code === "string") (err as Error & { code?: string }).code = data.code;
    throw err;
  }
  return data;
}

/**
 * 補強の申し出を審査にかける（サーバー /judge-atom-reinforcements と対応）。
 * 既存の洞察の題・形・本文と、足そうとしている知見を並べて、その洞察の規則の事例だと
 * 確かめられた知見だけを返す。
 *
 * fail-closed: API の失敗・壊れた出力・答えの無い申し出は返さない（＝足さない）。
 * 既存の洞察に、確かめていない支持を書き足さないため。
 */
export async function judgeAtomReinforcements(
  items: {
    atomId: string;
    title: string;
    shape?: string;
    body: string;
    claims: { id: string; title: string; preview: string }[];
  }[],
  language: string,
  options?: { model?: string; signal?: AbortSignal },
): Promise<AtomReinforcementProposal[]> {
  if (items.length === 0) return [];
  try {
    const { headers, body: modelBody } = wikiModelRequest("precise", options?.model);
    const res = await fetch(`${apiWiki()}/judge-atom-reinforcements`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items, language, ...modelBody }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) {
      console.warn("judgeAtomReinforcements failed (fail-closed: 足さない):", res.status);
      return [];
    }
    const data = (await res.json()) as { reinforcements?: AtomReinforcementProposal[] };
    return data.reinforcements ?? [];
  } catch (err) {
    console.warn("judgeAtomReinforcements failed (fail-closed: 足さない):", err);
    return [];
  }
}

/**
 * derivedFromClaims から自己参照 ID を除外する。
 * note-app.tsx の Atom re-lift 経路（既存 derivedFromClaims を温存しつつ
 * 再生成する処理）が使う。過去バグ由来で自 ID が紛れ込んでいても、
 * 再生成のたびに引き継がないための共通フィルタ。
 */
export function filterSelfFromDerivedFromClaims(claimIds: string[], selfNoteId: string): string[] {
  return claimIds.filter((id) => id !== selfNoteId);
}

/**
 * AtomCandidate から GraphiumDocument を構築する。
 * Atom は Zettel 1 アイデアなので、本文は短い段落のみ。見出しは付けない。
 */
export function buildAtomDocument(
  candidate: AtomCandidate,
  model: string | null,
  language?: string,
  /** 再生成（re-lift）時、この Atom 自身のファイル ID。derivedFromClaims に
   *  自 ID が紛れていても knowledgeLinks 化しない（自己参照の生成抑止） */
  selfId?: string,
): GraphiumDocument {
  const now = new Date().toISOString();
  const blocks: any[] = candidate.body
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter((para) => para.length > 0)
    .map((para) => ({
      id: crypto.randomUUID(),
      type: "paragraph",
      props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
      content: [{ type: "text", text: para, styles: {} }],
      children: [],
    }));

  // Source Claims セクション
  const knowledgeLinks: any[] = [];
  if (candidate.derivedFromClaims.length > 0) {
    blocks.push({
      id: crypto.randomUUID(),
      type: "heading",
      props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
      content: [{ type: "text", text: "Source Claims", styles: {} }],
      children: [],
    });
    for (let i = 0; i < candidate.derivedFromClaims.length; i++) {
      const conceptId = candidate.derivedFromClaims[i];
      // 自己参照の生成抑止: derivedFromClaims に自 ID（re-lift 時の温存漏れ等）が
      // 紛れていても、自分自身を引用する knowledgeLink は作らない
      if (selfId && conceptId === selfId) continue;
      // タイトルが取れない場合は ID にフォールバックするが、これは index 不整合のサインなので
      // 実運用ではほぼ起きない想定
      const conceptTitle = candidate.derivedFromConceptTitles?.[i] ?? conceptId;
      const blockId = crypto.randomUUID();
      blocks.push({
        id: blockId,
        type: "bulletListItem",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [
          { type: "text", text: `@🤖 ${conceptTitle}`, styles: { textColor: "blue" } },
        ],
        children: [],
      });
      knowledgeLinks.push({
        id: crypto.randomUUID(),
        sourceBlockId: blockId,
        targetBlockId: "",
        targetNoteId: conceptId,
        type: "reference",
        layer: "knowledge",
        createdBy: "ai",
      });
    }
  }

  const wikiMeta: WikiMeta = {
    kind: "atom",
    derivedFromNotes: [],
    derivedFromChats: [],
    derivedFromClaims: candidate.derivedFromClaims,
    generatedAt: now,
    generatedBy: { model: model ?? "unknown", version: "1.0.0" },
    lastIngestedAt: now,
    language: language ?? undefined,
    confidence: candidate.confidence,
    // Phase 1.2: Atom の推論的役割（LLM 推定。undefined でも従来通り動作）
    atomType: candidate.atomType,
    // 構造的抽象: 関係の形（form=shape / 上位軸=shapeFamily）と越境転移（ジャッジ検証済みのみ）
    // shapeFamily は form から決定論導出できるが、明示保存して読み出しコストを省く。
    // 注: foldDroppedClaims は transport-only（診断用カウント）なので永続化しない。
    shape: candidate.shape,
    shapeFamily: candidate.shapeFamily,
    transfer: candidate.transfer,
    // Phase η: source Claim から継承した最低 status（lowest-status inheritance, parser 側で強制）
    epistemicStatus: candidate.epistemicStatus,
    // Phase γ: 2+ Claim 共通の Rebuttal を Atom 層に伝播したもの。Atom には backing / modalQualifier は持たない。
    rebuttalConditions:
      candidate.rebuttalConditions && candidate.rebuttalConditions.length > 0
        ? candidate.rebuttalConditions
        : undefined,
    // Phase δ: Atom 間 dimensional 関係（axial coding）。Atomizer parser でサニタイズ + 上限 3 済み。
    // 後段の cross-update 等で title → 正式 atomId 解決が行われる前提で、ここではそのまま保存する。
    relatedAtoms:
      candidate.relatedAtoms && candidate.relatedAtoms.length > 0
        ? candidate.relatedAtoms
        : undefined,
    // PR-B4.5: procedureContext は Atom に持たない（context-stripped）
  };

  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: candidate.title,
    pages: [{
      id: "main",
      title: candidate.title,
      blocks,
      labels: {},
      provLinks: [],
      knowledgeLinks,
    }],
    source: "ai",
    wikiMeta,
    generatedBy: {
      agent: "ai",
      sessionId: `wiki-atomize-${now}`,
      model: model ?? undefined,
    },
    createdAt: now,
    modifiedAt: now,
  });
}

/**
 * Atom の「支持追加（reinforcement）」— Atom の成長経路。
 *
 * discovery が既存 Atom と重複する候補を出したとき、従来は候補ごと捨てていた
 * （新しい Claim 群と既存 Atom の対応が失われる）。代わりに、候補が依拠していた
 * Claim のうち既存 Atom がまだ知らないものを derivedFromClaims に取り込む。
 *
 * 本文には触れない — 「保存より再生成優先」の設計に合わせて、育った支持集合は
 * 次の re-lift / regenerate（derivedFromClaims を温存して使う）で本文に反映される。
 * 新しい支持 Claim が無ければ null（保存不要）。
 */
export function reinforceAtomWithClaims(
  existingDoc: GraphiumDocument,
  /**
   * epistemicStatus は足す知見の最低の確からしさ（分かるときだけ渡す）。洞察の確からしさは
   * 依拠する知見の最低値を継ぐ決まりなので、足す知見のほうが低ければ洞察も下げる（上げはしない）。
   * 既存の洞察に確からしさが無い（旧データ）ときは付けない。
   */
  candidate: Pick<AtomCandidate, "derivedFromClaims"> & { epistemicStatus?: EpistemicStatus },
): { doc: GraphiumDocument; addedClaimIds: string[] } | null {
  if (existingDoc.wikiMeta?.kind !== "atom") return null;
  const known = new Set(existingDoc.wikiMeta.derivedFromClaims ?? []);
  // LLM 出力の sourceConceptIds は同一 ID を重複列挙し得るので候補側も dedupe する
  const fresh = [
    ...new Set((candidate.derivedFromClaims ?? []).filter((id) => id && !known.has(id))),
  ];
  if (fresh.length === 0) return null;
  const now = new Date().toISOString();
  const currentStatus = existingDoc.wikiMeta.epistemicStatus;
  const epistemicStatus =
    currentStatus && candidate.epistemicStatus
      ? lowestEpistemicStatus([currentStatus, candidate.epistemicStatus])
      : currentStatus;
  return {
    doc: {
      ...existingDoc,
      wikiMeta: {
        ...existingDoc.wikiMeta,
        derivedFromClaims: [...(existingDoc.wikiMeta.derivedFromClaims ?? []), ...fresh],
        ...(epistemicStatus ? { epistemicStatus } : {}),
        lastIngestedAt: now,
      },
      modifiedAt: now,
    },
    addedClaimIds: fresh,
  };
}

/**
 * 矛盾（contradiction）と判定された候補の洞察ページを組む。新しい洞察を別に作り、
 * 既存側の ID を conflictsWith に書く（両方残す）。アプリ（applyAtomDiscoveryResults）と
 * MCP の洞察ツールで共用する。
 */
export function buildContradictingAtomDocument(
  candidate: AtomCandidate,
  existingAtomId: string,
  model: string | null,
  language?: string,
): GraphiumDocument {
  const atomDoc = buildAtomDocument(candidate, model, language);
  atomDoc.wikiMeta = { ...atomDoc.wikiMeta!, conflictsWith: [existingAtomId] };
  return atomDoc;
}

/**
 * 矛盾の相互リンク: 既存の洞察側にも、新しく作った洞察の ID を conflictsWith に足す（片方向にしない）。
 * 既存が洞察でなければ null（書き換えない）。
 */
export function linkExistingAtomConflict(existingDoc: GraphiumDocument, newAtomId: string): GraphiumDocument | null {
  if (existingDoc.wikiMeta?.kind !== "atom") return null;
  const conflicts = new Set(existingDoc.wikiMeta.conflictsWith ?? []);
  conflicts.add(newAtomId);
  return {
    ...existingDoc,
    wikiMeta: { ...existingDoc.wikiMeta, conflictsWith: [...conflicts] },
    modifiedAt: new Date().toISOString(),
  };
}

// ── Topic（話題）──
// 話題 = 知見(claim)を概念ごとに束ねたページ。出典は 話題 → 知見 → ノート の 2 ホップ。
// 砂時計（ノート→知見→洞察）には参加しない。本文はメンバー知見の集合から作られる
// 純関数（前の本文は入力に渡さない）— composeTopicBody / buildTopicDocument を参照。

/** 話題の割り当て判定に使う既存話題の最小情報 */
export type ExistingTopicRef = {
  id: string;
  title: string;
  /** 定義節の先頭文（Karpathy の index.md と同じ「タイトル + 1 行」のための情報。無ければ空） */
  oneLiner?: string;
  /**
   * 新形式トピックの derivedFromNotes（資料 id の一覧）。runSourceTopicStage が
   * 「今回の資料を既に引用済みのトピック」を機械的に見つけるために使う（LLM の
   * 振り分け結果に無くても改訂対象に含める）。旧形式・未取得のときは省略してよい。
   */
  sourceIds?: string[];
  /** answer（回答ページ）を混ぜて渡すときの種別。省略時は topic とみなす。 */
  kind?: "topic" | "answer";
  /** トピックの種類（未分類なら省略。ルーターに「[type: unset]」として見せ、改訂時に付けさせる） */
  topicType?: TopicType;
};

/**
 * Wiki ドキュメントから「1 行」の概要を取り出す（index 用）。
 * 話題ページの "## 定義 / Definition / 정의" 節の先頭文を優先し、無ければ本文最初の非空段落の
 * 先頭文を使う。見つからなければ空文字列（数値上限は設けない — 文の区切りまでをそのまま返す）。
 */
export function extractTopicOneLiner(doc: GraphiumDocument): string {
  const page = doc.pages[0];
  if (!page) return "";
  const blocks = flattenColumns(page.blocks);

  const firstSentence = (text: string): string => {
    const idx = text.search(/[。.!?！？]/);
    return idx === -1 ? text : text.slice(0, idx + 1);
  };

  // "定義" / "Definition" / "정의" 見出し直後の最初の段落を優先する
  let inDefinition = false;
  for (const block of blocks) {
    if (block.type === "heading") {
      const headingText = extractInlineText(block.content).trim();
      if (inDefinition) break; // 定義節の終わり（次の見出しに入った）
      if (/^(定義|Definition|정의)$/i.test(headingText)) inDefinition = true;
      continue;
    }
    if (!inDefinition) continue;
    const t = extractInlineText(block.content).trim();
    if (t) return firstSentence(t);
  }

  // 定義節が見つからなければ、見出しを除いた最初の非空段落を使う
  for (const block of blocks) {
    if (block.type === "heading") continue;
    const t = extractInlineText(block.content).trim();
    if (t) return firstSentence(t);
  }
  return "";
}

/**
 * 話題名の正規化（一致判定専用）。NFKC 正規化・空白（全角含む）全除去・小文字化。
 * 「AI3V合金」と「AI3V 合金」のような内部の空白差だけの表記ゆれも同一視する。
 * 表示用タイトルは常に元の文字列を使う（正規化結果を保存しない）。
 */
export function normalizeTopicTitle(title: string): string {
  return normalizeNfkc(title).replace(/\s+/g, "").toLowerCase();
}

/**
 * 知見の削除時、所属していた話題群の derivedFromClaims から外す。
 * 本文は書き直さない（次の compose / 手動再生成で追従する）。0 件になった話題は
 * そのまま残す（wiki-linter の orphan topic 検出が拾う）。
 */
export function unlinkClaimFromTopic(topicMeta: WikiMeta, claimId: string): WikiMeta {
  const memberIds = topicMeta.derivedFromClaims ?? [];
  if (!memberIds.includes(claimId)) return topicMeta;
  return { ...topicMeta, derivedFromClaims: memberIds.filter((id) => id !== claimId) };
}

/**
 * 話題どうしの統合（既存話題の吸収合併）で、claim 側の topicIds を
 * 旧話題 ID → 新話題 ID に付け替える。旧 ID が無ければ何もしない（冪等）。
 * 新 ID が既に含まれていれば旧 ID を外すだけ（重複させない）。件数に上限は無い。
 */
export function retargetClaimTopicId(claimMeta: WikiMeta, oldTopicId: string, newTopicId: string): WikiMeta {
  const topicIds = claimMeta.topicIds ?? [];
  if (!topicIds.includes(oldTopicId)) return claimMeta;
  const withoutOld = topicIds.filter((id) => id !== oldTopicId);
  const nextTopicIds = withoutOld.includes(newTopicId) ? withoutOld : [...withoutOld, newTopicId];
  return { ...claimMeta, topicIds: nextTopicIds };
}

/**
 * 提案された話題名（と既存話題タイトル）をサーバー（/api/wiki/consolidate-topics）へ渡し、
 * 「提案名 → 正式名」の対応表を得る（名寄せ＝タイトル一致・embedding 類似度の後段）。
 * 統合は最適化であって必須ではない — 失敗時（パース不能・LLM/ネットワークエラー）は
 * 例外を投げず空の対応表を返し、呼び出し側は「統合なし」で続行できるようにする
 * （composeTopicBody と同じ fail-open の方針。nameTopicsForClaims と違い throw しない）。
 * 失敗の理由は onError に渡す（「統合 0 件」を完了として見せないため）。
 */
export async function consolidateTopics(
  proposedTitles: string[],
  existingTopics: ExistingTopicRef[],
  language: string,
  model?: string,
  knowledgeSchema?: string,
  /** 失敗の理由を受け取る（空の対応表を返す前に呼ぶ） */
  onError?: (err: unknown) => void,
): Promise<Record<string, string>> {
  if (proposedTitles.length === 0) return {};
  try {
    // テーマの統合可否はチャットモデルで判断する（ヘッダーと body.model を揃える）
    const { headers, body: modelBody } = wikiModelRequest("light", model);
    const res = await fetch(`${apiWiki()}/consolidate-topics`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        language,
        existingTopics: existingTopics.map((t) => ({ id: t.id, title: t.title, oneLiner: t.oneLiner })),
        proposedTitles,
        ...modelBody,
        ...(knowledgeSchema ? { knowledgeSchema } : {}),
      }),
    });
    if (!res.ok) {
      const err = await aiErrorFromResponse(res, `consolidate-topics failed (${res.status})`);
      console.warn("consolidateTopics failed:", err);
      onError?.(err);
      return {};
    }
    const data = await res.json() as { mapping?: Record<string, string> };
    return data.mapping ?? {};
  } catch (err) {
    console.warn("consolidateTopics failed:", err);
    onError?.(err);
    return {};
  }
}

/** 話題ページの本文・References 構築に渡すメンバー知見の最小情報 */
export type TopicMemberRef = { id: string; title: string };

/** `[[claim:<id>]]` を検出する正規表現（id は空白・`]` を含まない） */
const CLAIM_CITATION_RE = linearRegExp(/\[\[claim:([^\]]+?)\]\]/g, boundedStarts("[[claim:", /\]/, "]]"));

/**
 * Topic Writer が `[[claim:<id>]]` 形式で出した引用を、メンバー知見の現在のタイトルへ
 * 解決してから `[[<title>]]`（既存の parseInlineCitations が解釈する形式）に書き換える。
 * LLM がタイトルを転記ミスする問題を、id ベースの引用にすることで避ける。
 *
 * id が memberClaims に無い（LLM の幻覚・削除後の残骸）場合でも引用ごと落とさない —
 * id を含む文字列として残し、目に見える形にする（プレーンテキストとして表示される）。
 * 旧形式 `[[title]]`（Topic Writer の旧プロンプト出力・過去の保存済み本文）はこの関数の
 * 対象外で、そのまま parseInlineCitations に渡り従来どおりタイトル一致で解決される。
 */
export function resolveTopicClaimCitations(body: string, memberClaims: TopicMemberRef[]): string {
  if (!body) return body;
  const titleById = new Map(memberClaims.map((c) => [c.id, c.title]));
  return body.replace(CLAIM_CITATION_RE, (_match, rawId: string) => {
    const id = rawId.trim();
    const title = titleById.get(id);
    if (title) return `[[${title}]]`;
    // 未知の id: タイトルは分からないが、引用が存在したこと自体を消さずに残す。
    return `[[claim:${id}]]`;
  });
}

// ── 新形式トピック（2026-09〜。資料 id を直接引用。取り込み・再生成・作り直しの全経路で使用） ──

/** 話題ページの本文・References 構築に渡す資料の最小情報（ノート id / "pdf:" 等の外部プレフィックス付き id） */
export type TopicSourceRef = {
  id: string;
  title: string;
  /** 食い違いの節で引用の後ろに添える資料の日付（ノートは作成日 YYYY-MM-DD、論文は年）。
   *  無ければ sourceDateLookup で引く。引けなければ添えない */
  date?: string;
};

/** 引用の題に付けた ⟦P:n⟧ が指すもの。quote = 照合済みの一節、note = 引用の後ろに出す注記 */
export type PassageMark = { quote?: string; note?: string };

/**
 * 資料 id → 日付（ノートの作成日・論文の年）。食い違いの節で、どちらの数字が後に出たかを読む人が
 * 分かるように添える。ノート一覧・素材一覧を持つ note-app が setSourceDateLookup で渡す
 * （資料の題の解決と違い、改訂の経路ごとに配線しないで済むように 1 か所で持つ）。
 */
let sourceDateLookup: ((sourceId: string) => string | undefined) | null = null;
export function setSourceDateLookup(fn: ((sourceId: string) => string | undefined) | null): void {
  sourceDateLookup = fn;
}

/** 引用の題の後ろに付ける一節の目印（`[[題⟦P:n⟧]]`）。一節の文字（* や $ 等）を本文の書式の
 *  解釈に通さないよう、本文には番号だけを置き、一節そのものは別の配列で渡す */
const PASSAGE_MARK_RE = /\u27E6P:(\d+)\u27E7$/;

/**
 * 新形式 Topic Writer が `[[source:<id>]]` 形式で出した引用を、資料の現在のタイトルへ
 * 解決してから `[[<title>]]`（既存の parseInlineCitations が解釈する形式）に書き換える。
 * resolveTopicClaimCitations（旧形式）と同じ理由 — LLM のタイトル転記ミスを id ベースの
 * 引用にすることで避ける。
 *
 * id が sources に無い（LLM の幻覚・削除後の残骸）場合でも引用ごと落とさない —
 * id を含む文字列として残し、目に見える形にする。
 */
export function resolveSourceCitations(body: string, sources: TopicSourceRef[]): string {
  return resolveSourceCitationsWithPassages(body, sources).text;
}

/**
 * resolveSourceCitations と同じ書き換えをし、控えた一節を番号付きの目印（`[[題⟦P:n⟧]]`）で
 * 残す。passages[n] がその一節。convertSectionsToBlocks に passages を渡すと、引用から作る
 * リンク記録（knowledgeLinks）に targetQuote として載る。
 */
export function resolveSourceCitationsWithPassages(
  body: string,
  sources: TopicSourceRef[],
  /** 注記の言語（資料に見つからなかった一節の注記） */
  language?: string,
): { text: string; passages: PassageMark[] } {
  const passages: PassageMark[] = [];
  if (!body) return { text: body, passages };
  const refById = new Map(sources.map((s) => [s.id, s]));
  const unverifiedNote = UNVERIFIED_PASSAGE_NOTE[(language ?? "en").split("-")[0]] ?? UNVERIFIED_PASSAGE_NOTE.en;
  let inDisagreements = false;
  const text = body.split("\n").map((line) => {
    const heading = /^#{1,6}\s/.test(line.trim());
    if (heading) inDisagreements = DISAGREEMENT_HEADING_RE.test(line.trim());
    return line.replace(SOURCE_CITATION_RE, (_match, rawId: string, rawPassage?: string) => {
      const id = rawId.trim();
      const ref = refById.get(id);
      if (!ref) return `[[source:${id}]]`;
      // 食い違いの節だけ、資料の日付を添える（並んだ数字のどちらが後に出たかが分かるように）
      const date = inDisagreements && !heading ? (ref.date ?? sourceDateLookup?.(id)) : undefined;
      // 引用が続くとき日付と次の引用が詰まらないよう後ろにも空白を置く（行末の空白は下で落とす）
      const dateText = date ? ` (${date}) ` : "";
      const { passage, unverified } = splitPassage(rawPassage);
      if (!passage) return `[[${ref.title}]]${dateText}`;
      passages.push(unverified ? { note: unverifiedNote } : { quote: passage });
      return `[[${ref.title}\u27E6P:${passages.length - 1}\u27E7]]${dateText}`;
      // 空白のかたまりの頭からだけ見る（途中からも見ると、行の中の長い空白で 2 乗の時間が掛かる）
    }).replace(/(?<! ) +$/, "");
  }).join("\n");
  return { text, passages };
}

/**
 * 改訂で返った本文の一節を、資料の文字と照らす（AI を使わない）。
 * - 前の本文に同じ資料・同じ一節があれば、そのまま残す（書いたときに照合済み。長い資料を窓に
 *   分けて読むとき、前の窓で控えた一節は今の窓の文字には無いので、前の本文で確かめる）
 * - 今回読んだ資料（source）の新しい一節: source.text に見つからなければ外す
 *   （引用は残す。その文は出典照合で AI が判定する）
 * - 他の資料の新しい一節（AI が写し直して変わった）: 確かめようがないので外す
 * 保存される一節は、すべて資料の文字に実在する — 出典照合の「抜粋は原文と照合済みのものだけ」と同じ約束。
 */
export function verifyCitationPassages(
  previousBody: string,
  body: string,
  /** text = AI に渡した文字（窓）。fullText = 資料の全文（あれば、今読んだ資料の一節はこれと照らす） */
  source: { id: string; text: string; fullText?: string },
): { body: string; unverified: Array<{ sourceId: string; passage: string }>; kept: number } {
  const prevCitations = parseSourceCitations(previousBody).filter((c) => c.passage);
  const key = (id: string, p: string) => `${id}\u0000${p}`;
  const knownVerified = new Set(prevCitations.filter((c) => !c.unverified).map((c) => key(c.sourceId, c.passage!)));
  const knownUnverified = new Set(prevCitations.filter((c) => c.unverified).map((c) => key(c.sourceId, c.passage!)));
  const unverified: Array<{ sourceId: string; passage: string }> = [];
  let kept = 0;
  const isVerified = (id: string, passage: string): boolean => {
    if (id === source.id) {
      // 今読んだ資料: 全文があれば全文と照らす（取り込み直しでノートから消えた一節も、ここで外れる）。
      // 全文が無ければ、前の本文で照合済みの一節（前の窓の分）か、今の窓の文字にあるか
      return source.fullText !== undefined
        ? passageAppearsIn(passage, source.fullText)
        : knownVerified.has(key(id, passage)) || passageAppearsIn(passage, source.text);
    }
    // 他の資料: 読んでいないので、前の本文で照合済みの同じ一節だけを照合済みとして残す
    return knownVerified.has(key(id, passage));
  };
  const next = closeWrappedCitations(body).replace(SOURCE_CITATION_RE, (_whole, rawId: string, rawPassage?: string) => {
    const id = rawId.trim();
    let { passage } = splitPassage(rawPassage);
    if (!passage) return formatSourceCitation(id);
    let ok = isVerified(id, passage);
    // 山かっこの囲みや末尾の余分な ] が付いた一節は、外せば資料にあるときだけ外す
    const bare = ok ? undefined : unwrapPassage(passage);
    if (bare && isVerified(id, bare)) {
      passage = bare;
      ok = true;
    }
    if (ok) { kept++; return formatSourceCitation(id, passage); }
    // 見つからない一節は消さずに印を付けて残す（読む人に見せ、出典照合で確かめる）。
    // 前の本文から持ち越した印は数えない（新しく見つからなくなったものだけを数える）
    if (!knownUnverified.has(key(id, passage))) unverified.push({ sourceId: id, passage });
    return formatSourceCitation(id, passage, true);
  });
  return { body: next, unverified, kept };
}

/**
 * markdown の空の `##` 見出し（次の見出しまで本文が無い見出し）を機械的に除去する純関数。
 * 改訂のたびに LLM が「このトピックには食い違いが無い」等の空見出しを残すことがあり、
 * 保存前にここで畳んでおく。見出し以外の本文（前置き）はそのまま残す。
 *
 * 「空」は見出しの階層で判定する: 次の「同じ段か上の段の見出し」までに本文が 1 行も無いとき。
 * 下の段の見出しの中に本文があれば、その見出しは空ではない（`## 発酵時間` の直後に
 * `### 要点` と本文が続く形 — 手入れの「もの単位にまとめる」が作る節 — を消さないため。
 * 以前は直後の見出しまでしか見ず、こうした親の見出しを消していた）。
 */
export function stripEmptyMarkdownSections(markdown: string): string {
  if (!markdown) return markdown;
  const lines = markdown.split("\n");
  const headingIdx: number[] = [];
  const headingLevel: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+\S/.exec(lines[i]);
    if (m) { headingIdx.push(i); headingLevel.push(m[1].length); }
  }
  if (headingIdx.length === 0) return markdown;
  const isHeadingLine = new Set(headingIdx);

  const removeRanges: [number, number][] = [];
  for (let h = 0; h < headingIdx.length; h++) {
    const start = headingIdx[h];
    // 取り除く範囲は直後の見出しまで（下の段の見出しは、それ自身が空かどうかで別に判定する）
    const end = h + 1 < headingIdx.length ? headingIdx[h + 1] : lines.length;
    // 本文の有無は、同じ段か上の段の次の見出しまでを見る
    let scopeEnd = lines.length;
    for (let k = h + 1; k < headingIdx.length; k++) {
      if (headingLevel[k] <= headingLevel[h]) { scopeEnd = headingIdx[k]; break; }
    }
    let hasContent = false;
    for (let i = start + 1; i < scopeEnd; i++) {
      if (!isHeadingLine.has(i) && lines[i].trim().length > 0) { hasContent = true; break; }
    }
    if (!hasContent) removeRanges.push([start, end]);
  }
  if (removeRanges.length === 0) return markdown;

  const removed = new Set<number>();
  for (const [s, e] of removeRanges) {
    for (let i = s; i < e; i++) removed.add(i);
  }
  const kept = lines.filter((_, i) => !removed.has(i));

  // 見出し除去で空行が積み重なるのを畳む
  const collapsed: string[] = [];
  for (const line of kept) {
    if (line.trim() === "" && collapsed.length > 0 && collapsed[collapsed.length - 1].trim() === "") continue;
    collapsed.push(line);
  }
  while (collapsed.length > 0 && collapsed[0].trim() === "") collapsed.shift();
  while (collapsed.length > 0 && collapsed[collapsed.length - 1].trim() === "") collapsed.pop();
  return collapsed.join("\n");
}

/**
 * 本文（[[source:<id>]] 引用つきの markdown）が今引用している資料 id の集合。
 * 引用の印が 1 つも無い本文（回答ページの未解決の [Source: "題"] だけ等）は null —
 * 「どれも引用していない」と言い切れないので、References の注記を付けない側に倒す。
 */
export function citedSourceIds(markdown: string): Set<string> | null {
  const ids = new Set<string>();
  for (const m of markdown.matchAll(SOURCE_CITATION_RE)) ids.add(m[1].trim());
  return ids.size > 0 ? ids : null;
}

/**
 * 改訂の前後で、今回読んでいない資料（readSourceId 以外）のうち、前は引用していたのに
 * 新しい本文では 1 か所も引用していないもの。あれば、その資料を引いていた前の本文の行も返す
 * （書き直しで残させる文）。新しい資料は別の資料が言ったことを消せない — 食い違いは併記する
 * 決まり（SOURCE_TOPIC_SENTENCE_RULES）を、指示だけでなく機械的に守らせるための検出。
 */
export function droppedOtherSourceCitations(
  previousBody: string,
  nextBody: string,
  readSourceId: string,
): { sourceIds: string[]; lines: string[] } {
  const before = citedSourceIds(previousBody);
  if (!before) return { sourceIds: [], lines: [] };
  const after = citedSourceIds(nextBody) ?? new Set<string>();
  const dropped = [...before].filter((id) => id !== readSourceId && !after.has(id));
  if (dropped.length === 0) return { sourceIds: [], lines: [] };
  const droppedSet = new Set(dropped);
  const lines = previousBody
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && [...l.matchAll(SOURCE_CITATION_RE)].some((m) => droppedSet.has(m[1].trim())));
  return { sourceIds: dropped, lines };
}

/**
 * 資料を読まずに本文を書き直す経路（統合）で、一節を「元の本文のどれかにあった同じ資料・同じ一節」
 * だけに絞る。書き換わった一節は確かめようがないので外す（引用は残す）。
 */
export function keepKnownPassages(previousBodies: string[], body: string): string {
  const prev = previousBodies.flatMap((b) => parseSourceCitations(b)).filter((c) => c.passage);
  const verified = new Set(prev.filter((c) => !c.unverified).map((c) => `${c.sourceId}\u0000${c.passage}`));
  return body.replace(SOURCE_CITATION_RE, (_whole, rawId: string, rawPassage?: string) => {
    const id = rawId.trim();
    const { passage } = splitPassage(rawPassage);
    if (!passage) return formatSourceCitation(id);
    // 元の本文で照合済みの一節だけを照合済みとして残す。それ以外（書き換わった・元から見つからなかった）は印を付ける
    return formatSourceCitation(id, passage, !verified.has(`${id}\u0000${passage}`));
  });
}

/** References の「今の本文では引用していない」注記（ページの言語。無い言語は英語） */
const UNCITED_REFERENCE_NOTE: Record<string, string> = ownTable({
  ja: "（読んだ資料。今の本文では引用していない）",
  en: " (read, but not cited in the current text)",
  ko: " (읽었지만 현재 본문에서는 인용하지 않음)",
});

/**
 * 新形式トピック末尾の References ブロックを構築する。資料 1 件につき 1 行、
 * buildTopicReferenceBlocks（旧形式）と同じ見た目の @リンクにする。
 * 資料は必ずしも AI 生成 wiki ページではない（通常ノート・pdf・url 等）ため、
 * buildTopicReferenceBlocks と違い 🤖 プレフィックスは固定しない。
 *
 * References は「このページを作るのに読んだ資料」すべて（derivedFromNotes と同じ）。
 * 改訂で、ある資料を引く文がすべて消えることがある（取り込み直した資料がもう言っていない等）。
 * その資料も読んだ事実は残し（PROV の記録と揃える）、本文で引用中の資料を先に並べ、
 * 引用していない資料には注記を付けて後ろに回す。一覧が本文より多くを裏づけて見えないように。
 */
function buildSourceReferenceBlocks(
  sources: TopicSourceRef[],
  cited?: Set<string> | null,
  language?: string,
): RelationBlocksResult {
  const blocks: any[] = [];
  const knowledgeLinks: any[] = [];
  if (sources.length === 0) return { blocks, knowledgeLinks };
  const isCited = (id: string) => !cited || cited.has(id);
  const ordered = [...sources.filter((s) => isCited(s.id)), ...sources.filter((s) => !isCited(s.id))];
  const uncitedNote = UNCITED_REFERENCE_NOTE[(language ?? "en").split("-")[0]] ?? UNCITED_REFERENCE_NOTE.en;

  blocks.push({
    id: crypto.randomUUID(),
    type: "heading",
    props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
    content: [{ type: "text", text: "References", styles: {} }],
    children: [],
  });

  for (const source of ordered) {
    const blockId = crypto.randomUUID();
    blocks.push({
      id: blockId,
      type: "bulletListItem",
      props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
      content: [
        { type: "text", text: `@${source.title}`, styles: { textColor: "blue" } },
        ...(isCited(source.id) ? [] : [{ type: "text", text: uncitedNote, styles: { textColor: "gray" } }]),
      ],
      children: [],
    });
    knowledgeLinks.push({
      id: crypto.randomUUID(),
      sourceBlockId: blockId,
      targetBlockId: "",
      targetNoteId: source.id,
      type: "reference",
      layer: "knowledge",
      createdBy: "ai",
    });
  }

  return { blocks, knowledgeLinks };
}

/**
 * 出典つき（[[source:<id>]] 引用）ナレッジページの GraphiumDocument を新規に組み立てる。
 * トピック（話題）・回答（answer）など、資料を直接読んで本文を作る種別すべてに共通する
 * 組み立て。markdown は保存前に stripEmptyMarkdownSections で空見出しを除去し、そのまま
 * wikiMeta.topicMarkdown に正本として保存する（次回改訂の入力・出典照合の要点抽出の元。
 * topicMarkdown という名前だが、トピックに限らず「AI が保守する本文の正本」を指す）。
 * derivedFromNotes に資料 id を積む（claim と同じ意味論・prefix）。derivedFromClaims は
 * この形式では使わないため空配列にする。
 */
export function buildSourceBackedWikiDocument(
  kind: WikiKind,
  title: string,
  markdown: string,
  sources: TopicSourceRef[],
  model: string | null,
  noteIndex?: NoteIndex,
  language?: string,
): GraphiumDocument {
  const now = new Date().toISOString();
  const stripped = stripEmptyMarkdownSections(markdown);
  const { text: resolvedBody, passages } = resolveSourceCitationsWithPassages(stripped, sources, language);
  // References の行と同じ資料一覧から、noteIndex に載らない素材（pdf/url 等）も
  // 本文側の [[タイトル]] 引用をリンク化できるようにする（References とのズレ防止）
  const sourceTitleToId = new Map(sources.map((s) => [s.title, s.id]));
  const converted = convertSectionsToBlocks([{ heading: "", content: resolvedBody }], noteIndex, title, sourceTitleToId, passages);
  const refs = buildSourceReferenceBlocks(sources, citedSourceIds(stripped), language);
  const mentionLinks = buildTitleMentionLinks(kind, stripped, converted.blocks, title, noteIndex);

  const wikiMeta: WikiMeta = {
    kind,
    derivedFromNotes: sources.map((s) => s.id),
    derivedFromChats: [],
    derivedFromClaims: [],
    topicMarkdown: stripped,
    generatedAt: now,
    generatedBy: {
      model: model ?? "unknown",
      version: "1.0.0",
    },
    lastIngestedAt: now,
    language: language ?? undefined,
  };

  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [{
      id: "main",
      title,
      blocks: [...converted.blocks, ...refs.blocks],
      labels: {},
      provLinks: [],
      knowledgeLinks: [...converted.knowledgeLinks, ...refs.knowledgeLinks, ...mentionLinks],
    }],
    source: "ai",
    wikiMeta,
    generatedBy: {
      agent: "ai",
      sessionId: `wiki-${kind}-${now}`,
      model: model ?? undefined,
    },
    createdAt: now,
    modifiedAt: now,
  });
}

/** 互換のためのトピック専用ラッパー（既定 kind: "topic"）。呼び出しは新規には増やさない。 */
export function buildSourceTopicDocument(
  title: string,
  markdown: string,
  sources: TopicSourceRef[],
  model: string | null,
  noteIndex?: NoteIndex,
  language?: string,
): GraphiumDocument {
  return buildSourceBackedWikiDocument("topic", title, markdown, sources, model, noteIndex, language);
}

/**
 * 既存の出典つきナレッジドキュメントの本文を書き直して更新する（改訂・統合・作り直し共通）。
 * rebuildTopicDocument（旧形式トピック）と同じく、書き直しのたびに References を作り直すので
 * 重複しない。出典照合の判定は引き継がない（本文を作り直す系の既存仕様と揃える）。
 * kind は既存 wikiMeta.kind を引き継ぐ（呼び出し側が明示すればそれを優先）。
 * language は本文を書いた言語。渡せば wikiMeta.language をそれに合わせる（本文を書き直した
 * 言語と保存言語がずれないように）。未指定なら既存の言語を引き継ぐ（本文の言語が分からない
 * 経路、例: MCP で外部のエージェントが書いた本文）。
 */
export function rebuildSourceBackedWikiDocument(
  existingDoc: GraphiumDocument,
  markdown: string,
  sources: TopicSourceRef[],
  model: string | null,
  noteIndex?: NoteIndex,
  kind?: WikiKind,
  language?: string,
): GraphiumDocument {
  const now = new Date().toISOString();
  const stripped = stripEmptyMarkdownSections(markdown);
  const { text: resolvedBody, passages } = resolveSourceCitationsWithPassages(
    stripped,
    sources,
    language ?? existingDoc.wikiMeta?.language,
  );
  // References の行と同じ資料一覧から、noteIndex に載らない素材（pdf/url 等）も
  // 本文側の [[タイトル]] 引用をリンク化できるようにする（References とのズレ防止）
  const sourceTitleToId = new Map(sources.map((s) => [s.title, s.id]));
  const converted = convertSectionsToBlocks(
    [{ heading: "", content: resolvedBody }],
    noteIndex,
    existingDoc.title,
    sourceTitleToId,
    passages,
  );
  const refs = buildSourceReferenceBlocks(
    sources,
    citedSourceIds(stripped),
    language ?? existingDoc.wikiMeta?.language,
  );
  const page = existingDoc.pages[0];
  const mentionLinks = buildTitleMentionLinks(
    kind ?? existingDoc.wikiMeta?.kind ?? "topic",
    stripped,
    converted.blocks,
    existingDoc.title,
    noteIndex,
  );

  return attachSourceCheck({
    ...existingDoc,
    // 作り直すのは先頭ページ（本文）だけ。2 ページ目以降は、あればそのまま残す
    // （今の版が作るナレッジは 1 ページ。あるのは、新しい版のアプリやほかの道具が足したページ）
    pages: [{
      ...(page ?? { id: "main", title: existingDoc.title, labels: {}, provLinks: [], knowledgeLinks: [] }),
      blocks: [...converted.blocks, ...refs.blocks],
      knowledgeLinks: [...converted.knowledgeLinks, ...refs.knowledgeLinks, ...mentionLinks],
    }, ...existingDoc.pages.slice(1)],
    wikiMeta: {
      ...existingDoc.wikiMeta!,
      kind: kind ?? existingDoc.wikiMeta?.kind ?? "topic",
      ...(language ? { language } : {}),
      derivedFromNotes: sources.map((s) => s.id),
      derivedFromClaims: [],
      topicMarkdown: stripped,
      lastIngestedAt: now,
      generatedBy: {
        model: model ?? existingDoc.wikiMeta?.generatedBy?.model ?? "unknown",
        version: "1.0.0",
      },
    },
    generatedBy: {
      agent: "ai",
      sessionId: existingDoc.generatedBy?.sessionId ?? `wiki-topic-${now}`,
      model: model ?? existingDoc.generatedBy?.model ?? undefined,
    },
    modifiedAt: now,
  }, undefined);
}

/** 互換のためのトピック専用ラッパー。既存呼び出し元は変更しない。 */
export function rebuildSourceTopicDocument(
  existingDoc: GraphiumDocument,
  markdown: string,
  sources: TopicSourceRef[],
  model: string | null,
  noteIndex?: NoteIndex,
  language?: string,
): GraphiumDocument {
  return rebuildSourceBackedWikiDocument(existingDoc, markdown, sources, model, noteIndex, "topic", language);
}

/**
 * 資料の振り分け（route-topics）と見取り図（survey-source）1 回あたりの待ち時間の上限。
 * サーバー側の LLM HTTP タイムアウトは 30 分で、SDK がさらに 2 回やり直すため、応答が 1 本
 * 止まると最長 90 分そこで待つ。revise-topic には同じ守りを先に入れていたが、窓ごとに 1 回
 * 呼ぶ振り分けには無く、資料 353 件の手入れで 22〜92 分の無音の待ちが 5 回起きた
 * （2026-11-26）。振り分けは既存トピックの一覧を毎回渡すので revise より入力が長い —
 * 上限は revise と同じ 10 分に置く（やり直しまで待てる長さ）。
 */
export const TOPIC_ROUTING_CALL_TIMEOUT_MS = 10 * 60_000;
/** 時間切れのときだけやり直す回数。無限に待たせないため 1 回だけ */
export const TOPIC_ROUTING_RETRIES = 1;

/**
 * 自分で動かしているサーバー（ローカルの LLM）に、トピックを書く呼び出しを頼むときの待ち時間の上限。
 * 1 枠あたりの速さが毎秒 20〜30 トークンだと、長いページの書き直しは止まっていなくても 5 分を超え、
 * やり直しも超えて、資料の主役のトピックが丸ごと失われた（2026-12-24 の測定）。
 * クラウドは既定（10 分）のまま
 */
export const SELF_HOSTED_TOPIC_CALL_TIMEOUT_MS = 15 * 60_000;

/** 自分で動かしているサーバーのモデルだと分かったもの（fetchReviseParallel が問い合わせのたびに更新する） */
const selfHostedModels = new Set<string>();

function modelKey(mode: WikiModelMode, model: string | undefined): string {
  return wikiModelRequest(mode, model).body.model ?? `(${mode})`;
}

/** トピックを書く呼び出し 1 回の待ち時間の上限。まだ調べていないモデルは既定（10 分） */
function topicCallTimeoutMs(mode: WikiModelMode, model: string | undefined, defaultMs: number): number {
  return selfHostedModels.has(modelKey(mode, model)) ? SELF_HOSTED_TOPIC_CALL_TIMEOUT_MS : defaultMs;
}

/** トピックを書くモデルが、自分で動かしているサーバーのものか。fetchReviseParallel で調べたあとに聞く */
export function isSelfHostedTopicModel(model?: string): boolean {
  return selfHostedModels.has(modelKey("standard", model));
}

/**
 * 1 回の呼び出しを待ち時間の上限つきで実行し、自分のタイマーで切れたときだけやり直す。
 * 外の signal の中断はそのまま中断として投げる。最後まで時間切れなら AI_CALL_TIMEOUT を投げる。
 */
async function callWithStallGuard<T>(
  label: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  retries: number,
  run: (reqSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => ctrl.abort();
    if (signal?.aborted) ctrl.abort();
    else signal?.addEventListener("abort", onOuterAbort);
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
    try {
      return await run(ctrl.signal);
    } catch (err) {
      if (!(timedOut && !signal?.aborted)) throw err;
      if (attempt < retries) {
        console.warn(`${label}: timed out, retrying`, { attempt: attempt + 1, timeoutMs });
        continue;
      }
      throw new CodedError(`${label} timed out`, "AI_CALL_TIMEOUT");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);
    }
  }
}

/**
 * 資料の冒頭の窓 1 枚だけをサーバー（/api/wiki/survey-source）へ渡し、見取り図（短い要約）を
 * 作らせる。窓分割で読む資料（複数窓）のときだけ、窓ごとの振り分け・改訂の前に 1 回呼ぶ。
 * 失敗時（パース不能・LLM/ネットワークエラー）は null を返す — 呼び出し側は
 * 「見取り図なしで続行」を選べる（reviseTopicFromSource と同じ fail-open の方針）。
 */
export async function surveySourceForWindows(
  source: { title: string; text: string },
  language: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  signal?: AbortSignal,
  /** 1 回の呼び出しの待ち時間の上限（ミリ秒）。テストで短くするための引数 */
  timeoutMs: number = topicCallTimeoutMs("standard", model, TOPIC_ROUTING_CALL_TIMEOUT_MS),
): Promise<string | null> {
  try {
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    // 本文を読み終えるまでを 1 回として守る（振り分けと同じ）
    const data = await callWithStallGuard("survey-source", signal, timeoutMs, TOPIC_ROUTING_RETRIES, async (reqSignal) => {
      const res = await fetch(`${apiWiki()}/survey-source`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: source.title, text: source.text, language,
          ...modelBody,
        }),
        signal: reqSignal,
      });
      if (!res.ok) {
        throw await aiErrorFromResponse(res, `survey-source failed (${res.status})`);
      }
      return await res.json() as { survey?: string };
    });
    return typeof data.survey === "string" && data.survey.trim() ? data.survey : null;
  } catch (err) {
    console.warn("surveySourceForWindows failed:", err);
    return null;
  }
}


// ── 資料ごとの要約ページ（外部資料だけ。カーパシー LLM Wiki の summary page に相当）──

/**
 * 要約ページを作る対象の資料 id か（pdf: / url: だけ）。ノート・メモには作らない（本人が書いた一次資料）。
 * Word（document:）も対象外 — 本人や同僚が書いた文書で、ノートとほぼ変わらない（2026-10-20 決定）
 *
 * 「外部資料かどうか」（接頭辞 9 種。network-graph/external-source.ts の isExternalSourceId）とは別の問い。
 * 以前は同じ名前だったので、取り違えないよう名前を分けた
 */
export function isSummarySourceId(sourceId: string): boolean {
  return /^(pdf|url):/.test(sourceId);
}

/**
 * 既存の要約ページのうち、この資料を出典にしているものの id を返す（無ければ null）。
 * 同じ資料を取り込み直したとき、2 枚目を作らず既存ページを書き直すために使う。
 * 旧形式の要約（ノート 1 本の要約・topicMarkdown を持たない）は対象外 — 外部資料の id を
 * 出典に持つことがないので自然に外れる。
 */
export function findSourceSummaryId(
  wikiMetas: Map<string, { kind?: WikiKind; derivedFromNotes?: string[] } | undefined>,
  sourceId: string,
): string | null {
  for (const [id, meta] of wikiMetas) {
    if (meta?.kind !== "summary") continue;
    if (meta.derivedFromNotes?.includes(sourceId)) return id;
  }
  return null;
}

/**
 * 資料 1 本の要約本文を LLM に書かせる（/api/wiki/summarize-source、1 回）。
 * 長い資料は capForSingleCall で切って渡す（1 回で全文を渡す経路。トピック段のような窓分割は
 * しない — 切った印は本文に残り、プロンプトがそれを「ここまでしか読んでいない」と書かせる）。
 * 失敗したら null（呼び出し側は要約なしで続行し、理由をトーストの注記に出す）。
 */
export async function summarizeSource(
  source: { id: string; title: string; text: string },
  language: string,
  knowledgeSchema: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<{ body: string; model: string | null } | { error: unknown }> {
  const { capForSingleCall } = await import("./pdf-text-extractor");
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  try {
    const res = await fetch(`${apiWiki()}/summarize-source`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        source: { id: source.id, title: source.title, text: capForSingleCall(source.text) },
        language,
        knowledgeSchema,
        ...modelBody,
        ...(skills && skills.length > 0 ? { skills } : {}),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      return { error: await aiErrorFromResponse(res, `summarize-source failed (${res.status})`) };
    }
    const data = await res.json() as { body?: string; model?: string };
    if (typeof data.body !== "string" || !data.body.trim()) return { error: new Error("summarize-source returned an empty body") };
    return { body: data.body, model: typeof data.model === "string" ? data.model : null };
  } catch (err) {
    return { error: err };
  }
}
/** route-topics API に渡す資料 1 本分（本文は全文でよい。長さの上限は置かない） */
export type TopicRouteSource = { id: string; title: string; text: string };

/** route-topics API に渡す既存トピックの index（タイトル + 定義の先頭文）。
 *  kind: "answer" のときは回答ページ（問いに答えるページ）であることをルーターに伝える。 */
export type TopicRouteExistingRef = { id: string; title: string; oneLiner?: string; kind?: "topic" | "answer"; topicType?: TopicType };

/** route-topics の結果。createTypes / types はルーターが付けた種類（無効な値はサーバーで落とし済み） */
export type TopicRouteResult = {
  update: string[];
  create: string[];
  /** 新規作成する名前 → 種類 */
  createTypes: Record<string, TopicType>;
  /** 未分類だった既存トピック id → 種類 */
  types: Record<string, TopicType>;
  /** モデルの入力に収まらず、一覧に載せなかった既存トピックの数（古いサーバーは返さない） */
  omittedTopics?: number;
};

/**
 * 資料 1 本をサーバー（/api/wiki/route-topics）へ渡し、「改訂する既存トピック id」
 * 「新しく作るトピック名」を LLM に判断させる。存在しない既存トピック id（LLM の幻覚）は
 * ここで捨てる — 呼び出し側（runSourceTopicStage）が渡した existingTopics の id 集合と
 * 突き合わせる。失敗時（パース不能・LLM/ネットワークエラー）は例外を投げる
 * （呼び出し側が failed として数えられるように）。
 */
export async function routeTopicsForSource(
  source: TopicRouteSource,
  existingTopics: TopicRouteExistingRef[],
  language: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  signal?: AbortSignal,
  knowledgeSchema?: string,
  /** 1 回の呼び出しの待ち時間の上限（ミリ秒）。テストで短くするための引数 */
  timeoutMs: number = topicCallTimeoutMs("light", model, TOPIC_ROUTING_CALL_TIMEOUT_MS),
): Promise<TopicRouteResult> {
  // トピックの振り分けは軽い処理の段（2026-11-14 に標準から移した。10B 級でも基準点の 9 割以上）
  const { headers, body: modelBody } = wikiModelRequest("light", model);
  type RouteAnswer = { update?: string[]; create?: string[]; createTypes?: Record<string, unknown>; types?: Record<string, unknown>; omittedTopics?: unknown };
  // 本文を読み終えるまでを 1 回として守る（ヘッダーだけ返って本文が止まる場合も切る）
  const data = await callWithStallGuard("route-topics", signal, timeoutMs, TOPIC_ROUTING_RETRIES, async (reqSignal) => {
    const res = await fetch(`${apiWiki()}/route-topics`, {
      method: "POST",
      headers,
      body: JSON.stringify({ language, source, existingTopics, ...modelBody, ...(knowledgeSchema ? { knowledgeSchema } : {}) }),
      signal: reqSignal,
    });
    if (!res.ok) {
      throw await aiErrorFromResponse(res, `route-topics failed (${res.status})`);
    }
    return await res.json() as RouteAnswer;
  });
  const existingIds = new Set(existingTopics.map((t) => t.id));
  const update = (data.update ?? []).filter((id) => existingIds.has(id));
  const create = data.create ?? [];
  const createTypes: Record<string, TopicType> = {};
  for (const [name, type] of Object.entries(data.createTypes ?? {})) if (isTopicType(type)) ownSet(createTypes, name, type);
  // 既存トピックの種類は、存在する id だけ受け取る（LLM の幻覚 id は捨てる）
  const types: Record<string, TopicType> = {};
  for (const [id, type] of Object.entries(data.types ?? {})) if (existingIds.has(id) && isTopicType(type)) ownSet(types, id, type);
  const omittedTopics = typeof data.omittedTopics === "number" && data.omittedTopics > 0 ? data.omittedTopics : undefined;
  return { update, create, createTypes, types, ...(omittedTopics ? { omittedTopics } : {}) };
}

/** 改訂に使うモデルの容量の問い合わせの待ち時間の上限（5 秒） */
const REVISE_PARALLEL_TIMEOUT_MS = 5_000;

/**
 * 改訂に使うモデル（標準の段）のサーバーが同時に処理できる数を問い合わせる（/api/wiki/model-capacity）。
 * llama.cpp の枠数など。分からない・失敗・形が違うときは undefined（呼び出し側は今までどおりの本数）。
 * あわせて、自分で動かしているサーバーかを覚える（待ち時間の上限を決めるのに使う。topicCallTimeoutMs）
 */
export async function fetchReviseParallel(model?: string, signal?: AbortSignal): Promise<number | undefined> {
  try {
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    const ctrl = new AbortController();
    const onOuterAbort = () => ctrl.abort();
    if (signal?.aborted) ctrl.abort();
    else signal?.addEventListener("abort", onOuterAbort);
    const timer = setTimeout(() => ctrl.abort(), REVISE_PARALLEL_TIMEOUT_MS);
    try {
      const res = await fetch(`${apiWiki()}/model-capacity`, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...modelBody }),
        signal: ctrl.signal,
      });
      if (!res.ok) return undefined;
      const data = (await res.json()) as { parallel?: unknown; selfHosted?: unknown } | null;
      if (data?.selfHosted === true) selfHostedModels.add(modelKey("standard", model));
      else selfHostedModels.delete(modelKey("standard", model));
      const p = data?.parallel;
      return typeof p === "number" && Number.isInteger(p) && p > 0 ? p : undefined;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);
    }
  } catch {
    return undefined;
  }
}

/** 知見とトピックを結ぶ判定 1 回の待ち時間の上限。取り込みの列を止め続けないために切る */
export const LINK_CLAIMS_CALL_TIMEOUT_MS = 3 * 60_000;

/**
 * 資料 1 本の知見とトピックを渡し、知見ごとに結ぶトピックを AI に選ばせる
 * （/api/wiki/link-claims-to-topics）。失敗は例外で返す（呼び出し側が件数にまとめる）。
 * 外の signal の中断はそのまま中断として、時間切れは失敗として返す。
 */
export async function judgeClaimTopicLinks(
  claims: ClaimLinkClaimRef[],
  topics: ClaimLinkTopicRef[],
  /** 使うモデルの表示名。未指定なら軽い処理の段の既定モデル */
  model?: string,
  signal?: AbortSignal,
  timeoutMs: number = LINK_CLAIMS_CALL_TIMEOUT_MS,
): Promise<ClaimTopicLinkAnswer> {
  const { headers, body: modelBody } = wikiModelRequest("light", model);
  const ctrl = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener("abort", onOuterAbort);
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    const res = await fetch(`${apiWiki()}/link-claims-to-topics`, {
      method: "POST",
      headers,
      body: JSON.stringify({ claims, topics, ...modelBody }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      throw await aiErrorFromResponse(res, `link-claims-to-topics failed (${res.status})`);
    }
    const data = await res.json() as { links?: Record<string, string[]>; rejected?: number };
    return { links: data.links ?? {}, rejected: data.rejected ?? 0 };
  } catch (err) {
    if (timedOut && !signal?.aborted) throw new Error(`link-claims-to-topics timed out after ${timeoutMs} ms`);
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

// ── トピックの種類付け（設定の「トピックに種類を付ける」）──

export { TOPIC_TYPER_BATCH_SIZE };

/**
 * 未分類のトピックに種類を付ける（/api/wiki/type-topics）。50 件ずつ 1 回ずつ呼び、
 * id → 種類を返す。1 回でも失敗したらそこで止めて、それまでに決まった分と失敗の理由を返す
 * （黙って途中まで保存したことにならないよう、呼び出し側が件数を見せる）。
 */
export async function assignTopicTypes(
  topics: { id: string; title: string; oneLiner?: string }[],
  model?: string,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<{ types: Record<string, TopicType>; failureError?: unknown; calls: number }> {
  const types: Record<string, TopicType> = {};
  let calls = 0;
  for (let i = 0; i < topics.length; i += TOPIC_TYPER_BATCH_SIZE) {
    const batch = topics.slice(i, i + TOPIC_TYPER_BATCH_SIZE);
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    try {
      const res = await fetch(`${apiWiki()}/type-topics`, {
        method: "POST",
        headers,
        body: JSON.stringify({ topics: batch, ...modelBody }),
        ...(signal ? { signal } : {}),
      });
      calls++;
      if (!res.ok) {
        return { types, calls, failureError: await aiErrorFromResponse(res, `type-topics failed (${res.status})`) };
      }
      const data = await res.json() as { types?: Record<string, unknown> };
      const ids = new Set(batch.map((t) => t.id));
      for (const [id, type] of Object.entries(data.types ?? {})) if (ids.has(id) && isTopicType(type)) ownSet(types, id, type);
      onProgress?.(Math.min(i + batch.length, topics.length), topics.length);
    } catch (err) {
      return { types, calls, failureError: err };
    }
  }
  return { types, calls };
}

/**
 * revise-topic 1 回あたりの待ち時間の上限。実測では 1 回は通常 20〜45 秒（最長でも 45 秒ほど）。
 * サーバー側の LLM HTTP タイムアウトは 30 分で、実機で 26 分応答なしのまま止まったことがあるため、
 * クライアント側で 10 分に切って待ちぼうけを防ぐ。5 分だと、考えるだけで出力の上限を使い切るモデル
 * （上限に当たるまで 4〜5 分）で、サーバーが考える量を抑えてやり直す前に打ち切ってしまう。
 */
export const REVISE_TOPIC_CALL_TIMEOUT_MS = 10 * 60_000;
/** 時間切れのときだけやり直す回数。無限に待たせないため 1 回だけ */
export const REVISE_TOPIC_RETRIES = 1;

/**
 * トピックの前の本文（新規なら空文字列）と資料 1 本の全文から、サーバー
 * （/api/wiki/revise-topic）で次の版の本文を作る。失敗時（パース不能・LLM エラー）は
 * null を返す — 呼び出し側は「今回は改訂しない」を選べる（既存本文を温存できる）。
 * 失敗の理由（サーバーが断ったときは code 付き）は onError に渡す（トーストで見せる用）。
 */
export async function reviseTopicFromSource(
  title: string,
  currentBody: string,
  /** text = AI に渡す文字（長い資料なら窓）。fullText = 資料の全文（一節の照合に使う。サーバーには送らない） */
  source: { id: string; title: string; text: string; fullText?: string },
  language: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  /** この資料が以前の版から既に [[source:<id>]] で引用済みか（サーバーに見直し指示を出させる） */
  previouslyCited?: boolean,
  /** このページが回答ページ（answer）か。true のとき「問いに答え続ける」規則を追加する */
  isAnswer?: boolean,
  signal?: AbortSignal,
  knowledgeSchema?: string,
  /** 失敗の理由を受け取る（null を返す前に呼ぶ） */
  onError?: (err: unknown) => void,
  /** 1 回の呼び出しの待ち時間の上限（ミリ秒）。テストで短くするための引数 */
  timeoutMs: number = topicCallTimeoutMs("standard", model, REVISE_TOPIC_CALL_TIMEOUT_MS),
  /** 本文を書いたモデル（サーバーが返した ID）を受け取る。呼び出し側が記録用のモデル名を持たないときに使う */
  onModel?: (model: string) => void,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<string | null> {
  // 書き直し（2 回目）の失敗は 1 回目の本文で済ませるので、onError に渡さない
  let quiet = false;
  const reportError = (err: unknown) => { if (!quiet) onError?.(err); };
  // 返す本文は、控えた一節を資料の文字と照らしてから返す（見つからない一節は印を付けて残す）
  const finish = (revised: string): string => {
    const checked = verifyCitationPassages(currentBody, revised, source);
    if (checked.unverified.length > 0) {
      console.warn("reviseTopicFromSource: passages not found in the source (kept with a mark)", {
        title,
        unverified: checked.unverified.length,
        kept: checked.kept,
      });
    }
    return checked.body;
  };
  const first = await reviseWithTimeoutRetry();
  if (first === null) return null;
  if (!currentBody) return finish(first);
  // 今回読んでいない資料の文が丸ごと消えていたら、その文を残すよう指示して 1 回だけ書き直させる。
  // 2 回目も消えたら、消えた資料の少ない方を採る（References は引用していない資料に注記を付ける）
  const dropped = droppedOtherSourceCitations(currentBody, first, source.id);
  if (dropped.sourceIds.length === 0) return finish(first);
  console.warn("reviseTopicFromSource: revision dropped every sentence citing other sources, retrying", {
    title,
    dropped: dropped.sourceIds,
  });
  // 書き直しの失敗は、1 回目の本文を使うので利用者に知らせない
  quiet = true;
  const second = await reviseWithTimeoutRetry(dropped.lines);
  if (second === null) return finish(first);
  const droppedAgain = droppedOtherSourceCitations(currentBody, second, source.id);
  if (droppedAgain.sourceIds.length > 0) {
    console.warn("reviseTopicFromSource: retry still dropped sentences citing other sources", {
      title,
      dropped: droppedAgain.sourceIds,
    });
  }
  return finish(droppedAgain.sourceIds.length <= dropped.sourceIds.length ? second : first);

  async function reviseWithTimeoutRetry(keepSentences?: string[]): Promise<string | null> {
    for (let attempt = 0; attempt <= REVISE_TOPIC_RETRIES; attempt++) {
      // 試行ごとの AbortController。外の signal の中断を中継し、タイマーでも中断する
      const ctrl = new AbortController();
      let timedOut = false;
      const onOuterAbort = () => ctrl.abort();
      if (signal?.aborted) ctrl.abort();
      else signal?.addEventListener("abort", onOuterAbort);
      const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
      try {
        return await reviseTopicOnce(ctrl.signal, keepSentences);
      } catch (err) {
        // 自分のタイマーで中断し、外の signal は中断されていないときだけ「時間切れ」
        if (timedOut && !signal?.aborted) {
          if (attempt < REVISE_TOPIC_RETRIES) {
            console.warn("reviseTopicFromSource: timed out, retrying", { attempt: attempt + 1, timeoutMs });
            continue;
          }
          const timeoutErr = new CodedError("revise-topic timed out", "AI_CALL_TIMEOUT");
          console.warn("reviseTopicFromSource failed:", timeoutErr);
          reportError(timeoutErr);
          return null;
        }
        console.warn("reviseTopicFromSource failed:", err);
        reportError(err);
        return null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onOuterAbort);
      }
    }
    return null;
  }

  async function reviseTopicOnce(reqSignal: AbortSignal, keepSentences?: string[]): Promise<string | null> {
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    const res = await fetch(`${apiWiki()}/revise-topic`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title, language, currentBody,
        // 全文はサーバーに送らない（AI に渡すのは窓の文字だけ。全文は手元の照合用）
        source: { id: source.id, title: source.title, text: source.text },
        ...modelBody,
        ...(previouslyCited ? { previouslyCited } : {}),
        ...(isAnswer ? { isAnswer } : {}),
        ...(knowledgeSchema ? { knowledgeSchema } : {}),
        ...(skills && skills.length > 0 ? { skills } : {}),
        ...(keepSentences && keepSentences.length > 0 ? { keepSentences } : {}),
      }),
      signal: reqSignal,
    });
    if (!res.ok) {
      const err = await aiErrorFromResponse(res, `revise-topic failed (${res.status})`);
      console.warn("reviseTopicFromSource failed:", err);
      reportError(err);
      return null;
    }
    const data = await res.json() as { body?: string; model?: string };
    if (typeof data.body === "string" && data.body.trim()) {
      if (typeof data.model === "string" && data.model.trim()) onModel?.(data.model);
      return data.body;
    }
    // 今のサーバーは本文が空なら 200 ではなく 500 で断るので、ここには来ない想定。
    // 将来サーバー側の作りが変わっても、理由を残さず null を返して黙って失敗させない備え
    const err = new CodedError("revise-topic returned an empty body", "TOPIC_OUTPUT_UNPARSEABLE");
    console.warn("reviseTopicFromSource failed:", err);
    reportError(err);
    return null;
  }
}

/** extract-window が返す 1 行分。topics は渡したトピックの番号（1 始まり。空なら合うページなし） */
export type WindowFact = { topics: number[]; quotes: string[]; text: string };
export type WindowFacts = { facts: WindowFact[]; badLines: number; repaired: number;
  /** 読み飛ばされた文をもう一度読ませたときの数（読ませていなければ null） */
  followUp?: { runs: number; sentences: number; facts: number } | null;
};

/**
 * 資料の窓 1 枚から、トピックごとの文を 1 回の呼び出しで抜き出す（/api/wiki/extract-window）。
 * 時間切れのときだけ 1 回やり直す。失敗時は null（理由は onError に渡す）。
 */
export async function extractWindowFacts(
  source: { id: string; title: string; text: string; leadingPartial?: boolean },
  topics: Array<{ title: string; main?: boolean }>,
  language: string,
  knowledgeSchema: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  signal?: AbortSignal,
  onError?: (err: unknown) => void,
  /** 本文を書いたモデル（サーバーが返した ID）を受け取る */
  onModel?: (model: string) => void,
  /** 1 回の呼び出しの待ち時間の上限（ミリ秒）。テストで短くするための引数 */
  timeoutMs: number = topicCallTimeoutMs("standard", model, REVISE_TOPIC_CALL_TIMEOUT_MS),
  /** 資料の中の何番目の窓か（1 始まり） */
  section?: { index: number; total: number },
): Promise<WindowFacts | null> {
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  try {
    const data = await callWithStallGuard("extract-window", signal, timeoutMs, REVISE_TOPIC_RETRIES, async (reqSignal) => {
      const res = await fetch(`${apiWiki()}/extract-window`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          language,
          // 題と id はサーバーの上限に合わせて切る（URL の id は長くなりうる）
          source: {
            id: source.id.slice(0, 2000),
            title: source.title.slice(0, 2000),
            text: source.text,
            ...(source.leadingPartial ? { leadingPartial: true } : {}),
          },
          topics,
          knowledgeSchema,
          ...(section ? { section } : {}),
          ...modelBody,
        }),
        signal: reqSignal,
      });
      if (!res.ok) {
        throw await aiErrorFromResponse(res, `extract-window failed (${res.status})`);
      }
      return await res.json() as { facts?: WindowFact[]; badLines?: number; repaired?: number; followUp?: WindowFacts["followUp"]; model?: string };
    });
    if (!Array.isArray(data.facts)) {
      throw new CodedError("extract-window returned no facts", "TOPIC_OUTPUT_UNPARSEABLE");
    }
    if (typeof data.model === "string" && data.model.trim()) onModel?.(data.model);
    return { facts: data.facts, badLines: data.badLines ?? 0, repaired: data.repaired ?? 0, followUp: data.followUp ?? null };
  } catch (err) {
    console.warn("extractWindowFacts failed:", err);
    onError?.(err);
    return null;
  }
}

/**
 * 抜き出したページの整理の 1 段（/api/wiki/organize-topic）。番号と見出しだけが返る。
 * 時間切れのときだけ 1 回やり直す。失敗時は null。
 */
export async function organizeTopicStep(
  step: OrganizeStep,
  payload: OrganizePayload,
  language: string,
  knowledgeSchema: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  signal?: AbortSignal,
  /** 1 回の呼び出しの待ち時間の上限（ミリ秒）。テストで短くするための引数 */
  timeoutMs: number = topicCallTimeoutMs("standard", model, REVISE_TOPIC_CALL_TIMEOUT_MS),
): Promise<Record<string, unknown> | null> {
  const { headers, body: modelBody } = wikiModelRequest("standard", model);
  try {
    return await callWithStallGuard("organize-topic", signal, timeoutMs, REVISE_TOPIC_RETRIES, async (reqSignal) => {
      const res = await fetch(`${apiWiki()}/organize-topic`, {
        method: "POST",
        headers,
        body: JSON.stringify({ step, language, ...payload, knowledgeSchema, ...modelBody }),
        signal: reqSignal,
      });
      if (!res.ok) {
        throw await aiErrorFromResponse(res, `organize-topic failed (${res.status})`);
      }
      return await res.json() as Record<string, unknown>;
    });
  } catch (err) {
    console.warn("organizeTopicStep failed:", step, err);
    return null;
  }
}

/**
 * 資料どうしの食い違い・別ページとの矛盾を、どちらが正しいかを決めずに両方の側を出典つきで
 * 本文に書く（併記）。サーバー（/api/wiki/reconcile）で次の版の本文を作る。
 * 失敗時（パース不能・LLM エラー）は null を返す — 呼び出し側は「今回は併記しない」を選べる
 * （reviseTopicFromSource と同じ fail-open の方針）。失敗の理由は onError に渡す。
 */
export async function reconcileWikiPage(
  input: ReconcileInput,
  options?: {
    /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
    model?: string;
    signal?: AbortSignal;
    knowledgeSchema?: string;
    /** 失敗の理由を受け取る（null を返す前に呼ぶ） */
    onError?: (err: unknown) => void;
  },
): Promise<ReconcileOutput | null> {
  const { model, signal, knowledgeSchema, onError } = options ?? {};
  try {
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    const res = await fetch(`${apiWiki()}/reconcile`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...input,
        ...modelBody,
        ...(knowledgeSchema ? { knowledgeSchema } : {}),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const err = await aiErrorFromResponse(res, `reconcile failed (${res.status})`);
      console.warn("reconcileWikiPage failed:", err);
      onError?.(err);
      return null;
    }
    const data = await res.json() as ReconcileOutput;
    const hasBody = typeof data.body === "string" && data.body.trim();
    const hasSections = Array.isArray(data.sections) && data.sections.length > 0;
    if (hasBody || hasSections) return data;
    const err = new CodedError("reconcile returned an empty result", "TOPIC_OUTPUT_UNPARSEABLE");
    console.warn("reconcileWikiPage failed:", err);
    onError?.(err);
    return null;
  } catch (err) {
    console.warn("reconcileWikiPage failed:", err);
    onError?.(err);
    return null;
  }
}

/**
 * 統合対象の新形式トピック本文どうしを、サーバー（/api/wiki/merge-topics）で 1 本の本文に
 * 統合する。知見（claim）は経由しない — 各本文にすでに埋め込まれた [[source:<id>]] 引用を
 * そのまま保つ。bodies は 2 件以上必須。失敗時（パース不能・LLM エラー）は null を返す
 * （reviseTopicFromSource と同じ fail-open の方針。呼び出し側は「今回は統合しない」を選べる）。
 * 失敗の理由は onError に渡す（トーストで見せる用）。
 */
export async function mergeTopicBodies(
  title: string,
  bodies: string[],
  language: string,
  /** 使うモデルの表示名。未指定なら設定の既定モデル（wikiBodyModel） */
  model?: string,
  knowledgeSchema?: string,
  /** 失敗の理由を受け取る（null を返す前に呼ぶ） */
  onError?: (err: unknown) => void,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<string | null> {
  if (bodies.length < 2) return null;
  try {
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    const res = await fetch(`${apiWiki()}/merge-topics`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title,
        language,
        bodies,
        ...modelBody,
        ...(knowledgeSchema ? { knowledgeSchema } : {}),
        ...(skills && skills.length > 0 ? { skills } : {}),
      }),
    });
    if (!res.ok) {
      const err = await aiErrorFromResponse(res, `merge-topics failed (${res.status})`);
      console.warn("mergeTopicBodies failed:", err);
      onError?.(err);
      return null;
    }
    const data = await res.json() as { body?: string };
    // 統合は資料を読まないので、一節は元の本文のどれかにあったものだけ残す（書き換わった一節は外す）
    if (typeof data.body === "string" && data.body.trim()) return keepKnownPassages(bodies, data.body);
    // 今のサーバーは本文が空なら 200 ではなく 500 で断るので、ここには来ない想定。
    // 将来サーバー側の作りが変わっても、理由を残さず null を返して黙って失敗させない備え
    const err = new CodedError("merge-topics returned an empty body", "TOPIC_OUTPUT_UNPARSEABLE");
    console.warn("mergeTopicBodies failed:", err);
    onError?.(err);
    return null;
  } catch (err) {
    console.warn("mergeTopicBodies failed:", err);
    onError?.(err);
    return null;
  }
}

/** rewriteAnswerFromConversation に渡す会話 1 メッセージ */
export type AnswerRewriteConversationMessage = { role: "user" | "assistant"; content: string };

/** rewriteAnswerFromConversation の返り値。title は空文字のことがある（呼び出し側で deriveSuggestionTitle にフォールバック）。 */
export type AnswerRewriteResult = { title: string; body: string };

/**
 * チャットの回答を、それまでの会話を渡して単体で読める記事（タイトル＋本文）に書き起こす
 * （サーバー /api/wiki/rewrite-answer）。「それについては…」のように前の会話に寄りかかった
 * 回答を、指示語・省略を補って単体で読めるページにする（カーパシー LLM Wiki の
 * 「良い回答はページとして書き起こす」に対応）。失敗時（パース不能・LLM エラー・
 * AI 未設定）は null を返す — 呼び出し側は「元の回答文・deriveSuggestionTitle(question) を
 * そのまま使う」にフォールバックできる（保存自体を失敗させない）。
 */
export async function rewriteAnswerFromConversation(
  question: string,
  answer: string,
  conversation: AnswerRewriteConversationMessage[],
  sources: TopicSourceRef[],
  language: string,
  model?: string,
  signal?: AbortSignal,
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。0 件なら body に入れない */
  skills?: { title: string; prompt: string }[],
): Promise<AnswerRewriteResult | null> {
  try {
    // 会話は「直近のやり取り」に切り詰めてから送る（古いものから落とす）。
    const truncated = truncateConversationForAnswerRewrite(conversation);
    const { headers, body: modelBody } = wikiModelRequest("standard", model);
    const res = await fetch(`${apiWiki()}/rewrite-answer`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        question, answer, language, conversation: truncated, sources,
        ...modelBody,
        ...(skills && skills.length > 0 ? { skills } : {}),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      console.warn("rewriteAnswerFromConversation failed:", await aiErrorFromResponse(res, `rewrite-answer failed (${res.status})`));
      return null;
    }
    const data = await res.json() as { title?: string; body?: string };
    if (typeof data.body !== "string" || !data.body.trim()) return null;
    // 出典消失ガード: 元の本文にあった出典マーカーが書き起こし後に 1 つも残っていなければ、
    // 書き起こし自体を不採用にする（読みにくくても根拠が残る元の本文を優先する）。
    if (!answerRewritePreservesCitations(answer, data.body)) {
      console.warn("rewriteAnswerFromConversation: citations were dropped, falling back to original body");
      return null;
    }
    return { title: typeof data.title === "string" ? data.title.trim() : "", body: data.body };
  } catch (err) {
    console.warn("rewriteAnswerFromConversation failed:", err);
    return null;
  }
}

/**
 * 既存の Concept ページからスナップショットを構築する（Synthesis 入力用）
 *
 * 誤差伝搬対策として、Concept の `derivedFromNotes` と一致する Summary を
 * 引いて先頭セクションのプレビューを併記する。Synthesizer が Concept だけでなく
 * 上流の Summary にも触れることで、独立な誤差を集約・矛盾検出しやすくする。
 */
/**
 * Atomize/Synthesize の 1 リクエストに含める Concept/Atom の最大件数。
 * 際限なく投入すると LLM のコンテキスト長を超えてサイレント失敗する。
 * 直近更新分から優先して採用する。
 */
export const MAX_SNAPSHOTS_PER_RUN = 50;

export function buildClaimSnapshots(
  wikiFiles: { id: string; modifiedTime: string }[],
  wikiMetas: Map<string, WikiMetaSummary>,
  getCachedDoc: (id: string) => GraphiumDocument | null | undefined,
  /**
   * Synthesizer に渡すソースの kind。
   * Atom レイヤを有効にした構成では "atom" を渡し、Atom 同士の結晶化として Synthesis を生成する。
   * 既定の "claim" は legacy 経路（実験フラグ OFF 時には呼ばれない想定）。
   */
  sourceKind: "claim" | "atom" = "claim",
  /** 件数上限（既定: MAX_SNAPSHOTS_PER_RUN）。直近更新優先で切り詰める */
  limit: number = MAX_SNAPSHOTS_PER_RUN,
): ClaimSnapshot[] {
  // Summary 索引: 派生元 noteId → { title, preview }
  const summaryByNote = new Map<string, { title: string; preview: string }>();
  for (const file of wikiFiles) {
    const meta = wikiMetas.get(file.id);
    if (!meta || meta.kind !== "summary") continue;
    const doc = getCachedDoc(`wiki:${file.id}`);
    if (!doc) continue;
    const preview = extractBodyPreview(doc, 240);
    for (const noteId of doc.wikiMeta?.derivedFromNotes ?? []) {
      if (!summaryByNote.has(noteId)) {
        summaryByNote.set(noteId, { title: meta.title, preview });
      }
    }
  }

  const snapshots: ClaimSnapshot[] = [];

  // 直近更新を優先したいので modifiedTime 降順で見る。
  const orderedFiles = [...wikiFiles].sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));

  for (const file of orderedFiles) {
    if (snapshots.length >= limit) break;
    const meta = wikiMetas.get(file.id);
    if (!meta || meta.kind !== sourceKind) continue;

    const doc = getCachedDoc(`wiki:${file.id}`);

    // この Concept が依拠している Summary を集める（重複除去）
    const summarySet = new Map<string, string>();
    for (const noteId of doc?.wikiMeta?.derivedFromNotes ?? []) {
      const s = summaryByNote.get(noteId);
      if (s && !summarySet.has(s.title)) summarySet.set(s.title, s.preview);
    }
    const sourceSummaryPreviews = Array.from(summarySet.entries()).map(([title, preview]) => ({ title, preview }));

    snapshots.push({
      id: file.id,
      title: meta.title,
      bodyPreview: doc ? extractBodyPreview(doc, 240) : "",
      level: meta.level,
      relatedClaims: doc ? extractRelatedClaims(doc).map(String) : [],
      sourceSummaryPreviews,
      // PR-B4.5: procedureContext は ClaimSnapshot に含めない（Atom/Synthesis
      // 層へは流さない）。reproducibility は wikiMeta の derivedFromNotes 経由で
      // on-demand に source Claim を引く設計。
      // PR-B5: Atom source の場合は atomType を伝搬し、サーバー側 synthesis-router で
      // モード候補の推定に使う（"claim" source では undefined のまま）。
      atomType: sourceKind === "atom" ? meta.atomType : undefined,
    });
  }

  return snapshots;
}

/**
 * Wiki ドキュメントから本文の先頭プレビューを抽出する。
 * 1ノート1知見前提のため H2 を区切りに使わず、本文（heading 以外）から
 * 最初の `maxLen` 文字を集める。Synthesizer / Linter / 一覧で共通利用する。
 */
export function extractBodyPreview(doc: GraphiumDocument, maxLen: number): string {
  const page = doc.pages[0];
  if (!page) return "";
  const lines: string[] = [];
  // カラム透過（flattenColumns）: しないと手編集でカラム化した wiki の本文が
  // preview から消え、Linter / Synthesizer / 一覧が「本文なし」として扱う。
  for (const block of flattenColumns(page.blocks)) {
    if (block.type === "heading") continue; // H1/H2/H3 はスキップ — タイトルや節見出しは preview に入れない
    const t = extractInlineText(block.content) || mathBlockText(block);
    if (t) lines.push(t);
    if (lines.join(" ").length >= maxLen) break;
  }
  return lines.join(" ").slice(0, maxLen);
}

/**
 * AI に渡す本文のテキスト化（取り込み・トピック段・出典照合・点検・書き直しの入力に共通）。
 * 上付き・下付きは <sup> / <sub>、数式は $…$ で意味を保つ（Markdown 書き出しと同じ表記）。
 * 表はセルを " | "、表の行を " / " で繋いで 1 行にする（tableContentToText。新旧どちらのセルの形も
 * 読む）。プレビュー・トピックの一行定義・見出しなど 1 行を前提にする所が使うため。本文として
 * 読むときの表（表の行ごとに改行）は extractPlainTextBlocks 側で扱う。
 * 照合済みページの指紋（claimHash）はここを通さない — source-check/claim-hash.ts の
 * claimHashBody が旧来の抽出を固定で持つ（ここを変えても照合結果が古くならないように）。
 */
function extractInlineText(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return inlineContentToText(content, { scripts: true });
  }
  if (content.type === "tableContent") {
    return tableContentToText(content, { scripts: true }).split("\n").join(" / ");
  }
  return "";
}
