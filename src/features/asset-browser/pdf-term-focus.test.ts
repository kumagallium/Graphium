// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findFirstTermMatch } from "./pdf-term-focus";

const page = (text: string, ready = true): Element => {
  const el = document.createElement("div");
  el.innerHTML = `<div class="textLayer"><span>${text}</span>${ready ? '<div class="endOfContent"></div>' : ""}</div>`;
  return el;
};

describe("findFirstTermMatch", () => {
  it("前のページが描けるまで待ち、描けたら最初の出現を返す", () => {
    const later = page("density 96");
    expect(findFirstTermMatch([[1, page("", false)], [2, later]], "density", 2)).toBeNull();
    expect(findFirstTermMatch([[2, later], [1, page("intro")]], "density", 2)?.pageNumber).toBe(2);
  });

  it("並びが無ければ 1 語ずつ探す", () => {
    expect(findFirstTermMatch([[1, page("rise of density")]], "density zzz", 1)?.pageNumber).toBe(1);
  });
});
