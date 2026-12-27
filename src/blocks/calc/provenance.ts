// 計算ブロックの来歴（PROV）に出すものを、式から静的に取り出す（純ロジック・評価はしない）
//
// 来歴の生成器（features/prov-generator）は同期・純粋で、mathjs を読み込まない。
// そこで、式を評価せずに「何を読み、何をブロックの外へ出すか」だけを書き方から読む。
//
// 設計の決め事:
// - 計算ブロック 1 つ = 来歴の Activity 1 つ。式の 1 行ずつや、関数の定義を Activity や
//   Entity にはしない（細かすぎて、手順の来歴が読めなくなる）
// - Entity にする値は、ブロックの外へ出たものだけ:
//     下の計算ブロックが借りた値／表へ書き戻した値／チャートが読んだ値／そのブロックの結果
//   （結果 = ブロックの中で後の行が使っていない名前付きの値）。途中の値は Entity にしない
// - 読んだ表は表の名前（キャプション / 自動名「表 N」）で書かれているので、名前 → ブロックの
//   引き当ては呼び出し側（生成器）が持つ表示名で行う
// - 静的な読み取りなので、変数経由の間接参照（t = "表"; table[t]…）は拾わない。
//   書き戻し（writeback.ts の extractReadColumns）と同じ範囲

import { CALC_SCOPE_NOTE, collectCalcSources, definedBy, namesInLine, trailingComment, type CalcSource } from "./chain";
import { displayResult } from "./result-display";

/** ブロックの外へ出た値 1 つ */
export type CalcProvValue = {
  /** 変数名 */
  name: string;
  /** 行の右の注釈（表の見出し）。無ければ undefined */
  label?: string;
  /** 保存済みの結果（表示用に縮めた文字）。まだ評価していなければ undefined */
  value?: string;
  /** 値の個数（列の計算のとき） */
  count?: number;
};

/** 計算ブロック 1 つの来歴 */
export type CalcProvenance = {
  blockId: string;
  /** 計算ブロックの名前（props.name）。無名なら "" */
  name: string;
  /** 式（そのまま） */
  source: string;
  /** 読んだ表の名前（重複なし・出てきた順） */
  tablesRead: string[];
  /** 上の計算ブロックから借りた値（直接使ったものだけ） */
  borrowed: { blockId: string; name: string }[];
  /** そのブロックの結果（後の行が使っていない名前付きの値） */
  results: string[];
  /** 名前 → 値の情報（最後に代入した行のもの） */
  values: Map<string, CalcProvValue>;
};

