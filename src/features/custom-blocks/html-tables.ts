// カスタムブロック（自作の HTML）に、同じノートの表を渡す（純ロジック）
//
// 渡す表は利用者が見出しの「表を渡す」で選んだものだけ（最大 3 つ）。
// 選びは props.htmlTables に {"v":1,"noteId","sha","ids"} の JSON 文字列で持ち、「このノート × この HTML」に結ぶ:
// noteId が開いているノートの id と、sha が枠へ読み込んだ HTML 本文の sha256 と一致するときだけ有効。
// 共有から複製・テンプレート挿入（ノート id が変わる）、HTML の差し替え・書き換え（sha が変わる）で自動的に外れる。
// HTML へは ui/notifications/tool-input の arguments.graphiumTables に [{ name, columns, rows, truncated? }] で渡す。
// 表の中身はブロックに保存しない（選んだ表の id だけを持つ）。
// 表を渡しているブロックからは、リンクを開かせない（decideOpenLink）。

/** 渡せる表の数 */
export const HTML_TABLES_MAX = 3;
/** HTML へ渡す入力の予約キー */
export const GRAPHIUM_TABLES_KEY = "graphiumTables";
/** 1 つの表で渡す行・列・セルの文字数の上限 */
export const TABLES_MAX_ROWS = 2000;
export const TABLES_MAX_COLUMNS = 50;
export const TABLES_MAX_CELL_CHARS = 1000;
/** props.htmlTables の文字数の上限（他人のノートから来うる値なので、読む前に切る） */
const MAX_PROP_CHARS = 2000;
/** 3 つの表を合わせたセルの文字数の上限（枠への 1 回の送信を重くしない） */
export const TABLES_MAX_TOTAL_CHARS = 1_000_000;

/** 選びが結ばれる先: 開いているノートの id と、読み込んだ HTML 本文の sha256（どちらか欠ければ選びは無効） */
export type HtmlTablesBinding = { noteId: string | null | undefined; sha: string | null | undefined };

const bound = (b: HtmlTablesBinding): b is { noteId: string; sha: string } =>
  typeof b.noteId === "string" && b.noteId !== "" && typeof b.sha === "string" && b.sha !== "";

/**
 * 選んだ表の id を props.htmlTables から読む。
 * 壊れた値・旧形式（配列だけ）・ノート id か HTML の sha が合わないものは「選んでいない」。重複は除き、3 つまで
 */
export function parseHtmlTables(v: unknown, binding: HtmlTablesBinding): string[] {
  if (!bound(binding)) return [];
  if (typeof v !== "string" || v === "" || v.length > MAX_PROP_CHARS) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(v);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const o = parsed as { v?: unknown; noteId?: unknown; sha?: unknown; ids?: unknown };
  if (o.v !== 1 || o.noteId !== binding.noteId || o.sha !== binding.sha || !Array.isArray(o.ids)) return [];
  const ids: string[] = [];
  for (const id of o.ids) {
    if (typeof id !== "string" || id === "" || id.length > 200 || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= HTML_TABLES_MAX) break;
  }
  return ids;
}

/** 選んだ表の id を props.htmlTables に書く形にする（無ければ・結び先が分からなければ ""。3 つを超える分は捨てる） */
export function stringifyHtmlTables(ids: string[], binding: HtmlTablesBinding): string {
  const list = [...new Set(ids)].slice(0, HTML_TABLES_MAX);
  if (list.length === 0 || !bound(binding)) return "";
  return JSON.stringify({ v: 1, noteId: binding.noteId, sha: binding.sha, ids: list });
}

/**
 * 表を渡していた枠が、渡さなくなったか。そうなら枠を作り直す
 * （表を覚えたままの画面に、リンクを開ける状態を渡さない）
 */
export function shouldRebuildFrame(wasPassing: boolean, isPassing: boolean): boolean {
  return wasPassing && !isPassing;
}

/** 渡す表の 1 件（セルは文字列。切ったら truncated: true） */
export type GraphiumTable = { name: string; columns: string[]; rows: string[][]; truncated?: true };

