// Python ブロックの決め事（純ロジック）
//
// 枠は /python-sandbox（隔離ページ。sandbox="allow-scripts" のみ）。親は ready を受けて code を 1 回渡し、
// 枠からは進行（graphium:python-status）と結果（graphium:python-result）だけを受ける。
// 結果は他人のノートや枠の中から来うる値なので、型と上限を検証してから描く。出力はブロックに保存しない。

import { sandboxPageUrl } from "../mcp-apps/sandbox";

/** 親 → 枠（コードを 1 回だけ渡す） */
export const PYTHON_RUN_TYPE = "graphium:python-run";
/** 枠 → 親（結果） */
export const PYTHON_RESULT_TYPE = "graphium:python-result";
/** 枠 → 親（進行） */
export const PYTHON_STATUS_TYPE = "graphium:python-status";

export type PythonPhase = "loading-runtime" | "loading-packages" | "running";
const PHASES: readonly PythonPhase[] = ["loading-runtime", "loading-packages", "running"];

/** コードの大きさの上限（文字数）。他人のノートから来うるので切る */
export const PYTHON_MAX_CODE_CHARS = 200 * 1024;
/** 実行の時間切れ（ms）。超えたら枠ごと外す（Worker が止まる） */
export const PYTHON_RUN_TIMEOUT_MS = 60_000;
/** 隔離ページからの ready を待つ上限（ms）。来なければ「隔離ページに届かない環境」とみなす */
export const PYTHON_READY_TIMEOUT_MS = 5000;

/** 出力の上限: 図 8 枚・1 枚 2 MB・テキスト合計 200 KB（枠の側と同じ値で、親でも検証する） */
export const PYTHON_MAX_IMAGES = 8;
export const PYTHON_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const PYTHON_MAX_TEXT_CHARS = 200 * 1024;
const MAX_ERROR_CHARS = 20_000;
const MAX_REPR_CHARS = 4000;

/** 空のブロックに入れる例 */
export const PYTHON_EXAMPLE = "import numpy as np\nprint(np.arange(5).sum())";

/** 枠に読み込む隔離ページの URL（sandboxSrc と同じ規則。クエリは付けない） */
export function pythonSandboxSrc(): string {
  return sandboxPageUrl("/python-sandbox");
}

/** props から code を読む（文字列でなければ空・上限で切る） */
export function pythonCodeOf(props: { code?: unknown } | null | undefined): string {
  const code = props?.code;
  return typeof code === "string" ? code.slice(0, PYTHON_MAX_CODE_CHARS) : "";
}

/** 実行で読み込んだパッケージ（名前と版。版は取れなければ空） */
export type PythonPackage = { name: string; version: string };

export type PythonResult = {
  stdout: string;
  stderr: string;
  /** 検証に通った base64（PNG）だけ */
  images: string[];
  /** その実行で読み込んだパッケージ（検証済み。無ければ空） */
  packages: PythonPackage[];
  /** コードが直接 import したパッケージの名前（検証済み。依存は含まない。無ければ空） */
  imported: string[];
  /** コードが import したのに読み込めなかったパッケージの名前（検証済み。無ければ付けない） */
  missing?: string[];
  error?: string;
  repr?: string;
  /** コードが読んだ表の名前（検証済み。枠の中のコードが申告した値） */
  reads?: string[];
  /** コードが表の列へ書こうとした内容（検証済み。実際に書くかは親が決める） */
  writes?: PythonResultWrite[];
};

const BASE64_RE = /^[A-Za-z0-9+/=]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

