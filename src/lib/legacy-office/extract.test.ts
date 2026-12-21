// @vitest-environment node
// 旧形式の Office（.doc / .xls / .ppt）の本文の取り出し。
// src/test-support/legacy-office/ の実ファイルは LibreOffice と macOS の textutil で作ったもの（作者の書いた文だけ）

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { biff, buildCompoundFile, buildTwiceSavedPpt, buildWorkbook, bytesOf } from "../../test-support/legacy-office/build";
import { cleanDocText } from "./doc";
import { extractLegacyOfficeText, LegacyOfficeError } from "./extract";

const { u16, u32, wide } = bytesOf;
const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "../../test-support/legacy-office", name)));

function reasonOf(bytes: Uint8Array): string {
  try {
    extractLegacyOfficeText(bytes);
  } catch (err) {
    if (err instanceof LegacyOfficeError) return err.reason;
    throw err;
  }
  return "読めた";
}

/** 「試料」「能ソ表」などの Shift_JIS のバイト列（2 バイト目が \ になる文字を含む） */
const SJIS = {
  試料: [0x8e, 0x8e, 0x97, 0xbf],
  能ソ表: [0x94, 0x5c, 0x83, 0x5c, 0x95, 0x5c],
};

describe(".doc", () => {
  for (const name of ["libreoffice.doc", "textutil.doc"]) {
    it(`${name}: 日本語・機種依存文字・欧文・表が文字化けせず、リンクの命令は出ない`, () => {
      const text = extractLegacyOfficeText(fixture(name));
      expect(text).toContain("食パンの配合と焼成");
      expect(text).toContain("髙温で 25 分焼いた。﨑のメモ：①②㎜、表面はソフト、能書きは不要。");
      expect(text).toContain("Baguette à l'ancienne, 230 °C — 見本の頁");
      expect(text).toContain("粉\t水\n強力粉ソ能表\t70 %");
      expect(text).not.toContain("HYPERLINK");
    });
  }

  it("パスワード付き・Word 95 は理由を分けて断る", () => {
    expect(reasonOf(fixture("password.doc"))).toBe("encrypted");
    expect(reasonOf(buildCompoundFile({ WordDocument: u16(0xa5dc) }))).toBe("unsupported-version");
  });

  it("入れ子のフィールドは結果だけを残し、閉じていないフィールドでも止まらない", () => {
    expect(cleanDocText("a\x13 IF \x13 PAGE \x141\x15 = 1 \x14結果\x15b")).toBe("a結果b");
    expect(cleanDocText("\x15a\x14b\x13 PAGE")).toBe("ab");
  });
});

describe(".xls", () => {
  it("シート名・文字・数値・数式の結果を、行ごとにタブ区切りで返す", () => {
    expect(extractLegacyOfficeText(fixture("libreoffice.xls"))).toBe(
      ["--- sheet ---", "試料名\t温度\t備考", "パン01\t230\t髙温と﨑のメモ①", "café µ\t200.5\tソ能表", "1\t2\t3", "計算\t2\t0"].join("\n"),
    );
  });

  it("検索用では、文字の無い行（測定値だけの行）を省く", () => {
    const text = extractLegacyOfficeText(fixture("libreoffice.xls"), { forSearch: true });
    expect(text).toContain("パン01\t230");
    expect(text).not.toContain("1\t2\t3");
  });

  it("Excel 95 の Shift_JIS（コードページ 932）を、シート名も含めて読む", () => {
    const label = (row: number, text: number[]) => biff(0x0204, ...u16(row), ...u16(0), ...u16(0), ...u16(text.length), ...text);
    const book = buildWorkbook(0x0500, biff(0x0042, ...u16(932)), SJIS.試料, [...label(0, SJIS.能ソ表), ...label(1, SJIS.試料)]);
    expect(extractLegacyOfficeText(book)).toBe("--- 試料 ---\n能ソ表\n試料");
  });

  it("共有の文字列が記録の境目で切れても、文字の幅が変わってもつながる。ふりがなは読まない", () => {
    // 1 つ目: UTF-16 で「試料」まで → 続きの記録は 1 バイト文字で "ab"。2 つ目: ふりがな付き
    const sst = [
      ...biff(0x00fc, ...u32(2), ...u32(2), ...u16(4), 1, ...wide("試料")),
      ...biff(0x003c, 0, 0x61, 0x62, ...u16(2), 0x05, ...u32(4), ...wide("温度"), ...wide("オン")),
    ];
    const cell = (row: number, index: number) => biff(0x00fd, ...u16(row), ...u16(0), ...u16(0), ...u32(index));
    const book = buildWorkbook(0x0600, sst, [0x41], [...cell(0, 0), ...cell(1, 1)]);
    expect(extractLegacyOfficeText(book)).toBe("--- A ---\n試料ab\n温度");
  });

  it("文字列を返す数式・詰めた数値（RK）・テキストボックスを読む", () => {
    const cells = [
      ...biff(0x0006, ...u16(0), ...u16(0), ...u16(0), 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0), ...u16(0)),
      ...biff(0x0207, ...u16(2), 1, ...wide("合格")),
      // 12.34 = 1234 / 100（整数・100 分の 1 の印）
      ...biff(0x027e, ...u16(0), ...u16(1), ...u16(0), ...u32((1234 << 2) | 3)),
      ...biff(0x01b6, ...Array(10).fill(0), ...u16(3), ...u16(0), ...u32(0)),
      ...biff(0x003c, 1, ...wide("覚え書")),
    ];
    expect(extractLegacyOfficeText(buildWorkbook(0x0600, [], [0x41], cells))).toBe("--- A ---\n合格\t12.34\n覚え書");
  });

  it("パスワード付きは断る。パスワード付きの新形式（同じ入れ物）も同じ", () => {
    expect(reasonOf(fixture("password.xls"))).toBe("encrypted");
    expect(reasonOf(buildCompoundFile({ EncryptedPackage: [1] }))).toBe("encrypted");
  });
});

