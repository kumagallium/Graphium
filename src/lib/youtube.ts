// YouTube の URL を見分ける（純粋関数・外へは出ない）
//
// ここで取り出す動画 ID は、外へ取りに行く URL の組み立てに使う。形（11 文字）を確かめ、
// 組み立てる側は利用者が書いた URL をそのまま使わないこと。

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const WATCH_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** 動画の URL なら動画 ID を返す。チャンネル・再生リスト・検索などは null */
export function parseYouTubeVideoId(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  // ホスト名の一致は完全一致だけ（youtube.com.example のような別サイトを通さない）
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be" || host === "www.youtu.be") {
    id = parts[0];
  } else if (WATCH_HOSTS.has(host)) {
    if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "live", "embed", "v"].includes(parts[0] ?? "")) id = parts[1];
  }
  // /embed/videoseries は再生リストの埋め込み（11 文字だが動画 ID ではない）
  return id && id !== "videoseries" && VIDEO_ID.test(id) ? id : null;
}

/** 動画ページの URL（ID から組み立てる） */
export function youTubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/** サムネイルの URL（ID から組み立てる。描画には使わず、取り込みの元としてだけ使う） */
export function youTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/** URL に書かれた開始時刻（秒）。t=90 / t=1m30s / t=1h2m3s / start=90 を読む。無ければ 0 */
export function parseYouTubeStart(rawUrl: string | null | undefined): number {
  if (!rawUrl) return 0;
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return 0;
  }
  const raw = u.searchParams.get("t") ?? u.searchParams.get("start") ?? "";
  if (!raw) return 0;
  const m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(raw);
  if (!m) return 0;
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return sec <= 999_999 ? sec : 0;
}
