// @vitest-environment jsdom
// 印刷の複製に注釈を重ねる処理のテスト
import { describe, it, expect, afterEach } from "vitest";
import { overlayImageAnnotations, PRINT_ANNOTATION_ATTR } from "./overlay-annotations";
import { cloneEditorContent } from "./print-note";

afterEach(() => {
  document.body.innerHTML = "";
});

/** BlockNote の画像ブロックの入れ子（blockOuter > blockContainer > .bn-block-content > wrapper > img） */
function imageBlock(id: string, extra = ""): string {
  return `
    <div data-node-type="blockOuter" data-id="${id}">
      <div data-node-type="blockContainer" data-id="${id}">
        <div class="bn-block-content" data-content-type="image">
          <div class="bn-file-block-content-wrapper"><div class="bn-visual-media-wrapper">
            <img class="bn-visual-media" src="local-media://x" />
          </div></div>
        </div>
        ${extra}
      </div>
    </div>`;
}

function makeEditor(html: string, sizes: Record<string, { w: number; h: number }> = {}): HTMLElement {
  const el = document.createElement("div");
  el.className = "bn-editor";
  el.innerHTML = html;
  document.body.appendChild(el);
  // jsdom は寸法を持たないので、画面での表示の大きさを差し込む
  el.querySelectorAll<HTMLElement>('[data-node-type="blockOuter"]').forEach((outer) => {
    const size = sizes[outer.getAttribute("data-id") ?? ""];
    const img = outer.querySelector("img");
    if (size && img) {
      img.getBoundingClientRect = () => ({ width: size.w, height: size.h, top: 0, left: 0, right: size.w, bottom: size.h, x: 0, y: 0, toJSON: () => ({}) });
    }
  });
  return el;
}

const TEXT = { id: "t1", kind: "text", color: "vermillion", x: 0.1, y: 0.1, text: "注釈 A", size: "m" };
const ARROW = { id: "a1", kind: "arrow", color: "blue", x1: 0.1, y1: 0.1, x2: 0.6, y2: 0.5 };

describe("overlayImageAnnotations", () => {
  it("注釈のある画像に、同じ大きさで重なる SVG を入れる（viewBox は画面の表示の縦横）", () => {
    const editor = makeEditor(imageBlock("img1") + imageBlock("img2"), { img1: { w: 600, h: 300 }, img2: { w: 500, h: 500 } });
    const clone = cloneEditorContent(editor);
    const n = overlayImageAnnotations(editor, clone, { img1: [TEXT, ARROW] });
    expect(n).toBe(1);
    const svgs = clone.querySelectorAll(`svg[${PRINT_ANNOTATION_ATTR}]`);
    expect(svgs).toHaveLength(1);
    const svg = svgs[0] as SVGSVGElement;
    expect(svg.getAttribute("viewBox")).toBe("0 0 600 300");
    expect(svg.style.getPropertyValue("position")).toBe("absolute");
    expect(svg.style.getPropertyValue("width")).toBe("100%");
    expect(svg.style.getPropertyValue("height")).toBe("100%");
    // 画像を包む要素の中（img の隣）に入り、包む要素は相対配置
    const host = clone.querySelector<HTMLElement>('[data-id="img1"] img')!.parentElement!;
    expect(host.contains(svg)).toBe(true);
    expect(host.style.position).toBe("relative");
    // 注釈の無い画像には入れない
    expect(clone.querySelector('[data-id="img2"] svg')).toBeNull();
    // 元の画面の DOM は触らない
    expect(editor.querySelector("svg")).toBeNull();
  });

  it("注釈の文字はマークアップとして解釈しない", () => {
    const editor = makeEditor(imageBlock("img1"), { img1: { w: 400, h: 200 } });
    const clone = cloneEditorContent(editor);
    overlayImageAnnotations(editor, clone, {
      img1: [{ ...TEXT, text: '<img src="https://example.com/p.png"><script>1</script>' }],
    });
    const svg = clone.querySelector(`svg[${PRINT_ANNOTATION_ATTR}]`)!;
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.querySelector("img")).toBeNull();
    expect(svg.textContent).toContain("<img");
  });

  it("壊れた注釈（他人のノート）は消毒され、空なら何も入れない。例外にしない", () => {
    const editor = makeEditor(imageBlock("img1") + imageBlock("img2"), { img1: { w: 400, h: 200 }, img2: { w: 400, h: 200 } });
    const clone = cloneEditorContent(editor);
    const n = overlayImageAnnotations(editor, clone, {
      img1: "壊れている",
      img2: [null, 3, { kind: "text", text: 1 }, { ...TEXT, color: "未知の色", x: 9 }],
      __proto__: [TEXT],
    } as Record<string, unknown>);
    expect(n).toBe(1);
    expect(clone.querySelector('[data-id="img1"] svg')).toBeNull();
    // 未知の色は既定（朱）、座標は 0〜1 に丸められる
    const text = clone.querySelector('[data-id="img2"] svg text')!;
    expect(text.getAttribute("fill")).toBe("#D55E00");
    expect(Number(text.getAttribute("x"))).toBe(400);
  });

  it("本文に無いブロックの注釈・画像でないブロックは飛ばす。子ブロックの画像は取り違えない", () => {
    const child = imageBlock("child");
    const editor = makeEditor(
      `<div data-node-type="blockOuter" data-id="parent"><div data-node-type="blockContainer" data-id="parent"><div class="bn-block-content" data-content-type="paragraph"><p>本文</p></div>${child}</div></div>`,
      { child: { w: 300, h: 150 } },
    );
    const clone = cloneEditorContent(editor);
    const n = overlayImageAnnotations(editor, clone, { parent: [TEXT], missing: [TEXT], child: [TEXT] });
    expect(n).toBe(1);
    expect(clone.querySelector('[data-id="parent"] > [data-node-type="blockContainer"] > .bn-block-content svg')).toBeNull();
    expect(clone.querySelectorAll(`svg[${PRINT_ANNOTATION_ATTR}]`)).toHaveLength(1);
  });

  it("画面の大きさが取れなければ画像本来の大きさ、どちらも無ければ重ねない", () => {
    const editor = makeEditor(imageBlock("img1"));
    const shown = editor.querySelector("img")!;
    Object.defineProperty(shown, "naturalWidth", { value: 1200 });
    Object.defineProperty(shown, "naturalHeight", { value: 800 });
    let clone = cloneEditorContent(editor);
    expect(overlayImageAnnotations(editor, clone, { img1: [TEXT] })).toBe(1);
    expect(clone.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 1200 800");

    const editor2 = makeEditor(imageBlock("img1"));
    clone = cloneEditorContent(editor2);
    expect(overlayImageAnnotations(editor2, clone, { img1: [TEXT] })).toBe(0);
  });

  it("画面の注釈の層が複製に紛れ込んでいたら落とす。注釈が無ければ何もしない", () => {
    const editor = makeEditor(imageBlock("img1", '<div data-image-annotation-layer="img1"><svg></svg></div>'), { img1: { w: 400, h: 200 } });
    const clone = cloneEditorContent(editor);
    expect(overlayImageAnnotations(editor, clone, undefined)).toBe(0);
    expect(clone.querySelector("[data-image-annotation-layer]")).toBeNull();
  });
});
