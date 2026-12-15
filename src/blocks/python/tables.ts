// Python ブロックと表のやりとり（純ロジック）
//
// 読む: 「実行」を押した時点の表を写して枠に渡す（Python からは tables["表の名前"]["列の名前"]）。
//   表の名前・数値の読み方は計算ブロックと同じ（calc/table-scope.ts）。渡すのは、コードに tables の語があるときだけ。
// 古さ: 読んだ表の中身のハッシュを結果と一緒に残し、表が変わったら「古い」と知らせる。
// 書く: コードが tables["表"]["列"] = 値 と書いた内容は、枠からは「書きたい」という申告として届く。
//   実際に書くのは、利用者がその列への書き込みを一度許したものだけ。許した列は結果（output.writes）に残し、
//   計算ブロックと同じ宣言（tableMetaStore.calcWritebacks）としてホストが表へ入れる。
//   Python は押したときしか動かないので、表に入るのは最後の実行の値（表が変わっても自動では計算し直さない）。

import type { TableText } from "../calc/table-scope";
import {
  parsePythonOutput,
  sha256Hex,
  stringifyPythonOutput,
  type PythonOutputWrite,
  type PythonResultWrite,
  type PythonTablesPayload,
} from "../../features/python-block/python";

/** 枠に渡す表の上限: セルの数（全表の合計） */
export const PYTHON_MAX_TABLE_CELLS = 1_000_000;
/** 枠に渡す表の上限: テキストの文字数（全表の合計） */
export const PYTHON_MAX_TABLE_CHARS = 32 * 1024 * 1024;

/** コードが表を使うか（tables の語があるか）。無ければ表は枠に渡さない */
export function usesTables(code: string): boolean {
  return /\btables\b/.test(code);
}

/**
 * 枠に渡す表を作る。上限に収まるぶんだけ入れ、入らなかった表は名前だけ omitted に入れる
 * （Python で読もうとすると「大きすぎる」と分かる例外になる）。コードに名前が出てくる表を先に入れる
 */
export function buildPythonTablesPayload(texts: TableText[], code: string): PythonTablesPayload {
  const mentioned = (t: TableText) => (code.includes(t.name) ? 0 : 1);
  const ordered = [...texts].sort((a, b) => mentioned(a) - mentioned(b));
  const payload: PythonTablesPayload = { tables: [], omitted: [] };
  let cells = 0;
  let chars = 0;
  const picked = new Set<string>();
  for (const t of ordered) {
    const size = t.rows.length * t.headers.length;
    let tableChars = 0;
    for (const row of t.rows) for (const c of row) tableChars += (c ?? "").length;
    if (cells + size > PYTHON_MAX_TABLE_CELLS || chars + tableChars > PYTHON_MAX_TABLE_CHARS) {
      payload.omitted.push(t.name);
      continue;
    }
    cells += size;
    chars += tableChars;
    picked.add(t.name);
  }
  // 並びは文書順に戻す（Python で一覧したときの順）
  for (const t of texts) {
    if (!picked.has(t.name)) continue;
    const columns: PythonTablesPayload["tables"][number]["columns"] = [];
    const seen = new Set<string>();
    t.headers.forEach((header, col) => {
      const name = header.trim();
      // 見出しが空・同名の列は、計算ブロックと同じく読まない（同名は先の列）
      if (!name || seen.has(name)) return;
      seen.add(name);
      const data = t.columns.get(name);
      const numeric = !!data && data.values.some((v) => v !== null);
      columns.push({
        name,
        text: t.rows.map((row) => row[col] ?? ""),
        values: numeric ? data!.values : null,
        ...(data?.unit ? { unit: data.unit } : {}),
      });
    });
    payload.tables.push({ name: t.name, rows: t.rows.map((row) => (row[0] ?? "").trim()), columns });
  }
  return payload;
}

// ── 古さの判定（読んだ表の中身のハッシュ） ──

// 素材由来の大きな表は、行配列の同一性で表ごとのハッシュを覚える（本文を編集するたびに数え直さない）
const tableDigestCache = new WeakMap<object, Map<string, string>>();

