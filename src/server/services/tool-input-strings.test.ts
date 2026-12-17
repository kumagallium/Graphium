import { describe, expect, it } from "vitest";
import { stringifyJsonProps, stringOnlyProps } from "./tool-input-strings";

const schema = {
  type: "object",
  properties: {
    elements: { type: "string" },
    note: { type: ["string", "null"] },
    list: { type: "array" },
    either: { type: ["string", "array"] },
    open: { anyOf: [{ type: "string" }] },
  },
};

describe("stringOnlyProps", () => {
  it("文字列だけと宣言した欄を挙げる（どちらでもよい欄・型の分からない欄は触らない）", () => {
    expect(stringOnlyProps(schema)).toEqual(["elements", "note"]);
    expect(stringOnlyProps(undefined)).toEqual([]);
    expect(stringOnlyProps({ properties: [] })).toEqual([]);
  });
});

describe("stringifyJsonProps", () => {
  const names = stringOnlyProps(schema);
  it("配列・オブジェクトを JSON の文字列に直し、ほかの欄は変えない", () => {
    const elements = [{ type: "rectangle", label: { text: "るつぼ" } }];
    const out = stringifyJsonProps({ elements, list: [1], either: [2] } as Record<string, unknown>, names);
    expect(JSON.parse(out.elements as string)).toEqual(elements);
    expect(out.list).toEqual([1]);
    expect(out.either).toEqual([2]);
  });
  it("文字列・null・数・宣言に無い欄はそのまま", () => {
    const input = { elements: "[]", note: null, extra: { a: 1 } };
    expect(stringifyJsonProps(input, names)).toBe(input);
    const num = { elements: 3 };
    expect(stringifyJsonProps(num, names)).toBe(num);
    expect(stringifyJsonProps("raw", names)).toBe("raw");
  });
});
