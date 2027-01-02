// @vitest-environment jsdom
// FileSidebar の「メモ」入口のテスト。
// 上段（「+ ノート」と「ファイル取り込み」）には「+ メモ」を置かず、
// メモはノートのタブ先頭の「メモ」行の ＋ から作る（タブ表示。1 列の並びでは素材の中。2026-12-05）。

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, fireEvent, cleanup, screen, within } from "@testing-library/react";
// FileSidebar → PdfViewer → react-pdf が jsdom に無い DOMMatrix を要求するので差し替える
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));

import { FileSidebar, type FileSidebarProps } from "./FileSidebar";
import { LocaleProvider } from "../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  // タブの選択・節の開閉は localStorage に残るので、テスト間に持ち越さない
  localStorage.clear();
  sessionStorage.clear();
});

function renderSidebar(extra: Partial<FileSidebarProps> = {}) {
  const props = {
    activeFileId: null,
    onSelect: () => {},
    onNewNote: () => {},
    onRefresh: () => {},
    onShowSettings: () => {},
    agentConfigured: true,
    recentNotes: [],
    onShowNoteList: () => {},
    onShowAssetGallery: () => {},
    onShowLabelGallery: () => {},
    activeAssetType: null,
    activeLabel: null,
    onShowMemos: () => {},
    ...extra,
  } as unknown as FileSidebarProps;
  return render(
    <LocaleProvider>
      <FileSidebar {...props} />
    </LocaleProvider>,
  );
}

describe("FileSidebar のメモ入口", () => {
  it("上段に「+ メモ」ボタンは無い", () => {
    const { queryByText } = renderSidebar({ defaultTab: "notes", onNewMemo: () => {}, onOpenIntake: () => {} });
    expect(queryByText("+ メモ")).toBeNull();
    expect(queryByText("+ Memo")).toBeNull();
  });

  it("メモ行の ＋ を押すと onNewMemo が呼ばれ、一覧は開かない", () => {
    const onNewMemo = vi.fn();
    const onShowMemos = vi.fn();
    const { container } = renderSidebar({ defaultTab: "notes", onNewMemo, onShowMemos });
    const plus = container.querySelector<HTMLButtonElement>('button[data-tooltip*="M"][aria-label]');
    expect(plus).not.toBeNull();
    fireEvent.click(plus!);
    expect(onNewMemo).toHaveBeenCalledTimes(1);
    expect(onShowMemos).not.toHaveBeenCalled();
  });

  it("0 件でもメモ行は出て、数字は出さない", () => {
    const { container } = renderSidebar({ defaultTab: "notes", onNewMemo: () => {}, memoCount: 0 });
    const row = container.querySelector(".group.relative");
    expect(row).not.toBeNull();
    expect(row!.textContent).not.toMatch(/\d/);
  });

  // 件数と ＋ は同じ右端に来るので、＋ が出ている間は重ならないようにする（PR #1412 の図で発覚）
  function memoRow(container: HTMLElement) {
    const button = container.querySelector<HTMLButtonElement>(".group.relative > button:not([aria-label])")!;
    const count = Array.from(button.querySelectorAll("span")).find((s) => s.textContent === "3")!;
    return { button, count };
  }

  it("選択中は ＋ を出したまま、件数をその左に置く（hover でも隠さない）", () => {
    const { container } = renderSidebar({ defaultTab: "notes", onNewMemo: () => {}, memoCount: 3, memosActive: true });
    const { button, count } = memoRow(container);
    expect(button.className).toMatch(/(^|\s)pr-7(\s|$)/);
    expect(button.className).not.toContain("md:pr-2");
    expect(count.className).not.toContain("invisible");
  });

  it("選択していないときは hover で件数と ＋ を入れ替え、hover の無い幅では ＋ の分を空ける", () => {
    const { container } = renderSidebar({ defaultTab: "notes", onNewMemo: () => {}, memoCount: 3 });
    const { button, count } = memoRow(container);
    expect(button.className).toContain("pr-7 md:pr-2");
    expect(count.className).toContain("md:group-hover:invisible");
  });

  it("onNewMemo が無ければ ＋ は出さない", () => {
    const { container } = renderSidebar({ defaultTab: "notes" });
    expect(container.querySelector(".group.relative button[aria-label]")).toBeNull();
  });
});

