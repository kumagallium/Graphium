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
import { mediaBlockName, mediaBlockUrl } from "../../lib/media-block-name";
import { TABLE_ROW_IDENTITY_STYLE, tableRowIdentityOfCell } from "../../lib/table-row-identity";
import { findLabeledTableInStep } from "./step-table";
import { normalizeNfkc } from "../../lib/normalize-text";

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
  /** 名前の下に「項目名 値」で出す項目（表の 2 列目以降） */
  extras: { colIndex: number; name: string; value: string }[];
  /** 項目を足せるか（その種類の表が欄で扱えない形なら false） */
  canParam: boolean;
  /** 項目名の候補（その種類の表に既にある列） */
  paramOptions: string[];
  /** その種類の表の、名前を除いた列数 */
  paramCount: number;
  /** 表の行（あれば、名前と値はここへ書く） */
  table?: { tableId: string; rowIndex: number };
  /** 同じ種類・名前の本文の印（表の行と 1 行にまとめたもの、または印だけの行） */
  markIds: string[];
  /** この物に付いた値の印 */
  attrs: MarkRef[];
  /** 段落全体・画像に付けたラベル由来。欄は出すだけ */
  readonly?: boolean;
  /**
   * 他のノートのステップから受け取った物。名前は元に従うので欄では直さない。
   * broken は元が見つからない（リンク切れ）
   */
  received?: ReceivedRow;
};

export type ReceivedRow = { rowIdentity: string; broken: boolean };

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
  /** 欄に出したので本文では隠してよい表 */
  hiddenTableIds: string[];
  /** 欄に出せず本文に残っている表（欄ごと） */
  below: { used: string[]; conditions: string[]; made: string[] };
  /** 文章の行が 1 つも無い（子が表だけか、子が無い） */
  noLine: boolean;
  /** 「+」を出せるか（その種類の表が欄で扱えない形なら false） */
  canAdd: { material: boolean; tool: boolean; conditions: boolean; made: boolean };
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
  /**
   * 他のノートから受け取った行（表の行 ID）。名前が青・赤（リンクの表現）でも欄に出す。
   * 渡さなければ、今までどおり表のまま残す
   */
  receivedRows?: ReadonlySet<string>;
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
  if (cell?.type === "tableCell") return Array.isArray(cell.content) ? cell.content : [];
  return null;
}

/** ほかの行・列とつないだセルか。関所を通らない本文も来るので、文字にできない値は数と比べない */
function isMergedCell(cell: any): boolean {
  return [cell?.props?.colspan, cell?.props?.rowspan].some((v) => typeof v !== "object" && v > 1);
}

