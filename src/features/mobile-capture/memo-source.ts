// 保存済みのメモの「付け先」（何についてのメモか）を、一覧で見せる形にする純関数。
// 元データは CaptureEntry の sourceAsset / sourceNote / sourceEdge（保存形は変えない）。
// 名前は今の索引から引き、引けなければ保存時の写し、それも無ければ種類の名前にする。

import { t } from "../../i18n";
import type { MediaType } from "../asset-browser/media-index";
import type { CaptureEntry, MemoSourceAsset } from "./capture-store";
import { formatMemoEdgeLabel } from "./memo-edge";

/** 索引から今の名前を引く。無い（消えた・まだ読めていない）ときは undefined */
export type MemoSourceLookup = {
  noteTitle: (noteId: string) => string | undefined;
  asset: (fileId: string) => { name: string; type: MediaType } | undefined;
};

export type MemoSourceView = {
  kind: "asset" | "block" | "note" | "edge";
  /** 素材の種類（kind が asset のとき） */
  assetType?: MediaType;
  label: string;
  /** PDF などのページ番号 */
  page?: number;
  /** 開く先。元が索引に無いときは持たない（押せない） */
  open?: { noteId: string } | { asset: MemoSourceAsset };
};

/** 付け先を具体的なものから順に並べる（カードは先頭、詳細は全部を出す）。付け先が無ければ空 */
export function memoSources(
  entry: Pick<CaptureEntry, "sourceAsset" | "sourceNote" | "sourceEdge">,
  lookup: MemoSourceLookup,
): MemoSourceView[] {
  const out: MemoSourceView[] = [];
  const { sourceAsset, sourceNote, sourceEdge } = entry;

  if (sourceAsset) {
    const found = lookup.asset(sourceAsset.fileId);
    const type = found?.type ?? sourceAsset.type;
    out.push({
      kind: "asset",
      assetType: type,
      label: found?.name || t(`asset.type.${type}`),
      ...(sourceAsset.pageNumber !== undefined ? { page: sourceAsset.pageNumber } : {}),
      ...(found ? { open: { asset: sourceAsset } } : {}),
    });
  }

  if (sourceNote) {
    const current = lookup.noteTitle(sourceNote.fileId);
    const title = current || sourceNote.title || t("memoTarget.unknownNote");
    const open = current !== undefined ? { open: { noteId: sourceNote.fileId } } : {};
    if (sourceEdge) {
      // 線の名前だけではどのノートの線か分からないので、ノートも別に並べる
      out.push({ kind: "edge", label: formatMemoEdgeLabel(sourceEdge), ...open });
      out.push({ kind: "note", label: title, ...open });
    } else if (sourceNote.blockId && !sourceAsset) {
      const block = sourceNote.blockText?.trim();
      out.push({ kind: "block", label: block ? `${title} › ${block}` : title, ...open });
    } else {
      out.push({ kind: "note", label: title, ...open });
    }
  } else if (sourceEdge) {
    out.push({ kind: "edge", label: formatMemoEdgeLabel(sourceEdge) });
  }
  return out;
}
