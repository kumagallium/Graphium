// @vitest-environment jsdom
// カスタムブロック（自作の HTML）: 読み込み・結果を残す・共有の門・HTML の書き換わり

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

type Out = { input: Record<string, unknown>; result: unknown };
const panelSpy = vi.hoisted(() => ({
  onOutput: null as null | ((o: Out) => void),
  html: "",
  tables: undefined as undefined | { name: string; columns: string[]; rows: string[][] }[],
  blockLinks: false,
}));
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: ({
    htmlSource,
  }: {
    htmlSource?: { html: string; onOutput?: (o: Out) => void; tables?: { name: string; columns: string[]; rows: string[][] }[]; blockLinks?: boolean };
  }) => {
    panelSpy.onOutput = htmlSource?.onOutput ?? null;
    panelSpy.html = htmlSource?.html ?? "";
    panelSpy.tables = htmlSource?.tables;
    panelSpy.blockLinks = !!htmlSource?.blockLinks;
    return <div data-testid="panel" />;
  },
  McpAppPanelNotice: () => null,
}));
// 素材の索引（テストごとに media を差し替える。無ければ索引なし）
const indexSpy = vi.hoisted(() => ({ media: null as unknown[] | null }));
vi.mock("../../features/asset-browser/media-index", () => ({
  getLatestMediaIndex: () => (indexSpy.media ? { media: indexSpy.media } : null),
}));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ getMediaBlobUrl: async () => "blob:x" }) }));

import { t } from "../../i18n";
import { McpAppAutoLoadContext } from "./auto-load";
import { LinkStoreProvider } from "../../features/block-link/store";
import { stringifyHtmlTables } from "../../features/custom-blocks/html-tables";
import { HtmlBlockView, HtmlSourcePicker, loadHtmlMaterial } from "./html-source";
import { getMcpAppDraft } from "./draft";
import { sha256Hex } from "../../features/custom-blocks/html-block";

const HTML = '<html><script type="application/json" id="graphium-block">{"name":"秤量表"}</script></html>';
const base = { source: "html", htmlFileId: "f1", htmlSha256: "", tool: "", input: "{}", result: "" };

afterEach(() => {
  cleanup();
  panelSpy.onOutput = null;
  panelSpy.tables = undefined;
  panelSpy.blockLinks = false;
  indexSpy.media = null;
});

/** data-test 属性で引く（見出しの部品は data-test を使う） */
const byTest = (name: string) => document.querySelector<HTMLElement>(`[data-test="${name}"]`);
const cell = (text: string) => [{ type: "text", text, styles: {} }];
const tableBlock = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
/** ノートの文書を持つだけのエディタ（変化の通知は onChange で取れる） */
function fakeEditor(blocks: unknown[]) {
  const listeners: (() => void)[] = [];
  const ed = {
    document: blocks,
    updateBlock: vi.fn(),
    onChange: (cb: () => void) => {
      listeners.push(cb);
      return () => listeners.splice(listeners.indexOf(cb), 1);
    },
    fire: () => listeners.forEach((l) => l()),
  };
  return ed;
}

/** 素材の索引のエントリ（HTML） */
const mat = (fileId: string, name: string, uploadedAt: string, extra: Record<string, unknown> = {}) => ({
  fileId,
  name,
  type: "other",
  mimeType: "text/html",
  uploadedAt,
  usedIn: [],
  ...extra,
});
const NEWER_HTML = '<html><script type="application/json" id="graphium-block">{"name":"秤量表","description":"新"}</script>v2</html>';

