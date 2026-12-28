// @vitest-environment jsdom
// 欄の「+」で足すとき、Enter で確定したまま次を続けて打てる

import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { LinkStoreProvider } from "../../features/block-link/store";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../../features/context-label/store";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import { StepFieldsView } from "./step-fields-view";
import { StepBlock } from "./view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

function setup() {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: [{ id: "s", type: "step", content: "", children: [{ type: "paragraph" }] }] as any,
  });
  editor.mount(document.createElement("div"));
  const view = render(
    <ProvLabelsEnabledProvider enabled>
      <LabelStoreProvider>
        <LinkStoreProvider noteId="note">
          <StepFieldsView editor={editor} stepId="s" />
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>,
  );
  /** 欄は左から「使ったもの・条件・できたもの」 */
  const column = (i: number) => view.container.querySelectorAll<HTMLElement>(".gph-step-column")[i];
  const open = (i: number) => fireEvent.click(column(i).querySelector<HTMLElement>(".gph-step-add")!);
  const input = (i: number, key: "name" | "value" = "name") =>
    column(i).querySelector<HTMLInputElement>(`.gph-step-addrow .gph-step-input--${key}`);
  const type = async (i: number, value: string, key: "name" | "value" = "name") => {
    const el = input(i, key)!;
    fireEvent.change(el, { target: { value } });
    await act(async () => {
      fireEvent.keyDown(el, { key: "Enter" });
    });
  };
  const rows = (i: number) =>
    [...column(i).querySelectorAll<HTMLElement>("[data-step-row]")].map((r) => r.dataset.stepRow);
  return { column, open, input, type, rows };
}

describe("欄に続けて足す", () => {
  it.each([
    ["使ったもの", 0],
    ["できたもの", 2],
  ])("%s: Enter のたびに次の空の行が開き、空の Enter で終わる", async (_, i) => {
    const s = setup();
    s.open(i);
    await s.type(i, "A");
    expect(document.activeElement).toBe(s.input(i));
    expect(s.input(i)!.value).toBe("");
    await s.type(i, "B");
    expect(s.rows(i)).toEqual(["A", "B"]);
    await s.type(i, "");
    expect(s.input(i)).toBeNull();
    expect((document.activeElement as HTMLElement).className).toContain("gph-step-fields");
  });

  it("条件: 項目名の Enter で値へ、値の Enter で次の項目名へ", async () => {
    const s = setup();
    s.open(1);
    await s.type(1, "温度");
    expect(document.activeElement).toBe(s.input(1, "value"));
    expect(s.rows(1)).toEqual([]);
    await s.type(1, "900 ℃", "value");
    expect(document.activeElement).toBe(s.input(1));
    expect(s.input(1)!.value).toBe("");
    await s.type(1, "時間");
    await s.type(1, "12 h", "value");
    expect(s.rows(1)).toEqual(["温度", "時間"]);
    await s.type(1, "");
    expect(s.input(1)).toBeNull();
  });

  it("Esc で打ちかけを捨てて終わる", async () => {
    const s = setup();
    s.open(0);
    await s.type(0, "A");
    fireEvent.change(s.input(0)!, { target: { value: "打ちかけ" } });
    fireEvent.keyDown(s.input(0)!, { key: "Escape" });
    expect(s.input(0)).toBeNull();
    expect(s.rows(0)).toEqual(["A"]);
  });

  it("同じ名前のときは、打った文字を残して行を開いたままにする", async () => {
    const s = setup();
    s.open(0);
    await s.type(0, "A");
    await s.type(0, "A");
    expect(s.input(0)!.value).toBe("A");
    expect(s.rows(0)).toEqual(["A"]);
  });

  const press = async (el: Element, key: string, mod: Record<string, boolean>) => {
    await act(async () => {
      fireEvent.keyDown(el, { key, ...mod });
    });
  };

  it.each([
    ["⌘", { metaKey: true }],
    ["Ctrl+", { ctrlKey: true }],
  ])("足した直後の空の欄では %sZ で追加を戻し、⇧ でやり直す", async (_, mod) => {
    const s = setup();
    s.open(0);
    await s.type(0, "A");
    await press(s.input(0)!, "z", mod);
    expect(s.rows(0)).toEqual([]);
    await press(s.input(0)!, "z", { ...mod, shiftKey: true });
    expect(s.rows(0)).toEqual(["A"]);
  });

  it("打ちかけがあるときと変換中は、ノートを取り消さない", async () => {
    const s = setup();
    s.open(0);
    await s.type(0, "A");
    fireEvent.compositionStart(s.input(0)!);
    await press(s.input(0)!, "z", { metaKey: true });
    expect(s.rows(0)).toEqual(["A"]);
    fireEvent.compositionEnd(s.input(0)!);
    fireEvent.change(s.input(0)!, { target: { value: "B" } });
    await press(s.input(0)!, "z", { metaKey: true });
    expect(s.rows(0)).toEqual(["A"]);
  });

  it("条件は、2 つの欄がどちらも空のときだけ取り消す", async () => {
    const s = setup();
    s.open(1);
    await s.type(1, "温度");
    await s.type(1, "900 ℃", "value");
    fireEvent.change(s.input(1, "value")!, { target: { value: "打ちかけ" } });
    await press(s.input(1)!, "z", { metaKey: true });
    expect(s.rows(1)).toEqual(["温度"]);
    fireEvent.change(s.input(1, "value")!, { target: { value: "" } });
    await press(s.input(1)!, "z", { metaKey: true });
    expect(s.rows(1)).toEqual([]);
  });
});
