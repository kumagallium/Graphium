// @vitest-environment jsdom
// 描ける長さ（MATH_MAX_SOURCE_CHARS）を超えた式を押したときの編集の開き方。
//
// 見た目のエディタ（MathLive）は、描画と同じだけの要素を作る。描画を止めた長さの式をそのまま渡すと、
// 押した瞬間に画面が固まる。超えた式は、文字の編集（textarea / input）で開く。短い式は今までどおり。

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { MATH_MAX_SOURCE_CHARS } from "./render-katex";
import { mount, setupClipDom, text } from "../block-lifecycle/editor-clip.test-helpers";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));
// 見た目のエディタは、渡された式の長さだけを控える目印に差し替える（MathLive は jsdom で動かさない）
vi.mock("./math-field", async () => {
  const { createElement } = await import("react");
  return {
    MathField: ({ value }: { value: string }) =>
      createElement("span", { "data-test": "visual-math-field", "data-length": String(value.length) }),
  };
});

beforeAll(setupClipDom);
beforeEach(() => localStorage.removeItem("graphium.math.editorMode"));
afterEach(cleanup);

const LONG = "z".repeat(MATH_MAX_SOURCE_CHARS + 1);
const mathBlock = (latex: string) => ({ id: "m", type: "math", props: { latex }, children: [] });
const inlineMath = (latex: string) => ({
  id: "p",
  type: "paragraph",
  props: {},
  content: [
    { type: "text", text: "係数は ", styles: {} },
    { type: "inlineMath", props: { latex } },
  ],
  children: [],
});
const click = async (selector: string) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`${selector} not found`);
  await act(async () => {
    fireEvent.click(el);
  });
};
const visualField = () => document.querySelector('[data-test="visual-math-field"]');

describe("数式ブロックを押したときの編集", () => {
  it("ふつうの式は、今までどおり見た目のエディタで開く", async () => {
    await mount(true, [mathBlock("w = 0.72"), text("z", "末尾")]);
    await click('[data-test="math-block"]');
    expect(visualField()?.getAttribute("data-length")).toBe("8");
    expect(document.querySelector('[data-test="math-block"] textarea')).toBeNull();
  });

  it("描ける長さを超えた式は、見た目のエディタに渡さず、文字の編集で開く", async () => {
    await mount(true, [mathBlock(LONG), text("z", "末尾")]);
    await click('[data-test="math-block"]');
    expect(visualField()).toBeNull();
    const area = document.querySelector('[data-test="math-block"] textarea') as HTMLTextAreaElement | null;
    expect(area?.value.length).toBe(LONG.length);
    // 見た目のエディタへ切り替えるボタンも出さない（押すと固まる）
    expect(document.querySelector('[data-test="math-block"] button')).toBeNull();
  });

  it("文字の編集で短くすれば、見た目のエディタへ切り替えられる", async () => {
    await mount(true, [mathBlock(LONG), text("z", "末尾")]);
    await click('[data-test="math-block"]');
    const area = document.querySelector('[data-test="math-block"] textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(area, { target: { value: "x^2" } });
    });
    // 既定は見た目のエディタなので、短くなった時点で戻る
    expect(visualField()?.getAttribute("data-length")).toBe("3");
  });
});

describe("文中の数式を押したときの編集", () => {
  it("ふつうの式は、今までどおり見た目のエディタで開く", async () => {
    await mount(true, [inlineMath("b = -0.126"), text("z", "末尾")]);
    await click('[data-test="inline-math"] > span');
    expect(visualField()?.getAttribute("data-length")).toBe("10");
  });

  it("描ける長さを超えた式は、見た目のエディタに渡さず、文字の入力欄で開く", async () => {
    await mount(true, [inlineMath(LONG), text("z", "末尾")]);
    await click('[data-test="inline-math"] > span');
    expect(visualField()).toBeNull();
    const inputs = Array.from(document.querySelectorAll("input")) as HTMLInputElement[];
    expect(inputs.some((input) => input.value.length === LONG.length)).toBe(true);
  });
});
