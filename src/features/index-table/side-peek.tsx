// Notion 風サイドピーク
// 画面右側からスライドインし、リンク先ノートを編集可能な BlockNote で表示する
// 背景ページは操作可能（薄暗くならない）
// ラベル機能（ProvIndicatorLayer）対応

import { usePeekPassageFocus } from "./peek-passage-focus";
import { noteLines } from "../lexical-search/chunk";
import { useEscapeClose } from "../../hooks/use-escape-close";
import { splitConfirmMessage } from "../derivation/split-confirm";
import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Archive, ArchiveRestore, Trash2, TrendingUp, Pin, PictureInPicture2 } from "lucide-react";
import { isNewerDocumentVersion } from "../../lib/document-version-gate";
import { displayBlockTypeNames, unknownBlockTypesOf } from "../../blocks/unknown-block-types";
import { confirmAction } from "../../ui/confirm-dialog";
import { isTauri } from "../../lib/platform";
import { fitTextareaHeight } from "../../lib/fit-textarea-height";
import { subscribeEditorContentChange } from "../../lib/editor-content-change";
import { NewerVersionBanner } from "../note-version-gate/NewerVersionBanner";
import { newerVersionUpdateAction, runNewerVersionUpdate } from "../note-version-gate/update-action";
import { canOpenViewerWindow, openViewerWindow } from "../../lib/viewer-window";
import {
  hasStructuredHtml,
  pasteMultilineIntoEmptyListItem,
} from "../block-lifecycle/multiline-list-paste";
import { loadSnapshotPreferringSeal } from "../version-seal/seal-store";
import {
  CHECKPOINT_PEEK_PREFIX,
  EXAMPLE_PEEK_PREFIX,
  isNonNotePeekId,
  isPastContentPeekId,
  isReadOnlyPeekId,
} from "../../lib/peek-ids";
import { writeWithCheckpoint } from "../version-snapshots/checkpoint-capture";
import { loadCheckpoint } from "../version-snapshots/checkpoint-store";
import { ExamplePeekNotice, loadExampleDoc } from "../examples";
import { PeekContentScope } from "./peek-content-scope";
import { summarizeWikiGrowth } from "../network-graph/growth-summary";
import { activityTypeLabelKey } from "../document-provenance/activity-label";
import {
  AddBlockButton,
  DragHandleButton,
  BlockColorsItem,
  SideMenu,
} from "@blocknote/react";
import { DeleteBlockMenuItem, AlignmentMenuItems, TurnIntoMenuItems } from "../../components/side-menu";
import {
  BlockAlignmentProvider,
  useBlockAlignmentStore,
  AlignmentStyleLayer,
} from "../block-alignment";
import { MemoQuoteProvider, useMemoQuoteStore, insertMemoQuote, pruneMemoQuotes, registerMemoQuote } from "../memo-quote";
import type { GraphiumDocument, GraphiumFile, GraphiumPage, MediaInlineLabel, NoteLink, WikiMeta } from "../../lib/document-types";
import { detectActivityType, recordRevision } from "../document-provenance/tracker";
import { loadAuthorIdentity } from "../identity";
import type { BlockLink } from "../../lib/block-link-types";
import { useSourceCheckStale } from "../source-check/use-source-check";
import { applySavedToPeekDoc, pickPeekExternalFields } from "./peek-save-merge";
import { leaveAfterSave } from "./peek-leave";
import {
  nextStandalonePanelTab,
  resolveStandalonePanelTab,
  STANDALONE_PANEL_OPEN_KEY,
  STANDALONE_PANEL_TAB_KEY,
} from "./standalone-panel-tab";
import { pendingPeekSave, queuePeekSave, registerLivePeek } from "../../lib/peek-save-queue";
import { carryUnknownFields } from "../../lib/document-unknown-fields";
import { stampDocumentVersion } from "../../lib/document-version";
import { drainExternalChanges } from "../../lib/external-changes";
import { copyBodyWidthFields } from "../paper-mode/bulk-body-width";
import { isIncomingDocNewer } from "../../hooks/doc-recency";
import { getActiveProvider } from "../../lib/storage/registry";
import { useTermMentions } from "../term-mention/use-term-mentions";
import { TermMentionHoverLayer } from "../term-mention/term-mention-hover";
import { buildSavedPageFields, buildSavedForm, isFolderOnlyChange, buildOpenedForm, saveNoteDoc } from "@features/note-save";
import { SandboxEditor } from "../../base/editor";
import { ContextBadge } from "../note-context/ContextBadge";
import { ContextTagPicker } from "../note-context/ContextTagPicker";
import { useFolderDefinitions } from "../note-context/folder-store";
import {
  folderSuggestions,
  addNoteContext,
  removeNoteContext,
  replaceNoteContext,
  normalizeNoteContexts,
} from "../note-context/context-tags";
import { customBlockEntries, KNOWN_BLOCK_TYPES, sanitizeBlocksForLoad } from "../../blocks/registry";
import {
  RemoteContentBar,
  RemoteImportToast,
  useRemoteContentScope,
  useRemoteImageImport,
} from "../../blocks/remote-content";
import { setBookmarkPickerCallback } from "../../blocks/bookmark";
import { getCommonSlashMenuItems, getSlashMenuFront, getSlashMenuGroupOrder } from "../../blocks/slash-items";
import { noteDateLine } from "../source-date/note-date-line";
import { handleTsvPaste } from "../data-import/tsv-paste";
import { InkHost } from "../ink/InkHost";
import {
  DEFAULT_MEDIA_SLASH_KEYS,
  MediaPickerModal,
  setMediaPickerCallback,
  extractDomain,
  UrlPasteMenu,
  isHttpUrl,
  computeUrlPasteMenuPosition,
  buildPastedTextContent,
  insertBookmarkBlockFromPaste,
  retroLinkifyPastedUrl,
  blockContainsUrlLink,
  registerUrlAsset,
  buildUrlPeekEntry,
} from "@features/asset-browser";
import type { MediaIndex, MediaIndexEntry, MediaType, AssetDisplayMode } from "@features/asset-browser";
import type { MaterialFocus } from "@features/asset-browser/pdf-quote-anchor";
import { getLatestMediaIndex } from "@features/asset-browser/media-index";
import { fileRowEntryAt } from "@features/asset-browser/file-row-open";
import {
  forgetTypingBeforePick,
  insertInlineAtSlash,
  insertMediaBlock,
  rememberTypingBeforePick,
} from "../../base/caret-after-media";
import { parseExternalSource } from "@features/network-graph/external-source";
import { openExternalUrl } from "../../lib/external-link";
import { classifyEditorLink } from "../../base/open-link-in-side-peek";
import {
  applyClipboardPayload,
  buildClipboardPayload,
  carriesBlockStructure,
  computeIdMap,
  embedPayloadInHtml,
  flattenBlockIds,
  readClipboardPayload,
} from "@features/block-lifecycle/clipboard";
import { regenInlineEntitiesInBlocks } from "@features/inline-label/regen-on-paste";
import { applyCutMove } from "@features/block-lifecycle/cut-move";
import { settlePastedValues, snapshotValues } from "@features/inline-label/value-owner-doc";
import {
  normalizeTableRowIdentities,
  remintPastedRowIdentities,
  syncTableRowIdentitiesToEditor,
  unrepairedBodyOf,
} from "../../lib/table-row-identity";
import {
  setMemoPickerCallback,
  MemoPickerModal,
} from "@features/mobile-capture";
import type { CaptureIndex, CaptureEntry } from "@features/mobile-capture";
import { LabelStoreProvider, ProvLabelsEnabledProvider, useProvLabelsEnabled, useLabelStore } from "@features/context-label/store";
import { LinkStoreProvider, useLinkStore } from "@features/block-link/store";
import { registerOpenNoteEditor } from "@/lib/open-note-editors";
import { getNoteBranchHost } from "@/lib/note-branch-host";
import { showNewNoteNotice } from "@/features/derivation/new-note-notice";
import {
  setContinueInNewNoteFn,
  setNoteDerivations,
  setPageOrigin,
  setSplitNoteFn,
  type NoteDerivation,
} from "../../blocks/step/step-handoff";
import { requestLatestProcessIndexRefresh } from "../network-graph/process-index";
import { showUndoNotice } from "../../ui/undo-toast";
import { extractBlockTitle } from "../../components/SourceDocPanel";
import {
  TableMetaStoreProvider,
  useTableMetaStore,
  SelectCellLayer,
  TableCaptionLayer,
  TableExpandModal,
  migrateTableMeta,
  hasColumnType,
  readTableData,
  sortTableBlock,
  type TableExpandData,
  type SortState,
} from "@features/table-meta";
import {
  applyLogTableTimestamps,
  primeLogTableRowTracking,
  logTableColumnOptions,
} from "@features/log-table";
import { findColumnNameByType } from "@features/table-meta/types";
import { pinNoteLinkColumns } from "@features/table-meta/pin-note-link-column";
import { setColumnProtectionResolver, refreshColumnProtection, resolveTableProtection } from "@features/table-meta/column-protection";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { isDefaultNoteTitle, titleFieldView, titleFromFieldInput } from "../../lib/default-note-title";
import {
  getNoteSuggestions,
  getAssetSuggestions,
  getCreateNoteSuggestion,
  CREATE_NEW_NOTE_ID,
} from "@features/block-link/mention-menu";
import {
  insertAssetMention,
  insertNoteMention,
  linkTableRowToNote,
  noteLinkCellAtCursor,
  recordMentionLink,
  tryConvertNoteLinkPaste as convertNoteLinkPaste,
  type AddReferenceLink,
  type UpdateNoteLinks,
} from "@features/block-link/mention-insert";
import {
  applyPastedMentionLinks,
  createCutListeners,
  writeClipboardPayload,
  mentionCopyContext,
  mentionLabelResolver,
  knowledgeTargetResolver,
} from "@features/block-link/mention-paste";
import {
  noteLinkTargetInfoResolver,
  pruneDocConnections,
  type NoteLinkTargetInfo,
} from "@features/block-link/note-link-cleanup";
import {
  openPeekTarget,
  readMentionAt,
  resolveMentionClickTarget,
  mentionClickFocus,
} from "@features/block-link/mention-click";
import { useNewNoteNamePrompt } from "@features/block-link/new-note-name-dialog";
import { buildNewNoteSlashItem } from "@features/block-link/new-note-slash-item";
import {
  applyMentionRenameToLiveEditor,
  createLiveMentionRenameQueue,
  type LiveMentionRenameQueue,
  type PendingMentionRename,
} from "@features/block-link/mention-rename";
import { ProvIndicatorLayer, BlockHoverHighlight } from "@features/context-label/prov-indicator";
import { isProvLabelsEnabled } from "@features/settings";
import { setupLabelAutoAssign } from "@features/context-label/label-auto";
import { KnowledgeStatusChip } from "@features/wiki/KnowledgeStatusChip";
import { PeekReactionButtons } from "@features/reactions/PeekReactionButtons";
import { reactionTargetForWiki } from "@features/reactions/reaction-store";
import type { GraphiumIndex, NoteIndexEntry } from "@features/navigation";
import {
  CitePickerModal,
  setCitePickerCallback,
  citeKindsToShow,
  type CitePickerKind,
} from "@features/cite-picker";
import { useOptionalAiAvailable } from "@features/ai-assistant/store";
import { isAgentConfigured } from "@features/settings/store";
import { SharedCitePickerModal } from "@features/sharing/SharedCitePickerModal";
import {
  setSharedCitePickerCallback,
  insertSharedCitations,
} from "../../blocks/shared-citation";
import { tryConvertSharedCitationPaste } from "../../blocks/shared-citation/paste";
import {
  ChartAssetSourceFlow,
  setChartAssetSourceCallback,
  type ChartAssetSourceResult,
} from "../../blocks/chart";
import { useTemplatePicker } from "@features/template";
import { getLocale, useT, t as tStatic } from "../../i18n";
import {
  RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
  RIGHT_PANEL_FLEX_MIN_WIDTH,
  SIDE_PEEK_INLINE_MIN_WIDTH,
  useRightPanelWidth,
  useSidePeekWidth,
} from "../../hooks/use-resizable-width";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useIsDesktop } from "../../hooks/use-media-query";
import {
  setEditorIndexTableCallbacks,
  setEditorSidePeekCallback,
} from "./context";
import { IndexTableIconLayer } from "./icon-layer";
import { PeekNoteMenu, peekNoteLink, type PeekNoteTools } from "./peek-note-menu";
import { isUserTemplateSupported, SaveTemplateDialog } from "@features/template";
import { takeSnapshot } from "@features/version-snapshots/snapshot-store";
import { resolveNoteKind } from "@features/note-context/reserved-folders";
import { CopyLinkButton } from "../note-header/CopyLinkButton";
import { exportNoteToMarkdown } from "../markdown-export";
import { isExternalSourceId } from "@features/network-graph/external-source";
import { rememberBlobUrl } from "@features/inline-image/spec";
import { publishTableColumns } from "../../blocks/calc/table-scope";
import { subscribeDataTableData } from "../../blocks/data-table/data";
import { applyCalcWritebacks, type CalcWritebackRequest } from "../../blocks/calc/writeback";
import { hasCalcTargetWithin, remapCalcTargetsInEditor } from "../../blocks/calc/remap-targets";
import { resolvePickerDisplayMode } from "../linked-files/display-type";
import { sanitizeAnnotationMap } from "../image-annotations/geometry";
import { withSwappedReadings, type RemovedReadings } from "../media-ocr/replaced-images";
import { ownGet } from "../../lib/own-table";

type SidePeekProps = {
  noteId: string;
  /** キャッシュ済みドキュメント（あれば API 取得をスキップして即表示） */
  cachedDoc?: GraphiumDocument;
  onClose: () => void;
  onNavigate: (noteId: string, savedDoc?: GraphiumDocument) => void;
  /**
   * ピーク内のメンションをクリックしたとき、そのノートをピークで開き直す。
   * peekId は wiki の場合 `wiki:<id>` プレフィックス付き。未指定だとピーク内クリックは無効。
   */
  onOpenNoteInPeek?: (peekId: string) => void;
  /**
   * ピーク内のメンションが外部ソース（url:/pdf:/document:）に解決されたとき、
   * 素材サイドピークで開く。未指定の場合、URL は外部ブラウザにフォールバックする
   * （外部ソース ID をノートピークとして開き直すと「読み込みに失敗しました」になるため、
   * どちらの場合も onOpenNoteInPeek には渡さない）。
   */
  /** focus は PDF を開いたときに見せる場所（本文の引用に控えた一節） */
  onOpenMaterialPeek?: (entry: MediaIndexEntry, focus?: MaterialFocus) => void;
  /**
   * ピーク内のメンションが memo:<captureId> に解決されたとき、メモギャラリーの
   * 該当メモ詳細を開く。未指定なら memo: は無反応（chat: と同じ扱い）。
   */
  onOpenMemoSource?: (captureId: string) => void;
  /**
   * このノートを派生元とする wiki エントリ。Knowledge 化状態チップ表示用。
   * 1 件以上あれば「ナレッジ化済み」のチップをヘッダーに出す（空ならチップは描画されない）。
   */
  wikiEntries?: NoteIndexEntry[];
  /** 未化のノートで ⋯ の「ナレッジに追加」を押すと呼ばれる（追加済み・ナレッジのピークでは項目を出さない） */
  onAddToKnowledge?: () => void;
  /** アーカイブ済みドキュメントの場合 true。エディタを read-only にする */
  archived?: boolean;
  /** アーカイブから復元するコールバック（archived のときバナーに復元ボタンを出す） */
  onRestoreFromArchive?: () => void;
  /** ゴミ箱にあるドキュメントの場合 true。エディタを read-only にする */
  trashed?: boolean;
  /** ゴミ箱から復元するコールバック（trashed のときバナーに復元ボタンを出す） */
  onRestoreFromTrash?: () => void;
  /**
   * ヘッダーの ⋯ の「アーカイブ」「ゴミ箱へ」。渡されたときだけ出す（通常のノートで、まだ
   * アーカイブ・ゴミ箱に入っていないとき。canArchiveFromPeek）。ピークは保存し終えて閉じて
   * から呼ぶ（閉じた後の保存が、アーカイブ・ゴミ箱に入れたノートを書き戻さないように）
   */
  onArchiveNote?: () => void;
  onTrashNote?: () => void;
  /** ゴミ箱へ入れる前の確認（他のノートから参照されているときの警告）。false なら入れない */
  confirmTrashNote?: () => boolean | Promise<boolean>;
  /** ⋯ の「履歴に残す」「AI でタイトル」「複製」「テンプレート」「計画」（書けるふつうのノートのときだけ渡す） */
  noteTools?: PeekNoteTools;
  /**
   * inline=true: 親レイアウトに flex item として組み込まれる（fixed 配置せず、
   *   右パネルの左に「差し込まれる」形）。エディタ領域が自然に圧縮される。
   * inline=false（デフォルト）: 従来通り画面右端から portal で fixed 表示。
   */
  inline?: boolean;
  /**
   * inline=true のうち、本文の隣に並べず重ねて（position: fixed）出す。本文・ピーク・右パネルが
   * 並ばない幅（shouldOverlaySidePeek）で note-app が立てる。portal にしないのは、inline ↔
   * portal の切り替えで React が部品ごと作り直し、編集中の本文・保存状態が失われるため
   * （見た目だけ overlay の fixed 配置に切り替え、DOM の位置と部品の同一性は変えない）。
   */
  floating?: boolean;
  /** スラッシュメニューのメディア / メモピッカー用。未指定だと slash 経由の挿入はできない。 */
  mediaIndex?: MediaIndex | null;
  captureIndex?: CaptureIndex | null;
  /**
   * /memo で引用ブロックを挿入したとき、メモの usedIn（どのノートに入れたか）を記録する。
   * 未指定でも挿入はでき、記録だけ行われない
   */
  onRecordMemoUsage?: (captureId: string, noteId: string, noteTitle: string) => void;
  /** /image, /video 等の新規アップロード経路。未指定だと既存メディアからの挿入のみ。 */
  uploadFile?: (file: File) => Promise<string>;
  /** /bookmark で新規 URL を追加したとき、アセットブラウザに登録する経路。 */
  onAddUrlBookmark?: (entry: MediaIndexEntry) => void;
  /** /claims, /Insights の引用ピッカー用ノートインデックス。未指定だと引用挿入は出さない。 */
  noteIndex?: GraphiumIndex | null;
  /**
   * 文脈ラベル（noteContexts）を変更しファイル保存（doSave）が完了した後に呼ばれる。
   * 保存済みの doc を渡すので、呼び出し側はこの doc からインデックスや doc キャッシュを
   * 再構築する（reindexNoteFromDoc）。ファイル保存は SidePeek 自身が済ませているため
   * 二重保存はしない。保存に失敗したときは呼ばない。
   * 未指定でも表示・編集・ファイル保存は動く（一覧列への即時反映のみ省略）。
   */
  onNoteContextsChange?: (noteId: string, savedDoc: GraphiumDocument | null) => void;
  /**
   * doSave がストレージへの保存に成功するたびに、保存済みの doc を渡して呼ばれる。
   * 呼び出し側はここで doc キャッシュとインデックスを最新化する（reindexNoteFromDoc）。
   * 未配線だと、ピークを閉じて再オープンしたときに古い cachedDoc が表示され、
   * その stale な doc を起点にした次の保存で旧タイトル・旧メタデータがディスクへ
   * 書き戻される（タイトル変更が巻き戻るデータ破壊）。noteId は wiki:/skill:
   * プレフィックス付きのまま渡す（doc キャッシュのキーと同じ形）。
   */
  onSaved?: (noteId: string, savedDoc: GraphiumDocument) => void;
  /**
   * メインエディタ側でのタイトルリネーム時に、このピークで開いているノートの本文内
   * メンションラベルをライブ更新するための命令口。NoteEditorInner が ref に関数登録の
   * 口を渡し、SidePeek 側が実装を登録する（openSidePeekRef と同じ流儀）。
   * ピークで開いているノートはファイル直書きすると次のオートセーブで巻き戻るため、
   * エディタ経由で書き換えて通常のオートセーブ経路に乗せる。
   */
  applyMentionRenameRef?: React.MutableRefObject<
    | ((rawRenamedId: string, oldTitle: string, newTitle: string, includeWikiLabels: boolean) => void)
    | null
  >;
  /**
   * `@` メニューの「新規ノートを作成」用。空ノートを作って ID を返す。
   * sourceNoteId にはこのピークが表示中のノート ID を渡して派生元を記録する。
   * 未指定だと `@` で既存ノート参照のみ（新規作成は出ない）。
   */
  onCreateLinkedNote?: (title: string, sourceNoteId?: string) => Promise<string | null>;
  /**
   * ノートのファイル一覧と、その再取得（メインエディタに渡すものと同じ値）。
   * インデックステーブルの「行からノートを作る」が、同名ノートの確認と、作ったノートを
   * 一覧に載せるのに使う。未指定なら確認と一覧の更新を省く（作成と紐付けは動く）
   */
  files?: GraphiumFile[];
  onRefreshFiles?: () => void;
  /**
   * 保存直前に doc キャッシュから最新の chats を採用するための getter。
   * チャット実行のアプリレベル書き戻し（chat-run-manager）が、ピーク表示中の
   * ノートの doc.chats を更新することがある。doSave は docRef（このピークが
   * 最後に読んだ/保存した doc）を spread するため、そのままだと旧 chats で
   * 上書きして応答が消える。ピーク自身は chats を編集しないので、キャッシュ側
   * （reindexNoteFromDoc で常に最新化される）を常に優先してよい。
   */
  getCachedDoc?: (noteId: string) => GraphiumDocument | undefined;
  /**
   * 知見・洞察・トピック（wiki:）を開いたとき、本文の下に出す関連・文脈 UI
   * （フル画面の WikiContextDrawer と同じ部品・同じハンドラ）。未指定なら出さない。
   * 部品とハンドラは note-app 側が持ち、ピークは最新の wikiMeta と開き方だけを渡す。
   */
  renderWikiContext?: (args: PeekWikiContextArgs) => ReactNode;
  /**
   * 別ウィンドウ（features/viewer-window）の中身として、ウィンドウいっぱいに出す。
   * 閉じる・別ウィンドウで開くのボタンと幅のつまみは出さず、本文は中央に寄せる。
   * 「フルスクリーンで開く」は「メインのウィンドウで開く」になる（onNavigate）
   */
  standalone?: boolean;
  /**
   * 別ウィンドウ（standalone）で本文の右に出すパネル（タブ）。ヘッダーにタブごとの開閉のボタンが付く。
   * 開けるのは 1 つだけ。中身はこのピークのストア（ラベル・リンク）の内側で描かれるので、
   * 同じノートのストアを読める
   */
  standalonePanels?: {
    id: string;
    label: string;
    /** 右端のアイコンの列に出すアイコン（本体の右パネルと同じもの） */
    icon: ReactNode;
    render: (args: PeekStandalonePanelArgs) => ReactNode;
  }[];
  /** 保存の状態が変わるたびに呼ぶ（別ウィンドウが、未保存の有無をメインへ知らせるのに使う） */
  onSaveStatusChange?: (status: "saving" | "saved" | "dirty") => void;
  /**
   * 本文の上に出す知らせ（読み取り専用で開くもの向け。テンプレートのピークの帯と操作）。
   * 未指定なら出さない
   */
  readOnlyNotice?: ReactNode;
};


