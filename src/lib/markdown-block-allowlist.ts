// Markdown から作ってよいブロックの型の絞り込み。
//
// Markdown には生の HTML も混ざる。Markdown の文字は外（AI の回答・貼り付け・受け取ったファイル）
// から来るため、開いただけで動くブロック（mcpApp・calc など）を作らせないよう、
// Markdown の記法から生まれる型だけを残す。前提: 生の HTML で復元する型は書き出し側に無い
// （<sup>/<sub> は文字の書式なので型ではない）。
// 外から来た HTML の貼り付け・ドロップにも同じ型の絞り込みを使う（data-* を外すだけでは足りない:
// 解析し直すと構造が変わる HTML があるので、解析した結果の側で止める）。
// 外から来た中身では、行内の要素と文字の書式も、標準のものだけにする（keepForeignBlocks・keepForeignSlice）。
// ラベルの書式・表の行の印・セルの中の画像は、相手の data-* からしか作れず、利用者の記録を指す値を持つ。
//
// 型を足したら: スキーマのすべての型を「残す・残さない」のどちらかに入れること
// （lib/markdown-block-allowlist.schema.test.tsx が、入っていない型を見つけたら落ちる）。

import { Fragment, Slice, type ContentMatch, type Mark, type Node as PMNode, type NodeType } from "prosemirror-model";

/** Markdown の記法（と数式・図の変換）から生まれるブロックの型 */
export const MARKDOWN_BLOCK_TYPES: ReadonlySet<string> = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "codeBlock",
  "table",
  "image",
  "video",
  "audio",
  "file",
  "divider",
  "pageBreak",
  "math",
  "diagram",
]);

/** 外から来た中身に残さないブロックの型（文字があれば段落にする） */
export const FOREIGN_DROPPED_BLOCK_TYPES: ReadonlySet<string> = new Set([
  "pdf",
  "bookmark",
  "callout",
  "step",
  "chart",
  "calc",
  "sharedCitation",
  "dataTable",
  "meetingTranscript",
  "mcpApp",
  "htmlPreview",
  "python",
  "ink",
]);

/** ブロックの入れ物として残す型（ブロックの木と表の骨組み） */
export const FOREIGN_CONTAINER_TYPES: ReadonlySet<string> = new Set([
  "blockContainer",
  "blockGroup",
  "tableRow",
  "tableCell",
  "tableHeader",
  "tableParagraph",
]);

/** 外から来た中身に残さない入れ物（中身だけを同じ階層に残す） */
export const FOREIGN_DROPPED_CONTAINER_TYPES: ReadonlySet<string> = new Set(["columnList", "column"]);

/** 外から来た中身に残す、行内のノードの型 */
export const FOREIGN_INLINE_TYPES: ReadonlySet<string> = new Set(["text", "hardBreak", "inlineMath"]);

/** 外から来た中身に残さない、行内のノードの型 */
export const FOREIGN_DROPPED_INLINE_TYPES: ReadonlySet<string> = new Set(["inlineImage"]);

/** 外から来た中身に残す、文字の書式 */
export const FOREIGN_MARK_TYPES: ReadonlySet<string> = new Set([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "textColor",
  "backgroundColor",
  "superscript",
  "subscript",
  "link",
]);

/** 外から来た中身に残さない、文字の書式（利用者の記録や表の行を指す値を持つ） */
export const FOREIGN_DROPPED_MARK_TYPES: ReadonlySet<string> = new Set([
  "inlineMaterial",
  "inlineTool",
  "inlineAttribute",
  "inlineOutput",
  "tableRowIdentity",
]);

/**
 * 許した型以外を無害な形に落とした写しを返す（子も同じ規則で再帰する）。
 * 文字があれば段落にして残し、無ければ捨てて子だけを同じ階層に残す。
 */
