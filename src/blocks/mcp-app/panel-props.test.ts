import { describe, expect, it, vi } from "vitest";
import type { ChatAppPanel } from "../../lib/document-types";
import {
  blockPropsToPanel,
  buildMcpAppBlockProps,
  buildMcpAppNoteDocument,
  extractSnapshotImage,
  MCP_APP_RESULT_MAX_CHARS,
  mcpAppNoteTitle,
  panelFromRun,
  panelToBlockProps,
  savePanelHeight,
} from "./panel-props";

const panel: ChatAppPanel = {
  server: "chart-server",
  tool: "show_chart",
  resourceUri: "ui://chart/view.html",
  input: { series: [1, 2, 3] },
  result: { content: [{ type: "text", text: "ok" }] },
};

// 1x1 の PNG
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("panelToBlockProps / blockPropsToPanel", () => {
  it("往復で同じパネルに戻る", () => {
    const props = panelToBlockProps(panel);
    expect(typeof props.input).toBe("string");
    expect(blockPropsToPanel(props)).toEqual(panel);
  });

  it("結果が無ければ result は空文字、戻しても result は付かない", () => {
    const props = panelToBlockProps({ ...panel, result: undefined });
    expect(props.result).toBe("");
    expect(blockPropsToPanel(props)).not.toHaveProperty("result");
  });

  it("resultOmitted のときは結果を持たない", () => {
    const props = panelToBlockProps({ ...panel, resultOmitted: true });
    expect(props.result).toBe("");
    expect(props.resultOmitted).toBe(true);
    expect(blockPropsToPanel(props)?.resultOmitted).toBe(true);
  });

  it("壊れた JSON はパネルにしない", () => {
    const props = panelToBlockProps(panel);
    expect(blockPropsToPanel({ ...props, input: "{oops" })).toBeNull();
    expect(blockPropsToPanel({ ...props, result: "[[" })).toBeNull();
  });

  it("形の検査を通らない値はパネルにしない", () => {
    const props = panelToBlockProps(panel);
    expect(blockPropsToPanel({ ...props, resourceUri: "https://evil.example/x" })).toBeNull();
    expect(blockPropsToPanel({ ...props, server: "" })).toBeNull();
    expect(blockPropsToPanel({ ...props, input: "[1,2]" })).toBeNull();
    expect(blockPropsToPanel({ ...props, result: "null" })).toBeNull();
    expect(blockPropsToPanel({ ...props, tool: 5 })).toBeNull();
    expect(blockPropsToPanel(null)).toBeNull();
  });

  it("巨大な値は読まない", () => {
    const props = panelToBlockProps(panel);
    expect(blockPropsToPanel({ ...props, result: "1".repeat(5 * 1024 * 1024) })).toBeNull();
  });
});

describe("extractSnapshotImage", () => {
  const withImage = (mimeType: string, data = PNG_B64) => ({ content: [{ type: "text", text: "x" }, { type: "image", mimeType, data }] });

  it("png は採る", () => {
    expect(extractSnapshotImage(withImage("image/png"))).toEqual({ mimeType: "image/png", base64: PNG_B64 });
  });
  it("jpeg・gif・webp も採る", () => {
    for (const m of ["image/jpeg", "image/gif", "image/webp"]) expect(extractSnapshotImage(withImage(m))?.mimeType).toBe(m);
  });
  it("svg は採らない", () => {
    expect(extractSnapshotImage(withImage("image/svg+xml"))).toBeNull();
  });
  it("画像が無ければ無し", () => {
    expect(extractSnapshotImage({ content: [{ type: "text", text: "x" }] })).toBeNull();
    expect(extractSnapshotImage(undefined)).toBeNull();
    expect(extractSnapshotImage({ content: "nope" })).toBeNull();
  });
  it("最初の 1 枚だけ採る（svg を飛ばして次の対応画像）", () => {
    const r = { content: [{ type: "image", mimeType: "image/svg+xml", data: "AAAA" }, { type: "image", mimeType: "image/png", data: PNG_B64 }, { type: "image", mimeType: "image/jpeg", data: "BBBB" }] };
    expect(extractSnapshotImage(r)?.mimeType).toBe("image/png");
  });
});

