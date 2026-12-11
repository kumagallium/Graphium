// @vitest-environment jsdom
// AI の下書き: 「これにする」「やめる」が出る・ほかの操作は出ない・確定で props が書かれて下書きが消える・失敗で残る

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const panelSpy = vi.hoisted(() => ({ onOutput: null as null | ((o: unknown) => void), html: "", onPanel: null as null | ((p: unknown) => void) }));
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: ({ htmlSource, panel }: { htmlSource?: { html: string; onOutput?: (o: unknown) => void }; panel?: unknown }) => {
    panelSpy.onPanel?.(panel);
    panelSpy.onOutput = htmlSource?.onOutput ?? null;
    panelSpy.html = htmlSource?.html ?? "";
    return <div data-testid="panel" />;
  },
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { McpAppBlockView } from "./view";
import { setMcpAppUploadCallback } from "./callbacks";
import { getMcpAppDraft, setMcpAppDraft, setMcpAppVersionDraft } from "./draft";
import { setAiDraftAdoptHandler } from "../../features/document-provenance/ai-draft-adopt";

const HTML = '<html><script type="application/json" id="graphium-block">{"name":"秤量表"}</script></html>';
const EMPTY = { server: "", tool: "", source: "", htmlFileId: "", input: "{}", result: "" };
const HTML_BLOCK = { server: "", tool: "旧", source: "html", htmlFileId: "old", htmlSha256: "oldsha", input: '{"a":1}', result: '{"content":[]}' };

function makeEditor(blockProps: Record<string, unknown>) {
  const editor: any = {
    isEditable: true,
    updateBlock: vi.fn(),
    getBlock: vi.fn(() => ({ id: "b1", type: "mcpApp", props: blockProps })),
  };
  return editor;
}

afterEach(() => {
  cleanup();
  panelSpy.onOutput = null;
});

