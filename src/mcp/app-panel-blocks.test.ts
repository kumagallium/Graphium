// app-panel-blocks.ts（MCP からノートに MCP Apps のパネルを置く部品）のテスト

import { describe, expect, it } from "vitest";

import {
  MAX_PANELS,
  MAX_PANELS_TOTAL_CHARS,
  MAX_PANEL_INPUT_CHARS,
  PanelPlacementError,
  checkPanelCount,
  markdownWithPanelsToBlocks,
  panelPlacementToBlock,
  remainingPanelBlocks,
  type PanelPlacement,
} from "./app-panel-blocks";
import { blockPropsToPanel, MCP_APP_RESULT_MAX_CHARS } from "../blocks/mcp-app/panel-props";

const chem: PanelPlacement = {
  server: "chempane",
  tool: "show_molecule",
  resourceUri: "ui://chempane/viewer.html",
  input: { smiles: "CCO" },
  result: { content: [{ type: "text", text: "ethanol" }], structuredContent: { atoms: 9 } },
};

describe("panelPlacementToBlock", () => {
  it("アプリが読むのと同じ props の mcpApp ブロックにする", () => {
    const block = panelPlacementToBlock(chem, "panels[0]") as any;
    expect(block.type).toBe("mcpApp");
    expect(block.id).toMatch(/^[A-Za-z0-9-]+$/);
    expect(block.props).toMatchObject({ server: "chempane", tool: "show_molecule", resourceUri: "ui://chempane/viewer.html", resultOmitted: false, snapshotFileId: "" });
    expect(blockPropsToPanel(block.props)).toEqual({
      server: "chempane",
      tool: "show_molecule",
      resourceUri: "ui://chempane/viewer.html",
      input: { smiles: "CCO" },
      result: chem.result,
    });
  });

  it("結果が無くても置ける（開いたときに入力だけで描く）", () => {
    const block = panelPlacementToBlock({ server: "drawio", tool: "open", resourceUri: "ui://drawio/app" }, "p") as any;
    expect(block.props.result).toBe("");
    expect(block.props.input).toBe("{}");
  });

  it("結果が 512 KB を超えるときは載せない（resultOmitted）", () => {
    const big = { content: [{ type: "text", text: "x".repeat(MCP_APP_RESULT_MAX_CHARS + 10) }] };
    const block = panelPlacementToBlock({ ...chem, result: big }, "p") as any;
    expect(block.props.result).toBe("");
    expect(block.props.resultOmitted).toBe(true);
  });

  it("ui:// でない resourceUri・空の名前・形の違う値は断る", () => {
    expect(() => panelPlacementToBlock({ ...chem, resourceUri: "https://evil.example/app.html" }, "p")).toThrow(PanelPlacementError);
    expect(() => panelPlacementToBlock({ ...chem, resourceUri: "javascript:alert(1)" }, "p")).toThrow(/ui:\/\//);
    expect(() => panelPlacementToBlock({ ...chem, server: "  " }, "p")).toThrow(/server/);
    expect(() => panelPlacementToBlock({ ...chem, input: [1, 2] as any }, "p")).toThrow(/input/);
    expect(() => panelPlacementToBlock({ ...chem, result: "text" as any }, "p")).toThrow(/result/);
    expect(() => panelPlacementToBlock(null as any, "p")).toThrow(PanelPlacementError);
  });

  it("アプリの検査を通らない長さの値は置かない", () => {
    expect(() => panelPlacementToBlock({ ...chem, tool: "t".repeat(300) }, "p")).toThrow(/検査/);
    expect(() => panelPlacementToBlock({ ...chem, resourceUri: `ui://${"a".repeat(3000)}` }, "p")).toThrow(/検査/);
  });
});

describe("markdownWithPanelsToBlocks", () => {
  it("行だけの印の位置にパネルが入り、前後の Markdown はそのままブロックになる", () => {
    const used = new Set<number>();
    const blocks = markdownWithPanelsToBlocks("## 分子\n\n説明。\n<!-- panel:0 -->\n## 図\n<!--panel: 1-->\n後書き。", [chem, { ...chem, tool: "draw" }], used, "body") as any[];
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "mcpApp", "heading", "mcpApp", "paragraph"]);
    expect(blocks[4].props.tool).toBe("draw");
    expect([...used].sort()).toEqual([0, 1]);
  });

  it("文の途中の印・コードの囲みの中の印はパネルにしない", () => {
    const used = new Set<number>();
    const blocks = markdownWithPanelsToBlocks("文中の <!-- panel:0 --> は文字。\n\n```\n<!-- panel:0 -->\n```", [chem], used, "body") as any[];
    expect(blocks.some((b) => b.type === "mcpApp")).toBe(false);
    expect(used.size).toBe(0);
  });

  it("無い番号・同じパネルの 2 回目は断る", () => {
    expect(() => markdownWithPanelsToBlocks("<!-- panel:1 -->", [chem], new Set(), "body")).toThrow(/panel:1/);
    expect(() => markdownWithPanelsToBlocks("<!-- panel:0 -->\n<!-- panel:0 -->", [chem], new Set(), "body")).toThrow(/2 回/);
  });

  it("置かなかったパネルは remainingPanelBlocks で渡した順に出る", () => {
    const used = new Set<number>([1]);
    const rest = remainingPanelBlocks([chem, chem, { ...chem, tool: "third" }], used) as any[];
    expect(rest.map((b) => b.props.tool)).toEqual(["show_molecule", "third"]);
  });
});

