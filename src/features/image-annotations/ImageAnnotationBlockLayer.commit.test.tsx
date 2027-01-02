// @vitest-environment jsdom
// 注釈の文字の確定: 画像の外を押しても入力中の文字が残ること・Enter のあとキー操作が効くこと

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { ImageAnnotationBlockLayer } from "./ImageAnnotationBlockLayer";
import { ImageAnnotationProvider, useImageAnnotationStore, type ImageAnnotationStore } from "./store";

beforeEach(() => {
  // jsdom は大きさを持たないので、画像と層に大きさを与える
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}),
  } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const editor = { getBlock: () => ({ id: "b1", type: "image" }) };

function setup() {
  const wrapper = document.createElement("div");
  wrapper.innerHTML =
    '<div data-node-type="blockOuter" data-id="b1"><div class="bn-block-content" data-content-type="image"><img class="bn-visual-media"></div></div>';
  const outside = document.createElement("button");
  document.body.append(wrapper, outside);
  let store!: ImageAnnotationStore;
  function Probe() {
    store = useImageAnnotationStore();
    return null;
  }
  render(
    <LocaleProvider>
      <ImageAnnotationProvider>
        <Probe />
        <ImageAnnotationBlockLayer editor={editor} wrapperEl={wrapper} editable />
      </ImageAnnotationProvider>
    </LocaleProvider>,
  );
  act(() => store.setEditingBlockId("b1"));
  return { wrapper, outside, store: () => store };
}

function typeText(wrapper: HTMLElement, value: string) {
  const tools = wrapper.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button');
  fireEvent.click(tools[1]); // 文字の道具
  fireEvent.pointerDown(wrapper.querySelector("[data-image-annotation-layer] svg.absolute, [data-image-annotation-layer] svg:not(.lucide)")!, { button: 0, clientX: 40, clientY: 30 });
  const input = wrapper.querySelector<HTMLInputElement>("[data-image-annotation-layer] input")!;
  fireEvent.change(input, { target: { value } });
  return input;
}
const texts = (store: ImageAnnotationStore) => (store.getAnnotations("b1") ?? []).map((a) => (a.kind === "text" ? a.text : a.kind));

describe("入力中の文字", () => {
  it("画像の外を押すと、確定してから編集を終える。1 つだけできる", () => {
    const { wrapper, outside, store } = setup();
    typeText(wrapper, "結晶");
    fireEvent.pointerDown(outside);
    expect(store().editingBlockId).toBeNull();
    expect(texts(store())).toEqual(["結晶"]);
    // 外を押して確定したときは、部品へフォーカスを持っていかない
    expect(wrapper.contains(document.activeElement)).toBe(false);
  });

  it("空の文字は注釈にしない", () => {
    const { wrapper, outside, store } = setup();
    typeText(wrapper, "  ");
    fireEvent.pointerDown(outside);
    expect(texts(store())).toEqual([]);
  });

  it("Esc は取り消す", () => {
    const { wrapper, store } = setup();
    fireEvent.keyDown(typeText(wrapper, "結晶"), { key: "Escape" });
    expect(texts(store())).toEqual([]);
  });

  it("Enter で確定すると部品にフォーカスが戻り、Delete が効く", () => {
    const { wrapper, store } = setup();
    fireEvent.keyDown(typeText(wrapper, "結晶"), { key: "Enter" });
    expect(texts(store())).toEqual(["結晶"]);
    const root = wrapper.querySelector<HTMLElement>("[data-image-annotation-layer] [tabindex]")!;
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    expect(texts(store())).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
