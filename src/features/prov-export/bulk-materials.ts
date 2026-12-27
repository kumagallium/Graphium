// PROV-JSON-LD の一括書き出しに、ノートが使っている素材（実体と読み取った文字）を添える。
//
// 素材の決め方は collectNoteProvExtras の assets（本文で使った・引用した・出典にした素材、
// 書き出すメモの出典素材、元データに指定した素材、素材の索引の usedIn がそのノートを指すもの）。
// 各ノートの .jsonld に素材 Entity が出るのは、このうち来歴のグラフでたどれるものだけ
// （表やチャートの元データのように、使っているが来歴の線が無い素材は出ない）。
// どのノートが使っているかの正は index.jsonld の素材の行（graphium:usedInNote）。
// 素材の行の @id は .jsonld の素材 Entity と同じ形なので、.jsonld に出ている素材は @id でたどれる。
//
// ZIP の形（素材つきのとき）:
//   materials/<fileId>.<拡張子>      … 素材の実体（保存されているバイト列そのまま）
//   materials/<fileId>.extracted.txt … 読み取った文字（画像の OCR・音声の文字起こし・会話の本文）。あるときだけ。
//                                      素材そのものが .txt のときに名前がぶつからないよう、.extracted を挟む
//
// 入れないもの（index.jsonld の素材の行に graphium:notIncluded で理由を残す）:
//   - "url"     … Web のブックマーク。実体のファイルが無い（URL は prov:atLocation に書く）
//   - "linked"  … リンクした素材。実体はデータフォルダの外にある（置き場の id と相対パスは各ノートの .jsonld にある）
//   - "too-large" … 全体の上限に達したあとの素材（ZIP はメモリの中で組むため）
//   - "not-read"  … 1 件の上限を超えた、または読めなかった（readMediaBytes はどちらも undefined を返すので区別できない）
// 検索用の「別の読み」（macOS の Vision。ocrAltText）は書き出さない（表示・書き出しには出さない約束）。

import type { MediaIndexEntry } from "../asset-browser/media-index";
import { sanitizeFilename } from "../markdown-export/filenames";
import { assetIriOf, noteIriOf } from "./note-export";
import { toW3CLabel } from "./export-jsonld";
import { ownTable } from "../../lib/own-table";

/** 1 件の素材の実体の上限（これを超える素材は入れない） */
export const MATERIAL_MAX_BYTES = 100 * 1024 * 1024;
/** 素材の実体の合計の上限（ZIP はメモリで組み、デスクトップ版は保存のために Rust へまとめて渡すため） */
export const MATERIALS_TOTAL_MAX_BYTES = 300 * 1024 * 1024;

/** 素材の実体と文字を読む口（保存先ごとの違いは呼び出し側が吸収する） */
export type MaterialReader = {
  /** 実体のバイト列。maxBytes を超えるもの・読めないものは undefined */
  readBytes(entry: MediaIndexEntry, maxBytes: number): Promise<Uint8Array | undefined>;
  /** OCR 以外の読み取った文字（音声の文字起こし・会話の本文）。無ければ null / undefined */
  readText?(entry: MediaIndexEntry): Promise<string | null | undefined>;
  /**
   * 実体を書き出し先へ直接置き、置いたパスと大きさを返す（フォルダへの書き出し用）。置けなければ undefined。
   * あるときは上限を見ず、readBytes の代わりにこれを呼ぶ（実体をメモリに載せない）
   */
  place?(entry: MediaIndexEntry, base: string): Promise<{ file: string; bytes: number } | undefined>;
};

/** "not-selected": 素材のファイルを選ばずに書き出した（ナレッジが元にした素材の名前と種類だけ載せる） */
export type MaterialNotIncluded = "url" | "linked" | "too-large" | "not-read" | "not-selected";

export type MaterialRow = {
  entry: MediaIndexEntry;
  usedBy: string[];
  file?: string;
  textFile?: string;
  notIncluded?: MaterialNotIncluded;
};

export type MaterialFiles = {
  rows: MaterialRow[];
  /** ZIP のパス → 実体のバイト列 */
  binaries: Map<string, Uint8Array>;
  /** ZIP のパス → 読み取った文字 */
  texts: Map<string, string>;
  /** 入れられなかった素材の数（URL のブックマークは数えない。もともと実体が無い） */
  skipped: number;
  /** reader.place で置いた素材の数と合計バイト数（place が無いときは 0） */
  placed: number;
  placedBytes: number;
};

const MIME_EXT: Record<string, string> = ownTable({
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/svg+xml": "svg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/webm": "weba",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "text/csv": "csv",
  "text/plain": "txt",
  "application/json": "json",
});

/** 実体のファイルの拡張子。元の名前の拡張子 → MIME の順。分からなければ bin */
export function materialExtension(entry: Pick<MediaIndexEntry, "name" | "mimeType">): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(entry.name ?? "");
  if (m) return m[1].toLowerCase();
  return MIME_EXT[(entry.mimeType ?? "").toLowerCase()] ?? "bin";
}

