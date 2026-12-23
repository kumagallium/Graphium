// ステップの「欄」（使ったもの・条件・できたもの）の中身を、文書から組み立てる純粋関数。
//
// 仕様: docs/internal/step-fields-design-2026-12.md
// 正本はステップ内のラベル付きの表と本文の印で、ここは読むだけ（文書は変えない）。

import { parseAttributeBinding, PARENT_ACTIVITY_MARKER } from "../../features/inline-label/attribute-binding";
import { normalizeLabel } from "../../features/context-label/labels";
import { STYLE_TO_LABEL, type InlineLabel } from "../../features/inline-label/style-label-map";
import { splitAttrLabel } from "../../features/network-graph/activity-graph-adapter";
import { isTableMetaEmpty } from "../../features/table-meta/types";
import type { TableMeta } from "../../lib/document-types";
import { TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";
import { findLabeledTableInStep } from "./step-io";

export type EntityKind = "material" | "tool" | "output";

/** 本文の印（material 等に付いた値、または条件） */
export type MarkRef = {
  entityId: string;
  /** 印の文字そのもの（"温度: 900 ℃" や "12.0 g"） */
  text: string;
  readonly?: boolean;
};

export type EntityRow = {
  key: string;
  kind: EntityKind;
  name: string;
  /** 右端に出す値（表の 2 列目。量など）。表の行でなければ空 */
  value: string;
  /** 名前の下の小さい行に出す項目（3 列目以降と、右端に置かない道具の 2 列目） */
  extras: { colIndex: number; name: string; value: string }[];
  /** 右端の値を欄で足せるか */
  amountSlot: boolean;
  /** 項目を足せるか（その種類の表が欄で扱えない形なら false） */
  canParam: boolean;
  /** 項目名の候補（その種類の表に既にある列） */
  paramOptions: string[];
  /** その種類の表の、名前を除いた列数 */
  paramCount: number;
  /** 表の行（あれば、名前と値はここへ書く） */
  table?: { tableId: string; rowIndex: number; colCount: number };
  /** 同じ種類・名前の本文の印（表の行と 1 行にまとめたもの、または印だけの行） */
  markIds: string[];
  /** この物に付いた値の印 */
  attrs: MarkRef[];
  /** 段落全体・画像に付けたラベル由来。欄は出すだけ */
  readonly?: boolean;
};

export type CondRow = {
  key: string;
  name: string;
  value: string;
  table?: { tableId: string; colIndex: number };
  mark?: MarkRef;
  /** 表の列とまとめた本文の印（同じ項目・同じ値） */
  markIds?: string[];
  /** 段落全体・画像に付けたラベル由来。欄は出すだけ */
  readonly?: boolean;
};

export type StepFields = {
  used: EntityRow[];
  conditions: CondRow[];
  /** 段階のある条件（あるときは conditions に表の分は入らない） */
  stages: Stages | null;
  /** 「+ 段階」を足せる条件の表 */
  stageTableId: string | null;
  made: EntityRow[];
  /** 欄の見出しの右に出す列名（量 (g) など） */
  usedUnits: string[];
  madeUnits: string[];
  /** 見出しの右の列名を持つ表（列名を直すとき用） */
  usedUnitTables: string[];
  madeUnitTables: string[];
  /** 欄に出したので本文では隠してよい表 */
  hiddenTableIds: string[];
  /** 欄に出せず本文に残っている表（欄ごと） */
  below: { used: string[]; conditions: string[]; made: string[] };
  /** 文章の行が 1 つも無い（子が表だけか、子が無い） */
  noLine: boolean;
  /** 「+」を出せるか（その種類の表が欄で扱えない形なら false） */
  canAdd: { used: boolean; conditions: boolean; made: boolean };
};

export type StepFieldsInput = {
  doc: any[];
  labels: Map<string, string> | undefined;
  stepId: string;
  /** 画像などのメディアに付けたラベル（blockId → ラベル） */
  mediaLabels?: Map<string, { label: string; entityId: string }>;
  /** 表の注釈（列の属性・表題など）。あれば表のまま残す */
  metas?: Map<string, TableMeta>;
  /** 計算ブロックが書き込む表。欄で直すと上書き・保護と衝突するので表のまま残す */
  calcTableIds?: Set<string>;
};

export function findBlock(blocks: any[], id: string): any | null {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.id === id) return b;
    const hit = findBlock(b.children ?? [], id);
    if (hit) return hit;
  }
  return null;
}

