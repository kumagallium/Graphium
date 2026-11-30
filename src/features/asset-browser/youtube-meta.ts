// YouTube の動画の題・チャンネル名を、公式の oEmbed から取る
//
// 動画ページを直接読みに行くと CORS で断られ、題がドメイン名（www.youtube.com）になる。
// oEmbed は CORS を許しているので、サーバーを挟まずに取れる（Web 版でも同じ）。
//
//   - 宛先は固定（www.youtube.com/oembed）。渡すのは動画 ID だけで、利用者の URL の
//     クエリ（t・list・計測用の値）は送らない
//   - Cookie と Referer は付けない（アプリの URL・ノートの URL を渡さない）
//   - 応答の html は読まない・描かない。使うのは題とチャンネル名の文字列だけ

import { parseYouTubeVideoId, youTubeThumbnailUrl, youTubeWatchUrl } from "../../lib/youtube";

const TIMEOUT_MS = 5000;
const MAX_TEXT = 300;
const UNSAFE_CHARS = /[\p{Cc}\p{Bidi_Control}]/gu;

export type YouTubeMeta = { title: string; channel?: string; thumbnail: string };

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // 題は動画の持ち主が自由に書ける。制御文字と、表示順を入れ替える文字（bidi）は落とす
  const text = value
    .replace(/\s+/g, " ")
    .replace(UNSAFE_CHARS, "")
    .trim()
    .slice(0, MAX_TEXT);
  return text || undefined;
}

/**
 * 問い合わせの結果。
 *   - "unavailable": YouTube が「出せない」と答えた（非公開・削除・埋め込み禁止）。しばらく聞き直さない
 *   - "failed"     : 通信できない・混雑など。次の機会に聞き直してよい
 */
export type YouTubeLookup =
  | { status: "ok"; meta: YouTubeMeta }
  | { status: "unavailable" }
  | { status: "failed" };

export async function lookupYouTube(url: string): Promise<YouTubeLookup> {
  const id = parseYouTubeVideoId(url);
  if (!id) return { status: "unavailable" };
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(youTubeWatchUrl(id))}`,
      {
        mode: "cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      return { status: [400, 401, 403, 404].includes(res.status) ? "unavailable" : "failed" };
    }
    const body = (await res.json()) as { title?: unknown; author_name?: unknown } | null;
    const title = cleanText(body?.title);
    if (!title) return { status: "failed" };
    return {
      status: "ok",
      meta: { title, channel: cleanText(body?.author_name), thumbnail: youTubeThumbnailUrl(id) },
    };
  } catch {
    return { status: "failed" };
  }
}

/** 題だけ要る口用。動画の URL でない・取れないときは null */
export async function fetchYouTubeMeta(url: string): Promise<YouTubeMeta | null> {
  const result = await lookupYouTube(url);
  return result.status === "ok" ? result.meta : null;
}
