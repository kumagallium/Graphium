// Office ファイル（.docx / .pptx / .xlsx = zip）を開くときの上限
//
// 小さく見えて展開すると巨大な zip を丸ごと広げると、素材 1 件で画面がメモリ不足になる。
// 要る項目だけを選び、zip が宣言する展開後の大きさで、広げる前に止める。
// 宣言は偽れるので、解読の量も別に数える: 読む圧縮データの合計・同じ位置を指す項目・
// 実際に展開したバイト数。そのため目次は自分で読み、項目の解読は少しずつ行う。
// 自前で zip を読む mammoth には、ここで展開した中身を詰め直して渡す。
//
// src/lib に置くのは、lib/docx-text.ts（features を参照できない）からも使うため。

import { Inflate, strFromU8, zipSync, type Unzipped, type UnzipFileInfo } from "fflate";
import { ownSet } from "./own-table";

export type OfficeUnzipLimits = {
  /** 1 項目の展開後の上限 */
  maxEntryBytes: number;
  /** 展開する項目の合計の上限 */
  maxTotalBytes: number;
  /** zip に入っている項目数の上限 */
  maxEntries: number;
};

// 検索・チャットの「展開した XML は合計 20MB まで」はより厳しい手前の検査として残る。
// こちらはプレビューや取り込みを含む全経路の外枠で、実在の大きな表や高解像度の画像は通る値にする
export const OFFICE_UNZIP_LIMITS: OfficeUnzipLimits = {
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxEntries: 20_000,
};

export class OfficeTooLargeError extends Error {
  readonly reason = "too-large";
  constructor(detail: string) {
    super(`Office file is too large to read (${detail})`);
    this.name = "OfficeTooLargeError";
  }
}

/** 項目を 1 つずつ数え、上限を超えたら投げる。大きさを足すのは wanted の項目だけ */
function limiter(wanted: (name: string) => boolean, limits: OfficeUnzipLimits) {
  let count = 0;
  let total = 0;
  return (file: UnzipFileInfo): boolean => {
    if (++count > limits.maxEntries) throw new OfficeTooLargeError("too many entries");
    if (!wanted(file.name)) return false;
    // 無圧縮の項目は、fflate が圧縮後の大きさのぶんを写すので大きいほうを採る
    const bytes = file.compression === 0 ? Math.max(file.originalSize, file.size) : file.originalSize;
    total += bytes;
    if (bytes > limits.maxEntryBytes || total > limits.maxTotalBytes) throw new OfficeTooLargeError(file.name);
    return true;
  };
}

/** 読む圧縮データの合計は、ファイル本体の大きさのこの倍まで（正しい zip では本体より小さい） */
const MAX_COMPRESSED_RATIO = 4;
/** 解読へ 1 回に渡す圧縮データの大きさ。上限を超えたことに早く気付けるように小さく刻む */
const INFLATE_CHUNK = 16 * 1024;

type ZipEntry = UnzipFileInfo & { localOffset: number };

const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8);
const u32 = (d: Uint8Array, o: number) => (u16(d, o) | (u16(d, o + 2) << 16)) >>> 0;
const u64 = (d: Uint8Array, o: number) => u32(d, o) + u32(d, o + 4) * 4294967296;

/** 目次（中央ディレクトリ）を順に読む。読み方は fflate の unzipSync に合わせる（ZIP64 を含む） */
function* zipEntries(data: Uint8Array, stopAtEnd = false): Generator<ZipEntry> {
  let end = data.length - 22;
  for (; u32(data, end) !== 0x06054b50; --end) {
    if (end <= 0 || data.length - end > 65558) throw new Error("invalid zip data");
  }
  let count = u16(data, end + 8);
  if (!count) return;
  let at = u32(data, end + 16);
  let zip64 = u32(data, end - 20) === 0x07064b50;
  if (zip64) {
    const record = u32(data, end - 12);
    zip64 = u32(data, record) === 0x06064b50;
    if (zip64) {
      count = u32(data, record + 32);
      at = u32(data, record + 48);
    }
  }
  for (let i = 0; i < count; i++) {
    if (at + 46 > data.length) {
      if (stopAtEnd) return;
      throw new Error("invalid zip data");
    }
    const nameLength = u16(data, at + 28);
    const extraLength = u16(data, at + 30);
    const extra = at + 46 + nameLength;
    const name = strFromU8(data.subarray(at + 46, extra), !(u16(data, at + 8) & 2048));
    let size = u32(data, at + 20);
    let originalSize = u32(data, at + 24);
    let localOffset = u32(data, at + 42);
    const big = 0xffffffff;
    if (zip64 && (size === big || originalSize === big || localOffset === big)) {
      // ZIP64 の追加欄には、本体で 0xffffffff の値が「展開後・圧縮後・位置」の順に入る
      let field = extra;
      while (field + 4 < extra + extraLength && u16(data, field) !== 1) field += 4 + u16(data, field + 2);
      let value = field + 4;
      const next = () => {
        const v = u64(data, value);
        value += 8;
        return v;
      };
      if (field + 4 >= extra + extraLength) throw new Error("invalid zip data");
      if (originalSize === big) originalSize = next();
      if (size === big) size = next();
      if (localOffset === big) localOffset = next();
    }
    yield { name, size, originalSize, compression: u16(data, at + 10), localOffset };
    at = extra + extraLength + u16(data, at + 32);
  }
}

