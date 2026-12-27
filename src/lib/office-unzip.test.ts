// @vitest-environment jsdom
// Office ファイルの展開の上限

import { describe, it, expect, vi } from "vitest";
import { deflateSync, strToU8, unzipSync, zipSync } from "fflate";
import { inspectOffice, OfficeTooLargeError, repackOfficeWithinLimits, unzipOffice } from "./office-unzip";
import { extractDocxText } from "./docx-text";
import { readXlsx } from "../features/office-import/xlsx";
import { readPptx, readPptxThumbnail } from "../features/office-import/pptx";
import { extractOfficeMaterialText } from "../features/ai-assistant/office-material-text";

/** 中央ディレクトリの宣言サイズ（展開後）だけを書き換える。実体は小さいまま */
function declareSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  for (let i = 0; i + 46 <= out.length; i++) {
    if (view.getUint32(i, true) !== 0x02014b50) continue;
    const length = view.getUint16(i + 28, true);
    if (new TextDecoder().decode(out.subarray(i + 46, i + 46 + length)) !== name) continue;
    view.setUint32(i + 24, size, true);
    return out;
  }
  throw new Error(`entry not found: ${name}`);
}

const HUGE = 3 * 1024 * 1024 * 1024;
const small = { maxEntryBytes: 100, maxTotalBytes: 150, maxEntries: 3 };

describe("unzipOffice", () => {
  it("1 項目・合計・項目数の上限で止まる", () => {
    const zip = zipSync({ a: new Uint8Array(101), b: new Uint8Array(90), c: new Uint8Array(90) });
    expect(() => unzipOffice(zip, (n) => n === "a", small)).toThrow(OfficeTooLargeError);
    expect(() => unzipOffice(zip, (n) => n !== "a", small)).toThrow(OfficeTooLargeError);
    const many = zipSync({ a: strToU8("1"), b: strToU8("2"), c: strToU8("3"), d: strToU8("4") });
    expect(() => unzipOffice(many, () => false, small)).toThrow(OfficeTooLargeError);
    expect(() => repackOfficeWithinLimits(many, small)).toThrow(OfficeTooLargeError);
  });

  it("選ばない項目は大きくても数えず、選んだ項目は広がる", () => {
    const zip = zipSync({ a: new Uint8Array(1000), b: strToU8("ok") });
    expect(Object.keys(unzipOffice(zip, (n) => n === "b", small))).toEqual(["b"]);
  });
});

/** 1 本の圧縮列と、それを指す目次を手で組み立てる。宣言の大きさは指定どおり */
function handMadeZip(data: Uint8Array, entries: { name: string; offset: number; declared: number }[]): Uint8Array {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  const directory = Buffer.concat(
    entries.map((e) => {
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0);
      head.writeUInt16LE(8, 10);
      head.writeUInt32LE(data.length, 20);
      head.writeUInt32LE(e.declared, 24);
      head.writeUInt16LE(e.name.length, 28);
      head.writeUInt32LE(e.offset, 42);
      return Buffer.concat([head, Buffer.from(e.name)]);
    }),
  );
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(30 + data.length, 16);
  return Buffer.concat([local, data, directory, end]);
}

describe("宣言を偽った zip", () => {
  const limits = { maxEntryBytes: 1000, maxTotalBytes: 1500, maxEntries: 100 };
  const zeros = deflateSync(new Uint8Array(100_000));

  it("宣言が 0 でも、実際に展開した大きさが上限を超えたら止まる", () => {
    const zip = handMadeZip(zeros, [{ name: "a", offset: 0, declared: 0 }]);
    expect(() => unzipOffice(zip, () => true, limits)).toThrow(OfficeTooLargeError);
    // 合計の上限も実際の大きさで数える
    const total = { maxEntryBytes: 200_000, maxTotalBytes: 50_000, maxEntries: 100 };
    expect(() => unzipOffice(zip, () => true, total)).toThrow(OfficeTooLargeError);
  });

  it("同じ位置を指す項目があれば読まない", () => {
    const data = deflateSync(strToU8("ok"));
    const zip = handMadeZip(data, [
      { name: "a", offset: 0, declared: 2 },
      { name: "b", offset: 0, declared: 2 },
    ]);
    expect(() => unzipOffice(zip, (n) => n === "a", limits)).toThrow(OfficeTooLargeError);
  });

  it("圧縮データの合計がファイルより大幅に大きければ読まない", () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({ name: `x${i}`, offset: i, declared: 0 }));
    const zip = handMadeZip(deflateSync(new Uint8Array(4_000_000)), entries);
    expect(() => unzipOffice(zip, () => true)).toThrow(OfficeTooLargeError);
  });
});

