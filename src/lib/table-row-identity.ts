// ──────────────────────────────────────────────
// 構造化テーブル行の永続 identity
// ──────────────────────────────────────────────

import type { GraphiumDocument } from "./document-types";

export const TABLE_ROW_IDENTITY_STYLE = "tableRowIdentity";

/** 構造化テーブルの行に割り当てる永続 ID を生成する */
export function makeTableRowIdentity(): string {
  return `row_${Math.random().toString(36).slice(2, 12)}`;
}

function cellContent(cell: any): any[] | null {
  if (Array.isArray(cell)) return cell;
  if (cell?.type === "tableCell" && Array.isArray(cell.content)) return cell.content;
  return null;
}

function inlineText(inlines: any[]): string {
  return inlines
    .map((inline) => {
      if (typeof inline === "string") return inline;
      if (inline?.type === "text") return typeof inline.text === "string" ? inline.text : "";
      if (inline?.type === "link") {
        const label = inlineText(Array.isArray(inline.content) ? inline.content : []);
        return label || (typeof inline.href === "string" ? inline.href : "");
      }
      if (inline?.type === "image" && typeof inline.props?.url === "string") {
        return inline.props.url;
      }
      // インライン画像はファイル名をその行の名前として扱う。空文字を返すと
      // 「画像だけのセル」が無名になり、行が Entity として立たなくなる
      if (inline?.type === "inlineImage" && typeof inline.props?.name === "string") {
        return inline.props.name;
      }
      return "";
    })
    .join("");
}

/** PROV generator と同じ規則でテーブルセルの表示名を読む */
export function extractTableCellText(cell: any): string {
  return inlineText(cellContent(cell) ?? []).trim();
}

function inlineRowIdentity(inlines: any[]): string | undefined {
  for (const inline of inlines) {
    const value = inline?.styles?.[TABLE_ROW_IDENTITY_STYLE];
    if (typeof value === "string" && value) return value;
    if (inline?.type === "link" && Array.isArray(inline.content)) {
      const nested = inlineRowIdentity(inline.content);
      if (nested) return nested;
    }
  }
  return undefined;
}

function rowIdentity(cell: any): string | undefined {
  return inlineRowIdentity(cellContent(cell) ?? []);
}

/** 先頭列のセル（tableCell / 旧 inline 配列）に付いている行の identity。無ければ undefined */
export function tableRowIdentityOfCell(cell: any): string | undefined {
  return rowIdentity(cell);
}

function withIdentityInlines(inlines: any[], identity: string): [any[], boolean] {
  let changed = false;
  const next = inlines.map((inline) => {
    if (inline?.type === "text") {
      if (inline.styles?.[TABLE_ROW_IDENTITY_STYLE] === identity) return inline;
      changed = true;
      return {
        ...inline,
        styles: { ...(inline.styles ?? {}), [TABLE_ROW_IDENTITY_STYLE]: identity },
      };
    }
    if (inline?.type === "link" && Array.isArray(inline.content)) {
      const [content, nestedChanged] = withIdentityInlines(inline.content, identity);
      if (nestedChanged) {
        changed = true;
        return { ...inline, content };
      }
      if (inline.styles?.[TABLE_ROW_IDENTITY_STYLE] === identity) return inline;
      changed = true;
      return {
        ...inline,
        styles: { ...(inline.styles ?? {}), [TABLE_ROW_IDENTITY_STYLE]: identity },
      };
    }
    if (inline?.type === "image") {
      if (inline.styles?.[TABLE_ROW_IDENTITY_STYLE] === identity) return inline;
      changed = true;
      return {
        ...inline,
        styles: { ...(inline.styles ?? {}), [TABLE_ROW_IDENTITY_STYLE]: identity },
      };
    }
    return inline;
  });
  return [next, changed];
}

/** 先頭列のセルに行の識別子を付けた写しを返す（文字の無いセルには付かない） */
export function withRowIdentity(cell: any, identity: string): any {
  const content = cellContent(cell);
  if (!content) return cell;
  const [nextContent, changed] = withIdentityInlines(content, identity);
  if (!changed) return cell;
  if (Array.isArray(cell)) return nextContent;
  return { ...cell, content: nextContent };
}

