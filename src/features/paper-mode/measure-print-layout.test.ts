// @vitest-environment jsdom
// 改ページの目安の測り（DOM の読み取り）。jsdom にはレイアウトが無いので、
// 要素に data-top / data-bottom で寸法を持たせ、getBoundingClientRect を差し替えて読む。
// 実際の寸法（印刷と同じ木・行の取り方）は実ブラウザで確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectPageBlocks } from "./measure-print-layout";

function rectOf(el: Element): DOMRect {
  const top = Number(el.getAttribute("data-top") ?? 0);
  const bottom = Number(el.getAttribute("data-bottom") ?? 0);
  return { top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON() {} } as DOMRect;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rectOf(this);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.hasAttribute("data-top") ? [rectOf(this)] : []) as unknown as DOMRectList;
  });
  // jsdom の Range は矩形を持たない（文字の行はここでは取れない）
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function editorOf(html: string): HTMLElement {
  const ed = document.createElement("div");
  ed.className = "bn-editor";
  ed.innerHTML = html;
  document.body.appendChild(ed);
  return ed;
}

const outer = (id: string, top: number, bottom: number, content: string, children = "") =>
  `<div class="bn-block-outer" data-node-type="blockOuter" data-id="${id}">
     <div class="bn-block" data-node-type="blockContainer" data-id="${id}">
       ${content.replace("<div ", `<div data-top="${top}" data-bottom="${bottom}" `)}
       ${children ? `<div class="bn-block-group" data-node-type="blockGroup">${children}</div>` : ""}
     </div>
   </div>`;

