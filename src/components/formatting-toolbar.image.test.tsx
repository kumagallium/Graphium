// @vitest-environment jsdom
// 画像を選んだときの帯は、標準のボタンを並べず、末尾の「…」に入れる
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { editor, block } = vi.hoisted(() => {
  const block = { id: "a", type: "image", props: { url: "https://example.com/a.png" as string, name: "a.png" } };
  const node = { type: { name: "blockContainer" }, attrs: { id: "a" }, descendants: (f: (d: unknown) => void) => f({ type: { name: "image" } }) };
  return {
    block,
    editor: { document: [block], getBlock: () => block, _tiptapEditor: { state: { selection: { node } } } },
  };
});
vi.mock("@blocknote/react", async (orig) => {
  const Pass = ({ children }: { children?: unknown }) => children;
  return {
    ...(await orig<typeof import("@blocknote/react")>()),
    useBlockNoteEditor: () => editor,
    usePortalElement: () => null,
    useComponentsContext: () => ({
      Generic: { Popover: { Root: Pass, Trigger: Pass, Content: ({ children }: { children?: unknown }) => <div data-testid="more">{children as never}</div> } },
      FormattingToolbar: { Button: ({ label }: { label: string }) => <button aria-label={label} /> },
    }),
    FormattingToolbar: Pass,
    getFormattingToolbarItems: () =>
      ["boldStyleButton", "fileDeleteButton", "fileCaptionButton", "replaceFileButton"].map((key) => <button key={key}>{key}</button>),
  };
});
vi.mock("../base/script-style-button", () => ({ withScriptStyleButtons: (items: unknown) => items }));
vi.mock("../features/ai-assistant", () => ({ useAiAssistant: () => ({ aiAvailable: true, openChat: vi.fn() }) }));

import { LocaleProvider, t } from "../i18n";
import { NoteFormattingToolbar } from "./formatting-toolbar";

afterEach(cleanup);
const show = () => render(<LocaleProvider><NoteFormattingToolbar /></LocaleProvider>);

describe("画像を選んだときの帯", () => {
  it("画像の標準ボタンは「…」の中に、決まった順で入る", () => {
    show();
    expect(screen.getByLabelText(t("editor.aiAssistant"))).toBeTruthy();
    const more = screen.getByTestId("more");
    expect([...more.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["fileCaptionButton", "replaceFileButton", "fileDeleteButton"]);
    expect(screen.getAllByText("fileDeleteButton")).toHaveLength(1);
  });

  it("画像がまだ入っていないブロックでは、これまでどおり並べる", () => {
    block.props.url = "";
    show();
    expect(screen.queryByTestId("more")).toBeNull();
    expect(screen.getByText("fileDeleteButton")).toBeTruthy();
  });
});
