// 外の AI の改訂案（3 者の差分）を、いまの本文に重ねるための行にする（純粋な関数）
//
// - 段落・見出し・箇条書きなどは文に重ねる。表・画像・リンクの変わる文などは、そのブロックの下の箱に変わる中身を並べる
// - 「このノートだけ」が変えた所は行にしない（取り込む相手がいない）。両方が変えた所は、どちらを残すかを選ぶ行にする
// - 1 行が取り込む項目は、足す段の子や表のセルで 2 つ以上になる（ids）

import type { PreviewBlock, PreviewRun, ReviewRow } from "../ai-assistant/edit-proposal/review/review-model";
import { diffText, type DiffPart } from "../ai-assistant/edit-proposal/review/text-diff";
import { blockKindNameKey } from "../sharing/block-kind-name";
import type { BlockChange, ProposalDiff, TableCellChange } from "../sharing/proposal-diff";
import { defaultProposalSelection, isChangeSelectable } from "../sharing/proposal-selection";
import type { CellLink } from "../table-meta/table-cells";

type T = (key: string, params?: Record<string, string>) => string;

export type RevisionRows = {
  rows: ReviewRow[];
  /** 行の id → 取り込む差分の項目 id */
  ids: ReadonlyMap<string, string[]>;
};

/** 文に重ねられる種類 */
const TEXT_TYPES = new Set([
  "paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem", "quote",
]);
/** 差分エンジンと同じく、レイアウトの器は飛ばして中身だけを見る */
const LAYOUT_TYPES = new Set(["columnList", "column"]);
const STRUCTURE = new Set(["rowAdded", "rowRemoved", "columnAdded", "columnRemoved"]);

type Flat = { block: any; parent: number | null };

/** 並び順は差分エンジン（proposal-diff）の平坦化と同じ */
function flatten(blocks: any[]): Flat[] {
  const out: Flat[] = [];
  const visit = (list: any[], parent: number | null) => {
    for (const block of list ?? []) {
      if (!block || typeof block !== "object") continue;
      let next = parent;
      if (!LAYOUT_TYPES.has(block.type)) {
        next = out.length;
        out.push({ block, parent });
      }
      if (Array.isArray(block.children)) visit(block.children, next);
    }
  };
  visit(blocks, null);
  return out;
}

type Inline = { text: string; styled: string; links: string; preview: PreviewBlock };

/** 文字とリンクだけでできた文の中身。数式・引用・画像などが混ざるときは null */
function readInline(block: any): Inline | null {
  if (!TEXT_TYPES.has(block?.type)) return null;
  const content = typeof block.content === "string" ? [{ type: "text", text: block.content }] : block.content ?? [];
  if (!Array.isArray(content)) return null;
  let text = "";
  const runs: PreviewRun[] = [];
  const links: [string, string][] = [];
  const pushText = (item: any): boolean => {
    if (item?.type !== "text" || typeof item.text !== "string") return false;
    text += item.text;
    runs.push({ text: item.text, ...(item.styles?.bold ? { bold: true } : {}), ...(item.styles?.code ? { code: true } : {}) });
    return true;
  };
  for (const item of content) {
    if (item?.type === "link") {
      const start = text.length;
      const inner = typeof item.content === "string" ? [{ type: "text", text: item.content }] : item.content ?? [];
      if (!Array.isArray(inner) || !inner.every(pushText)) return null;
      links.push([text.slice(start), String(item.href ?? "")]);
      // 行き先も見せる。文字だけでは、別のサイトへ変わっていても見分けられない
      runs.push({ text: ` (→ ${String(item.href ?? "")})` });
    } else if (!pushText(item)) return null;
  }
  return {
    text,
    styled: JSON.stringify(runs.filter((r) => r.bold || r.code)),
    links: JSON.stringify(links),
    preview: {
      type: block.type,
      ...(block.type === "heading" ? { level: Number(block.props?.level ?? 2) } : {}),
      ...(block.type === "checkListItem" ? { checked: block.props?.checked === true } : {}),
      runs,
    },
  };
}

const sameKind = (a: PreviewBlock, b: PreviewBlock) => a.type === b.type && a.level === b.level && a.checked === b.checked;

function withLinks(text: string, links?: CellLink[]): string {
  return [text, ...(links ?? []).map((l) => `(${l.text.trim() === text ? "" : `${l.text} `}→ ${l.href})`)].filter(Boolean).join(" ");
}