async function tableDigest(t: TableText, skipColumns: string[]): Promise<string> {
  const skipKey = JSON.stringify(skipColumns);
  const cached = t.cacheKey ? tableDigestCache.get(t.cacheKey)?.get(skipKey) : undefined;
  if (cached) return cached;
  const skip = new Set(skipColumns);
  const keep = t.headers.map((h) => !skip.has(h.trim()));
  const pick = (row: string[]) => t.headers.map((_, i) => row[i] ?? "").filter((_, i) => keep[i]);
  const digest = await sha256Hex(JSON.stringify([t.name, pick(t.headers), t.rows.map(pick)]));
  if (t.cacheKey) {
    const byKey = tableDigestCache.get(t.cacheKey) ?? new Map<string, string>();
    byKey.set(skipKey, digest);
    tableDigestCache.set(t.cacheKey, byKey);
  }
  return digest;
}

/**
 * 読んだ表の中身のハッシュ。names の表を名前順に数える。skip の列（[表, 列]）は数えない。
 * names のどれかが今の文書に無ければ null（表が消えた・名前が変わった = 古い）
 */
export async function pythonInputsDigest(
  texts: TableText[],
  names: string[],
  skip: [string, string][],
): Promise<string | null> {
  const byName = new Map(texts.map((t) => [t.name, t]));
  const parts: string[] = [];
  for (const name of [...new Set(names)].sort()) {
    const t = byName.get(name);
    if (!t) return null;
    const skipColumns = skip.filter(([table]) => table === name).map(([, column]) => column.trim()).sort();
    parts.push(await tableDigest(t, skipColumns));
  }
  return sha256Hex(parts.join("\n"));
}

// ── 行の構成の印 ──

const fnv1a = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
};

/**
 * 表の行の構成の印: 「行数:行の名前（1 列目）のハッシュ」。
 * 書き込みの値は実行したときの行の順に並んでいるので、行が増減・並べ替えされたら、その値はもう当てられない
 * （当て続けると、値がほかの列とずれ、新しい行に手で入れた値も消える）。印が変わったら書き込みを止める。
 * 1 列目そのものへ書くときは行数だけを見る（書いた値で印が変わらないように）。守りではなく、ずれの検知用
 */
export function pythonRowsSignature(table: Pick<TableText, "headers" | "rows">, column: string): string {
  const count = table.rows.length;
  if ((table.headers[0] ?? "").trim() === column) return `${count}:`;
  return `${count}:${fnv1a(JSON.stringify(table.rows.map((r) => r[0] ?? "")))}`;
}

// ── 書き込みの振り分け ──

/** 許しを待つ書き込み（利用者が「書き込む」を押すまで、表には入らない） */
export type PendingPythonWrite = PythonOutputWrite & { table: string };

export type PythonWriteProblem = {
  table: string;
  column: string;
  /** noTable: その名前の表が無い／noColumn: 本文の表にその列が無い／sourceColumn: データ表の素材の列は書き換えられない */
  reason: "noTable" | "noColumn" | "sourceColumn";
};

const sameTarget = (a: { tableBlockId: string; column: string }, b: { tableBlockId: string; column: string }) =>
  a.tableBlockId === b.tableBlockId && a.column === b.column;

/**
 * 実行が申告した書き込みを振り分ける。
 *  - 既に許した列（approved）宛て → 値を差し替える
 *  - まだ許していない列宛て → pending（利用者に聞く）
 *  - 書けない宛先 → problems（表が無い・列が無い・データ表の素材の列）
 * 今回書かれなかった「許した列」は前の値のまま残す（やめるのは利用者が解除したとき）
 */
export function planPythonWrites(params: {
  writes: PythonResultWrite[];
  tables: TableText[];
  approved: PythonOutputWrite[];
}): { approved: PythonOutputWrite[]; pending: PendingPythonWrite[]; problems: PythonWriteProblem[] } {
  const byName = new Map(params.tables.map((t) => [t.name, t]));
  const approved = params.approved.map((w) => ({ ...w }));
  const pending: PendingPythonWrite[] = [];
  const problems: PythonWriteProblem[] = [];
  for (const w of params.writes) {
    const t = byName.get(w.table);
    if (!t) {
      problems.push({ table: w.table, column: w.column, reason: "noTable" });
      continue;
    }
    if (t.kind === "table") {
      if (!t.headers.some((h) => h.trim() === w.column)) {
        problems.push({ table: w.table, column: w.column, reason: "noColumn" });
        continue;
      }
    } else if ((t.sourceHeaders ?? []).some((h) => h.trim() === w.column)) {
      problems.push({ table: w.table, column: w.column, reason: "sourceColumn" });
      continue;
    }
    const target = { tableBlockId: t.blockId, column: w.column };
    const rows = pythonRowsSignature(t, w.column);
    const hit = approved.find((a) => sameTarget(a, target));
    if (hit) {
      hit.texts = w.texts;
      hit.rows = rows;
    } else pending.push({ ...target, texts: w.texts, rows, table: w.table });
  }
  return { approved, pending, problems };
}

