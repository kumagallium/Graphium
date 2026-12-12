// @vitest-environment jsdom
// HTML の画面ブロック: 開いても自動では動かさない・押すと枠が出る・読み取り専用では編集が出ない・
// Markdown 書き出し・チャットから残す部品

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { htmlPreviewBlock, buildHtmlPreviewNoteDocument, htmlPreviewBlockFor, htmlPreviewNoteTitle } from "./index";
import { htmlPreviewToMarkdown } from "./to-markdown";

afterEach(cleanup);

function mount(editable: boolean, source = "<p>hello</p>") {
  return render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[htmlPreviewBlock]}
              editable={editable}
              initialContent={[{ type: "htmlPreview", props: { source } }]}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
}

describe("htmlPreview ブロック", () => {
  it("開いても自動では動かさない（コード＋「実行して見る」）。押すと枠が出る", async () => {
    const { container, getByText } = mount(true);
    await waitFor(() => expect(getByText("Run and view")).toBeTruthy());
    expect(container.textContent).toContain("<p>hello</p>");
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(getByText("Run and view"));
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  });

  it("編集できるときだけ「編集」が出る（読み取り専用では見るだけ）", async () => {
    const editable = mount(true);
    await waitFor(() => expect(editable.getByText("Edit")).toBeTruthy());
    cleanup();
    const readOnly = mount(false);
    await waitFor(() => expect(readOnly.getByText("Run and view")).toBeTruthy());
    expect(readOnly.queryByText("Edit")).toBeNull();
  });

  it("空のブロックは案内と例を入れるボタン", async () => {
    const { getByText } = mount(true, "");
    await waitFor(() => expect(getByText("Insert an example")).toBeTruthy());
  });
});

describe("htmlPreview の Markdown・ノートに残す部品", () => {
  it("Markdown は ```html のコードブロックに落とす（空なら何も出さない）", () => {
    const out = htmlPreviewToMarkdown({ props: { source: "<p>x</p>" } }, { children: [], inlines: [] });
    expect(out[0].type).toBe("codeBlock");
    expect(out[0].props.language).toBe("html");
    expect(out[0].content[0].text).toBe("<p>x</p>");
    expect(htmlPreviewToMarkdown({ props: { source: " " } }, { children: [], inlines: [] })).toEqual([]);
  });

  it("残すブロックは props に source だけ。新しいノートの本文はそのブロック 1 つ", () => {
    expect(htmlPreviewBlockFor("<p>x</p>", "id1")).toEqual({ id: "id1", type: "htmlPreview", props: { source: "<p>x</p>" }, children: [] });
    expect(htmlPreviewNoteTitle("題", "HTML の画面")).toBe("題");
    expect(htmlPreviewNoteTitle(null, "HTML の画面")).toBe("HTML の画面");
    const doc = buildHtmlPreviewNoteDocument("<p>x</p>", "t", "2026-12-03T00:00:00.000Z");
    expect(doc.pages[0].blocks).toHaveLength(1);
    expect((doc.pages[0].blocks[0] as any).type).toBe("htmlPreview");
  });
});
