// メディアピッカーモーダル
// スラッシュコマンドから呼び出し、既存メディアを選択してエディタに挿入する
// URL タイプの場合は新規 URL 登録フォームを表示する

import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Loader2 } from "lucide-react";
import { useT } from "../../i18n";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { DELIMITED_FILE_ACCEPT } from "../data-import/file-kind";
import type { MediaIndex, MediaIndexEntry, MediaType } from "./media-index";
import { foldTitleSpaces } from "../../lib/blank-text";
import { buildVersionGroups } from "./material-versions";
import {
  fetchUrlMetadata,
  generateUrlBookmarkId,
  getFaviconUrl,
  extractDomain,
  mimeToMediaType, isTrashedMedia } from "./media-index";
import { ensureCachedPreviewImage } from "./preview-image";
import { Favicon } from "./favicon";
import { MediaPickerTile } from "./MediaPickerTile";
import { isInMediaList, resolvePickerDisplayMode } from "../linked-files/display-type";

/**
 * 挿入時の表示形式。
 *   embed … 中身をノート内に展開（画像/PDF/file/bookmark ブロック）
 *   link  … @リンク（素材は inline @名前、URL はハイパーリンク）として挿入し中身は展開しない
 */
export type AssetDisplayMode = "embed" | "link";

export type MediaPickerModalProps = {
  mediaIndex: MediaIndex | null;
  mediaType: MediaType;
  /**
   * displayMode はリンクした素材なら常に "link" に寄せた値。
   * requestedMode は利用者が選んだ挿入方法そのもの（リンクした CSV を「埋め込み」で選んだら表に取り込む、の判定用）
   */
  onSelect: (entry: MediaIndexEntry, displayMode: AssetDisplayMode, requestedMode?: AssetDisplayMode) => void;
  onClose: () => void;
  /** 題。省くと「{種類}を選ぶ」。長いと省略表示 */
  title?: string;
  /** 新規アップロード（File → URL を返す） */
  onUpload?: (file: File) => Promise<string>;
  /**
   * 選んだファイルを、素材にする前に呼び出し元へ渡す（指定時は onUpload を使わない）。
   *
   * データ取り込みのように「まず中身を見せてから、確定したときだけ素材にする」
   * 流れのための逃げ道。ここでアップロードしてしまうと、ダイアログをキャンセル
   * したファイルまで素材に溜まる。
   */
  onPickLocalFile?: (file: File) => void;
  /** URL ブックマーク登録コールバック（mediaType === "url" のとき使用） */
  onAddUrlBookmark?: (entry: MediaIndexEntry) => void;
  /** 初期 URL（ペースト時に自動入力する） */
  initialUrl?: string;
  /**
   * 「埋め込み / リンク」の表示形式トグルを表示するか。
   * onSelect 側で displayMode === "link" を処理できる呼び出し元のみ true にする。
   * 未指定（false）なら従来どおり常に埋め込みで挿入する。
   */
  allowDisplayMode?: boolean;
};