/** 画像の幅・高さの上限と、画素数の上限（小さな PNG で巨大な画像を作らせない） */
export const PYTHON_MAX_IMAGE_SIDE = 4096;
export const PYTHON_MAX_IMAGE_PIXELS = 16 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 先頭 24 バイト（署名 8 + IHDR の長さ・種類・幅・高さ）を復号する。復号できなければ null */
function pngHeader(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.slice(0, 32));
    if (bin.length < 24) return null;
    return Uint8Array.from(bin.slice(0, 24), (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

/** 画像の base64 として描いてよいか: 文字種・大きさ・PNG の署名と IHDR の幅・高さ（各 4096 以下・16M 画素以下） */
export function isValidImageBase64(v: unknown): v is string {
  if (typeof v !== "string" || v.length === 0 || !BASE64_RE.test(v)) return false;
  // base64 は 4 文字で 3 バイト。デコード後が 2 MB を超えるものは捨てる
  if (Math.floor((v.length * 3) / 4) > PYTHON_MAX_IMAGE_BYTES) return false;
  const h = pngHeader(v);
  if (!h) return false;
  if (PNG_SIGNATURE.some((x, i) => h[i] !== x)) return false;
  // 先頭のチャンクは IHDR（長さ 13・種類 "IHDR"）
  const view = new DataView(h.buffer);
  if (view.getUint32(8) !== 13 || String.fromCharCode(h[12], h[13], h[14], h[15]) !== "IHDR") return false;
  const w = view.getUint32(16);
  const ht = view.getUint32(20);
  if (w < 1 || ht < 1 || w > PYTHON_MAX_IMAGE_SIDE || ht > PYTHON_MAX_IMAGE_SIDE) return false;
  return w * ht <= PYTHON_MAX_IMAGE_PIXELS;
}

function textOf(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

/** 枠からの結果を検証する。種類・token が合わなければ null。値は上限で切る・不正な画像は捨てる */
export function parsePythonResult(data: unknown, token: string): PythonResult | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.type !== PYTHON_RESULT_TYPE || d.token !== token) return null;
  // テキストは stdout・stderr 合わせて上限まで
  const stdout = textOf(d.stdout, PYTHON_MAX_TEXT_CHARS);
  const stderr = textOf(d.stderr, PYTHON_MAX_TEXT_CHARS - stdout.length);
  const images: string[] = [];
  if (Array.isArray(d.images)) {
    for (const img of d.images) {
      if (images.length >= PYTHON_MAX_IMAGES) break;
      if (isValidImageBase64(img)) images.push(img);
    }
  }
  const result: PythonResult = { stdout, stderr, images, packages: parsePackages(d.packages), imported: parseImported(d.imported) };
  const missing = parseImported(d.missing);
  if (missing.length > 0) result.missing = missing;
  if (typeof d.error === "string" && d.error) result.error = d.error.slice(0, MAX_ERROR_CHARS);
  if (typeof d.repr === "string" && d.repr) result.repr = d.repr.slice(0, MAX_REPR_CHARS);
  const reads = parsePythonReads(d.reads);
  if (reads.length > 0) result.reads = reads;
  const writes = parsePythonResultWrites(d.writes);
  if (writes.length > 0) result.writes = writes;
  return result;
}

// ---- 表とのやりとり（読んだ表・書き込み）の検証 ----
//
// どれも枠の中のコード（他人のノートのコードでありうる）が決められる値なので、形と上限を確かめ、
// 外れたものは捨てる。書き込みの文字は、表のセルにそのまま入るので制御文字を空白にする。

/** 1 回の実行で書ける列の数 */
export const PYTHON_MAX_WRITES = 20;
/** 1 列に書ける行の数 */
export const PYTHON_MAX_WRITE_ROWS = 50_000;
/** 1 セルに書ける文字数 */
export const PYTHON_MAX_WRITE_CELL_CHARS = 2000;
/** 書き込み全体（全列の合計）の文字数 */
export const PYTHON_MAX_WRITE_TOTAL_CHARS = 200 * 1024;
/** 表・列の名前の長さ */
export const PYTHON_MAX_NAME_CHARS = 200;
/** 読んだ表として覚える数 */
export const PYTHON_MAX_READS = 200;

/** 枠が申告した書き込み（表は名前で指す） */
export type PythonResultWrite = { table: string; column: string; texts: string[] };
/** ノートに残す書き込み（表はブロックの id で指す。名前は表の増減や改名でずれるため） */
export type PythonOutputWrite = {
  tableBlockId: string;
  column: string;
  texts: string[];
  /** 実行したときの表の行の構成の印（行数:行の名前のハッシュ）。いまの表と違えば、この値は当てない */
  rows: string;
};
/** 残した結果が読んだ表（古さの判定に使う） */
export type PythonOutputInputs = {
  /** 読んだ表の中身のハッシュ（skip の列を除く） */
  sha256: string;
  /** 読んだ表の名前 */
  tables: string[];
  /** ハッシュから除いた列（[表の名前, 列の名前]）。自分が書いた列を入れると、書いた直後に「古い」になるため */
  skip: [string, string][];
};

/**
 * 親 → 枠に渡す表（「実行」を押した時点の写し）。列は見出しの順。
 * values は数として読めるセルが 1 つでもある列だけ（読めないセルは null）。text は常にセルの文字のまま
 */
export type PythonTablesPayload = {
  tables: {
    name: string;
    /** 行の名前（1 列目の文字） */
    rows: string[];
    columns: { name: string; text: string[]; values: (number | null)[] | null; unit?: string }[];
  }[];
  /** 大きすぎて渡さなかった表の名前 */
  omitted: string[];
};

/** 制御文字・行の区切り（セルや名前に入れない） */
function isControlCode(code: number): boolean {
  return code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029;
}

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (isControlCode(s.charCodeAt(i))) return true;
  return false;
}

