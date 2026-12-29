// 素材詳細ビューの 3-dot アクションメニュー
// Note の NoteHeaderMenu と同じ pattern で、素材向けのアクション
// (Knowledge / PROV / Extract / Share / Delete) を 1 つのドロップダウンに集約する。

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MoreHorizontal,
  Bot,
  Images,
  Trash2,
  Share2,
  Loader2,
  RefreshCw,
  AlertCircle,
  Download,
  Languages,
  Type,
  Link2,
  Check,
  ExternalLink,
  Info,
  Calculator,
  Camera,
  FilePlus2,
} from "lucide-react";
import { useT } from "../../i18n";
import { isTauri } from "../../lib/platform";
import { loadAuthorIdentity } from "../identity";
import { getSharedRoot, getBlobRoot, getSharedFolders } from "../../lib/storage/shared";
import { isPlaceUrl } from "../linked-files/link-url";
import { displayTypeOf } from "../linked-files/display-type";
import { notifySharedLibraryChanged, planShare, useSharedCopyGone, copyElsewhereNotice, shareMedia, shareReference, ShareToFolderDialog, shareTargetFailureMessage } from "../sharing";
import { getActiveProvider } from "../../lib/storage/registry";
import { canExpandOffice, hasExpandedOffice, isFilelessMediaEntry, isPptxEntry, isWordDocxEntry } from "./media-index";
import { assetFolderValues, type NoteFolderLookup } from "./asset-folders";
import { canExtractTitle, isSameName, titleToName } from "./document-info";
import { readMaterialTitle } from "./material-title";
import { canOpenInApp, openInApp, openInAppFailureKey } from "./open-in-app";
import { buildAssetLink } from "../block-link/graphium-link";
import { MENTIONABLE_ASSET_TYPES } from "../block-link/mention-menu";
import { appendableVersion } from "../booklet/booklet-list";
import type { MediaIndex, MediaIndexEntry, MediaSharedRef } from "./media-index";
import type { ExcelToCalcResult } from "../excel-calc/types";

/** lookup 未指定時の空表。毎回新しい Map を作らないよう共有する */
const EMPTY_NOTE_FOLDER_LOOKUP: NoteFolderLookup = new Map();

export type MaterialActionsMenuProps = {
  entry: MediaIndexEntry;
  /**
   * ノート id → フォルダ。共有時に「素材ギャラリーが表示している実効フォルダ」を
   * extra.noteContexts へ載せるために使う（自分で付けた分 ∪ 貼ったノート由来）。
   * 渡されなければフォルダ無しで共有する（表のフォルダ列が空欄になるだけ）。
   */
  noteFolderLookup?: NoteFolderLookup;
  onIngest?: (entry: MediaIndexEntry) => void;
  onCreateProvNote?: (entry: MediaIndexEntry) => void;
  /** PDF / URL を原文構成のまま UI 言語へ全文翻訳して 1 ノート化する */
  onTranslatePdf?: (entry: MediaIndexEntry) => void;
  onExtractPdfPages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /**
   * Word (.docx) 素材の埋め込み画像を取り出して子素材として登録する。
   * PDF の onExtractPdfPages と機能対称な扱い（UI 上は同じ「埋め込み画像を抽出」）。
   */
  onExtractDocxImages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number; skipped?: number }>;
  /**
   * PowerPoint (.pptx) / Excel (.xlsx) 素材を展開する（投入口の展開と同じ中身）。
   * まだ展開していないときだけメニューに出す（`hasExpandedOffice` 判定に
   * `mediaIndex` が要るため、渡されていないと出さない）。
   */
  /** Excel 素材の式を読み、表と計算の規則のノートを作る（「計算をノートにする」） */
  onExcelToCalcNote?: (entry: MediaIndexEntry) => Promise<ExcelToCalcResult>;
  /** 動画から写真を取り出すダイアログを開く（動画の素材だけ） */
  /** 動画なら写真を取り出す。冊子（写真を綴じた PDF）なら、続きのページを足す */
  onTakeVideoPhotos?: (entry: MediaIndexEntry) => void;
  onExpandOffice?: (
    entry: MediaIndexEntry,
    onProgress?: (done: number, total: number) => void,
  ) => Promise<{ derived: number; skipped: number; truncated?: number; compacted?: number }>;
  /** onExpandOffice の展開済み判定に使う */
  mediaIndex?: MediaIndex | null;
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: MediaSharedRef) => Promise<void> | void;
  onNavigateNote?: (noteId: string) => void;
  knowledgeWikiNoteId?: string;
  onDelete?: (entry: MediaIndexEntry) => void;
  /**
   * 「ファイル内のタイトルを名前にする」で見つかった名前を、ヘッダーの名前編集欄へ渡す。
   * 渡されたときだけ（= 名前を変えられる文脈でだけ）メニューに出す。
   * 確定はヘッダー側（ユーザーが直して確定 / Esc で取消）。
   */
  onRequestRename?: (name: string) => void;
};

