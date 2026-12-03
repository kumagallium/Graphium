// @vitest-environment jsdom
// 図・HTML の画面のブロック: スラッシュメニューで入れた直後は入力欄から始める。
// 開き直したときは表示から。空のブロックからも「編集」で直接書ける。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../i18n";
import { SandboxEditor } from "../base/editor";
import { AiAssistantProvider } from "../features/ai-assistant/store";
import { LabelStoreProvider } from "../features/context-label/store";
import { LinkStoreProvider } from "../features/block-link/store";
import { diagramBlock } from "./diagram";
import { htmlPreviewBlock } from "./html-preview";
import { isOpenOnInsert, markOpenOnInsert } from "./open-editor-on-insert";

afterEach(cleanup);

const CASES = [
  { name: "図", entry: diagramBlock, type: "diagram", label: "Mermaid text" },
  { name: "HTML の画面", entry: htmlPreviewBlock, type: "htmlPreview", label: "HTML" },
] as const;

function mount(entry: (typeof CASES)[number]["entry"], type: string, id: string) {
  return render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[entry]}
              editable
              initialContent={[{ id, type, props: { source: "" } } as any]}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
}

describe.each(CASES)("$name のブロック", ({ entry, type, label }) => {
  it("入れた直後の印があれば入力欄から始まり、入力欄にフォーカスが移り、印は少しあとに消える", async () => {
    const id = `${type}-inserted`;
    markOpenOnInsert(id);
    const { getByLabelText } = mount(entry, type, id);
    await waitFor(() => expect(getByLabelText(label)).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(getByLabelText(label)));
    await waitFor(() => expect(isOpenOnInsert(id)).toBe(false), { timeout: 2000 });
  });

  it("印が無い空のブロックは表示から。「編集」で入力欄が開き、例も入れられる", async () => {
    const { getByText, queryByLabelText, getByLabelText } = mount(entry, type, `${type}-loaded`);
    await waitFor(() => expect(getByText("Edit")).toBeTruthy());
    expect(queryByLabelText(label)).toBeNull();
    fireEvent.click(getByText("Edit"));
    const textarea = getByLabelText(label) as HTMLTextAreaElement;
    expect(textarea.value).toBe("");
    // 空のあいだは入力欄の上にも「例を入れる」がある
    fireEvent.click(getByText("Insert an example"));
    await waitFor(() => expect((getByLabelText(label) as HTMLTextAreaElement).value).not.toBe(""));
  });
});