/**
 * 保存するドキュメントの全テーブル行へ identity を補う。
 *
 * 先頭セルが空の行とヘッダーは、まだ実体の Entity ではないので対象外にする。
 * コピーにより同じ identity が複製された場合は、文書順で後の行だけを採番し直す。
 */
export function normalizeTableRowIdentities(doc: GraphiumDocument): GraphiumDocument {
  const used = new Set<string>();
  const nextIdentity = () => {
    let identity = makeTableRowIdentity();
    while (used.has(identity)) identity = makeTableRowIdentity();
    return identity;
  };

  const normalizeBlock = (block: any): any => {
    let nextChildren = block.children;
    if (Array.isArray(block.children)) {
      const children = block.children.map(normalizeBlock);
      if (children.some((child: any, index: number) => child !== block.children[index])) nextChildren = children;
    }

    let nextContent = block.content;
    if (block.type === "table" && Array.isArray(block.content?.rows)) {
      const rows = block.content.rows.map((row: any, index: number) => {
        if (index === 0 || !Array.isArray(row?.cells) || !extractTableCellText(row.cells[0])) return row;
        const existing = rowIdentity(row.cells[0]);
        const identity = existing && !used.has(existing) ? existing : nextIdentity();
        used.add(identity);
        const firstCell = withRowIdentity(row.cells[0], identity);
        if (firstCell === row.cells[0]) return row;
        return { ...row, cells: [firstCell, ...row.cells.slice(1)] };
      });
      if (rows.some((row: any, index: number) => row !== block.content.rows[index])) {
        nextContent = { ...block.content, rows };
      }
    }

    if (nextChildren === block.children && nextContent === block.content) return block;
    return { ...block, ...(nextChildren !== block.children ? { children: nextChildren } : {}), ...(nextContent !== block.content ? { content: nextContent } : {}) };
  };

  const pages = doc.pages.map((page) => {
    const blocks = (page.blocks ?? []).map(normalizeBlock);
    return blocks.some((block, index) => block !== page.blocks[index]) ? { ...page, blocks } : page;
  });
  return pages.some((page, index) => page !== doc.pages[index]) ? { ...doc, pages } : doc;
}

// 修復して読み取り専用で開いたエディタ → 修復前の本文
const unrepairedBodies = new WeakMap<object, any[]>();

/** 修復した本文で開いたエディタに、修復前の本文を控える */
export function keepUnrepairedBody(editor: object, blocks: any[]): void {
  unrepairedBodies.set(editor, blocks);
}

/** 修復して開いたエディタなら修復前の本文。保存はこちらを書く（開いただけで本文を書き換えない） */
export function unrepairedBodyOf(editor: object): any[] | undefined {
  return unrepairedBodies.get(editor);
}

/**
 * 保存直前の正規化を BlockNote 側にも反映し、次回保存で同じ identity を維持する。
 * 戻り値は今回の保存にそのまま使える正規化済み blocks。
 */
export function syncTableRowIdentitiesToEditor(editor: {
  document?: any[];
  updateBlock: (id: string, patch: { content: any }) => unknown;
  transact?: (run: () => void) => unknown;
}): any[] {
  const unrepaired = unrepairedBodyOf(editor);
  if (unrepaired) return unrepaired;
  const currentBlocks = editor.document ?? [];
  const normalizedDoc = normalizeTableRowIdentities({
    version: 6,
    title: "",
    pages: [{
      id: "identity-normalization",
      title: "",
      blocks: currentBlocks,
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    }],
    createdAt: "",
    modifiedAt: "",
  });
  const normalizedBlocks = normalizedDoc.pages[0].blocks;

  const syncBlocks = (before: any[], after: any[]) => {
    for (let index = 0; index < after.length; index += 1) {
      const previous = before[index];
      const next = after[index];
      if (!previous || !next) continue;
      if (previous.type === "table" && previous.content !== next.content) {
        // 書き戻しは、次の保存でも同じ identity を保つためのもの。今回の保存に使う戻り値は変わらないので、
        // id で引けないブロックがあっても保存を止めない（投げると、保存のたびに画面ごと落ちる）
        if (typeof previous.id === "string" && previous.id !== "") {
          try {
            editor.updateBlock(previous.id, { content: next.content });
          } catch (err) {
            console.warn("[table-row-identity] 行の identity をエディタへ書き戻せなかった", err);
          }
        }
      }
      if (Array.isArray(previous.children) && Array.isArray(next.children)) {
        syncBlocks(previous.children, next.children);
      }
    }
  };
  // 1 表ずつ流すと描き直しが表の数だけ起き、表の多いノートを開くのが遅くなる
  const write = () => syncBlocks(currentBlocks, normalizedBlocks);
  if (editor.transact) editor.transact(write);
  else write();
  return normalizedBlocks;
}

