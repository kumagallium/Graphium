// ノートアプリのメイン画面
// Google Drive と連携してノートの作成・保存・読み込みを行う

import type { DropdownPosition } from "@/ui/dropdown";
import { useFloatingPlacement } from "@/ui/floating-position";
import { createPortal } from "react-dom";
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode, type SetStateAction } from "react";
import { Save, FileDown, Share2, MoreHorizontal, Network, GitBranch, ListChecks, Bot, History, FileText, FileType, PanelLeftOpen, BookPlus, BookOpen, Trash2, Archive, ArchiveRestore, StickyNote, Link2, Check, Pin, MoveHorizontal, RectangleVertical, ClipboardList, LayoutTemplate, GitPullRequestArrow, Sparkles, FolderInput, UploadCloud, Smartphone } from "lucide-react";
import { apiBase, isTauri, tauriDetectionDetail } from "./lib/platform";
import { isNewerDocumentVersion, NEWER_SHARED_COPY_ERROR } from "./lib/document-version-gate";
import { displayBlockTypeNames, unknownBlockTypesOf } from "./blocks/unknown-block-types";
import { newerVersionUpdateAction, runNewerVersionUpdate } from "./features/note-version-gate/update-action";
import { NewerVersionBanner } from "./features/note-version-gate/NewerVersionBanner";
import { isUnknownModelTopic, runUnknownModelBackfill, type UsageEventLite } from "./features/wiki/unknown-model-backfill";
import { openExternalUrl } from "./lib/external-link";
import { manualHomeUrl } from "./features/app-help/manual-url";
import { notifyViewerCapturesChanged, onOpenInMainRequest } from "./lib/viewer-window";
import { installViewerMainBridge } from "./features/viewer-window/main-bridge";
import { installQuickMemoBridge } from "./features/quick-memo-window/main-bridge";
import type { ViewerMemoCreateRequest } from "./lib/viewer-window";
import { relaunchApp } from "./lib/relaunch";
import { onMenuAction } from "./lib/menu-events";
import { ensureSidecar, getSidecarState, subscribeSidecarState } from "./lib/sidecar";
import { SandboxEditor } from "./base/editor";
import type { SlashMenuItem } from "./base/slash-menu-types";
import { installRepeatColorBrowserGuard } from "./base/repeat-color";
import { setBookmarkPickerCallback, setBookmarkPeekCallback } from "./blocks/bookmark";
import { buildDiagramNoteDocument, diagramBlockFor, diagramNoteTitle } from "./blocks/diagram";
import { buildHtmlPreviewNoteDocument, htmlPreviewBlockFor, htmlPreviewNoteTitle } from "./blocks/html-preview";
import {
  buildHtmlCustomBlockNoteDocument,
  buildHtmlCustomBlockProps,
  emptyCustomBlockTarget,
  htmlCustomBlockFor,
  isCustomBlockHtml,
  replacedHtmlProps,
  sameNameCustomBlockTarget,
} from "./blocks/mcp-app/html-keep";
import { htmlBlockName } from "./features/custom-blocks/html-block";
import { CustomBlockShelfView } from "./features/custom-blocks/CustomBlockShelfView";
import { groupShelf } from "./features/custom-blocks/shelf";
import {
  clearMcpAppDraft,
  findBlock as findDocBlock,
  draftTargetKind,
  findMcpAppDraftBlock,
  isStaleCompletion,
  lastCustomBlockHtml,
  pruneMcpAppDrafts,
  resolveDraftDelivery,
  setMcpAppDraft,
  subscribeMcpAppDraft,
  type DraftEntry,
} from "./blocks/mcp-app/draft";
import { answerInsertRoute, prepareAnswerHtmlBlocks, swapHtmlCodeBlocks } from "./blocks/mcp-app/answer-html-blocks";
import { setPythonArchiveUnusedCallback, setPythonAskAiCallback, setPythonSaveFirstCallback } from "./blocks/python/callbacks";
import {
  bindPythonEntryOnSend,
  buildPythonAskDraft,
  isStalePythonCompletion,
  lastPythonCode,
  newPythonEntry,
  prunePythonDrafts,
  releasePythonEntry,
  resolvePythonDelivery,
  setPythonDraft,
  type PythonEntry,
} from "./blocks/python/draft";
import { buildPythonNoteDocument, pythonBlockFor } from "./blocks/python/keep";
import { markFreshHtml } from "./features/html-preview/fresh-html";
import type { HtmlDraftHandlers } from "./features/html-preview/ChatHtmlPreview";
import {
  buildMcpAppBlockProps,
  buildMcpAppNoteDocument,
  mcpAppBlockFor,
  mcpAppNoteTitle,
  setMcpAppAskAiCallback,
  setMcpAppTableCaptionCallback,
  setMcpAppUploadCallback,
} from "./blocks/mcp-app";
import { getCommonSlashMenuItems, getMainEditorOnlySlashMenuItems, getSlashMenuGroupOrder } from "./blocks/slash-items";
import { parseMarkdownToBlocksWithMath } from "./features/math/markdown-math";
import {
  hasStructuredHtml,
  pasteMultilineIntoEmptyListItem,
} from "./features/block-lifecycle/multiline-list-paste";
import { customBlockEntries, KNOWN_BLOCK_TYPES, KNOWN_INLINE_TYPES, sanitizeBlocksForLoad } from "./blocks/registry";
import {
  RemoteContentBar,
  RemoteImportToast,
  useRemoteContentScope,
  useRemoteImageImport,
} from "./blocks/remote-content";
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
  useProvLabelsEnabled,
  useLabelStore,
} from "./features/context-label";
import {
  MediaInlineLabelProvider,
  useMediaInlineLabelStore,
} from "./features/inline-label/media-store";
import {
  MediaOcrProvider,
  useMediaOcrStore,
  useAutoImageOcr,
  useQueuedBulkOcr,
  OcrToast,
} from "./features/media-ocr";
import {
  BlockAlignmentProvider,
  useBlockAlignmentStore,
  AlignmentStyleLayer,
} from "./features/block-alignment";
import {
  MemoQuoteProvider,
  useMemoQuoteStore,
  MemoQuoteLayer,
  insertMemoQuote,
  registerMemoQuote,
  buildMemoQuoteGraph,
  assetFileIdOfNode,
  mergeMemoQuoteGraph,
  applyMemoTitles,
  memoTitleSignature,
  pruneMemoQuotes,
  usePendingMemoQuoteInsert,
  useQuoteBlockIds,
} from "./features/memo-quote";
import {
  ImageAnnotationProvider,
  useImageAnnotationStore,
  pruneImageAnnotations,
} from "./features/image-annotations/store";
import { ImageAnnotationBlockLayer } from "./features/image-annotations/ImageAnnotationBlockLayer";
import { sanitizeAnnotationMap } from "./features/image-annotations/geometry";
import { regenInlineEntitiesInBlocks } from "./features/inline-label/regen-on-paste";
import {
  ProvIndicatorLayer,
  BlockHoverHighlight,
  ScopeHighlight,
  setOnPrevStepLinkSelected,
} from "./features/context-label/prov-indicator";
import {
  IndexTableIconLayer,
  setEditorIndexTableCallbacks,
  setIndexTableCallbacks,
} from "./features/index-table";
import { SidePeek, type PeekWikiContextArgs } from "./features/index-table/side-peek";
import {
  applyLogTableTimestamps,
  primeLogTableRowTracking,
  logTableColumnOptions,
} from "./features/log-table";
import { findColumnNameByType } from "./features/table-meta/types";
import { pinNoteLinkColumns } from "./features/table-meta/pin-note-link-column";
import { withProtectionBypass, setColumnProtectionResolver, refreshColumnProtection, resolveTableProtection } from "./features/table-meta/column-protection";
import {
  TableMetaStoreProvider,
  useTableMetaStore,
  TableCaptionLayer,
  TableExpandModal,
  migrateTableMeta,
  hasColumnType,
  readTableData,
  sortTableBlock,
  useWideTableBleed,
  type ColumnType,
  type TableSource,
  type TableExpandData,
  type SortState,
} from "./features/table-meta";
import {
  DataImportModal,
  buildTableSource,
  extractHeaderMeta,
  toTableBlock,
  defaultCaption,
  isDelimitedDataFile,
  readDataFileText,
  detectPastedTable,
  DOC_TABLE_DEFAULT_MAX_ROWS,
  type DataImportResult,
  type DelimitedImportOptions,
} from "./features/data-import";
import type { ImportTarget } from "./features/data-import/types";
import { keepDerivationFor, registerDerivedSource, reimportTargetOf } from "./features/data-extract/derive";
import type { ExtractSpec, TableDerivation } from "./features/data-extract/types";
import { applyFrameTitleResolution } from "./features/wiki/resolve-frame-titles";
import { buildMemoNoteDoc } from "./features/wiki/memo-note-doc";
import { DecisionRationaleDialog, type DecisionRationaleItem } from "./features/wiki/DecisionRationalePrompt";
import {
  pickRationaleTargets,
  pickPendingTargets,
  submitRationale,
  writeRationaleToWiki,
  saveWikiWithRetry,
} from "./features/wiki/rationale-write";
import { buildRegeneratedAtomDocument, buildRegeneratedWikiDocument } from "./features/wiki/regenerate-document";
import { saveTopicTypeChange } from "./features/wiki/topic-type-change";
import { buildAsterismBundle, normalizeClaimBaseIri, serializeAsterismBundle } from "./features/wiki/asterism-export";
import { AsterismExportDialog, type AsterismExportItem } from "./features/wiki/AsterismExportDialog";
import { downloadBlob } from "./lib/download-file";
import { filterVisibleMetas, pickBackfillTargets, runFrameBackfill } from "./features/wiki/frame-backfill";
import {
  FrameBackfillConfirmDialog,
  FrameBackfillResultDialog,
  type FrameBackfillResult,
} from "./features/wiki/FrameBackfillDialogs";
import { ToolApprovalHost } from "./features/ai-assistant/ToolApprovalDialog";
import type { IngesterOutput } from "./server/services/wiki-ingester";
import { primeAssetText } from "./features/data-import/asset-text";
import { decideInitialDocAction } from "./lib/initial-doc-restore";
import {
  csvFileNameFor,
  noteTableToRows,
  rowsToCsv,
  sameTableContent,
} from "./features/table-meta/table-to-csv";
import { setDataTableToNoteTableFn, setTableToDataTableFn } from "./components/side-menu";
import { DOC_TABLE_HARD_MAX_ROWS } from "./features/data-import/target";
import { computeTableDisplayNames } from "./features/table-meta/auto-name";
import {
  loadDataTable,
  parseDataTableSource,
  serializeDataTableSource,
  setDataTableExportCallback,
  setDataTableReimportCallback,
  subscribeDataTableData,
  type ExportPayload,
} from "./blocks/data-table";
import {
  ChartAssetSourceFlow,
  setChartAssetSourceCallback,
  type ChartAssetSourceResult,
} from "./blocks/chart";
import { buildSavedPageFields, buildSavedForm, buildOpenedForm } from "./features/note-save";
import { IntakeModal, IntakeDropOverlay, useIntake, useGlobalFileDrop, findExistingImportId } from "./features/intake";
import { useConversationIntake } from "./features/conversation-import/use-conversation-intake";
import { conversationIngestCandidates, conversationIngestLeftOutCount } from "./features/conversation-import/ingest-candidates";
import type { IntakeFile, IntakeProgress, MarkdownImportResult } from "./features/intake";
import { computeBlobHash } from "./lib/storage/shared/hash";
import { normalizeNoteContexts } from "./features/note-context/context-tags";
import { remintPastedRowIdentities, syncTableRowIdentitiesToEditor } from "./lib/table-row-identity";
import { DocumentSearchBar } from "./features/document-search/DocumentSearchBar";
import { setupLabelAutoAssign } from "./features/context-label/label-auto";
import {
  LinkStoreProvider,
  useLinkStore,
} from "./features/block-link";
import { useBlockLifecycle } from "./features/block-lifecycle";
import {
  GRAPHIUM_CLIPBOARD_MIME,
  applyClipboardPayload,
  buildClipboardPayload,
  carriesBlockStructure,
  computeIdMap,
  embedPayloadInHtml,
  extractPayloadFromHtml,
  flattenBlockIds,
  parseClipboardPayload,
} from "./features/block-lifecycle/clipboard";
import {
  getHeadingSuggestions,
  getNoteSuggestions,
  getAssetSuggestions,
  getCreateNoteSuggestion,
  CREATE_NEW_NOTE_ID,
} from "./features/block-link/mention-menu";
import {
  assetIdsForName,
  findNoteByTitle,
  openPeekTarget,
  readMentionAt,
  resolveMentionClickTarget,
  mentionClickFocus,
} from "./features/block-link/mention-click";
import { buildKnowledgeLink, buildNoteLink } from "./features/block-link/graphium-link";
import { canArchiveFromPeek, type PeekNoteActions } from "./features/index-table/peek-note-menu";
import {
  insertAssetMention,
  insertNoteMention,
  linkTableRowToNote,
  noteLinkCellAtCursor,
  recordMentionLink,
  tryConvertNoteLinkPaste as convertNoteLinkPaste,
  type UpdateNoteLinks,
  withDerivedFromLink,
} from "./features/block-link/mention-insert";
import {
  applyPastedMentionLinks,
  mentionCopyContext,
  mentionLabelResolver,
  knowledgeTargetResolver,
} from "./features/block-link/mention-paste";
import {
  noteLinkTargetInfoResolver,
  pruneDocConnections,
  type NoteLinkTargetInfo,
} from "./features/block-link/note-link-cleanup";
import { initialNoteLinks, withRowNoteLinks } from "./features/block-link/row-note-links";
import { useNewNoteNamePrompt } from "./features/block-link/new-note-name-dialog";
import { buildNewNoteSlashItem } from "./features/block-link/new-note-slash-item";
import {
  applyMentionRenameToLiveEditor,
  resolveRenameSourceTitle,
  createLiveMentionRenameQueue,
  type LiveMentionRenameQueue,
  type PendingMentionRename,
} from "./features/block-link/mention-rename";
import type { BlockLink } from "./lib/block-link-types";
import {
  ProvGraphPanel,
  isSystemActivity,
} from "./features/prov-generator";
import {
  GraphLinksPanel,
  GlobalGraphView,
  StepsHubView,
  FLOWS_KIND,
  buildGlobalGraph,
  parseExternalSource,
} from "./features/network-graph";
import { GraphLineageSidePanel } from "./features/network-graph/graph-lineage-side-panel";
import { ReleaseNotesPanel } from "./features/release-notes";
import {
  AiAssistantProvider,
  AiAssistantPanel,
  useAiAssistant,
  runAgent,
  generateTitle,
  buildAiDerivedDocument,
} from "./features/ai-assistant";
import { generateNoteTitle, toChatAppPanels } from "./features/ai-assistant/api";
import { useSourceLinks } from "./features/ai-assistant/panel";
import type { AttachedNote } from "./features/ai-assistant/panel";
import type { AgentChatMessage, AgentRunRequest } from "./features/ai-assistant";
import { buildAttachmentSuffix } from "./features/ai-assistant/attachment-suffix";
import { buildChatModelMessages, type TurnWithImages } from "./features/chat-images";
import { buildQuotedChatMessage, buildQuotedRetrievalQuery } from "./features/ai-assistant/quoted-context";
import { buildPageRetrievalQuery } from "./features/ai-assistant/retrieval-topic";
import {
  chatRunManager,
  buildRunScopeChat,
  type ChatRunState,
  type ChatRunApplyHandle,
} from "./features/ai-assistant/chat-run-manager";
import { upsertChat } from "./features/ai-assistant/store";
import { saveNoteDoc } from "./features/note-save";
import { withSavedProvenance as applySavedProvenance, type SavedProvenance } from "./features/note-save/saved-provenance";
import { skippedFlushResult } from "./features/note-save/skipped-flush-result";
import { applyLiveExternalDocDetailed, flushPeekSaves, hasPendingPeekEdits, pendingPeekSave, queuePeekSave, registerLivePeek } from "./lib/peek-save-queue";
import {
  isMaintenanceRecordFailed,
  isMaintenanceSaveBusy,
  isMaintenanceSaveFailed,
  useKnowledgeMaintenance,
  activeRunIds,
  type MaintenanceOperationHandle,
  type MaintenanceRunHandle,
  type UndoTarget,
} from "./features/knowledge-maintenance";
import type { MaintenanceListBinding } from "./features/knowledge-maintenance/MaintenanceRunList";
import { useAppHeartbeat } from "./features/app-heartbeat/use-app-heartbeat";
import { recordMemoBacklinks, requireMemoIndexLoaded, shouldRetryFailedPages, useMcpNotices, useOpenPagesBeacon } from "./features/mcp-live";
import { useFeatureFlagsMirror } from "./features/mcp-bridge/feature-flags-mirror";
import { useEmbeddingBackfill } from "./features/wiki/embedding-backfill";
import { refreshEmbeddingDefaultProbe } from "./features/embedding/default-probe";
import { EMBEDDING_MODEL_DOWNLOADING_EVENT } from "./features/embedding/client";
import { extractLabelMarkersFromBlocks, convertExtractedProcedureBlocksToSteps } from "./features/ai-assistant/label-markers";
import { splitSourceMentions, linkifySourceMentions } from "./features/ai-assistant/source-mentions";
import { setParamLinkResolver, setParamLinkSuggestions } from "./features/network-graph/param-link";
import { rememberBlobUrl } from "./features/inline-image/spec";
import { publishTableColumns } from "./blocks/calc/table-scope";
import { applyCalcWritebacks, type CalcWritebackRequest } from "./blocks/calc/writeback";
import { hasCalcTargetWithin, remapCalcTargetsInEditor } from "./blocks/calc/remap-targets";
import { isLinkedEntry, isPlaceUrl } from "./features/linked-files/link-url";
import {
  LINKED_DATA_IMPORT_EVENT,
  LINKED_READ_DECLINED,
  findLinkOf,
  isLinkedDataImportable,
  readFromLabel,
  placeAndPathOf,
  readLinkedText,
  type LinkedImportRequest,
} from "./features/linked-files/linked-import";
import { needsReadConfirm, recordLinkedImport } from "./features/linked-files/linked-import-ledger";
import { readErrorMessageKey } from "./features/linked-files/places";
import { displayTypeOf, resolvePickerDisplayMode } from "./features/linked-files/display-type";
import { assembleCitedAssetContext, gatherDerivedKnowledge, resolveAttachedNoteContents, unreadableHtmlContext, type GroundingScope } from "./features/ai-assistant/cited-document-context";
import { DEFAULT_GROUNDING_SCOPE, includesCrossSearch, isHelpScope } from "./lib/grounding-scope";
import { SettingsModal, isAgentConfigured, setAiModelsAvailable, getLLMModels, getSelectedModel, getDisabledTools, getChatSynthesisModelName, getStandardModelName, getPreciseModelName, loadSettings, isAtomLayerEnabled, isClaimsEnabled, hiddenKnowledgeKinds, claimsTurnedOffByDefaultChange, saveSettings, isStandardTierEnabled, isPreciseTierEnabled, isSourceSummariesEnabled, isAutoFullCheckEnabled, isAgenticSearchEnabled, isNewNotesOnA4, isSynthesisEnabled, getAtomizeIngestBudget, type ExperimentalSettings, type FeatureFlags } from "./features/settings";
import { useStorage, type StorageInitFailure } from "./lib/storage/use-storage";
import { setServerStorageToken } from "./lib/storage/providers/server-fs";
import { getActiveProvider } from "./lib/storage/registry";
import { migrateToLatest } from "./lib/document-migration";
import { registerEditFileHost, registerLiveEditor } from "./features/ai-assistant/edit-proposal/controller";
import { diffBlocksToOps } from "./features/ai-assistant/edit-proposal/edit-ops";
import { createEditFileHost } from "./features/ai-assistant/edit-proposal/file-host";
import { createAppUsageRecorder } from "./features/ai-usage/app-recorder";
import { refsFromCitedTitles } from "./features/ai-usage/usage-log";
import { contextTitles } from "./features/standalone-chat/used-pages";
import { loadUsageActivity } from "./features/ai-usage/usage-activity";
import { takeSnapshot, listSnapshots, deleteSnapshot, renameSnapshot, loadSnapshot, buildRestoredDocument } from "./features/version-snapshots/snapshot-store";
import type { SnapshotMeta } from "./features/version-snapshots/types";
import type { SnapshotRowSeal } from "./features/version-snapshots/SnapshotRow";
import {
  sealAndTimestamp,
  summarizeSeals,
  verifySealReport,
  retryPendingProofs,
} from "./features/version-seal/seal-actions";
import { formatSealReport } from "./features/version-seal/report-text";
import { collectEvidenceFiles, zipEvidence } from "./features/version-seal/evidence-export";
import type { ChatAppPanel, ChatEditProposal, ChatImageRef, ChatMessage, GraphiumDocument, NoteLink, PaperSize, SourceCheckEntry, SourceCheckProfile, TopicType, WikiMeta } from "./lib/document-types";
import { applyNewNoteWidth } from "./features/paper-mode/new-note-draft";
import { bodyWidthToDocFields, newNoteBodyWidth,resolveBodyWidth, type BodyWidth, toggleA4Choice, toggleFullWidthChoice, effectivePaperMode, withNormalizedBodyWidth } from "./features/paper-mode/body-width";
import { PaperFrame } from "./features/paper-mode/PaperFrame";
import { PageGuides } from "./features/paper-mode/PageGuides";
import { applyPrintPageBreaks } from "./features/paper-mode/measure-print-layout";
import { findPaperSheetWidth, shouldAutoOpenProvPanel } from "./features/paper-mode/paper-layout";
import {
  decideStepPanelAutoOpen,
  formatStepBadge,
  isUserCloseOfAutoOpenedStepPanel,
  stepRailBadgeCount,
} from "./features/paper-mode/step-panel-auto-open";
import { getMcpServers, isAutoOpenStepPanelEnabled, setAutoOpenStepPanelEnabled } from "./features/settings/store";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "./lib/document-version";
import { carryUnknownFields } from "./lib/document-unknown-fields";
import { recordRevision, detectActivityType, type RecordRevisionOptions } from "./features/document-provenance/tracker";
import type { EditActivityType } from "./features/document-provenance/types";
import { recordAiDraftAdopts, setAiDraftAdoptHandler, type AiDraftAdoptRecord } from "./features/document-provenance/ai-draft-adopt";
import type { ProposalDiff } from "./features/sharing/proposal-diff";
import { useNoteRevisionOffers } from "./features/note-revision-offer/use-note-revision-offers";
import {
  NoteRevisionOffersBadge,
  NoteRevisionOffersPanel,
  type AdoptRevisionOfferRequest,
} from "./features/note-revision-offer/NoteRevisionOffersPanel";
import { revisionOfferAgentLabel } from "./features/note-revision-offer/offer-file";
import { loadAuthorIdentity } from "./features/identity";
import {
  getSharedRoot,
  getBlobRoot,
  getSharedFolders,
  getBlobRootForCleanup,
  getShareIncludesPrivateHistory,
  pickInboxRoot,
  type SharedEntry,
} from "./lib/storage/shared";
// モバイル受信箱（<root>/Inbox/ の未取り込みファイル）。top バレル(./features/mobile-capture)は
// inbox を再export しないため、inbox サブバレルから直接 import する。
import {
  getInboxRoot, setInboxRoot, getInboxKeepArchive, setInboxKeepArchive, useInboxConfig, runInboxImport, FolderInbox, InboxView,
  MobileInboxPanel, INBOX_DRAG_MIME, useInboxPending, cursorInsertTarget, dropInsertTarget, insertInboxItems, readInboxDragNames,
  type InboxInsertable, type InboxInsertTarget, type MobileInboxBinding, type InboxImportResult, type InboxCapturedPayload,
} from "./features/mobile-capture/inbox";
import { RecordsView } from "./features/record-dashboard/RecordsView";
import type { SharedLibraryTab as SharedLibraryNavTab } from "./features/sharing/SharedLibraryTable";
import type { SharedLibraryNavState } from "./features/sharing/SharedLibraryView";
import { useMemoConnections } from "./features/memo-connections/memo-connection-store";
import { selectInboxOcrTargets } from "./features/mobile-capture/inbox/ocr-targets";
import { selectInboxTranscribeTargets } from "./features/mobile-capture/inbox/transcribe-targets";
import { enqueueInboxTranscribe } from "./features/meeting-recorder/inbox-auto-transcribe";
import { InboxTranscribeToast, type InboxTranscribeToastState } from "./features/meeting-recorder/InboxTranscribeToast";
import type { CaptureRef } from "./features/mobile-capture/inbox/types";
import { useWebClipInbox, appendClipQuote, WebClipPairingPrompt, WEB_CLIP_FOLDER } from "./features/web-clip";
import {
  shareNote,
  isSharedCopyNewer,
  shareKnowledge,
  forkSharedNote,
  resolvePlanRowForNote,
  saveForkBase,
  forkSharedKnowledge,
  unshareEntry,
  SharedLibraryView,
  SharedNoteView,
  useSharedLibrary,
  type SharedNoteViewProps,
  materializeSharedBlobs,
  BulkShareModal,
  notifySharedLibraryChanged,
  refreshSharedLibrary,
  getSharedLibraryRoot,
  getSharedEntryRoot,
  resolveShareTarget,
  readSharedEntryBody,
  getSharedLibrarySnapshot,
  useSharedLibrarySync,
  ShareTemplateDialog,
  ShareToFolderDialog,
  ensureSharedEntryRoots,
  findCrossFolderCitations,
  confirmCrossFolderCitations,
  decideHiddenSources,
  needsSharedFolderChoice,
  ProposeChangesDialog,
  UpdateSharedNoteDialog,
  UpdateConflictDialog,
  useSharedNoteAcceptsUpdates,
  withdrawProposal,
  resolveProposalBase,
  saveSharedNoteLink,
  resolveSharedNoteId,
  type BulkShareTarget,
} from "./features/sharing";
// 共有コメント（右パネル「コメント」タブ・ヘッダのバッジ・レールのアイコン）。
// バレル（./features/sharing）ではなくファイル直 import なのは、共有ストアを
// 購読するのがこの 3 つの部品だけで、ノート本体を巻き込みたくないため。
import {
  NoteSharedCommentsPanel,
  NoteSharedCommentsBadge,
  NoteSharedCommentsRailIcon,
} from "./features/sharing/NoteSharedCommentsPanel";
// 「変更の提案」の状態バッジ。コメントのバッジと同じ理由でファイル直 import
// （共有ストアを購読するのはこの部品の中だけに閉じる）
import { NoteProposalStatusBadge } from "./features/sharing/NoteProposalStatusBadge";
// 提案を取り込む側（§25b B）。右パネルの「提案」タブ・ヘッダのバッジ・レールの
// アイコン。useNoteProposalCount だけは件数（数値）を返すのでノート本体から呼べる
// —— 件数が変わらない限り再描画が起きない
import {
  NoteProposalsPanel,
  NoteProposalsBadge,
  NoteProposalsRailIcon,
  useNoteProposalCount,
  type AdoptProposalRequest,
} from "./features/sharing/NoteProposalsPanel";
// 派生元チップ（§25b F）。同じ理由でファイル直 import
import { NoteForkedFromChip } from "./features/sharing/NoteForkedFromChip";
// 計画の行ごとに共有された記録（ヘッダのバッジ・右レール・右パネル）。同じ理由でファイル直 import。
// useNotePlanRecordCount は件数（数値）を返すのでノート本体から呼べる
import {
  NotePlanRecordsLivePanel,
  NotePlanRecordsBadge,
  NotePlanRecordsRailIcon,
  useNotePlanRecordCount,
} from "./features/sharing/NotePlanRecordsPanel";
import { planSharedIdsOf, readPlanRowRef } from "./features/sharing/plan-row-ref";
import { applyProposalChanges, collectAdoptedProposals } from "./features/sharing/proposal-apply";
import { applyAdoptedPageAnnotations } from "./features/sharing/proposal-adopt-stores";
import { buildNoteSharedGraph } from "./features/sharing/note-shared-graph";
import { clearForkBase } from "./features/sharing/fork-base";
import { LocalFolderBlobProvider, type BlobRef } from "./lib/storage/shared";
// 共有ノート内の画像・ファイルを自分の素材に取り込むときの mime 判定（fork の materialize と同じ経路）
import { sniffMimeType, extensionForMime } from "./features/sharing/materialize-blobs";
import { DocumentProvenancePanel } from "./features/document-provenance";
import { cn } from "./lib/utils";
import { NoteListView, TrashView, buildKnowledgeMap, findIncomingReferences, readIndexFile, getActiveNotes, type GraphiumIndex, type NoteIndexEntry } from "./features/navigation";
import type { LintIssue, LintReport, WikiSnapshot } from "./server/services/wiki-linter";
import type { LintProgress } from "./features/wiki/wiki-service";
import { UNFILED_PATH, buildFolderTree, childFoldersOf, collectFolderSource, splitFolderPath } from "./features/note-context/folder-tree-model";
import { assetFolderValues, buildNoteFolderLookup, type NoteFolderLookup } from "./features/asset-browser/asset-folders";
import { buildGeneratedNoteFolders, GENERATED_NOTE_FOLDER_KEYS, type GeneratedNoteKind } from "./features/note-context/generated-folders";
import type { EditMediaContexts } from "./features/asset-browser/media-index";
import { resolveAssetBackAction, stepsBackToNote } from "./features/asset-browser/asset-back";
import { addFolderDefinition, ensureFolderDefinitions, removeFolderDefinition, renameFolderDefinition } from "./features/note-context/folder-store";
import { FolderMenu } from "./features/note-context/FolderMenu";
import { computeFolderDrop } from "./features/note-context/folder-drop";
import { ContextBadge } from "./features/note-context/ContextBadge";
import { ContextTagPicker } from "./features/note-context/ContextTagPicker";
import { SourceDateLine } from "./features/source-date/SourceDateLine";
import { normalizeStoredSourceDate } from "./lib/source-date";
import { aggregateNoteContexts, addNoteContext, removeNoteContext, replaceNoteContext } from "./features/note-context/context-tags";
import { OpenedCopyNotice } from "./features/asset-browser/OpenedCopyNotice";
import {
  useMaterialOffers,
  MaterialOfferNoticeView,
  MaterialOfferSection,
  materialBlockFor,
  appendBlockToDoc,
  OFFER_EXPIRE_DAYS,
} from "./features/material-offer";
import { useInstrumentRuns, InstrumentRunSection, type SeriesLabels, type RunGroup } from "./features/instrument-runs";
import { ChartOfferSection } from "./features/chart-offer/ChartOfferSection";
import { useChartOffers } from "./features/chart-offer/use-chart-offers";
import { CHART_OFFER_EXPIRE_DAYS } from "./features/chart-offer/offer-file";
import {
  planAutoTidy, leftoverReport, topicConsolidationIssues,
  type AutoTidyDone,
} from "./features/wiki/auto-tidy";
import {
  collectSourceCheckFixTargets, planSourceCheckFixes, stillNeedsFix,
  type AutoSourceCheckDone,
} from "./features/source-check/auto-fix";
import { buildDisagreements, buildUnbacked } from "./features/source-check/disagreements";
import { attachSourceCheck } from "./features/source-check/attach";
import { ingestPending, leftoverIngest } from "./features/wiki/ingest-pending";
import type { AutoUpkeepProgress, AutoUpkeepResult } from "./features/wiki/auto-upkeep";
import type { ReconcileConflict, ReconcileDisagreement, ReconcileUnbacked } from "./features/wiki/reconcile-types";
import { extractSectionsFromBlocks, buildRewrittenPages, urlReferenceTitle, reconcileWikiPage, setSourceDateLookup } from "./features/wiki/wiki-service";
import { findSourceDrift, type SourceDrift } from "./features/wiki/source-drift";
import { SourceDriftNotice } from "./features/wiki/SourceDriftNotice";
import { relinkTopicMentions } from "./features/wiki/topic-mention-links";
import { useHashRouter, readPeekFromHash, type AppRoute, type RouteActions } from "./hooks/use-hash-router";
import {
  WikiListView, WikiLogView, WikiLintView, type WikiLintTab, WikiBanner, WikiContextDrawer, findRelatedBySharedSources,
  IngestToast, stampIngestTimings, type IngestToastState, type IngestToastItem, type IngestStage, type IngestStageStatus,
  ingestNote, backfillFrames, ingestFromUrl, ingestFromChat, ingestFromPdf, ingestFromDocx, ingestFromConversation, ingestFromMultiSource,
  extractPlainTextFromDoc,
  type MultiSourcePart,
  buildWikiDocument, mergeIntoWikiDocument, rewriteAndMerge, embedWikiSections,
  extractBodyPreview,
  // Lint（自動実行用）
  lintWikis, buildWikiSnapshots, mergeMissingSourceIssues,
  // 機械的な自動アーカイブ（LLM 不要）
  detectAutoArchivable,
  // 資料の一部欠落（LLM 不要）
  detectMissingSourceIssues,
  // 構造化インデックス
  buildWikiIndex, formatWikiIndexForLLM, formatWikiIndexForQuery, WIKI_INDEX_FULL_CHARS,
  // Synthesis
  buildClaimSnapshots, MAX_SNAPSHOTS_PER_RUN,
  type ClaimSnapshot,
  type AtomCandidate, getDocEmbedding, buildClusterSlice, planCoverageSeeds,
  rankCandidatesByRelevance,
  // Atom（実験的）
  atomizeConcepts, buildAtomDocument, buildContradictingAtomDocument, linkExistingAtomConflict, reinforceAtomWithClaims, filterSelfFromDerivedFromClaims,
  // Discovery 共通: embedding ベース重複検出（候補探し）+ LLM 判定（同じ/矛盾/別物）
  partitionCandidatesByEmbedding, resolveAtomDuplicates, judgeAtomReinforcements,
  // インライン引用リンク
  buildNoteIndex,
  // 操作ログ
  wikiLog,
  // 点検の「見てほしいことがある」印
  saveLintBadgeSummary, markLintOpened, getLintBadgeState, shouldShowLintBadge,
  // 一括ナレッジ化の「取り込み済みで変わっていない」スキップ判定
  mediaKnowledgeSourceId, createKnowledgeDocLoader, isUnchangedSinceLastIngest,
  // Topic（話題。知見はもう材料にしない — 旧形式の割り当て系は撤去済み）
  extractTopicOneLiner,
  type ExistingTopicRef,
  consolidateExistingTopics, type ExistingTopicForMerge,
  consolidateTopics, planExistingTopicMerges,
  mergeTopicsExplicit, normalizeTopicTitle,
  mergeAtomsExplicit,
  runSourceTopicStage, mergeSourceTopicStageResults, type SourceTopicStageInput, type SourceTopicStageResult,
  linkClaimsToTopicsForSource, judgeClaimTopicLinks, type ClaimTopicLinkEntry, type ClaimTopicLinkResult,
  planClaimTopicLinkBackfill, runClaimTopicLinkBackfill, parseClaimTopicLinkCheckpoint,
  CLAIM_TOPIC_LINK_CHECKPOINT_KEY, CLAIM_TOPIC_LINK_CHECKPOINT_FILE,
  planSourceTopicBackfill, runSourceTopicBackfill, settleSourceTopicBackfill, parseSourceTopicBackfillCheckpoint,
  countClaimsBySource, SOURCE_TOPIC_BACKFILL_CHECKPOINT_KEY, SOURCE_TOPIC_BACKFILL_CHECKPOINT_FILE,
  type SourceTopicBackfillEntry, type SourceTopicBackfillStageProgress,
  rebuildTopicFromSources,
  planTopicRebuild, type TopicRebuildTarget,
  isIngestInsufficient,
  buildSourceBackedWikiDocument, rebuildSourceBackedWikiDocument,
  surveySourceForWindows, assignTopicTypes, summarizeSource, findSourceSummaryId, isSummarySourceId,
  rewriteAnswerFromConversation,
  type AnswerRewriteConversationMessage,
} from "./features/wiki";
import { planThingGroups, composeThingBody, type ThingGroup } from "./features/wiki/thing-groups";
import { useUpkeepJobs } from "./features/wiki/use-upkeep-jobs";
import type { ThingGroupProgressHooks, ThingGroupResult } from "./features/wiki/ThingGroupsSection";
import { buildSourceCheckStatements } from "./features/source-check/build-statements";
import { planSourceCheck } from "./features/source-check/plan";
import { wrapMaterialFrame, setWikiIndexForRetriever, setWikiTitleMap, setWikiKindMap, setWikiTopicMembers, setNoteTitleMap, getSourceTitleToRefMap } from "./features/wiki/retriever";
import { setAgentProgress, clearAgentProgress } from "./features/ai-assistant/agent-progress";
import { setProvGraphData } from "./features/ai-assistant/prov-graph-tools";
import { useLexicalIndexSync } from "./features/lexical-search";
import { KnowledgeStatusChip } from "./features/wiki/KnowledgeStatusChip";
import { checkValidity } from "./features/world-grounding";
import { saveWorldValidity } from "./features/world-grounding/save";
import { ingestUrlToProv, ingestPdfToProv, ingestDocxToProv, buildProvNoteDocument, collectLabelVocabulary, collectLabelInventory, alignExtractedBlocks, alignAnswerMarkdown, type ProvIngesterBlock } from "./features/url-to-prov";
import { planFromAnswer } from "./features/url-to-prov/plan-from-answer-api";
import { appendPlanCheckSection, buildPlanDocument, buildRunBlocks, linkRunsInPlan, procedureStepNames, resolveAnswerReferences } from "./features/url-to-prov/plan-note-builder";
import { checkPlan } from "./features/url-to-prov/plan-check-api";
import { noteToMarkdown } from "./mcp/note-text";
import { translatePdfToNote, translateUrlToNote, fetchReaderArticle, isSameLanguage } from "./features/pdf-translate/translate-service";
import { SkillListView, SkillBanner, SkillDialog, buildSkillDocument, extractSkillPrompt, buildSkillPromptSection, pickActiveSkills } from "./features/skill";
import { StandaloneChatWorkspace } from "./features/standalone-chat/StandaloneChatWorkspace";
import { StandaloneChatNav } from "./features/standalone-chat/StandaloneChatNav";
import { StandaloneChatGraph } from "./features/standalone-chat/StandaloneChatGraph";
import {
  loadStandaloneChatIndex,
  loadStandaloneChat,
  saveStandaloneChat,
  deleteStandaloneChat,
  createStandaloneChat,
  renameStandaloneChat,
} from "./features/standalone-chat/store";
import { shouldGenerateChatTitle } from "./features/standalone-chat/title";
import { toStandaloneChatScope } from "./features/standalone-chat/scope";
import { collectFolderScopeIds, normalizeFolderScope } from "./features/note-context/folder-scope";
import type { StandaloneChat, StandaloneChatSummary } from "./features/standalone-chat/types";
import type { WikiKind } from "./lib/document-types";
import { lowestEpistemicStatus } from "./lib/document-types";
import { MobileCaptureView, MemoGalleryView, MemoPickerModal, setMemoPickerCallback, CaptureDialog, getTrashedCaptures, getArchivedCaptures, resolveMemoBlockLabel, isCaptureStoreEmpty, MEMO_TARGET_NONE, memoTargetToSources, toMemoExcerpt, resolveNoteViewContext, resolveQuickMemoTarget } from "./features/mobile-capture";
import type { MemoTarget, NoteViewMemoContext } from "./features/mobile-capture";
import { TemplateListView } from "./features/template/TemplateListView";
import { TemplateViewBanner } from "./features/template/TemplateViewBanner";
import { loadTemplateForView, templateViewDocKey, templatePeekId, templateSourceKey, type LoadedTemplateView, type TemplateViewSource, type TemplatePeekSource } from "./features/template/template-view";
import { duplicateTemplateToUser } from "./features/template/template-file-io";
import { TemplatePeekNotice } from "./features/template/TemplatePeekNotice";
import { startTemplateViewing } from "./features/template/template-edit";
import { McpAppAutoLoadContext } from "./blocks/mcp-app/auto-load";
import { DiagramAutoLoadContext } from "./blocks/diagram/auto-load";
import { useTemplatePicker, buildDocumentFromTemplate, deserializeTemplate, SaveTemplateDialog, TemplatePickerModal, createNoteFromOfficialTemplate, createNoteFromUserTemplate, isUserTemplateSupported, TemplateEditBanner, templateEditDocKey, userTemplateToEditDocument, startTemplateEditing, setUserTemplateEditHandler, getUserTemplate, updateUserTemplate, updateUserTemplateAttributes, revertUserTemplate, type TemplateEditing, type UserTemplateRecord } from "./features/template";
import {
  CitePickerModal,
  setCitePickerCallback,
  citeKindsToShow,
  type CitePickerKind,
} from "./features/cite-picker";
import { SharedCitePickerModal } from "./features/sharing/SharedCitePickerModal";
import {
  setSharedCitePickerCallback,
  setSharedEntryOpenCallback,
  openSharedEntry,
  insertSharedCitations,
} from "./blocks/shared-citation";
import { tryConvertSharedCitationPaste } from "./blocks/shared-citation/paste";
import { collectNewSharedCitationSources } from "./blocks/shared-citation/collect";
import type { CaptureEntry, MemoGeneratedBy, MemoSourceAsset, MemoSourceEdge, MemoSourceNote } from "./features/mobile-capture";
import {
  AssetGalleryView,
  MediaPickerModal,
  NoteMemosSection,
  MemoBlockLayer,
  setMediaPickerCallback,
  DEFAULT_MEDIA_SLASH_KEYS,
  UrlPasteMenu,
  extractDomain,
  generateUrlBookmarkId,
  getFaviconUrl,
  buildUrlPeekEntry,
  buildMemoPeekEntry,
  isHttpUrl,
  computeUrlPasteMenuPosition,
  buildPastedTextContent,
  insertBookmarkBlockFromPaste,
  retroLinkifyPastedUrl,
  registerUrlAsset,
  type MediaType,
  findBlockIdsByMediaUrl,
  mediaBlockNameProp,
  type MediaIndexEntry,
  type AssetDisplayMode,
  hasExpandedOffice,
  getLatestMediaIndex,
  withFreshUrlMeta,
} from "./features/asset-browser";
import { extractEmbeddedPdfImages, embeddedImageToFile } from "./features/asset-browser/pdf-image-extractor";
import { MAX_HASH_BYTES } from "./features/asset-browser/dedupe";
import { fetchRemoteImageAsFile } from "./features/asset-browser/remote-image";
import { MaterialSidePeek } from "./features/asset-browser/MaterialSidePeek";
import { setSelectionMemoOpener } from "./features/asset-browser/memo-toolbar";
import { resolveBlockMaterial } from "./features/asset-browser/block-material";
import { setImagePeekCallback } from "./blocks/image-peek";
import { useT, t as tStatic, getLocale, getGenerationLanguage } from "./i18n";
import { toGenerationLanguage } from "./lib/language";
import { readAppDataFile, writeAppDataFile } from "./lib/storage/app-data-file";
import { queueNoteChat, takeNoteChat } from "./features/excel-calc/pending-chat";
import type { ExcelToCalcResult } from "./features/excel-calc/types";
import { aiErrorFromResponse, ensureAgentConfigured, localizeAiError, AI_NOT_CONFIGURED_EVENT, EMBEDDING_FAILED_EVENT, COPILOT_AUTH_EXPIRED_EVENT, CHATGPT_AUTH_EXPIRED_EVENT, CHATGPT_LIMIT_REACHED_EVENT } from "./lib/ai-error";
import { isAbortError } from "./lib/abort-error";
import { isBlankText, visibleTextLength } from "./lib/blank-text";
import { printNote, PrintToast } from "./features/pdf-export";
import { VoiceRoutingDialog } from "./features/voice-routing/VoiceRoutingDialog";
import { PaperNotesDialog } from "./features/paper-notes/PaperNotesDialog";
import { provDocToFlowGraph, type FlowGraphData } from "./features/network-graph/activity-graph-adapter";
import { PaperNotesButton } from "./features/paper-notes/PaperNotesButton";
import { restorePaperInputs, takePaperInputs } from "./features/paper-notes/paper-input-log";
import { collectBlockIds, restoreVoiceInputs, takeVoiceInputs } from "./features/voice-writing/voice-input-log";
import type { PaperInputRecord, VoiceInputRecord } from "./features/document-provenance/types";
import { collectAllSteps } from "./blocks/step/view";
import { setCurrentNoteTitle } from "./features/meeting-recorder/store";
import { useTranscribeJobs } from "./features/meeting-recorder/use-meeting-recorder";
import { loadTranscriptText } from "./features/meeting-recorder/transcript-text";
import { setMeetingNoteActions } from "./features/meeting-recorder/note-actions";
import { getOpenNoteEditor } from "./lib/open-note-editors";
import { newId } from "./lib/id";
import { MeetingRecorderSidebar } from "./features/meeting-recorder/MeetingRecorderSidebar";
import { VoiceWritingSidebar } from "./features/voice-writing/VoiceWritingSidebar";
import { VoiceWritingButton, canUseVoiceWriting } from "./features/voice-writing/VoiceWritingButton";
import { buildVoiceAskProposal } from "./features/voice-writing/ask-bridge";
import type { VoiceAsk } from "./features/voice-writing/controller";
import { MeetingRecorderMount, type MeetingBlockInsertProps } from "./features/meeting-recorder/MeetingRecorderMount";
import { buildMeetingTranscriptBlock, insertMeetingTranscriptBlock, READY_MEETING_BLOCK_PROPS } from "./blocks/meeting-transcript";
import { exportNoteToMarkdown } from "./features/markdown-export";
import { ExportBundleHost } from "./features/export-bundle/ExportBundleHost";
import { blocksToMarkdown } from "./features/markdown-export/blocks-to-markdown";
import { selectNoteScopedWikiIds, type WikiEntityInfo } from "./features/prov-export";
// 新しい書き出しはバレル（index.ts）を避けて個別ファイルから import する
import { buildNoteProvJsonLd, stripDocKeyPrefix } from "./features/prov-export/note-export";
import { collectNoteProvExtras } from "./features/prov-export/note-extras";
import { buildPlanProvJsonLd, type PlanProvExportInput } from "./features/prov-export/plan-export";
import { generateProvDocument } from "./features/prov-generator/generator";
import { pageToGeneratorInput } from "./features/prov-generator/page-input";
import { buildPlanFlowGraph, collectOperationRows, collectOperationRowsFromBlocks, PLAN_FLOW_MAX_DEPTH } from "./features/network-graph/plan-flow";
import { getLatestProcessIndex } from "./features/network-graph/process-index";
import { isPlanNote, resolveNoteKind, type NoteKind } from "./features/note-context/reserved-folders";
import { PlanNoteChip } from "./components/plan-note-mark";

// hooks
import { useAutoSave } from "./hooks/use-auto-save";
import type { EditorSaveTarget } from "./hooks/use-file-manager";
import { usePeekSettledDoc } from "./hooks/use-peek-settled-doc";
import { useImeEnterGuard } from "./hooks/use-ime-enter-guard";
import { useNarrowPane } from "./hooks/use-narrow-pane";
import { NARROW_PANE_ATTR, resolvePaneSpacing } from "./lib/pane-layout";
import { useAutoGrounding } from "./hooks/use-auto-grounding";
import {
  useSourceCheck,
  useSourceCheckStale,
  sourceCheckLlmCallsFor,
  resolveSourceCheckTitles,
  buildResolveDeps as buildSourceCheckResolveDeps,
} from "./features/source-check/use-source-check";
import { resolveSourceText } from "./features/source-check/resolve-source-text";
import { buildNeedsReviewList } from "./features/source-check/needs-review";
import { parseClaimSourceId } from "./features/source-check/claim-source-id";
import { useAutoSourceCheck } from "./features/source-check/use-auto-source-check";
import { useProvGeneration } from "./hooks/use-prov-generation";
import { useFileManager } from "./hooks/use-file-manager";
import { useCapture } from "./hooks/use-capture";
import { ensureReactionsLoaded, setReactionsOnCreate } from "./features/reactions/reaction-store";
import type { MemoSourceView } from "./features/mobile-capture/memo-source";
import type { ReactionValue } from "./features/reactions/ReactionButtons";

// components
import { WelcomeDialog } from "./components/WelcomeDialog";
import { isDemoMode } from "./lib/demo/demo-mode";
import { FileSidebar } from "./components/FileSidebar";
import { formatShortcut, sidebarToggleShortcutParams } from "./lib/shortcut-label";
import { NoteSideMenu, collectBlockScope, setOpenLinkDropdownFn, setOpenBlockMemoFn } from "./components/side-menu";
import { NoteFormattingToolbar } from "./components/formatting-toolbar";
import { SourceDocPanel, extractBlockTitle } from "./components/SourceDocPanel";
import { UpdateBanner } from "./components/UpdateBanner";
import { BackendDownBanner } from "./components/BackendDownBanner";
import { MissingApiKeyBanner } from "./components/MissingApiKeyBanner";
import { MobileHeader } from "./components/MobileHeader";
import { Sheet } from "./ui/sheet";
import { confirmAction } from "./ui/confirm-dialog";
import { useIsDesktop } from "./hooks/use-media-query";
import {
  RIGHT_PANEL_BODY_MIN_WIDTH,
  RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
  RIGHT_PANEL_FLEX_MIN_WIDTH,
  resolveRightPanelDefaultWidth,
  shouldAutoOpenRightPanel,
  shouldOverlaySidePeek,
  useLeftSidebarWidth,
  useRightPanelWidth,
} from "./hooks/use-resizable-width";
import { ResizeHandle } from "./components/ResizeHandle";
import { useListSearchHotkey } from "./hooks/use-list-search-hotkey";
import { Composer, useComposer, type ComposerSubmission, type DiscoveryCard } from "./features/composer";
import { setVoiceHintSource } from "./features/voice-input/hint-terms";
import { buildDiscoveryCards, promptForDiscoveryCard } from "./features/composer/discovery-cards";
import { cleanSuggestionText, deriveSuggestionTitle, type KnowledgeCandidate } from "./features/composer/verb-suggestion-doc";
import { convertCitationsToSourceRefs } from "./features/ai-assistant/citation-normalize";
import type { WikiLogEntry } from "./features/wiki/wiki-log";
import { EmptyNoteGuide } from "./features/onboarding";

import type { GraphiumFile } from "./lib/document-types";
import type { NoteGraphData, LineageNode, LineageSources } from "./features/network-graph";
import type { CitationSource } from "./features/asset-browser/SelectionPill";
import { SelectionQuoteProvider } from "./features/asset-browser/selection-quote-context";
import { buildSelectionSourceAsset } from "./features/asset-browser/selection-memo";
import { focusFromSourceCheck, type MaterialFocus, type SourceCheckOpenAt } from "./features/asset-browser/pdf-quote-anchor";

// URL 原文の Reader 取得（ノート内参照 grounding 用, B-runtime）は共有チョークポイント
// url-text-loader.ts の loadUrlText を使う（PDF URL は pdf-proxy 経由でテキスト抽出）。
// 永続保存版（B-persist）は下の persistUrlSourceText / loadMediaText。
import { loadUrlText } from "./features/ai-assistant/url-text-loader";
import { isPdfUrlError } from "./lib/pdf-url";

/**
 * 取り込み完了トーストの独立行に出す「破棄した frame 項目」の注記（0 件なら undefined）。
 * 結果行に連結すると truncate で隠れるため、IngestToastItem.notice に入れる。
 */
/** チャットの答えを入れる前の名寄せを待つ上限。越えたら寄せる前の答えで進める */
const CHAT_ALIGN_TIMEOUT_MS = 20_000;

/** ノートのフォルダの組を比べるための鍵（正規化して順に並べる。空は ""） */
/** 保存前の新しいノートで、保存して id が付くのを待つ上限。書けなかったときに操作を待たせ続けない */
const ENSURE_FILE_ID_TIMEOUT_MS = 15_000;

function noteContextsKey(contexts: readonly string[] | undefined): string {
  return (normalizeNoteContexts(contexts ? [...contexts] : undefined) ?? []).join("\u0000");
}

function droppedFramesNotice(n: number | undefined): string | undefined {
  return n && n > 0 ? tStatic("ingest.droppedFrames", { n: String(n) }) : undefined;
}

/** 知見抽出（/ingest）の結果に添える注記（1 件 1 行。無ければ undefined） */
function ingestResultNotice(result: { droppedFrames?: number; omittedExistingClaims?: number }, extra: (string | undefined)[] = []): string | undefined {
  const omitted = result.omittedExistingClaims;
  const notices = [
    droppedFramesNotice(result.droppedFrames),
    omitted && omitted > 0 ? tStatic("ingest.omittedExistingClaims", { n: String(omitted) }) : undefined,
    ...extra,
  ].filter((n): n is string => !!n);
  return notices.length > 0 ? notices.join("\n") : undefined;
}

// URL の原語原文（LLM 加工前）を永続保存し、保存先メディア ID を返す（B-persist）。
// 空文字・未対応プロバイダ・保存失敗時は undefined を返し、呼び出し側は B-runtime の
// loadUrlText（都度 Reader 取得）にフォールバックする。取り込み/翻訳の成功時に呼ぶ。
async function persistUrlSourceText(text: string): Promise<string | undefined> {
  const trimmed = (text || "").trim();
  if (!trimmed) return undefined;
  const provider = getActiveProvider();
  if (!provider.saveMediaText) return undefined;
  try {
    const fileId = crypto.randomUUID();
    await provider.saveMediaText(fileId, trimmed);
    return fileId;
  } catch {
    return undefined;
  }
}

// 永続保存済みの URL 原文を取得する（B-persist）。cited-document-context の deps に渡し、
// doc.sourceTextFileId があれば loadUrlText より優先してノート内参照 grounding に載せる。
async function loadMediaText(fileId: string): Promise<string | undefined> {
  const provider = getActiveProvider();
  if (!provider.loadMediaText) return undefined;
  try {
    return await provider.loadMediaText(fileId);
  } catch {
    return undefined;
  }
}

/**
 * メモ（capture）のプレーンテキストから最小の GraphiumDocument を組む。
 * 「複数選択メモ → Knowledge 化」で、メモ本文を ingest パイプラインに流すための
 * 一時ドキュメント（保存しない。ノートは作らない）。来歴は external-source.ts の
 * "memo:<captureId>" プレフィックスで derivedFromNotes に記録されるため、
 * ノートを materialize しなくても provenance は保たれる。
 * @param text メモ本文（trim 済みを想定）
 * @param fallbackTitle 先頭が空のときのタイトル
 */
/** ingest 系 API に渡す既存 Wiki 参照 1 件分（kind === "topic" のとき oneLiner を持ちうる） */
type ExistingWikiRefForIngest = { id: string; title: string; kind: WikiKind; oneLiner?: string };

/**
 * noteIndex から「既存 Wiki 一覧」の素の参照配列（id/title/kind）を作る。
 * ingest 系 API（ingestNote/ingestFromChat/ingestFromUrl/ingestFromPdf/ingestFromDocx）
 * 5 経路すべてで共通の下ごしらえ。
 */
function buildExistingWikiRefs(notes: NoteIndexEntry[] | undefined): { id: string; title: string; kind: WikiKind }[] {
  return (notes ?? [])
    .filter((n) => n.source === "ai" && n.wikiKind)
    .map((n) => ({ id: n.noteId, title: n.title, kind: n.wikiKind! }));
}

/**
 * kind === "topic" の参照に oneLiner（定義節の先頭文）を添える。キャッシュ済みドキュメントから
 * のみ拾う（未ロードの話題は強制ロードしない — 件数が多いと重くなるため oneLiner 無し＝
 * タイトルのみで LLM に判断させる）。Karpathy の index.md と同じ「タイトル + 1 行」のための下ごしらえ。
 */
function withTopicOneLiners<T extends { id: string; kind: WikiKind }>(
  refs: T[],
  getCachedDoc: (noteId: string) => GraphiumDocument | null | undefined,
): (T & { oneLiner?: string })[] {
  return refs.map((w) => {
    if (w.kind !== "topic") return w;
    const doc = getCachedDoc(`wiki:${w.id}`);
    const oneLiner = doc ? extractTopicOneLiner(doc) : "";
    return oneLiner ? { ...w, oneLiner } : w;
  });
}

/**
 * 既存 Wiki 一覧（id/title/kind + 話題は oneLiner 付き）を ingest 系 API に渡す形で構築する。
 * ノート取り込み・チャットのナレッジ化・素材 URL/PDF/Word・URL 貼付の 5 経路すべてが
 * この関数を通す（主 ingest 経路のみ関連度順リオーダー + 上限キャップを追加で行うため、
 * その経路は buildExistingWikiRefs / withTopicOneLiners を個別に呼ぶ）。
 */
/**
 * 機械的な自動アーカイブ（LLM 不要）。空トピック・出どころ喪失知見を検出し、点検（ingest
 * 直後 / 起動時 24h 判定）の入口で先に退避してから、残りの snapshot を通常の lint に渡す。
 *
 * - 冪等: 呼び出し元の `snapshots` は fm.wikiFiles（archived/trashed 除外済み）から
 *   組み立てられている前提なので、既にアーカイブ済みのエントリはそもそも含まれない
 * - 可逆: archiveIndexEntry は soft-delete（ファイル本体は残る）。アーカイブ画面から
 *   復元できることをトースト文言で伝える
 * - 黙って減らさない: 件数をトースト（見える化）と wikiLog（"archive"）の両方に残す
 * - AI の判断（古い・冗長）はここに含めない。stale/redundant は WikiLintView 側の
 *   一括アーカイブ操作でユーザーが選ぶ
 */
async function autoArchiveEmptyWiki(
  snapshots: WikiSnapshot[],
  validNoteIds: Set<string>,
  handleArchiveWikiFile: (wikiId: string) => Promise<void>,
  setIngestToast: React.Dispatch<React.SetStateAction<IngestToastState>>,
  /** 索引にあるすべてのノート（ゴミ箱・アーカイブも含む）。渡すと、索引に無い出どころをファイルで確かめる */
  indexedNoteIds?: Set<string>,
): Promise<WikiSnapshot[]> {
  const detected = detectAutoArchivable(snapshots, validNoteIds);
  // 「出どころのノートが残っていない」は索引だけで判定している。索引にまだ載っていないノート
  // （外の AI が起動中に作ったノートなど）を出どころにしたページを片付けないよう、索引に無い
  // 出どころはファイルがあるかを確かめ、あれば残す。索引にあってゴミ箱にあるノートは今までどおり「無い」扱い
  const candidates: typeof detected = [];
  for (const c of detected) {
    if (c.reason !== "empty-topic" && indexedNoteIds) {
      const sources = (snapshots.find((s) => s.id === c.id)?.derivedFromNotes ?? []).filter(
        (id) => !id.includes(":") && !indexedNoteIds.has(id),
      );
      let unindexedSourceExists = false;
      for (const id of sources) {
        try {
          await getActiveProvider().loadFile(id);
          unindexedSourceExists = true;
          break;
        } catch {
          // 読めない＝無い
        }
      }
      if (unindexedSourceExists) continue;
    }
    candidates.push(c);
  }
  if (candidates.length === 0) return snapshots;

  for (const candidate of candidates) {
    await handleArchiveWikiFile(candidate.id);
  }

  wikiLog.append(
    "archive",
    candidates.map((c) => c.id),
    `Auto-archived ${candidates.length} empty page(s): ${candidates.map((c) => `"${c.title}"`).join(", ")}`,
  ).catch(() => {});

  setIngestToast((prev) => ({
    items: [
      ...(prev?.items ?? []),
      {
        id: `auto-archive:${crypto.randomUUID()}`,
        status: "success" as const,
        noteTitle: `\u{1F5C4} ${tStatic("ingest.autoArchived", { count: String(candidates.length) })}`,
        result: candidates.map((c) => c.title).join(", "),
      },
    ],
  }));

  const archivedIds = new Set(candidates.map((c) => c.id));
  return snapshots.filter((s) => !archivedIds.has(s.id));
}

function buildExistingWikisForIngest(
  notes: NoteIndexEntry[] | undefined,
  getCachedDoc: (noteId: string) => GraphiumDocument | null | undefined,
): ExistingWikiRefForIngest[] {
  return withTopicOneLiners(buildExistingWikiRefs(notes), getCachedDoc);
}

/**
 * 取り込みで何も反映できなかったときのトーストの文。トピック段が断られて何もできなかった
 * （知見 OFF のとき、設定のモデル名が見つからない等）なら、「内容不足」ではなく断られた理由を出す
 * — 知見 OFF の URL / PDF / Word / チャットの取り込みは AI をトピック段でしか呼ばないので、
 * ここで理由を出さないと、直し方の違う「内容不足」に見えてしまう。
 */
function insufficientIngestMessage(topicResult: SourceTopicStageResult | undefined): string {
  return topicResult?.failureError !== undefined
    ? localizeAiError(topicResult.failureError)
    : tStatic("ingest.insufficientContent");
}

/** CitationSource から人間可読の出典ラベルを組み立てる */
function buildCitationSourceLabel(source: CitationSource): string {
  if (source.entry.type === "pdf") {
    return source.pageNumber
      ? `${source.entry.name} · p.${source.pageNumber}`
      : source.entry.name;
  }
  if (source.entry.type === "url") {
    return source.entry.urlMeta?.domain ?? source.entry.name;
  }
  return source.entry.name;
}

/** 素材で選んだ文から作るメモの本文（選んだ文＋「— 出典」） */
function buildSelectionMemoText(source: CitationSource): string {
  return `${source.selectionText}\n\n— ${buildCitationSourceLabel(source)}`;
}

/**
 * 保存対象の回答（answer）が会話のどの時点かを探し、それより前のやり取りだけを
 * 「それまでの会話」として書き起こし（rewriteAnswerFromConversation）に渡す。
 * answer と厳密一致する最後の assistant メッセージを基準にする — 同じ内容が
 * 複数回出ていても、直前に保存操作をしたやり取りに最も近いものを選ぶため。
 * 見つからない場合（保存対象が現在の会話履歴に含まれない等）は空配列を返す
 * （文脈なしで書き起こす＝最悪でも今までどおりの単体テキストにしかならない）。
 */
function extractPrecedingConversation(
  messages: { role: "user" | "assistant"; content: string }[],
  answer: string,
): AnswerRewriteConversationMessage[] {
  let answerIndex = -1;
  messages.forEach((m, i) => {
    if (m.role === "assistant" && m.content === answer) answerIndex = i;
  });
  if (answerIndex <= 0) return [];
  // answerIndex の 1 つ前（ユーザーの質問）は question として別途渡すので、それより前を返す
  return messages.slice(0, Math.max(0, answerIndex - 1)).map((m) => ({ role: m.role, content: m.content }));
}

/** つながるノートの無いエディタ（テンプレートの編集画面）に渡す空のグラフ。描画ごとに作らない */
const EMPTY_NOTE_GRAPH: NoteGraphData = { nodes: [], edges: [] };
// チャットの横のグラフに渡す空の値（毎回新しい配列を作ると、グラフ側の作り直しが走るため）
const EMPTY_CHAT_MESSAGES: ChatMessage[] = [];
const EMPTY_IDS: string[] = [];
const EMPTY_WALKED: { from: string; to: string }[] = [];

// ── ヘッダーメニュー（Notion 風ドロップダウン） ──

function NoteHeaderMenu({
  onSave,
  onTakeSnapshot,
  saveDisabled,
  onGenerateTitle,
  generatingTitle,
  onExportPdf,
  pdfExporting,
  onExportMarkdown,
  onExportDocx,
  onExportProvJsonLd,
  provExportDisabled,
  onExportPlanProv,
  isPlan,
  onTogglePlan,
  onDeriveWholeNote,
  deriveDisabled,
  onIngestToWiki,
  ingestDisabled,
  isWikiDoc,
  inKnowledge,
  onOpenKnowledge,
  archived,
  onArchive,
  archiveDisabled,
  onRestore,
  trashed,
  onRestoreFromTrash,
  onDelete,
  deleteDisabled,
  onShare,
  shareDisabled,
  isShared,
  shareBusy,
  shareDisabledReason,
  shareHint,
  onShareTemplate,
  onMoveShared,
  onSaveAsTemplate,
  onProposeToSource,
  onUpdateShared,
  onWithdrawProposal,
  isProposalShared,
  onCopyLink,
  fullWidth,
  onToggleFullWidth,
  paperA4,
  onToggleA4,
  t,
}: {
  onSave: () => void;
  /** 版を残す（対象外ノートでは undefined にして項目ごと隠す） */
  onTakeSnapshot?: () => void;
  saveDisabled: boolean;
  /** 本文から AI にタイトルを付けさせる（AI 未設定・対象外ノートでは undefined にして項目ごと隠す） */
  onGenerateTitle?: () => void;
  /** タイトル生成中（項目を無効にして「付けています…」を出す） */
  generatingTitle?: boolean;
  onExportPdf: () => void;
  pdfExporting: boolean;
  /** ノートを Markdown ファイルとしてエクスポートする */
  onExportMarkdown: () => void;
  /** ノートを Word（.docx）ファイルとして書き出す */
  onExportDocx: () => void;
  onExportProvJsonLd: () => void;
  provExportDisabled: boolean;
  /** 計画ノートのときだけ渡される「計画の PROV を書き出す」 */
  onExportPlanProv?: () => void;
  /** 計画ノートか。ON で「計画として扱う」にチェックを表示 */
  isPlan?: boolean;
  /** 計画として扱うかの切り替え。undefined なら項目ごと隠す（ナレッジ・スキル・アーカイブ/ゴミ箱） */
  onTogglePlan?: () => void;
  onDeriveWholeNote?: () => void;
  deriveDisabled?: boolean;
  onIngestToWiki?: () => void;
  ingestDisabled?: boolean;
  isWikiDoc?: boolean;
  /** このノートが既に Knowledge 化されているか（true なら Add の代わりに「Already in Knowledge」を表示） */
  inKnowledge?: boolean;
  /** 「Already in Knowledge」押下で対応 wiki エントリを開く */
  onOpenKnowledge?: () => void;
  /** このノートがアーカイブ済みか。true ならメニューの「アーカイブ」を「復元」に差し替える */
  archived?: boolean;
  /** ノートをアーカイブ（一覧から退避、ID は残し派生リンクは保持）するコールバック */
  onArchive?: () => void;
  archiveDisabled?: boolean;
  /** アーカイブから復元するコールバック（archived のときに表示） */
  onRestore?: () => void;
  /** このノートがゴミ箱にあるか。true ならメニューを「ゴミ箱から復元」だけにする */
  trashed?: boolean;
  /** ゴミ箱から復元するコールバック（trashed のときに表示） */
  onRestoreFromTrash?: () => void;
  /** ノート削除（ゴミ箱送り）コールバック */
  onDelete?: () => void;
  deleteDisabled?: boolean;
  /** team-shared storage への共有（Phase 2a）。未設定時は undefined */
  onShare?: () => void;
  shareDisabled?: boolean;
  /** 既に共有済みか（メニュー表記が「共有」「再共有」に変わる） */
  isShared?: boolean;
  /** Share 処理中（spinner 表示用） */
  shareBusy?: boolean;
  /** Shared が無効な理由（disabled 時のヒント表示用） */
  shareDisabledReason?: string;
  /**
   * 共有できるときに出す補足（共有コピーに AI チャットと編集来歴が入るかどうか）。
   * disabled のときは無効理由が優先される。
   */
  shareHint?: string;
  /**
   * 現在のページをテンプレートとして共有する（PR 3）。未設定時は項目ごと隠す。
   * 無効理由はノート共有と同じ shareDisabledReason を使う。
   */
  onShareTemplate?: () => void;
  /** 共有済みのものを別の共有フォルダへ移す（共有フォルダが 2 件以上・共有済みのときだけ渡す） */
  onMoveShared?: () => void;
  /** 自分のテンプレートとして保存する（未指定なら項目を隠す） */
  onSaveAsTemplate?: () => void;
  /**
   * 派生（fork）したノートの変更を、元のノートへの「変更の提案」として共有する（§25）。
   * 未設定時は項目ごと隠す（派生していない・元の作者が自分・デスクトップ以外）。
   */
  onProposeToSource?: () => void;
  /**
   * 派生元のノートを作者が「他の人の更新を受け付ける」にしているとき、この写しの内容を
   * 共有に反映する（順番に更新）。未設定時は項目ごと隠す。
   */
  onUpdateShared?: () => void;
  /** 提案として共有済みのときだけ渡る「提案を取り下げる」 */
  onWithdrawProposal?: () => void;
  /** このノートが提案として共有済みか（項目の文言が「提案を更新」になる） */
  isProposalShared?: boolean;
  /** このノートへのリンク（URL）をクリップボードにコピーする。別ノートに貼るとメンション化される。 */
  onCopyLink?: () => void;
  /** 本文をフル幅表示しているか（Notion の Full width 相当）。ON でチェックを表示 */
  fullWidth?: boolean;
  /** フル幅表示の切り替え。undefined なら項目ごと隠す（アーカイブ/ゴミ箱ノート） */
  onToggleFullWidth?: () => void;
  /** 本文を A4 の幅（用紙の表示）にしているか。ON でチェックを表示。fullWidth とは排他 */
  paperA4?: boolean;
  /** A4 の幅で書く表示の切り替え。undefined なら項目ごと隠す（アーカイブ/ゴミ箱ノート） */
  onToggleA4?: () => void;
  t: (key: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // メニュー本体は body へ出して fixed で置く（main の overflow-hidden・ピークの下に潜らない）。
  // 実寸を測り、下に収まらなければ上へ・高さが足りなければ最大高さを縮めて中をスクロールさせる
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const placed = useFloatingPlacement(menuRef.current, panelEl, open, {
    placement: "bottom-end",
  });

  // メニュー外クリックで閉じる（メニュー本体は portal 先なので両方を内側と見なす）
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || panelEl?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, panelEl]);

  const itemClass =
    "w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed";
  // ショートカットの表示。押すキーの手がかりなので控えめに右端へ寄せる
  const kbdClass = "ml-2 shrink-0 font-sans text-[10px] text-muted-foreground";

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        aria-label={t("common.menu")}
        data-tooltip={t("common.menu")}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && createPortal(
        <div
          ref={setPanelEl}
          className="fixed w-60 overflow-y-auto bg-popover border border-border rounded-lg shadow-md py-1 z-[9999]"
          style={
            placed
              ? { top: placed.top, left: placed.left, maxHeight: placed.maxHeight }
              : { top: 0, left: 0, visibility: "hidden" }
          }
        >
          {/* 1. 保存の 2 つ。ショートカットを右端に出す（覚えなくても目に入るように） */}
          <button
            className={itemClass}
            disabled={saveDisabled}
            onClick={() => { onSave(); setOpen(false); }}
          >
            <Save size={14} />
            <span className="flex-1 text-left">{t("common.save")}</span>
            <kbd className={kbdClass}>{formatShortcut(["mod", "S"])}</kbd>
          </button>
          {onTakeSnapshot && (
            <button
              className={itemClass}
              data-tooltip={t("version.takeHint")}
              data-tooltip-usage={`${formatShortcut(["mod", "shift", "S"])} / ${formatShortcut(["mod", "alt", "S"])}`}
              onClick={() => { onTakeSnapshot(); setOpen(false); }}
            >
              <Pin size={14} />
              <span className="flex-1 text-left">{t("version.take")}</span>
              <kbd className={kbdClass}>{formatShortcut(["mod", "shift", "S"])}</kbd>
            </button>
          )}
          {onGenerateTitle && (
            <button
              className={itemClass}
              disabled={generatingTitle}
              data-tooltip={t("editor.aiTitle.tooltip")}
              onClick={() => { onGenerateTitle(); setOpen(false); }}
            >
              <Sparkles size={14} />
              {generatingTitle ? t("editor.aiTitle.generating") : t("editor.aiTitle.menu")}
            </button>
          )}
          {/* 2. このノートをもとに別のものを作る（複製・テンプレート） */}
          {(onDeriveWholeNote || onSaveAsTemplate) && (
            <>
              <div className="my-1 border-t border-border" />
              {onDeriveWholeNote && (
                <button
                  className={itemClass}
                  disabled={deriveDisabled}
                  data-tooltip={t("editor.deriveWholeNoteHint")}
                  onClick={() => { onDeriveWholeNote(); setOpen(false); }}
                >
                  <GitBranch size={14} />
                  {t("editor.deriveWholeNote")}
                </button>
              )}
              {onSaveAsTemplate && (
                <button
                  className={itemClass}
                  onClick={() => { onSaveAsTemplate(); setOpen(false); }}
                >
                  <LayoutTemplate size={14} />
                  {t("template.save.menu")}
                </button>
              )}
            </>
          )}
          {/* 3. ファイルとして書き出す。項目は形式名なので、何をするかを見出しで言う */}
          <div className="my-1 border-t border-border" />
          <div className="px-3 pt-1 pb-0.5 text-[10px] font-medium text-muted-foreground">
            {t("menu.exportHeading")}
          </div>
          <button
            className={itemClass}
            disabled={pdfExporting}
            onClick={() => { onExportPdf(); setOpen(false); }}
          >
            <FileDown size={14} />
            <span className="flex-1 text-left">{pdfExporting ? t("pdf.exporting") : t("pdf.export")}</span>
            <kbd className={kbdClass}>{formatShortcut(["mod", "P"])}</kbd>
          </button>
          <button
            className={itemClass}
            data-tooltip={t("markdown.exportHint")}
            onClick={() => { onExportMarkdown(); setOpen(false); }}
          >
            <FileText size={14} />
            {t("markdown.export")}
          </button>
          <button
            className={itemClass}
            data-tooltip={t("docx.exportHint")}
            onClick={() => { onExportDocx(); setOpen(false); }}
          >
            <FileType size={14} />
            {t("docx.export")}
          </button>
          <button
            className={itemClass}
            disabled={provExportDisabled}
            data-tooltip={provExportDisabled ? t("prov.exportDisabled") : t("prov.exportHint")}
            onClick={() => { onExportProvJsonLd(); setOpen(false); }}
          >
            <Share2 size={14} />
            {t("prov.export")}
          </button>
          {onExportPlanProv && (
            <button
              className={itemClass}
              data-tooltip={t("prov.exportPlanHint")}
              onClick={() => { onExportPlanProv(); setOpen(false); }}
            >
              <Share2 size={14} />
              {t("prov.exportPlan")}
            </button>
          )}
          {/* ノートの種類。計画にすると、表のノートごとの行が工程になり、工程グラフ・計画の PROV の起点になる */}
          {onTogglePlan && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                className={itemClass}
                onClick={() => { onTogglePlan(); setOpen(false); }}
                data-tooltip={t("editor.treatAsPlanHint")}
              >
                <ClipboardList size={14} />
                <span className="flex-1 text-left">{t("editor.treatAsPlan")}</span>
                {isPlan && <Check size={14} className="text-primary" />}
              </button>
            </>
          )}
          {/* 4. 表示 */}
          {onToggleFullWidth && (
            <>
              <div className="my-1 border-t border-border" />
              {/* 本文幅の切り替え（Notion の Full width 相当）。ON なら右端にチェック */}
              <button
                className={itemClass}
                onClick={() => { onToggleFullWidth(); setOpen(false); }}
              >
                <MoveHorizontal size={14} />
                <span className="flex-1 text-left">{t("editor.fullWidth")}</span>
                {fullWidth && <Check size={14} className="text-primary" />}
              </button>
              {/* 用紙の幅（A4）で書く。幅いっぱいとはどちらか一方だけ（選ぶと片方が外れる） */}
              {onToggleA4 && (
                <button
                  className={itemClass}
                  onClick={() => { onToggleA4(); setOpen(false); }}
                >
                  <RectangleVertical size={14} />
                  <span className="flex-1 text-left">{t("editor.paperA4")}</span>
                  {paperA4 && <Check size={14} className="text-primary" />}
                </button>
              )}
            </>
          )}
          {/* 5. 人に渡す（リンク・共有・提案）を 1 つの区画にまとめる */}
          {(onCopyLink || onShare || onShareTemplate || onProposeToSource || onUpdateShared || onWithdrawProposal) && (
            <div className="my-1 border-t border-border" />
          )}
          {onCopyLink && (
            <button
              className={itemClass}
              onClick={() => {
                onCopyLink();
                setCopied(true);
                // コピーしたことが分かるよう少し見せてから閉じる
                setTimeout(() => {
                  setCopied(false);
                  setOpen(false);
                }, 1000);
              }}
            >
              {copied ? <Check size={14} /> : <Link2 size={14} />}
              {copied ? t("share.linkCopied") : t("share.copyLink")}
            </button>
          )}
          {/* 提案として共有している間は「チームと共有」を出さない。
              1 つの手元ノートが 2 通の封筒を指せないため（呼び出し側で undefined にする） */}
          {onShare && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onShare(); setOpen(false); }}
              data-tooltip={shareDisabled ? shareDisabledReason : shareHint}
            >
              <Share2 size={14} />
              {shareBusy
                ? t("share.sharing")
                : isShared
                  ? t("share.reshareToTeam")
                  : t("share.shareToTeam")}
            </button>
          )}
          {onMoveShared && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onMoveShared(); setOpen(false); }}
              data-tooltip={shareDisabled ? shareDisabledReason : t("share.move.hint")}
            >
              <FolderInput size={14} />
              {t("share.move.menu")}
            </button>
          )}
          {/* 記録のコピー（上）と雛形の配布（下）は別物なので、同じ共有の区画に並べる */}
          {onShareTemplate && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onShareTemplate(); setOpen(false); }}
              data-tooltip={shareDisabled ? shareDisabledReason : undefined}
            >
              <LayoutTemplate size={14} />
              {t("share.template.shareToTeam")}
            </button>
          )}
          {/* 派生元のノートへ変更を提案する（元のノートは書き換えない） */}
          {onProposeToSource && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onProposeToSource(); setOpen(false); }}
              data-tooltip={shareDisabled ? shareDisabledReason : undefined}
            >
              <GitPullRequestArrow size={14} />
              {isProposalShared ? t("share.propose.update") : t("share.propose.menu")}
            </button>
          )}
          {/* 作者が更新を受け付けているノートの写しを、共有に反映する */}
          {onUpdateShared && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onUpdateShared(); setOpen(false); }}
              data-tooltip={shareDisabled ? shareDisabledReason : t("share.update.menuHint")}
            >
              <UploadCloud size={14} />
              {t("share.update.menu")}
            </button>
          )}
          {onWithdrawProposal && (
            <button
              className={itemClass}
              disabled={shareDisabled || shareBusy}
              onClick={() => { onWithdrawProposal(); setOpen(false); }}
            >
              <Trash2 size={14} />
              {t("share.propose.withdraw")}
            </button>
          )}
          {onIngestToWiki && !isWikiDoc && (
            <>
              <div className="my-1 border-t border-border" />
              {inKnowledge ? (
                <button
                  className={itemClass}
                  disabled={!onOpenKnowledge}
                  onClick={() => { onOpenKnowledge?.(); setOpen(false); }}
                >
                  <BookOpen size={14} />
                  {t("knowledge.alreadyInKnowledge")}
                </button>
              ) : (
                <button
                  className={itemClass}
                  disabled={ingestDisabled}
                  onClick={() => { onIngestToWiki(); setOpen(false); }}
                >
                  <BookPlus size={14} />
                  {t("knowledge.addToKnowledge")}
                </button>
              )}
            </>
          )}
          {(() => {
            // trashed / archived / active で退避・復元の導線を出し分ける。
            //   trashed  → 「ゴミ箱から復元」のみ（アーカイブ/削除は出さない）
            //   archived → 「アーカイブから復元」＋削除（ゴミ箱送り）
            //   active   → 「アーカイブ」＋削除
            const showTrashRestore = trashed && !!onRestoreFromTrash;
            const showArchiveRestore = !trashed && archived && !!onRestore;
            const showArchive = !trashed && !archived && !!onArchive;
            const showDelete = !trashed && !!onDelete;
            const anyItem = showTrashRestore || showArchiveRestore || showArchive || showDelete;
            return (
              <>
                {anyItem && <div className="my-1 border-t border-border" />}
                {showTrashRestore && (
                  <button
                    className={itemClass}
                    onClick={() => { onRestoreFromTrash!(); setOpen(false); }}
                    data-tooltip={t("trash.trashedHint")}
                  >
                    <ArchiveRestore size={14} />
                    {t("trash.restoreFromTrash")}
                  </button>
                )}
                {showArchiveRestore && (
                  <button
                    className={itemClass}
                    onClick={() => { onRestore!(); setOpen(false); }}
                    data-tooltip={t("archive.restoreHint")}
                  >
                    <ArchiveRestore size={14} />
                    {t("archive.restore")}
                  </button>
                )}
                {showArchive && (
                  <button
                    className={itemClass}
                    disabled={archiveDisabled}
                    onClick={() => { onArchive!(); setOpen(false); }}
                    data-tooltip={t("editor.archiveNoteHint")}
                  >
                    <Archive size={14} />
                    {t("editor.archiveNote")}
                  </button>
                )}
                {showDelete && (
                  <button
                    className={`${itemClass} text-destructive hover:bg-destructive/10`}
                    disabled={deleteDisabled}
                    onClick={() => { onDelete!(); setOpen(false); }}
                  >
                    <Trash2 size={14} />
                    {t("editor.deleteNote")}
                  </button>
                )}
              </>
            );
          })()}
        </div>,
        document.body,
      )}
    </div>
  );
}

// AI チャットの回答に引用されたページの記録（features/ai-usage）。ページの読み込みごとに
// 1 つの書き手（＝ 1 つのセッション・1 つのファイル）を使う
const aiUsageRecorder = createAppUsageRecorder(() => getActiveProvider());

// ── エディタ本体 ──
type NoteEditorProps = {
  fileId: string | null;
  initialDoc: GraphiumDocument | null;
  /**
   * 開いているノートのキー（fm.activeFileId。wiki:/skill: 付き。新規ノートは null）。
   * サイドピークの保存の列と同じ形で、同じノートの書き出しを待つのに使う（NoteEditor）。
   * メインエディタの保存先（EditorSaveTarget）と、アンマウント時の書き出しを並べるキーにも使う
   */
  docKey?: string | null;
  /**
   * サイドピークが保存できなかった編集を持ち込んで開いた。「未保存」から始め、自動保存で
   * 書き直す（NoteEditor が決める。hooks/use-peek-settled-doc.ts）
   */
  startUnsaved?: boolean;
  /**
   * ノート id → そのノートのフォルダ。エディタ内から開く素材サイドピークで、
   * 素材が「使われているノートのフォルダ」に属して見えるようにするために渡す
   * （素材ギャラリー側と同じ導出を使い、見え方を揃える）。
   */
  noteFolderLookup?: NoteFolderLookup;
  /** エディタ内から開く素材サイドピークで、素材のフォルダを付け外しする */
  onEditMediaContexts?: EditMediaContexts;
  /** エディタ内から開く素材サイドピークで、素材の名前を変える（登録済みの素材だけ） */
  onRenameMedia?: (entry: MediaIndexEntry, newName: string) => Promise<void>;
  /** エディタを開いた回（fm.editorKey）。保存先の判定に使う（use-file-manager の saveEditorDoc） */
  editorSession?: number;
  /**
   * 保存。保存先はエディタを開いた時点で決めた target（保存のたびに開いているノートを読み直さない）。
   * 書けたら true。書かなかった（保存中で捨てた・失敗した）ら false で、エディタは未保存のまま持つ
   */
  onSave: (
    target: EditorSaveTarget,
    doc: GraphiumDocument,
    opts?: { unmounting?: boolean },
  ) => Promise<boolean>;
  /** アンマウント時に未保存を書き出してよいか（use-file-manager の shouldFlushEditor） */
  canFlushOnUnmount?: (target: EditorSaveTarget) => boolean;
  /**
   * 保存が書かれなかったのが「ほかの保存の最中だったから」なら、空いたら解決する Promise
   * （use-file-manager の editorSaveRetrySignal）。エディタはそのあと、もう一度保存する
   */
  saveRetrySignal?: (target: EditorSaveTarget) => Promise<void> | null;
  onDeriveNote: (title: string, sourceBlockId: string, sourceBodyWidth?: BodyWidth) => void;
  /** `@` メニューの「新規ノートを作成」用。空ノートを作って ID を返す（ナビゲーションしない） */
  onCreateLinkedNote?: (title: string) => Promise<string | null>;
  /** AI 派生ノートを作成し、生成された新ファイル ID を返す */
  onAiDeriveNote: (doc: GraphiumDocument) => Promise<string>;
  /** チャットの回答から計画ノート＋行ごとの工程ノートを作る（AI UI が有効なときだけ） */
  onCreatePlanNote?: (question: string, answer: string) => void;
  /** knowledge ノート（claim/atom）を作成し、新ファイル ID を返す（R2 / Loop M2 の手動取り込み） */
  onCreateKnowledgeNote?: (doc: GraphiumDocument, kind: "claim" | "atom") => Promise<string>;
  /** 保存済み Knowledge Schema のプロンプト本文を取得する */
  getKnowledgeSchemaPrompt: () => Promise<string>;
  /**
   * チャットの回答をナレッジ層の「回答」ページ（answer）として作成し、新ファイル ID を返す。
   * トピックと同じ出典つきページの組み立て。未指定ならチャットに「ナレッジに残す」ボタンは出ない。
   */
  onCreateAnswerNote?: (doc: GraphiumDocument) => Promise<string>;
  onNavigateNote: (noteId: string, cachedDoc?: GraphiumDocument) => void;
  /**
   * ノート右パネルの Graph タブから素材ノードクリックされたときの遷移ハンドラ。
   * Material gallery に切り替えて該当 fileId を Full view で開く想定。
   * 未指定なら graph 上のメディアノードは反応しない（旧 blob: open はやめた）。
   */
  onOpenMedia?: (fileId: string) => void;
  /**
   * memo:<captureId> ソース（References の @ラベル・グラフ・来歴）クリック時に
   * メモギャラリーの該当メモ詳細を開くハンドラ。未指定なら memo: は無反応。
   */
  onOpenMemoSource?: (captureId: string) => void;
  /** ドキュメントキャッシュ検索（サイドピーク即表示用） */
  getCachedDoc?: (noteId: string) => GraphiumDocument | undefined;
  onRefreshFiles: () => void;
  saving: boolean;
  files: GraphiumFile[];
  noteGraphData: NoteGraphData;
  lineageTree: LineageNode | null;
  lineageSources: LineageSources | null;
  /** 派生元ノート（Split View 用、NoteApp が管理） */
  sourceDoc: GraphiumDocument | null;
  onSourceDocChange: (doc: GraphiumDocument | null) => void;
  /** ノートインデックス（@ オートコンプリート用） */
  noteIndex?: GraphiumIndex | null;
  /** アーカイブ・ゴミ箱込みの全件インデックス。履歴パネルの取り込みソース解決で、
   *  重複統合後にアーカイブされた吸収元のタイトルも引けるようにする。 */
  rawNoteIndex?: GraphiumIndex | null;
  /** 来歴ラベル機能（手順の PROV 化）が有効か。false なら全ラベル UI を描画しない。 */
  provLabelsEnabled?: boolean;
  /**
   * 個人テンプレートの編集画面として開いている（ノートではない）。
   * 共有・テンプレート化・提案・チャット・グラフ・履歴を出さず、手順の連動属性を
   * レコードから戻す（features/template/template-edit.ts）
   */
  templateEditing?: TemplateEditing;
  /** メディアアップロード関数（メディアインデックス自動登録付き） */
  uploadFile?: (file: File) => Promise<string>;
  /**
   * 素材アップロード（fileId まで返す版）。
   * uploadFile は URL しか返さないため、登録した素材の fileId を控えたい経路
   * （データ取り込み → tableMeta.source.fileId）はこちらを使う。
   */
  uploadAsset?: (
    file: File,
    options?: { derivedFromAssets?: string[] },
  ) => Promise<{ url: string; fileId: string; entry: MediaIndexEntry }>;
  /**
   * Python ブロックの再実行で使われなくなった図の素材のうち、ほかのどこからも使われていないものを
   * 一覧から隠す（アーカイブ。消さない）。素材の索引の更新を待ってから判定する
   */
  archiveUnusedMedia?: (fileIds: string[]) => Promise<void>;
  /** メディアインデックス（メディアピッカー用） */
  mediaIndex?: import("./features/asset-browser").MediaIndex | null;
  /** URL ブックマーク登録コールバック */
  onAddUrlBookmark?: (entry: MediaIndexEntry) => void;
  /** メモ挿入リクエスト（メモギャラリーから） */
  pendingMemoInsert?: { captureId: string; text: string } | null;
  /** 右パネルの受信箱（デスクトップで同期フォルダを接続しているときだけ渡る） */
  mobileInbox?: MobileInboxBinding | null;
  /** メモ挿入完了コールバック（メモ一覧の挿入。usedIn の記録は呼び出し側） */
  onMemoInserted?: () => void;
  /**
   * メモを引用ブロックとして挿入したことを記録する（メモの usedIn）。/memo のピッカー（メインとサイドピーク）が使う。
   * メモ一覧の挿入は onMemoInserted が記録するので、ここでは呼ばない
   */
  onRecordMemoUsage?: (captureId: string, noteId: string, noteTitle: string) => void;
  /** メモピッカー用のキャプチャインデックス */
  captureIndex?: import("./features/mobile-capture").CaptureIndex | null;
  /** 右パネル「Memos」タブからメモを追加する（sourceNote は NoteApp 側で付与） */
  onCreateNoteMemo?: (
    text: string,
    // asset: 素材ブロック（画像・動画・PDF）に付けるとき。sourceAsset も一緒に保存する
    block?: { blockId: string; blockText: string; asset?: { fileId: string; type: import("./features/asset-browser").MediaType } },
    folder?: string,
    // 作り方（紙の写真から AI が読んだメモ）。人が書くメモでは渡さない
    generatedBy?: import("./features/mobile-capture").MemoGeneratedBy,
  ) => void | Promise<void>;
  /**
   * ノートに貼った素材（画像・動画・PDF）のメモの印の小窓からメモを書く。
   * sourceAsset を付け、block（印のあるブロック）があれば sourceNote も付ける
   * （素材ブロックのメモはどの入口からでも両方を持つ）。無ければ小窓は読むだけ。
   */
  onCreateAssetMemo?: (
    text: string,
    asset: { fileId: string; type: import("./features/asset-browser").MediaType },
    block?: { blockId: string; blockText: string },
  ) => void | Promise<void>;
  /**
   * ノートの横のサイドピークで素材の文を選んだときのメモ保存。作ったメモを返す（失敗は null）。
   * quoted: そのメモをこのノートへ引用する（知らせの文言が変わる。引用はノート側で行う）
   */
  onSaveSelectionMemo?: (source: CitationSource, opts?: { quoted?: boolean }) => Promise<CaptureEntry | null>;
  /**
   * 作業手順・工程グラフの線（つながり）の小窓からメモを書く。sourceNote（このノート）と
   * sourceEdge（線の両端）は NoteApp 側で付与する。無ければ小窓は読むだけ。
   */
  onCreateEdgeMemo?: (
    text: string,
    edge: import("./features/mobile-capture").MemoSourceEdge,
    generatedBy?: import("./features/mobile-capture").MemoGeneratedBy,
  ) => void | Promise<void>;
  /**
   * 別のノート（計画ノートの工程グラフの箱が指す工程ノートなど）に付くメモを書く。sourceNote を
   * そのノートにして保存する。保存に失敗したら reject する。無ければ書けない（読むだけ）
   */
  onCreateMemoOnNote?: (
    text: string,
    note: { fileId: string; title?: string },
    generatedBy?: import("./features/mobile-capture").MemoGeneratedBy,
  ) => Promise<void>;
  /** 右パネル「Memos」タブからメモを削除する */
  onDeleteNoteMemo?: (memoId: string) => void;
  /** エディタ参照を親に伝播するコールバック */
  onEditorRef?: (editor: any) => void;
  /** Knowledge に追加コールバック */
  onIngestToWiki?: () => void;
  /** ノート全体を派生コールバック（ヘッダーメニューから呼ばれる） */
  onDeriveWholeNote?: () => void;
  /** 手動で残した版を下敷きに新ノートを派生する（履歴パネルの版行から呼ばれる） */
  onDeriveSnapshot?: (snapshotId: string) => void;
  /** 版の内容で現在のドキュメントを上書きする（スキルの履歴パネルから呼ばれる） */
  onRestoreSnapshot?: (snapshotId: string) => void;
  /** ナレッジのページを開いているときだけ渡す。履歴パネルに、そのページが関わった保守の操作の節を出す */
  maintenance?: { binding: MaintenanceListBinding; wikiId: string };
  /** 派生処理中（ボタンを無効化） */
  derivingDisabled?: boolean;
  /** ノート削除（ゴミ箱送り）コールバック。ヘッダーメニューから呼ばれる */
  onDeleteNote?: () => void;
  /** ノートアーカイブ（一覧から退避）コールバック。ヘッダーメニューから呼ばれる */
  onArchiveNote?: () => void;
  /** チャットから Knowledge コールバック（手動） */
  onIngestChat?: (messages: import("./lib/document-types").ChatMessage[]) => void;
  /** Wiki ドキュメントかどうか */
  isWikiDoc?: boolean;
  /** AI バックエンドが利用可能か（false なら Chat タブを非表示） */
  aiAvailable?: boolean;
  /** AI モデルが 1 件以上登録済みか。false なら Chat タブ・エディタ内 AI ボタン・
   *  Knowledge チップ等の AI UI を非表示にする（バックエンド到達性とは別軸）。
   *  aiAvailable=false かつ Tauri の「診断用に Chat タブを残す」分岐とは独立に効く。 */
  agentConfigured?: boolean;
  /** ローカル Skill のプロンプト（AI チャットに注入） */
  skillPrompts?: string;
  /** Cmd+K Composer を開くコールバック（空ノート予示の ⌘K チップから呼ばれる） */
  onOpenComposer?: () => void;
  /** 投入口（既存資料の一括持ち込み）を開くコールバック（空ノート予示のチップから呼ばれる） */
  onOpenIntake?: () => void;
  /** Composer 送信をノートスコープで受けるための imperative ref。
   *  NoteApp 側で ref を作り、NoteEditorInner が useEffect でハンドラを登録する。
   *  ノート未開時は null のままになり、NoteApp はそれを検知して no-op 扱いする。 */
  composerSubmitRef?: React.MutableRefObject<
    ((submission: ComposerSubmission) => void | Promise<void>) | null
  >;
  /** アーカイブ済みドキュメントの場合 true。エディタを read-only にする */
  archived?: boolean;
  /** アーカイブから復元するコールバック（archived のときヘッダーメニュー / バナーから呼ぶ） */
  onRestoreFromArchive?: () => void;
  /** 任意のノート ID がアーカイブ済みか判定する述語。SidePeek（グラフ/リンク経由で開く
   *  別ノート）が read-only / バナー表示を出し分けるのに使う。NoteEditor が受け取る
   *  noteIndex はアーカイブを除外済みのため、判定にはこの述語が必要。 */
  isArchived?: (noteId: string) => boolean;
  /** SidePeek で開いたアーカイブ済みノートを ID 指定で復元するコールバック */
  onRestoreArchivedById?: (noteId: string) => void;
  /** ゴミ箱にあるドキュメントの場合 true。エディタを read-only にする。
   *  ゴミ箱ノートはノートリンク / @mention / インデックステーブル経由で開けてしまうため、
   *  開いても壊れないよう read-only + バナーで「ゴミ箱にある」ことを明示する。 */
  trashed?: boolean;
  /** ゴミ箱から復元するコールバック（trashed のときヘッダーメニュー / バナーから呼ぶ） */
  onRestoreFromTrash?: () => void;
  /** 任意のノート ID がゴミ箱にあるか判定する述語（SidePeek 用。isArchived と同じ理由）。 */
  isTrashed?: (noteId: string) => boolean;
  /** SidePeek で開いたゴミ箱ノートを ID 指定で復元するコールバック */
  onRestoreTrashedById?: (noteId: string) => void;
  /** サイドピークの ⋯ の「アーカイブ」「ゴミ箱へ」（行き先ごとに作る。通常のノート以外は空） */
  peekNoteActions?: (peekId: string) => PeekNoteActions;
  /** SidePeek がストレージ保存に成功したとき、保存済み doc で doc キャッシュと
   *  インデックスを最新化する（fm.reindexNoteFromDoc）。これが無いと、ピークを
   *  閉じて再オープンしたとき stale な cachedDoc が表示され、そこからの保存で
   *  旧タイトルがディスクへ書き戻される。 */
  onPeekSaved?: (noteId: string, savedDoc: GraphiumDocument) => void;
  /** ピークでのタイトル変更を、@メンションで参照している他ノートの本文ラベルへ
   *  伝播する（fm.propagateMentionRename）。skipNoteIds はライブエディタで開いて
   *  いるためファイル書き換えではなくエディタ内で直接更新するノート。 */
  onPropagateMentionRename?: (
    renamedNoteId: string,
    oldTitle: string,
    newTitle: string,
    opts?: { skipNoteIds?: string[] },
  ) => Promise<void>;
  /** Phase 4: PROV-JSON-LD エクスポートに含める Wiki Knowledge Layer のメタ。
   *  NoteApp が wiki state から組み立てて渡す。空配列 / undefined のときは
   *  Wiki Entity を出力しない（ノートの PROV だけになる）。 */
  provWikiEntities?: WikiEntityInfo[];
  /** 計画ノート用「計画の PROV を書き出す」（外側 App が定義）。開いている計画ノートの現在の編集内容を渡す */
  onExportPlanProv?: (doc: GraphiumDocument) => void;
  /** WikiBanner 等の外部 UI から SidePeek を開くための ref。
   *  NoteEditorInner が useEffect で setSidePeekNoteId を登録する。
   *  composerSubmitRef と同じ流儀。 */
  openSidePeekRef?: React.MutableRefObject<((noteId: string | null) => void) | null>;
  /** エディタ内でサイドピークが開閉・切り替わったことを NoteApp へ知らせる。
   *  NoteApp はこれを受けて URL に peek を反映し、履歴を 1 段積む
   *  （ピークも「開いたものは戻れる」に揃えるため）。 */
  onSidePeekChange?: (noteId: string | null) => void;
  /**
   * NoteApp 側から素材サイドピークを開くための命令口（openSidePeekRef と同じ流儀）。
   * memo: ソースのその場プレビュー（メモピーク）で使う。
   */
  openMaterialPeekRef?: React.MutableRefObject<((entry: MediaIndexEntry, focus?: MaterialFocus) => void) | null>;
  /**
   * ⌘⇧M（クイックメモ）の付け先を決めるために、NoteApp が「いまの編集面の状況」を読む口
   * （openMaterialPeekRef と同じ流儀）。エディタにカーソルがあるか・素材のサイドピークを開いているかは
   * 編集面の中の状態なので、NoteApp から直接は見えない。メインのノート編集のときだけ登録し、
   * テンプレート編集・アンマウント時は null（＝付け先なし）。
   */
  memoContextRef?: React.MutableRefObject<(() => NoteViewMemoContext) | null>;
  /** 現在開いているノートの引用（knowledge link）数を取得する ref。
   *  Composer の verb メニュー出し分け（J1.5）に使う。composerSubmitRef と同じ流儀。 */
  composerCitationRef?: React.MutableRefObject<(() => number) | null>;
  /** ⌘K の共有欄から引用カードを挿すための命令口。
   *  Composer は NoteApp 直下にあってエディタ実体に触れないので、
   *  composerCitationRef と同じ流儀でここに橋渡しする。エディタ非表示時は null。 */
  composerInsertSharedRef?: React.MutableRefObject<((entries: SharedEntry[]) => void) | null>;
  /** 会議の録音を始めたとき、いま画面にあるエディタへ文字起こしブロックを差し込む命令口。
   *  MeetingRecorderMount は NoteApp 直下にあるので、composerInsertSharedRef と同じ流儀で橋渡しする。
   *  エディタ非表示時は null（呼び出し側が新規ノートに倒す）。 */
  insertMeetingBlockRef?: React.MutableRefObject<((props: MeetingBlockInsertProps) => boolean) | null>;
  /** 実行中チャット run（chat-run-manager）の完了をライブ store に反映するための ref。
   *  NoteApp のディスパッチャが、完了時に元ノートが開かれていればこのハンドル経由で
   *  store へ反映する。NoteEditorInner が useEffect で登録する（composerSubmitRef と
   *  同じ流儀）。 */
  chatRunApplyRef?: React.MutableRefObject<ChatRunApplyHandle | null>;
  /**
   * タイトルバー直下に挟みたい UI（WikiBanner / SkillBanner 等）。
   * 2026-05-22 デザイン議論 D1 案: バナーは title bar の下に置いて、ノートと一貫した
   * 「title bar が最上段」レイアウトを保つ。
   */
  subHeaderSlot?: React.ReactNode;
  /**
   * 共有ライブラリの全画面「このノートに取り込む」から来た要求（§25b B-6）。
   * このノートが宛先のときだけ NoteApp が渡す。受け取ったら右レールの「提案」を開き、
   * その提案を選んだ状態にする。
   *
   * seq を持つのは、同じ提案をもう一度指名されたときにも開き直すため
   * （id だけだと値が変わらず effect が動かない）。
   */
  openProposalRequest?: { proposalId: string; seq: number };
  /** 上の要求を処理し終えたことの通知。NoteApp は受け取ったら要求を落とす */
  onProposalRequestHandled?: () => void;
  /**
   * 共有ノートから写しを作る（NoteApp の fork 処理）。「共有に反映」で先に更新されていたとき、
   * 最新の版から写しを作り直す入口に使う。未指定なら、その選択肢を出さない
   */
  onForkSharedNote?: (sharedId: string) => Promise<void>;
  /**
   * 本文「下」に展開する関連・文脈 UI（WikiContextDrawer 用、D2 配置）。
   * identity は subHeaderSlot / 本文上に残し、relational なセクションは本文の後ろに
   * 置くことで縦の圧迫を抑える。空のときは呼び出し側が null を渡す。
   */
  contextDrawerSlot?: React.ReactNode;
  /**
   * このエディタのサイドピークで知見・洞察・トピックを開いたときの本文下の文脈欄。
   * contextDrawerSlot と同じ部品・同じハンドラを NoteApp が組み立てて渡す。
   */
  renderPeekWikiContext?: (args: PeekWikiContextArgs) => React.ReactNode;
};

function NoteEditor(props: NoteEditorProps) {
  const t = useT();
  // サイドピークで同じノートを編集した直後なら、その書き出しが済んでから本文を組み立てる。
  // 待たずに作ると書き出し前の古い本文のエディタができ、その自動保存がピークの編集を
  // 書き戻す（理由と入口の分担は hooks/use-peek-settled-doc.ts）
  const settled = usePeekSettledDoc(props.docKey ?? null, props.initialDoc);
  if (settled.waiting) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }
  return (
    <ProvLabelsEnabledProvider enabled={props.provLabelsEnabled ?? true}>
    <LabelStoreProvider>
      <LinkStoreProvider noteId={props.fileId ?? null}>
        <TableMetaStoreProvider>
        <MediaInlineLabelProvider>
        <MediaOcrProvider>
        <BlockAlignmentProvider>
        <MemoQuoteProvider>
        <ImageAnnotationProvider>
        {/* モデル未登録（agentConfigured=false）ならエディタ内 AI ボタン群
            （フォーマッティングツールバー / ドラッグメニュー / 選択ツールバーの Bot）も隠す */}
        <AiAssistantProvider aiAvailable={(props.aiAvailable ?? true) && (props.agentConfigured ?? true)}>
          <NoteEditorInner {...props} initialDoc={settled.doc} startUnsaved={settled.startUnsaved} />
        </AiAssistantProvider>
        </ImageAnnotationProvider>
        </MemoQuoteProvider>
        </BlockAlignmentProvider>
        </MediaOcrProvider>
        </MediaInlineLabelProvider>
        </TableMetaStoreProvider>
      </LinkStoreProvider>
    </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

// BlockNote スキーマに存在しないブロック型を再帰的に除去する
// 保存済みノートに未登録ブロック（sampleScope 等）が含まれる場合のクラッシュ防止
// 既知の型は src/blocks/registry.ts の KNOWN_BLOCK_TYPES に集約している
// （標準ブロック＋カスタムブロック登録から自動導出）。

// インラインコンテンツから未知の型を除去（mention 等）
// 既知の型は registry.ts の KNOWN_INLINE_TYPES に集約している
// （ここに直接書き足すとブロック側と同じ「片方だけ取りこぼす」事故になる）。

/**
 * まだ画面に生きているエディタか（DOM が繋がっているか）。
 *
 * ノートを切り替えるとエディタは作り直されるが、ピッカーやダイアログが
 * 掴んだ参照は古いインスタンスのまま残る。そこへ挿入しても画面には出ず、
 * 「操作したのに何も起きない」状態になるので、使う直前に確かめる。
 */
function liveEditor(candidate: any): any | null {
  return candidate?.domElement?.isConnected ? candidate : null;
}

function sanitizeInlineContent(content: any): any {
  if (!content) return content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((c: any) => !c.type || KNOWN_INLINE_TYPES.has(c.type))
      .map((c: any) => {
        // 未知の型をテキストにフォールバック
        if (c.type && !KNOWN_INLINE_TYPES.has(c.type)) {
          return { type: "text", text: c.props?.label ?? c.text ?? "", styles: {} };
        }
        return c;
      });
  }
  return content;
}

// 未知ブロックの除去 + カラム構造の修復は registry の sanitizeBlocksForLoad に
// 集約（SidePeek と共用）。メインエディタは inline content の検査も併せて行う。
function sanitizeBlocks(blocks: any[]): any[] {
  return sanitizeBlocksForLoad(blocks, sanitizeInlineContent);
}

// wiki:/skill: プレフィックス付きフルキーで doc を読む（キャッシュ優先）。
// saveNoteDoc（保存側のプレフィックス振り分け）と対になる読み込みヘルパーで、
// チャット run の書き戻し（閉じられたノートの doc.chats 更新）が使う。
async function loadNoteDocByFullKey(
  fullKey: string,
  getCachedDoc?: (noteId: string) => GraphiumDocument | undefined,
): Promise<GraphiumDocument | null> {
  const cached = getCachedDoc?.(fullKey);
  if (cached) return cached;
  const provider = getActiveProvider();
  try {
    if (fullKey.startsWith("wiki:")) {
      return (await provider.loadWikiFile?.(fullKey.slice(5))) ?? null;
    }
    if (fullKey.startsWith("skill:")) {
      return (await provider.loadSkillFile?.(fullKey.slice(6))) ?? null;
    }
    return await provider.loadFile(fullKey);
  } catch {
    return null;
  }
}

/**
 * Atom reinforcement（支持追加）— discovery の重複候補を捨てずに、一致した既存 Atom の
 * derivedFromClaims へ新しい支持 Claim を取り込む（Atom の成長経路）。
 * 本文は変えない（育った支持集合は次の re-lift / regenerate で本文に反映される）ので
 * embedding の再計算も不要。取り込みに成功した Atom 数を返す。
 */
async function applyAtomReinforcement(opts: {
  // note-app には sampling 用の同名 AtomCandidate（クラスタ候補）があるため、
  // wiki-service の Atom 候補は構造的型で受ける
  duplicates: { candidate: { title: string; derivedFromClaims: string[]; epistemicStatus?: import("./lib/document-types").EpistemicStatus }; matchedDocId: string; score?: number }[];
  /** 名指しの補強（atomizer が既存の洞察を名指しし、審査を通ったもの）か。ログの文面だけが変わる */
  named?: boolean;
  loadDoc: (key: string) => Promise<GraphiumDocument | null>;
  saveWikiFile: (id: string, doc: GraphiumDocument, options?: { activityType?: import("./features/document-provenance/types").EditActivityType; sources?: string[] }) => Promise<boolean>;
}): Promise<number> {
  let reinforced = 0;
  for (const dup of opts.duplicates) {
    try {
      const existing = await opts.loadDoc(`wiki:${dup.matchedDocId}`);
      if (!existing) continue;
      const result = reinforceAtomWithClaims(existing, dup.candidate);
      if (!result) continue; // 新しい支持 Claim なし → 従来どおり捨てるだけ
      // handleSaveWikiFile は savingRef（エディタ autosave と共有）が塞がっていると
      // false でスキップする。短い保存往復との衝突なので少し待ってリトライし、
      // それでも保存できなければ成功として数えない（偽成功ログを残さない）。
      let saved = false;
      for (let attempt = 0; attempt < 3 && !saved; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
        saved = await opts.saveWikiFile(dup.matchedDocId, result.doc, {
          activityType: "wiki_reinforce",
          sources: result.addedClaimIds,
        });
      }
      if (!saved) continue;
      wikiLog.append(
        "merge",
        [dup.matchedDocId],
        opts.named
          ? `Reinforced "${existing.title}" with ${result.addedClaimIds.length} new claim(s) (same rule found in other claims)`
          : `Reinforced "${existing.title}" with ${result.addedClaimIds.length} new claim(s) (folded duplicate "${dup.candidate.title}")`,
        // 監査用: embedding 一致のスコアを残す（偽陽性の事後調査に使う）
        dup.score !== undefined ? { matchScore: dup.score, candidateTitle: dup.candidate.title } : undefined,
      ).catch(() => {});
      reinforced += 1;
    } catch (err) {
      // 支持追加の失敗は無視（従来どおり重複候補が捨てられるだけで、既存動作は壊れない）。
      // 一致先が新しい版のアプリで保存されたページのときも、ここに来て黙って捨てる（書かない）
      console.warn("洞察の補強に失敗:", dup.matchedDocId, err);
    }
  }
  return reinforced;
}

/**
 * Atom discovery の後処理を 1 本化した共通関数。
 *
 * embedding（partitionCandidatesByEmbedding）は「候補探し」に過ぎない — 否定・方向の違い
 * （「下がる」vs「上がる」）に鈍く、矛盾する洞察が支持として統合され矛盾が合意に見える
 * 事故があった。ここで重複「候補」を LLM 判定（resolveAtomDuplicates）にかけ、
 * - same        → 既存 Atom への支持追加（applyAtomReinforcement）
 * - contradiction → 新しい Atom を別に作り、既存 Atom と双方向に conflictsWith を書く
 *                   （両方残す。点検の "contradiction" issue に出る）
 * - different / embedding段階で kept → 新規作成
 * に振り分ける。3 箇所の discovery 呼び出し（自動 Atomize / Maintenance 手動 discovery）が
 * この関数を共通で使う。
 *
 * これとは別に、atomizer が既存の洞察を名指しした補強の申し出（opts.reinforcements）を先に処理する:
 * 別の資料の知見が既存の洞察と同じ規則を言っているとき、新しい洞察を作らずに、その知見を
 * 既存の洞察の derivedFromClaims に足す。候補の文面どうしの近さ（embedding）を入口にしないので、
 * 言い回しが違っても届く。足す前に審査（judgeAtomReinforcements）を通し、確かめられた知見だけを足す。
 */
async function applyAtomDiscoveryResults(opts: {
  // note-app には sampling 用の同名 AtomCandidate（クラスタ候補）があるため、
  // wiki-service の Atom 候補は構造的型で受ける（applyAtomReinforcement と同じ回避）
  atoms: import("./features/wiki/wiki-service").AtomCandidate[];
  /** 既存の洞察への補強の申し出（atomizeConcepts の reinforcements。まだ審査していない） */
  reinforcements?: import("./features/wiki/wiki-service").AtomReinforcementProposal[];
  /** atomizer に渡した束（補強の審査に、知見の題とプレビューを出すため） */
  concepts?: ClaimSnapshot[];
  existingAtomDocIds: Set<string>;
  language: string;
  /** 作る洞察に記録するモデル名（atomize が返したモデル ID）。記録専用で、重複判定の body.model には使わない */
  model: string | null;
  atomLabel: string;
  loadDoc: (key: string) => Promise<GraphiumDocument | null>;
  createWikiFile: (
    doc: GraphiumDocument,
    options?: { activityType?: import("./features/document-provenance/types").EditActivityType },
  ) => Promise<string>;
  saveWikiFile: (
    id: string,
    doc: GraphiumDocument,
    options?: { activityType?: import("./features/document-provenance/types").EditActivityType; sources?: string[] },
  ) => Promise<boolean>;
}): Promise<{ created: number; reinforced: number; contradictions: number; createdTitles: string[]; createdAtoms: { id: string; title: string }[] }> {
  // 名指しの補強: 既存の洞察（ゴミ箱・アーカイブを除く）への申し出だけを、既存の洞察の中身と並べて審査する。
  // すでにその洞察が依拠している知見は審査に出さない（足すものが無い）。
  let reinforcedByName = 0;
  const named = (opts.reinforcements ?? []).filter((p) => opts.existingAtomDocIds.has(p.atomId));
  if (named.length > 0 && opts.concepts) {
    const snapById = new Map(opts.concepts.map((c) => [c.id, c]));
    const items: Parameters<typeof judgeAtomReinforcements>[0] = [];
    for (const p of named) {
      const doc = await opts.loadDoc(`wiki:${p.atomId}`);
      if (!doc || doc.wikiMeta?.kind !== "atom") continue;
      const known = new Set(doc.wikiMeta.derivedFromClaims ?? []);
      const claims = p.claimIds
        .filter((id) => !known.has(id) && snapById.has(id))
        .map((id) => ({ id, title: snapById.get(id)!.title, preview: snapById.get(id)!.bodyPreview }));
      if (claims.length === 0) continue;
      items.push({ atomId: p.atomId, title: doc.title, shape: doc.wikiMeta.shape, body: extractBodyPreview(doc, 2000), claims });
    }
    // 審査のモデルは渡さない（重複の判定と同じ理由 — 設定の洞察モデルの表示名で送る）
    const confirmed = await judgeAtomReinforcements(items, opts.language);
    // 審査に出した洞察・知見の範囲に収める（返ってきた id をそのまま信じない）
    const sent = new Map(items.map((it) => [it.atomId, new Set(it.claims.map((c) => c.id))]));
    reinforcedByName = await applyAtomReinforcement({
      duplicates: confirmed
        .map((r) => {
          const claimIds = r.claimIds.filter((id) => sent.get(r.atomId)?.has(id));
          return {
            candidate: {
              title: "",
              derivedFromClaims: claimIds,
              // 足す知見の最低の確からしさ（無記入は interpretation 扱い — atomizer への説明と同じ）
              epistemicStatus: lowestEpistemicStatus(claimIds.map((id) => snapById.get(id)?.epistemicStatus ?? "interpretation")),
            },
            matchedDocId: r.atomId,
          };
        })
        .filter((d) => sent.has(d.matchedDocId) && d.candidate.derivedFromClaims.length > 0),
      named: true,
      loadDoc: opts.loadDoc,
      saveWikiFile: opts.saveWikiFile,
    });
  }

  const { kept, duplicates } = await partitionCandidatesByEmbedding(opts.atoms, opts.existingAtomDocIds);

  // 判定のモデルは渡さない — judgeAtomDuplicates が設定の軽い処理のモデル（表示名）を送る（2026-11-14 に高度から移した）。
  // opts.model（モデル ID）を送ると、ヘッダーの無いデスクトップ版では表示名とモデル ID が
  // 違うモデルで判定が断られ、重複の候補がすべて「別物」として新しい洞察になっていた。
  const resolved = await resolveAtomDuplicates(
    duplicates,
    async (docId) => {
      const doc = await opts.loadDoc(`wiki:${docId}`);
      if (!doc) return null;
      return { title: doc.title, body: extractBodyPreview(doc, 2000) };
    },
    opts.language,
  );

  const reinforced = reinforcedByName + await applyAtomReinforcement({
    duplicates: resolved.same,
    loadDoc: opts.loadDoc,
    saveWikiFile: opts.saveWikiFile,
  });

  let created = 0;
  const createdTitles: string[] = [];
  const createdAtoms: { id: string; title: string }[] = [];

  // 新規（embedding 未ヒット + LLM が "different" と判定した候補）
  for (const candidate of [...kept, ...resolved.different]) {
    const atomDoc = buildAtomDocument(candidate, opts.model, opts.language);
    const newId = await opts.createWikiFile(atomDoc, { activityType: "wiki_atomize" });
    embedWikiSections(newId, atomDoc).catch(() => {});
    wikiLog.append(
      "ingest",
      [newId],
      `${opts.atomLabel}: "${candidate.title}" (from ${candidate.derivedFromConceptTitles.join(" + ")})`,
    ).catch(() => {});
    created += 1;
    createdTitles.push(candidate.title);
    createdAtoms.push({ id: newId, title: candidate.title });
  }

  // 矛盾（contradiction）— 新しい Atom を別に作り、既存 Atom と双方向に conflictsWith を書く
  let contradictions = 0;
  for (const dup of resolved.contradiction) {
    try {
      const atomDoc = buildContradictingAtomDocument(dup.candidate, dup.matchedDocId, opts.model, opts.language);
      const newId = await opts.createWikiFile(atomDoc, { activityType: "wiki_atomize" });
      embedWikiSections(newId, atomDoc).catch(() => {});

      // 既存側にも相互に書く（片方向にしない）
      const existing = await opts.loadDoc(`wiki:${dup.matchedDocId}`);
      const linked = existing ? linkExistingAtomConflict(existing, newId) : null;
      if (linked) {
        await opts.saveWikiFile(dup.matchedDocId, linked, { activityType: "wiki_atomize" });
      }

      wikiLog.append(
        "ingest",
        [newId, dup.matchedDocId],
        `${opts.atomLabel}: "${dup.candidate.title}" contradicts existing "${existing?.title ?? dup.matchedDocId}" (kept both)`,
      ).catch(() => {});
      created += 1;
      contradictions += 1;
      createdTitles.push(dup.candidate.title);
      createdAtoms.push({ id: newId, title: dup.candidate.title });
    } catch {
      // 矛盾処理の失敗は無視（従来どおり候補が捨てられるだけで、既存動作は壊れない）
    }
  }

  return { created, reinforced, contradictions, createdTitles, createdAtoms };
}

/**
 * 右パネル「グラフ」タブ。ノート周辺グラフに、共有ライブラリ由来のノード
 * （派生元・このノートへの提案）を足してから描く（§25b F）。
 *
 * なぜ note-app 側に薄い部品を置くか:
 *   共有ストアを購読する場所をここに閉じるため。ノート本体（NoteEditorInner）で
 *   購読すると、共有フォルダが更新されるたびにエディタごと描き直しになる。
 *   この部品はグラフタブを開いている間しかマウントされない。
 *
 * このノートが引用しているメモ（memoQuotes）も同じ理由でここで足す。rebuildGraph の依存に
 * captureIndex を入れずに済み、メモが増減してもタブを開いている間は即反映される。
 */
function NoteGraphTabPanel({
  data,
  noteId,
  forkedFrom,
  sharedRef,
  memoQuotes,
  editor,
  captureIndex,
  noteFileId,
  mediaEntries,
  ...rest
}: React.ComponentProps<typeof GraphLinksPanel> & {
  /** このノートの ID。null なら共有由来のノードを足さない（Web 版・未保存） */
  noteId: string | null;
  forkedFrom?: GraphiumDocument["forkedFrom"];
  sharedRef?: GraphiumDocument["sharedRef"];
  /** このノートが引用しているメモの紐づけ（blockId → 値） */
  memoQuotes?: Map<string, import("./lib/document-types").MemoQuoteRef>;
  /** 本文のエディタ。本文にある引用ブロックの ID を、本文の変化に追従して引く（消したブロックの紐づけを出さないため） */
  editor?: any | null;
  captureIndex?: import("./features/mobile-capture").CaptureIndex | null;
  /** このノートの fileId（ノート・ブロック・つながりに付けたメモを引く） */
  noteFileId?: string | null;
  /** 素材ノードに付いたメモを引くための素材一覧 */
  mediaEntries?: readonly import("./features/asset-browser/media-index").MediaIndexEntry[];
}) {
  const t = useT();
  const shared = useSharedLibrary();
  const shaped = useMemo(() => {
    if (!noteId) return data;
    const extra = buildNoteSharedGraph({ forkedFrom, sharedRef }, noteId, shared.entries);
    if (extra.nodes.length === 0) return data;
    return { nodes: [...data.nodes, ...extra.nodes], edges: [...data.edges, ...extra.edges] };
  }, [data, noteId, forkedFrom, sharedRef, shared.entries]);
  // メモの引用。本文にある引用ブロックの ID は本文の変化に追従する（キー入力で消した場合も外れる）。
  // 値が同じ間は同じ配列が返るので、依存に入れてよい
  const quoteBlockIds = useQuoteBlockIds(editor, !!memoQuotes && memoQuotes.size > 0);
  const merged = useMemo(() => {
    if (!captureIndex) return shaped;
    const currentId = shaped.nodes.find((n) => n.isCurrent)?.id;
    if (!currentId) return shaped;
    // ノートに出ている素材ノード（media:/pdf:/document:/url:）と、その MediaIndex の entry
    const assetNodes: { nodeId: string; entry: import("./features/asset-browser/media-index").MediaIndexEntry }[] = [];
    for (const n of shaped.nodes) {
      const fid = assetFileIdOfNode(n.id);
      if (!fid) continue;
      const entry = mediaEntries?.find((m) => m.fileId === fid);
      if (entry) assetNodes.push({ nodeId: n.id, entry });
    }
    const extra = buildMemoQuoteGraph(
      {
        memoQuotes,
        liveBlockIds: new Set(quoteBlockIds),
        captureIndex,
        noteFileId: noteFileId ?? currentId,
        assetNodes,
        groupLabel: (count) => t("graph.memoGroup", { count: String(count) }),
      },
      currentId,
    );
    // 来歴から出たメモ（graph-builder が "Memo" で組む）も、本文の先頭 1 行を題にする
    return applyMemoTitles(mergeMemoQuoteGraph(shaped, extra), captureIndex);
  }, [shaped, memoQuotes, quoteBlockIds, captureIndex, noteFileId, mediaEntries, t]);
  return <GraphLinksPanel data={merged} {...rest} />;
}

function NoteEditorInner({
  fileId,
  initialDoc,
  startUnsaved = false,
  noteFolderLookup,
  onEditMediaContexts,
  onRenameMedia,
  docKey,
  editorSession,
  onSave,
  canFlushOnUnmount,
  saveRetrySignal,
  onDeriveNote,
  onCreateLinkedNote,
  onAiDeriveNote,
  onCreatePlanNote,
  onCreateKnowledgeNote,
  getKnowledgeSchemaPrompt,
  onCreateAnswerNote,
  onNavigateNote,
  onOpenMedia,
  onOpenMemoSource,
  openMaterialPeekRef,
  memoContextRef,
  onRefreshFiles,
  saving,
  files,
  noteGraphData,
  lineageTree,
  lineageSources,
  sourceDoc,
  onSourceDocChange,
  getCachedDoc,
  noteIndex,
  rawNoteIndex,
  uploadFile,
  uploadAsset,
  archiveUnusedMedia,
  mediaIndex,
  onAddUrlBookmark,
  pendingMemoInsert,
  mobileInbox,
  onMemoInserted,
  onRecordMemoUsage,
  captureIndex: captureIndexProp,
  onCreateNoteMemo,
  onCreateAssetMemo,
  onSaveSelectionMemo,
  onCreateEdgeMemo,
  onCreateMemoOnNote,
  onDeleteNoteMemo,
  onEditorRef,
  onIngestToWiki,
  onDeriveWholeNote,
  onDeriveSnapshot,
  onRestoreSnapshot,
  maintenance,
  derivingDisabled,
  onDeleteNote,
  onArchiveNote,
  onIngestChat,
  isWikiDoc,
  aiAvailable = true,
  agentConfigured = true,
  skillPrompts,
  onOpenComposer,
  onOpenIntake,
  composerSubmitRef,
  archived = false,
  onRestoreFromArchive,
  isArchived,
  onRestoreArchivedById,
  trashed = false,
  onRestoreFromTrash,
  isTrashed,
  onRestoreTrashedById,
  peekNoteActions,
  onPeekSaved,
  onPropagateMentionRename,
  provWikiEntities,
  onExportPlanProv,
  openSidePeekRef,
  onSidePeekChange,
  composerCitationRef,
  composerInsertSharedRef,
  insertMeetingBlockRef,
  chatRunApplyRef,
  openProposalRequest,
  onProposalRequestHandled,
  onForkSharedNote,
  subHeaderSlot,
  contextDrawerSlot,
  renderPeekWikiContext,
  templateEditing,
}: NoteEditorProps) {
  // 新しい版のアプリが保存したページ（関所）。読むだけで開き、保存しない。
  // initialDoc が無い（新規）・版 6 以下のときは false で、既存の動きは変わらない
  const newerVersion = isNewerDocumentVersion(initialDoc);
  // テンプレートの閲覧（公式・共有のテンプレートを中身だけ見る）。新しい版のページと同じく、
  // 読むだけで開いて何も書かない
  const templateViewOnly = !!templateEditing?.viewOnly;
  // このアプリが知らない種類のブロックを含むノート（外の道具・新しい版が足したもの）。読み込みの掃除
  // （sanitizeBlocks）がそのブロックを落とすので、保存すると消える。initialDoc は掃除の前の文書なので、
  // ここで種類を数えられる。番号が新しいノートと同じ扱いで、読むだけで開く（帯の「このまま編集する」で解く）。
  // 番号が新しいノートには付けない（番号の帯が先）。ふつうのノートは空の列で、何も変わらない
  const unknownBlockTypes = useMemo(() => unknownBlockTypesOf(initialDoc), [initialDoc]);
  // 「このまま編集する」を確認して押したノートの id。開いているあいだだけ有効（保存先には何も書かない）
  const [unlockedUnknownFor, setUnlockedUnknownFor] = useState<string | null>(null);
  const unknownBlocksLocked =
    !newerVersion && unknownBlockTypes.length > 0 && unlockedUnknownFor !== (fileId ?? "");
  const noWrite = newerVersion || unknownBlocksLocked || templateViewOnly;
  // 描画の外（ライブエディタの書き込み口・修正案の採用）から読む用
  const noWriteRef = useRef(noWrite);
  noWriteRef.current = noWrite;
  const newerVersionRef = useRef(newerVersion);
  newerVersionRef.current = newerVersion;
  const readOnlyPage = archived || trashed || noWrite;
  const [checkingNewerUpdate, setCheckingNewerUpdate] = useState(false);
  // 「このまま編集する」: 確認のあと、このノートを開いているあいだだけ編集できるようにする
  const handleEditAnyway = useCallback(async () => {
    const ok = await confirmAction(
      tStatic("noteVersionGate.editAnywayConfirm", { types: displayBlockTypeNames(unknownBlockTypes) }),
      { destructive: true },
    );
    if (ok) setUnlockedUnknownFor(fileId ?? "");
  }, [unknownBlockTypes, fileId]);
  // 解いた直後に、「最後に保存先にあった形」を、エディタが読み込んだ本文（知らないブロックが
  // 落ちた形）に取り直す。取り直さないと、何も編集しなくても閉じるときに書いてしまう
  const unlockedHere = unlockedUnknownFor !== null && unlockedUnknownFor === (fileId ?? "");
  useEffect(() => {
    if (unlockedHere) settleOpenedBaselineRef.current();
  }, [unlockedHere]);
  const handleNewerUpdate = useCallback(async () => {
    setCheckingNewerUpdate(true);
    try {
      // 更新があれば、いつもの更新の知らせ（UpdateBanner）が出る。Web 版は再読み込み
      await runNewerVersionUpdate();
    } finally {
      setCheckingNewerUpdate(false);
    }
  }, []);
  const provLabelsEnabled = useProvLabelsEnabled();
  const labelStore = useLabelStore();
  // テンプレートの編集画面: 保存のたびに連動属性を読めるよう、最新のストアを読む関数を渡す
  // （連動属性はラベルストアにしか無く、保存する文書に載らない）
  const labelStoreForTemplateRef = useRef(labelStore);
  labelStoreForTemplateRef.current = labelStore;
  // 描画中ではなく、画面に出たインスタンスで差し込む。描画中に入れると、開発時の
  // 二重描画で捨てられた側の ref（空のストアのまま更新されない）を掴んでしまう。
  // 外すことはしない — アンマウント時の書き出しもこの関数で属性を読むため
  useLayoutEffect(() => {
    if (!templateEditing) return;
    templateEditing.attributesRef.current = () =>
      labelStoreForTemplateRef.current.getSnapshot().attributes;
  }, [templateEditing]);
  const linkStore = useLinkStore();
  const { removeBlockMetadata } = useBlockLifecycle();
  const tableMetaStore = useTableMetaStore();
  // handleContentChange（useCallback）から最新の注釈を読むための ref
  const tableMetaStoreRef = useRef(tableMetaStore);
  tableMetaStoreRef.current = tableMetaStore;
  const mediaInlineLabelStore = useMediaInlineLabelStore();
  const mediaOcrStore = useMediaOcrStore();
  const blockAlignmentStore = useBlockAlignmentStore();
  // 引用したメモ（quote ブロック）と元のメモの紐づけ（blockId → 値）。ページの memoQuotes に保存する
  const memoQuoteStore = useMemoQuoteStore();
  // 画像の上に描いた注釈（blockId → 注釈の並び）。ページの imageAnnotations に保存する
  const imageAnnotationStore = useImageAnnotationStore();
  // 貼られた画像の自動 OCR。handleContentChange から呼ぶが、その useCallback は
  // hook より前に定義されるため ref 経由で最新の scan を渡す。
  const autoOcrRef = useRef<(() => void) | null>(null);
  // 貼られたばかりの外部画像のローカル取り込み。autoOcrRef と同じ理由で ref 経由。
  const remoteImportRef = useRef<(() => void) | null>(null);
  // 外部メディアゲートの単位。エディタ（SandboxEditor）・バー（RemoteContentBar）・
  // 取り込み（useRemoteImageImport）で同じ値を使う。ばらけると、取り込み中のブロックが
  // バーの件数から外れず「自分で貼った画像のせいでバーが出っぱなし」になる。
  //
  // fileId ではなく「このエディタ 1 回分」の値を使う。fileId 由来だと未保存のノートが
  // どれも同じ scope になって同意が混ざり、しかも自動保存で id が付いた瞬間に値が
  // 変わって同意が外れる（詳細は blocks/remote-content/store.ts）。このコンポーネントは
  // ノートを開き直すたび key={fm.editorKey} で作り直されるので、同意は 1 ノートを
  // 開いている間だけ生きる。
  const remoteScope = useRemoteContentScope();
  const aiAssistant = useAiAssistant();
  const isDesktop = useIsDesktop();
  // チャット実行（chat-run-manager）用のノート識別子。doc キャッシュ・saveNoteDoc と
  // 同じ「wiki:/skill: プレフィックス込みフルキー」。未採番の新規ノートは null。
  const chatStorageId = fileId
    ? initialDoc?.source === "ai"
      ? `wiki:${fileId}`
      : initialDoc?.source === "skill"
        ? `skill:${fileId}`
        : fileId
    : null;
  // 未採番の新規ノートで開始したチャット run。オートセーブでファイル id が
  // 確定したら chat-run-manager に書き戻し先を補完する
  const pendingNoteIdRunsRef = useRef<string[]>([]);
  useEffect(() => {
    if (!chatStorageId || pendingNoteIdRunsRef.current.length === 0) return;
    for (const runId of pendingNoteIdRunsRef.current) {
      chatRunManager.assignNoteId(runId, chatStorageId);
    }
    pendingNoteIdRunsRef.current = [];
  }, [chatStorageId]);
  const editorRef = useRef<any>(null);
  // 「いま画面にあるエディタ」だけを持つ ref。SandboxEditor がコミット中
  // （useLayoutEffect）に差し替えるので、上の editorRef と違って、言語の切り替えで
  // エディタが作り直された直後でも捨てられた前のインスタンスを指さない
  // （editorRef は onEditorReady = passive effect 待ちで、その一瞬だけ古いままになる）。
  // 非同期の結果を本文へ書き戻す処理の行き先に使う（いまは外部画像の取り込みだけ）。
  const liveEditorRef = useRef<any>(null);
  // 開いているノート。素材の登録を待つあいだにノートが切り替わったかを見るのに使う
  const openFileIdRef = useRef(fileId);
  openFileIdRef.current = fileId;
  // picker callbacks をエディタ単位で登録するために、エディタ実体を state でも持つ。
  // editorRef.current は ref なので useEffect の依存に乗せられない。
  const [mainEditor, setMainEditor] = useState<any>(null);
  // メモの欄の「このノートで引用しているメモ」。本文の引用ブロックを本文の順に、元のメモと組にする
  // （本文の変化に追従する。引用ブロックを消せば外れる）
  const panelQuoteBlockIds = useQuoteBlockIds(mainEditor, memoQuoteStore.quotes.size > 0);
  const panelQuotedMemos = useMemo(
    () =>
      panelQuoteBlockIds.flatMap((blockId) => {
        const ref = memoQuoteStore.quotes.get(blockId);
        return ref ? [{ blockId, captureId: ref.captureId }] : [];
      }),
    [panelQuoteBlockIds, memoQuoteStore.quotes],
  );
  // スラッシュメニューのピッカー（media / bookmark / memo）が
  // どのエディタから呼ばれたかを記憶する。SidePeek からも同じ slash
  // items を使うため、選択結果を呼び出し元のエディタに挿入する必要がある。
  const pickerEditorRef = useRef<any>(null);
  // このノートを派生元として参照する wiki エントリ（Knowledge 化済み判定用）
  const knowledgeMap = useMemo(() => buildKnowledgeMap(noteIndex ?? null), [noteIndex]);
  const wikiEntriesForCurrentNote: NoteIndexEntry[] = fileId ? (knowledgeMap.get(fileId) ?? []) : [];
  // AI 回答をノートへ挿入する際、`[Source: "title"]` を青い @title mention に変換するための
  // title → wikiNoteId 逆引き。resolveMentionNoteId（@ クリックの解決元）と同じく noteIndex の
  // AI ノート（Wiki）から引くことで、挿入後のクリック解決とグラフの reference エッジを整合させる。
  const wikiTitleToNoteId = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of noteIndex?.notes ?? []) {
      if (n.source === "ai" && n.title) map.set(n.title, n.noteId);
    }
    return map;
  }, [noteIndex]);
  // 履歴パネル（成長タイムライン）の取り込みソース解決。
  // EditActivity.used の ID を表示ラベルと SidePeek で開ける ID に解決する。
  // アーカイブ済み（重複統合の吸収元など）も引けるよう rawNoteIndex を優先する。
  const revisionSourceIndex = useMemo(() => {
    const map = new Map<string, { title: string; wikiKind?: string }>();
    for (const n of (rawNoteIndex ?? noteIndex)?.notes ?? []) {
      map.set(n.noteId, { title: n.title, wikiKind: n.wikiKind });
    }
    return map;
  }, [rawNoteIndex, noteIndex]);
  const resolveRevisionSource = useCallback(
    (id: string) => {
      const ext = parseExternalSource(id);
      if (ext) return { label: ext.key, kind: ext.kind };
      const entry = revisionSourceIndex.get(id);
      if (entry) {
        return {
          label: entry.title || id,
          kind: entry.wikiKind ? "wiki" : "note",
          openId: entry.wikiKind ? `wiki:${id}` : id,
        };
      }
      // インデックスに無い（完全削除済み等）→ 生 ID を短縮表示
      return { label: `${id.slice(0, 8)}…`, kind: "note" };
    },
    [revisionSourceIndex],
  );
  // 貼り付けで運んだ @リンクの行き先の表示名（貼った先にその `@ラベル` が入ったかを見る）。
  // paste リスナーの closure が stale にならないよう、ref 経由で最新の noteIndex / mediaIndex を読む
  const mentionLabelOfRef = useRef<(targetNoteId: string) => string | null>(() => null);
  mentionLabelOfRef.current = mentionLabelResolver(noteIndex, mediaIndex?.media);
  // 行き先が Knowledge か（@ で入れても noteLinks の派生関係に足さない。mention-insert.ts の
  // IsKnowledgeTarget）。上と同じく paste リスナー・@ メニューから最新の noteIndex を読むため ref で持つ
  const isKnowledgeTargetRef = useRef<(targetNoteId: string) => boolean>(() => false);
  isKnowledgeTargetRef.current = knowledgeTargetResolver(noteIndex);
  // 保存のときに、本文から参照が無くなった「つながり」の線を noteLinks から外すための読み口
  // （block-link/note-link-cleanup.ts）。相手が派生で作ったノートかは一覧の derivedFromNoteId で見る
  const noteLinkTargetInfoRef = useRef<(targetNoteId: string) => NoteLinkTargetInfo>(() => null);
  noteLinkTargetInfoRef.current = noteLinkTargetInfoResolver(noteIndex);
  // ペーストされたノート・Knowledge のリンク（#note/<id> 等）を本文に入れる表示名へ解決する
  // （Knowledge は「🤖 Concept: 題」— @ メニューと同じ）。一覧にまだ載っていないノートはファイル名で
  const resolveNoteLinkTitleRef = useRef<(fileId: string) => string | null>(() => null);
  resolveNoteLinkTitleRef.current = (fileId: string) => {
    const label = mentionLabelOfRef.current(fileId);
    if (label) return label;
    const f = files.find((file) => file.id === fileId);
    if (f) return f.name.replace(/\.(graphium|provnote)\.json$/, "");
    return null;
  };
  // ペーストされた素材のリンク（#assets/<種類>/<fileId>）の素材
  const resolveAssetLinkRef = useRef<(fileId: string) => MediaIndexEntry | null>(() => null);
  resolveAssetLinkRef.current = (fileId: string) => mediaIndex?.media.find((m) => m.fileId === fileId) ?? null;
  // 初期値を URL から取る。ノートを開き直すとこのコンポーネントは作り直されるので、
  // 命令口（openSidePeekRef）だけに頼ると ref 登録前に届いたピーク指定を取りこぼす。
  const [sidePeekNoteId, setSidePeekNoteId] = useState<string | null>(() => readPeekFromHash());
  // @ メニューの「新しいノートを作成」で名前を入力するダイアログ（IME 安全）
  const { promptNoteName, dialog: newNoteNameDialog } = useNewNoteNamePrompt();
  // @ で引用したドキュメント素材（PDF/docx）をクリックしたときに開く素材サイドピーク
  const [materialSidePeekEntry, setMaterialSidePeekEntry] = useState<MediaIndexEntry | null>(null);
  // URL 素材の題・説明は、開いたあとに取れることがある（YouTube）。開いている控えにも映す
  useEffect(() => {
    setMaterialSidePeekEntry((cur) => withFreshUrlMeta(cur, mediaIndex));
  }, [mediaIndex]);
  // 素材ピークを開いたときに見せる場所（引用ブロックの「出典を開く」から）。
  // 開いている素材と fileId が合うときだけ渡す（別の入口で別の素材に切り替わったら効かない）
  const [materialPeekFocus, setMaterialPeekFocus] = useState<{ fileId: string; focus: MaterialFocus } | null>(null);
  // ピークが閉じた・別の素材に変わったら捨てる（全画面へ移る・ノートへ移る・別の入口で開き直す
  // どの経路でも。残すと、あとで同じ素材を開いたときに昔の引用へ飛ぶ）
  useEffect(() => {
    if (!materialPeekFocus) return;
    if (!materialSidePeekEntry || materialSidePeekEntry.fileId !== materialPeekFocus.fileId) {
      setMaterialPeekFocus(null);
    }
  }, [materialSidePeekEntry, materialPeekFocus]);
  // ピーク保存後のフック: 親のキャッシュ/インデックス更新（onPeekSaved）に加え、
  // タイトルが変わっていたら @メンションのラベルを参照元ノートへ伝播する。
  // このエディタで開いているノート自身はファイル書き換えの対象から外し、ライブの
  // エディタを直接更新する（ファイル直書きは次のオートセーブが旧内容で上書きして
  // 巻き戻るため）。updateBlock は onChange を発火させるので、変更は通常の
  // オートセーブ経路で永続化される。
  const handlePeekSaved = useCallback(
    (peekId: string, savedDoc: GraphiumDocument) => {
      // skill はインデックス非掲載で @メンション候補に出ない = 参照が存在しないため
      // 伝播不要。wiki はリンクレコード上 raw id で参照されるのでプレフィックスを剥がす。
      const isSkill = peekId.startsWith("skill:");
      const isWiki = peekId.startsWith("wiki:");
      const rawPeekId = peekId.replace(/^(wiki|skill):/, "");
      // 旧タイトルは reindex 前のキャッシュ / インデックスから取る
      const prevTitle = isSkill
        ? undefined
        : getCachedDoc?.(peekId)?.title ??
          noteIndex?.notes.find((n) => n.noteId === rawPeekId)?.title;
      onPeekSaved?.(peekId, savedDoc);
      const renamedFrom = isSkill ? null : resolveRenameSourceTitle(rawPeekId, prevTitle, savedDoc.title);
      if (!renamedFrom) return;
      void onPropagateMentionRename?.(peekId, renamedFrom, savedDoc.title, {
        skipNoteIds: fileId ? [fileId] : undefined,
      });
      const editor = editorRef.current;
      if (!editor) return;
      applyMentionRenameToLiveEditor(
        editor,
        linkStore.getAllLinks(),
        (nid) => noteIndex?.notes.find((n) => n.noteId === nid)?.title,
        rawPeekId,
        renamedFrom,
        savedDoc.title,
        { includeWikiLabels: isWiki, tableMeta: tableMetaStoreRef.current },
      );
    },
    [onPeekSaved, onPropagateMentionRename, fileId, noteIndex, getCachedDoc, linkStore],
  );
  // メインのタイトルリネームをピーク側の本文へライブ反映するための命令口。
  // SidePeek がここに実装を登録する（openSidePeekRef と同じ流儀）。
  const peekMentionRenameRef = useRef<
    | ((rawRenamedId: string, oldTitle: string, newTitle: string, includeWikiLabels: boolean) => void)
    | null
  >(null);
  // 初期値は写し。initialDoc は読み込み済みの文書（doc キャッシュ）と同じオブジェクトなので、その配列を
  // そのまま持つと、ここへの書き込みが保存していない文書を変えてしまう（features/block-link/row-note-links.ts）
  // （配列でない値が入った壊れた文書は、前と同じくそのまま持つ。initialNoteLinks）
  const noteLinksRef = useRef<NoteLink[]>(initialNoteLinks(initialDoc?.noteLinks));
  // 保存のときに外したつながりの線（取り消しで本文に @ が戻ったら、次の保存で戻す）
  const removedNoteLinksRef = useRef<NoteLink[]>([]);
  // @ で引用したドキュメント素材（PDF/docx）の fileId 配列。保存時に doc へ書き出す。
  const citedAssetFileIdsRef = useRef<string[]>(initialDoc?.citedAssetFileIds ?? []);
  // ノートの文脈ラベル（ユーザーが手で付ける分類）。ヘッダのピルから編集する。
  // 本文と同じ buildDocument → autosave 経路で保存するため ref も併置（stale closure 回避）。
  const [noteContexts, setNoteContexts] = useState<string[]>(initialDoc?.noteContexts ?? []);
  const noteContextsRef = useRef<string[]>(initialDoc?.noteContexts ?? []);
  // ノートの種類（計画か）。置き場（noteContexts）とは別軸で、ヘッダーの「…」から切り替える。
  // buildDocument がスクラッチで組むので ref も併置する（noteContexts と同じ流儀）。
  // ナレッジ・スキルのページは種類を持たない（buildDocument で書かない）
  const hasNoteKind = !initialDoc?.wikiMeta && !initialDoc?.skillMeta;
  const [noteKind, setNoteKind] = useState<NoteKind>(resolveNoteKind(initialDoc));
  const noteKindRef = useRef<NoteKind>(resolveNoteKind(initialDoc));
  // 資料の日付（その資料がいつのものか）。作成日時とは別に持つ。題の下のチップから付ける。
  // buildDocument がスクラッチで組むので ref も併置する（noteContexts と同じ流儀）。
  // ナレッジ・スキルのページは持たない（チップを出さない・buildDocument で素通しする）
  const [sourceDate, setSourceDate] = useState<string | undefined>(normalizeStoredSourceDate(initialDoc?.sourceDate));
  const sourceDateRef = useRef<string | undefined>(normalizeStoredSourceDate(initialDoc?.sourceDate));
  // 日付の種類（出版・発表・記録など）は画面では選ばない（MCP から付く）。日付を外したら一緒に外す
  const sourceDateKindRef = useRef(initialDoc?.sourceDateKind);
  // 一覧・サイドバーからのフォルダの変更（一覧での付け外し・フォルダの改名や削除）は activeDoc だけを
  // 差し替え、エディタは作り直さない。開いたままのエディタが古いフォルダを持ち続けると、次の自動保存が
  // それを書き戻す（改名したフォルダが元の名前で復活し、ノートが新しい名前のフォルダから抜けた）。
  // そこで、届いた値が「このエディタが最後に保存に出した値」と違えば外からの変更として取り込む。
  // 自分の保存が遅れて activeDoc に戻ってきただけなら取り込まない（保存中に付けたフォルダを消さないため）
  const lastSentContextsKeyRef = useRef<string>(noteContextsKey(initialDoc?.noteContexts));
  const externalContextsKey = noteContextsKey(initialDoc?.noteContexts);
  useEffect(() => {
    if (externalContextsKey === lastSentContextsKeyRef.current) return;
    lastSentContextsKeyRef.current = externalContextsKey;
    const next = initialDoc?.noteContexts ?? [];
    noteContextsRef.current = next;
    setNoteContexts(next);
    // initialDoc は externalContextsKey が変わったときの値だけを読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalContextsKey]);
  // 本文フル幅（Notion の Full width 相当）。ノート単位で doc に保存する。
  // buildDocument はスクラッチで組むため ref も併置（noteContexts と同じ流儀）。
  // 本文の幅は「幅いっぱい」と「A4 の幅」のどちらか一方（resolveBodyWidth / toggle*Choice が排他を保つ）。
  // まだファイルの無い白紙の新規ノート（initialDoc が null）だけは、個人の設定
  // 「新しいノートを A4 の幅で始める」に従う。開いたノート・テンプレート・取り込み・AI が作った
  // ノートは必ず initialDoc を持つので、ここには来ない（フォルダ付きの新規は handleNewNote が種を作り、
  // テンプレート・取り込みは作る側が幅を doc に書き込む）。
  const initialBodyWidth = initialDoc ? resolveBodyWidth(initialDoc) : newNoteBodyWidth(isNewNotesOnA4());
  const [fullWidth, setFullWidth] = useState<boolean>(initialBodyWidth.fullWidth);
  const fullWidthRef = useRef<boolean>(initialBodyWidth.fullWidth);
  // A4 の幅で書く（用紙の表示）。fullWidth と同じく buildDocument が ref から読む。
  const [paperSize, setPaperSize] = useState<PaperSize | undefined>(initialBodyWidth.paperSize);
  const paperSizeRef = useRef<PaperSize | undefined>(initialBodyWidth.paperSize);
  const currentBodyWidth = () => ({ fullWidth: fullWidthRef.current, paperSize: paperSizeRef.current });
  // 幅いっぱい / A4 の切り替えの適用。両方の ref・state・保存（markDirty）を 1 か所で動かし、
  // 片方だけ更新される（両方が立って保存される）ことを防ぐ。
  const applyBodyWidth = (next: { fullWidth: boolean; paperSize: PaperSize | undefined }) => {
    fullWidthRef.current = next.fullWidth;
    paperSizeRef.current = next.paperSize;
    setFullWidth(next.fullWidth);
    setPaperSize(next.paperSize);
    markDirty();
  };
  // 本文カラムより広いテーブルのはみ出し量を計算するため、エディタペインの実寸が要る
  const [editorPaneEl, setEditorPaneEl] = useState<HTMLDivElement | null>(null);
  const [headerContextPickerPos, setHeaderContextPickerPos] = useState<DropdownPosition | null>(null);
  // 前回保存時のページ状態（差分計算用）
  const prevPageRef = useRef<import("./lib/document-types").GraphiumPage | null>(
    initialDoc?.pages[0] ?? null,
  );
  // 「最後に保存先にあった形」（no-write-on-open）。docRef 相当のキャッシュとは別に持つ
  // （保存の完了で参照を置き換えてはいけない — メモ project_graphium_peek_save_reindex）。
  // 最初は、開いたときに読み込んだノートの形。まだファイルの無い新規ノート
  // （initialDoc が null）は基準が無いので null にし、最初の保存は必ず書く
  // 本文の幅の 2 項目は保存する形へ揃えてから比べる（withNormalizedBodyWidth）
  const lastSavedFormRef = useRef<string | null>(
    initialDoc ? buildSavedForm(withNormalizedBodyWidth(initialDoc)) : null,
  );
  // 保存前の新しいノートで、id の要る操作（声で書く・紙の写真）が保存を頼んだ印（ensureFileId）。
  // フォルダから作った新規ノートは開いたときの形を持つので、何も変えずに保存すると上の関所で止まり、
  // id が付かない。この印があるときだけ関所を通して書く（開いただけで空のノートを作らない守りは保つ）
  const forceFirstWriteRef = useRef(false);
  // 別のノートを開いた（initialDoc が変わった）ときは新しい基準に追従する
  // （sharedRefState・lastSavedTitleRef と同じ流儀）
  useEffect(() => {
    lastSavedFormRef.current = initialDoc ? buildSavedForm(withNormalizedBodyWidth(initialDoc)) : null;
    settleOpenedBaselineRef.current();
  }, [initialDoc]);
  // エディタは読み込んだ本文を自分の形に直す（アプリの外で作られたノートの表は短い形で
  // 書かれていて、エディタが完全な形に直す。行の identity も本文を読み取るときに振られる）。
  // ファイルの形のままを基準にすると、開いただけで「変わった」と判定して書き込み、更新日時が
  // 進む。エディタの用意ができた時点で、基準の本文をエディタが読み込んだ直後のものに差し替える
  // （buildOpenedForm）。直した形は、利用者が次に書き換えたときの保存で一緒に書かれる。
  // エディタを作った元の本文（エディタは最初の initialContent しか読まない）
  const editorMountBlocksRef = useRef(initialDoc?.pages?.[0]?.blocks ?? null);
  // エディタが読み込んだ直後の本文。エディタの用意ができた最初の 1 回だけ読む（その時点では
  // 利用者はまだ何も打てない）。以後は読み直さない — あとから読むと、保存に渡していない
  // 編集が基準に混ざり、その編集が書かれなくなる。initialDoc が同じ本文のまま差し替わって
  // 基準がファイルの形に戻ったとき（上の effect）は、控えたこの本文で基準を作り直す
  // false は「読めなかった」。あとから読み直さない（ファイルの形の基準のままにする）
  const openedEditorBlocksRef = useRef<unknown[] | null | false>(null);
  // 取り直した基準（いまの基準がこれと同じなら、開いてからまだ 1 度も保存していない）
  const settledOpenedFormRef = useRef<string | null>(null);
  // 基準を取り直している最中か（その間に届く本文の変更通知は、取り直しが揃えた表の行の
  // identity によるもの。handleContentChange は「未保存」にしない）
  const settlingOpenedRef = useRef(false);
  const settleOpenedBaseline = () => {
    const editor = editorRef.current;
    if (!editor || !initialDoc || noWrite) return;
    // エディタが別の本文から作られている・基準がもう進んでいる（保存した）ときは触らない
    if (editorMountBlocksRef.current !== (initialDoc.pages?.[0]?.blocks ?? null)) return;
    const opened = withNormalizedBodyWidth(initialDoc);
    if (lastSavedFormRef.current !== buildSavedForm(opened)) return;
    if (openedEditorBlocksRef.current === false) return;
    try {
      // 本文の読み取り（captureDocument）と同じく、表の行の identity もここで揃える。
      // 揃える書き換えはその場で変更通知を出す（アプリの外で作られたノートの短い形の表）。
      // 中身は下で作る基準と同じなので、その通知では「未保存」にしない（settlingOpenedRef）
      let blocks = openedEditorBlocksRef.current;
      if (blocks === null) {
        settlingOpenedRef.current = true;
        try {
          blocks = syncTableRowIdentitiesToEditor(editor);
        } finally {
          settlingOpenedRef.current = false;
        }
        openedEditorBlocksRef.current = blocks;
      }
      const form = buildOpenedForm(opened, blocks);
      lastSavedFormRef.current = form;
      settledOpenedFormRef.current = form;
    } catch {
      // 取り直せなければファイルの形の基準のまま（これまでどおり）。あとから読み直さない
      openedEditorBlocksRef.current = false;
    }
  };
  const settleOpenedBaselineRef = useRef(settleOpenedBaseline);
  settleOpenedBaselineRef.current = settleOpenedBaseline;
  // 本文の幅が外から変わった（設定のまとめて変える操作が、ファイルを直接書き換えた）とき。
  // ref・state を新しい幅に合わせ、「最後に保存先にあった形」も書いた doc に合わせる。
  // markDirty しない（書き込みも版の記録もしない。開いただけで書き込まない不変条件を保つ）。
  // 合わせないと、次の自動保存が古い幅（ref）で書き戻して元に戻す。registerLivePeek の口から呼ぶ
  const applyExternalBodyWidth = (next: BodyWidth, savedDoc: GraphiumDocument) => {
    fullWidthRef.current = next.fullWidth;
    paperSizeRef.current = next.paperSize;
    setFullWidth(next.fullWidth);
    setPaperSize(next.paperSize);
    // 開いてからまだ保存していなければ、ファイルの本文は開いたときのまま（エディタが直す前の形）。
    // 基準の本文は、開いたときと同じくエディタが読み込んだ直後のものにする（settleOpenedBaseline）
    const blocks = openedEditorBlocksRef.current;
    const untouched = lastSavedFormRef.current !== null && lastSavedFormRef.current === settledOpenedFormRef.current;
    const saved = withNormalizedBodyWidth(savedDoc);
    const form = untouched && blocks ? buildOpenedForm(saved, blocks) : buildSavedForm(saved);
    lastSavedFormRef.current = form;
    if (untouched && blocks) settledOpenedFormRef.current = form;
  };
  const applyExternalBodyWidthRef = useRef(applyExternalBodyWidth);
  applyExternalBodyWidthRef.current = applyExternalBodyWidth;
  // 最新の documentProvenance（保存ごとに更新）
  const [currentProvenance, setCurrentProvenance] = useState(
    initialDoc?.documentProvenance ?? undefined,
  );
  // AI 挿入直後フラグ（次回保存を ai_generation として記録）
  const lastAiInsertRef = useRef(false);
  // 履歴ハイライト対象ブロック ID
  const [highlightBlockIds, setHighlightBlockIds] = useState<string[]>([]);
  // ブロックハイライト: 動的 <style> タグで対象ブロックの背景色を変更
  useEffect(() => {
    const styleId = "doc-provenance-highlight";
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (highlightBlockIds.length === 0) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    // id は差分（他人の提案・AI の改訂案のファイル）からも来るので、そのまま CSS に入れない。
    // BlockNote の id（uuid）の形だけを通す（引用符や波括弧で規則を差し込まれないように）
    const safeIds = highlightBlockIds.filter((id) => /^[A-Za-z0-9_-]{1,100}$/.test(id));
    if (safeIds.length === 0) {
      styleEl.remove();
      return;
    }
    const selectors = safeIds
      .map((id) => `[data-id="${id}"][data-node-type="blockOuter"]`)
      .join(",\n");
    styleEl.textContent = `${selectors} {
  background: rgba(59, 130, 246, 0.08);
  border-left: 2px solid rgba(59, 130, 246, 0.5);
  transition: background 0.2s ease;
}`;
    return () => { styleEl?.remove(); };
  }, [highlightBlockIds]);
  // 右パネル: null = 閉じた状態（アイコンレールのみ表示）
  // 「チャットで頼む」の入口として覚えたカスタムブロック（作るときの空のブロック・直すときの自作の HTML のブロック。
  // 書き終えた回答の HTML を下書きで届ける先。ノートを切り替えたら使わず捨てる）
  const askAiTargetRef = useRef<DraftEntry | null>(null);
  // Python ブロックの「AI に頼む」の入口（書き終えたコードを下書きで届ける先。カスタムブロックの入口とは別に覚える）
  const askAiPythonTargetRef = useRef<PythonEntry | null>(null);
  // 送った run が使ったチャットのモデル名（run の id → 名前）。下書きを届けるとき、確定の来歴に持ち回る
  const runModelRef = useRef(new Map<string, string>());
  // チャットの入力欄に入れる書き出しの文（入れたら null に戻す）
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const clearChatDraft = useCallback(() => setChatDraft(null), []);
  // チャットへ外から差し込む添付（自作の HTML のブロックの「AI に直してもらう」）
  const [chatAttachment, setChatAttachment] = useState<AttachedNote | null>(null);
  const clearChatAttachment = useCallback(() => setChatAttachment(null), []);
  const [rightTab, setRightTab] = useState<"graph" | "prov" | "chat" | "history" | "source" | "memos" | "mobile" | "comments" | "proposals" | "planRecords" | "aiRevisions" | null>(null);
  // ブロックメニュー「メモ」から開くブロック紐付きメモ入力（null = 閉）
  const [blockMemoTarget, setBlockMemoTarget] = useState<{ blockId: string; blockText: string } | null>(null);
  const [blockMemoSubmitting, setBlockMemoSubmitting] = useState(false);
  // アイコンレールのトグル: 同じタブクリックで閉じる
  // 自動で開いたステップのパネルを利用者が閉じたら、その選択を設定に覚える（次からは自動で開かない）。
  // 閉じる操作は toggleRightTab（同じアイコンをもう一度押す・モバイルの ✕）だけ。
  // 別のタブへの切り替えは「閉じた」に数えない
  const rightTabRef = useRef(rightTab);
  rightTabRef.current = rightTab;
  const stepPanelAutoOpenedRef = useRef(false);
  const stepPanelPrevTabRef = useRef<typeof rightTab>(null);
  useEffect(() => {
    // ステップのパネルから離れたら、自動で開いたものではなくなる
    if (rightTab !== "prov" && stepPanelPrevTabRef.current === "prov") stepPanelAutoOpenedRef.current = false;
    stepPanelPrevTabRef.current = rightTab;
  }, [rightTab]);
  const [stepPanelNotice, setStepPanelNotice] = useState(false);
  const stepPanelNoticeTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (stepPanelNoticeTimerRef.current) window.clearTimeout(stepPanelNoticeTimerRef.current);
  }, []);
  const toggleRightTab = useCallback((tab: "graph" | "prov" | "chat" | "history" | "source" | "memos" | "mobile" | "comments" | "proposals" | "planRecords" | "aiRevisions") => {
    if (
      isUserCloseOfAutoOpenedStepPanel({
        prevTab: rightTabRef.current,
        toggledTab: tab,
        autoOpened: stepPanelAutoOpenedRef.current,
      })
    ) {
      stepPanelAutoOpenedRef.current = false;
      setAutoOpenStepPanelEnabled(false);
      setStepPanelNotice(true);
      if (stepPanelNoticeTimerRef.current) window.clearTimeout(stepPanelNoticeTimerRef.current);
      stepPanelNoticeTimerRef.current = window.setTimeout(() => setStepPanelNotice(false), 6000);
    }
    setRightTab((prev) => prev === tab ? null : tab);
    if (tab !== "history") setHighlightBlockIds([]);
  }, []);
  // 右パネルの幅（ドラッグで変えて覚える。デスクトップのみ）と、パネルが並ぶ行の実寸。
  // 行は本文・サイドピーク・右パネル・アイコンレールを収める flex コンテナで、
  // 幅の上限（本文に 360px 残す）と自動オープンの判定の基準になる。
  const rightPanelResize = useRightPanelWidth();
  const rightPanelRowRef = useRef<HTMLDivElement | null>(null);
  // 行の実寸（ResizeObserver）。サイドピークを本文の隣に並べるか、重ねて出すかの判定に使う。
  // 行の幅は、ピークが並ぶか重なるかに依らない（サイドバーとウィンドウ幅だけで決まる）ので、
  // 判定が切り替えのたびに揺れることはない。
  const [rightPanelRowEl, setRightPanelRowEl] = useState<HTMLDivElement | null>(null);
  const [rightPanelRowWidth, setRightPanelRowWidth] = useState(0);
  const setRightPanelRow = useCallback((el: HTMLDivElement | null) => {
    rightPanelRowRef.current = el;
    setRightPanelRowEl(el);
  }, []);
  // useLayoutEffect で測る: useEffect だと初回の描画（幅 0 = inline 判定）が一度画面に出てから
  // 重ね表示に切り替わり、狭い窓でノートをピークで直接開くと 1 フレームちらつく。
  useLayoutEffect(() => {
    if (!rightPanelRowEl) return;
    const measure = () => setRightPanelRowWidth(Math.round(rightPanelRowEl.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(rightPanelRowEl);
    return () => ro.disconnect();
  }, [rightPanelRowEl]);
  // 本文・サイドピーク・右パネルが並ばない幅では、ピークを重ねて出す（右パネルが開いていれば
  // その最小幅も数える）。モバイルはもともと重ねて出す。
  const sidePeekFloating = isDesktop && shouldOverlaySidePeek(rightPanelRowWidth, rightTab !== null);
  // ピークが本文の隣（inline）に並んでいるか。本文の min-width（360px）の判断に使う。
  const sidePeekInline = isDesktop && !sidePeekFloating && (sidePeekNoteId !== null || materialSidePeekEntry !== null);
  // PROV パネル自動オープンを 1 ノートあたり 1 回に絞るための記憶
  const provAutoOpenedRef = useRef(false);
  const t = useT();
  const [title, setTitle] = useState(initialDoc?.title || tStatic("editor.newNote"));
  // 会議の文字起こしのヒント用に、開いているノートのタイトルを渡す
  useEffect(() => setCurrentNoteTitle(title), [title]);

  // ── PDF エクスポート（状態のみ — ハンドラーは provDoc 宣言後） ──
  const [pdfExporting, setPdfExporting] = useState(false);
  /** 準備が長引いたときだけ立てる。メニューの中の「準備中...」は開き直さないと見えないため。 */
  const [printPreparing, setPrintPreparing] = useState(false);

  // ── メディアピッカー ──
  const [pickerMediaType, setPickerMediaType] = useState<MediaType | null>(null);

  // ── メモピッカーモーダル ──
  const [memoPickerOpen, setMemoPickerOpen] = useState(false);

  // ── 引用ピッカー (/claims, /Insights) ──
  const [citePickerKind, setCitePickerKind] = useState<CitePickerKind | null>(null);
  const [sharedCitePickerOpen, setSharedCitePickerOpen] = useState(false);

  // ── データ取り込み（区切りテキスト → テーブル） ──
  // スラッシュメニュー・ドロップ・素材ギャラリーの 3 経路が同じダイアログに集まる。
  // 開いている間はファイルの中身を持つ（ダイアログ内で範囲や区切りを変えるたびに
  // 再パースするため、File ではなくデコード済みテキストで持つ）。
  const [dataImportFile, setDataImportFile] = useState<
    {
      fileName: string;
      text: string;
      fileId?: string;
      /** 素材未登録のファイル実体（確定時に素材として登録する） */
      file?: File;
      /** 再取り込み時に置き換える対象のテーブルブロック */
      replaceBlockId?: string;
      /** 再取り込み時に復元する前回の設定 */
      initialOptions?: DelimitedImportOptions;
      /** 挿入形式の初期値（再取り込み時に元のブロック種別を渡す） */
      initialTarget?: ImportTarget;
      /** 絞り込みの開き直しで復元する列と条件 */
      initialExtract?: ExtractSpec;
      /**
       * 絞り込みの元の素材が読めず、写しを開いたときの来歴。絞り込み無しで確定しても
       * 表の出所に残す（写しを読み直しただけで、どう絞ったかの記録を失わない）
       */
      keepDerivation?: TableDerivation;
      /**
       * リンクした素材（データの置き場のファイル）から読んだとき、読んだ時点の元ファイルの大きさ・更新日時。
       * あるとき fileId はリンクした素材を指し、元のファイルは素材として登録しない（コピーを作らない）
       */
      linked?: { size: number; mtimeMs: number };
      /** リンクした素材から読んだときの置き場と場所（確定時に端末の控えへ残す） */
      linkedFrom?: { placeId: string; relPath: string };
      /** リンクした素材から読んだとき、「読んだファイル: 置き場 / 場所」（確定前に見せる） */
      readFromNote?: string;
    } | null
  >(null);
  // 取り込みの読み込み中・ダイアログを開いている間は、別の取り込み要求を受けない（途中の設定を消さない）
  const dataImportOpenRef = useRef(false);
  dataImportOpenRef.current = dataImportFile !== null;
  const linkedImportBusyRef = useRef(false);

  // リンクした素材を読んで取り込み画面を開く（素材ピークの「表に取り込む」と、/データ のピッカーの共通の入口）。
  // 押されたときだけ読む。ダイアログを開いている間・読み込み中は受けない（途中の設定を消さない）。
  // 受けたら true。挿す先は pickerEditorRef（無ければメインの編集器）
  const startLinkedImport = useCallback((req: LinkedImportRequest): boolean => {
    if (dataImportOpenRef.current || linkedImportBusyRef.current) {
      req.onSettled?.();
      return true;
    }
    linkedImportBusyRef.current = true;
    void (async () => {
      try {
        const { text, size, mtimeMs } = await readLinkedText(req.placeId, req.relPath);
        const readFromNote = await readFromLabel(req.placeId, req.relPath);
        pickerEditorRef.current = pickerEditorRef.current ?? editorRef.current;
        setPickerMediaType(null);
        setDataImportFile({
          fileName: req.name,
          text,
          fileId: req.fileId,
          linked: { size, mtimeMs },
          linkedFrom: { placeId: req.placeId, relPath: req.relPath },
          readFromNote,
        });
      } catch (e) {
        const { key, params } = readErrorMessageKey(e);
        alert(tStatic(key, params));
      } finally {
        linkedImportBusyRef.current = false;
        req.onSettled?.();
      }
    })();
    return true;
  }, []);

  // リンクした素材の「表に取り込む」（素材ピークの LinkedFileView からの合図）
  useEffect(() => {
    const onRequest = (ev: Event) => {
      const req = (ev as CustomEvent<LinkedImportRequest>).detail;
      if (!req) return;
      // 受け取ったことを送り手に知らせる（ノートを開いていないときは誰も true にしない）
      req.accepted = startLinkedImport(req);
    };
    window.addEventListener(LINKED_DATA_IMPORT_EVENT, onRequest);
    return () => window.removeEventListener(LINKED_DATA_IMPORT_EVENT, onRequest);
  }, [startLinkedImport]);

  // ── チャートの「素材のデータから」 ──
  // チャートブロックがピッカー（データ素材）→ 取り込みダイアログを求めてきたときの
  // 受け皿。確定結果はブロック側の onDone に返し、こちらは系列を触らない。
  const [chartAssetRequest, setChartAssetRequest] = useState<{
    onDone: (result: ChartAssetSourceResult) => void;
  } | null>(null);

  // スラッシュメニューからピッカーを開くコールバック登録（main editor 用）。
  // SidePeek からは SidePeek 自身が同じ仕組みで登録する。
  useEffect(() => {
    if (!mainEditor) return;
    setMediaPickerCallback(mainEditor, (type) => {
      pickerEditorRef.current = mainEditor;
      setPickerMediaType(type);
    });
    setChartAssetSourceCallback(mainEditor, (onDone) => {
      setChartAssetRequest({ onDone });
    });
    // データ表の「元: ファイル名」バッジ → 同じ取り込みダイアログを、データ表を既定にして開く
    setDataTableReimportCallback(mainEditor, (blockId, source) =>
      handleTableReimport(blockId, source, "dataTable")
    );
    setDataTableExportCallback(mainEditor, (payload) => dataTableExportRef.current(payload));
    setMemoPickerCallback(mainEditor, () => {
      pickerEditorRef.current = mainEditor;
      setMemoPickerOpen(true);
    });
    setBookmarkPickerCallback(mainEditor, () => {
      pickerEditorRef.current = mainEditor;
      setUrlSlashPickerOpen(true);
    });
    setCitePickerCallback(mainEditor, (kind) => {
      pickerEditorRef.current = mainEditor;
      setCitePickerKind(kind);
    });
    setSharedCitePickerCallback(mainEditor, () => {
      pickerEditorRef.current = mainEditor;
      setSharedCitePickerOpen(true);
    });
    return () => {
      setMediaPickerCallback(mainEditor, null);
      setChartAssetSourceCallback(mainEditor, null);
      setDataTableReimportCallback(mainEditor, null);
      setDataTableExportCallback(mainEditor, null);
      setMemoPickerCallback(mainEditor, null);
      setBookmarkPickerCallback(mainEditor, null);
      setCitePickerCallback(mainEditor, null);
      setSharedCitePickerCallback(mainEditor, null);
    };
  }, [mainEditor]);

  // 道具の画面（mcpApp）の静止画を素材に保存する口。素材の保存先はホストが持つ
  useEffect(() => {
    if (!mainEditor || !uploadAsset) return;
    setMcpAppUploadCallback(mainEditor, (file) => uploadAsset(file));
    return () => {
      setMcpAppUploadCallback(mainEditor, null);
    };
  }, [mainEditor, uploadAsset]);

  // Python ブロックの再実行で使われなくなった図を一覧から隠す口（素材の索引はホストが持つ）
  useEffect(() => {
    if (!mainEditor || !archiveUnusedMedia) return;
    setPythonArchiveUnusedCallback(mainEditor, archiveUnusedMedia);
    return () => {
      setPythonArchiveUnusedCallback(mainEditor, null);
    };
  }, [mainEditor, archiveUnusedMedia]);

  // 道具の結果をノートに取り出した表に、名前（キャプション）を付ける口。表の注釈はホストが持つ。
  // 人が付け直した名前は上書きしない
  useEffect(() => {
    if (!mainEditor) return;
    setMcpAppTableCaptionCallback(mainEditor, (blockId, caption) => {
      if (!tableMetaStore.getCaption(blockId)) tableMetaStore.setCaption(blockId, caption);
    });
    return () => {
      setMcpAppTableCaptionCallback(mainEditor, null);
    };
  }, [mainEditor, tableMetaStore]);

  // ブックマークカードのクリック → URL 素材としてサイドピークで開く。
  // 既存の URL 素材があればそれを、無ければ URL からアドホックなエントリを組み立てる。
  // mediaIndex を最新に保つため専用の effect（picker 登録とは別依存）にする。
  useEffect(() => {
    if (!mainEditor) return;
    setBookmarkPeekCallback(mainEditor, (url) => {
      if (!url) return;
      setMaterialSidePeekEntry(buildUrlPeekEntry(url, mediaIndex ?? null));
    });
    return () => {
      setBookmarkPeekCallback(mainEditor, null);
    };
  }, [mainEditor, mediaIndex]);

  // スラッシュメニューの「テンプレート」。ピッカーの開閉と挿入は SidePeek と共通の
  // useTemplatePicker が持ち、ここではメインのエディタとメインのノートのストアを渡す
  // （ピークはピーク自身のエディタとストアを渡す）
  const templatePicker = useTemplatePicker(mainEditor, {
    stores: {
      setLabel: labelStore.setLabel,
      setAttributes: labelStore.setAttributes,
      addLink: linkStore.addLink,
      addColumnType: tableMetaStore.addColumnType,
    },
    uploadFile,
    // 計画テンプレートを差し込んだら、このノートを計画にする（ナレッジ・スキルのページは種類を持たない）
    onApplyKind: hasNoteKind
      ? (kind) => {
          if (noteKindRef.current === kind) return;
          noteKindRef.current = kind;
          setNoteKind(kind);
          markDirtyRef.current();
        }
      : undefined,
  });

  // スラッシュだけの空ブロックかどうか（"/" もしくは空）。
  const isSlashOnlyBlock = useCallback((block: any) => {
    const content = block?.content;
    return (
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
    );
  }, []);

  // スラッシュ起点で inline コンテンツ（@リンク / ハイパーリンク）を挿入する。
  // スラッシュだけのブロックなら中身を空にしてカーソル位置に差し込み、
  // 本文があるブロックでは現在のカーソル位置にそのまま挿入する。
  const insertInlineAtSlash = useCallback((editor: any, currentBlock: any, inline: any[], onInserted?: () => void) => {
    if (isSlashOnlyBlock(currentBlock)) {
      editor.updateBlock(currentBlock, { type: "paragraph", content: [] });
    }
    const target = editor.getBlock(currentBlock.id) ?? currentBlock;
    editor.setTextCursorPosition(target, "end");
    setTimeout(() => {
      editor.insertInlineContent(inline);
      onInserted?.();
    }, 0);
  }, [isSlashOnlyBlock]);

  // ピッカーで選択されたメディアをエディタに挿入
  // ピッカーを開いたエディタ（main / SidePeek）に挿入する。
  // displayMode:
  //   "embed" → 中身を展開（pdf / file / image / video / audio ブロック）
  //   "link"  → @素材名 の inline リンク（@mention の asset 分岐と同じく citedAssetFileIds に登録）
  const handlePickerSelect = useCallback((
    entry: MediaIndexEntry,
    displayMode: AssetDisplayMode,
    requestedMode: AssetDisplayMode = displayMode,
  ) => {
    const editor = pickerEditorRef.current ?? editorRef.current;
    if (!editor) return;

    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) return;

    // リンクした素材の区切りファイル（CSV など）を「データを選択」で選んだら、参照は入れず、
    // 置き場から読んで取り込み画面へ進める（表になる）。「リンク」で入れる選択のときは下の @リンクのまま
    // ピッカーはリンクした素材の displayMode を常に "link" に寄せて返すので、利用者が選んだ requestedMode で見る
    if (requestedMode !== "link" && isLinkedEntry(entry) && isLinkedDataImportable(entry.name)) {
      const link = entry.link!;
      startLinkedImport({ fileId: entry.fileId, name: entry.name, placeId: link.placeId, relPath: link.relPath });
      return;
    }

    // リンクした素材は、展開ブロックにはせず @リンクにする（画像・PDF の中身は素材ピークで開く）
    if (resolvePickerDisplayMode(entry, displayMode) === "link") {
      // 素材本体を指す @リンク。fileId を citedAssetFileIds に積むことで
      // Cmd-K / チャットの AI がその素材の全文＋ハイライトメモを読めるようになる。
      if (entry.fileId && !citedAssetFileIdsRef.current.includes(entry.fileId)) {
        citedAssetFileIdsRef.current = [...citedAssetFileIdsRef.current, entry.fileId];
      }
      // insertInlineContent が onChange を発火 → 自動 markDirty。
      // citedAssetFileIdsRef は同期的に更新済みなので、その後の save で拾われる。
      // @メンションの asset 分岐と同じく、入れた直後に linkStore にも記録する
      // （クリックで素材を開くため。表のセルなら行の identity も控える）
      insertInlineAtSlash(
        editor,
        currentBlock,
        [
          { type: "text", text: `@${entry.name}`, styles: { textColor: "blue" } },
          { type: "text", text: " ", styles: {} },
        ],
        () => {
          if (!entry.fileId) return;
          recordMentionLink(editor, linkStore.addLink, {
            sourceBlockId: currentBlock.id,
            targetNoteId: `${entry.type}:${entry.fileId}`,
          });
        },
      );
      return;
    }

    // 区切りテキスト（.csv / .txt / .dat）は添付として貼らず、取り込みダイアログへ回す。
    // 素材として登録済みのファイルなので fileId が取れる = 生まれた表から
    // 元ファイルの素材へ辿れる（source.fileId）。
    if (isDelimitedDataFile(entry.name)) {
      void (async () => {
        try {
          const provider = getActiveProvider();
          const blobUrl = await provider.getMediaBlobUrl(entry.fileId);
          const blob = await (await fetch(blobUrl)).blob();
          const text = await readDataFileText(blob);
          setPickerMediaType(null);
          setDataImportFile({ fileName: entry.name, text, fileId: entry.fileId });
        } catch {
          alert(tStatic("dataImport.readError"));
        }
      })();
      return;
    }

    // テーブルのセル内から選んだ画像はブロックではなくインライン画像として埋める。
    // セルはブロックを持てないため、embed のままだと表の外に画像ブロックが落ちる
    // （セル内スラッシュ「/画像」→ ピッカー、の経路がここに来る）
    if (entry.type === "image" && entry.fileId && currentBlock.type === "table") {
      insertInlineAtSlash(editor, currentBlock, [
        { type: "inlineImage", props: { fileId: entry.fileId, name: entry.name } } as any,
        { type: "text", text: " ", styles: {} },
      ]);
      return;
    }

    // 挿入ブロックの選択:
    //   PDF → カスタム pdf ブロック（インラインビューア付き）
    //   Document (.docx 等) → BlockNote 標準 file ブロック（汎用アタッチメント表示）
    //   それ以外（image/video/audio） → 同名の標準ブロック
    const newBlock = entry.type === "pdf"
      ? { type: "pdf", props: { url: entry.url, name: entry.name } }
      : entry.type === "document"
        ? { type: "file", props: { url: entry.url, name: entry.name } }
        : {
            type: entry.type === "video" ? "video" : entry.type === "audio" ? "audio" : "image",
            props: { url: entry.url, name: entry.name },
          };
    editor.insertBlocks([newBlock], currentBlock, "after");

    // 現在のブロックが空（スラッシュだけ）なら削除
    if (isSlashOnlyBlock(currentBlock)) {
      removeBlockMetadata([currentBlock.id]);
      editor.removeBlocks([currentBlock]);
    }
    // onChange が自動的にトリガーされるので markDirty() は不要
  }, [removeBlockMetadata, isSlashOnlyBlock, insertInlineAtSlash, linkStore, startLinkedImport]);

  // 確定のときに開いていたノートが、まだ開いているか。新規ノート（fileId が null）は保存で
  // ID が付くので、null → 値は同じノートとみなす（別のノートへ移ったときだけ false）
  const sameNoteStillOpen = useCallback(
    (startFileId: string | null) => startFileId === null || openFileIdRef.current === startFileId,
    []
  );

  // データ表として取り込む → 素材を正として、ノートには参照（dataTable ブロック）だけを置く。
  //
  // 文書の表と違い、行の実体は素材にある。素材未登録のファイル（スラッシュ・ドロップ
  // 経由）は先に素材にしてから挿す — 素材が無いデータ表は参照切れでしか描けない。
  // 登録は数秒かかることがあるが、その間に表を仮置きするより「無い」ほうが正直。
  const insertDataTable = useCallback(
    async (
      file: {
        fileName: string;
        fileId?: string;
        replaceBlockId?: string;
        file?: File;
        text?: string;
        keepDerivation?: TableDerivation;
        initialOptions?: DelimitedImportOptions;
        linked?: { size: number; mtimeMs: number };
      },
      result: DataImportResult
    ) => {
      // 確定したときのノート。絞り込みは素材の登録を待つので、その間に別のノートへ移ったら挿さない
      const startFileId = openFileIdRef.current;
      // カーソルのあったブロックは、待つ前に ID で覚えておく。素材の登録を待つ間に
      // 言語の切り替えでエディタが作り直されても、同じ ID のブロックを引き直せる
      const anchorId: string | undefined =
        liveEditor(pickerEditorRef.current)?.getTextCursorPosition?.()?.block?.id;
      let derivedSource: TableSource | undefined;
      let fileId = file.fileId;
      if (result.extract) {
        // 絞り込み: 絞った結果を新しい小さな素材にして、表はその素材を読む。
        // 元の素材は残し、どう絞ったかは出所（derivation）に持つ
        if (!uploadAsset) {
          alert(tStatic("dataExtract.insertFailed"));
          return;
        }
        try {
          derivedSource = await registerDerivedSource(
            { uploadAsset, primeAssetText },
            {
              file,
              fromOptions: result.options,
              extract: result.extract,
              meta: extractHeaderMeta(result.parsed.headerLines),
            }
          );
        } catch (err) {
          console.warn("絞り込んだデータの素材登録に失敗:", err);
          alert(tStatic("dataExtract.insertFailed"));
          return;
        }
        // 登録を待つ間にノートを切り替えていたら、別のノートには挿さない
        if (!sameNoteStillOpen(startFileId)) {
          alert(tStatic("dataExtract.insertFailed"));
          return;
        }
        fileId = derivedSource?.fileId;
      } else if (!fileId) {
        const rawFile = file.file;
        if (!rawFile || !uploadAsset) return;
        try {
          ({ fileId } = await uploadAsset(rawFile));
        } catch (err) {
          console.warn("データ表の素材登録に失敗:", err);
          return;
        }
      }
      if (!fileId) return;
      // 取り込みダイアログで読んだ本文をそのまま使う（描画のために読み直さない）。
      // 絞り込みのときは写しの本文を registerDerivedSource が覚えさせている
      // リンクした素材の本文は覚えさせない（キャッシュしない約束。データ表にもならない）
      if (!derivedSource && file.text !== undefined && !file.linked) primeAssetText(fileId, file.text);
      // 登録を待つ間にエディタが作り直される（言語の切り替え・ノートの切り替え）ことがあるので、
      // 挿す先は今生きているエディタ。作り直された直後は editorRef が一瞬だけ前の
      // インスタンスを指すので liveEditorRef を先に見る
      const editor =
        liveEditor(pickerEditorRef.current) ?? liveEditor(liveEditorRef.current) ?? editorRef.current;
      if (!editor) return;
      const source =
        derivedSource ??
        buildTableSource({
          fileName: file.fileName,
          fileId,
          options: result.options,
          parsed: result.parsed,
        });
      // 元の素材が読めず写しを開いたとき、読み方も変えず絞り込まずに確定したときだけ来歴を残す
      const keep = derivedSource ? undefined : keepDerivationFor(file.keepDerivation, file.initialOptions, result);
      if (keep) source.derivation = keep;
      const props = {
        source: serializeDataTableSource(source),
        caption: defaultCaption(file.fileName),
      };
      const existing = file.replaceBlockId ? editor.getBlock(file.replaceBlockId) : null;
      if (existing && existing.type === "dataTable") {
        // 再取り込み: 読み方だけ差し替える（名前は人が付けたものを保つ）
        editor.updateBlock(existing, { props: { source: props.source } });
      } else if (existing) {
        // 文書の表 → データ表への変換。表の名前（注釈）はブロックへ引き継ぐ。
        // 表を参照していたチャートは参照切れになる（素材を直接指すよう付け替えられる）
        const caption = tableMetaStore.getCaption(existing.id) || props.caption;
        removeBlockMetadata([existing.id]);
        tableMetaStore.setCaption(existing.id, "");
        tableMetaStore.setSource(existing.id, undefined);
        editor.replaceBlocks([existing], [{ type: "dataTable", props: { ...props, caption } }]);
      } else {
        const currentBlock =
          (anchorId ? editor.getBlock(anchorId) : undefined) ?? editor.getTextCursorPosition()?.block;
        const anchor = currentBlock ?? editor.document[editor.document.length - 1];
        if (!anchor) return;
        editor.insertBlocks([{ type: "dataTable", props }], anchor, "after");
        if (currentBlock && isSlashOnlyBlock(currentBlock)) {
          removeBlockMetadata([currentBlock.id]);
          editor.removeBlocks([currentBlock]);
        }
      }
      // 取り込みは失うと痛い量が一度に入るので、自動保存の待ち時間を挟まず保存する
      markDirtyRef.current();
      setTimeout(() => saveNowRef.current?.(), 0);
    },
    [uploadAsset, tableMetaStore, isSlashOnlyBlock, removeBlockMetadata, sameNoteStillOpen]
  );

  // データ取り込みダイアログの確定 → テーブルブロックを挿入し、出所を注釈に残す。
  //
  // 表そのものは素の Markdown テーブルのまま（tableMeta の方針どおり）。
  // 「どのファイルの何行目を、どう区切って読んだか」と前置きの測定条件は
  // tableMeta.source に置く。ここを通さずに表だけ作ると、あとから
  // 「この数字はどの生データから来たのか」を辿る手段が無くなる。
  // 文書の表として挿す／差し替える本体。derived があるときは、その出所（写しの素材を読む・
  // derivation つき）を注釈に置く。無いときは今までどおり
  const applyNoteTable = useCallback(
    (
      file: {
        fileName: string;
        fileId?: string;
        replaceBlockId?: string;
        file?: File;
        text?: string;
        keepDerivation?: TableDerivation;
        initialOptions?: DelimitedImportOptions;
        linked?: { size: number; mtimeMs: number };
      },
      result: DataImportResult,
      derived?: TableSource,
      anchorId?: string
    ) => {
      // ダイアログを開いてから確定するまでの間にノートを切り替えると、
      // pickerEditorRef はアンマウント済みのエディタを指したままになる。そこへ
      // 挿入すると「取り込んだのに何も出ない」（ブロックは死んだエディタに入り、
      // 注釈だけが共有ストアに残る）。DOM が繋がっている方を選ぶ。
      const editor = liveEditor(pickerEditorRef.current) ?? editorRef.current;
      if (!editor) return;
      // 文書の表は DOC_TABLE_HARD_MAX_ROWS で止まるので通常は常に全行。標本だけの結果で表を作らない（防御）
      if (!derived && !result.rowsComplete) return;
      const block = toTableBlock(
        // 絞り込みの結果は絞った後の全行（大きなファイルでも標本ではない）
        derived && result.extract
          ? { headers: result.extract.result.headers, rows: result.extract.result.rows, headerLines: [], footerLines: [] }
          : result.parsed
      );
      if (!block) return;

      // 再取り込みは中身だけ差し替える（ブロック ID を保つので、そのテーブルを
      // 参照しているチャート（sourceBlockId）の参照が切れない）
      let blockId: string | undefined;
      let currentBlock: any = null;
      const existing = file.replaceBlockId ? editor.getBlock(file.replaceBlockId) : null;
      if (existing && existing.type === "dataTable") {
        // データ表 → 文書の表への展開。content の形が違うのでブロックは作り直す。
        // 表の名前はブロックの caption から注釈へ引き継ぐ
        const caption = String(existing.props?.caption ?? "");
        const { insertedBlocks } = editor.replaceBlocks([existing], [block]);
        blockId = insertedBlocks?.[0]?.id;
        if (blockId && caption) tableMetaStore.setCaption(blockId, caption);
      } else if (existing) {
        editor.updateBlock(file.replaceBlockId, { content: block.content });
        blockId = file.replaceBlockId;
      } else {
        currentBlock = (anchorId ? editor.getBlock(anchorId) : undefined) ?? editor.getTextCursorPosition()?.block;
        // カーソルが取れない（ドロップ直後など）ときは末尾に足す
        const anchor = currentBlock ?? editor.document[editor.document.length - 1];
        if (!anchor) return;
        const inserted = editor.insertBlocks([block], anchor, "after");
        blockId = (Array.isArray(inserted) ? inserted[0]?.id : undefined) as
          | string
          | undefined;
      }
      if (blockId) {
        // 再取り込みでは人が付け直した名前を尊重する（既に名前があれば触らない）
        if (!tableMetaStore.getCaption(blockId)) {
          tableMetaStore.setCaption(blockId, defaultCaption(file.fileName));
        }
        const builtSource =
          derived ??
          buildTableSource({
            fileName: file.fileName,
            fileId: file.fileId,
            options: result.options,
            parsed: result.parsed,
          });
        // 元の素材が読めず写しを開いたとき、読み方も変えず絞り込まずに確定したときだけ来歴を残す
        const keep = derived ? undefined : keepDerivationFor(file.keepDerivation, file.initialOptions, result);
        if (keep) builtSource.derivation = keep;
        // リンクした素材から絞り込まずに取り込んだとき: 取り込んだ時点の元ファイルの大きさ・更新日時を残す
        if (!derived && file.linked) builtSource.linkedStat = { ...file.linked };
        tableMetaStore.setSource(blockId, builtSource);
      }

      if (currentBlock && isSlashOnlyBlock(currentBlock)) {
        removeBlockMetadata([currentBlock.id]);
        editor.removeBlocks([currentBlock]);
      }
      // ブロック挿入の onChange とは別に、tableMeta（キャプション・出所）の変更も
      // 保存させる必要がある。取り込みは失うと痛い量が一度に入るので、
      // 自動保存の待ち時間を挟まずここで保存する。
      //
      // ただし保存は 1 ティック遅らせる。すぐ上の setCaption / setSource は
      // React の state 更新で、保存が読む metasRef はレンダー後にしか新しく
      // ならない。同じティックで保存すると注釈が空のまま書き出され、直後に
      // 再マウントが挟まると表だけ残って出所が消える。
      markDirtyRef.current();
      setTimeout(() => saveNowRef.current?.(), 0);

      // 素材未登録のファイル（スラッシュ・ドロップ経由）は、ここで素材として残す。
      // 表だけ残して生データを捨てると、ファイル名は source に残っても実物へ辿れず、
      // 来歴がここで切れる。登録を確定時にするのは、ダイアログをキャンセルした
      // ファイルまで素材に溜めないため。
      //
      // 中身が同じ素材が既にあれば使い回されるが、その判定は素材登録の入口
      // （`handleUploadAsset`）が全素材まとめて面倒を見る。装置は同じデータを
      // 何度も出すので、取り込みをやり直しても素材は増えない。アップロードは
      // 数秒かかりうるので、表の挿入を待たせず後から source に fileId を足す
      // （URL 素材登録と同じ流儀）。
      const rawFile = file.file;
      if (!derived && blockId && !file.fileId && rawFile && uploadAsset) {
        const targetBlockId = blockId;
        void (async () => {
          try {
            const { fileId } = await uploadAsset(rawFile);
            const current = tableMetaStore.getSource(targetBlockId);
            // ダイアログを閉じた後にユーザーがそのテーブルを消した／別のものに
            // 差し替えた場合は書き戻さない
            if (!current || current.fileName !== file.fileName) return;
            tableMetaStore.setSource(targetBlockId, { ...current, fileId });
            markDirtyRef.current();
          } catch (err) {
            // 素材登録に失敗しても表は残っている（fileId が付かず再取り込みができないだけ）
            console.warn("取り込んだデータファイルの素材登録に失敗:", err);
          }
        })();
      }
    },
    [tableMetaStore, isSlashOnlyBlock, removeBlockMetadata, uploadAsset]
  );

  // データ取り込みダイアログの確定。行き先ごとに、データ表は insertDataTable、文書の表は
  // applyNoteTable へ振り分ける。絞り込み（result.extract）があるときは、絞った結果を新しい素材に
  // 登録してから挿す。
  const handleDataImportConfirm = useCallback(
    (
      file: {
        fileName: string;
        fileId?: string;
        replaceBlockId?: string;
        /** 素材未登録のファイル実体（スラッシュメニュー・ドロップ経由） */
        file?: File;
        /** ダイアログで読んだ本文（データ表はこれを描画に使い回す） */
        text?: string;
        keepDerivation?: TableDerivation;
        initialOptions?: DelimitedImportOptions;
        linked?: { size: number; mtimeMs: number };
        linkedFrom?: { placeId: string; relPath: string };
      },
      result: DataImportResult
    ) => {
      setDataImportFile(null);
      // リンクした素材から取り込んだ（初回も再取り込みも）: この端末で確定したものとして控える
      if (file.linked && file.fileId && file.linkedFrom) {
        recordLinkedImport({ fileId: file.fileId, ...file.linkedFrom });
      }
      if (result.target === "dataTable") {
        void insertDataTable(file, result);
        return;
      }
      if (result.extract) {
        // 絞り込み（文書の表）: 素材の登録を待つあいだにカーソルが動いても、挿す先は
        // 確定したときのブロックにする。登録が済んでから本体（applyNoteTable）へ渡す
        const anchorId: string | undefined =
          liveEditor(pickerEditorRef.current)?.getTextCursorPosition?.()?.block?.id;
        const startFileId = openFileIdRef.current;
        if (!uploadAsset) {
          alert(tStatic("dataExtract.insertFailed"));
          return;
        }
        void (async () => {
          try {
            const derived = await registerDerivedSource(
              { uploadAsset, primeAssetText },
              {
                file,
                fromOptions: result.options,
                extract: result.extract!,
                meta: extractHeaderMeta(result.parsed.headerLines),
              }
            );
            // 登録を待つ間にノートを切り替えていたら、別のノートには挿さない
            if (!sameNoteStillOpen(startFileId)) {
              alert(tStatic("dataExtract.insertFailed"));
              return;
            }
            applyNoteTable(file, result, derived, anchorId);
          } catch (err) {
            console.warn("絞り込んだデータの素材登録に失敗:", err);
            alert(tStatic("dataExtract.insertFailed"));
          }
        })();
        return;
      }
      applyNoteTable(file, result);
    },
    [uploadAsset, insertDataTable, applyNoteTable, sameNoteStillOpen]
  );

  // 取り込み元バッジ → 元ファイルを読み直し、保存済みの設定でダイアログを開く。
  // 確定すると新しい表を足すのではなく、その場のテーブルを置き換える
  // （範囲や区切りを間違えたときに作り直す動線。表の位置とキャプションは保つ）。
  const handleTableReimport = useCallback(
    (blockId: string, source: TableSource, target: ImportTarget = "table") => {
      if (!source.fileId) return;
      void (async () => {
        // リンクした素材は置き場から読み直す（素材にコピーが無い）。読めなければ例外（既存と同じ扱い）
        const readAsset = async (fileId: string) => {
          // このノートが使っているリンク素材だけを読み直す（違えば例外。読まない）
          const link = await findLinkOf(fileId, openFileIdRef.current ?? undefined);
          if (link) {
            // この端末で取り込んだ表でなければ（共有・改ざんで出所が差し替わりうる）、読む前に確かめる
            if (needsReadConfirm({ fileId, placeId: link.placeId, relPath: link.relPath })) {
              const ok = await confirmAction(
                t("linkedFile.read.confirmUnknown", await placeAndPathOf(link.placeId, link.relPath)),
                { confirmLabel: t("linkedFile.read.confirmRead") },
              );
              if (!ok) throw new Error(LINKED_READ_DECLINED);
            }
            const { text, size, mtimeMs } = await readLinkedText(link.placeId, link.relPath);
            return {
              text,
              linked: { size, mtimeMs },
              linkedFrom: { placeId: link.placeId, relPath: link.relPath },
              readFromNote: await readFromLabel(link.placeId, link.relPath),
            };
          }
          const provider = getActiveProvider();
          const blobUrl = await provider.getMediaBlobUrl(fileId);
          const blob = await (await fetch(blobUrl)).blob();
          return { text: await readDataFileText(blob), linked: undefined, linkedFrom: undefined, readFromNote: undefined };
        };
        // 絞り込みの表は、元の素材を条件つきで開く（条件を直せるように）。
        // 元が読めない（消された）ときは、写しをふつうに開く
        const back = reimportTargetOf(source);
        if (back) {
          try {
            const { text, linked, linkedFrom, readFromNote } = await readAsset(back.fileId);
            setDataImportFile({
              fileName: back.fileName,
              text,
              linked,
              linkedFrom,
              readFromNote,
              fileId: back.fileId,
              replaceBlockId: blockId,
              initialOptions: back.initialOptions
                ? { ...back.initialOptions, customDelimiter: back.initialOptions.customDelimiter }
                : undefined,
              initialExtract: back.initialExtract,
              initialTarget: target,
            });
            return;
          } catch (e) {
            // 利用者が確かめで断ったときは、写しも開かずここで止める
            if (e instanceof Error && e.message === LINKED_READ_DECLINED) return;
            // 元の素材が読めない → 下で写しを開く
          }
        }
        try {
          const { text, linked, linkedFrom, readFromNote } = await readAsset(source.fileId!);
          setDataImportFile({
            fileName: source.fileName,
            text,
            linked,
            linkedFrom,
            readFromNote,
            fileId: source.fileId,
            replaceBlockId: blockId,
            initialOptions: {
              ...source.options,
              customDelimiter: source.options.customDelimiter,
            },
            // 既定は元のブロック種別。ダイアログで切り替えれば相互に変換できる
            initialTarget: target,
            // 写しを開き直しただけでは、どう絞ったかの記録を失わない
            keepDerivation: source.derivation,
          });
        } catch (e) {
          if (e instanceof Error && e.message === LINKED_READ_DECLINED) return;
          // リンクした素材の読み直しが断られた・読めなかったときは、その理由を出す
          if ((e instanceof Error ? e.message : String(e)).startsWith("PLACE_READ_")) {
            const { key, params } = readErrorMessageKey(e);
            alert(tStatic(key, params));
          } else {
            alert(tStatic("dataImport.readError"));
          }
        }
      })();
    },
    []
  );

  // 解決済み ID（ノートの素 ID / wiki: / 外部ソース ID）をサイドピークへ振り分ける。
  // 本文の @メンション・インデックステーブル・グラフのパラメータ ↗ が同じ経路を通る。
  // 振り分け本体はサイドピークと共通（openPeekTarget）。開けたら true
  // （chat:/shared: など実体の無い ID は false で何もしない）
  // 素材ピークを開く。focus（PDF の引用の一節）があれば、引用ブロックの「出典を開く」と同じ
  // materialPeekFocus に載せて、その位置へ送る。focus の無い入口から開いたら前の位置を捨てる
  // （同じ PDF を開き直したとき、前に開いた一節の印が残らないように）
  const openMaterialPeekAt = useCallback((entry: MediaIndexEntry, focus?: MaterialFocus) => {
    setMaterialPeekFocus(focus ? { fileId: entry.fileId, focus } : null);
    setMaterialSidePeekEntry(entry);
  }, []);
  const openPeekTargetId = useCallback(
    (id: string, indexOverride?: import("./features/asset-browser").MediaIndex | null, focus?: MaterialFocus): boolean =>
      openPeekTarget(id, indexOverride ?? mediaIndex, {
        openNote: setSidePeekNoteId,
        openMaterial: openMaterialPeekAt,
        openMemo: onOpenMemoSource,
      }, focus),
    [mediaIndex, onOpenMemoSource, openMaterialPeekAt]
  );

  // 本文の画像ブロック（ツールバーのボタン・ダブルクリック）→ 素材のサイドピークで開く。
  // 表のセル内の画像と同じ `image:<fileId>` の ID で振り分けに乗せる。
  // openPeekTargetId（mediaIndex に依存）の後に置くこと（先に参照すると TDZ で落ちる）
  useEffect(() => {
    if (!mainEditor) return;
    // 出す条件（resolveImagePeekFileId）は getLatestMediaIndex() で判定するので、開く側も同じ源で引く
    // （React state の mediaIndex は更新が遅れる窓がある）。開けたかは戻り値で返す
    // ボタン=サイドピーク / ダブルクリック=全画面表示（サイドピークの ⤢ と同じ onOpenMedia を通す）
    setImagePeekCallback(mainEditor, (fileId, mode) => {
      if (mode === "full") {
        if (!onOpenMedia) return false;
        onOpenMedia(fileId);
        return true;
      }
      return openPeekTargetId(`image:${fileId}`, getLatestMediaIndex() ?? undefined);
    });
    return () => {
      setImagePeekCallback(mainEditor, null);
    };
  }, [mainEditor, openPeekTargetId, onOpenMedia]);

  // テーブルの拡大表示。開いた時点の中身のスナップショットをモーダルに出す。
  // 見出しクリックの並べ替えは実テーブルに反映し（列ハンドルメニューと同じ操作の
  // 別入口）、並べ替え後のスナップショットを読み直す — ビューは常に実表の鏡
  const [tableExpandData, setTableExpandData] = useState<TableExpandData | null>(null);
  const [tableExpandSort, setTableExpandSort] = useState<SortState>(null);
  const tableExpandBlockIdRef = useRef<string | null>(null);
  // 本文の表 → データ表。表の中身を CSV の素材として登録し、ブロックをその素材を参照する
  // データ表に置き換える。行が多い表（貼り付け由来など）を、取り込み直さずに軽くする。
  // すでに素材につながっていて中身も同じなら、その素材をそのまま使う（往復で増やさない）。
  // 素材が正なので、登録が済むまでブロックは触らない（失敗したら表はそのまま残る）
  const handleTableToDataTable = useCallback(
    (blockId: string) => {
      const editor = editorRef.current;
      const block = editor?.getBlock?.(blockId);
      const parsed = noteTableToRows(block);
      if (!editor || !block || !parsed || parsed.headers.length === 0 || !uploadAsset) return;
      const caption =
        tableMetaStore.getCaption(blockId) ||
        computeTableDisplayNames(editor.document ?? [], tableMetaStore.getCaption).get(blockId) ||
        "";
      // 取り込んだ表や、データ表から本文に戻した表は、まだ元の素材につながっている
      const linked = tableMetaStore.getSource(blockId);
      void (async () => {
        try {
          // 中身が元の素材のままなら、素材は作り直さない。往復のたびに同じ内容の
          // CSV が積み上がるのを防ぐ。セルを直していたら中身が違うので新しく作る
          let source: TableSource | null = null;
          if (linked?.fileId) {
            try {
              if (sameTableContent(await loadDataTable(linked), parsed)) source = linked;
            } catch {
              // 素材が読めない（消された・壊れた）なら作り直す
            }
          }
          if (!source) {
            const fileName = csvFileNameFor(caption, "table");
            const csv = rowsToCsv(parsed.headers, parsed.rows);
            const { fileId } = await uploadAsset(new File([csv], fileName, { type: "text/csv" }));
            primeAssetText(fileId, csv);
            source = buildTableSource({
              fileName,
              fileId,
              options: {
                headerRow: 1,
                endRow: parsed.rows.length + 1,
                delimiter: "comma",
                collapseConsecutive: false,
              },
              parsed: { headers: parsed.headers, rows: parsed.rows, headerLines: [], footerLines: [] },
            });
          }
          // 登録を待つ間にノートを切り替えていることがあるので、差し替え先は今生きているエディタ
          const live = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current) ?? editorRef.current;
          const current = live?.getBlock?.(blockId);
          if (!live || !current || current.type !== "table") return;
          removeBlockMetadata([blockId]);
          tableMetaStore.setCaption(blockId, "");
          tableMetaStore.setSource(blockId, undefined);
          live.replaceBlocks(
            [current],
            [{ type: "dataTable", props: { source: serializeDataTableSource(source), caption } }],
          );
          markDirtyRef.current();
          setTimeout(() => saveNowRef.current?.(), 0);
        } catch (err) {
          console.warn("表の素材化に失敗:", err);
        }
      })();
    },
    [uploadAsset, tableMetaStore, removeBlockMetadata],
  );
  useEffect(() => {
    setTableToDataTableFn(handleTableToDataTable);
    return () => setTableToDataTableFn(null);
  }, [handleTableToDataTable]);

  // データ表 → 本文の表（逆向き）。素材の行を本文に書き戻す。キャプションと素材への参照
  // （tableMeta.source。再取り込みの入口）は引き継ぐので、往復しても何も失われない。
  // 素材は消さない。上限（本文の表の上限と同じ）を超える表は戻さない — フリーズの再現になる
  const handleDataTableToNoteTable = useCallback(
    (blockId: string) => {
      const editor = editorRef.current;
      const block = editor?.getBlock?.(blockId);
      if (!editor || !block || block.type !== "dataTable") return;
      const source = parseDataTableSource(block.props?.source);
      if (!source) return;
      const caption = String(block.props?.caption ?? "");
      void (async () => {
        try {
          const data = await loadDataTable(source);
          if (data.rows.length > DOC_TABLE_HARD_MAX_ROWS) return;
          const spec = toTableBlock({ headers: data.headers, rows: data.rows, headerLines: [], footerLines: [] });
          if (!spec) return;
          const live = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current) ?? editorRef.current;
          const current = live?.getBlock?.(blockId);
          if (!live || !current || current.type !== "dataTable") return;
          const { insertedBlocks } = live.replaceBlocks([current], [spec]);
          const newId = insertedBlocks?.[0]?.id;
          if (newId) {
            if (caption) tableMetaStore.setCaption(newId, caption);
            tableMetaStore.setSource(newId, source);
          }
          markDirtyRef.current();
          setTimeout(() => saveNowRef.current?.(), 0);
        } catch (err) {
          console.warn("データ表を本文の表に戻せませんでした:", err);
        }
      })();
    },
    [tableMetaStore],
  );
  useEffect(() => {
    setDataTableToNoteTableFn(handleDataTableToNoteTable);
    return () => setDataTableToNoteTableFn(null);
  }, [handleDataTableToNoteTable]);

  // データ表 → 計算列込みで新しい素材に書き出す。元の素材を派生元（derivedFromAssets）に
  // 持たせるので、素材の系譜が辿れる。ブロックは変えない（元の素材を見せたまま）
  const handleDataTableExport = useCallback(
    async ({ source, caption, headers, rows }: ExportPayload): Promise<string | null> => {
      if (!uploadAsset) return null;
      const fileName = csvFileNameFor(caption, "data-table");
      const csv = rowsToCsv(headers, rows);
      try {
        const { fileId, entry } = await uploadAsset(
          new File([csv], fileName, { type: "text/csv" }),
          source.fileId ? { derivedFromAssets: [source.fileId] } : undefined,
        );
        primeAssetText(fileId, csv);
        return entry?.name ?? fileName;
      } catch (err) {
        console.warn("データ表の書き出しに失敗:", err);
        return null;
      }
    },
    [uploadAsset],
  );
  const dataTableExportRef = useRef(handleDataTableExport);
  dataTableExportRef.current = handleDataTableExport;

  const handleTableExpand = useCallback((blockId: string, displayName: string) => {
    const editor = editorRef.current;
    const data = readTableData(editor?.getBlock?.(blockId));
    if (!data) return;
    tableExpandBlockIdRef.current = blockId;
    setTableExpandSort(null);
    setTableExpandData({ name: displayName, ...data });
  }, []);
  const handleTableExpandSort = useCallback((col: number, dir: "asc" | "desc") => {
    const blockId = tableExpandBlockIdRef.current;
    const editor = editorRef.current;
    if (!blockId || !editor) return;
    sortTableBlock(editor, blockId, col, dir);
    const data = readTableData(editor.getBlock?.(blockId));
    if (data) setTableExpandData((prev) => (prev ? { ...prev, ...data } : prev));
    setTableExpandSort({ col, dir });
  }, []);

  // データ素材ピッカーで「ファイルからアップロード」を選んだとき。
  // まだ素材にしないのは、ダイアログをキャンセルしたファイルまで溜めないため
  // （取り込みを確定した時点で登録する）。
  const handleDataImportFilePicked = useCallback(async (file: File) => {
    try {
      const text = await readDataFileText(file);
      setDataImportFile({ fileName: file.name, text, file });
    } catch {
      alert(tStatic("dataImport.readError"));
    }
  }, []);

  // 引用ピッカーで選択された claim / Insight ノートをエディタに挿入
  // MVP: 各ノートのタイトルを青色テキストの paragraph として並べる
  // （PR3 の Citation block が乗ったら専用ブロックに差し替える前提）
  //
  // 挿入と同時に knowledge レイヤの reference リンクを張る（@mention の note 分岐と同じ）。
  // これにより buildNoteGraph が page.knowledgeLinks を拾い、右パネルの Graph タブに
  // 「現ノート → 引用先 claim/Insight」のエッジとして描画される。
  const handleCitePickerConfirm = useCallback((entries: NoteIndexEntry[]) => {
    const editor = pickerEditorRef.current ?? editorRef.current;
    if (!editor || entries.length === 0) return;

    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) return;

    const newBlocks = entries.map((entry) => ({
      type: "paragraph" as const,
      content: [
        {
          type: "text" as const,
          text: `@${entry.title || "(untitled)"}`,
          styles: { textColor: "blue" },
        },
      ],
    }));
    const inserted = editor.insertBlocks(newBlocks, currentBlock, "after");

    // 挿入された各ブロックに reference リンクを張る（inserted[i] ↔ entries[i] で対応）。
    const insertedArr = Array.isArray(inserted) ? inserted : [];
    entries.forEach((entry, i) => {
      const blockId = insertedArr[i]?.id;
      if (!blockId) return;
      linkStore.addLink({
        sourceBlockId: blockId,
        targetBlockId: "",
        targetNoteId: entry.noteId,
        type: "reference",
        createdBy: "human",
      });
    });
    // linkStore.links の変更は自動保存トリガー（prevLinksRef 比較）で拾われるため
    // 明示的な markDirty は不要。

    // 現在のブロックが空（スラッシュだけ）なら削除
    const content = currentBlock.content;
    if (
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
    ) {
      removeBlockMetadata([currentBlock.id]);
      editor.removeBlocks([currentBlock]);
    }
  }, [removeBlockMetadata, linkStore]);

  // スラッシュメニューアイテム。一覧は blocks/slash-items にまとめてあり、SidePeek も
  // 同じ common を使う。新しい項目はそちらに足す（メインにしか出ない漏れを防ぐため）
  const mainOnlySlashItems = useMemo(() => getMainEditorOnlySlashMenuItems(), []);
  // 知見・洞察の引用は、AI が使えるか引用できる既存ページがあるときだけ出す（citeKindsToShow）。
  // noteIndex が変わるたびに一覧を作り直さないよう、種類の組み合わせ（文字列）で memo する
  const citeKindsKey = citeKindsToShow(noteIndex, !!aiAvailable && !!agentConfigured).join(",");
  const commonSlashItems = useMemo(
    () => getCommonSlashMenuItems({
      includeCite: true,
      citeKinds: citeKindsKey ? (citeKindsKey.split(",") as CitePickerKind[]) : [],
    }),
    [citeKindsKey],
  );
  // noteLinks（グラフ・来歴に出す派生関係）の書き込み口。@ メニュー（表の外・表の行）と
  // 「新しいノート」が共通で使う。何を足すか（同じノートへの線は 1 本）は
  // block-link/mention-insert.ts が SidePeek と共通で決め、ここは noteLinksRef を置き換えるだけ
  const updateNoteLinks: UpdateNoteLinks = useCallback((update) => {
    noteLinksRef.current = update(noteLinksRef.current);
  }, []);
  // 音声ノートのブロックの「メモを取る」から使うノート操作。メインエディタが開いているあいだだけ登録する
  const titleForMeetingRef = useRef(title);
  titleForMeetingRef.current = title;
  useEffect(() => {
    setMeetingNoteActions({
      isMainEditor: (editor) => !!editor && editor === editorRef.current,
      createLinkedNote: async (title) => (onCreateLinkedNote ? onCreateLinkedNote(title) : null),
      openInSidePeek: (noteId) => setSidePeekNoteId(noteId),
      linkDerived: (noteId, sourceBlockId) =>
        updateNoteLinks((links) => withDerivedFromLink(links, noteId, sourceBlockId)),
      loadNoteText: async (noteId) => {
        try {
          return extractPlainTextFromDoc(await getActiveProvider().loadFile(noteId));
        } catch {
          return null;
        }
      },
      currentNote: () => (fileId ? { id: fileId, title: titleForMeetingRef.current } : null),
      appendToNote: async (noteId, blocks, links = []) => {
        if (isTrashed?.(noteId)) return false;
        // サイドピークで開いていれば、その画面に足す（ファイルに書くとピークの自動保存で上書きされる）
        const open = getOpenNoteEditor(noteId);
        if (open && open.isReadOnly?.()) return false; // 新しい版のページ（読むだけ）には足さない
        if (open) {
          const ed = open.getEditor();
          const doc: any[] = ed.document ?? [];
          if (doc.length > 0) ed.insertBlocks(blocks, doc[doc.length - 1], "after");
          else ed.replaceBlocks?.(doc, blocks);
          for (const l of links) {
            open.addLink({ sourceBlockId: l.sourceBlockId, targetBlockId: "", targetNoteId: l.targetNoteId, type: "reference", createdBy: "human" });
          }
          return true;
        }
        // 開いていなければ、ファイルを読み・足し・保存する（保存後の索引とキャッシュの更新はピークの保存と同じ口）
        let doc: GraphiumDocument;
        try {
          doc = await getActiveProvider().loadFile(noteId);
        } catch {
          return false;
        }
        // 新しい版のアプリが保存したページには足さない（ゴミ箱と同じく false）
        if (isNewerDocumentVersion(doc)) return false;
        const page = doc.pages?.[0];
        if (!page) return false;
        page.blocks = [...(page.blocks ?? []), ...blocks];
        page.knowledgeLinks = [
          ...(page.knowledgeLinks ?? []),
          ...links.map((l) => ({
            id: newId(),
            sourceBlockId: l.sourceBlockId,
            targetBlockId: "",
            targetNoteId: l.targetNoteId,
            type: "reference" as const,
            layer: "knowledge" as const,
            createdBy: "human" as const,
          })),
        ];
        doc.modifiedAt = new Date().toISOString();
        await saveNoteDoc({ noteId, doc, onSaved: handlePeekSaved });
        return true;
      },
    });
    return () => setMeetingNoteActions(null);
  }, [onCreateLinkedNote, updateNoteLinks, fileId, isTrashed, handlePeekSaved]);

  // 「新しいノート」（名前を付けて新規ノートを作成し、ここにリンク）。組み立ては
  // block-link/new-note-slash-item.ts で SidePeek と共通。メインが渡すのは記録先
  // （このエディタの linkStore と noteLinks の書き込み口）だけ。作れないときは出さない
  const newNoteSlashItem: SlashMenuItem | null = useMemo(
    () =>
      onCreateLinkedNote
        ? buildNewNoteSlashItem({
            promptNoteName,
            createNote: (title) => onCreateLinkedNote(title),
            getEditor: () => editorRef.current,
            addLink: linkStore.addLink,
            updateNoteLinks,
          })
        : null,
    [onCreateLinkedNote, promptNoteName, linkStore, updateNoteLinks],
  );

  // ── URL ペースト検知 ──
  const [pastedUrl, setPastedUrl] = useState<{ url: string; position: { x: number; y: number; top?: number }; blockId: string } | null>(null);
  // ── 右パネルの受信箱 → ノートの本文 ──
  // 取り込み（Inbox → 素材・メモ）と本文への挿入を 1 操作で行う。入れる場所は押した時点で
  // 決める（取り込みを待つ間にカーソルが動いても、押したときの場所に入れる）。
  // target を渡すのはドラッグで落としたとき（落とした位置）。無ければカーソルの位置
  const [inboxBusyNames, setInboxBusyNames] = useState<ReadonlySet<string>>(() => new Set());
  const mobileInboxRef = useRef(mobileInbox);
  mobileInboxRef.current = mobileInbox;
  const inboxInsertCtxRef = useRef({ fileId, title, onRecordMemoUsage });
  inboxInsertCtxRef.current = { fileId, title, onRecordMemoUsage };
  const insertFromInbox = useCallback(async (refs: CaptureRef[], target?: InboxInsertTarget | null) => {
    const inbox = mobileInboxRef.current;
    const editor = editorRef.current;
    if (!inbox || !editor || refs.length === 0) return;
    const where = target ?? cursorInsertTarget(editor);
    const names = refs.map((r) => r.name);
    setInboxBusyNames((prev) => new Set([...prev, ...names]));
    try {
      const items: InboxInsertable[] = await inbox.importRefs(refs);
      // 取り込みを待つ間に別のノートへ切り替わっていたら、本文には入れない
      // （取り込み自体は済んでいるので、素材・メモとして残る）
      const ed = editorRef.current;
      if (!ed || ed !== editor) return;
      const { memoIds } = insertInboxItems(ed, items, where, memoQuoteStore);
      const ctx = inboxInsertCtxRef.current;
      if (ctx.fileId) {
        for (const id of memoIds) ctx.onRecordMemoUsage?.(id, ctx.fileId, ctx.title);
      }
    } finally {
      setInboxBusyNames((prev) => {
        const next = new Set(prev);
        for (const n of names) next.delete(n);
        return next;
      });
    }
  }, [memoQuoteStore]);
  const insertFromInboxRef = useRef(insertFromInbox);
  insertFromInboxRef.current = insertFromInbox;

  // いま本文に付いている copy / paste / drop のリスナー（付けた要素ごと）。
  // handleEditorReady はストアが変わるたびに呼ばれ、本文の DOM ができる前にも来る。
  // DOM 待ち（rAF）の回が後から重なって付くと、同じ貼り付けを古いクロージャの
  // リスナーまで処理し、@リンクやブロック間リンクが貼るたびに重複して記録される
  // （実測で paste が 3 本・drop が 10 本付いていた）。付け替えは必ずここを外してから
  const clipboardListenersRef = useRef<{
    el: HTMLElement;
    copy: (e: ClipboardEvent) => void;
    paste: (e: ClipboardEvent) => void;
    drop: (e: DragEvent) => void;
  } | null>(null);
  // 付け替えの回。後から来た handleEditorReady が引き継いだら、前の回の DOM 待ちは何もしない
  const clipboardAttachGenerationRef = useRef(0);

  // スラッシュメニューからの URL ピッカーモーダル用状態
  const [urlSlashPickerOpen, setUrlSlashPickerOpen] = useState(false);

  // URL 素材の登録完了後に保存を予約するための ref。
  // 登録がオートセーブ（3秒）より後に完了すると、syncUsedIn を再実行する保存
  // イベントが来ず usedIn が空のまま = グラフに URL ノードが出ない。
  // useAutoSave はこの位置より後で宣言されるため ref 経由で参照する。
  // saveNow（即時保存）ではなく markDirty を使う: fetchUrlMetadata は最大 5 秒
  // かかり、その間にノートを切り替えていることがある。アンマウント後の markDirty /
  // saveNow は useAutoSave が無視する（未保存はアンマウント時に書き出し済みで、外された
  // エディタから後で書くと開き直した同じノートの編集を上書きしうる）。保存先はエディタを
  // 開いた時点で固定しているので、切り替え先のノートへ書くことはない（saveTargetRef）。
  const markDirtyRef = useRef<() => void>(() => {});
  // 取り込みのような「まとまった量が一度に入る」編集は、3 秒の自動保存待ちに
  // 賭けずその場で保存する（待っている間にノートを閉じたり切り替えたりしても失わない）。
  // markDirtyRef と同じく useAutoSave がこの位置より後で宣言されるため ref 経由。
  const saveNowRef = useRef<(() => void) | null>(null);

  // ペースト → ブックマーク選択: モーダルなしで直接挿入 + 裏でアセット登録。
  // 登録後は保存を予約して syncUsedIn を走らせる（オートセーブが先に完了して
  // いた場合、次の編集まで usedIn が埋まらずグラフに出ないのを防ぐ）。
  const handleInsertBookmarkDirect = useCallback((url: string, blockId: string, display?: "large") => {
    setPastedUrl(null);
    const editor = editorRef.current;
    if (!editor) return;
    insertBookmarkBlockFromPaste(editor, url, blockId, removeBlockMetadata, display);
    registerUrlAsset(url, [], onAddUrlBookmark, () => markDirtyRef.current());
  }, [onAddUrlBookmark, removeBlockMetadata]);

  // ペースト → リンク選択: テキストはインラインリンクのまま + 裏でアセット登録。
  // 登録しないと media index に URL エントリが無く、保存時の syncUsedIn が
  // usedIn を埋められないため、アセットグラフ・近傍グラフに URL が現れない。
  const handleInsertLinkDirect = useCallback((url: string, blockId: string) => {
    setPastedUrl(null);
    retroLinkifyPastedUrl(editorRef.current, url, blockId);
    registerUrlAsset(url, [], onAddUrlBookmark, () => markDirtyRef.current());
  }, [onAddUrlBookmark]);

  // 素材ピーク（未登録 URL の transient エントリ）からの「素材に登録」。
  // AI チャットの挿入や手打ちで本文に入ったリンクを、精査後に後追いで素材化する動線。
  // 貼付メニューと同じ流儀で usedIn は空 + 保存予約し、syncUsedIn に埋めさせる。
  // 登録完了時にピークが同じエントリのまま開いていれば実エントリへ差し替える
  // （登録ボタンが消え、Full view 昇格が解禁される）。
  const handleRegisterUrlFromPeek = useCallback((peekEntry: MediaIndexEntry) => {
    const url = peekEntry.url;
    if (peekEntry.type !== "url" || !url) return;
    registerUrlAsset(url, [], (newEntry) => {
      onAddUrlBookmark?.(newEntry);
      setMaterialSidePeekEntry((cur) => (cur && cur.fileId === peekEntry.fileId ? newEntry : cur));
    }, () => markDirtyRef.current());
  }, [onAddUrlBookmark]);

  // 素材ピークが「未登録 URL の transient エントリ」か（登録ボタンの表示判定）。
  // fileId でなく URL の一致で判定する: ピークを開いたまま裏で同じ URL が登録された
  // 場合（貼付メニュー等との競合）もボタンが正しく消えるようにするため。
  const materialPeekUrlUnregistered =
    materialSidePeekEntry?.type === "url" &&
    !!materialSidePeekEntry.url &&
    !mediaIndex?.media.some(
      (m) => m.type === "url" && m.url === materialSidePeekEntry.url,
    );

  // ノートから開いた素材ピークの名前変更。登録済みの素材だけ（未登録 URL の仮エントリは
  // 索引に行が無く、変えても保存先が無い）。ピークのエントリは開いた時点の写しなので、
  // 変えた名前をその場で写しにも入れて見出しを揃える。
  const materialPeekRegistered =
    !!materialSidePeekEntry &&
    !!mediaIndex?.media.some((m) => m.fileId === materialSidePeekEntry.fileId);
  const handleRenameFromMaterialPeek = useMemo(
    () =>
      onRenameMedia && materialPeekRegistered
        ? async (entry: MediaIndexEntry, newName: string) => {
            await onRenameMedia(entry, newName);
            setMaterialSidePeekEntry((prev) =>
              prev && prev.fileId === entry.fileId ? { ...prev, name: newName } : prev,
            );
          }
        : undefined,
    [onRenameMedia, materialPeekRegistered],
  );

  // スラッシュメニューのピッカーから選択 → bookmark ブロック挿入
  // ピッカーを開いたエディタ（main / SidePeek）に挿入する。
  const handleUrlSlashPickerSelect = useCallback((entry: MediaIndexEntry, displayMode: AssetDisplayMode) => {
    const editor = pickerEditorRef.current ?? editorRef.current;
    if (!editor) return;
    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) return;

    if (displayMode === "link") {
      // URL は埋め込みカード（bookmark）ではなくインラインのハイパーリンクとして挿入する。
      insertInlineAtSlash(editor, currentBlock, [
        { type: "link", href: entry.url, content: [{ type: "text", text: entry.name, styles: {} }] },
        { type: "text", text: " ", styles: {} },
      ]);
      setUrlSlashPickerOpen(false);
      return;
    }

    editor.insertBlocks(
      [{
        type: "bookmark",
        props: {
          url: entry.url,
          title: entry.name,
          description: entry.urlMeta?.description ?? "",
          // og:image の remote URL はブロックに持たせない（描画のたびに配信元へ
          // GET が飛ぶ）。カードの画像はローカルキャッシュから引く
          ogImage: "",
          domain: entry.urlMeta?.domain ?? extractDomain(entry.url),
        },
      }],
      currentBlock,
      "after",
    );
    // 空のスラッシュブロックを削除
    if (isSlashOnlyBlock(currentBlock)) {
      removeBlockMetadata([currentBlock.id]);
      editor.removeBlocks([currentBlock]);
    }
    setUrlSlashPickerOpen(false);
  }, [removeBlockMetadata, isSlashOnlyBlock, insertInlineAtSlash]);

  // ラベル自動設定のコールバック
  const labelAutoRef = useRef<(() => void) | null>(null);

  // エディタ参照を保持
  const handleEditorReady = useCallback((editor: any) => {
    editorRef.current = editor;
    setMainEditor(editor);
    onEditorRef?.(editor);
    // 開いただけで書き込まない: 基準の本文を、エディタが読み込んだ直後のものに差し替える
    settleOpenedBaselineRef.current();
    // mention-live: 初期データの復元がエディタ実体より先に終わっていた場合はここで拾う
    // （上の初期データの復元 effect の時点ではエディタがまだ無く flushPending を呼べなかった）
    if (initializedRef.current) {
      mentionRenameQueueRef.current.flushPending(applyQueuedMentionRenameRef.current);
    }
    // ラベル自動設定をセットアップ
    labelAutoRef.current = setupLabelAutoAssign(editor, labelStore, linkStore);

    // 前回のリスナーは、下の attachClipboardListeners が付け替えるときに外す

    // copy: 選択範囲の labels / links をクリップボードに載せて運ぶ（Phase 3）。
    //
    // Chrome は text/plain / text/html / image/* 以外のカスタム MIME を
    // OS clipboard に書き出す際に捨てるため、
    //   1. ブラウザ内のみで完結する場合に備えて application/x-graphium-clipboard にも setData
    //   2. OS clipboard 経由でも生存させるため text/html の先頭に
    //      HTML コメントとして base64 ペイロードを埋め込む
    // capture phase だけだと ProseMirror が後から text/html を上書きしてしまうので、
    // bubble phase の最後でもう一度 embed する（同リスナーを 2 回登録）。
    const copyListener = (e: ClipboardEvent) => {
      try {
        let blockIds: string[] = [];
        const selection = editor.getSelection?.();
        const selectedBlocks = selection?.blocks;
        if (selectedBlocks && selectedBlocks.length > 0) {
          blockIds = flattenBlockIds(selectedBlocks);
        } else {
          // フォールバック: カーソル位置のブロック 1 つ（部分テキスト選択など、
          // selection.blocks が取れないケース）
          const cursorBlock = editor.getTextCursorPosition?.()?.block;
          if (cursorBlock?.id) blockIds = [cursorBlock.id];
        }
        if (blockIds.length === 0) return;
        const payload = buildClipboardPayload({
          blockIds,
          getLabel: (id) => labelStore.getLabel(id),
          getAttributes: (id) => labelStore.getAttributes(id),
          allLinks: linkStore.getAllLinks(),
          // @リンクは、コピーした中身に @ラベル があるものだけ（表の 1 行の中ならその行の分だけ）運ぶ（SidePeek と共通）
          ...mentionCopyContext(editor, (target) => mentionLabelOfRef.current(target)),
          // 計算と書き戻し先の表を一緒にコピーしたら、貼った先で書き戻し先を貼り替えるため id を運ぶ
          carriesBlockIds: hasCalcTargetWithin(editor, blockIds),
          getType: (id) => editor.getBlock?.(id)?.type,
        });
        if (!payload) return;
        e.clipboardData?.setData(GRAPHIUM_CLIPBOARD_MIME, JSON.stringify(payload));
        const existingHtml = e.clipboardData?.getData("text/html") ?? "";
        e.clipboardData?.setData("text/html", embedPayloadInHtml(payload, existingHtml));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("[Graphium copy] error", err);
      }
    };

    // URL 単体ペーストならブックマーク選択メニューを出す（段落・リスト項目共通）。
    // 位置はメニュー表示直前に計算する。paste イベント同期時の selection rect は
    // ProseMirror の挿入処理と競合して (0,0) や剥離した rect を返すことがあり、
    // メニューが画面左上に張り付く。挿入完了後なら caret 位置が安定して取れる。
    const maybeShowUrlPasteMenu = (rawText: string | undefined, blockId: string) => {
      const text = rawText?.trim();
      if (!text || !isHttpUrl(text)) return;
      setTimeout(() => {
        setPastedUrl({ url: text, position: computeUrlPasteMenuPosition(editor, blockId), blockId });
      }, 100);
    };

    // 単一トークンの Graphium のリンク（…#note/<id>・#knowledge/…・#assets/…）を @リンク
    // に変換する。処理した場合 true を返す（呼び出し元で return する）。変換と記録
    // （reference リンク・noteLinks の派生関係・引用素材・二重登録ガード）は SidePeek と共通の
    // mention-insert.ts。insertInlineContent の onChange で自動 markDirty される
    const tryConvertNoteLinkPaste = (e: ClipboardEvent, pastedText: string): boolean =>
      convertNoteLinkPaste(e, pastedText, {
        editor,
        getEditor: () => editorRef.current,
        resolveTitle: (noteId) => resolveNoteLinkTitleRef.current(noteId),
        resolveAsset: (fileId) => resolveAssetLinkRef.current(fileId),
        citeAsset: (fileId) => {
          if (!citedAssetFileIdsRef.current.includes(fileId)) {
            citedAssetFileIdsRef.current = [...citedAssetFileIdsRef.current, fileId];
          }
        },
        addLink: linkStore.addLink,
        updateNoteLinks,
        isKnowledge: (id) => isKnowledgeTargetRef.current(id),
      });

    // paste: Graphium ペイロードを最優先で処理し、なければ既存の URL 検知に流す
    const pasteListener = (e: ClipboardEvent) => {
      // 表の貼り付け（Excel / スプレッドシート / HTML の表）。行が多いものは本文の表に
      // せず、ファイルのドロップと同じ取り込みダイアログへ回す（既定はデータ表）。
      // 本文の表にすると固まる量を、貼り付け経路からも入れないため。小さな表は
      // 従来どおり BlockNote が本文の表にする
      const pastedTable = detectPastedTable({
        text: e.clipboardData?.getData("text/plain"),
        html: e.clipboardData?.getData("text/html"),
      });
      if (pastedTable && pastedTable.rows - 1 > DOC_TABLE_DEFAULT_MAX_ROWS) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const fileName = `${tStatic("dataImport.pastedTableFileName")}.tsv`;
        const file = new File([pastedTable.tsv], fileName, { type: "text/tab-separated-values" });
        pickerEditorRef.current = editor;
        setDataImportFile({ fileName, text: pastedTable.tsv, file });
        return;
      }
      // 空のリスト系ブロック（checkListItem / bulletListItem / numberedListItem）に
      // テキストを paste すると BlockNote (prosemirror) がブロック自体を paragraph に
      // 置換してしまう。ユーザー視点では「リスト項目が消える」現象。
      // 該当ケースのみ介入し、ブロック型を保ったまま編集 API でテキストを差し込む。
      const cursorBlock = editor.getTextCursorPosition?.()?.block;
      const listBlockTypes = new Set(["checkListItem", "bulletListItem", "numberedListItem"]);
      if (
        cursorBlock &&
        listBlockTypes.has(cursorBlock.type) &&
        Array.isArray(cursorBlock.content) &&
        cursorBlock.content.length === 0 &&
        e.clipboardData
      ) {
        const graphiumRaw = e.clipboardData.getData(GRAPHIUM_CLIPBOARD_MIME);
        const htmlForPayload = e.clipboardData.getData("text/html");
        const graphiumPayload =
          parseClipboardPayload(graphiumRaw) ?? extractPayloadFromHtml(htmlForPayload);
        // @リンクだけのペイロード（段落の文字のコピー）はブロックの構造を運ばないので救済する
        const hasGraphiumPayload = !!graphiumPayload && carriesBlockStructure(graphiumPayload);
        const plain = e.clipboardData.getData("text/plain");
        // Graphium ペイロード（複数ブロック想定）はブロック置換でも構造が保たれるためスルー。
        // ここではプレーンテキスト相当の paste のみ救済する。
        if (!hasGraphiumPayload && plain) {
          // 末尾の改行はクリップボードに含まれる「行末コピー」由来で、ブロック内に
          // 持ち込むと BlockNote が hard break を増やすため除去する。
          const cleaned = plain.replace(/\r?\n+$/g, "");
          // 単一トークンのノートリンクは他ブロックと同様にメンション変換する
          const token = cleaned.trim();
          if (token && !/\s/.test(token) && tryConvertNoteLinkPaste(e, token)) return;
          // 共有エントリの引用リンク（#shared/<id>）も同様にカード変換する
          if (
            token &&
            !/\s/.test(token) &&
            tryConvertSharedCitationPaste(e, token, () => editorRef.current)
          )
            return;
          // ProseMirror / BlockNote の paste handler も同じ DOM に付いており、
          // preventDefault だけだと続けて走ってブロックを改行追加 + paragraph 置換してしまう。
          // capture phase で完全に乗っ取るため stopImmediatePropagation も呼ぶ。
          // 複数行で HTML にリストなどの構造があれば BlockNote の貼り付けに任せる
          if (hasStructuredHtml(plain, htmlForPayload)) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          // 複数行（別のページの箇条書きなど）は Markdown として読み、ブロックに分けて入れる
          if (pasteMultilineIntoEmptyListItem(editor, cursorBlock, plain)) return;
          // URL 単体はネイティブ paste（GFM autolink）と同じくリンクとして挿入する
          // （プレーンテキストだと usedIn スキャンの検出対象にならずグラフに出ない）
          editor.updateBlock(cursorBlock, { content: buildPastedTextContent(cleaned) });
          // URL 単体ならリスト項目でもブックマーク選択メニューを出す
          maybeShowUrlPasteMenu(cleaned, cursorBlock.id);
          return;
        }
      }
      // 全コピペ共通: 挿入後にインライン entityId を再発番する後処理（Phase E, 2026-04-30）
      // 同 entityId 共有は意図しない場合が多いので、コピー範囲内では一貫した
      // 新 ID に置き換える（旧 ID 同一なら新 ID も同一になる remap）。
      // 詳細: features/inline-label/regen-on-paste.ts
      const beforeIdsForRegen = new Set(flattenBlockIds(editor.document));
      const scheduleEntityRegen = () => {
        setTimeout(() => {
          const afterIds = flattenBlockIds(editor.document);
          const newIds = new Set(afterIds.filter((id) => !beforeIdsForRegen.has(id)));
          if (newIds.size === 0) return;
          // 表の行の identity も同じ理由で、元の表と重なる分だけ振り直す（元の表の行を守る）
          remintPastedRowIdentities(editor, newIds);
          regenInlineEntitiesInBlocks(editor, newIds);
        }, 0);
      };

      // 1) ブラウザ内コピペ（同タブ）はカスタム MIME がそのまま生きる
      // 2) OS clipboard 経由でも text/html の HTML コメントから取り出す
      const graphiumRaw = e.clipboardData?.getData(GRAPHIUM_CLIPBOARD_MIME);
      const htmlData = e.clipboardData?.getData("text/html");
      const payload =
        parseClipboardPayload(graphiumRaw) ?? extractPayloadFromHtml(htmlData);
      if (payload) {
        const beforeIds = new Set(flattenBlockIds(editor.document));
        // BlockNote のネイティブパースを動かしてから、追加されたブロック ID を確定させる
        setTimeout(() => {
          const afterIds = flattenBlockIds(editor.document);
          const newIds = afterIds.filter((id) => !beforeIds.has(id));
          // @リンクを行に紐づける前に、複製した表の行の identity を振り直しておく
          const rowRemap = remintPastedRowIdentities(editor, newIds);
          const idMap = computeIdMap(payload.blockIds, newIds, {
            old: payload.blockTypes,
            new: newIds.map((id) => editor.getBlock?.(id)?.type),
          });
          if (idMap.size > 0) {
            applyClipboardPayload(idMap, payload, {
              setLabel: (blockId, label) => labelStore.setLabel(blockId, label),
              setAttributes: (blockId, attrs) => labelStore.setAttributes(blockId, attrs),
              addLink: (params) => linkStore.addLink(params),
            });
            // 一緒に貼った表を指すよう、計算ブロックの書き戻し先を貼り替える
            remapCalcTargetsInEditor(editor, idMap);
          }
          // @リンク（ノート・素材行き）は、貼った先に入ったメンションの分だけ記録し直す。
          // 文中に貼った（ブロックが増えない）ときも運ぶ（SidePeek と共通。mention-paste.ts）
          applyPastedMentionLinks(editor, payload, idMap, {
            addLink: linkStore.addLink,
            getAllLinks: () => linkStore.getAllLinks(),
            labelOfTarget: (target) => mentionLabelOfRef.current(target),
            citeAsset: (fileId) => {
              if (!citedAssetFileIdsRef.current.includes(fileId)) {
                citedAssetFileIdsRef.current = [...citedAssetFileIdsRef.current, fileId];
              }
            },
            updateNoteLinks,
            isKnowledge: (id) => isKnowledgeTargetRef.current(id),
          }, rowRemap);
        }, 0);
        scheduleEntityRegen();
        return;
      }

      // Graphium ペイロード以外でも entity 再発番は走らせる（プレーン Markdown / HTML 等）
      scheduleEntityRegen();
      // 貼り付けで入った外部 URL の画像を素材へ取り込むのは、ここではなく
      // handleContentChange の useRemoteImageImport（blocks/remote-content）。
      // 貼り付けだけを見張ると、ドロップ・Markdown 取り込み・AI の挿入・
      // FilePanel の Embed タブを取りこぼすため、変更ハンドラ 1 箇所に集約してある。

      // Graphium ノートのリンク（…#note/<id>）を単体で貼った場合は、生 URL では
      // なく @タイトル のメンションに変換する（`@` で参照するのと同じ扱い）。
      // 長文中に URL が混ざっているケースは誤爆を避けるため、貼り付けが URL 単体
      // （空白を含まない）のときだけ変換する。
      const pastedText = e.clipboardData?.getData("text/plain")?.trim();
      if (pastedText && !/\s/.test(pastedText)) {
        if (tryConvertNoteLinkPaste(e, pastedText)) return;
        // 共有エントリの引用リンク（#shared/<id>）単体 → 引用カードに変換
        if (tryConvertSharedCitationPaste(e, pastedText, () => editorRef.current)) return;
      }

      // 既存: URL のみのペーストならブックマーク選択メニューを出す
      const currentBlock = editor.getTextCursorPosition()?.block;
      if (!currentBlock) return;
      maybeShowUrlPasteMenu(e.clipboardData?.getData("text/plain"), currentBlock.id);
    };

    // .csv / .txt / .dat のドロップは取り込みダイアログに回す。
    // 何もしないと BlockNote が汎用の file ブロック（添付）として貼り付けてしまい、
    // 中身が表にならないまま埋まる。それ以外のファイルは BlockNote に任せる。
    const dropListener = (e: DragEvent) => {
      // 右パネルの受信箱から引いてきたもの: 落とした位置に、取り込んで入れる。
      // 運ばれてくるのは Inbox のファイル名だけ。いま受信箱に並んでいるものとの
      // 突き合わせで実体を引く（並んでいない名前は無視する）
      if (e.dataTransfer?.types?.includes(INBOX_DRAG_MIME)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const names = new Set(readInboxDragNames(e.dataTransfer.getData(INBOX_DRAG_MIME)));
        // 引いた順（撮った順）を保つため、運ばれてきた名前の順で並べる
        const byName = new Map((mobileInboxRef.current?.items ?? []).map((r) => [r.name, r]));
        const refs = [...names].map((n) => byName.get(n)).filter((r): r is CaptureRef => !!r);
        if (refs.length === 0) return;
        const target = dropInsertTarget(editor.domElement, e.clientX, e.clientY);
        // ここで drop を止めるので、落とす位置の線（dropcursor）を消す合図が届かない。
        // dragleave を流して線を片付ける（放っておくと数秒残る）
        editor.domElement?.dispatchEvent(new DragEvent("dragleave"));
        void insertFromInboxRef.current(refs, target);
        return;
      }
      const file = Array.from(e.dataTransfer?.files ?? []).find((f) =>
        isDelimitedDataFile(f.name)
      );
      if (!file) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // ドロップ位置のブロックにカーソルを移してから開く（挿入位置を合わせるため）
      const pos = editor.getTextCursorPosition?.()?.block;
      if (pos) editor.setTextCursorPosition(pos, "end");
      pickerEditorRef.current = editor;
      void readDataFileText(file)
        .then((text) => setDataImportFile({ fileName: file.name, text, file }))
        .catch(() => alert(tStatic("dataImport.readError")));
    };

    // editor.domElement が ready になるまで rAF で待ってからリスナー登録する。
    // BlockNote の onEditorReady は editor インスタンスはあるが domElement が
    // まだ設定されていない段階でも複数回呼ばれるため、ここでガードする。
    // セーブまでリスナーが付かない不具合を防ぐ。
    let attempts = 0;
    const generation = ++clipboardAttachGenerationRef.current;
    const attachClipboardListeners = () => {
      if (clipboardAttachGenerationRef.current !== generation) return;
      const domEl = editor.domElement;
      if (!domEl) {
        if (attempts++ < 60) {
          requestAnimationFrame(attachClipboardListeners);
        }
        return;
      }
      // 前回付けたものを、付けた要素から外す（copy は capture / bubble の両方）
      const prev = clipboardListenersRef.current;
      if (prev) {
        prev.el.removeEventListener("copy", prev.copy, true);
        prev.el.removeEventListener("copy", prev.copy, false);
        prev.el.removeEventListener("paste", prev.paste, true);
        prev.el.removeEventListener("drop", prev.drop, true);
      }
      // ProseMirror が copy/paste を capture phase で先取りする場合があるため、
      // 自分も capture phase で受け取る。preventDefault はしないので
      // BlockNote のネイティブシリアライズ／パースはそのまま走る。
      domEl.addEventListener("copy", copyListener, true);
      domEl.addEventListener("paste", pasteListener, true);
      domEl.addEventListener("drop", dropListener, true);
      // bubble phase でも copy を補足する（capture phase で setData した内容を
      // ProseMirror が clearData している場合、bubble の最後でもう一度 setData する）
      domEl.addEventListener("copy", copyListener, false);
      clipboardListenersRef.current = { el: domEl, copy: copyListener, paste: pasteListener, drop: dropListener };
    };
    attachClipboardListeners();
  }, [labelStore, linkStore, uploadFile, updateNoteLinks]);

  // 派生元（forkedFrom）。buildDocument はスクラッチで組むので initialDoc から素通ししていたが、
  // 「共有に反映」で forkedFrom.hash が新しくなる。initialDoc のままだと次の反映・提案が
  // 古い hash を使って「先に更新されています」と誤判定するので、ref で最新を持つ
  const [forkedFromState, setForkedFromState] = useState(initialDoc?.forkedFrom);
  const forkedFromRef = useRef(forkedFromState);
  forkedFromRef.current = forkedFromState;
  // 別のノートを開いた（initialDoc が変わった）ときは新しい派生元に追従する
  useEffect(() => {
    setForkedFromState(initialDoc?.forkedFrom);
  }, [initialDoc]);

  // ── 保存ロジック ──
  // 今の本文と注釈から doc を組む（同期。来歴はまだ刻まない — finishDocument）。
  // unmounting: アンマウント時の書き出し。エディタはこの後外されるので、表の行 ID を
  // エディタへ書き戻さない（書き戻しは次の保存で同じ ID を保つためのもの。保存する doc は
  // fm の normalizeTableRowIdentities が揃える）。ここは副作用を持たないこと
  // （StrictMode の試しのアンマウントでも呼ばれ、そのときは書かずに捨てる）
  const captureDocument = useCallback((opts?: { unmounting?: boolean }): GraphiumDocument => {
    const editor = editorRef.current;
    const blocks = editor
      ? opts?.unmounting
        ? (editor.document ?? [])
        : syncTableRowIdentitiesToEditor(editor)
      : [];
    // labels / provLinks / knowledgeLinks / blockAlignments の組み立ては
    // SidePeek（side-peek.tsx doSave）と同一なので共有モジュールに集約。
    const {
      labels: labelsObj,
      provLinks,
      knowledgeLinks,
      blockAlignments,
    } = buildSavedPageFields({ labelStore, linkStore, blockAlignmentStore });
    // チャット履歴を収集（現在のアクティブチャットを含む）
    const currentChat = aiAssistant.getCurrentChat();
    const savedChats = [...aiAssistant.chats];
    if (currentChat) {
      const idx = savedChats.findIndex((c) => c.id === currentChat.id);
      if (idx >= 0) {
        savedChats[idx] = currentChat;
      } else {
        savedChats.push(currentChat);
      }
    }
    // テーブル注釈（名前・列のふるまい・行のノート紐付け）を収集。
    // 旧 indexTables / logTables はここに統合済みで、保存は新形式のみ
    const tableMetaSnapshot = tableMetaStore.getSnapshot();
    const hasTableMeta = Object.keys(tableMetaSnapshot).length > 0;
    // メディアインラインラベル（Phase D-3-β）
    const mediaInlineLabelsSnapshot = mediaInlineLabelStore.getSnapshot();
    const hasMediaInlineLabels =
      Object.keys(mediaInlineLabelsSnapshot).length > 0;
    // 画像 OCR テキスト（端末内 Tesseract.js。標準 image ブロックの注釈層）
    const mediaOcrSnapshot = mediaOcrStore.getSnapshot();
    const hasMediaOcr = Object.keys(mediaOcrSnapshot).length > 0;
    // 引用したメモの紐づけ（quote ブロック → 元のメモ）。本文に実在する quote ブロックのものだけを
    // 書く — 消したブロックの項目は quotedText にメモの全文を持つので、残すとファイル・共有・書き出しに
    // 本文から消したはずのメモが載る。エディタが無いとき（blocks が空）は絞らない。空なら項目ごと省く
    const memoQuotesAll = memoQuoteStore.getSnapshot();
    const memoQuotesSnapshot = editor ? pruneMemoQuotes(memoQuotesAll, blocks) : memoQuotesAll;
    const hasMemoQuotes = !!memoQuotesSnapshot && Object.keys(memoQuotesSnapshot).length > 0;
    // 画像の注釈。本文に実在する image ブロックのものだけを書く（消した画像の注釈をファイルに残さない）。
    // エディタが無いとき（blocks が空）は絞らない。空なら項目ごと省く
    const imageAnnotationsAll = imageAnnotationStore.getSnapshot();
    const imageAnnotationsSnapshot = editor
      ? pruneImageAnnotations(imageAnnotationsAll, blocks)
      : Object.keys(imageAnnotationsAll).length > 0
        ? imageAnnotationsAll
        : undefined;
    // 保存に出すフォルダの組を覚える（外からのフォルダの変更と、自分の保存の戻りを見分ける）
    lastSentContextsKeyRef.current = noteContextsKey(noteContextsRef.current);
    const doc: GraphiumDocument = {
      version: BASE_DOCUMENT_VERSION,
      title,
      pages: [
        {
          id: "main",
          title,
          blocks,
          labels: labelsObj,
          provLinks,
          knowledgeLinks,
          tableMeta: hasTableMeta ? tableMetaSnapshot : undefined,
          mediaInlineLabels: hasMediaInlineLabels
            ? mediaInlineLabelsSnapshot
            : undefined,
          mediaOcr: hasMediaOcr ? mediaOcrSnapshot : undefined,
          memoQuotes: hasMemoQuotes ? memoQuotesSnapshot : undefined,
          imageAnnotations: imageAnnotationsSnapshot,
          blockAlignments,
        },
      ],
      noteLinks: noteLinksRef.current.length > 0 ? noteLinksRef.current : undefined,
      citedAssetFileIds:
        citedAssetFileIdsRef.current.length > 0 ? citedAssetFileIdsRef.current : undefined,
      noteContexts:
        noteContextsRef.current.length > 0 ? noteContextsRef.current : undefined,
      kind: hasNoteKind ? noteKindRef.current : undefined,
      // 資料の日付。チップの付け外しで変わるため ref から読む（ナレッジ・スキルは元の値を素通し）
      sourceDate: hasNoteKind ? sourceDateRef.current : initialDoc?.sourceDate,
      sourceDateKind: hasNoteKind
        ? (sourceDateRef.current ? sourceDateKindRef.current : undefined)
        : initialDoc?.sourceDateKind,
      derivedFromNoteId: initialDoc?.derivedFromNoteId,
      derivedFromBlockId: initialDoc?.derivedFromBlockId,
      documentProvenance: currentProvenance,
      chats: savedChats.length > 0 ? savedChats : undefined,
      // Wiki / Skill メタデータを保持（source, wikiMeta, skillMeta, generatedBy）
      source: initialDoc?.source,
      wikiMeta: initialDoc?.wikiMeta,
      skillMeta: initialDoc?.skillMeta,
      generatedBy: initialDoc?.generatedBy,
      // 本文フル幅設定（トグル操作で変わるため ref から読む）
      ...bodyWidthToDocFields(currentBodyWidth()),
      // url-to-prov / pdf-to-prov 由来の外部ソースメタデータを保持
      // （来歴ツリーの上流ソース表示・グラフのエッジ生成に必要）
      sourceUrl: initialDoc?.sourceUrl,
      sourceTitle: initialDoc?.sourceTitle,
      sourceFetchedAt: initialDoc?.sourceFetchedAt,
      sourcePdfFileId: initialDoc?.sourcePdfFileId,
      sourcePdfName: initialDoc?.sourcePdfName,
      sourceTextFileId: initialDoc?.sourceTextFileId,
      sourceDocumentFileId: initialDoc?.sourceDocumentFileId,
      sourceDocumentName: initialDoc?.sourceDocumentName,
      // 出どころの記録。buildDocument は state からスクラッチで組むので、
      // ここに書かないフィールドは保存のたびに黙って消える（sharedRef と同じ罠）。
      // これらは編集で変わらないので initialDoc から素通しする
      //  - forkedFrom: 共有ライブラリから派生した元（逆引きの「派生版」、変更の提案）
      //  - templateFrom: どのテンプレートから作ったか（逆引きの「テンプレート由来」）
      //  - partOfPlanNoteId: 計画ノートとの結び付き
      forkedFrom: forkedFromRef.current,
      templateFrom: initialDoc?.templateFrom,
      partOfPlanNoteId: initialDoc?.partOfPlanNoteId,
      // 投入口（intake）の取り込み元情報（note-dedupe が参照する）。
      // buildDocument は doc をフィールドごとに組み立て直すため、ここに含めないと
      // ノートを開くだけの自動保存で importSource が消え、以後の重複判定が効かなくなる。
      importSource: initialDoc?.importSource,
      createdAt: initialDoc?.createdAt || new Date().toISOString(),
      modifiedAt: new Date().toISOString(),
    };
    // 上の組み立てに無い欄（この版のアプリが知らない欄。新しい版のアプリやほかの道具が足したもの）と
    // 2 ページ目以降は、読み込んだノートから写す。写さないと、開いて保存しただけで黙って消える。
    // 知らない欄が無いノート（いまのノートすべて）では、doc をそのまま返す
    // そのあと、番号を本文から付け直す（版 7 の形を含むノートだけ 7。lastSavedFormRef と書く番号を揃える）
    return stampDocumentVersion(carryUnknownFields(doc, initialDoc));
  }, [title, labelStore, linkStore, tableMetaStore, mediaInlineLabelStore, mediaOcrStore, blockAlignmentStore, memoQuoteStore, imageAnnotationStore, aiAssistant, initialDoc, currentProvenance]);

  // 直近の保存のために取り出した声の記録（保存に失敗したら溜め直す）
  const lastTakenVoiceRef = useRef<{ noteId: string; recs: VoiceInputRecord[] } | null>(null);
  const lastTakenPaperRef = useRef<{ noteId: string; recs: PaperInputRecord[] } | null>(null);
  // AI の下書き（Python ブロック・カスタムブロック）を「これにする」で確定した記録。次の保存で来歴の版にする。
  // 保存に失敗したら溜め直す（lastTakenAdoptsRef）
  const pendingAiDraftAdoptsRef = useRef<AiDraftAdoptRecord[]>([]);
  const lastTakenAdoptsRef = useRef<AiDraftAdoptRecord[]>([]);
  const restoreAiDraftAdopts = useCallback(() => {
    if (lastTakenAdoptsRef.current.length > 0) {
      pendingAiDraftAdoptsRef.current = [...lastTakenAdoptsRef.current, ...pendingAiDraftAdoptsRef.current];
    }
    lastTakenAdoptsRef.current = [];
  }, []);
  useEffect(() => {
    if (!mainEditor || readOnlyPage) return;
    setAiDraftAdoptHandler(mainEditor, (rec) => {
      pendingAiDraftAdoptsRef.current.push(rec);
      // ブロックの書き込みで自動保存は動くが、確定は待たずにその場で保存する（来歴を取りこぼさない）
      saveNowRef.current?.();
    });
    return () => {
      setAiDraftAdoptHandler(mainEditor, null);
    };
  }, [mainEditor, readOnlyPage]);
  // 組んだ doc に来歴（リビジョン）を刻む。前回保存状態（prevPageRef）もここで進める
  const finishDocument = useCallback(async (captured: GraphiumDocument): Promise<GraphiumDocument> => {
    let doc = captured;
    // ドキュメント来歴: リビジョンを追記（buildDocument を async 化）
    // AI 挿入直後かどうかを判定（lastAiInsertRef が true なら ai_generation）
    let actType: import("./features/document-provenance/types").EditActivityType;
    let actLabel: string | undefined;
    if (lastAiInsertRef.current) {
      actType = "ai_generation";
      // 挿入された内容はチャット応答由来なので、チャット送信と同じ getChatSynthesisModelName で
      // 名前を引く（未設定ならデフォルトモデル名）。getChatSynthesisLLMModel() は localStorage の
      // モデル一覧を引くため、一覧がサーバー側にあるデスクトップ版では常に undefined になり、
      // チャットは terra で答えたのに来歴にはデフォルトモデル名が刻まれていた。
      actLabel = getChatSynthesisModelName() || "ai";
      lastAiInsertRef.current = false;
    } else {
      const detected = detectActivityType(doc);
      actType = detected.type;
      actLabel = detected.agentLabel;
    }
    const email = await getActiveProvider().getUserEmail() ?? undefined;
    const author = loadAuthorIdentity() ?? undefined;
    // このリビジョンで新しく挿入された shared:// 引用 → EditActivity.used（prov:used）
    const citedSharedSources = collectNewSharedCitationSources(
      prevPageRef.current?.blocks,
      doc.pages[0]?.blocks,
    );
    // 声で書いた・録音から入れた段落の記録（保存までここに溜めてある）。文書にある段落の分だけ取り出す。
    // 保存に失敗したら handleSave が戻す（lastTakenVoiceRef）
    const voiceInputs = fileId
      ? takeVoiceInputs(fileId, collectBlockIds(doc.pages[0]?.blocks))
      : [];
    lastTakenVoiceRef.current = voiceInputs.length > 0 && fileId ? { noteId: fileId, recs: voiceInputs } : null;
    // 紙の写真から入れた段落の記録も同じ形で取り出す（保存に失敗したら handleSave が戻す）
    const paperInputs = fileId
      ? takePaperInputs(fileId, collectBlockIds(doc.pages[0]?.blocks))
      : [];
    lastTakenPaperRef.current = paperInputs.length > 0 && fileId ? { noteId: fileId, recs: paperInputs } : null;
    // AI の下書きの確定: 本文の差分はこの版が持つ（AI が書いたものを人が確定した版）。通常の記録はそのあとの土台から数える。
    // AI が本文に入れた直後の保存（ai_generation）と重なるときは、そちらを先に記録する
    let basePage = prevPageRef.current;
    const adoptIds = collectBlockIds(doc.pages[0]?.blocks);
    const adopts = pendingAiDraftAdoptsRef.current.filter((a) => adoptIds.has(a.blockId));
    pendingAiDraftAdoptsRef.current = [];
    lastTakenAdoptsRef.current = adopts;
    if (adopts.length > 0 && actType === "human_edit") {
      const r = await recordAiDraftAdopts(doc, basePage, adopts);
      doc = r.doc;
      basePage = r.prevPage;
    }
    doc = await recordRevision(doc, basePage, actType, {
      agentLabel: actLabel,
      email,
      author,
      sources: citedSharedSources.length > 0 ? citedSharedSources : undefined,
      voiceInputs: voiceInputs.length > 0 ? voiceInputs : undefined,
      paperInputs: paperInputs.length > 0 ? paperInputs : undefined,
    });
    // 人の編集でなかったため先に回した確定の記録は、ここで足す（差分なしの版）
    if (adopts.length > 0 && actType !== "human_edit") {
      doc = (await recordAiDraftAdopts(doc, doc.pages[0] ?? null, adopts)).doc;
    }
    // 前回保存状態を更新
    prevPageRef.current = structuredClone(doc.pages[0]);

    return doc;
  }, [fileId]);

  // 最後に書けた保存の来歴と、その保存が土台にした来歴（state から読んだもの）。
  // 続けて走る保存・先に本文を取り置いた書き出しが、古い来歴を土台にして直前の版の記録を
  // 消さないように（features/note-save/saved-provenance.ts）
  const savedProvenanceRef = useRef<SavedProvenance | null>(null);
  const withSavedProvenance = useCallback(
    (captured: GraphiumDocument): GraphiumDocument => applySavedProvenance(captured, savedProvenanceRef.current),
    [],
  );
  // このエディタが最後に保存先へ書けた文書（sharedRef を足し、つながりの線を片付けたあとの、
  // 書いたそのままの形）。書き出しが「書かない」と決まったとき、列の結果にはこれを載せる —
  // 取り置いた素の文書（sharedRef も片付けも無い・時刻は新しい）を「保存済み」として渡すと、
  // 同じノートを開く側がそれを採り、次の保存で保存先から sharedRef を落としうる
  const lastWrittenDocRef = useRef<GraphiumDocument | null>(null);
  const noteSavedProvenance = useCallback(
    (base: GraphiumDocument["documentProvenance"], saved: GraphiumDocument["documentProvenance"]) => {
      // 版の記録を足さなかった保存（来歴が土台のまま）では、控えを進めない
      if (saved && saved !== base) savedProvenanceRef.current = { base, saved };
    },
    [],
  );

  const buildDocument = useCallback(
    async (): Promise<GraphiumDocument> => finishDocument(withSavedProvenance(captureDocument())),
    [captureDocument, finishDocument, withSavedProvenance],
  );

  // sharedRef は initialDoc から初期化し、Share 成功時に即時更新する。
  // initialDoc は親が新しい doc に差し替えない限り変わらないため、ローカル state で持つ。
  // 注意: handleSave より上で宣言しないと、handleSave が buildDocument() の結果に
  //       sharedRef を再注入する経路で参照できない（buildDocument は state から
  //       完全にスクラッチで組むため、毎回保存時に sharedRef が落ちるバグになる）。
  const [sharedRefState, setSharedRefState] = useState(initialDoc?.sharedRef);
  // 別のノートを開いた（initialDoc が変わった）ときは新しい sharedRef に追従する
  useEffect(() => {
    setSharedRefState(initialDoc?.sharedRef);
  }, [initialDoc]);

  // 最後に保存したタイトル。メインエディタのタイトル欄でのリネームを保存時に検知し、
  // @メンションのラベル伝播（onPropagateMentionRename）を発火するための基準。
  // オートセーブは本文編集でも頻繁に走るため、タイトルが実際に変わった保存のときだけ
  // 伝播する。別ノートを開いたら（initialDoc が変わったら）その時点のタイトルに追従する。
  const lastSavedTitleRef = useRef(initialDoc?.title ?? "");
  useEffect(() => {
    lastSavedTitleRef.current = initialDoc?.title ?? "";
  }, [initialDoc]);

  // 保存先。エディタを開いた時点で決め、保存のたびに開いているノートを読み直さない
  // （ノートを切り替えた後に届く保存・アンマウント時の書き出しを、切り替え先へ書かないため。
  // 新規ノートは最初の保存が作ったノートへ fm が書き続ける）
  const saveTargetRef = useRef<EditorSaveTarget | null>(null);
  if (!saveTargetRef.current) {
    saveTargetRef.current = {
      key: docKey ?? fileId,
      kind: initialDoc?.source === "ai" ? "wiki" : initialDoc?.source === "skill" ? "skill" : "note",
      session: editorSession ?? 0,
      provider: getActiveProvider(),
    };
  }
  // 自動保存の外から呼ぶ保存（共有・提案）は useAutoSave の trackSave で数える（下で設定）
  const trackSaveRef = useRef<(<T,>(save: Promise<T>) => Promise<T>) | null>(null);
  const saveDoc = useCallback(
    (doc: GraphiumDocument, opts?: { unmounting?: boolean }) =>
      onSave(saveTargetRef.current!, doc, opts),
    [onSave],
  );
  const saveDocTracked = useCallback(
    (doc: GraphiumDocument) => {
      const save = saveDoc(doc).then((ok) => {
        if (ok) lastWrittenDocRef.current = doc;
        // 書けたら「最後に保存先にあった形」を進める（no-write-on-open）。共有・
        // 提案・取り下げはここを経由してディスクへ直接書くので、handleSave/
        // flushPending と同じく、書き込みが成功した直後に基準を進めておかないと
        // 次にストアの参照が変わったときに誤って「変わった」と判定されてしまう
        if (ok) lastSavedFormRef.current = buildSavedForm(doc);
        return ok;
      });
      return trackSaveRef.current ? trackSaveRef.current(save) : save;
    },
    [saveDoc],
  );

  // 書き込む doc から、本文から参照が無くなった「つながり」の線を外す（note-link-cleanup.ts）。
  // 書き込みが決まった後（no-write-on-open の比較を通った後）にだけ呼ぶ — 開いただけの
  // ノートは書き換えない。外した線・戻した線は noteLinksRef にも同じ形で写す（保存を待つ間に
  // @ で足した線は消さない）。外した線は控えておき、取り消しで @ が戻ったら次の保存で戻す
  const pruneNoteLinksForWrite = useCallback((doc: GraphiumDocument): GraphiumDocument => {
    if (!fileId || isWikiDoc) return doc;
    const { doc: next, removed, restored } = pruneDocConnections(doc, {
      ownerNoteId: fileId,
      restorable: removedNoteLinksRef.current,
      labelOfTarget: (id) => mentionLabelOfRef.current(id),
      targetInfo: (id) => noteLinkTargetInfoRef.current(id),
    });
    if (removed.length === 0 && restored.length === 0) return doc;
    noteLinksRef.current = [
      ...noteLinksRef.current.filter((l) => !removed.includes(l)),
      ...restored.filter((r) => !noteLinksRef.current.some((l) => l.targetNoteId === r.targetNoteId)),
    ];
    removedNoteLinksRef.current = [
      ...removedNoteLinksRef.current.filter((l) => !restored.includes(l)),
      ...removed,
    ];
    return next;
  }, [fileId, isWikiDoc]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    // 新しい版のページは書かない。成功扱いで返し、「未保存」も出さない・失敗を繰り返さない
    if (noWrite) return true;
    // 書けなかったときに戻すため、来歴の基準（前に保存した本文・AI が入れた直後の印）を控える。
    // buildDocument はこの 2 つを「書けた」前提で進めるので、書けなかった保存のあとにそのままだと、
    // やり直しの保存が「前の保存から変わっていない」と見て版の記録を刻まない
    const prevPageBefore = prevPageRef.current;
    const aiInsertBefore = lastAiInsertRef.current;
    const capturedDoc = captureDocument();
    const provenanceBase = capturedDoc.documentProvenance;
    const baseDoc = await finishDocument(withSavedProvenance(capturedDoc));
    const prevPageAfter = prevPageRef.current;
    const restoreRevisionBase = () => {
      // 待つあいだにほかの保存が基準を進めていたら、そちらを採る
      if (prevPageRef.current !== prevPageAfter) return;
      prevPageRef.current = prevPageBefore;
      if (aiInsertBefore) lastAiInsertRef.current = true;
    };
    // 通常保存時にも sharedRef を持たせる（buildDocument が落とすため）。
    // これがないと auto-save ごとに sharedRef がディスクから消え、再共有時に
    // 既存 entry を見つけられず author check が発動しない、という連鎖バグになる。
    const unprunedDoc: GraphiumDocument = sharedRefState
      ? { ...baseDoc, sharedRef: sharedRefState }
      : baseDoc;
    // 変わっていなければ書き込まない（no-write-on-open）。開いたときの復元で
    // ストアの参照が変わっただけの保存はここで止める。保存先への書き込み・一覧
    // （note-index）の更新・使用箇所の同期・タイトルの伝播は、どれも行わない。
    // 保存は「成功した」として返し、未保存を下ろす（3728 行の effect が同じ関数で
    // 「未保存」表示自体を止めているが、BlockNote の onChange がエディタ初期化時に
    // 発火する経路が残っていても、ここが書き込みを止める最後の関所になる）
    if (!forceFirstWriteRef.current && buildSavedForm(unprunedDoc) === lastSavedFormRef.current) return true;
    // 書くと決まったので、本文から参照が無くなったつながりの線を外す
    const doc = pruneNoteLinksForWrite(unprunedDoc);
    const form = buildSavedForm(doc);
    // 前の題は書く前に控える。書き込みは activeDoc を差し替え、それを待つ間に
    // lastSavedTitleRef が新しい題で上書きされるため、後から読むと改名に気づけない
    const prevTitle = lastSavedTitleRef.current;
    // 書き終わるまで待つ（書かなかったら編集を未保存のまま持つ — useAutoSave）
    if (!(await saveDoc(doc))) {
      // 書けなかったので、取り出した声の記録を溜め直す（次の保存で残す）
      const taken = lastTakenVoiceRef.current;
      if (taken) restoreVoiceInputs(taken.noteId, taken.recs);
      lastTakenVoiceRef.current = null;
      const takenPaper = lastTakenPaperRef.current;
      if (takenPaper) restorePaperInputs(takenPaper.noteId, takenPaper.recs);
      lastTakenPaperRef.current = null;
      restoreAiDraftAdopts();
      // 来歴の基準も戻す
      restoreRevisionBase();
      return false;
    }
    noteSavedProvenance(provenanceBase, doc.documentProvenance);
    lastWrittenDocRef.current = doc;
    lastTakenVoiceRef.current = null;
    lastTakenPaperRef.current = null;
    lastSavedFormRef.current = form;
    lastTakenAdoptsRef.current = [];
    // タイトルが変わった保存なら、@メンションのラベルを参照元ノートへ伝播する。
    // ピークで開いているノートはファイル直書きすると、ピークの次のオートセーブが
    // 旧内容で上書きして伝播が巻き戻るため対象から外し、代わりにピークのエディタを
    // ライブ更新する（peekMentionRenameRef → updateBlock → ピーク自身のオート
    // セーブ経路で永続化）。skill をフルで開いている場合は raw id のまま渡るが、
    // skill は @メンションの参照が構造上存在しないため propagate 側で自然に
    // no-op になる。
    const renamedFrom = fileId ? resolveRenameSourceTitle(fileId, prevTitle, doc.title) : null;
    if (fileId && renamedFrom) {
      const peekRaw = sidePeekNoteId?.replace(/^(wiki|skill):/, "");
      void onPropagateMentionRename?.(
        isWikiDoc ? `wiki:${fileId}` : fileId,
        renamedFrom,
        doc.title,
        { skipNoteIds: peekRaw ? [peekRaw] : undefined },
      );
      peekMentionRenameRef.current?.(fileId, renamedFrom, doc.title, isWikiDoc ?? false);
    }
    lastSavedTitleRef.current = doc.title ?? "";
    // 保存後に documentProvenance を state に反映（History パネル更新用）
    if (doc.documentProvenance) {
      setCurrentProvenance(doc.documentProvenance);
    }
    // 保存後に Drive Revision ID を非同期で取得・紐付け
    if (fileId && doc.documentProvenance) {
      // 版の配列が無い来歴（外で作られた形で、この保存で版を足さなかったとき）は、何もしない
      const revisions = doc.documentProvenance.revisions;
      const lastRev = Array.isArray(revisions) ? revisions[revisions.length - 1] : undefined;
      if (lastRev && !lastRev.driveRevisionId) {
        getActiveProvider().getRevisionId?.(fileId).then((driveRevId) => {
          if (driveRevId) lastRev.driveRevisionId = driveRevId;
        });
      }
    }
    return true;
  }, [saveDoc, captureDocument, finishDocument, withSavedProvenance, noteSavedProvenance, fileId, sharedRefState, sidePeekNoteId, isWikiDoc, onPropagateMentionRename, pruneNoteLinksForWrite, noWrite]);

  // 未保存の編集の書き出し。2 つの入口から呼ぶ:
  // - アンマウント時（ノートを切り替えた・一覧や素材ギャラリーへ移った瞬間に残っていた、直前
  //   3 秒の編集）。useAutoSave がエディタの外される前（レイアウト段階の後片付け）に同期で呼ぶ
  // - 開いたまま、同じノートを別の場所で開くとき（下の registerLivePeek の flush）
  // 本文はここで同期で読み、ノートごとの保存の列にも同期で並べる — 同じノートを開く側
  // （サイドピーク・メインエディタの関所・handleOpen*）が、この書き出しを待ってから読めるように。
  // ready が false（StrictMode の試しのアンマウント）なら何も書かない。
  // onFailed: 書けなかったとき（開いたままなら未保存に戻す）
  // onWritten: 書けたとき（開いたままなら「未保存」の表示を下ろす）
  // 戻り値は書き込みが終わったら解決する Promise（失敗でも reject しない）
  const flushPending = useCallback((ready: Promise<boolean>, onFailed?: () => void, onWritten?: (doc: GraphiumDocument) => void) => {
    // 新しい版のページ・テンプレートの閲覧は書かない
    if (noWrite) return;
    const target = saveTargetRef.current!;
    // 削除した・保存先が切り替わった・同じノートを外の更新で作り直した、なら書かない（fm）
    if (!canFlushOnUnmount?.(target)) return;
    const captured = captureDocument({ unmounting: true });
    const sharedRef = sharedRefState;
    const prevTitle = lastSavedTitleRef.current;
    const rawId = fileId;
    // 書かないと決まった（試しのアンマウント・書けたか分からなかった保存が書けていた）か
    let skipped = false;
    return queuePeekSave(target.key ?? rawId ?? `new:${target.session}`, captured, async () => {
      if (!(await ready)) {
        skipped = true;
        // 列の結果を読む人（同じノートを開く側）へは、保存先にある形を渡す
        // （features/note-save/skipped-flush-result.ts）
        return skippedFlushResult({
          // 予備の側（最後に書いた文書を返さないとき）でも、古い来歴のまま渡さない
          captured: withSavedProvenance(captured),
          sharedRef,
          lastWritten: lastWrittenDocRef.current,
          lastSavedForm: lastSavedFormRef.current,
        });
      }
      const prevPageBefore = prevPageRef.current;
      const aiInsertBefore = lastAiInsertRef.current;
      // 本文を取り置いたあとに書けた保存があれば、その来歴を土台にする
      const finished = await finishDocument(withSavedProvenance(captured));
      const prevPageAfter = prevPageRef.current;
      const unprunedDoc: GraphiumDocument = sharedRef ? { ...finished, sharedRef } : finished;
      // 変わっていなければ書き込まない（no-write-on-open）。開いたまま・アンマウント時の
      // 書き出しでも、内容が最後に保存先にあった形と同じなら、ファイルへは触れない
      // （書き込み・一覧の更新・使用箇所の同期・タイトルの伝播のどれも行わない）
      if (buildSavedForm(unprunedDoc) === lastSavedFormRef.current) return unprunedDoc;
      // 書くと決まったので、本文から参照が無くなったつながりの線を外す（handleSave と同じ）
      const doc = pruneNoteLinksForWrite(unprunedDoc);
      const form = buildSavedForm(doc);
      if (!(await onSave(target, doc, { unmounting: true }))) {
        // 開いたままの書き出しなら、編集は未保存に戻る。来歴の基準も戻す（handleSave と同じ）
        if (prevPageRef.current === prevPageAfter) {
          prevPageRef.current = prevPageBefore;
          if (aiInsertBefore) lastAiInsertRef.current = true;
        }
        // 取り出した声・紙の記録も溜め直す（handleSave と同じ）
        const taken = lastTakenVoiceRef.current;
        if (taken) restoreVoiceInputs(taken.noteId, taken.recs);
        lastTakenVoiceRef.current = null;
        const takenPaper = lastTakenPaperRef.current;
        if (takenPaper) restorePaperInputs(takenPaper.noteId, takenPaper.recs);
        lastTakenPaperRef.current = null;
        restoreAiDraftAdopts();
        throw new Error("アンマウント時の書き出しに失敗");
      }
      noteSavedProvenance(captured.documentProvenance, doc.documentProvenance);
      lastWrittenDocRef.current = doc;
      lastTakenVoiceRef.current = null;
      lastTakenPaperRef.current = null;
      lastSavedFormRef.current = form;
      lastTakenAdoptsRef.current = [];
      // タイトルを変えてすぐ移った場合も、@メンションのラベルを参照元へ伝播する
      // （このエディタ自身に付随するピークはもう閉じているのでここでは直さないが、
      // ほかのノートを参照元として開いているエディタは下の registerLivePeek 経由で
      // 個別にライブ更新される。propagateMentionRename 側の分岐に乗るだけで、
      // 呼び出しを変える必要はない）
      const renamedFrom = rawId ? resolveRenameSourceTitle(rawId, prevTitle, doc.title) : null;
      if (rawId && renamedFrom) {
        void onPropagateMentionRename?.(isWikiDoc ? `wiki:${rawId}` : rawId, renamedFrom, doc.title);
      }
      // 開いたままの書き出し（同じノートを別の場所で開く・タブが隠れる）の後、次の自動保存が
      // 同じ改名をもう一度伝播しないように
      lastSavedTitleRef.current = doc.title ?? "";
      return doc;
    }).then(
      (written) => {
        if (!skipped) onWritten?.(written ?? captured);
      },
      () => {
        // 失敗は fm が知らせている（保存失敗のアラート）
        onFailed?.();
      },
    );
  }, [canFlushOnUnmount, captureDocument, finishDocument, withSavedProvenance, noteSavedProvenance, onSave, sharedRefState, fileId, isWikiDoc, onPropagateMentionRename, pruneNoteLinksForWrite, noWrite]);

  // 保存が、ほかの保存の最中で書かれなかったとき、空いたらやり直す（useAutoSave）
  const retryWhenSaveFrees = useCallback(
    () => saveRetrySignal?.(saveTargetRef.current!) ?? null,
    [saveRetrySignal],
  );

  // ── オートセーブ ──
  const { dirty, setDirty, markDirty, saveNow, hasUnsaved, hasUndecided, takeUnsaved, restoreUnsaved, trackSave, pendingSaves } =
    useAutoSave(handleSave, flushPending, retryWhenSaveFrees);
  // 共有・提案など自動保存の外の保存も、アンマウント時の書き出しが待つ「書き込み中」に数える
  trackSaveRef.current = trackSave;

  // 開いている間は「未保存を今すぐ書き出す」口を出す（lib/peek-save-queue.ts）。同じノートを
  // サイドピークやメインで開き直すとき、開く側はここに書き出させてから列を待つ。
  // レイアウト段階で登録し、後片付けで外す: 新しい NoteEditor の描画（usePeekSettledDoc）の
  // 時点で、外れるこのエディタがまだ見えている必要がある。書き出さない（同じノートを外の
  // 更新で作り直す等）と決まるなら未保存は無いと答え、新しいエディタを待たせない
  const flushPendingRef = useRef(flushPending);
  flushPendingRef.current = flushPending;
  const canFlushRef = useRef(canFlushOnUnmount);
  canFlushRef.current = canFlushOnUnmount;
  // mention-live: registerLivePeek の applyMentionRename から参照する。linkStore は
  // 1 打ごとに参照が変わるため、useLayoutEffect の deps に入れると再登録が打つたびに
  // 走ってしまう（同じキーの再登録自体は安全だが、無駄な churn を避ける）
  const linkStoreForRenameRef = useRef(linkStore);
  linkStoreForRenameRef.current = linkStore;
  const noteIndexForRenameRef = useRef(noteIndex);
  noteIndexForRenameRef.current = noteIndex;
  // mention-live: 開いた直後でまだ準備ができていない（editor 実体が無い／初期データの
  // 復元（下の initializedRef）がまだ）うちに届いた改名を覚えておき、準備が揃った時点で
  // 当てる。side-peek.tsx の registerLivePeek 口と同じ共有実装を使う（作り直さない）
  const mentionRenameQueueRef = useRef<LiveMentionRenameQueue>(createLiveMentionRenameQueue());
  // linksOverride: 初期データの復元 effect からの flush は、linkStore（restoreLinks が
  // setState する React state）の再レンダーを待たずに同じ関数呼び出しの中で行うため、
  // linkStoreForRenameRef.current.getAllLinks() はまだ restoreLinks 前の古いリンクを
  // 指している（setState は非同期）。その場合は、その effect がすでに持っている
  // 「読み込んだ doc から組んだリンク配列」をそのまま渡してもらう（side-peek.tsx と同じ理由）
  const applyQueuedMentionRenameRef = useRef((r: PendingMentionRename, linksOverride?: BlockLink[]): boolean => {
    const editor = editorRef.current;
    if (!editor) return false;
    return applyMentionRenameToLiveEditor(
      editor,
      linksOverride ?? linkStoreForRenameRef.current.getAllLinks(),
      (nid) => noteIndexForRenameRef.current?.notes.find((n) => n.noteId === nid)?.title,
      r.renamedNoteId,
      r.oldTitle,
      r.newTitle,
      { includeWikiLabels: r.includeWikiLabels, tableMeta: tableMetaStoreRef.current },
    );
  });
  // ピークが準備ができる前に閉じたら、覚えていた改名は捨てる（ファイルは
  // propagateMentionRename 側がすでに直接書き換えている）。このエディタ自身の
  // マウント期間だけに閉じるよう、空 deps の専用 effect にする（下の registerLivePeek
  // effect は callback の参照替えで頻繁に再実行されるため、そちらでは dispose しない）
  useEffect(() => () => mentionRenameQueueRef.current.dispose(), []);
  // まだ作っていない新規ノートは、書き出しと同じ仮のキーで登録する（他のエディタが開く
  // ことは無いが、ウィンドウを閉じる・リロードするときの書き出しはすべての登録を回る）
  useLayoutEffect(() => {
    const target = saveTargetRef.current!;
    const key = target.key ?? `new:${target.session}`;
    return registerLivePeek(key, {
      pendingSaves,
      hasUnsaved: () => hasUnsaved() && !!canFlushRef.current?.(saveTargetRef.current!),
      hasUndecided: () => hasUndecided() && !!canFlushRef.current?.(saveTargetRef.current!),
      flush: () => {
        if (!canFlushRef.current?.(saveTargetRef.current!)) return;
        const ready = takeUnsaved();
        // 書けたら表示を「保存済み」に戻す（書く間に打った分があれば未保存のまま）
        if (ready) {
          const write = flushPendingRef.current(ready, restoreUnsaved, (doc) => {
            if (!hasUnsaved()) setDirty(false);
            // ふだんの保存と同じく、刻んだ来歴を History パネルに反映する
            if (doc.documentProvenance) setCurrentProvenance(doc.documentProvenance);
          });
          // 開いたままの書き出しは「書き込み中」に数える。この後の自動保存はこれが終わってから
          // 書く（useAutoSave）。ふだんの自動保存はノートごとの列に並ばないので、数えないと
          // 遅い保存先でこの書き込みが後から届き、新しい本文を古い本文で上書きする。
          // アンマウント時の書き出しは数えない（ready が自分自身を待って止まる。外れた後に
          // 自動保存は走らない）
          if (write) void trackSave(write);
        }
      },
      applyBodyWidth: (width, savedDoc) => applyExternalBodyWidthRef.current(width, savedDoc),
      // mention-live: このエディタが「参照元 R」自身（他ノートのリネームで
      // @メンションラベルを追従させる対象）になったとき、propagateMentionRename が
      // ファイルを直接書き換える代わりに呼ぶ。メインで開いているノートは、
      // 従来 handlePeekSaved/handleSave の専用配線（skipNoteIds）でしか
      // カバーされておらず、それ以外の経路（一覧・素材ギャラリーからの改名）では
      // このエディタの本文が古いラベルのまま残り、次のオートセーブで巻き戻っていた。
      applyMentionRename: (rawRenamedId, oldTitle, newTitle, includeWikiLabels) => {
        // ready の 2 条件: (a) エディタの実体がある、(b) 初期データの復元（下の
        // initializedRef、リンクを含む）が済んでいる。(b) が無いと linkStore が
        // まだ空で「直すものが無い」と誤判定し、覚えていた改名を捨ててしまう
        const ready = !!editorRef.current && initializedRef.current;
        return mentionRenameQueueRef.current.applyOrDefer(
          ready,
          applyQueuedMentionRenameRef.current,
          rawRenamedId,
          oldTitle,
          newTitle,
          includeWikiLabels,
        );
      },
    });
  }, [hasUnsaved, hasUndecided, takeUnsaved, restoreUnsaved, pendingSaves, setDirty, trackSave]);
  markDirtyRef.current = markDirty;
  saveNowRef.current = saveNow;
  // 保存前の新しいノートで、ノートの id が要る操作（声で書く・紙の写真から入れる）を押したとき:
  // ボタンを保存まで隠すと、1 文字打った瞬間に現れて見出しの並びがずれる。ボタンは最初から出し、
  // 押したらその場で保存して、id が付いてから続ける。初回保存でエディタは作り直されず、
  // fileId だけが付く（use-file-manager の新規作成）ので、待っている呼び出しはこのエディタで受け取れる
  const fileIdNowRef = useRef(fileId);
  fileIdNowRef.current = fileId;
  const fileIdWaitersRef = useRef<Array<(id: string | null) => void>>([]);
  useEffect(() => {
    if (!fileId) return;
    forceFirstWriteRef.current = false;
    const waiters = fileIdWaitersRef.current;
    fileIdWaitersRef.current = [];
    for (const resolve of waiters) resolve(fileId);
  }, [fileId]);
  useEffect(
    () => () => {
      // 保存を待つあいだにノートを閉じたら、続けない
      const waiters = fileIdWaitersRef.current;
      fileIdWaitersRef.current = [];
      for (const resolve of waiters) resolve(null);
    },
    [],
  );
  const ensureFileId = useCallback((): Promise<string | null> => {
    if (fileIdNowRef.current) return Promise.resolve(fileIdNowRef.current);
    return new Promise((resolve) => {
      // 保存が書けなかった（失敗・読み取り専用）ときに待ち続けない
      const timer = setTimeout(() => {
        fileIdWaitersRef.current = fileIdWaitersRef.current.filter((w) => w !== waiter);
        if (fileIdWaitersRef.current.length === 0) forceFirstWriteRef.current = false;
        resolve(null);
      }, ENSURE_FILE_ID_TIMEOUT_MS);
      const waiter = (id: string | null) => {
        clearTimeout(timer);
        resolve(id);
      };
      fileIdWaitersRef.current.push(waiter);
      forceFirstWriteRef.current = true;
      markDirty();
      saveNow();
    });
  }, [markDirty, saveNow]);
  // サイドピークが保存できなかった編集を持ち込んで開いた。その編集はどこにも保存されて
  // いないので、「未保存」から始めて自動保存で書き直す（NoteEditor が決める）
  useEffect(() => {
    if (startUnsaved) markDirty();
    // 開いたときに一度だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── team-shared storage（Phase 2a / 2b-1） ──
  // sharedRefState は handleSave の上で宣言済み（buildDocument 結果への再注入用）
  const [shareBusy, setShareBusy] = useState(false);
  const isShared = !!sharedRefState;
  const sharedRoot = getSharedRoot();
  const sharedAuthor = loadAuthorIdentity();
  const shareDisabledReason = !isTauri()
    ? t("share.disabled.desktopOnly")
    : !sharedRoot
      ? t("share.disabled.noRoot")
      : !sharedAuthor
        ? t("share.disabled.noIdentity")
        : !fileId
          ? t("share.disabled.unsavedNote")
          : undefined;
  // メニューの「チームと共有」に出す補足。設定は別画面で変えられるので、
  // 描画のたびに読む（getSharedRoot と同じ扱い）
  // 取り込んだ提案の件数（§25b B-6）。次に「共有コピーを更新」を押すと、この分が
  // 新版に載る（＝提案者側の状態が「取り込み済み」になる）ことを補足に出す
  const adoptedProposalCount = useMemo(
    () => collectAdoptedProposals({ documentProvenance: currentProvenance } as GraphiumDocument).length,
    [currentProvenance],
  );
  const sharePrivateHistoryHint = getShareIncludesPrivateHistory()
    ? t("share.privateHistoryIncludedHint")
    : t("share.privateHistoryExcludedHint");
  // 共有フォルダが 2 件以上で初めて共有するときは、置き場を選ぶダイアログを挟む（§26 PR3）
  const [shareFolderDialogOpen, setShareFolderDialogOpen] = useState(false);
  // 共有のたびに置く「読める写し」の材料（Wiki ページには置かない）。noteId は PROV 書き出しと同じ規則
  const readableCopyContext = useMemo(
    () =>
      !isWikiDoc && fileId
        ? {
            noteId: fileId.replace(/^(wiki|skill):/, ""),
            noteIndex: rawNoteIndex ?? noteIndex ?? null,
            mediaIndex: mediaIndex?.media ?? null,
          }
        : undefined,
    [isWikiDoc, fileId, rawNoteIndex, noteIndex, mediaIndex],
  );
  // 共有先に無い資料を数えて、外すか聞く（unshared-sources.ts）。null は共有をやめた
  const askHiddenSources = useCallback(
    async (doc: GraphiumDocument, targetRoot: string): Promise<Set<string> | null> => {
      await ensureSharedEntryRoots();
      const provider = getActiveProvider();
      const loadDoc = async (id: string): Promise<GraphiumDocument | null> => {
        try {
          return await provider.loadFile(id);
        } catch {
          return (await provider.loadWikiFile?.(id).catch(() => null)) ?? null;
        }
      };
      const selfIds = fileId ? [fileId, fileId.replace(/^(wiki|skill):/, "")] : [];
      return decideHiddenSources(doc, targetRoot, {
        selfIds,
        isKnowledge: !!isWikiDoc,
        t,
        loadDoc,
        entryRoots: getSharedLibrarySnapshot().entryRoots,
        roots: getSharedFolders().map((f) => f.root),
      });
    },
    [fileId, isWikiDoc, t],
  );
  // このノートが共有の計画のどの行の記録かを、手元の計画ノートの表から組む（plan-row-ref.ts）。
  // 計画の行ではない・計画が共有に出ていないときは null（何も添えない）
  const resolvePlanRow = useCallback(
    async (doc: GraphiumDocument) => {
      if (isWikiDoc || !fileId) return null;
      const provider = getActiveProvider();
      try {
        return await resolvePlanRowForNote(fileId, doc, {
          index: rawNoteIndex ?? noteIndex ?? null,
          loadNote: (id) => provider.loadFile(id).catch(() => null),
        });
      } catch (e) {
        // 対応を組めなくても共有は続ける（何も添えないだけ）
        console.warn("[share] could not resolve the plan row for this note:", e);
        return null;
      }
    },
    [isWikiDoc, fileId, rawNoteIndex, noteIndex],
  );
  const handleShare = useCallback(async (chosenRoot?: string) => {
    if (!sharedRoot || !sharedAuthor) return;
    // 新しい版のページは共有しない（共有の写しは知らない欄を外すので、写しが欠ける）
    if (newerVersion) {
      window.alert(t("noteVersionGate.notShared"));
      return;
    }
    // 表示できないブロックがあるページも共有しない（共有の写しは、エディタが読み込んだ本文から作るので、そのブロックが欠ける）
    if (unknownBlocksLocked) {
      window.alert(t("noteVersionGate.unknownBlocksNotShared"));
      return;
    }
    if (!chosenRoot && needsSharedFolderChoice(!!sharedRefState)) {
      setShareFolderDialogOpen(true);
      return;
    }
    // 初回は選んだ共有フォルダ（省けば既定の共有先）へ。再共有は自分の共有コピーがあるフォルダへ（届かないときは書かない）
    const shareTarget = await resolveShareTarget(sharedRefState?.id, chosenRoot);
    if (!shareTarget) {
      window.alert(t("share.failed") + ": " + t("share.failed.folderUnreachable"));
      return;
    }
    setShareBusy(true);
    try {
      // 最新の編集を含めて build。
      // buildDocument はローカル state から完全にスクラッチで組み立てるため、
      // sharedRef が落ちる。Update Share では既存 id を維持する必要があるので、
      // ここで sharedRefState を再注入する（initialDoc 経由ではなく、Share 直後に
      // setSharedRefState で更新したばかりの値も拾える）。
      const baseDoc = await buildDocument();
      const docWithRef: GraphiumDocument = sharedRefState
        ? { ...baseDoc, sharedRef: sharedRefState }
        : baseDoc;
      // 共有先と違う共有フォルダにあるものを引用していたら、続けるか聞く（§26 PR4）
      if (!(await confirmCrossFolderCitations(findCrossFolderCitations(docWithRef, shareTarget.root), shareTarget.root, t))) {
        return;
      }
      // 共有先に無い資料（共有していないノートの一節や題）が入っていたら、外すか聞く
      const hideSourceIds = await askHiddenSources(docWithRef, shareTarget.root);
      if (!hideSourceIds) return;
      const planRow = await resolvePlanRow(docWithRef);
      // Wiki（Knowledge ページ）は type: "knowledge" として共有する
      const result = await (isWikiDoc ? shareKnowledge : shareNote)(docWithRef, {
        root: shareTarget.root,
        author: sharedAuthor,
        blobRoot: shareTarget.blobRoot ?? undefined,
        // 単発共有はダイアログを出さないので、設定のスイッチがそのまま効く（§24）
        includePrivateHistory: getShareIncludesPrivateHistory(),
        readable: readableCopyContext,
        ...(hideSourceIds.size > 0 ? { hideSourceIds } : {}),
        ...(planRow ? { planRow: planRow.ref } : {}),
      });
      if (!result.ok) {
        if ("conflict" in result && result.conflict) {
          // 受け付け中に、ほかの人が先に更新していた。上書きしていないことを伝え、
          // 最新の版から写しを作る道を出す（手元のノートは残る）
          if (
            sharedRefState?.id &&
            onForkSharedNote &&
            (await confirmAction(t("share.reshareConflict"), {
              confirmLabel: t("share.reshareConflict.fork"),
            }))
          ) {
            try {
              await onForkSharedNote(sharedRefState.id);
            } catch {
              // 失敗の通知は fork の処理が出す
            }
          } else if (!onForkSharedNote) {
            window.alert(t("share.reshareConflict"));
          }
          return;
        }
        window.alert(t("share.failed") + ": " + result.error);
        return;
      }
      // sharedRef 付きの doc を保存（personal 側に sharedRef を持たせる）
      void saveDocTracked(result.doc);
      // 共有ライブラリが変わった（Library / 引用ピッカー / 語彙索引の追従はこの通知 1 本）
      notifySharedLibraryChanged();
      // バッジを即時更新（initialDoc は親側で書き替えるまで変わらないので、ローカル state で先に反映）
      setSharedRefState(result.doc.sharedRef);
      // 「この共有エントリは手元のこのノート」を控える（§25b B-6）。共有した
      // この場所だけが両方の id を知っている。控えがあると、あとで共有ライブラリの
      // 提案から「このノートに取り込む」を押したときに手元のノートを走査せず引ける
      if (fileId && result.doc.sharedRef) {
        void saveSharedNoteLink(result.doc.sharedRef.id, fileId);
      }
      setShareFolderDialogOpen(false);
      const baseMessage = result.isUpdate ? t("share.successReshare") : t("share.successFirst");
      // 計画の行の記録として出たときは、どの計画のどの行かを 1 行で伝える（添えたものを隠さない）
      const successMessage = planRow
        ? baseMessage + "\n" + t("share.planRowAttached", { plan: planRow.planTitle || t("library.untitled"), row: planRow.ref.rowName })
        : baseMessage;
      // 読める写しだけ置けなかったときは、共有の成功に 1 行足して知らせる（共有は成功している）
      window.alert(
        "readableCopy" in result && result.readableCopy === "failed"
          ? successMessage + "\n" + t("share.readableCopyFailed")
          : successMessage,
      );
    } finally {
      setShareBusy(false);
    }
  }, [sharedRoot, sharedAuthor, buildDocument, saveDocTracked, t, sharedRefState, isWikiDoc, fileId, readableCopyContext, onForkSharedNote, askHiddenSources, resolvePlanRow, newerVersion, unknownBlocksLocked]);

  // ── 別の共有フォルダへ移す（§26 PR4）──
  // 新しいフォルダへ同じ id で書いてから、元のフォルダで共有解除する（この順なら途中で失敗しても
  // 共有が消えない）。他の人の引用・fork は id で引くので、移した先でもそのまま辿れる。
  // 移した先の更新履歴は 1 から数え直す（履歴は元のフォルダの封筒にしか無い）。
  const [moveFolderDialogOpen, setMoveFolderDialogOpen] = useState(false);
  const [moveFromRoot, setMoveFromRoot] = useState<string | null>(null);
  // 他の人の更新を受け付け中のノートは移せない（移した先では受け付けが落ち、前の版も他の人の更新も
  // 引き継がれず、作者の手元の本文で置き換わってしまう）。スイッチを切ってから移してもらう
  const moveBlockedByAccepting = useSharedNoteAcceptsUpdates(sharedRefState?.id);
  const openMoveShared = useCallback(async () => {
    if (!sharedRefState) return;
    if (moveBlockedByAccepting) {
      window.alert(t("share.move.blockedAccepting"));
      return;
    }
    await ensureSharedEntryRoots();
    const from = getSharedLibrarySnapshot().entryRoots[sharedRefState.id] ?? null;
    if (!from) {
      window.alert(t("share.failed") + ": " + t("share.failed.folderUnreachable"));
      return;
    }
    setMoveFromRoot(from);
    setMoveFolderDialogOpen(true);
  }, [sharedRefState, t, moveBlockedByAccepting]);
  const handleMoveShared = useCallback(async (toRoot: string) => {
    if (!sharedRefState || !sharedAuthor || !moveFromRoot || toRoot === moveFromRoot) return;
    if (unknownBlocksLocked) {
      setMoveFolderDialogOpen(false);
      window.alert(t("noteVersionGate.unknownBlocksNotChanged"));
      return;
    }
    if (moveBlockedByAccepting) {
      setMoveFolderDialogOpen(false);
      window.alert(t("share.move.blockedAccepting"));
      return;
    }
    setShareBusy(true);
    try {
      // 関所: 元のフォルダの本文が新しい版のアプリの書いたものなら、移さない。移すと、移した先には
      // この版の形の本文を書き、元の本文は消える（移した先には封筒が無いので、共有の関所は見ない）
      if (await isSharedCopyNewer(sharedRefState.id, moveFromRoot)) {
        window.alert(t("share.failed") + ": " + NEWER_SHARED_COPY_ERROR);
        return;
      }
      const baseDoc = await buildDocument();
      const docWithRef: GraphiumDocument = { ...baseDoc, sharedRef: sharedRefState };
      if (!(await confirmCrossFolderCitations(findCrossFolderCitations(docWithRef, toRoot), toRoot, t))) return;
      // 移した先に無い資料も、共有のときと同じく外すか聞く
      const hideSourceIds = await askHiddenSources(docWithRef, toRoot);
      if (!hideSourceIds) return;
      // 移した先の封筒は新しく書くので、計画の行との対応もここで組み直して添える。
      // 組み直せないとき（計画の複製を片付けたあと等）は、元のフォルダの封筒の対応を引き継ぐ
      // （移した先にはまだ封筒が無く、shareNote の「前の版の対応を残す」が効かない）
      const previousPlanRow = readPlanRowRef(
        getSharedLibrarySnapshot().entries.find((e) => e.id === sharedRefState.id) ?? null,
      );
      const movedPlanRow = (await resolvePlanRow(docWithRef))?.ref ?? previousPlanRow;
      const result = await (isWikiDoc ? shareKnowledge : shareNote)(docWithRef, {
        root: toRoot,
        author: sharedAuthor,
        blobRoot: getBlobRoot(toRoot) ?? undefined,
        includePrivateHistory: getShareIncludesPrivateHistory(),
        readable: readableCopyContext,
        ...(hideSourceIds.size > 0 ? { hideSourceIds } : {}),
        ...(movedPlanRow ? { planRow: movedPlanRow } : {}),
      });
      if (!result.ok) {
        window.alert(t("share.failed") + ": " + result.error);
        return;
      }
      void saveDocTracked(result.doc);
      setSharedRefState(result.doc.sharedRef);
      const removed = await unshareEntry(sharedRefState.id, {
        root: moveFromRoot,
        author: sharedAuthor,
        // 移した先と置き場が同じなら片付けない（移した先のエントリが同じファイルを使っている）
        blobRoot: getBlobRootForCleanup(moveFromRoot) ?? undefined,
      });
      notifySharedLibraryChanged();
      setMoveFolderDialogOpen(false);
      const moveMessage = removed.ok ? t("share.move.success") : t("share.move.oldRemains", { error: removed.error });
      // 移した先に読める写しだけ置けなかったときは、共有のときと同じ 1 行を足して知らせる
      window.alert(
        "readableCopy" in result && result.readableCopy === "failed"
          ? moveMessage + "\n" + t("share.readableCopyFailed")
          : moveMessage,
      );
    } finally {
      setShareBusy(false);
    }
  }, [sharedRefState, sharedAuthor, moveFromRoot, buildDocument, isWikiDoc, saveDocTracked, t, readableCopyContext, moveBlockedByAccepting, askHiddenSources, resolvePlanRow, unknownBlocksLocked]);

  // ── テンプレートとして共有（PR 3）──
  // ノート共有（記録のコピー）とは別に、いま開いているページを雛形として配る。
  // 本文は「共有」を押した時点で組み立てる（ダイアログを開いたまま編集しても最新が出る）。
  const [shareTemplateOpen, setShareTemplateOpen] = useState(false);
  const resolveTemplateSource = useCallback(async () => {
    const doc = await buildDocument();
    const page = doc.pages[0];
    if (!page) return null;
    // 手順の連動属性（チェック・実行者・状態）はページに保存されずラベルストアにしか
    // 無いので、ここで一緒に渡す。渡さないと共有テンプレートを挿したときに
    // ラベルだけ戻って属性が既定値に落ちる
    return { doc, page, attributes: labelStore.getSnapshot().attributes };
  }, [buildDocument, labelStore]);

  // ── 自分のテンプレートとして保存 ──
  // チーム共有とは別に、今の保存先の appData に雛形を残す。本文の組み立ては
  // 共有と同じ resolveTemplateSource を再利用する（押した時点の最新を取る）
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const resolveSaveTemplateSource = useCallback(async () => {
    const source = await resolveTemplateSource();
    return source ? { page: source.page, attributes: source.attributes } : null;
  }, [resolveTemplateSource]);

  // ── 元のノートへ変更を提案（§25 C）──
  // 派生（fork）したノートの変更を、元のノートへの提案として共有する。
  // 元のノートには一切書かない（提案は自分名義の別の封筒）。取り込むかは元の作者が決める。
  const [proposeOpen, setProposeOpen] = useState(false);
  const forkedFrom = forkedFromState;
  const isProposalShared = sharedRefState?.type === "proposal";
  // このノートの共有コピーに来ている提案の件数（§25b B-1）。返るのは**数**なので、
  // 共有フォルダが更新されても件数が変わらない限りノート本体は描き直されない
  const proposalCount = useNoteProposalCount(
    !isProposalShared ? sharedRefState?.id : undefined,
  );
  // この計画ノートを指す共有エントリの id（複製の元 → 自分の共有コピー）。共有された記録は
  // 「どの計画のどの行か」をこの id で指している（plan-row-ref.ts）。
  // 提案として共有しているノートは計画の共有ではないので、planSharedIdsOf が外す
  const planRecordIdsKey = useMemo(
    () => (isWikiDoc ? "" : planSharedIdsOf({ sharedRef: sharedRefState, forkedFrom }).join("|")),
    [isWikiDoc, sharedRefState, forkedFrom],
  );
  const planRecordIds = useMemo(() => (planRecordIdsKey ? planRecordIdsKey.split("|") : []), [planRecordIdsKey]);
  // 行の記録が 1 件も無いうちは、バッジもタブも出さない（件数が変わらない限り描き直さない）
  const planRecordCount = useNotePlanRecordCount(planRecordIdsKey);
  // 開いている間に記録が 0 件になったら（共有をやめた等）、レールから入口が消えるのでパネルも閉じる
  useEffect(() => {
    if (planRecordCount === 0) setRightTab((tab) => (tab === "planRecords" ? null : tab));
  }, [planRecordCount]);

  // ── 共有ライブラリの全画面「このノートに取り込む」からの着地（§25b B-6）──
  // 右レールの「提案」を開き、指名された提案を選んだ状態にする。実処理（版を残す →
  // 適用 → エディタ反映 → 来歴 → 保存）はこれまでどおり下の handleAdoptProposal。
  // 処理したら要求を落としてもらう（残ると「一覧へ戻る」の直後に開き直す）。
  const [pendingProposalId, setPendingProposalId] = useState<string | null>(null);
  const handledProposalSeqRef = useRef<number | null>(null);
  const onProposalRequestHandledRef = useRef(onProposalRequestHandled);
  onProposalRequestHandledRef.current = onProposalRequestHandled;
  useEffect(() => {
    if (!openProposalRequest) return;
    if (handledProposalSeqRef.current === openProposalRequest.seq) return;
    handledProposalSeqRef.current = openProposalRequest.seq;
    setPendingProposalId(openProposalRequest.proposalId);
    setRightTab("proposals");
    onProposalRequestHandledRef.current?.();
  }, [openProposalRequest]);
  // 出す条件: 派生元がある / 元の作者が自分でない / 通常の共有をしていない。
  // 「派生元が共有ライブラリに現存するか」はダイアログ側で見る —— ここで共有ストアを
  // 購読すると、共有フォルダが更新されるたびにノート本体まで描き直すことになる
  const canPropose =
    !isWikiDoc &&
    // skill ノートは派生元を持たないので forkedFrom で自然に外れる（isSkillDoc は
    // ここより後で宣言されるため参照しない）
    !!forkedFrom?.sharedId &&
    // 派生元の作者が自分でも出す。1 人で流れを確かめるときや、別の端末から自分の
    // ノートへ提案するときに使えるため（取り込みは自分のノートで行うので害は無い）
    (!sharedRefState || isProposalShared) &&
    // 表示できないブロックがあって読むだけのあいだは出さない（提案の写しと、手元への書き戻しから、そのブロックが欠けるため）
    !unknownBlocksLocked;

  // ── 共有に反映（順番に更新）──
  // 派生元のノートを作者が「他の人の更新を受け付ける」にしているときだけ出す。
  // 受け付けているかは真偽値だけを購読する（共有フォルダの更新でノート本体を描き直さない）
  const sourceAcceptsUpdates = useSharedNoteAcceptsUpdates(forkedFrom?.sharedId);
  const canUpdateShared = canPropose && sourceAcceptsUpdates && isTauri() && !!sharedAuthor && !!fileId;
  const [updateSharedOpen, setUpdateSharedOpen] = useState(false);
  const [updateConflictOpen, setUpdateConflictOpen] = useState(false);
  const handleSharedUpdated = useCallback(
    (result: { doc: GraphiumDocument; readableCopy?: string }) => {
      // 返った doc の forkedFrom.hash は新しい版。ref と state の両方を先に更新して、
      // 保存と次の反映が古い hash を使わないようにする
      forkedFromRef.current = result.doc.forkedFrom;
      setForkedFromState(result.doc.forkedFrom);
      void saveDocTracked(result.doc);
      window.alert(
        result.readableCopy === "failed"
          ? t("share.update.success") + "\n" + t("share.readableCopyFailed")
          : t("share.update.success"),
      );
    },
    [saveDocTracked, t],
  );
  const handleUpdateConflictFork = useCallback(async () => {
    const sharedId = forkedFrom?.sharedId;
    setUpdateConflictOpen(false);
    if (!sharedId || !onForkSharedNote) return;
    try {
      await onForkSharedNote(sharedId);
    } catch {
      // 失敗の通知は fork の処理が出す。手元の写しはそのまま残る
    }
  }, [forkedFrom?.sharedId, onForkSharedNote]);

  // 提案する本文は「提案する」を押した時点で組み立てる（テンプレート共有と同じ約束）。
  // buildDocument は state からスクラッチで組むので sharedRef が落ちる。更新経路
  // （同じ封筒への上書き）で id を保つため、ここで再注入する
  const resolveProposalSource = useCallback(async () => {
    const baseDoc = await buildDocument();
    return sharedRefState ? { ...baseDoc, sharedRef: sharedRefState } : baseDoc;
  }, [buildDocument, sharedRefState]);

  // 「共有に反映」も押した時点の本文を使う。提案と同じ組み立て（sharedRef の再注入を含む）で、
  // 返った doc をそのまま保存しても提案の参照を失わない
  const resolveUpdateSource = resolveProposalSource;

  // 3 者比較の土台。派生した時点の控え（fork-base）→ 元が派生時点から変わって
  // いなければ現在の本文 → どちらも無ければ基準版なし（2 者比較）
  const resolveProposalBaseForNote = useCallback(
    (target: SharedEntry) =>
      resolveProposalBase({
        noteId: fileId ?? "",
        target,
        forkedFrom,
        readTargetBody: async (entry) => {
          const { body } = await readSharedEntryBody(entry);
          return new TextDecoder().decode(body);
        },
      }),
    [fileId, forkedFrom],
  );

  const handleProposalShared = useCallback(
    (doc: GraphiumDocument) => {
      // sharedRef 付きの doc を保存（手元ノートが提案の封筒を指す）
      void saveDocTracked(doc);
      setSharedRefState(doc.sharedRef);
      window.alert(
        isProposalShared ? t("share.propose.updateSuccess") : t("share.propose.success"),
      );
    },
    [saveDocTracked, isProposalShared, t],
  );

  const handleWithdrawProposal = useCallback(async () => {
    if (!sharedRoot || !sharedAuthor || sharedRefState?.type !== "proposal") return;
    // 新しい版のページは書き換えられないので、共有先を取り下げる前に止める（取り下げだけ進むと、手元の印が残る）
    if (newerVersion) {
      window.alert(t("noteVersionGate.notChanged"));
      return;
    }
    if (unknownBlocksLocked) {
      window.alert(t("noteVersionGate.unknownBlocksNotChanged"));
      return;
    }
    if (!(await confirmAction(t("share.propose.withdrawConfirm"), { destructive: true }))) return;
    // 取り下げる提案は、出した先（元のノートがある共有フォルダ）にある
    const proposalRoot = getSharedEntryRoot(sharedRefState.id) ?? sharedRoot;
    setShareBusy(true);
    try {
      const result = await withdrawProposal(sharedRefState.id, {
        root: proposalRoot,
        author: sharedAuthor,
        // 他の共有フォルダと置き場を共有していれば片付けない
        blobRoot: getBlobRootForCleanup(proposalRoot) ?? undefined,
      });
      if (!result.ok) {
        window.alert(t("share.propose.withdrawFailed", { error: result.error }));
        return;
      }
      // 手元ノートの sharedRef を外す（buildDocument は sharedRef を持たない）
      await saveDocTracked(await buildDocument());
      setSharedRefState(undefined);
      // 提案をやめたので、基準版の控えはもう使わない（§25b C-3）
      if (fileId) await clearForkBase(fileId);
      notifySharedLibraryChanged();
      window.alert(t("share.propose.withdrawn"));
    } finally {
      setShareBusy(false);
    }
  }, [sharedRoot, sharedAuthor, sharedRefState, buildDocument, saveDocTracked, fileId, t, newerVersion, unknownBlocksLocked]);

  // ── PROV 生成 ──
  const { provDoc, triggerRegeneration } = useProvGeneration(
    editorRef,
    labelStore.labels,
    linkStore.links,
    initialDoc?.documentProvenance,
    mediaInlineLabelStore.labels,
    tableMetaStore.getCaption,
  );

  // ステップの数（自動オープンの判定と右端のアイコンのバッジで同じ数え方 = システムでない Activity）
  const stepCount = useMemo(
    () => provDoc?.["@graph"].filter((n) => n["@type"] === "prov:Activity" && !isSystemActivity(n)).length ?? 0,
    [provDoc],
  );
  // 右端のステップのアイコンに出す件数（ステップを開いていないときだけ）
  const stepBadge = stepRailBadgeCount({ stepCount, rightTab });

  // ノート切り替え時に自動オープンフラグをリセット（次のノートで再度判定する。
  // NoteEditor はノートごとに作り直されるが、fileId が変わる場合に備えて明示的に戻す）
  useEffect(() => {
    provAutoOpenedRef.current = false;
    stepPanelAutoOpenedRef.current = false;
  }, [fileId]);

  // PROV パネル自動オープン（Phase D-3-α 続き）
  // ステップのあるノートを開くたびに（ノートごとに 1 回）右パネルのステップを開く。
  // - 骨格 (Activity) が無い間は開かない（漂遊 Entity だけのグラフは無意味なので）
  // - 同じノートで閉じた後は再オープンしない（押し付けがましくならないように）
  // - 利用者が閉じたら設定 autoOpenStepPanel をオフにして覚える（toggleRightTab）
  // - block ラベル / インラインラベル / メディアラベルどの経路でも procedure 経由で
  //   Activity が立ち上がれば同じ条件で発火する
  useEffect(() => {
    // 設定・ステップの有無・別のタブが開いているかを先に見る（幅の実測は開く見込みのときだけ）
    const base = {
      settingOn: isAutoOpenStepPanelEnabled(),
      labelsEnabled: provLabelsEnabled,
      stepCount,
      rightTab,
      decidedForNote: provAutoOpenedRef.current,
    };
    const pre = decideStepPanelAutoOpen({ ...base, fitsWidth: true });
    if (!pre.consume) return;
    if (!pre.open) {
      // 別のタブが開いている。このノートでは判定済みにする
      provAutoOpenedRef.current = true;
      return;
    }
    {
      // 開いたあとに本文が 360px 以上残るときだけ自動で開く。狭い画面では、利用者が
      // 何もしないうちに本文が潰れるため。開かなかった場合も「1 回考えた」ことにして、
      // 後から画面を広げたあとの編集中に突然開かないようにする（手動ではいつでも開ける）。
      // モバイルは全画面表示なので幅の判定はしない（従来どおり）。
      // サイドピーク（inline）が開いているときは、その幅も差し引く。ピークもパネルも本文の外側で
      // 幅を取り合うので、ピークが先に開いていると（来歴の生成が遅れたときなど）両方が縮む。
      const row = rightPanelRowRef.current;
      const containerWidth = row?.getBoundingClientRect().width ?? 0;
      const peekWidth = row
        ? Array.from(row.children).reduce(
            (sum, el) =>
              // 重ねて出しているピーク（fixed）は本文の幅を取らない
              el.hasAttribute("data-side-peek") && !el.hasAttribute("data-side-peek-floating")
                ? sum + el.getBoundingClientRect().width
                : sum,
            0,
          )
        : 0;
      const panelWidth =
        rightPanelResize.width ?? resolveRightPanelDefaultWidth(window.innerWidth);
      // 今まさに A4 の用紙が出ているときは、開いたあとの枠が用紙 + 机を割るなら開かない
      // （自動で開いて用紙を流れる本文に戻さない。手で開くのはいつでもできる）。
      // 幅は計算で推定せず、PaperFrame が用紙かどうかを決めるのと同じ本文枠の実寸で見る。
      const fitsWidth = shouldAutoOpenProvPanel({
        isDesktop,
        fitsByWidth: shouldAutoOpenRightPanel(containerWidth, panelWidth, peekWidth),
        paperFrameWidth: findPaperSheetWidth(row),
        panelWidth,
      });
      if (decideStepPanelAutoOpen({ ...base, fitsWidth }).open) {
        // 自動で開いた印。この状態で利用者が閉じたら設定に覚える
        stepPanelAutoOpenedRef.current = true;
        setRightTab("prov");
      }
      provAutoOpenedRef.current = true;
    }
  }, [stepCount, rightTab, provLabelsEnabled, isDesktop, rightPanelResize.width]);

  // 来歴ラベル機能がオフになったら、開いている PROV グラフパネルを閉じる（一貫性のため）。
  // タブ自体は非表示になるが、既に "prov" を開いた状態で設定を切り替えた場合に空パネルが
  // 残らないよう、明示的に null に戻す。
  useEffect(() => {
    if (!provLabelsEnabled && rightTab === "prov") setRightTab(null);
  }, [provLabelsEnabled, rightTab]);
  // 受信箱のタブは、同期フォルダを接続していて本文を書ける間だけ出す。
  // 開いたまま条件が外れたら（フォルダの接続を外した・ゴミ箱へ移した）、空のパネルを残さず閉じる
  const mobileTabAvailable = !!mobileInbox && !!fileId && !templateEditing && !readOnlyPage;
  useEffect(() => {
    if (!mobileTabAvailable && rightTab === "mobile") setRightTab(null);
  }, [mobileTabAvailable, rightTab]);

  // ── PDF エクスポートハンドラー ──
  //
  // 外部メディアゲートの scope は渡さない。printNote は画面のエディタ要素を
  // cloneNode で写して印刷ツリーを組む（pdf-export/print-note.ts の
  // cloneEditorContent）ので、ゲートが標準 render を呼ばずに止めているメディアは
  // 画面に `<img>` / `<video>` を持たず、複製にも入らない。印刷が新しく触れる
  // ホストは無い。
  // 準備中の二度押しを捨てる。デスクトップでは ⌘P がメニューのアクセラレータと
  // keydown の両方から届くことがあり、二重に組むと印刷ツリーを途中で差し替えてしまう
  const pdfExportingRef = useRef(false);
  const handleExportPdf = useCallback(async () => {
    const editorEl = document.querySelector("[data-label-wrapper] .bn-editor") as HTMLElement | null;
    if (!editorEl) return;
    if (pdfExportingRef.current) return;
    pdfExportingRef.current = true;
    setPdfExporting(true);
    // 準備はたいてい一瞬で終わるので、すぐ出すとトーストが一瞬光って消える。
    // 画像の多いノートなど、待たせるときだけ知らせる。
    const slowTimer = window.setTimeout(() => setPrintPreparing(true), 300);
    const dismissToast = () => {
      window.clearTimeout(slowTimer);
      setPrintPreparing(false);
    };
    try {
      // 計画ノートは、末尾の図に右パネルの「工程」と同じ工程グラフを出す（描けなければ printNote が従来の図に戻す）
      let planFlowGraph: FlowGraphData | null = null;
      if (hasNoteKind && noteKind === "plan") {
        try {
          planFlowGraph = buildPlanFlowGraph({
            rows: collectOperationRowsFromBlocks(
              editorRef.current?.document ?? [],
              tableMetaStoreRef.current.getSnapshot(),
              rawNoteIndex ?? null,
            ),
            index: rawNoteIndex ?? null,
            processIndex: getLatestProcessIndex(),
          }).graph;
        } catch {
          planFlowGraph = null;
        }
      }
      await printNote({
        title,
        editorElement: editorEl,
        provDoc,
        planFlowGraph,
        labels: labelStore.labels,
        paperSize,
        // 画面では本文の外の層が描いている画像の注釈を、印刷の複製に重ねる
        imageAnnotations: sanitizeAnnotationMap(imageAnnotationStore.getSnapshot()),
        onReady: dismissToast,
        // 見出しだけがページの末尾に残らないように、また macOS（WebKit）でも表を行の所で送るように、目安と同じ所で送る
        beforePrint: (root, editorClone) => void applyPrintPageBreaks(root, editorClone),
      });
    } finally {
      dismissToast();
      pdfExportingRef.current = false;
      setPdfExporting(false);
    }
  }, [title, provDoc, labelStore.labels, paperSize, hasNoteKind, noteKind, rawNoteIndex, imageAnnotationStore]);

  // デスクトップ（Tauri）のネイティブメニュー File → Print / PDF からも同じ処理を呼ぶ。
  // 登録をエディタのマウント中に限るのは、handleExportPdf がエディタの DOM から本文を
  // 取るため。ノート未表示のときは未登録＝何も起きないが、印刷対象が無いので妥当。
  // Web では menu-action イベント自体が発火しないので無害。
  useEffect(() => onMenuAction("export-pdf", () => void handleExportPdf()), [handleExportPdf]);

  // ⌘P / Ctrl+P: ブラウザの印刷（画面そのまま）ではなく、ノートの印刷を開く。
  // ノートを開いている間だけ奪う（上の menu-action と同じ範囲）。それ以外の画面では
  // ブラウザの印刷がふだんどおり動く。デスクトップでは同じキーをメニューの
  // アクセラレータ（src-tauri の export-pdf）も持つ。両方届いても handleExportPdf が
  // 二度目を捨てる。
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.isComposing) return;
      if (e.code !== "KeyP" && e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      void handleExportPdf();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [handleExportPdf]);

  // ── Markdown エクスポートハンドラー ──
  // PDF と同じくエディタの現在内容（未保存の編集含む）が対象。
  const handleExportMarkdown = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      // テーブルの名前はブロックの外（tableMeta）にあるので明示的に渡す。
      // 渡さないとチャートが参照先を列名でしか書けない
      await exportNoteToMarkdown({
        title,
        editor,
        tableMeta: tableMetaStoreRef.current.getSnapshot(),
      });
    } catch (e) {
      console.error("[markdown-export] export failed:", e);
    }
  }, [title]);

  // ── PROV-JSON-LD エクスポートハンドラー ──
  // Phase 4 (PR-B7): Wiki Knowledge Layer も @graph に含める。NoteApp 側で
  // wiki state から組み立てた wikiEntities を prop で受け取り、ここでは受け流す。
  const handleExportProvJsonLd = useCallback(() => {
    if (!fileId) return;
    // wiki: / skill: の接頭辞を外したものをノート ID とする
    const noteId = fileId.replace(/^(wiki|skill):/, "");
    // 他ノート output 参照（cross-note informed_by）を外部スタブとして export に含める。
    // ローカル PROV 射影には出ない参照なので、ここで linkStore から拾って渡す。
    const crossNoteLinks = linkStore.links.filter(
      (l) => l.type === "informed_by" && !!l.targetNoteId && !!l.targetEntityId,
    );
    // 今の編集内容から doc を組み、編集履歴（Bundle）つきの PROV を作り直す
    const doc = captureDocument();
    const page = doc.pages?.[0];
    if (!page) return;
    const exportProvDoc = generateProvDocument({
      ...pageToGeneratorInput(page),
      documentProvenance: doc.documentProvenance,
    });
    // modifiedAt は書き出した瞬間（captureDocument の new Date()）でなく、保存済みの値を使う
    // （無ければ省く）。書き出すたびに本文 Entity の generatedAtTime が変わるのを防ぐ。
    const extras = collectNoteProvExtras({
      doc: { ...doc, modifiedAt: initialDoc?.modifiedAt } as GraphiumDocument,
      noteId,
      captureIndex: captureIndexProp ?? null,
      mediaIndex: mediaIndex?.media ?? null,
      wikiEntities: provWikiEntities,
      identity: loadAuthorIdentity() ?? undefined,
      // ノート間のつながり（dcterms:references）の相手の種類・題を引く（アーカイブ込み）
      noteIndex: rawNoteIndex ?? noteIndex ?? null,
    });
    const jsonLd = buildNoteProvJsonLd({
      provDoc: exportProvDoc,
      title: title || noteId,
      noteId,
      page,
      wikiEntities: provWikiEntities,
      crossNoteLinks,
      extras,
      // チャットは含めない（既定 OFF）
      options: { includeChats: false },
    });
    const blob = new Blob([JSON.stringify(jsonLd, null, 2)], { type: "application/ld+json" });
    // タイトルが空なら noteId をファイル名・label に使う（'.jsonld' の隠しファイル化を避ける）
    void downloadBlob(blob, `${(title || noteId).replace(/[/\\?%*:|"<>]/g, "_")}.jsonld`);
  }, [fileId, title, initialDoc, captureDocument, captureIndexProp, mediaIndex, provWikiEntities, linkStore.links, rawNoteIndex, noteIndex]);

  // ラベル・リンク・テーブル注釈・配置変更時に自動保存トリガー
  const prevLabelsRef = useRef(labelStore.labels);
  const prevLinksRef = useRef(linkStore.links);
  const prevTableMetasRef = useRef(tableMetaStore.metas);
  const prevMediaLabelsRef = useRef(mediaInlineLabelStore.labels);
  const prevAlignmentsRef = useRef(blockAlignmentStore.alignments);
  const prevMediaOcrRef = useRef(mediaOcrStore.entries);
  const prevMemoQuotesRef = useRef(memoQuoteStore.quotes);
  const prevImageAnnotationsRef = useRef(imageAnnotationStore.annotations);
  useEffect(() => {
    if (
      prevLabelsRef.current !== labelStore.labels ||
      prevLinksRef.current !== linkStore.links ||
      prevTableMetasRef.current !== tableMetaStore.metas ||
      prevMediaLabelsRef.current !== mediaInlineLabelStore.labels ||
      prevAlignmentsRef.current !== blockAlignmentStore.alignments ||
      prevMediaOcrRef.current !== mediaOcrStore.entries ||
      prevMemoQuotesRef.current !== memoQuoteStore.quotes ||
      prevImageAnnotationsRef.current !== imageAnnotationStore.annotations
    ) {
      prevLabelsRef.current = labelStore.labels;
      prevLinksRef.current = linkStore.links;
      prevTableMetasRef.current = tableMetaStore.metas;
      prevMediaLabelsRef.current = mediaInlineLabelStore.labels;
      prevAlignmentsRef.current = blockAlignmentStore.alignments;
      prevMediaOcrRef.current = mediaOcrStore.entries;
      prevMemoQuotesRef.current = memoQuoteStore.quotes;
      prevImageAnnotationsRef.current = imageAnnotationStore.annotations;
      // 開いたときの復元（4909 行の effect）でストアの参照が変わっただけなら、内容は
      // 「最後に保存先にあった形」と変わっていない。開いただけで「未保存」を出さないよう、
      // 比べてから markDirty する（no-write-on-open 案B）。参照比較には戻さない —
      // 復元の途中かどうかを旗（ref）で見分ける案は、レンダーをまたぐと旗が先に戻り、
      // 遅れて終わる復元もあって働かないと反証で確認済み。captureDocument は同期・
      // 副作用は syncTableRowIdentitiesToEditor 由来のみ（既に正規化済みの表なら no-op）
      const captured = captureDocument();
      const comparableDoc: GraphiumDocument = sharedRefState
        ? { ...captured, sharedRef: sharedRefState }
        : captured;
      if (buildSavedForm(comparableDoc) !== lastSavedFormRef.current) {
        markDirty();
      }
    }
  }, [labelStore.labels, linkStore.links, tableMetaStore.metas, mediaInlineLabelStore.labels, blockAlignmentStore.alignments, mediaOcrStore.entries, memoQuoteStore.quotes, imageAnnotationStore.annotations, markDirty, captureDocument, sharedRefState]);

  // AI チャットパネル用ハンドラー（継続対話）
  const handleAiChatSubmit = useCallback(
    async (
      question: string,
      attachedNotes?: AttachedNote[],
      scope: GroundingScope = DEFAULT_GROUNDING_SCOPE,
      rewindIndex?: number,
      opts?: {
        freshChat?: boolean;
        // 添える画像の参照。入力欄が送る直前に保存したもの、または編集&再実行・
        // 再生成で元のメッセージから引き継いだもの
        images?: { refs?: ChatImageRef[] };
        /**
         * 答えが出た・出せなかったときに 1 回呼ぶ（声で書くの「AI に、…」が、付いた修正案を声で扱うために使う）。
         * 出せなかったときは null
         */
        onAnswer?: (answer: { editProposals: ChatEditProposal[] } | null) => void;
        /** この送信では MCP の道具を渡さない（声で書くの、呼びかけなしでチャットへ渡した発話） */
        noMcp?: boolean;
      },
    ) => {
      // 新規ノート（fileId 未採番）でも AI チャットを許可する
      // markDirty() 経由でオートセーブが走り、ファイルが作成される
      if (!editorRef.current) {
        aiAssistant.setError(tStatic("aiChat.editorNotReady"));
        opts?.onAnswer?.(null);
        return;
      }
      if (!isAgentConfigured()) {
        aiAssistant.setError(
          tStatic("settings.aiNotConfigured"),
        );
        opts?.onAnswer?.(null);
        return;
      }
      // Composer(Cmd+K) Ask は parkChat() 直後に同一 tick で呼ばれるため、この
      // クロージャの aiAssistant は park 前の stale な state を見ている。そのまま
      // activeChatId / messages / sessionId を読むと、退避したはずのチャットの id で
      // run が走り、退避済みの会話を上書き・融合してしまう。freshChat 指定時は
      // 「新しい会話を開始する」前提で会話コンテキストを空にそろえる。
      const freshChat = opts?.freshChat ?? false;
      const imageRefs = opts?.images?.refs;
      const effectiveQuotedMarkdown = freshChat ? "" : aiAssistant.quotedMarkdown;
      const effectiveSourceBlockIds = freshChat ? [] : aiAssistant.sourceBlockIds;
      const effectiveSessionId = freshChat ? null : aiAssistant.sessionId;
      const effectiveForkedFrom = freshChat ? null : aiAssistant.forkedFrom;
      const now = new Date().toISOString();
      // 添付ノートがある場合はメッセージ表示に含め、参照（ID + タイトル）を
      // メッセージに永続化する（編集&再実行・回答の再生成で中身を再展開するため）
      const attachmentRefs = attachedNotes?.map((n) => ({
        id: n.id,
        title: n.title,
        ...(n.isWiki ? { isWiki: true } : {}),
        ...(n.kind === "asset" ? { kind: "asset" as const, assetType: n.assetType } : {}),
        ...(n.kind === "asset" && n.htmlSource ? { htmlSource: true } : {}),
      }));
      const displayContent = attachmentRefs && attachmentRefs.length > 0
        ? `${question}${buildAttachmentSuffix(attachmentRefs)}`
        : question;
      const userChatMessage = {
        role: "user" as const,
        content: displayContent,
        timestamp: now,
        ...(attachmentRefs && attachmentRefs.length > 0 ? { attachments: attachmentRefs } : {}),
        ...(imageRefs && imageRefs.length > 0 ? { images: imageRefs } : {}),
      };
      // rewindIndex 指定時（編集&再実行・回答の再生成）は、その位置以降を破棄して
      // 新しい user メッセージを置く。履歴もそこまでで組み立てる。
      const baseMessages = freshChat
        ? []
        : rewindIndex != null
          ? aiAssistant.messages.slice(0, rewindIndex)
          : aiAssistant.messages;
      // 応答の書き戻し先となる ScopeChat id を送信前に確定する。store の遅延発行に
      // 任せると外から id を知る手段がなく、ノート切替後の書き戻し先を特定できない
      const chatId = freshChat
        ? crypto.randomUUID()
        : aiAssistant.activeChatId ?? crypto.randomUUID();
      if (rewindIndex != null) {
        aiAssistant.rewriteFrom(rewindIndex, userChatMessage, chatId);
      } else {
        aiAssistant.addMessage(userChatMessage, chatId);
      }
      aiAssistant.setLoading(true);
      try {
        const isFirstMessage = baseMessages.length === 0;
        let userMessage = question;
        // ページ全体チャットで同梱した本文。横断検索のクエリ（主題抽出）にも使うので
        // 分岐の外に持ち出す。引用チャット・ブロック指定チャットでは空のまま。
        let pageMarkdownForRetrieval = "";
        if (effectiveQuotedMarkdown) {
          // 引用チャット: 引用（初回のスナップショット）を議論の主題として渡し、
          // ノート本文は「背景」として毎ターン最新を添える。本文を渡さないと、
          // 指示語・略語・前提条件が引用の外にある場合に AI が推測で埋めるしかなく、
          // 一部を引用したほうがページ全体チャットより文脈が薄くなってしまう。
          // 引用そのものは下記 history 側でも idx=0 に再注入して維持する。
          // タイトルはエディタ本文（BlockNote document）の外にあるメタデータなので、
          // 明示的に前置きへ含めないと AI からノートのタイトルが参照できない。
          const pageMarkdown = editorRef.current
            ? await blocksToMarkdown(editorRef.current, editorRef.current.document, {
                tableMeta: tableMetaStoreRef.current.getSnapshot(),
              })
            : "";
          userMessage = buildQuotedChatMessage({
            title,
            quotedMarkdown: effectiveQuotedMarkdown,
            pageMarkdown,
            question,
            isFirstMessage,
          });
        } else if (effectiveSourceBlockIds.length === 0 && editorRef.current) {
          // ページ全体チャット: 毎ターン、現在のドキュメント本文（最新）を再同梱する。
          // スナップショット方式だと「修正しました、見てください」と続けたときに
          // AI が編集前の本文しか見えず「修正したノートを見せてください」と返してしまう。
          // それを防ぐため、送信のたびにエディタから最新本文を取り直す。
          const allBlocks = editorRef.current.document;
          const pageMarkdown = await blocksToMarkdown(editorRef.current, allBlocks, {
            tableMeta: tableMetaStoreRef.current.getSnapshot(),
          });
          if (pageMarkdown.trim()) {
            pageMarkdownForRetrieval = pageMarkdown;
            userMessage = [
              isFirstMessage
                ? `以下のノート「${title}」の内容全体について質問があります。`
                : `以下はノート「${title}」の現在の最新の内容です（あなたが前に見たものから編集されている場合があります）。これを踏まえて回答してください。`,
              "",
              wrapMaterialFrame("open-note", [`ノートタイトル: ${title}`, "", pageMarkdown].join("\n")),
              "",
              question,
            ].join("\n");
          }
        }
        // @ メンションで添付されたノートの内容をコンテキストに追加
        // （本文展開はノートに紐づかないチャットと共通の resolveAttachedNoteContents に委ねる。
        //  素材添付（右パネル「AI に質問」）はノートではないので下の「引用・添付素材」経路
        //  （assembleCitedAssetContext）で本文を組み立てる。resolveAttachedNoteContents 側で
        //  kind === "asset" は読み飛ばす）
        if (attachedNotes && attachedNotes.length > 0) {
          const noteContents = await resolveAttachedNoteContents(attachedNotes, {
            noteIndex: noteIndex ?? null,
            captureIndex: captureIndexProp ?? null,
            provider: getActiveProvider(),
            scope,
            loadUrlText,
            loadMediaText,
          });
          if (noteContents.length > 0) {
            userMessage = [
              userMessage,
              "",
              "以下はユーザーが明示的に添付したノートの内容です。質問はこの内容に基づいて回答してください:",
              wrapMaterialFrame("attached-notes", noteContents.join("\n")),
            ].join("\n");
          }
        }
        // このノートが @ で引用したドキュメント素材（PDF/URL/docx 本体）と、素材の右パネル
        // 「AI に質問」で添付した素材の中身を AI 文脈に載せる。ノート参照と違い「素材そのもの」を
        // 指すため、fileId から直接解決する。
        const attachedAssetIds = (attachedNotes ?? [])
          .filter((n) => n.kind === "asset")
          .map((n) => n.id);
        // 自作の HTML を中身ごと渡すのは、「AI に直してもらう」の添付だけ（@ 引用・素材の「AI に質問」は今までどおり）
        const htmlSourceIds = new Set(
          (attachedNotes ?? []).filter((n) => n.kind === "asset" && n.htmlSource).map((n) => n.id),
        );
        const citedAssetIds = [...new Set([...citedAssetFileIdsRef.current, ...attachedAssetIds])];
        if (citedAssetIds.length > 0) {
          const assetContents: string[] = [];
          for (const assetFileId of citedAssetIds) {
            const entry = mediaIndex?.media.find((m) => m.fileId === assetFileId);
            // URL 素材は Reader 経由で本文を取得（sourceUrl）、取れなければ抽出済み抜粋（excerpt）に
            // フォールバックする。素材ライブラリ未登録の一時 URL ピーク（fileId が "url:<url>"）は
            // mediaIndex に無いため、fileId から URL を復元して本文取得する。
            const citedAsset = entry
              ? {
                  fileId: entry.fileId,
                  name: entry.name,
                  type: entry.type,
                  mimeType: entry.mimeType,
                  ...(htmlSourceIds.has(assetFileId) ? { includeHtmlSource: true } : {}),
                  sourceUrl: entry.type === "url" ? entry.url : undefined,
                  excerpt: entry.urlMeta?.excerpt,
                  placeName: entry.urlMeta?.domain,
                }
              : assetFileId.startsWith("url:")
                ? { fileId: assetFileId, name: assetFileId.slice(4), type: "url", sourceUrl: assetFileId.slice(4) }
                : null;
            if (!citedAsset) {
              // 直す依頼の HTML が索引に無いとき、黙って飛ばすと AI が HTML を見ないまま作り直す。渡せていないことを伝える
              if (htmlSourceIds.has(assetFileId)) {
                const title = attachedNotes?.find((n) => n.id === assetFileId)?.title ?? assetFileId;
                assetContents.push(unreadableHtmlContext(title));
              }
              continue;
            }
            try {
              const md = await assembleCitedAssetContext(citedAsset, {
                captureIndex: captureIndexProp ?? null,
                provider: getActiveProvider(),
                scope,
                loadUrlText,
              });
              if (md) assetContents.push(md);
            } catch {
              // 抽出失敗は無視
            }
          }
          if (assetContents.length > 0) {
            userMessage = [
              userMessage,
              "",
              "以下はユーザーが引用・添付したドキュメント素材です。質問はこの内容を踏まえて回答してください:",
              wrapMaterialFrame("attached-assets", assetContents.join("\n")),
            ].join("\n");
          }
        }

        // チャット送信は「チャットモデル」設定を使う（未設定ならデフォルトモデルにフォールバック）。
        // getSelectedModel() はデフォルトモデルを返すため、設定 UI の「AIチャットで使われます」の
        // 約束と食い違っていた（#316 で chatSynthesis を追加した際にこの経路の結線が漏れていた）。
        const selectedModel = getChatSynthesisModelName();
        const disabledTools = getDisabledTools();
        // Wiki Retriever: 関連する Wiki コンテキスト（横断検索）を取得。
        // ノート内参照（notes）では横断検索を抑制し、@引用したものだけに絞る。
        // 内部参照・外部参照では横断を足すが、@引用・派生知識と重複するものは除外して二重掲載を防ぐ。
        let wikiContext: string | undefined;
        // agentic search（じっくり調べてから答える）の道具にも同じ除外を渡すため、try の外に置く
        const crossExcludeIds = new Set<string>();
        if (includesCrossSearch(scope)) {
          try {
            const excludeIds = crossExcludeIds;
            for (const n of attachedNotes ?? []) {
              excludeIds.add(n.id);
              for (const k of gatherDerivedKnowledge(noteIndex ?? null, n.id)) {
                excludeIds.add(k.noteId);
              }
            }
            for (const id of citedAssetIds) excludeIds.add(id);
            // 開いているノート自身の本文は毎ターン userMessage に同梱されるので、横断検索の
            // ノート本文断片からは外す（同じ文章を二重に渡さない）
            if (fileId) excludeIds.add(fileId);
            const { retrieveWikiContext } = await import("./features/wiki/retriever");
            // 横断検索のクエリは userMessage をそのまま使わない。userMessage には
            // ノート本文・添付ノート・素材が丸ごと同梱されるが、それを検索クエリに
            // 混ぜると (a) embedding が希釈されて質問と無関係な Wiki を拾い、
            // (b) 埋め込みモデルの入力上限を超えて 400 になる（XRD テーブル入りノートで
            // 28,836 トークン → multilingual-e5-large の上限 512 を大きく超過した実例）。
            // かといって質問文だけにすると「この内容全体について」のような質問で
            // ノートの主題が検索キーから消える。
            //   - 引用チャット: 引用 + 質問（従来どおり）
            //   - ページ全体チャット: タイトル + 本文の主題（見出し・段落・表の列名。
            //     数値行・コード・画像は落とす）+ 質問
            //   - それ以外（ブロック指定など本文を同梱しない経路）: 質問のみ
            const retrievalQuery = effectiveQuotedMarkdown
              ? buildQuotedRetrievalQuery(effectiveQuotedMarkdown, question)
              : pageMarkdownForRetrieval
                ? buildPageRetrievalQuery({ title, pageMarkdown: pageMarkdownForRetrieval, question })
                : question;
            wikiContext = (await retrieveWikiContext(retrievalQuery, excludeIds)) ?? undefined;
          } catch {
            // Retriever 失敗は無視（embedding が無い場合など）
          }
        }
        // 会話履歴を組み立ててサーバーに送る。
        // サーバーは stateless（session を保持しない）。履歴の正本はノート側の ScopeChat。
        // 初回 user message は store に表示用の素の質問しか入っていないので、
        // backend 履歴では quotedMarkdown を改めて挟んで context を維持する
        // （継続会話で「その単語について」と聞いたときに context が抜けるのを防ぐ）。
        // 背景のノート本文はここには積まない。毎ターン最新を userMessage 側に載せる
        // ので、履歴にも積むと会話が伸びるほど古い本文のコピーが累積してしまう。
        const history = baseMessages.map((m, idx) => {
          if (idx === 0 && m.role === "user" && effectiveQuotedMarkdown) {
            return {
              role: m.role,
              images: m.images,
              content: [
                `ノート「${title}」内の以下の内容について質問があります。`,
                "",
                "---",
                effectiveQuotedMarkdown,
                "---",
                "",
                m.content,
              ].join("\n"),
            };
          }
          return { role: m.role, content: m.content, images: m.images };
        });
        // 画像を添えたメッセージは画像パート付き（読めないモデルには端末内 OCR の文字）にする。
        // 組み立て（OCR は 1 枚数秒〜）は実行の中で行い、停止ボタンが効くようにする
        const modelTurns: TurnWithImages[] = [...history, { role: "user", content: userMessage, images: imageRefs }];
        const req: AgentRunRequest = {
          message: userMessage,
          session_id: effectiveSessionId ?? undefined,
          ...(disabledTools.length > 0 ? { disabled_tools: disabledTools } : {}),
          ...(opts?.noMcp ? { no_mcp: true } : {}),
          ...(wikiContext ? { wiki_context: wikiContext } : {}),
          ...(skillPrompts ? { custom_instructions: skillPrompts } : {}),
          // 外部参照（external）のときサーバーが Web 検索の強制指示を system prompt に注入する
          grounding_scope: scope,
          language: getGenerationLanguage(),
          options: { max_turns: 5, ...(selectedModel && { model: selectedModel }) },
        };
        // 完了処理はノート切替後（このコンポーネントの unmount 後）にも走るため、
        // i18n 文言は送信時に確定してクロージャに固定する
        const fromNotesHeading = t("chat.sources.fromNotes");
        const webHeading = t("chat.sources.fromWeb");
        // 入口の待ち受け（会話が未定）は、このノートで最初に送ったメッセージの会話に結びつける。以後はその会話の回答だけ届ける
        if (askAiTargetRef.current && askAiTargetRef.current.chatId === null) {
          askAiTargetRef.current = { ...askAiTargetRef.current, chatId };
        }
        const runId = crypto.randomUUID();
        // Python ブロックの入口も同じく、いま送る run に結びつける（結びつく前に完了した回答・ほかの run の回答は届けない）
        askAiPythonTargetRef.current = bindPythonEntryOnSend(askAiPythonTargetRef.current, chatId, runId);
        if (selectedModel) runModelRef.current.set(runId, selectedModel);
        if (!chatStorageId) pendingNoteIdRunsRef.current.push(runId);
        // 実行はアプリレベル（chat-run-manager）に渡す。応答の store 反映・保存は
        // NoteApp のディスパッチャが行う: このノートが開かれていれば chatRunApplyRef
        // 経由でライブ反映、ノート切替で閉じられていればファイルの doc.chats へ書き戻す。
        chatRunManager.start(
          {
            runId,
            noteId: chatStorageId,
            chatId,
            scopeBlockIds: [...effectiveSourceBlockIds],
            quotedMarkdown: effectiveQuotedMarkdown,
            sessionId: effectiveSessionId,
            forkedFrom: effectiveForkedFrom,
            baseMessages,
            userMessage: userChatMessage,
          },
          async (signal) => {
            try {
              req.messages = await buildChatModelMessages(modelTurns);
              // agentic search（じっくり調べてから答える・既定 OFF）: 横断検索するスコープでだけ、AI が自分で
              // 検索し直す道具を渡す。道具はブラウザの索引で実行される（runAgent が中継する）
              const agentic = includesCrossSearch(scope) && isAgenticSearchEnabled()
                ? (await import("./features/ai-assistant/agentic-search")).createAgenticSearchSession({
                    initialContext: wikiContext,
                    excludeIds: crossExcludeIds,
                    onStep: (steps) => setAgentProgress(chatId, steps),
                  })
                : null;
              // 書き換えの道具（修正案を回答の下のカードで出す）は設定やスコープによらず渡す。
              // 「このノート」はこのチャットが付いているノート（スキル・ナレッジは保存先のキーで判定）
              const editProposalModule = await import("./features/ai-assistant/edit-proposal/edit-tools");
              const editTools = editProposalModule.createEditToolSession({ currentNoteId: chatStorageId });
              const response = await runAgent(
                req,
                signal,
                { clientTools: editProposalModule.combineClientTools(agentic, editTools) },
              );
              const editProposals = editTools.proposals();
              const appPanels = toChatAppPanels(response.app_panels);
              // 引用の正規化は、最初に貼った文脈と道具が返した結果の両方の番号を見る
              const citationContext = [wikiContext, agentic?.collectedContext()].filter(Boolean).join("\n\n") || undefined;
              // Wiki コンテキストが使われた場合、引用情報を処理する。
              // 番号引用 [#N] / タイトル引用 / 全角【】を正規の [Source: "title"] に揃え、
              // hallucination を除去して、末尾に「Knowledge referenced」一覧を付ける。
              // ロジックは citation-normalize.ts に切り出してユニットテスト可能にしている。
              let assistantMessage = response.message;
              if (citationContext) {
                const { normalizeWikiCitations, appendKnowledgeReferenced } = await import(
                  "./features/ai-assistant/citation-normalize"
                );
                const { message, sources } = normalizeWikiCitations(
                  assistantMessage,
                  citationContext,
                );
                // モデルが実際に引用できた内部ノートだけを「ノート内の知識」として付ける。
                // 引用ゼロなら何も付けない（候補の機械的な流し込み＝誤った参照表示を廃止）。
                assistantMessage = appendKnowledgeReferenced(
                  message,
                  sources,
                  fromNotesHeading,
                );
                // AI に使われたページとして記録する（1 回の回答を 1 つのまとまりにする）
                void aiUsageRecorder.recordCitations(
                  refsFromCitedTitles(sources, getSourceTitleToRefMap()),
                  { group: runId },
                );
              }
              // 検索ツール（検索 MCP / Copilot 内蔵 web_search）の出典はツール結果から
              // 決定論的に拾えている。モデルが散文で出典を出さない取りこぼしを埋めるため
              // ここで明示的に付与する（"Sources:" 見出しの差し替え・二重付与の防止は helper 側）。
              const { appendWebSources, appendMcpErrors, appendToolChanges } = await import(
                "./features/ai-assistant/citation-normalize"
              );
              assistantMessage = appendWebSources(
                assistantMessage,
                response.web_sources ?? [],
                webHeading,
              );
              // 繋がらなかった MCP サーバーがあれば、そのことを本文末尾に出す。
              // 出典セクションと同じく、ローカライズ済みの節として追記する。
              assistantMessage = appendMcpErrors(
                assistantMessage,
                response.mcp_errors ?? [],
                t("settings.mcp.errorBanner"),
              );
              // 前回から中身が変わった MCP の道具があれば、そのことも末尾に出す
              assistantMessage = appendToolChanges(assistantMessage, response.tool_changes, t("toolApproval.changedBanner"));
              // <!-- wiki_worthy: true/false --> タグは表示には不要なので除去する。
              // 自動 Wiki 保存はユーザーフィードバックを受けて廃止。Wiki 化は明示的なボタン操作で行う。
              const cleanMessage = assistantMessage.replace(/\s*<!--\s*wiki_worthy:\s*(?:true|false)\s*-->\s*$/, "");
              const toolSteps = agentic?.steps() ?? [];
              opts?.onAnswer?.({ editProposals });
              return {
                assistantMessage: {
                  role: "assistant" as const,
                  content: cleanMessage,
                  timestamp: new Date().toISOString(),
                  ...(toolSteps.length > 0 ? { toolSteps } : {}),
                  ...(editProposals.length > 0 ? { editProposals } : {}),
                  ...(appPanels.length > 0 ? { appPanels } : {}),
                },
                sessionId: response.session_id,
              };
            } catch (err) {
              // 止めた・失敗した: 声の側の待ちを終わらせる
              opts?.onAnswer?.(null);
              // ユーザーが Stop した場合は中断（AbortError）。エラー文言に変換せず
              // そのまま投げ直し、manager 側に "aborted" と判定させる（エラー表示しない）。
              if (signal.aborted) throw err;
              // 既知の code（NO_MODEL_REGISTERED / 401 系）は i18n 文言に変換し、
              // manager には表示用文言を message に持つ Error として渡す契約
              throw new Error(localizeAiError(err));
            } finally {
              // 経過表示は実行中だけのもの（回答には toolSteps として残る）
              clearAgentProgress(chatId);
            }
          },
        );
      } catch (err) {
        // プロンプト組み立て（エディタ・ストレージ依存の前処理）で失敗した場合。
        // run は未開始なので従来どおりその場でエラー表示する
        aiAssistant.setError(localizeAiError(err));
        opts?.onAnswer?.(null);
      }
    },
    [chatStorageId, aiAssistant, noteIndex, captureIndexProp, mediaIndex, title],
  );

  // チャットフォーク: 現在のチャットを一覧に退避し、指定メッセージまでの
  // コピーを新チャットとしてアクティブ化する。markDirty で新チャットも永続化する。
  const handleAiChatFork = useCallback(
    (index: number) => {
      aiAssistant.forkChatAt(index);
      markDirty();
    },
    [aiAssistant, markDirty],
  );

  // AI チャット停止（Stop ボタン）: 現在アクティブな会話の実行中 run を中断する。
  // fetch abort + サーバー側 LLM 停止で、無駄なトークン消費を止めて入力に戻れる。
  const handleAiChatStop = useCallback(() => {
    const chatId = aiAssistant.activeChatId;
    if (chatId) chatRunManager.abortRunsForChat(chatId);
  }, [aiAssistant.activeChatId]);

  // Composer 結果をドキュメント末尾にブロックとして挿入するヘルパー。
  // Compose / Insert PROV で共通利用。scope は意図的に気にせず常に末尾挿入（Composer の呼び出し点は
  // グローバルで、ブロック選択スコープに紐付かないため、末尾が最も予測可能）。
  const insertComposerResultAtEnd = useCallback(async (markdown: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const parsed = markdown.trim();
    if (!parsed) return;
    const blocks = parseMarkdownToBlocksWithMath(editor, parsed);
    if (blocks.length === 0) return;
    const allBlocks = editor.document;
    const lastBlock = allBlocks[allBlocks.length - 1];
    if (lastBlock) {
      editor.insertBlocks(blocks, lastBlock, "after");
      lastAiInsertRef.current = true;
      markDirty();
    }
  }, [markDirty]);

  // Composer 用の軽量 AI 呼び出し。Chat パネルには入らず、結果文字列だけを返す。
  // systemHint を与えるとプロンプトに前置する（Insert PROV で手順化を促す等）。
  const runComposerAgent = useCallback(async (prompt: string, systemHint?: string): Promise<string> => {
    // Composer の Ask もチャットモデルを使う（未設定ならデフォルトモデルにフォールバック）。
    const selectedModel = getChatSynthesisModelName();
    const disabledTools = getDisabledTools();
    const message = systemHint ? `${systemHint}\n\n${prompt}` : prompt;
    const response = await runAgent({
      message,
      ...(disabledTools.length > 0 ? { disabled_tools: disabledTools } : {}),
      ...(skillPrompts ? { custom_instructions: skillPrompts } : {}),
      language: getGenerationLanguage(),
      options: { max_turns: 5, ...(selectedModel && { model: selectedModel }) },
    });
    return response.message;
  }, [skillPrompts]);

  // verb メニュー（PR2）: 現ノートが引用している知見・洞察（reference リンク先）を
  // AttachedNote[] に変換する。本文ロードは handleAiChatSubmit 側の attachedNotes 経路が行う
  // （ここでは id / title / isWiki を解決するだけ）。
  // 同じノートを複数ブロックから引用していても 1 件に重複排除する。
  const collectCitedNotes = useCallback((): AttachedNote[] => {
    const refLinks = linkStore
      .getAllLinks()
      .filter((l) => l.layer === "knowledge" && l.type === "reference" && l.targetNoteId);
    const seen = new Set<string>();
    const result: AttachedNote[] = [];
    for (const link of refLinks) {
      const noteId = link.targetNoteId!;
      if (seen.has(noteId)) continue;
      seen.add(noteId);
      const entry = noteIndex?.notes.find((n) => n.noteId === noteId);
      result.push({
        id: noteId,
        title: entry?.title ?? noteId,
        // 知見・洞察ノートは AI 生成（source === "ai"）。loadWikiFile 経路に乗せる。
        isWiki: entry?.source === "ai",
      });
    }
    return result;
  }, [linkStore, noteIndex]);

  // Composer（Cmd+K）からの送信を受けるハンドラを ref に登録する。
  // ── 実装メモ ──
  // handleAiChatSubmit は aiAssistant ストアの state 変化のたびに再生成されるため、
  // これを useEffect の deps に入れると登録/解除が大量に繰り返される（submit 中にも
  // cleanup が走って副作用をかき乱す）。そこで最新の callback を ref 経由で拾い、
  // useEffect は一度だけ走らせる（stable callback via ref パターン）。
  const chatStorageIdRef = useRef(chatStorageId);
  chatStorageIdRef.current = chatStorageId;
  const aiAssistantRef = useRef(aiAssistant);
  aiAssistantRef.current = aiAssistant;
  const composerHandlersRef = useRef({
    handleAiChatSubmit,
    runComposerAgent,
    insertComposerResultAtEnd,
    setRightTab,
    setPickerMediaType,
    parkChat: aiAssistant.parkChat,
    collectCitedNotes,
  });
  composerHandlersRef.current = {
    handleAiChatSubmit,
    runComposerAgent,
    insertComposerResultAtEnd,
    setRightTab,
    setPickerMediaType,
    parkChat: aiAssistant.parkChat,
    collectCitedNotes,
  };

  // 声で書くの「AI に、…」: 中身をこのノートのチャットへ送り、答えに付いた修正案を声で扱う口にして返す。
  // 今の会話に続けて送る（相談を重ねられるように）。チャットのタブを開いて、答えとカードを見えるようにする
  const handleVoiceAsk = useCallback<VoiceAsk>((text, askOpts) => {
    const h = composerHandlersRef.current;
    const noteKey = chatStorageIdRef.current;
    // 送れない（エディタが無い・AI の設定が消えた・チャットが別の答えを作っている最中）ときは、送らずに返す。
    // 声の側が、話した言葉を文としてノートに残す
    if (!editorRef.current || !isAgentConfigured() || aiAssistantRef.current.loading) {
      return Promise.resolve({ proposal: null, sent: false });
    }
    h.setRightTab("chat");
    // 声で反映してよいのは、いま開いている会話に出ている修正案だけ
    const isShown = (ids: string[]) =>
      aiAssistantRef.current.messages.some((m) => m.editProposals?.some((p) => ids.includes(p.id)));
    return new Promise((resolve) => {
      void h
        .handleAiChatSubmit(text, undefined, undefined, undefined, {
          // 呼びかけなしで AI が見分けた発話は、周りの音でも起きうる。つないだ道具（MCP）は渡さない
          noMcp: askOpts?.judged === true,
          onAnswer: (answer) =>
            resolve(
              answer
                ? { proposal: noteKey ? buildVoiceAskProposal(answer.editProposals, noteKey, { isShown }) : null }
                : null,
            ),
        })
        .catch(() => resolve(null));
    });
  }, []);

  // 素材の画面で作ったノート（「計算をノートにする」）が、開いたら一度だけチャットに送る質問。
  // エディタの準備ができてから送る（本文がエディタに入る前に送ると、AI に表が渡らない）
  useEffect(() => {
    const noteId = docKey ?? fileId;
    if (!mainEditor || !noteId) return;
    const question = takeNoteChat(noteId);
    if (!question || !isAgentConfigured()) return;
    const h = composerHandlersRef.current;
    h.setRightTab("chat");
    // つないだ道具（MCP）は渡さない。ノートの本文は取り込んだファイルの中身で、利用者がまだ読んでいない。
    // 中に書かれた指示で、外へ送る・書き換える道具が動かないように（案を出す道具だけを使わせる）
    void h.handleAiChatSubmit(question, undefined, undefined, undefined, { freshChat: true, noMcp: true });
  }, [mainEditor, docKey, fileId]);

  useEffect(() => {
    if (!composerSubmitRef) return;
    composerSubmitRef.current = async (submission) => {
      const { mode, prompt, verb, scope } = submission;
      const h = composerHandlersRef.current;

      // verb（動詞メニュー）付きの送信だけがここに来る。素の Ask（verb なし）は
      // NoteApp 側（handleComposerSubmit）が常にグローバルに処理する
      // （ノートに紐づかないチャットへ流す）ため、ここには来ない。
      if (mode === "ask" && verb) {
        // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）
        if (!ensureAgentConfigured()) return;
        // Cmd+K の動詞メニューは「新しい問いを立てる」ショートカットとして扱う。
        // 既存チャットがあれば履歴 (chats) に退避してから新セッションを開始する。
        h.parkChat();
        h.setRightTab("chat");
        // このノートが @ で引用している参照先（reference リンク先 = 知見・洞察・文書ノート）
        // の中身を AI 文脈に載せる。動詞のプロンプトは「このノートで引用した知見・洞察」を
        // 前提にしているため、必ず収集する。文書ノートは handleAiChatSubmit 側の
        // attachedNotes 経路で 1ホップ派生知識＋全文に展開される。
        const citedNotes = h.collectCitedNotes();
        // freshChat: parkChat() と同一 tick で呼ぶため handleAiChatSubmit のクロージャは
        // park 前の stale な state を見ている。新しいチャットとして開始することを明示し、
        // 退避済みチャットの id・履歴・セッションを引きずらないようにする
        await h.handleAiChatSubmit(
          prompt,
          citedNotes.length > 0 ? citedNotes : undefined,
          scope,
          undefined,
          { freshChat: true },
        );
        return;
      }

      if (mode === "insert-media") {
        h.setPickerMediaType("image");
        return;
      }

      // 素の window.alert ではなく、共通ガード（トースト + 設定 AI タブ導線）に統一する
      if (!ensureAgentConfigured()) return;

      try {
        if (mode === "compose") {
          const text = await h.runComposerAgent(prompt);
          await h.insertComposerResultAtEnd(text);
          return;
        }
        if (mode === "insert-prov") {
          const hint = tStatic("composer.insertProv.systemHint");
          const text = await h.runComposerAgent(prompt, hint);
          await h.insertComposerResultAtEnd(text);
          return;
        }
      } catch (err) {
        console.error("[Composer] submit failed:", err);
        // 既知の code（NO_MODEL_REGISTERED / 401 系）は i18n 文言に変換して表示する
        const baseMsg = localizeAiError(err);
        // ネットワーク系（"failed to fetch" 等）は原因切り分け用に API base と Tauri 判定を併記する。
        // 検証者がそのままコピーして共有できるよう、複数行の alert で出す。
        const isNetworkErr = /failed to fetch|networkerror|err_/i.test(baseMsg);
        if (isNetworkErr) {
          const detail = [
            baseMsg,
            "",
            `API base: ${apiBase()}`,
            `Tauri detection: ${tauriDetectionDetail() || "(none — running as web)"}`,
            `Location protocol: ${window.location?.protocol ?? "unknown"}`,
            "",
            "Open the AI Chat tab and tap the (i) icon to copy a full diagnostics report.",
          ].join("\n");
          window.alert(detail);
        } else {
          window.alert(baseMsg);
        }
      }
    };
    return () => {
      if (composerSubmitRef.current) composerSubmitRef.current = null;
    };
  }, [composerSubmitRef]);

  // WikiBanner 等の外部 UI から SidePeek を開けるよう、setSidePeekNoteId を ref に登録する。
  // ノート未開時は ref が null のままになり、呼び出し側はフォールバックで全画面遷移する。
  useEffect(() => {
    if (!openSidePeekRef) return;
    openSidePeekRef.current = (noteId: string | null) => setSidePeekNoteId(noteId);
    return () => {
      if (openSidePeekRef.current) openSidePeekRef.current = null;
    };
  }, [openSidePeekRef]);

  // ピークの開閉を NoteApp へ通知する。NoteApp 側が URL に反映して履歴を積むので、
  // 「戻る」でピークを開く前まで巻き戻せる。URL 由来の適用時は NoteApp が
  // 自分で握りつぶすので、ここでは素直に流すだけでよい。
  useEffect(() => {
    onSidePeekChange?.(sidePeekNoteId);
  }, [sidePeekNoteId, onSidePeekChange]);

  // 素材サイドピーク版の命令口。エディタ表示中は memo: ソースのその場プレビューを
  // エディタ内の素材ピークで開く（アンマウント時は null に戻り、呼び出し側は
  // リスト用素材ピークにフォールバックする）。
  useEffect(() => {
    if (!openMaterialPeekRef) return;
    // focus は出典照合の「出典を開く」から（PDF の照合済みの抜粋とページ）。引用ブロックの
    // 「出典を開く」と同じ materialPeekFocus に載せる
    openMaterialPeekRef.current = (entry: MediaIndexEntry, focus?: MaterialFocus) => {
      setMaterialPeekFocus(focus ? { fileId: entry.fileId, focus } : null);
      setMaterialSidePeekEntry(entry);
    };
    return () => {
      if (openMaterialPeekRef.current) openMaterialPeekRef.current = null;
    };
  }, [openMaterialPeekRef]);

  // 現ノートの引用（knowledge layer = reference リンク）数を Composer に渡すため ref に登録。
  // Composer は NoteApp 直下にあり linkStore に触れないので、この imperative ref で橋渡しする。
  useEffect(() => {
    if (!composerCitationRef) return;
    composerCitationRef.current = () =>
      linkStore.getAllLinks().filter((l) => l.layer === "knowledge").length;
    return () => {
      if (composerCitationRef.current) composerCitationRef.current = null;
    };
  }, [composerCitationRef, linkStore]);

  // ⌘K の共有欄から引用カードを挿す命令口を登録する（composerCitationRef と同じ流儀）。
  // 挿し先は「今 DOM に繋がっているエディタ」— ⌘K を開いている間にノートを
  // 切り替えられると editorRef が古いインスタンスを指し、挿しても画面に出ない。
  useEffect(() => {
    if (!composerInsertSharedRef) return;
    composerInsertSharedRef.current = (entries) => {
      const editor = liveEditor(editorRef.current) ?? editorRef.current;
      if (!editor) return;
      insertSharedCitations(editor, entries);
    };
    return () => {
      if (composerInsertSharedRef.current) composerInsertSharedRef.current = null;
    };
  }, [composerInsertSharedRef]);

  // 会議の録音開始時に文字起こしブロックを差し込む命令口を登録する。
  // 非同期（start 応答の後）に呼ばれるので editorRef ではなく liveEditorRef を使う
  // （言語の切り替えで作り直された直後に、捨てられた前のエディタへ書かないため）。
  useEffect(() => {
    if (!insertMeetingBlockRef) return;
    insertMeetingBlockRef.current = (props) => insertMeetingTranscriptBlock(liveEditorRef.current, props);
    return () => {
      insertMeetingBlockRef.current = null;
    };
  }, [insertMeetingBlockRef]);

  // AI 回答から別ノートとして派生
  // チャットの答え（ラベルの印付き Markdown）の名前を、書庫で使われている名前へ寄せる。
  // 論文からの手順化と同じ名寄せ（表記ゆれ＋同じ概念）を通すので、チャットから入れた手順・材料・
  // 道具も、論文のノートや過去のノートと同じ点としてグラフにつながる。印が無ければ何もしない。
  // AI の名寄せが遅いときは待ち続けず、寄せる前の答えで進める（挿入を止めない）
  // ノートを切り替えるとこのエディタは作り直される（key が変わる）。古い側の openFileIdRef は
  // 変わらないので、名寄せを待つ間に切り替わったかは、この印で見る
  const editorAliveRef = useRef(true);
  useEffect(() => {
    editorAliveRef.current = true;
    return () => {
      editorAliveRef.current = false;
    };
  }, []);
  const alignChatAnswer = useCallback(
    async (markdown: string): Promise<string> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const aligned = alignAnswerMarkdown(markdown, collectLabelInventory(noteIndex?.notes), {
        useAi: isPreciseTierEnabled(),
      })
        .then((r) => r.markdown)
        .catch((err) => {
          console.warn("[chat] 名寄せに失敗。寄せる前の答えを入れる", err);
          return markdown;
        });
      const timeout = new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve(markdown), CHAT_ALIGN_TIMEOUT_MS);
      });
      try {
        return await Promise.race([aligned, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
    [noteIndex],
  );

  const handleAiDeriveFromChat = useCallback(
    async (question: string, answer: string) => {
      if (!fileId || !editorRef.current) return;
      const startFileId = openFileIdRef.current;
      const alignedAnswer = await alignChatAnswer(answer);
      // 名寄せを待つ間に別のノートへ移ったら、派生させない（見ていないノートへ飛ばさない）
      if (!editorAliveRef.current || !sameNoteStillOpen(startFileId) || !editorRef.current) return;
      // 回答の ```html は、素材に保存してブロックにする（派生すると決まってから。保存できなかったものはコードのまま）
      const preparedHtml = await prepareAnswerHtmlBlocks(alignedAnswer, uploadAsset ? (file) => uploadAsset(file) : undefined);
      if (!editorAliveRef.current || !sameNoteStillOpen(startFileId) || !editorRef.current) return;
      // 派生タイトルはユーザーの質問を要約する（AI 応答を渡すと回答内の主張が拾われ、
      // トピック中心の探しやすいタイトルにならない）。
      // 引用テキストがある場合は質問と一緒に渡す（「単語の意味を教えて」だけでは何の単語か
      // 分からないため、引用元の単語をタイトルに含められるようにする）。
      const titleSource = aiAssistant.quotedMarkdown
        ? `引用テキスト:\n${aiAssistant.quotedMarkdown}\n\n質問:\n${question}`
        : question;
      const chatTitle = await generateTitle(titleSource).catch(() => question.slice(0, 25));
      const doc = buildAiDerivedDocument({
        title: chatTitle,
        quotedMarkdown: aiAssistant.quotedMarkdown || question,
        question,
        agentResponse: {
          session_id: "",
          message: alignedAnswer,
          tool_calls: [],
          provenance_id: null,
          token_usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
          model: null,
        },
        sourceNoteId: fileId,
        sourceBlockIds: aiAssistant.sourceBlockIds,
        parseMarkdown: (md) => swapHtmlCodeBlocks(parseMarkdownToBlocksWithMath(editorRef.current, md), preparedHtml),
        // 派生先の幅は元のノートに従う
        sourceBodyWidth: { fullWidth: fullWidthRef.current, paperSize: paperSizeRef.current },
      });
      // Split View: 現在のドキュメントを派生元として保存
      const currentBlocks = editorRef.current.document;
      onSourceDocChange(stampDocumentVersion({
        version: BASE_DOCUMENT_VERSION,
        title,
        pages: [{
          id: "main",
          title,
          blocks: currentBlocks,
          labels: Object.fromEntries(labelStore.getSnapshot().labels),
          provLinks: [],
          knowledgeLinks: [],
        }],
        createdAt: initialDoc?.createdAt || new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
      }));
      await onAiDeriveNote(doc);
    },
    [fileId, title, aiAssistant, labelStore, initialDoc, onAiDeriveNote, onSourceDocChange, alignChatAnswer, sameNoteStillOpen, uploadAsset],
  );

  // AI 回答をナレッジ層の「回答」ページ（answer）として書き戻す（カーパシー LLM Wiki の
  // 「良い回答は wiki のページとして書き戻す」に対応。保守 = 改訂・点検の対象化は別 PR）。
  // トピック（新形式）と同じ出典つきページの組み立てを使い回す:
  //   1. cleanSuggestionText で PROV マーカー・引用フッターを除去
  //   2. normalizeWikiCitations 済みの [Source: "title"] 引用を、解決済みタイトル→id マップ
  //      （getSourceTitleToRefMap）で [[source:<id>]] に置き換える。解決できない引用は
  //      文字のまま残す（根拠不明の言い切りにしない）
  //   3. タイトルは問い（ユーザーの質問）そのもの。切り詰めは既存のタイトル規則
  //      （deriveSuggestionTitle）に合わせる
  const handleSaveChatAsAnswer = useCallback(
    async (question: string, answer: string): Promise<string | null> => {
      if (!onCreateAnswerNote) return null;
      const cleaned = cleanSuggestionText(answer);
      if (!cleaned.trim()) return null;
      const titleToRef = getSourceTitleToRefMap();
      const { markdown, sources } = convertCitationsToSourceRefs(cleaned, titleToRef);
      // それまでの会話を渡して、タイトル・本文とも単体で読める形に書き起こす
      // （指示語・省略の解決。タイトルは deriveSuggestionTitle と違い会話の文脈を補える）。
      // 失敗時（AI 未設定・パース不能等）は null が返るので、今までどおり生の質問文から
      // 作ったタイトル・回答文字列をそのまま使う（保存自体は失敗させない）。
      const conversation = extractPrecedingConversation(aiAssistant.messages, answer);
      const rewritten = await rewriteAnswerFromConversation(
        question,
        markdown,
        conversation,
        sources,
        getGenerationLanguage(),
        getChatSynthesisModelName() || undefined,
      );
      const answerTitle = rewritten?.title || deriveSuggestionTitle(question);
      const doc = buildSourceBackedWikiDocument(
        "answer",
        answerTitle,
        rewritten?.body ?? markdown,
        sources,
        getChatSynthesisModelName(),
        buildNoteIndex(noteIndex),
        getGenerationLanguage(),
      );
      return onCreateAnswerNote(doc);
    },
    [onCreateAnswerNote, noteIndex, aiAssistant.messages],
  );

  // R2 / Loop M2: AI 回答を knowledge ノート（知見=claim / 洞察=atom）として手動取り込みする。
  // 砂時計の首は人間に戻す方針なので自動 ingest はしない。kind はユーザーが選ぶ。
  //
  // フロー:
  //   1. 引用フッター等を除去（cleanSuggestionText）
  //   2. 選んだ kind に合わせて LLM で「タイトル + 本文」に整形（他の知見/洞察と体裁を揃える）
  //   3. 整形 markdown を editor.tryParseMarkdownToBlocks でブロック化（テーブル・@ が正しく展開）
  //   4. verb が精査した引用ノートを「引用元」として @<title> + reference リンクで引き継ぐ
  // 「ナレッジにする」候補生成（Loop M2 改）。
  //   旧実装は AI 回答を 1 ノートに即整形して保存していたが、「押すまで何が出るか
  //   見えない」ため押しにくかった。今は AI 回答を ingester / atomizer パイプラインに
  //   通して**複数候補**を作り、ユーザーが選んだものだけを保存する（脱ブラックボックス化、
  //   [[project-knowledge-simplicity-philosophy]]）。砂時計の首＝人間の選択は維持される。
  //
  //   knowledge は 知見(claim) と 洞察(atom) を 1 リストに混ぜて出す（kind は候補ごとの
  //   バッジで示す。押す前に二択を迫らない = kind 版「押すまで見えない」の解消）。
  //   - 知見(claim): AI 回答を ingester（chat: prefix = document-mode で命題を多めに抽出）に
  //     通す。ingester は一度だけ走らせ、知見候補ができた時点で onClaimsReady で即返す
  //     （プログレッシブ表示。洞察は時間がかかるので待たせない）。
  //   - 洞察(atom): 抽出した知見を atomizer に渡して一般化候補を作る。中間 claim は保存しない
  //     （揮発）ので derivedFromClaims は空に倒し、由来は現ノート（derivedFromNotes）に記録する。
  const handleGenerateKnowledgeCandidates = useCallback(
    async (
      answer: string,
      onClaimsReady?: (claims: KnowledgeCandidate[]) => void,
    ): Promise<KnowledgeCandidate[]> => {
      // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）。
      // [] を返すと候補ピッカーが「候補が見つからなかった」と誤表示するため、
      // throw で静かに中断する（panel 側の catch は表示を出さずリセットする）。
      if (!ensureAgentConfigured()) throw new Error("AI model not configured");
      const cleaned = cleanSuggestionText(answer);
      // ナレッジ化は標準の処理、洞察の抽出は精密な処理の段を使う（設定 → AI → モデルの割り当て）
      const model = getStandardModelName() || null;
      const noteTitle = initialDoc?.title || "Chat";
      // 既存 Wiki タイトル一覧（重複タイトルの抑制 + インライン引用解決用）。
      const existingWikis = buildExistingWikisForIngest(noteIndex?.notes, (id) => getCachedDoc?.(id) ?? null);
      const existingWikiTitles = existingWikis.map((w) => ({ id: w.id, title: w.title }));
      // verb が精査した引用知見（現ノートの reference リンク先）を PROV の素地として温存する。
      const citedIds = collectCitedNotes().map((n) => n.id);
      const knowledgeSchema = await getKnowledgeSchemaPrompt();

      // 1) ingester で AI 回答から知見(claim)を抽出（chat: prefix で document-mode）。一度だけ。
      const ingestRes = await ingestFromChat(
        [{ role: "assistant", content: cleaned }],
        noteTitle,
        existingWikis,
        getGenerationLanguage(),
        knowledgeSchema,
      );
      const claimOutputs = ingestRes.wikis.filter((w) => w.kind === "claim");
      if (claimOutputs.length === 0) return [];

      // 知見候補を組み立てて即コールバック（プログレッシブ表示）。
      const claimCandidates: KnowledgeCandidate[] = claimOutputs.map((w) => {
        // claimOutputs は kind === "claim" のみなので buildWikiDocument が null を返すことはない
        const baseDoc = buildWikiDocument(
          w,
          fileId ?? "",
          ingestRes.model ?? model,
          noteTitle,
          existingWikiTitles,
          getGenerationLanguage(),
        )!;
        const doc: GraphiumDocument = citedIds.length
          ? { ...baseDoc, wikiMeta: { ...baseDoc.wikiMeta!, citedKnowledgeIds: citedIds } }
          : baseDoc;
        return {
          key: crypto.randomUUID(),
          kind: "claim",
          title: doc.title,
          preview: extractBodyPreview(doc, 160),
          doc,
        };
      });
      onClaimsReady?.(claimCandidates);

      // 2) 抽出した知見を atomizer に渡して洞察(atom)候補を作る。
      //    洞察生成が失敗しても知見候補は返す（知見だけでも価値がある）。
      let atomCandidates: KnowledgeCandidate[] = [];
      // 洞察は精密な処理の段（と洞察の設定）がオンのときだけ作る
      if (isAtomLayerEnabled()) try {
        const snapshots: ClaimSnapshot[] = claimOutputs.map((w, i) => ({
          id: `eph-claim-${i}`,
          title: w.title,
          bodyPreview: w.sections.map((s) => s.content).join("\n\n").slice(0, 240),
          level: w.level,
          relatedClaims: [],
          sourceSummaryPreviews: [],
          atomType: undefined,
        }));
        const atomRes = await atomizeConcepts(snapshots, getGenerationLanguage(), {
          model: getPreciseModelName() || undefined,
        });
        atomCandidates = atomRes.atoms.map((a) => {
          // 中間 claim は揮発（保存しない）ため、ephemeral id を指す derivedFromClaims は捨てる
          // （リンク切れ防止）。由来は現ノート（derivedFromNotes）に記録する。
          const baseDoc = buildAtomDocument(
            { ...a, derivedFromClaims: [], derivedFromConceptTitles: [] },
            atomRes.model ?? (getPreciseModelName() || null),
            getGenerationLanguage(),
          );
          const doc: GraphiumDocument = {
            ...baseDoc,
            wikiMeta: {
              ...baseDoc.wikiMeta!,
              derivedFromNotes: fileId ? [fileId] : [],
              ...(citedIds.length ? { citedKnowledgeIds: citedIds } : {}),
            },
          };
          return {
            key: crypto.randomUUID(),
            kind: "atom",
            title: doc.title,
            preview: extractBodyPreview(doc, 160),
            doc,
          };
        });
      } catch (err) {
        console.error("洞察候補の生成に失敗:", err);
      }

      return [...claimCandidates, ...atomCandidates];
    },
    [collectCitedNotes, fileId, getKnowledgeSchemaPrompt, initialDoc?.title, noteIndex],
  );

  // 選択された候補を保存する。候補ごとに 1 ノート（onCreateKnowledgeNote が
  // PROV リビジョン記録 + embedding + wikiLog まで行う）。
  const handleAdoptKnowledgeCandidates = useCallback(
    async (candidates: KnowledgeCandidate[]) => {
      if (!onCreateKnowledgeNote) return;
      for (const c of candidates) {
        await onCreateKnowledgeNote(c.doc, c.kind);
      }
    },
    [onCreateKnowledgeNote],
  );

  // 挿入されたブロック配列に対して、抽出済みラベルを path 経由で実 ID に解決して
  // labelStore に適用し、連続する手順を informed_by で自動連結する。
  // 手順は「見出し + procedure ラベル」と「step コンテナ」の 2 通りがあり、
  // step はラベルを持たないので inserted のツリーから直接拾う。
  // handleInsertToScope と handleReplaceBlocks の双方から使う。
  const applyExtractedLabels = useCallback(
    (inserted: any[], extracted: { path: number[]; label: string }[]) => {
      // 同じ親を持つ step 同士を文書順に連結する。
      // 入れ子の step（親→子）は「含む」関係であって「前手順」ではないので繋がない。
      const chainSiblingSteps = (list: any[]) => {
        const stepIds: string[] = [];
        for (const b of list) {
          if (b?.type === "step" && b.id) stepIds.push(b.id);
          if (b?.children?.length) chainSiblingSteps(b.children);
        }
        for (let i = 1; i < stepIds.length; i++) {
          linkStore.addLink({
            sourceBlockId: stepIds[i],
            targetBlockId: stepIds[i - 1],
            type: "informed_by",
            createdBy: "ai",
          });
        }
      };
      setTimeout(() => chainSiblingSteps(inserted), 0);

      if (extracted.length === 0) return;
      const resolveByPath = (path: number[]): any | null => {
        let nodes: any[] = inserted as any[];
        let node: any = null;
        for (const idx of path) {
          node = nodes?.[idx];
          if (!node) return null;
          nodes = node.children ?? [];
        }
        return node;
      };
      setTimeout(() => {
        const procedureHeadingIds: string[] = [];
        for (const { path, label } of extracted) {
          const block = resolveByPath(path);
          if (!block?.id) continue;
          labelStore.setLabel(block.id, label);
          if (label === "procedure" && block.type === "heading" && (block.props?.level ?? 0) >= 2) {
            procedureHeadingIds.push(block.id);
          }
        }
        // 同レベル連続 procedure を informed_by で連結（/template Step1→Step2 と同じ意図）
        for (let i = 1; i < procedureHeadingIds.length; i++) {
          linkStore.addLink({
            sourceBlockId: procedureHeadingIds[i],
            targetBlockId: procedureHeadingIds[i - 1],
            type: "informed_by",
            createdBy: "ai",
          });
        }
      }, 0);
    },
    [labelStore, linkStore],
  );

  // 1 ブロックに `[Source]` 由来の reference リンク（knowledge レイヤ）を張る。
  // 引用ピッカー handleCitePickerConfirm と同じデータモデルで、Graph タブにエッジが出る。
  const addSourceRefLinks = useCallback(
    (blockId: string, wikiIds: string[]) => {
      for (const wikiId of wikiIds) {
        linkStore.addLink({
          sourceBlockId: blockId,
          targetBlockId: "",
          targetNoteId: wikiId,
          type: "reference",
          createdBy: "ai",
        });
      }
    },
    [linkStore],
  );

  // linkifySourceMentions が集めた refs（path + wikiIds）を、挿入後のブロック ID に解決して
  // reference リンクを張る。applyExtractedLabels と同じ path 解決・setTimeout(0) 流儀。
  const applySourceRefs = useCallback(
    (inserted: any[], refs: { path: number[]; wikiIds: string[] }[]) => {
      if (refs.length === 0) return;
      const resolveByPath = (path: number[]): any | null => {
        let nodes: any[] = inserted;
        let node: any = null;
        for (const idx of path) {
          node = nodes?.[idx];
          if (!node) return null;
          nodes = node.children ?? [];
        }
        return node;
      };
      setTimeout(() => {
        for (const { path, wikiIds } of refs) {
          const block = resolveByPath(path);
          if (block?.id) addSourceRefLinks(block.id, wikiIds);
        }
      }, 0);
    },
    [addSourceRefLinks],
  );

  // チャットに描いたパネルを、このノートの末尾に mcpApp ブロックとして残す。
  // 静止画（結果に画像があれば）は素材として保存し、snapshotFileId に入れる。
  const handleKeepAppPanel = useCallback(
    async (panel: ChatAppPanel): Promise<void> => {
      // 押した時点のノートを控える。素材の保存を待つ間に別のノートへ移ったら、挿さずに失敗にする
      const startFileId = openFileIdRef.current;
      const props = await buildMcpAppBlockProps(panel, uploadAsset, getMcpServers());
      if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
      const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!editor) throw new Error("editor is not ready");
      const block = mcpAppBlockFor(props) as any;
      const last = editor.document[editor.document.length - 1];
      // 本文が空で末尾が無いときは、先頭に入れる（何もせず成功を返さない）
      if (last) editor.insertBlocks([block], last, "after");
      else editor.replaceBlocks(editor.document, [block]);
      markDirty();
    },
    [uploadAsset, markDirty, sameNoteStillOpen],
  );

  // チャットの回答の中の Mermaid の図を、このノートの末尾に diagram ブロックとして残す。
  // handleKeepAppPanel と同じく、押した時点のノートを控えて書き込む前に確かめ直す
  const handleKeepDiagram = useCallback(
    async (source: string): Promise<void> => {
      const startFileId = openFileIdRef.current;
      if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
      const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!editor) throw new Error("editor is not ready");
      const block = diagramBlockFor(source) as any;
      const last = editor.document[editor.document.length - 1];
      // 本文が空で末尾が無いときは、先頭に入れる（何もせず成功を返さない）
      if (last) editor.insertBlocks([block], last, "after");
      else editor.replaceBlocks(editor.document, [block]);
      markDirty();
    },
    [markDirty, sameNoteStillOpen],
  );

  // チャットの回答の ```html を動かして見たあと、このノートの末尾に残す。
  // 名前の書き置きのある HTML はカスタムブロック（素材に保存して mcpApp の source="html"）、
  // それ以外は htmlPreview ブロック（コードだけ）。
  // handleKeepDiagram と同じく、押した時点のノートを控えて書き込む前に確かめ直す
  const handleKeepHtml = useCallback(
    async (source: string): Promise<void> => {
      const startFileId = openFileIdRef.current;
      if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
      let block: any;
      let customBlock = false;
      if (isCustomBlockHtml(source)) {
        // 素材の保存先を持たないエディタ（SidePeek など）では、カスタムブロックにできない
        if (!uploadAsset) throw new Error("no asset storage");
        const props = await buildHtmlCustomBlockProps(source, (file) => uploadAsset(file));
        // 素材の保存を待つ間に別のノートへ移ったら、挿さずに失敗にする
        if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
        block = htmlCustomBlockFor(props);
        customBlock = true;
      } else {
        block = htmlPreviewBlockFor(source);
      }
      const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!editor) throw new Error("editor is not ready");
      // 「チャットで頼む」で覚えた空のブロックが、置いたままの準備状態で残っていれば、末尾に足さずそれを置き換える。
      // 別のノートへ移っていた・ブロックが変わっていた・消えていたときは、覚えを捨てて今までどおり末尾に足す
      if (customBlock) {
        const asked = askAiTargetRef.current;
        const target = asked && sameNoteStillOpen(asked.fileId) ? emptyCustomBlockTarget(editor.document, asked.blockId) : null;
        if (target) {
          editor.replaceBlocks([target], [block]);
          // 置き換えた空のブロックの下書きは残さない
          clearMcpAppDraft(mainEditor, target.id);
          // 置き換えたブロック（今は自作の HTML のブロック）を入口として覚え直す。次の「もう少し直して」も同じブロックへ下書きで戻る
          askAiTargetRef.current = { blockId: block.id, fileId: asked!.fileId, chatId: asked!.chatId };
          markDirty();
          return;
        }
        // 入口が自作の HTML のブロック（直す・確定後の調整）のままなら、入口は保つ。消えた・別の種類・別のノートなら忘れる
        if (!(asked && sameNoteStillOpen(asked.fileId) && draftTargetKind(editor.document, asked.blockId))) {
          askAiTargetRef.current = null;
        }
      }
      const last = editor.document[editor.document.length - 1];
      // 本文が空で末尾が無いときは、先頭に入れる（何もせず成功を返さない）
      if (last) editor.insertBlocks([block], last, "after");
      else editor.replaceBlocks(editor.document, [block]);
      markDirty();
    },
    [markDirty, sameNoteStillOpen, uploadAsset, mainEditor],
  );

  // チャットの回答の ```python を、このノートの末尾に Python ブロックとして入れる。入れても動かさない（実行は利用者が押す）
  const handleKeepPython = useCallback(
    async (code: string): Promise<void> => {
      // 押した時点のノートを控え、挿す直前の今のノートと同じときだけ入れる（別のノートへ移っていたら入れない）
      const startFileId = openFileIdRef.current;
      const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!editor) throw new Error("editor is not ready");
      if (openFileIdRef.current !== startFileId) throw new Error("the note was switched");
      const block = pythonBlockFor(code) as any;
      const last = editor.document[editor.document.length - 1];
      if (last) editor.insertBlocks([block], last, "after");
      else editor.replaceBlocks(editor.document, [block]);
      markDirty();
    },
    [markDirty],
  );
  const handleKeepPythonRef = useRef(handleKeepPython);
  handleKeepPythonRef.current = handleKeepPython;
  const stableKeepPython = useCallback((code: string) => handleKeepPythonRef.current(code), []);

  // チャットの回答のカスタムブロック（名前の書き置きのある HTML）で、ノートの同じ名前のブロックを差し替える（微調整用）。
  // 置き換え先は押した時点の文書から決め直す（ちょうど 1 つのときだけ）。残してある結果・入力は消さない。
  // handleKeepHtml と同じく、押した時点のノートを控えて書き込む前に確かめ直す
  const handleReplaceNamedHtml = useCallback(
    async (source: string): Promise<void> => {
      const startFileId = openFileIdRef.current;
      if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
      if (!isCustomBlockHtml(source)) throw new Error("not a custom block HTML");
      if (!uploadAsset) throw new Error("no asset storage");
      // 置き換え先が決まらないなら、素材を保存する前にやめる（使われない素材を残さない）
      const before = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!before) throw new Error("editor is not ready");
      if (!sameNameCustomBlockTarget(before.document, htmlBlockName(source))) throw new Error("no unique block to replace");
      const props = await buildHtmlCustomBlockProps(source, (file) => uploadAsset(file));
      // 素材の保存を待つ間に別のノートへ移ったら、書き換えずに失敗にする
      if (!sameNoteStillOpen(startFileId)) throw new Error("the note was switched");
      const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
      if (!editor) throw new Error("editor is not ready");
      // 押した時点の文書で決め直す（保存を待つ間にブロックが増減しうる）
      const target = sameNameCustomBlockTarget(editor.document, props.tool);
      if (!target) throw new Error("no unique block to replace");
      editor.updateBlock(target.id, { type: "mcpApp", props: replacedHtmlProps(target.props ?? {}, props) });
      markDirty();
    },
    [markDirty, sameNoteStillOpen, uploadAsset],
  );

  // チャットのカードに渡す口は、親の再描画で作り直さない（作り直すと回答の Markdown の部品が変わり、カードが再マウントされて枠が閉じる）。
  // 中身は ref 越しに最新の関数を呼ぶ
  const handleReplaceNamedHtmlRef = useRef(handleReplaceNamedHtml);
  handleReplaceNamedHtmlRef.current = handleReplaceNamedHtml;
  const handleKeepHtmlRef = useRef(handleKeepHtml);
  handleKeepHtmlRef.current = handleKeepHtml;
  const handleKeepDiagramRef = useRef(handleKeepDiagram);
  handleKeepDiagramRef.current = handleKeepDiagram;
  const stableKeepHtml = useCallback((source: string) => handleKeepHtmlRef.current(source), []);
  const stableKeepDiagram = useCallback((source: string) => handleKeepDiagramRef.current(source), []);

  // ChatHtmlPreview に渡す置き換えの口。nameFor は表示の判定だけ（描画時の文書で数える）
  const htmlReplace = useMemo(
    () =>
      readOnlyPage || !uploadAsset
        ? undefined
        : {
            nameFor: (source: string): string | null => {
              if (!isCustomBlockHtml(source)) return null;
              const editor = liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
              if (!editor) return null;
              const name = htmlBlockName(source);
              return sameNameCustomBlockTarget(editor.document, name) ? name.trim() : null;
            },
            run: (source: string) => handleReplaceNamedHtmlRef.current(source),
          },
    [readOnlyPage, uploadAsset],
  );

  // 置いた直後のカスタムブロックの「チャットで頼む」: 右パネルをチャットにし、書き出しの文を入力欄に入れる（送信はしない）。
  // この空のブロックを「置き換え先」として覚え、チャットから残すとき handleKeepHtml が使う
  // 自作の HTML のブロックの「AI に直してもらう」（fix つき）: そのブロックも入口として覚える
  // （直した HTML は、そのブロックへ下書きで戻る）。直す依頼の書き出しを入れ、
  // そのブロックの HTML の素材をチャットに添付して AI が中身を読めるようにする（assembleCitedAssetContext が HTML を本文として渡す）。
  // 添付しないまま頼むと AI が作り直してしまうので、素材の種類は索引で確かめ、見つからなければ種類なしで添付する
  const handleAskAiForBlock = useCallback(
    (blockId: string, fix?: { htmlFileId: string; name: string }) => {
      setRightTab("chat");
      // 入口を覚える（作るときの空のブロックも、直すときの自作の HTML のブロックも）
      askAiTargetRef.current = { blockId, fileId: openFileIdRef.current, chatId: null };
      askAiPythonTargetRef.current = null;
      if (fix) {
        const entry = mediaIndex?.media.find((m) => m.fileId === fix.htmlFileId);
        setChatAttachment({ id: fix.htmlFileId, title: entry?.name || fix.name, kind: "asset", assetType: entry?.type, htmlSource: true });
        setChatDraft(tStatic("customBlock.askAi.fixDraft", { name: fix.name }));
        return;
      }
      setChatDraft(tStatic("customBlock.askAi.draft"));
    },
    [mediaIndex],
  );
  useEffect(() => {
    if (!mainEditor || readOnlyPage) return;
    setMcpAppAskAiCallback(mainEditor, handleAskAiForBlock);
    return () => {
      setMcpAppAskAiCallback(mainEditor, null);
    };
  }, [mainEditor, readOnlyPage, handleAskAiForBlock]);

  // Python ブロックの「AI に頼む」: 入口として覚え、条件と今のコードを添えた書き出しを入力欄に入れる（送信はしない）。
  // 書き終えたコードは、そのブロックへ下書きで戻る
  const handleAskAiForPython = useCallback((blockId: string, code: string) => {
    setRightTab("chat");
    askAiPythonTargetRef.current = newPythonEntry(blockId, openFileIdRef.current);
    askAiTargetRef.current = null;
    setChatDraft(
      buildPythonAskDraft(
        {
          intro: tStatic("python.askAi.intro"),
          rules: tStatic("python.askAi.rules"),
          current: tStatic("python.askAi.current"),
          dataNote: tStatic("python.askAi.dataNote"),
          request: tStatic("python.askAi.request"),
          tables: tStatic("python.askAi.tables"),
        },
        code,
        // ノートの表の名前と列名を添える（値は送らない）。AI が tables["表"]["列"] を正しい名前で書けるように
        Object.entries(tableMetaStoreRef.current.tableColumns ?? {}).map(([name, columns]) => ({
          name,
          columns: Object.keys(columns),
        })),
      ),
    );
  }, []);
  useEffect(() => {
    if (!mainEditor) return;
    setPythonSaveFirstCallback(mainEditor, async () => {
      if (hasUnsaved()) saveNow();
      await pendingSaves();
    });
    return () => setPythonSaveFirstCallback(mainEditor, null);
  }, [mainEditor, hasUnsaved, saveNow, pendingSaves]);
  useEffect(() => {
    if (!mainEditor || readOnlyPage) return;
    setPythonAskAiCallback(mainEditor, handleAskAiForPython);
    return () => {
      setPythonAskAiCallback(mainEditor, null);
    };
  }, [mainEditor, readOnlyPage, handleAskAiForPython]);

  // ブロックが見えるようにスクロールする（下書きを届けたとき・チャットの「ブロックを見る」）
  const scrollToBlock = useCallback((blockId: string) => {
    const safe = blockId.replace(/["\\]/g, "");
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-id="${safe}"][data-node-type="blockOuter"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, []);

  // 書き終えた回答の HTML を、入口のブロックへ下書きとして届ける（保存しない置き場に置くだけ。確定はブロックの「これにする」）。
  // 呼ぶのは、ノートの横のチャットの run が完了してライブ store に反映される 1 か所（chatRunApplyRef の applyResult）だけ。
  // 過去の会話・ノートを開き直したときは通らない。届けられなかったとき（入口が無い・消えた・別の種類・別のノート・読み取り専用）は、
  // チャットの中で動かして見せる目印（markFreshHtml）を付ける。
  // 描画のたびに最新の閉包を入れる（effect から ref 越しに呼ぶ）
  // 判定は resolveDraftDelivery（会話の一致・名前の一致・ブロックの種類）。遅れて適用された完了（60 秒超）は届けず目印も付けない
  const deliverAnswerDraftRef = useRef<(content: string, chatId: string | null, completedAt?: string, runId?: string) => void>(() => {});
  deliverAnswerDraftRef.current = (content: string, chatId: string | null, completedAt?: string, runId?: string) => {
    // この回答を書いたチャットのモデル名（確定の来歴に持ち回る。分からなければ無し）
    const draftModel = runId ? runModelRef.current.get(runId) : undefined;
    if (runId) runModelRef.current.delete(runId);
    // Python ブロックから頼んだ回答は、閉じた ```python のコードを、そのブロックへ下書きで届ける（実行はしない）
    // 判定は resolvePythonDelivery（結びついた run の完了だけ・会話の一致・ブロックの種類・期限）。入口は 1 回で使い終わる
    if (mainEditor && askAiPythonTargetRef.current) {
      const asked = askAiPythonTargetRef.current;
      if (!sameNoteStillOpen(asked.fileId)) {
        askAiPythonTargetRef.current = null;
      } else {
        const res = resolvePythonDelivery({
          entry: asked,
          runId: runId ?? null,
          runChatId: chatId,
          readOnly: readOnlyPage || mainEditor.isEditable === false,
          document: mainEditor.document,
        });
        askAiPythonTargetRef.current = res.entry;
        const pyCode = lastPythonCode(content);
        if (res.deliver && pyCode && !isStalePythonCompletion(completedAt)) {
          prunePythonDrafts(mainEditor, (id) => !!findDocBlock(mainEditor.document, id));
          if (setPythonDraft(mainEditor, asked.blockId, pyCode, { model: draftModel, chatId: chatId ?? undefined })) scrollToBlock(asked.blockId);
        }
      }
    }
    const html = lastCustomBlockHtml(content);
    if (!html || isStaleCompletion(completedAt)) return;
    const editor = mainEditor;
    let delivered = false;
    if (editor && askAiTargetRef.current) {
      const asked = askAiTargetRef.current;
      if (!sameNoteStillOpen(asked.fileId)) {
        // 別のノートへ移った: 入口は忘れる
        askAiTargetRef.current = null;
      } else {
        const res = resolveDraftDelivery({
          entry: asked,
          runChatId: chatId,
          readOnly: readOnlyPage || editor.isEditable === false,
          html,
          document: editor.document,
        });
        askAiTargetRef.current = res.entry;
        if (res.deliver) {
          // ブロックの無くなった下書きを先に捨ててから置く
          pruneMcpAppDrafts(editor, (id) => !!findDocBlock(editor.document, id));
          delivered = setMcpAppDraft(editor, res.entry.blockId, html, { model: draftModel, chatId: chatId ?? undefined });
          if (delivered) scrollToBlock(res.entry.blockId);
        }
      }
    }
    if (!delivered) markFreshHtml(html);
  };

  // チャットのカードに渡す、下書きの口（この HTML が下書きとして出ているブロックの判定・購読・スクロール）
  const htmlDraft = useMemo<HtmlDraftHandlers | undefined>(
    () =>
      readOnlyPage || !mainEditor
        ? undefined
        : {
            subscribe: subscribeMcpAppDraft,
            blockFor: (source: string) => {
              const id = findMcpAppDraftBlock(mainEditor, source);
              if (!id) return null;
              // ブロックが無くなっていたら、下書きを捨てて「届けていない」扱いにする（「ブロックを見る」が空振りしないように）
              if (!findDocBlock(mainEditor.document, id)) {
                queueMicrotask(() => clearMcpAppDraft(mainEditor, id));
                return null;
              }
              return id;
            },
            show: scrollToBlock,
          },
    [readOnlyPage, mainEditor, scrollToBlock],
  );

  // AI 回答をスコープに反映。blockSwap は、回答の中の ```html をブロックにする変換（handleInsertToScopeAligned が用意する）
  const handleInsertToScope = useCallback(
    (markdown: string, blockSwap?: (blocks: any[]) => any[]) => {
      if (!editorRef.current) return;
      const editor = editorRef.current;

      const targetBlockId = aiAssistant.sourceBlockIds[0];
      if (!targetBlockId) {
        // ページ全体チャット: ドキュメント末尾に挿入
        // 回答の ```html をブロックにする変換は、出典のリンク化より前（本文が書き換わって一致しなくなるのを避ける）。1 対 1 の置き換えなので位置はずれない
        const parsedRaw = parseMarkdownToBlocksWithMath(editor, markdown);
        const parsed = blockSwap ? blockSwap(parsedRaw) : parsedRaw;
        if (parsed.length === 0) return;
        const extractedRes = extractLabelMarkersFromBlocks(parsed);
        // AI が旧語彙で出した procedure 見出しは挿入前に step へ変換する
        const { blocks, labels } = convertExtractedProcedureBlocksToSteps(
          extractedRes.blocks,
          extractedRes.labels,
        );
        const { blocks: linked, refs } = linkifySourceMentions(blocks, wikiTitleToNoteId);
        const allBlocks = editor.document;
        const lastBlock = allBlocks[allBlocks.length - 1];
        if (lastBlock) {
          const inserted = editor.insertBlocks(linked, lastBlock, "after");
          applyExtractedLabels(inserted as any[], labels);
          applySourceRefs(inserted as any[], refs);
        }
        lastAiInsertRef.current = true;
        markDirty();
        return;
      }
      const targetBlock = editor.getBlock(targetBlockId);
      if (!targetBlock) return;
      // 見出し・step は「まとまり」なので、その配下の末尾に挿入する
      // （step の場合は最後の子の後ろ＝step の中に入る）
      if (targetBlock.type === "heading" || targetBlock.type === "step") {
        const parsedRaw = parseMarkdownToBlocksWithMath(editor, markdown);
        const parsed = blockSwap ? blockSwap(parsedRaw) : parsedRaw;
        if (parsed.length === 0) return;
        const extractedRes = extractLabelMarkersFromBlocks(parsed);
        // AI が旧語彙で出した procedure 見出しは挿入前に step へ変換する
        const { blocks, labels } = convertExtractedProcedureBlocksToSteps(
          extractedRes.blocks,
          extractedRes.labels,
        );
        const { blocks: linked, refs } = linkifySourceMentions(blocks, wikiTitleToNoteId);
        const scope = collectBlockScope(editor.document, targetBlock);
        const insertAfterBlock = scope[scope.length - 1];
        const inserted = editor.insertBlocks(linked, insertAfterBlock, "after");
        applyExtractedLabels(inserted as any[], labels);
        applySourceRefs(inserted as any[], refs);
      } else {
        // 段落・リストへの追記: マーカーは平文のまま見えてしまうので、
        // 単純な文字列レベルで剥がしてから追記する（ラベル付与はスキップ）。
        const stripped = markdown.replace(/^\s*\[\[label:[a-z]+\]\][ 　]?/gm, "");
        // `[Source: "title"]` は青い @title mention に変換して追記する（クリックで Wiki を開ける）。
        const { nodes, wikiIds } = splitSourceMentions("\n" + stripped, {}, wikiTitleToNoteId);
        const existingContent = Array.isArray(targetBlock.content) ? targetBlock.content : [];
        const newContent = [...existingContent, ...nodes];
        editor.updateBlock(targetBlockId, { content: newContent });
        if (wikiIds.length > 0) {
          setTimeout(() => addSourceRefLinks(targetBlockId, wikiIds), 0);
        }
      }
      lastAiInsertRef.current = true;
      markDirty();
    },
    [markDirty, aiAssistant.sourceBlockIds, applyExtractedLabels, applySourceRefs, wikiTitleToNoteId, addSourceRefLinks],
  );

  // AI 回答で対象ブロックを置換
  const handleReplaceBlocks = useCallback(
    (markdown: string, blockSwap?: (blocks: any[]) => any[]) => {
      if (!editorRef.current) return;
      const editor = editorRef.current;
      const blockIds = aiAssistant.sourceBlockIds;
      if (blockIds.length === 0) return;

      const parsedRawBlocks = parseMarkdownToBlocksWithMath(editor, markdown);
      // 回答の ```html をブロックにする変換（出典のリンク化より前）
      const parsedBlocks = blockSwap ? blockSwap(parsedRawBlocks) : parsedRawBlocks;
      if (parsedBlocks.length === 0) return;
      const extractedRaw = extractLabelMarkersFromBlocks(parsedBlocks);
      // AI が旧語彙で出した procedure 見出しは挿入前に step へ変換する
      const { blocks: parsedNoLabels, labels: extractedLabels } =
        convertExtractedProcedureBlocksToSteps(extractedRaw.blocks, extractedRaw.labels);
      // `[Source: "title"]` を青い @title mention に変換し、reference 先 wikiId を集める。
      const { blocks: newBlocks, refs: sourceRefs } =
        linkifySourceMentions(parsedNoLabels, wikiTitleToNoteId);

      const firstBlock = editor.getBlock(blockIds[0]);
      if (!firstBlock) return;

      let inserted: any[] = [];
      if (firstBlock.type === "step") {
        // step コンテナ: 子ブロックを丸ごと置換（step 自体とタイトルは残す）。
        // 見出しと違い範囲は親子関係なので、"after" 挿入だと step の外に出てしまう。
        const scope = collectBlockScope(editor.document, firstBlock);
        removeBlockMetadata(scope.slice(1).map((b) => b.id));
        const updated = editor.updateBlock(firstBlock, { children: newBlocks } as any);
        inserted = ((updated as any)?.children ?? []) as any[];
      } else if (firstBlock.type === "heading") {
        // 見出しスコープ: 見出し配下のブロックを置換（見出し自体は残す）
        const scope = collectBlockScope(editor.document, firstBlock);
        // 見出し以外のスコープブロックを削除
        const scopeIds = scope.slice(1).map((b) => b.id);
        removeBlockMetadata(scopeIds);
        for (let i = scope.length - 1; i >= 1; i--) {
          editor.removeBlocks([scope[i].id]);
        }
        // 見出しの直後に新しいブロックを挿入
        inserted = editor.insertBlocks(newBlocks, firstBlock, "after") as any[];
      } else if (blockIds.length === 1) {
        // 単一ブロック: 内容を置換
        const parsed = newBlocks[0];
        if (parsed && firstBlock.type === parsed.type) {
          // 同じブロックタイプなら content を直接更新（ラベル適用なし: id 解決できないため）
          editor.updateBlock(blockIds[0], { content: parsed.content });
          // 単一ブロック更新時は extractedLabels の対象外。reference リンクは
          // path [0] の wikiId を更新先ブロックに直接張る。
          const ref0 = sourceRefs.find((r) => r.path.length === 1 && r.path[0] === 0);
          if (ref0) setTimeout(() => addSourceRefLinks(blockIds[0], ref0.wikiIds), 0);
        } else {
          // ブロックタイプが異なる場合は削除→挿入
          inserted = editor.insertBlocks(newBlocks, firstBlock, "after") as any[];
          removeBlockMetadata([blockIds[0]]);
          editor.removeBlocks([blockIds[0]]);
        }
      } else {
        // 複数ブロック選択: 最初のブロックの後に挿入し、元のブロックを削除
        inserted = editor.insertBlocks(newBlocks, firstBlock, "before") as any[];
        removeBlockMetadata(blockIds);
        editor.removeBlocks(blockIds);
      }

      if (inserted.length > 0) {
        applyExtractedLabels(inserted, extractedLabels);
        applySourceRefs(inserted, sourceRefs);
      }

      lastAiInsertRef.current = true;
      markDirty();
    },
    [markDirty, aiAssistant, removeBlockMetadata, applyExtractedLabels, applySourceRefs, wikiTitleToNoteId, addSourceRefLinks],
  );

  // チャットの「ノートに挿入」「置き換え」は、名前を書庫の名前へ寄せてから入れる。
  // 寄せている間に別のノートへ移ったら入れない（押したノートと違うノートを書き換えない）
  const handleInsertToScopeAligned = useCallback(
    async (markdown: string) => {
      const startFileId = openFileIdRef.current;
      const aligned = await alignChatAnswer(markdown);
      // 入れ方が「ブロックとして入れる」経路に決まったときだけ、回答の ```html を素材に保存してブロックにする
      // （文字を追記する経路・入れずに終わる経路では保存しない。保存できなかったものはコードのまま入れる）
      const editor = editorRef.current;
      const targetId = aiAssistant.sourceBlockIds[0];
      const route = answerInsertRoute(targetId, targetId ? (editor?.getBlock(targetId)?.type ?? null) : null);
      const prepared = route === "blocks" ? await prepareAnswerHtmlBlocks(aligned, uploadAsset ? (file) => uploadAsset(file) : undefined) : null;
      if (!editorAliveRef.current || !sameNoteStillOpen(startFileId)) return;
      handleInsertToScope(aligned, prepared ? (blocks) => swapHtmlCodeBlocks(blocks, prepared) : undefined);
    },
    [alignChatAnswer, handleInsertToScope, sameNoteStillOpen, uploadAsset, aiAssistant.sourceBlockIds],
  );
  const handleReplaceBlocksAligned = useCallback(
    async (markdown: string) => {
      const startFileId = openFileIdRef.current;
      const aligned = await alignChatAnswer(markdown);
      // 置き換え先のブロックが決まっているときだけ、回答の ```html を素材に保存してブロックにする
      const firstId = aiAssistant.sourceBlockIds[0];
      const canReplace = !!firstId && !!editorRef.current?.getBlock(firstId);
      const prepared = canReplace ? await prepareAnswerHtmlBlocks(aligned, uploadAsset ? (file) => uploadAsset(file) : undefined) : null;
      if (!editorAliveRef.current || !sameNoteStillOpen(startFileId)) return;
      handleReplaceBlocks(aligned, prepared ? (blocks) => swapHtmlCodeBlocks(blocks, prepared) : undefined);
    },
    [alignChatAnswer, handleReplaceBlocks, sameNoteStillOpen, uploadAsset, aiAssistant.sourceBlockIds],
  );

  // チャットの修正案を、このエディタで開いているノート・スキルに当てる口（edit-proposal/controller.ts）。
  // 開いている対象はエディタが正なので、ファイルに書くと次の自動保存で巻き戻る。ここで変わったブロックだけを当て、
  // 来歴は AI の編集（lastAiInsertRef → ai_generation）として残す
  const editWriterDepsRef = useRef({ markDirty, removeBlockMetadata });
  editWriterDepsRef.current = { markDirty, removeBlockMetadata };
  useEffect(() => {
    const key = docKey ?? fileId;
    if (!key || !mainEditor) return;
    const current = () => liveEditor(liveEditorRef.current) ?? liveEditor(editorRef.current);
    return registerLiveEditor(key, {
      read: () => structuredClone(current()?.document ?? []),
      // 計算ブロックの案が表を引く名前を、ノートの中の計算ブロックと揃える（キャプションは注釈のストアにある）
      captions: () => {
        const out: Record<string, string> = {};
        for (const [id, meta] of tableMetaStoreRef.current.metas) {
          if (meta?.caption) out[id] = meta.caption;
        }
        return out;
      },
      write: (blocks) => {
        const editor = current();
        if (!editor) throw new Error("editor is not available");
        // 読むだけで開いたノート（新しい版・表示できないブロック）には書き込まない。エディタに当てても
        // 保存されず、解いたあとの基準の取り直しで「保存済み」に紛れるため
        if (noWriteRef.current) throw new Error("this note is open read-only");
        const ops = diffBlocksToOps(editor.document, blocks);
        for (const op of ops) {
          if (op.kind === "remove") {
            editWriterDepsRef.current.removeBlockMetadata(op.ids);
            editor.removeBlocks(op.ids);
          } else if (op.kind === "update") {
            editor.updateBlock(op.id, op.block);
          } else if (op.kind === "setChildren") {
            editor.updateBlock(op.parentId, { children: op.children });
          } else {
            const doc = editor.document;
            const ref = op.refId || doc[doc.length - 1]?.id;
            if (ref) editor.insertBlocks(op.blocks, ref, op.placement);
          }
        }
        lastAiInsertRef.current = true;
        editWriterDepsRef.current.markDirty();
      },
    });
  }, [docKey, fileId, mainEditor]);

  // ── 初期データの復元 ──
  const initializedRef = useRef(false);
  // 白紙の新規ノートとして開いた（開いた時点で復元するものが無い）。このときに後から届く
  // initialDoc は、このエディタ自身が最初の保存で書いた本文（fm.activeDoc）。ストアの
  // 中身は保存した時点より新しいことがある（保存の最中に付けた表の注釈・ラベルなど）ので、
  // 保存した内容で置き換えない。エディタを作り直さなくなったので、本文だけ残って注釈が
  // 巻き戻る、という食い違いをここで防ぐ
  const openedBlankRef = useRef(initialDoc == null);
  useEffect(() => {
    const action = decideInitialDocAction({
      initialized: initializedRef.current,
      hasInitialDoc: !!initialDoc,
      openedBlank: openedBlankRef.current,
    });
    if (action === "skip" || !initialDoc) return;
    initializedRef.current = true;
    if (action === "notify-only") {
      // 復元はしないが、「準備ができた」ことは今までと同じ時点で伝える。リンクはストアの
      // 生きている中身を使う（引数を渡さない）
      if (editorRef.current) {
        mentionRenameQueueRef.current.flushPending((r) => applyQueuedMentionRenameRef.current(r));
      }
      return;
    }
    // mention-live: flush 時に restoreLinks 前後どちらの呼び出しでも使えるよう、
    // if ブロックの外まで持ち出す（本文が空のドキュメントなら空のまま）
    let restoredLinksForRename: BlockLink[] = [];
    if (initialDoc.pages.length > 0) {
      const page = initialDoc.pages[0];
      if (page.labels) {
        for (const [blockId, label] of Object.entries(page.labels)) {
          labelStore.setLabel(blockId, label);
        }
      }
      // テンプレートの編集画面: 手順の連動属性はページに載らないので、レコードから戻す
      for (const [blockId, attrs] of templateEditing?.initialAttributes ?? []) {
        labelStore.setAttributes(blockId, attrs);
      }
      const allLinks = [
        ...(page.provLinks ?? []),
        ...(page.knowledgeLinks ?? []),
        ...(page.links ?? []),
      ];
      restoredLinksForRename = allLinks;
      if (allLinks.length > 0) {
        linkStore.restoreLinks(allLinks);
      }
      if (page.mediaInlineLabels) {
        mediaInlineLabelStore.restoreSnapshot(page.mediaInlineLabels);
      }
      mediaOcrStore.restoreSnapshot(page.mediaOcr);
      blockAlignmentStore.restoreSnapshot(page.blockAlignments);
      memoQuoteStore.restoreSnapshot(page.memoQuotes);
      imageAnnotationStore.restoreSnapshot(page.imageAnnotations);
      // ノートを切り替えたら、前のノートで開いていた注釈の編集は終える
      imageAnnotationStore.setEditingBlockId(null);
      // テーブル注釈（undefined ならクリア）。旧 logTables / indexTables はここで
      // 変換され、以降は tableMeta だけがふるまいの真実になる
      const tableMeta = migrateTableMeta(page);
      tableMetaStore.restore(tableMeta);
      const tableMetaEntries = Object.entries(tableMeta ?? {});
      // 日時が入る列を持つテーブルの行数を先に記録しておく（開いて最初の行追加から
      // 日時が入るように）。記録はエディタ単位で、エディタの公開がこの復元より後なら
      // ここはエディタが無く空振りする。そのときは下の mainEditor の effect が記録する
      primeLogTableRowTracking(
        editorRef.current,
        page.blocks,
        tableMetaEntries
          .filter(([, meta]) => hasColumnType(meta, "datetime-auto"))
          .map(([blockId]) => blockId),
        // 復元直後はストアがまだ古いので、いま読んだ注釈から日時の列を引く
        {
          columnNameOf: (blockId) =>
            findColumnNameByType(tableMeta?.[blockId], "datetime-auto"),
        }
      );
      // 行に紐付いたノートは Graph 表示用の noteLinks にも反映する
      // （Knowledge に紐付けた行は引用なので足さない。linkTableRowToNote と同じ判定）
      // 足すものがあれば新しい配列に差し替える（持っている配列はその場で伸ばさない）
      const restoredRowLinks = withRowNoteLinks(noteLinksRef.current, tableMetaEntries, (noteId) =>
        isKnowledgeTargetRef.current(noteId),
      );
      if (restoredRowLinks.added) {
        noteLinksRef.current = restoredRowLinks.noteLinks as NoteLink[];
      }
    }
    if (initialDoc.chats && initialDoc.chats.length > 0) {
      aiAssistant.restoreChats(initialDoc.chats);
    }
    // mention-live: リンクの復元がここで終わった（initializedRef.current = true）。
    // エディタの実体がすでにあれば ready の両条件が揃ったので、準備待ちで覚えていた
    // 改名をここで当てる。まだ無ければ handleEditorReady 側が拾う。restoreLinks の
    // setState 反映を待たず、この effect が組んだ allLinks をそのまま渡す
    if (editorRef.current) {
      mentionRenameQueueRef.current.flushPending((r) => applyQueuedMentionRenameRef.current(r, restoredLinksForRename));
    }
  }, [initialDoc, labelStore, linkStore, tableMetaStore, aiAssistant]);
  // ↑ imageAnnotationStore は依存に入れない（memoQuoteStore と同じ。入れると注釈の編集のたびに復元が走る）

  // ── メモ挿入（メモギャラリーから） ──
  // ※ 上の「初期データの復元」effect より後ろに置くこと。メモ一覧の「挿入」はエディタを作り直すので、
  //   復元（memoQuoteStore の置き換え）と挿入が同じ commit に並ぶ。先に挿入すると、登録した紐づけが
  //   復元に上書きされて消える。effect は宣言順に走るので、復元の後に挿入する。
  const memoInsertRestored = useCallback(() => !initialDoc || initializedRef.current, [initialDoc]);
  const handleMemoQuoteInserted = useCallback(() => {
    markDirty();
    onMemoInserted?.();
  }, [markDirty, onMemoInserted]);
  usePendingMemoQuoteInsert({
    pending: pendingMemoInsert,
    editor: mainEditor,
    restored: memoInsertRestored,
    store: memoQuoteStore,
    onInserted: handleMemoQuoteInserted,
  });

  // ── 実行中チャット run のライブ反映ハンドル登録と復元 ──

  // aiAssistant / markDirty は state 変化のたびに再生成されるため、composerHandlersRef
  // と同じ「stable callback via ref」パターンで最新を拾う（useEffect の再実行を防ぐ）
  const chatRunHandlersRef = useRef({ aiAssistant, markDirty });
  chatRunHandlersRef.current = { aiAssistant, markDirty };

  // NoteApp のディスパッチャが「元ノートが今も開かれているか」を判定し、開かれて
  // いればライブ store へ反映するためのハンドル。unmount（ノート切替）で null に
  // 戻り、ディスパッチャはファイル書き戻しへフォールバックする
  useEffect(() => {
    if (!chatRunApplyRef) return;
    // 同じノートに別の実行中 run が残っている間は loading を維持する
    // （無関係な run の完了が実行中チャットの二重送信ガードを外さないように）。
    // 未採番（noteId null）の並行 run は照合できないが、従来どおり解除で許容する
    const hasOtherRunningRun = (run: ChatRunState): boolean =>
      run.noteId
        ? chatRunManager
            .getRunsForNote(run.noteId)
            .some((r) => r.runId !== run.runId && r.status === "running")
        : false;
    chatRunApplyRef.current = {
      noteId: chatStorageId,
      // 未採番（noteId が null）の run は noteId の一致では照合できないため、
      // このエディタインスタンスが開始した run（pendingNoteIdRunsRef に残って
      // いるもの）だけを自分宛と判定する。別の未採番ノートに切り替えた場合は
      // 新インスタンスの ref が空なので誤配しない
      ownsRun: (runId) => pendingNoteIdRunsRef.current.includes(runId),
      applyResult: (run) => {
        const h = chatRunHandlersRef.current;
        const existing = h.aiAssistant.chats.find((c) => c.id === run.chatId) ?? null;
        const chat = buildRunScopeChat(run, existing);
        // 回答が書き終わったここで、書き置きのある HTML を入口のブロックへ下書きで届ける
        // （会話に回答が出る前に置く。チャットのカードが「届けた」表示・自動実行の目印を同じ描画で読めるように）
        deliverAnswerDraftRef.current(
          run.result?.assistantMessage?.content ?? "",
          run.chatId,
          run.result?.assistantMessage?.timestamp,
          run.runId,
        );
        h.aiAssistant.applyChatRunResult(chat, run.result?.sessionId ?? null, {
          keepLoading: hasOtherRunningRun(run),
        });
        // 永続化は従来どおりエディタの保存フロー（buildDocument が store の chats を
        // 読む）に乗せる。ファイル直書きしない（次のオートセーブと競合するため）
        h.markDirty();
      },
      applyError: (run) => {
        askAiPythonTargetRef.current = releasePythonEntry(askAiPythonTargetRef.current, run.runId);
        chatRunHandlersRef.current.aiAssistant.applyChatRunError(
          run.chatId,
          run.errorMessage ?? "",
          { keepLoading: hasOtherRunningRun(run) },
        );
      },
      applyAborted: (run) => {
        // 中断はエラーではない。応答（assistant）なしで会話を確定し loading を解除する。
        // buildRunScopeChat は status !== "done" のとき user メッセージまでを返すので、
        // applyChatRunResult に通せば「質問だけ」の会話になる。sessionId は送信時のものを
        // 維持し（result が無いので run.sessionId）、markDirty で保存に乗せる。
        askAiPythonTargetRef.current = releasePythonEntry(askAiPythonTargetRef.current, run.runId);
        const h = chatRunHandlersRef.current;
        const existing = h.aiAssistant.chats.find((c) => c.id === run.chatId) ?? null;
        const chat = buildRunScopeChat(run, existing);
        h.aiAssistant.applyChatRunResult(chat, run.sessionId, {
          keepLoading: hasOtherRunningRun(run),
        });
        h.markDirty();
      },
      refreshChats: (doc) => {
        if (doc.chats && doc.chats.length > 0) {
          chatRunHandlersRef.current.aiAssistant.restoreChats(doc.chats);
        }
      },
    };
    return () => {
      if (chatRunApplyRef.current) chatRunApplyRef.current = null;
    };
  }, [chatRunApplyRef, chatStorageId]);

  // ノート切替からの復帰時、このノート宛の実行中 run があれば会話とローディング
  // 表示を復元する（remount で store が初期化されるため）。完了済みで未処理の run は
  // 確定形で展開する（結果の反映・保存は NoteApp のディスパッチャが冪等に行う）。
  // エラー済み run はここで一度だけ表示して消費する（エラーは保存しない現行仕様）。
  const runRestoredRef = useRef(false);
  useEffect(() => {
    if (runRestoredRef.current || !chatStorageId) return;
    runRestoredRef.current = true;
    const runs = chatRunManager.getRunsForNote(chatStorageId);
    if (runs.length === 0) return;
    // 複数 run（Composer 経由の並行等）は最後の run を優先して復元する。先行する
    // エラー run は表示先がなく残留し続けるため、ここで掃除する
    const run = runs[runs.length - 1];
    for (const r of runs) {
      if (r.runId !== run.runId && r.status === "error") {
        chatRunManager.consume(r.runId);
      }
    }
    const existing = initialDoc?.chats?.find((c) => c.id === run.chatId) ?? null;
    const chat = buildRunScopeChat(run, existing);
    if (run.status === "error") {
      aiAssistant.resumeRunningChat(chat, {
        sourceBlockIds: run.scopeBlockIds,
        quotedMarkdown: run.quotedMarkdown,
        sessionId: run.sessionId,
        forkedFrom: run.forkedFrom,
        running: false,
        error: run.errorMessage ?? "",
      });
      chatRunManager.consume(run.runId);
    } else {
      aiAssistant.resumeRunningChat(chat, {
        sourceBlockIds: run.scopeBlockIds,
        quotedMarkdown: run.quotedMarkdown,
        sessionId: (run.status === "done" ? run.result?.sessionId : null) ?? run.sessionId,
        forkedFrom: run.forkedFrom,
        running: run.status === "running",
      });
    }
    // 「ノートに戻れば会話の続きが見える」ように Chat タブを開く。実行中・
    // 未処理完了・エラーの復元時だけ動くので、通常のノート閲覧には影響しない
    setRightTab("chat");
  }, [chatStorageId, aiAssistant, initialDoc]);

  // ── グローバルコールバック登録 ──

  // 前手順リンク
  useEffect(() => {
    setOnPrevStepLinkSelected((sourceBlockId: string, targetBlockId: string) => {
      linkStore.addLink({
        sourceBlockId,
        targetBlockId,
        type: "informed_by",
        createdBy: "human",
      });
    });
    return () => { setOnPrevStepLinkSelected(null); };
  }, [linkStore]);

  // インデックステーブル用のコールバック登録。行アイコンはエディタ単位の受け口
  // （メインのエディタに登録。SidePeek は自分のエディタに登録する）を引く。グローバルは
  // グラフパネル・インライン画像など、メインのノートに固定の経路が引く
  useEffect(() => {
    const callbacks = {
      files,
      currentFileId: fileId,
      // 行から作るノートが引き継ぐフォルダ。付け外しの直後（未保存）でも、いま見えているフォルダを渡す
      getCurrentNoteFolders: () => noteContextsRef.current,
      onNavigateNote,
      onRefreshFiles,
      // 外部ソース ID（pdf:/document:/data:/url:）も受け付ける — グラフの
      // パラメータ ↗ や別ノート由来ノードがこの経路で素材ピークを開く
      onOpenSidePeek: (noteId: string) => void openPeekTargetId(noteId),
      onAddNoteLink: (targetNoteId: string, sourceBlockId: string) => {
        const exists = noteLinksRef.current.some(
          (l) => l.targetNoteId === targetNoteId && l.sourceBlockId === sourceBlockId
        );
        if (!exists) {
          noteLinksRef.current = [
            ...noteLinksRef.current,
            { targetNoteId, sourceBlockId, type: "derived_from" },
          ];
          markDirty();
        }
      },
    };
    setIndexTableCallbacks(callbacks);
    // 行から作ったノートは、表の横のサイドピークに開く
    setEditorIndexTableCallbacks(mainEditor, { ...callbacks, onNoteCreated: callbacks.onOpenSidePeek });
    return () => {
      setIndexTableCallbacks(null);
      setEditorIndexTableCallbacks(mainEditor, null);
    };
  }, [files, fileId, onNavigateNote, onRefreshFiles, markDirty, openPeekTargetId, mainEditor]);

  // エディタ内の @ノート名クリックでサイドピークを開く
  useEffect(() => {
    // グラフ側（右パネルの表・カードのパラメータ表示）の @参照は、本文メンションと
    // 同じ解決を使う。ここ（noteIndex / files / mediaIndex が揃う場所）で登録する
    setParamLinkResolver((name) => {
      const note = findNoteByTitle(name, noteIndex, files);
      if (note) return note.isWiki ? `wiki:${note.noteId}` : note.noteId;
      return assetIdsForName(mediaIndex?.media, name)[0] ?? null;
    });
    // 値セルで @ を打ったときの候補も本文メンションと同じ材料から出す。
    // 表の値は測定ファイル参照が本命なので素材を先に並べる
    setParamLinkSuggestions((query) => {
      const q = query.normalize("NFC").toLowerCase();
      // 打った文字で全件から先に絞る（上位だけに切ってから絞ると古いものが出ない）
      const assets = getAssetSuggestions(mediaIndex, query).map((sug) => ({
        label: sug.label,
        insert: `@${sug.label.replace(/^(📄|🧾|🖼)\s*/, "")}`,
      }));
      const notes = getNoteSuggestions(files, undefined, noteIndex, query, {
        // 本文ヒットは使わない（空を渡して語彙索引を引かせない）
        bodyHits: { note: new Map(), wiki: new Map() },
      }).map((sug) => ({
        label: sug.label,
        insert: `@${sug.label}`,
      }));
      return [...assets, ...notes]
        .filter((sug) => q === "" || sug.label.normalize("NFC").toLowerCase().includes(q))
        .slice(0, 8);
    });
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // サイドピーク内のメンションは、そのピーク自身の linkStore で解決する必要があるため
      // ここでは扱わない（side-peek.tsx の専用ハンドラが処理する）。
      if (target.closest("[data-side-peek]")) return;
      // 本文内の通常リンク（http(s)）はサイドピークのリーダーで開く。
      // アプリ chrome の <a> を誤爆しないよう、編集領域（contenteditable）内に限定する。
      const linkEl = target.closest("a[href]") as HTMLAnchorElement | null;
      if (linkEl && linkEl.closest('[contenteditable="true"]')) {
        const href = linkEl.getAttribute("href") || "";
        if (/^https?:\/\//i.test(href)) {
          e.preventDefault();
          e.stopPropagation();
          setMaterialSidePeekEntry(buildUrlPeekEntry(href, mediaIndex ?? null));
          return;
        }
      }
      // 外部参照インプット行（data-row-identity）は、@と同じ青リンクとして
      // 参照元ノートを Side Peek で開く。テーブル内なのでメンション判定より先に見る
      const rowIdentityEl = target.closest("[data-row-identity]");
      if (rowIdentityEl && target.closest('[contenteditable="true"]')) {
        const identity = rowIdentityEl.getAttribute("data-row-identity");
        const extLink = identity
          ? linkStore
              .getAllLinks()
              .find(
                (l) =>
                  l.type === "informed_by" && !!l.targetNoteId && l.sourceEntityId === identity,
              )
          : null;
        if (extLink?.targetNoteId) {
          e.preventDefault();
          e.stopPropagation();
          setSidePeekNoteId(extLink.targetNoteId);
          return;
        }
      }
      // インデックステーブルの先頭列も本文と同じに扱う。行ノートにつながった行は
      // icon-layer の透明な覆いが先にクリックを受けて行ノートを開くので、ここへ来るのは
      // つながっていない行のメンション（@素材 など）だけ。以前は先頭列を丸ごと除外して
      // いて、先頭列に置いた @素材 がどこからも開けなかった
      const mention = readMentionAt(target);
      if (!mention) return;
      // 解決は SidePeek と共通（resolveMentionClickTarget）。記録済みリンク → タイトル →
      // 素材名 → 知見の派生元 の順で、同名のノート・素材があっても厳密な ID に届く
      const mentionLinks = linkStore.getAllLinks();
      const peekId = resolveMentionClickTarget({
        ...mention,
        links: mentionLinks,
        noteIndex,
        media: mediaIndex?.media,
        files,
        citedAssetFileIds: citedAssetFileIdsRef.current,
        derivedFromNotes: initialDoc?.wikiMeta?.derivedFromNotes,
      });
      if (!peekId) return;
      e.preventDefault();
      e.stopPropagation();
      // ノート / Wiki どちらでもまずサイドピークで開く。SidePeek 内の「Open full」で
      // 完全表示に切り替えられる方が、いきなりページ遷移するより流れが良い。
      // References の「Source: @ラベル」等の外部ソース ID（url:/pdf:/document:/data:/image:）は
      // 素材ピークへ振り分ける（chat: は開ける実体が無いので何も起きない）
      // トピック等の本文の引用は、控えた一節の位置で PDF を開く
      openPeekTargetId(peekId, undefined, mentionClickFocus({ blockId: mention.blockId, links: mentionLinks }, peekId));
    };
    document.addEventListener("click", handleClick, true);
    return () => {
      document.removeEventListener("click", handleClick, true);
      setParamLinkResolver(null);
      setParamLinkSuggestions(null);
    };
  }, [noteIndex, files, mediaIndex, initialDoc, linkStore, openPeekTargetId]);

  // 日時が入る列を持つテーブルの行数を、このエディタの分として先に記録しておく
  // （開いて最初の行追加から日時が入るように）。記録はエディタ単位なので、
  // エディタが作り直されるたびに取り直す — 言語の切り替えでエディタだけが作り直されるが、
  // 表の注釈（tableMetaStore）は残るため。
  // 初期データの復元でも記録するので、注釈の復元とエディタの公開のどちらが先でも
  // 取りこぼさない（記録の無い表だけを埋めるので、二度呼んでも崩れない）
  useEffect(() => {
    if (!mainEditor) return;
    primeLogTableRowTracking(
      mainEditor,
      mainEditor.document,
      tableMetaStoreRef.current.blockIdsWithColumnType("datetime-auto"),
      logTableColumnOptions(tableMetaStoreRef.current),
    );
  }, [mainEditor]);

  // スコープ派生ボタン → 別ノートとして作成
  useEffect(() => {
    setOpenLinkDropdownFn((params) => {
      const sourceBlockId = params.sourceBlockId;
      const block = editorRef.current?.getBlock(sourceBlockId);
      const derivedTitle = extractBlockTitle(block) || tStatic("editor.derivedNote");
      // 派生先の幅は元のノート（いま開いているノート）に従う
      onDeriveNote(derivedTitle, sourceBlockId, { fullWidth: fullWidthRef.current, paperSize: paperSizeRef.current });
    });
    return () => { setOpenLinkDropdownFn(null); };
  }, [onDeriveNote]);

  // ブロックメニュー「メモ」→ ブロック紐付きメモ入力を開く
  // onCreateNoteMemo が無い文脈（保存経路が無い）では登録しない = メニュー項目も出ない
  useEffect(() => {
    if (!onCreateNoteMemo) return;
    setOpenBlockMemoFn((params) => {
      setBlockMemoTarget(params);
    });
    return () => { setOpenBlockMemoFn(null); };
  }, [onCreateNoteMemo]);

  // 書式ツールバーの「メモ」ボタン（文字を選んだとき）→ 選んだ文に付けるメモの入力を開く。
  // メインのノート編集のエディタにだけ登録する（サイドピーク・共有閲覧・テンプレート編集には
  // 開き手が無いのでボタン自体が出ない）。開いた先はブロックメニューの「メモを追加」と同じダイアログ
  const canWriteNoteMemo = Boolean(onCreateNoteMemo) && !templateEditing && !readOnlyPage;
  // 紙の写真から入れる: 計画ノートの印刷の末尾にある「工程グラフ」（表の 1 行 = 工程の箱）。計画ノートでなければ undefined
  const getPaperPlanFlowGraph =
    hasNoteKind && noteKind === "plan"
      ? () =>
          buildPlanFlowGraph({
            rows: collectOperationRowsFromBlocks(editorRef.current?.document ?? [], tableMetaStoreRef.current.getSnapshot(), rawNoteIndex ?? null),
            index: rawNoteIndex ?? null,
            processIndex: getLatestProcessIndex(),
          }).graph
      : undefined;
  useEffect(() => {
    if (!mainEditor || !canWriteNoteMemo) return;
    setSelectionMemoOpener(mainEditor, (params) => setBlockMemoTarget(params));
    return () => setSelectionMemoOpener(mainEditor, null);
  }, [mainEditor, canWriteNoteMemo]);

  // ブロックが素材（画像・動画・PDF）に引けるなら、その素材。素材ブロックのメモは素材とブロックの両方に付ける
  const resolveBlockAsset = useCallback(
    (blockId: string): { fileId: string; type: import("./features/asset-browser").MediaType; name: string } | undefined => {
      try {
        const entry = resolveBlockMaterial(mainEditor?.getBlock?.(blockId), getLatestMediaIndex() ?? mediaIndex ?? null);
        return entry ? { fileId: entry.fileId, type: entry.type, name: entry.name } : undefined;
      } catch {
        return undefined;
      }
    },
    [mainEditor, mediaIndex],
  );

  // ⌘⇧M（クイックメモ）の付け先のための、編集面の状況（NoteApp が押された瞬間に読む）。
  // 「メインのエディタ（サイドピークでない）にフォーカスがある、または選択がある」ときだけカーソルのある
  // ブロックを返し、無ければ（素材のサイドピークを開いていれば）その素材、それ以外はノート単位
  useEffect(() => {
    // 書けないノート（アーカイブ・ゴミ箱・テンプレート編集）では登録しない = 付け先は none
    if (!memoContextRef || !mainEditor || !canWriteNoteMemo) return;
    memoContextRef.current = () => {
      let editorActive = false;
      let cursorBlock: { id: string; label: string } | null = null;
      try {
        const tiptap = mainEditor._tiptapEditor;
        const sel = tiptap?.state?.selection;
        editorActive = Boolean(tiptap?.view?.hasFocus?.()) || Boolean(sel && sel.from !== sel.to);
        if (editorActive) {
          const block = mainEditor.getTextCursorPosition?.()?.block;
          if (block?.id) {
            const asset = resolveBlockAsset(block.id);
            cursorBlock = {
              id: block.id,
              label: resolveMemoBlockLabel(mainEditor.getBlock?.(block.id) ?? block),
              ...(asset ? { asset } : {}),
            };
          }
        }
      } catch {
        // 見せ方の補助。取れなければ「カーソルなし」としてノート単位に付ける
      }
      const peek = materialSidePeekEntry;
      const peekAsset =
        peek && peek.type !== "memo" && mediaIndex?.media.some((m) => m.fileId === peek.fileId)
          ? { fileId: peek.fileId, type: peek.type, name: peek.name }
          : null;
      return resolveNoteViewContext({ editorActive, cursorBlock, peekAsset });
    };
    return () => {
      memoContextRef.current = null;
    };
  }, [memoContextRef, mainEditor, canWriteNoteMemo, materialSidePeekEntry, mediaIndex, resolveBlockAsset]);


  // ── エディタ内 video/audio の Blob URL 差し替え ──
  // lh3.googleusercontent.com の CDN URL は画像専用。
  // 動画・音声ブロックの <video>/<audio> src を認証付き Blob URL に差し替えて再生可能にする。
  useEffect(() => {
    const container = document.querySelector(".bn-editor");
    if (!container) return;

    const localBlobUrls: string[] = [];

    const processElement = (el: Element) => {
      const src = el.getAttribute("src");
      if (!src || src.startsWith("blob:")) return;
      const fileId = getActiveProvider().extractFileId(src);
      if (!fileId) return;

      getActiveProvider().getMediaBlobUrl(fileId).then((blobUrl) => {
        localBlobUrls.push(blobUrl);
        el.setAttribute("src", blobUrl);
        if (el instanceof HTMLVideoElement || el instanceof HTMLAudioElement) {
          el.load();
        }
      }).catch(() => {});
    };

    // 既存の要素を処理
    container.querySelectorAll("video[src], audio[src]").forEach(processElement);

    // 新しく追加される要素を監視（D&D アップロード等）
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches("video[src], audio[src]")) processElement(node);
          node.querySelectorAll("video[src], audio[src]").forEach(processElement);
        }
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
    };
  }, [fileId]);

  // タイトル変更時に自動保存トリガー
  const handleTitleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      // 新しい版のページは題も変えない（書かないので、変えると見た目と中身がずれる）
      if (noWrite) return;
      // 改行は単一行扱い（textarea で複数行入力されても 1 行に正規化）
      setTitle(e.target.value.replace(/\r?\n/g, ""));
      markDirty();
    },
    [markDirty, noWrite]
  );

  // ── AI でタイトルを付ける（⋯ メニュー）──
  // 本文から題を作ってタイトル欄を置き換える。置き換えはタイトル欄の取り消し（⌘Z）に
  // 乗らないので、結果のトーストに「元に戻す」を付ける。
  const [generatingTitle, setGeneratingTitle] = useState(false);
  const [aiTitleToast, setAiTitleToast] = useState<
    { kind: "done"; prev: string; next: string } | { kind: "error"; message: string } | null
  >(null);
  const aiTitleToastTimerRef = useRef<number | null>(null);
  const latestTitleRef = useRef(title);
  latestTitleRef.current = title;
  const aiTitleAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    // ノートを閉じたら、走っている生成は捨てる（NoteEditor はノートごとに作り直される）
    aiTitleAbortRef.current?.abort();
    if (aiTitleToastTimerRef.current) window.clearTimeout(aiTitleToastTimerRef.current);
  }, []);
  const showAiTitleToast = useCallback((toast: NonNullable<typeof aiTitleToast>) => {
    setAiTitleToast(toast);
    if (aiTitleToastTimerRef.current) window.clearTimeout(aiTitleToastTimerRef.current);
    // 「元に戻す」を押す時間を残すため、版のトースト（2.6 秒）より長く出す
    aiTitleToastTimerRef.current = window.setTimeout(() => setAiTitleToast(null), 8000);
  }, []);
  const handleGenerateTitle = useCallback(async () => {
    if (!ensureAgentConfigured()) return;
    const blocks = editorRef.current?.document ?? [];
    const bodyText = extractPlainTextFromDoc({ pages: [{ blocks }] } as unknown as GraphiumDocument).trim();
    if (!bodyText) {
      showAiTitleToast({ kind: "error", message: tStatic("editor.aiTitle.emptyBody") });
      return;
    }
    const prev = latestTitleRef.current;
    const controller = new AbortController();
    aiTitleAbortRef.current?.abort();
    aiTitleAbortRef.current = controller;
    setGeneratingTitle(true);
    try {
      const next = await generateNoteTitle(bodyText, controller.signal);
      if (controller.signal.aborted) return;
      // 生成中にユーザーがタイトルを書き換えていたら、そちらを優先して上書きしない
      if (latestTitleRef.current !== prev) return;
      if (next === prev) return;
      setTitle(next);
      markDirty();
      showAiTitleToast({ kind: "done", prev, next });
    } catch (err) {
      if (isAbortError(err)) return;
      showAiTitleToast({ kind: "error", message: localizeAiError(err) });
    } finally {
      if (aiTitleAbortRef.current === controller) {
        aiTitleAbortRef.current = null;
        setGeneratingTitle(false);
      }
    }
  }, [markDirty, showAiTitleToast]);
  // ── Word（.docx）エクスポートハンドラー ──
  // Markdown と同じく今のエディタ内容（未保存の編集含む）が対象。docx は書き出すときに読み込む
  // （最初の読み込みに入れない）。失敗は題のトーストと同じ見え方で知らせる
  // 声の記録の振り分けダイアログ
  const [voiceRoutingOpen, setVoiceRoutingOpen] = useState(false);
  const [paperNotesOpen, setPaperNotesOpen] = useState(false);
  const docxExportingRef = useRef(false);
  const handleExportDocx = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    if (docxExportingRef.current) return;
    docxExportingRef.current = true;
    try {
      const { exportNoteToDocx, captureChartImage } = await import("./features/docx-export");
      await exportNoteToDocx({
        title,
        blocks: editor.document,
        tableMeta: tableMetaStoreRef.current.getSnapshot(),
        // 注釈のある画像は、注釈を焼き込んだ画像で書き出す
        imageAnnotations: sanitizeAnnotationMap(imageAnnotationStore.getSnapshot()),
        captureBlockImage: async (blockId) => {
          const root = document.querySelector("[data-label-wrapper] .bn-editor");
          return root ? captureChartImage(root, blockId) : null;
        },
      });
    } catch (e) {
      console.error("[docx-export] export failed:", e);
      showAiTitleToast({ kind: "error", message: t("docx.exportFailed") });
    } finally {
      docxExportingRef.current = false;
    }
  }, [title, showAiTitleToast, t, imageAnnotationStore]);
  const undoAiTitle = useCallback(() => {
    if (aiTitleToast?.kind !== "done") return;
    // 付けたあとに手で直していたら、その直しを消さない
    if (latestTitleRef.current === aiTitleToast.next) {
      setTitle(aiTitleToast.prev);
      markDirty();
    }
    setAiTitleToast(null);
  }, [aiTitleToast, markDirty]);

  // タイトル欄の IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers: titleCompositionHandlers, isImeKey: isTitleImeKey } = useImeEnterGuard();

  // ── 版スナップショット（手動で残す全文版）──
  // 一覧はノート切替時に内部チャネル（readAppData）から読み直す。Wiki は対象外。
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  // 「版を残す」の結果フィードバック。ショートカット発火時は履歴パネルが閉じている
  // ことが多く、無言だと成功しても「効いていない」ように見えるため必ず出す。
  const [versionToast, setVersionToast] = useState<string | null>(null);
  const versionToastTimerRef = useRef<number | null>(null);
  const showVersionToast = useCallback((msg: string) => {
    setVersionToast(msg);
    if (versionToastTimerRef.current) window.clearTimeout(versionToastTimerRef.current);
    versionToastTimerRef.current = window.setTimeout(() => setVersionToast(null), 2600);
  }, []);

  // 版一覧はノート・スキルに加えて Wiki（isWikiDoc）でも読み込む — 「版を残す」ボタンは
  // Wiki では出さない（保存経路が違う）が、AI 書き換え前の自動スナップショットは
  // handleSaveWikiFile 側で作られるため、一覧・復元は Wiki でも成立させる必要がある。
  useEffect(() => {
    if (!fileId) {
      setSnapshots([]);
      return;
    }
    let cancelled = false;
    listSnapshots(getActiveProvider(), fileId)
      .then((list) => {
        if (!cancelled) setSnapshots(list);
      })
      .catch((e) => console.error("版一覧の取得に失敗:", e));
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // 「版を残す」: いまの編集を通常経路（handleSave）で確定してから、保存済み全文を
  // 版としてコピーする。buildDocument を直接呼ばないことで、recordRevision /
  // prevPageRef 更新の副作用を正規の保存経路にだけ起こさせる。
  const handleTakeSnapshot = useCallback(async () => {
    // ボタンは条件レンダで守られるが、⌘⇧S ショートカットからも直接呼ばれるため
    // wiki ノートのガードをここにも置く（loadFile が wiki id を解決できない）。
    // スキルは loadSkillFile で読み直して同じ版機構に乗せる（プロンプトの試行錯誤用）。
    if (!fileId || snapshotBusy || isWikiDoc) return;
    if (initialDoc?.source === "ai") return;
    const isSkill = initialDoc?.source === "skill";
    const provider = getActiveProvider();
    if (isSkill && !provider.loadSkillFile) return;
    setSnapshotBusy(true);
    try {
      await handleSave();
      const doc = isSkill
        ? await provider.loadSkillFile!(fileId)
        : await provider.loadFile(fileId);
      const res = await takeSnapshot(provider, fileId, doc);
      setSnapshots(await listSnapshots(provider, fileId));
      showVersionToast(
        res.status === "created"
          ? t("version.savedToast", { version: String(res.meta.version) })
          : t("version.unchangedToast"),
      );
    } catch (e) {
      console.error("版の作成に失敗:", e);
      showVersionToast(t("version.failedToast"));
    } finally {
      setSnapshotBusy(false);
    }
  }, [fileId, snapshotBusy, isWikiDoc, initialDoc, handleSave, showVersionToast, t]);

  // ── 「変更の提案」を取り込む（§25b B-3）──
  // 提案パネルが選んだ項目を、いまのノートへ適用する唯一の入口。
  // 順序に意味がある: 版を残す → 適用 → エディタ反映 → 注釈の反映 → 来歴 → 保存。
  // 版を先に残すのは、取り込みが気に入らなかったときに戻る場所を作るため。
  // 選んだ変更をいまのノートへ当てる共通の手順（共有の「変更の提案」と「AI の改訂案」が使う）。
  // 来歴の種類・ソース・トーストだけを呼び出し側が決める。
  const adoptSelectedChanges = useCallback(
    async (
      request: { mine: GraphiumDocument; theirs: GraphiumDocument; diff: ProposalDiff; selected: Set<string> },
      record: {
        activityType: EditActivityType;
        options: () => Promise<RecordRevisionOptions>;
        doneToast: (count: number) => string;
      },
    ) => {
      const editor = editorRef.current;
      if (!editor) return { applied: 0, skipped: [] };
      // 読むだけで開いたノート（新しい版・表示できないブロック）には取り込まない（保存されないため）
      if (noWriteRef.current) {
        window.alert(t(newerVersionRef.current ? "noteVersionGate.notChanged" : "noteVersionGate.unknownBlocksNotChanged"));
        return { applied: 0, skipped: [] };
      }
      // 1) 取り込む前の版を自動で 1 つ残す（版が作れない種類のノートでは no-op）
      await handleTakeSnapshot();

      // 2) 選んだ項目だけを適用する（純関数。mine は変更されない）
      const result = applyProposalChanges({
        mine: request.mine,
        theirs: request.theirs,
        diff: request.diff,
        selected: request.selected,
      });
      if (result.applied === 0) {
        showVersionToast(t("proposal.adopt.failedToast"));
        return { applied: 0, skipped: result.skipped };
      }
      const page = result.doc.pages[0];
      if (!page) return { applied: 0, skipped: result.skipped };

      // 3) 本文をエディタへ。document 全体を 1 回で差し替えると undo も 1 回で戻る
      withProtectionBypass(() => editor.replaceBlocks(editor.document, page.blocks as any));
      // 4) ラベル / PROV リンクは確定値で反映（保存経路はストアを読むため）
      applyAdoptedPageAnnotations({ labelStore, linkStore, page });
      // 5) 題名（提案側の題名を選んでいたときだけ変わる）
      if (result.doc.title && result.doc.title !== title) setTitle(result.doc.title);

      // 6) 来歴に 1 行。差分が空でも残す（force）
      try {
        const recorded = await recordRevision(
          { ...result.doc, documentProvenance: currentProvenance },
          prevPageRef.current,
          record.activityType,
          { force: true, ...(await record.options()) },
        );
        if (recorded.documentProvenance) setCurrentProvenance(recorded.documentProvenance);
        // 次の保存が取り込みぶんをもう一度数えないよう、基準を取り込み後に進める
        prevPageRef.current = structuredClone(recorded.pages[0] ?? page);
      } catch (e) {
        console.error("取り込みを来歴に記録できませんでした:", e);
      }

      // 7) 保存（オートセーブに乗せる）
      markDirty();
      showVersionToast(record.doneToast(result.applied));
      return { applied: result.applied, skipped: result.skipped };
    },
    [handleTakeSnapshot, labelStore, linkStore, title, currentProvenance, markDirty, showVersionToast, t],
  );

  const handleAdoptProposal = useCallback(
    (request: AdoptProposalRequest) =>
      adoptSelectedChanges(request, {
        activityType: "proposal_adopt",
        options: async () => ({
          email: (await getActiveProvider().getUserEmail()) ?? undefined,
          author: sharedAuthor ?? undefined,
          sources: [`shared:${request.proposalId}`],
        }),
        // 共有コピーは「更新」を押すまで変わらない
        doneToast: (count) => t("proposal.adopt.doneToast", { count: String(count) }),
      }),
    [adoptSelectedChanges, sharedAuthor, t],
  );

  // ── 外の AI が MCP（propose_note_revision）で出した改訂の案 ──
  // 案は appdata に置かれ、ここで見張る。ノートが変わるのは「取り込む」を押したときだけ。
  // 人のノートだけ（ナレッジ・AI のページ・スキル・読むだけのノートには出さない）
  const revisionOffersEnabled =
    !isWikiDoc && initialDoc?.source !== "ai" && initialDoc?.source !== "skill" && !readOnlyPage;
  const { offers: revisionOffers, remove: removeRevisionOffer } = useNoteRevisionOffers({
    noteId: fileId,
    enabled: revisionOffersEnabled,
  });
  const revisionOfferCount = revisionOffersEnabled ? revisionOffers.length : 0;
  // 案が無くなったら（取り込んだ・見送った・期限切れ）パネルも閉じる
  useEffect(() => {
    if (revisionOfferCount === 0) setRightTab((tab) => (tab === "aiRevisions" ? null : tab));
  }, [revisionOfferCount]);
  const handleAdoptRevisionOffer = useCallback(
    async (request: AdoptRevisionOfferRequest) => {
      const outcome = await adoptSelectedChanges(request, {
        // 本文を書いたのは外の AI。取り込んだのが人であることは、この種類そのものが表す
        activityType: "ai_revision_adopt",
        options: async () => ({
          agentLabel: revisionOfferAgentLabel(request.offer),
          sources: [`ai-revision:${request.offer.id}`],
        }),
        doneToast: (count) => t("aiRevision.doneToast", { count: String(count) }),
      });
      // 取り込んだ案は受け取り待ちから消す（残りを取り込みたければ、AI にもう一度出してもらう）
      if (outcome.applied > 0) await removeRevisionOffer(request.offer.id);
      return outcome;
    },
    [adoptSelectedChanges, removeRevisionOffer, t],
  );
  const handleDismissRevisionOffer = useCallback(
    async (offerId: string) => {
      await removeRevisionOffer(offerId);
      showVersionToast(t("aiRevision.dismissedToast"));
    },
    [removeRevisionOffer, showVersionToast, t],
  );

  // ⌘⇧S / ⌘⌥S: 版を残す。NoteEditorInner マウント中のみ購読（編集面があるときだけ効く）。
  // capture フェーズで購読する: エディタ（ProseMirror）内にフォーカスがあると、
  // バブリング段階の keydown はエディタ側で消費されて document まで届かないため、
  // ターゲットより先に受け取って preventDefault + stopPropagation で確定させる。
  // ⌘⌥S を併設する理由: ⌘⇧S は環境（ブラウザ本体機能や拡張のグローバルショートカット）
  // に予約されているとページの JS まで届かない実例があるため。Option+S は macOS で
  // 文字 "ß" を生成し e.key が化けるので、判定は物理キー e.code === "KeyS" を正とする。
  // ⌘⇧M と同様、デスクトップ WKWebView では Cmd 系が JS keydown に届かない場合が
  // あるが、その場合もヘッダーメニュー / 履歴パネルのボタンで代替できる。
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const isS = e.key.toLowerCase() === "s" || e.code === "KeyS";
      const modOk =
        (e.shiftKey && !e.altKey) || // ⌘⇧S / Ctrl+Shift+S
        (e.altKey && !e.shiftKey);   // ⌘⌥S / Ctrl+Alt+S
      if ((e.metaKey || e.ctrlKey) && isS && modOk) {
        e.preventDefault();
        e.stopPropagation();
        void handleTakeSnapshot();
      }
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [handleTakeSnapshot]);

  const handleDeleteSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!fileId) return;
      if (!(await confirmAction(t("version.deleteConfirm"), { destructive: true }))) return;
      try {
        const provider = getActiveProvider();
        await deleteSnapshot(provider, fileId, snapshotId);
        setSnapshots(await listSnapshots(provider, fileId));
      } catch (e) {
        console.error("版の削除に失敗:", e);
      }
    },
    [fileId, t],
  );

  const handleRenameSnapshot = useCallback(
    async (snapshotId: string, label: string) => {
      if (!fileId) return;
      try {
        const provider = getActiveProvider();
        await renameSnapshot(provider, fileId, snapshotId, label);
        setSnapshots(await listSnapshots(provider, fileId));
      } catch (e) {
        console.error("版の名前変更に失敗:", e);
      }
    },
    [fileId],
  );

  // ── 版の封印（証拠として固定する）──
  // 固定できるのは人が書くノートだけ（Wiki・スキル・AI 生成の文書は対象外）。
  const canSealSnapshots = !!fileId && !isWikiDoc && initialDoc?.source !== "skill" && initialDoc?.source !== "ai";
  const [sealSummaries, setSealSummaries] = useState<Record<string, SnapshotRowSeal>>({});
  useEffect(() => {
    if (!snapshots.some((m) => m.seal)) {
      setSealSummaries({});
      return;
    }
    let cancelled = false;
    summarizeSeals(getActiveProvider(), snapshots)
      .then((s) => {
        if (!cancelled) setSealSummaries(s);
      })
      .catch((e) => console.error("固定した記録の要約に失敗:", e));
    return () => {
      cancelled = true;
    };
  }, [snapshots]);

  // ノートを開いたら、確定待ちの時刻の証明を裏で付け直す（通知は出さない）
  useEffect(() => {
    if (!fileId || !snapshots.some((m) => m.seal)) return;
    let cancelled = false;
    const provider = getActiveProvider();
    retryPendingProofs(provider, fileId, snapshots)
      .then(async (changed) => {
        if (changed && !cancelled) setSnapshots(await listSnapshots(provider, fileId));
      })
      .catch((e) => console.error("時刻の証明の付け直しに失敗:", e));
    return () => {
      cancelled = true;
    };
  }, [fileId, snapshots]);

  // 証拠 zip の書き出し。中身（全文と素材）と大きさを先に伝えてから保存先を選んでもらう
  const handleExportSeal = useCallback(
    async (snapshotId: string, askFirst = true) => {
      if (!fileId) return;
      try {
        const ev = await collectEvidenceFiles(getActiveProvider(), fileId, snapshotId);
        if (!ev) {
          showVersionToast(t("version.seal.exportFailedToast"));
          return;
        }
        const mb = ev.totalBytes / (1024 * 1024);
        const size = mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(ev.totalBytes / 1024))} KB`;
        let msg = t("version.seal.exportConfirm", { size });
        if (ev.omittedMedia.length > 0) {
          msg += t("version.seal.exportOmitted", { count: String(ev.omittedMedia.length) });
        }
        if (askFirst && !(await confirmAction(msg, { confirmLabel: t("version.seal.exportSeal") }))) return;
        const { bytes, filename } = zipEvidence(ev);
        const saved = await downloadBlob(new Blob([bytes as BlobPart], { type: "application/zip" }), filename);
        if (saved) showVersionToast(t("version.seal.exportDoneToast"));
      } catch (e) {
        console.error("証拠の書き出しに失敗:", e);
        showVersionToast(t("version.seal.exportFailedToast"));
      }
    },
    [fileId, showVersionToast, t],
  );

  const [sealBusy, setSealBusy] = useState(false);
  const handleSealSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!fileId || sealBusy) return;
      if (!(await confirmAction(t("version.seal.confirm"), { confirmLabel: t("version.seal.seal") }))) return;
      setSealBusy(true);
      const provider = getActiveProvider();
      try {
        const res = await sealAndTimestamp(provider, fileId, snapshotId);
        setSnapshots(await listSnapshots(provider, fileId));
        const statuses = res.proofs.map((p) => p.status);
        showVersionToast(
          statuses.includes("confirmed")
            ? t("version.seal.doneToast")
            : statuses.every((s) => s === "unsupported")
              ? t("version.seal.doneUnsupportedToast")
              : t("version.seal.doneLaterToast"),
        );
        // 固定した直後に書き出しを促す（「あとで」も選べる。何度も聞かない）
        if (
          res.sealed &&
          (await confirmAction(t("version.seal.exportAfterSeal"), {
            confirmLabel: t("version.seal.exportSeal"),
            cancelLabel: t("version.seal.later"),
          }))
        ) {
          await handleExportSeal(snapshotId, false);
        }
      } catch (e) {
        console.error("版の固定に失敗:", e);
        showVersionToast(t("version.seal.failedToast"));
      } finally {
        setSealBusy(false);
      }
    },
    [fileId, sealBusy, showVersionToast, t, handleExportSeal],
  );

  const handleVerifySeal = useCallback(
    async (snapshotId: string) => {
      if (!fileId) return;
      try {
        const report = await verifySealReport(getActiveProvider(), fileId, snapshotId);
        if (!report) return;
        // 結果を見たその場で書き出せるよう、ボタンは「閉じる」と「証拠を書き出す」
        const exportNow = await confirmAction(formatSealReport(report, t), {
          cancelLabel: t("common.close"),
          confirmLabel: t("version.seal.exportSeal"),
        });
        if (exportNow) await handleExportSeal(snapshotId, false);
      } catch (e) {
        console.error("固定した内容の確認に失敗:", e);
      }
    },
    [fileId, t, handleExportSeal],
  );

  // エディタ内容変更時にも再生成をトリガー + ラベル自動設定
  const handleContentChange = useCallback(() => {
    // 開いたときの基準の取り直し（settleOpenedBaseline）が出した変更通知。中身は基準と同じ
    // なので「未保存」にしない。外部画像の取り込みと自動 OCR だけは呼ぶ — どちらも最初の
    // 呼び出しで「開いた時点にあった画像」を記録する。ここで呼ばないと記録が利用者の最初の
    // 編集にずれ、最初に貼った画像が取り込まれず読み取られない（開いた時点の画像は触らない）
    if (settlingOpenedRef.current) {
      remoteImportRef.current?.();
      autoOcrRef.current?.();
      return;
    }
    markDirty();
    labelAutoRef.current?.();
    triggerRegeneration();
    // 貼られたばかりの外部画像をローカルへ取り込む。OCR より先に呼ぶ:
    // OCR はローカル参照の画像だけを読むので、取り込みが済んでから拾わせる。
    remoteImportRef.current?.();
    // 貼られたばかりの画像があれば、その場で文字を読み取る（進行はトーストで見せる）
    autoOcrRef.current?.();
    // 日時が入る列を持つテーブル: 標準操作（+ 帯・Tab・ペースト）で行が増えたら
    // 日時の列（ふるまいを付けた列。無ければ先頭列）に日時を入れる
    applyLogTableTimestamps(
      editorRef.current,
      tableMetaStoreRef.current.blockIdsWithColumnType("datetime-auto"),
      new Date(),
      logTableColumnOptions(tableMetaStoreRef.current)
    );
    // ノートへのリンクの列が先頭から動いたら、先頭へ戻す（行の名前は先頭列が前提のため）
    pinNoteLinkColumns(
      editorRef.current,
      tableMetaStoreRef.current.blockIdsWithColumnType("note-link"),
      {
        metaOf: (id) => tableMetaStoreRef.current.getSnapshot()[id],
        onRenameColumn: (id, from, to) => tableMetaStoreRef.current.renameColumn(id, from, to),
        emptyHeaderName: tStatic("indexTable.colName"),
      }
    );
    // 空ノート予示を隠す（本文に 1 度でも変化があれば以降は非表示）
    setHasBeenEdited(true);
  }, [markDirty, triggerRegeneration]);

  // 表の中身を読んでいる側（計算ブロック）に、生きた列データを配り続ける。
  // ブロックの render に渡る editor.document は描画時点のまま古くなり、
  // BlockNoteView の onChange はプログラム的な updateBlock では発火しない（実測）。
  // onEditorContentChange はどちらでも発火するので、こちらを購読する
  useEffect(() => {
    const editor: any = mainEditor;
    if (!editor || typeof editor.onEditorContentChange !== "function") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      publishTableColumns(editor, tableMetaStoreRef.current);
      // calc → 表の書き戻しも同じ拍で適用する（差分が無ければ何もしない）
      applyCalcWritebacks(
        editor,
        tableMetaStoreRef.current.calcWritebacks as Record<string, CalcWritebackRequest[]>,
      );
    };
    const off = editor.onEditorContentChange(() => {
      // タイプ毎に全表を読み直すのは無駄なので少し待って 1 回にまとめる
      if (timer) clearTimeout(timer);
      timer = setTimeout(publish, 250);
    });
    // データ表の素材は本文の変更なしに後から届くので、到着でも配り直す
    const offData = subscribeDataTableData(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(publish, 250);
    });
    publish(); // 初期配布（ノートを開いた直後の計算にも効かせる）
    return () => {
      if (timer) clearTimeout(timer);
      if (typeof off === "function") off();
      offData();
    };
    // metas も依存に含める: キャプション変更（表の改名）は本文編集ではないため
    // onEditorContentChange が発火しない。表示名の変化はこの再実行で配り直す
  }, [mainEditor, tableMetaStore.metas]);

  // データ表への計算列は本文を変えない（セルに書かない）ので、宣言の変化でも列を配り直す。
  // 配り直しはストア側の同値スキップで収束する（同じ列なら参照が変わらない）
  useEffect(() => {
    const editor: any = mainEditor;
    if (!editor) return;
    publishTableColumns(editor, tableMetaStoreRef.current);
  }, [mainEditor, tableMetaStore.calcWritebacks]);

  // 書き戻しの宣言が変わった瞬間にも適用する（本文編集を伴わない、
  // 式の評価完了や ⇥ の設定直後のため）。applyCalcWritebacks は冪等
  useEffect(() => {
    applyCalcWritebacks(
      mainEditor,
      tableMetaStore.calcWritebacks as Record<string, CalcWritebackRequest[]>,
    );
  }, [mainEditor, tableMetaStore.calcWritebacks]);

  // 列の保護: このエディタの表ごとの保護（明示の「保護」の列 + 計算が書き込む列・セル）を
  // 解決する口を登録し、注釈・書き戻し宣言が変わったら装飾を描き直す（column-protection.ts）
  useEffect(() => {
    if (!mainEditor) return;
    setColumnProtectionResolver(mainEditor, (blockId) => {
      const store = tableMetaStoreRef.current;
      return resolveTableProtection(store.metas.get(blockId), store.calcWritebacks, blockId);
    });
    return () => setColumnProtectionResolver(mainEditor, null);
  }, [mainEditor]);
  useEffect(() => {
    refreshColumnProtection(mainEditor);
  }, [mainEditor, tableMetaStore.metas, tableMetaStore.calcWritebacks]);

  // 貼られた画像の自動 OCR。ノートを開いた時点の既存画像は対象外で、
  // このノートを開いている間に新しく入った画像だけを読む。
  const autoOcr = useAutoImageOcr({ editorRef, noteKey: fileId ?? "new" });
  autoOcrRef.current = autoOcr.scan;

  // 本文に入ったばかりの外部画像を、その場でローカルへ取り込む。
  // 自分で貼った画像は取り込み後ローカル参照になるので、外部メディアのバーは出ない。
  // 書き戻し先は liveEditorRef（editorRef ではない）: 取り込みの最中に言語の切り替えで
  // エディタが作り直され、editorRef が追いつく前に取り込みが解決すると、
  // 捨てられたインスタンスへ書いて消えるため。
  const remoteImport = useRemoteImageImport({
    editorRef: liveEditorRef,
    scope: remoteScope,
    uploadFile,
  });
  remoteImportRef.current = remoteImport.scan;

  // 初期コンテンツ
  const initialContent = useMemo(() => {
    const blocks = initialDoc?.pages?.[0]?.blocks;
    if (!blocks?.length) return undefined;
    return sanitizeBlocks(blocks);
  }, [initialDoc]);

  // 空ノート予示（EmptyNoteGuide）の表示可否
  // 初期ブロックが既に存在するノートでは最初から非表示。
  // 空ノートを開いた場合、最初の編集でトリガー済みにして以降隠す。
  const [hasBeenEdited, setHasBeenEdited] = useState(Boolean(initialContent));
  const isSkillDoc = initialDoc?.source === "skill";
  const showEmptyNoteGuide = !hasBeenEdited && !isWikiDoc && !isSkillDoc;

  // AI アシスタント起動 → Chat タブを開く
  const chatReqRef = useRef(aiAssistant.chatRequestSeq);
  useEffect(() => {
    if (aiAssistant.chatRequestSeq > chatReqRef.current) {
      chatReqRef.current = aiAssistant.chatRequestSeq;
      setRightTab("chat");
    }
  }, [aiAssistant.chatRequestSeq]);

  // Chat タブアクティブ時のスコープブロック ID リスト
  const chatScopeBlockIds = useMemo(() => {
    if (rightTab !== "chat" || aiAssistant.sourceBlockIds.length === 0 || !editorRef.current) {
      return [];
    }
    const blockId = aiAssistant.sourceBlockIds[0];
    const block = editorRef.current.getBlock(blockId);
    if (!block) return [blockId];
    // 見出し・step は「まとまり」なので配下ごとスコープにする
    if (block.type === "heading" || block.type === "step") {
      const scope = collectBlockScope(editorRef.current.document, block);
      return scope.map((b: any) => b.id);
    }
    return [blockId];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightTab, aiAssistant.sourceBlockIds, dirty]);

  // ページ外側パディング。下の JSX と、テーブルのはみ出し量計算の両方で使う
  // 本文枠が狭い（右パネルを開いた・サイドバーが開いている、など）ときは、枠の中の余白を
  // 詰めて文字の幅を確保する。判定は枠の幅（lib/pane-layout.ts）。広い枠は今までと同じ余白
  const paneNarrow = useNarrowPane(editorPaneEl, isDesktop);
  const {
    padLeft: pagePadLeft,
    padRight: pagePadRight,
    gutterLeft: editorGutterLeft,
    gutterRight: editorGutterRight,
  } = resolvePaneSpacing({
    isDesktop,
    hasLabels: labelStore.labels.size > 0,
    narrow: paneNarrow,
  });
  // 本文カラム（828px）より広いテーブルを右の余白へ張り出させる
  useWideTableBleed(editorPaneEl, {
    padLeft: pagePadLeft,
    padRight: pagePadRight,
    fullWidth,
    gutter: editorGutterRight,
  });

  // ── 引用ブロックの「出典を開く」 ──
  // 元のメモが素材から取った文なら、その素材をノートの横のピークに開く。PDF はメモに残した
  // ページと文（sourceAsset.quote）へスクロールして印を付ける。素材が一覧に無ければ出さない
  const resolveQuoteSourceOpener = (memo: CaptureEntry): (() => void) | null => {
    const source = memo.sourceAsset;
    if (!source) return null;
    const asset = mediaIndex?.media.find((m) => m.fileId === source.fileId);
    if (!asset) return null;
    return () => {
      setMaterialPeekFocus({
        fileId: asset.fileId,
        focus: {
          key: `${memo.id}:${Date.now()}`,
          ...(source.pageNumber !== undefined ? { pageNumber: source.pageNumber } : {}),
          ...(source.quote ? { quote: source.quote } : {}),
        },
      });
      setMaterialSidePeekEntry(asset);
    };
  };

  // ── 横に開いた素材で選んだ文（PDF・文書・URL のリーダー） ──
  // 「メモに保存」はメモだけ作る。「ノートに引用」はメモを作り、そのメモをこのノートの
  // カーソルの位置へ引用する（メモ一覧の「挿入」と同じ quote ＋ memoQuotes。出典＝素材とページはメモ側に残る）。
  // 書けないノート（アーカイブ・ゴミ箱）と、未登録の URL（出典の素材がまだ無い）では、どちらも出さない
  const canSaveSelection = !!onSaveSelectionMemo && !readOnlyPage && !materialPeekUrlUnregistered;
  const peekSelectionMemo = canSaveSelection
    ? (source: CitationSource) => { void onSaveSelectionMemo?.(source); }
    : undefined;
  const peekSelectionQuote = canSaveSelection
    ? {
        onQuoteToNote: async (source: CitationSource) => {
          const entry = await onSaveSelectionMemo?.(source, { quoted: true });
          if (!entry) return;
          const editor = liveEditor(editorRef.current);
          if (!editor) return;
          const currentBlock = editor.getTextCursorPosition?.()?.block;
          const blockId = insertMemoQuote(editor, entry, {
            after: currentBlock?.id,
            // カーソルが空の段落にあれば、その段落を引用で置き換える
            replaceIfEmpty: currentBlock?.id,
            onRemoveBlock: (id) => removeBlockMetadata([id]),
          });
          if (!blockId) return;
          registerMemoQuote(memoQuoteStore, blockId, entry);
          if (fileId) onRecordMemoUsage?.(entry.id, fileId, title);
          markDirty();
        },
      }
    : null;

  // ── レンダリング ──
  return (
    <>
      <ProvIndicatorLayer
        hidden={!isDesktop && rightTab !== null}
      />
      <IndexTableIconLayer editorRef={editorRef} />
      {/* 素材ブロック（画像・動画・PDF）のメモの印。メインのノート編集だけ（テンプレート編集は captureIndex が無い）。
          アーカイブ・ゴミ箱のノートは読むだけ */}
      {/* 紐づいた引用ブロック（メモの引用）の縦線と印。メインのノート編集だけ。読むだけの画面では反映・解除を出さない */}
      {captureIndexProp && !templateEditing && (
        <MemoQuoteLayer
          editor={mainEditor}
          wrapperEl={editorPaneEl}
          captureIndex={captureIndexProp}
          editable={!readOnlyPage}
          onOpenMemo={onOpenMemoSource}
          resolveOpenSource={resolveQuoteSourceOpener}
          hidden={!isDesktop && rightTab !== null}
        />
      )}
      {/* 画像の注釈（文字・矢印・四角・円）。画像の DOM は読むだけで、外枠へポータルで重ねる。
          テンプレート編集中は置かない（MemoBlockLayer と同じ） */}
      {!templateEditing && (
        <ImageAnnotationBlockLayer
          editor={mainEditor}
          wrapperEl={editorPaneEl}
          editable={!readOnlyPage}
          hidden={!isDesktop && rightTab !== null}
        />
      )}
      {captureIndexProp && !templateEditing && (
        <MemoBlockLayer
          editor={mainEditor}
          wrapperEl={editorPaneEl}
          captureIndex={captureIndexProp}
          mediaIndex={mediaIndex}
          onCreateMemo={readOnlyPage ? undefined : onCreateAssetMemo}
          onOpenMedia={onOpenMedia}
          onOpenMemo={onOpenMemoSource}
          hidden={!isDesktop && rightTab !== null}
        />
      )}
      <TableCaptionLayer
          editorRef={editorRef}
          onReimport={handleTableReimport}
          onExpand={handleTableExpand}
          onConvertToDataTable={handleTableToDataTable}
        />
      <TableExpandModal
        data={tableExpandData}
        onClose={() => setTableExpandData(null)}
        onSort={handleTableExpandSort}
        activeSort={tableExpandSort}
      />
      <BlockHoverHighlight />
      <ScopeHighlight blockIds={chatScopeBlockIds} />
      {/* ブロックメニュー「メモ」からのブロック紐付きメモ入力 */}
      {blockMemoTarget && onCreateNoteMemo && (
        <CaptureDialog
          variant={isDesktop ? "centered" : "fullscreen"}
          // 付け先はこのブロック（選んだ文にメモのときは blockText が選んだ文字）。
          // 「このブロックにメモ」が目的の入口なので ✕ では外せない
          target={{
            kind: "block",
            fileId: fileId ?? "",
            blockId: blockMemoTarget.blockId,
            blockText: blockMemoTarget.blockText,
            asset: resolveBlockAsset(blockMemoTarget.blockId),
          }}
          targetRemovable={false}
          submitting={blockMemoSubmitting}
          // このノートについてのメモなので、候補も既定値もこのノートのフォルダ
          folderOptions={noteContexts}
          defaultFolder={noteContexts[0]}
          onSubmit={async (text, folder) => {
            setBlockMemoSubmitting(true);
            try {
              const asset = resolveBlockAsset(blockMemoTarget.blockId);
              await onCreateNoteMemo(
                text,
                asset ? { ...blockMemoTarget, asset: { fileId: asset.fileId, type: asset.type } } : blockMemoTarget,
                folder,
              );
              setBlockMemoTarget(null);
            } catch {
              // 保存に失敗した。右下のピルで知らせてあるので、ダイアログは開いたまま文を残す
            } finally {
              setBlockMemoSubmitting(false);
            }
          }}
          onClose={() => {
            if (!blockMemoSubmitting) setBlockMemoTarget(null);
          }}
        />
      )}
      {/* URL ペーストスタイル選択メニュー */}
      {pastedUrl && (
        <UrlPasteMenu
          url={pastedUrl.url}
          position={pastedUrl.position}
          onSelectBookmark={() => handleInsertBookmarkDirect(pastedUrl.url, pastedUrl.blockId)}
          onSelectLink={() => handleInsertLinkDirect(pastedUrl.url, pastedUrl.blockId)}
          onSelectVideo={() => handleInsertBookmarkDirect(pastedUrl.url, pastedUrl.blockId, "large")}
          onDismiss={() => setPastedUrl(null)}
        />
      )}
      {/* データ取り込みダイアログ（データ素材ピッカー・ドロップの共通の行き先） */}
      {dataImportFile && (
        <DataImportModal
          fileName={dataImportFile.fileName}
          text={dataImportFile.text}
          initialOptions={dataImportFile.initialOptions}
          initialTarget={dataImportFile.initialTarget}
          initialExtract={dataImportFile.initialExtract}
          readFromNote={dataImportFile.readFromNote}
          // リンクした素材は、元のファイルを素材にしないので、素材を読むデータ表にはしない（表に取り込む）
          showTargetChoice={!dataImportFile.linked}
          onCancel={() => setDataImportFile(null)}
          onConfirm={(result) => handleDataImportConfirm(dataImportFile, result)}
        />
      )}
      {/* メディアピッカーモーダル */}
      {pickerMediaType && (
        <MediaPickerModal
          mediaIndex={mediaIndex ?? null}
          mediaType={pickerMediaType}
          onSelect={handlePickerSelect}
          onClose={() => setPickerMediaType(null)}
          onUpload={uploadFile}
          // データは「まず中身を見せる」ので、ここではアップロードしない
          onPickLocalFile={
            pickerMediaType === "data" ? handleDataImportFilePicked : undefined
          }
          allowDisplayMode
        />
      )}
      {/* チャートの「素材のデータから」: データ素材ピッカー → 取り込みダイアログ → 系列 */}
      {chartAssetRequest && (
        <ChartAssetSourceFlow
          mediaIndex={mediaIndex ?? null}
          uploadAsset={uploadAsset}
          onDone={(result) => {
            setChartAssetRequest(null);
            chartAssetRequest.onDone(result);
          }}
          onCancel={() => setChartAssetRequest(null)}
        />
      )}
      {/* メモピッカーモーダル（スラッシュメニュー /memo から） */}
      <MemoPickerModal
        open={memoPickerOpen}
        onClose={() => setMemoPickerOpen(false)}
        captureIndex={captureIndexProp ?? null}
        onSelect={(entry: CaptureEntry) => {
          // メモを quote ブロック 1 個として、カーソルの後ろに挿入する（出典なしのメモも）。
          // 本文の改行は残し、出典は「— 出典」を italic+gray で添える（buildMemoInsertBlock）。
          // 元のメモとの紐づけをページの memoQuotes に書き、メモの usedIn も記録する。
          // 古いエディタ（ノート切替で作り直されたもの）を掴んだままにならないよう liveEditor を通す
          const editor = liveEditor(pickerEditorRef.current) ?? editorRef.current;
          if (!editor) return;
          const currentBlock = editor.getTextCursorPosition()?.block;
          const blockId = insertMemoQuote(editor, entry, {
            after: currentBlock?.id,
            // スラッシュだけの空ブロックは取り除く
            replaceIfEmpty: currentBlock?.id,
            onRemoveBlock: (id) => removeBlockMetadata([id]),
          });
          if (blockId) {
            registerMemoQuote(memoQuoteStore, blockId, entry);
            if (fileId) onRecordMemoUsage?.(entry.id, fileId, title);
          }
          markDirty();
        }}
      />
      {/* URL ピッカーモーダル（スラッシュメニュー /bookmark から） */}
      {urlSlashPickerOpen && (
        <MediaPickerModal
          mediaIndex={mediaIndex ?? null}
          mediaType="url"
          onSelect={handleUrlSlashPickerSelect}
          onClose={() => setUrlSlashPickerOpen(false)}
          onAddUrlBookmark={onAddUrlBookmark}
          allowDisplayMode
        />
      )}
      {/* テンプレートとして共有ダイアログ（⋯ メニューから） */}
      <ShareToFolderDialog
        open={moveFolderDialogOpen}
        mode="move"
        excludeRoot={moveFromRoot}
        itemTitle={title}
        busy={shareBusy}
        onConfirm={(root) => handleMoveShared(root)}
        onClose={() => setMoveFolderDialogOpen(false)}
      />
      <ShareToFolderDialog
        open={shareFolderDialogOpen}
        itemTitle={title}
        busy={shareBusy}
        onConfirm={(root) => handleShare(root)}
        onClose={() => setShareFolderDialogOpen(false)}
      />
      <ShareTemplateDialog
        open={shareTemplateOpen}
        defaultTitle={title}
        sourceNote={fileId ? { id: fileId, title } : undefined}
        resolveSource={resolveTemplateSource}
        onClose={() => setShareTemplateOpen(false)}
        onShared={(entries) =>
          window.alert(
            entries.length > 1
              ? t("share.template.successMany", { count: String(entries.length) })
              : t("share.template.success"),
          )
        }
      />
      {/* テンプレートとして保存ダイアログ（⋯ メニューから） */}
      <SaveTemplateDialog
        open={saveTemplateOpen}
        defaultTitle={title}
        sourceNote={fileId ? { id: fileId, title } : undefined}
        resolveSource={resolveSaveTemplateSource}
        onClose={() => setSaveTemplateOpen(false)}
        onSaved={() => window.alert(t("template.save.success"))}
      />
      {/* 元のノートへ変更を提案するダイアログ（⋯ メニューから） */}
      {canPropose && forkedFrom?.sharedId && (
        <ProposeChangesDialog
          open={proposeOpen}
          targetId={forkedFrom.sharedId}
          forkedFrom={forkedFrom}
          isUpdate={isProposalShared}
          resolveSource={resolveProposalSource}
          resolveBase={resolveProposalBaseForNote}
          onClose={() => setProposeOpen(false)}
          onShared={handleProposalShared}
        />
      )}
      {/* 共有に反映（作者が更新を受け付けているノートの写しだけ） */}
      {canUpdateShared && forkedFrom?.sharedId && (
        <UpdateSharedNoteDialog
          open={updateSharedOpen}
          targetId={forkedFrom.sharedId}
          resolveSource={resolveUpdateSource}
          noteId={fileId ?? undefined}
          readable={readableCopyContext}
          onClose={() => setUpdateSharedOpen(false)}
          onUpdated={handleSharedUpdated}
          onConflict={() => setUpdateConflictOpen(true)}
        />
      )}
      <UpdateConflictDialog
        open={updateConflictOpen}
        onFork={() => void handleUpdateConflictFork()}
        onPropose={
          canPropose
            ? () => {
                setUpdateConflictOpen(false);
                setProposeOpen(true);
              }
            : undefined
        }
        onClose={() => setUpdateConflictOpen(false)}
      />
      {/* テンプレートピッカーモーダル（スラッシュメニュー /template から） */}
      {templatePicker.dialog}
      {/* 引用ピッカーモーダル（スラッシュメニュー /claims, /Insights から） */}
      {citePickerKind && (
        <CitePickerModal
          noteIndex={noteIndex ?? null}
          kind={citePickerKind}
          onConfirm={handleCitePickerConfirm}
          onClose={() => setCitePickerKind(null)}
        />
      )}
      {sharedCitePickerOpen && (
        <SharedCitePickerModal
          onConfirm={(entries) => {
            const editor = pickerEditorRef.current ?? editorRef.current;
            insertSharedCitations(editor, entries);
          }}
          onClose={() => setSharedCitePickerOpen(false)}
        />
      )}
      {/* ヘッダー */}
      <div className="px-3 md:px-4 py-2.5 md:py-2 border-b border-border flex items-center gap-2 md:gap-3 shrink-0">
        {/* 計画のノートは題の左に札を出す（フォルダの名前では分からなくなったため） */}
        {hasNoteKind && noteKind === "plan" && <PlanNoteChip />}
        <div
          className="flex-1 min-w-0 text-sm font-medium text-muted-foreground truncate"
          title={title}
        >
          {title || t("editor.titlePlaceholder")}
        </div>
        {!isWikiDoc && aiAvailable && agentConfigured && isStandardTierEnabled() && (
          <KnowledgeStatusChip
            wikiEntries={wikiEntriesForCurrentNote}
            onAdd={onIngestToWiki}
            onOpen={(wikiNoteId) => onNavigateNote(wikiNoteId)}
            disabled={!fileId || saving}
          />
        )}
        {/* テンプレートの閲覧は何も書かないので、保存の状態を出さない */}
        {!templateViewOnly && (
          <span className="text-[10px] text-muted-foreground shrink-0">
            {saving ? t("common.saving") : dirty ? t("common.unsaved") : t("common.saved")}
          </span>
        )}
        {/* 派生元（§25b F）。提案中は状態バッジと並べる（派生元 → 提案の状態の順）。
            クリックで元の共有エントリを全画面で開く */}
        {forkedFrom?.sharedId && isTauri() && sharedRoot && (
          <NoteForkedFromChip
            forkedFrom={forkedFrom}
            onOpen={(sharedId) => openSharedEntry(sharedId)}
          />
        )}
        {/* 行の記録。この計画（または複製）の行から作って共有されたノートの数。
            押すと右パネルに行ごとの一覧が開く。1 件も無いうちは出ない */}
        {planRecordCount > 0 && isTauri() && sharedRoot && (
          <NotePlanRecordsBadge
            planIds={planRecordIds}
            selfEmail={sharedAuthor?.email}
            onClick={() => setRightTab("planRecords")}
          />
        )}
        {/* 提案として共有しているノートは「共有」ではなく提案の状態を出す
            （このノート自身が共有されているわけではない） */}
        {isShared && !isProposalShared && (
          <span
            className="text-[10px] px-1.5 py-0.5 rounded-md bg-primary/10 text-primary shrink-0 inline-flex items-center gap-1"
            data-tooltip={t("share.badgeTooltip")}
          >
            <Share2 size={10} />
            {t("share.badge")}
          </span>
        )}
        {/* 提案として共有しているノートは、共有済みバッジの代わりに提案の状態を出す */}
        {isProposalShared && isTauri() && sharedRoot && sharedRefState && (
          <NoteProposalStatusBadge
            proposalId={sharedRefState.id}
            // 取り込まれた提案の基準版の控えは、もう使い道が無いので片付ける（§25b C-3）
            onAdopted={fileId ? () => void clearForkBase(fileId) : undefined}
          />
        )}
        {/* 外の AI が出した改訂の案。押すと右パネルの「AI の改訂案」が開く */}
        {revisionOfferCount > 0 && (
          <NoteRevisionOffersBadge count={revisionOfferCount} onClick={() => setRightTab("aiRevisions")} />
        )}
        {/* 共有済みバッジの横に「提案 N」。押すと右パネルの提案タブが開く */}
        {isShared && !isProposalShared && isTauri() && sharedRoot && sharedRefState && (
          <NoteProposalsBadge
            targetId={sharedRefState.id}
            onClick={() => setRightTab("proposals")}
          />
        )}
        {/* 共有済みバッジの横に「コメント N」。押すと右パネルのコメントタブが開く */}
        {isShared && isTauri() && sharedRoot && sharedRefState && (
          <NoteSharedCommentsBadge
            targetId={sharedRefState.id}
            onClick={() => setRightTab("comments")}
          />
        )}
        {/* 紙の写真から入れる（AI が要る。普通のノートだけ。デスクトップ版に限らない）。マイクの左隣 */}
        {aiAvailable && agentConfigured && !isWikiDoc && !isSkillDoc && !readOnlyPage && (
          <PaperNotesButton
            // ステップの無いノートでも開ける（入れる場所は本文の行で決める）。
            // 保存前の新しいノートでは先に保存し、id が付いてから開く（写真は素材としてノートに結ぶ）
            onClick={() => {
              void ensureFileId().then((id) => {
                if (id) setPaperNotesOpen(true);
              });
            }}
          />
        )}
        {/* 声で書く（デスクトップ版の普通のノートだけ。AI は要らない）。▾ の「録音から入れる…」だけ AI が要る */}
        {canUseVoiceWriting({ tauri: isTauri(), isWikiDoc: !!isWikiDoc, isSkillDoc: !!isSkillDoc, archived: !!archived || newerVersion || unknownBlocksLocked, trashed: !!trashed }) && (
          <VoiceWritingButton
            noteId={fileId}
            // 保存前の新しいノートでも出す。始めるときに保存し、id が付いてから書き始める
            ensureNoteId={ensureFileId}
            getEditor={() => editorRef.current}
            onImport={aiAvailable && agentConfigured ? () => setVoiceRoutingOpen(true) : undefined}
            aiEnabled={!!aiAvailable && !!agentConfigured}
            onAsk={handleVoiceAsk}
          />
        )}
        <NoteHeaderMenu
          onSave={saveNow}
          onTakeSnapshot={
            fileId && !isWikiDoc && initialDoc?.source !== "ai" && initialDoc?.source !== "skill"
              ? handleTakeSnapshot
              : undefined
          }
          saveDisabled={saving}
          onGenerateTitle={
            // 普通のノートだけ（Wiki / Skill の題は別の仕組みが持つ）。AI を使っていないなら出さない。
            // read-only（アーカイブ/ゴミ箱）では保存できないので隠す
            !isWikiDoc && !isSkillDoc && !readOnlyPage && aiAvailable && agentConfigured
              ? () => void handleGenerateTitle()
              : undefined
          }
          generatingTitle={generatingTitle}
          onExportPdf={handleExportPdf}
          pdfExporting={pdfExporting}
          onExportMarkdown={handleExportMarkdown}
          onExportDocx={handleExportDocx}
          onExportProvJsonLd={handleExportProvJsonLd}
          provExportDisabled={!fileId}
          onExportPlanProv={noteKind === "plan" && hasNoteKind && onExportPlanProv ? () => onExportPlanProv(captureDocument()) : undefined}
          isPlan={noteKind === "plan"}
          onTogglePlan={
            // 普通のノートだけ。read-only（アーカイブ/ゴミ箱）では保存できないので隠す
            hasNoteKind && !isWikiDoc && !isSkillDoc && !readOnlyPage
              ? () => {
                  const next: NoteKind = noteKindRef.current === "plan" ? "note" : "plan";
                  noteKindRef.current = next;
                  setNoteKind(next);
                  markDirty();
                }
              : undefined
          }
          onIngestToWiki={onIngestToWiki}
          ingestDisabled={!fileId || saving}
          onDeriveWholeNote={onDeriveWholeNote && !isWikiDoc ? onDeriveWholeNote : undefined}
          deriveDisabled={!fileId || saving || derivingDisabled}
          isWikiDoc={isWikiDoc}
          inKnowledge={wikiEntriesForCurrentNote.length > 0}
          onOpenKnowledge={
            wikiEntriesForCurrentNote.length > 0
              ? () => onNavigateNote(`wiki:${wikiEntriesForCurrentNote[0].noteId}`)
              : undefined
          }
          archived={archived}
          onArchive={onArchiveNote}
          archiveDisabled={!fileId || saving}
          onRestore={onRestoreFromArchive}
          trashed={trashed}
          onRestoreFromTrash={onRestoreFromTrash}
          onDelete={onDeleteNote}
          deleteDisabled={!fileId || saving}
          onShare={
            // 提案として共有している間は通常の「チームと共有」を出さない
            // （1 つの手元ノートが 2 通の封筒を指せない）。
            // テンプレートの編集画面はノートではないので、共有・テンプレート化を出さない
            // （提案は派生元を持たないので canPropose が自然に外す）
            templateEditing ? undefined : !isSkillDoc && !isProposalShared ? handleShare : undefined
          }
          onMoveShared={
            // 自分の共有コピーがあり、移す先がある（共有フォルダが 2 件以上）ときだけ
            // 表示できないブロックがあって読むだけのあいだは出さない（移すと手元の本文を書き戻すため）
            !templateEditing && !isSkillDoc && !isProposalShared && !unknownBlocksLocked && sharedRefState && getSharedFolders().length > 1
              ? () => void openMoveShared()
              : undefined
          }
          onShareTemplate={
            // 雛形として配るのはノートだけ（Wiki / Skill は本文の性格が違う）
            !isSkillDoc && !isWikiDoc && !templateEditing ? () => setShareTemplateOpen(true) : undefined
          }
          onSaveAsTemplate={
            // 出す条件は onShareTemplate と同じ + 保存先が appData の 4 メソッドを持つこと
            !isSkillDoc && !isWikiDoc && !templateEditing && isUserTemplateSupported(getActiveProvider())
              ? () => setSaveTemplateOpen(true)
              : undefined
          }
          onProposeToSource={canPropose ? () => setProposeOpen(true) : undefined}
          onUpdateShared={canUpdateShared ? () => setUpdateSharedOpen(true) : undefined}
          onWithdrawProposal={
            isProposalShared ? () => void handleWithdrawProposal() : undefined
          }
          isProposalShared={isProposalShared}
          shareDisabled={!!shareDisabledReason || saving}
          shareDisabledReason={shareDisabledReason}
          shareHint={
            adoptedProposalCount > 0
              ? `${sharePrivateHistoryHint}\n${t("proposal.adopt.shareHint", { count: String(adoptedProposalCount) })}`
              : sharePrivateHistoryHint
          }
          isShared={isShared}
          shareBusy={shareBusy}
          onCopyLink={
            fileId
              ? () => {
                  // このノート（Knowledge なら #knowledge/<種別>/<id>）を開ける URL をコピー。
                  // 外部に貼ればそのページを開け、Graphium の別ノートに貼ると @リンクになる。
                  const url = isWikiDoc
                    ? buildKnowledgeLink(initialDoc?.wikiMeta?.kind ?? "concept", fileId)
                    : buildNoteLink(fileId);
                  void navigator.clipboard?.writeText(url);
                }
              : undefined
          }
          fullWidth={fullWidth}
          onToggleFullWidth={
            // read-only（アーカイブ/ゴミ箱）では保存できないため項目ごと隠す
            !readOnlyPage ? () => applyBodyWidth(toggleFullWidthChoice(currentBodyWidth())) : undefined
          }
          paperA4={paperSize === "a4"}
          onToggleA4={
            // モバイルは全幅の別の作りで用紙にしないので、項目ごと隠す
            !readOnlyPage && isDesktop ? () => applyBodyWidth(toggleA4Choice(currentBodyWidth())) : undefined
          }
          t={t}
        />
      </div>

      {/* タイトルバー直下のサブヘッダー（WikiBanner / SkillBanner 用、D1 配置） */}
      {subHeaderSlot}

      {/* 新しい版のアプリが保存したページ。読むだけで開く（案 A）。ナレッジ・スキルでも出す */}
      {newerVersion && (
        <NewerVersionBanner
          updateAction={newerVersionUpdateAction()}
          onUpdate={() => void handleNewerUpdate()}
          checking={checkingNewerUpdate}
        />
      )}
      {/* このアプリが知らない種類のブロックを含むページ。読むだけで開き、確認つきで「このまま編集する」 */}
      {unknownBlocksLocked && (
        <NewerVersionBanner
          variant="unknownBlocks"
          unknownTypes={unknownBlockTypes}
          updateAction={newerVersionUpdateAction()}
          onUpdate={() => void handleNewerUpdate()}
          checking={checkingNewerUpdate}
          onEditAnyway={() => void handleEditAnyway()}
        />
      )}

      {/* 通常ノートのアーカイブバナー。Wiki / Skill は専用バナー（subHeaderSlot）が
          アーカイブ表示を担うため除外する。エディタは archived のとき read-only
          （editable={!archived}）なので、ここでは状態の可視化と復元導線を提供する。 */}
      {archived && !isWikiDoc && !isSkillDoc && (
        <div style={{ padding: "0 16px", marginTop: 8 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              maxWidth: 720,
              margin: "0 auto",
              padding: "6px 12px",
              borderRadius: "var(--r-1)",
              background: "var(--paper)",
              border: "1px solid var(--rule)",
              color: "var(--ink-2)",
              fontSize: 13,
            }}
          >
            <Archive size={14} style={{ flexShrink: 0, color: "var(--ink-3)" }} />
            <span style={{ flex: 1, lineHeight: 1.4 }}>{t("archive.archivedHint")}</span>
            {onRestoreFromArchive && (
              <button
                onClick={onRestoreFromArchive}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  flexShrink: 0,
                  padding: "4px 10px",
                  borderRadius: "var(--r-1)",
                  border: "1px solid var(--rule)",
                  background: "var(--paper-2)",
                  color: "var(--ink-2)",
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                <ArchiveRestore size={13} />
                {t("archive.restore")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 通常ノートのゴミ箱バナー。ゴミ箱ノートはノートリンク経由で開けてしまうため、
          read-only（editable={!trashed}）にしたうえで「ゴミ箱にある」ことを明示し、
          復元導線を出す。archived と trashed は排他（両立しない）。 */}
      {trashed && !isWikiDoc && !isSkillDoc && (
        <div style={{ padding: "0 16px", marginTop: 8 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              maxWidth: 720,
              margin: "0 auto",
              padding: "6px 12px",
              borderRadius: "var(--r-1)",
              background: "var(--paper)",
              border: "1px solid var(--rule)",
              color: "var(--ink-2)",
              fontSize: 13,
            }}
          >
            <Trash2 size={14} style={{ flexShrink: 0, color: "var(--ink-3)" }} />
            <span style={{ flex: 1, lineHeight: 1.4 }}>{t("trash.trashedHint")}</span>
            {onRestoreFromTrash && (
              <button
                onClick={onRestoreFromTrash}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  flexShrink: 0,
                  padding: "4px 10px",
                  borderRadius: "var(--r-1)",
                  border: "1px solid var(--rule)",
                  background: "var(--paper-2)",
                  color: "var(--ink-2)",
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                <ArchiveRestore size={13} />
                {t("trash.restoreFromTrash")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 本文に外部ホストの画像・動画・音声・PDF があり、まだ読み込んでいないときの導線。
          読み込むまでそのホストへは接続しない（blocks/remote-content/）。 */}
      <RemoteContentBar scope={remoteScope} />

      <div ref={setRightPanelRow} className="flex h-full w-full overflow-hidden">
        {/* 左: エディタ。デスクトップで右パネルが開いているときは 360px を下限にする:
            右パネルとサイドピークは縮められる（flex-shrink）ので、3 つが並んで足りないときに
            先に縮むのはそちら。エディタが先に 0 まで潰れる（タイトルが 1 文字ずつ折れる）ことはない。
            ただし行が狭くて「本文 360px + パネルの下限 300px + レール」が収まらない幅では、本文が
            譲る（RIGHT_PANEL_BODY_MIN_WIDTH）。譲らないと行が overflow-hidden なので、
            パネルの右側とレールが行の外へ押し出されて切れる。
            右パネルを閉じてピークだけ inline で開いているときも同じ下限を付ける（ピークの下限 300px +
            レール 40px を残す式が同じになる）。付けないと、ピークの既定幅（38vw）が優先されて、
            本文が 360px を割る（行 704px でピーク 365px・本文 299px）。inline にするかどうかの判定
            （shouldOverlaySidePeek）は、この下限が収まる幅だけを inline にする。 */}
        <div
          ref={setEditorPaneEl}
          data-label-wrapper
          className="flex-1 overflow-auto relative"
          // 溝の幅は CSS 変数で本文（.bn-editor。app.css）とタイトル・文脈タグに配る。
          // .bn-editor は ProseMirror の DOM なので属性は書かず、外側のこの要素から渡す。
          // data-narrow-pane（NARROW_PANE_ATTR）は来歴ラベルのバッジ（prov-indicator）が狭い枠の置き方に切り替える印
          {...(paneNarrow ? { [NARROW_PANE_ATTR]: "" } : {})}
          style={{
            minWidth: isDesktop && (rightTab || sidePeekInline) ? RIGHT_PANEL_BODY_MIN_WIDTH : 0,
            ["--gph-gutter-left" as string]: `${editorGutterLeft}px`,
            ["--gph-gutter-right" as string]: `${editorGutterRight}px`,
          }}
        >
          {/* 左右の枠: 旧ブロックラベル UI 用に 100px 取っていた名残を撤去し、
              SidePeek と同じ「基本 24px・右はラベルバッジがある時だけ 80px」に揃える。
              条件はブロックラベルのみ — リンクはバッジを描画しない
              （prov-indicator.tsx は label 無しを return null する）ので、リンクを
              条件に入れるとステップを繋いだ瞬間に本文幅が跳ねる。
              ドラッグハンドル分の余白は .bn-editor 自体の padding-inline（既定 54px。枠が狭いときは詰める）が持つ。 */}
          <div style={{ padding: "16px 0", paddingLeft: pagePadLeft, paddingRight: pagePadRight, paddingBottom: isDesktop ? 16 : 72 }}>
          {/* 読みやすい行長のための中央カラム（Notion の本文幅と同じ考え方）。
              828px = 本文テキスト 720px + .bn-editor の padding-inline 54px×2。
              タイトル・文脈タグも同じ溝（--gph-gutter-left / -right）で本文と左端が揃っているため一緒に包む。
              doc.fullWidth（ヘッダー ⋯ メニューのトグル）で解除できる。
              狭い画面では 828px に届かず従来どおり全幅になる。
              doc.paperSize === "a4"（同じメニュー。fullWidth とは排他）のときは、この中央カラムを
              机の上の用紙（A4 の印字幅 170mm）に置き換える（PaperFrame）。本文枠が用紙より狭いときは
              流れる本文に戻す。標準・幅いっぱいのときの DOM は今と同じ。 */}
          <PaperFrame
            mode={effectivePaperMode(paperSize, { isDesktop })}
            paneEl={editorPaneEl}
            bleed={{ top: 16, right: pagePadRight, bottom: 16, left: pagePadLeft }}
            fullWidth={fullWidth}
            overlay={<PageGuides title={title} labels={labelStore.labels} />}
          >

            <textarea
              value={title}
              onChange={handleTitleChange}
              onInput={(e) => {
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = el.scrollHeight + "px";
              }}
              ref={(el) => {
                if (el) {
                  el.style.height = "auto";
                  el.style.height = el.scrollHeight + "px";
                }
              }}
              {...titleCompositionHandlers}
              onKeyDown={(e) => {
                // IME 変換確定の Enter を奪わない。isComposing / keyCode 229 だけの
                // ガードでは WKWebView（デスクトップ）の compositionend → keydown(13)
                // 順を取りこぼす。これを忘れると、変換確定の Enter で focus が editor
                // に移り、確定文字がエディタの 1 行目へ流れ込む（タイトル直下に
                // 同じ文字が現れる）バグになる。
                if (e.key === "Enter" && !isTitleImeKey(e)) {
                  e.preventDefault();
                  editorRef.current?.focus();
                }
              }}
              rows={1}
              placeholder={t("editor.titlePlaceholder")}
              aria-label={t("editor.titlePlaceholder")}
              className="block w-full bg-transparent border-none outline-none text-foreground placeholder:text-muted-foreground/50 text-3xl font-bold leading-tight mt-3 mb-5 pl-[var(--gph-gutter-left,54px)] pr-[var(--gph-gutter-right,54px)] resize-none overflow-hidden break-words"
            />
            {/* 文脈タグ行（タイトル直下・人間ノートのみ）。本文と同じ autosave 経路で保存する */}
            {/* 保存前の新しいノートでも出す（選ぶと自動保存の経路でノートごと保存される） */}
            {!isWikiDoc && !isSkillDoc && (
              <div className="pl-[var(--gph-gutter-left,54px)] pr-[var(--gph-gutter-right,54px)] -mt-3 mb-5 flex flex-wrap items-center gap-1.5">
                {noteContexts.map((c) => (
                  <ContextBadge
                    key={c}
                    value={c}
                    onRemove={() => {
                      const next = removeNoteContext(noteContextsRef.current, c) ?? [];
                      noteContextsRef.current = next;
                      setNoteContexts(next);
                      markDirty();
                    }}
                    removeLabel={t("nav.removeContext")}
                  />
                ))}
                <button
                  type="button"
                  onClick={(e) => {
                    if (headerContextPickerPos) {
                      setHeaderContextPickerPos(null);
                      return;
                    }
                    const r = e.currentTarget.getBoundingClientRect();
                    setHeaderContextPickerPos({ top: r.bottom + 4, left: r.left, anchorRect: r });
                  }}
                  className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
                  data-tooltip={noteContexts.length > 0 ? t("nav.addContext") : t("nav.noteContextsTooltip")}
                >
                  ＋ {t("nav.noteContexts")}
                </button>
                {headerContextPickerPos && (
                  <ContextTagPicker
                    position={headerContextPickerPos}
                    onClose={() => setHeaderContextPickerPos(null)}
                    title={t("nav.noteContexts")}
                    selected={noteContexts}
                    suggestions={aggregateNoteContexts(noteIndex?.notes ?? [])}
                    placeholder={t("nav.contextPlaceholder")}
                    createLabel={(v) => t("nav.createContext", { value: v })}
                    clearLabel={t("nav.clearContexts")}
                    emptyText={t("nav.contextEmpty")}
                    onAdd={(v) => {
                      const next = addNoteContext(noteContextsRef.current, v) ?? [];
                      noteContextsRef.current = next;
                      setNoteContexts(next);
                      markDirty();
                    }}
                    onRemove={(v) => {
                      const next = removeNoteContext(noteContextsRef.current, v) ?? [];
                      noteContextsRef.current = next;
                      setNoteContexts(next);
                      markDirty();
                    }}
                    onReplace={(from, to) => {
                      const next = replaceNoteContext(noteContextsRef.current, from, to) ?? [];
                      noteContextsRef.current = next;
                      setNoteContexts(next);
                      markDirty();
                    }}
                    onClear={() => {
                      noteContextsRef.current = [];
                      setNoteContexts([]);
                      markDirty();
                    }}
                  />
                )}
                {/* 日付の静かな 1 行（資料の日付 · 作成日）。資料の日付は年だけ・年月だけでも付けられる */}
                <SourceDateLine
                    value={sourceDate}
                    createdAt={initialDoc?.createdAt}
                    editable={!readOnlyPage}
                    onChange={(next) => {
                      if (readOnlyPage) return;
                      sourceDateRef.current = next;
                      if (!next) sourceDateKindRef.current = undefined;
                      setSourceDate(next);
                      markDirty();
                    }}
                  />
              </div>
            )}
            {/* table / audio / file の配置揃えを CSS で適用（サイドストア駆動） */}
            <AlignmentStyleLayer />
            {/* 自動 OCR の進行トースト（右下ピル） */}
            <OcrToast state={autoOcr.toast} />
            {/* 印刷の準備が長引いたときだけ出るトースト（同じ右下ピル） */}
            <PrintToast visible={printPreparing} />
            {/* 外部画像のローカル取り込みの進行トースト（OCR の 1 段上） */}
            <RemoteImportToast state={remoteImport.toast} />
            <SandboxEditor
              // 鍵は付けない。fileId 由来の鍵だと、最初の保存で作り直されて保存の最中の編集が
              // 消える。ノートの切り替えは、外側の key={fm.editorKey} が NoteEditor ごと作り直す
              editable={!readOnlyPage}
              // 外部メディアの読み込み同意の単位。fileId 由来にしない: 新規ノートは最初の
              // 保存で fileId が付くが、開いている本文は同じなので、同意の単位は変えない。
              remoteContentScope={remoteScope}
              // ナレッジページは本文の引用を References の番号で見せる
              numberedCitations={isWikiDoc}
              blocks={customBlockEntries}
              initialContent={initialContent}
              sideMenu={NoteSideMenu}
              extraSlashMenuItems={[...(newNoteSlashItem ? [newNoteSlashItem] : []), ...mainOnlySlashItems, ...commonSlashItems]}
              excludeDefaultSlashKeys={DEFAULT_MEDIA_SLASH_KEYS}
              slashMenuGroupOrder={getSlashMenuGroupOrder}
              formattingToolbar={NoteFormattingToolbar}
              onEditorReady={handleEditorReady}
              // 言語の切り替えによる作り直しの直後でも「いま画面にあるインスタンス」を指す ref。
              // 取り込み中の外部画像の書き戻し先（useRemoteImageImport）に使う。
              liveEditorRef={liveEditorRef}
              onChange={handleContentChange}
              uploadFile={uploadFile}
              resolveFileUrl={async (url: string) => {
                const p = getActiveProvider();
                const fid = p.extractFileId(url);
                if (!fid) return url;
                const blobUrl = await p.getMediaBlobUrl(fid);
                // 画像を直接ドラッグしたとき、blob URL しか手掛かりが無い。
                // 素材に引き戻せるよう対応を控える（inline-image と共用）
                rememberBlobUrl(blobUrl, fid);
                return blobUrl;
              }}
              getMentionSuggestions={(query) => {
                // ノート・素材は打った文字で全件から先に絞る（古いものも打てば出る。
                // 既存ノートと同じ題なら「新規ノートを作成」も出ない）
                const base = [
                  ...getHeadingSuggestions(),
                  ...getNoteSuggestions(files, fileId ?? undefined, noteIndex, query),
                  ...getAssetSuggestions(mediaIndex, query),
                ];
                // 入力中の文字が既存ノートに一致しないとき「新規ノートを作成」を末尾に追加。
                // インデックステーブルの note-link 列では既存の行→ノート生成フローに
                // 委ねるため、新規作成候補は出さない（判定は SidePeek と同じ関数。mention-insert.ts）
                const inNoteLinkCell =
                  noteLinkCellAtCursor(editorRef.current, (id) => tableMetaStore.metas.get(id)) !== null;
                if (onCreateLinkedNote && !inNoteLinkCell) {
                  const createItem = getCreateNoteSuggestion(query, base);
                  if (createItem) base.push(createItem);
                }
                return base;
              }}
              onMentionSelect={async (sourceBlockId, suggestion) => {
                // 「新規ノートを作成」候補: 名前の確定は必ず IME 安全な入力欄で行う。
                // メニューに打った文字（IME 変換前のローマ字などの可能性あり）は
                // 下書きとしてダイアログへ渡し、そこで確認・修正して確定する。
                // これでメニューが変換確定で閉じても入力が失われず、確実に作成できる。
                if (suggestion.type === "note" && suggestion.id === CREATE_NEW_NOTE_ID) {
                  if (!onCreateLinkedNote) return;
                  const draft = suggestion.createTitle ?? "";
                  const title = (await promptNoteName(draft))?.trim() ?? "";
                  if (!title) return; // キャンセル
                  const newId = await onCreateLinkedNote(title);
                  if (!newId) return;
                  suggestion = { type: "note", id: newId, label: title, group: "" };
                }
                if (suggestion.type === "heading") {
                  linkStore.addLink({
                    sourceBlockId,
                    targetBlockId: suggestion.id,
                    type: "reference",
                    createdBy: "human",
                  });
                  setTimeout(() => {
                    editorRef.current?.insertInlineContent([
                      { type: "text", text: `@${suggestion.label}`, styles: { textColor: "blue" } },
                      { type: "text", text: " ", styles: {} },
                    ]);
                  }, 100);
                  markDirty();
                } else if (suggestion.type === "note") {
                  // インデックステーブルの note-link 列で選んだら、その行とノートを紐付ける。
                  // それ以外は青い @タイトル を入れ、reference リンク（表のセルなら行の
                  // identity 付き）と noteLinks の派生関係を記録する。判定も挿入・記録も
                  // SidePeek と同じ関数（mention-insert.ts）
                  const rowCell = noteLinkCellAtCursor(editorRef.current, (id) =>
                    tableMetaStore.metas.get(id)
                  );
                  if (rowCell) {
                    linkTableRowToNote(() => editorRef.current, rowCell, suggestion, {
                      setNoteLink: tableMetaStore.setNoteLink,
                      addLink: linkStore.addLink,
                      updateNoteLinks,
                      isKnowledge: (id) => isKnowledgeTargetRef.current(id),
                      onLinked: markDirty,
                    });
                  } else {
                    insertNoteMention(() => editorRef.current, sourceBlockId, suggestion, {
                      addLink: linkStore.addLink,
                      updateNoteLinks,
                      isKnowledge: (id) => isKnowledgeTargetRef.current(id),
                      onInserted: markDirty,
                    });
                  }
                } else if (suggestion.type === "asset") {
                  // 素材（PDF/docx/データ本体・画像）の引用。ノートではなく素材を指す。
                  // 画像はインライン画像、それ以外は @素材名 ＋ 外部ソース ID のリンク記録 ＋
                  // citedAssetFileIds（Cmd-K / チャットの AI が全文を読める）。
                  // SidePeek と同じ関数を通す（mention-insert.ts）
                  insertAssetMention(() => editorRef.current, sourceBlockId, suggestion, {
                    addLink: linkStore.addLink,
                    citeAsset: (fileId) => {
                      if (!citedAssetFileIdsRef.current.includes(fileId)) {
                        citedAssetFileIdsRef.current = [...citedAssetFileIdsRef.current, fileId];
                      }
                    },
                    onInserted: markDirty,
                  });
                }
              }}
            />
            {/* @ メニュー「新しいノートを作成」の名前入力ダイアログ（IME 安全） */}
            {newNoteNameDialog}
            {/* Cmd+F: ドキュメント内検索バー（fixed 配置。mainEditor 未準備時は自前で null 描画） */}
            <DocumentSearchBar editor={mainEditor} />
            {/* 空ノート予示: ⌘K / # / @ / / の入口をさりげなく案内 */}
            <div className="pl-[var(--gph-gutter-left,54px)] pr-[var(--gph-gutter-right,54px)]">
              <EmptyNoteGuide
                visible={showEmptyNoteGuide}
                onOpenComposer={onOpenComposer}
                aiEnabled={!!aiAvailable && agentConfigured}
                onOpenIntake={onOpenIntake}
              />
            </div>
            {/* D2 配置: WikiContextDrawer（関連・文脈）を本文の下に展開する。
                identity（WikiBanner）は本文上、relational はここ（本文下）。 */}
            {contextDrawerSlot && (
              <div className="pl-[var(--gph-gutter-left,54px)] pr-[var(--gph-gutter-right,54px)]">{contextDrawerSlot}</div>
            )}
          </PaperFrame>
          </div>
        </div>

        {/* 版を残した結果のトースト（成功 / 変更なし / 失敗）。ショートカット発火でも
            見えるよう画面右下に固定表示し、2.6 秒で自動消滅する。 */}
        {stepPanelNotice && (
          <div
            role="status"
            data-test="stepPanelNotice"
            className={`pointer-events-none fixed right-6 z-[300] flex max-w-[min(420px,calc(100vw-48px))] items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md ${versionToast || aiTitleToast ? "bottom-32" : "bottom-6"}`}
          >
            {t("panel.provAutoOpenOffNotice")}
          </div>
        )}
        {versionToast && (
          <div className="pointer-events-none fixed bottom-6 right-6 z-[300] flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md">
            <Pin size={14} className="shrink-0 text-primary" aria-hidden />
            {versionToast}
          </div>
        )}
        {voiceRoutingOpen && (
          <VoiceRoutingDialog
            open
            onClose={() => setVoiceRoutingOpen(false)}
            noteId={fileId}
            getEditor={() => editorRef.current}
            onNotify={(message) => showAiTitleToast({ kind: "error", message })}
          />
        )}
        {paperNotesOpen && (
          <PaperNotesDialog
            open
            onClose={() => setPaperNotesOpen(false)}
            noteId={fileId}
            getEditor={() => editorRef.current}
            onNotify={(message) => showAiTitleToast({ kind: "error", message })}
            uploadAsset={uploadAsset}
            // 工程の図の矢印の横の書き込みは、線のメモとして提案する。アーカイブ・ゴミ箱は読むだけ
            getFlowGraph={() => provDocToFlowGraph(provDoc)}
            onCreateEdgeMemo={readOnlyPage || !fileId ? undefined : onCreateEdgeMemo}
            // 図の箱の書き込みは、そのステップのメモ（ブロックのメモ）として提案する。
            // onCreateNoteMemo は保存に失敗したら reject する（ブロックのメモの入力欄と同じ経路）ので、そのまま使う
            // 計画ノートの工程の箱（と出力の箱）の横の書き込みは、その工程ノートのメモ。工程ノートの無い行は、
            // 計画ノートの表のブロックのメモ（抜粋に行の名前）にする
            getPlanFlowGraph={getPaperPlanFlowGraph}
            onCreateBoxMemo={
              archived || trashed || !fileId
                ? undefined
                : (text, target, generatedBy) => {
                    // 工程ノートへ書くのは、索引にある普通のノート（ゴミ箱・アーカイブ・ナレッジ・スキルでない）のときだけ。
                    // それ以外（共有された計画ノートの noteLinks が見知らぬ id を指すなど）は、計画ノートの表のメモにする
                    const entry =
                      target.kind === "note" && !/^(wiki|skill):/.test(target.noteId)
                        ? rawNoteIndex?.notes.find((n) => n.noteId === target.noteId && !n.deletedAt && !n.archivedAt)
                        : undefined;
                    if (target.kind === "note" && entry && onCreateMemoOnNote) {
                      return onCreateMemoOnNote(text, { fileId: entry.noteId, title: entry.title || target.title }, generatedBy);
                    }
                    return onCreateNoteMemo
                      ? onCreateNoteMemo(text, { blockId: target.tableBlockId, blockText: toMemoExcerpt(target.rowName) }, undefined, generatedBy)
                      : Promise.reject(new Error("no memo target"));
                  }
            }
            onCreateStepMemo={
              readOnlyPage || !fileId || !onCreateNoteMemo
                ? undefined
                : (text, step, generatedBy) =>
                    onCreateNoteMemo(
                      text,
                      {
                        blockId: step.blockId,
                        // 題の無いステップは、collectAllSteps が id の頭を題の代わりに返す。メモの抜粋には出さない
                        blockText: toMemoExcerpt(step.title === step.blockId.slice(0, 8) ? "" : step.title),
                      },
                      undefined,
                      generatedBy,
                    )
            }
          />
        )}
        {/* AI でタイトルを付けた結果のトースト。置き換えは ⌘Z で戻らないので「元に戻す」を付ける。
            版のトーストと重ならないよう、出ているときはその上に積む */}
        {aiTitleToast && (
          <div
            role="status"
            className={`fixed right-6 z-[300] flex max-w-[min(420px,calc(100vw-48px))] items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md ${versionToast ? "bottom-20" : "bottom-6"}`}
          >
            <Sparkles size={14} className="shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 truncate" title={aiTitleToast.kind === "done" ? aiTitleToast.next : aiTitleToast.message}>
              {aiTitleToast.kind === "done" ? t("editor.aiTitle.done") : aiTitleToast.message}
            </span>
            {aiTitleToast.kind === "done" && (
              <button
                type="button"
                onClick={undoAiTitle}
                className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-muted"
              >
                {t("editor.aiTitle.undo")}
              </button>
            )}
          </div>
        )}
        {/* SidePeek（inline）— エディタの右、右パネルの左に差し込まれる。
            デスクトップのみ inline（モバイルは overlay にフォールバック）。 */}
        {sidePeekNoteId && isDesktop && (
          <SidePeek
            // ノートを切り替えたら SidePeek を丸ごと作り直す。key が無いと、別ノートに
            // 切り替えても内部の editor / docRef / オートセーブ状態が前のノートのまま残り、
            // 前ノートの本文を新ノートのファイルに保存してしまう（同名ノートを続けて
            // クリックすると「B の中身が A になる」データ破壊）。
            key={sidePeekNoteId}
            inline
            floating={sidePeekFloating}
            noteId={sidePeekNoteId}
            cachedDoc={getCachedDoc?.(sidePeekNoteId)}
            getCachedDoc={getCachedDoc}
            onSaved={handlePeekSaved}
            renderWikiContext={renderPeekWikiContext}
            applyMentionRenameRef={peekMentionRenameRef}
            onClose={() => setSidePeekNoteId(null)}
            onNavigate={(noteId, savedDoc) => {
              setSidePeekNoteId(null);
              onNavigateNote(noteId, savedDoc);
            }}
            wikiEntries={knowledgeMap.get(sidePeekNoteId) ?? []}
            mediaIndex={mediaIndex ?? null}
            captureIndex={captureIndexProp ?? null}
            uploadFile={uploadFile}
            onAddUrlBookmark={onAddUrlBookmark}
            noteIndex={noteIndex ?? null}
            onCreateLinkedNote={onCreateLinkedNote}
            files={files}
            onRefreshFiles={onRefreshFiles}
            onOpenNoteInPeek={(peekId) => setSidePeekNoteId(peekId)}
            onOpenMaterialPeek={openMaterialPeekAt}
            onOpenMemoSource={onOpenMemoSource}
            onRecordMemoUsage={onRecordMemoUsage}
            archived={isArchived?.(sidePeekNoteId) ?? false}
            onRestoreFromArchive={
              isArchived?.(sidePeekNoteId) && onRestoreArchivedById
                ? () => onRestoreArchivedById(sidePeekNoteId)
                : undefined
            }
            trashed={isTrashed?.(sidePeekNoteId) ?? false}
            onRestoreFromTrash={
              isTrashed?.(sidePeekNoteId) && onRestoreTrashedById
                ? () => onRestoreTrashedById(sidePeekNoteId)
                : undefined
            }
            {...peekNoteActions?.(sidePeekNoteId)}
          />
        )}
        {sidePeekNoteId && !isDesktop && (
          <SidePeek
            // ノート切替時に丸ごと作り直す（前ノートの本文が新ノートに保存される
            // データ破壊を防ぐ）。desktop 側と同じ理由。
            key={sidePeekNoteId}
            noteId={sidePeekNoteId}
            cachedDoc={getCachedDoc?.(sidePeekNoteId)}
            getCachedDoc={getCachedDoc}
            onSaved={handlePeekSaved}
            renderWikiContext={renderPeekWikiContext}
            applyMentionRenameRef={peekMentionRenameRef}
            onClose={() => setSidePeekNoteId(null)}
            mediaIndex={mediaIndex ?? null}
            captureIndex={captureIndexProp ?? null}
            uploadFile={uploadFile}
            onAddUrlBookmark={onAddUrlBookmark}
            onNavigate={(noteId, savedDoc) => {
              setSidePeekNoteId(null);
              onNavigateNote(noteId, savedDoc);
            }}
            wikiEntries={knowledgeMap.get(sidePeekNoteId) ?? []}
            noteIndex={noteIndex ?? null}
            onCreateLinkedNote={onCreateLinkedNote}
            files={files}
            onRefreshFiles={onRefreshFiles}
            onOpenNoteInPeek={(peekId) => setSidePeekNoteId(peekId)}
            onOpenMaterialPeek={openMaterialPeekAt}
            onOpenMemoSource={onOpenMemoSource}
            onRecordMemoUsage={onRecordMemoUsage}
            archived={isArchived?.(sidePeekNoteId) ?? false}
            onRestoreFromArchive={
              isArchived?.(sidePeekNoteId) && onRestoreArchivedById
                ? () => onRestoreArchivedById(sidePeekNoteId)
                : undefined
            }
            trashed={isTrashed?.(sidePeekNoteId) ?? false}
            onRestoreFromTrash={
              isTrashed?.(sidePeekNoteId) && onRestoreTrashedById
                ? () => onRestoreTrashedById(sidePeekNoteId)
                : undefined
            }
            {...peekNoteActions?.(sidePeekNoteId)}
          />
        )}
        {/* @ で引用したドキュメント素材（PDF/docx）のサイドピーク。ノート SidePeek と同じ
            レイアウト方針（desktop は inline flex item / mobile は overlay）で表示する。 */}
        {materialSidePeekEntry && isDesktop && (
          <SelectionQuoteProvider value={peekSelectionQuote}>
          <MaterialSidePeek
            inline
            floating={sidePeekFloating}
            entry={materialSidePeekEntry}
            noteFolderLookup={noteFolderLookup}
            onEditFolders={onEditMediaContexts}
            onRename={handleRenameFromMaterialPeek}
            onClose={() => {
              setMaterialSidePeekEntry(null);
              setMaterialPeekFocus(null);
            }}
            focus={materialPeekFocus?.fileId === materialSidePeekEntry.fileId ? materialPeekFocus.focus : undefined}
            mediaIndex={mediaIndex ?? null}
            onRegisterAsset={materialPeekUrlUnregistered ? handleRegisterUrlFromPeek : undefined}
            onToggleFull={
              // 登録済み素材のみ Full view へ昇格できる（アドホック URL entry は gallery に実体が無い）
              onOpenMedia && mediaIndex?.media.some((m) => m.fileId === materialSidePeekEntry.fileId)
                ? () => {
                    const fid = materialSidePeekEntry.fileId;
                    setMaterialSidePeekEntry(null);
                    onOpenMedia(fid);
                  }
                : undefined
            }
            onNavigateNote={(noteId) => {
              setMaterialSidePeekEntry(null);
              onNavigateNote(noteId);
            }}
            captureIndex={captureIndexProp}
            onCreateMemo={onCreateAssetMemo && !readOnlyPage ? (entry, text) => onCreateAssetMemo(text, { fileId: entry.fileId, type: entry.type }) : undefined}
            onOpenMemo={onOpenMemoSource}
            onSaveSelectionAsMemo={peekSelectionMemo}
          />
          </SelectionQuoteProvider>
        )}
        {materialSidePeekEntry && !isDesktop && (
          <SelectionQuoteProvider value={peekSelectionQuote}>
          <MaterialSidePeek
            entry={materialSidePeekEntry}
            noteFolderLookup={noteFolderLookup}
            onEditFolders={onEditMediaContexts}
            onRename={handleRenameFromMaterialPeek}
            onClose={() => {
              setMaterialSidePeekEntry(null);
              setMaterialPeekFocus(null);
            }}
            focus={materialPeekFocus?.fileId === materialSidePeekEntry.fileId ? materialPeekFocus.focus : undefined}
            mediaIndex={mediaIndex ?? null}
            onRegisterAsset={materialPeekUrlUnregistered ? handleRegisterUrlFromPeek : undefined}
            onToggleFull={
              onOpenMedia && mediaIndex?.media.some((m) => m.fileId === materialSidePeekEntry.fileId)
                ? () => {
                    const fid = materialSidePeekEntry.fileId;
                    setMaterialSidePeekEntry(null);
                    onOpenMedia(fid);
                  }
                : undefined
            }
            onNavigateNote={(noteId) => {
              setMaterialSidePeekEntry(null);
              onNavigateNote(noteId);
            }}
            captureIndex={captureIndexProp}
            onCreateMemo={onCreateAssetMemo && !readOnlyPage ? (entry, text) => onCreateAssetMemo(text, { fileId: entry.fileId, type: entry.type }) : undefined}
            onOpenMemo={onOpenMemoSource}
            onSaveSelectionAsMemo={peekSelectionMemo}
          />
          </SelectionQuoteProvider>
        )}

        {/* 右: アイコンレール + オンデマンド展開パネル
            relative + z-10: SidePeek の inline スライドインがこの下を通る */}
        {rightTab && (
          <div
            className={cn(
              // overflow-hidden はここには掛けない（ドラッグハンドルの当たり判定が切れる。
              // 中身を収める内側の枠に掛けてある）
              "border-l border-border bg-muted flex flex-col relative z-10",
              // デスクトップは幅を style で決める（既定は画面幅に応じて 320〜480px・
              // ドラッグで変えた幅は覚える）。サイドピークと並んで足りないときは縮む。
              // モバイルは全画面
              isDesktop ? "" : "shrink-0 fixed inset-0 z-[200] border-l-0 overflow-hidden"
            )}
            style={
              isDesktop
                ? {
                    width: rightPanelResize.widthStyle ?? RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
                    // ピークと並んで足りないときの下限（300px）。縮み配分は基準幅に比例するので、
                    // ピークにも同じ下限を付けてある（use-resizable-width.ts の説明を参照）
                    minWidth: RIGHT_PANEL_FLEX_MIN_WIDTH,
                  }
                : undefined
            }
          >
            {/* 左端のドラッグリサイズハンドル（デスクトップのみ）。左へドラッグで広げる */}
            {isDesktop && (
              <ResizeHandle
                handleProps={rightPanelResize.handleProps}
                isResizing={rightPanelResize.isResizing}
                label={t("sidePeek.resizeHandle")}
              />
            )}
            {/* 中身は overflow-hidden の内側の枠に入れる。パネル本体に overflow-hidden を掛けると、
                左端にはみ出すドラッグハンドル（left: -3・幅 7px）の外側 3px が切れて、
                当たり判定が 4px ほどしか取れない（サイドピークは 7px 取れる） */}
            <div className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden">
              <div className="px-3 py-2 border-b border-border flex items-center gap-2">
                {/* モバイル: 閉じるボタン */}
                {!isDesktop && (
                  <button
                    onClick={() => toggleRightTab(rightTab)}
                    className="w-9 h-9 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-background/50 transition-colors mr-1"
                    aria-label={t("common.close")}
                  >
                    ✕
                  </button>
                )}
                <span className="text-xs font-bold tracking-wide text-foreground">
                  {rightTab === "graph" ? t("panel.graph")
                    : rightTab === "prov" ? t("panel.prov")
                    : rightTab === "chat" ? t("panel.chat")
                    : rightTab === "history" ? t("panel.history")
                    : rightTab === "memos" ? t("panel.memos")
                    : rightTab === "mobile" ? t("mobile.title")
                    : rightTab === "comments" ? t("panel.comments")
                    : rightTab === "proposals" ? t("panel.proposals")
                    : rightTab === "aiRevisions" ? t("panel.aiRevisions")
                    : rightTab === "planRecords" ? t("panel.planRecords")
                    : t("panel.source")}
                </span>
                {rightTab === "history" && fileId && initialDoc?.source !== "ai" && (
                  <button
                    onClick={handleTakeSnapshot}
                    disabled={snapshotBusy}
                    className="px-2.5 py-0.5 text-xs font-semibold rounded border border-primary bg-primary/5 text-primary cursor-pointer hover:bg-primary/10 transition-colors ml-auto disabled:opacity-50"
                  >
                    {t("version.take")}
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-auto">
                {rightTab === "graph" && (
                  <NoteGraphTabPanel
                    data={noteGraphData}
                    // 派生元・このノートへの提案（§25b F）。共有ストアを購読するのは
                    // この部品の中だけ（グラフタブを開いている間だけの購読になる）
                    noteId={isTauri() && sharedRoot ? fileId ?? null : null}
                    forkedFrom={forkedFrom}
                    sharedRef={sharedRefState}
                    // このノートが引用しているメモ（本文に引用ブロックがあるものだけ）。メモのノードとして足す
                    memoQuotes={memoQuoteStore.quotes}
                    editor={mainEditor}
                    captureIndex={captureIndexProp}
                    noteFileId={fileId ?? null}
                    mediaEntries={mediaIndex?.media}
                    onOpenMemoGroup={(targetNodeId) => {
                      // 「メモ n 件」: 相手がノートならメモタブへ、素材ならその素材を開く
                      const fid = assetFileIdOfNode(targetNodeId);
                      if (!fid) {
                        setRightTab("memos");
                        return;
                      }
                      if (targetNodeId.startsWith("url:")) {
                        setMaterialSidePeekEntry(buildUrlPeekEntry(targetNodeId.slice(4), mediaIndex ?? null));
                        return;
                      }
                      const entry = mediaIndex?.media.find((m) => m.fileId === fid);
                      if (entry) setMaterialSidePeekEntry(entry);
                      else onOpenMedia?.(fid);
                    }}
                    onOpenSharedEntry={(sharedId) => {
                      if (!isDesktop) setRightTab(null);
                      openSharedEntry(sharedId);
                    }}
                    lineageTree={lineageTree}
                    lineageSources={lineageSources}
                    onNavigate={onNavigateNote}
                    onPeek={(noteId) => setSidePeekNoteId(noteId)}
                    onOpenMedia={(fileId) => {
                      // グラフの素材ノード（pdf/document/image 等）もノートを離れず素材サイドピークで
                      // 開く。URL ノードや本文内 @素材と挙動を揃える（Full 表示はピーク内の Maximize から）。
                      const entry = mediaIndex?.media.find((m) => m.fileId === fileId);
                      if (entry) setMaterialSidePeekEntry(entry);
                      else onOpenMedia?.(fileId);
                    }}
                    onOpenUrl={(url) => setMaterialSidePeekEntry(buildUrlPeekEntry(url, mediaIndex ?? null))}
                    onOpenMemo={onOpenMemoSource}
                  />
                )}
                {rightTab === "prov" && provLabelsEnabled && (
                  <ProvGraphPanel
                    doc={provDoc}
                    editorRef={editorRef}
                    noteId={fileId}
                    isPlan={hasNoteKind && noteKind === "plan"}
                    // deletedAt / archivedAt を含む未フィルタの index を渡す（工程ノードの
                    // 「ゴミ箱にあります」判定に要る。noteIndex は両方を除外済み）
                    index={rawNoteIndex ?? null}
                    // 線（つながり）のメモ。メモの一覧は captureIndex から引く。アーカイブ・ゴミ箱のノートは読むだけ
                    captureIndex={captureIndexProp ?? null}
                    onCreateEdgeMemo={readOnlyPage ? undefined : onCreateEdgeMemo}
                    // ステップのメモ。ブロックのメニューの「メモ」と同じ保存（onCreateNoteMemo）を使う
                    onCreateStepMemo={canWriteNoteMemo ? onCreateNoteMemo : undefined}
                    // 計画ノートの工程の箱のメモ。書き込み先は工程ノート（アーカイブ・ゴミ箱・テンプレート編集中は読むだけ）
                    onCreateMemoOnNote={canWriteNoteMemo ? onCreateMemoOnNote : undefined}
                    onOpenMemo={onOpenMemoSource}
                  />
                )}
                {rightTab === "chat" && (
                  <AiAssistantPanel
                    onSubmit={handleAiChatSubmit}
                    onStop={handleAiChatStop}
                    onForkChat={handleAiChatFork}
                    onInsertToScope={handleInsertToScopeAligned}
                    onKeepAppPanel={readOnlyPage ? undefined : handleKeepAppPanel}
                    onKeepDiagram={readOnlyPage ? undefined : stableKeepDiagram}
                    onKeepHtml={readOnlyPage ? undefined : stableKeepHtml}
                    onKeepPython={readOnlyPage ? undefined : stableKeepPython}
                    htmlReplace={htmlReplace}
                    htmlDraft={htmlDraft}
                    pendingDraft={chatDraft}
                    onPendingDraftConsumed={clearChatDraft}
                    pendingAttachment={chatAttachment}
                    onPendingAttachmentConsumed={clearChatAttachment}
                    onReplaceBlocks={handleReplaceBlocksAligned}
                    onDeriveNote={handleAiDeriveFromChat}
                    onCreatePlanNote={onCreatePlanNote}
                    onSaveAsAnswer={isStandardTierEnabled() ? handleSaveChatAsAnswer : undefined}
                    onIngestChat={onIngestChat}
                    // 候補ピッカーは知見(claim)・洞察(atom)しか作らない（トピックの等価物が無い）ため、
                    // 知見が OFF のときは機能ごと隠す（知見前提の操作 = 2026-09-17 決定）。
                    onGenerateKnowledgeCandidates={onCreateKnowledgeNote && isClaimsEnabled() ? handleGenerateKnowledgeCandidates : undefined}
                    onAdoptKnowledgeCandidates={onCreateKnowledgeNote && isClaimsEnabled() ? handleAdoptKnowledgeCandidates : undefined}
                    noteIndex={noteIndex}
                    onOpenWiki={(wikiId) => setSidePeekNoteId(`wiki:${wikiId}`)}
                    onOpenNote={(noteId) => setSidePeekNoteId(noteId)}
                    onOpenAsset={(assetFileId) => {
                      // 横断検索で注入した素材の断片を引用したとき。ノートを離れず素材サイドピークで開く
                      const entry = mediaIndex?.media.find((m) => m.fileId === assetFileId);
                      if (entry) setMaterialSidePeekEntry(entry);
                      else onOpenMedia?.(assetFileId);
                    }}
                  />
                )}
                {rightTab === "history" && (
                  <DocumentProvenancePanel
                    provenance={currentProvenance}
                    snapshots={snapshots}
                    selectedSnapshotId={
                      sidePeekNoteId?.startsWith("snapshot:")
                        ? sidePeekNoteId.replace(/^snapshot:/, "")
                        : null
                    }
                    onOpenSnapshot={(snapshotId) => {
                      // モバイルではこのパネル（z-200）が SidePeek（z-100）を覆い隠すため、
                      // パネルを閉じてから開く（onOpenSource と同じ流儀）。
                      if (!isDesktop) setRightTab(null);
                      setSidePeekNoteId(`snapshot:${snapshotId}`);
                    }}
                    onDeriveSnapshot={onDeriveSnapshot}
                    onRestoreSnapshot={onRestoreSnapshot}
                    onRenameSnapshot={handleRenameSnapshot}
                    onDeleteSnapshot={handleDeleteSnapshot}
                    sealSummaries={sealSummaries}
                    onSealSnapshot={canSealSnapshots ? handleSealSnapshot : undefined}
                    onVerifySeal={handleVerifySeal}
                    onExportSeal={(id) => void handleExportSeal(id)}
                    maintenance={maintenance}
                    onHighlightBlocks={setHighlightBlockIds}
                    resolveSource={resolveRevisionSource}
                    onOpenSource={(openId) => {
                      // モバイルではこのパネルが全画面（z-200）で SidePeek（z-100）を
                      // 覆い隠すため、パネルを閉じてから開く。デスクトップは共存できる。
                      if (!isDesktop) setRightTab(null);
                      setSidePeekNoteId(openId);
                    }}
                  />
                )}
                {rightTab === "source" && sourceDoc && (
                  <SourceDocPanel doc={sourceDoc} />
                )}
                {rightTab === "memos" && fileId && (
                  <NoteMemosSection
                    noteFileId={fileId}
                    noteTitle={initialDoc?.title}
                    captureIndex={captureIndexProp ?? null}
                    onCreateMemo={onCreateNoteMemo}
                    onDeleteMemo={onDeleteNoteMemo}
                    // メモ選択 → 該当ブロックを履歴差分と同じ機構でハイライト
                    onHighlightBlock={(blockId) =>
                      setHighlightBlockIds(blockId ? [blockId] : [])
                    }
                    // ¶ チップは現在のエディタ内容でライブ解決（削除済みなら null →
                    // 作成時スナップショットにフォールバック）
                    resolveBlockLabel={(blockId) => {
                      const block = editorRef.current?.getBlock(blockId);
                      return block ? resolveMemoBlockLabel(block) || null : null;
                    }}
                    quotedMemos={panelQuotedMemos}
                  />
                )}
                {rightTab === "mobile" && mobileInbox && mobileTabAvailable && (
                  <MobileInboxPanel
                    source={mobileInbox.source}
                    items={mobileInbox.items}
                    loading={mobileInbox.loading}
                    busyNames={inboxBusyNames}
                    onRefresh={mobileInbox.refresh}
                    // ダブルクリック・＋・まとめて入れる → カーソルの位置へ
                    // （ドラッグで落とした場合は本文の drop リスナーが位置を決めて呼ぶ）
                    onInsert={(refs) => { void insertFromInbox(refs); }}
                    onDiscard={mobileInbox.discardRefs}
                  />
                )}
                {rightTab === "comments" && sharedRoot && sharedRefState && (
                  <NoteSharedCommentsPanel
                    targetId={sharedRefState.id}
                    // 「共有コピーを更新」で hash が変われば、古い版へのコメントは
                    // スレッド部品側が自動で畳む
                    targetHash={sharedRefState.hash}
                    root={getSharedEntryRoot(sharedRefState.id) ?? sharedRoot}
                    author={sharedAuthor}
                    // メモタブと同じ機構でブロックをハイライト（パネル → エディタの向き）
                    onHighlightBlock={(blockId) =>
                      setHighlightBlockIds(blockId ? [blockId] : [])
                    }
                    resolveBlockLabel={(blockId) => {
                      const block = editorRef.current?.getBlock(blockId);
                      return block ? resolveMemoBlockLabel(block) || null : null;
                    }}
                  />
                )}
                {rightTab === "planRecords" && sharedRoot && planRecordIds.length > 0 && (
                  <NotePlanRecordsLivePanel
                    editorRef={editorRef}
                    planIds={planRecordIds}
                    selfEmail={sharedAuthor?.email}
                    onOpenEntry={(sharedId) => {
                      // モバイルではこのパネルが全画面（z-200）なので畳んでから移る
                      if (!isDesktop) setRightTab(null);
                      openSharedEntry(sharedId);
                    }}
                  />
                )}
                {rightTab === "aiRevisions" && revisionOfferCount > 0 && (
                  <NoteRevisionOffersPanel
                    offers={revisionOffers}
                    // 比べる相手は、いま開いているノートの最新本文（提案と同じ）
                    resolveMine={resolveProposalSource}
                    onAdopt={handleAdoptRevisionOffer}
                    onDismiss={handleDismissRevisionOffer}
                    onHighlightBlock={(blockId) => setHighlightBlockIds(blockId ? [blockId] : [])}
                  />
                )}
                {rightTab === "proposals" && sharedRoot && sharedRefState && (
                  <NoteProposalsPanel
                    targetId={sharedRefState.id}
                    targetHash={sharedRefState.hash}
                    // 比べる相手は共有コピーではなく、いま開いているノートの最新本文
                    resolveMine={resolveProposalSource}
                    onAdopt={handleAdoptProposal}
                    // メモ・コメントと同じ機構でブロックをハイライト（パネル → エディタ）
                    onHighlightBlock={(blockId) =>
                      setHighlightBlockIds(blockId ? [blockId] : [])
                    }
                    onOpenProposalFull={(sharedId) => {
                      // モバイルではこのパネルが全画面（z-200）なので畳んでから移る
                      if (!isDesktop) setRightTab(null);
                      openSharedEntry(sharedId);
                    }}
                    // 共有ライブラリの全画面から指名されて来たときだけ入る
                    initialProposalId={pendingProposalId ?? undefined}
                    onInitialProposalOpened={() => setPendingProposalId(null)}
                  />
                )}
              </div>
            </div>
          </div>
        )}
        {/* アイコンレール — デスクトップ: 右端縦レール / モバイル: ボトムバー
            relative + z-10: SidePeek の inline スライドインがこの下を通る */}
        <div className={cn(
          "shrink-0 border-border bg-muted/50 flex items-center gap-1 relative z-10",
          isDesktop
            ? "w-10 border-l flex-col py-2"
            : "fixed bottom-0 left-0 right-0 z-[100] h-14 border-t justify-center px-2 bg-background/95 backdrop-blur-sm"
        )}>
          {([
            // バックエンド到達（aiAvailable）時はモデル登録済み（agentConfigured）の
            // ときだけ表示する。未到達（aiAvailable===false）でも Tauri ではタブを残す:
            // sidecar が起動できなかった場合の診断 UI (AiBackendDiagnostic) を
            // 見せられるようにするため。Web 版では従来通り非表示。
            // テンプレートの編集画面はノートではないので、チャットと履歴を出さない
            // （会話の保存先も、残す版も無い）。グラフはつながるノートが無いので自然に出ない
            { tab: "chat" as const, icon: <Bot size={18} />, label: t("panel.chat"), show: !templateEditing && (aiAvailable ? agentConfigured : isTauri()) },
            { tab: "graph" as const, icon: <Network size={18} />, label: t("panel.graph"), show: noteGraphData.nodes.length > 1 || (lineageTree?.parents.length ?? 0) > 0 || !!forkedFrom?.sharedId || proposalCount > 0 },
            // 旧: labels.size でゲートしていたが、v6 以降の工程は step ブロックで
            // block ラベルを持たないため、グラフに中身がある限り出す（auto-open と同じシグナル）
            // 手順ゼロでもタブは出す — フロービューの「+ 手順を追加」が
            // グラフ側から手順を作り始める入口になる（空状態はビュー側が案内する）
            { tab: "prov" as const, icon: <ListChecks size={18} />, label: t("panel.prov"), show: provLabelsEnabled },
            { tab: "history" as const, icon: <History size={18} />, label: t("panel.history"), show: !templateEditing },
            // Memos: ノートが開いている時は常に表示。空でも「ここに書ける」ことを発見してもらうため。
            { tab: "memos" as const, icon: <StickyNote size={18} />, label: t("panel.memos"), show: !!fileId },
            // モバイル: スマホから届いた未取り込みのものを、ノートを開いたまま本文に入れる場所。
            // 同期フォルダを接続している人にだけ出す（使わない人のレールを増やさない）。
            // 届いているものがあるときは点を付ける（コメントの未読と同じ印）
            {
              tab: "mobile" as const,
              icon: (
                <span className="relative inline-flex items-center justify-center">
                  <Smartphone size={18} />
                  {(mobileInbox?.items.length ?? 0) > 0 && (
                    <span data-test="mobileRailDot" className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-primary" />
                  )}
                </span>
              ),
              label: t("mobile.title"),
              show: mobileTabAvailable,
            },
            // Comments: 共有した記録に対する先生からの指摘を読む場所。共有していない
            // ノートには存在しない話なので、共有済み（sharedRefState あり）のときだけ出す
            {
              tab: "comments" as const,
              icon: <NoteSharedCommentsRailIcon targetId={sharedRefState?.id} />,
              label: t("panel.comments"),
              show: isTauri() && !!sharedRoot && !!sharedRefState,
            },
            // Proposals: 自分が共有したノートに来ている「変更の提案」を取り込む場所。
            // コメントと違い、1 件も来ていないうちは出さない（提案が無いノートに
            // 「提案」タブがあっても、そこで何ができるのかが伝わらない）
            {
              tab: "aiRevisions" as const,
              icon: <Sparkles size={18} />,
              label: t("panel.aiRevisions"),
              show: revisionOfferCount > 0,
            },
            {
              tab: "proposals" as const,
              icon: <NoteProposalsRailIcon targetId={sharedRefState?.id} />,
              label: t("panel.proposals"),
              show: isTauri() && !!sharedRoot && !!sharedRefState && proposalCount > 0,
            },
            // 行の記録: 共有した計画（またはその複製）の行ごとに、誰がいつ記録を共有したかを見る場所。
            // 提案と同じく、1 件も無いうちは出さない
            {
              tab: "planRecords" as const,
              icon: <NotePlanRecordsRailIcon planIds={planRecordIds} selfEmail={sharedAuthor?.email} />,
              label: t("panel.planRecords"),
              show: isTauri() && !!sharedRoot && planRecordCount > 0,
            },
            ...(sourceDoc ? [{ tab: "source" as const, icon: <FileText size={18} />, label: t("panel.source"), show: true }] : []),
          ] as const).filter((item) => item.show).map((item) => (
            <button
              key={item.tab}
              onClick={() => toggleRightTab(item.tab)}
              aria-label={item.tab === "prov" && stepBadge !== null ? t("panel.provWithCount", { count: String(stepCount) }) : item.label}
              data-tooltip={item.label}
              className={cn(
                "relative flex items-center justify-center rounded-md transition-colors",
                isDesktop ? "w-8 h-8" : "w-11 h-11",
                rightTab === item.tab
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/50"
              )}
            >
              {item.icon}
              {/* 狭い画面で開かなかったとき・閉じたときに、ステップがあることを件数で知らせる */}
              {item.tab === "prov" && stepBadge !== null && (
                <span
                  data-test="stepRailBadge"
                  aria-hidden
                  className="pointer-events-none absolute -top-1 -right-1 min-w-[14px] h-[14px] px-[3px] rounded-full bg-muted border border-border text-[9px] leading-[12px] text-center text-muted-foreground"
                >
                  {formatStepBadge(stepBadge)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

// サイドピーク用エラーバウンダリ（一覧ビューでの SidePeek クラッシュでアプリ全体が落ちるのを防ぐ）
class ListSidePeekBoundary extends Component<
  { children: ReactNode; onClose: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("SidePeek error:", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          position: "fixed", top: 0, right: 0, bottom: 0, width: "55%",
          minWidth: "min(400px, 90vw)", maxWidth: 800, background: "var(--color-card)",
          borderLeft: "1px solid var(--color-border-subtle)",
          boxShadow: "-4px 0 24px rgba(0,0,0,0.08)", zIndex: 100,
          display: "flex", flexDirection: "column", alignItems: "center",
          justifyContent: "center", gap: 12, padding: 24,
        }}>
          <p style={{ color: "var(--color-destructive)", fontSize: 13 }}>
            {this.state.error.message}
          </p>
          <button
            onClick={this.props.onClose}
            style={{
              padding: "6px 16px", borderRadius: 6,
              border: "1px solid var(--color-border)",
              background: "var(--color-surface)", cursor: "pointer",
              fontSize: 12,
            }}
          >
            Close
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── メインアプリ ──
/**
 * 起動時のストレージ初期化が失敗したときの画面。
 *
 * 「読み込めませんでした」だけでは、権限で弾かれたのか・応答が返らなかったのか・
 * 保存先が消えたのかが誰にも分からない。分類した説明を主役に置き、OS の許可が
 * 要るケースだけ手順を添え、生のエラーは問い合わせ用に畳んでおく。
 *
 * macOS で権限に弾かれるケースの大半は、アップデータが `.app` を置き換えた直後の
 * 初回起動で TCC の責任プロセスが更新前のバンドルに紐付いたまま残っているもので、
 * 起動し直せば通る（詳細は lib/relaunch.ts）。システム設定を触る必要は無いのに
 * そちらへ案内すると、エントリが無い設定画面を探し回らせることになる。
 * 起動し直す導線を先に出し、システム設定は効かなかったときの二の手に置く。
 */
function StartupInitFailureScreen({ failure }: { failure: StorageInitFailure | null }) {
  const t = useT();
  const [showDetail, setShowDetail] = useState(false);
  const [serverToken, setServerToken] = useState("");
  const messageKey = failure?.key ?? "startup.initFailed";

  // セルフホストの合言葉が要る／合っていない: 設定画面には初期化が済まないとたどり着けないので、
  // ここで入力して保存 → 再読み込みできるようにする（保存先は設定画面と同じ）
  const saveServerToken = () => {
    const value = serverToken.trim();
    if (!value) return;
    setServerStorageToken(value);
    window.location.reload();
  };

  return (
    <div className="flex flex-col items-center justify-center h-dvh bg-background gap-3 px-8 text-center">
      <p className="text-sm text-muted-foreground max-w-xs leading-relaxed">
        {t(messageKey)}
      </p>
      {failure?.needsServerToken && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveServerToken();
          }}
        >
          <input
            type="password"
            value={serverToken}
            onChange={(e) => setServerToken(e.target.value)}
            placeholder={t("settings.serverStorage.tokenPlaceholder")}
            aria-label={t("settings.serverStorage.tokenPlaceholder")}
            autoComplete="off"
            autoFocus
            className="h-8 w-56 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            type="submit"
            disabled={!serverToken.trim()}
            className="px-3 py-1.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors disabled:opacity-50"
          >
            {t("settings.serverStorage.save")}
          </button>
        </form>
      )}
      {failure?.needsFolderAccess && (
        <>
          <p className="text-xs text-muted-foreground/80 max-w-sm leading-relaxed">
            {t("startup.folderAccessHint")}
          </p>
          <p className="text-xs text-muted-foreground/60 max-w-sm leading-relaxed">
            {t("startup.folderAccessHintSettings")}
          </p>
        </>
      )}
      <div className="flex items-center gap-2">
        {failure?.needsFolderAccess && isTauri() && (
          <button
            onClick={() => void relaunchApp()}
            className="px-3 py-1.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors"
          >
            {t("startup.restartApp")}
          </button>
        )}
        <button
          onClick={() => window.location.reload()}
          className="px-3 py-1.5 rounded-md border border-border bg-background text-xs font-medium hover:bg-accent transition-colors"
        >
          {t("startup.reload")}
        </button>
      </div>
      {failure && (
        <>
          <button
            onClick={() => setShowDetail((v) => !v)}
            className="text-xs text-muted-foreground/70 underline hover:no-underline"
          >
            {showDetail ? t("startup.errorDetailHide") : t("startup.errorDetailShow")}
          </button>
          {showDetail && (
            <div className="max-w-md text-[11px] font-mono text-muted-foreground/70 select-text break-words">
              {failure.raw}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * 共有エントリの全画面表示（`#shared-entry/<id>`）の器。
 *
 * なぜ NoteApp から切り出すか: id → エントリの解決に共有ストアの購読
 * （useSharedLibrary）が要る。NoteApp 本体で購読すると、共有フォルダを読み直す
 * たびにアプリ全体が再描画される。購読をこの小さな器に閉じ込める。
 */
type SharedEntryFullViewProps = Omit<SharedNoteViewProps, "entry"> & {
  entryId: string;
  /** 読み込みが終わってもエントリが無かったとき（Library へ落とす） */
  onMissing: () => void;
};

function SharedEntryFullView({ entryId, onMissing, ...rest }: SharedEntryFullViewProps) {
  const t = useT();
  const { entries, loading, loadedAt } = useSharedLibrary();
  const entry = useMemo(() => entries.find((e) => e.id === entryId) ?? null, [entries, entryId]);
  // まだ一度も読み終えていない間は「無い」と判断しない。起動直後に URL から
  // 復元する経路では共有フォルダの読み出しが終わっておらず、ここで早合点すると
  // 開いた瞬間に Library へ弾き返される
  const settled = !loading && loadedAt !== null;
  useEffect(() => {
    if (!entry && settled) onMissing();
  }, [entry, settled, onMissing]);
  if (!entry) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }
  return <SharedNoteView entry={entry} {...rest} />;
}

/** 保守の操作の記録を閉じる（操作 → 実行の順）。閉じる側の失敗で本来の処理の結果を隠さない */
async function endMaintenanceSafely(
  op: { end: () => Promise<unknown> } | undefined,
  run: { end: () => Promise<unknown> } | undefined,
): Promise<void> {
  for (const handle of [op, run]) {
    if (!handle) continue;
    try {
      await handle.end();
    } catch (e) {
      console.warn("[knowledge-maintenance] 記録を閉じられませんでした:", e);
    }
  }
}

/** 保守の記録つきの保存まわりのエラー（保存中・保存の失敗・控えが書けなかった）か */
function isMaintenanceWriteError(err: unknown): boolean {
  return isMaintenanceSaveBusy(err) || isMaintenanceSaveFailed(err) || isMaintenanceRecordFailed(err);
}

/**
 * 記録つきの保存まわりのエラーは専用の文言（保存中・保存の失敗・控えが書けなかった）、
 * それ以外は AI エラーの文言にする（生の英語メッセージを localizeAiError に通さない）
 */
function describeMaintenanceError(err: unknown): string {
  if (isMaintenanceSaveBusy(err)) return tStatic("maintenance.saveBusy");
  if (isMaintenanceSaveFailed(err)) return tStatic("maintenance.saveFailed");
  if (isMaintenanceRecordFailed(err)) return tStatic("maintenance.recordFailed");
  return localizeAiError(err);
}

export function NoteApp() {
  const { authenticated, loading: authLoading, initFailure, provider: storageProvider } = useStorage();
  // ノート一覧で選んだノートの書き出し（中身を選ぶ画面を開いている対象）
  const [exportTarget, setExportTarget] = useState<string[] | null>(null);
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [agentConfigured, setAgentConfigured] = useState(() => isAgentConfigured());
  const [experimentalFlags, setExperimentalFlags] = useState<ExperimentalSettings>(() => loadSettings().experimental);
  // AI 機能ごとの表示切り替え（既定 ON）。設定モーダルを閉じた時に再読み込みして反映する
  // （experimentalFlags と同じ伝搬パターン）。loadSettings() は常に両方 boolean を返す。
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags>(() => loadSettings().features ?? { claims: false, insights: false, worldGrounding: true, autoFullCheck: false });
  // 画面に並べない種別（知見・洞察を使わない設定のとき）
  const hiddenKinds = useMemo(() => hiddenKnowledgeKinds(featureFlags), [featureFlags]);
  // 難しさ別の段を使うか（設定 → AI → モデルの割り当て）。オフの段の機能は入口を出さない。
  // featureFlags と同じく、設定モーダルを閉じたときに読み直す
  const [tierFlags, setTierFlags] = useState(() => ({ standard: isStandardTierEnabled(), precise: isPreciseTierEnabled() }));
  // 来歴ラベル機能は常時有効。付与 UI が step の中に構造的に畳まれた
  // （ステップを使う人にだけ現れる）ため、設定トグルでの段階的開示は撤去した。
  const provLabelsEnabled = true;
  // inline ハイライト装飾（BlockNote style の直書き色）を CSS で消すため body 属性を同期する。
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (provLabelsEnabled) {
      document.body.removeAttribute("data-prov-labels-off");
    } else {
      document.body.setAttribute("data-prov-labels-off", "true");
    }
  }, [provLabelsEnabled]);
  // AI バックエンド接続チェック（GitHub Pages 等の静的サイトでは false）
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  // バックエンド到達性（aiAvailable）と「モデルが 1 件以上登録されているか」
  // （agentConfigured）を同時に判定する。後者はサイドバーの緑/橙バッジと、各 AI
  // アクションのガード（isAgentConfigured）が読む。desktop はサーバーの models.json、
  // web は localStorage が実体なので数え方を分ける。
  const checkAiReadiness = useCallback(async () => {
    const { fetchModels } = await import("./features/ai-assistant/api");
    const applyReachable = (serverModelCount: number) => {
      // desktop はサーバーの models.json が唯一のレジストリ。web はサーバー側
      // models.json（ヘッダー無しリクエストのフォールバック先 = header-model.ts の
      // getDefaultModel）と localStorage（X-LLM-API-Key として送信）のどちらかに
      // モデルがあれば実際に AI は使えるので、両方を数える。localStorage だけを
      // 見ると、サーバー側にモデル登録済みの dev / セルフホスト構成でガードが
      // 誤発火して動くはずの機能を塞いでしまう。
      const hasModels = isTauri()
        ? serverModelCount > 0
        : serverModelCount > 0 || getLLMModels().length > 0;
      setAiAvailable(true);
      setAgentConfigured(hasModels);
      setAiModelsAvailable(hasModels);
    };
    try {
      const res = await fetchModels();
      applyReachable(res.models.length);
    } catch {
      // sidecar 復旧を試みる（Tauri 環境のみ）
      try {
        const recovered = await ensureSidecar();
        if (recovered) {
          const res = await fetchModels();
          applyReachable(res.models.length);
          return;
        }
      } catch { /* sidecar 復旧も失敗 */ }
      // バックエンド無し（GitHub Pages 等）= AI UI 自体を隠す。
      setAiAvailable(false);
    }
  }, []);
  useEffect(() => { void checkAiReadiness(); }, [checkAiReadiness]);
  // 埋め込みの既定を「このパソコンで」にしてよいか（API 製のベクトルが残っていないか）を起動時に読む
  useEffect(() => { void refreshEmbeddingDefaultProbe(); }, []);
  // デスクトップ版: 上の readiness チェックは mount 時 1 回きりなので、その瞬間に
  // sidecar がまだ起動途中だと aiAvailable が false（= AI 無し）に固定される。
  // sidecar が ready に遷移したら再チェックして自動で復帰させる（AI パネルと同じ
  // 作法）。サイドバーの「バックエンドを再起動」からの復帰もこの購読が拾う。
  // ready→ready の同値通知では発火させない（checkAiReadiness 内の ensureSidecar
  // が setState(ready) を呼ぶため、往復して無限ループになる）。
  useEffect(() => {
    if (!isTauri()) return;
    let prevStatus = getSidecarState().status;
    return subscribeSidecarState((s) => {
      const was = prevStatus;
      prevStatus = s.status;
      if (s.status === "ready" && was !== "ready") void checkAiReadiness();
    });
  }, [checkAiReadiness]);
  // AI UI の表示可否。到達性（aiAvailable）に加えて「モデルが 1 件以上登録済み」
  // （agentConfigured）まで要求する。モデル未登録のユーザーには AI 関連 UI
  // （ナレッジ生成・チャット・Composer・素材の AI アクション等）を出さない。
  // チェック中（aiAvailable === null）は false に倒し、未登録ユーザーに一瞬
  // AI UI が見えるちらつきを防ぐ。設定でモデルを追加/削除するとモーダル閉時の
  // checkAiReadiness 再実行で反映される。
  const aiUiEnabled = (aiAvailable ?? false) && agentConfigured;
  // 段ごとの入口の出し分け。標準 = ナレッジ化・トピックの整理、精密 = 計画・洞察。
  // 手順の抽出（高度 → 標準）と翻訳（標準 → 高度）は 2026-11-14 に段を移したので、これまで見えていた
  // 人から消えないよう、どちらかの段がオンなら出す（モデルは store の getProcedure* / getTranslate* が選ぶ）
  const standardUiEnabled = aiUiEnabled && tierFlags.standard;
  const preciseUiEnabled = aiUiEnabled && tierFlags.precise;
  const procedureUiEnabled = aiUiEnabled && (tierFlags.standard || tierFlags.precise);
  const translateUiEnabled = aiUiEnabled && (tierFlags.standard || tierFlags.precise);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // `graphium-open-settings` で開いたときに最初に表示するタブ。AI 未設定バナーの
  // 「Set up AI」からは "ai" を渡して AI Setup タブへ直接誘導する。
  const [settingsInitialTab, setSettingsInitialTab] = useState<string | undefined>(undefined);
  // 設定を開いた後にスクロールする節（Asterism 書き出しの「設定を開く」用）
  const [settingsInitialSection, setSettingsInitialSection] = useState<string | undefined>(undefined);
  // MissingApiKeyBanner などから `graphium-open-settings` イベントで Settings を
  // 開けるようにする。直接 setShowSettings を渡し回らずに済む間接化（UpdateBanner
  // の "graphium-update-available" と同じパターン）。detail.tab があればそのタブを開く。
  useEffect(() => {
    const handler = (e: Event) => {
      setSettingsInitialTab((e as CustomEvent<{ tab?: string }>).detail?.tab);
      setShowSettings(true);
      setSidebarOpen(false);
    };
    window.addEventListener("graphium-open-settings", handler);
    return () => window.removeEventListener("graphium-open-settings", handler);
  }, []);
  // デスクトップ用: 集中モード（左サイドバーを折り畳む）。設定は localStorage に永続化。
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("graphium-sidebar-collapsed") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("graphium-sidebar-collapsed", desktopSidebarCollapsed ? "1" : "0"); } catch {}
  }, [desktopSidebarCollapsed]);
  // デスクトップ用: 左サイドバーの幅（右端のハンドルでドラッグ・ダブルクリックで 256px に戻す）
  const leftSidebarResize = useLeftSidebarWidth();
  const [showMemos, setShowMemos] = useState(false);
  // メモの一覧を「残したつながり」だけで開いているか（左ナビの「つながり」・ホームのカードから）
  const [memoConnectionsView, setMemoConnectionsView] = useState(false);
  const memoConnectionCount = Object.keys(useMemoConnections().connections).length;
  // モバイル受信箱ビュー（同期フォルダ <root>/Inbox/ の「まだ取り込んでいない」ファイル一覧）。
  // 取り込むと素材ライブラリへ振り分けられ、この一覧からは消える（_imported/ 退避）。
  const [showMobile, setShowMobile] = useState(false);
  // 記録の画面（ノート・素材・メモ・AI のページを残した順に並べる）。recordsQuery は
  // Cmd+K の「記録で見る」から来たときに入れておく探す言葉
  const [showRecords, setShowRecords] = useState(false);
  const [recordsQuery, setRecordsQuery] = useState("");
  // Inbox 同期フォルダのルート（localStorage 由来）。null なら未接続。
  // これを源に FolderInbox を作るので、フォルダ変更で受信箱の読み取り面ごと差し替わる。
  //
  // 入口は 2 つ — 設定 › ストレージ（正典）と、この受信箱ビューのフォルダ設定メニュー
  // （その場の近道）。useInboxConfig が setter の CustomEvent を購読するので、
  // どちらで変えても両方がリロード無しで追従する（自前 state は持たない）。
  // keep-archive も同じ源。取り込み実行時は localStorage を直接読むので、
  // 表示が古くても実挙動には影響しない（handleImportFromInbox 参照）。
  const { root: inboxRoot, keepArchive: inboxKeepArchive } = useInboxConfig();
  const handleInboxKeepArchiveChange = useCallback((keep: boolean) => {
    setInboxKeepArchive(keep);
  }, []);
  // サイドバー「モバイル」の未処理件数バッジ。取り込み済み素材の数ではなく、
  // 受信箱に残っている未取り込みファイルの数（= これから捌く数）。
  const [inboxPendingCount, setInboxPendingCount] = useState(0);
  // 受信箱の読み取り面。desktop(Tauri) かつ受信フォルダ接続済みのときだけ実体を持つ
  //（web には列挙する手段が無く、未接続では起動時のフォルダスキャンも走らせない）。
  const inboxSource = useMemo(
    () => (isTauri() && inboxRoot ? new FolderInbox(inboxRoot) : null),
    [inboxRoot],
  );
  // 未取り込みのアイテムを見張る（起動時・接続フォルダ変更時・ウィンドウに戻ったとき・
  // 表示中の一定間隔）。届いたものは、サイドバーの件数と、ノートの右パネルの受信箱に
  // 操作なしで現れる。失敗は空扱い（起動を妨げない）。
  // 全画面の受信箱（InboxView）は自分でも数え直して onPendingCount で件数を知らせてくる
  // ので、件数は両方から同じ state に入れる（新しい方が勝つ）。
  const inboxPending = useInboxPending(inboxSource);
  const refreshInboxPending = inboxPending.refresh;
  useEffect(() => {
    setInboxPendingCount(inboxPending.items.length);
  }, [inboxPending.items]);
  const [showTrash, setShowTrash] = useState(false);
  const [showSharedLibrary, setShowSharedLibrary] = useState(false);
  // 共有フォルダの画面で開くタブの依頼（左ナビの行から）。nonce は同じタブの再押下でも効かせる用。
  // 画面を閉じたら消す（他の経路で開き直したときに古い依頼が効かないように）
  const [sharedLibraryTabRequest, setSharedLibraryTabRequest] = useState<
    { tab: SharedLibraryNavTab; nonce: number } | null
  >(null);
  // 共有フォルダの画面のいまの状態（種類・件数・共有先）。左ナビの「共有」の側の行に使う
  const [sharedLibraryNav, setSharedLibraryNav] = useState<SharedLibraryNavState | null>(null);
  // 左ナビからの共有先の絞り込みの依頼
  const [sharedLibraryScopeRequest, setSharedLibraryScopeRequest] = useState<{ root: string | null; folder?: string | null; nonce: number } | null>(null);
  useEffect(() => {
    if (!showSharedLibrary) setSharedLibraryTabRequest((prev) => (prev ? null : prev));
  }, [showSharedLibrary]);
  // 共有エントリの全画面表示（Library と並ぶビュー）。開いているエントリ id を持つ。
  // Library（showSharedLibrary）とは排他 — closeAllViews が両方を畳む。
  const [sharedEntryViewId, setSharedEntryViewId] = useState<string | null>(null);
  // 個人テンプレートの編集画面（メイン画面に開く・ノートは作らない）。
  // original: 開いた時点のレコード（「編集前に戻す」の戻り先）。doc / attributes は
  // エディタへ渡す初期値で、開いた回（session）ごとに作り直す（エディタは key で作り直す）
  const [templateEdit, setTemplateEdit] = useState<{
    original: UserTemplateRecord;
    doc: GraphiumDocument;
    editing: TemplateEditing;
    session: number;
    /** 開いたときのエディタの回（fm.editorKey）。ノートを開き直したら編集画面を閉じる */
    editorKeyAtOpen: number;
    /** テンプレート一覧（またはその閲覧画面）から開いた。「完了」で一覧へ戻る */
    returnToList?: boolean;
  } | null>(null);
  const [templateEditBusy, setTemplateEditBusy] = useState(false);
  // 公式・共有のテンプレートの閲覧画面（一覧で行を押したとき）。読み取り専用で、何も書かない
  const [templateView, setTemplateView] = useState<{
    src: TemplateViewSource;
    loaded: LoadedTemplateView;
    editing: TemplateEditing;
    session: number;
    editorKeyAtOpen: number;
  } | null>(null);
  const [templateViewBusy, setTemplateViewBusy] = useState(false);
  // テンプレート一覧の右のピーク（行を押したとき。どの種類も読み取り専用で見る）
  const [templatePeek, setTemplatePeek] = useState<{
    key: string;
    src: TemplatePeekSource;
    loaded: LoadedTemplateView;
  } | null>(null);
  // 一括チーム共有の対象（null 以外で BulkShareModal を表示）
  const [bulkShareTargets, setBulkShareTargets] = useState<BulkShareTarget[] | null>(null);
  // 全ノードグラフ（全画面オーバーレイ）。開いている間だけ index からグラフを構築する。
  // データ構築は fm 宣言後に行う（globalGraphData）。
  const [showGlobalGraph, setShowGlobalGraph] = useState(false);
  // 全体グラフで選んだノード（来歴パネルの対象。素の id）。グラフを閉じたら外す
  const [graphSelectedId, setGraphSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (!showGlobalGraph) setGraphSelectedId(null);
  }, [showGlobalGraph]);
  // 全体グラフを開いてから最初の選択では、来歴の素データを作り直す（開き直すたびに最新へ）
  const graphSourcesFreshRef = useRef(false);
  useEffect(() => {
    if (showGlobalGraph) graphSourcesFreshRef.current = false;
  }, [showGlobalGraph]);
  // 全体グラフを開いたときに、最近 AI に使われた記録を読む（開くたびに読み直す。
  // 読めない保存先・記録なしは空のまま＝何も灯らない）
  const [graphUsageWeights, setGraphUsageWeights] = useState<ReadonlyMap<string, number> | undefined>(undefined);
  useEffect(() => {
    if (!showGlobalGraph) return;
    let cancelled = false;
    void loadUsageActivity(getActiveProvider()).then((w) => {
      if (!cancelled) setGraphUsageWeights(w);
    });
    return () => {
      cancelled = true;
    };
  }, [showGlobalGraph]);
  // ノートのグラフから素材ノードをクリックされたときに AssetGalleryView へ
  // 「この fileId を Full view で開いて」と渡すための一時 state。
  // AssetGalleryView 側が consume したら onFocusConsumed で null に戻す。
  // fromNote: ノートから開いた全画面か（本文の画像のダブルクリック・ノート側のサイドピークの ⤢）。
  // true のときだけ、全画面を閉じる操作でノートへ戻る。素材一覧・Composer・グラフ由来では付けない
  const [focusedMaterial, setFocusedMaterial] = useState<{ fileId: string; fullMode: boolean; fromNote?: boolean } | null>(null);

  // アセット閲覧画面の右に並べて開くノート（翻訳ノート等）。PDF を読みながら横で照合する用途。
  // PDF を Full view にしたうえで、その右に既存のノート SidePeek を inline で差し込む。
  const [assetSidePeekNoteId, setAssetSidePeekNoteId] = useState<string | null>(null);

  // Cmd+K Composer（統一された AI 呼び出し口 / UX Audit #04）
  // Ask のみ UI 公開。他モードの実装は NoteEditorInner 内のハンドラに保持（将来用）。
  // useComposer の組み込みショートカットは無効化して、開く条件はここで制御する。
  const composer = useComposer({ disableShortcut: true });
  const [composerPrompt, setComposerPrompt] = useState("");
  // AI が使える設定か（aiUiEnabled）。Ask は常にグローバル（ノートに紐づかないチャットへ流す）
  // なので、ノートの編集面が出ているかどうかは問わない。未設定時のみ検索専用として開く。
  const [composerCanAskAi, setComposerCanAskAi] = useState(true);
  // 開いた時点でエディタの編集面が出ていたか（＝共有エントリの引用カードを挿せるか）。
  // AI の可否（aiUiEnabled）とは別軸なので canAskAi とは分けて持つ。
  const [composerCanInsertCitation, setComposerCanInsertCitation] = useState(false);
  // 開いた時点でメインエディタが出ていたか（＝ノート・素材行を横のサイドピークで開けるか）。
  // 一覧・テンプレート編集などメインエディタが無い画面では命令口が null のまま
  const [composerCanOpenInPeek, setComposerCanOpenInPeek] = useState(false);
  // 発見カード — Composer が開かれたときに直近 7 日の wikiLog を取得して計算
  const [recentWikiLogEntries, setRecentWikiLogEntries] = useState<WikiLogEntry[]>([]);
  // Composer を開いたときの引用（knowledge link）数。J1.5 の verb メニュー出し分けに使う。
  const [composerCitationCount, setComposerCitationCount] = useState(0);
  const composerSubmitRef = useRef<
    ((submission: ComposerSubmission) => void | Promise<void>) | null
  >(null);
  // WikiBanner から SidePeek を開くための ref。NoteEditorInner が useEffect で
  // setSidePeekNoteId を登録する（composerSubmitRef と同じ流儀）。
  // 登録前 / ノート未開時は null。WikiBanner 側は null フォールバックで通常遷移する。
  const openSidePeekRef = useRef<((noteId: string | null) => void) | null>(null);
  // エディタ内の素材サイドピークを NoteApp 側から開く命令口（openSidePeekRef と同じ流儀）。
  // memo: ソースのその場プレビューで使う。エディタ非表示時は null。
  const openMaterialPeekRef = useRef<((entry: MediaIndexEntry, focus?: MaterialFocus) => void) | null>(null);
  // 現ノートの引用数を取得する関数を NoteEditorInner が登録する（同じ流儀）。
  const composerCitationRef = useRef<(() => number) | null>(null);
  // ⌘K の共有欄から引用カードを挿す命令口。NoteEditorInner が登録する（同じ流儀）。
  const composerInsertSharedRef = useRef<((entries: SharedEntry[]) => void) | null>(null);
  // 会議の録音開始時の文字起こしブロック差し込み口。NoteEditorInner が登録する
  const insertMeetingBlockRef = useRef<((props: MeetingBlockInsertProps) => boolean) | null>(null);
  // 実行中チャット run（chat-run-manager）の完了をライブ store に反映するための ref。
  // NoteEditorInner が useEffect でハンドルを登録する（composerSubmitRef と同じ流儀）。
  const chatRunApplyRef = useRef<ChatRunApplyHandle | null>(null);
  // 世界モデル照合（Phase 2 / PR 2A）— 照合中の Wiki ID を覚えてバナーボタンを disable する
  const [worldCheckingWikiId, setWorldCheckingWikiId] = useState<string | null>(null);
  // カード選択ハンドラは enqueueIngest 定義後に置くため後方で宣言する。
  // ここでは ref 経由で参照だけ確保しておく。
  // 一覧ビュー用サイドピーク（NoteEditorInner 外でも使えるグローバルな state）
  const [listSidePeekNoteId, setListSidePeekNoteId] = useState<string | null>(null);
  // フォルダ（noteContexts のフォルダ見せ）: サイドバーの選択とノート一覧の文脈フィルタを
  // ここで同期する。selectedFolder はハイライト用の path（未分類は UNFILED_PATH）、
  // folderContextFilter は一覧に渡す実フィルタ（開いたフォルダの path だけ。子フォルダは一覧の先頭に行で出す）。
  // 一覧側で列フィルタを手動操作したらフォルダ選択は解除する（onContextFilterChange）。
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [folderContextFilter, setFolderContextFilter] = useState<string[]>([]);
  // 空フォルダ定義（appdata）。タグとして実体化する前のフォルダをツリーに出すために持つ。
  // 読み込みは fm（プロバイダ）初期化後の useEffect で行う（fm 宣言の直後にある）。
  const [emptyFolders, setEmptyFolders] = useState<string[]>([]);

  // フォルダの右クリックメニュー（名前の変更・削除）
  const [folderMenu, setFolderMenu] = useState<{
    path: string;
    name: string;
    noteCount: number;
    position: DropdownPosition;
    initialMode?: "menu" | "rename";
  } | null>(null);
  // ギャラリーのフォルダ絞り込みへ改名を追従させるための通知。mediaIndex の変化からは
  // 自動で追従しないため、renameFolderEverywhere から明示的に発火する（AssetGalleryView へ渡す）。
  const [renamedFolderSignal, setRenamedFolderSignal] = useState<{
    from: string;
    to: string;
    seq: number;
  } | null>(null);
  // 一覧・全体グラフ用の素材サイドピーク。ノートピークと同時に開くと右端で重なるため
  // 片方を開くとき他方を閉じる（切替式）。
  const [listMaterialPeekEntry, setListMaterialPeekEntry] = useState<MediaIndexEntry | null>(null);
  // 一覧側の素材ピークを開いたときに見せる場所（出典照合の「出典を開く」から）。
  // エディタ内ピークの materialPeekFocus と同じく、ピークが閉じた・別の素材に変わったら捨てる
  const [listMaterialPeekFocus, setListMaterialPeekFocus] = useState<{ fileId: string; focus: MaterialFocus } | null>(null);
  useEffect(() => {
    if (!listMaterialPeekFocus) return;
    if (!listMaterialPeekEntry || listMaterialPeekEntry.fileId !== listMaterialPeekFocus.fileId) {
      setListMaterialPeekFocus(null);
    }
  }, [listMaterialPeekEntry, listMaterialPeekFocus]);
  const [ingestToast, setIngestToastRaw] = useState<IngestToastState>(null);
  // 受信箱の音声の文字起こしの知らせ（ナレッジ生成のトーストとは別。取得中・完了・閉じるまで残る知らせ）
  const [inboxTranscribeToast, setInboxTranscribeToast] = useState<InboxTranscribeToastState>(null);
  // トーストの更新はすべてここを通す（チョークポイント）。状態遷移に startedAt / endedAt を刻み、
  // 各段・各項目の所要時間をトーストに出す。更新側の 99 か所は時刻を意識しない
  const setIngestToast = useCallback((update: SetStateAction<IngestToastState>) => {
    setIngestToastRaw((prev) => stampIngestTimings(prev, typeof update === "function" ? update(prev) : update));
  }, []);
  const ingestQueueRef = useRef<{ noteId: string; noteTitle: string; doc: import("./lib/document-types").GraphiumDocument }[]>([]);
  const ingestRunningRef = useRef(false);
  // 話題（topic）の段の直列化キューと、直前の実行が作った話題の控え（runSourceTopicStageForNoteApp 参照）
  const topicStageQueueRef = useRef<Promise<void>>(Promise.resolve());
  const knownTopicRefsRef = useRef<Map<string, string>>(new Map());
  // 素材（URL / PDF / Word）からのナレッジ化を 1 件ずつ順に回すキュー（知見の抽出と保存まで。
  // トピック段は topicStageQueueRef で別に直列化されるので、前の資料のトピック段と
  // 次の資料の知見の抽出は重なって進む）。全件を同時に走らせると、どのジョブも
  // 開始時点の既存ナレッジ一覧しか見られず、同じバッチの他の資料と同じ知見を新規で作る
  const mediaIngestQueueRef = useRef<Promise<void>>(Promise.resolve());
  // 取り込みパイプライン（ingest → atomize → lint）の中断ハンドル。
  // ノートキューと各素材ジョブで controller を作り、各 LLM 呼び出しの fetch に signal として渡す。
  // トーストの「停止」で全 controller を abort() する。fetch が切れるとサーバー側の
  // c.req.raw.signal も発火して LLM 呼び出しごと止まる（wiki.ts が配線済み）。
  const ingestAbortRef = useRef<Set<AbortController>>(new Set());
  // AI 未設定ガード（ensureAgentConfigured）発火時のトースト表示。
  // 設定モーダル自体は既存の `graphium-open-settings` リスナーが AI タブで開く。
  // 固定 id で置き換えるので、連続発火（複数ノート一括 Knowledge 化等）でも 1 件に収まる。
  useEffect(() => {
    const handler = () => {
      const id = "ai-guard";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id),
          {
            id,
            status: "error" as const,
            noteTitle: tStatic("sidebar.aiNotConfigured"),
            result: tStatic("settings.aiNotConfigured"),
          },
        ],
      }));
    };
    window.addEventListener(AI_NOT_CONFIGURED_EVENT, handler);
    return () => window.removeEventListener(AI_NOT_CONFIGURED_EVENT, handler);
  }, []);
  // Copilot のログイン切れ（localizeAiError が COPILOT_AUTH_EXPIRED_EVENT を 60 秒に 1 回 dispatch）。
  // 固定 id のトースト 1 件で知らせ、設定の AI タブ（再ログインの帯がある）へ誘導する。
  // 設定がすでに開いているときは開き直さない（開いているタブを奪わない）。
  const showSettingsRef = useRef(showSettings);
  showSettingsRef.current = showSettings;
  useEffect(() => {
    const handler = () => {
      const id = "copilot-auth";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id),
          {
            id,
            status: "error" as const,
            noteTitle: tStatic("copilot.authExpired.toastTitle"),
            result: tStatic("copilot.authExpired.toastBody"),
          },
        ],
      }));
      if (!showSettingsRef.current) {
        window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }));
      }
    };
    window.addEventListener(COPILOT_AUTH_EXPIRED_EVENT, handler);
    return () => window.removeEventListener(COPILOT_AUTH_EXPIRED_EVENT, handler);
  }, []);
  // ChatGPT のサインイン切れ（CHATGPT_AUTH_EXPIRED_EVENT）。Copilot と同じ知らせ方
  useEffect(() => {
    const handler = () => {
      const id = "chatgpt-auth";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id),
          {
            id,
            status: "error" as const,
            noteTitle: tStatic("chatgptPlan.authExpired.toastTitle"),
            result: tStatic("chatgptPlan.authExpired.toastBody"),
          },
        ],
      }));
      if (!showSettingsRef.current) {
        window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }));
      }
    };
    window.addEventListener(CHATGPT_AUTH_EXPIRED_EVENT, handler);
    return () => window.removeEventListener(CHATGPT_AUTH_EXPIRED_EVENT, handler);
  }, []);
  // ChatGPT のプランの利用上限（CHATGPT_LIMIT_REACHED_EVENT）。固定 id のトースト 1 件で知らせ、
  // 「Manage usage」で ChatGPT の使用量の設定を外部ブラウザで開く。Graphium の設定は開かない
  useEffect(() => {
    const handler = () => {
      const id = "chatgpt-limit";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id),
          {
            id,
            status: "error" as const,
            noteTitle: tStatic("chatgptPlan.limitReached.toastTitle"),
            result: tStatic("chatgptPlan.limitReached.toastBody"),
            action: {
              label: tStatic("settings.chatgptPlan.manageUsage"),
              onClick: () => void openExternalUrl("https://chatgpt.com/settings/usage"),
            },
          },
        ],
      }));
    };
    window.addEventListener(CHATGPT_LIMIT_REACHED_EVENT, handler);
    return () => window.removeEventListener(CHATGPT_LIMIT_REACHED_EVENT, handler);
  }, []);
  // Embedding 失敗（notifyEmbeddingFailure → EMBEDDING_FAILED_EVENT）のトースト表示。
  // 発火元は同じ原因をセッション内 1 回に抑えているので、ここは受けて表示するだけ。
  // 固定 id で置き換え、エラー詳細と設定 → AI（Test embedding）への誘導を出す。
  useEffect(() => {
    const handler = (e: Event) => {
      // 見本モード（AI の接続なし）では、裏で走る埋め込みの失敗を知らせない。見本を眺めるだけの人に
      // 設定へ誘導する赤いトーストを出さないため（埋め込みが無くても語彙検索と閲覧はできる）
      if (isDemoMode()) return;
      const message = (e as CustomEvent<{ message?: string }>).detail?.message;
      const id = "embedding-failure";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id),
          {
            id,
            status: "error" as const,
            noteTitle: tStatic("aiError.embeddingFailedTitle"),
            result: message
              ? `${message} — ${tStatic("aiError.embeddingFailedHint")}`
              : tStatic("aiError.embeddingFailedHint"),
          },
        ],
      }));
    };
    window.addEventListener(EMBEDDING_FAILED_EVENT, handler);
    return () => window.removeEventListener(EMBEDDING_FAILED_EVENT, handler);
  }, []);
  // 既定の端末内埋め込みモデルの取得を自動で始めたとき（embedTexts → EMBEDDING_MODEL_DOWNLOADING_EVENT）。
  // 失敗ではないので status は success。取得が終わるまでは語彙検索で代替していることを伝える
  useEffect(() => {
    const handler = () => {
      const id = "embedding-model-downloading";
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== id && i.id !== "embedding-failure"),
          {
            id,
            status: "success" as const,
            noteTitle: tStatic("aiInfo.embeddingModelDownloadingTitle"),
            result: tStatic("aiInfo.embeddingModelDownloading"),
          },
        ],
      }));
    };
    window.addEventListener(EMBEDDING_MODEL_DOWNLOADING_EVENT, handler);
    return () => window.removeEventListener(EMBEDDING_MODEL_DOWNLOADING_EVENT, handler);
  }, []);
  // Wiki Log 表示状態
  const [activeWikiView, setActiveWikiView] = useState<"log" | "lint" | null>(null);
  // 手入れ画面（WikiLintView）を開くたびに反映したい初期タブ。key で再マウントして
  // useState の初期値を効かせる（トーストの「出典照合を開く」から開いたときに使う）。
  const [lintInitialTab, setLintInitialTab] = useState<WikiLintTab>("check");
  const [lintViewKey, setLintViewKey] = useState(0);
  // Skill 表示状態
  const [showSkillList, setShowSkillList] = useState(false);
  // テンプレート一覧の表示状態
  const [showTemplateList, setShowTemplateList] = useState(false);
  // カスタムブロックの棚の表示状態（左ナビのノートのタブ、テンプレートの下の行から開く）
  const [showCustomBlockShelf, setShowCustomBlockShelf] = useState(false);
  // ノートに紐づかないチャット表示状態。画面（showChatList = 子ナビ + 会話）と
  // 選択中の会話（id）を分けて持つ。id が null なら「新しいチャット」（入力欄が中央）。
  const [showChatList, setShowChatList] = useState(false);
  // 答えを待っているあいだに AI が読んでいるページ（会話ごと。チャットの横のグラフで光らせる）。
  // 答えが返ったら答えの readRefs に移るので消す
  const [standaloneChatReading, setStandaloneChatReading] = useState<{
    chatId: string;
    refs: string[];
    /** じっくり調べるときに来歴の道具がたどった線（たどった順） */
    walked: { from: string; to: string }[];
  } | null>(null);
  // ノートに紐づかないチャットの横に全体グラフを並べているか（StandaloneChatWorkspace が知らせる）
  const [chatGraphVisible, setChatGraphVisible] = useState(false);
  const [activeStandaloneChatId, setActiveStandaloneChatId] = useState<string | null>(null);
  const [standaloneChatSummaries, setStandaloneChatSummaries] = useState<StandaloneChatSummary[]>([]);
  const [activeStandaloneChat, setActiveStandaloneChat] = useState<StandaloneChat | null>(null);
  // 応答待ち・エラーは「どの会話の分か」を id で持つ。表示側は
  // 開いている会話 id と一致するときだけ反映する（他会話の待ち状態を出さないため）。
  const [standaloneChatLoadingId, setStandaloneChatLoadingId] = useState<string | null>(null);
  const [standaloneChatError, setStandaloneChatError] = useState<{ id: string; message: string } | null>(null);
  // 送信中の中断用。ノート内チャットの chatRunManager は run 完了時にノート文書へ
  // 書き戻す前提（noteId/chatId で ScopeChat を特定）で、保存先が別チャネルの
  // standalone chat には素直に載らないため、この会話専用の AbortController で代替する。
  // 会話ごとに独立した送信が走りうるため、会話 id をキーに Map で持つ。
  const standaloneChatAbortRef = useRef<Map<string, AbortController>>(new Map());
  // いま画面に出すべき会話 id。非同期処理の完了時にこれと突き合わせ、
  // 別の会話に切り替わっていたら画面の state を更新しない（保存は行ってよい）。
  const standaloneChatActiveIdRef = useRef<string | null>(null);

  // ノートに紐づかないチャット（standalone chat）の索引を読む。
  // 会話一覧は左ナビのチャットのタブに常に出る（件数も添える）ので、チャット画面を
  // 開いたときだけ読むと、起動直後のタブが空のままになる。保存先が使えるように
  // なった時点で一度読み、チャット画面の開け閉めでも読み直す。
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    (async () => {
      const provider = getActiveProvider();
      const summaries = await loadStandaloneChatIndex(provider);
      if (!cancelled) setStandaloneChatSummaries(summaries);
    })();
    return () => { cancelled = true; };
  }, [authenticated, storageProvider, showChatList]);

  // 一覧から会話を選ぶ: 全文を読み込んでアクティブにする。ノート一覧・ナレッジ一覧と
  // 同じ作法で、まずピーク（右から出る細い面）に開く。
  const handleSelectStandaloneChat = useCallback(async (id: string) => {
    setStandaloneChatError(null);
    setActiveStandaloneChatId(id);
    standaloneChatActiveIdRef.current = id;
    const provider = getActiveProvider();
    const chat = await loadStandaloneChat(provider, id);
    // 読み込み中に別の会話が選ばれていたら、古い方の中身で上書きしない。
    if (standaloneChatActiveIdRef.current !== id) return;
    setActiveStandaloneChat(chat);
  }, []);

  // URL（#chats/<id>）からの復元（ルーターの openChatFull）。ここで router.navigate は
  // しない（popstate/初回復元からも呼ばれるため、二重に履歴を積むと「戻る」が効かなくなる）。
  const openStandaloneChatFull = handleSelectStandaloneChat;

  // 新しいチャット: この時点では保存しない（空のチャットをファイルに残さないため）。
  // 最初のメッセージが返ってきた時点で初めて保存する。
  // attachedNoteIds: ⌘K の Ask で「開いていたノートを引用として添える」場合に渡す。
  const handleNewStandaloneChat = useCallback((attachedNoteIds?: string[]) => {
    setStandaloneChatError(null);
    const chat = createStandaloneChat(attachedNoteIds);
    standaloneChatActiveIdRef.current = chat.id;
    setActiveStandaloneChat(chat);
    setActiveStandaloneChatId(chat.id);
    return chat;
  }, []);

  // 子ナビの「+ 新しいチャット」: 選択を外して空の会話（中央の入力欄）にする。
  // 会話はまだ作らない（最初の送信で handleStartStandaloneChat が作る）。
  const clearActiveStandaloneChat = useCallback(() => {
    setStandaloneChatError(null);
    standaloneChatActiveIdRef.current = null;
    setActiveStandaloneChatId(null);
    setActiveStandaloneChat(null);
  }, []);

  // 添付ノートのチップの × — 会話の attachedNoteIds から 1 件外す。まだ未保存の会話でも
  // state だけ更新すれば、次の送信（sendStandaloneChatMessage）にそのまま反映される。
  const handleRemoveStandaloneChatAttachedNote = useCallback((noteId: string) => {
    setActiveStandaloneChat((prev) => {
      if (!prev) return prev;
      const next = (prev.attachedNoteIds ?? []).filter((id) => id !== noteId);
      return { ...prev, attachedNoteIds: next.length > 0 ? next : undefined };
    });
  }, []);

  // 渡す範囲チップ（外部参照 / 内部参照）の切り替え。添付の × と同じく state だけ更新し、
  // 次の送信（sendStandaloneChatMessage）で会話と一緒に保存される。
  const handleStandaloneChatScopeChange = useCallback((scope: GroundingScope) => {
    setActiveStandaloneChat((prev) => (prev ? { ...prev, scope } : prev));
  }, []);
  // 探すフォルダのチップも同じく state だけ更新し、次の送信で会話と一緒に保存する
  const handleStandaloneChatFolderChange = useCallback((folder: string | undefined) => {
    setActiveStandaloneChat((prev) => {
      if (!prev) return prev;
      const { folder: _drop, ...rest } = prev;
      return folder ? { ...rest, folder } : rest;
    });
  }, []);

  const [showNewSkillDialog, setShowNewSkillDialog] = useState(false);
  // 編集ダイアログを開いている Skill の id（null なら閉じている）
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [lintReport, setLintReport] = useState<import("./server/services/wiki-linter").LintReport | null>(null);
  const [lintLoading, setLintLoading] = useState(false);
  // おまかせで整える（手入れ画面。点検と出典照合を 1 つで通す）。進み具合・前回の結果と、
  // lintReport がおまかせの残りかどうか
  const [autoUpkeepProgress, setAutoUpkeepProgress] = useState<AutoUpkeepProgress | null>(null);
  const [autoUpkeepResult, setAutoUpkeepResult] = useState<AutoUpkeepResult | null>(null);
  const [lintReportIsLeftover, setLintReportIsLeftover] = useState(false);
  // 二重起動を防ぐ（state は次のレンダーまで変わらないので ref で塞ぐ）
  const autoUpkeepRunningRef = useRef(false);
  // 実行中のおまかせで整えるを止める controller（手入れ画面の「中断」から abort する）
  const autoUpkeepAbortRef = useRef<AbortController | null>(null);
  // 点検の「見てほしいことがある」印（サイドバーの点検ボタンに出す件数バッジ）。
  // localStorage（wiki-lint-badge）の要約から初期化し、点検完了/開いた時点で更新する。
  const [lintBadgeState, setLintBadgeState] = useState(() => getLintBadgeState());
  // 点検完了後に呼ぶ: レポートの issues（自動アーカイブ済みを除いた残り）から
  // 要約を作って永続化し、印の state も更新する。0 件のときも「見つからなかった」を
  // 保存して古い印を消す（前回は溜まっていたが今回はクリーンだった、というケース）。
  const applyLintBadgeFromReport = useCallback(
    (report: import("./server/services/wiki-linter").LintReport) => {
      const summary = {
        lastLintAt: report.analyzedAt,
        needsAttentionCount: report.issues.length,
        hasError: report.issues.some((i) => i.severity === "error"),
      };
      saveLintBadgeSummary(summary);
      setLintBadgeState((prev) => ({ summary, lastOpenedAt: prev.lastOpenedAt }));
    },
    [],
  );
  // メモ挿入リクエスト（メモギャラリー → エディタ）
  // webClipNoteId: Web クリップが開いているノートへ入れる依頼のとき、その宛先（別のノートに切り替わったら取り下げる）
  const [pendingMemoInsert, setPendingMemoInsert] = useState<{ captureId: string; text: string; deleteAfter: boolean; webClipNoteId?: string } | null>(null);
  // 同じ依頼を見張りのループからも読む（state は次のレンダーまで変わらないので、続けて届いたクリップが上書きしないよう ref で塞ぐ）
  const pendingMemoInsertRef = useRef(pendingMemoInsert);
  pendingMemoInsertRef.current = pendingMemoInsert;
  // 引用は capture.handleCreateCapture でメモ化する単純フローに変更したため、
  // 旧 pendingCitationInsert / pendingChatQuote state は撤去（git 履歴参照）。
  // Quick Memo ダイアログ（サイドバー / ⌘+⇧+M で開く、画面非依存の入口）
  const [showQuickMemoDialog, setShowQuickMemoDialog] = useState(false);

  const isDesktop = useIsDesktop();
  // Cmd+\ / Ctrl+\ で集中モード切替（デスクトップのみ）
  // JIS キーボードでは ¥ キーが物理的に \ と同じ位置なので、e.code で両対応する。
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.code === "Backslash" || e.code === "IntlYen") {
        e.preventDefault();
        setDesktopSidebarCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDesktop]);
  const fm = useFileManager(authenticated);
  // 使わない設定の種別を除いたナレッジの一覧。点検・手入れ・関連ページなど「並べて見せる・
  // まとめて処理する」ところで使う。チャットの検索・索引の手入れ・書き出しは fm.wikiFiles の
  // まま（データは残しているため）
  const visibleWikiFiles = useMemo(
    () => (hiddenKinds.size === 0 ? fm.wikiFiles : fm.wikiFiles.filter((f) => {
      const kind = fm.wikiMetas.get(f.id)?.kind;
      return !kind || !hiddenKinds.has(kind);
    })),
    [fm.wikiFiles, fm.wikiMetas, hiddenKinds],
  );
  // テンプレート一覧に渡すノート（生きているものだけ。使ったノートの数と元のノートの在りかの判定用）
  const templateListNotes = useMemo(
    () => getActiveNotes(fm.noteIndex).map((n) => ({ noteId: n.noteId, title: n.title, templateFrom: n.templateFrom })),
    [fm.noteIndex],
  );

  // カスタムブロックの棚（名前ごとのまとまりの数は左ナビの件数。生きているノートは題の引き当てに使う）
  const customBlockShelfCount = useMemo(() => groupShelf(fm.mediaIndex?.media ?? []).length, [fm.mediaIndex]);
  const customBlockShelfNotes = useMemo(
    () => getActiveNotes(fm.noteIndex).map((n) => ({ noteId: n.noteId, title: n.title })),
    [fm.noteIndex],
  );

  // 外のアプリで編集した素材を取り込むとき、上書きしてよいかの判定に使う
  // （usedIn に載らない引用＝版スナップショット・テンプレートを数える）
  const { countSnapshotRefsForAsset, countTemplateRefsForAsset } = fm;
  const countOpenedCopyExtraRefs = useCallback(
    async (entry: MediaIndexEntry) => {
      const [snapshots, templates] = await Promise.all([
        countSnapshotRefsForAsset(entry),
        countTemplateRefsForAsset(entry),
      ]);
      return { snapshots, templates };
    },
    [countSnapshotRefsForAsset, countTemplateRefsForAsset],
  );

  // 取り込みで LLM に見せる既存ナレッジの一覧は、そのジョブを始める時点で最新にする。
  // キューはコールバックが作られた時点の fm を閉じ込めたまま何十件も回るので、fm.noteIndex を
  // そのまま読むと、同じバッチの前のジョブが作った知見が見えず、同じ主張をまた新規で作る。
  const latestNoteIndexRef = useRef(fm.noteIndex);
  latestNoteIndexRef.current = fm.noteIndex;
  // 声の入力のヒント（ノートの化学式・略語）は、録音を止めた時点の一覧から作る
  useEffect(() => {
    setVoiceHintSource(fm.noteIndex);
  }, [fm.noteIndex]);
  const latestRawNoteIndexRef = useRef(fm.rawNoteIndex);
  latestRawNoteIndexRef.current = fm.rawNoteIndex;
  // 取り込みで作った知見の控え。保存直後は索引への反映（再描画）より次のジョブの開始が
  // 先に来ることがあるので、索引に載るまではここから既存一覧に足す
  const recentWikiRefsRef = useRef<Map<string, { id: string; title: string; kind: WikiKind }>>(new Map());
  const currentExistingWikiRefs = useCallback(() => {
    const refs = buildExistingWikiRefs(latestNoteIndexRef.current?.notes);
    const indexed = new Set((latestRawNoteIndexRef.current?.notes ?? []).map((n) => n.noteId));
    for (const r of refs) indexed.add(r.id);
    for (const [id, ref] of recentWikiRefsRef.current) {
      // 索引に載ったら索引の方を正とする（ゴミ箱・アーカイブの扱いも索引に任せる）
      if (indexed.has(id)) {
        recentWikiRefsRef.current.delete(id);
        continue;
      }
      refs.push(ref);
    }
    return refs;
  }, []);

  // 空フォルダ定義の読み込み。マウント直後はストレージプロバイダが初期化前で
  // 読めないことがあるので、noteIndex が読めたタイミング（= プロバイダが使える）で読む。
  // ensureFolderDefinitions はキャッシュ済みなら即返るので、noteIndex 更新のたびに走っても軽い。
  useEffect(() => {
    if (!fm.noteIndex) return;
    let cancelled = false;
    ensureFolderDefinitions()
      .then((folders) => {
        if (!cancelled) setEmptyFolders(folders);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fm.noteIndex]);

  // パンくずの親フォルダをクリックしたときに、サイドバーと同じ絞り込み（子を含む）へ
  // 素材の付与ピッカーに渡すノート側フォルダ名（体系を共有するので候補を混ぜる）
  // ノート由来のフォルダに加えて、空フォルダ（appdata の定義）も混ぜる。
  // 子フォルダはまだノートが入っていないことが多く、ノート側からしか集めないと
  // 候補に出ず「素材を入れられない」ように見えてしまう。

  // ノート id → そのノートのフォルダ。素材が「使われているノートのフォルダ」に
  // 属して見えるようにするための参照表（保存はせず、その場で合成する）。
  const noteFolderLookup = useMemo(
    () => buildNoteFolderLookup(fm.noteIndex?.notes ?? []),
    [fm.noteIndex],
  );
  // アプリ内で生成するノート（翻訳・手順抽出・音声ノート）の置き場所: 種類のフォルダ＋元の素材のフォルダ。
  // 素材をフォルダに入れないまま生成しても「未分類」に落ちないようにする（generated-folders.ts）
  const generatedNoteFolders = useCallback(
    (kind: GeneratedNoteKind, source?: Pick<MediaIndexEntry, "noteContexts" | "usedIn">) =>
      buildGeneratedNoteFolders(
        tStatic(GENERATED_NOTE_FOLDER_KEYS[kind]),
        source ? assetFolderValues(source, noteFolderLookup) : [],
      ),
    [noteFolderLookup],
  );
  const noteFolderNames = useMemo(() => {
    // 使われている名前と空フォルダの定義は同じ名前を両方に持ちうる。小文字で名寄せし、
    // 表示は先に出てきた形を残す（フォルダ名の突き合わせ規則と同じ）
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of [
      ...collectFolderSource(fm.noteIndex?.notes ?? []).folders.map((f) => f.value),
      ...emptyFolders,
    ]) {
      const key = value.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(value.trim());
    }
    return out;
  }, [fm.noteIndex, emptyFolders]);
  // 一覧の先頭に出す子フォルダを引くためのツリー。集計規則はサイドバーと共通（collectFolderSource）
  const folderTreeForNav = useMemo(
    () => buildFolderTree(collectFolderSource(fm.noteIndex?.notes ?? []).folders, emptyFolders),
    [fm.noteIndex, emptyFolders],
  );

  // 語彙インデックス（BM25）をノート / Wiki / 素材に追従させる。
  // Cmd-K の本文・素材検索と、AI チャットの横断検索（埋め込みと RRF で併用）の共通コア。
  // 索引は端末ローカルの再構築可能なキャッシュで、ノートデータには何も書かない。
  // 録音・動画の文字起こしも全文の索引に載せる（文字起こしを読めるのはデスクトップ版だけ）
  const transcribeJobs = useTranscribeJobs();
  const lexicalTranscripts = useMemo(
    () => (isTauri() ? { load: loadTranscriptText, jobs: transcribeJobs } : undefined),
    [transcribeJobs],
  );
  useLexicalIndexSync({
    authenticated,
    noteIndex: fm.noteIndex ?? null,
    mediaIndex: fm.mediaIndex ?? null,
    getCachedDoc: fm.getCachedDoc,
    loadDoc: fm.loadDoc,
    transcripts: lexicalTranscripts,
  });

  // 共有ライブラリ（共有ルートに置いたままのエントリ）を語彙索引の第 3 レーンに追従させる。
  // 索引は手元だけに作られ、共有フォルダには何も書かない。設定 → ストレージで切れる。
  useSharedLibrarySync({ authenticated });

  // 一覧・全体グラフの素材ピーク（未登録 URL の transient エントリ）からの「素材に登録」。
  // エディタが開いていないため保存予約（syncUsedIn）は無し — usedIn は該当ノートの
  // 次回保存時に埋まる。登録完了時にピークが開いたままなら実エントリへ差し替える。
  const handleRegisterUrlFromListPeek = useCallback((peekEntry: MediaIndexEntry) => {
    const url = peekEntry.url;
    if (peekEntry.type !== "url" || !url) return;
    registerUrlAsset(url, [], (newEntry) => {
      fm.handleAddUrlBookmark(newEntry);
      setListMaterialPeekEntry((cur) => (cur && cur.fileId === peekEntry.fileId ? newEntry : cur));
    });
  }, [fm.handleAddUrlBookmark]);
  // 未登録 URL の transient ピークか（登録ボタンの表示判定。URL 一致で判定）
  const listPeekUrlUnregistered =
    listMaterialPeekEntry?.type === "url" &&
    !!listMaterialPeekEntry.url &&
    !fm.mediaIndex?.media.some(
      (m) => m.type === "url" && m.url === listMaterialPeekEntry.url,
    );
  const capture = useCapture(authenticated);
  // リアクションの記録（appData の reactions）を、メモの索引と同じ「認証後」の時機で読む。
  // 保存先が切り替わって認証が入り直したときは、ensureReactionsLoaded が保存先の違いを見て読み直す
  useEffect(() => {
    if (!authenticated) return;
    void ensureReactionsLoaded();
  }, [authenticated]);

  // ── メモの保存の手応え ──
  // handleCreateCapture は成否を返す。新しい入口（クイックメモ・選択ツールバー・素材一覧・
  // サイドピーク・ノート上の素材の小窓）は、失敗したら右下のピルで知らせる。
  // 成功のピルはダイアログ経路（書く欄が閉じるので手応えが要る）だけが出す。
  // 小窓は一覧に即反映されるので出さない
  const pushMemoToast = useCallback(
    (kind: "saved" | "failed") => {
      const id = `memo-toast:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          kind === "saved"
            ? { id, status: "success" as const, noteTitle: tStatic("asset.quoteToMemoSaved"), excludeFromCount: true }
            : { id, status: "error" as const, noteTitle: tStatic("memo.saveFailed"), excludeFromCount: true },
        ],
      }));
      window.setTimeout(() => {
        setIngestToast((prev) => (prev ? { items: prev.items.filter((i) => i.id !== id) } : prev));
      }, kind === "saved" ? 2500 : 5000);
    },
    [setIngestToast],
  );
  /** メモを保存して成否を返す。失敗のピルはここで出す */
  const saveMemo = useCallback(
    async (
      text: string,
      sourceAsset?: MemoSourceAsset,
      sourceNote?: MemoSourceNote,
      folder?: string,
      opts?: { toastOnSuccess?: boolean; sourceEdge?: MemoSourceEdge; reactions?: readonly ReactionValue[]; generatedBy?: MemoGeneratedBy },
    ): Promise<boolean> => {
      const entry = await capture.handleCreateCaptureEntry(text, sourceAsset, sourceNote, folder, opts?.sourceEdge, opts?.generatedBy);
      if (!entry) {
        pushMemoToast("failed");
        return false;
      }
      if (opts?.toastOnSuccess) pushMemoToast("saved");
      // 書く画面で選んだリアクションは、保存が成功してメモの id が決まった後に付ける
      if (opts?.reactions?.length) void setReactionsOnCreate(entry.id, opts.reactions);
      return true;
    },
    [capture.handleCreateCaptureEntry, pushMemoToast],
  );
  /**
   * 素材についてのメモ（sourceAsset のみ）を書く小窓・書く欄用。保存に失敗したら reject して、
   * 書く欄（MemoComposer）が書いた文を残せるようにする
   */
  const createAssetMemo = useCallback(
    async (asset: MemoSourceAsset, text: string, sourceNote?: MemoSourceNote) => {
      if (!(await saveMemo(text, asset, sourceNote))) throw new Error("memo save failed");
    },
    [saveMemo],
  );
  /**
   * 素材のビューアで選んだ文をメモにする（本文＝選んだ文＋「— 出典」、sourceAsset に素材とページ）。
   * 作ったメモを返す（失敗は null。右下のピルで知らせる）。成功は軽い知らせだけ出して、
   * 利用者は素材を読み続けられるようにする。quoted はノートへ引用したときの文言
   */
  const saveSelectionMemo = useCallback(
    async (source: CitationSource, opts?: { quoted?: boolean }): Promise<CaptureEntry | null> => {
      const sourceLabel = buildCitationSourceLabel(source);
      // 出典素材を構造化して保持する。テキストの末尾ラベルに加えて
      // sourceAsset.fileId を埋めておくことで、ファイル名変更後もメモ↔素材を辿れる。
      // どの文から取ったか（quote）も本文とは別に残す（本文を書き換えても失われない）
      const entry = await capture.handleCreateCaptureEntry(
        buildSelectionMemoText(source),
        buildSelectionSourceAsset(source),
      );
      if (!entry) {
        pushMemoToast("failed");
        return null;
      }
      const id = `quote-toast:${entry.id}`;
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id,
            status: "success" as const,
            noteTitle: sourceLabel,
            result: tStatic(opts?.quoted ? "asset.quoteToNoteDone" : "asset.quoteToMemoSaved"),
          },
        ],
      }));
      window.setTimeout(() => {
        setIngestToast((prev) => prev ? { items: prev.items.filter((i) => i.id !== id) } : prev);
      }, 2500);
      return entry;
    },
    [capture.handleCreateCaptureEntry, pushMemoToast, setIngestToast],
  );

  // ── どのアプリからでもメモ（OS 全体のショートカット・デスクトップ版） ──
  // 別の窓から届いたメモを、付け先なしで保存する。索引を読み込み終えるまでは保存しない
  const quickMemoBridgeRef = useRef<{ isReady: () => boolean; save: (text: string) => Promise<boolean> }>({
    isReady: () => false,
    save: async () => false,
  });
  useLayoutEffect(() => {
    quickMemoBridgeRef.current = {
      isReady: () => authenticated && !capture.captureLoading && capture.captureIndex !== null,
      save: async (text) => {
        // 手元が空なら、読めなかっただけの索引を上書きしないかを確かめる
        if (!capture.captureIndex?.captures.length && !(await isCaptureStoreEmpty())) {
          await capture.refreshCaptures();
          return false;
        }
        return (await capture.handleCreateCaptureEntry(text)) !== null;
      },
    };
  });
  useEffect(
    () =>
      installQuickMemoBridge({
        isReady: () => quickMemoBridgeRef.current.isReady(),
        save: (text) => quickMemoBridgeRef.current.save(text),
      }),
    [],
  );

  // ── ⌘⇧M（クイックメモ）の付け先 ──
  // 「いま見ているもの」に付ける: 素材の全画面・サイドピーク → 素材、ノートのエディタにカーソル → ブロック
  // （空の段落はノート）、ノートを開いているだけ → ノート、それ以外 → 付け先なし
  const [quickMemoTarget, setQuickMemoTarget] = useState<MemoTarget>(MEMO_TARGET_NONE);
  // 素材一覧側（AssetGalleryView）で全画面・ピークに開いている素材
  const viewingAssetRef = useRef<MediaIndexEntry | null>(null);
  // ノートの編集面の状況を読む口（NoteEditorInner が登録する）
  const noteMemoContextRef = useRef<(() => NoteViewMemoContext) | null>(null);
  const quickMemoOpenRef = useRef(false);
  quickMemoOpenRef.current = showQuickMemoDialog;
  const openQuickMemoRef = useRef<() => void>(() => {});
  openQuickMemoRef.current = () => {
    // 開いているダイアログの上で再び押しても、付け先を取り直さない
    if (quickMemoOpenRef.current) return;
    const registered = (e: MediaIndexEntry | null) =>
      e && e.type !== "memo" && fm.mediaIndex?.media.some((m) => m.fileId === e.fileId) ? e : null;
    const viewing = registered(viewingAssetRef.current) ?? registered(listMaterialPeekEntry);
    setQuickMemoTarget(
      resolveQuickMemoTarget({
        viewingAsset: viewing ? { fileId: viewing.fileId, type: viewing.type, name: viewing.name } : null,
        note: { fileId: fm.activeFileId ? stripDocKeyPrefix(fm.activeFileId) : fm.activeFileId, title: fm.activeDoc?.title },
        noteView: noteMemoContextRef.current?.() ?? null,
      }),
    );
    setShowQuickMemoDialog(true);
  };
  const openQuickMemo = useCallback(() => openQuickMemoRef.current(), []);

  // 添付ノートのチップ表示用。永続化される attachedNoteIds は id のみなので、
  // 表示に要るタイトル/isWiki は noteIndex から都度引く（別ファイルに二重管理しない）。
  const standaloneChatAttachedNotesView = useMemo(() => {
    const ids = activeStandaloneChat?.attachedNoteIds ?? [];
    if (ids.length === 0) return [];
    return ids.map((id) => {
      const entry = fm.noteIndex?.notes.find((n) => n.noteId === id);
      return { id, title: entry?.title ?? id, isWiki: entry?.source === "ai" };
    });
  }, [activeStandaloneChat?.attachedNoteIds, fm.noteIndex]);

  // チャットに効かせるスキル（「ナレッジ化時に自動適用する」が ON のもの）のプロンプト。
  // ノート内チャット（NoteEditorInner の skillPrompts）とノートに紐づかないチャットの
  // 両方がここから取る。片方だけに渡すと、同じ質問でもチャットの場所で答え方が変わる。
  const getChatSkillPrompts = useCallback((): string | undefined => {
    const skills = pickActiveSkills(fm.skillMetas, (id) => fm.getCachedDoc(`skill:${id}`), getGenerationLanguage());
    if (skills.length === 0) return undefined;
    return buildSkillPromptSection(skills);
  }, [fm.skillMetas, fm.getCachedDoc]);

  // ノートに紐づかないチャットの送信の中核。会話オブジェクトを明示的に受け取る形にすることで、
  // Composer(Cmd+K) の Ask が新規会話を作った直後（setState の反映を待てない）にも
  // そのまま送信できる。ノート内チャット（handleAiChatSubmit）と同じ組み立て方針を踏襲するが、
  // ノート本文・引用・ブロック ID には依存しない。
  const sendStandaloneChatMessage = useCallback(
    async (
      chat: StandaloneChat,
      text: string,
      rewindIndex?: number,
      scope?: GroundingScope,
      folder?: string,
      // 添える画像の参照。入力欄が送る直前に保存したもの、または編集&再実行・
      // 再生成で元のメッセージから引き継いだもの
      images?: { refs?: ChatImageRef[] },
    ) => {
      // この送信が対象とする会話 id。完了時点でこれと違う会話を見ていたら
      // 画面の state は更新しない（保存はこの id 宛てにそのまま行う）。
      const chatId = chat.id;
      // 渡す範囲: 明示指定（⌘K の Ask・点検の「チャットで聞く」）＞ 会話が覚えている値
      // （チップで選んだ値）＞ 既定の内部参照。このチャットは常に横断検索するので
      // 「ノート内参照」は内部参照に読み替える（toStandaloneChatScope）。
      const effectiveScope = toStandaloneChatScope(scope ?? chat.scope);
      // 探すフォルダ: 明示指定（新しいチャットの入力欄のチップ）＞ 会話が覚えている値。
      // 無ければ従来どおりノートとナレッジ全体を探す
      const effectiveFolder = normalizeFolderScope(folder ?? chat.folder);
      const isStillActive = () => standaloneChatActiveIdRef.current === chatId;
      if (!isAgentConfigured()) {
        setStandaloneChatError({ id: chatId, message: tStatic("settings.aiNotConfigured") });
        return;
      }
      setStandaloneChatError(null);
      const imageRefs = images?.refs;
      const now = new Date().toISOString();
      const userMessage = {
        role: "user" as const,
        content: text,
        timestamp: now,
        ...(imageRefs && imageRefs.length > 0 ? { images: imageRefs } : {}),
      };
      // rewindIndex 指定時（編集&再実行・回答の再生成）は、その位置以降を破棄して
      // 新しい user メッセージを置く（ノート内チャット handleAiChatSubmit と同じ組み立て）。
      const baseMessages = rewindIndex != null ? chat.messages.slice(0, rewindIndex) : chat.messages;
      const { folder: _prevFolder, ...chatWithoutFolder } = chat;
      const chatAfterUser: StandaloneChat = {
        ...chatWithoutFolder,
        messages: [...baseMessages, userMessage],
        // 使った渡す範囲・探すフォルダを会話に残す。次の送信の既定になり、開き直しても
        // チップが同じ値で立つ
        scope: effectiveScope,
        ...(effectiveFolder ? { folder: effectiveFolder } : {}),
        modifiedAt: now,
      };
      // 呼び出し時点でまだ画面に反映されていない会話（Ask 直後）でも、対象がいま
      // 表示中の会話であれば描画を進める。
      if (isStillActive()) setActiveStandaloneChat(chatAfterUser);
      setStandaloneChatLoadingId(chatId);
      // 応答を待たずにここで保存する。鍵切れ・通信失敗で下の try が落ちても、
      // 打った質問だけは残す（応答が返ったらもう一度保存し直す）。
      const provider = getActiveProvider();
      await saveStandaloneChat(provider, chatAfterUser);
      setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
      // finally で「自分が積んだ AbortController か」を判定するために外へ出しておく。
      let ownController: AbortController | undefined;
      try {
        // 添付ノート（⌘K の Ask で添えた引用）の本文をこのターンの質問に同梱する。
        // ノート用チャットと同じ組み立て（resolveAttachedNoteContents）を使う。
        // 画面表示（chatAfterUser.messages）には積まない — 添付はチップで別に見せる。
        // 使い方（help）: 利用者の記録は読まない。添付ノート・横断検索・じっくり調べるを飛ばし、
        // 同梱マニュアルから引いた節だけを渡す（サーバーが使い方の指示を足す）
        const helpMode = isHelpScope(effectiveScope);
        const attachedNoteIds = helpMode ? [] : (chat.attachedNoteIds ?? []);
        let userMessageForModel = text;
        if (attachedNoteIds.length > 0) {
          const attachedNotes = attachedNoteIds.map((id) => {
            const entry = fm.noteIndex?.notes.find((n) => n.noteId === id);
            return { id, title: entry?.title ?? id, isWiki: entry?.source === "ai" };
          });
          const noteContents = await resolveAttachedNoteContents(attachedNotes, {
            noteIndex: fm.noteIndex ?? null,
            captureIndex: capture.captureIndex ?? null,
            provider,
            // 横断検索と同じ読み替え後の範囲で展開する（「ノート内参照」が残った会話で
            // 添付ノートの派生知識だけが落ちないように）
            scope: effectiveScope,
            loadUrlText,
            loadMediaText,
          });
          if (noteContents.length > 0) {
            userMessageForModel = [
              text,
              "",
              "以下はユーザーが明示的に添付したノートの内容です。質問はこの内容に基づいて回答してください:",
              wrapMaterialFrame("attached-notes", noteContents.join("\n")),
            ].join("\n");
          }
        }
        // 横断検索（この機能の核）。失敗しても文脈なしで続行する。
        let wikiContext: string | undefined;
        // 使い方（help）で渡すマニュアルの節
        let helpContext: string | undefined;
        // agentic search（じっくり調べてから答える）の道具にも同じ除外を渡すため、try の外に置く
        const crossExcludeIds = new Set<string>(attachedNoteIds);
        // フォルダを選んでいれば、そのフォルダのノートと派生ナレッジだけを探す
        const onlyIds = collectFolderScopeIds(fm.noteIndex?.notes ?? [], effectiveFolder) ?? undefined;
        if (helpMode) {
          try {
            // 続けて聞かれた「それはどこ？」でも前の問いの話題で引けるよう、直前の質問も足して探す
            const prevQuestion = [...baseMessages].reverse().find((m) => m.role === "user")?.content ?? "";
            const { retrieveManualContext } = await import("./features/app-help");
            const { context } = await retrieveManualContext(
              [text, prevQuestion].filter(Boolean).join("\n"),
              getLocale() === "ja" ? "ja" : "en",
            );
            helpContext = context || undefined;
          } catch {
            // マニュアルが読めなくても続ける（答えは「マニュアルに無い」になる）
          }
        } else {
          try {
            const { retrieveWikiContext } = await import("./features/wiki/retriever");
            wikiContext = (await retrieveWikiContext(text, crossExcludeIds, { onlyIds })) ?? undefined;
          } catch {
            // Retriever 失敗は無視（embedding が無い場合など）
          }
        }
        // AI が読むページ（渡す文脈と、道具が返した結果に出てくるページ）を、チャットの横のグラフへ知らせる
        const readRefsOf = (ctx: string) => refsFromCitedTitles(contextTitles(ctx), getSourceTitleToRefMap());
        let agenticContext = (): string => "";
        let agenticWalked = (): { from: string; to: string }[] => [];
        const publishReading = () =>
          setStandaloneChatReading({
            chatId,
            refs: readRefsOf([wikiContext, agenticContext()].filter(Boolean).join("\n\n")),
            walked: agenticWalked(),
          });
        publishReading();
        const selectedModel = getChatSynthesisModelName();
        const disabledTools = getDisabledTools();
        const skillPrompts = helpMode ? undefined : getChatSkillPrompts();
        // 停止ボタンは画像の組み立て（読めないモデルでは端末内 OCR）の間から効かせる
        const controller = new AbortController();
        ownController = controller;
        standaloneChatAbortRef.current.set(chatId, controller);
        // 画像を添えたメッセージは画像パート付き（読めないモデルには端末内 OCR の文字）にする
        const modelMessages = await buildChatModelMessages([
          ...baseMessages,
          { role: "user", content: userMessageForModel, images: imageRefs },
        ]);
        controller.signal.throwIfAborted();
        const req: AgentRunRequest = {
          message: userMessageForModel,
          messages: modelMessages,
          ...(disabledTools.length > 0 ? { disabled_tools: disabledTools } : {}),
          ...(wikiContext ? { wiki_context: wikiContext } : {}),
          // 使い方ではマニュアルの節を同じ口（wiki_context）で渡す。[#N] の出典処理には載せない
          ...(helpContext ? { wiki_context: helpContext } : {}),
          ...(skillPrompts ? { custom_instructions: skillPrompts } : {}),
          // internal（既定）では forcesWebSearch が false のままなので、従来の送信
          // （grounding_scope: "notes" を渡していたとき）と挙動は変わらない。
          grounding_scope: effectiveScope,
          knowledge_schema: await fm.getKnowledgeSchemaPrompt(),
          language: getGenerationLanguage(),
          options: { max_turns: 5, ...(selectedModel && { model: selectedModel }) },
        };
        // agentic search（じっくり調べてから答える・既定 OFF）: ノートなしチャットは常に横断検索するので、
        // 設定が ON なら AI が自分で検索し直す道具を渡す
        const agentic = !helpMode && isAgenticSearchEnabled()
          ? (await import("./features/ai-assistant/agentic-search")).createAgenticSearchSession({
              initialContext: wikiContext,
              excludeIds: crossExcludeIds,
              onlyIds,
              onStep: (steps) => {
                setAgentProgress(chatId, steps);
                publishReading();
              },
            })
          : null;
        if (agentic) {
          agenticContext = () => agentic.collectedContext();
          agenticWalked = () => agentic.walkedEdges();
        }
        // 書き換えの道具（修正案を回答の下のカードで出す）。使い方の案内（helpMode）では渡さない
        const editProposalModule = await import("./features/ai-assistant/edit-proposal/edit-tools");
        // フォルダで絞った会話では、直せるノートもその範囲に閉じる（検索の道具と同じ柵）
        const editTools = helpMode ? null : editProposalModule.createEditToolSession({ onlyIds });
        const clientTools = editProposalModule.combineClientTools(agentic, editTools);
        const response = await runAgent(
          req,
          controller.signal,
          clientTools.names.length > 0 ? { clientTools } : undefined,
        );
        const editProposals = editTools?.proposals() ?? [];
        const appPanels = toChatAppPanels(response.app_panels);
        let assistantMessage = response.message;
        // 使い方: AI に渡した節の番号（[M1] など）が答えに漏れていたら消す（出典は節へのリンクで示す）
        if (helpMode) {
          const { stripManualMarkers } = await import("./features/app-help");
          assistantMessage = stripManualMarkers(assistantMessage);
        }
        // 引用の正規化は、最初に貼った文脈と道具が返した結果の両方の番号を見る
        const citationContext = [wikiContext, agentic?.collectedContext()].filter(Boolean).join("\n\n");
        if (citationContext) {
          const { normalizeWikiCitations, appendKnowledgeReferenced } = await import(
            "./features/ai-assistant/citation-normalize"
          );
          const { message, sources } = normalizeWikiCitations(assistantMessage, citationContext);
          assistantMessage = appendKnowledgeReferenced(message, sources, tStatic("chat.sources.fromNotes"));
          // AI に使われたページとして記録する（ノート内チャットと同じ。1 回の回答が 1 まとまり）
          void aiUsageRecorder.recordCitations(refsFromCitedTitles(sources, getSourceTitleToRefMap()));
        }
        // web 出典（検索 MCP / Copilot 内蔵 web_search）はノート内チャットと同じ付け方で末尾へ。
        // 末尾の wiki_worthy マーカーを先に落としてから付ける（付けた後だとマーカーが末尾でなくなる）。
        const { appendWebSources, appendMcpErrors, appendToolChanges } = await import("./features/ai-assistant/citation-normalize");
        // 繋がらなかった MCP サーバー・中身が変わった道具も、ノート内チャットと同じく本文末尾に出す
        const cleanMessage = appendToolChanges(
          appendMcpErrors(
            appendWebSources(
              assistantMessage.replace(/\s*<!--\s*wiki_worthy:\s*(?:true|false)\s*-->\s*$/, ""),
              response.web_sources ?? [],
              tStatic("chat.sources.fromWeb"),
            ),
            response.mcp_errors ?? [],
            tStatic("settings.mcp.errorBanner"),
          ),
          response.tool_changes,
          tStatic("toolApproval.changedBanner"),
        );
        // ノートなしのチャットは下書きの届け先が無い。いま見ている会話の回答なら、名前の書き置きのある最後の HTML を自動で動かす目印を付ける
        if (isStillActive()) {
          const freshHtml = lastCustomBlockHtml(cleanMessage);
          if (freshHtml) markFreshHtml(freshHtml);
        }
        const assistantAt = new Date().toISOString();
        const finalChat: StandaloneChat = {
          ...chatAfterUser,
          messages: [
            ...chatAfterUser.messages,
            {
              role: "assistant" as const,
              content: cleanMessage,
              timestamp: assistantAt,
              ...((agentic?.steps().length ?? 0) > 0 ? { toolSteps: agentic!.steps() } : {}),
              // 探したフォルダ（チャットの横のグラフで、答えがそのときの範囲を守ったかを見るため）
              searchFolder: effectiveFolder ?? null,
              // 読んだページ（チャットの横のグラフで、読んだが使わなかったページを別の色で残すため）
              ...(citationContext && readRefsOf(citationContext).length > 0 ? { readRefs: readRefsOf(citationContext) } : {}),
              // 来歴の道具がたどった線（じっくり調べたときだけ）
              ...((agentic?.walkedEdges().length ?? 0) > 0 ? { walkedEdges: agentic!.walkedEdges() } : {}),
              ...(editProposals.length > 0 ? { editProposals } : {}),
              ...(appPanels.length > 0 ? { appPanels } : {}),
            },
          ],
          modifiedAt: assistantAt,
        };
        // 応答を待つあいだに一覧から名前を変えていたら、その題を残す（古い題で上書きしない）。
        const storedTitle = (await loadStandaloneChat(provider, chatId))?.title;
        if (storedTitle && storedTitle !== finalChat.title) finalChat.title = storedTitle;
        // 保存はこの会話宛てにそのまま行う（送った質問と応答は本来の会話に残す）。
        await saveStandaloneChat(provider, finalChat);
        setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
        // 表示中の会話が既に切り替わっていたら、その画面を上書きしない。
        if (isStillActive()) setActiveStandaloneChat(finalChat);
        // 最初のやり取り（最初の質問 + 最初の応答）がそろった直後にだけ、AI に短い題を
        // 付けさせる。応答はもう画面に出ているので、ここでは待たせない（fire-and-forget）。
        // 失敗しても会話は壊さない — 題が無いままでよい（一覧はこれまでどおり最初の
        // 質問を見出しに使う）。
        if (shouldGenerateChatTitle({ existingTitle: chat.title, baseMessageCount: baseMessages.length })) {
          void generateTitle(text)
            .then(async (title) => {
              if (!title) return;
              // 題を待つあいだに利用者が自分で名前を付けていたら、そちらを残す。
              const latest = await loadStandaloneChat(provider, chatId);
              if (latest?.title) return;
              // 保存は必ず元の会話 id 宛て（呼び出し中に別の会話へ切り替わっていてもよい）。
              // 元にするのは保存済みの最新（題を待つあいだに次の送信が済んでいても落とさない）
              const titledChat: StandaloneChat = { ...(latest ?? finalChat), title };
              await saveStandaloneChat(provider, titledChat);
              setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
              // 画面がまだこの会話を開いていれば、開いている内容にも反映する。
              if (isStillActive()) setActiveStandaloneChat(titledChat);
            })
            .catch(() => {
              // 題の生成に失敗しても会話は壊さない。題が無いままでよい。
            });
        }
      } catch (err) {
        if (isAbortError(err)) {
          // ユーザーが Stop した場合は中断。エラー表示しない。
        } else {
          // エラーは会話 id を添えて持つ。表示側で開いている会話と一致する
          // ときだけ出すので、いま別の会話を見ていても後で戻れば表示される。
          setStandaloneChatError({ id: chatId, message: localizeAiError(err) });
        }
      } finally {
        // 待ち状態も会話 id 単位。この送信が今も自分の会話の「待ち」印であれば外す
        // （同じ会話で新しい送信が既に始まっていたら、それを消さない）。
        setStandaloneChatLoadingId((prev) => (prev === chatId ? null : prev));
        // 別の会話の送信が既に新しい AbortController を積んでいるかもしれないので、
        // 自分が積んだものだけを外す。
        if (ownController && standaloneChatAbortRef.current.get(chatId) === ownController) {
          standaloneChatAbortRef.current.delete(chatId);
          clearAgentProgress(chatId);
          // 読んでいる途中の表示は答えの readRefs に移った（失敗・停止なら消える）
          setStandaloneChatReading((prev) => (prev?.chatId === chatId ? null : prev));
        }
      }
    },
    [fm.noteIndex, fm.getKnowledgeSchemaPrompt, capture.captureIndex, getChatSkillPrompts],
  );

  // 通常の入力欄からの送信: いま開いている会話を対象に送る。
  // 一覧からの会話削除。開いている会話を消した場合は「新しいチャット」（選択なし）に戻す。
  // router は本 useCallback より下で宣言されるため依存配列に入れない（handleComposerAsk と同じ理由）。
  const handleDeleteStandaloneChat = useCallback(
    async (id: string) => {
      const provider = getActiveProvider();
      await deleteStandaloneChat(provider, id);
      setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
      if (activeStandaloneChatId === id) {
        clearActiveStandaloneChat();
        router.navigate({ view: "chats" });
      }
    },
    [activeStandaloneChatId, clearActiveStandaloneChat],
  );

  // 一覧からの会話の名前変更。開いている会話なら、画面の会話にも題を入れる
  // （次の送信の保存で古い題に戻さないため）。
  const handleRenameStandaloneChat = useCallback(async (id: string, title: string) => {
    const provider = getActiveProvider();
    const renamed = await renameStandaloneChat(provider, id, title);
    if (!renamed) return;
    setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
    setActiveStandaloneChat((prev) => (prev && prev.id === id ? { ...prev, title: renamed.title } : prev));
  }, []);

  // 編集&再実行・回答の再生成の共通経路。rewindIndex 以降を捨てて text から送り直す
  // （ノート内チャットの handleAiChatSubmit と同じ考え方。会話 id は既存のものを使い回す）。
  const handleStandaloneChatResend = useCallback(
    (text: string, rewindIndex: number) => {
      if (!activeStandaloneChat) return;
      // 送り直す user メッセージに添えていた画像はそのまま引き継ぐ
      const refs = activeStandaloneChat.messages[rewindIndex]?.images;
      void sendStandaloneChatMessage(activeStandaloneChat, text, rewindIndex, undefined, undefined, refs ? { refs } : undefined);
    },
    [activeStandaloneChat, sendStandaloneChatMessage],
  );

  // 分岐: index までのメッセージを引き継いだ新しい会話を作り、一覧に増やしてから
  // そちらへ切り替える（ノート内チャットの forkChatAt は同一ノート内に ScopeChat を
  // 増やすが、standalone chat には ScopeChat の概念が無いので新規会話として保存する）。
  const handleForkStandaloneChat = useCallback(
    async (index: number) => {
      if (!activeStandaloneChat) return;
      const forked: StandaloneChat = {
        ...createStandaloneChat(activeStandaloneChat.attachedNoteIds),
        messages: activeStandaloneChat.messages.slice(0, index + 1),
        // 渡す範囲も引き継ぐ（分岐先で外部参照が内部参照に戻ると気づきにくい）
        scope: activeStandaloneChat.scope,
        ...(activeStandaloneChat.folder ? { folder: activeStandaloneChat.folder } : {}),
      };
      standaloneChatActiveIdRef.current = forked.id;
      setActiveStandaloneChat(forked);
      setActiveStandaloneChatId(forked.id);
      const provider = getActiveProvider();
      await saveStandaloneChat(provider, forked);
      setStandaloneChatSummaries(await loadStandaloneChatIndex(provider));
    },
    [activeStandaloneChat],
  );

  // 分岐元の会話が保存済み全文を必要としないよう、ノート内チャットの
  // onCreateAnswerNote（12964 行付近）と同じ組み立てで「回答」ページを作る。
  const handleCreateAnswerNoteForStandaloneChat = useCallback(
    async (doc: GraphiumDocument) => {
      const newId = await fm.handleCreateWikiFile(doc, {
        activityType: "wiki_ingest",
        sources: doc.wikiMeta?.derivedFromNotes ?? [],
      });
      embedWikiSections(newId, doc).catch(() => {});
      wikiLog.append("ingest", [newId], `answer: "${doc.title}"`).catch(() => {});
      return newId;
    },
    [fm.handleCreateWikiFile],
  );

  // ナレッジに残す: ノート内チャットの handleSaveChatAsAnswer と同じ組み立て
  // （ノートエディタに依存しない部分をそのまま使い回す。noteIndex と保存経路だけが要る）。
  const handleSaveStandaloneChatAsAnswer = useCallback(
    async (question: string, answer: string): Promise<string | null> => {
      if (!aiUiEnabled) return null;
      const cleaned = cleanSuggestionText(answer);
      if (!cleaned.trim()) return null;
      const titleToRef = getSourceTitleToRefMap();
      const { markdown, sources } = convertCitationsToSourceRefs(cleaned, titleToRef);
      // ノート内チャットの handleSaveChatAsAnswer と同じ書き起こし（タイトルも含む）。
      // 失敗時は markdown（元の回答文字列）・deriveSuggestionTitle(question) をそのまま
      // 使う（保存自体は失敗させない）。
      const conversation = extractPrecedingConversation(activeStandaloneChat?.messages ?? [], answer);
      const rewritten = await rewriteAnswerFromConversation(
        question,
        markdown,
        conversation,
        sources,
        getGenerationLanguage(),
        getChatSynthesisModelName() || undefined,
      );
      const answerTitle = rewritten?.title || deriveSuggestionTitle(question);
      const doc = buildSourceBackedWikiDocument(
        "answer",
        answerTitle,
        rewritten?.body ?? markdown,
        sources,
        getChatSynthesisModelName(),
        buildNoteIndex(fm.noteIndex),
        getGenerationLanguage(),
      );
      return handleCreateAnswerNoteForStandaloneChat(doc);
    },
    [aiUiEnabled, fm.noteIndex, handleCreateAnswerNoteForStandaloneChat, activeStandaloneChat?.messages],
  );

  // 送信中断: いま開いている会話の送信だけを中断する（chatRunManager は使わない。
  // 上の standaloneChatAbortRef 宣言のコメント参照）。開いている会話が待っていな
  // ければ何もしない（他会話の待ちを誤って止めないため）。
  const handleStandaloneChatStop = useCallback(() => {
    if (!activeStandaloneChatId) return;
    standaloneChatAbortRef.current.get(activeStandaloneChatId)?.abort();
  }, [activeStandaloneChatId]);

  // 一覧 / アセットピークの保存後フック: キャッシュ / インデックス更新に加え、
  // タイトルが変わっていたら @メンションのラベルを参照元ノートへ伝播する。
  // これらのビューではメインエディタは非マウントなので、直前まで開いていたノート
  // （activeFileId）もファイル書き換えで安全に追従できる（skip 指定なし。
  // fm 側が activeDoc も更新するため、エディタ復帰時も旧ラベルに巻き戻らない）。
  const handleListPeekSaved = useCallback(
    (id: string, savedDoc: GraphiumDocument) => {
      // skill はインデックス非掲載で @メンション候補に出ない = 参照が存在しないため
      // 伝播不要。wiki はリンクレコード上 raw id で参照されるのでプレフィックスを剥がす。
      const isSkill = id.startsWith("skill:");
      const rawId = id.replace(/^(wiki|skill):/, "");
      // 旧タイトルは reindex 前のキャッシュ / インデックスから取る
      const prevTitle = isSkill
        ? undefined
        : fm.getCachedDoc?.(id)?.title ??
          fm.noteIndex?.notes.find((n) => n.noteId === rawId)?.title;
      fm.reindexNoteFromDoc(id, savedDoc);
      const renamedFrom = isSkill ? null : resolveRenameSourceTitle(rawId, prevTitle, savedDoc.title);
      if (renamedFrom) void fm.propagateMentionRename(id, renamedFrom, savedDoc.title);
    },
    [fm.getCachedDoc, fm.noteIndex, fm.reindexNoteFromDoc, fm.propagateMentionRename],
  );
  // ── チャット run 完了のディスパッチ（アプリレベル常駐） ──
  // ノート切替に耐えるチャット実行（chat-run-manager）の完了を受け、元ノートが
  // 開かれていればライブ store へ、閉じられていればファイルの doc.chats へ書き戻す。
  // ingest（ingestQueueRef）と同じく NoteApp 常駐なので、NoteEditor の remount に
  // 影響されない。
  const fmGetCachedDocStable = fm.getCachedDoc;
  const fmReindexNoteFromDocStable = fm.reindexNoteFromDoc;
  // 同一ノート宛の書き戻しを直列化するチェーン。並行 settle した 2 つの run が
  // 同じ doc を読み合うと、後着の save が先行の chat を含まない chats で上書きする
  // （load→save の交錯）ため、ノート単位で順番に処理する（queueSaveIndex と同じ方式）
  const chatWritebackChainsRef = useRef(new Map<string, Promise<void>>());
  // 書き戻しの一時失敗（オフライン等）のリトライ回数
  const chatWritebackAttemptsRef = useRef(new Map<string, number>());
  useEffect(() => {
    const dispatch = async (run: ChatRunState) => {
      if (run.status === "running") return;
      // 1) 元ノートがメインエディタで開かれている → ライブ store へ反映する。
      //    エディタの store が chats の正であり、ファイル直書きは次のオートセーブ
      //    （buildDocument が store から全量再構成）で巻き戻るため
      //    （propagateMentionRename の skipNoteIds と同じ理由）。
      //    未採番（noteId null）の run は noteId では照合できないため、開始した
      //    エディタインスタンスの所有権（ownsRun）で判定する。ライブ反映後の
      //    markDirty → オートセーブが新規ファイルを作成し、応答も一緒に保存される
      const apply = chatRunApplyRef.current;
      if (apply && (run.noteId ? apply.noteId === run.noteId : apply.ownsRun(run.runId))) {
        if (!chatRunManager.claim(run.runId)) return;
        if (run.status === "done") apply.applyResult(run);
        else if (run.status === "aborted") apply.applyAborted(run);
        else apply.applyError(run);
        chatRunManager.consume(run.runId);
        return;
      }
      // 2) 未採番の新規ノートのまま閉じられた run は書き戻し先が無い（極小ケース）。
      //    エラー run も含めて破棄する（残すと復元経路が無く manager に漏れ続ける）
      if (!run.noteId) {
        console.warn("[chat-run] 書き戻し先ノートが未採番のため応答を破棄:", run.runId);
        chatRunManager.consume(run.runId);
        return;
      }
      // 3) エラー・中断はファイルに書き戻さない（エラーを保存しない現行仕様に合わせる）。
      //    アクティブノートで止めた場合は case 1 の applyAborted が markDirty 経由で
      //    保存する。切替後に止めた稀ケースはここへ来るが、破棄で許容する。
      if (run.status === "error" || run.status === "aborted") return;
      // 4) 対象ノートが一覧・アセットビューのサイドピークで開かれている間は保留する。
      //    ピークの doSave（docRef spread）と書き戻しの load→save が交錯すると、
      //    直前のピーク保存の本文が巻き戻るため。ピークが閉じたら effect 再実行
      //    （deps の peek state 変化）の取りこぼし回収で書き戻される
      if (run.noteId === listSidePeekNoteId || run.noteId === assetSidePeekNoteId) return;
      // 5) ファイルへ書き戻す。実行中のユーザー編集を巻き戻さないよう、最新 doc を
      //    読み直して chats だけ upsert する（buildDocument は経由しない）
      if (!chatRunManager.claim(run.runId)) return;
      const noteId = run.noteId;
      const chain = chatWritebackChainsRef.current.get(noteId) ?? Promise.resolve();
      const task = chain.then(async () => {
        // ピークが閉じた直後の回収では、ピークがアンマウント時に書き出した本文がまだ
        // 書き込み中のことがある。書き終わってから読む（先に読むと古い本文に応答を足して
        // 書いてピークの編集を巻き戻すか、後から着いたピークの保存が応答を消す）
        await pendingPeekSave(noteId);
        const baseDoc = await loadNoteDocByFullKey(noteId, fmGetCachedDocStable);
        if (!baseDoc) {
          throw new Error(`書き戻し先ノートが読み込めませんでした: ${noteId}`);
        }
        const existing = baseDoc.chats?.find((c) => c.id === run.chatId) ?? null;
        const chat = buildRunScopeChat(run, existing);
        const nextDoc: GraphiumDocument = {
          ...baseDoc,
          chats: upsertChat(baseDoc.chats ?? [], chat),
          // modifiedAt を必ず進める（doc キャッシュ採用判定・index の stale 判定が
          // modifiedAt 依存のため。bump 漏れは「古い doc」と判定され巻き戻る）
          modifiedAt: new Date().toISOString(),
        };
        await saveNoteDoc({
          noteId,
          doc: nextDoc,
          // 保存成功時のみ doc キャッシュ・インデックスを最新化（#514 の不変条件）。
          // キャッシュ更新が無いと、次に開いたとき stale キャッシュから復元され、
          // そこからのオートセーブでディスク側の応答も巻き戻る
          onSaved: (id, savedDoc) => fmReindexNoteFromDocStable(id, savedDoc),
        });
        // 書き戻し中（load→save の間）にユーザーが元ノートを開き直していた場合、
        // マウント時の復元は書き戻し前の doc を読んでいるため、ライブ store の
        // チャット一覧にも反映して取りこぼしを防ぐ
        const applyAfter = chatRunApplyRef.current;
        if (applyAfter && applyAfter.noteId === noteId) {
          applyAfter.refreshChats(nextDoc);
        }
      });
      // チェーンは失敗しても後続を止めない（リトライは run 単位で管理する）
      chatWritebackChainsRef.current.set(noteId, task.catch(() => {}));
      try {
        await task;
        chatWritebackAttemptsRef.current.delete(run.runId);
        chatRunManager.consume(run.runId);
      } catch (err) {
        // 一時失敗（オフライン・プロバイダ不調等）の可能性があるため即破棄しない。
        // claim を返上し、次のディスパッチ機会（新たな settle / effect 再購読）で
        // 再試行する。3 回失敗したら諦めて破棄する（無限リトライ防止）
        const attempts = (chatWritebackAttemptsRef.current.get(run.runId) ?? 0) + 1;
        chatWritebackAttemptsRef.current.set(run.runId, attempts);
        if (attempts >= 3) {
          console.error("[chat-run] チャット応答の書き戻しに 3 回失敗したため破棄:", err);
          chatWritebackAttemptsRef.current.delete(run.runId);
          chatRunManager.consume(run.runId);
        } else {
          console.warn(`[chat-run] チャット応答の書き戻しに失敗（${attempts} 回目）:`, err);
          chatRunManager.unclaim(run.runId);
        }
      }
    };
    const unsubscribe = chatRunManager.subscribe((run) => void dispatch(run));
    // 購読開始前に完了していた run・保留していた run を回収する（取りこぼし防止）
    for (const run of chatRunManager.getSettledRuns()) void dispatch(run);
    return unsubscribe;
  }, [fmGetCachedDocStable, fmReindexNoteFromDocStable, listSidePeekNoteId, assetSidePeekNoteId]);
  // メインコンテンツ領域に排他表示される「オーバーレイ／リストビュー」を一括で畳む。
  // これらは note-app レベルの巨大な ternary（showGlobalGraph → activeAssetType →
  // activeLabel → showNoteList → showMemos → showRecords → showMobile → activeWikiView → activeWikiKind →
  // sharedEntryViewId → showSharedLibrary → showTrash → showSkillList → 本文エディタ）で本文より
  // 優先表示される。ビュー切替・SidePeek 最大化など「本文へ遷移する経路」は
  // これらを **全て** 畳まないと、別のビューが残って表示される（例: スキル一覧を
  // 開いた後にノートを最大化するとスキル一覧が出続けるバグ）。
  // 各ハンドラが個別に N-1 個クリアする方式は、ビューを 1 つ足すたびに消し忘れ、
  // 同種のバグを再発させてきた。ここに集約し「畳んでから自分のフラグだけ立てる」に統一する。
  // 素材ギャラリー（AssetGalleryView）の「詳細ピーク／Full view」は上のフラグでは畳めない
  // — コンポーネント内部の state だからだ。activeAssetType を同じ値で押し直すと
  // 再マウントもされないため、closeAllViews からこのカウンタを上げて畳むよう伝える。
  const [assetViewResetSeq, setAssetViewResetSeq] = useState(0);
  const closeAllViews = useCallback(() => {
    fm.setShowNoteList(false);
    fm.setActiveAssetType(null);
    fm.setActiveLabel(null);
    fm.setShowProcessGallery(false);
    fm.setActiveWikiKind(null);
    setShowMemos(false);
    setShowRecords(false);
    setShowMobile(false);
    setShowTrash(false);
    setShowSharedLibrary(false);
    // 共有の全画面も同じ排他グループ。ここに入れ忘れると、別ビューへ移っても
    // 共有ノートが本文より優先表示されたまま残る（他のビューで繰り返した消し忘れ）
    setSharedEntryViewId(null);
    // テンプレートの編集画面も同じ排他グループ（閉じるとエディタが外れ、未保存分を書き出す）
    setTemplateEdit(null);
    setTemplateView(null);
    setShowGlobalGraph(false);
    setShowSkillList(false);
    setShowTemplateList(false);
    setShowCustomBlockShelf(false);
    setShowChatList(false);
    standaloneChatActiveIdRef.current = null;
    setActiveStandaloneChatId(null);
    setActiveWikiView(null);
    // 素材を Full view で開いたままサイドバーの同じ素材カテゴリを押すと
    // 「一覧に戻れない（押しても無反応）」になるのを防ぐ。
    setAssetViewResetSeq((n) => n + 1);
  }, [fm]);

  // Composer(Cmd+K) の Ask は常にグローバル: ノートを開いていても、そのノートのチャット
  // （右パネル。「このノートについて聞く・本文へ挿入する」担当）ではなく、ノートに紐づかない
  // チャットの新しい会話を始める。開いていたノートがあれば、その 1 件だけを引用として
  // 添える（何も開いていなければ何も添えない）。
  const handleComposerAsk = useCallback(
    async (prompt: string, scope?: GroundingScope) => {
      if (!ensureAgentConfigured()) return;
      const openNoteId = fm.activeFileId?.replace(/^wiki:/, "").replace(/^skill:/, "");
      const attachedNoteIds = openNoteId && fm.activeDoc ? [openNoteId] : undefined;
      // 先に他の全画面ビューを畳む。本文領域は排他の三項で出し分けているので、
      // 一覧やギャラリーを開いたまま showChatList を立てても、そちらが優先されて
      // 画面が変わらない（会話だけ裏でできる）。closeAllViews は showChatList と
      // activeStandaloneChatId も戻すので、会話を作るより前に呼ぶ。
      closeAllViews();
      const chat = handleNewStandaloneChat(attachedNoteIds);
      setShowChatList(true);
      setSidebarOpen(false);
      router.navigate({ view: "chat", chatId: chat.id });
      // Composer で選んだ grounding スコープ（外部参照など）を最初の送信に渡す。
      // 渡さないと既定（ノート内参照）になり、外部参照を選んでも Web を引かない。
      await sendStandaloneChatMessage(chat, prompt, undefined, scope);
    },
    // router は本 useCallback より下（8523 行）で宣言されるため、依存配列に入れると
    // TDZ で ReferenceError になる。router.navigate 自体は内部で useCallback([]) の
    // 安定した関数なので、古い router オブジェクト経由でも問題なく呼べる
    [fm.activeFileId, fm.activeDoc, closeAllViews, handleNewStandaloneChat, sendStandaloneChatMessage],
  );

  // チャット一覧の先頭の入力欄から新しい会話を始める。⌘K の Ask と同じ経路だが、
  // 一覧はノートを開いていない場所なので引用は添えない。渡す範囲は入力欄のチップの値。
  const handleStartStandaloneChat = useCallback(
    async (text: string, scope: GroundingScope, folder?: string, images?: ChatImageRef[]) => {
      if (!ensureAgentConfigured()) return;
      const chat = handleNewStandaloneChat();
      router.navigate({ view: "chat", chatId: chat.id });
      await sendStandaloneChatMessage(chat, text, undefined, scope, folder, images ? { refs: images } : undefined);
    },
    [handleNewStandaloneChat, sendStandaloneChatMessage],
  );

  // 会話一覧はサイドバーのチャットのタブにあるので、ノートなど別の画面を開いたまま押されることがある。
  // router.navigate は URL を書き換えるだけで画面の state は動かさないため、ここでチャット画面を立てる。
  // 他の全画面ビューが残っていると本文の三項でそちらが優先されるので先に畳む。closeAllViews は
  // 選択中の会話 id も戻すので、会話を選ぶ・外すより前に呼ぶ
  const showStandaloneChatView = useCallback(() => {
    if (showChatList) return;
    closeAllViews();
    setShowChatList(true);
  }, [showChatList, closeAllViews]);

  // 子ナビの行クリック: チャット画面を開き、state 更新（会話読み込み）と URL 反映（#chats/<id>）を両方行う。
  const handleOpenStandaloneChatFromNav = useCallback(
    (id: string) => {
      showStandaloneChatView();
      void handleSelectStandaloneChat(id);
      router.navigate({ view: "chat", chatId: id });
    },
    [showStandaloneChatView, handleSelectStandaloneChat],
  );

  // 子ナビの「+ 新しいチャット」: チャット画面を開き、選択を外して #chats に戻る（会話は最初の送信で作る）。
  const handleNewStandaloneChatFromNav = useCallback(() => {
    showStandaloneChatView();
    clearActiveStandaloneChat();
    router.navigate({ view: "chats" });
  }, [showStandaloneChatView, clearActiveStandaloneChat]);

  // 左ナビの「使い方を聞く」: 渡す範囲が「使い方」の新しいチャットを開く。AI が未設定なら答えられないので、
  // 公開マニュアルをブラウザで開く（聞けなくても、調べる先には届く）
  const [standaloneDraftScopeRequest, setStandaloneDraftScopeRequest] = useState<{ scope: GroundingScope; nonce: number }>();
  const handleAskHowTo = useCallback(() => {
    if (!isAgentConfigured()) {
      void openExternalUrl(manualHomeUrl(getLocale()));
      return;
    }
    handleNewStandaloneChatFromNav();
    setStandaloneDraftScopeRequest({ scope: "help", nonce: Date.now() });
  }, [handleNewStandaloneChatFromNav]);
  // デスクトップ版の Help メニュー（使い方を聞く・マニュアルを開く）
  useEffect(() => onMenuAction("ask-how-to", handleAskHowTo), [handleAskHowTo]);
  useEffect(() => onMenuAction("open-manual", () => void openExternalUrl(manualHomeUrl(getLocale()))), []);
  // Help → Send Feedback: 押したときだけ、版と OS を入れたフォームをブラウザで開く（アプリは何も送らない）
  useEffect(
    () => onMenuAction("send-feedback", () => void import("./features/app-help/feedback-url").then((m) => m.openFeedbackForm())),
    [],
  );

  // チャット画面の入力欄からの送信。会話を開いていればそこへ、「新しいチャット」
  // （選択なし）なら会話を作ってから送る。渡す範囲は画面側のチップの値。
  const handleWorkspaceSend = useCallback(
    (text: string, scope: GroundingScope, folder: string | undefined, images?: ChatImageRef[]) => {
      // 開いている会話のフォルダは会話側（activeStandaloneChat.folder）が持っているので、
      // 明示で渡すのは新しいチャット（入力欄のチップで選んだ値）のときだけ
      if (activeStandaloneChat) {
        void sendStandaloneChatMessage(activeStandaloneChat, text, undefined, scope, undefined, images ? { refs: images } : undefined);
      } else void handleStartStandaloneChat(text, scope, folder, images);
    },
    [activeStandaloneChat, sendStandaloneChatMessage, handleStartStandaloneChat],
  );

  const handleComposerSubmit = useCallback(
    async (submission: ComposerSubmission) => {
      setComposerPrompt("");
      composer.closeComposer();
      // verb（動詞メニュー）が付いていない素の Ask だけがグローバル（ノートに紐づかない
      // チャット）へ流れる。verb 付きは「このノートで引用した知見・洞察」前提の文面な
      // ので、従来どおり composerSubmitRef 経由でノート内チャットへ流す（下へ続く）。
      if (submission.mode === "ask" && !submission.verb) {
        // composerSubmitRef（ノート内チャット向け）には委ねない。ノートが開いていない
        // 画面から開いても Ask は成立する。
        await handleComposerAsk(submission.prompt, submission.scope);
        return;
      }
      const handler = composerSubmitRef.current;
      if (!handler) {
        console.info("[Composer] no active note — submit ignored:", submission);
        return;
      }
      try {
        await handler(submission);
      } catch (err) {
        console.error("[Composer] submit handler threw:", err);
      }
    },
    [composer, handleComposerAsk],
  );
  // 手順を書いたノートの件数。プロセス一覧の入口を出すかの判定に使う。
  // 投影キャッシュがあればそれが正（一覧の件数と一致する）。まだ一度も投影して
  // いないときだけ note-index の steps から見積もる — 入口を出す判断には足りる。
  // 見積もりは題のない step を数え落とすので、一覧を開くと数が少し動くことがある。
  const processNoteCount = useMemo(
    () =>
      fm.processIndex
        ? fm.processIndex.processes.length
        : (fm.noteIndex?.notes ?? []).filter(
            (n) => n.source !== "ai" && !n.deletedAt && !n.archivedAt && (n.steps?.length ?? 0) > 0,
          ).length,
    [fm.processIndex, fm.noteIndex],
  );
  // 通常ノート ID → 派生 wiki エントリ配列の逆引きマップ（Knowledge 化済み判定用）
  const appKnowledgeMap = useMemo(() => buildKnowledgeMap(fm.noteIndex ?? null), [fm.noteIndex]);
  // 全ノードグラフ用データ。開いている間だけ index から構築する（閉じている間は空）。
  // ノートに紐づかないチャットの横にグラフを並べているときも同じデータを使う
  const wantGlobalGraphData = showGlobalGraph || (showChatList && chatGraphVisible);
  // 知見 → トピックの参照線に使う topicIds の写し（索引には無い）。wikiMetas は保存のたびに
  // 作り直されるので、topicIds の中身が変わったときだけ別の Map にする（一括で結ぶ処理が
  // 知見を 1 件ずつ保存しても、topicIds 以外の変化でグラフを組み直さない）
  const claimTopicCacheRef = useRef<{ sig: string; map: Map<string, { kind: "claim"; topicIds: string[] }> } | null>(null);
  const claimTopicMetas = useMemo(() => {
    if (!wantGlobalGraphData) return null;
    const map = new Map<string, { kind: "claim"; topicIds: string[] }>();
    const parts: string[] = [];
    for (const [id, meta] of fm.wikiMetas) {
      if (meta.kind !== "claim" || !meta.topicIds?.length) continue;
      map.set(id, { kind: "claim", topicIds: meta.topicIds });
      parts.push(`${id}:${meta.topicIds.join(",")}`);
    }
    const sig = parts.join("|");
    if (claimTopicCacheRef.current?.sig === sig) return claimTopicCacheRef.current.map;
    claimTopicCacheRef.current = { sig, map };
    return map;
  }, [wantGlobalGraphData, fm.wikiMetas]);
  const globalGraphBase = useMemo(
    () =>
      wantGlobalGraphData && fm.noteIndex
        ? buildGlobalGraph(fm.noteIndex, fm.mediaIndex ?? null, claimTopicMetas, hiddenKinds)
        : { nodes: [], edges: [] },
    [wantGlobalGraphData, fm.noteIndex, fm.mediaIndex, claimTopicMetas, hiddenKinds],
  );
  // メモのノードの題を本文の先頭 1 行にする（graph-builder は索引しか持たず "Memo" で組む）。
  // captureIndex はメモを書くたびに替わるので、グラフに出ているメモの題が変わったときだけ
  // 組み直す（全体グラフの並べ直しを避ける）
  const memoTitleSig = useMemo(
    () => memoTitleSignature(globalGraphBase, capture.captureIndex),
    [globalGraphBase, capture.captureIndex],
  );
  const captureIndexForTitlesRef = useRef(capture.captureIndex);
  captureIndexForTitlesRef.current = capture.captureIndex;
  const globalGraphData = useMemo(
    () => applyMemoTitles(globalGraphBase, captureIndexForTitlesRef.current),
    // memoTitleSig は題が変わったことの合図（中身は ref から読む）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globalGraphBase, memoTitleSig],
  );
  // チャットの横のグラフで「AI が探せる範囲」を印すためのページの集合（探すフォルダごと）。
  // 横断検索に渡す onlyIds と同じ関数で作るので、表示と実際の絞り込みがずれない。
  // フォルダとノート一覧が同じなら同じ Set を返す（グラフ側の印し直しを避ける）
  const chatGraphScopeCacheRef = useRef<{ notes: unknown; byFolder: Map<string, Set<string> | null> } | null>(null);
  const chatGraphScopeIds = (folder: string | undefined): Set<string> | null => {
    const notes = fm.noteIndex?.notes;
    let cache = chatGraphScopeCacheRef.current;
    if (cache?.notes !== notes || !cache) {
      cache = { notes, byFolder: new Map() };
      chatGraphScopeCacheRef.current = cache;
    }
    const byFolder = cache.byFolder;
    const key = folder ?? "";
    if (!byFolder.has(key)) byFolder.set(key, collectFolderScopeIds(notes ?? [], folder));
    return byFolder.get(key) ?? null;
  };
  // 来歴パネルの対象が消えたら（ゴミ箱・アーカイブで全体グラフから外れた）外す。
  // 古い対象のままパネルとピークの位置が戻ってくるのを防ぐ
  useEffect(() => {
    if (!graphSelectedId) return;
    if (!globalGraphData.nodes.some((n) => n.id === graphSelectedId)) {
      setGraphSelectedId(null);
    }
  }, [graphSelectedId, globalGraphData]);
  // ノートを開いたら（activeFileId が変わったら）全体グラフは畳む。
  // SidePeek の「開く」/サイドバーの最近ノード/新規作成など、ノートを開くあらゆる経路を
  // 1 箇所でカバーする（各ハンドラに個別の setShowGlobalGraph(false) を撒かずに済む）。
  const prevActiveFileIdRef = useRef(fm.activeFileId);
  useEffect(() => {
    if (fm.activeFileId !== prevActiveFileIdRef.current) {
      prevActiveFileIdRef.current = fm.activeFileId;
      setShowGlobalGraph(false);
    }
  }, [fm.activeFileId]);

  // 出典照合（Source check, v1.1）— 実行・保存の共通フック（2-d）。
  // WikiBanner（単発）/ WikiLintView（バッチ）の両方がこれを使う。
  const sourceCheck = useSourceCheck({
    noteIndex: fm.noteIndex,
    rawNoteIndex: fm.rawNoteIndex,
    mediaIndex: fm.mediaIndex,
    captureIndex: capture.captureIndex ?? null,
    wikiFiles: visibleWikiFiles,
    wikiMetas: fm.wikiMetas,
    getCachedDoc: fm.getCachedDoc,
    loadDoc: fm.loadDoc,
    saveWikiFile: fm.handleSaveWikiFile,
    activeFileId: fm.activeFileId,
    reopenActiveWikiFile: (wikiId) => fm.handleOpenWikiFile(wikiId),
  });
  // 現在開いているドキュメントの stale 判定（照合後に本文が変わったか）。
  const activeDocSourceCheckStale = useSourceCheckStale(fm.activeDoc);

  // 世界モデル照合 共通ハンドラ（Phase 2 / PR 2A）。
  // 照合発火はすべて **ユーザー起動**（バナー単発 / 一覧 bulk）に統一する。
  // 開くたびの自動発火はしない（kickoff §4 + PR 2A 方針 §4: 頼んでいない判定の押し付けを避ける）。
  // PR 2B で LLM fallback / KB-as-cache を入れる際は trigger の意味が増えるが、
  // 現状は 2 つだけ。
  const handleWorldCheckWiki = useCallback(
    async (
      wikiId: string,
      trigger: "manual" | "bulk" | "background" = "manual",
    ): Promise<void> => {
      const cached = fm.getCachedDoc(`wiki:${wikiId}`);
      const doc = cached ?? (await fm.loadDoc(`wiki:${wikiId}`));
      if (!doc?.wikiMeta) return;
      // Summary / Topic は対象外（PR 2A §1 の主張系: claim/atom/synthesis 用。
      // topic は複数知見を束ねた本文で単一の主張ではないため世界照合の対象にしない）
      if (doc.wikiMeta.kind === "summary" || doc.wikiMeta.kind === "topic") return;
      if (worldCheckingWikiId === wikiId) return;
      // 自動（background）は未照合だけを対象にする — 既に checkedAt があれば再照合しない
      const silent = trigger === "background";
      if (silent && doc.wikiMeta.grounding?.validity?.checkedAt) return;
      const wikiTitle = doc.title ?? wikiId;
      const toastId = `wgrd:${wikiId}`;
      setWorldCheckingWikiId(wikiId);
      // 自動照合はトースト通知を出さない（背景で静かに走る）
      if (!silent) {
        setIngestToast((prev) => ({
          items: [
            ...(prev?.items ?? []),
            {
              id: toastId,
              status: "generating" as const,
              noteTitle: `Checking "${wikiTitle}" against world KB`,
              detail: "KB → model (cached on hit)",
            },
          ],
        }));
      }
      try {
        const claimText = `${doc.title}\n\n${extractPlainTextFromDoc(doc)}`;
        const validity = await checkValidity(doc.wikiMeta, claimText, {
          // LLM 判定時の rationale を現在のロケールで書かせる
          language: getGenerationLanguage(),
        });
        // activityType 無しで保存 — document-provenance に phantom revision を作らない（PR 2A 方針 §2）。
        // ほかの保存の最中で断られたら待ってやり直し、最新の文書に判定だけを付ける
        //（LLM を待つあいだのエディタの保存を巻き戻さない）。書けなければ例外で下の catch へ
        await saveWorldValidity(wikiId, () => validity, {
          getCachedDoc: fm.getCachedDoc,
          loadDoc: fm.loadDoc,
          saveWikiFile: fm.handleSaveWikiFile,
        });
        // activeDoc は handleSaveWikiFile では更新されないので、現在開いているノートなら再同期する
        if (fm.activeFileId === `wiki:${wikiId}`) {
          fm.handleOpenWikiFile(wikiId);
        }
        // checkedBy で「KB ヒット」「LLM 判定」「engine 無し / API エラー」を出し分ける（PR 2B）
        const checkedBy = validity?.checkedBy ?? "distilled-kb@v1";
        const isKbHit = checkedBy === "distilled-kb@v1";
        const isNoEngine = checkedBy === "no-engine";
        const isEngineError = checkedBy === "engine-error";
        let resultMsg: string;
        if (isNoEngine) {
          // モデル未登録 + KB miss — Settings でモデルを設定するよう促す
          resultMsg = "KB miss, no model registered (Settings → AI)";
        } else if (isEngineError) {
          // モデルは登録されているが API 呼び出しが失敗した
          const reason = validity?.rationale ?? "unknown error";
          resultMsg = `KB miss, model call failed: ${reason}`;
        } else if (validity?.verdict) {
          const sourcePart = isKbHit ? "from KB" : `judged by ${checkedBy}`;
          resultMsg = `verdict: ${validity.verdict} (${sourcePart})`;
        } else if (isKbHit) {
          resultMsg = "KB checked, no match";
        } else {
          // LLM が verdict: null を返した（out of domain と言った）
          resultMsg = `${checkedBy} returned: out of domain`;
        }
        if (!silent) {
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId
                ? { ...i, status: "success" as const, detail: undefined, result: resultMsg }
                : i
            ),
          }));
        } else {
          void resultMsg;
        }
      } catch (err) {
        console.error("[world-grounding] check failed:", err);
        const msg = localizeAiError(err);
        if (!silent) {
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId
                ? { ...i, status: "error" as const, detail: undefined, result: msg }
                : i
            ),
          }));
        } else {
          // background 経路はハード失敗を呼び出し元（自動 grounding hook）に伝える。
          // checkedAt が付かない例外なので、再 pick によるホットループを防ぐため failed に積ませる。
          throw err;
        }
      } finally {
        setWorldCheckingWikiId((cur) => (cur === wikiId ? null : cur));
      }
    },
    [fm, worldCheckingWikiId],
  );

  // ノートに焼き付いた照合結果（verdict / 出典 URL）をクリアする。
  // 間違った判定や幻覚 URL が残ったとき、再 Check を待たずに消せる導線。
  // KB キャッシュ（設定 → 世界照合）とは別レイヤで、ここはノート側 WikiMeta に
  // 保存された validity を消す。
  // ただし validity を完全に undefined にすると「未照合」に戻り、自動照合が ON だと
  // すぐ付け直されてしまう。「手動で消した＝自動で付け直してほしくない」という意思を
  // 尊重するため、`{ dismissed: true }` を残して自動照合の対象から外す。
  // （手動「世界照合」で再照合すれば新しい validity に置き換わる）
  const handleClearWorldValidity = useCallback(
    async (wikiId: string): Promise<void> => {
      const cached = fm.getCachedDoc(`wiki:${wikiId}`);
      const doc = cached ?? (await fm.loadDoc(`wiki:${wikiId}`));
      if (!doc?.wikiMeta?.grounding?.validity) return;
      // 既に dismissed だけの状態なら何もしない（無駄な保存を避ける）
      const v = doc.wikiMeta.grounding.validity;
      if (v.dismissed && !v.verdict && !v.checkedAt) return;
      // 照合と同じく activityType 無しで保存（phantom revision を作らない）。断られたら待ってやり直す
      const saved = await saveWorldValidity(
        wikiId,
        (meta) => {
          const cur = meta.grounding?.validity;
          if (!cur || (cur.dismissed && !cur.verdict && !cur.checkedAt)) return null;
          return { dismissed: true };
        },
        { getCachedDoc: fm.getCachedDoc, loadDoc: fm.loadDoc, saveWikiFile: fm.handleSaveWikiFile },
      );
      if (saved && fm.activeFileId === `wiki:${wikiId}`) {
        fm.handleOpenWikiFile(wikiId);
      }
    },
    [fm],
  );

  // 自動 world-grounding（opt-in / 既定 OFF）。設定 ON のとき、洞察・知見が追加された
  // タイミング（wikiMetas の変化）に反応して未照合を 1 件ずつ照合する（直列 + デバウンス）。
  useAutoGrounding({
    enabled: (featureFlags.worldGrounding ?? true) && (experimentalFlags.autoGrounding ?? false),
    wikiMetas: fm.wikiMetas,
    busy: worldCheckingWikiId !== null,
    groundOne: (wikiId) => handleWorldCheckWiki(wikiId, "background"),
  });

  // 自動出典照合（opt-in / 既定 OFF）。設定 ON のとき、まだ出典照合していない知見・
  // トピックを background で 1 件ずつ照合する（直列 + デバウンス）。runOne は手動の
  // 1 件照合・一括照合と同じ排他ガードを共有するので、busy はそれらも含めて見る。
  useAutoSourceCheck({
    enabled: aiUiEnabled && (experimentalFlags.autoSourceCheck ?? false),
    wikiMetas: fm.wikiMetas,
    busy: sourceCheck.runningDocId !== null || sourceCheck.batchRunning,
    checkOne: async (wikiId) => { await sourceCheck.runOne(wikiId); },
  });

  // Phase 4 (PR-B7): PROV-JSON-LD エクスポートに含める Wiki Knowledge Layer の
  // 意味的な型（atomType / synthesisMode / procedureContext / ...）を組み立てる。
  //
  // スコープ: エクスポートは「開いているノート単位」の操作なので、Knowledge も
  // 「そのノートから直接抽出された知識」だけに絞る（ワークスペース全体ではない）。
  // derivedFromNotes はキャッシュ非依存で全件揃う noteIndex を確実な源にする。
  const provWikiEntities = useMemo<WikiEntityInfo[]>(() => {
    const rootNoteId = fm.activeFileId
      ? fm.activeFileId.replace(/^(wiki|skill):/, "")
      : null;
    const indexById = new Map(
      (fm.noteIndex?.notes ?? []).map((n) => [n.noteId, n] as const),
    );

    // 各 wiki の derivedFromNotes をまず確定（キャッシュ優先・無ければ index）。
    const entries = fm.wikiFiles.map((wf) => {
      const cachedDoc = fm.getCachedDoc(`wiki:${wf.id}`);
      const wm = cachedDoc?.wikiMeta;
      const derivedFromNotes =
        wm?.derivedFromNotes ?? indexById.get(wf.id)?.derivedFromNotes ?? [];
      return { wf, wm, cachedDoc, derivedFromNotes };
    });

    const scope = selectNoteScopedWikiIds(
      rootNoteId,
      entries.map((e) => ({ id: e.wf.id, derivedFromNotes: e.derivedFromNotes })),
    );

    // Asterism 連携が有効で claimBaseIri が使えるときだけ、claim の知見に owl:sameAs 用の IRI を持たせる
    // （asterism-export と同じ規則: normalizeClaimBaseIri + 知見 id。対象は kind === "claim" のみ）
    const claimBase = featureFlags.asterism === true ? normalizeClaimBaseIri(loadSettings().asterism?.claimBaseIri) : null;
    const out: WikiEntityInfo[] = [];
    for (const { wf, wm, cachedDoc, derivedFromNotes } of entries) {
      if (!scope.has(wf.id)) continue;
      const meta = fm.wikiMetas.get(wf.id);
      if (!meta) continue;
      out.push({
        id: wf.id,
        title: meta.title,
        kind: meta.kind,
        status: meta.status ?? "active",
        generatedAt: wm?.generatedAt ?? wf.modifiedTime,
        model: wm?.generatedBy?.model ?? meta.model ?? "unknown",
        derivedFromNotes,
        citedKnowledgeIds: wm?.citedKnowledgeIds,
        // Atom の上流（atomize lane）。export で Derivation を出さないと孤児になる。
        derivedFromClaims: wm?.derivedFromClaims,
        derivedFromChats: wm?.derivedFromChats,
        // 成長過程（編集来歴）。キャッシュ未ロードの wiki は同梱されない
        // （derivedFromNotes と同じキャッシュ依存の制約）。
        documentProvenance: cachedDoc?.documentProvenance,
        atomType: meta.atomType,
        synthesisMode: meta.synthesisMode,
        hypothesisStatus: meta.hypothesisStatus,
        claimRole: meta.claimRole,
        level: meta.level,
        confidence: wm?.confidence,
        procedureContext: wm?.procedureContext,
        // 人が書く・確認する欄（無ければキーごと省く）
        ...(wm?.topicType ? { topicType: wm.topicType } : {}),
        ...(wm?.theme ? { theme: wm.theme } : {}),
        ...(() => {
          const reviewState =
            wm?.decisionFrame?.reviewState ?? wm?.ruleFrame?.reviewState ?? wm?.observationFrame?.reviewState;
          return reviewState ? { reviewState } : {};
        })(),
        ...(wm?.decisionFrame?.rationale
          ? {
              rationale: {
                text: wm.decisionFrame.rationale,
                ...(wm.decisionFrame.rationaleBy ? { by: wm.decisionFrame.rationaleBy } : {}),
              },
            }
          : {}),
        ...((wm?.asterism && (wm.asterism.typeSlug || wm.asterism.evidenceIris?.[0])) || (claimBase && meta.kind === "claim")
          ? {
              asterism: {
                ...(claimBase && meta.kind === "claim" ? { claimIri: claimBase + wf.id } : {}),
                ...(wm?.asterism?.typeSlug ? { typeSlug: wm.asterism.typeSlug } : {}),
                // 証拠 IRI は空を除いて全件（書き出し側で 1 件なら単値、複数なら配列の rdfs:seeAlso）
                ...(wm?.asterism?.evidenceIris?.some(Boolean) ? { evidenceIris: wm.asterism.evidenceIris.filter(Boolean) } : {}),
              },
            }
          : {}),
      });
    }
    return out;
  }, [fm.wikiFiles, fm.wikiMetas, fm.getCachedDoc, fm.noteIndex, fm.activeFileId, featureFlags.asterism]);

  // Cmd+K: どこからでも Composer を開く。
  // Ask はノートを開いているかどうかに関わらず常に使える（ノートに紐づかない
  // チャットへ流れる）。AI モデル未登録のときだけ検索専用の姿で開く
  // （AI 行・発見カード・grounding チップは出さない） — 本文・素材の検索（語彙インデックス）は
  // AI と無関係に動くので、AI を使わない人の入口を塞がない（AI 導線だけを隠す）。
  // 開いた瞬間の状態を state へ写す — ref の変化では再描画されないため。
  const snapshotComposerContext = useCallback(() => {
    setComposerCanAskAi(aiUiEnabled);
    // 引用カードの挿入はエディタが出ていれば AI 無効でも使える
    setComposerCanInsertCitation(!!composerInsertSharedRef.current);
    setComposerCanOpenInPeek(!!openSidePeekRef.current);
  }, [aiUiEnabled]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        snapshotComposerContext();
        composer.toggleComposer();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [composer, snapshotComposerContext]);
  // 空ノートの案内（⌘K のチップ）から開くときも、開いた時点の状態を写す
  const openComposerFromEditor = useCallback(() => {
    snapshotComposerContext();
    composer.openComposer();
  }, [composer, snapshotComposerContext]);

  // ⌘+⇧+M: どこからでも Quick Memo ダイアログを開く。
  // メモは「気軽な思いつきを書き留める原料」なので、画面状態に依存せず
  // ノート編集中でも一覧画面でも同じ操作で開けるよう document レベルで購読する。
  // デスクトップ (Tauri/WKWebView) では Cmd 系キーが JS keydown まで届かないことがあるため、
  // Rust 側で ⌘⇧M アクセラレータを持つネイティブメニュー項目 "new-memo" を併設し、
  // その menu-action もここで購読する。Web では menu-action は発火しないので無害。
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        openQuickMemoRef.current();
      }
    };
    document.addEventListener("keydown", handler);
    const offMenu = onMenuAction("new-memo", () => openQuickMemoRef.current());
    // OS 全体のショートカットを、Graphium を使っている最中に押した（どのアプリからでもメモ）
    const offHotkey = onMenuAction("new-memo-hotkey", () => openQuickMemoRef.current());
    return () => {
      document.removeEventListener("keydown", handler);
      offMenu();
      offHotkey();
    };
  }, []);

  // ⌘⇧H（直前の色）はブラウザのホーム移動・履歴と同じキー。本文の外で押しても
  // ページから離れないよう、アプリの画面にいる間は常にブラウザ既定を止める
  useEffect(() => installRepeatColorBrowserGuard(), []);

  // ノートにはグローバルショートカットを設けない。
  // 理由: ⌘⇧N はブラウザのシークレットウィンドウと衝突して preventDefault が効かないため、
  // 学習させたショートカットが裏切る体験になる。サイドバーの「+ ノート」ボタンが常設の入口。
  // ノートはじっくり書くもの、メモは即記録、というメンタルモデルの非対称さも UI で素直に表現する。

  // Composer が開いた瞬間だけ wikiLog の直近イベントを取得してカード計算に使う
  // (常時 subscribe しない理由: ログは IndexedDB なので軽量、開いた時だけで十分)
  useEffect(() => {
    if (!composer.open) return;
    // 開いた瞬間の引用数を読む（モーダル表示中はノート編集不可なので静的でよい）
    setComposerCitationCount(composerCitationRef.current?.() ?? 0);
    let cancelled = false;
    wikiLog.getRecent(50).then((entries) => {
      if (!cancelled) setRecentWikiLogEntries(entries);
    }).catch(() => { /* IndexedDB 未対応環境などは静かに失敗 */ });
    return () => { cancelled = true; };
  }, [composer.open]);

  // 発見カードは noteIndex / 現ノート / wikiLog から純関数で導出
  const composerDiscoveryCards = useMemo(
    () => buildDiscoveryCards({
      noteIndex: fm.noteIndex ?? null,
      activeFileId: fm.activeFileId,
      wikiLogEntries: recentWikiLogEntries,
    }).filter((card) => standardUiEnabled || !(card.action.kind === "custom" && card.action.key === "ingest-current-note")),
    [fm.noteIndex, fm.activeFileId, recentWikiLogEntries, standardUiEnabled],
  );

  // ─── URL ハッシュルーター ───
  // URL 由来でピークを当てている最中フラグ。立てずにいると、applyRoute が入れた
  // ピークをエディタが「ユーザーが開いた」として跳ね返し、navigate が二重に走る。
  const applyingPeekRef = useRef(false);
  const routeActions: RouteActions = useMemo(() => ({
    openFile: (fileId: string) => fm.handleOpenFile(fileId),
    openWikiFile: (wikiId: string) => fm.handleOpenWikiFile(wikiId),
    setShowNoteList: (show: boolean) => fm.setShowNoteList(show),
    setActiveWikiKind: (kind: WikiKind | null) => fm.setActiveWikiKind(kind),
    setActiveWikiView: (view: "log" | "lint" | null) => setActiveWikiView(view),
    setActiveAssetType: (type: import("./features/asset-browser").MediaType | null) => fm.setActiveAssetType(type),
    // 素材のリンク（#assets/<種類>/<fileId>）。ギャラリーは素材一覧が読めてから全画面に入る
    openMaterialFull: (fileId: string) => setFocusedMaterial({ fileId, fullMode: true }),
    setActiveLabel: (label: string | null) => fm.setActiveLabel(label),
    setShowMemos: (show: boolean) => setShowMemos(show),
    setShowRecords: (show: boolean) => setShowRecords(show),
    // 受信箱は Tauri 専用。web で #mobile を直接叩かれても開かない
    //（サイドバーにも出さない）。
    setShowMobile: (show: boolean) => setShowMobile(show && isTauri()),
    setShowSharedLibrary: (show: boolean) => setShowSharedLibrary(show),
    // URL（#shared-entry/<id>）からの復元。ここで router.navigate してはいけない
    // —— applyRoute は「戻る/初回復元」からも呼ばれるので、着地した先をもう一段
    // 積んでしまい「戻るが効かない」になる。state を立てるだけにする。
    // エントリが共有ストアに無い場合の Library への落としどころは表示側が持つ。
    openSharedEntryView: (id: string) => setSharedEntryViewId(id),
    setShowChatList: (show: boolean) => setShowChatList(show),
    openChatFull: (chatId: string) => void openStandaloneChatFull(chatId),
    // ルート適用時のオーバーレイ畳みも、サイドバー/最大化と同じ closeAllViews に集約する
    // （showSkillList / showTrash の畳み漏れを防ぐ。以前は個別列挙で漏れていた）。
    clearViews: closeAllViews,
    // ピークの器はビューごとに別物（本文エディタ内 / 一覧・ギャラリー / 素材ギャラリー）。
    // 取り違えると「開いたのに出ない」「閉じても残る」になるので view で振り分ける。
    setPeek: (noteId, view) => {
      applyingPeekRef.current = true;
      if (view === "assets") {
        setAssetSidePeekNoteId(noteId);
        setListSidePeekNoteId(null);
        openSidePeekRef.current?.(null);
      } else if (view === "editor" || view === "wiki-editor") {
        // 本文のピークはエディタ内 state。命令口（ref）から入れる。
        // ノートごと切り替わった直後で ref 未登録のときは、エディタが
        // マウント時に readPeekFromHash() で自分で拾う。
        openSidePeekRef.current?.(noteId);
        setListSidePeekNoteId(null);
        setAssetSidePeekNoteId(null);
      } else if (view === "chats") {
        // 旧 URL（#chats?peek=<id>）の互換: ピークは廃止したので、その会話を
        // チャット画面（子ナビ + 会話）で選択状態にする。
        if (noteId) {
          void handleSelectStandaloneChat(noteId);
        } else {
          standaloneChatActiveIdRef.current = null;
          setActiveStandaloneChatId(null);
        }
        setListSidePeekNoteId(null);
        setAssetSidePeekNoteId(null);
        openSidePeekRef.current?.(null);
      } else {
        setListSidePeekNoteId(noteId);
        setAssetSidePeekNoteId(null);
        openSidePeekRef.current?.(null);
      }
      requestAnimationFrame(() => { applyingPeekRef.current = false; });
    },
  }), [fm, closeAllViews, openStandaloneChatFull, handleSelectStandaloneChat]);
  const router = useHashRouter(routeActions, !fm.filesLoading);

  // ─── 素材画面から「入る前」へ戻るための、入った時点の履歴の深さ ───
  // 素材画面の上でノートのピークを開閉すると履歴が 1 段ずつ積まれるので、戻る操作は
  // 「常に 1 段」ではなく、入る前までの差をまとめて戻す（router.backBy）。
  // 素材画面（一覧・全画面）に入った時点の連番。ここより 1 つ前が「入る前」
  const assetViewEntrySeqRef = useRef<number | null>(null);
  // ノートから全画面を開く直前の連番（ノートを見ていたエントリ）。開いても履歴が積まれなかった
  // （同じ URL の差し替え＝リロード後の URL 食い違い等）ときは null で、ノートへは戻らない
  const noteSeqBeforeFullRef = useRef<number | null>(null);
  const assetViewOpen = fm.activeAssetType !== null;
  const getRouterSeq = router.getSeq;
  useEffect(() => {
    // 素材画面が開いた瞬間（navigate / popstate が済んだあと）の連番を覚える。閉じたら忘れる。
    // 種別の切り替え（画像 → PDF）では取り直さない（開いた時点を保つ）
    assetViewEntrySeqRef.current = assetViewOpen ? getRouterSeq() : null;
  }, [assetViewOpen, getRouterSeq]);

  // 手入れ画面を出典照合タブで開く（トーストの「出典照合を開く」から使う）。
  // onShowWikiLint と同じ手順を踏み、タブだけ sourceCheck に固定する。
  const openSourceCheckUpkeep = useCallback(() => {
    closeAllViews();
    setLintInitialTab("check");
    setLintViewKey((k) => k + 1);
    setActiveWikiView("lint");
    setSidebarOpen(false);
    router.navigate({ view: "wiki-lint" });
    const openedAt = new Date().toISOString();
    markLintOpened(openedAt);
    setLintBadgeState((prev) => ({ ...prev, lastOpenedAt: openedAt }));
  }, [closeAllViews, router]);

  // ─── ノートを全画面（本文）で開く唯一の入口 ───
  // ここを通さず fm.handleOpenFile / fm.handleOpenWikiFile を直接呼ぶと URL も履歴も
  // 更新されない。すると内部リンクを辿ったあとの「戻る」が辿り始めより前へ飛び、
  // リロードでも別のノートが開く（ユーザーから「戻るが直感と違う」と報告された挙動）。
  // 全画面遷移は必ずこの関数を経由させること。
  // 例外は use-hash-router の applyRoute（popstate からの復元）だけ — あそこで
  // navigate すると戻った先をもう一度積んでしまうので、直接 fm を呼ぶのが正しい。
  // サイドピークの ⋯ の「アーカイブ」「ゴミ箱へ」。全画面の ⋯ と同じ処理（ゴミ箱は参照の警告つき）。
  // 通常のノートで、まだアーカイブ・ゴミ箱に入っていないときだけ（canArchiveFromPeek）
  const peekNoteActions = useCallback(
    (peekId: string): PeekNoteActions => {
      const archived = fm.archivedIdSet.has(peekId);
      const trashed = fm.trashedIdSet.has(peekId);
      if (!canArchiveFromPeek(peekId, { archived, trashed })) return {};
      return {
        onArchiveNote: () => void fm.handleArchiveNote(peekId),
        onTrashNote: () => void fm.handleDelete(peekId),
        confirmTrashNote: async () => {
          const refs = fm.rawNoteIndex ? findIncomingReferences(fm.rawNoteIndex, peekId) : [];
          return refs.length === 0 || (await confirmAction(tStatic("nav.refsTrashWarn", { count: String(refs.length) }), { destructive: true }));
        },
      };
    },
    [fm],
  );

  const navigateToNote = useCallback(
    (noteId: string, cachedDoc?: GraphiumDocument) => {
      closeAllViews();
      // 全画面へ移るので、開いたままの SidePeek / 素材ピークは畳む
      setListSidePeekNoteId(null);
      setAssetSidePeekNoteId(null);
      setListMaterialPeekEntry(null);
      if (noteId.startsWith("wiki:")) {
        fm.handleOpenWikiFile(noteId.slice("wiki:".length));
      } else {
        fm.handleOpenFile(noteId, cachedDoc);
      }
      // Knowledge ノートも `#note/wiki:<id>` で表現する（applyRoute が prefix を見て
      // openWikiFile に振り分ける）。kind が確定している一覧からの遷移だけは
      // `#knowledge/<kind>/<id>` を使うので、そちらは個別に navigate している。
      router.navigate({ view: "editor", fileId: noteId });
    },
    [closeAllViews, fm, router],
  );

  // 別ウィンドウの「メインのウィンドウで開く」を受ける。
  // ピークの「フルスクリーンで開く」と同じ経路で開く（lib/viewer-window.ts）
  const navigateToNoteRef = useRef(navigateToNote);
  navigateToNoteRef.current = navigateToNote;
  useEffect(() => onOpenInMainRequest((id) => navigateToNoteRef.current(id)), []);

  // チャットの修正案の書き込み先（閉じているノート・スキル）。開いているものは各エディタが自分で受ける
  // （NoteEditorInner の registerLiveEditor）。fm は毎回変わるので ref から最新を読む
  const editHostFmRef = useRef(fm);
  editHostFmRef.current = fm;
  const closeAllViewsRef = useRef(closeAllViews);
  closeAllViewsRef.current = closeAllViews;
  useEffect(() => {
    const live = () => editHostFmRef.current;
    return registerEditFileHost(
      createEditFileHost({
        notes: () => (live().noteIndex?.notes ?? []).filter((n) => !n.deletedAt),
        skills: () =>
          [...live().skillMetas.entries()].map(([id, m]) => ({ id, title: m.title, system: !!m.systemSkillId })),
        loadNote: (id) => live().loadDoc(id),
        loadSkill: async (id) => live().getCachedDoc(`skill:${id}`) ?? (await getActiveProvider().loadSkillFile?.(id).then((d) => migrateToLatest(d, id))) ?? null,
        saveNote: (id, doc) => live().patchNoteDocument(id, () => doc),
        saveSkill: (id, doc) => live().handleSaveSkillFile(id, doc),
        openNote: (id) => navigateToNoteRef.current(id),
        openSkill: (id) => {
          closeAllViewsRef.current();
          live().handleOpenSkillFile(id);
        },
        agentLabel: () => getChatSynthesisModelName() || "ai",
        // メインのエディタで開いていれば controller がエディタに書くので、ここに来るのはサイドピーク・別ウィンドウ
        settleOpenEditors: async (id) => {
          await flushPeekSaves(id);
          return !hasPendingPeekEdits(id);
        },
        pushToOpenEditors: (id, doc) => {
          const { refused } = applyLiveExternalDocDetailed(id, doc);
          if (refused > 0) console.warn("修正案: 開いているピークに反映できませんでした:", id);
        },
      }),
    );
  }, []);

  // 別ウィンドウで編集しているノートを、このウィンドウの保存の列と保存後の処理につなぐ
  // （features/viewer-window/main-bridge.ts）。別ウィンドウの保存は、一覧のピークの保存と同じ
  // 後処理（索引と doc キャッシュの更新・改名の伝播）に流す
  const handleViewerSavedRef = useRef(handleListPeekSaved);
  handleViewerSavedRef.current = handleListPeekSaved;
  // グラフとメモのパネルの依頼（別ウィンドウは全ノートを読まず、メモの索引も書かない）も同じ橋で受ける。
  // 実処理は最新のものを ref 経由で呼ぶ（橋は 1 度だけ掛ける）
  const viewerGraphRef = useRef(fm.computeNoteGraph);
  viewerGraphRef.current = fm.computeNoteGraph;
  const viewerCreateMemoRef = useRef<(req: ViewerMemoCreateRequest) => Promise<boolean>>(async () => false);
  viewerCreateMemoRef.current = (req) =>
    // onCreateNoteMemo（ノートのメモの新規作成）と同じ形。接頭辞は外して保存する
    saveMemo(
      req.text,
      undefined,
      {
        fileId: stripDocKeyPrefix(req.noteId),
        title: req.title,
        ...(req.block ? { blockId: req.block.blockId, blockText: req.block.blockText } : {}),
      },
      req.folder,
    );
  const viewerDeleteMemoRef = useRef(capture.handleDeleteCapture);
  viewerDeleteMemoRef.current = capture.handleDeleteCapture;
  useEffect(
    () =>
      installViewerMainBridge({
        onSaved: (id, doc) => handleViewerSavedRef.current(id, doc),
        getNoteGraph: (id) => viewerGraphRef.current(id),
        createMemo: (req) => viewerCreateMemoRef.current(req),
        deleteMemo: (memoId) => viewerDeleteMemoRef.current(memoId),
      }),
    [],
  );
  // メモの索引が変わったら、別ウィンドウのメモのパネルへ知らせる（開いていなければ何も起きない）
  useEffect(() => {
    notifyViewerCapturesChanged();
  }, [capture.captureIndex]);

  // 会議の録音: ブロックを経由せずに始まった録音（開始ダイアログ経由）の文字起こしブロックを、
  // いまのノートへ差し込む。実際の挿入は NoteEditorInner が登録した口（insertMeetingBlockRef）が行う。
  // ブロックの「録音を始める」から始めた録音は、ブロック自身が props を埋めるのでここは通らない。
  const insertMeetingBlock = useCallback(
    (props: MeetingBlockInsertProps): boolean => insertMeetingBlockRef.current?.(props) ?? false,
    [],
  );

  // 新規ノート「音声ノート YYYY-MM-DD HH:MM」を作って開く。props が無ければ録音前（ready）のブロックを置く。
  // 開始ダイアログ経由で始まった録音を受ける先が無いときにも使う
  const createMeetingNote = useCallback(
    async (props?: MeetingBlockInsertProps) => {
      const d = new Date(props?.startedAt ?? "");
      const at = Number.isNaN(d.getTime()) ? new Date() : d;
      const pad = (n: number) => String(n).padStart(2, "0");
      const title = `${tStatic("meeting.noteTitlePrefix")} ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
      const now = new Date().toISOString();
      const doc: GraphiumDocument = stampDocumentVersion({
        version: BASE_DOCUMENT_VERSION,
        title,
        pages: [
          {
            id: "main",
            title,
            blocks: [{ id: crypto.randomUUID(), ...buildMeetingTranscriptBlock(props ?? READY_MEETING_BLOCK_PROPS) }],
            labels: {},
            provLinks: [],
            knowledgeLinks: [],
          },
        ],
        // 録音はフォルダを意識せずに始めることが多いので、「音声ノート」フォルダで受ける
        noteContexts: generatedNoteFolders("voice"),
        createdAt: now,
        modifiedAt: now,
      });
      const newId = await fm.handleCreateNoteFromImport(doc);
      navigateToNote(newId);
    },
    [fm, navigateToNote, generatedNoteFolders],
  );

  // 投入口（既存資料の一括持ち込み）の Markdown インポート実装。
  // pass 1 で各 MD を doc に変換してノート作成、pass 2 で [[リンク]] を解決する。
  // ctx.allFiles は classify 前の全ファイル（notes + materials）で、画像参照
  // （![[img.png]] 等）を同じフォルダの他ファイルから解決するために使う。
  const importMarkdownFiles = useCallback(
    async (
      notes: IntakeFile[],
      onProgress: (p: IntakeProgress) => void,
      ctx: {
        allFiles: IntakeFile[];
        folderOf: (file: IntakeFile) => string | undefined;
        readFile: (file: IntakeFile) => Promise<File>;
      },
    ): Promise<MarkdownImportResult> => {
      const {
        importMarkdownToGraphiumDoc,
        buildWikiLinkResolver,
        applyWikiLinkResolution,
      } = await import("./features/markdown-import/import");

      // 画像参照を相対パスで解決するため、フォルダ内の全ファイルからルックアップを作る。
      // path は "/" を含むかどうかで vault モード（フォルダ選択・vault ドロップ）か
      // 単体ファイルかを判定する（単体選択時は path = file.name のみ）。
      const isVaultMode = ctx.allFiles.some((f) => f.path.includes("/"));
      const allByPath = new Map<string, IntakeFile>();
      if (isVaultMode) {
        for (const f of ctx.allFiles) {
          allByPath.set(f.path.toLowerCase(), f);
          // 末尾のファイル名のみのキーでも引けるように
          const baseName = f.path.split("/").pop()?.toLowerCase();
          if (baseName && !allByPath.has(baseName)) allByPath.set(baseName, f);
        }
      }
      // getFile() の重複呼び出しを避けるため、ctx.readFile（runIntake が持つ
      // 取り込み全体の共有キャッシュ）を経由して読む。埋め込み画像
      // （![[fig.png]]）は materials ループでも素材として登録されるため、
      // ここでローカルにキャッシュを持つと materials 側と二重読みになる
      const resolveImage = isVaultMode
        ? async (relativePath: string): Promise<File | null> => {
            const lc = relativePath.toLowerCase();
            const direct = allByPath.get(lc);
            if (direct) return ctx.readFile(direct);
            const baseName = lc.split("/").pop();
            if (baseName) {
              const byName = allByPath.get(baseName);
              if (byName) return ctx.readFile(byName);
            }
            return null;
          }
        : undefined;

      // pass 1: 各 MD を doc に変換 → ノート作成。
      // ただし「中身が同じファイルを入れ直した」場合は作らず、既存ノートを使い回す
      // （note-dedupe: NoteIndexEntry.importSourceHash が一致するノートを index
      // だけを見て探す。ファイル名が変わっていても中身が同じなら重複と判定する。
      // Graphium 側で編集したノートも importSource は残るので、編集後は中身の
      // ハッシュが変わって「新しいノート」判定に回る＝上書きしない）
      //
      // fm.noteIndex はこの import 実行を作った時点のレンダーで固定された
      // スナップショットで、ループの途中で作成したノートを拾えない。そのため
      // 同一バッチ内の重複（同じ中身のファイルが複数含まれる場合）はこの
      // ローカルな hash→noteId で別途追跡する。
      const baseNameToNoteId = new Map<string, string>();
      const hashToNoteIdInThisRun = new Map<string, string>();
      const docsByNoteId = new Map<
        string,
        { doc: import("./lib/document-types").GraphiumDocument; wikilinks: { target: string; display: string }[] }
      >();
      const failed: string[] = [];
      let lastNewId: string | null = null;
      let existingCount = 0;

      for (let i = 0; i < notes.length; i++) {
        const file = notes[i];
        onProgress({ done: i, total: notes.length, current: file.name, failed: [...failed] });
        try {
          const baseName = file.name.replace(/\.(md|markdown)$/i, "");
          // 実体は 1 回だけ読み、ハッシュ計算とインポートの両方で使い回す
          // （ネイティブ走査では getFile() の呼び出しがファイル読み込みそのもの。
          // IntakeFile は走査時点の size を持たないため、サイズ判定も
          // 読み込み後の実体（rawFile.size）で行う）
          const rawFile = await file.getFile();
          // 素材側（asset-browser/dedupe.ts）と同じ上限。極端に大きいファイルを
          // メインスレッドで丸ごと読んでハッシュ計算することを避ける
          // （md は通常小さいが、エクスポートされた大規模ノート等の想定外入力向け）。
          // 上限超過時は重複判定を諦めて常に新規ノートとして扱う（importSource は付けない）。
          const tooLargeToHash = rawFile.size > MAX_HASH_BYTES;
          const contentHash = tooLargeToHash
            ? undefined
            : await computeBlobHash(new Uint8Array(await rawFile.arrayBuffer()));

          // 1) 同一バッチ内で直前に作成/使い回したノート → 2) 既存の index、の順で探す
          const existingId = contentHash
            ? (hashToNoteIdInThisRun.get(contentHash) ?? findExistingImportId(fm.noteIndex?.notes ?? [], contentHash))
            : null;

          if (existingId) {
            // 既存ノートを使い回す: 作らず、リンク解決の解決先だけ差し替える
            baseNameToNoteId.set(baseName.toLowerCase(), existingId);
            hashToNoteIdInThisRun.set(contentHash!, existingId);
            existingCount += 1;
            onProgress({ done: i + 1, total: notes.length, failed: [...failed] });
            continue;
          }

          let { doc, wikilinks } = await importMarkdownToGraphiumDoc(rawFile, {
            resolveImage,
            uploadImage: fm.handleUploadMedia,
          });
          // フォルダの引き継ぎ: 落としたフォルダ内の並びをそのまま noteContexts にする
          const folder = ctx.folderOf(file);
          if (folder) {
            doc = { ...doc, noteContexts: normalizeNoteContexts([...(doc.noteContexts ?? []), folder]) };
          }
          if (contentHash) {
            doc = { ...doc, importSource: { path: file.path, contentHash, importedAt: new Date().toISOString() } };
          }
          // 本文の幅は 2 パス目（リンク解決の上書き保存）の doc にも残す必要があるため、
          // 取り込みの前にここで足す（handleCreateNoteFromImport 内の同じ処理は
          // 幅を持つ doc には何もしないので二重にならない）
          doc = applyNewNoteWidth(doc, isNewNotesOnA4());
          const newId = await fm.handleCreateNoteFromImport(doc);
          baseNameToNoteId.set(baseName.toLowerCase(), newId);
          if (contentHash) hashToNoteIdInThisRun.set(contentHash, newId);
          docsByNoteId.set(newId, { doc, wikilinks });
          lastNewId = newId;
        } catch (err) {
          console.error("Markdown インポート失敗:", file.name, err);
          failed.push(file.name);
        }
        onProgress({ done: i + 1, total: notes.length, failed: [...failed] });
      }

      // pass 2: wikilinks を解決して保存。
      // 解決先は「今回のインポートで作成したノート」→「既存ノート（タイトル一致）」。
      // 全件未解決のノートも必ず保存し直す: pass 1 で保存した本文には
      // プレースホルダ（{{GWLINK_n}}）が残っており、[[リンク]] テキストへ
      // 復元した姿で上書きする必要がある。
      let unresolvedLinkCount = 0;
      let resolvedLinkCount = 0;
      if (docsByNoteId.size > 0) {
        // 既存ノートの解決先は noteIndex（タイトルを持ち、アーカイブ除外済み。
        // wiki も含むので、エクスポートした wiki への @リンクも復元できる）
        const resolver = buildWikiLinkResolver(baseNameToNoteId, fm.noteIndex?.notes ?? []);
        const resolution = applyWikiLinkResolution(docsByNoteId, resolver);
        unresolvedLinkCount = resolution.unresolvedCount;
        resolvedLinkCount = resolution.resolvedCount;
        for (const [noteId, updated] of resolution.updates) {
          try {
            await fm.handleSaveImportedDoc(noteId, updated);
          } catch (err) {
            console.warn("Markdown リンク解決の保存失敗:", noteId, err);
          }
        }
        console.info(`[markdown-import] リンク解決: ${resolution.resolvedCount} / ${resolution.resolvedCount + resolution.unresolvedCount}`);
      }

      const successCount = notes.length - failed.length - existingCount;
      return {
        created: successCount,
        existing: existingCount,
        linksResolved: resolvedLinkCount,
        linksUnresolved: unresolvedLinkCount,
        failed,
        lastNewId,
        createdIds: Array.from(docsByNoteId.keys()),
      };
    },
    [fm],
  );

  // 取り込んだ画像の文字読み取りを後追いで直列に回す（取り込み自体は先に終わらせる）
  const intakeOcr = useQueuedBulkOcr();

  // 派生素材（pptx の画像・xlsx のシート CSV）に、元ファイルのフォルダを継がせる。
  // 元が「実験/2026」にあるなら取り出したものも同じ棚に置く方が探しやすい。
  // 既にフォルダを持っている素材（他の資料から取り出し済みで同じ中身だった等）は
  // 尊重して触らない。元にフォルダが無ければ何もしない
  const inheritFolderFromParent = useCallback(
    async (parentFileId: string, derivedFileId: string | undefined, derivedIsDuplicate: boolean) => {
      if (!derivedFileId) return;
      const index = getLatestMediaIndex() ?? fm.mediaIndex;
      const parentFolders = index?.media.find((m) => m.fileId === parentFileId)?.noteContexts ?? [];
      if (parentFolders.length === 0) return;
      if (derivedIsDuplicate) {
        const existing = index?.media.find((m) => m.fileId === derivedFileId)?.noteContexts ?? [];
        if (existing.length > 0) return;
      }
      try {
        await fm.updateMediaContexts(derivedFileId, parentFolders);
      } catch (err) {
        console.warn("[note-app] 派生素材のフォルダ継承に失敗:", derivedFileId, err);
      }
    },
    [fm],
  );

  // PowerPoint (.pptx) / Excel (.xlsx) の実体（バイト列）を展開する共通処理。
  // 投入口からの新規取り込み（handleExpandOffice）と、素材の詳細からの手動展開
  // （handleExpandOfficeEntry）の両方がここを通る。
  // pptx: スライドの文字を素材の ocrText に（persistOcrTextPatch）、埋め込み画像を
  //       派生素材として登録する（Word の埋め込み画像抽出と同じ関係）。
  // xlsx: シートごとに CSV の File を作り、区切りテキスト取り込みと同じ経路
  //       （derivedFromAssets 付きの "data" 素材）で登録する。
  const expandOfficeBytes = useCallback(
    async (
      bytes: Uint8Array,
      name: string,
      fileId: string,
    ): Promise<{ derived: number; skipped: number; truncated?: number; compacted?: number }> => {
      const lower = name.toLowerCase();

      if (lower.endsWith(".pptx")) {
        const { readPptx } = await import("./features/office-import/pptx");
        const { slides, images, skippedImages } = await readPptx(bytes);

        const text = slides
          .map((s) => `--- slide ${s.index} ---\n${s.text}`.trimEnd())
          .join("\n\n")
          .trim();
        if (text) {
          const { persistOcrTextPatch } = await import("./features/asset-browser/media-index");
          try {
            await persistOcrTextPatch(fileId, text);
          } catch (err) {
            console.warn("[note-app] pptx スライド文字の保存に失敗:", err);
          }
        }

        let derived = 0;
        for (const image of images) {
          try {
            const imageFile = new File([image.bytes as BlobPart], image.name, { type: image.mimeType });
            const { fileId: derivedId, duplicate } = await fm.handleUploadAsset(imageFile, { derivedFromAssets: [fileId] });
            await inheritFolderFromParent(fileId, derivedId, duplicate);
            derived++;
          } catch (err) {
            console.warn(`[note-app] pptx 画像登録失敗: ${image.name}`, err);
          }
        }
        return { derived, skipped: skippedImages };
      }

      if (lower.endsWith(".xlsx")) {
        const { readXlsx } = await import("./features/office-import/xlsx");
        const { sheets, truncated: bookTruncated } = readXlsx(bytes);
        const bookName = name.replace(/\.xlsx$/i, "");

        let derived = 0;
        for (const sheet of sheets) {
          try {
            const csvFile = new File([sheet.csv], `${bookName} / ${sheet.name}.csv`, { type: "text/csv" });
            const { fileId: derivedId, duplicate } = await fm.handleUploadAsset(csvFile, { derivedFromAssets: [fileId] });
            await inheritFolderFromParent(fileId, derivedId, duplicate);
            derived++;
          } catch (err) {
            console.warn(`[note-app] xlsx シート登録失敗: ${sheet.name}`, err);
          }
        }
        // 上限で切ったシート（下の行を切った・後ろのシートを読まなかった）の件数を知らせる
        const truncated = sheets.filter((s) => s.truncated).length + (bookTruncated ? 1 : 0);
        // 空の行と列を詰めただけのシート（一部だけの取り込みではないが、行・列の位置がずれる）は別に数える
        const compacted = sheets.filter((s) => s.compacted && !s.truncated).length;
        return { derived, skipped: 0, truncated, compacted };
      }

      return { derived: 0, skipped: 0 };
    },
    [fm],
  );

  // 投入口から入ってきた File を展開する
  const handleExpandOffice = useCallback(
    async (file: File, fileId: string): Promise<{ derived: number; skipped: number; truncated?: number; compacted?: number }> => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return expandOfficeBytes(bytes, file.name, fileId);
    },
    [expandOfficeBytes],
  );

  // 素材の詳細（3-dot メニュー）から既存の pptx / xlsx 素材を手動で展開する。
  // handleExtractDocxImages と同じ流儀（provider.getMediaBlobUrl → fetch）で実体を読む。
  const handleExpandOfficeEntry = useCallback(
    async (entry: MediaIndexEntry): Promise<{ derived: number; skipped: number; truncated?: number; compacted?: number }> => {
      const provider = getActiveProvider();
      const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
      const blobUrl = await provider.getMediaBlobUrl(fileId);
      const res = await fetch(blobUrl);
      const arrayBuffer = await res.arrayBuffer();
      return expandOfficeBytes(new Uint8Array(arrayBuffer), entry.name, entry.fileId);
    },
    [expandOfficeBytes],
  );

  // 「計算をノートにする」: Excel 素材の式を読み、シートごとの表と式の規則のノートを作って開く。
  // AI が使えれば、そのノートのチャットに「式を計算ブロックにして」を一度だけ送る（pending-chat）。
  // 計算ブロックは Excel の計算済みの値と照らしてから表へ書き戻す（propose_calc の columns）
  const handleExcelToCalcNote = useCallback(
    async (entry: MediaIndexEntry): Promise<ExcelToCalcResult> => {
      try {
        const provider = getActiveProvider();
        const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
        const blobUrl = await provider.getMediaBlobUrl(fileId);
        const bytes = new Uint8Array(await (await fetch(blobUrl)).arrayBuffer());
        const [{ readWorkbookWithFormulas }, { planWorkbook, hasFormulas }, { buildCalcNoteDocument }, { attachTranslatedCalc, promptForLeftColumns }] =
          await Promise.all([
            import("./features/excel-calc/workbook"),
            import("./features/excel-calc/plan"),
            import("./features/excel-calc/note"),
            import("./features/excel-calc/attach"),
          ]);
        const plans = planWorkbook(readWorkbookWithFormulas(bytes).sheets, { rowColumnName: tStatic("excelCalc.rowColumn") });
        if (!hasFormulas(plans)) return { ok: false, reason: "noFormulas" };
        const title = entry.name.replace(/\.xlsx$/i, "");
        const doc = buildCalcNoteDocument(plans, { title, sourceFileId: entry.fileId, sourceName: entry.name, t: tStatic });
        // 式はまずアプリが機械的に計算ブロックへ移す（Excel の値と照らし、合った列だけ書き戻す）。
        // 移せなかった・合わなかった列だけをチャットに頼む。移す処理が失敗したら、全部をチャットに頼む
        let chatPrompt: string | null = tStatic("excelCalc.chatPrompt");
        try {
          const outcome = await attachTranslatedCalc(doc, plans, { t: tStatic, formulasHeading: tStatic("excelCalc.formulasHeading") });
          if (outcome.added) chatPrompt = promptForLeftColumns(outcome.left, tStatic);
        } catch (err) {
          console.warn("[note-app] Excel の式を計算ブロックに移せませんでした:", err);
        }
        const newId = await fm.handleCreateNoteFromImport(doc);
        if (chatPrompt && isAgentConfigured()) queueNoteChat(newId, chatPrompt);
        navigateToNote(newId);
        return { ok: true };
      } catch (err) {
        console.warn("[note-app] Excel の式を読めませんでした:", err);
        return { ok: false, reason: "failed" };
      }
    },
    [fm, navigateToNote],
  );

  // 投入口（既存資料の一括持ち込み）: サイドバー・空ノートのチップ・一覧と
  // 素材の空状態・どこでもドロップの 4 面すべてがこの 1 つの state を開閉する。
  const intake = useIntake({
    importMarkdown: importMarkdownFiles,
    uploadAsset: (file) => fm.handleUploadAsset(file),
    setAssetFolder: (fileId, folder) => fm.updateMediaContexts(fileId, [folder]),
    expandOffice: handleExpandOffice,
    isOfficeExpanded: (fileId) => {
      // 取り込みのループ中に増えた派生素材まで見たいので、React state（レンダー時点で
      // 固定される）ではなく、保存のたびに同期的に差し替わる最新の索引を読む。
      // 同じ取り込みの中に同じ Office ファイルが 2 つあっても、2 つ目は展開済みと判定できる
      const index = getLatestMediaIndex() ?? fm.mediaIndex;
      const entry = index?.media.find((m) => m.fileId === fileId);
      if (!entry || !index) return false;
      return hasExpandedOffice(entry, index);
    },
    afterRun: () => fm.refreshFiles(),
    aiAvailable: aiUiEnabled,
    // 取り込みが終わった画像のうち、まだ文字が読めていないものを裏で読み取り始める
    onDone: (outcome) => {
      if (outcome.ocrTargets.length > 0) intakeOcr.enqueue(outcome.ocrTargets);
    },
  });
  // 投入口の「AI との会話」の区画（区画を開くまでは何も読まない）
  const conversationIntake = useConversationIntake();
  // ウィンドウのどこにファイルをドロップしても投入口が拾う（エディタ内・
  // モーダル内・受け皿の上は useGlobalFileDrop 側の既定 ignore で除外される）
  const { dragActive: intakeDragActive } = useGlobalFileDrop({
    enabled: true,
    onFiles: (files) => void intake.run(files),
    // Composer は自前 createPortal（role="dialog"）で data-modal-portal を持たないため、
    // 開いている間は投入口を止めて背後で走らせない
    suspended: composer.open,
  });
  // 一覧ビューの検索欄へフォーカスを送る合図（復元レポートの「検索する」から使う）
  const [focusSearchSignal, setFocusSearchSignal] = useState(0);
  // 一覧ビュー表示中の Cmd/Ctrl+F を、その一覧の検索欄へのフォーカスに割り当てる。
  // 本文・PDF の検索が先に取ったときは何もしない（use-list-search-hotkey 参照）。
  useListSearchHotkey();

  // ─── サイドピークを開く／閉じる唯一の入口 ───
  // ビューは変えず URL の peek だけを差し替えて履歴を 1 段積む。これで
  // 「ピーク① → ピーク②」と辿ってから戻ると ① に帰り、もう一度戻るとピーク前に戻る。
  // 閉じる操作（× / Esc）も 1 段積む — 戻れば開いていた状態に帰るのが「戻る」の意味。
  const openPeek = useCallback((noteId: string | null) => {
    if (applyingPeekRef.current) return; // URL 由来の適用は跳ね返さない（無限ループ防止）
    const current = router.parseHash();
    if ((current.peek ?? null) === noteId) return; // 同じピークは積まない
    router.navigate({ ...current, peek: noteId ?? undefined });
  }, [router]);

  // 一覧・ギャラリー上のノートピーク。本文のピークと違って state はここにあるので、
  // state と URL を揃えて動かす。
  const openListPeek = useCallback((noteId: string | null) => {
    setListSidePeekNoteId(noteId);
    openPeek(noteId);
  }, [openPeek]);

  // ノート一覧の ↑↓ で送ったときのピーク差し替え。行クリックと違って履歴を積まず、
  // URL の peek だけ置き換える（20 件送ったあと「戻る」を 20 回押させない）。
  // 戻ると送り始める前の状態（クリックで開く前）に帰る。
  const stepListPeek = useCallback((noteId: string) => {
    setListSidePeekNoteId(noteId);
    if (applyingPeekRef.current) return;
    const current = router.parseHash();
    if ((current.peek ?? null) === noteId) return;
    router.replace({ ...current, peek: noteId });
  }, [router]);

  // 素材ギャラリー上のノートピーク。
  const openAssetPeek = useCallback((noteId: string | null) => {
    setAssetSidePeekNoteId(noteId);
    openPeek(noteId);
  }, [openPeek]);

  // スタンドアロンチャットの [Source: "title"] 引用（panel.tsx と同じ組み立て）から開く先。
  // ノート内チャット（NoteEditorInner）と違い、ここは「本文を開いていない」トップレベルの
  // 画面なので、setSidePeekNoteId ではなく一覧用ピーク／素材ピークを使う。
  const handleStandaloneChatOpenNote = useCallback((noteId: string) => {
    // 素材ピークを開いていたら畳んでから（チャット横グラフのノードと同じ扱い）
    setListMaterialPeekEntry(null);
    openListPeek(noteId);
  }, [openListPeek]);
  // トピック（ナレッジ）の引用と「保存した答えを開く」。ノートと同じくチャットを離れず
  // ピークで開く（全画面はピーク内の最大化から）。ノート内チャットとも揃う。
  const handleStandaloneChatOpenWiki = useCallback((wikiId: string) => {
    handleStandaloneChatOpenNote(`wiki:${wikiId}`);
  }, [handleStandaloneChatOpenNote]);
  // チャットの回答（次の実験の提案）から、計画ノート（kind: plan・振る条件の表）と
  // 行ごとの工程ノートを作る。ノート内チャット・ノートなしチャットの両方から呼ぶ。
  // 共通手順は論文と同じ手順抽出と名寄せを通すので、名前が論文のノートと揃う。
  const handleCreatePlanFromChat = useCallback(
    (question: string, answer: string) => {
      if (!ensureAgentConfigured()) return;
      // 精密な処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
      if (!isPreciseTierEnabled()) return;
      const jobId = `plan:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
      const setItem = (patch: Partial<IngestToastItem>) =>
        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => (i.id === jobId ? { ...i, ...patch } : i)) }));
      setIngestToast((prev) => ({
        items: [...(prev?.items ?? []), { id: jobId, status: "generating" as const, noteTitle: tStatic("aiChat.makePlanNote"), detail: "Planning..." }],
      }));
      (async () => {
        try {
          const notes = fm.noteIndex?.notes ?? [];
          const vocabulary = collectLabelVocabulary(notes);
          const inventory = collectLabelInventory(notes);
          const res = await planFromAnswer(question, cleanSuggestionText(answer), getGenerationLanguage(), vocabulary);
          setItem({ detail: "Aligning names...", noteTitle: res.plan.title });
          const { blocks } = await alignExtractedBlocks(res.blocks, inventory);
          const references = resolveAnswerReferences(
            answer,
            notes.filter((n) => !n.deletedAt && !n.archivedAt).map((n) => ({ id: n.noteId, title: n.title })),
          );
          const words = {
            background: tStatic("template.plan.backgroundHeading"),
            samples: tStatic("template.plan.samplesHeading"),
            sampleColumn: tStatic("template.plan.colSampleName"),
            procedure: tStatic("planNote.procedure"),
            procedureHint: tStatic("planNote.procedureHint"),
            outcome: tStatic("template.plan.hypothesisHeading"),
            references: tStatic("planNote.references"),
            runOverview: tStatic("planNote.runOverview"),
          };
          // 1. 計画ノート（表のセルはまだ平文）
          const { doc: planDoc, tableBlockId } = buildPlanDocument({
            plan: res.plan,
            stepNames: procedureStepNames(blocks),
            references,
            // 工程ノートと同じ置き場に入れる。計画かどうかは kind（buildPlanDocument が付ける）で決まる
            folders: generatedNoteFolders("procedure"),
            words,
            model: res.model,
          });
          const planId = await fm.handleCreateNoteFromDocument(planDoc);
          // 2. 行ごとの工程ノート（計画ノートの表から派生）
          const runNotes: { name: string; id: string }[] = [];
          for (const run of res.plan.runs) {
            setItem({ detail: `Creating ${runNotes.length + 1}/${res.plan.runs.length}...` });
            const runDoc = buildProvNoteDocument({
              title: run.name,
              blocks: buildRunBlocks(blocks, res.plan, run, words),
              sourceFetchedAt: new Date().toISOString(),
              model: res.model,
            });
            runDoc.derivedFromNoteId = planId;
            runDoc.derivedFromBlockId = tableBlockId;
            runDoc.noteContexts = generatedNoteFolders("procedure");
            runNotes.push({ name: run.name, id: await fm.handleCreateNoteFromDocument(runDoc) });
          }
          // 3. 計画ノートの表を工程ノートへの @ リンクにする
          await fm.patchNoteDocument(planId, (doc) => linkRunsInPlan(doc, tableBlockId, runNotes));
          // 4. 根拠の照合: 計画の要素ごとに、参考ノート・回答のどちらに根拠があるかを確かめて末尾に書く。
          //    開いたあとに書き換えると編集中の内容とぶつかるので、開く前に済ませる。失敗しても計画は残す
          setItem({ detail: "Checking sources..." });
          try {
            const sources = (
              await Promise.all(
                references.map(async (r) => {
                  const d = await fm.loadDoc(r.id);
                  return d ? { title: r.title, text: noteToMarkdown(d) } : null;
                }),
              )
            ).filter((x): x is { title: string; text: string } => x !== null);
            const planNow = await fm.loadDoc(planId);
            const firstRun = runNotes[0] ? await fm.loadDoc(runNotes[0].id) : null;
            const planText = [
              planNow ? `# ${res.plan.title}\n\n${noteToMarkdown(planNow)}` : "",
              firstRun ? `# ${runNotes[0].name}\n\n${noteToMarkdown(firstRun)}` : "",
            ].filter(Boolean).join("\n\n---\n\n");
            const items = await checkPlan({ sources, answer: cleanSuggestionText(answer), plan: planText, language: getGenerationLanguage() });
            if (items.length > 0) {
              await fm.patchNoteDocument(planId, (doc) =>
                appendPlanCheckSection(
                  doc,
                  items,
                  {
                    heading: tStatic("planNote.check.heading"),
                    intro: tStatic("planNote.check.intro"),
                    ok: tStatic("planNote.check.ok"),
                    needsCheck: tStatic("planNote.check.needsCheck"),
                    conflict: tStatic("planNote.check.conflict"),
                    unsupported: tStatic("planNote.check.unsupported"),
                    source: tStatic("planNote.check.source"),
                    answer: tStatic("planNote.check.answer"),
                    unknownSource: tStatic("planNote.check.unknownSource"),
                  },
                  references,
                ),
              );
            }
          } catch (err) {
            console.warn("[plan-check] 根拠の照合に失敗。計画ノートはそのまま残す", err);
          }
          setItem({ status: "success" as const, detail: undefined, result: tStatic("planNote.created", { count: String(runNotes.length) }) });
          navigateToNote(planId);
        } catch (err) {
          setItem({ status: "error" as const, result: localizeAiError(err) });
        }
      })();
    },
    [fm, navigateToNote, generatedNoteFolders],
  );
  // ノートなしのチャットに描いたパネルを、新しいノート（題「{tool} — {server}」・本文は mcpApp ブロック 1 つ）に残す。
  // 静止画は素材として保存する。作ったら既存のトーストで知らせ、「開く」で開けるようにする
  const handleKeepAppPanelAsNote = useCallback(
    async (panel: ChatAppPanel): Promise<void> => {
      const props = await buildMcpAppBlockProps(panel, fm.handleUploadAsset, getMcpServers());
      const doc = buildMcpAppNoteDocument(panel, props);
      const noteId = await fm.handleCreateNoteFromDocument(doc);
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `mcp-app-keep:${noteId}`,
            status: "success" as const,
            noteTitle: mcpAppNoteTitle(panel),
            result: tStatic("mcpApp.keptToast"),
            action: { label: tStatic("mcpApp.keptToastOpen"), onClick: () => navigateToNote(noteId) },
          },
        ],
      }));
    },
    [fm, navigateToNote],
  );
  // ノートなしのチャットの回答の中の Mermaid の図を、新しいノート（題は回答の最初の見出し、無ければ「図」・
  // 本文は diagram ブロック 1 つ）に残す。作ったら既存のトーストで知らせ、「開く」で開けるようにする
  const handleKeepDiagramAsNote = useCallback(
    async (source: string, heading: string | null): Promise<void> => {
      const title = diagramNoteTitle(heading, tStatic("diagram.defaultTitle"));
      const noteId = await fm.handleCreateNoteFromDocument(buildDiagramNoteDocument(source, title));
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `diagram-keep:${noteId}`,
            status: "success" as const,
            noteTitle: title,
            result: tStatic("diagram.keptToast"),
            action: { label: tStatic("mcpApp.keptToastOpen"), onClick: () => navigateToNote(noteId) },
          },
        ],
      }));
    },
    [fm, navigateToNote],
  );
  // ノートなしのチャットの回答の ```html を、新しいノート（題は回答の最初の見出し、無ければ「HTML の画面」・
  // 本文は htmlPreview ブロック 1 つ）に残す。作ったら既存のトーストで知らせ、「開く」で開けるようにする
  const handleKeepHtmlAsNote = useCallback(
    async (source: string, heading: string | null): Promise<void> => {
      // 名前の書き置きのある HTML はカスタムブロックのノートにする（題はブロックの名前）
      let title: string;
      let doc;
      if (isCustomBlockHtml(source)) {
        const props = await buildHtmlCustomBlockProps(source, fm.handleUploadAsset);
        title = props.tool;
        doc = buildHtmlCustomBlockNoteDocument(props);
      } else {
        title = htmlPreviewNoteTitle(heading, tStatic("htmlPreview.defaultTitle"));
        doc = buildHtmlPreviewNoteDocument(source, title);
      }
      const noteId = await fm.handleCreateNoteFromDocument(doc);
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `html-preview-keep:${noteId}`,
            status: "success" as const,
            noteTitle: title,
            result: tStatic("htmlPreview.keptToast"),
            action: { label: tStatic("mcpApp.keptToastOpen"), onClick: () => navigateToNote(noteId) },
          },
        ],
      }));
    },
    [fm, navigateToNote],
  );
  // ノートなしのチャットの回答の ```python を、新しいノート（本文は Python ブロック 1 つ）に入れる。動かさない
  const handleKeepPythonAsNote = useCallback(
    async (code: string): Promise<void> => {
      const title = tStatic("python.defaultTitle");
      const noteId = await fm.handleCreateNoteFromDocument(buildPythonNoteDocument(code, title));
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `python-keep:${noteId}`,
            status: "success" as const,
            noteTitle: title,
            result: tStatic("python.keptToast"),
            action: { label: tStatic("mcpApp.keptToastOpen"), onClick: () => navigateToNote(noteId) },
          },
        ],
      }));
    },
    [fm, navigateToNote],
  );
  // 別のピーク（素材・メモ）や全体グラフへ移るためにノートピークを畳むとき用。
  // ユーザーが「閉じた」訳ではないので履歴は積まず、URL からピークだけ落とす。
  const dropPeekFromUrl = useCallback(() => {
    const current = router.parseHash();
    if (!current.peek) return;
    router.replace({ ...current, peek: undefined });
  }, [router]);

  const handleStandaloneChatOpenAsset = useCallback((fileId: string) => {
    const target = fm.mediaIndex?.media.find((m) => m.fileId === fileId);
    if (!target) return;
    // ノートのピークを開いていたら畳んでから（チャット横グラフの素材ノードと同じ扱い）
    setListSidePeekNoteId(null);
    dropPeekFromUrl();
    setListMaterialPeekEntry(target);
  }, [fm.mediaIndex, dropPeekFromUrl]);
  const standaloneChatSourceLinks = useSourceLinks(
    fm.noteIndex,
    activeStandaloneChat?.messages.length ?? 0,
    handleStandaloneChatOpenWiki,
    handleStandaloneChatOpenNote,
    handleStandaloneChatOpenAsset,
  );

  // ノート一覧を表示する。サイドバーの「ノート」見出しと、投入口の復元レポート
  // （取り込んだノートが見える場所へ）の両方から使う共通関数。
  const showNoteList = useCallback(() => {
    closeAllViews();
    fm.setShowNoteList(true);
    setSidebarOpen(false);
    router.navigate({ view: "notes" });
    // 「ノート」見出し = 全ノート一覧なので、フォルダ絞り込みは解除する
    setSelectedFolder(null);
    setFolderContextFilter([]);
  }, [closeAllViews, fm, router]);

  // フォルダの改名（タグ付け替え）。実体は noteContexts のタグ + appdata の空フォルダ定義
  // なので、どちらも書き換える。サイドバーの FolderMenu とギャラリーの改名入口の両方から
  // 呼ばれる共通関数。
  const renameFolderEverywhere = useCallback(
    async (from: string, to: string) => {
      // ノートのタグ、メモ、素材、まだノートが無いフォルダの定義。
      // どれも子を連れて動く。ひとつでも取り残すと、同じフォルダのはずのものが
      // 古い名前に取り残されて行方不明になる
      await fm.renameNoteContextEverywhere(from, to);
      await capture.remapCaptureContextsEverywhere(from, to);
      await fm.remapMediaContextsEverywhere(from, to);
      setEmptyFolders(await renameFolderDefinition(from, to));
      // 開いていたフォルダの名前が変わったら選択も新しい名前へ移す
      if (selectedFolder === from) {
        setSelectedFolder(to);
        setFolderContextFilter([to]);
      }
      // ギャラリーのフォルダ絞り込みにも追従させる（AssetGalleryView 側の effect が拾う）
      setRenamedFolderSignal((prev) => ({ from, to, seq: (prev?.seq ?? 0) + 1 }));
    },
    [fm, capture, selectedFolder],
  );

  // フォルダの削除（タグ剥がし）。中のノートは消さない。
  const deleteFolderEverywhere = useCallback(
    async (path: string) => {
      await fm.deleteNoteContextEverywhere(path);
      await capture.remapCaptureContextsEverywhere(path, null);
      await fm.remapMediaContextsEverywhere(path, null);
      setEmptyFolders(await removeFolderDefinition(path));
      // 開いていたフォルダを消したら、全ノート表示に戻す
      if (selectedFolder === path) {
        setSelectedFolder(null);
        setFolderContextFilter([]);
      }
    },
    [fm, capture, selectedFolder],
  );

  // 全体グラフを表示する。サイドバーと、投入口の復元レポート（「グラフを見る」）の
  // 両方から使う共通関数。state 変数 showGlobalGraph と名前が衝突するため
  // showGlobalGraphView とする。
  const showGlobalGraphView = useCallback(() => {
    // 他の排他ビューを全部畳んでから全体グラフを表示する（他の onShow* と同じ作法）。
    // 左ナビの「全体グラフ」から開いたときは常に俯瞰に戻す。
    closeAllViews();
    setShowGlobalGraph(true);
    setListSidePeekNoteId(null);
    dropPeekFromUrl();
    setSidebarOpen(false);
  }, [closeAllViews, dropPeekFromUrl]);

  // 投入口モーダルを閉じる。取り込みが完了していた（done）場合は、結果に応じて
  // 続きの遷移を行う: ノート 1 件だけならそのまま開く（従来の単体インポートの動作を
  // 維持）。複数件 or 素材込みなら、まだ一覧が見えていなければ一覧を開いて見える場所へ
  // 導く。素材だけ入ったとき（notes === 0）は遷移しない — 素材ギャラリーから開いた
  // ときにギャラリーごと畳んでしまわないため。
  const handleIntakeClose = useCallback(() => {
    const wasDone = intake.state.kind === "done";
    const outcome = intake.lastOutcome;
    intake.closeIntake();
    conversationIntake.reset();
    if (wasDone && outcome) {
      if (outcome.notes === 1 && outcome.materials === 0 && outcome.lastNewId) {
        navigateToNote(outcome.lastNewId);
      } else if (outcome.notes > 0 && !fm.showNoteList) {
        showNoteList();
      }
    }
  }, [intake, conversationIntake.reset, navigateToNote, fm.showNoteList, showNoteList]);

  // 新規ノートは保存されて初めて fileId が決まる。決まった時点で URL を差し替える。
  // これが無いと、書いたノートがリロードで開かず（URL が home のまま）、
  // 「戻る」も 1 段ずれる。移動ではないので履歴は積まない（replace）。
  // 起動直後に最後のノートを自動で開く経路も同じ条件に乗る（URL 未指定のときだけ）。
  const prevFileIdForUrlRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevFileIdForUrlRef.current;
    prevFileIdForUrlRef.current = fm.activeFileId;
    if (prev === null && fm.activeFileId && !window.location.hash) {
      router.replace({ view: "editor", fileId: fm.activeFileId });
    }
  }, [fm.activeFileId, router]);

  // 検索結果からノート行をクリック / Enter したときのジャンプハンドラ。
  // source === "ai" でなくても、index 側に wikiKind があれば wiki 経路に振る
  // （古いインデックスや source 欠落エントリで Recent Notes に wiki が混入するのを防ぐ）。
  const handleComposerNoteSelect = useCallback(
    (noteId: string, source: "human" | "ai" | "skill" | undefined) => {
      setComposerPrompt("");
      composer.closeComposer();
      const entry = fm.noteIndex?.notes.find((n) => n.noteId === noteId);
      navigateToNote(source === "ai" || entry?.wikiKind ? `wiki:${noteId}` : noteId);
    },
    [composer, fm, navigateToNote],
  );

  // 検索結果のノート行を、今のノートを開いたまま横のサイドピークで開く（エディタが出ているときの
  // ノート行の既定。全画面へのジャンプは行の右端のボタンと ⇧+Enter で handleComposerNoteSelect へ）。
  // リンクの無いノートを並べて見るための入口なので、noteLinks・derived_from は記録しない。
  // 命令口が外れていたら（開いている間に画面が変わった）ジャンプに倒す
  const handleComposerNoteOpenInPeek = useCallback(
    (noteId: string, source: "human" | "ai" | "skill" | undefined) => {
      setComposerPrompt("");
      composer.closeComposer();
      const entry = fm.noteIndex?.notes.find((n) => n.noteId === noteId);
      const target = source === "ai" || entry?.wikiKind ? `wiki:${noteId}` : noteId;
      const openSidePeek = openSidePeekRef.current;
      if (openSidePeek) openSidePeek(target);
      else navigateToNote(target);
    },
    [composer, fm, navigateToNote],
  );
  // 今開いているノート自身は横に開かない（同じノートを 2 つのエディタで書くと保存が競合する）
  const activeNoteIdForPeek = fm.activeFileId?.replace(/^wiki:/, "") ?? null;
  const canOpenComposerNoteInPeek = useCallback(
    (noteId: string) => noteId !== activeNoteIdForPeek,
    [activeNoteIdForPeek],
  );

  // ─── 共有エントリを全画面で開く唯一の入口 ───
  // navigateToNote（個人ノート）の共有版。ここを通さず state だけ立てると URL も
  // 履歴も動かず、リロードや「戻る」で別の画面に着地する。
  // 例外は use-hash-router の applyRoute（popstate / 初回復元）だけ —— あそこは
  // routeActions.openSharedEntryView で state だけ立てる。
  const openSharedEntryFull = useCallback(
    (sharedId: string) => {
      if (!getSharedRoot()) return;
      closeAllViews();
      // 全画面へ移るので、開いたままのサイドピーク類は畳む（navigateToNote と同じ扱い）
      setListSidePeekNoteId(null);
      setAssetSidePeekNoteId(null);
      setListMaterialPeekEntry(null);
      setSharedEntryViewId(sharedId);
      setSidebarOpen(false);
      router.navigate({ view: "shared-entry", id: sharedId });
    },
    [closeAllViews, router],
  );

  // ─── 個人テンプレートの編集画面（features/template/template-edit.ts）───
  //
  // テンプレートの一覧（ノートの中・サイドピーク・左ナビ）の「中身を編集」から開く。
  // ノートは作らず、エディタの保存はレコードの上書きだけにする。URL は変えない
  // （テンプレートは開き直す場所を持たない。完了で元の画面へ戻る）
  //
  // 書き込みはテンプレートごとに 1 本の列に並べる（本文の自動保存・閉じたときの書き出し・
  // 連動属性・「編集前に戻す」）。どれもレコードを読んでから書くので、並べないと
  // 後から届いた古い本文が、戻した中身や新しい本文を上書きする
  const templateWritesRef = useRef(new Map<string, Promise<unknown>>());
  const enqueueTemplateWrite = useCallback(<T,>(id: string, write: () => Promise<T>): Promise<T> => {
    const prev = templateWritesRef.current.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(write);
    templateWritesRef.current.set(id, next);
    void next.finally(() => {
      if (templateWritesRef.current.get(id) === next) templateWritesRef.current.delete(id);
    }).catch(() => {});
    return next;
  }, []);
  /** エディタの書きかけを書き出させ、並んでいる書き込みが終わるまで待つ */
  const settleTemplateWrites = useCallback(async (id: string) => {
    await flushPeekSaves(templateEditDocKey(id));
    await templateWritesRef.current.get(id)?.catch(() => {});
  }, []);

  const templateEditRef = useRef(templateEdit);
  templateEditRef.current = templateEdit;
  const openUserTemplateEditor = useCallback(
    async (id: string) => {
      // 同じテンプレートを開き直しても作り直さない（書きかけが消え、戻り先も変わってしまう）
      if (templateEditRef.current?.original.id === id) return;
      // 一覧（またはその閲覧画面）から開いたら、「完了」で一覧へ戻す
      const returnToList = showTemplateListRef.current || !!templateViewRef.current;
      // 開く前に、このテンプレートの書きかけ・書き込み中を終わらせてから読む
      await settleTemplateWrites(id);
      const record = await getUserTemplate(id);
      if (!record) {
        window.alert(tStatic("template.edit.notFound"));
        return;
      }
      // 開いているノート・別のテンプレートの未保存分は、エディタが外れるときに書き出される
      closeAllViews();
      setListSidePeekNoteId(null);
      setAssetSidePeekNoteId(null);
      setListMaterialPeekEntry(null);
      setTemplateEdit({
        original: record,
        doc: userTemplateToEditDocument(record),
        editing: startTemplateEditing(record),
        session: Date.now(),
        editorKeyAtOpen: fm.editorKey,
        returnToList,
      });
      setSidebarOpen(false);
    },
    [closeAllViews, fm.editorKey, settleTemplateWrites],
  );

  // ─── 公式・共有のテンプレートの閲覧画面 ───
  const showTemplateListRef = useRef(showTemplateList);
  showTemplateListRef.current = showTemplateList;
  const templateViewRef = useRef(templateView);
  templateViewRef.current = templateView;
  // ノートを作る関数はこの後で宣言されるので、宣言のところで ref に入れる
  const handleNewNoteFromOfficialTemplateRef = useRef<(id: string) => Promise<void>>(async () => {});
  const handleSharedCreateNoteFromTemplateRef = useRef<(id: string) => Promise<boolean>>(async () => false);
  const handleNewNoteFromUserTemplateRef = useRef<(id: string) => Promise<void>>(async () => {});
  /** 読み込みの順番。続けて押したとき、先に押した分が後から届いて上書きしないように */
  const templateViewSeqRef = useRef(0);
  const openTemplateView = useCallback(
    async (src: TemplateViewSource) => {
      const seq = ++templateViewSeqRef.current;
      let loaded: LoadedTemplateView | null;
      try {
        loaded = await loadTemplateForView(src);
      } catch (e) {
        window.alert(tStatic("template.view.loadFailed", { error: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (!loaded) return; // 共有の中身が記録と合わず、見るのをやめた
      if (seq !== templateViewSeqRef.current) {
        loaded.release();
        return;
      }
      closeAllViews();
      setListSidePeekNoteId(null);
      setAssetSidePeekNoteId(null);
      setListMaterialPeekEntry(null);
      setTemplateView({
        src,
        loaded,
        editing: startTemplateViewing(loaded.attributes),
        session: Date.now(),
        editorKeyAtOpen: fm.editorKey,
      });
      setSidebarOpen(false);
    },
    [closeAllViews, fm.editorKey],
  );
  // 閲覧画面を閉じた・別のテンプレートに移ったら、見ている間だけ作った blob: URL を手放す
  useEffect(() => {
    if (!templateView) return;
    const { loaded } = templateView;
    return () => loaded.release();
  }, [templateView]);
  // 閲覧中に別のノートを開いた（closeAllViews を通らない経路）。編集画面と同じく閉じる
  useEffect(() => {
    if (templateView && fm.editorKey !== templateView.editorKeyAtOpen) setTemplateView(null);
    // 回が変わったときだけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fm.editorKey]);
  // ─── テンプレート一覧のピーク ───
  const templatePeekSeqRef = useRef(0);
  const openTemplatePeek = useCallback(async (src: TemplatePeekSource | null) => {
    const seq = ++templatePeekSeqRef.current;
    if (!src) {
      setTemplatePeek(null);
      return;
    }
    let loaded: LoadedTemplateView | null;
    try {
      loaded = await loadTemplateForView(src);
    } catch (e) {
      window.alert(tStatic("template.view.loadFailed", { error: e instanceof Error ? e.message : String(e) }));
      return;
    }
    if (!loaded) return; // 共有の中身が記録と合わず、見るのをやめた
    // ↑↓ で続けて送ったとき、先に押した分が後から届いて上書きしないように
    if (seq !== templatePeekSeqRef.current) {
      loaded.release();
      return;
    }
    setTemplatePeek({ key: templateSourceKey(src), src, loaded });
  }, []);
  // ピークを閉じた・別のテンプレートに移ったら、見ている間だけ作った blob: URL を手放す
  useEffect(() => {
    if (!templatePeek) return;
    const { loaded } = templatePeek;
    return () => loaded.release();
  }, [templatePeek]);
  // 一覧を離れたらピークも閉じる（ピークは一覧の上にだけ出す）
  useEffect(() => {
    if (!showTemplateList) {
      templatePeekSeqRef.current++;
      setTemplatePeek(null);
    }
  }, [showTemplateList]);
  /** ピークの拡大・「編集」: 自分のテンプレートは編集画面、公式・共有は全画面の閲覧画面 */
  const expandTemplatePeek = useCallback((src: TemplatePeekSource) => {
    if (src.kind === "user") void openUserTemplateEditorRef.current(src.record.id);
    else void openTemplateView(src);
  }, [openTemplateView]);

  /** 閲覧画面から一覧へ戻る */
  const closeTemplateView = useCallback(() => {
    closeAllViews();
    setShowTemplateList(true);
  }, [closeAllViews]);
  /**
   * 閲覧画面・ピークの「このテンプレートでノートを作る」。作れたら true
   * （開いている画面は、作ったノートへ移るときに閉じる）
   */
  const createNoteFromTemplateSource = useCallback(async (src: TemplatePeekSource): Promise<boolean> => {
    if (src.kind === "official") {
      setTemplateView(null);
      setShowTemplateList(false);
      await handleNewNoteFromOfficialTemplateRef.current(src.def.id);
      return true;
    }
    if (src.kind === "user") {
      setShowTemplateList(false);
      await handleNewNoteFromUserTemplateRef.current(src.record.id);
      return true;
    }
    setTemplateViewBusy(true);
    try {
      // 失敗の通知は handleSharedCreateNoteFromTemplate が出すので、ここでは握る
      if (await handleSharedCreateNoteFromTemplateRef.current(src.entry.id)) {
        setTemplateView(null);
        setShowTemplateList(false);
        return true;
      }
    } catch {
      /* 通知済み */
    } finally {
      setTemplateViewBusy(false);
    }
    return false;
  }, []);
  const createNoteFromTemplateView = useCallback(async () => {
    const current = templateViewRef.current;
    if (current) await createNoteFromTemplateSource(current.src);
  }, [createNoteFromTemplateSource]);
  /** 「複製して編集」: 自分のテンプレートに写し、その編集画面を開く（閲覧画面・ピーク共通） */
  const duplicateTemplateSource = useCallback(async (src: TemplateViewSource) => {
    setTemplateViewBusy(true);
    try {
      const out = await duplicateTemplateToUser(src, { uploadMedia: fm.handleUploadMedia });
      if (out.status === "duplicated") {
        if (out.missing > 0) window.alert(tStatic("template.view.duplicateMediaMissing", { count: String(out.missing) }));
        await openUserTemplateEditorRef.current(out.record.id);
      } else if (out.status === "tooLarge") {
        window.alert(tStatic("template.view.duplicateTooLarge", { size: String(out.totalMb), limit: String(out.limitMb) }));
      } else if (out.status === "failed") {
        window.alert(tStatic("template.view.duplicateFailed", { error: out.error }));
      }
    } finally {
      setTemplateViewBusy(false);
    }
  }, [fm.handleUploadMedia]);
  const duplicateFromTemplateView = useCallback(async () => {
    const current = templateViewRef.current;
    if (current) await duplicateTemplateSource(current.src);
  }, [duplicateTemplateSource]);
  const openUserTemplateEditorRef = useRef(openUserTemplateEditor);
  openUserTemplateEditorRef.current = openUserTemplateEditor;
  useEffect(
    () => setUserTemplateEditHandler((id) => void openUserTemplateEditorRef.current(id)),
    [],
  );
  // 編集中に別のノートを開いた（サイドバー・⌘K など、closeAllViews を通らない経路）。
  // 編集画面を残すと、開いたノートがその下に隠れるので閉じる
  useEffect(() => {
    if (templateEdit && fm.editorKey !== templateEdit.editorKeyAtOpen) setTemplateEdit(null);
    // 回が変わったときだけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fm.editorKey]);

  /** 編集の回が消えた（テンプレートが別の場所で削除された）。以後は書かずに閉じる */
  const dropMissingTemplateEdit = useCallback((editing: TemplateEditing) => {
    if (editing.discarded) return;
    editing.discarded = true;
    if (templateEditRef.current?.editing === editing) {
      setTemplateEdit(null);
      window.alert(tStatic("template.edit.notFound"));
    }
  }, []);

  /**
   * 編集画面のエディタの保存。書けたら true（エディタは「保存済み」に戻る）。
   * 捨てた回・消えたテンプレートの分は書かずに true（「未保存」のまま残すと、終了時の
   * 確認が出続ける）
   */
  const saveTemplateFromEditor = useCallback(
    (id: string, editing: TemplateEditing, doc: GraphiumDocument): Promise<boolean> =>
      enqueueTemplateWrite(id, async () => {
        const page = doc.pages[0];
        if (!page || editing.discarded) return true;
        try {
          const title = (doc.title ?? "").trim();
          const ok = await updateUserTemplate(id, {
            // 題名はエディタで変えたときだけ書く（空なら今の題名のまま）
            title: title !== editing.initialTitle.trim() ? title : "",
            page,
            attributes: editing.attributesRef.current?.() ?? editing.initialAttributes,
          });
          if (!ok) dropMissingTemplateEdit(editing);
          return true;
        } catch (e) {
          console.error("テンプレートの保存に失敗:", e);
          return false;
        }
      }),
    [enqueueTemplateWrite, dropMissingTemplateEdit],
  );

  // 編集の回が終わったら（完了・離れる・別のテンプレートを開く・戻して作り直す）、
  // 連動属性を書く。属性だけの変更はエディタの自動保存の契機にならないため。
  // 本文の書き出しと同じ列に並ぶので、古い本文で上書きすることはない
  const prevTemplateEditRef = useRef(templateEdit);
  useEffect(() => {
    const prev = prevTemplateEditRef.current;
    prevTemplateEditRef.current = templateEdit;
    if (!prev || prev.editing === templateEdit?.editing) return;
    const { original, editing } = prev;
    void enqueueTemplateWrite(original.id, async () => {
      const attributes = editing.attributesRef.current?.();
      if (editing.discarded || !attributes) return;
      await updateUserTemplateAttributes(original.id, attributes);
    }).catch((e) => console.error("テンプレートの保存に失敗:", e));
  }, [templateEdit, enqueueTemplateWrite]);

  /** 「完了」: 書きかけを書き出してから閉じる（属性は上の effect が書く） */
  const finishTemplateEdit = useCallback(async () => {
    const current = templateEditRef.current;
    if (!current) return;
    setTemplateEditBusy(true);
    try {
      await settleTemplateWrites(current.original.id);
    } catch (e) {
      console.error("テンプレートの保存に失敗:", e);
    } finally {
      setTemplateEditBusy(false);
    }
    // 待つ間に別のテンプレートへ移っていたら、そちらは閉じない
    if (templateEditRef.current?.editing !== current.editing) return;
    setTemplateEdit(null);
    // 一覧から開いたなら一覧へ戻す（直した結果を一覧で続けて見られるように）
    if (current.returnToList) setShowTemplateList(true);
  }, [settleTemplateWrites]);

  /** 「編集前に戻す」: 開いた時点の中身を書き戻し、エディタを作り直す */
  const revertTemplateEdit = useCallback(async () => {
    const current = templateEditRef.current;
    if (!current) return;
    if (!(await confirmAction(tStatic("template.edit.revertConfirm"), { destructive: true }))) return;
    const { original, editing } = current;
    setTemplateEditBusy(true);
    try {
      // この回の編集は捨てる。待つ間に打った分・外れるときの書き出しも書かない
      editing.discarded = true;
      await settleTemplateWrites(original.id);
      const reverted = await enqueueTemplateWrite(original.id, () => revertUserTemplate(original));
      if (!reverted) {
        window.alert(tStatic("template.edit.notFound"));
        setTemplateEdit((prev) => (prev?.editing === editing ? null : prev));
        return;
      }
      setTemplateEdit((prev) =>
        prev?.editing === editing
          ? {
              ...prev,
              doc: userTemplateToEditDocument(original),
              editing: startTemplateEditing(original),
              session: Date.now(),
            }
          : prev,
      );
    } catch (e) {
      console.error("テンプレートを戻せませんでした:", e);
    } finally {
      setTemplateEditBusy(false);
    }
  }, [settleTemplateWrites, enqueueTemplateWrite]);

  // ─── 共有ライブラリの提案から「このノートに取り込む」（§25b B-6）───
  //
  // 取り込みの実処理は編集画面に置いたままにする（エディタが無いと ⌘Z で戻せず、
  // ラベル / リンクのストアにも反映できない）。ここがやるのは「どこから始めるか」だけ:
  //   宛先の共有エントリ id → 手元のノート id を引き、そのノートへ移って
  //   右レールの「提案」を指名された提案で開く。
  //
  // id の解決は押したときだけ走らせる（描画のたびに手元のノートを走査しない）。
  const [proposalOpenRequest, setProposalOpenRequest] = useState<
    { noteId: string; proposalId: string; seq: number } | null
  >(null);
  const proposalRequestSeqRef = useRef(0);
  // 手元にノートが無かったときの短い案内（版トーストと同じ見え方・置き場所）
  const [sharedNotice, setSharedNotice] = useState<string | null>(null);
  const sharedNoticeTimerRef = useRef<number | null>(null);
  const showSharedNotice = useCallback((message: string) => {
    setSharedNotice(message);
    if (sharedNoticeTimerRef.current) window.clearTimeout(sharedNoticeTimerRef.current);
    sharedNoticeTimerRef.current = window.setTimeout(() => setSharedNotice(null), 4000);
  }, []);

  // 計画ノートの PROV 書き出し: 計画と工程ノート（入れ子も）を読み込み、まとめて 1 ファイルにする。
  // 開いている計画ノート自身は保存済みでなく現在の編集内容（openDoc）を使う。
  // 読み込みは幅優先で、索引で計画ノートと分かる行ノートだけ再帰する（深さは plan-flow と同じ。
  // ルートの行ノート = 0、PLAN_FLOW_MAX_DEPTH まで）。循環は processed で止める。
  const planExportingRef = useRef(false);
  const handleExportPlanProv = useCallback(async (openDoc: GraphiumDocument) => {
    const planNoteId = fm.activeFileId?.replace(/^(wiki|skill):/, "");
    const index = fm.noteIndex;
    if (!planNoteId || !index || planExportingRef.current) return;
    planExportingRef.current = true;
    try {
      const planIds = new Set(
        index.notes.filter((n) => isPlanNote(n)).map((n) => n.noteId),
      );
      const docs = new Map<string, GraphiumDocument>();
      docs.set(planNoteId, openDoc);
      const processed = new Set<string>([planNoteId]);
      let queue: { doc: GraphiumDocument; depth: number }[] = [{ doc: openDoc, depth: 0 }];
      while (queue.length > 0) {
        const next: typeof queue = [];
        for (const { doc: planDoc, depth } of queue) {
          for (const row of collectOperationRows(planDoc, index)) {
            // 通常の行（unlinked / 重複 / ごみ箱 / アーカイブ以外）だけ辿る
            if (row.state || !row.noteId) continue;
            let child = docs.get(row.noteId);
            if (!child) {
              child = (await fm.loadDoc(row.noteId)) ?? undefined;
              if (!child) continue;
              docs.set(row.noteId, child);
            }
            if (planIds.has(row.noteId) && !processed.has(row.noteId) && depth < PLAN_FLOW_MAX_DEPTH) {
              processed.add(row.noteId);
              next.push({ doc: child, depth: depth + 1 });
            }
          }
        }
        queue = next;
      }
      const identity = loadAuthorIdentity() ?? undefined;
      const notes: PlanProvExportInput["notes"] = new Map();
      for (const [noteId, doc] of docs) {
        const page = doc.pages?.[0];
        if (!page) continue;
        // Bundle を出すには documentProvenance を渡して作る必要がある
        const provDoc = generateProvDocument({
          ...pageToGeneratorInput(page),
          documentProvenance: doc.documentProvenance,
        });
        const extras = collectNoteProvExtras({
          doc,
          noteId,
          captureIndex: capture.captureIndex ?? null,
          mediaIndex: fm.mediaIndex?.media ?? null,
          identity,
          noteIndex: fm.rawNoteIndex ?? index,
          planContext: { index, planDocs: docs },
        });
        notes.set(noteId, { provDoc, title: doc.title || noteId, page, extras });
      }
      const jsonLd = buildPlanProvJsonLd({ planNoteId, index, docs, notes });
      const blob = new Blob([JSON.stringify(jsonLd, null, 2)], { type: "application/ld+json" });
      await downloadBlob(blob, `${(openDoc.title || planNoteId).replace(/[/\\?%*:|"<>]/g, "_")}.plan.jsonld`);
    } catch (err) {
      console.error("[plan-prov-export]", err);
      showSharedNotice(t("prov.exportPlanFailed"));
    } finally {
      planExportingRef.current = false;
    }
  }, [fm.activeFileId, fm.noteIndex, fm.rawNoteIndex, fm.loadDoc, fm.mediaIndex, capture.captureIndex, showSharedNotice]);

  const handleAdoptProposalInNote = useCallback(
    (input: { proposalId: string; targetId: string }) => {
      void (async () => {
        // 走査は最近さわった順（当たりが早い）。ゴミ箱のノートは対象にしない
        const noteIds = [...fm.files]
          .filter((f) => !fm.trashedIdSet.has(f.id))
          .sort((a, b) => (b.modifiedTime ?? "").localeCompare(a.modifiedTime ?? ""))
          .map((f) => f.id);
        const noteId = await resolveSharedNoteId(input.targetId, {
          noteIds,
          loadNote: fm.loadDoc,
          hasNote: (id) => fm.files.some((f) => f.id === id),
        });
        if (!noteId) {
          // 別の端末で共有したノート / 共有だけ受け取った他人のノート。
          // 移動はせず、その場で短く伝える
          showSharedNotice(tStatic("proposal.adopt.noteMissingToast"));
          return;
        }
        proposalRequestSeqRef.current += 1;
        setProposalOpenRequest({
          noteId,
          proposalId: input.proposalId,
          seq: proposalRequestSeqRef.current,
        });
        // ノート遷移は navigateToNote が唯一の入口（URL と履歴もここで動く）
        navigateToNote(noteId);
      })();
    },
    [fm, navigateToNote, showSharedNotice],
  );

  // ─── 共有エントリへの操作（Library / 全画面の両方から使う） ───
  // 以前は SharedLibraryView の JSX に直接書いていたが、全画面（SharedNoteView）でも
  // 同じ操作を出すため関数に切り出した。挙動を 2 箇所に持つと、片方だけ直したときに
  // 「一覧では成功するが全画面では黙って失敗する」ようなズレが生まれる。

  const handleSharedForkNote = useCallback(async (sharedId: string) => {
    // 失敗は throw で呼び出し側に伝える。黙って return すると、
    // プロセスタブの派生ボタン（onForkProcess）が成否を判定できず
    // 「何も起きていないのに成功したように見える」状態になる
    // fork 元はそのエントリがある共有フォルダから読む
    const root = getSharedEntryRoot(sharedId);
    if (!root) throw new Error("Shared root is not configured.");
    // 表の行のつながりのうち、この端末に無いノート（共有した人の手元のノート）を指すものは外す。
    // 写した計画の行から、自分の記録を始められるようにする
    const localNoteIds = new Set(fm.files.map((f) => f.id));
    const result = await forkSharedNote(sharedId, { root, isLocalNote: (id) => localNoteIds.has(id) });
    if (!result.ok) {
      alert(`Fork failed: ${result.error}`);
      throw new Error(result.error);
    }
    // Phase 2c-2: shared-blob: 参照を自分のローカルメディアに materialize
    let docToSave = result.doc;
    const extraBlobs = (result.original.extra as { blobs?: BlobRef[] } | undefined)?.blobs;
    const blobRoot = getBlobRoot(root);
    if (Array.isArray(extraBlobs) && extraBlobs.length > 0 && blobRoot) {
      const blobProvider = new LocalFolderBlobProvider(blobRoot);
      const materialized = await materializeSharedBlobs(result.doc, {
        blobs: extraBlobs,
        fetchBytes: (ref) => blobProvider.get(ref),
        uploadMedia: async (file) => ({ url: await fm.handleUploadMedia(file) }),
      });
      docToSave = materialized.doc;
      if (materialized.missing.length > 0) {
        alert(
          `Forked, but ${materialized.missing.length} embedded media could not be restored from blob root. They appear as broken references in the new note.`,
        );
      }
    }
    // fork の初回リビジョンの prov:used に元の共有エントリを残す
    // （テンプレートからの新規ノートと同じ作法。fork だけ来歴が繋がらない状態を解消する）
    const newFileId = await fm.handleCreateNoteFromImport(docToSave, {
      sources: [`shared:${sharedId}`],
      // fork は共有した人の幅のまま（設定「新しいノートを A4 の幅で始める」は当てない）
      widthFromSettings: false,
    });
    // 「変更の提案」の 3 者比較の土台として、fork した時点の本文を手元に控える。
    // 失敗しても fork は成立している（控えが無ければ 2 者比較に落ちるだけ）
    await saveForkBase(newFileId, {
      sharedId: result.original.id,
      hash: result.original.hash,
      body: result.body,
    });
    setShowGlobalGraph(false);
    navigateToNote(newFileId);
  }, [fm, navigateToNote]);

  const handleSharedForkKnowledge = useCallback(async (sharedId: string) => {
    const root = getSharedEntryRoot(sharedId);
    if (!root) return;
    const result = await forkSharedKnowledge(sharedId, { root });
    if (!result.ok) {
      alert(`Fork failed: ${result.error}`);
      return;
    }
    // ノート fork と同様、埋め込みメディアの shared-blob: 参照を materialize
    let docToSave = result.doc;
    const extraBlobs = (result.original.extra as { blobs?: BlobRef[] } | undefined)?.blobs;
    const blobRoot = getBlobRoot(root);
    if (Array.isArray(extraBlobs) && extraBlobs.length > 0 && blobRoot) {
      const blobProvider = new LocalFolderBlobProvider(blobRoot);
      const materialized = await materializeSharedBlobs(result.doc, {
        blobs: extraBlobs,
        fetchBytes: (ref) => blobProvider.get(ref),
        uploadMedia: async (file) => ({ url: await fm.handleUploadMedia(file) }),
      });
      docToSave = materialized.doc;
      if (materialized.missing.length > 0) {
        alert(
          `Forked, but ${materialized.missing.length} embedded media could not be restored from blob root. They appear as broken references in the new page.`,
        );
      }
    }
    const newWikiId = await fm.handleCreateWikiFile(docToSave);
    setShowGlobalGraph(false);
    navigateToNote(`wiki:${newWikiId}`);
  }, [fm, navigateToNote]);

  // テンプレートから新規ノート。fork（記録のコピー）とは別物で、
  // 雛形として本文・ラベル・表のふるまいだけを引き継ぐ。
  // 由来は doc.templateFrom と初回リビジョンの prov:used（shared:<id>）に残す
  // 戻り値: ノートを作ったら true、利用者が確認を断って作らなかったら false（失敗は通知して投げ直す）
  const handleSharedCreateNoteFromTemplate = useCallback(async (sharedId: string): Promise<boolean> => {
    // 失敗はすべてここで通知してから投げ直す。
    // なぜ try で全体を包むか: 本文の読み出し（共有ルート未設定・I/O）や
    // JSON の破損は例外で来るため、囲まないと呼び出し側の catch が
    // busy 表示を戻すだけになり、ユーザーには「押しても何も起きない」
    // としか見えない（挿入経路・fork と同じく必ずメッセージを出す）
    try {
      const entry = getSharedLibrarySnapshot().entries.find((e) => e.id === sharedId);
      if (!entry) throw new Error(tStatic("library.templateNotFound"));
      const { body, verified } = await readSharedEntryBody(entry);
      if (!verified) {
        // hash 不一致 = 共有元が壊れている / 想定外に書き換わっている。
        // 本文自体は読めるので、作るかどうかは利用者に決めさせる
        if (!(await confirmAction(tStatic("library.templateHashMismatchConfirm")))) return false;
      }
      const template = deserializeTemplate(new TextDecoder().decode(body));
      const extraTitle = (entry.extra as { title?: unknown } | undefined)?.title;
      const title =
        typeof extraTitle === "string" && extraTitle.trim()
          ? extraTitle
          : template.name || tStatic("library.untitled");
      let doc = buildDocumentFromTemplate(template, {
        title,
        templateFrom: {
          sharedId: entry.id,
          hash: entry.hash,
          title,
          usedAt: new Date().toISOString(),
        },
      });
      // shared-blob: 参照を自分のローカルメディアへ（fork と同じ経路）
      const extraBlobs = (entry.extra as { blobs?: BlobRef[] } | undefined)?.blobs;
      const blobRoot = getBlobRoot(getSharedEntryRoot(sharedId));
      if (Array.isArray(extraBlobs) && extraBlobs.length > 0 && blobRoot) {
        const blobProvider = new LocalFolderBlobProvider(blobRoot);
        const materialized = await materializeSharedBlobs(doc, {
          blobs: extraBlobs,
          fetchBytes: (ref) => blobProvider.get(ref),
          uploadMedia: async (file) => ({ url: await fm.handleUploadMedia(file) }),
        });
        doc = materialized.doc;
        if (materialized.missing.length > 0) {
          alert(
            tStatic("library.createFromTemplateMediaMissing", {
              count: String(materialized.missing.length),
            }),
          );
        }
      }
      const newFileId = await fm.handleCreateNoteFromImport(doc, {
        sources: [`shared:${sharedId}`],
      });
      setShowGlobalGraph(false);
      navigateToNote(newFileId);
      return true;
    } catch (e) {
      alert(
        tStatic("library.createFromTemplateFailed", {
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      // 投げ直して呼び出し側（表の行）にも失敗を伝える。握ると
      // 成否で分岐したい将来の呼び出し元が誤判定する
      throw e;
    }
  }, [fm, navigateToNote]);

  // 組み込み・個人テンプレートから新規ノート（共有と同じく handleCreateNoteFromImport で作って開く）。
  // 画像などの素材は個人テンプレートでは同じ保存先の URL のままなので実体化は要らない
  const [newNoteTemplatePickerOpen, setNewNoteTemplatePickerOpen] = useState(false);
  const newNoteFromTemplateDeps = useMemo(
    () => ({
      createNote: (doc: GraphiumDocument) => fm.handleCreateNoteFromImport(doc),
      openNote: (noteId: string) => {
        setShowGlobalGraph(false);
        navigateToNote(noteId);
      },
    }),
    [fm, navigateToNote],
  );
  const handleNewNoteFromOfficialTemplate = useCallback(async (templateId: string) => {
    try {
      await createNoteFromOfficialTemplate(templateId, newNoteFromTemplateDeps);
    } catch (e) {
      alert(tStatic("library.createFromTemplateFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  }, [newNoteFromTemplateDeps]);
  // テンプレートの閲覧画面（上で宣言）から呼ぶため、最新の関数を ref で渡す
  handleNewNoteFromOfficialTemplateRef.current = handleNewNoteFromOfficialTemplate;
  handleSharedCreateNoteFromTemplateRef.current = handleSharedCreateNoteFromTemplate;
  const handleNewNoteFromUserTemplate = useCallback(async (id: string) => {
    try {
      const noteId = await createNoteFromUserTemplate(id, newNoteFromTemplateDeps);
      if (!noteId) alert(tStatic("library.templateNotFound"));
    } catch (e) {
      alert(tStatic("library.createFromTemplateFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  }, [newNoteFromTemplateDeps]);
  handleNewNoteFromUserTemplateRef.current = handleNewNoteFromUserTemplate;

  const handleSharedUnshare = useCallback(async (entry: SharedEntry) => {
    const author = loadAuthorIdentity();
    // 共有解除は、そのエントリがある共有フォルダに対して行う
    const root = getSharedEntryRoot(entry.id);
    if (!author || !root) {
      alert("Identity not registered or shared root not configured.");
      return;
    }
    const result = await unshareEntry(entry.id, {
      root,
      author,
      // 他の共有フォルダと置き場を共有していれば片付けない（そちらがまだ使っているかもしれない）
      blobRoot: getBlobRootForCleanup(root) ?? undefined,
    });
    if (!result.ok) {
      alert(`Unshare failed: ${result.error}`);
      return;
    }
    notifySharedLibraryChanged();
  }, []);

  // 共有ノート内の画像・ファイル（extra.blobs）を自分の素材として取り込む。
  // fork の materialize と同じ経路（blob root から bytes → mime sniff → 自分の MediaProvider）。
  // blob root 未設定なら呼び出し側で undefined を渡し、表側で操作を無効化させる
  const handleSharedImportBlob = useCallback(async (parent: SharedEntry, blob: BlobRef) => {
    const blobRoot = getBlobRoot(getSharedEntryRoot(parent.id));
    // 置き場は共有フォルダごと。このエントリのフォルダに無ければ、黙らずに理由を出す
    if (!blobRoot) {
      alert(tStatic("library.importBlobFailed", { error: tStatic("share.noBlobRootPreview") }));
      return;
    }
    try {
      const bytes = await new LocalFolderBlobProvider(blobRoot).get(blob);
      const mime = sniffMimeType(bytes);
      const filename =
        blob.filename ||
        `shared-${blob.hash.replace(/[^a-z0-9]/gi, "").slice(0, 12)}.${extensionForMime(mime)}`;
      const file = new File([bytes as BlobPart], filename, { type: mime });
      await fm.handleUploadMedia(file);
      alert(tStatic("library.importBlobDone", { name: filename }));
    } catch (e) {
      alert(tStatic("library.importBlobFailed", { error: String(e) }));
    }
  }, [fm]);

  // 引用カードの「開く」→ 該当エントリを全画面で開く。
  // 共有ビューはアプリレベルなのでコールバックもアプリ単位で 1 個登録する。
  useEffect(() => {
    setSharedEntryOpenCallback((sharedId) => openSharedEntryFull(sharedId));
    return () => setSharedEntryOpenCallback(null);
  }, [openSharedEntryFull]);

  // Cmd+K の検索結果から画像行を選んだときのハンドラ。
  // ノートへ飛ばさず素材の一覧（画像タブ）へ移り、その画像をサイドピークで開いた状態にする。
  // 1 枚の画像は複数ノートで使われうるし、どのノートにも貼られていないこともあるので、
  // 行き先は素材そのものが正しい。使っているノートはサイドピークから辿れる。
  // fullMode: false = 一覧を残したまま右に開く（グラフからの導線は Full view を使う）。
  const handleComposerMediaSelect = useCallback(
    (entry: MediaIndexEntry) => {
      setComposerPrompt("");
      composer.closeComposer();
      closeAllViews();
      fm.setActiveAssetType(displayTypeOf(entry));
      setFocusedMaterial({ fileId: entry.fileId, fullMode: false });
      setSidebarOpen(false);
      router.navigate({ view: "assets", mediaType: displayTypeOf(entry) });
    },
    [composer, fm, closeAllViews, router],
  );

  // 検索結果の素材行を、今のノートを開いたまま横の素材サイドピークで開く（エディタが出ているときの
  // 素材行の既定。ノートの中の @素材 をクリックしたときと同じピーク）。素材ギャラリーへ移るのは
  // 行の右端のボタンと ⇧+Enter で handleComposerMediaSelect へ。命令口が外れていたらギャラリーに倒す
  const handleComposerMediaOpenInPeek = useCallback(
    (entry: MediaIndexEntry) => {
      const openMaterialPeek = openMaterialPeekRef.current;
      if (!openMaterialPeek) {
        handleComposerMediaSelect(entry);
        return;
      }
      setComposerPrompt("");
      composer.closeComposer();
      openMaterialPeek(entry);
    },
    [composer, handleComposerMediaSelect],
  );

  // Cmd+K の共有欄から共有エントリを選んだとき。
  // fork はせず、引用カードの「開く」と同じ経路で該当エントリを全画面表示する
  // （中身を確かめてから fork するか引用するかを決められる）。
  const handleComposerSharedSelect = useCallback(
    (entry: SharedEntry) => {
      setComposerPrompt("");
      composer.closeComposer();
      openSharedEntry(entry.id);
    },
    [composer],
  );

  // Cmd+K の共有欄から引用カードを今のノートに挿す。
  // エディタ実体は NoteEditorInner の中なので命令口（ref）越しに呼ぶ。
  const handleComposerSharedInsertCitation = useCallback(
    (entry: SharedEntry) => {
      setComposerPrompt("");
      composer.closeComposer();
      composerInsertSharedRef.current?.([entry]);
    },
    [composer],
  );

  // memo:<captureId> ソース（wiki の派生元・グラフノード・References の @ラベル）を
  // 「その場」の素材サイドピークでプレビューする（pdf:/url: ソースと同じ流儀）。
  // エディタ表示中は openMaterialPeekRef 経由でエディタ内ピーク、
  // リスト・全体グラフ文脈ではリスト用素材ピークに出す。
  // メモが削除済みのときだけメモ一覧へ遷移する（そこで存在しないことが分かる）。
  const handleOpenMemoSource = useCallback((captureId: string) => {
    const cap = capture.captureIndex?.captures?.find((c) => c.id === captureId);
    if (!cap) {
      setListSidePeekNoteId(null);
      closeAllViews();
      setShowMemos(true);
      setSidebarOpen(false);
      router.navigate({ view: "memos" });
      return;
    }
    const entry = buildMemoPeekEntry(cap);
    if (openMaterialPeekRef.current) {
      openMaterialPeekRef.current(entry);
    } else {
      // ノートピークと素材ピークを同時に開かない（既存の onOpenMaterialPeek と同じ扱い）
      setListSidePeekNoteId(null);
      dropPeekFromUrl();
      setListMaterialPeekEntry(entry);
    }
  }, [capture.captureIndex, closeAllViews, router]);

  // Cmd+K のメモ欄からメモを選んだとき。memo: ソースを開くのと同じピークに出す
  // （エディタ表示中はノートの横、それ以外は一覧側の素材ピーク）。
  const handleComposerMemoSelect = useCallback(
    (entry: { id: string }) => {
      setComposerPrompt("");
      composer.closeComposer();
      handleOpenMemoSource(entry.id);
    },
    [composer, handleOpenMemoSource],
  );

  // 出典照合（Source check, v1.1）— 出典を開く（SourceCheckDetailSection の onOpenSource）。
  // parseClaimSourceId を先に判定してから parseExternalSource に進む（"claim:" は
  // network-graph/external-source.ts のプレフィックス一覧に無い、出典照合専用の合成 ID のため）。
  // ノートは blockId が分かっても該当ブロックへスクロールする仕組みが既存に無いため、
  // ノートを開くところまでで止める（未実装。理由は最終報告を参照）。
  // openNote を渡すと、ノート・知見はその開き方で開く（サイドピーク内の文脈欄から
  // 開くとき、同じピークの中で開き直すため）。素材・URL・メモの開き先は変わらない。
  const handleOpenSourceCheckSource = useCallback(
    (sourceId: string, _blockId?: string, openNote?: (noteId: string) => void, at?: SourceCheckOpenAt) => {
      const openTarget = (target: string) => {
        if (openNote) {
          openNote(target);
          return;
        }
        const openSidePeek = openSidePeekRef.current;
        if (openSidePeek) openSidePeek(target);
        else navigateToNote(target);
      };
      const claimId = parseClaimSourceId(sourceId);
      if (claimId !== null) {
        openTarget(`wiki:${claimId}`);
        return;
      }
      const ext = parseExternalSource(sourceId);
      if (ext) {
        if (ext.kind === "url") {
          // リンクした素材（置き場のファイル）の URL はブラウザへ渡さない
          if (!isPlaceUrl(ext.key)) void openExternalUrl(ext.key);
          return;
        }
        if (ext.kind === "memo") {
          handleOpenMemoSource(ext.key);
          return;
        }
        if (ext.kind === "pdf" || ext.kind === "document" || ext.kind === "conversation") {
          const entry = fm.mediaIndex?.media.find((m) => m.fileId === ext.key);
          if (!entry) return;
          // PDF は照合済みの抜粋の文へ送る（無ければページへ。どちらも無ければ頭から）
          const focus = ext.kind === "pdf" ? focusFromSourceCheck(`check:${sourceId}:${Date.now()}`, at) : undefined;
          if (openMaterialPeekRef.current) {
            openMaterialPeekRef.current(entry, focus);
          } else {
            setListSidePeekNoteId(null);
            dropPeekFromUrl();
            setListMaterialPeekFocus(focus ? { fileId: entry.fileId, focus } : null);
            setListMaterialPeekEntry(entry);
          }
          return;
        }
        // chat: は元チャットへの参照キーを持たないため開けない（仕様どおり no-op）。
        return;
      }
      // 通常ノート。ただし Wiki ページ ID（derivedFromNotes に生 ID で入りうる）は
      // "wiki:" を付けないと通常ノートとして誤って開いてしまう
      // （WikiBanner.tsx の resolveDerivedEntries / resolveRelatedAtomEntries と同じ区別）。
      openTarget(fm.wikiMetas.has(sourceId) ? `wiki:${sourceId}` : sourceId);
    },
    [fm.mediaIndex, fm.wikiMetas, handleOpenMemoSource, navigateToNote, dropPeekFromUrl],
  );

  // サイドピークで開いた知見・洞察・トピックの本文下に出す文脈欄。フル画面の
  // contextDrawerSlot と同じ部品・同じハンドラ（照合の実行・確認・消去、出典を開く）を使う。
  // 違いは「リンク先をどこで開くか」だけで、ピークの中で開き直す（openNote）。
  // 照合・消去の保存は fm.handleSaveWikiFile が doc キャッシュと wikiMetas を更新し、
  // ピークはキャッシュ側の wikiMeta を読むので、開いたまま結果が反映される。
  const renderPeekWikiContext = ({ wikiId, wikiMeta, sourceCheckStale, openNote }: PeekWikiContextArgs) => (
    <>
    {typeof wikiMeta.topicMarkdown === "string" && (
      <SourceDriftNotice
        pageKey={`${wikiId}:${wikiMeta.lastIngestedAt ?? ""}`}
        loadSourceDrift={() => loadSourceDriftFor(wikiId)}
        titleOf={sourceDriftTitleOf}
        onReread={(sourceId) => { void ingestNoteIds([sourceId]); }}
      />
    )}
    <WikiContextDrawer
      wikiMeta={wikiMeta}
      noteIndex={fm.noteIndex}
      mediaIndex={fm.mediaIndex}
      archived={fm.archivedIdSet.has(wikiId)}
      onNavigateNote={openNote}
      onOpenMemo={handleOpenMemoSource}
      onClearWorldValidity={
        featureFlags.worldGrounding ? () => void handleClearWorldValidity(wikiId) : undefined
      }
      wikiId={wikiId}
      allWikiMetas={fm.wikiMetas}
      worldGroundingEnabled={featureFlags.worldGrounding ?? true}
      onRunSourceCheck={aiUiEnabled ? () => void sourceCheck.runOne(wikiId) : undefined}
      onDismissSourceCheck={() => void sourceCheck.dismiss(wikiId)}
      onClearSourceCheck={() => void sourceCheck.clear(wikiId)}
      onOpenSourceCheckSource={(sourceId, blockId, at) => handleOpenSourceCheckSource(sourceId, blockId, openNote, at)}
      sourceCheckSourceTitles={
        wikiMeta.sourceCheck
          ? resolveSourceCheckTitles(wikiMeta.sourceCheck.entries, {
              noteIndex: fm.noteIndex,
              mediaIndex: fm.mediaIndex,
              wikiMetas: fm.wikiMetas,
            })
          : undefined
      }
      sourceCheckStale={sourceCheckStale}
      sourceCheckRunning={sourceCheck.runningDocId === wikiId || sourceCheck.batchRunning}
      onWriteRationale={openRationalePromptForWiki}
      onUpdateWikiMeta={(patch) => void updateWikiMetaPatch(wikiId, patch)}
    />
    </>
  );

  // 食い違いの節で引用に添える資料の日付（ノートは資料の日付、無ければ作成日。論文は出どころ情報の年）。
  // 2012 年の論文を今日ノートにしても 2026 年の資料に見えないよう、資料の日付を先に見る。
  // トピックの組み立て（wiki-service）が引く。ノート一覧・素材一覧が変わるたびに渡し直す
  useEffect(() => {
    const notes = new Map((fm.noteIndex?.notes ?? []).map((n) => [n.noteId, n.sourceDate ?? n.createdAt]));
    const media = new Map((fm.mediaIndex?.media ?? []).map((m) => [m.fileId, m.sourceInfo?.year]));
    setSourceDateLookup((sourceId) => {
      const ext = parseExternalSource(sourceId);
      if (ext) {
        if (ext.kind !== "pdf" && ext.kind !== "document") return undefined;
        const year = media.get(ext.key);
        return year ? String(year) : undefined;
      }
      const created = notes.get(sourceId);
      return created ? created.slice(0, 10) : undefined;
    });
    return () => setSourceDateLookup(null);
  }, [fm.noteIndex, fm.mediaIndex]);

  // 資料 id → { resolveSource, resolveSourceTitle } の解決経路（出典照合と同じ入口）。
  // runSourceTopicStageForNoteApp・話題の統合・話題の手動再生成が共通して使う。
  const buildTopicSourceResolvers = useCallback(() => {
    const resolveDeps = buildSourceCheckResolveDeps({
      noteIndex: fm.noteIndex,
      rawNoteIndex: fm.rawNoteIndex,
      mediaIndex: fm.mediaIndex,
      captureIndex: capture.captureIndex ?? null,
      wikiFiles: fm.wikiFiles,
      wikiMetas: fm.wikiMetas,
      getCachedDoc: fm.getCachedDoc,
      loadDoc: fm.loadDoc,
      saveWikiFile: fm.handleSaveWikiFile,
    });
    return {
      resolveSource: async (sourceId: string) => {
        const resolved = await resolveSourceText(sourceId, resolveDeps);
        if (!resolved.ok) return undefined;
        return { title: resolved.title ?? sourceId, text: resolved.text };
      },
      // 過去の資料は改訂のたびに全文（PDF 抽出等）を読み直さず、まずタイトルだけ
      // 安く引く（出典照合と同じ解決経路）。引けなければ resolveSource にフォールバックする。
      resolveSourceTitle: (sourceId: string) =>
        resolveSourceCheckTitles([{ sourceId } as SourceCheckEntry], {
          noteIndex: fm.noteIndex,
          mediaIndex: fm.mediaIndex,
          wikiMetas: fm.wikiMetas,
        })[sourceId],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fm, capture.captureIndex]);

  // 書いたあとで資料（ノート）から消えた一節を、ページを開いたときに確かめる（AI は使わない）。
  // 書いたあとで更新されたノートだけ本文を読み、引用した一節がまだあるかを照らす（source-drift.ts）
  const loadSourceDriftFor = useCallback(async (wikiId: string): Promise<SourceDrift[]> => {
    const doc = fm.getCachedDoc(`wiki:${wikiId}`) ?? (await fm.loadDoc(`wiki:${wikiId}`));
    if (!doc) return [];
    const modified = new Map<string, string>();
    for (const n of fm.noteIndex?.notes ?? []) {
      // アプリの外での編集（ファイルの更新日時）も拾う。どちらか新しい方
      const a = n.modifiedAt;
      const b = n.fileModifiedAt;
      modified.set(n.noteId, b && (!a || b > a) ? b : a);
    }
    const { resolveSource } = buildTopicSourceResolvers();
    return findSourceDrift(doc, (id) => modified.get(id), async (id) => (await resolveSource(id))?.text);
  }, [fm, buildTopicSourceResolvers]);
  const sourceDriftTitleOf = (sourceId: string) =>
    fm.noteIndex?.notes.find((n) => n.noteId === sourceId)?.title ?? sourceId;

  // 知見とトピックを結ぶ段の候補の一覧。取り込みの途中でも新しい状態を見るよう fmRef から読む。
  // ゴミ箱・アーカイブは除く（Asterism への書き出しと同じ範囲）
  const listClaimTopicLinkEntries = useCallback((): ClaimTopicLinkEntry[] => {
    const cur = fmRef.current;
    const hidden = new Set(
      (cur.rawNoteIndex?.notes ?? []).filter((n) => n.deletedAt || n.archivedAt).map((n) => n.noteId),
    );
    const entries: ClaimTopicLinkEntry[] = [];
    for (const [id, meta] of cur.wikiMetas) {
      if (hidden.has(id) || (meta.kind !== "claim" && meta.kind !== "topic")) continue;
      entries.push({ id, kind: meta.kind, derivedFromNotes: meta.derivedFromNotes, topicIds: meta.topicIds });
    }
    return entries;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // そのトピックに結ばれた知見（統合のとき統合先へ付け替える対象）
  const claimIdsLinkedToTopic = useCallback((topicId: string): string[] => {
    const ids: string[] = [];
    for (const [id, meta] of fmRef.current.wikiMetas) {
      if (meta.kind === "claim" && meta.topicIds?.includes(topicId)) ids.push(id);
    }
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 結ぶ段の結果を操作ログに残す（検査で捨てた答えの数もここに残る）
  const recordClaimTopicLinkResult = useCallback((linkResult: ClaimTopicLinkResult, sourceTitle: string) => {
    if (linkResult.calls === 0 || linkResult.aborted) return;
    if (linkResult.failureError !== undefined) {
      console.warn("知見とトピックを結べなかった:", sourceTitle, linkResult.failureError);
      return;
    }
    if (linkResult.linkedClaims === 0 && linkResult.rejected === 0 && linkResult.saveFailed === 0) return;
    wikiLog.append(
      "cross-update",
      [],
      `Linked ${linkResult.linkedClaims}/${linkResult.claimsJudged} claim(s) to topics from source "${sourceTitle}"`,
      {
        sourceId: linkResult.sourceId,
        links: linkResult.links,
        rejected: linkResult.rejected,
        alreadyLinked: linkResult.alreadyLinked,
        saveFailed: linkResult.saveFailed,
      },
    ).catch(() => {});
  }, []);

  // 既存の知見をトピックに結ぶ一括処理（設定の手入れ）。控えは vault のアプリ付随データに残す
  const claimTopicLinkBackfill = useMemo(() => {
    const readCheckpoint = async () => parseClaimTopicLinkCheckpoint(
      await readAppDataFile<unknown>(CLAIM_TOPIC_LINK_CHECKPOINT_KEY, CLAIM_TOPIC_LINK_CHECKPOINT_FILE),
    );
    return {
      plan: async () => {
        const { calls, claims, alreadyJudged } = planClaimTopicLinkBackfill(listClaimTopicLinkEntries(), await readCheckpoint());
        return { calls, claims, alreadyJudged };
      },
      run: async (
        onProgress: (progress: { done: number; total: number; linkedClaims: number }) => void,
        signal: AbortSignal,
      ) => {
        if (!ensureAgentConfigured()) return null;
        const checkpoint = await readCheckpoint();
        const cur = fmRef.current;
        const result = await runClaimTopicLinkBackfill(planClaimTopicLinkBackfill(listClaimTopicLinkEntries(), checkpoint), {
          listEntries: listClaimTopicLinkEntries,
          loadDoc: cur.loadDoc,
          getCachedDoc: cur.getCachedDoc,
          // topicIds だけの保存。索引の組み直し（全 Wiki の読み直し）を起こさない
          handleSaveWikiFile: (wikiId, doc) => cur.handleSaveWikiFile(wikiId, doc, { metadataOnly: true }),
          judge: (claims, topics, judgeSignal) => judgeClaimTopicLinks(claims, topics, undefined, judgeSignal),
          checkpoint,
          saveCheckpoint: (next) => writeAppDataFile(CLAIM_TOPIC_LINK_CHECKPOINT_KEY, CLAIM_TOPIC_LINK_CHECKPOINT_FILE, next),
          onProgress,
          signal,
          log: (...args: unknown[]) => console.warn(...args),
        });
        if (result.calls > 0) {
          wikiLog.append("cross-update", [], `Linked ${result.linkedClaims} existing claim(s) to topics`, {
            calls: result.calls,
            links: result.links,
            rejected: result.rejected,
            failedSources: result.failedSources,
            aborted: result.aborted,
          }).catch(() => {});
        }
        return {
          done: result.done,
          total: result.total,
          linkedClaims: result.linkedClaims,
          calls: result.calls,
          failedSources: result.failedSources,
          aborted: result.aborted,
          stoppedByFailures: result.stoppedByFailures,
          ...(result.failureError !== undefined ? { failureReason: localizeAiError(result.failureError) } : {}),
        };
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listClaimTopicLinkEntries]);

  // 話題（topic）の段（新形式・資料を直接読む）を note-app のファイル操作・ログに配線する
  // 共通ラッパー。同じキュー（topicStageQueueRef）で直列化する
  // ── 両方が同じ「既存話題スナップショットの古さ」問題を持つため。
  const runSourceTopicStageForNoteApp = useCallback(
    (
      sources: SourceTopicStageInput[],
      options?: {
        /** 取り込みの中断シグナル。窓ループの合間で見る（既存の呼び出し側は省略可） */
        signal?: AbortSignal;
        /** 窓ごとの進捗通知（資料が複数窓に分かれたときだけ呼ばれる） */
        onWindowProgress?: (p: { sourceId: string; windowIndex: number; windowTotal: number }) => void;
        /**
         * 資料の中の進み具合（読んでいる・トピックを何枚中何枚書いた・知見を結んでいる）。
         * 段のあとの「知見をトピックに結ぶ」も AI を呼ぶので linking として知らせる
         */
        onStageProgress?: (p: SourceTopicBackfillStageProgress) => void;
        /** キューの順番が来て、この呼び出しのトピック段が動き始めたときに呼ばれる */
        onStart?: () => void;
        /**
         * 順番が来てから資料を読む（sources の代わり）。待ち行列が長いときに、全部の本文を
         * 抱えたまま待たないため。空配列を返したら何もしない
         */
        loadSources?: () => Promise<SourceTopicStageInput[]>;
      },
    ) => {
      const run = topicStageQueueRef.current.then(async () => {
        options?.onStart?.();
        const stageSources = options?.loadSources ? await options.loadSources() : sources;
        // sourceIds（新形式トピックの derivedFromNotes）はキャッシュ済みドキュメントから
        // 拾えるものだけ入れる（oneLiner と同じ理由 — 未ロードの話題を強制ロードしない）。
        // runSourceTopicStage が「今回の資料を既に引用済みのトピック」を機械的に見つけ、
        // ルーターの判断に関係なく改訂対象へ含めるために使う。
        // answer（回答ページ）も振り分け対象に含める（決定事項）。ルーターには kind で
        // 「回答ページ」と分かるように渡す。
        const existingTopicRefs: ExistingTopicRef[] = (fm.noteIndex?.notes ?? [])
          .filter((n) => n.source === "ai" && (n.wikiKind === "topic" || n.wikiKind === "answer"))
          .map((n) => {
            const doc = fm.getCachedDoc(`wiki:${n.noteId}`);
            const oneLiner = doc ? extractTopicOneLiner(doc) : "";
            const sourceIds = doc?.wikiMeta?.derivedFromNotes;
            return {
              id: n.noteId,
              title: n.title,
              ...(oneLiner ? { oneLiner } : {}),
              ...(sourceIds && sourceIds.length > 0 ? { sourceIds } : {}),
              ...(n.wikiKind === "answer" ? { kind: "answer" as const } : {}),
              // 種類（topicType）をルーターに見せる。未分類は [type: unset] として改訂時に付けさせる
              ...(fm.wikiMetas.get(n.noteId)?.topicType ? { topicType: fm.wikiMetas.get(n.noteId)!.topicType } : {}),
            };
          });
        const seen = new Set(existingTopicRefs.map((r) => r.id));
        for (const [id, title] of knownTopicRefsRef.current) {
          if (!seen.has(id)) existingTopicRefs.push({ id, title });
        }
        const resolveDeps = buildSourceCheckResolveDeps({
          noteIndex: fm.noteIndex,
          rawNoteIndex: fm.rawNoteIndex,
          mediaIndex: fm.mediaIndex,
          captureIndex: capture.captureIndex ?? null,
          wikiFiles: fm.wikiFiles,
          wikiMetas: fm.wikiMetas,
          getCachedDoc: fm.getCachedDoc,
          loadDoc: fm.loadDoc,
          saveWikiFile: fm.handleSaveWikiFile,
        });
        const sourceTitleById = new Map(stageSources.map((s) => [s.id, s.title]));
        const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
        const result = await runSourceTopicStage(stageSources, {
          loadDoc: fm.loadDoc,
          getCachedDoc: fm.getCachedDoc,
          handleSaveWikiFile: fm.handleSaveWikiFile,
          handleCreateWikiFile: fm.handleCreateWikiFile,
          existingTopicRefs,
          noteIndex: buildNoteIndex(fm.noteIndex),
          locale: getGenerationLanguage(),
          knowledgeSchema,
          resolveSource: async (sourceId) => {
            const resolved = await resolveSourceText(sourceId, resolveDeps);
            if (!resolved.ok) return undefined;
            return { title: resolved.title ?? sourceId, text: resolved.text };
          },
          // 過去の資料は改訂のたびに全文（PDF 抽出等）を読み直さず、まずタイトルだけ
          // 安く引く（出典照合と同じ解決経路）。引けなければ resolveSource にフォールバックする。
          resolveSourceTitle: (sourceId) =>
            resolveSourceCheckTitles([{ sourceId } as SourceCheckEntry], {
              noteIndex: fm.noteIndex,
              mediaIndex: fm.mediaIndex,
              wikiMetas: fm.wikiMetas,
            })[sourceId],
          onTopicSaved: (topicId, doc, triggerSourceId, mode) => {
            embedWikiSections(topicId, doc).catch(() => {});
            const sourceTitle = sourceTitleById.get(triggerSourceId) ?? triggerSourceId;
            if (mode === "create") {
              wikiLog.append("ingest", [topicId], `Created topic "${doc.title}" from source "${sourceTitle}"`).catch(() => {});
            } else if (mode === "migrate") {
              wikiLog.append("cross-update", [topicId], `Migrated topic "${doc.title}" to source format`).catch(() => {});
            } else {
              wikiLog.append("cross-update", [topicId], `Updated topic "${doc.title}" with source "${sourceTitle}"`).catch(() => {});
            }
          },
          // 長い資料（窓が複数）だけ見取り図を作る。失敗しても runSourceTopicStage 側が
          // 見取り図なしで続行するので、ここでは null を返すだけでよい。
          surveySource: (source, locale, model, signal) => surveySourceForWindows(source, locale, model, signal),
          signal: options?.signal,
          onWindowProgress: options?.onWindowProgress,
          onStageProgress: options?.onStageProgress,
          log: (...args: unknown[]) => console.warn(...args),
        });
        for (const r of result.createdTopics) knownTopicRefsRef.current.set(r.id, r.title);
        if (stageSources.length > 0) {
          options?.onStageProgress?.({ phase: "linking", written: 0, planned: 0, windowIndex: 0, windowTotal: 1 });
        }
        // トピックの段のあとに、その資料の知見をトピックへ結ぶ（同じ列の中で 1 件ずつ）。
        // 失敗しても取り込みは失敗にしない（linkClaimsToTopicsForSource は例外を投げない）
        for (const source of stageSources) {
          if (options?.signal?.aborted) break;
          const linkResult = await linkClaimsToTopicsForSource(source.id, {
            listEntries: listClaimTopicLinkEntries,
            loadDoc: fm.loadDoc,
            getCachedDoc: fm.getCachedDoc,
            // topicIds だけの保存。索引の組み直し（全 Wiki の読み直し）を起こさない
            handleSaveWikiFile: (wikiId, doc) => fm.handleSaveWikiFile(wikiId, doc, { metadataOnly: true }),
            judge: (claims, topics, signal) => judgeClaimTopicLinks(claims, topics, undefined, signal),
            extraTopicIds: result.touchedTopicIds,
            signal: options?.signal,
            log: (...args: unknown[]) => console.warn(...args),
          });
          recordClaimTopicLinkResult(linkResult, source.title);
        }
        return result;
      });
      topicStageQueueRef.current = run.then(() => undefined, () => undefined);
      return run;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fm, capture.captureIndex]
  );

  /**
   * 触れた話題（作成・改訂・移行）の未照合の文の総数を数える。トーストの
   * 「出典照合する」導線に出す件数 —自動では照合しない（設定「自動で出典照合する」が
   * ON のときは既存の自動照合ルートが別途走るので、ここから二重に呼ばない）。
   */
  const countUncheckedSourceStatements = useCallback(
    async (topicIds: string[]): Promise<number> => {
      let total = 0;
      for (const topicId of topicIds) {
        const doc = fm.getCachedDoc(`wiki:${topicId}`) ?? (await fm.loadDoc(`wiki:${topicId}`));
        if (!doc?.wikiMeta || (doc.wikiMeta.kind !== "topic" && doc.wikiMeta.kind !== "answer")) continue;
        const statements = buildSourceCheckStatements([{ docId: topicId, doc }]);
        total += planSourceCheck(statements).statementCount;
      }
      return total;
    },
    [fm]
  );

  /**
   * runSourceTopicStage の実行結果をトースト用の 1 行にまとめる。未照合件数は文言に
   * 混ぜず、呼び出し側が pushSourceCheckPrompt で別項目として出せるよう別途返す。
   */
  const formatSourceTopicStageDetail = useCallback(
    async (result: SourceTopicStageResult): Promise<{ detail: string; unchecked: number }> => {
      let detail = tStatic("ingest.topicsDone", { created: String(result.created), updated: String(result.updated) });
      if (result.migrated > 0) {
        detail += ` · ${tStatic("ingest.topicsMigrated", { count: String(result.migrated) })}`;
      }
      if (result.migratedSourcesSkipped > 0) {
        detail += ` · ${tStatic("ingest.topicsMigratedSkipped", { count: String(result.migratedSourcesSkipped) })}`;
      }
      if (result.failed > 0) {
        detail += ` · ${tStatic("ingest.topicsFailed", { count: String(result.failed) })}`;
      }
      const unchecked = result.touchedTopicIds.length > 0
        ? await countUncheckedSourceStatements(result.touchedTopicIds)
        : 0;
      return { detail, unchecked };
    },
    [countUncheckedSourceStatements]
  );

  /**
   * トピック段で未照合の文が見つかったとき、トーストに専用の項目を 1 つ足す
   * 「出典照合する」導線。設定「自動で出典照合する」が ON のときは、自動照合ルート
   * （useAutoSourceCheck）が別途走るので、ここからは出さない（二重に呼ばない）。
   */
  const pushSourceCheckPrompt = useCallback(
    (unchecked: number) => {
      if (unchecked <= 0) return;
      if (experimentalFlags.autoSourceCheck) return;
      const promptId = `source-check-prompt:${crypto.randomUUID()}`;
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: promptId,
            status: "success" as const,
            noteTitle: tStatic("ingest.sourceCheckToastTitle"),
            result: tStatic("ingest.sourceCheckPending", { count: String(unchecked) }),
            action: { label: tStatic("ingest.openSourceCheck"), onClick: openSourceCheckUpkeep },
            // 案内の行なので、見出しの「N 件生成」には数えない
            excludeFromCount: true,
          },
        ],
      }));
    },
    [experimentalFlags.autoSourceCheck, openSourceCheckUpkeep]
  );

  // 判断の理由を書くパネル（null = 閉じている）。開いても未送信の行は何も書かれない
  const [rationalePrompt, setRationalePrompt] = useState<{ items: DecisionRationaleItem[] } | null>(null);

  /**
   * 取り込みで保存した知見のうち、理由が書かれていない判断（通常ノート出典つき）が
   * あれば、トーストに「理由を書く」導線の行を 1 つ足す。入力はトーストに置かない
   * （5 秒で閉じるため）。ボタンで別パネル DecisionRationalePrompt を開く。
   */
  const toRationaleItems = useCallback(
    (targets: ReturnType<typeof pickRationaleTargets>): DecisionRationaleItem[] =>
      targets.map((tg) => ({
        wikiId: tg.wikiId,
        title: tg.title,
        action: tg.action,
        targetNoteId: tg.targetNoteId,
        targetNoteTitle: fm.noteIndex?.notes?.find((n) => n.noteId === tg.targetNoteId)?.title ?? tg.targetNoteId,
      })),
    [fm.noteIndex]
  );

  /** 知見ページの「構造」節から: 同じパネルを 1 件で開く */
  const openRationalePromptForWiki = useCallback(
    (wikiId: string) => {
      const doc = fm.getCachedDoc(`wiki:${wikiId}`);
      if (!doc) return;
      const targets = pickRationaleTargets([{ id: wikiId, title: doc.title, wikiMeta: doc.wikiMeta }]);
      if (targets.length === 0) return;
      setRationalePrompt({ items: toRationaleItems(targets) });
    },
    [fm, toRationaleItems]
  );

  /** 人の明示操作（結果の評価・frame の確認）: 版は取らず activityType なしで保存 */
  const updateWikiMetaPatch = useCallback(
    async (wikiId: string, patch: Partial<WikiMeta>) => {
      const doc = fm.getCachedDoc(`wiki:${wikiId}`);
      if (!doc?.wikiMeta) return;
      try {
        await saveWikiWithRetry(
          (id, d) => fm.handleSaveWikiFile(id, d),
          wikiId,
          { ...doc, wikiMeta: { ...doc.wikiMeta, ...patch } },
        );
        // activeDoc は handleSaveWikiFile では更新されない: 開いている知見なら再同期する
        if (fm.activeFileId === `wiki:${wikiId}`) fm.handleOpenWikiFile(wikiId);
      } catch {
        // 保存中ロックなどで書けなかった: 黙って元に戻さず、失敗を知らせる
        setIngestToast((prev) => ({
          items: [
            ...(prev?.items ?? []),
            {
              id: `wiki-meta-failed:${crypto.randomUUID()}`,
              status: "error" as const,
              noteTitle: doc.title,
              result: tStatic("decisionPrompt.failed"),
              excludeFromCount: true,
            },
          ],
        }));
      }
    },
    [fm]
  );

  // ── 判断・規則の構造の補完（既存の知見へ、出典の原文から frame を足す）──
  // 自動では走らせない。一覧のボタン → 確認ダイアログ → 1 件ずつ直列に実行する。
  const fmRef = useRef(fm);
  fmRef.current = fm;
  // 補完中に開かれた側面ピークも判定できるよう、最新値を ref で持つ
  const listSidePeekNoteIdRef = useRef<string | null>(null);
  listSidePeekNoteIdRef.current = listSidePeekNoteId;
  const [frameBackfillConfirm, setFrameBackfillConfirm] = useState<{ count: number } | null>(null);
  const [frameBackfillResult, setFrameBackfillResult] = useState<FrameBackfillResult | null>(null);
  const [frameBackfillBusy, setFrameBackfillBusy] = useState(false);
  // 直近の補完結果。トーストは消えるので、一覧の「前回の補完結果」から再度開ける
  const [frameBackfillLastResult, setFrameBackfillLastResult] = useState<FrameBackfillResult | null>(null);
  const frameBackfillBusyRef = useRef(false);

  // Asterism 向けの書き出し: 一覧の知見を読み集めてダイアログへ渡す（AI の設定は要らない）
  const [asterismExportItems, setAsterismExportItems] = useState<AsterismExportItem[] | null>(null);
  const pushAsterismExportToast = useCallback((status: "success" | "error", result: string) => {
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        {
          id: `asterism-export:${crypto.randomUUID()}`,
          status,
          noteTitle: tStatic("asterismExport.toastTitle"),
          result,
          excludeFromCount: true,
        },
      ],
    }));
  }, []);
  const handleAsterismExportClick = useCallback(async () => {
    try {
      const items: AsterismExportItem[] = [];
      for (const f of fm.wikiFiles) {
        if (fm.wikiMetas.get(f.id)?.kind !== "claim") continue;
        const doc = fm.getCachedDoc(`wiki:${f.id}`) ?? (await fm.loadDoc(`wiki:${f.id}`));
        if (doc?.wikiMeta) items.push({ id: f.id, meta: doc.wikiMeta, title: doc.title });
      }
      setAsterismExportItems(items);
    } catch (err) {
      pushAsterismExportToast("error", tStatic("asterismExport.failed", { error: err instanceof Error ? err.message : String(err) }));
    }
  }, [fm, pushAsterismExportToast]);
  const runAsterismExport = useCallback(
    async (choice: { includeUntyped: boolean; includeInferred: boolean }) => {
      const items = asterismExportItems;
      setAsterismExportItems(null);
      if (!items) return;
      // 例外時にも保存済み件数を伝えられるよう try の外で持つ
      let saved = 0;
      let total = 0;
      try {
        const bundle = buildAsterismBundle(items, loadSettings().asterism, {
          includeUntyped: choice.includeUntyped,
          includeInferred: choice.includeInferred,
          exportedAt: new Date().toISOString(),
          isWikiId: (id) => fm.wikiMetas.has(id),
        });
        if ("error" in bundle) {
          pushAsterismExportToast("error", tStatic("asterismExport.claimBaseIriRequired"));
          return;
        }
        const serialized = serializeAsterismBundle(bundle.files);
        // ZIP にはせず、ファイル名そのままで 1 つずつ書き出す（Asterism は個別の .json を取り込む）
        const entries = Object.entries(serialized);
        total = entries.length;
        for (const [name, data] of entries) {
          // Tauri は保存ダイアログをキャンセルすると false が返る。残りは出さない
          const ok = await downloadBlob(new Blob([data], { type: "application/json" }), name);
          if (!ok) break;
          saved += 1;
          // Web は連続ダウンロードがブラウザに止められにくいよう、少し間を置く
          if (!isTauri() && saved < total) await new Promise((r) => setTimeout(r, 300));
        }
        if (saved === 0) return;
        if (saved < total) {
          pushAsterismExportToast("error", tStatic("asterismExport.abortedToast", { saved: String(saved), total: String(total) }));
          return;
        }
        // Web はブラウザが 2 件目以降を止めたかを検知できないので、「始めた」と正直に伝え、直し方を添える
        pushAsterismExportToast("success", tStatic(isTauri() ? "asterismExport.done" : "asterismExport.doneWeb", { n: String(Object.values(bundle.counts).reduce((a, b) => a + b, 0)), saved: String(saved), total: String(total) }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // 途中で例外になったときも、保存済みの件数を添える
        pushAsterismExportToast(
          "error",
          saved > 0
            ? `${tStatic("asterismExport.failed", { error: msg })} (${tStatic("asterismExport.abortedToast", { saved: String(saved), total: String(total) })})`
            : tStatic("asterismExport.failed", { error: msg }),
        );
      }
    },
    [asterismExportItems, fm.wikiMetas, pushAsterismExportToast],
  );

  const handleFrameBackfillClick = useCallback(() => {
    if (frameBackfillBusyRef.current) return;
    const count = pickBackfillTargets(filterVisibleMetas(fm.wikiMetas, new Set(fm.wikiFiles.map((f) => f.id)))).length;
    if (count === 0) {
      // 対象が無いときは確認ダイアログを出さず、トーストで知らせて終える
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `frame-backfill-none:${crypto.randomUUID()}`,
            status: "success" as const,
            noteTitle: tStatic("frameBackfill.title"),
            result: tStatic("frameBackfill.noTargets"),
            excludeFromCount: true,
          },
        ],
      }));
      return;
    }
    if (!ensureAgentConfigured()) return;
    setFrameBackfillConfirm({ count });
  }, [fm.wikiMetas, fm.wikiFiles]);

  const startFrameBackfill = useCallback(async () => {
    if (frameBackfillBusyRef.current) return;
    setFrameBackfillConfirm(null);
    // ゴミ箱・アーカイブ済みは fm.wikiFiles に出ないので、対象にも兄弟にも入れない
    const visibleMetas = filterVisibleMetas(fm.wikiMetas, new Set(fm.wikiFiles.map((f) => f.id)));
    const targets = pickBackfillTargets(visibleMetas);
    if (targets.length === 0) return;
    // トーストの停止ボタンで中止できるよう、ingestAbortRef に載せる
    const abortController = new AbortController();
    ingestAbortRef.current.add(abortController);
    frameBackfillBusyRef.current = true;
    setFrameBackfillBusy(true);
    const toastId = `frame-backfill:${crypto.randomUUID()}`;
    const updateToast = (patch: Partial<IngestToastItem>) =>
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) => (i.id === toastId ? { ...i, ...patch } : i)),
      }));
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        {
          id: toastId,
          status: "generating" as const,
          noteTitle: tStatic("frameBackfill.title"),
          detail: tStatic("frameBackfill.progress", { n: "0", total: String(targets.length) }),
          excludeFromCount: true,
        },
      ],
    }));
    try {
      const resolveDeps = buildSourceCheckResolveDeps({
        noteIndex: fm.noteIndex,
        rawNoteIndex: fm.rawNoteIndex,
        mediaIndex: fm.mediaIndex,
        captureIndex: capture.captureIndex ?? null,
        wikiFiles: fm.wikiFiles,
        wikiMetas: fm.wikiMetas,
        getCachedDoc: fm.getCachedDoc,
        loadDoc: fm.loadDoc,
        saveWikiFile: fm.handleSaveWikiFile,
      });
      const provider = getActiveProvider();
      const model = getStandardModelName() || undefined;
      const summary = await runFrameBackfill(
        targets,
        {
          // loadDoc は wiki id を受ける: キャッシュ → 保存先の順で読む
          loadDoc: async (wikiId) =>
            fm.getCachedDoc(`wiki:${wikiId}`) ?? (await provider.loadWikiFile?.(wikiId)) ?? null,
          resolveSource: (id) => resolveSourceText(id, resolveDeps),
          isWikiId: (id) => fm.wikiMetas.has(id),
          wikiMetas: visibleMetas,
          signal: abortController.signal,
          // 開いている知見はエディタの自動保存で frame が消えるため、補完せずスキップする
          // エディタ本体（一覧表示中は activeFileId が残っていても開いていない）か、一覧の側面ピークで開いている知見
          isOpenInEditor: (wikiId) => {
            const cur = fmRef.current;
            const key = `wiki:${wikiId}`;
            const inEditor = cur.activeFileId === key && !cur.activeWikiKind;
            const peeked = listSidePeekNoteIdRef.current === key || listSidePeekNoteIdRef.current === wikiId;
            return inEditor || peeked;
          },
          callApi: (req) => backfillFrames(req, model, abortController.signal),
          takeSnapshot: (wikiId, doc, label) =>
            takeSnapshot(provider, wikiId, doc, label, "frame_backfill", true),
          // activityType なし = 来歴上の編集にしない（本文は触らず wikiMeta だけ書く）
          saveWiki: (wikiId, doc) => fm.handleSaveWikiFile(wikiId, doc),
          label: tStatic("version.frameBackfillLabel"),
          language: getGenerationLanguage(),
        },
        (p) => updateToast({ detail: tStatic("frameBackfill.progress", { n: String(p.done), total: String(p.total) }) }),
      );
      const titleOf = (id: string) => fm.noteIndex?.notes.find((n) => n.noteId === id)?.title || id;
      const unprocessed = summary.aborted
        ? Math.max(0, targets.length - summary.done.length - summary.skipped.length - summary.failed.length)
        : 0;
      const result: FrameBackfillResult = {
        summary,
        unprocessed,
        truncatedSources: summary.truncatedSources.map((id) => ({ id, title: titleOf(id) })),
      };
      const hasNotice = summary.droppedFrames > 0 || summary.truncatedSources.length > 0;
      setFrameBackfillLastResult(result);
      updateToast({
        status: summary.aborted ? "aborted" : "success",
        detail: undefined,
        // 結果（スキップ理由・失敗）はトーストが消えても見られるよう、詳細から結果ダイアログを開く
        action: { label: tStatic("frameBackfill.details"), onClick: () => setFrameBackfillResult(result) },
        result:
          (summary.failed.length > 0
            ? tStatic("frameBackfill.doneWithFailed", {
                done: String(summary.done.length),
                skipped: String(summary.skipped.length),
                failed: String(summary.failed.length),
              })
            : tStatic("frameBackfill.done", {
                done: String(summary.done.length),
                skipped: String(summary.skipped.length),
              })) +
          (summary.aborted ? tStatic("frameBackfill.abortedSuffix", { count: String(unprocessed) }) : ""),
        notice: hasNotice
          ? tStatic("frameBackfill.notice", {
              dropped: String(summary.droppedFrames),
              truncated: String(summary.truncatedSources.length),
            })
          : undefined,
      });
    } catch (err) {
      updateToast({
        status: "error",
        detail: undefined,
        result: err instanceof Error ? err.message : String(err),
      });
    } finally {
      ingestAbortRef.current.delete(abortController);
      frameBackfillBusyRef.current = false;
      setFrameBackfillBusy(false);
    }
  }, [fm, capture.captureIndex]);

  const pushRationalePrompt = useCallback(
    (savedWikiIds: string[], originNoteId?: string) => {
      const wikis = [...new Set(savedWikiIds)].flatMap((id) => {
        const doc = fm.getCachedDoc(`wiki:${id}`);
        return doc ? [{ id, title: doc.title, wikiMeta: doc.wikiMeta }] : [];
      });
      const targets = pickRationaleTargets(wikis, originNoteId);
      if (targets.length === 0) return;
      const items = toRationaleItems(targets);
      const promptId = `rationale-prompt:${crypto.randomUUID()}`;
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: promptId,
            status: "success" as const,
            noteTitle: tStatic("ingest.rationaleMissing", { n: String(items.length) }),
            action: { label: tStatic("ingest.writeRationale"), onClick: () => {
                // 生成時のスナップショットではなく、いまの doc で再判定する（書き込み済みは出さない）
                const now = [...new Set(savedWikiIds)].flatMap((id) => {
                  const d = fm.getCachedDoc(`wiki:${id}`);
                  return d ? [{ id, title: d.title, wikiMeta: d.wikiMeta }] : [];
                });
                const fresh = toRationaleItems(pickPendingTargets(now, originNoteId));
                if (fresh.length > 0) setRationalePrompt({ items: fresh });
              },
            },
            // 案内の行なので、見出しの「N 件生成」には数えない
            excludeFromCount: true,
          },
        ],
      }));
    },
    [fm, toRationaleItems]
  );

  /**
   * パネルの送信: 追記先ノートの末尾に段落を足し、知見の decisionFrame.rationale に
   * 入力そのものを入れる（LLM は通さない）。追記先がアクティブ文書ならエディタ経由
   * （fm への直書きは未保存編集と競合する）、そうでなければ読み込み → 末尾に段落 → 保存。
   * 失敗したら例外を投げ（パネルが行にエラーを出す）、トーストでも知らせる。
   */
  // 同一ノートへの追記の直列化・二重追記防止は submitRationale（rationale-write.ts）が持つ。
  // ここは deps を組んで呼ぶだけ。
  const rationaleAppendedRef = useRef<Set<string>>(new Set());
  const submitRationaleFromPanel = useCallback(
    async (wikiId: string, rationale: string) => {
      const item = rationalePrompt?.items.find((i) => i.wikiId === wikiId);
      if (!item) return;
      try {
        await submitRationale(
          {
            isActiveNote: (noteId) => fm.activeFileId === noteId,
            // 生きているエディタ（DOM が繋がっているもの）だけを使う。非マウントや古い参照へ
            // 挿入すると画面にも保存にも出ないまま知見側だけ書かれてしまう。
            insertParagraphViaEditor: (text) => {
              const editor = liveEditor(noteEditorRef.current) as any;
              const blocks = editor?.document;
              if (!blocks?.length) return false;
              editor.insertBlocks(
                [{ type: "paragraph", content: [{ type: "text", text, styles: {} }] }],
                blocks[blocks.length - 1],
                "after",
              );
              return true;
            },
            loadNoteDoc: (noteId) => loadNoteDocByFullKey(noteId, fm.getCachedDoc),
            saveNoteDoc: async (noteId, doc, base) => {
              // 非アクティブ経路は buildDocument を通らないので、来歴（revision / EditActivity）をここで積む
              const email = (await getActiveProvider().getUserEmail()) ?? undefined;
              const author = loadAuthorIdentity() ?? undefined;
              const next = await recordRevision(doc, base.pages[0] ?? null, "human_edit", { email, author });
              await saveNoteDoc({
                noteId,
                doc: next,
                onSaved: (id, savedDoc) => fm.reindexNoteFromDoc(id, savedDoc),
              });
            },
            writeWiki: (id, text) =>
              writeRationaleToWiki(
                {
                  provider: getActiveProvider(),
                  getCachedDoc: fm.getCachedDoc,
                  loadDoc: (key) => loadNoteDocByFullKey(key, fm.getCachedDoc),
                  handleSaveWikiFile: (wid, doc) => fm.handleSaveWikiFile(wid, doc),
                },
                id,
                text,
              ),
            appended: rationaleAppendedRef.current,
          },
          item,
          rationale,
        );
        // activeDoc は handleSaveWikiFile では更新されない: 開いている知見なら再同期する
        if (fm.activeFileId === `wiki:${wikiId}`) fm.handleOpenWikiFile(wikiId);
      } catch (err) {
        setIngestToast((prev) => ({
          items: [
            ...(prev?.items ?? []),
            {
              id: `rationale-failed:${crypto.randomUUID()}`,
              status: "error" as const,
              noteTitle: item.title,
              result: tStatic("decisionPrompt.failed"),
              excludeFromCount: true,
            },
          ],
        }));
        throw err;
      }
    },
    [rationalePrompt, fm]
  );

  /**
   * トピックの改訂などが断られた理由を、トーストに専用の項目として足す。件数の行
   * （「書き直せなかったトピック N 件」）は 1 行に切り詰められて理由が読めないので、
   * 取り込み本体の失敗（NO_MODEL_REGISTERED など）と同じエラー行（赤字・折り返し）で出す
   * — 件数だけでは直し方が分からない。
   * status は error にする（わざと）。出典照合の案内（pushSourceCheckPrompt・success）の
   * ような提案ではなく、設定を直すまで続く失敗なので、ノートの取り込み自体が成功していても
   * トーストの色とエラー件数に数える。項目名が「書き直せなかったトピック N 件」なので、
   * ノートの失敗とは読み違えない。
   */
  const pushTopicFailureReason = useCallback((title: string, err: unknown) => {
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        {
          id: `topic-failure:${crypto.randomUUID()}`,
          status: "error" as const,
          noteTitle: title,
          result: localizeAiError(err),
        },
      ],
    }));
  }, []);

  /** トピック段で書き直せなかったトピックがあり、断られた理由が残っていればトーストに出す */
  const pushTopicStageFailure = useCallback(
    (result: SourceTopicStageResult) => {
      if (result.failed <= 0 || result.failureError === undefined) return;
      pushTopicFailureReason(
        tStatic("ingest.topicsFailed", { count: String(result.failed) }),
        result.failureError,
      );
    },
    [pushTopicFailureReason]
  );

  // Ingest キューを処理する関数
  const processIngestQueue = useCallback(async () => {
    if (ingestRunningRef.current) return;
    ingestRunningRef.current = true;
    const abortController = new AbortController();
    ingestAbortRef.current.add(abortController);
    const signal = abortController.signal;

    // パイプライン後半（Topics / Atomize / Lint）の進捗を 1 つのトーストアイテムで可視化する。
    // スキップ理由・件数をユーザーに見せ、「summary 出た後に何が動いているのか分からない」
    // 状態を解消する。2026-05-27 の design revision で Synthesize 自動生成は撤退済み。
    // 行は最初の資料が話題段に積まれた時点（知見の抽出がまだ続いている最中）で作る —
    // 知見の抽出と話題の段を 2 レーンで重ねるため、Topics は知見の途中から走り始める。
    const pipelineId = `pipeline:${Date.now()}`;
    let pipelineRowCreated = false;
    const ensurePipelineRow = () => {
      if (pipelineRowCreated) return;
      pipelineRowCreated = true;
      const pipelineStages: IngestStage[] = [
        { key: "topics", label: "Topics", status: "pending" },
        { key: "atomize", label: "Atomize", status: "pending" },
        { key: "lint", label: "Lint", status: "pending" },
      ];
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: pipelineId,
            status: "generating" as const,
            noteTitle: "🧠 Knowledge pipeline",
            stages: pipelineStages,
          },
        ],
      }));
    };
    const updateStage = (
      key: string,
      status: IngestStageStatus,
      detail?: string,
    ) => {
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) => {
          if (i.id !== pipelineId) return i;
          const stages = (i.stages ?? []).map((s) =>
            s.key === key ? { ...s, status, detail } : s
          );
          // すべてのステージが終端状態になったら overall を success/error に切り替える
          const remaining = stages.some(
            (s) => s.status === "pending" || s.status === "running"
          );
          const hasError = stages.some((s) => s.status === "error");
          const nextOverall = remaining
            ? ("generating" as const)
            : hasError
              ? ("error" as const)
              : ("success" as const);
          return { ...i, stages, status: nextOverall };
        }),
      }));
    };

    // 話題（topic）段（新形式）: 知見の有無に関係なく、資料（ノート）1 本につき 1 件、
    // 取り込みが成功した時点で topicStageQueueRef に積む（知見はもうトピックの材料にしない
    // — 資料そのものを直接読んで作成・改訂する）。素材経路（ingestMediaEntry）と同じ形で、
    // 資料 i の話題段と資料 i+1 の知見の抽出が重なって進む。話題段どうしはキューで直列のまま
    // なので、前の資料が作った話題は次の資料の振り分けに見える（重複防止の前提を崩さない）。
    const topicRuns: Promise<SourceTopicStageResult>[] = [];
    let topicSourcesQueued = 0;
    /** 進捗の分母: 積んだ資料 + まだ知見の抽出を待っている資料（本文の無いノートは外れるので目安） */
    const topicSourceTotal = () => topicSourcesQueued + Math.max(0, ingestQueueRef.current.length - 1);
    const enqueueTopicStage = (source: SourceTopicStageInput) => {
      ensurePipelineRow();
      const sourceIndex = ++topicSourcesQueued;
      updateStage("topics", "running", tStatic("ingest.topicsUpdating", { count: String(topicSourceTotal()) }));
      const run = runSourceTopicStageForNoteApp([source], {
        signal,
        // 長い資料は窓に分けて読む（source-windows.ts）。窓ごとの進捗が来たら
        // 「資料 2/6・窓 5/32」のようにトーストの detail を上書きする。
        onWindowProgress: ({ windowIndex, windowTotal }) => {
          updateStage("topics", "running", tStatic("ingest.topicsWindowProgress", {
            sourceIndex: String(sourceIndex),
            sourceTotal: String(topicSourceTotal()),
            windowIndex: String(windowIndex + 1),
            windowTotal: String(windowTotal),
          }));
        },
      }).catch((err: unknown): SourceTopicStageResult => {
        // ラッパー自体が投げた（Knowledge Schema の取得など）。停止は失敗に数えない
        const aborted = isAbortError(err) || signal.aborted;
        return {
          created: 0, updated: 0, migrated: 0, migratedSourcesSkipped: 0,
          failed: aborted ? 0 : 1,
          ...(aborted ? {} : { failureError: err }),
          reroutedToExisting: 0, createdTopics: [], touchedTopicIds: [],
        };
      });
      void run.then(() => ingestPending.finish(source.id, "topics"));
      topicRuns.push(run);
    };

    while (ingestQueueRef.current.length > 0) {
      // 停止済みなら残りのキューを「中断」で畳んで抜ける
      if (signal.aborted) break;
      const job = ingestQueueRef.current[0];
      const jobId = job.noteId;
      let topicsQueued = false;
      ingestPending.start(jobId);

      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === jobId ? { ...i, status: "generating" as const, detail: "AI analyzing..." } : i
        ),
      }));

      try {
        // 実行時点の一覧（同じバッチの前のノートが作った知見も含む）を見せる
        const allExistingWikis = currentExistingWikiRefs();

        // Ingest 時のマージ判定: LLM に渡す既存 Wiki の一覧（index）を関連度順に並べる。
        // 件数はここでは切らない（以前あった上限 200 件は 2026-09-16 に撤去）。並べ替えだけ残し、
        // 関連の強いものが先頭に来るようにする。一覧が AI の入力の上限を超えるときは、
        // サーバーが本文と関係の深い順に収まる分だけ載せる（ingest-existing-index.ts）。
        const queryText = `${job.noteTitle ?? job.doc.title ?? ""}`;
        const rankedWikis = allExistingWikis.length === 0
          ? allExistingWikis
          : rankCandidatesByRelevance(
              { embedding: null, similarityText: queryText },
              allExistingWikis.map((w) => ({ ...w, embedding: null, similarityText: w.title })),
              allExistingWikis.length,
            ).map(({ id, title, kind }) => ({ id, title, kind }));
        // 既存話題は「タイトル + 定義の先頭文」の index として渡す（他 4 経路と同じ下ごしらえ。
        // ここだけランキング + 上限キャップを先に済ませてから付与する）。
        const existingWikis = withTopicOneLiners(rankedWikis, fm.getCachedDoc);

        // Ingest 自動適用の Skill を取得（生成言語 = ja に絞る）
        const ingestSkills = pickActiveSkills(
          fm.skillMetas,
          (id) => fm.getCachedDoc(`skill:${id}`),
          getGenerationLanguage(),
        );
        const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();

        // 設定で選んだ既定モデル名を渡す。Tauri モードではヘッダーに API キーを乗せないため、
        // body.model 経由でサーバーに伝えないと models.json 先頭のモデルにフォールバックしてしまう。
        const result = await ingestNote(job.noteId, job.doc, existingWikis, getGenerationLanguage(), getStandardModelName() || undefined, ingestSkills, knowledgeSchema, signal, isClaimsEnabled());

        // トピックは知見の有無に関係なく資料そのものから作る（Karpathy 方式）。
        // 資料本文は取り込みで既に持っている job.doc をそのまま使う（再取得しない）。
        // result.model は取り込みが返したモデル ID で、トピックへの記録にだけ使う。
        // 振り分け・改訂は取り込みと同じ設定の既定モデル（表示名）で走る — モデル ID を
        // body.model に送ると、ヘッダーの無いデスクトップ版では表示名とモデル ID が違う
        // モデルをサーバーが引けずに断る。
        const sourceText = extractPlainTextFromDoc(job.doc);
        if (!isBlankText(sourceText)) {
          enqueueTopicStage({
            id: job.noteId,
            title: job.doc.title || job.noteTitle || job.noteId,
            text: sourceText,
            generatedByModel: result.model ?? undefined,
          });
          // 積めてから印を立てる（積めなかったのに控えを残すと、次の起動で勝手に回る）
          topicsQueued = true;
        }

        // トピックは知見（wiki）が 0 件でも資料から反映されうるので、知見 0 件だけでは
        // 失敗にしない — 資料がトピック段に積めた（sourceText がある）ときは続行する。
        // 本文が空のノートは知見の ON/OFF に関係なくここで「内容不足」になる
        // （ingestNote は本文が空なら /api/wiki/ingest を呼ばずに知見 0 件で返す）。
        if (result.wikis.length === 0 && isBlankText(sourceText)) {
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === jobId ? { ...i, status: "error" as const, detail: undefined, result: tStatic("ingest.insufficientContent") } : i
            ),
          }));
          ingestPending.drop(jobId);
          ingestQueueRef.current.shift();
          continue;
        }

        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === jobId
              ? { ...i, status: "saving" as const, detail: `${result.wikis.length} wiki(s) saving...` }
              : i
          ),
        }));

        const createdWikiIds: string[] = [];
        const createdWikiTitles: string[] = [];
        // 2 パス目（判断フレームの title → id 解決）用に「保存した順」の { wiki, id } を集める
        const savedFramePairs: { wiki: IngesterOutput; id: string }[] = [];
        for (const wiki of result.wikis) {
          if (wiki.suggestedAction === "merge" && wiki.mergeTargetId) {
            try {
              const existingDoc = fm.getCachedDoc(`wiki:${wiki.mergeTargetId}`);
              if (existingDoc) {
                const nIdx = buildNoteIndex(fm.noteIndex);
                // 書き足し先のページは保存済みの言語で書き直すので、Skill はその言語で選ばせる
                // （ko の画面から ja のページに書き足すとき、ja の Skill を当てて ko の Skill は外す）
                const mergedDoc = await rewriteAndMerge(
                  existingDoc, wiki, job.noteId, result.model, getGenerationLanguage(), nIdx,
                  (language) => pickActiveSkills(fm.skillMetas, (id) => fm.getCachedDoc(`skill:${id}`), language),
                  knowledgeSchema,
                  { id: job.noteId, title: job.noteTitle },
                );
                await fm.handleSaveWikiFile(wiki.mergeTargetId, mergedDoc, {
                  activityType: "wiki_merge",
                  agentLabel: result.model ?? undefined,
                  sources: [job.noteId],
                });
                embedWikiSections(wiki.mergeTargetId, mergedDoc).catch(() => {});
                createdWikiIds.push(wiki.mergeTargetId);
                createdWikiTitles.push(wiki.title);
                savedFramePairs.push({ wiki, id: wiki.mergeTargetId });
                wikiLog.append("merge", [wiki.mergeTargetId], `Merged into "${wiki.title}" from "${job.noteTitle}"`).catch(() => {});
                // memo: 由来ならナレッジ化先（マージ先 wiki）を元メモに逆リンク記録
                //（一覧の In Knowledge バッジ・詳細の Knowledge 化先リンクに使う）
                if (job.noteId.startsWith("memo:")) {
                  void capture.handleRecordKnowledged(job.noteId.slice("memo:".length), `wiki:${wiki.mergeTargetId}`, wiki.title);
                }
                continue;
              }
            } catch { /* fallback to create */ }
          }
          const wikiTitleMap = existingWikis.map((w) => ({ id: w.id, title: w.title }));
          const wikiDoc = buildWikiDocument(wiki, job.noteId, result.model, job.noteTitle, wikiTitleMap, getGenerationLanguage(), buildNoteIndex(fm.noteIndex));
          // summary は新規生成を停止済み（サーバー側の parseIngesterOutput で既に弾かれる想定だが、
          // buildWikiDocument も null を返す二重防御になっているのでここで自然にスキップする）
          if (!wikiDoc) continue;
          // 使用した Skill を記録
          if (ingestSkills.length > 0 && wikiDoc.wikiMeta) {
            wikiDoc.wikiMeta.skillsUsed = ingestSkills.map((s) => s.title);
          }
          const newId = await fm.handleCreateWikiFile(wikiDoc);
          embedWikiSections(newId, wikiDoc).catch(() => {});
          recentWikiRefsRef.current.set(newId, { id: newId, title: wikiDoc.title, kind: wiki.kind });
          createdWikiIds.push(newId);
          createdWikiTitles.push(wiki.title);
          savedFramePairs.push({ wiki, id: newId });
          wikiLog.append("ingest", [newId], `Created "${wiki.title}" from "${job.noteTitle}"`).catch(() => {});
          // memo: 由来ならナレッジ化先 wiki を元メモに逆リンク記録
          //（旧フローではノート ID を記録していたが、直接 ingest 化で wiki を記録する）
          if (job.noteId.startsWith("memo:")) {
            void capture.handleRecordKnowledged(job.noteId.slice("memo:".length), `wiki:${newId}`, wiki.title);
          }
        }
        // 2 パス目: 兄弟・既存知見への title → id 解決を判断フレームに書き戻す
        await applyFrameTitleResolution(fm, savedFramePairs, existingWikis.map((w) => ({ id: w.id, title: w.title })));
        pushRationalePrompt(savedFramePairs.map((p) => p.id), job.noteId);
        if (topicsQueued) ingestPending.finish(jobId, "claims");
        else ingestPending.drop(jobId);

        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === jobId
              ? {
                  ...i,
                  status: "success" as const,
                  detail: undefined,
                  result: result.wikis.length > 0 ? `${result.wikis.length} wiki(s)` : tStatic("ingest.noClaimsTopicsOnly"),
                  notice: ingestResultNotice(result),
                }
              : i
          ),
        }));
      } catch (err) {
        // ユーザーの「停止」による中断は失敗ではない。aborted として畳む。
        const aborted = isAbortError(err) || signal.aborted;
        // 失敗と停止は利用者に見せて終わる（続きは回さない）。積んだトピックの段はこのまま進む
        if (topicsQueued) ingestPending.finish(jobId, "claims");
        else ingestPending.drop(jobId);
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === jobId
              ? aborted
                ? { ...i, status: "aborted" as const, detail: undefined, result: tStatic("ingest.aborted") }
                : { ...i, status: "error" as const, detail: undefined, result: localizeAiError(err) }
              : i
          ),
        }));
      }

      ingestQueueRef.current.shift();
    }

    // 停止で抜けた場合: まだ queued のまま残っている項目を aborted に畳み、
    // 後半のパイプライン（Atomize / Lint）も走らせない。既に積んだ話題段は signal を
    // 見て窓の境目で止まるので、止まり切るのを待ってから Topics の行を畳む
    // （待たないと「走っている」表示のまま残る）。
    if (signal.aborted) {
      const remaining = ingestQueueRef.current.map((j) => j.noteId);
      remaining.forEach((id) => ingestPending.drop(id));
      ingestQueueRef.current = [];
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          remaining.includes(i.id) || i.status === "queued"
            ? { ...i, status: "aborted" as const, detail: undefined, result: tStatic("ingest.aborted") }
            : i
        ),
      }));
      if (topicRuns.length > 0) {
        await Promise.all(topicRuns);
        updateStage("topics", "skipped", tStatic("ingest.aborted"));
        updateStage("atomize", "skipped", tStatic("ingest.aborted"));
        updateStage("lint", "skipped", tStatic("ingest.aborted"));
      }
      ingestAbortRef.current.delete(abortController);
      ingestRunningRef.current = false;
      return;
    }

    // 話題（topic）段の締め: 知見の抽出の途中で積んだ資料ごとの実行をすべて待ち、
    // 1 つの結果に足し合わせてトーストに出す（作成・改訂・移行・失敗・未照合の件数）。
    // 知見（claim）はトピックの材料にしない — 砂時計（ノート→知見→洞察）には参加しない・
    // atomize には渡さない。
    ensurePipelineRow();
    if (topicRuns.length === 0) {
      updateStage("topics", "skipped");
    } else {
      const topicResult = mergeSourceTopicStageResults(await Promise.all(topicRuns));
      const { detail: doneDetail, unchecked } = await formatSourceTopicStageDetail(topicResult);
      updateStage("topics", "done", doneDetail);
      pushTopicStageFailure(topicResult);
      pushSourceCheckPrompt(unchecked);
    }

    // 自動 Atomize: atom レイヤは default 有効化済み（design revision 2026-05-27）。
    // 全 Concept を見渡して共通抽象を discover する（クラスタ集中サンプリング）。
    // 取り込みごとの LLM 呼び出し回数は設定の「取り込み時の洞察スキャン予算」で
    // ユーザーが決める（既定 3、0 = 取り込み時は探さない）。どこまで視野に入ったかは
    // planCoverageSeeds() の実測値で報告する。全域スキャンはメンテナンスの「洞察を発見」。
    const atomLabel = tStatic("settings.maintenance.kind.atom");
    const atomizeBudget = getAtomizeIngestBudget();
    if (isAtomLayerEnabled() && atomizeBudget > 0) {
      try {
        const allClaimSnapshots = buildClaimSnapshots(
          fm.wikiFiles,
          fm.wikiMetas,
          fm.getCachedDoc,
          "claim",
          Number.POSITIVE_INFINITY,
        );
        if (allClaimSnapshots.length < 2) {
          updateStage("atomize", "skipped", tStatic("ingest.needTwoClaims", { count: String(allClaimSnapshots.length) }));
        } else {
          const claimModifiedByFileId = new Map(fm.wikiFiles.map((f) => [f.id, f.modifiedTime]));
          const claimEmbeddings = await Promise.all(
            allClaimSnapshots.map((s) => getDocEmbedding(s.id).catch(() => null)),
          );
          const claimCandidates: AtomCandidate[] = allClaimSnapshots.map((s, i) => ({
            snapshot: s,
            similarityText: `${s.title}\n${s.bodyPreview}`,
            embedding: claimEmbeddings[i],
            modifiedTime: claimModifiedByFileId.get(s.id) ?? "",
          }));
          const coveragePlan = planCoverageSeeds(claimCandidates, MAX_SNAPSHOTS_PER_RUN);
          const seeds = coveragePlan.seeds.slice(0, atomizeBudget);
          // 既存の洞察は id つきで渡す（同じ規則の知見を、既存の洞察への補強として名指しで返せるように）
          const existingAtoms = [...fm.wikiMetas.entries()]
            .filter(([, m]) => m.kind === "atom")
            .map(([id, m]) => ({ id, title: m.title }));
          let createdAtoms = 0;
          let reinforcedAtoms = 0;
          let contradictedAtoms = 0;
          updateStage(
            "atomize",
            "running",
            tStatic("ingest.analyzingClusters", { claims: String(allClaimSnapshots.length), clusters: String(seeds.length) }),
          );
          for (let i = 0; i < seeds.length; i++) {
            const seed = seeds[i];
            const cluster = buildClusterSlice(claimCandidates, seed, MAX_SNAPSHOTS_PER_RUN);
            const slice = cluster.map((c) => c.snapshot);
            updateStage(
              "atomize",
              "running",
              tStatic("ingest.clusterProgress", {
                current: String(i + 1),
                total: String(seeds.length),
                title: seed.snapshot.title,
                count: String(slice.length),
                kind: atomLabel,
              }),
            );
            const atomResult = await atomizeConcepts(
              slice,
              getGenerationLanguage(),
              { existingAtoms, model: getPreciseModelName() || undefined, signal },
            );
            // 既存 Atom との embedding 類似で「新規」と「重複」に分割し、
            // 重複候補は捨てずに一致先 Atom への支持追加（reinforcement）に回す。
            // ゴミ箱/アーカイブ済み Atom は除外 — 不可視の Atom に候補が吸収されると
            // 「支持追加と表示されたのに何も現れない」事故になる（embedding は
            // soft-delete では消えないため wikiMetas だけでは弾けない）。
            const hiddenWikiIds = new Set(
              (fm.rawNoteIndex?.notes ?? [])
                .filter((n) => n.deletedAt || n.archivedAt)
                .map((n) => n.noteId),
            );
            const existingAtomDocIds = new Set(
              [...fm.wikiMetas.entries()]
                .filter(([id, m]) => m.kind === "atom" && !hiddenWikiIds.has(id))
                .map(([id]) => id),
            );
            const discoveryResult = await applyAtomDiscoveryResults({
              atoms: atomResult.atoms,
              reinforcements: atomResult.reinforcements,
              concepts: slice,
              existingAtomDocIds,
              language: getGenerationLanguage(),
              model: atomResult.model ?? null,
              atomLabel,
              loadDoc: fm.loadDoc,
              createWikiFile: fm.handleCreateWikiFile,
              saveWikiFile: fm.handleSaveWikiFile,
            });
            createdAtoms += discoveryResult.created;
            reinforcedAtoms += discoveryResult.reinforced;
            contradictedAtoms += discoveryResult.contradictions;
            existingAtoms.push(...discoveryResult.createdAtoms);
          }
          // 実測カバレッジ（このスキャンで視野に入った知見の和集合）を必ず添える。
          // 「新規 0 件」が『見た上で無かった』のか『まだ見ていない』のかを区別できるようにする。
          const coveredCount = coveragePlan.cumulativeCovered[seeds.length - 1] ?? 0;
          const coverageNote = tStatic("ingest.atomizeCoverage", {
            covered: String(coveredCount),
            total: String(coveragePlan.totalCount),
          });
          updateStage(
            "atomize",
            "done",
            (createdAtoms > 0 || reinforcedAtoms > 0
              ? `${createdAtoms} ${atomLabel}`
                + (reinforcedAtoms > 0 ? ` / ${tStatic("ingest.reinforced", { count: String(reinforcedAtoms) })}` : "")
                + (contradictedAtoms > 0 ? ` / ${tStatic("ingest.contradictions", { count: String(contradictedAtoms) })}` : "")
              : tStatic("ingest.noNewAtoms", { kind: atomLabel }))
              + ` (${coverageNote})`,
          );
        }
      } catch (err) {
        if (isAbortError(err) || signal.aborted) {
          // ユーザーの「停止」。以降の Lint も走らせず、ここで畳む。
          updateStage("atomize", "skipped", tStatic("ingest.aborted"));
          updateStage("lint", "skipped", tStatic("ingest.aborted"));
          ingestAbortRef.current.delete(abortController);
          ingestRunningRef.current = false;
          return;
        }
        console.error("Atomize failed:", err);
        updateStage("atomize", "error", localizeAiError(err));
      }
    } else {
      updateStage("atomize", "skipped", tStatic("ingest.atomLayerDisabled"));
    }

    // Synthesis 自動生成パイプラインは撤退（2026-05-27、design revision）。
    // 砂時計のくびれ（synthesize）は人間に戻し、Cmd-K Composer 経由で再構築する想定。
    // 既存 synthesis ファイルの物理データは保持される。

    // 自動 Lint: 既定は機械判定のみのクイック点検。features.autoFullCheck が ON の
    // ユーザーは、自動で走る点検でも AI 解析（フル点検）まで行う（2026-09-18 決定）。
    // ON でも自動の手当て（冗長の自動統合・孤立の自動リンク）は追加しない — 直すのは人のまま
    // （2026-09-17 決定を維持）。
    try {
      let snapshots = buildWikiSnapshots(visibleWikiFiles, fm.wikiMetas, fm.getCachedDoc);
      const validNoteIds = new Set(getActiveNotes(fm.noteIndex).map((n) => n.noteId));
      // 機械的な自動アーカイブ（LLM 不要）を lint 本体より先に実行する
      snapshots = await autoArchiveEmptyWiki(
        snapshots,
        validNoteIds,
        fm.handleArchiveWikiFile,
        setIngestToast,
        new Set((fm.noteIndex?.notes ?? []).map((n) => n.noteId)),
      );
      if (snapshots.length < 2) {
        updateStage("lint", "skipped", tStatic("ingest.needTwoWikis", { count: String(snapshots.length) }));
      } else {
        const autoFullCheck = isAutoFullCheckEnabled();
        updateStage(
          "lint",
          "running",
          tStatic(autoFullCheck ? "ingest.analyzingWikisFull" : "ingest.analyzingWikis", { count: String(snapshots.length) }),
        );
        // localOnly: 設定 OFF なら機械判定のみ、ON なら AI 解析まで行う。
        const rawReport = await lintWikis(snapshots, getGenerationLanguage(), !autoFullCheck, signal);
        // 資料の一部欠落（missing-source）は /lint が noteIndex を持たないため client 側で
        // 検出し、ここで合流させる（他の機械判定と同じクイック点検の一部として扱う）。
        const report = mergeMissingSourceIssues(rawReport, detectMissingSourceIssues(snapshots, validNoteIds));
        const issues = report.issues;

        // contradiction はトーストで通知（人間が判断、自動修正不可）
        const contradictions = issues.filter((i) => i.type === "contradiction");
        if (contradictions.length > 0) {
          setIngestToast((prev) => ({
            items: [
              ...(prev?.items ?? []),
              ...contradictions.map((c) => ({
                id: `lint:${crypto.randomUUID()}`,
                status: "error" as const,
                noteTitle: `⚠ ${c.title}`,
                result: c.suggestion,
              })),
            ],
          }));
        }

        // orphan / redundant / stale はここでは自動手当てせず、印（バッジ）だけ立てて
        // 手入れ画面（フル点検）での人の判断に委ねる。
        applyLintBadgeFromReport(report);
        updateStage(
          "lint",
          "done",
          issues.length > 0 ? `${issues.length} issues` : tStatic("ingest.noIssues"),
        );
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) {
        updateStage("lint", "skipped", tStatic("ingest.aborted"));
      } else {
        // Lint 失敗は ingest 全体には影響させない
        console.error("Lint failed:", err);
        updateStage("lint", "error", localizeAiError(err));
      }
    }

    ingestAbortRef.current.delete(abortController);
    ingestRunningRef.current = false;
  }, [fm, visibleWikiFiles, capture.handleRecordKnowledged, currentExistingWikiRefs]);

  const enqueueIngest = useCallback((noteId: string, noteTitle: string, doc: import("./lib/document-types").GraphiumDocument) => {
    // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）。
    // ノート / メモ / 一括 Knowledge 化のすべてがここを通るチョークポイント。
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    if (ingestQueueRef.current.some((j) => j.noteId === noteId)) return;
    const newItem: IngestToastItem = { id: noteId, status: "queued", noteTitle };
    ingestQueueRef.current.push({ noteId, noteTitle, doc });
    ingestPending.add(noteId, noteTitle);
    setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
    processIngestQueue();
  }, [processIngestQueue]);

  // 一括ナレッジ化で「取り込み済みで変わっていない」ものを外したことを 1 行で知らせる
  // （ノート一覧・素材ギャラリー・投入口の一括で共通）
  const pushSkippedUnchangedNotice = useCallback((count: number) => {
    if (count <= 0) return;
    const newItem: IngestToastItem = {
      id: `ingest-skip-unchanged:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`,
      status: "aborted",
      noteTitle: tStatic("ingest.skippedUnchangedNotes", { count: String(count) }),
      // 案内の行なので、見出しの件数（「N 件中断」）には数えない
      excludeFromCount: true,
    };
    setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
  }, []);

  // ノート ID 配列を Knowledge 化キューへ積む共通処理。AI 派生ノート（wiki）は
  // Knowledge 化の入力にできないため除外し、除外件数はトーストで知らせる
  // （黙って落とさない）。ノート一覧の複数選択・投入口の「まとめてナレッジ化」の
  // 両方から呼ぶ（重複ロジックを持たせない）
  const ingestNoteIds = useCallback(async (ids: string[]) => {
    // AI 未設定なら発火させない（enqueueIngest にも同ガードがあるが、
    // doc ロード等の無駄な前処理に入る前にここで止める）
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    const candidates: { id: string; title: string; modifiedAt: string }[] = [];
    const skippedAi: string[] = [];
    for (const id of ids) {
      const entry = fm.noteIndex?.notes.find((n) => n.noteId === id);
      if (!entry) continue;
      if (entry.source === "ai") {
        skippedAi.push(entry.title || tStatic("nav.untitled"));
        continue;
      }
      candidates.push({ id, title: entry.title || tStatic("nav.untitled"), modifiedAt: entry.modifiedAt });
    }
    if (skippedAi.length > 0) {
      const newItem: IngestToastItem = {
        id: `ingest-skip:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`,
        status: "aborted",
        noteTitle: tStatic("ingest.skippedWikiNotes", { count: String(skippedAi.length) }),
      };
      setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
    }

    // 既にナレッジ化されていて、その後ノートが変わっていないものは一括では外す
    // （個別の「ナレッジに追加」は enqueueIngest を直接呼ぶ別経路なので対象外）。
    const knowledgeMap = buildKnowledgeMap(fm.noteIndex ?? null);
    const loadKnowledgeDoc = createKnowledgeDocLoader(fm.getCachedDoc, fm.loadDoc);
    const toIngest: { id: string; title: string }[] = [];
    let skippedUnchanged = 0;
    for (const { id, title, modifiedAt } of candidates) {
      if (await isUnchangedSinceLastIngest(id, modifiedAt, knowledgeMap.get(id), loadKnowledgeDoc)) {
        skippedUnchanged++;
        continue;
      }
      toIngest.push({ id, title });
    }
    pushSkippedUnchangedNotice(skippedUnchanged);
    if (toIngest.length === 0) return;

    // doc 本体をロードしてキューに積む
    for (const { id, title } of toIngest) {
      const doc = await fm.loadDoc(id);
      if (!doc) continue;
      enqueueIngest(id, title, doc);
    }
  }, [fm, enqueueIngest, pushSkippedUnchangedNotice]);

  // ── 知見はあるのにトピックがまだ無い資料（トピックの段の取りこぼし）──
  // トピックの段は 1 本ずつしか進まず、待ち行列はアプリの中にしか無い。まとめて取り込んだあとに
  // アプリを閉じると、知見だけができて、トピックの段は何も残さずに消える（source-topic-backfill.ts）。
  // 対象は毎回データから選び直す。控えには「回したが何も作らなかった」資料だけを残す
  const listSourceTopicBackfillEntries = useCallback((): SourceTopicBackfillEntry[] => {
    const cur = fmRef.current;
    const hidden = new Set(
      (cur.rawNoteIndex?.notes ?? []).filter((n) => n.deletedAt || n.archivedAt).map((n) => n.noteId),
    );
    const entries: SourceTopicBackfillEntry[] = [];
    for (const [id, meta] of cur.wikiMetas) {
      if (hidden.has(id) || (meta.kind !== "claim" && meta.kind !== "topic")) continue;
      entries.push({ id, kind: meta.kind, derivedFromNotes: meta.derivedFromNotes, derivedFromClaims: meta.derivedFromClaims });
    }
    return entries;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sourceTopicCheckpointIo = useMemo(() => ({
    readCheckpoint: async () => parseSourceTopicBackfillCheckpoint(
      await readAppDataFile<unknown>(SOURCE_TOPIC_BACKFILL_CHECKPOINT_KEY, SOURCE_TOPIC_BACKFILL_CHECKPOINT_FILE),
    ),
    saveCheckpoint: (next: unknown) => writeAppDataFile(SOURCE_TOPIC_BACKFILL_CHECKPOINT_KEY, SOURCE_TOPIC_BACKFILL_CHECKPOINT_FILE, next),
    log: (...args: unknown[]) => console.warn(...args),
  }), []);
  /** トピックの段を回したが何も作らなかった資料を控えに残す（次から一括の対象に出さない） */
  const settleSourceWithoutTopics = useCallback(async (sourceId: string) => {
    const claims = countClaimsBySource(listSourceTopicBackfillEntries()).get(sourceId) ?? 0;
    if (claims === 0) return;
    await settleSourceTopicBackfill(sourceId, { claims, reason: "no-topic" }, sourceTopicCheckpointIo);
  }, [listSourceTopicBackfillEntries, sourceTopicCheckpointIo]);

  // 素材 1 件を Knowledge 化する（URL / PDF / Word。対応外の種類は何もしない）。
  // 素材ギャラリーの 1 件ずつの「ナレッジ化」と、まとめてのナレッジ化（ingestMediaEntries）から呼ぶ。
  // 知見の抽出と保存は mediaIngestQueueRef で 1 件ずつ順に、トピック段は
  // runSourceTopicStageForNoteApp のキューで 1 件ずつ順に進む。トーストの行には今の段階を出す
  const ingestMediaEntry = useCallback((entry: MediaIndexEntry) => {
    // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    // ナレッジに保存する出どころ id は URL / fileId ベースの安定 ID。toast ID とは別にしておくことで、
    // 同じ素材を取り込み直しても逆引き（Knowledge 化済み判定・取り込み済みの判定）が壊れない
    const sourceNoteId = mediaKnowledgeSourceId(entry);
    if (!sourceNoteId) return;
    const abortController = new AbortController();
    ingestAbortRef.current.add(abortController);
    const signal = abortController.signal;
    const toastId = `media-toast:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
    const sourceTitle = entry.type === "url"
      ? entry.name || entry.url
      : entry.name || (entry.type === "pdf" ? "PDF" : "Word");
    const newItem: IngestToastItem = {
      id: toastId,
      status: "queued",
      noteTitle: entry.name || (entry.type === "url" ? entry.url : entry.fileId),
    };
    setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
    ingestPending.add(sourceNoteId, newItem.noteTitle);
    const updateItem = (patch: Partial<IngestToastItem>) => {
      setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === toastId ? { ...i, ...patch } : i) }));
    };
    const showStep = (detail: string, status: "generating" | "saving" = "generating") => updateItem({ status, detail });

    // 知見の抽出と保存。前の素材のこの段が終わってから始める
    const claimStage = mediaIngestQueueRef.current.then(async () => {
      if (signal.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      ingestPending.start(sourceNoteId);
      const claimsOn = isClaimsEnabled();
      const readingStep = tStatic(claimsOn ? "ingest.stepExtractingClaims" : "ingest.stepReadingText");
      // 実行時点の既存ナレッジ一覧（同じバッチの前の素材が作った知見も含む）
      const existingWikis = withTopicOneLiners(currentExistingWikiRefs(), fm.getCachedDoc);
      const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
      const extractAndIngest = async () => {
        if (entry.type === "url") {
          showStep(readingStep);
          return ingestFromUrl(entry.url, existingWikis, getGenerationLanguage(), knowledgeSchema, claimsOn, signal);
        }
        showStep(tStatic("ingest.stepLoadingFile"));
        const provider = getActiveProvider();
        if (entry.type === "conversation") {
          const body = await provider.loadMediaText?.(entry.fileId);
          if (body === undefined) throw new Error(tStatic("ingest.conversationNoText"));
          showStep(readingStep);
          return ingestFromConversation(body, entry.name, sourceNoteId, existingWikis, getGenerationLanguage(), knowledgeSchema, claimsOn, signal);
        }
        // Word はプロバイダの URL から実体の fileId を引き直す（従来どおり）
        const fileId = entry.type === "document" ? provider.extractFileId(entry.url) ?? entry.fileId : entry.fileId;
        const blobUrl = await provider.getMediaBlobUrl(fileId);
        const blob = await (await fetch(blobUrl, { signal })).blob();
        showStep(readingStep);
        return entry.type === "pdf"
          ? ingestFromPdf(blob, entry.name || "document.pdf", sourceNoteId, existingWikis, getGenerationLanguage(), knowledgeSchema, claimsOn, signal)
          : ingestFromDocx(blob, entry.name || "document.docx", sourceNoteId, existingWikis, getGenerationLanguage(), knowledgeSchema, claimsOn, signal);
      };
      const result = await extractAndIngest();
      if (result.wikis.length > 0) {
        showStep(tStatic("ingest.stepSavingClaims", { count: String(result.wikis.length) }), "saving");
      }
      const saved = { created: 0, merged: 0, summary: false };
      const savedFramePairs: { wiki: IngesterOutput; id: string }[] = [];
      const noteIndexForLinks = buildNoteIndex(latestNoteIndexRef.current);
      // 知見の本文の引用の解決先。AI には result.sourceTitle（抽出した題）を渡しているので別名に入れる
      const citableSource = {
        id: sourceNoteId,
        title: entry.type === "url" ? urlReferenceTitle(entry.name, entry.url, result.sourceTitle) : sourceTitle,
        aliases: [result.sourceTitle, sourceTitle],
      };
      for (const wiki of result.wikis) {
        // 停止後は残りを保存しない（統合は書き直しの AI 呼び出しを伴う）
        if (signal.aborted) break;
        // 「既存の知見に統合」の提案は、ノートの取り込みと同じく反映する。以前は素材だけ
        // 提案を無視して毎回新規作成しており、同じ素材を取り込み直すたびに知見が増えていた
        if (wiki.suggestedAction === "merge" && wiki.mergeTargetId) {
          const targetId = wiki.mergeTargetId;
          try {
            const existingDoc = fm.getCachedDoc(`wiki:${targetId}`) ?? await fm.loadDoc(`wiki:${targetId}`);
            // 統合先は同じ種類のページに限る（既存一覧にはトピックも並ぶので、知見をトピックへ書き足さない）
            if (existingDoc?.wikiMeta?.kind === wiki.kind) {
              const mergedDoc = await rewriteAndMerge(existingDoc, wiki, sourceNoteId, result.model, getGenerationLanguage(), noteIndexForLinks, undefined, knowledgeSchema, citableSource);
              await fm.handleSaveWikiFile(targetId, mergedDoc, {
                activityType: "wiki_merge",
                agentLabel: result.model ?? undefined,
                sources: [sourceNoteId],
              });
              embedWikiSections(targetId, mergedDoc).catch(() => {});
              wikiLog.append("merge", [targetId], `Merged into "${wiki.title}" from "${sourceTitle}"`).catch(() => {});
              saved.merged++;
              savedFramePairs.push({ wiki, id: targetId });
              continue;
            }
          } catch { /* 統合できなければ新規作成に倒す（ノートの取り込みと同じ） */ }
        }
        const wikiDoc = buildWikiDocument(wiki, sourceNoteId, result.model, citableSource.title, undefined, getGenerationLanguage(), noteIndexForLinks, undefined, undefined, [citableSource]);
        if (!wikiDoc) continue; // summary は新規生成を停止済み
        const newId = await fm.handleCreateWikiFile(wikiDoc);
        embedWikiSections(newId, wikiDoc).catch(() => {});
        recentWikiRefsRef.current.set(newId, { id: newId, title: wikiDoc.title, kind: wiki.kind });
        wikiLog.append("ingest", [newId], `Created "${wiki.title}" from "${sourceTitle}"`).catch(() => {});
        saved.created++;
        savedFramePairs.push({ wiki, id: newId });
      }
      // 2 パス目: 兄弟知見への title → id 解決（素材取り込みは既存一覧を渡さない）
      await applyFrameTitleResolution(fm, savedFramePairs);
      pushRationalePrompt(savedFramePairs.map((p) => p.id), sourceNoteId);

      // 資料ごとの要約ページ（カーパシー LLM Wiki の summary page）。外部資料だけ・設定で
      // オプトイン。知見の抽出とは別の 1 回の呼び出しで、本文は出典つきページと同じ決まり
      // （1 文ごとに [[source:id]]）で書くので、トピックと同じ出典照合にかけられる。
      // 同じ資料の取り込み直しでは 2 枚目を作らず既存の要約ページを書き直す。
      // 失敗しても取り込み全体は止めない（理由はトーストの注記に出す）。
      let summaryNotice: string | undefined;
      if (isSourceSummariesEnabled() && isSummarySourceId(sourceNoteId) && !isBlankText(result.sourceText) && !signal.aborted) {
        showStep(tStatic("ingest.stepSummarizing"));
        const summaryLanguage = getGenerationLanguage();
        const summary = await summarizeSource(
          { id: sourceNoteId, title: result.sourceTitle, text: result.sourceText },
          summaryLanguage,
          knowledgeSchema,
          undefined,
          signal,
        );
        if ("error" in summary) {
          if (!(isAbortError(summary.error) || signal.aborted)) {
            summaryNotice = tStatic("ingest.summaryFailed", { reason: localizeAiError(summary.error) });
          }
        } else {
          const sourceRefs = [{ id: sourceNoteId, title: result.sourceTitle }];
          const noteIdx = buildNoteIndex(latestNoteIndexRef.current);
          const existingSummaryId = findSourceSummaryId(fm.wikiMetas, sourceNoteId);
          const existingSummaryDoc = existingSummaryId
            ? (fm.getCachedDoc(`wiki:${existingSummaryId}`) ?? await fm.loadDoc(`wiki:${existingSummaryId}`))
            : null;
          if (existingSummaryId && existingSummaryDoc?.wikiMeta) {
            const rewritten = rebuildSourceBackedWikiDocument(existingSummaryDoc, summary.body, sourceRefs, summary.model, noteIdx, "summary", summaryLanguage);
            await fm.handleSaveWikiFile(existingSummaryId, rewritten, {
              activityType: "wiki_cross_update",
              agentLabel: summary.model ?? undefined,
              sources: [sourceNoteId],
            });
            embedWikiSections(existingSummaryId, rewritten).catch(() => {});
            wikiLog.append("cross-update", [existingSummaryId], `Rewrote summary of "${sourceTitle}"`).catch(() => {});
          } else {
            const summaryDoc = buildSourceBackedWikiDocument("summary", result.sourceTitle, summary.body, sourceRefs, summary.model, noteIdx, summaryLanguage);
            const newId = await fm.handleCreateWikiFile(summaryDoc, {
              activityType: "wiki_ingest",
              agentLabel: summary.model ?? undefined,
              sources: [sourceNoteId],
            });
            embedWikiSections(newId, summaryDoc).catch(() => {});
            recentWikiRefsRef.current.set(newId, { id: newId, title: summaryDoc.title, kind: "summary" });
            wikiLog.append("ingest", [newId], `Created summary of "${sourceTitle}"`).catch(() => {});
          }
          saved.summary = true;
        }
      }
      return { ...result, saved, summaryNotice };
    });
    // 失敗・中断でも次の素材に順番を回す
    mediaIngestQueueRef.current = claimStage.then(() => undefined, () => undefined);

    (async () => {
      try {
        const result = await claimStage;
        ingestPending.finish(sourceNoteId, "claims");
        // 知見（wiki）が 0 件でも、資料がトピック段に積める（sourceText がある）なら
        // 続行する — トピックは資料から作られるので知見の有無だけでは失敗にしない。
        // 本文も説明文も取れない資料は知見の ON/OFF に関係なくここで「内容不足」になる
        // （ingestFrom* は送る本文が空なら /api/wiki/ingest を呼ばずに知見 0 件で返す）。
        if (result.wikis.length === 0 && isBlankText(result.sourceText)) {
          updateItem({ status: "error", detail: undefined, result: tStatic("ingest.insufficientContent") });
          return;
        }
        // トピック（新形式）は知見の有無に関係なく資料そのものから作る。
        let topicDetail = "";
        let topicsTouched = 0;
        let topicResult: SourceTopicStageResult | undefined;
        if (!isBlankText(result.sourceText)) {
          // トピック段は取り込み全体で 1 件ずつ。順番が来るまでは「順番待ち」と出す
          showStep(tStatic("ingest.stepWaitingTopics"));
          topicResult = await runSourceTopicStageForNoteApp([{
            id: sourceNoteId, title: result.sourceTitle, text: result.sourceText, generatedByModel: result.model ?? undefined,
          }], {
            signal,
            onStart: () => showStep(tStatic("ingest.stepTopics")),
            onWindowProgress: ({ windowIndex, windowTotal }) => showStep(tStatic("ingest.stepTopicsWindow", {
              windowIndex: String(windowIndex + 1),
              windowTotal: String(windowTotal),
            })),
          });
          // 停止で途中まで進んだものは「中断」にする（保存済みの知見・トピックは残る）
          if (signal.aborted) {
            updateItem({ status: "aborted", detail: undefined, result: tStatic("ingest.aborted") });
            return;
          }
          topicsTouched = topicResult.created + topicResult.updated;
          // 回したが何も作らなかった資料は控えに残す（「資料からトピックを作る」に出し続けない）
          if (topicsTouched === 0 && topicResult.failed === 0) void settleSourceWithoutTopics(sourceNoteId);
          const { detail, unchecked } = await formatSourceTopicStageDetail(topicResult);
          topicDetail = ` · ${detail}`;
          pushSourceCheckPrompt(unchecked);
        }
        if (isIngestInsufficient(result.wikis.length, topicsTouched)) {
          updateItem({ status: "error", detail: undefined, result: insufficientIngestMessage(topicResult) });
          return;
        }
        const { created, merged, summary: summarySaved } = result.saved;
        const claimsText = result.wikis.length === 0
          ? tStatic("ingest.noClaimsTopicsOnly")
          : merged > 0
            ? tStatic("ingest.claimsSavedMerged", { count: String(created + merged), merged: String(merged) })
            : tStatic("ingest.claimsSaved", { count: String(created) });
        // 要約ページを作った／書き直したことは結果の行に添える。失敗の理由は独立行の注記に出す
        const summaryText = summarySaved ? ` · ${tStatic("ingest.summarySaved")}` : "";
        updateItem({ status: "success", detail: undefined, result: `${claimsText}${summaryText}${topicDetail}`, notice: ingestResultNotice(result, [result.summaryNotice]) });
        if (topicResult) pushTopicStageFailure(topicResult);
      } catch (err) {
        const aborted = isAbortError(err) || signal.aborted;
        updateItem(aborted
          ? { status: "aborted", detail: undefined, result: tStatic("ingest.aborted") }
          : { status: "error", detail: undefined, result: localizeAiError(err) });
      } finally {
        ingestAbortRef.current.delete(abortController);
        ingestPending.drop(sourceNoteId);
      }
    })();
  }, [fm, currentExistingWikiRefs, runSourceTopicStageForNoteApp, formatSourceTopicStageDetail, pushSourceCheckPrompt, pushRationalePrompt, pushTopicStageFailure, settleSourceWithoutTopics]);

  // 設定の点検・整理「資料からトピックを作る」。知見は作り直さず、トピックの段だけを 1 本ずつ回す
  const sourceTopicBackfill = useMemo(() => ({
    plan: async () => {
      const plan = planSourceTopicBackfill(listSourceTopicBackfillEntries(), await sourceTopicCheckpointIo.readCheckpoint());
      return { sources: plan.sourceIds.length, alreadySettled: plan.alreadySettled };
    },
    run: async (
      onProgress: (progress: { done: number; total: number; topicsTouched: number }) => void,
      signal: AbortSignal,
    ) => {
      if (!ensureAgentConfigured()) return null;
      const entries = listSourceTopicBackfillEntries();
      const plan = planSourceTopicBackfill(entries, await sourceTopicCheckpointIo.readCheckpoint());
      const claimsBySource = countClaimsBySource(entries);
      const { resolveSource } = buildTopicSourceResolvers();
      const result = await runSourceTopicBackfill(plan, {
        resolveSource,
        runTopicStage: (source, stageSignal, onStageProgress) =>
          runSourceTopicStageForNoteApp([source], { signal: stageSignal, onStageProgress }),
        ...sourceTopicCheckpointIo,
        claimsOf: (sourceId) => claimsBySource.get(sourceId) ?? 0,
        onProgress,
        signal,
      });
      if (result.done > 0) {
        wikiLog.append("cross-update", [], `Built topics for ${result.done} source(s) that had claims but no topics`, {
          created: result.created,
          topicsTouched: result.topicsTouched,
          noTopic: result.noTopic,
          unreadable: result.unreadable,
          failedSources: result.failedSources,
          aborted: result.aborted,
        }).catch(() => {});
      }
      return {
        done: result.done,
        total: result.total,
        topicsTouched: result.topicsTouched,
        created: result.created,
        noTopic: result.noTopic,
        unreadable: result.unreadable,
        failedSources: result.failedSources,
        aborted: result.aborted,
        stoppedByFailures: result.stoppedByFailures,
        ...(result.failureError !== undefined ? { failureReason: localizeAiError(result.failureError) } : {}),
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [listSourceTopicBackfillEntries, sourceTopicCheckpointIo, buildTopicSourceResolvers, runSourceTopicStageForNoteApp]);

  // 1 本の資料にトピックの段だけを回す（知見は取り込み済み・トピックが無い素材。前回の続きではノートも）
  const ingestTopicsOnly = useCallback((sourceId: string, title: string) => {
    ingestPending.add(sourceId, title, ["claims"]);
    const abortController = new AbortController();
    ingestAbortRef.current.add(abortController);
    const signal = abortController.signal;
    const toastId = `media-topics:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
    setIngestToast((prev) => ({
      items: [...(prev?.items ?? []), { id: toastId, status: "queued", noteTitle: title }],
    }));
    const updateItem = (patch: Partial<IngestToastItem>) => {
      setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === toastId ? { ...i, ...patch } : i) }));
    };
    const showStep = (detail: string) => updateItem({ status: "generating", detail });
    (async () => {
      try {
        showStep(tStatic("ingest.stepWaitingTopics"));
        let readable = true;
        const topicResult = await runSourceTopicStageForNoteApp([], {
          signal,
          onStart: () => {
            ingestPending.start(sourceId);
            showStep(tStatic("ingest.stepTopics"));
          },
          // 本文は順番が来てから読む（長い待ち行列の間に、全部の本文を抱えない）
          loadSources: async () => {
            const source = await buildTopicSourceResolvers().resolveSource(sourceId);
            if (!source || isBlankText(source.text)) {
              readable = false;
              return [];
            }
            return [{ id: sourceId, title: source.title, text: source.text }];
          },
          onWindowProgress: ({ windowIndex, windowTotal }) => showStep(tStatic("ingest.stepTopicsWindow", {
            windowIndex: String(windowIndex + 1),
            windowTotal: String(windowTotal),
          })),
        });
        if (signal.aborted) {
          updateItem({ status: "aborted", detail: undefined, result: tStatic("ingest.aborted") });
          return;
        }
        if (!readable) {
          updateItem({ status: "error", detail: undefined, result: tStatic("ingest.insufficientContent") });
          return;
        }
        const touched = topicResult.created + topicResult.updated;
        if (touched === 0 && topicResult.failed === 0) await settleSourceWithoutTopics(sourceId);
        const { detail, unchecked } = await formatSourceTopicStageDetail(topicResult);
        pushSourceCheckPrompt(unchecked);
        updateItem(touched === 0 && topicResult.failed > 0
          ? { status: "error", detail: undefined, result: `${tStatic("ingest.topicsOnly")} · ${detail}` }
          : { status: "success", detail: undefined, result: `${tStatic("ingest.topicsOnly")} · ${detail}` });
        pushTopicStageFailure(topicResult);
      } catch (err) {
        const aborted = isAbortError(err) || signal.aborted;
        updateItem(aborted
          ? { status: "aborted", detail: undefined, result: tStatic("ingest.aborted") }
          : { status: "error", detail: undefined, result: localizeAiError(err) });
      } finally {
        ingestAbortRef.current.delete(abortController);
        ingestPending.drop(sourceId);
      }
    })();
  }, [runSourceTopicStageForNoteApp, buildTopicSourceResolvers, settleSourceWithoutTopics, formatSourceTopicStageDetail, pushSourceCheckPrompt, pushTopicStageFailure]);

  // 素材をまとめて Knowledge 化する（素材ギャラリーの一括 Knowledge 化・投入口の「まとめてナレッジ化」）。
  // 取り込み済みで、その後変わっていない素材は外す（ノート一覧の一括と同じ判定）。
  // 1 件ずつの「ナレッジ化」は ingestMediaEntry を直接呼ぶので、明示的な取り込み直しはできる
  const ingestMediaEntries = useCallback(async (entries: MediaIndexEntry[]) => {
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    const knowledgeMap = buildKnowledgeMap(fm.noteIndex ?? null);
    const loadKnowledgeDoc = createKnowledgeDocLoader(fm.getCachedDoc, fm.loadDoc);
    const toIngest: MediaIndexEntry[] = [];
    const unchanged: { entry: MediaIndexEntry; sourceId: string }[] = [];
    for (const entry of entries) {
      const sourceId = mediaKnowledgeSourceId(entry);
      if (!sourceId) continue; // 対応外の種類は何もしない（従来どおり）
      // PDF・Word は中身が違えば別の素材になるので、登録時刻より後に取り込んでいれば変わっていない。
      // URL は登録後にページが変わっても分からないので、取り込み直しは 1 件ずつの「ナレッジ化」で行う
      // AI との会話は伸びるので、登録時刻でなく最後に本文を差し替えた時刻と比べる
      if (await isUnchangedSinceLastIngest(sourceId, entry.conversation?.importedAt ?? entry.uploadedAt, knowledgeMap.get(sourceId), loadKnowledgeDoc)) {
        unchanged.push({ entry, sourceId });
        continue;
      }
      toIngest.push(entry);
    }
    // 知見は取り込み済みでも、トピックの段が終わっていない素材（アプリを閉じて待ち行列が消えた等）は、
    // 知見を作り直さずにトピックの段だけを回す
    const unchangedIds = new Set(unchanged.map((u) => u.sourceId));
    const needTopics = unchanged.length === 0
      ? new Set<string>()
      : new Set(planSourceTopicBackfill(
        listSourceTopicBackfillEntries(),
        await sourceTopicCheckpointIo.readCheckpoint(),
        (sourceId) => unchangedIds.has(sourceId),
      ).sourceIds);
    pushSkippedUnchangedNotice(unchanged.length - needTopics.size);
    for (const entry of toIngest) ingestMediaEntry(entry);
    for (const { entry, sourceId } of unchanged) {
      if (needTopics.has(sourceId)) ingestTopicsOnly(sourceId, entry.name || (entry.type === "url" ? entry.url : entry.fileId));
    }
  }, [fm, ingestMediaEntry, ingestTopicsOnly, listSourceTopicBackfillEntries, sourceTopicCheckpointIo, pushSkippedUnchangedNotice]);

  // 前の起動で終わらなかったナレッジ化の続きを回す（iPad だけ。iOS は裏のアプリを終了させることがある）。
  // 一覧と AI の設定が読めてから 1 回だけ。AI が未設定なら控えを残したまま何もしない
  const resumePendingIngestRef = useRef<() => void>(() => {});
  resumePendingIngestRef.current = () => {
    const { resume, givenUp } = leftoverIngest;
    const notice = (key: "ingest.resumed" | "ingest.resumeGivenUp", items: { title: string }[], status: "success" | "error") => {
      if (items.length === 0) return;
      setIngestToast((prev) => ({
        items: [...(prev?.items ?? []), {
          id: `ingest-resume:${crypto.randomUUID()}`,
          status,
          noteTitle: tStatic(key, { count: String(items.length) }),
          ...(status === "error" ? { result: items.map((i) => i.title).join(" / ") } : {}),
          excludeFromCount: true,
        }],
      }));
    };
    notice("ingest.resumeGivenUp", givenUp, "error");
    void (async () => {
      const resumed: { title: string }[] = [];
      for (const item of resume) {
        const { id, title, done } = item;
        const isNote = !id.includes(":");
        // ノートは、いつもの入口と同じものだけ回す: 一覧にあり（ゴミ箱・アーカイブは一覧に無い）、AI が書いたページではない。
        // 止まっている間に捨てられたノートに、AI を呼ばない
        const note = isNote ? fm.noteIndex?.notes.find((n) => n.noteId === id) : undefined;
        if (isNote && (!note || note.source === "ai")) {
          ingestPending.drop(id);
          continue;
        }
        if (done.includes("claims")) {
          ingestTopicsOnly(id, title);
          resumed.push(item);
          continue;
        }
        const media = fm.mediaIndex?.media.find((m) => mediaKnowledgeSourceId(m) === id);
        if (media) {
          ingestMediaEntry(media);
          resumed.push(item);
          continue;
        }
        const memo = id.startsWith("memo:")
          ? capture.captureIndex?.captures.find((c) => `memo:${c.id}` === id)?.text?.trim()
          : undefined;
        const doc = memo ? buildMemoNoteDoc(memo, tStatic("memo.title")) : isNote ? await fm.loadDoc(id) : null;
        if (doc) {
          enqueueIngest(id, title, doc);
          resumed.push(item);
        } else if (!isNote) {
          // 元の資料が消えていたら控えも消す
          ingestPending.drop(id);
        }
        // 一覧にあるのに読めなかったノートは、控えを残す（置き場の一時的な失敗。次の起動でもう一度）
      }
      // 実際に回し始めた数だけ知らせる
      notice("ingest.resumed", resumed, "success");
    })();
  };
  const ingestResumedRef = useRef(false);
  // aiAvailable は、AI の接続の確かめが済んで使えると分かったときだけ true（読めていないだけの間は始めない）
  const ingestResumeReady = aiAvailable === true && !fm.filesLoading && !!fm.noteIndex && !!fm.mediaIndex && !!capture.captureIndex;
  useEffect(() => {
    if (!__GRAPHIUM_IN_PROCESS_CORE__ || !ingestResumeReady || ingestResumedRef.current) return;
    if (leftoverIngest.resume.length === 0 && leftoverIngest.givenUp.length === 0) return;
    const timer = setInterval(() => {
      if (!isAgentConfigured() || !isStandardTierEnabled()) return;
      clearInterval(timer);
      ingestResumedRef.current = true;
      resumePendingIngestRef.current();
    }, 2000);
    return () => clearInterval(timer);
  }, [ingestResumeReady]);

  // 素材 fileId 配列から Knowledge 化する（投入口の「まとめてナレッジ化」用）。
  // 索引（fm.mediaIndex）から MediaIndexEntry を引けたものだけを対象にする
  // （索引の再構築前後のタイミングで引けないものは黙って外れる = 対応外種類と同じ扱い）
  const ingestMediaFileIds = useCallback((fileIds: string[]) => {
    const index = fm.mediaIndex;
    const entries = fileIds
      .map((fileId) => index?.media.find((m) => m.fileId === fileId))
      .filter((entry): entry is MediaIndexEntry => !!entry);
    void ingestMediaEntries(entries);
  }, [fm.mediaIndex, ingestMediaEntries]);

  // 投入口の完了画面「まとめてナレッジ化」。ノート・素材のどちらも、ノート一覧・
  // 素材ギャラリーの一括 Knowledge 化と同じ経路（ingestNoteIds / ingestMediaFileIds）に流す
  const handleIntakeIngestAll = useCallback((noteIds: string[], mediaFileIds: string[]) => {
    void ingestNoteIds(noteIds);
    ingestMediaFileIds(mediaFileIds);
  }, [ingestNoteIds, ingestMediaFileIds]);

  // 会話の取り込みの完了画面の申し出。候補を数えるだけで、押されるまで AI は呼ばない
  const conversationIntakeState = conversationIntake.state;
  // ノートの題を索引から引く。索引に無い・ゴミ箱のノートは undefined（会話の画面の一覧と候補の選別で同じ条件）
  const noteTitleOf = useCallback(
    (noteId: string): string | undefined => {
      const note = fm.noteIndex?.notes.find((n) => n.noteId === noteId);
      if (!note || note.deletedAt) return undefined;
      return note.title || noteId;
    },
    [fm.noteIndex],
  );
  // メモ一覧の「付け先」の名前。ナレッジのページは wiki: 付きでも付かなくても引く
  const memoSourceLookup = useMemo(() => {
    const titles = new Map<string, string>();
    for (const n of fm.noteIndex?.notes ?? []) {
      if (!n.deletedAt) titles.set(n.noteId, n.title || n.noteId);
    }
    const media = new Map((fm.mediaIndex?.media ?? []).map((m) => [m.fileId, m]));
    return {
      noteTitle: (noteId: string) => titles.get(noteId.startsWith("wiki:") ? noteId.slice("wiki:".length) : noteId),
      asset: (fileId: string) => {
        const entry = media.get(fileId);
        return entry ? { name: entry.name, type: displayTypeOf(entry) } : undefined;
      },
    };
  }, [fm.noteIndex, fm.mediaIndex]);
  // メモの詳細から付け先を開く。素材は一覧を離れず横のピークで（PDF は引用した文・ページへ送る）、ノートは全画面で
  const handleOpenMemoTarget = useCallback(
    (source: MemoSourceView) => {
      if (!source.open) return;
      if ("noteId" in source.open) {
        const { noteId } = source.open;
        navigateToNote(fm.wikiMetas.has(noteId) ? `wiki:${noteId}` : noteId);
        return;
      }
      const { asset } = source.open;
      const entry = fm.mediaIndex?.media.find((m) => m.fileId === asset.fileId);
      if (!entry) return;
      const focus: MaterialFocus | undefined =
        asset.quote || asset.pageNumber !== undefined
          ? {
              key: `memo:${asset.fileId}:${Date.now()}`,
              ...(asset.pageNumber !== undefined ? { pageNumber: asset.pageNumber } : {}),
              ...(asset.quote ? { quote: asset.quote } : {}),
            }
          : undefined;
      setListSidePeekNoteId(null);
      dropPeekFromUrl();
      setListMaterialPeekFocus(focus ? { fileId: entry.fileId, focus } : null);
      setListMaterialPeekEntry(entry);
    },
    [fm.mediaIndex, fm.wikiMetas, navigateToNote, dropPeekFromUrl],
  );
  const conversationOfferEntries = useMemo(() => {
    if (conversationIntakeState.kind !== "done") return null;
    const knowledge = buildKnowledgeMap(fm.noteIndex ?? null);
    const media = fm.mediaIndex?.media ?? [];
    const entries = conversationIngestCandidates(
      conversationIntakeState.importedIds,
      new Set(conversationIntakeState.changedIds),
      media,
      (sourceId) => (knowledge.get(sourceId)?.length ?? 0) > 0,
      (noteId) => noteTitleOf(noteId) !== undefined,
    );
    // 候補が全部ナレッジ化済みのときは、申し出の行そのものを出さない
    //（「発言が多い会話が無い」と出すと事実と違う）。ノートにまとめて外した会話があるときは、その旨を伝えるので出す
    if (
      entries.length === 0 &&
      conversationIngestLeftOutCount(
        conversationIntakeState.importedIds,
        new Set(conversationIntakeState.changedIds),
        media,
        (sourceId) => (knowledge.get(sourceId)?.length ?? 0) > 0,
        (noteId) => noteTitleOf(noteId) !== undefined,
      ) === 0 &&
      conversationIngestCandidates(conversationIntakeState.importedIds, new Set(), media, () => false, (noteId) => noteTitleOf(noteId) !== undefined).length > 0
    ) return null;
    return entries;
  }, [conversationIntakeState, fm.noteIndex, fm.mediaIndex, noteTitleOf]);
  // ノートにまとめてあるため候補から外した会話の本数
  const conversationOfferLeftOut = useMemo(() => {
    if (conversationIntakeState.kind !== "done") return 0;
    const knowledge = buildKnowledgeMap(fm.noteIndex ?? null);
    return conversationIngestLeftOutCount(
      conversationIntakeState.importedIds,
      new Set(conversationIntakeState.changedIds),
      fm.mediaIndex?.media ?? [],
      (sourceId) => (knowledge.get(sourceId)?.length ?? 0) > 0,
      (noteId) => noteTitleOf(noteId) !== undefined,
    );
  }, [conversationIntakeState, fm.noteIndex, fm.mediaIndex, noteTitleOf]);

  // カード選択時のハンドラ:
  // - "ingest-current-note" は現ノートを直接 enqueueIngest して composer を閉じる（プロンプトには流さない）
  // - それ以外は対応するプロンプト文を textarea に流し込む（自動送信はしない）
  const handleComposerCardSelect = useCallback((card: DiscoveryCard) => {
    if (card.action.kind === "custom" && card.action.key === "ingest-current-note") {
      if (fm.activeFileId && fm.activeDoc && fm.activeDoc.source !== "ai") {
        enqueueIngest(fm.activeFileId, fm.activeDoc.title, fm.activeDoc);
      }
      composer.closeComposer();
      return;
    }
    setComposerPrompt(promptForDiscoveryCard(card));
  }, [enqueueIngest, fm.activeFileId, fm.activeDoc, composer]);

  // ノートのタイトルを Retriever に渡す（横断検索で注入するノート本文の断片の引用表示用。
  // 語彙索引の title が空のときの補完）
  useEffect(() => {
    const map = new Map<string, string>();
    for (const n of fm.noteIndex?.notes ?? []) if (n.title) map.set(n.noteId, n.title);
    setNoteTitleMap(map);
  }, [fm.noteIndex]);

  // チャットの来歴の道具（agentic search の段 2）が読む索引・本体・素材を渡す。
  // 道具は実行のたびに最新を読むよう、関数で包んで ref 越しに渡す
  const provGraphRef = useRef({ noteIndex: fm.noteIndex, mediaIndex: fm.mediaIndex, getCachedDoc: fm.getCachedDoc, loadDoc: fm.loadDoc });
  provGraphRef.current = { noteIndex: fm.noteIndex, mediaIndex: fm.mediaIndex, getCachedDoc: fm.getCachedDoc, loadDoc: fm.loadDoc };
  useEffect(() => {
    setProvGraphData({
      entries: () => provGraphRef.current.noteIndex?.notes ?? [],
      getCachedDoc: (key) => provGraphRef.current.getCachedDoc(key),
      loadDoc: (noteId) => provGraphRef.current.loadDoc(noteId),
      media: () => provGraphRef.current.mediaIndex?.media ?? [],
    });
    return () => setProvGraphData(null);
  }, []);

  // 構造化インデックスを Retriever に注入（Wiki メタ変更時に更新）
  useEffect(() => {
    if (fm.wikiFiles.length > 0 && fm.wikiMetas.size > 0) {
      const entries = buildWikiIndex(fm.wikiFiles, fm.wikiMetas, fm.getCachedDoc);
      const text = formatWikiIndexForLLM(entries);
      // 一覧が大きいときは、質問に近い題へ絞る関数も渡す（全部は渡さない）
      setWikiIndexForRetriever(
        text,
        text.length > WIKI_INDEX_FULL_CHARS ? (rankedIds) => formatWikiIndexForQuery(entries, rankedIds) : undefined,
      );
      // タイトルマップを Retriever に設定（引用用・AI の「ページを読む」道具の題の解決にも使う）。
      // 本体をまだ読み込んでいないページもあるので、無ければ索引の題で埋める
      // （キャッシュだけだと、読んでいないページを題で開けなかった）
      const titleMap = new Map<string, string>();
      for (const wf of fm.wikiFiles) {
        const title = fm.getCachedDoc(`wiki:${wf.id}`)?.title ?? fm.wikiMetas.get(wf.id)?.title;
        if (title) titleMap.set(wf.id, title);
      }
      setWikiTitleMap(titleMap);
      // 種別マップを Retriever に設定（<knowledge> のセクション分け・引用マーカーの種別表示用）
      const kindMap = new Map<string, WikiKind>();
      for (const [id, meta] of fm.wikiMetas) kindMap.set(id, meta.kind);
      setWikiKindMap(kindMap);
      // トピックが束ねている知見のタイトル（トピック本文だけだと「この概要の根拠は
      // どの知見か」が消えるので、タイトルだけ 1 行添えて辿れるようにする）
      const topicMembers = new Map<string, string[]>();
      for (const [id, meta] of fm.wikiMetas) {
        if (meta.kind !== "topic") continue;
        const titles = (meta.derivedFromClaims ?? [])
          .map((claimId) => titleMap.get(claimId) ?? fm.wikiMetas.get(claimId)?.title ?? "")
          .filter((t) => t.length > 0);
        if (titles.length > 0) topicMembers.set(id, titles);
      }
      setWikiTopicMembers(topicMembers);
    } else {
      setWikiIndexForRetriever("");
      setWikiTitleMap(new Map());
      setWikiKindMap(new Map());
      setWikiTopicMembers(new Map());
    }
  }, [fm.wikiFiles, fm.wikiMetas, fm.getCachedDoc]);

  // モデル名が "unknown" で保存されたトピックに、書いたモデルを利用量の記録から書き戻す（起動時に 1 回）。
  // v0.156.4〜v0.173.3 の「資料からトピックを作る」が記録用のモデル名を渡していなかった（#1906 で修正）。
  // 利用量の記録は端末ごと（サーバーのデータ置き場）なので、照らし合わせて決まらなかったページは
  // この端末で覚えて次から飛ばす（全体の「済み」の印にすると、作った端末で直せなくなる）。
  const unknownModelBackfillDoneRef = useRef(false);
  useEffect(() => {
    if (unknownModelBackfillDoneRef.current) return;
    if (fm.wikiMetas.size === 0 || !fm.noteIndex) return;
    unknownModelBackfillDoneRef.current = true;
    const SKIP_KEY = "graphium.unknownModelBackfill.unresolved.v1";
    let skip = new Set<string>();
    try {
      const raw = localStorage.getItem(SKIP_KEY);
      if (raw) skip = new Set(JSON.parse(raw) as string[]);
    } catch { /* 読めなければ全件を見る */ }
    const candidateIds: string[] = [];
    for (const [id, meta] of fm.wikiMetas) {
      if (meta.model !== "unknown" || skip.has(id)) continue;
      // 本文はキャッシュ済み（メタより先に積まれる）。資料から書いたトピックだけを対象にする
      if (isUnknownModelTopic(fm.getCachedDoc(`wiki:${id}`))) candidateIds.push(id);
    }
    if (candidateIds.length === 0) return;
    void (async () => {
      try {
        const res = await fetch(`${apiBase()}/usage`);
        if (!res.ok) return;
        const data = (await res.json()) as { raw?: UsageEventLite[]; mode?: string };
        // 記録を持たない動き方（vercel）は何もしない
        if (data.mode === "vercel" || !Array.isArray(data.raw)) return;
        const unresolvedIds: string[] = [];
        const result = await runUnknownModelBackfill({
          candidateIds,
          events: data.raw,
          loadDoc: async (id) => fmRef.current.getCachedDoc(`wiki:${id}`) ?? (await fmRef.current.loadDoc(`wiki:${id}`)),
          // activityType なし = 来歴上の編集にしない（モデル名だけを書き戻す。modifiedAt も進めない）
          saveDoc: (id, doc) => fmRef.current.handleSaveWikiFile(id, doc),
          onUnresolved: (id) => unresolvedIds.push(id),
        });
        if (unresolvedIds.length > 0) {
          try {
            localStorage.setItem(SKIP_KEY, JSON.stringify([...skip, ...unresolvedIds]));
          } catch { /* 覚えられなくても次の起動で同じ判定をするだけ */ }
        }
        console.info("[unknown-model-backfill]", { candidates: candidateIds.length, ...result });
      } catch (err) {
        console.warn("[unknown-model-backfill] failed:", err);
      }
    })();
  }, [fm.wikiMetas, fm.noteIndex, fm.getCachedDoc]);

  // 知見・洞察の既定をオフに変えた版で初めて開いたとき、隠れたページがある人に一度だけ知らせる
  // （件数の多いページが黙って消えると、失われたように見えるため）。保存すると目印が付き、次からは出ない。
  // 起動中にほかの保存で目印が付いても出せるよう、判定は最初の描画で 1 回だけ読む
  const [claimsNoticePending, setClaimsNoticePending] = useState(claimsTurnedOffByDefaultChange);
  const hiddenPageCount = fm.wikiMetas.size > 0 ? fm.wikiFiles.length - visibleWikiFiles.length : 0;
  useEffect(() => {
    if (!claimsNoticePending || hiddenPageCount === 0) return;
    setClaimsNoticePending(false);
    saveSettings(loadSettings());
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        {
          id: "knowledge-hidden-notice",
          status: "success" as const,
          noteTitle: tStatic("knowledge.hiddenNotice.title"),
          notice: tStatic("knowledge.hiddenNotice.body"),
          excludeFromCount: true,
          keepOpen: true,
          action: {
            label: tStatic("knowledge.hiddenNotice.open"),
            onClick: () => window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } })),
          },
        },
      ],
    }));
  }, [claimsNoticePending, hiddenPageCount]);

  // 定期 Lint: アプリ起動時に前回 Lint から 24h 以上経過していれば自動実行
  const startupLintDoneRef = useRef(false);
  useEffect(() => {
    if (startupLintDoneRef.current) return;
    if (visibleWikiFiles.length < 2) return;
    // ファイル一覧は wikiMetas（と本文キャッシュ）より先に届く。メタが揃う前に実行済みの印を
    // 立てるとスナップショットが 0 件のまま抜けて、起動時の点検が一度も走らなくなる
    // （2026-09-17 に確認）。use-file-manager はキャッシュを積んでから setWikiMetas するので、
    // メタが揃っていれば本文も揃っている — 空トピックの誤アーカイブも起きない。
    if (fm.wikiMetas.size < 2) return;
    // ノート索引も待つ。null のまま自動アーカイブへ進むと、有効なノートが 0 件に見える。
    if (!fm.noteIndex) return;

    startupLintDoneRef.current = true;

    (async () => {
      try {
        const lastLint = await wikiLog.getLastTimestamp("lint");
        const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
        if (lastLint && Date.now() - new Date(lastLint).getTime() < TWENTY_FOUR_HOURS) {
          return; // 24h 未満 → スキップ
        }

        let snapshots = buildWikiSnapshots(visibleWikiFiles, fm.wikiMetas, fm.getCachedDoc);
        const validNoteIds = new Set(getActiveNotes(fm.noteIndex).map((n) => n.noteId));
        // 機械的な自動アーカイブ（LLM 不要）を lint 本体より先に実行する
        snapshots = await autoArchiveEmptyWiki(
          snapshots,
          validNoteIds,
          fm.handleArchiveWikiFile,
          setIngestToast,
          new Set((fm.noteIndex?.notes ?? []).map((n) => n.noteId)),
        );
        if (snapshots.length < 2) return;

        // localOnly: 設定 OFF なら機械判定のみのクイック点検、ON なら AI 解析まで行う
        // フル点検（2026-09-18 決定）。ON でも自動の手当て（統合・リンク）は追加しない。
        const autoFullCheck = isAutoFullCheckEnabled();
        const rawReport = await lintWikis(snapshots, getGenerationLanguage(), !autoFullCheck);
        // 資料の一部欠落（missing-source）は client 側で検出して合流させる（上と同じ理由）。
        const report = mergeMissingSourceIssues(rawReport, detectMissingSourceIssues(snapshots, validNoteIds));
        applyLintBadgeFromReport(report);

        // contradiction のみトースト通知（人間が判断、自動修正不可）。gap は LLM 分析でしか
        // 出ないので、クイック点検の経路ではそもそも来ない。
        const contradictions = report.issues.filter((i) => i.type === "contradiction");
        if (contradictions.length > 0) {
          setIngestToast((prev) => ({
            items: [
              ...(prev?.items ?? []),
              ...contradictions.slice(0, 3).map((issue) => ({
                id: `auto-lint:${crypto.randomUUID()}`,
                status: "error" as const,
                noteTitle: `\u26a0 ${issue.title}`,
                result: issue.suggestion,
              })),
            ],
          }));
        }

        wikiLog
          .append(
            "lint",
            [],
            `Startup ${autoFullCheck ? "full (AI) check" : "quick check"}: ${report.issues.length} issue(s)`,
          )
          .catch(() => {});
      } catch {
        // 起動時 Lint 失敗は静かに無視
      }
    })();
  }, [visibleWikiFiles, fm.wikiMetas, fm.getCachedDoc, fm.noteIndex]);

  const t = useT();

  // エディタ参照（メディアリネーム時のブロック同期用）
  const noteEditorRef = useRef<any>(null);

  // ── モバイル受信箱: 接続と取り込み ────────────────────────────────
  // 同期フォルダ（<root>/Inbox/ の親）を選ぶ。選択したら localStorage に永続化し、
  // setInboxRoot の CustomEvent 経由で useInboxConfig が更新される → inboxSource が
  // 差し替わり、受信箱が即座に再スキャンされる（設定モーダル側の表示も同時に追従）。
  // desktop 専用（Tauri）。
  const handlePickInboxRoot = useCallback(async (): Promise<string | null> => {
    if (!isTauri()) return null;
    try {
      const picked = await pickInboxRoot(getInboxRoot() ?? undefined);
      if (picked) setInboxRoot(picked);
      return picked;
    } catch (e) {
      console.error("[inbox] folder pick failed", e);
      return null;
    }
  }, []);

  // 受信箱の未取り込みメディアを active MediaProvider に取り込む。
  // refs を渡すと選択取り込み、省略すると全部取り込み（受信箱ビューの 2 ボタンに対応）。
  // 取り込んだものは既定で Inbox から削除（keep-archive 設定時は _imported/ へ退避）
  // されるので、再スキャンで一覧から消える。
  //
  // dedup は 2 段構え:
  //   - run 間: media-index の capture.checksum 集合をスナップショットとして seed する
  //   - run 内: 同じ Set を「これから取り込む checksum」で成長させ、同一 run 内の
  //             同一内容の二重取込を弾く（importer が isAlreadyImported を各件呼ぶ直前に判定）
  // importer は success を個別通知しないため、「未取り込み → これから取り込む」の
  // タイミング（isAlreadyImported が false を返す瞬間）で Set に add する。
  //
  // 戻り値は取り込みの結果（右パネルの受信箱が、取り込んだものを本文に入れるのに使う）。
  // quiet: 成功の知らせを出さない（本文に入ったこと自体が結果なので、1 枚ごとにトーストを
  // 出さない）。失敗があったときは quiet でも知らせる。
  const handleImportFromInbox = useCallback(async (
    refs?: CaptureRef[],
    opts?: { quiet?: boolean },
  ): Promise<{ result: InboxImportResult; captured: Map<string, InboxCapturedPayload> } | null> => {
    if (!isTauri()) return null;
    // root 未設定ならフォルダ選択を促す。選ばれなければ何もしない。
    let root = getInboxRoot();
    if (!root) {
      root = await handlePickInboxRoot();
      if (!root) return null;
    }
    // 取り込んだメモ・URL の中身（着地先の ID → 中身）。本文にブロックとして入れるときに使う
    const captured = new Map<string, InboxCapturedPayload>();
    // dedup 用チェックサム集合（run 間スナップショット + run 内成長）。
    const seen = new Set<string>();
    for (const m of fm.mediaIndex?.media ?? []) {
      if (m.capture?.checksum) seen.add(m.capture.checksum);
    }
    const isAlreadyImported = (checksum: string): boolean => {
      if (seen.has(checksum)) return true;
      // 未取り込み → importer はこの直後に取り込む。後続の同一内容を二重取込しないよう記録する。
      seen.add(checksum);
      return false;
    };
    const pushResultToast = (
      status: "success" | "error",
      result: string,
    ) => {
      // ingestToast を流用（AI ガードと同じ単一アイテム置換パターン。固定 id で連続実行でも 1 件）。
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== "inbox-import"),
          { id: "inbox-import", status, noteTitle: tStatic("mobile.importResult"), result },
        ],
      }));
    };
    try {
      const res = await runInboxImport({
        transport: new FolderInbox(root),
        uploadAsset: fm.handleUploadAsset,
        isAlreadyImported,
        // 取り込み成功後の Inbox 側ファイルの後処理。既定は削除（中身は vault に
        // 着地済みなので冗長コピーを同期フォルダ = クラウドに残さない）。
        // 受信箱のフォルダ設定トグルで「処理済みを _imported/ に残す」を選んだ人だけ
        // アーカイブ。実行時に localStorage を直接読む（表示 state の鮮度に依存しない）。
        disposal: getInboxKeepArchive() ? "archive" : "delete",
        // 未指定なら全件（「全部取り込み」）。
        ...(refs ? { only: refs } : {}),
        // メモ / URL のネイティブ捕獲（.graphium.json）を本物の実体に振り分ける。
        // importer は着地先を知らない（依存注入）— ここが唯一の配線点。
        handlers: {
          // メモ → デスクトップのメモ（capture-store）。書いた時刻を createdAt に引き継ぐ。
          // 保存失敗は handleImportCapture が throw → importer が failed に数え、
          // Inbox に残る（再試行可能）。
          memo: async (payload) => {
            const id = await capture.handleImportCapture(
              payload.text,
              payload.createdAt,
              payload.folder,
            );
            captured.set(id, { kind: "memo", text: payload.text, createdAt: payload.createdAt });
            return { fileId: id };
          },
          // URL → URL ブックマーク素材（media-index の url エントリ）。メタは
          // モバイル側で取得済みのものをそのまま使い、デスクトップでは再取得しない。
          // handleAddUrlBookmark が URL 重複を吸収（既存ならエントリを増やさない）。
          // capture: meta を付けて出自と checksum を残す（run 間の冪等 dedup が
          // media-index の checksum 集合で効くようになる）。
          url: async (payload, { meta }) => {
            const domain = extractDomain(payload.url);
            const fileId = generateUrlBookmarkId();
            captured.set(fileId, {
              kind: "url",
              url: payload.url,
              title: payload.title?.trim() || domain,
              description: payload.description ?? "",
              domain,
            });
            fm.handleAddUrlBookmark({
              fileId,
              name: payload.title?.trim() || domain,
              type: "url",
              mimeType: "text/x-uri",
              url: payload.url,
              thumbnailUrl: getFaviconUrl(domain),
              uploadedAt: payload.createdAt,
              usedIn: [],
              urlMeta: {
                domain,
                ...(payload.description ? { description: payload.description } : {}),
                ...(payload.ogImage ? { ogImage: payload.ogImage } : {}),
              },
              capture: meta,
              // 送信時に指定されたフォルダをそのまま素材に付ける（メディアと同じ扱い）
              ...(payload.folder?.trim()
                ? { noteContexts: [payload.folder.trim()] }
                : {}),
            });
            return { fileId };
          },
        },
      });
      await fm.refreshMediaIndex();
      // 届いた写真は、一括取り込みと同じく裏で文字を読み取る（送れば、あとは探せる状態にする）
      intakeOcr.enqueue(selectInboxOcrTargets(res.imported, getLatestMediaIndex()?.media));
      // 届いた音声も、デスクトップなら裏で文字起こしする（1 本ずつ順に。モデルが無ければ取得して待つ）
      // 知らせはナレッジ生成のトースト（ingestToast）とは別の専用トースト（InboxTranscribeToast）に出す。
      // 取得の進み具合は 1 件を置き換え続け、文字にできなかった音声は赤い error にせず（取り込みは成功している）、
      // 閉じるまで残る中立の知らせにする
      const addTranscribeNotice = (id: string, text: string) =>
        setInboxTranscribeToast((prev) => ({
          download: prev?.download ?? null,
          modelReady: prev?.modelReady ?? false,
          notices: [...(prev?.notices ?? []), { id, text }],
        }));
      const mediaForTranscribe = getLatestMediaIndex()?.media;
      enqueueInboxTranscribe(
        selectInboxTranscribeTargets(res.imported, mediaForTranscribe),
        {
          modelDownloading: ({ mb, percent }) =>
            setInboxTranscribeToast((prev) => ({
              download: { mb, percent },
              modelReady: false,
              notices: prev?.notices ?? [],
            })),
          modelDownloadEnded: (ok) =>
            setInboxTranscribeToast((prev) => ({
              download: null,
              // 失敗・取り消しは、あとの 1 文（モデルが無い知らせ）で伝える
              modelReady: ok,
              notices: prev?.notices ?? [],
            })),
          skipped: ({ failed, tooLong, noModel }) => {
            const stamp = Date.now();
            const unreadable = failed + tooLong;
            if (unreadable > 0) {
              // 読めない・長すぎるが混ざっても 1 つの知らせにまとめる
              addTranscribeNotice(
                `audio-${stamp}`,
                failed === 0
                  ? tStatic("mobile.transcribeSkippedTooLong", { count: String(tooLong) })
                  : tooLong === 0
                    ? tStatic("mobile.transcribeSkipped", { count: String(failed) })
                    : tStatic("mobile.transcribeSkippedMixed", { count: String(unreadable), long: String(tooLong) }),
              );
            }
            if (noModel > 0) addTranscribeNotice(`model-${stamp}`, tStatic("mobile.transcribeNoModel", { count: String(noModel) }));
          },
        },
        (id) => mediaForTranscribe?.find((m) => m.fileId === id)?.mimeType,
      );
      const failed = res.failed.length;
      if (failed > 0 || !opts?.quiet) {
        pushResultToast(
          failed > 0 ? "error" : "success",
          tStatic("mobile.importSummary", {
            imported: String(res.imported.length),
            skipped: String(res.skipped.length),
            failed: String(failed),
          }),
        );
      }
      return { result: res, captured };
    } catch (e) {
      console.error("[inbox] import failed", e);
      pushResultToast("error", e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      // 取り込んだものは Inbox から消えている。件数と右パネルの受信箱を合わせる
      void refreshInboxPending();
    }
  }, [fm.mediaIndex, fm.handleUploadAsset, fm.handleAddUrlBookmark, fm.refreshMediaIndex, capture.handleImportCapture, handlePickInboxRoot, intakeOcr.enqueue, refreshInboxPending]);

  // 右パネルの受信箱とのつなぎ。取り込んで、本文に入れられる形にして返す
  const importInboxForNote = useCallback(async (refs: CaptureRef[]): Promise<InboxInsertable[]> => {
    const out = await handleImportFromInbox(refs, { quiet: true });
    if (!out) return [];
    const media = getLatestMediaIndex()?.media ?? [];
    const done = new Map<string, InboxInsertable>();
    for (const it of out.result.imported) {
      const payload = out.captured.get(it.fileId);
      if (payload?.kind === "memo") {
        done.set(it.name, { kind: "memo", name: it.name, captureId: it.fileId, text: payload.text, createdAt: payload.createdAt });
      } else if (payload?.kind === "url") {
        done.set(it.name, { kind: "url", name: it.name, url: payload.url, title: payload.title, description: payload.description, domain: payload.domain });
      } else {
        const entry = media.find((m) => m.fileId === it.fileId);
        if (entry) done.set(it.name, { kind: "material", name: it.name, entry });
      }
    }
    // 同じ中身をすでに取り込んでいた（重複で飛ばした）ものは、前に取り込んだ素材を本文に入れる。
    // 利用者から見れば「入れた」のに何も起きない、を避ける
    for (const it of out.result.skipped) {
      const entry = media.find((m) => m.capture?.checksum === it.checksum);
      if (!entry) continue;
      if (entry.type === "url") {
        done.set(it.name, {
          kind: "url", name: it.name, url: entry.url, title: entry.name,
          description: entry.urlMeta?.description ?? "", domain: entry.urlMeta?.domain ?? extractDomain(entry.url),
        });
      } else {
        done.set(it.name, { kind: "material", name: it.name, entry });
      }
    }
    return refs.map((r) => done.get(r.name)).filter((x): x is InboxInsertable => !!x);
  }, [handleImportFromInbox]);
  // 受信箱のアイテムを、ノートにも素材にも入れずに消す（右パネルと全画面の受信箱で共用）。
  // 確認は呼び出し側のダイアログで済んでいる。1 件ずつ消し、失敗があればまとめて知らせる
  const discardInboxRefs = useCallback(async (refs: CaptureRef[]) => {
    const root = getInboxRoot();
    if (!isTauri() || !root || refs.length === 0) return;
    const transport = new FolderInbox(root);
    const failed: string[] = [];
    for (const ref of refs) {
      try {
        await transport.discard(ref);
      } catch (e) {
        failed.push(`${ref.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    void refreshInboxPending();
    if (failed.length > 0) throw new Error(failed.join("\n"));
  }, [refreshInboxPending]);

  const mobileInboxBinding = useMemo<MobileInboxBinding | null>(
    () =>
      inboxSource
        ? {
            source: inboxSource,
            items: inboxPending.items,
            loading: inboxPending.loading,
            refresh: () => { void refreshInboxPending(); },
            importRefs: importInboxForNote,
            discardRefs: discardInboxRefs,
          }
        : null,
    [inboxSource, inboxPending.items, inboxPending.loading, refreshInboxPending, importInboxForNote, discardInboxRefs],
  );

  // ── Web クリップ（ブラウザ拡張機能 → sidecar の受け取り待ち → メモ・URL 素材・ノート） ──
  // 設計: docs/internal/web-clip-design.md。書き込みはすべて既存のハンドラ経由。
  // メモ索引・ノート索引・素材索引が読み込まれるまでは見張らない — 読み込み前に書くと
  // 空の索引で上書きしたり、まとめ先のノートを見落として二重に作ったりする
  const webClipReady =
    !capture.captureLoading && !!capture.captureIndex && !!fm.rawNoteIndex && !!fm.mediaIndex;
  useWebClipInbox({
    enabled: webClipReady,
    folder: WEB_CLIP_FOLDER,
    isBusy: () => pendingMemoInsertRef.current !== null,
    deps: {
      getMediaIndex: () => getLatestMediaIndex() ?? fm.mediaIndex,
      addUrlEntry: (entry) => fm.handleAddUrlBookmark(entry),
      patchUrlEntry: (fileId, patch) => fm.patchMediaEntry(fileId, patch),
      createMemo: async ({ text, createdAt, sourceAsset, folder }) => {
        const id = await capture.handleImportCapture(text, createdAt, folder, sourceAsset);
        return { id, text, createdAt, sourceAsset, noteContexts: [folder] };
      },
      recordMemoUsage: (captureId, noteId, noteTitle) => capture.handleRecordUsage(captureId, noteId, noteTitle),
      noteExists: (noteId) => !!fm.rawNoteIndex?.notes.some((n) => n.noteId === noteId && !n.deletedAt),
      createNote: (doc) => fm.handleCreateNoteFromImport(doc),
      isNoteOpen: (noteId) => fm.activeFileId === noteId,
      insertIntoOpenNote: (memo) => {
        const insert = { captureId: memo.id, text: memo.text, deleteAfter: false, webClipNoteId: fm.activeFileId ?? undefined };
        pendingMemoInsertRef.current = insert;
        setPendingMemoInsert(insert);
      },
      loadNote: async (noteId) => {
        const doc = await fm.loadDoc(noteId);
        if (!doc) throw new Error(`note not found: ${noteId}`);
        return doc;
      },
      saveNote: (noteId, doc) => fm.handleSaveImportedDoc(noteId, doc),
      newUrlEntryId: generateUrlBookmarkId,
      domainOf: extractDomain,
      faviconOf: (domain, url) => getFaviconUrl(domain, 64, undefined, url),
    },
    onProcessed: (_clip, result) => {
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []).filter((i) => i.id !== "web-clip"),
          {
            id: "web-clip",
            status: "success",
            noteTitle: result.noteTitle,
            result: tStatic(result.memoId ? "webClip.toastQuoted" : "webClip.toastSaved"),
          },
        ],
      }));
    },
    onError: (clip, error) => {
      console.error("[web-clip] 振り分けに失敗:", clip.url, error);
    },
  });
  // ── 外の AI から届いたチャートの案の受け取り待ち（MCP の chart_offer_submit → appdata → 利用者の反映 → ノート） ──
  // 反映はチャットのチャートの案と同じ道（edit-proposal）。ノートの索引が読み込まれてから見張る
  const chartOffers = useChartOffers({ enabled: !!fm.rawNoteIndex });
  // ── 装置・ロボットから届いた実行の受け取り待ち（POST /api/instrument/runs → sidecar → 利用者の取り込み → シリーズのノート） ──
  // 設計: docs/internal/instrument-write-design-2026-12.md。自動では振り分けない。来歴の書き手は装置（instrument_run_adopt）。
  // 素材とノートの索引が読み込まれてから見張る（読み込み前に書くと、まとめ先のノートを見落として二重に作る）
  const [instrumentNotices, setInstrumentNotices] = useState<Record<string, string>>({});
  const instrumentRuns = useInstrumentRuns({
    enabled: !!fm.mediaIndex && !!fm.rawNoteIndex,
    deps: {
      noteExists: (noteId) => !!fm.rawNoteIndex?.notes.some((n) => n.noteId === noteId && !n.deletedAt),
      isNoteOpen: (noteId) => fm.activeFileId === noteId,
      uploadResult: async (fileName, text) => {
        const { fileId, entry } = await fm.handleUploadAsset(new File([text], fileName, { type: "text/csv" }));
        return { fileId, fileName: entry.name, url: entry.url };
      },
      createNote: (doc, prov) =>
        fm.handleCreateNoteFromImport(doc, {
          sources: prov.sources,
          activity: { type: "instrument_run_adopt", agentLabel: prov.agentLabel },
        }),
      loadNote: async (noteId) => {
        const doc = await fm.loadDoc(noteId);
        if (!doc) throw new Error(`note not found: ${noteId}`);
        return doc;
      },
      saveNote: async (noteId, doc, prevPage, prov) => {
        const recorded = await recordRevision(doc, prevPage, "instrument_run_adopt", {
          agentLabel: prov.agentLabel,
          sources: prov.sources,
          force: true,
        });
        await fm.handleSaveImportedDoc(noteId, recorded);
      },
      labels: {
        run: tStatic("instrument.note.run"),
        status: tStatic("instrument.note.status"),
        startedAt: tStatic("instrument.note.startedAt"),
        endedAt: tStatic("instrument.note.endedAt"),
        note: tStatic("instrument.note.note"),
        intro: tStatic("instrument.note.intro"),
        statuses: {
          queued: tStatic("instrument.status.queued"),
          running: tStatic("instrument.status.running"),
          succeeded: tStatic("instrument.status.succeeded"),
          failed: tStatic("instrument.status.failed"),
          aborted: tStatic("instrument.status.aborted"),
          unknown: tStatic("instrument.status.unknown"),
        },
        untitledRun: tStatic("instrument.untitledRun"),
        tooManyRows: tStatic("instrument.note.tooManyRows"),
      } satisfies SeriesLabels,
    },
  });
  const handleAdoptInstrumentGroup = useCallback(
    async (group: RunGroup) => {
      const setNotice = (text: string | null) =>
        setInstrumentNotices((prev) => {
          const next = { ...prev };
          if (text) next[group.key] = text;
          else delete next[group.key];
          return next;
        });
      try {
        const result = await instrumentRuns.adopt(group);
        if (result.status === "noteOpen") {
          const title = fm.rawNoteIndex?.notes.find((n) => n.noteId === result.noteId)?.title || group.series;
          setNotice(tStatic("instrument.noteOpen", { title }));
          return;
        }
        setNotice(null);
        setIngestToast((prev) => ({
          items: [
            ...(prev?.items ?? []).filter((i) => i.id !== "instrument-runs"),
            {
              id: "instrument-runs",
              status: "success",
              noteTitle: group.series,
              result:
                result.status === "adopted"
                  ? tStatic("instrument.doneToast", { count: String(result.count) })
                  : tStatic("instrument.alreadyAdopted"),
            },
          ],
        }));
      } catch (e) {
        console.error("[instrument] 取り込みに失敗:", e);
        setNotice(tStatic("instrument.adoptFailed", { error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [instrumentRuns, fm.rawNoteIndex],
  );
  // ── 外の AI から届いた素材の受け取り待ち（MCP の offer_material → appdata → 利用者の承認 → 素材） ──
  // 設計: docs/internal/design_chatgpt_attachment_offer.md。素材とノートの索引が読み込まれてから見張る
  const materialOffers = useMaterialOffers({
    enabled: !!fm.mediaIndex && !!fm.rawNoteIndex,
    deps: {
      uploadAsset: (file) => fm.handleUploadAsset(file),
      noteInfo: (noteId) => {
        const n = fm.rawNoteIndex?.notes.find((x) => x.noteId === noteId && !x.deletedAt);
        return n ? { title: n.title || tStatic("nav.untitled"), createdAt: n.createdAt } : undefined;
      },
      pasteToNote: async (noteId, entry) => {
        const block = materialBlockFor(entry);
        const editor = noteEditorRef.current;
        // 開いているノートはエディタに入れる（ファイルに書くと、開いている版で上書きされる）
        if (editor && fm.activeFileId === noteId) {
          const blocks = editor.document as Array<{ type: string; content?: unknown[]; children?: unknown[] }>;
          const last = blocks[blocks.length - 1];
          const lastIsEmpty =
            !!last && last.type === "paragraph" && (!last.content || last.content.length === 0) && (!last.children || last.children.length === 0);
          if (last && lastIsEmpty && blocks.length > 1) editor.insertBlocks([block], last, "before");
          else if (last) editor.insertBlocks([block], last, "after");
          else editor.insertBlocks([block], editor.document[0], "before");
          return;
        }
        const doc = await fm.loadDoc(noteId);
        if (!doc) throw new Error(`note not found: ${noteId}`);
        const updated = appendBlockToDoc(doc, block);
        if (!updated) throw new Error(`note has no page: ${noteId}`);
        await fm.handleSaveImportedDoc(noteId, updated);
      },
    },
  });
  // 開いているノートへの挿入依頼が、別のノートに切り替わって宛先を失ったら、閉じたノートとして書き込む
  // （依頼を残すと、次に開いたノートに入ってしまう）
  useEffect(() => {
    const pending = pendingMemoInsertRef.current;
    if (!pending?.webClipNoteId || pending.webClipNoteId === fm.activeFileId) return;
    pendingMemoInsertRef.current = null;
    setPendingMemoInsert(null);
    const noteId = pending.webClipNoteId;
    void (async () => {
      try {
        const doc = await fm.loadDoc(noteId);
        if (!doc) return;
        const updated = appendClipQuote(doc, { id: pending.captureId, text: pending.text, createdAt: new Date().toISOString() });
        if (!updated) return;
        await fm.handleSaveImportedDoc(noteId, updated);
        capture.handleRecordUsage(pending.captureId, noteId, updated.title);
      } catch (e) {
        console.error("[web-clip] 閉じたノートへの追記に失敗:", e);
      }
    })();
  }, [fm.activeFileId, fm.loadDoc, fm.handleSaveImportedDoc, capture.handleRecordUsage]);

  // メディアリネーム（ブロックの名前の同期付き）
  const handleRenameMediaWithBlockSync = useCallback(async (entry: MediaIndexEntry, newName: string) => {
    await fm.handleRenameMedia(entry, newName);
    // エディタ内で同じ URL を参照しているブロックの名前も更新
    // （画像・PDF などは props.name、URL ブックマークのカードは props.title）
    const editor = noteEditorRef.current;
    if (!editor) return;
    const blockIds = findBlockIdsByMediaUrl(editor.document, entry.url);
    for (const blockId of blockIds) {
      const prop = mediaBlockNameProp(editor.getBlock(blockId)?.type ?? "");
      if (!prop) continue;
      editor.updateBlock(blockId, { props: { [prop]: newName } });
    }
  }, [fm.handleRenameMedia]);

  // Word (.docx) 素材から埋め込み画像を取り出して子素材として登録する。
  // PDF の onExtractPdfPages と機能対称。ノートは作らない（素材として置くだけ）。
  const handleExtractDocxImages = useCallback(
    async (
      entry: MediaIndexEntry,
      onProgress: (done: number, total: number) => void,
    ): Promise<{ extracted: number; skipped: number }> => {
      const provider = getActiveProvider();
      const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
      const blobUrl = await provider.getMediaBlobUrl(fileId);
      const res = await fetch(blobUrl);
      const arrayBuffer = await res.arrayBuffer();

      const { extractDocxImages } = await import("./features/docx-import/extract-images");
      const baseTitle = entry.name.replace(/\.(docx|doc)$/i, "") || "Word";
      const { files, stats } = await extractDocxImages(arrayBuffer, baseTitle);

      if (files.length === 0) {
        if (stats.attempted === 0) {
          throw new Error(tStatic("asset.docxNoImages"));
        }
        throw new Error(tStatic("asset.docxUnsupportedImages"));
      }

      // 再抽出で重複を増やさない: この docx 由来（derivedFromAssets）の既存抽出
      // 画像のうち、ノートで未使用のものは置き換え対象として削除する。
      // 使用中（usedIn あり）はリンク切れ防止のため残す（soft-delete と同じ思想）。
      // 新しい抽出が成功（files > 0）してから消すことで、失敗時に旧画像まで
      // 失う事故を避けている。
      const prevDerived = (fm.mediaIndex?.media ?? []).filter(
        (m) => m.type === "image" && m.derivedFromAssets?.includes(entry.fileId),
      );
      let replaced = 0;
      let keptInUse = 0;
      for (const old of prevDerived) {
        if ((old.usedIn?.length ?? 0) > 0) {
          keptInUse++;
          continue;
        }
        try {
          await fm.handleDeleteMedia(old);
          replaced++;
        } catch (err) {
          console.warn("[note-app] 旧抽出画像の削除失敗:", err);
        }
      }
      if (replaced > 0 || keptInUse > 0) {
        console.info(
          `[note-app] Word 再抽出: 旧画像 ${replaced} 件を置き換え、使用中 ${keptInUse} 件は保持`,
        );
      }

      let extracted = 0;
      for (let i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        try {
          await fm.handleUploadMedia(files[i], { derivedFromAssets: [entry.fileId] });
          extracted++;
        } catch (err) {
          console.error("[note-app] Word 画像登録失敗:", err);
        }
      }
      onProgress(files.length, files.length);
      return { extracted, skipped: stats.skipped };
    },
    [fm],
  );

  // AI との会話を手元の Knowledge に取り込む。
  // ノートのチャットパネルと共有エントリの全画面チャットの両方から呼ばれるので
  // JSX にインラインで書かず、1 つの関数にしてある（片方だけ挙動がずれないように）。
  const handleIngestChat = useCallback((chatMessages: import("./lib/document-types").ChatMessage[]) => {
    // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    const jobId = `chat:${Date.now()}`;
    const chatTitle = chatMessages[0]?.content.slice(0, 30) ?? "Chat";
    const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: `Chat: ${chatTitle}` };
    setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
    (async () => {
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Extracting knowledge..." } : i),
      }));
      try {
        const existingWikis = buildExistingWikisForIngest(fm.noteIndex?.notes, fm.getCachedDoc);
        const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
        const result = await ingestFromChat(chatMessages, chatTitle, existingWikis, getGenerationLanguage(), knowledgeSchema, isClaimsEnabled());
        if (result.wikis.length === 0 && isBlankText(result.sourceText)) {
          setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: tStatic("ingest.insufficientContent") } : i) }));
          return;
        }
        const savedFramePairs: { wiki: IngesterOutput; id: string }[] = [];
        for (const wiki of result.wikis) {
          const wikiDoc = buildWikiDocument(wiki, jobId, result.model, chatTitle, undefined, getGenerationLanguage(), buildNoteIndex(fm.noteIndex));
          if (!wikiDoc) continue; // summary は新規生成を停止済み
          const newId = await fm.handleCreateWikiFile(wikiDoc);
          embedWikiSections(newId, wikiDoc).catch(() => {});
          savedFramePairs.push({ wiki, id: newId });
        }
        // 2 パス目: 兄弟知見への title → id 解決（チャット取り込みは既存一覧を渡さない）
        await applyFrameTitleResolution(fm, savedFramePairs);
        pushRationalePrompt(savedFramePairs.map((p) => p.id), jobId);
        // 話題（topic）段（新形式）: チャット本文そのものから資料として振り分ける。
        let topicDetail = "";
        let topicsTouched = 0;
        let topicResult: SourceTopicStageResult | undefined;
        if (!isBlankText(result.sourceText)) {
          topicResult = await runSourceTopicStageForNoteApp([{
            id: jobId, title: `Chat: ${chatTitle}`, text: result.sourceText, generatedByModel: result.model ?? undefined,
          }]);
          topicsTouched = topicResult.created + topicResult.updated;
          const { detail, unchecked } = await formatSourceTopicStageDetail(topicResult);
          topicDetail = ` · ${detail}`;
          pushSourceCheckPrompt(unchecked);
        }
        if (isIngestInsufficient(result.wikis.length, topicsTouched)) {
          setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: insufficientIngestMessage(topicResult) } : i) }));
          return;
        }
        const wikiText = result.wikis.length > 0 ? `${result.wikis.length} wiki(s)` : tStatic("ingest.noClaimsTopicsOnly");
        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: `${wikiText}${topicDetail}`, notice: ingestResultNotice(result) } : i) }));
        if (topicResult) pushTopicStageFailure(topicResult);
      } catch (err) {
        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
      }
    })();
  }, [fm, runSourceTopicStageForNoteApp, formatSourceTopicStageDetail, pushSourceCheckPrompt, pushRationalePrompt, pushTopicStageFailure]);

  // 保守の操作（統合・作り直し・アーカイブ・版の復元）の記録と取り消し（features/knowledge-maintenance）。
  // 記録は入口ごとに「実行 → 操作」で包み、finally で閉じる。取り消しの確認と結果の通知はフックがやる
  const pushMaintenanceNotice = useCallback((
    kind: "success" | "error",
    message: string,
    action?: { label: string; onClick: () => void },
  ) => {
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        {
          id: `maintenance-notice:${crypto.randomUUID()}`,
          status: kind,
          noteTitle: tStatic("maintenance.section.title"),
          result: message,
          // 案内の行なので、見出しの「N 件生成」には数えない
          excludeFromCount: true,
          ...(action ? { action } : {}),
        },
      ],
    }));
  }, []);
  // 起動中であることを MCP に知らせる（書き換え系ツールが断るための目印。仕様 mcp-upkeep §2）
  useAppHeartbeat(storageProvider, !authLoading && !initFailure && !!storageProvider);
  // 知見・洞察の設定を appdata/feature-flags.json に写す（MCP は localStorage を読めない）
  useFeatureFlagsMirror(storageProvider, !authLoading && !initFailure && !!storageProvider);
  // MCP 経由で作られた（埋め込みの無い）ナレッジを、起動後にバックグラウンドで埋め込む
  useEmbeddingBackfill({
    enabled: !authLoading && !initFailure && !!storageProvider,
    wikiIds: fm.wikiFiles.map((f) => f.id),
    loadDoc: async (id) => fm.getCachedDoc(`wiki:${id}`) ?? (await getActiveProvider().loadWikiFile?.(id)) ?? null,
    embed: (id, doc) => embedWikiSections(id, doc, { strict: true }),
  });
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const maintenance = useKnowledgeMaintenance({
    fm,
    getProvider: getActiveProvider,
    storageReady: !authLoading && !initFailure && !!storageProvider,
    providerId: storageProvider?.id ?? "",
    flushEditors: flushPeekSaves,
    applyLiveDoc: applyLiveExternalDocDetailed,
    embed: embedWikiSections,
    appendLog: (type, wikiIds, summary, detail) => wikiLog.append(type, wikiIds, summary, detail),
    // 履歴パネルの「この版に戻す」と同じ取り方
    getAuthor: async () => ({
      email: (await getActiveProvider().getUserEmail()) ?? undefined,
      author: loadAuthorIdentity() ?? undefined,
    }),
    confirm: (message) => confirmAction(message, { destructive: true }),
    notify: pushMaintenanceNotice,
    t: tStatic,
  });
  // 以下はどれも useCallback で安定している（use-knowledge-maintenance.ts）ので、依存配列にそのまま置ける
  const {
    beginRun: beginMaintenanceRun,
    topicMergeScope,
    recordedOperationsOf,
    requestUndo: requestMaintenanceUndo,
    listBinding: maintenanceListBinding,
  } = maintenance;
  // 外の AI（MCP）が起動中に直接書いたナレッジのページを受け取る（features/mcp-live）。
  // ・開いているページの一覧を書く（MCP はそのページを書き換えない。起動後に書かれたことが
  //   「知らせを受け取れる版」の印にもなる）
  // ・MCP の知らせを受けたら、ストレージから読み直すだけ（知らせの中身で書き込みはしない。flush もしない —
  //   古い内容でディスクを上書きしてしまう）
  const mcpLiveEnabled = !authLoading && !initFailure && !!storageProvider;
  // アプリの中でナレッジを書き換える処理が動いている間は、MCP に既存のページを書き換えさせない
  // （同じページを両方が読んで書くと片方の更新が消える）。トーストに出る生成・統合・作り直し・取り込みは
  // ingestToast の generating で、手入れの実行は activeRunIds で拾う
  const mcpLiveBusy =
    !!ingestToast?.items?.some((i: IngestToastItem) => i.status === "generating" || i.status === "saving");
  useOpenPagesBeacon(storageProvider, mcpLiveEnabled, {
    busy: mcpLiveBusy,
    pollBusy: () => ingestQueueRef.current.length > 0 || activeRunIds().size > 0,
  });
  const refreshMaintenanceList = maintenance.refresh;
  // 反映できなかった旨を知らせたページ（再試行や同じ知らせの繰り返しで同じトーストを重ねない）
  const mcpKeptNotifiedRef = useRef(new Set<string>());
  useMcpNotices({
    enabled: mcpLiveEnabled,
    provider: storageProvider,
    handle: async (notice) => {
      // メモの索引を読み終える前に逆リンクを記録すると、空の索引へ変換をかけて保存し、既存のメモを
      // 消してしまう。最初に確かめて、未読込なら何もせず知らせを残す（次回に再試行。トーストも重ならない）
      requireMemoIndexLoaded(notice, () => captureRef.current.isCaptureIndexLoaded());
      const { loaded, skipped, changed, failed } = await fmRef.current.reloadWikiPagesFromStorage(
        notice.pages.map((p) => p.wikiId),
      );
      const titleOf = (id: string) =>
        loaded.get(id)?.title ?? notice.pages.find((p) => p.wikiId === id)?.title ?? fmRef.current.wikiMetas.get(id)?.title ?? id;
      const kept = new Set<string>(skipped);
      // 内容が変わったページだけ、エディタ・埋め込み・トーストの対象にする
      let reflected = 0;
      for (const id of changed) {
        const doc = loaded.get(id);
        if (!doc) continue;
        const key = `wiki:${id}`;
        // 開いているサイドピークを差し替える。断られたら、画面は古いまま（知らせる）
        const { refused } = applyLiveExternalDocDetailed(key, doc);
        if (refused > 0) {
          kept.add(id);
        } else {
          reflected++;
        }
        // メインエディタは差し替えの口を持たないので、いまメインで開いていて未保存が無ければ開き直す。
        // await のあとなので最新の fm を読む。知らせの処理の中から開くので、知らせの待ちは飛ばす
        if (fmRef.current.activeFileId === key && !hasPendingPeekEdits(key)) {
          await fmRef.current.handleOpenWikiFile(id, { skipExternalDrain: true });
        }
        embedWikiSections(id, doc).catch(() => {});
      }
      // メモから作った知見の逆リンク（メモ側の一覧に「ナレッジ化した」と出す。同じ記録の繰り返しは無視される）
      const backlinks = notice.memoBacklinks;
      if (backlinks) {
        // 索引にそのメモが無ければ何も書かない（読み込みに失敗した空の索引で上書きしない）
        await recordMemoBacklinks(
          backlinks,
          (id) => captureRef.current.hasCapture(id),
          (cid, noteId, title) => captureRef.current.handleRecordKnowledged(cid, noteId, title),
        );
      }
      if (changed.size > 0) void refreshMaintenanceList();
      if (reflected > 0) {
        pushMaintenanceNotice("success", tStatic("mcpLive.updated", { count: String(reflected) }));
      }
      for (const id of kept) {
        const memo = `${notice.at}|${id}`;
        if (mcpKeptNotifiedRef.current.has(memo)) continue;
        mcpKeptNotifiedRef.current.add(memo);
        pushMaintenanceNotice("error", tStatic("mcpLive.kept", { title: titleOf(id) }));
      }
      // 読み込みの一時的な失敗は、知らせを残して次回に再試行する。古い知らせは諦める
      // （取り消されてもう無いページを読み直し続けない）
      if (shouldRetryFailedPages(notice, failed.length)) {
        throw new Error(`wiki pages could not be read: ${failed.join(",")}`);
      }
    },
  });
  /** 成功トーストに添える「取り消す」（押したら取り消しを頼むだけ。確認と結果の通知はフック） */
  const maintenanceUndoAction = useCallback(
    (target: UndoTarget) => ({
      label: tStatic("maintenance.toast.undo"),
      onClick: () => { void requestMaintenanceUndo(target); },
    }),
    [requestMaintenanceUndo],
  );

  // Wiki のアーカイブ（手入れ画面の 1 件・まとめて、出典照合タブの 1 件・まとめてが共通で通る）。
  // 1 実行 1 操作で記録し、report があるときは件数をトースト（「取り消す」つき）と wikiLog に残す
  const archiveWikisRecorded = useCallback(async (
    wikiIds: string[],
    report?: { logSummary: (titles: string[]) => string; toastIdPrefix: string },
    // 渡された実行（おまかせで照合する）の中に操作を作る。渡された実行は閉じない
    options?: { maintenance?: { run: MaintenanceRunHandle } },
  ): Promise<void> => {
    const titles = wikiIds.map((id) => fm.wikiMetas.get(id)?.title ?? id);
    const givenRun = options?.maintenance?.run;
    let run: MaintenanceRunHandle | undefined;
    let op: MaintenanceOperationHandle | undefined;
    try {
      // 記録を始められなかったときは、記録なしの素通しが返る（アーカイブ自体は止めない。通知はフックが 1 回出す）
      run = givenRun ?? await beginMaintenanceRun("bulk_archive");
      const archiveOp = op = await run.beginOperation({
        kind: "archive",
        related: wikiIds.map((id, i) => ({ wikiId: id, title: titles[i], role: "archived" as const })),
      });
      for (const wikiId of wikiIds) {
        await archiveOp.archive(wikiId);
      }
      // 閉じてから記録の有無を見る（変えたページが無ければ操作は残らない）
      const done = await archiveOp.end();
      if (!report) return;
      wikiLog.append(
        "archive",
        wikiIds,
        report.logSummary(titles),
        done.recorded ? { runId: done.runId, operationIds: [done.operationId] } : undefined,
      ).catch(() => {});
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `${report.toastIdPrefix}:${crypto.randomUUID()}`,
            status: "success" as const,
            noteTitle: `\u{1F5C4} ${tStatic("wikiLint.bulk.archivedToast", { count: String(wikiIds.length) })}`,
            result: titles.join(", "),
            ...(done.recorded
              ? { action: maintenanceUndoAction({ runId: done.runId, operationId: done.operationId }) }
              : {}),
          },
        ],
      }));
    } finally {
      await endMaintenanceSafely(op, givenRun ? undefined : run);
    }
  }, [fm, beginMaintenanceRun, maintenanceUndoAction]);
  // 1 件のアーカイブ（手入れの 1 件・出典照合タブの 1 件）。まとめてのアーカイブと同じ通知（「取り消す」つき）とログを出す
  const archiveOneWikiRecorded = useCallback(
    (wikiId: string) =>
      archiveWikisRecorded([wikiId], {
        logSummary: (titles) => `Archived "${titles[0]}"`,
        toastIdPrefix: "archive",
      }),
    [archiveWikisRecorded],
  );

  // Wiki 単体の再生成（WikiBanner / Settings の Maintenance タブ両方から呼ばれる）
  // openAfter=true で再生成後にエディタで開く（バナー経由のとき）
  // maintenance: 保守の操作の記録。op があればそれを使い（洞察の統合の一部。閉じない）、run があれば
  // その実行の中に操作を作り（一括の作り直し）、どちらも無ければ自分で実行と操作を作る
  // ⚠️ 早期 return より前に置くこと（Rules of Hooks）
  const regenerateWikiById = useCallback(async (
    wikiId: string,
    options?: {
      model?: string;
      openAfter?: boolean;
      signal?: AbortSignal;
      maintenance?: { run?: MaintenanceRunHandle; op?: MaintenanceOperationHandle };
    },
  ): Promise<{ ok: boolean; error?: string; aborted?: boolean; sourcesSkipped?: number }> => {
    // AI 未設定なら発火させない（WikiBanner / 一覧 / Maintenance すべてここを通る）
    if (!ensureAgentConfigured()) {
      return { ok: false, error: tStatic("settings.aiNotConfigured") };
    }
    const fileId = `wiki:${wikiId}`;
    const doc = fm.getCachedDoc(fileId) ?? (await fm.loadDoc(fileId)) ?? null;
    if (!doc || !doc.wikiMeta) {
      return { ok: false, error: "Wiki not found" };
    }
    // 新しい版のアプリが保存したページは作り直さない（作り直すと番号が自分の版になり、関所をすり抜ける）
    if (isNewerDocumentVersion(doc)) {
      return { ok: false, error: tStatic("noteVersionGate.notChanged") };
    }

    const wikiTitle = doc.title;
    const selectedModel = options?.model || undefined;
    const openAfter = options?.openAfter ?? false;
    const toastId = `regen:${wikiId}`;
    const wikiKind = doc.wikiMeta.kind;
    const isSynthesis = wikiKind === "synthesis";
    const isAtom = wikiKind === "atom";
    // answer（回答ページ）も topic と同じ「資料から作り直す」経路を使う（旧形式は持たない）。
    const isTopic = wikiKind === "topic" || wikiKind === "answer";
    const isSummary = wikiKind === "summary";

    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        { id: toastId, status: "generating" as const, noteTitle: `Regenerating "${wikiTitle}"`, detail: selectedModel ? `Model: ${selectedModel}` : undefined },
      ],
    }));

    // 保守の操作の記録。ここで作ったものだけを own に控えて finally で閉じる
    // （渡された op は呼び出し側のもの。渡された run も閉じない）
    const givenMaintenance = options?.maintenance;
    const own: { run?: MaintenanceRunHandle; op?: MaintenanceOperationHandle } = {};
    const startMaintenanceOp = async (): Promise<MaintenanceOperationHandle> => {
      if (givenMaintenance?.op) return givenMaintenance.op;
      let run = givenMaintenance?.run;
      if (!run) {
        run = own.run = await beginMaintenanceRun("regenerate");
      }
      return (own.op = await run.beginOperation({
        kind: "regenerate",
        subject: { wikiId, title: wikiTitle },
      }));
    };
    // 成功のあと: wikiLog の detail と、自分で実行を作ったときだけトーストの「取り消す」の対象
    const settleMaintenanceOp = async (op: MaintenanceOperationHandle): Promise<{
      logDetail?: { runId: string; operationIds: string[] };
      undoAction?: { label: string; onClick: () => void };
    }> => {
      if (!op.recording) return {};
      // 渡された操作は洞察の統合の一部（閉じるのは呼び出し側）
      if (!own.op) return { logDetail: { runId: op.runId, operationIds: [op.id] } };
      // 2 回呼んでも安全。保存は済んでいるので、閉じる側の失敗は再生成の失敗にしない
      const ended = await op.end().catch(() => null);
      if (!ended?.recorded) return {};
      const target = { runId: ended.runId, operationId: ended.operationId };
      return {
        logDetail: { runId: target.runId, operationIds: [target.operationId] },
        ...(own.run ? { undoAction: maintenanceUndoAction(target) } : {}),
      };
    };

    // 中断シグナル。渡されていなければ自分で作ってトーストの停止（■）の対象にする
    // （渡された signal の登録は呼び出し側の責務）
    const ownAbortController = options?.signal ? null : new AbortController();
    if (ownAbortController) ingestAbortRef.current.add(ownAbortController);
    const signal: AbortSignal = options?.signal ?? ownAbortController!.signal;
    const markAborted = () => {
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId ? { ...i, status: "aborted" as const, detail: undefined, result: tStatic("ingest.aborted") } : i
        ),
      }));
    };

    try {
      const op = await startMaintenanceOp();
      if (isAtom) {
        // Atom (Insight) は ingest パイプラインの出力に含まれないため、専用の
        // atomize 経由で再生成する。derivedFromClaims に記録された上流 Concept を
        // ClaimSnapshot に詰めて atomizer に投げ、新しい構造抽象を採用する
        // （decompose→shape→abstract→transfer の re-lift）。旧タイトルには寄せない。
        const claimIds = doc.wikiMeta.derivedFromClaims ?? [];
        const snapshots: ClaimSnapshot[] = [];
        for (const cId of claimIds) {
          const cDoc = await fm.loadDoc(`wiki:${cId}`);
          if (!cDoc) continue;
          const cMeta = fm.wikiMetas.get(cId);
          // Atom の上流は Claim 前提（atomizer は Concept[] を期待）。
          // kind が消失していたり別 kind に変身している場合はスキップ。
          if (!cMeta || cMeta.kind !== "claim") continue;
          snapshots.push({
            id: cId,
            title: cDoc.title,
            bodyPreview: extractBodyPreview(cDoc, 240),
            level: cMeta.level,
            relatedClaims: [],
            sourceSummaryPreviews: [],
            atomType: undefined,
          });
        }

        // 2 件必須ゲートは撤廃（サーバー側の可搬性テストと整合）。source Claim が
        // 1 件でも可搬なら再生成できる。0 件のときだけ再生成不能としてエラーにする。
        if (snapshots.length < 1) {
          const totalSources = claimIds.length;
          const errMsg =
            totalSources === 0
              ? "Atom has no source Concepts recorded"
              : `Atom's ${totalSources} source Concept(s) no longer exist as Claims`;
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
            ),
          }));
          return { ok: false, error: errMsg };
        }

        const atomResult = await atomizeConcepts(snapshots, getGenerationLanguage(), {
          // 自己重複（この Atom 自身）を Existing 扱いで抑止しないため existingAtomTitles は空で渡す。
          // re-lift では旧タイトルと別の抽象になってよい。
          model: selectedModel ?? (getPreciseModelName() || undefined),
          signal,
        });
        // 旧タイトル一致で選ぶと元のドメイン語 Atom を再現してしまい re-lift にならない。
        // 同じ source Claim から作り直した新しい構造抽象の主候補をそのまま採用する。
        const regenAtom = atomResult.atoms[0] ?? null;
        if (!regenAtom) {
          const errMsg = "No atom candidate generated";
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
            ),
          }));
          return { ok: false, error: errMsg };
        }

        const newDoc = buildAtomDocument(regenAtom, atomResult.model ?? null, getGenerationLanguage(), wikiId);
        // 既存 Atom が持っていた derivedFromClaims を温存する
        // （atomizer 提案の derivedFromClaims はその回の入力に依存し、
        //  ユーザーが手動で集めたソース集合とは限らない）
        // 自己参照の生成抑止: 過去バグ由来で自 ID が紛れていても引き継がない
        const preservedDerivedFromClaims = filterSelfFromDerivedFromClaims(
          doc.wikiMeta?.derivedFromClaims ?? newDoc.wikiMeta!.derivedFromClaims ?? [],
          wikiId,
        );
        // 組み立ては純関数へ（生成しない管理の欄・知らない欄・2 ページ目以降を元の文書から戻す）
        const rewritten = buildRegeneratedAtomDocument({
          newDoc,
          previous: doc,
          derivedFromClaims: preservedDerivedFromClaims,
          model: atomResult.model ?? selectedModel ?? "unknown",
          modifiedAt: new Date().toISOString(),
        });
        // 写しは op.save が保存の直前に取る（LLM を待つ間の編集を失わない）
        await op.save(wikiId, rewritten, {
          activityType: "wiki_regenerate",
          agentLabel: atomResult.model ?? selectedModel ?? undefined,
          // 実際に再生成へ投入できた Claim だけを used に残す
          sources: snapshots.map((s) => s.id),
        });
        embedWikiSections(wikiId, rewritten).catch(() => {});
        if (openAfter) navigateToNote(`wiki:${wikiId}`);
        const modelLabel = atomResult.model ?? selectedModel ?? "default";
        const settled = await settleMaintenanceOp(op);
        wikiLog.append("regenerate", [wikiId], `Regenerated atom "${wikiTitle}" with ${modelLabel} from ${snapshots.length} source(s)`, settled.logDetail).catch(() => {});

        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId
              ? { ...i, status: "success" as const, detail: undefined, result: modelLabel, ...(settled.undoAction ? { action: settled.undoAction } : {}) }
              : i
          ),
        }));
        return { ok: true };
      } else if (isTopic) {
        // 話題（topic）の手動再生成: 資料 id の列から rebuildTopicFromSources で組み直す
        // （前の本文は入力に渡さない。新形式はそのまま derivedFromNotes、旧形式はメンバー知見の
        // derivedFromNotes の和を資料とみなし、結果として新形式へ移行する）。
        const sourceIds = new Set<string>();
        if (typeof doc.wikiMeta.topicMarkdown === "string") {
          for (const id of doc.wikiMeta.derivedFromNotes ?? []) sourceIds.add(id);
        } else {
          const memberIds = doc.wikiMeta.derivedFromClaims ?? [];
          for (const cId of memberIds) {
            const cDoc = await fm.loadDoc(`wiki:${cId}`);
            const cMeta = fm.wikiMetas.get(cId);
            if (!cDoc || !cMeta || cMeta.kind !== "claim") continue;
            for (const id of cDoc.wikiMeta?.derivedFromNotes ?? []) sourceIds.add(id);
          }
        }
        if (sourceIds.size === 0) {
          const errMsg = "Topic has no sources to regenerate from";
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
            ),
          }));
          return { ok: false, error: errMsg };
        }
        const { resolveSource, resolveSourceTitle } = buildTopicSourceResolvers();
        const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
        const rebuildResult = await rebuildTopicFromSources(wikiId, [...sourceIds], {
          loadDoc: fm.loadDoc,
          getCachedDoc: fm.getCachedDoc,
          handleSaveWikiFile: (id, d, o) => op.save(id, d, o),
          resolveSource,
          resolveSourceTitle,
          noteIndex: buildNoteIndex(fm.noteIndex),
          // 保存済みの言語を優先するが、生成に未対応の言語は生成言語の境界で en に寄せる
          locale: toGenerationLanguage(doc.wikiMeta.language ?? getGenerationLanguage()),
          model: selectedModel,
          knowledgeSchema,
          signal,
          // 中断したときは途中までの本文を保存しない（半端なページを残さない）
          discardOnAbort: true,
          log: (...args: unknown[]) => console.warn(...args),
        });
        if (rebuildResult.aborted || signal.aborted) {
          markAborted();
          return { ok: false, aborted: true };
        }
        if (!rebuildResult.rebuilt || !rebuildResult.doc) {
          // 改訂が断られた理由があればそれを見せる（設定のモデル名が見つからない等）
          const errMsg = rebuildResult.failureError !== undefined
            ? describeMaintenanceError(rebuildResult.failureError)
            : "Failed to rebuild topic from sources";
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
            ),
          }));
          return { ok: false, error: errMsg };
        }
        const rewritten = rebuildResult.doc;
        embedWikiSections(wikiId, rewritten).catch(() => {});
        if (openAfter) navigateToNote(`wiki:${wikiId}`);
        const settled = await settleMaintenanceOp(op);
        wikiLog.append("regenerate", [wikiId], `Regenerated topic "${wikiTitle}" from ${rebuildResult.sourcesUsed} source(s)`, settled.logDetail).catch(() => {});
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId
              ? { ...i, status: "success" as const, detail: undefined, result: selectedModel ?? "default", ...(settled.undoAction ? { action: settled.undoAction } : {}) }
              : i
          ),
        }));
        // 一部の資料の改訂が断られて飛ばしたときは、作り直せても理由を見せる
        // （成功の表示だけだと、断られた資料の分が黙ってページから抜ける）
        if (rebuildResult.sourcesSkipped > 0 && rebuildResult.failureError !== undefined) {
          pushTopicFailureReason(
            tStatic("ingest.topicRebuildSourcesSkipped", { count: String(rebuildResult.sourcesSkipped) }),
            rebuildResult.failureError,
          );
        }
        return { ok: true, sourcesSkipped: rebuildResult.sourcesSkipped };
      } else if (isSummary) {
        const summarySourceId = doc.wikiMeta.derivedFromNotes?.[0];
        if (typeof doc.wikiMeta.topicMarkdown === "string" && summarySourceId && isSummarySourceId(summarySourceId)) {
          // 資料の要約ページ（新形式）: 資料本文を読み直して要約を 1 回で書き直す
          // （取り込み直しと同じ経路。前の本文は入力に渡さない）。
          const { resolveSource } = buildTopicSourceResolvers();
          const resolved = await resolveSource(summarySourceId);
          if (!resolved) {
            const errMsg = tStatic("ingest.summarySourceUnavailable");
            setIngestToast((prev) => ({
              items: (prev?.items ?? []).map((i) =>
                i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
              ),
            }));
            return { ok: false, error: errMsg };
          }
          const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
          const summaryLanguage = getGenerationLanguage();
          const summary = await summarizeSource(
            { id: summarySourceId, title: resolved.title, text: resolved.text },
            summaryLanguage,
            knowledgeSchema,
            selectedModel,
            signal,
          );
          if (signal.aborted) {
            markAborted();
            return { ok: false, aborted: true };
          }
          if ("error" in summary) {
            const errMsg = localizeAiError(summary.error);
            setIngestToast((prev) => ({
              items: (prev?.items ?? []).map((i) =>
                i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
              ),
            }));
            return { ok: false, error: errMsg };
          }
          const rewritten = rebuildSourceBackedWikiDocument(
            doc,
            summary.body,
            [{ id: summarySourceId, title: resolved.title }],
            summary.model,
            buildNoteIndex(fm.noteIndex),
            "summary",
            summaryLanguage,
          );
          await op.save(wikiId, rewritten, {
            activityType: "wiki_cross_update",
            agentLabel: summary.model ?? undefined,
            sources: [summarySourceId],
          });
          embedWikiSections(wikiId, rewritten).catch(() => {});
          if (openAfter) navigateToNote(`wiki:${wikiId}`);
          const settled = await settleMaintenanceOp(op);
          wikiLog.append("regenerate", [wikiId], `Regenerated summary "${wikiTitle}" from its source`, settled.logDetail).catch(() => {});
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId
                ? { ...i, status: "success" as const, detail: undefined, result: summary.model ?? selectedModel ?? "default", ...(settled.undoAction ? { action: settled.undoAction } : {}) }
                : i
            ),
          }));
          return { ok: true };
        }
        // 旧形式の要約（ノート 1 本の要約）: 新規生成パイプラインは撤退済み（PR3）。
        // 閲覧・削除はできるが regenerate は不可。
        const errMsg = tStatic("wiki.summaryRetiredHint");
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
          ),
        }));
        return { ok: false, error: errMsg };
      } else if (isSynthesis) {
        // Synthesis 自動生成パイプラインは撤退（2026-05-27、design revision）。
        // 既存 synthesis ファイルは閲覧・編集できるが regenerate は不可。
        // 将来 Cmd-K Composer 経由で synthesize 体験を再構築する想定。
        const errMsg = "Synthesis regeneration is no longer supported (auto-generation pipeline removed)";
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
          ),
        }));
        return { ok: false, error: errMsg };
      } else {
        // マルチソース regenerate:
        // derivedFromNotes に含まれる note / pdf: / url: prefix のソースをすべて
        // 解決してテキスト化し、1 度の ingest で synthesis し直す。
        // 単一ソースで再生成すると merge ingest で育った内容が消えてしまうため。
        const sourceNoteIds = doc.wikiMeta.derivedFromNotes ?? [];
        const parts: MultiSourcePart[] = [];
        const skipped: string[] = [];

        for (const rawId of sourceNoteIds) {
          // 自己参照（過去の regenerate 不具合で wiki 自身の ID が混入することがある）はスキップ
          if (rawId === wikiId) continue;

          if (rawId.startsWith("pdf:")) {
            const fileId = rawId.slice("pdf:".length);
            try {
              const provider = getActiveProvider();
              const blobUrl = await provider.getMediaBlobUrl(fileId);
              const blob = await (await fetch(blobUrl)).blob();
              const { extractPdfText, capForSingleCall } = await import("./features/wiki/pdf-text-extractor");
              const extracted = await extractPdfText(blob);
              // 50 文字の下限は不可視文字を除いた「見える文字」の長さで数える
              if (extracted.text && visibleTextLength(extracted.text) >= 50) {
                const mediaEntry = fm.mediaIndex?.media?.find((e) => e.fileId === fileId);
                const pdfTitle = extracted.title || mediaEntry?.name || `PDF ${fileId.slice(0, 8)}`;
                // これは 1 回の ingest で全ソースをまとめて渡す経路のため、単発呼び出しの上限を適用する
                parts.push({ sourceNoteId: rawId, kind: "pdf", title: pdfTitle, text: capForSingleCall(extracted.text, extracted.pageCount) });
              } else {
                skipped.push(rawId);
              }
            } catch (e) {
              console.warn("PDF source skipped during regenerate:", rawId, e);
              skipped.push(rawId);
            }
            continue;
          }

          if (rawId.startsWith("url:")) {
            const url = rawId.slice("url:".length);
            try {
              const fetchRes = await fetch(`${apiBase()}/wiki/fetch-url`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url }),
              });
              if (fetchRes.ok) {
                const urlData = (await fetchRes.json()) as { title: string; description?: string; text: string };
                const text = [urlData.description ? `> ${urlData.description}` : "", urlData.text].filter(Boolean).join("\n\n");
                // 50 文字の下限は不可視文字を除いた「見える文字」の長さで数える
                if (visibleTextLength(text) >= 50) {
                  parts.push({ sourceNoteId: rawId, kind: "url", title: urlData.title || url, text });
                } else {
                  skipped.push(rawId);
                }
              } else {
                // PDF を指す URL は Web ページとして読めない。PDF として読み直す
                const text = isPdfUrlError(await aiErrorFromResponse(fetchRes, "")) ? await loadUrlText(url) : undefined;
                if (text && visibleTextLength(text) >= 50) parts.push({ sourceNoteId: rawId, kind: "url", title: url, text });
                else skipped.push(rawId);
              }
            } catch (e) {
              console.warn("URL source skipped during regenerate:", rawId, e);
              skipped.push(rawId);
            }
            continue;
          }

          if (rawId.startsWith("memo:")) {
            // メモ由来: capture store から本文を再取得する。
            // メモは短い断片が普通なので pdf/url のような最小長ゲートは設けない
            // （通常ノートと同じ trim 非空のみ）。メモが削除済みなら skip。
            const capId = rawId.slice("memo:".length);
            const capEntry = capture.captureIndex?.captures?.find((c) => c.id === capId);
            const capText = capEntry?.text?.trim();
            if (capText && !isBlankText(capText)) {
              const firstLine = capText.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
              parts.push({ sourceNoteId: rawId, kind: "memo", title: firstLine.slice(0, 40) || "Memo", text: capText });
            } else {
              skipped.push(rawId);
            }
            continue;
          }

          // 通常ノート
          const sDoc = await fm.loadDoc(rawId);
          if (sDoc) {
            const text = extractPlainTextFromDoc(sDoc);
            if (!isBlankText(text)) {
              parts.push({ sourceNoteId: rawId, kind: "note", title: sDoc.title, text });
            } else {
              skipped.push(rawId);
            }
          } else {
            skipped.push(rawId);
          }
        }

        if (parts.length === 0) {
          // 1 件も解決できないときは、Wiki 自身の本文をソースにフォールバック
          // （旧挙動互換。derivedFromNotes 全滅は通常はあり得ないが防御的に）
          const selfText = extractPlainTextFromDoc(doc);
          if (!isBlankText(selfText)) {
            parts.push({ sourceNoteId: wikiId, kind: "note", title: wikiTitle, text: selfText });
          } else {
            setIngestToast((prev) => ({
              items: (prev?.items ?? []).map((i) =>
                i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: "No source available" } : i
              ),
            }));
            return { ok: false, error: "No source available" };
          }
        }

        const regenIngestSkills = pickActiveSkills(fm.skillMetas, (id) => fm.getCachedDoc(`skill:${id}`), getGenerationLanguage());
        const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
        const result = await ingestFromMultiSource(
          parts,
          wikiTitle,
          wikiId,
          [],
          getGenerationLanguage(),
          knowledgeSchema,
          selectedModel,
          regenIngestSkills,
        );

        // 既存 Wiki と同じ kind の出力のみ採用する。
        // 旧実装は同 kind が無いとき `result.wikis[0]` にフォールバックしていたが、
        // これは Atom (Insight) を Claim/Summary に変身させて一覧から消す事故を起こした。
        // ingest パイプラインは Atom/Synthesis を出さない設計なので、kind 不一致は
        // 「このパスでは再生成できない」と扱い、保存せずエラートーストで終了する。
        const targetKind = doc.wikiMeta?.kind ?? "claim";
        const matched =
          result.wikis.find((w) => w.kind === targetKind && w.title === wikiTitle) ??
          result.wikis.find((w) => w.kind === targetKind) ??
          null;

        if (matched) {
          // このブランチに来る時点で targetKind は summary ではない（isSummary は専用ブランチで
          // 先に return 済み）ので buildWikiDocument が null を返すことはない
          const newDoc = buildWikiDocument(
            matched,
            // sourceNoteTitle 表示用に primary を 1 件渡す。実際の derivedFromNotes は
            // 後段で「元の wiki が持っていた配列」をそのまま引き継ぐ。
            parts[0].sourceNoteId,
            result.model,
            parts[0].title,
            undefined,
            getGenerationLanguage(),
            buildNoteIndex(fm.noteIndex),
            wikiId,
            undefined,
            parts.map((p) => ({ id: p.sourceNoteId, title: p.title })),
          )!;
          // derivedFromNotes は **元の配列をそのまま保持** する。
          // 自己参照（wikiId）と取得失敗ソースだけ落として保存する設計。
          const preservedDerivedFromNotes = (doc.wikiMeta?.derivedFromNotes ?? []).filter(
            (id) => id !== wikiId,
          );
          // 組み立ては純関数へ。frame 群は mergeFrame で既存と突き合わせ（人が付けた欄・確認済みの
          // frame を再生成で消さない）、Asterism の型は merge 後に現在の設定で再計算する
          const rewritten = buildRegeneratedWikiDocument({
            newDoc,
            previous: doc,
            derivedFromNotes: preservedDerivedFromNotes,
            model: result.model ?? selectedModel ?? "unknown",
            modifiedAt: new Date().toISOString(),
            asterism: loadSettings().asterism,
            asterismEnabled: loadSettings().features?.asterism === true,
          });
          await op.save(wikiId, rewritten, {
            activityType: "wiki_regenerate",
            agentLabel: result.model ?? selectedModel ?? undefined,
            // 解決に成功して実際に投入したソースだけを used に残す
            sources: parts.map((p) => p.sourceNoteId),
          });
          embedWikiSections(wikiId, rewritten).catch(() => {});
          if (openAfter) navigateToNote(`wiki:${wikiId}`);
          const modelLabel = result.model ?? selectedModel ?? "default";
          const sourceSummary =
            skipped.length > 0
              ? `${parts.length} sources (${skipped.length} skipped)`
              : `${parts.length} sources`;
          const settled = await settleMaintenanceOp(op);
          wikiLog.append("regenerate", [wikiId], `Regenerated "${wikiTitle}" with ${modelLabel} from ${sourceSummary}`, settled.logDetail).catch(() => {});

          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId
                ? { ...i, status: "success" as const, detail: undefined, result: `${modelLabel} · ${sourceSummary}`, notice: droppedFramesNotice(result.droppedFrames), ...(settled.undoAction ? { action: settled.undoAction } : {}) }
                : i
            ),
          }));
          return { ok: true };
        } else {
          // result.wikis が空、または targetKind と一致する出力が無かった。
          // 後者は Atom (Insight) のように ingest パイプラインが扱わない kind で起きる。
          const errMsg =
            result.wikis.length === 0
              ? "No content generated"
              : `Regenerate not supported for ${targetKind} via this path (ingest returned ${result.wikis.map((w) => w.kind).join(", ")})`;
          setIngestToast((prev) => ({
            items: (prev?.items ?? []).map((i) =>
              i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: errMsg } : i
            ),
          }));
          return { ok: false, error: errMsg };
        }
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) {
        // ユーザーの中断。失敗ではないのでエラー表示にしない。
        markAborted();
        return { ok: false, aborted: true };
      }
      console.error("Wiki の再生成に失敗:", err);
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: describeMaintenanceError(err) } : i
        ),
      }));
      return { ok: false, error: describeMaintenanceError(err) };
    } finally {
      if (ownAbortController) ingestAbortRef.current.delete(ownAbortController);
      // ここで作った操作と実行だけ閉じる（記録が無ければ何も残らない）
      await endMaintenanceSafely(own.op, own.run);
    }
  }, [fm, capture.captureIndex, beginMaintenanceRun, maintenanceUndoAction]);

  // 「資料から作り直す」実行前の確認ダイアログ（作業 C）。人が起動し、実行前に AI 呼び出し
  // 回数を見せる方針のため、regenerateWikiById / 一括作り直しの手前でこれを必ず通す。
  // ユーザーがキャンセルしたら false を返す。
  const confirmTopicRebuild = useCallback(async (topicIds: string[]): Promise<boolean> => {
    const targets: TopicRebuildTarget[] = [];
    for (const id of topicIds) {
      const doc = fm.getCachedDoc(`wiki:${id}`) ?? (await fm.loadDoc(`wiki:${id}`));
      if (doc) targets.push({ id, doc });
    }
    const plan = await planTopicRebuild(targets, async (noteId) =>
      fm.getCachedDoc(noteId) ?? (await fm.loadDoc(noteId)),
    );
    return confirmAction(
      tStatic("topicRebuild.confirm", { count: String(topicIds.length), calls: String(plan.totalCalls) }),
    );
  }, [fm]);

  // 旧形式トピックをまとめて資料から作り直す（手入れ画面の専用セクションから）。
  // 確認は 1 回・呼び出しは 1 件ずつ順に（並列にすると LLM 呼び出しが輻輳するため）。
  const rebuildTopicsFromSourcesBulk = useCallback(async (
    topicIds: string[],
  ): Promise<{ rebuilt: number; sourcesSkipped: number; failed: number } | null> => {
    if (topicIds.length === 0) return { rebuilt: 0, sourcesSkipped: 0, failed: 0 };
    if (!(await confirmTopicRebuild(topicIds))) return null;
    let rebuilt = 0;
    let sourcesSkipped = 0;
    let failed = 0;
    // 1 実行の中に、ページごとの操作を作る（regenerateWikiById が run の中に作る）
    let run: MaintenanceRunHandle | undefined;
    try {
      run = await beginMaintenanceRun("rebuild_topics");
      for (const id of topicIds) {
        const result = await regenerateWikiById(id, { openAfter: false, maintenance: { run } });
        if (result.ok) {
          rebuilt++;
          sourcesSkipped += result.sourcesSkipped ?? 0;
        } else {
          failed++;
        }
      }
    } finally {
      await endMaintenanceSafely(undefined, run);
    }
    wikiLog.append(
      "regenerate",
      topicIds,
      `Rebuilt ${rebuilt} legacy-format topic page(s) from sources (skipped ${sourcesSkipped} source(s), failed ${failed})`,
    ).catch(() => {});
    return { rebuilt, sourcesSkipped, failed };
  }, [confirmTopicRebuild, regenerateWikiById, beginMaintenanceRun]);

  // 単体トピックの「資料から作り直す」（missing-source の手当て）。確認 → 実行のみ。
  const rebuildTopicWikiWithConfirm = useCallback(async (wikiId: string): Promise<void> => {
    if (!(await confirmTopicRebuild([wikiId]))) return;
    await regenerateWikiById(wikiId, { openAfter: false });
  }, [confirmTopicRebuild, regenerateWikiById]);

  // 設定 → メンテナンスの一括再生成が「実行前に AI 呼び出し回数を表示」できるよう、
  // 対象 id 列から実際に発生する呼び出し回数を見積もる（同期。modal は doc を持たないため
  // note-app 側から注入する）。トピック以外は 1 件 1 回（既存の再生成の実態どおり）、
  // トピックは資料から作り直すため資料件数ぶん呼ぶ（rebuildTopicFromSources は資料 1 本に
  // つき改訂 1 回）。doc がまだキャッシュに無いトピックは 1 回として見積もる保守的な下限
  // （実行時に fm.loadDoc で確定するため、見積もりは目安）。
  const estimateRegenerateCalls = useCallback((ids: string[]): number => {
    let total = 0;
    for (const id of ids) {
      const meta = fm.wikiMetas.get(id);
      if (meta?.kind !== "topic") {
        total += 1;
        continue;
      }
      const doc = fm.getCachedDoc(`wiki:${id}`);
      if (!doc?.wikiMeta) {
        total += 1;
        continue;
      }
      const sourceIds = new Set<string>();
      if (typeof doc.wikiMeta.topicMarkdown === "string") {
        for (const sid of doc.wikiMeta.derivedFromNotes ?? []) sourceIds.add(sid);
      } else {
        for (const claimId of doc.wikiMeta.derivedFromClaims ?? []) {
          const claimDoc = fm.getCachedDoc(`wiki:${claimId}`);
          for (const sid of claimDoc?.wikiMeta?.derivedFromNotes ?? []) sourceIds.add(sid);
        }
      }
      total += sourceIds.size > 0 ? sourceIds.size : 1;
    }
    return total;
  }, [fm]);

  // テーマ一覧の選択統合（バナー・一覧・点検が共通して使う）。
  // どれを統合するかの判断にモデルは呼ばない（ユーザーが選んだ組をそのまま渡す。
  // mergeTopicsExplicit → applyTopicMerges）。本文の統合・組み直しでは呼ぶので
  // Knowledge Schema を渡す — 無いとサーバーが 400 で断り、本文を統合できない。
  // options.maintenance.run があればその実行の中に操作を作る（おまかせで整える）。渡された実行は閉じない
  const mergeTopicsFromSelection = useCallback(async (
    keepId: string,
    mergeIds: string[],
    options?: {
      maintenance?: { run: MaintenanceRunHandle };
      /** 残す側の題をこの題に付け替える（もの単位にまとめる。新形式どうしの統合だけで効く） */
      retitle?: string;
      /** 本文を AI でなくこの関数で作る（もの単位にまとめる。指定時は Knowledge Schema も読まない） */
      composeBody?: (bodies: { id: string; body: string }[]) => string;
    },
  ): Promise<{ merged: number } | void> => {
    const targetIds = new Set([keepId, ...mergeIds]);
    const existingTopics: ExistingTopicForMerge[] = fm.wikiFiles
      .filter((wf) => targetIds.has(wf.id) && fm.wikiMetas.get(wf.id)?.kind === "topic")
      .map((wf) => ({
        id: wf.id,
        title: fm.wikiMetas.get(wf.id)?.title ?? wf.id,
        memberClaimIds: fm.wikiMetas.get(wf.id)?.derivedFromClaims ?? [],
      }));
    const keepTitle = options?.retitle ?? fm.wikiMetas.get(keepId)?.title ?? keepId;
    const toastId = `merge-topics:${keepId}:${Date.now()}`;
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        { id: toastId, status: "generating" as const, noteTitle: tStatic("wikiList.merging") },
      ],
    }));
    // 保守の操作の記録（組ごとの保存・ゴミ箱送りは groupScope 経由。finally で実行を閉じる）
    const givenRun = options?.maintenance?.run;
    let run: MaintenanceRunHandle | undefined;
    try {
      run = givenRun ?? await beginMaintenanceRun("merge_topics");
      const { resolveSource, resolveSourceTitle } = buildTopicSourceResolvers();
      const knowledgeSchema = options?.composeBody ? "" : await fm.getKnowledgeSchemaPrompt();
      const result = await mergeTopicsExplicit(keepId, mergeIds, existingTopics, {
        loadDoc: fm.loadDoc,
        getCachedDoc: fm.getCachedDoc,
        handleSaveWikiFile: fm.handleSaveWikiFile,
        handleDeleteWikiFile: fm.handleDeleteWikiFile,
        claimIdsLinkedToTopic,
        resolveSource,
        resolveSourceTitle,
        noteIndex: buildNoteIndex(fm.noteIndex),
        locale: getGenerationLanguage(),
        knowledgeSchema,
        log: (...args: unknown[]) => console.warn(...args),
        groupScope: topicMergeScope(run, options?.retitle ? { subjectTitle: options.retitle } : undefined),
        ...(options?.retitle ? { retitleByTargetId: new Map([[keepId, options.retitle]]) } : {}),
        ...(options?.composeBody ? { composeBodyByTargetId: new Map([[keepId, options.composeBody]]) } : {}),
      });
      // 記録された操作（1 実行につき 1 回だけ取り出せる）。残す側は 1 件なので高々 1 操作
      const recorded = recordedOperationsOf(run);
      // 本文を統合できなかったときは、新形式の吸収元（本文がどちらのページにも入っていない）
      // をゴミ箱へ送らずに残している（applyTopicMerges）。旧形式の吸収元は知見を付け替え済み
      // で中身は失われないので、失敗しても送る。成功の文言で隠さず、失敗として見せる。
      const failed = result.failed > 0;
      // 保存中で諦めたときは専用の文言（生の英語メッセージを localizeAiError に通さない）
      const failureReason = failed && result.failureError !== undefined
        ? ` · ${describeMaintenanceError(result.failureError)}`
        : "";
      const resultText = (failed && result.merged === 0
        ? tStatic("wikiList.mergeFailed")
        : tStatic("wikiList.mergeDone", { kept: keepTitle, count: String(result.merged) })
          + (failed ? ` · ${tStatic("ingest.topicsFailed", { count: String(result.failed) })}` : ""))
        + failureReason;
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId
            ? {
                ...i,
                status: failed ? ("error" as const) : ("success" as const),
                detail: undefined,
                result: resultText,
                ...(!failed && recorded.length === 1 ? { action: maintenanceUndoAction(recorded[0]) } : {}),
              }
            : i
        ),
      }));
      // 一部失敗のトーストは error で「取り消す」が出ないので、書き換わった状態を戻せるよう別の案内行で出す
      if (failed && recorded.length === 1) {
        setIngestToast((prev) => ({
          items: [
            ...(prev?.items ?? []),
            {
              id: `maintenance-notice:${crypto.randomUUID()}`,
              status: "success" as const,
              noteTitle: tStatic("maintenance.section.title"),
              result: keepTitle,
              excludeFromCount: true,
              action: maintenanceUndoAction(recorded[0]),
            },
          ],
        }));
      }
      if (result.merged > 0) {
        wikiLog.append(
          "merge",
          [keepId, ...mergeIds],
          `Merged ${result.merged} topic(s) into "${keepTitle}"`,
          recorded.length > 0
            ? { runId: recorded[0].runId, operationIds: recorded.map((r) => r.operationId) }
            : undefined,
        ).catch(() => {});
      }
      return { merged: result.merged };
    } catch (err) {
      console.error("テーマの統合に失敗:", err);
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: describeMaintenanceError(err) } : i
        ),
      }));
    } finally {
      await endMaintenanceSafely(undefined, givenRun ? undefined : run);
    }
  }, [fm, capture.captureIndex, beginMaintenanceRun, topicMergeScope, recordedOperationsOf, maintenanceUndoAction]);

  // もの単位にまとめる: 題が「X の Y」の同じ X のページの組（機械的な組分け。AI は使わない）。
  // 新形式（資料から作ったトピック。derivedFromClaims が空で資料が 1 件以上）だけを入れる —
  // 旧形式を含む統合は組み直しになり、題の付け替えも効かないため。アーカイブ済みは除く
  const thingGroups = useMemo(() => {
    const topics: { id: string; title: string; sourceCount: number }[] = [];
    for (const wf of fm.wikiFiles) {
      const meta = fm.wikiMetas.get(wf.id);
      if (meta?.kind !== "topic" || fm.archivedIdSet.has(wf.id)) continue;
      if ((meta.derivedFromClaims?.length ?? 0) > 0) continue;
      const sourceCount = meta.derivedFromNotes?.length ?? 0;
      if (sourceCount < 1) continue;
      topics.push({ id: wf.id, title: meta.title ?? wf.id, sourceCount });
    }
    return planThingGroups(topics);
  }, [fm.wikiFiles, fm.wikiMetas, fm.archivedIdSet]);

  // 組をまとめる。保守の実行 1 つ（group_by_thing）の中で、組ごとに 1 回の操作で本文を機械的に連結する
  // （AI は呼ばない。残す側の本文＋吸収側の本文を「## Y」の節として足す）。1 組の失敗で止めず、次の組へ進む
  const mergeThingGroups = useCallback(async (
    groups: ThingGroup[],
    hooks?: ThingGroupProgressHooks,
  ): Promise<ThingGroupResult[]> => {
    const results: ThingGroupResult[] = [];
    const run = await beginMaintenanceRun("group_by_thing");
    try {
      for (const group of groups) {
        hooks?.onGroupStart?.(group.keepId);
        const merged = await mergeTopicsFromSelection(group.keepId, group.absorbIds, {
          maintenance: { run },
          ...(group.retitle ? { retitle: group.thing } : {}),
          composeBody: (bodies) => {
            const bodyById = new Map(bodies.map((b) => [b.id, b.body]));
            return composeThingBody(group.sections.map((s) => ({ heading: s.heading, body: bodyById.get(s.id) ?? "" })));
          },
        });
        const ok = !!merged && merged.merged >= group.absorbIds.length;
        results.push({ keepId: group.keepId, ok });
        hooks?.onGroupDone?.(group.keepId, ok);
      }
    } finally {
      await endMaintenanceSafely(undefined, run);
    }
    return results;
  }, [beginMaintenanceRun, mergeTopicsFromSelection]);

  // 洞察（Atom）の選択統合（点検が共通して使う）。
  // ユーザーが明示的に選んだ組を渡すだけなのでモデルは呼ばない（mergeAtomsExplicit）。
  // 本文は既存の再生成経路（regenerateWikiById の atomize re-lift）で作り直す。
  const mergeAtomsFromSelection = useCallback(async (
    keepId: string,
    mergeIds: string[],
    options?: { maintenance?: { run: MaintenanceRunHandle } },
  ): Promise<{ merged: number } | void> => {
    const keepTitle = fm.wikiMetas.get(keepId)?.title ?? keepId;
    const toastId = `merge-atoms:${keepId}:${Date.now()}`;
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        { id: toastId, status: "generating" as const, noteTitle: tStatic("wikiList.merging") },
      ],
    }));
    // 保守の操作の記録: 残す側 1 件を主対象、まとめる側を related（absorbed）にした 1 操作。
    // 内部の保存・アーカイブ・作り直しは同じ操作に載せる（保存は op.save が直前に写しを取る）
    const givenRun = options?.maintenance?.run;
    let run: MaintenanceRunHandle | undefined;
    let op: MaintenanceOperationHandle | undefined;
    try {
      run = givenRun ?? await beginMaintenanceRun("merge_atoms");
      const mergeOp = (op = await run.beginOperation({
        kind: "merge_atoms",
        subject: { wikiId: keepId, title: keepTitle },
        related: mergeIds.map((id) => ({
          wikiId: id,
          title: fm.wikiMetas.get(id)?.title ?? id,
          role: "absorbed" as const,
        })),
      }));
      // 統合の内部は保存が止まると件数に数えるだけで理由を返さないので、
      // 保存まわりのエラー（保存中・保存の失敗・控えが書けなかった）はここで控えてトーストに出す
      let saveFailure: unknown;
      const result = await mergeAtomsExplicit(keepId, mergeIds, {
        loadDoc: fm.loadDoc,
        getCachedDoc: fm.getCachedDoc,
        handleSaveWikiFile: async (id, doc, options) => {
          try {
            return await mergeOp.save(id, doc, options);
          } catch (e) {
            if (isMaintenanceWriteError(e) && saveFailure === undefined) saveFailure = e;
            throw e;
          }
        },
        handleArchiveWikiFile: (id) => mergeOp.archive(id),
        regenerateWiki: (id) => regenerateWikiById(id, { maintenance: { op: mergeOp } }),
        log: (...args: unknown[]) => console.warn(...args),
      });
      // 閉じてから記録の有無を見る（変わったページが無ければ操作は残らない）
      const done = await mergeOp.end();
      const doneText = tStatic("wikiList.mergeDone", { kept: keepTitle, count: String(result.merged) });
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId
            ? {
                ...i,
                status: saveFailure !== undefined ? ("error" as const) : ("success" as const),
                detail: undefined,
                result: saveFailure !== undefined
                  ? (result.merged > 0
                    ? `${doneText} · ${describeMaintenanceError(saveFailure)}`
                    : describeMaintenanceError(saveFailure))
                  : doneText,
                ...(done.recorded
                  ? { action: maintenanceUndoAction({ runId: done.runId, operationId: done.operationId }) }
                  : {}),
              }
            : i
        ),
      }));
      if (result.merged > 0) {
        wikiLog.append("merge", [keepId, ...mergeIds],
          `Merged ${result.merged} insight(s) into "${keepTitle}"`,
          done.recorded ? { runId: done.runId, operationIds: [done.operationId] } : undefined,
        ).catch(() => {});
      }
      return { merged: result.merged };
    } catch (err) {
      console.error("洞察の統合に失敗:", err);
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: describeMaintenanceError(err) } : i
        ),
      }));
    } finally {
      await endMaintenanceSafely(op, givenRun ? undefined : run);
    }
  }, [fm, regenerateWikiById, beginMaintenanceRun, maintenanceUndoAction]);

  // 手入れ画面の点検の本体（クイック / フル）。ページが無いときは API を叩かず空レポートを返す
  // （サーバーは wikis 必須なので 400 を返すが、ユーザーには「Wiki なし」と伝える方が親切）
  const computeLintReport = useCallback(async (localOnly: boolean, onProgress?: (p: LintProgress) => void): Promise<LintReport> => {
    const snapshots = buildWikiSnapshots(visibleWikiFiles, fm.wikiMetas, fm.getCachedDoc);
    if (snapshots.length === 0) {
      return {
        issues: [],
        summary: { total: 0, contradictions: 0, orphans: 0, gaps: 0, stale: 0, redundant: 0, missingSource: 0 },
        analyzedAt: new Date().toISOString(),
      };
    }
    const validNoteIds = new Set(getActiveNotes(fm.noteIndex).map((n) => n.noteId));
    const rawReport = await lintWikis(snapshots, getGenerationLanguage(), localOnly, undefined, onProgress);
    // 資料の一部欠落（missing-source）は client 側で検出して合流させる（クイック/フル共通）。
    return mergeMissingSourceIssues(rawReport, detectMissingSourceIssues(snapshots, validNoteIds));
  }, [fm, visibleWikiFiles]);

  // 旧形式（topicMarkdown を持たない）トピックの近似判定: メンバー知見
  // （derivedFromClaims）を 1 件以上持つ topic。新形式はビルド時に常に空配列にする
  // ため、Summary だけで判定できる（wiki-linter の detectMissingSourceIssues と同じ基準）。
  const legacyTopicList = useMemo(() => {
    const list: { id: string; title: string }[] = [];
    for (const [id, meta] of fm.wikiMetas.entries()) {
      if (fm.archivedIdSet.has(id)) continue;
      if (meta?.kind === "topic" && (meta.derivedFromClaims?.length ?? 0) > 0) {
        list.push({ id, title: meta.title ?? id });
      }
    }
    return list;
  }, [fm.wikiMetas, fm.archivedIdSet]);

  // 併記（reconcile）: 食い違う側も本文に書く。どちらが正しいかは決めない。
  // 知見・洞察は節の形（[[タイトル]] 引用）、トピック・回答・要約は topicMarkdown の形
  // （[[source:<id>]] 引用）で AI に渡し、返った本文で差し替える。人が編集した節は元のまま戻す
  // （MCP の submit_rewrite と同じ）。保存は渡された実行の中の 1 操作（kind: reconcile）
  const reconcileWikiById = useCallback(async (
    wikiId: string,
    input: { disagreements?: ReconcileDisagreement[]; conflicts?: ReconcileConflict[]; unbacked?: ReconcileUnbacked[] },
    options: { maintenance: { run: MaintenanceRunHandle }; signal?: AbortSignal },
  ): Promise<{ ok: boolean; error?: string }> => {
    const fileId = `wiki:${wikiId}`;
    const doc = fm.getCachedDoc(fileId) ?? (await fm.loadDoc(fileId)) ?? null;
    const kind = doc?.wikiMeta?.kind;
    if (!doc || !doc.wikiMeta || !kind) return { ok: false, error: "Wiki not found" };
    if (kind !== "claim" && kind !== "atom" && kind !== "topic" && kind !== "answer" && kind !== "summary") {
      return { ok: false, error: `Cannot reconcile a ${kind} page` };
    }
    const sourceBacked = typeof doc.wikiMeta.topicMarkdown === "string" && kind !== "claim" && kind !== "atom";
    // 書く言語を 1 回だけ決め、生成と保存言語の記録の両方に使う（空や未対応の保存言語でも食い違わない）
    const language = toGenerationLanguage(doc.wikiMeta.language || getGenerationLanguage());
    // 相手の見方を書き終えたページの ID を控える（点検の同じ矛盾を次回は手当てしないため）
    const reconciledWithAfter = (prev: string[] | undefined, conflicts: ReconcileConflict[] | undefined): string[] | undefined => {
      if (!conflicts || conflicts.length === 0) return prev;
      return [...new Set([...(prev ?? []), ...conflicts.map((c) => c.otherWikiId)])];
    };
    const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
    const op = await options.maintenance.run.beginOperation({ kind: (input.unbacked?.length ?? 0) > 0 ? "revise" : "reconcile", subject: { wikiId, title: doc.title } });
    let ended = false;
    let failure: unknown;
    const onError = (err: unknown) => { failure = err; };
    const fail = (fallback: string) => ({ ok: false, error: failure !== undefined ? describeMaintenanceError(failure) : fallback });
    try {
      let rewritten: GraphiumDocument;
      let model: string | undefined;
      let sources: string[];
      if (sourceBacked) {
        const { resolveSourceTitle } = buildTopicSourceResolvers();
        const refs = (doc.wikiMeta.derivedFromNotes ?? []).map((id) => ({ id, title: resolveSourceTitle(id) ?? id }));
        const out = await reconcileWikiPage(
          {
            title: doc.title, kind, language, format: "body",
            currentBody: doc.wikiMeta.topicMarkdown ?? "",
            disagreements: input.disagreements ?? [],
            ...(input.conflicts ? { conflicts: input.conflicts } : {}),
            ...(input.unbacked ? { unbacked: input.unbacked } : {}),
          },
          { knowledgeSchema, onError, ...(options.signal ? { signal: options.signal } : {}) },
        );
        if (!out?.body) return fail("No body returned");
        model = out.model;
        sources = refs.map((r) => r.id);
        rewritten = rebuildSourceBackedWikiDocument(doc, out.body, refs, out.model ?? null, buildNoteIndex(fm.noteIndex), kind, language);
        rewritten = { ...rewritten, wikiMeta: { ...rewritten.wikiMeta!, reconciledWith: reconciledWithAfter(doc.wikiMeta.reconciledWith, input.conflicts) } };
      } else {
        const currentSections = extractSectionsFromBlocks(doc.pages[0]?.blocks ?? []);
        const out = await reconcileWikiPage(
          {
            title: doc.title, kind, language, format: "sections",
            currentSections,
            disagreements: input.disagreements ?? [],
            ...(input.conflicts ? { conflicts: input.conflicts } : {}),
            ...(input.unbacked ? { unbacked: input.unbacked } : {}),
          },
          { knowledgeSchema, onError, ...(options.signal ? { signal: options.signal } : {}) },
        );
        if (!out?.sections || out.sections.length === 0) return fail("No sections returned");
        // 人が編集した節（editedSections）は AI の出力で上書きしない
        const edited = doc.wikiMeta.editedSections ?? [];
        const sections = out.sections.map((sec) => {
          const original = edited.includes(sec.heading) ? currentSections.find((c) => c.heading === sec.heading) : undefined;
          return original ? { heading: sec.heading, content: original.content } : sec;
        });
        for (const heading of edited) {
          if (sections.some((sec) => sec.heading === heading)) continue;
          const original = currentSections.find((c) => c.heading === heading);
          if (original) sections.push({ heading, content: original.content });
        }
        model = out.model;
        sources = doc.wikiMeta.derivedFromNotes ?? [];
        // 本文（先頭ページ）だけを差し替え、出典照合の判定は引き継がない（照合し直す）
        rewritten = attachSourceCheck({
          ...doc,
          pages: buildRewrittenPages(doc, sections, buildNoteIndex(fm.noteIndex)),
          wikiMeta: {
            ...doc.wikiMeta,
            reconciledWith: reconciledWithAfter(doc.wikiMeta.reconciledWith, input.conflicts),
            generatedBy: { model: out.model ?? doc.wikiMeta.generatedBy?.model ?? "unknown", version: "1.0.0" },
          },
          modifiedAt: new Date().toISOString(),
        }, undefined);
      }
      // 写しは op.save が保存の直前に取る（LLM を待つ間の編集を失わない）
      await op.save(wikiId, rewritten, { activityType: "wiki_cross_update", agentLabel: model, sources });
      embedWikiSections(wikiId, rewritten).catch(() => {});
      const settled = await op.end().catch(() => null);
      ended = true;
      wikiLog.append(
        "regenerate", [wikiId], `Reconciled "${doc.title}" (${(input.unbacked?.length ?? 0) > 0 ? "fixed statements no source backs" : "wrote both sides"}, ${model ?? "default"})`,
        settled?.recorded ? { runId: settled.runId, operationIds: [settled.operationId] } : undefined,
      ).catch(() => {});
      return { ok: true };
    } catch (err) {
      console.error("[reconcile] 失敗:", wikiId, err);
      return { ok: false, error: describeMaintenanceError(err) };
    } finally {
      // 保存に至らなかった操作も閉じる（開いたままの操作を実行に残さない）
      if (!ended) await op.end().catch(() => null);
    }
  }, [fm, buildTopicSourceResolvers]);

  // おまかせで整える: 点検 → 手当て → 出典照合 → 手当て を 1 つの実行（auto_tidy）で通す。
  // 人に 1 件ずつ選ばせない（2026-11-04 決定。それまでは「直すのは人」だった）。手入れの履歴から
  // 1 件ずつ取り消せる。2026-11-05 に矛盾の併記・孤立のアーカイブ・資料どうしの食い違いの併記を足し、
  // 点検タブと出典照合タブを 1 つにした。穴と問いは「次に調べること」として残す（未対応に数えない）。
  // 確認ダイアログは出さない（押したこと自体が「任せる」の意思表示）。並列にはしない
  // （統合はページの保存・ゴミ箱送りを伴い、LLM 呼び出しも輻輳するため）。
  // どの段階でも止められる（手入れ画面の「中断」・トーストの ■ は同じ controller）。
  // 止めたら、その先の手当てには入らない。中断で終わった手当ては失敗として数えない
  const runAutoUpkeep = useCallback(async () => {
    if (autoUpkeepRunningRef.current) return;
    if (!ensureAgentConfigured()) return;
    // 標準の処理の段がオフなら走らせない（入口も隠れている。残った経路の保険）
    if (!isStandardTierEnabled()) return;
    autoUpkeepRunningRef.current = true;
    const abortController = new AbortController();
    const signal = abortController.signal;
    autoUpkeepAbortRef.current = abortController;
    ingestAbortRef.current.add(abortController);
    // 出典照合の段も同じ controller で止まるようにする
    const onAbort = () => sourceCheck.cancelLintRun();
    signal.addEventListener("abort", onAbort);
    // 点検は 1 回の要求の中で窓を順に送るので、始めた時刻と何窓済んだかを見せる（数分回ることがある）
    const checkStartedAt = Date.now();
    setAutoUpkeepProgress({ phase: "checking", startedAt: checkStartedAt });
    let run: MaintenanceRunHandle | undefined;
    const ensureRun = async () => (run ??= await beginMaintenanceRun("auto_tidy"));
    // 統合で吸収した側はゴミ箱へ移るので、タイトルは始める前の写しから引く
    const titleOf = (id: string) => fm.wikiMetas.get(id)?.title ?? id;
    const tidy: AutoTidyDone[] = [];
    const sourceDone: AutoSourceCheckDone[] = [];
    let checkedCount = 0;
    let interrupted = false;
    let lintFailed = false;
    try {
      // 1) 点検 → 手当て
      const report = await computeLintReport(false, (p) => setAutoUpkeepProgress({ phase: "checking", done: p.done, total: p.total, startedAt: checkStartedAt }));
      lintFailed = Boolean(report.lintError);
      if (signal.aborted) {
        // 点検のあとで止められた: 手当てには入らない
        interrupted = true;
        sourceCheck.resetBatchResult();
        setAutoUpkeepResult({
          tidy, sourceCheck: sourceDone, checkedCount, finishedAt: new Date().toISOString(),
          ...(lintFailed ? { lintFailed: true } : {}), interrupted: true,
        });
        return;
      }
      const kindById = new Map<string, string>();
      const titleById = new Map<string, string>();
      for (const [id, meta] of fm.wikiMetas.entries()) {
        if (meta?.kind) kindById.set(id, meta.kind);
        if (meta?.title) titleById.set(id, meta.title);
      }
      // 既存トピックどうしの名寄せ（設定「トピックを整理」と同じ判断）を最初に 1 回走らせ、
      // 同じトピックと判断した組を点検の redundant（統合）として足す。題の一覧を渡す LLM 呼び出しは 1 回だけ。
      // 失敗・空の対応表でもおまかせは止めない（足さずに続ける）
      let extraIssues: LintIssue[] = [];
      const existingTopics: ExistingTopicForMerge[] = fm.wikiFiles
        .filter((wf) => fm.wikiMetas.get(wf.id)?.kind === "topic")
        .map((wf) => ({
          id: wf.id,
          title: fm.wikiMetas.get(wf.id)?.title ?? wf.id,
          memberClaimIds: fm.wikiMetas.get(wf.id)?.derivedFromClaims ?? [],
        }));
      if (existingTopics.length >= 2) {
        // 点検の窓は終わっている。名寄せの 1 回（題が多いと 1 分ほど）の間は窓の数を出さない
        setAutoUpkeepProgress({ phase: "checking", startedAt: checkStartedAt });
        try {
          const knowledgeSchema = await fm.getKnowledgeSchemaPrompt();
          const mapping = await consolidateTopics(
            existingTopics.map((t) => t.title),
            [],
            getGenerationLanguage(),
            getSelectedModel() || undefined,
            knowledgeSchema,
            (err) => console.warn("[auto-upkeep] トピックの名寄せに失敗:", err),
          );
          if (Object.keys(mapping).length > 0) {
            extraIssues = topicConsolidationIssues(planExistingTopicMerges(existingTopics, mapping), {
              titleById,
              existingIssues: report.issues,
            });
          }
        } catch (err) {
          console.warn("[auto-upkeep] トピックの名寄せに失敗:", err);
        }
      }
      if (signal.aborted) {
        // 名寄せのあとで止められた: 点検のあとで止められたときと同じ扱い
        interrupted = true;
        sourceCheck.resetBatchResult();
        setAutoUpkeepResult({
          tidy, sourceCheck: sourceDone, checkedCount, finishedAt: new Date().toISOString(),
          ...(lintFailed ? { lintFailed: true } : {}), interrupted: true,
        });
        return;
      }
      // planAutoTidy の leftoverIssueIndices は issues の添字。leftoverReport にも同じ配列を渡す
      const fullReport = { ...report, issues: [...report.issues, ...extraIssues] };
      // 矛盾・古いページの組で、相手の見方を書き終えているか（reconciledWith は索引に無いのでページを読む）
      const reconciledWith = new Map<string, Set<string>>();
      for (const issue of report.issues) {
        if (issue.type !== "contradiction" && issue.type !== "stale") continue;
        for (const id of issue.affectedWikiIds) {
          if (reconciledWith.has(id)) continue;
          const doc = fm.getCachedDoc(`wiki:${id}`) ?? (await fm.loadDoc(`wiki:${id}`));
          reconciledWith.set(id, new Set(doc?.wikiMeta?.reconciledWith ?? []));
        }
      }
      const plan = planAutoTidy(fullReport, {
        kindById,
        titleById,
        legacyTopicIds: legacyTopicList.map((x) => x.id),
        isReconciled: (a, b) => Boolean(reconciledWith.get(a)?.has(b) && reconciledWith.get(b)?.has(a)),
        hasWrittenOtherView: (a, b) => Boolean(reconciledWith.get(a)?.has(b)),
      });
      for (const [i, step] of plan.steps.entries()) {
        if (signal.aborted) { interrupted = true; break; }
        setAutoUpkeepProgress({ phase: "fixing", done: i, total: plan.steps.length });
        const r = await ensureRun();
        try {
          if (step.kind === "merge") {
            const merge = step.mergeKind === "topic" ? mergeTopicsFromSelection : mergeAtomsFromSelection;
            const res = await merge(step.keepId, [step.absorbId], { maintenance: { run: r } });
            tidy.push({ step, title: titleOf(step.keepId), absorbedTitle: titleOf(step.absorbId), ok: Boolean(res && res.merged > 0) });
          } else if (step.kind === "reconcile") {
            const res = await reconcileWikiById(step.wikiId, { conflicts: step.conflicts }, { maintenance: { run: r }, signal });
            if (!res.ok && signal.aborted) { interrupted = true; break; }
            tidy.push({ step, title: titleOf(step.wikiId), ok: res.ok });
          } else if (step.kind === "rebuild") {
            const res = await regenerateWikiById(step.wikiId, { openAfter: false, maintenance: { run: r }, signal });
            if (!res.ok && (res.aborted || signal.aborted)) { interrupted = true; break; }
            tidy.push({ step, title: titleOf(step.wikiId), ok: res.ok });
          } else {
            await archiveWikisRecorded([step.wikiId], undefined, { maintenance: { run: r } });
            tidy.push({ step, title: titleOf(step.wikiId), ok: true });
          }
        } catch (err) {
          if (signal.aborted) { interrupted = true; break; }
          // 1 件の失敗で止めない（理由は各処理のトーストが出している）
          console.error("[auto-upkeep] 手当てに失敗:", step, err);
          tidy.push({ step, title: titleOf(step.kind === "merge" ? step.keepId : step.wikiId), ok: false });
        }
      }
      const left = leftoverReport(fullReport, plan.leftoverIssueIndices, plan.suggestedIssueIndices);
      setLintReport(left);
      setLintReportIsLeftover(true);
      applyLintBadgeFromReport(left);

      // 1.5) トピック同士のリンクを張り直す（本文に別のトピックの題が出てくるものを、文字列の一致だけで
      // 記録する。AI は使わない。既存ページ・後からできたトピックへの張り漏れ用。変わらないページは保存しない）
      let relinkedTopics = 0;
      if (!interrupted) {
        // 統合・アーカイブで手放したページは state の写しに残っていることがあるので自分で除く
        const goneIds = new Set<string>();
        for (const d of tidy) {
          if (d.step.kind === "merge") goneIds.add(d.step.absorbId);
          else if (d.step.kind === "archive") goneIds.add(d.step.wikiId);
        }
        const topicList: { id: string; title: string }[] = [];
        for (const wf of fm.wikiFiles) {
          const meta = fm.wikiMetas.get(wf.id);
          if (meta?.kind === "topic" && !goneIds.has(wf.id)) topicList.push({ id: wf.id, title: meta.title ?? wf.id });
        }
        const relinkedIds: string[] = [];
        for (const t of topicList) {
          if (signal.aborted) { interrupted = true; break; }
          try {
            const doc = fm.getCachedDoc(`wiki:${t.id}`) ?? (await fm.loadDoc(`wiki:${t.id}`));
            if (!doc) continue;
            const next = relinkTopicMentions(doc, topicList, t.id);
            if (!next) continue;
            await fm.handleSaveWikiFile(t.id, next, { activityType: "wiki_cross_update" });
            relinkedIds.push(t.id);
          } catch (err) {
            // 1 件の失敗で止めない
            console.error("[auto-upkeep] トピック同士のリンクの張り直しに失敗:", t.id, err);
          }
        }
        relinkedTopics = relinkedIds.length;
        if (relinkedTopics > 0) {
          wikiLog.append("cross-update", relinkedIds, `Linked topic mentions on ${relinkedTopics} topic(s)`).catch(() => {});
        }
      }

      // 2) 出典照合 → 手当て（点検側の手当てで止められたときは入らない）
      if (!interrupted) setAutoUpkeepProgress({ phase: "sourceChecking", index: 0, total: 0 });
      // 照合する前の要確認（前に照合して、まだ直していないもの）。タイトルと種類もこの写しから引く
      // この回の手当てで手放したページ（統合で吸収・アーカイブ）は state の写しに残っているので自分で除く。
      // 除かないと、ゴミ箱へ移した吸収側の本文まで直しに行き、統合の取り消しがその手当ての取り消し待ちになる
      const releasedIds = new Set<string>();
      for (const d of tidy) {
        if (!d.ok) continue;
        if (d.step.kind === "merge") releasedIds.add(d.step.absorbId);
        else if (d.step.kind === "archive") releasedIds.add(d.step.wikiId);
      }
      const before = buildNeedsReviewList(visibleWikiFiles, fm.wikiMetas).filter((e) => !releasedIds.has(e.id));
      const scPlan = interrupted ? null : await sourceCheck.planForLint("both", "unchecked-or-stale", releasedIds);
      const checked = scPlan && scPlan.targetCount > 0
        ? await sourceCheck.runLintPlan(scPlan, (p) => setAutoUpkeepProgress({ phase: "sourceChecking", index: p.index, total: p.total, startedAt: p.startedAt }))
        : { profiles: new Map<string, SourceCheckProfile>(), interrupted: false };
      checkedCount = checked.profiles.size;
      if (checked.interrupted || signal.aborted) {
        interrupted = true;
      } else {
        // 前から要確認だったものは、一覧向けミラーに判定の中身が無いので保存済みの判定を読む
        const beforeProfiles = new Map<string, SourceCheckProfile>();
        for (const e of before) {
          if (checked.profiles.has(e.id)) continue;
          const doc = fm.getCachedDoc(`wiki:${e.id}`) ?? (await fm.loadDoc(`wiki:${e.id}`));
          const profile = doc?.wikiMeta?.sourceCheck;
          if (profile) beforeProfiles.set(e.id, profile);
        }
        const profileOf = (id: string) => checked.profiles.get(id) ?? beforeProfiles.get(id);
        const targets = collectSourceCheckFixTargets(before, checked.profiles, (id) => fm.wikiMetas.get(id), (id) => beforeProfiles.get(id))
          .filter((t) => !releasedIds.has(t.id));
        const steps = planSourceCheckFixes(targets);
        const { resolveSourceTitle } = buildTopicSourceResolvers();
        for (const [i, step] of steps.entries()) {
          if (signal.aborted) { interrupted = true; break; }
          setAutoUpkeepProgress({ phase: "sourceFixing", done: i, total: steps.length });
          const r = await ensureRun();
          try {
            if (step.kind === "archive") {
              await archiveWikisRecorded([step.wikiId], undefined, { maintenance: { run: r } });
              sourceDone.push({ step, ok: true });
              continue;
            }
            const emptyProfile = { verdict: "unclear" as const, entries: [], checkedAt: "", checkedBy: "", claimHash: "" };
            const profile = profileOf(step.wikiId) ?? emptyProfile;
            // 裏づけの無い文の直し（revise）は、照合の判定の全部にどの文か（statement）が残っているときだけ 1 回で直せる。
            // 文の無い判定が混ざっていれば（旧形式）、どの文を直すか指示できないので従来どおり資料から作り直す。
            // 作り直しに落ちたときは、結果欄の文言が嘘にならないよう手当ての種別も rewrite に差し替えて記録する
            const unbacked = step.kind === "revise" ? buildUnbacked(profile, resolveSourceTitle) : [];
            const canRevise = unbacked.length > 0 && unbacked.every((u) => u.statement);
            const done = step.kind === "revise" && !canRevise ? { ...step, kind: "rewrite" as const } : step;
            const res = step.kind === "reconcile" || (step.kind === "revise" && canRevise)
              ? await reconcileWikiById(
                  step.wikiId,
                  {
                    disagreements: buildDisagreements(profile, resolveSourceTitle),
                    ...(step.kind === "revise" ? { unbacked } : {}),
                  },
                  { maintenance: { run: r }, signal },
                )
              : await regenerateWikiById(step.wikiId, { openAfter: false, maintenance: { run: r }, signal });
            if (!res.ok && (("aborted" in res && res.aborted) || signal.aborted)) { interrupted = true; break; }
            if (!res.ok) {
              sourceDone.push({ step: done, ok: false });
              continue;
            }
            // 書き直した本文をもう一度照合する。まだ裏づけの無い文・割れている文があれば未対応に残る
            const after = await sourceCheck.runOne(step.wikiId);
            sourceDone.push({ step: done, ok: true, ...(stillNeedsFix(after) ? { stillFlagged: true } : {}) });
          } catch (err) {
            if (signal.aborted) { interrupted = true; break; }
            // 1 件の失敗で止めない（作り直しの失敗は regenerateWikiById のトーストが理由を出している）
            console.error("[auto-upkeep] 照合の手当てに失敗:", step, err);
            sourceDone.push({ step, ok: false });
          }
        }
      }
      // 結果はおまかせの欄が見せる。「手動で照合する」の側に同じ件数を残さない
      sourceCheck.resetBatchResult();
      setAutoUpkeepResult({
        tidy,
        sourceCheck: sourceDone,
        checkedCount,
        finishedAt: new Date().toISOString(),
        ...(lintFailed ? { lintFailed: true } : {}),
        ...(interrupted ? { interrupted: true } : {}),
        ...(relinkedTopics > 0 ? { relinkedTopics } : {}),
      });
    } catch (err) {
      console.error("[auto-upkeep] 失敗:", err);
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          { id: `auto-upkeep:${crypto.randomUUID()}`, status: "error" as const, noteTitle: tStatic("autoTidy.run"), result: describeMaintenanceError(err) },
        ],
      }));
    } finally {
      signal.removeEventListener("abort", onAbort);
      ingestAbortRef.current.delete(abortController);
      autoUpkeepAbortRef.current = null;
      await endMaintenanceSafely(undefined, run);
      setAutoUpkeepProgress(null);
      autoUpkeepRunningRef.current = false;
    }
  }, [fm, visibleWikiFiles, sourceCheck, computeLintReport, legacyTopicList, beginMaintenanceRun, mergeTopicsFromSelection, mergeAtomsFromSelection, regenerateWikiById, reconcileWikiById, archiveWikisRecorded, applyLintBadgeFromReport, buildTopicSourceResolvers]);

  // テーマバナー用: 似たテーマ候補。LLM は呼ばない — ローカル判定のみ
  // (a) 正規化タイトル一致（同期）、(b) 埋め込みが使えるときは既存の重複判定 0.9 を流用（非同期）。
  const currentTopicId =
    fm.activeDoc?.wikiMeta?.kind === "topic" ? (fm.activeFileId?.replace(/^wiki:/, "") ?? null) : null;

  const similarTopicsLocal = useMemo(() => {
    if (!currentTopicId || !fm.activeDoc) return [];
    const selfKey = normalizeTopicTitle(fm.activeDoc.title);
    const matches: { id: string; title: string }[] = [];
    for (const wf of fm.wikiFiles) {
      if (wf.id === currentTopicId) continue;
      const meta = fm.wikiMetas.get(wf.id);
      if (meta?.kind !== "topic") continue;
      if (normalizeTopicTitle(meta.title) === selfKey) {
        matches.push({ id: wf.id, title: meta.title });
      }
    }
    return matches;
  }, [currentTopicId, fm.activeDoc, fm.wikiFiles, fm.wikiMetas]);

  // 照合結果はどのトピックについての結果かを添えて持つ。開いているトピックと違えば使わない。
  // 照合し直すたびに先に null へ戻すと、ナレッジ生成中（トピック一覧が数秒おきに更新される）は
  // 照合が終わるまで「似たトピック」の行が消えて出るを繰り返し、画面全体が上下に揺れる。
  // そのため結果が出るまでは前の表示を残し、出たら置き換える
  const [similarTopicsEmbeddingMatch, setSimilarTopicsEmbeddingMatch] = useState<{
    topicId: string;
    match: { id: string; title: string } | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!currentTopicId || !fm.activeDoc) return;
    const topicId = currentTopicId;
    // 正規化タイトルで既に見つかっているなら埋め込みは呼ばない（無駄な API 呼び出しを避ける）
    if (similarTopicsLocal.length > 0) {
      setSimilarTopicsEmbeddingMatch({ topicId, match: null });
      return;
    }
    const existingTopicIds = new Set(
      fm.wikiFiles
        .filter((wf) => wf.id !== topicId && fm.wikiMetas.get(wf.id)?.kind === "topic")
        .map((wf) => wf.id)
    );
    if (existingTopicIds.size === 0) {
      setSimilarTopicsEmbeddingMatch({ topicId, match: null });
      return;
    }
    const doc = fm.activeDoc;
    (async () => {
      try {
        // このバナーはローカル判定のみ（正規化タイトル一致＋embedding 候補 0.9）で、
        // LLM は呼ばない設計 — ページを開くたびにモデルを呼ぶわけにはいかない。
        // ここで拾う候補は「似ている」の提示であって、同じ/矛盾/別物の判定ではない
        // （その判定は洞察discovery の resolveAtomDuplicates 側だけの役割。
        //  矛盾の概念は Topic には持ち込まない）。
        const { duplicates } = await partitionCandidatesByEmbedding(
          [{ title: doc.title, body: extractBodyPreview(doc, 2000) }],
          existingTopicIds,
        );
        if (cancelled) return;
        const found = duplicates[0];
        const match = found
          ? { id: found.matchedDocId, title: fm.wikiMetas.get(found.matchedDocId)?.title ?? found.matchedDocId }
          : null;
        // 中身が同じなら前の値を保つ（参照が変わるだけでバナーが描き直される）
        setSimilarTopicsEmbeddingMatch((prev) =>
          prev?.topicId === topicId && prev.match?.id === match?.id && prev.match?.title === match?.title
            ? prev
            : { topicId, match },
        );
      } catch {
        // fail-open: 候補なしのまま何も出さない
        if (!cancelled) setSimilarTopicsEmbeddingMatch({ topicId, match: null });
      }
    })();
    return () => { cancelled = true; };
  }, [currentTopicId, fm.activeDoc, similarTopicsLocal.length, fm.wikiFiles, fm.wikiMetas]);

  const similarTopicsForBanner = useMemo(() => {
    const combined = [...similarTopicsLocal];
    // 別のトピックについての古い結果は使わない（トピックを切り替えた直後）
    const embeddingMatch =
      similarTopicsEmbeddingMatch?.topicId === currentTopicId ? similarTopicsEmbeddingMatch.match : null;
    if (embeddingMatch && !combined.some((c) => c.id === embeddingMatch.id)) {
      combined.push(embeddingMatch);
    }
    return combined;
  }, [similarTopicsLocal, similarTopicsEmbeddingMatch, currentTopicId]);

  // Maintenance の「洞察を発見」用: 全 Claim を AtomCandidate（snapshot + embedding +
  // modifiedTime）に組み立てる。プラン（実行前の見積もり表示）と実行の両方が使う。
  // LLM は呼ばない（embedding は IndexedDB からの読み出しのみ）。
  // ⚠️ 早期 return より前に置くこと（Rules of Hooks）
  const buildAtomizeClaimCandidates = useCallback(async (): Promise<AtomCandidate[]> => {
    const allClaimSnapshots = buildClaimSnapshots(
      fm.wikiFiles,
      fm.wikiMetas,
      fm.getCachedDoc,
      "claim",
      Number.POSITIVE_INFINITY,
    );
    const claimModifiedByFileId = new Map(fm.wikiFiles.map((f) => [f.id, f.modifiedTime]));
    const claimEmbeddings = await Promise.all(
      allClaimSnapshots.map((s) => getDocEmbedding(s.id).catch(() => null)),
    );
    return allClaimSnapshots.map((s, i) => ({
      snapshot: s,
      similarityText: `${s.title}\n${s.bodyPreview}`,
      embedding: claimEmbeddings[i],
      modifiedTime: claimModifiedByFileId.get(s.id) ?? "",
    }));
  }, [fm]);

  // 実行前プラン: 「全 {total} 件を視野に入れるには LLM を {runs} 回呼ぶ」の実測値を返す。
  // Maintenance タブが確認ダイアログに使う。LLM は呼ばず、計算だけで決まる。
  const planAtomizeDiscovery = useCallback(async (): Promise<{ total: number; runs: number } | null> => {
    if (!isAtomLayerEnabled()) return null;
    const claimCandidates = await buildAtomizeClaimCandidates();
    if (claimCandidates.length < 2) return null;
    const plan = planCoverageSeeds(claimCandidates, MAX_SNAPSHOTS_PER_RUN);
    return { total: plan.totalCount, runs: plan.seeds.length };
  }, [buildAtomizeClaimCandidates]);

  // 全 Concept を見渡して共通抽象（Atom）を発見する discovery 呼び出し。
  // - Maintenance タブの「洞察を発見」ボタンから呼ばれる。
  // - シード列は planCoverageSeeds() が決める: 全 Claim が少なくとも 1 回視野に入るまで
  //   （= カバレッジ 100%）クラスタを回す。回数は母集団の分布からの実測値で、
  //   実行前に確認ダイアログへ表示される。途中キャンセル可（作成済み分は残る）。
  // - 各イテレーション後に既存 Atom タイトルを更新して LLM に渡し、重複提案を抑制する。
  // - 自動 Atomize（ingest 後）は設定の予算件数だけ走る — 意図的に分離している。
  // ⚠️ 早期 return より前に置くこと（Rules of Hooks）
  const runAtomizeDiscovery = useCallback(async (
    onProgress?: (info: {
      iteration: number;
      createdSoFar: number;
      clusterLabel?: string;
      clusterTotal?: number;
      clusterSize?: number;
      clusterMemberTitles?: string[];
      coveredSoFar?: number;
      populationTotal?: number;
    }) => void,
    options?: { signal?: AbortSignal },
  ): Promise<{ ok: boolean; created: number; iterations: number; reinforced?: number; contradictions?: number; covered?: number; total?: number; error?: string; aborted?: boolean }> => {
    if (!isAtomLayerEnabled()) {
      return { ok: false, created: 0, iterations: 0, error: "Atom layer is disabled" };
    }
    // AI 未設定なら発火させない（Maintenance タブの「発見」ボタン経路）
    if (!ensureAgentConfigured()) {
      return { ok: false, created: 0, iterations: 0, error: tStatic("settings.aiNotConfigured") };
    }
    const claimCandidates = await buildAtomizeClaimCandidates();
    const allClaimSnapshots = claimCandidates.map((c) => c.snapshot);
    if (allClaimSnapshots.length < 2) {
      return { ok: false, created: 0, iterations: 0, error: "Need at least 2 Claims" };
    }

    // カバレッジ 100% までのシード列（実測プラン）。
    const coveragePlan = planCoverageSeeds(claimCandidates, MAX_SNAPSHOTS_PER_RUN);
    const seeds = coveragePlan.seeds;
    // 既存の洞察は id つきで渡す（同じ規則の知見を、既存の洞察への補強として名指しで返せるように）
    const existingAtoms = [...fm.wikiMetas.entries()]
      .filter(([, m]) => m.kind === "atom")
      .map(([id, m]) => ({ id, title: m.title }));

    const atomLabel = tStatic("settings.maintenance.kind.atom");
    const claimLabel = tStatic("settings.maintenance.kind.claim");
    const toastId = `atomize-discovery:${Date.now()}`;
    setIngestToast((prev) => ({
      items: [
        ...(prev?.items ?? []),
        { id: toastId, status: "generating" as const, noteTitle: `Discovering ${atomLabel} across ${allClaimSnapshots.length} ${claimLabel} (${seeds.length} clusters)` },
      ],
    }));

    let totalCreated = 0;
    let totalReinforced = 0;
    let totalContradictions = 0;
    let lastIteration = 0;
    try {
      for (let iter = 1; iter <= seeds.length; iter++) {
        // キャンセルされたら次のクラスタへ進まない（作成済み分は残す）
        if (options?.signal?.aborted) break;
        lastIteration = iter;
        const seed = seeds[iter - 1];
        const cluster = buildClusterSlice(claimCandidates, seed, MAX_SNAPSHOTS_PER_RUN);
        const slice = cluster.map((c) => c.snapshot);
        onProgress?.({
          iteration: iter,
          createdSoFar: totalCreated,
          clusterLabel: seed.snapshot.title,
          clusterTotal: seeds.length,
          clusterSize: slice.length,
          clusterMemberTitles: slice.map((s) => s.title),
          coveredSoFar: coveragePlan.cumulativeCovered[iter - 1] ?? 0,
          populationTotal: coveragePlan.totalCount,
        });
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId
              ? { ...i, noteTitle: `Discovering · cluster ${iter}/${seeds.length} 「${seed.snapshot.title}」 (${slice.length} ${claimLabel})` }
              : i
          ),
        }));
        const result = await atomizeConcepts(
          slice,
          getGenerationLanguage(),
          { existingAtoms, model: getPreciseModelName() || undefined, ...(options?.signal ? { signal: options.signal } : {}) },
        );
        // クラスタごとに独立して回すため、収束（候補なし）時も次のクラスタは試す。
        // 新しい候補が無くても、既存の洞察への補強の申し出があれば処理する
        if (result.atoms.length === 0 && (result.reinforcements?.length ?? 0) === 0) continue;
        // 既存 Atom との embedding 類似度で「新規」と「重複」に分割（embedding 未設定なら全て新規扱い）。
        // 重複候補は捨てずに一致先 Atom への支持追加（reinforcement）に回す。
        // ゴミ箱/アーカイブ済み Atom は除外（不可視 Atom への吸収防止。自動経路と同じ理由）。
        const hiddenWikiIds = new Set(
          (fm.rawNoteIndex?.notes ?? [])
            .filter((n) => n.deletedAt || n.archivedAt)
            .map((n) => n.noteId),
        );
        const existingAtomDocIds = new Set(
          [...fm.wikiMetas.entries()]
            .filter(([id, m]) => m.kind === "atom" && !hiddenWikiIds.has(id))
            .map(([id]) => id),
        );
        const discoveryResult = await applyAtomDiscoveryResults({
          atoms: result.atoms,
          reinforcements: result.reinforcements,
          concepts: slice,
          existingAtomDocIds,
          language: getGenerationLanguage(),
          model: result.model ?? null,
          atomLabel,
          loadDoc: fm.loadDoc,
          createWikiFile: fm.handleCreateWikiFile,
          saveWikiFile: fm.handleSaveWikiFile,
        });
        totalCreated += discoveryResult.created;
        totalReinforced += discoveryResult.reinforced;
        totalContradictions += discoveryResult.contradictions;
        // 次イテレーションの dedup に渡す
        existingAtoms.push(...discoveryResult.createdAtoms);
      }
      const coveredFinal = coveragePlan.cumulativeCovered[lastIteration - 1] ?? 0;
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId
            ? {
                ...i,
                status: "success" as const,
                detail: undefined,
                result:
                  `${totalCreated} ${atomLabel}`
                  + (totalReinforced > 0 ? ` / ${tStatic("ingest.reinforced", { count: String(totalReinforced) })}` : "")
                  + (totalContradictions > 0 ? ` / ${tStatic("ingest.contradictions", { count: String(totalContradictions) })}` : "")
                  + ` (${tStatic("ingest.atomizeCoverage", { covered: String(coveredFinal), total: String(coveragePlan.totalCount) })})`,
              }
            : i
        ),
      }));
      return { ok: true, created: totalCreated, iterations: lastIteration, reinforced: totalReinforced, contradictions: totalContradictions, covered: coveredFinal, total: coveragePlan.totalCount };
    } catch (err) {
      // 中断・エラーでも「どこまで視野に入れたか」は実測値として返す（作成済み分は残る）
      const coveredSoFar = coveragePlan.cumulativeCovered[lastIteration - 1] ?? 0;
      if (isAbortError(err) || options?.signal?.aborted) {
        // ユーザーの中断。ここまでに作成した Atom は残し、失敗扱いにしない。
        setIngestToast((prev) => ({
          items: (prev?.items ?? []).map((i) =>
            i.id === toastId ? { ...i, status: "aborted" as const, detail: undefined, result: tStatic("ingest.aborted") } : i
          ),
        }));
        return { ok: false, created: totalCreated, iterations: lastIteration, reinforced: totalReinforced, contradictions: totalContradictions, covered: coveredSoFar, total: coveragePlan.totalCount, aborted: true };
      }
      console.error("Atomize discovery failed:", err);
      setIngestToast((prev) => ({
        items: (prev?.items ?? []).map((i) =>
          i.id === toastId ? { ...i, status: "error" as const, detail: undefined, result: localizeAiError(err) } : i
        ),
      }));
      return { ok: false, created: totalCreated, iterations: lastIteration, reinforced: totalReinforced, contradictions: totalContradictions, covered: coveredSoFar, total: coveragePlan.totalCount, error: localizeAiError(err) };
    }
  }, [fm, buildAtomizeClaimCandidates]);

  // Settings → Maintenance タブから呼ばれる Wiki サマリー
  // ⚠️ 早期 return より前に置くこと（Rules of Hooks）
  const wikiSummariesForSettings = useMemo(() => {
    return visibleWikiFiles.map((wf) => {
      const meta = fm.wikiMetas.get(wf.id);
      const cached = fm.getCachedDoc(`wiki:${wf.id}`);
      return {
        id: wf.id,
        title: cached?.title ?? wf.name ?? wf.id,
        kind: (meta?.kind ?? "claim") as WikiKind,
        model: meta?.model,
        topicType: meta?.topicType,
      };
    });
  }, [visibleWikiFiles, fm.wikiMetas, fm.getCachedDoc]);

  // 人がバナーで種類を直す。本文は触らず wikiMeta.topicType だけ変える（null は未分類に戻す）。
  // 土台は最後に保存した文書（キャッシュ。無ければ保存先から読む）。開いている文書の写し
  // （fm.activeDoc）は、ナレッジでは wikiMeta しか保存に追従しないので、土台にすると開いたあとに
  // 保存した本文が開いた時点へ戻る（features/wiki/topic-type-change.ts）。ほかの保存の最中なら
  // 待ってやり直し、最後まで書けなければ知らせる（選択は activeDoc の値に戻って見える）
  const changeWikiTopicType = useCallback(
    async (wikiId: string, type: TopicType | null) => {
      const outcome = await saveTopicTypeChange(wikiId, type, {
        loadLatestDoc: async (key) => {
          // サイドピークで同じページを編集した直後なら、書き終わるのを待ってから読む
          // （handleOpenWikiFile と同じ。ピークの保存は handleSaveWikiFile の順番待ちを通らない）
          await flushPeekSaves(key);
          return loadNoteDocByFullKey(key, fm.getCachedDoc);
        },
        saveWikiFile: (id, doc) => fm.handleSaveWikiFile(id, doc, { activityType: "human_edit" }),
      }).catch((err) => {
        console.error("トピックの種類の保存に失敗:", err);
        return "failed" as const;
      });
      if (outcome === "saved") return;
      setIngestToast((prev) => ({
        items: [
          ...(prev?.items ?? []),
          {
            id: `topic-type-failed:${crypto.randomUUID()}`,
            status: "error" as const,
            noteTitle: fm.wikiMetas.get(wikiId)?.title ?? wikiId,
            result: tStatic("maintenance.saveFailed"),
            excludeFromCount: true,
          },
        ],
      }));
    },
    [fm.getCachedDoc, fm.handleSaveWikiFile, fm.wikiMetas],
  );

  // 未分類のトピックに種類を付ける（手入れ → 足りないところを補う）。タイトルと定義の 1 文だけを
  // 50 件ずつ渡し、返った種類を wikiMeta.topicType に書いて保存する。本文は触らない。
  const assignTopicTypesForUpkeep = useCallback(async (onProgress: (done: number, total: number) => void, signal: AbortSignal) => {
    const targets = fm.wikiFiles
      .filter((wf) => fm.wikiMetas.get(wf.id)?.kind === "topic" && !fm.wikiMetas.get(wf.id)?.topicType)
      .map((wf) => {
        const doc = fm.getCachedDoc(`wiki:${wf.id}`);
        const oneLiner = doc ? extractTopicOneLiner(doc) : "";
        return { id: wf.id, title: fm.wikiMetas.get(wf.id)?.title ?? wf.id, ...(oneLiner ? { oneLiner } : {}) };
      });
    if (targets.length === 0) return { assigned: 0, total: 0, calls: 0 };
    const { types, failureError, calls } = await assignTopicTypes(targets, getStandardModelName() || undefined, signal, onProgress);
    let assigned = 0;
    for (const [id, type] of Object.entries(types)) {
      const doc = fm.getCachedDoc(`wiki:${id}`) ?? await fm.loadDoc(`wiki:${id}`);
      if (!doc?.wikiMeta || doc.wikiMeta.kind !== "topic" || doc.wikiMeta.topicType) continue;
      await fm.handleSaveWikiFile(id, { ...doc, wikiMeta: { ...doc.wikiMeta, topicType: type } }, { activityType: "wiki_cross_update" });
      assigned++;
    }
    wikiLog.append("cross-update", Object.keys(types), `Assigned topic types to ${assigned} topic(s)`).catch(() => {});
    return { assigned, total: targets.length, calls, ...(failureError !== undefined ? { failureReason: localizeAiError(failureError) } : {}) };
  }, [fm]);

  // 一括再生成のモデルの選択肢（手入れ画面を開いたときに読む。設定の AI タブと同じ出どころ）
  const [upkeepModels, setUpkeepModels] = useState<{ options: { value: string; label: string }[]; defaultModel: string }>({ options: [], defaultModel: "" });
  useEffect(() => {
    if (activeWikiView !== "lint" || !standardUiEnabled) return;
    let cancelled = false;
    void (async () => {
      let names: string[] = [];
      let serverDefault = "";
      if (isTauri()) {
        try {
          const { fetchModels } = await import("./features/ai-assistant/api");
          const res = await fetchModels();
          names = res.models.map((m) => m.name);
          serverDefault = res.default;
        } catch { /* 読めなければ選択肢なし（既定のモデルで動く） */ }
      } else {
        names = getLLMModels().map((m) => m.name);
        serverDefault = names[0] ?? "";
      }
      if (cancelled) return;
      setUpkeepModels({
        options: names.map((n) => ({ value: n, label: n })),
        defaultModel: getSelectedModel() || serverDefault,
      });
    })();
    return () => { cancelled = true; };
  }, [activeWikiView, standardUiEnabled]);

  // 手入れの一括処理（もとは設定の「ナレッジ管理」）。手入れ画面を離れても止めずに続け、
  // 進み具合と結果を取り込みのトーストに 1 行で出す。トーストの「停止」でも止まる
  const upkeepToastSink = useMemo(() => ({
    upsert: (item: IngestToastItem) => {
      setIngestToast((prev) => {
        const items = prev?.items ?? [];
        return items.some((i) => i.id === item.id)
          ? { items: items.map((i) => (i.id === item.id ? { ...i, ...item } : i)) }
          : { items: [...items, item] };
      });
    },
    registerAbort: (controller: AbortController) => {
      ingestAbortRef.current.add(controller);
      return () => { ingestAbortRef.current.delete(controller); };
    },
  }), [setIngestToast]);
  const untypedTopicCount = useMemo(
    () => wikiSummariesForSettings.filter((w) => w.kind === "topic" && !w.topicType).length,
    [wikiSummariesForSettings],
  );
  const claimPageCount = useMemo(
    () => wikiSummariesForSettings.filter((w) => w.kind === "claim").length,
    [wikiSummariesForSettings],
  );
  const regenerateForUpkeep = useCallback(
    (wikiId: string, options?: { model?: string; signal?: AbortSignal }) =>
      regenerateWikiById(wikiId, { model: options?.model, signal: options?.signal, openAfter: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [regenerateWikiById],
  );
  const upkeepJobs = useUpkeepJobs({
    active: activeWikiView === "lint",
    toast: upkeepToastSink,
    sourceTopics: standardUiEnabled ? sourceTopicBackfill : undefined,
    linkClaims: standardUiEnabled && !hiddenKinds.has("claim") ? claimTopicLinkBackfill : undefined,
    topicTypes: standardUiEnabled ? { untypedCount: untypedTopicCount, run: assignTopicTypesForUpkeep } : undefined,
    // 知見(claims) が OFF のときは洞察も作れないため出さない（知見前提の操作は洞察 OFF 時の扱いを流用）
    insights: standardUiEnabled && preciseUiEnabled && featureFlags.claims !== false
      ? { claimCount: claimPageCount, plan: planAtomizeDiscovery, run: runAtomizeDiscovery }
      : undefined,
    regenerate: standardUiEnabled
      ? {
          summaries: wikiSummariesForSettings,
          run: regenerateForUpkeep,
          estimateCalls: estimateRegenerateCalls,
          models: upkeepModels.options,
          defaultModel: upkeepModels.defaultModel,
          resolveDefaultModel: () => getSelectedModel() || upkeepModels.defaultModel,
        }
      : undefined,
  });

  // 認証読み込み中
  if (authLoading) {
    return (
      <div className="flex items-center justify-center h-dvh bg-background">
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      </div>
    );
  }

  // ローカルストレージは init() 完了後に signedIn=true になるため通常ここは通らない。
  // ここに落ちるのは init が最後まで失敗したとき（起動時の IPC 競合による宙吊り、
  // macOS の書類フォルダ拒否、保存先の消失。use-storage.ts の classifyInitFailure）。
  //
  // 以前は "読み込み中..." と出すだけで回復手段が無く、アプリを閉じて開き直す
  // しかなかった。実際 v0.45.1 では、スプラッシュが非表示の main を 20 秒抱え
  // 込んだせいでリトライが全部そこで空振りし、この画面で止まる報告が出ている。
  // 窓を作り直せば通ることがほとんどなので、その場で再読み込みできるようにする。
  if (!authenticated) {
    return <StartupInitFailureScreen failure={initFailure} />;
  }

  // 左ナビのチャット（タブ・行）を出すか。AI 未登録の最初の状態では出さない（送っても答えられない）。
  // ナレッジのタブと同じ考え方で、デスクトップ版の起動確認中（null）は場所を確保して出しておき、
  // 既存の会話が残っている人（モデルを消しただけ）には読み返せるよう出し続ける。
  // 見本モード（?demo=）はナレッジと同じく出したままにする
  const chatEntryAvailable =
    isDemoMode() ||
    (aiAvailable === null && isTauri()) ||
    aiUiEnabled ||
    standaloneChatSummaries.length > 0;

  const sidebarProps = {
    activeFileId: fm.activeFileId,
    // ヘッダーの検索ボタン。⌘K と同じコマンドパレット（Composer）を開く。
    // モバイルの Sheet からも使うので、開いたらサイドバーは閉じる
    onOpenSearch: () => { openComposerFromEditor(); setSidebarOpen(false); },
    // ヘッダーの「戻る」導線。ノート A →（ピーク等経由で）ノート B / 素材へ飛んだあと A へ戻る。
    onBack: router.back,
    canGoBack: router.canGoBack,
    onSelect: (fileId: string) => { navigateToNote(fileId); setSidebarOpen(false); },
    // 新規ノートはまだ ID が無いので URL は home。保存で ID が付いた時点で
    // 下の useEffect が URL を差し替える。ここで home を積んでおくことで
    // 「新規ノートを開いた直後に戻る」が直前のノートへ帰る。
    onNewNote: () => { closeAllViews(); fm.handleNewNote(); setSidebarOpen(false); router.navigate({ view: "home" }); },
    onOpenIntake: () => { intake.openIntake(); setSidebarOpen(false); },
    // 音声ノート: 録音は始めず、新規ノート（「音声ノート YYYY-MM-DD HH:MM」）の先頭に「録音を始める」ブロックを置く
    onNewVoiceNote: () => {
      setSidebarOpen(false);
      void createMeetingNote();
    },
    onNewNoteFromTemplate: () => { setNewNoteTemplatePickerOpen(true); setSidebarOpen(false); },
    onNewMemo: () => { openQuickMemo(); setSidebarOpen(false); },
    // 左ナビの ↻ は「いま見えている一覧」をまとめて読み直す。ノート一覧だけだと、
    // 共有ライブラリや素材の画面を開いたまま押しても変わらず、画面を移って戻るまで反映されない
    onRefresh: async () => {
      await Promise.all([
        fm.refreshFiles(),
        fm.refreshMediaIndex(),
        getSharedLibraryRoot() ? refreshSharedLibrary() : undefined,
      ]);
    },
    onShowReleaseNotes: () => setShowReleaseNotes(true),
    onShowSettings: () => { setShowSettings(true); setSidebarOpen(false); },
    onAskHowTo: () => { handleAskHowTo(); setSidebarOpen(false); },
    agentConfigured,
    recentNotes: fm.recentNotes,
    onShowNoteList: showNoteList,
    noteListActive: fm.showNoteList,
    selectedFolder,
    onSelectFolder: (path: string, contextValues: string[]) => {
      closeAllViews();
      fm.setShowNoteList(true);
      setSidebarOpen(false);
      router.navigate({ view: "notes" });
      setSelectedFolder(path);
      setFolderContextFilter(contextValues);
    },
    onSelectUnfiledFolder: () => {
      closeAllViews();
      fm.setShowNoteList(true);
      setSidebarOpen(false);
      router.navigate({ view: "notes" });
      setSelectedFolder(UNFILED_PATH);
      setFolderContextFilter([UNFILED_PATH]);
    },
    emptyFolders,
    onCreateFolder: (path: string) => {
      // appdata に永続化し、反映後の一覧でツリーを更新する（作成直後から見える）
      void addFolderDefinition(path).then(setEmptyFolders);
    },
    onFolderContextMenu: (
      folder: { path: string; name: string; noteCount: number },
      position: { top: number; left: number },
    ) => setFolderMenu({ ...folder, position }),
    onRenameFolder: (from: string, to: string) => void renameFolderEverywhere(from, to),
    onDropNotesToFolder: (folderPath: string, noteIds: string[], copy: boolean) => {
      // 移動（既定）は「今開いていたフォルダから出て、落とし先に入る」。
      // すべてのノート・未分類から動かしたときは出る場所が無いので入るだけになる。
      // 結果は一覧のフォルダ列のチップに即座に出る（フォルダを開いていれば行が消える）
      // ので、別途トーストは出さない。
      void (async () => {
        for (const noteId of noteIds) {
          const entry = fm.noteIndex?.notes.find((n) => n.noteId === noteId);
          const next = computeFolderDrop(
            entry?.noteContexts,
            folderPath,
            selectedFolder,
            copy ? "copy" : "move",
          );
          if (next === null) continue;
          await fm.updateNoteContexts(noteId, next ?? []);
        }
      })();
    },
    onShowProcessGallery: () => { closeAllViews(); fm.setShowProcessGallery(true); setSidebarOpen(false); },
    processGalleryActive: fm.showProcessGallery,
    processCount: processNoteCount,
    mediaIndex: fm.mediaIndex,
    onShowAssetGallery: (type: import("./features/asset-browser").MediaType) => { closeAllViews(); fm.setActiveAssetType(type); setSidebarOpen(false); router.navigate({ view: "assets", mediaType: type }); },
    noteIndex: fm.noteIndex,
    onShowGlobalGraph: showGlobalGraphView,
    globalGraphActive: showGlobalGraph,
    onShowLabelGallery: (label: string) => { closeAllViews(); fm.setActiveLabel(label); setSidebarOpen(false); router.navigate({ view: "labels", label }); },
    activeAssetType: fm.activeAssetType,
    activeLabel: fm.activeLabel,
    filesLoading: fm.filesLoading,
    memoCount: capture.captureIndex?.captures.length ?? 0,
    onShowMemos: () => { closeAllViews(); setMemoConnectionsView(false); setShowMemos(true); setSidebarOpen(false); router.navigate({ view: "memos" }); },
    memosActive: showMemos && !memoConnectionsView,
    memoConnectionCount,
    onShowMemoConnections: () => { closeAllViews(); setMemoConnectionsView(true); setShowMemos(true); setSidebarOpen(false); router.navigate({ view: "memos" }); },
    memoConnectionsActive: showMemos && memoConnectionsView,
    onShowRecords: () => { closeAllViews(); setRecordsQuery(""); setShowRecords(true); setSidebarOpen(false); router.navigate({ view: "records" }); },
    recordsActive: showRecords,
    // モバイル（受信箱）: **未処理**件数。取り込み済み素材の数ではない。
    // 受信箱は Tauri 専用（web では FS を覗けず何も表示できない）— web では
    // onShowMobile を渡さない＝サイドバーの「モバイル」見出し自体が出ない。
    mobileCount: inboxPendingCount,
    intakePendingCount:
      materialOffers.offers.length +
      chartOffers.offers.length +
      instrumentRuns.groups.reduce((n, g) => n + g.runs.length, 0),
    onShowMobile: isTauri()
      ? () => { closeAllViews(); setShowMobile(true); setSidebarOpen(false); router.navigate({ view: "mobile" }); }
      : undefined,
    mobileActive: showMobile,
    wikiCounts: (() => {
      // fm.wikiFiles は trash / archive を除外済み。wikiMetas には全 wiki が残っているため、
      // 表示用カウントは wikiFiles をベースに数える必要がある。
      let summary = 0;
      let claim = 0;
      let atom = 0;
      let synthesis = 0;
      let topic = 0;
      let answer = 0;
      for (const wf of fm.wikiFiles) {
        const meta = fm.wikiMetas.get(wf.id);
        if (!meta) continue;
        if (meta.kind === "summary") summary++;
        else if (meta.kind === "claim") claim++;
        else if (meta.kind === "atom") atom++;
        else if (meta.kind === "synthesis") synthesis++;
        else if (meta.kind === "topic") topic++;
        else if (meta.kind === "answer") answer++;
      }
      return { summary, claim, atom, synthesis, topic, answer };
    })(),
    // 点検の「見てほしいことがある」印。0 件 or 既に開いていれば undefined（何も出さない）。
    wikiLintBadge: shouldShowLintBadge(lintBadgeState.summary, lintBadgeState.lastOpenedAt)
      ? { count: lintBadgeState.summary!.needsAttentionCount, hasError: lintBadgeState.summary!.hasError }
      : undefined,
    // Atom（洞察）レイヤは default 昇格済み（design revision 2026-05-27）。
    // 表示可否は features.insights（設定の「洞察を使う」）が握る。
    // synthesis（発想）レイヤはサイドバーから完全に外したので prop 自体を渡さない。
    showAtomLayer: !hiddenKinds.has("atom"),
    // 知見（Claims）が設定で有効かどうか。OFF なら既存ページがあっても行を出さない（2026-12-17 決定）。
    claimsEnabled: !hiddenKinds.has("claim"),
    onShowWikiList: (kind: WikiKind) => { closeAllViews(); fm.setActiveWikiKind(kind); setSidebarOpen(false); router.navigate({ view: "wiki-list", kind }); },
    activeWikiKind: fm.activeWikiKind,
    // null（判定中）のまま渡す。false に潰すと、デスクトップ版の起動直後に
    // 「バックエンド無し = web 版」と同じ案内（デスクトップ版を入手）が数秒出る。
    // 見本モード（?demo=）はバックエンドが無くても束のナレッジを眺めるのが目的なので、
    // 「デスクトップ版を入手」の案内に置き換えず、ナレッジの一覧を出す（AI の操作は
    // agentConfigured が false のままなので出ない）。
    aiAvailable: isDemoMode() ? true : aiAvailable,
    onShowWikiLog: () => { closeAllViews(); setActiveWikiView("log"); setSidebarOpen(false); router.navigate({ view: "wiki-log" }); },
    onShowWikiLint: () => {
      closeAllViews();
      setLintInitialTab("check");
      setLintViewKey((k) => k + 1);
      setActiveWikiView("lint");
      setSidebarOpen(false);
      router.navigate({ view: "wiki-lint" });
      // 点検画面を開いたので印を消す（次に新しい点検が見つければ、また立つ）
      const openedAt = new Date().toISOString();
      markLintOpened(openedAt);
      setLintBadgeState((prev) => ({ ...prev, lastOpenedAt: openedAt }));
    },
    activeWikiView,
    skillCount: fm.skillMetas.size,
    onShowSkillList: () => { closeAllViews(); setShowSkillList(true); setSidebarOpen(false); },
    skillActive: showSkillList,
    onShowTemplateList: () => { closeAllViews(); setShowTemplateList(true); setSidebarOpen(false); },
    templateActive: showTemplateList,
    onShowCustomBlockShelf: () => { closeAllViews(); setShowCustomBlockShelf(true); setSidebarOpen(false); },
    customBlockShelfActive: showCustomBlockShelf,
    customBlockCount: customBlockShelfCount,
    onShowChatList: chatEntryAvailable
      ? () => { closeAllViews(); setShowChatList(true); setSidebarOpen(false); router.navigate({ view: "chats" }); }
      : undefined,
    chatActive: showChatList,
    // チャット画面のあいだ、タブの中身の代わりに会話一覧を出す（会話の欄とグラフの幅を空ける）。
    // モバイルの Sheet では出さない（狭い画面は会話画面の中の一覧を使う）
    chatNav: isDesktop && chatEntryAvailable ? (
      <StandaloneChatNav
        chats={standaloneChatSummaries}
        activeChatId={activeStandaloneChatId}
        onSelect={handleOpenStandaloneChatFromNav}
        onNew={handleNewStandaloneChatFromNav}
        onDelete={handleDeleteStandaloneChat}
        onRename={(id, title) => void handleRenameStandaloneChat(id, title)}
      />
    ) : undefined,
    chatCount: standaloneChatSummaries.length,
    onShowTrash: () => {
      closeAllViews();
      setShowTrash(true);
      setSidebarOpen(false);
    },
    trashActive: showTrash,
    trashCount: fm.trashedNotes.length + fm.archivedNotes.length,
    onShowSharedLibrary: getSharedRoot()
      ? (tab?: SharedLibraryNavTab, scope?: string | null, folder?: string | null) => {
          closeAllViews();
          // 共有先・中のフォルダの絞り込み（省いたものは変えない）
          if (scope !== undefined || folder !== undefined) {
            setSharedLibraryScopeRequest((prev) => ({
              root: scope !== undefined ? scope : (sharedLibraryNav?.scope ?? null),
              ...(folder !== undefined ? { folder } : {}),
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }
          // 左ナビのタブごとの行から開くときは、その種類のタブを開く（引数無しは今まで通り変えない）
          if (tab) setSharedLibraryTabRequest((prev) => ({ tab, nonce: (prev?.nonce ?? 0) + 1 }));
          setShowSharedLibrary(true);
          setSidebarOpen(false);
          router.navigate({ view: "shared-library" });
        }
      : undefined,
    // 全画面（SharedNoteView）も Library 配下の画面なので「共有」を点灯させ続ける
    sharedLibraryActive: showSharedLibrary || sharedEntryViewId !== null,
    sharedLibraryNav: sharedLibraryNav ?? undefined,
  };

  // 一覧ビュー用サイドピーク（NoteEditorInner 外で表示）。
  // inline=true は親の flex 行に並べる（全体グラフの来歴パネルの隣）。floating は並べず重ねる見た目。
  // 既存の場所（画面下）は inline=false / floating=false で、従来と同じ fixed 表示
  const renderListSidePeek = (opts: { inline: boolean; floating: boolean }) => {
    if (!listSidePeekNoteId) return null;
    return (
      <AiAssistantProvider aiAvailable={false}>
        <ListSidePeekBoundary onClose={() => openListPeek(null)}>
          <SidePeek
            // ノート切替で丸ごと作り直す（前ノートの本文で上書きするデータ破壊を防ぐ）
            key={listSidePeekNoteId}
            noteId={listSidePeekNoteId}
            inline={opts.inline}
            floating={opts.floating}
            cachedDoc={fm.getCachedDoc?.(listSidePeekNoteId) ?? undefined}
            getCachedDoc={fm.getCachedDoc}
            onSaved={handleListPeekSaved}
            renderWikiContext={renderPeekWikiContext}
            onOpenMaterialPeek={(entry, focus) => {
              // ピーク内の素材リンク（URL/@素材）→ 素材サイドピークへ切り替える
              setListSidePeekNoteId(null);
              dropPeekFromUrl();
              setListMaterialPeekFocus(focus ? { fileId: entry.fileId, focus } : null);
              setListMaterialPeekEntry(entry);
            }}
            onOpenMemoSource={handleOpenMemoSource}
            onRecordMemoUsage={capture.handleRecordUsage}
            archived={(() => {
              const rawId = listSidePeekNoteId.replace(/^(wiki|skill):/, "");
              return fm.archivedIdSet.has(rawId);
            })()}
            onRestoreFromArchive={(() => {
              const rawId = listSidePeekNoteId.replace(/^(wiki|skill):/, "");
              return fm.archivedIdSet.has(rawId)
                ? () => fm.handleRestoreFromArchive(rawId)
                : undefined;
            })()}
            trashed={(() => {
              const rawId = listSidePeekNoteId.replace(/^(wiki|skill):/, "");
              return fm.trashedIdSet.has(rawId);
            })()}
            onRestoreFromTrash={(() => {
              const rawId = listSidePeekNoteId.replace(/^(wiki|skill):/, "");
              return fm.trashedIdSet.has(rawId)
                ? () => fm.handleRestore(rawId)
                : undefined;
            })()}
            {...peekNoteActions(listSidePeekNoteId)}
            mediaIndex={fm.mediaIndex ?? null}
            captureIndex={capture.captureIndex ?? null}
            uploadFile={fm.handleUploadMedia}
            onAddUrlBookmark={fm.handleAddUrlBookmark}
            noteIndex={fm.noteIndex ?? null}
            onCreateLinkedNote={fm.handleCreateLinkedNote}
            files={fm.files}
            onRefreshFiles={fm.refreshFiles}
            onOpenNoteInPeek={(peekId) => openListPeek(peekId)}
            onClose={() => openListPeek(null)}
            onNavigate={(noteId, savedDoc) => {
              // 上位のリスト／オーバーレイビュー（スキル一覧・知見一覧・ゴミ箱など）は
              // navigateToNote が全て畳む。1 つでも残すと activeFileId が変わっても
              // そのビューが優先表示され、「最大化したのに別の一覧が出る」バグになる
              // （例: スキル一覧を開いた後にノートを最大化するとスキル一覧が残る）。
              navigateToNote(noteId, savedDoc);
            }}
            onNoteContextsChange={(id, doc) => fm.reindexNoteFromDoc(id, doc)}
            wikiEntries={appKnowledgeMap.get(listSidePeekNoteId) ?? []}
            onAddToKnowledge={
              standardUiEnabled && !listSidePeekNoteId.startsWith("wiki:")
                ? () => {
                    // 一覧→ピークのフローでは fm.cachedDocs に doc が乗っていないことが
                    // ある（SidePeek が独自にロードするため）ので、未キャッシュ時は
                    // storage provider から直接ロードしてから ingest する。
                    const cached = fm.getCachedDoc?.(listSidePeekNoteId);
                    if (cached && cached.source !== "ai") {
                      enqueueIngest(listSidePeekNoteId, cached.title, cached);
                      return;
                    }
                    void getActiveProvider()
                      .loadFile(listSidePeekNoteId)
                      .then((doc) => {
                        if (doc.source === "ai") return;
                        enqueueIngest(listSidePeekNoteId, doc.title, doc);
                      })
                      .catch((err) => {
                        console.error("[SidePeek] Add to Knowledge load failed:", err);
                      });
                  }
                : undefined
            }
          />
        </ListSidePeekBoundary>
      </AiAssistantProvider>
    );
  };

  // 全体グラフ（俯瞰・デスクトップ）の来歴パネルとピークの横並び。
  // 条件を満たすとき、一覧ピークは画面下ではなく GlobalGraphView の peek 枠に描く（二重描画しない）
  const graphLineageEnabled = showGlobalGraph && isDesktop;
  const graphLineageSideBySide = graphLineageEnabled && graphSelectedId !== null;
  const handleGraphOpenMedia = (fileId: string) => {
    // 素材ノードクリック → グラフを離れず素材サイドピークでプレビュー
    //（ノートノードと同じ方針。Full view はピーク内の Maximize から）。
    const target = fm.mediaIndex?.media.find((m) => m.fileId === fileId);
    if (!target) return;
    setListSidePeekNoteId(null);
    dropPeekFromUrl();
    setListMaterialPeekEntry(target);
  };
  const handleGraphOpenUrl = (url: string) => {
    // URL ソースノードクリック → 素材サイドピーク（URL リーダー）でプレビュー。
    // 未登録 URL も本文内リンクと同じくアドホック entry でリーダー表示する。
    setListSidePeekNoteId(null);
    dropPeekFromUrl();
    setListMaterialPeekEntry(buildUrlPeekEntry(url, fm.mediaIndex ?? null));
  };

  return (
    <div className="flex flex-col h-dvh font-sans antialiased bg-background text-foreground">
      <UpdateBanner />
      <BackendDownBanner />
      <MissingApiKeyBanner />
      {/* モバイルヘッダー（メモ画面では非表示 — 記録特化体験） */}
      {(isDesktop || fm.activeFileId) && (
        <MobileHeader onMenuToggle={() => setSidebarOpen(true)} />
      )}
      {/* モバイル: Sheet ドロワー（メモ画面では非表示） */}
      {!isDesktop && fm.activeFileId && (
        <Sheet open={sidebarOpen} onClose={() => setSidebarOpen(false)} side="left">
          <FileSidebar {...sidebarProps} />
        </Sheet>
      )}
      <div className="flex flex-1 min-h-0">
      {/* デスクトップ: 通常のサイドバー（集中モード時は細いレールに退避） */}
      {isDesktop && (
        desktopSidebarCollapsed ? (
          <div className="w-9 shrink-0 border-r border-sidebar-border bg-sidebar-background flex flex-col items-center py-3">
            <button
              onClick={() => setDesktopSidebarCollapsed(false)}
              aria-label={t("tooltip.sidebarExpand")}
              data-tooltip={t("tooltip.sidebarExpand")}
              data-tooltip-usage={t("tooltip.sidebarShortcut", sidebarToggleShortcutParams())}
              className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded hover:bg-sidebar-accent"
            >
              <PanelLeftOpen size={16} />
            </button>
            <MeetingRecorderSidebar variant="rail" />
            <VoiceWritingSidebar variant="rail" />
          </div>
        ) : (
          <FileSidebar
            {...sidebarProps}
            onCollapse={() => setDesktopSidebarCollapsed(true)}
            widthStyle={leftSidebarResize.widthStyle}
            resizeHandle={
              <ResizeHandle
                edge="right"
                handleProps={leftSidebarResize.handleProps}
                isResizing={leftSidebarResize.isResizing}
                label={t("sidePeek.resizeHandle")}
              />
            }
          />
        )
      )}
      <main className="flex-1 overflow-hidden flex flex-col relative">
        {showGlobalGraph ? (
          <GlobalGraphView
            data={globalGraphData}
            insightsEnabled={!hiddenKinds.has("atom")}
            topicTypeById={fm.wikiMetas}
            usageWeights={graphUsageWeights}
            onSelectNote={(noteId) => {
              // ノード単クリック → 共有 SidePeek で中身プレビュー（本開きは SidePeek 内から）。
              // noteId は wiki ノードに `wiki:` prefix 付き（SidePeek の規約に合わせる）。
              setListMaterialPeekEntry(null);
              openListPeek(noteId);
            }}
            onOpenMemo={handleOpenMemoSource}
            onOpenMedia={handleGraphOpenMedia}
            onOpenUrl={handleGraphOpenUrl}
            {...(graphLineageEnabled
              ? {
                  selectedNodeId: graphSelectedId,
                  onSelectNode: (id: string) => {
                    setGraphSelectedId(id);
                    fm.ensureLineageSources(!graphSourcesFreshRef.current);
                    graphSourcesFreshRef.current = true;
                  },
                  onOpenNodeDirect: (id: string, info: { isWiki: boolean }) => {
                    setGraphSelectedId(id);
                    fm.ensureLineageSources(!graphSourcesFreshRef.current);
                    graphSourcesFreshRef.current = true;
                    setListMaterialPeekEntry(null);
                    openListPeek(info.isWiki ? `wiki:${id}` : id);
                  },
                  sidePanel: graphSelectedId ? (
                    <GraphLineageSidePanel
                      selectedId={graphSelectedId}
                      sources={fm.lineageSources}
                      onOpenNote={(navId) => {
                        setListMaterialPeekEntry(null);
                        openListPeek(navId);
                      }}
                      onOpenMedia={handleGraphOpenMedia}
                      onOpenUrl={handleGraphOpenUrl}
                      onOpenMemo={handleOpenMemoSource}
                      onClose={() => {
                        setGraphSelectedId(null);
                        openListPeek(null);
                      }}
                    />
                  ) : null,
                  peek: ({ floating }: { floating: boolean }) =>
                    listSidePeekNoteId ? renderListSidePeek({ inline: true, floating }) : null,
                }
              : {})}
            onClose={() => setShowGlobalGraph(false)}
          />
        ) : fm.activeAssetType ? (
          <AssetGalleryView
            mediaIndex={fm.mediaIndex}
            mediaType={fm.activeAssetType}
            aiAvailable={aiUiEnabled}
            focusFileId={focusedMaterial?.fileId}
            focusFullMode={focusedMaterial?.fullMode}
            focusFromNote={focusedMaterial?.fromNote}
            onExitFullToNote={() => {
              // ノートから開いた全画面を閉じる → ノートを見ていた履歴まで戻る（ブラウザの戻ると同じ）。
              // 全画面の最中に素材の切り替えやノートのピークで履歴が積まれていても、まとめて戻る。
              // 戻れないときは false を返し、従来どおり素材の一覧に戻す
              const steps = stepsBackToNote(router.getSeq(), noteSeqBeforeFullRef.current);
              if (steps <= 0) return false;
              noteSeqBeforeFullRef.current = null;
              setAssetSidePeekNoteId(null);
              router.backBy(steps);
              return true;
            }}
            onFocusConsumed={() => setFocusedMaterial(null)}
            backToListSeq={assetViewResetSeq}
            onBack={() => {
              // 「← 戻る」はブラウザの戻ると同じ。表示だけ畳んで URL（#assets/...）を残すと、
              // ノートが見えているのに URL は素材のままで、次の戻るが空振りになる
              setAssetSidePeekNoteId(null);
              const action = resolveAssetBackAction({
                currentSeq: router.getSeq(),
                entrySeq: assetViewEntrySeqRef.current,
                activeFileId: fm.activeFileId,
              });
              if (action.kind === "history") {
                // 素材画面に入る前まで戻る（一覧の上でピークを開閉して履歴が積まれていても 1 回で抜ける）
                router.backBy(action.steps);
                return;
              }
              fm.setActiveAssetType(null);
              router.replace(action.route);
            }}
            noteTitleOf={noteTitleOf}
            onOpenNoteInSidePeek={(noteId) => {
              // 利用ノードクリック等：アセット画面を離れず、右に SidePeek で開く。
              // wiki: プレフィックスは剥がさず保持する。SidePeek は noteId の
              // wiki: 有無で loadWikiFile / loadFile を切り替えるため、剥がすと
              // 要約等の Knowledge ノートが loadFile 経由になり「読み込みに失敗」する。
              // getCachedDoc / appKnowledgeMap も wiki: 付きキーで引く。
              openAssetPeek(noteId);
            }}
            onNavigateNote={(noteId) => {
              // PDF アセットの利用ノートグラフから Wiki ノートをクリックしたケース：
              // MediaUsage.noteId は Wiki の場合 `wiki:{id}` prefix で格納されている。
              // prefix の振り分けとビューの畳みは navigateToNote に任せる。
              navigateToNote(noteId);
            }}
            onDeleteMedia={fm.handleDeleteMedia}
            onArchiveMedia={fm.handleArchiveMedia}
            countSnapshotRefs={fm.countSnapshotRefsForAsset}
            countTemplateRefs={fm.countTemplateRefsForAsset}
            onRenameMedia={handleRenameMediaWithBlockSync}
            onEditMediaContexts={fm.editMediaContexts}
            noteFolders={noteFolderNames}
            noteFolderLookup={noteFolderLookup}
            onFolderMenu={(path, position, opts) => {
              // ギャラリーの絞り込み行から開く改名入口。noteCount はサイドバーの
              // フォルダツリーと同じ集計（folderTreeForNav の totalCount）を使う
              const { leaf } = splitFolderPath(path);
              const node = folderTreeForNav
                .flatMap((n) => [n, ...n.children])
                // 素材側の代表表記と大文字小文字がずれることがあるので、小文字で突き合わせる
                .find((n) => n.path.toLowerCase() === path.toLowerCase());
              setFolderMenu({
                path,
                name: leaf,
                noteCount: node?.totalCount ?? 0,
                position,
                initialMode: opts?.initialMode,
              });
            }}
            renamedFolder={renamedFolderSignal ?? undefined}
            onSharedRefUpdated={fm.handleUpdateMediaSharedRef}
            onBulkShare={
              // ノート一覧の一括共有と同じ条件（デスクトップ + 共有ルート + 名前）
              isTauri() && getSharedRoot() && loadAuthorIdentity()
                ? (fileIds) =>
                    setBulkShareTargets(fileIds.map((id) => ({ id, kind: "media" as const })))
                : undefined
            }
            onAddUrlBookmark={fm.handleAddUrlBookmark}
            onLinkPlaceFiles={fm.handleLinkPlaceFiles}
            onUploadMedia={fm.handleUploadMedia}
            onIntakeFiles={(files, _source, extra) => void intake.run(files, extra)}
            onExtractDocxImages={handleExtractDocxImages}
            onExpandOffice={handleExpandOfficeEntry}
            onExcelToCalcNote={handleExcelToCalcNote}
            resolveKnowledgeWikiId={(entry) => {
              if (entry.type === "url" && entry.url) {
                return appKnowledgeMap.get(`url:${entry.url}`)?.[0]?.noteId;
              }
              if (entry.type === "pdf" && entry.fileId) {
                return appKnowledgeMap.get(`pdf:${entry.fileId}`)?.[0]?.noteId;
              }
              if (entry.type === "document" && entry.fileId) {
                return appKnowledgeMap.get(`document:${entry.fileId}`)?.[0]?.noteId;
              }
              return undefined;
            }}
            onIngestMedia={standardUiEnabled ? ingestMediaEntry : undefined}
            onIngestMediaBulk={standardUiEnabled ? (entries) => void ingestMediaEntries(entries) : undefined}
            onCreateProvNote={procedureUiEnabled ? (entry) => {
              // リンクした素材（置き場のファイル）は Web ページではない。取りに行かない
              if (entry.type === "url" && isPlaceUrl(entry.url)) return;
              // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）
              if (!ensureAgentConfigured()) return;
              // 既にこの書庫で使われているラベルを ingester に渡す。同じモノに
              // 毎回別名が付いてラベルが増えるのを防ぐ（頻出順に上限付きで抜粋）
              const vocabulary = collectLabelVocabulary(fm.noteIndex?.notes);
              // 抽出のあと保存の前に、名前を書庫の名前へ寄せる（表記ゆれ＋同じ概念）。
              // 一括抽出でも名寄せは 1 本ずつ進むので、同じ回の論文どうしの名前も揃う
              const labelInventory = collectLabelInventory(fm.noteIndex?.notes);
              const alignBlocks = async (jobId: string, blocks: ProvIngesterBlock[]) => {
                setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, detail: "Aligning names..." } : i) }));
                return (await alignExtractedBlocks(blocks, labelInventory)).blocks;
              };
              // URL 経路
              if (entry.type === "url" && entry.url) {
                const jobId = `prov-url:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
                const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: entry.name || entry.url };
                setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
                (async () => {
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Fetching & parsing URL..." } : i) }));
                  try {
                    const result = await ingestUrlToProv(entry.url, getGenerationLanguage(), vocabulary);
                    if (!result.blocks || result.blocks.length === 0) {
                      setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: tStatic("ingest.provFailed") } : i) }));
                      return;
                    }
                    const provDoc = buildProvNoteDocument({
                      title: result.title,
                      blocks: await alignBlocks(jobId, result.blocks),
                      sourceUrl: result.sourceUrl,
                      sourceTitle: result.sourceTitle,
                      sourceFetchedAt: result.sourceFetchedAt,
                      model: result.model,
                      tokenUsage: result.tokenUsage,
                    });
                    provDoc.noteContexts = generatedNoteFolders("procedure", entry);
                    // 素材の資料の日付（その資料がいつのものか）を、そこから作った手順ノートへ引き継ぐ
                    if (entry.sourceDate) provDoc.sourceDate = normalizeStoredSourceDate(entry.sourceDate);
                    await fm.handleCreateNoteFromDocument(provDoc);
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: `${result.blocks.length} blocks` } : i) }));
                  } catch (err) {
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
                  }
                })();
                return;
              }
              // PDF 経路（PROV ノート生成）。画像抽出は onExtractPdfPages 側で扱う。
              if (entry.type === "pdf" && entry.fileId) {
                const jobId = `prov-pdf:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
                const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: entry.name || entry.fileId };
                setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
                (async () => {
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Extracting PDF text..." } : i) }));
                  try {
                    const provider = getActiveProvider();
                    const blobUrl = await provider.getMediaBlobUrl(entry.fileId);
                    const blob = await (await fetch(blobUrl)).blob();
                    const result = await ingestPdfToProv(blob, entry.name || "document.pdf", getGenerationLanguage(), vocabulary);
                    if (!result.blocks || result.blocks.length === 0) {
                      setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: tStatic("ingest.provFailed") } : i) }));
                      return;
                    }
                    const provDoc = buildProvNoteDocument({
                      title: result.title,
                      blocks: await alignBlocks(jobId, result.blocks),
                      sourcePdfFileId: entry.fileId,
                      sourceTitle: result.sourceTitle || entry.name,
                      sourceFetchedAt: result.sourceFetchedAt,
                      model: result.model,
                      tokenUsage: result.tokenUsage,
                    });
                    provDoc.noteContexts = generatedNoteFolders("procedure", entry);
                    // 素材の資料の日付（その資料がいつのものか）を、そこから作った手順ノートへ引き継ぐ
                    if (entry.sourceDate) provDoc.sourceDate = normalizeStoredSourceDate(entry.sourceDate);
                    await fm.handleCreateNoteFromDocument(provDoc);
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: `${result.blocks.length} blocks` } : i) }));
                  } catch (err) {
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
                  }
                })();
                return;
              }
              // Word 経路（PROV ノート生成）。mammoth で raw text → サーバーの ingest-pdf 経路へ流す。
              if (entry.type === "document" && entry.fileId
                && entry.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
                const jobId = `prov-doc:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
                const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: entry.name || entry.fileId };
                setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
                (async () => {
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Extracting Word text..." } : i) }));
                  try {
                    const provider = getActiveProvider();
                    const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
                    const blobUrl = await provider.getMediaBlobUrl(fileId);
                    const blob = await (await fetch(blobUrl)).blob();
                    const result = await ingestDocxToProv(blob, entry.name || "document.docx", getGenerationLanguage(), vocabulary);
                    if (!result.blocks || result.blocks.length === 0) {
                      setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: tStatic("ingest.provFailed") } : i) }));
                      return;
                    }
                    const provDoc = buildProvNoteDocument({
                      title: result.title,
                      blocks: await alignBlocks(jobId, result.blocks),
                      sourceDocumentFileId: entry.fileId,
                      sourceTitle: result.sourceTitle || entry.name,
                      sourceFetchedAt: result.sourceFetchedAt,
                      model: result.model,
                      tokenUsage: result.tokenUsage,
                    });
                    provDoc.noteContexts = generatedNoteFolders("procedure", entry);
                    // 素材の資料の日付（その資料がいつのものか）を、そこから作った手順ノートへ引き継ぐ
                    if (entry.sourceDate) provDoc.sourceDate = normalizeStoredSourceDate(entry.sourceDate);
                    await fm.handleCreateNoteFromDocument(provDoc);
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: `${result.blocks.length} blocks` } : i) }));
                  } catch (err) {
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
                  }
                })();
                return;
              }
            } : undefined}
            onTranslatePdf={translateUiEnabled ? (entry) => {
              // リンクした素材（置き場のファイル）は Web ページではない。取りに行かない
              if (entry.type === "url" && isPlaceUrl(entry.url)) return;
              // AI 未設定なら発火させない（トースト + 設定 AI タブ導線はヘルパー側）
              if (!ensureAgentConfigured()) return;
              // 既にこの PDF（PDF を指す URL も）から抽出済みの画像があれば再利用（再実行で重複させない）。
              // ファイル名 "... - p{N} image {M}.png" からページ番号を復元する。
              const existingImages = (fm.mediaIndex?.media ?? [])
                .filter((m) => m.type === "image" && m.derivedFromAssets?.includes(entry.fileId))
                .flatMap((m) => {
                  const pm = m.name.match(/ - p(\d+) image \d+/);
                  if (!pm && entry.type !== "pdf") return []; // Web ページの代表画像は PDF の図ではない
                  return [{ pageNumber: pm ? parseInt(pm[1], 10) : 1, url: m.url, name: m.name }];
                });
              // URL 経路: Reader Mode 本文を「原文構成のまま UI 言語へ全文翻訳」した 1 ノートにする。
              // PDF と違いページ概念が無いので、本文を段落境界でチャンク分割して並列翻訳する。
              if (entry.type === "url" && entry.url) {
                const url = entry.url;
                const jobId = `translate-url:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
                const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: entry.name || url };
                setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
                (async () => {
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Fetching & parsing URL..." } : i) }));
                  try {
                    // 1) Reader 本文を取得（言語判定にも使う。サーバー側でキャッシュ済み）
                    const article = await fetchReaderArticle(url);
                    // 2) 丁寧版: 既に表示言語のページなら無駄な翻訳になるので確認する
                    if (isSameLanguage(article.lang, getLocale())) {
                      const ok = await confirmAction(tStatic("asset.translateSameLangConfirm"));
                      if (!ok) {
                        setIngestToast((prev) => prev ? { items: prev.items.filter((i) => i.id !== jobId) } : prev);
                        return;
                      }
                    }
                    // 3) チャンク分割して並列翻訳 → 1 ノート化
                    const result = await translateUrlToNote(article, getLocale(), url, {
                      existingImages,
                      // 代表画像は取り込み時に一度だけ保存する（本文にリモート URL を残さない）。
                      // 元 URL 素材からの派生として登録し、アセットグラフで辿れるようにする
                      //  —— PDF 経路の抽出図と対称。
                      uploadImage: (file) => fm.handleUploadMedia(file, { derivedFromAssets: [entry.fileId] }),
                      onPhase: (label) => {
                        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: label } : i) }));
                      },
                      onProgress: (done, total) => {
                        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: `Translating ${done}/${total}...` } : i) }));
                      },
                    });
                    // B-persist: Reader が取得した原語原文を永続保存し、翻訳ノートに紐付ける。
                    // これでノート内参照 grounding 時にオフラインでも・URL 内容が変わっても同じ原文を引ける。
                    const textFileId = await persistUrlSourceText(article.textContent);
                    if (textFileId) result.doc.sourceTextFileId = textFileId;
                    result.doc.noteContexts = generatedNoteFolders("translation", entry);
                    const newNoteId = await fm.handleCreateNoteFromDocument(result.doc);
                    // Reader を全画面表示にして、その右に翻訳ノートを SidePeek で開く（読みながら照合）
                    setFocusedMaterial({ fileId: entry.fileId, fullMode: true });
                    openAssetPeek(newNoteId);
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: `${result.pageCount} parts` } : i) }));
                  } catch (err) {
                    setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
                  }
                })();
                return;
              }
              // PDF を「原文構成のまま UI 言語へ全文翻訳」した 1 ノートを生成する。
              // 要約・構造化（Knowledge / PROV）とは別経路。チャンク分割して順次翻訳する。
              if (entry.type !== "pdf" || !entry.fileId) return;
              const jobId = `translate-pdf:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
              const newItem: IngestToastItem = { id: jobId, status: "queued", noteTitle: entry.name || entry.fileId };
              setIngestToast((prev) => ({ items: [...(prev?.items ?? []), newItem] }));
              (async () => {
                setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: "Extracting PDF text..." } : i) }));
                try {
                  const provider = getActiveProvider();
                  const blobUrl = await provider.getMediaBlobUrl(entry.fileId);
                  const blob = await (await fetch(blobUrl)).blob();
                  const result = await translatePdfToNote(
                    blob,
                    entry.name || "document.pdf",
                    getLocale(),
                    entry.fileId,
                    {
                      existingImages,
                      // 初回のみ抽出。抽出図は PDF からの派生として登録（アセットグラフで辿れる）
                      uploadImage: (file) => fm.handleUploadMedia(file, { derivedFromAssets: [entry.fileId!] }),
                      onPhase: (label) => {
                        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: label } : i) }));
                      },
                      onProgress: (done, total) => {
                        setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "generating" as const, detail: `Translating ${done}/${total}...` } : i) }));
                      },
                    },
                  );
                  result.doc.noteContexts = generatedNoteFolders("translation", entry);
                  const newNoteId = await fm.handleCreateNoteFromDocument(result.doc);
                  // PDF を全画面表示にして、その右に翻訳ノートを SidePeek で開く（読みながら照合）。
                  setFocusedMaterial({ fileId: entry.fileId!, fullMode: true });
                  openAssetPeek(newNoteId);
                  const note = `${result.pageCount} pages`
                    + (result.imageCount > 0 ? `, ${result.imageCount} figures` : "")
                    + (result.truncated ? " (truncated)" : "");
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "success" as const, result: note } : i) }));
                } catch (err) {
                  setIngestToast((prev) => ({ items: (prev?.items ?? []).map((i: IngestToastItem) => i.id === jobId ? { ...i, status: "error" as const, result: localizeAiError(err) } : i) }));
                }
              })();
            } : undefined}
            onExtractPdfPages={async (entry, onProgress) => {
              // PDF 内部に埋め込まれた画像オブジェクトを抽出して画像アセットに登録する。
              // ベクター figure / 表は PDF 内部に「画像」として存在しないため対象外。
              // 失敗時は MaterialSidePeek 側でエラーメッセージを表示する。
              if (entry.type !== "pdf" || !entry.fileId) return { extracted: 0 };
              const provider = getActiveProvider();
              const blobUrl = await provider.getMediaBlobUrl(entry.fileId);
              const blob = await (await fetch(blobUrl)).blob();
              const images = await extractEmbeddedPdfImages(blob, { onProgress });
              // 抽出した画像を順次アップロード。進捗 total は抽出フェーズ（ページ数）
              // とアップロードフェーズ（画像数）で異なるが、ボタン側は数字 progress
              // のみ見せるので「N/M」が読めれば十分。
              for (let i = 0; i < images.length; i++) {
                const file = embeddedImageToFile(images[i], entry.name || "document.pdf");
                // 派生関係を MediaIndex に記録。これで両モーダルのネットワーク図で
                // PDF↔画像 を相互に辿れるようになる。
                await fm.handleUploadMedia(file, { derivedFromAssets: [entry.fileId] });
                onProgress(i + 1, images.length);
              }
              return { extracted: images.length };
            }}
            getKnowledgeKind={(rawId) => fm.wikiMetas.get(rawId)?.kind}
            // 引用は毎回「新規メモ」として保存する。
            // どのノートに入るかが不明瞭という UX 問題を回避するため、ノート直挿入はやめて
            // メモを介する 1 ステップに揃えた。後でメモピッカーから任意のノートに引用できる。
            // PDF スコープのチャットは未実装のため Save → Chat は出さない（別 PR で扱う）。
            onSaveSelectionAsMemo={(source) => { void saveSelectionMemo(source); }}
            onSaveImageAsAsset={async (imageUrl, sourceEntry) => {
              // Reader で表示中の記事画像を Graphium の画像アセットとして保存する。
              // クロスオリジン画像のバイトは canvas の cross-origin taint を避けるため、
              // sidecar の /url/image-proxy 経由で取得する（/url/reader と同じ信頼レベル）。
              // 保存画像は元 URL 素材を親（derivedFromAssets）にして asset graph に並ぶ
              // —— PDF 埋め込み画像抽出と対称。
              const toastId = `save-image:${Date.now()}`;
              try {
                const file = await fetchRemoteImageAsFile(imageUrl);
                await fm.handleUploadMedia(file, {
                  derivedFromAssets: sourceEntry.fileId ? [sourceEntry.fileId] : [],
                });
                setIngestToast((prev) => ({
                  items: [
                    ...(prev?.items ?? []),
                    { id: toastId, status: "success" as const, noteTitle: sourceEntry.name, result: tStatic("asset.imageSaved") },
                  ],
                }));
                window.setTimeout(() => {
                  setIngestToast((prev) => (prev ? { items: prev.items.filter((i) => i.id !== toastId) } : prev));
                }, 2500);
              } catch (err) {
                setIngestToast((prev) => ({
                  items: [
                    ...(prev?.items ?? []),
                    { id: toastId, status: "error" as const, noteTitle: sourceEntry.name, result: tStatic("asset.imageSaveFailed") },
                  ],
                }));
                // UrlReaderView 側の catch が保存ボタンを閉じられるよう再スローする
                throw err;
              }
            }}
            captureIndex={capture.captureIndex}
            onDeleteMemo={capture.handleDeleteCapture}
            onCreateMemoForAsset={(assetEntry, text) => {
              // Memos タブの入力欄・一覧の小窓から保存されたメモも sourceAsset を埋める
              // ことで、Quote→Memo と同じ扱いで素材↔メモを辿れるようにする。
              // 保存に失敗したら reject する（書く欄が文を残す。知らせは右下のピル）
              return createAssetMemo({ fileId: assetEntry.fileId, type: assetEntry.type }, text);
            }}
            onOpenMemo={handleOpenMemoSource}
            onViewingEntryChange={(entry) => { viewingAssetRef.current = entry; }}
            notePeekId={assetSidePeekNoteId}
            renderNotePeek={(noteId) => (
              // 他のノートのサイドピークと同じ inline 表示で、PDF 全画面ビューの
              // 右パネル（グラフ）の左に差し込まれる。
              // SidePeek 内部は AiAssistant コンテキストを要求するため Provider で包み、
              // エラーバウンダリでアプリ全体の白画面化を防ぐ。
              <AiAssistantProvider aiAvailable={aiUiEnabled}>
                <ListSidePeekBoundary onClose={() => openAssetPeek(null)}>
                  <SidePeek
                    // ノート切替で丸ごと作り直す（前ノートの本文で上書きするデータ破壊を防ぐ）
                    key={noteId}
                    inline
                    noteId={noteId}
                    cachedDoc={fm.getCachedDoc(noteId) ?? undefined}
                    getCachedDoc={fm.getCachedDoc}
                    onSaved={handleListPeekSaved}
                    renderWikiContext={renderPeekWikiContext}
                    onClose={() => openAssetPeek(null)}
                    onNavigate={(navId, savedDoc) => {
                      // SidePeek 内のリンクから本格的に開く場合はアセット画面を含む
                      // 上位ビューを全て畳んでから本文へ遷移する（navigateToNote が畳む）。
                      navigateToNote(navId, savedDoc);
                    }}
                    wikiEntries={appKnowledgeMap.get(noteId) ?? []}
                    mediaIndex={fm.mediaIndex ?? null}
                    captureIndex={capture.captureIndex ?? null}
                    uploadFile={fm.handleUploadMedia}
                    onAddUrlBookmark={fm.handleAddUrlBookmark}
                    noteIndex={fm.noteIndex ?? null}
                    onCreateLinkedNote={fm.handleCreateLinkedNote}
                    files={fm.files}
                    onRefreshFiles={fm.refreshFiles}
                    onOpenNoteInPeek={(peekId) => openAssetPeek(peekId)}
                    onOpenMaterialPeek={(entry) => {
                      // ピーク内の @素材 → 全画面表示をその素材に差し替える。ノートピークは残し、
                      // ノートを読みながら @素材 を順に見られるようにする。右パネルのグラフで
                      // 素材ノードを押したときと同じく、ギャラリーの種類と URL は変えない
                      // （全画面を抜けると元の一覧に戻る）。これを渡していなかったので、ここだけ
                      // @素材 を押しても何も起きなかった。
                      // 未登録の URL はギャラリーに実体が無いので、素材ピークの無い画面と同じく
                      // 外部ブラウザで開く
                      if (fm.mediaIndex?.media.some((m) => m.fileId === entry.fileId)) {
                        setFocusedMaterial({ fileId: entry.fileId, fullMode: true });
                      } else if (entry.type === "url" && entry.url && !isPlaceUrl(entry.url)) {
                        void openExternalUrl(entry.url);
                      }
                    }}
                    onOpenMemoSource={handleOpenMemoSource}
                    onRecordMemoUsage={capture.handleRecordUsage}
                    {...peekNoteActions(noteId)}
                  />
                </ListSidePeekBoundary>
              </AiAssistantProvider>
            )}
          />
        ) : fm.showProcessGallery || fm.activeLabel ? (
          // ステップの画面: 流れ（ノートごとの手順）と、ラベルの種類（ステップ・インプット…）をタブで切り替える。
          // 左ナビのラベルの節はここへ畳んだ（2026-12-08）。#labels/<種類> の URL はこの画面のタブとして開く
          <StepsHubView
            processIndex={fm.processIndex}
            noteIndex={fm.noteIndex}
            kind={fm.activeLabel ?? FLOWS_KIND}
            onChangeKind={(next) => {
              if (next === FLOWS_KIND) {
                fm.setActiveLabel(null);
                fm.setShowProcessGallery(true);
              } else {
                fm.setShowProcessGallery(false);
                fm.setActiveLabel(next);
                router.navigate({ view: "labels", label: next });
              }
            }}
            onBack={() => {
              fm.setShowProcessGallery(false);
              fm.setActiveLabel(null);
            }}
            onNavigateNote={(noteId) => navigateToNote(noteId)}
            onForkProcess={async (noteId) => {
              const newNoteId = await fm.handleForkProcess(noteId);
              if (newNoteId) navigateToNote(newNoteId);
              return newNoteId;
            }}
          />
        ) : fm.showNoteList ? (
          <NoteListView
            noteIndex={fm.noteIndex}
            contextFilter={folderContextFilter}
            selectedFolder={selectedFolder}
            childFolders={
              selectedFolder && selectedFolder !== UNFILED_PATH
                ? childFoldersOf(folderTreeForNav, selectedFolder)
                : undefined
            }
            onSelectFolder={(path) => {
              // パンくずの親フォルダ・一覧先頭の子フォルダの行。サイドバーのクリックと同じ絞り込みにする
              setSelectedFolder(path);
              setFolderContextFilter([path]);
            }}
            onClearFolder={() => {
              setSelectedFolder(null);
              setFolderContextFilter([]);
            }}
            onDragNotesToFolder
            onNewNoteInFolder={(folderPath) => {
              closeAllViews();
              fm.handleNewNote([folderPath]);
              router.navigate({ view: "home" });
            }}
            onContextFilterChange={(next) => {
              // 列ヘッダからの手動操作。フィルタを引き継ぎつつ、サイドバーの
              // フォルダ選択ハイライトは解除する（もはやフォルダ単位ではないため）
              setFolderContextFilter(next);
              setSelectedFolder(null);
            }}
            onOpenNote={(noteId) => openListPeek(noteId)}
            onOpenNoteFull={(noteId) => navigateToNote(noteId)}
            activeNoteId={listSidePeekNoteId}
            onStepNote={stepListPeek}
            onBack={() => { setListSidePeekNoteId(null); fm.setShowNoteList(false); router.navigate({ view: "home" }); }}
            onDeleteNotes={async (ids) => {
              // 参照警告: 1件以上から参照されている場合は info 確認を出してから移動
              // ゴミ箱への移動なので復元可能 — ここでは情報的な警告にとどめる
              if (fm.rawNoteIndex) {
                const refIds = new Set<string>();
                for (const id of ids) {
                  for (const ref of findIncomingReferences(fm.rawNoteIndex, id)) {
                    if (!ids.includes(ref.noteId)) refIds.add(ref.noteId);
                  }
                }
                if (refIds.size > 0) {
                  const ok = await confirmAction(
                    t("nav.refsTrashWarn", { count: String(refIds.size) }),
                    { destructive: true },
                  );
                  if (!ok) return;
                }
              }
              for (const id of ids) await fm.handleDelete(id);
            }}
            onArchiveNotes={async (ids) => {
              for (const id of ids) await fm.handleArchiveNote(id);
            }}
            onExportNotes={(ids) => setExportTarget(ids)}
            onOpenWikiPeek={(wikiNoteId) => openListPeek(wikiNoteId)}
            onSetNoteContexts={fm.updateNoteContexts}
            onShareSelected={
              isTauri() && getSharedRoot() && loadAuthorIdentity()
                ? (ids) =>
                    setBulkShareTargets(ids.map((id) => ({ id, kind: "note" as const })))
                : undefined
            }
            onIngestNotes={standardUiEnabled ? ingestNoteIds : undefined}
            onOpenIntake={intake.openIntake}
            onIntakeFiles={(files, _source, extra) => void intake.run(files, extra)}
            focusSearchSignal={focusSearchSignal}
          />
        ) : showMemos ? (
          <MemoGalleryView
            connectionsOnly={memoConnectionsView}
            captureIndex={capture.captureIndex}
            loading={capture.captureLoading}
            onBack={() => setShowMemos(false)}
            onInsertMemo={(captureId, text, deleteAfter) => {
              setPendingMemoInsert({ captureId, text, deleteAfter });
              setShowMemos(false);
            }}
            onDeleteMemo={capture.handleDeleteCapture}
            onArchiveMemo={capture.handleArchiveCapture}
            onEditMemoContexts={capture.handleEditCaptureContexts}
            noteFolders={noteFolderNames}
            onEditMemo={capture.handleEditCapture}
            onNavigateNote={(noteId) => {
              // knowledgedInto は直接 ingest 化後は wiki:<id> を記録する（ノートではなく
              // ナレッジが生成されるため）。旧フローで記録された生ノート ID とも共存。
              navigateToNote(noteId);
            }}
            insertDisabled={!fm.activeFileId}
            sourceLookup={memoSourceLookup}
            onOpenSource={handleOpenMemoTarget}
            onCreateMemo={capture.handleCreateCapture}
            creating={capture.capturing}
            onKnowledgeMemos={standardUiEnabled ? (captureIds) => {
              // AI 未設定なら発火させない（enqueueIngest にも同ガードあり）
              if (!ensureAgentConfigured()) return;
              // 選択メモを一時 doc に変換し、ノートを作らず直接 ingest キューに流す。
              // 由来は "memo:<captureId>"（external-source.ts 規約）として wiki の
              // derivedFromNotes に残る。ノート複数選択 Knowledge 化と同じく、
              // 各 ingest 後に vault 全 Claim で atomize がまとめて走る。
              // captureId は安定 ID なので、enqueueIngest の重複ガードで
              // キュー滞留中の二度押しも自然に弾かれる。
              const caps = capture.captureIndex?.captures ?? [];
              for (const id of captureIds) {
                const entry = caps.find((c) => c.id === id);
                const text = entry?.text?.trim();
                if (!text) continue;
                const doc = buildMemoNoteDoc(text, tStatic("memo.title"));
                // ナレッジ化先の逆リンク（knowledgedInto）はノートではなく、ingest で
                // 生成された wiki を記録する。wiki ID はキュー処理内で確定するため、
                // 記録は processIngestQueue 側（memo: ジョブの wiki 保存後）で行う。
                enqueueIngest(`memo:${id}`, doc.title, doc);
              }
            } : undefined}
          />
        ) : showRecords ? (
          // 記録: ノートの索引・素材の索引・メモの一覧を読むだけ（どれも書き換えない）。
          // ノート・AI のページはまず横のピークで開く（ホームを離れない。全画面へはピークの中から）。
          // 素材は素材の一覧のピーク、メモはメモのピーク
          <RecordsView
            noteIndex={fm.noteIndex}
            mediaIndex={fm.mediaIndex}
            captureIndex={capture.captureIndex}
            trashedNotes={fm.trashedNotes}
            archivedNotes={fm.archivedNotes}
            loading={fm.filesLoading}
            initialQuery={recordsQuery}
            onOpenNote={(noteId, wiki) => {
              // ノートのピークと素材・メモのピークを同時に開かない
              setListMaterialPeekEntry(null);
              openListPeek(wiki ? `wiki:${noteId}` : noteId);
            }}
            openNoteId={listSidePeekNoteId}
            onOpenMedia={(fileId) => {
              const entry = fm.mediaIndex?.media.find((m) => m.fileId === fileId);
              if (entry) handleComposerMediaSelect(entry);
            }}
            onOpenMemo={handleOpenMemoSource}
            // 共有フォルダの記録は全画面で開く（横のピークは手元のノート用）。
            // 共有フォルダを設定していない端末では開けないので、渡さない（共有の記録も並ばない）
            onOpenShared={getSharedRoot() ? openSharedEntryFull : undefined}
            selfEmail={loadAuthorIdentity()?.email ?? null}
            onOpenConnections={() => { closeAllViews(); setMemoConnectionsView(true); setShowMemos(true); router.navigate({ view: "memos" }); }}
          />
        ) : showMobile ? (
          // モバイル受信箱: 同期フォルダ <root>/Inbox/ の **まだ取り込んでいない** ファイル一覧。
          // 素材ライブラリ（AssetGalleryView / MediaIndexEntry）とは表示対象の型が違うので
          // 流用せず別コンポーネント。取り込むと素材へ振り分けられ、ここからは消える。
          <InboxView
            rootConfigured={inboxRoot != null}
            source={inboxSource}
            onPickRoot={async () => { await handlePickInboxRoot(); }}
            keepArchive={inboxKeepArchive}
            onKeepArchiveChange={handleInboxKeepArchiveChange}
            onImport={async (refs) => { await handleImportFromInbox(refs); }}
            onPendingCount={setInboxPendingCount}
            onDiscard={discardInboxRefs}
            onBack={() => setShowMobile(false)}
          />
        ) : activeWikiView === "log" ? (
          <WikiLogView
            onBack={() => setActiveWikiView(null)}
            onOpenWiki={(wikiId) => navigateToNote(`wiki:${wikiId}`)}
          />
        ) : activeWikiView === "lint" ? (
          <WikiLintView
            key={lintViewKey}
            initialTab={lintInitialTab}
            maintenance={maintenanceListBinding}
            report={lintReport}
            loading={lintLoading}
            onRunLint={async (localOnly) => {
              setLintLoading(true);
              try {
                setLintReport(await computeLintReport(localOnly));
                setLintReportIsLeftover(false);
              } catch (err) {
                console.error("Lint failed:", err);
              } finally {
                setLintLoading(false);
              }
            }}
            onOpenWiki={(wikiId) => openListPeek(`wiki:${wikiId}`)}
            onBack={() => setActiveWikiView(null)}
            onRegenerateWiki={standardUiEnabled ? async (wikiId) => {
              await regenerateWikiById(wikiId, { openAfter: false });
            } : undefined}
            onArchiveWiki={async (wikiId) => {
              await archiveOneWikiRecorded(wikiId);
            }}
            onBulkArchiveWikis={async (wikiIds) => {
              // stale/redundant のまとめてアーカイブ（AI 判断は自動実行しない方針なので、
              // ここはユーザーが選んで押した結果のみ）。件数をトーストとログの両方に残す。
              await archiveWikisRecorded(wikiIds, {
                logSummary: (titles) =>
                  `Bulk-archived ${wikiIds.length} stale/redundant page(s): ${titles.map((t) => `"${t}"`).join(", ")}`,
                toastIdPrefix: "bulk-archive",
              });
            }}
            wikiTitleById={(() => {
              // wikiId → title マップ。Lint カードで UUID ではなくタイトルを表示するため。
              const map = new Map<string, string>();
              for (const [id, meta] of fm.wikiMetas.entries()) {
                if (meta?.title) map.set(id, meta.title);
              }
              return map;
            })()}
            wikiKindById={(() => {
              // wikiId → kind マップ。redundant の統合ワンクリック手当てで topic 同士 /
              // atom 同士のどちらの統合か（canMergeAtoms）を判定するのに使う。
              const map = new Map<string, string>();
              for (const [id, meta] of fm.wikiMetas.entries()) {
                if (meta?.kind) map.set(id, meta.kind);
              }
              return map;
            })()}
            onMergeTopics={!standardUiEnabled ? undefined : async (keepId, absorbId) => {
              const merged = await mergeTopicsFromSelection(keepId, [absorbId]);
              // 統合できなかった（本文をまとめられずゴミ箱へ送らなかった・例外）ときは、点検に
              // 「統合済み」として話題を隠させない。理由はトーストが出している。
              if (!merged || merged.merged === 0) throw new Error("topic merge did not complete");
            }}
            onMergeAtoms={standardUiEnabled && preciseUiEnabled ? async (keepId, absorbId) => { await mergeAtomsFromSelection(keepId, [absorbId]); } : undefined}
            onRebuildTopicWiki={standardUiEnabled ? rebuildTopicWikiWithConfirm : undefined}
            onRebuildTopicsFromSources={standardUiEnabled ? rebuildTopicsFromSourcesBulk : undefined}
            onAskLintQuestion={async (question) => {
              // 「次に調べること」の「チャットで聞く」。⌘K の素の Ask（handleComposerAsk）と
              // 同じ経路（新しい会話を全画面で開いて送る）を再利用し、needs をそのまま
              // grounding scope（internal/external）として渡す。
              if (!ensureAgentConfigured()) return;
              closeAllViews();
              const chat = handleNewStandaloneChat();
              setShowChatList(true);
              setSidebarOpen(false);
              router.navigate({ view: "chat", chatId: chat.id });
              await sendStandaloneChatMessage(chat, question.question, undefined, question.needs);
            }}
            legacyTopics={legacyTopicList}
            thingGroups={thingGroups}
            onMergeThingGroups={mergeThingGroups}
            upkeepJobs={upkeepJobs}
            autoTidy={standardUiEnabled ? {
              progress: autoUpkeepProgress,
              result: autoUpkeepResult,
              reportIsLeftover: lintReportIsLeftover,
              onRun: () => { void runAutoUpkeep(); },
              onCancel: () => autoUpkeepAbortRef.current?.abort(),
              reviewList: (() => {
                const items = buildNeedsReviewList(visibleWikiFiles, fm.wikiMetas);
                if (items.length === 0) return undefined;
                return {
                  items,
                  onOpen: (wikiId: string) => openListPeek(`wiki:${wikiId}`),
                  onDismiss: (wikiId: string) => sourceCheck.dismiss(wikiId),
                  onArchive: (wikiId: string) => archiveOneWikiRecorded(wikiId),
                  onRecheck: async (wikiId: string) => { await sourceCheck.runOne(wikiId); },
                  runningId: sourceCheck.runningDocId,
                  batchRunning: sourceCheck.batchRunning,
                  onBulkArchive: async (wikiIds: string[]) => {
                    // 「まとめてアーカイブ」— 既存の点検タブの一括アーカイブ（stale/redundant）と
                    // 同じ流儀（トースト + wikiLog への記録まで行う）。
                    await archiveWikisRecorded(wikiIds, {
                      logSummary: (titles) =>
                        `Bulk-archived ${wikiIds.length} source-check needs-review page(s): ${titles.map((t) => `"${t}"`).join(", ")}`,
                      toastIdPrefix: "bulk-archive-source-check",
                    });
                  },
                };
              })(),
            } : undefined}
            sourceCheckProps={
              aiUiEnabled
                ? {
                    onPlan: sourceCheck.planForLint,
                    onRun: sourceCheck.runLintPlan,
                    onCancel: () => autoUpkeepAbortRef.current?.abort(),
                    running: sourceCheck.batchRunning,
                    progress: sourceCheck.batchProgress,
                    result: sourceCheck.batchResult,
                    onDismissResult: sourceCheck.resetBatchResult,
                  }
                : undefined
            }
          />
        ) : fm.activeWikiKind ? (
          <WikiListView
            noteIndex={fm.noteIndex}
            wikiKind={fm.activeWikiKind}
            wikiFiles={fm.wikiFiles}
            wikiMetas={fm.wikiMetas}
            onOpenWiki={(wikiId) => openListPeek(`wiki:${wikiId}`)}
            // navigateToNote を通さない唯一の全画面遷移。kind が確定しているこの導線だけは
            // URL を #knowledge/<kind>/<id> にして、リロード時に一覧の文脈まで復元する。
            onOpenWikiFull={(wikiId) => { const kind = fm.activeWikiKind!; setListSidePeekNoteId(null); closeAllViews(); fm.handleOpenWikiFile(wikiId); router.navigate({ view: "wiki-editor", kind, wikiId }); }}
            onBack={() => { setListSidePeekNoteId(null); fm.setActiveWikiKind(null); router.navigate({ view: "home" }); }}
            onDeleteWiki={fm.handleDeleteWikiFile}
            onRegenerateWiki={standardUiEnabled ? (wikiId) => regenerateWikiById(wikiId, { openAfter: false }) : undefined}
            onWorldCheckWiki={aiUiEnabled && featureFlags.worldGrounding ? (wikiId) => handleWorldCheckWiki(wikiId, "bulk") : undefined}
            onClearWorldValidity={featureFlags.worldGrounding ? (wikiId) => handleClearWorldValidity(wikiId) : undefined}
            worldGroundingEnabled={featureFlags.worldGrounding ?? true}
            onShareSelected={
              isTauri() && getSharedRoot() && loadAuthorIdentity()
                ? (ids) =>
                    setBulkShareTargets(ids.map((id) => ({ id, kind: "knowledge" as const })))
                : undefined
            }
            onMergeTopics={fm.activeWikiKind === "topic" && standardUiEnabled ? mergeTopicsFromSelection : undefined}
            onFrameBackfill={standardUiEnabled ? handleFrameBackfillClick : undefined}
            onAsterismExport={() => void handleAsterismExportClick()}
            asterismEnabled={featureFlags.asterism === true}
            frameBackfillBusy={frameBackfillBusy}
            onShowLastBackfillResult={
              frameBackfillLastResult ? () => setFrameBackfillResult(frameBackfillLastResult) : undefined
            }
          />
        ) : sharedEntryViewId && getSharedRoot() ? (
          // 共有エントリの全画面。Library と同じハンドラをそのまま渡す
          //（操作の実体は handleShared* に集約済み）
          <SharedEntryFullView
            key={sharedEntryViewId}
            entryId={sharedEntryViewId}
            onMissing={() => {
              // 共有フォルダから消えた / 別端末の URL を開いた等。空画面で止めず
              // 共有の入口に着地させる（URL も Library に置き換える）
              closeAllViews();
              setShowSharedLibrary(true);
              router.navigate({ view: "shared-library" });
            }}
            sharedRoot={getSharedRoot()!}
            currentIdentity={loadAuthorIdentity()}
            onBack={() => {
              closeAllViews();
              setShowSharedLibrary(true);
              router.navigate({ view: "shared-library" });
            }}
            onOpenEntry={(id) => openSharedEntryFull(id)}
            onForkNote={handleSharedForkNote}
            onForkKnowledge={handleSharedForkKnowledge}
            onCreateNoteFromTemplate={handleSharedCreateNoteFromTemplate}
            onUnshare={handleSharedUnshare}
            onImportBlob={getSharedFolders().some((f) => f.blobRoot) ? handleSharedImportBlob : undefined}
            // AI が使えないときは「AI に質問」のタブごと出さない（素材ビューと同じ扱い）
            aiAvailable={aiUiEnabled}
            onIngestChat={standardUiEnabled ? handleIngestChat : undefined}
            // 提案を読んだその場から取り込みを始める（§25b B-6）。ボタンの出し分け
            // （宛先のノートの作者が自分か）はビュー側が決める
            onAdoptInNote={handleAdoptProposalInNote}
          />
        ) : showSharedLibrary && getSharedRoot() ? (
          <SharedLibraryView
            sharedRoot={getSharedRoot()!}
            currentIdentity={loadAuthorIdentity()}
            tabRequest={sharedLibraryTabRequest}
            // デスクトップで左ナビが開いているときは、種類の切り替えを左ナビに任せる
            // （畳んでいるとき・モバイルでは、画面の中のタブで切り替える）
            hideTabs={isDesktop && !desktopSidebarCollapsed}
            scopeRequest={sharedLibraryScopeRequest}
            onNavStateChange={setSharedLibraryNav}
            // 表のダブルクリック・詳細パネルの「開く」から全画面へ
            onOpenFull={(entry) => openSharedEntryFull(entry.id)}
            onForkNote={handleSharedForkNote}
            onForkKnowledge={handleSharedForkKnowledge}
            onCreateNoteFromTemplate={handleSharedCreateNoteFromTemplate}
            onUnshare={handleSharedUnshare}
            onBack={() => { setShowSharedLibrary(false); setShowGlobalGraph(false); router.navigate({ view: "home" }); }}
            // blob root 未設定なら undefined を渡し、表側で操作を無効化させる
            onImportBlob={getSharedFolders().some((f) => f.blobRoot) ? handleSharedImportBlob : undefined}
            // ラベル/プロセスタブの説明バーから個人のノート一覧へ戻る導線。
            // サイドバー「すべてのノート」（onShowNoteList）と同一の遷移にする
            onOpenNoteList={() => {
              closeAllViews();
              fm.setShowNoteList(true);
              setSidebarOpen(false);
              router.navigate({ view: "notes" });
              setSelectedFolder(null);
              setFolderContextFilter([]);
            }}
          />
        ) : showTrash ? (
          <TrashView
            rawNoteIndex={fm.rawNoteIndex}
            trashedNotes={fm.trashedNotes}
            archivedNotes={fm.archivedNotes}
            onBack={() => { setShowTrash(false); router.navigate({ view: "home" }); }}
            onRestore={fm.handleRestoreMany}
            onPermanentDelete={fm.handlePermanentDeleteMany}
            onRestoreArchive={fm.handleRestoreManyFromArchive}
            onSendArchiveToTrash={fm.handleSendArchiveToTrash}
            onOpenArchived={(noteId, isWiki) => {
              // アーカイブされた wiki / ノートをサイドピークで閲覧する。
              // 編集導線は WikiBanner 側で「Archived」表示にして抑制する。
              openListPeek(isWiki ? `wiki:${noteId}` : noteId);
            }}
            archivedMedia={fm.mediaIndex?.media.filter((m) => m.archivedAt) ?? []}
            onRestoreMedia={fm.handleRestoreMedia}
            onPermanentDeleteMedia={fm.handleDeleteMedia}
            trashedMemos={capture.captureIndex ? getTrashedCaptures(capture.captureIndex) : []}
            archivedMemos={capture.captureIndex ? getArchivedCaptures(capture.captureIndex) : []}
            onRestoreMemo={capture.handleRestoreCaptureFromTrash}
            onPermanentDeleteMemo={capture.handlePermanentDeleteCapture}
            onRestoreMemoFromArchive={capture.handleRestoreCaptureFromArchive}
            onSendMemoArchiveToTrash={capture.handleSendCaptureArchiveToTrash}
          />
        ) : showTemplateList ? (
          <TemplateListView
            onBack={() => setShowTemplateList(false)}
            notes={templateListNotes}
            onOpenNote={(noteId) => { setShowTemplateList(false); navigateToNote(noteId); }}
            onCreateFromOfficial={(id) => { setShowTemplateList(false); return handleNewNoteFromOfficialTemplate(id); }}
            onCreateFromUser={(id) => { setShowTemplateList(false); return handleNewNoteFromUserTemplate(id); }}
            onCreateFromShared={async (id) => {
              // 失敗の通知は handleSharedCreateNoteFromTemplate が出すので、ここでは握る
              try { if (await handleSharedCreateNoteFromTemplate(id)) setShowTemplateList(false); } catch { /* 通知済み */ }
            }}
            onUnshare={handleSharedUnshare}
            onUploadMedia={fm.handleUploadMedia}
            onPeekTemplate={(src) => void openTemplatePeek(src)}
            peekKey={templatePeek?.key ?? null}
          />
        ) : showCustomBlockShelf ? (
          <CustomBlockShelfView
            onBack={() => setShowCustomBlockShelf(false)}
            media={fm.mediaIndex?.media ?? []}
            notes={customBlockShelfNotes}
            onOpenNote={(noteId) => { setShowCustomBlockShelf(false); navigateToNote(noteId); }}
            onUploadHtml={fm.handleUploadAsset}
            onArchive={(entries) => { for (const entry of entries) fm.handleArchiveMedia(entry); }}
            onCreateNote={async (doc) => {
              const noteId = await fm.handleCreateNoteFromImport(doc);
              setShowCustomBlockShelf(false);
              navigateToNote(noteId);
            }}
          />
        ) : showSkillList ? (
          <SkillListView
            skillFiles={fm.skillFiles}
            skillMetas={fm.skillMetas}
            onOpenSkill={(skillId) => { setShowSkillList(false); fm.handleOpenSkillFile(skillId); }}
            onOpenSkillFull={(skillId) => { setShowSkillList(false); fm.handleOpenSkillFile(skillId); }}
            onBack={() => setShowSkillList(false)}
            onDeleteSkill={async (skillId) => {
              const meta = fm.skillMetas.get(skillId);
              if (meta?.systemSkillId) {
                alert(tStatic("skill.cannotDeleteSystem"));
                return;
              }
              await fm.handleDeleteSkillFile(skillId);
            }}
            onNewSkill={() => setShowNewSkillDialog(true)}
            onEditSkill={(skillId) => setEditingSkillId(skillId)}
            onResetSystemSkill={fm.handleResetSystemSkill}
          />
        ) : showChatList ? (
          <StandaloneChatWorkspace
            chats={standaloneChatSummaries}
            activeChatId={activeStandaloneChatId}
            activeChat={activeStandaloneChat}
            // 会話読み込み中（id はあるが本文がまだ null）も loading 扱いにして空状態への
            // ちらつきを防ぐ。選択なし（新しいチャット）は読み込むものが無いので false。
            // 待ち状態は会話 id がいま開いている会話と一致するときだけ反映する。
            loading={
              activeStandaloneChatId
                ? standaloneChatLoadingId === activeStandaloneChatId || !activeStandaloneChat
                : false
            }
            error={standaloneChatError?.id === activeStandaloneChatId ? standaloneChatError.message : undefined}
            onSelectChat={handleOpenStandaloneChatFromNav}
            onNewChat={handleNewStandaloneChatFromNav}
            draftScopeRequest={standaloneDraftScopeRequest}
            onDeleteChat={handleDeleteStandaloneChat}
            onRenameChat={(id, title) => void handleRenameStandaloneChat(id, title)}
            onSend={handleWorkspaceSend}
            onStop={handleStandaloneChatStop}
            onScopeChange={handleStandaloneChatScopeChange}
            folders={folderTreeForNav}
            onFolderChange={handleStandaloneChatFolderChange}
            onHome={() => { setShowChatList(false); router.navigate({ view: "home" }); }}
            aiConfigured={agentConfigured}
            attachedNotes={standaloneChatAttachedNotesView}
            onRemoveAttachedNote={handleRemoveStandaloneChatAttachedNote}
            onSaveAsAnswer={standardUiEnabled ? handleSaveStandaloneChatAsAnswer : undefined}
            onCreatePlanNote={preciseUiEnabled ? handleCreatePlanFromChat : undefined}
            onKeepAppPanel={handleKeepAppPanelAsNote}
            onKeepDiagram={handleKeepDiagramAsNote}
            onKeepHtml={handleKeepHtmlAsNote}
            onKeepPython={handleKeepPythonAsNote}
            onOpenWiki={handleStandaloneChatOpenWiki}
            onResend={handleStandaloneChatResend}
            onFork={handleForkStandaloneChat}
            sourceLinks={standaloneChatSourceLinks}
            // 会話一覧は左のサイドバーに出す（畳んでいるときはこの画面の中に出す）
            navInSidebar={!desktopSidebarCollapsed}
            onGraphVisibleChange={setChatGraphVisible}
            renderGraph={(close, ctx) => (
              <StandaloneChatGraph
                data={globalGraphData}
                messages={activeStandaloneChat?.messages ?? EMPTY_CHAT_MESSAGES}
                titleToRef={standaloneChatSourceLinks.titleToRef}
                scope={ctx.scope}
                folder={ctx.folder}
                scopeIdsFor={chatGraphScopeIds}
                attachedIds={activeStandaloneChat?.attachedNoteIds ?? EMPTY_IDS}
                readingRefs={
                  standaloneChatReading && standaloneChatReading.chatId === activeStandaloneChatId
                    ? standaloneChatReading.refs
                    : EMPTY_IDS
                }
                readingWalked={
                  standaloneChatReading && standaloneChatReading.chatId === activeStandaloneChatId
                    ? standaloneChatReading.walked
                    : EMPTY_WALKED
                }
                insightsEnabled={!hiddenKinds.has("atom")}
                onClose={close}
                onSelectNote={(noteId) => {
                  // 全体グラフと同じく、ノードを押したら共有のピークで中身を見る（チャットは離れない）
                  setListMaterialPeekEntry(null);
                  openListPeek(noteId);
                }}
                onOpenMedia={handleGraphOpenMedia}
                onOpenUrl={handleGraphOpenUrl}
                onOpenMemo={handleOpenMemoSource}
              />
            )}
          />
        ) : templateEdit ? (
          // 個人テンプレートの編集画面。ノートと同じエディタで、保存先だけレコードにする。
          // ノートに結びつく道具（素材の取り込み・メモ・派生・ナレッジ化・チャット）は渡さない
          <>
            <TemplateEditBanner
              onRevert={() => void revertTemplateEdit()}
              onDone={() => void finishTemplateEdit()}
              busy={templateEditBusy}
            />
            <NoteEditor
              key={`${templateEditDocKey(templateEdit.original.id)}:${templateEdit.session}`}
              provLabelsEnabled={provLabelsEnabled}
              templateEditing={templateEdit.editing}
              fileId={null}
              docKey={templateEditDocKey(templateEdit.original.id)}
              editorSession={templateEdit.session}
              initialDoc={templateEdit.doc}
              onSave={(_target, doc) =>
                saveTemplateFromEditor(templateEdit.original.id, templateEdit.editing, doc)
              }
              // 書き出し先は常にこのテンプレート（ノートの切り替えと無関係）
              canFlushOnUnmount={() => true}
              getKnowledgeSchemaPrompt={async () => ""}
              onDeriveNote={() => {}}
              onAiDeriveNote={async () => ""}
              onNavigateNote={navigateToNote}
              onRefreshFiles={() => {}}
              saving={false}
              files={fm.files}
              noteGraphData={EMPTY_NOTE_GRAPH}
              lineageTree={null}
              lineageSources={null}
              sourceDoc={null}
              onSourceDocChange={() => {}}
              noteIndex={fm.noteIndex}
              rawNoteIndex={fm.rawNoteIndex}
              mediaIndex={fm.mediaIndex}
              // 画像・ファイルは素材として取り込み、テンプレートは URL で持つ
              // （「テンプレートとして保存」と同じ。素材の削除はテンプレートからの参照も数える）
              uploadFile={fm.handleUploadMedia}
              uploadAsset={fm.handleUploadAsset}
              isWikiDoc={false}
              aiAvailable={false}
              agentConfigured={false}
            />
          </>
        ) : templateView ? (
          // 公式・共有のテンプレートの閲覧画面。編集画面と同じエディタを読み取り専用で開く
          // （templateEditing.viewOnly）。保存は届いても書かない
          <>
            <TemplateViewBanner
              kind={templateView.src.kind}
              onCreateNote={() => void createNoteFromTemplateView()}
              onDuplicate={
                isUserTemplateSupported(getActiveProvider()) ? () => void duplicateFromTemplateView() : undefined
              }
              onClose={closeTemplateView}
              busy={templateViewBusy}
            />
            {/* 共有テンプレートはほかの人の中身。共有ライブラリのプレビューと同じく、
                道具の画面と図は押すまで読み込まない（公式は同梱物なので既定のまま） */}
            <McpAppAutoLoadContext.Provider value={templateView.src.kind !== "shared"}>
            <DiagramAutoLoadContext.Provider value={templateView.src.kind !== "shared"}>
            <NoteEditor
              key={`${templateViewDocKey(templateView.src)}:${templateView.session}`}
              provLabelsEnabled={provLabelsEnabled}
              templateEditing={templateView.editing}
              fileId={null}
              docKey={templateViewDocKey(templateView.src)}
              editorSession={templateView.session}
              initialDoc={templateView.loaded.doc}
              onSave={async () => true}
              canFlushOnUnmount={() => false}
              getKnowledgeSchemaPrompt={async () => ""}
              onDeriveNote={() => {}}
              onAiDeriveNote={async () => ""}
              onNavigateNote={navigateToNote}
              onRefreshFiles={() => {}}
              saving={false}
              files={fm.files}
              noteGraphData={EMPTY_NOTE_GRAPH}
              lineageTree={null}
              lineageSources={null}
              sourceDoc={null}
              onSourceDocChange={() => {}}
              noteIndex={fm.noteIndex}
              rawNoteIndex={fm.rawNoteIndex}
              mediaIndex={fm.mediaIndex}
              isWikiDoc={false}
              aiAvailable={false}
              agentConfigured={false}
            />
            </DiagramAutoLoadContext.Provider>
            </McpAppAutoLoadContext.Provider>
          </>
        ) : !isDesktop && !fm.activeFileId ? (
          /* モバイル: ノート未選択時はクイックキャプチャビューを表示 */
          <MobileCaptureView
            captureIndex={capture.captureIndex}
            mediaIndex={fm.mediaIndex}
            vaultFolders={noteFolderNames}
            loading={capture.captureLoading}
            onCreateCapture={capture.handleCreateCapture}
            onDeleteCapture={capture.handleDeleteCapture}
            onEditCapture={capture.handleEditCapture}
            onUploadMedia={fm.handleUploadMedia}
            onAddUrlBookmark={fm.handleAddUrlBookmark}
            onRefresh={async () => {
              await Promise.all([capture.refreshCaptures(), fm.refreshMediaIndex()]);
            }}
            creating={capture.capturing}
          />
        ) : (
          <>
          {/* Skill バナー（Skill ドキュメントの場合）— D0 配置: タイトルバーの上 */}
          {fm.activeDoc?.source === "skill" && fm.activeDoc?.skillMeta && (
            <SkillBanner
              availableForIngest={fm.activeDoc.skillMeta.availableForIngest}
              systemSkillId={fm.activeDoc.skillMeta.systemSkillId}
              language={fm.activeDoc.skillMeta.language}
              onSwitchKnowledgeSchemaLanguage={async (language) => {
                try {
                  await fm.handleSwitchKnowledgeSchemaLanguage(language);
                } catch {
                  alert(tStatic("skill.switchSchemaLanguageFailed"));
                }
              }}
              onEdit={() => {
                const id = fm.activeFileId?.replace(/^skill:/, "");
                if (id) setEditingSkillId(id);
              }}
            />
          )}
          {/* Wiki バナー（AI 生成ドキュメントの場合）— D0 配置: タイトルバーの上
              2026-05-22 議論で D1 (subHeaderSlot 経由) を試したが、右パネル展開時に
              banner と title bar の段組が崩れて見えたため D0 に戻す。
              いずれ D2 (タイトルバーに identity を寄せて、context drawer は本文下に
              展開) を検討する。NoteEditor 側の subHeaderSlot プロップは
              D2 / 将来の sub-header 用に残してある。 */}
          {fm.activeDoc?.source === "ai" && fm.activeDoc?.wikiMeta && (() => {
            const wikiIdForBanner = fm.activeFileId?.replace(/^wiki:/, "") ?? null;
            const isArchived = wikiIdForBanner ? fm.archivedIdSet.has(wikiIdForBanner) : false;
            // 同じ資料を引いているページ（機械的な相互参照）。索引のメタだけで引けるので毎描画で計算してよい
            const relatedPages = wikiIdForBanner ? findRelatedBySharedSources(wikiIdForBanner, visibleWikiFiles, fm.wikiMetas) : [];
            return (
              <>
              <WikiBanner
                wikiMeta={fm.activeDoc.wikiMeta}
                loading={ingestToast?.items?.some((i) => i.id?.startsWith("regen:") && i.status === "generating")}
                archived={isArchived}
                onChangeTopicType={wikiIdForBanner && fm.activeDoc.wikiMeta.kind === "topic"
                  ? (type) => void changeWikiTopicType(wikiIdForBanner, type)
                  : undefined}
                relatedPages={relatedPages}
                onOpenRelatedPage={(id) => navigateToNote(`wiki:${id}`)}
                onRestoreFromArchive={isArchived && wikiIdForBanner
                  ? () => fm.handleRestoreFromArchive(wikiIdForBanner)
                  : undefined}
                onRegenerate={!standardUiEnabled ? undefined : () => {
                  if (!fm.activeDoc?.wikiMeta || !fm.activeFileId) return;
                  const wikiId = fm.activeFileId.replace("wiki:", "");
                  const isTopic = fm.activeDoc.wikiMeta.kind === "topic" || fm.activeDoc.wikiMeta.kind === "answer";
                  void (async () => {
                    // トピックの再生成は資料から作り直す（rebuildTopicFromSources）ので、
                    // 実行前に AI 呼び出し回数を見せて確認する（人が起動する方針）。
                    if (isTopic && !(await confirmTopicRebuild([wikiId]))) return;
                    void regenerateWikiById(wikiId, { openAfter: true });
                  })();
                }}
                onDelete={() => {
                  if (!fm.activeFileId) return;
                  const wikiId = fm.activeFileId.replace("wiki:", "");
                  const title = fm.activeDoc?.title ?? wikiId;
                  fm.handleDeleteWikiFile(wikiId);
                  wikiLog.append("delete", [wikiId], `Deleted "${title}"`).catch(() => {});
                }}
                onCheckWorldValidity={
                  fm.activeDoc.wikiMeta.kind === "summary" || fm.activeDoc.wikiMeta.kind === "topic" || !wikiIdForBanner || !featureFlags.worldGrounding
                    ? undefined
                    : () => void handleWorldCheckWiki(wikiIdForBanner, "manual")
                }
                worldCheckLoading={
                  wikiIdForBanner !== null && worldCheckingWikiId === wikiIdForBanner
                }
                worldGroundingEnabled={featureFlags.worldGrounding ?? true}
                similarTopics={
                  fm.activeDoc.wikiMeta.kind === "topic" && currentTopicId === wikiIdForBanner
                    ? similarTopicsForBanner
                    : undefined
                }
                onMergeTopicInto={
                  fm.activeDoc.wikiMeta.kind === "topic" && wikiIdForBanner && standardUiEnabled
                    ? (mergeId) => { void mergeTopicsFromSelection(wikiIdForBanner, [mergeId]); }
                    : undefined
                }
                onRunSourceCheck={
                  aiUiEnabled &&
                  (fm.activeDoc.wikiMeta.kind === "claim" || fm.activeDoc.wikiMeta.kind === "topic" || fm.activeDoc.wikiMeta.kind === "answer"
                    // 資料の要約ページ（出典つき・topicMarkdown あり）もトピックと同じ照合にかけられる
                    || (fm.activeDoc.wikiMeta.kind === "summary" && typeof fm.activeDoc.wikiMeta.topicMarkdown === "string")) && wikiIdForBanner
                    ? () => void sourceCheck.runOne(wikiIdForBanner)
                    : undefined
                }
                sourceCheckRunning={
                  (wikiIdForBanner !== null && sourceCheck.runningDocId === wikiIdForBanner) ||
                  sourceCheck.batchRunning
                }
                sourceCheckLlmCalls={sourceCheckLlmCallsFor(wikiIdForBanner ?? "", fm.activeDoc)}
                sourceCheckStale={activeDocSourceCheckStale}
              />
              {wikiIdForBanner && typeof fm.activeDoc.wikiMeta.topicMarkdown === "string" && (
                <SourceDriftNotice
                  pageKey={`${wikiIdForBanner}:${fm.activeDoc.modifiedAt ?? ""}`}
                  loadSourceDrift={() => loadSourceDriftFor(wikiIdForBanner)}
                  titleOf={sourceDriftTitleOf}
                  onReread={(sourceId) => { void ingestNoteIds([sourceId]); }}
                />
              )}
              </>
            );
          })()}
          <NoteEditor
            key={fm.editorKey}
            provLabelsEnabled={provLabelsEnabled}
            onForkSharedNote={handleSharedForkNote}
            // 共有ライブラリの提案から来た「このノートに取り込む」の着地指示。
            // 宛先のノートを開いている間だけ渡す（別のノートには届かせない）
            openProposalRequest={
              proposalOpenRequest && proposalOpenRequest.noteId === fm.activeFileId
                ? { proposalId: proposalOpenRequest.proposalId, seq: proposalOpenRequest.seq }
                : undefined
            }
            onProposalRequestHandled={() => setProposalOpenRequest(null)}
            fileId={fm.activeFileId?.replace("wiki:", "").replace("skill:", "") ?? fm.activeFileId}
            docKey={fm.activeFileId}
            editorSession={fm.editorKey}
            initialDoc={fm.activeDoc}
            getKnowledgeSchemaPrompt={fm.getKnowledgeSchemaPrompt}
            noteFolderLookup={noteFolderLookup}
            onEditMediaContexts={fm.editMediaContexts}
            onRenameMedia={handleRenameMediaWithBlockSync}
            renderPeekWikiContext={renderPeekWikiContext}
            contextDrawerSlot={
              fm.activeDoc?.source === "ai" && fm.activeDoc?.wikiMeta
                ? (() => {
                    const wikiIdForDrawer = fm.activeFileId?.replace(/^wiki:/, "") ?? null;
                    const isArchivedDrawer = wikiIdForDrawer
                      ? fm.archivedIdSet.has(wikiIdForDrawer)
                      : false;
                    return (
                      <WikiContextDrawer
                        wikiMeta={fm.activeDoc.wikiMeta}
                        noteIndex={fm.noteIndex}
                        mediaIndex={fm.mediaIndex}
                        archived={isArchivedDrawer}
                        onNavigateNote={(noteId: string) => {
                          // WikiBanner と同じく SidePeek で開く（ref 未登録時は全画面遷移）。
                          const openSidePeek = openSidePeekRef.current;
                          if (openSidePeek) {
                            openSidePeek(noteId);
                            return;
                          }
                          navigateToNote(noteId);
                        }}
                        onOpenMemo={handleOpenMemoSource}
                        onClearWorldValidity={
                          featureFlags.worldGrounding && wikiIdForDrawer
                            ? () => void handleClearWorldValidity(wikiIdForDrawer)
                            : undefined
                        }
                        wikiId={wikiIdForDrawer ?? undefined}
                        allWikiMetas={fm.wikiMetas}
                        worldGroundingEnabled={featureFlags.worldGrounding ?? true}
                        onRunSourceCheck={
                          aiUiEnabled && wikiIdForDrawer ? () => void sourceCheck.runOne(wikiIdForDrawer) : undefined
                        }
                        onDismissSourceCheck={
                          wikiIdForDrawer ? () => void sourceCheck.dismiss(wikiIdForDrawer) : undefined
                        }
                        onClearSourceCheck={
                          wikiIdForDrawer ? () => void sourceCheck.clear(wikiIdForDrawer) : undefined
                        }
                        onOpenSourceCheckSource={(sourceId, blockId, at) => handleOpenSourceCheckSource(sourceId, blockId, undefined, at)}
                        sourceCheckSourceTitles={
                          fm.activeDoc.wikiMeta.sourceCheck
                            ? resolveSourceCheckTitles(fm.activeDoc.wikiMeta.sourceCheck.entries, {
                                noteIndex: fm.noteIndex,
                                mediaIndex: fm.mediaIndex,
                                wikiMetas: fm.wikiMetas,
                              })
                            : undefined
                        }
                        sourceCheckStale={activeDocSourceCheckStale}
                        sourceCheckRunning={
                          (wikiIdForDrawer !== null && sourceCheck.runningDocId === wikiIdForDrawer) ||
                          sourceCheck.batchRunning
                        }
                        onWriteRationale={openRationalePromptForWiki}
                        onUpdateWikiMeta={
                          wikiIdForDrawer
                            ? (patch) => void updateWikiMetaPatch(wikiIdForDrawer, patch)
                            : undefined
                        }
                      />
                    );
                  })()
                : undefined
            }
            archived={(() => {
              const rawId = fm.activeFileId?.replace(/^(wiki|skill):/, "");
              return rawId ? fm.archivedIdSet.has(rawId) : false;
            })()}
            onRestoreFromArchive={(() => {
              const rawId = fm.activeFileId?.replace(/^(wiki|skill):/, "");
              // 復元後はそのまま開いたままにする（archivedIdSet 更新でバナーが消え編集可に戻る）
              return rawId ? () => fm.handleRestoreFromArchive(rawId) : undefined;
            })()}
            isArchived={(noteId: string) => fm.archivedIdSet.has(noteId.replace(/^(wiki|skill):/, ""))}
            onRestoreArchivedById={(noteId: string) => fm.handleRestoreFromArchive(noteId.replace(/^(wiki|skill):/, ""))}
            trashed={(() => {
              const rawId = fm.activeFileId?.replace(/^(wiki|skill):/, "");
              return rawId ? fm.trashedIdSet.has(rawId) : false;
            })()}
            onRestoreFromTrash={(() => {
              const rawId = fm.activeFileId?.replace(/^(wiki|skill):/, "");
              // 復元後はそのまま開いたままにする（trashedIdSet 更新でバナーが消え編集可に戻る）
              return rawId ? () => fm.handleRestore(rawId) : undefined;
            })()}
            isTrashed={(noteId: string) => fm.trashedIdSet.has(noteId.replace(/^(wiki|skill):/, ""))}
            onRestoreTrashedById={(noteId: string) => fm.handleRestore(noteId.replace(/^(wiki|skill):/, ""))}
            peekNoteActions={peekNoteActions}
            // 保存先（ノート / Wiki / Skill）はエディタが開いた時点で決めて渡す（EditorSaveTarget）
            onSave={fm.saveEditorDoc}
            canFlushOnUnmount={fm.shouldFlushEditor}
            saveRetrySignal={fm.editorSaveRetrySignal}
            onDeriveNote={fm.handleDeriveNote}
            onCreatePlanNote={preciseUiEnabled ? handleCreatePlanFromChat : undefined}
            onCreateLinkedNote={fm.handleCreateLinkedNote}
            onDeriveWholeNote={fm.handleDeriveWholeNote}
            // スキルでは「版から派生」は不自然（新ノートができてしまう）ので出さず、
            // 代わりに「この版に戻す」を出す。ノートは従来どおり派生のみ。
            onDeriveSnapshot={fm.activeDoc?.source === "skill" ? undefined : fm.handleDeriveFromSnapshot}
            // ナレッジのページを開いているときだけ、履歴パネルに保守の操作の節を出す
            maintenance={
              fm.activeFileId?.startsWith("wiki:")
                ? { binding: maintenanceListBinding, wikiId: fm.activeFileId.slice("wiki:".length) }
                : undefined
            }
            onRestoreSnapshot={fm.activeDoc?.source === "skill" ? async (snapshotId: string) => {
              const skillId = fm.activeFileId?.replace("skill:", "");
              const current = fm.activeDoc;
              if (!skillId || !current) return;
              // 新しい版のアプリが保存したページは、版に戻さない（戻すと番号が版のものになり、関所をすり抜ける）
              if (isNewerDocumentVersion(current)) {
                alert(tStatic("noteVersionGate.notChanged"));
                return;
              }
              if (!(await confirmAction(t("version.restoreConfirm"), { destructive: true }))) return;
              try {
                const provider = getActiveProvider();
                const snapDoc = await loadSnapshot(provider, snapshotId);
                if (!snapDoc) return;
                // 新しい版のアプリが残した版は戻さない（この版は形を知らない）
                if (isNewerDocumentVersion(snapDoc)) {
                  alert(tStatic("noteVersionGate.notChanged"));
                  return;
                }
                let restored = buildRestoredDocument(current, snapDoc);
                const email = await provider.getUserEmail() ?? undefined;
                const author = loadAuthorIdentity() ?? undefined;
                restored = await recordRevision(restored, current.pages[0] ?? null, "snapshot_restore", { force: true, email, author });
                await fm.handleSaveSkillFile(skillId, restored, { skipKnowledgeSchemaRevision: true });
                // cache は保存で更新済みなので、開き直しでエディタを新内容で再マウントする
                fm.handleOpenSkillFile(skillId);
              } catch (e) {
                console.error("版の復元に失敗:", e);
              }
            } : fm.activeDoc?.source === "ai" ? async (snapshotId: string) => {
              // Wiki（ナレッジページ）の復元。AI 書き換え前の自動スナップショットを
              // ワンクリックで戻せるようにする経路（スキルと同じ形。§version-snapshots/ai-rewrite.ts）。
              const wikiId = fm.activeFileId?.replace("wiki:", "");
              const current = fm.activeDoc;
              if (!wikiId || !current) return;
              if (isNewerDocumentVersion(current)) {
                pushMaintenanceNotice("error", tStatic("noteVersionGate.notChanged"));
                return;
              }
              if (!(await confirmAction(t("version.restoreConfirm"), { destructive: true }))) return;
              // 保守の操作の記録（restore_version）。写しは op.save が保存の直前に取る
              let run: MaintenanceRunHandle | undefined;
              let op: MaintenanceOperationHandle | undefined;
              try {
                const provider = getActiveProvider();
                const snapDoc = await loadSnapshot(provider, snapshotId);
                if (!snapDoc) {
                  pushMaintenanceNotice("error", tStatic("maintenance.restoreFailed"));
                  return;
                }
                // 新しい版のアプリが残した版は戻さない（この版は形を知らない）。保守の記録を始める前に止める
                if (isNewerDocumentVersion(snapDoc)) {
                  pushMaintenanceNotice("error", tStatic("noteVersionGate.notChanged"));
                  return;
                }
                let restored = buildRestoredDocument(current, snapDoc);
                const email = await provider.getUserEmail() ?? undefined;
                const author = loadAuthorIdentity() ?? undefined;
                restored = await recordRevision(restored, current.pages[0] ?? null, "snapshot_restore", { force: true, email, author });
                run = await beginMaintenanceRun("restore_version");
                const restoreOp = (op = await run.beginOperation({
                  kind: "restore_version",
                  subject: { wikiId, title: current.title },
                }));
                // activityType 未指定で保存（人間操作の復元は snapshotBeforeAiRewrite の対象外）
                await restoreOp.save(wikiId, restored);
                // 閉じてから記録の有無を見る（記録されていれば通知に「取り消す」を付ける）
                const done = await restoreOp.end();
                // cache は保存で更新済みなので、開き直しでエディタを新内容で再マウントする
                fm.handleOpenWikiFile(wikiId);
                wikiLog.append(
                  "restore",
                  [wikiId],
                  `Restored "${current.title}" to an earlier version`,
                  done.recorded ? { runId: done.runId, operationIds: [done.operationId] } : undefined,
                ).catch(() => {});
                pushMaintenanceNotice(
                  "success",
                  tStatic("maintenance.op.restore_version", { title: current.title }),
                  done.recorded ? maintenanceUndoAction({ runId: done.runId, operationId: done.operationId }) : undefined,
                );
              } catch (e) {
                console.error("版の復元に失敗:", e);
                // 黙って終わらせず理由を見せる（保存中・保存の失敗・控えが書けなかったは専用の文言）
                pushMaintenanceNotice(
                  "error",
                  isMaintenanceWriteError(e) ? describeMaintenanceError(e) : tStatic("maintenance.restoreFailed"),
                );
              } finally {
                await endMaintenanceSafely(op, run);
              }
            } : undefined}
            derivingDisabled={fm.deriving}
            onDeleteNote={fm.activeFileId && fm.activeDoc?.source !== "ai" ? async () => {
              const id = fm.activeFileId!;
              if (fm.rawNoteIndex) {
                const refs = findIncomingReferences(fm.rawNoteIndex, id);
                if (refs.length > 0) {
                  const ok = await confirmAction(
                    t("nav.refsTrashWarn", { count: String(refs.length) }),
                    { destructive: true },
                  );
                  if (!ok) return;
                }
              }
              fm.handleDelete(id);
              router.navigate({ view: "home" });
            } : undefined}
            onArchiveNote={fm.activeFileId && fm.activeDoc?.source !== "ai" ? () => {
              // アーカイブは派生リンクを守るのが目的なので、削除と違い参照警告は出さない。
              const id = fm.activeFileId!;
              fm.handleArchiveNote(id);
              router.navigate({ view: "home" });
            } : undefined}
            onAiDeriveNote={async (doc) => {
              // 派生先ノートは SidePeek で開く（@mention / ノートリンク経路と同じ）。
              // ref が登録されていない（NoteEditorInner 未マウント等）場合は全画面遷移にフォールバック。
              const newFileId = await fm.handleAiDeriveNote(doc);
              const openSidePeek = openSidePeekRef.current;
              if (openSidePeek) {
                openSidePeek(newFileId);
              } else {
                navigateToNote(newFileId);
              }
              return newFileId;
            }}
            onCreateKnowledgeNote={aiUiEnabled ? async (doc, kind) => {
              // R2 / Loop M2: AI 回答を 知見(claim) / 洞察(atom) として手動取り込み。
              // handleCreateWikiFile が PROV リビジョン記録まで行う。洞察は他の
              // atomize 経路（自動/手動 discovery）と分類を揃えて wiki_atomize にする。
              const newId = await fm.handleCreateWikiFile(doc, {
                activityType: kind === "atom" ? "wiki_atomize" : "wiki_ingest",
              });
              embedWikiSections(newId, doc).catch(() => {});
              wikiLog.append("ingest", [newId], `${kind}: "${doc.title}"`).catch(() => {});
              // 取り込んだノートは SidePeek で開いて即確認できるようにする。
              const openSidePeek = openSidePeekRef.current;
              if (openSidePeek) openSidePeek(`wiki:${newId}`);
              return newId;
            } : undefined}
            onCreateAnswerNote={aiUiEnabled ? async (doc) => {
              // チャットの回答をナレッジ層の「回答」ページとして保存する。
              // handleCreateWikiFile が PROV リビジョン記録まで行う（トピックと同じ wiki_ingest）。
              const newId = await fm.handleCreateWikiFile(doc, {
                activityType: "wiki_ingest",
                sources: doc.wikiMeta?.derivedFromNotes ?? [],
              });
              embedWikiSections(newId, doc).catch(() => {});
              wikiLog.append("ingest", [newId], `answer: "${doc.title}"`).catch(() => {});
              return newId;
            } : undefined}
            onNavigateNote={navigateToNote}
            onOpenMedia={(fileId: string) => {
              // ノート右パネルのグラフから素材ノードクリック → Material gallery に切り替え
              // て該当 fileId を Full view で開く（旧 blob: open に代わる導線）。
              const target = fm.mediaIndex?.media.find((m) => m.fileId === fileId);
              if (!target) {
                console.error("メディアが見つかりません:", fileId);
                return;
              }
              const seqBefore = router.getSeq();
              fm.setActiveAssetType(displayTypeOf(target));
              // ノートから開いた全画面。閉じるとノートへ戻る（AssetGalleryView の onExitFullToNote）
              setFocusedMaterial({ fileId, fullMode: true, fromNote: true });
              router.navigate({ view: "assets", mediaType: displayTypeOf(target) });
              // 履歴が積まれたときだけノートへ戻れる（同じ URL の差し替えなら戻り先が無い）
              noteSeqBeforeFullRef.current = router.getSeq() > seqBefore ? seqBefore : null;
            }}
            onOpenMemoSource={handleOpenMemoSource}
            getCachedDoc={fm.getCachedDoc}
            onRefreshFiles={fm.refreshFiles}
            saving={fm.saving}
            files={fm.files}
            noteGraphData={fm.noteGraphData}
            lineageTree={fm.lineageTree}
            lineageSources={fm.lineageSources}
            sourceDoc={fm.sourceDoc}
            onSourceDocChange={fm.setSourceDoc}
            noteIndex={fm.noteIndex}
            rawNoteIndex={fm.rawNoteIndex}
            uploadFile={fm.handleUploadMedia}
            uploadAsset={fm.handleUploadAsset}
            archiveUnusedMedia={fm.archiveUnusedMedia}
            mediaIndex={fm.mediaIndex}
            onAddUrlBookmark={fm.handleAddUrlBookmark}
            pendingMemoInsert={pendingMemoInsert}
            mobileInbox={mobileInboxBinding}
            onRecordMemoUsage={capture.handleRecordUsage}
            onMemoInserted={() => {
              if (!pendingMemoInsert) return;
              const { captureId, deleteAfter } = pendingMemoInsert;
              // usedIn を記録
              if (fm.activeFileId && fm.activeDoc) {
                capture.handleRecordUsage(captureId, fm.activeFileId, fm.activeDoc.title);
              }
              // 削除オプション
              if (deleteAfter) {
                capture.handleDeleteCapture(captureId);
              }
              setPendingMemoInsert(null);
            }}
            captureIndex={capture.captureIndex}
            onCreateNoteMemo={async (text, block, folder, generatedBy) => {
              // 右パネル「Memos」タブ / ブロックメニュー「メモ」/ 書式ツールバーの「メモ」からの新規メモ。
              // sourceNote にノートの fileId とタイトルスナップショットを付与する。
              // block があればブロック紐付け（blockId + テキスト抜粋）も記録する。
              // 保存に失敗したら reject する（書く欄・ダイアログが書いた文を残す。知らせは右下のピル）
              if (!fm.activeFileId) return;
              // wiki: / skill: の接頭辞は外して保存する（メモパネル・紐付けの照合は接頭辞なしの id で行う）
              const ok = await saveMemo(text, block?.asset, {
                fileId: stripDocKeyPrefix(fm.activeFileId),
                title: fm.activeDoc?.title,
                ...(block
                  ? { blockId: block.blockId, blockText: block.blockText }
                  : {}),
              }, folder, { toastOnSuccess: Boolean(block), generatedBy });
              if (!ok) throw new Error("memo save failed");
            }}
            onSaveSelectionMemo={saveSelectionMemo}
            onCreateAssetMemo={(text, asset, block) => {
              // ノート上の素材ブロックの印の小窓から。素材とブロックの両方に付ける
              // （ノートが未保存で fileId が無いときは素材だけ）
              return createAssetMemo(
                asset,
                text,
                block && fm.activeFileId
                  ? {
                      fileId: stripDocKeyPrefix(fm.activeFileId),
                      title: fm.activeDoc?.title,
                      blockId: block.blockId,
                      blockText: block.blockText,
                    }
                  : undefined,
              );
            }}
            onCreateEdgeMemo={async (text, edge, generatedBy) => {
              // 作業手順・工程グラフの線（つながり）の小窓から。線を含むノートの出典（sourceNote）と
              // 線の両端（sourceEdge）を付けて保存する。保存に失敗したら reject する（書く欄が文を残す）
              if (!fm.activeFileId) return;
              const { sourceNote, sourceEdge } = memoTargetToSources({
                kind: "edge",
                fileId: stripDocKeyPrefix(fm.activeFileId),
                title: fm.activeDoc?.title,
                edge,
              });
              const ok = await saveMemo(text, undefined, sourceNote, undefined, { sourceEdge, generatedBy });
              if (!ok) throw new Error("memo save failed");
            }}
            onCreateMemoOnNote={async (text, note, generatedBy) => {
              // 工程グラフの箱（工程ノート）へのメモ。付け先はそのノート（接頭辞は外す）。保存に失敗したら reject
              const ok = await saveMemo(text, undefined, {
                fileId: stripDocKeyPrefix(note.fileId),
                ...(note.title ? { title: note.title } : {}),
              }, undefined, { generatedBy });
              if (!ok) throw new Error("memo save failed");
            }}
            memoContextRef={noteMemoContextRef}
            onDeleteNoteMemo={capture.handleDeleteCapture}
            onEditorRef={(editor) => { noteEditorRef.current = editor; }}
            isWikiDoc={fm.activeDoc?.source === "ai"}
            aiAvailable={aiAvailable ?? false}
            agentConfigured={agentConfigured}
            onOpenComposer={openComposerFromEditor}
            onOpenIntake={intake.openIntake}
            composerSubmitRef={composerSubmitRef}
            onPeekSaved={fm.reindexNoteFromDoc}
            onPropagateMentionRename={fm.propagateMentionRename}
            openSidePeekRef={openSidePeekRef}
            onSidePeekChange={openPeek}
            openMaterialPeekRef={openMaterialPeekRef}
            composerCitationRef={composerCitationRef}
            composerInsertSharedRef={composerInsertSharedRef}
            insertMeetingBlockRef={insertMeetingBlockRef}
            chatRunApplyRef={chatRunApplyRef}
            skillPrompts={getChatSkillPrompts()}
            onIngestToWiki={standardUiEnabled && fm.activeDoc?.source !== "ai" ? () => {
              if (!fm.activeFileId || !fm.activeDoc) return;
              enqueueIngest(fm.activeFileId, fm.activeDoc.title, fm.activeDoc);
            } : undefined}
            onIngestChat={standardUiEnabled ? handleIngestChat : undefined}
            provWikiEntities={provWikiEntities}
            onExportPlanProv={(doc) => void handleExportPlanProv(doc)}
          />
          </>
        )}
        {/* Ingest トースト通知 */}
        {/* 共有まわりの短い案内（取り込みの宛先ノートが手元に無かった等）。
            版トーストと同じ見え方・置き場所にする */}
        {sharedNotice && (
          <div
            className="pointer-events-none fixed bottom-6 right-6 z-[300] flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md"
            role="status"
            data-testid="shared-notice"
          >
            {sharedNotice}
          </div>
        )}
        <OpenedCopyNotice
          mediaIndex={fm.mediaIndex ?? null}
          uploadAsset={fm.handleUploadAsset}
          patchMediaEntry={fm.patchMediaEntry}
          countExtraRefs={countOpenedCopyExtraRefs}
        />
        <MaterialOfferNoticeView
          offers={intake.open ? [] : materialOffers.noticeOffers}
          pasteToNote={materialOffers.pasteToNote}
          onPasteToNoteChange={materialOffers.setPasteToNote}
          busy={materialOffers.busy}
          result={materialOffers.result}
          onAccept={materialOffers.accept}
          onDecline={materialOffers.decline}
          onLater={materialOffers.later}
          onOpenIntake={intake.openIntake}
        />
        <IngestToast
          state={ingestToast}
          onDismiss={() => setIngestToast(null)}
          onStop={() => {
            // 進行中の抽出・fetch をすべて切る（→ サーバー側の LLM 呼び出しも止まる）。
            // 残りのキューは processIngestQueue 側が signal.aborted を見て畳む。
            ingestAbortRef.current.forEach((controller) => controller.abort());
          }}
        />
        {asterismExportItems && (
          <AsterismExportDialog
            items={asterismExportItems}
            asterism={loadSettings().asterism}
            onExport={runAsterismExport}
            onOpenSettings={() => { setAsterismExportItems(null); setSettingsInitialTab("ai"); setSettingsInitialSection("asterism"); setShowSettings(true); }}
            onCancel={() => setAsterismExportItems(null)}
          />
        )}
        {frameBackfillConfirm && (
          <FrameBackfillConfirmDialog
            count={frameBackfillConfirm.count}
            modelName={getStandardModelName() || undefined}
            onStart={() => void startFrameBackfill()}
            onCancel={() => setFrameBackfillConfirm(null)}
          />
        )}
        {frameBackfillResult && (
          <FrameBackfillResultDialog result={frameBackfillResult} onClose={() => setFrameBackfillResult(null)} />
        )}
        {/* AI が書き換えるかもしれない MCP の道具を呼ぶ前の確認（どのチャットからでもここに出る） */}
        <ToolApprovalHost />
        {/* 理由を書くパネルは中央ダイアログ。背景クリック・Esc で閉じる（閉じても何も書かれない） */}
        {rationalePrompt && (
          <DecisionRationaleDialog
            items={rationalePrompt.items}
            onSubmit={submitRationaleFromPanel}
            onClose={() => setRationalePrompt(null)}
          />
        )}
        {/* 派生ノート作成中のオーバーレイ */}
        {fm.deriving && (
          <div className="absolute inset-0 bg-background/80 flex items-center justify-center z-50">
            <div className="text-center space-y-2">
              <div className="text-sm font-medium text-foreground">{t("derive.creating")}</div>
              <div className="text-xs text-muted-foreground">{t("derive.savingToDrive")}</div>
            </div>
          </div>
        )}
      </main>
      {!graphLineageSideBySide && renderListSidePeek({ inline: false, floating: false })}
      {/* テンプレート一覧のピーク（読み取り専用）。ノートではないので、保存・別ウィンドウ・
          ⋯ の操作は出さない。拡大は、自分のものは編集画面・公式と共有は全画面の閲覧画面へ */}
      {showTemplateList && templatePeek && (
        <ListSidePeekBoundary onClose={() => void openTemplatePeek(null)}>
          {/* 共有テンプレートはほかの人の中身。道具の画面と図は押すまで読み込まない */}
          <McpAppAutoLoadContext.Provider value={templatePeek.src.kind !== "shared"}>
          <DiagramAutoLoadContext.Provider value={templatePeek.src.kind !== "shared"}>
          <AiAssistantProvider aiAvailable={false}>
            <SidePeek
              key={templatePeekId(templatePeek.src)}
              noteId={templatePeekId(templatePeek.src)}
              cachedDoc={templatePeek.loaded.doc}
              onClose={() => void openTemplatePeek(null)}
              onNavigate={() => expandTemplatePeek(templatePeek.src)}
              mediaIndex={fm.mediaIndex ?? null}
              noteIndex={fm.noteIndex ?? null}
              readOnlyNotice={
                <TemplatePeekNotice
                  kind={templatePeek.src.kind}
                  busy={templateViewBusy}
                  onCreateNote={() => void createNoteFromTemplateSource(templatePeek.src)}
                  onEdit={templatePeek.src.kind === "user" ? () => expandTemplatePeek(templatePeek.src) : undefined}
                  onDuplicate={
                    templatePeek.src.kind !== "user" && isUserTemplateSupported(getActiveProvider())
                      ? () => void duplicateTemplateSource(templatePeek.src as TemplateViewSource)
                      : undefined
                  }
                />
              }
            />
          </AiAssistantProvider>
          </DiagramAutoLoadContext.Provider>
          </McpAppAutoLoadContext.Provider>
        </ListSidePeekBoundary>
      )}
      {/* 一覧・全体グラフ用の素材サイドピーク（NoteEditorInner 外で表示） */}
      {/* フォルダの右クリックメニュー（名前の変更・削除）。
          実体はタグなので、どちらも全ノートの noteContexts の書き換えに落ちる。 */}
      {folderMenu && (
        <FolderMenu
          path={folderMenu.path}
          name={folderMenu.name}
          noteCount={folderMenu.noteCount}
          position={folderMenu.position}
          initialMode={folderMenu.initialMode}
          onClose={() => setFolderMenu(null)}
          // 予約フォルダ「計画」（またはその子）は改名・削除の項目自体を出さない
          // （復元できない「所属」を戻す仕組みを作るより軽い。§2.1）
          onRename={(from, to) => void renameFolderEverywhere(from, to)}
          onDelete={(path) => void deleteFolderEverywhere(path)}
        />
      )}
      {listMaterialPeekEntry && (
        <MaterialSidePeek
          noteFolderLookup={noteFolderLookup}
          onEditFolders={fm.editMediaContexts}
          entry={listMaterialPeekEntry}
          focus={listMaterialPeekFocus?.fileId === listMaterialPeekEntry.fileId ? listMaterialPeekFocus.focus : undefined}
          onClose={() => setListMaterialPeekEntry(null)}
          mediaIndex={fm.mediaIndex ?? null}
          onExpandOffice={handleExpandOfficeEntry}
          onExcelToCalcNote={async (entry) => {
            const res = await handleExcelToCalcNote(entry);
            // 作ったノートへ移るので、素材のピークは閉じる
            if (res.ok) setListMaterialPeekEntry(null);
            return res;
          }}
          captureIndex={capture.captureIndex}
          onCreateMemo={(entry, text) => createAssetMemo({ fileId: entry.fileId, type: entry.type }, text)}
          onOpenMemo={handleOpenMemoSource}
          onSaveSelectionAsMemo={listPeekUrlUnregistered ? undefined : (source) => { void saveSelectionMemo(source); }}
          onRegisterAsset={listPeekUrlUnregistered ? handleRegisterUrlFromListPeek : undefined}
          // 名前変更は登録済みの素材だけ（未登録 URL の仮エントリは保存先が無い）。
          // ピークのエントリは開いた時点の写しなので、変えた名前を写しにも入れる
          onRename={
            fm.mediaIndex?.media.some((m) => m.fileId === listMaterialPeekEntry.fileId)
              ? async (entry, newName) => {
                  await handleRenameMediaWithBlockSync(entry, newName);
                  setListMaterialPeekEntry((prev) =>
                    prev && prev.fileId === entry.fileId ? { ...prev, name: newName } : prev,
                  );
                }
              : undefined
          }
          onToggleFull={
            // 登録済み素材のみ Full view へ昇格できる（アドホック URL entry は gallery に実体が無い）
            fm.mediaIndex?.media.some((m) => m.fileId === listMaterialPeekEntry.fileId)
              ? () => {
                  const target = fm.mediaIndex?.media.find(
                    (m) => m.fileId === listMaterialPeekEntry.fileId,
                  );
                  if (!target) return;
                  setListMaterialPeekEntry(null);
                  closeAllViews();
                  fm.setActiveAssetType(displayTypeOf(target));
                  setFocusedMaterial({ fileId: target.fileId, fullMode: true });
                  router.navigate({ view: "assets", mediaType: displayTypeOf(target) });
                }
              : undefined
          }
          noteTitleOf={noteTitleOf}
          onOpenNoteInSidePeek={(noteId) => {
            // 素材ピーク内の利用ノードクリック → ノートの SidePeek に切り替える
            setListMaterialPeekEntry(null);
            openListPeek(noteId);
          }}
          onNavigateNote={(noteId) => {
            // MediaUsage.noteId は Wiki の場合 `wiki:{id}` prefix で格納されている。
            navigateToNote(noteId);
          }}
        />
      )}
      {showReleaseNotes && (
        <ReleaseNotesPanel onClose={() => setShowReleaseNotes(false)} />
      )}
      {/* ブラウザ拡張機能からの接続の申し込み（Web クリップの承認するペアリング） */}
      {webClipReady && <WebClipPairingPrompt />}
      {bulkShareTargets && (() => {
        const bulkRoot = getSharedRoot();
        const bulkAuthor = loadAuthorIdentity();
        if (!bulkRoot || !bulkAuthor) return null;
        return (
          <BulkShareModal
            targets={bulkShareTargets}
            deps={{
              root: bulkRoot,
              author: bulkAuthor,
              blobRoot: getBlobRoot() ?? undefined,
              // 対象は保存済みドキュメント（開いている未保存編集は含まれない）
              loadNote: async (id) => {
                try {
                  return await getActiveProvider().loadFile(id);
                } catch {
                  return null;
                }
              },
              saveNote: fm.handleSaveNoteById,
              loadKnowledge: async (id) => {
                try {
                  return (await getActiveProvider().loadWikiFile?.(id)) ?? null;
                } catch {
                  return null;
                }
              },
              saveKnowledge: (id, doc) => fm.handleSaveWikiFile(id, doc),
              // 素材はインデックスが最新の実体（storage から読み直さない）
              loadMedia: (fileId) =>
                fm.mediaIndex?.media.find((m) => m.fileId === fileId) ?? null,
              // 単体共有（MaterialActionsMenu）と同じ書き戻し関数・同じフォルダ導出表を使う
              saveMediaSharedRef: fm.handleUpdateMediaSharedRef,
              noteFolderLookup,
              // 読める写しの来歴に使う索引（単発の共有と同じもの）
              noteIndex: fm.rawNoteIndex ?? fm.noteIndex ?? null,
              mediaIndex: fm.mediaIndex?.media ?? null,
            }}
            onClose={(didShareAny) => {
              if (didShareAny) notifySharedLibraryChanged();
              setBulkShareTargets(null);
            }}
          />
        );
      })()}
      <WelcomeDialog />
      <ExportBundleHost target={exportTarget} onClose={() => setExportTarget(null)} />
      <SettingsModal
        isOpen={showSettings}
        initialTab={settingsInitialTab}
        initialSection={settingsInitialSection}
        onClose={() => {
          setShowSettings(false);
          setSettingsInitialTab(undefined);
          setSettingsInitialSection(undefined);
          void checkAiReadiness();
          setExperimentalFlags(loadSettings().experimental);
          setFeatureFlags(loadSettings().features ?? { insights: true, worldGrounding: true });
          setTierFlags({ standard: isStandardTierEnabled(), precise: isPreciseTierEnabled() });
        }}
        knowledgePageCount={fm.wikiFiles.length}
        bulkBodyWidth={{ countTargets: fm.countBulkBodyWidthTargets, run: fm.bulkChangeBodyWidth }}
        onReembedAllWikis={async (onProgress) => {
          // 全 Wiki を順次 embed し直す。キャッシュにない wiki は storage から読み出す。
          const { getActiveProvider } = await import("./lib/storage/registry");
          const provider = getActiveProvider();
          const total = fm.wikiFiles.length;
          let successCount = 0;
          let failCount = 0;
          for (let i = 0; i < total; i++) {
            const wf = fm.wikiFiles[i];
            try {
              let doc = fm.getCachedDoc(`wiki:${wf.id}`);
              if (!doc && provider.loadWikiFile) {
                doc = await provider.loadWikiFile(wf.id);
              }
              if (doc) {
                await embedWikiSections(wf.id, doc);
                successCount++;
              } else {
                failCount++;
                console.warn(`re-embed: doc not found for ${wf.id}`);
              }
            } catch (e) {
              failCount++;
              console.warn(`re-embed failed for ${wf.id}`, e);
            }
            onProgress(i + 1, total);
          }
          console.log(`Re-embed complete: ${successCount} success / ${failCount} failed / ${total} total`);
        }}
      />
      {/* 投入口: 既存資料の一括持ち込み。4 面（サイドバー・空ノートのチップ・一覧と素材の空状態・どこでもドロップ）がすべてここを開く */}
      <IntakeDropOverlay visible={intakeDragActive} />
      <IntakeModal
        open={intake.open}
        state={intake.state}
        dragActive={intakeDragActive}
        onClose={handleIntakeClose}
        onFilesSelected={(files, _source, extra) => void intake.run(files, extra)}
        offers={
          materialOffers.offers.length > 0 || chartOffers.offers.length > 0 || instrumentRuns.groups.length > 0 ? (
            <>
              <InstrumentRunSection
                groups={instrumentRuns.groups}
                busy={instrumentRuns.busy}
                onAdopt={(group) => void handleAdoptInstrumentGroup(group)}
                onDismiss={(group) => void instrumentRuns.dismiss(group)}
                notices={instrumentNotices}
              />
              {materialOffers.offers.length > 0 && (
                <MaterialOfferSection
                  offers={materialOffers.offers}
                  pasteToNote={materialOffers.pasteToNote}
                  onPasteToNoteChange={materialOffers.setPasteToNote}
                  busy={materialOffers.busy}
                  onAccept={materialOffers.accept}
                  onDecline={materialOffers.decline}
                  onAcceptAll={materialOffers.acceptAll}
                  expireDays={OFFER_EXPIRE_DAYS}
                />
              )}
              <ChartOfferSection
                offers={chartOffers.offers}
                onSettled={(id) => void chartOffers.remove(id)}
                onOpenNote={(noteId) => {
                  intake.closeIntake();
                  navigateToNote(noteId);
                }}
                expireDays={CHART_OFFER_EXPIRE_DAYS}
              />
            </>
          ) : undefined
        }
        conversation={{
          state: conversationIntake.state,
          section: conversationIntake.section,
          onSectionChange: conversationIntake.setSection,
          onToggle: conversationIntake.toggle,
          onToggleAll: conversationIntake.toggleAll,
          onImport: () => void conversationIntake.startImport(),
          onRetry: conversationIntake.retry,
          onViewMaterials: () => {
            intake.closeIntake();
            conversationIntake.reset();
            // サイドバーから素材の種類を開くのと同じ経路
            closeAllViews();
            fm.setActiveAssetType("conversation");
            setSidebarOpen(false);
            router.navigate({ view: "assets", mediaType: "conversation" });
          },
          offer: standardUiEnabled && conversationOfferEntries && conversationIntake.state.kind === "done"
            ? {
                total: conversationIntake.state.importedIds.length,
                candidates: conversationOfferEntries.length,
                leftOut: conversationOfferLeftOut,
                onIngest: () => {
                  intake.closeIntake();
                  conversationIntake.reset();
                  void ingestMediaEntries(conversationOfferEntries);
                },
              }
            : undefined,
        }}
        onSearch={() => { intake.closeIntake(); showNoteList(); setFocusSearchSignal((n) => n + 1); }}
        onShowGraph={() => { intake.closeIntake(); showGlobalGraphView(); }}
        onAskAi={() => { intake.closeIntake(); composer.openComposer(); }}
        onSetupAi={() => {
          intake.closeIntake();
          window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }));
        }}
        onIngestAll={standardUiEnabled ? (noteIds, mediaFileIds) => {
          intake.closeIntake();
          handleIntakeIngestAll(noteIds, mediaFileIds);
        } : undefined}
        onOpen={(target) => {
          intake.closeIntake();
          if (target.kind === "note") {
            handleComposerNoteSelect(target.id, undefined);
            return;
          }
          // 取り込み直後は fm.mediaIndex の再描画が追いついていないことがあるので、最新の索引から引く。
          // ノートを開いていれば横のピーク、そうでなければ素材ギャラリーで右に開く（Cmd+K の素材行と同じ）
          const entry = (getLatestMediaIndex() ?? fm.mediaIndex)?.media.find((m) => m.fileId === target.id);
          if (entry) handleComposerMediaOpenInPeek(entry);
        }}
      />
      {/* 投入口が持ち込んだ画像の文字読み取り。取り込み完了後に裏で走る分の進行表示。
          ノート内自動 OCR のトースト（autoOcr.toast）と同時に出ることがあるため、
          重ならないよう一段上にずらす */}
      <OcrToast state={intakeOcr.toast} stacked />
      <InboxTranscribeToast state={inboxTranscribeToast} onDismiss={() => setInboxTranscribeToast(null)} />
      {/* 会議の録音: 開始確認・完了トースト。録音中の表示は左ナビ（デスクトップのみ） */}
      <MeetingRecorderMount
        insertBlock={insertMeetingBlock}
        createNote={createMeetingNote}
      />
      <Composer
        open={composer.open}
        mode={composer.mode}
        onModeChange={composer.setMode}
        prompt={composerPrompt}
        onPromptChange={setComposerPrompt}
        onSubmit={handleComposerSubmit}
        onClose={composer.closeComposer}
        discoveryCards={composerDiscoveryCards}
        onDiscoveryCardSelect={handleComposerCardSelect}
        noteIndex={fm.noteIndex ?? null}
        onNoteSelect={handleComposerNoteSelect}
        mediaIndex={fm.mediaIndex ?? null}
        onMediaSelect={handleComposerMediaSelect}
        onMediaOpenInPeek={composerCanOpenInPeek ? handleComposerMediaOpenInPeek : undefined}
        captures={capture.captureIndex?.captures ?? null}
        onMemoSelect={handleComposerMemoSelect}
        onSharedSelect={handleComposerSharedSelect}
        onSharedInsertCitation={handleComposerSharedInsertCitation}
        canInsertCitation={composerCanInsertCitation}
        onNoteOpenInPeek={composerCanOpenInPeek ? handleComposerNoteOpenInPeek : undefined}
        canOpenNoteInPeek={canOpenComposerNoteInPeek}
        citationCount={composerCitationCount}
        canAskAi={composerCanAskAi}
        onSeeInRecords={(query) => {
          setComposerPrompt("");
          composer.closeComposer();
          closeAllViews();
          setRecordsQuery(query);
          setShowRecords(true);
          setSidebarOpen(false);
          router.navigate({ view: "records" });
        }}
      />
      {showNewSkillDialog && (
        <SkillDialog
          mode="create"
          onClose={() => setShowNewSkillDialog(false)}
          onSubmit={async ({ title, description, availableForIngest, language }) => {
            const doc = buildSkillDocument(title, description, "", availableForIngest, language ? { language } : undefined);
            const newId = await fm.handleCreateSkillFile(doc);
            setShowNewSkillDialog(false);
            setShowSkillList(false);
            fm.handleOpenSkillFile(newId);
          }}
        />
      )}
      {editingSkillId && (() => {
        const id = editingSkillId;
        const meta = fm.skillMetas.get(id);
        if (!meta) return null;
        return (
          <SkillDialog
            mode="edit"
            systemSkillId={meta.systemSkillId}
            initial={{
              title: meta.title,
              description: meta.description,
              availableForIngest: meta.availableForIngest,
              language: meta.language,
            }}
            onClose={() => setEditingSkillId(null)}
            onSubmit={async (values) => {
              await fm.handleUpdateSkillMeta(id, values);
              setEditingSkillId(null);
            }}
          />
        );
      })()}
      {/* 左ナビ「+ ノート」▾ →「テンプレートから…」。選んだテンプレートの中身で新規ノートを作る */}
      {newNoteTemplatePickerOpen && (
        <TemplatePickerModal
          purpose="newNote"
          onSelect={(id) => { setNewNoteTemplatePickerOpen(false); void handleNewNoteFromOfficialTemplate(id); }}
          onSelectUser={(id) => { setNewNoteTemplatePickerOpen(false); void handleNewNoteFromUserTemplate(id); }}
          onEditUser={(id) => { setNewNoteTemplatePickerOpen(false); void openUserTemplateEditor(id); }}
          onSelectShared={(entry) => {
            setNewNoteTemplatePickerOpen(false);
            // 失敗の通知は handleSharedCreateNoteFromTemplate が出すので、ここでは握る
            void handleSharedCreateNoteFromTemplate(entry.id).catch(() => {});
          }}
          onClose={() => setNewNoteTemplatePickerOpen(false)}
        />
      )}
      {showQuickMemoDialog && (
        <CaptureDialog
          variant={isDesktop ? "centered" : "fullscreen"}
          // 「いま見ているもの」が付け先。チップの ✕ で外すと、どこにも付かないメモになる
          target={quickMemoTarget}
          // 既定値は開いているフォルダ。ノートの「このフォルダに新規」と同じ規則
          folderOptions={noteFolderNames}
          defaultFolder={selectedFolder ?? undefined}
          withReactions
          onSubmit={async (text, folder, target, reactions) => {
            const { sourceAsset, sourceNote, sourceEdge } = memoTargetToSources(target ?? MEMO_TARGET_NONE);
            // 失敗したらダイアログを開いたまま文を残す（右下のピルで知らせる）
            const ok = await saveMemo(text, sourceAsset, sourceNote, folder, { toastOnSuccess: true, sourceEdge, reactions });
            if (ok) setShowQuickMemoDialog(false);
          }}
          onClose={() => setShowQuickMemoDialog(false)}
          submitting={capture.capturing}
        />
      )}
      </div>
    </div>
  );
}