describe("checkPanelCount", () => {
  it(`無ければ空・${MAX_PANELS} 個を超えたら断る`, () => {
    expect(checkPanelCount(undefined)).toEqual([]);
    expect(() => checkPanelCount("x")).toThrow(PanelPlacementError);
    expect(() => checkPanelCount(Array.from({ length: MAX_PANELS + 1 }, () => chem))).toThrow(/までです/);
  });
});

describe("点検で足した守り", () => {
  it("外の AI が置いた印（openGate: ai）を付ける", () => {
    expect((panelPlacementToBlock(chem, "p") as any).props.openGate).toBe("ai");
  });

  it("名前に制御文字・書式文字（RTL の上書きなど）があれば断る", () => {
    expect(() => panelPlacementToBlock({ ...chem, server: "chem‮enap" }, "p")).toThrow(/使えない文字/);
    expect(() => panelPlacementToBlock({ ...chem, tool: "a\u0007b" }, "p")).toThrow(/使えない文字/);
  });

  it("入力は 1 つ 512 KB まで、入力と載せる結果の合計は 2 MB まで", () => {
    const bigInput = { s: "x".repeat(MAX_PANEL_INPUT_CHARS) };
    expect(() => checkPanelCount([{ ...chem, input: bigInput }])).toThrow(/input が大きすぎます/);
    const near = { s: "x".repeat(MAX_PANEL_INPUT_CHARS - 100) };
    expect(() => checkPanelCount(Array.from({ length: 5 }, () => ({ ...chem, input: near })))).toThrow(/合わせて大きすぎます/);
    // 512 KB を超える結果は載せないので合計に数えない
    const hugeResult = { content: [{ type: "text", text: "x".repeat(MAX_PANELS_TOTAL_CHARS) }] };
    expect(checkPanelCount([{ ...chem, result: hugeResult }])).toHaveLength(1);
  });

  it("CRLF の本文でも印を読む", () => {
    const blocks = markdownWithPanelsToBlocks("a\r\n\r\n<!-- panel:0 -->\r\n\r\nb", [chem], new Set(), "body") as any[];
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "mcpApp", "paragraph"]);
  });

  it("囲みは同じ記号・同じ長さ以上で閉じる。中の別の記号・info 付きの行では閉じない。4 つ字下げの印は文字", () => {
    const md = "````text\n~~~\n```js\n<!-- panel:0 -->\n````\n\n    <!-- panel:0 -->";
    const used = new Set<number>();
    const blocks = markdownWithPanelsToBlocks(md, [chem], used, "body") as any[];
    expect(blocks.some((b) => b.type === "mcpApp")).toBe(false);
    expect(used.size).toBe(0);
  });

  it("4 桁以上の番号は印として読まない（そのまま文字）", () => {
    const blocks = markdownWithPanelsToBlocks(`<!-- panel:${"9".repeat(400)} -->`, [chem], new Set(), "body") as any[];
    expect(blocks.some((b) => b.type === "mcpApp")).toBe(false);
  });
});
