// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fitTextareaHeight } from "./fit-textarea-height";

/** jsdom は配置を計算しないので、寸法を手で与え、高さの書き込みを数える */
function makeTextarea() {
  const el = document.createElement("textarea");
  const size = { width: 300, content: 76 };
  const writes: string[] = [];
  let height = "";
  Object.defineProperty(el, "style", {
    value: {
      get height() {
        return height;
      },
      set height(v: string) {
        height = v;
        writes.push(v);
      },
    },
  });
  Object.defineProperty(el, "clientWidth", { get: () => size.width });
  Object.defineProperty(el, "clientHeight", { get: () => (height === "auto" ? 38 : parseFloat(height) || 38) });
  Object.defineProperty(el, "scrollHeight", { get: () => Math.max(size.content, el.clientHeight) });
  return { el, size, writes };
}

describe("fitTextareaHeight", () => {
  it("中身の高さに合わせる", () => {
    const { el } = makeTextarea();
    el.value = "2 行に折り返す題";
    fitTextareaHeight(el);
    expect(el.style.height).toBe("76px");
  });

  it("文字も幅も同じなら高さに触らない（描き直しのたびに本文をずらさない）", () => {
    const { el, writes } = makeTextarea();
    el.value = "2 行に折り返す題";
    fitTextareaHeight(el);
    writes.length = 0;
    fitTextareaHeight(el);
    fitTextareaHeight(el);
    expect(writes).toEqual([]);
  });

  it("文字が変わったら測り直し、短くなれば縮む", () => {
    const { el, size } = makeTextarea();
    el.value = "2 行に折り返す題";
    fitTextareaHeight(el);
    el.value = "題";
    size.content = 38;
    fitTextareaHeight(el);
    expect(el.style.height).toBe("38px");
  });

  it("幅が変わったら測り直す", () => {
    const { el, size } = makeTextarea();
    el.value = "2 行に折り返す題";
    fitTextareaHeight(el);
    size.width = 600;
    size.content = 38;
    fitTextareaHeight(el);
    expect(el.style.height).toBe("38px");
  });

  it("文字も幅も同じでも、中身がはみ出したら測り直す（フォントが後から変わったとき）", () => {
    const { el, size } = makeTextarea();
    el.value = "2 行に折り返す題";
    fitTextareaHeight(el);
    size.content = 114;
    fitTextareaHeight(el);
    expect(el.style.height).toBe("114px");
  });
});
