// PROV-JSON-LD の一括書き出し（全件・選んだノート）を、保存済みのデータから読んでダウンロードする。
//
// 中身を組むのは bulk-export.ts（純粋な関数）。ここは保存先から読む・ZIP にする・落とすだけ。
// 設定 → ストレージ →「書き出しとバックアップ」と、ノート一覧の選択バーの「その他」から呼ばれる。
// 対象の決め方・ZIP の作り方は Markdown の一括書き出し（markdown-export/bulk-export.ts）に揃える:
// 全件は provider.listFiles() の全ノート（アーカイブ・ゴミ箱も含む）、選択は渡された ID。
//
// 素材つき（withMaterials）のときは、ノートが使う素材の実体と読み取った文字も ZIP に入れる
// （bulk-materials.ts）。実体はすでに圧縮された形式が多いので、圧縮せずに入れる。

import { zipSync, strToU8, type Zippable } from "fflate";
import type { StorageProvider } from "../../lib/storage/types";
import { downloadBlob } from "../../lib/download-file";
import { isTauri } from "../../lib/platform";
import { readIndexFile } from "../navigation/index-file";
import { readCaptureIndex } from "../mobile-capture/capture-store";
import { readMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { loadAuthorIdentity } from "../identity/store";
import type { BulkExportResult } from "../markdown-export/bulk-export";
import { buildProvZipFiles, type BulkProvContext, type BulkProvEntries } from "./bulk-export";
import type { MaterialReader } from "./bulk-materials";

export type ProvExportOptions = {
  /** ノートが使っている素材（実体と読み取った文字）も ZIP に入れる */
  withMaterials?: boolean;
};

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

/**
 * 保存先から素材を読む口。
 * - 実体: readMediaBytes（blob URL を作らない）。無いプロバイダでは素材を入れない
 * - 文字: 音声の文字起こし（デスクトップ版だけが読める transcript.json）→ 保存済みの本文（会話の素材など）
 */
function materialReaderFor(provider: StorageProvider): MaterialReader {
  return {
    async readBytes(entry: MediaIndexEntry, maxBytes: number) {
      if (!provider.readMediaBytes) return undefined;
      const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
      return provider.readMediaBytes(fileId, maxBytes);
    },
    async readText(entry: MediaIndexEntry) {
      if (entry.type === "audio" && isTauri()) {
        const { loadTranscriptText } = await import("../meeting-recorder/transcript-text");
        const text = await loadTranscriptText(entry.fileId).catch(() => null);
        if (text) return text;
      }
      if (entry.type === "conversation" && provider.loadMediaText) {
        return (await provider.loadMediaText(entry.fileId).catch(() => undefined)) ?? null;
      }
      return null;
    },
  };
}

async function downloadZip(result: BulkProvEntries, zipName: string): Promise<void> {
  const entries: Zippable = {};
  for (const [path, text] of result.files) entries[path] = strToU8(text);
  // 素材の実体は圧縮しない（画像・PDF・音声・動画はたいてい圧縮済みで、縮まずに時間だけかかる）
  for (const [path, bytes] of result.binaries) entries[path] = [bytes, { level: 0 }];
  const zipped = zipSync(entries);
  const blob = new Blob([zipped as unknown as BlobPart], { type: "application/zip" });
  await downloadBlob(blob, zipName);
}

function zipNameOf(options: ProvExportOptions): string {
  return `graphium-notes-prov${options.withMaterials ? "-with-materials" : ""}-${dateStamp()}.zip`;
}

function resultOf(result: BulkProvEntries, options: ProvExportOptions): BulkExportResult {
  return {
    exported: result.exported,
    failed: result.failed,
    ...(options.withMaterials ? { skippedMaterials: result.skippedMaterials } : {}),
  };
}

/**
 * 選んだノートの PROV-JSON-LD をダウンロードする（ノート一覧の選択バー用）。
 * 素材なしで、書き出せたのが 1 件・計画の PROV も無いなら `.jsonld` をそのまま、それ以外は ZIP にする。
 * 1 件も書き出せなければ何も落とさない。
 */
export async function exportNotesAsProvJsonLd(
  provider: StorageProvider,
  noteIds: string[],
  options: ProvExportOptions = {},
): Promise<BulkExportResult> {
  const ctx = await readContext();
  const result = await buildProvZipFiles(noteIds, (id) => provider.loadFile(id), ctx, new Date(), {
    ...(options.withMaterials ? { materials: materialReaderFor(provider) } : {}),
  });
  if (result.exported === 0) return { exported: 0, failed: result.failed };
  const noteFiles = [...result.files.keys()].filter((p) => p.startsWith("notes/"));
  if (!options.withMaterials && result.exported === 1 && result.plans === 0 && result.failed === 0) {
    const path = noteFiles[0];
    const blob = new Blob([result.files.get(path)!], { type: "application/ld+json" });
    await downloadBlob(blob, path.slice("notes/".length));
  } else {
    await downloadZip(result, zipNameOf(options));
  }
  return resultOf(result, options);
}

/** 全ノートの PROV-JSON-LD を ZIP でダウンロードする（設定 → ストレージ） */
export async function exportAllNotesAsProvZip(
  provider: StorageProvider,
  options: ProvExportOptions = {},
): Promise<BulkExportResult> {
  const files = await provider.listFiles();
  const ctx = await readContext();
  const result = await buildProvZipFiles(files.map((f) => f.id), (id) => provider.loadFile(id), ctx, new Date(), {
    ...(options.withMaterials ? { materials: materialReaderFor(provider) } : {}),
  });
  await downloadZip(result, zipNameOf(options));
  return resultOf(result, options);
}