/** セルに入れる文字: 制御文字・改行を空白にし、上限で切る */
export function cleanCellText(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.slice(0, PYTHON_MAX_WRITE_CELL_CHARS);
  if (!hasControl(s)) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) out += isControlCode(s.charCodeAt(i)) ? " " : s[i];
  return out;
}

/** 表・列の名前として受ける形（空でない・長すぎない・制御文字なし） */
export function isTableOrColumnName(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "" && v.length <= PYTHON_MAX_NAME_CHARS && !hasControl(v);
}

/** 書き込みの文字の並びを検証する。配列でない・行が多すぎる・文字列でない値があるときは null */
function parseWriteTexts(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > PYTHON_MAX_WRITE_ROWS) return null;
  // 添字で回す（every / map は穴あき配列の穴を飛ばすので、穴が検証を通ってしまう。
  // 穴は保存時に null になり、読み直したとき output ごと読めなくなる）
  const out: string[] = [];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (typeof x !== "string") return null;
    out.push(cleanCellText(x));
  }
  return out;
}

// JSON にしたときの長さで数える（引用符・区切り・エスケープ込み）。短い値が何万行もあるときも、
// 引用符や \ が多い値でも、保存形の上限を超えないように
const totalChars = (texts: string[]): number => {
  let n = 0;
  for (const s of texts) n += JSON.stringify(s).length + 1;
  return n;
};

/** 書き込みを、数と合計の上限に収まるところまで残す（先のものを優先）。収まらなかったものは dropped */
export function fitPythonWrites<T extends { texts: string[] }>(writes: T[]): { kept: T[]; dropped: T[] } {
  const kept: T[] = [];
  const dropped: T[] = [];
  let chars = 0;
  for (const w of writes) {
    const size = totalChars(w.texts);
    if (kept.length >= PYTHON_MAX_WRITES || chars + size > PYTHON_MAX_WRITE_TOTAL_CHARS) {
      dropped.push(w);
      continue;
    }
    chars += size;
    kept.push(w);
  }
  return { kept, dropped };
}

