// 提案の本文の行内の中身を、エディタが実際に描く形へそろえる（純関数・React 非依存）。
//
// BlockNote は「文字列だけの要素」や「content が文字列のリンク・セル」も描くが、差分の画面の
// 読み取りはそれらを読まない。そろえずに取り込むと、画面に出ていない文字がノートに入るため、
// 差分（proposal-diff）と取り込み（proposal-apply）の両方がここを通してから読む。
// 描かれない余分なキー（link の text、text の content）も落とす。
//
// props・行き先・文字の値の型もそろえる。配列やオブジェクトは、差分の読み取りが飛ばす一方で、
// 描画では文字列になって使われる（["https://…"] の url が img の src になる）ので落とす。

import schema from "../../blocks/block-props.snapshot.json";

/** ブロックの種類 → props の名前 → 値の型（定義の固定値から。固定値と実装の一致は試験が見る） */
const PROP_TYPES = new Map<string, Map<string, string>>(
  // 自前の定義が同じ名前の標準の定義より優先するので、標準（std:）を先に入れる
  Object.entries(schema.blocks as Record<string, { props: Record<string, { default: unknown; type: unknown }> }>)
    .sort(([a], [b]) => Number(b.startsWith("std:")) - Number(a.startsWith("std:")))
    .map(([type, def]) => [
      type.replace(/^std:/, ""),
      new Map(
        Object.entries(def.props).map(([name, prop]) => [
          name,
          prop.default === null ? String(prop.type) : typeof prop.default,
        ]),
      ),
    ]),
);

/** 文字列・数・真偽・null のうち、定義の型に合う値だけを残す */
function normalizeProps(props: unknown, types?: Map<string, string>): Record<string, unknown> {
  if (!props || typeof props !== "object" || Array.isArray(props)) return {};
  return Object.fromEntries(
    Object.entries(props).filter(([name, value]) => {
      if (value === null || value === undefined) return true;
      const actual = typeof value;
      if (actual !== "string" && actual !== "number" && actual !== "boolean") return false;
      const expected = types?.get(name);
      return expected === undefined || expected === actual;
    }),
  );
}

/** props を持つときだけそろえる（無いものに空の props を足さない） */
function withProps<T extends { props?: unknown }>(value: T, types?: Map<string, string>): T {
  return value.props === undefined ? value : { ...value, props: normalizeProps(value.props, types) };
}

function textItem(text: string, styles: unknown = {}): any {
  return { type: "text", text, styles: styles ?? {} };
}

/** 文字列でも配列でも、要素の配列にする（空文字は要素なし） */
function asList(content: unknown): any[] {
  if (typeof content === "string") return content ? [content] : [];
  return Array.isArray(content) ? content : [];
}

/** リンクの中身は、エディタが種類を見ずに text だけを描く */
function linkContent(content: unknown): any[] {
  return asList(content).flatMap((item) => {
    if (typeof item === "string") return [textItem(item)];
    if (typeof item?.text !== "string") return [];
    return [item.type === "text" && item.content === undefined ? item : textItem(item.text, item.styles)];
  });
}

function inlineList(content: unknown): any[] {
  return asList(content).flatMap((item) => {
    if (typeof item === "string") return [textItem(item)];
    if (!item || typeof item !== "object") return [];
    if (typeof item.type !== "string") return typeof item.text === "string" ? [textItem(item.text, item.styles)] : [];
    if (item.type === "link") {
      // 行き先が文字列でないリンクは、中の文字だけにする
      if (typeof item.href !== "string") return linkContent(item.content);
      const { text: _unused, ...link } = item;
      return [{ ...link, content: linkContent(item.content) }];
    }
    if (item.type === "text") {
      if (typeof item.text !== "string") return [];
      const { content: _unused, ...text } = item;
      return [text];
    }
    // 数式・画像などは props だけが描かれる
    const { text: _unused, ...custom } = item;
    return [withProps(custom)];
  });
}

function normalizeCell(cell: any): any {
  if (typeof cell === "string" || Array.isArray(cell)) return inlineList(cell);
  if (cell?.type === "tableCell") return withProps({ ...cell, content: inlineList(cell.content) });
  return cell;
}

/**
 * ブロックの木（子・表のセルを含む）の props と行内の中身をそろえた写しを返す。元の木は変えない。
 * 種類が文字列でないブロックは落とす（描画では文字列として扱われ、差分の種類ごとの読み取りを素通りする）
 */
export function normalizeProposalBlocks(blocks: readonly any[]): any[] {
  const typed = (blocks ?? []).filter((block) => block?.type === undefined || typeof block.type === "string");
  return typed.map((block) => {
    if (!block || typeof block !== "object") return block;
    const next = withProps({ ...block }, PROP_TYPES.get(block.type));
    const content = block.content;
    if (typeof content === "string" || Array.isArray(content)) {
      next.content = inlineList(content);
    } else if (content && Array.isArray(content.rows)) {
      next.content = {
        ...content,
        rows: content.rows.map((row: any) =>
          Array.isArray(row?.cells) ? { ...row, cells: row.cells.map(normalizeCell) } : row,
        ),
      };
    }
    if (Array.isArray(block.children)) next.children = normalizeProposalBlocks(block.children);
    return next;
  });
}
