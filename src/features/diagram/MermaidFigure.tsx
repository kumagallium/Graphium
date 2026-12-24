// Mermaid の図 1 枚を <img> で出す部品（ノートの diagram ブロックとチャットの回答で共有）
//
// 描いた SVG はページの DOM に差し込まない。data URL の <img> として出す
// （画像として表示した SVG はスクリプトも外への読み込みも動かない）。
// エラーは文字として出す（HTML としては解釈しない）。

import { useEffect, useState } from "react";
import { MERMAID_MAX_SOURCE_CHARS, renderMermaid, type MermaidRenderResult } from "../../lib/mermaid-render";
import { t, useLocaleSubscription } from "../../i18n";

export type MermaidFigureState =
  | { status: "loading" }
  | { status: "done"; result: MermaidRenderResult };

/**
 * 文を描いた結果を返すフック。delayMs を渡すと、入力が止まってから描く（編集中の下書き用）。
 * 文が変わったあとの古い結果は捨てる。
 */
export function useMermaidFigure(source: string, delayMs = 0): MermaidFigureState {
  const [state, setState] = useState<MermaidFigureState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    setState((prev) => (prev.status === "loading" ? prev : { status: "loading" }));
    const timer = setTimeout(() => {
      void renderMermaid(source).then((result) => {
        if (!cancelled) setState({ status: "done", result });
      });
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, delayMs]);
  return state;
}

/**
 * 解析器の言う行番号を、書いた文の行番号に直す。
 * Mermaid は先頭の設定（---）と %% の注釈の行・その前の空行を除いてから数える
 */
function sourceLine(source: string, parsedLine: number): number {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
    if (end > 0) start = end + 1;
  }
  const kept: number[] = [];
  let blanks: number[] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      blanks.push(i);
    } else if (line.startsWith("%%")) {
      blanks = [];
    } else {
      if (kept.length > 0) kept.push(...blanks);
      blanks = [];
      kept.push(i);
    }
  }
  const index = kept[parsedLine - 1];
  return index === undefined ? parsedLine : index + 1;
}

/** 解析器のエラー文から、書いた文の何行目かを読む。読めなければ null */
export function mermaidErrorLine(message: string, source: string): number | null {
  const found = /\bline (\d+)/i.exec(message);
  return found ? sourceLine(source, Number(found[1])) : null;
}

/** 描けなかった理由を、画面に出す短い文にする（解析器の原文は MermaidErrorDetail で出す） */
export function mermaidErrorText(
  result: Extract<MermaidRenderResult, { ok: false }>,
  source = "",
): string {
  if (result.reason === "tooLarge") return t("diagram.tooLarge", { max: String(MERMAID_MAX_SOURCE_CHARS) });
  // 外部の画像を止めたせいで描けなかったときは、生のエラー文より、その理由を出す
  if (result.blockedExternal) return `${t("diagram.renderError")}: ${t("diagram.blockedExternal")}`;
  const line = mermaidErrorLine(result.message, source);
  return line === null ? t("diagram.renderError") : t("diagram.errorLine", { line: String(line) });
}

/** 解析器の原文。ふだんは畳み、直す手掛かりが要るときに開く */
export function MermaidErrorDetail({ result }: { result: Extract<MermaidRenderResult, { ok: false }> }) {
  useLocaleSubscription();
  if (result.reason !== "failed" || result.blockedExternal || !result.message) return null;
  return (
    // ブロックの上なので、開閉の操作が本文の選択や編集に流れないようにする
    <details
      data-test="mermaid-error-detail"
      contentEditable={false}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{ marginTop: 4, fontSize: 11, color: "var(--color-text-tertiary)" }}
    >
      <summary style={{ cursor: "pointer" }}>{t("diagram.errorDetail")}</summary>
      <div style={{ marginTop: 4, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", wordBreak: "break-word" }}>
        {result.message}
      </div>
    </details>
  );
}

/** 図（<img>）。幅は 100% まで・中央寄せ。描けなかったときは onFailed 用に結果を返すだけで、何も出さない設定もできる */
export function MermaidImage({ result }: { result: Extract<MermaidRenderResult, { ok: true }> }) {
  useLocaleSubscription();
  return (
    <>
    <img
      src={result.dataUrl}
      alt={t("diagram.alt")}
      draggable={false}
      data-test="mermaid-image"
      className="gph-paper"
      style={{
        display: "block",
        margin: "0 auto",
        maxWidth: "100%",
        // 図の本来の大きさ。取れなければ画像の大きさに任せる
        width: result.width ? `${result.width}px` : undefined,
        height: "auto",
      }}
    />
    {/* 描く間に、枠の CSP が外への読み込みを止めた（図は出す） */}
    {result.blockedExternal && (
      <div
        data-test="mermaid-blocked-external"
        style={{ marginTop: 4, textAlign: "center", fontSize: 11, color: "var(--color-text-tertiary)" }}
      >
        {t("diagram.blockedExternal")}
      </div>
    )}
    </>
  );
}

/** 文を描いて出す（読み込み中の表示・エラーの文つき）。ブロックの表示とプレビューが使う */
export function MermaidFigure({ source, delayMs = 0 }: { source: string; delayMs?: number }) {
  useLocaleSubscription();
  const state = useMermaidFigure(source, delayMs);
  if (state.status === "loading") {
    return (
      <div style={{ fontSize: 12, color: "var(--color-text-tertiary)", textAlign: "center", padding: 8 }} role="status">
        {t("diagram.rendering")}
      </div>
    );
  }
  if (!state.result.ok) {
    return (
      <div style={{ fontSize: 12, color: "var(--color-error)", textAlign: "center", padding: 4 }} role="alert">
        {mermaidErrorText(state.result, source)}
        <MermaidErrorDetail result={state.result} />
      </div>
    );
  }
  return <MermaidImage result={state.result} />;
}
