// 書き出しをフォルダへ直接書く流れ（デスクトップ版だけ。素材の大きさに上限が無い）。
//
// 書き出し先の選択・フォルダの作成・書き込みは Rust 側（export_folder.rs）が持ち、画面はパスを扱わない。
// ここは「場を開く → 中身を組みながら素材を置く → 文字のファイルを束ねて書く → 場を閉じる」の段取りだけ。
// Tauri の invoke は引数で差し替えられる（単体テスト用）。

import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { BulkProgress, BulkProvEntries } from "../prov-export/bulk-export";
import { PROV_ZIP_INDEX } from "../prov-export/bulk-export";

/** 1 回の書き込みに束ねる最大件数 */
export const WRITE_BATCH_FILES = 50;
/** 1 束の文字数の合計の上限（Rust 側の 1 回 64 MB に収まる余裕を持たせる） */
export const WRITE_BATCH_CHARS = 8_000_000;

export type FolderInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** 実際の invoke（Tauri のあるときだけ呼ばれる） */
export const tauriInvoke: FolderInvoke = async (command, args) => {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke(command, args);
};

type TextFile = { path: string; content: string };

/**
 * 文字のファイルを束にする。index.jsonld は最後（ほかが全部書けたあとに、索引が出来上がる）。
 * 1 束は 50 件まで・文字数の合計が WRITE_BATCH_CHARS を超えない範囲（1 件だけで超えるときは、そのファイルだけの束）。
 */
export function batchTextFiles(files: Map<string, string>): TextFile[][] {
  const ordered: TextFile[] = [];
  for (const [path, content] of files) if (path !== PROV_ZIP_INDEX) ordered.push({ path, content });
  const index = files.get(PROV_ZIP_INDEX);
  if (index !== undefined) ordered.push({ path: PROV_ZIP_INDEX, content: index });

  const batches: TextFile[][] = [];
  let current: TextFile[] = [];
  let chars = 0;
  for (const f of ordered) {
    const size = f.path.length + f.content.length;
    if (current.length > 0 && (current.length >= WRITE_BATCH_FILES || chars + size > WRITE_BATCH_CHARS)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(f);
    chars += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

type PlaceFn = (entry: MediaIndexEntry, base: string) => Promise<{ file: string; bytes: number } | undefined>;

export type FolderRun =
  | { cancelled: true }
  | {
      cancelled: false;
      folderName: string;
      entries: BulkProvEntries;
      /** 書けなかった文字のファイルの数（組み立てで失敗した分は entries.failed に入っている） */
      writeFailed: number;
    };

/**
 * フォルダへ書き出す。
 * - build: 中身を組む（place を reader に足して buildProvZipFiles を呼ぶ）。素材を選んでいないときは place を使わない
 * - 場を開けなかった（ダイアログをやめた）ときは何もせず cancelled を返す
 * - 場は必ず閉じる（失敗しても）
 */
export async function runFolderExport(params: {
  build: (place: PlaceFn) => Promise<BulkProvEntries>;
  /** 素材の索引の行から、データフォルダの中の素材の id を決める */
  fileIdOf: (entry: MediaIndexEntry) => string;
  onProgress?: (p: BulkProgress) => void;
  invoke?: FolderInvoke;
}): Promise<FolderRun> {
  const invoke = params.invoke ?? tauriInvoke;
  const started = await invoke<{ token: string; folderName: string } | null>("export_folder_begin");
  if (!started) return { cancelled: true };
  const { token, folderName } = started;
  try {
    const place: PlaceFn = async (entry, base) => {
      const copied = await invoke<{ file: string; bytes: number } | null>("export_folder_copy_media", {
        token,
        fileId: params.fileIdOf(entry),
        base,
      });
      return copied ?? undefined;
    };
    const entries = await params.build(place);
    let writeFailed = 0;
    // ZIP と同じく、1 件も書き出せなければ何も書かない
    if (entries.exported > 0 || entries.knowledge > 0) {
      const batches = batchTextFiles(entries.files);
      const total = entries.files.size;
      let done = 0;
      params.onProgress?.({ phase: "writing", done, total });
      for (const batch of batches) {
        const written = await invoke<number>("export_folder_write_texts", { token, files: batch });
        writeFailed += Math.max(0, batch.length - written);
        done += batch.length;
        params.onProgress?.({ phase: "writing", done, total });
      }
    }
    return { cancelled: false, folderName, entries, writeFailed };
  } finally {
    await invoke("export_folder_end", { token }).catch(() => undefined);
  }
}