export function keepMarkdownBlocks(blocks: readonly any[]): any[] {
  return (blocks ?? []).flatMap((block) => {
    if (!block || typeof block !== "object") return [];
    const children =
      Array.isArray(block.children) && block.children.length > 0 ? keepMarkdownBlocks(block.children) : [];
    if (MARKDOWN_BLOCK_TYPES.has(block.type)) return [{ ...block, children }];
    if (Array.isArray(block.content) && block.content.length > 0) {
      return [{ id: block.id, type: "paragraph", props: {}, content: block.content, children }];
    }
    return children;
  });
}

/** コードブロックの中身（text の連結） */
function codeText(block: any): string {
  const c = block?.content;
  if (!Array.isArray(c)) return "";
  return c.map((x: any) => (typeof x?.text === "string" ? x.text : "")).join("");
}

/**
 * 言語が mermaid のコードブロックを diagram ブロックにする（子も同じ規則で再帰する）。
 * Markdown の取り込みと、外から来た貼り付けが同じ形を使う。
 */
export function liftMermaidBlocks(blocks: any[]): any[] {
  return (blocks ?? []).map((b) => {
    if (!b || typeof b !== "object") return b;
    const children = Array.isArray(b.children) && b.children.length > 0 ? liftMermaidBlocks(b.children) : b.children;
    if (b.type === "codeBlock" && String(b.props?.language ?? "").toLowerCase() === "mermaid") {
      return { id: b.id, type: "diagram", props: { source: codeText(b), kind: "mermaid" }, children: children ?? [] };
    }
    return children === b.children ? b : { ...b, children };
  });
}

// ── 外から来た中身（ブロックの JSON） ──

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** 文字の書式（styles）を、残すものだけにする */
function keepForeignStyles(styles: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isRecord(styles)) return out;
  for (const key of Object.keys(styles)) {
    if (key !== "link" && FOREIGN_MARK_TYPES.has(key)) out[key] = styles[key];
  }
  return out;
}

/** 行内の並びを、残す型だけにする（リンクの中も同じ規則） */
function keepForeignInline(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.flatMap((item): unknown[] => {
    if (typeof item === "string") return [item];
    if (!isRecord(item)) return [];
    if (item.type === "text") return [{ ...item, styles: keepForeignStyles(item.styles) }];
    if (item.type === "link") return [{ ...item, content: keepForeignInline(item.content) }];
    return FOREIGN_INLINE_TYPES.has(item.type) ? [item] : [];
  });
}

/** ブロックの中身（行内の並び、または表）を、残す型だけにする */
function keepForeignContent(content: unknown): unknown {
  if (Array.isArray(content)) return keepForeignInline(content);
  if (!isRecord(content) || !Array.isArray(content.rows)) return content;
  return {
    ...content,
    rows: content.rows.map((row: unknown) =>
      isRecord(row) && Array.isArray(row.cells)
        ? {
            ...row,
            cells: row.cells.map((cell: unknown) =>
              isRecord(cell) ? { ...cell, content: keepForeignInline(cell.content) } : keepForeignInline(cell),
            ),
          }
        : row,
    ),
  };
}

/**
 * 外から来た中身（貼り付けた HTML・Markdown・文字）から作ったブロックを、許した型だけにする。
 * keepMarkdownBlocks に加えて、行内の要素と文字の書式も標準のものだけにする
 */
export function keepForeignBlocks(blocks: readonly any[]): any[] {
  const inline = (list: any[]): any[] =>
    list.map((block) => ({
      ...block,
      ...(block.content === undefined ? {} : { content: keepForeignContent(block.content) }),
      children: Array.isArray(block.children) ? inline(block.children) : [],
    }));
  return inline(keepMarkdownBlocks(blocks));
}

// ── 外から来た中身（解析済みの Slice） ──

// その型のノードが、子として持ちうる型（内容の式に現れる型）
const holdable = new WeakMap<NodeType, Set<NodeType>>();

function mayHold(parent: NodeType, child: NodeType): boolean {
  let types = holdable.get(parent);
  if (!types) {
    types = new Set();
    const seen = new Set<ContentMatch>();
    const todo: ContentMatch[] = [parent.contentMatch];
    while (todo.length) {
      const match = todo.pop()!;
      if (seen.has(match)) continue;
      seen.add(match);
      for (let i = 0; i < match.edgeCount; i++) {
        const edge = match.edge(i);
        types.add(edge.type);
        todo.push(edge.next);
      }
    }
    holdable.set(parent, types);
  }
  return types.has(child);
}