/** ZIP の中の素材のファイル名の元（fileId をファイル名として安全な形にする） */
function materialBase(fileId: string): string {
  return sanitizeFilename(fileId, "material");
}

/**
 * 素材の実体と文字を読み、ZIP に入れるファイルにする。
 * usedBy: fileId → その素材を使っているノートの ID（書き出したノートだけ）。並びは呼び出し側の順を保つ。
 */
export async function collectMaterialFiles(
  usedBy: Map<string, { entry: MediaIndexEntry; noteIds: Set<string> }>,
  reader: MaterialReader,
  onProgress?: (done: number, total: number) => void,
): Promise<MaterialFiles> {
  const rows: MaterialRow[] = [];
  const binaries = new Map<string, Uint8Array>();
  const texts = new Map<string, string>();
  const usedNames = new Set<string>();
  let total = 0;
  let skipped = 0;
  let placed = 0;
  let placedBytes = 0;

  const uniqueBase = (fileId: string) => {
    const base = materialBase(fileId);
    let name = base;
    for (let i = 2; usedNames.has(name.toLowerCase()); i++) name = `${base}-${i}`;
    usedNames.add(name.toLowerCase());
    return name;
  };

  const count = usedBy.size;
  let done = 0;
  for (const { entry, noteIds } of usedBy.values()) {
    // 1 件ごとに描画へ手番を返し、進み具合を知らせる（大きい素材を読むあいだ画面を固めない）
    onProgress?.(done++, count);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const row: MaterialRow = { entry, usedBy: [...noteIds] };
    rows.push(row);
    const base = uniqueBase(entry.fileId);

    // 読み取った文字（実体の有無と関係なく添える）
    const inIndex = entry.ocrText?.trim() || undefined;
    // 綴じた PDF の ocrText は、上限までの写し。全ページは readText が返す
    let text: string | null | undefined = entry.booklet ? undefined : inIndex;
    if (!text && reader.readText) {
      try {
        text = (await reader.readText(entry))?.trim() || undefined;
      } catch {
        text = undefined;
      }
    }
    text ||= inIndex;
    if (text) {
      row.textFile = `materials/${base}.extracted.txt`;
      texts.set(row.textFile, text);
    }

    if (entry.type === "url") {
      row.notIncluded = "url";
      continue;
    }
    if (entry.link) {
      row.notIncluded = "linked";
      skipped++;
      continue;
    }
    // 会話の素材は実体のファイルを持たない（本文は上の文字として入る）
    if (entry.type === "conversation" || entry.type === "memo") {
      if (!row.textFile) {
        row.notIncluded = "not-read";
        skipped++;
      }
      continue;
    }
    // 書き出し先へ直接置くとき: 大きさの上限は無い（メモリに載せないため）
    if (reader.place) {
      let out: { file: string; bytes: number } | undefined;
      try {
        out = await reader.place(entry, base);
      } catch {
        out = undefined;
      }
      if (!out) {
        row.notIncluded = "not-read";
        skipped++;
        continue;
      }
      row.file = out.file;
      placed++;
      placedBytes += out.bytes;
      continue;
    }
    const budget = Math.min(MATERIAL_MAX_BYTES, MATERIALS_TOTAL_MAX_BYTES - total);
    if (budget <= 0) {
      row.notIncluded = "too-large";
      skipped++;
      continue;
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await reader.readBytes(entry, budget);
    } catch {
      bytes = undefined;
    }
    if (!bytes || bytes.length > budget) {
      // 上限で読まなかったのか、読めなかったのかは読み手から分からない
      row.notIncluded = "not-read";
      skipped++;
      continue;
    }
    row.file = `materials/${base}.${materialExtension(entry)}`;
    binaries.set(row.file, bytes);
    total += bytes.length;
  }
  onProgress?.(count, count);
  return { rows, binaries, texts, skipped, placed, placedBytes };
}

/** index.jsonld に足す素材の行（各ノートの .jsonld の素材 Entity と同じ @id） */
export function buildMaterialIndexNodes(rows: MaterialRow[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const e = row.entry;
    const node: Record<string, unknown> = {
      "@id": assetIriOf(e.type, e.fileId, e.url),
      "@type": "Entity",
      label: toW3CLabel(e.name || e.url || e.fileId),
      "graphium:sourceKind": e.type,
      "graphium:fileId": e.fileId,
    };
    if (e.mimeType) node["dc:format"] = e.mimeType;
    if (e.type === "url" && e.url) node["prov:atLocation"] = e.url;
    if (row.file) node["graphium:file"] = row.file;
    if (row.textFile) node["graphium:textFile"] = row.textFile;
    if (row.notIncluded) node["graphium:notIncluded"] = row.notIncluded;
    if (row.usedBy.length > 0) node["graphium:usedInNote"] = row.usedBy.map((id) => ({ "@id": noteIriOf(id) }));
    return node;
  });
}
