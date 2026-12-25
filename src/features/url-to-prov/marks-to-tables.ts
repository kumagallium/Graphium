// AI が抜き出した手順の印（インラインハイライト）を、ステップの欄が使う表へ移す。
//
// 抽出の結果は「散文＋印」で届く。印のままだと文章に "pressure: 0.5 Pa" のような項目名が
// 混ざって読みにくく、欄から足した項目は表に、抽出の値は印に、と置き場も割れる。
// そこでステップごとに、材料・道具・条件・できたものを表へ書き、文章は普通の文に戻す。
//
// 移すと何かが失われるものは、印のまま残す:
//   - 項目名の無い値・同じ項目が重なる値・欄に入らない数の項目を持つ物 → その物を丸ごと残す
//     （値だけ残すと、印から物への対応が切れて条件に化ける）
//   - 値を持つ同名の物が同じステップに 2 つ以上ある → 残す（表の 1 行にすると、別々の物の値が混ざる）
//   - 別のステップの同名の物と、同じ項目で値が違う → 残す（来歴グラフは値の食い違う表の行を
//     別の物として扱うので、受け渡した物が 2 つに割れる）
//   - 項目名の無い条件・同じ項目の 2 つ目の条件
// 印と表の読み方は欄（computeStepFields）と同じにし、移す前後で欄の中身が変わらないようにする。

