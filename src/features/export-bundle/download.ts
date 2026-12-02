// ノートの書き出し（選んだノート・全ノート）を、保存済みのデータから読んでダウンロードする。
//
// 中身を組むのは prov-export/bulk-export.ts（保存先に触れない）。ここは保存先から読む・ZIP にする・落とすだけ。
// ノート一覧の選択バーの「その他」→「書き出す…」と、設定 → ストレージ →「全ノートを書き出す…」の
// 画面（ExportDialog）から呼ばれる。全件は provider.listFiles() の全ノート（アーカイブ・ゴミ箱も含む）。
//
// 何を入れるかは選べる（BundleOptions）: 来歴（PROV-JSON-LD）・Markdown・素材（実体と読み取った文字）。
// 素材の実体はすでに圧縮された形式が多いので、圧縮せずに入れる。

import { zipSync, strToU8, type Zippable } from "fflate";
import type { StorageProvider } from "../../lib/storage/types";
import { downloadBlob } from "../../lib/download-file";
import { isTauri } from "../../lib/platform";
import { readIndexFile } from "../navigation/index-file";
import { readCaptureIndex } from "../mobile-capture/capture-store";
import { readMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { loadAuthorIdentity } from "../identity/store";
import { graphiumDocToMarkdown, buildMarkdownFileContent } from "../markdown-export/doc-to-markdown";
import {
  buildProvZipFiles,
  PROV_ZIP_INDEX,
  type BulkProgress,
  type BulkProvContext,
  type BulkProvEntries,
} from "../prov-export/bulk-export";
import type { MaterialReader } from "../prov-export/bulk-materials";

/** 書き出す対象。"all" は全ノート */
export type ExportTarget = string[] | "all";

/** 何を入れるか */
export type BundleOptions = {
  markdown: boolean;
  prov: boolean;
  materials: boolean;
};

export type BundleProgress = BulkProgress;

/** 画面に出す結果 */
export type BundleResult = {
  /** 少なくとも 1 つのファイルを書き出せたノートの数 */
  notes: number;
  /** 書き出せなかったファイルの数（ノートの来歴・Markdown・計画の PROV） */
  failed: number;
  /** 入れた素材の数と合計バイト数 */
  materials: number;
  materialBytes: number;
  /** 入れられなかった素材の数（リンクした素材・大きすぎる・読めない。Web のブックマークは数えない） */
  skippedMaterials: number;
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
    console.warn("[export] failed to read app data:", e);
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

/** 素材の数の見込み（選ぶ画面に出す）。素材の索引の「使われている場所」から、実体を持つものを数える */
export async function estimateMaterialCount(target: ExportTarget): Promise<number> {
  const index = await readOrNull(readMediaIndex);
  const media: MediaIndexEntry[] = index?.media ?? [];
  const ids = target === "all" ? null : new Set(target);
  return media.filter(
    (m) =>
      m.type !== "url" &&
      !m.link &&
      (m.usedIn ?? []).some((u) => (ids ? ids.has(u.noteId) : true)),
  ).length;
}

/**
 * 選んだものが 1 種類で、書き出せたノートが 1 件・計画も素材も無いなら、ZIP にせずそのファイルだけ落とす。
 * 失敗した件数は画面に出す
 */
function singleFileOf(result: BulkProvEntries, options: BundleOptions): { path: string; mime: string } | null {
  const kinds = (options.markdown ? 1 : 0) + (options.prov ? 1 : 0);
  if (kinds !== 1 || options.materials || result.exported !== 1 || result.plans > 0) return null;
  const path = [...result.files.keys()].find((p) => p.startsWith("notes/"));
  if (!path) return null;
  return { path, mime: path.endsWith(".md") ? "text/markdown;charset=utf-8" : "application/ld+json" };
}

/** 書き出しを実行してダウンロードする */
export async function exportBundle(
  provider: StorageProvider,
  target: ExportTarget,
  options: BundleOptions,
  onProgress?: (p: BundleProgress) => void,
): Promise<BundleResult> {
  const noteIds = target === "all" ? (await provider.listFiles()).map((f) => f.id) : target;
  const ctx = await readContext();
  const result = await buildProvZipFiles(noteIds, (id) => provider.loadFile(id), ctx, new Date(), {
    prov: options.prov,
    ...(options.markdown
      ? { markdown: async (doc, title) => buildMarkdownFileContent(title, await graphiumDocToMarkdown(doc)) }
      : {}),
    ...(options.materials ? { materials: materialReaderFor(provider) } : {}),
    onProgress,
  });
  let materialBytes = 0;
  for (const bytes of result.binaries.values()) materialBytes += bytes.length;
  const summary: BundleResult = {
    notes: result.exported,
    failed: result.failed,
    materials: result.materials,
    materialBytes,
    skippedMaterials: result.skippedMaterials,
  };
  // 1 件も書き出せなければ何も落とさない（失敗の件数は画面に出る）
  if (result.exported === 0) return summary;

  const single = singleFileOf(result, options);
  if (single) {
    const blob = new Blob([result.files.get(single.path)!], { type: single.mime });
    await downloadBlob(blob, single.path.slice("notes/".length));
    return summary;
  }
  // 索引を先頭に置く（ZIP を開いたとき最初に目に入るように）
  const entries: Zippable = { [PROV_ZIP_INDEX]: strToU8(result.files.get(PROV_ZIP_INDEX) ?? "") };
  for (const [path, text] of result.files) if (path !== PROV_ZIP_INDEX) entries[path] = strToU8(text);
  // 素材の実体は圧縮しない（画像・PDF・音声・動画はたいてい圧縮済みで、縮まずに時間だけかかる）
  for (const [path, bytes] of result.binaries) entries[path] = [bytes, { level: 0 }];
  const zipped = zipSync(entries);
  const blob = new Blob([zipped as unknown as BlobPart], { type: "application/zip" });
  await downloadBlob(blob, `graphium-export-${dateStamp()}.zip`);
  return summary;
}