/** standalonePanels の render に渡す引数 */
export type PeekStandalonePanelArgs = {
  noteId: string;
  /** このピークのエディタ（パネルからの追加・改名・削除はここへ書き、ピークの自動保存に乗る） */
  editorRef: { current: any };
  /** いまの文脈ラベル（フォルダ） */
  noteContexts: string[];
  /** 開いた doc（来歴など、ピークが編集しない項目を読む） */
  doc: GraphiumDocument;
  /** 本文が変わるたびに呼ばれる口を登録する。戻り値で外す */
  subscribeChange: (fn: () => void) => () => void;
};

/** renderWikiContext に渡す引数 */
export type PeekWikiContextArgs = {
  /** プレフィックス無しの wiki ID */
  wikiId: string;
  /** 照合・判定の消去を反映した最新の wikiMeta（doc キャッシュ優先） */
  wikiMeta: WikiMeta;
  /** 照合後に本文が変わったか */
  sourceCheckStale: boolean;
  /** 派生元・出典などのリンク先を開く（このピークの中で開き直す） */
  openNote: (noteId: string) => void;
};

/** SidePeek の外枠が中身に渡す、外から内容が差し替わったときの開き直しの口（公開 props ではない） */
type SidePeekReopen = {
  /** 外から渡された内容で、ストア・エディタごと開き直す */
  reopenWithDoc: (doc: GraphiumDocument) => void;
  /** 開き直しで開くとき true。親のキャッシュより渡された doc を優先する（newest を通さない） */
  forceOpenDoc: boolean;
};