import {
  computeStepFields,
  MAX_PARAM_COLUMNS,
  type EntityKind,
  type EntityRow,
} from "../../blocks/step/step-fields";
import { makeTableRowIdentity, TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";
import { parseAttributeBinding } from "../inline-label/attribute-binding";
import { splitAttrLabel } from "../network-graph/activity-graph-adapter";

const STYLE_KEYS = ["inlineMaterial", "inlineTool", "inlineAttribute", "inlineOutput"] as const;

/** AI が項目名に使う "substrate_temperature" を読める形にする */
function readableKey(key: string): string {
  return key.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
}

/** 印の文字を項目名と値に分ける。どちらかが無ければ null（表に書けない） */
function toParam(text: string): { key: string; value: string } | null {
  const { key, value } = splitAttrLabel(text.trim());
  const name = key ? readableKey(key) : "";
  return name && value.trim() ? { key: name, value: value.trim() } : null;
}

function cell(text: string, rowIdentity?: string): any {
  return {
    type: "tableCell",
    content: text
      ? [{ type: "text", text, styles: rowIdentity ? { [TABLE_ROW_IDENTITY_STYLE]: rowIdentity } : {} }]
      : [],
    props: {
      colspan: 1,
      rowspan: 1,
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
  };
}

function table(headers: string[], rows: string[][]): any {
  return {
    id: crypto.randomUUID(),
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: headers.map(() => null),
      rows: [
        { cells: headers.map((h) => cell(h)) },
        ...rows.map((r) => {
          const id = makeTableRowIdentity();
          return { cells: r.map((v, i) => cell(v, i === 0 ? id : undefined)) };
        }),
      ],
    },
    children: [],
  };
}

/** 物の値を項目ごとにまとめる。表に入らない値が 1 つでもあれば null（その物は印のまま残す） */
function paramsOf(row: EntityRow, nameColumn: string): Map<string, string> | null {
  if (row.attrs.length > 0 && row.markIds.length > 1) return null;
  const params = new Map<string, string>();
  for (const attr of row.attrs) {
    const param = toParam(attr.text);
    if (!param || param.key === nameColumn || params.has(param.key)) return null;
    params.set(param.key, param.value);
  }
  return params;
}

/** 1 種類の物の表。入れた印の id を moved に足す。書く行が無ければ null */
function entityTable(
  rows: EntityRow[],
  nameColumn: string,
  moved: Set<string>,
  conflicting: Set<string>,
): any | null {
  const headers: string[] = [];
  const body: { name: string; params: Map<string, string> }[] = [];
  for (const row of rows) {
    const params = paramsOf(row, nameColumn);
    if (!params || (params.size > 0 && conflicting.has(nameKey(row.name)))) continue;
    const added = [...params.keys()].filter((k) => !headers.includes(k));
    if (headers.length + added.length > MAX_PARAM_COLUMNS) continue;
    headers.push(...added);
    body.push({ name: row.name, params });
    for (const id of row.markIds) moved.add(id);
    for (const attr of row.attrs) moved.add(attr.entityId);
  }
  if (body.length === 0) return null;
  return table(
    [nameColumn, ...headers],
    body.map((r) => [r.name, ...headers.map((h) => r.params.get(h) ?? "")]),
  );
}

/** 来歴グラフが同じ物とみなす名前の単位（generator の labelForMatch と同じ） */
function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** 同じ項目に違う値が付いている名前（ステップをまたいで見る） */
function conflictingNames(rows: EntityRow[]): Set<string> {
  const seen = new Map<string, string>();
  const out = new Set<string>();
  for (const row of rows) {
    const name = nameKey(row.name);
    for (const attr of row.attrs) {
      const param = toParam(attr.text);
      if (!param) continue;
      const id = `${name}\n${param.key}`;
      const known = seen.get(id);
      if (known === undefined) seen.set(id, param.value);
      else if (known !== param.value) out.add(name);
    }
  }
  return out;
}

/** 表へ移した印を文章から外す。条件・値は "項目名: 値" を "項目名 値" に直す */
function stripMovedMarks(blocks: any[], moved: Set<string>): void {
  for (const b of blocks ?? []) {
    if (!b || b.type === "step") continue;
    if (Array.isArray(b.content)) {
      b.content = b.content.map((c: any) => {
        if (c?.type !== "text") return c;
        const key = STYLE_KEYS.find((k) => {
          const raw = c.styles?.[k];
          return typeof raw === "string" && raw !== "" && moved.has(parseAttributeBinding(raw).entityId);
        });
        if (!key) return c;
        const { [key]: _mark, ...styles } = c.styles;
        if (key !== "inlineAttribute") return { ...c, styles };
        const param = toParam(c.text);
        if (!param) return { ...c, styles };
        // 前後の空白は文のつなぎなので残す
        const lead = c.text.match(/^\s*/)?.[0] ?? "";
        // 末尾の空白。正規表現で探すと長い空白で 2 乗になる
        const trail = c.text.slice(c.text.trimEnd().length);
        return { ...c, text: `${lead}${param.key} ${param.value}${trail}`, styles };
      });
    }
    stripMovedMarks(b.children ?? [], moved);
  }
}

function collectStepBlocks(blocks: any[], out: any[] = []): any[] {
  for (const b of blocks ?? []) {
    if (b?.type === "step") out.push(b);
    collectStepBlocks(b?.children ?? [], out);
  }
  return out;
}

/**
 * 組み立てたばかりのブロックを書き換える（labels に表のラベルを足す）。
 * 新しく作るノートだけに使う。既にあるノートの印には触らない。
 */
export function moveMarksToStepTables(
  blocks: any[],
  labels: Record<string, string>,
  nameColumn: string,
): void {
  const steps = collectStepBlocks(blocks).map((step) => ({
    step,
    fields: computeStepFields({ doc: blocks, labels: new Map(Object.entries(labels)), stepId: step.id }),
  }));
  const conflicting = conflictingNames(steps.flatMap(({ fields }) => [...fields.used, ...fields.made]));
  for (const { step, fields } of steps) {
    const moved = new Set<string>();
    const tables: any[] = [];
    const add = (kind: EntityKind | "attribute", t: any | null) => {
      if (!t) return;
      labels[t.id] = kind;
      tables.push(t);
    };

    const ofKind = (kind: EntityKind) => (kind === "output" ? fields.made : fields.used).filter((r) => r.kind === kind);
    add("material", entityTable(ofKind("material"), nameColumn, moved, conflicting));
    add("tool", entityTable(ofKind("tool"), nameColumn, moved, conflicting));

    const conditions = new Map<string, string>();
    for (const c of fields.conditions) {
      const param = c.mark ? toParam(c.mark.text) : null;
      if (!c.mark || !param) continue;
      const same = conditions.get(param.key);
      // 同じ項目で値が違う 2 つ目は印のまま残す（同じ値なら 1 つにまとまる）
      if (same !== undefined && same !== param.value) continue;
      conditions.set(param.key, param.value);
      moved.add(c.mark.entityId);
    }
    add("attribute", conditions.size > 0 ? table([...conditions.keys()], [[...conditions.values()]]) : null);
    add("output", entityTable(ofKind("output"), nameColumn, moved, conflicting));

    if (tables.length === 0) continue;
    stripMovedMarks(step.children ?? [], moved);
    step.children = [...tables, ...(step.children ?? [])];
  }
}
