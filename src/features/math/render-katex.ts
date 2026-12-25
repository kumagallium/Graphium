// KaTeX レンダリングの薄いラッパ
//
// ブロック数式（src/blocks/math）とインライン数式（src/features/inline-math）で
// 共通の描画・エラー処理を使うために 1 箇所に集約する。
//
// KaTeX の CSS はここで 1 回だけ読み込む（両方で import すると Vite が重複を
// 解決してくれるが、フォント参照を含むので入口を明示しておく）。

import katex from "katex";
import "katex/dist/katex.min.css";

/**
 * 描く式の長さの上限（文字数）。KaTeX の出力は式 1 文字あたり 80〜180 字の HTML になるので、
 * 100 万字の式は 1 億字を超える HTML になって画面が固まる。保存された式は開くたびに描くため、
 * 外から来た大きな式が 1 つ入るだけで、そのノートが開けなくなる。超えた式は描かず、呼び出し側が
 * 元の文字を見せる（解釈できない式と同じ扱い）。実際の式は長くても数千字
 */
export const MATH_MAX_SOURCE_CHARS = 20_000;

/**
 * 描ける長さを超えた式か。見た目のエディタ（MathLive）も、描画と同じだけの要素を作る。
 * 超えた式は、押しても見た目のエディタに渡さず、文字の編集で開く
 */
export function isTooLongToRender(latex: string): boolean {
  return (latex ?? "").trim().length > MATH_MAX_SOURCE_CHARS;
}

export type MathRenderResult = {
  /** 成功時の HTML。失敗時は null */
  html: string | null;
  /** 失敗時のエラーメッセージ（KaTeX の ParseError の説明）。成功時は null */
  error: string | null;
};

/**
 * LaTeX を HTML に変換する。
 * KaTeX が解釈できない式でも例外は投げず、error にメッセージを詰めて返す
 * （論文取り込みでは解釈できない記法が混ざりうるため、編集を止めない）。
 */
export function renderMath(latex: string, displayMode: boolean): MathRenderResult {
  const source = (latex ?? "").trim();
  if (!source) return { html: null, error: null };
  if (source.length > MATH_MAX_SOURCE_CHARS) {
    return { html: null, error: `Formula is too long to render (${source.length} characters)` };
  }
  try {
    const html = katex.renderToString(source, {
      displayMode,
      throwOnError: true,
      // 未知のコマンドを黙って捨てず、エラーとして扱う（自前のエラー表示に回す）
      strict: false,
      // \tag{1} など論文の式番号を許可する
      trust: false,
    });
    return { html, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // "KaTeX parse error: ..." の前置きは UI では冗長なので落とす
    return { html: null, error: message.replace(/^KaTeX parse error:\s*/, "") };
  }
}