describe("collectPageBlocks", () => {
  it("上から順に（入れ子の子は親の次）、種類つきで読む", () => {
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("h", 0, 40, `<div class="bn-block-content" data-content-type="heading"><h2 class="bn-inline-content">見出し</h2></div>`)}
      ${outer("p", 40, 100, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">本文</p></div>`,
        outer("child", 100, 130, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">子</p></div>`))}
      ${outer("img", 130, 330, `<div class="bn-block-content" data-content-type="image"><img src="x.png"></div>`)}
      ${outer("tbl", 330, 450, `<div class="bn-block-content" data-content-type="table"><table><tbody>
        <tr data-top="330" data-bottom="390"><td>a</td></tr><tr data-top="390" data-bottom="450"><td>b</td></tr></tbody></table></div>`)}
      <div class="gph-column-list" data-node-type="columnList" data-id="cols" data-top="450" data-bottom="600">
        <div class="gph-column" data-node-type="column"><div class="bn-block-outer" data-node-type="blockOuter" data-id="inner"></div></div>
      </div>
    </div>`);
    const blocks = collectPageBlocks(ed, 0);
    expect(blocks.map((b) => [b.id, b.kind])).toEqual([
      ["h", "heading"],
      ["p", "text"],
      ["child", "text"],
      ["img", "figure"],
      ["tbl", "table"],
      ["cols", "figure"], // 段組みは 1 つの図（中には降りない）
    ]);
    expect(blocks[3]).toMatchObject({ top: 130, bottom: 330 });
    expect(blocks[4].rows).toEqual([
      // innerTop はセルの余白（jsdom の既定 1px）の内側の上端
      { top: 330, bottom: 390, innerTop: 331 },
      { top: 390, bottom: 450, innerTop: 391 },
    ]);
  });

  it("原点を引いた y で返す", () => {
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("p", 300, 360, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">本文</p></div>`)}
    </div>`);
    expect(collectPageBlocks(ed, 100)[0]).toMatchObject({ top: 200, bottom: 260 });
  });

  it("行内の画像（段落の文字の中）は図にしない", () => {
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("p", 0, 30, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">あ<img src="x.png">い</p></div>`)}
    </div>`);
    expect(collectPageBlocks(ed, 0)[0].kind).toBe("text");
  });

  it("h4 以下は見出しにしない（印刷の break-after: avoid は h1〜h3）", () => {
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("h4", 0, 30, `<div class="bn-block-content" data-content-type="heading"><h4 class="bn-inline-content">小見出し</h4></div>`)}
    </div>`);
    expect(collectPageBlocks(ed, 0)[0].kind).toBe("text");
  });

  it("畳まれて寸法の無いブロックは hidden", () => {
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      <div class="bn-block-outer gph-heading-hidden" data-node-type="blockOuter" data-id="x">
        <div class="bn-block"><div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">畳んだ</p></div></div>
      </div>
    </div>`);
    expect(collectPageBlocks(ed, 0)[0]).toMatchObject({ id: "x", hidden: true });
  });
});

describe("applyPrintPageBreaks", () => {
  // 見出し h が WebKit の 1 ページ（約 1052px）の末尾に入り、直後の段落 p は入らない
  const build = () => {
    const root = document.createElement("div");
    root.setAttribute("data-top", "0");
    root.setAttribute("data-bottom", "2000");
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("a", 0, 1000, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">a</p></div>`)}
      ${outer("h", 1000, 1040, `<div class="bn-block-content" data-content-type="heading"><h2 class="bn-inline-content">見出し</h2></div>`)}
      ${outer("p", 1040, 1100, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">p</p></div>`)}
    </div>`);
    root.appendChild(ed);
    document.body.appendChild(root);
    return { root, ed };
  };

  it("WebKit: 末尾に残る見出しに break-before: page を付ける", async () => {
    const { applyPrintPageBreaks } = await import("./measure-print-layout");
    const { root, ed } = build();
    expect(applyPrintPageBreaks(root, ed, "webkit")).toBe(1);
    const h = ed.querySelector<HTMLElement>('[data-node-type="blockOuter"][data-id="h"]')!;
    expect(h.style.breakBefore).toBe("page");
    // 送らない段落には付けない
    const p = ed.querySelector<HTMLElement>('[data-node-type="blockOuter"][data-id="p"]')!;
    expect(p.style.breakBefore).toBe("");
  });

  it("Chromium でも、見出しだけが末尾に残る所には付ける（直後が表だと Chromium も見出しを残す）", async () => {
    const { applyPrintPageBreaks } = await import("./measure-print-layout");
    const root = document.createElement("div");
    root.setAttribute("data-top", "0");
    root.setAttribute("data-bottom", "2000");
    // Chromium の 1 ページ（約 1009px）の末尾に見出し、直後の段落は入らない
    const ed = editorOf(`<div class="bn-block-group" data-node-type="blockGroup">
      ${outer("a", 0, 960, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">a</p></div>`)}
      ${outer("h", 960, 1000, `<div class="bn-block-content" data-content-type="heading"><h2 class="bn-inline-content">見出し</h2></div>`)}
      ${outer("p", 1000, 1100, `<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">p</p></div>`)}
    </div>`);
    root.appendChild(ed);
    document.body.appendChild(root);
    expect(applyPrintPageBreaks(root, ed, "chromium")).toBe(1);
    expect(ed.querySelector<HTMLElement>('[data-node-type="blockOuter"][data-id="h"]')!.style.breakBefore).toBe("page");
  });
});

describe("splitTableAtRows", () => {
  const tableContent = (cells = "<td>a</td><td>b</td>") => {
    const content = document.createElement("div");
    content.className = "bn-block-content";
    content.innerHTML = `<div class="tableWrapper"><div class="tableWrapper-inner"><table><tbody>
      ${[0, 1, 2, 3].map((i) => `<tr data-row="${i}">${cells}</tr>`).join("")}
    </tbody></table></div></div>`;
    document.body.appendChild(content);
    return content;
  };

  it("行の所で表を分け、後ろの表に break-before: page を付ける（包みの入れ子も写す）", async () => {
    const { splitTableAtRows } = await import("./measure-print-layout");
    const content = tableContent();
    expect(splitTableAtRows(content, [2])).toBe(1);
    const wrappers = content.querySelectorAll<HTMLElement>(":scope > .tableWrapper");
    expect(wrappers).toHaveLength(2);
    expect([...wrappers[0].querySelectorAll("tr")].map((tr) => tr.dataset.row)).toEqual(["0", "1"]);
    expect([...wrappers[1].querySelectorAll("tr")].map((tr) => tr.dataset.row)).toEqual(["2", "3"]);
    expect(wrappers[1].style.breakBefore).toBe("page");
    expect(wrappers[1].querySelector(":scope > .tableWrapper-inner > table")).not.toBeNull();
    // 分け目の側の包みの余白は落とす（前半の下の余白がページからはみ出して、空白のページができる）
    expect(wrappers[0].style.paddingBottom).toBe("0px");
    expect(wrappers[1].style.paddingTop).toBe("0px");
    // 後ろの表の 1 行目は見出しではない（見出しの太字と下の線を付けない目印）
    expect(wrappers[0].querySelector("table")!.hasAttribute("data-table-continued")).toBe(false);
    expect(wrappers[1].querySelector("table")!.hasAttribute("data-table-continued")).toBe(true);
    // 列の幅を揃える（分けた表で折り返しが変わらない）
    for (const w of wrappers) {
      expect(w.querySelector("table")!.style.tableLayout).toBe("fixed");
      expect(w.querySelectorAll("colgroup > col")).toHaveLength(2);
    }
  });

  it("2 か所で分けると、順に並ぶ", async () => {
    const { splitTableAtRows } = await import("./measure-print-layout");
    const content = tableContent();
    expect(splitTableAtRows(content, [3, 1])).toBe(2);
    const parts = [...content.querySelectorAll(":scope > .tableWrapper")].map((w) =>
      [...w.querySelectorAll<HTMLElement>("tr")].map((tr) => tr.dataset.row).join(""),
    );
    expect(parts).toEqual(["0", "12", "3"]);
  });

  it("結合したセルがある表は分けない", async () => {
    const { splitTableAtRows } = await import("./measure-print-layout");
    const content = tableContent('<td colspan="2">ab</td>');
    expect(splitTableAtRows(content, [2])).toBe(0);
    expect(content.querySelectorAll(":scope > .tableWrapper")).toHaveLength(1);
  });
});
