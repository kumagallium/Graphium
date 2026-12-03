import { describe, expect, it } from "vitest";
import { DIAGRAM_EXAMPLE, diagramSourceOf, isSupportedDiagramKind } from "./diagram-source";
import { buildDiagramNoteDocument, diagramBlockFor, diagramNoteTitle } from "./keep";
import { diagramToMarkdown } from "./to-markdown";
import { stripMermaidConfig } from "../../lib/mermaid-render";

describe("図ブロックの props", () => {
  it("文は文字列だけ読む", () => {
    expect(diagramSourceOf({ source: "flowchart TD" })).toBe("flowchart TD");
    expect(diagramSourceOf({ source: 3 })).toBe("");
    expect(diagramSourceOf(undefined)).toBe("");
  });

  it("描ける記法は mermaid（未指定も可）だけ", () => {
    expect(isSupportedDiagramKind("mermaid")).toBe(true);
    expect(isSupportedDiagramKind(undefined)).toBe(true);
    expect(isSupportedDiagramKind("plantuml")).toBe(false);
  });

  it("例は 3 行の flowchart で、設定の指示を含まない", () => {
    expect(DIAGRAM_EXAMPLE.split("\n")).toHaveLength(3);
    expect(DIAGRAM_EXAMPLE.startsWith("flowchart")).toBe(true);
    expect(stripMermaidConfig(DIAGRAM_EXAMPLE)).toBe(DIAGRAM_EXAMPLE);
  });
});

describe("ノートに残す", () => {
  it("diagram ブロックを props（source・kind）つきで作る", () => {
    const b = diagramBlockFor("flowchart TD\nA-->B", "id1");
    expect(b).toEqual({ id: "id1", type: "diagram", props: { source: "flowchart TD\nA-->B", kind: "mermaid" }, children: [] });
  });

  it("題は回答の最初の見出し、無ければ代わりの題", () => {
    expect(diagramNoteTitle("手順の流れ", "図")).toBe("手順の流れ");
    expect(diagramNoteTitle(null, "図")).toBe("図");
    expect(diagramNoteTitle("  ", "図")).toBe("図");
  });

  it("新しいノートの本文は diagram ブロック 1 つ", () => {
    const doc = buildDiagramNoteDocument("flowchart TD\nA-->B", "図", "2026-12-03T00:00:00.000Z");
    expect(doc.title).toBe("図");
    expect(doc.pages[0].blocks).toHaveLength(1);
    expect((doc.pages[0].blocks[0] as any).type).toBe("diagram");
  });
});

describe("diagramToMarkdown", () => {
  it("mermaid の codeBlock に落とす", () => {
    const out = diagramToMarkdown({ props: { source: "flowchart TD" } }, { children: [], inlines: [] });
    expect(out[0].type).toBe("codeBlock");
    expect(out[0].props.language).toBe("mermaid");
    expect(out[0].content[0].text).toBe("flowchart TD");
  });
});
