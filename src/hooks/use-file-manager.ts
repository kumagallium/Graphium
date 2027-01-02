// ファイル管理 hook
// NoteApp のファイル一覧/キャッシュ/開く/新規/保存/削除/派生/グラフ/インデックスを集約

import { isListMissing, mergeListedState, NOTHING_LISTED, type ListedState } from "../features/source-trust/list-read-state";
import { isFromModelKnowledge } from "../features/world-grounding/model-knowledge";
import { hiddenKnowledgeKinds } from "../features/settings/store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasAnyFrame } from "../features/wiki/merge-frame";
import { topicLeadOf } from "../features/wiki/topic-lead";
import type { GraphiumFile, GraphiumDocument, GraphiumPage, NoteLink, WikiKind, WikiMetaSummary } from "../lib/document-types";
import { collectBlockIds, planNoteSplit, sameBlocks, type SplitPlan, type SplitRefusal } from "../features/derivation/split-note";
import { addPlanRowBelow, removePlanRowsOf } from "../features/derivation/plan-row";
import { findIncomingReferences } from "../features/navigation/index-file";
import { isPlanNote } from "../features/note-context/reserved-folders";
import type { SkillPurpose } from "../features/skill/skill-purpose";
import { getGenerationLanguage } from "../i18n";
import type { GenerationLanguage } from "../lib/language";
import { migrateToLatest } from "../lib/document-migration";
import { BASE_DOCUMENT_VERSION, migrateAndStampDocumentVersion, stampDocumentVersion } from "../lib/document-version";
import { isNewerDocumentVersion } from "../lib/document-version-gate";
import { clearAppDataFileCache } from "../lib/storage/app-data-file";
import { clearTrustFileCache, ensureTrustFile, setNotesTrust } from "../features/source-trust/trust-store";
import { isChatNoteExcluded, isCopySourceExcluded } from "../features/source-trust/copy-mark";
import { getActiveProvider } from "../lib/storage/registry";
import { drainExternalChanges, sameDocumentContent } from "../lib/external-changes";
import { notifyViewerNoteSaved } from "../lib/viewer-window";
import type { StorageProvider } from "../lib/storage/types";
import { PROV_TEMPLATE } from "../lib/prov-template";
import { recordRevision } from "../features/document-provenance/tracker";
import type { EditActivityType } from "../features/document-provenance/types";
import {
  applySkillMetadataUpdate,
  decideSystemSkillNormalization,
  isKnowledgeSchemaListedButNotLoaded,
  loadKnowledgeSchemaPrompt,
  summarizeSkillPurposes,
  type SkillMetaSummary,
} from "../features/skill/skill-service";
import {
  buildAutoUpdatedSystemSkillDocument,
  buildLanguageSwitchedSystemSkillDocument,
  buildResetSystemSkillDocument,
} from "../features/skill/system-skill-replace";
import { promoteClaimStatusIfCorroborated, unlinkClaimFromTopic } from "../features/wiki/wiki-service";
import { withWikiMetaSavedMeanwhile } from "../features/wiki/editor-save-retry";

/** Wiki 保存・新規作成時のリビジョン記録オプション */
export type WikiSaveOptions = {
  /** AI 由来の操作で明示的にリビジョン記録したい場合に指定。
   *  エディタ経由のユーザー保存は呼び出し側で recordRevision 済みなので省略する。 */
  activityType?: EditActivityType;
  agentLabel?: string;
  /** この操作が取り込んだソース ID（→ EditActivity.used / prov:used）。
   *  merge ならマージ元ノート、cross-update ならトリガーノート、
   *  regenerate なら再生成に使った全ソースを渡す。 */
  sources?: string[];
  /** 保存中（savingRef）でも捨てずに書く。メインエディタのアンマウント時の書き出し用。
   *  他の保存と並んで走るので savingRef は立てない */
  force?: boolean;
  /** 新規作成のとき、「参照しない」を付けて始める（「参照しない」のページを写したとき） */
  excludeFromAi?: boolean;
  /**
   * 本文も題も変えず、索引に写っていない項目（知見の topicIds など）だけを書く保存。
   * ファイル一覧・索引・素材の索引を更新しない。一覧の state を触ると索引の組み直しが走り、
   * 全 Wiki を読み直すので、まとめて保存すると「保存回数 × 全ページ」の読み込みになる。
   */
  metadataOnly?: boolean;
};
import {
  buildDerivedDocument,
  appendDerivedNoteLink,
} from "../features/derivation/clone-document";
import { takeSnapshot } from "../features/version-snapshots/snapshot-store";
import { loadSnapshotPreferringSeal } from "../features/version-seal/seal-store";
import { snapshotBeforeAiRewrite } from "../features/version-snapshots/ai-rewrite";
import { findSnapshotsReferencingAsset, findSnapshotsReferencingAssets } from "../features/version-snapshots/snapshot-refs";
import { countUserTemplatesReferencingAsset, findAssetUrlsInUserTemplates } from "../features/template/user-template-store";
import { registerPendingOcrFile } from "../features/media-ocr";
// 提案の基準版の控えの片付け（§25b C-3）。fork したノートを完全削除したときに消す
import { clearForkBase } from "../features/sharing/fork-base";
import { addLinkedEntries, listPlaces, pickPlaceFiles, type LinkFilesOutcome } from "../features/linked-files";
import {
  addForkedProcess,
  buildNoteGraph,
  buildLineageTree,
  type LineageNode,
  type LineageSources,
  type NoteGraphData,
  ensureProcessIndex,
  readProcessIndex,
  saveProcessIndex,
  buildProcessEntry,
  setLatestProcessIndex,
  updateProcessEntry,
  setLatestProcessIndexRefreshRequester,
  clearLatestProcessIndex,
  type ProcessIndex,
} from "../features/network-graph";
import {
  getRecentNotes,
  addToRecent,
  renameInRecent,
  removeFromRecent,
  ensureIndex,
  applyLiveNoteFlags,
  updateIndexEntry,
  removeIndexEntry,
  softDeleteIndexEntry,
  restoreIndexEntry,
  archiveIndexEntry,
  restoreFromArchive,
  saveIndexFile,
  tryBuildIndexEntry,
  partitionWikiFilesForIndex,
  type RecentNote,
  type GraphiumIndex,
  type NoteIndexEntry,
} from "../features/navigation";
import {
  INDEX_SCHEMA_VERSION,
  readIndexFileOrUnreadable,
  setIndexWriteBlocked,
  withStoredFlags,
} from "../features/navigation/index-file";

import {
  saveMediaIndex,
  setMediaEntryContexts,
  editMediaEntriesContexts,
  type MediaContextsEdit,
  remapMediaContexts,
  createEmptyIndex,
  addMediaEntry,
  generateUrlBookmarkId,
  removeMediaEntry,
  isTrashedMedia,
  trashMediaAndSave,
  untrashedEntry,
  restoreTrashedMediaEntry,
  archiveMediaEntry,
  restoreMediaEntry,
  syncUsedIn,
  removeNoteFromUsedIn,
  deleteMediaFile,
  previewImageKey,
  renameMediaFile,
  renameMediaEntry,
  collectAssetUsage,
  updateBlockNameByUrl,
  mimeToMediaType,
  readMediaIndex,
  ensureMediaIndex,
  readMediaIndexOrUnreadable,
  setMediaIndexWriteBlocked,
  findSameAsset,
  computeAssetContentHash,
  backfillContentHashes,
  MEDIA_INDEX_CHANGED_EVENT,
  type MediaIndex,
  type MediaIndexEntry,
  type MediaType,
} from "../features/asset-browser";
import {
  backfillDocumentInfo,
  canCountPages,
  countDocumentPages,
  readMaterialCreatedDate,
  recleanFileAuthors,
} from "../features/asset-browser/document-info";
import { embeddedDateKind } from "../lib/embedded-created-date";
import { archiveUnusedFigures } from "../features/python-block/archive-unused";
import { documentKindOf, isFilelessMediaEntry, type SourceInfo } from "../features/asset-browser/media-index";
import { parseConversationFileId } from "../lib/conversation/types";
import { extractPdfSourceInfo } from "../features/asset-browser/source-info";
import { MAX_HASH_BYTES } from "../features/asset-browser/dedupe";
import { pathSourceOf } from "../lib/storage/path-source";

import { isIncomingDocNewer } from "./doc-recency";
import { normalizeNoteContexts } from "../features/note-context/context-tags";
import { folderKey, isFolderOrChild, rebaseFolderPath } from "../lib/folder-path";
import { applyNewNoteWidth, buildNewNoteDraft, newNoteWidthDocFields } from "../features/paper-mode/new-note-draft";
import { definedBodyWidthFields, type BodyWidth } from "../features/paper-mode/body-width";
import { isNewNotesOnA4 } from "../features/settings/store";
import { applyMentionRenameToDoc } from "../features/block-link/mention-rename";
import { normalizeTableRowIdentities } from "../lib/table-row-identity";
import { applyLiveBodyWidth, applyLiveExternalDocDetailed, applyLiveMentionRename, applyLiveNoteContexts, flushPeekSaves, hasPendingPeekEdits } from "../lib/peek-save-queue";
import { isBlankDocument } from "../features/paper-notes/blank-note";
import { getMainNoteSaver, getPlanRowApplier, type UndoNewNote, type UndoSplit } from "../lib/note-branch-host";
import {
  bodyWidthOfDoc,
  bulkWidthCandidates,
  copyBodyWidthFields,
  runBulkBodyWidth,
  type BulkWidthMode,
  type BulkWidthProgress,
  type BulkWidthResult,
} from "../features/paper-mode/bulk-body-width";
import { t as tStatic } from "../i18n";
import { allSettledWithLimit, FILE_LOAD_CONCURRENCY } from "../lib/async-pool";
import { createKeyedSerial } from "../lib/keyed-serial";
import { ownGet } from "../lib/own-table";
import { deleteSavedPreview } from "../blocks/chart/data-preview-persist";
import { deletePageTexts } from "../features/booklet/page-text-store";
import { forgetCheckpoints, writeWithCheckpoint } from "../features/version-snapshots/checkpoint-capture";
import { cancelAiReads } from "../features/media-ocr/ai-read-queue";
import { kindBeforeFolderChange, stampNewNoteKind } from "../features/note-context/reserved-folders";

/** 起動時に索引を読めなかったあと、読み直しを試す間隔 */
const INDEX_RECOVERY_INTERVAL_MS = 5000;

/**
 * メインエディタの保存先。エディタを開いた時点で決まり、保存のたびに
 * activeFileId を読み直さない（ノートを切り替えた後に届く保存・アンマウント時の書き出しを
 * 切り替え先のノートへ書かないため）
 */
export type EditorSaveTarget = {
  /** 開いたときの activeFileId（wiki:/skill: 付きのことがある）。新規ノートは null */
  key: string | null;
  /** 保存の種類（開いた doc の source で決まる） */
  kind: "note" | "wiki" | "skill";
  /** エディタを開いた回（editorKey）。新規ノートの採番と、同じノートの開き直しの判定に使う */
  session: number;
  /** エディタを開いたときの保存先。切り替わっていたら書かない */
  provider: StorageProvider;
};

/** 開いているエディタから派生・複製するときの元のノート。save は、そのエディタの未保存を書き切る */
export type DeriveSource = {
  target: EditorSaveTarget;
  save: () => Promise<boolean>;
  /**
   * 元のノートに派生の線を書いた直後（写しを開く前）に呼ぶ。エディタが持つ線と来歴をそろえる。
   * 写しを開くとエディタは外れるので、そのときの書き出しが線を消さないよう、開く前に渡す
   */
  onSourceWritten?: (written: { link: NoteLink; documentProvenance: GraphiumDocument["documentProvenance"] }) => void;
};

/** ブロックから作ったノートと、元のノートに足した線・書いた来歴（開いているエディタが持つ分をそろえる） */
export type DerivedLink = {
  newId: string;
  title: string;
  /** 元のノートに線を書けなかったときは無い */
  source?: { link: NoteLink; documentProvenance: GraphiumDocument["documentProvenance"] };
};

// ストレージプロバイダー経由のファイル操作ヘルパー
const storage = () => getActiveProvider();
const listFiles = () => storage().listFiles();
const loadFile = (id: string) => storage().loadFile(id);
// 新しいノートは必ず種類（kind）を持たせて書く（指定が無ければ普通のノート）。
// kind の無いノートは旧予約フォルダ「計画」で読み替えられるので、新しく作るノートに残さない
const createFile = (title: string, content: GraphiumDocument) => storage().createFile(title, stampNewNoteKind(content));
// 保存できたら、別ウィンドウが同じノートを出していれば読み直してもらう
// （lib/viewer-window.ts。開いていなければ何も起きない）
const saveFile = async (id: string, content: GraphiumDocument) => {
  await storage().saveFile(id, content);
  notifyViewerNoteSaved(id);
};
const deleteFile = (id: string) => storage().deleteFile(id);
/**
 * 作ったばかりの写しに「参照しない」を付ける。一覧に載せる（AI から見えるようになる）前に呼ぶ。
 * 付けられなければ写しを消して例外にする（印の無いまま残さない）
 */
const excludeNewCopy = async (id: string, remove: (id: string) => Promise<unknown>) => {
  try {
    await setNotesTrust([id], "excluded");
  } catch (err) {
    await remove(id).catch(() => {});
    throw err;
  }
};
/** 複製の元のノートに「参照しない」が効いているか。印を読めなければ例外（複製しない） */
const isDerivationSourceExcluded = (noteId: string, doc: GraphiumDocument) =>
  isCopySourceExcluded({ noteId, noteContexts: doc.noteContexts, source: doc.source, wikiKind: doc.wikiMeta?.kind });
// 中身を持たない File（大きいファイルの直接コピー）は、実体の場所から保存する
const uploadMediaFileWithMeta = (file: File) => {
  const path = pathSourceOf(file);
  return path === undefined
    ? storage().uploadMedia(file)
    : storage().uploadMediaFromPath!(path, file.name, file.type);
};
// Wiki ドキュメント操作ヘルパー
const listWikiFiles = () => storage().listWikiFiles?.() ?? Promise.resolve([]);
/** reloadWikiPagesFromStorage の結果 */
export type ReloadedWikiPages = {
  /** 反映したページ（内容が変わっていないものも含む） */
  loaded: Map<string, GraphiumDocument>;
  /** 未保存の編集などがあり、触らなかった id */
  skipped: string[];
  /** 読んだ内容が直前のキャッシュと違った id（キャッシュに無かったものを含む） */
  changed: Set<string>;
  /** 読めなかった id（取り消されて無い・保存先の一時失敗・アプリが保存中）。呼び出し側が再試行を決める */
  failed: string[];
};
const loadWikiFile = (id: string) => {
  if (!storage().loadWikiFile) throw new Error("Wiki 非対応のストレージプロバイダーです");
  return storage().loadWikiFile!(id);
};
const createWikiFile = (title: string, content: GraphiumDocument) => {
  if (!storage().createWikiFile) throw new Error("Wiki 非対応のストレージプロバイダーです");
  return storage().createWikiFile!(title, content);
};
const saveWikiFile = async (id: string, content: GraphiumDocument) => {
  if (!storage().saveWikiFile) throw new Error("Wiki 非対応のストレージプロバイダーです");
  await storage().saveWikiFile!(id, content);
  notifyViewerNoteSaved(`wiki:${id}`);
};
const deleteWikiFileFromStorage = (id: string) => {
  if (!storage().deleteWikiFile) throw new Error("Wiki 非対応のストレージプロバイダーです");
  return storage().deleteWikiFile!(id);
};
// Skill ドキュメント操作ヘルパー
const listSkillFiles = () => storage().listSkillFiles?.() ?? Promise.resolve([]);
const loadSkillFile = async (id: string) => {
  if (!storage().loadSkillFile) throw new Error("Skill 非対応のストレージプロバイダーです");
  return migrateToLatest(await storage().loadSkillFile!(id), id);
};
const createSkillFile = (title: string, content: GraphiumDocument) => {
  if (!storage().createSkillFile) throw new Error("Skill 非対応のストレージプロバイダーです");
  return storage().createSkillFile!(title, content);
};
const saveSkillFile = (id: string, content: GraphiumDocument) => {
  if (!storage().saveSkillFile) throw new Error("Skill 非対応のストレージプロバイダーです");
  return storage().saveSkillFile!(id, content);
};
const deleteSkillFileFromStorage = (id: string) => {
  if (!storage().deleteSkillFile) throw new Error("Skill 非対応のストレージプロバイダーです");
  return storage().deleteSkillFile!(id);
};

export type FileManagerOptions = {
  /** 素材の索引の組み直しで初めて見つかった素材（アプリの外が足したもの）を受け取る */
  onMediaDiscovered?: (entries: MediaIndexEntry[]) => void;
};

/** 保存済みの版にある最後の「人の編集」が、doc の来歴に無いか（doc がそれより前の版から作られた） */
function lacksLatestHumanEdit(doc: GraphiumDocument, saved: GraphiumDocument | null | undefined): boolean {
  const { revisions, activities } = saved?.documentProvenance ?? {};
  if (!Array.isArray(revisions) || !Array.isArray(activities)) return false;
  const human = new Set(activities.filter((a) => a.type === "human_edit").map((a) => a.id));
  const last = revisions.filter((r) => human.has(r.wasGeneratedBy)).pop();
  const own = doc.documentProvenance?.revisions;
  return !!last && !(Array.isArray(own) && own.some((r) => r.id === last.id && r.savedAt === last.savedAt));
}

