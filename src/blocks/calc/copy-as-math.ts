// 計算ブロックの式を、数式ブロックとして写す（報告書のノートへ引用するため）
//
// 設計の決め事:
// - **写すだけ**。貼った数式ブロックは計算とつながらない（計算を直しても、貼った先は変わらない）。
//   同じノートに差し込むと同じ式が 2 つ並ぶので、差し込みではなくコピーにする
// - 写すのは、画面に見えている数式そのもの（formula-tex.ts が作った TeX）。答えの値は写さない
// - 式 1 行が数式ブロック 1 つ。注釈だけの行・空行は写さない
// - クリップボードには 3 つの形で置く: Graphium のブロック（貼ると数式ブロックになる）・
//   HTML・文字（`$$ … $$`。ほかのアプリではこの文字が貼られる）

import { setClipMark } from "../../lib/clipboard-trust";
import { escapeText, type FormulaLine } from "./formula-tex";

/** 一度に写す式の数の上限 */
export const COPY_MATH_MAX = 80;

/** 写す式 1 つの TeX の長さの上限。これより長い式は写さない（貼るときの数式の描画が、長さの 2 乗で重くなる） */
export const COPY_MATH_TEX_MAX = 4000;

/**
 * 数式ブロックに入れる TeX の一覧（式の行ごとに 1 つ）。
 * skipped は、長すぎて写さなかった式の数
 */
export function mathLatexOf(lines: readonly FormulaLine[]): { latex: string[]; skipped: number } {
  const latex: string[] = [];
  let skipped = 0;
  for (const line of lines) {
    if (line.kind !== "formula") continue;
    if (latex.length >= COPY_MATH_MAX) {
      skipped++;
      continue;
    }
    const typeset = line.tex === null ? null : line.tex.replace(/^\\displaystyle\s*/, "");
    // 数式の見た目にできなかった行は、元の文字のまま写す（行を黙って落とさない）。
    // 素の `$` が残る TeX（`$` という名前の変数）も文字にする（数式の区切りと読まれるため）
    const tex = typeset === null || /(^|[^\\])\$/.test(typeset) ? `\\text{${escapeText(line.raw.trim())}}` : typeset;
    if (tex.trim() === "") continue;
    if (tex.length > COPY_MATH_TEX_MAX) {
      skipped++;
      continue;
    }
    latex.push(tex);
  }
  return { latex, skipped };
}

/** 数式ブロックの形（BlockNote に渡す） */
export function mathBlocksOf(latex: readonly string[]): { type: "math"; props: { latex: string } }[] {
  return latex.map((l) => ({ type: "math", props: { latex: l } }));
}

/** ほかのアプリに貼ったときの文字（Markdown の数式の書き方） */
export function mathPlainText(latex: readonly string[]): string {
  return latex.map((l) => `$$\n${l}\n$$`).join("\n\n");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));
}

/**
 * HTML の形。Graphium が読めば数式ブロックになり（data-content-type）、ほかのアプリには
 * `$$ … $$` の文字として見える。TeX は属性と文字の両方でエスケープする
 */
export function mathHtml(latex: readonly string[]): string {
  return latex
    .map((l) => `<div data-content-type="math" data-latex="${escapeHtml(l)}">$$ ${escapeHtml(l)} $$</div>`)
    .join("");
}

export type MathClipboard = {
  /** Graphium のブロックの形（`blocknote/html`）。作れなかったら null */
  internal: string | null;
  html: string;
  plain: string;
};

/**
 * クリップボードへ置く。ブロックの形は copy イベントでしか置けないので、その場でコピーを起こして
 * 中身を差し替える（エディタ自身のコピー処理より先に受ける）。できなければ文字だけを置く。
 * 置けたら true（文字だけのときは、書き込みが済んでから）
 */
export async function writeMathClipboard(data: MathClipboard, doc: Document = document): Promise<boolean> {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    if (data.internal !== null) {
      e.clipboardData.setData("blocknote/html", data.internal);
      // このアプリが作った中身の印。無いと、貼る側で外から来たものとして扱われる。
      // 中身は呼び出し側が組み立てた数式ブロックだけなので、どの画面から写しても own でよい
      setClipMark(e.clipboardData, "own", data.internal);
    }
    e.clipboardData.setData("text/html", data.html);
    e.clipboardData.setData("text/plain", data.plain);
    e.preventDefault();
    e.stopImmediatePropagation();
    done = true;
  };
  doc.addEventListener("copy", onCopy, true);
  try {
    doc.execCommand("copy");
  } catch {
    // 下で文字だけを置く
  } finally {
    doc.removeEventListener("copy", onCopy, true);
  }
  if (done) return true;
  const clipboard = doc.defaultView?.navigator.clipboard;
  if (!clipboard?.writeText) return false;
  try {
    await clipboard.writeText(data.plain);
    return true;
  } catch {
    return false;
  }
}