export function MediaPickerModal({
  mediaIndex,
  mediaType,
  onSelect,
  onClose,
  title,
  onUpload,
  onPickLocalFile,
  onAddUrlBookmark,
  initialUrl,
  allowDisplayMode = false,
}: MediaPickerModalProps) {
  const t = useT();
  const [searchQuery, setSearchQuery] = useState("");
  const [uploading, setUploading] = useState(false);
  // 挿入時の表示形式（埋め込み / リンク）。
  // document（PDF/docx）と URL は中身展開より参照が主目的なのでリンクを既定にする。
  // 画像/動画/音声は見せること自体が目的なので埋め込みを既定にする。
  const [displayMode, setDisplayMode] = useState<AssetDisplayMode>(
    mediaType === "document" || mediaType === "url" ? "link" : "embed",
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  // URL 登録フォーム用の状態
  const [newUrl, setNewUrl] = useState(initialUrl ?? "");
  const [urlFetching, setUrlFetching] = useState(false);
  const [urlRegistering, setUrlRegistering] = useState(false);
  const lastFetchedUrl = useRef("");
  // IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers, isImeKey } = useImeEnterGuard();

  // 自動フォーカス: URL タイプでは「新しい URL を追加する」入力欄を最初の焦点にする
  // （既存検索より新規追加が主目的のため）。それ以外のタイプは検索ボックス。
  useEffect(() => {
    if (mediaType === "url" && onAddUrlBookmark) {
      urlInputRef.current?.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [mediaType, onAddUrlBookmark]);

  // ESC で閉じる
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // initialUrl が既存に一致するかチェック（ハイライト表示用）
  const existingMatch = useMemo(() => {
    if (!initialUrl || !mediaIndex) return null;
    return mediaIndex.media.find(
      (m) => m.type === "url" && m.url === initialUrl,
    ) ?? null;
  }, [initialUrl, mediaIndex]);

  const filtered = useMemo(() => {
    if (!mediaIndex) return [];
    // Documents タブには PDF も含める（AssetGalleryView と同じ統合方針）。
    // アーカイブ済み素材は新規挿入の候補に出さない（既存参照の表示は生きる）。
    // 版のある素材は最新の版だけを候補に出す（素材の一覧と同じ）
    const { olderIds, versionsOf } = buildVersionGroups(mediaIndex.media);
    let result = mediaIndex.media.filter((m) =>
      !m.archivedAt &&
      !olderIds.has(m.fileId) &&
      // リンクした素材は拡張子から決めた種類の一覧に出す（挿入は下の handleSelect で常に link）
      isInMediaList(m, mediaType)
    );
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter((m) =>
        m.name.toLowerCase().includes(q) ||
        // 畳んだ古い版の名前でも、最新の版が引っかかるようにする（素材の一覧と同じ）
        (versionsOf.get(m.fileId)?.some((v) => v.name.toLowerCase().includes(q)) ?? false) ||
        m.urlMeta?.domain?.toLowerCase().includes(q) ||
        m.urlMeta?.description?.toLowerCase().includes(q) ||
        (m.type === "url" && m.url.toLowerCase().includes(q))
      );
    }
    // 新しいものが先
    return result.sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
    );
  }, [mediaIndex, mediaType, searchQuery]);

  const typeLabel = t(`asset.type.${mediaType}`);

  const handleSelect = useCallback(
    (entry: MediaIndexEntry) => {
      onSelect(entry, resolvePickerDisplayMode(entry, displayMode), displayMode);
      onClose();
    },
    [onSelect, onClose, displayMode],
  );

  // URL 新規登録
  const handleUrlRegister = useCallback(async (urlToRegister?: string) => {
    const targetUrl = (urlToRegister ?? newUrl).trim();
    if (!targetUrl || !onAddUrlBookmark) return;
    try {
      new URL(targetUrl);
    } catch {
      return;
    }
    // 重複チェック
    const existing = mediaIndex?.media.find(
      (m) => m.type === "url" && m.url === targetUrl,
    );
    if (existing) {
      // ゴミ箱の素材なら戻してから使う（追加側が同じ URL を見つけて戻す）
      if (isTrashedMedia(existing)) onAddUrlBookmark(existing);
      handleSelect(existing);
      return;
    }
    setUrlRegistering(true);
    setUrlFetching(true);
    try {
      const meta = await fetchUrlMetadata(targetUrl);
      const entry: MediaIndexEntry = {
        fileId: generateUrlBookmarkId(),
        name: meta.title,
        type: "url",
        mimeType: "text/x-uri",
        url: targetUrl,
        // favicon はサイト自身のものだけを保存する（第三者サービスは経由しない）。
        // 社内ホストのスキーム・ポートを落とさないよう、フル URL も渡す。
        thumbnailUrl: getFaviconUrl(meta.domain, 64, meta.faviconUrl, targetUrl),
        uploadedAt: new Date().toISOString(),
        usedIn: [],
        urlMeta: {
          domain: meta.domain,
          description: meta.description,
          ogImage: meta.ogImage,
          faviconUrl: meta.faviconUrl,
        },
      };
      onAddUrlBookmark(entry);
      // OGP 画像の実体を登録時に一度だけ取り込む（描画ではネットワークに出ない）
      void ensureCachedPreviewImage(entry);
      onSelect(entry, displayMode);
      onClose();
    } finally {
      setUrlFetching(false);
      setUrlRegistering(false);
    }
  }, [newUrl, onAddUrlBookmark, mediaIndex, handleSelect, onClose, onSelect, displayMode]);

  const isValidNewUrl = useMemo(() => {
    try {
      new URL(newUrl.trim());
      return true;
    } catch {
      return false;
    }
  }, [newUrl]);

  const isUrlType = mediaType === "url";

  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-background border border-border rounded-lg shadow-2xl w-[600px] max-w-[calc(100vw-2rem)] max-h-[70vh] flex flex-col overflow-hidden">
        {/* ヘッダー */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <h2 className="min-w-0 truncate text-sm font-semibold text-foreground" title={title}>
            {title ?? t("asset.pickTitle", { type: typeLabel })}
          </h2>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            {t("asset.count", { count: String(filtered.length) })}
          </span>
          <button
            onClick={onClose}
            className="ml-auto text-muted-foreground hover:text-foreground transition-colors text-lg leading-none px-1"
          >
            ✕
          </button>
        </div>

        {/* 検索 */}
        <div className="px-4 py-2 border-b border-border">
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("asset.search")}
            className="w-full text-xs px-3 py-1.5 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
          />
        </div>

        {/* 挿入方法トグル（埋め込み / リンク） */}
        {allowDisplayMode && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-border">
          <span className="text-[10px] text-muted-foreground shrink-0">
            {t("asset.displayMode")}
          </span>
          <div className="flex rounded border border-border overflow-hidden">
            {(["embed", "link"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setDisplayMode(mode)}
                className={`px-3 py-1 text-[11px] transition-colors ${
                  displayMode === mode
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted"
                }`}
              >
                {mode === "embed" ? t("asset.displayEmbed") : t("asset.displayLink")}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-muted-foreground truncate">
            {displayMode === "embed" ? t("asset.displayEmbedHint") : t("asset.displayLinkHint")}
          </span>
        </div>
        )}

        {/* グリッド */}
        <div className="flex-1 overflow-auto p-4">
          {/* 既存一致バナー */}
          {existingMatch && (
            <div className="mb-3 p-3 border border-primary/30 bg-primary/5 rounded-md">
              <p className="text-xs text-foreground mb-2">{t("asset.urlExistingMatch")}</p>
              <button
                onClick={() => handleSelect(existingMatch)}
                className="flex items-center gap-2 w-full text-left px-2 py-1.5 rounded border border-border bg-background hover:border-primary transition-colors"
              >
                <Favicon
                  domain={existingMatch.urlMeta?.domain ?? ""}
                  url={existingMatch.url}
                  iconUrl={existingMatch.urlMeta?.faviconUrl}
                  className="w-5 h-5 rounded shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-foreground truncate">{existingMatch.name}</p>
                  <p className="text-[10px] text-muted-foreground truncate">{existingMatch.urlMeta?.domain}</p>
                </div>
              </button>
            </div>
          )}
          {/* URL タイプ: 新規 URL 登録フォーム */}
          {isUrlType && onAddUrlBookmark && (
            <div className="mb-3">
              <div className="flex gap-2">
                <input
                  ref={urlInputRef}
                  type="url"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  {...compositionHandlers}
                  onKeyDown={(e) => {
                    // IME 変換確定の Enter では登録しない（WKWebView の
                    // compositionend → keydown(13) 順対応。lib/ime-enter.ts 参照）
                    if (e.key === "Enter" && !isImeKey(e) && isValidNewUrl && !urlRegistering) {
                      e.preventDefault();
                      handleUrlRegister();
                    }
                  }}
                  placeholder="https://example.com/article"
                  className="flex-1 text-xs px-3 py-1.5 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
                />
                <button
                  onClick={() => handleUrlRegister()}
                  disabled={!isValidNewUrl || urlRegistering}
                  className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50 shrink-0 flex items-center gap-1.5"
                >
                  {urlFetching ? (
                    <><Loader2 size={12} className="animate-spin" /> {t("asset.urlRegistering")}</>
                  ) : (
                    <>{t("asset.urlAdd")}</>
                  )}
                </button>
              </div>
            </div>
          )}
          {/* メディアタイプ: 新規アップロードボタン */}
          {!isUrlType && (onUpload || onPickLocalFile) && (
            <div className="mb-3">
              <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-border text-foreground transition-colors ${uploading ? "opacity-50 pointer-events-none" : "hover:bg-muted cursor-pointer"}`}>
                {uploading ? (
                  <>
                    <span className="inline-block w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    {t("asset.uploading")}
                  </>
                ) : (
                  <><FolderOpen size={13} aria-hidden /> {t("asset.uploadNew")}</>
                )}
                <input
                  type="file"
                  accept={
                    mediaType === "image" ? "image/*"
                    : mediaType === "video" ? "video/*"
                    : mediaType === "audio" ? "audio/*"
                    : mediaType === "pdf" ? "application/pdf"
                    : mediaType === "document" ? ".pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt"
                    : mediaType === "data" ? DELIMITED_FILE_ACCEPT
                    : "*/*"
                  }
                  className="hidden"
                  disabled={uploading}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    // 同じファイルを選び直せるように値を戻しておく
                    e.target.value = "";
                    if (!file) return;
                    // 呼び出し元が「素材にする前に受け取る」経路を持つならそちらへ渡す
                    if (onPickLocalFile) {
                      onPickLocalFile(file);
                      onClose();
                      return;
                    }
                    if (!onUpload) return;
                    setUploading(true);
                    try {
                      const url = await onUpload(file);
                      // Documents タブ経由のアップロードでは MIME に応じて pdf / document を分岐
                      const resolvedType =
                        mediaType === "document" ? mimeToMediaType(file.type, file.name) : mediaType;
                      onSelect({
                        fileId: "",
                        // 一覧に足した名前と同じ形にする（本文の @名前 が食い違わないように）
                        name: foldTitleSpaces(file.name) || file.name,
                        type: resolvedType,
                        mimeType: file.type,
                        url,
                        thumbnailUrl: url.replace("=s0", "=s200"),
                        uploadedAt: new Date().toISOString(),
                        usedIn: [],
                      }, displayMode);
                      onClose();
                    } finally {
                      setUploading(false);
                    }
                  }}
                />
              </label>
            </div>
          )}
          {filtered.length === 0 ? (
            <div className="flex items-center justify-center py-8">
              <p className="text-sm text-muted-foreground">{t("asset.noMedia")}</p>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {filtered.map((entry) => (
                <MediaPickerTile
                  key={entry.fileId}
                  entry={entry}
                  onSelect={handleSelect}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