export function useFileManager(authenticated: boolean, options: FileManagerOptions = {}) {
  // 呼び出し側は毎レンダーで新しい関数を渡すので、ref で最新を持つ（effect の依存に入れない）
  const onMediaDiscoveredRef = useRef(options.onMediaDiscovered);
  onMediaDiscoveredRef.current = options.onMediaDiscovered;
  const [files, setFiles] = useState<GraphiumFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(true); // 初回読み込み待ち
  const [activeFileId, _setActiveFileId] = useState<string | null>(null);
  const activeFileIdRef = useRef<string | null>(null);
  const setActiveFileId = useCallback((id: string | null) => {
    activeFileIdRef.current = id;
    _setActiveFileId(id);
    // 最後に開いたファイルを記録
    if (id) {
      localStorage.setItem("graphium_last_file", id);
    }
  }, []);
  const [activeDoc, setActiveDoc] = useState<GraphiumDocument | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // 保存の順番待ち（savingRef）が空くのを待っているもの。空いたら起こす
  const savingReleaseWaitersRef = useRef(new Set<() => void>());
  /** 順番待ちを空け、待っているものを起こす（savingRef を下ろすのはここだけ） */
  const releaseSavingLock = () => {
    savingRef.current = false;
    const waiters = [...savingReleaseWaitersRef.current];
    savingReleaseWaitersRef.current.clear();
    for (const wake of waiters) wake();
  };
  // エディタを強制的にリマウントするためのキー
  const [editorKey, setEditorKey] = useState(0);
  // AI がページを書き換えて、開き直さずに作り直したときの回。別のノートを開いた回と見分ける
  const rewrittenEditorKeyRef = useRef<number | null>(null);
  // ノートキャッシュ（Drive API 呼び出しを削減）
  const docCacheRef = useRef<Map<string, GraphiumDocument>>(new Map());
  // ネットワークグラフデータ
  const [noteGraphData, setNoteGraphData] = useState<NoteGraphData>({ nodes: [], edges: [] });
  // 上流リネージツリー（レイヤー2 PROV）
  const [lineageTree, setLineageTree] = useState<LineageNode | null>(null);
  const [lineageSources, setLineageSources] = useState<LineageSources | null>(null);
  // Split View 用の派生元ノート（NoteApp レベルで管理し、ファイル切り替えでも保持）
  const [sourceDoc, setSourceDoc] = useState<GraphiumDocument | null>(null);
  // ノート一覧ビューの表示状態
  const [showNoteList, setShowNoteList] = useState(false);
  // 最近のノート履歴
  const [recentNotes, setRecentNotes] = useState<RecentNote[]>(() => getRecentNotes());
  // ノートインデックス（.graphium-index.json）
  // rawNoteIndex は ゴミ箱内のエントリも含む全件（ゴミ箱ビューはこちらを使う）
  // noteIndex は deletedAt 付きエントリを除外したビュー（メイン一覧・検索・picker・グラフが使う）
  const [rawNoteIndex, setRawNoteIndex] = useState<GraphiumIndex | null>(null);
  const noteIndexRef = useRef<GraphiumIndex | null>(null);
  // 既存呼び出しを破壊しないため setNoteIndex 名を維持（ref と raw state を同期するラッパ）
  const setNoteIndex = useCallback((next: GraphiumIndex | null) => {
    noteIndexRef.current = next;
    setRawNoteIndex(next);
  }, []);
  // インデックス保存をシリアライズするためのチェイン。
  // bulk delete のように短時間に複数回 saveIndexFile を呼ぶと、
  // server-fs プロバイダ等で並行 HTTP PUT のレースが起きて
  // 「ゴミ箱に送ったはずのノートが復活する」事故が発生する。
  // すべての保存をこの Promise チェインで直列化することで防ぐ。
  const saveIndexChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const queueSaveIndex = useCallback((index: GraphiumIndex): Promise<unknown> => {
    const next = saveIndexChainRef.current
      .catch(() => undefined)
      .then(() => saveIndexFile(index))
      .catch((err) => console.warn("インデックス保存失敗:", err));
    saveIndexChainRef.current = next;
    return next;
  }, []);
  // メイン一覧用: deletedAt / archivedAt エントリを除外した index ビュー
  const noteIndex: GraphiumIndex | null = useMemo(() => {
    if (!rawNoteIndex) return null;
    return { ...rawNoteIndex, notes: rawNoteIndex.notes.filter((n) => !n.deletedAt && !n.archivedAt) };
  }, [rawNoteIndex]);
  // ゴミ箱用: deletedAt エントリのみ（アーカイブは含めない）
  const trashedNotes = useMemo(
    () => (rawNoteIndex ? rawNoteIndex.notes.filter((n) => n.deletedAt && !n.archivedAt) : []),
    [rawNoteIndex]
  );
  // アーカイブ用: archivedAt エントリのみ（ゴミ箱は含めない）
  const archivedNotes = useMemo(
    () => (rawNoteIndex ? rawNoteIndex.notes.filter((n) => n.archivedAt && !n.deletedAt) : []),
    [rawNoteIndex]
  );
  // アーカイブされた ID の Set（wikiFiles / files の一覧フィルタに使う）
  const archivedIdSet = useMemo(
    () => new Set(archivedNotes.map((n) => n.noteId)),
    [archivedNotes]
  );
  // ゴミ箱内 ID の Set（wikiFiles の一覧フィルタに使う。
  // ノートは noteIndex 経由でフィルタされるため別途不要）
  const trashedIdSet = useMemo(
    () => new Set(trashedNotes.map((n) => n.noteId)),
    [trashedNotes]
  );
  // 派生ノート作成中フラグ
  const [deriving, setDeriving] = useState(false);
  // メディアインデックス（.graphium-media-index.json）
  const [mediaIndex, setMediaIndex] = useState<MediaIndex | null>(null);
  // 素材の索引を読めず、画面用の空を置いているか（AI の扱いの関門には差し込まない）
  const [mediaIndexReadFailed, setMediaIndexReadFailed] = useState(false);
  // ノート・ナレッジの一覧を一度も読めていない（索引が空でも「0 件」ではない。AI の関門に渡さない）
  const listedRef = useRef<ListedState>(NOTHING_LISTED);
  const [noteListReadFailed, setNoteListReadFailed] = useState(false);
  const mediaIndexRef = useRef<MediaIndex | null>(null);
  // アセットギャラリーの表示状態
  const [activeAssetType, setActiveAssetType] = useState<MediaType | null>(null);
  // ラベルギャラリーの表示状態
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  // プロセス一覧の表示状態と、その投影キャッシュ（.graphium-process-index.json）
  const [showProcessGallery, setShowProcessGallery] = useState(false);
  const [processIndex, setProcessIndex] = useState<ProcessIndex | null>(null);
  const processIndexRef = useRef<ProcessIndex | null>(null);
  const processMutationRef = useRef(false);
  const processProjectingRef = useRef(false);
  const processIndexOperationChainRef = useRef<Promise<void>>(Promise.resolve());
  const processIndexGenerationRef = useRef(0);
  // Wiki 関連の状態
  const [wikiFiles, setWikiFiles] = useState<GraphiumFile[]>([]);
  const [activeWikiKind, setActiveWikiKind] = useState<WikiKind | null>(null);
  // Wiki メタデータ（サイドバーカウント・リスト表示用、noteIndex とは独立）
  const [wikiMetas, setWikiMetas] = useState<Map<string, WikiMetaSummary>>(new Map());
  // 一覧・グラフに出す wiki（アーカイブ・ゴミ箱を除く）。参照を固定する — 描画のたびに
  // filter し直すと、これに依存する useMemo / useEffect（一覧の行・AI 用の索引の組み立てなど）が
  // 毎回走り直し、ナレッジが数千件あると画面の操作のたびに止まっていた
  const visibleWikiFiles = useMemo(
    () => wikiFiles.filter((f) => !archivedIdSet.has(f.id) && !trashedIdSet.has(f.id)),
    [wikiFiles, archivedIdSet, trashedIdSet]
  );
  // Skill 関連の状態
  const [skillFiles, setSkillFiles] = useState<GraphiumFile[]>([]);
  const [skillMetas, setSkillMetas] = useState<Map<string, SkillMetaSummary>>(new Map());

  // ファイル一覧を取得（ノートと Wiki と Skill を並列取得）
  // allSettled を使うことで、古いビルドで一部のコマンド（例: list_skill_files）が
  // 未実装でも他のリストは取得できるようにする
  const refreshFiles = useCallback(async () => {
    setFilesLoading(true);
    try {
      const [noteSettled, wikiSettled, skillSettled] = await Promise.allSettled([
        listFiles(),
        listWikiFiles(),
        listSkillFiles(),
      ]);
      const noteResult = noteSettled.status === "fulfilled" ? noteSettled.value : [];
      const wikiResult = wikiSettled.status === "fulfilled" ? wikiSettled.value : [];
      const skillResult = skillSettled.status === "fulfilled" ? skillSettled.value : [];
      listedRef.current = mergeListedState(
        listedRef.current,
        noteSettled.status === "fulfilled",
        wikiSettled.status === "fulfilled",
      );
      // 読めたあとの false は、索引を組み直し終えてから（下の索引の effect）。ここで下ろすと、
      // 失敗時の空の索引が「読めて 0 件」として AI の関門に渡る
      if (isListMissing(listedRef.current)) setNoteListReadFailed(true);
      console.log(`[wiki-debug] refreshFiles: notes=${noteResult.length}, wikis=${wikiResult.length}`, wikiResult.map(f => f.id));
      // 一覧取得が transient に失敗したとき（sidecar の一時エラー等）に既存の
      // files を空で上書きすると、直後の auto-save が handleSave の新規作成分岐に
      // 落ちて開いているノートが新 id で複製される。失敗時は前回の一覧を保持する。
      if (noteSettled.status === "fulfilled") {
        setFiles(noteResult);
      } else {
        console.warn("listFiles failed; keeping previous note list to avoid duplicate-on-save:", noteSettled.reason);
      }
      if (wikiSettled.status === "fulfilled") {
        setWikiFiles(wikiResult);
      } else {
        console.warn("listWikiFiles failed; keeping previous wiki list:", wikiSettled.reason);
      }
      if (skillSettled.status === "fulfilled") {
        setSkillFiles(skillResult);
      } else {
        console.warn("listSkillFiles failed; keeping previous skill list:", skillSettled.reason);
      }
      // Skill メタデータをバックグラウンドで読み込み
      // 同時にシステムスキル（default-voice-ja/en）が欠けていれば作成する
      Promise.allSettled(
        skillResult.map(async (f) => {
          const doc = await loadSkillFile(f.id);
          return { id: f.id, doc };
        })
      ).then(async (results) => {
        if (skillSettled.status !== "fulfilled") return;
        const metas = new Map<string, SkillMetaSummary>();
        const loadedSkillIds = new Set<string>();
        // systemSkillId ごとに、対応するファイル ID の配列（重複検出用）
        const systemSkillFiles = new Map<string, { id: string; modifiedAt: string }[]>();
        for (const r of results) {
          if (r.status === "fulfilled") {
            const { id, doc } = r.value;
            loadedSkillIds.add(id);
            metas.set(id, {
              title: doc.title,
              description: doc.skillMeta?.description ?? "",
              availableForIngest: doc.skillMeta?.availableForIngest ?? true,
              purposes: summarizeSkillPurposes(doc.skillMeta),
              systemSkillId: doc.skillMeta?.systemSkillId,
              language: doc.skillMeta?.language,
            });
            docCacheRef.current.set(`skill:${id}`, doc);
            if (doc.skillMeta?.systemSkillId) {
              const arr = systemSkillFiles.get(doc.skillMeta.systemSkillId) ?? [];
              arr.push({ id, modifiedAt: doc.modifiedAt });
              systemSkillFiles.set(doc.skillMeta.systemSkillId, arr);
            }
          }
        }
        const unreadableKnowledgeSchema = isKnowledgeSchemaListedButNotLoaded(
          skillResult.map((file) => file.id),
          loadedSkillIds,
        );
        if (unreadableKnowledgeSchema) {
          console.warn(
            "固定 ID の Knowledge Schema を読み込めなかったため、この refresh では作成・重複正規化・デフォルト同期を保留します",
          );
        }

        // system skill の重複を最新 1 件へ集約する。Knowledge Schema は最新内容を
        // storage 固定 ID に保存してから、固定 ID 以外を削除する。
        const provider = storage();
        const removedIds: string[] = [];
        const normalizedKnowledgeSchemaFiles: GraphiumFile[] = [];
        for (const [systemId, files] of systemSkillFiles.entries()) {
          if (systemId === "knowledge-schema" && unreadableKnowledgeSchema) continue;
          const normalization = decideSystemSkillNormalization(systemId, files);
          if (!normalization) continue;

          if (systemId === "knowledge-schema" && normalization.sourceId !== normalization.targetId) {
            const sourceDoc = docCacheRef.current.get(`skill:${normalization.sourceId}`);
            if (!sourceDoc || !provider.saveSkillFile) continue;
            try {
              // 固定 ID への保存が完了するまで元ファイルには一切触れない。
              await provider.saveSkillFile(normalization.targetId, sourceDoc);
              const sourceMeta = metas.get(normalization.sourceId);
              if (sourceMeta) metas.set(normalization.targetId, sourceMeta);
              docCacheRef.current.set(`skill:${normalization.targetId}`, sourceDoc);
              normalizedKnowledgeSchemaFiles.push({
                id: normalization.targetId,
                name: sourceDoc.title,
                modifiedTime: sourceDoc.modifiedAt,
                createdTime: sourceDoc.createdAt,
              });
            } catch (err) {
              console.warn("Knowledge Schema の固定 ID への正規化に失敗:", err);
              continue;
            }
          }

          // 版同期は必ず正規化後の survivor を参照する。
          const survivorDoc = docCacheRef.current.get(`skill:${normalization.targetId}`);
          if (survivorDoc) {
            systemSkillFiles.set(systemId, [{
              id: normalization.targetId,
              modifiedAt: survivorDoc.modifiedAt,
            }]);
          }

          for (const duplicateId of normalization.deleteIds) {
            let deleted = !provider.deleteSkillFile;
            if (provider.deleteSkillFile) {
              try {
                await provider.deleteSkillFile(duplicateId);
                deleted = true;
                console.info(`[bootstrap] 重複したシステムスキル ${systemId} (file ${duplicateId}) を削除しました`);
              } catch (err) {
                console.warn("重複システムスキルの削除に失敗:", err);
              }
            }
            // Knowledge Schema は固定 ID の保存に成功した時点で、UI/cache 上の
            // survivor を固定 ID に統一する。storage 削除失敗時は次回起動で再試行する。
            if (deleted || systemId === "knowledge-schema") {
              metas.delete(duplicateId);
              docCacheRef.current.delete(`skill:${duplicateId}`);
              removedIds.push(duplicateId);
            }
          }
        }
        if (removedIds.length > 0 || normalizedKnowledgeSchemaFiles.length > 0) {
          setSkillFiles((prev) => {
            const next = prev.filter((f) => !removedIds.includes(f.id));
            for (const normalized of normalizedKnowledgeSchemaFiles) {
              const index = next.findIndex((f) => f.id === normalized.id);
              if (index >= 0) next[index] = normalized;
              else next.push(normalized);
            }
            return next;
          });
        }

        const existingSystemIds = new Set<string>(systemSkillFiles.keys());

        // システムスキルが未作成なら同梱定義から生成する（ストレージプロバイダーが対応している場合のみ）。
        // 既にあるスキルは同梱デフォルトの版（SystemSkillDefinition.version）と同期する:
        // 未編集なら新デフォルトへ自動更新、編集済みならバッジで知らせる。
        try {
          const { SYSTEM_SKILLS } = await import("../features/skill/system-skills");
          const { buildSystemSkillDocument, buildSyncedSystemSkillMeta, decideSkillSync, hashSkillPrompt, extractSkillPrompt, computeSystemSkillDefaultHash, resolveSystemSkillDefinition, resolveSystemSkillDefinitionForDocument } = await import("../features/skill/skill-service");
          if (provider.saveSkillFile) {
            for (const baseDef of SYSTEM_SKILLS) {
              if (baseDef.id === "knowledge-schema" && unreadableKnowledgeSchema) continue;
              if (!existingSystemIds.has(baseDef.id)) {
                const def = resolveSystemSkillDefinition(baseDef, baseDef.id === "knowledge-schema" ? getGenerationLanguage() : undefined);
                // Knowledge Schema は storage 上でも固定 ID を使う。Voice 等の既存
                // system Skill は過去のランダム ID 契約を維持する。
                const newId = def.id === "knowledge-schema" ? def.id : crypto.randomUUID();
                const doc = await buildSystemSkillDocument(def);
                await provider.saveSkillFile(newId, doc);
                metas.set(newId, {
                  title: doc.title,
                  description: doc.skillMeta?.description ?? "",
                  availableForIngest: doc.skillMeta?.availableForIngest ?? true,
                  purposes: summarizeSkillPurposes(doc.skillMeta),
                  systemSkillId: doc.skillMeta?.systemSkillId,
                  language: doc.skillMeta?.language,
                });
                docCacheRef.current.set(`skill:${newId}`, doc);
                setSkillFiles((prev) => [...prev, { id: newId, name: doc.title, modifiedTime: doc.modifiedAt, createdTime: doc.createdAt }]);
                continue;
              }

              // 既存スキルの版同期（重複除去後に生き残った先頭ファイルが対象）
              const survivor = (systemSkillFiles.get(baseDef.id) ?? [])[0];
              const doc = survivor ? docCacheRef.current.get(`skill:${survivor.id}`) : undefined;
              if (!survivor || !doc) continue;
              // 新しい版のアプリが保存したスキルは、起動時の自動更新で書き換えない（黙って飛ばす）
              if (isNewerDocumentVersion(doc)) continue;
              const def = resolveSystemSkillDefinitionForDocument(baseDef, doc);
              const fileId = survivor.id;
              const currentHash = await hashSkillPrompt(extractSkillPrompt(doc));
              const decision = decideSkillSync(def, doc.skillMeta, currentHash);
              if (decision === "up_to_date") continue;

              if (decision === "migrate_meta") {
                // 版管理導入前の文書: 内容は触らず版情報だけ記録する
                const migrated: GraphiumDocument = {
                  ...doc,
                  skillMeta: buildSyncedSystemSkillMeta(
                    doc.skillMeta!,
                    def,
                    await computeSystemSkillDefaultHash(def),
                  ),
                };
                await provider.saveSkillFile(fileId, migrated);
                docCacheRef.current.set(`skill:${fileId}`, migrated);
              } else if (decision === "auto_update") {
                // 未編集なので新デフォルトの本文へ差し替える。title / description /
                // Ingest 設定・createdAt・documentProvenance はユーザーの状態を維持する。
                // このアプリが知らない欄と 2 ページ目以降も残す（system-skill-replace.ts）
                const fresh = await buildSystemSkillDocument(def);
                let updated = buildAutoUpdatedSystemSkillDocument(fresh, doc, def, new Date().toISOString());
                updated = await recordRevision(
                  updated,
                  doc.pages[0] ?? null,
                  def.id === "knowledge-schema" ? "knowledge_schema_default_update" : "skill_default_update",
                  { agentLabel: "system-default", force: true },
                );
                await provider.saveSkillFile(fileId, updated);
                docCacheRef.current.set(`skill:${fileId}`, updated);
                setSkillFiles((prev) => prev.map((f) => f.id === fileId ? { ...f, modifiedTime: updated.modifiedAt } : f));
                console.info(`[bootstrap] システムスキル ${def.id} をデフォルト v${def.version} に自動更新しました`);
              } else if (decision === "notify_newer") {
                // 編集済みなので上書きせず、リストにバッジを出して Reset を促す
                const m = metas.get(fileId);
                if (m) metas.set(fileId, { ...m, hasNewerDefault: true });
              }
            }
          }
        } catch (err) {
          console.warn("システムスキルのブートストラップに失敗:", err);
        }

        setSkillMetas(metas);
      });
      // Wiki メタデータをバックグラウンドで読み込み（サイドバーカウント・リスト表示用）
      if (wikiResult.length > 0) {
        // 同時数を絞る。Web 版で数千件を一斉に fetch すると、ブラウザが
        // ERR_INSUFFICIENT_RESOURCES で 1,000 件ほど落とし（メタが欠ける）、
        // 数千の読み込み途中の応答でタブのメモリも膨らむ。読めたものはすぐキャッシュに
        // 入れて、並んで走る他の読み込み（グラフ・語彙索引など）に同じ文書を読み直させない
        allSettledWithLimit(wikiResult, FILE_LOAD_CONCURRENCY, async (f) => {
          const key = `wiki:${f.id}`;
          const cached = docCacheRef.current.get(key);
          if (cached) return { id: f.id, doc: cached };
          const doc = await loadWikiFile(f.id);
          docCacheRef.current.set(key, doc);
          return { id: f.id, doc };
        }).then((results) => {
          const metas = new Map<string, WikiMetaSummary>();
          for (const r of results) {
            if (r.status === "fulfilled") {
              const { id, doc } = r.value;
              const validity = doc.wikiMeta?.grounding?.validity;
              const sourceCheck = doc.wikiMeta?.sourceCheck;
              metas.set(id, {
                title: doc.title,
                kind: doc.wikiMeta?.kind ?? "claim",
                model: doc.wikiMeta?.generatedBy?.model,
                level: doc.wikiMeta?.level,
                status: doc.wikiMeta?.status,
                claimRole: doc.wikiMeta?.claimRole,
                atomType: doc.wikiMeta?.atomType,
                shape: doc.wikiMeta?.shape,
                synthesisMode: doc.wikiMeta?.synthesisMode,
                hypothesisStatus: doc.wikiMeta?.hypothesisStatus,
                // topic のメンバー知見 / claim の所属話題。保存時の mirror（handleSaveWikiFile /
                // handleCreateWikiFile）と同じ値を起動時にも積む — 無いと再起動後に一覧の
                // 知見数列と知見削除時のリンク解除が効かなくなる。
                derivedFromClaims: doc.wikiMeta?.derivedFromClaims,
                // topic / answer の資料 id（クイック点検が cache 未登録時に orphan 誤判定
                // しないためのフォールバック mirror）。
                derivedFromNotes: doc.wikiMeta?.derivedFromNotes,
                topicIds: doc.wikiMeta?.topicIds,
                topicType: doc.wikiMeta?.kind === "topic" ? doc.wikiMeta?.topicType : undefined,
                lead: topicLeadOf(doc),
                theme: doc.wikiMeta?.kind === "synthesis" ? doc.wikiMeta?.theme : undefined,
                groundingValidity: validity
                  ? {
                      verdict: validity.verdict,
                      checkedAt: validity.checkedAt,
                      entryId: validity.entryId,
                      fromModelKnowledge: isFromModelKnowledge(validity) || undefined,
                      dismissed: validity.dismissed,
                    }
                  : undefined,
                sourceCheckVerdict: sourceCheck
                  ? {
                      verdict: sourceCheck.verdict,
                      dismissed: sourceCheck.dismissed,
                      claimHash: sourceCheck.claimHash,
                    }
                  : undefined,
                hasFrames: hasAnyFrame(doc.wikiMeta),
              });
              // 読み込み時にもう入れてある。待つ間に保存で新しくなった文書を古い版で上書きしない
              if (!docCacheRef.current.has(`wiki:${id}`)) docCacheRef.current.set(`wiki:${id}`, doc);
            }
          }
          setWikiMetas(metas);
        });
      }
    } catch (err) {
      console.error("ファイル一覧の取得に失敗:", err);
    } finally {
      setFilesLoading(false);
    }
  }, []);

  const enqueueProcessIndexOperation = useCallback(
    (operation: () => void | Promise<void>): Promise<void> => {
      const next = processIndexOperationChainRef.current
        .catch(() => undefined)
        .then(operation);
      processIndexOperationChainRef.current = next.catch(() => undefined);
      return next;
    },
    [],
  );

  const createProcessIndexScope = useCallback(() => {
    const generation = processIndexGenerationRef.current;
    const provider = storage();
    return {
      provider,
      isCurrent: () =>
        generation === processIndexGenerationRef.current && storage() === provider,
    };
  }, []);

  // プロセス一覧または step の前手順ピッカーを開いたときだけ投影を最新化する。
  // 投影はノート本文の読み込み + PROV 生成を伴うため、起動経路には載せない。
  const refreshProcessIndex = useCallback(() => {
    if (!authenticated || processProjectingRef.current) return;
    // プロセスのフォークがインデックスを書き換えている最中は投影しない
    if (processMutationRef.current) return;
    const { provider, isCurrent } = createProcessIndexScope();
    processProjectingRef.current = true;
    void enqueueProcessIndexOperation(async () => {
      try {
        if (!isCurrent()) return;
        // ゴミ箱・アーカイブのノートは一覧に出さないので、投影もしない
        const targets = files.filter(
          (f) => !trashedIdSet.has(f.id) && !archivedIdSet.has(f.id),
        );
        const idx = await ensureProcessIndex(
          targets,
          docCacheRef.current,
          loadFile,
          undefined,
          isCurrent,
          provider,
        );
        if (!isCurrent()) return;
        processIndexRef.current = idx;
        setProcessIndex(idx);
        setLatestProcessIndex(idx);
      } catch (err) {
        console.error("プロセスインデックスの構築に失敗:", err);
      } finally {
        if (isCurrent()) processProjectingRef.current = false;
      }
    });
  }, [
    authenticated,
    files,
    trashedIdSet,
    archivedIdSet,
    enqueueProcessIndexOperation,
    createProcessIndexScope,
  ]);

  useEffect(() => {
    setLatestProcessIndexRefreshRequester(refreshProcessIndex);
    return () => setLatestProcessIndexRefreshRequester(null);
  }, [refreshProcessIndex]);

  useEffect(() => {
    if (!showProcessGallery) return;
    refreshProcessIndex();
  }, [showProcessGallery, refreshProcessIndex]);

  // 保存済みの投影を起動時に読むだけ読む（投影はしない）。
  // サイドバーの件数を一覧の件数と揃えるためで、無ければ note-index から推定する。
  useEffect(() => {
    if (!authenticated || !noteIndex || processIndexRef.current) return;
    let cancelled = false;
    const { provider, isCurrent } = createProcessIndexScope();
    void enqueueProcessIndexOperation(async () => {
      try {
        if (cancelled || !isCurrent() || processIndexRef.current) return;
        const idx = await readProcessIndex(provider);
        if (cancelled || !isCurrent() || !idx || processIndexRef.current) return;
        const excludedIds = new Set(
          (noteIndexRef.current?.notes ?? [])
            .filter((note) => note.deletedAt || note.archivedAt)
            .map((note) => note.noteId),
        );
        const processes = idx.processes.filter((process) => !excludedIds.has(process.noteId));
        const current =
          processes.length === idx.processes.length
            ? idx
            : { ...idx, updatedAt: new Date().toISOString(), processes };
        processIndexRef.current = current;
        setProcessIndex(current);
        setLatestProcessIndex(current);
        if (current !== idx) {
          await saveProcessIndex(current, isCurrent, provider);
        }
      } catch (err) {
        console.warn("プロセスインデックスの読み込みに失敗:", err);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    authenticated,
    noteIndex,
    enqueueProcessIndexOperation,
    createProcessIndexScope,
  ]);

  // 起動時に素材の索引を読めず、読み直している間だけ true
  const mediaUnreadableRef = useRef(false);
  // メディアインデックスを再読み込み（Pull-to-Refresh 用）
  const refreshMediaIndex = useCallback(async () => {
    // 起動時に索引を読めなかった間は差し替えない（その間に足した分が画面から消える。読み直しが合わせる）
    if (mediaUnreadableRef.current) return;
    try {
      const idx = await readMediaIndex();
      if (idx) {
        mediaIndexRef.current = idx;
        setMediaIndex(idx);
        setMediaIndexReadFailed(false);
      }
    } catch (err) {
      console.error("メディアインデックスの再読み込みに失敗:", err);
    }
  }, []);

  // disk 経由で media-index が外部から書き換えられた時の同期
  // 例: URL Reader Mode (PR3-d) が persistUrlMetaPatch で urlMeta.excerpt を
  // 書き戻すと、in-memory state と disk が乖離するので再読込で揃える。
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChanged = () => {
      void refreshMediaIndex();
    };
    window.addEventListener(MEDIA_INDEX_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MEDIA_INDEX_CHANGED_EVENT, onChanged);
  }, [refreshMediaIndex]);

  // 未読込のノート・知識を読み込み、ゴミ箱を除いた docs / files を作る
  // （rebuildGraph と ensureLineageSources で共有）
  const collectGraphSources = useCallback(
    async (noteList: GraphiumFile[], wikiList: GraphiumFile[]): Promise<LineageSources> => {
      // ノートだけ未取得のものをバックグラウンドで読み込み（wiki は別の loader が必要なのでここでは
      // 読み込まず、すでに開かれた wiki だけがキャッシュにある状態で動く）
      const missingNotes = noteList.filter((f) => !docCacheRef.current.has(f.id));
      if (missingNotes.length > 0) {
        const results = await allSettledWithLimit(missingNotes, FILE_LOAD_CONCURRENCY, async (f) => {
          const doc = await loadFile(f.id);
          docCacheRef.current.set(f.id, doc);
        });
        results.forEach((r, i) => {
          if (r.status === "rejected") {
            console.warn(`ノート読み込みスキップ: ${missingNotes[i].name}`);
          }
        });
      }
      // Wiki も同様にバックグラウンドでロード（リネージツリーで atom→concept→note を辿るため）
      const missingWikis = wikiList.filter((f) => !docCacheRef.current.has(`wiki:${f.id}`));
      if (missingWikis.length > 0) {
        const results = await allSettledWithLimit(missingWikis, FILE_LOAD_CONCURRENCY, async (f) => {
          const doc = await loadWikiFile(f.id);
          docCacheRef.current.set(`wiki:${f.id}`, doc);
        });
        results.forEach((r, i) => {
          if (r.status === "rejected") {
            console.warn(`Wiki 読み込みスキップ: ${missingWikis[i].name}`);
          }
        });
      }
      // ゴミ箱内のノートはグラフから除外
      const trashedIds = new Set(
        (noteIndexRef.current?.notes ?? []).filter((n) => n.deletedAt).map((n) => n.noteId)
      );
      const visibleNotes = noteList.filter((f) => !trashedIds.has(f.id));
      const visibleWikis = wikiList.filter((f) => !trashedIds.has(f.id));
      // buildNoteGraph 用に「素の ID → doc」のマップを作る。ノートと Wiki はキャッシュキーが
      // 異なる（"<id>" / "wiki:<id>"）ため、ここで揃える。
      const docs = new Map<string, GraphiumDocument>();
      for (const f of visibleNotes) {
        const doc = docCacheRef.current.get(f.id);
        if (doc) docs.set(f.id, doc);
      }
      for (const f of visibleWikis) {
        const doc = docCacheRef.current.get(`wiki:${f.id}`);
        if (doc) docs.set(f.id, doc);
      }
      const allFiles = [...visibleNotes, ...visibleWikis];
      const mIndex = mediaIndexRef.current;
      return { files: allFiles, docs, mediaIndex: mIndex, index: noteIndexRef.current ?? null };
    },
    []
  );

  // ネットワークグラフを構築（全ノートの派生関係を取得）
  const rebuildGraph = useCallback(
    async (currentId: string | null, noteList: GraphiumFile[], wikiList: GraphiumFile[]) => {
      if (!currentId || (noteList.length === 0 && wikiList.length === 0)) {
        setNoteGraphData({ nodes: [], edges: [] });
        return;
      }
      const sources = await collectGraphSources(noteList, wikiList);
      const { files: allFiles, docs, mediaIndex: mIndex } = sources;
      setNoteGraphData(buildNoteGraph(currentId, allFiles, docs, mIndex, hiddenKnowledgeKinds()));
      setLineageTree(buildLineageTree(currentId, allFiles, docs, mIndex));
      setLineageSources(sources);
    },
    [collectGraphSources]
  );

  // 別ウィンドウのグラフのパネル用。開いているノートとは別のノートのグラフを作って返すだけで、
  // state は書き換えない（メインが開いているノートのグラフを壊さない）。
  // 一覧は ref で最新を引く（橋は 1 度だけ掛けるので、閉じ込めた古い一覧を使わないため）
  const graphListsRef = useRef({ files, wikiFiles });
  graphListsRef.current = { files, wikiFiles };
  const computeNoteGraph = useCallback(
    async (noteId: string): Promise<{ data: NoteGraphData; lineageTree: LineageNode | null } | null> => {
      const { files: noteList, wikiFiles: wikiList } = graphListsRef.current;
      // 一覧がまだ読めていない（起動直後）なら作らない
      if (!noteId || (noteList.length === 0 && wikiList.length === 0)) return null;
      const { files: allFiles, docs, mediaIndex: mIndex } = await collectGraphSources(noteList, wikiList);
      return {
        data: buildNoteGraph(noteId, allFiles, docs, mIndex, hiddenKnowledgeKinds()),
        lineageTree: buildLineageTree(noteId, allFiles, docs, mIndex),
      };
    },
    [collectGraphSources],
  );

  // 全体グラフから来歴を出すための素データを用意する。ノートを開く前に全体グラフを
  // 開いたときは lineageSources が null のままなので、ここで一度だけ作る
  const lineageSourcesLoadingRef = useRef(false);
  // refresh=true: すでにあっても作り直す（全体グラフを開き直した最初の選択で使う。
  // ノートを開かずに全体グラフだけ使っていると、一度作った素データが古いまま残るため）。
  // 読み込み済みの doc はキャッシュから取るので、作り直しは軽い
  const ensureLineageSources = useCallback((refresh = false): void => {
    if ((lineageSources && !refresh) || lineageSourcesLoadingRef.current) return;
    // 一覧がまだ読めていない（起動直後）なら作らない。空の素データで確定させない
    if (files.length === 0 && wikiFiles.length === 0) return;
    lineageSourcesLoadingRef.current = true;
    void collectGraphSources(files, wikiFiles)
      .then((sources) => setLineageSources((prev) => (refresh ? sources : prev ?? sources)))
      .catch((e) => console.warn("来歴の素データの用意に失敗", e))
      .finally(() => {
        lineageSourcesLoadingRef.current = false;
      });
  }, [lineageSources, collectGraphSources, files, wikiFiles]);

  // ノート（wiki・skill を含む）を開くたびに進める番号。
  // 開く前に、サイドピークで同じノートを編集した直後（最後の入力から 3 秒以内・書き込み中）なら
  // ピークに書き出させ、書き終わるのを待つ（lib/peek-save-queue.ts の flushPeekSaves）。待たずに
  // 読むと、書き出し前の doc キャッシュや書き込み中のファイルから開き、その古い本文をメインの
  // 自動保存が書き戻す。書き終えた doc は、ピークの onSaved（reindexNoteFromDoc）がキャッシュに
  // 載せている。待つものが無ければ今までどおり同期で開く。
  // 待つ間に別のノートが開かれたら（番号が進んだら）、待っていた方は開かない
  const openRequestRef = useRef(0);
  // いま開いている途中のもの（終わったら抜く）。起動時に前回のノートを開き直す側が、
  // URL などから開き始めたものを待つのに使う
  const openingRef = useRef(new Set<Promise<void>>());
  /** 開き始めたことを記録し、終わりを知らせる関数を返す */
  const beginOpening = useCallback(() => {
    let finish = () => {};
    const opening = new Promise<void>((resolve) => { finish = resolve; });
    openingRef.current.add(opening);
    return () => {
      openingRef.current.delete(opening);
      finish();
    };
  }, []);

  // ファイルを開く（キャッシュ優先、cachedDoc が渡された場合はキャッシュを即時更新）
  const handleOpenFile = useCallback(async (fileId: string, cachedDoc?: GraphiumDocument) => {
    const generation = processIndexGenerationRef.current;
    const provider = storage();
    const isCurrent = () =>
      generation === processIndexGenerationRef.current && storage() === provider;
    const request = ++openRequestRef.current;
    const endOpening = beginOpening();
    try {
      // ノート一覧・ギャラリービューを閉じる
      setShowNoteList(false);
      setActiveAssetType(null);
      setActiveLabel(null);
      setActiveWikiKind(null);
      // サイドピークで同じノートを編集した直後なら、書き終わるのを待ってから読む（openRequestRef）
      const peekSaves = flushPeekSaves(fileId);
      if (peekSaves) {
        await peekSaves;
        if (!isCurrent() || request !== openRequestRef.current) return;
      }
      // 保存せずに別のノートへ移ったら、保留していたフォルダは捨てる
      // （次に作る白紙のノートへ持ち越さない）
      // サイドピーク等から保存済みドキュメントが渡された場合、キャッシュを即時更新。
      // ただし渡された doc が現在のキャッシュより古いと、本文エディタが再マウント時に
      // その古いスナップショットへ巻き戻り、書いた文章が消える。より新しいときだけ採用する。
      let broughtNewerDoc = false;
      if (cachedDoc && isIncomingDocNewer(cachedDoc, docCacheRef.current.get(fileId))) {
        docCacheRef.current.set(fileId, cachedDoc);
        broughtNewerDoc = true;
      }
      // 既に本文で開いているノートを開き直す場合、エディタには未保存のライブ編集
      // （直近 3 秒の自動保存待ちを含む）が残っている。より新しい内容を持ち込んだので
      // ない限り、再マウントせず現状を保持する。再マウントすると activeDoc 起点へ
      // 巻き戻り、書いたばかりの文章が消える。表示中なら一覧等を閉じた時点で本文へ戻る。
      if (fileId === activeFileIdRef.current && !broughtNewerDoc) {
        return;
      }
      // キャッシュにあれば即座に表示
      const cached = docCacheRef.current.get(fileId);
      if (cached) {
        setActiveFileId(fileId);
        setActiveDoc(cached);
        setEditorKey((k) => k + 1);
        // 最近のノートに追加
        setRecentNotes(addToRecent(fileId, cached.title));
        // バックグラウンドで最新を取得してキャッシュ更新
        provider
          .loadFile(fileId)
          .then((doc) => {
            if (isCurrent()) docCacheRef.current.set(fileId, doc);
          })
          .catch(() => {});
        return;
      }
      const doc = await provider.loadFile(fileId);
      if (!isCurrent()) return;
      docCacheRef.current.set(fileId, doc);
      setActiveFileId(fileId);
      setActiveDoc(doc);
      setEditorKey((k) => k + 1);
      // 最近のノートに追加
      setRecentNotes(addToRecent(fileId, doc.title));
    } catch (err) {
      console.error("ファイルの読み込みに失敗:", err);
    } finally {
      endOpening();
    }
  }, [setActiveFileId, beginOpening]);

  // 起動時に、前回のノートを開き直す。URL などから別のものを開き始めていたら終わるのを待ち、
  // それが開けたなら何もしない（遅れて読み終えて差し替えない）。開けなかったときは前回のノートを出す。
  // URL が一覧などの画面を指していることもあるので、handleOpenFile と違って画面は閉じない
  const restoreLastNote = useCallback(async (fileId: string) => {
    const generation = processIndexGenerationRef.current;
    const provider = storage();
    try {
      const doc = docCacheRef.current.get(fileId) ?? await provider.loadFile(fileId);
      while (openingRef.current.size > 0) await Promise.all(openingRef.current);
      if (generation !== processIndexGenerationRef.current || storage() !== provider) return;
      if (activeFileIdRef.current) return;
      docCacheRef.current.set(fileId, doc);
      setActiveFileId(fileId);
      setActiveDoc(doc);
      setEditorKey((k) => k + 1);
      setRecentNotes(addToRecent(fileId, doc.title));
    } catch (err) {
      console.error("前回のノートの読み込みに失敗:", err);
    }
  }, [setActiveFileId]);

  // 認証が切れたら全 state をリセット（プロバイダー切り替え時に古いデータが残るのを防ぐ）
  useEffect(() => {
    if (!authenticated) {
      processIndexGenerationRef.current += 1;
      processProjectingRef.current = false;
      clearAppDataFileCache();
      // 「AI の扱い」の印も、前の保存先のものを持ち越さない
      clearTrustFileCache();
      setFiles([]);
      setFilesLoading(true); // 次回認証時にインデックスが空で確定しないようにする
      setNoteIndex(null);
      noteIndexRef.current = null;
      setMediaIndex(null);
      setMediaIndexReadFailed(false);
      mediaIndexRef.current = null;
      listedRef.current = NOTHING_LISTED;
      setNoteListReadFailed(false);
      setProcessIndex(null);
      processIndexRef.current = null;
      clearLatestProcessIndex();
      setActiveDoc(null);
      setSourceDoc(null);
      _setActiveFileId(null);
      activeFileIdRef.current = null;
      docCacheRef.current.clear();
      setNoteGraphData({ nodes: [], edges: [] });
    }
  }, [authenticated]);

  useEffect(
    () => () => {
      processIndexGenerationRef.current += 1;
    },
    [],
  );

  // 認証完了後にファイル一覧を取得し、インデックスを構築、最後に開いたファイルを復元
  useEffect(() => {
    if (!authenticated) return;
    (async () => {
      await refreshFiles();
      const lastFileId = localStorage.getItem("graphium_last_file");
      // モバイル（768px 未満）ではキャプチャビューをデフォルトにするため、最後のファイルを復元しない
      const isMobile = window.innerWidth < 768;
      if (lastFileId && !activeFileIdRef.current && !isMobile) {
        // ファイル一覧に存在するか確認（ゴミ箱内のファイルを開かないようにする）
        const currentFiles = await listFiles();
        if (currentFiles.some((f) => f.id === lastFileId)) {
          void restoreLastNote(lastFileId);
        } else {
          localStorage.removeItem("graphium_last_file");
        }
      }
    })();
  }, [authenticated, refreshFiles, restoreLastNote]);

  // インデックスの先行読み込み（listFiles と並列実行）
  const prefetchedIndexRef = useRef<Promise<GraphiumIndex | null> | null>(null);
  useEffect(() => {
    if (!authenticated) return;
    // listFiles と同時にインデックスファイルの読み込みを開始
    let cancelled = false;
    setIndexWriteBlocked(false);
    prefetchedIndexRef.current = readIndexFileOrUnreadable()
      .catch(() => ({ index: null, unreadable: true }))
      .then(({ index, unreadable }) => {
        if (unreadable && !cancelled) {
          // 読めるまで索引を書かない。読めたら、ゴミ箱・アーカイブの印を付け直してから書き始める
          setIndexWriteBlocked(true);
          void recover();
        }
        return index;
      });
    const recover = async () => {
      while (!cancelled) {
        await new Promise((resolve) => setTimeout(resolve, INDEX_RECOVERY_INTERVAL_MS));
        if (cancelled) return;
        const { index: stored, unreadable } = await readIndexFileOrUnreadable([]);
        if (cancelled) return;
        const live = noteIndexRef.current;
        // 一覧を組んでいる途中なら、組み終わってから付け直す（途中の結果が印の無いまま書かれないように）
        if (unreadable || !live) continue;
        // 以後の組み直しも、読めた索引の印を元にする
        prefetchedIndexRef.current = Promise.resolve(stored);
        setIndexWriteBlocked(false);
        const merged = stored ? withStoredFlags(live, stored) : live;
        noteIndexRef.current = merged;
        setNoteIndex(merged);
        queueSaveIndex(merged);
        return;
      }
    };
    // 書き込みの止めは、ここでは外さない（閉じる間際の保存が、印の無い索引を書かないように）。
    // 次に始まるときに外す
    return () => {
      cancelled = true;
    };
  }, [authenticated, queueSaveIndex]);

  // ファイル一覧が取得されたらインデックスを構築（先行読み込み結果を利用）
  useEffect(() => {
    if (!authenticated) return;
    if (filesLoading) return; // ファイル一覧取得中はインデックス構築をスキップ
    if (files.length === 0 && wikiFiles.length === 0) {
      // ノートも Wiki もない場合は空のインデックスをセット
      const emptyIndex: GraphiumIndex = { version: 4, updatedAt: new Date().toISOString(), notes: [] };
      noteIndexRef.current = emptyIndex;
      setNoteIndex(emptyIndex);
      setNoteListReadFailed(isListMissing(listedRef.current));
      return;
    }
    let cancelled = false;
    (async () => {
      // 先行読み込みの結果を取得（listFiles と並行して既に読み込み済み）
      const prefetched = prefetchedIndexRef.current ? await prefetchedIndexRef.current : undefined;
      // 2 回目以降の組み直しは、起動時の写しではなくセッション中の索引を元にする。起動時の写しは
      // 古いまま残るので、アプリの更新で索引の版が上がった回は、保存のたびに全件再構築へ入ってしまう。
      // 空の索引（一覧の取得に失敗した直後など）は元にせず、起動時の写しのフラグを守る
      const sessionIndex = noteIndexRef.current;
      const baseIndex = sessionIndex && sessionIndex.notes.length > 0 ? sessionIndex : prefetched;
      // ノートのインデックスを構築
      const ensuredIndex = files.length > 0
        ? await ensureIndex(files, docCacheRef.current, baseIndex)
        // 版は今の版にする。古い番号のままだと、ノートが 0 件の書庫では Wiki の行をいつまでも
        // 使い回せず、一覧が変わるたびに全件を読み直す（行はすべて下で今の形に作る）
        : { version: INDEX_SCHEMA_VERSION, updatedAt: new Date().toISOString(), notes: [] } as GraphiumIndex;
      // ensureIndex は渡した索引をそのまま返すことがある。下で notes を差し替えるので写しを使う
      // （そのまま書き換えると、Wiki を読み直すあいだセッション中の索引から Wiki の行が消える）
      const index: GraphiumIndex = { ...ensuredIndex };

      // Wiki ファイルのインデックスエントリを追加
      // 既存インデックスから古い Wiki エントリを除去し、最新の wikiFiles から再構築する
      if (wikiFiles.length > 0) {
        // Wiki エントリの archivedAt / deletedAt は doc に無く索引にしか無いので、作り直すエントリに
        // 付け直す（フラグが消えると archive 機能が壊れる）。
        //
        // どのフラグを付けるかは、Wiki の読み込み（下の await）が終わった**あと**に決める。待っている
        // あいだにゴミ箱・アーカイブ・復元が起きうるので、先に写しておくと古い状態で上書きしてしまう
        // （送ったページが復活する／戻したページがまたゴミ箱へ戻る）。
        //
        // - セッション中の索引（noteIndexRef.current）がそのページを知っていれば、それを真実とする。
        //   フラグが無い（＝ゴミ箱・アーカイブから戻した）ことも含めて。以前は「フラグを持つものだけ」を
        //   拾っていたので、起動時に既にゴミ箱だったページを戻しても、下の起動時の索引からフラグが
        //   付け直されていた（実機で発見）。
        // - 知らないページ（起動直後など）だけ、起動時の索引に残っていたフラグで補う。`index` は
        //   ensureIndex の結果で prefetched（起動時スナップショット）ベース。ノートが 0 件の書庫
        //   （素材だけを取り込んだ直後など）では ensureIndex を通らず `index` が空で始まるため、
        //   prefetched も見る（見ないとゴミ箱に送った Wiki がリロードのたびに一覧へ戻ってしまう。実測）。
        const startupWikiFlags = new Map<string, { archivedAt?: string; deletedAt?: string }>();
        for (const src of [index, prefetched ?? null]) {
          if (!src) continue;
          for (const n of src.notes) {
            if (n.source === "ai" && (n.archivedAt || n.deletedAt) && !startupWikiFlags.has(n.noteId)) {
              startupWikiFlags.set(n.noteId, { archivedAt: n.archivedAt, deletedAt: n.deletedAt });
            }
          }
        }

        // まず既存の Wiki エントリを除去（ノートエントリだけ残す）
        index.notes = index.notes.filter((n) => n.source !== "ai");

        // 読み直すのは、前の索引より新しいページだけ。ノートを 1 件保存するたびにここを通るので、
        // 全件を読み直すと数千ページの書庫では保存のたびに数十 MB を読み、重なると画面が止まる
        const { reusable: reusableWikiEntries, toLoad: wikiToLoad } = partitionWikiFilesForIndex(wikiFiles, baseIndex);
        const wikiDocs = await allSettledWithLimit(wikiToLoad, FILE_LOAD_CONCURRENCY, async (f) => {
          const doc = await loadWikiFile(f.id);
          return { file: f, doc };
        });
        // ここから下（noteIndexRef.current の差し替えまで）は await を挟まない。読んだフラグと
        // 差し替えのあいだに、別のフラグの付け外しが割り込まないようにする
        const liveWikiEntries = new Map<string, NoteIndexEntry>();
        for (const n of noteIndexRef.current?.notes ?? []) {
          if (n.source === "ai") liveWikiEntries.set(n.noteId, n);
        }
        const loadedWikiEntries = new Map<string, NoteIndexEntry>();
        for (const result of wikiDocs) {
          if (result.status === "fulfilled") {
            const { file, doc } = result.value;
            // 壊れた Wiki ページ 1 件で索引全体の組み立てを止めない（飛ばして警告に残す）
            const entry = tryBuildIndexEntry(file.id, doc, file);
            if (entry) loadedWikiEntries.set(file.id, entry);
          }
        }
        // 並びは wikiFiles の順のまま（使い回した行と読み直した行が混ざっても順を変えない）
        for (const file of wikiFiles) {
          let entry = loadedWikiEntries.get(file.id);
          if (!entry && reusableWikiEntries.has(file.id)) {
            // 使い回す行は、待っているあいだに更新された行（別画面での保存・改題の波及）があれば
            // そちらを取る。待つ前の写しで新しい行を上書きしない
            const { archivedAt: _a, deletedAt: _d, ...liveRow } = liveWikiEntries.get(file.id) ?? reusableWikiEntries.get(file.id)!;
            entry = liveRow;
          }
          if (!entry) continue;
          const flags = liveWikiEntries.get(file.id) ?? startupWikiFlags.get(file.id);
          if (flags?.archivedAt) entry.archivedAt = flags.archivedAt;
          if (flags?.deletedAt) entry.deletedAt = flags.deletedAt;
          index.notes.push(entry);
        }
        index.updatedAt = new Date().toISOString();
        // Wiki 込みのインデックスを永続化。フラグの付け外しの保存（queueSaveIndex）と同じ列に並べる。
        // 取り消された組み直し（このあと新しい組み直しが走る）は書かない — 古い索引が、あとから
        // 付け外しの保存を上書きしないように
        if (!cancelled) queueSaveIndex(index);
      } else {
        // Wiki が無い場合も、古い Wiki エントリが残っていたら除去
        const hadWiki = index.notes.some((n) => n.source === "ai");
        if (hadWiki) {
          index.notes = index.notes.filter((n) => n.source !== "ai");
          index.updatedAt = new Date().toISOString();
          saveIndexFile(index).catch((err) => console.warn("インデックス保存失敗:", err));
        }
      }

      // 通常ノートの archivedAt / deletedAt を直前の in-memory index から復元する。
      // prefetch（起動時スナップショット）はセッション中の archive/restore を反映しない
      // ため、ensureIndex が保存後の stale 判定でフラグを落とすと、アーカイブ/ゴミ箱の
      // ノートが一覧へ復活してしまう。noteIndexRef.current が最新のユーザー意思を保持して
      // いるので、それを真実として再付与する（Wiki は上の wikiFlagSnapshot で復元済み）。
      const liveIndex = noteIndexRef.current;
      if (liveIndex) {
        // 付いたフラグだけでなく、外したフラグ（待っているあいだの復元）も合わせる。合わせないと、
        // ナレッジ生成の最中などに戻したノートが、組み直しの終わりにゴミ箱へ戻る
        const notes = applyLiveNoteFlags(index.notes, liveIndex.notes);
        const restored = notes !== index.notes;
        index.notes = notes;
        // フラグを取り戻したらディスクにも反映（ensureIndex がフラグ落ち版を保存済みのため）
        if (restored) queueSaveIndex(index);
      }

      if (!cancelled) {
        noteIndexRef.current = index;
        setNoteIndex(index);
        setNoteListReadFailed(isListMissing(listedRef.current));
      }
    })();
    return () => { cancelled = true; };
  }, [authenticated, files, wikiFiles, filesLoading]);

  // メディアインデックスの先行読み込み（既存ファイルから即座に取得 — モバイル高速表示用）
  // 読めなかったときは書き込みを止め、読めるまで読み直す（空の索引に素材を足して保存すると、
  // もとの一覧が失われる。ノート索引と同じ扱い）
  const mediaPrefetchRef = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    mediaUnreadableRef.current = false;
    setMediaIndexWriteBlocked(true);
    // 読めた中身を受け取る。読めるまでの間に足した分は合わせて書く
    const adopt = (stored: MediaIndex | null) => {
      setMediaIndexWriteBlocked(false);
      mediaUnreadableRef.current = false;
      setMediaIndexReadFailed(false);
      const session = mediaIndexRef.current;
      if (!session) {
        if (stored) {
          mediaIndexRef.current = stored;
          setMediaIndex(stored);
        }
        return;
      }
      const ids = new Set(stored?.media.map((m) => m.fileId));
      const urls = new Set(stored?.media.filter((m) => m.type === "url").map((m) => m.url));
      const added = session.media.filter((m) => !ids.has(m.fileId) && !(m.type === "url" && urls.has(m.url)));
      const merged: MediaIndex = {
        ...(stored ?? session),
        updatedAt: new Date().toISOString(),
        media: [...(stored?.media ?? []), ...added],
      };
      mediaIndexRef.current = merged;
      setMediaIndex(merged);
      saveMediaIndex(merged).catch((err) => console.warn("メディアインデックス保存失敗:", err));
    };
    const recover = async () => {
      while (!cancelled) {
        await new Promise((resolve) => setTimeout(resolve, INDEX_RECOVERY_INTERVAL_MS));
        if (cancelled) return;
        const { index, unreadable } = await readMediaIndexOrUnreadable([]);
        if (cancelled) return;
        if (unreadable) continue;
        adopt(index);
        return;
      }
    };
    mediaPrefetchRef.current = (async () => {
      const { index, unreadable } = await readMediaIndexOrUnreadable();
      if (cancelled) return;
      if (!unreadable) {
        adopt(index);
        return;
      }
      mediaUnreadableRef.current = true;
      setMediaIndexReadFailed(true);
      void recover();
    })();
    return () => { cancelled = true; };
  }, [authenticated]);

  // メディアインデックスの完全構築（ノートインデックス構築後に実行、先行読み込みを上書き）
  //
  // ノート 0 件でもスキップしないこと。mediaIndex が null のままだと素材ギャラリーは
  // 「読み込み中」で固まる（DL 直後の空状態）。素材はノートと独立にアップロードできる
  // ので、ノートが無くても uploadFiles を走査して空インデックスまで作り切る。
  // noteIndex が入るのは filesLoading = false になった後なので、取得途中に空で走る心配はない。
  useEffect(() => {
    if (!authenticated || !noteIndex) return;
    let cancelled = false;
    (async () => {
      // 先行読み込みで読めるかを確かめてから組む
      await mediaPrefetchRef.current;
      if (cancelled) return;
      // 読めていない間は組み直さない（読めた中身を受け取ってから）
      if (mediaUnreadableRef.current) {
        if (!mediaIndexRef.current) setMediaIndex(createEmptyIndex());
        return;
      }
      try {
        // Wiki ノートは PDF を document-level (`wikiMeta.derivedFromNotes`) に持つため、
        // PDF アセットの usedIn を埋めるには Wiki も走査対象に含める必要がある。
        const idx = await ensureMediaIndex(
          files,
          docCacheRef.current,
          loadFile,
          wikiFiles,
          storage().loadWikiFile ? loadWikiFile : undefined,
          { onDiscovered: (entries) => onMediaDiscoveredRef.current?.(entries) },
        );
        if (!cancelled) {
          mediaIndexRef.current = idx;
          setMediaIndex(idx);
          setMediaIndexReadFailed(false);
        }
      } catch (err) {
        console.error("メディアインデックスの構築に失敗:", err);
        // 失敗しても null のままにしない — UI が「読み込み中」から抜けられなくなる。
        // ref は更新せず、後続のアップロード等で再構築できる余地を残す。
        if (!cancelled && !mediaIndexRef.current) {
          setMediaIndexReadFailed(true);
          setMediaIndex(createEmptyIndex());
        }
      }
    })();
    return () => { cancelled = true; };
  }, [authenticated, noteIndex, files, wikiFiles]);

  // 既存素材への後追い付与（ページ数・出どころ・contentHash）
  //
  // それぞれの欄ができる前に登録された素材は値を持たないため、放っておくと
  // 一覧のページ数が「—」のまま、出どころが空のまま、「手元にある画像を入れ直したのに
  // 素材が増える」ままになる。サインイン後に一度だけ背後で回して埋める。読み終えた分は
  // こまめに保存するので、途中で閉じても次回は続きから進む。実体の読み込みは blob URL を作らない
  // `readMediaBytes` を使う（作ると全素材の blob がセッション中メモリに残る）。
  //
  // 依存は「インデックスが読めたか」だけにする。後追いは保存のたびに一覧へ通知し、
  // 受け手が再読込で mediaIndex を入れ替えるので、mediaIndex そのものを依存に入れると
  // 最初の 1 件で cleanup が走って signal.aborted になり、2 件目以降が止まる。
  const backfilledRef = useRef(false);
  const mediaIndexReady = mediaIndex !== null;
  useEffect(() => {
    if (!authenticated || !mediaIndexReady || backfilledRef.current) return;
    const readMediaBytes = storage().readMediaBytes;
    if (!readMediaBytes) return; // 未対応プロバイダでは何もしない
    backfilledRef.current = true;
    const signal = { aborted: false };
    void (async () => {
      // ページ数と出どころ（PDF の著者・DOI）を先に付ける。一覧に見える情報なので、
      // 見えないハッシュの後ろで待たせない（素材が多いと、ハッシュだけで長く掛かる）。
      // 片方が落ちてももう片方は止めないよう try は分ける
      // ファイルから読んで保存済みの著者を、いまの規則で整え直す（実体は読まない・変わらなければ書かない）
      try {
        const cleaned = await recleanFileAuthors();
        if (cleaned > 0) console.info(`素材の著者を ${cleaned} 件整え直しました`);
      } catch (err) {
        console.warn("素材の著者の整え直しに失敗:", err);
      }
      try {
        const { pageCounts, sourceInfos, sourceDates } = await backfillDocumentInfo(
          (fileId, maxBytes) => storage().readMediaBytes!(fileId, maxBytes),
          signal,
        );
        if (pageCounts > 0) console.info(`素材のページ数を ${pageCounts} 件付与しました`);
        if (sourceInfos > 0) console.info(`素材の出どころ（著者・DOI）を ${sourceInfos} 件付与しました`);
        if (sourceDates > 0) console.info(`素材の資料の日付（文書の中の作成日）を ${sourceDates} 件付与しました`);
      } catch (err) {
        console.warn("素材のページ数・出どころの後追い付与に失敗:", err);
      }
      try {
        const filled = await backfillContentHashes(
          (fileId, maxBytes) => storage().readMediaBytes!(fileId, maxBytes),
          signal,
        );
        if (filled > 0) console.info(`素材のハッシュを ${filled} 件付与しました（重複判定用）`);
      } catch (err) {
        console.warn("素材ハッシュの後追い付与に失敗:", err);
      }
    })();
    return () => { signal.aborted = true; };
  }, [authenticated, mediaIndexReady]);

  // activeFileId や files / wikiFiles が変わったらグラフを再構築。
  // Wiki ページ（Concept / Synthesis）を開いているときも、その wiki の派生関係を
  // 表示できるよう wikiFiles も合わせて渡す。
  useEffect(() => {
    if (activeFileId) {
      // activeFileId は "wiki:<id>" / "skill:<id>" 形式の場合があるので素の ID に戻す
      const rawId = activeFileId.replace(/^(wiki|skill):/, "");
      rebuildGraph(rawId, files, wikiFiles);
    }
  }, [activeFileId, files, wikiFiles, rebuildGraph]);

  // 新しいノートを作成
  /**
   * 新規ノートを開く。`folders` を渡すと、そのフォルダに入った状態で書き始められる
   * （フォルダを開いた状態からの新規作成用）。
   *
   * フォルダは「保存時に差し込む」のではなく、**空の下書き doc に載せてエディタへ渡す**。
   * エディタは noteContexts を initialDoc 由来の自前 state で持っており、保存のたびに
   * その state から doc を組み直す。後から差し込む方式だと、初回保存で入れた値を
   * 次のオートセーブが「フォルダなし」で上書きしてしまう（v0.51.0 の不具合）。
   */
  // 利用者がいま作った空のノートを開く回（editorKey）。そのエディタだけが題の欄にカーソルを置く
  const titleFocusSessionRef = useRef<number | null>(null);
  const isTitleFocusRequested = useCallback((session: number) => titleFocusSessionRef.current === session, []);
  const clearTitleFocusRequest = useCallback(() => {
    titleFocusSessionRef.current = null;
  }, []);

  const handleNewNote = useCallback((folders?: string[]) => {
    const seeded = normalizeNoteContexts(folders);
    setActiveFileId(null);
    // 白紙の新規ノートの本文の幅は設定「新しいノートを A4 の幅で始める」に従う。
    // 種の doc を作るのはフォルダ付きのときだけ（種が無いときはエディタ側が同じ設定を読む）
    setActiveDoc(buildNewNoteDraft(seeded, isNewNotesOnA4()));
    setEditorKey((k) => {
      titleFocusSessionRef.current = k + 1;
      return k + 1;
    });
    // ギャラリービュー・Wiki リストを閉じる（残っているとレンダリング条件で前のビューが優先される）
    setActiveAssetType(null);
    setActiveLabel(null);
    setShowNoteList(false);
    setActiveWikiKind(null);
  }, [setActiveFileId]);

  // PROV テンプレートから作成
  const handleNewFromTemplate = useCallback(async () => {
    setActiveFileId(null);
    // ギャラリービューを閉じる
    setActiveAssetType(null);
    setActiveLabel(null);
    setShowNoteList(false);
    let doc: GraphiumDocument = {
      ...PROV_TEMPLATE,
      createdAt: new Date().toISOString(),
      modifiedAt: new Date().toISOString(),
    };
    // 本文の幅: テンプレート自身が幅を持てばそれ、無ければ設定「新しいノートを A4 の幅で始める」
    doc = applyNewNoteWidth(doc, isNewNotesOnA4());
    // ドキュメント来歴: テンプレート作成を記録
    doc = await recordRevision(doc, null, "template_create");
    setActiveDoc(doc);
    setEditorKey((k) => k + 1);
  }, [setActiveFileId]);

  const updateLoadedProcessIndexEntry = useCallback(
    (noteId: string, doc: GraphiumDocument, modifiedTime?: string) => {
      if (/^(wiki|skill):/.test(noteId)) return;
      const { provider, isCurrent } = createProcessIndexScope();
      void enqueueProcessIndexOperation(async () => {
        if (!isCurrent()) return;
        const current = processIndexRef.current;
        if (!current) return;
        const rawId = noteId.replace(/^(wiki|skill):/, "");
        const noteEntry = noteIndexRef.current?.notes.find((note) => note.noteId === rawId);
        if (
          noteIndexRef.current &&
          (!noteEntry || noteEntry.deletedAt || noteEntry.archivedAt)
        ) {
          return;
        }
        const timestamp = modifiedTime ?? doc.modifiedAt ?? new Date().toISOString();
        try {
          const prior = current.processes.find((entry) => entry.noteId === rawId);
          const entry =
            doc.source === "ai"
              ? null
              : buildProcessEntry(rawId, doc, { modifiedTime: timestamp }, prior);
          const processes = current.processes.filter((process) => process.noteId !== rawId);
          if (entry) processes.push(entry);
          const updated: ProcessIndex = {
            ...current,
            updatedAt: timestamp,
            processes,
          };
          processIndexRef.current = updated;
          setProcessIndex(updated);
          setLatestProcessIndex(updated);
          await saveProcessIndex(updated, isCurrent, provider);
        } catch (err) {
          // 派生キャッシュの失敗で、完了済みのユーザー保存を失敗扱いにしない
          console.warn("プロセスインデックス差分更新失敗:", err);
        }
      });
    },
    [enqueueProcessIndexOperation, createProcessIndexScope],
  );

  const removeLoadedProcessIndexEntry = useCallback(
    (noteId: string) => {
      if (/^(wiki|skill):/.test(noteId)) return;
      const { provider, isCurrent } = createProcessIndexScope();
      void enqueueProcessIndexOperation(async () => {
        if (!isCurrent()) return;
        const current = processIndexRef.current;
        if (!current || !current.processes.some((process) => process.noteId === noteId)) return;
        const updated: ProcessIndex = {
          ...current,
          updatedAt: new Date().toISOString(),
          processes: current.processes.filter((process) => process.noteId !== noteId),
        };
        processIndexRef.current = updated;
        setProcessIndex(updated);
        setLatestProcessIndex(updated);
        try {
          await saveProcessIndex(updated, isCurrent, provider);
        } catch (err) {
          console.warn("プロセスインデックス差分削除失敗:", err);
        }
      });
    },
    [enqueueProcessIndexOperation, createProcessIndexScope],
  );

  const restoreLoadedProcessIndexEntry = useCallback(
    async (noteId: string, isWiki = false) => {
      if (isWiki) return;
      const { provider, isCurrent } = createProcessIndexScope();
      const doc = docCacheRef.current.get(noteId) ?? (await provider.loadFile(noteId));
      if (!isCurrent()) return;
      docCacheRef.current.set(noteId, doc);
      const modifiedTime =
        files.find((file) => file.id === noteId)?.modifiedTime ??
        doc.modifiedAt ??
        new Date().toISOString();
      updateLoadedProcessIndexEntry(noteId, doc, modifiedTime);
    },
    [files, updateLoadedProcessIndexEntry, createProcessIndexScope],
  );

  /** ノートごとの、素材の usedIn の同期の通し番号。遅れて終わった古い同期に、新しい同期や削除を上書きさせない */
  const assetUsageSyncSeqRef = useRef(new Map<string, number>());
  const nextAssetUsageSyncSeq = (noteId: string): number => {
    const seq = (assetUsageSyncSeqRef.current.get(noteId) ?? 0) + 1;
    assetUsageSyncSeqRef.current.set(noteId, seq);
    return seq;
  };

  /**
   * 書き終えたノートの、素材の usedIn（どのノートで使っているか）を索引へ反映する。失敗は投げない。
   * 保存の順番待ち（savingRef）を持ったまま待たないこと（索引の読み込みが返らないと次の保存が止まる）
   */
  const syncNoteAssetUsage = useCallback(
    async (noteId: string, doc: GraphiumDocument): Promise<void> => {
      if (!mediaIndexRef.current || !doc.pages[0]) return;
      const provider = storage();
      const seq = nextAssetUsageSyncSeq(noteId);
      try {
        // mediaIndexRef.current（フックが控えている古いスナップショット）を
        // そのまま土台にすると、投入口後追い OCR のように裏で長時間 latestIndex/
        // ディスクへ直接書き込む処理と競合し、片方の更新を丸ごと消してしまう。
        // readMediaIndex() で「ディスクと latestIndex のうち新しい方」を取り直して
        // から usedIn を組み立てる（persistOcrTextPatch 等と同じ read-modify-write）。
        const latest = (await readMediaIndex()) ?? mediaIndexRef.current;
        // 読む間に、同じノートの次の保存・削除・保存先の切り替えがあったら書かない
        if (!latest || storage() !== provider || assetUsageSyncSeqRef.current.get(noteId) !== seq) return;
        // PROV ノートはトップレベル `sourcePdfFileId` で PDF を参照するので
        // document-level の PDF 参照も渡して usedIn に反映する。
        const usage = collectAssetUsage(noteId, doc);
        const updated = syncUsedIn(latest, noteId, doc.title, usage.mediaMap, usage.docRefIds);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        await saveMediaIndex(updated);
      } catch (err) {
        console.warn("メディアインデックス保存失敗:", err);
      }
    },
    [],
  );

  // ノートを 1 件書く本体（handleSave と saveEditorDoc が共有する）。fileId が null なら新規作成。
  // 例外はそのまま投げる（呼び出し側が保存失敗を知らせる）。戻り値は書いたノートの id。
  // - activate: 新規作成したノートを開いているノートにする。そのエディタがもう画面に無い
  //   （別のノートへ移った後に書き出した）ときは false — 移った先を奪わない
  // - background: 開いているノートではない（移った後の書き出し）。最近のノートの並びを変えない
  /** この画面で作ったばかりのノートの id（孤児リンクの掃除で、まだ一覧に無いものを守る） */
  const freshNoteIdsRef = useRef(new Set<string>());
  const writeNoteDoc = useCallback(
    async (
      fileId: string | null,
      doc: GraphiumDocument,
      opts: { activate: boolean; background: boolean },
    ): Promise<string> => {
      // 孤児リンクをクリーンアップ（存在しないノートへの参照を除去）。
      // ただし一覧（files）が未ロード／transient 失敗で空のときに実行すると、
      // 生きているリンクまで「孤児」とみなして全消去してしまう。一覧が信頼できる
      // とき（ロード完了かつ非空）だけ掃除する。
      if (!filesLoading && files.length > 0) {
        const fileIds = new Set(files.map((f) => f.id));
        // 作ったばかりのノートは、この関数が見ている一覧にまだ載っていないことがある
        for (const id of freshNoteIdsRef.current) fileIds.add(id);
        if (doc.noteLinks) {
          doc = { ...doc, noteLinks: doc.noteLinks.filter((l) => fileIds.has(l.targetNoteId)) };
          if (doc.noteLinks!.length === 0) doc = { ...doc, noteLinks: undefined };
        }
        if (doc.derivedFromNoteId && !fileIds.has(doc.derivedFromNoteId)) {
          doc = { ...doc, derivedFromNoteId: undefined, derivedFromBlockId: undefined };
        }
      }
      // テーブル行の identity は保存時にのみ補う。以降の保存・キャッシュ・投影は
      // 同じ正規化済みドキュメントを使い、ノート横断参照とのズレを作らない。
      doc = normalizeTableRowIdentities(doc);

      let savedFileId: string;
      let savedModifiedTime: string;
      if (fileId) {
        // 既存ノートは常に同じ id へ上書き保存する。
        // ここで「新規作成」分岐に落ちると、同一ノートが新 id で複製され、
        // 既存の被参照リンク（他ノート→旧 id）が取り残されてしまう。
        // soft-delete / 完全削除はアクティブノートの activeFileId を null にするため、
        // fileId が立っている = そのノートは開いていてゴミ箱にない、が保証される
        // （アンマウント時の書き出しは shouldFlushEditor が削除済みを外す）。
        // よって一覧（files）が transient なロード失敗で stale/空でも、複製ではなく上書きが正しい。
        await saveFile(fileId, doc);
        savedModifiedTime = new Date().toISOString();
        savedFileId = fileId;
        // キャッシュも更新
        docCacheRef.current.set(fileId, doc);
        // activeDoc も最新化しておく。一覧やギャラリー等から本文へ戻ってエディタが
        // 再マウントされる際の復元元（NoteEditor の initialDoc）が、開いた時点の古い
        // 内容のままだと保存済みの編集まで巻き戻るため、保存のたびに追従させる。
        // NoteEditor 側の初期化は initializedRef で一度きりにガードされており、
        // initialDoc が変わってもマウント済みエディタの内容は再設定されない（チラつかない）。
        if (fileId === activeFileIdRef.current) {
          setActiveDoc(doc);
        }
        // ローカルのファイル一覧を upsert（stale で欠けていても復元する）
        setFiles((prev) => {
          const name = `${doc.title}.graphium.json`;
          const modifiedTime = savedModifiedTime;
          if (prev.some((f) => f.id === fileId)) {
            return prev.map((f) =>
              f.id === fileId ? { ...f, name, modifiedTime } : f
            );
          }
          return [
            { id: fileId, name, modifiedTime, createdTime: doc.createdAt ?? modifiedTime },
            ...prev,
          ];
        });
        // 最近のノートを更新（移った後の書き出しは並びを変えずタイトルだけ）
        setRecentNotes(
          opts.background ? renameInRecent(fileId, doc.title) : addToRecent(fileId, doc.title),
        );
      } else {
        // 新規作成
        const newId = await createFile(doc.title, doc);
        savedModifiedTime = new Date().toISOString();
        savedFileId = newId;
        docCacheRef.current.set(newId, doc);
        if (opts.activate) {
          setActiveDoc(doc);
          setActiveFileId(newId);
          // 最近のノートに追加
          setRecentNotes(addToRecent(newId, doc.title));
        }
        // 新規ファイルを一覧に追加
        const newFile: GraphiumFile = {
          id: newId,
          name: `${doc.title}.graphium.json`,
          modifiedTime: savedModifiedTime,
          createdTime: savedModifiedTime,
        };
        setFiles((prev) => [newFile, ...prev]);
      }

      // 未ロードなら、一覧を開いたときに構築する既存の遅延方針を維持する。
      updateLoadedProcessIndexEntry(savedFileId, doc, savedModifiedTime);

      // インデックスを差分更新
      if (noteIndexRef.current) {
        const updated = updateIndexEntry(noteIndexRef.current, savedFileId, doc);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }

      // メディアインデックスの usedIn を同期。待たない — 待つと、素材の索引の読み込みに応答が
      // 返らないとき、ノートは書けているのに保存の順番待ちが空かず、以後の保存がすべて止まる
      void syncNoteAssetUsage(savedFileId, doc);
      return savedFileId;
    },
    [setActiveFileId, files, filesLoading, updateLoadedProcessIndexEntry, syncNoteAssetUsage]
  );

  // 版に戻した内容を同じノートへ書き、開いていればエディタを作り直して反映する。
  // 失敗は投げる（呼び出し側が知らせる）
  const handleApplyRestoredNote = useCallback(
    async (fileId: string, doc: GraphiumDocument) => {
      await writeNoteDoc(fileId, doc, { activate: false, background: false });
      if (activeFileIdRef.current === fileId) setEditorKey((k) => k + 1);
    },
    [writeNoteDoc],
  );

  // 保存（ref 経由で常に最新の activeFileId を使用）
  const handleSave = useCallback(
    async (doc: GraphiumDocument) => {
      // 保存中なら二重実行しない
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      try {
        await writeNoteDoc(activeFileIdRef.current, doc, { activate: true, background: false });
      } catch (err) {
        console.error("保存に失敗:", err);
        alert(tStatic("editor.saveFailed"));
      } finally {
        releaseSavingLock();
        setSaving(false);
      }
    },
    [writeNoteDoc]
  );

  // ── メインエディタの保存（保存先はエディタを開いた時点で固定） ──
  // エディタは開いたノートの EditorSaveTarget を持ち、保存のたびにそれを渡す。
  // activeFileId を保存の時点で読むと、ノートを切り替えた後に届く保存（アンマウント時の
  // 書き出し・切り替えの直前に始まった保存）が切り替え先のノートを上書きする。
  //
  // 新規ノート（key が null）は、その回（session）で最初の保存が作ったノートへ書き続ける。
  // 作成中に次の保存が来たら、作成が終わるのを待ってから同じノートへ書く（二重に作らない）
  const createdIdBySessionRef = useRef(new Map<number, string>());
  // 保存の失敗を知らせた回数。派生の知らせを重ねて出さないために見る
  const saveFailureNoticesRef = useRef(0);
  const creatingBySessionRef = useRef(new Map<number, Promise<string | null>>());
  // いま画面にあるエディタの回。描画の時点で進めておく（古いエディタの後片付けはその後に走る）
  const editorKeyRef = useRef(editorKey);
  editorKeyRef.current = editorKey;

  /** 保存先のノートの activeFileId の形（新規ノートはこの回で作った id） */
  const resolveEditorTargetKey = (target: EditorSaveTarget): string | null =>
    target.key ?? createdIdBySessionRef.current.get(target.session) ?? null;

  // メインエディタの保存を、ほかの保存の最中だったので書かずに戻した記録（エディタの回ごと）。
  // ナレッジのページなら wikiId と metas を持つ。metas は、戻した時点で最後に保存されていた
  // wikiMeta（続けて戻したら足す）。通常のノートは wikiId が null で、metas は空。
  // - editorSaveRetrySignal: 記録があれば、順番待ちが空いたときにエディタへやり直させる
  // - 次の保存: エディタがまだそのどれかを持ったまま（画面の更新が追いつく前）なら、待つあいだに
  //   外の保存が書いた新しい wikiMeta を採る（withWikiMetaSavedMeanwhile）
  const busyDroppedWikiSaveRef = useRef(
    new Map<number, { wikiId: string | null; metas: NonNullable<GraphiumDocument["wikiMeta"]>[]; signaled: boolean }>(),
  );

  /**
   * アンマウントしたエディタの未保存を書き出すか（後片付けの中で同期で決める）。
   * 書かないのは:
   * - 保存先が切り替わった（プロバイダーの切り替え・サインアウトでキャッシュが空になった）
   * - ノートが消された（完全削除はキャッシュからも外す）
   * - 同じノートが新しい回のエディタで開き直された。素材名の変更・Skill のリセット・版の復元・
   *   新しい doc を持ち込んだ再オープンなど、外から書き換えた doc でエディタを作り直す経路で、
   *   書き出すと外の更新を古い本文で上書きする（この場合は従来どおり外の更新を採る）
   */
  const shouldFlushEditor = useCallback((target: EditorSaveTarget): boolean => {
    if (storage() !== target.provider) return false;
    const key = resolveEditorTargetKey(target);
    if (!key) return true; // まだ作っていない新規ノート（作って書く）
    if (!docCacheRef.current.has(key)) return false;
    if (key === activeFileIdRef.current && editorKeyRef.current !== target.session) return false;
    return true;
  }, []);

  /**
   * メインエディタからの保存。書けたら true、書かなかった・書けなかったら false
   * （エディタは false のとき編集を「未保存」のまま持ち、次の保存・アンマウント時に書き直す）。
   * unmounting: アンマウント時の書き出し。保存中（savingRef）でも捨てず、savingRef も立てない
   * （立てると移った先のノートの自動保存を捨てる）。順序はエディタ側が直前の保存を待って守る
   */
  const saveEditorDoc = useCallback(
    async (
      target: EditorSaveTarget,
      doc: GraphiumDocument,
      opts?: { unmounting?: boolean },
    ): Promise<boolean> => {
      if (storage() !== target.provider) return false;
      const force = !!opts?.unmounting;
      const rawKey = target.key?.replace(/^(wiki|skill):/, "") ?? null;
      if (target.kind === "wiki") {
        if (!rawKey) return false;
        const cached = docCacheRef.current.get(`wiki:${rawKey}`);
        if (!force && savingRef.current) {
          // ほかの保存（種類の付け直し・知見の結び直し・AI の更新など、エディタの外の保存）の最中。
          // これまでどおり書かずに戻る（エディタは編集を未保存のまま持ち、ページを離れるとき・
          // 終了のときの書き出しもこれまでどおり働く）。加えて、戻したことを控えておき、
          // 順番待ちが空いたらエディタにやり直させる（editorSaveRetrySignal）。以前はやり直しが
          // 無く、この編集は次に打つかページを離れるまで保存先に入らなかった
          const earlier = busyDroppedWikiSaveRef.current.get(target.session);
          const metas = earlier?.wikiId === rawKey ? [...earlier.metas] : [];
          if (cached?.wikiMeta && !metas.includes(cached.wikiMeta)) metas.push(cached.wikiMeta);
          busyDroppedWikiSaveRef.current.set(target.session, { wikiId: rawKey, metas, signaled: false });
          return false;
        }
        const dropped = busyDroppedWikiSaveRef.current.get(target.session);
        busyDroppedWikiSaveRef.current.delete(target.session);
        const next =
          dropped && dropped.wikiId === rawKey
            ? withWikiMetaSavedMeanwhile(doc, dropped.metas, cached)
            : doc;
        return handleSaveWikiFile(rawKey, next, force ? { force } : undefined);
      }
      if (target.kind === "skill") {
        return rawKey ? handleSaveSkillFile(rawKey, doc) : false;
      }
      if (!force) {
        // 保存中なら二重実行しない（handleSave と同じ）。捨てた分はエディタが未保存のまま持つ。
        // ナレッジのページと同じく、戻したことを控えて、順番待ちが空いたらエディタにやり直させる
        // （取り込みなど、ナレッジの外の保存が長く続くあいだに保存したノートが、次に打つか
        // 離れるまで保存先に入らなかった）
        if (savingRef.current) {
          busyDroppedWikiSaveRef.current.set(target.session, { wikiId: null, metas: [], signaled: false });
          return false;
        }
        busyDroppedWikiSaveRef.current.delete(target.session);
        savingRef.current = true;
        setSaving(true);
      }
      try {
        let fileId = resolveEditorTargetKey(target);
        if (!fileId) {
          const creating = creatingBySessionRef.current.get(target.session);
          if (creating) fileId = await creating;
        }
        // そのエディタがまだ画面の回か（一覧・ギャラリーを開いている間も同じ回）
        const sessionCurrent = editorKeyRef.current === target.session;
        if (fileId) {
          await writeNoteDoc(fileId, doc, {
            activate: false,
            background: fileId !== activeFileIdRef.current,
          });
        } else {
          const creating = writeNoteDoc(null, doc, {
            // 別のノート・別の新規ノートへ移った後なら、作ったノートを開かない
            activate: sessionCurrent && activeFileIdRef.current === null,
            background: !sessionCurrent,
          });
          creatingBySessionRef.current.set(target.session, creating.catch(() => null));
          try {
            createdIdBySessionRef.current.set(target.session, await creating);
          } finally {
            creatingBySessionRef.current.delete(target.session);
          }
        }
        return true;
      } catch (err) {
        console.error("保存に失敗:", err);
        saveFailureNoticesRef.current += 1;
        alert(tStatic("editor.saveFailed"));
        return false;
      } finally {
        if (!force) {
          releaseSavingLock();
          setSaving(false);
        }
      }
    },
    // handleSaveWikiFile / handleSaveSkillFile は依存なしの安定した関数（下で宣言）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [writeNoteDoc]
  );

  /**
   * メインエディタの保存が false で戻ったあとに、エディタが呼ぶ。その保存を「ほかの保存の最中
   * だったので書かなかった」のなら、順番待ちが空いたら解決する Promise を返す（エディタは
   * そのあと、最新の中身でもう一度保存する）。それ以外（失敗した・書く相手が無い）は null。
   * 書かなかった保存 1 回につき 1 度だけ返す（やり直しが別の理由で書けなくても、繰り返させない）
   */
  const editorSaveRetrySignal = useCallback((target: EditorSaveTarget): Promise<void> | null => {
    const dropped = busyDroppedWikiSaveRef.current.get(target.session);
    if (!dropped || dropped.signaled) return null;
    dropped.signaled = true;
    if (!savingRef.current) return Promise.resolve();
    return new Promise<void>((resolve) => {
      savingReleaseWaitersRef.current.add(resolve);
    });
  }, []);

  // `@` メニューの「新規ノートを作成」用。空ノートを作って ID を返すだけで、
  // ナビゲーションはしない（呼び出し側が本文に @リンクを挿入し、開いているノートに
  // 留まる）。クリック解決はタイトル逆引きのため、作成と同時に files / index へ
  // 載せて、直後のクリックでサイドピークが開けるようにする。
  const handleCreateLinkedNote = useCallback(
    async (title: string, sourceNoteId?: string): Promise<string | null> => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return null;
      try {
        const now = new Date().toISOString();
        // 派生元: 明示指定（サイドピーク = 表示中ノート）があればそれ、無ければ
        // アクティブノート。Wiki / Skill は通常ノートの派生元として扱わない。
        const rawSource = sourceNoteId ?? activeFileIdRef.current ?? undefined;
        const derivedFromNoteId =
          rawSource && !rawSource.startsWith("wiki:") && !rawSource.startsWith("skill:")
            ? rawSource
            : undefined;
        let newDoc: GraphiumDocument = stampDocumentVersion({
          version: BASE_DOCUMENT_VERSION,
          title: cleanTitle,
          pages: [{ id: "main", title: cleanTitle, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
          // 派生元を記録（handleDeriveNote と同じ来歴の張り方）。
          // 元ノート側の noteLinks(derived_from) は呼び出し側の挿入フローが追加する。
          derivedFromNoteId,
          // タイトルだけの白紙ノート。設定「新しいノートを A4 の幅で始める」に従う
          ...newNoteWidthDocFields(isNewNotesOnA4()),
          createdAt: now,
          modifiedAt: now,
        });
        // 派生元ノート ID を EditActivity.used に残す（何から派生したかの Usage）
        newDoc = await recordRevision(newDoc, null, "human_derivation", {
          sources: derivedFromNoteId ? [derivedFromNoteId] : undefined,
        });
        newDoc = normalizeTableRowIdentities(newDoc);
        const newFileId = await createFile(newDoc.title, newDoc);
        docCacheRef.current.set(newFileId, newDoc);

        // ファイル一覧に追加（resolveMentionNoteId のフォールバック逆引き用）
        setFiles((prev) => [
          { id: newFileId, name: `${cleanTitle}.graphium.json`, modifiedTime: now, createdTime: now },
          ...prev,
        ]);

        // インデックスに追加（resolveMentionNoteId のタイトル逆引きの主経路）
        if (noteIndexRef.current) {
          const updated = updateIndexEntry(noteIndexRef.current, newFileId, newDoc);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }

        return newFileId;
      } catch (err) {
        console.error("リンクノートの作成に失敗:", err);
        return null;
      }
    },
    [],
  );

  /**
   * 開いているエディタの未保存を書き切り、元のノートの id を返す。書けなければ知らせて null
   * （まだ保存していない新しいノートには id が無いので、保存したあとの id を引く）
   */
  const settleDeriveSource = useCallback(async (from: DeriveSource, failedMessage: string): Promise<string | null> => {
    while (savingRef.current) {
      await new Promise<void>((resolve) => savingReleaseWaitersRef.current.add(resolve));
    }
    const noticesBefore = saveFailureNoticesRef.current;
    const saved = await from.save();
    const sourceId = saved ? resolveEditorTargetKey(from.target) : null;
    // 保存の失敗は saveEditorDoc が知らせている。それ以外（待つあいだに移った等）はここで伝える
    if (!sourceId && saveFailureNoticesRef.current === noticesBefore) alert(failedMessage);
    return sourceId;
  }, []);

  // ノート全体を派生する共通処理（Phase 4）。
  // sourceNoteId を明示的に受け取れるようにして、本文ヘッダーとプロセス一覧の
  // どちらからでも同じ複製経路を使う。
  const deriveWholeNote = useCallback(
    async ({
      sourceNoteId,
      derivedTitle,
      openDerivedNote,
      processFork,
      from,
    }: {
      sourceNoteId: string;
      derivedTitle?: string;
      openDerivedNote: boolean;
      processFork: boolean;
      /** 開いているエディタからの複製。未保存は書き切ってあり、書き込みも止めている（こちらから書き出させない） */
      from?: DeriveSource;
    }): Promise<string | null> => {
      setDeriving(true);
      let newFileId: string | null = null;
      let sourceSaved = false;
      if (processFork) {
        // 進行中の投影を待ってから複製する。投影が後から走ると、
        // 複製で足したエントリを巻き戻したインデックスで上書きしてしまう。
        await enqueueProcessIndexOperation(() => {});
        processMutationRef.current = true;
      }
      try {
        // 元の未保存を書き切ってから読む。閉じたばかりのエディタの書き出しが列に残っていると、
        // 打った直後の内容が入らない写しができる（元には入るので、2 つが食い違う）
        const pendingEdits = from ? null : flushPeekSaves(sourceNoteId);
        if (pendingEdits && !(await pendingEdits).saved) throw new Error("元のノートの未保存を書けませんでした");
        // 保存先の最新を読み直してからクローン（保存された版を派生元にする方が PROV 的に正しい）
        const sourceDoc = await loadFile(sourceNoteId);
        // 新しい版のアプリが保存した元からは派生しない（元へ派生の印を書けず、孤児のノートが残るため）
        if (isNewerDocumentVersion(sourceDoc)) {
          alert(tStatic("noteVersionGate.notChanged"));
          return null;
        }
        // 引き継がないと、「参照しない」のノートを複製した途端に、写した本文が AI に渡る
        const excludeFromAi = await isDerivationSourceExcluded(sourceNoteId, sourceDoc);
        const title = derivedTitle?.trim() || `↳ ${sourceDoc.title}`;
        const now = new Date().toISOString();

        let newDoc: GraphiumDocument = buildDerivedDocument({
          sourceDoc,
          sourceNoteId,
          derivedTitle: title,
          now,
        });
        // 派生元ノート ID を EditActivity.used に残す（何から派生したかの Usage）
        newDoc = await recordRevision(newDoc, null, "human_derivation", { sources: [sourceNoteId] });
        newDoc = normalizeTableRowIdentities(newDoc);
        const createdFileId = await createFile(newDoc.title, newDoc);
        if (excludeFromAi) await excludeNewCopy(createdFileId, deleteFile);
        newFileId = createdFileId;
        // 一覧に載る前に元のエディタが書き出しても、派生の線を孤児として外さない
        freshNoteIdsRef.current.add(createdFileId);

        // 元ノートに derived_from の noteLinks を追加して保存
        let updatedSource: GraphiumDocument = {
          ...sourceDoc,
          noteLinks: appendDerivedNoteLink(sourceDoc.noteLinks, createdFileId),
          modifiedAt: now,
        };
        updatedSource = await recordRevision(
          updatedSource,
          sourceDoc.pages[0],
          "derive_source",
          { force: true },
        );
        await saveFile(sourceNoteId, updatedSource);
        sourceSaved = true;
        docCacheRef.current.set(sourceNoteId, updatedSource);
        docCacheRef.current.set(createdFileId, newDoc);
        from?.onSourceWritten?.({
          link: updatedSource.noteLinks![updatedSource.noteLinks!.length - 1],
          documentProvenance: updatedSource.documentProvenance,
        });
        if (sourceNoteId === activeFileIdRef.current) {
          setActiveDoc(updatedSource);
        }
        // 写しも同じ素材を使っている。写しを保存し直すまで載らないと、元をゴミ箱へ送ったときに
        // 「使っていない素材」に見える。待たない（理由は syncNoteAssetUsage）
        void syncNoteAssetUsage(createdFileId, newDoc);

        setFiles((prev) => [
          { id: createdFileId, name: `${newDoc.title}.graphium.json`, modifiedTime: now, createdTime: now },
          ...prev,
        ]);

        if (noteIndexRef.current) {
          let updatedIndex = updateIndexEntry(noteIndexRef.current, createdFileId, newDoc);
          updatedIndex = updateIndexEntry(updatedIndex, sourceNoteId, updatedSource);
          noteIndexRef.current = updatedIndex;
          setNoteIndex(updatedIndex);
          saveIndexFile(updatedIndex).catch((err) => console.warn("インデックス保存失敗:", err));
        }

        if (processFork && processIndexRef.current) {
          let updatedProcessIndex = updateProcessEntry(
            processIndexRef.current,
            sourceNoteId,
            updatedSource,
            { modifiedTime: now },
          );
          updatedProcessIndex = addForkedProcess(
            updatedProcessIndex,
            createdFileId,
            newDoc,
            { modifiedTime: now },
            { noteId: sourceNoteId, title: sourceDoc.title, forkedAt: now },
          );
          processIndexRef.current = updatedProcessIndex;
          setProcessIndex(updatedProcessIndex);
          setLatestProcessIndex(updatedProcessIndex);
          try {
            await saveProcessIndex(updatedProcessIndex);
          } catch (err) {
            // プロセス一覧は投影キャッシュなので、ノート作成自体は成功として扱う。
            console.warn("プロセスインデックス保存失敗:", err);
          }
        }

        // 待つあいだに別のノートへ移っていたら、移った先を奪わない（写しは一覧の先頭にある）
        if (openDerivedNote && activeFileIdRef.current === sourceNoteId) {
          await handleOpenFile(createdFileId, newDoc);
        }
        return createdFileId;
      } catch (err) {
        if (newFileId && !sourceSaved) {
          try {
            await deleteFile(newFileId);
          } catch (cleanupErr) {
            console.error("派生先ノートのクリーンアップに失敗:", cleanupErr);
          }
        }
        console.error("ノート全体の派生に失敗:", err);
        // ステップの一覧から始めたときは、一覧の側が知らせる
        if (!processFork) alert(tStatic("process.forkFailed"));
        return null;
      } finally {
        if (processFork) processMutationRef.current = false;
        setDeriving(false);
      }
    },
    [handleOpenFile, enqueueProcessIndexOperation, syncNoteAssetUsage],
  );

  // ノート全体を派生する（ヘッダーメニューから呼ばれる）。開いているエディタからは from を渡す
  // （打った直後の、まだ保存していない内容を書き切ってから複製する）
  const handleDeriveWholeNote = useCallback(
    async (derivedTitle?: string, from?: DeriveSource): Promise<string | null> => {
      // 元の id は、始めに決めて最後まで使う（保存を待つあいだに別のノートへ移りうる）
      let sourceNoteId = activeFileIdRef.current;
      if (from) {
        setDeriving(true);
        try {
          sourceNoteId = await settleDeriveSource(from, tStatic("process.forkFailed"));
        } finally {
          setDeriving(false);
        }
      }
      if (!sourceNoteId) return null;
      return deriveWholeNote({
        sourceNoteId,
        derivedTitle,
        openDerivedNote: true,
        processFork: false,
        from,
      });
    },
    [deriveWholeNote, settleDeriveSource],
  );

  // 指定したノートを複製する（サイドピークの ⋯ から）。開くのは呼び出し側
  const handleDuplicateNote = useCallback(
    (sourceNoteId: string): Promise<string | null> =>
      deriveWholeNote({ sourceNoteId, openDerivedNote: false, processFork: false }),
    [deriveWholeNote],
  );

  // プロセス一覧からノート全体をフォークする。
  // 一覧で開いているノートとは別のノートを派生元にできるため、
  // アクティブノートを直接参照する handleDeriveWholeNote とは分ける。
  const handleForkProcess = useCallback(
    async (sourceNoteId: string): Promise<string | null> =>
      deriveWholeNote({
        sourceNoteId,
        openDerivedNote: false,
        processFork: true,
      }),
    [deriveWholeNote],
  );

  // 手動で残した版（スナップショット）を下敷きに新ノートを派生する。
  // handleDeriveWholeNote と同じ流れだが、派生元の内容を「現在の最新」ではなく
  // 「版の凍結時点の全文」から取る。derivedFromNoteId は元ノートを指す
  // （版はノートの一時点であり、独立した identity を持たないため）。
  const handleDeriveFromSnapshot = useCallback(
    async (snapshotId: string) => {
      const sourceNoteId = activeFileIdRef.current;
      if (!sourceNoteId) return;
      setDeriving(true);
      let newFileId: string | null = null;
      let sourceSaved = false;
      try {
        const snapDoc = await loadSnapshotPreferringSeal(getActiveProvider(), snapshotId);
        if (!snapDoc) throw new Error("版の読み込みに失敗しました");
        // 元の未保存を書き切ってから線を足す（後から書き出すと、足した線の無い内容で上書きする）
        const pendingEdits = flushPeekSaves(sourceNoteId);
        if (pendingEdits && !(await pendingEdits).saved) throw new Error("元のノートの未保存を書けませんでした");
        // derived_from リンクの追記は「現在の」元ノートに対して行う
        const sourceDoc = await loadFile(sourceNoteId);
        const excludeFromAi = await isDerivationSourceExcluded(sourceNoteId, sourceDoc);
        const title = `↳ ${snapDoc.title}`;
        const now = new Date().toISOString();

        let newDoc: GraphiumDocument = buildDerivedDocument({
          // フォルダと種類は本文の版とは別に変わるので、版の控えではなく、いまのノートのものを使う
          sourceDoc: { ...snapDoc, noteContexts: sourceDoc.noteContexts, kind: sourceDoc.kind },
          sourceNoteId,
          derivedTitle: title,
          now,
        });
        // 派生元ノート ID を EditActivity.used に残す（何から派生したかの Usage）
        newDoc = await recordRevision(newDoc, null, "human_derivation", { sources: [sourceNoteId] });
        newDoc = normalizeTableRowIdentities(newDoc);
        const createdFileId = await createFile(newDoc.title, newDoc);
        if (excludeFromAi) await excludeNewCopy(createdFileId, deleteFile);
        newFileId = createdFileId;

        // 元ノートに derived_from の noteLinks を追加して保存
        let updatedSource: GraphiumDocument = {
          ...sourceDoc,
          noteLinks: appendDerivedNoteLink(sourceDoc.noteLinks, createdFileId),
          modifiedAt: now,
        };
        updatedSource = await recordRevision(
          updatedSource,
          sourceDoc.pages[0],
          "derive_source",
          { force: true },
        );
        await saveFile(sourceNoteId, updatedSource);
        sourceSaved = true;
        docCacheRef.current.set(sourceNoteId, updatedSource);
        setActiveDoc(updatedSource);
        // 版にだけ残っていた画像も、写しが使っている（deriveWholeNote と同じ）
        void syncNoteAssetUsage(createdFileId, newDoc);

        setFiles((prev) => [
          { id: createdFileId, name: `${newDoc.title}.graphium.json`, modifiedTime: now, createdTime: now },
          ...prev,
        ]);

        if (noteIndexRef.current) {
          let updatedIndex = updateIndexEntry(noteIndexRef.current, createdFileId, newDoc);
          updatedIndex = updateIndexEntry(updatedIndex, sourceNoteId, updatedSource);
          noteIndexRef.current = updatedIndex;
          setNoteIndex(updatedIndex);
          saveIndexFile(updatedIndex).catch((err) => console.warn("インデックス保存失敗:", err));
        }

        handleOpenFile(createdFileId);
      } catch (err) {
        // 元のノートを保存できなかった写しは残さない（知らせに従ってやり直すと、2 つできてしまう）
        if (newFileId && !sourceSaved) {
          await deleteFile(newFileId).catch((cleanupErr) => console.error("派生先ノートのクリーンアップに失敗:", cleanupErr));
        }
        console.error("版からの派生に失敗:", err);
        alert(tStatic("process.forkFailed"));
      } finally {
        setDeriving(false);
      }
    },
    [handleOpenFile, syncNoteAssetUsage],
  );

  // AI 派生ノートを作成（構築済みの GraphiumDocument を受け取って保存）
  // 戻り値は新ファイル ID。呼び出し元はこれを使って SidePeek 等で開く。
  const handleAiDeriveNote = useCallback(
    async (doc: GraphiumDocument, onSourceWritten?: DeriveSource["onSourceWritten"]): Promise<string> => {
      setDeriving(true);
      try {
        // 引用と回答を写すので、元のノートが「参照しない」なら、できたノートもそうして始める（複製と同じ）
        const excludeFromAi = doc.derivedFromNoteId ? await isChatNoteExcluded(doc.derivedFromNoteId) : false;
        // ドキュメント来歴: AI 派生ノート作成を記録
        const model = doc.generatedBy?.model ?? doc.generatedBy?.agent;
        doc = await recordRevision(doc, null, "ai_derivation", { agentLabel: model });
        doc = normalizeTableRowIdentities(doc);
        // 版 2 の形で組んだ文書に、読み込みと同じ移行をかけてから書く（番号は本文から 6 か 7。D-12）
        doc = migrateAndStampDocumentVersion(doc);
        const newFileId = await createFile(doc.title, doc);
        if (excludeFromAi) await excludeNewCopy(newFileId, deleteFile);
        const now = new Date().toISOString();

        // 元ノートに noteLinks を追加して保存（Drive から最新を読み直して provenance を引き継ぐ）
        // Wiki / Skill ノートは別ストレージで管理されており、通常ノート用の loadFile は使えない。
        // back-link を張らずに派生だけ進める（Wiki は LLM 生成なので来歴更新の対象外）。
        const activeId = activeFileIdRef.current;
        let writtenSource: { id: string; doc: GraphiumDocument } | null = null;
        const isAuxiliaryNote = activeId?.startsWith("wiki:") || activeId?.startsWith("skill:");
        if (activeId && doc.derivedFromBlockId && !isAuxiliaryNote) {
          let updatedDoc: GraphiumDocument;
          try {
            const latestDoc = await loadFile(activeId);
            const link: NoteLink = {
              targetNoteId: newFileId,
              sourceBlockId: doc.derivedFromBlockId,
              type: "derived_from",
            };
            updatedDoc = { ...latestDoc, noteLinks: [...(latestDoc.noteLinks ?? []), link], modifiedAt: now };
            // ドキュメント来歴: 派生元として記録
            updatedDoc = await recordRevision(updatedDoc, latestDoc.pages[0], "derive_source", { force: true });
            await saveFile(activeId, updatedDoc);
            // 開いているエディタが持つ線と来歴にも足す（足さないと、次の保存が派生の線を消す）
            onSourceWritten?.({ link, documentProvenance: updatedDoc.documentProvenance });
          } catch (err) {
            // 元のノートを保存できなかったときは、できたノートを残さない（知らせを見てやり直すと、2 つできてしまう）
            await deleteFile(newFileId).catch((cleanupErr) => console.error("派生先ノートのクリーンアップに失敗:", cleanupErr));
            throw err;
          }
          docCacheRef.current.set(activeId, updatedDoc);
          // 別のノートへ移っていたら、開いているノートは差し替えない
          if (activeFileIdRef.current === activeId) setActiveDoc(updatedDoc);
          writtenSource = { id: activeId, doc: updatedDoc };
        }

        // 回答に入っている画像・資料を、できたノートが使っている（deriveWholeNote と同じ）
        void syncNoteAssetUsage(newFileId, doc);

        // ファイル一覧を更新
        setFiles((prev) => [
          { id: newFileId, name: `${doc.title}.graphium.json`, modifiedTime: now, createdTime: now },
          ...prev,
        ]);

        // インデックスを更新
        if (noteIndexRef.current) {
          let updated = updateIndexEntry(noteIndexRef.current, newFileId, doc);
          if (writtenSource) updated = updateIndexEntry(updated, writtenSource.id, writtenSource.doc);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }

        // 派生先ノートの ID を返す（呼び出し元で SidePeek 等を開く）
        return newFileId;
      } catch (err) {
        console.error("AI 派生ノートの作成に失敗:", err);
        // 呼び出し元（チャットのボタン）は失敗を見せないので、ここで知らせる
        alert(tStatic("indexTable.createNoteFailed", { error: err instanceof Error ? err.message : String(err) }));
        throw err;
      } finally {
        setDeriving(false);
      }
    },
    [setActiveFileId, syncNoteAssetUsage],
  );

  // ゴミ箱に送る（ソフトデリート）
  // - インデックスに deletedAt をセットするだけ。ファイル本体・他ノートの参照は保持する
  // - 復元時に元の状態を取り戻せるよう、関連ノートのリンクには触らない
  // - Recent からは除去し、開いていれば閉じる
  // まとめて送るときは索引の更新・保存を 1 回にする。移せたら true
  const handleDeleteMany = useCallback(
    async (fileIds: string[]): Promise<boolean> => {
      if (fileIds.length === 0) return false;
      try {
        // 最近のノートからは除く
        for (const fileId of fileIds) setRecentNotes(removeFromRecent(fileId));
        // インデックスに deletedAt をセット
        const index = noteIndexRef.current;
        if (index) {
          const updated = fileIds.reduce(softDeleteIndexEntry, index);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        for (const fileId of fileIds) removeLoadedProcessIndexEntry(fileId);
        // 開いていれば閉じる
        if (activeFileId && fileIds.includes(activeFileId)) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
        return Boolean(index);
      } catch (err) {
        console.error("ゴミ箱への移動に失敗:", err);
        return false;
      }
    },
    [activeFileId, setActiveFileId, removeLoadedProcessIndexEntry]
  );
  const handleDelete = useCallback(
    async (fileId: string) => {
      await handleDeleteMany([fileId]);
    },
    [handleDeleteMany],
  );

  // 通常ノートをアーカイブする（ファイル本体は残し、archivedAt をセットするだけ）。
  // 削除（ゴミ箱）と違い ID は生き続けるため、派生リンク (derivedFromNotes) / 引用 /
  // regenerate / グラフ探索は引き続き解決できる。「新しい版を作って旧版を一覧から
  // 退避したい」ユーザー導線。アーカイブ済みは Trash & Archive 画面で復元できる。
  const handleArchiveNote = useCallback(
    async (fileId: string) => {
      try {
        // 最近のノートからは除く
        setRecentNotes(removeFromRecent(fileId));
        if (noteIndexRef.current) {
          const updated = archiveIndexEntry(noteIndexRef.current, fileId);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        removeLoadedProcessIndexEntry(fileId);
        // 開いていれば閉じる
        if (activeFileId === fileId) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
      } catch (err) {
        console.error("ノートのアーカイブに失敗:", err);
      }
    },
    [activeFileId, setActiveFileId, removeLoadedProcessIndexEntry]
  );

  // 複数ノートの索引のフラグをまとめて付け外しする。1 件ずつ反映すると、そのたびに
  // 画面全体の描き直しと索引（数 MB）の保存が走り、復元の直後に一覧が描かれず白いままになる
  const applyIndexFlags = useCallback(
    (fileIds: string[], op: (index: GraphiumIndex, noteId: string) => GraphiumIndex) => {
      if (!noteIndexRef.current || fileIds.length === 0) return;
      const updated = fileIds.reduce(op, noteIndexRef.current);
      noteIndexRef.current = updated;
      setNoteIndex(updated);
      queueSaveIndex(updated);
    },
    [setNoteIndex, queueSaveIndex],
  );

  // 復元したノートをプロセスの索引に戻す。1 件の失敗（本文が読めない等）で残りを止めない
  const restoreProcessIndexEntries = useCallback(
    async (fileIds: string[]) => {
      const wikiIds = new Set(
        noteIndexRef.current?.notes.filter((n) => n.source === "ai").map((n) => n.noteId),
      );
      for (const id of fileIds) {
        try {
          // Wiki は通常ノート用の処理に入らない
          await restoreLoadedProcessIndexEntry(id, wikiIds.has(id));
        } catch (err) {
          console.error("プロセス索引への復元に失敗:", err);
        }
      }
    },
    [restoreLoadedProcessIndexEntry],
  );

  // ゴミ箱から復元（deletedAt を消す）
  const handleRestoreMany = useCallback(
    async (fileIds: string[]) => {
      applyIndexFlags(fileIds, restoreIndexEntry);
      await restoreProcessIndexEntries(fileIds);
    },
    [applyIndexFlags, restoreProcessIndexEntries],
  );
  const handleRestore = useCallback(
    (fileId: string) => handleRestoreMany([fileId]),
    [handleRestoreMany],
  );

  // 完全削除（OS のゴミ箱へ送る or プロバイダ固有の最終削除）
  // - 関連ノートのリンクをクリーンアップしてから storage().deleteFile を呼ぶ
  // - desktop では Tauri 側で trash クレートが OS ゴミ箱に送る
  // - web (IndexedDB) / server-fs は即時消去、Google Drive は Drive のゴミ箱
  const handlePermanentDelete = useCallback(
    async (fileId: string, opts?: { skipRefresh?: boolean }) => {
      try {
        // インデックスから wiki か note か判定する
        const entry = noteIndexRef.current?.notes.find((n) => n.noteId === fileId);
        const isWiki = entry?.source === "ai";
        const cacheKey = isWiki ? `wiki:${fileId}` : fileId;

        // 削除対象のドキュメントを取得（参照クリーンアップ用）
        let targetDoc = docCacheRef.current.get(cacheKey);
        if (!targetDoc) {
          // ゴミ箱から完全削除する場合、キャッシュにないことがある
          try {
            targetDoc = isWiki ? await loadWikiFile(fileId) : await loadFile(fileId);
          } catch {
            // 既にファイルが無くても続行
          }
        }

        if (targetDoc) {
          // 1. 派生元ノートの noteLinks から参照を除去
          if (targetDoc.derivedFromNoteId) {
            const parentDoc = docCacheRef.current.get(targetDoc.derivedFromNoteId);
            // 新しい版のアプリが保存した親は書き換えず飛ばす（削除そのものは進める。切れたリンクは残る）
            if (parentDoc?.noteLinks && !isNewerDocumentVersion(parentDoc)) {
              const filtered = parentDoc.noteLinks.filter(
                (link) => link.targetNoteId !== fileId
              );
              const updatedParent = {
                ...parentDoc,
                noteLinks: filtered.length > 0 ? filtered : undefined,
                modifiedAt: new Date().toISOString(),
              };
              await saveFile(targetDoc.derivedFromNoteId, updatedParent);
              docCacheRef.current.set(targetDoc.derivedFromNoteId, updatedParent);
            }
          }

          // 2. 派生先ノートの derivedFromNoteId を除去
          if (targetDoc.noteLinks) {
            for (const link of targetDoc.noteLinks) {
              const childDoc = docCacheRef.current.get(link.targetNoteId);
              if (childDoc?.derivedFromNoteId === fileId && !isNewerDocumentVersion(childDoc)) {
                const updatedChild = {
                  ...childDoc,
                  derivedFromNoteId: undefined,
                  derivedFromBlockId: undefined,
                  modifiedAt: new Date().toISOString(),
                };
                await saveFile(link.targetNoteId, updatedChild);
                docCacheRef.current.set(link.targetNoteId, updatedChild);
              }
            }
          }
        }

        // 派生（fork）ノートを消すなら、提案の基準版の控えも片付ける（§25b C-3）。
        // 控えはこのノートのためだけに取った本文なので、ノートが無くなれば行き場が無い
        if (targetDoc?.forkedFrom) {
          await clearForkBase(fileId);
        }

        // キャッシュから削除
        docCacheRef.current.delete(cacheKey);

        if (isWiki) {
          await deleteWikiFileFromStorage(fileId);
        } else {
          await deleteFile(fileId);
        }
        // 本文の控えも消す（失敗しても削除は進める。残りは期限で消える）
        if (!isWiki) {
          await forgetCheckpoints(storage(), fileId).catch((err) => console.error("控えの削除に失敗:", err));
        }
        setRecentNotes(removeFromRecent(fileId));
        // インデックスから除去（完全削除なのでエントリごと消す）
        if (noteIndexRef.current) {
          const updated = removeIndexEntry(noteIndexRef.current, fileId);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        removeLoadedProcessIndexEntry(fileId);
        // メディアインデックスから usedIn を除去（途中の同期が、あとから書き戻さないようにする）
        if (!isWiki) nextAssetUsageSyncSeq(fileId);
        if (mediaIndexRef.current) {
          const updated = removeNoteFromUsedIn(mediaIndexRef.current, fileId);
          mediaIndexRef.current = updated;
          setMediaIndex(updated);
          saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
        }
        const activeKey = isWiki ? `wiki:${fileId}` : fileId;
        if (activeFileId === activeKey) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
        // wiki の場合は wikiFiles state からも除去（次の refreshFiles で確定）
        if (isWiki) {
          setWikiFiles((prev) => prev.filter((f) => f.id !== fileId));
          setWikiMetas((prev) => { const next = new Map(prev); next.delete(fileId); return next; });
        }
        if (!opts?.skipRefresh) await refreshFiles();
      } catch (err) {
        console.error("完全削除に失敗:", err);
        // 呼び出し元（ゴミ箱の画面）が「削除できませんでした」と知らせる
        throw err;
      }
    },
    [activeFileId, refreshFiles, setActiveFileId, removeLoadedProcessIndexEntry]
  );

  // まとめて完全削除。一覧の読み直し（Wiki 全件の索引の組み直しにつながる）は最後に 1 回だけ
  const handlePermanentDeleteMany = useCallback(
    async (fileIds: string[]) => {
      // 1 件失敗しても残りは消す。失敗は最後に知らせる
      const failures: unknown[] = [];
      for (const id of fileIds) {
        try {
          await handlePermanentDelete(id, { skipRefresh: true });
        } catch (err) {
          failures.push(err);
        }
      }
      if (fileIds.length > 0) await refreshFiles();
      if (failures.length > 0) throw failures[0];
    },
    [handlePermanentDelete, refreshFiles],
  );

  // キャッシュからドキュメントを取得
  const getCachedDoc = useCallback(
    (noteId: string) => docCacheRef.current.get(noteId),
    []
  );

  /** キャッシュ優先でドキュメントを取得、なければストレージから読み込む */
  const loadDoc = useCallback(
    async (noteId: string): Promise<GraphiumDocument | null> => {
      const cached = docCacheRef.current.get(noteId);
      if (cached) return cached;
      try {
        const doc = await loadFile(noteId);
        if (doc) docCacheRef.current.set(noteId, doc);
        return doc;
      } catch {
        return null;
      }
    },
    []
  );

  // ノートの「文脈ラベル」（noteContexts）を更新して保存する。
  // 一覧・ヘッダのどちらからでも呼べるよう、activeFileId 依存でなく noteId を明示的に取る。
  // 対象が開いていないノートでも「同じ id へ上書き」保存する（save-path 不変条件を厳守。
  // createFile 分岐には決して落とさない = 新 id 複製を防ぐ）。index も差分更新して一覧に即反映する。
  // 同じノートへの呼び出しは頼んだ順に 1 つずつ通す。並行に走らせると、一覧で「フォルダに追加 →
  // すぐ取り消し」としたとき取り消しの保存が先に終わり、追加の保存が後から上書きしてノートが
  // フォルダに入ったままになる。直列なら後の呼び出しは前の保存後の doc（キャッシュ）から作るので、
  // 最後に頼んだフォルダが残る。
  const noteContextsSerialRef = useRef(createKeyedSerial());
  const updateNoteContexts = useCallback(
    (noteId: string, contexts: string[]): Promise<void> =>
      noteContextsSerialRef.current(noteId, async () => {
        const doc = await loadDoc(noteId);
        if (!doc) {
          console.warn("フォルダ更新: ノートが読み込めませんでした:", noteId);
          return;
        }
        const normalized = normalizeNoteContexts(contexts);
        const nextDoc: GraphiumDocument = {
          ...doc,
          noteContexts: normalized,
          // フォルダを動かしても種類（計画か）は変えない（旧ノートは動かす前の読み替えで確定させる）
          // 置き場を変えただけなので、更新日時は進めない
          kind: kindBeforeFolderChange(doc),
        };
        try {
          await saveFile(noteId, nextDoc);
          docCacheRef.current.set(noteId, nextDoc);
          // 横に開いていれば、そちらが持つフォルダもそろえる（次の保存で元に戻されないように）
          applyLiveNoteContexts(noteId, nextDoc);
          // 開いているノートなら activeDoc も追従（エディタ復元元がずれないように）
          if (noteId === activeFileIdRef.current) {
            setActiveDoc(nextDoc);
          }
          // インデックスを差分更新して一覧に即反映
          if (noteIndexRef.current) {
            const updated = updateIndexEntry(noteIndexRef.current, noteId, nextDoc);
            noteIndexRef.current = updated;
            setNoteIndex(updated);
            queueSaveIndex(updated);
          }
        } catch (err) {
          console.error("フォルダの保存に失敗:", err);
          alert(tStatic("nav.contextSaveFailed"));
        }
      }),
    [loadDoc, setNoteIndex, queueSaveIndex]
  );

  // 保存済みのノートを、渡した関数で書き換えて同じ ID へ保存し直す（計画ノートの表を、あとから
  // 作った工程ノートへの @ リンクにする等）。updateNoteContexts と同じく createFile には落とさず、
  // 開いているノートなら activeDoc も追従させ、索引を差分更新する。同じノートへの呼び出しは直列。
  const patchSerialRef = useRef(createKeyedSerial());
  const patchNoteDocument = useCallback(
    (noteId: string, mutate: (doc: GraphiumDocument) => GraphiumDocument): Promise<boolean> =>
      patchSerialRef.current(noteId, async () => {
        const doc = await loadDoc(noteId);
        if (!doc) {
          console.warn("ノートの書き換え: ノートが読み込めませんでした:", noteId);
          return false;
        }
        // mutate がその場で書き換えても、前の内容が残るように先に写す
        const prev = structuredClone(doc);
        const nextDoc = mutate(doc);
        const write = () => saveFile(noteId, nextDoc);
        // 本文を変える書き込み（AI の修正案の反映など）は控えを取る。題だけ・置き場だけの書き換えは取らない
        if (JSON.stringify(prev.pages) === JSON.stringify(nextDoc.pages)) await write();
        else await writeWithCheckpoint({ provider: storage(), noteId, prev, next: nextDoc }, write);
        docCacheRef.current.set(noteId, nextDoc);
        if (noteId === activeFileIdRef.current) setActiveDoc(nextDoc);
        if (noteIndexRef.current) {
          const updated = updateIndexEntry(noteIndexRef.current, noteId, nextDoc);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        return true;
      }),
    [loadDoc, setNoteIndex, queueSaveIndex]
  );

  // 設定の「これまでのノートも A4 にする / A4 のノートをすべて標準に戻す」の対象の件数。
  // 読み込む前にノート索引から数える（ゴミ箱を除く・アーカイブを含む・自分のノートだけ）。
  const countBulkBodyWidthTargets = useCallback(
    (): number => bulkWidthCandidates(noteIndexRef.current?.notes ?? []).length,
    [],
  );

  // 自分のノートの本文の幅をまとめて A4 にする（または標準に戻す）。
  // エディタの保存経路（buildDocument・recordRevision）は通さず、provider の読み書きで幅の 2 項目だけを
  // 差し替えた doc を書く。modifiedAt・版の履歴・ほかの項目は変えない（runBulkBodyWidth）。
  // ノート索引は変えない: 索引の項目に本文の幅は無く、更新日時（modifiedAt）は doc 由来（v30）で変わらないため。
  // ファイルの更新時刻だけが進むので、次の起動・再読み込みで fileModifiedAt との比較により
  // 書き換えたノートの索引エントリが作り直される（modifiedAt はそのまま）。
  //
  // 開いているノートへの反映（これが無いと、次の自動保存が古い幅で書き戻して元に戻る）:
  // - 1 件ごとに、読む前にそのノートを開いているエディタ（メイン・サイドピーク）の未保存の編集を書き出させて
  //   待つ（flushPeekSaves）。書き込みで本文を古い内容に戻さないため
  // - 書いた後に applyLiveBodyWidth で、開いているエディタの ref・state・「最後に保存先にあった形」を
  //   新しい幅に合わせる（未保存にはしない）。メインは registerLivePeek の口（NoteEditorInner）、
  //   サイドピークは docRef を差し替える
  // - doc キャッシュと activeDoc（エディタを作り直すときの復元元）も新しい幅に合わせる
  const bulkChangeBodyWidth = useCallback(
    async (
      mode: BulkWidthMode,
      opts?: { signal?: AbortSignal; onProgress?: (progress: BulkWidthProgress) => void },
    ): Promise<BulkWidthResult> => {
      const ids = bulkWidthCandidates(noteIndexRef.current?.notes ?? []).map((n) => n.noteId);
      return runBulkBodyWidth(ids, mode, {
        // 保存されている JSON をそのまま読む（loadFile は migrateToLatest を通し、version の引き上げや
        // provLinks の補完まで一緒に保存してしまう）。幅の 2 項目以外は 1 つも変えないため
        loadFile: (id) => {
          const p = storage();
          return p.loadFileRaw ? p.loadFileRaw(id) : p.loadFile(id);
        },
        saveFile,
        beforeEach: async (noteId) => {
          await flushPeekSaves(noteId);
        },
        onChanged: (noteId, savedDoc) => {
          const cached = docCacheRef.current.get(noteId);
          if (cached) docCacheRef.current.set(noteId, copyBodyWidthFields(cached, savedDoc));
          if (noteId === activeFileIdRef.current) {
            setActiveDoc((prev) => (prev ? copyBodyWidthFields(prev, savedDoc) : prev));
          }
          applyLiveBodyWidth(noteId, bodyWidthOfDoc(savedDoc), savedDoc);
        },
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
    [],
  );

  // ノートファイルへの保存はコンポーネント側（SidePeek の doSave 等）で済ませた前提で、
  // その「保存済み doc」からインデックスエントリを丸ごと再構築し、doc キャッシュも最新化する。
  // saveFile は呼ばない（二重保存にならない）。
  //
  // 手動で noteContexts だけを差し替える方式ではなく updateIndexEntry（buildIndexEntry 経由）で
  // エントリ全体を作り直すのは、(a) noteContexts を含む全フィールドが正となる doc から確実に
  // 反映され、(b) 一覧復帰時に ensureIndex が走ってノートファイルから再構築しても内容が一致し、
  // 手動パッチと再構築が競合して「ノートには付いているが index には無い」不整合になるのを防ぐため。
  // 呼び出し側はノート保存の完了を await してからこれを呼ぶこと（保存前の古いファイルを
  // ensureIndex が読む競合を避ける）。
  const reindexNoteFromDoc = useCallback(
    (noteId: string, doc: GraphiumDocument | null | undefined) => {
      if (!doc) return;
      // doc キャッシュ（SidePeek 再オープン時の cachedDoc の源）を最新化。
      // キャッシュのキーは wiki:/skill: プレフィックス付きのフルキー（呼び出し時の形のまま）。
      docCacheRef.current.set(noteId, doc);
      // 開いているノート（一覧・グラフ表示中でエディタが非マウントの場合を含む）なら
      // activeDoc も追従させる。これが無いと、エディタ復帰時に stale な activeDoc から
      // マウントされ、次のオートセーブが外部保存の内容（チャット書き戻し等）を
      // ディスクから巻き戻す（updateNoteContexts と同じ追従ルール）。
      if (noteId === activeFileIdRef.current) {
        setActiveDoc(doc);
      }
      updateLoadedProcessIndexEntry(noteId, doc, doc.modifiedAt);
      // インデックス（一覧のタイトル・「文脈」列表示の源）をエントリ単位で作り直す。
      // インデックス側の noteId はプレフィックス無しの raw id。既存エントリがあるときだけ
      // 更新する（updateIndexEntry は不一致だと新規追加するため、インデックス管理外の id で
      // 幽霊エントリを作らない）。
      const rawId = noteId.replace(/^(wiki|skill):/, "");
      // 素材の usedIn（どのノートで使っているか）も、メインの保存と同じく同期する。
      // サイドピークの保存は syncUsedIn を通らないため、ピークで入れた画像や録音が、メインで
      // そのノートを保存するまで「使っていない素材」に見え、ノートのフォルダにも出なかった
      // （素材のフォルダは usedIn のノートから導く）。ノート（接頭辞なし）だけを対象にする
      if (rawId === noteId) void syncNoteAssetUsage(noteId, doc);
      if (noteIndexRef.current?.notes.some((n) => n.noteId === rawId)) {
        const updated = updateIndexEntry(noteIndexRef.current, rawId, doc);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }
    },
    [setNoteIndex, queueSaveIndex, updateLoadedProcessIndexEntry, syncNoteAssetUsage]
  );

  // ノート / Wiki のタイトル変更を、@メンションで参照している他ノートの本文ラベルへ
  // 伝播する。メンションのラベルは挿入時タイトルのスナップショット（青文字テキスト）
  // なので、リネーム時にここで書き換えないと古いラベルが残り続ける（クリック解決は
  // リンクレコード経由なので壊れないが、同一ブロック複数メンションの誤解決や、リンク
  // レコードの無い旧メンションのクリック不能につながる）。
  //
  // - renamedNoteId は wiki: プレフィックス付きでもよい（リンクレコード・インデックスの
  //   targetNoteId は raw id なので剥がして逆引きする）。wiki リネームは装飾付きラベル
  //   （@🤖 Summary/Concept: タイトル）のパターンも置換する
  // - skill: はインデックス非掲載で @メンション候補に出ない = 参照リンクが構造上
  //   存在しないため、何もしない（タイトル変更自体の cache/index 同期は
  //   reindexNoteFromDoc が担う）
  // - 参照元はインデックスの outgoingLinks 逆引きで特定（全ファイル走査はしない）。
  //   human ノートに加え wiki 本文（source === "ai"）内のメンションも書き換える
  //   （保存は saveWikiFile、doc キャッシュは wiki: プレフィックスキー）
  // - ゴミ箱のノートは触らない（アーカイブは復元があり得るので追従させる）
  // - skipNoteIds: 呼び出し側（handleSave・handlePeekSaved）が、すでに自分の手元の
  //   エディタで直接ラベルを更新する対象を明示的に外す（付随するサイドピーク・
  //   メインエディタ自身。旧来の専用配線）。ここで外れなかった参照元は、下の
  //   registerLivePeek の登録（メイン・サイドピーク、どこから開いたかを問わず全て）
  //   を見て、開いているエディタがあればそちらでラベルを直し、ファイルは直接書き換えない
  //   （直書きすると、そのエディタの次のオートセーブが旧内容で上書きし、伝播が巻き戻る）。
  //   開いているエディタが無い・見つからなかった場合は、書き込み中の保存を待ってから
  //   （同じファイルへの直書きとピーク自身の保存が順序保証なしで競合しないように）
  //   今までどおりファイルを書き換える。
  const propagateMentionRename = useCallback(
    async (
      renamedNoteId: string,
      oldTitle: string,
      newTitle: string,
      opts?: { skipNoteIds?: string[] },
    ): Promise<void> => {
      if (!oldTitle || !newTitle || oldTitle === newTitle) return;
      if (renamedNoteId.startsWith("skill:")) return;
      const isWikiRenamed = renamedNoteId.startsWith("wiki:");
      const rawRenamedId = renamedNoteId.replace(/^wiki:/, "");
      const index = noteIndexRef.current;
      if (!index) return;
      const skip = new Set(opts?.skipNoteIds ?? []);
      const referrers = index.notes.filter(
        (n) =>
          n.noteId !== rawRenamedId &&
          !skip.has(n.noteId) &&
          (n.source ?? "human") !== "skill" &&
          !n.deletedAt &&
          n.outgoingLinks?.some((l) => l.targetNoteId === rawRenamedId),
      );
      for (const ref of referrers) {
        try {
          const isWikiRef = ref.source === "ai";
          const cacheKey = isWikiRef ? `wiki:${ref.noteId}` : ref.noteId;
          // 開いているエディタ（メイン・サイドピーク、どこから開いたかは問わない）が
          // あれば、そのエディタの中でラベルを直させ、ファイルへは書き込まない
          // （通常のオートセーブ経路で永続化される）
          if (applyLiveMentionRename(cacheKey, rawRenamedId, oldTitle, newTitle, isWikiRenamed)) {
            continue;
          }
          // 開いているエディタが無い（または見つからなかった）: 書き込み中の保存が
          // あれば先に待ってから書く（他の書き込み経路と同じ作法。この関数内の
          // handleOpenFile/handleOpenWikiFile 等と同じく flushPeekSaves を先に呼ぶ）
          await flushPeekSaves(cacheKey);
          // loadDoc は loadFile 直結で wiki: プレフィックスを解釈しないため自前分岐
          let doc = docCacheRef.current.get(cacheKey) ?? null;
          if (!doc) {
            doc = isWikiRef
              ? ((await getActiveProvider().loadWikiFile?.(ref.noteId)) ?? null)
              : await loadFile(ref.noteId).catch(() => null);
            if (doc) docCacheRef.current.set(cacheKey, doc);
          }
          if (!doc) continue;
          const result = applyMentionRenameToDoc(
            doc,
            rawRenamedId,
            oldTitle,
            newTitle,
            (nid) => noteIndexRef.current?.notes.find((n) => n.noteId === nid)?.title,
            { includeWikiLabels: isWikiRenamed },
          );
          if (!result) continue;
          // 同じ id へ上書き保存（save-path 不変条件。createFile には決して落とさない）
          if (isWikiRef) {
            await getActiveProvider().saveWikiFile?.(ref.noteId, result.doc);
          } else {
            await saveFile(ref.noteId, result.doc);
          }
          docCacheRef.current.set(cacheKey, result.doc);
          // 参照元が「開いている扱い」のノート（一覧ビュー背後の activeFileId 等、
          // エディタ非マウント時のみ呼び出し側が skip しない）は activeDoc も追従させ、
          // エディタ復帰時に旧ラベルへ巻き戻らないようにする
          if (ref.noteId === activeFileIdRef.current) {
            setActiveDoc(result.doc);
          }
          if (noteIndexRef.current) {
            const updated = updateIndexEntry(noteIndexRef.current, ref.noteId, result.doc);
            noteIndexRef.current = updated;
            setNoteIndex(updated);
            queueSaveIndex(updated);
          }
        } catch (err) {
          console.error("メンションラベルの追従更新に失敗:", ref.noteId, err);
        }
      }
    },
    [setNoteIndex, queueSaveIndex],
  );

  // フォルダの改名・削除で、対象のノートを 1 件ずつ書き直す。1 件ごとに保存を待つので、その間に
  // ほかのノートや対象そのものがゴミ箱へ入る・作られる・直される。始めに取った索引の写しは
  // 持ち回さず、書けたノートを、その時点の索引に当てる（丸ごと戻すと途中の操作が巻き戻る）。
  const rewriteNoteFolders = useCallback(
    async (
      folder: string,
      edit: (contexts: string[]) => string[],
      failureLabel: string,
      onFailure?: () => void,
    ): Promise<number> => {
      if (!noteIndexRef.current) {
        onFailure?.();
        return 0;
      }
      const inIndex = (noteId: string): boolean =>
        !!noteIndexRef.current?.notes.some((n) => n.noteId === noteId);
      const targets = noteIndexRef.current.notes.filter((n) =>
        (n.noteContexts ?? []).some((c) => isFolderOrChild(c, folder)),
      );
      let changed = 0;
      for (const { noteId } of targets) {
        // 同じノートのフォルダの付け外しと順に通す（互いの結果を古い中身で消さない）
        await noteContextsSerialRef.current(noteId, async () => {
          // 横に開いているエディタの未保存を先に書き出してもらう
          await flushPeekSaves(noteId);
          // 待つ間に完全に消されたノートは、書き直して生き返らせない
          if (!inIndex(noteId)) return;
          const loaded = await loadDoc(noteId);
          if (!loaded) {
            onFailure?.();
            return;
          }
          // 読み込みを待つ間に保存された中身があれば、そちらを元にする
          const doc = docCacheRef.current.get(noteId) ?? loaded;
          const nextDoc: GraphiumDocument = {
            ...doc,
            noteContexts: normalizeNoteContexts(edit(doc.noteContexts ?? [])),
            // フォルダを動かしても種類（計画か）は変えない（旧ノートは動かす前の読み替えで確定させる）
            // 置き場を変えただけなので、更新日時は進めない
            kind: kindBeforeFolderChange(doc),
          };
          try {
            await saveFile(noteId, nextDoc);
            docCacheRef.current.set(noteId, nextDoc);
            applyLiveNoteContexts(noteId, nextDoc);
            if (noteId === activeFileIdRef.current) setActiveDoc(nextDoc);
            // ゴミ箱・アーカイブの印は updateIndexEntry が引き継ぐ
            if (noteIndexRef.current && inIndex(noteId)) {
              setNoteIndex(updateIndexEntry(noteIndexRef.current, noteId, nextDoc));
            }
            changed += 1;
          } catch (err) {
            console.error(failureLabel, noteId, err);
            onFailure?.();
          }
        });
      }
      // 索引の保存は終わりに 1 回
      if (changed > 0 && noteIndexRef.current) queueSaveIndex(noteIndexRef.current);
      return changed;
    },
    [loadDoc, setNoteIndex, queueSaveIndex]
  );

  // フォルダ（文脈ラベル）を全ノートから一括削除する。使用中の各ノートから外して保存し、
  // インデックス・doc キャッシュを更新する。どのノートも使わなくなるので候補一覧からも消える。
  // 削除した件数を返す（呼び出し側の確認ダイアログは別途 count を見て出す）。
  //
  // **子フォルダ（"親/子"）も一緒に外す。** 親を消したのに子タグが残ると、その子だけで
  // 親がツリーに生き返る。確認ダイアログに出す件数（親の totalCount）も子を含んでいるので、
  // 消える範囲と見せた件数をここで一致させる。
  const deleteNoteContextEverywhere = useCallback(
    async (value: string, onFailure?: () => void): Promise<number> => {
      if (!folderKey(value)) return 0;
      return rewriteNoteFolders(
        value,
        (contexts) => contexts.filter((c) => !isFolderOrChild(c, value)),
        "フォルダの一括削除に失敗:",
        onFailure,
      );
    },
    [rewriteNoteFolders]
  );

  /**
   * フォルダの名前を変える（= その値を持つ全ノートの noteContexts を差し替える）。
   * 親フォルダを変えたときは子（"親/子"）も追従させる — ツリー上は親の下にぶら下がって
   * 見えているので、親だけ変わって子が取り残されると別のフォルダに割れてしまう。
   * 変更した件数を返す。
   */
  const renameNoteContextEverywhere = useCallback(
    async (from: string, to: string, onFailure?: () => void): Promise<number> => {
      if (!folderKey(from) || !folderKey(to)) return 0;
      return rewriteNoteFolders(
        from,
        // 子は親部分だけ差し替え、子の表記はそのまま保つ
        (contexts) => contexts.map((c) => (isFolderOrChild(c, from) ? rebaseFolderPath(c, from, to) : c)),
        "フォルダ名の変更に失敗:",
        onFailure,
      );
    },
    [rewriteNoteFolders]
  );

  // 素材アップロード（メディアインデックス登録 + fileId / entry も返す）
  //
  // 「素材ライブラリ」経由の取り込み（Word/Excel 等のドキュメント、PDF、画像）で
  // 後段に親 fileId を渡したいときに使う。handleUploadMedia は本関数のラッパー。
  //
  // 同じ中身の素材が既にあれば、アップロードせずにそれを使い回す。素材は
  // 「一つの実体を複数のノートから使う」もの（利用ノートは usedIn が持つ）なので、
  // 同じバイト列を二つ持っても OCR・注釈・利用ノートが分かれるだけで得が無い。
  //
  // 同じ中身が同時に来ることもある（1 回のドロップをエディタと投入口の両方が受け取った等）。
  // インデックスに載るのはアップロードが終わってからなので、照合だけでは両方が
  // 「重複なし」と判定して 2 件になる。登録中の中身は inFlightAssetUploadsRef に
  // 置き、後から来た方はその登録（インデックス反映まで）を待ってから照合する。
  const inFlightAssetUploadsRef = useRef(new Map<string, Promise<unknown>>());
  const handleUploadAsset = useCallback(
    async (
      file: File,
      options?: {
        derivedFromAssets?: string[];
        /**
         * 新しい版として足すときの、元の版。あとから書き込むと、それまでのあいだ（途中で終わればそのまま）
         * 元の版の「参照しない」が効かない素材になるので、登録と同時につなぐ
         */
        revisionOf?: string;
        /** Graphium が写真を綴じて作った PDF */
        booklet?: { pages: number };
        capture?: import("../features/mobile-capture/inbox/types").CaptureMeta;
        /** 取り込みの実行からだけ true。まとめ書き中、索引のディスクへの書き込みを遅らせてよい */
        deferIndexWrite?: boolean;
      },
    ): Promise<{ url: string; fileId: string; entry: MediaIndexEntry; duplicate: boolean }> => {
      // 判定はアップロードの前に済ませる。後でやると実体だけ増える。
      const contentHash = await computeAssetContentHash(file);
      // 同じ中身の登録が進行中なら終わるまで待つ（成否は問わない。失敗していれば
      // 下の照合で見つからず、こちらが登録し直す）。待ち明けから照合・登録開始までは
      // await を挟まないので、待っていたものが複数あっても登録するのは 1 本だけになる
      let pending = contentHash ? inFlightAssetUploadsRef.current.get(contentHash) : undefined;
      while (pending) {
        await pending.catch(() => {});
        pending = inFlightAssetUploadsRef.current.get(contentHash!);
      }
      const duplicate = findSameAsset(mediaIndexRef.current, contentHash);
      if (duplicate) {
        // 派生元だけは足す。同じ画像が 2 つの PDF から抽出された場合に、
        // 後から来た方の出どころを捨てないため。
        const addedParents = (options?.derivedFromAssets ?? []).filter(
          (id) => id !== duplicate.fileId && !duplicate.derivedFromAssets?.includes(id),
        );
        let entry = duplicate;
        if (addedParents.length > 0) {
          entry = {
            ...duplicate,
            derivedFromAssets: [...(duplicate.derivedFromAssets ?? []), ...addedParents],
          };
          const current = mediaIndexRef.current ?? createEmptyIndex();
          const updated: MediaIndex = {
            ...current,
            updatedAt: new Date().toISOString(),
            media: current.media.map((m) => (m.fileId === entry.fileId ? entry : m)),
          };
          mediaIndexRef.current = updated;
          setMediaIndex(updated);
          saveMediaIndex(updated, { deferrable: options?.deferIndexWrite }).catch((err) =>
            console.warn("メディアインデックス保存失敗:", err),
          );
        }
        // capture（受信箱から来た来歴）は上書きしない。最初に取り込んだ出どころを残す。
        registerPendingOcrFile(entry.url, file);
        return { url: entry.url, fileId: entry.fileId, entry, duplicate: true };
      }

      // アップロードからインデックス反映までを 1 つの登録として持つ（待つ側はここまで待つ）
      const register = (async () => {
        const result = await uploadMediaFileWithMeta(file);
        const mediaType = mimeToMediaType(result.mimeType, result.name);
        // ドキュメントはページ数を数えて持たせる（一覧の並び替え用）。数えられなくても登録は止めない
        let pageCount: number | undefined;
        if (canCountPages({ type: mediaType, mimeType: result.mimeType }) && file.size <= MAX_HASH_BYTES) {
          try {
            pageCount = await countDocumentPages(new Uint8Array(await file.arrayBuffer()), {
              type: mediaType,
              mimeType: result.mimeType,
            });
          } catch {
            pageCount = undefined;
          }
        }
        // PDF はファイル内の DOI・著者を読んで出どころ情報にする。読めなくても登録は止めない
        let sourceInfo: SourceInfo | undefined;
        // 読み終えた印。何も無かった PDF を、起動後の後追い付与で読み直さないため
        let sourceInfoScanned = false;
        if (documentKindOf({ type: mediaType, mimeType: result.mimeType }) === "pdf" && file.size <= MAX_HASH_BYTES) {
          try {
            sourceInfo = await extractPdfSourceInfo(new Uint8Array(await file.arrayBuffer()));
            sourceInfoScanned = true;
          } catch {
            sourceInfo = undefined;
          }
        }
        // 資料の日付: 文書の中に記録された作成日（Word・PowerPoint・Excel・PDF）。最終保存日や
        // ファイルの更新日は開いて保存し直すと変わるので使わない。読めなければ付けない（人が付ける）
        let sourceDate: string | null = null;
        let sourceDateScanned = false;
        if (embeddedDateKind(result.name, result.mimeType) && file.size <= MAX_HASH_BYTES) {
          try {
            sourceDate = await readMaterialCreatedDate(new Uint8Array(await file.arrayBuffer()), {
              name: result.name,
              mimeType: result.mimeType,
            });
            sourceDateScanned = true;
          } catch {
            sourceDate = null;
          }
        }
        const entry: MediaIndexEntry = {
          fileId: result.fileId,
          name: result.name,
          type: mediaType,
          mimeType: result.mimeType,
          url: result.url,
          thumbnailUrl: result.url.replace("=s0", "=s200"),
          uploadedAt: new Date().toISOString(),
          usedIn: [],
          ...(contentHash ? { contentHash } : {}),
          ...(pageCount !== undefined ? { pageCount } : {}),
          ...(sourceInfo ? { sourceInfo } : {}),
          ...(sourceInfoScanned ? { sourceInfoScanned: true } : {}),
          ...(sourceDate ? { sourceDate, sourceDateFrom: "embedded" as const } : {}),
          ...(sourceDateScanned ? { sourceDateScanned: true } : {}),
          ...(options?.derivedFromAssets && options.derivedFromAssets.length > 0
            ? { derivedFromAssets: options.derivedFromAssets }
            : {}),
          ...(options?.revisionOf ? { revisionOf: options.revisionOf } : {}),
          // 大きい PDF ではページを数えないので、綴じたときの数を使う
          ...(options?.booklet ? { booklet: options.booklet, pageCount: options.booklet.pages } : {}),
          ...(options?.capture ? { capture: options.capture } : {}),
          // 送信時に指定されたフォルダをそのまま素材に付ける。モバイルで「いまは材料X」と
          // 決めておけば、取り込んだ時点で片付いている状態になる。
          ...(options?.capture?.folder
            ? { noteContexts: normalizeNoteContexts([options.capture.folder]) }
            : {}),
        };
        const current = mediaIndexRef.current ?? createEmptyIndex();
        const updated = addMediaEntry(current, entry);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated, { deferrable: options?.deferIndexWrite }).catch((err) =>
          console.warn("メディアインデックス保存失敗:", err),
        );
        // 貼付直後の自動 OCR がプロバイダから読み戻さずに済むよう File 実体を預ける
        registerPendingOcrFile(result.url, file);
        // 返すのは一覧に足した項目（名前は 1 行にそろえてある）
        const added = updated.media[updated.media.length - 1];
        return { url: result.url, fileId: result.fileId, entry: added, duplicate: false };
      })();
      if (contentHash) {
        const inFlight = inFlightAssetUploadsRef.current;
        inFlight.set(contentHash, register);
        void register
          .catch(() => {})
          .then(() => {
            if (inFlight.get(contentHash) === register) inFlight.delete(contentHash);
          });
      }
      return register;
    },
    [],
  );

  // メディアアップロード（インデックス自動登録付き）
  //
  // `options.derivedFromAssets` を渡すと、登録時に派生関係を MediaIndex に記録する。
  // 例: PDF から抽出した画像をアップロードするとき、元 PDF の fileId を渡せば
  // 画像モーダルから元 PDF を辿り、PDF モーダルから派生画像を辿れるようになる。
  const handleUploadMedia = useCallback(
    async (file: File, options?: { derivedFromAssets?: string[] }): Promise<string> => {
      const { url } = await handleUploadAsset(file, options);
      return url;
    },
    [handleUploadAsset],
  );

  // メディアリネーム（モーダルから呼ぶ）
  // Drive ファイル名・メディアインデックス・参照ノートのブロック props.name を一括更新
  /**
   * メディアの sharedRef を更新する（Phase 2b-media）。
   * shared への書き込み自体は呼び出し側（モーダル）で済ませており、ここでは
   * media index に sharedRef を埋め込んで永続化するだけ。
   */
  const handleUpdateMediaSharedRef = useCallback(async (
    entry: MediaIndexEntry,
    sharedRef: import("../features/asset-browser/media-index").MediaSharedRef,
  ) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated: MediaIndex = {
      ...current,
      updatedAt: new Date().toISOString(),
      media: current.media.map((m) =>
        m.fileId === entry.fileId ? { ...m, sharedRef } : m,
      ),
    };
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  /**
   * 素材のフォルダ（noteContexts）を差し替えて永続化する。ノート側の
   * updateNoteContexts に相当し、同じフォルダ体系を共有する。
   * mediaIndex は再構築されても既存エントリを土台にするので、ここで書いた値は残る。
   */
  const updateMediaContexts = useCallback(async (fileId: string, contexts: string[], options?: { deferIndexWrite?: boolean }) => {
    const current = mediaIndexRef.current;
    if (!current) return;
    const updated = setMediaEntryContexts(current, fileId, contexts);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    try {
      await saveMediaIndex(updated, { deferrable: options?.deferIndexWrite });
    } catch (err) {
      console.warn("素材のフォルダ保存に失敗:", err);
    }
  }, []);
  /**
   * 素材のフォルダを、それぞれの最新の値から付け外しする（詳細の「＋ フォルダ」・
   * 一覧の行・一括のピッカーから呼ぶ）。値でなく編集を受け取るのは、ピッカーで続けて
   * 操作したときに描画時点の古い値で直前の変更を上書きしないため。
   * 複数件でも書き込みは 1 回にまとめる。
   */
  const editMediaContexts = useCallback(
    async (fileIds: readonly string[], edit: MediaContextsEdit) => {
      const current = mediaIndexRef.current;
      if (!current) return;
      const { index: updated, changed } = editMediaEntriesContexts(current, fileIds, edit);
      if (changed === 0) return;
      mediaIndexRef.current = updated;
      setMediaIndex(updated);
      try {
        await saveMediaIndex(updated);
      } catch (err) {
        console.warn("素材のフォルダ保存に失敗:", err);
      }
    },
    [],
  );
  /**
   * フォルダの改名 / 削除を素材にも波及させる（`to` が null なら取り除く）。
   * ノート由来の導出フォルダはノート側が直れば自然に追従するので、ここで直すのは
   * 素材が自前で持っている分（手で入れたフォルダ）。
   */
  const remapMediaContextsEverywhere = useCallback(
    async (from: string, to: string | null, onFailure?: () => void): Promise<number> => {
      const current = mediaIndexRef.current;
      // 読めていない索引の素材は移せたと言えない
      if (mediaIndexReadFailed) onFailure?.();
      if (!current) {
        onFailure?.();
        return 0;
      }
      const { index: updated, changed } = remapMediaContexts(current, from, to);
      if (changed === 0) return 0;
      mediaIndexRef.current = updated;
      setMediaIndex(updated);
      try {
        await saveMediaIndex(updated);
      } catch (err) {
        console.error("素材のフォルダ一括更新の保存に失敗:", err);
        onFailure?.();
      }
      return changed;
    },
    [mediaIndexReadFailed],
  );
  const handleRenameMedia = useCallback(async (entry: MediaIndexEntry, newName: string) => {
    // URL ブックマークと AI との会話は実体のファイルがないのでインデックスのみ更新
    if (!isFilelessMediaEntry(entry)) {
      await renameMediaFile(entry.fileId, newName);
    }
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = renameMediaEntry(current, entry.fileId, newName);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));

    // 参照ノートのブロック props.name を一括更新
    const noteIds = new Set(entry.usedIn.map((u) => u.noteId));
    const activeId = activeFileIdRef.current;

    // 現在開いているノートはキャッシュから即座に更新（楽観的更新）
    if (activeId && noteIds.has(activeId)) {
      const cached = docCacheRef.current.get(activeId);
      if (cached) {
        let changed = false;
        for (const page of cached.pages) {
          changed = updateBlockNameByUrl(page.blocks, entry.url, newName) || changed;
        }
        if (changed) {
          setActiveDoc({ ...cached });
          setEditorKey((k) => k + 1);
          saveFile(activeId, cached).catch((err) => console.warn(`ブロック名保存失敗 (activeNote):`, err));
        }
      }
    }

    // 他のノートはバックグラウンドで更新
    for (const noteId of noteIds) {
      if (noteId === activeId) continue;
      try {
        const doc = await loadFile(noteId);
        let changed = false;
        for (const page of doc.pages) {
          changed = updateBlockNameByUrl(page.blocks, entry.url, newName) || changed;
        }
        if (changed) {
          await saveFile(noteId, doc);
          docCacheRef.current.set(noteId, doc);
        }
      } catch (err) {
        console.warn(`ブロック名更新失敗 (noteId=${noteId}):`, err);
      }
    }
  }, []);

  // ── ステップの続きを別のノートへ（提案・試作） ──

  // 元のノートを行に持つ計画ノートへ、新しいノートの行を足す（外すときは newTitle を渡さない）。
  // 計画から系譜で辿れるようにするため。失敗しても、ノートを作る・分ける処理は止めない
  const syncPlanRows = useCallback(
    async (sourceNoteId: string, newNoteId: string, newTitle: string | null): Promise<void> => {
      const index = noteIndexRef.current;
      if (!index) return;
      // 足すときは元のノートを指す計画、外すときは新しいノートを指す計画
      const plans = findIncomingReferences(index, newTitle === null ? newNoteId : sourceNoteId).filter(
        (entry) => isPlanNote(entry) && !entry.archivedAt,
      );
      for (const entry of plans) {
        try {
          // 主の画面で開いている計画は、そのエディタの表へ直接足す（ファイルへ書くと、次の保存で消える）
          if (getPlanRowApplier(entry.noteId)?.(sourceNoteId, newNoteId, newTitle)) continue;
          // 横で開いている計画は、未保存を書き出させてから書き、表示を差し替える
          await flushPeekSaves(entry.noteId);
          const plan = await loadFile(entry.noteId);
          if (isNewerDocumentVersion(plan)) continue;
          const changed =
            newTitle === null
              ? removePlanRowsOf(plan, newNoteId)
              : addPlanRowBelow(plan, sourceNoteId, newNoteId, newTitle);
          if (!changed) continue;
          let next: GraphiumDocument = { ...changed, modifiedAt: new Date().toISOString() };
          next = await recordRevision(next, plan.pages[0], "derive_source", { force: true });
          await writeNoteDoc(entry.noteId, next, { activate: false, background: true });
          applyLiveExternalDocDetailed(entry.noteId, next);
        } catch (err) {
          console.warn(`計画ノートの行を更新できませんでした (noteId=${entry.noteId}):`, err);
        }
      }
    },
    [writeNoteDoc],
  );

  // ステップの続きを書く新しいノートを作って id を返す。開かない・元のノートは書き換えない
  // （元のノートの noteLinks は、呼び出し側が足す）。page を渡すと、その中身で始める
  const handleCreateContinuationNote = useCallback(
    async (args: {
      sourceNoteId: string;
      sourceBlockId: string;
      title: string;
      bodyWidth?: BodyWidth;
      page?: Partial<GraphiumPage>;
      noteLinks?: NoteLink[];
      /** フォルダ。渡さなければ、一覧にある元のノートのフォルダ */
      noteContexts?: string[];
      /** 計画ノートの行を、呼び出し側があとで足す（分けるとき。元のノートを書き直してから足す） */
      skipPlanSync?: boolean;
    }): Promise<string | null> => {
      let createdId: string | null = null;
      try {
        // 続きは元のノートと同じフォルダに置き、「AI の扱い」の印も引き継ぐ。
        // 引き継がないと、「参照しない」のノートを分けた途端に、移した本文が AI に渡りうる。
        // 印を読めないときは作らない（空として進めない）
        const trust = ownGet((await ensureTrustFile()).notes, args.sourceNoteId) ?? null;
        const folders = normalizeNoteContexts(
          args.noteContexts ??
            noteIndexRef.current?.notes.find((n) => n.noteId === args.sourceNoteId)?.noteContexts ??
            [],
        );
        const now = new Date().toISOString();
        let newDoc: GraphiumDocument = stampDocumentVersion({
          version: BASE_DOCUMENT_VERSION,
          title: args.title,
          ...(folders && folders.length > 0 ? { noteContexts: folders } : {}),
          // 本文の幅は元のノートに従う
          ...definedBodyWidthFields(args.bodyWidth),
          pages: [
            { blocks: [], labels: {}, provLinks: [], knowledgeLinks: [], ...args.page, id: "main", title: args.title },
          ],
          noteLinks: args.noteLinks && args.noteLinks.length > 0 ? args.noteLinks : undefined,
          derivedFromNoteId: args.sourceNoteId,
          derivedFromBlockId: args.sourceBlockId,
          createdAt: now,
          modifiedAt: now,
        });
        newDoc = await recordRevision(newDoc, null, "human_derivation", { sources: [args.sourceNoteId] });
        newDoc = normalizeTableRowIdentities(newDoc);
        const newFileId = await createFile(newDoc.title, newDoc);
        createdId = newFileId;
        // 一覧に載せる（AI から見えるようになる）前に印を付ける
        if (trust) await setNotesTrust([newFileId], trust);
        createdId = null;
        freshNoteIdsRef.current.add(newFileId);
        docCacheRef.current.set(newFileId, newDoc);
        setFiles((prev) => [
          { id: newFileId, name: `${args.title}.graphium.json`, modifiedTime: now, createdTime: now },
          ...prev,
        ]);
        if (noteIndexRef.current) {
          const updated = updateIndexEntry(noteIndexRef.current, newFileId, newDoc);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        // 移した画像・録音が「使っていない素材」に見えて消されないよう、使っているノートを足しておく
        if (args.page && mediaIndexRef.current) {
          try {
            const latest = (await readMediaIndex()) ?? mediaIndexRef.current;
            const usage = collectAssetUsage(newFileId, newDoc);
            const updated = syncUsedIn(latest, newFileId, newDoc.title, usage.mediaMap, usage.docRefIds);
            mediaIndexRef.current = updated;
            setMediaIndex(updated);
            await saveMediaIndex(updated);
          } catch (err) {
            console.warn("メディアインデックス保存失敗:", err);
          }
        }
        // 元のステップの「続きのノート」は工程の索引から読むので、すぐ載せる
        updateLoadedProcessIndexEntry(newFileId, newDoc, now);
        if (!args.skipPlanSync) await syncPlanRows(args.sourceNoteId, newFileId, args.title);
        return newFileId;
      } catch (err) {
        console.error("続きのノートの作成に失敗:", err);
        // 印を付けられなかった。印の無いまま残さない
        if (createdId) await deleteFile(createdId).catch(() => {});
        return null;
      }
    },
    [updateLoadedProcessIndexEntry, syncPlanRows],
  );

  // ブロックから新しいノートを作る（⠿「ここから新しいノートを作る」）。開くのは呼び出し側（横に開く）。
  // 元のノートに線を書けなかったときは、link の無い結果を返す（ノートはもう作ってある）
  const handleDeriveNote = useCallback(
    async (
      derivedTitle: string,
      sourceBlockId: string,
      sourceBodyWidth?: BodyWidth,
      from?: DeriveSource,
    ): Promise<DerivedLink | null> => {
      setDeriving(true);
      try {
        // 元の id は、始めに決めて最後まで使う（保存を待つあいだに別のノートへ移りうる）
        let sourceId = activeFileIdRef.current;
        if (from) {
          // まず元を書き切る。まだ保存していない新しいノートには id が無く、線を張れない
          sourceId = await settleDeriveSource(from, tStatic("editor.deriveFailed"));
          if (!sourceId) return null;
        }
        // ナレッジ・スキルのページはノートの保存先に無く、元への線を張れない（入口も出していない）
        if (sourceId?.startsWith("wiki:") || sourceId?.startsWith("skill:")) return null;
        // 元を読めないときは、作る前にやめる（作ってからだと、つながらないノートが残る）。
        // 書けることは、直前の元の保存（from.save）で確かめてある。
        // 新しい版のアプリが保存した元からも派生しない（元へ派生の印を書けず、孤児のノートが残るため）
        if (!sourceId) return null;
        const source = await loadFile(sourceId);
        if (isNewerDocumentVersion(source)) {
          alert(tStatic("noteVersionGate.notChanged"));
          return null;
        }
        const title = `↳ ${derivedTitle}`;
        // フォルダ・「AI の扱い」の印・一覧への載せ方は、続きのノートと同じ
        const newFileId = await handleCreateContinuationNote({
          sourceNoteId: sourceId,
          sourceBlockId,
          title,
          bodyWidth: sourceBodyWidth,
          noteContexts: source.noteContexts ?? [],
          // 計画の表に行を足すのは、ステップの続きだけ
          skipPlanSync: true,
        });
        if (!newFileId) {
          alert(tStatic("editor.deriveFailed"));
          return null;
        }

        // 元ノートに noteLinks を追加して保存（Drive から最新を読み直して provenance を引き継ぐ）
        const link: NoteLink = { targetNoteId: newFileId, sourceBlockId, type: "derived_from" };
        let updatedSource: GraphiumDocument | null = null;
        try {
          const latestDoc = await loadFile(sourceId);
          const noteLinks = [...(latestDoc.noteLinks ?? []), link];
          let updatedDoc: GraphiumDocument = { ...latestDoc, noteLinks, modifiedAt: new Date().toISOString() };
          // ドキュメント来歴: 派生元として記録
          updatedDoc = await recordRevision(updatedDoc, latestDoc.pages[0], "derive_source", { force: true });
          await saveFile(sourceId, updatedDoc);
          // キャッシュも更新（次回 handleOpenFile でキャッシュから読む際に最新を返すため）
          docCacheRef.current.set(sourceId, updatedDoc);
          // 別のノートへ移っていたら、開いているノートは差し替えない
          if (activeFileIdRef.current === sourceId) setActiveDoc(updatedDoc);
          updatedSource = updatedDoc;
        } catch (err) {
          // ノートはもう作ってある。つながらなかったことを伝える
          console.error("派生元への線を書けませんでした:", err);
          alert(tStatic("editor.deriveUnlinked"));
        }

        if (updatedSource && noteIndexRef.current) {
          const updated = updateIndexEntry(noteIndexRef.current, sourceId, updatedSource);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        return {
          newId: newFileId,
          title,
          ...(updatedSource ? { source: { link, documentProvenance: updatedSource.documentProvenance } } : {}),
        };
      } catch (err) {
        console.error("派生ノートの作成に失敗:", err);
        alert(tStatic("editor.deriveFailed"));
        return null;
      } finally {
        setDeriving(false);
      }
    },
    [handleCreateContinuationNote, settleDeriveSource]
  );

  // 作ったばかりの続きのノートを取り消す。計画の行を外し、ゴミ箱へ送る。
  // 何か書いてあったら、消してしまうので取り消さない
  const handleUndoNewNote = useCallback<UndoNewNote>(
    async ({ newId, title }) => {
      const saver = getMainNoteSaver(newId);
      if (saver && !(await saver())) throw new Error("未保存の編集を保存できませんでした");
      const peek = flushPeekSaves(newId);
      if (peek && !(await peek).saved) throw new Error("横で開いているノートを保存できませんでした");
      const doc = await loadFile(newId);
      if (doc.title !== title || !isBlankDocument(doc.pages[0]?.blocks ?? [])) return "edited";
      // ゴミ箱へ送る前に外す（送ったあとは計画から辿れない）
      await syncPlanRows("", newId, null);
      if (!(await handleDeleteMany([newId]))) throw new Error("ゴミ箱へ送れませんでした");
      return "done";
    },
    [handleDeleteMany, syncPlanRows],
  );

  // 分けて作ったノートの、作った時点の中身（「元に戻す」の前に、書き足しが無いかを比べる）
  const splitMovedRef = useRef(new Map<string, GraphiumDocument | null>());

  // ステップの境目でノートを分ける。切り口から下を新しいノートへ移し、元のノートを書き直す。
  // 呼び出し側（エディタ）が、未保存の書き切りと、古いエディタの書き込み止めを済ませてから呼ぶ。
  // before は「元に戻す」で書き戻す、分ける前の文書
  const handleSplitNote = useCallback(
    async (
      fileId: string,
      splitBlockId: string,
      opts: {
        fallbackTitle: string;
        /** 受け取りの表を新しく作るときの、名前の列の見出し */
        nameHeader?: string;
        bodyWidth?: BodyWidth;
        /** 外れる線・止まる計算があるときに、進めてよいかを聞く */
        confirm: (plan: Extract<SplitPlan, { ok: true }>) => Promise<boolean>;
        /** 移した先を作り終え、元のノートを書き直す直前に呼ぶ */
        onCreated?: (newId: string) => void;
      },
    ): Promise<
      | { status: "done"; newId: string; title: string; before: GraphiumDocument; kept: GraphiumDocument }
      | { status: "refused"; reason: SplitRefusal | "newer" | "others-receive" | "others-continue" }
      | { status: "cancelled" }
      | { status: "failed" }
    > => {
      const before = await loadFile(fileId);
      if (isNewerDocumentVersion(before)) return { status: "refused", reason: "newer" };
      let counter = 0;
      const plan = planNoteSplit(before, fileId, splitBlockId, () => `link-${Date.now()}-split-${counter++}`, {
        nameHeader: opts.nameHeader,
      });
      if (!plan.ok) return { status: "refused", reason: plan.reason };
      // ほかのノートが、移る側のステップから受け取っているときは分けない
      // （相手のノートの線を付け替える処理は、まだ無い）
      const movedIds = collectBlockIds(plan.movedPage.blocks);
      // 索引がまだ載っていなければ、保存先から読む（読まずに進めると、相手の線が切れる）
      const processIndex = processIndexRef.current ?? (await readProcessIndex());
      const othersReceive = (processIndex?.processes ?? []).some(
        (process) =>
          process.noteId !== fileId &&
          (process.crossNoteLinks ?? []).some(
            (link) => link.targetNoteId === fileId && movedIds.has(link.targetBlockId),
          ),
      );
      if (othersReceive) return { status: "refused", reason: "others-receive" };
      // 移る側のステップの続きとして作ったノートがあるときも分けない。そのノートの派生元は
      // このノートのままなので、分けると「続き」の線が移した先の次の保存で外れてしまう
      const continued = plan.movedNoteLinks.some((link) => {
        const entry = noteIndexRef.current?.notes.find((n) => n.noteId === link.targetNoteId);
        return !!entry && entry.derivedFromNoteId === fileId && !entry.deletedAt;
      });
      if (continued) return { status: "refused", reason: "others-continue" };
      if (!(await opts.confirm(plan))) return { status: "cancelled" };

      const title = `↳ ${plan.cutTitle || opts.fallbackTitle}`;
      // 先に移した先を作って保存する。元のノートから外すのは、そのあと
      const newId = await handleCreateContinuationNote({
        sourceNoteId: fileId,
        sourceBlockId: plan.fromStepId,
        title,
        bodyWidth: opts.bodyWidth,
        page: plan.movedPage,
        noteLinks: plan.movedNoteLinks,
        noteContexts: before.noteContexts ?? [],
        skipPlanSync: true,
      });
      if (!newId) return { status: "failed" };
      splitMovedRef.current.set(newId, docCacheRef.current.get(newId) ?? null);
      opts.onCreated?.(newId);
      let kept: GraphiumDocument | null = null;
      try {
        kept = {
          ...plan.kept,
          noteLinks: [
            ...(plan.kept.noteLinks ?? []),
            { targetNoteId: newId, sourceBlockId: plan.fromStepId, type: "derived_from" },
          ],
          modifiedAt: new Date().toISOString(),
        };
        kept = await recordRevision(kept, before.pages[0], "derive_source", { force: true });
        await handleApplyRestoredNote(fileId, kept);
        // 保存のときに整えた中身（表の行の id など）を控える。「元に戻す」の比べ先にするため
        kept = docCacheRef.current.get(fileId) ?? kept;
      } catch (err) {
        // 元のノートを書けなかった。同じ中身が 2 か所に残らないように、移した先をゴミ箱へ送る
        console.error("ノートを分けられませんでした:", err);
        // 書いたあとの索引の更新などで失敗したときは、分け終わっている。ここで移した先を
        // ゴミ箱へ送ると中身がどちらにも残らないので、保存先を見て決める（読めなければ送らない）
        const saved = await loadFile(fileId).catch(() => null);
        if (!kept || (saved && sameBlocks(saved, before))) {
          await handleDeleteMany([newId]);
          return { status: "failed" };
        }
        if (activeFileIdRef.current === fileId) setEditorKey((k) => k + 1);
      }
      // 同じノートを横でも開いていたら、書き直した中身に差し替える
      applyLiveExternalDocDetailed(fileId, kept);
      // 計画ノートの行は、元のノートを書き直してから足す（計画が主の画面で開いていても、
      // 横のノートは書き直したあとの中身で読み直せる）
      await syncPlanRows(fileId, newId, title);
      return { status: "done", newId, title, before, kept };
    },
    [handleCreateContinuationNote, handleApplyRestoredNote, handleDeleteMany, syncPlanRows],
  );

  // 分けたノートを元に戻す。分ける前の文書を書き戻し、移した先をゴミ箱へ送る。
  // 元のノートか移した先に書き足していたら、消してしまうので戻さない
  const handleUndoSplitNote = useCallback<UndoSplit>(
    async (fileId, { before, kept, newId }) => {
      for (const id of [fileId, newId]) {
        const saver = getMainNoteSaver(id);
        if (saver && !(await saver())) throw new Error("未保存の編集を保存できませんでした");
        const peek = flushPeekSaves(id);
        if (peek && !(await peek).saved) throw new Error("横で開いているノートを保存できませんでした");
      }
      const moved = splitMovedRef.current.get(newId);
      if (!sameBlocks(await loadFile(fileId), kept) || (moved && !sameBlocks(await loadFile(newId), moved))) {
        return "edited";
      }
      const restored = { ...before, modifiedAt: new Date().toISOString() };
      await handleApplyRestoredNote(fileId, restored);
      applyLiveExternalDocDetailed(fileId, restored);
      // 計画ノートに足した行も外す（ゴミ箱へ送る前に。送ったあとは計画から辿れない）
      await syncPlanRows(fileId, newId, null);
      await handleDeleteMany([newId]);
      splitMovedRef.current.delete(newId);
      return "done";
    },
    [handleApplyRestoredNote, handleDeleteMany, syncPlanRows],
  );

  // 素材の削除（ギャラリーから呼ぶ）= ゴミ箱に移す。実体は消さない。
  // 保存に失敗したら戻して例外を投げる（画面が「削除できませんでした」を出す）
  const handleTrashMedia = useCallback(async (entry: MediaIndexEntry) => {
    await trashMediaAndSave(
      mediaIndexRef.current ?? createEmptyIndex(),
      entry.fileId,
      (next) => {
        mediaIndexRef.current = next;
        setMediaIndex(next);
      },
      () => mediaIndexRef.current,
    );
  }, []);

  // ゴミ箱の素材を戻す
  const handleRestoreMediaFromTrash = useCallback((entry: MediaIndexEntry) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = restoreTrashedMediaEntry(current, entry.fileId);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  // ゴミ箱の素材をまとめて戻す（索引の保存は 1 回）
  const handleRestoreManyMediaFromTrash = useCallback((entries: MediaIndexEntry[]) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = entries.reduce((index, entry) => restoreTrashedMediaEntry(index, entry.fileId), current);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  // 素材の完全削除（ゴミ箱の「完全に削除」と、再抽出の後始末だけが呼ぶ）
  const handleDeleteMedia = useCallback(async (entry: MediaIndexEntry) => {
    // URL ブックマークは Drive 上にファイルがないので削除 API を呼ばない
    if (entry.type === "conversation") {
      // AI との会話の実体は、本文テキスト（media-text チャネル）だけ。本文を残すと、
      // 一覧から消したのに本人の発言がディスクに残る。
      // 一覧は同期・共有されうるので、会話の素材 id の形をしたものだけを消す
      // （本文テキストの置き場には、ほかの素材の原文や下見も同じ鍵空間で入っている）
      if (parseConversationFileId(entry.fileId)) {
        try {
          await getActiveProvider().deleteMediaText?.(entry.fileId);
        } catch (err) {
          console.warn("会話の本文の削除に失敗:", err);
        }
      }
    } else if (entry.type !== "url") {
      await deleteMediaFile(entry.fileId);
      // データ素材は保存した下見（列名・線の形）も道連れにする。失敗は無視される
      if (entry.type === "data") void deleteSavedPreview(entry.fileId);
    } else {
      // ただしプレビュー画像のキャッシュ（media-text チャネル）は道連れにする。
      // 消し損ねても実害は数十 KB の孤児ファイルなので、失敗は無視する
      const key = previewImageKey(entry.fileId);
      if (key) {
        try {
          await getActiveProvider().deleteMediaText?.(key);
        } catch {
          /* best-effort */
        }
      }
    }
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = removeMediaEntry(current, entry.fileId);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
    // 綴じた PDF は、文字にしたページも残さない。索引から外したあとに消す（読んでいる途中の返事が書き戻さない）
    if (entry.booklet) {
      cancelAiReads(entry.fileId);
      await deletePageTexts(entry.fileId).catch((err) => console.warn("ページの文字の削除に失敗:", err));
    }
  }, []);

  // メディアをアーカイブ（一覧・ピッカーから隠すが、バイナリと既存ノート・版の中の
  // 表示は生かす。ノートのアーカイブと同じ soft-delete 思想）
  const handleArchiveMedia = useCallback((entry: MediaIndexEntry) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = archiveMediaEntry(current, entry.fileId);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  // Python ブロックの再実行で使われなくなった図のうち、使用先が無いものだけをアーカイブする。
  // 索引はノートの保存のあとに更新されるので、使用先が空になるのを待つ（features/python-block/archive-unused.ts）
  const archiveUnusedMedia = useCallback(async (fileIds: string[]) => {
    await archiveUnusedFigures(fileIds, {
      readIndex: async () => (await readMediaIndex()) ?? mediaIndexRef.current,
      commit: async (updated) => {
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        await saveMediaIndex(updated);
      },
    });
  }, []);

  // アーカイブ済みメディアを一覧へ復元
  const handleRestoreMedia = useCallback((entry: MediaIndexEntry) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    const updated = restoreMediaEntry(current, entry.fileId);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  /**
   * 素材 1 件の欄を書き換えて永続化する（外のアプリで編集したコピーの取り込みで、
   * 中身のハッシュ・ページ数や「どの版の改訂か」を書き込むのに使う）。
   * 最新のインデックスに対して当てるので、描画時点の古い entry で他の欄を巻き戻さない。
   */
  const patchMediaEntry = useCallback(async (fileId: string, patch: Partial<MediaIndexEntry>) => {
    const current = mediaIndexRef.current;
    if (!current) return;
    const updated: MediaIndex = {
      ...current,
      updatedAt: new Date().toISOString(),
      media: current.media.map((m) => (m.fileId === fileId ? { ...m, ...patch } : m)),
    };
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    try {
      await saveMediaIndex(updated);
    } catch (err) {
      console.warn("メディアインデックス保存失敗:", err);
    }
  }, []);

  // 版を調べるノートの一覧。まだ読めていなければ例外（0 件と取り違えない）
  const snapshotNoteIds = useCallback((): string[] => {
    const index = noteIndexRef.current;
    if (!index) throw new Error("ノートの一覧がまだ読めていません");
    return index.notes.map((n) => n.noteId);
  }, []);

  // 素材を参照している版スナップショットの数を数える（削除ダイアログのオンデマンド集計。
  // 版は usedIn スキャンの対象外なので、ここで別途走査する）。
  // 数えられなかったときは例外のまま返す（呼び出し側は「使われているかもしれない」として扱う）
  const countSnapshotRefsForAsset = useCallback(async (entry: MediaIndexEntry): Promise<number> => {
    const refs = await findSnapshotsReferencingAsset(getActiveProvider(), snapshotNoteIds(), {
      fileId: entry.fileId,
      type: entry.type,
      url: entry.url,
    });
    return refs.length;
  }, [snapshotNoteIds]);

  // 素材を本文に持つ個人テンプレートの数（削除ダイアログ用）。テンプレートは usedIn の
  // 走査対象外なので、版と同じくダイアログを開いた時点で数える。失敗は版と同じく例外
  const countTemplateRefsForAsset = useCallback(
    (entry: MediaIndexEntry): Promise<number> => countUserTemplatesReferencingAsset({ url: entry.url }),
    [],
  );

  // 一括削除用: 版か個人テンプレートで使っている素材の件数。全ノートの版は 1 回だけ読む
  const countExtraReferencedAssets = useCallback(async (entries: MediaIndexEntry[]): Promise<number> => {
    const [snapshots, templates] = await Promise.all([
      findSnapshotsReferencingAssets(getActiveProvider(), snapshotNoteIds(), entries),
      findAssetUrlsInUserTemplates(entries.map((e) => e.url)),
    ]);
    return entries.filter((e) => snapshots.has(e.fileId) || templates.has(e.url)).length;
  }, [snapshotNoteIds]);

  // URL ブックマーク追加（重複チェック付き）
  const handleAddUrlBookmark = useCallback((entry: MediaIndexEntry) => {
    const current = mediaIndexRef.current ?? createEmptyIndex();
    // URL の重複チェック（mediaIndexRef は常に最新）
    const sameUrl = entry.type === "url"
      ? current.media.filter((m) => m.type === "url" && m.url === entry.url)
      : [];
    const existing = sameUrl.find((m) => !isTrashedMedia(m)) ?? sameUrl[0];
    if (existing) {
      // ゴミ箱の中の同じ URL に吸われると、登録したのに一覧に出ない。戻す
      const trashed = isTrashedMedia(existing);
      // 既に登録済み。usedIn の事前充填付き（SidePeek 経路）なら usedIn だけマージする。
      // SidePeek の保存は syncUsedIn を通らないため、ここで取り込まないと
      // 「2 回目以降の利用ノート」のグラフエッジが恒久的に欠落する。
      const incoming = entry.usedIn.filter(
        (u) => !existing.usedIn.some((e) => e.noteId === u.noteId),
      );
      if (incoming.length === 0 && !trashed) return;
      const updated = {
        ...current,
        updatedAt: new Date().toISOString(),
        media: current.media.map((m) =>
          m === existing ? { ...untrashedEntry(m), usedIn: [...m.usedIn, ...incoming] } : m,
        ),
      };
      mediaIndexRef.current = updated;
      setMediaIndex(updated);
      saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      return;
    }
    const updated = addMediaEntry(current, entry);
    mediaIndexRef.current = updated;
    setMediaIndex(updated);
    saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
  }, []);

  // 置き場のファイルをリンクする（リンクした素材。索引では type: "url"）。
  // 流れは handleAddUrlBookmark と同じ（索引の更新 → 状態へ反映 → 保存）。
  // 複数選べる。何件選んでも索引の保存は 1 回。どの置き場の中でもないファイルと、
  // すでにリンク済みのファイルは足さず、件数を返す（知らせるのは呼び出し側の画面）。
  // キャンセルは null。
  const handleLinkPlaceFiles = useCallback(async (): Promise<LinkFilesOutcome | null> => {
    const picked = await pickPlaceFiles();
    if (!picked) return null;
    const places = await listPlaces();
    // 選んでいる間に索引が変わりうるので、最新の索引は待ったあとで読む
    const result = addLinkedEntries({
      index: mediaIndexRef.current ?? createEmptyIndex(),
      picked: picked.files,
      places,
      now: new Date().toISOString(),
      newFileId: generateUrlBookmarkId,
    });
    if (result.linked.length > 0) {
      mediaIndexRef.current = result.index;
      setMediaIndex(result.index);
      saveMediaIndex(result.index).catch((err) => console.warn("メディアインデックス保存失敗:", err));
    }
    return { linked: result.linked, existing: result.existing, outside: result.outside, failed: picked.failed };
  }, []);

  // --- Wiki ドキュメント操作 ---

  // Wiki を開く
  const handleOpenWikiFile = useCallback(async (wikiId: string, opts?: { skipExternalDrain?: boolean }) => {
    const request = ++openRequestRef.current;
    const endOpening = beginOpening();
    const generation = processIndexGenerationRef.current;
    const provider = storage();
    const isCurrent = () =>
      generation === processIndexGenerationRef.current && storage() === provider;
    try {
      setShowNoteList(false);
      setActiveAssetType(null);
      setActiveLabel(null);
      setActiveWikiKind(null);
      // 外の AI（MCP）が直接書いたページの知らせが残っていれば、先に取り込む（古いキャッシュで開いて
      // 編集し、MCP の書き込みを上書きしないため。lib/external-changes）。知らせの処理が
      // 開き直す呼び出しは skipExternalDrain で来る（自分を待たない）
      if (!opts?.skipExternalDrain) {
        await drainExternalChanges();
        if (!isCurrent() || request !== openRequestRef.current) return;
      }
      // サイドピークで同じ Wiki を編集した直後なら、書き終わるのを待ってから読む（openRequestRef）
      const peekSaves = flushPeekSaves(`wiki:${wikiId}`);
      if (peekSaves) {
        await peekSaves;
        if (!isCurrent() || request !== openRequestRef.current) return;
      }

      const cached = docCacheRef.current.get(`wiki:${wikiId}`);
      if (cached) {
        setActiveFileId(`wiki:${wikiId}`);
        setActiveDoc(cached);
        setEditorKey((k) => k + 1);
        return;
      }
      const doc = await loadWikiFile(wikiId);
      docCacheRef.current.set(`wiki:${wikiId}`, doc);
      setActiveFileId(`wiki:${wikiId}`);
      setActiveDoc(doc);
      setEditorKey((k) => k + 1);
    } catch (err) {
      console.error("Wiki の読み込みに失敗:", err);
    } finally {
      endOpening();
    }
  }, [setActiveFileId, beginOpening]);

  // 任意 id のノートを上書き保存する（一括共有など、アクティブノート以外への
  // メタデータ書き戻し用）。handleSave（アクティブ専用）との違い:
  // - 孤児リンク掃除・テーブル行 identity 正規化はしない（読み込んだ doc に
  //   フィールドを足して書き戻す用途で、本文には触らないため）
  // - docCache / 一覧の modifiedTime を追従させ、対象がアクティブノートなら
  //   activeDoc も更新する（エディタの sharedRefState が initialDoc 経由で追従し、
  //   次のオートセーブで書き戻したフィールドが巻き戻るのを防ぐ）
  const handleSaveNoteById = useCallback(
    async (fileId: string, doc: GraphiumDocument): Promise<void> => {
      await saveFile(fileId, doc);
      const modifiedTime = new Date().toISOString();
      docCacheRef.current.set(fileId, doc);
      if (fileId === activeFileIdRef.current) {
        setActiveDoc(doc);
      }
      setFiles((prev) =>
        prev.some((f) => f.id === fileId)
          ? prev.map((f) => (f.id === fileId ? { ...f, modifiedTime } : f))
          : prev,
      );
    },
    [],
  );

  // Wiki を保存
  // 戻り値: 実際に保存できたら true。savingRef ガードでスキップした場合と
  // 保存例外の場合は false（従来は void で成功と区別できず、バックグラウンド
  // パイプラインが「保存されていないのに成功記録する」偽成功の温床だった）。
  const handleSaveWikiFile = useCallback(
    async (wikiId: string, doc: GraphiumDocument, options?: WikiSaveOptions): Promise<boolean> => {
      // force（メインエディタのアンマウント時の書き出し）は保存中でも書き、savingRef も立てない
      const ownsLock = !options?.force;
      if (ownsLock) {
        if (savingRef.current) return false;
        savingRef.current = true;
        setSaving(true);
      }
      try {
        // Claim corroboration（candidate → verified）は保存チョークポイントで一括評価する。
        // - 独立ソース = derivedFromNotes のうち「自分自身」と「他の wiki ページ
        //   （index で wikiKind を持つ ID — orphan 自動リンク等で混入する）」を除いた
        //   distinct な ID。外部ソース（pdf:/url:/document:/chat:）は数える。
        // - 不可逆（DATA_MODEL §3.2）: regenerate が wikiMeta を candidate で再構築
        //   しても、直前キャッシュが verified なら verified を維持する。
        if (doc.wikiMeta?.kind === "claim") {
          const prevStatus = docCacheRef.current.get(`wiki:${wikiId}`)?.wikiMeta?.status;
          if (prevStatus === "verified" && doc.wikiMeta.status !== "verified") {
            doc = { ...doc, wikiMeta: { ...doc.wikiMeta, status: "verified" } };
          } else {
            const wikiIdSet = new Set(
              (noteIndexRef.current?.notes ?? []).filter((n) => n.wikiKind).map((n) => n.noteId),
            );
            doc = {
              ...doc,
              wikiMeta: promoteClaimStatusIfCorroborated(doc.wikiMeta, {
                selfId: wikiId,
                isIndependentSource: (id) => !wikiIdSet.has(id),
              }),
            };
          }
        }
        const missesHumanEdit = lacksLatestHumanEdit(doc, docCacheRef.current.get(`wiki:${wikiId}`));
        // AI 由来の更新（merge / cross-update など）はここでリビジョンを刻む。
        // エディタ経由のユーザー保存は buildDocument で記録済みなので options 未指定。
        if (options?.activityType) {
          const cached = docCacheRef.current.get(`wiki:${wikiId}`);
          const prevPage = cached?.pages?.[0] ?? null;
          // AI がこのページの本文を書き換える直前に版を残す（人が編集した来歴があるページに限る。
          // 判定・条件は snapshotBeforeAiRewrite 側に集約 — 新規作成・reinforce・未編集ページ・
          // 直前と同一内容は自動で除外される）
          await snapshotBeforeAiRewrite(
            storage(),
            wikiId,
            cached,
            options.activityType,
            tStatic("version.aiRewriteLabel"),
          );
          doc = await recordRevision(doc, prevPage, options.activityType, {
            agentLabel: options.agentLabel,
            force: true,
            sources: options.sources,
          });
        }
        const before = docCacheRef.current.get(`wiki:${wikiId}`);
        await saveWikiFile(wikiId, doc);
        docCacheRef.current.set(`wiki:${wikiId}`, doc);
        // 開いているページの本文を AI が書き換えたら、画面も新しい本文にする。古い本文のまま残すと、
        // 次に 1 文字打った保存が AI の書いた本文を消す。打ちかけの編集がある画面は差し替えない。
        // AI を待つあいだに人が直して保存していたとき（その編集が結果に入っていない）も、画面の文を残す
        if (options?.activityType?.startsWith("wiki_") && !missesHumanEdit && JSON.stringify(before?.pages) !== JSON.stringify(doc.pages)) {
          const key = `wiki:${wikiId}`;
          applyLiveExternalDocDetailed(key, doc);
          if (activeFileIdRef.current === key && !hasPendingPeekEdits(key)) {
            setActiveDoc(doc);
            setEditorKey((k) => {
              rewrittenEditorKeyRef.current = k + 1;
              return k + 1;
            });
          }
        }
        // 開いているページのメタデータをエディタの外で書き換えた（種類の付け直し・一括付与など）
        // ときは activeDoc の wikiMeta も追従させる。エディタは initialDoc.wikiMeta を抱えて
        // 保存するので、追従しないと次のオートセーブや共有で古い wikiMeta に巻き戻る。
        // 本文は触らない（エディタ自身の保存は同じ wikiMeta 参照を渡すので何も起きない）
        if (activeFileIdRef.current === `wiki:${wikiId}`) {
          setActiveDoc((prev) =>
            prev && prev.wikiMeta !== doc.wikiMeta ? { ...prev, wikiMeta: doc.wikiMeta } : prev,
          );
        }
        if (!options?.metadataOnly) {
          setWikiFiles((prev) =>
            prev.map((f) =>
              f.id === wikiId
                ? { ...f, name: `${doc.title}.graphium.json`, modifiedTime: new Date().toISOString() }
                : f
            )
          );
        }
        // wikiMetas を即座に更新（サイドバー・リストの title 表示は wikiMetas を参照しているため）
        setWikiMetas((prev) => {
          const next = new Map(prev);
          const existing = next.get(wikiId);
          const validity = doc.wikiMeta?.grounding?.validity;
          const sourceCheck = doc.wikiMeta?.sourceCheck;
          next.set(wikiId, {
            title: doc.title,
            kind: doc.wikiMeta?.kind ?? existing?.kind ?? "claim",
            model: doc.wikiMeta?.generatedBy?.model ?? existing?.model,
            level: doc.wikiMeta?.level ?? existing?.level,
            status: doc.wikiMeta?.status ?? existing?.status,
            claimRole: doc.wikiMeta?.claimRole ?? existing?.claimRole,
            atomType: doc.wikiMeta?.atomType ?? existing?.atomType,
            shape: doc.wikiMeta?.shape ?? existing?.shape,
            synthesisMode: doc.wikiMeta?.synthesisMode ?? existing?.synthesisMode,
            hypothesisStatus: doc.wikiMeta?.hypothesisStatus ?? existing?.hypothesisStatus,
            // topic のメンバー知見 / claim の所属話題（一覧の知見数列・孤立話題判定・
            // サイドバー導線に使う mirror）。doc.wikiMeta があるならその値が source of truth。
            derivedFromClaims: doc.wikiMeta
              ? doc.wikiMeta.derivedFromClaims
              : existing?.derivedFromClaims,
            // topic / answer の資料 id（クイック点検の orphan フォールバック mirror）。
            // derivedFromClaims と同じ規則。
            derivedFromNotes: doc.wikiMeta
              ? doc.wikiMeta.derivedFromNotes
              : existing?.derivedFromNotes,
            topicIds: doc.wikiMeta ? doc.wikiMeta.topicIds : existing?.topicIds,
            // トピックの種類（一覧の種別列・全体グラフの絞り込みに使う mirror）。起動時の mirror と
            // 同じ値を保存時にも積む — 無いと共有など何かを保存した途端に一覧で「未分類」に見える。
            // doc.wikiMeta があるならその値が source of truth（「未分類」に戻した保存を反映するため
            // existing にはフォールバックしない）
            topicType: doc.wikiMeta
              ? (doc.wikiMeta.kind === "topic" ? doc.wikiMeta.topicType : undefined)
              : existing?.topicType,
            lead: doc.wikiMeta ? topicLeadOf(doc) : existing?.lead,
            theme:
              doc.wikiMeta?.kind === "synthesis"
                ? (doc.wikiMeta?.theme ?? existing?.theme)
                : undefined,
            // 世界モデル照合 validity の最小 mirror（Phase 2 / PR 2A）。
            // 一覧 verdict 列 / フィルタ / bulk 用。INDEX bump はしないので
            // NoteIndexEntry には伝播させない。
            // doc.wikiMeta があるならその validity が source of truth。undefined は
            // 「照合結果をクリアした」を意味するので existing にフォールバックしない
            // （フォールバックすると「照合を消す」がリストに反映されない）。
            // wikiMeta 自体が無い save（理論上のみ）だけ existing を温存する。
            groundingValidity: doc.wikiMeta
              ? validity
                ? {
                    verdict: validity.verdict,
                    checkedAt: validity.checkedAt,
                    entryId: validity.entryId,
                    fromModelKnowledge: isFromModelKnowledge(validity) || undefined,
                    dismissed: validity.dismissed,
                  }
                : undefined
              : existing?.groundingValidity,
            // 出典照合の最小 mirror（Source check v1）。grounding と同じ規則:
            // doc.wikiMeta があるならその sourceCheck が source of truth。undefined は
            // 「照合結果が無い/消した」を意味するので existing にフォールバックしない。
            sourceCheckVerdict: doc.wikiMeta
              ? sourceCheck
                ? {
                    verdict: sourceCheck.verdict,
                    dismissed: sourceCheck.dismissed,
                    claimHash: sourceCheck.claimHash,
                  }
                : undefined
              : existing?.sourceCheckVerdict,
            // frame 有無の mirror（補完の対象判定用）。doc.wikiMeta が正本で、
            // existing にはフォールバックしない（frame を消した保存が一覧に反映されるように）
            hasFrames: hasAnyFrame(doc.wikiMeta),
          });
          return next;
        });
        if (options?.metadataOnly) return true;
        // インデックスを更新
        if (noteIndexRef.current) {
          const updated = updateIndexEntry(noteIndexRef.current, wikiId, doc);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        // メディアインデックスの usedIn を同期 — Wiki ノートは PDF を
        // document-level (`wikiMeta.derivedFromNotes: ["pdf:..."]`) で参照するため、
        // 保存のたびに反映して PDF アセットモーダルの利用ノートグラフを最新に保つ。
        if (mediaIndexRef.current) {
          const { mediaMap, docRefIds: docPdfRefs } = collectAssetUsage(`wiki:${wikiId}`, doc);
          const updated = syncUsedIn(mediaIndexRef.current, `wiki:${wikiId}`, doc.title, mediaMap, docPdfRefs);
          mediaIndexRef.current = updated;
          setMediaIndex(updated);
          saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
        }
        return true;
      } catch (err) {
        console.error("Wiki の保存に失敗:", err);
        return false;
      } finally {
        if (ownsLock) {
          releaseSavingLock();
          setSaving(false);
        }
      }
    },
    []
  );

  // 外の AI（MCP）がファイルへ直接書いたページを、ストレージから読み直して反映する。
  // refreshFiles は呼ばない（ノート・スキルの一覧とシステムスキルの整備まで走り、2,000 ページ超の
  // 保管庫では全ページ分の走査も要る）。変わった id だけを、handleSaveWikiFile / handleCreateWikiFile の
  // 状態更新にならって一覧・メタ・索引・メディア索引へ反映する。
  // 未保存の編集が残るページ（hasPendingPeekEdits）は触らず skipped で返す（古い内容で上書きされる・
  // 編集を失うのを避ける）。読めないページ（MCP が取り消してもう無い等）は黙って飛ばす。
  // 書き込みはしない（読み直すだけ）
  const reloadWikiPagesFromStorage = useCallback(
    async (
      ids: string[],
    ): Promise<ReloadedWikiPages> => {
      const loaded = new Map<string, GraphiumDocument>();
      const skipped: string[] = [];
      const changed = new Set<string>();
      const failed: string[] = [];
      for (const id of new Set(ids)) {
        const key = `wiki:${id}`;
        if (hasPendingPeekEdits(key)) {
          skipped.push(id);
          continue;
        }
        // アプリの保存の最中は読まない（保存はファイルを書いてからキャッシュを進めるので、その途中で
        // 読むと、どちらの内容か決められない）。失敗扱いにして、呼び出し側の再試行に任せる
        if (savingRef.current) {
          failed.push(id);
          continue;
        }
        // 読む前のキャッシュを控える（読む間にアプリが保存して進めていないか、あとで見る）
        const before = docCacheRef.current.get(key);
        let doc: GraphiumDocument;
        try {
          doc = await loadWikiFile(id);
        } catch {
          // 取り消されてもう無い・保存先の一時的な失敗。呼び出し側が知らせの古さで再試行を決める
          failed.push(id);
          continue;
        }
        // 読む間に編集が始まった・アプリが保存した（キャッシュが進んだ）なら、読んだ内容では上書きしない。
        // 保存は書き終えてからキャッシュを進めるので、参照が変わったかで見分けられる
        if (hasPendingPeekEdits(key) || docCacheRef.current.get(key) !== before) {
          skipped.push(id);
          continue;
        }
        // 読む間に保存が始まっていた。まだキャッシュは進んでいないが、書き終えれば進む
        if (savingRef.current) {
          failed.push(id);
          continue;
        }
        // 直前のキャッシュと同じ内容なら、キャッシュはそのまま（参照を変えず、エディタの作り直しもさせない）。
        // 比較は来歴・更新時刻も含む全体（エディタが古い来歴で書き戻さないように）
        if (before && sameDocumentContent(before, doc)) {
          loaded.set(id, before);
          continue;
        }
        docCacheRef.current.set(key, doc);
        loaded.set(id, doc);
        changed.add(id);
      }
      if (loaded.size === 0) return { loaded, skipped, changed, failed };

      // 読んだページが、索引に無いノートを出どころにしているとき（外の AI が起動中に作ったノートなど）は、
      // 先にファイルの一覧を取り直してノートを索引に載せる。載せないまま自動の点検が走ると、
      // 「出どころのノートが残っていない」と判定してそのページを片付けてしまう
      const knownNoteIds = new Set((noteIndexRef.current?.notes ?? []).map((n) => n.noteId));
      const hasUnknownNoteSource = [...loaded.values()].some((doc) =>
        (doc.wikiMeta?.derivedFromNotes ?? []).some((id) => !id.includes(":") && !knownNoteIds.has(id)),
      );
      if (hasUnknownNoteSource) {
        try {
          await refreshFiles();
        } catch (err) {
          console.warn("[mcp-live] ファイル一覧の取り直しに失敗:", err);
        }
      }

      const now = new Date().toISOString();
      // 一覧: 既存は名前と更新時刻だけ差し替え、新しいページは先頭に足す
      setWikiFiles((prev) => {
        const known = new Set(prev.map((f) => f.id));
        const next = prev.map((f) => {
          const doc = loaded.get(f.id);
          return doc ? { ...f, name: `${doc.title}.graphium.json`, modifiedTime: doc.modifiedAt ?? now } : f;
        });
        const added: GraphiumFile[] = [];
        for (const [id, doc] of loaded) {
          if (known.has(id)) continue;
          added.push({
            id,
            name: `${doc.title}.graphium.json`,
            modifiedTime: doc.modifiedAt ?? now,
            createdTime: doc.createdAt ?? now,
          });
        }
        return added.length > 0 ? [...added, ...next] : next;
      });
      // メタ: 文書が正本（起動時の読み込みと同じ値）
      setWikiMetas((prev) => {
        const next = new Map(prev);
        for (const [id, doc] of loaded) {
          const validity = doc.wikiMeta?.grounding?.validity;
          const sourceCheck = doc.wikiMeta?.sourceCheck;
          next.set(id, {
            title: doc.title,
            kind: doc.wikiMeta?.kind ?? "claim",
            model: doc.wikiMeta?.generatedBy?.model,
            level: doc.wikiMeta?.level,
            status: doc.wikiMeta?.status,
            claimRole: doc.wikiMeta?.claimRole,
            atomType: doc.wikiMeta?.atomType,
            shape: doc.wikiMeta?.shape,
            synthesisMode: doc.wikiMeta?.synthesisMode,
            hypothesisStatus: doc.wikiMeta?.hypothesisStatus,
            derivedFromClaims: doc.wikiMeta?.derivedFromClaims,
            derivedFromNotes: doc.wikiMeta?.derivedFromNotes,
            topicIds: doc.wikiMeta?.topicIds,
            topicType: doc.wikiMeta?.kind === "topic" ? doc.wikiMeta?.topicType : undefined,
            lead: topicLeadOf(doc),
            theme: doc.wikiMeta?.kind === "synthesis" ? doc.wikiMeta?.theme : undefined,
            groundingValidity: validity
              ? {
                  verdict: validity.verdict,
                  checkedAt: validity.checkedAt,
                  entryId: validity.entryId,
                  fromModelKnowledge: isFromModelKnowledge(validity) || undefined,
                  dismissed: validity.dismissed,
                }
              : undefined,
            sourceCheckVerdict: sourceCheck
              ? {
                  verdict: sourceCheck.verdict,
                  dismissed: sourceCheck.dismissed,
                  claimHash: sourceCheck.claimHash,
                }
              : undefined,
            hasFrames: hasAnyFrame(doc.wikiMeta),
          });
        }
        return next;
      });
      // 索引（アーカイブ・ゴミ箱のフラグは updateIndexEntry が引き継ぐ）。1 回の保存にまとめる
      if (noteIndexRef.current) {
        let updated = noteIndexRef.current;
        for (const [id, doc] of loaded) {
          updated = updateIndexEntry(updated, id, doc, {
            id,
            name: `${doc.title}.graphium.json`,
            modifiedTime: doc.modifiedAt ?? now,
            createdTime: doc.createdAt ?? now,
          });
        }
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }
      if (mediaIndexRef.current) {
        let updated = mediaIndexRef.current;
        for (const [id, doc] of loaded) {
          const { mediaMap, docRefIds } = collectAssetUsage(`wiki:${id}`, doc);
          updated = syncUsedIn(updated, `wiki:${id}`, doc.title, mediaMap, docRefIds);
        }
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      }
      return { loaded, skipped, changed, failed };
    },
    [refreshFiles],
  );

  // Wiki をゴミ箱に送る（ソフトデリート）
  // - インデックスに deletedAt をセットするだけ。ファイル本体・他ノートからの参照は保持する
  // - 一覧・サイドバーからは消えるが、引用 / regenerate / グラフ探索からは引き続き解決できる
  // - 完全削除は TrashView から handlePermanentDelete 経由で行う
  // - wikiFiles state は触らない。触ると index 再構築 effect が発火し、
  //   trash エントリを「ai 系の旧エントリ」として除去してしまう。一覧表示の除外は
  //   フック return 側の `wikiFiles: wikiFiles.filter(...)` が担当する。
  // 返すのは、この知見を外した話題の id（「元に戻す」でつなぎ直すため）
  const handleDeleteWikiFile = useCallback(
    async (wikiId: string): Promise<string[]> => {
      const unlinkedTopicIds: string[] = [];
      try {
        // knowledge(claim) がゴミ箱送りになる場合、所属していた話題(topic)の
        // derivedFromClaims から外す（unlinkClaimFromTopic）。本文は書き直さない
        // — 次の compose / 手動再生成で追従する（0 件になった話題は残し、
        // wiki-linter の orphan 検出が拾う）。
        const deletedMeta = wikiMetas.get(wikiId);
        if (deletedMeta?.kind === "claim" && deletedMeta.topicIds && deletedMeta.topicIds.length > 0) {
          for (const topicId of deletedMeta.topicIds) {
            try {
              const topicDoc = docCacheRef.current.get(`wiki:${topicId}`) ?? (await loadDoc(`wiki:${topicId}`));
              if (!topicDoc?.wikiMeta || topicDoc.wikiMeta.kind !== "topic") continue;
              const nextMeta = unlinkClaimFromTopic(topicDoc.wikiMeta, wikiId);
              if (nextMeta === topicDoc.wikiMeta) continue;
              if (await handleSaveWikiFile(topicId, { ...topicDoc, wikiMeta: nextMeta })) {
                unlinkedTopicIds.push(topicId);
              }
            } catch (err) {
              console.warn(`話題 ${topicId} からのリンク解除に失敗:`, err);
            }
          }
        }
        if (noteIndexRef.current) {
          const updated = softDeleteIndexEntry(noteIndexRef.current, wikiId);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        if (activeFileId === `wiki:${wikiId}`) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
      } catch (err) {
        console.error("Wiki のゴミ箱への移動に失敗:", err);
      }
      return unlinkedTopicIds;
    },
    [activeFileId, setActiveFileId, handleSaveWikiFile, loadDoc, wikiMetas]
  );

  // ゴミ箱に送るときに話題から外した知見を、同じ話題へつなぎ直す
  const handleRelinkClaimToTopics = useCallback(
    async (claimId: string, topicIds: string[]) => {
      for (const topicId of topicIds) {
        try {
          const topicDoc = docCacheRef.current.get(`wiki:${topicId}`) ?? (await loadDoc(`wiki:${topicId}`));
          if (!topicDoc?.wikiMeta || topicDoc.wikiMeta.kind !== "topic") continue;
          const members = topicDoc.wikiMeta.derivedFromClaims ?? [];
          if (members.includes(claimId)) continue;
          const wikiMeta = { ...topicDoc.wikiMeta, derivedFromClaims: [...members, claimId] };
          // 別の保存中でも落とさない（落とすと、戻したのに話題から外れたままになる）
          await handleSaveWikiFile(topicId, { ...topicDoc, wikiMeta }, { force: true });
        } catch (err) {
          console.warn(`話題 ${topicId} へのつなぎ直しに失敗:`, err);
        }
      }
    },
    [handleSaveWikiFile, loadDoc],
  );

  // Wiki をアーカイブする（ファイル本体は残し、archivedAt をセットするだけ）
  // 主に Concept merge で吸収された Wiki の参照保護のために使う。
  // 一覧・検索からは消えるが、引用 / regenerate / グラフ探索からは引き続き解決できる。
  //
  // 注: wikiFiles state は触らない。触ると index 再構築 effect が発火し、
  // archived エントリを「ai 系の旧エントリ」として除去してしまう。一覧表示の除外は
  // フック return 側の `wikiFiles: wikiFiles.filter(!archivedIdSet)` が担当する。
  const handleArchiveWikiFile = useCallback(
    async (wikiId: string) => {
      try {
        const indexId = wikiId; // wiki もインデックス上は noteId として扱われる
        if (noteIndexRef.current) {
          const updated = archiveIndexEntry(noteIndexRef.current, indexId);
          noteIndexRef.current = updated;
          setNoteIndex(updated);
          queueSaveIndex(updated);
        }
        if (activeFileId === `wiki:${wikiId}`) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
      } catch (err) {
        console.error("Wiki のアーカイブに失敗:", err);
      }
    },
    [activeFileId, setActiveFileId]
  );

  // アーカイブから復元（archivedAt を消す）
  const handleRestoreManyFromArchive = useCallback(
    async (fileIds: string[]) => {
      try {
        applyIndexFlags(fileIds, restoreFromArchive);
        await restoreProcessIndexEntries(fileIds);
        // wiki の場合は wikiFiles state にも戻す必要がある — 次回 listWikiFiles で同期される。
        // 一覧の読み直しは Wiki 全件の索引の組み直しにつながるので、まとめて 1 回だけ
        await refreshFiles();
      } catch (err) {
        console.error("アーカイブからの復元に失敗:", err);
      }
    },
    [refreshFiles, applyIndexFlags, restoreProcessIndexEntries]
  );
  const handleRestoreFromArchive = useCallback(
    (fileId: string) => handleRestoreManyFromArchive([fileId]),
    [handleRestoreManyFromArchive],
  );

  // Wiki の最新内容をストレージから読む（保守の操作の写し・取り消しが使う）。
  // キャッシュに無ければ載せる（あれば上書きしない — 保存中の新しい内容を巻き戻さない）。
  // 読めなければキャッシュを返し、どちらも無ければ null
  const loadWikiDocFresh = useCallback(
    async (wikiId: string): Promise<GraphiumDocument | null> => {
      const key = `wiki:${wikiId}`;
      try {
        const doc = await loadWikiFile(wikiId);
        if (!docCacheRef.current.has(key)) docCacheRef.current.set(key, doc);
        return doc;
      } catch {
        return docCacheRef.current.get(key) ?? null;
      }
    },
    [],
  );

  // Wiki の索引上のフラグ（ゴミ箱・アーカイブ）。索引に無ければ null
  const getWikiIndexFlags = useCallback(
    (wikiId: string): { deletedAt: string | null; archivedAt: string | null } | null => {
      const entry = noteIndexRef.current?.notes.find((note) => note.noteId === wikiId);
      if (!entry) return null;
      return { deletedAt: entry.deletedAt ?? null, archivedAt: entry.archivedAt ?? null };
    },
    [],
  );

  // 索引のフラグだけを戻す。refreshFiles は呼ばず wikiFiles state も触らない
  // （handleDeleteWikiFile / handleArchiveWikiFile のコメントのとおり、触ると索引の再構築が走り、
  //  続けて呼ぶと競合する）。一覧への復帰は return 側の trashedIdSet / archivedIdSet フィルタが担う
  const restoreWikiIndexFlag = useCallback(
    async (wikiId: string, flag: "deletedAt" | "archivedAt"): Promise<void> => {
      if (!noteIndexRef.current) return;
      const updated =
        flag === "deletedAt"
          ? restoreIndexEntry(noteIndexRef.current, wikiId)
          : restoreFromArchive(noteIndexRef.current, wikiId);
      noteIndexRef.current = updated;
      setNoteIndex(updated);
      await queueSaveIndex(updated);
    },
    [setNoteIndex, queueSaveIndex],
  );

  // いま保存中か（savingRef を読むだけ）。保守の操作が、保存が false を返した理由
  // （保存中で捨てた／書き込みの失敗）を見分けるのに使う
  const isSavingNow = useCallback((): boolean => savingRef.current, []);

  // アーカイブからゴミ箱に送る（archivedAt → deletedAt 付け替え）
  // ユーザーが「アーカイブ済みだがやはり捨てたい」と判断したときの導線。
  // 完全削除はゴミ箱経由のみとし、archive から直接消すパスは作らない。
  const handleSendArchiveToTrash = useCallback(
    async (fileIds: string[]) => {
      applyIndexFlags(fileIds, (index, id) =>
        softDeleteIndexEntry(restoreFromArchive(index, id), id),
      );
    },
    [applyIndexFlags]
  );

  // アーカイブからゴミ箱に送ったのを取り消して、アーカイブに置き直す
  const handleReturnToArchive = useCallback(
    async (fileIds: string[]) => {
      applyIndexFlags(fileIds, (index, id) => archiveIndexEntry(restoreIndexEntry(index, id), id));
    },
    [applyIndexFlags]
  );

  // 通常ノートの新規作成（構築済み GraphiumDocument を受け取って保存する汎用入り口）
  // URL → PROV ノート生成など、既存ノートに紐づかない新規作成で使う。
  // 派生リンクが必要な場合は handleAiDeriveNote を使うこと。
  const handleCreateNoteFromDocument = useCallback(
    async (doc: GraphiumDocument): Promise<string> => {
      // 本文の幅: URL・PDF・Word からの手順ノートや翻訳ノートも、自分で始めるノートとして設定に従う
      doc = applyNewNoteWidth(doc, isNewNotesOnA4());
      const agentLabel = doc.generatedBy?.model ?? doc.generatedBy?.agent;
      doc = await recordRevision(doc, null, "ai_derivation", { agentLabel });
      doc = normalizeTableRowIdentities(doc);
      const newFileId = await createFile(doc.title, doc);
      const now = new Date().toISOString();
      docCacheRef.current.set(newFileId, doc);

      setFiles((prev) => [
        { id: newFileId, name: `${doc.title}.graphium.json`, modifiedTime: now, createdTime: now },
        ...prev,
      ]);

      if (noteIndexRef.current) {
        const updated = updateIndexEntry(noteIndexRef.current, newFileId, doc);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }

      // メディアインデックスの usedIn を同期 — PROV / 翻訳など、PDF/URL を出典に持つ
      // AI 派生ノート（トップレベル sourcePdfFileId / wikiMeta.derivedFromNotes）が
      // 作成直後からアセットグラフの「利用ノート」に出るようにする。
      // （handleCreateNoteFromImport と同じ手順。これが無いと最初の再保存まで反映されない）
      if (mediaIndexRef.current && doc.pages[0]) {
        const { mediaMap, docRefIds: docAssetRefs } = collectAssetUsage(newFileId, doc);
        const updated = syncUsedIn(mediaIndexRef.current, newFileId, doc.title, mediaMap, docAssetRefs);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      }

      return newFileId;
    },
    [],
  );

  // 外部ファイル（Word / 将来 PowerPoint 等）からの取り込みでノートを新規作成する。
  // human_derivation として記録 — 元ファイルからの抽出はユーザー由来の派生
  const handleCreateNoteFromImport = useCallback(
    async (
      doc: GraphiumDocument,
      options?: {
        sources?: string[];
        /** false なら設定「新しいノートを A4 の幅で始める」を当てない（共有の fork は共有した人の幅のまま） */
        widthFromSettings?: boolean;
        /**
         * 最初の版の活動の種類と書き手。省略時は human_derivation（元ファイルからの抽出は人の派生）。
         * 装置の結果の取り込みは instrument_run_adopt ＋装置名（features/instrument-runs）
         */
        activity?: { type: EditActivityType; agentLabel?: string };
        /** 「参照しない」を付けて始める（自分の「参照しない」のノートの、共有の写しを複製したとき） */
        excludeFromAi?: boolean;
      },
    ): Promise<string> => {
      // 本文の幅: 取り込んだ doc 自身が幅を持てばそれ、無ければ設定に従う
      if (options?.widthFromSettings !== false) doc = applyNewNoteWidth(doc, isNewNotesOnA4());
      // sources: この新規ノートが取り込んだ元（例: 共有テンプレートの `shared:<id>`）。
      // 初回リビジョンの prov:used に残すため、ここで recordRevision へ渡す
      // （呼び出し側で先に recordRevision すると、この行がもう 1 本リビジョンを積んで二重になる）
      doc = await recordRevision(
        doc,
        null,
        options?.activity?.type ?? "human_derivation",
        options?.sources?.length || options?.activity?.agentLabel
          ? {
              ...(options?.sources?.length ? { sources: options.sources } : {}),
              ...(options?.activity?.agentLabel ? { agentLabel: options.activity.agentLabel } : {}),
            }
          : undefined,
      );
      doc = normalizeTableRowIdentities(doc);
      const newFileId = await createFile(doc.title, doc);
      if (options?.excludeFromAi) await excludeNewCopy(newFileId, deleteFile);
      const now = new Date().toISOString();
      docCacheRef.current.set(newFileId, doc);

      setFiles((prev) => [
        { id: newFileId, name: `${doc.title}.graphium.json`, modifiedTime: now, createdTime: now },
        ...prev,
      ]);

      if (noteIndexRef.current) {
        const updated = updateIndexEntry(noteIndexRef.current, newFileId, doc);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }

      // メディアインデックスの usedIn を同期 — Word/Markdown 取り込みで貼られた
      // 画像が画像モーダルのネットワーク表示に出るようにするため、handleSaveFile と
      // 同じ手順で逆引きを更新する。
      if (mediaIndexRef.current && doc.pages[0]) {
        const { mediaMap, docRefIds: docPdfRefs } = collectAssetUsage(newFileId, doc);
        const updated = syncUsedIn(mediaIndexRef.current, newFileId, doc.title, mediaMap, docPdfRefs);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      }

      return newFileId;
    },
    [],
  );

  // 取り込み 2 パス目用: 既存ノートに対して link 解決済みの doc を上書き保存する。
  // recordRevision を呼ばないため、handleCreateNoteFromImport 直後の追加保存でリビジョンが
  // 二重に積まれない。インデックスとキャッシュも追従更新する。
  const handleSaveImportedDoc = useCallback(
    async (noteId: string, doc: GraphiumDocument): Promise<void> => {
      docCacheRef.current.set(noteId, doc);
      await saveFile(noteId, doc);
      if (noteIndexRef.current) {
        const updated = updateIndexEntry(noteIndexRef.current, noteId, doc);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }

      // 取り込み 2 パス目（リンク解決後）でも usedIn を同期しておく。
      // pass 1 と pass 2 で blocks が変わっていても、最新状態に追従させる。
      if (mediaIndexRef.current && doc.pages[0]) {
        const { mediaMap, docRefIds: docPdfRefs } = collectAssetUsage(noteId, doc);
        const updated = syncUsedIn(mediaIndexRef.current, noteId, doc.title, mediaMap, docPdfRefs);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      }
    },
    [],
  );

  // Wiki の新規作成（Ingest 結果の保存用）
  // 呼び出し元はすべて AI 生成フローのため、デフォルトで wiki_ingest を記録する。
  // Atom 生成（wiki_atomize）だけは呼び出し側が activityType を明示する。
  const handleCreateWikiFile = useCallback(
    async (doc: GraphiumDocument, options?: WikiSaveOptions): Promise<string> => {
      const activityType: EditActivityType = options?.activityType ?? "wiki_ingest";
      const agentLabel =
        options?.agentLabel
          ?? doc.wikiMeta?.generatedBy?.model
          ?? doc.generatedBy?.model
          ?? doc.generatedBy?.agent
          ?? "ai";
      // 生成ソースは wikiMeta の来歴 lane がそのまま初期値になる
      // （ingest 元ノート / チャット / Atom の元 Claim / 引用・精査した知識）。
      const sources =
        options?.sources ??
        [
          ...(doc.wikiMeta?.derivedFromNotes ?? []),
          ...(doc.wikiMeta?.derivedFromChats ?? []),
          ...(doc.wikiMeta?.derivedFromClaims ?? []),
          ...(doc.wikiMeta?.citedKnowledgeIds ?? []),
        ];
      // Claim corroboration は保存チョークポイントで評価（handleSaveWikiFile と同じ規則。
      // 新規作成なので selfId・verified キャリーオーバーは不要）。
      if (doc.wikiMeta?.kind === "claim") {
        const wikiIdSet = new Set(
          (noteIndexRef.current?.notes ?? []).filter((n) => n.wikiKind).map((n) => n.noteId),
        );
        doc = {
          ...doc,
          wikiMeta: promoteClaimStatusIfCorroborated(doc.wikiMeta, {
            isIndependentSource: (id) => !wikiIdSet.has(id),
          }),
        };
      }
      doc = await recordRevision(doc, null, activityType, { agentLabel, force: true, sources });
      const newId = await createWikiFile(doc.title, doc);
      if (options?.excludeFromAi) await excludeNewCopy(newId, deleteWikiFileFromStorage);
      console.log(`[wiki-debug] createWikiFile: id=${newId}, title=${doc.title}`);
      docCacheRef.current.set(`wiki:${newId}`, doc);
      // wikiMetas を即座に更新（サイドバーに反映）
      setWikiMetas((prev) => {
        const next = new Map(prev);
        const validity = doc.wikiMeta?.grounding?.validity;
        const sourceCheck = doc.wikiMeta?.sourceCheck;
        next.set(newId, {
          title: doc.title,
          kind: doc.wikiMeta?.kind ?? "claim",
          model: doc.wikiMeta?.generatedBy?.model,
          level: doc.wikiMeta?.level,
          status: doc.wikiMeta?.status,
          claimRole: doc.wikiMeta?.claimRole,
          atomType: doc.wikiMeta?.atomType,
          shape: doc.wikiMeta?.shape,
          synthesisMode: doc.wikiMeta?.synthesisMode,
          hypothesisStatus: doc.wikiMeta?.hypothesisStatus,
          derivedFromClaims: doc.wikiMeta?.derivedFromClaims,
          // 作成直後は getCachedDoc 側の doc キャッシュも即座に載るが（本関数内で既に
          // set 済み）、クイック点検が別プロセス由来のドキュメント等でキャッシュを
          // 引けないケースに備えたフォールバック mirror。
          derivedFromNotes: doc.wikiMeta?.derivedFromNotes,
          topicIds: doc.wikiMeta?.topicIds,
          topicType: doc.wikiMeta?.kind === "topic" ? doc.wikiMeta?.topicType : undefined,
          lead: topicLeadOf(doc),
          theme: doc.wikiMeta?.kind === "synthesis" ? doc.wikiMeta?.theme : undefined,
          groundingValidity: validity
            ? {
                verdict: validity.verdict,
                checkedAt: validity.checkedAt,
                entryId: validity.entryId,
                fromModelKnowledge: isFromModelKnowledge(validity) || undefined,
              }
            : undefined,
          sourceCheckVerdict: sourceCheck
            ? {
                verdict: sourceCheck.verdict,
                dismissed: sourceCheck.dismissed,
                claimHash: sourceCheck.claimHash,
              }
            : undefined,
          hasFrames: hasAnyFrame(doc.wikiMeta),
        });
        return next;
      });
      const now = new Date().toISOString();
      const newFile: GraphiumFile = {
        id: newId,
        name: `${doc.title}.graphium.json`,
        modifiedTime: now,
        createdTime: now,
      };
      setWikiFiles((prev) => [newFile, ...prev]);
      // インデックスに追加
      if (noteIndexRef.current) {
        const updated = updateIndexEntry(noteIndexRef.current, newId, doc, newFile);
        noteIndexRef.current = updated;
        setNoteIndex(updated);
        queueSaveIndex(updated);
      }
      // メディアインデックスの usedIn を同期 — Knowledge 化（pdf-ingest 等）で
      // 新しい Wiki が作られた直後に PDF アセットの利用ノートに反映する。
      if (mediaIndexRef.current) {
        const { mediaMap, docRefIds: docPdfRefs } = collectAssetUsage(`wiki:${newId}`, doc);
        const updated = syncUsedIn(mediaIndexRef.current, `wiki:${newId}`, doc.title, mediaMap, docPdfRefs);
        mediaIndexRef.current = updated;
        setMediaIndex(updated);
        saveMediaIndex(updated).catch((err) => console.warn("メディアインデックス保存失敗:", err));
      }
      return newId;
    },
    []
  );

  // Skill を開く
  const handleOpenSkillFile = useCallback(
    async (skillId: string) => {
      const request = ++openRequestRef.current;
      const endOpening = beginOpening();
      const generation = processIndexGenerationRef.current;
      const provider = storage();
      const isCurrent = () =>
        generation === processIndexGenerationRef.current && storage() === provider;
      try {
        // サイドピークで同じ Skill を編集した直後なら、書き終わるのを待ってから読む（openRequestRef）
        const peekSaves = flushPeekSaves(`skill:${skillId}`);
        if (peekSaves) {
          await peekSaves;
          if (!isCurrent() || request !== openRequestRef.current) return;
        }
        const cached = docCacheRef.current.get(`skill:${skillId}`);
        const doc = cached ?? await loadSkillFile(skillId);
        if (!cached) docCacheRef.current.set(`skill:${skillId}`, doc);
        setActiveFileId(`skill:${skillId}`);
        setActiveDoc(doc);
        setEditorKey((k) => k + 1);
      } catch (err) {
        console.error("Skill の読み込みに失敗:", err);
      } finally {
        endOpening();
      }
    },
    [setActiveFileId, beginOpening]
  );

  // Skill を保存
  const handleSaveSkillFile = useCallback(
    async (
      skillId: string,
      doc: GraphiumDocument,
      options?: { skipKnowledgeSchemaRevision?: boolean },
    ): Promise<boolean> => {
      try {
        const previous = docCacheRef.current.get(`skill:${skillId}`);
        const savedDoc = doc.skillMeta?.systemSkillId === "knowledge-schema" &&
          !options?.skipKnowledgeSchemaRevision
          ? await recordRevision(doc, previous?.pages[0] ?? null, "knowledge_schema_edit")
          : doc;
        await saveSkillFile(skillId, savedDoc);
        docCacheRef.current.set(`skill:${skillId}`, savedDoc);
        setSkillMetas((prev) => {
          const next = new Map(prev);
          next.set(skillId, {
            title: savedDoc.title,
            description: savedDoc.skillMeta?.description ?? "",
            availableForIngest: savedDoc.skillMeta?.availableForIngest ?? true,
            purposes: summarizeSkillPurposes(savedDoc.skillMeta),
            systemSkillId: savedDoc.skillMeta?.systemSkillId,
            language: savedDoc.skillMeta?.language,
            // 編集保存では新デフォルト通知は解消しない（Reset するまで残す）
            hasNewerDefault: prev.get(skillId)?.hasNewerDefault,
          });
          return next;
        });
        setSkillFiles((prev) => prev.map((f) =>
          f.id === skillId ? { ...f, modifiedTime: new Date().toISOString() } : f
        ));
        return true;
      } catch (err) {
        console.error("Skill の保存に失敗:", err);
        return false;
      }
    },
    []
  );

  // Skill を削除
  const handleDeleteSkillFile = useCallback(
    async (skillId: string) => {
      try {
        const doc = docCacheRef.current.get(`skill:${skillId}`) ?? await loadSkillFile(skillId);
        if (doc.skillMeta?.systemSkillId) {
          console.warn("システム同梱スキルは削除できません:", skillId);
          return;
        }
        docCacheRef.current.delete(`skill:${skillId}`);
        await deleteSkillFileFromStorage(skillId);
        if (activeFileId === `skill:${skillId}`) {
          setActiveFileId(null);
          setActiveDoc(null);
          setEditorKey((k) => k + 1);
        }
        setSkillFiles((prev) => prev.filter((f) => f.id !== skillId));
        setSkillMetas((prev) => { const next = new Map(prev); next.delete(skillId); return next; });
      } catch (err) {
        console.error("Skill の削除に失敗:", err);
      }
    },
    [activeFileId, setActiveFileId]
  );

  // システム同梱スキルをデフォルト内容に戻す
  const handleResetSystemSkill = useCallback(
    async (skillId: string) => {
      const meta = skillMetas.get(skillId);
      if (!meta?.systemSkillId) {
        console.warn("システムスキルではないのでリセットできません:", skillId);
        return;
      }
      try {
        const { getSystemSkillById } = await import("../features/skill/system-skills");
        const { buildSystemSkillDocument, resolveSystemSkillDefinition } = await import("../features/skill/skill-service");
        const baseDef = getSystemSkillById(meta.systemSkillId as import("../features/skill/system-skills").SystemSkillId);
        if (!baseDef) return;
        const prevDoc = docCacheRef.current.get(`skill:${skillId}`) ?? await loadSkillFile(skillId).catch(() => undefined);
        // 新しい版のアプリが保存したスキルは、既定に戻さない（作り直すと番号が自分の版になるため）
        if (isNewerDocumentVersion(prevDoc)) {
          alert(tStatic("noteVersionGate.notChanged"));
          return;
        }
        const def = resolveSystemSkillDefinition(baseDef, prevDoc?.skillMeta?.language ?? meta.language);
        // 内容はデフォルトへ完全に戻すが、documentProvenance と作成日時は引き継いで
        // 編集履歴のチェーンを切らない（リセットも来歴上の 1 操作として記録する）。
        // このアプリが知らない欄と 2 ページ目以降も残す（system-skill-replace.ts）
        let doc = buildResetSystemSkillDocument(await buildSystemSkillDocument(def), prevDoc);
        doc = await recordRevision(
          doc,
          prevDoc?.pages[0] ?? null,
          meta.systemSkillId === "knowledge-schema" ? "knowledge_schema_reset" : "skill_default_update",
          {
            agentLabel: meta.systemSkillId === "knowledge-schema" ? "user" : "system-default",
            force: true,
          },
        );

        await saveSkillFile(skillId, doc);
        docCacheRef.current.set(`skill:${skillId}`, doc);
        setSkillMetas((prev) => {
          const next = new Map(prev);
          // Reset で最新デフォルトになるので hasNewerDefault は付けない（解消）
          next.set(skillId, {
            title: doc.title,
            description: doc.skillMeta?.description ?? "",
            availableForIngest: doc.skillMeta?.availableForIngest ?? true,
            purposes: summarizeSkillPurposes(doc.skillMeta),
            systemSkillId: doc.skillMeta?.systemSkillId,
            language: doc.skillMeta?.language,
          });
          return next;
        });
        if (activeFileId === `skill:${skillId}`) {
          setActiveDoc(doc);
          setEditorKey((k) => k + 1);
        }
      } catch (err) {
        console.error("システムスキルのリセットに失敗:", err);
      }
    },
    [skillMetas, activeFileId, setActiveDoc, setEditorKey]
  );

  const handleSwitchKnowledgeSchemaLanguage = useCallback(
    async (language: "ja" | "en") => {
      const skillId = "knowledge-schema";
      try {
        const { getSystemSkillById } = await import("../features/skill/system-skills");
        const { buildSystemSkillDocument, resolveSystemSkillDefinition } = await import("../features/skill/skill-service");
        const baseDef = getSystemSkillById(skillId);
        if (!baseDef) throw new Error("Knowledge Schema の同梱定義がありません");
        const previous = docCacheRef.current.get(`skill:${skillId}`) ?? await loadSkillFile(skillId);
        if (previous.skillMeta?.systemSkillId !== skillId) {
          throw new Error("固定 ID の文書が Knowledge Schema ではありません");
        }
        // 新しい版のアプリが保存したスキルは、言語を切り替えて作り直さない
        if (isNewerDocumentVersion(previous)) {
          alert(tStatic("noteVersionGate.notChanged"));
          return;
        }

        const definition = resolveSystemSkillDefinition(baseDef, language);
        const fresh = await buildSystemSkillDocument(definition);
        await takeSnapshot(
          storage(),
          skillId,
          previous,
          `Knowledge Schema backup (${previous.skillMeta.language ?? "unknown"})`,
          undefined,
          true,
        );
        // 題・先頭ページ・skillMeta を切り替え先の既定にする。このアプリが知らない欄と
        // 2 ページ目以降は残す（system-skill-replace.ts）
        let updated = buildLanguageSwitchedSystemSkillDocument(fresh, previous);
        updated = await recordRevision(
          updated,
          previous.pages[0] ?? null,
          "knowledge_schema_language_switch",
          { agentLabel: `user-language-switch:${language}`, force: true },
        );

        await saveSkillFile(skillId, updated);
        docCacheRef.current.set(`skill:${skillId}`, updated);
        setSkillFiles((prev) => prev.map((file) => (
          file.id === skillId ? { ...file, modifiedTime: updated.modifiedAt } : file
        )));
        setSkillMetas((prev) => {
          const next = new Map(prev);
          next.set(skillId, {
            title: updated.title,
            description: updated.skillMeta?.description ?? "",
            availableForIngest: updated.skillMeta?.availableForIngest ?? true,
            purposes: summarizeSkillPurposes(updated.skillMeta),
            systemSkillId: updated.skillMeta?.systemSkillId,
            language: updated.skillMeta?.language,
          });
          return next;
        });
        if (activeFileId === `skill:${skillId}`) {
          setActiveDoc(updated);
          setEditorKey((key) => key + 1);
        }
      } catch (err) {
        console.error("Knowledge Schema の言語切替に失敗:", err);
        throw err;
      }
    },
    [activeFileId, setActiveDoc, setEditorKey],
  );

  // 生成経路はこの入口だけを使い、固定 Schema の欠落・破損を既定本文で隠さない。
  const getKnowledgeSchemaPrompt = useCallback(
    async () => loadKnowledgeSchemaPrompt(async (id) => {
      const cached = docCacheRef.current.get(`skill:${id}`);
      if (cached) return cached;
      const doc = await loadSkillFile(id);
      docCacheRef.current.set(`skill:${id}`, doc);
      return doc;
    }),
    [],
  );

  // Skill の新規作成
  const handleCreateSkillFile = useCallback(
    async (doc: GraphiumDocument): Promise<string> => {
      const newId = await createSkillFile(doc.title, doc);
      docCacheRef.current.set(`skill:${newId}`, doc);
      setSkillMetas((prev) => {
        const next = new Map(prev);
        next.set(newId, {
          title: doc.title,
          description: doc.skillMeta?.description ?? "",
          availableForIngest: doc.skillMeta?.availableForIngest ?? true,
          purposes: summarizeSkillPurposes(doc.skillMeta),
        });
        return next;
      });
      const now = new Date().toISOString();
      const newFile: GraphiumFile = {
        id: newId,
        name: `${doc.title}.skill.graphium.json`,
        modifiedTime: now,
        createdTime: now,
      };
      setSkillFiles((prev) => [newFile, ...prev]);
      return newId;
    },
    []
  );

  // Skill のメタ情報（タイトル・説明・自動適用・適用言語）を更新する。
  // 本文ブロックには触らず、キャッシュ（無ければストレージ）の最新 doc をベースに書き換える。
  const handleUpdateSkillMeta = useCallback(
    async (
      skillId: string,
      values: { title: string; description: string; availableForIngest: boolean; purposes?: SkillPurpose[]; language?: GenerationLanguage }
    ) => {
      try {
        const base = docCacheRef.current.get(`skill:${skillId}`) ?? (await loadSkillFile(skillId));
        const doc = applySkillMetadataUpdate(base, values);
        await saveSkillFile(skillId, doc);
        docCacheRef.current.set(`skill:${skillId}`, doc);
        setSkillMetas((prev) => {
          const next = new Map(prev);
          next.set(skillId, {
            title: doc.title,
            description: values.description,
            availableForIngest: doc.skillMeta?.availableForIngest ?? values.availableForIngest,
            purposes: summarizeSkillPurposes(doc.skillMeta),
            systemSkillId: doc.skillMeta?.systemSkillId,
            language: doc.skillMeta?.language,
          });
          return next;
        });
        setSkillFiles((prev) => prev.map((f) =>
          f.id === skillId
            ? { ...f, name: `${doc.title}.skill.graphium.json`, modifiedTime: new Date().toISOString() }
            : f
        ));
        // 開いている Skill のタイトル/メタが変わったらエディタ側にも反映する
        if (activeFileId === `skill:${skillId}`) {
          setActiveDoc(doc);
          setEditorKey((k) => k + 1);
        }
      } catch (err) {
        console.error("Skill メタ情報の更新に失敗:", err);
      }
    },
    [activeFileId]
  );

  // Recent ノートは noteIndex のアクティブエントリに存在するもののみ表示する。
  // 完全削除・ゴミ箱送りされたノートが localStorage 由来で残るのを防ぐ。
  // noteIndex 未ロード時はそのまま見せる（読み込み前に空になるのを避ける）。
  const visibleRecentNotes = useMemo(() => {
    if (!noteIndex) return recentNotes;
    const activeIds = new Set(noteIndex.notes.map((n) => n.noteId));
    return recentNotes.filter((n) => activeIds.has(n.noteId));
  }, [recentNotes, noteIndex]);

  return {
    // 状態
    files,
    filesLoading,
    activeFileId,
    activeDoc,
    saving,
    deriving,
    editorKey,
    rewrittenEditorKeyRef,
    noteGraphData,
    lineageTree,
    lineageSources,
    ensureLineageSources,
    computeNoteGraph,
    sourceDoc,
    setSourceDoc,
    showNoteList,
    setShowNoteList,
    recentNotes: visibleRecentNotes,
    noteIndex,
    rawNoteIndex,
    trashedNotes,
    archivedNotes,
    archivedIdSet,
    trashedIdSet,
    mediaIndex,
    activeAssetType,
    activeLabel,
    setActiveLabel,
    setActiveAssetType,
    processIndex,
    showProcessGallery,
    setShowProcessGallery,
    // アクション
    refreshFiles,
    refreshMediaIndex,
    handleOpenFile,
    handleNewNote,
    isTitleFocusRequested,
    clearTitleFocusRequest,
    handleNewFromTemplate,
    handleSave,
    saveEditorDoc,
    editorSaveRetrySignal,
    shouldFlushEditor,
    handleSaveNoteById,
    handleDeriveNote,
    handleCreateContinuationNote,
    handleUndoNewNote,
    handleSplitNote,
    handleUndoSplitNote,
    handleCreateLinkedNote,
    handleDeriveWholeNote,
    handleDuplicateNote,
    handleForkProcess,
    handleDeriveFromSnapshot,
    handleApplyRestoredNote,
    handleAiDeriveNote,
    handleDelete,
    handleDeleteMany,
    handleArchiveNote,
    handleRestore,
    handleRestoreMany,
    handlePermanentDelete,
    handlePermanentDeleteMany,
    handleArchiveWikiFile,
    handleRestoreFromArchive,
    handleRestoreManyFromArchive,
    handleSendArchiveToTrash,
    loadWikiDocFresh,
    getWikiIndexFlags,
    restoreWikiIndexFlag,
    isSavingNow,
    getCachedDoc,
    loadDoc,
    updateNoteContexts,
    patchNoteDocument,
    countBulkBodyWidthTargets,
    bulkChangeBodyWidth,
    reindexNoteFromDoc,
    propagateMentionRename,
    deleteNoteContextEverywhere,
    renameNoteContextEverywhere,
    handleUploadMedia,
    handleUploadAsset,
    handleDeleteMedia,
    handleTrashMedia,
    handleRestoreMediaFromTrash,
    handleArchiveMedia,
    archiveUnusedMedia,
    handleRestoreMedia,
    countSnapshotRefsForAsset,
    patchMediaEntry,
    countTemplateRefsForAsset,
    countExtraReferencedAssets,
    handleRenameMedia,
    updateMediaContexts,
    editMediaContexts,
    remapMediaContextsEverywhere,
    mediaIndexReadFailed,
    noteListReadFailed,
    handleUpdateMediaSharedRef,
    handleAddUrlBookmark,
    handleLinkPlaceFiles,
    handleCreateNoteFromDocument,
    handleCreateNoteFromImport,
    handleSaveImportedDoc,
    // Wiki — アーカイブ・ゴミ箱のエントリは UI 表示・グラフから除外する
    // （ファイル本体は残るので、リンクや regenerate からは引き続き透過解決できる）
    wikiFiles: visibleWikiFiles,
    allWikiFiles: wikiFiles,
    wikiMetas,
    activeWikiKind,
    setActiveWikiKind,
    handleOpenWikiFile,
    handleSaveWikiFile,
    reloadWikiPagesFromStorage,
    handleDeleteWikiFile,
    handleRelinkClaimToTopics,
    handleReturnToArchive,
    handleRestoreManyMediaFromTrash,
    handleCreateWikiFile,
    // Skill
    skillFiles,
    skillMetas,
    handleOpenSkillFile,
    handleSaveSkillFile,
    handleDeleteSkillFile,
    handleResetSystemSkill,
    handleSwitchKnowledgeSchemaLanguage,
    getKnowledgeSchemaPrompt,
    handleCreateSkillFile,
    handleUpdateSkillMeta,
  };
}
