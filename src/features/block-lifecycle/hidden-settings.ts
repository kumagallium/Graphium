// ブロックの設定のうち、画面に出なくなった分を落とす（手元の外へ出す写し用）
//
// 設定は、使わなくなっても残る（もとに戻したとき、選び直さなくて済むように）。その中に、人が書いた名前や、
// 表から消した列の名前があると、画面のどこにも出ないのに相手へ渡る。
// - 計算ブロック: 答えの送り先の列。変数の名前で覚えるので、その変数の行を消しても残る
// - チャート: 分割を減らして無くなった枠と、使っていない右の軸の名前・範囲・目印など。種類を変えて使わなくなった
//   列の名前（本文にいまも出ている名前は残す。種類を戻したとき、列を選び直さなくて済む）
// - 表の絞り込みの記録: 書きかけの条件と、いまの表に無い列の名前
// - Python ブロック: いまの表に当たらない、書き込みと読み取りの控え（stale-python-records.ts）

import { assignedVariableOf } from "../../blocks/calc/writeback";
import { parseChartAnnotations } from "../../blocks/chart/chart-annotations";
import {
  axisOwnerPanel,
  panelCount,
  parseChartBlockConfig,
  parseChartMarks,
  usesRightAxis,
} from "../../blocks/chart/chart-config";
import type { TableMeta, TableSource } from "../../lib/document-types";
import { ownGet, ownSet } from "../../lib/own-table";
import { isActiveCondition } from "../data-extract/apply";
import { readCellText } from "../table-meta/table-cells";
import { mapBlockProps, type LiveBlocks } from "./live-blocks";
import { withoutStalePythonRecords } from "./stale-python-records";

type Json = Record<string, unknown>;

/** 設定の JSON をオブジェクトとして読む。読めなければ null */
function objectIn(raw: string): Json | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

const isSameList = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

const variablesIn = (source: string) => new Set(source.split("\n").map(assignedVariableOf));

/** 計算の送り先のうち、いまの式が代入している変数の分 */
function targetsInUse(raw: string, source: string): string {
  const targets = objectIn(raw);
  // 読めない控えは、計算ブロックも「送り先なし」と読む
  if (!targets) return "";
  const assigned = variablesIn(source);
  const names = Object.keys(targets);
  const kept = names.filter((name) => assigned.has(name));
  if (kept.length === names.length) return raw;
  if (kept.length === 0) return "";
  const next: Json = {};
  for (const name of kept) ownSet(next, name, ownGet(targets, name));
  return JSON.stringify(next);
}

const X_AXIS = ["xAxisName", "xMin", "xMax"];
const Y_AXIS = ["yAxisName", "yMin", "yMax"];
const RIGHT_AXIS = ["yRightAxisName", "yRightMin", "yRightMax"];

/** 空でない欄を外す。外すものが無ければ同じ参照 */
function omit(from: Json, keys: readonly string[]): Json {
  const filled = keys.filter((key) => from[key]);
  if (filled.length === 0) return from;
  const next = { ...from };
  for (const key of filled) delete next[key];
  return next;
}

/** 系列の元（ブロックの id）の列の名前が、いまの本文に出ているか */
type ColumnShown = (sourceBlockId: unknown, column: unknown) => boolean;

function columnsShownIn(live: LiveBlocks): ColumnShown {
  const names = new Set<unknown>();
  for (const { type, props, content } of live.values()) {
    const header = type === "table" ? content?.rows?.[0]?.cells : null;
    if (Array.isArray(header)) for (const cell of header) names.add(readCellText(cell));
    if (type === "calc" && typeof props?.source === "string") for (const name of variablesIn(props.source)) names.add(name);
  }
  // データ表の列の名前は素材の側にあって、ここからは読めないので残す
  return (id, column) => live.get(id as string)?.type === "dataTable" || (typeof column === "string" && names.has(column.trim()));
}

