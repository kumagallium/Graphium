// Web クリップの純関数（React・ストレージ非依存）。
//
// 1 つの URL に 1 つの URL 素材（「Web clips」フォルダ）。選んだ範囲は、その素材を出典にした
// メモになる。ここは「どの URL 素材に当たるか」「メモの本文」だけを決める。
// 設計: docs/internal/web-clip-design.md

import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import { isPlaceUrl } from "../linked-files/link-url";

/** sidecar の受け取り待ちから届くクリップ（server/routes/clip.ts の WebClip と同じ形） */
export type WebClip = {
  id: string;
  url: string;
  title: string;
  text?: string;
  doi?: string;
  clippedAt: string;
  receivedAt: string;
};

/**
 * クリップの URL 素材とメモを入れるフォルダ名。表示言語に関わらず固定する —
 * 言語で変えると、切り替えたときに同じ用途のフォルダが 2 つできる
 */
export const WEB_CLIP_FOLDER = "Web clips";

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "ref_src", "igshid"]);

/**
 * URL を照合用の形にそろえる。`#…` と追跡用クエリを外し、ホストを小文字に、末尾の `/` を落とす。
 * http(s) でなければ元の文字列をそのまま返す（照合が外れるだけで壊れない）。
 */
export function normalizeClipUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim();
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return raw.trim();
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_") || TRACKING_PARAMS.has(key.toLowerCase())) {
      u.searchParams.delete(key);
    }
  }
  const host = u.host.toLowerCase();
  const path = u.pathname.length > 1 ? u.pathname.replace(/(?<!\/)\/+$/, "") : "";
  const query = u.searchParams.toString();
  return `${u.protocol}//${host}${path}${query ? `?${query}` : ""}`;
}

/**
 * クリップが当たる URL 素材を探す。DOI があれば DOI を優先（同じ論文の別 URL をまとめる）、
 * 無ければ正規化した URL で照合する。ゴミ箱などの区別は素材索引に無いので、見つかったものを返す。
 */
export function findClipUrlEntry(
  index: Pick<MediaIndex, "media"> | null | undefined,
  clip: Pick<WebClip, "url" | "doi">,
): MediaIndexEntry | undefined {
  const urls = (index?.media ?? []).filter((m) => m.type === "url" && !isPlaceUrl(m.url));
  if (clip.doi) {
    const doi = clip.doi.toLowerCase();
    const byDoi = urls.find((m) => m.webClip?.doi?.toLowerCase() === doi);
    if (byDoi) return byDoi;
  }
  const key = normalizeClipUrl(clip.url);
  return urls.find((m) => normalizeClipUrl(m.url) === key);
}

/** 題が無いページはドメインで呼ぶ */
export function clipTitle(clip: Pick<WebClip, "url" | "title">): string {
  const title = clip.title.trim();
  if (title) return title;
  try {
    return new URL(clip.url).host;
  } catch {
    return clip.url;
  }
}

/**
 * メモの本文。既存の「出典付きメモ」の書式（`本文\n\n— 出典`）に揃える —
 * 引用ブロックにしたとき出典が控えめな字で後ろに付く（memo-insert.ts）。
 */
export function buildClipMemoText(clip: Pick<WebClip, "url" | "title" | "text">): string {
  return `${(clip.text ?? "").trim()}\n\n— ${clipTitle(clip)}`;
}
