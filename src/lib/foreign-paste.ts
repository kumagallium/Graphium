// 貼り付けの入口。印が合った中身（このアプリがコピーしたもの）と、外から来た中身を分ける。
//
// 印が合った中身は、確かめた blocknote/html だけを貼る。BlockNote の既定処理には渡さない
// （既定処理は並んでいるほかの形も読む。印の合う中身に別の形を足したクリップボードで、
// 確かめていない側が読まれないようにする）。
//
// 外から来た中身（印が無い・合わない）は、BlockNote の既定の貼り付けの形式の選び方
// （Markdown らしさの判定を含む）がそのまま使えるので、呼んでいる間だけ editor の貼り付け口を
// 差し替えて、外の HTML と Markdown を守りに通す。
// 前提: BlockNote の既定処理は editor.pasteHTML / pasteMarkdown を通る（VS Code の形だけは
// view へ直接入れるので、ここで自前で扱う）。
//
// 外から来た中身の守りは 3 段:
//   1. HTML の文字列から data-* を外す（foreign-html.ts）
//   2. 解析したブロックを、許した型・行内の要素・文字の書式だけにする（keepForeignBlocks）
//   3. エディタに入る直前の形を、もう一度同じ規則に通す（editor.tsx の関所。ここで立てる
//      「外から来た中身を入れている」控えを見る）
// 1 で外したものは、文字列を解析し直すと戻ることがある。2 と 3 は解析した結果を見るので、戻っても通さない。

import { readTrustedClip, type TrustedClip } from "./clipboard-trust";
import { foreignHtmlSupportOf, sanitizeForeignHtml } from "./foreign-html";
import { whileInserting } from "./insert-scope";
import { keepForeignBlocks, liftMermaidBlocks } from "./markdown-block-allowlist";

/** 文書内の位置が表の中（セル）か */
export function isInTableCell($pos: any): boolean {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === "table") return true;
  }
  return false;
}

/**
 * 貼る先が表のセルか。セルには文字しか置けず、数式ブロックや図を作ると中身が消えるので、
 * そのときは数式を文中の数式に、図をコードの文字のままにする
 */
function pastesIntoTableCell(editor: any): boolean {
  return editor.transact(
    (tr: any) => isInTableCell(tr.selection.$from) || isInTableCell(tr.selection.$to),
  );
}

/** 解析済みのブロックを、許した型だけにして貼る（描画に使う HTML を作る前に絞る） */
function pasteKeptBlocks(editor: any, blocks: any[]): void {
  const kept = keepForeignBlocks(blocks);
  // Markdown の取り込みと同じに、mermaid のコードブロックは図にする
  const lifted =
    editor.schema?.blockSchema?.diagram && !pastesIntoTableCell(editor) ? liftMermaidBlocks(kept) : kept;
  const html = editor.blocksToFullHTML(lifted);
  if (html) whileInserting("foreign", () => editor.prosemirrorView?.pasteHTML(html));
}

/** Markdown を、許した型のブロックだけにして貼る */
function pasteMarkdownBlocks(editor: any, markdown: string): void {
  pasteKeptBlocks(editor, editor.tryParseMarkdownToBlocks(markdown));
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** VS Code のコピーはコードブロックにする（言語名と本文はエスケープする） */
function pasteVsCode(editor: any, data: DataTransfer, plain: string): boolean {
  let mode: unknown;
  try {
    mode = JSON.parse(data.getData("vscode-editor-data"))?.mode;
  } catch {
    return false;
  }
  if (!plain || typeof mode !== "string" || !/^[\w.+#-]{1,40}$/.test(mode)) return false;
  const html = `<pre><code class="language-${mode}">${escapeText(plain.replace(/\r\n?/g, "\n"))}</code></pre>`;
  whileInserting("foreign", () => editor.prosemirrorView?.pasteHTML(html));
  return true;
}

export function pasteFromOutside(
  editor: any,
  event: ClipboardEvent,
  defaultPasteHandler: () => boolean | undefined,
): boolean | undefined {
  const data = event.clipboardData;
  if (!data) return defaultPasteHandler();
  const plain = data.getData("text/plain");
  // コードブロックの中は文字だけが入る
  if (plain && isInCode(editor)) return defaultPasteHandler();
  const types = Array.from(data.types);
  if (types.includes("vscode-editor-data")) {
    if (!pasteVsCode(editor, data, plain)) pasteMarkdownBlocks(editor, plain);
    return true;
  }

  const original = { pasteHTML: editor.pasteHTML, pasteMarkdown: editor.pasteMarkdown };
  const owned = {
    pasteHTML: Object.prototype.hasOwnProperty.call(editor, "pasteHTML"),
    pasteMarkdown: Object.prototype.hasOwnProperty.call(editor, "pasteMarkdown"),
  };
  // raw（blocknote/html をそのまま入れる指定）は外の中身には使わない
  editor.pasteHTML = (html: string, raw?: boolean) => {
    const source = sanitizeForeignHtml(
      raw ? data.getData("text/html") || html : html,
      foreignHtmlSupportOf(editor, pastesIntoTableCell(editor)),
    );
    pasteKeptBlocks(editor, editor.tryParseHTMLToBlocks(source));
  };
  editor.pasteMarkdown = (markdown: string) => pasteMarkdownBlocks(editor, markdown);
  try {
    return defaultPasteHandler();
  } finally {
    for (const key of ["pasteHTML", "pasteMarkdown"] as const) {
      if (owned[key]) editor[key] = original[key];
      else delete editor[key];
    }
  }
}

/** 選択の両端がコードブロックの中か（中には文字だけが入る） */
function isInCode(editor: any): boolean {
  return !!editor.transact(
    (tr: any) => tr.selection.$from.parent.type.spec.code && tr.selection.$to.parent.type.spec.code,
  );
}

/**
 * 印が合った中身を貼る。BlockNote の既定処理が blocknote/html に対してすることと同じ
 * （コードブロックの中は文字・それ以外はブロックの形のまま）。
 * 他人の中身を描く画面で作った中身は、エディタ側の関所を通す（editor.tsx の transformPasted）
 */
function pasteTrustedClip(editor: any, event: ClipboardEvent, clip: TrustedClip): boolean {
  const plain = event.clipboardData?.getData("text/plain") ?? "";
  if (plain && isInCode(editor)) {
    editor.pasteText(plain);
    return true;
  }
  // 出どころを名乗って入れる（名乗らない挿入は、エディタ側の関所が外から来た中身として扱う）
  whileInserting(clip.origin, () => editor.pasteHTML(clip.html, true));
  return true;
}

/** BlockNote の pasteHandler。印が合えばブロックの形のまま、合わなければ守りを通す */
export function graphiumPasteHandler({
  event,
  editor,
  defaultPasteHandler,
}: {
  event: ClipboardEvent;
  editor: any;
  defaultPasteHandler: () => boolean | undefined;
}): boolean | undefined {
  const clip = readTrustedClip(event.clipboardData);
  return clip ? pasteTrustedClip(editor, event, clip) : pasteFromOutside(editor, event, () => defaultPasteHandler());
}