/** 表の読み取り結果（ノートの表を 1 件ぶん。data が null は読めなかった） */
export type TableSource = { id: string; name: string; data: { headers: string[]; rows: string[][] } | null };

const cutCell = (v: unknown): { text: string; cut: boolean } => {
  const s = typeof v === "string" ? v : v == null ? "" : String(v);
  return s.length > TABLES_MAX_CELL_CHARS ? { text: s.slice(0, TABLES_MAX_CELL_CHARS), cut: true } : { text: s, cut: false };
};

/** 1 つの表を、渡す形にする（行・列・セルの上限と、全体の文字数の残り budget で切る） */
export function toGraphiumTable(
  name: string,
  data: { headers: string[]; rows: string[][] },
  budget: { left: number } = { left: TABLES_MAX_TOTAL_CHARS },
): GraphiumTable {
  let truncated = false;
  const colCount = Math.min(data.headers.length, TABLES_MAX_COLUMNS);
  if (data.headers.length > TABLES_MAX_COLUMNS) truncated = true;
  const columns: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const { text, cut } = cutCell(data.headers[c]);
    columns.push(text);
    budget.left -= text.length;
    if (cut) truncated = true;
  }
  if (data.rows.length > TABLES_MAX_ROWS) truncated = true;
  const rows: string[][] = [];
  for (const row of data.rows.slice(0, TABLES_MAX_ROWS)) {
    // 全体の上限を超えたら、これ以降の行は渡さない
    if (budget.left <= 0) {
      truncated = true;
      break;
    }
    if (row.length > TABLES_MAX_COLUMNS) truncated = true;
    const out: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const { text, cut } = cutCell(row[c]);
      out.push(text);
      budget.left -= text.length;
      if (cut) truncated = true;
    }
    rows.push(out);
  }
  return { name, columns, rows, ...(truncated ? { truncated: true as const } : {}) };
}

/**
 * 選んだ id の順に、渡す表を作る。ノートから消えた（読めなかった）表は黙って渡さず、数だけ missing に数える
 */
export function buildGraphiumTables(ids: string[], sources: TableSource[]): { tables: GraphiumTable[]; missing: number } {
  const tables: GraphiumTable[] = [];
  const budget = { left: TABLES_MAX_TOTAL_CHARS };
  let missing = 0;
  for (const id of ids.slice(0, HTML_TABLES_MAX)) {
    const src = sources.find((s) => s.id === id);
    if (!src || !src.data) {
      missing += 1;
      continue;
    }
    tables.push(toGraphiumTable(src.name, src.data, budget));
  }
  return { tables, missing };
}

/**
 * 残した入力に、渡す表を予約キーで足す。作者が同じ名前の入力を使っていたら上書きせず、衝突として知らせる
 * （その場合、表は渡らない。作者の入力を壊さないほうを選ぶ）
 */
export function withGraphiumTables(
  input: Record<string, unknown>,
  tables: GraphiumTable[] | undefined,
): { args: Record<string, unknown>; conflict: boolean } {
  if (tables === undefined) return { args: input, conflict: false };
  if (Object.prototype.hasOwnProperty.call(input, GRAPHIUM_TABLES_KEY)) return { args: input, conflict: true };
  return { args: { ...input, [GRAPHIUM_TABLES_KEY]: tables }, conflict: false };
}

/** 画面が知らせた input から、予約キー（表の中身）を落とす。表をブロックに重複して保存しない */
export function stripGraphiumTables(input: Record<string, unknown>): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(input, GRAPHIUM_TABLES_KEY)) return input;
  const { [GRAPHIUM_TABLES_KEY]: _dropped, ...rest } = input;
  return rest;
}

/**
 * 画面がリンクを開こうとしたときの判定。http/https だけ。
 * 表を渡しているブロックは、開かせない（表の中身が URL に混ざって外へ出るのを止める）
 */
export function decideOpenLink(
  url: string,
  tablesPassed: boolean,
): { ok: true; url: string } | { ok: false; reason: "tables" | "invalid" } {
  if (tablesPassed) return { ok: false, reason: "tables" };
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "invalid" };
    return { ok: true, url: u.toString() };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
