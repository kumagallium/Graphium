// 素材の画像から読み取ったテキスト（端末内 OCR）を引く。
//
// 取得元は 2 つある:
//   1. 素材自身（media-index の ocrText）— 素材の詳細から読んだ結果。ノート未使用でも持てる
//   2. その画像を貼っているノートの page.mediaOcr — ノート側で読んだ結果
// 1 を優先し、無ければ 2 を探す。どちらも無ければ null。
//
// 詳細の「画像内のテキスト」と、素材ピークの「読み取った文字」の印が同じ答えを出すよう、
// 引き方をここに 1 つだけ持つ。

import { useEffect, useState } from "react";
import type { MediaIndexEntry } from "./media-index";
import { getActiveProvider } from "../../lib/storage/registry";
import { readOcrEntry, sanitizeOcrText } from "../../lib/ocr-text";

export function useMaterialOcrText(
  entry: Pick<MediaIndexEntry, "type" | "ocrText" | "usedIn">,
): [string | null, (text: string | null) => void] {
  const [ocrText, setOcrText] = useState<string | null>(null);
  const usedIn = entry.usedIn;
  const isImage = entry.type === "image";
  const indexOcrText = sanitizeOcrText(entry.ocrText) ?? null;

  useEffect(() => {
    if (!isImage) {
      setOcrText(null);
      return;
    }
    if (indexOcrText) {
      setOcrText(indexOcrText);
      return;
    }
    if (usedIn.length === 0) {
      setOcrText(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      for (const u of usedIn) {
        if (!u.noteId || !u.blockId) continue;
        try {
          const doc = await getActiveProvider().loadFile(u.noteId);
          const text = sanitizeOcrText(readOcrEntry(doc?.pages?.[0]?.mediaOcr, u.blockId)?.text);
          if (text) {
            if (!cancelled) setOcrText(text);
            return;
          }
        } catch {
          // 読めないノート（削除済み等）は飛ばす
        }
      }
      if (!cancelled) setOcrText(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [isImage, usedIn, indexOcrText]);

  return [ocrText, setOcrText];
}