type Line = NonNullable<ReviewRow["note"]>["lines"][number];

function cellLine(cell: TableCellChange, t: T): Line {
  const row = !("rowLabel" in cell)
    ? ""
    : cell.rowIndex < 0
      ? t("proposal.diff.headerRow")
      : cell.rowLabel || t("proposal.diff.rowIndex", { n: String(cell.rowIndex + 1) });
  const column = "column" in cell ? cell.column || t("proposal.diff.columnIndex", { n: String(cell.columnIndex + 1) }) : "";
  const label = t(`proposal.diff.cell.${cell.kind}`, { row, column });
  if (cell.kind === "cellModified") {
    const parts = diffText(withLinks(cell.before, cell.beforeLinks), withLinks(cell.after, cell.afterLinks));
    return { label, parts: cell.imageFileOnly ? [...parts, { kind: "add", text: ` ${t("proposal.diff.otherImage")}` }] : parts };
  }
  const values = cell.cells.map((text, i) => withLinks(text, cell.cellLinks?.[i])).filter(Boolean);
  if ("headerLinks" in cell && cell.headerLinks?.length) values.unshift(withLinks(cell.column, cell.headerLinks));
  const kind = cell.kind === "rowAdded" || cell.kind === "columnAdded" ? "add" : "del";
  return { label, parts: [{ kind, text: values.join(" / ") || "—" }] };
}

/**
 * 差分から、まだ決めていない行を本文の順に作る。
 * mine・theirs は差分を作ったときの 1 ページ目のブロック。declined はやめた項目の id（表はセルごと）
 */