/** 中身が無いか「/」だけのブロックか（main editor の isSlashOnlyBlock と同じ） */
function isSlashOnlyBlock(block: any): boolean {
  const content = block?.content;
  return (
    Array.isArray(content) &&
    content.length <= 1 &&
    (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
  );
}

export function SidePeek(props: SidePeekProps) {
  // 外から内容が書き換わった（保守の取り消し。lib/peek-save-queue の applyExternalDoc）ときは、
  // 内側のストア（ラベル・リンク・配置・表の注釈）もエディタも、新しい内容で作り直す。
  // 内容を差し替えるだけだと、前の内容のラベル・リンクが残って次の保存に混ざる。
  // 開き直しは「ピークを閉じて同じノートを開き直す」のと同じ状態にする: 未保存は無い前提
  // （呼ぶ側が先に書き出している）なので、アンマウント時の書き出しは走らない
  const [reopen, setReopen] = useState<{ gen: number; noteId: string; doc: GraphiumDocument } | null>(null);
  const reopenWithDoc = useCallback(
    (doc: GraphiumDocument) => setReopen((r) => ({ gen: (r?.gen ?? 0) + 1, noteId: props.noteId, doc })),
    [props.noteId],
  );
  // ナレッジのページは、外の AI（MCP）が直接書いた内容の取り込みを待ってから開く。
  // 内側は開いた瞬間の cachedDoc から表示を作るので、取り込み前の古いキャッシュで開くと、
  // 編集したときに MCP の書き込みを上書きする（lib/external-changes。drainer が無ければ即座に進む）
  const isWikiPeek = props.noteId.startsWith("wiki:");
  const [externalSettledFor, setExternalSettledFor] = useState<string | null>(null);
  useEffect(() => {
    if (!isWikiPeek) return;
    let cancelled = false;
    void drainExternalChanges().then(() => {
      if (!cancelled) setExternalSettledFor(props.noteId);
    });
    return () => {
      cancelled = true;
    };
  }, [isWikiPeek, props.noteId]);
  // 別のノートへ切り替わっていたら、前のノートの差し替えは使わない
  const forced = reopen && reopen.noteId === props.noteId ? reopen : null;
  if (isWikiPeek && externalSettledFor !== props.noteId) return null;
  const innerProps: SidePeekProps & SidePeekReopen = {
    ...props,
    // 取り込み後の最新を優先する（親の再レンダーより先に内側が開く場合に備えて getter を使う）
    cachedDoc: forced ? forced.doc : ((isWikiPeek ? props.getCachedDoc?.(props.noteId) : undefined) ?? props.cachedDoc),
    reopenWithDoc,
    forceOpenDoc: !!forced,
  };
  return (
    <ProvLabelsEnabledProvider enabled={isProvLabelsEnabled()} key={forced?.gen ?? 0}>
    <LabelStoreProvider>
      <LinkStoreProvider noteId={props.noteId}>
        <BlockAlignmentProvider>
          <MemoQuoteProvider>
            <TableMetaStoreProvider>
              <SidePeekInner {...innerProps} />
            </TableMetaStoreProvider>
          </MemoQuoteProvider>
        </BlockAlignmentProvider>
      </LinkStoreProvider>
    </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

// サイドピーク用の簡易 SideMenu（ラベルは # オートコンプリートで付与）
function SidePeekSideMenu() {
  const t = useT();
  return (
    <SideMenu>
      <AddBlockButton />
      <DragHandleButton>
        <TurnIntoMenuItems />
        <DeleteBlockMenuItem />
        <BlockColorsItem>{t("common.color")}</BlockColorsItem>
        <AlignmentMenuItems />
      </DragHandleButton>
    </SideMenu>
  );
}

// 未知ブロックの除去 + カラム構造の修復は src/blocks/registry.ts の
// sanitizeBlocksForLoad に集約している（メインエディタと同じ実装を必ず使う）。
// 取りこぼすと、Peek を開いた瞬間に保存済みカスタムブロックが除去された
// まま auto-save されてデータが壊れる。children を持つブロック（step / カラム）
// では親が落ちると子孫ごと消えるため、損失はさらに大きい。

function sanitizeBlocks(blocks: any[]): any[] {
  return sanitizeBlocksForLoad(blocks);
}

function SidePeekInner({
  noteId, cachedDoc, onClose, onNavigate, wikiEntries, onAddToKnowledge,
  archived = false, onRestoreFromArchive, trashed = false, onRestoreFromTrash, inline = false, floating = false,
  onArchiveNote, onTrashNote, confirmTrashNote, noteTools,
  mediaIndex, captureIndex, onRecordMemoUsage, uploadFile, onAddUrlBookmark, noteIndex,
  onNoteContextsChange, onSaved, applyMentionRenameRef,
  onCreateLinkedNote, onOpenNoteInPeek, onOpenMaterialPeek, onOpenMemoSource, getCachedDoc,
  renderWikiContext, files, onRefreshFiles, standalone = false, onSaveStatusChange, standalonePanels,
  reopenWithDoc, forceOpenDoc, readOnlyNotice,
}: SidePeekProps & SidePeekReopen) {
  const t = useT();
  // スラッシュの知見・洞察の引用を出すか（メインと同じ判定。AI 未登録で引用先が無ければ隠す）
  const aiUiEnabled = useOptionalAiAvailable(isAgentConfigured);
  // 「＋ フォルダ」の候補に、中身がまだ無いフォルダも出すための定義一覧
  const folderDefinitions = useFolderDefinitions();
  // ドラッグリサイズ（デスクトップのみ）。素材ピークと幅設定を共有する。
  // inline（エディタ画面）/ overlay（一覧ビュー等）のどちらもデスクトップなら対象。
  const peekResize = useSidePeekWidth();
  // 別ウィンドウ（standalone）の右パネルの幅。本体の右パネルと同じ記憶を使う
  const standalonePanelResize = useRightPanelWidth();
  const isDesktop = useIsDesktop();
  const provLabelsEnabled = useProvLabelsEnabled();
  const labelStore = useLabelStore();
  const linkStore = useLinkStore();
  // labelStore/linkStore は毎レンダリング新しいオブジェクトになるため、
  // ref 経由で最新を参照し、useCallback の依存を安定化する
  const labelStoreRef = useRef(labelStore);
  labelStoreRef.current = labelStore;
  const linkStoreRef = useRef(linkStore);
  linkStoreRef.current = linkStore;
  const blockAlignmentStore = useBlockAlignmentStore();
  const blockAlignmentStoreRef = useRef(blockAlignmentStore);
  blockAlignmentStoreRef.current = blockAlignmentStore;
  // 引用したメモ（quote ブロック）と元のメモの紐づけ。ページの memoQuotes に保存する
  const memoQuoteStore = useMemoQuoteStore();
  const memoQuoteStoreRef = useRef(memoQuoteStore);
  memoQuoteStoreRef.current = memoQuoteStore;
  const tableMetaStore = useTableMetaStore();
  const tableMetaStoreRef = useRef(tableMetaStore);
  tableMetaStoreRef.current = tableMetaStore;
  const editorRef = useRef<any>(null);
  // 開いているあいだ、このノートのエディタを登録する（音声ノートの議事録の書き足しが、
  // ファイルでなくこの画面に入るように。ファイルに書くと自動保存で上書きされる）
  const linkStoreForOpenRef = useRef(linkStore);
  linkStoreForOpenRef.current = linkStore;
  // 「このまま編集する」を確認して押したノートの id（開いているあいだだけ有効。保存先には何も書かない）。
  // state は帯・エディタの表示用、ref は保存などの guard 用（どちらも同じ値）
  const [unlockedUnknownFor, setUnlockedUnknownFor] = useState<string | null>(null);
  const unlockedUnknownRef = useRef<string | null>(null);
  unlockedUnknownRef.current = unlockedUnknownFor;
  // 書かずに読むだけにする文書か: 番号が新しい（関所）、または、このアプリが知らない種類のブロックを
  // 含む（読み込みの掃除が落とすので、保存すると消える。「このまま編集する」で解く）。
  // doc は読み込んだままの文書（掃除の前）を渡す。ふつうのノートは false
  const isGateLockedDoc = (d: GraphiumDocument | null | undefined): boolean =>
    isNewerDocumentVersion(d) ||
    (!!d && unlockedUnknownRef.current !== noteId && unknownBlockTypesOf(d).length > 0) ||
    // エディタが保存内容から作れず、合わないブロックを文字にして開いた（base/editor.tsx の修復）。
    // 画面にあるのは修復後の本文なので、書くと表示できなかった所がファイルから消える
    (!!editorRef.current && unrepairedBodyOf(editorRef.current) !== undefined);
  useEffect(
    () =>
      registerOpenNoteEditor(noteId, {
        getEditor: () => editorRef.current,
        isReadOnly: () => isGateLockedDoc(docRef.current),
        addLink: (link) => linkStoreForOpenRef.current.addLink(link),
        quoteMemo: (entry) => {
          const editor = editorRef.current;
          const blockId = insertMemoQuote(editor, entry);
          if (!blockId) return false;
          registerMemoQuote(memoQuoteStoreRef.current, blockId, entry);
          return true;
        },
      }),
    [noteId],
  );
  // タイトル欄の IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers: titleCompositionHandlers, isImeKey: isTitleImeKey } = useImeEnterGuard();
  // 題の欄は、既定名（「新しいノート」）のとき空に見せる（lib/default-note-title.ts）
  const [titleTyped, setTitleTyped] = useState(false);
  // @ メニュー「新しいノートを作成」とスラッシュ「新しいノート」の名前入力ダイアログ（IME 安全）
  const { promptNoteName, dialog: newNoteNameDialog } = useNewNoteNamePrompt();
  // picker callbacks をエディタ単位で登録するため、editor 実体を state にも持つ
  const [sidePeekEditor, setSidePeekEditor] = useState<any>(null);
  // スラッシュメニューのピッカー状態（main editor とは独立に SidePeek 側で持つ）
  const [pickerMediaType, setPickerMediaType] = useState<MediaType | null>(null);
  // テーブルの拡大表示（メインと同じ。見出しクリックの並べ替えは実表に反映する）
  const [tableExpandData, setTableExpandData] = useState<TableExpandData | null>(null);
  const [tableExpandSort, setTableExpandSort] = useState<SortState>(null);
  const tableExpandBlockIdRef = useRef<string | null>(null);
  const [memoPickerOpen, setMemoPickerOpen] = useState(false);
  const [urlSlashPickerOpen, setUrlSlashPickerOpen] = useState(false);
  // URL ペースト検知 → ブックマーク/リンク選択メニュー（メインエディタと同じ挙動）
  const [pastedUrl, setPastedUrl] = useState<{ url: string; position: { x: number; y: number; top?: number }; blockId: string } | null>(null);
  const [citePickerKind, setCitePickerKind] = useState<CitePickerKind | null>(null);
  const [sharedCitePickerOpen, setSharedCitePickerOpen] = useState(false);
  // チャートの「素材のデータから」（main editor と同じ受け皿。SidePeek で開いた
  // ノートのチャートからも素材を選べるようにする）
  const [chartAssetRequest, setChartAssetRequest] = useState<{
    onDone: (result: ChartAssetSourceResult) => void;
  } | null>(null);
  // 画像のラベルを、開いている文書の欄に足す（ピークには専用の置き場が無く、保存はこの欄を引き継ぐ）
  const writePeekMediaLabel = (blockId: string, entry: MediaInlineLabel) => {
    const current = docRef.current;
    const page = current?.pages?.[0];
    if (!current || !page) return;
    docRef.current = {
      ...current,
      pages: [
        { ...page, mediaInlineLabels: { ...page.mediaInlineLabels, [blockId]: entry } },
        ...current.pages.slice(1),
      ],
    };
  };
  // スラッシュメニューの「テンプレート」（メインと共通の useTemplatePicker）。
  // ラベル・前手順リンク・表の列のふるまいは、このピークのノートのストアへ書く。
  // ストアは毎レンダリング新しいオブジェクトになるので ref 経由で最新を引く
  const templatePicker = useTemplatePicker(sidePeekEditor, {
    stores: {
      setLabel: (blockId, label) => labelStoreRef.current.setLabel(blockId, label),
      setAttributes: (blockId, attrs) => labelStoreRef.current.setAttributes(blockId, attrs),
      addLink: (params) => linkStoreRef.current.addLink(params),
      addColumnType: (blockId, columnName, type) =>
        tableMetaStoreRef.current.addColumnType(blockId, columnName, type),
      setColumnChoices: (blockId, columnName, choices) =>
        tableMetaStoreRef.current.setColumnChoices(blockId, columnName, choices),
      setCaption: (blockId, caption) => tableMetaStoreRef.current.setCaption(blockId, caption),
      setSource: (blockId, source) => tableMetaStoreRef.current.setSource(blockId, source),
      // ピークには画像のラベルの置き場が無く、保存は開いている文書の欄を引き継ぐ。そこへ足す
      setMediaLabel: (blockId, entry) => writePeekMediaLabel(blockId, entry),
    },
    uploadFile,
    sanitizeBlocks,
    // 計画テンプレートを差し込んだら、このノートを計画にする。docRef に書けば、差し込みで走る
    // 自動保存（doSave は ...docRef.current を spread する）が一緒に書き出す
    onApplyKind: (kind) => {
      const current = docRef.current;
      if (!current || current.wikiMeta || current.skillMeta || current.kind === kind) return;
      docRef.current = { ...current, kind };
      setDoc((d) => (d ? { ...d, kind } : d));
    },
  });
  const [wrapperEl, setWrapperEl] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<GraphiumDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Word 書き出しの失敗を知らせる一言（数秒で消す）と、書き出し中の二重実行を止める印
  const [docxNotice, setDocxNotice] = useState<string | null>(null);
  const docxExportingRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<"saving" | "saved" | "dirty">("saved");
  // 別ウィンドウの右のパネル。開いているタブは次に開いたときも同じにする（このウィンドウだけの好み）。
  // 覚えた値と旧版のキーは起動時に 1 度だけ読み、どれを開くかは一覧と合わせて毎回決める
  const [panelMemory, setPanelMemory] = useState<{ tab: string | null; legacy: string | null }>(() => {
    try {
      return {
        tab: localStorage.getItem(STANDALONE_PANEL_TAB_KEY),
        legacy: localStorage.getItem(STANDALONE_PANEL_OPEN_KEY),
      };
    } catch {
      return { tab: null, legacy: null };
    }
  });
  const standalonePanelIds = (standalonePanels ?? []).map((p) => p.id);
  const openPanelId = resolveStandalonePanelTab(panelMemory.tab, panelMemory.legacy, standalonePanelIds);
  const openPanel = standalonePanels?.find((p) => p.id === openPanelId) ?? null;
  const toggleStandalonePanel = useCallback(
    (id: string) => {
      const next = nextStandalonePanelTab(openPanelId, id);
      try {
        localStorage.setItem(STANDALONE_PANEL_TAB_KEY, next);
      } catch {
        // 覚えられなくても開閉はできる
      }
      setPanelMemory((m) => ({ ...m, tab: next }));
    },
    [openPanelId],
  );
  // 本文の変更を、右のパネルへ知らせる口（state にすると打つたびにピーク全体を描き直す）
  const changeListenersRef = useRef(new Set<() => void>());
  const subscribeChange = useCallback((fn: () => void) => {
    changeListenersRef.current.add(fn);
    return () => {
      changeListenersRef.current.delete(fn);
    };
  }, []);
  const onSaveStatusChangeRef = useRef(onSaveStatusChange);
  onSaveStatusChangeRef.current = onSaveStatusChange;
  useEffect(() => {
    onSaveStatusChangeRef.current?.(saveStatus);
  }, [saveStatus]);
  // 文脈ラベル（タイトル直下のタグ行）。表示・編集用のローカル state。
  const [peekContexts, setPeekContexts] = useState<string[]>([]);
  const [peekContextPickerPos, setPeekContextPickerPos] = useState<DropdownPosition | null>(null);
  const docRef = useRef<GraphiumDocument | null>(null);
  // mention-live: リンク復元 effect（下の restoreLinks 呼び出し）が「読み込んだ doc.pages を
  // もう復元した」の目印に使う（同じ pages で二重に restoreLinks を呼ばないためのガード）
  const restoredPagesRef = useRef<unknown>(null);
  // mention-live: ready 判定（editor 実体 + リンク復元済み）に使う。restoredPagesRef は
  // 「読み込み時の pages」への参照一致で判定するため、doSave の保存完了（docRef.current を
  // 新しい pages を持つ doc に置き換える。onSaved は setDoc を呼ばず doc state の pages 参照は
  // 変わらない）のあとは永久に一致しなくなる。リンクの復元はこのピークの寿命中に一度で
  // 十分（外部からのファイル書き換えを読み込み直さない設計のため、以後は同じ linkStore を
  // 使い続ける）なので、一度復元したら true のまま変えない単純な boolean で持つ
  const linksRestoredRef = useRef(false);
  // 貼り付けで運んだ @リンクの記録に使う読み口・書き口。コピー＆ペーストのリスナーは
  // 依存を固定した effect にあるので、最新の noteIndex / mediaIndex と docRef を ref で渡す
  const mentionLabelOfRef = useRef<(targetNoteId: string) => string | null>(() => null);
  mentionLabelOfRef.current = mentionLabelResolver(noteIndex, mediaIndex?.media);
  // 行き先が Knowledge か（@ で入れても noteLinks の派生関係に足さない。mention-insert.ts の
  // IsKnowledgeTarget）。上と同じく paste リスナー・@ メニューから最新の noteIndex を読むため ref で持つ
  const isKnowledgeTargetRef = useRef<(targetNoteId: string) => boolean>(() => false);
  isKnowledgeTargetRef.current = knowledgeTargetResolver(noteIndex);
  // 保存のときに、本文から参照が無くなった「つながり」の線を noteLinks から外すための読み口と、
  // 外した線の控え（取り消しで @ が戻ったら次の保存で戻す）。メインと同じ（note-link-cleanup.ts）
  const noteLinkTargetInfoRef = useRef<(targetNoteId: string) => NoteLinkTargetInfo>(() => null);
  noteLinkTargetInfoRef.current = noteLinkTargetInfoResolver(noteIndex);
  const removedNoteLinksRef = useRef<NoteLink[]>([]);
  const removedReadingsRef = useRef<RemovedReadings>(new Map());
  const citeAssetInPeekRef = useRef((fileId: string) => {
    // 引用素材は docRef に積む（doSave が spread して一緒に書き出す）
    const cur = docRef.current;
    if (cur && !(cur.citedAssetFileIds ?? []).includes(fileId)) {
      docRef.current = { ...cur, citedAssetFileIds: [...(cur.citedAssetFileIds ?? []), fileId] };
    }
  });
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 保存にまだ渡していない編集があるか。handleChange で立て、doSave が本文を読み取った
  // 時点で下ろし、保存に失敗したら立て直す。離れるとき・アンマウントのときに書き出すかを
  // これで決める（saveStatus は保存中に打った分を表せない: 先の保存の完了で saved に戻る）
  const unsavedRef = useRef(false);
  // 「最後に保存先にあった形」（no-write-on-open）。docRef とは別に持つ（保存の完了で
  // docRef を置き換えてはいけない不変条件があるため）。load effect の open() で、開いた
  // doc が実際にディスクにある形なら設定する。直前のピークの書き出しが失敗した doc を
  // 引き継ぐとき（unsaved=true）は基準にしない（null=まだ分からない。次の保存は必ず書く）
  const lastSavedFormRef = useRef<string | null>(null);
  // 上の形の更新日時。フォルダだけの保存はこの値を保つ
  const savedModifiedAtRef = useRef<string | undefined>(undefined);
  // いま保存先にある文書（控えはこれを取る）。開いた文書か、最後に書けた文書
  const storedDocRef = useRef<GraphiumDocument | null>(null);
  // 開いた doc（基準をエディタの本文で取り直すまで持つ）と、エディタを作った元の本文。
  // エディタは読み込んだ本文を自分の形に直すので（アプリの外で作られたノートの表など）、
  // ファイルの形のままを基準にすると開いただけで書き込む。settleOpenedBaseline が、
  // エディタの用意と open() の両方が済んだ時点で、基準の本文をエディタのものに差し替える
  const openedDocRef = useRef<GraphiumDocument | null>(null);
  const editorMountBlocksRef = useRef<unknown[] | null | undefined>(undefined);
  // エディタが読み込んだ直後の本文（どの本文から作ったエディタのものか、と対で持つ）。
  // エディタの用意ができた最初の 1 回だけ読む（その時点では利用者はまだ何も打てない）。
  // 以後は読み直さない — あとから読むと、保存に渡していない編集が基準に混ざり、
  // その編集が書かれなくなる。open() がもう一度走って基準がファイルの形に戻ったときは、
  // 控えたこの本文で基準を作り直す
  // blocks が null は「読めなかった」。あとから読み直さない（ファイルの形の基準のままにする）
  const openedEditorBlocksRef = useRef<{ source: unknown; blocks: unknown[] | null } | null>(null);
  // 取り直した基準（いまの基準がこれと同じなら、開いてからまだ 1 度も保存していない）
  const settledOpenedFormRef = useRef<string | null>(null);
  // 基準を取り直している最中か（その間に届く本文の変更通知は、取り直しが揃えた表の行の
  // identity によるもの。handleChange は「未保存」にしない）
  const settlingOpenedRef = useRef(false);
  // 前回保存したページ（次の版の差分を取る相手。メインエディタの prevPageRef と同じ役）。
  // 開いたときに開いた doc の先頭ページにし、書けた保存のたびに書いたページへ進める
  const prevPageRef = useRef<GraphiumPage | null>(null);
  const settleOpenedBaseline = useCallback(() => {
    const editor = editorRef.current;
    const opened = openedDocRef.current;
    if (!editor || !opened) return;
    // 保存しないページ（版のスナップショット・新しい版のページ）は基準を使わない
    if (isReadOnlyPeekId(noteId) || isGateLockedDoc(opened)) return;
    // エディタが別の本文から作られている・基準がもう進んでいる（保存した）ときは触らない
    const source = opened.pages?.[0]?.blocks ?? null;
    if (editorMountBlocksRef.current !== source) return;
    if (lastSavedFormRef.current !== buildSavedForm(opened)) return;
    try {
      if (openedEditorBlocksRef.current?.source !== source) {
        // 先に「読めなかった」で控える（下の読み取りが失敗しても、あとから読み直さない）
        openedEditorBlocksRef.current = { source, blocks: null };
        // 本文の読み取り（captureCurrentDoc）と同じく、表の行の identity もここで揃える。
        // 揃える書き換えはその場で変更通知を出す（アプリの外で作られたノートの短い形の表）。
        // 中身は下で作る基準と同じなので、その通知では「未保存」にしない（settlingOpenedRef）
        settlingOpenedRef.current = true;
        try {
          openedEditorBlocksRef.current = { source, blocks: syncTableRowIdentitiesToEditor(editor) };
        } finally {
          settlingOpenedRef.current = false;
        }
      }
      const blocks = openedEditorBlocksRef.current.blocks;
      if (!blocks) return;
      const form = buildOpenedForm(opened, blocks);
      lastSavedFormRef.current = form;
      settledOpenedFormRef.current = form;
      // 版の差分の相手も、エディタが直した形の本文にする（短い形の表を直しただけの差を、
      // 最初の版の変更に数えないため）
      const openedPage = opened.pages?.[0];
      if (openedPage && prevPageRef.current === openedPage) {
        prevPageRef.current = { ...openedPage, blocks: blocks as typeof openedPage.blocks };
      }
    } catch {
      // 取り直せなければファイルの形の基準のまま（これまでどおり）
    }
  }, [noteId]);
  // アンマウント済みか。後片付けの書き出しの後に届く変更通知で自動保存を張らないため
  const unmountedRef = useRef(false);
  // 外から内容が差し替わると決まった（applyExternalDoc）。外枠が作り直すまでの隙間に届く変更通知と、
  // 古い内側のアンマウント時の書き出しで、前の内容を書かないための締め。作り直された内側は
  // 別のインスタンス（別の ref）なので、ここは下ろさない
  const replacingRef = useRef(false);
  // ゴミ箱のノートは読むだけ。開いただけ・表示の都合の変更通知で書き戻さないための口
  // （ゴミ箱に入る前の未保存がある分だけは書く）
  const trashedRef = useRef(trashed);
  trashedRef.current = trashed;
  const sidePeekRef = useRef<HTMLDivElement>(null);
  const labelAutoRef = useRef<(() => void) | null>(null);
  // onSaved は毎レンダリング新しい関数になり得るため ref 経由で参照する
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onOpenNoteInPeekRef = useRef(onOpenNoteInPeek);
  onOpenNoteInPeekRef.current = onOpenNoteInPeek;
  // ピークの操作で別の面へ移るとき（閉じる・全画面・ローカルビュー・ピーク内のリンク）は、
  // 未保存の編集を保存し、書き込み中の保存も済ませてから go を呼ぶ（理由は peek-leave.ts）
  const leavePeek = useCallback((go: () => void) => {
    leaveAfterSave(
      { unsaved: unsavedRef.current, saving: pendingPeekSave(noteId) !== null },
      {
        cancelTimer: () => {
          if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        },
        save: async () => {
          await doSaveRef.current();
        },
        waitSaved: async () => {
          await pendingPeekSave(noteId);
        },
        go,
      },
    );
  }, [noteId]);
  // このピークで開いているノートの本文内の @メンションラベルを、他ノートの
  // リネームに合わせてその場で書き換える。ファイル直書きだとピークの次の
  // オートセーブが旧内容で上書きして伝播が巻き戻るため、エディタ経由で書き換えて
  // 通常のオートセーブ経路（updateBlock → onChange → doSave → onSaved）に乗せる。
  // 戻り値は書き換えたか（mention-live: propagateMentionRename がファイルを
  // 直接書き換えるかどうかの判定に使う）。
  //
  // 呼び口は 2 つ: (1) メインエディタが自分に付随するこのピークを直接呼ぶ
  // applyMentionRenameRef（旧来の専用配線。付随ピークのみ）、(2) このピークが
  // どこから開いたもの（付随・一覧・素材ギャラリー）でも登録される
  // registerLivePeek の applyMentionRename（propagateMentionRename が汎用的に呼ぶ）。
  // 実装はどちらも同じ関数を指す（作り直さない）。
  const noteIndexPropRef = useRef(noteIndex);
  noteIndexPropRef.current = noteIndex;
  // mention-live: 開いた直後でまだ準備ができていない（editor 実体が無い／このピークの
  // linkStore にまだリンクが復元されていない）うちに届いた改名を覚えておき、準備が
  // 揃った時点で当てる（block-link/mention-rename.ts の共有実装。メインエディタの
  // registerLivePeek 口と同じものを使う）。
  const mentionRenameQueueRef = useRef<LiveMentionRenameQueue>(createLiveMentionRenameQueue());
  // 実際にエディタへ当てる処理そのもの（ready かどうかに関係なく呼べる）。
  // flushPending からも、ready 判定が真だったときの即時適用からも、この 1 つを使う。
  // linksOverride: リンクの復元 effect からの flush は、linkStore（restoreLinks が
  // setState する React state）の再レンダーを待たずに同じ関数呼び出しの中で行うため、
  // linkStoreRef.current.getAllLinks() はまだ restoreLinks 前の古いリンクを指している
  // （setState は非同期）。その場合は、その effect がすでに持っている「読み込んだ doc から
  // 組んだリンク配列」をそのまま渡してもらい、store の再レンダー待ちをしない
  const applyQueuedMentionRenameRef = useRef((r: PendingMentionRename, linksOverride?: BlockLink[]): boolean => {
    const editor = editorRef.current;
    if (!editor) return false;
    return applyMentionRenameToLiveEditor(
      editor,
      linksOverride ?? linkStoreRef.current.getAllLinks(),
      (nid) => noteIndexPropRef.current?.notes.find((n) => n.noteId === nid)?.title,
      r.renamedNoteId,
      r.oldTitle,
      r.newTitle,
      { includeWikiLabels: r.includeWikiLabels, tableMeta: tableMetaStoreRef.current },
    );
  });
  const applyMentionRenameFnRef = useRef(
    (rawRenamedId: string, oldTitle: string, newTitle: string, includeWikiLabels: boolean): boolean => {
      // ready の 2 条件: (a) エディタの実体がある、(b) 開いた doc のリンクがこのピークの
      // linkStore に復元済み（linksRestoredRef）。
      // (b) が無いと、リンクが 0 件の linkStore を見て「直すものが無い」と誤判定し、
      // 覚えていた改名を捨ててしまう（実機で確認済みの取りこぼし）
      const ready = !!editorRef.current && !!docRef.current && linksRestoredRef.current;
      return mentionRenameQueueRef.current.applyOrDefer(
        ready,
        applyQueuedMentionRenameRef.current,
        rawRenamedId,
        oldTitle,
        newTitle,
        includeWikiLabels,
      );
    },
  );
  useEffect(() => {
    if (!applyMentionRenameRef) return;
    applyMentionRenameRef.current = applyMentionRenameFnRef.current;
    return () => {
      applyMentionRenameRef.current = null;
    };
  }, [applyMentionRenameRef]);
  // cachedDoc は「開いた瞬間を即時表示する」ための mount 時スナップショットに固定する。
  // 開いている間に親の doc キャッシュが更新されて prop の参照が変わっても
  // （onSaved → reindexNoteFromDoc 直後など）、load effect を再発火させて編集中の
  // docRef / オートセーブ状態を巻き戻してはいけない。ノートの切り替えは親が
  // key={noteId} で remount して処理する。
  const initialCachedDocRef = useRef(cachedDoc);
  // 読み込み中か。外から内容が差し替わったとき、読み込みの途中なら断る（applyExternalDoc）
  const loadingRef = useRef(true);
  loadingRef.current = loading;
  const reopenWithDocRef = useRef(reopenWithDoc);
  reopenWithDocRef.current = reopenWithDoc;
  const initialCachedDoc = initialCachedDocRef.current;

  // ノート読み込み。開く doc は次の順で決める:
  //   1) 同じノートの保存が列に残っていれば（閉じた・作り直した直前のピークが書き出し中）、
  //      書き終わるのを待ち、その結果と親の doc キャッシュの新しい方で開く。mount 時の
  //      cachedDoc はその保存より前の写しなので使わない — 使うと初期化で走る自動保存が
  //      古い本文を書き戻す（素材ギャラリーで素材を切り替えるとピークごと作り直される）
  //   2) mount 時の cachedDoc があれば API は呼ばない（親のキャッシュの方が新しければそちら）
  //   3) どちらも無ければ API から読む
  // 直前のピークの後片付け（書き出し）は、同じコミットのこの effect より先に走る。
  useEffect(() => {
    let cancelled = false;
    // 決めた doc で開く。unsaved は直前のピークが書けなかった doc で開くとき
    // （その編集はどこにも保存されていないので、未保存のまま持って次の保存で書く）
    const open = (d: GraphiumDocument, unsaved = false) => {
      setDoc(d);
      docRef.current = d;
      setLoading(false);
      setError(null);
      unsavedRef.current = unsaved;
      setSaveStatus(unsaved ? "dirty" : "saved");
      // 「最後に保存先にあった形」の基準（no-write-on-open）。unsaved で開くとき
      // （直前のピークの書き出し失敗を引き継ぐ）は d がまだディスクに無いので基準にしない
      lastSavedFormRef.current = unsaved ? null : buildSavedForm(d);
      // 書けなかった内容を引き継ぐときは、保存先の内容に近い親のキャッシュを使う
      storedDocRef.current = unsaved ? (getCachedDocRef.current?.(noteId) ?? null) : d;
      savedModifiedAtRef.current = d.modifiedAt;
      // 次の版の差分の相手は、保存先にいまあるページ。unsaved で開くとき（直前のピークの書き出しが
      // 失敗した）の d は書けなかった編集を含むので、相手にすると次の保存の差分が空になり、その編集が
      // 版なしで書かれる。そのときは親のキャッシュ（保存できた doc）のページを相手にする
      // （無ければ null — 版は本文全体を足した差分で刻まれる）
      prevPageRef.current = unsaved
        ? (getCachedDocRef.current?.(noteId)?.pages?.[0] ?? null)
        : (d.pages?.[0] ?? null);
      // エディタが先に用意できていれば、基準の本文をエディタのものに差し替える
      // （まだなら handleEditorReady が行う）
      openedDocRef.current = unsaved ? null : d;
      settleOpenedBaseline();
      // 文脈ラベル（タイトル直下のタグ行）は開いた doc から一度だけ取り込む。以降の
      // 本文編集による doc 変化では取り直さない（ローカル state が正）
      setPeekContexts(normalizeNoteContexts(d.noteContexts) ?? []);
    };
    // 親の doc キャッシュ（onSaved → reindexNoteFromDoc で進む）の方が新しければそちら
    const newest = (d: GraphiumDocument) => {
      const latest = getCachedDocRef.current?.(noteId);
      return latest && isIncomingDocNewer(latest, d) ? latest : d;
    };

    const pending = pendingPeekSave(noteId);
    if (pending) {
      setLoading(true);
      setError(null);
      setDoc(null);
      setSaveStatus("saved");
      void pending.then((outcome) => {
        if (cancelled) return;
        const d = newest(outcome.doc);
        open(d, !outcome.saved && d === outcome.doc);
      });
      return () => {
        cancelled = true;
      };
    }

    if (initialCachedDocRef.current) {
      // 外から差し替わった内容で開き直したとき（forceOpenDoc）は、その内容そのもので開く
      // （親のキャッシュは、差し替えた内容より新しい時刻を持つことはないが、念のため通さない）
      open(forceOpenDoc ? initialCachedDocRef.current : newest(initialCachedDocRef.current));
      return;
    }

    setLoading(true);
    setError(null);
    setDoc(null);
    setSaveStatus("saved");
    docRef.current = null;

    // wiki:xxxx 形式のIDの場合は loadWikiFile を使用。
    // snapshot:xxxx は手動で残した版（不変の全文スナップショット、読み取り専用）。
    const isWiki = noteId.startsWith("wiki:");
    const isSnapshot = noteId.startsWith("snapshot:");
    const past = isSnapshot
      ? loadSnapshotPreferringSeal(getActiveProvider(), noteId.replace(/^snapshot:/, ""))
      : noteId.startsWith(CHECKPOINT_PEEK_PREFIX)
        ? loadCheckpoint(getActiveProvider(), noteId.slice(CHECKPOINT_PEEK_PREFIX.length))
        : null;
    const loadFn = noteId.startsWith(EXAMPLE_PEEK_PREFIX)
      ? loadExampleDoc(noteId, getLocale())
      : past
      ? past.then((d) => {
          if (!d) throw new Error(tStatic("sidePeek.loadError"));
          return d;
        })
      : isWiki
        ? getActiveProvider().loadWikiFile?.(noteId.replace(/^wiki:/, ""))
        : getActiveProvider().loadFile(noteId);

    (loadFn ?? Promise.reject(new Error("Wiki not supported")))
      .then((d) => {
        if (!cancelled) open(d);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : tStatic("sidePeek.loadError")
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
    // 依存は noteId のみ。tableMetaStore を入れてはいけない — Provider の value は
    // 毎レンダリング新オブジェクトなので、読み込み完了 → restore（setMetas）→
    // Provider 再レンダー → この effect 再発火 → setLoading(true) で再読み込み…と
    // 無限ループになり、cachedDoc を持たない版（snapshot:）や wiki のピークで
    // 「読み込み中」と本文が高速に切り替わり続ける。store は ref 経由で参照する。
  }, [noteId]);

  // ドキュメント読み込み後にラベル・リンクを復元（1 回の読み込みにつき 1 度だけ）
  // setLabel / restoreLinks は useCallback で安定な参照。
  // タイトルや文脈ラベルの変更も setDoc で doc を作り直すが、pages は読み込み時のまま。
  // そこで走り直すと、このピークで加えた注釈・リンク・配置揃え（ピークで作った
  // 時系列テーブルの登録など）が読み込み時の状態に戻り、次の自動保存で確定してしまう
  const { setLabel } = labelStore;
  const { restoreLinks } = linkStore;
  useEffect(() => {
    if (!doc) return;
    const page = doc.pages?.[0];
    if (!page) return;
    if (restoredPagesRef.current === doc.pages) return;
    restoredPagesRef.current = doc.pages;
    // mention-live: このピークの寿命中、リンクの復元は一度で十分（以後 doc は外部の
    // 書き換えを読み込み直さない）。保存で docRef.current.pages の参照が変わっても
    // 巻き戻さない単純な boolean にする
    linksRestoredRef.current = true;

    // ラベル復元
    if (page.labels) {
      for (const [blockId, label] of Object.entries(page.labels)) {
        setLabel(blockId, label);
      }
    }
    // リンク復元（provLinks + knowledgeLinks、v1 互換: links）
    const allLinks = [
      ...(page.provLinks ?? []),
      ...(page.knowledgeLinks ?? []),
      ...((page as any).links ?? []),
    ];
    if (allLinks.length > 0) {
      restoreLinks(allLinks);
    }
    // ブロック配置揃え復元（table / audio / file 用サイドストア）
    blockAlignmentStoreRef.current.restoreSnapshot(page.blockAlignments);
    memoQuoteStoreRef.current.restoreSnapshot(page.memoQuotes);
    // テーブル注釈（名前・取り込み元・列のふるまい）。メインと同じく旧 logTables /
    // indexTables はここで変換する。これが無いとピークでは表の名前も
    // 取り込み元バッジも出ず、長い表の折りたたみも効かない
    const tableMeta = migrateTableMeta(page);
    tableMetaStoreRef.current.restore(tableMeta);
    // 日時が入る列を持つテーブルの行数を先に記録しておく（開いて最初の行追加から
    // 日時が入るように）。エディタがまだ無ければ空振りし、エディタができたときの
    // effect が記録する（メインの初期データの復元と同じ）
    primeLogTableRowTracking(
      editorRef.current,
      page.blocks,
      Object.entries(tableMeta ?? {})
        .filter(([, meta]) => hasColumnType(meta, "datetime-auto"))
        .map(([blockId]) => blockId),
      // 復元直後はストアがまだ古いので、いま読んだ注釈から日時の列を引く
      {
        columnNameOf: (blockId) =>
          findColumnNameByType(tableMeta?.[blockId], "datetime-auto"),
      },
    );
    // mention-live: リンクの復元がここで終わった。エディタの実体がすでにあれば
    // ready の両条件（editor 実体・リンク復元済み）が揃ったので、準備待ちで
    // 覚えていた改名をここで当てる。まだ無ければ handleEditorReady 側の effect が拾う。
    // restoreLinks は setState（非同期）なので、linkStoreRef.current.getAllLinks() は
    // まだこの直前の呼び出しを反映していない可能性がある — ここで組んだ allLinks を
    // そのまま渡し、store の再レンダーを待たない
    if (editorRef.current) {
      mentionRenameQueueRef.current.flushPending((r) => applyQueuedMentionRenameRef.current(r, allLinks));
    }
  }, [doc, setLabel, restoreLinks]);

  // チャットの回答の番号から開いたとき、AI に渡した文の所まで送って色を付ける
  const passageFocus = usePeekPassageFocus(noteId, wrapperEl, !loading && !!sidePeekEditor, () =>
    editorRef.current ? noteLines(editorRef.current.document) : null,
  );

  // エディタ準備完了時（依存を安定化し、SandboxEditor の不要な再実行を防ぐ）
  const handleEditorReady = useCallback((editor: any) => {
    editorRef.current = editor;
    setSidePeekEditor(editor);
    // 開いただけで書き込まない: 基準の本文を、エディタが読み込んだ直後のものに差し替える
    settleOpenedBaseline();
    // mention-live: リンクの復元がエディタ実体より先に終わっていた場合はここで拾う
    // （上の doc effect の時点ではエディタがまだ無く flushPending を呼べなかった）
    if (linksRestoredRef.current) {
      mentionRenameQueueRef.current.flushPending(applyQueuedMentionRenameRef.current);
    }
  }, []);

  // ラベル自動設定のセットアップ（editor 準備後・ストア更新のたびに貼り直す）。
  // label-auto は「渡された labelStore の labels Map」を読んで継承・孤立清掃を判断するが、
  // labelStore / linkStore は毎レンダリング新オブジェクトになる。editor 準備時に一度だけ
  // 捕捉すると空 Map に凍結され、読み取りが最新ラベルを見られず継承も清掃も効かない。
  // メインエディタは handleEditorReady の deps [labelStore, linkStore] で再セットアップして
  // これを回避しているが、ピークは handleEditorReady を安定化しているため、専用 effect で
  // 最新ストアを渡し直す。実際の発火は handleChange 内の labelAutoRef.current?.() が担う。
  useEffect(() => {
    if (!sidePeekEditor) return;
    labelAutoRef.current = setupLabelAutoAssign(sidePeekEditor, labelStore, linkStore);
  }, [sidePeekEditor, labelStore, linkStore]);

  // ペーストされたノート・Knowledge のリンク（#note/<id> 等）を本文に入れる表示名へ、
  // 素材のリンク（#assets/<種類>/<fileId>）を素材へ解決する。
  // listener の closure が stale にならないよう ref 経由で最新の noteIndex / mediaIndex を参照する。
  const resolveNoteLinkTitleRef = useRef<(fileId: string) => string | null>(() => null);
  resolveNoteLinkTitleRef.current = (fileId: string) => mentionLabelOfRef.current(fileId);
  const resolveAssetLinkRef = useRef<(fileId: string) => { name: string; type: string } | null>(() => null);
  resolveAssetLinkRef.current = (fileId: string) => mediaIndex?.media.find((m) => m.fileId === fileId) ?? null;
  // noteLinks の書き込み口（updateNoteLinks。宣言はこの後）を paste リスナーから呼ぶための ref
  const updateNoteLinksRef = useRef<UpdateNoteLinks>(() => {});

  // クリップボード処理（メインエディタ src/note-app.tsx の handleEditorReady 内と挙動を揃える）:
  //   copy) 選択ブロックの labels / links を buildClipboardPayload でシリアライズし、
  //         カスタム MIME ＋ text/html の base64 コメントに載せて運ぶ
  //   paste) Graphium ペイロードがあれば applyClipboardPayload で labels / links を復元し、
  //          全ペーストで inline entityId を再発番する。以下の救済も行う:
  //     1) ノートリンク（…#note/<id>）単体 → @タイトル のメンションに変換
  //     2) 空のリスト項目への paste 救済（BlockNote の paragraph 置換を防ぐ）
  //     3) URL 単体 → ブックマーク/リンク選択メニュー（UrlPasteMenu）
  // クリップボードリスナーの二重登録に備えてイベント単位の既処理フラグ＋
  // stopImmediatePropagation で 1 回だけ処理する。
  // ※ ピークは独自の LabelStoreProvider / LinkStoreProvider を持つため、
  //   effect closure が stale ストアを掴まないよう labelStoreRef / linkStoreRef を使う。
  useEffect(() => {
    const editor = sidePeekEditor;
    if (!editor) return;
    // URL 単体ペーストならブックマーク選択メニューを出す。位置は表示直前に計算する
    // （paste イベント同期時は空ブロックの caret rect が全ゼロを返し左上に張り付く）
    const maybeShowUrlPasteMenu = (rawText: string | undefined, blockId: string) => {
      const text = rawText?.trim();
      if (!text || !isHttpUrl(text)) return;
      setTimeout(() => {
        setPastedUrl({ url: text, position: computeUrlPasteMenuPosition(editor, blockId), blockId });
      }, 100);
    };

    // 単一トークンの Graphium ノートリンク（…#note/<id>）を @タイトル のメンション
    // に変換する。処理した場合 true を返す（呼び出し元で return する）。
    // 変換と記録（reference リンク・noteLinks の派生関係・二重登録ガード）はメインと共通の
    // mention-insert.ts。以前はピークだけ noteLinks を記録せず、貼り付けで入れたノートへの
    // 線がグラフ・来歴に出なかった。insertInlineContent の onChange で自動的に dirty 化・保存される
    const tryConvertNoteLinkPaste = (e: ClipboardEvent, pastedText: string): boolean =>
      convertNoteLinkPaste(e, pastedText, {
        editor,
        getEditor: () => editorRef.current,
        resolveTitle: (noteId) => resolveNoteLinkTitleRef.current(noteId),
        resolveAsset: (fileId) => resolveAssetLinkRef.current(fileId),
        // @ メニューの素材と同じく docRef に積む（doSave が docRef.current を spread する）
        citeAsset: (fileId) => {
          const cur = docRef.current;
          if (cur && !(cur.citedAssetFileIds ?? []).includes(fileId)) {
            docRef.current = { ...cur, citedAssetFileIds: [...(cur.citedAssetFileIds ?? []), fileId] };
          }
        },
        addLink: (params) => linkStoreRef.current.addLink(params),
        // この effect は [sidePeekEditor] でしか張り直さないので、最新の書き込み口を ref で読む
        updateNoteLinks: (update) => updateNoteLinksRef.current(update),
        isKnowledge: (id) => isKnowledgeTargetRef.current(id),
      });

    // copy: 選択範囲の labels / links をクリップボードに載せて運ぶ（メインと同じ Phase 3）。
    // Chrome はカスタム MIME を OS clipboard へ書き出す際に捨てるため、
    //   1. 同タブ内で完結する場合に備えて application/x-graphium-clipboard にも setData
    //   2. OS clipboard 経由でも生存させるため text/html の先頭に base64 ペイロードを埋め込む
    // capture phase だけだと ProseMirror が後から text/html を上書きするため、bubble phase でも埋め込む。
    // cut: コピーと同じものに加えて、移した先で付け直すものを運ぶ（メインと共通。cut-move.ts）
    const selectionPayload = (cut: boolean) => {
        let blockIds: string[] = [];
        const selection = editor.getSelection?.();
        const selectedBlocks = selection?.blocks;
        if (selectedBlocks && selectedBlocks.length > 0) {
          blockIds = flattenBlockIds(selectedBlocks);
        } else {
          // フォールバック: カーソル位置のブロック 1 つ（部分テキスト選択など）
          const cursorBlock = editor.getTextCursorPosition?.()?.block;
          if (cursorBlock?.id) blockIds = [cursorBlock.id];
        }
        if (blockIds.length === 0) return null;
        const allLinks = linkStoreRef.current.getAllLinks();
        return buildClipboardPayload({
          blockIds,
          getLabel: (id) => labelStoreRef.current.getLabel(id),
          getAttributes: (id) => labelStoreRef.current.getAttributes(id),
          allLinks,
          ...(cut && {
            move: {
              noteId: linkStoreRef.current.noteId,
              getTableMeta: (id: string) => tableMetaStoreRef.current.metas.get(id),
              getMediaLabel: (id: string) => docRef.current?.pages?.[0]?.mediaInlineLabels?.[id],
            },
          }),
          // @リンクは、コピーした中身に @ラベル があるものだけ（表の 1 行の中ならその行の分だけ）運ぶ（メインと共通）
          ...mentionCopyContext(editor, (target) => mentionLabelOfRef.current(target)),
          // 計算と書き戻し先の表を一緒にコピーしたら id を運ぶ（メインと共通）
          carriesBlockIds: hasCalcTargetWithin(editor, blockIds),
          getType: (id) => editor.getBlock?.(id)?.type,
        });
    };
    const copyListener = (e: ClipboardEvent) => {
      try {
        const payload = selectionPayload(false);
        if (payload) writeClipboardPayload(e, payload);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("[Graphium copy] error", err);
      }
    };
    const cutListeners = createCutListeners(() => selectionPayload(true));

    const onPaste = (e: ClipboardEvent) => {
      // 0) 文字だけのタブ区切り: 空の行では表に、表のセルではそこから広げる（メインと共通）
      if (handleTsvPaste(editor, e)) return;
      // 1) 空のリスト系ブロックへのテキスト paste は BlockNote がブロック自体を
      //    paragraph に置換してしまうため、ブロック型を保ったまま差し込む。
      //    Graphium ペイロード（複数ブロック）は構造が保たれるため下の payload 処理に流す。
      const cursorBlock = editor.getTextCursorPosition?.()?.block;
      const listBlockTypes = new Set(["checkListItem", "bulletListItem", "numberedListItem"]);
      if (
        cursorBlock &&
        listBlockTypes.has(cursorBlock.type) &&
        Array.isArray(cursorBlock.content) &&
        cursorBlock.content.length === 0 &&
        e.clipboardData
      ) {
        const graphiumPayload = readClipboardPayload(e.clipboardData);
        // @リンクだけのペイロード（段落の文字のコピー）はブロックの構造を運ばないので救済する
        const hasGraphiumPayload = !!graphiumPayload && carriesBlockStructure(graphiumPayload);
        const plain = e.clipboardData.getData("text/plain");
        if (!hasGraphiumPayload && plain) {
          const cleaned = plain.replace(/\r?(?<!\n)\n+$/g, "");
          const token = cleaned.trim();
          if (token && !/\s/.test(token) && tryConvertNoteLinkPaste(e, token)) return;
          // 複数行で HTML にリストなどの構造があれば BlockNote の貼り付けに任せる
          if (hasStructuredHtml(plain, e.clipboardData.getData("text/html"))) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          // 複数行（別のページの箇条書きなど）は Markdown として読み、ブロックに分けて入れる
          if (pasteMultilineIntoEmptyListItem(editor, cursorBlock, plain)) return;
          editor.updateBlock(cursorBlock, { content: buildPastedTextContent(cleaned) });
          maybeShowUrlPasteMenu(cleaned, cursorBlock.id);
          return;
        }
      }

      // 全コピペ共通: 挿入後にインライン entityId を再発番する後処理（メインと同じ Phase E）。
      // 同 entityId 共有は意図しない場合が多いので、コピー範囲内では一貫した
      // 新 ID に置き換える（旧 ID 同一なら新 ID も同一になる remap）。
      const beforeIdsForRegen = new Set(flattenBlockIds(editor.document));
      const valuesBeforePaste = snapshotValues(editor);
      // 切り取って移した画像の物の ID（値の付き先を保つ）
      let movedEntities = new Map<string, string>();
      const scheduleEntityRegen = () => {
        setTimeout(() => {
          settlePastedValues(editor, valuesBeforePaste);
          const afterIds = flattenBlockIds(editor.document);
          const newIds = new Set(afterIds.filter((id) => !beforeIdsForRegen.has(id)));
          if (newIds.size === 0) return;
          // 表の行の identity も同じ理由で、元の表と重なる分だけ振り直す（元の表の行を守る）
          remintPastedRowIdentities(editor, newIds);
          regenInlineEntitiesInBlocks(editor, newIds, movedEntities);
        }, 0);
      };

      // 2) Graphium ペイロード（ブロックコピー）を適用: labels / links を復元する。
      //    1) 同タブ内はカスタム MIME、2) OS clipboard 経由は text/html コメントから取り出す。
      //    どちらも、このアプリがコピーした中身と一緒に来たときだけ読む（readClipboardPayload）
      const payload = readClipboardPayload(e.clipboardData);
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
              setLabel: (blockId, label) => labelStoreRef.current.setLabel(blockId, label),
              setAttributes: (blockId, attrs) => labelStoreRef.current.setAttributes(blockId, attrs),
              addLink: (params) => linkStoreRef.current.addLink(params),
            });
            // 一緒に貼った表を指すよう、計算ブロックの書き戻し先を貼り替える（メインと共通）
            remapCalcTargetsInEditor(editor, idMap);
            movedEntities = applyCutMove(editor, payload, idMap, {
              noteId: linkStoreRef.current.noteId,
              getAllLinks: () => linkStoreRef.current.getAllLinks(),
              addLink: (link) => linkStoreRef.current.addLink(link),
              setTableMeta: (blockId, meta) => tableMetaStoreRef.current.replaceMeta(blockId, meta),
              setMediaLabel: writePeekMediaLabel,
            });
          }
          // @リンク（ノート・素材行き）は、貼った先に入ったメンションの分だけ記録し直す
          // （メインと共通。mention-paste.ts）。記録先はこのピークのもの — 引用素材と
          // noteLinks はピークで開いているノートの docRef に積む
          applyPastedMentionLinks(editor, payload, idMap, {
            addLink: (params) => linkStoreRef.current.addLink(params),
            getAllLinks: () => linkStoreRef.current.getAllLinks(),
            labelOfTarget: (target) => mentionLabelOfRef.current(target),
            citeAsset: (fileId) => citeAssetInPeekRef.current(fileId),
            updateNoteLinks: (update) => updateNoteLinksRef.current(update),
            isKnowledge: (id) => isKnowledgeTargetRef.current(id),
          }, rowRemap);
        }, 0);
        scheduleEntityRegen();
        return;
      }

      // Graphium ペイロード以外でも entity 再発番は走らせる（プレーン Markdown / HTML 等）
      scheduleEntityRegen();
      // 貼り付けで入った外部 URL の画像を素材へ取り込むのは、ここではなく
      // エディタの onChange から呼ぶ useRemoteImageImport（blocks/remote-content）。
      // メインエディタと同じく、挿入経路ごとではなく変更ハンドラ 1 箇所に集約してある。

      // 3) ノートリンク（…#note/<id>）単体 → @タイトルのメンションに変換
      const pastedText = e.clipboardData?.getData("text/plain")?.trim();
      if (pastedText && !/\s/.test(pastedText)) {
        if (tryConvertNoteLinkPaste(e, pastedText)) return;
        // 共有エントリの引用リンク（#shared/<id>）単体 → 引用カードに変換
        if (tryConvertSharedCitationPaste(e, pastedText, () => editorRef.current)) return;
      }

      // 4) URL 単体ペースト → ブックマーク選択メニュー
      if (!cursorBlock) return;
      maybeShowUrlPasteMenu(e.clipboardData?.getData("text/plain"), cursorBlock.id);
    };

    let dom: HTMLElement | null = null;
    let attempts = 0;
    const attach = () => {
      dom = editor.domElement ?? null;
      if (!dom) {
        if (attempts++ < 60) requestAnimationFrame(attach);
        return;
      }
      dom.addEventListener("paste", onPaste, true);
      // copy は capture / bubble の両方に登録する（capture で setData した内容を
      // ProseMirror が clearData している場合、bubble の最後でもう一度 setData する）
      dom.addEventListener("copy", copyListener, true);
      dom.addEventListener("copy", copyListener, false);
      dom.addEventListener("cut", cutListeners.capture, true);
      dom.addEventListener("cut", cutListeners.bubble, false);
    };
    attach();
    return () => {
      dom?.removeEventListener("paste", onPaste, true);
      dom?.removeEventListener("copy", copyListener, true);
      dom?.removeEventListener("copy", copyListener, false);
      dom?.removeEventListener("cut", cutListeners.capture, true);
      dom?.removeEventListener("cut", cutListeners.bubble, false);
    };
  }, [sidePeekEditor]);

  // ピーク内の @メンションクリック → ノートはピークで開き直し、素材は素材ピークへ。
  // note-app の document ハンドラはピーク内（data-side-peek 配下）をスキップするので、
  // ここで「このピーク自身の linkStore」を使って厳密な ID に解決する（同名ノートでも正しい）。
  // 解決と振り分けは note-app と共通の関数を通す（片方だけ直す移植漏れで、ピークでは
  // @txt などのデータ素材が開かず、表の中では同じ表の別リンクへ飛んでいた）。
  // ピークを離れる開き方は leavePeek を通し、未保存の編集を書き出してから移る
  useEffect(() => {
    if (!onOpenNoteInPeek) return;
    const root = sidePeekRef.current;
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // ファイルの行の名前 → 素材ピークへ（@素材 と同じ）
      const fileEntry = onOpenMaterialPeek ? fileRowEntryAt(e, getLatestMediaIndex() ?? mediaIndex) : null;
      if (fileEntry) {
        e.preventDefault();
        e.stopPropagation();
        leavePeek(() => onOpenMaterialPeek!(fileEntry));
        return;
      }
      // ピーク本文内の通常リンク（http(s)）は URL リーダーのピークで開き直す。
      // note-app の document ハンドラはピーク内をスキップするので、ここで拾わないと
      // クリックが無反応（Web）／外部ブラウザ直行（旧 Tauri 挙動）になる。
      const linkEl = target.closest("a[href]") as HTMLAnchorElement | null;
      if (linkEl && linkEl.closest('[contenteditable="true"]')) {
        const link = classifyEditorLink(linkEl);
        if (link.kind === "peek") {
          const href = link.url;
          e.preventDefault();
          e.stopPropagation();
          if (onOpenMaterialPeek) {
            leavePeek(() => onOpenMaterialPeek(buildUrlPeekEntry(href, mediaIndex ?? null)));
          } else {
            void openExternalUrl(href);
          }
          return;
        }
      }
      // 「続きは『…』へ」の行と、口の中の続きのノート → この面で開き直す（主の画面と同じ）
      const openNoteId = target.closest("[data-open-note-id]")?.getAttribute("data-open-note-id");
      if (openNoteId) {
        e.preventDefault();
        e.stopPropagation();
        leavePeek(() => onOpenNoteInPeek(openNoteId));
        return;
      }
      // 外部参照インプット行（data-row-identity）: このピークの linkStore で
      // informed_by を解決し、参照元ノートをピークで開き直す（@と同じ導線）
      const rowIdentityEl = target.closest("[data-row-identity]");
      if (rowIdentityEl && target.closest('[contenteditable="true"]')) {
        const identity = rowIdentityEl.getAttribute("data-row-identity");
        const extLink = identity
          ? linkStoreRef.current
              .getAllLinks()
              .find(
                (l) =>
                  l.type === "informed_by" && !!l.targetNoteId && l.sourceEntityId === identity,
              )
          : null;
        if (extLink?.targetNoteId) {
          e.preventDefault();
          e.stopPropagation();
          const sourceNoteId = extLink.targetNoteId;
          leavePeek(() => onOpenNoteInPeek(sourceNoteId));
          return;
        }
      }
      // インデックステーブルの先頭列も本文と同じに扱う。行ノートにつながった行は
      // 行アイコン層の透明な覆いが先にクリックを受けて行ノートを開くので、ここへ来るのは
      // つながっていない行のメンション（@素材 など）だけ（note-app と同じ）
      const mention = readMentionAt(target);
      if (!mention) return;
      const peekDoc = docRef.current;
      const peekLinks = linkStoreRef.current.getAllLinks();
      const peekId = resolveMentionClickTarget({
        ...mention,
        links: peekLinks,
        noteIndex,
        media: mediaIndex?.media,
        citedAssetFileIds: peekDoc?.citedAssetFileIds,
        derivedFromNotes: peekDoc?.wikiMeta?.derivedFromNotes,
      });
      if (!peekId) return;
      e.preventDefault();
      e.stopPropagation();
      // References の「Source: @ラベル」等の外部ソース ID は素材ピーク（素材ピークの無い
      // 画面では URL だけ外部ブラウザ）へ。ノートピークとして開き直すと loadFile が
      // 失敗して「読み込みに失敗しました」になる。chat: は開ける実体が無いので何もしない。
      // 外部ブラウザはピークを離れないので、その場で開く
      const openMaterial = onOpenMaterialPeek;
      const openMemo = onOpenMemoSource;
      openPeekTarget(peekId, mediaIndex, {
        openNote: (id) => leavePeek(() => onOpenNoteInPeek(id)),
        openMaterial: openMaterial && ((entry, focus) => leavePeek(() => openMaterial(entry, focus))),
        openUrlFallback: (url) => void openExternalUrl(url),
        // メモはアプリ内に実体があるので、メモギャラリーの該当詳細を開く
        openMemo: openMemo && ((captureId) => leavePeek(() => openMemo(captureId))),
      }, mentionClickFocus({ blockId: mention.blockId, links: peekLinks }, peekId));
    };
    root.addEventListener("click", onClick, true);
    return () => root.removeEventListener("click", onClick, true);
  }, [onOpenNoteInPeek, onOpenMaterialPeek, onOpenMemoSource, noteIndex, mediaIndex, sidePeekEditor, leavePeek]);

  // データ表への計算列は本文を変えないので、宣言の変化でも列を配り直す（note-app と同じ）
  useEffect(() => {
    if (!sidePeekEditor) return;
    publishTableColumns(sidePeekEditor, tableMetaStore);
  }, [sidePeekEditor, tableMetaStore.calcWritebacks]);

  // 列の保護（note-app と同じ。サイドピークのエディタはメインと別のストアを持つ）
  useEffect(() => {
    if (!sidePeekEditor) return;
    setColumnProtectionResolver(sidePeekEditor, (blockId) => {
      const store = tableMetaStoreRef.current;
      return resolveTableProtection(store.metas.get(blockId), store.calcWritebacks, blockId);
    });
    return () => setColumnProtectionResolver(sidePeekEditor, null);
  }, [sidePeekEditor]);
  useEffect(() => {
    refreshColumnProtection(sidePeekEditor);
  }, [sidePeekEditor, tableMetaStore.metas, tableMetaStore.calcWritebacks]);

  // 日時が入る列を持つ表（行を足すと日時の列に日時が入る）の行数の記録
  useEffect(() => {
    if (!sidePeekEditor) return;
    // 開いたときの行数を、このエディタの分として先に記録しておく（開いて最初の行追加
    // から日時が入るように）。読み込み後の復元 effect でも記録するので、注釈の復元と
    // エディタの公開のどちらが先でも取りこぼさない（記録の無い表だけを埋めるので、
    // 二度呼んでも崩れない）
    primeLogTableRowTracking(
      sidePeekEditor,
      sidePeekEditor.document,
      tableMetaStoreRef.current.blockIdsWithColumnType("datetime-auto"),
      logTableColumnOptions(tableMetaStoreRef.current),
    );
  }, [sidePeekEditor]);

  // SidePeek エディタごとに picker callback を登録する。
  // 同じスラッシュアイテムを main editor / SidePeek 双方で使うため、
  // どちらのエディタからクリックされたかを WeakMap で識別する。
  useEffect(() => {
    if (!sidePeekEditor) return;
    setMediaPickerCallback(sidePeekEditor, (type) => {
      rememberTypingBeforePick(sidePeekEditor);
      setPickerMediaType(type);
    });
    setMemoPickerCallback(sidePeekEditor, () => setMemoPickerOpen(true));
    setBookmarkPickerCallback(sidePeekEditor, () => {
      rememberTypingBeforePick(sidePeekEditor);
      setUrlSlashPickerOpen(true);
    });
    setCitePickerCallback(sidePeekEditor, setCitePickerKind);
    setSharedCitePickerCallback(sidePeekEditor, () => setSharedCitePickerOpen(true));
    setChartAssetSourceCallback(sidePeekEditor, (onDone) => setChartAssetRequest({ onDone }));
    // 表の中身を読む側（計算ブロック）への配布（note-app と同じ理由・同じ経路）
    let publishTimer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      publishTableColumns(sidePeekEditor, tableMetaStore);
      applyCalcWritebacks(
        sidePeekEditor,
        tableMetaStore.calcWritebacks as Record<string, CalcWritebackRequest[]>,
      );
    };
    const offContentChange = subscribeEditorContentChange(sidePeekEditor, () => {
      if (publishTimer) clearTimeout(publishTimer);
      publishTimer = setTimeout(publish, 250);
    });
    // データ表の素材は本文の変更なしに後から届くので、到着でも配り直す
    const offDataArrived = subscribeDataTableData(() => {
      if (publishTimer) clearTimeout(publishTimer);
      publishTimer = setTimeout(publish, 250);
    });
    publish();
    setEditorSidePeekCallback(sidePeekEditor, (targetNoteId) => {
      // 外部ソース ID（pdf:/document:/data:/url: — グラフのパラメータ ↗ 等）は
      // ノートとして開けないので false を返し、メイン側の振り分け
      // （getIndexTableCallbacks().onOpenSidePeek → 素材ピーク）に倒す
      if (isExternalSourceId(targetNoteId)) return false;
      const callback = onOpenNoteInPeekRef.current;
      if (!callback) return false;
      leavePeek(() => callback(targetNoteId));
      return true;
    });
    return () => {
      setMediaPickerCallback(sidePeekEditor, null);
      setMemoPickerCallback(sidePeekEditor, null);
      setBookmarkPickerCallback(sidePeekEditor, null);
      setCitePickerCallback(sidePeekEditor, null);
      setSharedCitePickerCallback(sidePeekEditor, null);
      setChartAssetSourceCallback(sidePeekEditor, null);
      setEditorSidePeekCallback(sidePeekEditor, null);
      if (publishTimer) clearTimeout(publishTimer);
      offContentChange();
      offDataArrived();
    };
  }, [sidePeekEditor, tableMetaStore, leavePeek]);

  // スラッシュ用に「直前のスラッシュブロック」を退避する。
  // BlockNote はスラッシュアイテム選択時点で `/` を含む空ブロックの中身を消すが、
  // 完全に空のパラグラフが残るため、挿入後に削除して見た目をすっきりさせる。
  // currentBlock を都度取り直すと、ピッカーモーダル表示中にフォーカスが移って
  // cursor position が変わる可能性があるので、useState で記憶する。

  // 既存メディアから挿入（main editor の handlePickerSelect と同じ挙動）。
  // displayMode:
  //   "embed" → 中身を展開（pdf / file / image / video / audio ブロック）
  //   "link"  → @素材名 の inline リンク + citedAssetFileIds に登録
  //             （Cmd-K / チャットの AI がその素材を読めるようにする。
  //              doSave は docRef.current を spread するので一緒に永続化される）
  const handlePickerSelect = useCallback((entry: MediaIndexEntry, displayMode: AssetDisplayMode) => {
    const editor = editorRef.current;
    if (!editor) return;
    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) {
      setPickerMediaType(null);
      return;
    }
    // リンクした素材は中身を読めないので常に @リンク（note-app 側と同じ）
    if (resolvePickerDisplayMode(entry, displayMode) === "link") {
      const cur = docRef.current;
      if (entry.fileId && cur && !(cur.citedAssetFileIds ?? []).includes(entry.fileId)) {
        docRef.current = {
          ...cur,
          citedAssetFileIds: [...(cur.citedAssetFileIds ?? []), entry.fileId],
        };
      }
      // insertInlineContent の onChange 経由で自動保存される。
      // 入れた直後に linkStore にも外部ソース ID で記録する（main editor と同じ）。
      // クリックはこれで素材を厳密に引く。無いと素材名の逆引きになり、同名の素材が
      // あると取り違える（表のセルなら行の identity も控える）
      insertInlineAtSlash(
        editor,
        currentBlock,
        [
          { type: "text", text: `@${entry.name}`, styles: { textColor: "blue" } },
          { type: "text", text: " ", styles: {} },
        ],
        {
          clearBlock: isSlashOnlyBlock(currentBlock),
          onInserted: () => {
            if (!entry.fileId) return;
            recordMentionLink(editor, (p) => linkStoreRef.current.addLink(p), {
              sourceBlockId: currentBlock.id,
              targetNoteId: `${entry.type}:${entry.fileId}`,
            });
          },
        },
      );
      setPickerMediaType(null);
      return;
    }
    // セル内から選んだ画像はインライン画像として埋める（note-app 側と同じ分岐）
    if (entry.type === "image" && entry.fileId && currentBlock.type === "table") {
      insertInlineAtSlash(editor, currentBlock, [
        { type: "inlineImage", props: { fileId: entry.fileId, name: entry.name } } as any,
        { type: "text", text: " ", styles: {} },
      ], { clearBlock: isSlashOnlyBlock(currentBlock) });
      setPickerMediaType(null);
      return;
    }
    const newBlock = entry.type === "pdf"
      ? { type: "pdf", props: { url: entry.url, name: entry.name } }
      : entry.type === "document"
        ? { type: "file", props: { url: entry.url, name: entry.name } }
        : {
            type: entry.type === "video" ? "video" : entry.type === "audio" ? "audio" : "image",
            props: { url: entry.url, name: entry.name },
          };
    // 「/」だけのブロックは消す。入れた下の段落へカーソルを置く（main editor と同じ関数）
    insertMediaBlock(editor, currentBlock, newBlock, { removeAnchor: isSlashOnlyBlock(currentBlock) });
    setPickerMediaType(null);
  }, []);

  // /claims, /Insights で選んだ claim / atom ノートを引用挿入。
  // main editor (note-app.tsx handleCitePickerConfirm) と同じ流儀:
  // 青色 `@title` paragraph + knowledge レイヤの reference リンク。
  const handleCiteConfirm = useCallback((entries: NoteIndexEntry[]) => {
    const editor = editorRef.current;
    if (!editor || entries.length === 0) {
      setCitePickerKind(null);
      return;
    }
    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) {
      setCitePickerKind(null);
      return;
    }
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
    const content = currentBlock.content;
    if (
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
    ) {
      editor.removeBlocks([currentBlock]);
    }
    setCitePickerKind(null);
  }, [linkStore]);

  // 既存 URL ピッカーから挿入（main editor の handleUrlSlashPickerSelect と同じ挙動）。
  // displayMode "link" はインラインのハイパーリンク、"embed" は bookmark ブロック。
  const handleUrlSlashPickerSelect = useCallback((entry: MediaIndexEntry, displayMode: AssetDisplayMode) => {
    const editor = editorRef.current;
    if (!editor) return;
    const currentBlock = editor.getTextCursorPosition()?.block;
    if (!currentBlock) {
      setUrlSlashPickerOpen(false);
      return;
    }
    if (displayMode === "link") {
      insertInlineAtSlash(editor, currentBlock, [
        { type: "link", href: entry.url, content: [{ type: "text", text: entry.name, styles: {} }] },
        { type: "text", text: " ", styles: {} },
      ], { clearBlock: isSlashOnlyBlock(currentBlock) });
      // 既存エントリの usedIn にこのノートをマージする（peek の保存は syncUsedIn を
      // 通らないため。handleAddUrlBookmark は重複 URL のとき usedIn をマージする）
      onAddUrlBookmark?.({
        ...entry,
        usedIn: [{ noteId, noteTitle: docRef.current?.title ?? "", blockId: currentBlock.id }],
      });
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
    const content = currentBlock.content;
    if (
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
    ) {
      editor.removeBlocks([currentBlock]);
    }
    setUrlSlashPickerOpen(false);
  }, [onAddUrlBookmark, noteId]);

  // メモピッカーから挿入。メインのノートと同じ関数で、quote ブロック 1 個として挿入し、
  // 元のメモと紐づけ（ページの memoQuotes）、メモの usedIn も記録する
  const handleMemoSelect = useCallback((entry: CaptureEntry) => {
    const editor = editorRef.current;
    if (!editor) return;
    const currentBlock = editor.getTextCursorPosition()?.block;
    const blockId = insertMemoQuote(editor, entry, {
      after: currentBlock?.id,
      // スラッシュだけの空ブロックは取り除く
      replaceIfEmpty: currentBlock?.id,
    });
    if (blockId) {
      registerMemoQuote(memoQuoteStoreRef.current, blockId, entry);
      onRecordMemoUsage?.(entry.id, noteId, docRef.current?.title ?? "");
      // 保存は、挿入で起きるエディタの変更通知と、紐づけの変化を見る watcher が回す
    }
    setMemoPickerOpen(false);
  }, [noteId, onRecordMemoUsage]);

  // 表示・編集の基準ドキュメント。タイトル編集は doc（state）にのみ反映されるため
  // doc を優先する。初回レンダリング（load effect 実行前）は doc が null なので
  // mount 時の cachedDoc へフォールバックして即時表示を維持する。
  // （cachedDoc を優先すると title 編集が stale な cachedDoc.title に固定され、
  //  サイドピークで「タイトルが変えられない」不具合になる。）
  const effectiveDoc = doc ?? initialCachedDoc;
  // 本文に出てくるトピックの題に下線を付け、マウスを載せると説明を出す（試作機能・既定オフ。
  // メインのノートの画面と同じ。ナレッジ・スキルのページには出さない）
  const termMentions = useTermMentions({
    editor: sidePeekEditor,
    noteIndex,
    active: !noteId.startsWith("wiki:") && !noteId.startsWith("skill:") && !effectiveDoc?.wikiMeta && !effectiveDoc?.skillMeta,
    loadTopic: async (id) =>
      getCachedDocRef.current?.(`wiki:${id}`) ?? (await getActiveProvider().loadWikiFile?.(id)) ?? null,
  });
  // エディタを作った元の本文を控える（描画の条件は下の SandboxEditor と同じ）。
  // エディタは最初の initialContent しか読まないので、出ている間は最初の値を保つ
  if (loading || error || !effectiveDoc) {
    // エディタが外れた。次に出るエディタは作り直しなので、控えた本文も捨てる
    editorMountBlocksRef.current = undefined;
    openedEditorBlocksRef.current = null;
  } else if (editorMountBlocksRef.current === undefined) {
    editorMountBlocksRef.current = effectiveDoc.pages?.[0]?.blocks ?? null;
  }
  // 新しい版のアプリが保存したページ（関所）。読むだけで開き、保存しない。版 6 以下では false
  const newerVersion = isNewerDocumentVersion(effectiveDoc);
  // このアプリが知らない種類のブロックを含むページ。effectiveDoc は掃除の前の文書なので種類を数えられる。
  // 番号が新しいページには付けない（番号の帯が先）。読むだけで開き、帯の「このまま編集する」で解く
  const unknownBlockTypes = useMemo(() => unknownBlockTypesOf(effectiveDoc), [effectiveDoc]);
  const unknownBlocksLocked = !newerVersion && unknownBlockTypes.length > 0 && unlockedUnknownFor !== noteId;
  // エディタを読むだけにするか（番号が新しい、または知らない種類のブロック）
  // 修復して開いたときも読むだけ（エディタは編集できない。題・フォルダ・取り込みも書かない）
  const repairLocked = !!sidePeekEditor && unrepairedBodyOf(sidePeekEditor) !== undefined;
  const readOnlyGate = newerVersion || unknownBlocksLocked || repairLocked;
  const [checkingNewerUpdate, setCheckingNewerUpdate] = useState(false);
  const handleEditAnyway = async () => {
    const ok = await confirmAction(
      t("noteVersionGate.editAnywayConfirm", { types: displayBlockTypeNames(unknownBlockTypes) }),
      { destructive: true },
    );
    if (ok) setUnlockedUnknownFor(noteId);
  };
  // 解いた直後に、「最後に保存先にあった形」をエディタが読み込んだ本文（知らないブロックが落ちた形）に
  // 取り直す。取り直さないと、何も編集しなくても閉じるときに書いてしまう
  const unlockedHere = unlockedUnknownFor === noteId;
  useEffect(() => {
    if (unlockedHere) settleOpenedBaseline();
  }, [unlockedHere, settleOpenedBaseline]);
  // 本文下の文脈欄（WikiContextDrawer）に渡す doc。照合・判定の消去は note-app 側が
  // doc キャッシュ経由で保存するため、キャッシュを優先して開いたままでも結果を反映する
  // （ピーク自身の保存も onSaved → reindexNoteFromDoc でキャッシュに載る）。
  const wikiContextDoc =
    renderWikiContext && noteId.startsWith("wiki:")
      ? (getCachedDoc?.(noteId) ?? effectiveDoc ?? null)
      : null;
  const wikiContextStale = useSourceCheckStale(wikiContextDoc);
  const initialContent = effectiveDoc?.pages?.[0]?.blocks?.length
    ? sanitizeBlocks(effectiveDoc.pages[0].blocks)
    : undefined;

  // docRef も cachedDoc から即時設定（保存時に必要）
  if (initialCachedDoc && !docRef.current) {
    docRef.current = initialCachedDoc;
  }

  // getCachedDoc は親の再レンダーで変わり得るため ref 経由で最新を参照する
  // （doSave の依存を noteId のみに保つ。labelStoreRef 等と同じ流儀）
  const getCachedDocRef = useRef(getCachedDoc);
  getCachedDocRef.current = getCachedDoc;

  // 今のエディタ・ストアから doc を組む（同期。副作用は syncTableRowIdentitiesToEditor
  // 由来のみ — 既に正規化済みの表なら no-op）。保存はしない。doSave 本体（実際に書く）と、
  // ストアの変化を見る 4 つの effect（比較だけして書かない）の両方から呼ぶ
  // （ref 経由で最新の store を参照し、依存を noteId のみに安定化。doSave と同じ流儀）
  // 書く doc に版（リビジョン）を刻む。来歴は provenance（列の順番が来た時点の docRef のもの）を
  // 土台にする。人の編集かどうか・名前・メールの決め方はメインエディタ（note-app.tsx finishDocument）と同じ。
  // 中身が前回保存から変わっていなければ recordRevision は版を足さない
  const recordPeekRevision = useCallback(
    async (
      doc: GraphiumDocument,
      provenance: GraphiumDocument["documentProvenance"],
    ): Promise<GraphiumDocument> => {
      const withProvenance = { ...doc, documentProvenance: provenance ?? doc.documentProvenance };
      const { type, agentLabel } = detectActivityType(withProvenance);
      // メールが取れなくても保存は止めない（版は名前だけで刻む）
      let email: string | undefined;
      try {
        email = (await getActiveProvider().getUserEmail?.()) ?? undefined;
      } catch {
        email = undefined;
      }
      const author = loadAuthorIdentity() ?? undefined;
      return recordRevision(withProvenance, prevPageRef.current, type, {
        agentLabel,
        email,
        author,
      });
    },
    [],
  );

  const captureCurrentDoc = useCallback((opts?: { unmounting?: boolean }): GraphiumDocument | null => {
    const editor = editorRef.current;
    const base = docRef.current;
    if (!editor || !base) return null;

    const currentBlocks = opts?.unmounting
      ? (unrepairedBodyOf(editor) ?? editor.document ?? [])
      : syncTableRowIdentitiesToEditor(editor);
    // ページ差分フィールド（labels / provLinks / knowledgeLinks / blockAlignments）は
    // メインエディタ（note-app.tsx buildDocument）と同じ組み立てを共有モジュールに集約。
    // リンクは restoreLinks 済みの linkStore を真実として layer 別に書き出す
    // （/claims /Insights の引用で追加した reference リンクを永続化するため）。
    const { labels, provLinks, knowledgeLinks, blockAlignments } = buildSavedPageFields({
      labelStore: labelStoreRef.current,
      linkStore: linkStoreRef.current,
      blockAlignmentStore: blockAlignmentStoreRef.current,
    });

    // chats / wikiMeta はピーク内で編集されないため、doc キャッシュ側を採用する
    // （チャット run の書き戻しや、本文下の文脈欄から走る照合・判定の消去を
    // docRef の旧い値で巻き戻さないため。詳細は peek-save-merge.ts）
    const externalFields = pickPeekExternalFields(noteId, getCachedDocRef.current?.(noteId));

    // テーブル注釈（名前・取り込み元・列のふるまい）。ピークで表の名前を付け替えた
    // ぶんを書き戻す。空のときは docRef 側を温存する — 復元 effect が走る前に
    // 保存が先行しても、既存の注釈を消さないため
    const tableMetaSnapshot = tableMetaStoreRef.current.getSnapshot();
    const hasTableMeta = Object.keys(tableMetaSnapshot).length > 0;
    // 引用したメモの紐づけ。空なら項目ごと省く（開いただけの保存で空の項目を足さない）。
    // 復元が済む前（restoredPagesRef が空）に保存が先行しても、docRef 側の既存の紐づけを消さない
    // 本文に実在する quote ブロックのものだけを書く（消したブロックの項目は quotedText にメモの全文を持つ）
    const memoQuotesSnapshot = pruneMemoQuotes(memoQuoteStoreRef.current.getSnapshot(), currentBlocks);
    // 差し替えた画像に、前の画像の文字を残さない（ピークでは読み直さない）。取り消しで前の画像に戻ったら、その文字を戻す
    const savedPage = base.pages[0];
    const mediaOcr = withSwappedReadings(savedPage?.mediaOcr, savedPage?.blocks, currentBlocks, removedReadingsRef.current);

    // 来歴（documentProvenance）は docRef.current の spread で温存し、版は doSave が
    // 保存の列の中で刻む（recordPeekRevision）。共有モジュール（saveNoteDoc）は来歴を記録しない。
    // 素材の usedIn は、保存後に呼ばれる reindexNoteFromDoc（use-file-manager）がメインの保存と
    // 同じ syncUsedIn で同期する（以前はピークの保存では同期せず、メインで保存するまで
    // ピークで入れた素材がノートのフォルダに出なかった）。
    const captured = normalizeTableRowIdentities({
      ...base,
      ...externalFields,
      pages: [
        {
          ...base.pages[0],
          blocks: currentBlocks,
          labels,
          provLinks,
          knowledgeLinks,
          blockAlignments,
          memoQuotes:
            restoredPagesRef.current === null
              ? base.pages[0]?.memoQuotes
              : memoQuotesSnapshot,
          tableMeta: hasTableMeta ? tableMetaSnapshot : base.pages[0]?.tableMeta,
          ...(mediaOcr !== savedPage?.mediaOcr && { mediaOcr }),
        },
      ],
      modifiedAt: new Date().toISOString(),
    });
    // ピークが組み立てるのも先頭ページだけ。2 ページ目以降は、あればそのまま残す（メインエディタの
    // captureDocument と同じ決まり）。ノートとページの直下の、この版のアプリが知らない欄は、
    // 上の base の spread で残っている。1 ページのノート（いまのノートすべて）では captured をそのまま返す
    // そのあと、番号を本文から付け直す（版 7 の形を含むノートだけ 7。lastSavedFormRef と書く番号を揃える）
    return stampDocumentVersion(carryUnknownFields(captured, base));
  }, [noteId]);

  // 保存処理（ref 経由で最新の store を参照し、依存を noteId のみに安定化）。
  // 書き出した doc を返す（保存しなかった・失敗したときは null）。
  // unmounting: アンマウント時の書き出し。エディタはこの後外されるので、表の行 ID を
  // エディタへ書き戻さない（書き戻しは次の保存で同じ ID を保つためのもの。保存する doc は
  // 下の normalizeTableRowIdentities が揃える）
  const doSave = useCallback(async (opts?: { unmounting?: boolean }): Promise<GraphiumDocument | null> => {
    // 版スナップショット（snapshot:）は不変・読み取り専用。エディタも editable=false に
    // しているが、保存経路にも多重ガードを置く（誤って書き戻すと版が壊れるため）。
    if (isReadOnlyPeekId(noteId)) return null;
    if (trashedRef.current && !unsavedRef.current) return null;
    // 新しい版のページは書かない（保存経路の多重ガード。未保存を残さず、繰り返さない）
    if (isGateLockedDoc(docRef.current)) {
      unsavedRef.current = false;
      setSaveStatus("saved");
      return null;
    }
    // 保存を始めた時点の docRef。書き込みを待つ間に docRef へ入った書き換えは、
    // 保存が終わったときにこれと突き合わせて残す（applySavedToPeekDoc）
    const base = docRef.current;
    const capturedDoc = captureCurrentDoc(opts);
    if (!capturedDoc || !base) return null;

    // ここまでの編集はこの保存が持っていく（保存中に打った分は handleChange が立て直す）
    unsavedRef.current = false;

    // 変わっていなければ書き込まない（no-write-on-open）。開いただけで labelStore 等の
    // 復元がストアの参照を作り直し、handleChange が呼ばれても、内容が「最後に保存先に
    // あった形」と同じなら書かない。書き込み・親キャッシュの更新（onSaved）・保存の列への
    // 登録のどれも行わず、保存できたものとして「保存済み」に戻す
    // （保存中に打った分があれば「未保存」のまま — doSave 本体の後半と同じ判定）
    if (lastSavedFormRef.current === buildSavedForm(capturedDoc)) {
      setSaveStatus(unsavedRef.current ? "dirty" : "saved");
      return capturedDoc;
    }
    const folderOnlyModifiedAt = isFolderOnlyChange(capturedDoc, lastSavedFormRef.current)
      ? savedModifiedAtRef.current
      : undefined;
    // 書くと決まったので、本文から参照が無くなったつながりの線を外す（メインの handleSave と同じ）。
    // ID に接頭辞が付くページ（wiki: / skill:）は noteLinks を持たないので触らない
    const pruned = noteId.includes(":")
      ? { doc: capturedDoc, removed: [] as NoteLink[], restored: [] as NoteLink[] }
      : pruneDocConnections(capturedDoc, {
          ownerNoteId: noteId,
          restorable: removedNoteLinksRef.current,
          labelOfTarget: (id) => mentionLabelOfRef.current(id),
          targetInfo: (id) => noteLinkTargetInfoRef.current(id),
        });
    // フォルダだけの変更は更新日時を進めない
    const updatedDoc = folderOnlyModifiedAt ? { ...pruned.doc, modifiedAt: folderOnlyModifiedAt } : pruned.doc;

    setSaveStatus("saving");
    try {
      // 同じノートの先の保存（閉じた・作り直した直前のピークの分を含む）が終わってから書く。
      // saveNoteDoc が provider への保存と wiki:/skill: の振り分けを担い、
      // 保存成功時のみ onSaved を発火する（#514: 保存後 reindex 漏れ防止の順序を強制）。
      let written: GraphiumDocument = updatedDoc;
      await queuePeekSave(noteId, updatedDoc, async () => {
        // 版（リビジョン）を刻んでから書く。メインエディタの保存と同じく、編集の履歴と
        // ホームの「更新」（人が書き換えた日）にピークでの編集も載せるため。
        // 来歴の土台は列の順番が来た時点の docRef のもの — 先に並んだ保存が刻んだ版は
        // onSaved が docRef へ写しているので、続けて保存しても前の版を消さない
        written = await recordPeekRevision(updatedDoc, docRef.current?.documentProvenance);
        const write = () => saveNoteDoc({
          noteId,
          doc: written,
          onSaved: (savedId, savedDoc) => {
            // ファイルには書けた。版の差分の相手と「最後に保存先にあった形」を先に進める
            // （この後の一覧の更新などが投げて保存が失敗扱いになっても、同じ差分の版を重ねて刻まない）
            prevPageRef.current = written.pages[0] ?? null;
            storedDocRef.current = written;
            lastSavedFormRef.current = buildSavedForm(written);
            savedModifiedAtRef.current = written.modifiedAt;
            // 保存した doc で置き換えず、この保存の持ち分（本文・更新時刻など）だけを重ねる。
            // 書き込みを待つ間に入ったタイトル・文脈ラベル・引用素材・noteLinks の書き換えを
            // 消さず、次の保存に乗せるため（peek-save-merge.ts）
            const linksBeforeMerge = docRef.current?.noteLinks;
            docRef.current = applySavedToPeekDoc(docRef.current, base, savedDoc);
            // 外した・戻したつながりの線は、保存を待つ間に @ で足した線を消さない形で写す
            // （applySavedToPeekDoc は同じ項目なら保存側を採るので、足した線ごと上書きしうる）
            if (docRef.current && (pruned.removed.length > 0 || pruned.restored.length > 0)) {
              const kept = (linksBeforeMerge ?? []).filter((l) => !pruned.removed.includes(l));
              const back = pruned.restored.filter((r) => !kept.some((l) => l.targetNoteId === r.targetNoteId));
              const nextLinks = [...kept, ...back];
              docRef.current = { ...docRef.current, noteLinks: nextLinks.length > 0 ? nextLinks : undefined };
              removedNoteLinksRef.current = [
                ...removedNoteLinksRef.current.filter((l) => !pruned.restored.includes(l)),
                ...pruned.removed,
              ];
            }
            // 保存中に打った分があれば「未保存」のまま（自動保存のタイマーが待っている）
            setSaveStatus(unsavedRef.current ? "dirty" : "saved");
            // 親の doc キャッシュ / インデックスを保存済み doc で最新化する。
            // これが無いと再オープン時に stale な cachedDoc が出て、そこからの保存で
            // 旧内容がディスクへ書き戻される。
            onSavedRef.current?.(savedId, savedDoc);
          },
        });
        // 人のノートだけ、書く前の内容の控えを取る（wiki: / skill: は対象外）
        await (noteId.includes(":")
          ? write()
          : writeWithCheckpoint(
              { provider: getActiveProvider(), noteId, prev: storedDocRef.current, next: written },
              write,
            ));
        return written;
      });
      return written;
    } catch (err) {
      console.error("サイドピーク保存に失敗:", err);
      // 書けなかった分は未保存に戻す（離れるとき・アンマウントのときにもう一度書き出す）
      unsavedRef.current = true;
      setSaveStatus("dirty");
      return null;
    }
  }, [noteId, captureCurrentDoc, recordPeekRevision]);

  const doSaveRef = useRef(doSave);
  useEffect(() => {
    doSaveRef.current = doSave;
  }, [doSave]);

  // アンマウント時: 未保存の編集が残っていれば「閉じる」と同じく書き出す。ピークの外の操作
  // （素材ギャラリーで素材を切り替えて全画面ごと作り直す・サイドバーで別の画面へ移る・
  // 画面幅が変わってピークの出し方が切り替わる）でも、直前 3 秒の編集を落とさないため。
  // レイアウト段階の後片付けで行うのは、ここではまだ子のエディタが外されておらず本文を
  // 同期で読めるから（React は削除する木の後片付けを親から子の順に走らせ、エディタは ref の
  // 解除で外れる。通常の effect の後片付けはその後）。書き出しは保存の列に並ぶので、
  // 同じノートを開き直したピークはその完了を待ってから開く（読み込み effect）。
  // フラグは effect 本体で下ろし直す（StrictMode の試しのアンマウント → 再マウント）
  //
  // 注意（no-write-on-open の調査で判明・コードは変えていない）: メインエディタ
  // （use-auto-save.ts の同種 cleanup）は unmountedRef=true にした直後、マイクロタスク
  // 越しに「本当にアンマウントされたままか」を再確認する ready Promise を作り、実際の
  // 書き出しにそれを待たせている。ここにはその再確認が無く、unsavedRef.current を見て
  // 直接 doSave を呼ぶ。今は再現しない — unsavedRef.current を true にする経路
  // （handleChange のユーザー入力／load effect の pending.then 非同期解決）は、いずれも
  // StrictMode の同期的な二重 invoke ウィンドウ（このコミットの中）より後にしか発火しない
  // ため。ただし将来、開いた直後に同期で unsaved=true にする変更が入ると、dev（StrictMode）
  // で不要な保存が走り得る構造的なギャップが残っている。テストは足さない — 今のテストの
  // 仕組み（fake editor・onChange 経由の「入力」）では、この同期ウィンドウ内の
  // unsaved=true を再現できない。
  useLayoutEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (unsavedRef.current && !replacingRef.current) void doSaveRef.current({ unmounting: true });
    };
  }, []);

  // 外からファイルへ書かれた doc を「最後に保存先にあった形」として覚える（未保存にはしない・書き込まない）
  const adoptStoredDoc = (savedDoc: GraphiumDocument) => {
    storedDocRef.current = savedDoc;
    if (lastSavedFormRef.current === null) return;
    // 開いてからまだ保存していなければ、ファイルの本文は開いたときのまま（エディタが
    // 直す前の形）。基準の本文は、開いたときと同じくエディタが読み込んだ直後のものにする
    const blocks = openedEditorBlocksRef.current?.blocks;
    const untouched = lastSavedFormRef.current === settledOpenedFormRef.current;
    const form = untouched && blocks ? buildOpenedForm(savedDoc, blocks) : buildSavedForm(savedDoc);
    lastSavedFormRef.current = form;
    savedModifiedAtRef.current = savedDoc.modifiedAt;
    if (untouched && blocks) settledOpenedFormRef.current = form;
  };
  const adoptStoredDocRef = useRef(adoptStoredDoc);
  adoptStoredDocRef.current = adoptStoredDoc;

  // 開いている間は「未保存を今すぐ書き出す」口を出す。メインエディタが同じノートを開くとき
  // （サイドバーで押す・一覧の行をダブルクリックする）、メインはこのピークがまだ開いている
  // うちに doc を決めるので、自動保存やアンマウント時の書き出しを待たずに先に書かせる
  // （lib/peek-save-queue.ts の flushPeekSaves）
  useLayoutEffect(
    () => {
      const unregister = registerLivePeek(noteId, {
        hasUnsaved: () => unsavedRef.current,
        flush: () => {
          if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
          }
          if (unsavedRef.current) void doSaveRef.current();
        },
        // mention-live: どこから開いたピーク（付随・一覧・素材ギャラリー）でも、
        // propagateMentionRename が汎用的に呼べるようにする
        // ゴミ箱のノートはこのピークからは保存しないので、引き受けずにファイルへ書かせる
        applyMentionRename: (rawRenamedId, oldTitle, newTitle, includeWikiLabels) =>
          trashedRef.current
            ? false
            : applyMentionRenameFnRef.current(rawRenamedId, oldTitle, newTitle, includeWikiLabels),
        // 本文の幅が外から変わった（設定のまとめて変える操作）。doSave は docRef を spread して
        // 書くので、docRef の幅を差し替えておかないと次の保存が古い幅で書き戻す。
        // 「最後に保存先にあった形」も書いた doc に合わせる（未保存にはしない・書き込まない）
        applyBodyWidth: (_width, savedDoc) => {
          if (docRef.current) docRef.current = copyBodyWidthFields(docRef.current, savedDoc);
          adoptStoredDocRef.current(savedDoc);
        },
        // フォルダが外から変わった（一覧での付け外し・サイドバーでの改名や削除）。幅と同じ理由で、
        // docRef のフォルダを差し替えておかないと、次の保存が元のフォルダに戻す
        applyNoteContexts: (savedDoc) => {
          const folders = { noteContexts: savedDoc.noteContexts, kind: savedDoc.kind };
          if (docRef.current) docRef.current = { ...docRef.current, ...folders };
          setPeekContexts(savedDoc.noteContexts ?? []);
          setDoc((d) => (d ? { ...d, ...folders } : d));
          adoptStoredDocRef.current(savedDoc);
        },
        // 開いているページが外から書き換わった（ナレッジの保守の取り消し）。呼ぶ側は先に
        // flushPeekSaves で未保存を書き出している。念のため、未保存の編集・書き込み中の保存・
        // 読み込み中・読み取り専用の版が残っていれば、差し替えずに false を返す。
        // 差し替えは外枠（SidePeek）が行う: ストアもエディタも新しい内容で作り直し、開き直しの
        // open() が docRef と「最後に保存先にあった形」を新しい内容にそろえる（未保存にならず、
        // 自動保存は走らない。ファイルへは書かない）。ここで docRef を直接書き換えない —
        // 作り直されるまでの間に、前の内容のエディタから保存が走らないようタイマーも止める
        applyExternalDoc: (newDoc) => {
          if (unmountedRef.current || loadingRef.current) return false;
          if (unsavedRef.current || pendingPeekSave(noteId) !== null) return false;
          if (isReadOnlyPeekId(noteId)) return false;
          if (replacingRef.current) return false;
          replacingRef.current = true;
          if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
          }
          reopenWithDocRef.current(newDoc);
          return true;
        },
      });
      return () => {
        unregister();
        // mention-live: 準備ができる前に閉じたら、覚えていた改名は捨てる
        // （ファイルは propagateMentionRename 側がすでに直接書き換えている）
        mentionRenameQueueRef.current.dispose();
      };
    },
    [noteId],
  );

  // 外部メディアゲートの単位。noteId ではなくこのピーク 1 回分の値にする（理由は
  // blocks/remote-content/store.ts）。閉じれば消えるので、開き直せばまた同意を求める。
  const remoteScope = useRemoteContentScope();

  // 本文に入ったばかりの外部画像を、その場でローカルへ取り込む（メインエディタと同じ）。
  // scope はゲート（SandboxEditor の remoteContentScope・RemoteContentBar）と同じ値を使う。
  // 親が key={noteId} で作り直すので、このピーク 1 回分＝そのノート 1 回分になる。
  const { scan: scanRemoteImages, toast: remoteImportToast } = useRemoteImageImport({
    editorRef,
    scope: remoteScope,
    uploadFile,
  });

  // 変更検知 → ラベル自動設定 + 3秒後に自動保存
  // labelAutoRef はメインエディタ（note-app.tsx の handleContentChange）と同様、
  // 毎変更時に呼ぶ契約（箇条書き Enter のラベル継承・削除ブロックの孤立ラベル清掃）
  const handleChange = useCallback(() => {
    // アンマウント後に届く変更通知（遅れて終わった外部画像の取り込みなど）では何もしない。
    // 未保存は後片付けで書き出し済みで、ここで自動保存を張ると外されたエディタの古い本文を
    // 後から書き、開き直したピークの編集を上書きしうる
    if (unmountedRef.current || replacingRef.current) return;
    // 開いたときの基準の取り直し（settleOpenedBaseline）が出した変更通知。中身は基準と同じ
    // なので「未保存」にしない。外部画像の取り込みだけは呼ぶ — 最初の呼び出しで「開いた時点に
    // あった画像」を記録する。ここで呼ばないと記録が利用者の最初の編集にずれ、最初に貼った
    // 画像が取り込まれない（開いた時点の画像は触らない）
    if (settlingOpenedRef.current) {
      scanRemoteImages();
      return;
    }
    // ゴミ箱のノートは、ここから先の書き換え（画像の取り込み・自動保存）を起こさない
    if (trashedRef.current && !unsavedRef.current) return;
    for (const fn of changeListenersRef.current) fn();
    // 取り込みは保存状態の判定より前に呼ぶ。取り込めた分は本文がローカル参照になり、
    // 「外部画像を読み込む」の対象から外れる。
    scanRemoteImages();
    // 版スナップショット（snapshot:）は読み取り専用。エディタ初期化時の change でも
    // 「未保存」表示や自動保存タイマーを起こさない（doSave 側にも多重ガードあり）。
    if (isReadOnlyPeekId(noteId)) return;
    unsavedRef.current = true;
    setSaveStatus("dirty");
    labelAutoRef.current?.();
    // 日時が入る列を持つテーブル: 標準操作（+ 帯・Tab・ペースト）で行が増えたら
    // 日時の列に日時を入れる（メインエディタの handleContentChange と同じ）
    applyLogTableTimestamps(
      editorRef.current,
      tableMetaStoreRef.current.blockIdsWithColumnType("datetime-auto"),
      new Date(),
      logTableColumnOptions(tableMetaStoreRef.current),
    );
    // ノートへのリンクの列が先頭から動いたら、先頭へ戻す（行の名前は先頭列が前提のため）
    pinNoteLinkColumns(
      editorRef.current,
      tableMetaStoreRef.current.blockIdsWithColumnType("note-link"),
      {
        metaOf: (id) => ownGet(tableMetaStoreRef.current.getSnapshot(), id)!,
        onRenameColumn: (id, from, to) => tableMetaStoreRef.current.renameColumn(id, from, to),
        emptyHeaderName: tStatic("indexTable.colName"),
      },
    );
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      doSaveRef.current();
    }, 3000);
  }, [noteId, scanRemoteImages]);

  // URL ペーストメニュー → ブックマーク/リンク選択（メインエディタと同じ挙動）。
  // 素材登録の usedIn にはこのピークのノートを入れる: SidePeek の保存
  // （doSave）は provider 直呼びで syncUsedIn を通らないため、登録時点で
  // 利用ノートを確定させないとアセットグラフ・近傍グラフに URL が出ない
  // （次にメインエディタで保存されたとき syncUsedIn が正として上書きする）。
  // エディタ変更（insertBlocks / updateBlock）は onChange 経由で自動保存される。
  const buildPeekUsage = useCallback((blockId: string) => ([{
    noteId,
    noteTitle: docRef.current?.title ?? "",
    blockId,
  }]), [noteId]);

  const handlePasteBookmarkSelect = useCallback((url: string, blockId: string, display?: "large") => {
    setPastedUrl(null);
    const editor = editorRef.current;
    if (!editor) return;
    const insertedId = insertBookmarkBlockFromPaste(editor, url, blockId, undefined, display);
    // 挿入に失敗した場合（ブロック消失など）は usedIn を充填しない
    // （実体のないグラフエッジを作らない。登録自体はメインエディタと同様に行う）
    registerUrlAsset(url, insertedId ? buildPeekUsage(insertedId) : [], onAddUrlBookmark);
  }, [buildPeekUsage, onAddUrlBookmark]);

  const handlePasteLinkSelect = useCallback((url: string, blockId: string) => {
    setPastedUrl(null);
    const editor = editorRef.current;
    retroLinkifyPastedUrl(editor, url, blockId);
    // リンクが実際にブロックに存在する場合のみ usedIn を充填する
    // （codeBlock などリンク化が no-op のケースで実体のないエッジを作らない）
    const linked = blockContainsUrlLink(editor, blockId, url);
    registerUrlAsset(url, linked ? buildPeekUsage(blockId) : [], onAddUrlBookmark);
  }, [buildPeekUsage, onAddUrlBookmark]);

  // noteLinks（グラフ・来歴に出す派生関係）の書き込み口。@ メニュー（表の外・表の行）と
  // 「新しいノート」が共通で使う（メインと同じ形。何を足すか — 同じノートへの線は 1 本 —
  // は block-link/mention-insert.ts が決める）。noteLinks はこのピークで開いているノートに
  // 入る: docRef を作り直して積めば doSave が spread して一緒に書き出し、保存中に積んでも
  // 保存完了で消えない（applySavedToPeekDoc）。noteLinks は画面に出さないので、表示用の
  // doc state は触らない
  const updateNoteLinks: UpdateNoteLinks = useCallback(
    (update) => {
      const cur = docRef.current;
      if (!cur) return;
      const links = cur.noteLinks ?? [];
      const next = update(links);
      if (next === links) return;
      docRef.current = { ...cur, noteLinks: next };
      handleChange();
    },
    [handleChange],
  );
  updateNoteLinksRef.current = updateNoteLinks;

  // ── ステップの続きを別のノートへ（提案・試作）。主の画面と同じ入口を、横のノートにも出す ──
  // 入口を出すのは、書ける自分のノートだけ（一覧にあるノート。読むだけ・ゴミ箱・アーカイブ・
  // ナレッジ・テンプレート・AI が作ったページ・複製したノートでは出さない）
  const branchEntry = noteIndex?.notes.find((n) => n.noteId === noteId);
  const canBranchPeek =
    !!doc &&
    !!branchEntry &&
    !branchEntry.deletedAt &&
    !branchEntry.archivedAt &&
    !readOnlyGate &&
    !isReadOnlyPeekId(noteId) &&
    !doc.forkedFrom &&
    doc.source !== "ai" &&
    doc.source !== "skill";
  // このノートのステップから作ったノートを、ステップの表示へ知らせる
  const peekDerivations = useCallback((): NoteDerivation[] => {
    const rows: NoteDerivation[] = [];
    for (const link of docRef.current?.noteLinks ?? []) {
      const entry = noteIndex?.notes.find((n) => n.noteId === link.targetNoteId);
      if (!entry || entry.derivedFromNoteId !== noteId || entry.deletedAt) continue;
      rows.push({ stepId: link.sourceBlockId, noteId: entry.noteId, title: entry.title });
    }
    return rows;
  }, [noteId, noteIndex]);
  useEffect(() => {
    if (!doc) return;
    setNoteDerivations(noteId, peekDerivations(), "peek");
    return () => setNoteDerivations(noteId, null, "peek");
  }, [noteId, doc, peekDerivations]);

  // 「続きを新しいノートで書く」: 空のノートを作り、この横の面で開く
  useEffect(() => {
    if (!canBranchPeek) return;
    setContinueInNewNoteFn(noteId, (stepId) => {
      void (async () => {
        const host = getNoteBranchHost();
        const block = editorRef.current?.getBlock(stepId);
        if (!host || !block) return;
        const title = `↳ ${extractBlockTitle(block) || tStatic("editor.derivedNote")}`;
        const cur = docRef.current;
        const newId = await host.createContinuation({
          sourceNoteId: noteId,
          sourceBlockId: stepId,
          title,
          bodyWidth: cur ? { fullWidth: cur.fullWidth, paperSize: cur.paperSize } : undefined,
        });
        if (!newId) {
          alert(tStatic("editor.deriveFailed"));
          return;
        }
        updateNoteLinksRef.current((links) => [
          ...links,
          { targetNoteId: newId, sourceBlockId: stepId, type: "derived_from" },
        ]);
        setNoteDerivations(noteId, [...peekDerivations(), { stepId, noteId: newId, title }], "peek");
        // 元のステップのできたものを、新しいノートの最初のステップの候補に出す
        setPageOrigin(newId, { noteId, stepId });
        setTimeout(() => requestLatestProcessIndexRefresh(), 400);
        const open = onOpenNoteInPeekRef.current;
        // 開ける面が無ければ、このノートに「続きは…へ」の行を残すだけにする
        if (open) leavePeek(() => open(newId));
        else void doSaveRef.current();
        // 元に戻したら、この面を元のノートに戻す
        showNewNoteNotice({ newId, title }, () => open?.(noteId));
      })();
    }, "peek");
    return () => setContinueInNewNoteFn(noteId, null, "peek");
  }, [canBranchPeek, noteId, peekDerivations, leavePeek]);

  // 「ここでノートを分ける」: 切り口から下を新しいノートへ移し、この横の面で開く
  const splittingRef = useRef(false);
  useEffect(() => {
    if (!canBranchPeek) return;
    setSplitNoteFn(noteId, (stepId) => {
      void (async () => {
        const host = getNoteBranchHost();
        const editor = editorRef.current;
        if (!host || !editor || splittingRef.current || replacingRef.current) return;
        splittingRef.current = true;
        const wasEditable = editor.isEditable;
        editor.isEditable = false;
        let done = false;
        try {
          // 未保存を書き切ってから分ける（分ける処理は保存先の中身を読む）
          if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
          if (unsavedRef.current) await doSaveRef.current();
          await pendingPeekSave(noteId);
          if (unsavedRef.current) throw new Error("未保存の編集を保存できませんでした");
          const cur = docRef.current;
          const result = await host.splitNote(noteId, stepId, {
            fallbackTitle: tStatic("editor.derivedNote"),
            nameHeader: tStatic("graphTable.nameColumn"),
            bodyWidth: cur ? { fullWidth: cur.fullWidth, paperSize: cur.paperSize } : undefined,
            // 元のノートは書き直される。このエディタの古い中身を書き戻さない
            onCreated: () => {
              replacingRef.current = true;
              if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
              autoSaveTimerRef.current = null;
            },
            confirm: async (plan) => {
              const message = splitConfirmMessage(plan);
              return message ? confirmAction(message, { confirmLabel: tStatic("step.splitConfirmGo") }) : true;
            },
          });
          if (result.status === "refused") {
            alert(
              tStatic(
                result.reason === "receives-from-below"
                  ? "step.splitRefusedBelow"
                  : result.reason === "others-receive"
                    ? "step.splitRefusedOthers"
                    : result.reason === "others-continue"
                    ? "step.splitRefusedContinued"
                    : result.reason === "newer"
                      ? "noteVersionGate.notChanged"
                      : "step.splitFailed",
              ),
            );
            return;
          }
          if (result.status === "failed") {
            // 移した先は片付けてある。元のノートは保存先のまま
            alert(tStatic("step.splitFailed"));
            return;
          }
          if (result.status !== "done") return;
          done = true;
          setTimeout(() => requestLatestProcessIndexRefresh(), 400);
          const open = onOpenNoteInPeekRef.current;
          // 移した先をこの面で開く。開ける面が無ければ、このノートを書き直した中身で開き直す
          if (open) open(result.newId);
          else reopenWithDocRef.current(result.kept);
          showUndoNotice({
            message: tStatic("editor.splitNoteDone", { title: result.title }),
            onUndo: () => {
              void host
                .undoSplit(noteId, result)
                .then((undone) => {
                  if (undone === "done") open?.(noteId);
                  else alert(tStatic("step.splitUndoEdited"));
                })
                .catch((err) => {
                  console.error("分けたノートを元に戻せませんでした:", err);
                  alert(tStatic("step.splitUndoFailed"));
                });
            },
          });
        } catch (err) {
          console.error("ノートを分けられませんでした:", err);
          alert(tStatic("step.splitFailed"));
        } finally {
          splittingRef.current = false;
          // 分けられたときは締めを解かない（このエディタは作り直されて消える）
          if (!done) {
            replacingRef.current = false;
            editor.isEditable = wasEditable;
            // 分ける間に入った変更（フォルダなど）があれば、いつもの自動保存に戻す
            if (unsavedRef.current) handleChange();
          }
        }
      })();
    }, "peek");
    return () => setSplitNoteFn(noteId, null, "peek");
  }, [canBranchPeek, noteId, handleChange]);

  // スラッシュメニューの「新しいノート」。組み立てはメインと共通
  // （block-link/new-note-slash-item.ts）で、記録先だけこのピークのものを渡す:
  // reference リンクはピークの linkStore、派生関係（noteLinks）はピークで開いている
  // ノート（上の書き込み口）。新しいノートの派生元もこのノートにする（@ の
  // 「新規ノートを作成」と同じ）。作れないときは出さない
  const newNoteSlashItem = useMemo(
    () =>
      onCreateLinkedNote
        ? buildNewNoteSlashItem({
            promptNoteName,
            createNote: (title) => onCreateLinkedNote(title, noteId),
            getEditor: () => editorRef.current,
            addLink: (params) => linkStoreRef.current.addLink(params),
            updateNoteLinks,
          })
        : null,
    [onCreateLinkedNote, promptNoteName, noteId, updateNoteLinks],
  );

  // 文脈ラベルの更新: ローカル state + docRef を更新し、SidePeek 自身の doSave で保存する
  // （doSave は ...docRef.current を spread するので noteContexts も一緒に書き出される）。
  // 保存の完了を待ってから onNoteContextsChange に「保存済み doc」を渡し、一覧インデックスと
  // doc キャッシュを再構築させる。await してから通知することで、一覧復帰時に ensureIndex が
  // 保存前の古いノートファイルを読んで index を上書きしてしまう競合を避ける。
  // 渡すのはこの保存で書いた doc で、docRef ではない。docRef には保存を待つ間に打った
  // まだ保存していないタイトル等が重なっていることがあり、それでキャッシュを作ると、
  // そのタイトルを保存したときの onSaved が旧タイトルを新タイトルと取り違えて
  // @メンションの改名伝播を飛ばす。保存できなかったときは知らせない
  const applyPeekContexts = useCallback(
    async (next: string[]) => {
      // 新しい版のページは、フォルダも変えない（書かないので、変えると見た目と中身がずれる）
      if (isGateLockedDoc(docRef.current)) return;
      const normalized = normalizeNoteContexts(next);
      setPeekContexts(normalized ?? []);
      if (docRef.current) {
        docRef.current = { ...docRef.current, noteContexts: normalized };
      }
      setDoc((d) => (d ? { ...d, noteContexts: normalized } : d));
      const savedDoc = await doSaveRef.current();
      if (savedDoc) onNoteContextsChange?.(noteId, savedDoc);
    },
    [noteId, onNoteContextsChange],
  );

  // 開いたときの復元（620 行の effect）でストアの参照が変わっただけなら、内容は
  // 「最後に保存先にあった形」と変わっていない。開いただけで「未保存」を出さないよう、
  // 比べてから handleChange する（no-write-on-open 案B。note-app.tsx の同型 effect と同じ
  // 考え方）。参照比較には戻さない — 復元の途中かどうかを旗（ref）で見分ける案は、
  // レンダーをまたぐと旗が先に戻り働かないと反証で確認済み。captured が取れない
  // （エディタ未準備）ときは確かめられないので、これまでどおり handleChange する
  const markChangedIfDifferent = useCallback(() => {
    const captured = captureCurrentDoc();
    if (!captured || buildSavedForm(captured) !== lastSavedFormRef.current) {
      handleChange();
    }
  }, [captureCurrentDoc, handleChange]);

  // 配置揃え変更時にもオートセーブをトリガー（editor.onChange を通らないため）
  const prevAlignmentsRef = useRef(blockAlignmentStore.alignments);
  useEffect(() => {
    if (prevAlignmentsRef.current !== blockAlignmentStore.alignments) {
      prevAlignmentsRef.current = blockAlignmentStore.alignments;
      markChangedIfDifferent();
    }
  }, [blockAlignmentStore.alignments, markChangedIfDifferent]);

  // メモの引用の紐づけ変更時にもオートセーブをトリガー（紐づけを外す操作はエディタ本文を変えないため）
  const prevMemoQuotesRef = useRef(memoQuoteStore.quotes);
  useEffect(() => {
    if (prevMemoQuotesRef.current !== memoQuoteStore.quotes) {
      prevMemoQuotesRef.current = memoQuoteStore.quotes;
      markChangedIfDifferent();
    }
  }, [memoQuoteStore.quotes, markChangedIfDifferent]);

  // リンク / ラベル変更時にもオートセーブをトリガー（editor.onChange を通らないため）。
  // step カードの前手順リンクや ProvPanel のラベル変更はエディタ本文を変えない。
  // メインエディタは note-app.tsx の同型 watcher が拾うが、SidePeek は独自の
  // Provider を持つ（閉じるとアンマウントで消える）ため、ここで拾わないと
  // ピークで張ったリンクが本文を触らずに閉じた場合に無言で失われる。
  const prevLinksRef = useRef(linkStore.links);
  useEffect(() => {
    if (prevLinksRef.current !== linkStore.links) {
      prevLinksRef.current = linkStore.links;
      markChangedIfDifferent();
    }
  }, [linkStore.links, markChangedIfDifferent]);
  const prevLabelsRef = useRef(labelStore.labels);
  useEffect(() => {
    if (prevLabelsRef.current !== labelStore.labels) {
      prevLabelsRef.current = labelStore.labels;
      markChangedIfDifferent();
    }
  }, [labelStore.labels, markChangedIfDifferent]);
  // テーブルの名前もエディタ本文を変えないので、同じく明示的に拾う
  const prevTableMetasRef = useRef(tableMetaStore.metas);
  useEffect(() => {
    if (prevTableMetasRef.current !== tableMetaStore.metas) {
      prevTableMetasRef.current = tableMetaStore.metas;
      markChangedIfDifferent();
    }
  }, [tableMetaStore.metas, markChangedIfDifferent]);

  // 行からノートを作れる表の受け口を、このピークのエディタに登録する。
  // 行アイコンはメインと同じ部品で、押されたエディタをキーに受け口を引く。
  // 表の注釈・作ったノートの派生元・noteLinks はこのピークのノートに入る（メインには入らない）
  useEffect(() => {
    if (!sidePeekEditor) return;
    setEditorIndexTableCallbacks(sidePeekEditor, {
      files: files ?? [],
      // メインと同じく wiki:/skill: を外した ID を派生元にする
      currentFileId: noteId.replace(/^(wiki|skill):/, ""),
      // 行から作るノートが引き継ぐフォルダ。ピークでの付け外しは docRef に先に入る
      getCurrentNoteFolders: () => docRef.current?.noteContexts,
      onRefreshFiles: () => onRefreshFiles?.(),
      // つながった行を開くのも、ピーク内のほかのクリックと同じく leavePeek を通す。
      // 行からノートを作った直後や打った直後に押すと、表の書き換え・紐付け・本文の編集が
      // 書き出されないまま、ピークが別ノートへ作り直されて消える
      onOpenSidePeek: (targetId) => leavePeek(() => onOpenNoteInPeekRef.current?.(targetId)),
      onAddNoteLink: (targetNoteId, sourceBlockId) => {
        const cur = docRef.current;
        if (!cur) return;
        const links = cur.noteLinks ?? [];
        if (links.some((l) => l.targetNoteId === targetNoteId && l.sourceBlockId === sourceBlockId)) {
          return;
        }
        // doSave は docRef.current を spread するので、ここに積めば一緒に書き出される
        // （noteLinks は画面に出さないので、表示用の doc state は触らない）
        docRef.current = {
          ...cur,
          noteLinks: [...links, { targetNoteId, sourceBlockId, type: "derived_from" }],
        };
        handleChange();
      },
      // onNoteCreated は渡さない: 作った直後に開くとピークの中身が差し替わって表が
      // 見えなくなる（戻る導線も無い）。行の先頭セルが @名前 になり、押せばそこで開く
    });
    return () => {
      setEditorIndexTableCallbacks(sidePeekEditor, null);
    };
  }, [sidePeekEditor, noteId, files, onRefreshFiles, leavePeek, handleChange]);

  // Cmd+S / Ctrl+S
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // 素の ⌘S のみ（Shift / Alt 併用は「版を残す」等の別ショートカットに譲る。
      // macOS Chrome は ⌘⇧S でも e.key が小文字 "s" のまま届く点に注意）。
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        const peekEl = sidePeekRef.current;
        if (peekEl && peekEl.contains(document.activeElement)) {
          e.preventDefault();
          e.stopPropagation();
          if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
          doSaveRef.current();
        }
      }
    };
    document.addEventListener("keydown", handler, { capture: true });
    return () => document.removeEventListener("keydown", handler, { capture: true });
  }, []);

  // 閉じる・全画面で開く・ローカルビューを開くも、ピーク内のリンクと同じく leavePeek を通す
  // （saveStatus だけを見ると、保存中に打った分を先の保存の完了で saved と取り違える）
  const handleClose = useCallback(() => {
    leavePeek(onClose);
  }, [leavePeek, onClose]);
  // Esc でも閉じる（保存し終えてから）。別ウィンドウはウィンドウの閉じ方に任せる
  useEscapeClose(handleClose, !standalone);

  // ⋯ の「アーカイブ」「ゴミ箱へ」: 保存し終えて閉じてから実行する
  const handleArchiveNote = useMemo(
    () => (onArchiveNote ? () => leavePeek(() => { onClose(); onArchiveNote(); }) : undefined),
    [leavePeek, onClose, onArchiveNote],
  );
  const handleTrashNote = useMemo(
    () =>
      onTrashNote
        ? async () => {
            if (confirmTrashNote && !(await confirmTrashNote())) return;
            leavePeek(() => { onClose(); onTrashNote(); });
          }
        : undefined,
    [leavePeek, onClose, onTrashNote, confirmTrashNote],
  );
  // ── ⋯ の「履歴に残す」「AI でタイトル」「複製」「テンプレート」「計画」──
  // 全画面の ⋯ と同じ結果になる。書けるふつうのノートだけ（ナレッジ・スキル・版・AI のページは出さない）
  const tools =
    noteTools && sidePeekEditor && effectiveDoc && !archived && !trashed && !readOnlyGate &&
    !isReadOnlyPeekId(noteId) && !effectiveDoc.wikiMeta && !effectiveDoc.skillMeta &&
    effectiveDoc.source !== "ai" && effectiveDoc.source !== "skill"
      ? noteTools
      : undefined;
  const [toolNotice, setToolNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!toolNotice) return;
    const timer = window.setTimeout(() => setToolNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toolNotice]);

  /** 未保存を書き切り、書き込み中の保存も待つ。書けなかったら false */
  const saveAll = async (): Promise<boolean> => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    if (unsavedRef.current) await doSaveRef.current();
    await pendingPeekSave(noteId);
    return !unsavedRef.current;
  };

  const snapshotBusyRef = useRef(false);
  const handleTakeSnapshot = async () => {
    if (snapshotBusyRef.current) return;
    snapshotBusyRef.current = true;
    try {
      // 書けなかったときは、保存先にある古い内容を版にしない
      if (!(await saveAll())) throw new Error("いまの内容を保存できませんでした");
      const provider = getActiveProvider();
      const res = await takeSnapshot(provider, noteId, await provider.loadFile(noteId));
      setToolNotice(
        res.status === "created"
          ? tStatic("version.savedToast", { version: String(res.meta.version) })
          : tStatic("version.unchangedToast"),
      );
    } catch (e) {
      console.error("版の作成に失敗:", e);
      setToolNotice(tStatic("version.failedToast"));
    } finally {
      snapshotBusyRef.current = false;
    }
  };

  const setPeekTitle = (title: string) => {
    if (!docRef.current) return;
    docRef.current = { ...docRef.current, title };
    setTitleTyped(false);
    setDoc((d) => (d ? { ...d, title } : d));
    handleChange();
  };
  const [generatingTitle, setGeneratingTitle] = useState(false);
  const titleAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => titleAbortRef.current?.abort(), []);
  const handleGenerateTitle = async (tool: PeekNoteTools) => {
    const current = captureCurrentDoc();
    if (!tool.suggestTitle || !current || titleAbortRef.current) return;
    const controller = new AbortController();
    titleAbortRef.current = controller;
    setGeneratingTitle(true);
    const prev = current.title;
    try {
      const proposal = await tool.suggestTitle(current, controller.signal);
      if (controller.signal.aborted) return;
      if (!("name" in proposal)) {
        setToolNotice("skipped" in proposal ? proposal.skipped : proposal.error);
        return;
      }
      const next = proposal.name;
      // 考えている間に題を書き換えていたら、そちらを残す
      if (next === prev || docRef.current?.title !== prev || replacingRef.current || splittingRef.current) return;
      setPeekTitle(next);
      showUndoNotice({
        message: tStatic("editor.aiTitle.done"),
        onUndo: () => {
          // ピークを閉じたあとは、保存されているノートの題を戻す
          if (unmountedRef.current || replacingRef.current) void tool.renameSaved(next, prev);
          else if (docRef.current?.title === next) setPeekTitle(prev);
        },
      });
    } finally {
      titleAbortRef.current = null;
      setGeneratingTitle(false);
    }
  };

  // 複製: 保存し終えてから作り、できたノートをこの横の面で開く。元のノートには派生の線が書かれるので、
  // 終わるまで編集を止め、このエディタの古い中身を後から書き戻さない
  const handleDuplicate = async (tool: PeekNoteTools) => {
    const editor = editorRef.current;
    const open = onOpenNoteInPeek;
    if (!editor || !open || splittingRef.current || replacingRef.current) return;
    splittingRef.current = true;
    const wasEditable = editor.isEditable;
    editor.isEditable = false;
    let newId: string | null = null;
    try {
      if (!(await saveAll())) {
        setToolNotice(tStatic("process.forkFailed"));
        return;
      }
      newId = await tool.duplicate();
      if (!newId) return;
      replacingRef.current = true;
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
      unsavedRef.current = false;
      if (!unmountedRef.current) open(newId);
    } finally {
      splittingRef.current = false;
      if (!newId) editor.isEditable = wasEditable;
    }
  };

  const isPlan = resolveNoteKind(effectiveDoc) === "plan";
  const handleTogglePlan = () => {
    if (!docRef.current) return;
    const kind = resolveNoteKind(docRef.current) === "plan" ? "note" : "plan";
    docRef.current = { ...docRef.current, kind };
    setDoc((d) => (d ? { ...d, kind } : d));
    handleChange();
  };

  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const resolveTemplateSource = useCallback(async () => {
    const page = captureCurrentDoc()?.pages[0];
    // 手順の連動属性はページに保存されず、ラベルストアにしか無い
    return page ? { page, attributes: labelStoreRef.current.getSnapshot().attributes } : null;
  }, [captureCurrentDoc]);

  // ⋯ の「Markdown で書き出し」。ピークのエディタと表の注釈から全画面と同じ形で書き出す
  const handleExportMarkdown = useCallback(() => {
    if (!sidePeekEditor) return;
    exportNoteToMarkdown({
      title: docRef.current?.title ?? "",
      editor: sidePeekEditor,
      tableMeta: tableMetaStoreRef.current.getSnapshot(),
      calcWritebacks: tableMetaStoreRef.current.calcWritebacks,
    }).catch((e) => console.error("[markdown-export] export failed:", e));
  }, [sidePeekEditor]);
  // ⋯ の「Word で書き出し」。Markdown と同じ入力で、チャートはピークのエディタの DOM から画像にする
  const handleExportDocx = useCallback(async () => {
    if (!sidePeekEditor) return;
    if (docxExportingRef.current) return;
    docxExportingRef.current = true;
    try {
      const { exportNoteToDocx, captureChartImage } = await import("../docx-export");
      await exportNoteToDocx({
        title: docRef.current?.title ?? "",
        dateLine: noteDateLine({
          sourceDate: docRef.current?.sourceDate,
          createdAt: docRef.current?.createdAt,
        }),
        blocks: sidePeekEditor.document,
        tableMeta: tableMetaStoreRef.current.getSnapshot(),
        calcWritebacks: tableMetaStoreRef.current.calcWritebacks,
        // 注釈のある画像は、注釈を焼き込んだ画像で書き出す（ページに保存されている注釈）
        imageAnnotations: sanitizeAnnotationMap(docRef.current?.pages?.[0]?.imageAnnotations),
        captureBlockImage: async (blockId) => {
          const root = wrapperEl?.querySelector(".bn-editor");
          return root ? captureChartImage(root, blockId) : null;
        },
      });
    } catch (e) {
      console.error("[docx-export] export failed:", e);
      setDocxNotice(tStatic("docx.exportFailed"));
    } finally {
      docxExportingRef.current = false;
    }
  }, [sidePeekEditor, wrapperEl]);
  useEffect(() => {
    if (!docxNotice) return;
    const timer = window.setTimeout(() => setDocxNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [docxNotice]);

  // 全画面で開く。保存し終えた doc を渡してメインのキャッシュを即時更新する（API 再取得の遅延を回避）
  const handleNavigate = useCallback(() => {
    leavePeek(() => onNavigate(noteId, docRef.current ?? undefined));
  }, [leavePeek, noteId, onNavigate]);

  // 「別ウィンドウで開く」: 別ウィンドウに出し、このピークは保存し終えて閉じる
  // （同じノートを 2 か所に出さない）。ウィンドウを先に開くのは、Web 版で利用者の操作として
  // 扱われるように。未保存の編集は、閉じる前の保存が終わると別ウィンドウへ届く
  // （save-note-doc の notifyViewerNoteSaved）。開けなかったらピークは閉じない
  const handlePopOut = useCallback(() => {
    void openViewerWindow({ kind: "note", id: noteId }).then((opened) => {
      if (opened) leavePeek(onClose);
    });
  }, [leavePeek, noteId, onClose]);

  const peekLink = peekNoteLink(noteId, effectiveDoc?.wikiMeta?.kind);
  const statusText = saveStatus === "saving" ? t("common.saving")
    : saveStatus === "dirty" ? t("common.unsaved")
    : t("common.saved");

  const statusColor = saveStatus === "dirty" ? "var(--color-warning)"
    : "var(--color-text-tertiary)";

  const containerStyle: React.CSSProperties = standalone
    ? {
        // 別ウィンドウ: ウィンドウいっぱい。幅のつまみも差し込みの動きも無い
        position: "relative",
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        width: "100%",
        background: "var(--color-card)",
        display: "flex",
        flexDirection: "column",
      }
    : inline && !floating
    ? {
        // inline: 親 flex レイアウトに組み込まれる。エディタ領域がその分圧縮される。
        // 狭いデスクトップ（768〜1100px）で固定 480px だとエディタが極端に細るため、
        // ビューポート幅に応じて 320〜480px の範囲で伸縮させる。
        // ドラッグでリサイズ済みならその幅（localStorage 復元）を優先する。
        position: "relative",
        height: "100%",
        // 本文（下限 360px）と右パネルが並んで幅が足りないときは、ピークも縮んで
        // 分け合う（縮まないと右パネルの見出しが右端で切れる）。足りるときは指定幅のまま
        // 下限は SIDE_PEEK_INLINE_MIN_WIDTH（inline に並べてよいかの判定 shouldOverlaySidePeek が
        // この値を前提にする）。0 だと、パネルの実幅が広いときの縮み配分でピークが 300px を割る
        flexShrink: 1,
        minWidth: SIDE_PEEK_INLINE_MIN_WIDTH,
        width: peekResize.widthStyle ?? "clamp(320px, 38vw, 480px)",
        background: "var(--color-card)",
        borderLeft: "1px solid var(--color-border-subtle)",
        display: "flex",
        flexDirection: "column",
        animation: "sidePeekSlideIn 0.2s ease-out",
      }
    : {
        // overlay（従来）: 画面右端から fixed で被せる
        // デスクトップでリサイズ済みならその幅を優先（モバイルはハンドル自体を出さない）
        position: "fixed",
        top: 0,
        right: 0,
        bottom: 0,
        width: (isDesktop ? peekResize.widthStyle : undefined) ?? "55%",
        // 小型スマホ（〜420px）で固定 400px だと画面外にはみ出すため、ビューポート幅で頭打ちにする
        // （リサイズ済みのときは保存値を尊重できるよう下限を緩める）
        minWidth:
          isDesktop && peekResize.width != null ? "min(320px, 90vw)" : "min(400px, 90vw)",
        maxWidth: 800,
        background: "var(--color-card)",
        borderLeft: "1px solid var(--color-border-subtle)",
        boxShadow: "-4px 0 24px rgba(0,0,0,0.08)",
        zIndex: 100,
        display: "flex",
        flexDirection: "column",
        animation: "sidePeekSlideIn 0.2s ease-out",
      };

  const body = (
    <div
      ref={sidePeekRef}
      data-side-peek
      data-note-root={noteId}
      data-side-peek-floating={inline && floating ? "" : undefined}
      style={containerStyle}
    >
      {/* 左端のドラッグリサイズハンドル（デスクトップのみ。inline / overlay 共通） */}
      {isDesktop && !standalone && (
        <ResizeHandle
          handleProps={peekResize.handleProps}
          isResizing={peekResize.isResizing}
          label={t("sidePeek.resizeHandle")}
        />
      )}
      {/* ヘッダー */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "8px 12px",
          borderBottom: "1px solid var(--color-border-subtle)",
          background: "var(--color-surface)",
          flexShrink: 0,
        }}
      >
        {!standalone && <button
          onClick={handleClose}
          data-tooltip={t("sidePeek.close")}
          aria-label={t("sidePeek.close")}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 4,
            border: "none",
            background: "transparent",
            cursor: "pointer",
            color: "var(--color-text-tertiary)",
            transition: "background 0.15s",
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.background = "var(--color-surface-hover)";
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.background = "transparent";
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </svg>
        </button>}

        {/* 版スナップショットは通常ノートとしてフル画面で開けない（index に無い ID のため）。
            見本も同じ。拡大ボタンは隠し、閲覧はピーク内で完結させる。 */}
        {!isPastContentPeekId(noteId) && !noteId.startsWith(EXAMPLE_PEEK_PREFIX) && (
          <button
            onClick={handleNavigate}
            data-tooltip={standalone ? t("viewerWindow.openInMainHint") : t("sidePeek.fullscreen")}
            aria-label={standalone ? t("viewerWindow.openInMain") : t("sidePeek.fullscreen")}
            data-viewer-open-in-main={standalone ? "" : undefined}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              borderRadius: 4,
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: "var(--color-text-tertiary)",
              transition: "background 0.15s",
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.background = "var(--color-surface-hover)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.background = "transparent";
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 3 21 3 21 9" />
              <line x1="14" y1="10" x2="21" y2="3" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="10" y1="14" x2="3" y2="21" />
            </svg>
          </button>
        )}

        {/* 別ウィンドウで開く（2 枚目の画面に出して、見ながら書く）。ウィンドウを並べられる
            デスクトップ幅のときだけ出す */}
        {isDesktop && !standalone && canOpenViewerWindow() && !isNonNotePeekId(noteId) && (
          <button
            onClick={handlePopOut}
            data-tooltip={t("sidePeek.popOut")}
            aria-label={t("sidePeek.popOut")}
            data-side-peek-pop-out
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              borderRadius: 4,
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: "var(--color-text-tertiary)",
              transition: "background 0.15s",
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.background = "var(--color-surface-hover)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.background = "transparent";
            }}
          >
            <PictureInPicture2 size={16} />
          </button>
        )}

        <span
          style={{
            flex: 1,
            fontSize: 13,
            fontWeight: 600,
            color: "var(--color-foreground)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            marginLeft: 4,
          }}
        >
          {effectiveDoc?.title ?? ""}
        </span>

        {!noteId.startsWith("wiki:") && (
          <KnowledgeStatusChip
            wikiEntries={wikiEntries ?? []}
            onOpen={(wikiNoteId) => onNavigate(wikiNoteId)}
          />
        )}

        {/* 知識ページ（洞察・知見など）のリアクション。チャットの引用やグラフから開いたときも、ここで付けられる */}
        {noteId.startsWith("wiki:") && (
          <PeekReactionButtons target={reactionTargetForWiki(noteId.slice("wiki:".length))} />
        )}

        {/* テンプレートと見本のピークは何も書かず、ノートのリンク・書き出しも持たないので、
            保存の状態と ⋯ を出さない（テンプレートの操作は本文の上の知らせに置く） */}
        {!isNonNotePeekId(noteId) && (
          <>
            <span
              style={{
                fontSize: 10,
                color: statusColor,
                flexShrink: 0,
                fontWeight: 500,
              }}
            >
              {statusText}
            </span>

            {/* ⋯ のすぐ左のリンクのアイコン（全画面と同じ。リンクで開けない行き先では出さない） */}
            {peekLink && (
              <CopyLinkButton onCopy={() => void navigator.clipboard?.writeText(peekLink)} t={t} />
            )}

            {/* 右端の ⋯（素材のピークと同じ位置。項目は peek-note-menu.tsx） */}
            <PeekNoteMenu
              onTakeSnapshot={tools && (() => void handleTakeSnapshot())}
              onGenerateTitle={tools?.suggestTitle && (() => void handleGenerateTitle(tools))}
              generatingTitle={generatingTitle}
              onDuplicate={tools && onOpenNoteInPeek && (() => void handleDuplicate(tools))}
              onSaveAsTemplate={
                tools && isUserTemplateSupported(getActiveProvider()) ? () => setSaveTemplateOpen(true) : undefined
              }
              onTogglePlan={tools && handleTogglePlan}
              isPlan={isPlan}
              onAddToKnowledge={
                !trashed && onAddToKnowledge && !noteId.startsWith("wiki:") && (wikiEntries?.length ?? 0) === 0
                  ? onAddToKnowledge
                  : undefined
              }
              onExportMarkdown={sidePeekEditor && effectiveDoc ? handleExportMarkdown : undefined}
              onExportDocx={sidePeekEditor && effectiveDoc ? handleExportDocx : undefined}
              onArchive={handleArchiveNote}
              onTrash={handleTrashNote}
            />
          </>
        )}
      </div>

      {/* コンテンツ */}
      {/* 本文と、別ウィンドウの右のパネルを横に並べる枠（パネルが無ければ本文だけ） */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <div ref={setWrapperEl} data-label-wrapper data-peek-passage style={{ flex: 1, minWidth: 0, overflow: "auto", background: "var(--color-background)", position: "relative" }}>
        {loading && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              height: 200,
              color: "var(--color-text-tertiary)",
              fontSize: 13,
            }}
          >
            {t("common.loading")}
          </div>
        )}
        {passageFocus.css && <style>{passageFocus.css}</style>}
        {passageFocus.missing && (
          <div role="status" className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="min-w-0">{t("aiChat.cite.placeMissing")}</span>
            <button type="button" onClick={passageFocus.dismiss} className="shrink-0 rounded px-1 hover:bg-muted">{t("common.close")}</button>
          </div>
        )}
        {docxNotice && (
          <div role="status" style={{ padding: "6px 12px", fontSize: 12, color: "var(--color-destructive)" }}>
            {docxNotice}
          </div>
        )}
        {error && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              height: 200,
              color: "var(--color-destructive)",
              fontSize: 13,
            }}
          >
            {error}
          </div>
        )}
        {/* initialContent ではなく effectiveDoc でゲートする。空ノート（blocks 0 件、
            例: `@` から新規作成した直後）は initialContent が undefined になるが、
            SandboxEditor は undefined を既定の空段落として扱えるので、編集可能な
            エディタ本体を描画する必要がある。 */}
        {!loading && !error && effectiveDoc && (
          <>
            <ProvIndicatorLayer wrapperEl={wrapperEl} />
            <BlockHoverHighlight wrapperEl={wrapperEl} />
            {/* インデックステーブルの行アイコン（行からノートを作る・つながった行を開く）。
                メインと同じ層をピークの外枠に閉じて使い、受け口はこのピークのエディタに
                登録したものを引く。読み取り専用のノートでは作る入口を出さない */}
            <IndexTableIconLayer
              editorRef={editorRef}
              wrapperEl={wrapperEl}
              readOnly={archived || trashed || readOnlyGate || isReadOnlyPeekId(noteId)}
            />
            {/* 表の名前・取り込み元バッジ・長い表の折りたたみ。メインと同じ層を
                ピークの外枠に閉じて使う（wrapperEl 無しだとメイン側の表を測る） */}
            <SelectCellLayer
              editor={sidePeekEditor}
              wrapperEl={wrapperEl}
              readOnly={archived || trashed || readOnlyGate || isReadOnlyPeekId(noteId)}
            />
            <TableCaptionLayer
              editorRef={editorRef}
              wrapperEl={wrapperEl}
              onExpand={(blockId, displayName) => {
                const data = readTableData(editorRef.current?.getBlock?.(blockId));
                if (!data) return;
                tableExpandBlockIdRef.current = blockId;
                setTableExpandSort(null);
                setTableExpandData({ name: displayName, ...data });
              }}
            />
            <TableExpandModal
              data={tableExpandData}
              onClose={() => setTableExpandData(null)}
              onSort={(col, dir) => {
                const blockId = tableExpandBlockIdRef.current;
                const editor = editorRef.current;
                if (!blockId || !editor) return;
                sortTableBlock(editor, blockId, col, dir);
                const data = readTableData(editor.getBlock?.(blockId));
                if (data) setTableExpandData((prev) => (prev ? { ...prev, ...data } : prev));
                setTableExpandSort({ col, dir });
              }}
              activeSort={tableExpandSort}
            />
            {/* 右ガター（80px）はラベルバッジを置く場所。
                何も付いていないノートでは左右非対称な余白が「歪み」に見えるため、
                ラベルが無いときは左右対称（24px）にする。
                条件はブロックラベルのみ — リンクはバッジを描画しない
                （prov-indicator.tsx は label 無しを return null する）ので、
                リンクを条件に入れるとステップを繋いだ瞬間に本文幅が跳ねる。 */}
            <div
              style={{
                padding: "16px 24px",
                paddingRight: labelStore.labels.size > 0 ? 80 : 24,
                // 別ウィンドウ: 広げても読みやすい幅で中央に寄せる
                ...(standalone ? { maxWidth: 860, marginInline: "auto" } : null),
              }}
            >
              {/* 呼び出し側が渡す読み取り専用の知らせ（テンプレートのピークの帯と操作） */}
              {readOnlyNotice}
              {noteId.startsWith(EXAMPLE_PEEK_PREFIX) && <ExamplePeekNotice peekId={noteId} onOpenPeek={onOpenNoteInPeek} />}
              {/* 版・控え（過去の時点の内容）の状態表示。エディタは read-only。 */}
              {isPastContentPeekId(noteId) && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 12,
                    padding: "6px 12px",
                    borderRadius: "var(--r-1)",
                    background: "var(--paper)",
                    border: "1px solid var(--rule)",
                    color: "var(--ink-2)",
                    fontSize: 13,
                  }}
                >
                  <Pin size={14} style={{ flexShrink: 0, color: "var(--color-primary)" }} />
                  <span style={{ flex: 1, lineHeight: 1.4 }}>{t("version.peekHint")}</span>
                </div>
              )}
              {/* 新しい版のアプリが保存したページ。読むだけで開く（帯は note-version-gate） */}
              {newerVersion && (
                <NewerVersionBanner
                  updateAction={newerVersionUpdateAction()}
                  onUpdate={() => {
                    setCheckingNewerUpdate(true);
                    void runNewerVersionUpdate().finally(() => setCheckingNewerUpdate(false));
                  }}
                  checking={checkingNewerUpdate}
                />
              )}
              {/* このアプリが知らない種類のブロックを含むページ。読むだけで開き、確認つきで「このまま編集する」 */}
              {unknownBlocksLocked && (
                <NewerVersionBanner
                  variant="unknownBlocks"
                  unknownTypes={unknownBlockTypes}
                  updateAction={newerVersionUpdateAction()}
                  onUpdate={() => {
                    setCheckingNewerUpdate(true);
                    void runNewerVersionUpdate().finally(() => setCheckingNewerUpdate(false));
                  }}
                  checking={checkingNewerUpdate}
                  onEditAnyway={() => void handleEditAnyway()}
                />
              )}
              {/* アーカイブ済みノートの状態表示 + 復元導線。エディタは read-only
                  （editable={!archived}）なので、ここで状態を可視化する。 */}
              {archived && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 12,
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
              )}
              {/* ゴミ箱ノートの状態表示 + 復元導線。archived と排他。 */}
              {trashed && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 12,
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
              )}
              {/* 本文の外部メディアをまだ読み込んでいないときの導線（メインエディタと同じ） */}
              <RemoteContentBar scope={remoteScope} variant="inline" />
              <textarea
                value={titleFieldView(effectiveDoc?.title ?? "", titleTyped, "").value}
                onBlur={() => setTitleTyped(false)}
                readOnly={readOnlyGate || trashed}
                onChange={(e) => {
                  // 新しい版のページ・ゴミ箱のノートは題も変えない
                  // 分けている間も変えない（書き直しに含まれず消えるため）
                  if (readOnlyGate || trashed || splittingRef.current) return;
                  // 全部消したら既定名に戻す（メインの題の欄と同じ。ナレッジ・スキルは空のまま）
                  const isPage =
                    noteId.startsWith("wiki:") ||
                    noteId.startsWith("skill:") ||
                    effectiveDoc?.source === "ai" ||
                    effectiveDoc?.source === "skill";
                  const newTitle = titleFromFieldInput(e.target.value, isPage ? "" : tStatic("editor.newNote"));
                  setTitleTyped(e.target.value !== "" && isDefaultNoteTitle(newTitle));
                  if (docRef.current) {
                    docRef.current = { ...docRef.current, title: newTitle };
                  }
                  setDoc((d) => (d ? { ...d, title: newTitle } : d));
                  handleChange();
                }}
                onInput={(e) => fitTextareaHeight(e.currentTarget)}
                ref={(el) => {
                  if (el) fitTextareaHeight(el);
                }}
                {...titleCompositionHandlers}
                onKeyDown={(e) => {
                  // IME 変換確定の Enter を奪わない。isComposing / keyCode 229 だけの
                  // ガードでは WKWebView（デスクトップ）の compositionend → keydown(13)
                  // 順を取りこぼし、確定 Enter でフォーカスが本文へ飛んで確定文字が
                  // 本文の 1 行目へ流れ込む（同じ文字の二重出現・迷子の改行の原因）。
                  if (e.key === "Enter" && !isTitleImeKey(e)) {
                    e.preventDefault();
                    editorRef.current?.focus();
                  }
                }}
                rows={1}
                placeholder={
                  titleFieldView(effectiveDoc?.title ?? "", titleTyped, tStatic("editor.titlePlaceholder"))
                    .placeholder
                }
                aria-label={tStatic("editor.titlePlaceholder")}
                className="block w-full bg-transparent border-none outline-none text-foreground placeholder:text-muted-foreground/50 text-3xl font-bold leading-tight mt-1 mb-4 px-[54px] resize-none overflow-hidden break-words"
              />
              {/* 文脈タグ行（タイトル直下・人間ノートのみ）。メインエディタと同じ見た目。
                  保存は SidePeek 自身の doSave（noteContexts も spread で書き出す）。 */}
              {effectiveDoc &&
                effectiveDoc.source !== "ai" &&
                effectiveDoc.source !== "skill" &&
                !noteId.startsWith("wiki:") &&
                !noteId.startsWith("skill:") &&
                // テンプレートと見本はノートではないので、フォルダを持たない
                !isNonNotePeekId(noteId) &&
                (peekContexts.length > 0 || !(archived || trashed || readOnlyGate)) && (
                  <div className="px-[54px] -mt-2 mb-4 flex flex-wrap items-center gap-1.5">
                    {peekContexts.map((c) => (
                      <ContextBadge
                        key={c}
                        value={c}
                        onRemove={
                          archived || trashed || readOnlyGate
                            ? undefined
                            : () => applyPeekContexts(removeNoteContext(peekContexts, c) ?? [])
                        }
                        removeLabel={t("nav.removeContext")}
                      />
                    ))}
                    {!archived && !trashed && !readOnlyGate && (
                      <button
                        type="button"
                        onClick={(e) => {
                          if (peekContextPickerPos) {
                            setPeekContextPickerPos(null);
                            return;
                          }
                          const r = e.currentTarget.getBoundingClientRect();
                          setPeekContextPickerPos({ top: r.bottom + 4, left: r.left, anchorRect: r });
                        }}
                        className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
                        data-tooltip={peekContexts.length > 0 ? t("nav.addContext") : t("nav.noteContextsTooltip")}
                      >
                        ＋ {t("nav.noteContexts")}
                      </button>
                    )}
                    {peekContextPickerPos && (
                      <ContextTagPicker
                        position={peekContextPickerPos}
                        onClose={() => setPeekContextPickerPos(null)}
                        title={t("nav.noteContexts")}
                        selected={peekContexts}
                        suggestions={folderSuggestions(noteIndex?.notes ?? [], folderDefinitions)}
                        placeholder={t("nav.contextPlaceholder")}
                        createLabel={(v) => t("nav.createContext", { value: v })}
                        clearLabel={t("nav.clearContexts")}
                        emptyText={t("nav.contextEmpty")}
                        onAdd={(v) => applyPeekContexts(addNoteContext(peekContexts, v) ?? [])}
                        onRemove={(v) => applyPeekContexts(removeNoteContext(peekContexts, v) ?? [])}
                        onReplace={(from, to) =>
                          applyPeekContexts(replaceNoteContext(peekContexts, from, to) ?? [])
                        }
                        onClear={() => applyPeekContexts([])}
                      />
                    )}
                  </div>
                )}
              {/* wiki の成長ストリップ（タイトル直下・文脈タグ行の鏡像）。
                  SidePeek には WikiBanner / 履歴タブが無いパリティギャップの最小埋め:
                  #553 で記録される wiki_* 操作のサマリを 1 行で出す。
                  育っていないエントリには何も出さない（summarizeWikiGrowth が undefined）。 */}
              {effectiveDoc && noteId.startsWith("wiki:") && (() => {
                const growth = summarizeWikiGrowth(effectiveDoc);
                if (!growth) return null;
                const key = activityTypeLabelKey(growth.lastOp);
                const op = key ? t(key as never) : growth.lastOp;
                return (
                  <div className="px-[54px] -mt-2 mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <TrendingUp size={12} className="shrink-0" />
                    {t("graph.growthSummary", { count: String(growth.count), op })}
                  </div>
                );
              })()}
              {/* table / audio / file の配置揃えを CSS で適用 */}
              <AlignmentStyleLayer scope="[data-side-peek]" />
              {/* 外部画像のローカル取り込みの進行トースト（メインエディタと同じ右下ピル） */}
              <RemoteImportToast state={remoteImportToast} />
              {/* 用語の印の説明の小窓（メインの画面と同じ） */}
              <TermMentionHoverLayer
                root={wrapperEl}
                terms={termMentions.terms}
                loadExcerpt={termMentions.loadExcerpt}
                onMuteTerm={termMentions.muteTerm}
                // 別のページを開く口が無いピーク（テンプレートの一覧など）では「開く」を出さない
                onOpenTerm={onOpenNoteInPeek ? (id) => leavePeek(() => onOpenNoteInPeek(`wiki:${id}`)) : undefined}
              />
              <PeekContentScope noteId={noteId}>
              <SandboxEditor
                key={noteId}
                editable={!archived && !trashed && !readOnlyGate && !isReadOnlyPeekId(noteId)}
                // 外部メディアの読み込み同意の単位（メインエディタと同じ考え方）
                remoteContentScope={remoteScope}
                // ナレッジページは本文の引用を References の番号で見せる
                numberedCitations={!!effectiveDoc?.wikiMeta}
                blocks={customBlockEntries}
                initialContent={initialContent}
                sideMenu={SidePeekSideMenu}
                // 一覧などの上に重ねて出すピーク（z-index 100）では、＋ ⠿ や表のハンドルを
                // ピークより手前に出す。本文の隣に並べるピークと別ウィンドウは重ならないので不要
                overlaid={!standalone && !(inline && !floating)}
                // どのエディタでも動く slash items を出す（メインと同じ一覧から取る）。
                // 各 slash item の onItemClick はクリック時のエディタを
                // ピッカーに渡すので、SidePeek で開いた場合は SidePeek のエディタに
                // 挿入される。メインに固定の受け口で動く項目（getMainEditorOnlySlashMenuItems・いまは無い）は
                // ピークで押すとメイン側に書き込むので出さない（blocks/slash-items）。
                // 先頭の「新しいノート」はメインと同じ組み立てで、記録先がこのピーク
                extraSlashMenuItems={[...(newNoteSlashItem ? [newNoteSlashItem] : []), ...getCommonSlashMenuItems({ includeCite: !!noteIndex, citeKinds: citeKindsToShow(noteIndex, aiUiEnabled) })]}
                excludeDefaultSlashKeys={DEFAULT_MEDIA_SLASH_KEYS}
                slashMenuGroupOrder={getSlashMenuGroupOrder}
                slashMenuFront={getSlashMenuFront}
                onEditorReady={handleEditorReady}
                onChange={handleChange}
                // `@` 参照: 他ノート・素材の参照 + 「新規ノートを作成」。メインエディタと同じく
                // 挿入後はピーク内に留まり、青い @テキストをクリックすると（このピークの
                // クリックハンドラが拾う）ノートはピークで、素材は素材ピークで開く。
                // インデックステーブルの note-link 列で選んだノートは、その行に紐付ける。
                getMentionSuggestions={(query) => {
                  // 見出し候補は DOM 全体から拾ってしまい（メイン+ピークが同居）紛れるため、
                  // ピークでは他ノート・素材の参照と新規作成に絞る。ノート・素材は
                  // 打った文字で全件から先に絞る（メインと同じ）
                  const base = [
                    ...getNoteSuggestions([], noteId, noteIndex, query),
                    ...getAssetSuggestions(mediaIndex, query),
                  ];
                  // note-link 列では、新しいノートは行アイコンから作る流れに委ねるので
                  // 新規作成候補は出さない（メインと同じ判定。mention-insert.ts）
                  const inNoteLinkCell =
                    noteLinkCellAtCursor(editorRef.current, (id) =>
                      tableMetaStoreRef.current.metas.get(id),
                    ) !== null;
                  if (onCreateLinkedNote && !inNoteLinkCell) {
                    const createItem = getCreateNoteSuggestion(query, base);
                    if (createItem) base.push(createItem);
                  }
                  return base;
                }}
                onMentionSelect={async (sourceBlockId, suggestion) => {
                  let s = suggestion;
                  if (s.id === CREATE_NEW_NOTE_ID) {
                    if (!onCreateLinkedNote) return;
                    // 名前の確定は必ず IME 安全な入力欄で。打った文字は下書きとして渡す。
                    const draft = s.createTitle ?? "";
                    const title = (await promptNoteName(draft))?.trim() ?? "";
                    if (!title) return;
                    const newId = await onCreateLinkedNote(title, noteId);
                    if (!newId) return;
                    s = { type: "note", id: newId, label: title, group: "" };
                  }
                  const addLink: AddReferenceLink = (p) => linkStoreRef.current.addLink(p);
                  if (s.type === "asset") {
                    // メインエディタと同じ関数（mention-insert.ts）。引用素材は docRef に積み、
                    // doSave が docRef.current を spread するので一緒に永続化される
                    insertAssetMention(() => editorRef.current, sourceBlockId, s, {
                      addLink,
                      citeAsset: (fileId) => {
                        const cur = docRef.current;
                        if (cur && !(cur.citedAssetFileIds ?? []).includes(fileId)) {
                          docRef.current = {
                            ...cur,
                            citedAssetFileIds: [...(cur.citedAssetFileIds ?? []), fileId],
                          };
                        }
                      },
                      onInserted: handleChange,
                    });
                    return;
                  }
                  if (s.type !== "note") return;
                  // インデックステーブルの note-link 列で選んだら、その行とノートを紐付ける
                  // （判定も書き込みもメインと同じ関数。mention-insert.ts）。表の注釈・リンク・
                  // noteLinks はこのピークのノートに入る。紐付けないと行アイコンが「ノートを作成」の
                  // まま残り、押すと「@名前」という題の重複ノートができていた
                  const rowCell = noteLinkCellAtCursor(editorRef.current, (id) =>
                    tableMetaStoreRef.current.metas.get(id),
                  );
                  if (rowCell) {
                    linkTableRowToNote(() => editorRef.current, rowCell, s, {
                      setNoteLink: (tableBlockId, rowValue, targetNoteId) =>
                        tableMetaStoreRef.current.setNoteLink(tableBlockId, rowValue, targetNoteId),
                      addLink,
                      updateNoteLinks,
                      isKnowledge: (id) => isKnowledgeTargetRef.current(id),
                      onLinked: handleChange,
                    });
                    return;
                  }
                  // 表の外（note-link 列以外のセルを含む）: 青い @タイトル を入れ、reference
                  // リンクと noteLinks の派生関係をこのピークのノートに記録する。メインと同じ関数
                  // （mention-insert.ts）。以前はピークだけ noteLinks を記録せず、@ したノートへの
                  // 線がグラフ・来歴に出なかった
                  insertNoteMention(() => editorRef.current, sourceBlockId, s, {
                    addLink,
                    updateNoteLinks,
                    isKnowledge: (id) => isKnowledgeTargetRef.current(id),
                    onInserted: handleChange,
                  });
                }}
                // 画像などのファイルのドロップ・貼り付けを素材として登録する受け口（メインと同じ）。
                // 渡さないと BlockNote はファイルのドロップ・貼り付けを黙って捨てる
                // （セル内の画像も同じ受け口を使う。base/editor.tsx）
                uploadFile={uploadFile}
                // メインエディタと同様にメディア URL を解決する。
                // これがないと image / video / audio のブロックが
                // local-media:// 等の生 URL のままになり、BlockNote
                // デフォルトの「ファイル読み込み中」状態で止まって見える。
                resolveFileUrl={async (url: string) => {
                  const p = getActiveProvider();
                  const fid = p.extractFileId(url);
                  if (!fid) return url;
                  const blobUrl = await p.getMediaBlobUrl(fid);
                  // 画像を直接ドラッグしたときに素材へ引き戻すための対応（note-app と同じ）
                  rememberBlobUrl(blobUrl, fid);
                  return blobUrl;
                }}
              />
              </PeekContentScope>
              {/* 知見・洞察・トピックの関連・文脈（派生元・世界照合・出典照合など）。
                  フル画面の本文下（contextDrawerSlot）と同じ部品を同じ余白で置く。 */}
              {!trashed && renderWikiContext && wikiContextDoc?.source === "ai" && wikiContextDoc.wikiMeta && (
                <div className="px-[54px]">
                  {renderWikiContext({
                    wikiId: noteId.replace(/^wiki:/, ""),
                    wikiMeta: wikiContextDoc.wikiMeta,
                    sourceCheckStale: wikiContextStale,
                    openNote: (targetId) => {
                      const openInPeek = onOpenNoteInPeekRef.current;
                      leavePeek(() => {
                        if (openInPeek) openInPeek(targetId);
                        else onNavigate(targetId);
                      });
                    },
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {standalone && openPanel && effectiveDoc && !loading && !error && (
        <aside
          data-standalone-panel
          data-standalone-panel-id={openPanel.id}
          aria-label={openPanel.label}
          style={{
            width: standalonePanelResize.widthStyle ?? RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
            minWidth: RIGHT_PANEL_FLEX_MIN_WIDTH,
            flexShrink: 0,
            minHeight: 0,
            // overflow: hidden はここに掛けない（ドラッグハンドルの当たり判定が切れる）。
            // 中身は下の各枠がそれぞれ収める
            position: "relative",
            display: "flex",
            flexDirection: "column",
            borderLeft: "1px solid var(--color-border-subtle)",
            background: "var(--color-muted)",
          }}
        >
          {/* 左端のドラッグハンドル（本体の右パネルと同じ）。左へドラッグで広げる */}
          <ResizeHandle
            handleProps={standalonePanelResize.handleProps}
            isResizing={standalonePanelResize.isResizing}
            label={t("sidePeek.resizeHandle")}
          />
          {/* パネルの見出し（本体の右パネルと同じ形） */}
          <div className="px-3 py-2 border-b border-border flex items-center gap-2 shrink-0">
            <span className="text-xs font-bold tracking-wide text-foreground">{openPanel.label}</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {openPanel.render({
              noteId,
              editorRef,
              noteContexts: peekContexts,
              doc: effectiveDoc,
              subscribeChange,
            })}
          </div>
        </aside>
      )}
      {/* 右端のアイコンの列。本体の右パネル（note-app.tsx のアイコンレール）と同じ見た目・同じ動き:
          押すとそのタブが開き、開いているタブをもう一度押すと閉じる */}
      {standalone && standalonePanels && standalonePanels.length > 0 && effectiveDoc && !loading && !error && (
        <div
          data-standalone-panel-rail
          className="shrink-0 border-border bg-muted/50 flex items-center gap-1 w-10 border-l flex-col py-2"
        >
          {standalonePanels.map((panel) => {
            const pressed = panel.id === openPanelId;
            return (
              <button
                key={panel.id}
                type="button"
                onClick={() => toggleStandalonePanel(panel.id)}
                aria-label={panel.label}
                aria-pressed={pressed}
                data-tooltip={panel.label}
                data-standalone-panel-toggle={panel.id}
                className={
                  "flex items-center justify-center rounded-md transition-colors w-8 h-8 cursor-pointer " +
                  (pressed
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-background/50")
                }
              >
                {panel.icon}
              </button>
            );
          })}
        </div>
      )}
      </div>

      <style>{`
        @keyframes sidePeekSlideIn {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
      `}</style>

      {/* @ メニュー「新しいノートを作成」とスラッシュ「新しいノート」の名前入力ダイアログ（IME 安全） */}
      {newNoteNameDialog}

      {/* URL ペースト → ブックマーク/リンク選択メニュー（メインエディタと同じ） */}
      {pastedUrl && (
        <UrlPasteMenu
          url={pastedUrl.url}
          position={pastedUrl.position}
          onSelectBookmark={() => handlePasteBookmarkSelect(pastedUrl.url, pastedUrl.blockId)}
          onSelectLink={() => handlePasteLinkSelect(pastedUrl.url, pastedUrl.blockId)}
          onSelectVideo={() => handlePasteBookmarkSelect(pastedUrl.url, pastedUrl.blockId, "large")}
          onDismiss={() => setPastedUrl(null)}
        />
      )}

      {/* ⋯ の「テンプレートとして保存」と、⋯ の結果の知らせ。ピークの枠に閉じ込められないよう body へ出す */}
      {createPortal(
        <>
          <SaveTemplateDialog
            open={saveTemplateOpen}
            defaultTitle={effectiveDoc?.title ?? ""}
            sourceNote={{ id: noteId, title: effectiveDoc?.title ?? "" }}
            resolveSource={resolveTemplateSource}
            onClose={() => setSaveTemplateOpen(false)}
            onSaved={() => setToolNotice(tStatic("template.save.success"))}
          />
          {toolNotice && (
            <div
              role="status"
              className="gph-toast fixed bottom-6 right-6 z-[300] max-w-[min(420px,calc(100vw-48px))] rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md"
            >
              {toolNotice}
            </div>
          )}
        </>,
        document.body,
      )}

      {/* 手書きを書く画面（スラッシュメニューの「手書き」から開く）。画面全体に出る */}
      <InkHost editor={sidePeekEditor} upload={uploadFile} />

      {/* スラッシュメニューのピッカーモーダル。
          SidePeek overlay (z-index:100) より前面に出すため、
          z-index:200 の wrapper で stacking context を切る。
          (MediaPickerModal の内部 z-50 は wrapper 内で相対化される。)
          ピッカーを足したら pointerEvents の条件にも足す。足し忘れると、開いたピッカーの
          クリックが下のピークに抜ける（共有ライブラリの引用ピッカーが条件から漏れていた） */}
      <div style={{ position: "fixed", inset: 0, zIndex: 200, pointerEvents: pickerMediaType || urlSlashPickerOpen || memoPickerOpen || citePickerKind || sharedCitePickerOpen || chartAssetRequest || templatePicker.open ? "auto" : "none" }}>
        {pickerMediaType && (
          <MediaPickerModal
            mediaIndex={mediaIndex ?? null}
            mediaType={pickerMediaType}
            onSelect={handlePickerSelect}
            onClose={() => {
              forgetTypingBeforePick(editorRef.current);
              setPickerMediaType(null);
            }}
            onUpload={uploadFile}
            allowDisplayMode
          />
        )}
        {/* チャートの「素材のデータから」。SidePeek は fileId まで返す登録経路を
            持たないので、既存のデータ素材から選ぶだけ（新規ファイルは main editor で） */}
        {chartAssetRequest && (
          <ChartAssetSourceFlow
            mediaIndex={mediaIndex ?? null}
            onDone={(result) => {
              setChartAssetRequest(null);
              chartAssetRequest.onDone(result);
            }}
            onCancel={() => setChartAssetRequest(null)}
          />
        )}
        {citePickerKind && (
          <CitePickerModal
            noteIndex={noteIndex ?? null}
            kind={citePickerKind}
            onConfirm={handleCiteConfirm}
            onClose={() => setCitePickerKind(null)}
          />
        )}
        {templatePicker.dialog}
        {sharedCitePickerOpen && (
          <SharedCitePickerModal
            onConfirm={(entries) => {
              if (sidePeekEditor) insertSharedCitations(sidePeekEditor, entries);
            }}
            onClose={() => setSharedCitePickerOpen(false)}
          />
        )}
        {urlSlashPickerOpen && (
          <MediaPickerModal
            mediaIndex={mediaIndex ?? null}
            mediaType="url"
            onSelect={handleUrlSlashPickerSelect}
            onClose={() => {
              forgetTypingBeforePick(editorRef.current);
              setUrlSlashPickerOpen(false);
            }}
            onAddUrlBookmark={onAddUrlBookmark}
            allowDisplayMode
          />
        )}
        <MemoPickerModal
          open={memoPickerOpen}
          onClose={() => setMemoPickerOpen(false)}
          captureIndex={captureIndex ?? null}
          onSelect={handleMemoSelect}
        />
      </div>
    </div>
  );

  if (inline || standalone) return body;
  return createPortal(body, document.body);
}
