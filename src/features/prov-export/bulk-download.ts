// PROV-JSON-LD の一括書き出し（全件・選んだノート）を、保存済みのデータから読んでダウンロードする。
//
// 中身を組むのは bulk-export.ts（純粋な関数）。ここは保存先から読む・ZIP にする・落とすだけ。
// 設定 → ストレージ →「書き出しとバックアップ」と、ノート一覧の選択バーの「その他」から呼ばれる。
// 対象の決め方・ZIP の作り方は Markdown の一括書き出し（markdown-export/bulk-export.ts）に揃える:
// 全件は provider.listFiles() の全ノート（アーカイブ・ゴミ箱も含む）、選択は渡された ID。

import { zipSync, strToU8, type Zippable } from "fflate";
import type { StorageProvider } from "../../lib/storage/types";
import { downloadBlob } from "../../lib/download-file";
import { readIndexFile } from "../navigation/index-file";
import { readCaptureIndex } from "../mobile-capture/capture-store";
import { readMediaIndex } from "../asset-browser/media-index";
import { loadAuthorIdentity } from "../identity/store";
import type { BulkExportResult } from "../markdown-export/bulk-export";
import { buildProvZipFiles, type BulkProvContext } from "./bulk-export";

/** yyyymmdd 形式の日付（zip ファイル名用） */
function dateStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

/** 読めなければ null（索引などが無くても、ノートの書き出しは続ける） */
async function readOrNull<T>(read: () => Promise<T | null>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    console.warn("[prov-export] failed to read app data:", e);
    return null;
  }
}

/** 保存済みの索引・メモ・素材・書いた人を読む */
async function readContext(): Promise<BulkProvContext> {
  const [noteIndex, captureIndex, mediaIndex] = await Promise.all([
    readOrNull(readIndexFile),
    readOrNull(readCaptureIndex),
    readOrNull(readMediaIndex),
  ]);
  return {
    noteIndex,
    captureIndex,
    mediaIndex: mediaIndex?.media ?? null,
    identity: loadAuthorIdentity() ?? undefined,
  };
}

async function downloadFiles(files: Map<string, string>, zipName: string): Promise<void> {
  const entries: Zippable = {};
  for (const [path, text] of files) entries[path] = strToU8(text);
  const zipped = zipSync(entries);
  const blob = new Blob([zipped as unknown as BlobPart], { type: "application/zip" });
  await downloadBlob(blob, zipName);
}

/**
 * 選んだノートの PROV-JSON-LD をダウンロードする（ノート一覧の選択バー用）。
 * 書き出せたのが 1 件で計画の PROV も無いなら `.jsonld` をそのまま、それ以外は ZIP にする。
 * 1 件も書き出せなければ何も落とさない。
 */
export async function exportNotesAsProvJsonLd(
  provider: StorageProvider,
  noteIds: string[],
): Promise<BulkExportResult> {
  const ctx = await readContext();
  const result = await buildProvZipFiles(noteIds, (id) => provider.loadFile(id), ctx);
  if (result.exported === 0) return { exported: 0, failed: result.failed };
  const noteFiles = [...result.files.keys()].filter((p) => p.startsWith("notes/"));
  if (result.exported === 1 && result.plans === 0 && result.failed === 0) {
    const path = noteFiles[0];
    const blob = new Blob([result.files.get(path)!], { type: "application/ld+json" });
    await downloadBlob(blob, path.slice("notes/".length));
  } else {
    await downloadFiles(result.files, `graphium-notes-prov-${dateStamp()}.zip`);
  }
  return { exported: result.exported, failed: result.failed };
}

/** 全ノートの PROV-JSON-LD を ZIP でダウンロードする（設定 → ストレージ） */
export async function exportAllNotesAsProvZip(provider: StorageProvider): Promise<BulkExportResult> {
  const files = await provider.listFiles();
  const ctx = await readContext();
  const result = await buildProvZipFiles(files.map((f) => f.id), (id) => provider.loadFile(id), ctx);
  await downloadFiles(result.files, `graphium-notes-prov-${dateStamp()}.zip`);
  return { exported: result.exported, failed: result.failed };
}
