// YouTube の再生枠と、それを開くボタン
//
// 枠は利用者が押したときだけ作る（押すまで YouTube へは何も出ない）。再生中かどうかは
// 画面の中だけの状態で、ノートにも素材にも書かない。閉じると枠ごと消えて止まる。

import { ExternalLink, Play, X } from "lucide-react";
import { safeExternalHref } from "../../lib/safe-href";
import { parseYouTubeStart, parseYouTubeVideoId } from "../../lib/youtube";
import { youTubePlayback, youTubePlayerSrc } from "../../lib/youtube-player";
// ブックマークブロックは React ツリーの外でも描かれるため、Context 不要の t を使う
import { t, useLocaleSubscription } from "../../i18n";

/** この URL をこの環境の中で再生できるか */
export function canPlayYouTube(url: string): boolean {
  return youTubePlayback() !== null && parseYouTubeVideoId(url) !== null;
}

/** サムネイルの上に重ねる再生の印 */
export function YouTubePlayMark({ size = 20 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size * 2.2,
        height: size * 2.2,
        borderRadius: "50%",
        background: "rgba(0, 0, 0, 0.65)",
        color: "#fff",
      }}
    >
      <Play size={size} fill="currentColor" />
    </span>
  );
}

export function YouTubePlayer({
  url,
  title,
  onClose,
}: {
  url: string;
  title: string;
  onClose: () => void;
}) {
  useLocaleSubscription();
  const playback = youTubePlayback();
  const videoId = parseYouTubeVideoId(url);
  if (!playback || !videoId) return null;
  const href = safeExternalHref(url);
  return (
    <div className="w-full" contentEditable={false}>
      <iframe
        src={youTubePlayerSrc(playback, videoId, parseYouTubeStart(url))}
        title={title}
        className="block w-full aspect-video rounded-lg bg-black"
        style={{ border: 0 }}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        // 画面全体の移動（top navigation）とダウンロードは許さない。デスクトップ版は別窓も開かせない
        sandbox={
          playback === "relay"
            ? "allow-scripts allow-same-origin allow-presentation"
            : "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
        }
        data-testid="youtube-player"
      />
      <div className="flex items-center gap-3 pt-2 text-xs text-muted-foreground">
        <span className="flex-1 min-w-0 truncate text-left" title={title}>
          {title}
        </span>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            // エディタの中ではリンクの色と下線が付くため、ここで打ち消す
            style={{ color: "inherit", textDecoration: "none" }}
            className="inline-flex shrink-0 items-center gap-1 hover:text-foreground transition-colors"
          >
            <ExternalLink size={12} />
            {t("asset.youtube.open")}
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex shrink-0 items-center gap-1 hover:text-foreground transition-colors"
        >
          <X size={12} />
          {t("asset.youtube.close")}
        </button>
      </div>
    </div>
  );
}