/** 枠が申告した「読んだ表」。名前の形に合うものだけ・重複なし・上限まで */
export function parsePythonReads(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  // 先頭だけを見る（枠が巨大な配列を返しても、全部は走査しない）
  for (const n of v.slice(0, PYTHON_MAX_READS * 4)) {
    if (out.length >= PYTHON_MAX_READS) break;
    if (isTableOrColumnName(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** 枠が申告した書き込み。形の合わないもの・上限を超えるぶんは捨てる（同じ表・列は後のものが勝つ） */
export function parsePythonResultWrites(v: unknown): PythonResultWrite[] {
  if (!Array.isArray(v)) return [];
  const byKey = new Map<string, PythonResultWrite>();
  for (const w of v.slice(0, PYTHON_MAX_WRITES * 4)) {
    const r = w as Record<string, unknown> | null;
    if (!r || typeof r !== "object" || !isTableOrColumnName(r.table) || !isTableOrColumnName(r.column)) continue;
    const texts = parseWriteTexts(r.texts);
    if (!texts) continue;
    const write = { table: r.table, column: r.column.trim(), texts };
    const key = JSON.stringify([write.table, write.column]);
    byKey.delete(key);
    byKey.set(key, write);
  }
  const out: PythonResultWrite[] = [];
  let chars = 0;
  for (const w of byKey.values()) {
    if (out.length >= PYTHON_MAX_WRITES) break;
    const size = totalChars(w.texts);
    if (chars + size > PYTHON_MAX_WRITE_TOTAL_CHARS) continue;
    chars += size;
    out.push(w);
  }
  return out;
}

const BLOCK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
/** 行の構成の印（行数:行の名前のハッシュ）。blocks/python/tables.ts の pythonRowsSignature が作る */
const ROWS_SIGNATURE_RE = /^\d{1,7}:[0-9a-f]{0,8}$/;

/** 残した書き込み（output.writes）。1 つでも形が違えば null（呼び出し側は output ごと読まない） */
function parseOutputWrites(v: unknown): PythonOutputWrite[] | null {
  if (!Array.isArray(v) || v.length > PYTHON_MAX_WRITES) return null;
  const out: PythonOutputWrite[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (const w of v) {
    const r = w as Record<string, unknown> | null;
    if (!r || typeof r !== "object") return null;
    if (typeof r.tableBlockId !== "string" || !BLOCK_ID_RE.test(r.tableBlockId) || !isTableOrColumnName(r.column)) return null;
    if (typeof r.rows !== "string" || !ROWS_SIGNATURE_RE.test(r.rows)) return null;
    const texts = parseWriteTexts(r.texts);
    if (!texts) return null;
    const column = r.column.trim();
    const key = JSON.stringify([r.tableBlockId, column]);
    if (seen.has(key)) return null;
    seen.add(key);
    chars += totalChars(texts);
    if (chars > PYTHON_MAX_WRITE_TOTAL_CHARS) return null;
    out.push({ tableBlockId: r.tableBlockId, column, texts, rows: r.rows });
  }
  return out;
}

/** 残した「読んだ表」（output.inputs）。形が違えば null（呼び出し側は output ごと読まない） */
function parseOutputInputs(v: unknown): PythonOutputInputs | null {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  if (typeof r.sha256 !== "string" || !SHA256_RE.test(r.sha256)) return null;
  if (!Array.isArray(r.tables) || r.tables.length > PYTHON_MAX_READS || !r.tables.every(isTableOrColumnName)) return null;
  if (!Array.isArray(r.skip) || r.skip.length > PYTHON_MAX_WRITES) return null;
  const skip: [string, string][] = [];
  for (const pair of r.skip as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isTableOrColumnName(pair[0]) || !isTableOrColumnName(pair[1])) return null;
    skip.push([pair[0], pair[1]]);
  }
  return { sha256: r.sha256, tables: [...(r.tables as string[])], skip };
}

/** 枠からの進行を検証する。合わなければ null */
export function parsePythonStatus(data: unknown, token: string): PythonPhase | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.type !== PYTHON_STATUS_TYPE || d.token !== token) return null;
  return PHASES.includes(d.phase as PythonPhase) ? (d.phase as PythonPhase) : null;
}

/** 導入の状態（GET /api/python-runtime/status） */
export type PythonRuntimeState = {
  installed: boolean;
  installing: boolean;
  progress: { received: number; total: number } | null;
  error: string | null;
  version: string;
};

/** 状態の応答を検証して取り出す（形が違えば null） */
export function parseRuntimeState(v: unknown): PythonRuntimeState | null {
  const d = v as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || typeof d.installed !== "boolean" || typeof d.installing !== "boolean") return null;
  const p = d.progress as { received?: unknown; total?: unknown } | null;
  const progress =
    p && typeof p.received === "number" && typeof p.total === "number" ? { received: p.received, total: p.total } : null;
  return {
    installed: d.installed,
    installing: d.installing,
    progress,
    error: typeof d.error === "string" ? d.error : null,
    version: typeof d.version === "string" ? d.version : "",
  };
}

// ---- パッケージの検証 ----

export const PYTHON_MAX_PACKAGES = 100;
const PACKAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PACKAGE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9.+!_-]{0,63}$/;

function isPackage(v: unknown): v is PythonPackage {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== "object") return false;
  if (typeof p.name !== "string" || !PACKAGE_NAME_RE.test(p.name)) return false;
  // 版は空（lock から取れなかった）でもよい。あれば文字種を確かめる
  return typeof p.version === "string" && (p.version === "" || PACKAGE_VERSION_RE.test(p.version));
}

