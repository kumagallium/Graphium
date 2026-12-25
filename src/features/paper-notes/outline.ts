// ノート本文の並び（紙の書き込みを「どの行のすぐ下」に入れるかの候補）を作る純関数
// 並びの番号は配列の順（1 から）。0 は本文の先頭を表す（並びには出さない）

import { collectAllSteps } from "../../blocks/step/view";
import { ownGet, ownHas } from "../../lib/own-table";

export type PaperPlaceLine =
  // lockedCols: 紙から値を入れない列（1 から。列の保護・計算が書き込む列）
  | { kind: "block"; step: number | null; text: string; blockId: string; blockType?: string; table?: string[][]; lockedCols?: number[] }
  | { kind: "stepStart"; step: number; text: string; blockId: string }
  // inContainer: この step が、step でないブロック（トグルなど）の中にある
  | { kind: "stepEnd"; step: number; blockId: string; inContainer?: true };

/** サーバーへ送る並び（blockId を外した形。サーバーの PaperOutlineLine と同じ） */
export type ServerOutlineLine =
  | { kind: "block"; step: number | null; text: string; table?: string[][] }
  | { kind: "stepStart"; step: number; text: string }
  | { kind: "stepEnd"; step: number };

/** サーバーの MAX_PAPER_OUTLINE_LINES と同じ */
export const MAX_OUTLINE_LINES = 600;
export const MAX_OUTLINE_TEXT_CHARS = 120;
/** 表 1 つの行・列・セルの文字の上限（サーバーの MAX_PAPER_TABLE_* と同じ） */
export const MAX_TABLE_ROWS = 60;
export const MAX_TABLE_COLS = 12;
export const MAX_TABLE_CELL_CHARS = 40;
/** 並びの文字の合計の上限（サーバーの MAX_PAPER_OUTLINE_TOTAL_CHARS と同じ）。超えたら並びを送らない */
export const MAX_OUTLINE_TOTAL_CHARS = 20000;

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** inline content の文字を連結する。リンクは中の文字、メンションなどは表示名があればそれ */
function contentText(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => {
      if (!c || typeof c !== "object") return "";
      if (c.type === "text") return typeof c.text === "string" ? c.text : "";
      if (Array.isArray(c.content)) return contentText(c.content);
      const p = c.props;
      const label = p?.title ?? p?.label ?? p?.name ?? p?.display;
      return typeof label === "string" ? label : "";
    })
    .join("");
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** 表は見出し行（1 行目）のセルの文字を「 | 」でつなぐ（どの表かを AI と利用者が見分けられるように） */
function tableText(content: any): string {
  const first = Array.isArray(content?.rows) ? content.rows[0] : null;
  const cells: any[] = Array.isArray(first?.cells) ? first.cells : [];
  return cells
    .map((c: any) => oneLine(contentText(Array.isArray(c) ? c : c?.content)))
    .filter((x: string) => x)
    .join(" | ");
}

/**
 * 表の中身（行 × 列の文字。1 行目は見出し）。セルは tableCell 形式と旧 inline 配列形式の両方がありうる。
 * 行が 0・60 行超・列が 0 または 12 列超の行があるときは undefined（その表は「表のすぐ下」だけ）。
 * 結合セルがある表・行ごとに列の数が違う表も undefined（見た目の列と配列の添字がずれて、別のセルに入るのを防ぐ）
 */
export function tableCells(content: any): string[][] | undefined {
  const rows: any[] = Array.isArray(content?.rows) ? content.rows : [];
  if (rows.length === 0 || rows.length > MAX_TABLE_ROWS) return undefined;
  const out: string[][] = [];
  for (const row of rows) {
    const cells: any[] = Array.isArray(row?.cells) ? row.cells : [];
    if (cells.length === 0 || cells.length > MAX_TABLE_COLS) return undefined;
    if (out.length > 0 && cells.length !== out[0].length) return undefined;
    if (cells.some((c: any) => !Array.isArray(c) && ((c?.props?.colspan ?? 1) > 1 || (c?.props?.rowspan ?? 1) > 1))) return undefined;
    out.push(
      cells.map((c: any) =>
        cut(oneLine(contentText(Array.isArray(c) ? c : c?.content)), MAX_TABLE_CELL_CHARS).trim(),
      ),
    );
  }
  return out;
}

