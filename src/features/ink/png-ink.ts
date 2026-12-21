// 手書きの画像（PNG）の中に、線のデータをしまう・取り出す。
//
// 「書き終える」で作る画像に線のデータを一緒に入れておくと、あとで「書き直す」で欄に戻せる。
// 画像と一体なので、別のノートへ写しても共有しても付いていく。ノートの保存形式は変えない。
// しまう場所は PNG の文字情報のかたまり（iTXt・圧縮なし）。画像を表示する側は読み飛ばす。
// 外の道具で保存し直すと消えることがある（そのときは書き直せないだけで、画像は残る）

import { INK_MAX_HEIGHT, INK_MIN_HEIGHT, clampZoom, parseStrokes, serializeStrokes, type InkStroke } from "./ink-model";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const KEYWORD = "graphium-ink";

export type InkPayload = { strokes: InkStroke[]; height: number; zoom: number };

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 20 && SIGNATURE.every((b, i) => bytes[i] === b);
}

function readUint32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function typeAt(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

/** かたまりを順に見る。壊れていたら、そこで止める */
function* chunks(bytes: Uint8Array): Generator<{ type: string; start: number; dataStart: number; length: number }> {
  let at = SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = readUint32(bytes, at);
    if (at + 12 + length > bytes.length) return;
    yield { type: typeAt(bytes, at + 4), start: at, dataStart: at + 8, length };
    at += 12 + length;
  }
}

/** 線のデータを文字にする（しまう形） */
export function encodeInkPayload(payload: { strokes: readonly InkStroke[]; height: number; zoom: number }): string {
  return JSON.stringify({ v: 1, s: serializeStrokes(payload.strokes), h: Math.round(payload.height), z: payload.zoom });
}

/** しまってあった文字を、線のデータに戻す。読めない・線が無いなら null */
export function decodeInkPayload(text: string): InkPayload | null {
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
    const strokes = parseStrokes(raw.s);
    if (strokes.length === 0) return null;
    const height = Number(raw.h);
    return {
      strokes,
      height: Number.isFinite(height) ? Math.min(INK_MAX_HEIGHT, Math.max(INK_MIN_HEIGHT, height)) : INK_MIN_HEIGHT,
      zoom: clampZoom(Number(raw.z) || 1),
    };
  } catch {
    return null;
  }
}

/** PNG に文字をしまう（終わりの印の直前に入れる）。PNG でなければ、そのまま返す */
export function embedTextInPng(png: Uint8Array, text: string): Uint8Array {
  if (!isPng(png)) return png;
  let end = -1;
  for (const chunk of chunks(png)) if (chunk.type === "IEND") end = chunk.start;
  if (end < 0) return png;
  const encoder = new TextEncoder();
  const keyword = encoder.encode(KEYWORD);
  const body = encoder.encode(text);
  // iTXt: 名前 \0 圧縮なし(0) 方式(0) 言語 \0 訳した名前 \0 本文（UTF-8）
  const data = new Uint8Array(keyword.length + 5 + body.length);
  data.set(keyword, 0);
  data.set(body, keyword.length + 5);
  const typed = new Uint8Array(4 + data.length);
  typed.set([0x69, 0x54, 0x58, 0x74], 0);
  typed.set(data, 4);
  const out = new Uint8Array(png.length + 12 + data.length);
  out.set(png.subarray(0, end), 0);
  const view = new DataView(out.buffer);
  view.setUint32(end, data.length);
  out.set(typed, end + 4);
  view.setUint32(end + 4 + typed.length, crc32(typed));
  out.set(png.subarray(end), end + 12 + data.length);
  return out;
}

/** PNG にしまってある文字を取り出す。無ければ null */
export function extractTextFromPng(png: Uint8Array): string | null {
  if (!isPng(png)) return null;
  const prefix = new TextEncoder().encode(KEYWORD);
  for (const chunk of chunks(png)) {
    if (chunk.type !== "iTXt" || chunk.length < prefix.length + 5) continue;
    const data = png.subarray(chunk.dataStart, chunk.dataStart + chunk.length);
    if (!prefix.every((b, i) => data[i] === b) || data[prefix.length] !== 0) continue;
    // 圧縮したもの・言語や訳した名前が入ったものは、自分で書いたものではないので読まない
    if (data[prefix.length + 1] !== 0 || data[prefix.length + 3] !== 0 || data[prefix.length + 4] !== 0) continue;
    return new TextDecoder().decode(data.subarray(prefix.length + 5));
  }
  return null;
}

/** 手書きの画像に、線のデータをしまう */
export async function embedInkInPngBlob(
  blob: Blob,
  payload: { strokes: readonly InkStroke[]; height: number; zoom: number },
): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const out = embedTextInPng(bytes, encodeInkPayload(payload));
  return new Blob([out as BlobPart], { type: "image/png" });
}

/** 画像のバイト列から、しまってある線のデータを取り出す。無ければ null */
export function readInkFromPng(bytes: Uint8Array): InkPayload | null {
  const text = extractTextFromPng(bytes);
  return text === null ? null : decodeInkPayload(text);
}
