// カスタムブロックの「棚」: 素材の索引にある自作の HTML を、名前ごとのまとまり（版の並び）にする純関数
//
// 保存形式は何も足さない。自作の HTML は素材として保存され、ファイル名は html-keep.ts の fileNameFor
// （書き置きの名前 → `<名前>.html`）なので、その逆（拡張子を落として前後の空白を落とす）で名前を戻して
// 同じ名前の素材を「版」としてまとめる。新しい版 = 同じ名前で後から置いた素材。

import type { MediaIndexEntry } from "../asset-browser/media-index";
import { fileNameFor } from "../../blocks/mcp-app/html-keep";
import { isHtmlMaterial } from "./html-block";

/** 棚が使う素材の欄（索引のエントリの一部） */
export type ShelfMaterial = Pick<MediaIndexEntry, "fileId" | "name" | "type" | "mimeType" | "uploadedAt" | "usedIn" | "archivedAt">;

/** 名前ごとのまとまり 1 つ */
export type ShelfEntry<M extends ShelfMaterial = ShelfMaterial> = {
  name: string;
  /** 新しい順（置いた日時が同じ・無いものは、索引の後ろにあるほうを新しいとみなす） */
  versions: M[];
  latest: M;
  /** 全版の使い先ノートの id（重複なし） */
  usedNoteIds: string[];
  /** 最新の版を置いた日時 */
  updatedAt: string;
};

/** 素材のファイル名 → 名前（拡張子 .html / .htm を落とし、前後の空白を落とし、NFC に正規化する） */
export function shelfNameOf(fileName: string): string {
  return (fileName ?? "").normalize("NFC").trim().replace(/\.html?$/i, "").trim();
}

/**
 * ブロックの名前（書き置きの name）→ その名前で保存した素材が属するまとまりの名前。
 * 取り込み直後にそのまとまりを開くために使う（保存するときのファイル名 fileNameFor を通す）。
 * 既存のブロックとまとまりの突き合わせには使わない（newerVersionFor は自分の素材の名前を使う）
 */
export function shelfNameForBlock(blockName: string): string {
  return shelfNameOf(fileNameFor(blockName));
}

/** 並べ替えの鍵（置いた日時。読めなければ 0） */
function timeOf(m: { uploadedAt?: string }): number {
  const time = Date.parse(m.uploadedAt ?? "");
  return Number.isFinite(time) ? time : 0;
}

/** 新しさを比べる値（日時 → 索引の位置） */
function newer(a: { time: number; idx: number }, b: { time: number; idx: number }): number {
  return a.time - b.time || a.idx - b.idx;
}

/**
 * 素材の索引から、アーカイブされていない自作の HTML を集めて名前でまとめる。
 * まとまりは、最新の版を置いた日時の新しい順
 */
export function groupShelf<M extends ShelfMaterial>(media: readonly M[]): ShelfEntry<M>[] {
  const groups = new Map<string, { m: M; time: number; idx: number }[]>();
  media.forEach((m, idx) => {
    if (m.archivedAt || !isHtmlMaterial(m)) return;
    const name = shelfNameOf(m.name || m.fileId) || m.fileId;
    const list = groups.get(name);
    const item = { m, time: timeOf(m), idx };
    if (list) list.push(item);
    else groups.set(name, [item]);
  });
  const out: (ShelfEntry<M> & { rank: { time: number; idx: number } })[] = [];
  for (const [name, list] of groups) {
    list.sort((a, b) => newer(b, a));
    const used = new Set<string>();
    for (const { m } of list) for (const u of m.usedIn ?? []) used.add(u.noteId);
    out.push({
      name,
      versions: list.map((x) => x.m),
      latest: list[0].m,
      usedNoteIds: [...used],
      updatedAt: list[0].m.uploadedAt ?? "",
      rank: list[0],
    });
  }
  out.sort((a, b) => newer(b.rank, a.rank));
  return out.map(({ rank: _rank, ...entry }) => entry);
}

/**
 * ブロックの素材より新しい版があれば、その最新の版を返す（無ければ null）。
 * まとまりは、ブロック自身の素材の名前で決める（ブロックの tool では探さない）。
 * そのまとまりの最新が、ブロックの素材と違い、かつ新しいときだけ。
 * ブロックの素材が索引に無いときは、新しさを比べられないので null
 */
export function newerVersionFor<M extends ShelfMaterial>(media: readonly M[], block: { htmlFileId: string }): M | null {
  if (!block.htmlFileId) return null;
  const own = media.findIndex((m) => m.fileId === block.htmlFileId);
  if (own < 0) return null;
  const ownName = shelfNameOf(media[own].name || media[own].fileId) || media[own].fileId;
  const group = groupShelf(media).find((g) => g.name === ownName);
  if (!group || group.latest.fileId === block.htmlFileId) return null;
  const latestIdx = media.findIndex((m) => m.fileId === group.latest.fileId);
  const isNewer = newer({ time: timeOf(group.latest), idx: latestIdx }, { time: timeOf(media[own]), idx: own }) > 0;
  return isNewer ? group.latest : null;
}

/** 一覧の日時（「12/08 11:52」）。読めない日時は "—" */
export function formatShelfDate(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