/** その行の表の [行, 列]（1 から）に、紙から値を入れてよいか: 見出しの行でなく、空で、入れない列でないこと */
export function isFillableCell(line: PaperPlaceLine | null | undefined, row: number, col: number): boolean {
  if (!line || line.kind !== "block" || !line.table) return false;
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 2 || row > line.table.length) return false;
  if (col < 1 || col > line.table[row - 1].length) return false;
  return line.table[row - 1][col - 1] === "" && !(line.lockedCols ?? []).includes(col);
}

/** 並び 1 行の文字数（サーバーの合計字数と同じ数え方。表のセルの文字も数える） */
function lineChars(l: { kind: string; text?: string; table?: string[][] }): number {
  if (l.kind === "stepEnd") return 0;
  const tableChars = l.table ? l.table.reduce((s, row) => s + row.reduce((x, c) => x + c.length, 0), 0) : 0;
  return (l.text?.length ?? 0) + tableChars;
}

/**
 * editor.document（トップレベルのブロック配列）から並びを作る。
 * - step の番号・順・題は collectAllSteps と同じ（入れ子の step も、step 以外の中にある step も数える）
 * - step ブロックは stepStart → 直下の子 → stepEnd。直下の子が step なら、その場所に入れ子で並べる
 * - step でないブロックは、トップレベルと step の直下だけ block にする。その孫以下は、中に step があるときだけ step を拾う
 * - id の無い step は collectAllSteps が数えないので、ここでも step として扱わず block にする
 */
export function buildPaperOutline(
  doc: any[],
  opts?: {
    /** 表のブロック id → 紙から値を入れない列の名前（列の保護・計算が書き込む列）。無ければ undefined */
    lockedColumnNames?: (blockId: string) => Set<string> | undefined;
  },
): PaperPlaceLine[] {
  // collectAllSteps と同じ順（文書順）でたどるので、番号は出会った順に振る。
  // id で引くと、同じ id の step が 2 つあるときに番号が重なる
  const all = collectAllSteps(doc ?? []);
  let seen = 0;

  const blockLine = (b: any, step: number | null): PaperPlaceLine => {
    const raw = b.type === "table" ? tableText(b.content) : contentText(b.content);
    const text = cut(oneLine(raw), MAX_OUTLINE_TEXT_CHARS);
    const table = b.type === "table" ? tableCells(b.content) : undefined;
    const names = table && b.id ? opts?.lockedColumnNames?.(String(b.id)) : undefined;
    const lockedCols = table && names && names.size > 0 ? table[0].flatMap((h, i) => (names.has(h.trim()) ? [i + 1] : [])) : [];
    return {
      kind: "block",
      step,
      text,
      blockId: String(b.id ?? ""),
      ...(text ? {} : { blockType: String(b.type ?? "") }),
      ...(table ? { table } : {}),
      ...(lockedCols.length > 0 ? { lockedCols } : {}),
    };
  };

  const out: PaperPlaceLine[] = [];
  const walk = (list: any[], ctx: number | null, emitBlocks: boolean) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      const children: any[] = Array.isArray(b.children) ? b.children : [];
      if (b.type === "step" && b.id) {
        seen += 1;
        const n = seen;
        out.push({ kind: "stepStart", step: n, text: cut(all[n - 1]?.title ?? "", MAX_OUTLINE_TEXT_CHARS), blockId: b.id });
        walk(children, n, true);
        out.push({ kind: "stepEnd", step: n, blockId: b.id, ...(emitBlocks ? {} : { inContainer: true as const }) });
        continue;
      }
      if (emitBlocks) out.push(blockLine(b, ctx));
      // step でないブロックの中は、step だけを拾う（collectAllSteps と数を合わせる）
      if (children.length > 0) walk(children, ctx, false);
    }
  };
  walk(doc ?? [], null, true);
  return out;
}