// ── 宣言（ホストが表へ入れる内容） ──

/** 表側の印に出す名前 */
export const PYTHON_WRITER_NAME = "Python";

export type PythonWritebackRequest = Omit<PythonOutputWrite, "rows"> & { calcName: string; source: "python" };

/** 書き込み先ごとの、いまの行の構成の印を引く鍵 */
export const pythonWriteKey = (w: { tableBlockId: string; column: string }): string => JSON.stringify([w.tableBlockId, w.column]);

/**
 * このブロックが宣言する書き込み。同じ表・列へほかのブロックが書いているときは譲る
 * （2 つのブロックが同じ列へ別の値を宣言すると、ホストが交互に書き続けて止まらない）。
 * 計算ブロックには常に譲り、Python どうしはブロック id の小さい方が書く（どちらから見ても同じ結論になる）。
 * currentRows（pythonWriteKey → いまの行の構成の印）を渡すと、実行したときと行の構成が違う書き込みは
 * 宣言しない（paused）。表が見つからないものも同じ
 */
export function pythonWritebackRequests(
  ownBlockId: string,
  writes: PythonOutputWrite[],
  declarations: Record<string, unknown[]> | null | undefined,
  currentRows?: ReadonlyMap<string, string> | null,
): { requests: PythonWritebackRequest[]; yielded: PythonOutputWrite[]; paused: PythonOutputWrite[] } {
  const requests: PythonWritebackRequest[] = [];
  const yielded: PythonOutputWrite[] = [];
  const paused: PythonOutputWrite[] = [];
  for (const w of writes) {
    if (currentRows && currentRows.get(pythonWriteKey(w)) !== w.rows) {
      paused.push(w);
      continue;
    }
    let blocked = false;
    for (const [otherId, list] of Object.entries(declarations ?? {})) {
      if (otherId === ownBlockId) continue;
      for (const raw of list ?? []) {
        const r = raw as { tableBlockId?: unknown; column?: unknown; source?: unknown } | null;
        if (!r || r.tableBlockId !== w.tableBlockId || typeof r.column !== "string" || r.column.trim() !== w.column) continue;
        if (r.source !== "python" || otherId < ownBlockId) blocked = true;
      }
    }
    if (blocked) yielded.push(w);
    else requests.push({ tableBlockId: w.tableBlockId, column: w.column, texts: w.texts, calcName: PYTHON_WRITER_NAME, source: "python" });
  }
  return { requests, yielded, paused };
}

// ── ブロック id の振り直しへの追従（計算ブロックの remap-targets.ts と同じ規則） ──

/**
 * props.output の書き込み先（tableBlockId）を idMap で貼り替えた JSON 文字列。
 * 表が一緒に運ばれた（idMap に載っている）ときだけ貼り替える。変化が無ければ null
 */
export function remapPythonOutputWrites(raw: unknown, idMap: ReadonlyMap<string, string>): string | null {
  const o = parsePythonOutput(raw);
  if (!o?.writes?.length) return null;
  let changed = false;
  const writes = o.writes.map((w) => {
    const next = idMap.get(w.tableBlockId);
    if (!next || next === w.tableBlockId) return w;
    changed = true;
    return { ...w, tableBlockId: next };
  });
  return changed ? stringifyPythonOutput({ ...o, writes }) : null;
}

/** props.output が書き込む先の表の id */
export function pythonOutputWriteTableIds(raw: unknown): string[] {
  return (parsePythonOutput(raw)?.writes ?? []).map((w) => w.tableBlockId);
}
