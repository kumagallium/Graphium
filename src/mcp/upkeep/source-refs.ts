// 資料 id（ノート id / pdf: / document: / url: / chat: / memo:）を TopicSourceRef に解決する。
// 仕様: docs/internal/mcp-upkeep-stage3-spec-2026-10.md §3.1（sources.ts）
// 既存の ../sources.ts（表示用の引き当て）とは別。ここは「実在する出典だけ」を通すための解決。

import { existsSync } from "node:fs";
import { join } from "node:path";

import type { TopicSourceRef } from "../../features/wiki/wiki-service";
import { readNote, readNoteRaw, notesDir } from "../vault";
import { readMediaIndexRaw } from "../media-index-raw";
import { describeSource, readMediaIndex } from "../sources";

export type SourceRefResolution = { refs: TopicSourceRef[]; missing: string[] };

/**
 * keepHidden: ページの今の資料にある id。ゴミ箱や「参照しない」でも題を引く（新しい出典にはできない）。
 * 保存する文書を作るための読み方で、結果の題は道具の返事に載せない
 */
export function resolveSourceRefs(
  ids: string[],
  root: string,
  keepHidden: ReadonlySet<string> = new Set(),
): SourceRefResolution {
  const refs: TopicSourceRef[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const title = resolveTitle(id, root, keepHidden.has(id));
    if (title) refs.push({ id, title });
    else missing.push(id);
  }
  return { refs, missing };
}

function resolveTitle(id: string, root: string, allowHidden: boolean): string | null {
  const colon = id.indexOf(":");
  const prefix = colon > 0 ? id.slice(0, colon) : "";
  const rest = colon > 0 ? id.slice(colon + 1) : id;

  // 今の資料は伏せずに引く。伏せて引くと題が ID に置き換わって保存される
  const media = () => (allowHidden ? readMediaIndexRaw(root) : readMediaIndex(root));

  // conversation: は AI との会話の素材。document と同じく素材の一覧から名前を引く。
  if (prefix === "pdf" || prefix === "document" || prefix === "conversation") {
    return media().get(rest)?.name?.trim() || null;
  }
  if (allowHidden && ["data", "image", "audio", "video"].includes(prefix)) {
    return media().get(rest)?.name?.trim() || null;
  }
  if (prefix === "url") {
    for (const m of media().values()) {
      if (m.type === "url" && m.url === rest) return m.name?.trim() || rest;
    }
    return null;
  }
  if (prefix === "chat" || prefix === "memo") {
    return describeSource(id, root).title || null;
  }
  // ノート id。wiki/ のページは出典にできないので、notes/ に実在するものだけ通す
  if (!existsSync(join(notesDir(root), `${id}.json`))) return null;
  const doc = allowHidden ? readNoteRaw(id, root) : readNote(id, root);
  if (!doc) return null;
  return doc.title?.trim() || id;
}