/**
 * サーバーへ送れる形にする。送れないとき（null）は、並びなしでステップだけで読む。
 * - 600 行を超える・空
 * - step の数が steps と合わない（サーバーは番号が 1 から順で全部あることを求める。ふつうは起きない）
 */
export function toServerOutline(outline: PaperPlaceLine[], stepCount: number): ServerOutlineLine[] | null {
  if (outline.length === 0 || outline.length > MAX_OUTLINE_LINES) return null;
  if (outline.filter((l) => l.kind === "stepStart").length !== stepCount) return null;
  // 文字の合計が上限を超えるときは、まず表の中身を外す（場所は決められる。セルは決めない）。
  // それでも超える長いノートでは並びを送らない（モデルの入力の上限と費用を守る）
  let withTables = true;
  if (outline.reduce((sum, l) => sum + lineChars(l), 0) > MAX_OUTLINE_TOTAL_CHARS) {
    withTables = false;
    if (outline.reduce((sum, l) => sum + lineChars({ kind: l.kind, text: l.kind === "stepEnd" ? "" : l.text }), 0) > MAX_OUTLINE_TOTAL_CHARS) return null;
  }
  return outline.map((l) =>
    l.kind === "stepStart"
      ? { kind: "stepStart", step: l.step, text: l.text }
      : l.kind === "stepEnd"
        ? { kind: "stepEnd", step: l.step }
        : { kind: "block", step: l.step, text: l.text, ...(l.table && withTables ? { table: l.table } : {}) },
  );
}

/**
 * step 番号のステップの「最後の行」の番号（そのすぐ下が、ステップの直下の末尾になる行）。無ければ null。
 * - 直下の子が無ければ見出しの行
 * - 最後の直下の子が入れ子の step なら、その step の終わりの行
 * - トグルなどの中にある step の終わりは数えない（そこに入れるとトグルの中に入るため。トグルの行を使う）
 */
export function lastLineOfStep(outline: PaperPlaceLine[], step: number): number | null {
  const start = outline.findIndex((l) => l.kind === "stepStart" && l.step === step);
  if (start < 0) return null;
  let last = start + 1;
  let depth = 0;
  for (let i = start + 1; i < outline.length; i++) {
    const l = outline[i];
    if (l.kind === "stepStart") depth += 1;
    else if (l.kind === "stepEnd") {
      if (depth === 0) return last;
      depth -= 1;
      if (depth === 0 && !l.inContainer) last = i + 1;
    } else if (depth === 0) last = i + 1;
  }
  return null;
}

type Translate = (key: string, params?: Record<string, string>) => string;

/** {名前} を 1 回の置換で埋める。利用者の文字に {text} などが入っていても、あとから置換されない */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (ownHas(vars, k) ? ownGet(vars, k)! : m));
}

/** 行の名前（その行の左端のセルの文字。空なら「{n} 行目」）。row は 1 から */
export function cellRowName(table: string[][], row: number, t: Translate): string {
  return table[row - 1]?.[0] || fillTemplate(t("paperNotes.cellRowN"), { n: String(row) });
}

/** 列の名前（見出しの行のその列の文字。空なら「{n} 列目」）。col は 1 から */
export function cellColName(table: string[][], col: number, t: Translate): string {
  return table[0]?.[col - 1] || fillTemplate(t("paperNotes.cellColN"), { n: String(col) });
}

/** 行と列の名前を頭に添えた文（セルに入れられないときに、表のすぐ下の段落へ入れる文） */
export function withCellPrefix(table: string[][], row: number, col: number, text: string, t: Translate): string {
  return fillTemplate(t("paperNotes.cellPrefix"), {
    row: cellRowName(table, row, t),
    col: cellColName(table, col, t),
    text,
  });
}
