// 綴じた PDF のページごとの文字の置き場（appData の 1 素材 1 ファイル）。
// 書くのは AI の待ち行列（1 本）だけなので、読んで足して書く間に別の書き込みは入らない。

import { readAppDataFile, readAppDataFileStrict, writeAppDataFile } from "../../lib/storage/app-data-file";
import { getActiveProvider } from "../../lib/storage/registry";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import {
  cleanPageText, joinPageTexts, mergePageTexts, pageTextKey, parsePageTextFile, toPageTextFile,
  type PageReadings, type PageText, type PageTexts,
} from "./page-text-format";

const driveName = (fileId: string) => `.graphium-${pageTextKey(fileId)}.json`;

type Entry = Pick<MediaIndexEntry, "fileId" | "booklet" | "ocrText" | "ocrTextBy">;

/** AI が読んだページ。綴じた PDF でなければ空。別ファイルを読めないときは、索引の写しにある分だけ */
export async function loadPageTexts(entry: Entry | undefined): Promise<Map<number, PageText>> {
  if (!entry?.booklet) return new Map();
  let file: PageTexts = new Map();
  try {
    file = parsePageTextFile(await readAppDataFile(pageTextKey(entry.fileId), driveName(entry.fileId))) ?? new Map();
  } catch (err) {
    console.warn("ページの文字を読めませんでした:", entry.fileId, err);
  }
  return mergePageTexts(file, entry);
}

/** 取り込みに渡す形 */
export async function loadPageReadings(entry: Entry | undefined): Promise<PageReadings> {
  return new Map([...(await loadPageTexts(entry))].map(([n, p]) => [n, p.text]));
}

/** 全ページを 1 本にした文字。綴じた PDF でない・まだ読んでいないなら undefined */
export async function loadJoinedPageText(entry: Entry | undefined): Promise<string | undefined> {
  return joinPageTexts(await loadPageTexts(entry)) || undefined;
}

/** 1 ページ分を足して残し、足したあとの全ページを返す（同じページは置き換える） */
export async function savePageText(entry: Entry, page: number, text: string, by: string): Promise<PageTexts> {
  const key = pageTextKey(entry.fileId);
  // 読めないときに空として書くと、ほかのページが消える
  const file = parsePageTextFile(await readAppDataFileStrict(key, driveName(entry.fileId)));
  if (!file) throw new Error("Page text was saved by a newer version");
  const pages = mergePageTexts(file, entry);
  pages.set(page, { text: cleanPageText(text), by });
  await writeAppDataFile(key, driveName(entry.fileId), toPageTextFile(pages));
  return pages;
}

/** 続きを足した新しい版へ、前の版のページを写す。写したら true */
export async function copyPageTexts(from: Entry, toFileId: string): Promise<boolean> {
  const pages = await loadPageTexts(from);
  if (pages.size === 0) return false;
  await writeAppDataFile(pageTextKey(toFileId), driveName(toFileId), toPageTextFile(pages));
  return true;
}

/** PDF を完全に削除したとき、文字も残さない */
export async function deletePageTexts(fileId: string): Promise<void> {
  const provider = getActiveProvider();
  if (provider.deleteAppData) await provider.deleteAppData(pageTextKey(fileId));
  else await writeAppDataFile(pageTextKey(fileId), driveName(fileId), null);
}
