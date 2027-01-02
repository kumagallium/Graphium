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
  type PythonOutput,
  type PythonOutputTableWrite,
  type PythonOutputWrite,
  type PythonResultTableWrite,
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

type RowsTable = Pick<TableText, "headers" | "rows">;

const hashColumns = (rows: string[][], indexes: number[]): string =>
  fnv1a(JSON.stringify(indexes.length === 1 ? rows.map((r) => r[indexes[0]] ?? "") : rows.map((r) => indexes.map((i) => r[i] ?? ""))));

/** 行のまとまりを、列の値でさらに分ける。groups[i] は行 i の組の番号 */
function splitRows(rows: string[][], groups: number[], column: number): { groups: number[]; count: number } {
  const ids = new Map<string, number>();
  const next = rows.map((r, i) => {
    const key = `${groups[i]}:${r[column] ?? ""}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    return id;
  });
  return { groups: next, count: ids.size };
}

/**
 * 表の行の構成の印。「行数:行を区別する値のハッシュ」で、区別に 1 列目より多くの列が要るとき・
 * 1 列目が使えないときは「行数:ハッシュ:[使った列名]」。
 * 書き込みの値は実行したときの行の順に並んでいるので、行が増減・並べ替えされたら、その値はもう当てられない
 * （当て続けると、値がほかの列とずれ、新しい行に手で入れた値も消える）。印が変わったら書き込みを止める。
 * column（書き込み先）と skip（値が書き換わる列）は使わない。書いた値で印が変わらないように。
 * 表ごとの書き込みは column を null にする（全列が同じ実行の値なので、どの列も使える）。守りではなく、ずれの検知用
 */
export function pythonRowsSignature(table: RowsTable, column: string | null, skip: ReadonlySet<string> = new Set()): string {
  const { rows } = table;
  const names = table.headers.map((h) => h.trim());
  // 名前で引き直すので、同じ見出しは最初の列だけを候補にする
  const usable = names
    .map((_, i) => i)
    .filter((i) => names.indexOf(names[i]) === i && names[i] !== column && !skip.has(names[i]));
  const first = usable[0] === 0;
  const used = first ? [0] : [];
  const start = rows.map(() => 0);
  const full = usable.reduce((s, i) => splitRows(rows, s.groups, i), { groups: start, count: rows.length > 0 ? 1 : 0 });
  let now = used.reduce((s, i) => splitRows(rows, s.groups, i), { groups: start, count: rows.length > 0 ? 1 : 0 });
  for (const i of usable) {
    if (now.count >= full.count) break;
    if (used.includes(i)) continue;
    const next = splitRows(rows, now.groups, i);
    if (next.count > now.count) {
      used.push(i);
      now = next;
    }
  }
  if (first && used.length === 1) return `${rows.length}:${hashColumns(rows, used)}`;
  if (used.length === 0 && names[0] === column) return `${rows.length}:`;
  const hash = used.length > 0 ? hashColumns(rows, used) : "";
  return `${rows.length}:${hash}:${JSON.stringify(used.map((i) => names[i]))}`;
}

/**
 * いまの表の印を、残した印 stored と同じ数え方で出す（stored と同じなら、行の構成は実行したときのまま）。
 * stored の列が今の表に無ければ null
 */
export function pythonRowsCurrent(table: RowsTable, column: string, stored: string): string | null {
  const count = table.rows.length;
  const headers = table.headers.map((h) => h.trim());
  const m = /^\d+:([0-9a-f]*)(?::(\[[\s\S]*\]))?$/.exec(stored);
  if (!m) return null;
  const [, hash, list] = m;
  if (list === undefined) {
    // 名前の無い形は 1 列目（ハッシュが空なら、1 列目そのものへの書き込みで行数だけ）
    if (hash === "") return (headers[0] ?? "") === column ? `${count}:` : null;
    return `${count}:${hashColumns(table.rows, [0])}`;
  }
  let names: unknown;
  try {
    names = JSON.parse(list);
  } catch {
    return null;
  }
  if (!Array.isArray(names)) return null;
  const indexes = names.map((n) => headers.indexOf(n as string));
  if (indexes.includes(-1)) return null;
  const next = indexes.length > 0 ? hashColumns(table.rows, indexes) : "";
  return `${count}:${next}:${JSON.stringify(names)}`;
}

/** 残した印の行の構成が、いまの表のままか */
const rowsMatch = (table: RowsTable, column: string, stored: string): boolean =>
  pythonRowsCurrent(table, column, stored) === stored;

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
  /** いまの書き戻しの宣言（計算ブロックなどが書く列は、行の区別に使わない） */
  declarations?: Record<string, unknown[]> | null;
}): { approved: PythonOutputWrite[]; pending: PendingPythonWrite[]; problems: PythonWriteProblem[] } {
  const byName = new Map(params.tables.map((t) => [t.name, t]));
  const approved = params.approved.map((w) => ({ ...w }));
  const pending: PendingPythonWrite[] = [];
  const problems: PythonWriteProblem[] = [];
  /** この表で値が書き換わる列（今回の実行が書く列・許した列・ほかの宣言の列）。行の区別に使わない */
  const volatileOf = (t: TableText): Set<string> => {
    const out = new Set<string>();
    for (const w of params.writes) if (w.table === t.name) out.add(w.column);
    for (const a of params.approved) if (a.tableBlockId === t.blockId) out.add(a.column);
    for (const list of Object.values(params.declarations ?? {})) {
      for (const raw of list ?? []) {
        const r = raw as { tableBlockId?: unknown; column?: unknown } | null;
        if (r?.tableBlockId === t.blockId && typeof r.column === "string") out.add(r.column.trim());
      }
    }
    return out;
  };
  // 今回書かれなかった許した列も、止まっていないうちに印を数え直す（今回書く列を区別に使っていると、書いた値で止まる）
  for (const a of approved) {
    const t = params.tables.find((x) => x.blockId === a.tableBlockId);
    if (t && rowsMatch(t, a.column, a.rows)) a.rows = pythonRowsSignature(t, a.column, volatileOf(t));
  }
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
    const rows = pythonRowsSignature(t, w.column, volatileOf(t));
    const hit = approved.find((a) => sameTarget(a, target));
    if (hit) {
      hit.texts = w.texts;
      hit.rows = rows;
    } else pending.push({ ...target, texts: w.texts, rows, table: w.table });
  }
  return { approved, pending, problems };
}

// ── 表ごとの書き込みの振り分け ──
//
// tables["名前"] = DataFrame などで、結果をそのまま 1 つの表にする。許した表は、実行のたびに表の中身を
// 見出し + 行で置き換え（view.tsx）、全列を列ごとの書き込みと同じ宣言に載せる（保護・印のため）。

/** 許しを待つ表ごとの書き込み。tableBlockId が null なら、その名前の表はまだ無い（新しい表として下に置く） */
export type PendingPythonTableWrite = PythonResultTableWrite & { tableBlockId: string | null };

export type PythonTableWriteProblem = {
  table: string;
  /** dataTable: データ表（素材の表）は表ごとには書き換えられない／reservedName: 新しい表の名前に使えない名前／nameTaken: 置く直前に同じ名前の表があった */
  reason: "dataTable" | "reservedName" | "nameTaken";
};

/** 新しい表の名前にできない名前（オブジェクトの組み込みの名前と衝突させない） */
export const PYTHON_RESERVED_TABLE_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * 実行が申告した表ごとの書き込みを振り分ける。
 *  - その名前の表がある・既に許した → 中身を差し替える（approved・replaced）
 *  - その名前の表がある・まだ許していない → pending（利用者に聞く）
 *  - その名前の表が無い → pending（tableBlockId は null。許すと下に新しい表を置く）
 *  - データ表 → problems
 * replaced は今回の実行で差し替えたもの（表の中身を置き換えるのはこれだけ。今回書かれなかった許した表は触らない）
 */
export function planPythonTableWrites(params: {
  tableWrites: PythonResultTableWrite[];
  tables: TableText[];
  approved: PythonOutputTableWrite[];
}): {
  approved: PythonOutputTableWrite[];
  replaced: PythonOutputTableWrite[];
  pending: PendingPythonTableWrite[];
  problems: PythonTableWriteProblem[];
} {
  const byName = new Map(params.tables.map((t) => [t.name, t]));
  const approved = params.approved.map((w) => ({ ...w }));
  const replaced: PythonOutputTableWrite[] = [];
  const pending: PendingPythonTableWrite[] = [];
  const problems: PythonTableWriteProblem[] = [];
  for (const w of params.tableWrites) {
    const t = byName.get(w.table);
    if (!t) {
      if (PYTHON_RESERVED_TABLE_NAMES.has(w.table)) problems.push({ table: w.table, reason: "reservedName" });
      else pending.push({ ...w, tableBlockId: null });
      continue;
    }
    if (t.kind !== "table") {
      problems.push({ table: w.table, reason: "dataTable" });
      continue;
    }
    const hit = approved.find((a) => a.tableBlockId === t.blockId);
    if (hit) {
      hit.headers = w.headers;
      hit.rows = w.rows;
      replaced.push(hit);
    } else pending.push({ ...w, tableBlockId: t.blockId });
  }
  return { approved, replaced, pending, problems };
}

/**
 * 表ごとの書き込みを、全列ぶんの列ごとの書き込みに開く（宣言・行の構成の印・保護は、列ごとの仕組みをそのまま使う）。
 * 行の構成の印は、置き換えたあとの表のもの（表が結果と合わなくなったら paused になる）
 */
export function tableWriteAsColumnWrites(w: PythonOutputTableWrite): PythonOutputWrite[] {
  // 全列が同じ実行の値なので、印は全列で同じ（1 列目も並べ替えで止まる）
  const rows = pythonRowsSignature({ headers: w.headers, rows: w.rows }, null);
  return w.headers.map((column, col) => ({
    tableBlockId: w.tableBlockId,
    column,
    texts: w.rows.map((r) => r[col] ?? ""),
    rows,
  }));
}

/** 残した結果が宣言する書き込みの全部（列ごと + 表ごとを開いたもの） */
export function pythonOutputColumnWrites(output: Pick<PythonOutput, "writes" | "tableWrites"> | null | undefined): PythonOutputWrite[] {
  return [...(output?.writes ?? []), ...(output?.tableWrites ?? []).flatMap(tableWriteAsColumnWrites)];
}

/** ブロックの下の「書き込み先」の 1 個ぶん */
export type PythonWriteChip = {
  key: string;
  /** table: 表ごと／columns: 同じ表の 3 列以上をまとめた 1 個／column: 1 列 */
  kind: "table" | "columns" | "column";
  tableBlockId: string;
  columns: string[];
};

/** 同じ表の列ごとの書き込みを、この列数以上ならチップ 1 個にまとめる */
export const PYTHON_CHIP_GROUP_MIN = 3;

/** 書き込み先のチップ。表ごと → 1 個、同じ表の列が 3 列以上 → 1 個にまとめ、それ以外は 1 列 1 個（先に出てきた順） */
export function pythonWriteChips(writes: PythonOutputWrite[], tableWrites: PythonOutputTableWrite[]): PythonWriteChip[] {
  const chips: PythonWriteChip[] = [];
  const byTable = new Map<string, string[]>();
  for (const w of writes) byTable.set(w.tableBlockId, [...(byTable.get(w.tableBlockId) ?? []), w.column]);
  const done = new Set<string>();
  for (const w of writes) {
    const columns = byTable.get(w.tableBlockId) ?? [];
    if (columns.length >= PYTHON_CHIP_GROUP_MIN) {
      if (done.has(w.tableBlockId)) continue;
      done.add(w.tableBlockId);
      chips.push({ key: `columns:${w.tableBlockId}`, kind: "columns", tableBlockId: w.tableBlockId, columns });
    } else chips.push({ key: `column:${w.tableBlockId}:${w.column}`, kind: "column", tableBlockId: w.tableBlockId, columns: [w.column] });
  }
  for (const w of tableWrites) chips.push({ key: `table:${w.tableBlockId}`, kind: "table", tableBlockId: w.tableBlockId, columns: w.headers });
  return chips;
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
  if (!o?.writes?.length && !o?.tableWrites?.length) return null;
  let changed = false;
  const remap = <T extends { tableBlockId: string }>(w: T): T => {
    const next = idMap.get(w.tableBlockId);
    if (!next || next === w.tableBlockId) return w;
    changed = true;
    return { ...w, tableBlockId: next };
  };
  const writes = o.writes?.map(remap);
  const tableWrites = o.tableWrites?.map(remap);
  return changed ? stringifyPythonOutput({ ...o, ...(writes ? { writes } : {}), ...(tableWrites ? { tableWrites } : {}) }) : null;
}

/**
 * 表の中身をほかから入れ替えたあと（変更の提案の取り込みなど）の props.output。残した書き込みの値を、
 * 渡した表のいまの中身に合わせる（宣言は開いている間ずっと当て続けるので、前の値のままだと入れ直してしまう）。
 * 合わせるのは、行の構成が、この結果を出した実行のときのままの書き込みだけ（ran は、同じ結果をほかで出した
 * ときの props.output。そちらの行の構成も当たるものとする）。行が変わったものは今までどおり止まり、実行し直す案内が出る。
 * 残せる形に収まらない書き込みは外す（次に実行したときに聞き直す）。変化が無ければ null
 */
export function syncPythonOutputWrites(raw: unknown, tables: readonly TableText[], ran?: unknown): string | null {
  const o = parsePythonOutput(raw);
  if (!o) return null;
  const { writes = [], tableWrites = [], ...rest } = o;
  const byId = new Map(tables.map((t) => [t.blockId, t]));
  const ranRows = new Map(pythonOutputColumnWrites(parsePythonOutput(ran)).map((w) => [pythonWriteKey(w), w.rows]));
  /** いまの表に当たる印（残した印、無ければ ran の実行のときの印） */
  const matchedRows = (t: TableText, w: PythonOutputWrite): string | undefined =>
    [w.rows, ranRows.get(pythonWriteKey(w))].find((rows) => rows !== undefined && rowsMatch(t, w.column, rows));
  /** この書き込みが止まらずに当たる表 */
  const liveTable = (w: PythonOutputWrite): TableText | undefined => {
    const t = byId.get(w.tableBlockId);
    return t && matchedRows(t, w) !== undefined ? t : undefined;
  };
  const columnOf = (t: TableText, name: string) => t.headers.findIndex((h) => h.trim() === name);
  const build = (w: PythonOutputWrite[], tw: PythonOutputTableWrite[]) =>
    stringifyPythonOutput({ ...rest, ...(w.length > 0 ? { writes: w } : {}), ...(tw.length > 0 ? { tableWrites: tw } : {}) });
  /** 保存形。読み直して同じ値に戻らない形（長すぎるセルなど）なら null */
  const buildIfReadable = (w: PythonOutputWrite[], tw: PythonOutputTableWrite[]): string | null => {
    const next = build(w, tw);
    const back = parsePythonOutput(next);
    return back && stringifyPythonOutput(back) === next ? next : null;
  };
  const synced = writes.map((w) => {
    const t = liveTable(w);
    const col = t ? columnOf(t, w.column) : -1;
    return t && col >= 0 ? { ...w, texts: t.rows.map((r) => r[col] ?? ""), rows: matchedRows(t, w)! } : w;
  });
  const syncedTables = tableWrites.map((w) => {
    // 行の数と 1 列目の見出しが同じなら、1 列目の値が変わっていても、表のいまの中身に合わせる
    const live = byId.get(w.tableBlockId);
    const sameShape = live && live.rows.length === w.rows.length && live.headers[0]?.trim() === w.headers[0];
    const t = sameShape ? live : tableWriteAsColumnWrites(w).map(liveTable).find(Boolean);
    if (!t) return w;
    const cols = w.headers.map((h) => columnOf(t, h));
    return { ...w, rows: t.rows.map((r, i) => cols.map((col, c) => (col >= 0 ? r[col] : w.rows[i]?.[c]) ?? "")) };
  });
  const outside = (w: { tableBlockId: string }) => !byId.has(w.tableBlockId);
  const kept =
    buildIfReadable(synced, syncedTables) ??
    // 残せないものだけを外す。合わせて上限を超えるなら、渡した表の分をまとめて外す
    buildIfReadable(synced.filter((w) => buildIfReadable([w], [])), syncedTables.filter((w) => buildIfReadable([], [w]))) ??
    build(writes.filter(outside), tableWrites.filter(outside));
  return kept === raw ? null : kept;
}

/** props.output が書き込む先の表の id */
export function pythonOutputWriteTableIds(raw: unknown): string[] {
  const o = parsePythonOutput(raw);
  return [...(o?.writes ?? []), ...(o?.tableWrites ?? [])].map((w) => w.tableBlockId);
}
