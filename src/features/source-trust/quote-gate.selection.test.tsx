// @vitest-environment jsdom
// 選んだ文字の引用。画面の選択には、データ表の行も文字として入る（本文の選択には入らない）
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { t } from "../../i18n";
import { mount, setupClipDom, text } from "../block-lifecycle/editor-clip.test-helpers";
import { clearAssetTextCache, primeAssetText } from "../data-import/asset-text";
import { __resetAiGateForTest, setAiGateIndexes } from "./ai-gate";
import { quoteSelectedText } from "./quote-gate";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

const VALUE = "98765";
const table = {
  id: "t",
  type: "dataTable",
  props: {
    source: JSON.stringify({
      kind: "delimited-file",
      fileName: "log.csv",
      fileId: "m1",
      importedAt: "t",
      options: { headerRow: 1, endRow: 2, delimiter: "comma", collapseConsecutive: false },
    }),
  },
  children: [],
};
const alertMock = vi.fn();
const mark = (marks: object) => __setTrustFileForTest({ ...emptyTrustFile(), ...marks });

beforeAll(setupClipDom);
beforeEach(() => {
  vi.stubGlobal("alert", alertMock);
  primeAssetText("m1", `time,temp\n1,${VALUE}`);
  setAiGateIndexes({ notes: [{ noteId: "side" }], media: [{ fileId: "m1" }], memos: [] });
  mark({ media: { m1: "excluded" } });
});
afterEach(() => {
  cleanup();
  alertMock.mockClear();
  vi.unstubAllGlobals();
  clearAssetTextCache();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

/** 段落 a・データ表 t・段落 b のノートで、画面では screen、本文では body の範囲（ブロックの頭から終わりまで）を選ぶ */
async function select(screen: [string, string], body: [string, string] | null) {
  const editor = await mount(true, [text("a", "前の文"), table, text("b", "後の文")]);
  const at = (id: string): Element => editor.domElement.querySelector(`[data-id="${id}"] [data-content-type]`);
  await waitFor(() => expect(at("t").textContent).toContain(VALUE));
  const { state } = editor.prosemirrorView;
  const starts = new Map<string, number>();
  state.doc.descendants((node: any, pos: number) => void starts.set(node.attrs.id, pos + 2));
  const [from, to] = body ? [starts.get(body[0])!, starts.get(body[1])! + 3] : [starts.get("a")!, starts.get("a")!];
  act(() => editor.prosemirrorView.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to))));

  const range = document.createRange();
  range.setStart(at(screen[0]), 0);
  range.setEnd(at(screen[1]), at(screen[1]).childNodes.length);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  return editor;
}

describe("選んだ文字の引用", () => {
  it("印の無い素材の表なら、画面で選んだとおり（表の行も入る）", async () => {
    mark({});
    const quoted = await quoteSelectedText(await select(["a", "b"], ["a", "b"]), null);
    for (const part of ["前の文", VALUE, "後の文"]) expect(quoted).toContain(part);
  });

  it.each([
    ["表をまたいだ選択", ["a", "b"], ["a", "b"], "前の文\n後の文"],
    ["表の途中で終わる選択", ["a", "t"], ["a", "a"], "前の文"],
    ["表に掛からない選択", ["b", "b"], ["b", "b"], "後の文"],
  ] as const)("「参照しない」の素材の表は、行を入れない: %s", async (_name, screen, body, expected) => {
    expect(await quoteSelectedText(await select([...screen], [...body]), null)).toBe(expected);
    expect(alertMock).not.toHaveBeenCalled();
  });

  it("「参照しない」の素材の表だけを選んだときは、理由を出して引用しない", async () => {
    expect(await quoteSelectedText(await select(["t", "t"], null), null)).toBeNull();
    expect(alertMock.mock.calls).toEqual([[t("trust.materialBlocked")]]);
  });

  it("「参照しない」のノートを横に開いているときは、理由を出して引用しない", async () => {
    mark({ notes: { side: "excluded" } });
    expect(await quoteSelectedText(await select(["a", "a"], ["a", "a"]), "side")).toBeNull();
    expect(alertMock.mock.calls).toEqual([[t("trust.chatBlocked")]]);
  });

  it("待っている間に選び直しても、押したときの選択を引用する", async () => {
    const editor = await select(["a", "b"], ["a", "b"]);
    const quoted = quoteSelectedText(editor, null);
    window.getSelection()!.removeAllRanges();
    act(() => {
      const { state } = editor.prosemirrorView;
      editor.prosemirrorView.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 3, 3)));
    });
    expect(await quoted).toBe("前の文\n後の文");
  });
});