/** トップレベル（他のステップの中でない）ステップの番号。入れ子なら null */
export function stepNumber(doc: any[], stepId: string): number | null {
  let count = 0;
  let found: number | null = null;
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (found !== null || !b) return;
      if (b.type === "step") {
        count += 1;
        if (b.id === stepId) found = count;
        continue;
      }
      walk(b.children ?? []);
    }
  };
  walk(doc);
  return found;
}

const PLAIN_STYLE_KEYS = new Set(["textColor", "backgroundColor", TABLE_ROW_IDENTITY_STYLE]);

function cellContent(cell: any): any[] | null {
  if (Array.isArray(cell)) return cell;
  if (cell?.type === "tableCell") return cell.content ?? [];
  return null;
}

/** 素の文字だけのセルか（画像・リンク・数式・装飾・メンションが無い） */
function isPlainCell(cell: any): boolean {
  if (typeof cell === "string") return true;
  if ((cell?.props?.colspan ?? 1) > 1 || (cell?.props?.rowspan ?? 1) > 1) return false;
  const content = cellContent(cell);
  if (!content) return false;
  return content.every((c: any) => {
    if (c?.type !== "text") return false;
    const styles = c.styles ?? {};
    if (Object.keys(styles).some((k) => !PLAIN_STYLE_KEYS.has(k))) return false;
    // 青・赤の文字は @メンション / 他ノート参照の表現
    if (styles.textColor === "blue" || styles.textColor === "red") return false;
    return true;
  });
}

function cellText(cell: any): string {
  return (cellContent(cell) ?? [])
    .map((c: any) => (c?.type === "text" ? c.text : ""))
    .join("")
    .trim();
}

type ParsedTable = { id: string; headers: string[]; rows: string[][] };

/** 欄で扱う表の、名前を除いた列数の上限。超える表は表のまま残す */
export const MAX_PARAM_COLUMNS = 5;

/** 段階のある条件を欄の小さな表にできる上限（超える表は本文に表のまま残す） */
export const MAX_STAGE_COLUMNS = 3;
export const MAX_STAGES = 8;

export type Stages = { tableId: string; headers: string[]; rows: string[][]; markIds: string[] };

/**
 * 欄で扱える表なら中身を返し、そうでなければ null（表のまま残す）。
 * "none" はその種類の表が無い状態
 */
function readFieldTable(
  input: StepFieldsInput,
  label: EntityKind | "attribute",
): ParsedTable | null | "none" {
  const id = findLabeledTableInStep(input.doc, input.labels, input.stepId, label);
  if (!id) return "none";
  const block = findBlock(input.doc, id);
  const rows: any[] = block?.content?.rows ?? [];
  if (rows.length < 2) return null;
  const meta = input.metas?.get(id);
  if (meta && !isTableMetaEmpty(meta)) return null;
  if (input.calcTableIds?.has(id)) return null;
  if (!rows.every((r) => (r.cells ?? []).every(isPlainCell))) return null;
  const headers = (rows[0].cells ?? []).map(cellText);
  if (label === "attribute") {
    // 段階（データ行が 2 行以上）は、小さな表に収まる大きさだけ
    if (rows.length > 2 && (headers.length > MAX_STAGE_COLUMNS || rows.length - 1 > MAX_STAGES)) return null;
  } else if (headers.length < 1 || headers.length > MAX_PARAM_COLUMNS + 1) return null;
  return { id, headers, rows: rows.slice(1).map((r) => (r.cells ?? []).map(cellText)) };
}

type ProseMark = {
  entityId: string;
  label: InlineLabel;
  text: string;
  blockId: string;
  parent: string | null;
  start: number;
  end: number;
};

type ProseBlock = { id: string; ancestors: string[]; marks: ProseMark[] };

