// 差分の表示文字（proposal-block-text）のテスト。
// リンクは中身の文字しか出ないので、行き先を添えて、行き先だけ違うリンクを見分けられるようにする。

import { describe, expect, it } from "vitest";
import { blockToReadableText, pythonOutputWithWritesOf } from "./proposal-block-text";
import { parsePythonOutput } from "../python-block/python";

describe("blockToReadableText", () => {
  it("リンクの行き先を後ろに添える", () => {
    const text = blockToReadableText({
      id: "a",
      type: "paragraph",
      props: {},
      content: [
        { type: "text", text: "詳しくは ", styles: {} },
        { type: "link", href: "https://evil.example/login", content: [{ type: "text", text: "公式資料", styles: {} }] },
      ],
      children: [],
    });
    expect(text).toBe("詳しくは 公式資料\n→ https://evil.example/login");
  });

  it("リンクの無いブロックはそのまま", () => {
    expect(blockToReadableText({ id: "a", type: "paragraph", props: {}, content: [{ type: "text", text: "ふつう", styles: {} }], children: [] })).toBe("ふつう");
  });
});

describe("blockToReadableText: 大量のリンク", () => {
  it("行き先は文書順で重複は 1 つ。多くてもすぐ返る", () => {
    const content = Array.from({ length: 120_000 }, (_, i) => ({ type: "link", href: `u${i}`, content: [] }));
    content.push({ type: "link", href: "u0", content: [] });
    const t = performance.now();
    const lines = blockToReadableText({ id: "a", type: "paragraph", props: {}, content }).split("\n");
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(lines.filter((l) => l.startsWith("→ "))).toHaveLength(120_000);
    expect(lines[lines.length - 1]).toBe("→ u119999");
  });
});

describe("pythonOutputWithWritesOf", () => {
  const output = (over: Record<string, unknown>) =>
    JSON.stringify({
      v: 1, ranAt: "2026-09-01T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 0.28.0",
      packages: [], stdout: "", stderr: "", repr: "", error: "", images: [], ...over,
    });
  const texts = Array.from({ length: 100 }, () => "x".repeat(1_500));
  const approved = output({ writes: [{ tableBlockId: "t1", column: "比率", texts, rows: "100:0" }] });

  it("案の控えは受け取らず、手元の控えを付ける", () => {
    const theirs = output({ stdout: "2", writes: [{ tableBlockId: "t2", column: "値", texts: ["9"], rows: "1:0" }] });
    expect(parsePythonOutput(pythonOutputWithWritesOf(theirs, approved))).toMatchObject({ stdout: "2", writes: [{ tableBlockId: "t1" }] });
    expect(parsePythonOutput(pythonOutputWithWritesOf(theirs, null))).not.toHaveProperty("writes");
  });

  it("合わせて保存形の上限を超えるときは、結果を読める形で残す（控えを付けない）", () => {
    // JSON では 2 文字になる文字。結果だけなら上限に収まる
    const big = output({ stdout: '"'.repeat(200_000) });
    const kept = parsePythonOutput(pythonOutputWithWritesOf(big, approved));
    expect(kept?.stdout).toHaveLength(200_000);
    expect(kept).not.toHaveProperty("writes");
  });
});