/** 枠から来た「直接 import したパッケージ名」を検証する。名前の形の合わないものは捨て、重複を除き、100 件で切る */
export function parseImported(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const n of v) {
    if (out.length >= PYTHON_MAX_PACKAGES) break;
    if (typeof n === "string" && PACKAGE_NAME_RE.test(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** 枠から来たパッケージの一覧を検証する。形の合わないものは捨て、上限で切る */
export function parsePackages(v: unknown): PythonPackage[] {
  if (!Array.isArray(v)) return [];
  const out: PythonPackage[] = [];
  for (const p of v) {
    if (out.length >= PYTHON_MAX_PACKAGES) break;
    if (isPackage(p)) out.push({ name: p.name, version: p.version });
  }
  return out;
}

// ---- 残した結果（props.output） ----

/** 残した結果の保存形の版 */
export const PYTHON_OUTPUT_VERSION = 1;
/** props.output（JSON 文字列）全体の上限（文字数）。他人のノートから来うるので、超えたら読まない */
export const PYTHON_OUTPUT_MAX_JSON_CHARS = 512 * 1024;

export type PythonOutputImage = { fileId: string; width: number; height: number };

/** ノートに残す実行結果（props.output の中身）。図は base64 で抱えず、素材の fileId で指す */
export type PythonOutput = {
  v: 1;
  ranAt: string;
  codeSha256: string;
  /** 例: "pyodide 314.0.8" */
  runtime: string;
  packages: PythonPackage[];
  /** コードが直接 import したパッケージの名前（packages の中の名前。無い旧形式も受ける） */
  imported?: string[];
  stdout: string;
  stderr: string;
  repr: string;
  error: string;
  images: PythonOutputImage[];
  /** その実行が読んだ表（読まなければ無い。無い旧形式も受ける） */
  inputs?: PythonOutputInputs;
  /** 表の列への書き込み（利用者が許した列だけ。無ければ無い） */
  writes?: PythonOutputWrite[];
};

const RUNTIME_RE = /^pyodide [A-Za-z0-9][A-Za-z0-9.+-]{0,31}$/;
// 素材の id（アップロード時に付く id。区切りや空白を含まない文字だけ）
const FILE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:@=-]{0,199}$/;

const isInt = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/**
 * props.output を検証して取り出す。空・JSON でない・形が違う・知らない v・上限超えは null（表示しない）。
 * 他人のノートから来うる値なので、切って使うのでなく、外れたら丸ごと読まない
 */
export function parsePythonOutput(raw: unknown): PythonOutput | null {
  if (typeof raw !== "string" || raw === "" || raw.length > PYTHON_OUTPUT_MAX_JSON_CHARS) return null;
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = d as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || Array.isArray(o) || o.v !== PYTHON_OUTPUT_VERSION) return null;
  if (typeof o.ranAt !== "string" || o.ranAt.length > 40 || !Number.isFinite(Date.parse(o.ranAt))) return null;
  if (typeof o.codeSha256 !== "string" || !SHA256_RE.test(o.codeSha256)) return null;
  if (typeof o.runtime !== "string" || !RUNTIME_RE.test(o.runtime)) return null;
  for (const k of ["stdout", "stderr", "repr", "error"] as const) if (typeof o[k] !== "string") return null;
  const stdout = o.stdout as string;
  const stderr = o.stderr as string;
  const repr = o.repr as string;
  const error = o.error as string;
  // テキストは stdout・stderr 合わせて 200 KB まで。error・repr は検証側の上限と同じ
  if (stdout.length + stderr.length > PYTHON_MAX_TEXT_CHARS) return null;
  if (repr.length > MAX_REPR_CHARS || error.length > MAX_ERROR_CHARS) return null;
  if (!Array.isArray(o.packages) || o.packages.length > PYTHON_MAX_PACKAGES || !o.packages.every(isPackage)) return null;
  if (!Array.isArray(o.images) || o.images.length > PYTHON_MAX_IMAGES) return null;
  if (o.imported !== undefined && (!Array.isArray(o.imported) || o.imported.length > PYTHON_MAX_PACKAGES || !o.imported.every((n) => typeof n === "string" && PACKAGE_NAME_RE.test(n)))) return null;
  const images: PythonOutputImage[] = [];
  for (const im of o.images as unknown[]) {
    const i = im as Record<string, unknown> | null;
    if (!i || typeof i !== "object") return null;
    if (typeof i.fileId !== "string" || !FILE_ID_RE.test(i.fileId)) return null;
    if (!isInt(i.width, 1, PYTHON_MAX_IMAGE_SIDE) || !isInt(i.height, 1, PYTHON_MAX_IMAGE_SIDE)) return null;
    images.push({ fileId: i.fileId, width: i.width, height: i.height });
  }
  let inputs: PythonOutputInputs | undefined;
  if (o.inputs !== undefined) {
    const parsed = parseOutputInputs(o.inputs);
    if (!parsed) return null;
    inputs = parsed;
  }
  let writes: PythonOutputWrite[] | undefined;
  if (o.writes !== undefined) {
    const parsed = parseOutputWrites(o.writes);
    if (!parsed) return null;
    writes = parsed;
  }
  return {
    v: 1,
    ranAt: o.ranAt,
    codeSha256: o.codeSha256,
    runtime: o.runtime,
    packages: (o.packages as PythonPackage[]).map((p) => ({ name: p.name, version: p.version })),
    ...(Array.isArray(o.imported) ? { imported: [...(o.imported as string[])] } : {}),
    stdout,
    stderr,
    repr,
    error,
    images,
    ...(inputs ? { inputs } : {}),
    ...(writes && writes.length > 0 ? { writes } : {}),
  };
}

/** 保存形（JSON 文字列）にする */
export function stringifyPythonOutput(o: PythonOutput): string {
  return JSON.stringify(o);
}

/** 残した結果が、今のコードのものか（ハッシュが違えば古い結果） */
export function isOutputStale(output: PythonOutput, currentCodeSha256: string): boolean {
  return output.codeSha256 !== currentCodeSha256;
}

/** コードの SHA-256（小文字の 16 進）。UTF-8 で数える */
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 検証済み PNG（base64）の幅・高さ。読めなければ null */
export function pngSizeOfBase64(b64: string): { width: number; height: number } | null {
  const h = pngHeader(b64);
  if (!h) return null;
  const view = new DataView(h.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** base64 の PNG をファイルにする（素材の保存に渡す） */
export function pngFileOfBase64(b64: string, name: string): File {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: "image/png" });
}

/** 実行結果から残す形を作る（図は保存済みの fileId で受ける） */
export function buildPythonOutput(params: {
  result: PythonResult;
  images: PythonOutputImage[];
  codeSha256: string;
  runtimeVersion: string;
  ranAt?: string;
  inputs?: PythonOutputInputs;
  writes?: PythonOutputWrite[];
}): PythonOutput {
  const { result, images, codeSha256, runtimeVersion, ranAt = new Date().toISOString(), inputs, writes } = params;
  return {
    v: 1,
    ranAt,
    codeSha256,
    runtime: `pyodide ${runtimeVersion}`,
    packages: result.packages.slice(0, PYTHON_MAX_PACKAGES),
    imported: result.imported.slice(0, PYTHON_MAX_PACKAGES),
    stdout: result.stdout,
    stderr: result.stderr,
    repr: result.repr ?? "",
    error: result.error ?? "",
    images: images.slice(0, PYTHON_MAX_IMAGES),
    ...(inputs ? { inputs } : {}),
    ...(writes && writes.length > 0 ? { writes: writes.slice(0, PYTHON_MAX_WRITES) } : {}),
  };
}

/** 「最後の実行」の行に出すパッケージ: コードが直接 import したもの（imported）を版つきで。依存は出さない。imported が無い・空なら空 */
export function importedPackageLabels(output: Pick<PythonOutput, "packages" | "imported">, limit = 6): string[] {
  const versions = new Map(output.packages.map((p) => [p.name, p.version]));
  return (output.imported ?? []).slice(0, limit).map((n) => {
    const v = versions.get(n);
    return v ? `${n} ${v}` : n;
  });
}

// ---- 残した結果が指す図の素材（共有・使用先の追跡で使う） ----

/**
 * props.output が指す図の素材の fileId（検証に通る output だけ。壊れた・知らない形は空）。
 * 共有の blob 化・受け取りの素材化・素材一覧の使用先が、mcpApp の snapshotFileId と同じ扱いで使う
 */
export function pythonOutputImageIds(output: unknown): string[] {
  const o = parsePythonOutput(output);
  return o ? o.images.map((i) => i.fileId) : [];
}

/**
 * props.output の図の fileId を map で置き換えた JSON 文字列を返す（共有で `shared-blob:<hash>` に、受け取りで手元の fileId に）。
 * 検証に通らない output・置き換える図が無いときは、受け取った値をそのまま返す
 */
export function mapPythonOutputImageIds(output: unknown, map: (fileId: string) => string | undefined): unknown {
  const o = parsePythonOutput(output);
  if (!o) return output;
  let changed = false;
  const images = o.images.map((i) => {
    const next = map(i.fileId);
    if (next === undefined || next === i.fileId) return i;
    changed = true;
    return { ...i, fileId: next };
  });
  return changed ? stringifyPythonOutput({ ...o, images }) : output;
}
