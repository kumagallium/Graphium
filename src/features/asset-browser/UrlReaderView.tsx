// URL Reader Mode ビューア (PR3-d)
//
// PdfViewer と対称な体験を URL アセットに与える。
// - サーバーの /api/url/reader を叩いて Readability 抽出結果を取得
// - 本文 HTML は、画面のパーサで読んだ木を許可リストで清めてから DOM として差し込む（reader-dom.ts）。
//   サーバーも清めて返すが、サーバーの解析器と画面の解析器は同じとは限らないので、サーバーの検査だけには頼らない。
//   文字列のまま innerHTML / dangerouslySetInnerHTML に入れないこと
//   本文画像はサーバーが /api/url/image-proxy 経由に書き換えて返す。差し込むときに
//   apiBase() 基準へ解決する（Tauri では 127.0.0.1:3001 になる）
// - PdfViewer と同じ mouseup + selectionchange パターンで選択検出
// - 選択確定時に SelectionPill を出して onSaveSelectionAsMemo に流す
//
// Readability が読み取れなかった URL（SPA / paywall / 非記事）は
// 既存の OGP カード (UrlPreview) に fallback する。

import { safeExternalHref } from "../../lib/safe-href";
import { interceptSvgAnchorClick } from "../../lib/svg-anchor-click";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw, ImageDown, Loader2, Check } from "lucide-react";
import { useT } from "../../i18n";
import { apiBase } from "../../lib/platform";
import type { MediaIndexEntry } from "./media-index";
import { persistUrlMetaPatch, readMediaIndex } from "./media-index";
import { ensureCachedPreviewImage } from "./preview-image";
import { SelectionPill, type CitationSource, type PillState } from "./SelectionPill";
import { UrlPreviewCard } from "./url-preview-card";
import { buildTextFragment } from "./text-fragment";
import { getInProcessBackend } from "../../lib/in-process-backend";
import { deferredImageUrl, loadDeferredImages, unwrapProxiedImageUrl } from "./reader-image-src";
import { buildReaderFragment, findReaderAnchorTarget, READER_ANCHOR_ATTR } from "./reader-dom";
import { PdfViewer } from "./PdfViewer";
import { FindInMaterialButton } from "./FindInMaterial";

type ReaderArticle = {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  content: string;
  textContent: string;
  excerpt: string;
  leadImage: string | null;
  fetchedAt: string;
};

/** /api/url/reader が PDF URL に対して返すシグナル（本文は無い） */
type ReaderPdfSignal = { kind: "pdf"; url: string };

type Status =
  | { kind: "loading" }
  | { kind: "ready"; article: ReaderArticle }
  // PDF URL: Reader では読めないので PdfViewer（プロキシ経由）に表示を委ねる
  | { kind: "pdf" }
  | { kind: "empty"; reason?: string }
  | { kind: "error"; message: string };

export type UrlReaderViewProps = {
  entry: MediaIndexEntry;
  /** Reader 内の選択を新規メモとして保存 — undefined のとき pill 自体を出さない */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /**
   * Reader で表示中の記事画像を Graphium の画像アセットとして保存する。
   * undefined のとき画像 hover の「保存」ボタン自体を出さない。
   * PDF 埋め込み画像抽出（derivedFromAssets）と対称に、保存画像は
   * この URL 素材（sourceEntry）を親として派生グラフに並ぶ。
   */
  onSaveImageAsAsset?: (imageUrl: string, sourceEntry: MediaIndexEntry) => Promise<void>;
};

