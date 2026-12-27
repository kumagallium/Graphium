// PDF.js text-layer 付きビューア
// MaterialSidePeek / MaterialFullView の MediaPreview から呼ばれる。
//
// iframe（ブラウザ標準 PDF）ではテキスト選択イベントを拾えないため、
// react-pdf の text-layer を有効化し、selectionchange を listen して
// SelectionPill をフロート表示する。
//
// 表示は全ページを縦スクロールで並べる（論文 PDF を読む UX を優先）。
// 現在ページ（引用 caption の p.N と、右パネルの「ページの文字」用）は、
// 欄の中央にあるページにする。

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Search } from "lucide-react";
import { Document, Page } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { PDFJS_DOC_OPTIONS } from "../../lib/pdfjs-config";

import { useT } from "../../i18n";
import { apiBase, isTauri } from "../../lib/platform";
import { getVerifiedTauriApiToken } from "../../lib/api-auth-fetch";
import { getInProcessBackend } from "../../lib/in-process-backend";
import { getActiveProvider } from "../../lib/storage/registry";
import type { MediaIndexEntry } from "./media-index";
import { SelectionPill, type CitationSource } from "./SelectionPill";
import { normalizePdfSelectionText } from "./pdf-selection-text";
import { locateQuoteInPages, quoteAnchorForRange, type MaterialFocus } from "./pdf-quote-anchor";
import { applyHighlights, clearHighlights } from "./pdf-search";
import { findFirstTermMatch } from "./pdf-term-focus";
import { usePdfSearch } from "./use-pdf-search";
import { FIND_OWN_ATTR } from "./content-search";
import { SearchBar } from "../document-search/SearchBar";
import { boundedPdfPageCount } from "../../lib/pdf-page-limit";
import { pageAtMiddle } from "./page-at-middle";

export type PdfViewerProps = {
  entry: MediaIndexEntry;
  /** PDF text-layer の選択を新規メモとして保存 — undefined のとき pill 自体を出さない */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /** 開いたときに見せる場所（ページと文）。文が見つかればそこへスクロールして印を付ける */
  focus?: MaterialFocus;
  /** いま見ているページ（1 始まり）が替わったとき */
  onPageChange?: (page: number) => void;
};

type PillState = {
  text: string;
  pageNumber: number;
  /**
   * 選択範囲の写し（文と前後を取り出すのに使う）。取り出しはページの text-layer を
   * 走査するので、ドラッグ中の selectionchange ごとではなく保存するときに 1 回だけ行う
   */
  range?: Range;
  /** 選択が乗っているページの要素 */
  pageEl?: Element | null;
  /** viewport 座標 */
  top: number;
  left: number;
  /** 選択範囲の上に出すか下に出すか（viewport 上端で見切れる場合は下） */
  placement: "above" | "below";
};

/** ページ幅の上限。欄がこれより狭ければ欄の幅に合わせ、zoom を掛けて Page の width にする */
const BASE_PAGE_WIDTH = 720;
/** スクロール領域の左右の余白（下の padding と揃える） */
const SCROLL_PADDING = 16;
/** 欄の幅が変わったあと、描き直すまで待つ時間（つまみのドラッグ中に描き直し続けない） */
const RESIZE_SETTLE_MS = 150;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.2;

