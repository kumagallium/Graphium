// 素材ピッカーの 1 枚（縮小表示と名前）
// 画像ブロックなどの素材ピッカー（MediaPickerModal）と、紙の書き込みの小窓（PaperNotesDialogView）で共有する。
// 見た目を揃えるための部品なので、片方だけの都合で形を変えない

import { useEffect, useMemo, useRef, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { MediaIndexEntry } from "./media-index";
import { thumbnailUrlFor, useInView } from "./thumbnail-source";
import { Favicon } from "./favicon";
import { isPlaceUrl } from "../linked-files/link-url";

// 画像サムネイル: local-media:// URL を Blob URL に変換して表示
// AssetGalleryView.ImageThumbnail と同じパターン
function ImageThumb({ entry }: { entry: MediaIndexEntry }) {
  const [src, setSrc] = useState<string | null>(null);
  // 画面に入ってから読む。縮小版があればそれを使う（原寸の往復で WebView を膨らませない）
  const [ref, inView] = useInView<HTMLDivElement>();

  useEffect(() => {
    if (!inView) return;
    const provider = getActiveProvider();
    const fileId = provider.extractFileId(entry.thumbnailUrl);
    if (!fileId) {
      setSrc(entry.thumbnailUrl);
      return;
    }
    let cancelled = false;
    thumbnailUrlFor(provider, fileId, entry.mimeType)
      .then((url) => { if (!cancelled) setSrc(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [entry.thumbnailUrl, entry.mimeType, inView]);

  return (
    <div ref={ref} className="w-full h-20 rounded bg-muted overflow-hidden">
      {src && (
        <img
          src={src}
          alt={entry.name}
          className="w-full h-20 object-cover rounded bg-muted"
          loading="lazy"
        />
      )}
    </div>
  );
}

// 動画サムネイル（AssetGalleryView と同じパターン）
function VideoThumb({ entry }: { entry: MediaIndexEntry }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const fileId = getActiveProvider().extractFileId(entry.url);
    if (!fileId || !videoRef.current) return;
    let cancelled = false;
    getActiveProvider().getMediaBlobUrl(fileId).then((blobUrl) => {
      if (cancelled || !videoRef.current) return;
      videoRef.current.src = blobUrl;
      videoRef.current.load();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [entry.url]);

  return (
    <div className="relative w-full h-20 bg-muted rounded overflow-hidden">
      <video
        ref={videoRef}
        preload="metadata"
        muted
        playsInline
        onLoadedData={() => setLoaded(true)}
        className={`w-full h-full object-cover ${loaded ? "" : "opacity-0"}`}
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-xl">🎥</span>
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center text-white/80 text-lg bg-black/20 pointer-events-none">
        ▶
      </span>
    </div>
  );
}

// ピッカーの 1 枚（縮小表示＋名前）
export function MediaPickerTile({
  entry,
  onSelect,
}: {
  entry: MediaIndexEntry;
  onSelect: (entry: MediaIndexEntry) => void;
}) {
  const thumbnail = useMemo(() => {
    switch (entry.type) {
      case "image":
        return <ImageThumb entry={entry} />;
      case "video":
        return <VideoThumb entry={entry} />;
      case "audio":
        return (
          <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
            <span className="text-xl">🔊</span>
          </div>
        );
      case "pdf":
        return (
          <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
            <span className="text-xl">📄</span>
          </div>
        );
      case "document":
        return (
          <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
            <span className="text-xl">📝</span>
          </div>
        );
      case "data":
        return (
          <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
            <span className="text-xl">🧾</span>
          </div>
        );
      case "url":
        // リンクした素材（置き場のファイル）は favicon を取りに行かず、ファイルの印を出す
        if (isPlaceUrl(entry.url)) {
          return (
            <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
              <span className="text-xl">📎</span>
            </div>
          );
        }
        return (
          <div className="w-full h-20 flex flex-col items-center justify-center gap-1 rounded bg-muted px-2">
            <Favicon
              domain={entry.urlMeta?.domain ?? ""}
              url={entry.url}
              iconUrl={entry.urlMeta?.faviconUrl}
              className="w-6 h-6 rounded"
            />
            <span className="text-[9px] text-muted-foreground truncate max-w-full">
              {entry.urlMeta?.domain ?? ""}
            </span>
          </div>
        );
      default:
        return (
          <div className="w-full h-20 flex items-center justify-center rounded bg-muted">
            <span className="text-xl">📎</span>
          </div>
        );
    }
  }, [entry]);

  return (
    <button
      onClick={() => onSelect(entry)}
      className="border border-border rounded bg-background hover:border-primary hover:bg-primary/5 transition-colors cursor-pointer text-left"
    >
      {thumbnail}
      <p className="px-1.5 py-1 text-[10px] text-foreground truncate" title={entry.name}>
        {entry.name}
      </p>
    </button>
  );
}
