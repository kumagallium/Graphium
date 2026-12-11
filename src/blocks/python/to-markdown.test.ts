// @vitest-environment jsdom
// Python ブロックの Markdown 書き出し: 出力に ``` が含まれても外側の囲みが破れない（実際の書き出し経路で見る）

import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/download-file", () => ({ downloadBlob: vi.fn(async () => {}) }));
vi.mock("../../features/navigation/index-file", () => ({ readIndexFile: async () => null }));
vi.mock("../../features/mobile-capture/capture-store", () => ({ readCaptureIndex: async () => null }));
vi.mock("../../features/identity/store", () => ({ loadAuthorIdentity: () => null }));

import { graphiumDocToMarkdown } from "../../features/markdown-export/doc-to-markdown";
import type { GraphiumDocument } from "../../lib/document-types";
import { pythonToMarkdown } from "./to-markdown";

const out = (extra: Record<string, unknown>) =>
  JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images: [], ...extra });

describe("pythonToMarkdown: 囲みの長さ", () => {
  it("出力に ``` が含まれても、囲みは中身の最長のバッククォート連続＋1（最低 3）で、中身に破られない", () => {
    const ctx = { children: [] } as never;
    const r = pythonToMarkdown({ type: "python", props: { code: "print(1)", output: out({ stdout: "a\n```\nb\n`````\nc" }) } } as never, ctx);
    expect(r).toHaveLength(2);
    const text = (r[1] as any).content[0].text as string;
    expect(text).toContain("```");
  });

  it("書き出された Markdown の囲みが、出力の中の ``` より長い", async () => {
    const doc = {
      version: 6, title: "t", createdAt: "x", modifiedAt: "x",
      pages: [{ id: "main", title: "t", labels: {}, provLinks: [], knowledgeLinks: [], blocks: [
        { id: "py", type: "python", props: { code: "print('```')", output: out({ stdout: "a\n```\nb\n`````\nc", error: "boom\n```\nx" }) }, content: [], children: [] },
      ] }],
    } as unknown as GraphiumDocument;
    const md = await graphiumDocToMarkdown(doc);
    // 囲み（開き〜閉じ）を順に取り出し、閉じは開きと同じ長さで、中身のどのバッククォート連続よりも長いことを確かめる
    const lines = md.split("\n");
    const bodies: string[] = [];
    for (let k = 0; k < lines.length; k++) {
      const m = /^(`{3,})(python|text)$/.exec(lines[k]);
      if (!m) continue;
      let e = k + 1;
      while (e < lines.length && lines[e] !== m[1]) e++;
      expect(e, "閉じの囲みが開きと同じ長さで見つかる").toBeLessThan(lines.length);
      const inner = lines.slice(k + 1, e).join("\n");
      const longest = Math.max(0, ...(inner.match(/`+/g) ?? []).map((x) => x.length));
      expect(m[1].length).toBeGreaterThan(longest);
      expect(m[1].length).toBeGreaterThanOrEqual(3);
      bodies.push(inner);
      k = e;
    }
    // コード・標準出力・例外の 3 つが、それぞれ 1 つの囲みに収まる
    expect(bodies).toEqual(["print('```')", "a\n```\nb\n`````\nc", "boom\n```\nx"]);
  });
});
