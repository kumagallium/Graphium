// 複数のノートの「ステップに書いた値」をそろえて、並べて比べる表を組み立てる純粋関数。
//
// - 正本はノートの本文。ここは読むだけで、比べた結果は保存しない（開くたびに作る）
// - 値の拾い方はステップの欄（computeStepFields）と同じ。欄で見えている値と食い違わないようにする
// - そろえる鍵は「ステップの名前・何の値か・項目名」。名前の無い値は単位で見分ける
// - 位置（何番目の値か）だけを頼りに違う名前のものを並べない。別の量を同じ列に並べるより、
//   列が分かれるほうが間違いに気づける

import { computeStepFields, type EntityRow } from "../../blocks/step/step-fields";
import { normalizeNfkc } from "../../lib/normalize-text";
import { splitAttrLabel } from "../network-graph/activity-graph-adapter";

/** 一度に比べられるノートの数（一覧の「並べて比べる」もこの数まで） */
export const MAX_COMPARE_NOTES = 30;

export type CompareNote = {
  noteId: string;
  title: string;
  /** 1 ページ目の本文・ラベル・画像のラベル・リンク */
  page: {
    blocks?: any[];
    labels?: Record<string, string>;
    mediaInlineLabels?: Record<string, { label: string; entityId: string }>;
    provLinks?: any[];
  };
};

/** used / made は「使ったもの」「できたもの」の名前の一覧、value は 1 つの値 */
export type CompareColumnKind = "used" | "made" | "value";

export type CompareCell = {
  value: string;
  stepId: string;
  /** 上のノート（値のあるいちばん近いもの）と違う */
  changed: boolean;
};

export type CompareColumn = {
  key: string;
  kind: CompareColumnKind;
  step: string;
  /** 何の値か（物に付いた値のとき） */
  owner?: string;
  /** 項目名。名前の無い値は単位、それも無ければ空 */
  item: string;
  /** 項目名の無い条件（item は見分けるための単位か空）。見出しで条件の列だと示す */
  unnamedCondition?: true;
  /** ノートと同じ並び。書いていなければ null */
  cells: (CompareCell | null)[];
};

export type Comparison = {
  /** ノートの間で違う、または書いていないノートがある */
  different: CompareColumn[];
  /** どのノートでも同じ */
  same: CompareColumn[];
};

type Found = Omit<CompareColumn, "cells"> & { value: string; stepId: string };

const fold = (s: string) => normalizeNfkc(s).trim().replace(/\s+/g, " ").toLowerCase();

// 数の直後の上付き（10³・10⁻³）。NFKC は上付きをふつうの数字にするので、そのままだと 10³ と 103 が
// 同じになる。単位（cm³）や化学式の数字は取り違えないので、ここでは扱わない
const EXPONENT = /(?<=\p{Nd})[⁺⁻]?[⁰¹²³⁴-⁹]+/gu;

/** 10³ → 10^3、10⁻³ → 10^-3 */
const spellExponents = (value: string): string =>
  value.replace(EXPONENT, (run) => `^${run.replace("⁻", "-").replace("⁺", "+")}`);

/** 書き方だけの違い（全角半角・数と単位の間の空き・べき乗の書き方）を同じとみなすための形 */
export function comparableValue(value: string): string {
  return normalizeNfkc(spellExponents(value))
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ (?!\d)|(?<!\d) /g, "");
}

/** 単位を読む値の長さの上限。長い文は「数と単位」ではなく、式に掛けると時間が長さの 2 乗で伸びる */
const MAX_UNIT_VALUE_LENGTH = 200;

/** 「750 ℃」→「℃」。数で始まらない値は空 */
function trailingUnit(value: string): string {
  const text = value.trim();
  if (text.length > MAX_UNIT_VALUE_LENGTH) return "";
  const m = /^[<>≤≥≈~～±約+\-−]*\s*\d[\d.,]*(?:\s*[-–〜~～±×^]\s*[-−]?\d[\d.,]*)*\s*(\D.*)?$/.exec(text);
  return m?.[1]?.trim() ?? "";
}

/** 「温度: 750 ℃」「ZT = 0.42」を項目名と値に分ける */
function splitNamed(text: string): { item: string; value: string } {
  const { key, value } = splitAttrLabel(text);
  if (key) return { item: key, value };
  const at = text.search(/[=＝]/);
  const name = at > 0 ? text.slice(0, at).trim() : "";
  const rest = at > 0 ? text.slice(at + 1).trim() : "";
  if (name && rest && name.length <= 40 && !/^\d/.test(name) && !/[=＝]/.test(rest)) return { item: name, value: rest };
  return { item: "", value: text.trim() };
}

function collectSteps(blocks: any[] | undefined, out: any[] = []): any[] {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "step") out.push(b);
    collectSteps(b.children, out);
  }
  return out;
}

function stepTitle(step: any): string {
  const read = (content: any): string =>
    Array.isArray(content)
      ? content.map((c: any) => (typeof c?.text === "string" ? c.text : read(c?.content))).join("")
      : "";
  return read(step.content).trim();
}