/**
 * 1 項目を解読する。返す大きさは宣言のとおり（超えた分は捨てる）。
 * 実際に出てきたバイト数は onBytes に渡し、そこで投げれば解読を打ち切る。
 */
function inflateEntry(compressed: Uint8Array, declared: number, onBytes: (n: number) => void): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(declared);
  let written = 0;
  const inflater = new Inflate((chunk) => {
    onBytes(chunk.length);
    const room = declared - written;
    if (room > 0) out.set(chunk.length > room ? chunk.subarray(0, room) : chunk, written);
    written += chunk.length;
  });
  let at = 0;
  do {
    const next = Math.min(at + INFLATE_CHUNK, compressed.length);
    inflater.push(compressed.subarray(at, next), next >= compressed.length);
    at = next;
  } while (at < compressed.length && !inflateFinished(inflater));
  return out;
}

/**
 * deflate の最終ブロックを解読し終えたか（終えたら残りは渡さない）。公開の口が無いので内部の状態（f = 最終ブロック、
 * l = 解読中の表）を見る。fflate の版を上げて形が変われば、テストが知らせる。
 */
function inflateFinished(inflater: Inflate): boolean {
  const { s } = inflater as unknown as { s?: { f?: number; l?: unknown } };
  return !!s?.f && !s.l;
}

/**
 * 中身を展開せずに、入っている項目の名前と大きさだけを見る。
 * 目次は大きさを確かめながら自前で読む（unzipSync には置き換えない）。
 */
export function inspectOffice(
  bytes: Uint8Array,
  visit: (file: ZipEntry) => void,
  limits: OfficeUnzipLimits = OFFICE_UNZIP_LIMITS,
): void {
  let count = 0;
  for (const entry of zipEntries(bytes, true)) {
    if (++count > limits.maxEntries) throw new OfficeTooLargeError("too many entries");
    visit(entry);
  }
}

/** wanted の項目だけを展開する。上限を超えるときは OfficeTooLargeError */
export function unzipOffice(
  bytes: Uint8Array,
  wanted: (name: string) => boolean,
  limits: OfficeUnzipLimits = OFFICE_UNZIP_LIMITS,
): Unzipped {
  const accept = limiter(wanted, limits);
  const offsets = new Set<number>();
  const selected: ZipEntry[] = [];
  let compressedTotal = 0;
  // 解読を始める前に、目次を全部確かめる
  for (const entry of zipEntries(bytes)) {
    const take = accept(entry);
    if (offsets.has(entry.localOffset)) throw new OfficeTooLargeError("overlapping entries");
    offsets.add(entry.localOffset);
    if (!take) continue;
    compressedTotal += entry.size;
    if (compressedTotal > bytes.length * MAX_COMPRESSED_RATIO) throw new OfficeTooLargeError(entry.name);
    selected.push(entry);
  }

  const files: Unzipped = {};
  let total = 0;
  for (const entry of selected) {
    let entryBytes = 0;
    const count = (n: number) => {
      entryBytes += n;
      total += n;
      if (entryBytes > limits.maxEntryBytes || total > limits.maxTotalBytes) throw new OfficeTooLargeError(entry.name);
    };
    const start = entry.localOffset + 30 + u16(bytes, entry.localOffset + 26) + u16(bytes, entry.localOffset + 28);
    const data = bytes.subarray(start, start + entry.size);
    if (entry.compression === 0) {
      count(data.length);
      ownSet(files, entry.name, new Uint8Array(data));
    } else if (entry.compression === 8) {
      ownSet(files, entry.name, inflateEntry(data, entry.originalSize, count));
    } else {
      throw new Error(`unknown compression type ${entry.compression}`);
    }
  }
  return files;
}

/**
 * mammoth に渡す .docx を作り直す。上限つきで展開できた中身だけを、無圧縮の zip に詰め直す。
 * mammoth は自前の読み方で zip を開くので、元のファイルを渡すと、ここで数えた中身と
 * 読まれる中身が一致する保証がない。mammoth には必ずこの戻り値を渡すこと。
 * mammoth はどの名前の部品も参照をたどって読めるので、全項目を数える。
 */
export function repackOfficeWithinLimits(
  bytes: Uint8Array,
  limits: OfficeUnzipLimits = OFFICE_UNZIP_LIMITS,
  // 上限を確かめて展開した中身を、詰め直す前に書き換える（docx-math.ts）
  transform?: (name: string, data: Uint8Array) => Uint8Array,
): Uint8Array<ArrayBuffer> {
  const files = unzipOffice(bytes, () => true, limits);
  const entries = Object.entries(files).map(
    ([name, data]) => [utf8Name(name), transform ? transform(utf8Name(name), data) : data] as const,
  );
  return zipSync(Object.fromEntries(entries), { level: 0 }) as Uint8Array<ArrayBuffer>;
}

// fflate は UTF-8 の印が無い名前を 1 バイト 1 文字で読む。mammoth（JSZip）は UTF-8 として
// 引くので、UTF-8 として読める名前は読み直して、画像などの参照が切れないようにする
function utf8Name(name: string): string {
  if ([...name].some((c) => c.charCodeAt(0) > 0xff)) return name;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(name, (c) => c.charCodeAt(0)));
  } catch {
    return name;
  }
}
