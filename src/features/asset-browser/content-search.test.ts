// @vitest-environment jsdom
// 素材の読み物の検索: 索引の作り方（インラインはつなぎ、ブロックは区切る）
import { describe, expect, it } from "vitest";
import { buildContentIndex } from "./content-search";
import { findMatchOffsets, rangeForOffsets } from "./pdf-search";

function el(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}
const text = (html: string) => buildContentIndex(el(html)).text;

describe("buildContentIndex", () => {
  it("インライン要素の境界はつないだまま扱う", () => {
    const index = buildContentIndex(el("<p>grown <b>Cu</b><sub>2</sub>O film</p>"));
    expect(index.text).toBe("grown Cu2O film");
    const [at] = findMatchOffsets(index, "cu2o", false);
    expect(rangeForOffsets(index, at, at + 4)?.toString()).toBe("Cu2O");
  });

  it("段落・セル・改行の境界は区切り、またいで当たらない", () => {
    expect(text("<p>水</p><p>温</p>")).toBe("水\n温");
    expect(text("<table><tbody><tr><td>12</td><td>34</td></tr></tbody></table>")).toBe("12\n34");
    expect(text("a<br>b")).toBe("a\nb");
    const index = buildContentIndex(el("<p>thin</p><p>film</p>"));
    expect(findMatchOffsets(index, "thin film", false)).toEqual([]);
    expect(findMatchOffsets(index, "thinfilm", false)).toEqual([]);
  });

  it("同じ段落の中の改行・連続空白は 1 つに畳み、両端の空白は落とす", () => {
    const index = buildContentIndex(el("<p>\n  thin\n   film\n</p>"));
    expect(index.text).toBe("thin film");
    expect(index.sources).toHaveLength(index.text.length);
  });

  it("本文でない文字は対象に入れない", () => {
    expect(
      text(
        '<style>.x{}</style><div data-find-skip>tool</div><div role="tablist"><button>Sheet1</button></div>' +
          "<p><ruby>酵母<rt>こうぼ</rt></ruby>菌</p>",
      ),
    ).toBe("酵母菌");
  });
});