export function PdfViewer({ entry, onSaveSelectionAsMemo, focus, onPageChange }: PdfViewerProps) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  // ピンチズーム中の即時プレビュー用。ジェスチャ中はこの要素を CSS transform で
  // スケールし、確定時に zoom state へ反映して再ラスタライズする。
  const pagesWrapperRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLElement>>(new Map());
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  // デスクトップ版で pdf-proxy を読むときに pdf.js へ付けさせる合言葉（それ以外は null）
  const [proxyToken, setProxyToken] = useState<string | null>(null);
  const documentOptions = useMemo(
    () =>
      proxyToken && blobUrl?.startsWith(`${apiBase()}/`)
        ? { ...PDFJS_DOC_OPTIONS, httpHeaders: { "X-Graphium-Token": proxyToken } }
        : PDFJS_DOC_OPTIONS,
    [proxyToken, blobUrl],
  );
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  useEffect(() => onPageChangeRef.current?.(currentPage), [currentPage]);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pill, setPill] = useState<PillState | null>(null);
  // text-layer が作り直された回数。ページ描画完了とズーム確定で増え、
  // 検索インデックスの作り直し契機になる。
  const [renderRevision, setRenderRevision] = useState(0);

  // 欄の幅に合わせたページ幅（zoom 100% のときの幅）
  const [fitWidth, setFitWidth] = useState(BASE_PAGE_WIDTH);
  const fitWidthRef = useRef(fitWidth);
  // 幅が変わる直前に見ていた場所（ページと、その中の割合）
  const keepPlaceRef = useRef<{ pageNumber: number; fraction: number } | null>(null);

  const search = usePdfSearch({
    containerRef,
    scrollAreaRef,
    pageRefs,
    revision: `${blobUrl ?? ""}:${fitWidth * zoom}:${renderRevision}`,
  });

  // 1 回しか変わらないストレージプロバイダ依存の解決を memo
  const fileIdResolved = useMemo(
    () => getActiveProvider().extractFileId(entry.url) ?? null,
    [entry.url],
  );

  // Blob URL を取得
  useEffect(() => {
    if (!entry.url) {
      setError(t("asset.pdfUrlEmpty"));
      return;
    }
    let cancelled = false;
    setBlobUrl(null);
    setError(null);
    setCurrentPage(1);
    setNumPages(0);
    setPill(null);
    pageRefs.current.clear();

    const provider = getActiveProvider();
    if (!fileIdResolved) {
      // リモートの http(s) PDF はブラウザから直接 fetch すると CORS で弾かれるため、
      // 同一オリジン（sidecar）の PDF プロキシ経由で読む。
      // blob:/data: 等のローカル URL はそのまま使う。
      if (/^https?:\/\//i.test(entry.url)) {
        const proxied = `${apiBase()}/url/pdf-proxy?url=${encodeURIComponent(entry.url)}`;
        if (getInProcessBackend()) {
          // バックエンドが同じプロセスにある: URL を pdf.js に読ませられないので、中身を取ってから渡す
          const controller = new AbortController();
          let objectUrl: string | null = null;
          void fetch(proxied, { signal: controller.signal })
            .then(async (res) => {
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const blob = await res.blob();
              if (cancelled) return;
              objectUrl = URL.createObjectURL(blob);
              setBlobUrl(objectUrl);
            })
            .catch(() => {
              if (!cancelled) setError(t("asset.pdfFetchFailed"));
            });
          return () => {
            cancelled = true;
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
          };
        }
        if (isTauri()) {
          // デスクトップ版: pdf.js は fetch の包みを通らないことがあるので、合言葉を自分で付けさせる。
          // 合言葉なしの pdf-proxy は公開の宛先しか取らない（LAN・ループバック上の PDF が開けない）。
          // 合言葉を受け取ってから読み込みを始める（途中で options が変わると読み直しになる）
          void getVerifiedTauriApiToken().then((token) => {
            if (cancelled) return;
            // 相手が自分の sidecar だと確かめられなければ、読みに行かない
            // （見ている PDF の URL を、3001 を握った別のプログラムに渡さない）
            if (!token) {
              setError(t("asset.pdfFetchFailed"));
              return;
            }
            setProxyToken(token);
            setBlobUrl(proxied);
          });
          return () => {
            cancelled = true;
          };
        }
        setBlobUrl(proxied);
      } else {
        setBlobUrl(entry.url);
      }
      return;
    }
    provider
      .getMediaBlobUrl(fileIdResolved)
      .then((url) => {
        if (!cancelled) setBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError(t("asset.pdfFetchFailed"));
      });
    return () => {
      cancelled = true;
    };
  }, [entry.url, fileIdResolved]);

  // ── 欄の幅に合わせる ──
  // 広い欄では 720px のまま、狭い欄では欄の幅まで縮める。
  useLayoutEffect(() => {
    const area = scrollAreaRef.current;
    if (!area) return;
    const measure = (): number | null => {
      // clientWidth はスクロールバーを含まない。0 は非表示・未配置なので無視する
      const width = area.clientWidth - SCROLL_PADDING * 2;
      return width > 0 ? Math.min(BASE_PAGE_WIDTH, Math.floor(width)) : null;
    };
    const apply = () => {
      const next = measure();
      if (next === null || next === fitWidthRef.current) return;
      const top = area.getBoundingClientRect().top;
      keepPlaceRef.current = null;
      for (const [pageNumber, el] of [...pageRefs.current].sort((a, b) => a[0] - b[0])) {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > top) {
          keepPlaceRef.current = { pageNumber, fraction: (top - rect.top) / rect.height };
          break;
        }
      }
      fitWidthRef.current = next;
      setFitWidth(next);
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(apply, RESIZE_SETTLE_MS);
    });
    observer.observe(area);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [blobUrl, error]);

  // 幅が変わったら、見ていた場所に戻す（ページの高さは幅に比例して変わる）
  useLayoutEffect(() => {
    const place = keepPlaceRef.current;
    const area = scrollAreaRef.current;
    if (!place || !area) return;
    keepPlaceRef.current = null;
    const restore = () => {
      const el = pageRefs.current.get(place.pageNumber);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      area.scrollTop += rect.top - area.getBoundingClientRect().top + rect.height * place.fraction;
    };
    restore();
    // ページの描き直しは非同期なので、少し待ってもう一度
    const timer = setTimeout(restore, 120);
    return () => clearTimeout(timer);
  }, [fitWidth]);

  // ── 選択検出 ──
  // selectionchange はドラッグ中に大量に発火し、commonAncestorContainer が
  // text-layer の外側（document/body）になる過渡状態もあるため、
  // mouseup（マウスでの選択確定）と selectionchange（キーボード選択）を
  // 両方 listen して、いずれも確定した選択範囲を解釈する方針にする。
  //
  // 引用 p.N を確定するためには「選択範囲が乗っているページ番号」が要る。
  // anchorNode から data-page-number を遡って拾う。
  useEffect(() => {
    const evaluateSelection = () => {
      const selection = window.getSelection();
      const container = containerRef.current;
      if (!selection || !container) {
        setPill(null);
        return;
      }
      if (selection.isCollapsed || selection.rangeCount === 0) {
        setPill(null);
        return;
      }
      const range = selection.getRangeAt(0);

      // 選択範囲のどこか（anchor / focus / commonAncestor）が viewer 内なら採用
      const candidateNodes: Array<Node | null> = [
        selection.anchorNode,
        selection.focusNode,
        range.startContainer,
        range.endContainer,
        range.commonAncestorContainer,
      ];
      let anchoredEl: Element | null = null;
      for (const node of candidateNodes) {
        if (!node) continue;
        const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
        if (el && container.contains(el)) {
          anchoredEl = el;
          break;
        }
      }
      if (!anchoredEl) {
        // viewer 外の選択 — 既存 pill を維持
        return;
      }

      // text-layer の中にいるか確認（react-pdf v10 は `.textLayer` を使う；
      // 旧バージョン互換として `.react-pdf__Page__textContent` も拾う）
      const inTextLayer =
        anchoredEl.closest(".textLayer") ||
        anchoredEl.closest(".react-pdf__Page__textContent");
      if (!inTextLayer) {
        // viewer 内だがツールバー側等 — 既存 pill を維持
        return;
      }

      // PDF の text layer は視覚的な行単位で改行が入っている。
      // ハイフネーション解消と段落内改行の除去をかけて、読みやすい形に整える。
      const text = normalizePdfSelectionText(selection.toString());
      if (!text) {
        setPill(null);
        return;
      }

      const pageWrapper = anchoredEl.closest("[data-page-number]");
      // 文と前後を取れるのは、選択が 1 ページに収まっているときだけ（ページをまたぐと
      // 片方のページの断片になる）。またぐときは選んだ文そのものだけを残す（selection-memo）
      const pageOf = (node: Node): Element | null =>
        (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest("[data-page-number]") ?? null;
      const singlePage = pageOf(range.startContainer) === pageOf(range.endContainer);
      const pageNumberAttr = pageWrapper?.getAttribute("data-page-number");
      const pageNumber = pageNumberAttr ? Number(pageNumberAttr) : currentPage;
      const rect = range.getBoundingClientRect();
      // viewport の上端が近いと translate(-100%) で画面外に出るため、その場合は
      // 選択範囲の下に出す。
      const willClipTop = rect.top < 48;
      setPill({
        text,
        pageNumber: Number.isFinite(pageNumber) ? pageNumber : currentPage,
        ...(singlePage ? { range: range.cloneRange(), pageEl: pageOf(range.startContainer) } : {}),
        top: willClipTop ? rect.bottom + 8 : rect.top,
        left: rect.left + rect.width / 2,
        placement: willClipTop ? "below" : "above",
      });
    };

    const onMouseUp = (e: MouseEvent) => {
      // pill 自身のクリックは無視（pill 内ボタン押下時に re-evaluate しない）
      const target = e.target;
      if (target instanceof Element && target.closest("[data-selection-pill]")) return;
      // Chrome は mouseup 時点で selection 確定済みだが、Safari は次フレームになる
      // ケースがあるため setTimeout で 1 フレーム待つ
      setTimeout(evaluateSelection, 0);
    };
    const onSelectionChange = () => evaluateSelection();

    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [currentPage]);

  // ── スクロール時の current page 追跡 ──
  // 欄の中央にあるページを current にする。見えている割合で選ぶと、2 ページの境目で
  // 行ったり来たりして、隣に出しているページの文字がちらつく。
  useEffect(() => {
    const scrollArea = scrollAreaRef.current;
    if (numPages === 0 || !scrollArea) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const area = scrollArea.getBoundingClientRect();
      if (area.height === 0) return;
      const page = pageAtMiddle(
        [...pageRefs.current].map(([n, el]) => ({ page: n, bottom: el.getBoundingClientRect().bottom })),
        area.top + area.height / 2,
      );
      if (page) setCurrentPage(page);
    };
    const schedule = () => { frame ||= requestAnimationFrame(update); };
    schedule();
    scrollArea.addEventListener("scroll", schedule, { passive: true });
    return () => {
      scrollArea.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, [numPages, renderRevision, fitWidth, zoom]);

  // ── 開いたときに見せる場所（引用ブロックの「出典を開く」から） ──
  // ページの描画は非同期なので、描画が進むたび（renderRevision）に探し直す。
  // スクロールは focus ごとに 1 回だけ。印（ハイライト）は、ズームで text-layer が
  // 作り直されると Range が無効になるので、描画のたびに付け直す。
  // 文が見つからない（版の違う PDF・古いメモ）ときは、残したページへ送るだけ。
  // 残したページの text-layer が出るまでは探さない（先に描画された別のページに同じ文が
  // あると、そちらで確定してしまう）。描画完了は連続で来るので、検索と同じく少し待って 1 回にまとめる。
  const focusScrolledRef = useRef<string | null>(null);
  const searchOpen = search.state.open;
  // 見せる場所が無くなった（一節の無いリンクから同じ PDF を開き直した等）ら、前の印を消す。
  // 検索バーを開いている間は検索の印なので触らない
  const hadFocusRef = useRef(false);
  useEffect(() => {
    if (focus) { hadFocusRef.current = true; return; }
    if (!hadFocusRef.current || searchOpen) return;
    hadFocusRef.current = false;
    focusScrolledRef.current = null;
    clearHighlights();
  }, [focus, searchOpen]);
  useEffect(() => {
    if (!focus || numPages === 0) return;
    // 検索バーを開いている間は検索の印を優先する（付け直して上書きしない）
    if (searchOpen) return;
    const timer = setTimeout(() => {
      const scrollArea = scrollAreaRef.current;
      if (!scrollArea) return;
      const preferred =
        focus.pageNumber !== undefined && focus.pageNumber >= 1 && focus.pageNumber <= numPages
          ? focus.pageNumber
          : undefined;
      const preferredReady = (): boolean => {
        if (preferred === undefined) return true;
        return !!pageRefs.current.get(preferred)?.querySelector(".textLayer")?.textContent?.trim();
      };
      if (focus.quote && !preferredReady()) return;
      const pages: Array<[number, Element]> = [];
      pageRefs.current.forEach((el, pageNumber) => {
        if (el) pages.push([pageNumber, el]);
      });
      const firstTime = focusScrolledRef.current !== focus.key;
      // 検索の語で開いたときは、文書の最初の出現へ（前のページが描けるまで待つ）
      const match = focus.quote
        ? locateQuoteInPages(pages, focus.quote, preferred)
        : focus.term
          ? findFirstTermMatch(pages, focus.term, numPages)
          : null;
      if (match) {
        applyHighlights([match], 0);
        if (firstTime) {
          const rect = match.range.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return; // まだ配置されていない。次の描画で
          const areaRect = scrollArea.getBoundingClientRect();
          scrollArea.scrollTop += rect.top - areaRect.top - areaRect.height / 3;
          setCurrentPage(match.pageNumber);
          focusScrolledRef.current = focus.key;
        }
        return;
      }
      if (!firstTime || preferred === undefined) return;
      const pageEl = pageRefs.current.get(preferred);
      if (!pageEl) return;
      scrollArea.scrollTop += pageEl.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top;
      setCurrentPage(preferred);
      focusScrolledRef.current = focus.key;
    }, 120);
    return () => clearTimeout(timer);
  }, [focus, numPages, renderRevision, searchOpen]);

  // ページ描画完了 = その text-layer が DOM に出た合図。検索インデックスを
  // 作り直す契機にする（連続で来るので、購読側で debounce している）。
  const handlePageRendered = useCallback(() => {
    setRenderRevision((n) => n + 1);
  }, []);

  const registerPage = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageRefs.current.set(pageNumber, el);
    } else {
      pageRefs.current.delete(pageNumber);
    }
  }, []);

  const onDocumentLoad = useCallback(({ numPages: total }: { numPages: number }) => {
    // ページ数は PDF が自分で名乗る数。その数だけページの枠を並べるので、上限までにする
    setNumPages(boundedPdfPageCount(total));
    setError(null);
  }, []);

  const onDocumentError = useCallback(() => {
    setError(t("asset.pdfLoadFailed"));
  }, [t]);

  const buildSource = useCallback(
    (state: PillState): CitationSource => ({
      entry: {
        fileId: entry.fileId,
        name: entry.name,
        type: entry.type,
        url: entry.url,
        urlMeta: entry.urlMeta,
      },
      selectionText: state.text,
      pageNumber: state.pageNumber,
      // どの文から取ったか（本文を書き換えても残る）。text-layer を走査するので、保存するときだけ呼ぶ
      ...(state.range && state.pageEl
        ? { resolveQuote: () => quoteAnchorForRange(state.pageEl!, state.range!) }
        : {}),
    }),
    [entry],
  );

  const handleSaveAsMemo = useCallback(
    (source: CitationSource) => {
      onSaveSelectionAsMemo?.(source);
      setPill(null);
      window.getSelection()?.removeAllRanges();
    },
    [onSaveSelectionAsMemo],
  );

  const handleZoomIn = useCallback(() => {
    setZoom((z) => Math.min(ZOOM_MAX, Math.round((z + ZOOM_STEP) * 10) / 10));
  }, []);
  const handleZoomOut = useCallback(() => {
    setZoom((z) => Math.max(ZOOM_MIN, Math.round((z - ZOOM_STEP) * 10) / 10));
  }, []);
  const handleZoomReset = useCallback(() => setZoom(1), []);

  // ── ピンチズーム（トラックパッド） ──
  // macOS のピンチは届き方が 2 系統ある:
  //   - ブラウザ版 (Chrome): `wheel` イベントの ctrlKey=true
  //   - デスクトップ版 (Tauri = WKWebView): Safari の gesturestart/change/end
  // 両方に対応する。26 ページ全部を毎フレーム再描画するとカクつくため、
  // ジェスチャ中は wrapper を CSS transform でスケールして即時プレビューし、
  // 指を離した時点で一度だけ zoom state に確定して綺麗に再ラスタライズする。
  // ビューポート中央を固定点として、確定後にスクロール位置を補正する。
  useEffect(() => {
    const scrollArea = scrollAreaRef.current;
    const wrapper = pagesWrapperRef.current;
    if (!scrollArea || !wrapper || numPages === 0) return;

    let live = 1; // ジェスチャ中の累積スケール
    let anchor: { localX: number; localY: number; vw: number; vh: number } | null = null;
    let commitTimer: ReturnType<typeof setTimeout> | null = null;

    const begin = () => {
      const saRect = scrollArea.getBoundingClientRect();
      const wRect = wrapper.getBoundingClientRect();
      // ビューポート中央を wrapper ローカル座標（変形前）に変換し、変形の原点にする
      const vcx = saRect.left + saRect.width / 2;
      const vcy = saRect.top + saRect.height / 2;
      anchor = {
        localX: vcx - wRect.left,
        localY: vcy - wRect.top,
        vw: saRect.width,
        vh: saRect.height,
      };
      wrapper.style.transformOrigin = `${anchor.localX}px ${anchor.localY}px`;
    };

    const applyLive = (scale: number) => {
      // zoom * live が [MIN, MAX] に収まるよう live をクランプ
      let s = scale;
      if (zoom * s < ZOOM_MIN) s = ZOOM_MIN / zoom;
      if (zoom * s > ZOOM_MAX) s = ZOOM_MAX / zoom;
      live = s;
      wrapper.style.transform = `scale(${s})`;
    };

    const commit = () => {
      commitTimer = null;
      const a = anchor;
      const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * live * 100) / 100));
      const ratio = newZoom / zoom;
      wrapper.style.transform = "";
      wrapper.style.transformOrigin = "";
      live = 1;
      anchor = null;
      if (newZoom === zoom || !a) return;
      setZoom(newZoom);
      // 再ラスタライズ後にビューポート中央の固定点を復元する。
      // ラスタライズは非同期なので rAF と短い遅延の二段で補正する。
      const restore = () => {
        scrollArea.scrollLeft = a.localX * ratio - a.vw / 2;
        scrollArea.scrollTop = a.localY * ratio - a.vh / 2;
      };
      requestAnimationFrame(restore);
      setTimeout(restore, 120);
    };

    const scheduleCommit = () => {
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = setTimeout(commit, 160);
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // ピンチ以外（通常スクロール）は素通し
      e.preventDefault();
      if (!anchor) begin();
      applyLive(live * Math.exp(-e.deltaY * 0.01));
      scheduleCommit();
    };

    // Safari (WKWebView) の gesture イベント。TS の標準 lib に型が無いので any 経由。
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      begin();
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (!anchor) begin();
      applyLive((e as unknown as { scale: number }).scale);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      commit();
    };

    scrollArea.addEventListener("wheel", onWheel, { passive: false });
    scrollArea.addEventListener("gesturestart", onGestureStart);
    scrollArea.addEventListener("gesturechange", onGestureChange);
    scrollArea.addEventListener("gestureend", onGestureEnd);
    return () => {
      scrollArea.removeEventListener("wheel", onWheel);
      scrollArea.removeEventListener("gesturestart", onGestureStart);
      scrollArea.removeEventListener("gesturechange", onGestureChange);
      scrollArea.removeEventListener("gestureend", onGestureEnd);
      if (commitTimer) clearTimeout(commitTimer);
    };
  }, [zoom, numPages]);

  if (error) {
    return (
      <div className="flex items-center justify-center text-muted-foreground text-sm">
        {error}
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div className="flex items-center justify-center text-muted-foreground text-sm">
        {t("common.loading")}
      </div>
    );
  }

  const pageWidth = fitWidth * zoom;
  const toolBtnStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
    width: 24,
    height: 24,
    border: "1px solid var(--color-border)",
    borderRadius: 4,
    background: "transparent",
    cursor: "pointer",
    color: "var(--color-foreground)",
  };

  return (
    <div
      ref={containerRef}
      // Cmd+F はこのビューアが自分で受ける（FindInMaterial は譲る）
      {...{ [FIND_OWN_ATTR]: "" }}
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        position: "relative",
        minHeight: 0,
      }}
    >
      {/* ツールバー: ページ位置インジケーター + ズーム */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "6px 12px",
          borderBottom: "1px solid var(--color-border-subtle)",
          background: "var(--color-card)",
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12, color: "var(--color-text-secondary)", minWidth: 80 }}>
          {numPages > 0
            ? t("asset.pdf.pageOf", {
                current: String(currentPage),
                total: String(numPages),
              })
            : "…"}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            onClick={() => (search.state.open ? search.close() : search.open())}
            data-tooltip={t("asset.pdf.find")}
            aria-label={t("asset.pdf.find")}
            aria-pressed={search.state.open}
            style={{
              ...toolBtnStyle,
              background: search.state.open ? "var(--color-accent)" : "transparent",
            }}
          >
            <Search size={14} />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= ZOOM_MIN}
            data-tooltip={t("asset.pdf.zoomOut")}
            aria-label={t("asset.pdf.zoomOut")}
            style={{
              ...toolBtnStyle,
              cursor: zoom <= ZOOM_MIN ? "not-allowed" : "pointer",
              opacity: zoom <= ZOOM_MIN ? 0.4 : 1,
            }}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            onClick={handleZoomReset}
            disabled={zoom === 1}
            data-tooltip={t("asset.pdf.zoomReset")}
            aria-label={t("asset.pdf.zoomReset")}
            style={{
              ...toolBtnStyle,
              cursor: zoom === 1 ? "default" : "pointer",
              opacity: zoom === 1 ? 0.4 : 1,
              minWidth: 48,
              width: "auto",
              padding: "4px 8px",
              fontSize: 11,
            }}
          >
            <RotateCcw size={12} style={{ marginRight: 4 }} />
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= ZOOM_MAX}
            data-tooltip={t("asset.pdf.zoomIn")}
            aria-label={t("asset.pdf.zoomIn")}
            style={{
              ...toolBtnStyle,
              cursor: zoom >= ZOOM_MAX ? "not-allowed" : "pointer",
              opacity: zoom >= ZOOM_MAX ? 0.4 : 1,
            }}
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {/* PDF 本体: 全ページを縦に並べる。
          オーバーフロー時の挙動:
            - flex + justify-content:center だと左端にスクロールできない既知の問題があるため、
              各ページラッパは width:fit-content + margin:0 auto で中央寄せする。
              （ページがコンテナより狭ければ中央、広ければ左寄せで水平スクロール可能になる）
            - overscroll-behavior-x:contain で macOS の二本指横スワイプ→「戻る」を抑止 */}
      <div
        ref={scrollAreaRef}
        style={{
          flex: 1,
          overflow: "auto",
          overscrollBehaviorX: "contain",
          padding: SCROLL_PADDING,
          // スクロールバーの出入りで欄の幅が揺れないようにする
          scrollbarGutter: "stable",
          minHeight: 0,
          background: "var(--color-surface)",
        }}
      >
        {/* ピンチズーム中はこの wrapper を CSS transform でスケールする（即時プレビュー）。
            確定時に transform を外し zoom（= Page の width）へ反映して再ラスタライズ。 */}
        {/* lang="": pdf.js の text-layer は generic font（sans-serif 等）で文字を並べ、
            lang 無しの canvas で測った幅に scaleX で合わせている。<html lang="ja"> を
            継承すると Chromium が sans-serif を日本語フォントに解決し、欧文が約 13% 広く
            並んで選択範囲や検索ハイライトが右にずれる。計測 canvas と同じ「言語不明」に
            揃える（字間の継承は app.css の .textLayer で戻す）。 */}
        <div ref={pagesWrapperRef} lang="">
          <Document
            file={blobUrl}
            options={documentOptions}
            onLoadSuccess={onDocumentLoad}
            onLoadError={onDocumentError}
            loading={<div className="text-muted-foreground text-sm text-center py-8">{t("common.loading")}</div>}
          >
            {numPages > 0 &&
              Array.from({ length: numPages }, (_, i) => i + 1).map((pageNumber) => (
                <div
                  key={pageNumber}
                  ref={(el) => registerPage(pageNumber, el)}
                  data-page-number={pageNumber}
                  style={{
                    width: "fit-content",
                    margin: "0 auto 12px",
                  }}
                >
                  <Page
                    pageNumber={pageNumber}
                    width={pageWidth}
                    renderTextLayer
                    onRenderSuccess={handlePageRendered}
                    onRenderTextLayerSuccess={handlePageRendered}
                    renderAnnotationLayer={false}
                  />
                </div>
              ))}
          </Document>
        </div>
      </div>

      {/* PDF 内検索バー（Cmd+F / ツールバーの虫めがね）。
          ノート本文の検索バーと違い、ビューアの中に収める（サイドピークで
          画面右上に出すと本文側の検索バーと重なるため）。 */}
      {search.state.open && (
        <SearchBar
          query={search.state.query}
          total={search.state.total}
          current={search.state.current}
          caseSensitive={search.state.caseSensitive}
          focusKey={search.state.focusKey}
          capped={search.state.capped}
          onQueryChange={search.setQuery}
          onToggleCaseSensitive={search.toggleCaseSensitive}
          onNext={search.next}
          onPrev={search.prev}
          onClose={search.close}
          placeholder={t("asset.pdf.find")}
          className="absolute top-12 right-4 z-30"
        />
      )}

      {/* SelectionPill — メモ保存ハンドラがない場合は出さない */}
      {pill && onSaveSelectionAsMemo && (
        <SelectionPill
          source={buildSource(pill)}
          onSaveAsMemo={handleSaveAsMemo}
          onDismiss={() => {
            setPill(null);
            window.getSelection()?.removeAllRanges();
          }}
          position={{ top: pill.top, left: pill.left, placement: pill.placement }}
        />
      )}
    </div>
  );
}
