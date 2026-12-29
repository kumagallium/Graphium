// 見本のリンクの行き先が実在するか — 消えたノートの id などを指すリンクを見分ける。

import { parseHash } from "../../hooks/use-hash-router";
import type { StorageProvider } from "../storage/types";

const WIKI_PREFIX = "wiki:";

/** 読み取りに失敗したら true（利用者の行き先を奪わない側に倒す） */
export async function demoTargetExists(hash: string, provider: StorageProvider): Promise<boolean> {
  const route = parseHash(hash);
  const noteIds = async () => new Set((await provider.listFiles()).map((f) => f.id));
  const wikiIds = async () => new Set(((await provider.listWikiFiles?.()) ?? []).map((f) => f.id));
  const exists = async (id: string, notes: Set<string>, wiki: Set<string>) =>
    id.startsWith(WIKI_PREFIX) ? wiki.has(id.slice(WIKI_PREFIX.length)) : notes.has(id);
  try {
    switch (route.view) {
      case "home":
        return false;
      case "editor":
        return exists(route.fileId, await noteIds(), await wikiIds());
      case "wiki-editor":
        return (await wikiIds()).has(route.wikiId);
      case "compare": {
        const notes = await noteIds();
        const wiki = await wikiIds();
        let found = 0;
        for (const id of route.ids) if (await exists(id, notes, wiki)) found++;
        return found >= 2;
      }
      default:
        return true;
    }
  } catch {
    return true;
  }
}
