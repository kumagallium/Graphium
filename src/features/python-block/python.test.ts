// Python ブロックの出力の検証（枠から来る値は信用しない）

import { describe, expect, it } from "vitest";
import {
  PYTHON_MAX_CODE_CHARS,
  PYTHON_MAX_IMAGES,
  PYTHON_MAX_TEXT_CHARS,
  PYTHON_RESULT_TYPE,
  PYTHON_STATUS_TYPE,
  isValidImageBase64,
  parsePythonResult,
  parsePythonStatus,
  parseRuntimeState,
  pythonCodeOf,
  pythonSandboxSrc,
} from "./python";

const TOKEN = "tok-1";

/** 幅・高さだけ本物の PNG ヘッダー（署名 + IHDR）。描画はしないのでデータ部は空でよい */
function makePng(w: number, h: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString("base64");
}
const PNG = makePng(100, 80);
const msg = (extra: Record<string, unknown> = {}) => ({ type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "", stderr: "", images: [], ...extra });

describe("pythonCodeOf", () => {
  it("文字列でなければ空・上限で切る", () => {
    expect(pythonCodeOf({ code: 1 })).toBe("");
    expect(pythonCodeOf({ code: { a: 1 } })).toBe("");
    expect(pythonCodeOf(null)).toBe("");
    expect(pythonCodeOf({ code: "print(1)" })).toBe("print(1)");
    expect(pythonCodeOf({ code: "x".repeat(PYTHON_MAX_CODE_CHARS + 10) })).toHaveLength(PYTHON_MAX_CODE_CHARS);
  });
});

describe("parsePythonResult", () => {
  it("token が違う・種類が違う・オブジェクトでないものは捨てる", () => {
    expect(parsePythonResult(msg({ token: "other" }), TOKEN)).toBeNull();
    expect(parsePythonResult({ ...msg(), type: "graphium:other" }, TOKEN)).toBeNull();
    expect(parsePythonResult(null, TOKEN)).toBeNull();
    expect(parsePythonResult("x", TOKEN)).toBeNull();
  });

  it("正しい結果を取り出す（型が違う値は空にする）", () => {
    const r = parsePythonResult(msg({ stdout: "10", stderr: 5, error: "boom", repr: "42", images: "no" }), TOKEN);
    expect(r).toEqual({ stdout: "10", stderr: "", images: [], packages: [], imported: [], error: "boom", repr: "42" });
  });

  it("不正な base64 の画像は捨て、正しいものだけ残す", () => {
    const r = parsePythonResult(
      msg({ images: [PNG, "<script>alert(1)</script>", "data:image/png;base64,AAAA", "a b", "", 5, null, "AAAA\" onerror=\"x"] }),
      TOKEN,
    );
    expect(r?.images).toEqual([PNG]);
    expect(isValidImageBase64(PNG)).toBe(true);
    expect(isValidImageBase64("AA AA")).toBe(false);
  });

  it("上限: 図は 8 枚・1 枚 2 MB・テキストは合計 200 KB", () => {
    const ok = PNG;
    const tooBig = "A".repeat(Math.ceil((2 * 1024 * 1024 * 4) / 3) + 8);
    const r = parsePythonResult(msg({ images: [...Array(12).fill(ok), tooBig] }), TOKEN);
    expect(r?.images).toHaveLength(PYTHON_MAX_IMAGES);
    expect(parsePythonResult(msg({ images: [tooBig] }), TOKEN)?.images).toEqual([]);
    const t = parsePythonResult(msg({ stdout: "a".repeat(PYTHON_MAX_TEXT_CHARS * 2), stderr: "b".repeat(1000) }), TOKEN)!;
    expect(t.stdout.length + t.stderr.length).toBeLessThanOrEqual(PYTHON_MAX_TEXT_CHARS);
  });
});

describe("PNG の署名と大きさ", () => {
  it("PNG の署名でないもの・IHDR でないものは捨てる", () => {
    expect(isValidImageBase64("AAAA".repeat(20))).toBe(false);
    expect(isValidImageBase64(Buffer.from("GIF89a" + "x".repeat(40)).toString("base64"))).toBe(false);
    const noIhdr = Buffer.from(PNG, "base64");
    noIhdr.write("IDAT", 12, "ascii");
    expect(isValidImageBase64(noIhdr.toString("base64"))).toBe(false);
    // 短すぎる（ヘッダーを読めない）
    expect(isValidImageBase64(PNG.slice(0, 20))).toBe(false);
  });
  it("幅・高さは各 4096 以下、画素数は 16M 以下のものだけ", () => {
    expect(isValidImageBase64(makePng(4096, 4096))).toBe(true);
    expect(isValidImageBase64(makePng(4097, 10))).toBe(false);
    expect(isValidImageBase64(makePng(10, 4097))).toBe(false);
    expect(isValidImageBase64(makePng(0, 10))).toBe(false);
    expect(isValidImageBase64(makePng(65535, 65535))).toBe(false);
    expect(isValidImageBase64(makePng(2 ** 31, 2 ** 31))).toBe(false);
    expect(parsePythonResult({ type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "", stderr: "", images: [makePng(5000, 5)] }, TOKEN)?.images).toEqual([]);
  });
});

describe("parsePythonStatus / parseRuntimeState / src", () => {
  it("進行は既知の phase と token が合うものだけ", () => {
    for (const phase of ["loading-runtime", "loading-packages", "running"]) {
      expect(parsePythonStatus({ type: PYTHON_STATUS_TYPE, token: TOKEN, phase }, TOKEN)).toBe(phase);
    }
    expect(parsePythonStatus({ type: PYTHON_STATUS_TYPE, token: TOKEN, phase: "hack" }, TOKEN)).toBeNull();
    expect(parsePythonStatus({ type: PYTHON_STATUS_TYPE, token: "x", phase: "running" }, TOKEN)).toBeNull();
  });

  it("導入の状態は形が合うものだけ", () => {
    expect(parseRuntimeState({ installed: true, installing: false, progress: null, error: null, version: "1" })?.installed).toBe(true);
    expect(parseRuntimeState({ installed: "yes" })).toBeNull();
    expect(parseRuntimeState(null)).toBeNull();
  });

  it("枠の src は sandboxSrc と同じ規則（Web は同じオリジン・クエリなし）", () => {
    expect(pythonSandboxSrc()).toBe("/python-sandbox");
  });
});
