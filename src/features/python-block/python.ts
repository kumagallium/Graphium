// Python ブロックの決め事（純ロジック）
//
// 枠は /python-sandbox（隔離ページ。sandbox="allow-scripts" のみ）。親は ready を受けて code を 1 回渡し、
// 枠からは進行（graphium:python-status）と結果（graphium:python-result）だけを受ける。
// 結果は他人のノートや枠の中から来うる値なので、型と上限を検証してから描く。出力はブロックに保存しない。

import { isTauri } from "../../lib/platform";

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
  return isTauri() ? "http://127.0.0.1:3001/python-sandbox" : "/python-sandbox";
}

/** props から code を読む（文字列でなければ空・上限で切る） */
export function pythonCodeOf(props: { code?: unknown } | null | undefined): string {
  const code = props?.code;
  return typeof code === "string" ? code.slice(0, PYTHON_MAX_CODE_CHARS) : "";
}

export type PythonResult = {
  stdout: string;
  stderr: string;
  /** 検証に通った base64（PNG）だけ */
  images: string[];
  error?: string;
  repr?: string;
};

const BASE64_RE = /^[A-Za-z0-9+/=]+$/;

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
  const result: PythonResult = { stdout, stderr, images };
  if (typeof d.error === "string" && d.error) result.error = d.error.slice(0, MAX_ERROR_CHARS);
  if (typeof d.repr === "string" && d.repr) result.repr = d.repr.slice(0, MAX_REPR_CHARS);
  return result;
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
