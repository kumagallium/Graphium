import { describe, expect, it } from "vitest";
import { gateForeignPanels, hasMcpAppPanel } from "./foreign-gate";
import { MCP_APP_OPEN_GATE_AI } from "./panel-props";

describe("gateForeignPanels", () => {
  it("mcpApp に、開くまで読み込まない印を付ける（入れ子の中も）", () => {
    const blocks = [
      { id: "a", type: "paragraph", props: {}, children: [] },
      { id: "b", type: "mcpApp", props: { server: "s", tool: "t", openGate: "" }, children: [] },
      {
        id: "c",
        type: "bulletListItem",
        props: {},
        children: [{ id: "d", type: "mcpApp", props: { server: "s2" }, children: [] }],
      },
    ];
    const out = gateForeignPanels(blocks);
    expect(out[1].props).toMatchObject({ server: "s", tool: "t", openGate: MCP_APP_OPEN_GATE_AI });
    expect(out[2].children[0].props).toMatchObject({ server: "s2", openGate: MCP_APP_OPEN_GATE_AI });
    // 元の木は変えない
    expect(blocks[1].props.openGate).toBe("");
    expect((blocks[2].children[0].props as Record<string, unknown>).openGate).toBeUndefined();
    // 関係のないブロックは同じ参照のまま
    expect(out[0]).toBe(blocks[0]);
  });

  it("mcpApp が無ければ、元の配列をそのまま返す", () => {
    const blocks = [{ id: "a", type: "paragraph", props: {}, children: [{ id: "b", type: "calc", props: {}, children: [] }] }];
    expect(gateForeignPanels(blocks)).toBe(blocks);
  });

  it("すでに印の付いたものは変えない", () => {
    const blocks = [{ id: "a", type: "mcpApp", props: { openGate: MCP_APP_OPEN_GATE_AI }, children: [] }];
    expect(gateForeignPanels(blocks)).toBe(blocks);
  });

  it("props が無い・形が崩れたブロックでも落ちない", () => {
    const blocks = [{ type: "mcpApp" }, null, "text", { type: "mcpApp", props: "x" }] as unknown[];
    const out = gateForeignPanels(blocks) as Array<{ props?: Record<string, unknown> } | null | string>;
    expect((out[0] as { props: Record<string, unknown> }).props.openGate).toBe(MCP_APP_OPEN_GATE_AI);
    expect(out[1]).toBeNull();
    expect((out[3] as { props: Record<string, unknown> }).props.openGate).toBe(MCP_APP_OPEN_GATE_AI);
  });
});

describe("hasMcpAppPanel", () => {
  it("入れ子の中の mcpApp も見つける", () => {
    expect(hasMcpAppPanel([{ type: "paragraph", children: [{ type: "mcpApp" }] }])).toBe(true);
    expect(hasMcpAppPanel([{ type: "paragraph", children: [] }])).toBe(false);
  });
});