describe("AI の下書きの表示", () => {
  it("空のブロックに下書きがあると、下書きを動かし、「これにする」「やめる」だけを出す（タイルは出さない）", () => {
    const editor = makeEditor(EMPTY);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    expect(panelSpy.html).toBe(HTML);
    expect(screen.getByText(t("customBlock.draft.label"))).toBeTruthy();
    expect(screen.getByText("秤量表")).toBeTruthy();
    expect(screen.getByText(t("customBlock.draft.use"))).toBeTruthy();
    expect(screen.getByText(t("customBlock.draft.discard"))).toBeTruthy();
    expect(screen.queryByTestId("customBlockSetup")).toBeNull();
    expect(document.querySelector('[data-test="customBlockSetup"]')).toBeNull();
  });

  it("html のブロックでも、取り出す・直す・この結果を残すは出さない", () => {
    const editor = makeEditor(HTML_BLOCK);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    expect(document.querySelector('[data-test="customBlockFix"]')).toBeNull();
    expect(document.querySelector('[data-test="mcpAppExtract"]')).toBeNull();
    expect(document.querySelector('[data-test="customBlockKeep"]')).toBeNull();
    act(() => panelSpy.onOutput?.({ input: { x: 1 }, result: [{ y: 1 }] }));
    expect(document.querySelector('[data-test="customBlockKeep"]')).toBeNull();
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("編集できないとき（読み取り専用）は下書きを出さない", () => {
    const editor = makeEditor(EMPTY);
    editor.isEditable = false;
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    expect(screen.queryByText(t("customBlock.draft.use"))).toBeNull();
  });

  it("「やめる」で下書きが消え、ブロックは元のまま（書き込みなし）", () => {
    const editor = makeEditor(EMPTY);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.discard")));
    expect(getMcpAppDraft(editor, "b1")).toBeUndefined();
    expect(editor.updateBlock).not.toHaveBeenCalled();
    expect(screen.queryByText(t("customBlock.draft.use"))).toBeNull();
  });

  it("空のブロックの「これにする」: 素材に保存し、props 一式を書き、下書きを消す", async () => {
    const editor = makeEditor(EMPTY);
    const upload = vi.fn(async () => ({ fileId: "new1" }));
    setMcpAppUploadCallback(editor, upload as any);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    const [id, patch] = editor.updateBlock.mock.calls[0];
    expect(id).toBe("b1");
    expect(patch.type).toBe("mcpApp");
    expect(patch.props).toMatchObject({ source: "html", htmlFileId: "new1", tool: "秤量表", server: "", input: "{}", result: "" });
    expect(patch.props.htmlSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(getMcpAppDraft(editor, "b1")).toBeUndefined();
  });

  it("html のブロックの「これにする」: htmlFileId・tool だけ差し替え、残してある入力と結果は触らない（ハッシュは結果を残した時のまま）", async () => {
    const editor = makeEditor(HTML_BLOCK);
    setMcpAppUploadCallback(editor, (async () => ({ fileId: "new2" })) as any);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    const props = editor.updateBlock.mock.calls[0][1].props;
    expect(props).toEqual({ htmlFileId: "new2", htmlSha256: "oldsha", tool: "秤量表" });
    expect(getMcpAppDraft(editor, "b1")).toBeUndefined();
  });

  it("素材の id つきの下書き（棚の新しい版）の「これにする」: 再アップロードせず、その id で書く。入力と結果は残す", async () => {
    const editor = makeEditor(HTML_BLOCK);
    const upload = vi.fn(async () => ({ fileId: "dup" }));
    setMcpAppUploadCallback(editor, upload as any);
    setMcpAppVersionDraft(editor, "b1", HTML, { fileId: "shelf-f2", at: "2026-12-08T11:52:00" });
    expect(getMcpAppDraft(editor, "b1")).toMatchObject({ kind: "version", fileId: "shelf-f2" });
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    expect(upload).not.toHaveBeenCalled();
    expect(editor.updateBlock.mock.calls[0][1].props).toEqual({ htmlFileId: "shelf-f2", htmlSha256: "oldsha", tool: "秤量表" });
    expect(getMcpAppDraft(editor, "b1")).toBeUndefined();
  });

  it("素材の id つきの下書きは、保存の口が無いエディタでも確定できる", async () => {
    const editor = makeEditor(HTML_BLOCK);
    setMcpAppVersionDraft(editor, "b1", HTML, { fileId: "shelf-f3" });
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    expect(editor.updateBlock.mock.calls[0][1].props.htmlFileId).toBe("shelf-f3");
  });

  it("版の下書きは見出しのラベルが「新しい版（日時）」で、そのブロックに残してある入力で動かす。AI の下書きは入力なし", () => {
    const editor = makeEditor(HTML_BLOCK);
    const seen: unknown[] = [];
    panelSpy.onPanel = (p) => seen.push(p);
    setMcpAppVersionDraft(editor, "b1", HTML, { fileId: "v2", at: "2026-12-08T11:52:00" });
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    expect(screen.getByText(t("customBlock.draft.versionLabel", { date: "12/08 11:52" }))).toBeTruthy();
    expect(screen.queryByText(t("customBlock.draft.label"))).toBeNull();
    expect((seen[seen.length - 1] as any).input).toEqual({ a: 1 });
    cleanup();
    const editor2 = makeEditor(HTML_BLOCK);
    setMcpAppDraft(editor2, "b1", HTML);
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor2} blockId="b1" />);
    expect((seen[seen.length - 1] as any).input).toEqual({});
    expect(screen.getByText(t("customBlock.draft.label"))).toBeTruthy();
  });

  it("名前の書き置きの無い HTML でも、版の下書きにできる（AI の下書きにはできない）", () => {
    const editor = makeEditor(HTML_BLOCK);
    expect(setMcpAppDraft(editor, "b1", "<html>plain</html>")).toBe(false);
    expect(setMcpAppVersionDraft(editor, "b1", "<html>plain</html>", { fileId: "v9", fileName: "計算.html" })).toBe(true);
    expect(getMcpAppDraft(editor, "b1")?.name).toBe("計算");
  });

  it("保存に失敗したら「ブロックにできませんでした。」を出し、下書きは残す。二重には押せない", async () => {
    const editor = makeEditor(EMPTY);
    const upload = vi.fn(async () => {
      throw new Error("x");
    });
    setMcpAppUploadCallback(editor, upload as any);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toBe(t("customBlock.draft.useFailed"));
    expect(getMcpAppDraft(editor, "b1")).toBeDefined();
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("保存の口が無いエディタでも、失敗として下書きを残す", async () => {
    const editor = makeEditor(EMPTY);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await screen.findByRole("alert");
    expect(getMcpAppDraft(editor, "b1")).toBeDefined();
  });

  it("下書きが置かれた・消えたとき、ブロックが描き直される", () => {
    const editor = makeEditor(EMPTY);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    expect(screen.queryByText(t("customBlock.draft.use"))).toBeNull();
    act(() => {
      setMcpAppDraft(editor, "b1", HTML);
    });
    expect(screen.getByText(t("customBlock.draft.use"))).toBeTruthy();
  });

  it("素材を保存する前にブロックが無ければ、保存せず失敗にする", async () => {
    const editor = makeEditor(EMPTY);
    editor.getBlock = vi.fn(() => undefined);
    const upload = vi.fn(async () => ({ fileId: "x" }));
    setMcpAppUploadCallback(editor, upload as any);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await screen.findByRole("alert");
    expect(upload).not.toHaveBeenCalled();
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("保存を待つ間にブロックが消えたら書かない。押し直しても素材は再保存せず、保存済みの props を使う", async () => {
    const editor = makeEditor(EMPTY);
    let alive = true;
    editor.getBlock = vi.fn(() => (alive ? { id: "b1", type: "mcpApp", props: EMPTY } : undefined));
    const upload = vi.fn(async () => {
      alive = false;
      return { fileId: "once" };
    });
    setMcpAppUploadCallback(editor, upload as any);
    setMcpAppDraft(editor, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await screen.findByRole("alert");
    expect(editor.updateBlock).not.toHaveBeenCalled();
    expect(getMcpAppDraft(editor, "b1")).toBeDefined();
    // ブロックが戻った（元に戻した）あとの押し直し
    alive = true;
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(editor.updateBlock.mock.calls[0][1].props.htmlFileId).toBe("once");
  });
});

describe("AI の下書きの確定を来歴へ知らせる", () => {
  it("AI の下書き（kind ai）の「これにする」で、モデル名・会話 id つきで知らせる", async () => {
    const editor = makeEditor(EMPTY);
    const handler = vi.fn();
    setAiDraftAdoptHandler(editor, handler);
    setMcpAppUploadCallback(editor, (async () => ({ fileId: "new1" })) as any);
    setMcpAppDraft(editor, "b1", HTML, { model: "claude-x", chatId: "chat-1" });
    render(<McpAppBlockView props={EMPTY} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ blockId: "b1", kind: "customBlock", model: "claude-x", chatId: "chat-1" });
  });

  it("棚の新しい版（kind version）の確定では知らせない。失敗したときも知らせない", async () => {
    const editor = makeEditor(HTML_BLOCK);
    const handler = vi.fn();
    setAiDraftAdoptHandler(editor, handler);
    setMcpAppVersionDraft(editor, "b1", HTML, { fileId: "shelf-f2" });
    render(<McpAppBlockView props={HTML_BLOCK} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await waitFor(() => expect(editor.updateBlock).toHaveBeenCalledTimes(1));
    expect(handler).not.toHaveBeenCalled();
    cleanup();
    const editor2 = makeEditor(EMPTY);
    const handler2 = vi.fn();
    setAiDraftAdoptHandler(editor2, handler2);
    setMcpAppDraft(editor2, "b1", HTML);
    render(<McpAppBlockView props={EMPTY} editor={editor2} blockId="b1" />);
    fireEvent.click(screen.getByText(t("customBlock.draft.use")));
    await screen.findByRole("alert");
    expect(handler2).not.toHaveBeenCalled();
  });
});
