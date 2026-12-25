// MCP 側の wiki ページ保存（MaintenanceHost.saveWikiFile の fs 実装）。
// 仕様: docs/internal/mcp-upkeep-stage3-spec-2026-10.md §3.1（save.ts）
//
// - 版スナップショット（snapshotBeforeAiRewrite）は取らない。戻す手段は maint-copy と undo_operation
// - media-index.json の usedIn と埋め込み（意味検索）は更新しない（アプリで次に保存したときに追いつく）
// - 例外は throw する（host.ts の saveWikiFile が握って false を返す）

import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { WikiSaveOptions } from "../../hooks/use-file-manager";
import type { GraphiumDocument } from "../../lib/document-types";
import { recordRevision } from "../../features/document-provenance/tracker";
import { assertWritableDocumentVersion } from "../../lib/document-version-gate";
import { stampDocumentVersion } from "../../lib/document-version";
import { resetSearchIndex } from "../search";
import { readNoteIncludingTrashed, wikiDir } from "../vault";
import { writeFileAtomic } from "./atomic-write";
import { removeEntry, upsertEntry } from "./index-store";

/** 関所の判定用に、wiki/<id>.json の版と題だけを生で読む（無い・読めないときは null） */
function readDiskWikiDocForGate(root: string, wikiId: string): { version?: number; title?: string } | null {
  if (!wikiId || /[\\/]/.test(wikiId) || wikiId.includes("..")) return null;
  const path = join(wikiDir(root), `${wikiId}.json`);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { version?: number; title?: string } | null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/** wiki/<id>.json を書き、索引のエントリを作り直し、検索索引を捨てる。成功で true */
export async function saveWikiFileToVault(
  root: string,
  wikiId: string,
  doc: GraphiumDocument,
  options?: WikiSaveOptions,
): Promise<boolean> {
  // 関所: ディスクにあるページ（作り直す経路では、書く doc の版は自分の版になるので、ディスクの版を見る）
  // か書く doc が、新しい版のアプリが保存したものなら書かない。ファイルにも索引にも触れない
  assertWritableDocumentVersion(readDiskWikiDocForGate(root, wikiId));
  assertWritableDocumentVersion(doc);
  let toWrite = doc;
  if (options?.activityType) {
    // 書く直前にディスクから読んだ内容を「前のページ」にする（save-answer.ts と同じ呼び方）
    const prevPage = readNoteIncludingTrashed(wikiId, root)?.pages[0] ?? null;
    toWrite = await recordRevision(doc, prevPage, options.activityType, {
      agentLabel: options.agentLabel,
      force: true,
      sources: options.sources,
    });
  }
  // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7）
  toWrite = stampDocumentVersion(toWrite);
  await writeFileAtomic(join(wikiDir(root), `${wikiId}.json`), JSON.stringify(toWrite, null, 2));
  await upsertEntry(root, wikiId, toWrite);
  resetSearchIndex();
  return true;
}

/**
 * 新規ページの保存が途中で失敗したとき、書いたファイルと索引のエントリを片付ける（ベストエフォート）。
 * 孤児のページ（記録にも索引にも無いファイル）を残さないため。失敗は握る
 */
export async function discardNewWikiFile(root: string, wikiId: string): Promise<void> {
  await rm(join(wikiDir(root), `${wikiId}.json`), { force: true }).catch(() => undefined);
  await removeEntry(root, wikiId).catch(() => undefined);
  resetSearchIndex();
}
