// Word (.docx) から埋め込み画像のみを取り出す。
// mammoth の convertImage コールバックで各画像を File 化し、HTML 出力は捨てる。
// 取り出した File 列を呼び出し側でメディア層に登録する想定。
//
// import.ts と同じ MIME フィルタ（renderable-image.ts）を使う。
// ブラウザで表示できない形式は PNG / SVG への変換を試み（EMF / TIFF）、
// 変換できないもの（WMF / 不明形式 など）だけ黙ってスキップする。

import mammoth from "mammoth";
import { repackOfficeWithinLimits } from "../../lib/office-unzip";
import {
  RENDERABLE_IMAGE_EXTS,
  convertNonRenderableImage,
  isRenderableImageMime,
} from "./renderable-image";

export type DocxImageExtractStats = {
  /** mammoth が convertImage を呼び出した総回数 */
  attempted: number;
  /** ブラウザで表示できない形式でスキップした数 */
  skipped: number;
  /** 取り出せた File 数 */
  collected: number;
};

export type DocxImageExtractResult = {
  files: File[];
  stats: DocxImageExtractStats;
};

/**
 * .docx の arrayBuffer から埋め込み画像のみを取り出す。
 * mammoth.convertToHtml の副作用で画像を回収する。HTML 出力は破棄。
 */
export async function extractDocxImages(
  arrayBuffer: ArrayBuffer,
  baseTitle: string,
): Promise<DocxImageExtractResult> {
  const files: File[] = [];
  const stats: DocxImageExtractStats = { attempted: 0, skipped: 0, collected: 0 };

  // 展開すると巨大な .docx は mammoth に渡さない。渡すのは詰め直した zip
  const safeBuffer = repackOfficeWithinLimits(new Uint8Array(arrayBuffer)).buffer;

  await mammoth.convertToHtml(
    { arrayBuffer: safeBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        stats.attempted++;
        const readBytes = async () => {
          const base64 = await image.readAsBase64String();
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          return bytes;
        };
        if (!isRenderableImageMime(image.contentType)) {
          // 非対応形式は変換を試し、ダメならスキップ
          try {
            const bytes = await readBytes();
            const converted = await convertNonRenderableImage(
              image.contentType,
              bytes.buffer,
              `${baseTitle}-${crypto.randomUUID().slice(0, 8)}`,
            );
            if (converted) {
              files.push(converted);
              stats.collected++;
              return { src: "" };
            }
          } catch (err) {
            console.warn("[docx-extract-images] 非対応画像形式の変換失敗:", err);
          }
          stats.skipped++;
          return { src: "" };
        }
        try {
          const bytes = await readBytes();
          const ext = RENDERABLE_IMAGE_EXTS[image.contentType.toLowerCase()];
          const blob = new Blob([bytes], { type: image.contentType });
          const file = new File(
            [blob],
            `${baseTitle}-${crypto.randomUUID().slice(0, 8)}.${ext}`,
            { type: image.contentType },
          );
          files.push(file);
          stats.collected++;
        } catch (err) {
          console.error("[docx-extract-images] 画像読み出し失敗:", err);
        }
        return { src: "" };
      }),
    },
  );

  return { files, stats };
}