/** ステップ配下の本文の印を、ブロックごとに集める（入れ子のステップは含めない） */
function collectProse(step: any): ProseBlock[] {
  const out: ProseBlock[] = [];
  const walk = (list: any[], ancestors: string[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object" || b.type === "step") continue;
      if (Array.isArray(b.content)) {
        const marks = new Map<string, ProseMark>();
        let offset = 0;
        const visit = (content: any[]) => {
          for (const c of content ?? []) {
            if (c?.type === "link") {
              visit(c.content);
              continue;
            }
            const length = typeof c?.text === "string" ? c.text.length : 0;
            for (const [styleKey, label] of Object.entries(STYLE_TO_LABEL)) {
              const raw = c?.styles?.[styleKey];
              if (typeof raw !== "string" || !raw) continue;
              const binding =
                label === "attribute"
                  ? parseAttributeBinding(raw)
                  : { entityId: raw, parentEntityId: null };
              const key = `${label}:${binding.entityId}`;
              const prev = marks.get(key);
              if (prev) {
                prev.text += c.text;
                prev.end = offset + length;
              } else {
                marks.set(key, {
                  entityId: binding.entityId,
                  label,
                  text: c.text,
                  blockId: b.id,
                  parent: binding.parentEntityId,
                  start: offset,
                  end: offset + length,
                });
              }
            }
            offset += length;
          }
        };
        visit(b.content);
        if (marks.size > 0) out.push({ id: b.id, ancestors, marks: [...marks.values()] });
      }
      walk(b.children ?? [], [...ancestors, b.id]);
    }
  };
  walk(step.children ?? [], []);
  return out;
}

/** 文書全体に、この entityId の物の印があるか（明示の親が他の場所にある場合の判定） */
function hasEntityMark(blocks: any[], entityId: string): boolean {
  const inContent = (content: any[]): boolean =>
    content.some((c: any) =>
      c?.type === "link"
        ? inContent(c.content ?? [])
        : ["inlineMaterial", "inlineTool", "inlineOutput"].some((k) => c?.styles?.[k] === entityId),
    );
  return (blocks ?? []).some(
    (b) =>
      (Array.isArray(b?.content) && inContent(b.content)) || hasEntityMark(b?.children ?? [], entityId),
  );
}

function distance(a: ProseMark, b: ProseMark): number {
  const overlap = !(a.end <= b.start || b.end <= a.start);
  return overlap ? 0 : Math.min(Math.abs(a.start - b.end), Math.abs(b.start - a.end));
}

