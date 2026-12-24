// @vitest-environment jsdom
// カスタムブロックの棚: 表・検索・並べ替え・詳細・版の切り替え・空・取り込みの拒否・新しいノートに置く・しまう・読み取り専用

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const panelSpy = vi.hoisted(() => ({ html: "", onOutput: null as null | ((o: unknown) => void) }));
vi.mock("../mcp-apps/McpAppPanel", () => ({
  McpAppPanel: ({ htmlSource }: { htmlSource?: { html: string; onOutput?: (o: unknown) => void } }) => {
    panelSpy.html = htmlSource?.html ?? "";
    panelSpy.onOutput = htmlSource?.onOutput ?? null;
    return <div data-testid="panel" />;
  },
  McpAppPanelNotice: () => null,
}));
const downloadSpy = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../lib/download-file", () => ({ downloadBlob: downloadSpy }));

import { LocaleProvider, syncLocale, t } from "../../i18n";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { CustomBlockShelfView, type CustomBlockShelfViewProps } from "./CustomBlockShelfView";

const manifest = (name: string, description?: string) =>
  `<html><script type="application/json" id="graphium-block">${JSON.stringify({ name, ...(description ? { description } : {}) })}</script></html>`;

const mat = (fileId: string, name: string, uploadedAt: string, usedIn: string[] = [], extra: Partial<MediaIndexEntry> = {}) =>
  ({
    fileId,
    name,
    type: "other",
    mimeType: "text/html",
    url: "",
    thumbnailUrl: "",
    uploadedAt,
    usedIn: usedIn.map((noteId) => ({ noteId, noteTitle: noteId, blockId: "b" })),
    ...extra,
  }) as MediaIndexEntry;

const HTMLS: Record<string, string> = {
  p1: manifest("リン酸", "旧説明"),
  p2: manifest("リン酸", "秤量の計算"),
  q1: manifest("圧力換算", "圧力を換算"),
  r1: manifest("希釈"),
};
const loadHtml = async (id: string) => {
  if (!(id in HTMLS)) throw new Error("none");
  return HTMLS[id];
};

const MEDIA = [
  mat("p1", "リン酸.html", "2026-12-08T01:00:00Z", ["n1"]),
  mat("p2", "リン酸.html", "2026-12-08T03:00:00Z", ["n1", "n2", "gone"]),
  mat("q1", "圧力換算.html", "2026-12-08T05:00:00Z"),
  mat("r1", "希釈.html", "2026-12-08T02:00:00Z", ["n2"]),
  mat("img", "x.png", "2026-12-08T06:00:00Z", [], { type: "image", mimeType: "image/png" }),
];
const NOTES = [
  { noteId: "n1", title: "バッファーの調製" },
  { noteId: "n2", title: "合成 #12" },
];

function setup(over: Partial<CustomBlockShelfViewProps> = {}) {
  const props: CustomBlockShelfViewProps = {
    onBack: vi.fn(),
    media: MEDIA,
    notes: NOTES,
    onOpenNote: vi.fn(),
    onUploadHtml: vi.fn(async () => ({ fileId: "new" })),
    onArchive: vi.fn(),
    onCreateNote: vi.fn(async () => {}),
    loadHtml,
    ...over,
  };
  render(
    <LocaleProvider>
      <CustomBlockShelfView {...props} />
    </LocaleProvider>,
  );
  return props;
}

const rowNames = () => screen.queryAllByTestId("shelf-row-open").map((b) => b.textContent);

beforeEach(() => {
  __setConfirmResponderForTest(null);
  downloadSpy.mockClear();
});
afterEach(() => {
  cleanup();
  __setConfirmResponderForTest(null);
});

