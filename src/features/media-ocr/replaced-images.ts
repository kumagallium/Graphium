// 画像を差し替えたブロックに残る、前の画像の文字を見分けて落とす。
//
// 読み取った文字（page.mediaOcr）は、画像ではなくブロックに付いている。画像を差し替えても残り、
// 画面には出ないが、検索にも、共有したコピーにも入る。見せたくない所を塗った画像に差し替えた
// ときに、塗る前の文字が渡らないよう、差し替えに気づいたところで落とす。

import type { GraphiumPage, MediaOcrEntry } from "../../lib/document-types";
import { ownGet, ownSet } from "../../lib/own-table";
import { getActiveProvider } from "../../lib/storage/registry";
import { isRemoteMediaRef } from "../asset-browser/local-media-ref";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { liveBlocksOf } from "../block-lifecycle/live-blocks";

/** 画像ブロックの url から素材 ID を引く（外部 URL の画像などは素材ではない） */
export function assetIdOf(url: string): string | null {
  try {
    return getActiveProvider().extractFileId(url) ?? null;
  } catch {
    // プロバイダ未初期化（テスト・Storybook）では素材として扱わない
    return null;
  }
}

/** 2 つの url が同じ画像を指すか（同じ素材でも、url の形が変わることがある） */
export function isSameImage(a: string, b: string): boolean {
  return a === b || (assetIdOf(a) ?? a) === (assetIdOf(b) ?? b);
}

type Readings = GraphiumPage["mediaOcr"];

/** 落とすものが無ければ同じ参照、全部落ちたら undefined */
function withoutReadings(
  readings: NonNullable<Readings>,
  isStale: (blockId: string, reading: MediaOcrEntry) => boolean,
): Readings {
  const all = Object.entries(readings);
  const kept = all.filter(([blockId, reading]) => !isStale(blockId, reading));
  if (kept.length === all.length) return readings;
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/** 差し替えで消した文字の控え。ノートを開いている間だけ持ち、取り消し（⌘Z）で前の画像に戻ったら、その文字を戻す */
export type RemovedReadings = Map<string, MediaOcrEntry>;

/** 画像を before から after に差し替えたブロックの文字を、控えと入れ替える。戻り値は after の画像の文字（控えに無ければ undefined） */
export function swapReading(
  removed: RemovedReadings,
  blockId: string,
  before: string,
  after: string,
  reading: MediaOcrEntry | undefined,
): MediaOcrEntry | undefined {
  const keyOf = (url: string) => JSON.stringify([blockId, assetIdOf(url) ?? url]);
  if (reading) removed.set(keyOf(before), reading);
  else removed.delete(keyOf(before));
  return removed.get(keyOf(after));
}

/** 本文が before から after に変わる間に、画像を差し替えたブロックの文字を入れ替える。変わらなければ同じ参照、1 つも無ければ undefined */
export function withSwappedReadings(readings: Readings, before: unknown, after: unknown, removed: RemovedReadings): Readings {
  if (!readings && removed.size === 0) return readings;
  const then = liveBlocksOf(before);
  const next = { ...readings };
  let changed = false;
  for (const [id, block] of liveBlocksOf(after)) {
    const from = String(then.get(id)?.props?.url || "");
    const to = String(block.props?.url || "");
    if (!from || !to || isSameImage(from, to)) continue;
    const reading = ownGet(readings, id);
    const swapped = swapReading(removed, id, from, to, reading);
    if (swapped === reading) continue;
    changed = true;
    if (swapped) ownSet(next, id, swapped);
    else delete next[id];
  }
  if (!changed) return readings;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * いまの画像の文字ではない分を落とす。差し替えたときに落とすようになる前のバージョンで差し替えたノートのため
 * - いまの画像が素材に入るより前に読んだ分
 * - 外部の画像に付いた分（外部の画像からは読まない。run-ocr.ts の resolveMediaUrl）
 */
export function withoutOutdatedReadings(
  readings: Readings,
  blocks: unknown,
  media: readonly MediaIndexEntry[],
): Readings {
  if (!readings || typeof readings !== "object") return readings;
  const live = liveBlocksOf(blocks);
  const uploadedAt = new Map(media.flatMap((m) => [m.url, m.fileId].map((key) => [key, Date.parse(m.uploadedAt)] as const)));
  return withoutReadings(readings, (id, reading) => {
    const url = String(live.get(id)?.props?.url || "");
    const assetId = assetIdOf(url);
    if (!assetId && isRemoteMediaRef(url)) return true;
    const uploaded = uploadedAt.get(assetId ?? "") ?? uploadedAt.get(url);
    // 日時を読めないとき（NaN）は残す
    return uploaded !== undefined && Date.parse(reading?.extractedAt) < uploaded;
  });
}
