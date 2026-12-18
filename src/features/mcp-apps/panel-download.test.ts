import { describe, expect, it } from "vitest";
import {
  DOWNLOAD_MAX_BYTES,
  DOWNLOAD_MAX_FILES,
  DOWNLOAD_NAME_MAX,
  base64DecodedSize,
  fileNameFor,
  formatBytes,
  planDownload,
} from "./panel-download";

const text = (uri: string, t: string, mimeType?: string) => ({ type: "resource", resource: { uri, text: t, ...(mimeType ? { mimeType } : {}) } });
const blob = (uri: string, b: string, mimeType?: string) => ({ type: "resource", resource: { uri, blob: b, ...(mimeType ? { mimeType } : {}) } });

describe("fileNameFor", () => {
  it("uri の最後の区切りを名前にする（クエリ・ハッシュは除く）", () => {
    expect(fileNameFor("file:///a/b/report.csv?x=1#y", "")).toBe("report.csv");
    expect(fileNameFor("app://x/a%20b.txt", "")).toBe("a b.txt");
  });
  it("パス区切り・制御文字・先頭のドット・記号を除く", () => {
    expect(fileNameFor("x://h/..%2F..%2Fetc%2Fpasswd", "")).toBe("etcpasswd");
    expect(fileNameFor("x://h/a\\b\\c.txt", "")).toBe("c.txt");
    expect(fileNameFor("x://h/.hidden", "")).toBe("hidden");
    expect(fileNameFor("x://h/a%00b%0A:c.txt", "")).toBe("abc.txt");
  });
  it("空なら download。末尾が区切りなら手前を使う", () => {
    expect(fileNameFor("", "")).toBe("download");
    expect(fileNameFor(undefined, "")).toBe("download");
    expect(fileNameFor("x://h/...", "")).toBe("download");
    expect(fileNameFor("x://h/dir/", "")).toBe("dir");
  });
  it("拡張子が無く mimeType が代表的なものなら足す。あれば足さない", () => {
    expect(fileNameFor("x://h/chart", "image/png")).toBe("chart.png");
    expect(fileNameFor("x://h/chart", "image/jpeg")).toBe("chart.jpg");
    expect(fileNameFor("x://h/chart.dat", "image/png")).toBe("chart.dat");
    expect(fileNameFor("x://h/chart", "application/x-unknown")).toBe("chart");
  });
  it("見えない文字・向きを変える文字を除く（拡張子を偽らせない）", () => {
    expect(fileNameFor("x://h/invoice\u202Egpj.exe", "")).toBe("invoicegpj.exe");
    expect(fileNameFor("x://h/a\u200B\u2066b\uFEFF.txt", "")).toBe("ab.txt");
  });
  it("日本語の長い名前は 200 バイトまで。末尾のドットと空白は除く", () => {
    const n = fileNameFor(`x://h/${"あ".repeat(300)}.csv`, "");
    expect(new TextEncoder().encode(n).length).toBeLessThanOrEqual(200);
    expect(n.endsWith(".csv")).toBe(true);
    expect(fileNameFor("x://h/report. .", "")).toBe("report");
  });
  it("120 文字まで（拡張子は残す）", () => {
    const n = fileNameFor(`x://h/${"a".repeat(300)}.csv`, "");
    expect(n.length).toBe(DOWNLOAD_NAME_MAX);
    expect(n.endsWith(".csv")).toBe(true);
  });
});

describe("base64DecodedSize", () => {
  it("復号後の大きさを数える", () => {
    expect(base64DecodedSize("")).toBe(0);
    expect(base64DecodedSize(btoa("abc"))).toBe(3);
    expect(base64DecodedSize(btoa("abcd"))).toBe(4);
    expect(base64DecodedSize(btoa("ab"))).toBe(2);
  });
  it("base64 でなければ null", () => {
    expect(base64DecodedSize("a$b=")).toBeNull();
    expect(base64DecodedSize("abc")).toBeNull();
  });
});

describe("planDownload", () => {
  it("text と blob を候補にし、大きさは復号後で数える", () => {
    const p = planDownload([text("x://h/a.txt", "あい", "text/plain; charset=utf-8"), blob("x://h/b.bin", btoa("12345"))]);
    expect(p.refused).toBeNull();
    expect(p.files.map((f) => [f.name, f.mimeType, f.size])).toEqual([
      ["a.txt", "text/plain", 6],
      ["b.bin", "", 5],
    ]);
  });
  it("Blob を作れる", async () => {
    const p = planDownload([blob("x://h/b.txt", btoa("hello"), "text/plain")]);
    const b = p.files[0].toBlob();
    expect(b.size).toBe(5);
    expect(b.type).toBe("text/plain");
  });
  it("mimeType は 型/下位型 の形だけ残す", () => {
    expect(planDownload([text("x://h/a", "1", "Text/CSV; charset=utf-8")]).files[0].mimeType).toBe("text/csv");
    expect(planDownload([text("x://h/a.bin", "1", "\u202Etext/csv")]).files[0].mimeType).toBe("");
    expect(planDownload([text("x://h/a.bin", "1", "50 MB")]).files[0].mimeType).toBe("");
  });
  it("resource_link は候補にせず数だけ返す", () => {
    const p = planDownload([{ type: "resource_link", uri: "https://example.com/a.pdf", name: "a" }, text("x://h/a.txt", "x")]);
    expect(p.files).toHaveLength(1);
    expect(p.links).toBe(1);
  });
  it("リンクだけなら候補は 0", () => {
    const p = planDownload([{ type: "resource_link", uri: "https://example.com/a.pdf", name: "a" }]);
    expect(p).toEqual({ files: [], refused: null, links: 1 });
  });
  it("text も blob も無いもの・壊れた base64・形の違うものは候補にしない", () => {
    const p = planDownload([{ type: "resource", resource: { uri: "x://h/a" } }, blob("x://h/b", "!!"), null, 3, { type: "text" }]);
    expect(p.files).toHaveLength(0);
  });
  it("配列でなければ空", () => {
    expect(planDownload(undefined)).toEqual({ files: [], refused: null, links: 0 });
  });
  it("6 件は全体を断る。5 件は通す", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => text(`x://h/${i}.txt`, "a"));
    expect(planDownload(mk(DOWNLOAD_MAX_FILES)).refused).toBeNull();
    const p = planDownload(mk(DOWNLOAD_MAX_FILES + 1));
    expect(p.refused).toBe("too-many");
    expect(p.files).toHaveLength(0);
  });
  it("合計が 50MB を超えたら全体を断る（base64 は復号後で数える）", () => {
    const big = "A".repeat(4 * (Math.ceil(DOWNLOAD_MAX_BYTES / 3) + 1));
    const p = planDownload([blob("x://h/big.bin", big)]);
    expect(p.refused).toBe("too-large");
  });
  it("復号後が上限以下なら通る", () => {
    // 復号後 (50MB - 1) 以下: 4 文字ずつ 3 バイト
    const chars = Math.floor(DOWNLOAD_MAX_BYTES / 3) * 4;
    const p = planDownload([blob("x://h/ok.bin", "A".repeat(chars))]);
    expect(p.refused).toBeNull();
    expect(p.files[0].size).toBe(Math.floor(DOWNLOAD_MAX_BYTES / 3) * 3);
  });
});

describe("formatBytes", () => {
  it("KB と MB", () => {
    expect(formatBytes(10)).toBe("1 KB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
