// 封筒の形が違って一覧から外したファイルの id を特定する。
//
// 一覧（provider.list）は「読めないものがあった」件数しか返さないので、どの共有物の話かが分からないと、
// 無関係な 1 件の壊れたファイルで、全部の再共有が止まってしまう。読めないものがあったときだけ呼ぶ。

import { invoke } from "@tauri-apps/api/core";
import type { SharedEntryType } from "../../lib/storage/shared";
import { isValidSharedId } from "../../lib/storage/shared/id";
import { TYPE_TO_FOLDER } from "../../lib/storage/shared/local-folder";
import { normalizeEnvelope } from "../../lib/storage/shared/normalize";

/** 読めない封筒のうち、中の id が分かるもの。1 件の読めないファイルにつき 1 要素。失敗は空 */
export async function findUnreadableIds(root: string, type: SharedEntryType): Promise<string[]> {
  try {
    const raw = await invoke<unknown>("shared_list", { root, entryType: TYPE_TO_FOLDER[type] });
    const jsons = Array.isArray(raw) ? raw : (raw as { entries?: unknown } | null)?.entries;
    if (!Array.isArray(jsons)) return [];
    const out: string[] = [];
    for (const json of jsons) {
      try {
        const parsed = JSON.parse(String(json)) as { entry?: unknown; body_base64?: unknown };
        const id = (parsed.entry as { id?: unknown } | null | undefined)?.id;
        if (typeof id !== "string" || !isValidSharedId(id)) continue;
        if (typeof parsed.body_base64 === "string" && normalizeEnvelope(parsed.entry)) continue;
        out.push(id);
      } catch {
        // id が分からないものは数に入れない（呼び出し側がフォルダ単位で扱う）
      }
    }
    return out;
  } catch {
    return [];
  }
}
