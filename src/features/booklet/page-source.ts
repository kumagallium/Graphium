// 綴じた PDF から、AI に読ませる 1 ページの写真を取り出す。
// ページは続けて読むので、開いた PDF を 1 冊だけ持っておく（読み終えたら releaseBookletPages で手放す）。

import { readBookletPdf, type JpegPage } from "./booklet-pdf";

let opened: { fileId: string; pages: Promise<JpegPage[]> } | null = null;

export async function bookletPageImage(fileId: string, page: number, load: () => Promise<Blob>): Promise<Blob> {
  if (opened?.fileId !== fileId) opened = { fileId, pages: load().then(readBookletPdf) };
  const mine = opened;
  try {
    const found = (await mine.pages)[page - 1];
    if (!found) throw new Error(`${page} ページ目がありません`);
    return found.blob;
  } catch (e) {
    // 開けなかった PDF を覚えたままにしない（次に押したときに開き直す）
    if (opened === mine) opened = null;
    throw e;
  }
}

export function releaseBookletPages(): void {
  opened = null;
}
