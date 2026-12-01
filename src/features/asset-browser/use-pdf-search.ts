// 素材 PDF ビューア内テキスト検索（Cmd+F）のフック。
//
// 検索対象は「描画済みの text-layer DOM」。react-pdf は全ページを同時に
// レンダリングするが完了は非同期なので、ページ描画・ズーム変更のたびに
// 再インデックス（＝再検索）する。状態管理は use-range-search.ts（読み物の検索と共通）。
//
// Cmd+F はノート本文検索（useDocumentSearch）が document の bubble フェーズで
// 拾っている。PDF にポインタが乗っている／フォーカスがあるときだけ、capture
// フェーズで先に奪って PDF 検索に回す。

import { useCallback, useEffect } from "react";
import { applyHighlights, clearHighlights, searchPages, type PdfSearchMatch } from "./pdf-search";
import {
  isFindKey,
  isPointedOrFocused,
  useRangeSearch,
  type RangeSearchControls,
} from "./use-range-search";

const paint = (matches: PdfSearchMatch[], activeIndex: number) => applyHighlights(matches, activeIndex);
const clear = () => clearHighlights();

export interface UsePdfSearchArgs {
  /** ビューア全体（Cmd+F をこの中でだけ奪う）。 */
  containerRef: React.RefObject<HTMLElement | null>;
  /** 縦スクロール領域（ヒット位置へのスクロールに使う）。 */
  scrollAreaRef: React.RefObject<HTMLElement | null>;
  /** ページ番号 → ページ要素。PdfViewer が registerPage で維持しているもの。 */
  pageRefs: React.MutableRefObject<Map<number, HTMLElement>>;
  /**
   * 再インデックスのトリガー。ページ描画完了数・ズーム・ドキュメント URL など、
   * text-layer が作り直される要因が変わったら値を変える。
   */
  revision: unknown;
}

export function usePdfSearch({
  containerRef,
  scrollAreaRef,
  pageRefs,
  revision,
}: UsePdfSearchArgs): RangeSearchControls {
  const search = useCallback(
    (q: string, cs: boolean) => {
      const pages: Array<[number, Element]> = [];
      pageRefs.current.forEach((el, pageNumber) => {
        if (el) pages.push([pageNumber, el]);
      });
      return searchPages(pages, q, cs);
    },
    [pageRefs],
  );

  /** 現在ヒットをスクロール領域の中央に出す。Range には scrollIntoView が無いので rect で計算する。 */
  const scrollTo = useCallback(
    (match: PdfSearchMatch) => {
      const scrollArea = scrollAreaRef.current;
      if (!scrollArea) return;
      const rect = match.range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const areaRect = scrollArea.getBoundingClientRect();
      const delta = rect.top - areaRect.top - areaRect.height / 2 + rect.height / 2;
      // ヒットが既に視野の中央付近にあるなら動かさない（打鍵ごとに揺れないように）。
      if (Math.abs(delta) < 8) return;
      scrollArea.scrollTop += delta;
    },
    [scrollAreaRef],
  );

  const controls = useRangeSearch({ containerRef, search, scrollTo, paint, clear, revision });
  const { open } = controls;

  // Cmd/Ctrl+F。PDF にポインタが乗っている／フォーカスがあるときだけ奪う。
  // capture フェーズで stopPropagation すると、document の bubble で待っている
  // ノート本文検索には届かない（＝どちらか一方だけが開く）。
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isFindKey(e)) return;
      const container = containerRef.current;
      if (!container || !isPointedOrFocused(container)) return; // ノート本文側に譲る
      e.preventDefault();
      e.stopPropagation();
      open();
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [containerRef, open]);

  return controls;
}
