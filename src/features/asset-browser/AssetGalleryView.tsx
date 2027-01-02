// アセットギャラリービュー（メインエリアに表示）
// メディアタイプ別にサムネイル一覧を表示、ノート紐付き・削除に対応

import type { MaterialFocus } from "./pdf-quote-anchor";
import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { safeExternalHref } from "../../lib/safe-href";
import { DIALOG_LAYER } from "@/ui/z-layers";
import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Image, Video, Volume2, FileText, Paperclip, Play, Link, ExternalLink, Plus, LayoutGrid, List as ListIcon, Bot, MoreHorizontal, Download, Images, Loader2, ScanText, Folder, Share2, Pencil, Type, BookMarked, MessagesSquare, File as FileIcon, Trash2 } from "lucide-react";
import { BulkActionBar, type BulkAction } from "@/ui/bulk-action-bar";
import { UNFILED_PATH } from "../note-context/folder-tree-model";
import { aggregateNoteContexts, noteContextHue, addNoteContext, removeNoteContext, replaceNoteContext } from "../note-context/context-tags";
import { ContextTagPicker } from "../note-context/ContextTagPicker";
import { ContextBadge } from "../note-context/ContextBadge";
import {
  assetFolderValues,
  commonOwnFolders,
  resolveAssetFolders,
  type NoteFolderLookup,
} from "./asset-folders";
import { FilterPopup, type FilterOption } from "@/ui/filter-popup";
import { useT } from "../../i18n";
import { useTrustBulkAction } from "../source-trust/use-trust-bulk-action";
import { MediaTrustMark } from "../source-trust/ItemTrustMark";
import { ensureAiGate, withoutAiExcludedMedia } from "../source-trust/ai-gate";
import { getActiveProvider } from "../../lib/storage/registry";
import { thumbnailUrlFor, useInView } from "./thumbnail-source";
import { DataSummaryLine, DataThumbnail } from "./data-thumbnail";
import { keepListed, useRangeSelect } from "../../hooks/use-range-select";
import { formatDateTime } from "../../lib/format-datetime";
import { phraseHitsBySource, useLexicalStatus, type BestHit } from "../lexical-search";
import { materialListDate, materialSourceDateSortKey, type DocumentKind, type EditMediaContexts, type MediaIndex, type MediaIndexEntry, type MediaType } from "./media-index";
import { canCountPages, canExtractTitle, hasPageCountFailed } from "./document-info";
import { BulkTitleRenameDialog } from "./bulk-title-rename-dialog";
import { buildVersionGroups } from "./material-versions";
import { getFaviconUrl, canExtractEmbeddedImages, hasExtractedImages, documentKindOf, persistOcrTextPatch, isLocalPreviewRef, isPptxEntry, isFilelessMediaEntry, isTrashedMedia, withFreshUrlMeta } from "./media-index";
import { usePptxCover } from "./pptx-cover";
import { canOpenInApp, openInApp, openInAppFailureKey } from "./open-in-app";
import { matchesAllTokens, sourceInfoSearchText, formatSourceLine } from "./source-info-text";
import { DELIMITED_FILE_ACCEPT } from "../data-import/file-kind";
import {
  runOcrForImage,
  runBulkOcr,
  OcrToast,
  queueAiReadByUser,
  getAiReadQueueState,
  subscribeAiReadQueue,
  type AiReadQueueState,
  type OcrToastState,
} from "../media-ocr";
import { isSourceLookupTarget, runBulkSourceLookup, type BulkSourceLookupProgress } from "./source-info-bulk";
import { readEntryBytes } from "./read-entry-bytes";
import { startPreviewBackfill, usePreviewImage } from "./preview-image";
import { Favicon } from "./favicon";
import { isLinkedEntry, isPlaceUrl } from "../linked-files/link-url";
import { displayTypeOf, displayMimeOf, isInMediaList } from "../linked-files/display-type";
import type { LinkState } from "../linked-files/linked-entry";
import { LinkedBadge, LinkStateBadge } from "../linked-files/LinkStateBadge";
import { linkFilesErrorNotice, linkFilesNotice, type LinkFilesOutcome } from "../linked-files/link-notice";
import { useLinkStates } from "../linked-files/use-link-states";
import { isTauri } from "../../lib/platform";
import { MaterialSidePeek } from "./MaterialSidePeek";
import type { MaterialStepSource } from "./MaterialStepsSection";
import { MaterialFullView, type MaterialFullTab } from "./MaterialFullView";
import { MemoChip, canHoverDevice } from "./MemoChip";
import { AssetMemoPopover } from "./AssetMemoPopover";
import type { EditMemoHandler } from "./MemoEditor";
import { filterMemosByAsset } from "./AssetMemosSection";
import { countMemosByAsset, noteRefsByAsset } from "./asset-memo-counts";
import { AiAssistantProvider } from "../ai-assistant/store";
import type { KnowledgeKindLookup } from "./asset-graph-panel";
import type { CitationSource } from "./SelectionPill";
import { UrlBookmarkModal } from "./UrlBookmarkModal";
import { MediaPickerModal } from "./MediaPickerModal";
import { useIsDesktop } from "../../hooks/use-media-query";
import { useResponsiveColumns } from "../../hooks/use-responsive-columns";
import { tableMinWidth } from "../../lib/responsive-columns";
import { buildAssetListColumnPlan } from "./asset-list-columns";
import { IntakeReceptacle, toIntakeFiles, type IntakeFile, type IntakeSelectionExtra, type IntakeSource } from "../intake";
import { listSearchInputProps } from "@/hooks/use-list-search-hotkey";
import { runFullExit } from "./asset-back";
import type { ExcelToCalcResult } from "../excel-calc/types";

type SortKey = "uploadedAt" | "sourceDate" | "name" | "usedIn" | "pageCount";

/**
 * ページ数が無い「—」にどの理由を出すか。
 * 数えない種類 → 読もうとして読めなかった → まだ順番が来ていない、の順に見る。
 */
function pageCountMissingReasonKey(entry: MediaIndexEntry): string {
  if (!canCountPages(entry)) return "asset.pageCountNotCountable";
  if (hasPageCountFailed(entry.fileId)) return "asset.pageCountUnreadable";
  return "asset.pageCountPending";
}

/** 参照を数えているあいだの窓を出すまでの待ち。すぐ終わるときに点滅させない */
const COUNTING_DIALOG_DELAY_MS = 300;

/** key が同じまま delay 経ったら true。key が null のあいだは false */
function useStillPending(key: unknown, delay: number): boolean {
  const [shownFor, setShownFor] = useState<unknown>(null);
  useEffect(() => {
    if (key === null) {
      setShownFor(null);
      return;
    }
    const timer = setTimeout(() => setShownFor(key), delay);
    return () => clearTimeout(timer);
  }, [key, delay]);
  return key !== null && shownFor === key;
}

/** 窓を出すまでのあいだ、ほかの操作を受け付けない見えない幕 */
function PendingBlocker() {
  return <div className={`fixed inset-0 ${DIALOG_LAYER}`} aria-busy="true" data-testid="delete-pending" />;
}

type BulkDeleteRequest = {
  targets: MediaIndexEntry[];
  refNoteCount: number;
  extra: number | null;
};

