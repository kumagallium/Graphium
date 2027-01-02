// フォルダの中のノートを「まだ共有していない」「共有したあとに変更がある」「最新」に仕分ける。
//
// 判定はノートの実体（sharedRef と中身の指紋）で行う。索引の sharedEntryId だけでは、
// 変更の有無も、「変更の提案」として共有中のノートも見分けられないため。

import { cleanFolderPath } from "../../lib/folder-path";
import type { GraphiumDocument } from "../../lib/document-types";
import { ownGet } from "../../lib/own-table";
import type { NoteIndexEntry } from "../navigation/index-file";
import { folderShareKey, type FolderShareLinks } from "./folder-share-link";
import { isChangedSinceShared } from "./shared-content";

export type FolderShareStatus = "new" | "changed" | "current" | "proposal" | "missing" | "unreadable";

export type FolderShareItem = {
  noteId: string;
  title: string;
  status: FolderShareStatus;
  /** 共有エントリの id（共有しているときだけ） */
  sharedId?: string;
  /** 子フォルダに入っているときの、その子フォルダの名前 */
  subfolder?: string;
};

type IndexNote = Pick<
  NoteIndexEntry,
  "noteId" | "title" | "noteContexts" | "wikiKind" | "source" | "deletedAt" | "archivedAt" | "modifiedAt"
>;

/**
 * フォルダ（子フォルダを含む）に入っている、人が書いた生きているノート。
 * 左ナビの件数（collectFolderSource）と同じ除外規則。
 * 自分の共有先を持つ子フォルダのノートは、親の側では扱わない（別の人が読む場所かもしれない）。
 */
export function collectFolderShareNotes<T extends IndexNote>(
  notes: readonly T[],
  path: string,
  links: FolderShareLinks,
): { notes: { entry: T; subfolder?: string }[]; separateFolders: string[] } {
  const key = folderShareKey(path);
  const out: { entry: T; subfolder?: string }[] = [];
  const separate = new Map<string, string>();
  for (const entry of notes) {
    if (entry.wikiKind || entry.source === "skill" || entry.deletedAt || entry.archivedAt) continue;
    let hit = false;
    let subfolder: string | undefined;
    for (const context of entry.noteContexts ?? []) {
      const k = folderShareKey(context);
      if (k === key) {
        hit = true;
        subfolder = undefined;
        break;
      }
      if (!k.startsWith(`${key}/`)) continue;
      const path = cleanFolderPath(context);
      const name = path.slice(path.indexOf("/") + 1);
      if (ownGet(links, k)) {
        separate.set(k, name);
        continue;
      }
      hit = true;
      subfolder ??= name;
    }
    if (hit) out.push({ entry, ...(subfolder ? { subfolder } : {}) });
  }
  return { notes: out, separateFolders: [...separate.values()] };
}

export async function statusOf(doc: GraphiumDocument | null): Promise<FolderShareStatus> {
  if (!doc) return "unreadable";
  if (!doc.sharedRef) return "new";
  if (doc.sharedRef.type === "proposal") return "proposal";
  return (await isChangedSinceShared(doc)) ? "changed" : "current";
}

/** 共有フォルダの一覧に、この共有 id の写しが見えているか（共有をやめたノートの判定はここが土台） */
export function hasListedCopy(entryRoots: Readonly<Record<string, string>>, sharedId: string): boolean {
  return !!ownGet(entryRoots, sharedId);
}

/**
 * 共有の記録はあるのに、共有フォルダに写しが見つからないノートを分ける（共有をやめた・届かない・
 * 登録を外した）。「変更がある」として出すと、やめた共有がまとめて元に戻り、選んだ共有先が
 * 前と違えば、別の人が読む場所へ出てしまう。もう一度共有するかは、そのノートを開いて決めてもらう
 */
export function markMissingCopies(
  items: readonly FolderShareItem[],
  entryRoots: Readonly<Record<string, string>>,
): FolderShareItem[] {
  return items.map((i) =>
    (i.status === "changed" || i.status === "current") && !(i.sharedId && hasListedCopy(entryRoots, i.sharedId))
      ? { ...i, status: "missing" }
      : i,
  );
}

/** 読み終えた結果の使い回し（一覧を開いている間だけ）。ノートが保存されたら読み直す */
export type FolderShareScanCache = Map<string, { stamp: string; item: FolderShareItem }>;

const CONCURRENCY = 4;

/** ノートを開いて仕分ける。途中で不要になったら null */
export async function scanFolderShare(
  notes: readonly { entry: IndexNote; subfolder?: string }[],
  loadNote: (id: string) => Promise<GraphiumDocument | null>,
  opts: {
    isCancelled?: () => boolean;
    onProgress?: (done: number) => void;
    cache?: FolderShareScanCache;
  } = {},
): Promise<FolderShareItem[] | null> {
  const out = new Array<FolderShareItem>(notes.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < notes.length && !opts.isCancelled?.()) {
      const i = next++;
      const { entry, subfolder } = notes[i];
      const hit = opts.cache?.get(entry.noteId);
      // フォルダの付け替えは更新日時を進めないが、共有の中身には入るので一緒に見る
      const stamp = JSON.stringify([entry.modifiedAt, entry.noteContexts ?? []]);
      let item: FolderShareItem;
      if (hit && hit.stamp === stamp) {
        item = { ...hit.item, title: entry.title };
      } else {
        const doc = await loadNote(entry.noteId).catch(() => null);
        item = {
          noteId: entry.noteId,
          title: entry.title,
          status: await statusOf(doc),
          ...(doc?.sharedRef ? { sharedId: doc.sharedRef.id } : {}),
        };
        // 読めなかった結果は覚えない（次に読めるかもしれない）
        if (item.status !== "unreadable") opts.cache?.set(entry.noteId, { stamp, item });
      }
      delete item.subfolder;
      out[i] = subfolder ? { ...item, subfolder } : item;
      opts.onProgress?.(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, notes.length) }, worker));
  return opts.isCancelled?.() ? null : out;
}

/** いま共有するとよいものの数（外したノートは数えない） */
export function countFolderSharePending(
  items: readonly FolderShareItem[],
  skipped: readonly string[],
): { fresh: number; changed: number } {
  const skip = new Set(skipped);
  return {
    fresh: items.filter((i) => i.status === "new" && !skip.has(i.noteId)).length,
    changed: items.filter((i) => i.status === "changed" && !skip.has(i.noteId)).length,
  };
}