/** 素の文字だけのセルか（画像・リンク・数式・装飾・メンションが無い） */
function isPlainCell(cell: any): boolean {
  if (typeof cell === "string") return true;
  if (isMergedCell(cell)) return false;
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

/**
 * 他のノートから受け取った行の、名前のセルか。行 ID が受け取りの一覧にあり、
 * 中身が文字だけ（色はリンクの青か、リンク切れの赤）のときだけ認める
 */
function receivedCell(cell: any, received: ReadonlySet<string> | undefined): ReceivedRow | null {
  if (!received?.size) return null;
  const rowIdentity = tableRowIdentityOfCell(cell);
  if (!rowIdentity || !received.has(rowIdentity)) return null;
  if (isMergedCell(cell)) return null;
  const content = cellContent(cell);
  if (!content?.length) return null;
  let broken = false;
  for (const c of content) {
    if (c?.type !== "text") return null;
    const styles = c.styles ?? {};
    if (Object.keys(styles).some((k) => !PLAIN_STYLE_KEYS.has(k))) return null;
    if (styles.textColor === "red") broken = true;
  }
  return { rowIdentity, broken };
}

function cellText(cell: any): string {
  return (cellContent(cell) ?? [])
    .map((c: any) => (c?.type === "text" && typeof c.text === "string" ? c.text : ""))
    .join("")
    .trim();
}

type ParsedTable = {
  id: string;
  headers: string[];
  rows: string[][];
  /** rows と同じ並び。他のノートから受け取った行だけ入る */
  received: (ReceivedRow | null)[];
};

/** 欄で扱う表の、名前を除いた列数の上限。超える表は表のまま残す */
export const MAX_PARAM_COLUMNS = 5;

/** 段階のある条件を欄の小さな表にできる上限（超える表は本文に表のまま残す） */
export const MAX_STAGE_COLUMNS = 3;
export const MAX_STAGES = 8;

export type Stages = { tableId: string; headers: string[]; rows: string[][]; markIds: string[] };

/**
 * 段階の表に、表示だけの番号（1, 2, 3）を添えるか。利用者が自分で番号の列を
 * 作っているとき（1 列目の見出しがそれらしい語か、値が 1 からの連番）は二重になるので足さない
 */
export function needsStageNumbers(stages: Stages): boolean {
  const norm = (v: string | undefined) => normalizeNfkc(v ?? "").trim().toLowerCase();
  if (["段階", "stage", "단계", "no", "no.", "#"].includes(norm(stages.headers[0]))) return false;
  return !stages.rows.every((row, i) => norm(row[0]) === String(i + 1));
}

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
  const rows: any[] = Array.isArray(block?.content?.rows) ? block.content.rows : [];
  if (rows.length < 2) return null;
  // 表に字下げで付けたメモや図は、表を隠すと一緒に見えなくなる
  if (block.children?.length > 0) return null;
  const meta = input.metas?.get(id);
  if (meta && !isTableMetaEmpty(meta)) return null;
  if (input.calcTableIds?.has(id)) return null;
  // 受け取った行の名前（1 列目）だけは、リンクの色でも欄に出す。条件の表には無い
  const received = rows.map((r, rowIndex) =>
    rowIndex > 0 && label !== "attribute" ? receivedCell(r?.cells?.[0], input.receivedRows) : null,
  );
  const plain = rows.every(
    (r, rowIndex) =>
      Array.isArray(r?.cells) &&
      r.cells.every((cell: any, colIndex: number) => (colIndex === 0 && !!received[rowIndex]) || isPlainCell(cell)),
  );
  if (!plain) return null;
  const headers = (rows[0].cells ?? []).map(cellText);
  if (label === "attribute") {
    // 段階（データ行が 2 行以上）は、小さな表に収まる大きさだけ
    if (rows.length > 2 && (headers.length > MAX_STAGE_COLUMNS || rows.length - 1 > MAX_STAGES)) return null;
  } else if (headers.length < 1 || headers.length > MAX_PARAM_COLUMNS + 1) return null;
  return {
    id,
    headers,
    rows: rows.slice(1).map((r) => (r.cells ?? []).map(cellText)),
    received: received.slice(1),
  };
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
          for (const c of Array.isArray(content) ? content : []) {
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
                prev.text += typeof c.text === "string" ? c.text : "";
                prev.end = offset + length;
              } else {
                marks.set(key, {
                  entityId: binding.entityId,
                  label,
                  text: typeof c.text === "string" ? c.text : "",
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
    (Array.isArray(content) ? content : []).some((c: any) =>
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
    hiddenTableIds: [],
    below: { used: [], conditions: [], made: [] },
    noLine: false,
    canAdd: { material: true, tool: true, conditions: true, made: true },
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
      // 足す操作はその種類の表へ書くので、表が欄で扱えないときは出さない
      result.canAdd[made ? "made" : (kind as "material" | "tool")] = false;
      continue;
    }
    const target = made ? result.made : result.used;
    let shown = 0;
    table.rows.forEach((row, rowIndex) => {
      if (!row.some(Boolean)) return;
      shown += 1;
      const extras = table.headers
        .map((name, colIndex) => ({ colIndex, name, value: row[colIndex] ?? "" }))
        .filter((e) => e.colIndex >= 1 && e.value);
      target.push({
        key: `${table.id}:${rowIndex}`,
        kind,
        name: row[0] ?? "",
        extras,
        canParam: true,
        paramOptions: options(kind),
        paramCount: paramCount(kind),
        table: { tableId: table.id, rowIndex },
        markIds: [],
        attrs: [],
        ...(table.received[rowIndex] ? { received: table.received[rowIndex]! } : {}),
      });
    });
    if (shown === 0) continue;
    result.hiddenTableIds.push(table.id);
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
          extras: [],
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
  // url・name は文字列のときだけ読む（文字列でない値・復号できない % で、ステップの欄ごと止めない。lib/media-block-name）
  if (MEDIA_TYPES.has(block.type) && mediaBlockUrl(block)) return mediaBlockName(block);
  // 関所を通らない本文も来る。並びでない content と文字列でない text は空として読む
  const read = (content: any): string =>
    Array.isArray(content)
      ? content.map((c: any) => (c?.type === "link" ? read(c.content) : typeof c?.text === "string" ? c.text : "")).join("")
      : "";
  return read(block.content).trim();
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
            extras: [],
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
