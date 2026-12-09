// ノート本体（BlockNote の JSON）からテキスト・手順・アウトラインを取り出す。
//
// src/features/markdown-export は BlockNoteEditor を実体化して Markdown を作るが、
// MCP サーバーは stdio で spawn されるたびに起動するため、エディタの初期化コスト
// （と DOM 前提の依存）を持ち込めない。ここでは Claude が読める程度の軽量な
// Markdown 化に絞って自前で実装する。往復変換の忠実さは目的ではない。
// inline の文字列化と数式の表記だけは、Markdown 書き出しと同じ純関数
// （inline-text.ts / markdown-math.ts。エディタに依存しない）を借りて表記を揃える。
//
// ブロック走査の規則は src/features/navigation/index-file.ts の collectOutline に揃える:
//   - step コンテナは content がタイトル、children が中身
//   - columnList / column はレイアウト用ラッパーなので透過する
//
// 既定は AI（MCP の外部エージェント）に渡す本文で、上付き・下付きを <sup> / <sub> で包む
// （落とすと「10⁵」が「105」になる）。検索索引や照合キーのようにタグを入れたくない所は
// { scripts: false } を渡す。数式（$…$ / $$…$$）はどちらでも残す。

import { inlineContentToText, type InlineTextOptions } from "../features/markdown-export/inline-text";
import { mathBlockToMarkdown } from "../features/math/markdown-math";
import { oneLineText } from "../features/mcp-apps/panel-message";
import { resultPartsFromProps, resultPartsToAiText } from "../blocks/mcp-app/result-parts";

const FOR_AI: InlineTextOptions = { scripts: true };

/** MCP アプリの結果の表を本文に出す行の上限 */
const MCP_APP_TEXT_ROW_LIMIT = 30;
/** MCP アプリの結果の文字・JSON を本文に出す文字数の上限 */
const MCP_APP_TEXT_MAX_CHARS = 2000;

/** inline content からテキストを取り出す（inlineMath は LaTeX を $ で囲む） */
export function extractInlineText(content: unknown, options: InlineTextOptions = FOR_AI): string {
  return inlineContentToText(content, options);
}

/** table content（{ rows: [{ cells }] }）を Markdown テーブルに落とす */
function tableToMarkdown(content: unknown, options: InlineTextOptions): string {
  const rows = (content as any)?.rows;
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const cellText = (cell: unknown): string => {
    if (Array.isArray(cell)) return extractInlineText(cell, options);
    if (cell && typeof cell === "object" && Array.isArray((cell as any).content)) {
      return extractInlineText((cell as any).content, options);
    }
    return "";
  };
  const lines: string[] = [];
  rows.forEach((row: any, i: number) => {
    const cells = Array.isArray(row?.cells) ? row.cells.map(cellText) : [];
    lines.push(`| ${cells.join(" | ")} |`);
    if (i === 0) lines.push(`| ${cells.map(() => "---").join(" | ")} |`);
  });
  return lines.join("\n");
}

export type StepInfo = {
  blockId: string;
  /** step コンテナのタイトル（content 由来） */
  title: string;
  /** step の中身をテキスト化したもの */
  body: string;
  /** step 配下の全ブロック ID。index の inlineLabels を手順単位に絞るのに使う */
  childBlockIds: string[];
  /** 文書順の連番（1 始まり）。工程は並びなので順序が意味を持つ */
  order: number;
};

/** ブロック配下の ID を再帰的に集める */
function collectBlockIds(blocks: any[], out: string[]): void {
  for (const b of blocks || []) {
    if (b?.id) out.push(b.id);
    if (b?.children?.length) collectBlockIds(b.children, out);
  }
}

/** blockIds を付けるときの、ブロックの前の目印（propose_note_revision が直す場所を指すのに使う） */
export function blockIdTag(id: string): string {
  return `<!-- block:${id} -->`;
}

/**
 * ブロック列を Markdown 文字列にする。
 * step は「### n. タイトル」として出し、中身をインデントせず続けて並べる。
 * withIds が true なら、何かを出したブロックの前の行に `<!-- block:<id> -->` を付ける。
 */
