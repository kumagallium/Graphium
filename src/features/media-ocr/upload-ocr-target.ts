// 素材に入った画像のうち、裏で文字を読み取る対象を選ぶ（純関数）
//
// 画像の入れ方によって文字読み取りが走ったり走らなかったりすると、「画像の文字で
// 探せるか」が入れ方次第になる。取り込み（run-intake）・受信箱・右下の丸の「素材」・
// MCP からの受け取りのどれも、同じ基準で裏読みのキュー（useQueuedBulkOcr）に積む。
//
// 基準: 画像で、まだ文字が読めていないもの。新しく登録した画像は常に対象、
// 登録済みだった画像（duplicate）は ocrText が無いものだけ（読み済みを読み直さない）。

import type { BulkOcrTarget } from "./bulk-ocr";
import type { MediaIndexEntry } from "../asset-browser/media-index";

type OcrCandidate = Pick<MediaIndexEntry, "fileId" | "type" | "url" | "name" | "ocrText">;

/** 登録し終えた素材 1 件を、裏読みの対象にするか決める。対象外なら null */
export function ocrTargetOfUploaded(
  entry: OcrCandidate | undefined | null,
  duplicate: boolean,
): BulkOcrTarget | null {
  if (!entry || entry.type !== "image") return null;
  if (duplicate && entry.ocrText) return null;
  return { fileId: entry.fileId, url: entry.url, name: entry.name };
}

/**
 * 素材の索引を組み直したときに初めて見つかった素材から、裏読みの対象を選ぶ。
 *
 * アプリの外（MCP の add_material）が media/ に直接足した素材は、索引の組み直しで
 * 初めてアプリに現れる。そのときに読んでおかないと、文字で探せないまま残る。
 */
export function selectDiscoveredOcrTargets(entries: readonly OcrCandidate[]): BulkOcrTarget[] {
  const seen = new Set<string>();
  const targets: BulkOcrTarget[] = [];
  for (const entry of entries) {
    if (seen.has(entry.fileId)) continue;
    // 見つかったばかりの素材なので duplicate ではないが、念のため読み済みは除く
    const target = ocrTargetOfUploaded(entry, true);
    if (!target) continue;
    seen.add(entry.fileId);
    targets.push(target);
  }
  return targets;
}
