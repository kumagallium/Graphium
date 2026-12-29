// メディアプレビュー
// type ごとに viewer を切り替える。プロバイダ依存の URL を blob URL に解決して表示する。
// 旧 MediaDetailModal から分離して、MaterialSidePeek / MaterialFullView 等で再利用できるようにしたもの。

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { KindIcon } from "./media-type-icon";
import { IconButton } from "@/ui/icon-button";
import { getActiveProvider } from "../../lib/storage/registry";
import { memoIdOfPeekEntry, type MediaIndexEntry } from "./media-index";
import { MemoEditor, type EditMemoHandler } from "./MemoEditor";
import { PdfViewer } from "./PdfViewer";
import { UrlReaderView } from "./UrlReaderView";
import { LinkedFileView } from "../linked-files/LinkedFileView";
import { isLinkedEntry, isPlaceUrl } from "../linked-files/link-url";
import { UrlPreviewCard } from "./url-preview-card";
import { YouTubeCard } from "./youtube-card";
import { parseYouTubeVideoId } from "../../lib/youtube";
import { DocumentViewer } from "./DocumentViewer";
import { DataPreview } from "./DataPreview";
import { ConversationPreview } from "./ConversationPreview";
import type { CitationSource } from "./SelectionPill";
import type { MaterialFocus } from "./pdf-quote-anchor";
import { useT } from "../../i18n";
import { AudioTranscriptPanel, isMeetingRecording } from "../meeting-recorder/AudioTranscriptPanel";
import { useMixedDownPlayback } from "../meeting-recorder/mixdown-playback";

/** 動画・音声用: Blob URL を非同期取得して再生するラッパー */
function BlobMediaPlayer({
  entry,
  tag,
}: {
  entry: MediaIndexEntry;
  tag: "video" | "audio";
}) {
  const t = useT();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  useEffect(() => {
    // blob: / data: は「すでに実体を指している URL」。プロバイダ解決を挟まずそのまま
    // 再生する（ResolvedImage / PdfViewer と同じ扱い）。モバイル受信箱の未取り込み
    // ファイルのプレビュー（transient エントリ）がここを通る。
    // media index に載る素材の url は local-media:// / file-media:// / media-server:// /
    // http(s) のいずれかなので、既存素材の解決経路は一切変わらない。
    if (/^(blob|data):/i.test(entry.url)) { setBlobUrl(entry.url); return; }
    const fileId = getActiveProvider().extractFileId(entry.url);
    if (!fileId) { setError(true); return; }

    let cancelled = false;
    getActiveProvider().getMediaBlobUrl(fileId)
      .then((url) => { if (!cancelled) setBlobUrl(url); })
      .catch(() => { if (!cancelled) setError(true); });

    return () => { cancelled = true; };
  }, [entry.url]);

  // 会議の録音（左 = 相手、右 = 自分）だけ、再生を両耳に混ぜる
  useMixedDownPlayback(
    mediaRef as React.RefObject<HTMLAudioElement>,
    tag === "audio" && isMeetingRecording(entry.mimeType, entry.name),
    blobUrl,
  );

  useEffect(() => {
    if (blobUrl && mediaRef.current) {
      mediaRef.current.load();
    }
  }, [blobUrl]);

  if (error) {
    return (
      <div className="flex items-center justify-center text-muted-foreground text-sm">
        {t("asset.playbackFailed")}
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div className="flex items-center justify-center text-muted-foreground text-sm">
        {t("common.loading")}
      </div>
    );
  }

  if (tag === "video") {
    return (
      <video
        ref={mediaRef as React.RefObject<HTMLVideoElement>}
        src={blobUrl}
        controls
        preload="auto"
        className="max-w-full max-h-full rounded"
      />
    );
  }
  return (
    <div className="flex flex-col items-center justify-center gap-4 w-full">
      <audio
        ref={mediaRef as React.RefObject<HTMLAudioElement>}
        src={blobUrl}
        controls
        preload="auto"
        className="w-full max-w-sm"
      />
      <AudioTranscriptPanel url={entry.url} name={entry.name} mimeType={entry.mimeType} />
    </div>
  );
}

function ResolvedImage({ entry }: { entry: MediaIndexEntry }) {
  const t = useT();
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const provider = getActiveProvider();
    const fileId = provider.extractFileId(entry.url);
    setError(null);
    if (!fileId) { setSrc(entry.url); return; }
    // 失敗の理由（大きすぎる等）をそのまま見せる
    provider.getMediaBlobUrl(fileId).then(setSrc).catch((e) => setError(String(e)));
  }, [entry.url]);
  if (error) return <div className="flex items-center justify-center text-muted-foreground text-sm">{error}</div>;
  if (!src) return <div className="flex items-center justify-center text-muted-foreground">{t("common.loading")}</div>;
  return <img src={src} alt={entry.name} className="max-w-full max-h-full object-contain rounded" />;
}