/** 「計算をノートにする」で作れなかったときの案内 */
const EXCEL_CALC_NOTICES = {
  noFormulas: "excelCalc.noFormulas",
  failed: "excelCalc.failed",
  trustUnreadable: "trust.loadFailed",
} as const;

export function MaterialActionsMenu({
  entry,
  noteFolderLookup,
  onIngest,
  onCreateProvNote,
  onTranslatePdf,
  onExtractPdfPages,
  onExtractDocxImages,
  onExpandOffice,
  onExcelToCalcNote,
  onTakeVideoPhotos,
  mediaIndex,
  onSharedRefUpdated,
  onNavigateNote,
  knowledgeWikiNoteId,
  onDelete,
  onRequestRename,
}: MaterialActionsMenuProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // メニュー外クリックで閉じる
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  // 埋め込み画像抽出（PDF / Word 共通の動線）
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  // エラーではない案内（一部だけ取り込んだ・画像を外したなど）
  const [notice, setNotice] = useState<string | null>(null);
  const handleExtractEmbeddedImages = useCallback(async () => {
    if (extracting) return;
    setExtracting(true);
    setExtractError(null);
    setNotice(null);
    try {
      if (entry.type === "pdf" && onExtractPdfPages) {
        await onExtractPdfPages(entry, () => {});
      } else if (entry.type === "document" && onExtractDocxImages) {
        const res = await onExtractDocxImages(entry, () => {});
        // 変換できずに外れた画像があれば、案内として知らせる
        if (res?.skipped) setNotice(t("asset.imagesSkippedNotice", { count: String(res.skipped) }));
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
    }
  }, [entry, extracting, onExtractPdfPages, onExtractDocxImages, t]);

  // ファイル内のタイトルを読んで、名前の入力欄へ渡す
  const [readingTitle, setReadingTitle] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const handleTitleRename = useCallback(async () => {
    if (readingTitle || !onRequestRename) return;
    setReadingTitle(true);
    setTitleError(null);
    try {
      const title = await readMaterialTitle(entry);
      if (!title) {
        setTitleError(t("asset.titleNotFound"));
      } else {
        const next = titleToName(title, entry.name);
        if (isSameName(next, entry.name)) setTitleError(t("asset.titleUnchanged"));
        else onRequestRename(next);
      }
    } catch (err) {
      setTitleError(err instanceof Error ? err.message : String(err));
    } finally {
      setReadingTitle(false);
      setOpen(false);
    }
  }, [entry, readingTitle, onRequestRename, t]);

  // Office 展開（PowerPoint / Excel）。投入口の展開と同じ中身を素材の詳細からも呼べるようにする
  const [expandingOffice, setExpandingOffice] = useState(false);
  const [expandOfficeError, setExpandOfficeError] = useState<string | null>(null);
  const handleExpandOffice = useCallback(async () => {
    if (expandingOffice || !onExpandOffice) return;
    setExpandingOffice(true);
    setExpandOfficeError(null);
    setNotice(null);
    try {
      const res = await onExpandOffice(entry, () => {});
      // 上限で一部だけ取り込んだ・画像を外したときは、エラーではなく案内として知らせる
      const notes: string[] = [];
      if (res?.truncated) notes.push(t("intake.officeTruncated", { count: String(res.truncated) }));
      if (res?.compacted) notes.push(t("intake.officeCompacted", { count: String(res.compacted) }));
      if (res?.skipped) notes.push(t("intake.officeSkipped", { count: String(res.skipped) }));
      if (notes.length > 0) setNotice(notes.join("\n"));
    } catch (err) {
      setExpandOfficeError(err instanceof Error ? err.message : String(err));
    } finally {
      setExpandingOffice(false);
    }
  }, [entry, expandingOffice, onExpandOffice, t]);

  // Excel の計算をノートにする（式を読んで表と規則のノートを作り、チャットに計算ブロックを頼む）
  const [excelCalcRunning, setExcelCalcRunning] = useState(false);
  const handleExcelToCalc = useCallback(async () => {
    if (excelCalcRunning || !onExcelToCalcNote) return;
    setExcelCalcRunning(true);
    setExpandOfficeError(null);
    setNotice(null);
    try {
      const res = await onExcelToCalcNote(entry);
      if (!res.ok) setNotice(t(EXCEL_CALC_NOTICES[res.reason]));
    } catch (err) {
      setExpandOfficeError(err instanceof Error ? err.message : String(err));
    } finally {
      setExcelCalcRunning(false);
    }
  }, [entry, excelCalcRunning, onExcelToCalcNote, t]);

  // 共有関連
  const sharedRoot = getSharedRoot();
  // どれか 1 つの共有フォルダに置き場があれば押せる（書くフォルダの置き場は押したあとに確かめる）
  const blobRoot = getSharedFolders().some((f) => f.blobRoot) ? "any" : getBlobRoot();
  const sharedAuthor = loadAuthorIdentity();
  const isUrlEntry = entry.type === "url";
  // リンクした素材（置き場のファイル）。Web ページではないので、取りに行く・読ませる・訳す・共有する対象から外す
  const isLinked = entry.type === "url" && isPlaceUrl(entry.url);
  // 共有をやめて写しがどこにも無いものは、未共有の見せ方にする（ノートと同じ）
  const sharedCopyGone = useSharedCopyGone(entry.sharedRef?.id);
  const isShared = !!entry.sharedRef && !sharedCopyGone;
  // 共有フォルダが 2 件以上で初めて共有するときは、置き場を選ぶダイアログを挟む（§26 PR3）
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderDialogNotice, setFolderDialogNotice] = useState<string | null>(null);
  const shareDisabledReason: string | undefined = !isTauri()
    ? t("share.disabled.desktopOnly")
    : !sharedRoot
      ? t("share.disabled.noRoot")
      : !sharedAuthor
        ? t("share.disabled.noIdentity")
        : !isUrlEntry && !blobRoot
          ? t("share.media.disabled.noBlobRoot")
          : undefined;
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const handleShare = useCallback(async (chosenRoot?: string) => {
    if (!sharedRoot || !sharedAuthor) return;
    setShareError(null);
    // 再共有は読み直してから決めるので、その間も処理中にする
    setShareBusy(true);
    try {
      const plan = await planShare(entry.sharedRef, chosenRoot);
      if (plan.kind === "confirm") {
        setFolderDialogNotice(
          plan.foundIn ? copyElsewhereNotice(plan.foundIn) : null,
        );
        setFolderDialogOpen(true);
        return;
      }
      if (plan.kind === "unverified") {
        setShareError(t("share.failed.cannotVerify"));
        return;
      }
      if (plan.kind === "blocked") {
        setShareError(shareTargetFailureMessage(entry.sharedRef?.id));
        return;
      }
      const { target } = plan;
      // 置き場は共有フォルダごと。このフォルダに無ければ、黙らずに理由を出す
      if (!isUrlEntry && !target.blobRoot) {
        setShareError(t("share.media.disabled.noBlobRoot"));
        return;
      }
      // 素材ギャラリーの「フォルダ」と同じ値を共有側にも載せる（AssetGalleryView と同じ引き方）
      const noteContexts = assetFolderValues(entry, noteFolderLookup ?? EMPTY_NOTE_FOLDER_LOOKUP);
      const result = isUrlEntry
        ? await shareReference(entry, { sharedRoot: target.root, author: sharedAuthor, title: entry.name, description: "", noteContexts })
        : await shareMedia(entry, { sharedRoot: target.root, blobRoot: target.blobRoot!, author: sharedAuthor, title: entry.name, description: "", noteContexts });
      if (!result.ok) {
        setShareError(result.error);
        return;
      }
      // 共有ライブラリが変わった（Library / 引用ピッカー / 語彙索引はこの通知で追従）
      notifySharedLibraryChanged();
      if (onSharedRefUpdated) await onSharedRefUpdated(entry, result.sharedRef);
      setFolderDialogOpen(false);
    } finally {
      setShareBusy(false);
    }
  }, [sharedRoot, sharedAuthor, isUrlEntry, entry, noteFolderLookup, onSharedRefUpdated, t]);

  const itemClass =
    "w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed";

  // Word (.docx) も Knowledge 化 / PROV ノート化 / 埋め込み画像抽出対象に含める
  // （PDF と機能を揃える）。Excel/PowerPoint は未対応。
  const isDocxEntry = isWordDocxEntry(entry);
  const canIngest = !!onIngest && !isLinked && (entry.type === "url" || entry.type === "pdf" || entry.type === "conversation" || isDocxEntry);
  const canCreateProv = !!onCreateProvNote && !isLinked && (entry.type === "url" || entry.type === "pdf" || isDocxEntry);
  // 全文翻訳は PDF と URL（Reader 本文）が対象。Knowledge / PROV と動線を揃える。
  const canTranslate = !!onTranslatePdf && !isLinked && (entry.type === "pdf" || entry.type === "url");
  const canExtract =
    (!!onExtractPdfPages && entry.type === "pdf")
    || (!!onExtractDocxImages && isDocxEntry);
  // Office 展開（PowerPoint / Excel）: まだ展開していないときだけ出す
  // （PDF/Word の再抽出ボタンと違い、展開済みなら消える＝再実行の動線は無い）
  const canExpand =
    !!onExpandOffice && !!mediaIndex && canExpandOffice(entry) && !hasExpandedOffice(entry, mediaIndex);
  const expandLabelKey = isPptxEntry(entry) ? "asset.expandPptx" : "asset.expandXlsx";
  // Excel の計算をノートにする: Excel の素材だけ（展開したかどうかに関わらず出す）
  const canExcelCalc = !!onExcelToCalcNote && canExpandOffice(entry) && !isPptxEntry(entry);
  const canTakePhotos = !!onTakeVideoPhotos && !isLinked && entry.type === "video";
  const canAppendPages = !!onTakeVideoPhotos && !isLinked && !entry.archivedAt && !!entry.booklet
    && (!mediaIndex || !!appendableVersion(mediaIndex.media, entry));
  const canTitleRename = !!onRequestRename && canExtractTitle(entry);
  // 原本ダウンロード: URL ブックマーク以外（バイト実体があるもの）が対象
  // 実体のファイルを持たない素材（URL ブックマーク・AI との会話）はダウンロードできない
  const canDownload = !isFilelessMediaEntry(entry);
  // AI 系アクション（Knowledge 化 / PROV ノート化 / 翻訳）が 1 つでも出ているか。
  // AI モデル未登録でコールバックが渡されないと全て消えるので、後続グループの
  // 区切り線は「前に項目があるときだけ」出す（先頭に線だけ残るのを防ぐ）。
  const hasAiActions = canIngest || canCreateProv || canTranslate;
  // リンクをコピー: @ メニューで選べる素材だけ（貼ると @素材名・画像はインライン画像になる。
  // 動画・音声・URL ブックマークは本文で @リンクにできないので出さない）
  const canCopyLink = MENTIONABLE_ASSET_TYPES.includes(entry.type);
  const [linkCopied, setLinkCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // アプリで開く（デスクトップ版のドキュメントのみ）。原本でなく読み取り専用のコピーを開く
  const showOpenInApp = canOpenInApp(entry);
  const [openInAppError, setOpenInAppError] = useState<string | null>(null);

  const handleOpenInApp = useCallback(async () => {
    setOpenInAppError(null);
    try {
      await openInApp(entry);
    } catch (err) {
      console.error("[material-actions-menu] アプリで開けませんでした:", err);
      setOpenInAppError(t(openInAppFailureKey(err)));
    }
  }, [entry, t]);

  const handleDownload = useCallback(async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const provider = getActiveProvider();
      const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
      const blobUrl = await provider.getMediaBlobUrl(fileId);

      // getMediaBlobUrl が既に blob: URL を返している場合、再度 fetch すると
      // 同データを 2 重にメモリへ載せてしまう（大きい PDF/.docx でフリーズ）。
      // 同一オリジンの blob: なら直接 a.download に渡す。外部 URL のみ fetch fallback。
      let href = blobUrl;
      let createdObjectUrl: string | null = null;
      if (!blobUrl.startsWith("blob:")) {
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
    } catch (err) {
      console.error("[material-actions-menu] ダウンロード失敗:", err);
      setDownloadError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  }, [downloading, entry]);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        data-tooltip={t("common.menu")}
        aria-label={t("common.menu")}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="gph-touch-menu absolute right-0 top-full mt-1 w-56 bg-popover border border-border rounded-lg shadow-md py-1 z-50">
          {canIngest && (
            knowledgeWikiNoteId ? (
              <>
                <button
                  className={itemClass}
                  onClick={() => { onNavigateNote?.(`wiki:${knowledgeWikiNoteId}`); setOpen(false); }}
                  data-tooltip={t("knowledge.openInKnowledge")}
                >
                  <Bot size={14} className="text-primary" />
                  {t("knowledge.openEntry")}
                </button>
                <button
                  className={itemClass}
                  onClick={() => { onIngest!(entry); setOpen(false); }}
                >
                  <RefreshCw size={14} />
                  {t("knowledge.regenerate")}
                </button>
              </>
            ) : (
              <button
                className={itemClass}
                onClick={() => { onIngest!(entry); setOpen(false); }}
              >
                <Bot size={14} className="text-primary" />
                {t("knowledge.addToKnowledge")}
              </button>
            )
          )}
          {canCreateProv && (
            <>
              {canIngest && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                onClick={() => { onCreateProvNote!(entry); setOpen(false); }}
                data-tooltip={t("asset.createProvNoteTitle")}
              >
                <Bot size={14} className="text-primary" />
                {t("asset.createProvNote")}
              </button>
            </>
          )}
          {canTranslate && (
            <>
              {(canIngest || canCreateProv) && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                onClick={() => { onTranslatePdf!(entry); setOpen(false); }}
                data-tooltip={entry.type === "url" ? t("asset.translateUrlTitle") : t("asset.translatePdfTitle")}
              >
                <Languages size={14} className="text-primary" />
                {t("asset.translatePdf")}
              </button>
            </>
          )}
          {canExtract && (
            <>
              {hasAiActions && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                disabled={extracting}
                onClick={() => { void handleExtractEmbeddedImages(); setOpen(false); }}
                data-tooltip={t("asset.pdfExtractImages.help")}
              >
                {extracting ? <Loader2 size={14} className="animate-spin" /> : <Images size={14} />}
                {t("asset.pdfExtractImages.button")}
              </button>
            </>
          )}
          {canExpand && (
            <>
              {hasAiActions && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                disabled={expandingOffice}
                onClick={() => { void handleExpandOffice(); setOpen(false); }}
                data-tooltip={t(`${expandLabelKey}.help`)}
              >
                {expandingOffice ? <Loader2 size={14} className="animate-spin" /> : <Images size={14} />}
                {expandingOffice ? t("asset.expandOffice.running") : t(`${expandLabelKey}.button`)}
              </button>
            </>
          )}
          {canExcelCalc && (
            <>
              {(hasAiActions || canExtract) && !canExpand && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                disabled={excelCalcRunning}
                onClick={() => { void handleExcelToCalc(); setOpen(false); }}
              >
                {excelCalcRunning ? <Loader2 size={14} className="animate-spin" /> : <Calculator size={14} />}
                {excelCalcRunning ? t("excelCalc.running") : t("excelCalc.menu")}
              </button>
            </>
          )}
          {canTakePhotos && (
            <button
              className={itemClass}
              onClick={() => { onTakeVideoPhotos!(entry); setOpen(false); }}
              data-tooltip={t("videoPhotos.menuHelp")}
            >
              <Camera size={14} />
              {t("videoPhotos.title")}
            </button>
          )}
          {canAppendPages && (
            <button className={itemClass} onClick={() => { onTakeVideoPhotos!(entry); setOpen(false); }} data-tooltip={t("booklet.addPagesHelp")}>
              <FilePlus2 size={14} />
              {t("booklet.addPages")}
            </button>
          )}
          {canTitleRename && (
            <>
              {(hasAiActions || canExtract || canExpand || canExcelCalc || canAppendPages) && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                disabled={readingTitle}
                onClick={() => { void handleTitleRename(); }}
                data-tooltip={t(entry.type === "url" ? "asset.titleRenameUrlHelp" : "asset.titleRenameHelp")}
              >
                {readingTitle ? <Loader2 size={14} className="animate-spin" /> : <Type size={14} />}
                {readingTitle ? t("asset.titleReading") : t(entry.type === "url" ? "asset.titleRenameUrl" : "asset.titleRename")}
              </button>
            </>
          )}
          {canDownload && (
            <>
              {(hasAiActions || canExtract || canExpand || canTakePhotos) && <div className="my-1 border-t border-border" />}
              {showOpenInApp && (
                <button
                  className={itemClass}
                  onClick={() => { void handleOpenInApp(); setOpen(false); }}
                  data-tooltip={t("asset.openInAppHint")}
                >
                  <ExternalLink size={14} />
                  {t("asset.openInApp")}
                </button>
              )}
              <button
                className={itemClass}
                disabled={downloading}
                onClick={() => { void handleDownload(); setOpen(false); }}
                data-tooltip={t("asset.downloadHint")}
              >
                {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                {downloading ? t("asset.downloading") : t("asset.download")}
              </button>
            </>
          )}
          {canCopyLink && (
            <>
              {(hasAiActions || canExtract || canExpand || canDownload) && <div className="my-1 border-t border-border" />}
              <button
                className={itemClass}
                onClick={() => {
                  // この素材を開ける URL（#assets/<種類>/<fileId>）。Graphium のノートに貼ると @リンクになる
                  void navigator.clipboard?.writeText(buildAssetLink(displayTypeOf(entry), entry.fileId));
                  setLinkCopied(true);
                  // コピーしたことが分かるよう少し見せてから閉じる（ノートの「リンクをコピー」と同じ）
                  setTimeout(() => {
                    setLinkCopied(false);
                    setOpen(false);
                  }, 1000);
                }}
              >
                {linkCopied ? <Check size={14} /> : <Link2 size={14} />}
                {linkCopied ? t("share.linkCopied") : t("share.copyLink")}
              </button>
            </>
          )}
          {(hasAiActions || canExtract || canDownload || canCopyLink) && <div className="my-1 border-t border-border" />}
          {/* リンクしただけのファイルと、AI との会話は共有の対象にしない（操作そのものを出さない） */}
          {!isLinked && entry.type !== "conversation" && (
            <button
              className={itemClass}
              disabled={!!shareDisabledReason || shareBusy}
              onClick={() => { void handleShare(); setOpen(false); }}
              data-tooltip={shareDisabledReason}
            >
              {shareBusy ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />}
              {shareBusy ? t("share.sharing") : isShared ? t("share.reshareToTeam") : t("share.shareToTeam")}
            </button>
          )}
          {onDelete && (
            <>
              <div className="my-1 border-t border-border" />
              <button
                className={`${itemClass} hover:bg-destructive/10 hover:text-destructive`}
                onClick={() => { onDelete(entry); setOpen(false); }}
              >
                <Trash2 size={14} />
                {t("common.delete")}
              </button>
            </>
          )}
        </div>
      )}
      {(extractError || expandOfficeError || shareError || downloadError || openInAppError || titleError) && (
        <div className="absolute right-0 top-full mt-1 w-56 bg-popover border border-destructive/40 rounded-lg shadow-md p-2 z-50 text-[11px] text-destructive">
          <div className="flex items-start gap-1.5">
            <AlertCircle size={12} className="mt-0.5 shrink-0" />
            <span className="break-all">{extractError ?? expandOfficeError ?? shareError ?? downloadError ?? openInAppError ?? titleError}</span>
          </div>
        </div>
      )}
      {notice && !(extractError || expandOfficeError || shareError || downloadError || openInAppError || titleError) && (
        <div className="absolute right-0 top-full mt-1 w-56 bg-popover border border-border rounded-lg shadow-md p-2 z-50 text-[11px] text-muted-foreground">
          <div className="flex items-start gap-1.5">
            <Info size={12} className="mt-0.5 shrink-0" />
            <span className="break-all whitespace-pre-line">{notice}</span>
          </div>
        </div>
      )}
      <ShareToFolderDialog
        open={folderDialogOpen}
        sharedId={entry.sharedRef?.id}
        notice={folderDialogNotice}
        itemTitle={entry.name}
        busy={shareBusy}
        onConfirm={(root) => handleShare(root)}
        onClose={() => setFolderDialogOpen(false)}
      />
    </div>
  );
}