describe("解読が終わった後ろに余りがある項目", () => {
  it("余りは解読へ渡さず、大きさに比例する時間で読み終える", () => {
    const body = deflateSync(strToU8("ok"));
    const data = new Uint8Array(body.length + 32 * 1024 * 1024);
    data.set(body);
    const zip = handMadeZip(data, [{ name: "a", offset: 0, declared: 2 }]);
    const started = performance.now();
    expect(new TextDecoder().decode(unzipOffice(zip, () => true).a)).toBe("ok");
    // 余りを渡し続けると 8 秒前後かかる大きさ
    expect(performance.now() - started).toBeLessThan(2000);
  }, 20_000);

  it("ブロックが何度も区切れる中身や無圧縮ブロックも、途中で打ち切らない", () => {
    let seed = 7;
    const noisy = Uint8Array.from({ length: 600_000 }, () => (seed = (seed * 48271) % 2147483647) & 0xff);
    for (const level of [0, 1, 9] as const) {
      const zip = zipSync({ a: noisy, b: new Uint8Array(3_000_000) }, { level });
      // 大きな配列を toEqual で比べると遅いので、バイト列のまま比べる
      const expected = unzipSync(zip);
      const actual = unzipOffice(zip, () => true);
      for (const name of ["a", "b"]) expect(Buffer.from(actual[name]).equals(Buffer.from(expected[name])), name).toBe(true);
    }
  }, 20_000);
});

describe("ふつうの zip の読み取り", () => {
  it("圧縮・無圧縮・空・大きめの項目が、fflate の展開と同じ中身になる", () => {
    let seed = 1;
    const noisy = Uint8Array.from({ length: 300_000 }, () => (seed = (seed * 48271) % 2147483647) & 0x3f);
    const zip = zipSync({
      "word/document.xml": noisy,
      "word/media/図.png": [new Uint8Array([1, 2, 3]), { level: 0 }],
      empty: new Uint8Array(0),
      zeros: new Uint8Array(2_000_000),
    });
    // 大きな配列を toEqual で比べると遅いので、バイト列のまま比べる
    const expected = unzipSync(zip);
    const actual = unzipOffice(zip, () => true);
    expect(Object.keys(actual)).toEqual(Object.keys(expected));
    for (const name of Object.keys(expected)) expect(Buffer.from(actual[name]).equals(Buffer.from(expected[name])), name).toBe(true);
  });
});

