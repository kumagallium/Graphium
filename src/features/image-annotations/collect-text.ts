// 注釈の文字を、ノートの検索用に集める（純関数）。
//
// 画像の注釈（page.imageAnnotations）と、チャートの注釈（chart ブロックの config.annotations）の
// 「文字」の注釈だけを改行区切りで集める。索引構築（navigation/index-file.ts）が使い、
// OCR の文字（media-ocr/collect.ts）と同じ「ノートの検索だけに効く欄」に入る。
// 他人の共有ノートからも来るので、どちらも消毒の関所（sanitizeAnnotations / parseChartAnnotations）を通す。

import { parseChartAnnotations } from "../../blocks/chart/chart-annotations";
import { cutAt } from "../../lib/ocr-text";
import { MAX_ANNOTATIONS_PER_NOTE, sanitizeAnnotations } from "./geometry";

/** 1 ノート分の注釈の文字の総量の上限（索引に入る量を抑える） */
export const MAX_ANNOTATION_TEXT_TOTAL_CHARS = 100_000;

/** ブロック木を深さ優先でたどり、チャートの config（JSON 文字列）を渡して注釈の文字を集める */
function collectChartAnnotationTexts(blocks: unknown, out: string[], budget: { left: number }): void {
  if (!Array.isArray(blocks)) return;
  for (const block of blocks) {
    if (budget.left <= 0) return;
    if (!block || typeof block !== "object") continue;
    const b = block as { type?: unknown; props?: { config?: unknown }; children?: unknown };
    if (b.type === "chart" && typeof b.props?.config === "string" && b.props.config.includes("annotations")) {
      try {
        const parsed = JSON.parse(b.props.config) as { annotations?: unknown };
        for (const a of parseChartAnnotations(parsed?.annotations)) {
          if (a.kind === "text" && a.text.trim()) {
            out.push(a.text);
            budget.left -= 1;
          }
        }
      } catch {
        // 壊れた config は注釈なしとして飛ばす
      }
    }
    collectChartAnnotationTexts(b.children, out, budget);
  }
}

/**
 * ページから、画像とチャートの注釈の文字を集める。改行区切り。無ければ undefined（索引に空のキーを残さない）。
 * 複数行の注釈は 1 行ずつに分けず、そのまま 1 つの文字として並べる。
 */
export function collectAnnotationText(
  page: { blocks?: unknown; imageAnnotations?: unknown } | undefined,
): string | undefined {
  if (!page) return undefined;
  const texts: string[] = [];
  const raw = page.imageAnnotations;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    let total = 0;
    for (const [blockId, items] of Object.entries(raw as Record<string, unknown>)) {
      if (blockId === "__proto__") continue;
      if (total >= MAX_ANNOTATIONS_PER_NOTE) break;
      for (const a of sanitizeAnnotations(items)) {
        total += 1;
        if (a.kind === "text") texts.push(a.text);
      }
    }
  }
  collectChartAnnotationTexts(page.blocks, texts, { left: MAX_ANNOTATIONS_PER_NOTE });
  if (texts.length === 0) return undefined;
  return cutAt(texts.join("\n"), MAX_ANNOTATION_TEXT_TOTAL_CHARS);
}