function keepForeignMarks(node: PMNode, parent: NodeType | null): PMNode {
  let marks: readonly Mark[] = node.marks.filter((mark) => FOREIGN_MARK_TYPES.has(mark.type.name));
  if (parent) marks = parent.allowedMarks(marks);
  return marks.length === node.marks.length ? node : node.mark(marks);
}

/**
 * 解析済みの Slice を、外から来た中身として入れてよい形にする（貼り付け・ドロップ用）。
 * - 許した型以外のブロックは段落にする（文字があれば残す）
 * - 行内の要素と文字の書式は、標準のものだけを残す
 * - 残さない入れ物（段組み）は、中身だけを同じ階層に残す
 * - 中身を持てない型（葉）の中身は落とす（解析の結果が型の決まりどおりとは限らないため）。
 */
export function keepForeignSlice(slice: Slice): Slice {
  const walk = (fragment: Fragment, parent: NodeType | null, openStart: number, openEnd: number): PMNode[] => {
    const out: PMNode[] = [];
    // 文字の書式は、行内のノードだけでなく、どのノードに付いていても同じ規則で絞る
    const push = (node: PMNode) => {
      if (!parent || mayHold(parent, node.type)) out.push(keepForeignMarks(node, parent));
    };
    fragment.forEach((node, _offset, index) => {
      const type = node.type;
      const innerStart = index === 0 ? Math.max(0, openStart - 1) : 0;
      const innerEnd = index === fragment.childCount - 1 ? Math.max(0, openEnd - 1) : 0;
      // 切り口の上にあるノードは、中身が途中でもよい（入れるときにエディタが合わせる）
      const open = (index === 0 && openStart > 0) || (index === fragment.childCount - 1 && openEnd > 0);
      const rebuilt = (kept: PMNode[]): PMNode | null => {
        const content = Fragment.fromArray(kept);
        if (open || type.validContent(content)) return node.copy(content);
        return type.createAndFill(node.attrs, content, node.marks);
      };
      if (type.isInline) {
        if (node.isText) return push(node);
        if (!FOREIGN_INLINE_TYPES.has(type.name)) return;
        if (node.content.size === 0) return push(node);
        // 中身を持てない型（葉）の中身は落とす。持てる型は、中も同じ規則で絞る
        if (type.isLeaf) return push(type.create(node.attrs, null, node.marks));
        return push(node.copy(Fragment.fromArray(walk(node.content, type, 0, 0))));
      }
      const isBlockContent = (type.spec.group ?? "").split(" ").includes("blockContent");
      if (isBlockContent && !MARKDOWN_BLOCK_TYPES.has(type.name)) {
        const paragraph = type.schema.nodes.paragraph;
        const inline = node.inlineContent ? walk(node.content, paragraph, innerStart, innerEnd) : [];
        push(paragraph.create(null, Fragment.fromArray(inline)));
        return;
      }
      if (isBlockContent || FOREIGN_CONTAINER_TYPES.has(type.name)) {
        if (type.isLeaf) {
          push(node.content.size > 0 ? type.create(node.attrs, null, node.marks) : node);
          return;
        }
        const next = rebuilt(walk(node.content, type, innerStart, innerEnd));
        if (next) push(next);
        return;
      }
      // 残さない入れ物は、中身だけを同じ階層に残す
      for (const child of walk(node.content, parent, 0, 0)) out.push(child);
    });
    return out;
  };
  const content = Fragment.fromArray(walk(slice.content, null, slice.openStart, slice.openEnd));
  // 端のノードを落としたり入れ物を外したりすると、切り口の深さが浅くなることがある
  const widest = Slice.maxOpen(content);
  return new Slice(
    content,
    Math.min(slice.openStart, widest.openStart),
    Math.min(slice.openEnd, widest.openEnd),
  );
}