/** 式が読んでいる表の名前（table["表"]["列"]・col("表", "列")・cell("表", "行", "列")） */
export function tablesReadBy(source: string): string[] {
  const out = new Set<string>();
  for (const line of source.split("\n")) {
    const t = line.trimStart();
    if (t.startsWith("#") || t.startsWith("//")) continue;
    for (const m of line.matchAll(/table\[\s*"([^"]+)"\s*\]/g)) out.add(m[1]);
    for (const m of line.matchAll(/\bcol(?:umn)?\(\s*"([^"]+)"\s*,/g)) out.add(m[1]);
    for (const m of line.matchAll(/\bcell\(\s*"([^"]+)"\s*,/g)) out.add(m[1]);
  }
  return [...out];
}

const isComment = (line: string) => {
  const t = line.trimStart();
  return t.startsWith("#") || t.startsWith("//");
};

/** 行が作る値の名前（関数の定義・注釈の行は除く） */
function valueNameOf(line: string): string | null {
  if (isComment(line)) return null;
  const d = definedBy(line);
  return d && !d.isFunction ? d.name : null;
}

/** 行が使う名前（その行が作る名前の左辺 1 回分は除く。`x = x + 1` の右の x は残る） */
function usesOf(line: string): string[] {
  if (isComment(line)) return [];
  const names = namesInLine(line);
  const d = definedBy(line);
  if (!d) return names;
  // 関数の定義は、引数が自前の名前なので右辺の名前を借りたことにしない
  if (d.isFunction) return [];
  const at = names.indexOf(d.name);
  return at < 0 ? names : [...names.slice(0, at), ...names.slice(at + 1)];
}

/** props.results（行ごとの評価スナップショット）から、値の文字を読む */
function savedValues(raw: unknown): (string | undefined)[] {
  try {
    const parsed = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((r) => (r && r.kind === "value" && typeof r.text === "string" ? r.text : undefined));
  } catch {
    return [];
  }
}

/**
 * 「ブロックより上で、名前を値として作っている、いちばん近いもの」を引く関数を作る。
 * 名前ごとに上のブロックを読み直すと件数の 2 乗になるので、どのブロックが何を作るかを先に 1 回だけ集める
 */
function nearestDefiningIn(shared: readonly CalcSource[]): (blockId: string, name: string) => string | null {
  const position = new Map<string, number>();
  const definers = new Map<string, number[]>();
  shared.forEach((s, i) => {
    if (!position.has(s.id)) position.set(s.id, i);
    for (const line of s.source.split("\n")) {
      const name = valueNameOf(line);
      if (!name) continue;
      const at = definers.get(name);
      if (!at) definers.set(name, [i]);
      else if (at[at.length - 1] !== i) at.push(i);
    }
  });
  return (blockId, name) => {
    const self = position.get(blockId) ?? 0;
    const at = definers.get(name) ?? [];
    // 自分の位置より手前の、最後のもの（位置は昇順に並んでいる）
    let lo = 0;
    let hi = at.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (at[mid] < self) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? shared[at[lo - 1]].id : null;
  };
}

/** 文書の中の計算ブロックを集める（カラムや子の中も見る・文書の順） */
function collectCalcBlocks(blocks: any[]): any[] {
  const out: any[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (b?.type === "calc" && typeof b.id === "string") out.push(b);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/** 文書の中の計算ブロックそれぞれの来歴（式が空のブロックは除く） */
export function calcProvenanceOf(blocks: any[]): CalcProvenance[] {
  const nearestDefining = nearestDefiningIn(collectCalcSources(blocks));
  const out: CalcProvenance[] = [];
  for (const block of collectCalcBlocks(blocks)) {
    const source = String(block.props?.source ?? "");
    if (source.trim() === "") continue;
    const lines = source.split("\n");
    const uses = lines.map(usesOf);
    const saved = savedValues(block.props?.results);

    // 上から借りた値: 自分の中でまだ作っていない名前を使った行があり、上のブロックがそれを作っている
    const borrowed: { blockId: string; name: string }[] = [];
    const linked = block.props?.scope === CALC_SCOPE_NOTE;
    /** 借りたかどうかを決め終えた名前（自分で作った名前も、ここから先は借りない） */
    const settled = new Set<string>();
    lines.forEach((line, i) => {
      for (const name of linked ? uses[i] : []) {
        if (settled.has(name)) continue;
        settled.add(name);
        const from = nearestDefining(block.id, name);
        if (from) borrowed.push({ blockId: from, name });
      }
      const d = isComment(line) ? null : definedBy(line);
      if (d) settled.add(d.name);
    });

    // 結果: 名前付きの値のうち、それより後の行が使っていないもの
    const values = new Map<string, CalcProvValue>();
    const lastLine = new Map<string, number>();
    lines.forEach((line, i) => {
      const name = valueNameOf(line);
      if (!name) return;
      lastLine.set(name, i);
      const text = saved[i];
      const shown = text === undefined ? undefined : displayResult(text);
      values.set(name, {
        name,
        ...(trailingComment(line) ? { label: trailingComment(line) } : {}),
        ...(shown ? { value: shown.text } : {}),
        ...(shown?.count ? { count: shown.count } : {}),
      });
    });
    const lastUse = new Map<string, number>();
    uses.forEach((names, i) => {
      for (const name of names) lastUse.set(name, i);
    });
    const results: string[] = [];
    for (const [name, at] of lastLine) {
      const usedLater = (lastUse.get(name) ?? -1) > at;
      if (!usedLater) results.push(name);
    }

    out.push({
      blockId: block.id,
      name: String(block.props?.name ?? ""),
      source,
      tablesRead: tablesReadBy(source),
      borrowed,
      results,
      values,
    });
  }
  return out;
}

/** 計算で出た値の PROV Entity の id（書き出し・索引・MCP で同じものを指す） */
export function calcValueId(blockId: string, name: string): string {
  return `calcvalue_${blockId}_${encodeURIComponent(name)}`;
}

/** 計算ブロックの外への流れ（どの値が外へ出て、どこへ渡ったか） */
export type CalcOutflow = {
  /** 外へ出た値（計算ブロックの id → 変数名の集合・出てきた順） */
  exported: Map<string, Set<string>>;
  /** 表へ書き戻した値 */
  writebacks: { calcId: string; name: string; tableBlockId: string }[];
  /** チャートが読んだ値（title はチャートの見出し。無ければ ""） */
  chartReads: { calcId: string; name: string; chartId: string; title: string }[];
  /** 計算が書き戻した表を、チャートが読んでいる（表 → チャートの流れ。title はチャートの見出し） */
  chartTableReads: { tableBlockId: string; chartId: string; title: string }[];
};

/**
 * 外へ出た値を決める: そのブロックの結果／下の計算ブロックが借りた値／
 * 表へ書き戻した値（props.targets）／チャートが読んだ値（系列の元が計算ブロック）
 */
export function calcOutflowOf(blocks: any[], calcs: readonly CalcProvenance[]): CalcOutflow {
  const all: any[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (b && typeof b.id === "string") all.push(b);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  const blockById = new Map(all.map((b) => [b.id as string, b]));
  const calcById = new Map(calcs.map((c) => [c.blockId, c]));

  const exported = new Map<string, Set<string>>();
  const exportValue = (blockId: string, name: string) => {
    let set = exported.get(blockId);
    if (!set) exported.set(blockId, (set = new Set()));
    set.add(name);
  };
  for (const c of calcs) {
    for (const r of c.results) exportValue(c.blockId, r);
    for (const b of c.borrowed) exportValue(b.blockId, b.name);
  }

  // 書き戻し（props.targets: 変数名 → { tableBlockId, column }）
  const writebacks: CalcOutflow["writebacks"] = [];
  for (const c of calcs) {
    const raw = blockById.get(c.blockId)?.props?.targets;
    let targets: unknown = null;
    try { targets = raw ? JSON.parse(String(raw)) : null; } catch { targets = null; }
    if (!targets || typeof targets !== "object" || Array.isArray(targets)) continue;
    for (const [name, target] of Object.entries(targets as Record<string, any>)) {
      if (!c.values.has(name) || typeof target?.tableBlockId !== "string" || !blockById.has(target.tableBlockId)) continue;
      exportValue(c.blockId, name);
      writebacks.push({ calcId: c.blockId, name, tableBlockId: target.tableBlockId });
    }
  }

  // チャートが読んだ値（系列の元が計算ブロック。列は変数名で覚えている）
  const chartReads: CalcOutflow["chartReads"] = [];
  const chartTableReads: CalcOutflow["chartTableReads"] = [];
  const writtenTables = new Set(writebacks.map((w) => w.tableBlockId));
  /** もう控えた「元 × 列 × チャート」 */
  const seenReads = new Set<string>();
  const firstRead = (...key: string[]) => {
    const k = JSON.stringify(key);
    return !seenReads.has(k) && !!seenReads.add(k);
  };
  for (const block of all) {
    if (block.type !== "chart") continue;
    let config: any = null;
    try { config = JSON.parse(String(block.props?.config ?? "")); } catch { config = null; }
    const series: { sourceBlockId: string; columns: unknown[] }[] = [];
    if (Array.isArray(config?.series)) {
      for (const s of config.series) {
        if (typeof s?.sourceBlockId === "string") series.push({ sourceBlockId: s.sourceBlockId, columns: [s.xColumn, s.yColumn] });
      }
    } else if (typeof block.props?.sourceBlockId === "string" && block.props.sourceBlockId) {
      // 旧形式（チャート全体で 1 つの参照: sourceBlockId + xColumn + yColumns）
      const ys = Array.isArray(config?.yColumns) ? config.yColumns : [];
      series.push({ sourceBlockId: block.props.sourceBlockId, columns: [config?.xColumn, ...ys] });
    }
    const title = typeof config?.caption === "string" ? config.caption.trim() : "";
    for (const s of series) {
      if (writtenTables.has(s.sourceBlockId)) {
        if (firstRead(s.sourceBlockId, block.id)) chartTableReads.push({ tableBlockId: s.sourceBlockId, chartId: block.id, title });
        continue;
      }
      const calc = calcById.get(s.sourceBlockId);
      if (!calc) continue;
      for (const col of s.columns) {
        if (typeof col !== "string" || !calc.values.has(col)) continue;
        if (!firstRead(calc.blockId, col, block.id)) continue;
        exportValue(calc.blockId, col);
        chartReads.push({ calcId: calc.blockId, name: col, chartId: block.id, title });
      }
    }
  }
  return { exported, writebacks, chartReads, chartTableReads };
}

/** ノートの索引に載せる、計算で出た値 1 つ */
export type CalcIndexValue = {
  /** 計算ブロックの id */
  blockId: string;
  /** 変数名 */
  name: string;
  /** 行の右の注釈（表の見出し）。無ければ省く */
  label?: string;
  /** 来歴の Entity の id（calcValueId） */
  entityId: string;
};

/** 索引に載せる値: 来歴で Entity になるもの（外へ出た値）と同じ */
export function calcIndexValuesOf(blocks: any[]): CalcIndexValue[] {
  const calcs = calcProvenanceOf(blocks);
  if (calcs.length === 0) return [];
  const { exported } = calcOutflowOf(blocks, calcs);
  const out: CalcIndexValue[] = [];
  for (const c of calcs) {
    for (const name of exported.get(c.blockId) ?? []) {
      const label = c.values.get(name)?.label;
      out.push({ blockId: c.blockId, name, ...(label ? { label } : {}), entityId: calcValueId(c.blockId, name) });
    }
  }
  return out;
}

/** 計算ブロックの中に出す「どこから読み、どこへ渡したか」の 1 項目 */
export type CalcLineageItem = {
  kind: "table" | "calc" | "chart";
  /** 相手のブロック（飛ぶ先）。読んだ表が名前で引けないときは undefined */
  blockId?: string;
  /** 相手の名前（表の名前・計算ブロックの名前・チャートの見出し）。無名なら "" */
  name: string;
  /** やり取りした変数名（読んだ表のときは空） */
  values: string[];
};

/** 計算ブロック 1 つの来歴の要約（来歴の書き出しと同じ判定から作る） */
export type CalcLineage = {
  /** 読んだもの: 表、上の計算ブロック */
  reads: CalcLineageItem[];
  /** 渡した先: 書き戻した表、読んだチャート、借りた下の計算ブロック */
  passes: CalcLineageItem[];
};

/** 文書全体の計算の来歴（calcLineageOf の土台） */
type CalcGraph = {
  calcs: CalcProvenance[];
  /** id → 来歴（同じ id が 2 つあれば、先に出たもの） */
  byId: Map<string, CalcProvenance>;
  outflow: CalcOutflow;
};

function calcGraphOf(blocks: any[]): CalcGraph {
  const calcs = calcProvenanceOf(blocks);
  const byId = new Map<string, CalcProvenance>();
  for (const c of calcs) if (!byId.has(c.blockId)) byId.set(c.blockId, c);
  return { calcs, byId, outflow: calcOutflowOf(blocks, calcs) };
}

/** 文書の版ごとの控え。計算ブロックは開くとき・式が変わったときに全部が引くので、文書 1 つにつき 1 回だけ作る */
const graphByVersion = new WeakMap<object, CalcGraph>();

/**
 * 計算ブロック blockId が読んだものと渡した先。tableNames は表の表示名（blockId → 名前）。
 * version は、中身が同じ間は同じものを指す目印（エディタの文書）。渡すと文書全体の読み取りを使い回す。
 * 式が空・計算ブロックでないときは null
 */
export function calcLineageOf(
  blocks: any[],
  blockId: string,
  tableNames: ReadonlyMap<string, string>,
  version?: object,
): CalcLineage | null {
  let graph = version && graphByVersion.get(version);
  if (!graph) {
    graph = calcGraphOf(blocks);
    if (version) graphByVersion.set(version, graph);
  }
  const { calcs, byId, outflow: { writebacks, chartReads } } = graph;
  const self = byId.get(blockId);
  if (!self) return null;
  const calcName = (id: string) => byId.get(id)?.name.trim() ?? "";
  const tableIdByName = new Map<string, string>();
  for (const [id, name] of tableNames) if (!tableIdByName.has(name)) tableIdByName.set(name, id);

  // 同じ相手への複数の値は 1 項目にまとめる（出てきた順）
  const group = (list: CalcLineageItem[], kind: CalcLineageItem["kind"], id: string, name: string, value?: string) => {
    let item = list.find((i) => i.kind === kind && i.blockId === id);
    if (!item) list.push((item = { kind, blockId: id, name, values: [] }));
    if (value !== undefined && !item.values.includes(value)) item.values.push(value);
  };

  const reads: CalcLineageItem[] = [];
  for (const table of self.tablesRead) {
    const id = tableIdByName.get(table);
    reads.push({ kind: "table", ...(id ? { blockId: id } : {}), name: table, values: [] });
  }
  for (const b of self.borrowed) group(reads, "calc", b.blockId, calcName(b.blockId), b.name);

  const passes: CalcLineageItem[] = [];
  for (const w of writebacks) if (w.calcId === blockId) group(passes, "table", w.tableBlockId, tableNames.get(w.tableBlockId) ?? "", w.name);
  for (const r of chartReads) if (r.calcId === blockId) group(passes, "chart", r.chartId, r.title, r.name);
  for (const c of calcs) {
    for (const b of c.borrowed) if (b.blockId === blockId) group(passes, "calc", c.blockId, c.name.trim(), b.name);
  }
  return { reads, passes };
}