/** 1 つのノートから、比べられる値を本文の順に集める */
export function collectNoteValues(note: CompareNote): Found[] {
  const { page } = note;
  const doc = page.blocks ?? [];
  const labels = new Map(Object.entries(page.labels ?? {}));
  const mediaLabels = new Map(Object.entries(page.mediaInlineLabels ?? {}));
  const receivedRows = new Set<string>(
    (page.provLinks ?? [])
      .filter((l: any) => l?.type === "informed_by" && l.targetNoteId && l.sourceEntityId)
      .map((l: any) => l.sourceEntityId),
  );
  const out: Found[] = [];
  const seenKeys = new Map<string, number>();
  const seenSteps = new Map<string, number>();

  for (const step of collectSteps(doc)) {
    const name = stepTitle(step);
    const nth = (seenSteps.get(fold(name)) ?? 0) + 1;
    seenSteps.set(fold(name), nth);
    const stepLabel = nth > 1 ? `${name} (${nth})` : name;
    const stepKey = JSON.stringify([fold(name), nth]);

    const push = (
      kind: CompareColumnKind,
      owner: string | undefined,
      item: string,
      value: string,
      unit = "",
      unnamedCondition = false,
    ) => {
      if (!value.trim()) return;
      const base = JSON.stringify([stepKey, kind, fold(owner ?? ""), fold(item), fold(unit)]);
      const count = (seenKeys.get(base) ?? 0) + 1;
      seenKeys.set(base, count);
      out.push({
        key: `${base}#${count}`,
        kind,
        step: stepLabel,
        ...(owner ? { owner } : {}),
        item: item || unit,
        ...(unnamedCondition ? { unnamedCondition: true as const } : {}),
        value: value.trim(),
        stepId: step.id,
      });
    };
    const pushText = (owner: string | undefined, name: string, value: string, condition = false) => {
      const named = name ? { item: name, value } : splitNamed(value);
      const unit = named.item ? "" : trailingUnit(named.value);
      push("value", owner, named.item, named.value, unit, condition && !named.item);
    };

    // calcTableIds・metas は渡さない。欄では表のまま残す表も、値を読むだけなら読める
    const fields = computeStepFields({ doc, labels, stepId: step.id, mediaLabels, receivedRows });
    const pushEntities = (rows: EntityRow[]) => {
      for (const row of rows) {
        for (const extra of row.extras) pushText(row.name, extra.name, extra.value);
        for (const attr of row.attrs) pushText(row.name, "", attr.text);
      }
    };
    const names = (rows: EntityRow[]) => rows.map((r) => r.name.trim()).filter(Boolean).join("\n");

    push("used", undefined, "", names(fields.used));
    pushEntities(fields.used);
    for (const cond of fields.conditions) pushText(undefined, cond.name, cond.value, true);
    fields.stages?.headers.forEach((header, col) => {
      const values = fields.stages!.rows.map((r) => r[col]?.trim() || "–");
      if (values.some((v) => v !== "–")) push("value", undefined, header, values.join(" → "));
    });
    push("made", undefined, "", names(fields.made));
    pushEntities(fields.made);
  }
  return out;
}

/** 名前の一覧は、並び順だけの違いを違いとみなさない */
function sameValue(kind: CompareColumnKind, a: string, b: string): boolean {
  if (kind === "value") return comparableValue(a) === comparableValue(b);
  const norm = (v: string) => v.split("\n").map(comparableValue).sort().join("\n");
  return norm(a) === norm(b);
}

export function compareNotes(notes: readonly CompareNote[]): Comparison {
  const columns: CompareColumn[] = [];
  const byKey = new Map<string, CompareColumn>();

  notes.forEach((note, noteIndex) => {
    // 新しい列は、このノートで直前にあった列のすぐ後ろへ入れる（手順の順番を保つ）
    let after = -1;
    for (const { value, stepId, ...head } of collectNoteValues(note)) {
      let column = byKey.get(head.key);
      if (!column) {
        column = { ...head, cells: notes.map(() => null) };
        byKey.set(head.key, column);
        // 同じステップの列は離さない: 後ろに同じステップの列があれば、直前の列の後ろで足りる
        columns.splice(after + 1, 0, column);
      }
      after = columns.indexOf(column);
      column.cells[noteIndex] = { value, stepId, changed: false };
    }
  });

  const result: Comparison = { different: [], same: [] };
  // 途中のステップが入れ替わったノートがあっても、見出しが分かれないようにステップごとに集める
  const stepOrder = [...new Set(columns.map((c) => c.step))];
  for (const step of stepOrder) {
    for (const column of columns.filter((c) => c.step === step)) {
      let above: CompareCell | null = null;
      let differs = false;
      for (const cell of column.cells) {
        if (!cell) {
          differs = true;
          continue;
        }
        if (above && !sameValue(column.kind, above.value, cell.value)) {
          cell.changed = true;
          differs = true;
        }
        above = cell;
      }
      (differs ? result.different : result.same).push(column);
    }
  }
  return result;
}

/** 右にそろえる列か（書いてある値がどれも数で始まる） */
export function isNumericColumn(column: CompareColumn): boolean {
  return (
    column.kind === "value" &&
    column.cells.every((c) => !c || (/^[<>≤≥≈~～±約+\-−]*\s*\d/.test(c.value) && !c.value.includes("→")))
  );
}
