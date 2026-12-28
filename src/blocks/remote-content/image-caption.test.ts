// @vitest-environment jsdom
// 写真の下の「キャプションを書く」の回帰ガード。本物のエディタで、打つたびに残ること・
// 欄が作り直されないこと・エディタの操作に化けないことを見る

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { gatedImageBlock } from "./gated-media-spec";

const URL_LOCAL = "data:image/png;base64,iVBORw0KGgo=";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let editor: any;
let host: HTMLElement;

function mount(caption = "") {
  editor = BlockNoteEditor.create({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    schema: BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, image: gatedImageBlock.spec as any } }),
    initialContent: [
      { id: "img", type: "image", props: { url: URL_LOCAL, name: "a.png", caption } },
      { id: "p", type: "paragraph", content: "本文" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any,
  });
  editor.mount(host);
}

const q = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const add = () => q<HTMLButtonElement>('[data-test="image-add-caption"]')!;
const field = () => q<HTMLTextAreaElement>('[data-test="image-caption-input"]');
const line = () => q<HTMLElement>("figcaption")!;
const saved = () => editor.getBlock("img").props.caption;
function type(value: string) {
  field()!.value = value;
  field()!.dispatchEvent(new Event("input", { bubbles: true }));
}
const key = (k: string, init: KeyboardEventInit = {}) =>
  field()!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  editor?.unmount?.();
  host.remove();
});

describe("写真の説明を写真の下で書く", () => {
  it("説明が無い写真は、行を足さずにボタンだけを持つ", () => {
    mount();
    expect(line().hidden).toBe(true);
    expect(add().hidden).toBe(false);
  });

  it("押すと欄が開き、打つたびに残り、欄は作り直されない", () => {
    mount();
    add().click();
    const first = field();
    expect(document.activeElement).toBe(first);
    type("断");
    type("断面");
    expect(saved()).toBe("断面");
    expect(field()).toBe(first);
  });

  it("Enter で閉じて説明が出る。Shift + Enter と変換中の Enter では閉じない", () => {
    mount();
    add().click();
    type("断面");
    key("Enter", { shiftKey: true });
    key("Enter", { isComposing: true });
    expect(field()).not.toBeNull();
    key("Enter");
    expect(field()).toBeNull();
    expect(line().textContent).toBe("断面");
    expect(add().hidden).toBe(true);
  });

  it("書いてある説明を押すと直せる。空にすると、ボタンに戻る", () => {
    mount("断面");
    line().click();
    expect(field()!.value).toBe("断面");
    type("");
    field()!.dispatchEvent(new FocusEvent("blur"));
    expect(saved()).toBe("");
    expect(line().hidden).toBe(true);
    expect(add().hidden).toBe(false);
  });

  it("欄の中のキーはエディタに届かない（写真が消えない）", () => {
    mount("断面");
    line().click();
    key("Backspace");
    expect(editor.getBlock("img")).toBeDefined();
  });

  it("書いている間に外から説明が変わったら、新しい説明で作り直す", () => {
    mount("断面");
    line().click();
    editor.updateBlock("img", { props: { caption: "別の説明" } });
    expect(field()).toBeNull();
    expect(line().textContent).toBe("別の説明");
  });

  it("手で書いた番号だけを太くし、HTML は文字のまま出す", () => {
    mount("図 1. <b>断面</b>");
    expect(line().querySelector("strong")!.textContent).toBe("図 1.");
    expect(line().querySelector("b")).toBeNull();
    expect(line().textContent).toBe("図 1. <b>断面</b>");
  });

  it("読むだけのノートでは欄が開かない", () => {
    mount("断面");
    editor.isEditable = false;
    line().click();
    expect(field()).toBeNull();
  });
});
