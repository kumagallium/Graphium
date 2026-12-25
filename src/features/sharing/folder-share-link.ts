// フォルダと共有先の結び付け（「このフォルダは、いつもここへ共有する」の控え）と、
// まとめて共有するときに外したノートの控え。
//
// 共有フォルダのパスは端末ごとに違う（/Volumes/… と Z:\…）ので、共有フォルダの一覧（config.ts）と
// 同じく localStorage に持つ。ノートにも、同期されるファイルにも書かない。
//
// **自動では何も共有しない** — 共有するのは、いつも利用者が一覧を見て押したとき。
//
// 外したノートは、フォルダでなくノートに付けて覚える。フォルダに付けると、改名・合流・共有先の
// 変更・「忘れる」・親子のどちらから開いたかで控えが外れ、見せたくないノートがチェック済みに戻る。
//
// 共有先は id でなくパスで覚える。同じ登録のままパスだけ差し替えられたとき、
// 前とは違う人が読む場所へ、確かめずに出さないため（パスが変われば結び付きは効かない）。

import { useSyncExternalStore } from "react";
import { getSharedFolders } from "../../lib/storage/shared/config";
import { trustKey } from "../source-trust/trust";
import { ownGet, ownHas, ownSet } from "../../lib/own-table";

const KEY = "graphium-folder-share";

/** 表記ゆれをそろえたフォルダの鍵 → 共有先の共有フォルダのパス */
export type FolderShareLinks = Readonly<Record<string, string>>;

export type FolderShareMemory = {
  links: FolderShareLinks;
  /** 共有しないと決めたノートの id。どのフォルダから開いても、最初から外しておく */
  skipped: readonly string[];
};

const EMPTY: FolderShareMemory = { links: {}, skipped: [] };

/** 表記ゆれをそろえたフォルダの鍵 */
export const folderShareKey = trustKey;

/** 保存した文字列を読む。壊れた値・知らない形は捨てる */
export function parseFolderShareMemory(raw: string | null): FolderShareMemory {
  if (!raw) return EMPTY;
  try {
    const parsed = JSON.parse(raw) as { links?: unknown; skipped?: unknown } | null;
    if (!parsed || typeof parsed !== "object") return EMPTY;
    const links =
      parsed.links && typeof parsed.links === "object" && !Array.isArray(parsed.links)
        ? Object.fromEntries(
            Object.entries(parsed.links).filter((e): e is [string, string] => !!e[0] && typeof e[1] === "string" && !!e[1]),
          )
        : {};
    const skipped = Array.isArray(parsed.skipped)
      ? parsed.skipped.filter((x): x is string => typeof x === "string")
      : [];
    return { links, skipped };
  } catch {
    // 読めなければ控えなし（共有先をもう一度確かめるだけで、データは失わない）
    return EMPTY;
  }
}

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: FolderShareMemory = EMPTY;

export function getFolderShareMemory(): FolderShareMemory {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // localStorage が使えない環境では持たないだけ
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parseFolderShareMemory(raw);
  }
  return cached;
}

function write(patch: Partial<FolderShareMemory>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getFolderShareMemory(), ...patch }));
  } catch {
    // 覚えられないだけ。次も共有先を確かめてから共有する
  }
  for (const l of listeners) l();
}

/** そのフォルダの共有先。登録から消えた共有フォルダなら null */
export function getFolderShareRoot(path: string, links: FolderShareLinks = getFolderShareMemory().links): string | null {
  const root = ownGet(links, folderShareKey(path));
  return root && getSharedFolders().some((f) => f.root === root) ? root : null;
}

export function setFolderShareRoot(path: string, root: string): void {
  write({ links: { ...getFolderShareMemory().links, [folderShareKey(path)]: root } });
}

/** 共有先だけを忘れる。外したノートの控えは残す */
export function forgetFolderShareRoot(path: string): void {
  const links = { ...getFolderShareMemory().links };
  delete links[folderShareKey(path)];
  write({ links });
}

/** 一覧で外したノートを覚え、チェックを付けたノートの控えを消す（一覧に出なかったノートの控えは残す） */
export function rememberSkippedNotes(off: readonly string[], on: readonly string[]): void {
  const next = new Set(getFolderShareMemory().skipped);
  for (const id of on) next.delete(id);
  for (const id of off) next.add(id);
  write({ skipped: [...next] });
}

/** フォルダの改名に追従する（子も連れて動く）。移した先に既に共有先があれば、そちらを残す */
export function renameFolderShareLinks(from: string, to: string): void {
  const f = folderShareKey(from);
  const t = folderShareKey(to);
  if (!f || !t || f === t) return;
  const next: Record<string, string> = {};
  const moved: [string, string][] = [];
  for (const [key, root] of Object.entries(getFolderShareMemory().links)) {
    if (key === f || key.startsWith(`${f}/`)) moved.push([t + key.slice(f.length), root]);
    else ownSet(next, key, root);
  }
  if (moved.length === 0) return;
  for (const [key, root] of moved) if (!ownHas(next, key)) ownSet(next, key, root);
  write({ links: next });
}

/** フォルダの削除（子も）。同じ名前で作り直したときに、古い共有先が効かないように */
export function removeFolderShareLinksUnder(path: string): void {
  const k = folderShareKey(path);
  const links = getFolderShareMemory().links;
  const next = Object.fromEntries(Object.entries(links).filter(([key]) => key !== k && !key.startsWith(`${k}/`)));
  if (Object.keys(next).length !== Object.keys(links).length) write({ links: next });
}

export function useFolderShareMemory(): FolderShareMemory {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getFolderShareMemory,
    getFolderShareMemory,
  );
}
