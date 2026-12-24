// @vitest-environment jsdom
// 書き続けるための配線の回帰テスト。実際のエディタ部品（SandboxEditor）を組み立てて確かめる
//   - 数式を Enter で確定すると、次の段落へ移る
//   - 本文より下の余白を押すと、末尾に書き始められる
//   - 文字だけのタブ区切りを貼ると、表になる
// 操作の中身そのものは tail-paragraph / below-body-click / tsv-paste の各テストが持つ。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../i18n";
import { AiAssistantProvider } from "../features/ai-assistant/store";
import { LabelStoreProvider } from "../features/context-label/store";
import { LinkStoreProvider } from "../features/block-link/store";
import { handleTsvPaste } from "../features/data-import/tsv-paste";
import { mathBlock } from "../blocks/math";
import { SandboxEditor } from "./editor";

// MathLive 本体は読み込まない。<math-field> はただの要素になるので、本物と同じ順のイベントを飛ばす
vi.mock("../features/math/mathlive-setup", () => ({ loadMathLive: () => Promise.resolve() }));

beforeAll(() => {
  const rect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  for (const proto of [Range.prototype, Element.prototype, Text.prototype] as any[]) {
    proto.getClientRects ??= () => [rect()];
    proto.getBoundingClientRect ??= rect;
  }
});

afterEach(cleanup);

async function mountEditor(initialContent: any[]) {
  let editor: any;
  const view = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[mathBlock]}
              initialContent={initialContent}
              onEditorReady={(ready) => (editor = ready)}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  await waitFor(() => expect(editor?.domElement?.isConnected).toBe(true));
  return { editor, view };
}

const types = (editor: any) => editor.document.map((b: any) => b.type);
const cursorId = (editor: any) => editor.getTextCursorPosition().block.id;

const table = {
  id: "tbl",
  type: "table",
  content: { type: "tableContent", rows: [{ cells: ["a", "b"] }] },
};

describe("数式の確定", () => {
  async function openMathField() {
    // 空の数式ブロックは、入力欄が開いた状態で出る
    const mounted = await mountEditor([{ id: "m", type: "math", props: { latex: "" } }]);
    await waitFor(() => expect(mounted.view.container.querySelector("math-field")).toBeTruthy());
    return { ...mounted, field: mounted.view.container.querySelector("math-field") as any };
  }
  const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

  it("Enter で確定すると、次の段落へ移る", async () => {
    const { editor, field } = await openMathField();
    await act(async () => {
      field.value = "a=b";
      field.dispatchEvent(new Event("input"));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertLineBreak" }));
      field.dispatchEvent(new Event("change"));
    });
    await tick();
    expect(types(editor).slice(0, 2)).toEqual(["math", "paragraph"]);
    expect(cursorId(editor)).toBe(editor.document[1].id);
    expect(editor.document[0].props.latex).toBe("a=b");
  });

  it("Escape で閉じたときは、段落を足さない", async () => {
    const { editor, field, view } = await openMathField();
    const before = types(editor);
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await tick();
    expect(view.container.querySelector("math-field")).toBeNull();
    expect(types(editor)).toEqual(before);
  });
});

describe("本文より下の余白", () => {
  it("押すと、末尾に段落を足して書き始められる", async () => {
    const { editor } = await mountEditor([table]);
    expect(types(editor)).toEqual(["table"]);
    const ground = editor.domElement.parentElement as HTMLElement;
    await act(async () => {
      ground.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientY: 500 }));
      ground.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: 500 }));
    });
    expect(types(editor)).toEqual(["table", "paragraph"]);
    expect(cursorId(editor)).toBe(editor.document[1].id);
  });
});

describe("タブ区切りの貼り付け", () => {
  it("本物の paste イベントで表になり、既定の貼り付けは重ねて走らない", async () => {
    const { editor } = await mountEditor([{ type: "paragraph", content: [] }]);
    const dom = editor.domElement as HTMLElement;
    // ノートとサイドピークと同じ受け方（capture）
    const onPaste = (e: ClipboardEvent) => void handleTsvPaste(editor, e);
    dom.addEventListener("paste", onPaste, true);
    const data: Record<string, string> = { "text/plain": "温度\t抵抗\n300\t1.7\n" };
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { types: Object.keys(data), files: [], getData: (type: string) => data[type] ?? "" },
    });
    await act(async () => {
      dom.dispatchEvent(event);
    });
    dom.removeEventListener("paste", onPaste, true);

    expect(event.defaultPrevented).toBe(true);
    expect(types(editor).filter((type: string) => type === "table")).toHaveLength(1);
    expect(JSON.stringify(editor.document).match(/温度/g)).toHaveLength(1);
  });

  // 受け口はアプリ側（画面ごとの paste の処理）にあるので、呼んでいることを文面で確かめる
  it.each([
    ["note-app.tsx", "pasteListener"],
    ["features/index-table/side-peek.tsx", "onPaste"],
  ])("%s は capture の paste でタブ区切りを扱う", (file, listener) => {
    const source = readFileSync(join(process.cwd(), "src", file), "utf8");
    expect(source).toContain("if (handleTsvPaste(editor, e)) return;");
    expect(source).toContain(`addEventListener("paste", ${listener}, true)`);
  });
});
