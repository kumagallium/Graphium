// YouTube の動画の素材ビュー
//
// 動画ページは Reader では読めないので、題・チャンネル名・サムネイルのカードを出す。
// サムネイルはローカルに取り込んだ data URL だけ（usePreviewImage）。描画で YouTube へは出ない。
// 再生できる環境では、押したときだけ再生枠を開く（youtube-player.tsx）。
// 題かサムネイルが無いときだけ、開いた時に 1 度取りに行く。

import { useEffect, useState } from "react";
import { ExternalLink, Play } from "lucide-react";
import { safeExternalHref } from "../../lib/safe-href";
import { useT } from "../../i18n";
import { Favicon } from "./favicon";
import type { MediaIndexEntry } from "./media-index";
import { ensureYouTubeMeta, needsYouTubeMeta, usePreviewImage } from "./preview-image";
import type { YouTubeMeta } from "./youtube-meta";
import { canPlayYouTube, YouTubePlayer, YouTubePlayMark } from "./youtube-player";

export function YouTubeCard({ entry }: { entry: MediaIndexEntry }) {
  const t = useT();
  const hero = usePreviewImage(entry);
  const domain = entry.urlMeta?.domain ?? "";
  const href = safeExternalHref(entry.url);
  // 取れた題は URL と組にして持つ（別の動画へ切り替えた直後に前の題を出さない）
  const [fetched, setFetched] = useState<{ url: string; meta: YouTubeMeta | null } | null>(null);

  useEffect(() => {
    if (!needsYouTubeMeta(entry)) return;
    let cancelled = false;
    void ensureYouTubeMeta(entry).then((meta) => {
      if (!cancelled) setFetched({ url: entry.url, meta });
    });
    return () => {
      cancelled = true;
    };
    // 取りに行くのは開いたときの 1 回だけ（書き戻しで entry が変わっても繰り返さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.fileId, entry.url]);

  const current = fetched?.url === entry.url ? fetched : null;
  const title = (entry.name === domain && current?.meta?.title) || entry.name;
  const playable = canPlayYouTube(entry.url);
  // どの URL を再生しているか（別の動画へ切り替えたら閉じた状態に戻る）
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  const channel = entry.urlMeta?.description || current?.meta?.channel;

  if (playable && playingUrl === entry.url) {
    return (
      <div className="w-full h-full overflow-auto flex">
        <div className="m-auto w-full max-w-3xl px-6 py-6">
          <YouTubePlayer url={entry.url} title={title} onClose={() => setPlayingUrl(null)} />
        </div>
      </div>
    );
  }

  const play = () => setPlayingUrl(entry.url);
  const heroImg = hero && (
    <img
      src={hero}
      alt=""
      className="w-full aspect-video object-cover rounded-lg border border-border"
      referrerPolicy="no-referrer"
    />
  );

  return (
    <div className="w-full h-full overflow-auto flex">
      <div className="m-auto w-full max-w-xl flex flex-col items-center gap-4 px-6 py-6 text-center">
        {hero && playable ? (
          <button
            type="button"
            onClick={play}
            aria-label={t("asset.youtube.play")}
            className="relative block w-full cursor-pointer"
          >
            {heroImg}
            <span className="absolute inset-0 flex items-center justify-center">
              <YouTubePlayMark size={24} />
            </span>
          </button>
        ) : hero ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("asset.youtube.open")}
            className="block w-full"
          >
            {heroImg}
          </a>
        ) : (
          <Favicon
            domain={domain}
            url={entry.url}
            iconUrl={entry.urlMeta?.faviconUrl}
            className="w-16 h-16 rounded"
          />
        )}
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-xs text-muted-foreground">
            {channel ? `${channel} · ${domain}` : domain}
          </p>
        </div>
        {current && !current.meta && (
          <p className="text-xs text-muted-foreground">{t("asset.youtube.noInfo")}</p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {playable && (
            <button
              type="button"
              onClick={play}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
            >
              <Play size={12} />
              {t("asset.youtube.play")}
            </button>
          )}
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={
                playable
                  ? "inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors"
                  : "inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
              }
            >
              <ExternalLink size={12} />
              {t("asset.youtube.open")}
            </a>
          )}
        </div>
        {playable && (
          <p className="text-xs text-muted-foreground">{t("asset.youtube.playHint")}</p>
        )}
      </div>
    </div>
  );
}
