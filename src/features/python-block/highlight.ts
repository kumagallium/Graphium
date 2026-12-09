// Python ブロックのコードの色付け（Shiki。コードブロックと同じ min-light のハイライタを使う）
//
// 色付けはコードを読むだけで、実行とは無関係。出力は React の span として描く
// （HTML 文字列にはしない）。大きすぎるコードは色付けせず、素のテキストで出す。

import { useEffect, useState } from "react";
import type { HighlighterGeneric } from "@shikijs/types";
import { createGraphiumHighlighter } from "../../base/shiki-bundle";

/** これより長いコードは色付けしない（入力のたびに数え直すので重くしない） */
export const HIGHLIGHT_MAX_CHARS = 50_000;

/** 色付けした 1 片 */
export type CodeToken = { content: string; color?: string; italic?: boolean; bold?: boolean };

let highlighterPromise: Promise<HighlighterGeneric<any, any> | null> | null = null;

/** Python を読み込んだハイライタ（1 回だけ作る。失敗したら null＝色付けなし） */
function getPythonHighlighter(): Promise<HighlighterGeneric<any, any> | null> {
  if (!highlighterPromise) {
    highlighterPromise = createGraphiumHighlighter()
      .then(async (h) => {
        await h.loadLanguage("python");
        return h;
      })
      .catch(() => null);
  }
  return highlighterPromise;
}

/** Shiki の行ごとのトークン → CodeToken[][]（fontStyle は 1=斜体・2=太字のビット） */
export function toCodeTokens(
  lines: { content: string; color?: string; fontStyle?: number }[][],
): CodeToken[][] {
  return lines.map((line) =>
    line.map((tok) => ({
      content: tok.content,
      color: tok.color,
      italic: ((tok.fontStyle ?? 0) & 1) !== 0 || undefined,
      bold: ((tok.fontStyle ?? 0) & 2) !== 0 || undefined,
    })),
  );
}

/** コードを色付けした行の並び。用意できるまでと、長すぎるときは null（呼び出し側は素のテキストで出す） */
export function usePythonTokens(code: string): CodeToken[][] | null {
  const [tokens, setTokens] = useState<{ code: string; lines: CodeToken[][] } | null>(null);
  useEffect(() => {
    if (code.length > HIGHLIGHT_MAX_CHARS) return;
    let alive = true;
    void getPythonHighlighter().then((h) => {
      if (!alive || !h) return;
      try {
        const res = h.codeToTokens(code, { lang: "python", theme: "min-light" });
        setTokens({ code, lines: toCodeTokens(res.tokens) });
      } catch {
        // 色付けに失敗しても素のテキストで出せばよい
      }
    });
    return () => {
      alive = false;
    };
  }, [code]);
  // 古いコードの色付けは使わない（文字がずれて見えるため）
  return tokens && tokens.code === code ? tokens.lines : null;
}