// 削除確認ダイアログ。
// ノート（usedIn）または版スナップショットから参照されている素材は、削除ではなく
// アーカイブ（一覧から隠すが既存の表示は生かす）を推奨する。
function DeleteConfirmDialog({
  fileName,
  usedInCount,
  snapshotRefCount,
  templateRefCount = 0,
  onConfirm,
  onArchive,
  onCancel,
  deleting,
}: {
  fileName: string;
  /** この素材を使っているノート数（本文への挿入と引用のつながり） */
  usedInCount: number;
  /** この素材を参照している版スナップショット数（null = 集計中） */
  snapshotRefCount: number | null;
  /** この素材を本文に持つ個人テンプレート数（null = 集計中。省略時は 0） */
  templateRefCount?: number | null;
  onConfirm: () => void;
  /** アーカイブ確定（未指定なら従来の削除のみの2択） */
  onArchive?: () => void;
  onCancel: () => void;
  deleting: boolean;
}) {
  const t = useT();
  const counting = snapshotRefCount === null || templateRefCount === null;
  // -1 は数えられなかった。使われているかもしれないので、参照がある扱いにする
  const countFailed = !counting && (snapshotRefCount < 0 || templateRefCount < 0);
  const hasRefs =
    countFailed || usedInCount > 0 || (snapshotRefCount ?? 0) > 0 || (templateRefCount ?? 0) > 0;
  const showArchive = Boolean(onArchive) && !counting && hasRefs;
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4">
        <h3 className="text-sm font-semibold text-foreground mb-2">
          {showArchive ? t("asset.archiveRecommendTitle") : t("asset.deleteConfirmTitle")}
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          {counting
            ? t("asset.countingSnapshots")
            : countFailed
              ? t("asset.deleteConfirmRefsUnknown", { name: fileName, noteCount: String(usedInCount) })
              : showArchive
              ? (templateRefCount ?? 0) > 0
                ? t("asset.archiveRecommendMessageWithTemplates", {
                    name: fileName,
                    noteCount: String(usedInCount),
                    snapshotCount: String(snapshotRefCount ?? 0),
                    templateCount: String(templateRefCount ?? 0),
                  })
                : t("asset.archiveRecommendMessage", {
                    name: fileName,
                    noteCount: String(usedInCount),
                    snapshotCount: String(snapshotRefCount ?? 0),
                  })
              : t("asset.deleteConfirmMessage", { name: fileName })}
        </p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={deleting}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {counting ? t("asset.stopCounting") : t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            disabled={deleting || counting}
            data-testid="delete-to-trash"
            className={
              showArchive
                ? "px-3 py-1.5 text-xs rounded border border-destructive/60 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                : "px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
            }
          >
            {deleting ? t("asset.deleting") : t("asset.moveToTrash")}
          </button>
          {showArchive && (
            <button
              onClick={onArchive}
              disabled={deleting}
              className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              {t("asset.archive")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// 一括削除確認ダイアログ — 影響を受けるノート数を表示
function BulkDeleteConfirmDialog({
  count,
  refNoteCount,
  extraCount,
  onConfirm,
  onCancel,
  deleting,
}: {
  count: number;
  refNoteCount: number;
  /** どのノートにも無いが版・個人テンプレートで使う素材の件数（null = 集計中、-1 = 数えられなかった） */
  extraCount: number | null;
  onConfirm: () => void;
  onCancel: () => void;
  deleting: boolean;
}) {
  const t = useT();
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4">
        <h3 className="text-sm font-semibold text-foreground mb-2">
          {t("asset.bulkDeleteConfirmTitle")}
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          {extraCount === null ? (
            t("asset.countingSnapshots")
          ) : (
            <>
              {refNoteCount > 0
                ? t("asset.bulkDeleteConfirmMessage", {
                    count: String(count),
                    refCount: String(refNoteCount),
                  })
                : t("asset.bulkDeleteConfirmMessageNoRef", { count: String(count) })}
              {extraCount > 0 && <span className="block mt-2">{t("asset.bulkDeleteExtraRefs", { extraCount: String(extraCount) })}</span>}
              {extraCount < 0 && <span className="block mt-2">{t("asset.bulkDeleteRefsUnknown")}</span>}
            </>
          )}
        </p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={deleting}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {extraCount === null ? t("asset.stopCounting") : t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            disabled={deleting || extraCount === null}
            className="px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
          >
            {deleting ? t("asset.deleting") : t("asset.moveToTrash")}
          </button>
        </div>
      </div>
    </div>
  );
}

// 画像サムネイル: local-media:// URL を Blob URL に変換して表示
function ImageThumbnail({ entry, compact = false }: { entry: MediaIndexEntry; compact?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  // 画面に入ってから読む。縮小版があればそれを使う（原寸の往復で WebView を膨らませない）
  const [ref, inView] = useInView<HTMLDivElement>();

  useEffect(() => {
    if (!inView) return;
    const provider = getActiveProvider();
    const fileId = provider.extractFileId(entry.thumbnailUrl);
    if (!fileId) {
      // Google Drive 等: URL をそのまま使う
      setSrc(entry.thumbnailUrl);
      return;
    }
    let cancelled = false;
    thumbnailUrlFor(provider, fileId, entry.mimeType)
      .then((url) => { if (!cancelled) setSrc(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [entry.thumbnailUrl, entry.mimeType, inView]);

  const wrapperCls = compact
    ? "w-10 h-10 flex items-center justify-center rounded bg-muted overflow-hidden shrink-0"
    : "w-full h-40 flex items-center justify-center bg-muted";
  // 画像は必ず wrapper div の中に入れる。裸の <img> だと preflight の
  // img{max-width:100%} が効き、list 表示で列幅 0 のときサムネが 0px に潰れる。
  const imgCls = compact ? "w-full h-full object-cover" : "w-full h-full object-contain";
  const iconSize = compact ? 16 : 32;

  return (
    <div ref={ref} className={wrapperCls}>
      {src ? (
        <img src={src} alt={entry.name} className={imgCls} loading="lazy" />
      ) : (
        <Image size={iconSize} className="text-muted-foreground" />
      )}
    </div>
  );
}

// 動画サムネイル: Intersection Observer で画面内に入ったときだけ Blob URL を取得
function VideoThumbnail({ entry, compact = false }: { entry: MediaIndexEntry; compact?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [visible, setVisible] = useState(false);

  // 画面内に入ったら visible = true（200px 手前で先読み）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setVisible(true); observer.disconnect(); } },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // visible になったら Blob URL を取得
  useEffect(() => {
    if (!visible) return;
    const fileId = getActiveProvider().extractFileId(entry.url);
    if (!fileId || !videoRef.current) return;

    let cancelled = false;
    getActiveProvider().getMediaBlobUrl(fileId).then((blobUrl) => {
      if (cancelled || !videoRef.current) return;
      videoRef.current.src = blobUrl;
      videoRef.current.load();
    }).catch(() => {});

    return () => { cancelled = true; };
  }, [entry.url, visible]);

  const wrapperCls = compact
    ? "relative w-10 h-10 rounded bg-muted overflow-hidden shrink-0"
    : "relative w-full h-40 bg-muted overflow-hidden";
  const iconSize = compact ? 16 : 32;
  const playSize = compact ? 14 : 24;

  return (
    <div ref={containerRef} className={wrapperCls}>
      <video
        ref={videoRef}
        preload="metadata"
        muted
        playsInline
        onLoadedData={() => setLoaded(true)}
        className={`w-full h-full ${compact ? "object-cover" : "object-contain"} ${loaded ? "" : "opacity-0"}`}
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Video size={iconSize} className="text-muted-foreground" />
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center text-white/80 bg-black/20 pointer-events-none">
        <Play size={playSize} fill="currentColor" />
      </span>
    </div>
  );
}

// URL ブックマークサムネイル: favicon + ドメイン表示
function UrlThumbnail({ entry, compact = false }: { entry: MediaIndexEntry; compact?: boolean }) {
  const domain = entry.urlMeta?.domain ?? "";
  // hero はローカルにキャッシュした data URL だけ。og:image / leadImage の remote URL は
  // 描画に使わない（カードを描くたびに配信元へ GET が飛ぶため）。無ければ favicon。
  const hero = usePreviewImage(entry);
  const [heroFailed, setHeroFailed] = useState(false);
  const showHero = hero && !heroFailed;

  if (compact) {
    return (
      <div className="w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0 overflow-hidden">
        {showHero ? (
          <img
            src={hero}
            alt=""
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
          />
        ) : (
          <Favicon domain={domain} url={entry.url} iconUrl={entry.urlMeta?.faviconUrl} className="w-5 h-5 rounded" />
        )}
      </div>
    );
  }
  if (showHero) {
    return (
      <div className="w-full h-40 bg-muted overflow-hidden">
        <img
          src={hero}
          alt={entry.name}
          className="w-full h-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setHeroFailed(true)}
        />
      </div>
    );
  }
  return (
    <div className="w-full h-40 flex flex-col items-center justify-center gap-2 bg-muted px-3">
      <Favicon domain={domain} url={entry.url} iconUrl={entry.urlMeta?.faviconUrl} className="w-8 h-8 rounded" />
      <span className="text-[10px] text-muted-foreground truncate max-w-full">{domain}</span>
    </div>
  );
}

// PowerPoint のサムネイル: ファイルに保存されている表紙（1 枚目の縮小画像）。
// 画面に入ってから読む。縮小画像が無いファイル・読み込み中はクリップのアイコンのまま
function PptxCoverThumbnail({ entry, compact = false }: { entry: MediaIndexEntry; compact?: boolean }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const cover = usePptxCover(entry, inView);
  const cls = compact
    ? "w-10 h-10 flex items-center justify-center rounded bg-muted overflow-hidden shrink-0"
    : "w-full h-40 flex items-center justify-center bg-muted overflow-hidden";
  return (
    <div ref={ref} className={cls}>
      {cover ? (
        <img src={cover} alt="" className="w-full h-full object-contain" />
      ) : (
        <Paperclip size={compact ? 16 : 32} className="text-muted-foreground" />
      )}
    </div>
  );
}

// 一覧の行・カードのダブルクリック: デスクトップ版のドキュメント（Word / Excel / PowerPoint など）は
// 既定のアプリで開く（Finder やエクスプローラーと同じ感覚）。1 回目のクリックでピークも開くので、
// プレビューを見ながらアプリが立ち上がる。ほかの素材とブラウザ版では何もしない。
// ダブルクリックで名前の文字が選択されたままにならないよう、選択は外す。
// 開けなかったときは onFail に文言キーを渡す（Rust が断った種類は専用の文言）。
function openInAppOnDoubleClick(
  entry: MediaIndexEntry,
  onFail: (key: "asset.openInAppBlocked" | "asset.openInAppFailed") => void,
) {
  if (!canOpenInApp(entry)) return;
  window.getSelection()?.removeAllRanges();
  openInApp(entry).catch((err) => {
    console.error("[asset-gallery] アプリで開けませんでした:", err);
    onFail(openInAppFailureKey(err));
  });
}

// 共通サムネイルディスパッチ（gallery/list 両用）
function MediaThumbnail({ entry, compact = false }: { entry: MediaIndexEntry; compact?: boolean }) {
  switch (entry.type) {
    case "image":
      return <ImageThumbnail entry={entry} compact={compact} />;
    case "video":
      return <VideoThumbnail entry={entry} compact={compact} />;
    case "audio": {
      const cls = compact
        ? "w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0"
        : "w-full h-40 flex items-center justify-center bg-muted";
      return <div className={cls}><Volume2 size={compact ? 16 : 32} className="text-muted-foreground" /></div>;
    }
    case "pdf": {
      const cls = compact
        ? "w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0"
        : "w-full h-40 flex items-center justify-center bg-muted";
      return <div className={cls}><FileText size={compact ? 16 : 32} className="text-muted-foreground" /></div>;
    }
    case "url":
      // リンクした素材（控えが壊れたものを含む）は favicon やプレビュー画像を取りに行かず、ファイルのアイコンを出す
      if (isPlaceUrl(entry.url)) {
        const cls = compact
          ? "w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0"
          : "w-full h-40 flex items-center justify-center bg-muted";
        return <div className={cls}><FileIcon size={compact ? 16 : 32} className="text-muted-foreground" /></div>;
      }
      return <UrlThumbnail entry={entry} compact={compact} />;
    case "data":
      return <DataThumbnail entry={entry} variant={compact ? "compact" : "card"} />;
    case "document":
      if (isPptxEntry(entry)) return <PptxCoverThumbnail entry={entry} compact={compact} />;
      return <div className={compact
        ? "w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0"
        : "w-full h-40 flex items-center justify-center bg-muted"}><Paperclip size={compact ? 16 : 32} className="text-muted-foreground" /></div>;
    default: {
      const cls = compact
        ? "w-10 h-10 flex items-center justify-center rounded bg-muted shrink-0"
        : "w-full h-40 flex items-center justify-center bg-muted";
      return <div className={cls}><Paperclip size={compact ? 16 : 32} className="text-muted-foreground" /></div>;
    }
  }
}

type GalleryMemoChipProps = {
  /** この素材に付いたメモの件数 */
  count: number;
  /** 小窓を開いている（0 件でも印を濃く出し続ける） */
  active: boolean;
  /** 押したとき。起点の印を渡す（小窓の置き場所） */
  onOpen: (entry: MediaIndexEntry, anchor: HTMLElement) => void;
};

/**
 * 素材一覧（カード・行）のメモの印。1 件以上は常に出し、0 件は行・カードに載せたとき（または選択中）だけ
 * 薄く出す（hover は CSS の group-hover。多数の行で hover のたびに状態を更新しない）。
 * タッチ端末では 0 件の印を出さない。カードの開く・チェックの選択・行の範囲選択とぶつからないよう、
 * 押した操作は親に伝えない。
 */
function GalleryMemoChip({
  entry,
  selected,
  count,
  active,
  onOpen,
}: GalleryMemoChipProps & { entry: MediaIndexEntry; selected: boolean }) {
  const t = useT();
  const [canHover] = useState(canHoverDevice);
  return (
    <span
      className="inline-flex shrink-0"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <MemoChip
        count={count}
        visible={count > 0 || canHover}
        hoverReveal
        active={active || selected}
        chipId={`gallery:${entry.fileId}`}
        label={count > 0 ? t("memoAnchor.chipCount", { count: String(count) }) : t("memoAnchor.chipWrite")}
        usage={t("memoAnchor.chipUsage")}
        onClick={(e) => onOpen(entry, e.currentTarget)}
      />
    </span>
  );
}

/**
 * 版の数の印（「3 版」）。版が 2 つ以上ある素材の、一覧に出ている最新の版に付く。
 * 古い版は一覧に出さないので、ここが「前の版がある」ことの唯一の手がかりになる
 */
function VersionCountBadge({ count, className = "" }: { count: number; className?: string }) {
  const t = useT();
  return (
    <span
      data-testid="material-version-count"
      className={`inline-flex shrink-0 items-center rounded-full border border-border bg-background/90 px-1.5 text-[11px] leading-[18px] tabular-nums text-foreground ${className}`}
      data-tooltip={t("asset.versions.countTip")}
    >
      {t("asset.versions.count", { n: String(count) })}
    </span>
  );
}

// メディアカードコンポーネント
function MediaCard({
  entry,
  index,
  selected,
  showCheckbox,
  onCheckboxMouseDown,
  onMouseEnter,
  onDelete,
  onOpenDetail,
  onOpenInAppFailed,
  memo,
  linkState,
  versionCount = 1,
}: {
  entry: MediaIndexEntry;
  /** リンクした素材の状態（useLinkStates の結果）。「変わりなし」以外のときだけ印を出す */
  linkState?: LinkState;
  /** この素材のまとまりにある版の数（2 以上で印を出す） */
  versionCount?: number;
  /** filtered 内での位置。範囲選択（useRangeSelect）が行番号として使う */
  index: number;
  /** このタイルが選択中か */
  selected: boolean;
  /** 何か 1 件でも選択中か。選択中は全タイルのチェックボックスを出しっぱなしにする */
  showCheckbox: boolean;
  onCheckboxMouseDown: (e: ReactMouseEvent, index: number) => void;
  /** ドラッグ範囲選択の伸長。list 行の onRowMouseEnter と同じ役割 */
  onMouseEnter: (index: number) => void;
  onDelete: (entry: MediaIndexEntry) => void;
  onOpenDetail: (entry: MediaIndexEntry) => void;
  /** ダブルクリックで「アプリで開く」に失敗したとき（文言キーを渡す） */
  onOpenInAppFailed: (key: "asset.openInAppBlocked" | "asset.openInAppFailed") => void;
  /** メモの印。渡さなければ（メモの入口が無い文脈）出さない */
  memo?: GalleryMemoChipProps;
}) {
  const t = useT();
  // サムネ自体が中身を物語る素材はホバー時のみ名前を出す。
  // それ以外（PDF / 音声 / hero なし URL / その他）はアイコンだけだと
  // 情報量がゼロなので、ファイル名を常時表示する。
  // hero の有無は同期的に判る previewImage 参照で決める（実体の読み出しは非同期なので、
  // 読めてから判定するとカードの高さが描画途中で変わる）
  const hasVisualThumbnail =
    entry.type === "image" ||
    entry.type === "video" ||
    (entry.type === "url" && isLocalPreviewRef(entry.urlMeta?.previewImage));
  const sourceLine = formatSourceLine(entry.sourceInfo, t("asset.sourceEtAl"));

  return (
    <div
      className={`border rounded-md bg-background hover:border-primary/40 transition-colors group relative overflow-hidden ${
        selected ? "border-primary" : "border-border"
      }`}
      onMouseEnter={() => onMouseEnter(index)}
    >
      {/* 左上チェックボックス（list 行の td と同じ作法）。
          未選択かつ非ホバーのときだけ消してサムネを邪魔しない。
          input 自体は pointer-events-none にして、mousedown を包む要素で拾う
          （距離ゼロでも即トグル + そのままドラッグで範囲選択に入るため） */}
      <div
        className={`gph-touch-show gph-touch-target absolute top-2 left-2 z-10 cursor-pointer transition-opacity ${
          selected || showCheckbox ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
        data-tooltip={t("asset.dragToRangeSelect")}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => onCheckboxMouseDown(e, index)}
      >
        <input
          type="checkbox"
          checked={selected}
          readOnly
          tabIndex={-1}
          className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
        />
      </div>

      {/* 右上アクション群。ホバーで出る操作（URL を開く・削除）の右に、メモの印を置く
          （印は 1 件以上なら常に見える。操作が出入りしても印の位置は変わらない）。
          フォーカスで出すのはキーボード操作のときだけ（focus-visible）。focus-within だと、
          カードを押して詳細を開いたあとも、マウスを外しても操作が出たまま残る */}
      <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
        <div className="gph-touch-show gph-touch-actions flex items-center gap-1 opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 transition-opacity">
          {entry.type === "url" && !isLinkedEntry(entry) && (
            (() => {
              const href = safeExternalHref(entry.url);
              return href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="gph-touch-target bg-background/80 hover:bg-background text-muted-foreground hover:text-primary rounded-full w-5 h-5 flex items-center justify-center transition-colors"
              data-tooltip={t("asset.urlOpen")}
              aria-label={t("asset.urlOpen")}
            >
              <ExternalLink size={12} />
            </a>
              ) : null;
            })()
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(entry); }}
            className="gph-touch-target bg-background/80 hover:bg-destructive hover:text-destructive-foreground rounded-full w-5 h-5 flex items-center justify-center text-xs transition-colors"
            data-tooltip={t("common.delete")}
            aria-label={t("common.delete")}
          >
            <Trash2 size={11} />
          </button>
        </div>
        {memo && <GalleryMemoChip entry={entry} selected={selected} {...memo} />}
      </div>

      {/* サムネイル（クリックでモーダル表示） */}
      <button
        onClick={() => onOpenDetail(entry)}
        onDoubleClick={() => openInAppOnDoubleClick(entry, onOpenInAppFailed)}
        className="relative block w-full cursor-pointer"
      >
        <MediaThumbnail entry={entry} />
        {versionCount > 1 && <VersionCountBadge count={versionCount} className="absolute right-1.5 bottom-1.5 z-10" />}
      </button>

      {hasVisualThumbnail ? (
        // ホバー時のファイル名オーバーレイ
        <div className={`absolute bottom-0 left-0 right-0 px-2 py-1.5 bg-gradient-to-t from-black/75 via-black/55 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none ${versionCount > 1 ? "pr-14" : ""}`}>
          <p className="text-xs font-medium text-white truncate" title={entry.name}>
            {entry.name}
          </p>
        </div>
      ) : (
        // ファイル名常時表示帯
        <div className="px-2 py-1.5 border-t border-border-subtle">
          <div className="flex items-baseline gap-1.5">
            <p className="text-xs font-medium text-foreground truncate min-w-0 flex-1" title={entry.name}>
              {entry.name}
            </p>
            <MediaTrustMark entry={entry} className="self-center" />
            {isLinkedEntry(entry) && <LinkedBadge />}
            {entry.pageCount !== undefined && (
              <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                {t("asset.pageCountShort", { count: String(entry.pageCount) })}
              </span>
            )}
          </div>
          {isLinkedEntry(entry) && linkState && linkState !== "ok" && (
            <div className="mt-1 flex min-w-0">
              <LinkStateBadge state={linkState} className="shrink min-w-0" />
            </div>
          )}
          {sourceLine && (
            <p className="text-[10px] text-muted-foreground truncate" title={sourceLine}>
              {sourceLine}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export type AssetGalleryViewProps = {
  mediaIndex: MediaIndex | null;
  mediaType: MediaType;
  /** AI が使えるか（バックエンド到達 + モデル登録済み）。false なら Full view の
   *  AI チャットタブ等を隠す。AI 系コールバック（onIngestMedia 等）の undefined
   *  ガードとは別に、Provider 経由で子の AI UI 表示を制御する。 */
  aiAvailable?: boolean;
  onBack: () => void;
  onNavigateNote: (noteId: string) => void;
  onDeleteMedia: (entry: MediaIndexEntry) => Promise<void>;
  /** ゴミ箱に移したあと 1 回呼ぶ（まとめて移したぶんは 1 回にまとめる。「元に戻す」を出す側が使う） */
  onMediaTrashed?: (entries: MediaIndexEntry[]) => void;
  /** 素材をアーカイブ（削除ダイアログの推奨アクション）。未指定なら従来の削除2択 */
  onArchiveMedia?: (entry: MediaIndexEntry) => void;
  /** 素材を参照している版スナップショット数のオンデマンド集計（削除ダイアログ用） */
  countSnapshotRefs?: (entry: MediaIndexEntry) => Promise<number>;
  /** 素材を本文に持つ個人テンプレート数のオンデマンド集計（削除ダイアログ用） */
  countTemplateRefs?: (entry: MediaIndexEntry) => Promise<number>;
  /** 一括削除用: 版か個人テンプレートで使っている素材の件数（版は 1 回だけ読む） */
  countExtraReferencedAssets?: (entries: MediaIndexEntry[]) => Promise<number>;
  onRenameMedia: (entry: MediaIndexEntry, newName: string) => Promise<void>;
  /**
   * 素材のフォルダ（noteContexts）を付け外しする。渡されたときだけ付与 UI を出す
   * （詳細のフォルダ行・一覧の行・一括）。ノートと同じフォルダ体系を共有する。
   * 値ではなく編集を渡すのは、続けて操作したときに古い値で上書きしないため。
   */
  onEditMediaContexts?: EditMediaContexts;
  /** ノート側で使われているフォルダ名（付与ピッカーの候補に混ぜる。体系を共有するため） */
  noteFolders?: readonly string[];
  /**
   * ノート id → そのノートのフォルダ。素材が使われているノートのフォルダを
   * 「その素材のフォルダ」として導出するために使う（保存はしない）。
   */
  noteFolderLookup?: NoteFolderLookup;
  /** URL ブックマーク登録コールバック（type === "url" のときのみ使用） */
  onAddUrlBookmark?: (entry: MediaIndexEntry) => void;
  /**
   * 置き場のファイルをリンクする（type === "url" のタブ・デスクトップ版のみ）。
   * 結果で「置き場の外のファイルだった」ときだけ、ここで知らせる。
   */
  onLinkPlaceFiles?: () => Promise<LinkFilesOutcome | null>;
  /** ファイル直接アップロード（image/video/audio/pdf/document、ノート非経由） */
  onUploadMedia?: (file: File) => Promise<string>;
  /** 投入口の受け皿から直接渡されたファイル群を取り込む（素材が 1 件も無いときの初回受け皿用） */
  onIntakeFiles?: (files: IntakeFile[], source: IntakeSource, extra?: IntakeSelectionExtra) => void;
  /** メディアから Knowledge を生成（URL/PDF 用） */
  onIngestMedia?: (entry: MediaIndexEntry) => void;
  /**
   * 選んだ素材をまとめて Knowledge 化する（一括ボタン用）。取り込み済みで変わっていない素材を
   * 外す判定は受け取った側で行う。未指定なら onIngestMedia を 1 件ずつ呼ぶ
   */
  onIngestMediaBulk?: (entries: MediaIndexEntry[]) => void;
  /** URL から PROV ラベル付きノートを生成する（URL エントリー限定） */
  onCreateProvNote?: (entry: MediaIndexEntry) => void;
  /** PDF を原文構成のまま UI 言語へ全文翻訳して 1 ノート化する（PDF 限定） */
  onTranslatePdf?: (entry: MediaIndexEntry) => void;
  /** アセットグラフの利用ノードクリックで、離脱せず右に SidePeek でノートを開く */
  onOpenNoteInSidePeek?: (noteId: string) => void;
  /** AI との会話の画面: ノートの題を引く（索引に無い・ゴミ箱は undefined） */
  noteTitleOf?: (noteId: string) => string | undefined;
  /** 素材を置いたステップと条件の一覧（省略時は出さない） */
  stepSource?: MaterialStepSource;
  /** 開くノートサイドピークの noteId。指定時は PDF を Full view にして右パネルの左に並べる */
  notePeekId?: string | null;
  /** notePeekId のノートサイドピーク要素を生成する（呼び出し側で SidePeek を組み立てる） */
  renderNotePeek?: (noteId: string) => ReactNode;
  /**
   * 与えられた URL/PDF が既に Knowledge 化されている場合の wiki ノート ID を返す。
   * 戻り値があれば MediaDetailModal は「In Knowledge」表示に切り替わる。
   */
  resolveKnowledgeWikiId?: (entry: MediaIndexEntry) => string | undefined;
  /**
   * メディアの team-shared 共有が成功したときに、media index へ sharedRef を反映する
   * コールバック（Phase 2b-media）。親側で saveMediaIndex 経由で永続化する。
   */
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: import("./media-index").MediaSharedRef) => Promise<void> | void;
  /**
   * 選択した素材をまとめてチームに共有する（ノート一覧の一括共有と同じ動線）。
   * デスクトップ・共有ルート・名前が揃っているときだけ親から渡される想定で、
   * 渡されなければ一括バーにボタンを出さない（単体メニュー側の無効化理由表示と役割分担）。
   */
  onBulkShare?: (fileIds: string[]) => void;
  /**
   * PDF アセットの各ページを画像化して画像アセットに登録するアクション。
   * 親側で pdf-image-extractor + handleUploadMedia を組み立てて渡す。
   */
  onExtractPdfPages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /** Word (.docx) 素材の埋め込み画像を子素材として抽出する */
  onExtractDocxImages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /**
   * PowerPoint (.pptx) / Excel (.xlsx) 素材を展開する（投入口の展開と同じ中身）。
   * まだ展開していない（`hasExpandedOffice` が false の）ときだけ素材の詳細に出す。
   */
  /** Excel 素材の式を読み、表と計算の規則のノートを作る（「計算をノートにする」） */
  onExcelToCalcNote?: (entry: MediaIndexEntry) => Promise<ExcelToCalcResult>;
  /** 動画から写真を取り出すダイアログを開く（動画の素材だけ） */
  onTakeVideoPhotos?: (entry: MediaIndexEntry) => void;
  onExpandOffice?: (
    entry: MediaIndexEntry,
    onProgress?: (done: number, total: number) => void,
  ) => Promise<{ derived: number; skipped: number }>;
  /**
   * Knowledge ノートの kind 別色を出すためのルックアップ。
   * 渡されない場合はフォールバック色で描画。
   */
  getKnowledgeKind?: KnowledgeKindLookup;
  /**
   * 親（note-app）からフォーカスしたい素材を指定する。
   * 例: ノートのグラフから画像ノードをクリック → そのアセットを Full view で開く。
   * mediaType と組み合わせて使う前提（mediaType=entry.type に切替えられた直後を想定）。
   * 渡されると AssetGalleryView 内部の detailEntry / detailFullMode に反映し、
   * 反映後に onFocusConsumed を呼んで親側の state をクリアする。
   */
  focusFileId?: string | null;
  focusFullMode?: boolean;
  /** 検索から来たとき、サイドピークの PDF で見せる場所（focusFileId と一緒に渡す） */
  focusAt?: MaterialFocus;
  /** 全画面で開くときに右パネルで出す面（素材ピークの印から来たとき） */
  focusFullTab?: MaterialFullTab;
  /**
   * focusFileId をノートから開いたか（本文の画像のダブルクリック・ノート側のサイドピークの ⤢）。
   * true で全画面にしたときだけ、全画面を閉じる操作（解除・×・Esc）が onExitFullToNote を呼ぶ。
   * 一覧の中から全画面にした場合は今までどおり一覧に戻る。
   */
  focusFromNote?: boolean;
  /**
   * ノートから開いた全画面を閉じるときの「ノートへ戻る」。戻る操作をしたら true を返す。
   * false（戻れない・未接続）のときは従来どおり一覧（サイドピーク）に戻す。
   */
  onExitFullToNote?: () => boolean;
  onFocusConsumed?: () => void;
  /**
   * 「一覧に戻せ」というシグナル。値が変わるたびに開きっぱなしの SidePeek / Full view を
   * 畳んで一覧表示へ戻す。note-app の closeAllViews から渡される。
   * 素材タイプの切替は mediaType 変化で畳めるが、**同じタイプを押し直した場合**は
   * mediaType も変わらず再マウントもされないため、親から畳む手段がこれしかない
   * （例: ドキュメントを Full view で開いた状態でサイドバーの「ドキュメント」を押す →
   * 従来は無反応に見えていた）。
   */
  backToListSeq?: number;
  /**
   * PDF text-layer の選択を新規メモとして保存する。
   * note-app から渡される。AssetGalleryView はノートを開かないため、
   * 引用は「メモに保存」の 1 ステップに揃えた（後でメモピッカーから任意のノートに引用できる）。
   */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /** URL Reader で表示中の記事画像を Graphium の画像アセットとして保存する（note-app から渡される） */
  onSaveImageAsAsset?: (imageUrl: string, sourceEntry: MediaIndexEntry) => Promise<void>;
  /** Memos タブ用のキャプチャインデックス */
  captureIndex?: import("../mobile-capture").CaptureIndex | null;
  /** 素材を使っているノートの数を、今あるノートだけにするため */
  noteIndex?: { notes: ReadonlyArray<{ noteId: string; deletedAt?: string }> } | null;
  /** Memos タブからメモを削除 */
  onDeleteMemo?: (memoId: string) => void;
  /** メモの書き直し（オプション）。失敗したら reject する */
  onEditMemo?: EditMemoHandler;
  /**
   * Memos タブの入力欄から、対象素材に紐づくメモを直接追加する。
   * 親側で sourceAsset の付与・トースト等を行う。
   */
  onCreateMemoForAsset?: (entry: MediaIndexEntry, text: string) => MemoCreateResult;
  /** 一覧のメモの小窓・サイドピークのメモの小窓で、メモの項目を押したとき（メモのピークを開く） */
  onOpenMemo?: (memoId: string) => void;
  /**
   * 全画面・サイドピークで見ている素材が変わったとき（閉じたら null）に呼ぶ。
   * ⌘⇧M（クイックメモ）が「いま見ている素材」に付くよう、親が付け先を決めるために使う
   */
  onViewingEntryChange?: (entry: MediaIndexEntry | null) => void;
  /**
   * フォルダ絞り込みポップアップの行を右クリック、または鉛筆アイコンで改名入口を開く。
   * 未指定なら両方とも出さない（従来どおりチェックボックスのみの絞り込み行）。
   * opts.initialMode が "rename" のときはメニューを経ずに直接入力欄を出す。
   */
  onFolderMenu?: (
    path: string,
    position: { top: number; left: number },
    opts?: { initialMode?: "menu" | "rename" },
  ) => void;
  /**
   * フォルダの改名が起きたことを親から知らせる。folderFilter に含まれていれば
   * 新しい名前へ差し替える（mediaIndex の変化からは自動追従しないため、
   * 改名の実行元である親が明示的に伝える最小実装）。
   * seq は同じ from/to の組み合わせでも変更を検知させたいときのキー。
   */
  renamedFolder?: { from: string; to: string; seq: number };
};

// 素材タイプごとの表示モード（gallery / list）。
// 画像・動画はサムネイルが情報になるのでギャラリー、それ以外（URL・PDF・
// ドキュメント・音声など）はサムネイルが判別の役に立たないのでリストを
// デフォルトにする。ユーザーがタイプ別にトグルした選択は localStorage に記憶する。
type AssetViewMode = "gallery" | "list";
const ASSET_VIEW_MODE_KEY = "graphium:assetViewModeByType";

function defaultViewModeFor(type: MediaType): AssetViewMode {
  return type === "image" || type === "video" ? "gallery" : "list";
}

function loadViewModeMap(): Partial<Record<MediaType, AssetViewMode>> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(ASSET_VIEW_MODE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// そのタイプの保存値（あれば）を優先し、無ければタイプ別デフォルトを返す
function resolveViewMode(type: MediaType): AssetViewMode {
  const stored = loadViewModeMap()[type];
  return stored === "gallery" || stored === "list" ? stored : defaultViewModeFor(type);
}

function persistViewMode(type: MediaType, mode: AssetViewMode): void {
  try {
    if (typeof localStorage === "undefined") return;
    const map = loadViewModeMap();
    map[type] = mode;
    localStorage.setItem(ASSET_VIEW_MODE_KEY, JSON.stringify(map));
  } catch {
    // no-op
  }
}

export function AssetGalleryView({
  mediaIndex,
  mediaType,
  aiAvailable = true,
  onBack,
  onNavigateNote,
  onDeleteMedia,
  onMediaTrashed,
  onArchiveMedia,
  countSnapshotRefs,
  countTemplateRefs,
  countExtraReferencedAssets,
  onRenameMedia,
  onEditMediaContexts,
  noteFolders,
  noteFolderLookup,
  onAddUrlBookmark,
  onLinkPlaceFiles,
  onUploadMedia,
  onIntakeFiles,
  onIngestMedia,
  onIngestMediaBulk,
  onCreateProvNote,
  onTranslatePdf,
  onOpenNoteInSidePeek,
  stepSource,
  noteTitleOf,
  notePeekId,
  renderNotePeek,
  resolveKnowledgeWikiId,
  onSharedRefUpdated,
  onBulkShare,
  onExtractPdfPages,
  onExtractDocxImages,
  onExpandOffice,
  onExcelToCalcNote,
  onTakeVideoPhotos,
  getKnowledgeKind,
  focusFileId,
  focusFullMode,
  focusAt,
  focusFullTab,
  focusFromNote,
  onExitFullToNote,
  onFocusConsumed,
  backToListSeq,
  onSaveSelectionAsMemo,
  onSaveImageAsAsset,
  captureIndex,
  noteIndex,
  onDeleteMemo,
  onEditMemo,
  onCreateMemoForAsset,
  onOpenMemo,
  onViewingEntryChange,
  onFolderMenu,
  renamedFolder,
}: AssetGalleryViewProps) {
  const t = useT();
  const [searchQuery, setSearchQuery] = useState("");
  // AI との会話は本文の言葉でも探す（全文の索引。入れた言葉がそのまま入っている会話だけ）
  const lexicalStatus = useLexicalStatus();
  const lexicalRevision = `${lexicalStatus.generation}:${lexicalStatus.documents}:${lexicalStatus.state}`;
  const conversationBodyHits = useMemo(
    () => (mediaType === "conversation" && searchQuery.trim() ? phraseHitsBySource(searchQuery, ["asset"]) : new Map<string, BestHit>()),
    // lexicalRevision は索引の変化を拾うための依存
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mediaType, searchQuery, lexicalRevision],
  );
  const [sortKey, setSortKey] = useState<SortKey>("uploadedAt");
  const [sortAsc, setSortAsc] = useState(false);
  // Documents タブのサブフィルタ（All / PDF / Word / Excel / PowerPoint）
  const [docFilter, setDocFilter] = useState<"all" | DocumentKind>("all");
  // フォルダでの絞り込み（ノートと同じ体系。UNFILED_PATH は「フォルダに入っていない素材」）
  const [folderFilter, setFolderFilter] = useState<string[]>([]);
  // 改名されたフォルダが絞り込み中に入っていたら、新しい名前へ追従させる。
  // mediaIndex の書き換えは非同期のため、renamedFolder を明示的に受け取って置換する。
  useEffect(() => {
    if (!renamedFolder) return;
    // 本人だけでなく子（from/ で始まるもの）も改名されるので、同じ規則で置き換える
    const { from, to } = renamedFolder;
    const rewrite = (v: string) => (v === from ? to : v.startsWith(from + "/") ? to + v.slice(from.length) : v);
    setFolderFilter((prev) => (prev.some((v) => rewrite(v) !== v) ? prev.map(rewrite) : prev));
  }, [renamedFolder]);
  // 素材が属するフォルダ（自分で付けたもの + 使われているノートのフォルダ）を求める。
  // 参照表が渡らない文脈（Storybook など）では自分で付けた分だけになる。
  const emptyLookup = useMemo(() => new Map<string, readonly string[]>(), []);
  const foldersOf = useCallback(
    (entry: MediaIndexEntry) => resolveAssetFolders(entry, noteFolderLookup ?? emptyLookup),
    [noteFolderLookup, emptyLookup],
  );
  const [folderFilterOpen, setFolderFilterOpen] = useState(false);
  // 選択した素材へのフォルダ付与（ノート一覧の一括付与と同じ ContextTagPicker）
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignPos, setAssignPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  // 一覧の行から 1 件だけフォルダを付け外しするピッカー（ノート一覧のフォルダ列と同じ）
  const [rowFolderPicker, setRowFolderPicker] = useState<{
    fileId: string;
    pos: DropdownPosition;
  } | null>(null);
  const [folderFilterPos, setFolderFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const folderFilterBtnRef = useRef<HTMLButtonElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaIndexEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [detailEntry, setDetailEntry] = useState<MediaIndexEntry | null>(null);
  // サイドピーク中に「Open in full」を押すとフルスクリーンオーバーレイ化
  const [detailFullMode, setDetailFullMode] = useState(false);
  // いま見ている素材（全画面・サイドピーク）を親へ伝える（⌘⇧M の付け先）。閉じたら null
  const onViewingEntryChangeRef = useRef(onViewingEntryChange);
  onViewingEntryChangeRef.current = onViewingEntryChange;
  useEffect(() => {
    onViewingEntryChangeRef.current?.(detailEntry);
  }, [detailEntry]);
  useEffect(() => () => onViewingEntryChangeRef.current?.(null), []);
  // URL 素材の題・説明は、開いたあとに取れることがある（YouTube）。開いている控えにも映す
  useEffect(() => {
    setDetailEntry((cur) => withFreshUrlMeta(cur, mediaIndex));
  }, [mediaIndex]);
  // 一覧（カード・行）のメモの小窓。開いているのは 1 つだけ（素材の fileId と起点の印）
  const [memoPopover, setMemoPopover] = useState<{ fileId: string; anchor: HTMLElement } | null>(null);
  // いまの全画面がノートから開かれたものか。閉じる操作でノートへ戻るかの判断に使う。
  // 全画面を抜ける・別の素材へ切り替える・一覧に戻るときに必ず下ろす
  const [fullFromNote, setFullFromNote] = useState(false);
  // 全画面を開いたときに右パネルで出す面。全画面の初回描画でだけ読まれる
  // （MaterialFullView は素材ごとに作り直されるので、開くたびに入れ直す）
  const [fullTab, setFullTab] = useState<MaterialFullTab | undefined>(undefined);
  // 検索から開いた素材で見せる場所（その素材のときだけ使う）
  const [peekFocus, setPeekFocus] = useState<{ fileId: string; focus: MaterialFocus } | null>(null);
  // サイドバーで別の素材タイプ（Images / PDFs / URLs ...）に切り替えたら
  // 開きっぱなしの SidePeek / Full view を必ず畳む。
  // これを忘れると、Full view 中はその素材が固定描画され続けてサイドバーが効かなく見える。
  useEffect(() => {
    setDetailEntry(null);
    setDetailFullMode(false);
    setFullFromNote(false);
    // タブ切替時に Documents サブフィルタもリセット
    setDocFilter("all");
  }, [mediaType]);

  // 親（note-app の closeAllViews）から「一覧に戻せ」と言われたら畳む。
  // 同じ素材タイプを押し直したときは mediaType が変わらず上の effect が走らないため、
  // seq の変化で検知する。これが無いと Full view のまま
  // 「サイドバーの素材カテゴリを押しても無反応」になる。
  // 初回マウント時も 1 度走るが detailEntry は null なので無害。
  // focus 反映（下の effect）より前に置く: 素材ピークの最大化は
  // closeAllViews() → setActiveAssetType() → setFocusedMaterial() の順で来るので、
  // declaration 順で「畳んでから開く」を保証する。
  useEffect(() => {
    if (backToListSeq === undefined) return;
    setDetailEntry(null);
    setDetailFullMode(false);
    setFullFromNote(false);
  }, [backToListSeq]);
  // この修正より前に登録された URL ブックマークは hero 画像をローカルに持たない。
  // ギャラリーを開いたタイミングで少しずつ後追い取得する（セッション 1 回・件数と
  // 間隔で絞る）。取れなければ favicon 表示のままで、remote URL は描かない。
  useEffect(() => {
    startPreviewBackfill(mediaIndex);
  }, [mediaIndex]);

  // 親から focusFileId が降ってきたら、その entry を SidePeek / Full view で開く。
  // ノートのグラフから画像ノードクリック → このアセットを Full view で表示、の経路。
  // mediaType 変更直後に走るので、上の clear useEffect の後に置く（declaration 順）。
  useEffect(() => {
    if (!focusFileId || !mediaIndex) return;
    const target = mediaIndex.media.find((m) => m.fileId === focusFileId);
    if (!target) {
      // 見つからない（削除済み等）。consumed として親をクリアする。
      onFocusConsumed?.();
      return;
    }
    setDetailEntry(target);
    setPeekFocus(focusAt ? { fileId: target.fileId, focus: focusAt } : null);
    setDetailFullMode(focusFullMode ?? false);
    setFullTab(focusFullMode ? focusFullTab : undefined);
    setFullFromNote(Boolean(focusFullMode && focusFromNote));
    onFocusConsumed?.();
  }, [focusFileId, focusFullMode, focusFullTab, focusFromNote, focusAt, mediaIndex, onFocusConsumed]);

  // ノートサイドピークを開くときは PDF を Full view にする（右パネルの左に並べるため）。
  // MaterialSidePeek にはノートピークを並べる場所が無いため。
  useEffect(() => {
    if (notePeekId && detailEntry && !detailFullMode) {
      setDetailFullMode(true);
    }
  }, [notePeekId, detailEntry, detailFullMode]);
  // デスクトップはサイドピークを inline（flex 兄弟）で並べてギャラリーをリフローさせ、
  // モバイルは従来どおり overlay（portal fixed）で被せる — エディタ画面と同じ方針
  const isDesktop = useIsDesktop();
  const [showUrlModal, setShowUrlModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docxInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  // ビュー切替（gallery / list）— 素材タイプごとに既定値と選択を持つ
  const [viewMode, setViewMode] = useState<AssetViewMode>(() => resolveViewMode(mediaType));
  // タブ（mediaType）切替時は、そのタイプの保存値（無ければタイプ別デフォルト）に追従する
  useEffect(() => {
    setViewMode(resolveViewMode(mediaType));
  }, [mediaType]);
  // ユーザーが明示的にトグルしたときだけ、そのタイプの選択を保存する
  const changeViewMode = useCallback(
    (mode: AssetViewMode) => {
      setViewMode(mode);
      persistViewMode(mediaType, mode);
    },
    [mediaType],
  );
  // 複数選択（gallery / list 共通）
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // 一括削除の確かめ中の内容。extra は版・テンプレートだけで使う件数（null = 集計中、-1 = 失敗）
  const [bulkDelete, setBulkDelete] = useState<BulkDeleteRequest | null>(null);
  // いま有効な集計。やめた・画面を離れたあとに届いた結果は捨てる
  const bulkRequestRef = useRef<BulkDeleteRequest | null>(null);
  useEffect(() => () => {
    bulkRequestRef.current = null;
  }, []);
  // ファイル内のタイトルで一括改名するダイアログの対象（開いた時点の選択で固定）
  const [bulkTitleTargets, setBulkTitleTargets] = useState<MediaIndexEntry[] | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkExtracting, setBulkExtracting] = useState(false);
  // 一括 OCR の進捗（何件目まで終わったか）。null なら実行していない。
  const [bulkOcr, setBulkOcr] = useState<{ done: number; total: number } | null>(null);
  // 一括 OCR の右下トースト（自動 OCR と同じ見た目）。ボタンの進捗表示だけだと、
  // 詰まったのか終わったのか分からない
  const [bulkOcrToast, setBulkOcrToast] = useState<OcrToastState>(null);
  // 一括「DOI から補完」の進捗（実行中だけ）と、終わったあとに数秒出す結果
  const [bulkSource, setBulkSource] = useState<BulkSourceLookupProgress | null>(null);
  const [bulkSourceResult, setBulkSourceResult] = useState<BulkSourceLookupProgress | null>(null);
  useEffect(() => {
    if (!bulkSourceResult) return;
    const timer = setTimeout(() => setBulkSourceResult(null), 8000);
    return () => clearTimeout(timer);
  }, [bulkSourceResult]);

  // ダブルクリックで「アプリで開く」に失敗したときの通知（数秒で消える）
  const [openInAppFailure, setOpenInAppFailure] = useState<
    "asset.openInAppBlocked" | "asset.openInAppFailed" | null
  >(null);
  useEffect(() => {
    if (!openInAppFailure) return;
    const timer = setTimeout(() => setOpenInAppFailure(null), 6000);
    return () => clearTimeout(timer);
  }, [openInAppFailure]);

  // 素材の削除に失敗したときの通知（数秒で消える）。全画面でも出すので deleteConfirmDialog と一緒に描く
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!deleteFailure) return;
    const timer = setTimeout(() => setDeleteFailure(null), 8000);
    return () => clearTimeout(timer);
  }, [deleteFailure]);

  // 「置き場のファイルをリンク」の結果の通知（数秒で消える）
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!linkNotice) return;
    const timer = setTimeout(() => setLinkNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [linkNotice]);
  const handleLinkPlaceFiles = useCallback(async () => {
    if (!onLinkPlaceFiles) return;
    try {
      const outcome = await onLinkPlaceFiles();
      if (outcome) setLinkNotice(linkFilesNotice(outcome, mediaType, t));
    } catch (err) {
      setLinkNotice(linkFilesErrorNotice(err, t));
    }
  }, [onLinkPlaceFiles, t, mediaType]);

  // 「置き場のファイルをリンク」ボタン（デスクトップ版のみ）。URL の一覧と、ファイルの種類ごとの一覧で同じ見た目
  const linkPlaceFileButton =
    onLinkPlaceFiles && isTauri() && ["url", "image", "document", "data", "video", "audio"].includes(mediaType) ? (
      <button
        onClick={() => void handleLinkPlaceFiles()}
        className="flex items-center gap-1 px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors whitespace-nowrap shrink-0"
      >
        <FileIcon size={12} />
        {t("linkedFile.add")}
      </button>
    ) : null;

  // ⋯ ハンバーガーメニュー（Documents タブ用）
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  // 単一素材のダウンロード（共通ヘルパー）
  // 注意: getMediaBlobUrl は既にキャッシュ済みの blob: URL を返す（local/server-fs プロバイダ）。
  // それを更に fetch → blob → createObjectURL すると同じデータを 2 重にメモリへ載せて
  // 大きいファイルでブラウザがフリーズする。同一オリジン (blob:) なら直接 a.download に渡す。
  // 外部 URL (Drive CDN 等) の場合のみ fetch 経由の fallback を使う。
  const downloadEntry = useCallback(async (entry: MediaIndexEntry) => {
    if (isFilelessMediaEntry(entry)) return;
    const provider = getActiveProvider();
    const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
    const blobUrl = await provider.getMediaBlobUrl(fileId);

    let href = blobUrl;
    let createdObjectUrl: string | null = null;
    if (!blobUrl.startsWith("blob:")) {
      // 外部 URL: download 属性が効かないので一度 fetch して objectURL を作る
      const res = await fetch(blobUrl);
      const blob = await res.blob();
      href = URL.createObjectURL(blob);
      createdObjectUrl = href;
    }

    const a = document.createElement("a");
    a.href = href;
    a.download = entry.name || "download";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    if (createdObjectUrl) {
      setTimeout(() => URL.revokeObjectURL(createdObjectUrl!), 1000);
    }
  }, []);

  const acceptByType: Record<MediaType, string> = {
    image: "image/*",
    video: "video/*",
    audio: "audio/*",
    pdf: "application/pdf",
    url: "",
    // Documents タブは PDF + Word/Excel/PowerPoint を受ける
    document: ".docx,.doc,.xlsx,.xls,.pptx,.ppt,.pdf",
    // 装置の生データ。ここに置いた素材は本文へ挿入するときに
    // 取り込みダイアログを通って表になる
    data: DELIMITED_FILE_ACCEPT,
    // memo は transient なピーク専用タイプ（アップロード経路には現れない）
    memo: "",
    // AI との会話はファイルのアップロードでは入らない（取り込みの入口から入る）
    conversation: "",
    other: "",
  };

  const handleFilePicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      const input = e.target;
      if (!files || files.length === 0 || !onUploadMedia) return;
      setUploading(true);
      try {
        for (const file of Array.from(files)) {
          // onUploadMedia が返すのは保存先 URL（fileId ではない）。
          // media-index は fileId で引くので、ここで URL から取り出す。
          const url = await onUploadMedia(file);
          if (!file.type.startsWith("image/")) continue;
          const fileId = getActiveProvider().extractFileId(url);
          if (!fileId) continue;
          // 画像はその場で文字も読み取る。後から一括 OCR もできるが、
          // 入れた時点で読めていれば検索にすぐ乗る。読み取りは手元の File から
          // 直接行う（保存先 URL の解決を待たずに済む）。
          try {
            const result = await runOcrForImage(file);
            await persistOcrTextPatch(fileId, result.text, result.altText ?? "");
          } catch (err) {
            // 読めなくてもアップロード自体は成功しているので流す
            console.warn("[asset-gallery] アップロード時の OCR に失敗:", file.name, err);
          }
        }
      } catch (err) {
        console.error("メディアアップロード失敗:", err);
        alert(t("asset.uploadFailed"));
      } finally {
        setUploading(false);
        // 選んだ input（PDF 用 / Word 用どちらでも）の値を戻し、同じファイルを選び直せるようにする
        input.value = "";
      }
    },
    [onUploadMedia, t]
  );

  // 右上の「アップロード」「PDF を追加」「Word を追加」で選んだファイルは投入口（IntakeModal）の
  // 経路に渡す。ここで自前ループを回すと、進捗が見えない・1 件の失敗で残りが止まる・
  // デスクトップでウィンドウを隠すと WebView ごと止まる、の 3 つが揃ってしまう。
  // 投入口は進捗バー・結果レポート・待ち行列・holdBackgroundWork を持ち、画像・動画・音声・
  // データ・PDF・Office を素材として登録し、画像の文字読み取りは終了後に裏で順に走り、
  // Office の展開まで行うので、機能は欠けない。
  // onIntakeFiles が無い呼び出し元（Storybook 等）は従来の直接アップロードに落ちる
  const handlePickedFiles = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      if (!onIntakeFiles) {
        void handleFilePicked(e);
        return;
      }
      onIntakeFiles(toIntakeFiles(files), "files");
      // 同じファイルを選び直せるように値を戻す
      e.target.value = "";
    },
    [onIntakeFiles, handleFilePicked],
  );

  // ページ数の並び替えはドキュメントタブだけ。他のタブへ移ったら日付順に戻す
  useEffect(() => {
    if (mediaType !== "document" && sortKey === "pageCount") {
      setSortKey("uploadedAt");
      setSortAsc(false);
    }
  }, [mediaType, sortKey]);

  // 同じ列なら向きを反転、別の列なら既定の向きにする。
  // setSortKey の updater の中で setSortAsc を呼ぶと、StrictMode の二重実行で反転が打ち消される
  const handleSort = useCallback((key: SortKey) => {
    if (key === sortKey) {
      setSortAsc((a) => !a);
      return;
    }
    setSortKey(key);
    setSortAsc(key === "name"); // 名前はデフォルト昇順、日付・ページ数はデフォルト降順
  }, [sortKey]);

  // タイプ別にフィルタ + 検索 + ソート
  // Documents タブには PDF も含める（UI 上の統合。内部 type は維持）。
  // docFilter が "all" 以外のときは、その種類（旧形式を含む）だけに絞る。
  // 版のまとまり（revisionOf でつながった素材）。一覧には最新の版だけを出し、古い版は畳む
  const versionGroups = useMemo(() => buildVersionGroups(mediaIndex?.media ?? []), [mediaIndex]);

  // 素材の使用先（本文への挿入と、引用のつながり）。一覧の「参照」と削除の確認が同じものを見る
  const noteRefs = useMemo(
    () => noteRefsByAsset(captureIndex, mediaIndex?.media, noteIndex),
    [captureIndex, mediaIndex, noteIndex],
  );

  const filtered = useMemo(() => {
    if (!mediaIndex) return [];
    let result = mediaIndex.media.filter((m) => {
      if (m.archivedAt) return false;
      if (versionGroups.olderIds.has(m.fileId)) return false;
      // リンクした素材は拡張子から決めた種類の一覧に並べる（索引の type は "url" のまま）
      if (!isInMediaList(m, mediaType)) return false;
      if (mediaType === "document" && docFilter !== "all") {
        return documentKindOf({ type: displayTypeOf(m), mimeType: displayMimeOf(m) }) === docFilter;
      }
      return true;
    });
    // フォルダ絞り込み（OR・小文字比較）。ノート一覧の文脈フィルタと同じ規則にそろえる
    if (folderFilter.length > 0) {
      const wantsUnfiled = folderFilter.includes(UNFILED_PATH);
      const set = new Set(
        folderFilter.filter((c) => c !== UNFILED_PATH).map((c) => c.toLowerCase()),
      );
      result = result.filter((m) => {
        // 導出込み。ノートに貼っただけの素材も、そのノートのフォルダで拾える。
        // 版のある素材は、畳んだ版のフォルダでも拾う（前の版を貼ったノートのフォルダで探せるように）
        const all = (versionGroups.versionsOf.get(m.fileId) ?? [m]).flatMap((v) =>
          assetFolderValues(v, noteFolderLookup ?? emptyLookup),
        );
        if (wantsUnfiled && all.length === 0) return true;
        return all.some((c) => set.has(c.trim().toLowerCase()));
      });
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(
        (m) =>
          conversationBodyHits.has(m.fileId) ||
          m.name.toLowerCase().includes(q) ||
          // 畳んだ古い版の名前でも、最新の版が引っかかるようにする
          (versionGroups.versionsOf.get(m.fileId)?.some((v) => v.name.toLowerCase().includes(q)) ?? false) ||
          (noteRefs.get(m.fileId)?.some((u) => u.noteTitle.toLowerCase().includes(q)) ?? false) ||
          m.urlMeta?.domain?.toLowerCase().includes(q) ||
          m.urlMeta?.description?.toLowerCase().includes(q) ||
          (m.type === "url" && m.url.toLowerCase().includes(q)) ||
          // 出どころ情報（著者・年・発行元・DOI）。名前などと合わせた語の組み合わせでも引ける
          matchesAllTokens(
            [m.name, m.urlMeta?.domain, m.urlMeta?.description, m.type === "url" ? m.url : "", sourceInfoSearchText(m.sourceInfo)]
              .filter(Boolean)
              .join(" "),
            q,
          )
      );
    }
    return [...result].sort((a, b) => {
      // ページ数: 数えられていない素材は昇順・降順どちらでも末尾に置く
      if (sortKey === "pageCount") {
        const pa = a.pageCount;
        const pb = b.pageCount;
        if (pa === undefined && pb === undefined) return 0;
        if (pa === undefined) return 1;
        if (pb === undefined) return -1;
        return sortAsc ? pa - pb : pb - pa;
      }
      let cmp = 0;
      if (sortKey === "uploadedAt") {
        cmp = new Date(materialListDate(a)).getTime() - new Date(materialListDate(b)).getTime();
      } else if (sortKey === "sourceDate") {
        // 資料の日付（無ければ一覧の日付で補う）。保存形は文字列の順が時間の順
        cmp = materialSourceDateSortKey(a).localeCompare(materialSourceDateSortKey(b));
      } else if (sortKey === "usedIn") {
        cmp = (noteRefs.get(a.fileId)?.length ?? 0) - (noteRefs.get(b.fileId)?.length ?? 0);
      } else {
        cmp = a.name.localeCompare(b.name);
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [mediaIndex, versionGroups, mediaType, searchQuery, conversationBodyHits, sortKey, sortAsc, docFilter, folderFilter, noteFolderLookup, emptyLookup, noteRefs]);

  // 資料の日付の列は、表示中のどの素材にも付いていないときは出さない（ノート一覧と同じ）。
  // ただし資料の日付で並べている間は出しておく（絞り込みで列と矢印だけ消え、並びだけ残るのを避ける）
  const hasSourceDateColumn = sortKey === "sourceDate" || filtered.some((m) => !!m.sourceDate);
  // 狭い枠では補助の列から隠して、行の削除を画面の中に残す
  const columnPlan = buildAssetListColumnPlan({
    hasPageCount: mediaType === "document",
    hasSourceDate: hasSourceDateColumn,
    sortKey,
  });
  const cols = useResponsiveColumns(columnPlan);

  // リンクした素材の状態（表示中の分を 1 回でまとめて見る。デスクトップ版でなければ呼ばない）
  const linkStates = useLinkStates(filtered);

  // フォルダ絞り込みの選択肢。いま見ている種類の素材に実際に付いているものだけ出す
  // （空振りする候補を並べない）。未分類は件数が 1 件以上あるときだけ足す。
  const folderFilterOptions = useMemo<FilterOption[]>(() => {
    if (!mediaIndex) return [];
    const inScope = mediaIndex.media.filter((m) => {
      if (m.archivedAt || versionGroups.olderIds.has(m.fileId)) return false;
      return isInMediaList(m, mediaType);
    });
    // 絞り込みと同じく、畳んだ版のフォルダも含めて数える
    const groupFolders = (m: MediaIndexEntry) => [
      ...new Set(
        (versionGroups.versionsOf.get(m.fileId) ?? [m]).flatMap((v) => assetFolderValues(v, noteFolderLookup ?? emptyLookup)),
      ),
    ];
    const counts = aggregateNoteContexts(inScope.map((m) => ({ noteContexts: groupFolders(m) })));
    const options: FilterOption[] = counts.map(({ value, count }) => ({
      value,
      label: value,
      count,
      icon: (
        <span
          className="block w-2.5 h-2.5 rounded-full"
          style={{ backgroundColor: `hsl(${noteContextHue(value)} 45% 45%)` }}
        />
      ),
    }));
    const unfiled = inScope.filter((m) => groupFolders(m).length === 0).length;
    if (unfiled > 0) {
      options.push({ value: UNFILED_PATH, label: t("nav.unfiled"), count: unfiled });
    }
    return options;
  }, [mediaIndex, versionGroups, mediaType, t, noteFolderLookup, emptyLookup]);

  // その素材が属するフォルダ（自分で付けたもの + 使われているノートのフォルダ）。
  // 参照表が渡らない文脈（Storybook など）では自分で付けた分だけになる。
  // 付与ピッカーの候補。素材に付いているものと、ノート側のフォルダの両方から集める
  // （体系を共有しているので、ノートで使っているフォルダに素材も入れられるべき）。
  const assignSuggestions = useMemo(
    () =>
      aggregateNoteContexts([
        ...(mediaIndex?.media ?? []),
        ...(noteFolders ?? []).map((value) => ({ noteContexts: [value] })),
      ]),
    [mediaIndex, noteFolders],
  );

  // Documents タブのサブフィルタ用件数
  const docCounts = useMemo(() => {
    const counts: Record<"all" | DocumentKind, number> = { all: 0, pdf: 0, word: 0, excel: 0, powerpoint: 0 };
    if (!mediaIndex) return counts;
    for (const m of mediaIndex.media) {
      if (m.archivedAt || versionGroups.olderIds.has(m.fileId)) continue;
      const shown = displayTypeOf(m);
      if (shown !== "document" && shown !== "pdf") continue;
      counts.all++;
      const kind = documentKindOf({ type: shown, mimeType: displayMimeOf(m) });
      if (kind) counts[kind]++;
    }
    return counts;
  }, [mediaIndex, versionGroups]);

  // 削除できた素材を返す（表示中の詳細を閉じるため）。失敗したら知らせて null を返す
  // （以前は黙ってダイアログが閉じ、素材が残ったことに気づけなかった）
  const handleDeleteConfirm = useCallback(async (): Promise<MediaIndexEntry | null> => {
    if (!deleteTarget) return null;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await onDeleteMedia(target);
      onMediaTrashed?.([target]);
      return target;
    } catch (err) {
      console.error("素材の削除に失敗:", err);
      setDeleteFailure(t("asset.deleteFailed", { name: target.name }));
      return null;
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }, [deleteTarget, onDeleteMedia, onMediaTrashed, t]);

  // 削除対象が決まったら、版スナップショット内の参照をオンデマンドで数える。
  // usedIn（ノート参照）は entry に同期値で載っているが、版は listFiles 外で
  // usedIn スキャンに含まれないため、ダイアログを開いた瞬間に走査する。
  // 件数は素材の id と組で持つ（前の素材の数を次の素材に当てないため）。-1 は数えられなかった
  const [snapshotCount, setSnapshotCount] = useState<{ fileId: string; count: number } | null>(null);
  useEffect(() => {
    if (!deleteTarget) {
      setSnapshotCount(null);
      return;
    }
    const { fileId } = deleteTarget;
    if (!countSnapshotRefs) {
      setSnapshotCount({ fileId, count: 0 });
      return;
    }
    let cancelled = false;
    setSnapshotCount(null);
    countSnapshotRefs(deleteTarget)
      .then((count) => {
        if (!cancelled) setSnapshotCount({ fileId, count });
      })
      .catch(() => {
        if (!cancelled) setSnapshotCount({ fileId, count: -1 });
      });
    return () => {
      cancelled = true;
    };
  }, [deleteTarget, countSnapshotRefs]);
  const snapshotRefCount =
    deleteTarget && snapshotCount?.fileId === deleteTarget.fileId ? snapshotCount.count : null;

  // 個人テンプレートからの参照も同じくオンデマンドで数える（テンプレートも usedIn の走査外）
  const [templateCount, setTemplateCount] = useState<{ fileId: string; count: number } | null>(null);
  useEffect(() => {
    if (!deleteTarget) {
      setTemplateCount(null);
      return;
    }
    const { fileId } = deleteTarget;
    if (!countTemplateRefs) {
      setTemplateCount({ fileId, count: 0 });
      return;
    }
    let cancelled = false;
    setTemplateCount(null);
    countTemplateRefs(deleteTarget)
      .then((count) => {
        if (!cancelled) setTemplateCount({ fileId, count });
      })
      .catch(() => {
        if (!cancelled) setTemplateCount({ fileId, count: -1 });
      });
    return () => {
      cancelled = true;
    };
  }, [deleteTarget, countTemplateRefs]);
  const templateRefCount =
    deleteTarget && templateCount?.fileId === deleteTarget.fileId ? templateCount.count : null;

  // 削除の入口。確かめている途中の対象があるあいだは差し替えない（黙って取り消さない）
  const requestDelete = useCallback((entry: MediaIndexEntry) => {
    setDeleteTarget((current) => current ?? entry);
  }, []);

  const handleArchiveConfirm = useCallback((): MediaIndexEntry | null => {
    if (!deleteTarget || !onArchiveMedia) return null;
    const target = deleteTarget;
    onArchiveMedia(target);
    setDeleteTarget(null);
    return target;
  }, [deleteTarget, onArchiveMedia]);

  // ── 複数選択（gallery / list 共通）──
  // タイプ／検索／ソートが変わったら選択をクリア。
  // 表示モード（viewMode）は入れない — 見せ方を変えただけで選んだものが消えるのは
  // 「同じ一覧を別の見せ方で見ている」という前提に反する
  useEffect(() => {
    setSelectedIds(new Set());
  }, [mediaType, searchQuery, sortKey, sortAsc]);
  // 表示中エントリーの順序付き ID（範囲選択用）
  const orderedIds = useMemo(() => filtered.map((e) => e.fileId), [filtered]);
  const range = useRangeSelect(orderedIds, selectedIds, setSelectedIds);
  // 一覧から外れた素材（絞り込み・別の画面での削除など）は選択からも外す。
  // 残すと、バーの件数と実際の対象がずれ、フォルダの付け外しは見えていない素材にも効く
  useEffect(() => {
    const kept = keepListed(selectedIds, orderedIds);
    if (kept !== selectedIds) setSelectedIds(kept);
  }, [orderedIds, selectedIds]);
  // 複数選択のバーの「AI の扱い…」（選んだ素材に「信頼できる／参照しない」をまとめて付ける）
  const selectedIdList = useMemo(() => [...selectedIds], [selectedIds]);
  const trustBulk = useTrustBulkAction(selectedIdList, "media");
  const allSelected = filtered.length > 0 && filtered.every((e) => selectedIds.has(e.fileId));
  const someSelected = selectedIds.size > 0;
  // 一覧のメモの印。件数は 1 回の集計で全素材分を数える（素材ごとに全メモを走査しない）。
  // 件数は素材の「メモ」タブと同じ集合。captureIndex が渡らない文脈・メモのピーク用エントリ・
  // 「読むだけで 0 件」の素材には出さない
  const memoCounts = useMemo(
    () => countMemosByAsset(captureIndex, mediaIndex?.media),
    [captureIndex, mediaIndex],
  );
  const toggleMemoPopover = useCallback((entry: MediaIndexEntry, anchor: HTMLElement) => {
    setMemoPopover((prev) => (prev?.fileId === entry.fileId ? null : { fileId: entry.fileId, anchor }));
  }, []);
  const memoChipFor = (entry: MediaIndexEntry): GalleryMemoChipProps | undefined => {
    if (!captureIndex || entry.type === "memo") return undefined;
    const count = memoCounts.get(entry.fileId) ?? 0;
    if (count === 0 && !onCreateMemoForAsset) return undefined;
    return { count, active: memoPopover?.fileId === entry.fileId, onOpen: toggleMemoPopover };
  };
  const memoPopoverEntry = memoPopover
    ? (mediaIndex?.media.find((m) => m.fileId === memoPopover.fileId) ?? null)
    : null;
  // 小窓の素材が一覧から消えた（削除・フィルター変更で起点が外れた）ら閉じる
  useEffect(() => {
    if (memoPopover && !memoPopoverEntry) setMemoPopover(null);
  }, [memoPopover, memoPopoverEntry]);
  // 小窓に渡すメモ。再描画（検索入力・範囲選択など）のたびに全走査しないよう、起点と索引が変わったときだけ作る
  const memoPopoverMemos = useMemo(
    () => (captureIndex && memoPopoverEntry ? filterMemosByAsset(captureIndex, memoPopoverEntry) : []),
    [captureIndex, memoPopoverEntry],
  );
  const toggleSelectAll = useCallback(() => {
    const ids = filtered.map((e) => e.fileId);
    if (ids.every((id) => selectedIds.has(id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(ids));
    }
  }, [filtered, selectedIds]);
  // 選択中のエントリーから影響を受けるノート数（重複除外）
  const selectedRefNoteCount = useMemo(() => {
    const noteIds = new Set<string>();
    for (const e of filtered) {
      if (!selectedIds.has(e.fileId)) continue;
      for (const u of noteRefs.get(e.fileId) ?? []) noteIds.add(u.noteId);
    }
    return noteIds.size;
  }, [filtered, selectedIds, noteRefs]);
  const runBulkDelete = useCallback(async (targets: MediaIndexEntry[]) => {
    if (targets.length === 0) return;
    setBulkDeleting(true);
    try {
      // 順次削除（並列だと mediaIndex の race が起きうる）。1 件失敗しても残りは続け、
      // 消せなかったものは選んだままにして件数を知らせる（以前は途中で黙って止まった）
      const failedIds = new Set<string>();
      const removed: MediaIndexEntry[] = [];
      for (const entry of targets) {
        try {
          await onDeleteMedia(entry);
          removed.push(entry);
        } catch (err) {
          console.error("素材の削除に失敗:", entry.fileId, err);
          failedIds.add(entry.fileId);
          continue;
        }
        // サイドピークで開いていた素材を消したら、ピークも閉じる（消えた素材を出し続けない）
        setDetailEntry((prev) => (prev?.fileId === entry.fileId ? null : prev));
      }
      setSelectedIds(failedIds);
      if (removed.length > 0) onMediaTrashed?.(removed);
      if (failedIds.size > 0) {
        setDeleteFailure(t("asset.bulkDeleteFailed", { count: String(failedIds.size) }));
      }
    } finally {
      setBulkDeleting(false);
      setBulkDelete(null);
    }
  }, [onDeleteMedia, onMediaTrashed, t]);

  // 一括削除の入口。ノートで使う素材が混ざれば確かめる。ノートに無い素材は版と
  // 個人テンプレートを調べ、使っていれば（調べられなければ）確かめる
  const requestBulkDelete = () => {
    if (bulkDeleting || bulkDelete) return;
    const targets = filtered.filter((e) => selectedIds.has(e.fileId));
    const unnoted = targets.filter((e) => (noteRefs.get(e.fileId)?.length ?? 0) === 0);
    const request: BulkDeleteRequest = { targets, refNoteCount: selectedRefNoteCount, extra: 0 };
    if (!countExtraReferencedAssets || unnoted.length === 0) {
      if (request.refNoteCount > 0) setBulkDelete(request);
      else void runBulkDelete(targets);
      return;
    }
    const counting = { ...request, extra: null };
    bulkRequestRef.current = counting;
    setBulkDelete(counting);
    const settle = (extra: number) => {
      if (bulkRequestRef.current !== counting) return;
      bulkRequestRef.current = null;
      if (extra === 0 && counting.refNoteCount === 0) {
        setBulkDelete(null);
        void runBulkDelete(targets);
      } else {
        setBulkDelete({ ...counting, extra });
      }
    };
    countExtraReferencedAssets(unnoted).then(settle, (err) => {
      console.warn("素材の参照の集計に失敗:", err);
      settle(-1);
    });
  };
  const cancelBulkDelete = () => {
    bulkRequestRef.current = null;
    setBulkDelete(null);
  };
  // ノートで使う素材が無いときの集計中は、長引くときだけ窓を出す
  const bulkQuietPending = bulkDelete !== null && bulkDelete.extra === null && bulkDelete.refNoteCount === 0;
  const bulkSlowPending = useStillPending(bulkQuietPending ? bulkDelete : null, COUNTING_DIALOG_DELAY_MS);

  // 一括 Knowledge 化（URL / PDF / Word）
  // onIngestMediaBulk（無ければ onIngestMedia）は内部でトーストキューに積む fire-and-forget。
  // 各エントリーは個別ジョブになり、受け取った側のキューで 1 件ずつ順に処理される
  // Documents タブも一括 Knowledge 化対象（中の PDF/Word は受け取った側で分岐）
  const bulkActionable = mediaType === "url" || mediaType === "pdf" || mediaType === "document";
  // AI との会話は知見だけ作れる（PROV ノートの生成は対象外）
  const bulkIngestable = bulkActionable || mediaType === "conversation";
  const handleBulkIngest = useCallback(() => {
    if (selectedIds.size === 0) return;
    const targets = filtered.filter((e) => selectedIds.has(e.fileId));
    if (onIngestMediaBulk) {
      onIngestMediaBulk(targets);
    } else if (onIngestMedia) {
      for (const entry of targets) onIngestMedia(entry);
    }
    setSelectedIds(new Set());
  }, [filtered, selectedIds, onIngestMedia, onIngestMediaBulk]);
  // 選択中の PDF / Word (.docx) / PowerPoint (.pptx)（ファイル内のタイトルを読める素材）
  const titleRenameTargets = useMemo(
    () => filtered.filter((e) => selectedIds.has(e.fileId) && canExtractTitle(e)),
    [filtered, selectedIds],
  );
  const handleBulkTitleApply = useCallback(
    async (items: { entry: MediaIndexEntry; newName: string }[]) => {
      // 順次改名（並列だと mediaIndex の race が起きうる）
      for (const { entry, newName } of items) {
        try {
          await onRenameMedia(entry, newName);
        } catch (err) {
          console.warn("タイトルでの名前変更に失敗:", entry.fileId, err);
        }
      }
      setSelectedIds(new Set());
    },
    [onRenameMedia],
  );
  const handleBulkCreateProvNote = useCallback(() => {
    if (!onCreateProvNote || selectedIds.size === 0) return;
    const targets = filtered.filter((e) => selectedIds.has(e.fileId));
    for (const entry of targets) {
      onCreateProvNote(entry);
    }
    setSelectedIds(new Set());
  }, [filtered, selectedIds, onCreateProvNote]);

  // 一括ダウンロード: 選択中の素材を順次保存（URL ブックマークは除外）
  const downloadableSelectedCount = useMemo(
    () =>
      filtered.filter((e) => selectedIds.has(e.fileId) && !isFilelessMediaEntry(e)).length,
    [filtered, selectedIds],
  );
  const handleBulkDownload = useCallback(async () => {
    const targets = filtered.filter((e) => selectedIds.has(e.fileId) && !isFilelessMediaEntry(e));
    if (targets.length === 0) return;
    setBulkDownloading(true);
    try {
      for (const entry of targets) {
        try {
          await downloadEntry(entry);
        } catch (err) {
          console.error("[asset-gallery] ダウンロード失敗:", entry.name, err);
        }
        // 連続するダウンロードプロンプトが抑制されないよう少し待つ
        await new Promise((r) => setTimeout(r, 200));
      }
    } finally {
      setBulkDownloading(false);
    }
  }, [downloadEntry, filtered, selectedIds]);

  // 一括埋め込み画像抽出: 選択中の PDF / Word (.docx) のうち、
  // まだ画像を抽出していないものだけを対象にする（重複抽出でゴミが増えるのを防ぐ）。
  const isBulkExtractTarget = useCallback(
    (e: MediaIndexEntry) =>
      canExtractEmbeddedImages(e) && !!mediaIndex && !hasExtractedImages(e, mediaIndex),
    [mediaIndex],
  );
  const extractableSelectedCount = useMemo(
    () => filtered.filter((e) => selectedIds.has(e.fileId) && isBulkExtractTarget(e)).length,
    [filtered, selectedIds, isBulkExtractTarget],
  );
  const handleBulkExtractImages = useCallback(async () => {
    const targets = filtered.filter(
      (e) => selectedIds.has(e.fileId) && isBulkExtractTarget(e),
    );
    if (targets.length === 0) return;
    setBulkExtracting(true);
    try {
      // 順次実行（各 entry が内部で画像を順次アップロードするため、並列だと
      // mediaIndex の race が起きうる）。個別の進捗トーストは各ハンドラ側に任せる。
      for (const entry of targets) {
        try {
          if (entry.type === "pdf" && onExtractPdfPages) {
            await onExtractPdfPages(entry, () => {});
          } else if (entry.type === "document" && onExtractDocxImages) {
            await onExtractDocxImages(entry, () => {});
          }
        } catch (err) {
          console.error("[asset-gallery] 画像抽出失敗:", entry.name, err);
        }
      }
      setSelectedIds(new Set());
    } finally {
      setBulkExtracting(false);
    }
  }, [filtered, selectedIds, isBulkExtractTarget, onExtractPdfPages, onExtractDocxImages]);

  // 一括 OCR（画像のみ）。選択した画像の文字を順に読み取り、素材側に保存する。
  // 順次実行なのは media-index の書き戻しが競合しないようにするため（一括削除・
  // 一括画像抽出と同じ理由）。OCR 自体も worker 1 つを直列で使う。
  // 既に読み取り済みの画像も対象に含める（選んだものは読み直す、が素直な期待）。
  const ocrableSelected = useMemo(
    () => filtered.filter((e) => selectedIds.has(e.fileId) && e.type === "image"),
    [filtered, selectedIds],
  );
  const handleBulkOcr = useCallback(async () => {
    if (ocrableSelected.length === 0) return;
    const total = ocrableSelected.length;
    setBulkOcr({ done: 0, total });
    let aborted = false;
    try {
      const result = await runBulkOcr(
        ocrableSelected.map((e) => ({ fileId: e.fileId, url: e.url, name: e.name })),
        {
          onProgress: (p) => {
            setBulkOcr({ done: total - p.running, total });
            setBulkOcrToast({ running: p.running, chars: p.chars, empty: p.empty, failed: p.failed });
          },
        },
      );
      aborted = result.aborted;
      if (!aborted) setSelectedIds(new Set());
    } finally {
      setBulkOcr(null);
    }
  }, [ocrableSelected]);

  // 選んだ画像を AI に読ませる（設定したモデルへ写真を送る。待ち行列はアプリに 1 本）。
  // 積んだら選択を外す。進みは待ち行列の状態から出す（ほかの画面で積んだ分も同じ数に入る）
  const [aiRead, setAiRead] = useState<AiReadQueueState>(getAiReadQueueState);
  useEffect(() => subscribeAiReadQueue(setAiRead), []);
  const handleBulkAiRead = useCallback(async () => {
    if (ocrableSelected.length === 0) return;
    try {
      await ensureAiGate();
    } catch {
      window.alert(t("trust.loadFailed"));
      return;
    }
    // 「参照しない」の素材は送らないので、外した件数を伝えてから残りを積む（送る直前にも readMaterialWithAi が見る）
    const sendable = withoutAiExcludedMedia(ocrableSelected);
    const skipped = ocrableSelected.length - sendable.length;
    if (sendable.length > 0) queueAiReadByUser(sendable.map((e) => ({ fileId: e.fileId, mimeType: e.mimeType })));
    setSelectedIds(new Set());
    if (skipped > 0) window.alert(t("trust.ingestSkipped", { count: String(skipped) }));
  }, [ocrableSelected, t]);

  // 一括「DOI から補完」。押したときだけ、選んだ素材の DOI を 1 件ずつ Crossref に送る。
  // 既に Crossref で補完済みの素材と、中を読んでも DOI の無かった PDF は対象にしない
  const sourceLookupTargets = useMemo(
    () => filtered.filter((e) => selectedIds.has(e.fileId) && isSourceLookupTarget(e)),
    [filtered, selectedIds],
  );
  const handleBulkSourceLookup = useCallback(async () => {
    if (sourceLookupTargets.length === 0 || bulkSource) return;
    setBulkSourceResult(null);
    try {
      const result = await runBulkSourceLookup(sourceLookupTargets, {
        readBytes: readEntryBytes,
        onProgress: (p) => setBulkSource(p),
      });
      setBulkSourceResult(result);
      setSelectedIds(new Set());
    } finally {
      setBulkSource(null);
    }
  }, [sourceLookupTargets, bulkSource]);

  // タイプ別の表示名
  const typeLabel = t(`asset.type.${mediaType}`);

  // 全画面を閉じる操作（解除・×・Esc）の入口。ノートから開いた全画面なら履歴を戻してノートへ帰り、
  // そうでなければ（一覧の中から開いた・戻れない）従来の畳み方（fallback）に任せる。
  // 戻る操作は非同期（popstate）で画面が替わるので、連打で 2 段戻らないよう先に印を下ろす
  const exitFull = (fallback: () => void) => {
    runFullExit({
      fromNote: fullFromNote,
      clearFromNote: () => setFullFromNote(false),
      exitToNote: onExitFullToNote,
      fallback,
    });
  };

  // 削除・アーカイブした素材を表示中なら、その表示を閉じる（消えた素材を出し続けない）。
  // 全画面なら通常の閉じ方（ノートから来たならノートへ戻る）に合わせる
  const closeDetailIfRemoved = (removed: MediaIndexEntry | null) => {
    if (!removed || detailEntry?.fileId !== removed.fileId) return;
    if (detailFullMode) {
      exitFull(() => {
        setDetailEntry(null);
        setDetailFullMode(false);
      });
    } else {
      setDetailEntry(null);
    }
  };

  // どこからも使われていない素材は、確かめずにゴミ箱へ移す（「元に戻す」で戻せる）。
  // 使われている素材と、数えられなかった素材は確認の窓を出す
  const usedInCount = deleteTarget ? (noteRefs.get(deleteTarget.fileId)?.length ?? 0) : 0;
  const deleteUnused =
    Boolean(deleteTarget) && usedInCount === 0 && snapshotRefCount === 0 && templateRefCount === 0;
  const counting = snapshotRefCount === null || templateRefCount === null;
  const autoDeletedRef = useRef<MediaIndexEntry | null>(null);
  useEffect(() => {
    if (!deleteTarget) {
      autoDeletedRef.current = null;
      return;
    }
    if (!deleteUnused || autoDeletedRef.current === deleteTarget) return;
    autoDeletedRef.current = deleteTarget;
    void handleDeleteConfirm().then(closeDetailIfRemoved);
    // 対象と「使われていない」の判定が変わったときだけ動かす
  }, [deleteTarget, deleteUnused]);

  // 削除確認ダイアログ。全画面ビューは下の早期 return でギャラリーを置き換えるので、
  // 両方の描画経路で同じものを出す（以前は一覧側にしか無く、全画面で削除を押しても何も起きなかった）
  // ノートで使っていない素材は、数え終わるまで（使っていなければ移し終わるまで）見えない幕だけにし、
  // 長引くときだけ「確認中」の窓を出す
  const quietPending = deleteUnused || (counting && usedInCount === 0);
  const slowPending = useStillPending(quietPending ? deleteTarget : null, COUNTING_DIALOG_DELAY_MS);
  const deleteConfirmDialog = !deleteTarget ? null : quietPending && !slowPending ? (
    <PendingBlocker />
  ) : (
    <DeleteConfirmDialog
      fileName={deleteTarget.name}
      usedInCount={usedInCount}
      snapshotRefCount={snapshotRefCount}
      templateRefCount={templateRefCount}
      onConfirm={async () => closeDetailIfRemoved(await handleDeleteConfirm())}
      onArchive={onArchiveMedia ? () => closeDetailIfRemoved(handleArchiveConfirm()) : undefined}
      onCancel={() => setDeleteTarget(null)}
      deleting={deleting || deleteUnused}
    />
  );
  // 削除に失敗したときの通知。ほかの通知（bottom-16 / 28 / 40）と重ならない段に出す
  const deleteFailureNotice = deleteFailure ? (
    <div
      className="gph-toast fixed bottom-52 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 shadow-lg pl-3 pr-3.5 py-1.5 text-xs text-foreground"
      role="alert"
      data-testid="delete-failure"
    >
      {deleteFailure}
    </div>
  ) : null;

  // Full view 中はギャラリーを完全に置き換える（左ナビは外側に残るので独立して見える）
  if (detailEntry && detailFullMode) {
    // 素材全画面ビューの AI チャットタブ用に、素材ビュー専用の AiAssistantProvider で
    // ラップする。ノート編集の Provider（ノートごとに分離）とは独立した会話ストアになる。
    // 会話は素材ごとに appdata へ保存される（asset-chat-store）ので、素材が変わったら
    // fileId を key にストアごと作り直す（前の素材の会話が次の素材のファイルへ
    // 書き込まれるのを防ぐ。ノート切替でサイドピークを remount するのと同じ理由）。
    return (
      <AiAssistantProvider key={detailEntry.fileId} aiAvailable={aiAvailable}>
      <MaterialFullView
        initialRightTab={fullTab}
        noteFolderLookup={noteFolderLookup}
        onEditFolders={onEditMediaContexts}
        folderSuggestions={assignSuggestions}
        entry={detailEntry}
        onClose={() =>
          exitFull(() => {
            setDetailEntry(null);
            setDetailFullMode(false);
          })
        }
        onToggleFull={() => exitFull(() => setDetailFullMode(false))}
        onNavigateNote={(noteId) => {
          setDetailEntry(null);
          setDetailFullMode(false);
          setFullFromNote(false);
          onNavigateNote(noteId);
        }}
        onRename={async (entry, newName) => {
          setDetailEntry({ ...entry, name: newName });
          await onRenameMedia(entry, newName);
        }}
        onIngest={onIngestMedia}
        onCreateProvNote={onCreateProvNote}
        onTranslatePdf={onTranslatePdf}
        onOpenNoteInSidePeek={onOpenNoteInSidePeek}
        stepSource={stepSource}
        noteTitleOf={noteTitleOf}
        noteSidePeek={notePeekId && renderNotePeek ? renderNotePeek(notePeekId) : null}
        knowledgeWikiNoteId={resolveKnowledgeWikiId?.(detailEntry)}
        onSharedRefUpdated={async (entry, sharedRef) => {
          setDetailEntry({ ...entry, sharedRef });
          if (onSharedRefUpdated) await onSharedRefUpdated(entry, sharedRef);
        }}
        onExtractPdfPages={onExtractPdfPages}
        onExtractDocxImages={onExtractDocxImages}
        onExpandOffice={onExpandOffice}
        onExcelToCalcNote={onExcelToCalcNote}
        onTakeVideoPhotos={onTakeVideoPhotos}
        mediaIndex={mediaIndex}
        getKnowledgeKind={getKnowledgeKind}
        onSwitchAsset={(nextEntry) => {
          // 別の素材へ移ったら「元のノートの画像」ではなくなる。閉じても一覧に戻す
          setFullFromNote(false);
          setDetailEntry(nextEntry);
        }}
        onDelete={requestDelete}
        onSaveSelectionAsMemo={onSaveSelectionAsMemo}
        onSaveImageAsAsset={onSaveImageAsAsset}
        captureIndex={captureIndex}
        onDeleteMemo={onDeleteMemo}
        onEditMemo={onEditMemo}
        onCreateMemo={
          onCreateMemoForAsset
            ? (text) => onCreateMemoForAsset(detailEntry, text)
            : undefined
        }
      />
      {deleteConfirmDialog}{deleteFailureNotice}
      </AiAssistantProvider>
    );
  }

  return (
    <div className="flex-1 flex overflow-hidden bg-background">
      {/* 一括 OCR の進行・結果トースト（fixed なのでレイアウトに影響しない） */}
      <OcrToast state={bulkOcrToast} />
      {/* 一括「DOI から補完」の結果（OCR のトーストと重ならないよう一段上に出す） */}
      {bulkSourceResult && (
        <div
          className="gph-toast fixed bottom-16 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-border bg-popover shadow-lg pl-3 pr-3.5 py-1.5 text-xs text-foreground"
          role="status"
        >
          <BookMarked size={13} className="text-muted-foreground shrink-0" />
          {t("asset.bulkSourceLookupDone", {
            filled: String(bulkSourceResult.filled),
            noDoi: String(bulkSourceResult.noDoi),
            notFound: String(bulkSourceResult.notFound),
            failed: String(bulkSourceResult.failed),
          })}
        </div>
      )}
      {/* 一括 DOI 補完の結果（bottom-16）と同時に出ても重ならないよう、さらに一段上に出す */}
      {openInAppFailure && (
        <div
          className="gph-toast fixed bottom-28 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 shadow-lg pl-3 pr-3.5 py-1.5 text-xs text-foreground"
          role="status"
        >
          {t(openInAppFailure)}
        </div>
      )}
      {linkNotice && (
        <div
          className="gph-toast fixed bottom-40 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 shadow-lg pl-3 pr-3.5 py-1.5 text-xs text-foreground"
          role="status"
          data-testid="link-notice"
        >
          {linkNotice}
        </div>
      )}
      {/* ギャラリー本体（縦 flex）。デスクトップでサイドピークが inline で並ぶと残り幅にリフローする */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* ヘッダー。サイドピークが並んで一覧が 300px 前後まで狭くなると（853px 幅で約 277px）、
            項目の合計（約 290px）が収まらず、右端の「アップロード」がピークの下に入る。
            収まらないときは、右寄せのボタンが次の行へ落ちる（下の検索バーの行と同じ作法） */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-6 py-4 border-b border-border">
          {/* サイドピークが inline で並んで狭くなっても縦折れしないよう nowrap にする */}
          <button
            onClick={onBack}
            className="gph-touch-target text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0"
          >
            {t("common.back")}
          </button>
          <h1 className="text-base font-semibold text-foreground whitespace-nowrap shrink-0">{typeLabel}</h1>
          <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
            {t("asset.count", { count: String(filtered.length) })}
          </span>
          {mediaType === "url" && onAddUrlBookmark && (
            <div className="ml-auto flex items-center gap-2 shrink-0">
              {/* 置き場のファイルをリンク（デスクトップ版のみ）。「URL を追加」の隣に並べる */}
              {linkPlaceFileButton}
              <button
                onClick={() => setShowUrlModal(true)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <Plus size={12} />
                {t("asset.urlAdd")}
              </button>
            </div>
          )}
          {mediaType === "document" && onUploadMedia && (
            <div className="ml-auto flex items-center gap-2 shrink-0">
            {linkPlaceFileButton}
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                disabled={uploading}
                className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                data-tooltip={t("common.menu")}
                aria-label={t("common.menu")}
              >
                <MoreHorizontal size={14} />
              </button>
              {menuOpen && (
                <div className="gph-touch-menu absolute right-0 top-full mt-1 w-60 bg-popover border border-border rounded-lg shadow-md py-1 z-50">
                  <button
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground"
                    onClick={() => { setMenuOpen(false); docxInputRef.current?.click(); }}
                    disabled={uploading}
                    data-tooltip={t("asset.uploadDocxHint")}
                  >
                    <Plus size={14} />
                    {uploading ? t("asset.uploading") : t("asset.uploadDocx")}
                  </button>
                  <button
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground"
                    onClick={() => { setMenuOpen(false); fileInputRef.current?.click(); }}
                    disabled={uploading}
                    data-tooltip={t("asset.uploadPdfHint")}
                  >
                    <Plus size={14} />
                    {uploading ? t("asset.uploading") : t("asset.uploadPdf")}
                  </button>
                  <div className="my-1 border-t border-border" />
                  <button
                    className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed"
                    onClick={() => { setMenuOpen(false); void handleBulkDownload(); }}
                    disabled={downloadableSelectedCount === 0 || bulkDownloading}
                    data-tooltip={
                      downloadableSelectedCount === 0
                        ? t("asset.downloadSelectedHint")
                        : undefined
                    }
                  >
                    <Download size={14} />
                    {bulkDownloading
                      ? t("asset.downloading")
                      : downloadableSelectedCount > 0
                        ? t("asset.downloadSelectedWithCount", { count: String(downloadableSelectedCount) })
                        : t("asset.downloadSelected")}
                  </button>
                </div>
              )}
              <input
                ref={docxInputRef}
                type="file"
                accept=".docx"
                multiple
                onChange={handlePickedFiles}
                className="hidden"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf"
                multiple
                onChange={handlePickedFiles}
                className="hidden"
              />
            </div>
            </div>
          )}
          {mediaType !== "url" && mediaType !== "document" && mediaType !== "conversation" && onUploadMedia && (
            <>
              {linkPlaceFileButton && <div className="ml-auto shrink-0">{linkPlaceFileButton}</div>}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className={`${linkPlaceFileButton ? "" : "ml-auto "}flex items-center gap-1 px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-60 whitespace-nowrap shrink-0`}
              >
                <Plus size={12} />
                {uploading ? t("asset.uploading") : t("asset.upload")}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept={acceptByType[mediaType]}
                multiple
                onChange={handlePickedFiles}
                className="hidden"
              />
            </>
          )}
        </div>


        {/* 検索バー + サブフィルタ + ソート */}
        <div className="px-6 py-2 border-b border-border flex items-center gap-3 flex-wrap">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            {...listSearchInputProps}
            placeholder={t("asset.search")}
            className="w-full max-w-xs text-xs px-3 py-1.5 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
          />
          {/* Documents タブのサブフィルタ。拡張子ではなく資料の種類で並べ、
              持っていない種類は出さない（選択中のものは 0 件になっても残す） */}
          {mediaType === "document" && (
            <div className="flex items-center gap-1 flex-wrap">
              {([
                { key: "all" as const, label: t("asset.docFilter.all"), count: docCounts.all },
                { key: "pdf" as const, label: t("asset.docFilter.pdf"), count: docCounts.pdf },
                { key: "word" as const, label: t("asset.docFilter.word"), count: docCounts.word },
                { key: "excel" as const, label: t("asset.docFilter.excel"), count: docCounts.excel },
                { key: "powerpoint" as const, label: t("asset.docFilter.powerpoint"), count: docCounts.powerpoint },
              ]).filter(({ key, count }) => key === "all" || count > 0 || docFilter === key).map(({ key, label, count }) => (
                <button
                  key={key}
                  onClick={() => setDocFilter(key)}
                  className={`px-2.5 py-1 text-[11px] rounded-full transition-colors ${
                    docFilter === key
                      ? "bg-primary/10 text-primary font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  {label}
                  <span className="ml-1.5 text-[10px]">{count}</span>
                </button>
              ))}
            </div>
          )}
          {/* フォルダ絞り込み。ノートと同じ体系なので、一覧の「フォルダ」列と同じ見え方にする */}
          {folderFilterOptions.length > 0 && (
            <button
              ref={folderFilterBtnRef}
              onClick={() => {
                const rect = folderFilterBtnRef.current?.getBoundingClientRect();
                if (rect) setFolderFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                setFolderFilterOpen((v) => !v);
              }}
              data-tooltip={t("nav.filterContexts")}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-full transition-colors ${
                folderFilter.length > 0
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
            >
              <Folder size={12} />
              <span>{t("nav.folders")}</span>
              {folderFilter.length > 0 && (
                <span className="text-[10px]">({folderFilter.length})</span>
              )}
            </button>
          )}
          <div className="flex items-center gap-1 ml-auto">
            {/* gallery モードの「すべて選択」。list は列ヘッダのチェックボックスが担う */}
            {viewMode === "gallery" && filtered.length > 0 && (
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
                aria-label={allSelected ? t("asset.deselectAll") : t("asset.selectAll")}
                data-tooltip={allSelected ? t("asset.deselectAll") : t("asset.selectAll")}
              />
            )}
            {/* ソートボタンは gallery モード専用（list モードは列ヘッダのクリックで揃える） */}
            {viewMode === "gallery" && (
              <>
                <button
                  onClick={() => handleSort("uploadedAt")}
                  className={`text-[11px] px-2 py-1 rounded transition-colors ${
                    sortKey === "uploadedAt"
                      ? "bg-primary/10 text-primary font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("asset.sortDate")}{sortKey === "uploadedAt" && (sortAsc ? " ↑" : " ↓")}
                </button>
                <button
                  onClick={() => handleSort("name")}
                  className={`text-[11px] px-2 py-1 rounded transition-colors ${
                    sortKey === "name"
                      ? "bg-primary/10 text-primary font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("asset.sortName")}{sortKey === "name" && (sortAsc ? " ↑" : " ↓")}
                </button>
                {hasSourceDateColumn && (
                  <button
                    onClick={() => handleSort("sourceDate")}
                    className={`text-[11px] px-2 py-1 rounded transition-colors ${
                      sortKey === "sourceDate"
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("nav.sourceDate")}{sortKey === "sourceDate" && (sortAsc ? " ↑" : " ↓")}
                  </button>
                )}
                {mediaType === "document" && (
                  <button
                    onClick={() => handleSort("pageCount")}
                    className={`text-[11px] px-2 py-1 rounded transition-colors ${
                      sortKey === "pageCount"
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("asset.sortPages")}{sortKey === "pageCount" && (sortAsc ? " ↑" : " ↓")}
                  </button>
                )}
              </>
            )}
            {/* ビュー切替 */}
            <div className="gph-touch-segment ml-2 inline-flex rounded border border-border overflow-hidden">
              <button
                onClick={() => changeViewMode("gallery")}
                data-tooltip={t("asset.viewGallery")}
                aria-label={t("asset.viewGallery")}
                aria-pressed={viewMode === "gallery"}
                className={`gph-touch-target px-2 py-1 transition-colors ${
                  viewMode === "gallery"
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <LayoutGrid size={12} />
              </button>
              <button
                onClick={() => changeViewMode("list")}
                data-tooltip={t("asset.viewList")}
                aria-label={t("asset.viewList")}
                aria-pressed={viewMode === "list"}
                className={`gph-touch-target px-2 py-1 transition-colors border-l border-border ${
                  viewMode === "list"
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ListIcon size={12} />
              </button>
            </div>
          </div>
        </div>

        {/* 一括アクションバー（gallery / list 共通。選択が 1 件でもあれば出す）。
            サイドピークが inline で並ぶと幅が半分になるので、折り返しを許す
            （折り返せないとボタンの文字が縦に潰れる）。
            ギャラリー表示でしか素材を見ないユーザーが「チームに共有」等の一括操作に
            辿り着けない状態を解消するため、表示モードでは出し分けない */}
        {someSelected && (
          <BulkActionBar
            count={selectedIds.size}
            onClear={() => setSelectedIds(new Set())}
            primary={[
              // 一括共有は「ノート一覧と同じ導線」（並び順・文言・BulkShareModal）を約束している操作
              // 会話は共有の対象にしない（会話の画面では出さず、混ざった選択からも外す）
              ...(onBulkShare && mediaType !== "conversation" ? [{
                id: "share",
                label: t("bulk.share"),
                icon: <Share2 size={12} />,
                tooltip: t("share.bulk.title"),
                onClick: () => {
                  const ids = filtered
                    .filter((e) => selectedIds.has(e.fileId) && e.type !== "conversation")
                    .map((e) => e.fileId);
                  // 共有はモーダルに引き継ぐので選択を解いておく（戻ってきたとき選択が残っていると
                  // 「もう一度共有される」と誤解される）
                  setSelectedIds(new Set());
                  onBulkShare(ids);
                },
              } satisfies BulkAction] : []),
              ...(onEditMediaContexts ? [{
                id: "folders",
                label: t("bulk.folders"),
                icon: <Folder size={12} />,
                tooltip: t("asset.applyFoldersTooltip"),
                onClick: (e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setAssignPos({ top: rect.bottom + 4, left: rect.left - 120, anchorRect: { top: rect.top, bottom: rect.bottom, left: rect.left - 120, right: rect.left - 120 } });
                  setAssignOpen(true);
                },
              } satisfies BulkAction] : []),
              ...(bulkIngestable && (onIngestMediaBulk || onIngestMedia) ? [{
                id: "knowledge",
                label: t("bulk.knowledge"),
                icon: <Bot size={12} />,
                tooltip: t("asset.bulkIngestTitle"),
                onClick: handleBulkIngest,
              } satisfies BulkAction] : []),
            ]}
            more={[
              ...(bulkActionable && onCreateProvNote ? [{
                id: "extract-steps",
                label: t("bulk.extractSteps"),
                icon: <Bot size={12} />,
                tooltip: t("asset.bulkCreateProvNoteTitle"),
                onClick: handleBulkCreateProvNote,
              } satisfies BulkAction] : []),
              ...(titleRenameTargets.length > 0 ? [{
                id: "rename-by-title",
                label: t("bulk.renameByTitle"),
                icon: <Type size={12} />,
                tooltip: t("asset.bulkTitleRenameTitle"),
                subsetCount: titleRenameTargets.length,
                onClick: () => setBulkTitleTargets(titleRenameTargets),
              } satisfies BulkAction] : []),
              ...(sourceLookupTargets.length > 0 || bulkSource ? [{
                id: "fill-from-doi",
                label: t("bulk.fillFromDoi"),
                icon: <BookMarked size={12} />,
                tooltip: t("asset.bulkSourceLookupTitle"),
                subsetCount: sourceLookupTargets.length,
                busyLabel: bulkSource
                  ? t("asset.bulkSourceLookupRunning", { done: String(bulkSource.done), total: String(bulkSource.total) })
                  : undefined,
                onClick: () => void handleBulkSourceLookup(),
              } satisfies BulkAction] : []),
              ...(ocrableSelected.length > 0 ? [{
                id: "ocr",
                label: t("bulk.ocr"),
                icon: <ScanText size={12} />,
                tooltip: t("asset.bulkOcrTitle"),
                subsetCount: ocrableSelected.length,
                busyLabel: bulkOcr
                  ? t("asset.bulkOcrRunning", { done: String(bulkOcr.done), total: String(bulkOcr.total) })
                  : undefined,
                onClick: () => void handleBulkOcr(),
              } satisfies BulkAction] : []),
              ...(aiAvailable && ocrableSelected.length > 0 ? [{
                id: "ai-read",
                label: t("bulk.aiRead"),
                icon: <Bot size={12} />,
                tooltip: t("asset.bulkAiReadTitle"),
                subsetCount: ocrableSelected.length,
                busyLabel: aiRead.running > 0 ? t("asset.bulkAiReadRunning", { count: String(aiRead.running) }) : undefined,
                onClick: () => void handleBulkAiRead(),
              } satisfies BulkAction] : []),
              ...(extractableSelectedCount > 0 && (onExtractPdfPages || onExtractDocxImages) ? [{
                id: "extract-images",
                label: t("bulk.extractImages"),
                icon: <Images size={12} />,
                tooltip: t("asset.bulkExtractImagesTitle"),
                subsetCount: extractableSelectedCount,
                busyLabel: bulkExtracting ? t("asset.pdfExtractImages.running") : undefined,
                onClick: () => void handleBulkExtractImages(),
              } satisfies BulkAction] : []),
              ...(downloadableSelectedCount > 0 ? [{
                id: "download",
                label: t("bulk.download"),
                icon: <Download size={12} />,
                tooltip: t("asset.downloadHint"),
                subsetCount: downloadableSelectedCount,
                busyLabel: bulkDownloading ? t("asset.downloading") : undefined,
                onClick: () => void handleBulkDownload(),
              } satisfies BulkAction] : []),
              trustBulk.action,
            ]}
            onDelete={requestBulkDelete}
            deleteLabel={t("asset.deleteSelected", { count: String(selectedIds.size) })}
          />
        )}
        {trustBulk.menu}

        {/* メイン表示（ギャラリー or リスト） */}
        <div className="flex-1 overflow-auto px-6 py-4">
          {!mediaIndex ? (
            <div className="flex items-center justify-center py-16">
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            </div>
          ) : filtered.length === 0 ? (
            mediaType === "conversation" ? (
              <div className="flex items-center justify-center py-16">
                <p className="text-sm text-muted-foreground">{t("asset.conversation.empty")}</p>
              </div>
            ) : mediaType !== "url" && onIntakeFiles && mediaIndex && mediaIndex.media.length === 0 ? (
              <div className="py-10 max-w-[560px] mx-auto">
                <IntakeReceptacle lead={t("intake.emptyMaterialsLead")} onFilesSelected={onIntakeFiles} />
              </div>
            ) : (
              <div className="flex items-center justify-center py-16">
                {/* URL が 1 件も無いのは検索の失敗ではないので、そう書く（絞り込みの 0 件は従来の文のまま） */}
                <p className="px-6 text-center text-sm text-muted-foreground text-balance">
                  {mediaType === "url" && !mediaIndex.media.some((m) => !m.archivedAt && isInMediaList(m, "url"))
                    ? t(onAddUrlBookmark ? "asset.noUrlAdd" : "asset.noUrl")
                    : t("asset.noMedia")}
                </p>
              </div>
            )
          ) : viewMode === "gallery" ? (
            // 列数はコンテナ幅に追従（サイドピークが inline で並ぶと自動で減る）。
            // モバイル（overlay 表示）はリフロー不要なので従来どおり 2 列固定
            <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
              {filtered.map((entry, index) => (
                <MediaCard
                  key={entry.fileId}
                  entry={entry}
                  index={index}
                  selected={selectedIds.has(entry.fileId)}
                  showCheckbox={someSelected}
                  onCheckboxMouseDown={range.onCheckboxMouseDown}
                  onMouseEnter={range.onRowMouseEnter}
                  onDelete={requestDelete}
                  memo={memoChipFor(entry)}
                  linkState={linkStates.get(entry.fileId)}
                  versionCount={versionGroups.versionsOf.get(entry.fileId)?.length}
                  onOpenInAppFailed={setOpenInAppFailure}
                  onOpenDetail={(e) => {
                    // ドラッグ範囲選択の直後の click は開く操作にしない（list 行と同じ）
                    if (range.shouldSuppressClick()) return;
                    setDetailEntry(e);
                  }}
                />
              ))}
            </div>
          ) : (
            <table ref={cols.tableRef} className="w-full text-sm" style={{ minWidth: tableMinWidth(columnPlan, cols.allHidden) }}>
              <thead>
                <tr className="text-left text-xs font-semibold bg-secondary text-secondary-foreground border-b border-border">
                  <th className="py-2 px-2 w-[36px]">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
                      aria-label={allSelected ? t("asset.deselectAll") : t("asset.selectAll")}
                      data-tooltip={allSelected ? t("asset.deselectAll") : t("asset.selectAll")}
                    />
                  </th>
                  <th className="py-2 px-2 w-[56px]" />
                  <th
                    className="py-2 px-3 whitespace-nowrap cursor-pointer hover:text-foreground"
                    onClick={() => handleSort("name")}
                  >
                    {t("asset.colName")}{sortKey === "name" && (sortAsc ? " ↑" : " ↓")}
                  </th>
                  {mediaType === "document" && (
                    <th
                      className={`py-2 px-2 w-[72px] text-center whitespace-nowrap cursor-pointer hover:text-foreground ${cols.hidden.has("pageCount") ? "hidden" : ""}`}
                      onClick={() => handleSort("pageCount")}
                    >
                      {t("asset.colPages")}{sortKey === "pageCount" && (sortAsc ? " ↑" : " ↓")}
                    </th>
                  )}
                  <th
                    className={`py-2 px-2 w-[88px] text-center whitespace-nowrap cursor-pointer hover:text-foreground ${cols.hidden.has("usedIn") ? "hidden" : ""}`}
                    onClick={() => handleSort("usedIn")}
                    data-tooltip={t("asset.colUsedInHint")}
                  >
                    {t("asset.colUsedIn")}{sortKey === "usedIn" && (sortAsc ? " ↑" : " ↓")}
                  </th>
                  {hasSourceDateColumn && (
                    <th
                      className={`py-2 pl-3 w-[104px] whitespace-nowrap cursor-pointer hover:text-foreground ${cols.hidden.has("sourceDate") ? "hidden" : ""}`}
                      onClick={() => handleSort("sourceDate")}
                      data-tooltip={t("sourceDate.tooltip")}
                    >
                      {t("nav.sourceDate")}{sortKey === "sourceDate" && (sortAsc ? " ↑" : " ↓")}
                    </th>
                  )}
                  <th
                    className={`py-2 pl-3 w-[140px] whitespace-nowrap cursor-pointer hover:text-foreground ${cols.hidden.has("date") ? "hidden" : ""}`}
                    onClick={() => handleSort("uploadedAt")}
                  >
                    {t("asset.colDate")}{sortKey === "uploadedAt" && (sortAsc ? " ↑" : " ↓")}
                  </th>
                  <th className="py-2 px-2 w-[40px]" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry, index) => {
                  const isSelected = selectedIds.has(entry.fileId);
                  return (
                    <tr
                      key={entry.fileId}
                      className={`border-b border-border/50 hover:bg-muted/50 transition-colors cursor-pointer group ${
                        isSelected ? "bg-primary/5" : ""
                      }`}
                      onMouseDown={(e) => range.onRowMouseDown(e, index)}
                      onMouseEnter={() => range.onRowMouseEnter(index)}
                      onClick={() => {
                        if (range.shouldSuppressClick()) return;
                        setDetailEntry(entry);
                      }}
                      onDoubleClick={() => openInAppOnDoubleClick(entry, setOpenInAppFailure)}
                    >
                      <td
                        className="py-2 px-2 cursor-pointer"
                        data-tooltip={t("asset.dragToRangeSelect")}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => range.onCheckboxMouseDown(e, index)}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          readOnly
                          tabIndex={-1}
                          className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <MediaThumbnail entry={entry} compact />
                      </td>
                      <td className="py-2 px-3 max-w-0 w-full">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="text-foreground truncate" title={entry.name}>
                            {entry.name}
                          </span>
                          <MediaTrustMark entry={entry} />
                          {entry.type === "url" && !isLinkedEntry(entry) && (
                            (() => {
                              const href = safeExternalHref(entry.url);
                              return href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-muted-foreground hover:text-primary transition-colors shrink-0"
                              data-tooltip={t("asset.urlOpen")}
                              aria-label={t("asset.urlOpen")}
                            >
                              <ExternalLink size={12} />
                            </a>
                              ) : null;
                            })()
                          )}
                          {/* メモの印（1 件以上は常に、0 件は行に載せたときだけ）。名前の行に置き、行の高さを変えない */}
                          {(() => {
                            const memo = memoChipFor(entry);
                            return memo ? (
                              <span className="ml-1 shrink-0">
                                <GalleryMemoChip entry={entry} selected={isSelected} {...memo} />
                              </span>
                            ) : null;
                          })()}
                          {/* まだどのフォルダにも入っていない行は、ホバーで「＋ フォルダ」
                              （ノート一覧のフォルダ列と同じ）。名前の行に置き、行の高さを変えない */}
                          {onEditMediaContexts && foldersOf(entry).length === 0 && (
                            // 見えないあいだは幅を取らない（狭い一覧で、名前がそのぶん切れる）。
                            // 折り返しを止めないと、幅 0 の中で 1 文字ずつ縦に並び、行が高くなる
                            <span className="shrink-0 w-0 overflow-hidden whitespace-nowrap group-hover:w-auto group-hover:overflow-visible focus-within:w-auto focus-within:overflow-visible [@media(hover:none)]:w-auto [@media(hover:none)]:overflow-visible">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setRowFolderPicker({
                                  fileId: entry.fileId,
                                  pos: { top: rect.bottom + 4, left: rect.left, anchorRect: rect },
                                });
                              }}
                              className="gph-touch-show ml-1 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 inline-flex items-center gap-1 text-xs px-2 py-px rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all"
                              data-tooltip={t("asset.foldersTooltip")}
                            >
                              ＋ {t("nav.noteContexts")}
                            </button>
                            </span>
                          )}
                        </div>
                        {/* 「リンク」の札と状態の印、版の数は名前の下の行に置く。名前と同じ行に並べると、
                            右に詳細を開いた狭い幅で名前が押しつぶされて読めなくなる */}
                        {(isLinkedEntry(entry) || (versionGroups.versionsOf.get(entry.fileId)?.length ?? 1) > 1) && (
                          <div className="mt-0.5 flex items-center gap-1 min-w-0">
                            {isLinkedEntry(entry) && <LinkedBadge />}
                            {isLinkedEntry(entry) && linkStates.get(entry.fileId) && linkStates.get(entry.fileId) !== "ok" && (
                              <LinkStateBadge state={linkStates.get(entry.fileId)!} className="shrink min-w-0" />
                            )}
                            {(versionGroups.versionsOf.get(entry.fileId)?.length ?? 1) > 1 && (
                              <VersionCountBadge count={versionGroups.versionsOf.get(entry.fileId)!.length} />
                            )}
                          </div>
                        )}
                        {entry.type === "data" && <DataSummaryLine entry={entry} />}
                        {(() => {
                          const line = formatSourceLine(entry.sourceInfo, t("asset.sourceEtAl"));
                          return line ? (
                            <div className="text-[10px] text-muted-foreground truncate" title={line}>
                              {line}
                            </div>
                          ) : null;
                        })()}
                        {/* この素材が入っているフォルダ。ノートと同じ体系なので、
                            ノート一覧のフォルダ列と同じ ContextBadge で見せる。
                            付け外しできるときは、押すとその素材だけのピッカーが開く */}
                        {foldersOf(entry).length > 0 &&
                          (onEditMediaContexts ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setRowFolderPicker({
                                  fileId: entry.fileId,
                                  pos: { top: rect.bottom + 4, left: rect.left, anchorRect: rect },
                                });
                              }}
                              className="flex flex-wrap items-center gap-1 mt-1 text-left"
                              data-tooltip={t("nav.editContexts")}
                            >
                              {foldersOf(entry).map((f) => (
                                <ContextBadge
                                  key={f.value}
                                  value={f.value}
                                  // ノート由来は薄く出す。外すならノート側、という違いを見せる
                                  className={f.derived ? "opacity-60" : undefined}
                                />
                              ))}
                            </button>
                          ) : (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {foldersOf(entry).map((f) => (
                                <ContextBadge
                                  key={f.value}
                                  value={f.value}
                                  className={f.derived ? "opacity-60" : undefined}
                                />
                              ))}
                            </div>
                          ))}
                        {conversationBodyHits.get(entry.fileId) && (
                          <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                            {conversationBodyHits.get(entry.fileId)?.snippet.text}
                          </p>
                        )}
                        {entry.type === "url" && entry.urlMeta?.domain && (
                          <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                            {entry.urlMeta.domain}
                          </p>
                        )}
                        {entry.type === "url" && (entry.urlMeta?.excerpt || entry.urlMeta?.description) && (
                          <p
                            className="text-[10px] text-muted-foreground truncate mt-0.5 italic"
                            title={entry.urlMeta.excerpt || entry.urlMeta.description}
                          >
                            {entry.urlMeta.excerpt || entry.urlMeta.description}
                          </p>
                        )}
                      </td>
                      {mediaType === "document" && (
                        <td className={`py-2 px-2 text-center text-xs text-muted-foreground tabular-nums ${cols.hidden.has("pageCount") ? "hidden" : ""}`}>
                          {entry.pageCount !== undefined ? (
                            entry.pageCount
                          ) : (
                            <span
                              className="text-muted-foreground/30"
                              data-tooltip={t(pageCountMissingReasonKey(entry))}
                            >
                              —
                            </span>
                          )}
                        </td>
                      )}
                      <td className={`py-2 px-2 text-center text-xs text-muted-foreground tabular-nums ${cols.hidden.has("usedIn") ? "hidden" : ""}`}>
                        {noteRefs.get(entry.fileId)?.length ?? <span className="text-muted-foreground/30">—</span>}
                      </td>
                      {hasSourceDateColumn && (
                        <td className={`py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap ${cols.hidden.has("sourceDate") ? "hidden" : ""}`}>
                          {entry.sourceDate ?? ""}
                        </td>
                      )}
                      <td className={`py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap ${cols.hidden.has("date") ? "hidden" : ""}`}>
                        {formatDateTime(materialListDate(entry))}
                      </td>
                      <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => requestDelete(entry)}
                          className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all p-1"
                          data-tooltip={t("common.delete")}
                          aria-label={t("common.delete")}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* 素材のメモの小窓（カード・行の印から。開くのは 1 つだけ） */}
        {memoPopover && memoPopoverEntry && captureIndex && (
          <AssetMemoPopover
            anchor={memoPopover.anchor}
            entry={memoPopoverEntry}
            memos={memoPopoverMemos}
            onCreate={
              onCreateMemoForAsset ? (text) => onCreateMemoForAsset(memoPopoverEntry, text) : undefined
            }
            onOpenFull={() => {
              setDetailEntry(memoPopoverEntry);
              setFullTab("memos");
              setDetailFullMode(true);
            }}
            onOpenMemo={onOpenMemo}
            onClose={() => setMemoPopover(null)}
          />
        )}

        {/* 削除確認ダイアログ */}
        {deleteConfirmDialog}{deleteFailureNotice}

        {/* 一括削除確認ダイアログ */}
        {bulkDelete && (bulkQuietPending && !bulkSlowPending ? (
          <PendingBlocker />
        ) : (
          <BulkDeleteConfirmDialog
            count={bulkDelete.targets.length}
            refNoteCount={bulkDelete.refNoteCount}
            extraCount={bulkDelete.extra}
            onConfirm={() => void runBulkDelete(bulkDelete.targets)}
            onCancel={cancelBulkDelete}
            deleting={bulkDeleting}
          />
        ))}

        {/* ファイル内のタイトルでの一括改名 */}
        {bulkTitleTargets && (
          <BulkTitleRenameDialog
            entries={bulkTitleTargets}
            onApply={handleBulkTitleApply}
            onClose={() => setBulkTitleTargets(null)}
          />
        )}

        {/* URL ピッカーモーダル（新規登録 + 既存選択） */}
        {showUrlModal && onAddUrlBookmark && (
          <MediaPickerModal
            mediaIndex={mediaIndex}
            mediaType="url"
            onSelect={(entry) => {
              setShowUrlModal(false);
              // 登録済みの URL がアーカイブにあると、追加しても一覧に出ない。どこにあるかを知らせる
              if (entry.archivedAt && !isTrashedMedia(entry)) setLinkNotice(t("asset.urlInArchive"));
            }}
            onClose={() => setShowUrlModal(false)}
            onAddUrlBookmark={onAddUrlBookmark}
          />
        )}
      </div>

      {/* メディア詳細: サイドピーク。デスクトップは inline flex item（ギャラリーが縮んでリフローし、
          全サムネイルが触れる）、モバイルは overlay（portal fixed）。
          Full mode は早期 return で別ルートに渡す */}
      {detailEntry && (
        <MaterialSidePeek
          aiAvailable={aiAvailable}
          noteFolderLookup={noteFolderLookup}
          onEditFolders={onEditMediaContexts}
          folderSuggestions={assignSuggestions}
          inline={isDesktop}
          entry={detailEntry}
          focus={peekFocus?.fileId === detailEntry.fileId ? peekFocus.focus : undefined}
          onClose={() => {
            setDetailEntry(null);
            setPeekFocus(null);
            setDetailFullMode(false);
          }}
          onToggleFull={(tab) => {
            setFullTab(tab);
            setDetailFullMode(true);
          }}
          onNavigateNote={(noteId) => {
            setDetailEntry(null);
            setDetailFullMode(false);
            onNavigateNote(noteId);
          }}
          onRename={async (entry, newName) => {
            setDetailEntry({ ...entry, name: newName });
            await onRenameMedia(entry, newName);
          }}
          onIngest={onIngestMedia}
          onCreateProvNote={onCreateProvNote}
          onTranslatePdf={onTranslatePdf}
          onOpenNoteInSidePeek={onOpenNoteInSidePeek}
          stepSource={stepSource}
        noteTitleOf={noteTitleOf}
          knowledgeWikiNoteId={resolveKnowledgeWikiId?.(detailEntry)}
          onSharedRefUpdated={async (entry, sharedRef) => {
            setDetailEntry({ ...entry, sharedRef });
            if (onSharedRefUpdated) await onSharedRefUpdated(entry, sharedRef);
          }}
          onExtractPdfPages={onExtractPdfPages}
          onExtractDocxImages={onExtractDocxImages}
          onExpandOffice={onExpandOffice}
          onExcelToCalcNote={onExcelToCalcNote}
          onTakeVideoPhotos={onTakeVideoPhotos}
          mediaIndex={mediaIndex}
          getKnowledgeKind={getKnowledgeKind}
          onSwitchAsset={(nextEntry) => setDetailEntry(nextEntry)}
          onSaveSelectionAsMemo={onSaveSelectionAsMemo}
          onSaveImageAsAsset={onSaveImageAsAsset}
          captureIndex={captureIndex}
          onCreateMemo={onCreateMemoForAsset}
          onOpenMemo={onOpenMemo}
        />
      )}
      {assignOpen && onEditMediaContexts && (
        <ContextTagPicker
          position={assignPos}
          onClose={() => setAssignOpen(false)}
          title={t("nav.applyContexts", { count: String(selectedIds.size) })}
          suggestions={assignSuggestions}
          // 選んだ全部に（自分で）入っているフォルダをチェック済みにする（メモ一覧の一括と同じ）。
          // 外すと全件から出る。一部にしか入っていないものは未チェックで、付けると全件に入る
          selected={commonOwnFolders(
            (mediaIndex?.media ?? []).filter((m) => selectedIds.has(m.fileId)),
          )}
          onAdd={(value) =>
            void onEditMediaContexts([...selectedIds], (prev) => addNoteContext(prev, value))
          }
          onRemove={(value) =>
            void onEditMediaContexts([...selectedIds], (prev) => removeNoteContext(prev, value))
          }
          onReplace={(from, to) =>
            void onEditMediaContexts([...selectedIds], (prev) => replaceNoteContext(prev, from, to))
          }
        />
      )}
      {rowFolderPicker && onEditMediaContexts && (() => {
        const { fileId } = rowFolderPicker;
        const target = mediaIndex?.media.find((m) => m.fileId === fileId);
        if (!target) return null;
        return (
          <ContextTagPicker
            position={rowFolderPicker.pos}
            onClose={() => setRowFolderPicker(null)}
            title={t("nav.noteContexts")}
            suggestions={assignSuggestions}
            // 付け外しできるのは自分で付けた分だけ（ノート由来はノートのほうで変える）
            selected={foldersOf(target).filter((f) => !f.derived).map((f) => f.value)}
            onAdd={(value) =>
              void onEditMediaContexts([fileId], (prev) => addNoteContext(prev, value))
            }
            onRemove={(value) =>
              void onEditMediaContexts([fileId], (prev) => removeNoteContext(prev, value))
            }
            onReplace={(from, to) =>
              void onEditMediaContexts([fileId], (prev) => replaceNoteContext(prev, from, to))
            }
            onClear={() => void onEditMediaContexts([fileId], () => undefined)}
          />
        );
      })()}
      {folderFilterOpen && (
        <FilterPopup
          position={folderFilterPos}
          onClose={() => setFolderFilterOpen(false)}
          title={t("nav.folders")}
          options={folderFilterOptions}
          selected={folderFilter}
          onChange={setFolderFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("nav.contextEmpty")}
          minWidth={220}
          // 未分類（UNFILED_PATH）は実体を持たない疑似フォルダなので、右クリック・改名の対象外
          onOptionContextMenu={
            onFolderMenu
              ? (value, pos) => {
                  if (value === UNFILED_PATH) return;
                  onFolderMenu(value, pos);
                }
              : undefined
          }
          optionAction={
            onFolderMenu
              ? {
                  title: t("nav.renameFolder"),
                  icon: <Pencil size={12} />,
                  // 「未分類」は疑似フォルダなので改名の対象にしない（鉛筆も出さない）
                  appliesTo: (value) => value !== UNFILED_PATH,
                  onClick: (value, pos) => {
                    if (value === UNFILED_PATH) return;
                    onFolderMenu(value, pos, { initialMode: "rename" });
                  },
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