export function UrlReaderView({ entry, onSaveSelectionAsMemo, onSaveImageAsAsset }: UrlReaderViewProps) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [pill, setPill] = useState<PillState | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // 記事内画像 hover 時に出す「Graphium に保存」ボタンの状態。
  // src と viewport 座標（画像右上角）を保持する。
  const [imgHover, setImgHover] = useState<{ src: string; top: number; left: number } | null>(null);
  const [savingImg, setSavingImg] = useState(false);
  const [savedImg, setSavedImg] = useState(false);
  const saveBtnRef = useRef<HTMLDivElement | null>(null);
  const imgClearTimer = useRef<number | undefined>(undefined);

  // ── Reader 取得 ──
  useEffect(() => {
    if (!entry.url) {
      setStatus({ kind: "empty", reason: t("asset.url.empty") });
      return;
    }
    let cancelled = false;
    setStatus({ kind: "loading" });
    setPill(null);

    (async () => {
      try {
        const res = await fetch(`${apiBase()}/url/reader`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: entry.url }),
        });
        if (cancelled) return;
        if (res.status === 422) {
          // Reader が読み取れなかった → fallback
          setStatus({ kind: "empty" });
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setStatus({ kind: "error", message: body.error ?? `HTTP ${res.status}` });
          return;
        }
        const payload = (await res.json()) as ReaderArticle | ReaderPdfSignal;
        // PDF URL → PdfViewer に委譲（プロキシ経由で表示 + 選択→メモが効く）
        if ("kind" in payload && payload.kind === "pdf") {
          setStatus({ kind: "pdf" });
          return;
        }
        const article = payload as ReaderArticle;
        if (!article.content || !article.textContent) {
          setStatus({ kind: "empty" });
          return;
        }
        setStatus({ kind: "ready", article });
        // Phase 4: excerpt / lang をインデックスに書き戻して
        // 次回 AssetGalleryView の URL カード等に出せるようにする。
        // 書き込み失敗は UI 表示に影響しないため await しない。
        void (async () => {
          await persistUrlMetaPatch(entry.fileId, {
            excerpt: article.excerpt || undefined,
            lang: article.lang || undefined,
            leadImage: article.leadImage || undefined,
          });
          // leadImage は og:image より hero として良く、しかも Reader は sidecar 側で
          // 動くので CORS で潰れた og:image しか無いブックマークでも取れる。
          // 書き戻した直後の entry を index から読み直してキャッシュを作り直す
          // （props の entry は leadImage を持たない古い値）。
          if (!article.leadImage) return;
          const index = await readMediaIndex().catch(() => null);
          const fresh = index?.media.find((m) => m.fileId === entry.fileId);
          if (fresh) void ensureCachedPreviewImage(fresh, { ignoreCooldown: true });
        })();
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : t("asset.url.readerError");
        setStatus({ kind: "error", message });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entry.url, reloadKey]);

  // ── 選択検出 ──
  // PdfViewer と同じ「mouseup + selectionchange の両方を listen」パターン。
  // article コンテナ内に anchor が乗っているときだけ pill を出す。
  useEffect(() => {
    if (status.kind !== "ready") {
      setPill(null);
      return;
    }
    const evaluateSelection = () => {
      const selection = window.getSelection();
      const article = articleRef.current;
      if (!selection || !article) {
        setPill(null);
        return;
      }
      if (selection.isCollapsed || selection.rangeCount === 0) {
        setPill(null);
        return;
      }
      const range = selection.getRangeAt(0);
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
        if (el && article.contains(el)) {
          anchoredEl = el;
          break;
        }
      }
      if (!anchoredEl) {
        // article 外 — 既存 pill は維持
        return;
      }

      const text = normalizeReaderSelectionText(selection.toString());
      if (!text) {
        setPill(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const willClipTop = rect.top < 48;
      setPill({
        text,
        top: willClipTop ? rect.bottom + 8 : rect.top,
        left: rect.left + rect.width / 2,
        placement: willClipTop ? "below" : "above",
      });
    };

    const onMouseUp = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest("[data-selection-pill]")) return;
      setTimeout(evaluateSelection, 0);
    };
    const onSelectionChange = () => evaluateSelection();

    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [status.kind]);

  const buildSource = useCallback(
    (state: PillState, article: ReaderArticle): CitationSource => ({
      entry: {
        fileId: entry.fileId,
        name: entry.name,
        type: entry.type,
        url: entry.url,
        urlMeta: entry.urlMeta,
      },
      selectionText: state.text,
      textFragment: buildTextFragment(state.text, article.textContent),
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

  const handleReload = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  // 本文を清めて差し込む。画面のパーサで読んだ木を許可リストで清め、その木をそのまま入れる
  // （reader-dom.ts）。本文中の image-proxy のパスは、ここで実際に叩ける URL に解決する。
  // サーバーはルート相対（/api/url/image-proxy?url=...）で返すので、Web ではそのまま、
  // Tauri では http://127.0.0.1:3001/api/... になる。中核が画面と同じプロセスにあるときは
  // ブラウザが image-proxy を読めないので、差し込んだあとに中身を取って入れる。
  // 早期 return より前に置く必要があるので status を見て分岐する。
  useLayoutEffect(() => {
    const host = bodyRef.current;
    if (!host || status.kind !== "ready") return;
    const inProcess = Boolean(getInProcessBackend());
    const fragment = buildReaderFragment(status.article.content, { imageBase: inProcess ? null : apiBase() });
    while (host.firstChild) host.removeChild(host.firstChild);
    host.appendChild(fragment);
    if (!inProcess) return;
    return loadDeferredImages(host);
  }, [status]);

  // 記事の中のリンク（脚注など）は記事の中で動かす。画面のアドレスのハッシュはアプリの画面切り替えに
  // 使っているので、記事のリンクには書き換えさせない。行き先は reader-dom.ts が控えの属性に入れている。
  // それ以外のリンク（HTML・SVG）は interceptSvgAnchorClick が扱う
  const handleArticleClick = (e: React.MouseEvent) => {
    const anchor = (e.target as Element | null)?.closest?.(`a[${READER_ANCHOR_ATTR}]`) ?? null;
    if (!anchor) {
      interceptSvgAnchorClick(e);
      return;
    }
    e.preventDefault();
    const root = bodyRef.current;
    if (!root) return;
    findReaderAnchorTarget(root, anchor.getAttribute(READER_ANCHOR_ATTR) ?? "")?.scrollIntoView({ block: "start" });
  };

  // ── 記事内画像 → Graphium 保存 ──
  // 本文は React の外で差し込む DOM なので、article コンテナ上のイベント委譲で
  // <img> hover を検出し、画像右上角に保存ボタンを重ねて出す。
  const cancelImgClear = () => {
    if (imgClearTimer.current !== undefined) {
      clearTimeout(imgClearTimer.current);
      imgClearTimer.current = undefined;
    }
  };
  const scheduleImgClear = () => {
    cancelImgClear();
    imgClearTimer.current = window.setTimeout(() => setImgHover(null), 160);
  };

  const handleArticleImgOver = (e: React.MouseEvent) => {
    if (!onSaveImageAsAsset) return;
    const target = e.target as HTMLElement;
    if (!target || target.tagName !== "IMG") return;
    const img = target as HTMLImageElement;
    // 本文の src は image-proxy 経由に書き換わっているので元の URL に戻す。
    // そのまま渡すと保存側（note-app）が「プロキシ URL をさらにプロキシに包む」形になり、
    // ファイル名の導出も壊れる。
    const src = unwrapProxiedImageUrl(deferredImageUrl(img) ?? (img.currentSrc || img.src));
    // data:/blob: はプロキシで取り込めない（外部 http(s) 画像のみ対象）
    if (!/^https?:/i.test(src)) return;
    const rect = img.getBoundingClientRect();
    // アイコン・トラッカー等の小画像にはボタンを出さない
    if (rect.width < 48 || rect.height < 48) return;
    cancelImgClear();
    setSavedImg(false);
    setImgHover({ src, top: rect.top + 8, left: rect.right - 8 });
  };

  const handleArticleImgOut = (e: React.MouseEvent) => {
    // 画像に重ねた保存ボタンへ移動する場合は維持する
    const related = e.relatedTarget as Node | null;
    if (related && saveBtnRef.current?.contains(related)) return;
    scheduleImgClear();
  };

  const handleSaveHoveredImage = useCallback(async () => {
    if (!imgHover || !onSaveImageAsAsset || savingImg) return;
    setSavingImg(true);
    try {
      await onSaveImageAsAsset(imgHover.src, entry);
      setSavedImg(true);
      // 「保存しました」を一瞬見せてから閉じる
      window.setTimeout(() => setImgHover(null), 900);
    } catch {
      // 失敗トーストは親（note-app）が出す。ボタンは閉じる。
      setImgHover(null);
    } finally {
      setSavingImg(false);
    }
  }, [imgHover, onSaveImageAsAsset, savingImg, entry]);

  // アンマウント時にタイマーを掃除
  useEffect(
    () => () => {
      if (imgClearTimer.current !== undefined) clearTimeout(imgClearTimer.current);
    },
    [],
  );

  // ── レンダリング ──
  if (status.kind === "loading") {
    return (
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--color-text-secondary)",
          fontSize: 13,
        }}
      >
        {t("asset.url.readerLoading")}
      </div>
    );
  }

  // PDF URL は Reader では読めないので PdfViewer に丸ごと委譲する。
  // PdfViewer 側が entry.url（リモート http(s)）を pdf-proxy 経由で描画し、
  // アップロード PDF と同じ選択→メモ体験を提供する。
  if (status.kind === "pdf") {
    return <PdfViewer entry={entry} onSaveSelectionAsMemo={onSaveSelectionAsMemo} />;
  }

  if (status.kind === "empty") {
    return (
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
        }}
      >
        <p style={{ fontSize: 12, color: "var(--color-text-tertiary)" }}>
          {t("asset.url.readerEmpty")}
        </p>
        <UrlPreviewCard entry={entry} />
      </div>
    );
  }

  if (status.kind === "error") {
    return (
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: 24,
        }}
      >
        <p style={{ fontSize: 13, color: "var(--color-error)" }}>
          {t("asset.url.readerError")}: {status.message}
        </p>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={handleReload}
            style={toolBtnPrimary}
            className="hover:opacity-90"
          >
            <RefreshCw size={12} style={{ marginRight: 4 }} />
            {t("asset.url.readerRetry")}
          </button>
          {safeExternalHref(entry.url) && (
            <a
              href={safeExternalHref(entry.url)}
              target="_blank"
              rel="noopener noreferrer"
              style={toolBtnSecondary}
              className="hover:bg-muted"
            >
              <ExternalLink size={12} style={{ marginRight: 4 }} />
              {t("asset.urlOpen")}
            </a>
          )}
        </div>
      </div>
    );
  }

  // ── ready ──
  const { article } = status;
  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      {/* ツールバー: ドメイン + 本文内検索 + 原文を開く（本文ではないので検索の対象から外す） */}
      <div
        data-find-skip
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "6px 12px",
          borderBottom: "1px solid var(--color-border-subtle)",
          // ノートと同じ地の色（本文のスクロール領域と揃える）
          background: "var(--color-background)",
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>
          {article.siteName ?? entry.urlMeta?.domain ?? ""}
          {article.byline ? ` · ${article.byline}` : ""}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
          <FindInMaterialButton style={toolBtnIcon} />
          {safeExternalHref(entry.url) && (
            <a
              href={safeExternalHref(entry.url)}
              target="_blank"
              rel="noopener noreferrer"
              style={toolBtnSecondary}
              className="hover:bg-muted transition-colors"
            >
              <ExternalLink size={12} style={{ marginRight: 4 }} />
              {t("asset.urlOpen")}
            </a>
          )}
        </div>
      </div>

      {/* 本文スクロール領域 */}
      <div
        style={{
          flex: 1,
          overflow: "auto",
          padding: 24,
          minHeight: 0,
          background: "var(--color-background)",
        }}
        // スクロールで座標が陳腐化するので保存ボタンは畳む（再 hover で出し直す）
        onScroll={() => {
          cancelImgClear();
          setImgHover(null);
        }}
      >
        <article
          ref={articleRef}
          data-graphium-reader-root
          onClick={handleArticleClick}
          onMouseOver={handleArticleImgOver}
          onMouseOut={handleArticleImgOut}
          lang={article.lang ?? undefined}
          // 見た目は app.css の .graphium-reader-article（見出し・段落・リストなど本文の組み方も同じ場所）
          className="graphium-reader-article"
        >
          {article.title && <h1 className="graphium-reader-title">{article.title}</h1>}
          {/* 中身は上の useLayoutEffect が、清めた DOM として入れる（React には子を持たせない） */}
          <div ref={bodyRef} className="graphium-reader-body" />
        </article>
      </div>

      {/* SelectionPill — メモ保存ハンドラがない場合は出さない */}
      {pill && onSaveSelectionAsMemo && (
        <SelectionPill
          source={buildSource(pill, article)}
          onSaveAsMemo={handleSaveAsMemo}
          onDismiss={() => {
            setPill(null);
            window.getSelection()?.removeAllRanges();
          }}
          position={{ top: pill.top, left: pill.left, placement: pill.placement }}
        />
      )}

      {/* 記事内画像の「Graphium に保存」ボタン（画像 hover 中のみ、右上角に重ねる） */}
      {imgHover && onSaveImageAsAsset && (
        <div
          ref={saveBtnRef}
          data-reader-image-save
          onMouseEnter={cancelImgClear}
          onMouseLeave={scheduleImgClear}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            top: imgHover.top,
            left: imgHover.left,
            transform: "translate(-100%, 0)",
            zIndex: 200,
          }}
        >
          <button
            type="button"
            onClick={() => void handleSaveHoveredImage()}
            disabled={savingImg}
            data-tooltip={t("asset.saveImageToGraphiumTooltip")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "5px 9px",
              borderRadius: 6,
              border: "1px solid var(--color-border, #e5e7eb)",
              background: "var(--color-popover, #fff)",
              color: "var(--color-foreground)",
              fontSize: 12,
              boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
              cursor: savingImg ? "default" : "pointer",
              whiteSpace: "nowrap",
            }}
            className="hover:bg-muted transition-colors"
          >
            {savingImg ? (
              <Loader2 size={14} className="animate-spin" />
            ) : savedImg ? (
              <Check size={14} className="text-primary" />
            ) : (
              <ImageDown size={14} />
            )}
            {savingImg
              ? t("asset.imageSaving")
              : savedImg
                ? t("asset.imageSaved")
                : t("asset.saveImageToGraphium")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Reader 由来のテキストには PDF ほどの行折り問題はないが、
 * CJK のゼロ幅・特殊空白だけ整える。
 */
function normalizeReaderSelectionText(raw: string): string {
  return raw
    .replace(/ /g, " ")
    .replace(/[  -​]+/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const toolBtnSecondary: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "4px 10px",
  fontSize: 11,
  borderRadius: 4,
  border: "1px solid var(--color-border)",
  background: "transparent",
  color: "var(--color-foreground)",
  textDecoration: "none",
  cursor: "pointer",
};

const toolBtnIcon: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 24,
  height: 24,
  padding: 4,
  borderRadius: 4,
  border: "1px solid var(--color-border)",
  color: "var(--color-foreground)",
  cursor: "pointer",
};

const toolBtnPrimary: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "4px 10px",
  fontSize: 11,
  borderRadius: 4,
  border: "none",
  background: "var(--color-primary)",
  color: "var(--color-primary-foreground)",
  cursor: "pointer",
};
