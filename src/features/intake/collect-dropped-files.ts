// ドロップされたファイル群の収集
//
// DataTransfer.items[i].webkitGetAsEntry() が使えるブラウザでは、フォルダごと
// 落とされた場合に FileSystemDirectoryEntry を再帰的に辿ってフォルダ構造を
// 復元する。使えない環境（entry が全部 null 等）では dt.files をそのまま渡す
// フォールバックにする。
//
// ドットで始まるファイル・フォルダ（.obsidian, .git, .DS_Store 等）もここでは
// 落とさない。対象外の判定は classify（次段）に任せ、「何件除外したか」を
// 利用者に見せる方針のため、黙って捨てない。

import { type IntakeFile, toIntakeFiles } from "./types";

/** 既に手元にある File 1 件を IntakeFile に包む（getFile は同じ参照を返すだけ） */
function fileToIntakeFile(file: File, path: string): IntakeFile {
  return { path, name: file.name, type: file.type, size: file.size, getFile: async () => file };
}

// lib.dom.d.ts に無い File System Entries API の最小限の型
interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
}
interface FileSystemFileEntryLike extends FileSystemEntryLike {
  isFile: true;
  file(success: (file: File) => void, error?: (err: unknown) => void): void;
}
interface FileSystemDirectoryReaderLike {
  readEntries(
    success: (entries: FileSystemEntryLike[]) => void,
    error?: (err: unknown) => void,
  ): void;
}
interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  isDirectory: true;
  createReader(): FileSystemDirectoryReaderLike;
}

function entryToFile(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

/**
 * ディレクトリの全エントリを読み切る。Chrome 系は readEntries を 1 回呼ぶと
 * 最大 100 件しか返さない仕様があるため、空配列が返るまで繰り返し呼ぶ。
 */
function readAllEntries(reader: FileSystemDirectoryReaderLike): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntryLike[] = [];
    const readNext = () => {
      reader.readEntries((entries) => {
        if (entries.length === 0) {
          resolve(all);
          return;
        }
        all.push(...entries);
        readNext();
      }, reject);
    };
    readNext();
  });
}

async function walkEntry(entry: FileSystemEntryLike, out: IntakeFile[]): Promise<void> {
  if (entry.isFile) {
    const file = await entryToFile(entry as FileSystemFileEntryLike);
    // fullPath は "/foo/bar.md" 形式。先頭の "/" を落として相対パスにする
    const path = entry.fullPath.replace(/^\/+/, "");
    out.push(fileToIntakeFile(file, path));
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntryLike).createReader();
    const children = await readAllEntries(reader);
    for (const child of children) {
      await walkEntry(child, out);
    }
  }
}

/**
 * items から entry を取り、取れなくても item.getAsFile() が使えればファイルとして
 * 拾う（混在ドロップ対応）。1 件も取れなければ null を返し、呼び出し元で
 * dt.files へフォールバックする。
 *
 * 取り出しは全件ぶんを最初の await より前に済ませる。ドロップのイベントを抜けると
 * 項目は無効になり、辿りながら取り出すと 2 件目以降が黙って落ちる
 */
async function collectViaItems(items: DataTransferItem[]): Promise<IntakeFile[] | null> {
  const picked: (FileSystemEntryLike | File)[] = [];
  for (const item of items) {
    // webkitGetAsEntry は型定義上 DataTransferItem に存在するが、環境によっては
    // 未実装で undefined/null を返す
    const getEntry = (item as unknown as { webkitGetAsEntry?: () => FileSystemEntryLike | null })
      .webkitGetAsEntry;
    const entry = typeof getEntry === "function" ? getEntry.call(item) : null;
    if (entry) {
      picked.push(entry);
      continue;
    }
    // entry が取れなくても、この項目がファイルなら getAsFile で拾う
    const file = item.kind === "file" && typeof item.getAsFile === "function" ? item.getAsFile() : null;
    if (file) picked.push(file);
  }
  if (picked.length === 0) return null;

  const out: IntakeFile[] = [];
  for (const one of picked) {
    if (one instanceof File) out.push(fileToIntakeFile(one, one.name));
    else await walkEntry(one, out);
  }
  return out;
}

/** ドロップされた DataTransfer からファイル一覧を（フォルダなら再帰的に）収集する */
export async function collectDroppedFiles(dt: DataTransfer): Promise<IntakeFile[]> {
  const items = dt.items ? Array.from(dt.items) : [];

  if (items.length > 0) {
    const collected = await collectViaItems(items);
    if (collected !== null) return collected;
  }

  // entry も getAsFile も 1 件も取れなかったときだけ dt.files にフォールバック
  return toIntakeFiles(Array.from(dt.files ?? []));
}