/**
 * 貼り付けで増えた表の行の identity を、文書のほかの表と重なる分だけ振り直す。
 *
 * 表をコピーして同じノートに貼ると、行は元の表と同じ identity のまま入ってくる。
 * 保存時の正規化は重複を「文書で後ろにある方」から振り直すので、元の表より上に
 * 貼ると元の表の行が別の Entity に変わり、ほかのノートからの行の参照や行ごとの
 * @リンクが外れていた。貼った側を先に振り直して、元の表を守る。
 * 切り取って貼った（移動した）ときは元が消えているので重ならず、そのまま残る。
 *
 * @param pastedBlockIds 貼り付けで増えたブロック ID（表以外が混ざっていてよい）
 * @returns 振り直した行の対応（貼った表のブロック ID → 旧 identity → 新 identity）。
 *   行に紐づく @リンクを貼った先の行へ付け直すのに使う
 */
export function remintPastedRowIdentities(
  editor: {
    document?: any[];
    updateBlock: (id: string, patch: { content: any }) => unknown;
  },
  pastedBlockIds: Iterable<string>,
): Map<string, Map<string, string>> {
  const reminted = new Map<string, Map<string, string>>();
  const pasted = new Set(pastedBlockIds);
  if (pasted.size === 0) return reminted;
  const tables: { block: any; isPasted: boolean }[] = [];
  const walk = (blocks: any[] | undefined, insidePasted: boolean) => {
    for (const block of blocks ?? []) {
      const isPasted = insidePasted || pasted.has(block?.id);
      if (block?.type === "table" && Array.isArray(block.content?.rows)) tables.push({ block, isPasted });
      if (Array.isArray(block?.children)) walk(block.children, isPasted);
    }
  };
  walk(editor.document, false);

  // 貼った表の外（元からある表）で使っている identity
  const used = new Set<string>();
  for (const { block, isPasted } of tables) {
    if (isPasted) continue;
    for (const row of block.content.rows) {
      const identity = row?.cells ? rowIdentity(row.cells[0]) : undefined;
      if (identity) used.add(identity);
    }
  }

  for (const { block, isPasted } of tables) {
    if (!isPasted) continue;
    const changes = new Map<string, string>();
    const kept = new Set<string>();
    let changed = false;
    const rows = block.content.rows.map((row: any) => {
      const identity = row?.cells ? rowIdentity(row.cells[0]) : undefined;
      if (!identity) return row;
      if (!used.has(identity)) {
        used.add(identity);
        kept.add(identity);
        return row;
      }
      let fresh = makeTableRowIdentity();
      while (used.has(fresh)) fresh = makeTableRowIdentity();
      used.add(fresh);
      changed = true;
      // 同じ表の中の重複（先の行が identity を残した）は、対応に載せない — 旧 identity の
      // リンクは残った先の行のもの
      if (!kept.has(identity) && !changes.has(identity)) changes.set(identity, fresh);
      return { ...row, cells: [withRowIdentity(row.cells[0], fresh), ...row.cells.slice(1)] };
    });
    if (!changed) continue;
    // content は rows だけ差し替えて渡す（列幅・見出しの行と列の指定を落とさない）
    editor.updateBlock(block.id, { content: { ...block.content, rows } });
    if (changes.size > 0) reminted.set(block.id, changes);
  }
  return reminted;
}
