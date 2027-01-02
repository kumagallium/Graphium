// 残した実行結果（props.output）の検証・古い結果の判定・保存形の組み立て

import { describe, expect, it } from "vitest";
import {
  PYTHON_MAX_IMAGES,
  PYTHON_MAX_PACKAGES,
  PYTHON_MAX_TEXT_CHARS,
  PYTHON_RESULT_TYPE,
  buildPythonOutput,
  isOutputStale,
  importedPackageLabels,
  parseImported,
  parsePackages,
  parsePythonOutput,
  parsePythonResult,
  pngSizeOfBase64,
  sha256Hex,
  stringifyPythonOutput,
  type PythonOutput,
} from "./python";

const SHA = "a".repeat(64);
const good = (extra: Partial<PythonOutput> = {}): PythonOutput => ({
  v: 1,
  ranAt: "2026-12-11T03:04:05.000Z",
  codeSha256: SHA,
  runtime: "pyodide 314.0.8",
  packages: [{ name: "numpy", version: "2.4.1" }],
  stdout: "10\n",
  stderr: "",
  repr: "",
  error: "",
  images: [{ fileId: "file_abc-1", width: 100, height: 80 }],
  ...extra,
});
const parse = (o: unknown) => parsePythonOutput(typeof o === "string" ? o : JSON.stringify(o));

describe("parsePythonOutput", () => {
  it("正しい形は取り出せる", () => {
    expect(parse(good())).toEqual(good());
    expect(parsePythonOutput(stringifyPythonOutput(good()))).toEqual(good());
  });

  it("行の印に使った列名は rowKeys に分けて残す（前の版でも結果を読めるように）", () => {
    const write = { tableBlockId: "t1", column: "結果", texts: ["1"], rows: '1:0a1b2c3d:["試料","T:[K]"]' };
    const saved = stringifyPythonOutput({ ...good(), writes: [write] });
    expect(JSON.parse(saved).writes).toEqual([{ ...write, rows: "1:0a1b2c3d", rowKeys: ["試料", "T:[K]"] }]);
    expect(parsePythonOutput(saved)?.writes).toEqual([write]);
    expect(parsePythonOutput(saved.replace('"rowKeys":["試料"', '"rowKeys":[1'))).toBeNull();
  });

  it("空・文字列でない・JSON でない・配列・知らない v は読まない", () => {
    for (const raw of [undefined, null, 5, "", "{", "[]", "null", "5"]) expect(parsePythonOutput(raw as never)).toBeNull();
    expect(parse({ ...good(), v: 2 })).toBeNull();
    expect(parse({ ...good(), v: "1" })).toBeNull();
  });

  it("欄の型・文字種が外れたら丸ごと読まない", () => {
    const bad: unknown[] = [
      { ...good(), ranAt: "yesterday" },
      { ...good(), ranAt: 5 },
      { ...good(), codeSha256: "XYZ" },
      { ...good(), runtime: "node 20" },
      { ...good(), runtime: "pyodide <script>" },
      { ...good(), stdout: 5 },
      { ...good(), error: null },
      { ...good(), packages: "numpy" },
      { ...good(), packages: [{ name: "a b", version: "1" }] },
      { ...good(), packages: [{ name: "numpy", version: "<1>" }] },
      { ...good(), packages: [{ name: "numpy" }] },
      { ...good(), images: "x" },
      { ...good(), images: [{ fileId: "https://evil.example/a.png", width: 1, height: 1 }] },
      { ...good(), images: [{ fileId: "a/b", width: 1, height: 1 }] },
      { ...good(), images: [{ fileId: "ok", width: 0, height: 1 }] },
      { ...good(), images: [{ fileId: "ok", width: 1.5, height: 1 }] },
      { ...good(), images: [{ fileId: "ok", width: 5000, height: 1 }] },
      { ...good(), images: [null] },
    ];
    for (const b of bad) expect(parse(b), JSON.stringify(b).slice(0, 80)).toBeNull();
  });

  it("上限: テキスト 200 KB・図 8 枚・パッケージ 100 件・全体の大きさ", () => {
    expect(parse(good({ stdout: "a".repeat(PYTHON_MAX_TEXT_CHARS) }))).not.toBeNull();
    expect(parse(good({ stdout: "a".repeat(PYTHON_MAX_TEXT_CHARS), stderr: "b" }))).toBeNull();
    const img = { fileId: "f", width: 1, height: 1 };
    expect(parse(good({ images: Array(PYTHON_MAX_IMAGES).fill(img) }))).not.toBeNull();
    expect(parse(good({ images: Array(PYTHON_MAX_IMAGES + 1).fill(img) }))).toBeNull();
    const pk = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, version: "1.0" }));
    expect(parse(good({ packages: pk(PYTHON_MAX_PACKAGES) }))).not.toBeNull();
    expect(parse(good({ packages: pk(PYTHON_MAX_PACKAGES + 1) }))).toBeNull();
    // 全体の大きさ（JSON の文字数）
    expect(parse("{\"v\":1,\"pad\":\"" + "x".repeat(600 * 1024) + "\"}")).toBeNull();
  });

  it("版が空のパッケージ（lock から取れなかった）は許す", () => {
    expect(parse(good({ packages: [{ name: "numpy", version: "" }] }))?.packages).toEqual([{ name: "numpy", version: "" }]);
  });
});

