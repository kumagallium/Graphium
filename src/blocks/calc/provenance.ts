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

import { CALC_SCOPE_NOTE, collectCalcSources, definedBy, namesInLine, sourcesAbove, trailingComment, type CalcSource } from "./chain";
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
  const out: string[] = [];
  const add = (name: string) => {
    if (!out.includes(name)) out.push(name);
  };
  for (const line of source.split("\n")) {
    const t = line.trimStart();
    if (t.startsWith("#") || t.startsWith("//")) continue;
    for (const m of line.matchAll(/table\[\s*"([^"]+)"\s*\]/g)) add(m[1]);
    for (const m of line.matchAll(/\bcol(?:umn)?\(\s*"([^"]+)"\s*,/g)) add(m[1]);
    for (const m of line.matchAll(/\bcell\(\s*"([^"]+)"\s*,/g)) add(m[1]);
  }
  return out;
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

/** 上のブロックのうち、名前を値として作っている、いちばん近いもの */
function nearestDefining(above: readonly CalcSource[], name: string): string | null {
  for (let i = above.length - 1; i >= 0; i--) {
    if (above[i].source.split("\n").some((line) => valueNameOf(line) === name)) return above[i].id;
  }
  return null;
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
  const shared = collectCalcSources(blocks);
  const out: CalcProvenance[] = [];
  for (const block of collectCalcBlocks(blocks)) {
    const source = String(block.props?.source ?? "");
    if (source.trim() === "") continue;
    const lines = source.split("\n");
    const saved = savedValues(block.props?.results);

    // 上から借りた値: 自分の中でまだ作っていない名前を使った行があり、上のブロックがそれを作っている
    const borrowed: { blockId: string; name: string }[] = [];
    const above = block.props?.scope === CALC_SCOPE_NOTE ? sourcesAbove(shared, block.id) ?? [] : [];
    const local = new Set<string>();
    for (const line of lines) {
      for (const name of usesOf(line)) {
        if (local.has(name) || borrowed.some((b) => b.name === name)) continue;
        const from = above.length > 0 ? nearestDefining(above, name) : null;
        if (from) borrowed.push({ blockId: from, name });
      }
      const d = isComment(line) ? null : definedBy(line);
      if (d) local.add(d.name);
    }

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
    const results: string[] = [];
    for (const [name, at] of lastLine) {
      const usedLater = lines.slice(at + 1).some((line) => usesOf(line).includes(name));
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
