// PowerPoint 97-2003（.ppt）のスライドの文字を取り出す（MS-PPT）
//
// "PowerPoint Document" ストリームに、入れ子になった記録が並ぶ。保存のたびに変わった分だけが後ろへ
// 足されるので、頭から全部読むと、消したはずの古いスライドの文字まで拾う。そこで
// "Current User" ストリーム → 直近の保存の記録（UserEdit）→ 記録の置き場所の表（PersistDirectory）
// とたどり、いま有効なスライドだけを順に読む。この表が壊れているときだけ、頭から読む。
//
// 1 枚の文字は 2 か所に分かれる: アウトライン（題と箇条書き。文書全体の記録の中）と、スライド自身
// （テキストボックスなど）。ノートの文字は、.pptx の取り込みと同じく読まない。

import type { CompoundFile } from "./cfb";
import { dataView, decodeLowBytes, decodeUtf16, tidyText } from "./binary";
import { LegacyOfficeError } from "./error";

const REC = {
  document: 1000,
  slide: 1006,
  slidePersist: 1011,
  textChars: 4000,
  textBytes: 4008,
  slideList: 4080,
  userEdit: 4085,
  persistDirectory: 6002,
  cryptSession: 0x2f14,
} as const;

const ENCRYPTED_TOKEN = 0xf3d1c4df;
const MAX_DEPTH = 32;

type Rec = { type: number; instance: number; container: boolean; start: number; end: number };

