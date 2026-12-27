import { expect, it } from "vitest";
import { pageAtMiddle } from "./page-at-middle";

it("高さ y にあるページを返し、すき間は次、末尾より下は最後", () => {
  const pages = [{ page: 2, bottom: 212 }, { page: 1, bottom: 100 }];
  expect([0, 105, 300].map((y) => pageAtMiddle(pages, y))).toEqual([1, 2, 2]);
  expect(pageAtMiddle([], 0)).toBeUndefined();
});
