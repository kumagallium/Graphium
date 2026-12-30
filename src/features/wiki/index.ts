export type { ReconcileInput, ReconcileOutput, ReconcileDisagreement, ReconcileSide, ReconcileConflict } from "./reconcile-types";
export { WikiListView } from "./WikiListView";
export { WikiLogView } from "./WikiLogView";
export { WikiLintView, type WikiLintTab } from "./WikiLintView";
export { findRelatedBySharedSources, type RelatedPage } from "./related-by-sources";
export { WikiBanner, WikiContextDrawer } from "./WikiBanner";
export { KnowledgeStatusChip } from "./KnowledgeStatusChip";
export {
  IngestToast,
  isIngestBusy,
  stampIngestTimings,
  formatElapsed,
  type IngestToastState,
  type IngestToastItem,
  type IngestStage,
  type IngestStageStatus,
} from "./IngestToast";
export {
  ingestNote, backfillFrames, ingestFromUrl, ingestFromChat, ingestFromPdf, ingestFromDocx, ingestFromConversation, ingestFromMultiSource,
  extractPlainTextFromDoc,
  type MultiSourcePart,
  buildWikiDocument, mergeIntoWikiDocument, rewriteAndMerge,
  promoteClaimStatusIfCorroborated,
  embedWikiSections, markEditedSections,
  extractBodyPreview,
  extractTopicOneLiner, consolidateTopics, retargetClaimTopicId, judgeClaimTopicLinks,
  // Lint（自動実行用）
  lintWikis, buildWikiSnapshots, mergeMissingSourceIssues,
  // 機械的な自動アーカイブ（LLM 不要）
  detectAutoArchivable, type AutoArchiveCandidate,
  // 資料の一部欠落（LLM 不要）
  detectMissingSourceIssues,
  // 構造化インデックス
  buildWikiIndex, formatWikiIndexForLLM, formatWikiIndexForQuery, WIKI_INDEX_FULL_CHARS,
  type WikiIndexEntry,
  // Claim snapshot 構築（Atomizer / Cmd-K Composer など downstream consumer 共通）
  buildClaimSnapshots, MAX_SNAPSHOTS_PER_RUN,
  // Atom（実験的）
  atomizeConcepts, buildAtomDocument, buildContradictingAtomDocument, linkExistingAtomConflict, reinforceAtomWithClaims, filterSelfFromDerivedFromClaims,
  // Discovery 共通: embedding ベース重複検出（候補探し）+ LLM 判定（同じ/矛盾/別物）
  dedupCandidatesByEmbedding, partitionCandidatesByEmbedding,
  judgeAtomDuplicates, resolveAtomDuplicates, judgeAtomReinforcements,
  type AtomDuplicateVerdict, type AtomDuplicateJudgeVerdict, type AtomDuplicateResolution,
  // インライン引用リンク
  buildNoteIndex,
  // Topic（話題。知見はもう材料にしない — 旧形式の割り当て系は撤去済み）
  normalizeTopicTitle, unlinkClaimFromTopic,
  type ExistingTopicRef,
  // Topic（新形式・資料を直接読む） / Answer など、出典つきナレッジページ共通の組み立て
  buildSourceTopicDocument, rebuildSourceTopicDocument,
  buildSourceBackedWikiDocument, rebuildSourceBackedWikiDocument,
  resolveSourceCitations, stripEmptyMarkdownSections,
  routeTopicsForSource, fetchReviseParallel, reviseTopicFromSource, reconcileWikiPage,
  type TopicSourceRef, type TopicRouteSource, type TopicRouteExistingRef,
  // チャットの回答を単体で読める記事に書き起こす（保存時の会話→ページ変換）
  rewriteAnswerFromConversation, type AnswerRewriteConversationMessage, type AnswerRewriteResult,
  // 長い資料の窓分割で読む段の見取り図
  surveySourceForWindows, assignTopicTypes,
  summarizeSource, findSourceSummaryId, isSummarySourceId,
} from "./wiki-service";
export type { ClaimSnapshot } from "../../server/services/wiki-types";
export { retrieveWikiContext, setWikiTitleMap } from "./retriever";
export {
  type AtomCandidate,
  tokenize, jaccard, cosine, similarity,
  getDocEmbedding,
  buildClusterSlice, planCoverageSeeds, type CoveragePlan,
  rankCandidatesByRelevance, type RelevanceFeature,
} from "./sampling";
export { wikiLog } from "./wiki-log";
export type { WikiLogEntry, WikiLogEventType } from "./wiki-log";
export {
  recordAutoLintReport, markLintOpened, markLintIssuesSeen, getLintBadgeState, shouldShowLintBadge,
  type LintBadgeSummary,
} from "./wiki-lint-badge";
export {
  lastIngestedAtForSource, shouldSkipUnchangedSource,
  mediaKnowledgeSourceId, createKnowledgeDocLoader, isUnchangedSinceLastIngest,
} from "./ingest-skip";
export {
  consolidateExistingTopics, planExistingTopicMerges, applyTopicMerges, mergeTopicsExplicit,
  runSourceTopicStage, mergeSourceTopicStageResults, rebuildTopicFromSources, isIngestInsufficient, planTopicRebuild,
} from "./topic-stage";
export type {
  ExistingTopicForMerge, ConsolidateExistingTopicsResult, ConsolidateExistingTopicsDeps,
  SourceTopicStageInput, SourceTopicStageResult, SourceTopicStageDeps, SourceTopicStageProgress,
  RebuildTopicFromSourcesResult, RebuildTopicFromSourcesDeps,
  TopicRebuildTarget, TopicRebuildPlan, TopicRebuildPlanItem,
} from "./topic-stage";
export {
  linkClaimsToTopicsForSource, selectClaimTopicLinkCandidates,
  planClaimTopicLinkBackfill, runClaimTopicLinkBackfill, parseClaimTopicLinkCheckpoint,
  CLAIM_TOPIC_LINK_CHECKPOINT_KEY, CLAIM_TOPIC_LINK_CHECKPOINT_FILE,
} from "./claim-topic-link";
export type {
  ClaimTopicLinkDeps, ClaimTopicLinkEntry, ClaimTopicLinkResult,
  ClaimTopicLinkBackfillPlan, ClaimTopicLinkBackfillProgress, ClaimTopicLinkBackfillResult,
} from "./claim-topic-link";
export {
  planSourceTopicBackfill, runSourceTopicBackfill, settleSourceTopicBackfill, parseSourceTopicBackfillCheckpoint,
  countClaimsBySource, SOURCE_TOPIC_BACKFILL_CHECKPOINT_KEY, SOURCE_TOPIC_BACKFILL_CHECKPOINT_FILE,
} from "./source-topic-backfill";
export type {
  SourceTopicBackfillEntry, SourceTopicBackfillPlan, SourceTopicBackfillProgress, SourceTopicBackfillResult, SourceTopicBackfillCurrent, SourceTopicBackfillStageProgress,
} from "./source-topic-backfill";
export { mergeAtomsExplicit } from "./atom-merge";
export type { MergeAtomsDeps, MergeAtomsResult } from "./atom-merge";