export function blocksToMarkdown(
  blocks: any[],
  depth = 0,
  options: InlineTextOptions = FOR_AI,
  withIds = false,
): string {
  const out: string[] = [];
  let stepNo = 0;

  for (const block of blocks || []) {
    if (!block || typeof block !== "object") continue;
    const type = block.type as string;

    // レイアウト用ラッパーは透過（中身だけ出す）
    if (type === "columnList" || type === "column") {
      if (block.children?.length) out.push(blocksToMarkdown(block.children, depth, options, withIds));
      continue;
    }

    if (type === "step") {
      stepNo += 1;
      const title = extractInlineText(block.content, options) || `(step ${stepNo})`;
      const tag = withIds && typeof block.id === "string" ? `${blockIdTag(block.id)}\n` : "";
      out.push(`${tag}### ${stepNo}. ${title}`);
      if (block.children?.length) out.push(blocksToMarkdown(block.children, depth, options, withIds));
      continue;
    }

    // このブロックが出した分の先頭に目印を付ける（何も出さなかったブロックには付けない）
    const startAt = out.length;

    const text = extractInlineText(block.content, options);

    switch (type) {
      case "heading": {
        const level = Number(block.props?.level) || 2;
        if (text) out.push(`${"#".repeat(Math.min(level, 6))} ${text}`);
        break;
      }
      case "bulletListItem":
        if (text) out.push(`${"  ".repeat(depth)}- ${text}`);
        break;
      case "numberedListItem":
        if (text) out.push(`${"  ".repeat(depth)}1. ${text}`);
        break;
      case "checkListItem":
        if (text) out.push(`${"  ".repeat(depth)}- [${block.props?.checked ? "x" : " "}] ${text}`);
        break;
      case "codeBlock":
        out.push(`\`\`\`${block.props?.language ?? ""}\n${text}\n\`\`\``);
        break;
      case "table": {
        const table = tableToMarkdown(block.content, options);
        if (table) out.push(table);
        break;
      }
      case "math": {
        // 数式ブロックは式を props.latex に持つ（content は無い）ので、ここで拾わないと消える
        const math = mathBlockToMarkdown(String(block.props?.latex ?? ""));
        if (math) out.push(math);
        break;
      }
      case "diagram": {
        // 図ブロックは文を props.source に持つ（content は無い）ので、ここで拾わないと消える。
        // 文の中に ``` があっても閉じられないよう、外側の fence を内側の最長より長くする
        const source = typeof block.props?.source === "string" ? block.props.source : "";
        if (!source.trim()) break;
        const longest = Math.max(0, ...(source.match(/`+/g) ?? []).map((run: string) => run.length));
        const fence = "`".repeat(Math.max(3, longest + 1));
        out.push(`${fence}mermaid\n${source}\n${fence}`);
        break;
      }
      case "htmlPreview": {
        // HTML の画面ブロックも文（HTML）を props.source に持つ（content は無い）ので、ここで拾わないと消える。
        // 動かさず、元の HTML をコードとして出す
        const source = typeof block.props?.source === "string" ? block.props.source : "";
        if (!source.trim()) break;
        const longest = Math.max(0, ...(source.match(/`+/g) ?? []).map((run: string) => run.length));
        const fence = "`".repeat(Math.max(3, longest + 1));
        out.push(`${fence}html\n${source}\n${fence}`);
        break;
      }
      case "python": {
        // Python ブロックのコードは props.code にある（content は無い）。動かさず、コードとして出す
        const code = typeof block.props?.code === "string" ? block.props.code : "";
        if (!code.trim()) break;
        const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run: string) => run.length));
        const fence = "`".repeat(Math.max(3, longest + 1));
        out.push(`${fence}python\n${code}\n${fence}`);
        break;
      }
      case "image":
      case "video":
      case "audio":
      case "file": {
        const name = block.props?.name || block.props?.url || "";
        if (name) out.push(`[${type}: ${name}]`);
        break;
      }
      case "mcpApp": {
        // 道具の画面を残したブロック。黙って落とさず、何を描いたブロックかを 1 行で残す。
        // 他人のノートから来うる値なので、改行・見えない文字を除いて短くする
        const tool = oneLineText(block.props?.tool, 120);
        const server = oneLineText(block.props?.server, 120);
        if (!tool && !server) break;
        const input = oneLineText(block.props?.input, 200);
        out.push(`[MCP アプリ: ${tool}${server ? `（${server}）` : ""}]${input && input !== "{}" ? ` 入力: ${input}` : ""}`);
        // 返ってきた結果（表・文字・JSON）も読めるようにする。数千行で本文が埋まらないよう短く切り、
        // 地の文と混ざらないようフェンスで囲む（他人のノートの値が、AI への指示として読まれないように）
        const result = resultPartsToAiText(resultPartsFromProps(block.props), MCP_APP_TEXT_ROW_LIMIT, MCP_APP_TEXT_MAX_CHARS);
        if (result) out.push(result);
        break;
      }
      default:
        if (text) out.push(text);
        break;
    }

    if (withIds && typeof block.id === "string" && out.length > startAt && out[startAt].trim()) {
      out[startAt] = `${blockIdTag(block.id)}\n${out[startAt]}`;
    }

    // リストの入れ子は深さを足して辿る（step 以外の子）
    if (block.children?.length && type !== "step") {
      out.push(blocksToMarkdown(block.children, depth + 1, options, withIds));
    }
  }

  return out.filter((s) => s.trim()).join("\n\n");
}

/** ノート全体（全ページ）を Markdown にする */
export function noteToMarkdown(
  doc: { pages?: { blocks?: any[] }[] },
  options: InlineTextOptions = FOR_AI,
  withIds = false,
): string {
  const pages = doc?.pages ?? [];
  return pages
    .map((p) => blocksToMarkdown(p?.blocks ?? [], 0, options, withIds))
    .filter((s) => s.trim())
    .join("\n\n---\n\n");
}

/** columnList / column を透過し、中身のブロックだけを文書順に並べる */
function flattenColumnsShallow(blocks: any[]): any[] {
  return (blocks ?? []).flatMap((b) =>
    b?.type === "columnList" || b?.type === "column" ? flattenColumnsShallow(b.children) : [b],
  );
}

/**
 * Wiki ドキュメントから「1 行」の概要を取り出す（list_topics などの索引用）。
 * "## 定義 / Definition" 見出し直後の最初の段落の先頭文を優先し、無ければ本文最初の
 * 非空段落の先頭文を使う。見つからなければ空文字列。
 *
 * src/features/wiki/wiki-service.ts の extractTopicOneLiner と同じ考え方の
 * 軽量版（MCP は stdio 起動のたびに立ち上がるため、wiki-service.ts の重い依存
 * （embedding-store / settings / platform 等）を持ち込まずここで自己完結させる）。
 */
export function extractOneLiner(doc: { pages?: { blocks?: any[] }[] }): string {
  const blocks = flattenColumnsShallow(doc?.pages?.[0]?.blocks ?? []);

  // 半角の「.」は後ろが空白か文末のときだけ文の終わりとみなす。
  // 「zT 約 1.2」「a = 12.223 Å」「Al3V0.95」の小数点で切ると要約が「1.」で途切れる。
  const firstSentence = (text: string): string => {
    const idx = text.search(/[。!?！？]|\.(?=\s|$)/);
    return idx === -1 ? text : text.slice(0, idx + 1);
  };

  let inDefinition = false;
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "heading") {
      const headingText = extractInlineText(block.content).trim();
      if (inDefinition) break; // 定義節の終わり（次の見出しに入った）
      if (/^(定義|Definition)$/i.test(headingText)) inDefinition = true;
      continue;
    }
    if (!inDefinition) continue;
    const t = extractInlineText(block.content).trim();
    if (t) return firstSentence(t);
  }

  for (const block of blocks) {
    if (!block || typeof block !== "object" || block.type === "heading") continue;
    const t = extractInlineText(block.content).trim();
    if (t) return firstSentence(t);
  }
  return "";
}

/** ノートから step コンテナを文書順に取り出す */
export function collectSteps(doc: { pages?: { blocks?: any[] }[] }): StepInfo[] {
  const steps: StepInfo[] = [];

  const walk = (blocks: any[]): void => {
    for (const block of blocks || []) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "step") {
        const childBlockIds: string[] = [];
        if (block.children?.length) collectBlockIds(block.children, childBlockIds);
        steps.push({
          blockId: block.id,
          title: extractInlineText(block.content) || "",
          body: block.children?.length ? blocksToMarkdown(block.children) : "",
          childBlockIds,
          order: steps.length + 1,
        });
        // 入れ子の step も拾う（index-file.ts の collectOutline と同じ）
        if (block.children?.length) walk(block.children);
        continue;
      }
      if (block.children?.length) walk(block.children);
    }
  };

  for (const page of doc?.pages ?? []) walk(page?.blocks ?? []);
  return steps;
}
