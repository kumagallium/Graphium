// 「素材の写真から選ぶ」に出す画像の絞り込み
//
// 紙の写真になりえない形式は出さない。
// - SVG: 描いた図（分子の図・アイコンなど）で、紙を撮ったものではない
// - GIF: 動く絵やアイコンが主で、写真の保存形式にはまず使われない
// - ICO: アイコン
// 写真かどうかを中身で見分けることはしない（スクリーンショットの PNG も残る）。
// 形式で確実に外せるものだけを外し、迷うものは出して、利用者が縮小表示を見て選べるようにする。

import type { MediaIndexEntry } from "../asset-browser/media-index";

const NOT_PHOTO_MIME = new Set(["image/svg+xml", "image/gif", "image/x-icon", "image/vnd.microsoft.icon"]);
const NOT_PHOTO_EXT = /\.(svg|svgz|gif|ico)$/i;

export function isPaperPhotoCandidate(m: Pick<MediaIndexEntry, "type" | "mimeType" | "name" | "archivedAt">): boolean {
  if (m.type !== "image" || m.archivedAt) return false;
  const mime = (m.mimeType ?? "").toLowerCase().split(";")[0].trim();
  if (NOT_PHOTO_MIME.has(mime)) return false;
  // 種類が書かれていない・汎用の種類で入った素材は、名前の拡張子で見る
  if (NOT_PHOTO_EXT.test(m.name)) return false;
  return true;
}