describe("buildMcpAppBlockProps", () => {
  const png = { ...panel, result: { content: [{ type: "image", mimeType: "image/png", data: PNG_B64 }] } };

  it("画像があれば素材として保存し、id を入れる", async () => {
    const upload = vi.fn(async (_file: File) => ({ fileId: "asset-1" }));
    const props = await buildMcpAppBlockProps(png, upload);
    expect(props.snapshotFileId).toBe("asset-1");
    const file = upload.mock.calls[0][0];
    expect(file.type).toBe("image/png");
    expect(file.name.endsWith(".png")).toBe(true);
  });
  it("画像が無ければ保存せず、静止画なし", async () => {
    const upload = vi.fn(async () => ({ fileId: "x" }));
    const props = await buildMcpAppBlockProps(panel, upload);
    expect(upload).not.toHaveBeenCalled();
    expect(props.snapshotFileId).toBe("");
  });
  it("保存に失敗しても静止画なしで残す", async () => {
    const props = await buildMcpAppBlockProps(png, async () => {
      throw new Error("disk full");
    });
    expect(props.snapshotFileId).toBe("");
    expect(props.tool).toBe("show_chart");
  });
});

describe("buildMcpAppNoteDocument", () => {
  it("題は「{tool} — {server}」、本文は mcpApp ブロック 1 つ", () => {
    const props = panelToBlockProps(panel);
    const doc = buildMcpAppNoteDocument(panel, props);
    expect(doc.title).toBe(mcpAppNoteTitle(panel));
    expect(doc.title).toBe("show_chart — chart-server");
    expect(doc.pages[0].blocks).toHaveLength(1);
    expect((doc.pages[0].blocks[0] as { type: string }).type).toBe("mcpApp");
  });
});

describe("summarizeInput", () => {
  it("入力を名前と値の行にし、長い値と行数を切る", async () => {
    const { summarizeInput } = await import("./panel-props");
    expect(summarizeInput({ name_or_smiles: "caffeine", n: 3 })).toEqual([["name_or_smiles", "caffeine"], ["n", "3"]]);
    expect(summarizeInput({ a: "x".repeat(200) })[0][1]).toHaveLength(121);
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, i]));
    expect(summarizeInput(many)).toHaveLength(8);
    expect(summarizeInput(undefined)).toEqual([]);
  });
});

describe("snapshotImageToFile", () => {
  it("素材の名前から見えない文字・制御文字を除く", async () => {
    const { snapshotImageToFile } = await import("./panel-props");
    const file = snapshotImageToFile({ mimeType: "image/png", base64: PNG_B64 }, "to\u202Eol\u200B-srv\u0001");
    expect(file?.name).toBe("tool-srv.png");
  });
});

describe("panelFromRun", () => {
  const base = { server: "s", tool: "t", resourceUri: "ui://s/x.html", input: { a: 1 } };
  it("結果が小さければ result を入れる", () => {
    const r = { content: [{ type: "text", text: "ok" }] };
    expect(panelFromRun({ ...base, result: r })).toEqual({ ...base, result: r });
  });
  it("512 KB を超える結果は入れずに resultOmitted", () => {
    const big = { content: [{ type: "text", text: "x".repeat(MCP_APP_RESULT_MAX_CHARS + 1) }] };
    const p = panelFromRun({ ...base, result: big });
    expect(p.resultOmitted).toBe(true);
    expect(p.result).toBeUndefined();
  });
});

describe("savePanelHeight（取っ手で決めた高さを props に残す）", () => {
  it("確定した高さを文字列で、「画面に任せる」は空文字で書く", () => {
    const updateBlock = vi.fn();
    const save = savePanelHeight({ isEditable: true, updateBlock }, "b1")!;
    save(520);
    save(null);
    expect(updateBlock).toHaveBeenNthCalledWith(1, "b1", { type: "mcpApp", props: { panelHeight: "520" } });
    expect(updateBlock).toHaveBeenNthCalledWith(2, "b1", { type: "mcpApp", props: { panelHeight: "" } });
  });
  it("編集できないエディタ・ブロック id が無いときは残さない", () => {
    expect(savePanelHeight({ isEditable: false, updateBlock: vi.fn() }, "b1")).toBeUndefined();
    expect(savePanelHeight({ updateBlock: vi.fn() }, undefined)).toBeUndefined();
    expect(savePanelHeight(undefined, "b1")).toBeUndefined();
  });
});
