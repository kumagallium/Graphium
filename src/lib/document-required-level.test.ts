// 要る段の計算（試作）。D-12 の案 a の下ごしらえ
import { describe, expect, it } from "vitest";
import { buildCorpus, docsOf } from "../test-support/relation-corpus/corpus";
import { BASE_DOCUMENT_LEVEL, LEVEL_AFTER_GATE, LEVEL_8, LEVEL_9, LEVEL_10, LEVEL_11, LEVEL_12, LEVEL_13, LEVEL_14, LEVEL_15, LEVEL_7_FEATURES, level7FeaturesOf, level7FeaturesOfBlock, requiredDocumentLevel } from "./document-required-level";

const para = (id: string) => ({ id, type: "paragraph", props: {}, content: [], children: [] });
const docOf = (...blocks: unknown[]) => ({ version: 6, title: "t", pages: [{ id: "main", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] });
const mcp = (props: Record<string, unknown>) => ({ id: "m", type: "mcpApp", props: { server: "", tool: "", input: "", result: "", source: "", htmlFileId: "", htmlSha256: "", aiFill: "", htmlTables: "", ...props }, children: [] });
const chart = (config: unknown) => ({ id: "c", type: "chart", props: { config: typeof config === "string" ? config : JSON.stringify(config) }, children: [] });

describe("panelHeight は段に数えない", () => {
  it("取っ手で決めた高さだけの mcpApp ブロックは段 7 の形ではない", () => {
    expect(level7FeaturesOfBlock({ type: "mcpApp", props: { panelHeight: "300" } })).toEqual([]);
  });
});

describe("requiredDocumentLevel: v0.195.0 より後に足した形を含むノートだけ段 7", () => {
  it("足した形が無いノートは段 6（既定値のままの props では上げない）", () => {
    expect(requiredDocumentLevel(docOf(para("a")))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(mcp({})))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(mcp({ source: "server", server: "s", tool: "t" })))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(chart({ chartType: "line", series: [{ yColumn: "y" }] })))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(chart({ chartType: "histogram", series: [{ yColumn: "y", groupColumn: "  " }] })))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(chart("")))).toBe(BASE_DOCUMENT_LEVEL);
    expect(requiredDocumentLevel(docOf(chart("{壊れた JSON")))).toBe(BASE_DOCUMENT_LEVEL);
  });

  it("足した形を 1 つでも含めば段 7（形ごと）", () => {
    const cases: [string, unknown][] = [
      ["mcpApp.source=html", mcp({ source: "html" })],
      ["mcpApp.htmlFileId", mcp({ htmlFileId: "file-1" })],
      ["mcpApp.htmlSha256", mcp({ htmlSha256: "abc" })],
      ["mcpApp.aiFill", mcp({ aiFill: "{\"ask\":\"x\"}" })],
      ["mcpApp.htmlTables", mcp({ htmlTables: "{\"v\":1,\"noteId\":\"n\",\"sha\":\"s\",\"ids\":[\"t1\"]}" })],
      ["mcpApp.openGate", mcp({ openGate: "ai" })],
      ["mcpApp.inputSources", mcp({ inputSources: '{"v":1,"sources":[]}' })],
      ["mcpApp.serverReport", mcp({ serverReport: '{"name":"x","version":"1"}' })],
      ["block.python", { id: "py", type: "python", props: {}, content: [], children: [] }],
      ["python.output", { id: "py2", type: "python", props: { output: "{}" }, content: [], children: [] }],
      ["python.caption", { id: "py3", type: "python", props: { caption: "図" }, content: [], children: [] }],
      ["calc.scope", { id: "c", type: "calc", props: { source: "x = 1", scope: "note" }, children: [] }],
      ["calc.units", { id: "c", type: "calc", props: { source: "x = 1", units: "header" }, children: [] }],
      ["block.pageBreak", { id: "pb", type: "pageBreak", props: {}, children: [] }],
      ["block.ink", { id: "ink", type: "ink", props: { strokes: "", height: 280 }, children: [] }],
      ["ink.fromImage", { id: "ink2", type: "ink", props: { strokes: "", height: 280, fromImage: "{}" }, children: [] }],
      ["chart.chartType=box", chart({ chartType: "box", series: [] })],
      ["chart.series.groupColumn", chart({ chartType: "line", series: [{ sourceBlockId: "t1", yColumn: "y", groupColumn: "g" }] })],
    ];
    expect(cases.map(([id]) => id)).toEqual(LEVEL_7_FEATURES.map((f) => f.id));
    for (const [id, block] of cases) {
      // python.output は python ブロックの中の形なので、ブロックの種類（block.python）も数える
      expect(level7FeaturesOfBlock(block), id).toEqual(id.startsWith("python.") ? ["block.python", id] : id === "ink.fromImage" ? ["block.ink", id] : [id]);
      // python.output だけが段 8（v0.214.0〜v0.218.x は output を知らないので、段 7 のままにしない）
      // mcpApp.openGate は段 9（v0.219.0〜v0.220.x は段 8 を知っているが openGate を知らず、保存で印を消す）
      const expected = id === "python.output" ? LEVEL_8 : id === "python.caption" ? LEVEL_14 : id === "mcpApp.openGate" ? LEVEL_9 : id === "calc.scope" ? LEVEL_10 : id === "calc.units" ? LEVEL_13 : id === "mcpApp.inputSources" || id === "mcpApp.serverReport" ? LEVEL_11 : id === "block.ink" ? LEVEL_12 : id === "ink.fromImage" ? LEVEL_15 : LEVEL_AFTER_GATE;
      expect(requiredDocumentLevel(docOf(para("a"), block)), id).toBe(expected);
    }
  });

  it("段は含む形のうち最も新しいもの。python ブロックだけなら 7、output があれば 8、output を消せば 7 に戻る", () => {
    const py = (props: Record<string, unknown>) => ({ id: "py", type: "python", props, content: [], children: [] });
    expect(requiredDocumentLevel(docOf(para("a"), py({ code: "x" })))).toBe(7);
    expect(requiredDocumentLevel(docOf(py({ code: "x", output: "{}" }), chart({ chartType: "box" })))).toBe(8);
    expect(requiredDocumentLevel(docOf(py({ code: "x", output: "" })))).toBe(7);
  });

  it("外の AI が置いた印があれば段 9。利用者が開いて印が空になれば下の段に戻る", () => {
    expect(requiredDocumentLevel(docOf(para("a"), mcp({ openGate: "ai" })))).toBe(9);
    expect(requiredDocumentLevel(docOf(para("a"), mcp({ openGate: "" })))).toBe(BASE_DOCUMENT_LEVEL);
  });

  it("子のブロック・2 ページ目も歩く。形を消せば 6 に戻る（毎回、本文から計算）", () => {
    const nested = { id: "s", type: "step", props: {}, content: [], children: [para("p"), mcp({ source: "html", htmlFileId: "f" })] };
    expect(level7FeaturesOf(docOf(nested))).toEqual(["mcpApp.source=html", "mcpApp.htmlFileId"]);
    const twoPages = { version: 6, title: "t", pages: [{ id: "main", blocks: [para("a")] }, { id: "p2", blocks: [chart({ chartType: "box" })] }] };
    expect(requiredDocumentLevel(twoPages)).toBe(LEVEL_AFTER_GATE);
    expect(requiredDocumentLevel({ ...twoPages, pages: [twoPages.pages[0]] })).toBe(BASE_DOCUMENT_LEVEL);
  });

  it("アプリが読まない系列（sourceBlockId か yColumn が文字列でない）の groupColumn は数えない（数えすぎで、ふつうのノートを 7 にしない）", () => {
    for (const s of [{ yColumn: "y", groupColumn: "g" }, { sourceBlockId: "t1", groupColumn: "g" }, { sourceBlockId: 5, yColumn: "y", groupColumn: "g" }]) {
      expect(requiredDocumentLevel(docOf(chart({ chartType: "line", series: [s] })))).toBe(BASE_DOCUMENT_LEVEL);
    }
  });

  it("文書の形をしていない値・欠けた欄でも投げず、段 6", () => {
    for (const bad of [null, undefined, 5, "x", [], {}, { pages: null }, { pages: [null, 5, { blocks: "x" }, { blocks: [null, 5, { type: "mcpApp" }, { type: "chart", props: { config: 5 } }] }] }]) {
      expect(requiredDocumentLevel(bad)).toBe(BASE_DOCUMENT_LEVEL);
    }
  });

  it("見本の束: 段 7 になるのは、足した形を実際に持つノートだけ（自作の HTML のブロックを持つ media-blocks）", () => {
    const corpus = buildCorpus();
    let n = 0;
    const level7: string[] = [];
    for (const route of ["raw", "app"] as const) {
      for (const c of docsOf(corpus, route)) {
        n++;
        const found = level7FeaturesOf(c.doc);
        if (found.length > 0) level7.push(`${route}:${c.id}:${found.join("+")}`);
      }
    }
    expect(n).toBeGreaterThan(80);
    expect(level7).toEqual(["raw:media-blocks:mcpApp.htmlFileId", "app:media-blocks:mcpApp.htmlFileId"]);
  });
});