describe("FileSidebar のタブ", () => {
  it("タブを押すと中身が切り替わる（メモ行はノートのタブにあり、素材のタブには無い）", () => {
    const { container } = renderSidebar({ onNewMemo: () => {} });
    expect(container.querySelector(".group.relative")).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /素材|Materials/i }));
    expect(container.querySelector(".group.relative")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /ノート|Notes/i }));
    expect(container.querySelector(".group.relative")).not.toBeNull();
  });

  it('layout: "sections" ではメモ行が素材の中に残る', () => {
    const { container } = renderSidebar({ layout: "sections", onNewMemo: () => {} });
    expect(container.querySelector(".group.relative")).not.toBeNull();
  });

  it("メモの一覧を開く（memosActive）と、素材のタブからノートのタブに切り替わる", () => {
    const props = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowMemos: () => {},
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...props} {...extra} />
      </LocaleProvider>
    );
    const { rerender } = render(ui({ defaultTab: "materials" }));
    expect(screen.getByRole("tab", { name: /素材|Materials/ }).getAttribute("aria-selected")).toBe("true");
    rerender(ui({ defaultTab: "materials", memosActive: true }));
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("つながりの一覧を開く（memoConnectionsActive）と、素材のタブからノートのタブに切り替わる", () => {
    const props = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowMemos: () => {},
      onShowMemoConnections: () => {},
      memoConnectionCount: 2,
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...props} {...extra} />
      </LocaleProvider>
    );
    const { rerender } = render(ui({ defaultTab: "materials" }));
    rerender(ui({ defaultTab: "materials", memoConnectionsActive: true }));
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("ラベルの節は左ナビに出さない（ステップの画面のタブに畳んだ）", () => {
    const noteIndex = {
      notes: [{ noteId: "n1", title: "Baguette", labels: [{ label: "material", preview: "flour" }] }],
    } as unknown as FileSidebarProps["noteIndex"];
    renderSidebar({ noteIndex, onSelectFolder: () => {}, onShowProcessGallery: () => {} });
    expect(screen.queryByText(/^ラベル$|^Labels$/)).toBeNull();
  });

  it("手順が無くてもラベルがあればステップの行を出す（ラベルの一覧に辿り着けるように）", () => {
    const noteIndex = {
      notes: [{ noteId: "n1", title: "Baguette", labels: [{ label: "material", preview: "flour" }] }],
    } as unknown as FileSidebarProps["noteIndex"];
    const onShowProcessGallery = vi.fn();
    renderSidebar({ noteIndex, onShowProcessGallery, processCount: 0 });
    fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: /^(ステップ|Steps)/ }));
    expect(onShowProcessGallery).toHaveBeenCalledTimes(1);
  });

  it("ラベルの種類を開いているあいだも、ステップの行を選択中に見せる", () => {
    renderSidebar({ onShowProcessGallery: () => {}, processCount: 2, activeLabel: "material" });
    const row = within(screen.getByRole("tabpanel")).getByRole("button", { name: /^(ステップ|Steps)/ });
    expect(row.className).toContain("font-semibold");
  });

  it("labelsInSteps=false（比較用）ではラベルの節を出し、最初は畳まれている", () => {
    const noteIndex = {
      notes: [{ noteId: "n1", title: "Baguette", labels: [{ label: "material", preview: "flour" }] }],
    } as unknown as FileSidebarProps["noteIndex"];
    const { unmount } = renderSidebar({ noteIndex, onSelectFolder: () => {}, labelsInSteps: false });
    const header = () => screen.getByText(/^ラベル$|^Labels$/).closest("button")!;
    expect(header().getAttribute("aria-expanded")).toBe("false");
    unmount();
    localStorage.setItem("graphium-sidebar-section:labels", "1");
    renderSidebar({ noteIndex, onSelectFolder: () => {}, labelsInSteps: false });
    expect(header().getAttribute("aria-expanded")).toBe("true");
  });

  it("タブを押しても右の画面は切り替えない", () => {
    const onShowMemos = vi.fn();
    const onShowAssetGallery = vi.fn();
    renderSidebar({ onShowMemos, onShowAssetGallery });
    fireEvent.click(screen.getByRole("tab", { name: /素材|Materials/i }));
    expect(onShowMemos).not.toHaveBeenCalled();
    expect(onShowAssetGallery).not.toHaveBeenCalled();
  });

  it("onOpenSearch を渡すと検索ボタンが出て、押すと呼ばれる", () => {
    const onOpenSearch = vi.fn();
    renderSidebar({ onOpenSearch });
    fireEvent.click(screen.getByRole("button", { name: /検索|Search/ }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("onOpenSearch を渡さなければ検索ボタンは出ない", () => {
    renderSidebar();
    expect(screen.queryByRole("button", { name: /検索|Search/ })).toBeNull();
  });

  it("AI が使えずナレッジも無いときはナレッジのタブが出ない", () => {
    renderSidebar({ onShowWikiList: () => {}, aiAvailable: true, agentConfigured: false });
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByRole("tab", { name: /ナレッジ|Knowledge/ })).toBeNull();
  });

  it("AI が使えればナレッジのタブが出る", () => {
    renderSidebar({ onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });

  it("activeAssetType が null → image に変わると素材タブに切り替わる", () => {
    const props = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowMemos: () => {},
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...props} {...extra} />
      </LocaleProvider>
    );
    const { rerender } = render(ui({}));
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
    rerender(ui({ activeAssetType: "image" }));
    expect(screen.getByRole("tab", { name: /素材|Materials/ }).getAttribute("aria-selected")).toBe("true");
    // 画面はそのままでも、手でタブを戻せる（署名が変わらないので戻されない）
    fireEvent.click(screen.getByRole("tab", { name: /ノート|Notes/ }));
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
  });

  it('layout: "sections" ではタブが出ない', () => {
    renderSidebar({ layout: "sections" });
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("チャットの行がヘッダーに出て、押すと onShowChatList が呼ばれる", () => {
    const onShowChatList = vi.fn();
    renderSidebar({ onShowChatList, chatCount: 12 });
    const row = screen.getByRole("button", { name: /チャット|Chat/ });
    expect(row.textContent).toContain("12");
    fireEvent.click(row);
    expect(onShowChatList).toHaveBeenCalledTimes(1);
  });

  it('layout: "sections" では onOpenSearch を渡しても検索ボタンが出ない', () => {
    renderSidebar({ layout: "sections", onOpenSearch: () => {} });
    expect(screen.queryByRole("button", { name: /検索|Search/ })).toBeNull();
  });

  it("selectedFolder が残ったまま activeWikiKind が topic → null になってもナレッジのタブのまま", () => {
    const base = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowWikiList: () => {},
      aiAvailable: true,
      selectedFolder: "X",
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...base} {...extra} />
      </LocaleProvider>
    );
    const { rerender } = render(ui({ activeWikiKind: "topic" }));
    expect(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }).getAttribute("aria-selected")).toBe("true");
    rerender(ui({ activeWikiKind: null }));
    expect(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("再マウントしても、画面が同じなら手で選んだタブは戻されない", () => {
    const props = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: "image",
      activeLabel: null,
      onShowWikiList: () => {},
      aiAvailable: true,
    } as unknown as FileSidebarProps;
    const ui = (
      <LocaleProvider>
        <FileSidebar {...props} />
      </LocaleProvider>
    );
    const first = render(ui);
    expect(screen.getByRole("tab", { name: /素材|Materials/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }));
    first.unmount();
    render(ui);
    expect(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("→ キーで隣のタブが選ばれ、端では折り返す", () => {
    renderSidebar({ onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true, defaultTab: "notes" });
    fireEvent.keyDown(screen.getByRole("tab", { name: /ノート|Notes/ }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }), { key: "End" });
    fireEvent.keyDown(screen.getByRole("tab", { name: /素材|Materials/ }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("自分／共有の切り替えは onShowSharedLibrary があるときだけ出る", () => {
    const { unmount } = renderSidebar({ onShowSharedLibrary: () => {} });
    const group = screen.getByRole("radiogroup");
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(screen.getByRole("radio", { name: /自分|Mine/ }).getAttribute("aria-checked")).toBe("true");
    unmount();
    renderSidebar({});
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("切り替えがあるとき、どのタブにも「共有フォルダ」の行は出ない", () => {
    renderSidebar({ onShowSharedLibrary: () => {}, onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    for (const name of [/ノート|Notes/, /ナレッジ|Knowledge/, /素材|Materials/]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(screen.queryByRole("button", { name: /共有フォルダ|Shared folder/ })).toBeNull();
    }
  });

  it("「共有」を押すと、いまのタブに対応する種類で onShowSharedLibrary が呼ばれる", () => {
    const onShowSharedLibrary = vi.fn();
    renderSidebar({ onShowSharedLibrary, onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    const pickShared = () => fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    const pickOwn = () => fireEvent.click(screen.getByRole("radio", { name: /自分|Mine/ }));
    pickShared();
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("note", undefined, undefined, true);
    pickOwn();
    fireEvent.click(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }));
    pickShared();
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("knowledge", undefined, undefined, true);
    pickOwn();
    fireEvent.click(screen.getByRole("tab", { name: /素材|Materials/ }));
    pickShared();
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("asset", undefined, undefined, true);
  });

  it("共有の側でもチャットのタブが出て、上段のチャットの行は出ない", () => {
    renderSidebar({
      onShowSharedLibrary: () => {},
      onShowChatList: () => {},
      chatNav: <div>chat-list</div>,
    } as Partial<FileSidebarProps>);
    expect(screen.getByRole("tab", { name: /チャット|Chat/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    expect(screen.getByRole("tab", { name: /チャット|Chat/ })).toBeTruthy();
    // タブがあるので、取り込みの下の 1 行（タブが無いとき用の入口）は出ない
    expect(screen.queryByRole("button", { name: /^(チャット|Chat)/ })).toBeNull();
  });

  it("共有の側でチャットのタブを押すと会話一覧が出て、右の画面は変えない", () => {
    const onShowSharedLibrary = vi.fn();
    renderSidebar({ onShowSharedLibrary, chatNav: <div>chat-list</div> } as Partial<FileSidebarProps>);
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    onShowSharedLibrary.mockClear();
    fireEvent.click(screen.getByRole("tab", { name: /チャット|Chat/ }));
    expect(screen.getByText("chat-list")).toBeTruthy();
    expect(onShowSharedLibrary).not.toHaveBeenCalled();
    // 共有の側のまま（自分に戻さない）
    expect(screen.getByRole("radio", { name: /^(共有|Shared)$/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("チャットのタブのまま「共有」を押すと、共有のノートが開き、タブもノートに移る", () => {
    const onShowSharedLibrary = vi.fn();
    renderSidebar({ onShowSharedLibrary, chatNav: <div>chat-list</div>, defaultTab: "chat" } as Partial<FileSidebarProps>);
    expect(screen.getByText("chat-list")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("note", undefined, undefined, true);
    expect(screen.getByRole("tab", { name: /ノート|Notes/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByText("chat-list")).toBeNull();
  });

  // 共有の側のタブパネルにある行の名前を上から並べる
  const sharedRowNames = () =>
    within(screen.getByRole("tabpanel"))
      .getAllByRole("button")
      .map((b) => b.textContent ?? "");

  it("共有の側のノートのタブは自分の側と同じ順（ノート・提案・ステップ・テンプレート）で並ぶ", () => {
    // ラベルはステップの画面のタブに畳んだので、共有の側にも行を出さない
    renderSidebar({ onShowSharedLibrary: () => {} });
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    const names = sharedRowNames();
    expect(names).toHaveLength(4);
    const order = [/^(ノート|Notes)$/, /提案|Proposals/, /^(ステップ|Steps)/, /テンプレート|Templates/];
    order.forEach((re, i) => expect(names[i]).toMatch(re));
  });

  it("notesOrder=tools-first では共有の側も以前の順（テンプレート・ステップ・ラベル・ノート・提案）", () => {
    renderSidebar({ onShowSharedLibrary: () => {}, notesOrder: "tools-first" });
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    const names = sharedRowNames();
    const order = [/テンプレート|Templates/, /^(ステップ|Steps)/, /ラベル|Labels/, /^(ノート|Notes)$/, /提案|Proposals/];
    order.forEach((re, i) => expect(names[i]).toMatch(re));
  });

  it("共有の側のナレッジ・素材のタブにはそれぞれ 1 行だけ並ぶ", () => {
    renderSidebar({ onShowSharedLibrary: () => {}, onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    fireEvent.click(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }));
    expect(sharedRowNames()).toHaveLength(1);
    expect(sharedRowNames()[0]).toMatch(/ナレッジ|Knowledge/);
    fireEvent.click(screen.getByRole("tab", { name: /素材|Materials/ }));
    expect(sharedRowNames()).toHaveLength(1);
    expect(sharedRowNames()[0]).toMatch(/素材|Assets/);
  });

  it("共有の側で行を押すとその種類で、タブを押すとタブの種類で onShowSharedLibrary が呼ばれる", () => {
    const onShowSharedLibrary = vi.fn();
    renderSidebar({ onShowSharedLibrary, onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    fireEvent.click(screen.getByRole("radio", { name: /^(共有|Shared)$/ }));
    fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: /テンプレート|Templates/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("template");
    fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: /提案|Proposals/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("proposal");
    fireEvent.click(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("knowledge", undefined, undefined, true);
    fireEvent.click(screen.getByRole("tab", { name: /素材|Materials/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("asset", undefined, undefined, true);
  });

  const NAV_BASE = {
    tab: "note" as const,
    counts: { note: 3, knowledge: 0, asset: 0, labels: 0, process: 0, template: 5, proposal: 0 },
    scope: null,
    folders: [] as { root: string; label: string }[],
    folder: null as string | null,
    innerFolders: [] as { root: string; folders: { value: string; count: number }[] }[],
  };

  it("sharedLibraryNav の tab の行が選択中の見た目になり、件数が 1 以上の行だけ件数が出る", () => {
    renderSidebar({ onShowSharedLibrary: () => {}, sharedLibraryActive: true, sharedLibraryNav: NAV_BASE });
    const rows = within(screen.getByRole("tabpanel")).getAllByRole("button");
    const noteRow = rows.find((b) => /^(ノート|Notes)\d*$/.test(b.textContent ?? ""))!;
    const templateRow = rows.find((b) => /テンプレート|Templates/.test(b.textContent ?? ""))!;
    const processRow = rows.find((b) => /^(ステップ|Steps)/.test(b.textContent ?? ""))!;
    expect(noteRow.className).toContain("font-semibold");
    expect(templateRow.className).not.toContain("font-semibold");
    expect(noteRow.textContent).toContain("3");
    expect(templateRow.textContent).toContain("5");
    expect(processRow.textContent).not.toMatch(/\d/);
  });

  it("共有フォルダが 2 件以上のときだけ「共有フォルダ」の節に「すべて」と各フォルダの行が出て、押すと共有先つきで呼ばれる", () => {
    const onShowSharedLibrary = vi.fn();
    const folders = [
      { root: "/a", label: "FolderA" },
      { root: "/b", label: "FolderB" },
    ];
    const { unmount } = renderSidebar({
      onShowSharedLibrary,
      sharedLibraryActive: true,
      sharedLibraryNav: { ...NAV_BASE, folders },
    });
    fireEvent.click(screen.getByRole("button", { name: /FolderB/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith(undefined, "/b", null);
    fireEvent.click(screen.getByRole("button", { name: /すべての共有フォルダ|All shared folders/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith(undefined, null, null);
    unmount();
    // 1 件だけなら節は出ない
    renderSidebar({
      onShowSharedLibrary,
      sharedLibraryActive: true,
      sharedLibraryNav: { ...NAV_BASE, folders: [folders[0]] },
    });
    expect(screen.queryByRole("button", { name: /FolderA/ })).toBeNull();
  });

  it("共有先が 1 件なら、ノートのタブに中のフォルダだけが並び、押すとそのフォルダで絞る（もう一度押すと外す）", () => {
    const onShowSharedLibrary = vi.fn();
    const innerFolders = [{ root: "/a", folders: [{ value: "Bread", count: 2 }, { value: "Curry", count: 1 }] }];
    const nav = { ...NAV_BASE, folders: [{ root: "/a", label: "FolderA" }], innerFolders };
    const { unmount } = renderSidebar({ onShowSharedLibrary, sharedLibraryActive: true, sharedLibraryNav: nav });
    // 共有先の行は出ない（1 件だけ）
    expect(screen.queryByRole("button", { name: /FolderA/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Bread/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("note", undefined, "Bread");
    unmount();
    // 選んでいるフォルダをもう一度押すと外れる
    renderSidebar({ onShowSharedLibrary, sharedLibraryActive: true, sharedLibraryNav: { ...nav, folder: "Bread" } });
    fireEvent.click(screen.getByRole("button", { name: /Bread/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("note", undefined, null);
  });

  it("共有先が 2 件以上なら、共有先ごとに中のフォルダが並び、押すと共有先とフォルダの両方で絞る", () => {
    const onShowSharedLibrary = vi.fn();
    const nav = {
      ...NAV_BASE,
      folders: [
        { root: "/a", label: "FolderA" },
        { root: "/b", label: "FolderB" },
      ],
      innerFolders: [
        { root: "/a", folders: [{ value: "Bread", count: 2 }] },
        { root: "/b", folders: [{ value: "Curry", count: 1 }] },
      ],
    };
    renderSidebar({ onShowSharedLibrary, sharedLibraryActive: true, sharedLibraryNav: nav });
    fireEvent.click(screen.getByRole("button", { name: /Curry/ }));
    expect(onShowSharedLibrary).toHaveBeenLastCalledWith("note", "/b", "Curry");
  });

  it("中のフォルダは 8 件まで出て、残りは「残り n 件を表示」で開く", () => {
    const folders = Array.from({ length: 11 }, (_, i) => ({ value: `F${String(i).padStart(2, "0")}`, count: 1 }));
    const nav = { ...NAV_BASE, folders: [{ root: "/a", label: "FolderA" }], innerFolders: [{ root: "/a", folders }] };
    renderSidebar({ onShowSharedLibrary: () => {}, sharedLibraryActive: true, sharedLibraryNav: nav });
    expect(screen.queryByRole("button", { name: /F08/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /残り 3 件を表示|Show 3 more|3 more/ }));
    expect(screen.getByRole("button", { name: /F10/ })).toBeTruthy();
  });

  it("sharedLibraryActive が true になると「共有」に、自分の棚の画面（noteListActive）に替わると「自分」に戻る", () => {
    const base = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowSharedLibrary: () => {},
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...base} {...extra} />
      </LocaleProvider>
    );
    const checked = (re: RegExp) => screen.getByRole("radio", { name: re }).getAttribute("aria-checked");
    const { rerender } = render(ui({ sharedLibraryActive: false }));
    expect(checked(/自分|Mine/)).toBe("true");
    rerender(ui({ sharedLibraryActive: true }));
    expect(checked(/^(共有|Shared)$/)).toBe("true");
    rerender(ui({ sharedLibraryActive: false, noteListActive: true }));
    expect(checked(/自分|Mine/)).toBe("true");
  });

  it("共有の側で右の画面の種類が替わると、左のタブも合わせる（knowledge → ナレッジのタブ）", () => {
    const base = {
      activeFileId: null,
      onSelect: () => {},
      onNewNote: () => {},
      onRefresh: () => {},
      onShowSettings: () => {},
      agentConfigured: true,
      recentNotes: [],
      onShowNoteList: () => {},
      onShowAssetGallery: () => {},
      onShowLabelGallery: () => {},
      activeAssetType: null,
      activeLabel: null,
      onShowWikiList: () => {},
      onShowSharedLibrary: () => {},
      aiAvailable: true,
    } as unknown as FileSidebarProps;
    const ui = (extra: Partial<FileSidebarProps>) => (
      <LocaleProvider>
        <FileSidebar {...base} {...extra} />
      </LocaleProvider>
    );
    const { rerender } = render(ui({ sharedLibraryActive: true, sharedLibraryNav: NAV_BASE }));
    rerender(ui({ sharedLibraryActive: true, sharedLibraryNav: { ...NAV_BASE, tab: "knowledge" } }));
    expect(screen.getByRole("tab", { name: /ナレッジ|Knowledge/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("onShowSharedLibrary が無ければどのタブにも共有フォルダの行は出ない", () => {
    renderSidebar({ onShowWikiList: () => {}, aiAvailable: true, agentConfigured: true });
    for (const name of [/ノート|Notes/, /ナレッジ|Knowledge/, /素材|Materials/]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(screen.queryByRole("button", { name: /共有フォルダ|Shared folder/ })).toBeNull();
    }
  });

  it("sections では共有フォルダの行は引数無しで呼ばれる", () => {
    const onShowSharedLibrary = vi.fn();
    // sections では共有フォルダの節は既定で畳まれているので開いておく
    localStorage.setItem("graphium-sidebar-section:library", "1");
    renderSidebar({ layout: "sections", onShowSharedLibrary });
    fireEvent.click(screen.getByRole("button", { name: /共有フォルダ|Shared folder/ }));
    expect(onShowSharedLibrary).toHaveBeenCalledWith();
  });

  it("sections では切り替えは出ず、旧来の「共有フォルダ」の行が残る", () => {
    localStorage.setItem("graphium-sidebar-section:library", "1");
    renderSidebar({ layout: "sections", onShowSharedLibrary: () => {}, onSelectFolder: () => {} });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("button", { name: /共有フォルダ|Shared folder/ })).toBeTruthy();
  });

  const LABELED_INDEX = {
    notes: [
      { noteId: "n1", title: "Baguette", labels: [{ label: "material", preview: "flour" }] },
    ],
  } as unknown as FileSidebarProps["noteIndex"];
  const follows = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("ノートのタブは「すべてのノート」の行が先頭で、行（メモ・ステップ・テンプレート）→ フォルダの順に並ぶ", () => {
    // 主役が先頭。押すと画面が開く行が先、開閉する見出し（フォルダ）が後。
    // ラベルはステップの画面のタブに畳んだので、左ナビには出ない
    renderSidebar({
      noteIndex: LABELED_INDEX,
      onSelectFolder: () => {},
      onShowTemplateList: () => {},
      onShowProcessGallery: () => {},
      processCount: 2,
    });
    const panel = within(screen.getByRole("tabpanel"));
    const allNotes = panel.getByRole("button", { name: /すべてのノート|All Notes/ });
    expect(panel.getAllByRole("button")[0]).toBe(allNotes);
    const order = [
      allNotes,
      panel.getByRole("button", { name: /^(メモ|Memos)/ }),
      panel.getByRole("button", { name: /^(ステップ|Steps)/ }),
      panel.getByRole("button", { name: /テンプレート|Templates/ }),
      panel.getByText(/^フォルダ$|^Folders$/),
    ];
    for (let i = 0; i < order.length - 1; i++) expect(follows(order[i], order[i + 1])).toBe(true);
  });

  it("素材のタブの種類の並びの続きに「計算の式」「Python コード」「カスタムブロック」の行。0 件でも行は出す（件数は出さない）。ノートのタブには出さない", () => {
    const onShowCustomBlockShelf = vi.fn();
    const onShowSavedFormulas = vi.fn();
    const onShowSavedPython = vi.fn();
    const base = { noteIndex: LABELED_INDEX, onSelectFolder: () => {}, onShowTemplateList: () => {}, onShowCustomBlockShelf, onShowSavedFormulas, onShowSavedPython };
    renderSidebar({ ...base, defaultTab: "materials", customBlockCount: 5, savedFormulaCount: 4, savedPythonCount: 3 });
    const panel = within(screen.getByRole("tabpanel"));
    const image = panel.getByRole("button", { name: /^(画像|Images?)/ });
    const formulas = panel.getByRole("button", { name: /計算の式|Calculation formulas/ });
    const blocks = panel.getByRole("button", { name: /カスタムブロック|Custom blocks/ });
    expect(follows(image, formulas)).toBe(true);
    const python = panel.getByRole("button", { name: /Python コード|Python code/ });
    expect(follows(formulas, python)).toBe(true);
    expect(follows(python, blocks)).toBe(true);
    expect(python.textContent).toContain("3");
    fireEvent.click(python);
    expect(onShowSavedPython).toHaveBeenCalledTimes(1);
    expect(follows(blocks, panel.getByRole("button", { name: /AI との会話|AI conversations?|AI chats?/ }))).toBe(true);
    expect(formulas.textContent).toContain("4");
    expect(blocks.textContent).toContain("5");
    fireEvent.click(formulas);
    fireEvent.click(blocks);
    expect(onShowSavedFormulas).toHaveBeenCalledTimes(1);
    expect(onShowCustomBlockShelf).toHaveBeenCalledTimes(1);
    cleanup();
    renderSidebar({ ...base, defaultTab: "materials", customBlockCount: 0, savedFormulaCount: 0 });
    const zero = within(screen.getByRole("tabpanel"));
    expect(zero.getByRole("button", { name: /計算の式|Calculation formulas/ }).textContent).not.toMatch(/\d/);
    expect(zero.getByRole("button", { name: /カスタムブロック|Custom blocks/ }).textContent).not.toMatch(/\d/);
    cleanup();
    renderSidebar({ ...base, defaultTab: "notes" });
    const notes = within(screen.getByRole("tabpanel"));
    expect(notes.queryByRole("button", { name: /計算の式|Calculation formulas/ })).toBeNull();
    expect(notes.queryByRole("button", { name: /カスタムブロック|Custom blocks/ })).toBeNull();
  });

  it("「すべてのノート」の行は押すと一覧を開くだけで、フォルダの開閉は「フォルダ」の見出しが持つ", () => {
    const onShowNoteList = vi.fn();
    renderSidebar({ noteIndex: LABELED_INDEX, onSelectFolder: () => {}, onShowNoteList });
    const panel = within(screen.getByRole("tabpanel"));
    const allNotes = panel.getByRole("button", { name: /すべてのノート|All Notes/ });
    expect(allNotes.getAttribute("aria-expanded")).toBeNull();
    fireEvent.click(allNotes);
    expect(onShowNoteList).toHaveBeenCalledTimes(1);
    // フォルダの見出しは最初は開いていて、押すと畳む（画面は変えない）
    const heading = panel.getByText(/^フォルダ$|^Folders$/).closest("button")!;
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(onShowNoteList).toHaveBeenCalledTimes(1);
  });

  it("フォルダを開いているあいだ、「すべてのノート」の行は選択中にしない", () => {
    renderSidebar({ onSelectFolder: () => {}, noteListActive: true, selectedFolder: "Sourdough" });
    const row = within(screen.getByRole("tabpanel")).getByRole("button", { name: /すべてのノート|All Notes/ });
    expect(row.className).not.toContain("font-semibold");
  });

  it('notesOrder="tools-first"（以前の並び）ではラベルの節が「すべてのノート」の見出しより前にある', () => {
    renderSidebar({ noteIndex: LABELED_INDEX, onSelectFolder: () => {}, notesOrder: "tools-first" });
    const labels = screen.getByText(/^ラベル$|^Labels$/);
    const allNotes = screen.getByText(/すべてのノート|All Notes/);
    expect(follows(labels, allNotes)).toBe(true);
  });
});

describe("FileSidebar のメモのつながり入口", () => {
  const NAV = /^(つなげたメモ|Connected memos)$/;

  it("memoConnectionCount が 0 のときは「つなげたメモ」の行を出さない", () => {
    renderSidebar({ defaultTab: "notes", memoConnectionCount: 0, onShowMemoConnections: () => {} });
    expect(screen.queryByText(NAV)).toBeNull();
  });

  it("1 以上なら行が出て件数が見え、押すと onShowMemoConnections が呼ばれる", () => {
    const onShowMemoConnections = vi.fn();
    renderSidebar({ defaultTab: "notes", memoConnectionCount: 4, onShowMemoConnections });
    const row = screen.getByText(NAV).closest("button")!;
    expect(row.textContent).toContain("4");
    fireEvent.click(row);
    expect(onShowMemoConnections).toHaveBeenCalledTimes(1);
  });
});

describe("FileSidebar のスキルと AI の入口", () => {
  it("下の帯にスキルの行は出さない（入口は設定 → AI）", () => {
    const { queryByText } = renderSidebar({ aiAvailable: true });
    expect(queryByText("AI rules (skills)")).toBeNull();
  });

  it("会話一覧の代わりに渡した中身を、チャットのタブに出す", () => {
    const { getByText } = renderSidebar({ aiAvailable: true, agentConfigured: false, onShowChatList: () => {}, chatNav: <div>setup</div>, defaultTab: "chat" });
    expect(getByText("setup")).toBeTruthy();
  });
});