describe("HtmlBlockView", () => {
  it("素材の HTML を読み、書き置きの名前を見出しに出して枠に渡す", async () => {
    render(<HtmlBlockView props={base} canEdit loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(panelSpy.html).toBe(HTML);
    expect(screen.getByText(/秤量表/)).toBeTruthy();
  });

  it("画面が結果を知らせたら「この結果を残す」で input・result・ハッシュを保存する", async () => {
    const updateBlock = vi.fn();
    render(<HtmlBlockView props={base} canEdit editor={{ updateBlock }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    fireEvent.click(screen.getByText(t("customBlock.html.keep")));
    expect(updateBlock).toHaveBeenCalledTimes(1);
    const props = updateBlock.mock.calls[0][1].props;
    expect(JSON.parse(props.input)).toEqual({ a: 1 });
    expect(JSON.parse(props.result).structuredContent).toEqual({ rows: [{ x: 1 }] });
    expect(props.htmlSha256).toBe(await sha256Hex(HTML));
  });

  it("残してあるものと同じ中身なら「この結果を残す」は出さない", async () => {
    const props = {
      ...base,
      input: '{"a":1}',
      result: JSON.stringify({ content: [], structuredContent: { rows: [{ x: 1 }] } }),
    };
    render(<HtmlBlockView props={props} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
  });

  it("書き換えられない（他人のノート・読み取り専用）では「この結果を残す」を出さない", async () => {
    render(<HtmlBlockView props={base} canEdit={false} loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [] }));
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
  });

  it("開くまで読み込まない印があれば、自分のノートでも押すまで HTML を読まず枠を描かない", async () => {
    const loadHtml = vi.fn(async () => HTML);
    render(<HtmlBlockView props={{ ...base, openGate: "ai" }} canEdit={false} loadHtml={loadHtml} />);
    expect(loadHtml).not.toHaveBeenCalled();
    expect(screen.queryByTestId("panel")).toBeNull();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await screen.findByTestId("panel");
    expect(loadHtml).toHaveBeenCalledWith("f1");
  });

  it("共有の画面では、押すまで HTML を読まない", async () => {
    const loadHtml = vi.fn(async () => HTML);
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <HtmlBlockView props={base} canEdit={false} loadHtml={loadHtml} />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(loadHtml).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await screen.findByTestId("panel");
    expect(loadHtml).toHaveBeenCalledWith("f1");
  });

  it("HTML が結果を残したときから書き換わっていたら知らせる", async () => {
    render(<HtmlBlockView props={{ ...base, htmlSha256: "0".repeat(64) }} canEdit loadHtml={async () => HTML} />);
    await waitFor(() => expect(screen.getByText(t("customBlock.html.changed"))).toBeTruthy());
  });

  it("読めないときは説明 1 行で、枠は出さない", async () => {
    render(<HtmlBlockView props={base} canEdit loadHtml={async () => { throw new Error("x"); }} />);
    await waitFor(() => expect(screen.getByText(t("customBlock.html.loadFailed"))).toBeTruthy());
    expect(screen.queryByTestId("panel")).toBeNull();
  });

  it("見出し: アイコン・名前・「自作の HTML」のラベル。残していない結果があれば「この結果を残す」が文字つきで出る", async () => {
    render(<HtmlBlockView props={base} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    const caption = document.querySelector('[data-test="customBlockCaption"]')!;
    expect(caption.textContent).toContain("秤量表");
    expect(caption.textContent).toContain(t("customBlock.html.label"));
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    const keep = screen.getByText(t("customBlock.html.keep")).closest("button")!;
    expect(keep.getAttribute("title")).toBe(t("customBlock.html.keepHint"));
    fireEvent.click(keep);
    expect(screen.getByRole("status").textContent).toBe(t("customBlock.html.kept"));
  });

  it("結果を残してあれば「表をノートに取り出す」が丸いアイコンで出る。書き換えられないと出ない", async () => {
    const result = JSON.stringify({ content: [], structuredContent: { rows: [{ x: 1 }] } });
    render(<HtmlBlockView props={{ ...base, result }} canEdit editor={{ insertBlocks: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    const btn = screen.getByLabelText(t("mcpApp.extract.table"));
    expect(btn.getAttribute("data-tooltip")).toBe(t("mcpApp.extract.table"));
    cleanup();
    render(<HtmlBlockView props={{ ...base, result }} canEdit={false} loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("mcpApp.extract.table"))).toBeNull();
  });

  it("HTML が変わった注意は、見出しの行の中の小さなラベル（role=note）", async () => {
    render(<HtmlBlockView props={{ ...base, htmlSha256: "0".repeat(64) }} canEdit loadHtml={async () => HTML} />);
    const note = await screen.findByRole("note");
    expect(note.textContent).toBe(t("customBlock.html.changed"));
    expect(document.querySelector('[data-test="customBlockCaption"]')!.contains(note)).toBe(true);
  });
});

describe("「新しい版があります」", () => {
  const media = () => [mat("f1", "秤量表.html", "2026-12-08T01:00:00Z"), mat("f2", "秤量表.html", "2026-12-08T02:00:00Z")];
  const props = { ...base, tool: "秤量表", input: '{"a":1}', result: '{"content":[]}' };
  const label = () => screen.queryByLabelText(t("customBlock.newer.label"));

  it("同じ名前の新しい版が棚にあれば、見出しにラベルを出す（勝手には切り替えない）", async () => {
    indexSpy.media = media();
    const editor = { isEditable: true, updateBlock: vi.fn() };
    render(<HtmlBlockView props={props} canEdit editor={editor} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(label()).toBeTruthy();
    expect(document.querySelector('[data-test="customBlockCaption"]')!.contains(label())).toBe(true);
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("すでに最新・編集できない・名前が違うときは出さない", async () => {
    indexSpy.media = media();
    render(<HtmlBlockView props={{ ...props, htmlFileId: "f2" }} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(label()).toBeNull();
    cleanup();
    render(<HtmlBlockView props={props} canEdit={false} loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(label()).toBeNull();
  });

  it("ブロックの tool ではなく、自分の素材の名前のまとまりで比べる（別名の素材を使うブロックには出ない）", async () => {
    indexSpy.media = [mat("d1", "dashboard.html", "2026-12-08T01:00:00Z"), mat("s1", "秤量表.html", "2026-12-08T09:00:00Z")];
    render(<HtmlBlockView props={{ ...props, htmlFileId: "d1" }} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(label()).toBeNull();
  });

  it("押すと、その新しい版を読んで下書きとして出す（素材の id つき。ノートには何も書かない）", async () => {
    indexSpy.media = media();
    const editor = { isEditable: true, updateBlock: vi.fn() };
    const loadHtml = vi.fn(async (id: string) => (id === "f2" ? NEWER_HTML : HTML));
    render(<HtmlBlockView props={props} canEdit editor={editor} blockId="b1" loadHtml={loadHtml} />);
    await screen.findByTestId("panel");
    fireEvent.click(label()!);
    await waitFor(() => expect(getMcpAppDraft(editor, "b1")).toBeTruthy());
    expect(getMcpAppDraft(editor, "b1")).toMatchObject({ html: NEWER_HTML, name: "秤量表", fileId: "f2", kind: "version", at: "2026-12-08T02:00:00Z" });
    expect(loadHtml).toHaveBeenCalledWith("f2");
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("名前の書き置きの無い新しい版でも下書きにできる", async () => {
    indexSpy.media = media();
    const editor = { isEditable: true, updateBlock: vi.fn() };
    render(<HtmlBlockView props={props} canEdit editor={editor} blockId="b2" loadHtml={async (id) => (id === "f2" ? "<html>plain</html>" : HTML)} />);
    await screen.findByTestId("panel");
    fireEvent.click(label()!);
    await waitFor(() => expect(getMcpAppDraft(editor, "b2")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("新しい版を読めなければ知らせる", async () => {
    indexSpy.media = media();
    const editor = { isEditable: true, updateBlock: vi.fn() };
    const loadHtml = async (id: string) => {
      if (id === "f2") throw new Error("x");
      return HTML;
    };
    render(<HtmlBlockView props={props} canEdit editor={editor} blockId="b9" loadHtml={loadHtml} />);
    await screen.findByTestId("panel");
    fireEvent.click(label()!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(t("customBlock.newer.failed")));
    expect(getMcpAppDraft(editor, "b9")).toBeUndefined();
  });
});

describe("置くときの一覧（名前ごとに最新の版だけ）", () => {
  it("同じ名前の版は 1 行にまとめ、2 版以上なら「{n} 版」を出す。選ぶと最新の版を使う", async () => {
    indexSpy.media = [
      mat("a1", "A.html", "2026-12-08T01:00:00Z"),
      mat("a2", "A.html", "2026-12-08T03:00:00Z"),
      mat("b1", "B.html", "2026-12-08T02:00:00Z"),
      mat("old", "C.html", "2026-12-08T00:00:00Z", { archivedAt: "2026-12-09T00:00:00Z" }),
    ];
    const updateBlock = vi.fn();
    const loadHtml = vi.fn(async () => HTML);
    render(<HtmlSourcePicker editor={{ updateBlock }} blockId="b1" loadHtml={loadHtml} />);
    const names = () => Array.from(document.querySelectorAll('[data-test="customBlockHtmlList"] span.truncate')).map((s) => s.textContent);
    expect(names()).toEqual(["A", "B"]);
    const toggles = document.querySelectorAll('[data-test="customBlockHtmlVersions"]');
    expect(toggles).toHaveLength(1);
    expect(toggles[0].textContent).toBe(t("customBlock.picker.versions", { n: "2" }));
    fireEvent.click(document.querySelector('[data-test="customBlockHtmlList"] span.truncate')!.closest("button")!);
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    expect(loadHtml).toHaveBeenCalledWith("a2");
    expect(updateBlock.mock.calls[0][1].props.htmlFileId).toBe("a2");
  });

  it("「{n} 版」を押すと古い版が開いて、どれでも選べる（同じ名前の別の中身が 2 つ）", async () => {
    indexSpy.media = [mat("a1", "A.html", "2026-12-08T01:00:00Z"), mat("a2", "A.html", "2026-12-08T03:00:00Z")];
    const updateBlock = vi.fn();
    const loadHtml = vi.fn(async (id: string) => (id === "a1" ? HTML : NEWER_HTML));
    render(<HtmlSourcePicker editor={{ updateBlock }} blockId="b1" loadHtml={loadHtml} />);
    expect(document.querySelectorAll('[data-test="customBlockHtmlOlder"]')).toHaveLength(0);
    fireEvent.click(document.querySelector('[data-test="customBlockHtmlVersions"]')!);
    const older = document.querySelectorAll('[data-test="customBlockHtmlOlder"]');
    expect(older).toHaveLength(1);
    fireEvent.click(older[0]);
    await waitFor(() => expect(updateBlock).toHaveBeenCalledTimes(1));
    expect(updateBlock.mock.calls[0][1].props.htmlFileId).toBe("a1");
    // 最新の版も、まだ選べる
    fireEvent.click(document.querySelector('[data-test="customBlockHtmlList"] span.truncate')!.closest("button")!);
    await waitFor(() => expect(updateBlock).toHaveBeenCalledTimes(2));
    expect(updateBlock.mock.calls[1][1].props.htmlFileId).toBe("a2");
  });
});

describe("loadHtmlMaterial", () => {
  it("しまった（アーカイブした）素材も、fileId で読める＝ブロックはそのまま動く", async () => {
    indexSpy.media = [mat("f1", "A.html", "2026-12-08T01:00:00Z", { archivedAt: "2026-12-09T00:00:00Z" })];
    // 保存先の読み出し口（getMediaBlobUrl）も、読む前の索引の確認も、archivedAt を見ない
    vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => new Blob([HTML]) }));
    try {
      expect(await loadHtmlMaterial("f1")).toBe(HTML);
    } finally {
      vi.unstubAllGlobals();
    }
    indexSpy.media = [];
    await expect(loadHtmlMaterial("f1")).rejects.toThrow("not an HTML material");
  });
});

describe("HtmlBlockView の「表を渡す」", () => {
  // 表を使う HTML（本文に graphiumTables がある）
  const THTML = HTML.replace("</html>", "<script>window.addEventListener('message', (e) => e.data?.params?.arguments?.graphiumTables)</script></html>");
  let sel = "";
  let selOtherNote = "";
  let selOtherHtml = "";
  beforeAll(async () => {
    const sha = await sha256Hex(THTML);
    sel = stringifyHtmlTables(["t1"], { noteId: "n1", sha });
    selOtherNote = stringifyHtmlTables(["t1"], { noteId: "n2", sha });
    selOtherHtml = stringifyHtmlTables(["t1"], { noteId: "n1", sha: "0".repeat(64) });
  });
  /** ノート n1 の中に描く */
  const view = (props: Record<string, unknown>, ed: unknown, canEdit = true, noteId: string | null = "n1", html = THTML) =>
    render(
      <LinkStoreProvider noteId={noteId}>
        <HtmlBlockView props={props} canEdit={canEdit} editor={ed} blockId="b1" loadHtml={async () => html} />
      </LinkStoreProvider>,
    );

  it("「この結果を残す」で保存する input から graphiumTables が落ちる", async () => {
    const updateBlock = vi.fn();
    view(base, { updateBlock });
    await screen.findByTestId("panel");
    act(() => panelSpy.onOutput?.({ input: { a: 1, graphiumTables: [{ name: "x", columns: [], rows: [] }] }, result: [{ x: 1 }] }));
    fireEvent.click(screen.getByText(t("customBlock.html.keep")));
    expect(JSON.parse(updateBlock.mock.calls[0][1].props.input)).toEqual({ a: 1 });
  });

  it("HTML が graphiumTables を使わないときは、「表を渡す」ボタンを出さない", async () => {
    view(base, fakeEditor([]), true, "n1", HTML);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.tables.pass"))).toBeNull();
  });

  it("編集できるときだけ「表を渡す」ボタンを出す（HTML が graphiumTables を使うとき）", async () => {
    const ed = fakeEditor([]);
    const { unmount } = view(base, ed);
    await screen.findByTestId("panel");
    expect(screen.getByLabelText(t("customBlock.tables.pass"))).toBeTruthy();
    unmount();
    view(base, ed, false);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.tables.pass"))).toBeNull();
  });

  it("ノート id が取れない画面（テンプレートの閲覧など）では、ボタンを出さず表も渡さない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: sel }, ed, true, null);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.tables.pass"))).toBeNull();
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
  });

  it("ボタンでパネルを開き、表を選ぶと、このノートとこの HTML に結んだ htmlTables を保存する。注意の 1 行も出る", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x", "y"], ["1", "2"]])]);
    view(base, ed);
    await screen.findByTestId("panel");
    fireEvent.click(screen.getByLabelText(t("customBlock.tables.pass")));
    expect(byTest("customBlockTablesWarning")?.textContent).toBe(t("customBlock.tables.trustNote"));
    fireEvent.click(byTest("customBlockTablesOption")!);
    expect(ed.updateBlock).toHaveBeenCalledWith("b1", { type: "mcpApp", props: { htmlTables: sel } });
  });

  it("選んだ表を HTML に渡し、リンクを断る印を付ける。ラベルを出す", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x", "y"], ["1", "2"]])]);
    view({ ...base, htmlTables: sel }, ed);
    await waitFor(() => expect(panelSpy.tables).toEqual([{ name: t("mcpApp.setup.tableN", { n: "1" }), columns: ["x", "y"], rows: [["1", "2"]] }]));
    expect(panelSpy.blockLinks).toBe(true);
    await waitFor(() => expect(byTest("customBlockTablesChip")?.textContent).toContain(t("mcpApp.setup.tableN", { n: "1" })));
    // 渡している間は、見出しのアイコンは出さず、行の「＋ 表」から選ぶ
    expect(byTest("customBlockTablesButton")).toBeNull();
    expect(byTest("customBlockTablesAdd")).toBeTruthy();
  });

  it("チップの × で、その表だけ外れる", async () => {
    const two = stringifyHtmlTables(["t1", "t2"], { noteId: "n1", sha: await sha256Hex(THTML) });
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]]), tableBlock("t2", [["y"], ["2"]])]);
    view({ ...base, htmlTables: two }, ed);
    await waitFor(() => expect(document.querySelectorAll('[data-test="customBlockTablesChip"]').length).toBe(2));
    fireEvent.click(document.querySelectorAll('[data-test="customBlockTablesRemove"]')[0]);
    expect(ed.updateBlock).toHaveBeenCalledWith("b1", {
      type: "mcpApp",
      props: { htmlTables: stringifyHtmlTables(["t2"], { noteId: "n1", sha: await sha256Hex(THTML) }) },
    });
  });

  it("3 つ渡していると「＋ 表」は出ない。2 つなら出る", async () => {
    const ids3 = stringifyHtmlTables(["t1", "t2", "t3"], { noteId: "n1", sha: await sha256Hex(THTML) });
    const blocks = ["t1", "t2", "t3"].map((id) => tableBlock(id, [["x"], ["1"]]));
    const { unmount } = view({ ...base, htmlTables: ids3 }, fakeEditor(blocks));
    await waitFor(() => expect(document.querySelectorAll('[data-test="customBlockTablesChip"]').length).toBe(3));
    expect(byTest("customBlockTablesAdd")).toBeNull();
    unmount();
    const ids2 = stringifyHtmlTables(["t1", "t2"], { noteId: "n1", sha: await sha256Hex(THTML) });
    view({ ...base, htmlTables: ids2 }, fakeEditor(blocks));
    await waitFor(() => expect(document.querySelectorAll('[data-test="customBlockTablesChip"]').length).toBe(2));
    expect(byTest("customBlockTablesAdd")).toBeTruthy();
  });

  it("読み取り専用のときは、チップだけで × と「＋ 表」は出ない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: sel }, ed, false);
    await waitFor(() => expect(byTest("customBlockTablesChip")).toBeTruthy());
    expect(byTest("customBlockTablesRemove")).toBeNull();
    expect(byTest("customBlockTablesAdd")).toBeNull();
  });

  it("Esc で小窓が閉じる", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view(base, ed);
    await screen.findByTestId("panel");
    fireEvent.click(screen.getByLabelText(t("customBlock.tables.pass")));
    expect(byTest("customBlockTablesPicker")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(byTest("customBlockTablesPicker")).toBeNull();
  });

  it("別のノートで選んだ（複製・テンプレート）値は、渡さない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: selOtherNote }, ed);
    await screen.findByTestId("panel");
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
    expect(byTest("customBlockTablesChip")).toBeNull();
  });

  it("別の HTML で選んだ（素材の書き換え・版の切り替え）値は、渡さない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: selOtherHtml }, ed);
    await screen.findByTestId("panel");
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
  });

  it("旧形式（配列だけ）の値は、渡さない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: JSON.stringify([{ blockId: "t1" }]) }, ed);
    await screen.findByTestId("panel");
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
  });

  it("選んでいなければ何も渡さず、リンクも断らない", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view(base, ed);
    await screen.findByTestId("panel");
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
    expect(byTest("customBlockTablesChip")).toBeNull();
  });

  it("ノートから消えた表は渡さず、ラベルで知らせる", async () => {
    const ed = fakeEditor([]);
    view({ ...base, htmlTables: sel }, ed);
    await waitFor(() => expect(byTest("customBlockTablesChip")?.textContent).toContain(t("customBlock.tables.missingChip")));
    expect(panelSpy.tables).toEqual([]);
  });

  it("表の中身が変わったら、間を置いて渡し直す。同じ中身なら同じ値のまま", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: sel }, ed);
    await waitFor(() => expect(panelSpy.tables?.[0].rows).toEqual([["1"]]));
    const first = panelSpy.tables;
    ed.fire();
    await new Promise((r) => setTimeout(r, 800));
    expect(panelSpy.tables).toBe(first);
    ed.document = [tableBlock("t1", [["x"], ["9"]])];
    ed.fire();
    await waitFor(() => expect(panelSpy.tables?.[0].rows).toEqual([["9"]]));
  });

  it("読み直しが入れ違っても、最新の読み取りだけを採る", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: sel }, ed);
    await waitFor(() => expect(panelSpy.tables?.[0].rows).toEqual([["1"]]));
    // 2 回続けて変える（読み取りは連番で、最後のものが残る）
    ed.document = [tableBlock("t1", [["x"], ["2"]])];
    ed.fire();
    ed.document = [tableBlock("t1", [["x"], ["3"]])];
    ed.fire();
    await waitFor(() => expect(panelSpy.tables?.[0].rows).toEqual([["3"]]));
    await new Promise((r) => setTimeout(r, 800));
    expect(panelSpy.tables?.[0].rows).toEqual([["3"]]);
  });

  it("読み取りで例外が出ても、未処理にせず、表を渡さない側に倒す", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    view({ ...base, htmlTables: sel }, ed);
    await waitFor(() => expect(panelSpy.tables).toBeDefined());
    Object.defineProperty(ed, "document", { get: () => { throw new Error("boom"); } });
    ed.fire();
    await waitFor(() => expect(panelSpy.tables).toBeUndefined());
    expect(panelSpy.blockLinks).toBe(true);
  });

  it("他人のノート（共有の画面）では、選んであっても表を渡さず、リンクも今までどおり", async () => {
    const ed = fakeEditor([tableBlock("t1", [["x"], ["1"]])]);
    render(
      <LinkStoreProvider noteId="n1">
        <McpAppAutoLoadContext.Provider value={false}>
          <HtmlBlockView props={{ ...base, htmlTables: sel }} canEdit={false} editor={ed} blockId="b1" loadHtml={async () => THTML} />
        </McpAppAutoLoadContext.Provider>
      </LinkStoreProvider>,
    );
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await screen.findByTestId("panel");
    expect(panelSpy.tables).toBeUndefined();
    expect(panelSpy.blockLinks).toBe(false);
  });
});
