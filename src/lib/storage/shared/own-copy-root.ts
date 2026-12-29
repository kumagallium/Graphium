// 自分の共有コピーを置いた共有フォルダの控え（手元だけ。共有フォルダには書かない）。
//
// 共有フォルダが複数あっても出し先を取り違えないように、「どこに出したか」を手元で覚えておく。

import { ownGet } from "../../own-table";

const KEY = "graphium-shared-own-root";

/** localStorage に置いた「id → 文字列」の表を読む。読めない・形の違うものは空として扱う */
export function readStringTable(key: string): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (kv): kv is [string, string] => typeof kv[1] === "string" && kv[1] !== "",
      ),
    );
  } catch {
    return {};
  }
}

export function writeStringTable(key: string, table: Record<string, string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(table));
  } catch {
    // 控えが残せなくても共有は成立している
  }
}

const readAll = () => readStringTable(KEY);

/** 控えの表をまとめて読む（一覧の印のように、件数ぶん引くとき） */
export const readOwnCopyRoots = (): Record<string, string> => readAll();
const writeAll = (map: Record<string, string>) => writeStringTable(KEY, map);

export function getOwnCopyRoot(id: string): string | null {
  return ownGet(readAll(), id) ?? null;
}

export function rememberOwnCopyRoot(id: string, root: string): void {
  const map = readAll();
  if (ownGet(map, id) === root) return;
  writeAll({ ...map, [id]: root });
}

/**
 * 自分の共有コピーを書いた先が控えと違うとき（利用者が出し先を選び直した・移した）は、
 * 控えを書いた先に置き換える。控えが無ければ何もしない
 */
export function updateOwnCopyRoot(id: string, root: string): void {
  if (getOwnCopyRoot(id) !== null) rememberOwnCopyRoot(id, root);
}

/** root から共有を外したとき。控えがほかのフォルダを指していれば残す */
export function forgetOwnCopyRoot(id: string, root: string): void {
  const map = readAll();
  if (ownGet(map, id) !== root) return;
  delete map[id];
  writeAll(map);
}

/** 共有そのものをやめたとき。どのフォルダを指していても控えを捨てる */
export function clearOwnCopyRoot(id: string): void {
  const map = readAll();
  if (ownGet(map, id) === undefined) return;
  delete map[id];
  writeAll(map);
}

/** テスト用: 控えを捨てる */
export function __clearOwnCopyRootsForTest(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* localStorage が無い環境 */
  }
}
