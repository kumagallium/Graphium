import { describe, expect, it } from "vitest";
import { gateForeignDocument } from "./gate-foreign-doc";

const panel = { id: "m", type: "mcpApp", props: { server: "s" }, children: [] };

describe("gateForeignDocument", () => {
  it("全ページ・入れ子の mcpApp に印を付け、元は変えない", () => {
    const doc = {
      pages: [
        { id: "a", blocks: [panel] },
        { id: "b", blocks: [{ id: "p", type: "paragraph", props: {}, children: [panel] }] },
      ],
    } as any;
    const out = gateForeignDocument(doc) as any;
    expect(out.pages[0].blocks[0].props.openGate).toBe("ai");
    expect(out.pages[1].blocks[0].children[0].props.openGate).toBe("ai");
    expect((panel.props as any).openGate).toBeUndefined();
  });

  it("会話の MCP の画面は外し、文は残す", () => {
    const doc = {
      pages: [],
      chats: [{ id: "c", messages: [{ role: "assistant", content: "答え", appPanels: [{ server: "s" }] }] }],
    } as any;
    const out = gateForeignDocument(doc) as any;
    expect(out.chats[0].messages[0]).toEqual({ role: "assistant", content: "答え" });
    expect(doc.chats[0].messages[0].appPanels).toHaveLength(1);
  });

  it("素材を id で指す参照は、渡した判定で残すものを決める。渡さなければすべて外す", () => {
    const image = (id: string) => ({ id, type: "image", props: { url: `file-media://${id}` }, children: [] });
    const doc = { pages: [{ id: "a", blocks: [image("mine"), image("theirs")] }], citedAssetFileIds: ["mine", "theirs"] } as any;
    const urls = (out: any) => out.pages[0].blocks.map((b: any) => b.props.url);
    const judged = gateForeignDocument(doc, { isLocalId: (id) => id === "mine" });
    expect(urls(judged)).toEqual(["", "file-media://theirs"]);
    expect(judged.citedAssetFileIds).toEqual(["theirs"]);
    expect(urls(gateForeignDocument(doc))).toEqual(["", ""]);
  });
});
