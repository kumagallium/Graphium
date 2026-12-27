import { stripControlChars } from "./panel-message";
import { ownTable } from "../../lib/own-table";
// 画面（MCP Apps）が頼むファイル保存（ui/download-file）の下ごしらえ。
// 規格の contents（EmbeddedResource | ResourceLink）から、保存の候補・断る理由・リンクの数を決める純粋な関数。
// 実際の保存・確認の行は McpAppPanel 側。リンク（resource_link）は Graphium が外へ取りに行く形なので候補にしない。

/** 1 回の頼みで受ける件数の上限 */
export const DOWNLOAD_MAX_FILES = 5;
/** 1 回の頼みで受ける合計の大きさ（復号後のバイト数） */
export const DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;
/** ファイル名の最大文字数 */
export const DOWNLOAD_NAME_MAX = 120;
/** ファイル名の上限（UTF-8 のバイト数） */
export const DOWNLOAD_NAME_MAX_BYTES = 200;

export type DownloadCandidate = {
  name: string;
  mimeType: string;
  /** 復号後のバイト数 */
  size: number;
  /** 保存の直前に Blob を作る（確認の間は中身を複製しない） */
  toBlob: () => Blob;
};

export type DownloadRefusal = "too-many" | "too-large";

export type DownloadPlan = {
  files: DownloadCandidate[];
  /** 全体を断る理由（null は断らない）。断るときの files は空 */
  refused: DownloadRefusal | null;
  /** resource_link の数（候補にしない） */
  links: number;
};

/** 拡張子が無いときに足す、代表的な mimeType の拡張子 */
const EXT_BY_MIME: Record<string, string> = ownTable({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/json": "json",
  "text/csv": "csv",
  "text/plain": "txt",
  "text/html": "html",
  "text/markdown": "md",
});

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** mimeType から「;」以降を除いた小文字の型。文字列でなければ空 */
function bareMime(v: unknown): string {
  if (typeof v !== "string") return "";
  const m = v.split(";")[0].trim().toLowerCase();
  // 型/下位型 の形だけ通す（確認の行にそのまま出るので、向きを変える文字や記号で大きさの表示を偽らせない）
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,60}$/.test(m) ? m : "";
}

/** base64 の復号後のバイト数。base64 として正しくなければ null */
export function base64DecodedSize(b64: string): number | null {
  const s = b64.replace(/\s+/g, "");
  if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return (s.length / 4) * 3 - pad;
}

/** uri の最後の区切りからファイル名を作る。区切り・制御文字・先頭のドットなどを除き、120 文字まで。拡張子が無ければ mimeType から足す */
export function fileNameFor(uri: unknown, mimeType: string): string {
  let raw = typeof uri === "string" ? uri : "";
  raw = raw.replace(/[?#].*$/s, "");
  const segs = raw.split(/[/\\]/).filter((s) => s.length > 0);
  let last = segs.length > 0 ? segs[segs.length - 1] : "";
  try {
    last = decodeURIComponent(last);
  } catch {
    // 壊れた % はそのまま使う
  }
  // 区切り（デコードで現れたものも）・制御文字・ファイル名に使えない記号を除く
  // 見えない文字・向きを変える文字も除く（確認の行で拡張子を偽らせない。例: U+202E）
  let name = stripControlChars(last)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f/\\:*?"<>|]/g, "")
    .trim()
    .replace(/^\.+/, "")
    .trim();
  if (!name) name = "download";
  const ext = EXT_BY_MIME[mimeType];
  if (ext && !/\.[A-Za-z0-9]{1,8}$/.test(name)) name = `${name}.${ext}`;
  // 文字数（コードポイント）と UTF-8 のバイト数の両方で切る（多くのファイルシステムは 255 バイトまで）
  const m = /\.[A-Za-z0-9]{1,8}$/.exec(name);
  const tail = m ? m[0] : "";
  let stem = Array.from(tail ? name.slice(0, -tail.length) : name).slice(0, DOWNLOAD_NAME_MAX - tail.length);
  const enc = new TextEncoder();
  while (stem.length > 1 && enc.encode(stem.join("")).length + tail.length > DOWNLOAD_NAME_MAX_BYTES) stem = stem.slice(0, -1);
  name = (stem.join("") + tail).replace(/(?<![. ])[. ]+$/, "");
  return name || "download";
}

function blobFromBase64(b64: string, type: string): Blob {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], type ? { type } : undefined);
}

/** 保存の頼み（contents）を、候補・断る理由・リンクの数にする */
export function planDownload(contents: unknown): DownloadPlan {
  const list = Array.isArray(contents) ? contents : [];
  const files: DownloadCandidate[] = [];
  let links = 0;
  for (const item of list) {
    if (!isObject(item)) continue;
    if (item.type === "resource_link") {
      links += 1;
      continue;
    }
    if (item.type !== "resource" || !isObject(item.resource)) continue;
    const r = item.resource;
    const mimeType = bareMime(r.mimeType);
    const name = fileNameFor(r.uri, mimeType);
    if (typeof r.text === "string") {
      const text = r.text;
      files.push({
        name,
        mimeType,
        size: new TextEncoder().encode(text).length,
        toBlob: () => new Blob([text], mimeType ? { type: mimeType } : undefined),
      });
    } else if (typeof r.blob === "string") {
      const b64 = r.blob;
      const size = base64DecodedSize(b64);
      if (size === null) continue;
      files.push({ name, mimeType, size, toBlob: () => blobFromBase64(b64, mimeType) });
    }
  }
  if (files.length > DOWNLOAD_MAX_FILES) return { files: [], refused: "too-many", links };
  if (files.reduce((n, f) => n + f.size, 0) > DOWNLOAD_MAX_BYTES) return { files: [], refused: "too-large", links };
  return { files, refused: null, links };
}

/** 大きさの表示（KB / MB。1KB 未満は 1 KB に切り上げ） */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}
