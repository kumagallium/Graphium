import { describe, expect, it } from "vitest";
import { repairDocumentShape } from "./document-shape";

describe("配列でない children と cells", () => {
  it.each([5, "x", { length: 1 }, null])("children が %j なら空の配列にする", (children) => {
    const doc = repairDocumentShape({ pages: [{ blocks: [{ id: "b", children }] }] }) as any;
    expect(doc.pages[0].blocks[0].children).toStrictEqual([]);
  });
});
