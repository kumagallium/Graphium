// @vitest-environment jsdom
// ⠿ のメニューの「AI アシスタント」で、「参照しない」の素材の中身を引用に入れない
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const { editor, step } = vi.hoisted(() => {
  const source = JSON.stringify({
    kind: "delimited-file",
    fileName: "m1.csv",
    fileId: "m1",
    importedAt: "t",
    options: { headerRow: 1, endRow: 3, delimiter: "comma", collapseConsecutive: false },
  });
  const table = { id: "b", type: "dataTable", props: { source }, children: [] };
  const step = { id: "s", type: "step", props: {}, content: [], children: [table] };
  return { editor: { document: [step], getBlock: () => step }, step };
});
vi.mock("@blocknote/react", async (orig) => {
  const Pass = ({ children }: { children?: unknown }) => children;
  const Item = ({ children, onClick }: { children?: string; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  );
  return {
    ...(await orig<typeof import("@blocknote/react")>()),
    useBlockNoteEditor: () => editor,
    useExtensionState: () => step,
    usePortalElement: () => null,
    useComponentsContext: () => ({ Generic: { Menu: { Root: Pass, Trigger: Pass, Dropdown: () => null, Item } } }),
    SideMenu: Pass,
    DragHandleButton: Pass,
    AddBlockButton: () => null,
    BlockColorsItem: () => null,
  };
});
vi.mock("./side-menu-hint", () => ({ SideMenuHint: ({ children }: { children?: unknown }) => children }));
vi.mock("../features/block-duplicate", () => ({ useDuplicateBlocks: () => () => {} }));
vi.mock("../features/context-label", async (orig) => ({
  ...(await orig<typeof import("../features/context-label")>()),
  useLabelStore: () => ({ getLabel: () => undefined }),
}));
vi.mock("../features/block-link/store", () => ({ useLinkStore: () => ({}) }));
const openChat = vi.fn();
vi.mock("../features/ai-assistant", () => ({ useAiAssistant: () => ({ aiAvailable: true, openChat }) }));
const toMarkdown = vi.fn(async (..._args: unknown[]) => "ステップの本文");
vi.mock("../features/markdown-export/blocks-to-markdown", () => ({
  blocksToMarkdown: (...args: unknown[]) => toMarkdown(...args),
}));

import { LocaleProvider, t } from "../i18n";
import { __resetAiGateForTest, setAiGateIndexes } from "../features/source-trust/ai-gate";
import { emptyTrustFile } from "../features/source-trust/trust-file-format";
import { __setTrustFileForTest } from "../features/source-trust/trust-store";
import { NoteSideMenu } from "./side-menu";

beforeEach(() => {
  // jsdom には無い（メニューを開いたブロックの下地の色に使う）
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  setAiGateIndexes({ notes: [], media: [{ fileId: "m1" }, { fileId: "m2" }], memos: [] });
  __setTrustFileForTest({ ...emptyTrustFile(), media: { m1: "excluded" } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("⠿ のメニューからブロックを AI に聞く", () => {
  it("ステップの中のデータ表でも、「参照しない」の素材の中身は書かせない", async () => {
    render(
      <LocaleProvider>
        <NoteSideMenu />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByText(t("editor.aiAssistant")));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(openChat).toHaveBeenCalledWith({ sourceBlockIds: ["s", "b"], quotedMarkdown: "ステップの本文" });
    const { hideMedia } = toMarkdown.mock.calls[0][2] as { hideMedia: (id: string) => boolean };
    expect([hideMedia("m1"), hideMedia("m2")]).toEqual([true, false]);
  });
});
