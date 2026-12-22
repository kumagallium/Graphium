// 素材ビューア内テキスト検索の状態管理（PDF 内検索と、読み物の検索で共通）。
//
// 検索対象は描画済みの DOM。Range は DOM が作り直されると無効になるため、状態として
// 持つのは query と activeIndex だけにして、マッチ自体は revision が変わるたびに作り直す。

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_MATCHES } from "./pdf-search";

export interface RangeSearchState {
  open: boolean;
  query: string;
  caseSensitive: boolean;
  total: number;
  /** 現在ヒットの 1-based 表示位置（ヒット 0 件のときは 0）。 */
  current: number;
  /** 上限で打ち切ったか（件数を "2000+" と出すため）。 */
  capped: boolean;
  /** 開く操作のたびに増える番号（SearchBar が入力欄へフォーカスを移す合図）。 */
  focusKey: number;
}

export interface RangeSearchControls {
  state: RangeSearchState;
  open: () => void;
  close: () => void;
  setQuery: (q: string) => void;
  toggleCaseSensitive: () => void;
  next: () => void;
  prev: () => void;
}

export interface UseRangeSearchArgs<M> {
  /** 選択中の文字を検索語に流用する範囲。 */
  containerRef: React.RefObject<HTMLElement | null>;
  /** 現在の DOM から一致を集める（画面の並び順）。 */
  search: (query: string, caseSensitive: boolean) => M[];
  /** 一致を見える位置に出す。 */
  scrollTo: (match: M) => void;
  /** 一致を塗る。 */
  paint: (matches: M[], activeIndex: number) => void;
  /** 塗りを消す。モジュール関数など、同一性の変わらないものを渡す。 */
  clear: () => void;
  /** 検索し直す契機。DOM が作り直される要因が変わったら値を変える。 */
  revision: unknown;
}

export function useRangeSearch<M>({
  containerRef,
  search,
  scrollTo,
  paint,
  clear,
  revision,
}: UseRangeSearchArgs<M>): RangeSearchControls {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQueryState] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(0); // 1-based 表示
  const [capped, setCapped] = useState(false);
  const [focusKey, setFocusKey] = useState(0);

  // activeIndex は ref で持つ（連打しても state 更新のタイミングに依存しない）。
  const activeIndexRef = useRef(-1);
  const matchesRef = useRef<M[]>([]);
  const openRef = useRef(false);

  const scrollActiveIntoView = useCallback(() => {
    const match = matchesRef.current[activeIndexRef.current];
    if (match) scrollTo(match);
  }, [scrollTo]);

  /**
   * 現在の DOM から検索し直してハイライトと件数を更新する。
   * activeIndex は「ヒット数が変わっても近い位置に留まる」よう素直にクランプする。
   */
  const runSearch = useCallback(
    (q: string, cs: boolean, desiredIndex: number, scroll: boolean) => {
      // 検索は DOM 依存の処理なので、想定外の形の DOM で投げられても
      // アプリごと落とさない（0 件として扱い、バーは開いたままにする）。
      let matches: M[] = [];
      if (q.trim()) {
        try {
          matches = search(q, cs);
        } catch (e) {
          console.error("[material-search] search failed", e);
          matches = [];
        }
      }
      matchesRef.current = matches;
      const index = matches.length === 0 ? -1 : Math.min(Math.max(desiredIndex, 0), matches.length - 1);
      activeIndexRef.current = index;
      setTotal(matches.length);
      setCapped(matches.length >= MAX_MATCHES);
      setCurrent(index < 0 ? 0 : index + 1);
      paint(matches, index);
      if (scroll) requestAnimationFrame(scrollActiveIntoView);
    },
    [search, paint, scrollActiveIntoView],
  );

  const setQuery = useCallback(
    (q: string) => {
      setQueryState(q);
      // 新しいクエリは常に先頭ヒットから。
      runSearch(q, caseSensitive, 0, true);
    },
    [runSearch, caseSensitive],
  );

  const toggleCaseSensitive = useCallback(() => {
    const nextCs = !caseSensitive;
    setCaseSensitive(nextCs);
    runSearch(query, nextCs, 0, true);
  }, [runSearch, caseSensitive, query]);

  const move = useCallback(
    (delta: number) => {
      const count = matchesRef.current.length;
      if (count === 0) return;
      const nextIdx = (activeIndexRef.current + delta + count) % count;
      activeIndexRef.current = nextIdx;
      setCurrent(nextIdx + 1);
      paint(matchesRef.current, nextIdx);
      requestAnimationFrame(scrollActiveIntoView);
    },
    [paint, scrollActiveIntoView],
  );

  const next = useCallback(() => move(1), [move]);
  const prev = useCallback(() => move(-1), [move]);

  const open = useCallback(() => {
    openRef.current = true;
    setIsOpen(true);
    setFocusKey((k) => k + 1);
    // 中に文字選択があれば検索語に流用する（ブラウザ検索の慣習）。
    let initial = query;
    const selection = window.getSelection();
    const container = containerRef.current;
    if (selection && container && !selection.isCollapsed) {
      const anchor = selection.anchorNode;
      const anchorEl =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as Element)
          : (anchor?.parentElement ?? null);
      if (anchorEl && container.contains(anchorEl)) {
        const sel = selection.toString().replace(/\s+/g, " ").trim();
        if (sel && sel.length <= 120) initial = sel;
      }
    }
    if (initial !== query) setQueryState(initial);
    if (initial) runSearch(initial, caseSensitive, 0, true);
  }, [containerRef, query, caseSensitive, runSearch]);

  const close = useCallback(() => {
    // 塗りは文書全体で 1 組。開いていないのに閉じて、別のビューアの塗りを消さない
    if (!openRef.current) return;
    openRef.current = false;
    setIsOpen(false);
    matchesRef.current = [];
    activeIndexRef.current = -1;
    setTotal(0);
    setCapped(false);
    setCurrent(0);
    clear();
  }, [clear]);

  // DOM が作り直されたら Range が無効になっているので検索し直す（表示位置は動かさない）。
  // 変化は連続で飛んでくるので、少し待って 1 回にまとめる。
  useEffect(() => {
    if (!isOpen || !query.trim()) return;
    const timer = setTimeout(() => {
      runSearch(query, caseSensitive, activeIndexRef.current, false);
    }, 120);
    return () => clearTimeout(timer);
    // runSearch を依存に入れると関数の同一性で毎回走るため、
    // 検索し直す契機は revision と検索条件に限定する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, isOpen, query, caseSensitive]);

  // アンマウント時にハイライトを残さない。
  useEffect(() => clear, [clear]);

  return {
    state: { open: isOpen, query, caseSensitive, total, current, capped, focusKey },
    open,
    close,
    setQuery,
    toggleCaseSensitive,
    next,
    prev,
  };
}

/** Cmd/Ctrl+F か（Shift・Alt 付きは別の操作） */
export function isFindKey(e: KeyboardEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f";
}

/** ポインタが乗っている／フォーカスがあるか */
export function isPointedOrFocused(container: HTMLElement): boolean {
  return (
    container.matches(":hover") ||
    (document.activeElement instanceof Node && container.contains(document.activeElement))
  );
}