export function readPptText(file: CompoundFile, maxChars: number): string {
  const doc = file.stream("PowerPoint Document");
  if (!doc) throw new LegacyOfficeError("corrupt");
  const user = file.stream("Current User");
  if (user && user.length >= 16 && dataView(user).getUint32(12, true) === ENCRYPTED_TOKEN) {
    throw new LegacyOfficeError("encrypted");
  }

  let slides: string[] | null = null;
  try {
    if (user && user.length >= 20) slides = readCurrentSlides(doc, dataView(user).getUint32(16, true), maxChars);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  slides ??= readAllSlides(doc, maxChars);

  const text = slides
    .map((s, i) => ({ n: i + 1, body: tidyText(cleanPptText(s)) }))
    .filter((s) => s.body.length > 0)
    .map((s) => `--- slide ${s.n} ---\n${s.body}`)
    .join("\n\n");
  return text.slice(0, maxChars);
}

function recordAt(doc: Uint8Array, at: number, limit: number): Rec | null {
  if (at < 0 || at + 8 > limit) return null;
  const view = dataView(doc);
  const head = view.getUint16(at, true);
  const end = at + 8 + view.getUint32(at + 4, true);
  if (end > limit) return null;
  return { type: view.getUint16(at + 2, true), instance: head >>> 4, container: (head & 0x0f) === 0x0f, start: at + 8, end };
}

/** 直下の記録を順に返す。長さがおかしい記録に当たったら、そこで止める */
function* children(doc: Uint8Array, start: number, end: number): Generator<Rec> {
  for (let r = recordAt(doc, start, end); r; r = recordAt(doc, r.end, end)) yield r;
}

/** 文字の記録ならその中身、違えば null */
function textOf(doc: Uint8Array, r: Rec): string | null {
  if (r.type === REC.textChars) return decodeUtf16(doc.subarray(r.start, r.end));
  if (r.type === REC.textBytes) return decodeLowBytes(doc.subarray(r.start, r.end));
  return null;
}

/** 入れ子をたどって、中の文字をすべて集める */
function collectText(doc: Uint8Array, start: number, end: number, out: string[], depth = 0): void {
  for (const r of children(doc, start, end)) {
    const text = textOf(doc, r);
    if (text !== null) out.push(text);
    else if (r.container && depth < MAX_DEPTH) collectText(doc, r.start, r.end, out, depth + 1);
  }
}

/** いま有効なスライドを、順番どおりに読む。たどれなければ null */
function readCurrentSlides(doc: Uint8Array, currentEdit: number, maxChars: number): string[] | null {
  const view = dataView(doc);
  /** 記録の番号 → 置き場所。新しい保存から順に見るので、先に入ったものが正しい */
  const places = new Map<number, number>();
  let documentId: number | null = null;
  const visited = new Set<number>();
  for (let at = currentEdit; at !== 0 && !visited.has(at); ) {
    visited.add(at);
    const edit = recordAt(doc, at, doc.length);
    if (!edit || edit.type !== REC.userEdit) return null;
    documentId ??= view.getUint32(edit.start + 16, true);
    const directory = recordAt(doc, view.getUint32(edit.start + 12, true), doc.length);
    if (!directory || directory.type !== REC.persistDirectory) return null;
    for (let p = directory.start; p + 4 <= directory.end; ) {
      const head = view.getUint32(p, true);
      const count = head >>> 20;
      p += 4;
      for (let i = 0; i < count && p + 4 <= directory.end; i++, p += 4) {
        const id = (head & 0xfffff) + i;
        if (!places.has(id)) places.set(id, view.getUint32(p, true));
      }
    }
    at = view.getUint32(edit.start + 8, true);
  }

  const documentAt = documentId === null ? undefined : places.get(documentId);
  const root = documentAt === undefined ? null : recordAt(doc, documentAt, doc.length);
  if (!root || root.type !== REC.document) return null;

  const slides: string[] = [];
  let total = 0;
  /** 同じスライドを何度も指す細工で、読む量が膨らむのを防ぐ */
  const read = new Set<number>();
  for (const list of children(doc, root.start, root.end)) {
    // 種類 0 がスライド。1 はマスター、2 はノート
    if (list.type !== REC.slideList || list.instance !== 0) continue;
    let current: string[] | null = null;
    const flush = () => {
      if (current) slides.push(current.join("\n"));
    };
    for (const r of children(doc, list.start, list.end)) {
      if (total >= maxChars) break;
      if (r.type === REC.slidePersist) {
        flush();
        const parts: string[] = [];
        current = parts;
        const place = places.get(view.getUint32(r.start, true));
        const slide = place === undefined || read.has(place) ? null : recordAt(doc, place, doc.length);
        if (place !== undefined) read.add(place);
        if (slide?.type === REC.slide) collectText(doc, slide.start, slide.end, parts);
        total += parts.reduce((n, s) => n + s.length, 0);
      } else {
        const text = textOf(doc, r);
        if (text !== null && current) {
          // アウトライン（題と箇条書き）は、スライド自身の文字より前に置く
          current.splice(outlineEnd(current), 0, text);
          outlineCounts.set(current, outlineEnd(current) + 1);
          total += text.length;
        }
      }
    }
    flush();
  }
  return slides;
}

/** スライドごとの、先頭に置いたアウトラインの数 */
const outlineCounts = new WeakMap<string[], number>();
function outlineEnd(parts: string[]): number {
  return outlineCounts.get(parts) ?? 0;
}

/** 置き場所の表が使えないときの読み方。文書とスライドの記録を頭から読む（マスターとノートは除く） */
function readAllSlides(doc: Uint8Array, maxChars: number): string[] {
  const out: string[] = [];
  let total = 0;
  for (const r of children(doc, 0, doc.length)) {
    if (total >= maxChars) break;
    const parts: string[] = [];
    if (r.type === REC.document) {
      for (const list of children(doc, r.start, r.end)) {
        if (list.type === REC.slideList && list.instance === 0) collectText(doc, list.start, list.end, parts);
      }
    } else if (r.type === REC.slide) collectText(doc, r.start, r.end, parts);
    if (parts.length === 0) continue;
    out.push(parts.join("\n"));
    total += out[out.length - 1].length;
  }
  return out;
}

/** 段落の区切り（CR）と段落内の改行（VT）を改行に、印だけの文字は落とす */
function cleanPptText(text: string): string {
  return (
    text
      .replace(/[\r\v]/g, "\n")
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0c\x0e-\x1f]/g, "")
  );
}