export type MediaPreviewProps = {
  entry: MediaIndexEntry;
  /** PDF text-layer / URL Reader 内の選択を新規メモとして保存 */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /** 開いたときに見せる場所（PDF: ページと文。ほかの種類では使わない） */
  focus?: MaterialFocus;
  /** PDF: いま見ているページが替わったとき */
  onPageChange?: (page: number) => void;
  /** URL Reader で表示中の記事画像を Graphium の画像アセットとして保存 */
  onSaveImageAsAsset?: (imageUrl: string, sourceEntry: MediaIndexEntry) => Promise<void>;
  /** AI との会話: この会話で作ったノートを開く */
  onOpenNote?: (noteId: string) => void;
  /** AI との会話: ノートの題を引く（索引に無い・ゴミ箱は undefined） */
  noteTitleOf?: (noteId: string) => string | undefined;
};

/**
 * メモピーク（type === "memo"）: buildMemoPeekEntry が組んだ transient エントリの
 * 本文をそのまま表示する。素材と違い実体ファイルが無いので blob 解決は不要。
 */
export function MemoPreviewCard({
  entry,
  onEditMemo,
  below,
}: {
  entry: MediaIndexEntry;
  /** メモの書き直し（オプション）。渡すと編集ボタンが出る */
  onEditMemo?: EditMemoHandler;
  /** 本文の下に足す中身（つなげた相手など） */
  below?: ReactNode;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  return (
    <div
      style={{
        alignSelf: "stretch",
        width: "100%",
        maxWidth: 640,
        margin: "0 auto",
        padding: "20px 24px",
        background: "var(--color-card)",
        border: "1px solid var(--color-border-subtle)",
        borderRadius: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, color: "var(--ink-3)", fontSize: 12 }}>
        <KindIcon kind="memo" size={14} />
        <span>{new Date(entry.uploadedAt).toLocaleString()}</span>
        {onEditMemo && !editing && (
          <IconButton
            type="button"
            size="sm"
            aria-label={t("memo.edit")}
            data-tooltip={t("memo.edit")}
            className="ml-auto text-text-tertiary"
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </IconButton>
        )}
      </div>
      <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.8, color: "var(--ink-1, var(--color-foreground))" }}>
        {onEditMemo && editing ? (
          <MemoEditor
            memo={{ id: memoIdOfPeekEntry(entry), text: entry.memoText ?? "" }}
            onEdit={onEditMemo}
            onClose={() => setEditing(false)}
          />
        ) : (
          entry.memoText ?? ""
        )}
      </div>
      {below}
    </div>
  );
}

/** リンクした素材の控えが壊れているときの短い表示（URL は取りに行かない） */
function BrokenLinkNotice() {
  const t = useT();
  return (
    <p className="text-xs text-muted-foreground" data-testid="broken-link-notice">
      {t("linkedFile.brokenRecord")}
    </p>
  );
}

export function MediaPreview({ entry, onSaveSelectionAsMemo, onSaveImageAsAsset, focus, onPageChange, onOpenNote, noteTitleOf }: MediaPreviewProps) {
  switch (entry.type) {
    case "image":
      return <ResolvedImage entry={entry} />;
    case "video":
      return <BlobMediaPlayer entry={entry} tag="video" />;
    case "audio":
      return <BlobMediaPlayer entry={entry} tag="audio" />;
    case "pdf":
      return <PdfViewer entry={entry} onSaveSelectionAsMemo={onSaveSelectionAsMemo} focus={focus} onPageChange={onPageChange} />;
    case "document":
      return <DocumentViewer entry={entry} onSaveSelectionAsMemo={onSaveSelectionAsMemo} />;
    case "url":
      // リンクした素材は Web ページではない。UrlReaderView は URL を取りに行くので、絶対に描かない
      if (isLinkedEntry(entry)) return <LinkedFileView entry={entry} />;
      // 置き場の URL なのに控えが壊れているとき: Web へは取りに行かず、読めない旨だけ出す
      if (isPlaceUrl(entry.url)) return <BrokenLinkNotice />;
      // YouTube の動画は本文を抜き出せない。題・チャンネル名・サムネイルのカードを出す
      if (parseYouTubeVideoId(entry.url)) return <YouTubeCard key={entry.url} entry={entry} />;
      return (
        <UrlReaderView
          entry={entry}
          onSaveSelectionAsMemo={onSaveSelectionAsMemo}
          onSaveImageAsAsset={onSaveImageAsAsset}
        />
      );
    case "memo":
      return <MemoPreviewCard entry={entry} />;
    case "data":
      return <DataPreview entry={entry} />;
    case "conversation":
      return <ConversationPreview entry={entry} onOpenNote={onOpenNote} noteTitleOf={noteTitleOf} />;
    default:
      return (
        <div className="flex items-center justify-center">
          <KindIcon kind="file" size={48} className="text-muted-foreground" />
        </div>
      );
  }
}

// fallback として直接呼びたい場面のため、UrlPreviewCard を re-export
export { UrlPreviewCard };