describe(".ppt", () => {
  it("上書き保存で残った古いスライドとマスターを読まず、いまの順番で返す", () => {
    expect(extractLegacyOfficeText(buildTwiceSavedPpt())).toBe(
      "--- slide 1 ---\n追加した題\n追加した本文\n\n--- slide 2 ---\n新しい題\n新しい本文\n髙温で焼く",
    );
  });

  it("置き場所の表が壊れていたら、頭から読む（マスターは除く）", () => {
    const text = extractLegacyOfficeText(buildTwiceSavedPpt({ brokenDirectory: true }));
    expect(text).toContain("新しい本文");
    expect(text).not.toContain("マスター");
  });

  it("パスワード付きは断る", () => {
    expect(reasonOf(buildTwiceSavedPpt({ encrypted: true }))).toBe("encrypted");
  });
});

describe("中身が旧形式でないファイル", () => {
  it("名前だけ .xls のタブ区切り（Shift_JIS）と HTML の表を、文字として読む", () => {
    expect(extractLegacyOfficeText(new Uint8Array([...SJIS.試料, 9, 0x31, 13, 10, 0x32, 9, 0x33]))).toBe("試料\t1\n2\t3");
    expect(extractLegacyOfficeText(new Uint8Array([...SJIS.試料, 9, 0x31, 13, 10, 0x32, 9, 0x33]), { forSearch: true })).toBe("試料\t1");
    const html = "<html><style>td{color:red}</style><table><tr><td>試料</td><td>A&amp;B</td></tr></table></html>";
    expect(extractLegacyOfficeText(new TextEncoder().encode(html))).toBe("試料\tA&B");
    const mixed = "<html><Style>x{}</Style><p>25&deg;C &plusmn; 1 &#181;m</p><style>閉じ忘れ";
    expect(extractLegacyOfficeText(new TextEncoder().encode(mixed))).toContain("25°C ± 1 µm");
  });

  it("zip・画像・RTF・空は断る", () => {
    expect(reasonOf(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]))).toBe("not-legacy-office");
    expect(reasonOf(new TextEncoder().encode("{\\rtf1\\ansi test}"))).toBe("not-legacy-office");
    expect(reasonOf(buildCompoundFile({ Other: [1] }))).toBe("not-legacy-office");
  });
});

describe("壊れたファイル", () => {
  it("途中で切れた・でたらめに書き換えたファイルでも、LegacyOfficeError 以外は投げず、止まらない", () => {
    const sources = [fixture("libreoffice.xls"), fixture("libreoffice.doc"), fixture("textutil.doc"), buildTwiceSavedPpt()];
    let seed = 1;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 4000; i++) {
      let bytes = sources[i % sources.length].slice();
      for (let k = random(10); k >= 0; k--) {
        const at = random(2) ? random(1600) : random(bytes.length);
        bytes.fill(random(2) ? 0xff : random(256), at, at + 1 + random(4));
      }
      if (random(5) === 0) bytes = bytes.subarray(0, random(bytes.length));
      reasonOf(bytes);
    }
  });

  // 以前の書き方では、どれも数十秒かかるか、メモリを使い切った形。上限はゆるく取り、2 乗の遅さだけを捕まえる
  const heavy: [string, () => Uint8Array][] = [
    ["改行の無い長い空白（文字のファイル）", () => new TextEncoder().encode(`a${" ".repeat(400_000)}b`)],
    ["改行の無い長い空白（HTML）", () => new TextEncoder().encode(`<html>a${" ".repeat(400_000)}b`)],
    ["大文字の STYLE の繰り返し", () => new TextEncoder().encode(`<html>${"<STYLE>a</STYLE>".repeat(40_000)}`)],
    ["閉じていない style の繰り返し", () => new TextEncoder().encode(`<html>${"<style>".repeat(100_000)}`)],
    [
      "空白だけの長い文字列を大量のセルが指す .xls",
      () => {
        const sst = biff(0x00fc, ...u32(1), ...u32(1), ...u16(30_000), 0, ...new Array<number>(30_000).fill(0x20));
        const cell = biff(0x00fd, ...u16(0), ...u16(0), ...u16(0), ...u32(0));
        return buildWorkbook(0x0600, sst, [0x41], new Array<number[]>(200_000).fill(cell).flat());
      },
    ],
    [
      "壊れた記録が大量に並ぶ .xls",
      () => {
        const broken = biff(0x0204, ...u16(0), ...u16(0), ...u16(0), ...u16(5));
        return buildWorkbook(0x0600, [], [0x41], new Array<number[]>(500_000).fill(broken).flat());
      },
    ],
    ["数値だけの行が続く文字のファイル", () => new TextEncoder().encode(`試料\n${"1.0E-5\t2\n".repeat(400_000)}`)],
  ];
  for (const [name, build] of heavy) {
    it(`${name}でも、すぐに終わる`, () => {
      const bytes = build();
      const started = performance.now();
      extractLegacyOfficeText(bytes, { forSearch: true });
      expect(performance.now() - started).toBeLessThan(3000);
    });
  }

  it("セクタの鎖が輪になっていても終わる", () => {
    const bytes = buildTwiceSavedPpt();
    // FAT（最初のセクタ）で、データの 2 つ目のセクタの次を、1 つ目に戻す
    new DataView(bytes.buffer).setUint32(512 + 3 * 4, 2, true);
    expect(["読めた", "corrupt"]).toContain(reasonOf(bytes));
  });
});
