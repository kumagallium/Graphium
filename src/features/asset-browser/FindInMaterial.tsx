// 素材の読み物（URL のリーダー表示・Word / Excel / PowerPoint・AI との会話・データ）の
// 中を Cmd+F で探す枠。素材の本体（MediaPreview）を入れるスクロール領域を兼ねる。
//
// ビューアごとに配線せず、サイドピークと全画面の本体枠に 1 か所ずつ置く。
// PDF は PdfViewer が自分で受ける（FIND_OWN_ATTR）。URL の先が PDF だったときや、
// リンクした PDF を表示しているときも同じで、ここは手を出さない。
//
// Cmd+F の受け方は 2 段:
//   1. capture … ポインタが乗っている／フォーカスがあるとき。ノート内検索・一覧の検索欄より先に取る
//   2. window の bubble … ほかの誰も取らなかったとき（全画面で右パネルにポインタがある等）。
//      デスクトップ版にはブラウザ標準の検索が無く、ここで受けないと何も起きない

import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useT } from "../../i18n";
import { SearchBar } from "../document-search/SearchBar";
import type { MediaIndexEntry } from "./media-index";
import {
  applyHighlights,
  clearHighlights,
  findMatchOffsets,
  MAX_MATCHES,
  normalizeQuery,
  rangeForOffsets,
  type PageTextIndex,
} from "./pdf-search";
import { buildContentIndex, CONTENT_HIGHLIGHT_NAMES, FIND_OWN_ATTR, scrollRangeIntoView } from "./content-search";
import { isFindKey, isPointedOrFocused, useRangeSearch } from "./use-range-search";

type Match = { range: Range };

const paint = (matches: Match[], activeIndex: number) =>
  applyHighlights(matches, activeIndex, CONTENT_HIGHLIGHT_NAMES);
const clear = () => clearHighlights(CONTENT_HIGHLIGHT_NAMES);

/** 中の文字を探せる素材の種類 */
export function isFindableMaterial(type: MediaIndexEntry["type"]): boolean {
  return type === "url" || type === "document" || type === "conversation" || type === "data";
}

const FindContext = createContext<{ open: boolean; toggle: () => void } | null>(null);

/** ビューアのツールバーに置く虫めがね。枠の外（Storybook 等）では何も出さない */
export function FindInMaterialButton({ style }: { style?: CSSProperties }) {
  const t = useT();
  const find = useContext(FindContext);
  if (!find) return null;
  return (
    <button
      type="button"
      onClick={find.toggle}
      data-tooltip={t("asset.find")}
      aria-label={t("asset.find")}
      aria-pressed={find.open}
      style={{ ...style, background: find.open ? "var(--color-accent)" : "transparent" }}
      className="hover:bg-muted transition-colors"
    >
      <Search size={14} />
    </button>
  );
}

export type FindInMaterialProps = {
  /** 検索を使うか（PDF・画像など、ここで探さない素材では false） */
  enabled: boolean;
  /** 開いている素材。変わったら検索を閉じる */
  materialKey: string;
  /** 本体の上端にツールバーがあるか（URL のリーダー表示）。バーを重ねないよう下げて出す */
  hasToolbar?: boolean;
  /** スクロール領域のスタイル */
  style: CSSProperties;
  children: ReactNode;
};

export function FindInMaterial({ enabled, materialKey, hasToolbar = false, style, children }: FindInMaterialProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  // 打鍵のたびに大きな表を読み直さないよう、索引は DOM が変わるまで使い回す
  const indexRef = useRef<PageTextIndex | null>(null);

  const search = useCallback((query: string, caseSensitive: boolean): Match[] => {
    const root = scrollRef.current;
    if (!root) return [];
    const index = (indexRef.current ??= buildContentIndex(root));
    const q = normalizeQuery(query);
    const matches: Match[] = [];
    for (const start of findMatchOffsets(index, q, caseSensitive)) {
      const range = rangeForOffsets(index, start, start + q.length);
      if (range) matches.push({ range });
      if (matches.length >= MAX_MATCHES) break;
    }
    return matches;
  }, []);

  const scrollTo = useCallback((match: Match) => {
    if (scrollRef.current) scrollRangeIntoView(match.range, scrollRef.current);
  }, []);

  const { state, open, close, setQuery, toggleCaseSensitive, next, prev } = useRangeSearch<Match>({
    containerRef: scrollRef,
    search,
    scrollTo,
    paint,
    clear,
    revision,
  });

  /** いま探せる状態か（素材の種類・PDF に譲る場面） */
  const canFind = useCallback(() => {
    const root = rootRef.current;
    return enabled && !!root && !root.querySelector(`[${FIND_OWN_ATTR}]`);
  }, [enabled]);

  // 索引は開くたびに作り直す（閉じている間の変化は見張らない）
  const openFresh = useCallback(() => {
    indexRef.current = null;
    open();
  }, [open]);

  useEffect(() => {
    if (!enabled) return;
    const take = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      openFresh();
      // 開いたまま押し直したときは、入力欄へ戻して打ち替えられるようにする
      const input = rootRef.current?.querySelector<HTMLInputElement>('[role="search"] input');
      input?.focus();
      input?.select();
    };
    const onCapture = (e: KeyboardEvent) => {
      if (!isFindKey(e) || !rootRef.current || !canFind()) return;
      if (isPointedOrFocused(rootRef.current)) take(e);
    };
    const onFallback = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isFindKey(e) || !canFind()) return;
      const root = rootRef.current;
      if (!root || root.getClientRects().length === 0) return;
      // 上に重なったダイアログの中で押したときは取らない
      const dialog = document.activeElement?.closest('[role="dialog"], dialog');
      if (dialog && !dialog.contains(root)) return;
      take(e);
    };
    document.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onFallback);
    return () => {
      document.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onFallback);
    };
  }, [enabled, canFind, openFresh]);

  // 別の素材に切り替わったら閉じる
  useEffect(() => close, [materialKey, enabled, close]);

  // 開いている間に中身が変わったら（読み込み・タブの切り替え・並べ替え）、探し直す
  useEffect(() => {
    const root = scrollRef.current;
    if (!state.open || !root) return;
    const observer = new MutationObserver(() => {
      // URL の先が PDF だと分かった。PdfViewer の検索に任せる
      if (root.querySelector(`[${FIND_OWN_ATTR}]`)) {
        close();
        return;
      }
      indexRef.current = null;
      setRevision((r) => r + 1);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      indexRef.current = null;
    };
  }, [state.open, close]);

  return (
    <FindContext.Provider
      value={enabled ? { open: state.open, toggle: () => (state.open ? close() : openFresh()) } : null}
    >
      <div
        ref={rootRef}
        style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", flexDirection: "column" }}
      >
        <div ref={scrollRef} style={style}>
          {children}
        </div>
        {state.open && (
          // 本体のスクロールに流されないよう、スクロール領域の外に重ねる
          <SearchBar
            query={state.query}
            total={state.total}
            current={state.current}
            caseSensitive={state.caseSensitive}
            capped={state.capped}
            onQueryChange={setQuery}
            onToggleCaseSensitive={toggleCaseSensitive}
            onNext={next}
            onPrev={prev}
            onClose={close}
            placeholder={t("asset.find")}
            className={`absolute right-6 z-30 ${hasToolbar ? "top-16" : "top-3"}`}
          />
        )}
      </div>
    </FindContext.Provider>
  );
}