export function computeStepFields(input: StepFieldsInput): StepFields {
  const result: StepFields = {
    used: [],
    conditions: [],
    stages: null,
    stageTableId: null,
    made: [],
    usedUnits: [],
    madeUnits: [],
    usedUnitTables: [],
    madeUnitTables: [],
    hiddenTableIds: [],
    below: { used: [], conditions: [], made: [] },
    noLine: false,
    canAdd: { used: true, conditions: true, made: true },
  };
  const step = findBlock(input.doc, input.stepId);
  if (!step) return result;
  result.noLine = (step.children ?? []).every((c: any) => c?.type === "table");

  // ── 表 ──
  const tables = {
    material: readFieldTable(input, "material"),
    tool: readFieldTable(input, "tool"),
    output: readFieldTable(input, "output"),
  };
  const options = (kind: EntityKind): string[] => {
    const table = tables[kind];
    return table && table !== "none" ? table.headers.slice(1).filter(Boolean) : [];
  };
  const paramCount = (kind: EntityKind): number => {
    const table = tables[kind];
    return table && table !== "none" ? table.headers.length - 1 : 0;
  };
  for (const kind of ["material", "tool", "output"] as const) {
    const table = tables[kind];
    if (table === "none") continue;
    const made = kind === "output";
    if (!table) {
      // 「+」は material / output の表へ書くので、その表が欄で扱えないときは出さない
      if (kind === "material") result.canAdd.used = false;
      if (made) result.canAdd.made = false;
      continue;
    }
    // 道具の 2 列目は、材料と列名が違うなら右端に置かない（「量 (g)」の下に型番が並ばないように）
    const material = tables.material;
    const atRight =
      kind !== "tool" || (material !== "none" && !!material && material.headers[1] === table.headers[1]);
    const target = made ? result.made : result.used;
    let shown = 0;
    table.rows.forEach((row, rowIndex) => {
      if (!row.some(Boolean)) return;
      shown += 1;
      const extras = table.headers
        .map((name, colIndex) => ({ colIndex, name, value: row[colIndex] ?? "" }))
        .filter((e) => e.colIndex >= (atRight ? 2 : 1) && e.value);
      target.push({
        key: `${table.id}:${rowIndex}`,
        kind,
        name: row[0] ?? "",
        value: atRight ? (row[1] ?? "") : "",
        extras,
        amountSlot: kind !== "tool",
        canParam: true,
        paramOptions: options(kind),
        paramCount: paramCount(kind),
        table: { tableId: table.id, rowIndex, colCount: table.headers.length },
        markIds: [],
        attrs: [],
      });
    });
    if (shown === 0) continue;
    result.hiddenTableIds.push(table.id);
    const unit = atRight ? table.headers[1] : undefined;
    const units = made ? result.madeUnits : result.usedUnits;
    if (unit && !units.includes(unit)) units.push(unit);
    if (unit) (made ? result.madeUnitTables : result.usedUnitTables).push(table.id);
  }

  const params = readFieldTable(input, "attribute");
  if (params === null) result.canAdd.conditions = false;
  else if (params !== "none" && params.rows.length > 1) {
    if (params.rows.some((r) => r.some(Boolean))) {
      result.stages = { tableId: params.id, headers: params.headers, rows: params.rows, markIds: [] };
      result.stageTableId = params.rows.length < MAX_STAGES ? params.id : null;
      result.hiddenTableIds.push(params.id);
    }
  } else if (params !== "none") {
    const row = params.rows[0] ?? [];
    let shown = 0;
    params.headers.forEach((name, colIndex) => {
      const value = row[colIndex] ?? "";
      if (!name && !value) return;
      shown += 1;
      result.conditions.push({
        key: `${params.id}:${colIndex}`,
        name,
        value,
        table: { tableId: params.id, colIndex },
      });
    });
    if (shown > 0) {
      result.hiddenTableIds.push(params.id);
      if (params.headers.length <= MAX_STAGE_COLUMNS) result.stageTableId = params.id;
    }
  }

  // ── 本文の印 ──
  const prose = collectProse(step);
  /** entityId → 欄の行（値の印の行き先を引く） */
  const rowOfEntity = new Map<string, EntityRow>();
  for (const block of prose) {
    for (const mark of block.marks) {
      if (mark.label === "attribute" || rowOfEntity.has(mark.entityId)) continue;
      const name = mark.text.trim();
      if (!name) continue;
      const target = mark.label === "output" ? result.made : result.used;
      let row = target.find((r) => r.kind === mark.label && r.name.trim() === name);
      if (!row) {
        row = {
          key: `mark:${mark.label}:${mark.entityId}`,
          kind: mark.label,
          name,
          value: "",
          extras: [],
          amountSlot: false,
          canParam: tables[mark.label] !== null,
          paramOptions: options(mark.label),
          paramCount: paramCount(mark.label),
          markIds: [],
          attrs: [],
        };
        target.push(row);
      }
      row.markIds.push(mark.entityId);
      rowOfEntity.set(mark.entityId, row);
    }
  }

  // 値の印の行き先: 明示の親 → 同じブロックの最寄りの物 → 親ブロックの物 → 条件
  const seenAttrs = new Set<string>();
  for (const block of prose) {
    for (const mark of block.marks) {
      if (mark.label !== "attribute" || seenAttrs.has(mark.entityId)) continue;
      seenAttrs.add(mark.entityId);
      const text = mark.text.trim();
      if (!text) continue;
      const entities = block.marks.filter((m) => m.label !== "attribute");
      let owner: EntityRow | undefined;
      let toCondition = mark.parent === PARENT_ACTIVITY_MARKER;
      if (!toCondition && mark.parent) {
        owner = rowOfEntity.get(mark.parent);
        // 親がこのステップの外にある物なら、その物の値なのでここには出さない
        if (!owner && hasEntityMark(input.doc, mark.parent)) continue;
      }
      if (!toCondition && !owner) {
        const nearest = [...entities].sort((a, b) => distance(mark, a) - distance(mark, b))[0];
        if (nearest) owner = rowOfEntity.get(nearest.entityId);
        else {
          for (let i = block.ancestors.length - 1; i >= 0 && !owner; i--) {
            const parent = prose.find((p) => p.id === block.ancestors[i]);
            const first = parent?.marks.find((m) => m.label !== "attribute");
            if (first) owner = rowOfEntity.get(first.entityId);
          }
        }
      }
      const ref: MarkRef = { entityId: mark.entityId, text };
      if (owner && !toCondition) {
        owner.attrs.push(ref);
        continue;
      }
      const { key, value } = splitAttrLabel(text);
      // 段階の表に同じ項目・同じ値があれば重ねない
      const stageCol = key ? (result.stages?.headers.indexOf(key) ?? -1) : -1;
      if (stageCol >= 0 && result.stages!.rows.some((r) => r[stageCol] === value)) {
        result.stages!.markIds.push(mark.entityId);
        continue;
      }
      const same = key
        ? result.conditions.find((c) => c.table && c.name.trim() === key && (!c.value || c.value === value))
        : undefined;
      if (same) {
        (same.markIds ??= []).push(mark.entityId);
        continue;
      }
      result.conditions.push({
        key: `mark:attribute:${mark.entityId}`,
        name: key ?? "",
        value,
        mark: ref,
      });
    }
  }
  addBlockLabels(input, step, result);
  collectBelowTables(input, step, result);
  return result;
}