describe("読み取りは巨大な宣言サイズで「読めなかった」になる", () => {
  const xlsx = zipSync({
    "xl/workbook.xml": strToU8(
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>'),
    "xl/media/a.bin": new Uint8Array(10),
  });

  it("xlsx: 使わない巨大な項目は広げずに読み、要る項目が巨大なら止まる", async () => {
    expect(readXlsx(declareSize(xlsx, "xl/media/a.bin", HUGE)).sheets[0].cells).toEqual([["7"]]);
    const bomb = declareSize(xlsx, "xl/worksheets/sheet1.xml", HUGE);
    expect(() => readXlsx(bomb)).toThrow(OfficeTooLargeError);
    expect(await extractOfficeMaterialText(new Blob([bomb as BlobPart]))).toEqual({ ok: false, reason: "too-large" });
  });

  it("pptx: 画像と表紙の巨大な項目で止まる。動画は広げない", async () => {
    const pptx = zipSync({
      "ppt/slides/slide1.xml": strToU8("<p/>"),
      "ppt/media/image1.png": new Uint8Array(10),
      "ppt/media/movie.mp4": new Uint8Array(10),
      "docProps/thumbnail.jpeg": new Uint8Array(10),
    });
    await expect(readPptx(declareSize(pptx, "ppt/media/image1.png", HUGE))).rejects.toThrow(OfficeTooLargeError);
    const video = await readPptx(declareSize(pptx, "ppt/media/movie.mp4", HUGE));
    expect(video.images).toHaveLength(1);
    expect(video.skippedImages).toBe(1);
    expect(readPptxThumbnail(declareSize(pptx, "docProps/thumbnail.jpeg", HUGE))).toBeNull();
  });

  it("docx: mammoth を呼ぶ前に止まる", async () => {
    const convertToHtml = vi.fn(async () => ({}));
    const docx = declareSize(zipSync({ "word/document.xml": strToU8("<w/>") }), "word/document.xml", HUGE);
    await expect(extractDocxText({ convertToHtml }, { buffer: docx })).rejects.toThrow(OfficeTooLargeError);
    expect(convertToHtml).not.toHaveBeenCalled();
  });
});

/** 件数の欄だけを最大にした、項目の無い ZIP64 */
function zipClaimingManyEntries(): Uint8Array {
  const b = new Uint8Array(98);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x06064b50, true);
  v.setUint32(32, 0xffffffff, true);
  v.setUint32(56, 0x07064b50, true);
  v.setUint32(76, 0x06054b50, true);
  v.setUint16(84, 0xffff, true);
  return b;
}

/** 大きさを ZIP64 の追加欄に任せているのに、追加欄が無い zip（項目は 1 つ） */
function zipWithoutZip64Field(): Uint8Array {
  const zip = zipSync({ "a.xml": strToU8("<a/>") });
  const end = zip.length - 22;
  const view = new DataView(zip.buffer, zip.byteOffset);
  const directory = view.getUint32(end + 16, true);
  const record = new Uint8Array(76);
  const r = new DataView(record.buffer);
  r.setUint32(0, 0x06064b50, true);
  r.setUint32(32, 1, true);
  r.setUint32(48, directory, true);
  r.setUint32(56, 0x07064b50, true);
  r.setUint32(64, end, true);
  const out = new Uint8Array(zip.length + record.length);
  out.set(zip.subarray(0, end));
  out.set(record, end);
  out.set(zip.subarray(end), end + record.length);
  new DataView(out.buffer).setUint32(directory + 24, 0xffffffff, true);
  return out;
}

describe("inspectOffice", () => {
  it("ZIP64 の追加欄が無い壊れた zip は、fflate と同じく読めない扱いにする", () => {
    const zip = zipWithoutZip64Field();
    expect(() => unzipSync(zip, { filter: () => false })).toThrow("invalid zip data");
    expect(() => inspectOffice(zip, () => {})).toThrow("invalid zip data");
    expect(() => unzipOffice(zip, () => false)).toThrow("invalid zip data");
  });

  it("展開せずに、名前と大きさを順に渡す（unzipSync の filter と同じ値）", () => {
    const zip = zipSync({ "xl/workbook.xml": strToU8("<w/>"), "xl/media/a.bin": [new Uint8Array(50), { level: 0 }] });
    const pick = (f: { name: string; size: number; originalSize: number; compression: number }) => [
      f.name,
      f.size,
      f.originalSize,
      f.compression,
    ];
    const expected: unknown[] = [];
    unzipSync(zip, { filter: (f) => (expected.push(pick(f)), false) });
    const actual: unknown[] = [];
    inspectOffice(zip, (f) => actual.push(pick(f)));
    expect(actual).toEqual(expected);
  });

  it("項目数が上限を超えたら投げる", () => {
    const many = zipSync({ a: strToU8("1"), b: strToU8("2"), c: strToU8("3"), d: strToU8("4") });
    expect(() => inspectOffice(many, () => {}, small)).toThrow(OfficeTooLargeError);
  });

  it("件数の欄が実際より大きくても、目次の終わりで止まる", () => {
    const t = performance.now();
    let seen = 0;
    inspectOffice(zipClaimingManyEntries(), () => seen++);
    expect(seen).toBeLessThan(10);
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
