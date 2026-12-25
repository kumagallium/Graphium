// 計算ブロック → Markdown（純ロジック）
//
// 式と結果の両方を残す。結果は `// ` を付けて式の右に添える — calc は `//` 始まりを
// コメントとして素通しするので、書き出した Markdown をそのまま calc に貼り戻しても
// 式だけが再評価される（往復しても壊れない）。

import { parseCalcResults } from "./engine";
import { codeBlock, type BlockToMarkdown } from "../markdown-block";

/** 結果の桁を揃える位置の上限。1 行だけとても長い式があるとき、ほかの行を同じ長さの空白で埋めない */
const MAX_ALIGN_WIDTH = 200;

/**
 * 書き出す文字（式の右に結果を添えたもの）。式が空なら空文字。
 * Markdown の書き出しと、ほかのアプリへ貼る形（view.tsx の toExternalHTML）が同じ文字を使う
 */
export function calcExportText(props: { source?: unknown; results?: unknown } | null | undefined): string {
  const source = String(props?.source ?? "");
  if (!source.trim()) return "";

  const lines = source.split("\n");
  // 評価スナップショットは行と 1:1（evaluateSource が全行を map して返す）
  const results = parseCalcResults(String(props?.results ?? ""));
  const values = lines.map((_, i) =>
    results[i]?.kind === "value" ? (results[i].text ?? "").trim() : "",
  );

  // 結果の桁を揃えると、秤量メモとして目で追える
  // 行が非常に多いと引数への展開が例外になるので、1 行ずつ比べる
  let width = 0;
  for (let i = 0; i < lines.length; i++) if (values[i]) width = Math.max(width, Math.min(lines[i].length, MAX_ALIGN_WIDTH));
  const rendered = lines.map((line, i) =>
    values[i] ? `${line.padEnd(width)}  // ${values[i]}` : line,
  );
  return rendered.join("\n");
}

export const calcToMarkdown: BlockToMarkdown = (block, ctx) => {
  const text = calcExportText(block.props);
  if (!text) return [];
  return [codeBlock(text, ctx.children)];
};