describe("CustomBlockShelfView の表", () => {
  it("名前ごとに 1 行（更新の新しい順）。版の数・使っているノート（生きているものだけ。0 は —）・更新を出す", async () => {
    setup();
    expect(rowNames()).toEqual(["圧力換算", "リン酸", "希釈"]);
    expect(screen.getByTestId("shelf-count").textContent).toBe("(3)");
    const rows = screen.getAllByTestId("shelf-row");
    // リン酸: 2 版・使っているノート n1, n2（ゴミ箱の gone は数えない）
    const cells = within(rows[1]).getAllByRole("cell");
    expect(cells[1].textContent).toBe("2");
    expect(cells[2].textContent).toBe(t("customBlockShelf.usedCount", { n: "2" }));
    // 圧力換算: 使われていない
    expect(within(rows[0]).getAllByRole("cell")[2].textContent).toBe("—");
    expect(cells[3].textContent).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
  });

  it("最新の版の説明を行の下に出す", async () => {
    setup();
    await waitFor(() => expect(screen.getByText("秤量の計算")).toBeTruthy());
    expect(screen.getByText("圧力を換算")).toBeTruthy();
    expect(screen.queryByText("旧説明")).toBeNull();
  });

  it("検索は部分一致で大文字小文字を区別しない", () => {
    setup({ media: [mat("a", "Alpha.html", "2026-12-08T01:00:00Z"), mat("b", "Beta.html", "2026-12-08T02:00:00Z")] });
    fireEvent.change(screen.getByTestId("shelf-search"), { target: { value: "ALP" } });
    expect(rowNames()).toEqual(["Alpha"]);
    fireEvent.change(screen.getByTestId("shelf-search"), { target: { value: "zzz" } });
    expect(rowNames()).toEqual([]);
    expect(screen.getByText(t("customBlock.picker.noMatch"))).toBeTruthy();
  });

  it("列の見出しで並べ替える（名前は昇順から、もう一度で逆）", () => {
    setup();
    fireEvent.click(screen.getByText(t("customBlockShelf.col.name")));
    const asc = rowNames();
    expect([...asc].sort((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual(asc);
    fireEvent.click(screen.getByText(t("customBlockShelf.col.name")));
    expect(rowNames()).toEqual([...asc].reverse());
    fireEvent.click(screen.getByText(t("customBlockShelf.col.versions")));
    expect(rowNames()[0]).toBe("リン酸");
    fireEvent.click(screen.getByText(t("customBlockShelf.col.used")));
    expect(rowNames()[0]).toBe("リン酸");
    fireEvent.click(screen.getByText(t("customBlockShelf.col.updated")));
    expect(rowNames()[0]).toBe("圧力換算");
  });

  it("まとまりが無ければ案内を出す", () => {
    setup({ media: [MEDIA[4]] });
    expect(screen.getByTestId("shelf-empty").textContent).toBe(t("customBlockShelf.empty"));
    expect(screen.getByTestId("shelf-count").textContent).toBe("(0)");
  });

  it("戻るで onBack", () => {
    const p = setup();
    fireEvent.click(screen.getByTestId("shelf-back"));
    expect(p.onBack).toHaveBeenCalled();
  });
});

describe("説明は見えている行だけ・同時に 4 件まで", () => {
  it("行が見えるまで読まない（IntersectionObserver がある環境）", async () => {
    const observers: { cb: (e: { isIntersecting: boolean }[]) => void }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
          observers.push({ cb });
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const spy = vi.fn(loadHtml);
      setup({ loadHtml: spy });
      await act(async () => {});
      expect(spy).not.toHaveBeenCalled();
      await act(async () => {
        observers[0].cb([{ isIntersecting: true }]);
      });
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("多くの行でも、同時に読むのは 4 件まで", async () => {
    const many = Array.from({ length: 10 }, (_, i) => mat(`m${i}`, `名前${i}.html`, `2026-12-08T0${i}:00:00Z`));
    let running = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const slow = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise<void>((r) => gates.push(r));
      running--;
      return manifest("x", "d");
    };
    setup({ media: many, loadHtml: slow });
    await waitFor(() => expect(running).toBe(4));
    while (gates.length > 0 || running > 0) {
      await act(async () => {
        gates.shift()?.();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    expect(peak).toBe(4);
  });
});

describe("詳細のパネル", () => {
  const open = (name: string) => fireEvent.click(screen.getAllByTestId("shelf-row-open").find((b) => b.textContent === name)!);

  it("行を押すと右に詳細が開き、最新の版を動かす。版を押すとプレビューがその版に替わる", async () => {
    setup();
    open("リン酸");
    const detail = screen.getByTestId("shelf-detail");
    await waitFor(() => expect(panelSpy.html).toBe(HTMLS.p2));
    const versions = within(detail).getAllByTestId("shelf-version");
    expect(versions).toHaveLength(2);
    expect(versions[0].textContent).toContain(t("customBlockShelf.latest"));
    expect(versions[0].textContent).toContain(t("customBlockShelf.versionUsed", { n: "2" }));
    fireEvent.click(versions[1]);
    await waitFor(() => expect(panelSpy.html).toBe(HTMLS.p1));
    expect(versions[1].textContent).toContain(t("customBlockShelf.versionUsed.one", { n: "1" }));
    // 画面の中の入力は捨てる（何も起きない）
    expect(() => panelSpy.onOutput?.({ input: {}, result: [] })).not.toThrow();
  });

  it("英語では、使っているノートが 1 件なら単数で出す", () => {
    syncLocale("en");
    try {
      setup();
      open("リン酸");
      const used = within(screen.getByTestId("shelf-detail"))
        .getAllByTestId("shelf-version")
        .map((v) => v.lastElementChild?.textContent);
      expect(used).toEqual(["2 notes", "1 note"]);
    } finally {
      syncLocale("ja");
    }
  });

  it("使われていない版は「使われていません」。使っているノートは題のリンクで、ゴミ箱のノートは出さない", async () => {
    const p = setup();
    open("リン酸");
    const detail = screen.getByTestId("shelf-detail");
    // 版 p1 は n1 だけ・p2 は n1,n2,gone
    const links = within(detail).getAllByTestId("shelf-used-note");
    expect(links.map((l) => l.textContent)).toEqual(["バッファーの調製", "合成 #12"]);
    fireEvent.click(links[0]);
    expect(p.onOpenNote).toHaveBeenCalledWith("n1");
    cleanup();
    setup();
    open("圧力換算");
    expect(within(screen.getByTestId("shelf-detail")).getByText(t("customBlockShelf.versionNotUsed"))).toBeTruthy();
    expect(screen.queryByTestId("shelf-used-note")).toBeNull();
  });

  it("閉じるで詳細が消える", () => {
    setup();
    open("希釈");
    fireEvent.click(screen.getByTestId("shelf-detail-close"));
    expect(screen.queryByTestId("shelf-detail")).toBeNull();
  });

  it("「新しいノートに置く」: 既存の素材の id で、ブロックを 1 つ置いた新しいノートを作る（再アップロードしない）", async () => {
    const p = setup();
    open("リン酸");
    // 古い版を選んで置く
    fireEvent.click(within(screen.getByTestId("shelf-detail")).getAllByTestId("shelf-version")[1]);
    fireEvent.click(screen.getByTestId("shelf-new-note"));
    await waitFor(() => expect(p.onCreateNote).toHaveBeenCalledTimes(1));
    const doc = (p.onCreateNote as any).mock.calls[0][0];
    expect(doc.title).toBe("リン酸");
    const blocks = doc.pages[0].blocks;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("mcpApp");
    expect(blocks[0].props).toMatchObject({ source: "html", htmlFileId: "p1", tool: "リン酸", server: "", input: "{}", result: "" });
    expect(blocks[0].props.htmlSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.onUploadHtml).not.toHaveBeenCalled();
  });

  it("新しいノートを作れなければ知らせる", async () => {
    setup({ onCreateNote: vi.fn(async () => { throw new Error("x"); }) });
    open("希釈");
    fireEvent.click(screen.getByTestId("shelf-new-note"));
    await waitFor(() => expect(screen.getByTestId("shelf-notice").textContent).toBe(t("customBlockShelf.newNoteFailed")));
  });

  it("「HTML を書き出す」: 選んだ版の HTML を <名前>.html で保存する", async () => {
    setup();
    open("リン酸");
    fireEvent.click(within(screen.getByTestId("shelf-detail")).getAllByTestId("shelf-version")[1]);
    fireEvent.click(screen.getByTestId("shelf-export"));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1));
    const [blob, filename] = downloadSpy.mock.calls[0] as unknown as [Blob, string];
    expect(filename).toBe("リン酸.html");
    expect(await blob.text()).toBe(HTMLS.p1);
  });

  it("「しまう」: 確認のあと、まとまりの全版を onArchive に渡す。やめれば何もしない", async () => {
    const p = setup();
    open("リン酸");
    const messages: string[] = [];
    __setConfirmResponderForTest((m) => {
      messages.push(m);
      return false;
    });
    fireEvent.click(screen.getByTestId("shelf-archive"));
    await waitFor(() => expect(messages).toHaveLength(1));
    expect(messages[0]).toBe(t("customBlockShelf.archiveConfirm", { name: "リン酸" }));
    expect(p.onArchive).not.toHaveBeenCalled();
    __setConfirmResponderForTest(() => true);
    fireEvent.click(screen.getByTestId("shelf-archive"));
    await waitFor(() => expect(p.onArchive).toHaveBeenCalledTimes(1));
    expect((p.onArchive as any).mock.calls[0][0].map((e: MediaIndexEntry) => e.fileId)).toEqual(["p2", "p1"]);
  });

  it("しまって索引から消えたまとまりの詳細は閉じる", () => {
    const shelf = (media: MediaIndexEntry[]) => (
      <LocaleProvider>
        <CustomBlockShelfView onBack={() => {}} media={media} notes={NOTES} onOpenNote={() => {}} loadHtml={loadHtml} initialSelectedName="希釈" />
      </LocaleProvider>
    );
    const { rerender } = render(shelf(MEDIA));
    expect(screen.getByTestId("shelf-detail")).toBeTruthy();
    rerender(shelf(MEDIA.filter((m) => m.fileId !== "r1")));
    expect(screen.queryByTestId("shelf-detail")).toBeNull();
  });
});

describe("HTML を取り込む", () => {
  const pick = (file: File) => fireEvent.change(screen.getByTestId("shelf-import-input"), { target: { files: [file] } });

  it("名前の書き置きがあれば、<名前>.html として素材に保存し、そのまとまりを開く", async () => {
    const html = manifest("新しい計算", "説明");
    const p = setup({ media: [...MEDIA, mat("new", "新しい計算.html", "2026-12-09T00:00:00Z")], loadHtml: async (id) => (id === "new" ? html : loadHtml(id)) });
    pick(new File([html], "anything.html", { type: "text/html" }));
    await waitFor(() => expect(p.onUploadHtml).toHaveBeenCalledTimes(1));
    const file = (p.onUploadHtml as any).mock.calls[0][0] as File;
    expect(file.name).toBe("新しい計算.html");
    expect(await file.text()).toBe(html);
    await waitFor(() => expect(screen.getByTestId("shelf-detail")).toBeTruthy());
  });

  it("書き置きが無い HTML も取り込める（名前は <title> → ファイル名）。ファイル名は名前にそろえる", async () => {
    const p = setup();
    pick(new File(["<html><title>ダッシュボード</title></html>"], "x.html", { type: "text/html" }));
    await waitFor(() => expect(p.onUploadHtml).toHaveBeenCalledTimes(1));
    expect(((p.onUploadHtml as any).mock.calls[0][0] as File).name).toBe("ダッシュボード.html");
    pick(new File(["<html>plain</html>"], "plain.html", { type: "text/html" }));
    await waitFor(() => expect(p.onUploadHtml).toHaveBeenCalledTimes(2));
    expect(((p.onUploadHtml as any).mock.calls[1][0] as File).name).toBe("plain.html");
  });

  it("同じ中身の素材がもうあれば（duplicate）新しい版は作らず、知らせて、そのまとまりをその版で開く", async () => {
    const onUploadHtml = vi.fn(async () => ({ url: "", fileId: "p1", entry: MEDIA[0], duplicate: true }));
    setup({ onUploadHtml });
    pick(new File([HTMLS.p1], "リン酸.html", { type: "text/html" }));
    await waitFor(() => expect(screen.getByTestId("shelf-notice").textContent).toBe(t("customBlockShelf.importDuplicate")));
    const detail = screen.getByTestId("shelf-detail");
    expect(detail.getAttribute("aria-label")).toBe("リン酸");
    const versions = within(detail).getAllByTestId("shelf-version");
    expect(versions[1].getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(panelSpy.html).toBe(HTMLS.p1));
  });

  it("512 KB を超える HTML は取り込まない", async () => {
    const p = setup();
    pick(new File(["x".repeat(512 * 1024 + 1)], "big.html", { type: "text/html" }));
    await waitFor(() => expect(screen.getByTestId("shelf-notice").textContent).toBe(t("customBlockShelf.importTooLarge")));
    expect(p.onUploadHtml).not.toHaveBeenCalled();
  });

  it("保存に失敗したら知らせる", async () => {
    setup({ onUploadHtml: vi.fn(async () => { throw new Error("x"); }) });
    pick(new File([manifest("A")], "a.html", { type: "text/html" }));
    await waitFor(() => expect(screen.getByTestId("shelf-notice").textContent).toBe(t("customBlockShelf.importFailed")));
  });
});

describe("書き込みの口が無いとき（読み取り専用）", () => {
  it("取り込む・新しいノートに置く・しまうを出さない（書き出しは出る）", () => {
    setup({ onUploadHtml: undefined, onArchive: undefined, onCreateNote: undefined, initialSelectedName: "希釈" });
    expect(screen.queryByTestId("shelf-import")).toBeNull();
    expect(screen.queryByTestId("shelf-new-note")).toBeNull();
    expect(screen.queryByTestId("shelf-archive")).toBeNull();
    expect(screen.getByTestId("shelf-export")).toBeTruthy();
  });
});