export function buildRevisionRows(diff: ProposalDiff, mine: any[], theirs: any[], t: T, declined: ReadonlySet<string> = new Set()): RevisionRows {
  const mineById = new Map(flatten(mine).map((f) => [f.block.id as string, f.block]));
  const flat = flatten(theirs);
  const byDefault = defaultProposalSelection(diff, { holdTableStructureOnConflict: true });
  const rows: ReviewRow[] = [];
  const ids = new Map<string, string[]>();
  const push = (row: Omit<ReviewRow, "seen" | "inOrder">, picks: string[]) => {
    if (picks.every((id) => declined.has(id))) return;
    rows.push({ ...row, seen: "", inOrder: true });
    ids.set(row.id, picks);
  };

  /** 足すブロックを見せる場所: 同じ段の前のブロックの後ろ → 次のブロックの前 → 親の後ろ → 本文の先頭 */
  const anchorOf = (index: number): { blockId: string; place?: "before" } => {
    const mineIdAt = (i: number) => {
      const id = flat[i].block.id as string;
      const mapped = diff.mineIds?.get(id) ?? id;
      return mineById.has(mapped) ? mapped : null;
    };
    const parent = flat[index]?.parent ?? null;
    for (let i = index - 1; i >= 0; i -= 1) {
      const hit = flat[i].parent === parent && mineIdAt(i);
      if (hit) return { blockId: hit };
    }
    for (let i = index + 1; i < flat.length; i += 1) {
      const hit = flat[i].parent === parent && mineIdAt(i);
      if (hit) return { blockId: hit, place: "before" };
    }
    if (parent !== null) {
      const hit = mineIdAt(parent);
      return hit ? { blockId: hit } : anchorOf(parent);
    }
    return { blockId: String(mine[0]?.id ?? ""), place: "before" };
  };

  if (diff.title && isChangeSelectable(diff.title.by)) {
    push(
      {
        id: diff.title.id,
        op: "replace",
        blockId: "",
        mode: diff.title.by === "both" ? "conflict" : "whole",
        currentText: "",
        parts: [],
        added: [],
        title: { before: diff.title.before ?? "", after: diff.title.after ?? "" },
      },
      [diff.title.id],
    );
  }

  const grouped = new Set<string>();
  const byId = new Map(diff.blocks.map((c) => [c.id, c]));
  const kindTitle = (what: string, change: BlockChange) => t(`editReview.note.${what}`, { kind: t(blockKindNameKey(change.blockType)) });

  for (const change of diff.blocks) {
    if (grouped.has(change.id)) continue;
    const conflict = change.by === "both";
    const mineId = change.mineBlockId ?? change.blockId;

    if (change.cells?.length) {
      // 表: AI だけが変えたセルを先に出し、食い違うところは、それを決めたあとに選んでもらう
      const plain = change.cells.filter((c) => byDefault.has(c.id) && !declined.has(c.id));
      const open = plain.length > 0 ? plain : change.cells.filter((c) => isChangeSelectable(c.by) && !declined.has(c.id));
      if (open.length === 0) continue;
      // 行・列の足し引きが両側にあるときは、表を丸ごと AI の案にするかどうか。無くなる手元の行も並べる
      const whole = plain.length === 0 && open.some((c) => STRUCTURE.has(c.kind));
      push(
        {
          id: change.id,
          op: "replace",
          blockId: mineId,
          mode: "note",
          currentText: "",
          parts: [],
          added: [],
          note: {
            title: kindTitle("modified", change),
            lines: (whole ? change.cells : open).map((c) => cellLine(c, t)),
            ...(plain.length === 0 ? { conflict: true } : {}),
          },
        },
        whole ? [change.id] : open.map((c) => c.id),
      );
      continue;
    }
    if (!isChangeSelectable(change.by)) continue;

    const note = (op: ReviewRow["op"], lines: Line[], at: { blockId: string; place?: "before" }, picks: string[]) =>
      push(
        {
          id: change.id,
          op,
          ...at,
          mode: "note",
          currentText: "",
          parts: [],
          added: [],
          note: { title: kindTitle(change.kind === "table" ? "modified" : change.kind, change), lines, ...(conflict ? { conflict: true } : {}) },
        },
        picks,
      );

    if (change.kind === "added") {
      // 下の段の追加は、親と一緒に 1 行にする（親だけ・子だけを取り込むことは、ここでは選ばせない）
      const family = [change, ...(change.descendantIds ?? []).flatMap((id) => byId.get(id) ?? [])].filter((c) => c.by === change.by);
      for (const c of family) grouped.add(c.id);
      const picks = family.map((c) => c.id);
      const at = anchorOf(change.theirsIndex ?? 0);
      const previews = family.map((c) => readInline(flat[c.theirsIndex ?? -1]?.block)?.preview);
      if (previews.every((p): p is PreviewBlock => !!p)) {
        push({ id: change.id, op: "insert", ...at, mode: conflict ? "conflict" : "whole", currentText: "", parts: [], added: previews }, picks);
      } else {
        note("insert", family.filter((c) => c.after).map((c) => ({ parts: [{ kind: "add", text: c.after }] })), at, picks);
      }
      continue;
    }

    const now = readInline(mineById.get(mineId));
    const at = { blockId: mineId };
    const delParts = (text: string): DiffPart[] => (text ? [{ kind: "del", text }] : []);
    if (change.kind === "removed") {
      if (now) push({ id: change.id, op: "delete", ...at, mode: conflict ? "conflict" : "inline", currentText: now.text, parts: delParts(now.text), added: [] }, [change.id]);
      else note("delete", change.before ? [{ parts: delParts(change.before) }] : [], at, [change.id]);
      continue;
    }
    if (change.kind === "moved") {
      note("replace", [{ parts: [{ kind: "same", text: change.after || change.before }] }], at, [change.id]);
      continue;
    }

    const next = readInline(flat[change.theirsIndex ?? -1]?.block);
    if (now && next && now.links === next.links && !change.moved) {
      const base = { id: change.id, op: "replace" as const, ...at, currentText: now.text };
      const parts = diffText(now.text, next.text);
      const same = sameKind(now.preview, next.preview) && now.styled === next.styled;
      if (conflict) push({ ...base, mode: "conflict", parts: [], added: [next.preview] }, [change.id]);
      else if (!same) push({ ...base, mode: "whole", parts: delParts(now.text), added: [next.preview] }, [change.id]);
      else if (parts.some((p) => p.kind !== "same")) push({ ...base, mode: "inline", parts, added: [] }, [change.id]);
      else note("replace", [{ parts: [{ kind: "same", text: t("proposal.diff.propsOnly") }] }], at, [change.id]);
      continue;
    }
    const lines: Line[] = change.propsOnly || change.before === change.after
      ? [{ parts: [{ kind: "same", text: t("proposal.diff.propsOnly") }] }]
      : [{ parts: diffText(change.before, change.after) }];
    if (change.moved) lines.push({ parts: [{ kind: "same", text: t("proposal.diff.movedNote") }] });
    note("replace", lines, at, [change.id]);
  }
  return { rows, ids };
}
