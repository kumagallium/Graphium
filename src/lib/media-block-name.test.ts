import { describe, expect, it } from "vitest";
import { mediaBlockName, mediaBlockUrl, urlBasename } from "./media-block-name";

// 前の書き方（各所に同じ式があった）。正しいブロックで同じ結果になることを突き合わせる
const previous = (block: any): string => {
  const url: string = block.props.url;
  return block.props.name || decodeURIComponent(url.split("/").pop()?.split("?")[0] ?? "") || block.id.slice(0, 8);
};

describe("mediaBlockName", () => {
  it("正しいブロックでは、前の書き方と同じ名前を返す", () => {
    const blocks = [
      { id: "abcdefghij", type: "image", props: { url: "https://example.com/a/b.png", name: "写真.png" } },
      { id: "abcdefghij", type: "image", props: { url: "https://example.com/a/b.png", name: "" } },
      { id: "abcdefghij", type: "image", props: { url: "https://example.com/a/b.png" } },
      { id: "abcdefghij", type: "file", props: { url: "local-media://m1?x=1", name: "" } },
      { id: "abcdefghij", type: "file", props: { url: "https://example.com/%E5%86%99%E7%9C%9F.png?v=2" } },
      { id: "abcdefghij", type: "pdf", props: { url: "https://example.com/dir/" } },
      { id: "ab", type: "video", props: { url: "https://example.com/" } },
    ];
    for (const block of blocks) expect(mediaBlockName(block)).toBe(previous(block));
  });

  it("復号できない % を含む url では、末尾をそのまま名前にする（前は投げていた）", () => {
    for (const url of ["https://example.com/50%off.png", "local-media://%", "https://example.com/a%E0%A4%A.png?x"]) {
      const block = { id: "abcdefghij", type: "image", props: { url, name: "" } };
      expect(() => previous(block)).toThrow(URIError);
      expect(mediaBlockName(block)).toBe(url.split("/").pop()!.split("?")[0]);
    }
  });

  it("文字列でない name・url・id は、無いものとして次の候補へ進む", () => {
    expect(mediaBlockName({ id: "abcdefghij", props: { url: "https://example.com/a.png", name: 5 } })).toBe("a.png");
    expect(mediaBlockName({ id: "abcdefghij", props: { url: "https://example.com/a.png", name: true } })).toBe("a.png");
    expect(mediaBlockName({ id: "abcdefghij", props: { url: 5, name: { toString: 1 } } })).toBe("abcdefgh");
    expect(mediaBlockName({ id: 5, props: { url: ["x"], name: null } })).toBe("");
    expect(mediaBlockName({ id: "abcdefghij", props: null })).toBe("abcdefgh");
    expect(mediaBlockName(null)).toBe("");
    expect(mediaBlockName(undefined)).toBe("");
  });
});

describe("mediaBlockUrl / urlBasename", () => {
  it("url は文字列のときだけ返す", () => {
    expect(mediaBlockUrl({ props: { url: "local-media://m1" } })).toBe("local-media://m1");
    for (const url of [5, 0, true, null, ["x"], { a: 1 }, undefined]) expect(mediaBlockUrl({ props: { url } })).toBe("");
    expect(mediaBlockUrl({})).toBe("");
    expect(mediaBlockUrl(null)).toBe("");
  });

  it("末尾を復号して返す。復号できなければそのまま", () => {
    expect(urlBasename("https://example.com/a%20b.png?x=1")).toBe("a b.png");
    expect(urlBasename("https://example.com/100%.png")).toBe("100%.png");
    expect(urlBasename("")).toBe("");
  });
});