describe("パッケージの検証（枠からの結果）", () => {
  it("形の合わないものは捨て、100 件で切る", () => {
    expect(parsePackages([{ name: "numpy", version: "2.4.1" }, { name: "<b>", version: "1" }, 5, null])).toEqual([{ name: "numpy", version: "2.4.1" }]);
    expect(parsePackages("x")).toEqual([]);
    expect(parsePackages(Array.from({ length: 300 }, (_, i) => ({ name: `p${i}`, version: "1" })))).toHaveLength(PYTHON_MAX_PACKAGES);
  });

  it("parsePythonResult は packages も検証して通す（無ければ空）", () => {
    const base = { type: PYTHON_RESULT_TYPE, token: "t", stdout: "", stderr: "", images: [] };
    expect(parsePythonResult({ ...base, packages: [{ name: "numpy", version: "2.4.1" }, { name: "x y", version: "1" }] }, "t")?.packages).toEqual([{ name: "numpy", version: "2.4.1" }]);
    expect(parsePythonResult(base, "t")?.packages).toEqual([]);
  });
});

describe("古い結果の判定", () => {
  it("コードのハッシュが違えば古い。同じコードなら同じハッシュ", async () => {
    const a = await sha256Hex("print(1)");
    const b = await sha256Hex("print(1) ");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(await sha256Hex("print(1)"));
    expect(isOutputStale(good({ codeSha256: a }), a)).toBe(false);
    expect(isOutputStale(good({ codeSha256: a }), b)).toBe(true);
  });
});

describe("残す形を作る", () => {
  it("実行結果と保存済みの図から作る。runtime は「pyodide <版>」。図は 8 枚まで", () => {
    const o = buildPythonOutput({
      result: { stdout: "1", stderr: "w", images: [], packages: [{ name: "numpy", version: "2.4.1" }], imported: ["numpy"], error: "boom", repr: "42" },
      images: Array.from({ length: 10 }, (_, i) => ({ fileId: `f${i}`, width: 1, height: 1 })),
      codeSha256: SHA,
      runtimeVersion: "314.0.8",
      ranAt: "2026-12-11T00:00:00.000Z",
    });
    expect(o).toMatchObject({ v: 1, runtime: "pyodide 314.0.8", stdout: "1", stderr: "w", error: "boom", repr: "42", ranAt: "2026-12-11T00:00:00.000Z" });
    expect(o.images).toHaveLength(8);
    expect(o.imported).toEqual(["numpy"]);
    // 作ったものは検証にも通る
    expect(parsePythonOutput(stringifyPythonOutput(o))).not.toBeNull();
  });

  it("PNG の幅・高さを読む", () => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8);
    b.write("IHDR", 12, "ascii");
    b.writeUInt32BE(640, 16);
    b.writeUInt32BE(480, 20);
    expect(pngSizeOfBase64(b.toString("base64"))).toEqual({ width: 640, height: 480 });
    expect(pngSizeOfBase64("!!")).toBeNull();
  });

  it("「最後の実行」の行は、直接 import したパッケージだけを版つきで出す（依存は出さない・imported が無ければ空）", () => {
    const pk = [
      { name: "contourpy", version: "1.3.3" },
      { name: "matplotlib", version: "3.10.8" },
      { name: "numpy", version: "2.4.6" },
      { name: "pandas", version: "" },
    ];
    expect(importedPackageLabels({ packages: pk, imported: ["numpy", "matplotlib"] })).toEqual(["numpy 2.4.6", "matplotlib 3.10.8"]);
    expect(importedPackageLabels({ packages: pk, imported: ["pandas", "ghost"] })).toEqual(["pandas", "ghost"]);
    expect(importedPackageLabels({ packages: pk })).toEqual([]);
    expect(importedPackageLabels({ packages: pk, imported: [] })).toEqual([]);
  });

  it("imported は任意（旧形式も読む）。あれば名前の形・件数・型を検証し、外れたら読まない", () => {
    expect(parse(good())?.imported).toBeUndefined();
    expect(parse(good({ imported: ["numpy"] }))?.imported).toEqual(["numpy"]);
    expect(parse({ ...good(), imported: "numpy" })).toBeNull();
    expect(parse({ ...good(), imported: ["a b"] })).toBeNull();
    expect(parse({ ...good(), imported: [5] })).toBeNull();
    expect(parse(good({ imported: Array.from({ length: PYTHON_MAX_PACKAGES + 1 }, (_, i) => `p${i}`) }))).toBeNull();
  });

  it("枠から来た imported は、形の合わないものを捨て・重複を除き・100 件で切る", () => {
    expect(parseImported(["numpy", "numpy", "<x>", 5, "matplotlib"])).toEqual(["numpy", "matplotlib"]);
    expect(parseImported("x")).toEqual([]);
    expect(parseImported(Array.from({ length: 300 }, (_, i) => `p${i}`))).toHaveLength(PYTHON_MAX_PACKAGES);
  });
});