/** チャートの設定から、いまの図に使わない軸の名前・範囲・目印・注釈と、使わない列の名前を外したもの */
function chartSettingsInUse(raw: string, legacySourceBlockId: string, isShown: ColumnShown): string {
  const stored = objectIn(raw);
  // 読めない設定は、チャートも既定の設定として読む
  if (!stored) return "";
  const config = parseChartBlockConfig(raw, legacySourceBlockId);
  const count = panelCount(config);
  const isHistogram = config.chartType === "histogram";
  const isBox = config.chartType === "box";
  const hasRight = usesRightAxis(config) && !isHistogram && !isBox;

  let next = hasRight ? stored : omit(stored, RIGHT_AXIS);
  const put = (key: string, list: unknown[]) => {
    if (!isSameList(list, stored[key] as unknown[])) next = { ...next, [key]: list };
  };
  if (Array.isArray(stored.series)) {
    // 値だけを使う種類には X と誤差の列が、箱ひげ図のほかにはグループの列が無い
    const unused = [...(isHistogram || isBox ? ["xColumn", "errorColumn"] : []), ...(isBox ? [] : ["groupColumn"])];
    const series = stored.series.map((s) =>
      s && typeof s === "object" ? omit(s, unused.filter((key) => !isShown(s.sourceBlockId, s[key]))) : s,
    );
    put("series", series);
  }
  if (Array.isArray(stored.panelAxes)) {
    // 枠 2 以降の軸（要素 i が、枠 i + 1）。つなげた向きの軸は、端の枠の設定だけが使われる
    const axes = stored.panelAxes.slice(0, count - 1).map((axis, i) => {
      if (!axis || typeof axis !== "object") return axis;
      const isOwner = (side: "x" | "y") => axisOwnerPanel(config.panels, i + 1, side) === i + 1;
      return omit(axis as Json, [
        ...(isOwner("x") ? [] : X_AXIS),
        ...(isOwner("y") ? [] : Y_AXIS),
        ...(isOwner("y") && hasRight ? [] : RIGHT_AXIS),
      ]);
    });
    put("panelAxes", axes);
  }
  const isDrawn = (item: { panelIndex?: number } | undefined) => !!item && (item.panelIndex ?? 0) < count;
  if (Array.isArray(stored.marks)) {
    put("marks", isHistogram ? [] : stored.marks.filter((mark) => isDrawn(parseChartMarks([mark])[0])));
  }
  if (Array.isArray(stored.annotations)) {
    put("annotations", stored.annotations.filter((annotation) => isDrawn(parseChartAnnotations([annotation])[0])));
  }
  return next === stored ? raw : JSON.stringify(next);
}

/**
 * 表の絞り込みの記録のうち、画面に出る分。列は数だけが出るので、いまの表に無い列は名前だけを空にする。
 * 落とすものが無ければ同じ参照
 */
export function visibleTableSource(source: TableSource, isInTable: (column: string) => boolean = () => true): TableSource {
  const derivation = source?.derivation;
  if (!Array.isArray(derivation?.columns) || !Array.isArray(derivation.conditions)) return source;
  const columns = derivation.columns.map((name) => (typeof name === "string" && isInTable(name) ? name : ""));
  const conditions = derivation.conditions.filter((c) => typeof c?.column === "string" && isActiveCondition(c));
  if (isSameList(columns, derivation.columns) && isSameList(conditions, derivation.conditions)) return source;
  return { ...source, derivation: { ...derivation, columns, conditions } };
}

function settingsInUse(type: unknown, props: any, isShown: ColumnShown): any {
  const text = (key: string): string => (typeof props[key] === "string" ? props[key] : "");
  const set = (key: string, value: string) => (value === text(key) ? props : { ...props, [key]: value });
  if (type === "calc" && text("targets")) return set("targets", targetsInUse(text("targets"), text("source")));
  if (type === "chart" && text("config")) return set("config", chartSettingsInUse(text("config"), text("sourceBlockId"), isShown));
  if (type === "dataTable" && text("source")) {
    const source = objectIn(text("source")) as TableSource | null;
    const visible = source && visibleTableSource(source);
    return visible === source ? props : set("source", JSON.stringify(visible));
  }
  return props;
}

/**
 * 本文のブロックから、いま使っていない設定を落とす。落とすものが無ければ同じ参照。blocks は書き換えない。
 * live を渡すと、そこに名前が出ている列の選択は残す。変更の提案は、渡さずに通してから比べる（共有の写しには
 * 入らない設定なので、比べると、触っていない手元のブロックが「変更」になる）
 */
export function withoutUnusedSettings<T>(blocks: T[], live?: LiveBlocks): T[] {
  const isShown = live ? columnsShownIn(live) : () => false;
  return mapBlockProps(blocks, (block) => settingsInUse(block.type, block.props, isShown));
}

/** 本文のブロックから、画面に出なくなった設定を落とす。落とすものが無ければ同じ参照。blocks は書き換えない */
export function withoutHiddenSettings<T>(
  blocks: T[],
  live: LiveBlocks,
  tableMeta: Readonly<Record<string, TableMeta>> | undefined,
): T[] {
  return withoutUnusedSettings(withoutStalePythonRecords(blocks, live, tableMeta), live);
}