const MEDIA_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

function blockText(block: any): string {
  if (MEDIA_TYPES.has(block.type) && block.props?.url) {
    const url: string = block.props.url;
    return block.props.name || decodeURIComponent(url.split("/").pop()?.split("?")[0] ?? "") || block.id.slice(0, 8);
  }
  const read = (content: any[]): string =>
    content.map((c: any) => (c?.type === "link" ? read(c.content ?? []) : (c?.text ?? ""))).join("");
  return Array.isArray(block.content) ? read(block.content).trim() : "";
}

/**
 * 段落全体・画像に付けたラベルを欄に足す（出すだけ）。扱いは generator に合わせる:
 * 物はその本文（メディアはファイル名）が名前。値は、親に物のブロックがあればその物に、
 * 無ければ条件に出す
 */
function addBlockLabels(input: StepFieldsInput, step: any, result: StepFields): void {
  const walk = (list: any[], owner: EntityRow | null) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object" || b.type === "step") continue;
      let inner = owner;
      const raw =
        b.type === "table"
          ? undefined
          : (input.labels?.get(b.id) ??
            (MEDIA_TYPES.has(b.type) ? input.mediaLabels?.get(b.id)?.label : undefined));
      const label = raw ? normalizeLabel(raw) : null;
      const text = label ? blockText(b) : "";
      if (text && (label === "material" || label === "tool" || label === "output")) {
        const target = label === "output" ? result.made : result.used;
        let row = target.find((r) => r.kind === label && r.name.trim() === text);
        if (!row) {
          row = {
            key: `block:${b.id}`,
            kind: label,
            name: text,
            value: "",
            extras: [],
            amountSlot: false,
            canParam: false,
            paramOptions: [],
            paramCount: 0,
            markIds: [],
            attrs: [],
            readonly: true,
          };
          target.push(row);
        }
        inner = row;
      } else if (text && label === "attribute") {
        if (owner) owner.attrs.push({ entityId: `block:${b.id}`, text, readonly: true });
        else {
          const { key, value } = splitAttrLabel(text);
          result.conditions.push({ key: `block:${b.id}`, name: key ?? "", value, readonly: true });
        }
      }
      walk(b.children ?? [], inner);
    }
  };
  walk(step.children ?? [], null);
}

/** 欄に出せず本文に残る表を、どの欄のものかに分ける */
function collectBelowTables(input: StepFieldsInput, step: any, result: StepFields): void {
  const hidden = new Set(result.hiddenTableIds);
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object" || b.type === "step") continue;
      const raw = b.type === "table" && !hidden.has(b.id) ? input.labels?.get(b.id) : undefined;
      const label = raw ? normalizeLabel(raw) : null;
      if (label === "material" || label === "tool") result.below.used.push(b.id);
      else if (label === "attribute") result.below.conditions.push(b.id);
      else if (label === "output") result.below.made.push(b.id);
      walk(b.children ?? []);
    }
  };
  walk(step.children ?? []);
}

/** 印の "項目: 値" を、区切り（: / ：と空白）を保ったまま組み直す */
export function joinAttrText(original: string, name: string, value: string): string {
  const sep = original.match(/[:：]\s*/)?.[0] ?? ": ";
  return name.trim() ? `${name.trim()}${sep}${value.trim()}` : value.trim();
}
